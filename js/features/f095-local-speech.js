'use strict';
// F095 Local voice transcription: runs Whisper on this machine through
// transformers.js (ONNX Runtime) so recorded audio never leaves the device.
//
// The renderer hands over a data URL recorded with MediaRecorder. ffmpeg
// decodes it to 16 kHz mono float32 PCM, then the Whisper pipeline transcribes
// that buffer. Models are cached under ~/.ultron/models on first use.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const MODELS = [
  // English-only checkpoints: fastest, but they cannot transcribe another
  // language.
  { id: 'onnx-community/whisper-tiny.en', label: 'Whisper Tiny (English, fastest)', size: '~40 MB', multilingual: false },
  { id: 'onnx-community/whisper-base.en', label: 'Whisper Base (English, balanced)', size: '~80 MB', multilingual: false },
  { id: 'onnx-community/whisper-small.en', label: 'Whisper Small (English, accurate)', size: '~250 MB', multilingual: false },
  // Multilingual checkpoints. Each one transcribes every language in
  // LANGUAGES below (English, Arabic, Spanish, French, German, Portuguese,
  // Russian, Hindi, Chinese, Japanese, Korean, Italian, Turkish, Dutch,
  // Polish, Ukrainian, Persian, Urdu, Indonesian and Vietnamese).
  { id: 'onnx-community/whisper-tiny', label: 'Whisper Tiny (multilingual)', size: '~40 MB', multilingual: true },
  { id: 'onnx-community/whisper-base', label: 'Whisper Base (multilingual)', size: '~80 MB', multilingual: true },
  { id: 'onnx-community/whisper-small', label: 'Whisper Small (multilingual)', size: '~250 MB', multilingual: true },
  { id: 'onnx-community/whisper-large-v3-turbo', label: 'Whisper Large v3 Turbo (multilingual)', size: '~800 MB', multilingual: true },
];

const DEFAULT_MODEL = 'onnx-community/whisper-tiny.en';
/* English-only checkpoints are the fastest default, but they cannot transcribe
 * another language. Choosing a non-English dictation language switches to the
 * multilingual checkpoint automatically. */
const MULTILINGUAL_MODEL = 'onnx-community/whisper-base';

const LANGUAGES = [
  { code: 'en', label: 'English', native: 'English' },
  { code: 'ar', label: 'Arabic', native: 'العربية' },
  { code: 'es', label: 'Spanish', native: 'Español' },
  { code: 'fr', label: 'French', native: 'Français' },
  { code: 'de', label: 'German', native: 'Deutsch' },
  { code: 'pt', label: 'Portuguese', native: 'Português' },
  { code: 'ru', label: 'Russian', native: 'Русский' },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी' },
  { code: 'zh', label: 'Chinese', native: '中文' },
  { code: 'ja', label: 'Japanese', native: '日本語' },
  { code: 'ko', label: 'Korean', native: '한국어' },
  { code: 'it', label: 'Italian', native: 'Italiano' },
  { code: 'tr', label: 'Turkish', native: 'Türkçe' },
  { code: 'nl', label: 'Dutch', native: 'Nederlands' },
  { code: 'pl', label: 'Polish', native: 'Polski' },
  { code: 'uk', label: 'Ukrainian', native: 'Українська' },
  { code: 'fa', label: 'Persian', native: 'فارسی' },
  { code: 'ur', label: 'Urdu', native: 'اردو' },
  { code: 'id', label: 'Indonesian', native: 'Bahasa Indonesia' },
  { code: 'vi', label: 'Vietnamese', native: 'Tiếng Việt' },
];

function normalizeLanguage(value) {
  const code = String(value || '').toLowerCase().split(/[-_]/)[0];
  return LANGUAGES.some((entry) => entry.code === code) ? code : 'en';
}

function isEnglishModel(model) {
  return /\.en$/i.test(String(model || ''));
}

// One pipeline per model stays warm for follow-up dictation.
const pipelines = new Map();

function modelStore(ctx) {
  return ctx.store('voice');
}

function selectedModel(ctx) {
  const stored = modelStore(ctx).get('model', '');
  const wanted = String(stored || process.env.ULTRON_STT_MODEL || DEFAULT_MODEL);
  return MODELS.some((entry) => entry.id === wanted) ? wanted : DEFAULT_MODEL;
}

function selectedLanguage(ctx) {
  return normalizeLanguage(modelStore(ctx).get('language', 'en'));
}

function cacheDir(ctx) {
  return path.join(ctx.dataDir || path.join(os.homedir(), '.ultron'), 'models');
}

function transformersPath() {
  try {
    return require.resolve('@huggingface/transformers');
  } catch {
    return '';
  }
}

function hasFfmpeg() {
  try {
    const probe = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 5000 });
    return probe.status === 0;
  } catch {
    return false;
  }
}

