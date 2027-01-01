// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { retiredKey } from '../shared/retired-key';
import { strictObject } from '../shared/strict-object';
import { WORK_CALENDAR_CODE_PATTERN } from '../data/work-calendar';
import { APPROVER_VALUE_SOURCES } from './approver-value-sources';

// Why the members sit in THIS order (the generated reference renders the JSDoc
// below; this rationale stays in source):
//
// A designer that derives its approver-type picker from this enum — the Studio
// flow inspector does, via the published JSON schema minus `xEnumDeprecated` —
// offers the members in exactly this order. So the order is a recommendation
// the platform makes to every author, not an accident of when each member was
// added, and it belongs here rather than in any one renderer's options array
// (objectui#2834 put it there, where the inspector never read it).
//
// Indirect bindings therefore lead and the literal `user` binding comes last.
// Naming one specific person is the least portable choice an author can make:
// it breaks when the flow is deployed to another environment (that id does not
// exist there), and again when that person changes team or leaves — silently
// routing approvals to someone who should no longer see them. `manager` /
// `position` / `department` / `team` survive both.
/**
 * Approval Step Approver Type
 *
 * Declaration order is author-facing: designers derive their picker from this
 * enum, and it leads with the portable indirect bindings (`manager`,
 * `position`, `department`, `team`) — a literal `user` id comes last.
 */
export const ApproverType = z.enum([
  'manager',        // Submitter's manager (sys_user.manager_id)
  'position',       // Holders of a position (sys_user_position, ADR-0090 D3)
  'department',     // Members of a department + all descendant departments (sys_business_unit)
  'team',           // Members of a flat collaboration team (sys_team)
  // [ADR-0142 D6] The members of an ownership queue, named by its machine
  // name (a declared queue or the organization's `sys_queue` row), resolved at
  // node entry in the request's organization through the ownership-queue
  // service — the one expander every queue consumer reads. An empty queue
  // resolves to nobody and the node's `onEmptyApprovers` decides. It was
  // parse-only (`xEnumDeprecated`, no runtime branch) until the queue entity
  // landed; it now sits with the other indirect bindings, ahead of `user`.
  'queue',
  'field',          // User ID defined in a record field
  /**
   * #3447 P2: a CEL expression resolved AT NODE ENTRY against three explicit
   * roots — `current.*` (the record's live state), `trigger.*` (the submit-time
   * snapshot) and `vars.*` (flow variables, incl. upstream node outputs). The
   * result (a user-id string, CSV, or string array — or intermediate ids
   * re-expanded per `resolveAs`) becomes the approver slate. `record` and bare
   * field names are deliberately NOT available: `record` means "the record at
   * event time" everywhere else on the platform (flow conditions, hooks), and
   * reusing it here would silently alias one of the two times.
   */
  'expression',
  // The ORG-MEMBERSHIP TIER (`sys_member.role` — the whole closed
  // `BUILTIN_MEMBERSHIP_ROLES` vocabulary, ObjectStack-owned; see
  // `ORG_MEMBERSHIP_LEVELS` below), spelled with the projection name ADR-0057 D7 mandates and
  // ADR-0090 D3 assumes ("relabelled `org_membership_level` … its UI label is
  // 'organization membership', never 'role'"). NOT an org position: a value
  // like 'sales_manager' matches nobody — author `position` for those.
  'org_membership_level',
  // @deprecated ADR-0090 D3 — the pre-relabel spelling of
  // `org_membership_level`. D3 makes "role" reserved-forbidden on platform
  // surfaces; its exception covers better-auth's own `sys_member.role` column,
  // NOT this enum (which is ours). Accepted for one deprecation window: the
  // runtime resolves it identically and warns, `os lint` prescribes the
  // rewrite. Removed in the next major. Kept adjacent to the spelling that
  // replaced it; `xEnumDeprecated` keeps it out of every picker regardless of
  // where it sits.
  'role',
  'user',           // A specific user id — least portable; see the note above
  // The deployment's platform administrators: the people
  // `hasPlatformAdminStanding` (`@objectstack/core`) answers yes for, asked
  // per caller at the inbox and at each decision, never enumerated. Takes no
  // `value` and no `organization`. Opens ONE address slot that names no
  // person, so it reads no record, tells no one, and a revocation takes effect
  // at the next decision, on requests already open too. Accepted only in the
  // running body of a flow shipped by a package the deployment registers in
  // code (registry `source: 'code'`): the approval node refuses to open
  // anywhere else, and the tenant save door refuses it as early feedback.
  // Never offered by a designer (NON_AUTHORABLE_APPROVER_TYPES), since every
  // flow saved through one is authored in the deployment and refused.
  'platform_admin',
])
  // The generated reference page renders THIS string under `## ApproverType`;
  // the JSDoc above the enum renders nowhere (`renderSchemaSection` prints
  // `mainDef.description`, which only `.describe()` / `.meta({description})`
  // fills). Until this string existed the page listed `manager` as a bare
  // allowed value, so the one rung an author cannot operate on a stock install
  // read exactly like the nine that work.
  //
  // ⛔ It POINTS at the remedy, it does not restate it. The remedy's single
  // authoritative copy is `MANAGER_ONLY_REMEDY` / `MANAGER_ONLY_ROUTES` in
  // `packages/lint/src/rule-explanations.ts` — the explanation
  // `os explain approval-approvers-may-resolve-empty` prints, since the
  // finding's `fix:` line became one sentence (#22161) — mirrored for readers
  // by the Approvals guide; a third copy here would be one more line to keep in
  // step, and a pointer cannot drift into disagreement with what it points at.
  // ⛔ It said "that column has no product write surface" until the write
  // surface landed — the exact staleness the pointer discipline above exists to
  // make cheap to repair, and the reason the sentence now describes the COLUMN
  // (not a profile field an author edits) rather than the platform's inventory
  // of writers. An author who reads "no write surface" stops looking for the
  // admin operation that does exist, which is worse than no sentence at all.
  // The generated reference renders this string once per carrier, so a stale
  // copy multiplies silently every time a new shape reuses the approver entry.
  //
  // ⛔ Tracker ids stay out of the string itself — it reaches authors and
  // generated surfaces, neither of whom can resolve one (`check:doc-authoring`
  // Rule 3).
  //
  // The string is also the help line under the approver Type column in the
  // Studio flow inspector, which shows about two lines before "Learn more".
  // So the first sentence is for the admin choosing a type, in business words
  // (no column names, no enum literals); the pointer follows it. The column
  // the `manager` rung reads is the submitter's `sys_user.manager_id`, which is
  // not a profile field an author edits — "until an administrator records each
  // user's manager" is that fact in the admin's words.
  .describe(
    'How this step finds its approvers. Prefer a role in the organization (manager, position, ' +
    'department, team) over one named person, who may leave or not exist in another environment. ' +
    "A manager step only finds someone once an administrator has recorded each user's manager in the " +
    "user directory; until then it finds nobody and the request follows the node's `onEmptyApprovers` " +
    'policy. `os lint` reports that at authoring time as `approval-approvers-may-resolve-empty`, and ' +
    '`os explain approval-approvers-may-resolve-empty` carries the ways to fill the directory in and ' +
    'the full remedy; the Approvals guide states the same remedy in prose. ' +
    "The platform administrators type is for a deployment's own packaged flows only: a flow saved here " +
    'cannot use it, and an approval step that names it anywhere else does not open.',
  );
export type ApproverType = z.input<typeof ApproverType>;

/**
 * Deprecated approver-type spellings → their canonical replacement
 * (ADR-0090 D3). The runtime and `os lint` both read this map, so a future
 * removal is a one-line edit here plus the enum entry.
 */
export const DEPRECATED_APPROVER_TYPES = {
  role: 'org_membership_level',
} as const satisfies Record<string, z.infer<typeof ApproverType>>;

/** Resolve a possibly-deprecated approver type to its canonical spelling. */
export function canonicalApproverType(type: string): string {
  return (DEPRECATED_APPROVER_TYPES as Record<string, string>)[type] ?? type;
}

/**
 * Approver types that still PARSE but must not be offered for new authoring.
 * Published to designers as `xEnumDeprecated` on the approver `type` (see
 * {@link ApprovalNodeApproverSchema}): a stored value keeps rendering, the
 * dropdown just stops handing authors the entry. Two sources: the deprecated
 * spellings in {@link DEPRECATED_APPROVER_TYPES} (ADR-0090 D3), and
 * `platform_admin`, which is NOT deprecated: it is accepted only in a code
 * package's flow body, which no designer saves.
 *
 * The published label is `xEnumDeprecated` because that is the one key every
 * designer reads to keep an entry out of its picker. For `platform_admin` it
 * means "not offered for authoring", never "deprecated": no replacement exists
 * and no removal is planned. A `value` on a `platform_admin` approver is
 * ignored, not refused.
 *
 * `queue` was the second source while the runtime had no queue branch
 * (offering it would have advertised a capability the engine did not deliver,
 * Prime Directive #10). It left this list in the change that made the queue
 * approver resolve to the queue's members (ADR-0142 D6).
 */
export const NON_AUTHORABLE_APPROVER_TYPES: readonly string[] = [
  ...Object.keys(DEPRECATED_APPROVER_TYPES),
  // Not deprecated: accepted only in the running body of a flow a `code`
  // package ships (see the enum). Every flow a designer saves is authored in
  // the deployment and is refused for naming it, so no picker offers it.
  'platform_admin',
];

