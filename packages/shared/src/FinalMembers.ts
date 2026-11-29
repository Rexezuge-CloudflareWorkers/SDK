/**
 * Runtime enforcement of `@final` entry points, for bases outside `runtime`.
 *
 * TypeScript has no `final` modifier, so a subclass can replace a base's public
 * entry method and silently drop the orchestration it owns (the error envelope,
 * the validation, the run bookkeeping). A base that owns an invariant calls this
 * from its constructor: it walks the prototype chain from the concrete class up
 * to (not including) the owning base and refuses to construct a subclass that
 * redeclares one of the named members.
 *
 * `@rexezuge/runtime` keeps an identical copy (`base/finalMembers.ts`) because
 * runtime is a zero-dependency layer and may not import this package. This copy
 * exists so `http`'s route base can enforce the same rule without depending on
 * `runtime`; the two must stay byte-for-byte equivalent in behaviour.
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
