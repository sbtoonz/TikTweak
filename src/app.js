// app.js — TikTok OBS Overlay Manager frontend
let config = {};
let ws = null;
let giftCache = {};
const names = ['CyberWolf','NeonGhost','PixelQueen','ShadowFox','StarDust','MoonRider','VoidWalker','ZeroKing','NightOwl','BlazeDemon'];
const rName = () => names[Math.floor(Math.random()*names.length)];

// ── THEME PRESETS ──
const PRESETS = [
  { name: 'Cyberpunk', colorPrimary:'#b44dff', colorPrimaryBright:'#d580ff', colorPrimaryDim:'#7b2fba', colorAccent:'#ff44cc', colorGold:'#ffd700', colorGreen:'#44ffaa', colorText:'#e0d0f0', colorBg:'#0a0514', fontHeading:'Orbitron', fontBody:'Rajdhani', fontMono:'Share Tech Mono' },
  { name: 'Neon Pink', colorPrimary:'#ff2d8a', colorPrimaryBright:'#ff6eb4', colorPrimaryDim:'#aa1d5c', colorAccent:'#ff44cc', colorGold:'#ffd700', colorGreen:'#44ffaa', colorText:'#ffe0f0', colorBg:'#120812', fontHeading:'Bungee', fontBody:'Poppins', fontMono:'Fira Code' },
  { name: 'Ocean', colorPrimary:'#00bcd4', colorPrimaryBright:'#4dd0e1', colorPrimaryDim:'#00838f', colorAccent:'#ff9800', colorGold:'#ffb300', colorGreen:'#26a69a', colorText:'#e0f7fa', colorBg:'#071318', fontHeading:'Montserrat', fontBody:'Inter', fontMono:'JetBrains Mono' },
  { name: 'Emerald', colorPrimary:'#00e676', colorPrimaryBright:'#69f0ae', colorPrimaryDim:'#00a152', colorAccent:'#ff6e40', colorGold:'#ffd740', colorGreen:'#00e676', colorText:'#e0f2e9', colorBg:'#061a0e', fontHeading:'Orbitron', fontBody:'Rajdhani', fontMono:'Share Tech Mono' },
  { name: 'Lava', colorPrimary:'#ff5722', colorPrimaryBright:'#ff8a65', colorPrimaryDim:'#bf360c', colorAccent:'#ffc107', colorGold:'#ffd700', colorGreen:'#ff9800', colorText:'#fff3e0', colorBg:'#1a0a05', fontHeading:'Bungee', fontBody:'Montserrat', fontMono:'Fira Code' },
  { name: 'Ice', colorPrimary:'#90caf9', colorPrimaryBright:'#bbdefb', colorPrimaryDim:'#42a5f5', colorAccent:'#ce93d8', colorGold:'#fff59d', colorGreen:'#80cbc4', colorText:'#e3f2fd', colorBg:'#0a1020', fontHeading:'Montserrat', fontBody:'Inter', fontMono:'JetBrains Mono' },
  { name: 'Sunset', colorPrimary:'#ff7043', colorPrimaryBright:'#ff9e80', colorPrimaryDim:'#d84315', colorAccent:'#ab47bc', colorGold:'#ffd54f', colorGreen:'#66bb6a', colorText:'#fbe9e7', colorBg:'#1a0e08', fontHeading:'Poppins', fontBody:'Rajdhani', fontMono:'Share Tech Mono' },
  { name: 'Monochrome', colorPrimary:'#aaaaaa', colorPrimaryBright:'#dddddd', colorPrimaryDim:'#666666', colorAccent:'#ffffff', colorGold:'#cccccc', colorGreen:'#bbbbbb', colorText:'#e0e0e0', colorBg:'#111111', fontHeading:'Inter', fontBody:'Inter', fontMono:'JetBrains Mono' },
];

// ── TAB SWITCHING ──
document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
  });
});

// ── CONFIG MANAGEMENT ──
async function loadConfig() {
  try {
    if (window.__TAURI__) {
      config = await window.__TAURI__.core.invoke('get_config');
    } else {
      const script = document.createElement('script');
      script.src = '../config.js';
      document.head.appendChild(script);
      await new Promise(r => setTimeout(r, 150));
      config = window.OVERLAY_CONFIG || {};
    }
  } catch(e) { console.error('Failed to load config:', e); config = {}; }
  applyConfigToUI();
}

function applyConfigToUI() {
  const t = config.theme || {};
  document.querySelectorAll('input[type="color"]').forEach(el => {
    if (t[el.dataset.key]) el.value = t[el.dataset.key];
  });
  document.querySelectorAll('select[data-key]').forEach(el => {
    if (t[el.dataset.key]) el.value = t[el.dataset.key];
  });
  if (config.tiktokUsername) document.getElementById('username').value = config.tiktokUsername;
  const w = config.widgets || {};
  if (w.momentNotify?.thresholds) {
    document.querySelectorAll('[data-widget="momentNotify"]').forEach(el => {
      el.value = w.momentNotify.thresholds[parseInt(el.dataset.idx)] || '';
    });
  }
  document.querySelectorAll('[data-widget="topGift"]').forEach(el => {
    if (w.topGift?.[el.dataset.field]) el.value = w.topGift[el.dataset.field];
  });
  document.querySelectorAll('[data-widget="subGoal"]').forEach(el => {
    if (w.subGoal?.[el.dataset.field] !== undefined) el.value = w.subGoal[el.dataset.field];
  });
  const tts = config.tts || {};
  if (tts.enabled) { const el = document.getElementById('tts-enabled'); if (el) { el.checked = true; document.getElementById('tts-toggle-label').textContent = 'TTS On'; } }
  if (tts.voice) { const el = document.getElementById('tts-voice'); if (el) el.value = tts.voice; }
  if (tts.speed) { const el = document.getElementById('tts-speed'); if (el) { el.value = tts.speed; document.getElementById('tts-speed-val').textContent = tts.speed + 'x'; } }
  if (tts.volume !== undefined) { const el = document.getElementById('tts-volume'); if (el) { el.value = tts.volume; ttsVolume = tts.volume / 100; document.getElementById('tts-vol-val').textContent = tts.volume + '%'; } }
  if (tts.minLength) { const el = document.getElementById('tts-min-length'); if (el) el.value = tts.minLength; }
  if (tts.maxLength) { const el = document.getElementById('tts-max-length'); if (el) el.value = tts.maxLength; }
  if (tts.skipWords) { const el = document.getElementById('tts-skip-words'); if (el) el.value = tts.skipWords; }
  const m = config.music || {};
  if (m.provider) { const el = document.getElementById('music-provider'); if (el) el.value = m.provider; }
  if (m.songCost !== undefined) { const el = document.getElementById('music-song-cost'); if (el) el.value = m.songCost; }
  if (m.skipCost !== undefined) { const el = document.getElementById('music-skip-cost'); if (el) el.value = m.skipCost; }
  // Gift counter
  if (w.giftCounter) {
    if (w.giftCounter.gift) document.getElementById('gc-gift').value = w.giftCounter.gift;
    if (w.giftCounter.goal !== undefined) document.getElementById('gc-goal').value = w.giftCounter.goal;
    if (w.giftCounter.title) document.getElementById('gc-title').value = w.giftCounter.title;
    updateGiftCounterUrl();
  }
  // Follower count
  if (w.followerCount) {
    const el = document.getElementById('fc-show-profile');
    if (el) el.checked = w.followerCount.showProfile !== false;
    updateFollowerCountUrl();
  }
  // Alert colors
  if (w.alertColors) {
    if (w.alertColors.gift) document.getElementById('alert-color-gift').value = w.alertColors.gift;
    if (w.alertColors.follow) document.getElementById('alert-color-follow').value = w.alertColors.follow;
    if (w.alertColors.sub) document.getElementById('alert-color-sub').value = w.alertColors.sub;
    if (w.alertColors.misc) document.getElementById('alert-color-misc').value = w.alertColors.misc;
  }
  updateAllPreviews();
  updateFontSamples();
  updateWidgetPreviews();
  highlightActivePreset();
}

