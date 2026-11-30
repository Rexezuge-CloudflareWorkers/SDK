import { AbstractQueueWorker } from '../base/AbstractQueueWorker.ts';
import type { WorkerExecutionContext } from '../base/AbstractEntrypointWorker.ts';
import { assertFinalMembers } from '../base/finalMembers.ts';
import { createLogger } from '../logger.ts';
import type { Logger } from '../logger.ts';
import { writeRedactedConsole } from '../redactedConsole.ts';

/**
The slice of a platform `Message<Body>` the dispatcher touches.
*/
interface QueueMessageLike<TBody> {
  readonly id: string;
  readonly body: TBody;
  ack(): void;
  retry(): void;
}

/**
The slice of a platform `MessageBatch<Body>` the dispatcher touches.
*/
interface QueueBatchLike<TBody> {
  readonly queue: string;
  readonly messages: readonly QueueMessageLike<TBody>[];
}

/**
One workflow instance to create.
*/
interface WorkflowCreateOptionsLike<TParams> {
  id?: string;
  params?: TParams;
}

/**
 * The slice of a platform `Workflow` binding the dispatcher calls.
 * `createBatch` is optional so an older binding (or a test double) still works
 * through the per-message path.
 */
interface WorkflowBindingLike<TParams> {
  create(options?: WorkflowCreateOptionsLike<TParams>): Promise<unknown>;
  createBatch?(batch: WorkflowCreateOptionsLike<TParams>[]): Promise<unknown>;
}

/**
The platform's instance-id ceiling.
*/
const WORKFLOW_INSTANCE_ID_MAX_LENGTH = 64;

/**
 * Queue → Workflow fan-out for inbound email events.
 *
 * Converged from `apps/background/src/EmailEventsDispatcherWorker.ts` in
 * Mail-Bee and Mail-Otter (identical but for the duplicate matcher; Mail-Bee's
 * stricter one is kept — a bare "exists" also matches "queue does not exist",
 * and acking that would silently drop the notification). Nothing here is
 * email-specific, so any queue that starts one workflow per message can use it.
 *
 * ## The contract (strict — owned here)
 *
 * - Every message gets a **deterministic** instance id,
 *   `prefix + sha256(queue:messageId)`, so a redelivered message cannot start a
 *   second workflow.
 * - One `createBatch` for the whole batch; on failure, one `create` per message.
 *   A message is acked when its instance exists (created now, or a duplicate),
 *   and retried otherwise.
 * - Nothing caught is ever logged: a message body *is* an email, so an error
 *   raised after decoding can carry headers or content. Log lines are static.
 *
 * `queue` and `onQueue` are `@final`: a subclass that redeclares either is
 * refused at construction.
 *
 * ## Extending (flexible)
 *
 * - {@link workflowFor} — required: the binding (`env.EMAIL_PROCESSING_WORKFLOW`).
 * - {@link paramsFor}, {@link instanceIdPrefix}, {@link isDuplicateInstanceError},
 *   {@link logger} — optional.
 */
abstract class EmailEventsDispatcher<TBody, TParams = TBody> extends AbstractQueueWorker<QueueBatchLike<TBody>> {
  public constructor() {
    super();
    assertFinalMembers(this, EmailEventsDispatcher, ['queue', 'onQueue']);
  }

  /**
   * @final The dispatch. Not an extension point — see the class note.
   */
  protected async onQueue(batch: QueueBatchLike<TBody>, env: Env, _ctx: WorkerExecutionContext): Promise<void> {
    const workflow = this.workflowFor(env);
    const inputs: WorkflowCreateOptionsLike<TParams>[] = await Promise.all(
      batch.messages.map(async (message): Promise<WorkflowCreateOptionsLike<TParams>> => ({
        id: await this.instanceIdFor(batch.queue, message.id),
        params: this.paramsFor(message),
      })),
    );

    if (workflow.createBatch !== undefined && inputs.length > 0) {
      try {
        await workflow.createBatch(inputs);
        for (const message of batch.messages) message.ack();
        return;
      } catch {
        this.logger().warn('Batch workflow dispatch failed; falling back to per-message dispatch');
      }
    }

    await Promise.all(
      batch.messages.map(async (message, index): Promise<void> => {
        try {
          await workflow.create(inputs[index]);
          message.ack();
        } catch (error: unknown) {
          if (this.isDuplicateInstanceError(error)) {
            message.ack();
            return;
          }
          this.logger().error('Failed to dispatch email event workflow');
          message.retry();
        }
      }),
    );
  }

  /**
  The workflow binding the messages start instances of.
  */
  protected abstract workflowFor(env: Env): WorkflowBindingLike<TParams>;

  /**
  The instance params for one message. Default: the body itself.
  */
  protected paramsFor(message: QueueMessageLike<TBody>): TParams {
    return message.body as unknown as TParams;
  }

  /**
  The instance-id prefix. Default `emw_`, the family's existing ids.
  */
  protected instanceIdPrefix(): string {
    return 'emw_';
  }

  /**
   * Whether a `create` rejection means the instance already exists — the only
   * failure that is safe to ack. Anchored on *workflow/instance … already
   * exists* so "queue does not exist" and friends are retried.
   */
  protected isDuplicateInstanceError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /\b(?:workflow|instance)\b[^\n]+\balready exists\b/i.test(message);
  }

  /**
  The log port. Every line is a static message.
  */
  protected logger(): Logger {
    return createLogger('EmailEventsDispatcher');
  }

  /**
   * The base's unhandled-rejection sink, narrowed to the static message: the
   * caught value can carry message content, so it is dropped by default.
   */
  protected override reportUnhandled(message: string, _error: unknown): void {
    writeRedactedConsole('error', message);
  }

  private async instanceIdFor(queue: string, messageId: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${queue}:${messageId}`));
    const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    const prefix = this.instanceIdPrefix();
    return `${prefix}${hex.slice(0, Math.max(0, WORKFLOW_INSTANCE_ID_MAX_LENGTH - prefix.length))}`;
  }
}

export { EmailEventsDispatcher, WORKFLOW_INSTANCE_ID_MAX_LENGTH };
export type { QueueBatchLike, QueueMessageLike, WorkflowBindingLike, WorkflowCreateOptionsLike };
