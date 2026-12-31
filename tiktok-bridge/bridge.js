const { execSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

// Auto-update tiktok-live-connector on startup
try {
  const installed = require('tiktok-live-connector/package.json').version;
  const latest = execSync('npm show tiktok-live-connector version', { cwd: __dirname, timeout: 10000 }).toString().trim();
  if (installed !== latest) {
    console.log(`[UPDATE] tiktok-live-connector ${installed} → ${latest}, updating...`);
    execSync('npm install tiktok-live-connector@latest', { cwd: __dirname, timeout: 60000, stdio: 'pipe' });
    console.log(`[UPDATE] Done`);
  }
} catch(e) { console.log('[UPDATE] Version check skipped:', e.message?.slice(0, 80)); }

const { TikTokLiveConnection } = require('tiktok-live-connector');
const { WebSocketServer } = require('ws');

// Prevent TikTok library errors from crashing the process
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught exception (kept alive):', err.message);
});
process.on('unhandledRejection', (err) => {
  console.error('[FATAL] Unhandled rejection (kept alive):', err?.message || err);
});

const economy = require('./economy');
const commands = require('./commands');
const sounds = require('./sounds');
const rules = require('./rules');
const spotify = require('./spotify');
const youtube = require('./youtube');
const obs = require('./obs');
const gamecontrol = require('./gamecontrol');

const TIKTOK_USERNAME = process.argv[2];
if (!TIKTOK_USERNAME) { console.error('[ERROR] Usage: node bridge.js <tiktok-username>'); process.exit(1); }
const IPC_MODE = process.argv.includes('--ipc') && typeof process.send === 'function';
const WS_PORT = 8765;
const HTTP_PORT = 8766;

// ── TTS ENGINE (Kokoro) ──
let ttsEngine = null;
let ttsReady = false;
let ttsEnabled = false;
let ttsVoice = 'af_heart';
let ttsSpeed = 1.0;
const ttsQueue = [];
let ttsProcessing = false;
let ttsSuppressed = false;

async function initTTS() {
  try {
    const { KokoroTTS } = require('kokoro-js');
    console.log('[TTS] Loading Kokoro model (first run downloads ~87MB)...');
    ttsEngine = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8' });
    ttsReady = true;
    console.log('[TTS] Kokoro ready');
    broadcast({ type: 'ttsStatus', ready: true });
  } catch(e) {
    console.log('[TTS] Kokoro failed to load:', e.message);
    console.log('[TTS] TTS will be unavailable');
  }
}

let ttsWaitingForAck = false;

async function processTTSQueue() {
  if (ttsProcessing || ttsWaitingForAck || !ttsQueue.length || !ttsReady || !ttsEnabled) return;
  ttsProcessing = true;
  const { nickname, message } = ttsQueue.shift();
  try {
    const text = `${nickname} says: ${message}`;
    console.log(`[TTS] Generating: "${text.substring(0, 60)}..."`);
    const audio = await ttsEngine.generate(text, { voice: ttsVoice, speed: ttsSpeed });
    const wav = audio.toWav();
    const b64 = Buffer.from(wav).toString('base64');
    broadcast({ type: 'ttsAudio', audio: b64, nickname, message });
    ttsWaitingForAck = true;
    setTimeout(() => {
      if (ttsWaitingForAck) {
        console.log('[TTS] ACK timeout — unblocking queue');
        ttsWaitingForAck = false;
        processTTSQueue();
      }
    }, 10000);
  } catch(e) {
    console.log('[TTS] Generation error:', e.message);
  }
  ttsProcessing = false;
}

function ttsAckReceived() {
  if (!ttsWaitingForAck) return;
  console.log('[TTS] Playback ACK received');
  ttsWaitingForAck = false;
  if (ttsQueue.length) setImmediate(processTTSQueue);
}

const TTS_MAX_QUEUE = 10;
let ttsDropped = 0;