let _saveTimer;
function debouncedSave() { clearTimeout(_saveTimer); _saveTimer = setTimeout(() => saveConfig(true), 500); }

async function saveConfig(silent) {
  config.theme = config.theme || {};
  document.querySelectorAll('input[type="color"][data-key]').forEach(el => {
    config.theme[el.dataset.key] = el.value;
  });
  document.querySelectorAll('select[data-key]').forEach(el => {
    config.theme[el.dataset.key] = el.value;
  });
  config.tiktokUsername = document.getElementById('username').value.trim();
  config.widgets = config.widgets || {};
  config.widgets.momentNotify = config.widgets.momentNotify || {};
  config.widgets.momentNotify.thresholds = [];
  document.querySelectorAll('[data-widget="momentNotify"]').forEach(el => {
    config.widgets.momentNotify.thresholds[parseInt(el.dataset.idx)] = parseInt(el.value) || 500;
  });
  document.querySelectorAll('[data-widget="topGift"]').forEach(el => {
    config.widgets.topGift = config.widgets.topGift || {};
    config.widgets.topGift[el.dataset.field] = el.value;
  });
  document.querySelectorAll('[data-widget="subGoal"]').forEach(el => {
    config.widgets.subGoal = config.widgets.subGoal || {};
    const v = el.type === 'number' ? parseInt(el.value) || 0 : el.value;
    config.widgets.subGoal[el.dataset.field] = v;
  });
  config.tts = {
    enabled: document.getElementById('tts-enabled')?.checked || false,
    voice: document.getElementById('tts-voice')?.value || 'af_heart',
    speed: parseFloat(document.getElementById('tts-speed')?.value) || 1.0,
    volume: parseInt(document.getElementById('tts-volume')?.value) || 100,
    minLength: parseInt(document.getElementById('tts-min-length')?.value) || 1,
    maxLength: parseInt(document.getElementById('tts-max-length')?.value) || 0,
    skipWords: document.getElementById('tts-skip-words')?.value || '',
  };
  config.music = {
    provider: document.getElementById('music-provider')?.value || 'youtube',
    songCost: parseInt(document.getElementById('music-song-cost')?.value) || 0,
    skipCost: parseInt(document.getElementById('music-skip-cost')?.value) || 0,
  };
  try {
    if (window.__TAURI__) {
      await window.__TAURI__.core.invoke('save_config', { config: JSON.stringify(config) });
      if (!silent) showToast('Settings saved!');
    } else {
      console.log('Config:', JSON.stringify(config, null, 2));
      showToast('Logged to console (no Tauri)');
    }
  } catch(e) { console.error('Save failed:', e); showToast('Save failed!'); }
}

function showToast(msg) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#b44dff;color:#fff;padding:8px 20px;border-radius:20px;font-size:13px;font-weight:600;z-index:999;opacity:0;transition:opacity 0.3s;pointer-events:none;'; document.body.appendChild(t); }
  t.textContent = msg;
  t.style.opacity = '1';
  setTimeout(() => t.style.opacity = '0', 2000);
}

// ── PRESET RENDERING ──
function renderPresets() {
  const grid = document.getElementById('preset-grid');
  grid.innerHTML = PRESETS.map((p, i) => `
    <button class="preset-btn" data-preset="${i}">
      <div class="preset-swatch" style="background:linear-gradient(135deg, ${p.colorPrimary}, ${p.colorAccent}, ${p.colorGold})"></div>
      <div class="preset-name">${p.name}</div>
    </button>
  `).join('');
  grid.querySelectorAll('.preset-btn').forEach(btn => {
    btn.addEventListener('click', () => applyPreset(parseInt(btn.dataset.preset)));
  });
}

function applyPreset(idx) {
  const p = PRESETS[idx];
  config.theme = { ...config.theme, ...p };
  delete config.theme.name;
  document.querySelectorAll('input[type="color"]').forEach(el => {
    if (p[el.dataset.key]) el.value = p[el.dataset.key];
  });
  document.querySelectorAll('select[data-key]').forEach(el => {
    if (p[el.dataset.key]) el.value = p[el.dataset.key];
  });
  updateAllPreviews();
  updateFontSamples();
  updateWidgetPreviews();
  highlightActivePreset();
}

