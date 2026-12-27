// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Coverage manifest — the soul of the showcase.
 *
 * This module declares *what the showcase is supposed to cover* and provides
 * the helpers the coverage test uses to prove it. The test (see
 * `test/coverage.test.ts`) introspects the protocol's own contracts at TWO
 * levels and asserts the showcase keeps up with both:
 *
 *   • Kind level — `DEFAULT_METADATA_TYPE_REGISTRY` (the definitive list of
 *     metadata kinds). Every kind must be either `demonstrated` (with the
 *     files that prove it) or explicitly `waived` (with a reason and a
 *     GitHub issue). A new registry kind fails CI until it is accounted for,
 *     and a silently-dropped demo fails the file-existence check. No kind
 *     can go missing without leaving a paper trail (Prime Directive #10:
 *     never advertise a capability the runtime doesn't deliver — and never
 *     let a gap hide).
 *
 *   • Variant level — the spec's own Zod enums (`FieldTypeSchema`,
 *     `ChartTypeSchema`, `ReportType`, `ActionType`, `ACTION_LOCATIONS`).
 *     Every member must appear at least once across the registered metadata.
 *
 * Because the expected sets come from the *spec*, the tests fail
 * automatically when the platform gains a new kind, field type, chart type,
 * or report type that the showcase has not yet demonstrated — keeping this
 * example a living conformance fixture, not a static snapshot.
 */

import type { MetadataType } from '@objectstack/spec/kernel';

/**
 * Kind-level coverage entry: either the showcase demonstrates the kind (and
 * `files` point at the proof, relative to the package root), or it is waived
 * with a reason and the GitHub issue that tracks closing the gap.
 */
export type KindCoverage =
  | { status: 'demonstrated'; files: string[]; notes?: string }
  | { status: 'waived'; reason: string; issue: string };

const ISSUE = {
  aiDeferred: 'https://github.com/objectstack-ai/objectstack/issues/2610',
  noAuthoringSurface: 'https://github.com/objectstack-ai/objectstack/issues/2613',
} as const;

/**
 * Every metadata kind in `DEFAULT_METADATA_TYPE_REGISTRY`, accounted for.
 * The coverage test enumerates the registry and fails on any kind missing
 * here (new platform kind) or any entry the registry no longer knows
 * (stale manifest).
 */