function queueTTS(nickname, message) {
  if (!ttsEnabled || !ttsReady || ttsSuppressed || !message.trim()) return;
  if (ttsQueue.length >= TTS_MAX_QUEUE) {
    ttsDropped++;
    if (ttsDropped === 1) {
      console.log(`[TTS] Queue full (${TTS_MAX_QUEUE}) — skipping messages until it clears`);
      broadcast({ type: 'ttsOverloaded', dropped: ttsDropped, queueSize: TTS_MAX_QUEUE });
    }
    return;
  }
  if (ttsDropped > 0) {
    console.log(`[TTS] Queue cleared, resuming. Skipped ${ttsDropped} messages.`);
    broadcast({ type: 'ttsRecovered', dropped: ttsDropped });
    ttsDropped = 0;
  }
  ttsQueue.push({ nickname, message });
  processTTSQueue();
}

initTTS();

// Dedup: skip replayed messages from TikTok history
const seenMsgIds = new Set();
const MAX_SEEN = 500;
function isDuplicate(data) {
  const id = data.msgId || data.common?.msgId;
  if (!id) {
    console.log('[DEDUP] No msgId found');
    return false;
  }
  if (seenMsgIds.has(id)) {
    console.log(`[DEDUP] Blocked duplicate: ${id}`);
    return true;
  }
  seenMsgIds.add(id);
  if (seenMsgIds.size > MAX_SEEN) {
    const first = seenMsgIds.values().next().value;
    seenMsgIds.delete(first);
  }
  return false;
}

// Build local gift image index from gift_images/ folder
const giftImageCache = {};
const GIFT_DIR = path.join(__dirname, '..', 'gift_images');
try {
  const files = fs.readdirSync(GIFT_DIR);
  for (const f of files) {
    if (!f.endsWith('.webp') && !f.endsWith('.png')) continue;
    const namepart = f.replace(/^\d+_/, '').replace(/\.(webp|png)$/, '');
    const key = namepart.replace(/_s_/g, "'").replace(/_/g, ' ').toLowerCase();
    giftImageCache[key] = { name: namepart.replace(/_/g, ' '), file: f, image: `gift_images/${f}` };
  }
  console.log(`[GIFTS] Indexed ${Object.keys(giftImageCache).length} local gift images`);
} catch(e) { console.log('[GIFTS] No gift_images/ folder found'); }

// Gift name aliases — TikTok sometimes uses different names than the image files
const GIFT_ALIASES = { 'popular vote': 'go popular' };
for (const [alias, real] of Object.entries(GIFT_ALIASES)) {
  if (giftImageCache[real]) giftImageCache[alias] = giftImageCache[real];
}

// Static HTTP server for gift images (standalone mode only)
const STATIC_ROOT = path.join(__dirname, '..');
const MIME = { '.html':'text/html','.css':'text/css','.js':'application/javascript','.json':'application/json','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.svg':'image/svg+xml','.gif':'image/gif','.ico':'image/x-icon','.woff2':'font/woff2' };
const SOUNDS_DIR = path.join(STATIC_ROOT, 'sounds');

if (IPC_MODE) {
  console.log('[BRIDGE] Running in IPC mode (managed by TikTweak server)');
}

const httpServer = !IPC_MODE && http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Filename');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (req.method === 'POST' && req.url === '/upload-sound') {
    const filename = (req.headers['x-filename'] || '').replace(/[^a-zA-Z0-9._-]/g, '');
    if (!filename || !/\.(mp3|wav|ogg|m4a)$/i.test(filename)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid filename — use .mp3, .wav, .ogg, or .m4a' }));
      return;
    }
    if (!fs.existsSync(SOUNDS_DIR)) fs.mkdirSync(SOUNDS_DIR, { recursive: true });
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      fs.writeFileSync(path.join(SOUNDS_DIR, filename), buf);
      console.log(`[SOUNDS] Uploaded: ${filename} (${buf.length} bytes)`);
      const files = sounds.getSoundList();
      broadcast({ type: 'soundRules', rules: sounds.getRules(), files });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, filename, files }));
    });
    return;
  }

  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url.includes('..')) { res.writeHead(403); res.end(); return; }
  const rawPath = url === '/' ? 'widgets/test-panel.html' : url;
  let fp = path.join(STATIC_ROOT, rawPath);
  if (!fs.existsSync(fp) && !rawPath.startsWith('widgets/')) {
    fp = path.join(STATIC_ROOT, 'widgets', rawPath);
  }
  fs.readFile(fp, (err, data) => {
    if (err) { res.writeHead(404); res.end('404'); return; }
    const ext = path.extname(fp).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'public, max-age=60' });
    res.end(data);
  });
});
if (httpServer) httpServer.listen(HTTP_PORT, '0.0.0.0', () => console.log(`[HTTP] Serving at http://localhost:${HTTP_PORT}/`));