/**
 * How a designer must source an approver row's `value`, per approver type —
 * the single declaration of the "metadata registry vs data records" split
 * (#3508). The two halves are not interchangeable, and picking the wrong one
 * leaves the picker with no candidates:
 *
 *   - a directory kind (`user`, `team`, `department`) names a DATA row in a
 *     system directory object, which the engine (`plugin-approvals`
 *     `resolveApproverSpec` + `expand*Users`) reads — so its picker is a
 *     RECORD lookup via the data API; `GET /api/v1/meta/user` lists metadata
 *     types, never `sys_user` rows;
 *   - a catalog kind (`position`) names a declared ITEM by its machine name
 *     (ADR-0131 D4: "References to declared items are by machine name,
 *     resolved registry-first") — so its picker lists the metadata registry.
 */
export type ApproverValueBinding =
  /**
   * `value` identifies a row of `object`; the designer stores the row's
   * `valueField`. `department` resolves against `sys_business_unit`, not a
   * `sys_department`.
   */
  | { source: 'record'; object: string; valueField: 'id' | 'name' }
  /**
   * `value` is the machine name of an item of metadata `type` — a member of
   * the registry's own type vocabulary (`MetadataTypeSchema`, singular, as the
   * meta API spells it; `approval.test.ts` holds every bound `type` to it,
   * which keeps this module's import graph free of the kernel). The picker
   * lists `GET /api/v1/meta/<type>`, which serves both provenances, the
   * code-declared items and the environment-authored ones (ADR-0131 D2), and
   * commits the item's `name`. There is no `valueField`: a catalog item has no
   * row id, so its name is the only reference it has (ADR-0131 D4), and a key
   * with one legal value would choose nothing.
   *
   * `position` is bound here, not to `sys_position` rows: positions are
   * declared metadata (ADR-0131 D2), the registry is their one catalog (D3),
   * and the table is a mirror that retires in the ADR-0131 cutover, so a
   * picker reading it offers whatever the mirror holds rather than the
   * catalog. The engine needs nothing from the item to route — it filters
   * `sys_user_position.position` by the name (names are portable across
   * environments the way ids are not), so the binding moved without changing
   * the stored value.
   */
  | { source: 'registry'; type: string }
  /**
   * [ADR-0142 D6, open item 1] `value` is the machine name of an item that has
   * TWO sources under one name (ADR-0131 D6 regime C): a declared item of
   * metadata `type`, listed by `GET /api/v1/meta/<type>`, and an organization's
   * own row of `object`, listed through the data API, whose `valueField` holds
   * the same name. The picker lists both and commits the name either way —
   * never a row id, because a declared item has none and the two sources share
   * one namespace (an authored row may not take a declared name).
   */
  | { source: 'registry-and-record'; type: string; object: string; valueField: 'name' }
  /** Closed value set — render a strict select, never free text. */
  | { source: 'enum'; values: readonly string[] }
  /**
   * Resolved by the engine at runtime, with nothing to pick. `manager`: the
   * submitter's manager via `sys_user.manager_id`; `value` is optional (an
   * advanced override naming the record field that holds the subject user)
   * and normally stays empty. `platform_admin`: the platform administrators,
   * asked per caller; it takes no `value` at all.
   */
  | { source: 'auto' }
  /** `value` names a field on the flow's trigger object. */
  | { source: 'trigger-field' }
  /**
   * `value` is a CEL expression evaluated at node entry (#3447 P2) over the
   * closed root set in `roots` — an expression editor, not a picker.
   */
  | { source: 'expression'; roots: readonly string[] }
  /** Declared-but-unenforced — do not offer for authoring (#3508). */
  | { source: 'unsupported' };

// [#40029] The approver value bindings and their wire projection live in the
// zod-free `./approver-value-sources`, so the approval designer on the
// console's first load reads them without this schema; served from here as
// before, and `sources` below reads the same object.
export {
  APPROVER_EXPRESSION_ROOTS,
  APPROVER_VALUE_BINDINGS,
  APPROVER_VALUE_SOURCES,
  ORG_MEMBERSHIP_LEVELS,
} from './approver-value-sources';

// ==========================================================================
// [ADR-0105 D9] An approver's `organization`, retired
// ==========================================================================

/**
 * The prescription for an approver's retired `organization` key.
 *
 * ADR-0105 D9's cross-organization look-up worked under the `group` tenancy
 * posture, which no deployment can request any more, and in a stack that runs
 * without a tenancy service. Without it every
 * approver is looked up in the request's own organization, so the key is
 * refused wherever it is written: it is never dropped in silence, and nothing
 * removes it automatically, because an approver that asked another
 * organization's people has to be named again by somebody who knows the
 * process. Hence no D2 conversion, and no migrate command in this sentence.
 *
 * Said by the tombstone on {@link ApprovalNodeApproverSchema}, by the retired
 * `org` spelling of the key, and by the approval node at run time when it
 * looks up an approver that carries the key.
 */
export const APPROVER_ORGANIZATION_RETIRED =
  '`ApprovalNodeApprover.organization` was removed in @objectstack/spec 19.2.0 (ADR-0105 D9) — '
  + 'an approver is always looked up in the organization the request belongs to, and cannot be taken from '
  + 'another one. Delete `organization` from this approver, and check that its `type` and `value` name somebody '
  + 'of that organization. To have one company\'s request approved by somebody at the group, keep the companies '
  + 'as business units of one organization and name the group\'s position as the approver.';

/**
 * Which approver types the retired `organization` key applied to. Nothing reads
 * it any more: it goes with the last slice of the retirement, where the rest of
 * the vocabulary and the ADR-0142 line that names it change together.
 */
export const APPROVER_ORG_SCOPED = {
  user: false,
  org_membership_level: true,
  role: true,
  position: true,
  team: false,
  department: true,
  manager: false,
  field: false,
  queue: true,
  expression: true,
  platform_admin: false,
} as const satisfies Record<z.infer<typeof ApproverType>, boolean>;

// ==========================================================================
// Approval as a Flow Node (ADR-0019, canonical)
// ==========================================================================
//
// ADR-0019 collapsed the standalone approval *authoring* type into Flow. An
// approval is now authored as a flow with one or more **Approval nodes**
// (`type: 'approval'`); the engine rides the node's durable pause. The former
// process-level concepts re-home as:
//   - `steps`                 → successive Approval nodes on the canvas
//   - `entryCriteria`         → the condition on the edge entering the node
//   - `onApprove`/`onReject`  → the nodes wired to the node's `approve`/`reject` edges
//   - `rejectionBehavior: back_to_previous` → a back-edge to an earlier node
//   - `lockRecord` / `approvalStatusField` / `escalation` / `behavior` / approvers
//                             → {@link ApprovalNodeConfigSchema} node config
// The process-driven schemas (ApprovalProcessSchema / ApprovalStepSchema /
// ApprovalActionSchema) were removed in ADR-0019 P4.

/**
 * Registry node type for the Approval node. The `plugin-approvals` package
 * registers an executor under this type (ADR-0018), so an approval rides the
 * one flow engine as a durable-pause node rather than a second engine.
 */
export const APPROVAL_NODE_TYPE = 'approval' as const;

/**
 * Registry node type for the **revise window** — the durable pause an ADR-0044
 * send-back parks the run on while the submitter reworks the record.
 *
 * ADR-0044 D3 originally pointed the `revise` edge at an ordinary `wait` node
 * and reused the pause that had already shipped for timers and signals. The
 * 2026-07-28 amendment to that ADR (#3823) reversed it: once #3801 made
 * `resume` authorization-bearing (a node descriptor declares who may continue
 * a pause it produced), a generic `wait` — correctly `resumeAuthority: 'any'`,
 * because a signal-flavored wait is *meant* to be resumable by an external
 * producer — sat in a service-owned position. A raw
 * `POST /automation/:name/runs/:runId/resume` walked the resubmit back-edge
 * into the approval node with no submitter check, no `resubmit` audit row, and
 * (when a pending request collided on the record) destroyed the run outright by
 * consuming the suspension before the re-entry failed.
 *
 * So the revise pause is its own node type, registered by `plugin-approvals`
 * with `resumeAuthority: 'service'`: still a first-class box on the canvas and
 * in the run log, no longer raw-resumable. `ApprovalService.resubmit` is the
 * only door — which is what keeps the submitter-only check, the latest-request
 * check, the `resubmit` audit row and the `DUPLICATE_REQUEST` run-preservation
 * guard on the only path that can advance it.
 *
 * A `revise` edge that targets anything else is rejected at authoring time
 * (`flow-approval-revise-target-not-service-owned` in `@objectstack/lint`) and
 * refused by `sendBack` before any mutation.
 */
export const APPROVAL_REVISE_NODE_TYPE = 'approval_revise' as const;

/**
 * Canonical decisions an Approval node emits. The engine selects the
 * downstream branch by matching these against out-edge `label`s
 * (see {@link ApprovalNodeConfigSchema}).
 */
export const ApprovalDecision = z.enum(['approve', 'reject']);
export type ApprovalDecision = z.input<typeof ApprovalDecision>;

/**
 * Edge labels an Approval node's out-edges use to declare which branch a
 * decision follows. `resume(runId, { branchLabel })` passes the matching
 * label so the engine continues down the right edge.
 */
export const APPROVAL_BRANCH_LABELS = {
  approve: 'approve',
  reject: 'reject',
  /**
   * ADR-0044 send-back-for-revision: the request finalizes `returned` and the
   * flow walks this edge to the revise window — an
   * {@link APPROVAL_REVISE_NODE_TYPE} node — where the submitter reworks the
   * record; a later resubmit re-enters the approval node via a declared
   * back-edge (round N+1).
   *
   * The edge's target must be that node type (amended ADR-0044, #3823): a
   * generic `wait` there is a service-owned pause anyone could resume.
   */
  revise: 'revise',
  /**
   * ADR-0044: the branch a resubmit names when it resumes the revise window.
   * The window's back-edge to the approval node carries this label, or no
   * label: when the window's out-edges carry labels and none of them is this
   * one, the resume is refused `INVALID_SIGNAL` and the run stays parked.
   */
  resubmit: 'resubmit',
} as const;

