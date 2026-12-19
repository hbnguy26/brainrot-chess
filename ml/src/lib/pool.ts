import os from 'node:os';
import { Worker } from 'node:worker_threads';
import type { TaskName, Tasks } from './tasks';

/** Runs tasks (see tasks.ts) on all CPU cores but one (BRAINROT_WORKERS overrides, e.g. 4 on a 4-core cloud VM). */
export class Pool {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private queue: (() => void)[] = [];
  private nextId = 0;

  constructor(size = Number(process.env.BRAINROT_WORKERS) || Math.max(1, os.cpus().length - 1)) {
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { execArgv: ['--import', 'tsx'] });
      w.unref();
      this.workers.push(w);
      this.idle.push(w);
    }
  }

  get size() {
    return this.workers.length;
  }

  run<K extends TaskName>(task: K, args: Parameters<Tasks[K]>[0]): Promise<Awaited<ReturnType<Tasks[K]>>> {
    return new Promise((resolve, reject) => {
      const start = () => {
        const w = this.idle.pop()!;
        const id = this.nextId++;
        const onMessage = (msg: { id: number; result?: unknown; error?: string }) => {
          if (msg.id !== id) return;
          w.off('message', onMessage);
          this.idle.push(w);
          this.queue.shift()?.();
          if (msg.error) reject(new Error(msg.error));
          else resolve(msg.result as Awaited<ReturnType<Tasks[K]>>);
        };
        w.on('message', onMessage);
        w.postMessage({ id, task, args });
      };
      if (this.idle.length) start();
      else this.queue.push(start);
    });
  }

  async close() {
    await Promise.all(this.workers.map((w) => w.terminate()));
  }
}
