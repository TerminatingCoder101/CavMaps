const WAKE_LIMIT = 120_000;
const IDLE_LIMIT = 15 * 60_000;
const unavailable = () => new Error("Can't reach CavMaps. Check your connection and try again.");
export type Connection = 'idle' | 'connecting' | 'slow' | 'network' | 'ready' | 'failed';

// A cancelled caller can leave without aborting a wake shared by other screens.
function waitFor<T>(task: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return task;
  return new Promise((resolve, reject) => {
    const cancel = () => reject(unavailable());
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    task.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

export function createReadiness(url: string) {
  let state: Connection = 'idle';
  let pending: Promise<void> | undefined;
  let wake: AbortController | undefined;
  let backgroundAt: number | undefined;
  const listeners = new Set<(state: Connection) => void>();
  function update(next: Connection) {
    state = next;
    listeners.forEach(listener => listener(next));
  }

  async function probe(signal: AbortSignal) {
    let delay = 1000;
    while (!signal.aborted) {
      const attempt = new AbortController();
      const abort = () => attempt.abort();
      signal.addEventListener('abort', abort);
      const timer = setTimeout(abort, 25_000);
      try {
        const response = await fetch(url + '/health', {
          signal: attempt.signal, headers: { 'Cache-Control': 'no-cache' },
        });
        if (response.ok) {
          const health = await response.json();
          if (health?.ok === true && health.dataReady === true) return;
        } else if (response.status >= 400 && response.status < 500 && ![408,429].includes(response.status)) {
          break;
        }
      } catch (error) {
        if (!attempt.signal.aborted && error instanceof TypeError) update('network');
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
      }
      if (signal.aborted) break;
      await new Promise<void>(resolve => {
        const done = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', done);
          resolve();
        };
        const timer = setTimeout(done, delay);
        signal.addEventListener('abort', done);
      });
      delay = Math.min(delay * 2, 10_000);
    }
    throw unavailable();
  }

  function ensure(signal?: AbortSignal | null): Promise<void> {
    if (signal?.aborted || backgroundAt !== undefined || state === 'failed') return Promise.reject(unavailable());
    if (state === 'ready') return Promise.resolve();
    if (!pending) {
      const controller = new AbortController();
      wake = controller;
      const deadline = setTimeout(() => controller.abort(), WAKE_LIMIT);
      const slow = setTimeout(() => { if (state === 'connecting') update('slow'); }, 5000);
      pending = waitFor(probe(controller.signal), controller.signal)
        .then(() => {
          if (controller.signal.aborted) throw unavailable();
          update('ready');
        })
        .catch(() => {
          if (wake === controller) update('failed');
          throw unavailable();
        })
        .finally(() => {
          clearTimeout(deadline);
          clearTimeout(slow);
          if (wake === controller) { pending = undefined; wake = undefined; }
        });
      update('connecting');
    }
    return waitFor(pending, signal);
  }

  function cancel() {
    const current = wake;
    pending = undefined;
    wake = undefined;
    current?.abort();
    update('failed');
  }

  return {
    ensure, cancel,
    subscribe(listener: (state: Connection) => void) {
      listeners.add(listener);
      listener(state);
      return () => { listeners.delete(listener); };
    },
    background() {
      backgroundAt ??= Date.now();
      if (wake) { cancel(); update('idle'); }
    },
    foreground() {
      if (backgroundAt !== undefined && (Date.now() - backgroundAt >= IDLE_LIMIT || state === 'failed')) update('idle');
      backgroundAt = undefined;
      return ensure();
    },
    retry() {
      if (state === 'failed') update('idle');
      return ensure();
    },
  };
}
