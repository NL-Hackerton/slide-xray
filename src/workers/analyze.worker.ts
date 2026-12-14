/// <reference lib="webworker" />
// Runs the engine's analyze() off the main thread and posts back a serializable summary.
//
// The engine parses OOXML with DOMParser. No current major browser exposes DOMParser inside
// workers, so this worker first reports whether it can run at all ({ type: 'ready', dom }).
// When dom is false the caller (src/ui/analysis.ts) runs analyze() on the main thread instead.
// The engine is imported lazily so an unusable worker never downloads it.

import type { AnalysisSummary } from '../ui/summary';

export type WorkerRequest = { type: 'analyze'; id: number; bytes: ArrayBuffer };
export type WorkerResponse =
  | { type: 'ready'; dom: boolean }
  | { type: 'result'; id: number; summary: AnalysisSummary }
  | { type: 'error'; id: number; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (msg: WorkerResponse) => scope.postMessage(msg);

const hasDom = typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined';

const engine = hasDom
  ? Promise.all([import('../engine'), import('../ui/summary')]).then(([e, s]) => ({ analyze: e.analyze, summarize: s.summarize }))
  : null;

if (engine) engine.then(() => post({ type: 'ready', dom: true }), () => post({ type: 'ready', dom: false }));
else post({ type: 'ready', dom: false });

scope.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const { id, bytes } = ev.data;
  try {
    if (!engine) throw new Error('DOMParser is not available in this worker.');
    const { analyze, summarize } = await engine;
    post({ type: 'result', id, summary: summarize(await analyze(bytes)) });
  } catch (err) {
    post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
  }
};
