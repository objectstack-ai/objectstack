// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#5492] Provenance for the platform's OWN row-level WRITE ownership floor.
 *
 * `member_default` — the additive `everyone` baseline every authenticated
 * member resolves — ships two wildcard write policies keyed on the column the
 * engine stamps on every record:
 *
 * ```
 *   owner_only_writes   object '*'  operation 'update'  created_by == current_user.id
 *   owner_only_deletes  object '*'  operation 'delete'  created_by == current_user.id
 * ```
 *
 * `external_default` carries the same two policies, bound to `org_external`
 * (ruling of record 6355206139): the same identity key, so every relief below
 * that lifts a member's floor lifts an external's as well.
 *
 * They are the platform's answer to #1985 (a by-id write builds no `ast`, so a
 * row predicate would never be applied), and they are a **second implementation
 * of "ownership"** — the one that knows nothing about the wideners the platform
 * also declares. `ISharingService` is the other, and the only one that reads
 * write DEPTH, `sys_record_share.access_level` and the `modifyAllRecords`
 * bypass. While both ran as an unconditional AND, the widener-blind copy always
 * won: every `member_default` + `org_member` principal — which is *every*
 * member, a manager included — was pinned to `created_by == me` no matter what
 * their profile or their shares declared (#5492's measurement: 403 on every
 * cross-owner UPDATE and DELETE, and on every `edit`-level share).
 *
 * The composition that fixes it needs to name these two policies WITHOUT
 * naming them by string: the pre-image gate lets the declared write authority
 * REPLACE this floor (see `SecurityPlugin.computeLayeredRlsFilter`'s
 * `dropPlatformOwnershipFloor`), and it may only replace the floor the
 * PLATFORM shipped — an app-authored policy is a declared security property
 * and must always reach the compiler (ADR-0049; the same reasoning
 * {@link ./platform-tenant-policies.ts} records for ADR-0105 finding F1, where
 * a substring match on a public grammar token silently swallowed authored
 * policies).
 *
 * So provenance, not pattern-matching, exactly as ADR-0105 D3 does it: the
 * identity key is `(object, name, using)`, built from the shipped declaration
 * itself. An app policy can only collide by being byte-identical to a shipped
 * one on the same object, in which case treating it as the floor is the same
 * decision the platform already made for its own copy.
 *
 * Deliberately NOT an authorable "this is a floor" flag on the RLS schema:
 * provenance is a fact about who shipped a policy, and letting metadata claim
 * it would hand authors a switch that turns their own policy off.
 */

import { declaredSharingModel } from '@objectstack/spec/data';
import type { RowLevelSecurityPolicy } from '@objectstack/spec/security';

import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { rlsOperationForVerb } from './lifecycle-verb-rls-operation.js';

/**
 * The predicate that makes a shipped policy an OWNERSHIP floor. Used ONLY to
 * select which shipped policies enter the provenance set — never as a matcher
 * against authored input (that is ADR-0105 finding F1's mistake).
 */
export const OWNERSHIP_FLOOR_PREDICATE = 'created_by == current_user.id';

/**
 * RLS operations that are WRITE classes. The floor is a write-side construct:
 * a shipped `select` policy carrying the same predicate would be read scoping
 * and must never be dropped by a write-gate composition.
 */
const WRITE_RLS_OPERATIONS: ReadonlySet<string> = new Set(['update', 'delete', 'all']);

/** `\u0000` cannot appear in an object/policy name or a `using` expression. */
function provenanceKey(policy: Pick<RowLevelSecurityPolicy, 'object' | 'name' | 'using'>): string {
  return `${policy.object ?? ''}\u0000${policy.name ?? ''}\u0000${policy.using ?? ''}`;
}

/**
 * Identity keys of every write-side ownership-floor policy the platform itself
 * ships. Built once from the compiled declaration — the same constant
 * `bootstrapPlatformAdmin` seeds `sys_permission_set` rows from, so a policy
 * read back from the database matches its shipped original.
 */
const PLATFORM_OWNERSHIP_FLOOR_KEYS: ReadonlySet<string> = (() => {
  const keys = new Set<string>();
  for (const ps of defaultPermissionSets) {
    for (const policy of ps.rowLevelSecurity ?? []) {
      if (typeof policy.using !== 'string') continue;
      if (policy.using.trim() !== OWNERSHIP_FLOOR_PREDICATE) continue;
      if (!WRITE_RLS_OPERATIONS.has(String(policy.operation ?? ''))) continue;
      keys.add(provenanceKey(policy));
    }
  }
  return keys;
})();

