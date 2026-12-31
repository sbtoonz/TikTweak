const { fork } = require('child_process');
const path = require('path');

const BRIDGE_SCRIPT = path.join(__dirname, '..', 'tiktok-bridge', 'bridge.js');

class BridgeManager {
  constructor({ queries, canReceiveEvent }) {
    this.queries = queries;
    this.canReceiveEvent = canReceiveEvent;
    this.bridges = new Map();   // userId -> { process, clients: Set<ws> }
    this.clients = new Map();   // userId -> Set<ws>
  }

  start(userId, tiktokUsername, plan) {
    if (this.bridges.has(userId)) {
      throw new Error('Bridge already running');
    }

    // Spawn bridge as child process with IPC
    const child = fork(BRIDGE_SCRIPT, [tiktokUsername, '--ipc'], {
      cwd: path.join(__dirname, '..', 'tiktok-bridge'),
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      env: {
        ...process.env,
        TIKTWEAK_USER_ID: String(userId),
        TIKTWEAK_MODE: 'managed',
        // Disable the bridge's own HTTP/WS servers — we proxy instead
        TIKTWEAK_NO_LISTEN: '1',
      },
    });

    const entry = { process: child, plan, username: tiktokUsername };
    this.bridges.set(userId, entry);

    child.on('message', (msg) => {
      // Look up plan live — don't cache, so upgrades take effect immediately
      const sub = this.queries.getActiveSub.get(userId);
      const currentPlan = sub?.plan || 'free';
      this.broadcast(userId, msg, currentPlan);
    });

    child.stdout.on('data', (data) => {
      console.log(`[BRIDGE:${tiktokUsername}] ${data.toString().trim()}`);
    });

    child.stderr.on('data', (data) => {
      console.error(`[BRIDGE:${tiktokUsername}] ${data.toString().trim()}`);
    });

    child.on('exit', (code) => {
      console.log(`[BRIDGE:${tiktokUsername}] Exited (code ${code})`);
      this.bridges.delete(userId);
      this.queries.deleteBridgeSession.run(userId);
      // Auto-restart if it crashed (not a manual stop)
      if (code !== 0 && code !== null && !entry._stopped) {
        console.log(`[BRIDGE:${tiktokUsername}] Crashed — restarting in 10s`);
        setTimeout(() => {
          try { this.start(userId, tiktokUsername, plan); } catch {}
        }, 10000);
      }
    });

    this.queries.deleteBridgeSession.run(userId);
    this.queries.createBridgeSession.run(userId, tiktokUsername, child.pid);

    console.log(`[BRIDGE:${tiktokUsername}] Started (pid ${child.pid}) for user ${userId}`);
  }

  stop(userId) {
    const entry = this.bridges.get(userId);
    if (!entry) return;
    entry._stopped = true;
    entry.process.kill();
    this.bridges.delete(userId);
    this.queries.deleteBridgeSession.run(userId);
  }

  broadcast(userId, msg, plan) {
    const clients = this.clients.get(userId);
    if (!clients?.size) return;

    // Plan-gate: filter events the user's plan can't receive
    if (msg.type && !this.canReceiveEvent(plan, msg.type)) return;

    const payload = JSON.stringify(msg);
    for (const ws of clients) {
      if (ws.readyState === 1) ws.send(payload);
    }
  }

  addClient(userId, ws) {
    if (!this.clients.has(userId)) {
      this.clients.set(userId, new Set());
    }
    this.clients.get(userId).add(ws);

    // Forward messages from OBS widgets back to the bridge (ttsPlaybackDone, etc)
    ws.on('message', (raw) => {
      const entry = this.bridges.get(userId);
      if (!entry) return;
      try {
        const msg = JSON.parse(raw);
        entry.process.send(msg);
      } catch {}
    });
  }

  clientCount(userId) {
    return this.clients.get(userId)?.size || 0;
  }

  removeClient(userId, ws) {
    const set = this.clients.get(userId);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) this.clients.delete(userId);
  }

  stopAll() {
    for (const [userId, entry] of this.bridges) {
      entry.process.kill();
      this.queries.deleteBridgeSession.run(userId);
    }
    this.bridges.clear();
  }
}

module.exports = BridgeManager;
