/**
 * Talks to the engine worker. If the browser cannot start a worker (or it fails later), searches
 * run inline instead, on a short leash: at most INLINE_MAX_MS each, scheduled after the current
 * frame, so even then the board never freezes for long.
 */
import {
  Engine,
  type EngineReply,
  type EngineRequest,
  type EngineTask,
  isEngineReply,
  runTask,
  type SearchPlan,
} from './engine';

/** Longest inline search when no worker is available. */
export const INLINE_MAX_MS = 120;

export interface EngineJob {
  task: EngineTask;
  fen: string;
  seen: string[];
  plan: SearchPlan;
}

type Callback = (reply: EngineReply) => void;

export class EngineClient {
  private worker: Worker | null = null;
  private readonly waiting = new Map<number, { req: EngineRequest; cb: Callback }>();
  private seq = 0;
  private fresh = true;
  private inline: Engine | null = null;
  private disposed = false;

  constructor() {
    try {
      this.worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<unknown>) => this.onReply(e.data);
      this.worker.onerror = () => this.failOver();
    } catch {
      this.worker = null;
    }
  }

  /** Queues a search; `cb` gets the answer (later, never synchronously). Returns its id. */
  run(job: EngineJob, cb: Callback): number {
    const id = ++this.seq;
    const req: EngineRequest = {
      id,
      task: job.task,
      fen: job.fen,
      seen: job.seen,
      plan: job.plan,
      seed: Math.floor(Math.random() * 0x7fffffff),
      ...(this.fresh ? { fresh: true } : {}),
    };
    this.fresh = false;
    this.waiting.set(id, { req, cb });
    if (this.worker) {
      this.worker.postMessage(req);
    } else {
      this.runInline(req);
    }
    return id;
  }

  dispose(): void {
    this.disposed = true;
    this.waiting.clear();
    this.worker?.terminate();
    this.worker = null;
  }

  private onReply(data: unknown): void {
    if (!isEngineReply(data)) return;
    const job = this.waiting.get(data.id);
    if (!job) return;
    this.waiting.delete(data.id);
    job.cb(data);
  }

  /** The worker broke: everything still waiting runs inline. */
  private failOver(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const { req } of this.waiting.values()) this.runInline({ ...req, fresh: true });
  }

  private runInline(req: EngineRequest): void {
    window.setTimeout(() => {
      if (this.disposed || !this.waiting.has(req.id)) return;
      this.inline ??= new Engine();
      const plan = { ...req.plan, maxMs: Math.min(req.plan.maxMs, INLINE_MAX_MS) };
      this.onReply(runTask({ ...req, plan }, this.inline));
    }, 0);
  }
}
