import type { Ask } from './remix.ts';

type Job = { res: (t: string) => void; rej: (e: Error) => void; onText?: (t: string) => void };
/** The free writer, running in a background worker. */
export class Writer {
  private w?: Worker;
  private jobs = new Map<number, Job>();
  private n = 0;
  constructor(private onLoading: (loaded: number, total: number) => void) {}
  ask: Ask = (system, user, o) => {
    if (!this.w) {
      this.w = new Worker('/workers/writer.js', { type: 'module' });
      this.w.onmessage = ({ data }) => {
        if (data.type === 'loading') return this.onLoading(data.loaded, data.total);
        const j = this.jobs.get(data.id);
        if (data.type === 'text') return j?.onText?.(data.text);
        this.jobs.delete(data.id);
        if (data.type === 'done') j?.res(data.text); else j?.rej(new Error(data.message));
      };
      this.w.onerror = e => this.stop(e.message || 'The writer could not start.');
    }
    const id = ++this.n;
    return new Promise((res, rej) => {
      this.jobs.set(id, { res, rej, onText: o.onText });
      this.w!.postMessage({ id, system, user, max: o.max, temperature: o.temperature, think: o.think });
    });
  };
  stop(reason = 'Stopped') {
    this.w?.terminate();
    this.w = undefined;
    for (const j of this.jobs.values()) j.rej(new Error(reason));
    this.jobs.clear();
  }
}
