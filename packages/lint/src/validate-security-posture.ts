// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D7] Security-domain publish linter.
 *
 * Every rule here is traceable to an observed failure class (the taxonomy
 * grows by incident, per the ADR):
 *
 * | Rule                                    | Origin                          |
 * |-----------------------------------------|---------------------------------|
 * | security-owd-unset            (error)   | objectui#2348 leave_request 事故 |
 * | security-owd-alias            (error)   | ADR-0090 D4 canonical enum — UNPARSED intakes only, see § Intake |
 * | security-private-no-readable-owner (error) | ADR-0117 D1: a private object needs an owner the platform can read; a unit-owned record's is not one yet, and a record without `owner_id` has none |
 * | security-wildcard-vama        (error)   | ADR-0066 superuser wildcard; since the field-axis split (ruling 6912661484) also `viewAllFields`, the field half of it |
 * | security-anchor-high-privilege(error)   | ADR-0090 D5/D9 anchors — declared `everyone` suggestions (`isDefault: true`) only; no door binds a set to `guest` until ADR-0138 D3 item 5's bind door is built (#16110) |
 * | security-role-word            (error)   | ADR-0090 D3 vocabulary freeze — own function/registry entry since #8310; CLI + runtime publish gate since commit a227afa41 |
 * | security-book-audience-unknown-set(warn)| ADR-0046 §6.7 { permissionSet } |
 * | security-private-no-readscope (info)    | admin-intent mismatch class     |
 * | security-company-scope-no-company (warn) | ADR-0117 D6: the record scope `company` goes by a record's company mark, and this object's records have none |
 * | security-master-detail-ungranted(warn)  | framework#2700 os-tianshun-mtc#43|
 * | security-grant-expired-at-authoring(err)| ADR-0091 D2 resolution filtering|
 * | security-delegation-missing-reason(err) | ADR-0091 D3 dual audit          |
 * | security-cbp-no-relation      (error)   | #7503 (runtime refusal #7474)   |
 * | security-cbp-ambiguous-relation(error)  | #14747 order-dependent master; runtime refusal since #23100 |
 * | security-modify-all-delete-withheld(error) | #25575 Modify All includes delete — UNPARSED intakes only, see the arm |
 * | security-controlled-by-parent-owner-policy-without-opt-in (warning) | ADR-0055 §3 amendment (ruling 6398566164): a caller-keyed update policy on a detail admits nobody the master gate refuses — unless it keys `owner_id` and the detail opted in (#26591: the opt-in is prescribed only there) |
 * | security-controlled-by-parent-master-reference-hidden (warning) | ADR-0055 §3: a write of a detail needs edit access to the master its stored reference names, so a set's `readable: false` on that reference hides a field that still decides its holders' writes, and a holder refused there gets a refusal that names no master |
 * | security-cross-set-field-reopen (warning) | ADR-0066 D2 ⑧; the field-axis split, ruling 6912661484, steps 2 and 3: one set's `readable: false` on a field binds no holder of a second set whose `viewAllFields` on the object votes that field readable. View All and Modify All cast no field vote since step 3 (the same step retired `security-superuser-field-mask-inert`) |
 * | security-update-policy-no-check (info) | ADR-0058 D4 write-check composition: a USING-only `update` / `all` policy keyed on a caller column other than `created_by` lets the ownership floor admit a row's new image too; info tier, so neither `os lint --strict` nor `os validate --strict` fails on it |
 *
 * Per ADR-0049 discipline these are NOT advisory security: every `error` rule
 * mirrors a runtime enforcement point (D1 fail-closed OWD default, D4
 * zod enum + fail-closed evaluator, D5/D9 anchor binding gate, D3 rename wave,
 * ADR-0055 §1's one required master_detail)
 * — the lint moves the failure from runtime-deny to author-time fix-it.
 * `security-anchor-high-privilege` mirrors that gate for the one suggestion a
 * package can actually declare (`isDefault: true` → the `everyone` anchor,
 * `suggested-audience-bindings.ts`'s "the only declarable suggestion"). A
 * package never suggests a `guest` binding, and no door binds a set to
 * `guest` until ADR-0138 D3 item 5's bind door is built (it amends ADR-0090
 * D9's "a package may suggest bindings to `everyone` or `guest`"), so this
 * rule is not — and cannot be — coverage for a set bound to `guest` (#16110).
 * That door, when built, is an act of the environment's administrator, never
 * of a package, and runs `describeAnchorForbiddenBits(set, 'guest')` itself.
 *
 * `security-cbp-ambiguous-relation` used to be the one exception: the runtime
 * did not refuse two candidate masters, it silently PICKED one by field
 * declaration order (#14747). Since #23100 (maintainer ruling B, ADR-0055 §1)
 * the runtime derives a master from exactly one required `master_detail` and
 * from nothing else, so two of them now meet the same runtime refusal as none
 * — every read denied, every write refused — and both rules mirror it.
 *
 * The non-`error` rules are the ones with NO hard runtime refusal behind them
 * AND no such certainty:
 * master-detail-ungranted mirrors a runtime gate (the ADR-0055 object-level
 * CRUD check) but flags a *likely* misconfiguration whose per-permission-set
 * nuance it cannot fully adjudicate; book-audience-unknown-set and
 * private-no-readscope flag intent mismatches, not guaranteed denials.
 *
 * Pure `(stack) => Finding[]`; accepts the NORMALIZED stack input (works both
 * pre- and post-zod-parse, so `os lint` catches what the zod gate would
 * reject in `os compile` — with a better message).
 *
 * ## Scope — the keys this rule reads, and the ones it deliberately does not
 *
 * Registered `input: 'parsed'` (`authoring-rules.ts`), so on the compile path
 * it sees `ObjectStackSchema`'s output. Every key it reads is one the spec
 * DECLARES, checked structurally against the live `.shape` in
 * `validate-security-posture.test.ts`. Two reads that were not, until #5017:
 *
 * - `objects[].security.sharingModel` — **there is no `security` envelope on an
 *   object.** `ObjectSchema` declares the OWD dials flat (`sharingModel`,
 *   `publicSharing`) and is strict, so a stack nesting
 *   one under `security` is refused by name rather than stripped. Nothing could
 *   reach that fallback; what it did instead was describe an authorization
 *   surface that does not exist, in the security linter of all places.
 * - `objects[].fields[].reference_to` — a rejected alias of `reference`
 *   (`field.zod.ts:331`).
 *
 * Alias tolerance belongs at the schema's refusal, not in a consumer (Prime
 * Directive #12). Here it also silently downgraded a NAMED rejection into an
 * inert branch — and an inert branch in a security linter reads, to the next
 * author, as a gate that is watching (#4984, #5009, #5017).
 *
 * ## Intake — which doors can reach `security-owd-alias` at all (#16109)
 *
 * `sharingModel` is a CLOSED enum on `ObjectSchema` (ADR-0090 D4; its
 * external twin `externalSharingModel` is a retired tombstone since #23268,
 * refused at parse with its own prescription): every value `OWD_ALIAS_FIX` names — both the D4
 * aliases a shipped schema once accepted and the wrong-layer spellings it
 * never did, two histories declared as two maps below — and every other
 * non-canonical string, is refused by the schema with `invalid_value`. So on
 * any door that PARSES before the registry runs, this rule's alias branches
 * are unreachable by construction — the object never arrives. Measured on
 * this package's dist (the pins live in `authoring-rule-input-tier.test.ts`,
 * "security-owd-alias reaches the rule only through the unparsed doors"):
 *
 * | door                                                        | alias reaches the rule? |
 * |-------------------------------------------------------------|-------------------------|
 * | `defineStack(x)` (strict default) — every TS config that     | no — refused at load    |
 * |   `os init` scaffolds, hence `os validate`/`os build`/       |                         |
 * |   `os lint` on such a config                                 |                         |
 * | `os validate` / `os compile` schema step on a RAW config     | no — stops before rules |
 * | `saveMetaItem` (Studio / REST `/meta` / MCP) — the runtime   | no — 422 before the gate|
 * |   publish gate runs AFTER `getMetadataTypeSchema('object')`   |                         |
 * | a pre-D4 stored `sys_metadata` sibling in the gate's universe | no — cancels in the diff|
 * | **`os lint` on a RAW object-literal config** (never parses;   | **yes — fires**         |
 * |   `loadConfig` returns the default export as authored, and   |                         |
 * |   `owd-legacy-read-aliases` is retired (#25767), so           |                         |
 * |   `normalizeStackInput` leaves the alias intact)              |                         |
 * | **`defineStack(x, { strict: false })`**                        | **yes — fires**         |
 * | **`check:doc-security-posture`** (docs gate: statically        | **yes — fires**; its    |
 * |   evaluated `ObjectSchema.create({...})` literals, no parse)   | self-test asserts it    |
 * | **`runRuntimeAuthoringRules` / `validateSecurityPosture`      | **yes — fires**         |
 * |   called directly with an unparsed item** (exported API)      |                         |
 *
 * Read the two alias branches below accordingly: they are NOT a second
 * opinion on the enum, and they are dead on the parsed doors on purpose. They
 * exist so the UNPARSED doors — `os lint` first, the docs gate second — name
 * the canonical replacement instead of letting a retired or wrong-layer
 * spelling ride to `os build`, where the enum's generic `invalid_value` is the
 * only message. A
 * consumer crediting this rule id as live `error` coverage on a
 * `defineStack`-authored app is crediting the wrong gate: on that door the
 * credit belongs to the schema's closed enum.
 */

import { parseCelToAst, sqlPredicateToCel, type CelAstNode } from '@objectstack/formula';
import {
  CUSTOM_SHARING_MODELS,
  controlledByParentMasterOf,
  controlledByParentOwnerMayEdit,
  controlledByParentWriteRequiresMasterRead,
  isControlledByParentMasterField,
  isPrivateObjectWithoutReadableOwner,
  referenceCarrierOf,
  resolveInjectedColumnProvenance,
} from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';
import { describeAnchorForbiddenBits, type AnchorBindingContext } from '@objectstack/spec/security';
import {
  indexObjectGraph,
  nearestName,
  objectExtensionsByTarget,
  objectsAsServed,
  packagesOf,
  recordsOf,
  type ObjectGraph,
  type VisibleObjectExtension,
} from './object-graph.js';
import { subjectCollection, subjectExtensions } from './subject-reads.js';
import { injectedColumnsFor } from './system-fields.js';
import type { UserTextParams } from './finding-user-text.js';
import { owdUnsetWayOutWithoutOwner, privateWithoutOwnerVerdict } from './private-object-posture.js';
import { pushActionHiddenFieldFindings } from './validate-security-action-hidden-field.js';
import {
  PUBLIC_READ_WRITE_WAY_OUT,
  READ_ONLY_EXTERNAL_WAY_OUT,
  declareOwnershipColumnWayOut,
  externalOwnershipGap,
  hasUnprovableOwnerAnchor,
  readOnlyExternalDatasources,
} from './validate-external-owner-sharing.js';

export const SECURITY_OWD_UNSET = 'security-owd-unset';

export const SECURITY_OWD_ALIAS = 'security-owd-alias';
export const SECURITY_PRIVATE_NO_READABLE_OWNER = 'security-private-no-readable-owner';
export const SECURITY_WILDCARD_VAMA = 'security-wildcard-vama';
export const SECURITY_ANCHOR_HIGH_PRIVILEGE = 'security-anchor-high-privilege';
export const SECURITY_ROLE_WORD = 'security-role-word';
export const SECURITY_BOOK_AUDIENCE_UNKNOWN_SET = 'security-book-audience-unknown-set';
export const SECURITY_PRIVATE_NO_READSCOPE = 'security-private-no-readscope';
export const SECURITY_COMPANY_SCOPE_NO_COMPANY = 'security-company-scope-no-company';
export const SECURITY_MASTER_DETAIL_UNGRANTED = 'security-master-detail-ungranted';
export const SECURITY_FLS_UNQUALIFIED_KEY = 'security-fls-unqualified-key';
export const SECURITY_FLS_UNKNOWN_FIELD = 'security-fls-unknown-field';
export const SECURITY_GRANT_EXPIRED_AT_AUTHORING = 'security-grant-expired-at-authoring';
export const SECURITY_DELEGATION_MISSING_REASON = 'security-delegation-missing-reason';
export const SECURITY_CBP_NO_RELATION = 'security-controlled-by-parent-no-relation';
export const SECURITY_CBP_AMBIGUOUS_RELATION = 'security-controlled-by-parent-ambiguous-relation';
export const SECURITY_MODIFY_ALL_DELETE_WITHHELD = 'security-modify-all-delete-withheld';
export const SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN = 'security-controlled-by-parent-owner-policy-without-opt-in';
export const SECURITY_CROSS_SET_FIELD_REOPEN = 'security-cross-set-field-reopen';
export const SECURITY_CBP_MASTER_REFERENCE_HIDDEN = 'security-controlled-by-parent-master-reference-hidden';
export const SECURITY_UPDATE_POLICY_NO_CHECK = 'security-update-policy-no-check';

export type SecuritySeverity = 'error' | 'warning' | 'info';

export interface SecurityFinding {
  severity: SecuritySeverity;
  /** Diagnostic rule id (`security-*`). */
  rule: string;
  /** Human-readable location, e.g. `object "leave_request"`. */
  where: string;
  /** Config path, e.g. `objects[3].sharingModel`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
  /**
   * The names this finding's user-facing sentence interpolates, set by the
   * advisory push sites whose rule has a sentence in
   * `validate-security-posture.user-text.ts` (`AuthoringFinding.userTextParams`).
   */
  userTextParams?: UserTextParams;
}

type AnyRec = Record<string, unknown>;

const CANONICAL_OWD = [...CUSTOM_SHARING_MODELS, 'controlled_by_parent'] as const;
/**
 * [ADR-0090 D4] The legacy `sharingModel` spellings a shipped schema once
 * ACCEPTED, and the canonical value each becomes. D4 names exactly these
 * THREE — "The legacy aliases `read`, `read_write`, `full` are **removed from
 * the zod enum**" — and only these three have a retirement behind them: the
 * `owd-legacy-read-aliases` ADR-0087 stored-row conversion for the two `read*`
 * spellings (a ≤16.x kit, retired on #25767), and the `13.owd-full-alias-removed`
 * semantic entry for `full`.
 */
const OWD_RETIRED_ALIAS_FIX: Record<string, string> = {
  read: 'public_read',
  read_write: 'public_read_write',
  full: 'public_read_write',
};

/**
 * Wrong-layer / misspelling fix-its: values NO shipped schema ever accepted
 * *here*. They are NOT retired aliases, and nothing sits behind them to
 * retire — no ADR-0087 conversion, no semantic-migration entry, and none is
 * possible, because a conversion rewrites a spelling some shipped schema once
 * took and the stored population for these is zero by construction (#16517
 * read the enum's whole lifetime over complete history; `public` appears in no
 * version of it).
 *
 * `public` is kept here rather than deleted because it catches a real
 * authoring mistake. THREE neighbouring keys on the same `ObjectSchema` take
 * `'public'` legally — `access.default` (`z.enum(['public', 'private'])`,
 * ADR-0066) and `publicSharing.allowedAudiences`
 * (`z.enum(['public', 'link_only', 'signed_in', 'email'])`) — and off-schema
 * so does the sharing runtime's own internal vocabulary,
 * `effectiveSharingModel(): 'private' | 'read' | 'public'`. `sharingModel` is
 * the one neighbour that refuses it, and it fails CLOSED to `private` with no
 * notice on the read path, so this fix-it is the author's only signal.
 */
const OWD_WRONG_LAYER_FIX: Record<string, string> = {
  public: 'public_read_write',
};

/** Every value this rule offers a fix-it for — both provenance groups. */
const OWD_ALIAS_FIX: Record<string, string> = { ...OWD_RETIRED_ALIAS_FIX, ...OWD_WRONG_LAYER_FIX };

/**
 * The object's org-wide default.
 *
 * `sharingModel` is the whole of it. There is no `objects[].security` envelope
 * to fall back to and there never was: `ObjectSchema.shape` carries
 * `sharingModel` / `publicSharing` flat, declares no
 * `security` key, and is strict — a stack nesting the OWD under `security` is
 * REFUSED ("Unrecognized key(s) on this object: `security`"), not stripped. So
 * the fallback removed in #5017 could not run for any stack an author can ship;
 * what it could do is tell the next reader that `object.security.sharingModel`
 * is a real authorization surface. See the `## Scope` note on this module.
 */
function owdOf(obj: AnyRec): unknown {
  return obj.sharingModel;
}

/**
 * The provenance half of an alias finding's message.
 *
 * The two halves of `OWD_ALIAS_FIX` do not share a history, so one sentence
 * cannot serve both: calling `public` "a retired alias (ADR-0090 D4)" asserts
 * an acceptance that never happened, and sends the reader looking for the
 * conversion and the semantic entry that would exist if it had. The fix-it is
 * identical either way; only this clause differs.
 *
 * The sibling keys are named undotted on purpose: the receiver-coverage
 * meta-test in this rule's test file scans the module's CODE text for
 * `receiver.key` reads and cannot tell one inside a message string from a real
 * read, so a dotted spelling here would present as an undeclared read off a
 * receiver that does not exist.
 */
function owdAliasProvenance(value: string): string {
  // [#22161] One clause. Which values ADR-0090 D4 retired, and where a
  // non-OWD value such as 'public' IS legal, is this rule id's `os explain`
  // entry (`rule-explanations.ts`).
  return OWD_RETIRED_ALIAS_FIX[value]
    ? `is a retired alias (ADR-0090 D4)`
    : `is not an OWD value — '${value}' belongs to 'access' and 'publicSharing', not this key`;
}

/**
 * A platform / system object: one the tenant did not author.
 *
 * Exported (#9612) so the runtime gate's package-closure narrowing keeps
 * system objects unconditionally inside the closure using THIS predicate,
 * rather than a second opinion about what "system" means. A package that
 * references a platform object, judged against a closure that omitted it,
 * would report an unresolved reference that is not there — so the two
 * readings have to be one reading.
 */
export function isSystemObject(obj: AnyRec): boolean {
  return obj.isSystem === true || String(obj.name ?? '').startsWith('sys_');
}

/**
 * [ADR-0066 D2 / ①] Does `set` hold the super-user ("View/Modify All Data")
 * bypass on `objectName`? A verbatim copy of `holdsSuperuserBypass` in
 * `@objectstack/core` (`security/effective-object-permissions.ts`), the ONE
 * reading of the runtime's row bypass; it reaches no field (the field-axis
 * split, ruling of record 6912661484, step 3). Copied, not
 * imported, because this package depends on `@objectstack/spec` alone;
 * `packages/cli/test/superuser-bypass-mirror-parity.test.ts` runs both over
 * one case matrix, so a change to either reds it until the other follows.
 *
 * The set's own entry for the object answers when it has one; otherwise its
 * `'*'` wildcard does (a lookup, never a merge).
 *
 *  - `view`   — `viewAllRecords` OR `modifyAllRecords` (Modify All implies View All);
 *  - `modify` — `modifyAllRecords` only: View All never widens a write.
 */
export function holdsSuperuserBypass(
  set: { objects?: Record<string, unknown> | null } | null | undefined,
  objectName: string,
  bit: 'view' | 'modify',
): boolean {
  const objects = set?.objects;
  if (!objects || typeof objects !== 'object') return false;
  const op = (objects[objectName] || objects['*']) as
    | { viewAllRecords?: unknown; modifyAllRecords?: unknown }
    | null
    | undefined;
  if (!op || typeof op !== 'object') return false;
  return bit === 'modify' ? Boolean(op.modifyAllRecords) : Boolean(op.viewAllRecords || op.modifyAllRecords);
}

/**
 * [ADR-0066 D2 ⑧; the field-axis split, ruling of record 6912661484, letter
 * A] Does `set` carry `viewAllFields` on `objectName`? A copy of the private
 * `holdsViewAllFields` in `@objectstack/core`
 * (`security/effective-object-permissions.ts`), the reading
 * `viewAllFieldsReadVote` asks: the set's own entry for the object when it has
 * one, otherwise its `'*'` wildcard (a lookup, never a merge), and the bit
 * read as `=== true`. A field-axis question only, so it is deliberately not a
 * disjunct of {@link holdsSuperuserBypass}: the bit widens no record.
 */
function holdsViewAllFields(set: { objects?: Record<string, unknown> | null } | null | undefined, objectName: string): boolean {
  const objects = set?.objects;
  if (!objects || typeof objects !== 'object') return false;
  const op = (objects[objectName] || objects['*']) as { viewAllFields?: unknown } | null | undefined;
  return !!op && typeof op === 'object' && op.viewAllFields === true;
}

/** snake_case identifier contains the reserved token `role`/`roles`. */
function identifierHasRoleToken(name: unknown): boolean {
  if (typeof name !== 'string') return false;
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((tok) => tok === 'role' || tok === 'roles');
}

/** Free-text label contains the whole word `role(s)` (case-insensitive). */
function labelHasRoleWord(label: unknown): boolean {
  if (typeof label !== 'string') return false;
  return /\brole(s)?\b/i.test(label);
}

/**
 * The name a USER sentence shows for one stack document
 * (`validate-security-posture.user-text.ts`): its stored `label` when that is
 * a non-blank string, else `fallback`, the API name the rule saw. The label is
 * the one the stack holds (what the admin typed in Studio), so the rule stays a
 * pure function of the stack, with no lookup in the request's language. Only
 * `userTextParams` read it: `where`, `message` and `hint` keep the API names
 * for `os validate`, logs and AI authors (ruling of record on analysis
 * 7397883558, option B).
 */
function userTextName(doc: unknown, fallback: string): string {
  const label = doc && typeof doc === 'object' ? (doc as AnyRec).label : undefined;
  return typeof label === 'string' && label.trim() !== '' ? label : fallback;
}

/** The user-sentence names of the objects a stack serves, and of their fields. */
interface UserTextNames {
  /** An object's label, else its API name (an object this stack does not define keeps the name). */
  object(name: string): string;
  /**
   * A qualified field key (`OBJECT.FIELD`, as a permission set's `fields` map
   * writes it), shown as the object's name and the field's, each its label
   * where it has one: `Deal.Margin` for `deal.margin`. A key with no object
   * part comes back as written.
   */
  field(qualifiedKey: string): string;
}

/**
 * {@link UserTextNames} over the objects as the registry serves them
 * (`objectsAsServed`), so a field an extension adds is named by its own label.
 */
function userTextNamesOf(stack: AnyRec): UserTextNames {
  const byName = new Map<string, AnyRec>();
  for (const obj of objectsAsServed(stack).objects) {
    if (typeof obj.name === 'string' && !byName.has(obj.name)) byName.set(obj.name, obj);
  }
  const object = (name: string): string => userTextName(byName.get(name), name);
  return {
    object,
    field(qualifiedKey) {
      const dot = qualifiedKey.indexOf('.');
      if (dot <= 0) return qualifiedKey;
      const objectName = qualifiedKey.slice(0, dot);
      const fieldName = qualifiedKey.slice(dot + 1);
      const obj = byName.get(objectName);
      const field = obj ? recordsOf(obj.fields).find((f) => f.name === fieldName) : undefined;
      return `${object(objectName)}.${userTextName(field, fieldName)}`;
    },
  };
}

/**
 * The `reference` target a relationship field points at.
 *
 * `reference` is the only spelling `FieldSchema` declares; `reference_to` (like
 * `referenceTo` / `relatedTo` / `target`) is a rejected alias the strict error
 * map renames for the author, so a field carrying it does not parse (#5017).
 *
 * A NON-STRING carrier now THROWS rather than reading as "no target" (#13053).
 * This function was the reader in that incident: a fixture spelled
 * `reference: { object: … }`, `ObjectSchema.safeParse` refused it where it was
 * written, and this returned `undefined` where it was consumed — so the suite
 * was blind in both directions at once and green. The refusal is the spec's
 * single carrier accessor, so this rule and the runtime give one answer.
 */
function refOf(def: AnyRec): string | undefined {
  // The read stays HERE, on `def.reference`, so the #5017 receiver meta-test
  // below keeps its subject: this rule reads `reference` and never the alias.
  // Only the SHAPE judgment moves out, to the spec's one carrier accessor.
  return referenceCarrierOf({ reference: def.reference }, 'validate-security-posture refOf');
}

/**
 * The first `master_detail` field on an object, if any — its presence is what
 * makes the object a DETAIL (the child side of a master-detail; ADR-0055).
 * Works for both the array and name-keyed-map field forms (`recordsOf` folds the
 * map key into `name`).
 */
function firstMasterDetailField(obj: AnyRec): { name: string; parent?: string } | undefined {
  for (const f of recordsOf(obj.fields)) {
    if (f.type === 'master_detail') {
      return { name: String(f.name ?? '?'), parent: refOf(f) };
    }
  }
  return undefined;
}

/** A master relation the platform can derive `controlled_by_parent` access from. */
interface CbpRelation {
  /** The field that answers. */
  field: string;
  /** Always `master_detail` — kept so the ungranted-detail rule's message names the type it reports. */
  type: string;
  /** The object it references. */
  master: string;
}

/**
 * [ADR-0055 §1 · #23100, maintainer ruling B] The master candidates of a
 * `controlled_by_parent` object: every `master_detail` field declared
 * `required: true` that names a `reference`, in declaration order. The object
 * derives its master from EXACTLY ONE of them — zero is
 * `security-controlled-by-parent-no-relation`, two or more is
 * `security-controlled-by-parent-ambiguous-relation`.
 *
 * ⚠️ Amended by ruling A of #30905 (ADR-0055 §1 as amended): with none
 * declared `required: true`, the object's ONLY `master_detail`, declared
 * `required: false` (read `=== false`, so an omitted `required` is not it), is
 * the one candidate, an optional master. The spec's `controlledByParentMasterOf`
 * picks it, as the parse does.
 *
 * This used to be a three-tier table (`CBP_TIERS`, #7503 / #14747) mirroring a
 * three-tier fallback in the runtime: a required `master_detail`, else ANY
 * `master_detail`, else a required `lookup`. ADR-0055 §1 never recorded the
 * second and third tiers, and ruling B retired both, so the table collapsed
 * to its first row. What counts as a master is not spelled here: it is the
 * spec's exported field predicate, `isControlledByParentMasterField`
 * (`@objectstack/spec/data`, #23272), the one `ObjectSchema`'s refusal
 * (`controlledByParentMasterRefusal`) counts, so the parse and this linter
 * read one sentence. The runtime's `resolveCbpRelation`
 * (`packages/plugins/plugin-security/src/security-plugin.ts`) reads the
 * unparsed registry and keeps its own reading, and the tests of this rule
 * hold its verdict equal to the parse's on the shapes the ruling names. ⛔ Do not re-introduce a fallback tier here: a
 * linter that accepts what the parse and the runtime refuse reads, to the next
 * author, as a gate that is watching.
 *
 * `required` is read as `=== true`, the spec's own type for it; the runtime
 * reads the same. The one deliberate divergence from the runtime is the
 * reference spelling: the runtime accepts `reference ?? reference_to ??
 * referenceTo` (it reads the unparsed registry, ruling of 2026-08-30), while
 * `refOf` here accepts only `reference`, the sole spelling `FieldSchema`
 * declares. The aliases do not parse (strict schema, #5017), so for any stack
 * an author can ship the two agree; on the pre-parse path the schema already
 * names the real defect (the alias key) rather than this rule guessing past it.
 */
function cbpMasterCandidates(obj: AnyRec): CbpRelation[] {
  const fields = recordsOf(obj.fields);
  const relationOf = (f: AnyRec): CbpRelation => ({
    field: String(f.name ?? '?'),
    type: 'master_detail',
    master: refOf(f) as string,
  });
  const requiredMasters = fields.filter((f) => isControlledByParentMasterField(f) && refOf(f)).map(relationOf);
  if (requiredMasters.length > 0) return requiredMasters;
  // [ADR-0055 §1 as amended · #30905 ruling A] With no required one, the
  // object's only `master_detail` declared `required: false` is its optional
  // master — the spec's resolver says which, so the parse and this linter
  // still read one sentence.
  const master = controlledByParentMasterOf(Object.fromEntries(fields.map((f) => [String(f.name ?? '?'), f])));
  const optional = master?.optional ? fields.find((f) => String(f.name ?? '?') === master.field) : undefined;
  return optional && refOf(optional) ? [relationOf(optional)] : [];
}

/**
 * [#7503 · ADR-0055 §1] The relation a `controlled_by_parent` object derives
 * its access from — its one required `master_detail` — or `undefined` when it
 * declares none, or more than one (the runtime derives no master from either).
 */
function resolveCbpRelation(obj: AnyRec): CbpRelation | undefined {
  const candidates = cbpMasterCandidates(obj);
  return candidates.length === 1 ? candidates[0] : undefined;
}

/**
 * [#22212] The relation that makes an object a CHILD whose record-level access
 * is derived from a master — the subject of `security-master-detail-ungranted`.
 *
 * A `controlled_by_parent` object is answered by {@link resolveCbpRelation}:
 * its one required `master_detail` is the field the platform derives the
 * child's record access through (ADR-0055 §1). Until #23100 that resolution
 * also accepted a required LOOKUP, and #22212 widened this rule to it; ruling
 * B retired that tier, so a lookup-bound `controlled_by_parent` object is now
 * no child at all — the parse and `security-controlled-by-parent-no-relation`
 * refuse it, and this rule has nothing to add.
 *
 * Every other object keeps the reading this rule always had: a master_detail
 * field makes it a detail whatever its sharingModel says.
 */
function derivedAccessParent(obj: AnyRec): { name: string; type: string; parent?: string } | undefined {
  if (owdOf(obj) === 'controlled_by_parent') {
    const rel = resolveCbpRelation(obj);
    if (rel) return { name: rel.field, type: rel.type, parent: rel.master };
  }
  const md = firstMasterDetailField(obj);
  return md ? { ...md, type: 'master_detail' } : undefined;
}

/**
 * Does a per-object permission entry open the object-level CRUD gate at all?
 * Any of the four CRUD bits, or a super-user bypass (View/Modify All Data),
 * counts — this mirrors the runtime `checkObjectPermission` gate (ADR-0066 D2):
 * that gate returns true if ANY set contributes one of these for the object.
 */
function grantsObjectAccess(p: AnyRec): boolean {
  return (
    p.allowRead === true ||
    p.allowCreate === true ||
    p.allowEdit === true ||
    p.allowDelete === true ||
    p.viewAllRecords === true ||
    p.modifyAllRecords === true
  );
}

/**
 * [ADR-0055 §3 amendment · ruling 6398566164] The RLS write classes a policy
 * must be in to be the `update` policy the owner arm judges: `update`, or
 * `all`, which covers it. A `select`, `insert` or `delete` policy keyed on
 * the caller is read scoping or another verb's rule, never this arm's subject.
 */
const UPDATE_CLASS_RLS_OPERATIONS: ReadonlySet<string> = new Set(['update', 'all']);

/**
 * The record fields a predicate compares to the CALLER'S identity —
 * `FIELD == current_user.id` in either operand order, under `&&` / `||` /
 * parentheses — in walk order, each once.
 *
 * Read off the canonical CEL parse (`parseCelToAst`, the one front end every
 * consumer in this repo shares, after the SQL bridge `sqlPredicateToCel` that
 * the compiler itself applies to a stored `owner_id = current_user.id`), and
 * judged by SHAPE on that AST rather than compiled: this arm asks only which
 * fields a policy keys on the caller, never whether the policy lowers — that
 * is `rls-predicate-*`'s question, answered on the compiler's own output. A
 * predicate that does not parse keys on nothing here; the parse rule reports
 * it. The field spellings are the compiler's (`classify` in
 * `cel-to-filter.ts`): a bare identifier, or `record.FIELD`; a longer path is
 * a traversal the compiler refuses and is not a field.
 */
function callerIdentityKeyedFields(predicate: unknown): string[] {
  if (typeof predicate !== 'string' || predicate.trim() === '') return [];
  const ast = parseCelToAst(sqlPredicateToCel(predicate));
  if (!ast) return [];
  const fields: string[] = [];
  const node = (v: unknown): CelAstNode | null =>
    v !== null && typeof v === 'object' && 'op' in (v as object) ? (v as CelAstNode) : null;
  const isCallerId = (v: unknown): boolean => {
    const n = node(v);
    if (!n || n.op !== '.' || !Array.isArray(n.args)) return false;
    const [recv, member] = n.args as [unknown, unknown];
    const r = node(recv);
    return r !== null && r.op === 'id' && r.args === 'current_user' && member === 'id';
  };
  const fieldOf = (v: unknown): string | null => {
    const n = node(v);
    if (!n) return null;
    if (n.op === 'id') return typeof n.args === 'string' ? n.args : null;
    if (n.op !== '.' || !Array.isArray(n.args)) return null;
    const [recv, member] = n.args as [unknown, unknown];
    const r = node(recv);
    return r !== null && r.op === 'id' && r.args === 'record' && typeof member === 'string' ? member : null;
  };
  const walk = (v: unknown): void => {
    const n = node(v);
    if (!n) return;
    if (n.op === '==' && Array.isArray(n.args) && n.args.length === 2) {
      const [left, right] = n.args as [unknown, unknown];
      const field = isCallerId(left) ? fieldOf(right) : isCallerId(right) ? fieldOf(left) : null;
      if (field !== null && !fields.includes(field)) fields.push(field);
      return;
    }
    if (Array.isArray(n.args)) for (const item of n.args) walk(item);
    else walk(n.args);
  };
  walk(ast);
  return fields;
}

/**
 * [#26591] The one column the ADR-0055 §3 owner leg compares the caller
 * against: `assertControlledByParentWrite` admits the caller whose id equals
 * the stored row's `owner_id`, and `resolveCbpRelation` resolves the opt-in
 * only where the registered schema carries that column. The runtime's
 * `OWNER_COLUMN` (`security-plugin-cbp-relation.ts`), one spelling.
 */
const CBP_OWNER_COLUMN = 'owner_id';

/**
 * [#26591] Does this detail carry the column the opt-in admits? The runtime
 * asks the REGISTERED schema's field map, which holds the registry's injected
 * columns and the author's own; at author time that is the spec's injection
 * plan (`injectedColumnsFor`: `owner_id` under `ownership: 'user'`, the
 * default, and never under `'business_unit' | 'org' | 'none'`, `managedBy` or
 * a `sys_*` name) plus a field the author declared under that name.
 */
function carriesCbpOwnerColumn(obj: AnyRec): boolean {
  return (
    injectedColumnsFor(obj).has(CBP_OWNER_COLUMN) ||
    recordsOf(obj.fields).some((f) => f.name === CBP_OWNER_COLUMN)
  );
}

/**
 * The names the two owner-policy arms' user sentence shows: the set's, the
 * policy's and the detail's labels, each falling back to its API name
 * ({@link userTextName}).
 */
interface CbpPolicyShownNames {
  readonly permissionSet: string;
  readonly policy: string;
  readonly object: string;
}

/**
 * `security-controlled-by-parent-owner-policy-without-opt-in` for one policy,
 * at `path` (the predicate that keys on the caller), when the predicate keys
 * `owner_id` on a detail that carries it and has not opted in: the one shape
 * the opt-in turns into an admission, so the hint prescribes it.
 */
function pushCbpOwnerPolicyWithoutOptIn(
  findings: SecurityFinding[],
  psName: string,
  path: string,
  policyName: string,
  objName: string,
  fields: readonly string[],
  shown: CbpPolicyShownNames,
): void {
  const keyed = fields.map((f) => `${f} == current_user.id`).join(', ');
  findings.push({
    severity: 'warning',
    rule: SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN,
    where: `permission set "${psName}"`,
    path,
    // One verdict sentence; why a detail's own policy can only narrow, and
    // what the opt-in changes, is this id's `os explain` entry.
    message:
      `update policy "${policyName}" keys on the caller (${keyed}) on controlled_by_parent detail ` +
      `"${objName}", which has not opted in, so it never admits the owner: every write of a detail needs ` +
      `edit access to its master, and this policy can only narrow master editors`,
    // One remedy line.
    hint:
      `Declare sharing: { controlledByParent: { ownerMayEdit: true } } on "${objName}" so its owner_id updates ` +
      `with read access to the master, or drop the policy`,
    userTextParams: { ...shown, remedy: 'allow-owner-edit' },
  });
}

/**
 * [#26591] The same rule, when the predicate keys the caller only on columns
 * the opt-in does not admit: another user field (`owner == current_user.id`),
 * or `owner_id` on a detail that carries no such column. The opt-in cannot
 * serve this policy, declared or not, so ⛔ the hint never prescribes it (a
 * remedy the runtime does not honour is the defect this arm was narrowed for);
 * it names the one that works: the accountable person keyed on `owner_id`.
 */
function pushCbpCallerPolicyOffOwnerColumn(
  findings: SecurityFinding[],
  psName: string,
  path: string,
  policyName: string,
  objName: string,
  fields: readonly string[],
  detail: { readonly optedIn: boolean; readonly ownerColumn: boolean },
  shown: CbpPolicyShownNames,
): void {
  const keyed = fields.map((f) => `${f} == current_user.id`).join(', ');
  const admitsOnly =
    `admits only the row's stored ${CBP_OWNER_COLUMN}` +
    (detail.ownerColumn ? '' : `, a column "${objName}" does not carry`);
  findings.push({
    severity: 'warning',
    rule: SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN,
    where: `permission set "${psName}"`,
    path,
    // One verdict sentence, in the two states of the opt-in; why a detail's
    // own policy can only narrow is this id's `os explain` entry.
    message:
      `update policy "${policyName}" keys on the caller (${keyed}) on controlled_by_parent detail ` +
      `"${objName}", so it never admits that user: ` +
      (detail.optedIn
        ? `the opt-in it declares (sharing.controlledByParent.ownerMayEdit) ${admitsOnly}, every other write ` +
          `needs edit access to the master, and this policy can only narrow master editors`
        : `every write of a detail needs edit access to its master, this policy can only narrow master ` +
          `editors, and the opt-in sharing.controlledByParent.ownerMayEdit ${admitsOnly}`),
    // One remedy line.
    hint: detail.ownerColumn
      ? `Key the accountable person on ${CBP_OWNER_COLUMN} (the one column the master gate compares the caller ` +
        `against), or drop the policy`
      : `Give "${objName}" an ${CBP_OWNER_COLUMN} column (ownership: 'user', the default) and key the accountable ` +
        `person on it, or drop the policy`,
    // The same remedy split as `hint`: ⛔ never the opt-in here.
    userTextParams: { ...shown, remedy: detail.ownerColumn ? 'key-owner-id' : 'add-owner-id' },
  });
}

/**
 * [ADR-0058 D4] The one caller column the platform's ownership floor keys
 * (`owner_only_writes`: `created_by == current_user.id`, plugin-security
 * `platform-ownership-policies.ts`). A policy keyed on it alone admits on the
 * new row exactly whom the floor admits, so the update-check arm below skips it.
 */
const OWNERSHIP_FLOOR_COLUMN = 'created_by';

/**
 * `security-update-policy-no-check` for one policy, at `path` (the `check` it
 * does not declare). One verdict sentence that states the composition rule and
 * one remedy line that states its side effect; why both hold is this id's
 * `os explain` entry. ⛔ It prescribes no way to hand a row back to its creator.
 */
function pushUpdatePolicyNoCheck(
  findings: SecurityFinding[],
  psName: string,
  path: string,
  policyName: string,
  operation: string,
  fields: readonly string[],
  shown: { readonly permissionSet: string; readonly policy: string },
): void {
  const keyed = fields.map((f) => `${f} == current_user.id`).join(', ');
  findings.push({
    severity: 'info',
    rule: SECURITY_UPDATE_POLICY_NO_CHECK,
    where: `permission set "${psName}"`,
    path,
    message:
      `${operation} policy "${policyName}" (${keyed}) declares no check. A row-level policy with no ` +
      '`check` also admits new rows the ownership floor admits; declare `check` to bound what an update may write.',
    hint:
      'Declaring `check` on any applicable policy takes the USING-only siblings and the floor out of the check, ' +
      'so a creator who is not the owner loses update unless a `check` admits them.',
    userTextParams: { permissionSet: shown.permissionSet, policy: shown.policy },
  });
}

/**
 * `security-controlled-by-parent-master-reference-hidden` for one field
 * permission `flsKey`, at `path`: the set hides the master reference of a
 * controlled_by_parent detail.
 */
function pushCbpMasterReferenceHidden(
  findings: SecurityFinding[],
  psName: string,
  path: string,
  flsKey: string,
  shown: { readonly permissionSet: string; readonly field: string },
): void {
  findings.push({
    severity: 'warning',
    rule: SECURITY_CBP_MASTER_REFERENCE_HIDDEN,
    where: `permission set "${psName}"`,
    path,
    // One verdict sentence; why the stored reference decides the write, and
    // what a refused holder is told, are this id's `os explain` entry.
    message:
      `'${flsKey}' hides the master reference of a controlled_by_parent detail, which still decides each write ` +
      `of the detail by this set's holders; a refused holder gets a refusal naming no master`,
    // One remedy line.
    hint:
      `Make '${flsKey}' readable (readable: true) so a refused holder is told which master the write needs, ` +
      `or keep it hidden if a generic refusal is meant`,
    userTextParams: { permissionSet: shown.permissionSet, field: shown.field },
  });
}

/**
 * `security-controlled-by-parent-no-relation` for one object, at `path`. One
 * site for the declared object and the merged one
 * ({@link pushExtensionMergedCbpFindings}), so the two read in one wording.
 */
function pushCbpNoRelation(findings: SecurityFinding[], objName: string, path: string): void {
  findings.push({
    severity: 'error',
    rule: SECURITY_CBP_NO_RELATION,
    where: `object "${objName}"`,
    path,
    // [#22161] One verdict sentence; the ADR-0055 rule it tested and why
    // the object is unusable rather than locked down are this id's
    // `os explain` entry.
    message:
      `declares sharingModel 'controlled_by_parent' but no master_detail field it can derive access ` +
      `from, so every read is denied and every write refused (422 INVALID_METADATA)`,
    // [#22161] One remedy line; that an object with no master decides its
    // own baseline, and what each value means, is this id's `os explain`
    // entry.
    hint:
      `Add the master relation, e.g. fields.parent: { type: 'master_detail', reference: '<master_object>', ` +
      `required: true }, or set its own sharingModel: 'private', 'public_read' or 'public_read_write'`,
  });
}

/**
 * `security-controlled-by-parent-ambiguous-relation` for one object, at
 * `path`, naming its candidates. Shared like {@link pushCbpNoRelation}.
 */
function pushCbpAmbiguousRelation(
  findings: SecurityFinding[],
  objName: string,
  path: string,
  candidates: CbpRelation[],
): void {
  const roster = candidates.map((cand) => `"${cand.field}" → ${cand.master}`).join(', ');
  findings.push({
    severity: 'error',
    rule: SECURITY_CBP_AMBIGUOUS_RELATION,
    where: `object "${objName}"`,
    path,
    // [#22161] One verdict sentence; why exactly one master is the rule is
    // this id's `os explain` entry.
    message:
      `declares ${candidates.length} required master_detail fields (${roster}), so no ` +
      `controlled_by_parent master is derived: every read denied, every write refused`,
    // [#22161] One remedy line.
    hint:
      `Keep master_detail on the ONE master this object's rows belong to, and declare every other parent ` +
      `as a lookup field`,
  });
}

/**
 * [#23210 · ADR-0055 §1] `security-controlled-by-parent-no-relation` and
 * `security-controlled-by-parent-ambiguous-relation`, judged on the MERGED
 * field set of a `controlled_by_parent` object that an `objectExtensions`
 * entry of this stack extends.
 *
 * The registry folds every extension onto its target at boot, so an object
 * that passes the per-object rules above as declared can run with two required
 * master_detail fields, or none, and the runtime then derives no master and
 * fails closed. The stack schema refuses the same merged shape
 * (`applyControlledByParentExtensionGate`, `@objectstack/spec`'s
 * `stack.zod.ts`); this is the door an UNPARSED intake meets — `os lint` on a
 * raw config, a direct call — and the tests hold the two verdicts equal.
 *
 * The merge is read as the registry computes it (`mergeObjectDefinitions`,
 * `SchemaRegistry.resolveObject`), and as the schema door reads it, since
 * `@objectstack/lint` imports no runtime: the target's own declaration is the
 * base and keeps its `sharingModel`; fields merge by name, a later writer
 * replacing the whole field; extensions apply in ascending `priority`, equal
 * priorities in registration order, one per package per target (the later
 * entry wins). `extend` names its target verbatim.
 *
 * Visible targets, as the schema door has them: with no `packages[]`, the
 * stack's `objects` extended by its `objectExtensions`; with `packages[]`, the
 * objects every body declares (plus a top-level object no body declares)
 * extended by every body's `objectExtensions` — the artifact is the
 * co-ownership boundary, the reach `validate-translation-references.ts`
 * already takes for extension FIELDS. Unjudged, as by the schema: a target
 * the stack does not declare (the blind spot `validate-object-references.ts`
 * states), a target two bodies declare, a target whose own declaration
 * already breaks the rule (reported above, at its own path), and a target on
 * which two packages write one field key at the priority that decides it.
 *
 * Each finding sits at the `fields` of an extension that wrote a key which is
 * a `master_detail` in the declaration or in the merged set — the line that
 * added the second master, or demoted the one.
 */
function pushExtensionMergedCbpFindings(findings: SecurityFinding[], stack: AnyRec): void {
  const multi = Array.isArray(stack.packages);
  const bodies: AnyRec[] = packagesOf(stack).map((entry) =>
    entry.manifest && typeof entry.manifest === 'object' && !Array.isArray(entry.manifest)
      ? (entry.manifest as AnyRec)
      : {},
  );

  // Target name → its declaration, or `null` when two packages claim it.
  const targets = new Map<string, AnyRec | null>();
  const owners = new Map<string, number>();
  const declare = (objects: AnyRec[], carrier: number) => {
    for (const obj of objects) {
      const name = typeof obj.name === 'string' && obj.name.length > 0 ? obj.name : undefined;
      if (!name || targets.get(name) === null) continue;
      const owner = owners.get(name);
      if (owner !== undefined && owner !== carrier) {
        targets.set(name, null);
        continue;
      }
      owners.set(name, carrier);
      targets.set(name, obj);
    }
  };
  if (!multi) {
    declare(recordsOf(stack.objects), 0);
  } else {
    bodies.forEach((body, j) => declare(recordsOf(body.objects), j));
    declare(recordsOf(stack.objects).filter((obj) => typeof obj.name === 'string' && !owners.has(obj.name)), bodies.length);
  }

  // Target name → its extensions, one per package, in fold order: the shared
  // fold (#30303), which the FLS-key check below reads too.
  for (const [target, ordered] of objectExtensionsByTarget(stack)) {
    const obj = targets.get(target);
    if (!obj || owdOf(obj) !== 'controlled_by_parent') continue;
    if (cbpMasterCandidates(obj).length !== 1) continue;

    const baseFields = new Map(recordsOf(obj.fields).map((f) => [String(f.name ?? '?'), f] as const));
    const merged = new Map(baseFields);
    const writers = new Map<string, VisibleObjectExtension>();
    // Per key, how many packages wrote it at the priority of its last writer.
    const tiedWriters = new Map<string, number>();
    for (const visible of ordered) {
      for (const f of visible.fields) {
        const key = String(f.name ?? '?');
        const tied = writers.get(key)?.priority === visible.priority;
        tiedWriters.set(key, tied ? (tiedWriters.get(key) ?? 1) + 1 : 1);
        writers.set(key, visible);
        merged.set(key, f);
      }
    }
    if ([...tiedWriters.values()].some((count) => count > 1)) continue;

    const candidates = cbpMasterCandidates({ ...obj, fields: [...merged.values()] });
    if (candidates.length === 1) continue;
    const blamed = new Set<VisibleObjectExtension>();
    for (const [key, visible] of writers) {
      if (merged.get(key)?.type === 'master_detail' || baseFields.get(key)?.type === 'master_detail') blamed.add(visible);
    }
    for (const visible of ordered) {
      if (!blamed.has(visible)) continue;
      if (candidates.length === 0) pushCbpNoRelation(findings, target, `${visible.path}.fields`);
      else pushCbpAmbiguousRelation(findings, target, `${visible.path}.fields`, candidates);
    }
  }
}

/**
 * [ADR-0066 D2 ⑧; the field-axis split, ruling of record 6912661484, step 3]
 * The read vote ONE set casts on `<objectName>.<fieldName>` through
 * `viewAllFields`, read as `viewAllFieldsReadVote` (`@objectstack/core`)
 * reads it for that set: a read vote on every field, except a field the set's
 * own row declares `readable: false` (inside one set, specific beats general),
 * and never an edit vote. `undefined` when the set casts none. `via` names the
 * entry the lookup answered from: the set's own entry for the object when it
 * has one, otherwise `'*'`. View All and Modify All cast no field vote.
 */
function viewAllFieldsVoteOf(set: AnyRec, objectName: string, fieldName: string): { via: string } | undefined {
  if (!holdsViewAllFields(set, objectName)) return undefined;
  const objects = set.objects && typeof set.objects === 'object' ? (set.objects as AnyRec) : undefined;
  const fields = set.fields && typeof set.fields === 'object' ? (set.fields as AnyRec) : undefined;
  const own = fields?.[`${objectName}.${fieldName}`];
  if (own && typeof own === 'object' && (own as AnyRec).readable === false) return undefined;
  return { via: objects?.[objectName] ? `objects.${objectName}` : `objects['*']` };
}

/**
 * [ADR-0066 D2 ⑧; the field-axis split, ruling of record 6912661484, steps 2
 * and 3] `security-cross-set-field-reopen`: one set hides a field
 * (`readable: false`), and ANOTHER set's `viewAllFields` on the object votes
 * that field readable. Field grants union without deny, so a caller holding
 * both sets reads the field, while the first set reads as protecting it.
 *
 * Since step 3 `viewAllFields` is the only object-wide bit that votes on a
 * field: View All and Modify All widen which records the caller reaches and
 * nothing else, so they re-open no field and this rule no longer names them.
 * `viewAllFields` votes no edit, so an edit lock binds beside it and is never
 * reported either. What the rule reads, and why each skip:
 *
 * - Only the declared two-set shape. No field-name heuristic: a field is
 *   judged by its rows and its object's bits, never by what it is called.
 * - The second set casts the vote `viewAllFieldsReadVote` casts for it
 *   ({@link viewAllFieldsVoteOf}): its own `readable: false` row beside its
 *   `viewAllFields` keeps the field closed for it, so it re-opens nothing.
 * - A field gated on the field itself by `requiredPermissions` (ADR-0066 D3)
 *   is not reported: that AND-gate is folded in after the merge, so no set's
 *   bit opens it to a caller without the capabilities. It is the ruled place
 *   for a field that must stay hidden from everyone without a capability.
 * - Only a field this stack declares, extends or has injected is judged: the
 *   `requiredPermissions` skip needs the field's declaration, an object this
 *   stack does not define may be another package's, and a key naming no field
 *   is `security-fls-unknown-field`'s.
 *
 * `warning`, never `error`: the pair is legal and no door refuses it (ruling
 * 6912661484, step 2: no app that builds today stops building). One finding
 * per hiding row and re-opening set, on the hiding row's path.
 */
function pushCrossSetFieldReopen(
  findings: SecurityFinding[],
  stack: AnyRec,
  permissionSets: AnyRec[],
  flsGraph: ObjectGraph,
): void {
  if (permissionSets.length < 2) return;
  const names = userTextNamesOf(stack);
  // The fields gated by `requiredPermissions`, on the objects as the registry
  // serves them (an extension's field included), as the FieldMasker reads them.
  const capabilityGated = new Map<string, Set<string>>();
  for (const obj of objectsAsServed(stack).objects) {
    if (typeof obj.name !== 'string') continue;
    for (const f of recordsOf(obj.fields)) {
      const required = f.requiredPermissions;
      if (typeof f.name !== 'string' || !Array.isArray(required) || required.length === 0) continue;
      const gated = capabilityGated.get(obj.name) ?? new Set<string>();
      gated.add(f.name);
      capabilityGated.set(obj.name, gated);
    }
  }

  for (let i = 0; i < permissionSets.length; i++) {
    const ps = permissionSets[i];
    if (!ps || typeof ps !== 'object') continue;
    const hidingName = typeof ps.name === 'string' ? ps.name : `(permission set ${i})`;
    const flsMap = ps.fields && typeof ps.fields === 'object' ? (ps.fields as AnyRec) : {};
    for (const [flsKey, flsEntry] of Object.entries(flsMap)) {
      if (!flsEntry || typeof flsEntry !== 'object') continue;
      if ((flsEntry as AnyRec).readable !== false) continue;
      const dot = flsKey.indexOf('.');
      if (dot <= 0) continue; // unqualified: `security-fls-unqualified-key`
      const objectName = flsKey.slice(0, dot);
      const fieldName = flsKey.slice(dot + 1);
      const surface = flsGraph.get(objectName);
      if (!surface) continue; // not this stack's object, or no readable field map
      if (!surface.names.has(fieldName) && !surface.injected.has(fieldName)) continue; // `security-fls-unknown-field`
      if (capabilityGated.get(objectName)?.has(fieldName)) continue; // ADR-0066 D3 gates it after the merge

      for (let j = 0; j < permissionSets.length; j++) {
        if (j === i) continue;
        const set = permissionSets[j];
        if (!set || typeof set !== 'object') continue;
        const vote = viewAllFieldsVoteOf(set, objectName, fieldName);
        if (!vote) continue;
        const otherName = typeof set.name === 'string' ? set.name : `(permission set ${j})`;
        findings.push({
          severity: 'warning',
          rule: SECURITY_CROSS_SET_FIELD_REOPEN,
          where: `permission set "${hidingName}"`,
          path: `permissions[${i}].fields["${flsKey}"]`,
          message:
            `permission set "${otherName}" holds viewAllFields on ${vote.via}, which votes readable on every field ` +
            `of "${objectName}", so readable: false on '${flsKey}' binds no holder of both sets`,
          hint:
            `Drop viewAllFields from "${otherName}"'s ${vote.via} entry, or give "${otherName}" its own ` +
            `'${flsKey}': { readable: false } row; a field that must stay hidden from everyone without a ` +
            `capability (salary, an ID number) declares requiredPermissions on the field (ADR-0066 D3), plus a ` +
            `maskingRule where a partial value is needed`,
          userTextParams: {
            permissionSet: userTextName(ps, hidingName),
            otherSet: userTextName(set, otherName),
            field: names.field(flsKey),
            object: names.object(objectName),
          },
        });
      }
    }
  }
}

/**
 * Validate the security posture of a stack. Returns findings (empty = clean).
 * `error` findings gate the build in `os compile`; `info` is advisory.
 *
 * `opts.nowMs` injects the clock for the ADR-0091 authoring-time expiry rule
 * (tests); production callers omit it.
 */
export function validateSecurityPosture(stack: AnyRec, opts?: { nowMs?: number }): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  const objects = recordsOf(stack.objects);
  const permissionSets = recordsOf(stack.permissions);
  const userNames = userTextNamesOf(stack);
  // [#18535, ADR-0090 D5 / ADR-0066 D1] The stack's own capability
  // declarations, handed to the anchor predicate as
  // `AnchorBindingContext.declaredCapabilities` — the authoring-time half of
  // the source the runtime reads at boot. A `systemPermissions` token this
  // stack DECLARES is the app's own gate and does not make an `isDefault` set
  // unbindable (the runtime agrees, so the lint and the gate stay one rule);
  // an UNDECLARED token still offends, and the platform floor is applied by
  // the predicate itself, so declaring `manage_users` excuses nothing.
  // No declarations ⇒ `undefined` ⇒ the pre-#17811 verdict verbatim.
  const declaredCapabilities = recordsOf(stack.capabilities).filter(
    (cap) => typeof cap.name === 'string' && cap.name.length > 0,
  );
  const anchorContext: AnchorBindingContext | undefined =
    declaredCapabilities.length > 0 ? { declaredCapabilities } : undefined;

  // ── D1/D4: per-object OWD posture ───────────────────────────────────
  const readOnlyDatasources = readOnlyExternalDatasources(stack);
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj || typeof obj !== 'object') continue;
    const objName = typeof obj.name === 'string' ? obj.name : `(object ${i})`;
    const objPath = `objects[${i}]`;
    const owd = owdOf(obj);

    if (!isSystemObject(obj)) {
      if (owd == null) {
        // [#27472] 'private' is never recommended where it refuses the member:
        //  - a writable external binding whose ownership column no remote row
        //    serves gets `security-external-owner-unmapped`'s two ways out;
        //  - any other external object whose owner anchor is unprovable (a
        //    read-only binding, or one on a datasource that lets no write
        //    through) gets 'public_read': on 'private' a member reads no row
        //    (#27425), whatever the binding's writability. The publish gate
        //    sees no datasources, so there an allowWrites: false datasource
        //    reads as writable; both doors still never say 'private'.
        // [ADR-0153 D4, ADR-0117 D1] A `synced` object, and one whose records
        // would have no owner, take their line from `private-object-posture.ts`:
        // 'private' there is `security-private-no-readable-owner`.
        // Every other object, an external one that declares its owner
        // included, keeps the 'private' recommendation.
        const ownerlessWayOut = owdUnsetWayOutWithoutOwner(obj);
        const ownershipGap = obj.managedBy === 'synced' ? undefined : externalOwnershipGap(obj, readOnlyDatasources);
        findings.push({
          severity: 'error',
          rule: SECURITY_OWD_UNSET,
          where: `object "${objName}"`,
          path: `${objPath}.sharingModel`,
          // [#22161] One verdict sentence and one fix. Why an unset OWD is
          // refused although the runtime fails closed — and the incident shape
          // it guards — is the rule's long-form explanation
          // (`rule-explanations.ts`, `os explain security-owd-unset`).
          message:
            `custom object declares no sharingModel (OWD); the runtime falls back to 'private', ` +
            `but the baseline must be an authored decision`,
          hint: ownershipGap
            ? `${PUBLIC_READ_WRITE_WAY_OUT}, or ` +
              `${declareOwnershipColumnWayOut(ownershipGap.column, ownershipGap.mapped)} ` +
              `and declare sharingModel: ${ownerlessWayOut ? '' : "'private' or "}'public_read'; ` +
              `'controlled_by_parent' for master-detail children`
            : hasUnprovableOwnerAnchor(obj)
              ? READ_ONLY_EXTERNAL_WAY_OUT
              : ownerlessWayOut
                ? ownerlessWayOut
                : `declare sharingModel: 'private' (owner + shares; recommended), 'public_read', ` +
                  `'public_read_write', or 'controlled_by_parent' (master-detail children)`,
        });
      } else if (typeof owd === 'string' && OWD_ALIAS_FIX[owd]) {
        // Reachable ONLY through the unparsed doors (`os lint` on a raw
        // config, `strict: false`, the docs gate, a direct call) — the D4 enum
        // refuses this value on every parsed door before the registry runs.
        // See "## Intake" in this module's docblock (#16109).
        findings.push({
          severity: 'error',
          rule: SECURITY_OWD_ALIAS,
          where: `object "${objName}"`,
          path: `${objPath}.sharingModel`,
          message:
            `sharingModel '${owd}' ${owdAliasProvenance(owd)}; the runtime fails CLOSED to 'private', ` +
            `so this object is NOT ${owd === 'read' ? 'readable' : 'writable'} org-wide`,
          hint: `Replace with the canonical value: sharingModel: '${OWD_ALIAS_FIX[owd]}'.`,
        });
      } else if (typeof owd === 'string' && !(CANONICAL_OWD as readonly string[]).includes(owd)) {
        findings.push({
          severity: 'error',
          rule: SECURITY_OWD_ALIAS,
          where: `object "${objName}"`,
          path: `${objPath}.sharingModel`,
          message:
            `sharingModel '${owd}' is not a canonical OWD value; the runtime fails CLOSED to 'private'.`,
          hint: `Use one of: ${CANONICAL_OWD.join(', ')}.`,
        });
      }
    }

    // ── [ADR-0117 D1] private, with no owner the platform can read ───────
    // A private object needs one. A unit-owned record's owner is its owning
    // unit, which is not one yet, and a record without an `owner_id` column
    // has none. The declared value only: an unset one is `security-owd-unset`
    // above and a non-canonical one is `security-owd-alias`, one finding each.
    // The predicate asks a system object about the unit only.
    //
    // A stored or installed body is not refused by this: it is loaded, and
    // `@objectstack/plugin-sharing` says so at boot from the same predicate.
    if (owd === 'private' && isPrivateObjectWithoutReadableOwner(obj)) {
      findings.push({
        severity: 'error',
        rule: SECURITY_PRIVATE_NO_READABLE_OWNER,
        where: `object "${objName}"`,
        path: `${objPath}.sharingModel`,
        ...privateWithoutOwnerVerdict(obj),
      });
    }

    // ── [#7503] controlled_by_parent with nothing to derive access FROM ──
    // The object says "my access comes from my master" and names no master:
    // no `master_detail` field declared `required: true` (ADR-0055 §1 — since
    // #23100 a non-required `master_detail` and a required `lookup` no longer
    // count). Both runtime halves of ADR-0055 refuse this shape, and neither
    // is a judgement call the linter has to second-guess:
    //   - writes → 422 INVALID_METADATA (`MasterDetailRelationMissingError`,
    //     the #7474 split — a metadata defect, explicitly NOT an access verdict)
    //   - reads  → `computeControlledByParentFilter` returns RLS_DENY_FILTER,
    //     so every read is denied too.
    // So it is `error`, not advisory: it mirrors a hard runtime enforcement
    // point exactly (the ADR-0090 D7 / ADR-0049 criterion at the head of this
    // file), and the defect is a self-contained property of the object document
    // — no per-permission-set nuance to adjudicate, no legitimate reading. The
    // parse refuses the same shape (`ObjectSchema`); this rule is what an
    // UNPARSED intake meets.
    //
    // NOT exempted for system objects, unlike the D1 unset-OWD rule above: the
    // runtime refusal does not exempt them either, and an object declaring a
    // derivation it cannot perform is broken on its own terms, independent of
    // who may author it.
    const cbpCandidates = owd === 'controlled_by_parent' ? cbpMasterCandidates(obj) : undefined;
    if (cbpCandidates && cbpCandidates.length === 0) {
      pushCbpNoRelation(findings, objName, `${objPath}.sharingModel`);
    }

    // ── [#14747 · #23100] controlled_by_parent with TWO OR MORE masters ───
    // The opposite defect to the one above: not zero candidates, but two or
    // more required `master_detail` fields. Until #23100 the runtime did not
    // refuse this — it PICKED the first by field declaration order, so moving
    // a field up or down a schema file silently repointed the record-level
    // security of every row (#14747), and this rule was the only place the
    // tie could surface. Ruling B (ADR-0055 §1: exactly one) made the runtime
    // derive NO master from two, so the shape now meets the same refusal as
    // the rule above — every read denied, every write refused — and this rule
    // mirrors it. Kept a separate id because the remedy differs: not "add a
    // master" but "keep one".
    //
    // NOT exempted for system objects, for the same reason the rule above is
    // not: the ambiguity is a property of the document, independent of who may
    // author it.
    if (cbpCandidates && cbpCandidates.length > 1) {
      pushCbpAmbiguousRelation(findings, objName, `${objPath}.fields`, cbpCandidates);
    }
  }

  // ── [#23210] the same two rules, on an object's MERGED field set ─────
  // An `objectExtensions` entry of this stack merges into its target at boot,
  // so an object that passes above as declared can run with two required
  // master_detail fields, or none. See {@link pushExtensionMergedCbpFindings}.
  pushExtensionMergedCbpFindings(findings, stack);

  // ── [ADR-0055 §3 amendment · ruling 6398566164] an owner-keyed update ──
  // ── policy on a detail that has not opted in ───────────────────────────
  // A `controlled_by_parent` detail's by-id write passes the master gate
  // (step 2.8) only with EDIT access on the master, and the detail's own
  // row-level policies compose AND with it (step 2.7). So an `update` policy
  // keyed on the caller — `owner_id == current_user.id` — can only NARROW the
  // callers who may edit the master to the row's owner; it never admits an
  // owner who merely reads the master, which is what such a policy is written
  // to do. The opt-in `sharing.controlledByParent.ownerMayEdit: true` is what
  // changes the gate's answer (the owner of a row updates it by id with read
  // on the master); this arm flags the policy on a detail that has not
  // declared it. Advisory `warning`, not `error`: a narrowing can be meant
  // (only the owner among the master's editors), and no runtime door refuses
  // the shape — the write is refused per row, by the master gate, as it was.
  //
  // [#26591] The opt-in admits ONE column: the stored row's `owner_id`, and
  // only on a detail that carries it (`resolveCbpRelation` resolves it `false`
  // otherwise). So the arm prescribes it only for a predicate keying the
  // caller on `owner_id` there; a predicate keyed only on another user field
  // (`owner == current_user.id`), or on an `owner_id` the detail lacks, is
  // flagged whether or not the detail opted in, with the remedy that works —
  // key the accountable person on `owner_id` — and ⛔ never with the opt-in.
  //
  // [ADR-0055 §3 as amended for #33250 · ruling A+] A detail that declares
  // `sharing.controlledByParent.writeRequiresMasterRead: true` asks READ on
  // the master for every write, so a caller-keyed update policy on it is no
  // longer a narrowing of master editors: it decides among everyone who reads
  // the master, as authored, keyed on `owner_id` or on any other user field.
  // The arm stands down on such a detail, both of its branches.
  //
  // Judged on the detail the policy names, as declared in THIS stack, and
  // only where its master resolves (an object that derives no master is
  // refused whole by the two rules above). A wildcard policy names no detail.
  // The opt-in is read through the spec's one reader, raw or parsed, so the
  // unparsed doors (`os lint` on a raw config) read it as the parse does.
  const cbpDetails = new Map<
    string,
    { optedIn: boolean; masterReadSuffices: boolean; ownerColumn: boolean; masterField: string }
  >();
  for (const obj of objects) {
    if (!obj || typeof obj !== 'object' || typeof obj.name !== 'string') continue;
    if (owdOf(obj) !== 'controlled_by_parent') continue;
    const rel = resolveCbpRelation(obj);
    if (!rel) continue;
    cbpDetails.set(obj.name, {
      optedIn: controlledByParentOwnerMayEdit(obj),
      masterReadSuffices: controlledByParentWriteRequiresMasterRead(obj),
      ownerColumn: carriesCbpOwnerColumn(obj),
      masterField: rel.field,
    });
  }
  if (cbpDetails.size > 0) {
    for (let i = 0; i < permissionSets.length; i++) {
      const ps = permissionSets[i];
      if (!ps || typeof ps !== 'object') continue;
      const psName = typeof ps.name === 'string' ? ps.name : `(permission set ${i})`;
      // [ADR-0055 §3] `security-controlled-by-parent-master-reference-hidden`:
      // the set's `readable: false` on the master reference of a detail above.
      // A write of the detail is decided by the master that reference names,
      // read from the stored row whatever the writer may read, so the hidden
      // field still decides the holder's write, and a holder refused there is
      // told only the rule, with no master named. Read as the field merges
      // read the entry (an omitted `readable` is `true`). The set's own mask
      // binds beside any object-wide bit it holds (the field-axis split,
      // ruling of record 6912661484: View All and Modify All cast no field
      // vote, and a set's own row beats its own `viewAllFields`), so the
      // reference is hidden and this rule speaks.
      // `warning`: hiding the reference is legal, and no door refuses it.
      const flsEntries = ps.fields && typeof ps.fields === 'object' ? (ps.fields as AnyRec) : {};
      for (const [flsKey, flsEntry] of Object.entries(flsEntries)) {
        if (!flsEntry || typeof flsEntry !== 'object' || (flsEntry as AnyRec).readable !== false) continue;
        const dot = flsKey.indexOf('.');
        if (dot <= 0) continue; // unqualified: `security-fls-unqualified-key`
        const detailName = flsKey.slice(0, dot);
        const detail = cbpDetails.get(detailName);
        if (!detail || flsKey.slice(dot + 1) !== detail.masterField) continue;
        pushCbpMasterReferenceHidden(findings, psName, `permissions[${i}].fields["${flsKey}"]`, flsKey, {
          permissionSet: userTextName(ps, psName),
          field: userNames.field(flsKey),
        });
      }
      const policies = recordsOf(ps.rowLevelSecurity);
      for (let j = 0; j < policies.length; j++) {
        const policy = policies[j];
        if (!policy || typeof policy !== 'object' || policy.enabled === false) continue;
        const detailName = policy.object;
        const detail = typeof detailName === 'string' ? cbpDetails.get(detailName) : undefined;
        if (typeof detailName !== 'string' || !detail) continue;
        if (!UPDATE_CLASS_RLS_OPERATIONS.has(String(policy.operation ?? ''))) continue;
        // [#33250] Read on the master is the master question: the policy decides as authored.
        if (detail.masterReadSuffices) continue;
        const policyName = typeof policy.name === 'string' ? policy.name : `(policy ${j})`;
        for (const predicate of ['using', 'check'] as const) {
          const fields = callerIdentityKeyedFields(policy[predicate]);
          if (fields.length === 0) continue;
          const path = `permissions[${i}].rowLevelSecurity[${j}].${predicate}`;
          // The opt-in admits the caller this predicate names only through
          // `owner_id`, on a detail that carries it.
          const admittable = detail.ownerColumn && fields.includes(CBP_OWNER_COLUMN);
          if (admittable && detail.optedIn) continue;
          const shown: CbpPolicyShownNames = {
            permissionSet: userTextName(ps, psName),
            policy: userTextName(policy, policyName),
            object: userNames.object(detailName),
          };
          if (admittable) pushCbpOwnerPolicyWithoutOptIn(findings, psName, path, policyName, detailName, fields, shown);
          else pushCbpCallerPolicyOffOwnerColumn(findings, psName, path, policyName, detailName, fields, detail, shown);
        }
      }
    }
  }

  // ── [ADR-0058 D4] a caller-keyed update policy that declares no check ──
  // When no applicable policy for an update declares `check`, each applicable
  // policy's `using` stands in as its check, OR-combined, and the platform's
  // ownership floor (`owner_only_writes`, `created_by == current_user.id`)
  // takes part where the write's pre-image gate kept it (plugin-security
  // `writeCheckPolicies`, rule 3; `rls.zod.ts` `check`). So a USING-only
  // `update` / `all` policy keyed on another caller column (`owner_id`, an
  // assignee) admits a new row its creator writes as well as one its keyed
  // user writes. That is the published composition; this arm states it where
  // the policy is authored. Advisory `info`: the composition is correct as
  // published and nothing refuses the shape; `--strict` promotes warnings,
  // never an `info`, on `os lint` and `os validate` alike (ruling of record
  // 6787890900).
  //
  // Judged per policy, as declared: whether a sibling policy declares `check`
  // for a given caller depends on the sets and positions that caller holds,
  // which an authored stack does not settle. The caller columns are read by
  // the owner arm's recogniser above (`callerIdentityKeyedFields`), never a
  // second one; a blank `check` declares nothing, as the runtime reads it.
  for (let i = 0; i < permissionSets.length; i++) {
    const ps = permissionSets[i];
    if (!ps || typeof ps !== 'object') continue;
    const psName = typeof ps.name === 'string' ? ps.name : `(permission set ${i})`;
    const policies = recordsOf(ps.rowLevelSecurity);
    for (let j = 0; j < policies.length; j++) {
      const policy = policies[j];
      if (!policy || typeof policy !== 'object' || policy.enabled === false) continue;
      const operation = String(policy.operation ?? '');
      if (!UPDATE_CLASS_RLS_OPERATIONS.has(operation)) continue;
      if (typeof policy.check === 'string' && policy.check.trim() !== '') continue;
      const fields = callerIdentityKeyedFields(policy.using).filter((f) => f !== OWNERSHIP_FLOOR_COLUMN);
      if (fields.length === 0) continue;
      const policyName = typeof policy.name === 'string' ? policy.name : `(policy ${j})`;
      pushUpdatePolicyNoCheck(
        findings,
        psName,
        `permissions[${i}].rowLevelSecurity[${j}].check`,
        policyName,
        operation,
        fields,
        { permissionSet: userTextName(ps, psName), policy: userTextName(policy, policyName) },
      );
    }
  }

  // [#16108] The object graph, for the FLS field-existence rule below. Built
  // ONCE here rather than per permission set: `indexObjectGraph` walks every
  // object's whole field map, and a stack with N sets would otherwise pay for
  // that walk N times to answer the same question.
  //
  // ⚠️ This is the SHARED index every field-existence rule in this package
  // resolves through (`object-graph.ts`), not a second field-set reader written
  // for this rule — the three skips it encodes (an object this stack does not
  // define, an object with no readable field map, registry-injected system
  // columns) are exactly the three this rule must take, and re-deriving them
  // here would be the drift that module exists to prevent.
  //
  // [#30303] …indexed over the objects as the registry SERVES them
  // (`objectsAsServed`): with every `objectExtensions` entry that extends one
  // folded in, a sibling body's included, through the same fold the
  // controlled-by-parent merge above reads. The runtime evaluator matches a
  // key against the served object's columns, so a key naming a field an
  // extension adds is a key that enforces; read against the declaration
  // alone, it was refused, and an app package could grant no access to a
  // field its module package adds. A field no body declares or extends is
  // still unknown, and the three skips are unchanged.
  const flsGraph: ObjectGraph = indexObjectGraph({ objects: objectsAsServed(stack).objects });

  // ── ADR-0066 / D5/D9: permission-set posture ─────────────────────────
  for (let i = 0; i < permissionSets.length; i++) {
    const ps = permissionSets[i];
    if (!ps || typeof ps !== 'object') continue;
    const psName = typeof ps.name === 'string' ? ps.name : `(permission set ${i})`;
    const psPath = `permissions[${i}]`;
    const objectsMap = (ps.objects && typeof ps.objects === 'object' ? ps.objects : {}) as AnyRec;

    // [#19 / permission zoo audit] FLS keys MUST be `<object>.<field>`
    // qualified. The runtime evaluator matches keys by object prefix
    // (`getFieldPermissions`: `key.startsWith(objectName + '.')`), so a bare
    // `budget` key matches NOTHING — the declared masking silently never
    // enforces (the worst declared-≠-enforced class, ADR-0049). The showcase
    // itself shipped this bug for months.
    //
    // [#23549] "Qualified" means a NON-EMPTY object part before the first '.',
    // not merely "contains a '.'". A key whose object part is empty
    // (`'.full_name'`, `'.'`, `'..x'`, `'.x.y'`) names no object, and no object
    // can be named by the empty string — `ObjectSchema.name` is
    // `/^[a-z_][a-z0-9_]*$/` — so it fails the evaluator's prefix match exactly
    // as a bare key does. The guard used to skip it for containing a '.', and
    // the unknown-field rule below read its empty head as another package's
    // object (its skip 1), so it passed both and the mask never enforced. It is
    // judged HERE, under this id, because this is the same defect: the id, the
    // runtime consequence and the remedy (qualify the key with its object) all
    // fit, so a consumer acting on the id has no second branch to take (the
    // charter's test for a new id). The rule below skips it, so each key earns
    // one finding.
    const flsMap = (ps.fields && typeof ps.fields === 'object' ? ps.fields : {}) as AnyRec;
    for (const flsKey of Object.keys(flsMap)) {
      const dot = flsKey.indexOf('.');
      if (dot > 0) continue; // a non-empty object part — judged by the rule below
      // dot < 0 is the bare key, dot === 0 the empty object part. For the
      // latter the hint's example keeps the remainder as the field only when it
      // is one plain segment: for `'.'`, `'..x'` or `'.x.y'` that example would
      // itself be refused by the rule below, and a remedy followed literally
      // must not lead to the next refusal.
      const remainder = flsKey.slice(dot + 1);
      const emptyObjectExample =
        remainder.length > 0 && !remainder.includes('.') ? `, e.g. 'crm_opportunity.${remainder}'` : '';
      findings.push({
        severity: 'error',
        rule: SECURITY_FLS_UNQUALIFIED_KEY,
        where: `permission set "${psName}"`,
        path: `${psPath}.fields["${flsKey}"]`,
        message:
          dot < 0
            ? `field-permission key '${flsKey}' is not object-qualified — the runtime matches FLS keys ` +
              `by '<object>.<field>' prefix, so a bare key is silently IGNORED and the declared masking never enforces.`
            : `field-permission key '${flsKey}' is not object-qualified — its object part (before the first '.') is ` +
              `empty, so the key matches no object, is silently IGNORED, and the declared masking never enforces.`,
        hint:
          dot < 0
            ? `Qualify the key with its object, e.g. 'crm_opportunity.${flsKey}': { readable: true, editable: false }.`
            : `Name the object before the '.': FLS keys take the '<object>.<field>' form${emptyObjectExample}.`,
      });
    }

    // [#16108] …and the OTHER half of the same failure: a key that IS
    // object-qualified but names a field the object does not have.
    //
    // Deliberately a SECOND rule beside `security-fls-unqualified-key` rather
    // than a widening of it. That rule's own id says *unqualified*, and it is
    // correct inside that scope; the two defects have different prescriptions
    // (add the object prefix / fix the field name) and an author who suppresses
    // one must not thereby suppress the other. Two ids, two messages, two
    // loops over the same map, with disjoint guards.
    //
    // The runtime consequence is IDENTICAL, and it is the fail-OPEN direction.
    // `PermissionEvaluator.getFieldPermissions` keeps a key only when
    // `key.startsWith(`${objectName}.`)` and then reads the remainder as a
    // column name (`key.substring(objectName.length + 1)`), so a remainder no
    // column answers to contributes nothing to the merged map: the entry the
    // author wrote to MASK a field masks nothing, and the field stays exactly
    // as readable and as editable as the object-level grant leaves it. Silent
    // at author time, silent at runtime, and — unlike the bare key — it LOOKS
    // right in review. It is what a field rename leaves behind, which is why
    // it accumulates rather than being caught once.
    //
    // Splitting on the FIRST dot mirrors that evaluator exactly, because an
    // object name cannot contain one: `ObjectSchema.name` is
    // `/^[a-z_][a-z0-9_]*$/`. So for any key the evaluator would attribute to
    // object O, the head here IS O — and a key with more dots still
    // (`crm_account.owner.name`) is judged on the whole remainder, which is
    // also what the evaluator looks up: FLS keys address columns, never joins.
    //
    // `error`, on the inverse of the usual ADR-0049 argument and the same one
    // `security-cbp-ambiguous-relation` above makes: there is no runtime
    // refusal to mirror BECAUSE the runtime does not refuse — it silently
    // ignores the key — so author time is the only place this can ever
    // surface. It meets the same admissibility bar: decidable from the
    // documents in front of the linter, no per-permission-set nuance to
    // adjudicate, and no legitimate reading (a key that can never match is not
    // an author saying which field they meant).
    //
    // The three skips are the graph's, not this rule's, and each is the
    // difference between a finding and a false one (ADR-0072 D1): an object
    // this stack does not define may be another installed package's; an object
    // with no readable field map (ADR-0015 `external`, an introspected
    // datasource) resolves its columns at runtime; and a registry-injected
    // system column (`created_at`, `owner_id` where ownership provides one) is
    // real and addressable while appearing in no authored `fields`.
    for (const flsKey of Object.keys(flsMap)) {
      const dot = flsKey.indexOf('.');
      // dot < 0 is the bare key and dot === 0 the empty object part (#23549):
      // both are unqualified, judged by the rule above. Without the second
      // half the empty head would reach skip 1 below and be read as another
      // package's object — the silence that let `'.full_name'` through.
      if (dot <= 0) continue;
      const flsObject = flsKey.slice(0, dot);
      const flsField = flsKey.slice(dot + 1);
      if (!flsGraph.has(flsObject)) continue; // skip 1: not this stack's object
      const surface = flsGraph.get(flsObject);
      if (!surface) continue; // skip 2: no readable field map
      if (surface.names.has(flsField) || surface.injected.has(flsField)) continue; // resolves (skip 3 included)

      // [#16108] The EMPTY remainder (`'crm_account.'`) is the same defect and
      // is reported by this rule, not deferred to the schema.
      //
      // ⚠️ An earlier revision skipped it with the comment "a shape the schema
      // owns". That was FALSE, and measured to be: `PermissionSetSchema.fields`
      // is `z.record(z.string(), FieldPermissionSchema)`
      // (`packages/spec/src/security/permission.zod.ts`) — a bare `z.string()`
      // key with no `.regex`, and that file carries no `refine`/`superRefine`
      // at all — and this loop is the only reader of permission-set `fields`
      // keys in this package. So nothing anywhere reported it, while at runtime
      // it passes `startsWith('crm_account.')` and resolves to the empty column
      // name, matching no column: the same fail-open this rule exists to close.
      // ⛔ A comment crediting coverage to a component that has none is how a
      // real gap gets recorded as handled — the accounting trap this card's own
      // downstream note is about, one level in.
      //
      // It is judged HERE, after the two object skips, and deliberately not
      // before them. An empty field name is in fact unmatchable independently
      // of the object — `FieldSchema.name` is `/^[a-z_][a-z0-9_]*$/`, so no
      // object of any package can declare one — but hoisting the check above
      // skip 1 would start this rule judging keys whose OBJECT half it cannot
      // resolve, which is exactly the disposition a mis-cased object name is
      // deliberately left to. One story, one guard order: the object must be
      // visible before the key is judged. `'no_such_object.'` therefore falls
      // to skip 1, like every other key naming an object this stack does not
      // define. (An EMPTY object half — `'.description'` — never reaches this
      // loop: no package can declare it, so it is the unqualified-key rule's,
      // #23549.)
      const emptyField = flsField.length === 0;

      // [#22161] The `fix:` line names the nearest column the key could have
      // meant (a declared field or a registry-injected one, the two sets the
      // resolution above accepts), not the object's field list: a list of up
      // to twelve names does not fit one line, and the nearest name is what a
      // renamed or mistyped key needs.
      const nearest = emptyField ? undefined : nearestName(flsField, [...surface.names, ...surface.injected.keys()]);
      const wrote = emptyField
        ? `field-permission key '${flsKey}' names NO field — everything after the '${flsObject}.' prefix is empty`
        : `field-permission key '${flsKey}' is object-qualified but "${flsObject}" declares no field '${flsField}'`;
      findings.push({
        severity: 'error',
        rule: SECURITY_FLS_UNKNOWN_FIELD,
        where: `permission set "${psName}"`,
        path: `${psPath}.fields["${flsKey}"]`,
        // [#22161] One verdict sentence; how the runtime resolves an FLS key,
        // and why this shape survives review, are this id's `os explain` entry.
        message: `${wrote}, so the key matches nothing and the masking it declares never enforces`,
        // [#22161] One remedy line; that an entry which cannot match is no
        // protection, and what a field rename did to the mask, are this id's
        // `os explain` entry.
        hint:
          `Point the key at a field "${flsObject}" declares` +
          (nearest ? ` ('${flsObject}.${nearest}' is the nearest)` : '') +
          `, or delete the entry if the field is gone`,
      });
    }

    // [#25575] `allowDelete: false` beside `modifyAllRecords: true`. Modify All
    // is the write bypass for edit, delete and transfer, so the evaluator
    // grants delete and never reads the false. The schema refuses the pair, so
    // on a parsed door this arm never sees it (`ObjectPermissionSchema` refuses
    // an authored false and writes `true` into an omitted key). It reaches the
    // unparsed doors, as `security-owd-alias` does: `os lint` on a raw
    // object-literal config, and a direct call of this exported function.
    for (const [objName, entry] of Object.entries(objectsMap)) {
      if (!entry || typeof entry !== 'object') continue;
      const grant = entry as AnyRec;
      if (grant.modifyAllRecords !== true || grant.allowDelete !== false) continue;
      findings.push({
        severity: 'error',
        rule: SECURITY_MODIFY_ALL_DELETE_WITHHELD,
        where: `permission set "${psName}"`,
        path: `${psPath}.objects.${objName}.allowDelete`,
        message:
          `objects.${objName} sets allowDelete: false beside modifyAllRecords: true, and Modify All ` +
          `includes delete, so the holder can still delete every record`,
        hint:
          `Delete allowDelete if Modify All is meant; to edit every record but delete none, remove ` +
          `modifyAllRecords and grant the edit with a criteria sharing rule (accessLevel: 'edit')`,
      });
    }

    // [Field-axis split, ruling of record 6912661484, letter A; L2 record
    // 7063858938] `viewAllFields` on the wildcard is the field half of the
    // same superuser: a read vote on every field of every object, other
    // packages' objects included, so another package's `readable: false`
    // binds no holder of this set. Read like the two record bits, at the same
    // tier. `error`, as for them: the organization boundary refuses to
    // distribute such a set (`delegated-admin-gate.ts`, condition (a), reads
    // the three bits alike), and the key is in no release yet, so no stack a
    // released version accepted stops building.
    const wildcard = objectsMap['*'] as AnyRec | undefined;
    const recordBypass = !!wildcard && (wildcard.viewAllRecords === true || wildcard.modifyAllRecords === true);
    const fieldBypass = !!wildcard && wildcard.viewAllFields === true;
    if (recordBypass || fieldBypass) {
      const bits = [...(recordBypass ? ['viewAllRecords', 'modifyAllRecords'] : []), ...(fieldBypass ? ['viewAllFields'] : [])];
      findings.push({
        severity: 'error',
        rule: SECURITY_WILDCARD_VAMA,
        where: `permission set "${psName}"`,
        path: `${psPath}.objects.*`,
        message: recordBypass
          ? `'*' wildcard carrying View All / Modify All Data — a package-authored superuser. ` +
            `Only the platform's own admin set may combine the wildcard with VAMA (ADR-0066).`
          : `'*' wildcard carrying viewAllFields — a package-authored read of every field of every object, ` +
            `other packages' objects included. Only the platform's own admin set may carry it on the wildcard (ADR-0066).`,
        // [#22161] One remedy line; where an app-level admin set belongs
        // (ADR-0090 D9) is this id's `os explain` entry.
        hint: `Enumerate the objects this set really needs, or drop ${bits.join('/')} from the '*' entry`,
      });
    }

    // D5: an isDefault set is a SUGGESTED binding to the `everyone` anchor —
    // hold it to the anchor tier at author time (the runtime gate enforces the
    // same predicate at bind time; this moves the failure to the author).
    // Scope: `isDefault: true` is the only declarable suggestion, and it names
    // `everyone` alone. No door binds a set to `guest` until ADR-0138 D3 item
    // 5's bind door is built (an administrator's act, never a package's), so
    // no `guest` binding exists for a package-time linter to see (#16110).
    if (ps.isDefault === true) {
      const offending = describeAnchorForbiddenBits(ps, 'everyone', anchorContext);
      if (offending) {
        findings.push({
          severity: 'error',
          rule: SECURITY_ANCHOR_HIGH_PRIVILEGE,
          where: `permission set "${psName}"`,
          path: `${psPath}.isDefault`,
          message:
            `isDefault:true suggests binding this set to the 'everyone' audience anchor, but it ` +
            `carries ${offending} — the runtime will refuse the binding (ADR-0090 D5/D9).`,
          hint:
            `Split the powerful bits into a separate set granted through ordinary positions, and ` +
            `keep the everyone-suggested set low-privilege.`,
        });
      }
    }
  }

  pushCrossSetFieldReopen(findings, stack, permissionSets, flsGraph);
  // [#46075] A set hides a field an action its holders can run names: in the
  // handler (warning), or in a position that withholds the action (note).
  pushActionHiddenFieldFindings(findings, stack, permissionSets, flsGraph);

  // ── D3 (`security-role-word`) lives in `validateSecurityRoleWord` below ──
  // [#8310] Extracted into its own registry entry when the rest of this block
  // crossed onto the runtime publish surface. The rule judges six collections
  // (objects — names, fields, actions —, permission sets, positions, apps,
  // books), and at that moment the per-write snapshot neither carried nor
  // mapped `positions` / `apps` — so it crossed that wall WHOLE or stayed
  // behind (#7220), and it stayed behind. Keeping it inside this function
  // would have wired it for a strict subset of its collections the moment this
  // block's `runtimeTypes` widened: a door that refuses a permission set named
  // `role_manager` while a position named `sales_role` walks through — the
  // exact split the registry's #7220 pin refuses to build.
  // [commit a227afa41] It has since crossed, whole, on its own entry — the two write
  // types are mapped and all five are declared there. The two entries remain
  // separate: that is what let each cross on its own evidence.

  // ── Book audience → permission-set reference must resolve ────────────
  // A `{ permissionSet }` book audience names a set the reader must hold
  // (ADR-0046 §6.7). The runtime fails CLOSED on an unknown name (nobody
  // holds it → nobody reads the book), so a typo is not a leak — but it IS
  // the "why can nobody see the Admin Guide" support class, and packages
  // should gate their books on their own sets (ADR-0090 D9 / ADR-0086
  // provenance). Advisory: an environment-authored book may legitimately
  // reference an installed package's set that is not in THIS stack.
  const stackSetNames = new Set(
    permissionSets
      .map((ps) => (typeof ps.name === 'string' ? ps.name : undefined))
      .filter((n): n is string => !!n),
  );
  for (const [i, book] of recordsOf(stack.books).entries()) {
    const audience = (book as AnyRec).audience;
    if (!audience || typeof audience !== 'object') continue;
    const setName = (audience as AnyRec).permissionSet;
    if (typeof setName !== 'string' || setName.length === 0) continue;
    if (!stackSetNames.has(setName)) {
      findings.push({
        severity: 'warning',
        rule: SECURITY_BOOK_AUDIENCE_UNKNOWN_SET,
        where: `book "${String(book.name ?? i)}"`,
        path: `books[${i}].audience.permissionSet`,
        message:
          `book audience references permission set "${setName}", which this stack does not declare. ` +
          `The runtime fails closed — no holder means NO reader can open the book.`,
        hint:
          `Gate the book on one of this package's own permission sets (ADR-0090 D9, e.g. its admin set), ` +
          `or fix the typo. Ignore if the set is intentionally provided by another installed package.`,
        // The set is undeclared here, so it has no stored label: its API name.
        userTextParams: { book: userTextName(book, String(book.name ?? i)), permissionSet: setName },
      });
    }
  }

  // ── Admin-intent mismatch: private object, plain read, no depth ──────
  // An object whose baseline is private (explicit or D1-defaulted) where a set
  // grants allowRead with neither readScope nor viewAllRecords: every reader
  // sees ONLY their own records. Legitimate (personal to-dos) often enough
  // that this stays `info` — but it is the #1 "why can't 李四 see the data"
  // support class, so say it out loud at author time. An object without a
  // readable owner is `security-private-no-readable-owner`'s, not this one's.
  const privateObjects = new Set(
    objects
      .filter((o) => o && typeof o === 'object' && !isSystemObject(o))
      .filter((o) => {
        const owd = owdOf(o);
        return (owd == null || owd === 'private') && !isPrivateObjectWithoutReadableOwner(o);
      })
      .map((o) => String(o.name ?? '')),
  );
  // The hint offers only the scopes this stack can compile. `defineStack`
  // refuses a hierarchy scope (`own_and_reports` / `unit` / `unit_and_below`,
  // `findHierarchyScopeGrants`) unless `requires` names `hierarchy-security`
  // (ADR-0057), the enterprise capability — so read the same declaration here
  // and, without it, name the requirement beside those scopes instead of
  // offering them bare. A stack with no `requires` (the runtime metadata
  // door hands none) gets the requirement named too.
  const hierarchyScopesCompile =
    Array.isArray(stack.requires) && (stack.requires as unknown[]).includes('hierarchy-security');
  if (privateObjects.size > 0) {
    for (let i = 0; i < permissionSets.length; i++) {
      const ps = permissionSets[i];
      if (!ps || typeof ps !== 'object') continue;
      const psName = typeof ps.name === 'string' ? ps.name : `(permission set ${i})`;
      const objectsMap = (ps.objects && typeof ps.objects === 'object' ? ps.objects : {}) as AnyRec;
      for (const [objName, rawPerm] of Object.entries(objectsMap)) {
        if (!privateObjects.has(objName)) continue;
        const p = (rawPerm ?? {}) as AnyRec;
        if (p.allowRead === true && p.readScope == null && p.viewAllRecords !== true) {
          findings.push({
            severity: 'info',
            rule: SECURITY_PRIVATE_NO_READSCOPE,
            where: `permission set "${psName}"`,
            path: `permissions[${i}].objects.${objName}.readScope`,
            message:
              `"${objName}" is private (OWD) and this set grants allowRead without a readScope — ` +
              `holders see ONLY records they own (plus explicit shares).`,
            hint: hierarchyScopesCompile
              ? `If that is intended (personal data), ignore this. Otherwise add readScope: ` +
                `'own_and_reports' | 'unit' | 'unit_and_below' | 'company' | 'org', or widen the object's sharingModel.`
              : `If that is intended (personal data), ignore this. Otherwise add readScope: ` +
                `'company' | 'org', or widen the object's sharingModel. Scopes 'own_and_reports', 'unit' and 'unit_and_below' ` +
                `need requires: ['hierarchy-security'], which @objectstack/security-enterprise provides.`,
            userTextParams: { permissionSet: userTextName(ps, psName), object: userNames.object(objName) },
          });
        }
      }
    }
  }

  // ── [ADR-0117 D6] the record scope `company` where no record names one ──
  // The scope goes by `owning_company_id`, which only an object whose records
  // have an owning person carries, and a federated object's remote table does
  // not. There it adds nothing once the organization has a second company, and
  // no door refuses it. An object another package provides is not in this stack,
  // so nothing is said of it.
  const withoutCompany = new Set(
    objects
      .filter((o) => o && typeof o === 'object' && typeof o.name === 'string')
      .filter((o) => resolveInjectedColumnProvenance(o, SystemFieldName.OWNING_COMPANY_ID) !== 'injected-provisioned')
      .map((o) => String(o.name)),
  );
  for (let i = 0; i < permissionSets.length; i++) {
    const ps = permissionSets[i];
    if (!ps || typeof ps !== 'object') continue;
    const psName = typeof ps.name === 'string' ? ps.name : `(permission set ${i})`;
    const objectsMap = (ps.objects && typeof ps.objects === 'object' ? ps.objects : {}) as AnyRec;
    for (const [objName, rawPerm] of Object.entries(objectsMap)) {
      if (!withoutCompany.has(objName)) continue;
      const p = (rawPerm ?? {}) as AnyRec;
      const key = p.readScope === 'company' ? 'readScope' : p.writeScope === 'company' ? 'writeScope' : undefined;
      if (!key) continue;
      findings.push({
        severity: 'warning',
        rule: SECURITY_COMPANY_SCOPE_NO_COMPANY,
        where: `permission set "${psName}"`,
        path: `permissions[${i}].objects.${objName}.${key}`,
        message:
          `${key}: 'company' has no effect on "${objName}": its records name no company, because they have no ` +
          `owning person or are held in another system.`,
        hint:
          `If the records belong to people, declare ownership: 'user' on "${objName}". If they have an owner in ` +
          `another system, use 'org' to reach every record, or a sharing rule for some of them. Else remove ${key}.`,
        userTextParams: { permissionSet: userTextName(ps, psName), object: userNames.object(objName) },
      });
    }
  }

  // ── ADR-0055: master-detail DETAIL object with no object-level CRUD ───
  // A master-detail CHILD derives its RECORD-level scope from the master
  // (`controlled_by_parent`) — but that is gate ②. Object-level CRUD is a
  // SEPARATE gate ① (`checkObjectPermission`) that is NEVER derived: a set that
  // lists the parent but forgets the child denies role-bound non-admin users a
  // 403 *before* the parent-derived access is ever consulted, surfacing as the
  // silent "can't fill in / can't submit the subtable" trap (framework#2700,
  // downstream os-tianshun-mtc#43). Statically detectable: a detail (has a
  // master_detail field, or — #22212 — is `controlled_by_parent` and resolves
  // its master the way the runtime does: its one required master_detail,
  // ADR-0055 §1) that NO authored permission set grants.
  //
  // Advisory `warning` — it does not gate the build. Two deliberate silences
  // keep the false-positive rate near zero: (a) if the package authors no
  // permission sets there is nothing to compare against, and (b) a package-
  // declared `'*'` wildcard grant is treated as covering every object (a broad
  // grant is an explicit choice — suppress rather than cry wolf). The residual
  // per-set gap (one role grants it, another forgets it) is intentionally out
  // of scope (issue #2700); the platform's own default admin set lives outside
  // the linted stack, so it never masks a package that forgot the child here.
  if (permissionSets.length > 0) {
    const wildcardGrantsAll = permissionSets.some((ps) =>
      grantsObjectAccess(((ps.objects as AnyRec | undefined)?.['*'] ?? {}) as AnyRec),
    );
    if (!wildcardGrantsAll) {
      const grantedObjects = new Set<string>();
      for (const ps of permissionSets) {
        const objectsMap = (ps.objects && typeof ps.objects === 'object' ? ps.objects : {}) as AnyRec;
        for (const [objName, rawPerm] of Object.entries(objectsMap)) {
          if (objName === '*') continue;
          if (grantsObjectAccess((rawPerm ?? {}) as AnyRec)) grantedObjects.add(objName);
        }
      }
      for (let i = 0; i < objects.length; i++) {
        const obj = objects[i];
        if (!obj || typeof obj !== 'object' || isSystemObject(obj)) continue;
        const objName = typeof obj.name === 'string' ? obj.name : '';
        if (!objName || grantedObjects.has(objName)) continue;
        // [#22212] The runtime's parent, not only a master_detail field.
        const md = derivedAccessParent(obj);
        if (!md) continue;
        const parentText = md.parent ? ` → "${md.parent}"` : '';
        findings.push({
          severity: 'warning',
          rule: SECURITY_MASTER_DETAIL_UNGRANTED,
          where: `object "${objName}"`,
          path: `objects[${i}].fields.${md.name}`,
          // [#22161] One verdict sentence; why object-level CRUD is never
          // derived from the master is this id's `os explain` entry.
          message:
            `detail object "${objName}" (${md.type} "${md.name}"${parentText}) has no object-level ` +
            `CRUD grant in any permission set, so non-admin users are denied it (403)`,
          // [#22161] One remedy line; the sys_* / isSystem alternative for a
          // table no role touches is this id's `os explain` entry.
          hint:
            `Grant it where its master${md.parent ? ` "${md.parent}"` : ''} is granted: ` +
            `permissions[i].objects.${objName} = { allowRead: true, allowCreate: true, allowEdit: true }`,
          userTextParams: { object: userNames.object(objName), master: md.parent ? userNames.object(md.parent) : '' },
        });
      }
    }
  }

  // ── ADR-0091: authored grant rows (seed data) — lifecycle sanity ──────
  // Grant assignments authored as seed data on the two user-grant tables.
  // Both rules mirror runtime enforcement (D2 resolution-time filtering; the
  // D3 delegation gate), per the ADR-0049 "no advisory security" discipline:
  // the lint moves the failure from silent-dead-grant to author-time fix-it.
  // The two rules deliberately do NOT share one object scope: D2 covers both
  // grant tables (`valid_until` is declared and resolution-enforced on both),
  // while D3 is scoped to `sys_user_position` only — `delegated_from` was
  // RETIRED from `sys_user_permission_set` (#9730, maintainer ruling
  // 2026-08-18, ADR-0049 enforce-or-remove: the runtime delegation gate is
  // structurally scoped to the position table, so on the permission-set table
  // this rule was the column's ONLY enforcement — authoring-advisory security
  // on a column no runtime consumer read). A seed row that still carries the
  // key there is refused by the engine's schema preflight (400 INVALID_FIELD)
  // as an undeclared field, which is louder and located; linting the retired
  // key here again would imply the column still exists.
  const GRANT_SEED_OBJECTS = new Set(['sys_user_position', 'sys_user_permission_set']);
  const DELEGATION_SEED_OBJECTS = new Set(['sys_user_position']);
  const nowMs = opts?.nowMs ?? Date.now();
  for (const [i, seed] of recordsOf(stack.data).entries()) {
    const seedObject = typeof seed.object === 'string' ? seed.object : '';
    if (!GRANT_SEED_OBJECTS.has(seedObject)) continue;
    const records = Array.isArray(seed.records) ? (seed.records as AnyRec[]) : [];
    for (let j = 0; j < records.length; j++) {
      const rec = (records[j] ?? {}) as AnyRec;
      const where = `seed "${seedObject}" record #${j}`;

      // D2: a valid_until already in the past (or unparseable) at authoring
      // time is a grant that will NEVER resolve — dead on arrival, fail-closed.
      const until = rec.valid_until;
      if (until != null && until !== '') {
        const ms =
          typeof until === 'number'
            ? (until < 1e12 ? until * 1000 : until)
            : until instanceof Date
              ? until.getTime()
              : typeof until === 'string'
                ? Date.parse(until)
                : Number.NaN;
        if (Number.isNaN(ms) || ms <= nowMs) {
          findings.push({
            severity: 'error',
            rule: SECURITY_GRANT_EXPIRED_AT_AUTHORING,
            where,
            path: `data[${i}].records[${j}].valid_until`,
            message: Number.isNaN(ms)
              ? `valid_until ${JSON.stringify(until)} is not a parseable timestamp — the resolver fails ` +
                `closed (ADR-0091 D2), so this grant will NEVER be active.`
              : `valid_until ${JSON.stringify(until)} is already in the past — this grant is expired at ` +
                `authoring time and will never resolve (ADR-0091 D2 filters it fail-closed).`,
            hint:
              `Set valid_until to a future instant (ISO-8601 UTC), or drop the column for an unbounded ` +
              `grant. If the row is a historical record, it belongs in audit history, not seed data.`,
          });
        }
      }

      // D3: delegation rows (delegated_from set) MUST carry a reason — the
      // dual-audit half the runtime gate also rejects. Position table only:
      // `delegated_from` is not declared on `sys_user_permission_set` (#9730).
      const delegatedFrom = rec.delegated_from;
      if (DELEGATION_SEED_OBJECTS.has(seedObject) && delegatedFrom != null && delegatedFrom !== '') {
        const reason = rec.reason;
        if (typeof reason !== 'string' || reason.trim().length === 0) {
          findings.push({
            severity: 'error',
            rule: SECURITY_DELEGATION_MISSING_REASON,
            where,
            path: `data[${i}].records[${j}].reason`,
            message:
              `delegation row (delegated_from = ${JSON.stringify(delegatedFrom)}) has no reason, which ` +
              `ADR-0091 D3 requires on every delegation`,
            hint: `Add reason: 'vacation stand-in for 张三, 2026-08-01..15' (free text, required).`,
          });
        }
      }
    }
  }

  return findings;
}

/**
 * [ADR-0090 D3] The `security-role-word` vocabulary freeze, as its own rule.
 *
 * Scope: security-relevant identifiers/labels across SIX collections — objects
 * (names, field names, action names, field-group keys and labels), permission
 * sets, positions, apps, books — plus what an `objectExtensions` entry writes
 * onto an object (#31998): the fields it adds (by name and label), its
 * `label`, and each `fieldPatches` relabel, all served as that object's own.
 * Pages/views/components are NOT scanned — `role` there is HTML/ARIA
 * semantics, not permission vocabulary. The sole platform exception
 * (better-auth `sys_member.role`) is a system object, which app stacks never
 * author. Books entered the security-relevant set when `book.audience` became
 * a permission-model reference (ADR-0046 §6.7 / ADR-0090).
 *
 * ## Why `objects[].fieldGroups[]` IS scanned, and a page section is not
 *
 * [#18306] Measured, not assumed — the question is which fact separates the
 * scanned surfaces from the excluded ones, and it is NOT "does this key carry
 * permission semantics". `object.label`, `field.label` and `action.label`
 * carry none either, and all three are scanned: the ban ADR-0090 D3 writes is
 * on the WORD, in "identifiers, UI copy, and documentation". A field group
 * declares both halves — `key` is an identifier (`Field.group` assigns
 * membership by it, and a layout section's `group` inherits the whole group by
 * it, ADR-0085 §5), and `label` is the section header an admin reads on the
 * record page. So it is inside the ban by the ban's own terms.
 *
 * What excludes pages/views/components is a different fact: `role` there is
 * the HTML/ARIA attribute — a machine word with a fixed foreign meaning, not a
 * word the author picked. No such collision exists on a group header.
 *
 * Leaving the surface out built the #7220 shape one grain FINER than the one
 * this function's own split exists to avoid: on a single record page a field
 * labelled `Role Of Record` was refused while the group header directly above
 * it, `Account & Role`, walked through — the author renames the field and the
 * heading keeps the word. `key` is visited beside `label` for the same reason
 * the other six surfaces visit name beside label: refusing `fields: { role }`
 * while admitting `fieldGroups: [{ key: 'role' }]` is that shape again.
 *
 * Deliberately NOT widened with it: `listViews`, `recordTypes` and the other
 * label-bearing surfaces. They are unmeasured here, not judged — each needs
 * the same reading this one got before it is in or out.
 *
 * ## Why this is a separate function from {@link validateSecurityPosture}
 *
 * [#8310] Not taste — a surface boundary. When the rest of the D7 block
 * crossed onto the runtime publish surface (`runtimeTypes: ['seed',
 * 'permission', 'book']` — `object` measured dirty and is escalated, see the
 * registry comment), this rule could not go with it: the per-write snapshot
 * (`runtime-gate.ts`) neither carried nor mapped `positions` / `apps`, both of
 * which are `allowRuntimeCreate: true` — so wiring it through the shared
 * entry would have enforced ONE rule id for a strict subset of its six
 * collections. That is the #7220 failure shape (a door that refuses a
 * permission set named `role_manager` while a position named `sales_role`
 * walks through), and
 * the registry refuses to build it in either direction. The rule therefore
 * stayed behind WHOLE, on its own CLI-only registry entry.
 *
 * [commit a227afa41] It is now ACROSS, still whole and still its own entry: mapping
 * `position` / `app` in `TYPE_TO_STACK_KEY` gives the gate a snapshot to build
 * for those two write types, and the entry declares all five write types the
 * six collections belong to. The split earned its keep exactly here — each
 * half crossed on its own evidence, in its own edit, and neither had to wait
 * for the other.
 */
export function validateSecurityRoleWord(stack: AnyRec): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  const objects = recordsOf(subjectCollection(stack, 'objects'));
  const permissionSets = recordsOf(subjectCollection(stack, 'permissions'));

  /**
   * `idKey` is the spelling of the IDENTIFIER slot on the surface being
   * flagged. Six of the seven spell it `name`; `ObjectFieldGroupSchema` spells
   * it `key` and REJECTS `name` as an alias, so a fix-it naming `name` there
   * would point the author at a key the schema refuses — and the derived
   * sibling-label path would address a child of the identifier rather than the
   * identifier's neighbour.
   */
  const flagRole = (
    kind: string,
    name: unknown,
    label: unknown,
    where: string,
    path: string,
    idKey: 'name' | 'key' = 'name',
  ) => {
    if (identifierHasRoleToken(name)) {
      findings.push({
        severity: 'error',
        rule: SECURITY_ROLE_WORD,
        where,
        path,
        message:
          `${kind} ${idKey} "${String(name)}" uses the reserved word "role" — the platform vocabulary ` +
          `is permission_set (capability), position (distribution), business_unit (hierarchy) (ADR-0090 D3).`,
        hint: `Rename using 'position' for distribution groups or a domain word (e.g. 'function', 'duty').`,
      });
    } else {
      flagRoleLabel(kind, label, where, `${path.replace(/\.(?:name|key)$/, '')}.label`);
    }
  };
  /**
   * The label half alone, at the label's own path: for a label written with no
   * identifier beside it (an `objectExtensions` entry's `label`, a
   * `fieldPatches` relabel, #31998).
   */
  const flagRoleLabel = (kind: string, label: unknown, where: string, labelPath: string) => {
    if (!labelHasRoleWord(label)) return;
    findings.push({
      severity: 'error',
      rule: SECURITY_ROLE_WORD,
      where,
      path: labelPath,
      message: `${kind} label "${String(label)}" uses the reserved word "role" (ADR-0090 D3).`,
      hint: `Relabel with 'Position' (distribution) or a domain word — admins must meet ONE vocabulary.`,
    });
  };

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj || typeof obj !== 'object' || isSystemObject(obj)) continue;
    const objName = typeof obj.name === 'string' ? obj.name : `(object ${i})`;
    flagRole('object', obj.name, obj.label, `object "${objName}"`, `objects[${i}].name`);
    for (const f of recordsOf(obj.fields)) {
      flagRole('field', f.name, f.label, `field "${objName}.${String(f.name ?? '?')}"`, `objects[${i}].fields.${String(f.name ?? '?')}.name`);
    }
    for (const [ai, action] of recordsOf(obj.actions).entries()) {
      flagRole('action', action.name, action.label, `action "${objName}.${String(action.name ?? '?')}"`, `objects[${i}].actions[${ai}].name`);
    }
    // [#18306] Field groups sit INSIDE this loop deliberately: the system-object
    // exemption above (better-auth `sys_member`) has to cover a group header on
    // a platform object exactly as it covers the fields under it.
    for (const [gi, group] of recordsOf(obj.fieldGroups).entries()) {
      flagRole(
        'field group',
        group.key,
        group.label,
        `field group "${objName}.${String(group.key ?? '?')}"`,
        `objects[${i}].fieldGroups[${gi}].key`,
        'key',
      );
    }
  }
  // [#31998] What an `objectExtensions` entry writes onto an object, judged as
  // the owner's own declarations are above: same messages, same severity.
  //  - the fields it adds: they land in the target's field map (the registry
  //    merges them as if declared inline);
  //  - its `label`, which the engine merges over the target's (the owner
  //    door judges `object.label`);
  //  - each `fieldPatches.FIELD.label`, the label a base field is served
  //    with (the owner door judges `field.label`). Option labels stay out:
  //    the owner door does not judge them either.
  // Refusing `fields: { role }` on the owner while admitting it here is the
  // #7220 split one door over: the service desk scenario that found this
  // renamed nothing, it moved the field.
  //
  // Read through the shared fold (`objectExtensionsByTarget`), not
  // `objectsAsServed`, for two facts the served objects lose:
  //  - the entry's own path, so a finding points at the extension the author
  //    wrote (`objectExtensions[i].fields.F.name`, or its `packages[j]`
  //    body), never at the owner object;
  //  - entries whose target this stack does not declare (an object of a
  //    dependency, a platform `sys_*` object): `objectsAsServed` folds only
  //    onto declared objects, and those are the usual targets.
  // The fold reads what the registry serves: `packages[]` bodies when the
  // artifact has them, else the stack's own list, one entry per package per
  // target (a replaced entry's fields are never served, so never judged).
  //
  // ⛔ No `isSystemObject` exemption here. It covers what the PLATFORM
  // declares (better-auth `sys_member.role`); a field an app's extension adds
  // to a `sys_*` object is the app's word, on a page an admin reads.
  //
  // The loop variables are not `ext` / `obj`: the key-read meta-test in
  // `validate-security-posture.test.ts` holds those receivers to the spec's
  // declared keys, and `visible` is the fold's output (`path` is its own).
  for (const [target, entries] of objectExtensionsByTarget(subjectExtensions(stack))) {
    for (const visible of entries) {
      flagRoleLabel('object', visible.label, `object "${target}"`, `${visible.path}.label`);
      for (const f of visible.fields) {
        const fieldName = String(f.name ?? '?');
        flagRole('field', f.name, f.label, `field "${target}.${fieldName}"`, `${visible.path}.fields.${fieldName}.name`);
      }
      for (const [fieldName, displayPatch] of Object.entries(visible.fieldPatches)) {
        flagRoleLabel(
          'field',
          displayPatch.label,
          `field "${target}.${fieldName}"`,
          `${visible.path}.fieldPatches.${fieldName}.label`,
        );
      }
    }
  }
  for (let i = 0; i < permissionSets.length; i++) {
    const ps = permissionSets[i];
    if (!ps || typeof ps !== 'object') continue;
    flagRole('permission set', ps.name, ps.label, `permission set "${String(ps.name ?? i)}"`, `permissions[${i}].name`);
  }
  for (const [i, pos] of recordsOf(subjectCollection(stack, 'positions')).entries()) {
    flagRole('position', pos.name, pos.label, `position "${String(pos.name ?? i)}"`, `positions[${i}].name`);
  }
  for (const [i, app] of recordsOf(subjectCollection(stack, 'apps')).entries()) {
    flagRole('app', app.name, app.label, `app "${String(app.name ?? i)}"`, `apps[${i}].name`);
  }
  for (const [i, book] of recordsOf(subjectCollection(stack, 'books')).entries()) {
    flagRole('book', book.name, book.label, `book "${String(book.name ?? i)}"`, `books[${i}].name`);
  }

  return findings;
}