function highlightActivePreset() {
  const t = config.theme || {};
  document.querySelectorAll('.preset-btn').forEach((btn, i) => {
    const p = PRESETS[i];
    const match = p.colorPrimary === t.colorPrimary && p.colorAccent === t.colorAccent && p.colorGold === t.colorGold;
    btn.classList.toggle('active', match);
  });
}

// ── LIVE PREVIEW ENGINE ──
function updateAllPreviews() {
  const t = config.theme || {};
  const panel = document.getElementById('theme-preview-panel');
  if (!panel) return;
  panel.style.setProperty('--preview-primary', t.colorPrimary || '#b44dff');
  panel.style.setProperty('--preview-primary-bright', t.colorPrimaryBright || '#d580ff');
  panel.style.setProperty('--preview-primary-dim', t.colorPrimaryDim || '#7b2fba');
  panel.style.setProperty('--preview-accent', t.colorAccent || '#ff44cc');
  panel.style.setProperty('--preview-gold', t.colorGold || '#ffd700');
  panel.style.setProperty('--preview-green', t.colorGreen || '#44ffaa');
  panel.style.setProperty('--preview-text', t.colorText || '#e0d0f0');
  panel.style.setProperty('--preview-bg', t.colorBg || '#0a0514');
  const fh = `'${t.fontHeading || 'Orbitron'}', sans-serif`;
  const fb = `'${t.fontBody || 'Rajdhani'}', sans-serif`;
  const fm = `'${t.fontMono || 'Share Tech Mono'}', monospace`;
  panel.style.setProperty('--preview-font-heading', fh);
  panel.style.setProperty('--preview-font-body', fb);
  panel.style.setProperty('--preview-font-mono', fm);
}

function updateWidgetPreviews() {
  const t = config.theme || {};
  // Set CSS vars on the widget tab previews too
  document.querySelectorAll('.widget-card-preview').forEach(el => {
    el.style.setProperty('--preview-primary', t.colorPrimary || '#b44dff');
    el.style.setProperty('--preview-primary-bright', t.colorPrimaryBright || '#d580ff');
    el.style.setProperty('--preview-primary-dim', t.colorPrimaryDim || '#7b2fba');
    el.style.setProperty('--preview-accent', t.colorAccent || '#ff44cc');
    el.style.setProperty('--preview-gold', t.colorGold || '#ffd700');
    el.style.setProperty('--preview-green', t.colorGreen || '#44ffaa');
    el.style.setProperty('--preview-text', t.colorText || '#e0d0f0');
    el.style.setProperty('--preview-bg', t.colorBg || '#0a0514');
  });
  // Update goal label from settings
  const goalLabel = document.querySelector('[data-widget="subGoal"][data-field="label"]');
  const goalLabelEl = document.getElementById('wcp-goal-label');
  if (goalLabel && goalLabelEl) goalLabelEl.textContent = goalLabel.value || 'FOLLOWER GOAL';
  const goalVal = document.querySelector('[data-widget="subGoal"][data-field="goal"]');
  const goalTotalEl = document.getElementById('wcp-goal-total');
  if (goalVal && goalTotalEl) goalTotalEl.textContent = goalVal.value || '100';
  // Update moment thresholds display
  document.querySelectorAll('[data-widget="momentNotify"]').forEach(el => {
    const idx = el.dataset.idx;
    const valEl = document.querySelector(`.wcp-tier-val[data-idx="${idx}"]`);
    if (valEl) {
      const v = parseInt(el.value) || 0;
      valEl.textContent = v >= 1000 ? (v/1000) + 'K+' : v + '+';
    }
  });
}

function updateFontSamples() {
  const t = config.theme || {};
  const h = document.getElementById('font-sample-heading');
  const b = document.getElementById('font-sample-body');
  const m = document.getElementById('font-sample-mono');
  if (h) h.style.fontFamily = `'${t.fontHeading || 'Orbitron'}', sans-serif`;
  if (b) b.style.fontFamily = `'${t.fontBody || 'Rajdhani'}', sans-serif`;
  if (m) m.style.fontFamily = `'${t.fontMono || 'Share Tech Mono'}', monospace`;
}

// ── EVENT WIRING ──
document.querySelectorAll('input[type="color"]').forEach(el => {
  el.addEventListener('input', () => {
    config.theme = config.theme || {};
    config.theme[el.dataset.key] = el.value;
    updateAllPreviews();
    updateWidgetPreviews();
    highlightActivePreset();
  });
});

document.querySelectorAll('select[data-key]').forEach(el => {
  el.addEventListener('change', () => {
    config.theme = config.theme || {};
    config.theme[el.dataset.key] = el.value;
    updateAllPreviews();
    updateFontSamples();
    updateWidgetPreviews();
    highlightActivePreset();
  });
});

// Widget settings → live preview
document.querySelectorAll('[data-widget]').forEach(el => {
  el.addEventListener('input', updateWidgetPreviews);
  el.addEventListener('change', updateWidgetPreviews);
});

// ── BRIDGE MANAGEMENT ──
document.getElementById('btn-start').addEventListener('click', async () => {
  const username = document.getElementById('username').value.trim();
  if (!username) { showToast('Enter a username first'); return; }
  try {
    if (window.__TAURI__) {
      await window.__TAURI__.core.invoke('start_bridge', { username });
    }
    document.getElementById('btn-start').disabled = true;
    document.getElementById('btn-stop').disabled = false;
    document.getElementById('bridge-status').className = 'status online';
    document.getElementById('bridge-status').textContent = 'Running';
    appendLog('[LIVE] Connecting to @' + username + '...');
    debouncedSave();
    // Force WebSocket reconnect after bridge starts
    setTimeout(() => { if (!ws || ws.readyState !== 1) connectTestWS(); }, 1000);
    setTimeout(() => { if (!ws || ws.readyState !== 1) connectTestWS(); }, 3000);
  } catch(e) { appendLog('[ERROR] ' + e); }
});

document.getElementById('btn-stop').addEventListener('click', async () => {
  try {
    if (window.__TAURI__) {
      await window.__TAURI__.core.invoke('stop_bridge');
    }
    document.getElementById('btn-start').disabled = false;
    document.getElementById('btn-stop').disabled = true;
    document.getElementById('bridge-status').className = 'status offline';
    document.getElementById('bridge-status').textContent = 'Offline';
    appendLog('[BRIDGE] Stopped');
  } catch(e) { appendLog('[ERROR] ' + e); }
});

