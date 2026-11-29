import { AbstractEntrypointWorker } from '@rexezuge/runtime';
{{#d1}}
import { UserIdentityService } from '@rexezuge/identity';
import { UnauthorizedError } from '@rexezuge/errors';
{{/d1}}
import { createApp } from './app';
import type { ResolveUserId } from './app';
{{#background}}
export { CronTasks } from '{{scope}}/background';
{{/background}}

{{#d1}}
const resolveUserId: ResolveUserId = async (email, env) => {
  const account = await new UserIdentityService({ DB: env.DB }).resolveOrRegister(email);
  if (account === null) throw new UnauthorizedError('Unrecognized account');
  return account.id;
};
{{/d1}}
{{^d1}}
// No database: the verified address is the account key. Add the `d1` feature for the family identity layer.
const resolveUserId: ResolveUserId = (email) => Promise.resolve(email.trim().toLowerCase());
{{/d1}}

class ApiWorker extends AbstractEntrypointWorker {
  private readonly app = createApp(resolveUserId);

  protected onRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return Promise.resolve(this.app.fetch(request, env, ctx));
  }
{{#background}}

  protected override cronTasksNamespace(env: Env) {
    return env.CRON_TASKS;
  }
{{/background}}
}

export default ApiWorker;