export const KIND_COVERAGE: Record<MetadataType, KindCoverage> = {
  // ── data ──
  object: {
    status: 'demonstrated',
    files: ['src/data/objects/index.ts', 'src/data/objects/field-zoo.object.ts'],
    notes:
      'Also carries the validation-rule surface: rules are authored inline via object `validations` (the `validation` KIND was retired in #4509 — ADR-0088 — because a standalone rule had no way to name the object it validated). Every declared rule type is write-path enforced (rule-validator dispatches all of state_machine/script/cross_field/format/json_schema/conditional — ADR-0020 "no silent no-ops", closing the #1475 gap) and each is demonstrated: state_machine (task/project), script+cross_field (project), format/json_schema/conditional (account). Field-level requiredWhen/readonlyWhen are likewise enforced and demonstrated on invoice.',
  },
  // [#28574] A registry kind since an extension became an authorable item of a
  // writable package. The showcase's own extension is the code half (the stack's
  // `objectExtensions`, also tracked in STACK_COLLECTION_COVERAGE); the runtime
  // half is `PUT /api/v1/meta/object_extension/<target>?package=<pkg>`.
  object_extension: {
    status: 'demonstrated',
    files: [
      'src/data/extensions/account.extension.ts',
      'src/data/extensions/user.extension.ts',
      'src/data/extensions/organization.extension.ts',
    ],
    notes: 'One on an object of this app, and one field each on the platform\'s Users and Organizations. Authored in code as an `objectExtensions` entry; the same body is an `object_extension` item when a writable package saves it through `/api/v1/meta`.',
  },
  field: {
    status: 'demonstrated',
    files: ['src/data/objects/field-zoo.object.ts'],
    notes:
      'FieldSchema is authored inline on objects (the stack DSL has no standalone `fields` collection); field-zoo exhausts every field type — see the variant-level test.',
  },
  // `validation` was retired as a KIND in #4509 (ADR-0088) — the coverage test
  // fails on any entry the registry no longer knows. The rules themselves are
  // unchanged and still demonstrated; that coverage moved onto `object`, which
  // is where they are authored.
  hook: { status: 'demonstrated', files: ['src/data/hooks/index.ts'] },
  seed: { status: 'demonstrated', files: ['src/data/seed/index.ts'] },
  mapping: {
    status: 'demonstrated',
    files: ['src/data/mappings/index.ts'],
    notes:
      'Named import mapping resolved via mappingName at POST /data/:object/import (#2611); promoted to a registry kind per the ADR-0088 admission test.',
  },
  picklist: {
    status: 'demonstrated',
    files: ['src/data/picklists/lead-source.picklist.ts'],
    notes:
      'One shared list (`showcase_lead_source`) bound by `showcase_account.lead_source` and `showcase_contact.lead_source`; each field is served with the resolved options and `picklist` kept.',
  },
  // [#39536] The stored twin of `objectExtensions` for a shared list: a
  // writable package's item adding values to a picklist another package owns.
  picklist_extension: {
    status: 'waived',
    reason:
      'An item of this kind is STORED: a writable package adds values (each ending in `__c`) to an installed package\'s picklist at runtime, through `/api/v1/meta/picklist_extension/<list>?package=<pkg>`. A code package cannot ship a stored item, so the showcase demonstrates only its code half, the `picklistExtensions` entry on `showcase_lead_source` (see `STACK_COLLECTION_COVERAGE.picklistExtensions`); the item\'s body is that same shape.',
    issue: 'https://github.com/objectstack-ai/objectstack/issues/39699',
  },

  // ── ui ──
  view: { status: 'demonstrated', files: ['src/ui/views/task.view.ts', 'src/ui/views/project.view.ts'] },
  // [ADR-0159] Public forms (feedback, the web-to-lead contact form) and the task's layout forms, each opened by an action.
  form: { status: 'demonstrated', files: ['src/ui/forms/feedback.form.ts', 'src/ui/forms/inquiry.form.ts', 'src/ui/forms/task.form.ts'] },
  page: { status: 'demonstrated', files: ['src/ui/pages/index.ts'] },
  dashboard: {
    status: 'demonstrated',
    files: ['src/ui/dashboards/chart-gallery.dashboard.ts', 'src/ui/dashboards/revenue-pulse.dashboard.ts'],
    notes:
      'revenue-pulse also demonstrates dashboard-level filters (framework#2501): dateRange + globalFilters driving two objects via per-widget filterBindings.',
  },
  app: { status: 'demonstrated', files: ['src/ui/apps/index.ts'] },
  action: {
    status: 'demonstrated',
    files: ['src/ui/actions/index.ts'],
    notes:
      "Every ActionType (script/url/flow/modal/api/form). `ActionParamGalleryAction` additionally exercises the ADR-0059 param-dialog widgets: one inline param per non-trivial type (richtext/color/date/select/number/autonumber) plus image/file uploads with multiple/accept/maxSize and the upload guard. `PortfolioSnapshotAction` is the OBJECT-LESS specimen (framework#3913): it declares no `objectName`, so it keys at `global` — the app's only live exerciser of object-less dispatch and of both object-less URL shapes (`/actions/global/:action` and `/actions//:action`).",
  },
  report: { status: 'demonstrated', files: ['src/ui/reports/index.ts'] },
  dataset: { status: 'demonstrated', files: ['src/ui/datasets/index.ts'] },

  // ── automation ──
  flow: { status: 'demonstrated', files: ['src/automation/flows/index.ts'] },
  // `job` is only demonstrated end-to-end if its handler actually resolves —
  // the declaration alone left the sweep registered and never run (#4774).
  job: {
    status: 'demonstrated',
    files: ['src/automation/jobs/index.ts', 'src/automation/jobs/sweep-project-health.ts'],
  },

  // ── system ──
  datasource: {
    status: 'demonstrated',
    files: ['src/system/datasources/showcase-external.datasource.ts'],
  },
  external_catalog: {
    status: 'waived',
    reason:
      'PERMANENT by design (ADR-0088): a runtime-created snapshot produced by Setup → Datasources → Sync (ADR-0062). A package shipping one would be stale on arrival; the showcase demos the federation flow that produces it.',
    issue: ISSUE.noAuthoringSurface,
  },
  // [#5271] `api` graduated from STACK_COLLECTION_COVERAGE into the registry:
  // it is now a real metadata kind (`DEFAULT_METADATA_TYPE_REGISTRY` +
  // `BUILTIN_METADATA_TYPE_SCHEMAS`), so its coverage is owned here. The notes
  // below moved verbatim from the old `STACK_COLLECTION_COVERAGE.apis` entry —
  // the proof did not change, only which manifest is responsible for it.
  api: {
    status: 'demonstrated',
    files: ['src/system/apis/index.ts'],
    notes:
      'Declarative ApiEndpoint metadata (object_operation + flow targets), MEASURED on a real boot rather than asserted: packages/qa/dogfood/test/showcase-declarative-endpoints.dogfood.test.ts boots the showcase through the artifact-ingestion path and proves each declared path is matched and executed (the find endpoint answers byte-identically to the built-in /data route for the same operation), that `authRequired` denies anonymous with 401, that `cacheTtlSeconds: 30` reaches the wire as Cache-Control on successes only, and that /openapi.json and GET /meta/api describe exactly what is mounted. This entry read "demonstrated … executed by the runtime dispatcher (handleApiEndpoint)" once BEFORE that was true — #4936 measured it and found a bare 404 on every declared path, which is why the waiver stood from #4936 until the #5040 executor landed. It is restored to `demonstrated` only because a real-boot test now fails if any of it stops being true (#5040 E8 / #5112). The `router` kind stays retired: code-only (ADR-0088). The app mounts no route handler of its own: the recalc behind the two `api` actions is a declared flow endpoint too (`showcase_recalc_estimates_api`), and the same file pins that its flow writes as the caller — a recalc by an admin updates the estimate, a caller without edit rights is refused by the security layer with nothing written, for one task and for a selection alike.',
  },
  translation: { status: 'demonstrated', files: ['src/system/translations/index.ts'] },
  email_template: { status: 'demonstrated', files: ['src/system/emails/index.ts'] },
  doc: {
    status: 'demonstrated',
    files: ['src/docs/showcase_index.md', 'src/docs/showcase_tour_data.md'],
    notes: 'Includes the five per-domain guided-tour docs (showcase_tour_*) with live metadata embeds (ADR-0051).',
  },
  book: {
    status: 'demonstrated',
    files: ['src/system/books/index.ts'],
    notes: 'ShowcaseBook curates a Guided Tour group in fixed domain order.',
  },

  // ── security ──
  permission: {
    status: 'demonstrated',
    files: ['src/security/permission-sets.ts'],
    notes:
      'Full ADR-0090 authoring surface: CRUD+FLS+RLS, scope depth (own/org read-write asymmetry; hierarchy depths are enterprise hierarchy-security), VAMA, system permissions, the isDefault everyone-suggestion (D5), guest-safe capability (D9), and adminScope delegated administration (D12). Snapshot-gated by access-matrix.json (D6). tabPermissions is not demoable in a single-app package (ADR-0019 D3).',
  },
  position: {
    status: 'demonstrated',
    files: ['src/security/positions.ts'],
    notes: 'Flat positions only (no hierarchy — ADR-0090 D3); everyone/guest are built-in anchors, never declared.',
  },
  // [#41796, ADR-0168 D3.2] A customer's adjustment of an installed app's position.
  position_extension: {
    status: 'waived',
    reason:
      'Only an app\'s paired `.custom` package writes one (ADR-0168 D3): the showcase is an app, not a pair, so declaring `positionExtensions` here would be refused at `os validate` and at install. An item of this kind is STORED by the customer through `/api/v1/meta/position_extension/<position>?package=<app id>.custom`, adding or removing permission sets on the app\'s position.',
    issue: 'https://github.com/objectstack-ai/objectstack/issues/41796',
  },
  // [#41797, ADR-0168 D3.3] A customer's adjustment of an installed app's permission set.
  permission_extension: {
    status: 'waived',
    reason:
      'Only an app\'s paired `.custom` package writes one (ADR-0168 D3): the showcase is an app, not a pair, so declaring `permissionExtensions` here would be refused at `os validate` and at install. An item of this kind is STORED by the customer through `/api/v1/meta/permission_extension/<set>?package=<app id>.custom`, changing cells of the app\'s permission set.',
    issue: 'https://github.com/objectstack-ai/objectstack/issues/41797',
  },
  // [#5961] `capability` graduated into the registry (schema + entry, code-only:
  // allowRuntimeCreate/allowEnvironmentOverlay both false — ADR-0066 D1). The showcase
  // has declared capabilities since ADR-0066 landed; the registry entry only
  // made the kind's coverage ownable here.
  capability: {
    status: 'demonstrated',
    files: ['src/security/capabilities.ts'],
    notes:
      'Package-declared authorization capabilities (`capabilities: allCapabilities` in objectstack.config.ts), served from the security catalog under the package (ADR-0131 D3). Code-only kind: runtime creation answers 403 not_creatable, which protocol.capability-write-door.test.ts pins.',
  },
  // [ADR-0131 D6] `sharing_rule` joined the registry as a code-only kind (regime C).
  sharing_rule: {
    status: 'demonstrated',
    files: ['src/security/sharing-rules.ts'],
    notes:
      'Regime C (ADR-0131 D6): package-declared rules (`sharingRules` in objectstack.config.ts), served from the registry and switched off through the activation ledger (POST /api/v1/security/_activation/sharing_rule/:name). Organizations author their own through POST /api/v1/sharing/rules. Code-only kind: PUT /meta/sharing_rule/:name answers 403 NOT_CREATABLE (NOT_OVERRIDABLE over a declared rule), which runtime meta-sharing-rule-door.test.ts pins.',
  },
  // [ADR-0142 D1/D5] Ownership queues and the assignment rules that route inserted
  // rows into them joined the registry as code-only kinds. Waived until a fixture
  // app adopts them: an assignment rule changes who owns a newly inserted row, so
  // adding one to the showcase is fixture work with its own review.
  queue: {
    status: 'waived',
    reason:
      'Not yet demonstrated. The runtime is proven by suites (plugin-sharing ownership-queue, the plugin-security queue gate, the approvals queue approver), but no showcase object is routed through a queue yet; the adoption phase of ADR-0142 (#25769) brings the first app that declares one.',
    issue: 'https://github.com/objectstack-ai/objectstack/issues/25769',
  },
  assignment_rule: {
    status: 'waived',
    reason:
      'Not yet demonstrated, for the same reason as `queue`: a declared assignment rule routes every matching insert that arrives with no owner, so it lands with the app that adopts queues (ADR-0142 adoption phase, #25769) rather than inside the showcase\'s existing objects.',
    issue: 'https://github.com/objectstack-ai/objectstack/issues/25769',
  },

  // ── ai ──
  agent: {
    status: 'waived',
    reason:
      'Not yet demonstrated. Since ADR-0164 D1 a package may declare an agent of its own, within the authoring bounds (no platform name, no build surface, ask-surface skills only), run from the Studio test panel on one record; the chat agents ask/build stay the platform\'s. The run executor is cloud-only (ADR-0164 D4: an edition with no AI service answers 501), so the open framework cannot run a showcase agent; it exposes AI via @objectstack/mcp.',
    issue: ISSUE.aiDeferred,
  },
  tool: {
    status: 'waived',
    reason:
      'Deferred with the AI examples iteration — tools, bound through skills, are the primary third-party AI extension (ADR-0063; ADR-0164 D1 adds package agents) and belong here once the BYO-AI (MCP) verification story is worked out.',
    issue: ISSUE.aiDeferred,
  },
  ai_context: {
    status: 'demonstrated',
    files: ['src/ai/record-context.ai-context.ts'],
    notes:
      'Two context packs (ADR-0160): a project brief (own fields, a lookup read through to the account, its open tasks as a related list, filtered, ordered by due date and cut by `where` / `orderBy` / `limit`) and a task with its notes as a body (whole, or an outline read by anchor). Read by `get_record_context` over MCP; the service is wired in objectstack.config.ts plugins.',
  },
  knowledge_source: {
    status: 'demonstrated',
    files: ['src/ai/task-notes.knowledge-source.ts'],
    notes:
      'One knowledge source (ADR-0161 K4): the titles and notes of open tasks, with `status` and `priority` kept for filtering. `content` lists its fields by name — what is listed is what leaves the row store for the index. Loaded, built and kept in step by the knowledge service; read by `search_knowledge` over MCP as the caller. The service and the in-memory store the source names (`adapter: \'memory\'`) are wired in objectstack.config.ts plugins.',
  },
  skill: {
    status: 'waived',
    reason:
      'Deferred with the AI examples iteration — skills are the primary third-party AI extension (ADR-0063; ADR-0164 D1 adds package agents) and belong here once the BYO-AI (MCP) verification story is worked out.',
    issue: ISSUE.aiDeferred,
  },
};