const clients = new Set();
let wss;

if (!IPC_MODE) {
  wss = new WebSocketServer({ host: '0.0.0.0', port: WS_PORT });

  wss.on('connection', (ws) => {
    clients.add(ws);
    console.log(`[WS] Browser connected (${clients.size} total)`);
    if (Object.keys(giftImageCache).length) {
      ws.send(JSON.stringify({ type: 'giftList', gifts: giftImageCache }));
    }
    ws.send(JSON.stringify({ type: 'ttsStatus', ready: ttsReady }));
  ws.send(JSON.stringify({ type: 'economySettings', settings: economy.getSettings() }));
  ws.send(JSON.stringify({ type: 'soundRules', rules: sounds.getRules(), files: sounds.getSoundList() }));
  ws.send(JSON.stringify({ type: 'eventRules', rules: rules.getRules() }));
  ws.send(JSON.stringify({ type: 'customCommands', commands: commands.getCustomCommands() }));
  ws.send(JSON.stringify({ type: 'spotifyStatus', ...spotify.getStatus() }));
  ws.send(JSON.stringify({ type: 'obsStatus', connected: obs.isConnected(), config: obs.getConfig() }));
  ws.send(JSON.stringify({ type: 'gameControlConfig', ...gamecontrol.getConfig() }));
  ws.on('close', () => clients.delete(ws));
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'ttsControl') {
        if (msg.enabled !== undefined) { ttsEnabled = msg.enabled; console.log(`[TTS] ${ttsEnabled ? 'Enabled' : 'Disabled'}`); }
        if (msg.voice) { ttsVoice = msg.voice; console.log(`[TTS] Voice: ${ttsVoice}`); }
        if (msg.speed) { ttsSpeed = msg.speed; console.log(`[TTS] Speed: ${ttsSpeed}`); }
        return;
      }
      if (msg.type === 'ttsPlaybackDone') { ttsAckReceived(); return; }
      if (msg.type === 'ttsSkip') {
        ttsQueue.length = 0;
        ttsWaitingForAck = false;
        broadcast({ type: 'ttsSkipPlayback' });
        return;
      }
      if (msg.type === 'ttsTest') {
        if (!ttsReady) return;
        const nick = msg.nickname || 'Test';
        const text = msg.message || 'Hello, this is a test message';
        (async () => {
          try {
            const full = `${nick} says: ${text}`;
            const audio = await ttsEngine.generate(full, { voice: ttsVoice, speed: ttsSpeed });
            const wav = audio.toWav();
            const b64 = Buffer.from(wav).toString('base64');
            broadcast({ type: 'ttsAudio', audio: b64, nickname: nick, message: text, test: true });
          } catch(e) { console.log('[TTS] Test error:', e.message); }
        })();
        return;
      }

      // Economy controls
      if (msg.type === 'economyUpdate') {
        economy.updateSettings(msg.settings);
        broadcast({ type: 'economySettings', settings: economy.getSettings() });
        return;
      }
      if (msg.type === 'economyQuery') {
        if (msg.action === 'leaderboard') ws.send(JSON.stringify({ type: 'leaderboard', data: economy.getLeaderboard(msg.limit || 10) }));
        if (msg.action === 'user') ws.send(JSON.stringify({ type: 'userInfo', data: economy.getUser(msg.username) }));
        if (msg.action === 'addPoints') { economy.addPoints(msg.username, null, msg.amount, 'admin'); ws.send(JSON.stringify({ type: 'userInfo', data: economy.getUser(msg.username) })); }
        if (msg.action === 'setPoints') { const u = economy.getUser(msg.username); const diff = msg.amount - u.points; if (diff > 0) economy.addPoints(msg.username, null, diff, 'admin'); else economy.removePoints(msg.username, Math.abs(diff)); ws.send(JSON.stringify({ type: 'userInfo', data: economy.getUser(msg.username) })); }
        return;
      }

      // Sound controls
      if (msg.type === 'soundUpdate') {
        sounds.updateRules(msg.rules);
        broadcast({ type: 'soundRules', rules: sounds.getRules(), files: sounds.getSoundList() });
        return;
      }

      // Event rules (actions & events)
      if (msg.type === 'ruleAdd') { rules.addRule(msg.rule); broadcast({ type: 'eventRules', rules: rules.getRules() }); return; }
      if (msg.type === 'ruleUpdate') { rules.updateRule(msg.id, msg.updates); broadcast({ type: 'eventRules', rules: rules.getRules() }); return; }
      if (msg.type === 'ruleDelete') { rules.deleteRule(msg.id); broadcast({ type: 'eventRules', rules: rules.getRules() }); return; }

      // Custom chat commands
      if (msg.type === 'commandAdd') { commands.registerCustom(msg.name, msg.response); broadcast({ type: 'customCommands', commands: commands.getCustomCommands() }); return; }
      if (msg.type === 'commandRemove') { commands.removeCustom(msg.name); broadcast({ type: 'customCommands', commands: commands.getCustomCommands() }); return; }

      // Subathon timer
      if (msg.type === 'subathonControl') { broadcast(msg); return; }

      // Spotify
      if (msg.type === 'spotifyConfigure') { spotify.configure(msg.clientId, msg.clientSecret); ws.send(JSON.stringify({ type: 'spotifyStatus', ...spotify.getStatus() })); return; }
      if (msg.type === 'spotifyAuth') { const url = spotify.getAuthUrl(); ws.send(JSON.stringify({ type: 'spotifyAuthUrl', url })); return; }
      if (msg.type === 'spotifyStatus') { ws.send(JSON.stringify({ type: 'spotifyStatus', ...spotify.getStatus() })); return; }
      if (msg.type === 'spotifyRequest') {
        (async () => {
          const result = await spotify.handleSongRequest(msg.username || 'Admin', msg.nickname || 'Admin', msg.query);
          ws.send(JSON.stringify({ type: 'spotifyResult', result }));
        })();
        return;
      }
      if (msg.type === 'spotifyNowPlaying') {
        (async () => {
          const track = await spotify.getCurrentTrack();
          ws.send(JSON.stringify({ type: 'spotifyNowPlaying', track }));
        })();
        return;
      }

      // YouTube
      if (msg.type === 'youtubeRequest') {
        (async () => {
          const result = await youtube.handleSongRequest(msg.username || 'Admin', msg.nickname || 'Admin', msg.query);
          ws.send(JSON.stringify({ type: 'youtubeResult', result }));
        })();
        return;
      }
      if (msg.type === 'musicProvider') { economy.updateSettings({ musicProvider: msg.provider, songRequestCost: msg.songCost, skipCost: msg.skipCost }); return; }
      if (msg.type === 'musicSkip' || msg.type === 'musicVolume') { broadcast(msg); return; }

      // Wheel
      if (msg.type === 'wheelSpin' || msg.type === 'wheelConfig') { broadcast(msg); return; }

      // OBS
      if (msg.type === 'obsConfigure') { obs.configure(msg); return; }
      if (msg.type === 'obsSceneSwitch') { obs.switchScene(msg.scene); return; }
      if (msg.type === 'obsGetScenes') { obs.getScenes(); return; }
      if (msg.type === 'obsConnect') { obs.connect(); return; }

      // Game controls
      if (msg.type === 'gameControlConfigure') { gamecontrol.configure(msg); return; }
      if (msg.type === 'keystroke') { gamecontrol.handleKeystroke(msg.keys); return; }

      console.log(`[CMD] ${msg.type}:`, JSON.stringify(msg).slice(0, 200));
      broadcast(msg);
    } catch (_) {}
  });
});
} // end if (!IPC_MODE)

