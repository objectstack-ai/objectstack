// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0146 D10] The registry fold keeps what protects an owner's field.
 *
 * An extension's `fields` entry that names a field the object's owner declares
 * is served in the owner's place, key by key as the extension wrote it. The
 * keys that protect the field's value are the exception: they are the owner's,
 * for every object and whatever the package. This is the complete list, and the
 * table in `content/docs/data-modeling/object-extensions.mdx` repeats it:
 *
 *  - `internal`, `hidden` and `readonly`: true on the owner's field stays true.
 *  - `readonlyWhen`: the owner's condition stands. An extension's own
 *    `readonly: true` is stricter and is served beside it.
 *  - The type, where it is itself the protection
 *    ({@link isCredentialFieldType}: `secret`, `password`).
 *  - `requiredPermissions` and `maskingRule` are ONE gate, so they are kept
 *    together: the capabilities a caller needs are also what lifts the mask,
 *    and a masked value is served to a caller who lacks them. A key the owner
 *    leaves out of that gate is therefore not the extension's to add. The
 *    capabilities an extension asks for beside the owner's are added to them:
 *    every one is needed.
 *
 * An extension may add any of these to a field whose owner declares none, and
 * every other key is served as the extension declares it. A left-out key and a
 * `false` read alike: the field's parse writes `hidden: false` and
 * `readonly: false` onto a declaration that says nothing of them.
 */

import { isCredentialFieldType } from '@objectstack/spec/data';

type Field = Record<string, unknown>;

/** The keys that stay `true` once the owner declares them so. */
const OWNER_FLAGS = ['internal', 'hidden', 'readonly'] as const;

const isField = (value: unknown): value is Field => value !== null && typeof value === 'object' && !Array.isArray(value);

const fieldOf = (fields: unknown, name: string): Field | undefined => {
  if (!isField(fields) || !Object.prototype.hasOwnProperty.call(fields, name)) return undefined;
  const field = fields[name];
  return isField(field) ? field : undefined;
};

/** Equal as declared; an absent key and `null` are the same answer. */
const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const capabilitiesOf = (field: Field): unknown[] => (Array.isArray(field.requiredPermissions) ? field.requiredPermissions : []);

/**
 * `redeclared` with the protections of `owner` kept, and the keys that differ
 * from what the extension wrote. `redeclared` itself when none does.
 */
export function withOwnerFieldProtection(owner: Field, redeclared: Field): { field: Field; kept: string[] } {
  const kept: Field = {};
  for (const key of OWNER_FLAGS) if (owner[key] === true && redeclared[key] !== true) kept[key] = true;
  if (owner.readonlyWhen != null && !sameValue(redeclared.readonlyWhen, owner.readonlyWhen)) kept.readonlyWhen = owner.readonlyWhen;
  if (isCredentialFieldType(owner.type) && redeclared.type !== owner.type) kept.type = owner.type;

  const needed = capabilitiesOf(owner);
  const masked = owner.maskingRule !== undefined && owner.maskingRule !== null;
  if (needed.length > 0 || masked) {
    const asked = capabilitiesOf(redeclared);
    if (needed.length === 0) {
      if (asked.length > 0) kept.requiredPermissions = owner.requiredPermissions;
    } else if (needed.some((capability) => !asked.includes(capability))) {
      kept.requiredPermissions = [...needed, ...asked.filter((capability) => !needed.includes(capability))];
    }
    if (!sameValue(redeclared.maskingRule, owner.maskingRule)) kept.maskingRule = owner.maskingRule;
  }

  const keys = Object.keys(kept);
  if (keys.length === 0) return { field: redeclared, kept: keys };
  const field: Field = { ...redeclared, ...kept };
  // A key kept as the owner's absence is absent, not present with no value.
  for (const key of keys) if (field[key] === undefined) delete field[key];
  return { field, kept: keys };
}

/**
 * The extension body with every entry of its `fields` that declares one of the
 * owner's fields again carrying the owner's protections, and what was kept, by
 * field name. The owner's field is read off `base`, the body the fold starts
 * from (a tenant overlay speaks for the owner's field it carries), else off the
 * owner's own declaration. `ownFields` names the owner's fields; with no owner
 * registered, every field of `base` counts as the owner's. The body itself when
 * nothing is kept.
 */
export function withOwnerFieldProtections<T extends { fields?: unknown }>(
  base: { fields?: unknown },
  declared: { fields?: unknown } | undefined,
  extension: T,
  ownFields: ReadonlySet<string> | undefined,
): { extension: T; kept: ReadonlyMap<string, readonly string[]> } {
  const kept = new Map<string, readonly string[]>();
  const fields = extension.fields;
  if (!isField(fields)) return { extension, kept };
  let next: Field | undefined;
  for (const name of Object.keys(fields)) {
    if (ownFields && !ownFields.has(name)) continue;
    const owner = fieldOf(base.fields, name) ?? fieldOf(declared?.fields, name);
    const redeclared = fieldOf(fields, name);
    if (!owner || !redeclared) continue;
    const protectedField = withOwnerFieldProtection(owner, redeclared);
    if (protectedField.kept.length === 0) continue;
    (next ??= { ...fields })[name] = protectedField.field;
    kept.set(name, protectedField.kept);
  }
  return { extension: next ? { ...extension, fields: next } : extension, kept };
}