function modelCacheLayout(ctx, model) {
  const m = String(model);
  const [org, name] = m.split('/');
  const dir = cacheDir(ctx);
  // transformers.js standard layout: {cacheDir}/models--org--model/
  const standard = path.join(dir, `models--${org}--${name}`);
  // Alternative nested layout: {cacheDir}/org/model/
  const nested = path.join(dir, org, name);
  return { standard, nested };
}

function isCached(ctx, model) {
  const { standard, nested } = modelCacheLayout(ctx, model);
  for (const dir of [standard, nested]) {
    try {
      const stat = fs.statSync(dir);
      if (!stat || !stat.isDirectory()) continue;
      const files = fs.readdirSync(dir);
      // A real download carries at least one of these hallmark files.
      if (files.some((f) => /^(config|generation_config|tokenizer)(_config)?\.json$/.test(f))) {
        return true;
      }
    } catch {}
  }
  return false;
}

function status(ctx) {
  const model = selectedModel(ctx);
  const language = selectedLanguage(ctx);
  const engine = transformersPath() ? 'transformers.js' : '';
  const ffmpeg = hasFfmpeg();
  const cached = isCached(ctx, model);
  let reason = '';
  if (!engine) reason = 'Install @huggingface/transformers to enable on-device speech.';
  else if (!ffmpeg) reason = 'Install ffmpeg so recordings can be decoded locally.';
  return {
    status: 'ok',
    available: Boolean(engine && ffmpeg),
    engine: engine || 'unavailable',
    ffmpeg,
    cached,
    model,
    models: MODELS.map((entry) => ({ ...entry, cached: isCached(ctx, entry.id) })),
    language,
    languages: LANGUAGES.slice(),
    multilingual: !isEnglishModel(model),
    cacheDir: cacheDir(ctx),
    reason,
  };
}

function setModel(ctx, args = {}) {
  const model = String(args.model || '');
  if (!MODELS.some((entry) => entry.id === model)) {
    return { status: 'error', code: 'EMODEL', detail: `Unknown local speech model: ${model}`, models: MODELS.slice() };
  }
  modelStore(ctx).set('model', model);
  return { status: 'ok', model, ...status(ctx) };
}

/* Language selection is persisted next to the model. A non-English language
 * cannot use an English-only checkpoint, so switch to the multilingual model
 * once instead of failing at the end of a recording. */
function setLanguage(ctx, args = {}) {
  const code = String(args.language || '').toLowerCase().split(/[-_]/)[0];
  if (!LANGUAGES.some((entry) => entry.code === code)) {
    return { status: 'error', code: 'ELANGUAGE', detail: `Unsupported dictation language: ${args.language}`, languages: LANGUAGES.slice() };
  }
  modelStore(ctx).set('language', code);
  let model = selectedModel(ctx);
  let switched = false;
  if (code !== 'en' && isEnglishModel(model)) {
    model = MULTILINGUAL_MODEL;
    modelStore(ctx).set('model', model);
    switched = true;
  }
  return { status: 'ok', language: code, model, switched, ...status(ctx) };
}

function dataUrlToBuffer(value) {
  const text = String(value || '');
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(text);
  if (!match) return Buffer.isBuffer(value) ? value : Buffer.alloc(0);
  const body = match[3] || '';
  return match[2] ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body), 'binary');
}

/* Decode any container ffmpeg understands (webm/opus, ogg, wav, mp4) into the
 * mono 16 kHz float buffer Whisper expects. */