function appendLog(msg) {
  const log = document.getElementById('bridge-log');
  log.textContent += msg + '\n';
  log.scrollTop = log.scrollHeight;
}

// ── SAVE BUTTONS ──
document.getElementById('btn-save-theme').addEventListener('click', saveConfig);
document.getElementById('btn-save-widgets').addEventListener('click', saveConfig);

// ── TEST PANEL (WebSocket) ──
function connectTestWS() {
  if (ws) { try { ws.onclose = null; ws.close(); } catch(_) {} ws = null; }
  const port = config.bridgePort || 8765;
  try { ws = new WebSocket('ws://localhost:' + port); } catch(e) { return; }
  ws.onopen = () => {
    document.getElementById('test-status').textContent = 'Connected to bridge';
    const ttsEl = document.getElementById('tts-engine-status');
    if (ttsEl) { ttsEl.textContent = 'Waiting for TTS status...'; ttsEl.className = 'tts-status'; }
    const ttsOn = document.getElementById('tts-enabled')?.checked || false;
    const ttsVoice = document.getElementById('tts-voice')?.value || 'af_heart';
    const ttsSpd = parseFloat(document.getElementById('tts-speed')?.value) || 1.0;
    wsSend({ type: 'ttsControl', enabled: ttsOn, voice: ttsVoice, speed: ttsSpd });
    sendMusicProvider();
  };
  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type === 'giftList') {
        giftCache = msg.gifts || {};
        document.getElementById('test-status').textContent = `Connected — ${Object.keys(giftCache).length} gift images loaded`;
      }
      if (msg.type === 'ttsStatus') {
        kokoroReady = !!msg.ready;
        const el = document.getElementById('tts-engine-status');
        if (msg.ready) { el.textContent = 'Kokoro ready'; el.className = 'tts-status ready'; }
        else { el.textContent = 'Kokoro loading...'; el.className = 'tts-status'; }
      }
      if (msg.type === 'ttsAudio') {
        markSpeaking(msg.nickname, msg.message);
        playTTSAudio(msg.audio, msg.nickname, msg.message);
      }
      if (msg.type === 'ttsOverloaded') {
        const el = document.getElementById('tts-engine-status');
        el.textContent = `Chat too fast — skipping TTS (queue full)`;
        el.className = 'tts-status';
      }
      if (msg.type === 'ttsRecovered') {
        const el = document.getElementById('tts-engine-status');
        el.textContent = `Kokoro ready (skipped ${msg.dropped} msgs)`;
        el.className = 'tts-status ready';
      }
      if (msg.type === 'ttsSkipPlayback') {
        ttsAudioQueue = [];
        ttsPlaying = false;
        if (_currentAudio) { _currentAudio.pause(); _currentAudio.src = ''; _currentAudio = null; }
      }
      if (msg.type === 'chat') {
        const speaking = document.getElementById('tts-enabled')?.checked && shouldTTS(msg.message);
        addChatEntry(msg.nickname, msg.message, false);
      }
      if (msg.type === 'chatbotReply') {
        addChatEntry('Bot', msg.message, false);
      }
      if (msg.type === 'economySettings') applyEconomySettings(msg.settings);
      if (msg.type === 'leaderboard') renderLeaderboard(msg.data);
      if (msg.type === 'soundRules') applySoundSettings(msg.rules, msg.files);
      if (msg.type === 'customCommands') renderCustomCommands(msg.commands);
      if (msg.type === 'eventRules') renderEventRules(msg.rules);
      if (msg.type === 'spotifyStatus') applySpotifyStatus(msg);
      if (msg.type === 'spotifyAuthUrl' && msg.url) window.open(msg.url, '_blank');
      if (msg.type === 'spotifyResult') { const el = document.getElementById('spot-result'); if (el) el.textContent = msg.result; }
      if (msg.type === 'youtubeResult') { const el = document.getElementById('yt-result'); if (el) el.textContent = msg.result; }
      if (msg.type === 'songQueued') {
        const qEl = document.getElementById('spot-queue');
        if (qEl) {
          const div = document.createElement('div');
          div.className = 'cmd-item';
          div.innerHTML = `<span>${esc(msg.nickname)}</span>: <strong>${esc(msg.track?.name || '?')}</strong> — ${esc(msg.track?.artist || msg.track?.channel || '')} <em>(${msg.track?.source || 'spotify'})</em>`;
          qEl.prepend(div);
          while (qEl.children.length > 10) qEl.removeChild(qEl.lastChild);
        }
      }
      if (msg.type === 'obsStatus') {
        const el = document.getElementById('obs-conn-status');
        if (el) { el.textContent = msg.connected ? 'Connected to OBS' : 'Not connected'; el.className = msg.connected ? 'tts-status ready' : 'tts-status'; }
      }
      if (msg.type === 'gameControlConfig') applyGameControlConfig(msg);
    } catch(_) {}
  };
  ws.onclose = () => {
    document.getElementById('test-status').textContent = 'Disconnected — retrying...';
    kokoroReady = false;
    const ttsEl = document.getElementById('tts-engine-status');
    if (ttsEl) { ttsEl.textContent = 'Bridge not connected'; ttsEl.className = 'tts-status'; }
    setTimeout(connectTestWS, 3000);
  };
  ws.onerror = () => ws.close();
}

function wsSend(obj) { if (ws?.readyState === 1) ws.send(JSON.stringify(obj)); }

function findGiftImage(name) {
  const key = name.toLowerCase();
  if (giftCache[key]) return giftCache[key].image;
  const match = Object.keys(giftCache).find(k => k.includes(key));
  return match ? giftCache[match].image : '';
}

