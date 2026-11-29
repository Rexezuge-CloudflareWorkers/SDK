import { AbstractScheduledTask, CronTasksDurableObject, createLogger, TaskRegistry } from '@rexezuge/runtime';

/**
 * An example phase-1 task. Replace it with the repo's own; every run is contained, expired and bookkept by the base class.
 */
class HeartbeatTask extends AbstractScheduledTask {
  protected handleScheduledTask(): Promise<void> {
    createLogger('background', '{{name}}').info('cron tick');
    return Promise.resolve();
  }
}

/**
 * The standard cron Durable Object: `scheduled()` in the entry worker forwards each tick here.
 * `fetch` and `onRequest` are the kit's `/run` contract; this class only decides what runs.
 */
export class CronTasks extends CronTasksDurableObject<Env> {
  protected createRegistry(): TaskRegistry {
    return new TaskRegistry().register(1, new HeartbeatTask());
  }
}
