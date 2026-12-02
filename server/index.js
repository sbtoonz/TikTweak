require('dotenv').config();
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { WebSocketServer } = require('ws');
const http = require('http');
const { db, queries } = require('./db/schema');
const { router: authRouter, requireAuth, loadPlan } = require('./routes/auth');
const stripeRouter = require('./routes/stripe');
const { canAccess, canReceiveEvent } = require('./middleware/plan');
const BridgeManager = require('./bridge-manager');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;

// --- Middleware ---
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: process.env.NODE_ENV === 'production', maxAge: 30 * 24 * 60 * 60 * 1000 },
});
app.use(sessionMiddleware);

// --- Routes ---
app.use('/auth', authRouter);
app.use('/billing', stripeRouter);

// Dashboard API
app.get('/api/me', requireAuth, loadPlan, (req, res) => {
  const user = queries.getUserById.get(req.session.userId);
  const sub = queries.getActiveSub.get(req.session.userId);
  const config = queries.getConfig.get(req.session.userId);
  const bridge = queries.getActiveBridge.get(req.session.userId);
  res.json({
    user: { id: user.id, username: user.username, displayName: user.display_name, avatar: user.avatar_url },
    plan: req.plan,
    subscription: sub ? { status: sub.status, periodEnd: sub.current_period_end } : null,
    config: config ? JSON.parse(config.config) : {},
    bridgeActive: !!bridge,
  });
});

app.post('/api/config', requireAuth, express.json(), (req, res) => {
  queries.upsertConfig.run(req.session.userId, JSON.stringify(req.body));
  res.json({ ok: true });
});

// Bridge start/stop
app.post('/api/bridge/start', requireAuth, loadPlan, (req, res) => {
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

app.get('/u/:username/:widget', loadPlan, (req, res) => {
  const { username, widget } = req.params;
  if (widget.includes('..')) return res.status(403).end();

  const user = queries.getUserByUsername.get(username);
  if (!user) return res.status(404).send('User not found');

  const widgetName = widget.replace('.html', '');
  const sub = queries.getActiveSub.get(user.id);
  const plan = sub?.plan || 'free';

  if (!canAccess(plan, widget)) {
    return res.status(403).send(proUpgradePage(username, widgetName));
  }

  const fp = path.join(WIDGETS_DIR, widget);
  if (!fs.existsSync(fp)) return res.status(404).send('Widget not found');

  let html = fs.readFileSync(fp, 'utf8');
  // Inject the user's WebSocket endpoint so widgets connect to the right bridge
  const wsTag = `<script>window.__wsUrl="wss://${req.headers.host}/ws/${username}";window.__userId="${user.id}";</script>`;
  html = html.replace('</head>', wsTag + '</head>');
  res.type('html').send(html);
});

// Static assets (theme.js, gift_images, etc)
app.use('/theme.js', express.static(path.join(__dirname, '..', 'theme.js')));
app.use('/gift_images', express.static(path.join(__dirname, '..', 'gift_images')));

// Landing page & dashboard (static files)
app.use(express.static(path.join(__dirname, 'views')));

// --- WebSocket: proxy per-user bridge events to their OBS widgets ---
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  // Parse session
  sessionMiddleware(req, {}, () => {
    const match = req.url.match(/^\/ws\/([^/?]+)/);
    if (!match) { socket.destroy(); return; }
    const username = match[1];

    wss.handleUpgrade(req, socket, head, (ws) => {
      const user = queries.getUserByUsername.get(username);
      if (!user) { ws.close(4004, 'User not found'); return; }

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
