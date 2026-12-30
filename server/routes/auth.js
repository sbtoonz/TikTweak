const express = require('express');
const crypto = require('crypto');
const { queries, genToken } = require('../db/schema');

const router = express.Router();

const TIKTOK_AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
const TIKTOK_TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
const TIKTOK_USERINFO_URL = 'https://open.tiktokapis.com/v2/user/info/';

router.get('/login', (req, res) => {
  if (!process.env.TIKTOK_CLIENT_KEY) {
    return res.redirect('/auth/dev-login');
  }

  const state = crypto.randomBytes(16).toString('hex');
  req.session.oauthState = state;

  const params = new URLSearchParams({
    client_key: process.env.TIKTOK_CLIENT_KEY,
    response_type: 'code',
    scope: 'user.info.basic',
    redirect_uri: `${process.env.BASE_URL}/auth/callback`,
    state,
  });

  res.redirect(`${TIKTOK_AUTH_URL}?${params}`);
});

// Dev login — only available when TikTok OAuth isn't configured
router.get('/dev-login', (req, res) => {
  if (process.env.TIKTOK_CLIENT_KEY) return res.redirect('/auth/login');
  res.type('html').send(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>TikTweak — Dev Login</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#0a0514;color:#e0d0f0;font-family:'Segoe UI',system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh}
.box{background:#140a24;border:1px solid #2a1a3e;border-radius:12px;padding:40px;max-width:400px;width:90%}
h2{margin-bottom:8px;color:#d580ff}
p{color:#9080a8;font-size:.9rem;margin-bottom:24px}
label{display:block;color:#9080a8;font-size:.85rem;margin-bottom:6px}
input{width:100%;padding:10px 14px;background:#0a0514;border:1px solid #2a1a3e;border-radius:6px;color:#e0d0f0;font-size:1rem;margin-bottom:16px}
input:focus{outline:none;border-color:#b44dff}
button{width:100%;padding:12px;background:linear-gradient(135deg,#b44dff,#ff44cc);color:#fff;border:none;border-radius:8px;font-size:1rem;font-weight:600;cursor:pointer}
button:hover{opacity:.9}
.warn{background:#2a1a0a;border:1px solid #664400;border-radius:8px;padding:12px;margin-bottom:20px;font-size:.85rem;color:#ffaa44}
</style></head><body>
<div class="box">
<h2>Dev Login</h2>
<p>TikTok OAuth is not configured yet. Use a test username to explore the dashboard.</p>
<div class="warn">This mode is for development only. It will be replaced by TikTok login once API keys are added.</div>
<form method="POST" action="/auth/dev-login">
<label for="username">TikTok Username</label>
<input id="username" name="username" placeholder="your_tiktok_username" required pattern="[a-zA-Z0-9_.]+" title="Letters, numbers, underscores, dots">
<button type="submit">Continue as this user</button>
</form>
</div></body></html>`);
});

router.post('/dev-login', express.urlencoded({ extended: false }), (req, res) => {
  if (process.env.TIKTOK_CLIENT_KEY) return res.redirect('/auth/login');
  const username = (req.body.username || '').trim().toLowerCase();
  if (!/^[a-z0-9_.]{1,30}$/.test(username)) return res.redirect('/auth/dev-login');

  const devId = `dev_${username}`;
  const user = queries.upsertUser.get(devId, username, username, null, genToken());
  req.session.userId = user.id;
  req.session.username = user.username;
  res.redirect('/dashboard');
});

router.get('/callback', async (req, res) => {
  const { code, state, error } = req.query;

  if (error || !code) {
    return res.redirect('/?error=auth_denied');
  }
  if (state !== req.session.oauthState) {
    return res.redirect('/?error=invalid_state');
  }
  delete req.session.oauthState;

  try {
    const tokenRes = await fetch(TIKTOK_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: process.env.TIKTOK_CLIENT_KEY,
        client_secret: process.env.TIKTOK_CLIENT_SECRET,
        code,
        grant_type: 'authorization_code',
        redirect_uri: `${process.env.BASE_URL}/auth/callback`,
      }),
    });
    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;
    if (!accessToken) throw new Error('No access token');

    const userRes = await fetch(`${TIKTOK_USERINFO_URL}?fields=open_id,union_id,display_name,avatar_url,username`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const userData = await userRes.json();
    const profile = userData.data?.user;
    if (!profile) throw new Error('No user profile');

    const user = queries.upsertUser.get(
      profile.open_id,
      profile.username || profile.open_id,
      profile.display_name || profile.username || 'Streamer',
      profile.avatar_url || null,
      genToken()
    );

    req.session.userId = user.id;
    req.session.username = user.username;
    res.redirect('/dashboard');
  } catch (err) {
    console.error('[AUTH] OAuth error:', err.message);
    res.redirect('/?error=auth_failed');
  }
});

router.get('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

function requireAuth(req, res, next) {
  if (req.session.userId) return next();
  // Fall back to Bearer token (widget token) for mobile app
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    const token = auth.slice(7);
    const user = queries.getUserByToken.get(token);
    if (user) { req.session.userId = user.id; req.session.username = user.username; return next(); }
  }
  return res.status(401).json({ error: 'Not authenticated' });
}

function loadPlan(req, res, next) {
  if (!req.session.userId) {
    req.plan = 'free';
    return next();
  }
  const row = queries.getPlan.get(req.session.userId);
  req.plan = row?.plan || 'free';
  next();
}

module.exports = { router, requireAuth, loadPlan };
