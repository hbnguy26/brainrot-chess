import { parentPort } from 'node:worker_threads';
import { tasks } from './tasks';

parentPort!.on('message', async ({ id, task, args }: { id: number; task: keyof typeof tasks; args: never }) => {
  try {
    const result = await tasks[task](args);
    parentPort!.postMessage({ id, result });
  } catch (e) {
    parentPort!.postMessage({ id, error: e instanceof Error ? (e.stack ?? e.message) : String(e) });
  }
});
