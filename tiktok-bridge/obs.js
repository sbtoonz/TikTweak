const WebSocket = require('ws');

let ws = null;
let connected = false;
let config = { host: 'localhost', port: 4455, password: '' };
let broadcast = () => {};
let reconnectTimer = null;

function setBroadcast(fn) { broadcast = fn; }

function configure(opts) {
  config = { ...config, ...opts };
  if (ws) ws.close();
  connect();
}

function connect() {
  if (ws) { try { ws.close(); } catch(_) {} }
  clearTimeout(reconnectTimer);
  const url = `ws://${config.host}:${config.port}`;
  try { ws = new WebSocket(url); } catch(e) { return; }

  ws.on('open', () => {
    console.log('[OBS] WebSocket connected');
    if (config.password) {
      // OBS WS v5 auth — simplified, sends Identify
      ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, authentication: config.password } }));
    } else {
      ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1 } }));
    }
  });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.op === 2) { // Identified
        connected = true;
        console.log('[OBS] Identified with OBS');
        broadcast({ type: 'obsStatus', connected: true });
      }
      if (msg.op === 7) { // RequestResponse
        broadcast({ type: 'obsResponse', id: msg.d?.requestId, data: msg.d });
      }
    } catch(_) {}
  });

  ws.on('close', () => {
    connected = false;
    broadcast({ type: 'obsStatus', connected: false });
    reconnectTimer = setTimeout(connect, 10000);
  });

  ws.on('error', () => {});
}

function switchScene(sceneName) {
  if (!connected || !ws) return false;
  ws.send(JSON.stringify({
    op: 6,
    d: { requestType: 'SetCurrentProgramScene', requestId: 'scene-' + Date.now(), requestData: { sceneName } }
  }));
  console.log(`[OBS] Switching to scene: ${sceneName}`);
  return true;
}

function getScenes() {
  if (!connected || !ws) return;
  ws.send(JSON.stringify({
    op: 6,
    d: { requestType: 'GetSceneList', requestId: 'scenes-' + Date.now() }
  }));
}

function isConnected() { return connected; }
function getConfig() { return { host: config.host, port: config.port, hasPassword: !!config.password }; }

module.exports = { setBroadcast, configure, connect, switchScene, getScenes, isConnected, getConfig };
