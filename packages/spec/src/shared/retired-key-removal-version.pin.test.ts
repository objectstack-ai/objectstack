// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Class pin: a retirement prescription names the release that removed it, and
 * the pin DERIVES that release from the ADR-0087 conversion entry instead of
 * trusting the sentence.
 *
 * Governing text, `retiredKey()`'s `@param guidance` (`./retired-key.ts`):
 * "State what replaced the key, the version that removed it, and the one-line
 * fix — this string IS the migration doc for anyone who hits it." A wrong
 * version there is wrong release text: it ships in every refusal, in every
 * JSON Schema `describe`, and in what `os validate` prints.
 *
 * ## The derivation
 *
 * `MetadataConversion.retiredAfter` is the last published `@objectstack/spec`
 * release whose authoring surface still accepted the old shape
 * (`../conversions/types.ts`). So the release that removed it is the first
 * stable release after `retiredAfter`, and the prescription names that
 * release's major:
 *
 *   - `retiredAfter` is the newest published stable release ⇒ nothing published
 *     refuses the shape yet, and the release `main` cuts next does. Its major is
 *     `PROTOCOL_MAJOR`, which `../kernel/protocol-version.ts` keeps in lockstep
 *     with the package major and, in Changesets pre mode with a pending major,
 *     lets name the major that release is about to publish. On the v18 train
 *     that is 18. On the 17.x line, where a retirement shipped as a minor,
 *     the same rule gave 17.
 *   - `retiredAfter` is older ⇒ a published release refuses it: the next one on
 *     the same line when the tree records one, else the first release of the
 *     next line.
 *
 * "The newest published stable release" is read off the tree, with no version
 * written here. It is the highest stable version the tree records: every
 * census release, every `retiredAfter` stamp, and the package label when the
 * label is stable. Under a stable label that is the label: `main` carries the
 * last release's label until the next one is cut, and
 * `retired-after.census.test.ts` holds every stamp and every census release at
 * or below it. Under a prerelease label (`18.0.0-next.N`) it is the highest
 * stamp: every retirement that lands then stamps the newest published stable
 * release (`../conversions/types.ts`). The committed census alone cannot
 * answer it, because the census trails the published line until it is
 * refreshed after a stable publish.
 *
 * ## The join
 *
 * `JOIN` maps a retired conversion id to the prescriptions an author meets for
 * its surface. A tombstone row reads the key's parse refusal and its
 * `[REMOVED]` description, which are the two channels. A refusal row reads the
 * refusal the surface answers, for a value or union-arm retirement that has no
 * key to tombstone. A todo row reads the TODO a data-at-rest conversion reports
 * for a stored shape it leaves as stored, which `os migrate meta` prints to the
 * owner. Two guards keep the join honest:
 *
 *   - every retired entry whose `retiredAfter` is the newest published stable
 *     release must have a row, so a future retirement cannot ship its
 *     prescription unjudged;
 *   - the rows must discriminate: at least one derives `PROTOCOL_MAJOR` and at
 *     least one derives an older major, so the derivation is exercised in both
 *     directions on real entries, never vacuously.
 *
 * The four older rows are entries a 17.x minor shipped. Each is `toMajor: 18`
 * like the rest, so `toMajor` cannot be what tells them apart. One of them,
 * the sub-day time interval, guards the opposite direction: a prescription for
 * a shape a 17.x minor already refused must not name the next major.
 *
 * Out of reach by construction: a retirement with no D2 conversion carries no
 * `retiredAfter`, so nothing here can derive its release (a retired-key-only
 * tombstone, or a value retired with only a D3 entry).
 *
 * Each prescription's `os migrate meta --from N` sentence is derived the same
 * way (`migrateStart` below): `T-1` for a shape a major `T.0.0` retired, and the
 * release that last accepted it for a shape a later `T` release retired.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { ALL_CONVERSIONS } from '../conversions/registry';
import { composeMigrationChain } from '../migrations/chain';
import { MIGRATIONS_BY_MAJOR } from '../migrations/registry';
import { AgentSchema, AIModelConfigSchema } from '../ai/agent.zod';
import { ActionLocationSchema, ActionSchema, ActionType } from '../ui/action.zod';
import { DashboardHeaderActionSchema } from '../ui/dashboard.zod';
import { TimeUpdateInterval } from '../data/analytics.zod';
import { CurrencyConfigSchema, FieldSchema } from '../data/field.zod';
import { IndexSchema, ObjectSchema } from '../data/object.zod';
import { ManifestPermissionsSchema, PluginPackagingSchema } from '../kernel/manifest.zod';
import {
  DeleteRecordConfigSchema,
  GetRecordConfigSchema,
  MapConfigSchema,
} from '../automation/builtin-node-config.zod';
import { ScreenFieldConfigSchema } from '../automation/builtin-node-config.zod';
import { NotifyConfigSchema } from '../automation/io-node-config.zod';
import { ScriptConfigSchema, SubflowConfigSchema } from '../automation/schemaless-node-config.zod';
import { AdminScopeSchema, PermissionSetSchema } from '../security/permission.zod';
import { SharingLevel } from '../security/sharing.zod';
import { SharingConfigSchema } from '../ui/sharing.zod';
import { DatasourceSchema } from '../data/datasource.zod';
import { TursoConfigSchema } from '../data/driver/turso.zod';
import { InterfacePageConfigSchema, PageComponentSchema, PageSchema } from '../ui/page.zod';
import { AddRecordConfigSchema, FormFieldSchema, FormSectionSchema, FormViewSchema, ListViewSchema, NavigationModeSchema, ObjectListViewSchema, VIEW_METADATA_MEMBERS, ViewScopeSchema, ViewSharingSchema } from '../ui/view.zod';
import { FlowSchema } from '../automation/flow.zod';
import { JobSchema } from '../system/job.zod';
import { FieldTranslationSchema, TranslationBundleSchema, TranslationItemSchema } from '../system/translation.zod';
import { PROTOCOL_MAJOR } from '../kernel/protocol-version';
import { EmailTemplateDefinitionSchema } from '../system/email-template.zod';
import { KnowledgeRefreshPolicySchema, KnowledgeSourceSchema, ObjectKnowledgeSourceSchema } from '../ai/knowledge-source.zod';
import {
  ActionButtonPropsSchema,
  ActionGroupPropsSchema,
  ComponentPropsMap,
  ActionIconPropsSchema,
  ActionMenuPropsSchema,
  ElementNumberPropsSchema,
  ElementRecordPickerPropsSchema,
  ElementButtonPropsSchema,
  ElementRepeaterPropsSchema,
  ObjectFormPropsSchema,
  ObjectGridPropsSchema,
  ObjectMasterDetailFormPropsSchema,
  ObjectKanbanPropsSchema,
  PageHeaderProps,
  RecordLineItemsProps,
} from '../ui/component.zod';

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------

type Triple = [number, number, number];

const STABLE = /^(\d+)\.(\d+)\.(\d+)$/;

