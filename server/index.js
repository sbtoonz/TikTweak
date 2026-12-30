require('dotenv').config();
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { WebSocketServer } = require('ws');
const http = require('http');
const { db, queries, genToken } = require('./db/schema');
const { router: authRouter, requireAuth, loadPlan } = require('./routes/auth');
const stripeRouter = require('./routes/stripe');
const { canAccess, canReceiveEvent } = require('./middleware/plan');
const BridgeManager = require('./bridge-manager');
const rateLimit = require('./middleware/rate-limit');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

function escapeHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

// --- Middleware ---
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'script-src': ["'self'", "'unsafe-inline'"],
      'script-src-attr': ["'unsafe-inline'"],
      'upgrade-insecure-requests': null,
    },
  },
}));
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',')
  : [BASE_URL];
app.use(cors({ origin: ALLOWED_ORIGINS, credentials: true }));

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: (process.env.BASE_URL || '').startsWith('https'), maxAge: 30 * 24 * 60 * 60 * 1000 },
});
app.use(sessionMiddleware);

// --- Routes ---
app.use('/auth', rateLimit(20), authRouter);
app.use('/billing', rateLimit(10), stripeRouter);

// Dashboard API
app.get('/api/me', requireAuth, loadPlan, (req, res) => {
  const user = queries.getUserById.get(req.session.userId);
  const sub = queries.getActiveSub.get(req.session.userId);
  const config = queries.getConfig.get(req.session.userId);
  const bridge = queries.getActiveBridge.get(req.session.userId);
  res.json({
    user: { id: user.id, username: user.username, displayName: user.display_name, avatar: user.avatar_url },
    plan: req.plan,
    widgetToken: user.widget_token,
    subscription: sub ? { status: sub.status, periodEnd: sub.current_period_end } : null,
    config: config ? JSON.parse(config.config) : {},
    bridgeActive: !!bridge,
  });
});

app.post('/api/regenerate-token', requireAuth, (req, res) => {
  const row = queries.regenerateToken.get(genToken(), req.session.userId);
  res.json({ widgetToken: row.widget_token });
});

app.post('/api/config', requireAuth, express.json({ limit: '64kb' }), (req, res) => {
  queries.upsertConfig.run(req.session.userId, JSON.stringify(req.body));
  res.json({ ok: true });
});

// Bridge start/stop
app.post('/api/bridge/start', requireAuth, rateLimit(5), loadPlan, (req, res) => {
  const user = queries.getUserById.get(req.session.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  try {
    bridgeManager.start(user.id, user.username, req.plan);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/bridge/stop', requireAuth, (req, res) => {
  bridgeManager.stop(req.session.userId);
  res.json({ ok: true });
});

// --- Widget serving with plan gate ---
// URL pattern: /u/:username/:widget.html
const WIDGETS_DIR = path.join(__dirname, '..', 'widgets');

// Widget URL: /u/:username/:widget?key=TOKEN
app.get('/u/:username/:widget', loadPlan, (req, res) => {
  const { username, widget } = req.params;
  const key = req.query.key;

  if (!/^[a-z0-9-]+\.html$/.test(widget)) return res.status(400).end();

  const user = queries.getUserByUsername.get(username);
  if (!user) return res.status(404).send('User not found');

  if (!key || key !== user.widget_token) {
    return res.status(403).send('Invalid or missing widget key');
  }

  const sub = queries.getActiveSub.get(user.id);
  const plan = sub?.plan || 'free';

  if (!canAccess(plan, widget)) {
    return res.status(403).send(proUpgradePage(escapeHtml(username), escapeHtml(widget.replace('.html', ''))));
  }

  const fp = path.resolve(WIDGETS_DIR, widget);
  if (!fp.startsWith(WIDGETS_DIR)) return res.status(403).end();
  if (!fs.existsSync(fp)) return res.status(404).send('Widget not found');

  let html = fs.readFileSync(fp, 'utf8');
  const safeHost = escapeHtml(req.headers.host || 'localhost');
  const safeUsername = escapeHtml(user.username);
  const safeKey = escapeHtml(user.widget_token);
  const wsTag = `<script>window.__wsUrl="wss://${safeHost}/ws/${safeUsername}?key=${safeKey}";window.__userId=${user.id};</script>`;
  html = html.replace('</head>', wsTag + '</head>');
  res.type('html').send(html);
});

// Clean URLs
app.get('/companion', (req, res) => res.sendFile(path.join(__dirname, 'views', 'companion.html')));
app.get('/dashboard', (req, res) => res.sendFile(path.join(__dirname, 'views', 'dashboard.html')));

// Static assets (theme.js, gift_images, etc)
app.use('/theme.js', express.static(path.join(__dirname, '..', 'theme.js')));
app.use('/gift_images', express.static(path.join(__dirname, '..', 'gift_images')));
app.use('/reactions', express.static(path.join(__dirname, '..', 'reactions')));

// Landing page & dashboard (static files)
app.use(express.static(path.join(__dirname, 'views')));

// --- WebSocket: proxy per-user bridge events to their OBS widgets ---
const wss = new WebSocketServer({ noServer: true });

const MAX_WS_PER_USER = 50;

// WebSocket URL: /ws/:username?key=TOKEN
server.on('upgrade', (req, socket, head) => {
  sessionMiddleware(req, {}, () => {
    const parsed = new URL(req.url, 'http://localhost');
    const match = parsed.pathname.match(/^\/ws\/([a-zA-Z0-9_.-]+)$/);
    if (!match) { socket.destroy(); return; }
    const username = match[1];
    const key = parsed.searchParams.get('key');

    const user = queries.getUserByUsername.get(username);
    if (!user) { socket.destroy(); return; }

    if (!key || key !== user.widget_token) { socket.destroy(); return; }

    const existing = bridgeManager.clientCount(user.id);
    if (existing >= MAX_WS_PER_USER) { socket.destroy(); return; }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const sub = queries.getActiveSub.get(user.id);
      const plan = sub?.plan || 'free';

      ws.userId = user.id;
      ws.plan = plan;
      ws.username = username;

      bridgeManager.addClient(user.id, ws);

      ws.on('close', () => bridgeManager.removeClient(user.id, ws));
    });
  });
});

// --- Bridge manager ---
const bridgeManager = new BridgeManager({ queries, canReceiveEvent });

function proUpgradePage(username, widget) {
  return `<!DOCTYPE html><html><head><title>Pro Feature</title>
<style>body{margin:0;background:#0a0514;color:#e0d0f0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;text-align:center}
.box{max-width:400px}h1{color:#b44dff}a{color:#ff44cc}</style></head>
<body><div class="box"><h1>Pro Feature</h1>
<p>The <strong>${widget}</strong> widget requires TikTweak Pro.</p>
<p><a href="/dashboard">Upgrade your plan</a> to unlock all widgets.</p></div></body></html>`;
}

server.listen(PORT, () => {
  console.log(`[SERVER] TikTweak running on port ${PORT}`);
});
