let Audio = null;
try { Audio = require('expo-av').Audio; } catch {}

let ws = null;
let pingTimer = null;
let reconnectTimer = null;
let dispatch = null;
let onSkip = null;
let onSearchResult = null;
let _serverUrl = '';
let _token = '';
let _username = '';

function log(...args) { console.log('[TikTweak]', ...args); }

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

  log('Connecting to', url);
  try { ws = new WebSocket(url); } catch (e) { log('WebSocket create failed:', e); return; }

  ws.onopen = () => {
    log('Connected');
    dispatch?.({ type: 'SET_CONNECTED', value: true });
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (ws?.readyState === 1) ws.send('{"type":"ping"}');
    }, 30000);
    fetchStatus();
  };

  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type !== 'ping') log('←', msg.type, msg.type === 'chat' ? msg.nickname + ': ' + (msg.message || '').slice(0, 40) : '');
      handleMessage(msg);
    } catch {}
  };

  ws.onclose = (e) => {
    log('Disconnected (code', e.code + ')');
    dispatch?.({ type: 'SET_CONNECTED', value: false });
    clearInterval(pingTimer);
    reconnectTimer = setTimeout(() => connect(serverUrl, username, token), 3000);
  };

  ws.onerror = (e) => { log('WS error:', e.message || 'unknown'); ws?.close(); };
}

export function disconnect() {
  clearInterval(pingTimer);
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
    log('→ DROPPED (not connected):', obj.type);
  }
}

async function fetchStatus() {
  try {
    log('Fetching /api/me...');
    const res = await fetch(`${_serverUrl}/api/me`, { headers: { 'Authorization': `Bearer ${_token}` } });
    const data = await res.json();
    log('Status:', data.bridgeActive ? 'bridge running' : 'bridge stopped', '| plan:', data.plan, '| user:', data.user?.username);
    dispatch?.({ type: 'SET_BRIDGE', value: !!data.bridgeActive });
    // Auto-start bridge if not running
    if (!data.bridgeActive) {
      log('Bridge not running — auto-starting for', _username);
      const startRes = await startBridge();
      log('Bridge start:', startRes.ok ? 'success' : startRes.error || 'failed');
      if (startRes.ok) {
        dispatch?.({ type: 'SET_BRIDGE', value: true });
        // Re-check after 5s — bridge may crash if not live on TikTok
        setTimeout(pollBridgeStatus, 5000);
      }
    }
  } catch (e) { log('fetchStatus error:', e.message); }
}

async function pollBridgeStatus() {
  try {
    const res = await fetch(`${_serverUrl}/api/me`, { headers: { 'Authorization': `Bearer ${_token}` } });
    const data = await res.json();
    dispatch?.({ type: 'SET_BRIDGE', value: !!data.bridgeActive });
    if (!data.bridgeActive) log('Bridge exited (not live on TikTok?)');
  } catch {}
}

export async function startBridge() {
  log('Starting bridge for', _username);
  const res = await fetch(`${_serverUrl}/api/bridge/start`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${_token}`, 'Content-Type': 'application/json' },
  });
  return res.json();
}

export async function stopBridge() {
  log('Stopping bridge');
  const res = await fetch(`${_serverUrl}/api/bridge/stop`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${_token}` },
  });
  return res.json();
}

function handleMessage(msg) {
  if (!dispatch) return;

  switch (msg.type) {
    case 'ytPlay':
      log('🎵 Queued:', msg.title);
      dispatch({ type: 'YT_PLAY', track: msg });
      break;
    case 'musicSkip':
      log('⏭ Skip');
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
      log('🔊 TTS audio from', msg.nickname);
      enqueueTTS(msg.audio, msg.nickname, msg.message);
      break;
    case 'youtubeResult':
    case 'spotifyResult':
      log('Search result:', msg.result?.slice(0, 60));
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
    log('TTS playback error:', e.message);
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