/*
 * ── Unknown-key strictness (#4001 step 3) ───────────────────────────────────
 *
 * The four AUTHORING schemas in this module are `.strict()`: a key they do not
 * declare is a loud, fixable parse error, not a silent strip. Approval is a
 * v17-new authoring surface — tightened while young, before any stored volume
 * exists. Note the blast radius is wider than a spec parse: the published
 * JSON schema (see {@link getApprovalNodeConfigJsonSchema}) carries
 * `additionalProperties: false` into the Studio property form AND
 * `registerFlow()`'s per-node config validation (#4027/#4040), so an unknown
 * key inside an approval node's `config` is rejected at registration too —
 * deliberately: an approval gate that quietly ignores half its config is the
 * worst instance of the ADR-0078 trap.
 */

/** A single approver assignment on an Approval node. */
export const ApprovalNodeApproverSchema = lazySchema(() => strictObject(
  {
    surface: 'this approval approver',
    aliases: {
      approver: 'value',
      userid: 'value',
      grouplabel: 'group',
      expandas: 'resolveAs',
    },
    // The short spelling answered `organization`; with that key retired it
    // answers what the key does.
    guidance: { org: APPROVER_ORGANIZATION_RETIRED },
    history:
      'Until this shape was closed, these were dropped silently — the approver still parsed, so the ' +
      'request could route to the wrong slate without a diagnostic.',
  },
  {
  // `xEnumDeprecated` lists enum members that still PARSE but must not be
  // offered for new authoring. Without it the Studio designer derives its
  // approver-type dropdown straight from this enum and keeps offering `role`
  // — the exact trap ADR-0090 D3 is retiring — one click away from `position`.
  // (`queue` was listed too until the runtime resolved it, ADR-0142 D6.)
  // `platform_admin` is listed without being deprecated: it is not offered
  // for authoring (see NON_AUTHORABLE_APPROVER_TYPES).
  // Renderers omit these from pickers while still rendering a stored value.
  type: ApproverType.meta({
    xEnumDeprecated: [...NON_AUTHORABLE_APPROVER_TYPES],
  }),
  /**
   * The approver reference, interpreted per `type`: a user id (`user`), a
   * membership tier — owner/admin/member (`org_membership_level`), a position
   * machine name (`position`), team/department id (`team`/`department`), field
   * name holding a user id (`field`), or queue machine name (`queue`). Omitted for
   * `manager` (resolved from the submitter's `manager_id`) and for
   * `platform_admin`, which takes none.
   */
  // `xRef` marks this string as a *polymorphic* typed reference (ADR-0018
  // §configSchema): the concrete picker follows the sibling `type` column.
  // How each kind is BACKED (a data-record lookup on a directory object, a
  // registry item named by its machine name, a closed enum, an auto-resolved
  // value, a trigger-object field) is declared once in
  // {@link APPROVER_VALUE_BINDINGS} — designers must source the record-backed
  // kinds from the DATA API (#3508) and the registry-backed kind (`position`,
  // ADR-0131 D4) from the metadata registry, never one for the other.
  // A single `.meta()` carries both description and annotation.
  //
  // The `role` → `org-membership-level` picker kind is the deprecated alias's
  // entry: it maps to the SAME picker as the canonical spelling, so a stored
  // legacy node still renders correctly for its deprecation window. `manager`
  // maps to a picker kind that renders as "auto-resolved" (no free text);
  // `queue` maps to the queue picker, which lists declared queues and the
  // organization's `sys_queue` rows (ADR-0142 D6).
  // `expression` is intentionally ABSENT from the map: an unmapped type keeps
  // the value as free text, so the designer renders a plain input for the CEL
  // source until a dedicated expression editor lands (objectui follow-up).
  //
  // The description is the Value column's help in the Studio inspector: the
  // first sentence says what to pick in the admin's words; what an expression
  // may read follows it in plain words, each CEL root (`current.*`,
  // `trigger.*`, `vars.*`) only as the example in parentheses after the thing
  // it names, because an author writing one needs the spelling but an admin
  // reading the help needs the meaning first.
  value: z.string().optional().meta({
    description: 'Who exactly, for the chosen type: the user, membership tier, position, team, department '
      + 'or queue, or the record field that holds the approver. Leave it empty for a manager step. For an '
      + 'expression step, write an expression that returns the approvers. It can read the record as it is '
      + 'now (for example `current.owner`), the record as it was when it was submitted (for example '
      + '`trigger.amount`), and flow variables and the results of earlier steps (for example `vars.region`).',
    xRef: {
      kindFrom: 'type',
      objectSource: '$trigger',
      map: {
        user: 'user',
        org_membership_level: 'org-membership-level',
        role: 'org-membership-level',
        position: 'position',
        team: 'team',
        department: 'department',
        manager: 'manager',
        field: 'object-field',
        queue: 'queue',
      },
      // Where each kind's candidates actually live, and what the picker
      // commits — see {@link APPROVER_VALUE_SOURCES}. `map` alone named a
      // picker but never its data source, which is how the designer ended up
      // querying the metadata registry for data records (#3508). `position`'s
      // entry names the registry, because its value is a catalog item's name.
      sources: APPROVER_VALUE_SOURCES,
    },
  }),
  /**
   * #3447 P2, `expression` approvers only: how the expression's resolved values
   * are turned into people. `user` (default) treats each value as a user id.
   * `department` / `position` / `team` treat each value as the value the
   * approver type of the same name takes ({@link APPROVER_VALUE_BINDINGS}): a
   * `sys_business_unit` id, a position's machine NAME (never a `sys_position`
   * id: the engine filters `sys_user_position.position` by name, ADR-0131 D4),
   * a `sys_team` id — and expand it through the same graph lookups the static
   * approver types use — e.g. an expression yielding department ids +
   * `resolveAs: 'department'`
   * fans out into every member of every returned department. With
   * `behavior: 'per_group'`, each intermediate value forms its own group (one
   * sign-off per returned department), keyed by that value.
   */
  resolveAs: z.enum(['user', 'department', 'position', 'team']).optional()
    .describe(
      "Expression steps only: what the expression's results name. By default each result is a person; "
      + 'choose departments, positions or teams to make their members approvers. In an organization with several '
      + "companies, a position asks only its holders nearest to the record's company.",
    ),
  /**
   * Optional group label (#3266). With `behavior: 'per_group'`, approvers that
   * share a label form one group and the node advances only once EACH group has
   * `minApprovals` approvals — e.g. one legal AND one finance sign-off. Ignored
   * by other behaviors. Approvers without a label each form their own group
   * (keyed by position), so a plain per-approver list still behaves sensibly.
   */
  group: z.string().optional().describe(
    'Group name for one-from-each-group sign-off: approvers with the same name form one group, and the '
    + 'step needs approval from every group (e.g. "legal", "finance"). Read only when approvers combine '
    + 'per group.',
  ),
  /** Retired: see {@link APPROVER_ORGANIZATION_RETIRED}. */
  organization: retiredKey(APPROVER_ORGANIZATION_RETIRED),
}));
export type ApprovalNodeApprover = z.input<typeof ApprovalNodeApproverSchema>;

export const DecisionOutputDefSchema = lazySchema(() => strictObject(
  /**
   * A TYPED decision-output declaration (#3447 P2 follow-up). The bare-string
   * form of a `decisionOutputs` entry renders as free text; this form tells the
   * decision UI which picker to render and whether to collect one value or many.
   * The runtime treats `key` as the whitelist entry either way, and it ENFORCES
   * `type` and `multiple` at the decision (ADR-0104 as amended 2026-10-30;
   * #28658 ruling A). `multiple: true` takes a list, with no entry twice;
   * `multiple` absent or false takes one value — for every entry, `text` and
   * bare-string entries included. A picker output's values are also resolved,
   * through the lookup the `expression` approver with the matching `resolveAs`
   * expands them with:
   * `user`, `department` and `team` by record id, `position` by the machine
   * name of a position someone in the request's organization holds, or, where it
   * has several companies, someone the record's company leads to (a name nobody
   * there holds is refused). A `text` output is judged by shape only. A
   * decision whose output does not match is refused with
   * `400 VALIDATION_FAILED` naming `outputs.<key>`, before any write — no
   * decision is recorded and the request stays pending.
   */
  {
    surface: 'this decision-output declaration',
    aliases: { name: 'key', widget: 'type', many: 'multiple' },
    history:
      'Until this shape was closed, these were dropped silently — the declaration still parsed, so the ' +
      'decision dialog rendered a different input than the author specified.',
  },
  {
  /** The output key — what the flow receives as `<nodeId>.<key>`. */
  key: z.string().min(1).describe(
    "Name of the answer the approver fills in; later steps read it as a flow variable under this step's id",
  ),
  /** Display label for the decision-dialog field; defaults to a title-cased key. */
  label: z.string().optional().describe('Field label in the decision dialog'),
  /**
   * Input widget: `text` (default — free text), or a picker. Each picker kind
   * is sourced, and commits, exactly what the approver type of the same name
   * takes ({@link APPROVER_VALUE_BINDINGS}), because that is what reads the
   * output downstream — an `expression` approver with the matching
   * `resolveAs`:
   *   - `user` (`sys_user`), `department` (`sys_business_unit`) and `team`
   *     (`sys_team`) are record pickers, and commit record ids;
   *   - `position` lists the position registry and commits a position's
   *     machine NAME (ADR-0131 D4). A `sys_position` id would expand to
   *     nobody: the engine filters `sys_user_position.position` by name.
   */
  type: z.enum(['text', 'user', 'department', 'position', 'team']).optional()
    .describe(
      'What the approver answers with: free text (the default), or a picker of users, departments, '
      + 'positions or teams. The user, department and team pickers store record ids; the position picker '
      + 'stores position machine names',
    ),
  /** Collect an array of what the picker commits instead of a single value (multi-select picker). */
  multiple: z.boolean().optional().describe('Let the approver pick more than one value (stored as a list)'),
  /**
   * The approver must supply this output to APPROVE (objectui#2955).
   *
   * `type`/`multiple` judge the SHAPE of a value the approver supplies; this
   * one judges PRESENCE: an approve carrying no value for a required
   * key is rejected before any write, so a downstream `expression` approver
   * reading `vars.<nodeId>.<key>` can never face a missing key. Without it an
   * author's only backstop was `onEmptyApprovers` — the run reaches the next
   * node, finds nobody, and stalls for an admin rescue.
   *
   * NOT enforced on reject: the run leaves down the reject edge, where the
   * outputs are not read, and demanding routing data to say "no" would block
   * the rejection. Outputs are still accepted on a reject if the approver
   * filled them in.
   */
  required: z.boolean().optional().describe('The approver must fill this in to approve; a rejection never needs it'),
}));
export type DecisionOutputDef = z.input<typeof DecisionOutputDefSchema>;

