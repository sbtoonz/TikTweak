let Audio = null;
try { Audio = require('expo-av').Audio; } catch {}

let ws = null;
let pingTimer = null;
let reconnectTimer = null;
let dispatch = null;
let onSkip = null;
let onSearchResult = null;
let ttsQueue = [];
let ttsPlaying = false;
let currentSound = null;

export function setDispatch(d) { dispatch = d; }
export function setOnSkip(fn) { onSkip = fn; }
export function setOnSearchResult(fn) { onSearchResult = fn; }

export function connect(serverUrl, username, token) {
  disconnect();
  _serverUrl = serverUrl.replace(/\/$/, '');
  _token = token;

  const proto = serverUrl.startsWith('https') ? 'wss' : 'ws';
  const host = serverUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const url = `${proto}://${host}/ws/${encodeURIComponent(username)}?key=${encodeURIComponent(token)}`;

  try { ws = new WebSocket(url); } catch { return; }

  ws.onopen = () => {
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
      handleMessage(msg);
    } catch {}
  };

  ws.onclose = () => {
    dispatch?.({ type: 'SET_CONNECTED', value: false });
    clearInterval(pingTimer);
    reconnectTimer = setTimeout(() => connect(serverUrl, username, token), 3000);
  };

  ws.onerror = () => ws?.close();
}

let _serverUrl = '';
let _token = '';

async function fetchStatus() {
  try {
    const res = await fetch(`${_serverUrl}/api/me`, { headers: { 'Authorization': `Bearer ${_token}` } });
    const data = await res.json();
    dispatch?.({ type: 'SET_BRIDGE', value: !!data.bridgeActive });
    if (data.config?.musicProvider) dispatch?.({ type: 'ECONOMY_SETTINGS', settings: { musicProvider: data.config.musicProvider, songRequestCost: data.config.songRequestCost, skipCost: data.config.skipCost } });
  } catch {}
}

export async function startBridge(username) {
  const res = await fetch(`${_serverUrl}/api/bridge/start`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${_token}`, 'Content-Type': 'application/json' },
  });
  return res.json();
}

export async function stopBridge() {
  const res = await fetch(`${_serverUrl}/api/bridge/stop`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${_token}` },
  });
  return res.json();
}

export function disconnect() {
  clearInterval(pingTimer);
  clearTimeout(reconnectTimer);
  if (ws) { try { ws.onclose = null; ws.close(); } catch {} ws = null; }
  dispatch?.({ type: 'SET_CONNECTED', value: false });
  dispatch?.({ type: 'CLEAR' });
}

export function send(obj) {
  if (ws?.readyState === 1) ws.send(JSON.stringify(obj));
}

function handleMessage(msg) {
  if (!dispatch) return;

  switch (msg.type) {
    case 'ytPlay':
      dispatch({ type: 'YT_PLAY', track: msg });
      break;
    case 'musicSkip':
      onSkip?.();
      break;
    case 'musicVolume':
      dispatch({ type: 'SET_VOLUME', value: msg.volume || 50 });
      break;
    case 'chat':
      dispatch({ type: 'CHAT_MSG', msg: { name: msg.nickname, text: msg.message, bot: false, id: Date.now() + Math.random() } });
      break;
    case 'chatbotReply':
      dispatch({ type: 'CHAT_MSG', msg: { name: 'Bot', text: msg.message, bot: true, id: Date.now() + Math.random() } });
      break;
    case 'ttsStatus':
      dispatch({ type: 'TTS_STATUS', ready: !!msg.ready });
      break;
    case 'ttsAudio':
      enqueueTTS(msg.audio, msg.nickname, msg.message);
      break;
    case 'youtubeResult':
    case 'spotifyResult':
      onSearchResult?.(msg.result);
      break;
    case 'economySettings':
      dispatch({ type: 'ECONOMY_SETTINGS', settings: msg.settings });
      break;
    case 'spotifyStatus':
      dispatch({ type: 'SPOTIFY_STATUS', connected: !!msg.connected, configured: !!msg.configured });
      break;
  }
}

async function enqueueTTS(b64, nickname, message) {
  ttsQueue.push({ b64, nickname, message });
  processTTSQueue();
}

async function processTTSQueue() {
  if (ttsPlaying || !ttsQueue.length) return;
  ttsPlaying = true;
  const { b64 } = ttsQueue.shift();
  try {
    if (!Audio) { ttsPlaying = false; return; }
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
  } catch {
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
