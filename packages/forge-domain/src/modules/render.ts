import { TaskQueue, type ModuleDefinition, type TaskInfo } from '@eco/core';
import { MANIFESTS } from '../manifests.ts';

export interface ForgeRenderAPI {
  /** File de tâches partagée : priorités, progression, annulation. */
  queue: TaskQueue;
  tasks(): TaskInfo[];
}

const definition: ModuleDefinition<ForgeRenderAPI> = {
  manifest: MANIFESTS.render,
  setup(ctx) {
    const queue = new TaskQueue(2);
    ctx.onDispose(queue.subscribe((task) => ctx.bus.emit('forge:render:task', task)));
    return { queue, tasks: () => queue.list() };
  },
  teardown(api) {
    for (const t of api.queue.list()) api.queue.cancel(t.id);
  },
};

export default definition;
