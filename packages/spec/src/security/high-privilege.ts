// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D5/D9/D7] High-privilege predicates over permission-set shapes.
 *
 * Shared by the runtime audience-anchor gate (`@objectstack/plugin-security`)
 * and the authoring-time security linter (`@objectstack/lint`
 * `validateSecurityPosture`), so "too dangerous for an anchor" has exactly ONE
 * definition — the lint and the gate can never drift apart (ADR-0049: a lint
 * the runtime cannot enforce is not shipped as advisory security).
 *
 * Accepts BOTH the authored spec shape (`objects`, `systemPermissions`) and
 * the `sys_permission_set` ROW shape (`object_permissions` /
 * `system_permissions` JSON-string columns) — callers pass whatever they have.
 */

import { PLATFORM_CAPABILITY_NAMES } from './capabilities';

/** Tolerant JSON access: value may be the parsed object or a JSON string column. */
function coerceRecord(v: unknown): Record<string, unknown> | undefined {
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return undefined; }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/**
 * [#17189, ADR-0066 D1] What the anchor predicates need to know about the
 * stack they are judging a set FOR.
 *
 * The predicates are pure and synchronous — they read one permission-set
 * definition and nothing else — so the one fact they cannot discover for
 * themselves is which capability names this stack DECLARED. The caller holds
 * it: at boot from the stack's own `capabilities:` DECLARATIONS in the
 * registry, at authoring time from the stack's own `capabilities` array.
 *
 * ⚠️ [#18603] Why the boot half names the DECLARATIONS and not the rows: no
 * `sys_capability` row is written for a declared capability — the registry is
 * its one home (ADR-0131 D3) — so a row read would find nothing, and
 * "omission refuses" below would turn that emptiness into a silent refusal of
 * every declared token. A boot caller reads the declarations from the ObjectQL
 * registry first, the metadata service as the fallback, as
 * `readDeclaredCapabilityContext` (`@objectstack/plugin-security`) does.
 *
 * ⛔ Never synthesize this from the set under test. The point of the input is
 * that a set cannot vouch for its own tokens; a "declared" list derived from
 * `systemPermissions` would excuse every token by construction and turn the
 * gate off.
 */
export interface AnchorBindingContext {
  /**
   * Capability names declared by the packages installed in this stack — plain
   * names, or declarations/`sys_capability` rows carrying a `name` (every other
   * field on such a row is ignored, so a caller hands over what it already has
   * and never transcribes). Omit it (or pass an empty list) and the predicates
   * refuse exactly as they did before the input existed.
   */
  declaredCapabilities?: Iterable<string | { name?: unknown; [key: string]: unknown }>;
}

/**
 * The app-declared names that may be excused, with the platform floor applied.
 *
 * Returns `undefined` when nothing is excusable, so the caller keeps the
 * pre-#17189 code path verbatim rather than filtering against an empty set.
 */
function appDeclaredCapabilityNames(
  context: AnchorBindingContext | undefined,
): ReadonlySet<string> | undefined {
  const declared = context?.declaredCapabilities;
  if (!declared) return undefined;
  const names = new Set<string>();
  for (const entry of declared) {
    const name = typeof entry === 'string'
      ? entry
      : (entry && typeof entry === 'object' ? (entry as { name?: unknown }).name : undefined);
    if (typeof name !== 'string' || name.length === 0) continue;
    // THE PLATFORM FLOOR. A platform capability stays high-privilege no matter
    // who declares a capability of that name — otherwise declaring
    // `manage_users` would launder it past the anchor gate, and the widening
    // would be a bypass rather than a distinction.
    if (PLATFORM_CAPABILITY_NAMES.has(name)) continue;
    names.add(name);
  }
  return names.size > 0 ? names : undefined;
}