window.sendGift = function(name, repeat, diamonds) {
  const user = rName();
  const img = findGiftImage(name);
  wsSend({ type:'gift', nickname:user, username:user.toLowerCase(), giftName:name, repeatCount:repeat, diamondCount:diamonds*repeat, giftPictureUrl:img });
};
window.sendFollow = function() { const n=rName(); wsSend({type:'follow',nickname:n,username:n.toLowerCase()}); };
window.sendLike = function() { const n=rName(); wsSend({type:'like',nickname:n,username:n.toLowerCase(),count:Math.ceil(Math.random()*10)}); };
window.sendSub = function() { const n=rName(); wsSend({type:'subscribe',nickname:n,username:n.toLowerCase()}); };
window.sendShare = function() { const n=rName(); wsSend({type:'share',nickname:n,username:n.toLowerCase()}); };
window.sendJoin = function() { const n=rName(); wsSend({type:'member',nickname:n,username:n.toLowerCase()}); };
window.sendRoomInfo = function() {
  wsSend({type:'roomInfo',nickname:'TestStreamer',username:'teststreamer',followerCount:12345,avatarUrl:'',viewers:42,title:'Testing widgets'});
};
window.sendReset = function(type) { wsSend({type}); };
window.burst = function(type, count) {
  for (let i = 0; i < count; i++) setTimeout(() => { if (type==='like') window.sendLike(); else window.sendFollow(); }, i * 100);
};

// ── TTS ──
let ttsVolume = 1.0;
let ttsAudioQueue = [];
let ttsPlaying = false;

document.getElementById('tts-enabled').addEventListener('change', (e) => {
  const on = e.target.checked;
  document.getElementById('tts-toggle-label').textContent = on ? 'TTS On' : 'TTS Off';
  wsSend({ type: 'ttsControl', enabled: on });
  saveConfig(true);
});

document.getElementById('tts-voice').addEventListener('change', (e) => {
  wsSend({ type: 'ttsControl', voice: e.target.value });
  debouncedSave();
  if (ws?.readyState === 1 && kokoroReady) {
    wsSend({ type: 'ttsTest', nickname: 'Voice Preview', message: 'This is how I sound.' });
  }
});

document.getElementById('tts-speed').addEventListener('input', (e) => {
  document.getElementById('tts-speed-val').textContent = e.target.value + 'x';
  wsSend({ type: 'ttsControl', speed: parseFloat(e.target.value) });
  debouncedSave();
});

document.getElementById('tts-volume').addEventListener('input', (e) => {
  ttsVolume = parseInt(e.target.value) / 100;
  document.getElementById('tts-vol-val').textContent = e.target.value + '%';
  debouncedSave();
});

let kokoroReady = false;

document.getElementById('tts-test-btn').addEventListener('click', () => {
  const text = document.getElementById('tts-test-text').value.trim() || 'Hello, this is a TTS test message';
  if (ws?.readyState === 1 && kokoroReady) {
    wsSend({ type: 'ttsTest', nickname: 'Test', message: text });
  } else if (ws?.readyState === 1) {
    showToast('Kokoro still loading — wait for "Kokoro ready"');
  } else {
    // Fallback: browser built-in TTS when bridge is offline
    showToast('Using system voice (start bridge for Kokoro)');
    const utter = new SpeechSynthesisUtterance('Test says: ' + text);
    utter.rate = parseFloat(document.getElementById('tts-speed').value) || 1.0;
    utter.volume = ttsVolume;
    speechSynthesis.speak(utter);
  }
});

document.getElementById('tts-stop-btn').addEventListener('click', () => {
  ttsAudioQueue = [];
  ttsPlaying = false;
  if (_currentAudio) { _currentAudio.pause(); _currentAudio.src = ''; _currentAudio = null; }
  speechSynthesis.cancel();
});

['tts-min-length', 'tts-max-length', 'tts-skip-words'].forEach(id => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('input', debouncedSave);
});

function shouldTTS(message) {
  const minLen = parseInt(document.getElementById('tts-min-length').value) || 1;
  const maxLen = parseInt(document.getElementById('tts-max-length').value) || 0;
  const skipWords = document.getElementById('tts-skip-words').value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (message.length < minLen) return false;
  if (maxLen > 0 && message.length > maxLen) return false;
  const lower = message.toLowerCase();
  for (const w of skipWords) { if (lower.includes(w)) return false; }
  return true;
}

function playTTSAudio(b64, nickname, message) {
  ttsAudioQueue.push({ b64, nickname, message });
  processAudioQueue();
}

let _currentAudio = null;
let _ttsWatchdog = null;
function processAudioQueue() {
  if (ttsPlaying || !ttsAudioQueue.length) return;
  ttsPlaying = true;
  const { b64, nickname, message } = ttsAudioQueue.shift();
  const audio = new Audio('data:audio/wav;base64,' + b64);
  audio.loop = false;
  audio.volume = ttsVolume;
  _currentAudio = audio;
  markSpeaking(nickname, message);
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    clearTimeout(_ttsWatchdog);
    ttsPlaying = false;
    _currentAudio = null;
    audio.pause();
    audio.src = '';
    wsSend({ type: 'ttsPlaybackDone' });
    setTimeout(processAudioQueue, 300);
  };
  audio.onended = done;
  audio.onerror = done;
  // Watchdog: if audio never fires onended (stuck), force-advance after 30s
  _ttsWatchdog = setTimeout(done, 30000);
  audio.play().catch(done);
}

function addChatEntry(nickname, message, speaking) {
  const log = document.getElementById('tts-chat-log');
  const entry = document.createElement('div');
  entry.className = 'tts-chat-entry';
  entry.innerHTML = `<span class="tts-chat-name">${esc(nickname)}</span>: <span class="tts-chat-msg">${esc(message)}</span>${speaking ? '<span class="tts-chat-speaking">speaking...</span>' : ''}`;
  entry.dataset.nick = nickname;
  log.appendChild(entry);
  if (log.children.length > 100) log.removeChild(log.firstChild);
  log.scrollTop = log.scrollHeight;
}

function markSpeaking(nickname, message) {
  const entries = document.querySelectorAll('.tts-chat-entry .tts-chat-speaking');
  entries.forEach(el => el.remove());
  const log = document.getElementById('tts-chat-log');
  const last = log.lastElementChild;
  if (last) {
    const sp = document.createElement('span');
    sp.className = 'tts-chat-speaking';
    sp.textContent = ' speaking...';
    last.appendChild(sp);
  }
}

function esc(s) { const d = document.createElement('div'); d.textContent = s; return d.innerHTML; }

