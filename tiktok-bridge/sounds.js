const fs = require('fs');
const path = require('path');

const SOUNDS_DIR = path.join(__dirname, '..', 'sounds');
let broadcast = () => {};
let rules = {};

const DEFAULT_RULES = {
  gift: { enabled: true, sound: 'gift.mp3', minDiamonds: 1 },
  follow: { enabled: true, sound: 'follow.mp3' },
  subscribe: { enabled: true, sound: 'subscribe.mp3' },
  share: { enabled: false, sound: 'share.mp3' },
  like: { enabled: false, sound: 'like.mp3', minCount: 100 },
  chat: { enabled: false, sound: '' },
  member: { enabled: false, sound: '' },
  songRequest: { enabled: true, sound: 'songrequest.mp3' },
};

function setBroadcast(fn) { broadcast = fn; }

function loadRules(r) { rules = { ...DEFAULT_RULES, ...r }; }
function getRules() { return { ...DEFAULT_RULES, ...rules }; }
function updateRules(partial) { rules = { ...rules, ...partial }; }

function getSoundList() {
  try {
    if (!fs.existsSync(SOUNDS_DIR)) {
      fs.mkdirSync(SOUNDS_DIR, { recursive: true });
      return [];
    }
    return fs.readdirSync(SOUNDS_DIR).filter(f => /\.(mp3|wav|ogg|m4a)$/i.test(f));
  } catch (e) { return []; }
}

function triggerSound(eventType, data) {
  const rule = rules[eventType];
  if (!rule?.enabled || !rule.sound) return;

  if (eventType === 'gift' && rule.minDiamonds && (data.diamondCount || 0) < rule.minDiamonds) return;
  if (eventType === 'like' && rule.minCount && (data.count || 0) < rule.minCount) return;

  // Check for gift-specific sound overrides
  if (eventType === 'gift' && rules.giftSounds) {
    const giftKey = (data.giftName || '').toLowerCase();
    const specific = rules.giftSounds[giftKey];
    if (specific) {
      broadcast({ type: 'playSound', sound: specific, event: eventType, data });
      return;
    }
  }

  broadcast({ type: 'playSound', sound: rule.sound, event: eventType, data });
}

function init() {
  if (!fs.existsSync(SOUNDS_DIR)) {
    fs.mkdirSync(SOUNDS_DIR, { recursive: true });
    console.log('[SOUNDS] Created sounds/ directory — drop .mp3/.wav files there');
  }
  const files = getSoundList();
  console.log(`[SOUNDS] ${files.length} sound files available`);
}

init();

module.exports = { setBroadcast, loadRules, getRules, updateRules, getSoundList, triggerSound };
