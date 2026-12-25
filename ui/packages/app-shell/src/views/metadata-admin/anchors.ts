// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Built-in anchor relationships for the Related tab.
 *
 * Each entry tells the metadata-admin engine "items of type X belong to
 * (are anchored at) items of type Y when this predicate matches". The
 * Related panel on the parent's edit page uses this registry to decide
 * which `client.list(type)` calls to make and how to group the results.
 *
 * Adding a new relationship is intentionally a one-liner — declare it
 * here (or in your own plugin's bootstrap) and the UI picks it up with
 * no further wiring. Predicates are kept tiny because they run client-
 * side over every item returned from `list()`.
 *
 * Why not parse the schema and infer this? Some types nest the anchor
 * deep in `data.object` or `list.data.object`; some types live on the
 * parent (e.g. `fields` is embedded inside the object item itself).
 * Hand-rolled declarations are clearer than schema-walking heuristics.
 */

import * as React from 'react';
import { checkPageRecordPlacesComponent } from '@objectstack/spec/browser-safe';
import { registerMetadataResource, anchorByField } from './registry.js';

/**
 * objectstack#39710 — the report list's 数据来源 cell names the dataset by its
 * label (`./datasetNameCell.tsx`). Loaded on first draw: this module registers
 * on the console's first load (`./register-builtins.ts`), and the cell reads
 * the metadata client and the dataset catalog, which only an authoring list
 * needs. Until it lands the cell shows the stored name, as it did before.
 */
const DatasetValueCell = React.lazy(() =>
  import('./datasetNameCell.js').then((m) => ({ default: m.DatasetValueCell })),
);
const datasetCell = (value: unknown): React.ReactNode =>
  React.createElement(
    React.Suspense,
    { fallback: typeof value === 'string' ? value : null },
    React.createElement(DatasetValueCell, { value }),
  );

/**
 * The action list's Object Name and the dataset and sharing-rule lists' Object
 * column name the object by its label (`./objectNameCell.tsx`), loaded on first draw for the
 * reason the dataset cell above is.
 */
const ObjectValueCell = React.lazy(() =>
  import('./objectNameCell.js').then((m) => ({ default: m.ObjectValueCell })),
);
const objectCell = (value: unknown): React.ReactNode =>
  React.createElement(
    React.Suspense,
    { fallback: typeof value === 'string' ? value : null },
    React.createElement(ObjectValueCell, { value }),
  );

/**
 * Whether `regions` place a component on a `full` record page, by the spec's
 * own reading: `checkPageRecordPlacesComponent` is the refusal the save door
 * raises at `regions` for a `full` record page that places none.
 */
function fullRecordPagePlacesComponent(object: string, regions: unknown): boolean {
  let refused = false;
  checkPageRecordPlacesComponent(
    { type: 'record', kind: 'full', object, regions },
    { value: undefined, issues: [], addIssue: () => { refused = true; } },
  );
  return !refused;
}


export function registerBuiltinAnchors(): void {
  // ── EMBEDDED: items stored inside the object body itself ──────────
  //
  // Fields, indexes, and embedded validations don't have a top-level
  // metadata type; they live under `object.fields`, `object.indexes[]`,
  // `object.validations[]`. We surface them with `source: 'embedded'`
  // so the Related panel can list them without a separate API call.
  //
  // `fields` is stored as a NAME-KEYED MAP (`{ email: {...}, name: {...} }`)
  // — not an array — so we adapt it into an array carrying the key as
  // `name` for the panel to render.
  registerMetadataResource({
    type: '__object_field' as any,
    label: 'Field',
    anchors: [{
      anchorType: 'object',
      source: 'embedded',
      editAs: 'field',
      embeddedPath: 'fields',
      extract: (parent) => mapOrArrayToList((parent as { fields?: unknown }).fields),
      groupLabel: 'Fields',
      order: 5,
    }],
  });

  registerMetadataResource({
    type: '__object_index' as any,
    label: 'Index',
    anchors: [{
      anchorType: 'object',
      source: 'embedded',
      editAs: 'index',
      embeddedPath: 'indexes',
      extract: (parent) => {
        const raw = (parent as { indexes?: unknown }).indexes;
        if (!Array.isArray(raw)) return [];
        // Indexes have no `name`; synthesise one from their column list.
        return (raw as Array<Record<string, unknown>>).map((idx, i) => {
          const fields = Array.isArray(idx.fields) ? idx.fields.join(',') : '';
          const synthesised = fields ? `idx_${fields}` : `index_${i}`;
          return { name: synthesised, ...idx };
        });
      },
      groupLabel: 'Indexes',
      order: 10,
    }],
  });

  registerMetadataResource({
    type: '__object_validation' as any,
    label: 'Embedded validation',
    anchors: [{
      anchorType: 'object',
      source: 'embedded',
      editAs: 'validation',
      embeddedPath: 'validations',
      extract: (parent) => mapOrArrayToList((parent as { validations?: unknown }).validations),
      groupLabel: 'Embedded Validations',
      order: 15,
    }],
  });

  // ── LIST: standalone child metadata types ─────────────────────────

  // hook.object → object (beforeInsert / afterUpdate / …)
  registerMetadataResource({
    type: 'hook',
    anchors: [{
      anchorType: 'object',
      match: anchorByField('object'),
      groupLabel: 'Hooks',
      order: 20,
    }],
    createFields: ['label', 'name', 'object', 'description'],
    createDerive: [
      { from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true },
    ],
    // Without a createSchema the flat create form has no property types, so
    // every field (incl. `object`) falls back to a plain text input. Declare
    // one — mirroring `page`/`view` — so `object` gets the `ref:object` picker.
    // `object` is spec-required on HookSchema (alongside `name`, `events`);
    // `events` is supplied by createDefaults below, so the form asks only for
    // identity + the bound object.
    // The shape only: each field's words live in the Studio catalogue
    // (`./create-form-locale.ts`, objectstack#39710).
    createSchema: {
      type: 'object',
      required: ['label', 'name', 'object'],
      properties: {
        label: { type: 'string' },
        name: {
          type: 'string',
          pattern: '^[a-z_][a-z0-9_]*$',
        },
        object: {
          type: 'string',
          widget: 'ref:object',
        },
        description: {
          type: 'string',
        },
      },
    },
    createDefaults: { events: [] },
  });

  // webhook: no anchor, only a create form (objectstack#43588). Without one the
  // form offered the schema's required keys and hid the object, the trigger
  // events, the signing secret and the headers, so a new webhook saved live and
  // never fired. The bounds and defaults are `WebhookSchema`'s
  // (`ResourceEditPage.webhookTriggers-43588.test.tsx` pins that they agree); the words live in
  // the Studio catalogue (`./create-form-locale.ts`).
  registerMetadataResource({
    type: 'webhook',
    createFields: [
      'label', 'name', 'object', 'triggers', 'url', 'method', 'secret', 'headers', 'timeoutMs', 'isActive', 'description',
    ],
    createDerive: [
      { from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true },
    ],
    createSchema: {
      type: 'object',
      required: ['name', 'triggers', 'url'],
      properties: {
        label: { type: 'string' },
        name: { type: 'string', pattern: '^[a-z_][a-z0-9_]*$' },
        object: { type: 'string', widget: 'ref:object' },
        triggers: {
          type: 'array',
          items: { type: 'string', enum: ['create', 'update', 'delete', 'bulk_update', 'bulk_delete'] },
        },
        url: { type: 'string', format: 'uri' },
        method: { type: 'string', enum: ['POST', 'PUT', 'PATCH', 'DELETE'], default: 'POST' },
        secret: { type: 'string', widget: 'secret' },
        headers: { type: 'object', additionalProperties: { type: 'string' } },
        timeoutMs: { type: 'integer', minimum: 1000, maximum: 300000, default: 30000 },
        isActive: { type: 'boolean', default: true },
        description: { type: 'string' },
      },
    },
    createDefaults: { method: 'POST' },
    // The schema keeps `triggers` optional, but a webhook without one never
    // fires (`webhook/without-triggers` in `@objectstack/spec/kernel`). One
    // that is switched off is not meant to, so it saves as it is.
    requiredRows: (draft): Record<string, string> =>
      draft.isActive === false ? {} : { triggers: 'engine.validation.webhookWithoutTriggers' },
  });

  // seed: no anchor, only a create form (objectstack#43587). Its schema states
  // no `name` (a seed is stored under its address), so the served keys alone
  // never offered the one the save asks for. `externalId` is here because its
  // default, `name`, is refused for an object without that field.
  registerMetadataResource({
    type: 'seed',
    createFields: ['name', 'object', 'externalId', 'mode', 'env', 'records'],
    createSchema: {
      type: 'object',
      required: ['name', 'object', 'records'],
      properties: {
        name: { type: 'string', pattern: '^[a-z_][a-z0-9_]*$' },
        object: { type: 'string', widget: 'ref:object' },
        externalId: { type: 'string', widget: 'field-ref' },
        mode: { type: 'string', enum: ['ignore', 'upsert', 'update'] },
        env: { type: 'array', items: { type: 'string', enum: ['prod', 'dev', 'test'] } },
        records: { type: 'array', items: { type: 'object' } },
      },
    },
    createDefaults: { mode: 'ignore' },
    // objectstack#39767 — for the same reason the served list has no name
    // column; the server stamps each row's name beside the body.
    listExtraColumns: [{ key: 'name', label: 'Name' }],
    // A cleared picker holds '' and a cleared choice holds []: both mean the
    // default, where the save would read a field named '' and no environment.
    createBuildBody: ({ externalId, env, ...draft }) => ({
      ...draft,
      ...(externalId ? { externalId } : {}),
      ...(Array.isArray(env) && env.length > 0 ? { env } : {}),
    }),
  });

  // Approval is no longer a standalone metadata type (ADR-0019) — it is a flow
  // node (`type: 'approval'`). Approvals therefore surface on an object through
  // the Flows it belongs to, not a separate "Approval Processes" group.

  // page.object → object (auto-generated record pages, etc.)
  registerMetadataResource({
    type: 'page',
    anchors: [{
      anchorType: 'object',
      match: anchorByField('object'),
      groupLabel: 'Pages',
      order: 40,
    }],
    // Mirror `view`'s create form: a page (esp. a *record* page) must be able to
    // bind an `object` and pick its page `type` / `kind` at creation — the
    // identity-only form (label/name/icon/description) couldn't make a record
    // page. The block layout is then composed in the editor's PagePreview canvas.
    createFields: ['label', 'name', 'object', 'type', 'kind'],
    createDerive: [
      { from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true },
      // The kind follows the page type until the author picks one: a record
      // page starts `slotted` with no slot overridden (= the synthesized
      // default page), every other type `full` (`pageKindForType`).
      { from: 'type', to: 'kind', transform: 'page-kind', untilUserEdits: true },
    ],
    // The shape only: each field's words live in the Studio catalogue
    // (`./create-form-locale.ts`, objectstack#39710).
    createSchema: {
      type: 'object',
      required: ['label', 'name', 'type'],
      properties: {
        label: { type: 'string' },
        name: {
          type: 'string',
          pattern: '^[a-z_][a-z0-9_]*$',
        },
        type: {
          type: 'string',
          // 'list' (interface page) is the primary, most-built page type — offer
          // it first and as the default. 'dashboard' is roadmap (no distinct
          // renderer yet), so it's omitted here, matching the edit form.
          enum: ['list', 'record', 'home', 'app', 'utility'],
          default: 'list',
        },
        object: {
          type: 'string',
          widget: 'ref:object',
        },
        kind: {
          type: 'string',
          enum: ['full', 'slotted'],
          default: 'full',
        },
      },
    },
    createDefaults: { type: 'list', kind: 'full', regions: [] },
    // A record page is created `slotted` with no slots — the synthesized
    // default page, which keeps following the object (its fields, sections and
    // related lists) until the author overrides a slot. Its regions are copied
    // only when the author explicitly asks for a `full` page: choosing `full`
    // in this form (the `page-kind` derive above makes `slotted` the record
    // default, so `full` here is the author's own pick), or the page
    // designer's "Convert to full page" action (`PagePreview`). Seeding every
    // record page with the synthesized regions forked it from the default on
    // the day it was created.
    //
    // Where no copy placing a component can be made — no object chosen, the
    // object not readable, or a synthesized page that places none — the `full`
    // page starts `slotted` instead: the same default page on the day it is
    // created, and a body the save door accepts. A `full` record page that
    // places no component is refused there (`checkPageRecordPlacesComponent`).
    createSeed: async (draft, { client }) => {
      // List/interface page: pre-bind the chosen object as the data source so
      // the new page renders immediately (the author then curates columns,
      // filters, visualizations in the editor).
      if (draft?.type === 'list') {
        return draft?.object ? { interfaceConfig: { source: String(draft.object) } } : {};
      }
      if (draft?.type !== 'record') return {};
      // Not an explicit `full`: the empty slotted page. The body's `kind` is
      // stated here rather than left to the draft, so a record page reaching
      // this hook without a kind (the spec create seed says `full`) still
      // starts as the default page.
      const slotted = { kind: 'slotted' };
      if (draft.kind !== 'full') return slotted;
      if (!draft?.object) return slotted;
      const object = String(draft.object);
      try {
        const objectDef = await client.get('object', object);
        if (!objectDef || typeof objectDef !== 'object') return slotted;
        const { buildDefaultPageSchema } = await import('@object-ui/plugin-detail');
        // The running app's detail sections, from the one derivation it uses
        // (objectui#12442) — without them an object with no `fieldGroups`
        // seeded a bare `record:details`. Written in the persisted shape (field
        // NAMES). A seed has no translator, so the derivation's own headings
        // ("More details", and the ungrouped bucket of a grouped object) are
        // the inline locale maps of their catalogue keys, and the saved
        // headings stay translated; the "More details" section's `name` keeps
        // the per-object i18n anchor, which still wins over its map.
        const {
          deriveStudioDetailSections,
          toAuthoredDetailSections,
          loadPersistedSectionLabels,
        } = await import('../recordDetailSections.js');
        const sections = toAuthoredDetailSections(
          deriveStudioDetailSections(objectDef as any, await loadPersistedSectionLabels(objectDef as any)),
        );
        const synth = buildDefaultPageSchema(objectDef as any, sections ? { sections: sections as any } : undefined) as Record<string, any>;
        if (!fullRecordPagePlacesComponent(object, synth?.regions)) return slotted;
        const seed: Record<string, unknown> = { regions: synth.regions };
        if (synth?.template) seed.template = synth.template;
        return seed;
      } catch {
        return slotted;
      }
    },
  });

  // A view is the canonical first-class ViewItem ({ viewKind: 'list', config }),
  // bound to its object by the top-level `object` foreign key. A view is a
  // list: `@objectstack/spec` 19 retired the form family (ADR-0159 D7), and a
  // form is created as a `form` item, under its own type.
  registerMetadataResource({
    type: 'view',
    anchors: [{
      anchorType: 'object',
      match: anchorByField([
        'object',
        'config.data.object',
      ]),
      groupLabel: 'Views',
      order: 30,
    }],
    createFields: ['label', 'name', 'object', 'kind'],
    createDerive: [
      { from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true },
    ],
    // The shape only: each field's words live in the Studio catalogue
    // (`./create-form-locale.ts`, objectstack#39710).
    createSchema: {
      type: 'object',
      required: ['label', 'name', 'object'],
      properties: {
        label: { type: 'string' },
        name: {
          type: 'string',
          pattern: '^[a-z_][a-z0-9_]*$',
        },
        object: {
          type: 'string',
          widget: 'ref:object',
        },
        // The list layout; its value becomes the list `config.type`.
        kind: {
          type: 'string',
          enum: ['grid', 'kanban', 'gallery', 'calendar', 'timeline', 'gantt', 'chart'],
          default: 'grid',
        },
      },
    },
    // Emit a canonical ViewItem. `name` is the globally-unique qualified id
    // `<object>.<key>`, and `viewKind` is `list`, the one family a view item
    // has (ADR-0159 D7). It carries the chosen list layout (grid/kanban/…) at
    // `config.type`.
    createBuildBody: (draft) => {
      const object = String(draft.object ?? '');
      const key = String(draft.name ?? '');
      const qualifiedName =
        key.includes('.') || !object ? key : `${object}.${key}`;
      return {
        name: qualifiedName,
        object,
        viewKind: 'list',
        label: draft.label,
        config: {
          type: (draft.kind as string) || 'grid',
          columns: [],
          data: { provider: 'object', object },
        },
      };
    },
  });

  // flow may reference an object at the root or under `on`
  registerMetadataResource({
    type: 'flow',
    anchors: [{
      anchorType: 'object',
      match: anchorByField(['object', 'on.object', 'trigger.object']),
      groupLabel: 'Flows',
      order: 50,
    }],
    // No `type` row (objectstack#44713): a `record_change` or `api` flow is
    // refused until its Start node says what starts it, which this form cannot
    // ask. What starts the flow is chosen on the Start node, as after the
    // Flows list's own create, which writes `autolaunched` too.
    createFields: ['label', 'name', 'description'],
    createDerive: [
      { from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true },
    ],
    // `type` is a required FlowSchema enum: the spec's create seed value.
    createDefaults: { type: 'autolaunched', nodes: [], edges: [] },
    // The Flows list's own skeleton, start and end nodes named in the author's
    // language, and switched off as that create leaves it (objectstack#44713):
    // the server refuses a flow with no start node. Loaded on the save, so the
    // console's first load does not carry the designer's strings.
    createSeed: async () => {
      const [{ buildFlowSkeleton }, { designerLocaleOf, t }] = await Promise.all([
        import('../studio-design/skeletons.js'),
        import('./i18n.js'),
      ]);
      const locale = designerLocaleOf(document.documentElement.lang);
      const { nodes, edges } = buildFlowSkeleton(
        '',
        '',
        t('engine.studio.auto.nodeStart', locale),
        t('engine.studio.auto.nodeEnd', locale),
      );
      return { nodes, edges, status: 'obsolete' };
    },
  });

  // objectstack#44830: a job made here can only import data. The save door
  // refuses one with no `pull`, and `pull` is optional in the schema, so the
  // default create list (required keys and the header) left it out and no job
  // could be saved.
  registerMetadataResource({
    type: 'job',
    createFields: ['label', 'name', 'description', 'schedule', 'pull', 'organization', 'enabled'],
    createDerive: [
      { from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true },
    ],
  });

  // objectstack#44830: `provider` and what goes with it are optional in the
  // schema, so the default create list made only entries nothing can call.
  registerMetadataResource({
    type: 'connector',
    createFields: ['label', 'name', 'type', 'description', 'provider', 'providerConfig', 'auth', 'enabled'],
    createDerive: [
      { from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true },
    ],
  });

  // ADR-0020: `workflow` retired as a metadata type — record state machines
  // are a `state_machine` validation rule on the object (no separate anchor).

  // ADR-0088: `trigger` retired as a metadata type — sync data-layer logic is
  // a `hook` (lifecycle events); async automation is a `record_change` flow.
  // Neither anchors here, so there is no standalone "Triggers" group.

  // ADR-0088 / objectstack#4509: `validation` retired as a metadata type. A
  // validation rule is embedded in its object (`object.validations`) and only
  // there — that anchor is `__object_validation` at the top of this file, and it
  // stays. There is no standalone "Validations" group and no create affordance,
  // because a standalone rule was never evaluated: the schema has no
  // object-binding key, every variant is `.strict()` so an author could not add
  // one, and no merge code ever read such an item. It saved cleanly and gated
  // nothing (framework ledger, `packages/spec/liveness/validation.json`).
  // Re-measured at `@objectstack/spec` 17.0.0-rc.6: `validation` is in neither
  // the registered-kind registry nor the unregistered-kind schema list.
  // Console history: this file registered that door (with `createFields` /
  // `createSchema`) until objectui#4132 removed it.

  // permission has a sparse object-keyed map under `objects`. Match by
  // membership of the parent name in that map.
  registerMetadataResource({
    type: 'permission',
    anchors: [{
      anchorType: 'object',
      match: (item, name) => {
        const objs = (item as { objects?: Record<string, unknown> })?.objects;
        return !!objs && typeof objs === 'object' && name in objs;
      },
      groupLabel: 'Permissions',
      order: 60,
    }],
    createFields: ['label', 'name'],
    createDerive: [
      { from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true },
    ],
    createDefaults: { objects: {} },
    // The set's EditPage, `PermissionMatrixEditPage`, edits the live set and
    // reads no draft (objectui#7611). objectstack#38149 — a create asks for
    // its package first, so a new set is saved as a draft there and published
    // at once (`createLive` holds only for a package-less create, which the
    // editor no longer starts); the matrix's live save of it, naming no
    // package, lands on that package's row.
    createLive: true,
  });

  // action — both record-scoped and object-scoped actions live here.
  // Schemas vary, so accept any of the three common shapes.
  registerMetadataResource({
    type: 'action',
    anchors: [{
      anchorType: 'object',
      match: anchorByField([
        'object',
        'target.object',
        'on.object',
      ]),
      groupLabel: 'Actions',
      order: 55,
    }],
    createFields: ['label', 'name', 'objectName', 'icon'],
    // The spec's `objectName` column, by the object's label.
    listCells: { objectName: { render: objectCell } },
    createDerive: [
      { from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true },
    ],
    // Without a `createSchema` the create form falls back to the server's edit
    // schema (or its FormView layout), where `objectName` carries no widget hint
    // and renders as a plain text input (objectui#2325). Declaring it here — the
    // same pattern `view`/`page` use — makes the object-binding field a proper
    // `ref:object` dropdown and the icon field a searchable picker. `objectName`
    // is the spec's action→object binding key (ActionSchema has no `object`); it
    // stays optional because record-scoped / global actions bind no object.
    // The shape only: each field's words live in the Studio catalogue
    // (`./create-form-locale.ts`, objectstack#39710).
    createSchema: {
      type: 'object',
      required: ['label', 'name'],
      properties: {
        label: { type: 'string' },
        name: {
          type: 'string',
          pattern: '^[a-z_][a-z0-9_]*$',
        },
        objectName: {
          type: 'string',
          widget: 'ref:object',
        },
        icon: {
          type: 'string',
          widget: 'icon',
        },
      },
    },
    // A new action defaults to `type: 'script'` (ActionType.default), which the
    // spec requires to carry an executable `body` or `target` — otherwise the
    // draft fails validation on save (422) and AppPlugin registers no engine
    // handler (the objectstack-ai/objectstack#2169 "Mark Done" runtime miss). Seed a no-op L2 body so
    // "New action -> name -> Save" round-trips; the author edits the source after.
    createDefaults: {
      type: 'script',
      body: { language: 'js', source: 'return { success: true };' },
    },
  });

  // dashboard / report — surface ones bound to a specific object.
  // Many will not have an explicit anchor; those simply don't appear.
  registerMetadataResource({
    type: 'dashboard',
    anchors: [{
      anchorType: 'object',
      match: anchorByField(['object', 'data.object']),
      groupLabel: 'Dashboards',
      order: 80,
    }],
    createFields: ['label', 'name', 'description'],
    createDerive: [
      { from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true },
    ],
    createDefaults: { widgets: [] },
  });
  registerMetadataResource({
    type: 'report',
    anchors: [{
      anchorType: 'object',
      match: anchorByField(['object', 'data.object']),
      groupLabel: 'Reports',
      order: 81,
    }],
    // ADR-0021 single-form: a report is dataset-bound — `objectName` and the
    // legacy `columns` array were removed from ReportSchema, so seeding them
    // here produced a stub that failed server validation ("a report needs
    // `dataset` + `values`"). Report-create now lights up the canvas +
    // ReportDefaultInspector (see CREATE_MODE_CANVAS_TYPES), where the author
    // picks the dataset/measures/dimensions directly; we just seed a sensible
    // starting type.
    createFields: ['label', 'name', 'description'],
    createDerive: [
      { from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true },
    ],
    // Seed `drilldown:true` so the inspector toggle reflects the schema default
    // (otherwise it shows OFF on a fresh report while the spec default is true).
    createDefaults: { type: 'summary', drilldown: true },
    // objectstack#39710 — the spec's `dataset` column, by the dataset's label.
    listCells: { dataset: { render: datasetCell } },
  });

  // Cosmetic defaults for the `object` type list page — gives Object the
  // same look as every other metadata type while still surfacing the
  // fields/columns developers care about most.
  registerMetadataResource({
    type: 'object',
    iconName: 'database',
    domain: 'data',
    // Protocol-driven create form: ask for identity only. The rest of
    // the object (fields, validations, indexes, hooks, …) is added
    // through the bespoke designer that takes over on the edit page,
    // so requiring it up-front would just front-load 30 inputs with
    // no payoff.
    createFields: ['label', 'pluralLabel', 'name', 'description'],
    createDerive: [
      { from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true },
      { from: 'label', to: 'pluralLabel', transform: 'plural-en', untilUserEdits: true },
    ],
    // `fields` is the only other required key on the ObjectSchema —
    // seed it as an empty record so the saved body validates.
    createDefaults: { fields: {} },
    searchableFields: ['name', 'label', 'pluralLabel', 'description'],
    // objectstack#36860 — the list columns are the spec's
    // (`METADATA_LIST_REGISTRY`): name, label, plural label, field count,
    // description.
  });

  // A dataset: the spec's `object` column, by the object's label. Only the
  // cell is registered; everything else the dataset list and editor draw is
  // the served type entry's, as before.
  registerMetadataResource({
    type: 'dataset',
    listCells: { object: { render: objectCell } },
  });

  // objectui#12982 — the declared sharing rules Setup lists read-only
  // (`sharing-rule-catalog.ts`): what each grants, and the package that
  // declares it.
  registerMetadataResource({
    type: 'sharing_rule',
    iconName: 'share-2',
    searchableFields: ['name', 'label', 'description', 'object'],
    // objectstack#36860 — name / label / object / shared with / access level
    // are the spec's columns; the declaring package is served beside each row.
    listCells: {
      // objectstack#40579 — the protected object by its label, as the action
      // and dataset lists name theirs.
      object: { render: objectCell },
      sharedWith: {
        render: (value) => {
          const v = value as { type?: unknown; value?: unknown } | null | undefined;
          return v && typeof v === 'object' ? `${String(v.type ?? '')}: ${String(v.value ?? '')}` : '—';
        },
      },
    },
    listExtraColumns: [
      {
        key: '_packageId',
        label: 'Package',
        render: (value) => (typeof value === 'string' && value && value !== 'sys_metadata' ? value : '—'),
      },
    ],
  });
}

/**
 * Coerce an embedded "collection" into a list of `{ name, …rest }`.
 *
 * ObjectStack stores some embedded collections as name-keyed maps
 * (`object.fields`) and others as arrays (`object.indexes`). Both want
 * to render the same way in Related; this helper papers over the gap
 * by injecting the map key as `name` when needed.
 */
function mapOrArrayToList(raw: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
  if (raw && typeof raw === 'object') {
    return Object.entries(raw as Record<string, unknown>).map(([k, v]) => {
      const body = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
      return { name: k, ...body };
    });
  }
  return [];
}
