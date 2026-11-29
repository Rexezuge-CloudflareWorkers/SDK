/**
 * Runtime enforcement of `@final` entry points.
 *
 * TypeScript has no `final` modifier, so a subclass can replace a base's
 * public entry method and silently drop the orchestration it owns — the
 * expiry guard, the error envelope, the run bookkeeping. The bases that own
 * an invariant call this from their constructor: it walks the prototype chain
 * from the concrete class up to (not including) the owning base and refuses
 * to construct a subclass that redeclares one of the named members.
 *
 * A construction-time `TypeError` rather than a lint rule, because the
 * failure must be loud in every repo regardless of its lint configuration, and
 * a Durable Object or queue consumer that cannot be constructed fails its
 * first request in every environment — including the test suite.
 *
 * @param instance The object under construction (`this`).
 * @param owner The base class that owns the members.
 * @param members The member names no subclass may redeclare.
 */
function assertFinalMembers(instance: object, owner: abstract new (...args: never[]) => unknown, members: readonly string[]): void {
  let prototype: object | null = Object.getPrototypeOf(instance) as object | null;
  while (prototype !== null && prototype !== owner.prototype) {
    for (const member of members) {
      if (Object.prototype.hasOwnProperty.call(prototype, member)) {
        const subclass = (prototype as { constructor: { name: string } }).constructor.name;
        throw new TypeError(
          `${subclass} overrides ${member}(), which ${owner.name} owns (@final). Extend it through the documented protected hooks instead.`,
        );
      }
    }
    prototype = Object.getPrototypeOf(prototype) as object | null;
  }
}

export { assertFinalMembers };