/**
 * Normalize a `decisionOutputs` array (bare keys and typed declarations mixed)
 * into the typed form. The ONE place both sides read the union: the runtime
 * whitelists `normalizeDecisionOutputs(...).map(d => d.key)`, the request read
 * surfaces the normalized defs for the decision UI — so a bare key and
 * `{ key }` can never behave differently.
 */
export function normalizeDecisionOutputs(
  declared: unknown,
): DecisionOutputDef[] {
  if (!Array.isArray(declared)) return [];
  const out: DecisionOutputDef[] = [];
  for (const entry of declared) {
    if (typeof entry === 'string') {
      if (entry) out.push({ key: entry });
    } else if (entry && typeof entry === 'object' && typeof (entry as any).key === 'string' && (entry as any).key) {
      const e = entry as Record<string, unknown>;
      out.push({
        key: String(e.key),
        ...(typeof e.label === 'string' && e.label ? { label: e.label } : {}),
        ...(typeof e.type === 'string' && e.type !== 'text' ? { type: e.type as DecisionOutputDef['type'] } : {}),
        ...(e.multiple === true ? { multiple: true } : {}),
        ...(e.required === true ? { required: true } : {}),
      });
    }
  }
  return out;
}

/**
 * `escalateTo` literals no approver can ever act under, refused at
 * registration — prefix → the remedy the refusal names.
 *
 * The approvals service resolves `escalateTo` as a position machine name
 * first and falls back to the value as written. A person acts on a slot only
 * under their user id, their email or `position:<p>` for a position they hold
 * (`approver-address.ts` in `plugin-approvals` is the one source of that
 * set), so a `team:` / `department:` / `org_membership_level:` literal, or
 * the `role:` spelling ADR-0090 D3 retired, names nobody under any action:
 * a `reassign` would move the request onto a slate no one can decide (the
 * runtime keeps the slate and notifies instead), and a `notify` would reach
 * no one. The shape alone settles it, so the contract refuses it at
 * registration rather than leaving the SLA sweep to find it after the fact.
 *
 * Only the SHAPE is judged here. Whether a user id names an account, or a
 * position has a holder, is directory state the runtime judges on timeout.
 */
const DEAD_ESCALATION_TARGET_PREFIXES: Readonly<Record<string, string>> = {
  'team:':
    'A team is not an escalation target: name a position its members hold, or a person.',
  'department:':
    'A department is not an escalation target: name a position its head or approvers hold, or a person.',
  'org_membership_level:':
    'An organization membership tier is not an escalation target: name a position, or a person.',
  'role:':
    "'role:' is the retired spelling of a position address: write 'position:<name>', or the bare position name.",
};

function checkEscalationTargetShape(value: string, ctx: z.RefinementCtx): void {
  const target = value.trim();
  const prefix = Object.keys(DEAD_ESCALATION_TARGET_PREFIXES).find((p) => target.startsWith(p));
  if (prefix === undefined) return;
  ctx.addIssue({
    code: 'custom',
    message:
      `escalateTo '${target}' is a '${prefix}' address, and no approver acts under one, so an `
      + 'escalation to it would hand the request to no one. '
      + `${DEAD_ESCALATION_TARGET_PREFIXES[prefix]} `
      + "escalateTo takes a user id, an email, a position machine name or 'position:<name>'.",
  });
}

export const ApprovalEscalationSchema = lazySchema(() => strictObject(
  /**
   * Per-node SLA escalation — carried on the Approval node itself, so each
   * Approval step on the canvas defines its own SLA.
   */
  {
    surface: 'this approval escalation',
    aliases: {
      timeout: 'timeoutHours',
      hours: 'timeoutHours',
      sla: 'timeoutHours',
      to: 'escalateTo',
      target: 'escalateTo',
    },
    history:
      'Until this shape was closed, these were dropped silently — the escalation still parsed, so an SLA ' +
      'the author declared never fired the way they intended.',
  },
  {
  // #12278 (maintainer ruling 2026-08-27): default flipped false → true. The
  // feature switch is whether an `escalation` block exists at all; within a
  // block carrying `timeoutHours`, escalation is ON unless explicitly turned
  // off — which is what the sweep, its behaviour tests and every teaching
  // surface have always meant. Declared in DEFAULT_CHANGES_BY_MAJOR (17) and
  // the `approval-escalation-enabled-default-flip` semantic migration entry.
  // Engineer reading of the string below: an escalation block carrying
  // `timeoutHours` is live unless `enabled` is explicitly false; the
  // feature-level switch is whether the block exists at all.
  enabled: z.boolean().default(true).describe("Turns this step's deadline on or off. It is on by default once a deadline is set: switch it off to keep the settings without acting on them, or remove the escalation to drop the deadline altogether"),
  /**
   * The deadline, in hours from the request's `created_at`. How the hours count
   * is `clock`'s (ADR-0157 D5): under `wall_clock` the approvals service adds
   * them as elapsed milliseconds (hours × 3_600_000), so nights, weekends and
   * holidays count; under `working_time` it counts them through a working
   * calendar (`addWorkingHours`), recomputed on every sweep (D12). The clock is
   * named in the declaration's own contract text, so the number cannot be read
   * as the other clock's hours at authoring time.
   */
  timeoutHours: z.number().min(1).describe('How many hours a request may wait before the escalation runs, counted from when it was submitted. The clock decides how the hours count: wall-clock hours (the default) count nights, weekends and holidays, so a request opened at 17:00 on a Friday with 4 hours escalates at 21:00 that Friday; working hours count only the working periods of a working calendar'),
  // ADR-0157 D5: the second clock. The default stays `wall_clock` because the
  // sweep reads the node-config snapshot stored on each request, and a snapshot
  // written before this key existed carries none — flipping the default would
  // move every open deadline. "Calendar hours" is deliberately not a value
  // name: it read as wall-clock hours before a working calendar existed.
  clock: z.enum(['wall_clock', 'working_time']).default('wall_clock')
    .describe("How the timeout's hours count: every hour, or only working hours. Wall-clock hours ('wall_clock', the default) count nights, weekends and holidays. Working hours ('working_time') count only the working periods of the organization's working calendar, skipping its holidays and counting its make-up workdays; when the calendar cannot count the deadline (no such calendar, or not maintained that far) the request does not escalate and shows why, until the calendar is fixed"),
  // ADR-0157 D2: the explicit code, else the organization's default calendar,
  // else a refusal — never wall-clock time. Read only under `working_time`; the
  // approval lint refuses it beside `wall_clock`, where nothing reads it
  // (`approval-escalation-calendar-without-working-time`). Whether the calendar
  // exists is runtime data per organization, never a publish-time check (D9).
  calendar: z.string().regex(new RegExp(WORK_CALENDAR_CODE_PATTERN)).optional()
    .describe("Which working calendar counts the hours under working time, by its code. Leave it empty to use the organization's default calendar"),
  action: z.enum(['reassign', 'auto_approve', 'auto_reject', 'notify']).default('notify')
    .describe('What happens when the deadline passes: hand the request to someone else, approve it, reject it, or notify someone (the default)'),
  // Escalation hands the request to a position (the common case — e.g. an
  // approvals supervisor); the Studio designer renders a position picker, but
  // free text is still accepted for a specific user id. The engine expands a
  // position machine name to its holders via `sys_user_position` (ADR-0090
  // D3) and falls back to treating the value as a user id when nobody holds
  // it. NOT a better-auth membership tier — same contract as ApproverType.
  // A literal no approver acts under is refused by its shape
  // (DEAD_ESCALATION_TARGET_PREFIXES); whether the rest resolve is runtime state.
  escalateTo: z.string().superRefine(checkEscalationTargetShape).optional().meta({
    description:
      'Who takes over or is notified when the deadline passes: usually a position, or a specific person. '
      + "Write a position machine name or 'position:<name>', a user id or an email. A 'team:', "
      + "'department:', 'org_membership_level:' or 'role:' address is refused: no approver acts under one",
    xRef: { kind: 'position' },
  }),
  notifySubmitter: z.boolean().default(true).describe('Tell the person who submitted the request when it escalates'),
}));
export type ApprovalEscalation = z.input<typeof ApprovalEscalationSchema>;
/** Post-parse shape of {@link ApprovalEscalation} — defaults applied, transforms run (ADR-0122). */
export type ApprovalEscalationParsed = z.infer<typeof ApprovalEscalationSchema>;

