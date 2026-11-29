import { describe, expect, it } from 'vitest';
import type { D1PreparedStatement, D1Queryable } from '@rexezuge/d1';
import { SubrequestCounter } from '@rexezuge/shared';
import { FRESH_MIGRATIONS, IDENTITY_MIGRATION_SQL, UPGRADE_MIGRATIONS } from './applyMigrations.ts';
import { IDENTITY_MIGRATIONS } from './migrations.ts';
import { UserDAO } from './UserDAO.ts';
import { UserEmailDAO } from './UserEmailDAO.ts';
import { UserIdentityService } from './UserIdentityService.ts';

/**
A binding that answers every read with "no row".
*/
function emptyDb(): D1Queryable {
  const statement: D1PreparedStatement = {
    bind: () => statement,
    first: async () => null,
    all: async () => ({ results: [] }),
    run: async () => ({ success: true, meta: { changes: 0 } }),
  };
  return { prepare: () => statement };
}

describe('identity metering', () => {
  it('charges UserDAO statements to an injected meter, and stays unmetered without one', async () => {
    const meter = new SubrequestCounter(10);
    await new UserDAO(emptyDb(), meter).getById('u1');
    await new UserEmailDAO(emptyDb(), meter).get('a@example.com');
    expect(meter.spent).toBe(2);
    await expect(new UserDAO(emptyDb()).getById('u1')).resolves.toBeNull();
  });

  it('hands the meter to the default DAOs UserIdentityService builds', async () => {
    const meter = new SubrequestCounter(10);
    const service = new UserIdentityService({ DB: emptyDb() }, { meter });
    expect(await service.resolveAccountById('u1')).toBeNull();
    expect(meter.spent).toBeGreaterThan(0);
  });

  it('lets an injected factory win over the metered default', async () => {
    const meter = new SubrequestCounter(10);
    const own = new UserDAO(emptyDb());
    const service = new UserIdentityService({ DB: emptyDb() }, { meter, userDAO: () => Promise.resolve(own) });
    await service.resolveAccountById('u1');
    expect(meter.spent).toBe(0);
  });
});

describe('identity migrations exports', () => {
  it('keeps the deprecated map in step with the canonical ordered list', () => {
    expect(IDENTITY_MIGRATIONS.map((migration) => migration.sql)).toEqual([
      IDENTITY_MIGRATION_SQL['users.sql'],
      IDENTITY_MIGRATION_SQL['upgrade-user-identity.sql'],
    ]);
    expect(FRESH_MIGRATIONS).toEqual(['users.sql']);
    expect(UPGRADE_MIGRATIONS).toEqual(['users.sql', 'upgrade-user-identity.sql']);
  });
});