// In IPC mode, receive commands from the parent server process
if (IPC_MODE) {
  process.on('message', (msg) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'ttsPlaybackDone') { ttsAckReceived(); return; }
    broadcast(msg);
  });
}

function broadcast(data) {
  if (IPC_MODE) {
    try { process.send(data); } catch {}
  } else {
    const msg = JSON.stringify(data);
    for (const ws of clients) {
      if (ws.readyState === 1) ws.send(msg);
    }
  }
}

// Wire modules to broadcast
commands.setBroadcast(broadcast);
sounds.setBroadcast(broadcast);
rules.setBroadcast(broadcast);
spotify.setBroadcast(broadcast);
youtube.setBroadcast(broadcast);
obs.setBroadcast(broadcast);
gamecontrol.setBroadcast(broadcast);

// Deep-search for user info across all known TikTok data shapes
function extractUser(data) {
  // Direct top-level fields (older library versions)
  if (data.uniqueId) return { username: data.uniqueId, nickname: data.nickname || data.uniqueId };

  // Nested under .user (some event types)
  if (data.user?.uniqueId) return { username: data.user.uniqueId, nickname: data.user.nickname || data.user.uniqueId };

  // Dig into displayText.pieces — newer TikTok data nests user here
  const pieces = data.displayText?.pieces || data.common?.displayText?.pieces;
  if (pieces) {
    for (const p of pieces) {
      const u = p.userValue?.user;
      if (u?.uniqueId) return { username: u.uniqueId, nickname: u.nickname || u.uniqueId };
      if (u?.displayId) return { username: u.displayId, nickname: u.nickname || u.displayId };
    }
  }

  // Nested under .userId
  if (data.userId) {
    return { username: String(data.userId), nickname: data.nickname || String(data.userId) };
  }

  // Search in common nested structures
  const searchPaths = [data.from, data.sender, data.userInfo, data.profile];
  for (const obj of searchPaths) {
    if (obj?.uniqueId) return { username: obj.uniqueId, nickname: obj.nickname || obj.uniqueId };
    if (obj?.username) return { username: obj.username, nickname: obj.nickname || obj.username };
  }

  // Full JSON scan for uniqueId/displayId anywhere
  const json = JSON.stringify(data);
  const uidMatch = json.match(/"uniqueId"\s*:\s*"([^"]+)"/);
  if (uidMatch) {
    const nickMatch = json.match(/"nickname"\s*:\s*"([^"]+)"/);
    return { username: uidMatch[1], nickname: nickMatch?.[1] || uidMatch[1] };
  }
  const displayIdMatch = json.match(/"displayId"\s*:\s*"([^"]+)"/);
  if (displayIdMatch) {
    const nickMatch = json.match(/"nickname"\s*:\s*"([^"]+)"/);
    return { username: displayIdMatch[1], nickname: nickMatch?.[1] || displayIdMatch[1] };
  }

  console.log('[DEBUG] extractUser fallback — keys:', Object.keys(data).join(', '), '| sample:', json.slice(0, 400));
  return { username: 'someone', nickname: 'someone' };
}

