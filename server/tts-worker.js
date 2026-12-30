/**
 * Shared TTS Worker — single Kokoro instance serving all premium users.
 * Runs as a child process spawned by the server.
 * Receives requests via IPC, returns base64 WAV audio.
 */

let engine = null;
let ready = false;

async function init() {
  try {
    const { KokoroTTS } = require('kokoro-js');
    console.log('[TTS-WORKER] Loading Kokoro model...');
    engine = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8' });
    ready = true;
    console.log('[TTS-WORKER] Ready');
    process.send({ type: 'ready' });
  } catch (e) {
    console.error('[TTS-WORKER] Failed to load:', e.message);
    process.send({ type: 'error', message: e.message });
  }
}

const queue = [];
let processing = false;

async function processQueue() {
  if (processing || !queue.length || !ready) return;
  processing = true;
  const { id, text, voice, speed } = queue.shift();
  try {
    const audio = await engine.generate(text, { voice: voice || 'af_heart', speed: speed || 1.0 });
    const wav = audio.toWav();
    const b64 = Buffer.from(wav).toString('base64');
    process.send({ type: 'result', id, audio: b64 });
  } catch (e) {
    process.send({ type: 'result', id, error: e.message });
  }
  processing = false;
  if (queue.length) setImmediate(processQueue);
}

process.on('message', (msg) => {
  if (msg.type === 'generate') {
    queue.push(msg);
    processQueue();
  }
});

init();
