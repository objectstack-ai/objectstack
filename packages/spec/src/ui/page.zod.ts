// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';
import { EvaluatedExpressionInputSchema } from '../shared/expression.zod';
import { VISIBILITY_ONLY_STRICT_OPTIONS } from '../shared/editability-boundary';
import { SortItemSchema } from '../shared/enums.zod';
import { I18nLabelSchema, AriaPropsSchema } from './i18n.zod';
import { ResponsiveStylesSchema } from './responsive.zod';
import { enumWithRetiredValues, retiredKey } from '../shared/retired-key';
import {
  UserActionsConfigSchema,
  AppearanceConfigSchema,
  UserFiltersSchema,
  ViewFilterElementSchema,
  AddRecordConfigSchema,
  ListColumnSchema,
  EmptyStateSchema,
} from './view.zod';

import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
import { ruleArrayFilterError } from './filter-rule-array';
import { listViewColumnsUnionError } from './list-columns-mix';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { OverrideDeclarationFields } from '../kernel/override-declaration.zod';
import { PAGE_TYPE_DEFAULT, misplacedDefaultPageRefusal } from './default-record-page';
import {
  SAME_ORIGIN_API_PATH_RE as SHARED_SAME_ORIGIN_API_PATH_RE,
  API_RESPONSE_PATH_RE,
  API_READ_NO_CREDENTIALS,
  sameOriginApiPathRefusal,
} from './same-origin-api-read';
import { PAGE_TEMPLATE_OPEN_GRID, PAGE_TEMPLATE_SLOTS, type PageTemplate } from './page-template-slots';
import { checkPageRecordPlacesComponent } from './page-record-places-component';

/**
 * Shared history for this file (#4001).
 *
 * A page's failure mode is visual, and therefore easy to misread. A dropped key
 * renders a page — just not the one that was authored. The author sees output,
 * assumes the schema was understood, and goes looking for the mistake in their
 * layout rather than in their spelling.
 */
const PAGE_HISTORY =
  'Until this shape was closed these were dropped silently — the page still rendered, '
  + 'without whatever the key was meant to configure.';

/**
 * Page Region Schema
 * A named region in the template where components are dropped.
 */
export const PageRegionSchema = lazySchema(() => strictObject({
  surface: 'this page region',
  history: PAGE_HISTORY,
  aliases: { id: 'name', region: 'name', children: 'components', items: 'components', content: 'components', size: 'width', span: 'width' },
}, {
  name: z.string().describe("Region name — a slot the page's `template` places: header, sidebar, main, aside or footer on 'default' and 'three-column'; header, sidebar or main on 'header-sidebar-main'; any name on 'dashboard' (header and footer span it, every other region is a grid cell). One region per slot. A name the template does not place, and a second region filling a slot already filled, are refused.").meta({ title: 'Region' }),
  width: z.enum(['small', 'medium', 'large', 'full']).optional().meta({ title: 'Width' })
    .describe("Region width. A region named `main` takes only 'full', which is page-wide: the page drops its max-width cap and fills the screen. 'small', 'medium' and 'large' are refused on `main`, because a `main` region is drawn at the width its template leaves it: beside `sidebar` and `aside` it takes the space they leave, and on 'dashboard' it is one grid cell."),
  components: z.array(z.lazy(() => PageComponentSchema)).describe('Components in this region').meta({ title: 'Components' })
}));