function triple(v: string): Triple {
  const m = STABLE.exec(v);
  if (!m) throw new Error(`not a stable x.y.z version: '${v}'`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function cmp(a: string, b: string): number {
  const x = triple(a);
  const y = triple(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
  return 0;
}

const major = (v: string): number => triple(v)[0];

/** What the tree records about the published line, and the major `main` publishes next. */
interface ReleaseFacts {
  /** Every stable version the tree records: census releases, stamps, a stable label. */
  recorded: readonly string[];
  protocolMajor: number;
}

function newestStable(facts: ReleaseFacts): string {
  return facts.recorded.reduce((a, b) => (cmp(a, b) >= 0 ? a : b));
}

/** The major of the first stable release that refuses a shape last accepted by `retiredAfter`. */
function removalMajor(retiredAfter: string, facts: ReleaseFacts): number {
  if (cmp(retiredAfter, newestStable(facts)) >= 0) return facts.protocolMajor;
  const line = major(retiredAfter);
  const laterOnLine = facts.recorded.some((v) => major(v) === line && cmp(v, retiredAfter) > 0);
  return laterOnLine ? line : line + 1;
}

/**
 * The oldest `retiredAfter` whose prescription names the release rather than
 * the major below. Prescriptions for shapes retired on the 17.x line keep the
 * major.
 */
const FILTERED_START_FROM = '18.0.0';

/**
 * The `--from` a prescription names: the newest start that still replays the
 * entry and nothing an app that could author the shape has already passed.
 *
 *   - The shape was last accepted by an earlier major ⇒ no app past that major
 *     holds it, and `composeMigrationChain` replays step T whole from `T-1`.
 *   - The shape was last accepted by a release of major T itself ⇒ an app on
 *     that release passed the rest of step T when it took T.0. The start is
 *     that release: `T.m`, or `T.m.p` for a patch, which replays only the
 *     entries retired at or after it.
 */
function migrateStart(toMajor: number, retiredAfter: string): string {
  const [line, minor, patch] = triple(retiredAfter);
  if (line !== toMajor || cmp(retiredAfter, FILTERED_START_FROM) < 0) return String(toMajor - 1);
  return patch === 0 ? `${line}.${minor}` : `${line}.${minor}.${patch}`;
}

const LABEL = (
  JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }
).version;

const CENSUS = JSON.parse(
  readFileSync(new URL('../conversions/retired-after.census.json', import.meta.url), 'utf8'),
) as { precedingRelease: string; releases: { version: string }[] };

const RETIRED = ALL_CONVERSIONS.filter((c) => c.retiredFromLoadPath === true);

const FACTS: ReleaseFacts = {
  recorded: [
    CENSUS.precedingRelease,
    ...CENSUS.releases.map((r) => r.version),
    ...RETIRED.map((c) => c.retiredAfter!),
    ...(STABLE.test(LABEL) ? [LABEL] : []),
  ],
  protocolMajor: PROTOCOL_MAJOR,
};

const NEWEST_STABLE = newestStable(FACTS);

// ---------------------------------------------------------------------------
// Prescriptions
// ---------------------------------------------------------------------------

interface Prescription {
  where: string;
  text: string;
}

type Renderer = () => Prescription[];

type Parse = { success: boolean; error?: { issues: { message: string; path?: readonly PropertyKey[] }[] } };
type Shaped = { shape: Record<string, { safeParse: (v: unknown) => Parse; description?: string }> };

/** A `retiredKey()` tombstone: its parse refusal and its `[REMOVED]` description. */
const tombstone = (schema: unknown, surface: string, key: string): Renderer => () => {
  const field = (schema as Shaped).shape[key];
  if (!field) throw new Error(`${surface}: no key \`${key}\` on the schema`);
  const refused = field.safeParse(1);
  expect(refused.success, `${surface}.${key} must refuse every value`).toBe(false);
  const description = field.description ?? '';
  expect(description.startsWith('[REMOVED] '), `${surface}.${key}: the description is a tombstone's`).toBe(true);
  return [
    { where: `${surface}.${key} (parse)`, text: refused.error!.issues[0]!.message },
    { where: `${surface}.${key} (describe)`, text: description.slice('[REMOVED] '.length) },
  ];
};

/**
 * The refusal a surface answers for a retired value or union arm. `at` keeps
 * only the issues at that first path segment, for a surface whose parse can
 * report other, unrelated issues.
 */
const refusal = (where: string, parse: () => Parse, at?: PropertyKey): Renderer => () => {
  const refused = parse();
  expect(refused.success, `${where} must be refused`).toBe(false);
  const issues = refused.error!.issues.filter((issue) => at === undefined || issue.path?.[0] === at);
  expect(issues.length, `${where}: no issue at ${String(at)}`).toBeGreaterThan(0);
  return issues.map((issue) => ({ where, text: issue.message }));
};

/**
 * The TODO a retired conversion reports for a stored shape it cannot rewrite
 * without a guess, run on `stack`: the prescription the owner of a stored row
 * meets in `os migrate meta`, which has no parse refusal to read.
 */
const todo = (where: string, id: string, stack: Record<string, unknown>): Renderer => () => {
  const conversion = ALL_CONVERSIONS.find((c) => c.id === id);
  if (!conversion) throw new Error(`${where}: no conversion \`${id}\``);
  const reasons: string[] = [];
  conversion.apply(stack, () => {}, { reportTodo: (detail) => reasons.push(detail.reason) });
  expect(reasons.length, `${where} must be reported`).toBeGreaterThan(0);
  return reasons.map((text) => ({ where, text }));
};

/**
 * The D3 entry `os migrate meta` prints for a DEFAULT FLIP, read by its `id`:
 * the old shape still parses and now means something else, so there is no
 * refusal or tombstone to read, and the semantic entry that judges the
 * conversion's edits (its `conversionIds`) is the prescription an author and
 * an operator meet. Its `reason` and `acceptanceCriteria` are the two texts.
 */
const semantic = (where: string, id: string, conversionId: string): Renderer => () => {
  const found = Object.values(MIGRATIONS_BY_MAJOR).flatMap((step) => step.semantic).find((e) => e.id === id);
  if (!found) throw new Error(`${where}: no semantic entry \`${id}\``);
  expect(found.conversionIds ?? [], `${where} judges \`${conversionId}\``).toContain(conversionId);
  return [
    { where: `${where} (reason)`, text: found.reason },
    { where: `${where} (acceptanceCriteria)`, text: found.acceptanceCriteria },
  ];
};

const ELEMENTS: readonly (readonly [unknown, string, readonly string[]])[] = [
  [ElementNumberPropsSchema, 'element:number', ['object', 'filter']],
  [ElementRecordPickerPropsSchema, 'element:record_picker', ['object', 'filter', 'sort', 'limit']],
  [ElementRepeaterPropsSchema, 'element:repeater', ['object', 'filter', 'sort', 'limit']],
];

/** A parseable flow holding one `node` after its start node. */
const flowWithNode = (node: Record<string, unknown>) => ({
  name: 'settle',
  label: 'Settle',
  type: 'autolaunched',
  edges: [],
  nodes: [{ id: 'n1', type: 'start', label: 'Start' }, { id: 'n2', label: 'Step', ...node }],
});

/** A notify config that is valid on its own, so a retired key is its only issue. */
const NOTIFY_BASE = { recipients: ['u1'], title: 'Hi' };

/** Retired conversion id → the prescriptions an author meets for its surface. */
const JOIN: Readonly<Record<string, readonly Renderer[]>> = {
  'element-flat-data-binding-to-data-source': ELEMENTS.flatMap(([schema, surface, keys]) =>
    keys.map((key) => tombstone(schema, surface, key)),
  ),
  'object-external-sharing-model-removed': [tombstone(ObjectSchema, 'object', 'externalSharingModel')],
  'object-grid-default-filters-removed': [tombstone(ObjectGridPropsSchema, 'object-grid', 'defaultFilters')],
  'object-grid-single-click-edit-removed': [tombstone(ObjectGridPropsSchema, 'object-grid', 'singleClickEdit')],
  'email-template-category-is-system-removed': [
    tombstone(EmailTemplateDefinitionSchema, 'email_template', 'category'),
    tombstone(EmailTemplateDefinitionSchema, 'email_template', 'isSystem'),
  ],
  'permission-admin-scope-binding-authoring-removed': [
    tombstone(AdminScopeSchema, 'permission.adminScope', 'manageBindings'),
    tombstone(AdminScopeSchema, 'permission.adminScope', 'authorEnvironmentSets'),
  ],
  'permission-set-managed-by-removed': [tombstone(PermissionSetSchema, 'permission', 'managedBy')],
  // #27157: the D2 strip is the data-at-rest half; what an author meets is the
  // refusal of a `fixed` config with no code, which names the release.
  'currency-config-dynamic-default-currency-removed': [
    refusal(
      "currencyConfig.currencyMode 'fixed' without defaultCurrency",
      () => CurrencyConfigSchema.safeParse({ currencyMode: 'fixed' }),
      'defaultCurrency',
    ),
  ],
  'permission-modify-all-allow-delete-false-to-true': [
    refusal(
      'allowDelete: false beside modifyAllRecords: true',
      () => PermissionSetSchema.safeParse({
        name: 'buyer',
        objects: { srm_material: { allowEdit: true, allowDelete: false, modifyAllRecords: true } },
      }),
      'objects',
    ),
  ],
  'translation-locale-tag-canonicalized': [
    refusal(
      "a translation item's locale written with '_'",
      () => TranslationItemSchema.safeParse({ name: 'zh_cn', locale: 'zh_CN', messages: { commonSave: '保存' } }),
      'locale',
    ),
  ],
  // #28993: the case fold corrects a lone tag, so what an author meets is the
  // collision two keys of one bundle make once folded, at the parse and at rest.
  'translation-locale-tag-case-folded': [
    refusal(
      'a translation bundle holding `zh-cn` beside `zh-CN`',
      () => TranslationBundleSchema.safeParse({ 'zh-cn': { messages: { x: 'a' } }, 'zh-CN': { messages: { x: 'b' } } }),
    ),
    todo(
      'a stored translation bundle holding `zh-cn` beside `zh-CN`',
      'translation-locale-tag-case-folded',
      { translations: [{ 'zh-cn': { messages: { x: 'a' } }, 'zh-CN': { messages: { x: 'b' } } }] },
    ),
  ],
  'manifest-permissions-string-list-removed': [
    refusal('manifest.permissions as a list of strings', () => ManifestPermissionsSchema.safeParse(['system.user.read'])),
  ],
  // #27123: `packaging: 'manifest-deps'`, refused by the enum's own error map.
  'manifest-packaging-manifest-deps-removed': [
    refusal("manifest.packaging 'manifest-deps'", () => PluginPackagingSchema.safeParse('manifest-deps')),
  ],
  // #35926: a relationship field's boolean `inlineEdit`, refused by the enum's own error map.
  // #37712: an agent's `model.provider`, tombstoned on the model block.
  'agent-model-provider-removed': [tombstone(AIModelConfigSchema, 'agent.model', 'provider')],
  // #40906: an agent's two gates, tombstoned on the agent.
  'agent-access-permissions-removed': [
    tombstone(AgentSchema, 'agent', 'access'),
    tombstone(AgentSchema, 'agent', 'permissions'),
  ],
  // ADR-0049: a form's sharing password and email-domain list, tombstoned on the sharing block.
  'form-sharing-password-domains-removed': [
    tombstone(SharingConfigSchema, 'form.sharing', 'password'),
    tombstone(SharingConfigSchema, 'form.sharing', 'allowedDomains'),
  ],
  // ADR-0117 D1: an object's `ownership: 'business_unit'`, refused by value.
  'object-ownership-business-unit-to-org': [
    refusal(
      "object.ownership 'business_unit'",
      () => ObjectSchema.safeParse({ name: 'stock', ownership: 'business_unit', sharingModel: 'public_read', fields: { sku: { type: 'text' } } }),
      'ownership',
    ),
  ],
  // ADR-0049: a page component's `events` map, tombstoned on the component node.
  'page-component-events-removed': [tombstone(PageComponentSchema, 'page.components[]', 'events')],
  // objectstack#36495: a retired page-part location word is an enum VALUE, so
  // what an author meets is the enum's refusal of it, which names the release.
  'action-locations-acted-on': (['list_toolbar', 'list_item', 'record_header', 'record_more'] as const).map((word) =>
    refusal(`action.locations ${word}`, () => ActionLocationSchema.safeParse(word)),
  ),
  // objectstack#36496: a list view's `bulkActions`, tombstoned on the list shape
  // (and so on every list door built from it).
  'view-bulk-actions-to-action-selection': [
    tombstone(ListViewSchema, 'view.list', 'bulkActions'),
    tombstone(ObjectListViewSchema, 'object.listViews.*', 'bulkActions'),
  ],
  // #37856: the `ask_ai` action type (ADR-0160 D7), refused with one
  // prescription in every slot that takes an action type.
  'action-type-ask-ai-removed': [
    refusal("ActionType 'ask_ai'", () => ActionType.safeParse('ask_ai')),
    refusal(
      "a declared action's type 'ask_ai'",
      () => ActionSchema.safeParse({ name: 'ask_about_case', label: 'Ask AI', type: 'ask_ai' }),
      'type',
    ),
    refusal("an action:button row's actionType 'ask_ai'", () => ActionButtonPropsSchema.safeParse({ label: 'Ask', actionType: 'ask_ai' }), 'actionType'),
    refusal("an action:menu member's type 'ask_ai'", () => ActionMenuPropsSchema.safeParse({ actions: [{ label: 'Ask', type: 'ask_ai' }] }), 'actions'),
    refusal(
      "a dashboard header action's actionType 'ask_ai'",
      () => DashboardHeaderActionSchema.safeParse({ label: 'Ask', actionUrl: '#', actionType: 'ask_ai' }),
      'actionType',
    ),
  ],
  'field-inline-edit-boolean-removed': [
    refusal(
      'field.inlineEdit: true',
      () => FieldSchema.safeParse({ type: 'master_detail', reference: 'order', inlineEdit: true }),
      'inlineEdit',
    ),
    refusal(
      'field.inlineEdit: false',
      () => FieldSchema.safeParse({ type: 'lookup', reference: 'order', inlineEdit: false }),
      'inlineEdit',
    ),
  ],
  // #41413: a relationship field's layout values of `relatedList`, refused by the literal's own error map.
  'field-related-list-placement-removed': [
    refusal(
      "field.relatedList: 'primary'",
      () => FieldSchema.safeParse({ type: 'lookup', reference: 'order', relatedList: 'primary' }),
      'relatedList',
    ),
    refusal(
      'field.relatedList: true',
      () => FieldSchema.safeParse({ type: 'master_detail', reference: 'order', relatedList: true }),
      'relatedList',
    ),
  ],
  // #43580: a screen field's `type` outside the closed set, refused by the enum's own error map.
  'screen-field-type-outside-set-removed': [
    refusal("a screen field's type 'rating'", () => ScreenFieldConfigSchema.safeParse({ name: 'score', type: 'rating' }), 'type'),
  ],
  // ADR-0049: a flow's `errorHandling.strategy: 'continue'`, refused by the enum's own error map.
  'flow-error-strategy-continue-removed': [
    refusal(
      "flow.errorHandling.strategy 'continue'",
      () => FlowSchema.safeParse({
        name: 'nightly_sync',
        label: 'Nightly sync',
        type: 'autolaunched',
        nodes: [{ id: 'start', type: 'start', label: 'Start' }],
        edges: [],
        errorHandling: { strategy: 'continue' },
      }),
      'errorHandling',
    ),
  ],
  // The two surfaces that save a parent total (`record:line_items`, the master-detail form's
  // detail entry): `totalField` with no `amountField` is refused at `totalField`.
  'master-detail-amount-field-defaulted': [
    refusal(
      'record:line_items totalField without amountField',
      () => RecordLineItemsProps.safeParse({
        childObject: 'crm_invoice_line',
        relationshipField: 'invoice',
        columns: [{ name: 'quantity' }],
        totalField: 'total',
      }),
      'totalField',
    ),
    refusal(
      'object-master-detail-form details[] entry totalField without amountField',
      () => ObjectMasterDetailFormPropsSchema.safeParse({
        objectName: 'crm_invoice',
        details: [{ childObject: 'crm_invoice_line', totalField: 'total' }],
      }),
      'details',
    ),
  ],
  // #41414: a relationship field's three form-grid keys, each a `retiredKey()` tombstone naming the placing group's key.
  'field-inline-grid-keys-to-placing-group': [
    refusal(
      "field.inlineEdit: 'grid'",
      () => FieldSchema.safeParse({ type: 'master_detail', reference: 'order', inlineEdit: 'grid' }),
      'inlineEdit',
    ),
    refusal(
      'field.inlineColumns',
      () => FieldSchema.safeParse({ type: 'master_detail', reference: 'order', inlineColumns: [{ name: 'quantity' }] }),
      'inlineColumns',
    ),
    refusal(
      'field.inlineAmountField',
      () => FieldSchema.safeParse({ type: 'master_detail', reference: 'order', inlineAmountField: 'amount' }),
      'inlineAmountField',
    ),
  ],
  // #41415: a relationship field's related-list columns, a `retiredKey()` tombstone.
  'field-related-list-columns-to-parent': [
    refusal(
      'field.relatedListColumns',
      () => FieldSchema.safeParse({ type: 'lookup', reference: 'order', relatedListColumns: ['name'] }),
      'relatedListColumns',
    ),
  ],
  // #41414 PR 2b: a relationship field's two layout titles and their bundle strings, each a `retiredKey()` tombstone.
  'field-title-keys-to-parent': [
    refusal(
      'field.relatedListTitle',
      () => FieldSchema.safeParse({ type: 'lookup', reference: 'order', relatedListTitle: 'Payments' }),
      'relatedListTitle',
    ),
    refusal(
      'field.inlineTitle',
      () => FieldSchema.safeParse({ type: 'master_detail', reference: 'order', inlineTitle: 'Lines' }),
      'inlineTitle',
    ),
    refusal(
      'translation fields.<fk>.relatedListTitle',
      () => FieldTranslationSchema.safeParse({ relatedListTitle: '付款' }),
      'relatedListTitle',
    ),
    refusal(
      'translation fields.<fk>.inlineTitle',
      () => FieldTranslationSchema.safeParse({ inlineTitle: '明细' }),
      'inlineTitle',
    ),
  ],
  'declared-index-unique-scope': [
    refusal('indexes[].unique: true', () => IndexSchema.safeParse({ fields: ['code'], unique: true })),
  ],
  'page-action-block-variant-destructive-to-danger': [
    refusal("action:button variant 'destructive'", () => ActionButtonPropsSchema.safeParse({ label: 'Purge', variant: 'destructive' })),
    refusal("action:icon variant 'destructive'", () => ActionIconPropsSchema.safeParse({ icon: 'trash', variant: 'destructive' })),
    refusal("action:group variant 'destructive'", () => ActionGroupPropsSchema.safeParse({ actions: [], variant: 'destructive' })),
    refusal("action:group member variant 'destructive'", () => ActionGroupPropsSchema.safeParse({ actions: [{ label: 'Purge', type: 'script', variant: 'destructive' }] })),
    refusal("action:menu variant 'destructive'", () => ActionMenuPropsSchema.safeParse({ actions: [], variant: 'destructive' })),
    refusal("action:menu member variant 'destructive'", () => ActionMenuPropsSchema.safeParse({ actions: [{ label: 'Purge', type: 'script', variant: 'destructive' }] })),
  ],
  'page-action-row-navigation-executor-to-url': [
    refusal("action:button actionType 'navigation'", () => ActionButtonPropsSchema.safeParse({ label: 'Clone', actionType: 'navigation', target: '/apps/crm/tasks' })),
    refusal("action:icon actionType 'navigation'", () => ActionIconPropsSchema.safeParse({ icon: 'copy', label: 'Clone', actionType: 'navigation', target: '/apps/crm/tasks' })),
    refusal("action:group member type 'navigation'", () => ActionGroupPropsSchema.safeParse({ actions: [{ label: 'Clone', type: 'navigation', target: '/apps/crm/tasks' }] })),
    refusal("action:menu member type 'navigation'", () => ActionMenuPropsSchema.safeParse({ actions: [{ label: 'Clone', type: 'navigation', target: '/apps/crm/tasks' }] })),
  ],
  // #24394: retired after 17.7.0, so the v18 train's major. The two nodes carry
  // the tombstone at `patch`; the containers' shared member carries the same one.
  'page-action-row-patch-removed': [
    tombstone(ActionButtonPropsSchema, 'action:button', 'patch'),
    tombstone(ActionIconPropsSchema, 'action:icon', 'patch'),
    refusal("action:group member's patch", () => ActionGroupPropsSchema.safeParse({ actions: [{ label: 'Close', patch: { status: 'done' } }] }), 'actions'),
    refusal("action:menu member's patch", () => ActionMenuPropsSchema.safeParse({ actions: [{ label: 'Close', patch: { status: 'done' } }] }), 'actions'),
  ],
  // [ADR-0055 §1 as amended · #30905 ruling A] The parse reads an omitted
  // `required` on an object's ONLY `master_detail` as `false` (the parsed field
  // map defaults it), so that shape is an optional master at the parse and no
  // longer refused there; the builder still forces it, this conversion still
  // converts it at rest, and `os lint` reports it. The refusal the parse still
  // answers on this surface is the shape the conversion leaves as stored: two
  // `master_detail` fields, neither declaring `required`.
  'cbp-master-detail-required-defaulted': [
    refusal(
      'a controlled_by_parent object whose two master_detail fields declare no `required`',
      () => ObjectSchema.safeParse({
        name: 'cbp_line',
        label: 'Line',
        sharingModel: 'controlled_by_parent',
        fields: {
          order: { type: 'master_detail', label: 'Order', reference: 'cbp_order' },
          batch: { type: 'master_detail', label: 'Batch', reference: 'cbp_batch' },
        },
      }),
      'sharingModel',
    ),
  ],
  // Two protocol-17 live-window conversions retired from the load path at 18
  // (`toMajor: 17`, unlike every other row): the prescription is the refusal
  // the surface answers once the loader stops rewriting the old spelling.
  'page-header-subtitle-alias': [
    refusal("page:header property 'description'", () => PageHeaderProps.safeParse({ title: 'Leads', description: 'All open leads' })),
  ],
  'inline-action-api-params-to-body-extra': [
    refusal(
      "an inline type:'api' action's object-form params",
      () => ElementButtonPropsSchema.safeParse({ label: 'Go', action: { type: 'api', target: '/x', params: { a: 1 } } }),
      'action',
    ),
  ],
  // The family's closing members (#23487): six more entries whose windows had
  // run (five `toMajor: 17`, one `toMajor: 11`), each refused by its surface's
  // own contract once the loader stopped rewriting it. A node-config row
  // carries the contract's required canonical keys beside the retired one, so
  // the unrecognized-key refusal is the only issue the parse reports.
  'flow-node-crud-object-alias': [
    refusal("a CRUD node's config.object", () => GetRecordConfigSchema.safeParse({ objectName: 'lead', object: 'lead' })),
  ],
  'flow-node-crud-filter-alias': [
    refusal("a CRUD node's config.filters", () => DeleteRecordConfigSchema.safeParse({ objectName: 'lead', filters: { status: 'stale' } })),
  ],
  'flow-node-notify-config-aliases': [
    ...(['to', 'subject', 'body', 'url'] as const).map((key) =>
      refusal(`a notify node's config.${key}`, () => NotifyConfigSchema.safeParse({ ...NOTIFY_BASE, [key]: 'x' })),
    ),
    refusal("a notify node's nested config.source", () => NotifyConfigSchema.safeParse({ ...NOTIFY_BASE, source: { object: 'lead', id: '1' } })),
  ],
  'flow-node-map-flow-alias': [
    refusal("a map node's config.flow", () => MapConfigSchema.safeParse({ collection: [], flowName: 'f', flow: 'f' })),
  ],
  'flow-node-subflow-flow-alias': [
    refusal("a subflow node's config.flow", () => SubflowConfigSchema.safeParse({ flowName: 'f', flow: 'f' })),
  ],
  'flow-node-script-config-aliases': [
    refusal("a script node's config.functionName", () => ScriptConfigSchema.safeParse({ function: 'f', functionName: 'f' })),
    refusal("a script node's config.input", () => ScriptConfigSchema.safeParse({ function: 'f', input: {} })),
  ],
  'sharing-rule-access-level-full-to-edit': [
    refusal("sharing-rule accessLevel 'full'", () => SharingLevel.safeParse('full')),
  ],
  // #23543 F1: an open-namespace value retired by name (`DriverType`); the
  // config is a valid mongodb config, so `driver` is the only issue.
  'datasource-driver-mongo-to-mongodb': [
    refusal(
      "datasource driver 'mongo'",
      () => DatasourceSchema.safeParse({ name: 'events', driver: 'mongo', config: { url: 'mongodb://db/x' } }),
      'driver',
    ),
  ],
  // #23543 F5-jsx: an enum member retired through `enumWithRetiredValues`; the
  // page is otherwise a complete html page, so `kind` is the only issue.
  'page-kind-jsx-to-html': [
    refusal(
      "page kind 'jsx'",
      () => PageSchema.safeParse({ name: 'landing', label: 'Landing', kind: 'jsx', source: '<div>hi</div>' }),
      'kind',
    ),
  ],
  // #23650: retired after 17.7.0, so the v18 train's major.
  'page-header-show-star-removed': [tombstone(PageHeaderProps, 'page:header', 'showStar')],
  // #24640: retired after 17.7.0, so the v18 train's major. One tombstone on
  // the list-view shape, walked as both list-view defs.
  // #24692: retired after 18.0.0, the first post-GA 18.x retirement — so the
  // newest published stable release, and the v18 train's major.
  'add-record-mode-form-view-removed': [
    tombstone(AddRecordConfigSchema, 'addRecord', 'mode'),
    tombstone(AddRecordConfigSchema, 'addRecord', 'formView'),
  ],
  'add-record-enabled-defaulted': [
    refusal('an addRecord block without `enabled`', () => AddRecordConfigSchema.safeParse({}), 'enabled'),
  ],
  // #26677: value-level retirements — each retired member is refused by the
  // enum's own error map with its prescription, so the refusal is the parse.
  'list-view-options-bag-folded': [tombstone(VIEW_METADATA_MEMBERS.listOverlay, 'view (list overlay)', 'options')],
  // #36403: one family on both wire doors — the two flattened overlays carry the
  // tombstone in their own shape; the record is a discriminated union, so its
  // refusal is read off a parse.
  'view-column-state-removed': [
    tombstone(VIEW_METADATA_MEMBERS.listOverlay, 'view (list overlay)', 'columnState'),
    // [ADR-0159 D7] The form overlay member that carried the second tombstone
    // was retired in protocol 19; the list overlay and the record remain.
    refusal(
      'a view item record carrying columnState',
      () => VIEW_METADATA_MEMBERS.viewItem.safeParse({
        name: 'crm_case.mine',
        object: 'crm_case',
        viewKind: 'list',
        columnState: { order: ['subject'] },
        config: { type: 'grid', columns: ['subject'] },
      }),
      'columnState',
    ),
  ],
  'navigation-mode-overlay-values-removed': [
    ...(['modal', 'split', 'popover'] as const).map((mode) =>
      refusal(`navigation.mode '${mode}'`, () => NavigationModeSchema.safeParse(mode)),
    ),
    refusal(
      "interfaceConfig.recordAction 'modal'",
      () => InterfacePageConfigSchema.safeParse({ source: 'crm_contact', recordAction: 'modal' }),
      'recordAction',
    ),
  ],
  // #27153: `buttons.reset`, tombstoned inside the live `buttons` block.
  'form-view-buttons-reset-removed': [
    tombstone((FormViewSchema.shape.buttons as unknown as { unwrap: () => unknown }).unwrap(), 'view.form.buttons', 'reset'),
  ],
  // #29012: the drawer keys, tombstoned on the form view.
  'form-view-drawer-keys-removed': [
    tombstone(FormViewSchema, 'view.form', 'drawerSide'),
    tombstone(FormViewSchema, 'view.form', 'drawerWidth'),
  ],
  // #29037: `scope: 'personal'`, refused by the enum's own error map, and
  // `sharing.type`, tombstoned on the sharing block (read through the residue
  // pipe's `shape`).
  'view-personal-declarations-removed': [
    refusal("view.scope 'personal'", () => ViewScopeSchema.safeParse('personal')),
    tombstone(ViewSharingSchema, 'view.list.sharing', 'type'),
  ],
  // #36544: `modalSize`, tombstoned on the form view at 19.
  'form-view-modal-size-removed': [tombstone(FormViewSchema, 'view.form', 'modalSize')],
  // #38140: `subforms`, tombstoned on the form at 19.
  'form-view-subforms-removed': [tombstone(FormViewSchema, 'form', 'subforms')],
  // #27155: the form view `type` narrowed to the form's layout — each retired
  // member refused by the enum's own error map, plus the three split-only keys
  // tombstoned beside it.
  'form-view-presentation-types-removed': [
    ...(['split', 'drawer', 'modal'] as const).map((type) =>
      refusal(`form view type '${type}'`, () => FormViewSchema.safeParse({ type }), 'type'),
    ),
    tombstone(FormSectionSchema, 'view.form.sections[]', 'pane'),
    tombstone(FormViewSchema, 'view.form', 'splitSize'),
    tombstone(FormViewSchema, 'view.form', 'splitResizable'),
    // #27159 (same family, before 18.3.0 shipped): the form view's last split
    // key, and the `object-form` block's `split` value with its split-only keys.
    tombstone(FormViewSchema, 'view.form', 'splitDirection'),
    refusal(
      "object-form formType 'split'",
      () => ObjectFormPropsSchema.safeParse({ objectName: 'crm_contact', formType: 'split' }),
      'formType',
    ),
    tombstone(ObjectFormPropsSchema, 'object-form', 'splitDirection'),
    tombstone(ObjectFormPropsSchema, 'object-form', 'splitSize'),
    tombstone(ObjectFormPropsSchema, 'object-form', 'splitResizable'),
    refusal(
      'object-form sections[].pane',
      () => ObjectFormPropsSchema.safeParse({ objectName: 'crm_contact', sections: [{ pane: 'primary', fields: ['name'] }] }),
      'sections',
    ),
    refusal(
      'object-master-detail-form sections[].pane',
      () => ObjectMasterDetailFormPropsSchema.safeParse({ objectName: 'crm_contact', sections: [{ pane: 'primary', fields: ['name'] }] }),
      'sections',
    ),
  ],
  // #25050: retired after 18.0.0, so the v18 train's major. Partial (unset
  // values and remote urls only), so the prescription's migrate sentence is
  // the two-clause form; the release it names is judged the same way.
  'turso-config-encryption-key-removed': [tombstone(TursoConfigSchema, 'turso config', 'encryptionKey')],
  'view-list-filterable-fields-removed': [
    tombstone(ListViewSchema, 'view.list', 'filterableFields'),
    tombstone(ObjectListViewSchema, 'object.listViews.*', 'filterableFields'),
  ],
  // #23904: the two data-at-rest halves of the #23610 page refusals, retired
  // after 17.7.0; each prescription is the parse's own refusal at its key — the
  // one sentence the registry door prints too — and names the release.
  'page-is-default-off-record-page-removed': [
    refusal(
      "isDefault: true on a type 'home' page",
      () => PageSchema.safeParse({ name: 'sales_home_page', label: 'Sales Home', type: 'home', isDefault: true, regions: [] }),
      'isDefault',
    ),
    refusal(
      'isDefault: true on a record page bound to no object',
      () => PageSchema.safeParse({ name: 'draft_record', label: 'Draft', type: 'record', isDefault: true, regions: [] }),
      'isDefault',
    ),
  ],
  // #22444: the page carrier's two aliases, undeclared on the `list-view` row
  // and answered by name with the row's guidance.
  'page-list-view-object-name-view-type-to-data-type': (['objectName', 'viewType'] as const).map((alias) =>
    refusal(
      `a page list-view node's properties.${alias}`,
      () => ComponentPropsMap['list-view'].safeParse({ [alias]: alias === 'objectName' ? 'deal' : 'kanban' }),
    ),
  ),
  // The data-at-rest half of the `main` region width refusal, retired after
  // 17.7.0; the prescription is the parse's own refusal at the region's width.
  'page-main-region-width-removed': (['small', 'medium', 'large'] as const).map((width) =>
    refusal(
      `width '${width}' on a page region named main`,
      () => PageSchema.safeParse({ name: 'sales_home_page', label: 'Sales Home', type: 'home', template: 'three-column', regions: [{ name: 'main', width, components: [] }] }),
      'regions',
    ),
  ),
  'page-template-full-width-to-default': [
    refusal(
      "page template 'full-width'",
      () => PageSchema.safeParse({ name: 'lead_detail_page', label: 'Lead', type: 'record', object: 'crm_lead', template: 'full-width', regions: [{ name: 'main', components: [] }] }),
      'template',
    ),
  ],
  // The slotted page's `tabs` slot, tombstoned in the slot map; the page is
  // otherwise complete, so `slots` is the only issue path.
  'page-slots-tabs-removed': [
    refusal(
      'a slotted page authoring slots.tabs',
      () => PageSchema.safeParse({ name: 'lead_detail_page', label: 'Lead', type: 'record', object: 'crm_lead', kind: 'slotted', regions: [], slots: { tabs: { type: 'page:tabs' } } }),
      'slots',
    ),
  ],
  // #23543 F3: a loose `config` key under a sibling-block node type, refused by
  // the flow parse; the node's block is complete, so the key is the only issue.
  'flow-node-wait-event-config-lift': [
    refusal(
      "a wait node's loose config.duration",
      () => FlowSchema.safeParse(flowWithNode({
        type: 'wait',
        waitEventConfig: { eventType: 'timer', timerDuration: 'PT5M' },
        config: { duration: 'PT9M' },
      })),
      'nodes',
    ),
  ],
  'flow-node-connector-config-lift': [
    refusal(
      "a connector_action node's loose config.input",
      () => FlowSchema.safeParse(flowWithNode({
        type: 'connector_action',
        connectorConfig: { connectorId: 'slack', actionId: 'chat.postMessage' },
        config: { input: { text: 'Hi' } },
      })),
      'nodes',
    ),
  ],
  // #23543 F2: a default flip made loud — a job's retry block with no
  // attempts, refused by the job parse at the key; the job is otherwise
  // complete, so the block is the only issue.
  'retry-policy-converged': [
    refusal(
      'a job retryPolicy with maxRetries omitted',
      () => JobSchema.safeParse({
        name: 'nightly_sync',
        schedule: { type: 'cron', expression: '0 0 * * *' },
        handler: 'syncOrders',
        retryPolicy: { backoffMs: 5000 },
      }),
      'retryPolicy',
    ),
  ],
  // #23543 F4: two protocol-15 renames retired with their keys — the three
  // tombstones naming `visibleWhen`, at each declared position.
  'view-visibleOn-to-visibleWhen': [
    tombstone(FormFieldSchema, 'view.form.sections[].fields[]', 'visibleOn'),
    tombstone(FormSectionSchema, 'view.form.sections[]', 'visibleOn'),
  ],
  'page-component-visibility-to-visibleWhen': [tombstone(PageComponentSchema, 'page.components[]', 'visibility')],
  // #23543 F5-http: the three retired callout names, reserved inside the open
  // node namespace and refused by the flow parse at the node's `type`; the
  // flow is otherwise complete, so `nodes` is the only issue path.
  'flow-node-http-callout-rename': (['http_request', 'http_call', 'webhook'] as const).map((type) =>
    refusal(
      `a flow node typed '${type}'`,
      () => FlowSchema.safeParse(flowWithNode({ type, config: { url: 'https://example.com' } })),
      'nodes',
    ),
  ),
  // Shipped by a 17.x minor; `toMajor: 18` like the rows above.
  'page-header-breadcrumb-removed': [tombstone(PageHeaderProps, 'page:header', 'breadcrumb')],
  'object-grid-default-sort-removed': [tombstone(ObjectGridPropsSchema, 'object-grid', 'defaultSort')],
  'object-kanban-quick-add-removed': [tombstone(ObjectKanbanPropsSchema, 'object-kanban', 'quickAdd')],
  'cube-sub-day-granularities-removed': [
    refusal('a sub-day TimeUpdateInterval member', () => TimeUpdateInterval.safeParse('minute')),
  ],
  // #37304 (ADR-0161 K6): the knowledge source's keys, settled as the type is admitted.
  'knowledge-source-id-to-name': [tombstone(KnowledgeSourceSchema, 'knowledge_source', 'id')],
  'knowledge-source-content-fields-to-content': [
    tombstone(ObjectKnowledgeSourceSchema, 'knowledge_source.source', 'contentFields'),
  ],
  'knowledge-source-inert-keys-removed': [
    tombstone(KnowledgeSourceSchema, 'knowledge_source', 'embedding'),
    tombstone(KnowledgeSourceSchema, 'knowledge_source', 'vectorStore'),
    tombstone(KnowledgeSourceSchema, 'knowledge_source', 'adapterConfig'),
    tombstone(KnowledgeRefreshPolicySchema, 'knowledge_source.refresh', 'cron'),
  ],
  // Protocol 19's View All / Modify All field-axis split, a default flip: View
  // All without `viewAllFields` still parses and now casts no field vote, so the
  // D3 entry is what an author and an operator meet.
  'permission-view-all-fields-beside-record-bypass': [
    semantic(
      'D3 permission-view-all-modify-all-cast-no-field-vote',
      'permission-view-all-modify-all-cast-no-field-vote',
      'permission-view-all-fields-beside-record-bypass',
    ),
  ],
  // Protocol 19's form move (ADR-0159 card ⑤b, part 1): no tombstone yet (that
  // is part 2), so the D3 entries are what an author and an operator meet.
  'view-forms-to-form-items': [
    semantic('D3 view-forms-move-to-form-type', 'view-forms-move-to-form-type', 'view-forms-to-form-items'),
  ],
  'translation-view-form-tails-to-forms': [
    semantic(
      'D3 translation-form-tails-move-to-forms',
      'translation-form-tails-move-to-forms',
      'translation-view-form-tails-to-forms',
    ),
  ],
};

/** Every major a prescription names as a release: `@objectstack/spec N[.x.y]` or `protocol N`. */
function majorsNamed(text: string): number[] {
  return [...text.matchAll(/@objectstack\/spec (\d+)(?:\.\d+\.\d+)?\b|\bprotocol (\d+)\b/g)].map((m) =>
    Number(m[1] ?? m[2]),
  );
}

const byId = new Map(RETIRED.map((c) => [c.id, c]));

/**
 * Conversions of a later release of their own major whose prescriptions name
 * NO `os migrate meta` start, with why. A start nobody is told cannot be a
 * wrong one, so the start cases below judge only that each row still names
 * none: a row that gains a sentence leaves this list and is held to the start
 * the registry derives. All retired on the 18.x line; no row is added for
 * a later one.
 */
const NAMES_NO_START: Readonly<Record<string, string>> = {
  'currency-config-dynamic-default-currency-removed':
    'the refusal is a `fixed` config with no code; the conversion strips the code beside `dynamic`, so the tool has no edit for it',
  'permission-modify-all-allow-delete-false-to-true':
    'the pair can mean "delete every record" or "delete none", and the text gives the route for each',
  'translation-locale-tag-case-folded':
    'two keys that fold onto one tag are merged by hand; the conversion leaves them as stored',
};

/** Every `--from` start a prescription names. */
const startsNamed = (text: string): string[] =>
  [...text.matchAll(/os migrate meta --from (\d+(?:\.\d+)*)/g)].map((m) => m[1]!);

// ---------------------------------------------------------------------------

describe('a retirement prescription names the release the registry entry derives', () => {
  it('every joined entry is a retired conversion', () => {
    const stale = Object.keys(JOIN).filter((id) => !byId.has(id));
    expect(stale, 'JOIN names an id that is not a retired conversion').toEqual([]);
  });

  it('every entry retired after the newest published stable release is joined to its prescriptions', () => {
    const unjoined = RETIRED.filter((c) => cmp(c.retiredAfter!, NEWEST_STABLE) >= 0 && !(c.id in JOIN)).map(
      (c) => `${c.id} (retiredAfter ${c.retiredAfter})`,
    );
    expect(
      unjoined,
      `retired after ${NEWEST_STABLE}, the newest published stable release: add each to JOIN in this file, `
        + 'with the tombstones or refusals an author meets for its surface',
    ).toEqual([]);
  });

  it('the joined rows exercise the derivation in both directions', () => {
    const derived = Object.keys(JOIN).map((id) => removalMajor(byId.get(id)!.retiredAfter!, FACTS));
    expect(derived).toContain(PROTOCOL_MAJOR);
    expect(derived.some((m) => m < PROTOCOL_MAJOR)).toBe(true);
  });

  it.each(Object.keys(JOIN))('%s', (id) => {
    const entry = byId.get(id)!;
    const want = removalMajor(entry.retiredAfter!, FACTS);
    const prescriptions = JOIN[id]!.flatMap((render) => render());
    expect(prescriptions.length).toBeGreaterThan(0);
    for (const { where, text } of prescriptions) {
      const named = majorsNamed(text);
      expect(named.length, `${where}: names no release — ${text}`).toBeGreaterThan(0);
      expect(
        named.every((m) => m === want),
        `${where}: retiredAfter ${entry.retiredAfter} (newest published stable ${NEWEST_STABLE}) derives `
          + `@objectstack/spec ${want}, but the prescription names ${named.join(', ')} — ${text}`,
      ).toBe(true);
      for (const from of startsNamed(text)) {
        expect(from, `${where}: retiredAfter ${entry.retiredAfter}, toMajor ${entry.toMajor} — ${text}`).toBe(
          migrateStart(entry.toMajor, entry.retiredAfter!),
        );
      }
    }
  });
});

describe('the start a prescription names replays nothing the app has already passed', () => {
  const later = RETIRED.filter(
    (c) => major(c.retiredAfter!) === c.toMajor && cmp(c.retiredAfter!, FILTERED_START_FROM) >= 0,
  );

  it('the class holds entries of the 18.x line and of a later one', () => {
    const lines = later.map((c) => major(c.retiredAfter!));
    expect(lines).toContain(18);
    expect(lines.some((line) => line > 18)).toBe(true);
  });

  it.each(Object.keys(NAMES_NO_START))('%s names no start', (id) => {
    expect(byId.get(id)?.toMajor, `${id}: only the 18.x line has rows that name no start`).toBe(18);
    expect(later.map((c) => c.id)).toContain(id);
    const texts = JOIN[id]!.flatMap((render) => render()).map(({ text }) => text);
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.filter((text) => text.includes('os migrate meta')), `${id}: names a start; drop it from NAMES_NO_START`).toEqual([]);
  });

  it.each(later.filter((c) => !(c.id in NAMES_NO_START)).map((c) => [c.id, c] as const))('%s', (id, entry) => {
    const prescriptions = (JOIN[id] ?? []).flatMap((render) => render());
    for (const { where, text } of prescriptions) {
      expect(text, `${where}: an app on the line below still owes the whole step`).toContain(
        `from ${entry.toMajor - 1}.x, start from ${entry.toMajor - 1} `,
      );
    }
    const starts = new Set(prescriptions.flatMap(({ text }) => startsNamed(text)));
    expect(starts.size, `${id}: its prescriptions name one start`).toBe(1);
    const [line, minor, patch] = [...starts][0]!.split('.').map(Number);
    expect(minor, `${id}: a bare major either skips the entry or replays the whole step`).toBeDefined();
    const replayed = composeMigrationChain({ major: line!, minor: minor!, patch }, entry.toMajor).flatMap(
      (step) => step.conversionIds,
    );
    expect(replayed, `${id}: the start replays it`).toContain(id);
    const passed = replayed.filter((other) => {
      const retiredAfter = byId.get(other)?.retiredAfter;
      return retiredAfter !== undefined && cmp(retiredAfter, entry.retiredAfter!) < 0;
    });
    expect(passed, `${id}: an app on ${entry.retiredAfter} has already passed these`).toEqual([]);
  });

  // What a wrong start costs. On 18 a decision with no `mode` takes the first
  // branch whose condition is true; this conversion writes the 17 meaning into
  // it, so an app already on 18 that starts from 17 runs every true branch.
  it('an 18.x start leaves a decision with no `mode` alone, and a 17 start does not', () => {
    const replays = (from: Parameters<typeof composeMigrationChain>[0]) =>
      composeMigrationChain(from, PROTOCOL_MAJOR).flatMap((step) => step.conversionIds);
    const id = 'flow-decision-mode-inclusive-explicit';
    expect(replays(17)).toContain(id);
    expect(replays({ major: 18, minor: 0 })).not.toContain(id);
    expect(replays({ major: 18, minor: 2 })).not.toContain(id);
  });

  it('derives the start from the release that last accepted the shape', () => {
    expect(migrateStart(18, '17.7.0')).toBe('17');
    expect(migrateStart(18, '18.0.0')).toBe('18.0');
    expect(migrateStart(18, '18.2.0')).toBe('18.2');
    expect(migrateStart(19, '18.6.0')).toBe('18');
    expect(migrateStart(19, '19.0.0')).toBe('19.0');
    expect(migrateStart(19, '19.1.2')).toBe('19.1.2');
    expect(migrateStart(20, '19.4.0')).toBe('19');
  });
});

describe('the derivation under simulated release facts', () => {
  const at = (recorded: string[], protocolMajor: number): ReleaseFacts => ({ recorded, protocolMajor });

  it('a stable 17.x label on the v18 train: the newest stable is the next major\'s, older stamps keep 17', () => {
    const facts = at(['17.4.0', '17.5.0', '17.7.0', '17.7.0'], 18);
    expect(removalMajor('17.7.0', facts)).toBe(18);
    expect(removalMajor('17.5.0', facts)).toBe(17);
    expect(removalMajor('17.2.0', facts)).toBe(17);
  });

  it('a prerelease label records no label, and the highest stamp answers the same way', () => {
    const facts = at(['17.4.0', '17.5.0', '17.7.0'], 18);
    expect(newestStable(facts)).toBe('17.7.0');
    expect(removalMajor('17.7.0', facts)).toBe(18);
    expect(removalMajor('17.5.0', facts)).toBe(17);
  });

  it('once 18.0.0 is the label, a 17.7.0 stamp still derives 18, and an 18.x stamp stays on 18', () => {
    const facts = at(['17.4.0', '17.5.0', '17.7.0', '18.0.0', '18.1.0'], 18);
    expect(removalMajor('17.7.0', facts)).toBe(18);
    expect(removalMajor('17.5.0', facts)).toBe(17);
    expect(removalMajor('18.0.0', facts)).toBe(18);
    expect(removalMajor('18.1.0', facts)).toBe(18);
  });

  it('on the 17.x line, where a retirement shipped as a minor, the newest stamp derives 17', () => {
    const facts = at(['17.4.0', '17.5.0'], 17);
    expect(removalMajor('17.5.0', facts)).toBe(17);
  });

  it('the tree\'s own reading: the newest published stable is at least every census release', () => {
    for (const r of CENSUS.releases) expect(cmp(NEWEST_STABLE, r.version)).toBeGreaterThanOrEqual(0);
  });
});
