// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D1] The registry fold keeps a `closedStates` declaration honest.
 *
 * The object's own parse refuses a declaration that names a field which is
 * missing, not a single-value `select`, or lacks one of the listed options
 * (`packages/spec/src/data/closed-states.ts#refuseDishonestClosedStates`). The
 * served object is not one document, though: the fold lays a tenant overlay
 * base and other packages' `extend` bodies over the owner's
 * (`registry-object-registration.ts#foldExtendersOntoDefinition`), and the
 * object's refinement is not run again over the result. Two layers could then
 * take from a package's declaration what its own parse protects:
 *
 *  - **An extension** that redeclares, in its `fields`, a field the served
 *    declaration names, as another type, as a multi-value select, or with
 *    options that leave out a listed value. Its redeclaration of THAT field is
 *    refused at the fold: the field the fold had stands, and the fold says so
 *    once in the log. The rest of the extension is applied as before.
 *  - **A tenant overlay** (the base the fold starts from, ADR-0029 D9.2). It
 *    may add closed values of its own, which an overlay body can always carry;
 *    it may not shorten a package's own list. The served declaration is the
 *    package's, with the overlay's added to it, and a field the package's list
 *    names keeps the package's definition where the overlay removed it,
 *    retyped it, made it multi-value or dropped a listed option.
 *
 * Neither changes an object no layer declares `closedStates` on.
 */

import { closedValuesOf, type ClosedValues } from './closed-state-values.js';

type Body = { name?: unknown; fields?: Record<string, unknown>; closedStates?: Record<string, string[]> };

/** Why `field` cannot carry `listed`, or `undefined` when it can. */
export function closedStateFieldBreach(field: unknown, listed: ReadonlySet<string>): string | undefined {
  if (!field || typeof field !== 'object') return 'removes it';
  const def = field as { type?: unknown; multiple?: unknown; options?: unknown };
  if (def.type !== 'select') return `retypes it as \`${String(def.type)}\``;
  if (def.multiple === true) return 'makes it a multi-value select';
  if (!Array.isArray(def.options)) return 'leaves it with no inline options';
  const values = optionValuesOf(def);
  const dropped = [...listed].filter((v) => !values.has(v));
  if (dropped.length > 0) return `drops the listed option${dropped.length > 1 ? 's' : ''} ${dropped.map((v) => `'${v}'`).join(', ')}`;
  return undefined;
}

/**
 * The extension body with every redeclaration of a field the running
 * declaration names removed where it would break that declaration. Answers the
 * body itself when nothing is refused.
 */
export function withoutClosedStateFieldBreaches<T extends Body>(running: Body, extension: T, packageId: string | undefined): T {
  const closed = closedValuesOf(running);
  const fields = extension.fields;
  if (!closed || !fields || typeof fields !== 'object') return extension;
  let kept: Record<string, unknown> | undefined;
  for (const [name, listed] of closed) {
    if (!Object.prototype.hasOwnProperty.call(fields, name)) continue;
    const breach = closedStateFieldBreach(fields[name], listed);
    if (breach === undefined) continue;
    kept ??= { ...fields };
    delete kept[name];
    console.warn(
      `[Registry] An extension of object "${String(running.name ?? extension.name ?? '')}"` +
        `${packageId ? ` from package "${packageId}"` : ''} redeclares field "${name}" in a way that ${breach}, ` +
        'and the object\'s `closedStates` names that field. The redeclaration is refused and the field stands as the ' +
        'fold had it: a closed-state declaration names a stored single-value `select` and its own options. ' +
        'Patch the field\'s display properties instead (`fieldPatches`), or add options without removing a listed one.',
    );
  }
  return kept ? { ...extension, fields: kept } : extension;
}

function optionValuesOf(field: unknown): Set<unknown> {
  const options = field && typeof field === 'object' ? (field as { options?: unknown }).options : undefined;
  return new Set(Array.isArray(options) ? options.map((o) => (o && typeof o === 'object' ? (o as { value?: unknown }).value : o)) : []);
}

/** `a` with every value of `b` added, per field. */
function unionClosed(a: ClosedValues, b: ClosedValues | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [field, values] of a) out[field] = [...values];
  for (const [field, values] of b ?? []) {
    const list = out[field] ?? (out[field] = []);
    for (const v of values) if (!list.includes(v)) list.push(v);
  }
  return out;
}

/**
 * The fold's base where it is a tenant overlay over a package's object: the
 * package's `closedStates` kept whole, the overlay's own values added, and the
 * package's definition kept for each field its list names where the overlay
 * broke it. Answers `base` itself when the owner declares nothing or the base
 * is the owner's own body.
 */
export function withPackagedClosedStates<T extends Body>(owner: Body | undefined, base: T): T {
  if (!owner || owner === base) return base;
  const packaged = closedValuesOf(owner);
  if (!packaged) return base;
  const out: T = { ...base, closedStates: unionClosed(packaged, closedValuesOf(base)) };
  const fields = base.fields && typeof base.fields === 'object' ? { ...base.fields } : {};
  let restored = false;
  for (const [name, listed] of packaged) {
    const breach = closedStateFieldBreach(fields[name], listed);
    if (breach === undefined) continue;
    const ownerField = owner.fields?.[name];
    if (ownerField === undefined) continue;
    fields[name] = ownerField;
    restored = true;
    // The package's field is served, so the overlay's values for it are kept
    // only where that field declares them: a value only the overlay's own
    // version of the field offered would be served in a list naming no option.
    const declared = optionValuesOf(ownerField);
    out.closedStates![name] = out.closedStates![name].filter((v) => listed.has(v) || declared.has(v));
    console.warn(
      `[Registry] Field "${name}" of object "${String(base.name ?? owner.name ?? '')}": the tenant overlay ${breach}, ` +
        'and the package\'s `closedStates` names the field. The package\'s definition of the field stands: an overlay may add ' +
        'closed values of its own, and may not shorten or break the package\'s list.',
    );
  }
  if (restored) out.fields = fields;
  return out;
}