/**
 * [#21729] The policy objects {@link withOwnershipFloorAlternates} materialized
 * — an alternate match contributed BESIDE the floor carries the floor's
 * provenance. Identity, not a key: a contributed alternate has no shipped
 * declaration to key on, and an authored policy must never be able to claim
 * this provenance by spelling (ADR-0105 F1, the reasoning in the header).
 */
const FLOOR_ALTERNATE_INSTANCES = new WeakSet<object>();

/**
 * True iff this policy is one the PLATFORM ships as its row-level write
 * ownership floor — the only policies the pre-image gate may let a declared
 * write authority replace — or an alternate match a plugin contributed to that
 * floor (see {@link withOwnershipFloorAlternates}).
 *
 * The alternate shares the floor's provenance because it exists ONLY to relieve
 * the floor: every composition that takes the floor out (a declared write
 * authority's `allow`, a `public_read_write` OWD, a covering master gate) must
 * take its relief out with it, or the relief would be left standing as a write
 * policy of its own — and a lone `using` in a write class is exactly what
 * switches the derive-from-select floor off. Read as the floor, the alternate
 * is also never mistaken for an APP-AUTHORED widener by
 * `checkAuthoredRowWrite`.
 */
export function isPlatformOwnershipFloorPolicy(
  policy: Pick<RowLevelSecurityPolicy, 'object' | 'name' | 'using'>,
): boolean {
  return FLOOR_ALTERNATE_INSTANCES.has(policy) || PLATFORM_OWNERSHIP_FLOOR_KEYS.has(provenanceKey(policy));
}

/**
 * The floor limbs an alternate match may relieve: one of the two write classes
 * the floor ships (`owner_only_writes` is `update`, `owner_only_deletes` is
 * `delete`).
 */
export type OwnershipFloorLimb = 'update' | 'delete';

/**
 * [#21729] One alternate match to the platform's ownership floor, as a plugin
 * contributes it — see `ownership-floor-alternates.ts` for the seam and the
 * rules a contribution is held to.
 *
 * It carries no `positions`: the domain is the FLOOR's, copied from the floor
 * policy it is materialized beside. That is what keeps every principal the
 * floor does not bind byte-identical — the alternate can only ever land in a
 * write class the floor's own `using` already occupies, so it ORs a second
 * match into that class and can never be the reason the class stops being
 * empty (the trigger of the derive-from-select rule in
 * `computeLayeredRlsFilter`).
 */
export interface OwnershipFloorAlternate {
  /** Policy name (snake_case), as `explain` and the denial logs will show it. */
  readonly name: string;
  /** The ONE object the floor is relieved on — never `'*'`. */
  readonly object: string;
  /** The ONE limb relieved. */
  readonly operation: OwnershipFloorLimb;
  /** The rows of `object` the floor stops answering for on that limb. */
  readonly using: string;
}

/**
 * [#21729] A permission set's policies, with each contributed alternate placed
 * beside every ENABLED floor policy of the same limb, in the floor's domain.
 *
 * Where no floor policy of that limb is present in the set (it was switched
 * off, the set is not the one that ships the floor, or a deployment edited it
 * out), nothing is added: no floor, nothing to relieve. Returns the input array
 * itself when there is nothing to add, so a deployment with no contribution
 * composes exactly as it did before this seam existed.
 */
export function withOwnershipFloorAlternates(
  policies: RowLevelSecurityPolicy[],
  alternates: readonly OwnershipFloorAlternate[],
): RowLevelSecurityPolicy[] {
  if (alternates.length === 0) return policies;
  const out: RowLevelSecurityPolicy[] = [];
  let added = false;
  for (const policy of policies) {
    out.push(policy);
    // A floor switched off is not evaluated, so there is nothing to relieve.
    if ((policy as { enabled?: boolean }).enabled === false) continue;
    // The SHIPPED floor only — never a materialized alternate (no chaining),
    // never an authored policy that happens to spell the same predicate.
    if (FLOOR_ALTERNATE_INSTANCES.has(policy) || !PLATFORM_OWNERSHIP_FLOOR_KEYS.has(provenanceKey(policy))) continue;
    for (const alternate of alternates) {
      if (alternate.operation !== policy.operation) continue;
      const materialized: RowLevelSecurityPolicy = {
        name: alternate.name,
        object: alternate.object,
        operation: alternate.operation,
        using: alternate.using,
        ...(Array.isArray(policy.positions) ? { positions: [...policy.positions] } : {}),
      };
      FLOOR_ALTERNATE_INSTANCES.add(materialized);
      out.push(materialized);
      added = true;
    }
  }
  return added ? out : policies;
}

/** Test/diagnostic accessor — the number of shipped floor policies recognized. */
export function platformOwnershipFloorPolicyCount(): number {
  return PLATFORM_OWNERSHIP_FLOOR_KEYS.size;
}

