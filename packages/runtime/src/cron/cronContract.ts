/**
 * The wire contract between the entry worker's `scheduled()` and the cron
 * Durable Object — one definition, so the two sides cannot drift.
 *
 * Converged from the `DURABLE_OBJECT_CRON_TASKS_RUN_URL` /
 * `DURABLE_OBJECT_NAMESPACE_GLOBAL` constants in the consumers'
 * `backend-runtime/src/constants/do/*.ts`.
 */

/**
The path the cron Durable Object answers.
*/
const CRON_TASKS_RUN_PATH = '/run';

/**
 * The URL the dispatcher posts to. The host is never resolved — a Durable
 * Object stub routes on the object, not the hostname — so it is a reserved
 * `.invalid` name that cannot accidentally reach the network.
 */
const CRON_TASKS_RUN_URL = `https://cron-tasks.invalid${CRON_TASKS_RUN_PATH}`;

/**
The single instance name: one object serialises every tick.
*/
const CRON_TASKS_INSTANCE_NAME = 'global';

const MAX_CRON_INSTANCE_NAME_LENGTH = 128;

/**
 * Validate a Durable Object instance name chosen for a cron schedule: a string of 1 to 128 printable ASCII
 * characters (space to `~`), so an expression such as `cron:*\/5 * * * *` passes and a control character, a
 * newline or an empty string never reaches `idFromName`. Throws a `TypeError` with a static message; returns the name.
 */
function assertCronInstanceName(name: unknown): string {
  if (typeof name !== 'string' || name.length === 0 || name.length > MAX_CRON_INSTANCE_NAME_LENGTH || !/^[\x20-\x7E]+$/.test(name)) {
    throw new TypeError(`A cron instance name must be 1 to ${MAX_CRON_INSTANCE_NAME_LENGTH} printable ASCII characters.`);
  }
  return name;
}

/**
 * How long a live run holds the `already_running` guard by default.
 *
 * Fifteen minutes, AWS-AccessBridge's value: generous against the family's
 * 10-minute crons, so only a run that outlived more than one full tick is
 * treated as wedged.
 */
const DEFAULT_MAX_RUN_AGE_MS = 15 * 60 * 1000;

/**
The body the dispatcher posts.
*/
interface CronRunRequestBody {
  cron: string;
  scheduledTime: number;
}

/**
The `status` field of every `/run` answer.
*/
type CronRunStatus = 'completed' | 'already_running' | 'failed';

/**
What a run's hooks are told about the run.
*/
interface CronRunContext {
  /**
  The cron expression that fired, or `''` when the trigger did not send one.
  */
  readonly cron: string;
  /**
  The platform's scheduled time, epoch ms; the start time when absent.
  */
  readonly scheduledTime: number;
  /**
  When this object accepted the run, epoch ms.
  */
  readonly startedAt: number;
}

export {
  assertCronInstanceName,
  CRON_TASKS_INSTANCE_NAME,
  MAX_CRON_INSTANCE_NAME_LENGTH,
  CRON_TASKS_RUN_PATH,
  CRON_TASKS_RUN_URL,
  DEFAULT_MAX_RUN_AGE_MS,
};
export type { CronRunContext, CronRunRequestBody, CronRunStatus };
