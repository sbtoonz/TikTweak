const fs = require('fs');
const path = require('path');

const RULES_PATH = path.join(__dirname, '..', 'data', 'rules.json');
let broadcast = () => {};
let rules = [];
const cooldowns = {};

function setBroadcast(fn) { broadcast = fn; }

function load() {
  try {
    if (fs.existsSync(RULES_PATH)) {
      rules = JSON.parse(fs.readFileSync(RULES_PATH, 'utf8'));
      console.log(`[RULES] Loaded ${rules.length} rules`);
    }
  } catch (e) { console.log('[RULES] Failed to load:', e.message); }
}

function save() {
  try {
    const dir = path.dirname(RULES_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(RULES_PATH, JSON.stringify(rules, null, 2));
  } catch (e) { console.log('[RULES] Failed to save:', e.message); }
}

function getRules() { return rules; }

function addRule(rule) {
  rule.id = rule.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  rule.enabled = rule.enabled !== false;
  rules.push(rule);
  save();
  return rule;
}

function updateRule(id, updates) {
  const idx = rules.findIndex(r => r.id === id);
  if (idx < 0) return null;
  rules[idx] = { ...rules[idx], ...updates };
  save();
  return rules[idx];
}

function deleteRule(id) {
  rules = rules.filter(r => r.id !== id);
  save();
}

/*
  Rule shape:
  {
    id: string,
    name: string,
    enabled: boolean,
    trigger: {
      event: 'gift'|'follow'|'like'|'share'|'chat'|'subscribe'|'member',
      filter: { giftName?, minDiamonds?, minCount?, messageContains?, minRepeat? }
    },
    cooldown: number (seconds, 0 = none),
    actions: [
      { type: 'sound', sound: 'filename.mp3' },
      { type: 'alert', image?: string, video?: string, text?: string, duration?: number },
      { type: 'overlay', message: string },
      { type: 'obsScene', scene: string },
      { type: 'tts', message: string },
      { type: 'points', amount: number },
      { type: 'keystroke', keys: string },
    ],
    pickRandom: boolean (if true, pick one random action instead of running all)
  }
*/

function checkCooldown(rule) {
  if (!rule.cooldown) return true;
  const now = Date.now();
  const last = cooldowns[rule.id] || 0;
  if (now - last < rule.cooldown * 1000) return false;
  cooldowns[rule.id] = now;
  return true;
}

function matchFilter(filter, data) {
  if (!filter) return true;
  if (filter.giftName && (data.giftName || '').toLowerCase() !== filter.giftName.toLowerCase()) return false;
  if (filter.minDiamonds && (data.diamondCount || 0) < filter.minDiamonds) return false;
  if (filter.minCount && (data.count || data.repeatCount || 0) < filter.minCount) return false;
  if (filter.minRepeat && (data.repeatCount || 0) < filter.minRepeat) return false;
  if (filter.messageContains) {
    const msg = (data.message || '').toLowerCase();
    if (!msg.includes(filter.messageContains.toLowerCase())) return false;
  }
  return true;
}

function executeAction(action, data) {
  switch (action.type) {
    case 'sound':
      broadcast({ type: 'playSound', sound: action.sound, event: 'rule', data });
      break;
    case 'alert':
      broadcast({ type: 'ruleAlert', image: action.image, video: action.video, text: action.text, duration: action.duration || 5, data });
      break;
    case 'overlay':
      let msg = (action.message || '')
        .replace(/\{user\}/g, data.nickname || data.username || '')
        .replace(/\{gift\}/g, data.giftName || '')
        .replace(/\{amount\}/g, (data.repeatCount || data.count || '').toString())
        .replace(/\{diamonds\}/g, (data.diamondCount || '').toString());
      broadcast({ type: 'chatbotReply', message: msg });
      break;
    case 'obsScene':
      broadcast({ type: 'obsSceneSwitch', scene: action.scene });
      break;
    case 'tts':
      let ttsMsg = (action.message || '')
        .replace(/\{user\}/g, data.nickname || data.username || '')
        .replace(/\{gift\}/g, data.giftName || '');
      broadcast({ type: 'ttsForce', nickname: data.nickname || 'System', message: ttsMsg });
      break;
    case 'points': {
      const economy = require('./economy');
      if (action.amount > 0) economy.addPoints(data.username, data.nickname, action.amount, 'rule');
      else if (action.amount < 0) economy.removePoints(data.username, Math.abs(action.amount));
      break;
    }
    case 'keystroke':
      broadcast({ type: 'keystroke', keys: action.keys, data });
      break;
  }
}

function processEvent(eventType, data) {
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.trigger?.event !== eventType) continue;
    if (!matchFilter(rule.trigger.filter, data)) continue;
    if (!checkCooldown(rule)) continue;

    console.log(`[RULES] Triggered: "${rule.name}" from ${eventType}`);

    if (rule.pickRandom && rule.actions?.length) {
      const action = rule.actions[Math.floor(Math.random() * rule.actions.length)];
      executeAction(action, data);
    } else {
      for (const action of (rule.actions || [])) {
        executeAction(action, data);
      }
    }
  }
}

load();

module.exports = { setBroadcast, getRules, addRule, updateRule, deleteRule, processEvent, save };
