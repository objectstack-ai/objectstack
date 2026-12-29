// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/spec/contracts/sharing-service
 *
 * Cross-package contract for record-level sharing enforcement.
 *
 * Two concerns live behind this interface:
 *
 *   1. **Filter contribution** — `buildReadFilter()` returns a
 *      `FilterCondition` (or `null` for "no restriction") that the
 *      engine middleware AND-s into every read query. Callers must
 *      treat `null` as "object is public, do not filter".
 *
 *   2. **Per-record gating** — two SEPARATE gates, one per write verb.
 *      `canEdit()` answers the access question for `update`: ownership
 *      (widened by write DEPTH), a write-level (`edit`) share, or the
 *      `modifyAllRecords` super-user bypass. `canDelete()` answers it
 *      for `delete` and is deliberately NARROWER (ADR-0111 D3) — a
 *      share widens which ROWS a principal reaches, never which VERBS
 *      they may use, so an `edit` share does NOT confer delete:
 *      ownership or the bypass only.
 *
 *      [#6428] Each gate has TWO forms, and the difference matters to
 *      anyone COMPOSING this answer with another authority's.
 *      `checkEdit()` / `checkDelete()` are the primary form and answer a
 *      tri-state {@link SharingWriteVerdict} — `allow` (a positive basis
 *      to permit), `abstain` (this service does not enforce on this row
 *      at all), `deny` (refused). `canEdit()` / `canDelete()` are the
 *      two-state PROJECTION every pre-existing caller already reads:
 *      `true` for anything that is not a `deny`, so their truth table is
 *      byte-for-byte what it has always been. Read the tri-state whenever
 *      an `abstain` must NOT be mistaken for permission — see
 *      {@link SharingWriteVerdict} for the measured fail-open that
 *      collapsing the two into one `true` produced (#5492 E2).
 *
 *      [#35934] The tri-state primaries have an optional SET form,
 *      `checkEditMany()` / `checkDeleteMany()`: the same verdict for each of
 *      a list of record ids, answered with reads that grow per chunk rather
 *      than per row. A caller feature-detects it and asks per record where it
 *      is absent; the answers are the same either way.
 *
 *   3. **Enforcement runs on the FULL envelope.** Every method on both
 *      interfaces below adjudicates access, so each takes a complete
 *      {@link ExecutionContext} — the whole `resolveAuthzContext` result,
 *      threaded through unchanged — rather than a per-site subset (commit aa4b90d9a,
 *      applying the full-envelope ruling of d7e0b4212). The six-field shape those parameters used
 *      to name (`SharingExecutionContext`, exported from here until #7218
 *      retired it) omitted `accessible_org_ids` (under the `group` tenancy
 *      posture this IS the Layer 0 wall, ADR-0105 D2), `org_user_ids`,
 *      `posture` (ADR-0095 D2) and `tabPermissions` — so an implementation
 *      could not READ what it had been handed without casting out of its own
 *      contract (the measured specimen: `const posture = (context as
 *      any).posture` in `plugin-approvals`' privileged-override gate).
 *
 *      ⛔ **tsc cannot police this, and no pin should pretend otherwise.**
 *      Structural subtyping makes a six-field context assignable to
 *      {@link ExecutionContext} — every field exists there with a compatible
 *      type and nothing in the wider type is required — so re-narrowing a
 *      parameter still COMPILES, and an `@ts-expect-error` asserting the
 *      reverse would be unsatisfied and fail the build. What holds the line is
 *      the declared parameter type here (any narrowing becomes visible AT THE
 *      CALL SITE) plus the type-identity pins in
 *      `sharing-service.test.ts` and the `exec-context-annotation.pin.ts`
 *      files in `plugin-sharing` / `plugin-approvals`.
 *
 * ## The read scope's share arm is an engine-internal leaf (ADR-0155)
 *
 * The default implementation carries the read scope's share arm as a
 * `SharedRecordIds` leaf (`../data/shared-record-ids.ts`): a branded value the
 * driver compiles as a subquery over `sys_record_share` inside the same
 * statement, so every grant counts, at any count. The predicate-update scope
 * the default implementation composes carries the leaf's write form the same
 * way (ADR-0155 ③ ruled A). Before plugin-sharing's switch (ADR-0155 plan
 * step 6) the arm was a list, `{ id: { $in: [granted ids] } }`, read from
 * `sys_record_share` before the query ran and capped at 5,000 grants per read:
 * past the cap a member silently lost access. Share grants count only where
 * the leaf can be evaluated. On an object bound to another datasource than
 * `sys_record_share`, or stored by a driver whose `supports.fixedReadLeaves`
 * does not list the leaf, the default implementation writes no share arm and
 * reads no grant row, and its grant and sharing-rule doors refuse a new grant
 * there as inert, `SHARING_NOT_ENABLED` / 422 (ADR-0155 ② ruled R2, ADR-0111
 * D7); owner, queue and approval access are unchanged. Three things hold for
 * anyone who reads this contract:
 *
 *   - **The answer is handed to the engine in process.** ⛔ Never serialise it
 *     and never match it with a generic in-process matcher. A copy that crossed
 *     JSON, a structured clone or a serializing wire arrives unbranded and is
 *     refused `INVALID_FILTER` / 400, ⛔ never read as an empty list; a generic
 *     matcher reads the leaf as an ordinary comparand, which ADR-0155 D5 forbids
 *     every evaluator. An evaluator that cannot run the leaf refuses it loudly.
 *   - **It is composed for `context`'s user.** The leaf names its recipient,
 *     captured from `context`, and the engine's seam admits it only on an
 *     operation that runs under that user's context, under a context acting on
 *     that user's behalf (ADR-0090 D10), or under a system context; any other
 *     is a composition fault, refused `INTERNAL_ERROR` / 500 (ADR-0155 D4). ⛔
 *     Never hand the answer to a read made for another principal.
 *   - **The share arm makes no engine read of `sys_record_share`**, so nothing
 *     a host registers on the engine for that table's reads runs on it, and
 *     the host is told so here (ADR-0155 D4, Q2's host row as ruled):
 *       · A narrowing of reads of `sys_record_share` registered for that table
 *         BY NAME — an object-scoped middleware, or a `beforeFind` /
 *         `afterFind` hook, an opt-in of that table into plugin-audit's
 *         record-view auditing included — is never read around. It gets the
 *         answer ADR-0155 ② ruled for that class: R1 at boot, so the host does
 *         not start until the registration is removed, with the seam's refusal
 *         (`INTERNAL_ERROR` / 500) behind it for a registration made after
 *         boot. No registration is exempt, one whose handler skips system reads
 *         included: the engine reads a registration by the object it names, not
 *         by what its handler does.
 *       · A narrowing that names NO object — a middleware or a find hook
 *         registered for no object, or for `'*'` — is not run on the share arm.
 *         On a host where such a registration changes a system read of
 *         `sys_record_share`, the share arm's rows can differ from what the
 *         engine read returned before the switch, and nothing refuses, reports
 *         or logs it: this paragraph is the telling (ADR-0155 D4's boundary).
 *
 * Manual share CRUD is exposed via `grant()`, `revoke()`, and
 * `listShares()`. The REST layer wires these to
 * `/data/:object/:id/shares`.
 *
 * The default implementation lives in `@objectstack/plugin-sharing`.
 */

// Type-only: `HierarchyScopeContext.posture` names the ADR-0105 D1 vocabulary
// rather than restating it, so the contract and the wall it defers to cannot
// drift apart (#6139). Erased at compile time, so this module stays the pure
// type-declaration surface it has always been — no runtime coupling added.
import type { ObjectAccessScope } from '../security/permission.zod.js';
import type { TenancyPosture } from '../security/tenancy-posture';
// Type-only: the full `resolveAuthzContext` envelope. Every enforcement method
// on {@link ISharingService} and {@link ISharingRuleService} declares its
// context parameter as this type (commit aa4b90d9a, applying the full-envelope ruling default —
// no per-site subset contracts). See item 3 of the module doc above for the
// boundary that draws and why.
import type { ExecutionContext } from '../kernel/execution-context.zod.js';
import type { SharingRuleExpandAs } from '../security/sharing.zod.js';

/**
 * Recipient categories a `sys_record_share` ROW may carry — mirrors the
 * `recipient_type` select on `SysRecordShare`
 * (`@objectstack/plugin-sharing`), which is the storage-side gate on what a
 * row can actually contain. Only `user` is written today:
 * {@link ISharingService.grant} refuses every other value rather than
 * persisting it inert (ADR-0078), and the rule evaluator materialises grants
 * as expanded `user` rows. `group` and `position` are read by no gate:
 * persisted-for-forward-compatibility vocabulary, kept in lockstep with the
 * select.
 *
 * Two members name a business unit, and the word is the width (ADR-0170 D1):
 * `business_unit` is that unit alone, `unit_and_subordinates` the unit and
 * every unit below it. `recipient_id` is the unit's id in both. Such a row is a
 * sharing rule's to write, never `grant()`'s. One a rule wrote (`source` is
 * `rule`) is read by the read scope, the update scope and the edit check, each
 * matching it to the units the caller has in the organization the row carries;
 * one with any other `source` admits nobody.
 *
 * `guest` is NOT a member: it was removed (ADR-0138 D8). A record share to the
 * anonymous principal was declared and never honoured — the grant refused it,
 * and no gate reads such a row — because guest access flows through the guest
 * position and share links only (ADR-0090 D11). A record a guest must reach is
 * exposed through a public form or a share link. {@link ISharingService.grant}
 * refuses a `'guest'` that still arrives at runtime with that prescription, and
 * the select refuses it on a row write. The sharing-RULE vocabulary retired the
 * same recipient earlier (the ADR-0087 entry `sharing-rule-recipient-reconcile`).
 *
 * NOT the sharing-RULE recipient vocabulary — that is
 * {@link SharingRuleRecipientType} here, whose authorable subset is
 * `ShareRecipientType` in `spec/security` (a different concept that shares
 * no declaration with this one).
 */
export type RecordShareRecipientType =
  | 'user'
  | 'group'
  | 'position'
  | 'unit_and_subordinates'
  | 'business_unit';

/**
 * Access level on a single record — the authorable subset, mirroring
 * `SharingLevel` in spec/security.
 *
 * `full` ("Full Access (Transfer, Share, Delete)") was REMOVED: no code path
 * ever granted transfer / re-share / delete because of it, so it was
 * byte-equivalent to `edit` while telling admins otherwise (ADR-0078; #3865).
 * Stored `'full'` rows are normalised to `'edit'` by the sharing plugin
 * (grant-time + a boot backfill) and remain honoured by the read/write gates
 * meanwhile, so widening this type back is never needed for compatibility.
 */
export type ShareAccessLevel = 'read' | 'edit';

/** Why a share row exists (used by the rule evaluator to reconcile). */
export type ShareSource = 'manual' | 'rule' | 'team' | 'inherited';

/** Single row from `sys_record_share` projected for cross-package callers. */
export interface RecordShare {
  id: string;
  object_name: string;
  record_id: string;
  recipient_type: RecordShareRecipientType;
  recipient_id: string;
  access_level: ShareAccessLevel;
  source: ShareSource;
  source_id?: string;
  /**
   * The name of the sharing rule that wrote the row, on the rows of
   * {@link ISharingService.listShares} whose `source` is `rule`. It is read with
   * the list, never stored. It is the row's `source_id` where no stored rule has
   * that id: a declared rule's rows carry its name there, and a row whose stored
   * rule is gone keeps that rule's id until a start removes the row. Absent on
   * every other row, and when the rules could not be read.
   */
  rule_name?: string;
  granted_by?: string;
  reason?: string;
  created_at?: string;
  updated_at?: string;
}

/** Input for `ISharingService.grant`. */
export interface GrantShareInput {
  object: string;
  recordId: string;
  recipientType?: RecordShareRecipientType;
  recipientId: string;
  accessLevel?: ShareAccessLevel;
  source?: ShareSource;
  sourceId?: string;
  reason?: string;
}

/**
 * [#6428] The verdict a per-record WRITE gate returns. THREE states, because
 * two cannot say what this service actually knows:
 *
 * - **`allow`** — a POSITIVE basis to permit the write exists: ownership
 *   (widened by write DEPTH), an `edit`-level `sys_record_share` row (update
 *   only — ADR-0111 D3), the `modifyAllRecords` super-user bypass, or a system
 *   context.
 * - **`abstain`** — this service has NO OPINION about this row, because record
 *   sharing does not enforce on it at all: a `public` sharing model, an object
 *   with no owner field, a bypass-listed platform internal, an object this
 *   engine has no schema for. **Not a permission.** Whatever other authority
 *   guards the row still decides, and a caller that has no other authority to
 *   consult may treat it as "nothing here stops you" — which is exactly what
 *   {@link ISharingService.canEdit}'s `true` has always meant.
 * - **`deny`** — this service REFUSES: the object IS sharing-enforced and the
 *   principal has no ownership, no write-level share and no bypass — or the
 *   answer could not be resolved at all.
 *
 * **Why the third state exists (measured, not theoretical).** Collapsing
 * `allow` and `abstain` into one `true` is safe for a caller that only ADDS a
 * gate (the sharing middleware reads `true` as "I do not stop you") and unsafe
 * for a caller that lets this verdict OVERRIDE another authority's floor.
 * #5492's experiment E2 delegated a pre-image write gate to `canEdit()` and an
 * ordinary member's cross-creator UPDATE became `ok: true` on objects with **no
 * `owner_id` column** — where `main` answers 403 — because the platform's
 * `created_by` ownership floor is the only row-level write gate such objects
 * have, and an abstaining `true` overrode it.
 *
 * **A resolution failure is `deny`, never `abstain`.** The two are opposite
 * instructions to a composing caller: `abstain` hands the decision on, `deny`
 * ends it. Reading a failed lookup as "no opinion" is precisely the confusion
 * that produced that fail-open, so an implementation that cannot answer must
 * refuse rather than step aside.
 */
export type SharingWriteVerdict = 'allow' | 'abstain' | 'deny';

/**
 * Public contract.
 *
 * Implementations should treat `context.isSystem === true` as a
 * complete bypass (no filter, every write gate answers `allow` / `true`) so
 * that platform-internal writers (audit, migrations, the sharing plugin
 * itself) cannot deadlock on their own enforcement.
 *
 * ## The context every method takes (commit aa4b90d9a, full-envelope ruling)
 *
 * `context` is the complete {@link ExecutionContext} — the caller's whole
 * `resolveAuthzContext` envelope, passed through unchanged. Callers MUST NOT
 * rebuild a subset of it, and implementations may read ALL of it:
 * `accessible_org_ids` (the `group`-posture Layer 0 wall, ADR-0105 D2),
 * `org_user_ids`, `systemPermissions`, `posture` (ADR-0095 D2) and
 * `tabPermissions` included. Which of those a deployment makes load-bearing
 * depends on its tenancy posture, which the caller cannot know.
 *
 * ## Write DEPTH is an input the CALLER supplies — absent means `own` (#7144)
 *
 * The write gates below widen ownership "by write DEPTH" (ADR-0057 D1: `own` /
 * `own_and_reports` / `unit` / `unit_and_below` / `company` / `org`). That depth is NOT a
 * field of {@link ExecutionContext}, and this service never derives it: the
 * CRUD middleware resolves it for the object of the operation IN FLIGHT and
 * stamps it on the operation context as an operation-private (`__`-prefixed)
 * key, which the default implementation's owner-match reads. A caller that is
 * not that middleware hands over no depth, and the owner-match then runs at its
 * NARROWEST — owner-only, i.e. `own`.
 *
 * **The PARENT-record gates no longer ask this service (#24646).** The
 * `sys_comment` moderation gate (`@objectstack/plugin-audit`) and the
 * `sys_attachment` parent gate (`@objectstack/service-storage`) ask about the
 * PARENT record's object while the operation in flight is on the CHILD, so no
 * depth stamped for the child could serve them. They used to ask
 * {@link checkEdit} with no depth, at `own`, and then the ADR-0055 master
 * check: a caller whose write depth on the parent object is `unit` /
 * `unit_and_below` / `org` could edit that parent directly through the CRUD
 * path, and was REFUSED when editing or deleting a comment or attachment on
 * it. The maintainer ruling of 2026-08-10 (#7144, split from #7141 / PR #7143)
 * kept them there; for the parent gates it is superseded by the ruling on
 * #24646 (letter B). "May edit the parent" is the security service's
 * record-grained by-id `update` judgement of the parent alone
 * (`ISecurityService.explain`, admitting only `allowed === true` and
 * `record.visible === true`), which resolves the caller's depth on the parent
 * object as the CRUD path does. Stated as behaviour: a caller who can update
 * the parent record by id can also attach files to it and moderate its
 * comments; a caller who cannot, still cannot. Only a gate whose kernel serves
 * no `explain` still asks this service, through {@link checkEdit} at `own` —
 * the narrow direction.
 *
 * **Why the gates never resolve the parent's depth themselves** — recorded
 * here so the next reader does not reach for it. The only depth tool a package
 * outside `plugin-security` has, `ISecurityService.resolveWriteScope`, fails
 * OPEN on one input: `getEffectiveScope` returns `'org'` when NO permission set
 * mentions the object at all (`plugin-security/src/permission-evaluator.ts` —
 * `if (!matched) return 'org'`), which is byte-identical to what a genuine
 * `modifyAllRecords` holder gets. That is why the method's own doc block calls
 * `'org'` authoritative ONLY when paired with an explicit
 * `ISecurityService.hasWriteBypass` check. Handed to a write gate as the depth
 * it becomes fully authoritative on its own, and the owner-match short-exits
 * `true` for EVERY owned row of an unmatched object — a real widening, not a
 * theoretical one. The by-id update judgement does not meet it: it asks the
 * object-level grant first, so an object no permission set mentions is refused
 * before any depth is consulted.
 */
export interface ISharingService {
  /**
   * Return a filter condition that restricts a `find` to rows the
   * principal in `context` can see for `object`. Return `null` when no
   * restriction applies (public object, system context, no userId).
   *
   * [ADR-0155] The answer's share arm is a `SharedRecordIds` leaf composed
   * for `context`'s user, not a list, and there is none on an object where
   * share grants do not count (R2). Hand the answer to an engine read in
   * process, under `context`, a context acting on that user's behalf, or a
   * system context; ⛔ never serialise it and never match it with a generic
   * matcher. "The read scope's share arm is an engine-internal leaf" above
   * says why, and what a host that registers a narrowing of reads of
   * `sys_record_share` is told.
   */
  buildReadFilter(
    object: string,
    context: ExecutionContext,
  ): Promise<unknown | null>;

  /**
   * [#6428] The UPDATE gate, in its primary tri-state form: may the principal
   * in `context` UPDATE the record `(object, recordId)`, and does this service
   * have an opinion at all?
   *
   * - `allow` — ownership (widened by write DEPTH), a write-level
   *   ({@link ShareAccessLevel} `edit`) share, [#4647] the `modifyAllRecords`
   *   super-user bypass, or a system context.
   * - `abstain` — record sharing does not enforce on this row: a `public`
   *   object, an object with **no owner field**, a bypass-listed platform
   *   internal, or an object with no resolvable schema. The answer belongs to
   *   whatever else guards the row (see {@link SharingWriteVerdict}).
   * - `deny` — a sharing-enforced object where the principal has none of the
   *   above, a principal-less context, or an unresolvable answer.
   *
   * The bypass is the same `ISecurityService.hasWriteBypass` predicate
   * {@link canDelete} and {@link canManageShares} consult, so the three write
   * gates cannot drift from each other or from what `security/explain`
   * reports. It is asked LAST — after ownership and shares — so an ordinary
   * write costs no extra resolution, and it **fails CLOSED** (ADR-0111 D2):
   * no security service, a throwing probe, or a principal-less /
   * on-behalf-of context leaves the answer at owner-plus-share only.
   *
   * **Fail-closed, restated because the tri-state is where it gets confused:**
   * a lookup that throws is a `deny`, never an `abstain`.
   */
  checkEdit(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<SharingWriteVerdict>;

  /**
   * Return `true` when the principal in `context` may UPDATE the record
   * `(object, recordId)`. Ownership (widened by write DEPTH), a write-level
   * ({@link ShareAccessLevel} `edit`) share, OR — [#4647] — the
   * `modifyAllRecords` super-user bypass. Always true for system context,
   * `public` objects, and objects with no owner field.
   *
   * [#7144] The write DEPTH in that first sentence is an INPUT this service is
   * handed, never one it resolves — so a caller outside the CRUD middleware
   * matches ownership at `own`. The `sys_comment` and `sys_attachment`
   * PARENT-record gates no longer ask this service where the security service
   * judges a by-id update (#24646); "Write DEPTH is an input the CALLER
   * supplies" on this interface records what they ask instead, and the
   * fail-open that keeps them from resolving a depth themselves.
   *
   * [#6428] The two-state PROJECTION of {@link checkEdit}: `true` for every
   * verdict that is not `deny`, i.e. `allow` and `abstain` alike. That
   * collapse is the historical semantics, kept byte-for-byte so existing
   * callers do not drift — it is correct for a caller that only ADDS this gate
   * to whatever else already guards the row (the sharing middleware, the
   * ADR-0055 master check), and WRONG for a caller that would let this answer
   * override another authority's floor. The latter must read {@link checkEdit}.
   */
  canEdit(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<boolean>;

  /**
   * [#6428 / ADR-0111 D3] The DELETE gate, in its primary tri-state form.
   *
   * The verb boundary is inherited, not restated: a share widens *which rows*
   * a principal reaches, never *which verbs* they may use, so an `edit` share
   * that makes {@link checkEdit} answer `allow` leaves this one at `deny`
   * (Salesforce Read/Write cannot delete; Dataverse `Delete` is a distinct
   * privilege; Odoo splits `write`/`unlink`). `allow` is ownership (widened by
   * write DEPTH), the `modifyAllRecords` super-user bypass, or system context
   * ONLY; `abstain` covers the rows {@link checkEdit} abstains on except one
   * class: on an object that declares `public_read_write` and carries an owner
   * column, edit is open (`checkEdit` abstains) while delete follows the
   * record's owner, so this gate answers `allow` / `deny` there (ruling of
   * record 7288570890). Everywhere else the two gates agree about which
   * objects sharing enforces on and disagree only about the verb.
   */
  checkDelete(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<SharingWriteVerdict>;

  /**
   * [ADR-0111 D3] Return `true` when the principal in `context` may DELETE the
   * record `(object, recordId)`.
   *
   * The verb boundary: a share widens *which rows* a principal reaches, never
   * *which verbs* they may use — so delete is **ownership (widened by write
   * DEPTH) or the `modifyAllRecords` super-user bypass ONLY**, and an `edit`
   * share does NOT confer it (Salesforce Read/Write cannot delete; Dataverse
   * `Delete` is a distinct privilege; Odoo splits `write`/`unlink`). Always
   * true for system context, `public` objects, and objects with no owner
   * field, as {@link canEdit} is, with one exception: on an object that
   * declares `public_read_write` and carries an owner column, delete follows
   * the record's owner (ruling of record 7288570890), so a caller who neither
   * owns the record nor reaches its owner by write depth (a manager above the
   * owner does) and holds no Modify All is refused here while {@link canEdit}
   * admits it. A per-record delete grant, if ever added,
   * is a capability mask AND-ed with object CRUD — not a share level.
   *
   * [#6428] The two-state PROJECTION of {@link checkDelete}, on the same rule
   * as {@link canEdit}: `true` for everything that is not a `deny`.
   */
  canDelete(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<boolean>;

  /**
   * [#35934] The SET form of {@link checkEdit}: the UPDATE verdict for every
   * record of `object` that `recordIds` names, in one call. `answer[i]` is the
   * verdict for `recordIds[i]`, the answer is exactly as long as `recordIds`,
   * and each verdict is the one {@link checkEdit} answers for that id under the
   * same `context`: ownership (widened by write DEPTH), a write-level
   * ({@link ShareAccessLevel} `edit`) share, a record sitting in a queue the
   * caller belongs to, or the `modifyAllRecords` super-user bypass for `allow`;
   * the same `abstain` and `deny` rules, the same order. Only the cost differs:
   * a list of N records is answered with a number of store reads that grows
   * with N divided by the implementation's chunk, never with N itself, so a
   * predicate update over many rows asks once rather than once per row.
   *
   * Optional. A caller feature-detects it (`typeof … === 'function'`) and
   * asks {@link checkEdit} once per record where it is absent, with the same
   * answers. The implementation owns the chunking. **Fail-closed per chunk**,
   * as {@link checkEdit} is per record: a chunk whose lookup throws answers
   * `deny` for each of its records, never `abstain`.
   */
  checkEditMany?(
    object: string,
    recordIds: readonly string[],
    context: ExecutionContext,
  ): Promise<SharingWriteVerdict[]>;

  /**
   * [#35934] The SET form of {@link checkDelete}, on the terms of
   * {@link checkEditMany}: `answer[i]` is the DELETE verdict
   * {@link checkDelete} answers for `recordIds[i]`. The verb boundary comes
   * with it (ADR-0111 D3): `allow` is ownership (widened by write DEPTH), the
   * `modifyAllRecords` super-user bypass or system context ONLY, so an `edit`
   * share that makes {@link checkEditMany} answer `allow` leaves this one at
   * `deny`. Optional and feature-detected; fail-closed per chunk.
   */
  checkDeleteMany?(
    object: string,
    recordIds: readonly string[],
    context: ExecutionContext,
  ): Promise<SharingWriteVerdict[]>;

  /**
   * [ADR-0111 D1] May the principal in `context` MANAGE shares (grant / revoke
   * / list) on `(object, recordId)`? True for system context, the record's
   * owner, holders of the super-user write bypass (`modifyAllRecords`, probed
   * via the late-bound security service), and — the ADR-0111 D1 DEPTH
   * extension — a hierarchy manager whose effective WRITE scope (`unit` /
   * `unit_and_below` / `own_and_reports`, from
   * `ISecurityService.resolveWriteScope`) covers the record's owner through the
   * hierarchy resolver. **Fails closed**: no security service →
   * owner-only; no hierarchy resolver → owner + Modify-All; unknown record /
   * principal-less context → `false`.
   *
   * This is the single gate every manual share-management operation consults —
   * enforcement lives in the SERVICE, so every caller (REST or otherwise) is
   * covered. It is NOT mint authority for share links: ADR-0111 D8 rule 1
   * admits only its owner and Modify-All branches beside visibility, never the
   * hierarchy branch (see `IShareLinkService.createLink`).
   */
  canManageShares(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<boolean>;

  /**
   * Create or upsert a manual share row.
   *
   * [ADR-0111 D1/D7] For non-system callers: requires {@link canManageShares}
   * (`PERMISSION_DENIED`), an existing record VISIBLE to the caller
   * (`NOT_FOUND` — missing and invisible are indistinguishable), a `user`
   * recipient (`VALIDATION_FAILED` — other recipient types are not enforced by
   * any gate and are refused rather than persisted inert, ADR-0078), and an
   * object in an enforcing sharing posture (`SHARING_NOT_ENABLED` — a share on
   * a bypass / owner-less / `controlled_by_parent` object enforces nothing,
   * nor does one on an object where share grants do not count, ADR-0155 R2; on
   * a public object it is admitted only for a recipient who is an `external`
   * member of the record's organization, since that population's owner-only
   * floor consults it). A share granted by a non-system caller is always a
   * MANUAL share: a `source` other than `'manual'`, or any `sourceId`, is
   * refused (`VALIDATION_FAILED`), never rewritten. {@link GrantShareInput}
   * declares both because the platform's own sharing-rule, team and system
   * paths write them under a system context (D7). Upserts match on
   * `(object, record, recipient, source)` so a manual grant never clobbers a
   * rule-materialised row (D7).
   */
  grant(input: GrantShareInput, context: ExecutionContext): Promise<RecordShare>;

  /**
   * Remove a share row by id.
   *
   * [ADR-0111 D4] For non-system callers: the row must exist and — when
   * `scope` is provided (REST passes the URL's object/record) — belong to that
   * record (`NOT_FOUND` otherwise), the caller must hold
   * {@link canManageShares} on the record (`PERMISSION_DENIED` — revoke is
   * symmetric with grant, no granter exception), and only `source: 'manual'`
   * rows are revocable (`CONFLICT` — rule-derived grants are reconciled back
   * by the evaluator; deactivate the rule instead). System context keeps the
   * historical delete-by-id no-op-when-missing behaviour (the rule evaluator's
   * reconciliation path).
   */
  revoke(
    shareId: string,
    context: ExecutionContext,
    scope?: { object: string; recordId: string },
  ): Promise<void>;

  /**
   * List all share rows attached to `(object, recordId)`. A share with a
   * business unit is one row for each rule that gives it, for the unit and its
   * width: the people in it are not listed. A row a sharing rule wrote carries the rule's `rule_name`.
   *
   * [ADR-0111 D5] For non-system callers this is MANAGEMENT-gated: an
   * invisible/missing record throws `NOT_FOUND`, a visible record without
   * {@link canManageShares} throws `PERMISSION_DENIED`. "What is shared with
   * me / by me" is served by the self-scoped `sys_record_share` read surface,
   * not by this method.
   */
  listShares(
    object: string,
    recordId: string,
    context: ExecutionContext,
  ): Promise<RecordShare[]>;
}

// ─────────────────────────────────────────────────────────────────────
// SharingRuleService — declarative criteria-based sharing
// (Salesforce-style "any record matching X is shared with team Y").
// ─────────────────────────────────────────────────────────────────────

/**
 * Kinds of principals a stored rule row can target —
 * `sys_sharing_rule.recipient_type`.
 *
 * The authoring enum `ShareRecipientType` (`spec/security`, `sharing.zod.ts`)
 * is this union, member for member, since `queue` was re-admitted with its
 * implementation (ADR-0142 D7): `plugin-sharing`'s declared-rule bootstrap maps
 * `sharedWith.type` onto this column member-for-member (an unmapped value is
 * skipped with a warning, never widened), and `sharing-service.test.ts` beside
 * this file pins the two lists equal.
 *
 * - `user`                  — a specific user id (no expansion)
 * - `team`                  — a flat collaboration team (`sys_team` + `sys_team_member`)
 * - `business_unit`         — exactly one business unit's members (`sys_business_unit_member`)
 * - `position`              — every holder of a position (flat; ADR-0090 D3)
 * - `unit_and_subordinates` — a business unit plus every descendant unit
 *                             (`parent_business_unit_id` walk; ADR-0057 D5)
 * - `field`                 — RECORD-RELATIVE (#14103, maintainer ruling
 *                             2026-09-02): `recipient_id` names a user-typed
 *                             field on the shared object, and the recipients
 *                             are the user or users that column holds on EACH
 *                             matched record (`multiple: true` honoured; an
 *                             empty column shares with nobody). Expansion is
 *                             per record, not per rule, and re-materialises on
 *                             the record's own write. Executor: #15072. With
 *                             {@link SharingRuleRow.recipient_expand_as} the
 *                             field names a business unit (ADR-0172).
 * - `queue`                 — every member of an ownership queue, named by
 *                             its machine name (a declared queue or the
 *                             organization's `sys_queue` row; ADR-0142 D7),
 *                             expanded through the ownership-queue service and
 *                             re-materialised when its membership moves
 */
export type SharingRuleRecipientType = 'user' | 'team' | 'business_unit' | 'position' | 'unit_and_subordinates' | 'queue' | 'field';

/**
 * A sharing rule as the service serves it: a stored `sys_sharing_rule` row
 * (`criteria` lifted out of the JSON column), or a DECLARED rule's
 * projection. Every member but one maps to a `sys_sharing_rule` column;
 * {@link SharingRuleRow.deploymentWide} has no column there — it marks a
 * declared rule's deployment-wide projection and is absent on every stored
 * row.
 */
export interface SharingRuleRow {
  id: string;
  organization_id?: string | null;
  /**
   * [ADR-0131 D2/D8] `true` on a DECLARED rule's projection that sweeps the
   * whole deployment — the one projection a declared rule is served as under
   * the `single` posture. Such a projection carries no `organization_id`:
   * deployment-wide is this typed marker, never a NULL organization. Absent on
   * every stored `sys_sharing_rule` row, and on a declared rule's
   * per-organization projections under a walled posture.
   */
  deploymentWide?: true;
  name: string;
  label: string;
  description?: string | null;
  object_name: string;
  /**
   * Engine-compatible FilterCondition. `undefined`/`null` matches every
   * row of `object_name` (use with care — typically scoped via teams).
   */
  criteria?: unknown;
  recipient_type: SharingRuleRecipientType;
  recipient_id: string;
  /**
   * [ADR-0172 D1] With `recipient_type: 'field'`, the field `recipient_id` names holds a
   * BUSINESS UNIT and not a user, and this says how far below it the rule reaches: one of
   * {@link SharingRuleExpandAs}. A stored word outside that list is answered as it is
   * stored, and such a rule shares with nobody. Absent on every other rule.
   */
  recipient_expand_as?: string | null;
  /**
   * [ADR-0117 D6] `true` on a `position` rule that shares each record only with
   * the holders whose post covers the record's company. Absent or `false`: with
   * every holder.
   */
  within_record_company?: boolean | null;
  access_level: ShareAccessLevel;
  active: boolean;
  /**
   * [#2909 P0] Record provenance — unified A4 tri-state
   * (`platform` / `package` / `admin`). Package/platform rows are boot-seeded
   * and become seed-not-clobber once `customized` is set; admin rows are
   * tenant-authored and never touched by the seeder.
   */
  managed_by?: 'platform' | 'package' | 'admin' | null;
  /**
   * [#2909 T1] Stamped when an admin edits a package/platform-seeded rule;
   * the boot seeder then stops overwriting the row (an admin's
   * `active: false` survives redeploys instead of being resurrected).
   */
  customized?: boolean | null;
  created_at?: string;
  updated_at?: string;
}

/** Input to {@link ISharingRuleService.defineRule}. */
export interface DefineSharingRuleInput {
  name: string;
  label: string;
  description?: string;
  object: string;
  criteria?: unknown;
  recipientType: SharingRuleRecipientType;
  recipientId: string;
  /**
   * [ADR-0172 D1] Only with `recipientType: 'field'`: `recipientId` names a business-unit
   * field, and each matched record is shared with the unit it holds. Left out, the field
   * names users, and a stored rule of the same name loses the width it had.
   */
  expandAs?: SharingRuleExpandAs;
  /**
   * [ADR-0117 D6] Share each record only with the holders of the position whose
   * post covers the record's company. Only with `recipientType: 'position'`;
   * refused with any other. Omitted: a new rule shares with every holder, and an
   * existing position rule keeps what it says.
   */
  withinRecordCompany?: boolean;
  accessLevel?: ShareAccessLevel;
  active?: boolean;
  /**
   * [#2909 P0] Provenance to stamp on the row. Passing `package` or
   * `platform` puts defineRule in SEED mode: existing rows that an admin
   * authored (managed_by `admin`) or customized are left untouched;
   * pristine seeded rows keep receiving declared updates. Omitted /
   * `admin` = programmatic/tenant authoring (existing clobber semantics).
   */
  managedBy?: 'platform' | 'package' | 'admin';
}

/**
 * Result of a rule evaluation pass.
 *
 * The six counts are what every implementation reports. `grantsRefused` is
 * the one OPTIONAL key, and its absence is a statement about the
 * implementation, not about the pass — read its doc before branching on it.
 */
export interface SharingRuleEvaluationResult {
  ruleId: string;
  matchedRecords: number;
  expandedUsers: number;
  grantsCreated: number;
  grantsUpdated: number;
  grantsRevoked: number;
  /**
   * [#14969] Grants the engine REFUSED during the pass — each one an
   * `ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED` on an organization-less insert
   * into a tenant-scoped `sys_record_share`. The pass continues past a refused
   * grant (the remaining grants and the stale-row revocations still run), so
   * `grantsRefused > 0` is NOT "the pass failed": it is the pass reporting
   * what it could not grant on.
   *
   * Optional by design, and the optionality carries meaning. A required key
   * would break every other `ISharingRuleService` implementer, in-tree and
   * out, while an implementation that refuses grants may still narrow it to
   * required on its own subtype (a legal covariant narrowing —
   * `@objectstack/plugin-sharing` does exactly that). The key is ABSENT — not
   * `0` — from any implementation that does not count refusals. A consumer
   * branching on it must read "unset" as "this implementation does not report
   * refusals", never as "no grant was refused"; only a present `0` says the
   * latter.
   *
   * The wire already carried it: `POST /api/v1/sharing/rules/:idOrName/evaluate`
   * answers the service's return value unfiltered, so this key lifts the
   * declared client type (`shares.rules.evaluate`) up to what the route sends.
   */
  grantsRefused?: number;
}

/**
 * Declarative sharing rules. The evaluator materialises grants into
 * `sys_record_share` with `source='rule'` and `source_id=rule.id` so
 * stale grants from a rule update can be reconciled without touching
 * manual or team-derived shares.
 *
 * Rule management is capability-gated and rule EVALUATION writes grants that
 * decide other principals' visibility, so every method here takes the full
 * {@link ExecutionContext} on the same terms as {@link ISharingService}
 * (commit aa4b90d9a).
 */
export interface ISharingRuleService {
  defineRule(input: DefineSharingRuleInput, context: ExecutionContext): Promise<SharingRuleRow>;
  listRules(filter: { object?: string; activeOnly?: boolean }, context: ExecutionContext): Promise<SharingRuleRow[]>;
  getRule(idOrName: string, context: ExecutionContext): Promise<SharingRuleRow | null>;
  deleteRule(idOrName: string, context: ExecutionContext): Promise<void>;

  /**
   * Re-evaluate a rule across every record of its object_name and
   * reconcile the resulting `sys_record_share` rows. Admin-initiated;
   * use after rule edits or for backfill.
   */
  evaluateRule(idOrName: string, context: ExecutionContext): Promise<SharingRuleEvaluationResult>;

  /**
   * Incremental evaluation triggered by the lifecycle hook — re-checks
   * every active rule for `object` against this single record and
   * upserts/reconciles only that record's share rows.
   */
  evaluateAllForRecord(object: string, recordId: string, context: ExecutionContext): Promise<SharingRuleEvaluationResult[]>;

  /**
   * [ADR-0131 D6 regime C] The rule the application DECLARES under `name` (a
   * stack's `sharingRules`), or `null` when it declares no rule the service
   * serves under that name. It answers for the declaration itself: in every
   * organization, and whether or not the activation ledger
   * (`sys_metadata_activation`, `metadata_type: 'sharing_rule'`) has it
   * switched off. A rule an organization authored is a `sys_sharing_rule` row
   * and is never answered here.
   *
   * The catalog activation door (`POST /security/_activation/sharing_rule/:name`)
   * reads it to confirm that the name it is asked to switch is a declaration,
   * and records `packageId` on the ledger row it writes.
   *
   * **Optional, deliberately.** An implementation that serves no declared
   * rules need not carry it. A caller MUST probe for presence and refuse
   * fail-closed when it is absent: the activation door answers
   * `503 SERVICE_UNAVAILABLE` rather than write a ledger row for a name
   * nothing can confirm is declared.
   *
   * @param name - The declared rule's machine name
   * @returns the declaration's `name`, plus `packageId` when a package ships
   *   it; `null` when nothing servable is declared under `name`
   */
  declaredRuleNamed?(name: string): Promise<{ name: string; packageId?: string } | null>;
}

// ─────────────────────────────────────────────────────────────────────
// Team graph helpers (lives behind ISharingRuleService implementations
// but is exported so the approval engine can expand `team:` / `role:`
// approver references without depending on the plugin directly).
// ─────────────────────────────────────────────────────────────────────

/**
 * Flat collaboration team graph (better-auth's `sys_team` semantics).
 *
 * Teams in this model are *not* hierarchical — they are ad-hoc groupings.
 * For the enterprise org-chart hierarchy, see {@link IBusinessUnitGraphService}.
 */
export interface ITeamGraphService {
  /** Return all user ids that are members of `teamId`. */
  expandUsers(teamId: string): Promise<string[]>;
  /** Return all user ids that hold a role of `roleName` in `organizationId`. */
  expandRoleUsers(roleName: string, organizationId?: string): Promise<string[]>;
  /**
   * Return the manager id for a user: refuses (throws) on a failed read;
   * `null` when none.
   */
  managerOf(userId: string, organizationId?: string): Promise<string | null>;
}

/**
 * Hierarchical department graph (`sys_business_unit` org skeleton).
 *
 * Walks `parent_business_unit_id` to expand a department into the union of
 * its members and all descendant members. Drives:
 *   - `recipient_type='unit_and_subordinates'` sharing rules (this subtree
 *     walk); `business_unit` expands only the one named unit's members
 *   - `bu:` approver prefix in the approval engine
 *   - report rollups, manager chains, and similar org-aware logic
 */
export interface IBusinessUnitGraphService {
  /** Return all descendant business unit ids (BFS, includes the seed). */
  descendants(businessUnitId: string): Promise<string[]>;
  /** Return all user ids in `businessUnitId` or any descendant business unit. */
  expandUsers(businessUnitId: string): Promise<string[]>;
  /**
   * Return the department head (manager_user_id): refuses (throws) on a failed
   * read; `null` when none.
   */
  headOf(businessUnitId: string): Promise<string | null>;
  /** Return the manager id for a user — proxy to {@link ITeamGraphService.managerOf}. */
  managerOf(userId: string, organizationId?: string): Promise<string | null>;
}


/**
 * [ADR-0057] HIERARCHY access scopes (the Dataverse-style "see records by where
 * you sit in the org"). `own`/`org` are resolved by the open sharing layer
 * itself; these three require a pluggable resolver.
 */
export type HierarchyScope = 'unit' | 'unit_and_below' | 'own_and_reports';

/**
 * [ADR-0057 D1, ADR-0090 Addendum] One leg of a record depth: one depth, and
 * for a unit depth the business units it applies in.
 *
 * A person's posts are the (position, unit) pairs they hold: each
 * `sys_user_position` assignment with the unit it is anchored to
 * (`business_unit_id`), or without one. The direct permission set grants, the
 * `everyone` baseline and each membership role are posts without a unit. A
 * depth is read post by post, the widest a post's own permission sets declare,
 * so a person with posts in two units has a leg for each depth those posts
 * bring.
 *
 *  - `unit`: the people of those units, their own members. `unit_and_below`:
 *    the people of those units and of every unit below them. `units` is the
 *    business unit ids the depth applies in, or `null` for the person's own
 *    units, the ones they are a member of (`sys_business_unit_member`): the leg
 *    of a post without a unit.
 *  - `own_and_reports`: everyone below the person on the manager chain
 *    (`sys_user.manager_id`), at any distance. It names no unit, and the unit
 *    depth of another post does not cover it: inside one post the wider depth
 *    is the post's depth, between two posts both legs stand.
 */
export type HierarchyDepthLeg =
  | { scope: 'unit' | 'unit_and_below'; units: string[] | null }
  | { scope: 'own_and_reports' };

/**
 * [ADR-0057 D1] A person's record depth for one object and one operation class
 * (read or write): the widest scope their posts bring, and, when that scope is
 * `unit` or `unit_and_below`, the legs that make it up.
 *
 * A post's write depth counts when the post's permission sets, together with
 * the ones granted to the person directly and the `everyone` baseline, grant a
 * write on the object. Another position's post and a membership role do not add
 * their write grant. A person whose posts bring none reaches their own
 * records: `{ scope: 'own' }`.
 *
 * `legs` is canonical, so two equal depths are deeply equal: `own_and_reports`
 * first, then `unit`, then `unit_and_below`; within a unit depth the named
 * units before `null`; each leg's `units` sorted and unique; a unit in one leg
 * only (`unit_and_below` wins). Absent for every other scope: `own` and `org`
 * have no parts, and a person whose widest scope is `own_and_reports` has that
 * one alone. Absent too on the delegated principal's own leg (ADR-0090 D10),
 * whose depth is a ceiling and is held at no post.
 *
 * `companies` is what the `company` depth of one or more posts adds
 * (ADR-0117 D6): the records marked with those companies, whoever owns them.
 * It stands beside `scope`, which is never `company`, so a reader that does not
 * know it reaches less, never more. `'every'` says that a post declares the
 * depth in an organization with fewer than two companies, where it is `org`:
 * `scope` is `org` then. Absent where no post declares it, where it reaches no
 * record, and where `org` covers it.
 */
export interface RecordDepth {
  scope: Exclude<ObjectAccessScope, 'company'>;
  legs?: HierarchyDepthLeg[];
  companies?: CompanyReach | 'every';
}

/**
 * [ADR-0117 D6] The records a `company` depth reaches, by the company they are
 * marked with (`owning_company_id`): those marked with one of `companies`, and,
 * where `withoutCompany` is set, those marked with none. `companies` holds the
 * covered companies and the top units that stand for a whole group.
 *
 * `countedUnits` stands beside `withoutCompany`: every unit of the organization
 * that is a company or a group's top now. A record marked with any other unit
 * names no company. Without the list only an empty mark does. `topOf` stands
 * there too: the groups whose own top unit a post is held at. `companies` lists a
 * group for a post in one of its companies as well.
 *
 * A request that reads several organizations judges each record by its own:
 * `organization` is the one the marks above are of, so a record of another one
 * is not taken for a record without a company, and `wholeOrganizations` are
 * those with fewer than two companies, where the depth is `org`. Both are
 * absent where one organization is read.
 */
export interface CompanyReach {
  readonly companies: readonly string[];
  readonly withoutCompany: boolean;
  readonly countedUnits?: readonly string[];
  readonly topOf?: readonly string[];
  readonly organization?: string;
  readonly wholeOrganizations?: readonly string[];
}

/**
 * Caller identity a {@link IHierarchyScopeResolver} resolves a
 * {@link HierarchyScope} against.
 *
 * **`organizationId` is the AUTHORITATIVE tenancy field** — the one a resolver
 * scopes its owner-set query by. It is REQUIRED (`string | null`, never
 * omitted) so a producer that forgets to supply it fails to compile instead of
 * silently handing every resolver an `undefined` org: two sides can each look
 * contract-compliant while the pair leaks across organizations (#5852/#5858).
 * The name follows the repo-wide convention: #3280 made `organizationId` the
 * blessed developer-facing name for the caller's active org (matching the
 * `organization_id` column and `current_user.organizationId` in RLS) and #3290
 * removed the `session.tenantId` alias in v16; `scripts/check-org-identifier.mjs`
 * keeps it that way.
 */
export interface HierarchyScopeContext {
  userId: string;
  /**
   * AUTHORITATIVE. Active organization ID of the caller (`null` =
   * platform/unscoped) — same meaning as `EvalUser.organizationId`. A resolver
   * MUST scope its owner set by this field; see
   * {@link IHierarchyScopeResolver.resolveOwnerIds} for the `null` obligation.
   */
  organizationId: string | null;
  /**
   * REQUIRED. The deployment's tenancy posture (ADR-0105 D1) — the fact that
   * says what a `null` {@link HierarchyScopeContext.organizationId} MEANS.
   *
   * Without it the two `null`s are indistinguishable, and they demand opposite
   * answers (#6139):
   *
   *  - `single` — there is no organization dimension at all, so `null` is the
   *    ONE implicit tenant, not an absent constraint. A resolver MUST proceed
   *    and resolve DEPTH normally; refusing here retires hierarchy scoping for
   *    every org-less deployment, which the ADR-0057 D1 proofs boot on purpose.
   *  - `group` / `isolated` — a wall is in force, so `null` is a MISSING
   *    constraint. The fail-closed obligation applies in full force; that is
   *    the half which closed the #5852 cross-organization leak, and nothing on
   *    this interface relaxes it.
   *
   * Required — never optional, never omitted — for the same reason
   * {@link HierarchyScopeContext.organizationId} is: a producer that forgets it
   * must fail to COMPILE rather than hand every resolver an `undefined` to
   * guess about, when either guess is a defect (one leaks across
   * organizations, the other silently kills enterprise DEPTH). Producers
   * already hold the value — the open sharing layer resolves the posture to
   * decide whether to consult a resolver at all — so supplying it is a
   * pass-through, not new plumbing.
   *
   * A producer that cannot resolve the posture MUST report the strictest
   * WALLED posture rather than `single`: an unknown posture is not evidence of
   * `single`, and reading it as such would restore the widening on precisely
   * the deployments whose configuration is already suspect.
   */
  posture: TenancyPosture;
  /**
   * Generic driver-layer tenancy knob, carried through for kernels that key
   * isolation off something other than the organization (database-per-tenant
   * deployments legitimately put an *environment* id here).
   *
   * @deprecated Not the authority for hierarchy scoping — a resolver MUST NOT
   * depend on it alone, and MUST NOT treat it as a substitute for a `null`
   * {@link HierarchyScopeContext.organizationId}. Read `organizationId`.
   * Retained for compatibility only; removal goes through the retirement flow.
   */
  tenantId?: string | null;
  /**
   * [ADR-0057 D1, ADR-0090 Addendum] The parts of the depth, one entry per
   * depth the caller's posts bring: each post's depth applies in the unit the
   * post is anchored to. Supplied with a `scope` of `unit` or `unit_and_below`
   * only, in the canonical form {@link RecordDepth} states. The `scope`
   * argument is the widest of the legs, so one call answers the whole depth.
   *
   * **Absent**: resolve `scope` alone. For `unit` and `unit_and_below` that is
   * over the caller's anchored units taken together, or their membership units
   * when they have no anchor, as {@link IHierarchyScopeResolver} describes. For
   * `own_and_reports` it is the caller plus everyone below them on the manager
   * chain.
   *
   * **Present** (a resolver that sets
   * {@link IHierarchyScopeResolver.appliesDepthLegs}): the owner set is the
   * caller plus the union of what each leg answers, and `scope` decides nothing
   * further.
   *
   * **An assignment that has ended brings no leg.** Which posts the caller
   * holds is the PLATFORM's to say, position and unit together: the legs come
   * from the posts read when the caller was resolved, and, for a flow run that
   * goes on after a wait, from the posts read again then, never from the ones
   * the run was stored with. A run stored with the names of its permission sets
   * and no addresses does not say which of them the caller's grants brought, so
   * a set those grants do not explain counts as one a caller named, a post
   * without a unit, also after its assignment ended. A resolver is not asked to
   * judge which assignments have ended, and could not: another post may be
   * anchored to the same unit. What the RESOLVER owes
   * is the anchor at the moment of its own call, as the first item below states.
   *
   *  - A `unit` / `unit_and_below` leg with `units` answers the members
   *    (`sys_business_unit_member`) of those units (`unit`), or of those units
   *    and every unit below them (`unit_and_below`), but only for the units
   *    that are a LIVE anchor of the caller at that moment: the
   *    `business_unit_id` of a `sys_user_position` row of theirs, inside its
   *    validity window, in the organization being resolved. Drop any other id;
   *    a leg left with none answers nobody. The list is what the platform read
   *    when it resolved the caller; the anchors are the authority.
   *  - A `unit` / `unit_and_below` leg whose `units` is `null` answers the same
   *    over the caller's own membership units, whether or not they hold an
   *    anchor.
   *  - An `own_and_reports` leg has no `units` key. It answers exactly what a
   *    call with the scope `own_and_reports` and no legs answers: the caller
   *    plus everyone below them on the manager chain, the users whose
   *    `sys_user.manager_id` is the caller, the users whose `manager_id` is one
   *    of those, and so on. Neither the caller's units nor the units of the
   *    people below them enter it, and no other leg narrows it.
   *  - The organization obligations of
   *    {@link IHierarchyScopeResolver.resolveOwnerIds} are unchanged and hold
   *    for every leg: only units of the authoritative organization are
   *    expanded, the `own_and_reports` leg is held to that organization as the
   *    scope `own_and_reports` is, and a missing organization fails closed
   *    under a walled posture.
   *  - A resolver that caches owner sets MUST make the legs part of the key,
   *    the `own_and_reports` leg included.
   */
  depthLegs?: readonly HierarchyDepthLeg[];
}

/**
 * Pluggable resolver for {@link HierarchyScope}s, registered under the
 * `hierarchy-scope-resolver` kernel service. `@objectstack/plugin-sharing`
 * registers the platform's own while the name is free; one that a distribution
 * registers itself wins. When absent, the sharing layer fails CLOSED to
 * owner-only (a hierarchy scope never widens without the resolver).
 *
 * [ADR-0090 Addendum — assignment-level BU anchor] When resolving `unit` /
 * `unit_and_below`, an implementation MUST prefer the caller's ANCHORED
 * business units — the non-null `sys_user_position.business_unit_id` values on
 * their position assignments — over their full `sys_business_unit_member`
 * membership: a 华东 sales manager anchored to 华东 gets manager depth in 华东
 * only, not in an unrelated project unit they also happen to belong to. Only
 * when the caller has NO anchored assignment does the resolver fall back to
 * membership-derived units. (Capability bits are never BU-scoped; the anchor
 * narrows DEPTH, it never grants.) That is the reading of a call that carries no
 * {@link HierarchyScopeContext.depthLegs}; a call that carries them states each
 * depth and the units it applies in, and a resolver that applies them says so
 * with {@link IHierarchyScopeResolver.appliesDepthLegs}.
 *
 * **Who is in a unit.** Two rules an implementation MUST apply, with legs and
 * without:
 *
 *  - **A membership counts within its dates.** A `sys_business_unit_member` row
 *    counts from its `effective_from` until its `effective_to`: the first
 *    instant counts, the last does not, an empty date is open, and a date that
 *    cannot be read does not count. Outside them the row answers as if it were
 *    deleted, both for the units the caller belongs to and for the owners a
 *    unit brings. `isUnitMembershipActive` (`@objectstack/core`) is the rule.
 *  - **A unit that is switched off gives its own people nothing**
 *    (`sys_business_unit.active` is `false`), whether the caller is in it by a
 *    membership or by an anchor: it is no starting point for either depth, and
 *    an anchor there is still an anchor, so the caller does not fall back to
 *    their membership units. A `unit_and_below` that starts at a unit above it
 *    still walks through it, and brings its members and the units below it.
 */
export interface IHierarchyScopeResolver {
  /**
   * `true` when this resolver applies {@link HierarchyScopeContext.depthLegs}
   * as that field describes. Optional: a resolver that omits it is still asked,
   * with the same one call per resolution, and the platform says once per boot
   * that the capability is not provided.
   */
  readonly appliesDepthLegs?: boolean;
  /**
   * Owner ids whose records the caller may see under `scope` (must include the
   * caller). Empty/throw → caller falls back to owner-only.
   *
   * **Fail CLOSED on a missing organization — under a WALLED posture.** When
   * {@link HierarchyScopeContext.posture} is `group` or `isolated` and the
   * authoritative {@link HierarchyScopeContext.organizationId} is `null`, an
   * implementation MUST NOT build the owner set as though no tenancy
   * constraint applied — "no org" is not "every org". Return owner-only (or
   * throw, which the sharing layer treats the same way); never widen. Falling
   * back to {@link HierarchyScopeContext.tenantId} instead is not fail-closed
   * either. This obligation is STRICT and unconditional within those two
   * postures: it is the half that closed #5852.
   *
   * **Under `single`, a `null` organization is NOT missing information** and
   * MUST NOT be refused (#6139). That posture has no organization dimension at
   * all, so `null` names the one implicit tenant; the resolver resolves DEPTH
   * normally, exactly as it would for a non-null org elsewhere. Refusing here
   * is not a conservative choice — it retires hierarchy scoping for every
   * org-less deployment, including the single-posture enterprise installs
   * ADR-0057 D1's proofs boot deliberately.
   *
   * Read the two fields TOGETHER; neither alone carries the verdict. `null` +
   * `single` is legitimate and widens; `null` + `group`/`isolated` fails
   * closed. An implementation that keys only on `organizationId` is not
   * conformant — it is the shape this contract used to require, and it kills
   * single-posture DEPTH.
   */
  resolveOwnerIds(context: HierarchyScopeContext, scope: HierarchyScope): Promise<string[]>;
}
