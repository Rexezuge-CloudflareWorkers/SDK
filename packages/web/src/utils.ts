/**
 * Class-name composition.
 *
 * ## Provenance
 *
 * `lib/utils.ts` in **CalDAV-Bridge**, **Durable-DAV**, **Durable-DAV-Router**,
 * **Edge-Git**, **Edge-Sonic** and **Mail-Otter** — six byte-identical copies of
 *
 * ```ts
 * export function cn(...inputs: ClassValue[]) {
 *   return twMerge(clsx(inputs));
 * }
 * ```
 *
 * The kit cannot import `clsx` or `tailwind-merge` (this package declares no
 * dependency on either, and the consumers' own copies stay theirs), so the same
 * contract is implemented here in-dependency-free form:
 *
 * - **clsx semantics** — strings, numbers, arrays and `{ [class]: active }`
 *   dictionaries are flattened, and falsy entries are dropped.
 * - **tailwind-merge semantics, for a documented subset** — when a later class
 *   belongs to the same utility family as an earlier one, the earlier one is
 *   dropped, so `<Button className="px-6">` really does override the base
 *   `px-4` instead of shipping both and letting stylesheet order decide.
 *
 * The merged families are the ones whose value is a length or a count —
 * spacing, sizing, border width, radius, transitions — plus the single-word
 * utilities (position, display, flex direction, justification, alignment, text
 * alignment, font weight). An arbitrary value counts as a length only when it
 * unambiguously is one (`[3px]`, `[length:var(--x)]`, `[calc(...)]`); `var(...)`,
 * `#hex`, `rgb(...)` and anything unknown are colours as far as the kit can tell,
 * and are never merged. Families whose suffix is *not* a value
 * (`text-red-500`, `bg-[var(--color-accent)]`, `border-white`) are left in
 * source order on purpose: telling `text-sm` from `text-red-500` takes
 * tailwind-merge's full class table, and guessing wrong would silently drop a
 * colour. A consumer that needs the complete table registers it once with
 * `configureClassMerge(twMerge)`, and every kit component then uses it. Once registered, the merger replaces the
 * kit's subset entirely (flatten, dedupe, then `twMerge`).
 */

import { SINGLETON_UTILITIES, VALUE_UTILITY_PREFIXES } from './classTables.ts';

/**
Everything `cn` accepts, mirroring clsx's `ClassValue`.
*/
type ClassValue = string | number | boolean | null | undefined | ClassDictionary | readonly ClassValue[];

/**
`{ 'px-4': isActive }` — a class is present when its value is truthy.
*/
interface ClassDictionary {
  [className: string]: boolean | null | undefined;
}

/**
A length/count-like remainder: `-2`, `1.5`, `px`, `full`, `none`. An arbitrary
value `[...]` counts only when `isArbitraryLength` says it unambiguously is one.
*/
const VALUE_SUFFIX = /^-?(?:\d+(?:\.\d*)?|px|full|none|auto|screen|min|max|fit)$/;

/*
 * A number with an optional CSS unit: `3px`, `-1.5rem`, `.5`, `50%`.
 */
const NUMERIC_LENGTH = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:%|[a-z]+)?$/i;

/**
 * Whether the inside of an arbitrary value `[...]` unambiguously is a length or a
 * number. Anything else (`var(--c)`, `#fff`, `rgb(...)`, `color:...`, an unknown
 * word) is NOT one, so `border-[var(--c)]` (a colour) never evicts `border`.
 */
function isArbitraryLength(inner: string): boolean {
  if (inner.startsWith('length:') || inner.startsWith('number:') || NUMERIC_LENGTH.test(inner)) {
    return true;
  }
  return /^(?:calc|min|max|clamp)\(.*\)$/s.test(inner);
}

function isValueSuffix(suffix: string): boolean {
  if (suffix.startsWith('[') && suffix.endsWith(']')) {
    return isArbitraryLength(suffix.slice(1, -1));
  }
  return VALUE_SUFFIX.test(suffix);
}

function isClassList(value: ClassValue): value is readonly ClassValue[] {
  return Array.isArray(value);
}

/**
Pushes the whitespace-separated classes of one string, dropping empties.
*/
function pushClasses(into: string[], value: string): void {
  for (const className of value.split(/\s+/)) {
    if (className !== '') {
      into.push(className);
    }
  }
}

/**
Flattens clsx-style inputs into the classes they contribute, in order.
*/
function flattenClasses(values: readonly ClassValue[], into: string[]): void {
  for (const value of values) {
    if (value === null || value === undefined || value === false || value === '') {
      continue;
    }
    if (typeof value === 'string') {
      pushClasses(into, value);
      continue;
    }
    if (typeof value === 'number') {
      into.push(String(value));
      continue;
    }
    if (isClassList(value)) {
      flattenClasses(value, into);
      continue;
    }
    for (const [className, active] of Object.entries(value)) {
      if (active) {
        // A dictionary key may itself carry several classes.
        pushClasses(into, className);
      }
    }
  }
}

