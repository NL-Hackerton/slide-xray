import { analyze } from '../engine';
import type { WorkerRequest, WorkerResponse } from '../workers/analyze.worker';
import { summarize, type AnalysisSummary } from './summary';

export type AnalysisMode = 'worker' | 'main-thread';

interface WorkerState {
  worker: Worker | null;
  /** Resolves to true when the worker can analyze (has DOMParser), false otherwise. */
  usable: Promise<boolean>;
}

let state: WorkerState | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (s: AnalysisSummary) => void; reject: (e: Error) => void }>();

/**
 * Start the analysis worker once. It reports whether it can run the engine; browsers
 * without DOMParser in workers (all current Chromium, Firefox and Safari builds) report false
 * and analysis falls back to the main thread. The worker is terminated in that case.
 */
export function startWorker(): Promise<boolean> {
  if (state) return state.usable;
  let worker: Worker | null = null;
  const usable = new Promise<boolean>((resolve) => {
    try {
      worker = new Worker(new URL('../workers/analyze.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(false);
      return;
    }
    const w = worker;
    w.onerror = () => resolve(false);
    w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (msg.type === 'ready') {
        if (!msg.dom) w.terminate();
        resolve(msg.dom);
        return;
      }
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.type === 'result') p.resolve(msg.summary);
      else p.reject(new Error(msg.message));
    };
  });
  state = { worker, usable };
  return usable;
}

/** Analyze a .pptx in the worker when possible, otherwise on the main thread. */
export async function runAnalysis(bytes: Uint8Array): Promise<{ summary: AnalysisSummary; mode: AnalysisMode }> {
  const usable = await startWorker();
  const worker = state?.worker;
  if (usable && worker) {
    const id = nextId++;
    // Send a copy so the caller keeps its bytes for rendering and fixing.
    const copy = bytes.slice().buffer;
    const summary = await new Promise<AnalysisSummary>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ type: 'analyze', id, bytes: copy } satisfies WorkerRequest, [copy]);
    });
    return { summary, mode: 'worker' };
  }
  // Main-thread fallback: yield one frame first so the "Analyzing" status can paint.
  await new Promise((r) => setTimeout(r, 0));
  return { summary: summarize(await analyze(bytes)), mode: 'main-thread' };
}