// Page-component TYPES retired by name → the prescription an author who still
// writes one receives (#14159; director ruling 2026-09-01, batch #26, maintainer
// verbatim 「同意」: option B — `user:profile` is explicitly NOT author-placeable,
// and no renderer is built). Declared with `//` on purpose — the
// `CHATTER_POSITION_RETIRED` placement note in component.zod.ts applies:
// build-docs takes a file's first JSDoc per exported symbol, and this needs no
// doc page.
//
// This is an enum-VALUE narrowing (the def survives, one member fewer), so there
// is no `retiredKey()` tombstone to hang the prescription on — the enum's own
// error map below carries it, keyed on `issue.input` so only a value that USED
// to be legal gets the "not author-placeable" message (the `record:chatter`
// `position` precedent, #8762). What the enum's error map cannot do on its own
// is reach the author: `PageComponentSchema.type` is
// `z.union([PageComponentType, z.string()])`, and the open string arm admits
// every string the enum refuses — the gap the `element:filter` / `element:form`
// retirements recorded as "a node-level refusal is not expressible here". It is
// expressible one level up, and this map is what makes it so: the union carries
// a check against it (see `PageComponentSchema.type`), so the name is refused
// with this prescription at the element's own path (`code: 'custom'`), and the
// kept `ComponentPropsMap` row (component.zod.ts) refuses the props bag with
// the same text for every reader that dispatches on the row — as `z.never` for
// `user:profile`, which never had an authorable key, and as the per-key
// `retiredKey` tombstones whose element-grain tail this map reuses for the two
// elements. One prescription, three doors, no drift.
//
// Adding a member here is an accept-set narrowing (Clause ②) — a contract
// decision, never a convenience: an entry needs the ruling that retired the
// type, the measured zero-renderer finding, and the row + enum edits beside it.
// For a member retired BEFORE this map existed, one more thing: that member's
// own docblock must already record the surviving bare node as unintended —
// family resemblance to a member already here is NOT a reason to add one.
//
// The prescription names no issue id on purpose — `check:doc-authoring` refuses
// citation-shaped tokens in text printed AT the customer (maintainer ruling
// 2026-08-12); the anchors for an internal reader are HERE: the ruling is
// objectstack#14159 (option B of the objectstack#12183 ask), the zero-renderer
// measurement is objectui#7135.
export const RETIRED_PAGE_COMPONENT_TYPES: ReadonlyMap<string, string> = new Map([
  ['user:profile', '`user:profile` is not a page-placeable element — it is shell chrome (the '
    + "signed-in user's avatar menu, which the app shell renders itself on every page), no "
    + 'renderer for it exists anywhere by ruling, and there is nothing to put in its place: '
    + 'delete the component node and let the shell render the profile. Until this refusal an '
    + 'authored `user:profile` node validated clean and drew the red unknown-type panel in '
    + 'front of an end user — the ADR-0078 shape its four sibling shell singletons closed with '
    + 'renderers; this one gets no renderer '
    + '(zero measured pull — a future consumer files a feature card, and the refusal flips '
    + 'additively). Removed from `PageComponentType` in @objectstack/spec 17 (ADR-0049 '
    + 'enforce-or-remove); the name stays refused here so the failure lands in front of the '
    + 'author, not the user.'],
  // #9220 / #9249, ADR-0049 enforce-or-remove at ELEMENT grain. The node-level
  // half of two retirements that could only reach their KEYS when they landed:
  // each element's own docblock (component.zod.ts) recorded the remainder as
  // structural — "A bare node with empty `properties` parses clean (the open
  // `type` union accepts any string, so a node-level refusal is not expressible
  // here)". It is expressible HERE, and this map is what makes it so.
  //
  // The prescription is the element-grain TAIL of that element's own
  // `retiredKey` tombstones, reused verbatim: the node message is the key
  // message with its `property \`<key>\`` clause dropped, so the two doors
  // carry one text and cannot drift (pinned in `component.test.ts`). No new
  // prose is authored here.
  ['element:filter', '`element:filter` was removed in @objectstack/spec 17 '
    + '(ADR-0049) — the whole `element:filter` element is retired: no renderer for it '
    + 'ever shipped in objectui, framework or cloud (App Studio\'s designer palette lists it as a '
    + 'no-renderer exclusion), so every key on this element was a capability claim nothing '
    + 'kept. Delete the `element:filter` component; list surfaces own their filtering — use a '
    + "view's `userFilters` quick-filter bar or the list toolbar's filter builder. "
    + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.'],
  // #21504, ADR-0049 enforce-or-remove (triage ruling 5963897014: retire,
  // refused by name — the `user:profile` precedent above). Zero producers
  // measured in objectstack, cloud and hotcrm, and objectui registers no
  // renderer on purpose (`components/src/renderers/placeholders.tsx`, "the
  // floating chat overlay (see plugin-chatbot) is the canonical entry point"),
  // so an authored node validated clean and drew the loud unknown-type panel.
  // The `user:profile` shape, not the `element:*` one: the row's four keys go
  // with the element, so the kept `ComponentPropsMap` row refuses the WHOLE bag
  // (`retiredComponentProps`) with this text — no per-key tombstones, because
  // nothing about any single key is worth saying apart from "the element is
  // gone". No `os migrate meta` sentence either: there is no mechanical edit to
  // list (a conversion does not delete authored page nodes), and the D3 entry
  // `ui-ai-chat-window-retired` carries the delegated deletion. `defaultAgent`
  // is named because it is the live knob for the one thing `agentId` reached
  // for: which platform agent the ambient chat answers with (ui/app.zod.ts).
  ['ai:chat_window', '`ai:chat_window` was removed in @objectstack/spec 17 (ADR-0049) — no '
    + 'renderer for it ever shipped: the console leaves it unregistered on purpose, so a page '
    + 'that placed one validated clean and then drew "Unknown component type" in front of an '
    + 'end user, and its `mode`, `agentId`, `context` and `aria` props configured nothing. AI '
    + 'chat is not a page element: the floating chat overlay the console mounts on every page '
    + 'is the supported entry point. Delete the `ai:chat_window` component node and put nothing '
    + "in its place; to choose which platform agent the overlay answers with, set the app's "
    + '`defaultAgent`.'],
  // #24162, ADR-0049 enforce-or-remove, by the maintainer's ruling quoted on
  // that card (triage record 6232511377): face 4 of the objectui#12438 ruling C —
  // the approval request page's raw JSON panel — is dropped, because the person
  // deciding an approval has no business need to read the request as JSON.
  // `record:json` (#23745) was declared spec first for that one panel and
  // shipped only in the 18.0.0-next.3 prerelease: no renderer registered it,
  // no page placed it (objectui and objectstack measured zero), and its one
  // planned producer was closed unmerged. The `ai:chat_window` shape: the
  // row's three keys go with the element, so the kept `ComponentPropsMap` row
  // refuses the WHOLE bag (`retiredComponentProps`) with this text. No
  // `os migrate meta` sentence: there is no mechanical edit to list (a
  // conversion does not delete authored page nodes), and the D3 entry
  // `ui-record-json-retired` carries the delegated deletion. No replacement is
  // named, by ruling.
  ['record:json', '`record:json` was removed in @objectstack/spec 18 (ADR-0049) — it shipped '
    + 'only in the 18.0.0-next.3 prerelease, declared for one raw-JSON panel on the approval '
    + 'request page, and that panel was dropped: the person deciding an approval has no business '
    + 'need to read a record as raw JSON, so no renderer draws the type and no page places it, and '
    + 'its `field`, `label` and `requiredPermissions` props configure nothing. Delete the '
    + '`record:json` component node and put nothing in its place.'],
  // #24230, ADR-0049 enforce-or-remove, executing ruling B on #23892 (record
  // 6216295104, item 2: "the separate Installed Apps view retires once the
  // filtered view serves its actions"). objectui#12733 (PR objectui#12926,
  // merged 35244b6379) deleted the type's one renderer, and its one producer,
  // `@objectstack/cloud-connection`'s `marketplace_installed` page, had already
  // left the `MARKETPLACE_INSTALLED_UI_BUNDLE` (#23933): the bundle's "Installed
  // Apps" navigation entry now opens the console's `developer:packages`
  // component with `params: { source: 'marketplace' }`. The type was never a
  // `PageComponentType` member (a plugin console widget on the open string
  // arm, in a namespace the enum does not reserve), so without this entry the
  // retired name would fall back to an open-arm custom string and parse in
  // silence. The `ai:chat_window` shape: the kept `ComponentPropsMap` row
  // refuses the WHOLE bag (`retiredComponentProps`) with this text; it never
  // had a key. No `os migrate meta` sentence: deleting an authored page node is
  // the author's layout decision, which the D3 entry
  // `ui-marketplace-installed-list-retired` delegates.
  ['marketplace:installed-list', '`marketplace:installed-list` was removed in @objectstack/spec '
    + '18 (ADR-0049) — the separate Installed Apps view it drew was retired, so no renderer '
    + 'draws the type and the console would show "Unknown component type" in its place. The '
    + 'Installed Apps list is Setup → Packages filtered to Source = marketplace: the console\'s '
    + '`developer:packages` component opened with `params: { source: \'marketplace\' }`. Delete '
    + 'the `marketplace:installed-list` component node; to link to that view, add a `component` '
    + 'navigation item with `componentRef: \'developer:packages\'` and '
    + '`params: { source: \'marketplace\' }`.'],
  ['element:form', '`element:form` was removed in @objectstack/spec 17 '
    + '(ADR-0049) — the whole `element:form` element is retired: no renderer for it '
    + 'ever shipped in objectui, framework or cloud (App Studio\'s designer palette lists it as a '
    + 'no-renderer exclusion — "use the object-bound `object-form` block"), so every key on '
    + 'this element was a capability claim nothing kept. Delete the `element:form` component '
    + 'and use the object-bound `object-form` block instead — it is rendered, '
    + 'designer-publishable, and carries the same intent (`objectName`, `fields`, `mode`, '
    + '`submitText`). '
    + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.'],
]);

/**
 * Standard Page Component Types
 *
 * `user:profile` REMOVED (#14159, ADR-0049 enforce-or-remove — option B of the
 * objectstack#12183 ask, ruled 2026-09-01): a user profile is shell chrome (the
 * avatar menu), no mainstream product makes it a page-placeable component, and
 * no renderer for it ever existed anywhere (objectui#7135 measured the zero
 * with a positive control in the same query shape). Like the `element:filter`
 * / `element:form` removals below, dropping the value is NOT de-advertisement
 * only: the name is refused through {@link RETIRED_PAGE_COMPONENT_TYPES} — by
 * this enum's error map, by the check on `PageComponentSchema.type` that the
 * open string arm would otherwise defeat, and by the kept `ComponentPropsMap`
 * row. (`user:profile` was refused by name from the day it left the enum; the
 * two elements left the enum first and were refused by name later, once this
 * map existed to express it.)
 *
 * `ai:chat_window` REMOVED (#21504, ADR-0049 enforce-or-remove) the
 * `user:profile` way: refused by name from the day it left the enum, its row
 * kept as a whole-bag refusal. No renderer ever shipped and none is wanted —
 * the console's floating chat overlay is the supported AI chat entry point, so
 * an inline page-level chat window is not part of the authorable surface.
 *
 * `record:json` REMOVED (#24162, ADR-0049 enforce-or-remove) the same way, one
 * prerelease after it was declared (#23745, published in 18.0.0-next.3 only):
 * the approval request page's raw JSON panel it was declared for was dropped
 * by the maintainer, so it has no renderer, no placement and no producer.
 */
export const PageComponentType = z.enum([
  // Structure
  'page:header', 'page:footer', 'page:sidebar', 'page:tabs', 'page:accordion', 'page:card', 'page:section',
  // Record Context
  // `record:discussion` is `record:chatter`'s registration-preferred twin
  // (#8744): same renderer, same inputs, same `ComponentPropsMap` row, and the
  // default-page synthesizer emits it — it was authorable only through the
  // open string arm below, which is what let its props bag dodge the #5068
  // gate's dispatch.
  'record:details', 'record:highlights', 'record:related_list', 'record:activity', 'record:chatter', 'record:discussion', 'record:path', 'record:alert', 'record:quick_actions', 'record:reference_rail', 'record:history',
  // #22472 (the spec half of the objectui#12045 ruling 6079807016, letter 乙):
  // the approval decision panel of a `sys_approval_request` record page — the
  // request's decision progress and its declared decision actions in one node.
  // DECLARED here, spec first, rather than admitted through a row alone: a type
  // that enters the vocabulary with no enum member is admitted on measured
  // registration, publication and authorship (`component-type-vocabulary.ts`),
  // and this one has none of the three yet — objectui keeps its renderer
  // unregistered until this declaration exists, and plugin-approvals authors
  // the page after it. Its `ComponentPropsMap` row is an empty strict object.
  'record:approval_decision',
  // #22537: the record page's Approvals and Attachments panels, which objectui
  // registered inside this reserved namespace with no member and no row, so
  // `component-type-unknown` refused a node the platform's own default-page
  // synthesizer emits. Studio's page create seeds the Attachments tab onto
  // every record page of an `enable.files` object. Each has a
  // `ComponentPropsMap` row measured from its renderer's read points.
  'record:approvals', 'record:attachments',
  // `record:json` REMOVED (#24162, ADR-0049; the maintainer dropped face 4 of
  // the objectui#12438 ruling, the approval request page's raw JSON panel it
  // was declared for): refused by name through `RETIRED_PAGE_COMPONENT_TYPES`
  // above, not merely de-advertised.
  // Navigation
  'app:launcher', 'nav:menu', 'nav:breadcrumb',
  // Utility — `user:profile` REMOVED (#14159): shell chrome, refused by name
  // through `RETIRED_PAGE_COMPONENT_TYPES` above, not merely de-advertised.
  'global:search', 'global:notifications',
  // AI — `ai:chat_window` REMOVED (#21504, ADR-0049): no renderer by design
  // (the floating chat overlay is the entry point), refused by name through
  // `RETIRED_PAGE_COMPONENT_TYPES` above, not merely de-advertised.
  // `ai:suggestion` stays — it has a placeholder renderer, a different class.
  'ai:suggestion',
  // Content Elements (Airtable Interface parity)
  'element:text', 'element:number', 'element:image', 'element:divider',
  // Interactive Elements (Phase B — Element Library)
  // `element:filter` REMOVED (#9220, ADR-0049): retired at element grain — no
  // renderer ever shipped anywhere. Dropping the enum value was de-advertisement
  // only while the `type` union's open string arm still accepted the name; the
  // LOUD half of the retirement was `ElementFilterPropsSchema`'s retiredKey
  // tombstones, dispatched through the kept `ComponentPropsMap` row. The bare
  // node that survived both is refused by name through
  // `RETIRED_PAGE_COMPONENT_TYPES` above, with the tombstones' own tail.
  // `element:form` REMOVED (#9249, ADR-0049): the same shape one element over
  // — retired at element grain, same mechanism, same node-level refusal; the
  // tombstones' prescription names the live replacement, the object-bound
  // `object-form` block (#7751).
  'element:button', 'element:record_picker', 'element:text_input'
], {
  // Only a value that USED to be legal gets a retirement prescription; every
  // other string keeps zod's own enum message (the `record:chatter` `position`
  // precedent, #8762). Reaches an author only where the enum is parsed alone —
  // `PageComponentSchema.type` carries the door the open string arm needs.
  error: (issue) =>
    typeof issue.input === 'string' ? RETIRED_PAGE_COMPONENT_TYPES.get(issue.input) : undefined,
});

/**
 * Element Data Source Schema
 * Per-element data binding for multi-object pages.
 * Overrides page-level object context so each element can query a different object.
 */
export const ElementDataSourceSchema = lazySchema(() => strictObject({
  surface: 'this element data source',
  history: PAGE_HISTORY,
  aliases: {
    objectName: 'object', from: 'object', source: 'object', entity: 'object',
    viewName: 'view', listView: 'view',
    filters: 'filter', where: 'filter', criteria: 'filter',
    orderBy: 'sort', sortBy: 'sort',
    top: 'limit', pageSize: 'limit', maxRecords: 'limit', count: 'limit',
  },
}, {
  object: z.string().describe('Object to query'),
  view: z.string().optional().describe('Named view to apply'),
  /**
   * Additional filter — the `ViewFilterRule` ARRAY form,
   * `[{ field, operator, value }, ...]`, the one filter orthography every
   * `filter` door in `ComponentPropsMap` declares (`record:related_list`, its
   * Add-affordance picker, `element:number`, `element:record_picker`, and the
   * four `object-*` blocks). Until the ui#6206-B principle reached this key
   * (#15442, decision batch #55, verbatim 「同意」, option A: family-wide) the
   * binding alone said `FilterConditionSchema`, the MongoDB-style record — so
   * `element:record_picker` carried two orthographies at two keys resolved by
   * one `??` in the renderer, and the consumer's own pins authored an array
   * here that this declaration refused. Measured at the objectui pin
   * `53ded82b` before the declaration moved: the composition seam
   * (`core/src/data-scope/element-data-source.ts`) types the key `unknown`
   * and AND-combines it with the named view's own rule array through
   * `mergeFilterNodes`, whose `toFilterNode` lowers a rule array to AST
   * nodes — the same door every saved view's stored rules take. The record
   * form is refused at `filter`; the migration prescription is the
   * `element-data-source-and-object-block-filter-rule-array` semantic entry.
   */
  filter: z.array(ViewFilterElementSchema, {
    error: ruleArrayFilterError({
      surface: 'this element data source',
      migration: 'element-data-source-and-object-block-filter-rule-array',
    }),
  }).optional()
    .describe('Additional filter criteria — the ViewFilterRule array form `[{ field, operator, value }, ...]`, the one filter orthography every `filter` door in ComponentPropsMap shares; AND-combined with the filter of the named view. The MongoDB-style record form is refused — see migration `element-data-source-and-object-block-filter-rule-array`'),
  sort: z.array(SortItemSchema).optional().describe('Sort order'),
  limit: z.number().int().positive().optional().describe('Max records to display'),
}));

/**
 * The same-origin rule an element's `api` data source reads under lives in
 * `./same-origin-api-read.ts`, shared with an action's `preflight` read so the
 * two declarations hold ONE rule: the URL regex and the class-naming refusal,
 * the response-path regex, and the no-credentials guidance. That module's
 * header carries the admitted set and why the rule is a regex. The names below
 * are this file's own spellings of those constants; the accept set and every
 * message are byte-identical to the ones declared here before the move
 * (`same-origin-api-read.test.ts` pins both).
 */
const SAME_ORIGIN_API_PATH_RE = SHARED_SAME_ORIGIN_API_PATH_RE;

/**
 * The refusal an `api` data source's `read.url` raises — the rule, the
 * class the value fell in, and the fix. ⛔ The value itself is never echoed: a
 * URL an author pasted may carry a credential in its user-info or query.
 */
function elementApiReadUrlRefusal(input: unknown): string | undefined {
  return sameOriginApiPathRefusal(input, '`read.url` of an `api` data source');
}

/** The dotted path an `api` data source selects from the response — `data.environments`. */
const ELEMENT_API_RESPONSE_PATH_RE = API_RESPONSE_PATH_RE;

/** What an author who reached for a credential on an `api` data source is told. */
const ELEMENT_API_NO_CREDENTIALS = API_READ_NO_CREDENTIALS;

/**
 * What an `api` data source answers for a key it does not declare. One table for
 * both doors, {@link ElementApiDataSourceSchema} and
 * {@link NavItemApiDataSourceSchema}, so the same mistake reads the same at each.
 */
const API_DATA_SOURCE_AUTHORING = {
  surface: 'this `api` data source',
  history: 'A key an `api` data source does not declare would otherwise be dropped in silence, '
    + 'and the endpoint would be read without the setting.',
  aliases: { response: 'path', select: 'path', dataPath: 'path', responsePath: 'path', fetch: 'read', request: 'read' },
  guidance: {
    url: 'Set the URL inside the read block: `read: { url }`.',
    method: 'Set the method inside the read block: `read: { url, method }`.',
    write: 'An `api` data source only reads: it declares `read` and no `write`.',
    object: 'An `api` data source reads an API endpoint, not an object: to read the endpoint, drop '
      + '`object`. Where the `dataSource` also takes the object binding (a page element\'s does), bind '
      + 'the object with that instead: drop `provider` and `read` and keep `object`.',
    headers: ELEMENT_API_NO_CREDENTIALS,
    credentials: ELEMENT_API_NO_CREDENTIALS,
    auth: ELEMENT_API_NO_CREDENTIALS,
    authorization: ELEMENT_API_NO_CREDENTIALS,
    token: ELEMENT_API_NO_CREDENTIALS,
    apiKey: ELEMENT_API_NO_CREDENTIALS,
  },
};

/**
 * Element API Data Source Schema — the second shape of a page element's
 * `dataSource`, beside {@link ElementDataSourceSchema}'s object binding: the
 * element binds the answer of one same-origin API endpoint instead of the rows
 * of an object.
 *
 * ```ts
 * { provider: 'api', read: { url: '/api/v1/cloud/home' }, path: 'data.environments' }
 * ```
 *
 * ## The ruling, and what is deliberately NOT here
 *
 * The maintainer's ruling (objectstack#23016) declared this shape so a product
 * page composes from a control-plane summary in metadata instead of a
 * product-specific React widget: `{ provider: 'api', read: { url, method? },
 * path? }`, `url` a same-origin API path, "No credentials in metadata; the
 * console's authenticated fetch is reused", and a cross-origin `url` refused at
 * parse. So the read block declares `url` and `method` and nothing else —
 * `headers`, `params` and `body`, which the view-level `ViewDataSchema` `api`
 * request carries, are absent ON PURPOSE, and a credential-shaped key is
 * refused with {@link ELEMENT_API_NO_CREDENTIALS}. There is no `write` block:
 * a page element READS.
 *
 * `method` admits `GET` alone. Measured on the renderer: the adapter
 * the ruling names, `@object-ui/core`'s `ApiDataSource`, issues every read —
 * `find`, `findOne`, `aggregate` — with an explicit `method: 'GET'` that
 * overrides the request config's own, so any other value here would declare a
 * method the renderer never sends.
 *
 * ## Rendered by the console, on a page element
 *
 * The console reads this binding on every page element, whatever its type
 * (ui/packages/react/src/SchemaRenderer.tsx, which calls
 * `useElementApiDataSource` for each node it renders; the read itself is
 * ui/packages/react/src/element-data-source/useElementApiDataSource.ts).
 * It parses the binding with this schema before anything else, so a binding
 * refused here is refused there, with this schema's own message, and nothing
 * is read.
 * Otherwise it sends one `GET` to `read.url` through the console's signed-in
 * fetch and selects `path` from the JSON answer. The selected value is the
 * element's `data`: in its expression holes (`${data.used}`), in its
 * `visibleWhen`, and in every element nested inside it, to which it is
 * published through the predicate scope. While the read is in flight the
 * element draws a loading panel; a refused binding or a failed read (a non-2xx
 * answer, a body that is not JSON, a `path` that selects nothing) draws an
 * error panel naming which. The element's `visibleWhen` is decided only once
 * the value is in. The console's generic `stat`, `usage-bar` and `checklist`
 * blocks (ui/packages/app-shell/src/console/blocks/productBlocks.tsx)
 * are built to take it as their `dataSource`. Measured at the console pin
 * (`.objectui-sha` `0707b4ae37`), which carries the renderer
 * (objectui#12197). The liveness record is the `liveness/page.json` `_note`:
 * the ledger's walk stops at the undrilled `page/regions` container, so no
 * component-level key can carry a row.
 *
 * ## `face` — a quiet stand-in for a figure inside a line (#41762)
 *
 * The loading block and the red error panel suit a card; they are too loud for
 * a small figure inside a line of text, such as a count beside a name on a
 * landing page, where the block changes the row's height and the alert takes
 * the line. `face: 'quiet'` asks for an inline muted dash (—) in both states
 * instead. The failure is still told, quietly: the dash carries it as its hover
 * title and as screen-reader text, in the page's language, so a quiet face
 * never drops an error in silence. `panel` names the face an omitted key draws,
 * and there is no `default`, so a parsed binding that declares no face stays
 * byte-identical. The face is the binding's, not the element's, because it
 * says how this binding's own non-final states are drawn: every block that
 * takes the binding (the product blocks' `dataSource` reads this schema by
 * reference) takes the key with it, and the object binding, whose states the
 * view gate draws, gains nothing. The face is drawn before `visibleWhen` is
 * decided, like the panels, because that predicate may read `data`. A block
 * that draws one figure beside static copy, the console's `stat`, keeps that
 * copy and draws only its figure as the dash (its label and hint stay). A
 * label or hint that holds an expression hole is withheld while the binding is
 * pending, and on a refused binding or a failed read it stays withheld, because
 * the binding never answers.
 *
 * A navigation entry's `dataSource` (`app.zod.ts`) is the one other door that
 * takes this binding, and it does not take `face`: an entry is hidden until its
 * read answers, so there is no place for a face to be drawn. That door declares
 * {@link NavItemApiDataSourceSchema}, this shape without the key, and refuses it
 * at parse (#41811).
 *
 * ## Why `ElementDataSourceSchema` is unchanged
 *
 * The two shapes meet as a `z.union` at `PageComponentSchema.dataSource`,
 * not as a discriminated union, because zod's `discriminatedUnion` requires
 * EVERY option to declare the discriminator key: the object binding would have
 * had to grow a `provider: 'object'` key — a second spelling of the same
 * binding. The object shape's accept set and its published def are therefore
 * byte-identical; what moves is the envelope of a refused binding at the
 * component door, which now arrives as one `invalid_union` whose closest branch
 * the shared union-branch policy renders.
 */
export const ElementApiDataSourceSchema = lazySchema(() => strictObject(API_DATA_SOURCE_AUTHORING, {
  provider: z.literal('api').describe('Binds one same-origin API endpoint — the discriminator of an `api` data source'),
  read: strictObject({
    surface: 'the `read` request of this `api` data source',
    history: 'A key this read request does not declare would otherwise be dropped in silence, and the '
      + 'endpoint would be read without the setting.',
    aliases: { href: 'url', endpoint: 'url', path: 'url', verb: 'method' },
    guidance: {
      headers: ELEMENT_API_NO_CREDENTIALS,
      credentials: ELEMENT_API_NO_CREDENTIALS,
      auth: ELEMENT_API_NO_CREDENTIALS,
      authorization: ELEMENT_API_NO_CREDENTIALS,
      token: ELEMENT_API_NO_CREDENTIALS,
      apiKey: ELEMENT_API_NO_CREDENTIALS,
      params: 'Write query parameters into the path itself: `read: { url: \'/api/v1/x?limit=5\' }`.',
      body: 'The read of an `api` data source is a `GET` and sends no body.',
    },
  }, {
    url: z.string()
      .regex(SAME_ORIGIN_API_PATH_RE, { error: (issue) => elementApiReadUrlRefusal(issue.input) })
      .describe('Same-origin API path the binding reads — it opens with a single `/`, e.g. `/api/v1/cloud/home`. An absolute URL of any scheme, a protocol-relative `//host`, a backslash read as a slash, a space or control character, and a relative path are refused at parse. No credential is written here: the console reads the endpoint with its own signed-in fetch.'),
    method: z.literal('GET', {
      error: () => 'The read of an `api` data source is sent as `GET`: the console issues every read with '
        + '`GET`, whatever the request declares, so no other method is honoured. Omit `method` or write `\'GET\'`.',
    }).optional().describe('HTTP method of the read — `GET`, the only method the read of an `api` data source is sent with'),
  }).describe('The read request — the same-origin endpoint the binding reads'),
  path: z.string()
    .regex(ELEMENT_API_RESPONSE_PATH_RE, {
      error: () => '`path` of an `api` data source is a dotted path into the response, '
        + 'such as `data.environments`: segments of letters, digits, `_` or `-` joined by single dots — '
        + 'no brackets, no leading `$`, no slashes.',
    })
    .optional()
    .describe('Dotted path selecting the sub-tree of the response the binding takes, e.g. `data.environments` in a `{ success, data }` envelope; omitted, the binding takes the whole response'),
  face: z.enum(['panel', 'quiet'])
    .optional()
    .describe('What a page element draws in its own place before the binding answers. `panel`, the face when omitted: a loading block while the read is in flight, and an error panel when the binding is refused or the read fails. `quiet`: an inline muted dash (—) in both cases, with no block and no alert, for a small figure inside a line of text (a `stat` keeps its label and hint and draws only its value as the dash); the failure is not dropped, it is the dash\'s hover title and its screen-reader text, in the page\'s language. Either way the element\'s `visibleWhen` is decided once the read answers. A navigation entry\'s `dataSource` does not declare this key and refuses it: the entry is hidden until its read answers.'),
}).describe('API binding of a page element: `{ provider: \'api\', read: { url }, path?, face? }` reads one same-origin endpoint with the console\'s signed-in fetch and binds the selected value, which the element reads as `data` in its expression holes and its `visibleWhen`. The console renders it on every page element: the value is `data` on that element and on every element nested inside it, the element\'s `visibleWhen` is decided once the read answers, and while the read is in flight, or when the binding is refused or the read fails, the element draws a loading or error panel instead, or an inline dash with `face: \'quiet\'`. The console\'s generic `stat`, `usage-bar` and `checklist` blocks are built to take it.'));

/**
 * Page Component Schema
 * A configured instance of a UI component.
 *
 * Closed under ADR-0089 D3a. Its unknown-key error came from the bespoke
 * `strictVisibilityError` until #6619 folded that map into the shared
 * `strictObject` template's set-keyed `guidance` channel — same prescription,
 * now under `alias-integrity.test.ts` and with an edit-distance rename for the
 * page-component keys the hand-written map had no channel for (`classNam` →
 * `className`).
 *
 * ## A component gates VISIBILITY, not editability (#7887 — boundary, not gap)
 *
 * There is no `disabled`, `readonly` or `readonlyWhen` on a page component, and
 * that is a **deliberate boundary** ruled on 2026-08-12, not a slot nobody got
 * round to adding: **editability lives on fields.** A component decides whether
 * it renders at all (`visibleWhen`); whether an input inside it can be edited is
 * the field's own `readonly` / `readonlyWhen`, enforced by the field renderer
 * that owns the input. Nothing in the platform reads a component-level read-only
 * flag, so declaring one would ship the ADR-0049 declared-but-unenforced shape
 * this repo is retiring elsewhere.
 *
 * Writing one anyway stays a loud parse error — unchanged — and since #7887 that
 * error carries `EDITABILITY_BOUNDARY_KEYS`' prescription naming the field-level
 * keys, so the author is redirected instead of merely refused. A widget with its
 * own enabled/disabled notion expresses it inside {@link
 * PageComponentSchema.properties}, which is that widget's own contract
 * (`component.zod.ts`) and not this shape's.
 */
export const PageComponentSchema = lazySchema(() => strictObject({
  ...VISIBILITY_ONLY_STRICT_OPTIONS,
  // #8202 — the shape names ITSELF rather than inheriting the shared
  // `'this view/page schema'`. Since #7887 a `disabled` written here gets the
  // editability-boundary prescription while the same key on a form field gets
  // a rename pointer toward `readonly`; the two answers contradict each other
  // by design, so the message has to say which shape refused the key. Filed
  // per-shape because a table shared by three shapes cannot carry one shape's
  // name (#8199's placement rule).
  surface: 'this page component',
}, {
  /**
   * Definition.
   *
   * The union's string arm is DELIBERATE — an open namespace for custom and
   * registered components (kebab SDUI blocks, plugin console widgets,
   * `custom.*` shapes) — but it is not unclaimed: inside the namespaces the
   * enum itself populates, the vocabulary is closed at author time by the
   * `component-type-unknown` authoring rule, against the claim stated in
   * `component-type-vocabulary.ts`. The parse stays open so stored documents
   * keep loading; the refusal lands at the authoring doors, where the author
   * is still present to fix the string.
   *
   * ONE exception to the open arm, by NAME (#14159): a type the vocabulary
   * RETIRED — `RETIRED_PAGE_COMPONENT_TYPES` — is refused at the parse itself,
   * here, with its prescription at this node's path. The enum's own error map
   * cannot deliver it through this door (the string arm admits whatever the
   * enum refuses), which is the gap the `element:filter` / `element:form`
   * retirements recorded as "a node-level refusal is not expressible here" —
   * and which this check now closes for those two members as well.
   */
  type: z.union([
    PageComponentType,
    z.string()
  ]).superRefine((type, ctx) => {
    // #14159 — a type RETIRED BY NAME is refused at the node with the located
    // prescription. Nothing else about the arm changes: every string the map
    // does not name keeps parsing, stored documents keep loading, and the
    // `component-type-unknown` rule keeps its namespace claim. `code: 'custom'`
    // with the type in `params`, so a consumer can tell a retirement apart
    // from a shape error without parsing the message.
    const guidance = RETIRED_PAGE_COMPONENT_TYPES.get(type);
    if (guidance) {
      ctx.addIssue({ code: 'custom', message: guidance, params: { retiredComponentType: type } });
    }
  }).describe('Component Type — a standard vocabulary member, or a custom/registered component type in its own namespace (e.g. `object-grid`, `mcp:connect-agent`). The spec\'s own type namespaces are a closed vocabulary at author time: inside them, a type the vocabulary does not declare is refused by `os validate` / `os build` / `os lint` (rule `component-type-unknown`); a type the vocabulary RETIRED by name (`user:profile` — shell chrome, not author-placeable; `ai:chat_window` — no renderer by design, the floating chat overlay is the AI chat entry point; `element:filter` and `element:form` — retired whole, no renderer for either ever shipped; `record:json` — the raw-JSON panel it was declared for was dropped; `marketplace:installed-list` — the separate Installed Apps view it drew was retired, Setup → Packages filtered to Source = marketplace replaces it) is refused at the parse itself, with the retirement prescription.'),
  id: z.string().optional().describe('Unique instance ID'),
  
  /** Configuration */
  label: I18nLabelSchema.optional(),
  // Optional with an empty-object default. Many components carry no props
  // (record:activity, element:divider, …), and the platform's own default-page
  // synthesizer (buildDefaultPageSchema) emits nodes with props at the top
  // level rather than under `properties`. Requiring `properties` forced
  // `properties: {}` boilerplate and — worse — made every Studio attempt to
  // seed a record page from its object's synthesized default layout fail
  // validation ("regions.N.components.M.properties: expected record"), which
  // was the real reason record/home/app pages couldn't be created in Studio.
  properties: z.record(z.string(), z.unknown()).optional().default({}).describe('Component props passed to the widget. See component.zod.ts for schemas.'),
  
  // `events` REMOVED (#44412, ADR-0049 enforce-or-remove): an open map of event
  // names to action expressions (`{ onClick: "navigate_to(…)" }`) that no block
  // the platform ships reads, whose expression functions no evaluator defines.
  // A click belongs to the block that has one: a chart's `drillDown`, an
  // object's action named in `record:quick_actions`, a link in `element:text`,
  // an `element:button`'s inline `action`. The `events` input of a widget
  // registered under a type of its own goes in `properties`, which reaches the
  // widget. Stored rows and existing sources are stripped by the
  // `page-component-events-removed` conversion (ADR-0087 D2).
  events: retiredKey(
    '`page.components[].events` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — no block '
    + 'the platform ships reads it, so a handler written on one was saved and did nothing on the page. Delete the key and '
    + 'write what the click should do on a block that has one: on a chart, `drillDown`; on a record page, an '
    + 'action declared on the object and named in `actionNames` of a `record:quick_actions` block; to go to '
    + 'another page, a link in an `element:text` (`[Orders](/apps/sales/page/orders)`) or an `element:button` '
    + 'whose `action` is `{ type: \'url\', target: \'/apps/sales/page/orders\' }`. '
    + 'On a widget registered by your project or a package under a type of its own, if it reads `events` as its own '
    + 'input, move the value into `properties`: the widget receives it from there. '
    + 'Coming from 18.x, start from 18 instead of 19.0. Run `os migrate meta --from 19.0` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ),

  /** Appearance */
  style: z.record(z.string(), z.string()).optional().describe('Inline styles or utility classes'),
  className: z.string().optional().describe('CSS class names'),

  /**
   * SDUI scoped responsive styles (ADR-0065). Per-breakpoint CSS-property maps
   * compiled to id-scoped CSS at render. The preferred styling channel for
   * metadata-authored pages — build-independent and collision-free, unlike raw
   * `className`. Prefer design-token values (`var(--space-6)`, `var(--surface)`).
   */
  responsiveStyles: ResponsiveStylesSchema.optional()
    .describe('Per-breakpoint scoped style maps (ADR-0065)'),

  /**
   * Conditional-visibility predicate (CEL) — the component is rendered only when
   * TRUE (ADR-0089, canonical `*When` name).
   *
   * ## Contract-bound roots
   *
   * `record`, `current_user`, and page state as `page.<var>`.
   *
   * `current_user` carries ADR-0068's aliases **`user`** and **`ctx.user`** —
   * one object under three spellings. These are transcribed here as CONTRACT,
   * not observed from the renderer: ADR-0068 D1 rules that a predicate
   * "evaluates identically in a formula, an RLS policy, and a client `visible`
   * gate", and `EvalUser`'s own docblock (`identity/eval-user.zod.ts`) states
   * the same alias set for "every predicate surface (server formula, server
   * RLS, **client UI gates**)". A page-component `visibleWhen` is a client UI
   * gate, so naming only `current_user` here under-stated a ruling this
   * package already makes elsewhere.
   *
   * ## `record` is the page's row
   *
   * On a `record` page it is the record the page opens. On an app page it is
   * the row the page's `record` binding reads ({@link PageRecordBindingSchema}),
   * and a page with no binding has no row, so `record` is unbound there. A
   * block's own element `dataSource` does NOT bind `record` for its siblings,
   * nor for its own `visibleWhen`: the block reads that row for its body.
   *
   * A count or a plan is a FIELD on the page's row, never a root of its own:
   * a count is a `summary` (roll-up) field, so "a second environment exists"
   * is `record.environment_count > 1`; a tier is the field the bound object
   * carries, `record.plan != 'free'`. ⛔ Not `features.*`: that root is the
   * DEPLOYMENT's public auth-capability flags (`/api/v1/auth/config`,
   * `PUBLIC_AUTH_FEATURES`), the same for every organisation and every viewer,
   * so an organisation's plan is not one of them.
   *
   * ## Ambient roots — renderer behaviour, NOT contract-guaranteed
   *
   * The shipping renderer additionally mounts `features` and `os.user`
   * from app-shell's `ExpressionProvider`. **No ADR rules those on this
   * surface**: ADR-0068's Non-goals fence its ruling to the user object
   * ("only the user object is in scope here"), and ADR-0058 governs
   * dialects/backends/fail-policy, not the UI root set. They are recorded as
   * measured behaviour so an author is not misled into thinking they are
   * unavailable — they are NOT promises, and widening the contract to cover
   * them is an open question, deliberately not decided here.
   *
   * Measured on the renderer (read points recorded in `liveness/page.json`,
   * row `regions`): `buildExpressionScope` builds the ambient scope —
   * `current_user`, `user`, `ctx.user`, `os.user`, `features`, and nothing
   * else; `buildNodeEvaluationScope` composes this surface's evaluator from it,
   * adding `record` (the page's row: the record a record page opens, or the
   * row an app page's `record` binding reads, `null` when that read finds no
   * row or is refused as forbidden) and `page`. The one root added beside
   * those is the `api` data source's `data`, below.
   *
   * ## `data` — only where an `api` data source binds it
   *
   * The shipping renderer mounts NO `data` root on an element that no `api`
   * data source binds. objectui#9308 (ruling B, 2026-09-13) removed `data` as
   * a runtime expression root: `SchemaRenderer` stopped publishing its
   * injected data source under that name, and a data scope reaches a
   * predicate only through the predicate-scope channel
   * (`PredicateScopeProvider`), whose ambient feeder, `ExpressionProvider`,
   * publishes no `data`. So on such an element a `data.*` read faults, and a
   * faulting `visibleWhen` withholds the component: `data.total > 0` and
   * `data.total == 0` both hide it. The row the page is about is `record`.
   *
   * The one `data` this surface has is the API binding's (see
   * {@link ElementApiDataSourceSchema}): on an element whose `dataSource` is
   * `{ provider: 'api', … }`, `data` is the value the binding selects, in
   * that element's own `visibleWhen` and in every element nested inside it
   * (ui/packages/react/src/SchemaRenderer.tsx, which calls
   * `useElementApiDataSource` for the node and publishes the value to its
   * subtree through `PredicateScopeProvider`). So `data.used < data.limit`
   * gates there. That `visibleWhen` is decided once the read has answered:
   * while it is in flight, or when the binding is refused or the read fails,
   * the element draws the binding's loading or error panel instead.
   *
   * ## ⚠️ A `page:tabs` item is a different evaluator
   *
   * On a `page:tabs` **item-level** `visibleWhen`, a separate evaluator
   * (recorded in the same evidence list) binds `data` to
   * the record **ROW** and spreads the row's bare fields as well — a binding
   * this surface does not have. See that key's own describe in
   * `component.zod.ts` rather than assuming either environment carries over.
   */
  visibleWhen: EvaluatedExpressionInputSchema.optional().describe("Visibility predicate (CEL) — component rendered only when TRUE. Contract-bound roots: `record`, `current_user` (ADR-0068 aliases `user` / `ctx.user` — one object, three spellings), and page state as `page.<var>`. The shipping renderer additionally mounts `features` and `os.user` — renderer behaviour, NOT contract-guaranteed (ADR-0068 rules the user object only). It mounts NO `data` root on an element that no `api` data source binds: there a `data.*` read faults and a faulting predicate withholds the component, so `data.total > 0` and `data.total == 0` both hide it; the page's row is `record` — the record a record page opens, or the row an app page's `record` binding reads (none without one; a block's own `dataSource` binds no `record` for its siblings). A count or a plan is a field on that row (a `summary` roll-up: `record.environment_count > 1`; `record.plan != 'free'`), never `features.*`, which are the deployment's public auth flags, the same for every organisation. `data` is mounted only on an element whose `dataSource` is an `api` data source (`provider: 'api'`): there, and on every element nested inside it, `data` is the value the binding selects, and the element's `visibleWhen` is decided once the read answers. To gate a component on a system capability, write `current_user.hasCapability('<name>')` with the name the gated action's `requiredPermissions` declares — it answers from the viewer's `systemPermissions`, the list the action gate reads, never a proxy such as `current_user.can('<object>', 'edit')`; a host that binds no capability list makes it fault, and a faulting predicate withholds the component. ADR-0066 D4: `visibleWhen` hides, `requiredPermissions` refuses. ⚠️ A `page:tabs` item `visibleWhen` is a different evaluator: it binds `data` to the record ROW. e.g. \"page.selectedProjectId != ''\""),
  // `visibility` REMOVED at 18 (#23543 F4, ADR-0089 D2): through 17 it was the
  // page component's deprecated spelling of `visibleWhen`, folded onto it at
  // parse by a `.transform` that went with the key. The tombstone carries the
  // prescription; stored pages keep loading because every stored-row
  // rehydration seam replays the retired `page-component-visibility-to-visibleWhen`
  // conversion. No `os migrate meta` sentence: that rename belongs to protocol
  // 15, below `MIGRATION_SUPPORT_FLOOR`, so the tool lists no edit for it.
  visibility: retiredKey(
    '`page.components[].visibility` was removed in @objectstack/spec 18 (ADR-0089 D2) — it was the page '
    + 'component\'s deprecated spelling of the conditional-visibility predicate, which the parse folded into '
    + '`visibleWhen` until this release. Use `visibleWhen`. Rename the key; the value (a CEL predicate) is '
    + 'unchanged. Where a component writes both, `visibleWhen` is the one that was in effect: delete `visibility`.',
  ),

  /**
   * Per-element data binding — one of two shapes:
   *
   * - the OBJECT binding ({@link ElementDataSourceSchema}) `{ object, view?,
   *   filter?, sort?, limit? }`, which overrides the page-level object context
   *   so one page can query several objects;
   * - the API binding ({@link ElementApiDataSourceSchema}) `{ provider: 'api',
   *   read: { url }, path? }`, which reads one same-origin endpoint with the
   *   console's signed-in fetch and binds the value as the element's `data`
   *   (rendered by the console — see its docblock).
   *
   * A plain `z.union`, object arm first: the API arm is told apart by its
   * required `provider: 'api'`, and the object arm keeps its def byte-identical
   * (no `provider` key of its own — see {@link ElementApiDataSourceSchema}).
   */
  dataSource: z.union([ElementDataSourceSchema, ElementApiDataSourceSchema]).optional().describe('Per-element data binding: an object binding `{ object, view?, filter?, sort?, limit? }` that overrides the page object, or an API binding `{ provider: \'api\', read: { url }, path?, face? }` that reads one same-origin endpoint'),

  // `responsive` REMOVED (#11027, ADR-0049 D2): authorable and inert, exactly
  // like `view.responsive` (#3896) and `dashboard.widgets[].responsive`
  // (#4876) before it — and it was the key the #4876 tombstone redirected
  // authors TO. Measured across objectstack + objectui (tsc-probe methodology
  // with positive and negative controls): objectui's two implementations of
  // the contract (`useResponsiveConfig`, `ResponsiveProtocol`) had zero
  // callers, nothing read `.responsive` off a page component, and objectui's
  // own node interface never declared the key — so the "live destination" the
  // family's tombstones prescribed applied no breakpoint behaviour at all.
  // It escaped classification through the same instrument gap as the widget
  // key (#4956's page-side instance): `page/regions` is an undrilled
  // container, so no component-level key has ever been asked. The live
  // per-breakpoint channel on this same component is `responsiveStyles`
  // (ADR-0065, sixteen lines up), which objectui really does compile.
  // `ResponsiveConfigSchema` and its breakpoint maps had no other authorable
  // carrier and are removed with the key (`responsive.zod.ts`, the
  // PerformanceConfigSchema precedent).
  responsive: retiredKey(
    '`page.components[].responsive` was removed in @objectstack/spec 17 (ADR-0049 D2) — ' +
    'no renderer ever read it, so per-breakpoint layout overrides (columns/order/visibility) ' +
    'parsed, validated, and then did nothing. Delete the key. For breakpoint behaviour that IS ' +
    'applied, use the sibling `responsiveStyles` (ADR-0065) — per-breakpoint CSS maps compiled ' +
    "to id-scoped CSS at render, e.g. `responsiveStyles: { xsmall: { display: 'none' } }` to " +
    'hide a component on the narrowest screens. ' +
    'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ),

  /** ARIA accessibility attributes */
  aria: AriaPropsSchema.optional().describe('ARIA accessibility attributes'),
}));

/**
 * The API binding of a navigation entry (`dataSource` on the shared nav base,
 * `app.zod.ts`): {@link ElementApiDataSourceSchema} without `face` (#41811).
 *
 * `face` says what a page element draws in its own place before the binding
 * answers. A navigation entry draws nothing for its binding: it is hidden until
 * the read answers, and its `visible` and `recordId` then read the value. Accepting the key
 * there would be a declaration nothing enforces (ADR-0049), so this door refuses
 * it, with the reason.
 *
 * The rest is DERIVED, never restated: every other key is the page element's own
 * schema node, so both doors take and refuse the same `provider`, `read` and
 * `path`, and a key added to the element's binding flows in here. A key only a
 * page element can honour is dropped here as `face` is. The error map is rebuilt
 * over the narrowed shape, because the one `.omit()` inherits would still offer
 * `face` as a suggestion (`ObjectUserFiltersSchema` in `view.zod.ts` does the same).
 */
export const NavItemApiDataSourceSchema = lazySchema(() => strictObject({
  ...API_DATA_SOURCE_AUTHORING,
  guidance: {
    ...API_DATA_SOURCE_AUTHORING.guidance,
    face: '`face` says what a page element draws while its binding loads or after it fails. A navigation '
      + 'entry draws nothing for its binding: it stays hidden until the read answers. Delete `face`.',
  },
}, ElementApiDataSourceSchema.omit({ face: true }).shape)
  .describe('API binding of a navigation entry: `{ provider: \'api\', read: { url }, path? }` reads one same-origin endpoint with the console\'s signed-in fetch and binds the selected value, which the entry\'s `visible` reads as `data` and an `object` entry\'s `recordId` reads as `{data}`. The page element\'s API binding without `face`: the entry is hidden while the read is pending, after it fails, or when `path` selects nothing, so it draws no face.'));

/**
 * The ONE row an app page is about — {@link PageSchema}'s `record` key.
 *
 * A record page's row is the record it opens. An app page opens no record,
 * so `record` — a contract-bound root of every page-component `visibleWhen` —
 * had nothing to bind there, and a predicate that follows a bound count or the
 * organisation's plan could not be written. This binding gives the page its
 * row, and the page's components read it as `record`: the root ADR-0089 D1
 * already names for runtime surfaces. No root is added, and nothing only one
 * host could fill is named — the row is read through the data API every host
 * serves.
 *
 * Semantics are the one-record binding the record blocks take from an element
 * `dataSource`: read the bound set under the caller's identity, take its FIRST
 * row by `sort`, re-read when the bound object is written. There is no
 * `limit` — the page binds one row by definition.
 *
 * What a predicate wants from the row is a FIELD on it: a count is a
 * `summary` (roll-up) field, a plan or tier is the field the object carries —
 * `record.environment_count > 1`, `record.plan != 'free'`.
 *
 * The console reads the binding once per page open: the first row under
 * `sort`, under the caller's identity. Every component's `visibleWhen` on the
 * page sees that row as `record`, and a record block that binds its own row
 * still provides that row to its own subtree. A page drawn through
 * `interfaceConfig.source` reads no binding. A predicate sees three states:
 * pending, where the page body is not drawn until the read settles; no row,
 * or a read the server refuses as forbidden (403), where `record` is null, so
 * absent and not-yours read the same; and any other failure, where the page
 * body is not drawn.
 */
export const PageRecordBindingSchema = lazySchema(() => strictObject({
  surface: 'this page record binding',
  history: PAGE_HISTORY,
  aliases: {
    objectName: 'object', from: 'object', source: 'object', entity: 'object',
    viewName: 'view', listView: 'view',
    filters: 'filter', where: 'filter', criteria: 'filter',
    orderBy: 'sort', sortBy: 'sort',
  },
  guidance: {
    limit: 'a page binds ONE row, the first of the bound set by `sort`, so there is no `limit` — drop it, and give a `sort` or a `filter` that matches one row to say which row you mean',
    id: 'a page record binding is a query, not an id — match the row with a `filter` rule on `id`',
    recordId: 'a page record binding is a query, not an id — match the row with a `filter` rule on `id`',
  },
}, {
  object: z.string().describe('Object the page row is read from'),
  view: z.string().optional().describe('Named view to apply'),
  filter: z.array(ViewFilterElementSchema).optional()
    .describe('Filter criteria — the ViewFilterRule array form `[{ field, operator, value }, ...]`, AND-combined with the filter of the named view'),
  sort: z.array(SortItemSchema).optional().describe('Sort order — the page row is the FIRST row of the bound set under it'),
}));

/**
 * Page Variable Schema
 * Local, in-memory page state. Runtime-live (ADR-0049): the renderer mounts the
 * declared variables, exposes them to expressions as `page.<name>`, and lets an
 * interactive element write one via `source`. A write re-evaluates dependent
 * `visibleWhen` / binding predicates immediately — the master/detail and
 * filtered-dashboard pattern with no custom code.
 *
 * Binding direction: a variable names the **writer** component, not the other
 * way round. `{ name: 'selectedProjectId', source: 'project_picker' }` means the
 * component whose `id` is `project_picker` (e.g. an `element:record_picker`)
 * writes the user's selection into `selectedProjectId`; predicates then read it
 * as `page.selectedProjectId`.
 */
export const PageVariableSchema = lazySchema(() => strictObject({
  surface: 'this page variable',
  history: PAGE_HISTORY,
  aliases: { default: 'defaultValue', initial: 'defaultValue', initialValue: 'defaultValue', value: 'defaultValue', boundTo: 'source', writer: 'source', from: 'source', component: 'source' },
  guidance: {
    // The binding direction is the one thing authors reverse here, and the
    // JSDoc above spells it out — so say it at the point of the mistake too.
    target: 'the binding names the WRITER, not a target — `source` is the id of the component that writes this variable; readers reference it as `page.<name>`',
    bindTo: 'the binding names the WRITER, not a target — `source` is the id of the component that writes this variable; readers reference it as `page.<name>`',
  },
}, {
  name: z.string().describe('Variable name. Exposed to expressions as `page.<name>`.').meta({ title: 'Name' }),
  type: z.enum(['string', 'number', 'boolean', 'object', 'array', 'record_id']).default('string').meta({ title: 'Type' }),
  defaultValue: z.unknown().optional()
    .describe('Initial value. Defaults to a type-appropriate empty value when omitted.')
    .meta({ title: 'Default Value' }),
  /** Source element binding — the component id that writes this variable. */
  source: z.string().optional()
    .describe('Component id that writes this variable (e.g. an element:record_picker whose `id` matches).')
    .meta({ title: 'Written By' }),
}));

// BlankPageLayoutItemSchema / BlankPageLayoutSchema removed — the `blank` page
// type has no renderer and was dropped from PageTypeSchema (framework#2265,
// enforce-or-remove); objectui dropped all references in objectui#1949.

/**
 * Page Type Schema
 * Unified page type enum covering both platform pages (Salesforce FlexiPage style)
 * and Airtable-inspired interface page types.
 *
 * **Page type is the page KIND, NOT a visualization.** How an interface (`list`)
 * page displays its records — grid / kanban / calendar / gallery / timeline — is a
 * *visualization*, configured via `interfaceConfig.appearance.allowedVisualizations`
 * and switched at runtime. Those are deliberately NOT page types: a kanban is a `list`
 * page shown as a board, not a distinct page kind. (Historically grid/kanban/calendar/
 * gallery/timeline appeared here; the runtime never branched on them — it always read
 * the visualization from `interfaceConfig` — so they were removed to stop misleading authors.)
 *
 * **Disambiguation of similar types:**
 * - `record` vs `record_detail`: `record` is a component-based layout page (FlexiPage style with regions),
 *   `record_detail` is a field-display page showing all fields of a single record (Airtable style).
 *   Use `record` for custom record pages with regions/components, `record_detail` for auto-generated detail views.
 * - `home`, `app` and `utility` render alike, as COLUMN pages (ADR-0167 D1,
 *   D2): the page's title, its description and its regions, laid out by its
 *   `template`, sit in one centred content column, 720px wide, or 960px when
 *   the page holds a table anywhere in its tree. On a REGION page the width is
 *   derived from the page's blocks, never from the type (an `app` page is no
 *   wider than the other two) and never from a key; a `main` region
 *   declaring `width: 'full'` keeps the full width. A source page
 *   (`kind: 'html'` / `'react'`) composes its own layout and keeps the width
 *   cap its type had, so there the three types still differ in width (the
 *   column's padding and title apply to it all the same). The renderer draws the
 *   page's `label` as its one `h1`, first in the column, unless a titled
 *   `page:header` in a region takes that place (ADR-0167 D3).
 * - `home` is a region page. It is NOT a landing declaration: an app opens
 *   on its first navigation item (by `order`; `HOME_PAGE_ID_RETIRED`,
 *   `app.zod.ts`), and the root landing follows the APP's `isDefault`. To land
 *   on a `home` page, put its navigation entry first. `isDefault` on it is
 *   refused ({@link checkPageDefaultPlacement}).
 * - `utility` is an ordinary inline page in the main column. The console has
 *   no floating or docked shell slot for it — no utility bar, no panel beside
 *   the page a user is on — and none is declared. The print door
 *   ({@link PRINT_PAGE_TYPES} leaves it out) still branches on it.
 * - `record` binds one record of its `object`; `list` draws a record list
 *   through `interfaceConfig`.
 *
 * **Liveness (ADR-0049 enforce-or-remove):** only types with a dedicated
 * renderer are authorizable. `record`, `home`, `app`, `utility`, and `list` are
 * live. Types once declared for "roadmap parity" but never given a renderer
 * (`dashboard`, `form`, `record_detail`, `record_review`, `overview`, `blank`)
 * have been REMOVED from this enum — a schema-valid-but-unrendered page type is
 * a false affordance: it passes validation, then breaks at runtime ("Unknown
 * component type"), which is especially dangerous when templates are AI-authored.
 * They are tracked in {@link PAGE_TYPE_ROADMAP} and re-enter the enum only when a
 * renderer ships. The `page-type-liveness` gate test asserts the enum never
 * re-grows a roadmap type.
 */
export const PageTypeSchema = lazySchema(() => z.enum([
  // Platform page types (Salesforce FlexiPage style) — region/component composition
  'record',         // Component-based record layout page with regions
  'home',           // Column region page — NOT the landing: an app opens on its first navigation item
  'app',            // Column region page
  'utility',        // Column region page — no floating or docked shell slot exists
  // Interface page type (Airtable parity). NOTE: grid/kanban/calendar/gallery/
  // timeline are NOT page types — they are visualizations of a `list` page
  // (interfaceConfig.appearance.allowedVisualizations).
  'list',           // Record list/grid surface with switchable visualizations + quick actions
]).describe('Page type — the page KIND. Only types with a dedicated renderer are authorizable; visualizations of a list page live in interfaceConfig, not here.'));

/**
 * Page types declared in the past for "roadmap parity" but removed from
 * {@link PageTypeSchema} because they never shipped a renderer (authoring one
 * produced a broken page at runtime). Kept here so the intent isn't lost: when a
 * renderer lands, move the type back into the enum (and, for high-risk surfaces,
 * add a liveness proof). ADR-0049 enforce-or-remove / spec liveness gate.
 */
export const PAGE_TYPE_ROADMAP = [
  'dashboard',      // KPI summary with charts/metrics
  'form',           // Data entry form
  'record_detail',  // Auto-generated single record field display
  'record_review',  // Sequential record review/approval (config: RecordReviewConfigSchema)
  'overview',       // Interface-level navigation/landing hub
  'blank',          // Free-form canvas (config: BlankPageLayoutSchema)
] as const;

// RecordReviewConfigSchema removed — the `record_review` page type has no
// renderer and was dropped from PageTypeSchema (framework#2265, enforce-or-remove);
// objectui dropped all references in objectui#1949.

// [#26677] `interfaceConfig.recordAction` retired member — the prescription it
// answers with at parse (`enumWithRetiredValues`, `../shared/retired-key.ts`).
// Same ruling as `navigation.mode` (`ui/view.zod.ts`, maintainer ruling
// 2026-10-27, record-page-v2 epic ruling 1): a record opens in the drawer by
// default, which expands to the full page, or as the full page where the
// author says `page`; `modal` is retired. The
// `navigation-mode-overlay-values-removed` conversion (ADR-0087 D2) strips it
// from existing sources and stored rows.
const RECORD_ACTION_RETIRED = {
  modal:
    "`interfaceConfig.recordAction: 'modal'` was removed in @objectstack/spec 18.3.0 (ADR-0087 D2) — a "
    + 'record opens one way per object: in the drawer, which expands to the full page, or as the full '
    + 'page where the page declares `page`, so a centred dialog was a third surface for the same record. '
    + 'Delete the value — `drawer` is the default; write `page` only where the record should open as a '
    + 'full page, and `none` where rows are not clickable. '
    + 'Coming from 17.x, start from 17 instead of 18.2. Run `os migrate meta --from 18.2` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
} as const;

/**
 * Interface Page Configuration Schema (Airtable Interface parity)
 * Page-level declarative configuration for Airtable-style interface pages.
 * Covers title/data binding, levels, filter by, appearance, user actions,
 * tabs, record count, add record, and advanced options (printing).
 *
 * @see Airtable Interface → right panel (Page / Data / Appearance / User filters / User actions / Advanced)
 */
export const InterfacePageConfigSchema = lazySchema(() => strictObject({
  surface: 'this interface page configuration',
  history: PAGE_HISTORY,
  aliases: {
    object: 'source', objectName: 'source', sourceObject: 'source',
    fields: 'columns', columnList: 'columns',
    orderBy: 'sort', sortBy: 'sort',
    filter: 'filterBy', filters: 'filterBy', where: 'filterBy', baseFilter: 'filterBy',
    view: 'sourceView',
    actions: 'userActions', toolbar: 'buttons', toolbarButtons: 'buttons',
    quickFilters: 'userFilters', filterBar: 'userFilters',
    onRecordClick: 'recordAction', rowAction: 'recordAction', openIn: 'recordAction',
    createRecord: 'addRecord', newRecord: 'addRecord',
    showCount: 'showRecordCount', recordCount: 'showRecordCount',
    printable: 'allowPrinting', printing: 'allowPrinting',
  },
  guidance: {
    // The doc block on PageTypeSchema makes this point at length: the display
    // mode is a VISUALIZATION, not a page type, and it is configured here.
    visualization: "the display mode is chosen at runtime from `appearance.allowedVisualizations` (grid | kanban | calendar | gallery | timeline) — it is not a page-level key, and it is not a page `type`",
    visualizations: "use `appearance.allowedVisualizations` — the whitelist lives under `appearance`",
    kanban: "kanban is a VISUALIZATION of a `list` page, not a setting — allow it via `appearance.allowedVisualizations`",
    groupBy: 'grouping belongs to the visualization — configure it under `appearance`',
  },
}, {
  /** Data binding (ADR-0047: pages REFERENCE views, never restate them) */
  source: z.string().optional().describe('Source object name for the page'),

  // ADR-0047 (revised): the page carries its OWN view metadata — columns, sort
  // and base filter are defined directly here (Airtable parity: there is no
  // "inherit from a named view" concept). The page IS the view definition.
  // The same exclusive union as the list view's `columns`, with the same refusal for a mix.
  columns: z.union([z.array(z.string()), z.array(ListColumnSchema)], { error: listViewColumnsUnionError }).optional()
    .describe('Columns shown by the page. Blank = all object fields. Defined directly on the page (no view inheritance).'),
  sort: z.array(SortItemSchema).optional()
    .describe('Default sort order for the page, defined directly on the page.'),
  filterBy: z.array(ViewFilterElementSchema).optional().describe('Always-on page filter (base filter).'),
  levels: z.number().int().min(1).optional().describe('Number of hierarchy levels to display'),

  /** @deprecated Back-compat only. Pre-revision pages inherited columns/filter/sort
   * from a named object view; new pages define `columns`/`sort`/`filterBy` directly.
   * Still honored at runtime as a fallback when the page has no own `columns`. */
  sourceView: z.string().optional()
    .describe('@deprecated Legacy named-view inheritance. Define columns/sort/filterBy on the page instead.'),

  /** Appearance — `appearance.allowedVisualizations` is the runtime visualization whitelist */
  appearance: AppearanceConfigSchema.optional().describe('Appearance and visualization configuration'),

  /** User filters (ADR-0047) */
  userFilters: UserFiltersSchema.optional()
    .describe('End-user quick-filter bar for this page (overrides the source view\'s userFilters)'),

  /** User actions */
  userActions: UserActionsConfigSchema.optional().describe('User action toggles'),

  /** Add record */
  addRecord: AddRecordConfigSchema.optional().describe('Add record entry point configuration'),

  /** Toolbar buttons — references to the source object's actions (ActionSchema).
   * Buttons ARE object actions (not free text): correct-by-construction. */
  buttons: z.array(z.string()).optional().describe("Toolbar buttons — names of the source object's actions to surface in the page toolbar"),

  /** How clicking a record opens its detail: 'drawer' (right-side panel that
   * expands to the full page, default), 'page' (full-page navigate to the
   * record route), or 'none' (rows not clickable). `modal` was retired
   * (#26677) and is refused at parse with {@link RECORD_ACTION_RETIRED}'s
   * prescription. */
  recordAction: enumWithRetiredValues(['drawer', 'page', 'none'], RECORD_ACTION_RETIRED).optional()
    .describe("How clicking a record opens its detail (drawer | page | none). Default: drawer"),

  /** Record count */
  showRecordCount: z.boolean().optional().meta({ default: true }).describe('Show record count at page bottom'),

  /**
   * [#23005] What the list page draws in place of rows when it has none to
   * show — the list view's own {@link EmptyStateSchema}, BY REFERENCE (triage's
   * direction: ⛔ no second empty-state shape), so the page's empty state
   * carries the same `title`, `message`, `icon` and one `link` a list view's
   * does, judged by the same rules. A list page defines its own data surface
   * (ADR-0047 revised), and until this key it had nowhere to say what belongs
   * in an empty list: the "packages you publish appear here" line of an empty
   * My Packages page, for one.
   *
   * It was declared ahead of its renderer, with the planned marker on its
   * describe. The renderer half, objectstack-ai/objectui#12270 (objectui
   * `b434f5f47`), is inside the console's objectui pin, so the marker is
   * dropped. Measured there (read point recorded in `liveness/page.json`, row
   * `interfaceConfig`): `InterfaceListPage` hands `ListView` `emptyState:
   * cfg.emptyState ?? view.emptyState`, so the page's own empty state wins
   * over its source view's, whole, and the
   * source view's stays the fallback. Where `ListView` draws an empty state at
   * all (the `grid` and `gallery` visualizations), that is the one it draws,
   * `link` included.
   */
  emptyState: EmptyStateSchema.optional()
    .describe('What the page draws in place of rows when its list has none to show: `{ title, message, icon, link }`, the list view\'s own empty-state shape. The console\'s list page prefers it, whole, over its source view\'s empty state; with none declared, the page draws the source view\'s, if any.'),

  /** Advanced */
  allowPrinting: z.boolean().optional().describe('Allow users to print the page'),
}).describe('Interface-level page configuration (Airtable parity)'));

/**
 * The `kind` ⇄ `source` completeness check attached to {@link PageSchema}
 * (ADR-0080/0081 + ADR-0078): an `html` / `react` page with no
 * `source` is silently inert — it validates and then renders nothing — so it
 * is refused at author time, at `source`, naming the kind. A `kind` that is
 * absent is the spec default (`full`), which carries no source: nothing to
 * check.
 *
 * Exported (#16489, the spec half of objectui#7715) so a downstream mirror
 * that derives its schema from `PageSchema.shape` — which carries the FIELDS
 * by reference and drops every object-level check — can re-attach exactly
 * this rule with `.superRefine(checkPageSourceCompleteness)` instead of
 * re-implementing it. One function per refinement, no bundle. `PageSchema`
 * attaches this same binding, so the export IS the check the schema runs —
 * pinned in `object-refinement-check-exports.test.ts`.
 */
export function checkPageSourceCompleteness(
  page: { kind?: string; source?: unknown },
  ctx: z.RefinementCtx,
): void {
  const sourceKinds = ['html', 'react'];
  if (page.kind === undefined || !sourceKinds.includes(page.kind)) return;
  if (!(typeof page.source === 'string' && page.source.trim().length > 0)) {
    ctx.addIssue({
      code: 'custom',
      path: ['source'],
      message: `A ${page.kind} page requires a non-empty \`source\` (the source is the source-of-truth).`,
    });
  }
}

/**
 * The `PageSchema.kind` members retired from the vocabulary, each with the
 * prescription an author meets in place of zod's anonymous enum error
 * (`enumWithRetiredValues`, `shared/retired-key.ts`).
 *
 * `jsx` was the first name of the constrained-JSX tier (ADR-0080); ADR-0081
 * renamed it `html`, and the `page-kind-jsx-to-html` conversion (ADR-0087 D2,
 * protocol 11) rewrote it at load until 18, when a maintainer ruling retired
 * the value (#23543, F5-jsx A). Stored pages keep loading: every stored-row
 * rehydration seam replays the retired conversion, so a `sys_metadata` row
 * written as `jsx` reaches this schema as `html`. The prescription carries no
 * `os migrate meta` sentence on purpose: the rename belongs to protocol 11,
 * below `MIGRATION_SUPPORT_FLOOR`, so the tool lists no edit for it.
 */
const PAGE_KIND_RETIRED_GUIDANCE = {
  jsx:
    "Page `kind: 'jsx'` was removed in @objectstack/spec 18 (ADR-0087 D2) — it was the first name of the "
    + "constrained-JSX tier, which ADR-0081 renamed `html`, and the loader rewrote it to `html` until this "
    + "release. Use `kind: 'html'`. Change the value; the page's `source` is compiled and rendered exactly as "
    + 'before, and `requires` stays legal on it.',
} as const;

/**
 * The page kinds whose `source` the metadata save door compiles at save —
 * `html` alone since its first name, `jsx`, was retired at 18 (ADR-0081
 * renamed it; `PAGE_KIND_RETIRED_GUIDANCE`) — and therefore the only
 * kinds that carry `requires`: on these the platform derives the list from the
 * compiled source and stores it (ADR-0080 §5). A `react` source is executed at
 * render, never compiled at save (ADR-0081), and `full` / `slotted` pages have
 * no source to derive from, so nothing derives the key there.
 *
 * The save door's own compile gate holds the same kind
 * (`COMPILED_PAGE_KINDS` in `metadata-protocol`'s `runtime-authoring-gate.ts`).
 */
export const COMPILED_PAGE_KINDS = ['html'] as const;

/**
 * The `kind` ⇄ `requires` check attached to {@link PageSchema}: `requires` is
 * accepted only on a page whose `kind` is one of {@link COMPILED_PAGE_KINDS}
 * (ruling record 5964312254 on #21459, letter A). On a `react`, `full` or
 * `slotted` page nothing derives it — the save door never compiles their
 * source, and the Studio page editor drops the key on every save — so a
 * written list there was a declaration the platform never honoured. It is
 * refused at `requires`, naming the key, the page's kind and the compiled
 * kinds.
 *
 * The KEY is refused, not its contents: an empty list on a non-compiled page
 * is refused like a full one, since there is nothing for it to agree with.
 *
 * A `kind` that is absent is the spec default, `full`, which does not carry
 * the key. `PageSchema` has already applied that default when this runs; a
 * `.shape` mirror without the default reaches here with `kind` absent, and the
 * same answer holds.
 *
 * Exported for the reason {@link checkPageSourceCompleteness} is: a downstream
 * mirror that derives its schema from `PageSchema.shape` drops every
 * object-level check, and re-attaches this one with
 * `.superRefine(checkPageRequiresKind)`. `PageSchema` attaches this same
 * binding — pinned in `object-refinement-check-exports.test.ts`.
 */
export function checkPageRequiresKind(
  page: { kind?: string; requires?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (page.requires === undefined) return;
  const kind = page.kind ?? 'full';
  if ((COMPILED_PAGE_KINDS as readonly string[]).includes(kind)) return;
  ctx.addIssue({
    code: 'custom',
    path: ['requires'],
    message:
      `\`requires\` is refused on a \`kind: '${kind}'\` page`
      + (kind === 'full' ? ' (`full` is also the kind of a page that omits `kind`)' : '')
      + ': it exists only on the kind whose source the platform compiles at save, `html`, where '
      + 'it is derived from the source and stored. On a '
      + `\`${kind}\` page nothing derives it and nothing enforces it. Delete the key. `
      + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  });
}

/**
 * Page Schema
 * Defines a composition of components for a specific context.
 * Supports both platform pages (Salesforce FlexiPage style: record, home, app, utility)
 * and interface pages (Airtable Interface style: dashboard, grid, kanban, record_review, etc.).
 * 
 * **NAMING CONVENTION:**
 * Page names are used in routing and must be lowercase snake_case.
 * Prefix with 'page_' is recommended for clarity.
 * 
 * @example Good page names
 * - 'page_dashboard'
 * - 'page_settings'
 * - 'home_page'
 * - 'record_detail'
 * 
 * @example Bad page names (will be rejected)
 * - 'PageDashboard' (PascalCase)
 * - 'Settings Page' (spaces)
 */
/**
 * The `page.assignedProfiles` tombstone prescription (ADR-0090 D2, ADR-0049).
 *
 * Carried by a `retiredKey()` tombstone on the shape, not by a `guidance` entry:
 * `PageSchema` is reachable from the `page` metadata-type root, so an author can
 * still write the key and there is someone to teach. Body prose states the key's
 * fate; the closing sentence states a property of `os migrate meta` and nothing
 * about the key (the house sentence, pinned in
 * `shared/retired-key-migrate-sentence.test.ts`).
 */
const PAGE_ASSIGNED_PROFILES_RETIRED =
  '`page.assignedProfiles` was removed in @objectstack/spec 17.5.0 (ADR-0090 D2, ADR-0049 '
  + 'enforce-or-remove) — it was named for the Profile concept ADR-0090 D2 deleted, and it '
  + 'gated nothing: no renderer, route or metadata read door ever read the key, so a page that '
  + '"assigned profiles" stayed open to every caller who could reach it. Delete the key. Page '
  + "audience is the permission set's: gate the DATA the page shows with the object's permission "
  + "sets, and bind those sets to people through positions (named in a position's `permissionSets`) — "
  + 'those are the checks the runtime actually runs. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * The wrong-layer pointer `profiles` / `assignedTo` now carry. Deliberately the
 * same answer `security/permission.zod.ts` gives the word `profiles`: one word,
 * one answer, whichever schema receives it.
 */
const PAGE_AUDIENCE_WRONG_LAYER =
  '`profiles` / `assignedTo` are not page keys (ADR-0090 D2: no Profile concept). Page '
  + "audience is the permission set's — gate the DATA the page shows with the object's "
  + 'permission sets, and bind those sets to people through positions '
  + "(named in a position's `permissionSets`), never on the page itself.";

/**
 * The `page.slots.tabs` tombstone prescription (ADR-0085; maintainer ruling
 * of 2026-10-28 on the record-page definition surfaces, card #27053).
 *
 * The slot replaced the WHOLE synthesized tab strip — the related lists, the
 * approvals, attachments and history tabs the platform composes from the
 * object were dropped unless the author re-added each one — and it opted the
 * page out of the record page's column tiers, so it stayed tabbed at every
 * width. The record page is composed from the object's roles and relationship
 * flags (ADR-0085), so a page that needs its own strip is a `kind: 'full'`
 * page, which is drawn as authored on the desktop full record page (a phone
 * and the side preview draw the standard record page). Carried by a `retiredKey()` tombstone on
 * the slot map, the `page.assignedProfiles` precedent above.
 */
const PAGE_SLOTS_TABS_REMEDY =
  "The record page composes its tabs and columns from the object's roles and relationship "
  + "flags: to change which related lists appear or their order, declare `relatedLists` on the "
  + "object (and `relatedList: false` on a child's reference field to drop its list); to place a "
  + "child's table in the body, name it in a field group (`fieldGroups[].relatedList`); to replace the Details body, "
  + "author `slots.details`; a page that needs its own strip is `kind: 'full'`, drawn as "
  + 'authored on the desktop full record page (a phone and the side preview draw the standard '
  + 'record page, with the composed strip). ';

const PAGE_SLOTS_TABS_RETIRED =
  '`page.slots.tabs` was removed in @objectstack/spec 18.3.0 (ADR-0085) — an authored strip '
  + 'replaced the whole synthesized one, so the related lists, approvals, attachments and history '
  + 'the platform composes from the object were dropped unless re-added by hand, and the page stayed '
  + 'tabbed at every width instead of taking the record page\'s columns. Delete the key. '
  + PAGE_SLOTS_TABS_REMEDY
  + 'Coming from 17.x, start from 17 instead of 18.2. Run `os migrate meta --from 18.2` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * The answer `related` / `relatedLists` now carry on the slot map. They were
 * ALIASES into the retired `tabs` slot — an author writing `related:` was
 * steered INTO the removed key — so they are refusals that point where the
 * related lists really come from, with the same remedy as the tombstone.
 */
const PAGE_SLOTS_RELATED_NOT_A_SLOT =
  '`related` / `relatedLists` are not slots: the related lists are not a slot of the record page. '
  + PAGE_SLOTS_TABS_REMEDY.trimEnd();

// ─── The print page (#22158: card ① of the #8346 ruling) ───────────────────
//
// The ruling of record is 6051470224 on #8346 (letter B′, the maintainer's
// 「8346 B′」 of 2026-10-08): "A document is a page with a print declaration;
// no new template type." A printable document (an invoice, a weighbridge
// ticket, a delivery order, a letter, a monthly report) is authored as an
// ordinary `page`, in the page's own block vocabulary, and the page gains one
// optional `print` declaration: paper, margins, the running header and footer,
// page numbering, and page-break hints, each mapped to print CSS. A printable
// block subset is defined beside it and enforced at the authoring doors.
//
// What this card did NOT ship: the browser print mapping, the printable
// rendering of each block and the record page's print action are card ②
// (objectui), the headless-Chromium render service and the archive are card ③,
// and the record-page "generate PDF" action is card ④. Card ② has landed: the
// console's `PageRenderer` mounts the print stylesheet objectui's
// `buildPagePrintStylesheet` builds from every key below, so the liveness
// ledger carries `print` and its keys as `live` (`liveness/page.json`), citing
// that reader at the `.objectui-sha` pin. Cards ③ and ④ are still to come.
// The REFUSALS are live from card ①: the parse refuses a print declaration
// on a page that does not print its own authored blocks
// ({@link checkPagePrintComposition}), and `os validate` / `os build` /
// `os lint` and the metadata save door refuse a block outside the subset
// inside a print page (`@objectstack/lint`'s `validatePrintPageBlocks`).
//
// The running header and footer are the page's OWN `header` and `footer`
// regions, not a second component tree under `print`. A second tree would be
// a new composition root that every page walker (lint's `walkPageComponents`,
// the ADR-0087 conversion walker, the exported `walkAddressedPageComponents`
// behind `translatePage` and objectui's validator) would have to learn in
// lockstep; the regions are already walked by all of them, already designed in
// Studio's page designer, and already placed at the top and bottom of the page
// on screen, so the printed sheet and the on-screen preview agree.

/**
 * The printable block subset (ruling B′ on #8346): the page-component types a
 * page that declares {@link PagePrintSchema | `print`} may hold, at any depth.
 *
 * Closed on purpose — an ALLOW list, not a deny list. A block is printable when
 * it draws everything it declares, in full, laid out the same at any width:
 * containers that draw every child, field blocks, a child-record table with no
 * pagination, text, images and single values. Every other type is refused
 * inside a print page with the reason {@link PRINT_REFUSED_PAGE_COMPONENT_TYPES}
 * records for it, and a type the platform vocabulary does not declare at all (a
 * plugin's own widget, an SDUI layout block) is refused because nothing
 * answers for how it prints. Widening the set is additive and needs the block's
 * printed rendering to exist; narrowing it is a breaking change.
 *
 * Read by `@objectstack/lint`'s `validatePrintPageBlocks` (the authoring
 * doors) and, from card ②, by the console's print rendering — one list for
 * both ends.
 */
export const PRINTABLE_PAGE_COMPONENT_TYPES: ReadonlySet<string> = new Set([
  // Containers that draw every child they hold.
  'page:section',
  'page:card',
  'page:footer',
  // Field blocks — the bound record's own values.
  'record:details',
  'record:highlights',
  // The child-record table: no pagination, every line up to its `limit` cap.
  'record:line_items',
  // Content.
  'element:text',
  'element:image',
  'element:divider',
  'element:definition-list',
  'element:repeater',
  // Single values.
  'element:number',
  'object-metric',
]);

/**
 * Why each other type in the platform's component vocabulary is refused inside
 * a print page — keyed by type, worded as the clause that follows "it" in the
 * authoring refusal. Every type the vocabulary declares and does not retire is
 * either in {@link PRINTABLE_PAGE_COMPONENT_TYPES} or here, never both (pinned
 * in `page-print.test.ts`, so a new vocabulary member has to be classified the
 * day it lands). The retired types are refused by name at the parse already
 * ({@link RETIRED_PAGE_COMPONENT_TYPES}) and are not repeated here.
 *
 * Three reasons, from the ruling's own two plus the ones its measurement found:
 * the block draws a WINDOW of its rows (a page, a `limit`, the nodes a viewer
 * expanded), so a printed copy carries only part of the data; the block LAYS
 * ITSELF OUT to the screen (docked panels, boards, canvases sized to the
 * viewport); or the block has no printable content of its own (a control, an
 * input, shell chrome, a panel switcher, per-viewer state).
 */
export const PRINT_REFUSED_PAGE_COMPONENT_TYPES: ReadonlyMap<string, string> = new Map([
  // Draws a window of its rows.
  ['record:related_list', 'draws only the first `limit` related records (5 unless set) behind a "View all" link, so a printed copy carries a window of the rows, never all of them'],
  ['record:history', 'draws a window of the history feed (`limit`, 50 unless set), so a printed copy carries only part of it'],
  ['record:activity', 'draws a window of the activity feed (`limit`) with comment and reaction controls, so a printed copy carries only part of it'],
  ['object-grid', 'pages its rows (`pagination` / `pageSize`), so a printed copy carries only the page on screen'],
  ['list-view', 'pages its rows (`pagination`), so a printed copy carries only the page on screen'],
  ['object-timeline', 'draws a window of its items (`limit`) along a time axis scrolled to the visible range'],
  ['object-tree', 'draws only the nodes a viewer has expanded, so a printed copy depends on who expanded what'],
  // Lays itself out to the screen.
  ['page:sidebar', 'is a side column laid out beside the main region on a wide screen and folded away on a narrow one'],
  ['page:header', 'lays its action bar out to the screen width (`maxVisible` / `mobileMaxVisible`) and carries the record chrome (star, copy id)'],
  ['record:chatter', 'is a docked side panel laid out to the screen (`position`, `width`, `collapsible`) around a live feed'],
  ['record:discussion', 'is a docked side panel laid out to the screen (`position`, `width`, `collapsible`) around a live feed'],
  ['record:reference_rail', 'is a rail docked beside the record and laid out to the screen'],
  ['object-kanban', 'is a board of columns that runs sideways past the screen edge'],
  ['object-calendar', 'is a calendar grid sized to the screen, showing one period at a time'],
  ['object-gantt', 'is a timeline canvas sized to the screen and scrolled to the visible range'],
  ['object-map', 'is an interactive tile map sized to the screen'],
  // No printable content of its own.
  ['page:tabs', 'shows one panel at a time, so the panels not on screen never reach paper'],
  ['page:accordion', 'folds its panels, so a closed panel never reaches paper'],
  ['record:path', 'is an interactive stage control; the current stage is a field value, which `record:details` prints'],
  ['record:alert', 'is a banner each viewer can dismiss, so what prints would depend on who prints it'],
  ['record:quick_actions', 'is a row of action controls, with nothing to print'],
  ['record:approval_decision', 'is the decision panel of an approval request: action controls that differ by viewer, beside a progress tally each decision changes, with nothing to print'],
  ['record:approvals', 'is the record\'s live approval timeline, with a remind control only the submitter sees, so what prints would depend on who prints it'],
  ['record:attachments', 'is a list of attached files with upload, download and delete controls, and the files themselves never reach paper'],
  ['element:button', 'is an action control, with nothing to print'],
  ['element:record_picker', 'is an input control, with nothing to print'],
  ['element:text_input', 'is an input control, with nothing to print'],
  ['element:metadata_viewer', 'is an interactive metadata browser, not document content'],
  ['action:button', 'is an action control, with nothing to print'],
  ['action:group', 'is a group of action controls, with nothing to print'],
  ['action:menu', 'is an action menu, with nothing to print'],
  ['action:icon', 'is an action control, with nothing to print'],
  ['object-form', 'is an input form, laid out to the screen (`mobile`); print a record\'s values with `record:details`'],
  ['object-master-detail-form', 'is an input form; print a record\'s values with `record:details` and its lines with `record:line_items`'],
  ['app:launcher', 'is shell navigation chrome, not document content'],
  ['nav:menu', 'is shell navigation chrome, not document content'],
  ['nav:breadcrumb', 'is shell navigation chrome, not document content'],
  ['global:search', 'is shell chrome, not document content'],
  ['global:notifications', 'is shell chrome, not document content'],
  ['cloud-connection:panel', 'is a console administration widget, not document content'],
  ['mcp:connect-agent', 'is a console administration widget, not document content'],
  ['auth:authorized-assistants', 'is a console account widget, not document content'],
  ['ai:suggestion', 'is an AI suggestion generated for each viewer, not document content'],
]);

/**
 * Page `print` declaration (ruling B′ on #8346) — the paper a page prints on.
 * Its presence makes the page a PRINT PAGE: the printable block subset applies
 * to every block in it ({@link PRINTABLE_PAGE_COMPONENT_TYPES}), and the page
 * must print its own authored blocks ({@link checkPagePrintComposition}).
 *
 * Minimal by ruling: paper size and orientation, margins, the running header
 * and footer, page numbering and the page-break hints, and nothing else. Every
 * key names its print-CSS mapping and its consumer. The console's browser print
 * rendering (card ② of the ruling) applies every one of them — the liveness
 * ledger carries each as `live`; the server-side PDF renderer (card ③) is to
 * follow.
 */
export const PagePrintSchema = lazySchema(() => strictObject({
  surface: 'this print declaration',
  history: 'A key a print declaration does not declare would otherwise be dropped in silence, and the page would print without the setting.',
  aliases: {
    paper: 'paperSize', size: 'paperSize', format: 'paperSize', pageSize: 'paperSize',
    layout: 'orientation', direction: 'orientation',
    margin: 'margins', padding: 'margins',
    numbering: 'pageNumbers', pageNumbering: 'pageNumbers', showPageNumbers: 'pageNumbers',
    repeatTableHeader: 'repeatTableHeaders', repeatHeaders: 'repeatTableHeaders',
    keepTogether: 'avoidBreakInside', avoidBreaks: 'avoidBreakInside',
  },
  guidance: {
    header: 'the running header is the page\'s own `header` region — author its blocks in `regions` under `name: \'header\'` and set `repeatHeader: true` to repeat it on every sheet',
    footer: 'the running footer is the page\'s own `footer` region — author its blocks in `regions` under `name: \'footer\'` and set `repeatFooter: true` to repeat it on every sheet',
    template: 'a print page IS the template — there is no separate template key; the page\'s own blocks are the document body',
  },
}, {
  paperSize: z.enum(['A4', 'A5', 'Letter', 'Legal']).optional()
    .describe("Paper size — the size keyword of the print CSS `@page { size }` rule (A4 when omitted). Applied by the console's browser print rendering; the server-side PDF renderer is to follow."),
  orientation: z.enum(['portrait', 'landscape']).optional()
    .describe("Sheet orientation — the orientation keyword of the `@page { size }` rule (portrait when omitted). Applied by the console's browser print rendering; the server-side PDF renderer is to follow."),
  margins: strictObject({
    surface: 'these print margins',
    history: 'A side these margins do not declare would otherwise be dropped in silence, and the sheet would print with the default margin there.',
    aliases: { up: 'top', down: 'bottom', start: 'left', end: 'right' },
  }, {
    top: z.number().min(0).optional().describe('Top margin, in millimetres'),
    right: z.number().min(0).optional().describe('Right margin, in millimetres'),
    bottom: z.number().min(0).optional().describe('Bottom margin, in millimetres'),
    left: z.number().min(0).optional().describe('Left margin, in millimetres'),
  }).optional()
    .describe("Sheet margins in MILLIMETRES, one number per side — the `@page { margin }` rule; a side left out takes the renderer's default. Applied by the console's browser print rendering; the server-side PDF renderer is to follow."),
  repeatHeader: z.boolean().optional()
    .describe("Repeat the page's `header` region (its `regions` entry named `header`) at the top of every printed sheet — the running header. The parse refuses it on a page with no `header` region. Off when omitted: the region prints once, at the top of the first sheet. Applied by the console's browser print rendering."),
  repeatFooter: z.boolean().optional()
    .describe("Repeat the page's `footer` region (its `regions` entry named `footer`) at the bottom of every printed sheet — the running footer. The parse refuses it on a page with no `footer` region. Off when omitted: the region prints once, after the body. Applied by the console's browser print rendering."),
  pageNumbers: z.boolean().optional()
    .describe("Print the sheet number and the sheet count in the bottom margin of every sheet — the `@page` margin box with `counter(page)` and `counter(pages)`. Off when omitted. Applied by the console's browser print rendering."),
  repeatTableHeaders: z.boolean().optional()
    .describe("Page-break hint: repeat a table's column headings at the top of every sheet the table runs onto (`thead { display: table-header-group }`). On when omitted. Applied by the console's browser print rendering."),
  avoidBreakInside: z.boolean().optional()
    .describe("Page-break hint: keep each block whole on one sheet when it fits, moving it to the next sheet instead of splitting it (`break-inside: avoid` on every block). Off when omitted. Applied by the console's browser print rendering."),
}).describe('Print declaration: paper size, orientation, margins, the running header and footer, page numbering and page-break hints. Its presence makes the page a print page, whose blocks must come from the printable block subset.'));

/** The page kinds a print page may take: the one that prints its authored `regions` and nothing else. */
const PRINT_PAGE_KINDS: readonly string[] = ['full'];

/**
 * The page types a print page may take — a record page (the document bound to
 * one record: an invoice, a delivery order) and a home or app page (a document
 * bound to no single record: a letter, a monthly report). `list` draws a paged
 * grid, and `utility` is the narrow page for a tool beside the work (notes, a
 * phone dialer); neither is a document.
 */
const PRINT_PAGE_TYPES: readonly string[] = ['record', 'home', 'app'];

/** The admitted page types, spelled once for every refusal that names them. */
const PRINT_PAGE_TYPES_PHRASE = "of `type: 'record'`, `'home'` or `'app'` with its blocks in `regions`";

/**
 * The print-page composition check attached to {@link PageSchema} (ruling B′
 * on #8346): a page that declares `print` must print exactly the blocks it
 * authors, because the printable block subset is judged on those blocks.
 *
 * Refused, each at its own path:
 *  - `print` on a `slotted` page — every slot it does not override is drawn
 *    from the synthesized default layout (related lists, the discussion feed),
 *    which the subset refuses and no author ever wrote;
 *  - `print` on an `html` / `react` page — its blocks are compiled (or,
 *    for `react`, executed) from `source`, so there are no authored blocks to
 *    judge;
 *  - `print` on a `list` page — it draws its records through `interfaceConfig`
 *    as a paged grid; the list's own print control is `allowPrinting`;
 *  - `print` on a `utility` page — a tool page, not a document (the
 *    admitted types are {@link PRINT_PAGE_TYPES});
 *  - `print` on a `full` page with no `regions` — it authors no block to
 *    print (a `full` page never falls back to the synthesized default
 *    layout: a record page draws nothing, a home or app page its heading);
 *  - `print.repeatHeader` / `print.repeatFooter` on a page with no region of
 *    that name — the running header and footer ARE those regions.
 *
 * A `kind` that is absent is the spec default, `full`, and `regions` absent is
 * the default `[]`, so a `.shape` mirror without the defaults gets the same
 * answer. Exported for the reason {@link checkPageSourceCompleteness} is, and
 * attached by identifier — pinned in `object-refinement-check-exports.test.ts`.
 */
export function checkPagePrintComposition(
  page: { kind?: string; type?: string; regions?: unknown; print?: unknown },
  ctx: z.RefinementCtx,
): void {
  const print = page.print;
  if (print === undefined || print === null || typeof print !== 'object') return;
  const kind = page.kind ?? 'full';
  if (!PRINT_PAGE_KINDS.includes(kind)) {
    const why = kind === 'slotted'
      ? 'a slotted page draws every slot it does not override from the synthesized default layout '
        + '(related lists, the discussion feed), which no author wrote and the printable block subset refuses'
      : `${kind === 'html' ? 'an' : 'a'} \`${kind}\` page's blocks are ${kind === 'react' ? 'executed' : 'compiled'} from \`source\`, so there are `
        + 'no authored blocks for the printable block subset to judge';
    ctx.addIssue({
      code: 'custom',
      path: ['print'],
      message: `\`print\` is refused on a \`kind: '${kind}'\` page: a print page prints exactly the blocks it `
        + `authors, and ${why}. Author the document as a \`kind: 'full'\` page ${PRINT_PAGE_TYPES_PHRASE}.`,
    });
    return;
  }
  if (page.type === 'list') {
    ctx.addIssue({
      code: 'custom',
      path: ['print'],
      message: '`print` is refused on a `type: \'list\'` page: a list page draws its records through '
        + '`interfaceConfig` as a paged grid, not as authored blocks. To let users print a list as shown, '
        + `set \`interfaceConfig.allowPrinting: true\`; to print a document, declare \`print\` on a page ${PRINT_PAGE_TYPES_PHRASE}.`,
    });
    return;
  }
  // `type` absent is the spec default, `record` — admitted.
  const type = page.type ?? 'record';
  if (!PRINT_PAGE_TYPES.includes(type)) {
    const why = type === 'utility'
      ? 'a utility page holds a tool (notes, a phone dialer), not a document'
      : `a \`${type}\` page is not a document page`;
    ctx.addIssue({
      code: 'custom',
      path: ['print'],
      message: `\`print\` is refused on a \`type: '${type}'\` page: ${why}. To print a document, declare `
        + `\`print\` on a page ${PRINT_PAGE_TYPES_PHRASE}.`,
    });
    return;
  }
  const regions = Array.isArray(page.regions) ? page.regions : [];
  if (regions.length === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['print'],
      message: '`print` needs the document\'s blocks in `regions`: a `kind: \'full\'` page with no regions '
        + 'authors no block to print. Author the document\'s blocks in `regions`.',
    });
    return;
  }
  const regionNames = new Set(
    regions
      .map((r) => (r && typeof r === 'object' ? (r as { name?: unknown }).name : undefined))
      .filter((n): n is string => typeof n === 'string'),
  );
  const declaration = print as { repeatHeader?: unknown; repeatFooter?: unknown };
  for (const [key, region] of [['repeatHeader', 'header'], ['repeatFooter', 'footer']] as const) {
    if (declaration[key] !== true || regionNames.has(region)) continue;
    ctx.addIssue({
      code: 'custom',
      path: ['print', key],
      message: `\`print.${key}\` repeats the page's \`${region}\` region on every printed sheet, and this page `
        + `declares no region named \`${region}\`. Add a \`{ name: '${region}', components: [...] }\` region `
        + `holding the ${region === 'header' ? 'letterhead' : 'footer'} blocks, or delete \`${key}\`.`,
    });
  }
}

// [#40029] Declared in the zod-free `./page-template-slots`, so a browser's first load reads it
// without this schema module; served from here as before.
export { PAGE_TEMPLATE_OPEN_GRID, PAGE_TEMPLATE_SLOTS, type PageTemplate } from './page-template-slots';

// Retired template names → the prescription (an enum-value narrowing: no
// tombstone, the enum's own error map carries it). `//`, not JSDoc, on
// purpose — build-docs takes a file's first JSDoc per exported symbol.
const PAGE_TEMPLATE_RETIRED_GUIDANCE = {
  'full-width':
    "Page `template: 'full-width'` was removed in @objectstack/spec 18 — it was a second name for "
    + "`'default'`, drawn by the same layout. Use `template: 'default'` (or leave `template` out: it is "
    + 'the default); the page renders exactly as before.',
} as const;

/**
 * Page Template Schema — the closed set of layout templates the console
 * registers ({@link PAGE_TEMPLATE_SLOTS}). An unregistered name used to fall
 * back to the page-type layout in silence; it is refused at the parse now.
 */
export const PageTemplateSchema = lazySchema(() => enumWithRetiredValues(
  Object.keys(PAGE_TEMPLATE_SLOTS) as [PageTemplate, ...PageTemplate[]],
  PAGE_TEMPLATE_RETIRED_GUIDANCE,
).describe("Page layout template — one the console registers: 'default' (header, sidebar, main, aside, footer), 'header-sidebar-main' (header, sidebar, main), 'three-column' (header, sidebar, main, aside, footer) or 'dashboard' (header, footer, and every other region a grid cell)."));

/**
 * The `isDefault` placement check attached to {@link PageSchema} (maintainer
 * ruling A on objectstack#23610, record 6190536588): `isDefault: true` is
 * refused on a page {@link defaultRecordPageObject} does not place — any page
 * that is not a record page bound to an `object`.
 *
 * `isDefault` has one meaning, the default record page of an object, and on
 * every other page nothing read it: an app opens on its first navigation item
 * and the root landing follows the APP's `isDefault`, so a `home` page marked
 * `isDefault: true` validated, saved and was served while it decided nothing.
 * The sentence is {@link misplacedDefaultPageRefusal}'s, the one the registry
 * door prints for a page a package registers without a parse.
 *
 * `apps` (ruling A on objectstack#28979) is placed where `isDefault` is — it
 * chooses the record page an app's routes open for the page's object — so the
 * same check refuses it on the same pages, at `apps`, in the same function's
 * sentence for that key.
 *
 * Exported for the reason {@link checkPageSourceCompleteness} is, and
 * attached by identifier — pinned in `object-refinement-check-exports.test.ts`.
 */
export function checkPageDefaultPlacement(
  page: { isDefault?: unknown; apps?: unknown; type?: unknown; object?: unknown },
  ctx: z.RefinementCtx,
): void {
  // Each key is judged on its own, so a page carrying both misplaced keys is
  // told about both, each at its own path, in the one sentence per key the
  // registry door prints too.
  const isDefaultRefusal = misplacedDefaultPageRefusal({ ...page, apps: undefined });
  if (isDefaultRefusal !== undefined) ctx.addIssue({ code: 'custom', path: ['isDefault'], message: isDefaultRefusal });
  const appsRefusal = misplacedDefaultPageRefusal({ ...page, isDefault: undefined });
  if (appsRefusal !== undefined) ctx.addIssue({ code: 'custom', path: ['apps'], message: appsRefusal });
}

/**
 * The `record` binding placement check attached to {@link PageSchema}: the
 * page `record` binding ({@link PageRecordBindingSchema}) is refused on any
 * page that is not `type: 'app'`.
 *
 * A record page already has its row — the record it opens — so a second
 * binding would give one root two rows; a `home`, `list` or `utility` page is
 * not about a row at all. On each of them the key would parse and decide
 * nothing, so it is refused where it is written.
 *
 * Exported for the reason {@link checkPageSourceCompleteness} is, and
 * attached by identifier — pinned in `object-refinement-check-exports.test.ts`.
 */
export function checkPageRecordBindingPlacement(
  page: { record?: unknown; type?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (page.record === undefined) return;
  const type = page.type === undefined ? PAGE_TYPE_DEFAULT : page.type;
  if (type === 'app') return;
  ctx.addIssue({
    code: 'custom',
    path: ['record'],
    message: type === 'record'
      ? "`record` binds the row of an app page — a record page's row is the record it opens, so it takes no binding. Delete `record`, or make the page `type: 'app'`."
      : `\`record\` binds the row of an \`app\` page, and this page is \`type: '${String(type)}'\`, which has no row to bind. Delete \`record\`, or make the page \`type: 'app'\`.`,
  });
}

// [#40029] Declared in the zod-free `./page-record-places-component`, so the
// console's first load reads it without this schema module; attached to
// `PageSchema` below and served from here as before.
export { checkPageRecordPlacesComponent } from './page-record-places-component';


/**
 * Role names an author reaches for, and the slot that plays the role — named
 * in the refusal when the page's template places that slot.
 */
const REGION_NAME_HINTS: Readonly<Record<string, string>> = {
  left_sidebar: 'sidebar', leftsidebar: 'sidebar', left: 'sidebar', nav: 'sidebar',
  right_sidebar: 'aside', rightsidebar: 'aside', right: 'aside', rail: 'aside',
  content: 'main', body: 'main', center: 'main',
  top: 'header', bottom: 'footer',
};

/**
 * The region placement check attached to {@link PageSchema} (maintainer ruling
 * A on objectstack#23610, record 6190536588): on a page whose `regions` its
 * template lays out, a region whose name the template does not place
 * ({@link PAGE_TEMPLATE_SLOTS}) is refused at that region's `name`, naming the
 * template's slots.
 *
 * The renderer never dropped such a region: it stacked it under `main` at full
 * width and ignored its `width`, so a `left_sidebar` or `right_sidebar` on a
 * `three-column` page drew as one column while every door reported success.
 * Names match case-insensitively, as the renderer's do. A SECOND region
 * filling a slot an earlier one already fills is refused too: the renderer
 * draws the first (`findRegion`) and excludes every region of that name from
 * the rest (`getRemainingRegions`), so the second is not drawn at all. A
 * `dashboard` page places every other name (its open grid) — two `kpis`
 * regions are two cells — but not a second `header` or `footer`. Judged on `kind: 'full'` pages only —
 * the kind whose regions the template lays out: a `slotted` page renders its
 * `slots`, and an `html` / `react` page its `source`. A template the enum
 * refuses is that refusal's, not this check's.
 *
 * Exported for the reason {@link checkPageSourceCompleteness} is, and
 * attached by identifier — pinned in `object-refinement-check-exports.test.ts`.
 */
export function checkPageRegionPlacement(
  page: { kind?: unknown; template?: unknown; regions?: unknown },
  ctx: z.RefinementCtx,
): void {
  if ((page.kind ?? 'full') !== 'full' || !Array.isArray(page.regions)) return;
  const template = page.template ?? 'default';
  if (typeof template !== 'string' || !Object.prototype.hasOwnProperty.call(PAGE_TEMPLATE_SLOTS, template)) return;
  const slots: readonly string[] = PAGE_TEMPLATE_SLOTS[template as PageTemplate];
  const openGrid = (PAGE_TEMPLATE_OPEN_GRID as readonly string[]).includes(template);
  const slotList = slots.map((slot) => `\`${slot}\``).join(', ');
  // slot → the index of the region that fills it (the renderer's `findRegion`
  // takes the FIRST match, case-insensitively, and drops every later one).
  const filled = new Map<string, number>();
  page.regions.forEach((region, index) => {
    const name = region && typeof region === 'object' ? (region as { name?: unknown }).name : undefined;
    if (typeof name !== 'string') return;
    const slot = name.toLowerCase();
    if (slots.includes(slot)) {
      const first = filled.get(slot);
      if (first === undefined) {
        filled.set(slot, index);
        return;
      }
      ctx.addIssue({
        code: 'custom',
        path: ['regions', index, 'name'],
        message: `Region \`${name}\` is refused on a \`template: '${template}'\` page: \`regions[${first}]\` already fills `
          + `its \`${slot}\` slot, and the template places one region per slot (${slotList}), so a second one is not `
          + `drawn at all. Move its components into \`regions[${first}]\`, or name it for an unfilled slot.`,
      });
      return;
    }
    // An open-grid template draws every other region, whatever its name.
    if (openGrid) return;
    const hint = REGION_NAME_HINTS[slot];
    const rename = hint !== undefined && slots.includes(hint)
      ? `Rename it \`${hint}\`, `
      : 'Rename it to one of those slots, ';
    ctx.addIssue({
      code: 'custom',
      path: ['regions', index, 'name'],
      message: `Region \`${name}\` is refused on a \`template: '${template}'\` page: that template places only `
        + `${slotList}, and a region it does not place is stacked under \`main\` at full width with its \`width\` `
        + `ignored. ${rename}or choose a template that places it (\`dashboard\` lays every other region out as a grid cell).`,
    });
  });
}

/** The `width` values a region named `main` is refused with ({@link checkPageMainRegionWidth}). */
const MAIN_REGION_REFUSED_WIDTHS: readonly string[] = ['small', 'medium', 'large'];

/**
 * The `main` region width check attached to {@link PageSchema}: a region named
 * `main` takes only `width: 'full'`, and `'small'`, `'medium'` or `'large'`
 * there is refused at that region's `width`, naming the region and the one
 * value it takes.
 *
 * Measured against the renderer, objectui
 * `packages/components/src/renderers/layout/page.tsx` at the `.objectui-sha`
 * pin: every layout draws `main` at the width the layout leaves it — the
 * flexible column beside `sidebar` and `aside` on `default`,
 * `header-sidebar-main`, `three-column` and a page that names no template, one
 * grid cell on `dashboard` — and none of them reads `main.width`. The one
 * reader is the page itself, and only for `'full'`: a `main` region declared
 * `width: 'full'` lifts the page's max-width cap (`PageRenderer`'s full-bleed).
 * So the other three values validated, saved and were served while they
 * changed nothing on screen: a three-column page that asked for a `large`
 * main got the space the two rails left, wider than `large` means anywhere
 * else.
 *
 * The rule is `main`'s alone — every other region accepts the same widths as
 * before. It is judged on every page kind and template, since nothing reads
 * `main.width` other than `'full'` on any of them. Region names match
 * case-insensitively, as the renderer's do. Data at rest replays the retired
 * ADR-0087 D2 entry `page-main-region-width-removed`, which deletes exactly
 * the widths this refuses: the page renders the same without them.
 *
 * Exported for the reason {@link checkPageSourceCompleteness} is, and
 * attached by identifier — pinned in `object-refinement-check-exports.test.ts`.
 */
export function checkPageMainRegionWidth(
  page: { regions?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (!Array.isArray(page.regions)) return;
  page.regions.forEach((region, index) => {
    if (!region || typeof region !== 'object') return;
    const { name, width } = region as { name?: unknown; width?: unknown };
    if (typeof name !== 'string' || name.toLowerCase() !== 'main') return;
    if (typeof width !== 'string' || !MAIN_REGION_REFUSED_WIDTHS.includes(width)) return;
    ctx.addIssue({
      code: 'custom',
      path: ['regions', index, 'width'],
      message: `Region \`${name}\` is refused with \`width: '${width}'\` (since @objectstack/spec 18): a \`main\` region `
        + "takes only `width: 'full'`. It is drawn at the width its template leaves it — beside `sidebar` and `aside` "
        + "it takes the space they leave, and on `dashboard` it is one grid cell — so `'small'`, `'medium'` and "
        + "`'large'` change nothing there. `'full'` is page-wide: the page drops its max-width cap and fills the "
        + "screen. Delete `width` to keep the page exactly as it renders, or write `width: 'full'` for a full-width page.",
    });
  });
}

/**
 * The `apps` list names each app once: a repeat is the same slot twice and
 * decides nothing, so it is refused at the repeat (ruling A on
 * objectstack#28979). Attached to the array, so a `.shape.apps` mirror keeps it.
 */
function checkPageAppsUnique(apps: readonly string[], ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  apps.forEach((app, i) => {
    if (seen.has(app)) {
      ctx.addIssue({
        code: 'custom',
        path: [i],
        message: `App '${app}' is listed twice in \`apps\`. Each app is one slot: list it once.`,
      });
    }
    seen.add(app);
  });
}

export const PageSchema = lazySchema(() => strictObject({
  surface: 'this page',
  history: PAGE_HISTORY,
  aliases: {
    title: 'label', displayName: 'label',
    objectName: 'object', entity: 'object',
    boundRecord: 'record', recordBinding: 'record', recordSource: 'record', dataSource: 'record',
    pageType: 'type', kindType: 'type',
    layout: 'template', layoutTemplate: 'template',
    sections: 'regions', areas: 'regions', zones: 'regions',
    components: 'regions', children: 'regions',
    state: 'variables', params: 'variables', vars: 'variables',
    config: 'interfaceConfig', interface: 'interfaceConfig',
    default: 'isDefault',
    jsx: 'source', html: 'source', code: 'source', content: 'source',
    dependencies: 'requires', plugins: 'requires',
    printLayout: 'print', printSettings: 'print', printConfig: 'print', pdf: 'print', paper: 'print',
  },
  guidance: {
    // The removals this file's own comments record. Each was a page type or a
    // block with no renderer; deleting them left an author writing something
    // that had never worked and, until now, was not told so.
    recordReview:
      '`recordReview` was removed with the `record_review` page type — it had '
      + 'no renderer, so the page validated and then failed at runtime. Use `type: \'record\'` with '
      + '`regions`, or `kind: \'slotted\'` to override individual slots.',
    blankLayout:
      '`blankLayout` was removed with the `blank` page type — it had no renderer. '
      + 'A free-form page is `kind: \'html\'` with `source` (ADR-0080).',
    // `route` is the key an author reaches for first, and it has never existed.
    // The page's `name` IS its routing identity — this file's own naming
    // convention says so ("Page names are used in routing") — so a page that
    // declared `route: '/landing'` was routed by its name regardless, and the
    // author's chosen URL silently did nothing. The platform's own test suite
    // authored one for years; see `stack.test.ts`.
    route: '`route` is not a page key — a page is routed by its `name` (lowercase snake_case). Rename the page rather than declaring a path.',
    path: '`path` is not a page key — a page is routed by its `name` (lowercase snake_case).',
    url: '`url` is not a page key — a page is routed by its `name`. To link OUT to an address, use a navigation node on the app.',
    // ── The retired page-audience vocabulary (ADR-0090 D2, ADR-0049 enforce-or-remove).
    //
    // `assignedProfiles` was an authorable key named for the Profile concept
    // ADR-0090 D2 deleted, and it gated nothing: measured across this repository
    // and objectui, no renderer, route or read door ever read it, so a page that
    // "assigned profiles" stayed open to everyone who could reach it — the
    // declared-not-enforced shape ADR-0049 exists to close. It is REMOVED: a
    // `retiredKey()` tombstone in the shape below carries the prescription, and
    // the strip for existing sources and stored rows is the protocol-18
    // `page-assigned-profiles-removed` conversion. It is deliberately NOT a
    // `guidance` entry here — the tombstone is the stronger channel (`tsc` as
    // well as the parse), and a guidance entry for a key the shape declares is
    // dead code `alias-integrity.test.ts` would flag.
    //
    // `profiles` and `assignedTo` were ALIASES into that vocabulary: an author
    // writing `profiles:` was corrected INTO the retired word, two files away
    // from `security/permission.zod.ts` answering the same word with "no Profile
    // concept". They are refusals now, and they point where page audience really
    // lives — the permission set.
    profiles: PAGE_AUDIENCE_WRONG_LAYER,
    assignedTo: PAGE_AUDIENCE_WRONG_LAYER,
    // ⛔ Neither prescription below may name a page-level audience key as the way
    // to gate a page: there is none. Prescribing one hands the author a capability
    // the runtime does not deliver, at parse time, which is Prime Directive #10's
    // exact prohibition.
    visibleWhen: 'page-level conditional rendering does not exist — put `visibleWhen` on the COMPONENT inside a region',
    permissions: 'a page is not permission-gated by a field — gate the DATA it shows with the object\'s permission sets (which is what actually protects the records)',
  },
}, {
  name: SnakeCaseIdentifierSchema.describe('Page unique name (lowercase snake_case)'),
  label: I18nLabelSchema,
  description: I18nLabelSchema.optional(),

  /** Icon (used in interface navigation) */
  icon: z.string().optional().describe('Page icon name'),
  
  /** Page Type */
  type: PageTypeSchema.default(PAGE_TYPE_DEFAULT).describe('Page type'),
  
  /**
   * Page-local state variables (ADR-0049). Runtime-live: the renderer mounts the
   * declared variables, exposes each to expressions as `page.<name>`, and lets an
   * interactive element write one via its `source` binding (e.g.
   * `element:record_picker` → `source`). A write re-evaluates dependent
   * `visibleWhen` / binding predicates immediately — the master/detail and
   * filtered-dashboard pattern, with no custom code. See {@link PageVariableSchema}.
   */
  variables: z.array(PageVariableSchema).optional()
    .describe('Local page state, exposed to expressions as `page.<name>` and writable by interactive elements via `source` (master/detail, filtered dashboards).'),

  /** Context */
  object: z.string().optional().describe('Bound object (for Record pages)'),

  /**
   * The row an app page is about, read as `record` by every component
   * predicate on the page. See {@link PageRecordBindingSchema}; refused on
   * every other page type ({@link checkPageRecordBindingPlacement}).
   */
  record: PageRecordBindingSchema.optional()
    .describe("The row an app page is about — a one-row query `{ object, view?, filter?, sort? }`. The console reads it once per page open: the FIRST row under `sort`, under the caller's identity. Every component's `visibleWhen` sees that row as `record`; a record block that binds its own row still provides that row to its own subtree. A page drawn through `interfaceConfig.source` reads no binding. A count or a plan is a field on that row: a `summary` roll-up (`record.environment_count > 1`) or the object's own field (`record.plan != 'free'`). Three states: while the read is pending, the page body is not drawn; no row, or a read the server refuses as forbidden (403), binds `record` as null; any other failure draws no page body. Only on `type: 'app'` — refused on every other page type (a record page's row is the record it opens)."),

  // recordReview / blankLayout fields removed — the record_review/blank page
  // types have no renderer and were dropped from PageTypeSchema (framework#2265);
  // objectui dropped all references in objectui#1949.

  /** Layout Template */
  template: PageTemplateSchema.default('default').describe("Layout template — 'default', 'header-sidebar-main', 'three-column' or 'dashboard'. Each places its own regions (PAGE_TEMPLATE_SLOTS); a region the template does not place, or a second region filling the same slot, is refused at the region's name."),
  
  /** Regions & Content */
  // Optional with an empty-array default. Not every page authors regions:
  //   • list/interface pages render via `interfaceConfig` (regions unused);
  //   • `kind: 'slotted'` record pages render via `slots` over the synthesized
  //     default page — which is where a new record page starts in Studio;
  //   • `kind: 'html'` / `'react'` pages render their `source`;
  //   • a `kind: 'full'` home/app/utility page with no regions draws its
  //     `label` as the page heading and nothing else.
  // A `kind: 'full'` RECORD page is the exception: it draws only the
  // components in its regions, so one that places none is refused
  // (`checkPageRecordPlacesComponent`) — it used to open every record of its
  // object on a blank detail panel. One binding no `object` that carries an
  // `interfaceConfig.source` is not judged: the page route draws it as an
  // interface list. It never fell back to the synthesized
  // default layout, whatever this field once claimed. Requiring the key forced
  // `regions: []` boilerplate on every list page, so it stays optional.
  regions: z.array(PageRegionSchema).optional().default([])
    .describe("Layout regions (header, main, sidebar, footer) with their components. Optional on most pages — list pages use interfaceConfig, slotted pages use slots, html and react pages use source — but a kind: 'full' record page draws nothing else, so it must place at least one component here: one that places none is refused, since every record of its object would open on a blank detail panel. A record page binding no object that carries an interfaceConfig.source is drawn as an interface list instead, and is not judged."),
  
  /**
   * Activation — whether this page is the DEFAULT RECORD PAGE of its `object`:
   * the page the record view of that object opens on the desktop full record
   * page. On a phone and in the side preview the standard record page is
   * drawn instead (see `kind`; the console's `authoredRecordPageApplies`).
   *
   * **At most one default record page per object per deployment.** A record
   * page (`type: 'record'`, the default) bound to an `object` and declared
   * `isDefault: true` is the one the renderer opens for that object's records,
   * with no tie-break: two defaults for one object would leave the choice to
   * registration order, which no author wrote. So a second is refused, and the
   * refusal names both pages — by `defineStack` within one stack (and so by
   * `os validate` and `os build`), by `composeStacks` across the stacks it
   * composes, at package registration across packages, and at metadata save.
   * Saving a page under the existing default's own name (an ADR-0005 overlay
   * by name) is that same page, not a second default. (Maintainer ruling A on
   * objectstack#23015, record 6134056653.)
   *
   * To change which page opens: set `isDefault: false` on one of the two, or
   * compose the deployment without the other package's page. Shipping a
   * second default is not an override path.
   *
   * `isDefault: true` on a page that is not a record page bound to an object
   * is REFUSED, at the same doors (maintainer ruling A on objectstack#23610,
   * record 6190536588): nothing reads it there. A page does not choose where
   * an app opens — the app's first navigation item is its landing, and the
   * root landing follows the APP's `isDefault`. The one reading every door
   * uses is `defaultRecordPageObject` (`default-record-page.ts`), and the one
   * refusal `misplacedDefaultPageRefusal` ({@link checkPageDefaultPlacement}).
   */
  isDefault: z.boolean().default(false)
    .describe('Whether this record page is the default record page of its `object` — the page its records open on, on the desktop full record page; on a phone and in the side preview the standard record page is drawn instead (see `kind`). At most one `isDefault: true` record page may exist for an object in a deployment: a second is refused (by defineStack / os validate, at package registration and at metadata save), naming both pages. Saving a page under the existing default\'s own name is that page, not a second default. Refused on any other page — a page that is not a record page bound to an object: nothing reads it there. An app opens on its first navigation item, and the root landing follows the app\'s own isDefault.'),
  /**
   * App scope — the apps whose routes open this record page for its `object`
   * (maintainer ruling A on objectstack#28979, record 6573557633).
   *
   * Inside an app this list names, the record view of the page's object
   * (`/apps/<app>/<object>/record/<id>`) opens this page, on the desktop full
   * record page only — a phone and the side preview draw the standard record
   * page, as for the default (see `kind`). Everywhere else —
   * every other app, Setup included — the deployment's one `isDefault` record
   * page still opens: ruling A on objectstack#23015 (one default per object per
   * deployment) is unchanged, and no precedence ladder is added. The default
   * and an app's page are two slots, and one page may hold both.
   *
   * **At most one record page per object per app.** Two record pages for the
   * same object that both name the same app are refused at the doors that
   * refuse a second default — `defineStack` / `composeStacks`, package
   * registration, metadata save — naming both pages, through the same reading
   * (`defaultRecordPageObject(page, app)`, `default-record-page.ts`).
   *
   * Placed where `isDefault` is: refused on a page that is not a record page
   * bound to an object ({@link checkPageDefaultPlacement}). Entries are app
   * names (`AppSchema.name`), non-empty and unique.
   *
   * Renderer: the console's page assignment (`usePageAssignment` in
   * `@object-ui/react`, and the record route's object scope, which picks the
   * same page) resolves the route's app segment to its app and reads that
   * app's NAME here, never the segment itself.
   */
  apps: z.array(SnakeCaseIdentifierSchema).min(1).superRefine(checkPageAppsUnique).optional()
    .describe("The apps whose routes open this record page for its `object`: inside an app named here, the object's record view (`/apps/<app>/<object>/record/<id>`) opens this page on the desktop full record page (on a phone and in the side preview the standard record page is drawn, see `kind`); everywhere else, Setup included, the object's one `isDefault` record page still opens, so the default and an app's page coexist. App names, non-empty and unique. At most one record page per object per app: a second page naming the same app for the same object is refused (by defineStack / os validate, at package registration and at metadata save), naming both pages. Refused on any page that is not a record page bound to an object."),
  // `assignedProfiles` REMOVED (ADR-0090 D2 / ADR-0049) — it named the concept
  // D2 deleted and nothing anywhere enforced it, so a page that "assigned
  // profiles" was open to everyone who could reach it. Page audience is the
  // permission set's. A `retiredKey()` tombstone rather than a bare deletion:
  // `PageSchema` is still parsed from the `page` metadata-type root, so there
  // IS an author to warn — `tsc` types the key `never` and a value reaching a
  // parse raises the prescription instead of a bare unrecognized-key report.
  // The key therefore stays in the walked shape, which is why its liveness row
  // stays too (the `rls.priority` precedent).
  assignedProfiles: retiredKey(PAGE_ASSIGNED_PROFILES_RETIRED),

  /** Interface Page Configuration (Airtable Interface parity) */
  interfaceConfig: InterfacePageConfigSchema.optional()
    .describe('Interface-level page configuration (for Airtable-style interface pages)'),

  /** ARIA accessibility attributes */
  aria: AriaPropsSchema.optional().describe('ARIA accessibility attributes'),

  /**
   * Print declaration (ruling B′ on #8346, card ① #22158) — makes this page a
   * PRINT PAGE: a document (an invoice, a delivery order, a letter, a report)
   * authored in the page's own blocks. See {@link PagePrintSchema} for the
   * keys and their print-CSS mapping, {@link PRINTABLE_PAGE_COMPONENT_TYPES}
   * for the blocks a print page may hold, and {@link checkPagePrintComposition}
   * for the pages that may carry it. `live` in the liveness ledger: the
   * console's print rendering (card ②) applies it.
   */
  print: PagePrintSchema.optional()
    .describe("Print declaration — makes this page a print page, a document authored in the page's own blocks: paper size and orientation, margins in millimetres, the running header and footer (the page's own `header` / `footer` regions), page numbers and page-break hints, each mapped to print CSS. A print page is a `kind: 'full'` page of `type: 'record'`, `'home'` or `'app'` with its blocks in `regions`, and every block in it must come from the printable block subset: containers that draw every child (`page:section`, `page:card`, `page:footer`), field blocks (`record:details`, `record:highlights`), the child-record table `record:line_items`, `element:text`, `element:image`, `element:divider`, `element:definition-list`, `element:repeater`, `element:number` and `object-metric`; `os validate` / `os build` / `os lint` and the metadata save door refuse any other block inside it. Applied by the console's browser print rendering, which prints the page through the browser's own print dialog (where it can be saved as PDF); the server-side PDF renderer is to follow. A list view's print button is `allowPrinting`, not this."),

  /**
   * Override semantics for record pages.
   *
   * - `"full"` (default): the schema fully describes the page.
   * - `"slotted"`: the schema only provides overrides for one or more
   *   named slots (see `slots`). The default-page synthesizer fills
   *   in every slot the author did NOT override. Useful when you want
   *   to customize just the header / actions / one tab without
   *   re-authoring the rest of the page.
   *
   * Only meaningful when `type === 'record'`. Ignored otherwise.
   *
   * The no-Tailwind styling rule is ADR-0065 plus ADR-0080's 2026-06-30
   * amendment; the describe cites the ADRs and leaves the amendment date here,
   * since it is form help in Studio (#22093).
   */
  kind: enumWithRetiredValues(['full', 'slotted', 'html', 'react'], PAGE_KIND_RETIRED_GUIDANCE).default('full')
    .describe(
      "Page override mode. full | slotted = structured authoring; " +
      "html = author-written constrained JSX compiled (parsed, never " +
      "executed) to the tree (ADR-0080; ADR-0081 named it html), " +
      "styled by the registered components' structured props plus a JSON `style` " +
      "object with hsl(var(--token)) theme colors; " +
      "react = real-React source executed at render by the runtime (ADR-0081), styled " +
      "by inline `style` with the same token colors; it " +
      "runs author JS, so it is gated by a host capability that defaults OFF and is " +
      "turned on server-side via the OS_PAGE_REACT_ENABLED=true env toggle. " +
      "Do not author Tailwind classes in page source in either tier: `source` is " +
      "runtime metadata the build-time Tailwind never scans, so utility classNames " +
      "silently produce no CSS (ADR-0065; ADR-0080). " +
      "Where it is drawn: an object's assigned record page of kind 'full', 'html' or 'react' (its `isDefault` page, or an app's page named by `apps`) is drawn on the desktop full record page only. On a phone and in the side preview (the drawer a list opens, a split pane, an interface page's preview) the record opens on the standard record page, built from the object's own metadata, so the page's layout and what lives only on it (its own blocks, tabs and sections, and `record_section` actions, which the standard page does not draw; give such an action `record_page` as well, with `component: 'action:menu'` to keep it in the ⋯ menu) do not appear there. A page named in the URL (a print page and other named page routes) is drawn wherever that route opens, the platform's own approval request and user pages keep their page on every surface, and a `kind: 'slotted'` page is the standard page with its slots filled, on every surface.",
    ),

  /**
   * Slot override map for slotted record pages.
   *
   * Each slot accepts a single PageComponent or an array. Slots not
   * provided fall through to the synthesized default.
   *
   * Slot menu: header | actions | alerts | highlights | details |
   * discussion. Each slot is a full replacement at the slot
   * boundary — no deep merge, no patch operations. To compose default +
   * custom, call the corresponding `buildDefault*` sub-builder from the
   * renderer runtime (e.g. @object-ui/plugin-detail).
   *
   * There is no `tabs` slot. The tab strip — and, at wider widths, the
   * record page's columns — is composed from the object's roles and
   * relationship flags (ADR-0085); `details` replaces the body of the Details
   * tab inside it. The `tabs` slot that replaced the whole strip is a
   * `retiredKey()` tombstone ({@link PAGE_SLOTS_TABS_RETIRED}); a page that
   * needs its own strip is a `kind: 'full'` page, drawn as authored on the
   * desktop full record page.
   *
   * Only honored when `kind === 'slotted'`.
   */
  slots: strictObject({
    surface: 'this slot map',
    history: PAGE_HISTORY,
    // The slot menu is a CLOSED v1 set (each slot has a `buildDefault*`
    // sub-builder behind it), so an unknown slot name is not a slot that will
    // start working later — it is content that never renders.
    aliases: { activity: 'discussion', chatter: 'discussion', comments: 'discussion', fields: 'details', body: 'details', banner: 'alerts', toolbar: 'actions', buttons: 'actions', summary: 'highlights' },
    // `related` / `relatedLists` were aliases into the retired `tabs` slot;
    // they now refuse with the remedy instead of steering into a tombstone.
    guidance: { related: PAGE_SLOTS_RELATED_NOT_A_SLOT, relatedLists: PAGE_SLOTS_RELATED_NOT_A_SLOT },
  }, {
    header: z.union([PageComponentSchema, z.array(PageComponentSchema)]).optional(),
    actions: z.union([PageComponentSchema, z.array(PageComponentSchema)]).optional(),
    alerts: z.union([PageComponentSchema, z.array(PageComponentSchema)]).optional(),
    highlights: z.union([PageComponentSchema, z.array(PageComponentSchema)]).optional(),
    details: z.union([PageComponentSchema, z.array(PageComponentSchema)]).optional(),
    // `tabs` REMOVED (ADR-0085, #27053): it replaced the whole synthesized
    // strip and opted the page out of the column tiers. A `retiredKey()`
    // tombstone, so authoring it is a `tsc` error and a parse error carrying
    // the prescription; stored rows are stripped by the protocol-18
    // `page-slots-tabs-removed` conversion.
    tabs: retiredKey(PAGE_SLOTS_TABS_RETIRED),
    discussion: z.union([PageComponentSchema, z.array(PageComponentSchema)]).optional(),
  }).optional().describe('Slot override map for slotted pages'),

  /**
   * JSX-source authoring (ADR-0080). When `kind === 'html'`,
   * `source` is the source-of-truth: a constrained JSX text compiled by
   * `@objectstack/sdui-parser` into the SchemaNode tree at SAVE time — parse,
   * never execute. `regions` then hold the DERIVED tree (a cache; the source
   * wins on any mismatch). For `full`/`slotted` pages `source` is unused.
   *
   * Styling (ADR-0065; ADR-0080's 2026-06-30 amendment): `source` is runtime
   * metadata the build-time Tailwind never scans, so authored utility
   * `className`s silently produce no CSS — do not author Tailwind classes in
   * page source. `html` styles via the registered components' structured props
   * plus a JSON `style` object with `hsl(var(--token))` theme colors; `react`
   * styles via inline `style` with the same token colors.
   */
  source: z.string().optional()
    .describe("Page source text. For kind==='html' it is constrained JSX compiled to the tree by @objectstack/sdui-parser at save time (parse, never execute), styled by the registered components' structured props plus a JSON `style` object with hsl(var(--token)) theme colors. For kind==='react' it is real React/JSX executed at render by @object-ui/react-runtime (trusted tier), styled by inline `style` with the same token colors. Do not author Tailwind classes in page source in either tier: `source` is runtime metadata the build-time Tailwind never scans, so utility classNames silently produce no CSS (ADR-0065; ADR-0080). Authoritative over `regions` in both."),
  /**
   * Plugin namespaces an html page's source uses (ADR-0080 §5; ADR-0048
   * provenance). Derived from the source at save, so authors omit it. The key
   * exists only on the kinds whose source the save door compiles —
   * {@link COMPILED_PAGE_KINDS}, `html` — and is refused at
   * parse on a `react`, `full` or `slotted` page, a page that omits `kind`
   * included ({@link checkPageRequiresKind}). On a server that has the
   * deployment's SDUI component manifest, the save door compiles a
   * `kind: 'html'` page's source, refuses a written list that disagrees with
   * it (a draft at its publish), and stores the derived one; at load, a stored
   * page whose list names a plugin no manifest component carries is reported
   * and still served. A server with no manifest judges neither, and says so at
   * boot.
   */
  requires: z.array(z.string()).optional()
    .describe("Plugin namespaces the page's source uses, derived from the source at save — omit it. The key exists only on a kind==='html' page, the kind whose source is compiled at save; on a 'react', 'full' or 'slotted' page — and a page that omits kind, which is 'full' — it is refused at parse. On a server that has the deployment's SDUI component manifest, saving an html page compiles its source and stores the namespaces it uses here; a written list that disagrees with the source is refused (422 INVALID_METADATA, page-requires-disagrees-with-source) — on a draft save it is kept until the draft's publish, which refuses it. At load, a stored page whose list names a plugin no component in that manifest carries is reported, page and plugin named, and is still served. A server with no manifest checks neither and says so once at boot."),

  // ADR-0010 — runtime protection envelope (internal — set by the loader).
  // `page` is a registered metadata type, so `MetadataPlugin`'s loader stamps
  // `_packageId` / `_provenance` on it. Undeclared, they were dropped on every
  // parse — protection metadata lost on round-trip, and a hard 422 the day this
  // shape closed.
  ...MetadataProtectionFields,
  // ADR-0146 D2 — the override declaration (authored; travels with the item).
  ...OverrideDeclarationFields,
})
  // ADR-0080/0081 + ADR-0078 (completeness): an html/react page with no
  // `source` is silently inert — fail loudly at author time, never render empty.
  // Attached by identifier, not inlined: the export is the rule a `.shape`
  // mirror re-attaches (#16489), and it must be this binding, not a copy.
  .superRefine(checkPageSourceCompleteness)
  // ADR-0080 §5 (`requires`): the key exists only on the kinds whose source is
  // compiled at save (#21459, ruling A). Attached by identifier for the same
  // reason as the check above.
  .superRefine(checkPageRequiresKind)
  // Ruling B′ on #8346 (#22158): a print page prints exactly the blocks it
  // authors. Attached by identifier for the same reason as the checks above.
  .superRefine(checkPagePrintComposition)
  // #23610 (ruling A, record 6190536588): `isDefault: true` on a page that is
  // not a record page bound to an object, and a region the page's template
  // does not place, are refused. Attached by identifier for the same reason
  // as the checks above.
  .superRefine(checkPageDefaultPlacement)
  .superRefine(checkPageRegionPlacement)
  // The page `record` binding exists only on an app page — the one page
  // type that opens no row of its own. Attached by identifier for the same
  // reason as the checks above.
  .superRefine(checkPageRecordBindingPlacement)
  // A region named `main` takes only `width: 'full'` — no layout reads any
  // other width there. Attached by identifier for the same reason as the
  // checks above.
  .superRefine(checkPageMainRegionWidth)
  // A `full` record page draws only the components its regions place, so one
  // that places none is refused rather than drawn as a blank detail panel.
  // Attached by identifier for the same reason as the checks above.
  .superRefine(checkPageRecordPlacesComponent));
// PageSchema's cross-field rules are the eight checks above: the
// ADR-0080/0081 source completeness check, the compiled-kind `requires`
// check, the print-page composition check, the `isDefault` placement check,
// the region placement check, the `record` binding placement check, the
// `main` region width check and the record page component check. (The `details` + `tabs` slot pair check left
// with the `tabs` slot.) A component's `properties` bag is judged by none of
// them: it is `@objectstack/lint`'s `validateComponentProps`, at the CLI doors
// and the runtime save door alike. It once also required
// `recordReview`/`blankLayout` and `slots` (all removed — unrendered roadmap /
// "required-but-unauthorable" Studio traps).

export type Page = z.input<typeof PageSchema>;
/** Post-parse shape of {@link Page} — defaults applied, transforms run (ADR-0122). */
export type PageParsed = z.infer<typeof PageSchema>;

/**
 * Type-safe factory for a custom page. Validates at authoring time via
 * `.parse()` and accepts input-shape config (optional defaults, CEL
 * shorthand) — preferred over a bare `: Page` literal.
 */
export function definePage(config: z.input<typeof PageSchema>): PageParsed {
  return PageSchema.parse(config);
}
export type PageType = z.input<typeof PageTypeSchema>;
export type PageComponent = z.input<typeof PageComponentSchema>;
/** Post-parse shape of {@link PageComponent} — defaults applied, transforms run (ADR-0122). */
export type PageComponentParsed = z.infer<typeof PageComponentSchema>;
export type PageRegion = z.input<typeof PageRegionSchema>;
/** Post-parse shape of {@link PageRegion} — defaults applied, transforms run (ADR-0122). */
export type PageRegionParsed = z.infer<typeof PageRegionSchema>;
export type PageVariable = z.input<typeof PageVariableSchema>;
/** Post-parse shape of {@link PageVariable} — defaults applied, transforms run (ADR-0122). */
export type PageVariableParsed = z.infer<typeof PageVariableSchema>;
export type ElementDataSource = z.input<typeof ElementDataSourceSchema>;
/**
 * Post-parse shape of {@link ElementDataSource} — defaults applied, transforms
 * run (ADR-0122). Declared on #15442: `filter` carries
 * `z.array(ViewFilterRuleSchema)`, whose own input ≠ infer (`operator` is
 * normalized on parse), so the binding left the type-alias convention pin's
 * isomorphic family the way `element:number` and `element:record_picker` did.
 */
export type ElementDataSourceParsed = z.infer<typeof ElementDataSourceSchema>;
export type PageRecordBinding = z.input<typeof PageRecordBindingSchema>;
/**
 * Post-parse shape of {@link PageRecordBinding} — `filter` carries
 * `z.array(ViewFilterRuleSchema)`, whose input ≠ infer (`operator` is
 * normalized on parse), as on {@link ElementDataSourceParsed}.
 */
export type PageRecordBindingParsed = z.infer<typeof PageRecordBindingSchema>;
/**
 * The API binding of a page element (`{ provider: 'api', read: { url }, path? }`).
 * One shape: no default and no transform in its tree, so the author state and
 * the parsed state coincide (pinned in `type-alias-convention.pin.test.ts`,
 * ADR-0122).
 */
export type ElementApiDataSource = z.input<typeof ElementApiDataSourceSchema>;
/** The API binding of a navigation entry: {@link ElementApiDataSource} without `face`. One shape, as that one is. */
export type NavItemApiDataSource = z.input<typeof NavItemApiDataSourceSchema>;
export type InterfacePageConfig = z.input<typeof InterfacePageConfigSchema>;
/** Post-parse shape of {@link InterfacePageConfig} — defaults applied, transforms run (ADR-0122). */
export type InterfacePageConfigParsed = z.infer<typeof InterfacePageConfigSchema>;
/**
 * The page `print` declaration. One shape: the schema has no defaults and no
 * transforms, so the author state and the parsed state coincide (pinned in
 * `type-alias-convention.pin.test.ts`, ADR-0122).
 */
export type PagePrint = z.input<typeof PagePrintSchema>;
export type PageComponentType = z.input<typeof PageComponentType>;
