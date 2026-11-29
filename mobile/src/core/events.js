// Tiny event bus for the mobile app.

export function createEmitter() {
  const listeners = new Map();
  return {
    on(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
      return () => listeners.get(type)?.delete(handler);
    },
    once(type, handler) {
      const off = this.on(type, (payload) => {
        off();
        handler(payload);
      });
      return off;
    },
    off(type, handler) {
      listeners.get(type)?.delete(handler);
    },
    emit(type, payload) {
      for (const handler of [...(listeners.get(type) || [])]) {
        try {
          handler(payload);
        } catch (error) {
          console.error(`[ultron] listener for ${type} failed`, error);
        }
      }
    },
    clear() {
      listeners.clear();
    },
  };
}

export const bus = createEmitter();