// ── ECONOMY ──
function applyEconomySettings(s) {
  if (!s) return;
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  set('eco-currency-name', s.currencyName);
  set('eco-currency-sym', s.currencySym);
  set('eco-starting', s.startingBalance);
  set('eco-rate-chat', s.earnRates?.chat);
  set('eco-rate-like', s.earnRates?.like);
  set('eco-rate-follow', s.earnRates?.follow);
  set('eco-rate-share', s.earnRates?.share);
  set('eco-rate-gift', s.earnRates?.gift);
  set('eco-rate-sub', s.earnRates?.subscribe);
  set('eco-cd-chat', s.cooldowns?.chat);
  set('eco-cd-like', s.cooldowns?.like);
  set('music-provider', s.musicProvider || 'youtube');
  set('music-song-cost', s.songRequestCost || 0);
  set('music-skip-cost', s.skipCost || 0);
}

document.getElementById('eco-save')?.addEventListener('click', () => {
  wsSend({ type: 'economyUpdate', settings: {
    currencyName: document.getElementById('eco-currency-name').value,
    currencySym: document.getElementById('eco-currency-sym').value,
    startingBalance: parseInt(document.getElementById('eco-starting').value) || 0,
    earnRates: {
      chat: parseInt(document.getElementById('eco-rate-chat').value) || 0,
      like: parseInt(document.getElementById('eco-rate-like').value) || 0,
      follow: parseInt(document.getElementById('eco-rate-follow').value) || 0,
      share: parseInt(document.getElementById('eco-rate-share').value) || 0,
      gift: parseInt(document.getElementById('eco-rate-gift').value) || 0,
      subscribe: parseInt(document.getElementById('eco-rate-sub').value) || 0,
    },
    cooldowns: {
      chat: parseInt(document.getElementById('eco-cd-chat').value) || 0,
      like: parseInt(document.getElementById('eco-cd-like').value) || 0,
    },
  }});
  showToast('Economy settings saved!');
});

function renderLeaderboard(data) {
  const el = document.getElementById('eco-leaderboard');
  if (!el || !data) return;
  el.innerHTML = data.map(u => `<div class="eco-lb-row"><span class="eco-lb-rank">#${u.rank}</span><span class="eco-lb-name">${esc(u.nickname)}</span><span class="eco-lb-pts">${u.points.toLocaleString()} (Lv.${u.level})</span></div>`).join('') || '<div class="widget-desc">No viewers yet</div>';
}

document.getElementById('eco-refresh-lb')?.addEventListener('click', () => wsSend({ type: 'economyQuery', action: 'leaderboard', limit: 10 }));

// ── CUSTOM COMMANDS ──
function renderCustomCommands(cmds) {
  const el = document.getElementById('cmd-list');
  if (!el) return;
  el.innerHTML = Object.entries(cmds || {}).map(([name, resp]) =>
    `<div class="cmd-item"><code>!${esc(name)}</code> → ${esc(resp)} <button class="btn btn-sm danger" onclick="removeCmd('${esc(name)}')">×</button></div>`
  ).join('') || '<div class="widget-desc">No custom commands</div>';
}

document.getElementById('cmd-add')?.addEventListener('click', () => {
  const name = document.getElementById('cmd-name').value.trim();
  const response = document.getElementById('cmd-response').value.trim();
  if (!name || !response) return showToast('Enter command name and response');
  wsSend({ type: 'commandAdd', name, response });
  document.getElementById('cmd-name').value = '';
  document.getElementById('cmd-response').value = '';
});

window.removeCmd = function(name) { wsSend({ type: 'commandRemove', name }); };

// ── SOUNDS ──
function applySoundSettings(rules, files) {
  if (!rules) return;
  const selects = document.querySelectorAll('.snd-select');
  selects.forEach(sel => {
    const current = sel.value;
    sel.innerHTML = '<option value="">None</option>' + (files || []).map(f => `<option value="${f}">${f}</option>`).join('');
    if (current) sel.value = current;
  });
  const set = (id, v) => { const el = document.getElementById(id); if (el && v) el.value = v; };
  set('snd-gift', rules.gift?.sound);
  set('snd-follow', rules.follow?.sound);
  set('snd-sub', rules.subscribe?.sound);
  set('snd-share', rules.share?.sound);
  set('snd-like', rules.like?.sound);
  set('snd-songreq', rules.songRequest?.sound);
  if (rules.gift?.minDiamonds) document.getElementById('snd-gift-min').value = rules.gift.minDiamonds;
  const fl = document.getElementById('snd-filelist');
  if (fl) fl.innerHTML = (files || []).map(f => `<code>${f}</code>`).join(', ') || 'No sound files found — add .mp3/.wav to sounds/ folder';
}

document.getElementById('snd-save')?.addEventListener('click', () => {
  wsSend({ type: 'soundUpdate', rules: {
    gift: { enabled: !!document.getElementById('snd-gift').value, sound: document.getElementById('snd-gift').value, minDiamonds: parseInt(document.getElementById('snd-gift-min').value) || 1 },
    follow: { enabled: !!document.getElementById('snd-follow').value, sound: document.getElementById('snd-follow').value },
    subscribe: { enabled: !!document.getElementById('snd-sub').value, sound: document.getElementById('snd-sub').value },
    share: { enabled: !!document.getElementById('snd-share').value, sound: document.getElementById('snd-share').value },
    like: { enabled: !!document.getElementById('snd-like').value, sound: document.getElementById('snd-like').value, minCount: 100 },
    songRequest: { enabled: !!document.getElementById('snd-songreq').value, sound: document.getElementById('snd-songreq').value },
  }});
  showToast('Sound settings saved!');
});

// ── SOUND UPLOAD ──
document.getElementById('snd-upload-btn')?.addEventListener('click', async () => {
  const input = document.getElementById('snd-upload');
  const files = input?.files;
  if (!files?.length) return showToast('Select sound files first');
  const status = document.getElementById('snd-upload-status');
  const port = config.httpPort || 8766;
  let uploaded = 0;
  for (const file of files) {
    try {
      if (status) status.textContent = `Uploading ${file.name}...`;
      const resp = await fetch(`http://localhost:${port}/upload-sound`, {
        method: 'POST',
        headers: { 'X-Filename': file.name },
        body: file,
      });
      const result = await resp.json();
      if (result.ok) uploaded++;
      else if (status) status.textContent = `Error: ${result.error}`;
    } catch(e) { if (status) status.textContent = `Upload failed — is the bridge running?`; }
  }
  if (uploaded) {
    showToast(`Uploaded ${uploaded} sound file${uploaded > 1 ? 's' : ''}`);
    if (status) status.textContent = `${uploaded} file${uploaded > 1 ? 's' : ''} uploaded`;
  }
  input.value = '';
});