/**
 * Stack collections that are not registry kinds but that the showcase tracks
 * for ≥ app-crm parity. Same demonstrated-or-waived contract as
 * `KIND_COVERAGE`.
 */
export const STACK_COLLECTION_COVERAGE: Record<string, KindCoverage> = {
  analyticsCubes: {
    status: 'demonstrated',
    files: ['src/data/analytics/showcase.cube.ts'],
    notes:
      'Served by the foundational analytics capability (/api/v1/analytics/*); complements the dataset semantic layer (ADR-0021).',
  },
  objectExtensions: {
    status: 'demonstrated',
    files: ['src/data/extensions/index.ts'],
    notes: 'Merged by the ObjectQL engine at registerApp (priority overlay): one on showcase_account, one on sys_user and one, with a `place`, on sys_organization.',
  },
  picklistExtensions: {
    status: 'demonstrated',
    files: ['src/data/picklists/lead-source.picklist.ts'],
    notes:
      'Appends `trade_show` to `showcase_lead_source` at registration; both bound fields are served with the merged list (test/shared-picklist-served.test.ts).',
  },
  // `apis` is NOT listed here any more: as of #5271 it is a registry kind, so
  // its coverage lives in `KIND_COVERAGE.api` above. Leaving a duplicate row in
  // this manifest — whose contract is "stack collections that are NOT registry
  // kinds" — would mean two places to update and one of them silently wrong.
  connectors: {
    status: 'demonstrated',
    files: ['src/system/connectors/index.ts', 'src/automation/flows/index.ts'],
    notes:
      'Both connector kinds are demonstrated. (1) Provider-bound INSTANCES (ADR-0097 / #2977) cover all three generic executors: StatusApiConnector declares `provider: rest` (inline config), StatusOpenApiConnector declares `provider: openapi` with its OpenAPI document referenced as a package-relative FILE PATH (#3016, read at boot and confined to the package root), and DevToolsMcpConnector declares `provider: mcp` against the in-repo stdio fixture (scripts/mcp-fixture.mjs, #3056) — spawned under the host declarativeStdio allowlist (#3055) and mapped tools/list → actions. All three are materialized into live, dispatchable connectors at boot; ShowcaseDeclarativeConnectorPingFlow calls the rest instance and ShowcaseMcpConnectorEchoFlow calls the mcp instance via connector_action, and all appear in GET /connectors. (2) Catalog DESCRIPTOR (#2612): ErpCatalogConnector has no provider, so it stays inert metadata; enabled:false marks the deliberate catalog entry and silences the boot audit. Plugin-registered connectors (ConnectorRestPlugin/ConnectorSlackPlugin in objectstack.config.ts) are also exercised by the connector flows.',
  },
};

