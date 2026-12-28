const economy = require('./economy');

const PREFIX = '!';
const customCommands = {};
let broadcast = () => {};

function setBroadcast(fn) { broadcast = fn; }

const BUILT_IN = {
  points: (username, nickname) => {
    const s = economy.getSettings();
    const bal = economy.getBalance(username);
    const user = economy.getUser(username);
    return `${nickname}: ${bal.toLocaleString()} ${s.currencySym} (Lv.${user.level})`;
  },

  balance: (username, nickname) => BUILT_IN.points(username, nickname),

  top: () => {
    const s = economy.getSettings();
    const lb = economy.getLeaderboard(5);
    if (!lb.length) return 'No one has earned points yet!';
    return 'Top 5: ' + lb.map(u => `${u.rank}. ${u.nickname} ${u.points}${s.currencySym}`).join(' | ');
  },

  give: (username, nickname, args) => {
    if (args.length < 2) return `Usage: !give @username amount`;
    const target = args[0].replace('@', '').toLowerCase();
    const amount = parseInt(args[1]);
    if (!amount || amount <= 0) return 'Invalid amount';
    if (!economy.removePoints(username, amount)) {
      return `${nickname}: Not enough points!`;
    }
    economy.addPoints(target, null, amount, 'transfer');
    const s = economy.getSettings();
    return `${nickname} gave ${amount}${s.currencySym} to ${target}`;
  },

  coinflip: (username, nickname, args) => {
    const s = economy.getSettings();
    const bal = economy.getBalance(username);
    let amount = args[0] === 'all' ? bal : parseInt(args[0]);
    if (!amount || amount <= 0) return `Usage: !coinflip <amount|all>`;
    if (amount > bal) return `${nickname}: Not enough ${s.currencyName}! (${bal}${s.currencySym})`;
    const win = Math.random() < 0.5;
    if (win) {
      economy.addPoints(username, nickname, amount, 'coinflip-win');
      return `🪙 ${nickname} flipped heads — won ${amount}${s.currencySym}! Balance: ${bal + amount}${s.currencySym}`;
    } else {
      economy.removePoints(username, amount);
      return `🪙 ${nickname} flipped tails — lost ${amount}${s.currencySym}. Balance: ${bal - amount}${s.currencySym}`;
    }
  },

  duel: (username, nickname, args) => {
    if (args.length < 2) return `Usage: !duel @username amount`;
    const target = args[0].replace('@', '').toLowerCase();
    const amount = parseInt(args[1]);
    const s = economy.getSettings();
    if (!amount || amount <= 0) return 'Invalid amount';
    const challengerBal = economy.getBalance(username);
    const targetBal = economy.getBalance(target);
    if (challengerBal < amount) return `${nickname}: Not enough ${s.currencyName}!`;
    if (targetBal < amount) return `Target doesn't have enough ${s.currencyName}!`;
    const challengerWins = Math.random() < 0.5;
    if (challengerWins) {
      economy.removePoints(target, amount);
      economy.addPoints(username, nickname, amount, 'duel-win');
      return `⚔️ ${nickname} beat ${target} and won ${amount}${s.currencySym}!`;
    } else {
      economy.removePoints(username, amount);
      economy.addPoints(target, null, amount, 'duel-win');
      return `⚔️ ${target} beat ${nickname} and won ${amount}${s.currencySym}!`;
    }
  },

  skip: (username, nickname, args, role) => {
    if (!role.isMod && !role.isHost) return `${nickname}: Only mods and the host can skip songs`;
    const s = economy.getSettings();
    const cost = s.skipCost ?? 100;
    if (cost > 0) {
      const bal = economy.getBalance(username);
      if (bal < cost) return `${nickname}: Skip costs ${cost}${s.currencySym}. You have ${bal}${s.currencySym}`;
      economy.removePoints(username, cost);
    }
    broadcast({ type: 'musicSkip' });
    return cost > 0 ? `⏭ ${nickname} skipped the current song (${cost}${s.currencySym})` : `⏭ ${nickname} skipped the current song`;
  },

  np: () => {
    const s = economy.getSettings();
    const provider = s.musicProvider || 'youtube';
    if (provider === 'spotify') {
      const spotify = require('./spotify');
      (async () => {
        const track = await spotify.getCurrentTrack();
        const msg = track ? `🎵 Now Playing: ${track.name} — ${track.artist}` : 'Nothing playing right now';
        broadcast({ type: 'chatbotReply', message: msg, command: 'np' });
      })();
    } else {
      const youtube = require('./youtube');
      const last = youtube.getLastTrack();
      const msg = last ? `🎵 Now Playing: ${last.track.title} — ${last.track.channel} (requested by ${last.nickname})` : 'Nothing playing right now';
      broadcast({ type: 'chatbotReply', message: msg, command: 'np' });
    }
    return null;
  },

  help: () => {
    const cmds = ['!points', '!top', '!give', '!coinflip', '!duel', '!song', '!skip', '!np', '!help'];
    const custom = Object.keys(customCommands).map(k => PREFIX + k);
    return 'Commands: ' + cmds.concat(custom).join(', ');
  },

  song: (username, nickname, args) => {
    if (!args.length) return `Usage: !song <song name or link>`;
    const s = economy.getSettings();
    const cost = s.songRequestCost ?? 50;
    if (cost > 0) {
      if (!economy.removePoints(username, cost)) {
        const bal = economy.getBalance(username);
        return `${nickname}: Song requests cost ${cost}${s.currencySym}. You have ${bal}${s.currencySym}`;
      }
    }
    const query = args.join(' ');
    const spotify = require('./spotify');
    const youtube = require('./youtube');
    (async () => {
      let result;
      const provider = s.musicProvider || 'youtube';
      if (provider === 'spotify' && spotify.getStatus().connected) {
        result = await spotify.handleSongRequest(username, nickname, query);
      } else {
        result = await youtube.handleSongRequest(username, nickname, query);
      }
      if (cost > 0 && !result.startsWith('🎵')) economy.addPoints(username, nickname, cost, 'song-refund');
      broadcast({ type: 'chatbotReply', message: result, command: 'song', username, nickname });
    })();
    return null;
  },
};

