'use strict';
// Ultron — UI sound effects (shell code).
//
// A tiny WebAudio synth: short tones are shaped on the fly, so there are no
// audio asset files to ship. Off until enabled in Settings → Notifications
// (the `soundEffects` setting); volume comes from `soundVolume` (0–1).
//
// Other shell modules call window.UltronSound.play('send' | 'receive' |
// 'notify' | 'error' | 'click'). Unknown names are ignored, and every failure
// path is silent so a missing AudioContext can never break the app.

(function () {
  const DEFAULTS = { enabled: false, volume: 0.6 };

  const PATTERNS = {
    // A short up-chirp when a prompt is sent.
    send: [
      { f: 620, d: 0.055, t: 'sine', g: 0.5 },
      { f: 880, d: 0.09, t: 'sine', g: 0.42, at: 0.05 },
    ],
    // A gentle down-chirp when a reply lands.
    receive: [
      { f: 560, d: 0.07, t: 'sine', g: 0.4 },
      { f: 420, d: 0.12, t: 'sine', g: 0.34, at: 0.06 },
    ],
    // A two-note ping for toasts and alerts.
    notify: [
      { f: 784, d: 0.09, t: 'triangle', g: 0.4 },
      { f: 1046, d: 0.14, t: 'triangle', g: 0.34, at: 0.08 },
    ],
    // A flat buzz for errors.
    error: [
      { f: 300, d: 0.13, t: 'sawtooth', g: 0.3 },
      { f: 200, d: 0.18, t: 'sawtooth', g: 0.28, at: 0.1 },
    ],
    // A soft tick for clicks and copy actions.
    click: [
      { f: 1250, d: 0.028, t: 'square', g: 0.16 },
    ],
  };

  let ctx = null;
  let enabled = DEFAULTS.enabled;
  let volume = DEFAULTS.volume;

  function audio() {
    if (ctx) return ctx;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try { ctx = new Ctor(); } catch (_e) { ctx = null; }
    return ctx;
  }

  function play(name) {
    if (!enabled) return false;
    const steps = PATTERNS[name];
    if (!steps || !steps.length) return false;
    const ac = audio();
    if (!ac) return false;
    try {
      if (ac.state === 'suspended') ac.resume().catch(() => {});
      const base = ac.currentTime + 0.01;
      let at = base;
      for (const step of steps) {
        const start = at + (step.at || 0);
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = step.t || 'sine';
        osc.frequency.setValueAtTime(step.f, start);
        const peak = Math.max(0.0001, (step.g || 0.4) * volume);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(peak, start + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + step.d);
        osc.connect(gain);
        gain.connect(ac.destination);
        osc.start(start);
        osc.stop(start + step.d + 0.03);
        at = start;
      }
      return true;
    } catch (_e) {
      return false;
    }
  }

  function setEnabled(value) {
    enabled = value === true || value === 'true';
  }

  function setVolume(value) {
    const n = Number(value);
    if (Number.isFinite(n)) volume = Math.min(1, Math.max(0, n));
  }

  // Apply a settings snapshot without a round-trip to F078.
  function sync(settings) {
    if (!settings) return;
    if ('soundEffects' in settings) setEnabled(settings.soundEffects);
    if ('soundVolume' in settings) setVolume(settings.soundVolume);
  }

  // Adopt persisted settings at boot. Missing values keep the defaults.
  async function load() {
    try {
      const api = window.ultron;
      if (!api || typeof api.invoke !== 'function') return;
      const res = await api.invoke('F078', 'currentSettings', {});
      const settings = res && res.ok !== false && res.value ? res.value : res;
      sync(settings && settings.settings ? settings.settings : settings);
    } catch (_e) { /* sound is optional */ }
  }

  window.UltronSound = {
    play,
    setEnabled,
    setVolume,
    sync,
    isEnabled: () => enabled,
  };

  // Settings controls fire a change event; keep the synth in step live.
  window.addEventListener('ultron:setting-changed', (event) => {
    const detail = (event && event.detail) || {};
    if (detail.key === 'soundEffects') setEnabled(detail.value);
    else if (detail.key === 'soundVolume') setVolume(detail.value);
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load);
  else load();
})();