if (!IPC_MODE) console.log(`[WS] Server listening on 0.0.0.0:${WS_PORT}`);
console.log(`[TT] Connecting to @${TIKTOK_USERNAME}...`);

let tiktok;
let lastTikTokEvent = Date.now();
let heartbeatTimer = null;
let reconnecting = false;
let reconnectBackoff = 30;

function scheduleReconnect(reason, delaySec) {
  if (reconnecting) return;
  reconnecting = true;
  clearInterval(heartbeatTimer);
  // Exponential backoff: 30s → 60s → 120s → 240s, cap at 5 min
  const delay = delaySec || reconnectBackoff;
  reconnectBackoff = Math.min(reconnectBackoff * 2, 300);
  console.log(`[TT] ${reason} — reconnecting in ${delay}s (next backoff: ${reconnectBackoff}s)`);
  setTimeout(() => { reconnecting = false; connectTikTok(); }, delay * 1000);
}

function connectTikTok() {
  clearInterval(heartbeatTimer);
  reconnecting = false;
  if (tiktok) {
    try { tiktok.removeAllListeners(); tiktok.disconnect(); } catch(_) {}
  }
  tiktok = new TikTokLiveConnection(TIKTOK_USERNAME, {});

  // Suppress TTS for 5s after connecting — TikTok dumps a backlog of old chat messages
  ttsSuppressed = true;
  setTimeout(() => { ttsSuppressed = false; console.log('[TTS] Chat backlog window closed, TTS active'); }, 5000);

  tiktok.connect().then(state => {
    reconnectBackoff = 30; // Reset backoff on success
    const ri = state?.roomInfo;
    const title = ri?.title || 'unknown';
    const viewers = ri?.viewer_count ?? '?';
    console.log(`[TT] Connected! Room: "${title}" (${viewers} viewers)`);
    const data = ri?.data || ri;
    const owner = data?.owner || data?.anchor || data?.user || {};
    const followerCount = owner?.follower_count ?? owner?.follow_info?.follower_count ?? 0;
    const avatarUrl = owner?.avatar_large?.url_list?.[0] || owner?.avatar_medium?.url_list?.[0] || owner?.avatar_thumb?.url_list?.[0] || '';
    const nickname = owner?.nickname || TIKTOK_USERNAME;
    console.log(`[TT] Streamer: ${nickname} | Followers: ${followerCount}`);
    broadcast({ type: 'roomInfo', nickname, username: TIKTOK_USERNAME, followerCount, avatarUrl, viewers: parseInt(viewers) || 0, title });

    // Heartbeat: TikTok sends roomUser every ~30-60s. If nothing for 2 min, connection is dead.
    lastTikTokEvent = Date.now();
    heartbeatTimer = setInterval(() => {
      const silent = Date.now() - lastTikTokEvent;
      if (silent > 120000) {
        scheduleReconnect(`No events for ${Math.round(silent / 1000)}s`);
      }
    }, 30000);

  }).catch(err => {
    console.error(`[TT] Connection failed: ${err.message}`);
    scheduleReconnect('Connection failed');
  });

  tiktok.on('disconnected', () => scheduleReconnect('Disconnected'));
  tiktok.on('error', (err) => console.error('[TT] Error:', err.message));

  tiktok.on('rawData', (type, data) => {
    lastTikTokEvent = Date.now();
    if (type === 'WebcastChatMessage') {
      const json = JSON.stringify(data);
      const uid = json.match(/"uniqueId"\s*:\s*"([^"]+)"/);
      console.log(`[RAW-CHAT] from: ${uid ? uid[1] : '???'} | keys: ${Object.keys(data).join(',').slice(0,100)}`);
    }
  });


  tiktok.on('member', (data) => {
    if (isDuplicate(data)) return;
    const pieces = data.displayText?.pieces || data.common?.displayText?.pieces;
    if (pieces) {
      for (const p of pieces) {
        if (p.userValue?.user) console.log('[JOIN-USER]', JSON.stringify(p.userValue.user).slice(0, 300));
      }
    } else {
      console.log('[JOIN-RAW]', JSON.stringify(data).slice(0, 800));
    }
    const { username, nickname } = extractUser(data);
    console.log(`[JOIN] ${nickname}`);
    broadcast({ type: 'member', username, nickname });
    rules.processEvent('member', { username, nickname });
    sounds.triggerSound('member', { username, nickname });
  });

  tiktok.on('gift', (data) => {
    if (isDuplicate(data)) return;
    if (data.giftType === 1 && !data.repeatEnd) return;
    const { username, nickname } = extractUser(data);
    const giftName = data.giftName || data.gift?.name || data.giftDetails?.name || 'a gift';
    const repeatCount = data.repeatCount || data.gift?.repeatCount || 1;
    const diamondCount = data.diamondCount || data.gift?.diamondCount || data.giftDetails?.diamondCount || 0;
    const giftId = data.giftId || data.gift?.id || 0;
    const giftPictureUrl = data.giftPictureUrl || data.giftImage?.url?.[0] || data.giftDetails?.giftImage?.url?.[0] || data.image?.url_list?.[0] || data.image?.urlList?.[0] || '';
    if (!giftPictureUrl) console.log(`[GIFT-DEBUG] No image for "${giftName}" | keys: ${Object.keys(data).join(',').slice(0,200)}`);
    if (giftPictureUrl && giftName) {
      const key = giftName.toLowerCase();
      if (!giftImageCache[key]) {
        giftImageCache[key] = { name: giftName, image: giftPictureUrl, diamondCost: diamondCount };
        console.log(`[GIFT-CACHE] Learned image for "${giftName}"`);
      }
    }
    const finalImg = giftPictureUrl || giftImageCache[giftName.toLowerCase()]?.image || '';
    console.log(`[GIFT] ${nickname} sent ${repeatCount}x ${giftName} (${diamondCount} diamonds) img:${finalImg ? 'yes' : 'no'}`);
    const giftData = { type: 'gift', username, nickname, giftName, repeatCount, diamondCount, giftId, giftPictureUrl: finalImg };
    broadcast(giftData);
    economy.onGift(username, nickname, diamondCount * repeatCount);
    rules.processEvent('gift', giftData);
    sounds.triggerSound('gift', giftData);
  });

  tiktok.on('follow', (data) => {
    if (isDuplicate(data)) return;
    const { username, nickname } = extractUser(data);
    console.log(`[FOLLOW] ${nickname}`);
    broadcast({ type: 'follow', username, nickname });
    economy.onFollow(username, nickname);
    rules.processEvent('follow', { username, nickname });
    sounds.triggerSound('follow', { username, nickname });
  });

  tiktok.on('like', (data) => {
    if (isDuplicate(data)) return;
    const pieces = data.displayText?.pieces || data.common?.displayText?.pieces;
    if (pieces) {
      for (const p of pieces) {
        if (p.userValue?.user) console.log('[LIKE-USER]', JSON.stringify(p.userValue.user).slice(0, 300));
      }
    }
    const { username, nickname } = extractUser(data);
    const count = data.likeCount || data.totalLikeCount || data.count || data.total || 1;
    console.log(`[LIKE] ${nickname} x${count}`);
    broadcast({ type: 'like', username, nickname, count });
    economy.onLike(username, nickname, count);
    rules.processEvent('like', { username, nickname, count });
    sounds.triggerSound('like', { username, nickname, count });
  });

  tiktok.on('share', (data) => {
    if (isDuplicate(data)) return;
    const { username, nickname } = extractUser(data);
    console.log(`[SHARE] ${nickname}`);
    broadcast({ type: 'share', username, nickname });
    economy.onShare(username, nickname);
    rules.processEvent('share', { username, nickname });
    sounds.triggerSound('share', { username, nickname });
  });

  tiktok.on('chat', (data) => {
    if (isDuplicate(data)) return;
    const { username, nickname } = extractUser(data);
    const message = data.comment || data.message || data.content || '';
    const isMod = !!data.isModerator;
    const isHost = username.toLowerCase() === TIKTOK_USERNAME.toLowerCase();
    console.log(`[CHAT] ${nickname}${isMod ? ' [MOD]' : ''}${isHost ? ' [HOST]' : ''}: ${message}`);
    broadcast({ type: 'chat', username, nickname, message });
    economy.onChat(username, nickname);
    commands.handleMessage(username, nickname, message, { isMod, isHost });
    gamecontrol.handleMessage(username, nickname, message);
    rules.processEvent('chat', { username, nickname, message });
    sounds.triggerSound('chat', { username, nickname, message });
    queueTTS(nickname, message);
  });

  tiktok.on('subscribe', (data) => {
    if (isDuplicate(data)) return;
    const { username, nickname } = extractUser(data);
    console.log(`[SUB] ${nickname}`);
    broadcast({ type: 'subscribe', username, nickname });
    economy.onSubscribe(username, nickname);
    rules.processEvent('subscribe', { username, nickname });
    sounds.triggerSound('subscribe', { username, nickname });
  });

  tiktok.on('roomUser', (data) => {
    const count = parseInt(data.totalUser) || data.viewerCount || 0;
    console.log(`[ROOM] ${count} viewers`);
    broadcast({ type: 'viewerCount', count });
  });

  tiktok.on('rankUpdate', (data) => {
    console.log(`[RANK-UPDATE]`, JSON.stringify(data).slice(0, 1000));
    broadcast({ type: 'rankUpdate', data });
  });

  tiktok.on('rankText', (data) => {
    console.log(`[RANK-TEXT]`, JSON.stringify(data).slice(0, 1000));
    broadcast({ type: 'rankText', data });
  });

  tiktok.on('goalUpdate', (data) => {
    console.log(`[GOAL-UPDATE]`, JSON.stringify(data).slice(0, 1000));
    broadcast({ type: 'goalUpdate', data });
  });

  tiktok.on('hourlyRank', (data) => {
    console.log(`[HOURLY-RANK]`, JSON.stringify(data).slice(0, 1000));
    broadcast({ type: 'hourlyRank', data });
  });
}

connectTikTok();
console.log('[TT] Waiting for events...');
