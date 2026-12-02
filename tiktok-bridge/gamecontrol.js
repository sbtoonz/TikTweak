const { exec } = require('child_process');

let enabled = false;
let keyMap = {};
let cooldowns = {};
const COOLDOWN_MS = 500;
let broadcast = () => {};

function setBroadcast(fn) { broadcast = fn; }

function configure(opts) {
  if (opts.enabled !== undefined) enabled = opts.enabled;
  if (opts.keyMap) keyMap = opts.keyMap;
}

function getConfig() { return { enabled, keyMap }; }

/*
  keyMap example:
  {
    "!up":    "w",
    "!down":  "s",
    "!left":  "a",
    "!right": "d",
    "!jump":  " ",
    "!shoot": "{ENTER}",
  }

  Chat messages matching these commands trigger the keystroke.
  Uses PowerShell SendKeys on Windows.
*/

function sendKey(key) {
  if (!key) return;
  // PowerShell SendKeys
  const psKey = key.length === 1 ? key : key; // SendKeys format: {TAB}, {ENTER}, etc.
  const cmd = `powershell -Command "$wsh = New-Object -ComObject WScript.Shell; $wsh.SendKeys('${psKey.replace(/'/g, "''")}')"`;
  exec(cmd, (err) => {
    if (err) console.log('[GAMECONTROL] SendKeys error:', err.message);
  });
}

function handleMessage(username, nickname, message) {
  if (!enabled) return false;
  const cmd = message.trim().toLowerCase();
  const key = keyMap[cmd];
  if (!key) return false;

  const now = Date.now();
  if (cooldowns[cmd] && now - cooldowns[cmd] < COOLDOWN_MS) return false;
  cooldowns[cmd] = now;

  sendKey(key);
  broadcast({ type: 'gameControl', command: cmd, key, username, nickname });
  console.log(`[GAMECONTROL] ${nickname} → ${cmd} → key:${key}`);
  return true;
}

function handleKeystroke(keys) {
  if (!enabled) return;
  sendKey(keys);
}

module.exports = { setBroadcast, configure, getConfig, handleMessage, handleKeystroke };