function registerCustom(name, response) {
  customCommands[name.toLowerCase()] = response;
}

function removeCustom(name) {
  delete customCommands[name.toLowerCase()];
}

function getCustomCommands() { return { ...customCommands }; }

function loadCustomCommands(cmds) {
  for (const [name, response] of Object.entries(cmds || {})) {
    customCommands[name.toLowerCase()] = response;
  }
}

function handleMessage(username, nickname, message, role) {
  if (!message.startsWith(PREFIX)) return null;
  const parts = message.slice(PREFIX.length).trim().split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const args = parts.slice(1);
  const r = role || { isMod: false, isHost: false };

  if (BUILT_IN[cmd]) {
    const result = BUILT_IN[cmd](username, nickname, args, r);
    if (result) {
      broadcast({ type: 'chatbotReply', message: result, command: cmd, username, nickname });
      console.log(`[CMD] !${cmd} from ${nickname} → ${result}`);
    }
    return result;
  }

  if (customCommands[cmd]) {
    let response = customCommands[cmd];
    response = response.replace(/\{user\}/g, nickname)
      .replace(/\{points\}/g, economy.getBalance(username).toString())
      .replace(/\{level\}/g, economy.getUser(username).level.toString());
    broadcast({ type: 'chatbotReply', message: response, command: cmd, username, nickname });
    console.log(`[CMD] !${cmd} from ${nickname} → ${response}`);
    return response;
  }

  return null;
}

module.exports = {
  handleMessage, registerCustom, removeCustom,
  getCustomCommands, loadCustomCommands, setBroadcast,
};
