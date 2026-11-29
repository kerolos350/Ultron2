// Persisted mobile preferences.
import { getStorage } from './storage.js';

export const DEFAULT_SETTINGS = {
  schema: 1,
  mode: 'direct',
  model: '',
  onboardingDone: false,
  lastSessionId: null,
  theme: 'system',
  accent: 'terracotta',
  fontScale: 1,
  serifReplies: false,
  stream: true,
  haptics: true,
  showUsage: true,
  bridge: {
    url: '',
    token: '',
    deviceName: '',
    workspace: '',
    desktopName: '',
    policy: 'inherit',
    saveOnDesktop: false,
    connectedAt: null,
  },
  memory: [],
  customProviders: [],
  sessionsSort: 'updated',
  compactMessages: false,
};

export function mergeSettings(current, patch) {
  const base = { ...DEFAULT_SETTINGS, ...(current || {}) };
  const bridge = { ...DEFAULT_SETTINGS.bridge, ...((current && current.bridge) || {}), ...((patch && patch.bridge) || {}) };
  const merged = { ...base, ...(patch || {}), bridge };
  merged.memory = Array.isArray(merged.memory) ? merged.memory : [];
  merged.customProviders = Array.isArray(merged.customProviders) ? merged.customProviders : [];
  return merged;
}

export async function createSettingsStore(storage = null) {
  const store = storage || (await getStorage());
  let data = mergeSettings(await store.get('settings', null), null);
  return {
    get() {
      return data;
    },
    async load() {
      data = mergeSettings(await store.get('settings', null), null);
      return data;
    },
    async save(patch) {
      data = mergeSettings(data, patch);
      await store.set('settings', data);
      return data;
    },
    async reset() {
      data = mergeSettings({}, null);
      await store.set('settings', data);
      return data;
    },
  };
}
