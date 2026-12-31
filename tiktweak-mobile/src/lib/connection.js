let Audio = null;
try { Audio = require('expo-av').Audio; } catch {}

let ws = null;
let pingTimer = null;
let reconnectTimer = null;
let statusPollTimer = null;
let dispatch = null;
let onSkip = null;
let onSearchResult = null;
let _serverUrl = '';
let _token = '';
let _username = '';

function log(...args) { console.log('[TikTweak]', new Date().toLocaleTimeString(), ...args); }

export function setDispatch(d) { dispatch = d; }
export function setOnSkip(fn) { onSkip = fn; }
export function setOnSearchResult(fn) { onSearchResult = fn; }

export function connect(serverUrl, username, token) {
  disconnect();
  _serverUrl = serverUrl.replace(/\/$/, '');
  _token = token;
  _username = username;

  const proto = serverUrl.startsWith('https') ? 'wss' : 'ws';
  const host = serverUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const url = `${proto}://${host}/ws/${encodeURIComponent(username)}?key=${encodeURIComponent(token)}`;

  log('WS connecting to', host);
  try { ws = new WebSocket(url); } catch (e) { log('WS create failed:', e.message); return; }

  ws.onopen = () => {
    log('WS connected');
    dispatch?.({ type: 'SET_CONNECTED', value: true });
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (ws?.readyState === 1) ws.send('{"type":"ping"}');
    }, 30000);
    // Check bridge status now, then poll every 5s
    pollBridgeStatus();
    clearInterval(statusPollTimer);
    statusPollTimer = setInterval(pollBridgeStatus, 5000);
  };

  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type !== 'ping') log('←', msg.type, msg.type === 'chat' ? (msg.nickname + ': ' + (msg.message || '').slice(0, 40)) : msg.type === 'ytPlay' ? msg.title : '');
      handleMessage(msg);
    } catch {}
  };

  ws.onclose = (e) => {
    log('WS disconnected (code', e.code + ')');
    dispatch?.({ type: 'SET_CONNECTED', value: false });
    clearInterval(pingTimer);
    clearInterval(statusPollTimer);
    reconnectTimer = setTimeout(() => connect(serverUrl, username, token), 3000);
  };

  ws.onerror = (e) => { log('WS error:', e.message || 'unknown'); ws?.close(); };
}

export function disconnect() {
  clearInterval(pingTimer);
  clearInterval(statusPollTimer);
  clearTimeout(reconnectTimer);
  if (ws) { try { ws.onclose = null; ws.close(); } catch {} ws = null; }
  dispatch?.({ type: 'SET_CONNECTED', value: false });
  dispatch?.({ type: 'CLEAR' });
}

export function send(obj) {
  if (ws?.readyState === 1) {
    log('→', obj.type);
    ws.send(JSON.stringify(obj));
  } else {
    log('→ DROPPED (ws not open):', obj.type);
  }
}

async function pollBridgeStatus() {
  try {
    const res = await fetch(`${_serverUrl}/api/me`, { headers: { 'Authorization': `Bearer ${_token}` } });
    if (!res.ok) { log('pollBridgeStatus: HTTP', res.status); return; }
    const data = await res.json();
    const running = !!data.bridgeActive;
    log('pollBridgeStatus:', running ? 'RUNNING' : 'STOPPED', '| user:', data.user?.username);
    dispatch?.({ type: 'SET_BRIDGE', value: running });

    // Auto-start if not running
    if (!running) {
      log('Auto-starting bridge for', _username);
      try {
        const startRes = await startBridge();
        log('Bridge start response:', JSON.stringify(startRes));
        if (startRes.ok) {
          dispatch?.({ type: 'SET_BRIDGE', value: true });
        } else if (startRes.error === 'Bridge already running') {
          log('Bridge already running (race condition) — marking as running');
          dispatch?.({ type: 'SET_BRIDGE', value: true });
        }
      } catch (e) { log('Bridge start fetch error:', e.message); }
    }
  } catch (e) { log('pollBridgeStatus error:', e.message); }
}