/** List-view visualisation types (ListViewSchema `type`). */
export const LIST_VIEW_TYPES = [
  'grid',
  'kanban',
  'gallery',
  'calendar',
  'timeline',
  'gantt',
  'map',
  'chart',
] as const;

/**
 * Form-view layout types (FormViewSchema `type`). `split`, `drawer` and `modal`
 * left the enum when `type` became the form's layout only (ADR-0050): where a
 * form opens is the caller's open mode (`navigation.mode` on a list).
 */
export const FORM_VIEW_TYPES = ['simple', 'tabbed', 'wizard'] as const;

/**
 * Human/CI-readable map of each coverage dimension to where it is exercised.
 * Useful as documentation and as a checklist when extending the showcase.
 */
export const COVERAGE = {
  fieldTypes: {
    source: 'FieldTypeSchema',
    coveredBy: 'data/objects/field-zoo.object.ts (+ relationship/date/select fields on the backbone objects)',
  },
  relationships: {
    coveredBy: [
      'lookup → project.account, category.parent (self-referencing tree)',
      'master_detail → task.project, project_membership.{team,project}',
      'many-to-many → showcase_project_membership junction',
    ],
  },
  listViewTypes: {
    expected: LIST_VIEW_TYPES,
    coveredBy: 'ui/views/task.view.ts (all 8) + ui/views/project.view.ts',
  },
  formViewTypes: {
    expected: FORM_VIEW_TYPES,
    coveredBy: 'ui/forms/task.form.ts: showcase_task.form (simple), .tabbed, .wizard, plus .split (tabbed) and .quick (simple), each opened by a `type: \'form\'` action',
  },
  chartTypes: {
    source: 'ChartTypeSchema',
    coveredBy: 'ui/dashboards/chart-gallery.dashboard.ts (one widget per chart family)',
  },
  reportTypes: {
    source: 'ReportType',
    coveredBy: 'ui/reports/index.ts (tabular/summary/matrix/joined)',
  },
  actionTypesAndLocations: {
    source: 'ActionType + ACTION_LOCATIONS',
    coveredBy: 'ui/actions/index.ts (script/url/flow/modal/api/form across all locations)',
  },
  flowNodeTypes: {
    source: 'FlowNodeAction',
    coveredBy:
      'automation/flows/index.ts — CRUD quartet (create: InboundTaskWebhookFlow, update: ReassignWizardFlow, get+delete: InquiryPurgeFlow), screen/approval/wait/subflow/map/connector_action across the chain; BPMN gateway/boundary forms waived (FLOW_NODE_WAIVERS) in favor of the ADR-0031 structured containers.',
  },
  capabilityChains: {
    security:
      'security/* — positions + permission sets (CRUD + FLS + RLS + depth + VAMA + system/tab permissions + adminScope) + sharing rules (position & BU-subtree recipients) + per-object OWD (sharingModel) + seeded sys_business_unit tree + access-matrix.json gate (ADR-0090)',
    automation: 'automation/flows/index.ts (incl. approval nodes) + automation/webhooks/index.ts + automation/jobs/index.ts + system/emails/index.ts',
  },
  i18nAndTheming: {
    // `themes` was retired at #10485 (ADR-0049) — colour coverage now rides the
    // apps' `branding` blocks; `app.branding` is the one colour surface.
    coveredBy: 'system/translations/index.ts (en + zh-CN); app branding blocks (ui/apps/*)',
  },
  docs: {
    source: 'ADR-0046 (doc metadata)',
    coveredBy: 'src/docs/*.md — flat Markdown compiled to `doc` items: frontmatter title + first-heading title, cross-references with anchors, namespace-prefixed names',
  },
} as const;

