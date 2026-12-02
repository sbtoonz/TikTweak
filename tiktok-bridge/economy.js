const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, '..', 'data', 'economy.json');
const BACKUP_INTERVAL = 30000;

let db = { users: {}, settings: {}, meta: { totalPointsEarned: 0, created: Date.now() } };
let dirty = false;

const DEFAULT_SETTINGS = {
  currencyName: 'coins',
  currencySym: '🪙',
  earnRates: {
    chat: 5,
    like: 2,
    follow: 50,
    share: 25,
    gift: 1,         // per diamond
    subscribe: 200,
    watch: 1,        // per minute (passive)
  },
  cooldowns: {
    chat: 10,        // seconds between earning from chat
    like: 5,
  },
  songRequestCost: 50,
  skipCost: 100,
  musicProvider: 'youtube',
  startingBalance: 0,
  enabled: true,
};

function ensureDir() {
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function load() {
  try {
    ensureDir();
    if (fs.existsSync(DB_PATH)) {
      db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
      if (!db.users) db.users = {};
      if (!db.settings) db.settings = {};
      if (!db.meta) db.meta = { totalPointsEarned: 0, created: Date.now() };
    }
  } catch (e) {
    console.log('[ECONOMY] Failed to load DB:', e.message);
  }
}

function save() {
  if (!dirty) return;
  try {
    ensureDir();
    fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
    dirty = false;
  } catch (e) {
    console.log('[ECONOMY] Failed to save DB:', e.message);
  }
}

function getSettings() {
  return { ...DEFAULT_SETTINGS, ...db.settings };
}

function updateSettings(partial) {
  db.settings = { ...db.settings, ...partial };
  if (partial.earnRates) db.settings.earnRates = { ...DEFAULT_SETTINGS.earnRates, ...db.settings.earnRates, ...partial.earnRates };
  dirty = true;
  save();
}

function getUser(username) {
  if (!db.users[username]) {
    db.users[username] = {
      username,
      nickname: username,
      points: getSettings().startingBalance,
      totalEarned: 0,
      totalSpent: 0,
      lastChat: 0,
      lastLike: 0,
      lastSeen: Date.now(),
      level: 1,
    };
    dirty = true;
  }
  return db.users[username];
}

function addPoints(username, nickname, amount, reason) {
  if (amount <= 0) return 0;
  const s = getSettings();
  if (!s.enabled) return 0;
  const user = getUser(username);
  if (nickname) user.nickname = nickname;
  user.points += amount;
  user.totalEarned += amount;
  user.lastSeen = Date.now();
  db.meta.totalPointsEarned += amount;
  updateLevel(user);
  dirty = true;
  return amount;
}

function removePoints(username, amount) {
  const user = getUser(username);
  if (user.points < amount) return false;
  user.points -= amount;
  user.totalSpent += amount;
  dirty = true;
  return true;
}

function getBalance(username) {
  return getUser(username).points;
}

function updateLevel(user) {
  // Level = floor(sqrt(totalEarned / 100)) + 1, cap at 100
  user.level = Math.min(100, Math.floor(Math.sqrt(user.totalEarned / 100)) + 1);
}

function getLeaderboard(limit = 10) {
  return Object.values(db.users)
    .sort((a, b) => b.points - a.points)
    .slice(0, limit)
    .map((u, i) => ({ rank: i + 1, username: u.username, nickname: u.nickname, points: u.points, level: u.level }));
}

// Event handlers — called from bridge
function onChat(username, nickname) {
  const s = getSettings();
  const user = getUser(username);
  const now = Date.now();
  if (now - user.lastChat < s.cooldowns.chat * 1000) return 0;
  user.lastChat = now;
  return addPoints(username, nickname, s.earnRates.chat, 'chat');
}

function onLike(username, nickname, count) {
  const s = getSettings();
  const user = getUser(username);
  const now = Date.now();
  if (now - user.lastLike < s.cooldowns.like * 1000) return 0;
  user.lastLike = now;
  return addPoints(username, nickname, s.earnRates.like * Math.min(count, 10), 'like');
}

function onFollow(username, nickname) {
  return addPoints(username, nickname, getSettings().earnRates.follow, 'follow');
}

function onShare(username, nickname) {
  return addPoints(username, nickname, getSettings().earnRates.share, 'share');
}

function onGift(username, nickname, diamonds) {
  return addPoints(username, nickname, getSettings().earnRates.gift * diamonds, 'gift');
}

function onSubscribe(username, nickname) {
  return addPoints(username, nickname, getSettings().earnRates.subscribe, 'subscribe');
}

function getAllUsers() { return db.users; }
function getUserCount() { return Object.keys(db.users).length; }

// Auto-save
load();
setInterval(save, BACKUP_INTERVAL);
process.on('exit', save);
process.on('SIGINT', () => { save(); process.exit(); });

console.log(`[ECONOMY] Loaded ${getUserCount()} users`);

module.exports = {
  getSettings, updateSettings,
  getUser, addPoints, removePoints, getBalance,
  getLeaderboard, getAllUsers, getUserCount,
  onChat, onLike, onFollow, onShare, onGift, onSubscribe,
  save,
};