function decodeAudio(buffer) {
  return new Promise((resolve, reject) => {
    if (!buffer || !buffer.length) return reject(Object.assign(new Error('No audio was recorded'), { code: 'EEMPTY' }));
    let child;
    try {
      child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'f32le', '-ac', '1', '-ar', '16000', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      return reject(Object.assign(error, { code: 'ENOFFMPEG' }));
    }
    const chunks = [];
    const errors = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => errors.push(chunk));
    child.on('error', (error) => reject(Object.assign(error, { code: 'ENOFFMPEG' })));
    child.on('close', (code) => {
      const raw = Buffer.concat(chunks);
      if (code !== 0 || raw.length < 4) {
        const detail = Buffer.concat(errors).toString('utf8').trim() || `ffmpeg exited with code ${code}`;
        return reject(Object.assign(new Error(detail), { code: 'EDECODE' }));
      }
      // f32le → Float32Array without copying the underlying bytes twice.
      const samples = new Float32Array(raw.length / 4);
      for (let i = 0; i < samples.length; i += 1) samples[i] = raw.readFloatLE(i * 4);
      resolve(samples);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(buffer);
  });
}

async function loadPipeline(ctx, model) {
  if (pipelines.has(model)) return pipelines.get(model);
  const entry = transformersPath();
  if (!entry) {
    throw Object.assign(new Error('The on-device speech engine is not installed'), { code: 'EENGINE' });
  }
  const transformers = await import('@huggingface/transformers');
  if (transformers.env) {
    transformers.env.cacheDir = cacheDir(ctx);
    transformers.env.allowLocalModels = true;
    transformers.env.allowRemoteModels = true;
  }
  const pipe = await transformers.pipeline('automatic-speech-recognition', model, { dtype: 'q8' });
  pipelines.set(model, pipe);
  return pipe;
}

/** Download (if needed) and warm the configured model without transcribing. */
async function prepare(ctx, args = {}) {
  const model = args.model ? String(args.model) : selectedModel(ctx);
  try {
    await loadPipeline(ctx, model);
    return { status: 'ok', model, cached: true, cacheDir: cacheDir(ctx) };
  } catch (error) {
    return {
      status: 'error',
      code: error.code || 'ELOAD',
      detail: error.message || 'Could not load the local speech model',
      model,
      cacheDir: cacheDir(ctx),
    };
  }
}

async function transcribeLocal(ctx, args = {}) {
  const audio = dataUrlToBuffer(args.audio || args.data);
  if (!audio.length) return { status: 'error', code: 'EEMPTY', detail: 'No audio was recorded' };
  if (audio.length > 40 * 1024 * 1024) {
    return { status: 'error', code: 'ETOOLARGE', detail: 'Recording is too long for on-device transcription' };
  }
  if (!hasFfmpeg()) {
    return { status: 'error', code: 'ENOFFMPEG', detail: 'Install ffmpeg to decode recordings on this device.' };
  }
  let samples;
  try {
    samples = await decodeAudio(audio);
  } catch (error) {
    return { status: 'error', code: error.code || 'EDECODE', detail: error.message || 'Could not decode the recording' };
  }
  if (!samples.length) return { status: 'error', code: 'EEMPTY', detail: 'No speech detected' };
  const language = normalizeLanguage(args.language || selectedLanguage(ctx));
  // The renderer may still send navigator.language; honour the saved language
  // unless the caller explicitly supplies a supported one.
  let model = selectedModel(ctx);
  if (language !== 'en' && isEnglishModel(model)) model = MULTILINGUAL_MODEL;
  let pipe;
  try {
    pipe = await loadPipeline(ctx, model);
  } catch (error) {
    return {
      status: 'error',
      code: error.code || 'ELOAD',
      detail: error.message || 'Could not load the local speech model',
      model,
      cacheDir: cacheDir(ctx),
    };
  }
  try {
    const options = { chunk_length_s: 30, stride_length_s: 5 };
    if (isEnglishModel(model)) {
      // English-only checkpoints reject both `task` and `language`.
    } else {
      options.language = language;
      options.task = 'transcribe';
    }
    const output = await pipe(samples, options);
    const text = String((output && (output.text || (Array.isArray(output) && output[0] && output[0].text))) || '').trim();
    if (!text) return { status: 'error', code: 'EEMPTY', detail: 'No speech detected' };
    return { status: 'ok', text, model, language, engine: 'transformers.js', local: true, samples: samples.length };
  } catch (error) {
    return { status: 'error', code: 'ETRANSCRIBE', detail: error.message || 'On-device transcription failed', model };
  }
}

module.exports = {
  id: 'F095',
  name: 'Local voice transcription',
  part: 3,
  description: 'Transcribes recorded audio on this device with Whisper (transformers.js) and ffmpeg, without sending audio to a provider.',
  functions: ['status', 'transcribeLocal', 'prepare', 'setModel', 'setLanguage'],
  actions: { status, transcribeLocal, prepare, setModel, setLanguage, decodeAudio, dataUrlToBuffer, MODELS, LANGUAGES, DEFAULT_MODEL },
  async selftest(ctx) {
    const before = status(ctx);
    const sample = dataUrlToBuffer('data:audio/wav;base64,UklGRg==');
    const empty = await transcribeLocal(ctx, { audio: '' });
    const badModel = setModel(ctx, { model: 'not/a-model' });
    const chosen = setModel(ctx, { model: DEFAULT_MODEL });
    const badLanguage = setLanguage(ctx, { language: 'xx' });
    const arabic = setLanguage(ctx, { language: 'ar-EG' });
    const backToEnglish = setLanguage(ctx, { language: 'en' });
    const restoredModel = setModel(ctx, { model: DEFAULT_MODEL });
    const ok = before.status === 'ok'
      && typeof before.available === 'boolean'
      && Array.isArray(before.models) && before.models.length >= 3
      && Array.isArray(before.languages) && before.languages.length >= 10
      && before.languages.some((entry) => entry.code === 'ar')
      && before.language === 'en'
      && sample.length === 4
      && empty.code === 'EEMPTY'
      && badModel.code === 'EMODEL'
      && chosen.status === 'ok'
      && badLanguage.code === 'ELANGUAGE'
      && arabic.status === 'ok' && arabic.language === 'ar' && arabic.multilingual === true
      && backToEnglish.status === 'ok' && backToEnglish.language === 'en'
      && restoredModel.status === 'ok'
      && before.cacheDir.includes('models');
    return { ok, detail: `engine=${before.engine} ffmpeg=${before.ffmpeg} cached=${before.cached} models=${before.models.length} languages=${before.languages.length} ar=${arabic.model}` };
  },
};