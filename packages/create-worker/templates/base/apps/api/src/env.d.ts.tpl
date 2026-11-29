// The Worker's bindings, declared by hand so the repo typechecks before `pnpm run typegen`.
interface Env {
  /**
   * `https://<team>.cloudflareaccess.com`
   */
  TEAM_DOMAIN: string;
  /**
   * The Access application's audience tag.
   */
  POLICY_AUD: string;
  /**
   * Local development only: sign in as this address without a token. Never set in production.
   */
  DEV_AUTH_EMAIL?: string;
{{#d1}}
  DB: D1Database;
{{/d1}}
{{#background}}
  CRON_TASKS: DurableObjectNamespace;
{{/background}}
}
