const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const CREDS_PATH = path.join(__dirname, '..', 'data', 'spotify.json');
const REDIRECT_PORT = 8767;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/callback`;
const SCOPES = 'user-modify-playback-state user-read-playback-state user-read-currently-playing';

let creds = { clientId: '', clientSecret: '', accessToken: '', refreshToken: '', expiresAt: 0 };
let broadcast = () => {};
let queue = [];
let currentTrack = null;

function setBroadcast(fn) { broadcast = fn; }

function loadCreds() {
  try {
    if (fs.existsSync(CREDS_PATH)) creds = { ...creds, ...JSON.parse(fs.readFileSync(CREDS_PATH, 'utf8')) };
  } catch (_) {}
}

function saveCreds() {
  try {
    const dir = path.dirname(CREDS_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(CREDS_PATH, JSON.stringify(creds, null, 2));
  } catch (_) {}
}

function isConfigured() { return !!(creds.clientId && creds.clientSecret); }
function isAuthed() { return !!(creds.accessToken && creds.refreshToken); }

function getAuthUrl() {
  if (!isConfigured()) return null;
  return `https://accounts.spotify.com/authorize?client_id=${creds.clientId}&response_type=code&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&scope=${encodeURIComponent(SCOPES)}`;
}

async function fetchJson(url, opts) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = (u.protocol === 'https:' ? require('https') : http).request(u, {
      method: opts.method || 'GET',
      headers: opts.headers || {},
    }, (res) => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(body || '{}') }); }
        catch (_) { resolve({ status: res.statusCode, data: {} }); }
      });
    });
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

async function exchangeCode(code) {
  const auth = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString('base64');
  const body = `grant_type=authorization_code&code=${code}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`;
  const res = await fetchJson('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Authorization': `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (res.data.access_token) {
    creds.accessToken = res.data.access_token;
    creds.refreshToken = res.data.refresh_token || creds.refreshToken;
    creds.expiresAt = Date.now() + (res.data.expires_in || 3600) * 1000;
    saveCreds();
    console.log('[SPOTIFY] Authorized successfully');
    return true;
  }
  console.log('[SPOTIFY] Auth failed:', res.data);
  return false;
}

async function refreshAccess() {
  if (!creds.refreshToken) return false;
  const auth = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString('base64');
  const body = `grant_type=refresh_token&refresh_token=${creds.refreshToken}`;
  const res = await fetchJson('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Authorization': `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (res.data.access_token) {
    creds.accessToken = res.data.access_token;
    creds.expiresAt = Date.now() + (res.data.expires_in || 3600) * 1000;
    saveCreds();
    return true;
  }
  return false;
}

async function ensureToken() {
  if (Date.now() > creds.expiresAt - 60000) await refreshAccess();
  return !!creds.accessToken;
}

async function spotifyApi(endpoint, method = 'GET', body) {
  if (!await ensureToken()) return null;
  const opts = {
    method,
    headers: { 'Authorization': `Bearer ${creds.accessToken}`, 'Content-Type': 'application/json' },
  };
  if (body) opts.body = JSON.stringify(body);
  return fetchJson(`https://api.spotify.com/v1${endpoint}`, opts);
}

async function search(query) {
  const res = await spotifyApi(`/search?q=${encodeURIComponent(query)}&type=track&limit=1`);
  if (res?.data?.tracks?.items?.length) {
    const t = res.data.tracks.items[0];
    return { uri: t.uri, name: t.name, artist: t.artists[0]?.name, album: t.album?.name, duration: t.duration_ms, image: t.album?.images?.[0]?.url };
  }
  return null;
}

async function addToQueue(uri) {
  return spotifyApi(`/me/player/queue?uri=${encodeURIComponent(uri)}`, 'POST');
}

async function getCurrentTrack() {
  const res = await spotifyApi('/me/player/currently-playing');
  if (res?.data?.item) {
    const t = res.data.item;
    return { name: t.name, artist: t.artists[0]?.name, image: t.album?.images?.[0]?.url, playing: res.data.is_playing };
  }
  return null;
}

async function handleSongRequest(username, nickname, query) {
  if (!isAuthed()) return 'Spotify not connected';
  const track = await search(query);
  if (!track) return `No results for "${query}"`;
  const result = await addToQueue(track.uri);
  if (result?.status === 204 || result?.status === 200) {
    queue.push({ username, nickname, track, time: Date.now() });
    broadcast({ type: 'songQueued', username, nickname, track });
    return `🎵 Queued: ${track.name} by ${track.artist}`;
  }
  return 'Failed to queue — is Spotify playing on a device?';
}

// OAuth callback server
let authServer = null;
function startAuthServer() {
  if (authServer) return;
  authServer = http.createServer(async (req, res) => {
    if (req.url?.startsWith('/callback')) {
      const url = new URL(req.url, `http://localhost:${REDIRECT_PORT}`);
      const code = url.searchParams.get('code');
      if (code) {
        const ok = await exchangeCode(code);
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(ok ? '<h1>Spotify connected! You can close this tab.</h1>' : '<h1>Auth failed — check console</h1>');
        broadcast({ type: 'spotifyStatus', connected: ok, configured: isConfigured() });
      } else {
        res.writeHead(400); res.end('No code');
      }
    } else {
      res.writeHead(404); res.end();
    }
  });
  authServer.listen(REDIRECT_PORT, '127.0.0.1', () => console.log(`[SPOTIFY] Auth callback on :${REDIRECT_PORT}`));
}

function configure(clientId, clientSecret) {
  creds.clientId = clientId;
  creds.clientSecret = clientSecret;
  saveCreds();
  startAuthServer();
}

function getStatus() {
  return { configured: isConfigured(), connected: isAuthed(), queue: queue.slice(-10) };
}

function getQueue() { return queue; }

loadCreds();
if (isConfigured()) startAuthServer();
console.log(`[SPOTIFY] ${isConfigured() ? (isAuthed() ? 'Connected' : 'Configured (not authed)') : 'Not configured'}`);

module.exports = {
  setBroadcast, configure, getAuthUrl, getStatus, getQueue,
  handleSongRequest, search, getCurrentTrack,
};
