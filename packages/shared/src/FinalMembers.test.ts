import { describe, expect, it } from 'vitest';
import { assertFinalMembers } from './FinalMembers.ts';

abstract class Owner {
  public constructor() {
    assertFinalMembers(this, Owner, ['run']);
  }

  public run(): string {
    return this.step();
  }

  protected abstract step(): string;
}

class Good extends Owner {
  protected step(): string {
    return 'ok';
  }
}

class Bad extends Owner {
  public override run(): string {
    return 'bypassed';
  }

  protected step(): string {
    return 'ok';
  }
}

class Indirect extends Bad {}

describe('assertFinalMembers', () => {
  it('constructs a subclass that only implements the hooks', () => {
    expect(new Good().run()).toBe('ok');
  });

  it('refuses a subclass that redeclares an owned member', () => {
    expect(() => new Bad()).toThrow(
      new TypeError('Bad overrides run(), which Owner owns (@final). Extend it through the documented protected hooks instead.'),
    );
  });

  it('refuses a grandchild whose parent redeclared it', () => {
    expect(() => new Indirect()).toThrow(TypeError);
  });
});
