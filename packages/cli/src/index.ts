/**
 * `@rexezuge/cli`: the `rexezuge` command, and its pieces as functions.
 */
export { run } from './cli.ts';
export type { CliDeps } from './cli.ts';
export { memoryIo, processIo, UsageError } from './io.ts';
export type { Io } from './io.ts';
export { BUILTIN_CHECKS } from './doctor/registry.ts';
export { diagnose, runDoctor, scoreOf } from './doctor/run.ts';
export type { Check, CheckOutcome, DoctorReport, Finding, FindingStatus, Severity } from './doctor/types.ts';
export { runSync } from './sync/run.ts';
export type { SyncResult } from './sync/run.ts';
export { loadRepo } from './repo.ts';
export type { Repo } from './repo.ts';
export { callersFor, renderCaller, WORKFLOW_REF, WORKFLOW_TAG } from './workflow-callers.ts';
export { planIdentity } from './commands/identity.ts';
export { CLI_VERSION } from './version.ts';