/**
 * [#8023] The ONE Org-Wide Default that DECLARES row-level writes open, and the
 * reason the floor above must not apply to an object carrying it.
 *
 * The floor is the platform's answer for objects whose OWD says nothing about
 * writes. `public_read_write` is not such an object: the author has declared
 * "everyone can see and edit" (`spec/security/sharing.zod.ts`), the access
 * matrix grants `edit: true`, and the runtime was nevertheless refusing every
 * write by a non-creator — the OWD contract stated and unenforced, which is the
 * one thing a declaration must never be.
 *
 * ## Why this is read here and not deferred to `ISharingService`
 *
 * The composition already asks the sharing service for a tri-state write
 * verdict, and on this object it answers `abstain` — correctly: record sharing
 * genuinely does not enforce on a public object. But `abstain` is ONE answer
 * covering three different facts (public OWD / no owner field / bypass-listed
 * internal), and only the first says anything about writes being open. #5492's
 * E2 experiment measured what collapsing all three into "permitted" costs: an
 * ordinary member's cross-creator UPDATE on an `owner_id`-less object turned
 * 403 into 200. So the abstain's meaning is left exactly as it is, and the OWD
 * — which is a DECLARATION about this object rather than a verdict about this
 * row — is read directly, on the security side, where the floor is composed.
 *
 * ## The DECLARED model, never the effective one
 *
 * `plugin-sharing`'s `effectiveSharingModel` folds `public_read_write`,
 * `controlled_by_parent` and an unset model on a system object into one
 * `'public'` bucket. That bucket is right for "does record sharing enforce
 * here"; it is wrong for this question, and reading it here would open writes
 * on two classes that never declared them:
 *
 *  - `controlled_by_parent` derives its access from the MASTER record, which
 *    has its own OWD and its own gate (`assertControlledByParentWrite`) — the
 *    detail declares nothing about who may write it. ⚠️ **That reasoning is
 *    about THIS constant and stops here** (commit 6feac910b). It says a detail is not
 *    org-wide-open, and it is still right about that. It was ALSO read as
 *    saying the master gate governs a detail's by-id writes — and when this
 *    bullet was written that was not true of the runtime: the floor answered
 *    FIRST, before `assertControlledByParentWrite` ran, and no declared widener
 *    could drop it, so the detail was creator-only — a row-level write rule the
 *    detail had not declared either. The remedy was NOT to fold
 *    `controlled_by_parent` into the constant below; it is
 *    {@link masterGovernsRowWrites}, which hands the detail to the gate this
 *    bullet already names, and which is what makes the sentence true;
 *  - an UNSET model on a `sys_*` / `isSystem` object is a legacy default, not
 *    an author's statement. Opening writes there would hand every member
 *    cross-creator writes on the platform's own identity tables — the shape of
 *    the objectui#2348 incident that made an unset model fail closed in the
 *    first place.
 *
 * So the test is EXPLICIT equality with the one canonical spelling. An
 * unresolvable schema yields `false` and the floor stays (fail closed).
 *
 * [ADR-0168 D3.1] A value that lets a record's own company change it opens no
 * row by declaration, since which row depends on the record's company. The floor stays, and
 * record sharing's `allow` for a row of the caller's company replaces it for
 * that row, as an `edit` share's does (`plugin-sharing`'s
 * `own-company-default.ts`).
 */
export const OWD_OPENING_ROW_WRITES = 'public_read_write';

/**
 * True iff this object's author DECLARED the org-wide-open write baseline.
 * Reads both the flat and the nested spot, exactly as every other OWD reader
 * in the platform does.
 */
export function owdDeclaresOpenRowWrites(schema: unknown): boolean {
  return declaredSharingModel(schema) === OWD_OPENING_ROW_WRITES;
}

/**
 * The write class {@link owdDeclaresOpenRowWrites} opens — `update` and nothing
 * else, so `owner_only_deletes` survives on a `public_read_write` object. Who
 * deletes there is not this file's answer: on such an object with an owner
 * column the record's owner, someone above the owner by depth and a Modify All
 * holder delete, because record sharing answers that delete by ownership and
 * its `allow` replaces the surviving floor (ruling of record 7288570890); the
 * floor still decides it on such an object with no owner column. A write made on
 * another user's behalf is answered there as that user's own delete is (#46791).
 *
 * This is the OWD vocabulary's own boundary, not a conservative guess:
 * `public_read_write` is defined as "everyone can see and edit", and the legacy
 * `full` alias that ALSO covered transfer/delete was refused a mechanical
 * conversion precisely because it is "wider than `public_read_write`"
 * (`spec/conversions/registry.ts`, ADR-0090 D4). An object that wants deletes
 * wider than ownership declares them with an app-authored policy, which
 * reaches the compiler untouched (a share widens rows, never the delete verb,
 * ADR-0111 D3).
 */