/**
 * Does a permission-set definition carry bits too dangerous for an audience
 * anchor (`everyone` / `guest`)? Returns a human-readable description of the
 * first offending bit, or `null` when the set is anchor-safe.
 *
 * Offending bits — the ADR-0090 D5 list: a `systemPermissions` entry naming a
 * PLATFORM system permission, View/Modify All Data (VAMA), or
 * delete/purge/transfer on any object, plus bulk `export` (#3544), plus
 * `viewAllFields`, the read-only field half of View All (the field-axis
 * split, ruling of record 6912661484).
 * A plain `'*'` wildcard grant is NOT high-privilege by itself (D5 permits a
 * read — or read/create/edit-own — baseline to cover all objects; the
 * platform's own `viewer_readonly` is exactly that shape, and `member_default`
 * has carried no wildcard since #5491); the wildcard ban is the GUEST
 * tier's stricter rule (D9 "explicit objects only") — see
 * {@link describeAnchorForbiddenBits}. Fixes #2753: the former blanket
 * wildcard rejection made the then-wildcard-carrying default baseline
 * unbindable to `everyone`, forcing it through the separate fallback channel
 * D5 explicitly rejected.
 *
 * [#3544] `allowExport` joins the list because the export axis is an OPT-IN
 * grant: making export deliberate at the permission-set layer accomplishes
 * nothing if a set carrying it can still be bound to `everyone` (or `guest`),
 * which would hand bulk table egress back to every authenticated user — or to
 * anonymous visitors — and quietly restore the "can-list ⇒ can-export" posture
 * the axis exists to end. It sits in the same class as delete/purge/transfer:
 * not a baseline right, and never something an anchor should confer wholesale.
 * (`member_default` deliberately carries no `allowExport`, so the platform's
 * own baseline stays anchor-bindable.)
 *
 * [ADR-0090 D5, note of 2026-12-24] `allowDeleteOwn` is NOT on the list: it
 * deletes a record the person owns and nothing else, whatever the other sets
 * they hold widen, so a set bound to `everyone` may carry it. `allowDelete`
 * stays on the list, because its reach follows the widest write depth of all
 * the person's sets, which a check of one set cannot see. The guest tier
 * refuses the own bit ({@link anchorForbiddenBitOf}).
 *
 * ## [#17189] `systemPermissions` carries TWO unlike kinds of token
 *
 * One list, two things: the platform's own powers (`manage_users` and friends
 * — the curated `PLATFORM_CAPABILITIES`), and a capability an APP declared for
 * itself (ADR-0066 D1 `defineCapability`, entering the `sys_capability`
 * registry at boot with `managed_by: 'package'` + `package_id` provenance).
 * Until `context` existed the predicate saw only a list of NAMES and judged
 * both alike, so an app could not ship the "every employee holds this" set its
 * own navigation gates on: the set's own token made it unbindable to
 * `everyone`, and the app was pushed toward not declaring gates at all.
 *
 * {@link AnchorBindingContext.declaredCapabilities} supplies the missing half —
 * the capability names THIS stack declared. A name on that list is the app's
 * own gate and is not counted as a system permission. The discriminator is
 * **provenance**, not spelling: ⛔ never infer "app token" from the shape of a
 * name (a dotted segment, a prefix). A spelling rule misjudges in silence the
 * first platform permission that is dotted or the first app token that is not,
 * and it is the CALLER — which can read what this stack declared — that holds
 * the fact, never the string.
 *
 * Two properties keep the widening honest, both fail-CLOSED:
 *
 *  - **The platform floor is absolute.** A name in
 *    {@link PLATFORM_CAPABILITY_NAMES} is high-privilege however it is
 *    declared, so an app cannot launder `manage_users` past the anchor gate by
 *    declaring a capability of that name.
 *  - **Omission refuses.** With no `context` — or with a token absent from it —
 *    the verdict is exactly the pre-parameter one: a non-empty
 *    `systemPermissions` offends. A caller that cannot enumerate the stack's
 *    declarations errs toward REFUSING a binding, never toward granting one.
 */
export function describeHighPrivilegeBits(def: any, context?: AnchorBindingContext): string | null {
  const bit = highPrivilegeBitOf(def, context);
  return bit ? describeAnchorBit(bit) : null;
}

/**
 * The first bit that makes a permission set too dangerous for an audience
 * anchor, as a code a client can word in its own language (objectstack#41280).
 *
 * - `system_permissions` — a non-empty `systemPermissions` the context does not
 *   excuse; `tokens` lists the unexcused entries that are names.
 * - `view_modify_all` — `viewAllRecords` or `modifyAllRecords` on `object`.
 * - `view_all_fields` — `viewAllFields` on `object`.
 * - `delete_transfer` — `allowDelete`, `allowTransfer` or `manageRecycleBin`
 *   (the purge grant) on `object`.
 * - `export` — `allowExport` on `object`.
 *
 * The guest tier adds four ({@link anchorForbiddenBitOf}):
 *
 * - `guest_wildcard` — a `'*'` object entry.
 * - `guest_edit` — `allowEdit` on `object`.
 * - `guest_delete_own` — `allowDeleteOwn` on `object`.
 * - `guest_company_scope` — `readScope` or `writeScope` `company` on `object`.
 */
export type AnchorForbiddenBit =
  | { kind: 'system_permissions'; tokens: string[] }
  | { kind: 'view_modify_all' | 'view_all_fields' | 'delete_transfer' | 'export'; object: string }
  | { kind: 'guest_wildcard' }
  | { kind: 'guest_edit' | 'guest_delete_own' | 'guest_company_scope'; object: string };

/**
 * {@link describeHighPrivilegeBits}'s verdict as a code: the same bit, judged
 * in the same order, by the same rule — the sentence is derived from this, so
 * the two never disagree.
 */