/**
 * Config for an **Approval node** (`type: 'approval'`) on a flow — the ADR-0019
 * replacement for an {@link ApprovalStepSchema}. The node opens an approval
 * request on entry, suspends the run, and resumes down its `approve` / `reject`
 * out-edge once a decision is recorded.
 *
 * What does NOT live here (re-homed to the flow graph, by design):
 *  - **entry criteria** → the condition on the edge entering this node
 *  - **on-approve / on-reject actions** → the nodes wired to the
 *    `approve` / `reject` out-edges
 *  - **back-to-previous rejection** → a back-edge to an earlier node
 *
 * Approval *state* (request/action rows, record lock, status mirror) remains
 * first-class engine-adjacent state owned by `plugin-approvals`; this config
 * only describes how the node behaves.
 */
/**
 * `onEmptyApprovers: 'fallback'` ↔ `fallbackApprovers` must be declared as one
 * unit, in both directions.
 *
 * ## Why a refinement and not a discriminated union
 *
 * `automation/ApprovalNodeConfig` is a published JSON-Schema def — the Studio
 * property form and `registerFlow()`'s per-node config validation both read it
 * (see {@link getApprovalNodeConfigJsonSchema}). A union would fan that one def
 * into four branches re-declaring the same eleven keys, and the designer would
 * render whichever branch it happened to pick. A refinement adds no structure,
 * keeps the `ZodObject` class and `.shape` intact under Zod 4, and emits ONE
 * issue on the key the author has to edit.
 *
 * ## Why BOTH arms
 *
 * The forward arm is obvious: a policy that names people and names nobody
 * cannot run. The reverse arm is the one that earns its place — a
 * `fallbackApprovers` list under `admin_rescue` (the DEFAULT, so the arm fires
 * on the likeliest authoring slip: adding the list and forgetting the policy)
 * is read by nothing at all. Accepting it would ship a node that declares a
 * rescue slate and silently ignores it, which is exactly the failure this
 * module's `.strict()` shapes exist to make audible.
 *
 * Both messages name BOTH keys, because either one of them is a valid edit and
 * only the author knows which they meant.
 */
function checkFallbackApproversPairing(
  cfg: { onEmptyApprovers?: unknown; fallbackApprovers?: unknown },
  ctx: z.RefinementCtx,
): void {
  // `.default('admin_rescue')` has already been applied by the time a
  // refinement runs, so an omitted key and an explicit `admin_rescue` are
  // INDISTINGUISHABLE here. The message says so rather than guessing: on the
  // default value it names both readings, because "added the list, forgot the
  // key" is the slip this arm exists for and an author told flatly that their
  // policy is `admin_rescue` would go looking for a key they never wrote.
  const policy = typeof cfg.onEmptyApprovers === 'string' ? cfg.onEmptyApprovers : 'admin_rescue';
  const declared = Array.isArray(cfg.fallbackApprovers) && cfg.fallbackApprovers.length > 0;

  if (policy === 'fallback') {
    if (declared) return;
    ctx.addIssue({
      code: 'custom',
      path: ['fallbackApprovers'],
      message:
        "onEmptyApprovers: 'fallback' needs a sibling fallbackApprovers naming who takes the "
        + 'request when the primary slate resolves to nobody — it is the one empty-slate policy '
        + 'that names people. Either add fallbackApprovers (same shape as approvers, e.g. '
        + "[{ type: 'org_membership_level', value: 'owner' }]), or choose a policy that names "
        + "nobody: 'admin_rescue', 'fail' or 'auto_approve'.",
    });
    return;
  }

  if (!declared) return;
  ctx.addIssue({
    code: 'custom',
    path: ['onEmptyApprovers'],
    message:
      `fallbackApprovers is only read when onEmptyApprovers is 'fallback', and this node's `
      + `policy is '${policy}'`
      + (policy === 'admin_rescue' ? ' (either declared, or the default that applies when the key is omitted)' : '')
      + ', so the list would be silently ignored. Either set '
      + "onEmptyApprovers: 'fallback' to make it live, or remove fallbackApprovers.",
  });
}

/**
 * `excludeSubmitter: true` beside `onEmptyApprovers: 'auto_approve'` is
 * refused as a pair (ruling 6386627950 on #25635, letter A).
 *
 * ## Why the pair contradicts itself
 *
 * `excludeSubmitter` exists so that a submitter cannot approve their own
 * request. The slate it empties is the slate of a submitter who was its only
 * approver, and an emptied slate takes the node's `onEmptyApprovers` route.
 * Under `auto_approve` that route approves the request with nobody deciding:
 * the submitter's own request passes, the one outcome the option was written
 * to prevent. The ruling that governs the option (6377842908: an emptied slate
 * "never passes silently") is made true here, in the contract both ends read,
 * rather than by a runtime override of an authored policy (AGENTS.md Prime
 * Directive 12: reject at authoring, never reinterpret in a consumer).
 *
 * ## Where the issue lands
 *
 * On `onEmptyApprovers`, because the ruled prescription is a different policy
 * (`admin_rescue`, `fail` or `fallback`), so that is the key the author edits.
 * The message names both keys, but unlike {@link checkFallbackApproversPairing}
 * it does not offer removing the other key as an equal fix: removing
 * `excludeSubmitter` drops the control the author asked for, and an author or
 * an AI told that either key will do takes the cheaper edit.
 *
 * ## What it does NOT judge
 *
 * Only `true` arms it. `false` and an omitted key are the "off" the option
 * defaults to, under which `auto_approve` keeps its own meaning. No other
 * policy is refused: `admin_rescue` and `fallback` open the request on other
 * people, and `fail` stops the run; none of them passes the request. Who the
 * runtime removes, and what the approval record says, is the approval
 * engine's (`plugin-approvals`), not this rule's.
 */
