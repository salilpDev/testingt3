// Tiny shared app object: UI state, plus a bridge to the simulation worker.
export function createApp(worker) {
  const listeners = new Map();
  let loading = false;
  const app = {
    state: {
      tool: 'select',       // 'select' | 'terrain' | 'food' | 'spawn'
      terrain: 2, species: 0, radius: 3,
      speed: 1, seed: '', selectedId: null,
    },
    latest: null,           // most recent snapshot
    edited: false,          // changed by a tool or disaster since the last save
    savedTick: null,        // tick of the last save of this island, or null
    send(msg, transfer) {
      if (msg.type === 'tool' || msg.type === 'disaster') app.edited = true;
      worker.postMessage(msg, transfer ?? []);
    },
    on(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      return () => listeners.get(type).delete(fn);
    },
    emit(type, payload) { listeners.get(type)?.forEach((fn) => fn(payload)); },
    // Changes state, forwards speed/selection to the worker, emits 'state' (patch).
    set(patch) {
      const changed = {};
      for (const [k, v] of Object.entries(patch)) if (app.state[k] !== v) changed[k] = app.state[k] = v;
      if (!Object.keys(changed).length) return;
      if ('speed' in changed) app.send({ type: 'speed', speed: changed.speed });
      if ('selectedId' in changed) app.send({ type: 'inspect', id: changed.selectedId });
      app.emit('state', changed);
    },
    // Both emit 'replace' first, so that work queued for the old island can be dropped.
    newWorld(seed) {
      app.emit('replace');
      app.set({ selectedId: null, seed: String(seed) });
      app.send({ type: 'init', seed: String(seed) });
    },
    loadWorld(save) {
      app.emit('replace');
      loading = true;
      app.set({ selectedId: null });
      app.send({ type: 'load', save });
    },
    notify(text, kind = 'info') { app.emit('notify', { text, kind }); }, // toast
  };
  worker.onmessage = ({ data }) => {
    if (data.type === 'snapshot') app.latest = data;
    if (data.type === 'ready') {
      app.edited = false; app.savedTick = loading ? data.tick : null; loading = false;
      app.set({ seed: data.seed });
    }
    if (data.type === 'error' && data.during === 'load') loading = false;
    if (data.type === 'error') app.notify(data.message, 'error');
    app.emit(data.type, data);
  };
  worker.onerror = (e) => app.notify(`Simulation error: ${e.message}`, 'error');
  return app;
}
