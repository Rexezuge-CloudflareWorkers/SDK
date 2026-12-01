import { createLogger } from '../logger.ts';
import type { Logger } from '../logger.ts';
import { assertCronInstanceName, CRON_TASKS_INSTANCE_NAME, CRON_TASKS_RUN_URL } from './cronContract.ts';
import type { CronRunRequestBody } from './cronContract.ts';

/**
 * The slice of a Durable Object stub the dispatcher calls. A real
 * `DurableObjectStub` satisfies it.
 */
interface DurableObjectStubLike {
  fetch(request: Request): Promise<Response>;
}

/**
 * The slice of a `DurableObjectNamespace` the dispatcher calls. Generic over
 * the id so the platform's `DurableObjectId` flows through untouched.
 */
interface DurableObjectNamespaceLike<TId = unknown> {
  idFromName(name: string): TId;
  get(id: TId): DurableObjectStubLike;
}

/**
What one dispatch observed. Never a rejection: see the function note.
*/
interface CronDispatchResult {
  /**
  `completed` (2xx), `already_running` (202), `failed` (any other answer), or `unreachable` (the stub rejected). An invalid instance name is `failed` with a `null` status.
  */
  readonly outcome: 'completed' | 'already_running' | 'failed' | 'unreachable';
  /**
  The HTTP status, or `null` when there was no answer (the stub rejected, or the instance name was invalid).
  */
  readonly httpStatus: number | null;
}

interface CronDispatchOptions {
  /**
  The instance name. Default `'global'` — one object serialises every tick. Must be 1 to 128 printable ASCII
  characters; an invalid name is reported and answers `failed` (this function never rejects).
  */
  instanceName?: string;
  /**
  The URL posted to. Default `https://cron-tasks.invalid/run`.
  */
  url?: string;
  /**
  The log port. Lines are static messages with the status only.
  */
  logger?: Logger;
}

/**
 * Forward a cron tick to the cron Durable Object — the entry-worker half of the
 * `scheduled → CronTasksDurableObject → TaskRegistry` pattern.
 *
 * Converged from the `onScheduled` bodies in AWS-AccessBridge, Agent-Router,
 * CalDAV-Bridge, ChordDHT-Tracker, Mail-Meow (and their siblings): resolve
 * `idFromName('global')`, `POST /run` with `{ cron, scheduledTime }`, and make a
 * skipped tick (202) visible as a warning — a guard stuck on `already_running`
 * for many ticks is how a wedged run shows itself.
 *
 * **Never rejects.** It runs inside `ctx.waitUntil` (or a `scheduled()` the
 * platform would retry), and a dispatch failure is reported, not thrown, so
 * the outcome is the return value. Pass the result to a test or ignore it.
 */
async function dispatchCronToDurableObject<TId>(
  namespace: DurableObjectNamespaceLike<TId>,
  controller: CronRunRequestBody,
  options: CronDispatchOptions = {},
): Promise<CronDispatchResult> {
  const logger = options.logger ?? createLogger('CronDispatch');
  const body: CronRunRequestBody = { cron: controller.cron, scheduledTime: controller.scheduledTime };
  let instanceName: string;
  try {
    instanceName = assertCronInstanceName(options.instanceName ?? CRON_TASKS_INSTANCE_NAME);
  } catch {
    logger.error('The cron Durable Object instance name is invalid');
    return { outcome: 'failed', httpStatus: null };
  }
  let response: Response;
  try {
    const stub = namespace.get(namespace.idFromName(instanceName));
    response = await stub.fetch(
      new Request(options.url ?? CRON_TASKS_RUN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  } catch {
    logger.error('Failed to invoke the cron Durable Object');
    return { outcome: 'unreachable', httpStatus: null };
  }
  if (response.status === 202) {
    logger.warn('Cron Durable Object skipped this tick (already running)', `status=${response.status}`);
    return { outcome: 'already_running', httpStatus: response.status };
  }
  if (!response.ok) {
    logger.error('Cron Durable Object returned an error response', `status=${response.status}`);
    return { outcome: 'failed', httpStatus: response.status };
  }
  return { outcome: 'completed', httpStatus: response.status };
}

export { dispatchCronToDurableObject };
export type { CronDispatchOptions, CronDispatchResult, DurableObjectNamespaceLike, DurableObjectStubLike };