function checkExcludeSubmitterPolicyPairing(
  cfg: { excludeSubmitter?: unknown; onEmptyApprovers?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (cfg.excludeSubmitter !== true || cfg.onEmptyApprovers !== 'auto_approve') return;
  ctx.addIssue({
    code: 'custom',
    path: ['onEmptyApprovers'],
    message:
      "onEmptyApprovers: 'auto_approve' cannot be paired with excludeSubmitter: true. "
      + 'excludeSubmitter removes the submitter from the slate, and when that leaves nobody '
      + "'auto_approve' approves the request with no one deciding, so a submitter who is the "
      + 'only approver gets their own request approved: the outcome excludeSubmitter exists to '
      + "prevent. Choose a policy that never passes the request: 'admin_rescue' (the default, "
      + "which opens it on the organization's administrators), 'fail', or 'fallback' with a "
      + 'fallbackApprovers list naming who decides.',
  });
}

/**
 * [#46497] `onEmptyApprovers: 'auto_approve'` beside `excludeUsersInFields` is
 * refused as a pair, for the reason {@link checkExcludeSubmitterPolicyPairing}
 * refuses it beside `excludeSubmitter: true`: a slate the exclusion empties
 * would be approved with nobody deciding, so the people the step keeps from
 * approving would get exactly the approval it was told to withhold. The issue
 * lands on `onEmptyApprovers`, the key to edit, and does not offer removing the
 * exclusion as an equal fix. A config that names both exclusions carries both
 * issues, and the one edit to the policy clears both.
 */
function checkExcludedUsersPolicyPairing(
  cfg: { excludeUsersInFields?: unknown; onEmptyApprovers?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (cfg.excludeUsersInFields === undefined || cfg.onEmptyApprovers !== 'auto_approve') return;
  ctx.addIssue({
    code: 'custom',
    path: ['onEmptyApprovers'],
    message:
      "onEmptyApprovers: 'auto_approve' cannot be paired with excludeUsersInFields. "
      + 'excludeUsersInFields takes the people those fields hold off the approvers, and when that leaves '
      + "nobody 'auto_approve' approves the request with no one deciding. Choose a policy that never passes "
      + "the request: 'admin_rescue' (the default, which opens it on the organization's administrators), "
      + "'fail', or 'fallback' with a fallbackApprovers list naming who decides.",
  });
}

/**
 * [#47665] `namedApproversOnly: true` beside a setting of the same step that
 * lets somebody else decide the request, or end it, is refused as a pair:
 *
 *  - `escalation.action: 'reassign'`, which hands it to another person, and
 *    `'auto_approve'` / `'auto_reject'`, which decide it with nobody deciding.
 *    `'notify'` moves nothing and stands. A switched-off escalation is judged
 *    too, so that switching it on later cannot open the way;
 *  - `onEmptyApprovers: 'auto_approve'`. The other three stand: they name who
 *    decides, or stop the run;
 *  - `recallBy: 'record_editors'`, which lets a colleague take it back.
 *
 * One issue for each, on the key to edit, and each names both keys. A `revise`
 * out-edge is no key of this config and stands: a request sent back is not
 * waiting, and an approver sent it there.
 */
function checkNamedApproversOnlyPairing(
  cfg: { namedApproversOnly?: unknown; escalation?: unknown; onEmptyApprovers?: unknown; recallBy?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (cfg.namedApproversOnly !== true) return;
  const action = (cfg.escalation as { action?: unknown } | undefined)?.action;
  if (action === 'reassign' || action === 'auto_approve' || action === 'auto_reject') {
    ctx.addIssue({
      code: 'custom',
      path: ['escalation', 'action'],
      message:
        `escalation.action: '${action}' cannot be paired with namedApproversOnly: true. `
        + `namedApproversOnly leaves the decision to the approvers the step names, and '${action}' `
        + (action === 'reassign' ? 'hands the request to somebody else' : 'decides the request with nobody deciding')
        + " when the deadline passes. Use escalation.action: 'notify', which tells people and moves nothing.",
    });
  }
  if (cfg.onEmptyApprovers === 'auto_approve') {
    ctx.addIssue({
      code: 'custom',
      path: ['onEmptyApprovers'],
      message:
        "onEmptyApprovers: 'auto_approve' cannot be paired with namedApproversOnly: true. "
        + 'namedApproversOnly leaves the decision to the approvers the step names, and '
        + "'auto_approve' approves the request with no one deciding when the step finds nobody. Choose "
        + "'admin_rescue' (the default: the organization's administrators hand the request to somebody who decides, "
        + "and may not decide it themselves), 'fail', or "
        + "'fallback' with a fallbackApprovers list naming who decides.",
    });
  }
  if (cfg.recallBy === 'record_editors') {
    ctx.addIssue({
      code: 'custom',
      path: ['recallBy'],
      message:
        "recallBy: 'record_editors' cannot be paired with namedApproversOnly: true. "
        + 'namedApproversOnly lets nobody take a waiting request back, and '
        + "'record_editors' lets everyone who may edit the record do so. Remove recallBy.",
    });
  }
}

export const ApprovalNodeConfigSchema = lazySchema(() => strictObject(
  {
    surface: "this approval node's config",
    aliases: {
      approver: 'approvers',
      approvalmode: 'behavior',
      mode: 'behavior',
      statusfield: 'approvalStatusField',
      quorum: 'minApprovals',
    },
    guidance: {
      // The ADR-0019 re-home map: the process-level approval concepts an author
      // (or AI) trained on Salesforce-style approval processes reaches for, each
      // pointed at where the concept lives on the flow graph now.
      steps:
        '`steps` is not an approval-node config key — ADR-0019 collapsed the standalone ' +
        'approval process into Flow: successive approval STEPS are successive `approval` ' +
        'NODES on the canvas, each with its own config.',
      entryCriteria:
        '`entryCriteria` is not an approval-node config key — entry criteria are the ' +
        '`condition` on the EDGE entering this node (ADR-0019).',
      onApprove:
        '`onApprove` is not an approval-node config key — on-approve actions are the ' +
        "nodes wired to this node's `approve` out-edge (ADR-0019).",
      onReject:
        '`onReject` is not an approval-node config key — on-reject actions are the ' +
        "nodes wired to this node's `reject` out-edge (ADR-0019).",
      rejectionBehavior:
        '`rejectionBehavior` is not an approval-node config key — back-to-previous is a ' +
        'declared BACK-EDGE to an earlier node (`type: \'back\'`, ADR-0044), and the ' +
        'revise loop is the `revise` out-edge with `maxRevisions` bounding it.',
    },
    history:
      'Until this shape was closed, these were dropped silently — the node still parsed, so an approval ' +
      'gate shipped that quietly ignored part of its declared behavior.',
  },
  {
  /** Who may act on this step. */
  approvers: z.array(ApprovalNodeApproverSchema).min(1).describe('Who can approve this step'),

  /**
   * Segregation of duties: keep the request's submitter off the slate this
   * node resolves, so a manager who submits their own request cannot approve
   * it (ruling 6377731715 on #25496, letter B for #25446: "default off").
   *
   * - **Where it lives.** On the node config, because ADR-0019 made each
   *   approval STEP an approval NODE — this is the step-level option the
   *   ruling names. It applies to the whole slate `approvers` resolves to,
   *   whatever approver type produced each person (`field`, `position`, any
   *   other), so it is one switch per node, never one per approver row: the
   *   approver shape stays closed and refuses it.
   * - **Who the submitter is.** The user whose action started the flow run —
   *   `plugin-approvals` hands the run's trigger user to `openNodeRequest` and
   *   records it on the request as `sys_approval_request.submitter_id`.
   * - **An emptied slate.** Takes the node's `onEmptyApprovers` route, never a
   *   silent pass, and the approval record shows that the exclusion changed
   *   the route (the ruled behaviour, built in `plugin-approvals` by #25573).
   *   The one policy that would pass it, `'auto_approve'`, is refused beside
   *   `excludeSubmitter: true` at the parse by
   *   {@link checkExcludeSubmitterPolicyPairing} (ruling 6386627950 on
   *   #25635), so "never a silent pass" holds in the contract, not only at
   *   the run.
   * - **Off by default, and ABSENT when off.** `.optional()`, not
   *   `.default(false)`: a node that does not author the key parses to
   *   exactly the output it parsed to before the key existed, so every stored
   *   approval node, and the config snapshot each request row keeps, is
   *   unchanged — "off, behaviour is unchanged" holds at the parse as well as
   *   at the run.
   *
   * Read by `plugin-approvals` (#25573): `openNodeRequest` takes the
   * submitter off every slate the request can open on (`approvers`, the
   * `fallback` slate and the `admin_rescue` administrators) and writes the
   * route note, and the decision, the reassign door and the SLA escalation
   * keep the slot out of the submitter's hands after the open. The liveness
   * record is the `liveness/flow.json` `_note` (the ledger walk ends at
   * `flow/nodes.config`, a record of `unknown`, so no row can carry a
   * node-config key).
   *
   * - **The description.** It is the field help in the Studio flow
   *   inspector, which shows about two lines before "Learn more", so its first
   *   sentence says what the switch does to the request in the admin's words.
   *   The submitter column (`submitter_id`) and the route names stay in this
   *   JSDoc; the description names only the sibling key and the one refused
   *   policy an author has to edit.
   */
  excludeSubmitter: z.boolean().optional().describe(
    'Stops people approving their own requests: when on, whoever submitted the request is taken off this '
    + "step's approvers, whichever way they were found. If that leaves no one, the request goes where the "
    + "step's `onEmptyApprovers` policy sends it (the organization's administrators by default, or the backup "
    + 'approvers you name) and is never approved automatically; the approval record notes the reason. '
    + "So `'auto_approve'` cannot be chosen alongside this option. Off by default: the approvers stay as found.",
  ),

  /**
   * [#46497] Segregation of duties beyond the submitter: fields of the
   * triggering record whose people may not approve on this step, for example
   * who created it (`created_by`), or a list the app writes (a multi-user
   * field).
   *
   * - **Fields, not people.** A user id differs from one environment to the
   *   next, so a list of ids written here would not survive a deployment. An
   *   app that needs a fixed list writes it into a field. Each entry is the
   *   plain name of a field on the record, never a path through a dot.
   * - **How a field is read.** As a `field` approver reads it: one user id, a
   *   list, or a comma-separated text; an e-mail address stands for the
   *   account that carries it. An empty field names nobody.
   * - **When.** Once, as the request opens, from the live record; the people
   *   are kept with the request and every later door reads those. A resubmitted
   *   request, or a later step, reads the record again. A record that cannot
   *   be read, or a field it does not have, does not open the step: going on
   *   without the exclusion could let in the person it names.
   * - **What it does.** Everything `excludeSubmitter` does, for these people:
   *   at the opening (the fallback and the administrators included), as an
   *   out-of-office substitute, at a reassignment, at the SLA escalation, and
   *   at the decision itself, the administrator override included. Only an
   *   approval is refused: rejecting, sending back and recalling keep their
   *   own rules. The two keys are independent, and work together.
   * - **How many approvals.** `minApprovals` is counted before these people
   *   are taken off. A `quorum`, or a group of a `per_group` step, that is left
   *   with fewer people than it asks is filled by `onEmptyApprovers`, so that
   *   naming somebody in a field never lowers what the step asks.
   * - **Absent when off**, as {@link ApprovalNodeConfig.excludeSubmitter} is:
   *   a node that does not author the key parses to what it parsed to before.
   *   `onEmptyApprovers: 'auto_approve'` is refused beside it
   *   ({@link checkExcludedUsersPolicyPairing}).
   */
  excludeUsersInFields: z.array(
    z.string().min(1).regex(/^[^\s.]+$/, 'Name one field of the record, such as `created_by`: no path through a dot and no spaces.')
      .meta({
        description: 'A field of the record that holds one or more users',
        xRef: { kind: 'object-field', objectSource: '$trigger' },
      }),
  ).min(1).optional().describe(
    'Keeps more people from approving this step: whoever these fields of the record hold when the request opens, '
    + 'such as the person who created it, is taken off the approvers, whichever way they were found. Each entry '
    + 'is the name of a user field, for example `created_by`. The number of approvals the step asks for stays the '
    + "same: if too few people are left, the step's `onEmptyApprovers` policy names who decides in their place. "
    + "So `'auto_approve'` cannot be chosen alongside this option. Make these fields read-only for the people "
    + 'they are meant to keep out.',
  ),

  /**
   * [#47665] The step is decided only by the people it names. Every other way
   * to decide, move or end a WAITING request of the step is closed:
   *
   * - **An administrator** who holds no place on it may not approve, reject or
   *   recall it. They may reassign it only when nobody on the step, stand-by
   *   approvers included, can decide it any more, and then only to another
   *   person, never to themselves; a reassignment of that kind is recorded as
   *   an override. Without that one door a request whose approvers have all
   *   left could never be decided.
   * - **The administrators `onEmptyApprovers: 'admin_rescue'` asks** (the
   *   default) where the step finds nobody are on the slate to hand the request
   *   on, by that same door, and may not decide it. Where they stand in only
   *   for some places of the step, those are the places they hand on.
   *   `'fallback'` names who decides instead, and `'fail'` opens no request.
   * - **An approver** may not hand their place to somebody else.
   * - **An out-of-office substitute** is not put in an approver's place as the
   *   request opens.
   * - **The submitter** may not recall it, nor may anyone `recallBy` names.
   *
   * "Can decide" is asked when the administrator reassigns: some place is held
   * by an account that exists, is not banned, is a member where the request
   * needs one, and is not kept out by `excludeSubmitter` or
   * `excludeUsersInFields`. A read that fails is never "nobody".
   *
   * A request sent back for changes is not waiting: its submitter resubmits or
   * recalls it as on any step. The system itself is not held by this key.
   *
   * - **Settings that would open another way** are refused beside it
   *   ({@link checkNamedApproversOnlyPairing}).
   * - **Absent when off**, as `excludeSubmitter` is, and read from the
   *   request's opening snapshot: switching it changes the requests that open
   *   from then on.
   *
   * Read by `plugin-approvals` (`approval-service/named-approvers.ts`).
   */
  namedApproversOnly: z.boolean().optional().describe(
    'Leaves the decision to the approvers this step names: when on, nobody else can approve, reject, hand over or '
    + 'take back a waiting request. An administrator cannot decide it in their place, an approver cannot pass it to '
    + 'somebody else, an out-of-office substitute is not asked, and the person who submitted it cannot withdraw it. '
    + 'Only when nobody on the step can decide any more, for example because they have all left, may an administrator '
    + 'reassign it, to another person and never to themselves. If the step finds nobody as it starts, the '
    + "administrators whom `onEmptyApprovers: 'admin_rescue'` (the default) asks may likewise only reassign the "
    + "request; `'fallback'` names who decides instead, and `'fail'` stops the flow. "
    + 'Name stand-by approvers (`standbyApprovers`) for when the approvers are away. An '
    + "`escalation` that reassigns, approves or rejects, `onEmptyApprovers: 'auto_approve'` and "
    + "`recallBy: 'record_editors'` cannot be chosen alongside this option. Off by default.",
  ),

  /**
   * [#47725] People who may decide a request of this step without being asked.
   * Same shape as `approvers` ({@link ApprovalNodeApproverSchema}), resolved by
   * the same resolver as the request opens and kept with the request.
   *
   * - **Not asked**: no notification, no entry among the requests waiting for
   *   them, no place in `pending_approvers`, and not counted among the
   *   approvals the step needs (so a `group` on an entry counts for nothing).
   * - **They may open the request and decide it.** Their decision ends the
   *   step whatever `behavior` says, as an administrator's override does, and
   *   its history says that a stand-by approver decided. Somebody who is also
   *   an approver of the step decides as that approver.
   * - **Nothing else**: they may not reassign, send back or recall through it.
   * - **`excludeSubmitter` and `excludeUsersInFields` hold for them.**
   * - **A list that finds nobody changes nothing**: it never takes the
   *   `onEmptyApprovers` route, which is about `approvers` alone.
   *
   * Read by `plugin-approvals` (`approval-service/named-approvers.ts`).
   */
  standbyApprovers: z.array(ApprovalNodeApproverSchema).min(1).optional().describe(
    'People who may decide this step in place of its approvers, without being asked: they get no notification, and '
    + 'the request is not among those waiting for them, but they can open it and approve or reject it. One decision '
    + 'by a stand-by approver completes the step, even when several approvals are needed, and the history says a '
    + 'stand-by approver took it. Useful when the approvers are away, above all beside `namedApproversOnly`. If '
    + 'nobody is found, the step works as if the list were empty.',
  ),

  /**
   * How multiple approvers combine (#3266):
   *  - `first_response` — any one approval (or rejection) finalizes the node.
   *  - `unanimous` — every resolved approver must approve.
   *  - `quorum` — `minApprovals` of N approvals finalize (M-of-N collective sign-off).
   *  - `per_group` — each `group` (see approver `group`) must reach `minApprovals`
   *    approvals (default 1), i.e. one-from-each-group sign-off (会签).
   * In every mode a single rejection finalizes the node as `rejected` (one veto).
   * Weighted voting and approval-matrix governance are enterprise
   * (objectstack-ai/cloud#861), not here.
   */
  behavior: z.enum(['first_response', 'unanimous', 'quorum', 'per_group']).default('first_response')
    .describe(
      'How several approvers decide: the first answer wins (the default), everyone must approve, a minimum '
      + 'number must approve, or one from each group must approve. Any single rejection rejects the step',
    ),

  /**
   * Threshold for `quorum` (total approvals required, M of N) and `per_group`
   * (approvals required from EACH group). Omitted, the threshold follows the
   * behaviour rather than a fixed 1: `quorum` requires every resolvable
   * approver, `per_group` requires one approval per group. Clamped at runtime
   * so it can never exceed the resolvable approver count (no deadlock).
   */
  minApprovals: z.number().int().min(1).optional()
    .describe(
      'How many approvals this step needs: in total when a minimum number must approve, or from each group '
      + 'when one from each group signs off. Omitted ⇒ all resolvable approvers for quorum, 1 per group for per_group',
    ),

  /** Lock the triggering record from edits while this node is pending. */
  lockRecord: z.boolean().default(true).describe('Stop anyone editing the record while it waits for this approval'),

  /**
   * [ADR-0019 amendment R6, #40399] Whether a request of this node that ends
   * without its approval puts the record back: a reject (by an approver, the
   * revision limit or an escalation), a recall (pending, by override, or from
   * the revise window) and an abandonment by the platform write the fields the
   * triggering save changed back to their values before that save. It acts
   * only where the request holds prior values, which an update of the record
   * that started the run records; a create, a manual submit or a schedule
   * start records none. On by default; `false` keeps the submitted values, as
   * before. Read on the node whose request ends.
   */
  restorePriorValues: z.boolean().default(true).describe(
    'Put the record back to its values before the save that started the approval when a request of this step is '
    + 'rejected, recalled or abandoned; only an approval started by an update of the record has values to put back',
  ),

  /**
   * [#45520] Who tells the submitter how the approval ended: the platform (the
   * default) or this flow, for both outcomes or for one of them. A flow whose
   * own `notify` step tells the submitter sets it, so that one decision does
   * not reach them twice (`approval.approved` / `approval.rejected` beside the
   * flow's own notice).
   *
   * - **The outcomes are set apart** because a flow often tells the submitter
   *   only one of them: `flow_on_approve` and `flow_on_reject` are named for
   *   the step's `approve` and `reject` out-edges, and the platform keeps
   *   telling the other outcome.
   * - **The step whose decision ended the approval counts**, since its edge is
   *   the one that leads to the flow's `notify` step. A step that is left on
   *   the default costs a second notice, never silence.
   * - **Read from the request's opening snapshot**, as every setting of the
   *   step is, so it belongs to the flow version the waiting run goes on in.
   * - **No run checks that the flow sends something.** The platform's notice
   *   is off for the outcome this names, also when the flow's own notice fails
   *   or is never reached. `flow-approval-outcome-untold` (`@objectstack/lint`)
   *   warns the author where no step behind that edge can tell anybody and the
   *   run can end there without opening a later approval.
   * - **Not {@link ApprovalEscalation.notifySubmitter}**, which is about a
   *   missed deadline and also covers the escalation's own automatic decision.
   *
   * Read by `plugin-approvals` (`ApprovalNotifier.notifyDecisionOutcome`).
   */
  outcomeNotice: z.enum(['platform', 'flow', 'flow_on_approve', 'flow_on_reject']).default('platform').describe(
    'Who tells the person who submitted the request how it ended. By default the platform tells them, in their '
    + 'inbox and by e-mail. Choose the flow when it sends its own notice, for both outcomes or only when the request '
    + 'is approved or rejected, so that they are not told twice; the platform then sends nothing for that outcome '
    + 'and does not check that the flow really sends something. It is read on the step whose decision ends the '
    + "approval. 'platform' (default) sends the platform's notice; 'flow' leaves both outcomes to the flow; "
    + "'flow_on_approve' leaves only an approval to it, 'flow_on_reject' only a rejection",
  ),

  /**
   * [#46496] Who, beside an administrator, may take a waiting request of this
   * step back (recall it): only the person who submitted it (`submitter`, the
   * default), or also whoever may edit the record (`record_editors`), so that
   * a colleague can release a record whose submitter is away.
   *
   * - **"May edit the record"** is the platform's own judgement of an update
   *   of that record by that person, asked when they recall
   *   (`ISecurityService.explain`, `allowed` and `record.visible` both true),
   *   as attachments and comments ask it. The approval's own lock is no part
   *   of it. It is about the record, not about each field or validation rule,
   *   and on an object everyone may edit it is everyone.
   * - **A person of the organization only**: an agent, a service principal, a
   *   guest and an external member are not admitted by it.
   * - **A pending request only.** A returned request stays with its submitter:
   *   its record is not locked.
   * - **What the colleague sees** before the recall is the request row, not its
   *   snapshot, history, comments or files. That read is the object's own
   *   switch, `enable.approvalsVisibleToReaders`.
   * - **The record goes back** by {@link ApprovalNodeConfig}'s
   *   `restorePriorValues`, also in fields the colleague may not write.
   * - **Read from the request's opening snapshot**, as every setting of the
   *   step is; anything but the literal `record_editors` there reads as
   *   `submitter`.
   *
   * Read by `plugin-approvals` (`approval-service/record-editor-recall.ts`).
   */
  recallBy: z.enum(['submitter', 'record_editors']).default('submitter').describe(
    'Who may take a waiting request back, beside an administrator, who always can unless the step is left to its '
    + 'named approvers. By default only the person who submitted it. Choose the people who may edit the record when '
    + 'a colleague must be able to release it while that person is away; on an object everyone may edit, that is everyone in the organization. Taking it back unlocks '
    + 'the record and puts it back to its values before the save that started the approval, also in fields the '
    + 'colleague may not change themselves, and the person who submitted it is told. It covers a waiting request '
    + "only: one sent back for changes stays with its submitter. 'submitter' (default) is the submitter alone; "
    + "'record_editors' adds everyone who may edit the record",
  ),

  /**
   * Field on the business object to mirror the request status onto
   * (`pending`/`approved`/`rejected`/`recalled`). Should be readonly on the
   * object. Omitted ⇒ status is exposed only via `sys_approval_request`.
   */
  approvalStatusField: z.string().optional()
    // `xRef` marks this string as a typed reference (ADR-0018 §configSchema):
    // the Studio designer renders an object-field picker instead of free text.
    // `objectSource: '$trigger'` resolves the field catalog from the flow's
    // trigger object (the record this approval acts on). A single `.meta()`
    // carries both description and the annotation so neither is dropped.
    .meta({
      description: 'A field on the record that shows where its approval stands (pending, approved, rejected or recalled); make it read-only',
      xRef: { kind: 'object-field', objectSource: '$trigger' },
    }),

  /**
   * #3447 P2: what happens when approver resolution yields NO concrete person
   * at node entry (an empty expression result, an unstaffed position, an empty
   * multi-select field, …):
   *  - `admin_rescue` (default) — open the request on the request
   *    organization's administrators instead: the people holding its
   *    organization-admin capability (ADR-0095 D3), as ordinary approvers in
   *    their inbox, told on opening, deciding with an ordinary approval. Warns
   *    loudly. The only option that neither waves the record through nor kills
   *    the run — approval's job is to gatekeep, so an empty slate must never
   *    silently pass. An organization with no administrator leaves the request
   *    on the empty slate, decidable only by a privileged admin's override
   *    (#3424).
   *  - `fail` — the node fails (fault edge / run failure). Choose when an empty
   *    slate can only mean a configuration bug.
   *  - `auto_approve` — skip the request and continue down the `approve` edge
   *    with `output.autoApproved = true`. The DingTalk/Feishu default; opt-in
   *    here because it silently waves the record through. Refused beside
   *    `excludeSubmitter: true` ({@link checkExcludeSubmitterPolicyPairing}) and
   *    beside `excludeUsersInFields` ({@link checkExcludedUsersPolicyPairing}).
   *  - `fallback` — open the request on {@link ApprovalNodeConfig.fallbackApprovers}
   *    instead: the way to NAME who decides, rather than leave it to the
   *    organization's administrators. Measured elsewhere as
   *    Entra's "Add fallback" and Odoo's "If empty, the approval is done by an
   *    Administrator or Approver" — taken here at the NODE, not on the
   *    `manager` rung: all five graph approver types share the same dead end
   *    (a lookup that finds nobody leaves a `type:value` literal no user can
   *    act on), and the node is already where emptiness is decided.
   *
   * The fallback slate is resolved by the SAME resolver as `approvers`, so
   * every approver type, OOO delegation and `per_group` tagging behaves
   * identically on it. A fallback that itself resolves to nobody degrades to
   * `admin_rescue` — the run is never killed and the record is never waved
   * through by a policy that only asked for different people.
   */
  onEmptyApprovers: z.enum(['admin_rescue', 'fail', 'auto_approve', 'fallback']).default('admin_rescue')
    .describe(
      'What happens when this step finds no one to approve: by default the organization\'s administrators '
      + 'decide; you can instead name backup approvers, fail the step, or approve it automatically. '
      + "'admin_rescue' (default) opens the request on the administrators; 'fallback' opens it on "
      + "fallbackApprovers instead, naming who decides; 'fail' fails the step; 'auto_approve' approves it "
      + 'with no one deciding',
    ),

  /**
   * Who takes the request when `onEmptyApprovers` is `'fallback'` and the
   * primary slate resolved to nobody. Same shape as `approvers` —
   * {@link ApprovalNodeApproverSchema}, deliberately NOT a second approver
   * shape: a fallback that could not express `{ type: 'position' }` or a
   * `group` would be a dialect of the key it backs up.
   *
   * Required iff the policy is `'fallback'`, and refused otherwise — both
   * arms are enforced by {@link checkFallbackApproversPairing}. The second arm
   * is the load-bearing one: a `fallbackApprovers` list under any other policy
   * is read by nothing, and a node that quietly ignores half its config is the
   * exact ADR-0078 trap this shape was closed against.
   *
   * Prefer a target that cannot itself resolve empty — a literal `user`, or
   * `{ type: 'org_membership_level', value: 'owner' }`.
   */
  fallbackApprovers: z.array(ApprovalNodeApproverSchema).min(1).optional()
    .describe(
      "Backup approvers who decide when this step finds no one else. Read only when onEmptyApprovers is 'fallback'",
    ),

  /**
   * #3447 P2: keys a decision may carry as structured outputs
   * (`decide(..., { outputs })`). The AUTHOR declares the keys; approvers only
   * fill values — the same trust model as a `screen` node's author-defined
   * fields. Accepted outputs resume the run as `<nodeId>.<key>` flow variables
   * (never bare names, so an approver can't shadow author variables), where a
   * later node's `expression` approver can read them
   * (`vars.<nodeId>.picked_departments`) — "the previous approver picks the
   * next step's approvers" without a record-field detour. A decision carrying
   * undeclared keys is rejected; `decision` / `requestId` are reserved.
   *
   * An entry is either a bare key (a plain text input in the decision UI,
   * taking one value) or a TYPED declaration — `{ key, type, multiple }` — that
   * tells the decision UI
   * to render a picker instead of free text, sourced like the approver type of
   * the same name ({@link DecisionOutputDefSchema}'s `type`): `user` /
   * `department` / `team` → a record picker committing ids, `position` → the
   * position registry, committing machine names. `multiple: true` collects an
   * ARRAY of them (the natural fan-out shape for an `expression` approver
   * downstream). The runtime enforces the declaration at the decision:
   * `multiple: true` takes a list with no entry twice and an absent or false
   * `multiple` takes one value, for every entry (`text` and bare keys
   * included, judged by shape only); a picker value must also name
   * a record id (`user` / `department` / `team`) or the machine name of a
   * position someone holds (`position`). A mismatch is refused with
   * `400 VALIDATION_FAILED` naming `outputs.<key>` before any write.
   */
  decisionOutputs: z.array(z.union([
    z.string(),
    DecisionOutputDefSchema,
  ])).optional()
    .describe(
      "Extra answers the approver gives with the decision, such as who approves a later step; later steps read "
      + 'them. Each entry is a plain name (a text box) or { key, type, multiple } to show a picker',
    ),

  /** Optional per-node SLA escalation. */
  escalation: ApprovalEscalationSchema.optional().describe('A deadline for this step, and what happens when it passes'),

  /**
   * ADR-0044: maximum send-backs-for-revision per (run, node). A send-back
   * that would exceed the budget auto-rejects instead (the run resumes down
   * the `reject` edge with `output.autoRejected = true`), so instances cannot
   * orbit the revise loop forever. `0` disables send-back (always
   * auto-rejects). Only meaningful when the node has a `revise` out-edge.
   */
  maxRevisions: z.number().int().min(0).default(3)
    .describe('How many times a request can be sent back for changes before it is rejected automatically (0 turns send-back off)'),
}).superRefine(checkFallbackApproversPairing).superRefine(checkExcludeSubmitterPolicyPairing)
  .superRefine(checkExcludedUsersPolicyPairing).superRefine(checkNamedApproversOnlyPairing));
export type ApprovalNodeConfig = z.input<typeof ApprovalNodeConfigSchema>;
/** Post-parse shape of {@link ApprovalNodeConfig} — defaults applied, transforms run (ADR-0122). */
export type ApprovalNodeConfigParsed = z.infer<typeof ApprovalNodeConfigSchema>;

/**
 * JSON Schema for {@link ApprovalNodeConfigSchema}, memoized.
 *
 * Published on the Approval action descriptor's `configSchema`
 * (ADR-0018/0019) so the **engine** is the single source of truth for the
 * node's config contract: the Studio flow designer renders the Approval node's
 * property form from this schema (rather than a hardcoded client form), and the
 * same schema backs `registerFlow()` config validation. Derived with Zod v4's
 * `z.toJSONSchema` in `input` mode (the author-facing shape — default-bearing
 * fields are optional). Lazily computed so the wrapped schema is only resolved
 * when a descriptor is actually built.
 */
let cachedApprovalNodeConfigJsonSchema: unknown;
export function getApprovalNodeConfigJsonSchema(): unknown {
  if (cachedApprovalNodeConfigJsonSchema === undefined) {
    cachedApprovalNodeConfigJsonSchema = z.toJSONSchema(ApprovalNodeConfigSchema, {
      target: 'draft-2020-12',
      io: 'input',
      // Approval config has no unrepresentable constructs today; keep the
      // designer resilient if one is ever added rather than throwing at boot.
      unrepresentable: 'any',
    });
  }
  return cachedApprovalNodeConfigJsonSchema;
}
