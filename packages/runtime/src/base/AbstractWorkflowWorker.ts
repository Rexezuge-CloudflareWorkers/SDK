import { WorkflowEntrypoint } from 'cloudflare:workers';
import type { WorkflowEvent, WorkflowStep } from 'cloudflare:workers';
import { BASE_WORKER_MESSAGES, reportRedacted } from './baseWorkerError.ts';
import { assertFinalMembers } from './finalMembers.ts';

/**
 * The Workflow base, converged from the `AbstractWorkflowWorker` copies in
 * Edge-Git and Mail-Otter (Edge-Sonic ships the same shape as `runWorkflow.ts`
 * with a `WorkflowEntrypoint` wrapper around it).
 *
 * It extends the platform `WorkflowEntrypoint` because a workflow handler needs
 * `this.env` — it is where the bindings come from, and every step in a real
 * workflow builds a request scope from it. An earlier version of this file
 * modelled `WorkflowEventLike`/`WorkflowStepLike` as standalone structural
 * types and dropped the parent class, which removed `this.env` and reduced
 * `step.do` to `(name, callback)`. That is not a stricter shape, it is a lossy
 * one: it took away the per-step `retries`/`timeout` config that makes a step
 * retryable under the platform rather than a bare coroutine call. Both are
 * restored here, and the structural types are gone with them — the platform
 * types are the ones that were correct all along.
 *
 * `TEnv` is last and defaulted rather than first: every consumer in the family
 * writes `AbstractWorkflowWorker<TPayload, TResult>`, so leading with the env
 * type would silently reinterpret their payload as the environment. The default
 * is the ambient `Env`, which is what a handler wants unless it has narrowed its
 * bindings deliberately.
 */
abstract class AbstractWorkflowWorker<TPayload = unknown, TResult = unknown, TEnv = Env> extends WorkflowEntrypoint<TEnv, TPayload> {
  public constructor(ctx: ConstructorParameters<typeof WorkflowEntrypoint>[0], env: TEnv) {
    super(ctx, env);
    assertFinalMembers(this, AbstractWorkflowWorker, ['run']);
  }

  /**
   * @final Owns the error containment; extend through {@link onWorkflow}. A
   * subclass that redeclares it is refused at construction (`TypeError`).
   */
  public async run(event: Readonly<WorkflowEvent<TPayload>>, step: WorkflowStep): Promise<TResult> {
    try {
      return await this.onWorkflow(event, step);
    } catch (err: unknown) {
      this.reportUnhandled(BASE_WORKER_MESSAGES.workflow, err);
      throw err;
    }
  }

  /**
   * The sink for an unhandled rejection at this base's boundary. See
   * `AbstractEntrypointWorker.reportUnhandled`.
   */
  protected reportUnhandled(message: string, error: unknown): void {
    reportRedacted(message, error);
  }

  protected abstract onWorkflow(event: Readonly<WorkflowEvent<TPayload>>, step: WorkflowStep): Promise<TResult>;
}

export { AbstractWorkflowWorker };