// ── SPOTIFY ──
function applySpotifyStatus(msg) {
  const el = document.getElementById('spotify-status');
  if (!el) return;
  if (msg.connected) { el.textContent = 'Connected to Spotify'; el.className = 'tts-status ready'; }
  else if (msg.configured) { el.textContent = 'Configured — click Authorize'; el.className = 'tts-status'; }
  else { el.textContent = 'Not configured'; el.className = 'tts-status'; }
  if (msg.queue?.length) {
    const qEl = document.getElementById('spot-queue');
    if (qEl) qEl.innerHTML = msg.queue.slice(-5).reverse().map(q =>
      `<div class="cmd-item">${esc(q.nickname)}: ${esc(q.track?.name)} — ${esc(q.track?.artist)}</div>`
    ).join('');
  }
}

document.getElementById('spot-save')?.addEventListener('click', () => {
  wsSend({ type: 'spotifyConfigure', clientId: document.getElementById('spot-client-id').value.trim(), clientSecret: document.getElementById('spot-client-secret').value.trim() });
  showToast('Spotify configured!');
});

document.getElementById('spot-auth')?.addEventListener('click', () => wsSend({ type: 'spotifyAuth' }));

document.getElementById('spot-test-btn')?.addEventListener('click', () => {
  const q = document.getElementById('spot-test-query').value.trim();
  if (!q) return showToast('Enter a song name');
  wsSend({ type: 'spotifyRequest', query: q });
});

document.getElementById('yt-test-btn')?.addEventListener('click', () => {
  const q = document.getElementById('yt-test-query').value.trim();
  if (!q) return showToast('Enter a song name');
  wsSend({ type: 'youtubeRequest', query: q });
});

document.getElementById('music-skip-btn')?.addEventListener('click', () => wsSend({ type: 'musicSkip' }));

document.getElementById('music-volume')?.addEventListener('input', (e) => {
  document.getElementById('music-vol-val').textContent = e.target.value + '%';
  wsSend({ type: 'musicVolume', volume: parseInt(e.target.value) });
});

function sendMusicProvider() {
  wsSend({ type: 'musicProvider',
    provider: document.getElementById('music-provider')?.value || 'youtube',
    songCost: parseInt(document.getElementById('music-song-cost')?.value) || 0,
    skipCost: parseInt(document.getElementById('music-skip-cost')?.value) || 0,
  });
  debouncedSave();
}
document.getElementById('music-provider')?.addEventListener('change', sendMusicProvider);
document.getElementById('music-song-cost')?.addEventListener('change', sendMusicProvider);
document.getElementById('music-skip-cost')?.addEventListener('change', sendMusicProvider);

// ── EVENT RULES ──
function renderEventRules(rules) {
  const el = document.getElementById('rules-list');
  if (!el) return;
  el.innerHTML = (rules || []).map(r =>
    `<div class="cmd-item"><strong>${esc(r.name)}</strong> — When <em>${r.trigger?.event}</em>${r.trigger?.filter?.giftName ? ` (${esc(r.trigger.filter.giftName)})` : ''} → ${(r.actions || []).map(a => a.type).join(', ')} <label class="tts-toggle" style="display:inline-block;vertical-align:middle;margin:0 8px"><input type="checkbox" ${r.enabled ? 'checked' : ''} onchange="toggleRule('${r.id}',this.checked)"><span class="tts-toggle-slider"></span></label><button class="btn btn-sm danger" onclick="deleteRule('${r.id}')">×</button></div>`
  ).join('') || '<div class="widget-desc">No rules — add one above</div>';
}

document.getElementById('rule-add')?.addEventListener('click', () => {
  const name = document.getElementById('rule-name').value.trim();
  const event = document.getElementById('rule-event').value;
  const actionType = document.getElementById('rule-action-type').value;
  const actionValue = document.getElementById('rule-action-value').value.trim();
  if (!name) return showToast('Enter a rule name');
  const filter = {};
  const fg = document.getElementById('rule-filter-gift').value.trim();
  const fd = parseInt(document.getElementById('rule-filter-diamonds').value);
  const fm = document.getElementById('rule-filter-msg').value.trim();
  if (fg) filter.giftName = fg;
  if (fd > 0) filter.minDiamonds = fd;
  if (fm) filter.messageContains = fm;
  const action = { type: actionType };
  if (actionType === 'sound') action.sound = actionValue;
  else if (actionType === 'alert') action.text = actionValue;
  else if (actionType === 'overlay') action.message = actionValue;
  else if (actionType === 'tts') action.message = actionValue;
  else if (actionType === 'obsScene') action.scene = actionValue;
  else if (actionType === 'points') action.amount = parseInt(actionValue) || 0;
  else if (actionType === 'keystroke') action.keys = actionValue;
  wsSend({ type: 'ruleAdd', rule: {
    name, trigger: { event, filter },
    cooldown: parseInt(document.getElementById('rule-cooldown').value) || 0,
    actions: [action],
  }});
  document.getElementById('rule-name').value = '';
  document.getElementById('rule-action-value').value = '';
});

window.toggleRule = function(id, enabled) { wsSend({ type: 'ruleUpdate', id, updates: { enabled } }); };
window.deleteRule = function(id) { wsSend({ type: 'ruleDelete', id }); };

// ── OBS ──
document.getElementById('obs-connect')?.addEventListener('click', () => {
  wsSend({ type: 'obsConfigure', host: document.getElementById('obs-host').value, port: parseInt(document.getElementById('obs-port').value) || 4455, password: document.getElementById('obs-password').value });
  showToast('Connecting to OBS...');
});

document.getElementById('obs-switch-btn')?.addEventListener('click', () => {
  const scene = document.getElementById('obs-scene-name').value.trim();
  if (!scene) return showToast('Enter a scene name');
  wsSend({ type: 'obsSceneSwitch', scene });
});

