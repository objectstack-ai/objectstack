// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MANIFEST-COLLECTION SPELLING of a metadata type — the `defineStack()` half
 * of the plural↔singular vocabulary, moved to a schema-free module (#11503)
 * under the #10096 standing principle (recorded verbatim, untranslated):
 * 「浏览器可达的 spec 导出面必须 schema-free」.
 *
 * ## Why this module exists, and imports NOTHING
 *
 * `pluralToSingular` is a runtime value with ONE owner (#7378 row 2 — copying
 * the map into a consumer would be the per-implementation folk normalization
 * that ruling forbids), and `@objectstack/core` — a package every browser
 * client links eagerly — reads it to key metadata stores. When the map's
 * declaration lived in `shared/metadata-collection.zod.ts`, that one value
 * import put the whole `/shared` schema graph on every browser consumer's
 * eager closure (#11503's measurement: the console's eagerly-loaded vendor
 * chunk kept the `/shared` bundle through core's edge after every
 * consumer-side lever was ablated). So the declaration lives HERE, in the
 * schema-free `/meta-spelling` entry's graph, and `/shared` re-exports it —
 * same symbols, same owner, no schema closure on the vocabulary path.
 *
 * ## ⚠️ This map is NOT `META_URL_TO_SINGULAR` (#8424)
 *
 * The two maps are deliberately different contracts that merely overlap:
 *
 *  - **This map** (`PLURAL_TO_SINGULAR`) is the MANIFEST-COLLECTION map. Its
 *    keys are the properties an author writes in `defineStack()`
 *    (`objects: [...]`, `apps: [...]`), and
 *    `kernel/metadata-authoring-lint.ts` iterates it to decide WHICH
 *    COLLECTIONS EXIST at stack level. It has no `fields`, `seeds`,
 *    `externalCatalogs` or `translations` spelling, because none of those is
 *    a stack-level collection.
 *  - **`META_URL_TO_SINGULAR`** (`./metadata-url-spelling`) is the URL map:
 *    its keys are path segments a client may send to `/meta/:type`, derived
 *    at build time from this map ∪ the registry's REST plurals.
 *
 * Merging them would advertise stack collections that do not exist (see the
 * `fields:` incident recorded in `./metadata-url-spelling`). Keep them
 * distinct symbols with distinct domains.
 *
 * `check:stack-collection-maps` pins this map's key set against
 * `ObjectStackDefinitionSchema` (both directions, waivers recorded there),
 * and `check:meta-url-spelling` re-derives the URL map from it on every lap.
 *
 * @module
 */

/**
 * Mapping from plural manifest field names to singular metadata type names.
 *
 * Manifest / `defineStack()` uses plural property names because they are
 * collection fields (e.g. `objects: [...]`, `apps: [...]`).  The metadata
 * registry and `MetadataTypeSchema` use singular names as the canonical form.
 *
 * Use this mapping at the boundary where manifest fields are fed into the
 * metadata registry to ensure a consistent singular naming convention.
 */
export const PLURAL_TO_SINGULAR: Record<string, string> = {
  objects: 'object',
  apps: 'app',
  forms: 'form',
  pages: 'page',
  dashboards: 'dashboard',
  reports: 'report',
  datasets: 'dataset',
  actions: 'action',
  // `themes: 'theme'` was removed by commit 35ad101bc (ADR-0049; the carrier key is
  // retired). Its absence here is load-bearing twice over: the generated
  // `META_URL_TO_SINGULAR` (gen:meta-url-spelling) loses the fold, so
  // `/meta/theme` gets `unrecognisedMetaTypeRefusal`'s loud verdict instead of
  // the store-anything branch from before commit 2306a765c; and `applyConversionsToStoredItem`
  // passes legacy `theme` rows through untouched rather than manufacturing a
  // collection for them.
  flows: 'flow',
  jobs: 'job',
  positions: 'position',
  // [ADR-0168 D3.2] A pair's adjustments of an app's positions, filed as items of their own type.
  positionExtensions: 'position_extension',
  // [ADR-0168 D3.3] A pair's adjustments of an app's permission sets, filed as items of their own type.
  permissionExtensions: 'permission_extension',
  permissions: 'permission',
  // [ADR-0066 D1, #5870] Package-declared authorization capabilities. The
  // singular form is what the registry and the security catalog read back
  // (`listItems('capability')`) and what `AppPlugin` already registers
  // under; without the mapping the registration seam stored them as
  // `'capabilities'`, a store nothing reads.
  capabilities: 'capability',
  sharingRules: 'sharing_rule',
  // [ADR-0142 D1/D5] Ownership queues and the assignment rules that route into them.
  queues: 'queue',
  assignmentRules: 'assignment_rule',
  apis: 'api',
  webhooks: 'webhook',
  agents: 'agent',
  tools: 'tool',
  skills: 'skill',
  aiContexts: 'ai_context',
  knowledgeSources: 'knowledge_source',
  // `ragPipelines: 'rag_pipeline'` was removed (ADR-0049 enforce-or-remove): no
  // stack could declare the collection — `ObjectStackDefinitionSchema` never
  // carried the key, so `defineStack` refused it — and no producer or reader of
  // a `rag_pipeline` item was found in objectstack (with its ui workspace),
  // hotcrm or gallery (the cloud repository was not measured). Like the `themes`
  // row above, its absence moves `/meta/rag_pipeline` out of the generated
  // `META_URL_TO_SINGULAR`, so a write to the type gets
  // `unrecognisedMetaTypeRefusal`'s verdict instead of the no-schema
  // store-anything branch (unless the deployment's `sys_metadata` already holds
  // the namespace: the write door exempts a namespace that predates the write),
  // and `GET /meta/types` stops advertising it as creatable. The D3 semantic
  // entry `meta-type-rag-pipeline-retired` carries it to upgraders.
  hooks: 'hook',
  mappings: 'mapping',
  picklists: 'picklist',
  analyticsCubes: 'analytics_cube',
  connectors: 'connector',
  datasources: 'datasource',
  views: 'view',
  emailTemplates: 'email_template',
  docs: 'doc',
  books: 'book',
};

/** Reverse mapping: singular metadata type → plural manifest field name. */
export const SINGULAR_TO_PLURAL: Record<string, string> = Object.fromEntries(
  Object.entries(PLURAL_TO_SINGULAR).map(([plural, singular]) => [singular, plural]),
);

// ───────────────────────────────────────────────────────────────────────────
// The own-property guard both folds below carry
// ───────────────────────────────────────────────────────────────────────────
//
// Both tables sit on `Object.prototype`, so a bare index resolves its members
// for an off-vocabulary `key`: `constructor` handed the `Object` FUNCTION, and
// `toString` / `valueOf` their prototype methods, out of a signature that
// declares `string`. The `??` never fires on those, because the inherited
// member is truthy. `key` is uncontrolled: these folds sit at the boundary
// where manifest fields and `/meta/:type` path segments — both author- and
// client-supplied — are fed into the metadata registry.
//
// `SINGULAR_TO_PLURAL` is built by `Object.fromEntries` rather than written as
// a literal, which changes nothing here: `Object.fromEntries` returns an
// ORDINARY object, measured to carry `Object.prototype` on its chain exactly as
// `PLURAL_TO_SINGULAR` does. It is the same defect, and it takes the same fix.
//
// The refusal value is each function's own declared one — `key` returned
// verbatim, which is what an unmapped word already gets. The guard only
// narrows: every declared spelling is an own key, and `check:stack-collection-maps`
// pins that key set from the other side.
//
// ⛔ Not a null-prototype table, for the reason `src/data/type-compat.ts`
// records: a `__proto__: null` object literal does not type-check against the
// `Record<…>` annotation at all (TS2353), and the
// `Object.assign(Object.create(null), …)` spelling that does compile silently
// COSTS the annotation's exhaustiveness check. ⛔ Not a list of prototype
// member names either — a guard that names words does not survive the next
// prototype member.

/** Convert a plural manifest field name to its singular metadata type name. Returns the input unchanged if no mapping exists. */
export function pluralToSingular(key: string): string {
  if (Object.prototype.hasOwnProperty.call(PLURAL_TO_SINGULAR, key) && PLURAL_TO_SINGULAR[key]) {
    return PLURAL_TO_SINGULAR[key];
  }
  return key;
}

/** Convert a singular metadata type name to its plural manifest field name. Returns the input unchanged if no mapping exists. */
export function singularToPlural(key: string): string {
  if (Object.prototype.hasOwnProperty.call(SINGULAR_TO_PLURAL, key) && SINGULAR_TO_PLURAL[key]) {
    return SINGULAR_TO_PLURAL[key];
  }
  return key;
}
