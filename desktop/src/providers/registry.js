'use strict';

/**
 * Plug-in Provider Registry.
 * Adding a new third-party software integration (e.g., music/SMTC, VS Code, file-drop)
 * only requires implementing { id, start(), stop(), updateSettings?() } and calling register().
 */
class ProviderRegistry {
  constructor(bus) {
    this.bus = bus;
    this.providers = new Map();
    this.started = false;
  }

  register(provider) {
    if (!provider || !provider.id) throw new Error('Provider must define an id');
    this.providers.set(provider.id, provider);
    if (this.started && typeof provider.start === 'function') {
      provider.start();
    }
    return provider;
  }

  get(id) {
    return this.providers.get(id) || null;
  }

  startAll() {
    this.started = true;
    for (const p of this.providers.values()) {
      try { p.start?.(); } catch {}
    }
  }

  stopAll() {
    this.started = false;
    for (const p of this.providers.values()) {
      try { p.stop?.(); } catch {}
    }
  }

  broadcastSettings(patch) {
    for (const p of this.providers.values()) {
      try { p.updateSettings?.(patch); } catch {}
    }
  }

  listIds() {
    return [...this.providers.keys()];
  }
}

module.exports = { ProviderRegistry };