/**
 * Splits `hover:focus:px-2` into its variants and base, ignoring the colons
 * that appear inside an arbitrary value such as `bg-[url(https://…)]`.
 */
function splitVariants(className: string): { variants: string; base: string } {
  let depth = 0;
  let lastSeparator = -1;
  let index = 0;
  while (index < className.length) {
    const character = className[index];
    if (character === '[' || character === '(') {
      depth += 1;
    } else if (character === ']' || character === ')') {
      depth -= 1;
    } else if (character === ':' && depth === 0) {
      lastSeparator = index;
    }
    index += 1;
  }
  if (lastSeparator === -1) {
    return { variants: '', base: className };
  }
  return { variants: className.slice(0, lastSeparator), base: className.slice(lastSeparator + 1) };
}

/**
 * The merge group a class belongs to, or `null` when it must be left alone.
 *
 * Two classes merge only when their group is equal, and the group carries the
 * variant prefix — `sm:px-2` never overrides a bare `px-4`.
 */
function groupKeyFor(className: string): string | null {
  const { variants, base } = splitVariants(className);
  if (Object.hasOwn(SINGLETON_UTILITIES, base)) {
    return `${variants}|${SINGLETON_UTILITIES[base]}`;
  }
  for (const prefix of VALUE_UTILITY_PREFIXES) {
    if (base === prefix) {
      return `${variants}|${prefix}`;
    }
    if (!base.startsWith(`${prefix}-`)) {
      continue;
    }
    // `important` and a trailing `!` are not values; neither is an unknown word,
    // which is how `text-sm`/`border-white` escape the numeric families.
    const suffix = base.slice(prefix.length + 1);
    if (!isValueSuffix(suffix)) {
      return null;
    }
    return `${variants}|${prefix}`;
  }
  return null;
}

/**
Drops an exact duplicate, keeping its last occurrence.
*/
function dedupeClasses(classes: readonly string[]): string[] {
  const lastIndex = new Map<string, number>();
  classes.forEach((className, index) => {
    lastIndex.set(className, index);
  });
  return classes.filter((className, index) => lastIndex.get(className) === index);
}

/**
Drops each class that a later member of its own group has replaced.
*/
function mergeGroups(classes: readonly string[]): string[] {
  const merged: string[] = [];
  const positionByGroup = new Map<string, number>();
  for (const className of classes) {
    const group = groupKeyFor(className);
    if (group !== null) {
      const previous = positionByGroup.get(group);
      if (previous !== undefined) {
        merged[previous] = '';
      }
      positionByGroup.set(group, merged.length);
    }
    merged.push(className);
  }
  return merged.filter((className) => className !== '');
}

/**
 * Joins class names, dropping falsy entries, exact duplicates, and superseded
 * utilities.
 *
 * ```ts
 * cn('px-4', undefined, ['py-2', { 'font-bold': isActive }], 'px-6'); // 'py-2 px-6'
 * ```
 */
/**
 * The app's full class merger (`twMerge`), when it registered one.
 *
 * Module state on purpose: class merging is page-wide, every kit component
 * calls `cn` at render, and threading a merger through every component's props
 * (or a context every test has to provide) would be the wrong shape for a
 * value that never differs between two components on one page.
 */
let classMerger: ((className: string) => string) | null = null;

/**
 * Register the app's full class merger, once, at startup:
 *
 * ```ts
 * import { twMerge } from 'tailwind-merge';
 * configureClassMerge(twMerge);
 * ```
 *
 * The kit's own merge covers lengths and keywords but leaves colours in source
 * order, because telling `text-sm` from `text-red-500` takes tailwind-merge's full
 * table. That was the gap keeping the local `Button`/`Card` copies alive: every
 * copy's `cn` was `twMerge(clsx(...))`, so `<Button variant="ghost"
 * className="text-[var(--color-text-muted)]">` replaced the variant's colour
 * there and shipped both classes with the kit's. With a merger registered, every
 * kit component composes exactly as the copies did. Pass `null` to unregister.
 */
function configureClassMerge(merge: ((className: string) => string) | null): void {
  classMerger = merge;
}

function cn(...inputs: ClassValue[]): string {
  const flattened: string[] = [];
  flattenClasses(inputs, flattened);
  const deduped = dedupeClasses(flattened);
  // A registered merger owns the whole merge: twMerge has the complete table, and
  // running the kit's subset first could only ever drop a class it should keep.
  if (classMerger !== null) {
    return classMerger(deduped.join(' '));
  }
  return mergeGroups(deduped).join(' ');
}

export { cn, configureClassMerge };
export type { ClassDictionary, ClassValue };
