const express = require('express');
const crypto = require('crypto');
const { queries, genToken } = require('../db/schema');

const router = express.Router();

const TIKTOK_AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
const TIKTOK_TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
const TIKTOK_USERINFO_URL = 'https://open.tiktokapis.com/v2/user/info/';

router.get('/login', (req, res) => {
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
  if (!req.session.userId) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  next();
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