// ── GAME CONTROLS ──
let gameKeyMap = {};

function applyGameControlConfig(msg) {
  document.getElementById('gc-enabled').checked = !!msg.enabled;
  document.getElementById('gc-toggle-label').textContent = msg.enabled ? 'On' : 'Off';
  gameKeyMap = msg.keyMap || {};
  renderGameMappings();
}

function renderGameMappings() {
  const el = document.getElementById('gc-mappings');
  if (!el) return;
  el.innerHTML = Object.entries(gameKeyMap).map(([cmd, key]) =>
    `<div class="cmd-item"><code>${esc(cmd)}</code> → <code>${esc(key)}</code> <button class="btn btn-sm danger" onclick="removeGameKey('${esc(cmd)}')">×</button></div>`
  ).join('') || '<div class="widget-desc">No mappings</div>';
}

document.getElementById('gc-enabled')?.addEventListener('change', (e) => {
  document.getElementById('gc-toggle-label').textContent = e.target.checked ? 'On' : 'Off';
  wsSend({ type: 'gameControlConfigure', enabled: e.target.checked, keyMap: gameKeyMap });
});

document.getElementById('gc-add')?.addEventListener('click', () => {
  const cmd = document.getElementById('gc-cmd').value.trim().toLowerCase();
  const key = document.getElementById('gc-key').value.trim();
  if (!cmd || !key) return showToast('Enter command and key');
  gameKeyMap[cmd] = key;
  wsSend({ type: 'gameControlConfigure', enabled: document.getElementById('gc-enabled').checked, keyMap: gameKeyMap });
  renderGameMappings();
  document.getElementById('gc-cmd').value = '';
  document.getElementById('gc-key').value = '';
});

window.removeGameKey = function(cmd) {
  delete gameKeyMap[cmd];
  wsSend({ type: 'gameControlConfigure', enabled: document.getElementById('gc-enabled').checked, keyMap: gameKeyMap });
  renderGameMappings();
};

window.loadGamePreset = function(preset) {
  const presets = {
    wasd: { '!up': 'w', '!down': 's', '!left': 'a', '!right': 'd', '!jump': '{SPACE}' },
    arrows: { '!up': '{UP}', '!down': '{DOWN}', '!left': '{LEFT}', '!right': '{RIGHT}', '!enter': '{ENTER}' },
    minecraft: { '!forward': 'w', '!back': 's', '!left': 'a', '!right': 'd', '!jump': '{SPACE}', '!sneak': '{LSHIFT}', '!attack': '{CLICK}', '!place': '{RCLICK}' },
  };
  if (presets[preset]) {
    gameKeyMap = { ...gameKeyMap, ...presets[preset] };
    wsSend({ type: 'gameControlConfigure', enabled: document.getElementById('gc-enabled').checked, keyMap: gameKeyMap });
    renderGameMappings();
    showToast(`Loaded ${preset} preset`);
  }
};

// ── GIFT COUNTER URL BUILDER ──
function updateGiftCounterUrl() {
  const gift = document.getElementById('gc-gift')?.value.trim() || '';
  const goal = document.getElementById('gc-goal')?.value || '50';
  const title = document.getElementById('gc-title')?.value.trim() || '';
  const params = new URLSearchParams();
  if (gift) params.set('gift', gift);
  if (goal && goal !== '0') params.set('goal', goal);
  if (title) params.set('title', title);
  const qs = params.toString();
  const page = 'gift-counter.html' + (qs ? '?' + qs : '');
  const url = `http://localhost:8766/${page}`;
  const el = document.getElementById('gc-url');
  if (el) {
    el.textContent = url;
    el.onclick = () => { navigator.clipboard.writeText(url); showToast('Copied: ' + url); };
  }
  config.widgets = config.widgets || {};
  config.widgets.giftCounter = { gift, goal: parseInt(goal) || 0, title };
  debouncedSave();
}
document.getElementById('gc-gift')?.addEventListener('input', updateGiftCounterUrl);
document.getElementById('gc-goal')?.addEventListener('input', updateGiftCounterUrl);
document.getElementById('gc-title')?.addEventListener('input', updateGiftCounterUrl);

// ── FOLLOWER COUNT PROFILE TOGGLE ──
function updateFollowerCountUrl() {
  const show = document.getElementById('fc-show-profile')?.checked;
  const page = show ? 'follower-count.html' : 'follower-count.html?profile=0';
  const url = `http://localhost:8766/${page}`;
  const el = document.getElementById('fc-url');
  if (el) {
    el.textContent = url;
    el.onclick = () => { navigator.clipboard.writeText(url); showToast('Copied: ' + url); };
  }
  config.widgets = config.widgets || {};
  config.widgets.followerCount = { showProfile: show };
  debouncedSave();
}
document.getElementById('fc-show-profile')?.addEventListener('change', updateFollowerCountUrl);

// ── ALERT COLORS ──
function saveAlertColors() {
  config.widgets = config.widgets || {};
  config.widgets.alertColors = {
    gift: document.getElementById('alert-color-gift')?.value || '#ffd700',
    follow: document.getElementById('alert-color-follow')?.value || '#b44dff',
    sub: document.getElementById('alert-color-sub')?.value || '#44ffaa',
    misc: document.getElementById('alert-color-misc')?.value || '#888888',
  };
  debouncedSave();
}
document.querySelectorAll('[data-alert]').forEach(el => el.addEventListener('input', saveAlertColors));

// ── OBS URL REWRITE ──
function rewriteObsUrls() {
  const port = 8766;
  document.querySelectorAll('.widget-obs-url code').forEach(el => {
    if (el.id === 'gc-url' || el.id === 'fc-url') return;
    const page = el.textContent.trim();
    if (!page.endsWith('.html')) return;
    const url = `http://localhost:${port}/${page}`;
    el.textContent = url;
    el.style.cursor = 'pointer';
    el.title = 'Click to copy';
    el.addEventListener('click', () => {
      navigator.clipboard.writeText(url);
      showToast('Copied: ' + url);
    });
  });
}

// ── INIT ──
renderPresets();
rewriteObsUrls();
loadConfig().then(() => connectTestWS());

if (window.__TAURI__) {
  window.__TAURI__.event.listen('bridge-log', (e) => appendLog(e.payload));
}
