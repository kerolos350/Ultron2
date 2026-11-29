// Applies the mobile theme, accent, font scale and native status bar styling.
import { isNative } from '../core/util.js';

const ACCENTS = {
  terracotta: { accent: '#d97757', soft: 'rgba(217, 119, 87, 0.16)', contrast: '#ffffff' },
  blue: { accent: '#6b9fd8', soft: 'rgba(107, 159, 216, 0.16)', contrast: '#08121d' },
  violet: { accent: '#a78bda', soft: 'rgba(167, 139, 218, 0.16)', contrast: '#140d20' },
  green: { accent: '#6bbf8a', soft: 'rgba(107, 191, 138, 0.16)', contrast: '#05140b' },
  amber: { accent: '#e0ab5a', soft: 'rgba(224, 171, 90, 0.16)', contrast: '#1a1205' },
};

let media = null;

export function resolvedTheme(theme) {
  if (theme === 'light' || theme === 'dark') return theme;
  try {
    return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(settings, { onChange } = {}) {
  const root = document.documentElement;
  const theme = resolvedTheme(settings.theme);
  root.dataset.theme = theme;
  root.dataset.accent = settings.accent || 'terracotta';
  const accent = ACCENTS[root.dataset.accent] || ACCENTS.terracotta;
  root.style.setProperty('--accent', accent.accent);
  root.style.setProperty('--accent-soft', accent.soft);
  root.style.setProperty('--accent-contrast', accent.contrast);
  root.style.setProperty('--font-scale', String(settings.fontScale || 1));
  root.classList.toggle('serif-replies', Boolean(settings.serifReplies));
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#faf9f5' : '#141413');

  if (isNative()) {
    (async () => {
      try {
        const { StatusBar, Style } = await import('@capacitor/status-bar');
        await StatusBar.setStyle({ style: theme === 'light' ? Style.Light : Style.Dark });
        if (globalThis.Capacitor?.getPlatform?.() === 'android') {
          await StatusBar.setBackgroundColor({ color: theme === 'light' ? '#faf9f5' : '#141413' });
        }
      } catch {}
    })();
  }

  if (!media) {
    media = matchMedia('(prefers-color-scheme: light)');
    media.addEventListener('change', () => {
      if (onChange) onChange();
    });
  }
}

export function applyThemeFromSettings(settings) {
  applyTheme(settings);
}

export function nextTheme(theme) {
  if (theme === 'system') return 'dark';
  if (theme === 'dark') return 'light';
  return 'system';
}

export function themeLabel(theme) {
  if (theme === 'light') return 'Light';
  if (theme === 'dark') return 'Dark';
  return 'System';
}

export function accentOptions() {
  return Object.keys(ACCENTS);
}
