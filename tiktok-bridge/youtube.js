const https = require('https');

let broadcast = () => {};
let queue = [];
let enabled = true;

function setBroadcast(fn) { broadcast = fn; }

function httpGet(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve(body));
    }).on('error', reject);
  });
}

async function search(query) {
  try {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAQ%3D%3D`;
    const html = await httpGet(url);
    const match = html.match(/var ytInitialData = ({.+?});<\/script>/);
    if (!match) return null;
    const data = JSON.parse(match[1]);
    const contents = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents;
    if (!contents) return null;
    for (const item of contents) {
      const v = item.videoRenderer;
      if (v?.videoId) {
        return {
          videoId: v.videoId,
          title: v.title?.runs?.[0]?.text || 'Unknown',
          channel: v.ownerText?.runs?.[0]?.text || 'Unknown',
          duration: v.lengthText?.simpleText || '',
          thumbnail: v.thumbnail?.thumbnails?.[0]?.url || '',
          url: `https://www.youtube.com/watch?v=${v.videoId}`,
        };
      }
    }
    return null;
  } catch (e) {
    console.log('[YOUTUBE] Search error:', e.message);
    return null;
  }
}

async function handleSongRequest(username, nickname, query) {
  if (!enabled) return 'YouTube song requests are disabled';

  // Direct YouTube URL
  let videoId = null;
  const urlMatch = query.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{11})/);
  if (urlMatch) videoId = urlMatch[1];

  let track;
  if (videoId) {
    track = { videoId, title: 'Direct link', channel: '', url: `https://www.youtube.com/watch?v=${videoId}` };
  } else {
    track = await search(query);
  }

  if (!track) return `No YouTube results for "${query}"`;

  queue.push({ username, nickname, track, time: Date.now() });
  broadcast({ type: 'ytPlay', videoId: track.videoId, title: track.title, channel: track.channel, username, nickname });
  broadcast({ type: 'songQueued', username, nickname, track: { name: track.title, artist: track.channel, source: 'youtube' } });
  console.log(`[YOUTUBE] Queued: ${track.title} by ${track.channel} (requested by ${nickname})`);
  return `🎵 Queued: ${track.title} — ${track.channel}`;
}

function getQueue() { return queue; }
function getLastTrack() { return queue.length ? queue[queue.length - 1] : null; }
function getStatus() { return { enabled, queue: queue.slice(-10) }; }
function setEnabled(v) { enabled = v; }

module.exports = { setBroadcast, search, handleSongRequest, getQueue, getLastTrack, getStatus, setEnabled };