export function owdOpenWritesCoversOperation(operation: string): boolean {
  return operation === 'update';
}

/**
 * [commit 6feac910b] The OWD whose row-level write authority is ANOTHER OBJECT's gate.
 *
 * Maintainer ruling 2026-08-15 (delegated adjudication), on the card that
 * measured a `controlled_by_parent` detail refusing a cross-creator by-id
 * UPDATE before `assertControlledByParentWrite` ever ran — Modify All Data
 * included: **the master gate is the sole row-write authority for a
 * `controlled_by_parent` detail.**
 *
 * ADR-0055 defines the posture as "access is derived from the master". The
 * platform floor is the platform's answer for objects whose OWD says nothing
 * about writes; a detail's OWD does not say nothing, it says *ask the master*.
 * Running the floor as well made two gates answer one write, and the stricter
 * of the two — `created_by == current_user.id` — was derived from nothing the
 * author wrote and could not be widened by ownership depth, by an `edit`-level
 * `sys_record_share`, or by `modifyAllRecords` (`SharingService.checkEdit`
 * abstains on the `public`-mapped model before it ever reaches the bypass
 * branch, so the floor's only escape hatch was closed by construction).
 *
 * ## This predicate is HALF a licence, never a whole one
 *
 * It answers "does this object delegate its row-level write authority?" — a
 * DECLARATION about the object, which is why it is read here, next to
 * {@link owdDeclaresOpenRowWrites}, on the same reasoning that keeps
 * `plugin-sharing`'s effective `'public'` bucket out of this file.
 *
 * It does NOT answer "is the delegate actually running on this write?", and the
 * ruling gates the floor removal on exactly that:
 *
 *   > a test proving `assertControlledByParentWrite` actually runs on every
 *   > by-id write path where the floor is being removed — the floor comes off
 *   > only where the master gate demonstrably covers the same operation;
 *   > otherwise the change is a bare widening.
 *
 * So the caller must vouch for coverage separately
 * (`RlsFilterOptions.masterGateCoversThisWrite`), and the floor comes off only
 * where BOTH hold. The paths that make the distinction load-bearing rather than
 * ceremonial: a write the engine does not route to the gate's by-id or
 * predicate leg has nothing replacing the floor, so the floor stays — on an
 * object this predicate answers `true` for; and on a delegated write the
 * caller vouches for the half of the person acted for, as it does on that
 * person's direct write, and not for the half of the principal acting. An addressed predicate write
 * used to be among them; the gate judges every master it reaches, and since
 * ruling record 7073030861 (ADR-0055 §3 as amended 2026-11-22) the caller
 * vouches for it there too, for the rows the gate judged.
 *
 * An unresolvable schema yields `false` and the floor stays (fail closed).
 */
export const OWD_DELEGATING_ROW_WRITES = 'controlled_by_parent';

/**
 * True iff this object's author DECLARED that its access — writes included —
 * derives from a master record. Reads both the flat and the nested spot,
 * exactly as every other OWD reader in the platform does.
 */
export function masterGovernsRowWrites(schema: unknown): boolean {
  const s = schema as { sharingModel?: unknown; security?: { sharingModel?: unknown } } | null;
  const model = s?.sharingModel ?? s?.security?.sharingModel;
  return model === OWD_DELEGATING_ROW_WRITES;
}

/**
 * The write classes the master gate covers, and therefore the only ones
 * {@link masterGovernsRowWrites} may drop the floor for — `update` and
 * `delete`, which is every write class the floor ships
 * (`owner_only_writes` / `owner_only_deletes`).
 *
 * Wider than {@link owdOpenWritesCoversOperation} on purpose, and for a
 * different KIND of reason: that one is bounded by what `public_read_write`
 * means ("see and edit"), while this one is bounded by what the replacement
 * gate demonstrably does. `assertControlledByParentWrite` asks for `update` on
 * the MASTER whatever the detail's own verb is — deleting a child is not
 * deleting the master — so a detail DELETE is covered by the same master
 * check an UPDATE is, and both may hand their floor over to it.
 *
 * `insert` is absent because it has no floor to drop: the ownership floor is a
 * pre-image construct and an insert has no pre-image (which is why creating a
 * child under an editable master already worked).
 */
export function masterGateCoversOperation(operation: string): boolean {
  // [#30237] A lifecycle verb asks as its write class (`rlsOperationForVerb`).
  const rlsOperation = rlsOperationForVerb(operation);
  return rlsOperation === 'update' || rlsOperation === 'delete';
}