export async function startBridge() {
  log('POST /api/bridge/start');
  const res = await fetch(`${_serverUrl}/api/bridge/start`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${_token}`, 'Content-Type': 'application/json' },
  });
  const body = await res.json();
  log('Bridge start:', res.status, JSON.stringify(body));
  return body;
}

export async function stopBridge() {
  log('POST /api/bridge/stop');
  const res = await fetch(`${_serverUrl}/api/bridge/stop`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${_token}` },
  });
  const body = await res.json();
  log('Bridge stop:', res.status, JSON.stringify(body));
  return body;
}

function handleMessage(msg) {
  if (!dispatch) return;

  switch (msg.type) {
    case 'ytPlay':
      log('🎵 Queued:', msg.title);
      dispatch({ type: 'YT_PLAY', track: msg });
      break;
    case 'musicSkip':
      log('⏭ Skip received');
      onSkip?.();
      break;
    case 'musicVolume':
      dispatch({ type: 'SET_VOLUME', value: msg.volume || 50 });
      break;
    case 'chat':
      dispatch({ type: 'CHAT_MSG', msg: { name: msg.nickname, text: msg.message, bot: false, id: Date.now() + Math.random() } });
      break;
    case 'chatbotReply':
      log('🤖', msg.message?.slice(0, 60));
      dispatch({ type: 'CHAT_MSG', msg: { name: 'Bot', text: msg.message, bot: true, id: Date.now() + Math.random() } });
      break;
    case 'ttsStatus':
      log('TTS:', msg.ready ? 'ready' : 'not ready');
      dispatch({ type: 'TTS_STATUS', ready: !!msg.ready });
      break;
    case 'ttsAudio':
      log('🔊 TTS from', msg.nickname);
      enqueueTTS(msg.audio, msg.nickname, msg.message);
      break;
    case 'youtubeResult':
    case 'spotifyResult':
      log('Search:', msg.result?.slice(0, 60));
      onSearchResult?.(msg.result);
      break;
    case 'economySettings':
      log('Economy settings received');
      dispatch({ type: 'ECONOMY_SETTINGS', settings: msg.settings });
      break;
    case 'spotifyStatus':
      dispatch({ type: 'SPOTIFY_STATUS', connected: !!msg.connected, configured: !!msg.configured });
      break;
  }
}

let ttsQueue = [];
let ttsPlaying = false;
let currentSound = null;

async function enqueueTTS(b64, nickname, message) {
  ttsQueue.push({ b64, nickname, message });
  processTTSQueue();
}

async function processTTSQueue() {
  if (ttsPlaying || !ttsQueue.length) return;
  ttsPlaying = true;
  const { b64 } = ttsQueue.shift();
  try {
    if (!Audio) { log('TTS skipped — expo-av not available'); ttsPlaying = false; return; }
    await Audio.setAudioModeAsync({ staysActiveInBackground: true, playsInSilentModeIOS: true });
    const { sound } = await Audio.Sound.createAsync({ uri: 'data:audio/wav;base64,' + b64 });
    currentSound = sound;
    sound.setOnPlaybackStatusUpdate((status) => {
      if (status.didJustFinish) {
        sound.unloadAsync();
        currentSound = null;
        ttsPlaying = false;
        send({ type: 'ttsPlaybackDone' });
        setTimeout(processTTSQueue, 200);
      }
    });
    await sound.playAsync();
  } catch (e) {
    log('TTS error:', e.message);
    ttsPlaying = false;
    processTTSQueue();
  }
}

export function skipTTS() {
  ttsQueue.length = 0;
  if (currentSound) { currentSound.stopAsync().catch(() => {}); currentSound = null; }
  ttsPlaying = false;
  send({ type: 'ttsSkip' });
}