/**
 * Built-in flow node types (FlowNodeAction) the showcase deliberately does
 * not author, with the reason. The coverage test asserts every OTHER member
 * of the enum appears in at least one flow, and that each waiver names a
 * real enum member with a substantive reason — same demonstrated-or-waived
 * contract as the metadata kinds.
 */
export const FLOW_NODE_WAIVERS: Record<string, string> = {
  parallel_gateway:
    'BPMN-interop lowering target — the author-facing form is the ADR-0031 structured `parallel` container (FanOutNotifyFlow); bpmn-mapping lowers it to the gateway pair.',
  join_gateway:
    'The AND-join half of the pair bpmn-mapping derives from a structured `parallel` container — never hand-authored in examples.',
  boundary_event:
    'BPMN-interop form; the author-facing equivalents the showcase demos are the ADR-0031 `try_catch` container (ResilientSyncFlow) and `wait` timers (TaskFollowUpFlow).',
};

/**
 * Collect every node `type` used across a set of flow definitions, including
 * nodes nested inside structured-container regions (ADR-0031: a `parallel` /
 * `loop` / `try_catch` container carries sub-graphs in its config).
 */
export function collectFlowNodeTypes(flows: Array<{ nodes?: Array<Record<string, unknown>> }>): Set<string> {
  const used = new Set<string>();
  const visitNodes = (nodes: unknown): void => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const n = node as Record<string, unknown>;
      if (typeof n.type === 'string') used.add(n.type);
      if (n.config) visitContainer(n.config);
    }
  };
  // Walk any nested { nodes: [...] } region a container config may carry.
  const visitContainer = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { for (const v of value) visitContainer(v); return; }
    const obj = value as Record<string, unknown>;
    for (const [key, v] of Object.entries(obj)) {
      if (key === 'nodes') visitNodes(v);
      else visitContainer(v);
    }
  };
  for (const flow of flows) visitNodes(flow.nodes);
  return used;
}

/** Collect every field `type` used across a set of object definitions. */
export function collectFieldTypes(objects: Array<{ fields?: Record<string, { type?: string }> }>): Set<string> {
  const used = new Set<string>();
  for (const obj of objects) {
    for (const field of Object.values(obj.fields ?? {})) {
      if (field?.type) used.add(field.type);
    }
  }
  return used;
}

/** Collect every list-view `type` from a set of `defineView` results. */
export function collectListViewTypes(views: Array<{ list?: { type?: string }; listViews?: Record<string, { type?: string }> }>): Set<string> {
  const used = new Set<string>();
  for (const view of views) {
    if (view.list?.type) used.add(view.list.type);
    for (const lv of Object.values(view.listViews ?? {})) {
      if (lv?.type) used.add(lv.type);
    }
  }
  return used;
}

/** Collect every form layout `type` from a set of `form` items (`defineForm` results, ADR-0159). */
export function collectFormViewTypes(forms: Array<{ type?: string }>): Set<string> {
  const used = new Set<string>();
  for (const form of forms) {
    if (form?.type) used.add(form.type);
  }
  return used;
}
