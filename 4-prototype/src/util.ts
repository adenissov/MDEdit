// Resolves after the next frame has been produced: rAF runs before paint, a message posted
// from inside rAF is delivered after the frame's paint/commit.
export function nextPaint(): Promise<void> {
  return new Promise((res) => {
    requestAnimationFrame(() => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => res();
      ch.port2.postMessage(0);
    });
  });
}

export function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

export async function watchLongTasks(ms: number) {
  const tasks: number[] = [];
  let po: PerformanceObserver | null = null;
  try {
    po = new PerformanceObserver((l) => { for (const e of l.getEntries()) tasks.push(e.duration); });
    po.observe({ type: "longtask", buffered: false });
  } catch { /* not supported */ }
  await sleep(ms);
  po?.disconnect();
  return { count: tasks.length, total: Math.round(tasks.reduce((a, b) => a + b, 0)), max: Math.round(Math.max(0, ...tasks)) };
}

// ---- typing latency --------------------------------------------------------------------
export interface KeySample { key: string; ts: number; nextPaint: number }
export interface EtEntry { name: string; start: number; dur: number; procStart: number; procEnd: number; id: number }

export const lat = { on: false, samples: [] as KeySample[], et: [] as EtEntry[] };

window.addEventListener("keydown", (e) => {
  if (!lat.on) return;
  const ts = e.timeStamp, key = e.key;
  requestAnimationFrame(() => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => lat.samples.push({ key, ts, nextPaint: performance.now() - ts });
    ch.port2.postMessage(0);
  });
}, true);

try {
  new PerformanceObserver((list) => {
    if (!lat.on) return;
    for (const e of list.getEntries() as PerformanceEventTiming[]) {
      lat.et.push({ name: e.name, start: e.startTime, dur: e.duration, procStart: e.processingStart, procEnd: e.processingEnd, id: (e as any).interactionId ?? 0 });
    }
  }).observe({ type: "event", durationThreshold: 16, buffered: false } as PerformanceObserverInit);
} catch { /* Event Timing missing */ }