export function highPrivilegeBitOf(def: any, context?: AnchorBindingContext): AnchorForbiddenBit | null {
  if (!def || typeof def !== 'object') return null;
  const sysRaw = def.systemPermissions ?? def.system_permissions;
  const sys = typeof sysRaw === 'string'
    ? (() => { try { return JSON.parse(sysRaw); } catch { return undefined; } })()
    : sysRaw;
  if (Array.isArray(sys) && sys.length > 0) {
    const declared = appDeclaredCapabilityNames(context);
    // A non-string entry is never excused: only a name can be matched against a
    // declaration, so anything else stays on the offending side.
    const unexcused = declared
      ? sys.filter((token: unknown) => typeof token !== 'string' || !declared.has(token))
      : sys;
    if (unexcused.length > 0) {
      return { kind: 'system_permissions', tokens: unexcused.filter((t: unknown): t is string => typeof t === 'string') };
    }
  }
  const objects = coerceRecord(def.objects ?? def.object_permissions);
  if (objects) {
    for (const [objName, rawPerm] of Object.entries(objects)) {
      const p: any = rawPerm ?? {};
      if (p.viewAllRecords || p.modifyAllRecords) return { kind: 'view_modify_all', object: objName };
      // [Field-axis split, ruling of record 6912661484] The read-every-field
      // bit is the field half of View All: bound to an anchor it hands every
      // holder each field of the object another set hides, so it is judged
      // with the super-user bits ("every reader of the superuser bits learns
      // the new one, or it becomes an over-grant").
      if (p.viewAllFields) return { kind: 'view_all_fields', object: objName };
      // The D5 delete/purge/transfer class. `manageRecycleBin` is the purge grant
      // (ADR-0148 D5) and is read; the retired key `allowPurge` is not read,
      // because it grants nothing.
      if (p.allowDelete || p.allowTransfer || p.manageRecycleBin) return { kind: 'delete_transfer', object: objName };
      if (p.allowExport) return { kind: 'export', object: objName };
    }
  }
  return null;
}

/** The English sentence the predicates have always returned for a bit. */
export function describeAnchorBit(bit: AnchorForbiddenBit): string {
  switch (bit.kind) {
    case 'system_permissions': return 'system permissions';
    case 'view_modify_all': return `View/Modify All Data on '${bit.object}'`;
    case 'view_all_fields': return `View All Fields on '${bit.object}'`;
    case 'delete_transfer': return `delete/purge/transfer on '${bit.object}'`;
    case 'export': return `bulk export on '${bit.object}'`;
    case 'guest_wildcard': return "a '*' wildcard grant (guest bindings admit explicit objects only)";
    case 'guest_edit': return `edit on '${bit.object}' (guest bindings are read-only; create is the only case-by-case write)`;
    case 'guest_delete_own': return `delete of one's own records on '${bit.object}' (guest bindings are read-only; create is the only case-by-case write)`;
    case 'guest_company_scope': return `the record scope 'company' on '${bit.object}' (a guest belongs to no company)`;
  }
}

/**
 * [ADR-0090 D9] Anchor-tier predicate. `everyone` uses the high-privilege
 * predicate as-is; `guest` faces the STRICTEST tier — additionally no `'*'`
 * wildcard (explicit objects only), no edit bit and no own-record delete bit
 * on any object (guest bindings are read-only by default; create is the single
 * case-by-case exception, e.g. public form intake). Nor may it declare the
 * record scope `company` (ADR-0117 D6): a guest belongs to no company, so the
 * scope would promise records it can never reach.
 *
 * Returns a description of the first offending bit, or `null` when the set
 * may be bound to the given anchor.
 */
export function describeAnchorForbiddenBits(
  def: any,
  anchor: 'everyone' | 'guest',
  context?: AnchorBindingContext,
): string | null {
  const bit = anchorForbiddenBitOf(def, anchor, context);
  return bit ? describeAnchorBit(bit) : null;
}

/** {@link describeAnchorForbiddenBits}'s verdict as a code (see {@link AnchorForbiddenBit}). */
export function anchorForbiddenBitOf(
  def: any,
  anchor: 'everyone' | 'guest',
  context?: AnchorBindingContext,
): AnchorForbiddenBit | null {
  // [#17189] The D5 app-capability excusal is the `everyone` tier's alone. D9
  // gives `guest` the STRICTEST tier, and an app token handed to `guest` is
  // handed to anonymous visitors — a different act from handing it to the
  // authenticated members D5 speaks for, and one this ruling did not decide.
  // So the guest tier asks the question with NO context and keeps refusing any
  // non-empty `systemPermissions`.
  const high = highPrivilegeBitOf(def, anchor === 'guest' ? undefined : context);
  if (high) return high;
  if (anchor !== 'guest') return null;
  const objects = coerceRecord(def?.objects ?? def?.object_permissions);
  if (objects) {
    for (const [objName, rawPerm] of Object.entries(objects)) {
      const p: any = rawPerm ?? {};
      if (objName === '*') return { kind: 'guest_wildcard' };
      if (p.allowEdit) return { kind: 'guest_edit', object: objName };
      if (p.allowDeleteOwn) return { kind: 'guest_delete_own', object: objName };
      if (p.readScope === 'company' || p.writeScope === 'company') return { kind: 'guest_company_scope', object: objName };
    }
  }
  return null;
}
