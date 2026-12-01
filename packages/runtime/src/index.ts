/**
 * `@rexezuge/runtime` — the platform foundation layer: DI, configuration,
 * worker bases, the cron Durable Object, logger, KV cache. One dependency, `@rexezuge/shared` (the log redaction core); the one platform import
 * is type-only, resolved through each consumer's generated wrangler types.
 */

import { resetBreakerForTests as resetBreakerForTestsSeam, resetLogLevelForTests as resetLogLevelForTestsSeam } from './testing.ts';

export { Container } from './di/Container.ts';
export type { Factory, Token } from './di/Container.ts';
export { asScopedContext, getRequestScope, tryGetRequestScope, setRequestScope, SCOPE_MISSING_MESSAGE } from './di/RequestScope.ts';
export type { ScopedContext } from './di/RequestScope.ts';
export { AppConfiguration } from './config/AppConfiguration.ts';
export { EnvParser } from './config/EnvParser.ts';
export { DEFAULT_SITE_URL } from './config/ConfigurationDefaults.ts';
export { AbstractEntrypointWorker } from './base/AbstractEntrypointWorker.ts';
export type { WorkerExecutionContext, WorkerScheduledController } from './base/AbstractEntrypointWorker.ts';
export { AbstractDurableObjectWorker } from './base/AbstractDurableObjectWorker.ts';
export { AbstractQueueWorker } from './base/AbstractQueueWorker.ts';
export { AbstractWorkflowWorker } from './base/AbstractWorkflowWorker.ts';
export { BASE_WORKER_MESSAGES } from './base/baseWorkerError.ts';
export type { BaseWorkerOperation } from './base/baseWorkerError.ts';
export { consoleSink, createLogger, isLogLevel, resolveLogLevel, setLogLevel } from './logger.ts';
export type { CreateLoggerOptions, LogLevel, Logger, LogSink } from './logger.ts';
export { createJsonSink } from './jsonSink.ts';
export type { JsonSinkOptions } from './jsonSink.ts';
export { redactingSink } from './redactingSink.ts';
export type { RedactingSinkOptions } from './redactingSink.ts';
export {
  COOLDOWN_MS,
  FAILURE_THRESHOLD,
  KV_DOMAINS,
  KV_KEY_VERSION,
  KV_MAX_KEY_LENGTH,
  KV_MIN_TTL_SECONDS,
  KvCache,
  PURGE_LIST_LIMIT,
  PURGE_MAX_PAGES,
  UNMETERED,
  buildKvKey,
  clampTtl,
  digest128,
  sanitizeSegment,
  utf8ByteLength,
} from './kv/index.ts';
export type { KvDomainDef, KvDomainName, KvDomains, KvNamespaceLike, KvPutOptions, SubrequestMeterLike } from './kv/index.ts';
export { AbstractScheduledTask, TaskRegistry } from './scheduled/index.ts';
export { AbstractPruningTask, DEFAULT_PRUNE_BATCH_SIZE, DEFAULT_PRUNE_MAX_BATCHES } from './scheduled/AbstractPruningTask.ts';
export type { PruningBudget, PruningDetails, PruningStopReason, PruningTarget } from './scheduled/AbstractPruningTask.ts';
export {
  assertCronInstanceName,
  CRON_TASKS_INSTANCE_NAME,
  CRON_TASKS_RUN_PATH,
  CRON_TASKS_RUN_URL,
  CronRunError,
  CronTasksDurableObject,
  DEFAULT_MAX_RUN_AGE_MS,
  dispatchCronToDurableObject,
  MAX_CRON_INSTANCE_NAME_LENGTH,
} from './cron/index.ts';
export type {
  CronDispatchOptions,
  CronDispatchResult,
  CronRunContext,
  CronRunRequestBody,
  CronRunStatus,
  DurableObjectNamespaceLike,
  DurableObjectStubLike,
} from './cron/index.ts';
export { EmailEventsDispatcher, WORKFLOW_INSTANCE_ID_MAX_LENGTH } from './email/EmailEventsDispatcher.ts';
export type { QueueBatchLike, QueueMessageLike, WorkflowBindingLike, WorkflowCreateOptionsLike } from './email/EmailEventsDispatcher.ts';
export type {
  ApplicationRunHandle,
  ExecutionContextLike,
  ScheduledControllerLike,
  ScheduledTaskEnv,
  TaskLogger,
  TaskRunRecorder,
  TaskRunSummary,
} from './scheduled/index.ts';

// Test seams, re-exported from the root barrel only for compatibility. Bound as
// consts rather than re-export specifiers so the @deprecated tag reaches callers.

/**
 * @deprecated Import from '@rexezuge/runtime/testing'. Removed in 2.0.
 */
export const resetBreakerForTests: typeof resetBreakerForTestsSeam = resetBreakerForTestsSeam;
/**
 * @deprecated Import from '@rexezuge/runtime/testing'. Removed in 2.0.
 */
export const resetLogLevelForTests: typeof resetLogLevelForTestsSeam = resetLogLevelForTestsSeam;
