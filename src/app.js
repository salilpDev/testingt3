// Tiny shared app object: UI state, plus a bridge to the simulation worker.
export function createApp(worker) {
  const listeners = new Map();
  const app = {
    state: {
      tool: 'select',       // 'select' | 'terrain' | 'food' | 'spawn'
      terrain: 2, species: 0, radius: 3,
      speed: 1, seed: '', selectedId: null,
    },
    latest: null,           // most recent snapshot
    send: (msg, transfer) => worker.postMessage(msg, transfer ?? []),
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
    newWorld(seed) {
      app.set({ selectedId: null, seed: String(seed) });
      app.send({ type: 'init', seed: String(seed) });
    },
    loadWorld(save) {
      app.set({ selectedId: null });
      app.send({ type: 'load', save });
    },
    notify(text, kind = 'info') { app.emit('notify', { text, kind }); }, // toast
  };
  worker.onmessage = ({ data }) => {
    if (data.type === 'snapshot') app.latest = data;
    if (data.type === 'ready') app.set({ seed: data.seed });
    if (data.type === 'error') app.notify(data.message, 'error');
    app.emit(data.type, data);
  };
  worker.onerror = (e) => app.notify(`Simulation error: ${e.message}`, 'error');
  return app;
}
