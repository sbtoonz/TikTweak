const FREE_FEATURES = new Set([
  'alerts', 'follower-count', 'gift-counter', 'top-gift', 'top-streak',
  'sub-goal', 'sub-goal-vertical', 'chat-overlay', 'chat-bubbles',
  'chat-highlight', 'chat-highlight-vertical', 'moment-notify-vertical',
  'likes-vertical', 'dock-activity', 'scene-badges', 'hype-meter',
  'emote-rain', 'emote-rain-vertical',
  'alerts-vertical', 'alerts-horizontal',
  'brb', 'chatting', 'gameplay', 'starting-soon', 'overlay',
  'vertical-brb', 'vertical-chatting', 'vertical-gameplay',
  'vertical-starting-soon', 'vertical-ending',
  'cam-border', 'ticker', 'countdown', 'clip-notify',
  'stinger', 'stinger-portal', 'stinger-shatter', 'stinger-tunnel',
]);

const PRO_FEATURES = new Set([
  'tts-player', 'sound-alerts', 'music-player',
  'wheel', 'subathon-timer', 'now-playing', 'now-playing-vertical',
  'control-panel', 'dock-controls', 'dock-queue', 'test-panel',
]);

function getWidgetName(filename) {
  return filename.replace('.html', '');
}

function canAccess(plan, widgetFile) {
  const name = getWidgetName(widgetFile);
  if (FREE_FEATURES.has(name)) return true;
  if (plan === 'pro' && PRO_FEATURES.has(name)) return true;
  return false;
}

const FREE_EVENTS = new Set([
  'chat', 'gift', 'follow', 'like', 'share', 'subscribe',
  'viewer', 'roomUser', 'streamEnd', 'connected',
  'giftRanking', 'followerCount', 'likeCount',
  'theme', 'config', 'bridgeStatus',
]);

const PRO_EVENTS = new Set([
  'ttsAudio', 'ttsSkipPlayback', 'ttsOverloaded', 'ttsRecovered',
  'soundAlert', 'soundRules',
  'songAdded', 'songSkipped', 'songNowPlaying', 'songQueue',
  'economyUpdate', 'commandResponse',
  'wheelSpin', 'wheelResult',
  'subathon',
]);

function canReceiveEvent(plan, eventType) {
  if (FREE_EVENTS.has(eventType)) return true;
  if (plan === 'pro' && PRO_EVENTS.has(eventType)) return true;
  return false;
}

module.exports = { canAccess, canReceiveEvent, FREE_FEATURES, PRO_FEATURES };
