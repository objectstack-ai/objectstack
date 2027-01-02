// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0072 — reference resolvability] Translation-bundle reference integrity
 * and option-key validation (issue #3583, assessment R6).
 *
 * The i18n gate has always run in ONE direction: `computeI18nCoverage` asks
 * "which keys does the metadata expect that no bundle carries?" Nothing asks the
 * reverse — "which keys does a bundle carry that no metadata claims?" — even
 * though the spec already names the answer: `TranslationDiffStatus 'redundant'`
 * and `TranslationCoverageResult.redundantKeys` are declared and have no
 * producer.
 *
 * The HotCRM audit found that direction shipping broken metadata:
 *
 *   - bundles keyed to fields the object never declares (`assigned_to`,
 *     `budget`, `image_url`) — usually a rename that moved the field and left
 *     the translation behind;
 *   - select-option translations keyed by the option's DISPLAY LABEL instead of
 *     its stored value, or by a near-miss of the value (`direct-mail` for
 *     `direct_mail`, `planned` for `planning`).
 *
 * Both fail the same way: the resolver looks up the key it derives from the
 * metadata, finds nothing, and renders the untranslated source string. The app
 * looks *translated* — every other label on the screen resolves — so the hole is
 * invisible until a reader in that locale hits the one field or one picklist
 * value that stayed English.
 *
 * ── Severity ─────────────────────────────────────────────────────────────
 *
 * `translation-target-unknown` is an **error**; `translation-option-key-unknown`
 * stays a **warning**. The split is the difference between a key that points at
 * nothing and a key that points at the wrong spelling of something.
 *
 * The orphan direction used to be a warning on the reading that an orphan key is
 * inert — a few bytes and one untranslated string, nothing crashes. That reading
 * was measured wrong in the direction that matters: the key is not inert, it is
 * **actively misleading**. Grepping its id returns a confident-looking hit in
 * every locale, which reads as "this surface exists and is translated" — to a
 * human reviewer and to an AI author alike — long after the navigation entry,
 * form section or view it was written for was deleted.
 *
 * Reported-but-unfailable is the shape that let that happen: the rule named
 * every orphan, printed the remedy, and exited 0, so a PR that deletes a surface
 * and leaves its locale keys behind was green on every pipeline on the platform.
 * The forward half of the same parity (`i18n/missing-*` — an authored surface
 * with no translation) already fails; the two halves of one parity now have the
 * same enforceability instead of opposite ones.
 *
 * ⚠️ ADR-0072 D1 (a linter that over-states is a linter authors stop reading) is
 * what keeps this narrow. It is not a licence to promote the neighbours: a
 * mis-keyed OPTION translation resolves to a declared option's near-miss and its
 * remedy is a rename, not a deletion, so `checkOptionKeys` keeps `warning`.
 *
 * ── What this rule deliberately does NOT check ───────────────────────────
 *
 *   - `messages`, `validationMessages`, `settings`, `settingsCommon` — keyed by
 *     free-form message ids / namespaces owned by code and plugins, not by
 *     stack metadata. There is no enumerable universe to resolve against, so a
 *     rule here would be guessing.
 *   - `metadataForms` — keyed by the platform's own metadata-type registry, not
 *     by this stack. Owned by the platform packages; a stack translating them is
 *     correct, not orphaned.
 *   - leaf attribute names (`labl:` instead of `label:`) — Zod strips unknown
 *     keys at parse, so they never reach a consumer with a value; that is a
 *     schema-shape concern, not a reference.
 *   - the object-first `AppTranslationBundle` (`o.<object>` …) — that shape is
 *     the `translation` METADATA TYPE (records persisted through the metadata
 *     store), not `stack.translations`, which is `TranslationBundle[]`
 *     (locale → `TranslationData`). Its keys are simply not visited here: an
 *     unrecognised top-level namespace is skipped, never reported.
 *
 * ── Flows: what the three levels resolve against ─────────────────────────
 *
 * `flows.<name>.screens.<node_id>.fields.<field_name>` (#7646 / #11287) is
 * three exact-match identifiers deep, and all three have an enumerable
 * universe, so the leg mirrors `dashboards` → `widgets` one level further:
 *
 *   | level  | key                       | declared by                        |
 *   |--------|---------------------------|------------------------------------|
 *   | flow   | `Flow.name`               | `flow.zod.ts` (required machine name) |
 *   | screen | `FlowNode.id`             | `flow.zod.ts`, `type: 'screen'` nodes |
 *   | field  | `ScreenFieldConfig.name`  | `builtin-node-config.zod.ts` (`config.fields[]`) |
 *
 * Two shape facts the collector must respect, both measured rather than
 * assumed — either one, read the obvious way, turns this leg into a
 * false-positive generator:
 *
 *  1. **Screen nodes NEST.** `FlowNode.config` carries ADR-0031 regions
 *     (`loop.config.body`, `parallel.config.branches[].nodes`,
 *     `try_catch.config.try`/`.catch`), each holding a full node array. A
 *     screen in one is a real screen — the runner pauses on it and the client
 *     holds its `nodeId` — so the universe is collected with `walkFlowNodes`,
 *     not off the flat `flow.nodes`.
 *  2. **`ScreenConfigSchema` has two mutually exclusive shapes.** A FLAT
 *     screen declares `config.fields[]`; an OBJECT-FORM screen
 *     (`config.objectName`) renders that object's whole create/edit form and
 *     declares no `fields` at all. Its input labels resolve through
 *     `objects.<objectName>.fields.*`, so a field key on one is an orphan —
 *     reported with that redirect rather than a bare "not declared".
 *
 * `flows.<name>.label` and `.screens.<id>.title` are leaf copy on a node that
 * resolved, so they need no check of their own — the schema closes the leaf
 * vocabulary (`.strict()`), which is a shape concern, not a reference.
 * `.screens.<id>.description` (#22507) is judged against the screen itself:
 * the engine picks a translated body text only where the screen authors a
 * `config.description`, so a key over a screen that declares none is an
 * orphan, `translation-target-unknown`, the toasts' rule one level down. Its
 * `{{ }}` holes are the schema's to judge (`TranslationDataSchema`, the one
 * text-slot judge).
 *
 * `flows.<name>.refusals.<node_id>.message` (#22450) is judged the same way one
 * level down: the node id must name an `end` node declaring
 * `outcome: 'refused'`, at any depth (the same `walkFlowNodes` universe). A
 * completed `end`, a node of another type and an id the flow does not declare
 * are each an orphan, with its own diagnosis. The message's `{{ }}` holes are
 * the schema's to judge (`TranslationDataSchema`, the one text-slot judge).
 *
 * `flows.<name>.notices.<node_id>.message` (#28251) is judged the same way:
 * the node id must name a `save_notice` node, at any depth. A node of another
 * type and an id the flow does not declare are each an orphan.
 *
 * `flows.<name>.approvals.<node_id>.label` is judged the same way: the node id
 * must name an `approval` node (`APPROVAL_NODE_TYPE`), at any depth. A node of
 * another type and an id the flow does not declare are each an orphan, with
 * its own diagnosis — a `screen` node pointed at its `screens.<node_id>.title`.
 * Under it, `groups.<group>` must name a group the node's request can show by
 * its written text (`approvalGroupsOf`).
 * The reverse slip, a `screens` or `refusals` key written over an approval
 * node, is pointed at `approvals.<node_id>.label` rather than told only that
 * the node is not a screen.
 *
 * `flows.<name>.nodes.<node_id>.label` (ruling 7076440876) is judged against
 * every other node: the id must name a node of the flow, at any depth, that is
 * neither a `screen` nor an `approval`. Those two already carry their label
 * under their own key, so a `nodes` key over one is pointed at
 * `screens.<node_id>.title` or `approvals.<node_id>.label`, and a `screens` or
 * `approvals` key written over any other node is pointed at
 * `nodes.<node_id>.label`. An id the flow does not declare is an orphan.
 *
 * `hooks.<name>.refusals.<CODE>.message` (#26170) is judged against the hook's
 * refusal catalogue: the hook must be one the stack defines (or a sibling
 * package's, through the artifact carrier), and the code one its `refusals`
 * declares — the body runner reads the key for a declared code and nothing
 * else. An unknown hook and an undeclared code are each an orphan. So is
 * (#34374) a `hooks.<name>.texts.<key>` key over a text the hook's `texts`
 * does not declare: `ctx.text` reads the key for a declared text only.
 *
 * `flows.<name>.successMessage` / `.errorMessage` (#22507), the terminal
 * toasts, are judged against the flow itself: `translateFlow` overlays a toast
 * only where the flow AUTHORS one, so a translated toast over a flow that
 * declares none is an orphan, `translation-target-unknown` like the rest.
 * `…fields.<field_name>.options.<value>` (#22507) is judged against that
 * screen field's own `options[]`, each read as text by spec's
 * `flowScreenFieldOptionKey` — the key `translateFlow` looks up — at the
 * `translation-option-key-unknown` warning severity and with the
 * label-versus-value diagnosis every option map here gets.
 *
 * ── Picklists: the list face (#23566) ────────────────────────────────────
 *
 * `picklists.<name>` resolves against `Picklist.name` (`data/picklist.zod.ts`),
 * and `picklists.<name>.options.<value>` against that list's option values plus
 * every `picklistExtensions[]` entry's for it — the set `lookupPicklistOption`
 * is asked for. Each verdict is the field twin's: an orphan list is
 * `translation-target-unknown` (`error`), a mis-keyed option
 * `translation-option-key-unknown` (`warning`). A list this stack only EXTENDS,
 * declared by no package of it, is skipped wholly — rung 2b below, for a list.
 * The list's own leaves, `label` and `description`, are the schema's (strict)
 * and are not judged here: `translatePicklist` applies each to the served list
 * whether or not the source authors one, so neither can be an orphan.
 *
 * ── Positions, permission sets and queues: the security catalog ──────────
 *
 * `positions.<name>` resolves against `Position.name`, `permissions.<name>`
 * against `PermissionSet.name` and `queues.<name>` against `Queue.name` — the
 * names `translatePosition` / `translatePermissionSet` / `translateQueue` look
 * a served document up by. A name no package of
 * this stack declares is an orphan, `translation-target-unknown` (`error`),
 * the picklist list face's verdict. The audience anchors (`everyone`, `guest`,
 * `AUDIENCE_ANCHOR_POSITIONS`) are positions the PLATFORM declares in every
 * environment, so a key naming one resolves and is never an orphan. Leaf keys
 * below the name are the schema's (`label` / `description`, strict).
 *
 * `capabilities.<name>` resolves against `CapabilityDeclaration.name`, the name
 * `translateCapability` looks a served capability up by, with the same verdict. The
 * platform's own capabilities are not declared by any package and the console
 * names them from its locale packs, so a key naming one is an orphan.
 *
 * `sharingRules.<name>` resolves against `SharingRule.name`, the name
 * `translateSharingRule` looks a served rule up by, with the same verdict. Every
 * installed package's translations are served as one table with no owner, so
 * this refusal is what keeps an app from renaming a rule that another package
 * or the platform declares. A rule an organization authors is a
 * `sys_sharing_rule` row, and no key names one.
 *
 * `knowledgeSources.<name>` resolves against `KnowledgeSource.name`, the name
 * `translateKnowledgeSource` looks a served source up by, with the same verdict.
 *
 * ── Reports ──────────────────────────────────────────────────────────────
 *
 * `reports.<name>` resolves against `Report.name`, the name `translateReport`
 * looks a served report up by, with the same verdict: a name no package of
 * this stack declares is an orphan, `translation-target-unknown` (`error`).
 * Leaf keys below the name are the schema's: `label` / `description`, and a
 * joined report's `blocks.<block_name>.label` / `.description` by the block's
 * `name` (strict).
 *
 * ── Doc books ────────────────────────────────────────────────────────────
 *
 * `books.<name>` resolves against `Book.name`, the name `translateBook` looks
 * a served book up by, and `books.<name>.groups.<key>` against that book's
 * group `key`s (#26690). A book no package declares, or a group key the book
 * does not declare, is an orphan, `translation-target-unknown` (`error`). The
 * implicit per-package book (`deriveImplicitPackageBook`: named by the package
 * id, one group keyed `all`) is what the tree serves where a package authors
 * no book of that name, so its keys resolve too.
 *
 * `packages.<manifest id>` (#37993) is judged in `validate-translation-package-keys.ts`, at `warning`.
 *
 * ── Import mappings ──────────────────────────────────────────────────────
 *
 * `mappings.<name>` resolves against `Mapping.name`, the name
 * `translateMapping` looks a served mapping up by, with the reports verdict:
 * a name no package of this stack declares is an orphan,
 * `translation-target-unknown` (`error`). The one leaf key below the name is
 * the schema's `label` (strict).
 *
 * ── Cross-package objects ────────────────────────────────────────────────
 *
 * A stack legitimately translates objects it does not define — `sys_user`'s
 * labels are exactly the kind of thing an app localizes. Resolution follows the
 * §4 ladder of the assessment, with the field-level S3 rule intact:
 *
 *   1. own object — or one a SIBLING       → check its fields/views/actions/
 *      package of the same artifact          sections/tabs, PLUS whatever an
 *      declares, which the per-package       `objectExtensions[]` entry merges
 *      leg reads through `packages[]`        into it (#18441)
 *      (#19064)
 *   2. platform object in the registry     → skip WHOLLY (we cannot see its
 *                                             fields, so we cannot judge them)
 *   2b. an `objectExtensions[]` target      → skip WHOLLY, for rung 2's reason:
 *       this stack does NOT define            the owner's field set is not
 *                                             visible from here (#18441)
 *   3. platform-prefixed, not in registry  → warn on the object key only
 *   4. unresolved, unprefixed              → warn on the object key only
 *
 * Apps take rung 2 the same way: an `apps.<name>` key for a platform app a
 * stock runtime serves (`PLATFORM_PROVIDED_APP_NAMES`: Setup, Account) that
 * this stack does not declare resolves, and its navigation subtree is skipped
 * WHOLLY, because the runtime folds the key over the served app while its
 * items come from whichever capability plugins the deployment composes.
 *
 * ── Contributed surfaces: what a package translates without declaring ────
 *
 * A package contributes into metadata another package owns through two
 * DECLARED surfaces, and ships the labels for what it contributed. Neither
 * contribution enters the target's own authored collection — the runtime folds
 * them on every read — so a universe built from the authored collections alone
 * calls every one of those locale keys an orphan, at `error`, with a remedy
 * (`or drop it`) that deletes a translation the runtime honours. Both are
 * therefore folded into the universe:
 *
 *   | surface                        | what it makes addressable          |
 *   |--------------------------------|------------------------------------|
 *   | `manifest.navigationContributions` | the contributed items' ids, under the target app — including an app this stack only contributes into and does not declare (#18442) |
 *   | `objectExtensions[]`           | the fields and validation rules it merges into the target object (#18441) |
 *
 * ── The artifact reach is not object-only (#19349) ───────────────────────
 *
 * Rung 1's `packages[]` reach is the same reach EVERY metadata collection this
 * rule judges needs, for the same reason: on the per-package leg
 * `stack.<collection>` holds one package's declarations, so a package
 * translating what a sibling of the same artifact declares was reported as an
 * orphan while the runtime resolved the key. {@link artifactProvidedRecords}
 * is the one reader of that carrier, and every collection it may be asked for
 * is a key whose `COMPOSE_KEY_DISPOSITIONS` disposition puts it inside an
 * ADR-0130 D4 entry's assembled body: `objects` (#19064) plus `views`,
 * `pages`, `actions`, `apps`, `dashboards` and `flows` (#19349),
 * `positions`, `permissions`, `capabilities`, `sharingRules`, `queues`, `knowledgeSources`, `reports`, `books`, and `mappings`.
 *
 * ⚠️ `apps` reads BOTH that carrier and `navigationContributions`, and they
 * answer different questions — what a sibling DECLARES, and what this package
 * CONTRIBUTES. #18442 added the second alone, which left an app addressable
 * only where this package contributed into it; the first is what makes a
 * sibling's own navigation ids addressable and keeps the contributed-only
 * diagnosis for the case it was written for — an app owned outside the
 * artifact.
 *
 * ⛔ Each fold widens what a key may RESOLVE against and nothing else: a name
 * no declaration and no contribution carries is still an orphan and still
 * errors, on the per-package leg exactly as on the union one. See
 * {@link contributedNavItemsByApp} and the object-extension note above
 * {@link artifactProvidedRecords} for the fold facts each rests on, and this rule's test file for the lit controls.
 *
 * ── At the metadata save door (#38623) ───────────────────────────────────
 *
 * A `translation` item saved over the metadata API (Studio, REST `/meta`, an
 * MCP/AI author) reaches this rule through the runtime publish gate, which
 * hands it a per-write snapshot: the written item as `translations[0]`, beside
 * the live `objects` / `permissions` / `books` / `datasets`
 * (`RuntimeStackContext`) and, when the host states them, the served `apps`
 * (#38649), and nothing else. {@link TranslationReferenceOptions.runtimeWriteType}
 * `translation` is that reading, and it changes three things:
 *
 *  1. **The entry is an ITEM, not a bundle.** `TranslationItemSchema` is one
 *     bundle entry plus its `locale`, so the entry is read as
 *     `{ [item.locale]: item }` and its paths carry no locale segment
 *     (`translations[0].objects.<o>.fields.<f>`). An entry with no `locale`
 *     is judged as nothing, never as a bundle.
 *  2. **Only the families the snapshot can answer are judged**:
 *     `objects.<name>` (and only when the gate did NOT narrow `objects` to a
 *     package closure: the i18n layer is process-wide, so a translation may
 *     name an object outside the written package's closure),
 *     `objects.<name>.fields.<field>` with its `options` (only for a field that
 *     declares them inline: a picklist-bound field's served options are not in
 *     the snapshot), `._validations`, `._milestones` and `permissions.<name>`.
 *     [#38649] `apps.<name>` and `apps.<name>.navigation.<id>` are judged
 *     too, exactly when the snapshot carries `apps`: the gate puts the
 *     environment's SERVED apps there on a `translation` write whose host
 *     stated them (registry plus stored rows, every navigation contribution
 *     folded in, the `GET /meta/app` answer), so a platform app the
 *     deployment serves resolves and one it does not serve is an orphan
 *     there, as nothing reads its key. Without `apps` the family is skipped.
 *     Every other family resolves into a collection the snapshot does not
 *     carry — views, pages, forms, stack-level actions, dashboards, flows,
 *     hooks, picklists, positions, capabilities, sharingRules, queues, knowledgeSources, reports, mappings, books (whose implicit
 *     per-package book is named by a package id the snapshot never sees) —
 *     and is skipped wholly. Measured on `examples/app-showcase`'s bundle:
 *     the full rule on that snapshot reports 85 orphans the whole stack does
 *     not; the judged families report 0 of 287 keys. ⛔ Never widen this set
 *     without carrying the collection the family resolves into.
 *  3. **Every finding is a `warning`.** The door reports it on the save and
 *     publish answer (`advisories`) and never refuses: a published item that
 *     names a key an upgrade removed must still load and save. `os validate`
 *     keeps `error` for the same key.
 */

import { AUDIENCE_ANCHOR_POSITIONS, expandViewContainer } from '@objectstack/spec';
import { APPROVAL_NODE_TYPE, flowScreenFieldOptionKey, isFlowTextEnvelopeShaped } from '@objectstack/spec/automation';
import {
  FLOW_TERMINAL_MESSAGE_KEYS,
  deriveImplicitPackageBook,
  PAGE_FORM_COMPONENT_TYPE,
  PLATFORM_PROVIDED_APP_NAMES,
  PAGE_TABS_COMPONENT_TYPE,
  hasPlatformObjectPrefix,
  isPlatformProvidedObjectName,
  pageTabItemKey,
  walkAddressedPageComponents,
} from '@objectstack/spec/system';
import { isRecordPageBuiltinTab, relatedListNameCovers } from '@objectstack/spec/data';
import { walkFlowNodes } from './flow-walk.js';
import { objectExtensionsByTarget, packagesOf, recordsOf, suggestName } from './object-graph.js';
import {
  addOwnerRelatedLists,
  emptyRelatedListTitles,
  foldRelatedListExtensions,
  type RelatedListTitles,
} from './related-list-titles.js';
import { walkPageComponents } from './page-walk.js';
import { checkTranslationPackageKeys, declaredPackageIds } from './validate-translation-package-keys.js';
import { SYSTEM_FIELDS } from './system-fields.js';
import { withoutTopLevelContext } from './top-level-context.js';
import { viewObjectName } from './view-walk.js';
import { approvalGroupsOf } from './approval-groups.js';

/**
 * The `FlowNode.type` a `flows.<name>.screens.*` key addresses.
 *
 * A local const, the same way `i18n-resolver.ts` keeps its own `SCREEN_NODE_TYPE`
 * beside the resolver that reads it: `'screen'` is a member of the open
 * `FlowNodeAction` seed set (ADR-0018 removed the enum gate on `FlowNode.type`),
 * and neither that enum nor `FLOW_BUILTIN_NODE_TYPES` exposes "the screen one"
 * by name to import.
 */
const SCREEN_NODE_TYPE = 'screen';

/**
 * [#22450] The node a `flows.<name>.refusals.*` key addresses: an `end` node
 * declaring `outcome: 'refused'` (`EndConfigSchema`). Local consts for
 * {@link SCREEN_NODE_TYPE}'s reason — `end` is a structural node type and
 * `'refused'` a member of the schema's `outcome` enum, neither exported by name.
 */
const END_NODE_TYPE = 'end';

/**
 * [#28251] The node a `flows.<name>.notices.*` key addresses: a `save_notice`
 * node (`SaveNoticeConfigSchema`). A local const for {@link SCREEN_NODE_TYPE}'s
 * reason.
 */
const SAVE_NOTICE_NODE_TYPE = 'save_notice';

/**
 * [ruling 6913660232] The nodes a `flows.<name>.records.*` key addresses: a
 * `create_record` / `update_record` node, whose `fields` values the author may
 * MARK as text. Local consts for {@link SCREEN_NODE_TYPE}'s reason.
 */
const RECORD_WRITE_NODE_TYPES: ReadonlySet<string> = new Set(['create_record', 'update_record']);

/**
 * The component a misplaced `components.<id>.items` key most often sits on: a
 * `page:accordion` declares `items[].label` too, but its panels carry no
 * author-settable identity (the renderer derives `panel-<index>`), so the
 * verdict points at the inline locale map rather than at a key. A local
 * const for {@link SCREEN_NODE_TYPE}'s reason.
 */
const PAGE_ACCORDION_COMPONENT_TYPE = 'page:accordion';
const REFUSED_OUTCOME = 'refused';
/**
 * The one group key of the implicit per-package book, read off the spec's own
 * synthesis so the two cannot drift (#26690).
 */
const IMPLICIT_BOOK_GROUP_KEY = deriveImplicitPackageBook('_').groups[0].key;

export const TRANSLATION_TARGET_UNKNOWN = 'translation-target-unknown';
export const TRANSLATION_OPTION_KEY_UNKNOWN = 'translation-option-key-unknown';

export type TranslationRefSeverity = 'warning' | 'error';

/**
 * The severity every `translation-target-unknown` finding carries.
 *
 * Declared once so the two sites that raise the rule cannot drift apart, and so
 * the rule's gating claim is readable as a value rather than inferred from two
 * scattered string literals.
 */
const TRANSLATION_TARGET_UNKNOWN_SEVERITY = 'error' as const;

export interface TranslationRefFinding {
  /**
   * `error` for `translation-target-unknown` (an orphan key resolves to nothing
   * and gates the run), `warning` for `translation-option-key-unknown` (a
   * mis-keyed option resolves to nothing but names something real). See the
   * module's Severity note.
   */
  severity: TranslationRefSeverity;
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `locale "zh-CN" · object "crm_lead"`. */
  where: string;
  /** Config path, e.g. `translations[0]["zh-CN"].objects.crm_lead.fields.campaign`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

/**
 * How the rule reads the stack it is handed — the two
 * `ReferenceIntegrityRunOptions` fields it reads, so the suite hands its run
 * context straight through.
 */
export interface TranslationReferenceOptions {
  /**
   * The write type the runtime publish gate is judging
   * (`AuthoringRuleContext.runtimeWriteType`). `translation` is the save-door
   * reading: `translations[]` holds the written ITEM, only the families the
   * per-write snapshot can answer are judged, and every finding is a `warning`
   * (see the module's "At the metadata save door" note). Any other value, or
   * absent (the CLI commands), runs the whole rule at its own severities.
   */
  runtimeWriteType?: string;
  /**
   * The closure the gate narrowed `objects` to, stated exactly when it did
   * (`AuthoringRuleContext.packageScope`). Present at the save door, an object
   * name the snapshot does not carry may exist outside the closure, so it is
   * not judged. Read only on a `translation` write.
   */
  packageScope?: unknown;
}

/** [#38623] The groups the save door judges; see the module's save-door note. */
const DOOR_JUDGED_GROUPS: ReadonlySet<string> = new Set(['objects', 'permissions']);
/**
 * [#38649] The group the save door judges only when the snapshot carries the
 * environment's served apps (`stack.apps` present): the gate puts them there on
 * a `translation` write whose host stated them, and nowhere else.
 */
const DOOR_SERVED_APPS_GROUP = 'apps';
/** [#38623] The sub-keys of `objects.<name>` the save door judges. */
const DOOR_JUDGED_OBJECT_KEYS: ReadonlySet<string> = new Set(['fields', '_validations', '_milestones']);

/**
 * [#38623] One locale's data reduced to the families the save door judges:
 * `objects.<name>.(fields | _validations | _milestones)` and `permissions`,
 * and [#38649] `apps` when `judgeApps` (the snapshot carries the served apps).
 * Every other group and object sub-key is dropped, so no rung below reads it.
 */
function doorJudgedSubset(data: AnyRec, judgeApps: boolean): AnyRec {
  const out: AnyRec = {};
  if (judgeApps && DOOR_SERVED_APPS_GROUP in data) out[DOOR_SERVED_APPS_GROUP] = data[DOOR_SERVED_APPS_GROUP];
  for (const group of DOOR_JUDGED_GROUPS) {
    if (!(group in data)) continue;
    if (group !== 'objects') {
      out[group] = data[group];
      continue;
    }
    const objects: AnyRec = {};
    for (const [objectName, node] of Object.entries(asRecord(data.objects))) {
      if (!isRec(node)) continue;
      const kept: AnyRec = {};
      for (const key of DOOR_JUDGED_OBJECT_KEYS) if (key in node) kept[key] = node[key];
      objects[objectName] = kept;
    }
    out.objects = objects;
  }
  return out;
}

type AnyRec = Record<string, unknown>;

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * Add a validation rule's own `name` to the universe, then recurse into a
 * `conditional` rule's `then` / `otherwise` branch — each branch is itself a
 * full rule (with its own `name`, and possibly its own nested branches), and
 * mirrors the recursion `evaluateRule` performs at runtime (commit de3c52beb). See the
 * call site in {@link buildUniverse} for why the wrapper's own name is kept
 * too, even though `then` / `otherwise` are what a caller actually reads.
 */
function collectValidationRuleNames(rule: AnyRec, validations: Set<string>): void {
  const ruleName = strName(rule.name);
  if (ruleName) validations.add(ruleName);
  if (isRec(rule.then)) collectValidationRuleNames(rule.then, validations);
  if (isRec(rule.otherwise)) collectValidationRuleNames(rule.otherwise, validations);
}

/**
 * "Did you mean?" over the known names — a namespace pass the shared helper
 * cannot see, falling back to `suggestName`'s containment/edit-distance
 * budget.
 *
 * A stack prefixes its object names (`todo_task`, `crm_lead`), and the orphan
 * key is routinely the bare noun the author had in mind (`task`). That is 5
 * edits from `todo_task` — far outside the typo bound, and exactly the case
 * where the suggestion is most useful — so a candidate that differs only by a
 * snake_case namespace segment is offered before falling back to the shared
 * helper. Rule-local knowledge (the namespace-segment shape), not the shared
 * helper's business.
 */
function suggest(target: string, known: Iterable<string>): string {
  const names = [...known];
  const segmentMatch = names.find(
    (candidate) => candidate.endsWith(`_${target}`) || candidate.startsWith(`${target}_`),
  );
  if (segmentMatch) return ` Did you mean "${segmentMatch}"?`;
  return suggestName(target, names);
}

/** At most `max` names, sorted, for the "known values are …" tail of a hint. */
function listNames(names: Iterable<string>, max = 12): string {
  const all = [...names].sort();
  if (all.length === 0) return '';
  const shown = all.slice(0, max).join(', ');
  return all.length > max ? `${shown}, … (${all.length} total)` : shown;
}

/**
 * Fields a bundle may translate without reading as orphans: the package-shared
 * registry-injected columns (`system-fields.ts`, #4330) plus three exemptions
 * this rule has carried since it landed — `_id` and `space` are legacy
 * physical spellings older bundles still key, and `name` is an ordinary
 * authored field on most objects. None of the three is a system column in the
 * spec's sense, so they stay rule-local (see the shared module's note) instead
 * of widening every field-existence rule in the package.
 */
const IMPLICIT_FIELDS: ReadonlySet<string> = new Set([
  ...SYSTEM_FIELDS,
  '_id', 'name', 'space',
]);

/**
 * [ADR-0159 D8] The two `_views` tails that were a FORM's — `title` (its
 * heading) and `submitBehavior` (its thank-you panel). From protocol 19 a view
 * holds lists only, the translator reads a form's copy at `forms.<name>`, and
 * the translation schema refuses both tails under `_views`. Neither resolves
 * anything there, whatever the view.
 */
const FORM_ONLY_VIEW_TAILS: ReadonlySet<string> = new Set(['title', 'submitBehavior']);

/** Everything a bundle may legally name under one object. */
interface ObjectFacts {
  fields: Map<string, AnyRec>;
  views: Set<string>;
  actions: Map<string, AnyRec>;
  sections: Set<string>;
  /**
   * The `_sections.<section>.fields` keys — per section name, the `field` of
   * every entry object a FORM VIEW's section of that name declares. Those are
   * the entries whose `label` / `placeholder` / `helpText` `translateView`
   * overlays; a `fieldGroups` group or a `record:details` section contributes
   * a section name and no entry.
   */
  sectionEntries: Map<string, Set<string>>;
  /**
   * `_validations` names — the custom validation rules this object declares
   * (`objects[].validations[].name`, including a nested `conditional` rule's
   * `then` / `otherwise` branch — the branch is itself a full rule and is the
   * address `checkConditional` / `authoredRuleMessage` actually key on;
   * commit de3c52beb). `objects.<obj>._validations.<rule>.message` (#14253) is keyed by
   * that name, so a ghost here is a rule message that renders in the source
   * locale inside an otherwise translated refusal.
   */
  validations: Set<string>;
  /**
   * `_milestones` addresses — per watched `field`, the `value`s an
   * `activityMilestones` entry of this object fires on (#37524).
   * `objects.<obj>._milestones.<field>.<value>.summary` is keyed by that pair.
   */
  milestones: Map<string, Set<string>>;
  /**
   * `_tabs` names — the filter-preset tabs declared for this object, from
   * `page.interfaceConfig.userFilters.tabs[].name`. See {@link collectPageTabs}
   * for why that is the only carrier and how the object binding is resolved.
   */
  tabs: Set<string>;
  /**
   * `_relatedLists` — the object's record-page tab titles as the registry
   * serves them: the owner's `relatedLists`, then every list placement, then
   * the paired `.custom` arrangement (ADR-0146 D10), folded by the ONE fold
   * `os i18n extract` also reads ({@link foldRelatedListExtensions}). A key
   * resolves only over a list in its `labels`, the only entries
   * `translateObject` overlays `objects.<obj>._relatedLists.<list>.label`
   * onto; `names`, `hidden` and `stripped` are read only to say WHY a key
   * over any other list resolves nothing.
   */
  relatedListTitles: RelatedListTitles;
}

/** Everything a `flows.<name>.screens.<node_id>` key may legally name. */
interface ScreenFacts {
  /** `config.fields[].name` — the flat screen's declared inputs. */
  fields: Set<string>;
  /**
   * [#22507] Field name → that field's declared options, each value read as
   * text (`flowScreenFieldOptionKey`) — the keys a `…fields.<f>.options` map
   * may name — plus each label (lower-cased) → its value, for the
   * keyed-by-label diagnosis. Absent for a field that declares no `options`.
   */
  fieldOptions: Map<string, DeclaredOptions>;
  /**
   * `config.objectName` when this is an OBJECT-FORM screen. Its inputs are the
   * object's own create/edit form, not `config.fields`, so a field key here is
   * an orphan that belongs under `objects.<objectName>.fields.*` — the same
   * "say where it belongs" redirect a misfiled `globalActions` key gets.
   */
  objectName?: string;
  /**
   * [#22507] Whether the screen AUTHORS body text (`config.description`, a
   * non-empty string). The engine translates a screen's body text only where
   * the screen authors one, so a `…screens.<node_id>.description` key over a
   * screen without one resolves nothing.
   */
  hasDescription: boolean;
  /**
   * Whether the screen AUTHORS its own heading (`config.title`, a non-empty
   * string). Such a screen is titled apart from its label, so its label has a
   * key of its own, `…nodes.<node_id>.label`; an untitled screen's label IS
   * its heading, keyed `…screens.<node_id>.title`.
   */
  titled: boolean;
}

/** Everything a `flows.<name>.…` key may legally name under one flow. */
interface FlowFacts {
  /** Screen node id → that screen's facts. Keyed by `FlowNode.id`. */
  screens: Map<string, ScreenFacts>;
  /**
   * The ids of the `end` nodes declaring `outcome: 'refused'` (#22450) — the
   * nodes a `flows.<name>.refusals.<node_id>` key addresses. A completed `end`
   * renders no message, so a key over one is an orphan.
   */
  refusals: Set<string>;
  /**
   * [#28251] The ids of the `save_notice` nodes — the nodes a
   * `flows.<name>.notices.<node_id>` key addresses, at any depth.
   */
  notices: Set<string>;
  /**
   * [ruling 6913660232] Record-write node id → the fields whose value it
   * MARKS as text (a `{ dialect: 'template', source }` envelope) — the only
   * fields a `flows.<name>.records.<node_id>.fields.<field>` key translates.
   * Every `create_record` / `update_record` node is listed, marking none or not.
   */
  records: Map<string, Set<string>>;
  /**
   * The ids of the `approval` nodes — the nodes a
   * `flows.<name>.approvals.<node_id>` key addresses, at any depth — each with
   * the groups its approvers carry, the ones its `groups.<group>` key names.
   */
  approvals: Map<string, Set<string>>;
  /**
   * [#22507] The terminal toasts the flow AUTHORS (`successMessage` /
   * `errorMessage` declared as a string) — the only ones a
   * `flows.<name>.<key>` translation overlays.
   */
  messages: Set<string>;
  /**
   * Every NON-screen node id → its `type`. The `screens` group addresses screen
   * nodes only, so a key naming a real `decision` node is still an orphan — but
   * one whose diagnosis is "wrong node type", not "no such node".
   */
  otherNodes: Map<string, string>;
}

interface Universe {
  objects: Map<string, ObjectFacts>;
  /**
   * Every object an `objectExtensions[]` entry TARGETS (#18441) — the declared
   * cross-package field-injection surface, whether or not this stack also
   * defines the target. A target that IS defined here has its injected names
   * folded into {@link ObjectFacts} above; a target that is not is rung 2b of
   * the §4 ladder — see the object branch of {@link validateTranslationReferences}.
   */
  extended: Set<string>;
  /** App name → every navigation item id declared by that app. */
  apps: Map<string, Set<string>>;
  /**
   * The subset of {@link apps} this stack does NOT declare and only
   * CONTRIBUTES into (#18442). Only the diagnosis differs: an unresolved
   * navigation key under one of these is not "the app declares no such item"
   * — the app's own items are invisible from here — it is "this package
   * contributed no such item".
   */
  contributedOnlyApps: Set<string>;
  dashboards: Map<string, { widgets: Set<string>; actions: Set<string> }>;
  /**
   * [ADR-0159 D8] Authored `form` item name → its named sections → the `field`
   * of each entry object the section declares: what a
   * `forms.<name>.sections.<section>[.fields.<field>]` key may name.
   */
  forms: Map<string, Map<string, Set<string>>>;
  /** Flow name (`Flow.name`) → its screen nodes and their declared fields. */
  flows: Map<string, FlowFacts>;
  /**
   * [#26170] Hook name (`Hook.name`) → the codes its refusal catalogue
   * (`HookSchema.refusals`) declares — what a `hooks.<name>.refusals.<CODE>`
   * key may name. Empty for a hook that declares no catalogue.
   */
  /** [#26170] Each hook's declared refusal codes, and (#33214) each code's declared reasons. */
  hooks: Map<string, Map<string, Set<string>>>;
  /** [#34374] Each hook's declared text keys (`HookSchema.texts`) — what a `hooks.<name>.texts.<key>` key may name. */
  hookTexts: Map<string, Set<string>>;
  /** Object-less actions — the ones `globalActions.*` may name. */
  globalActions: Map<string, AnyRec>;
  /** Action name → owning object, so a misfiled `globalActions` key can say where it belongs. */
  actionOwners: Map<string, string>;
  /**
   * Picklist name (`Picklist.name`) → the option values a
   * `picklists.<name>.options.<key>` key may name: the declaration's own
   * `options`, plus every `picklistExtensions[]` entry that extends it (#23566).
   */
  picklists: Map<string, DeclaredOptions>;
  /**
   * Every picklist a `picklistExtensions[]` entry extends that NO package of
   * this stack declares — the list's owner sits outside, so its option set is
   * not visible from here and the `picklists.<name>` subtree is skipped wholly,
   * rung 2b of the object ladder applied to a list (#23566).
   */
  extendedPicklists: Set<string>;
  /** Position names (`Position.name`) a `positions.<name>` key may name, the audience anchors included. */
  positions: Set<string>;
  /** Permission-set names (`PermissionSet.name`) a `permissions.<name>` key may name. */
  permissionSets: Set<string>;
  /** Declared capability names (`CapabilityDeclaration.name`) a `capabilities.<name>` key may name. */
  capabilities: Set<string>;
  /** Declared sharing-rule names (`SharingRule.name`) a `sharingRules.<name>` key may name. */
  sharingRules: Set<string>;
  /** Declared queue names (`Queue.name`) a `queues.<name>` key may name. */
  queues: Set<string>;
  /** Knowledge-source names (`KnowledgeSource.name`) a `knowledgeSources.<name>` key may name. */
  knowledgeSources: Set<string>;
  /** Report names (`Report.name`) a `reports.<name>` key may name. */
  reports: Set<string>;
  /** Import-mapping names (`Mapping.name`) a `mappings.<name>` key may name. */
  mappings: Set<string>;
  /**
   * Book name (`Book.name`) → the group `key`s a `books.<name>.groups.<key>`
   * key may name; the implicit per-package book included (#26690).
   */
  books: Map<string, Set<string>>;
  /**
   * Page name (`Page.name`) → every component id the page ADDRESSES
   * (`pages.<page>.components.<id>`), with that component's type and, for a
   * `page:tabs`, the item `value`s a `components.<id>.items.<value>` key may
   * name. Built on spec's `walkAddressedPageComponents`, the walk
   * `translatePage` itself runs, so an id here is the component the resolver
   * reads the entry for.
   */
  pages: Map<string, Map<string, PageComponentFacts>>;
}

/** What the `items` and `submitBehavior` checks know about one addressed page component. */
interface PageComponentFacts {
  type: string | undefined;
  /** The `page:tabs` item `value`s (`pageTabItemKey`); empty for any other type. */
  tabValues: Set<string>;
}

function emptyFacts(): ObjectFacts {
  return {
    fields: new Map(),
    views: new Set(),
    actions: new Map(),
    sections: new Set(),
    sectionEntries: new Map(),
    validations: new Set(),
    milestones: new Map(),
    tabs: new Set(),
    relatedListTitles: emptyRelatedListTitles(),
  };
}

/**
 * Register everything ONE view record contributes: the `_views` names it makes
 * legal, and the `_sections` names it declares itself when it is a bare form
 * view — each under the object that container actually binds. A form is a
 * `forms:` item ([ADR-0159 D9]); its sections are registered where the stack's
 * forms are read, not here.
 *
 * Two things about the real shape make this more than "read `view.name`", and
 * both were learned from the HotCRM corpus (~18k lines of shipped metadata),
 * where a first pass reported ~40 correct keys as orphans:
 *
 *  1. A view record is a CONTAINER, not a view. The default list sits at
 *     `list`; the named tabs at `listViews.<key>`.
 *  2. The object binding lives INSIDE the container (`list.data.object`), not
 *     at the record root. A record-level lookup alone resolves to nothing on
 *     the canonical shape, which silently drops the whole record — a rule that
 *     then reports every view key the app ships.
 *
 * NOWHERE here is the author's inner `name` a `_views` key. This rule used to
 * read it on the named branches too ("authors write either", from the HotCRM
 * corpus) — but the composer constructs every named entry's runtime identity
 * from the MAP KEY alone and ignores `name` entirely, so an inner `name` that
 * diverges from its map key is a key the runtime never resolves, and #5164
 * (ruled 2026-08-06: canonical = the runtime identity's bare key) applies to
 * the named branches exactly as it applies to the default `list` (#6422).
 * Every `_views` key therefore comes from the composer: the default list's
 * via {@link defaultListViewKey}, the named entries' via {@link namedViewKeys}
 * — asked, never re-derived. See those functions for the composer facts that
 * live there and nowhere else (collision renames included: `listViews.default`
 * beside a default `list` is registered under the renamed key, because the
 * rename IS the registry key — the map key it was written under resolves to
 * the OTHER view).
 *
 * Every section anchor feeds ONE collector ({@link addFormSections}): the list
 * of anchors is a list of call sites, not copies of a loop that can drift
 * apart one at a time.
 */
/**
 * Register the `_sections` names one form-ish container declares, under the
 * object it binds to.
 *
 * Form sections carry an OPTIONAL `name` that exists purely for the
 * `_sections` lookup (`ui/view.zod.ts`: "Stable section identifier for i18n
 * lookup"). A section without one cannot be translated at all, so it
 * contributes nothing here. A `form` item (ADR-0159) and a bare form view
 * both feed it: `translateForm` reads a form item's section headings at
 * `objects.<object>._sections.<name>`.
 */
function addFormSections(container: AnyRec, binding: string | undefined, factsFor: (objectName: string) => ObjectFacts): void {
  if (!binding) return;
  for (const section of recordsOf(container.sections)) {
    const sectionName = strName(section.name);
    if (!sectionName) continue;
    const facts = factsFor(binding);
    facts.sections.add(sectionName);
    // A section's entry objects are the `_sections.<name>.fields` keys; a
    // bare field-name entry authors no copy, so it addresses nothing.
    let entries = facts.sectionEntries.get(sectionName);
    if (!entries) facts.sectionEntries.set(sectionName, (entries = new Set()));
    for (const entry of recordsOf(section.fields)) {
      const field = strName(entry.field);
      if (field) entries.add(field);
    }
  }
}

function collectViewRecord(view: AnyRec, factsFor: (objectName: string) => ObjectFacts): void {
  const recordObject = viewObjectName(view);
  const bindingOf = (container: AnyRec): string | undefined =>
    viewObjectName(container) ?? recordObject;

  const addView = (objectName: string | undefined, name: string | undefined) => {
    if (objectName && name) factsFor(objectName).views.add(name);
  };
  const addSections = (container: AnyRec, binding: string | undefined) =>
    addFormSections(container, binding, factsFor);

  const listBinding = isRec(view.list) ? bindingOf(view.list) : undefined;
  if (isRec(view.list)) addView(listBinding, defaultListViewKey(listBinding, view));
  // [ADR-0159 D7] A `viewKind: 'form'` item is a retired shape: it is no view
  // a `_views` key can address.
  if (view.viewKind !== 'form') addView(recordObject ?? listBinding, strName(view.name));

  const named = namedViewKeys(view);
  const container = view.listViews;
  if (isRec(container)) {
    let at = 0;
    for (const sub of Object.values(container)) {
      // Advance in lockstep with the composer: it makes an item for every
      // object-typed value (arrays included), so the index moves for each.
      if (!sub || typeof sub !== 'object') continue;
      const registryKey = named[at++];
      if (!isRec(sub)) continue;
      const binding = bindingOf(sub) ?? listBinding;
      addView(binding, registryKey);
      addSections(sub, binding);
    }
  }

  // [ADR-0159 D7] The container's `form` and `formViews` are retired slots the
  // parse refuses: no `_views` key and no section is registered from either.
  // The forms an app authors are `forms:` items, registered with the stack's
  // forms.

  addSections(view, recordObject ?? listBinding);
}

/**
 * Register the `_tabs` names ONE page contributes — its filter-preset tab bar,
 * `interfaceConfig.userFilters.tabs[].name`, under the object those presets
 * filter.
 *
 * Three shape facts, each asked of the code that already owns it rather than
 * re-derived here — this is the third reader of one surface, and the leg is
 * only correct while all three agree:
 *
 *  1. **`ViewTabSchema` has two carriers and only one is live.**
 *     `UserFiltersSchema.tabs` (the page-only preset bar, ADR-0047) is drawn by
 *     objectui's `TabFilters` off a page's `interfaceConfig`; `ListViewSchema.tabs`
 *     ("multi-tab view interface") has no renderer in either repo.
 *     `translateInterfaceTabs` (`spec/src/system/i18n-resolver.ts`) covers the
 *     live carrier and stops there, so a `_tabs` key is resolvable only against
 *     this one. Registering the ListView carrier here would make legal a key
 *     nothing resolves — the mirror image of the orphan this rule reports, and
 *     the failure that made `_views.form` a non-key (#5164).
 *  2. **The object comes from `interfaceConfig.source` first, then the page's
 *     own `object`.** That is the order `translateInterfaceTabs` resolves in and
 *     the order `walkObjectTabs` (`packages/lint/src/i18n-walk.ts`)
 *     scaffolds in — the "component's own binding first" discipline `_sections`
 *     follows. A page-level lookup alone would file the presets of every
 *     `source`-bound list page under the wrong object, reporting correct keys.
 *  3. **One tab name may be authored on several pages over the same object** — a
 *     shared "urgent" preset — which is why the fact set is per object rather
 *     than per page. `walkObjectTabs` de-duplicates through an index because it
 *     must emit each key exactly once; a `Set` is the same de-duplication with
 *     nothing left to choose between two authorings.
 *
 * ⚠️ Source-authored pages (`kind: 'html' | 'react'`) are NOT skipped
 * here, deliberately, even though {@link walkPageComponents} skips them. That
 * skip exists because such a page's `regions` are a derived cache the `source`
 * wins over; `interfaceConfig` is authored metadata at the page root, and both
 * the resolver and the extractor read it without regard to `kind`. Skipping it
 * would leave a tab bar whose keys this rule reports as orphans while the
 * runtime resolves them.
 */
function collectPageTabs(page: AnyRec, factsFor: (objectName: string) => ObjectFacts): void {
  const cfg = isRec(page.interfaceConfig) ? page.interfaceConfig : undefined;
  if (!cfg) return;
  const userFilters = isRec(cfg.userFilters) ? cfg.userFilters : undefined;
  if (!userFilters) return;

  const objectName = strName(cfg.source) ?? strName(page.object);
  if (!objectName) return;

  for (const tab of recordsOf(userFilters.tabs)) {
    const tabName = strName(tab.name);
    if (tabName) factsFor(objectName).tabs.add(tabName);
  }
}

/**
 * The bare `_views` key the RUNTIME assigns to a container's default `list` —
 * the only key a bundle can legally spell for that view.
 *
 * Asked of the composer (`expandViewContainer`, `spec/src/ui/view.zod.ts`)
 * rather than re-derived here. This rule used to read `view.list.name` and
 * register nothing when the author wrote none, while the composer named that
 * very same view `<object>.default` — so a container declaring only a default
 * `list` produced a registry entry keyed `default` and a lint fact set that
 * knew no such view. The CLI i18n walker demanded `_views.default.label`
 * (commit b3c1f3cd5, leg 1) and this rule called the key an orphan, in ONE `os lint` run:
 * six instances on the showcase, and no author action could make both green.
 * Ruled 2026-08-06 (#5164): canonical = the runtime identity's bare key.
 * Leg 1's `defaultListViewKey` in `packages/lint/src/i18n-walk.ts` is
 * this function's twin — deliberately, both are thin readers of the composer
 * rather than a third and fourth derivation of the key.
 *
 * Three facts live in the composer and nowhere else, all load-bearing here:
 *
 *  1. a nameless default list is keyed **`default`** (never `list`), and a
 *     named one keeps the author's `list.name`;
 *  2. a default list whose STRUCTURE merely restates a `listViews` entry is
 *     **collapsed into that entry** and has no key of its own — the
 *     `examples/app-crm` shape. The surviving `listViews` key is returned (the
 *     `listViews` loop registers it anyway, so the set is unchanged), and the
 *     collapsed-away `list.name` correctly stops being a legal key: nothing
 *     resolves it;
 *  3. a key renamed by a collision (`default` → `default_2`, when another view
 *     already claimed `default`) is returned as renamed, because the rename is
 *     the registry key too.
 *
 * Returns `undefined` when the record declares no default `list`, or when no
 * object binding resolved — the caller cannot file a fact without one.
 */
function defaultListViewKey(object: string | undefined, container: AnyRec): string | undefined {
  if (!object || !isRec(container.list)) return undefined;
  const item = expandViewContainer(object, container).find(
    (i) => i.viewKind === 'list' && i.isDefault,
  );
  if (!item) return undefined;
  const prefix = `${object}.`;
  return item.name.startsWith(prefix) ? item.name.slice(prefix.length) : item.name;
}

/**
 * The bare `_views` keys the RUNTIME assigns to a container's NAMED list
 * views — `listViews.<key>` — in authoring order.
 *
 * {@link defaultListViewKey}'s sibling, and a thin reader of the same composer
 * (#6422, the named-branch limb of the #5164 ruling): the composer constructs
 * each named entry's identity from the MAP KEY alone — the inner `name` is
 * ignored — and renames on collision (`<object>.default` already claimed by
 * the default `list` ⇒ `listViews.default` is registered under a renamed
 * key). Both facts live in the composer and nowhere else, so
 * both are asked of it, never re-derived. The rename matters even though the
 * view-ref lint makes collisions a hard error: this rule must agree with the
 * registry, not with another rule staying strict — under a collision the map
 * key spelled by the author resolves to the OTHER view, and the renamed key is
 * the one the bundle must spell.
 *
 * Alignment with the composer is positional and rests on two documented facts
 * of `expandViewContainerWithDiagnostics`: each family expands its named map's
 * entries FIRST (defaults are appended after), and it makes an item for every
 * object-typed value in the map, in `Object.entries` order. So the first N
 * items of a family are the named entries, index-aligned with the map.
 *
 * The object passed to the composer is a fixed probe: every identity it
 * assigns is `${object}.${key}` with the SAME object, so the bare key —
 * renames included — does not depend on it, and a container whose entries bind
 * different objects still gets each key filed under its own entry's binding by
 * the caller.
 */
function namedViewKeys(container: AnyRec): Array<string | undefined> {
  const object = 'probe';
  const prefix = `${object}.`;
  const bare = (name: string) => (name.startsWith(prefix) ? name.slice(prefix.length) : name);
  const listCount = isRec(container.listViews)
    ? Object.values(container.listViews).filter((e) => !!e && typeof e === 'object').length
    : 0;
  if (!listCount) return [];
  // The whole container goes to the composer, as the registry expands it, so
  // a rename it makes is the rename the registry makes; only the list keys
  // are read back.
  return expandViewContainer(object, container)
    .filter((i) => i.viewKind === 'list')
    .slice(0, listCount)
    .map((i) => bare(i.name));
}

/**
 * Declared select options for a field, or `undefined` when the field declares
 * none at all. Handles the canonical `{value,label}[]` shape plus the two
 * legacy shapes the extractor also tolerates (bare `string[]`, and a
 * `value → label` record).
 */
/** A declared option set: the values an option map may be keyed by, and label (lower-cased) → value. */
interface DeclaredOptions {
  values: Set<string>;
  byLabel: Map<string, string>;
}

/**
 * [#22507] A SCREEN field's declared options, each value read as text by
 * spec's `flowScreenFieldOptionKey` — the key `translateFlow` looks a label up
 * by. Unlike an object field's ({@link readOptions}), a screen field's
 * `value` is `z.unknown()`, so `1` and `true` are real values here, addressed
 * as `"1"` and `"true"`. `undefined` when the field declares no options array.
 */
function readScreenFieldOptions(field: AnyRec): DeclaredOptions | undefined {
  if (!Array.isArray(field.options)) return undefined;
  const values = new Set<string>();
  const byLabel = new Map<string, string>();
  for (const opt of field.options) {
    if (!isRec(opt)) continue;
    const value = flowScreenFieldOptionKey(opt.value);
    values.add(value);
    const label = strName(opt.label);
    if (label) byLabel.set(label.toLowerCase(), value);
  }
  return values.size > 0 ? { values, byLabel } : undefined;
}

function readOptions(field: AnyRec): DeclaredOptions | undefined {
  const raw = field.options;
  const values = new Set<string>();
  const byLabel = new Map<string, string>();
  if (Array.isArray(raw)) {
    for (const opt of raw) {
      if (typeof opt === 'string') {
        values.add(opt);
        continue;
      }
      if (!isRec(opt)) continue;
      const value = strName(opt.value);
      if (!value) continue;
      values.add(value);
      const label = strName(opt.label);
      if (label) byLabel.set(label.toLowerCase(), value);
    }
  } else if (isRec(raw)) {
    for (const [value, label] of Object.entries(raw)) {
      values.add(value);
      if (typeof label === 'string' && label.length > 0) byLabel.set(label.toLowerCase(), value);
    }
  } else {
    return undefined;
  }
  return values.size > 0 ? { values, byLabel } : undefined;
}

/**
 * Target app name → every `navigationContributions[].items` array aimed at it
 * (ADR-0029 D7, #18203).
 *
 * ## Why the universe has to include these at all
 *
 * A package injects nav items into an app it does not own by declaring
 * `manifest.navigationContributions`. Those items never enter the target app's
 * authored `navigation` array — the runtime merges them on every read
 * (`SchemaRegistry.applyNavContributions`, which `GET /api/v1/meta/app` reaches
 * through the protocol). So a universe built from the authored array alone
 * calls every locale key for a contributed item an orphan, and this rule's
 * remedy for an orphan is `or drop it` — which deletes a translation the
 * runtime honours. Measured on `objectstack-ai/hotcrm` `be11c07`: five
 * contributed items, 15 findings across three non-default locales, while the
 * app endpoint returned all five with those very labels resolved.
 *
 * ## Why this reads the declaration and does not re-run the runtime's fold
 *
 * ⛔ `applyNavContributions` is NOT imported, and not because it is awkward to
 * reach: `@objectstack/lint` depends on `@objectstack/spec` and never on a
 * runtime (this package's own `description`), and that fold is a method on
 * `@objectstack/objectql`'s `SchemaRegistry`. `os build` reaches the engine
 * lazily for the *group* question (`cli/src/utils/nav-contribution-groups.ts`),
 * whose own header records why that check could not be a lint rule.
 *
 * The reason a union is nevertheless FAITHFUL here, rather than a second
 * implementation free to drift, is a property of the fold: it pushes the items
 * in EVERY branch. A `group` that resolves receives them; a `group` that names
 * nothing gets a `nav_contribution_group_missing` diagnostic and the items are
 * appended at the app top level; an omitted `group` appends at the top level
 * too (`NavigationContributionSchema`'s header states the same). The fold
 * chooses WHERE an item lands and never WHETHER — so the set of addressable
 * ids is invariant under it, and the only question this rule asks is whether an
 * id is in that set. Reproducing the placement would pull a runtime in to
 * compute a set the placement cannot change. The three placements are pinned
 * side by side in this rule's test file so the invariant cannot quietly stop
 * being true.
 *
 * ## Which two carriers are read, and why both
 *
 * Contributions reach a stack in hand in exactly two shapes, and `os build`
 * runs the rule table over both of them (`compile.ts` step 3b / 3b-ii):
 *
 *   1. `packages[].manifest.…` — the ADR-0130 D4 artifact entry, whose body
 *      half is the assembled package body. Read with the same reach
 *      `validateObjectReferences`' `artifactProvidedObjectNames` uses (#16611),
 *      because it answers the same question: what does THIS ARTIFACT provide,
 *      beyond the collections the stack in hand carries at its top level. It is
 *      the shape the per-package leg needs — the app's owner declares no
 *      contribution of its own, so without this its stack sees none.
 *   2. `manifest.…` — the stack's own `StackSchema.manifest`, which is where a
 *      single-`defineStack` project's contributions live. `os validate` judges
 *      only the union stack, so reading the artifact form alone would leave the
 *      fast inner-loop command reporting the false positive the build no longer
 *      does.
 *
 * ⚠️ Both are read unconditionally, which is a deliberate difference from
 * `collectNavGroupInputs`, whose top-level manifest is read ONLY when there is
 * no `packages[]`. That either/or exists to stop a DIAGNOSTIC being emitted
 * twice for one mis-aim, since composition also picks a singular top-level
 * `manifest` that is a copy of one package's. The output here is set
 * membership, where a duplicate is free and a miss is the defect being fixed.
 *
 * ⛔ What this cannot see, stated rather than implied: contributions registered
 * IMPERATIVELY by plugin code (`engine.registerAppNavContribution` from a
 * plugin's `init`) are not metadata and no static rule can read them. That is
 * the population `packages/cli/scripts/check-app-nav-i18n.mjs` has to BOOT a
 * composition to judge — see its header. A key for one of those is still
 * reported here.
 */
function contributedNavItemsByApp(stack: AnyRec): Map<string, unknown[]> {
  const byApp = new Map<string, unknown[]>();
  const add = (contributions: unknown) => {
    for (const contribution of recordsOf(contributions)) {
      const targetApp = strName(contribution.app);
      // A contribution names ONE target app. Items aimed elsewhere must not
      // become addressable here, or one widening would silence every app in
      // the artifact at once.
      if (!targetApp) continue;
      const items = byApp.get(targetApp) ?? [];
      items.push(contribution.items);
      byApp.set(targetApp, items);
    }
  };
  add(isRec(stack.manifest) ? stack.manifest.navigationContributions : undefined);
  for (const entry of packagesOf(stack)) {
    const body = entry.manifest;
    if (!isRec(body)) continue;
    add(body.navigationContributions);
  }
  return byApp;
}

/*
 * ## Object extensions in the universe (#18441)
 *
 * ## Why the universe has to include these at all
 *
 * A package adds fields to an object ANOTHER package owns by declaring
 * `objectExtensions: [{ extend: '<target>', fields: { … } }]` — the declared
 * cross-package field-injection surface, canonical target key `extend`
 * (`ObjectExtensionSchema`, `aliases: { object|objectName|target|name|extends
 * → extend }`). Those fields never enter the target's own `fields`
 * declaration: `ObjectQL.registerApp` registers the extension as its own
 * layer (`registerObject(extDef, id, undefined, 'extend', priority)`) and the
 * registry merges the layers. So a universe built from `stack.objects` alone
 * reports the locale key for a CORRECTLY injected field as an orphan, at
 * `error`, in the same words as a real typo — measured on the probe stack of
 * #18441: `objects: [crm_lead { name }]` + `objectExtensions: [{ extend:
 * 'crm_lead', fields: { sla_tier } }]` yielded one `error` at
 * `translations[0]["zh-CN"].objects.crm_lead.fields.sla_tier` advising the
 * author to "Point the key at a declared field, or drop it", byte-identical to
 * the finding a genuinely undeclared `zzz_gone` produced on the same stack.
 *
 * ## Which rungs an extension can actually reach — measured, not assumed
 *
 * `ObjectExtensionSchema` is a `strictObject`, so the fold surface is EXACTLY
 * its declared keys: `extend`, `priority`, `fields`, `validations`, `indexes`,
 * `label`, `pluralLabel`, `description`, and the arrangement keys the base's
 * paired `.custom` package writes, `fieldGroups` and `relatedLists`
 * (ADR-0146 D10), and `place`, which positions the items the extension brings.
 * Everything else is refused BY NAME at the extension level
 * with authoring guidance (`actions`, `listViews`, `hooks` carry their own
 * `guidance` text; `views`, `sections` and `tabs` fall to the shared
 * unknown-key refusal). Measured against the schema rather than read off the
 * merge: each of those six produced an extension-level `unrecognized_keys`
 * issue, while `fields`, `validations` and `fieldGroups` parsed.
 *
 * ⇒ FOUR of this rule's rungs are reachable through an extension:
 * `objects.<obj>.fields.*`, `objects.<obj>._validations.*`,
 * `objects.<obj>._sections.*` for the groups a `.custom` arrangement brings
 * (`fieldGroups[].key` is the section anchor, ADR-0085) or a group placement
 * in `place` adds (`place[].group.key`, #40925), and
 * `objects.<obj>._relatedLists.*` for a labelled tab entry it brings: an
 * object-form entry of a `.custom` arrangement's `relatedLists` that is not
 * `hidden`, or a list placement in `place` (spliced, where the target declares
 * `relatedLists`, into the served target and into the packaged base the read
 * compares with, `getPackagedObjectBase`), each titling a tab of
 * the served target by its `list`. `indexes` is not translatable; `label` / `pluralLabel` /
 * `description` are leaf copy on an object that already resolved, and this
 * rule checks no leaf. ⛔ Do not grow this fold to `_views` / `_tabs` /
 * `_actions` "for symmetry": an extension cannot contribute any of them, so a
 * key there is an orphan exactly as it was, and widening those rungs would
 * silence real ones.
 *
 * ## Read through the package's one fold (#30471)
 *
 * The entries come from `objectExtensionsByTarget` in `object-graph.ts`, the
 * fold every field-path rule of this package reads, which carries each
 * entry's `fields` and `validations`. It reads extensions as the registry
 * registers them: with `packages[]`, every body's `objectExtensions` (the
 * per-package leg's own entries arrive in its `packages[]` entry too, so the
 * top level is not read beside them); without it, the stack's own. ONE entry
 * per package per target: a later entry of a package replaces its earlier
 * one whole, so a key addressing a field or rule only the replaced entry adds
 * is an orphan, as the registry serves it. This file kept its own fold until
 * then (top level plus every body, every entry kept), because the shared fold
 * did not carry validation rules.
 *
 * ⛔ What this cannot see, stated rather than implied: fields injected
 * IMPERATIVELY by plugin code are not metadata and no static rule can read
 * them — the same bound {@link contributedNavItemsByApp} records for
 * contributions registered from a plugin's `init`.
 */


/**
 * Every RECORD of one metadata collection that an entry of `packages[]`
 * declares — what THIS ARTIFACT provides, beyond the collection the stack in
 * hand carries at its top level (#19064 for `objects`, #19349 for the rest).
 *
 * ## Which collections may be asked for, and why that is mechanical
 *
 * Exactly the keys whose `COMPOSE_KEY_DISPOSITIONS` disposition is one of
 * `ASSEMBLED_PACKAGE_BODY_DISPOSITIONS` (`concat`, `objects`, `functions`) —
 * that membership IS what puts a key inside an ADR-0130 D4 entry's assembled
 * body, so it is the same proof the object-extension fold rests on one
 * collection over rather than a fresh assumption per rung. `objects` carries
 * disposition `objects`; `views`, `pages`, `actions`, `apps`, `dashboards` and
 * `flows` each carry `concat`.
 *
 * ⛔ There is no `stack.manifest.<collection>` form to read beside this one:
 * all of them are STACK collections, not manifest keys — the asymmetry
 * {@link contributedNavItemsByApp} is the counter-example to, since
 * `navigationContributions` IS a manifest key and so has both carriers.
 *
 * ## Why this rung needs the reach at all
 *
 * `os build` runs the rule table per PACKAGE as well as over the union
 * (`compile.ts` step 3b-ii): each package body is handed over as its own stack,
 * with the artifact's own `packages[]` beside it as resolution context
 * (`packageBodyAsStack`, #16611). On that leg `stack.objects` therefore holds
 * ONE package's objects, and a bundle key naming an object a SIBLING package of
 * the same artifact declares resolved against nothing — reported at `error` as
 * a name "which no object in this stack defines", carrying the remedy that
 * deletes a translation the runtime resolves. ADR-0130 makes the release
 * artifact the co-ownership boundary, so that miss is the RUN's blind spot and
 * not the author's mistake.
 *
 * ## The same carrier and the same reach as #16611 — ⛔ not the same return
 *
 * `validateObjectReferences`' `artifactProvidedObjectNames` reads this exact
 * carrier for the same question, and this file's header already declared that
 * reach for this rung while the rung read `stack.objects` alone. What the
 * sibling rule needs back is a NAME set, because its question is whether a
 * reference resolves. This universe is keyed by FACTS — the fields, options,
 * views, sections and rules a key may address beneath `objects.<name>` — so the
 * records are returned whole and folded by {@link buildUniverse}'s own
 * collector. ⛔ A name-only fold would resolve the object key and then judge
 * the owner's own field keys against an EMPTY fact set, reporting every one of
 * them as an orphan: the same false positive one level up, which is the mistake
 * the object-extension note above records for a target it cannot see.
 *
 * ⇒ And because the sibling's declaration IS readable here, this is NOT rung
 * 2b. The subtree stays judged, against the sibling's own fields and rules, so
 * a typo under a sibling's object is still an `error` and the per-package leg
 * reaches the same verdict the union leg does.
 *
 * Read from the ADR-0130 D4 entry shape (`{ manifest: <assembled body> }`,
 * `ArtifactPackageSchema`). An entry with no readable body contributes nothing
 * — a segment reference carries no manifest content, and inventing a name for
 * it would be the one mistake this context must not make, since a name in here
 * SILENCES the ladder.
 *
 * ⛔ Nothing else is read off the entry, and there is no `stack.manifest` form
 * beside it: `objects` is a STACK collection, not a manifest key — the same
 * asymmetry the object-extension fold has one collection over, and
 * the reason the single-`defineStack` shape is untouched by this fold.
 */
function artifactProvidedRecords(stack: AnyRec, collection: string): AnyRec[] {
  const provided: AnyRec[] = [];
  for (const entry of packagesOf(stack)) {
    const body = entry.manifest;
    if (!isRec(body)) continue;
    provided.push(...recordsOf(body[collection]));
  }
  return provided;
}

/**
 * Collect every name a translation bundle may resolve against. Built once per
 * run: the same universe answers all bundles and all locales.
 */
function buildUniverse(stack: AnyRec): Universe {
  const objects = new Map<string, ObjectFacts>();
  const factsFor = (name: string): ObjectFacts => {
    let facts = objects.get(name);
    if (!facts) {
      facts = emptyFacts();
      objects.set(name, facts);
    }
    return facts;
  };

  // ── Objects: fields, embedded actions/views, fieldGroups (the `_sections` anchor) ──
  //
  // One collector for both sources below. `ownDeclaration` marks the stack in
  // hand's own `objects`; the artifact fold that follows passes `false`, and
  // only the two VALUE-carrying maps read it — see that fold for why the
  // declaration this leg is JUDGING keeps the slot.
  const collectObjectRecord = (obj: AnyRec, { ownDeclaration }: { ownDeclaration: boolean }) => {
    const objectName = strName(obj.name);
    if (!objectName) return;
    const facts = factsFor(objectName);

    for (const field of recordsOf(obj.fields)) {
      const fieldName = strName(field.name);
      if (!fieldName) continue;
      if (!ownDeclaration && facts.fields.has(fieldName)) continue;
      facts.fields.set(fieldName, field);
    }
    for (const action of recordsOf(obj.actions)) {
      const actionName = strName(action.name);
      if (!actionName) continue;
      if (!ownDeclaration && facts.actions.has(actionName)) continue;
      facts.actions.set(actionName, action);
    }
    // An object can carry views directly, including the `objects[].listViews`
    // container the chart rule also walks. `{ ...view, object: objectName }`
    // pins the binding: an embedded view inherits its owner, and nothing here
    // depends on the container repeating it.
    for (const view of recordsOf(obj.views)) {
      collectViewRecord({ ...view, object: strName(view.object) ?? objectName }, factsFor);
    }
    collectViewRecord({ object: objectName, listViews: obj.listViews }, factsFor);
    // ADR-0085: `fieldGroups[].key` is the i18n anchor for `_sections`.
    for (const group of recordsOf(obj.fieldGroups)) {
      const key = strName(group.key) ?? strName(group.name);
      if (key) facts.sections.add(key);
    }
    // #14253: `_validations.<rule>` is keyed by the rule's own `name`. A rule
    // without a name has no key and is not registered — the resolver cannot
    // address it either, so nothing is lost by skipping it here.
    // Commit de3c52beb: a `conditional` rule's `then` / `otherwise` branch is itself a
    // full rule, and its `name` — not the wrapper's — is the address
    // `checkConditional` delegates to and `authoredRuleMessage` keys on (see
    // `packages/objectql/src/validation/rule-validator.ts`). A flat walk over
    // `obj.validations` never sees a branch name, so a legitimate bundle
    // entry for one was reported as an orphan. Descend into `then` /
    // `otherwise`, mirroring `evaluateRule`'s recursion (a branch may itself
    // be a nested `conditional`, so depth is unbounded); the wrapper's own
    // name stays in the universe too — its message is structurally
    // unreachable at runtime, but #14518 keeps a bundle entry for it
    // deliberately so the bundle mirrors the declared rule set 1:1.
    for (const rule of recordsOf(obj.validations)) {
      collectValidationRuleNames(rule, facts.validations);
    }
    // #37524: `_milestones.<field>.<value>` is keyed by the pair a milestone fires on.
    for (const milestone of recordsOf(obj.activityMilestones)) {
      const field = strName(milestone.field);
      const value = typeof milestone.value === 'string' && milestone.value.length > 0 ? milestone.value : undefined;
      if (!field || !value) continue;
      let values = facts.milestones.get(field);
      if (!values) facts.milestones.set(field, (values = new Set()));
      values.add(value);
    }
    // `_relatedLists.<list>` is keyed by an object-form `relatedLists` entry's
    // literal `list` (`object.field` is one key), and resolves only over an
    // entry that authors a `label`: `translateObject` overlays that label and
    // swaps nothing in for an entry without one.
    addOwnerRelatedLists(facts.relatedListTitles, obj.relatedLists);
  };

  for (const obj of recordsOf(stack.objects)) {
    collectObjectRecord(obj, { ownDeclaration: true });
  }

  // ── Artifact-provided objects: what a SIBLING package of the same artifact
  //    declares, which the per-package leg sees nowhere else (#19064) ──
  //
  // Folded through the SAME collector as the declaration loop above, because
  // the two answer one question — what may a key address under this name — and
  // a second walk here would be free to disagree with that one about which
  // carriers anchor `_sections` or how a `conditional` rule nests.
  //
  // Read AFTER the declaration loop, and `ownDeclaration: false` is what makes
  // the order load-bearing: where both declare the same field or action name,
  // the record this leg is JUDGING keeps the slot. Which layer's `options` a
  // merged field ends up carrying is the registry's precedence question
  // (`priority`), and `checkOptionKeys` is the only consumer of the stored
  // definition here — re-deriving that precedence to feed it would be a second
  // opinion on it. The NAME is addressable either way, which is all this
  // universe answers — the same decision the extension fold below takes.
  for (const obj of artifactProvidedRecords(stack, 'objects')) {
    collectObjectRecord(obj, { ownDeclaration: false });
  }

  // ── Object extensions: the fields and validation rules a package MERGES
  //    into an object another package owns (#18441) ──
  //
  // Folded AFTER the declaration loop above, into the facts it built, so the
  // two layers answer one question: is this name addressable at all. Only the
  // two rungs an extension can reach are folded — see the object-extension
  // note above `artifactProvidedRecords` for the measured surface, and ⛔ do
  // not add the others.
  //
  // A target this stack does NOT define gets no entry here: inventing one
  // would resolve the object key and then judge its fields against the
  // INJECTED set alone, reporting the owner's own field keys as orphans —
  // which is the false positive this fold exists to remove, moved one level
  // up. Those targets are rung 2b of the §4 ladder instead (skipped wholly,
  // for rung 2's reason), and `extended` below is what the object branch asks.
  // ⚠️ A target a SIBLING package of the artifact declares is NOT one of
  // them any more: the fold above gives that target real facts, so an
  // extension aimed at it lands in the owner's own field set rather than in
  // nothing (#19064).
  const extensionsByTarget = objectExtensionsByTarget(stack);
  const extended = new Set(extensionsByTarget.keys());
  for (const [target, extensions] of extensionsByTarget) {
    const facts = objects.get(target);
    if (!facts) continue;
    for (const extension of extensions) {
      for (const field of extension.fields) {
        const fieldName = strName(field.name);
        if (!fieldName) continue;
        // The object's OWN declaration keeps the slot. Which layer's
        // `options` a merged field ends up carrying is the registry's
        // precedence question (`priority`), and the only consumer of the
        // stored definition here is `checkOptionKeys` — re-deriving that
        // precedence to feed it would be a second opinion on it. The NAME is
        // addressable either way, which is all this universe answers.
        if (!facts.fields.has(fieldName)) facts.fields.set(fieldName, field);
      }
      // `_validations.<rule>` is keyed by the rule's own `name` (#14253), and
      // an extension's `validations[]` merge into the target's rule set — so
      // the same recursion the declaration loop uses, branches included.
      for (const rule of extension.validations) {
        collectValidationRuleNames(rule, facts.validations);
      }
      // [ADR-0146 D10] `_sections.<group>` is keyed by `fieldGroups[].key`
      // (ADR-0085), and the base's paired `.custom` package declares the
      // target's whole field arrangement in its extension: a group it brings
      // is a section anchor of the target, as the target's own groups are.
      for (const group of extension.fieldGroups) {
        const key = strName(group.key);
        if (key) facts.sections.add(key);
      }
      // [#40925] …and a group a `place` entry adds (`place[].group.key`) is
      // one too: the registry splices it into the served `fieldGroups`
      // (`registry-extension-placement.ts`) and the console titles it from
      // `_sections.<key>.label`. As for a list placement below, a placement
      // the registry does not apply (the target declares no `fieldGroups`,
      // or the key is the target's own) keeps its key accepted: this fold
      // does not judge placements, `validate-extension-placement.ts` does.
      for (const group of extension.placedGroups) {
        const key = strName(group.key);
        if (key) facts.sections.add(key);
      }
    }
    // `_relatedLists.<list>` is keyed by a labelled entry's `list`: a list
    // placement's `place` entry titles a tab of the target, and where the
    // target declares `relatedLists` the served target carries that entry,
    // which `translateObject` translates as it does the target's own (a
    // placed entry is part of the packaged base it is compared with,
    // `getPackagedObjectBase`). A placement on a target that declares none
    // is not applied, and its key is accepted here all the same: this fold
    // does not read whether the target declares the list. [#36595] The
    // `.custom` arrangement (ADR-0146 D10) is applied after every placement,
    // as the registry applies it (`registry-custom-arrangement.ts`), each of
    // its entries replacing every entry it covers. [#37622] One fold for this
    // rule and for `os i18n extract` / `os i18n check` (`i18n-walk.ts`).
    foldRelatedListExtensions(facts.relatedListTitles, extensions);
  }

  // ── Stack-level views: `_views` names + form-section names ──
  //
  // …and the same collection as an entry of `packages[]` declares it (#19349).
  // ⛔ There is no name-only fold to weigh here: `views` has no bundle rung of
  // its own — a view record contributes FACTS under `objects.<name>` (`_views`,
  // and a form container's named `_sections`) — so the record is the only thing
  // carrying both the fact and the object it binds to.
  //
  // Folded through the SAME collector as the declaration loop, and no
  // precedence rule is needed: every fact a view contributes is a Set add, so
  // where the stack in hand and a sibling declare the same view name the two
  // adds are one add. (The two VALUE-carrying maps — fields and actions — are
  // where precedence has to be decided, and they are decided where they live.)
  for (const view of [...recordsOf(stack.views), ...artifactProvidedRecords(stack, 'views')]) {
    collectViewRecord(view, factsFor);
  }
  // [ADR-0159 card ②] A `form` item's named sections are `_sections` facts of
  // the object it binds to (its one `object`). Its own label, title and panel live in the `forms` family,
  // keyed by its name, so it contributes no `_views` fact.
  // [ADR-0159 D8] …and the form's own `forms.<name>.sections` node, read
  // before that default: the same sections and entries, keyed by the form.
  const forms = new Map<string, Map<string, Set<string>>>();
  for (const form of [...recordsOf(stack.forms), ...artifactProvidedRecords(stack, 'forms')]) {
    addFormSections(form, strName(form.object), factsFor);
    const formName = strName(form.name);
    if (!formName) continue;
    let sections = forms.get(formName);
    if (!sections) forms.set(formName, (sections = new Map()));
    for (const section of recordsOf(form.sections)) {
      const sectionName = strName(section.name);
      if (!sectionName) continue;
      let entries = sections.get(sectionName);
      if (!entries) sections.set(sectionName, (entries = new Set()));
      for (const entry of recordsOf(section.fields)) {
        const field = strName(entry.field);
        if (field) entries.add(field);
      }
    }
  }

  // ── Pages: `record:details` sections are the other `_sections` anchor, and
  //    `interfaceConfig.userFilters.tabs` is the ONE `_tabs` anchor ──
  //
  // …and, for the same reason and on the same carrier (#19349), the pages an
  // entry of `packages[]` declares. Like `views` this rung has no bundle key of
  // its own — a page contributes `_tabs` and `_sections` FACTS under the object
  // it binds to — so the record is again the only thing there is to fold, and
  // both anchors are Set adds that need no precedence rule.
  const collectPageRecord = (page: AnyRec) => {
    // Read off the page ROOT, before the component walk and independent of it:
    // `interfaceConfig` is not a component, and unlike `regions` it is authored
    // on source-authored pages too (see `collectPageTabs`).
    collectPageTabs(page, factsFor);
    // ⚠️ The walk's `path` label is spelled `''`, not an index: this loop reads
    // only `objectName` and the component's own `properties.sections`, so no
    // finding can carry it — and an index into a list that now spans two
    // sources would be a coordinate into nothing. `page-envelope-audit` calls
    // the walk the same way, for the same reason.
    for (const walked of walkPageComponents(page, '')) {
      if (!walked.objectName) continue;
      const props = isRec(walked.component.properties) ? walked.component.properties : undefined;
      if (!props) continue;
      for (const section of recordsOf(props.sections)) {
        const sectionName = strName(section.name);
        if (sectionName) factsFor(walked.objectName).sections.add(sectionName);
      }
    }
  };
  for (const page of recordsOf(stack.pages)) collectPageRecord(page);
  for (const page of artifactProvidedRecords(stack, 'pages')) collectPageRecord(page);

  // ── Pages: the components `pages.<page>.components.<id>` addresses, for the
  //    `page:tabs` item key (`components.<id>.items.<value>.label`) and the
  //    `object-form` panel key (`components.<id>.submitBehavior`) ──
  //
  // Walked with spec's `walkAddressedPageComponents`, NOT lint's
  // `walkPageComponents`: the key is read by `translatePage`, which runs that
  // walk (roots, descent, collision arbitration), so the component an id
  // names here is the one the resolver applies the entry to. Where both this
  // stack and a sibling package declare a page name, the declaration in hand
  // keeps the slot — the dashboards rung's `ownDeclaration` decision.
  const pages = new Map<string, Map<string, PageComponentFacts>>();
  const collectPageComponents = (page: AnyRec, { ownDeclaration }: { ownDeclaration: boolean }) => {
    const pageName = strName(page.name);
    if (!pageName) return;
    if (!ownDeclaration && pages.has(pageName)) return;
    const components = new Map<string, PageComponentFacts>();
    walkAddressedPageComponents(page as Parameters<typeof walkAddressedPageComponents>[0], (component, { id, addressed }) => {
      if (!addressed || id === undefined) return component;
      const tabValues = new Set<string>();
      if (component.type === PAGE_TABS_COMPONENT_TYPE && isRec(component.properties)) {
        for (const item of Array.isArray(component.properties.items) ? component.properties.items : []) {
          const value = pageTabItemKey(item);
          if (value !== undefined) tabValues.add(value);
        }
      }
      components.set(id, { type: strName(component.type), tabValues });
      return component;
    });
    pages.set(pageName, components);
  };
  for (const page of recordsOf(stack.pages)) collectPageComponents(page, { ownDeclaration: true });
  for (const page of artifactProvidedRecords(stack, 'pages')) collectPageComponents(page, { ownDeclaration: false });

  // ── Actions: object-bound ones join their object; the rest are global ──
  //
  // …from the stack in hand and from the artifact's other entries (#19349).
  //
  // ⛔ A name-only fold is wrong here for a reason peculiar to this rung: the
  // stored RECORD is itself read downstream — `checkActionEntry` judges
  // `params.<name>`, `outcomeMessages.<outcome>`, `resultDialog.fields.<path>`,
  // `preflight.fields.<path>`
  // and the dialog's own leaves off it — so folding a bare name would resolve
  // the action key and then report every one of those children as an orphan.
  //
  // ⚠️ And the OWNER is read from the record too, which is what keeps the
  // widening honest: an action a sibling binds to an object joins that object's
  // `_actions`, never `globalActions`. Registering a bound action globally
  // would make legal a key the resolver never reads — the mirror image of the
  // orphan this rule reports, and a false negative rather than a false positive.
  const globalActions = new Map<string, AnyRec>();
  const actionOwners = new Map<string, string>();
  // `ownDeclaration` carries #19064's decision one collection over: where both
  // the stack in hand and a sibling declare the same action name, the record
  // this leg is JUDGING keeps the slot, because `checkActionEntry` is the only
  // consumer of the stored definition and picking the other layer would be a
  // second opinion on the registry's precedence.
  const collectActionRecord = (action: AnyRec, { ownDeclaration }: { ownDeclaration: boolean }) => {
    const actionName = strName(action.name);
    if (!actionName) return;
    const owner = strName(action.objectName) ?? strName(action.object);
    if (owner) {
      const facts = factsFor(owner);
      if (!ownDeclaration && facts.actions.has(actionName)) return;
      facts.actions.set(actionName, action);
      actionOwners.set(actionName, owner);
    } else {
      if (!ownDeclaration && globalActions.has(actionName)) return;
      globalActions.set(actionName, action);
    }
  };
  for (const action of recordsOf(stack.actions)) collectActionRecord(action, { ownDeclaration: true });
  for (const action of artifactProvidedRecords(stack, 'actions')) {
    collectActionRecord(action, { ownDeclaration: false });
  }
  for (const [objectName, facts] of objects) {
    for (const actionName of facts.actions.keys()) {
      if (!actionOwners.has(actionName)) actionOwners.set(actionName, objectName);
    }
  }

  // ── Apps: navigation item ids (`apps.<app>.navigation.<id>.label`) ──
  const contributedNav = contributedNavItemsByApp(stack);
  const apps = new Map<string, Set<string>>();
  // One walker for both populations — a declared navigation tree and a
  // contributed one are the same shape, and the `into` parameter is what let
  // the contribution-only pass below reuse it instead of growing a second
  // copy that can disagree about `children`.
  const walkNav = (items: unknown, into: Set<string>) => {
    for (const item of recordsOf(items)) {
      const id = strName(item.id);
      if (id) into.add(id);
      if (item.children) walkNav(item.children, into);
    }
  };
  const collectAppRecord = (app: AnyRec) => {
    const appName = strName(app.name);
    if (!appName) return;
    const navIds = apps.get(appName) ?? new Set<string>();
    walkNav(app.navigation, navIds);
    for (const area of recordsOf(app.areas)) {
      const areaId = strName(area.id);
      if (areaId) navIds.add(areaId);
      walkNav(area.navigation, navIds);
    }
    // [#18203] …and everything CONTRIBUTED into this app, walked by the same
    // `walkNav` so a contributed subtree resolves exactly as a declared one
    // does. This is the population the runtime serves, not the authored array.
    for (const items of contributedNav.get(appName) ?? []) walkNav(items, navIds);
    apps.set(appName, navIds);
  };
  for (const app of recordsOf(stack.apps)) collectAppRecord(app);
  // [#19349] …and the apps an entry of `packages[]` declares.
  //
  // ⚠️ This is the half #18442 did NOT cover, and the distinction is the whole
  // point: that change reads `navigationContributions`, so an app became
  // addressable only where THIS package contributes into it. A sibling's
  // `apps[]` DECLARATION was invisible either way, which broke both halves —
  // with no contribution the app NAME was the orphan, and with one the name
  // resolved while the owner's own navigation ids were orphans.
  //
  // ⛔ Names alone would close only the first half and would then report every
  // id under a resolved app as an orphan, so the RECORD is folded and walked by
  // the same `walkNav`. Nav ids accumulate into one Set per app — the merge the
  // declaration loop already performs for two same-named entries — because at
  // runtime `apps` is a `concat` collection and every entry's items arrive.
  //
  // ⚠️ Order is load-bearing: this runs BEFORE the contributed-only pass below,
  // so an app a sibling declares is a DECLARED app here and never acquires the
  // `contributedOnly` diagnosis, whose remedy would send the author to a
  // package sitting in the same artifact.
  for (const app of artifactProvidedRecords(stack, 'apps')) collectAppRecord(app);

  // [#18442] …and every app this stack CONTRIBUTES into but does not declare.
  //
  // Declaring the target app is the OTHER package's job — that is what makes
  // `navigationContributions` a cross-package surface — so a contributor that
  // ships the labels for the items it contributed was told the app is one
  // "which this stack does not define", at `error`, with the remedy "Match the
  // key to an app's `name`, or drop it". Measured on the #18442 probe: the
  // per-package leg (`packageBodyAsStack(contributorBody, artifactPackages)`)
  // reported one such finding whether or not the app's OWNER was an entry of
  // the same artifact — the app rung `continue`s before the nav rung, so the
  // whole subtree went with it.
  //
  // ⛔ This is not a new resolution-context decision. The runtime's own
  // contribution diagnostic already took it, one field over and in the
  // opposite direction of severity: `checkNavContributionGroups` yields
  // NOTHING for a contribution whose target app is absent, because "a package
  // may legally contribute into an app shipped by a DIFFERENT artifact
  // installed separately" — reporting the absent-app case there "would refuse
  // the supported cross-artifact case at build time". A rule that fails the
  // run over the TRANSLATION of such a contribution refuses that same
  // supported case, through the one door the author cannot argue with.
  //
  // What stays judged: the nav rung. An id under one of these apps must be one
  // this stack contributes — the app's own entries are not visible from here
  // and are its owner's to translate — so a typo in a contributed id is still
  // an `error`, just diagnosed as "contributed no such item" rather than "the
  // app declares none".
  const contributedOnlyApps = new Set<string>();
  for (const [appName, itemArrays] of contributedNav) {
    if (apps.has(appName)) continue;
    const navIds = new Set<string>();
    for (const items of itemArrays) walkNav(items, navIds);
    apps.set(appName, navIds);
    contributedOnlyApps.add(appName);
  }

  // ── Dashboards: widget ids + header action urls ──
  //
  // …from the stack in hand and from the artifact's other entries (#19349).
  // ⛔ Names alone would resolve `dashboards.<name>` and then judge its widget
  // ids and header `actionUrl`s against an EMPTY set — the trap #19064 recorded
  // one collection over, moved one rung down — so the RECORD is folded and the
  // sub-rung derived from it exactly as for a declaration in hand.
  const dashboards = new Map<string, { widgets: Set<string>; actions: Set<string> }>();
  // `ownDeclaration`: where both declare the same dashboard name, the record
  // this leg is JUDGING keeps the slot (#19064's decision). ⛔ Not a union of
  // the two id sets — that would make a sibling's widget ids addressable under
  // a dashboard this package defines, which is a false negative.
  const collectDashboardRecord = (dash: AnyRec, { ownDeclaration }: { ownDeclaration: boolean }) => {
    const dashName = strName(dash.name);
    if (!dashName) return;
    if (!ownDeclaration && dashboards.has(dashName)) return;
    const widgets = new Set<string>();
    for (const widget of recordsOf(dash.widgets)) {
      const id = strName(widget.id) ?? strName(widget.name);
      if (id) widgets.add(id);
    }
    const actions = new Set<string>();
    const headerActions = [
      ...recordsOf(isRec(dash.header) ? dash.header.actions : undefined),
      ...recordsOf(dash.actions),
    ];
    for (const action of headerActions) {
      const key = strName(action.actionUrl) ?? strName(action.url) ?? strName(action.name);
      if (key) actions.add(key);
    }
    dashboards.set(dashName, { widgets, actions });
  };
  for (const dash of recordsOf(stack.dashboards)) collectDashboardRecord(dash, { ownDeclaration: true });
  for (const dash of artifactProvidedRecords(stack, 'dashboards')) {
    collectDashboardRecord(dash, { ownDeclaration: false });
  }

  // ── Flows: screen node ids + the field names each screen declares ──
  //
  // Nodes are collected through `walkFlowNodes`, NOT `flow.nodes` directly: a
  // screen inside an ADR-0031 region (`loop.config.body`,
  // `parallel.config.branches[].nodes`, `try_catch.config.try`/`.catch`) is a
  // real screen the runner pauses on and hands the client a `ScreenSpec.nodeId`
  // for, so its translation key resolves. Reading the flat array would leave
  // every nested screen out of the universe and report each of its keys as an
  // orphan — a false positive that now FAILS the run, which is exactly the
  // over-stating ADR-0072 D1 forbids, at the cost the gating severity sets.
  //
  // …from the stack in hand and from the artifact's other entries (#19349).
  // ⛔ Names alone would resolve `flows.<name>` and then report every screen
  // node id — and every `config.fields[].name` under one — as an orphan, the
  // same trap the dashboard rung records. And the record is what carries the
  // `otherNodes` reading too, which is a DIAGNOSIS rather than a resolution: a
  // name-only fold would lose the "declares it as a `<type>` node, not a
  // `screen`" message and fall back to the vaguer one.
  const flows = new Map<string, FlowFacts>();
  // `ownDeclaration`: the declaration this leg is JUDGING keeps the slot.
  const collectFlowRecord = (flow: AnyRec, { ownDeclaration }: { ownDeclaration: boolean }) => {
    const flowName = strName(flow.name);
    if (!flowName) return;
    if (!ownDeclaration && flows.has(flowName)) return;
    const screens = new Map<string, ScreenFacts>();
    const refusals = new Set<string>();
    const notices = new Set<string>();
    const records = new Map<string, Set<string>>();
    const approvals = new Map<string, Set<string>>();
    const otherNodes = new Map<string, string>();
    const messages = new Set<string>(FLOW_TERMINAL_MESSAGE_KEYS.filter((key) => typeof flow[key] === 'string'));
    for (const { node } of walkFlowNodes(flow, '')) {
      const nodeId = strName(node.id);
      if (!nodeId) continue;
      const nodeType = strName(node.type);
      if (nodeType !== SCREEN_NODE_TYPE) {
        if (nodeType && !otherNodes.has(nodeId)) otherNodes.set(nodeId, nodeType);
        // [#22450] A refusing `end`, at any depth: the engine reads the
        // translated message of whichever `end` the run reaches.
        if (nodeType === END_NODE_TYPE && isRec(node.config) && node.config.outcome === REFUSED_OUTCOME) {
          refusals.add(nodeId);
        }
        if (nodeType === APPROVAL_NODE_TYPE) approvals.set(nodeId, approvalGroupsOf(node.config));
        if (nodeType === SAVE_NOTICE_NODE_TYPE) notices.add(nodeId);
        if (nodeType && RECORD_WRITE_NODE_TYPES.has(nodeType) && !records.has(nodeId)) {
          const marked = new Set<string>();
          const fields = isRec(node.config) ? asRecord(node.config.fields) : {};
          for (const [fieldName, value] of Object.entries(fields)) {
            if (isFlowTextEnvelopeShaped(value)) marked.add(fieldName);
          }
          records.set(nodeId, marked);
        }
        continue;
      }
      const config = isRec(node.config) ? node.config : undefined;
      const fields = new Set<string>();
      const fieldOptions = new Map<string, DeclaredOptions>();
      for (const field of recordsOf(config?.fields)) {
        const name = strName(field.name);
        if (!name) continue;
        fields.add(name);
        const options = readScreenFieldOptions(field);
        if (options) fieldOptions.set(name, options);
      }
      screens.set(nodeId, {
        fields,
        fieldOptions,
        objectName: strName(config?.objectName),
        hasDescription: typeof config?.description === 'string' && config.description.length > 0,
        titled: typeof config?.title === 'string' && config.title.length > 0,
      });
    }
    flows.set(flowName, { screens, refusals, notices, records, approvals, messages, otherNodes });
  };
  for (const flow of recordsOf(stack.flows)) collectFlowRecord(flow, { ownDeclaration: true });
  for (const flow of artifactProvidedRecords(stack, 'flows')) {
    collectFlowRecord(flow, { ownDeclaration: false });
  }

  // ── Hooks: the refusal codes `hooks.<name>.refusals.<CODE>` may name (#26170) ──
  //
  // The hook runtime reads `hooks.<hook>.refusals.<CODE>.message` for a code the
  // hook's catalogue declares, and (#33214) `….<CODE>.reasons.<REASON>.message`
  // for a reason that code declares, so the universe is each hook's declared
  // codes and each code's declared reasons. `hooks` carries disposition `concat`
  // in `COMPOSE_KEY_DISPOSITIONS`, so a sibling package's hooks are read through
  // the artifact carrier; the declaration this leg is JUDGING keeps the slot,
  // the flows' decision.
  const hooks = new Map<string, Map<string, Set<string>>>();
  const hookTexts = new Map<string, Set<string>>();
  const collectHookRecord = (hook: AnyRec, { ownDeclaration }: { ownDeclaration: boolean }) => {
    const hookName = strName(hook.name);
    if (!hookName) return;
    if (!ownDeclaration && hooks.has(hookName)) return;
    const codes = new Map<string, Set<string>>();
    for (const [code, entry] of Object.entries(asRecord(hook.refusals))) {
      codes.set(code, new Set(Object.keys(asRecord(isRec(entry) ? entry.reasons : undefined))));
    }
    hooks.set(hookName, codes);
    // [#34374] The text keys `hooks.<name>.texts.<key>` may name.
    hookTexts.set(hookName, new Set(Object.keys(asRecord(hook.texts))));
  };
  for (const hook of recordsOf(stack.hooks)) collectHookRecord(hook, { ownDeclaration: true });
  for (const hook of artifactProvidedRecords(stack, 'hooks')) {
    collectHookRecord(hook, { ownDeclaration: false });
  }

  // ── Picklists: the option values `picklists.<name>.options.<key>` may name (#23566) ──
  //
  // The runtime reads this face through `lookupPicklistOption`
  // (`@objectstack/spec/system`, `i18n-resolver.ts`) with the list's name and
  // each SERVED option's value as text — for `translatePicklist` the list's own
  // options, for a picklist-bound field (`translateObject`) the options resolved
  // onto it, extensions included (`PicklistServedFieldSchema`). So the universe
  // is the declaration's `options` plus every extension's, the same set the
  // served field carries. `SelectOptionSchema.value` is a string, so
  // {@link readOptions} reads it exactly as the resolver's `String(value)` does.
  //
  // …from the stack in hand and from the artifact's other entries: both
  // `picklists` and `picklistExtensions` carry disposition `concat` in
  // `COMPOSE_KEY_DISPOSITIONS`, so both sit inside an ADR-0130 D4 entry's
  // assembled body — the proof every other fold here rests on. Where both
  // declare one list, the record this leg is JUDGING keeps the slot, the
  // dashboards' decision; the extensions are a union, the `objectExtensions`
  // fold's, because every one of them lands on the served list.
  const picklists = new Map<string, DeclaredOptions>();
  const collectPicklistRecord = (list: AnyRec, { ownDeclaration }: { ownDeclaration: boolean }) => {
    const listName = strName(list.name);
    if (!listName) return;
    if (!ownDeclaration && picklists.has(listName)) return;
    picklists.set(listName, readOptions(list) ?? { values: new Set(), byLabel: new Map() });
  };
  for (const list of recordsOf(stack.picklists)) collectPicklistRecord(list, { ownDeclaration: true });
  for (const list of artifactProvidedRecords(stack, 'picklists')) {
    collectPicklistRecord(list, { ownDeclaration: false });
  }
  const extendedPicklists = new Set<string>();
  const picklistExtensions = [
    ...recordsOf(stack.picklistExtensions),
    ...artifactProvidedRecords(stack, 'picklistExtensions'),
  ];
  for (const extension of picklistExtensions) {
    // An extension with no `extend` joins no list, so it makes nothing addressable.
    const target = strName(extension.extend);
    if (!target) continue;
    const declared = picklists.get(target);
    if (!declared) {
      extendedPicklists.add(target);
      continue;
    }
    const added = readOptions(extension);
    if (!added) continue;
    for (const value of added.values) declared.values.add(value);
    for (const [label, value] of added.byLabel) {
      if (!declared.byLabel.has(label)) declared.byLabel.set(label, value);
    }
  }

  // ── Security catalog: the names `positions.<name>` / `permissions.<name>` / `queues.<name>` may name ──
  //
  // All three carry disposition `concat` in `COMPOSE_KEY_DISPOSITIONS`, so a
  // sibling package's declarations are read through the artifact carrier like
  // every other collection here.
  const namesOf = (collection: string): Set<string> => {
    const names = new Set<string>();
    for (const record of [...recordsOf(stack[collection]), ...artifactProvidedRecords(stack, collection)]) {
      const name = strName(record.name);
      if (name) names.add(name);
    }
    return names;
  };
  const positions = namesOf('positions');
  for (const anchor of AUDIENCE_ANCHOR_POSITIONS) positions.add(anchor);
  const permissionSets = namesOf('permissions');
  // `capabilities` carries disposition `concat` too, so a sibling's capabilities resolve.
  const capabilities = namesOf('capabilities');
  // `sharingRules` carries disposition `concat` too, so a sibling's rules resolve.
  const sharingRules = namesOf('sharingRules');
  const queues = namesOf('queues');
  // `knowledgeSources` carries disposition `concat` too, so a sibling's sources resolve.
  const knowledgeSources = namesOf('knowledgeSources');
  // `reports` carries disposition `concat` too, so a sibling's reports resolve.
  const reports = namesOf('reports');
  // `mappings` carries disposition `concat` too, so a sibling's mappings resolve.
  const mappings = namesOf('mappings');

  // ── Doc books: the names `books.<name>` may name, and their group keys (#26690) ──
  //
  // `books` carries disposition `concat` too. A package's implicit book (named
  // by its id, one `all` group) is served wherever no book of that name is
  // authored, so its keys resolve as well.
  const books = new Map<string, Set<string>>();
  for (const record of [...recordsOf(stack.books), ...artifactProvidedRecords(stack, 'books')]) {
    const name = strName(record.name);
    if (!name) continue;
    const keys = books.get(name) ?? new Set<string>();
    for (const group of Array.isArray(record.groups) ? record.groups : []) {
      const key = isRec(group) ? strName(group.key) : undefined;
      if (key) keys.add(key);
    }
    books.set(name, keys);
  }
  const packageIds = [
    isRec(stack.manifest) ? strName(stack.manifest.id) : undefined,
    ...packagesOf(stack).map((entry) => (isRec(entry.manifest) ? strName(entry.manifest.id) : undefined)),
  ];
  for (const id of packageIds) {
    if (id && !books.has(id)) books.set(id, new Set([IMPLICIT_BOOK_GROUP_KEY]));
  }

  return {
    objects,
    extended,
    apps,
    contributedOnlyApps,
    dashboards,
    forms,
    flows,
    hooks,
    hookTexts,
    globalActions,
    actionOwners,
    picklists,
    extendedPicklists,
    positions,
    permissionSets,
    capabilities,
    sharingRules,
    queues,
    knowledgeSources,
    reports,
    mappings,
    books,
    pages,
  };
}

/** Quote a locale for the config path — BCP-47 tags carry `-`. */
function localePath(bundleIndex: number, locale: string): string {
  return `translations[${bundleIndex}]${memberPath(locale)}`;
}

/**
 * Validate every reference a translation bundle makes against the metadata it
 * claims to translate. Returns findings (empty = clean).
 */
export function validateTranslationReferences(
  stack: AnyRec,
  options: TranslationReferenceOptions = {},
): TranslationRefFinding[] {
  const findings: TranslationRefFinding[] = [];
  if (!isRec(stack)) return findings;
  const atSaveDoor = options.runtimeWriteType === 'translation';

  const bundles = Array.isArray(stack.translations) ? stack.translations : [];
  if (bundles.length === 0) return findings;

  const universe = buildUniverse(stack);
  const packagesOnly = withoutTopLevelContext(stack);
  const packagesUniverse = packagesOnly === stack ? universe : buildUniverse(packagesOnly);
  const packageIds = declaredPackageIds(stack);

  // [#22161] Every `translation-target-unknown` message below is one verdict
  // sentence (plus the nearest declared name, when there is one), and every
  // hint one remedy line: the declared names are not listed, since the
  // verdict's "Did you mean" already names the nearest. Why the resolver never
  // reads an orphan key, why it gates, and what each leg may name are
  // `os explain translation-target-unknown`.
  const orphan = (where: string, path: string, message: string, hint: string) => {
    findings.push({
      severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
      rule: TRANSLATION_TARGET_UNKNOWN,
      where,
      path,
      message,
      hint,
    });
  };

  for (let bi = 0; bi < bundles.length; bi++) {
    const bundle = bundles[bi];
    if (!isRec(bundle)) continue;

    // [#38623] At the save door the entry is one ITEM (its own `locale`), and
    // only the families the snapshot answers survive into the walk below.
    // [#38649] `apps` is one of them exactly when the snapshot carries the
    // served apps; a snapshot without them leaves the family unjudged.
    const localeEntries: Array<[string, unknown]> = atSaveDoor
      ? (typeof bundle.locale === 'string'
        ? [[bundle.locale, doorJudgedSubset(bundle, Array.isArray(stack.apps))]]
        : [])
      : Object.entries(bundle);
    for (const [locale, rawData] of localeEntries) {
      if (!isRec(rawData)) continue;
      const base = atSaveDoor ? `translations[${bi}]` : localePath(bi, locale);
      const inLocale = `locale "${locale}"`;

      // ── objects.<name>.… ──────────────────────────────────────────────
      for (const [objectName, rawNode] of Object.entries(asRecord(rawData.objects))) {
        if (!isRec(rawNode)) continue;
        const objPath = `${base}.objects.${objectName}`;
        const facts = universe.objects.get(objectName);

        // [#45158] Known to a package's run only through what the top level
        // gives it: a platform object, or one this package extends, is skipped
        // for the reasons below, as it is with no such entry.
        if (facts && !packagesUniverse.objects.has(objectName)
          && (isPlatformProvidedObjectName(objectName) || universe.extended.has(objectName))) continue;
        if (!facts) {
          // [#38623] Under a package closure the snapshot's objects are that
          // closure, and a translation may name an object outside it.
          if (atSaveDoor && options.packageScope !== undefined) continue;
          // Not this stack's object. Platform objects are translated by their
          // owning package but a stack may override them, so a registered
          // platform name is legitimate — and unreadable from here, which is
          // why the whole subtree is skipped rather than half-checked.
          if (isPlatformProvidedObjectName(objectName)) continue;
          // Rung 2b (#18441): an object this stack EXTENDS through the declared
          // `objectExtensions[]` surface without defining it — the ordinary
          // cross-package shape, since an extension exists precisely to reach
          // an object another package owns. The extension is proof the stack
          // means this name, so reporting it as "which no object in this stack
          // defines" is wrong; and the owner's field set is no more visible
          // here than a platform object's, so the subtree is skipped WHOLLY for
          // rung 2's reason rather than judged against the injected names
          // alone. The sibling rule takes the same decision on the same
          // surface for the same reason (`validate-object-references.ts`:
          // `objectExtensions[].fields` is deliberately not walked, because
          // judging it "would refuse the legitimate cross-ARTIFACT case by the
          // rule that exists to catch the typo").
          if (universe.extended.has(objectName)) continue;
          orphan(
            `${inLocale} · object "${objectName}"`,
            objPath,
            hasPlatformObjectPrefix(objectName)
              ? `Translations are keyed to "${objectName}", which carries a platform namespace ` +
                `prefix but no platform package registers it and this stack does not define it, so ` +
                `nothing resolves these keys.` + suggest(objectName, universe.objects.keys())
              : `Translations are keyed to "${objectName}", which no object in this stack ` +
                `defines, so nothing reads this subtree and every label in it renders untranslated.` +
                suggest(objectName, universe.objects.keys()),
            `Rename the key to the object it was written for, drop it, or ignore this if the ` +
              `object is contributed by another installed package.`,
          );
          continue;
        }

        // fields.<name>[.options.<value>]
        for (const [fieldName, rawField] of Object.entries(asRecord(rawNode.fields))) {
          const fieldPath = `${objPath}.fields.${fieldName}`;
          const field = facts.fields.get(fieldName);
          if (!field) {
            if (IMPLICIT_FIELDS.has(fieldName)) continue;
            orphan(
              `${inLocale} · object "${objectName}" · field "${fieldName}"`,
              fieldPath,
              `Translations are keyed to field "${fieldName}", which object "${objectName}" ` +
                `does not declare, so its label renders untranslated in this locale.` +
                suggest(fieldName, facts.fields.keys()),
              `Point the key at a declared field, or drop it if the field was removed or renamed.`,
            );
            continue;
          }
          if (!isRec(rawField)) continue;
          // [#38623] A field with no inline options may be picklist-bound, and
          // its served options are not in the door's snapshot.
          if (atSaveDoor && !readOptions(field)) continue;
          checkOptionKeys(findings, {
            optionMap: rawField.options,
            field,
            fieldName,
            objectName,
            path: `${fieldPath}.options`,
            where: `${inLocale} · object "${objectName}" · field "${fieldName}"`,
          });
        }

        // _views.<name>
        for (const [viewName, rawView] of Object.entries(asRecord(rawNode._views))) {
          // [ADR-0159 D8] `title` and `submitBehavior` were a form's tails
          // under `_views`. A view holds lists only, so neither resolves
          // anything there: a form's heading and panel are keyed at the
          // form's own node, `forms.<form name>`. Reported on a view the
          // object declares, and on a key that carries nothing else (the
          // key a form in a view used to be translated under).
          const onlyFormTails = isRec(rawView)
            && Object.keys(rawView).length > 0
            && Object.keys(rawView).every((k) => FORM_ONLY_VIEW_TAILS.has(k));
          if (isRec(rawView) && 'title' in rawView && (facts.views.has(viewName) || onlyFormTails)) {
            orphan(
              `${inLocale} · object "${objectName}" · view "${viewName}"`,
              `${objPath}._views.${viewName}.title`,
              `No view of object "${objectName}" carries a heading, so no title resolves this key: a view holds ` +
                `lists only, and a form is its own item.`,
              `Key a form's heading as \`forms.<form name>.title\` (the form's \`name\`, such as ` +
                `"${objectName}.${viewName}"); a view's tab label is keyed \`_views.${viewName}.label\`.`,
            );
            continue;
          }
          if (isRec(rawView) && 'submitBehavior' in rawView && (facts.views.has(viewName) || onlyFormTails)) {
            orphan(
              `${inLocale} · object "${objectName}" · view "${viewName}"`,
              `${objPath}._views.${viewName}.submitBehavior`,
              `No view of object "${objectName}" submits anything, so no thank-you panel resolves this key: a view ` +
                `holds lists only, and a form is its own item.`,
              `Key a form's panel as \`forms.<form name>.submitBehavior\` (the form's \`name\`, such as ` +
                `"${objectName}.${viewName}"), or drop it.`,
            );
            continue;
          }
          if (facts.views.has(viewName)) continue;
          orphan(
            `${inLocale} · object "${objectName}" · view "${viewName}"`,
            `${objPath}._views.${viewName}`,
            `Translations are keyed to view "${viewName}", which no view of object ` +
              `"${objectName}" declares, so the view tab keeps its source-locale label.` +
              suggest(viewName, facts.views),
            // [#22161] The one fact the declared-view list used to carry for
            // the commonest stale key (`list`): a nameless default list's key.
            `Match the key to the view's \`name\` (not its label; a nameless default \`list\` is ` +
              `\`default\`), or drop it.`,
          );
        }

        // _sections.<key>
        for (const [sectionName, rawSection] of Object.entries(asRecord(rawNode._sections))) {
          if (facts.sections.has(sectionName)) {
            // _sections.<key>.fields.<field> — a form section entry's copy.
            const entries = facts.sectionEntries.get(sectionName) ?? new Set<string>();
            for (const fieldName of Object.keys(asRecord(asRecord(rawSection).fields))) {
              if (entries.has(fieldName)) continue;
              orphan(
                `${inLocale} · object "${objectName}" · section "${sectionName}" · entry "${fieldName}"`,
                `${objPath}._sections.${sectionName}.fields.${fieldName}`,
                `Translations are keyed to entry "${fieldName}" of section "${sectionName}", which no ` +
                  `form section of that name on object "${objectName}" declares, so nothing reads them.` +
                  suggest(fieldName, entries),
                `Key the entry by its \`field\` under a form section's \`name\`, or drop the ` +
                  `translation. A bare field name authors no copy: translate the field itself at ` +
                  `\`objects.${objectName}.fields.${fieldName}\`.`,
              );
            }
            continue;
          }
          orphan(
            `${inLocale} · object "${objectName}" · section "${sectionName}"`,
            `${objPath}._sections.${sectionName}`,
            `Translations are keyed to section "${sectionName}", which nothing on object ` +
              `"${objectName}" declares, so the section heading stays in the source locale.` +
              suggest(sectionName, facts.sections),
            `Sections are translatable only through a STABLE NAME: give the group/section a ` +
              `\`key\`/\`name\` and use it here, or drop the translation.`,
          );
        }

        // _tabs.<name>
        //
        // The asymmetry this closes (#13835, the `flows` leg of #11608 one
        // group over): `collectExpectedEntries` already DEMANDS a translation
        // for every declared tab (`objects.<obj>._tabs.<tab>.label`), while
        // nothing told an author that a `_tabs` key they wrote names a preset
        // that no longer exists. Rename a filter preset and the bundle keeps
        // its old key: the tab bar renders in the source locale above a fully
        // localized grid, every gate green.
        for (const tabName of Object.keys(asRecord(rawNode._tabs))) {
          if (facts.tabs.has(tabName)) continue;
          orphan(
            `${inLocale} · object "${objectName}" · tab "${tabName}"`,
            `${objPath}._tabs.${tabName}`,
            `Translations are keyed to filter-preset tab "${tabName}", which no page over ` +
              `object "${objectName}" declares, so the tab keeps its source-locale label.` +
              suggest(tabName, facts.tabs),
            // [#22161] With no preset bar over the object, the one remedy names
            // the carrier that resolves — never a list view's own `tabs`, which
            // has no renderer, so an author does not "fix" it by moving there.
            facts.tabs.size > 0
              ? `Match the key to the tab's \`name\` (not its label), or drop it if the preset was ` +
                `renamed or removed.`
              : `Declare the tab in a page's \`interfaceConfig.userFilters.tabs\` (a list view's own ` +
                `\`tabs\` has no renderer), or drop the key.`,
          );
        }

        // _relatedLists.<list>
        //
        // A record-page related-list title the parent declares on an
        // object-form `relatedLists` entry. A key over a list the object names
        // without a `label` translates nothing: that tab's title is the child
        // object's plural label.
        const titles = facts.relatedListTitles;
        for (const listName of Object.keys(asRecord(rawNode._relatedLists))) {
          if (titles.labels.has(listName)) continue;
          const listWhere = `${inLocale} · object "${objectName}" · related list "${listName}"`;
          const listPath = `${objPath}._relatedLists${memberPath(listName)}`;
          if (isRecordPageBuiltinTab(listName)) {
            orphan(listWhere, listPath,
              `"${listName}" is a built-in record-page tab, written only bare and titled by the platform, ` +
              `so no title of object "${objectName}" reads this key.`,
              `Drop this key: a built-in tab takes no \`label\` here.`);
            continue;
          }
          // [#37622] The remedy names the list the key addresses: where a bare
          // child (`event`) hides or strips a dotted list (`event.related_to`),
          // the entry to write is the dotted list's own, and the label it
          // carries is whichever the arrangement should serve — the owner's,
          // a placement's or a new one.
          if ([...titles.hidden].some((hidden) => relatedListNameCovers(hidden, listName))) {
            orphan(listWhere, listPath,
              `Related list "${listName}" of object "${objectName}" is hidden by the \`.custom\` ` +
              `arrangement (\`hidden: true\`), so no tab shows a title from this key.`,
              `Drop this key, or show the tab: drop \`hidden\` and give the arrangement a ` +
              `{ list: '${listName}', label } entry.`);
            continue;
          }
          if (titles.stripped.has(listName)) {
            orphan(listWhere, listPath,
              `Related list "${listName}" of object "${objectName}" carries no \`label\` in the \`.custom\` ` +
              `arrangement, which replaces the entry that labelled it, so no title reads this key.`,
              `Drop this key, or give the arrangement a { list: '${listName}', label } entry to title the tab.`);
            continue;
          }
          const named = titles.names.has(listName);
          orphan(
            listWhere,
            listPath,
            named
              ? `Related list "${listName}" of object "${objectName}" carries no \`label\` in ` +
                `\`relatedLists\`, so no title reads this key.`
              : `Translations are keyed to related list "${listName}", which no \`relatedLists\` entry ` +
                `of object "${objectName}" names, so nothing reads this key.` +
                suggest(listName, titles.labels.keys()),
            named
              ? `Give the entry a \`label\` ({ list, label }) to title it here, or drop this key.`
              : `Match the key to the entry's \`list\` (a dotted object.field is one key), or drop ` +
                `it if the entry was renamed or removed.`,
          );
        }

        // _validations.<rule>
        //
        // Same shape as `_tabs` above: a machine name that either exists on
        // this object or does not. An orphan here is worse than an untranslated
        // label — the refusal a caller receives keeps its source-locale
        // `message` beside platform-generated refusals in the caller's locale,
        // inside one `VALIDATION_FAILED` envelope (#14253).
        for (const ruleName of Object.keys(asRecord(rawNode._validations))) {
          if (facts.validations.has(ruleName)) continue;
          orphan(
            `${inLocale} · object "${objectName}" · validation "${ruleName}"`,
            `${objPath}._validations.${ruleName}`,
            `Translations are keyed to validation rule "${ruleName}", which object ` +
              `"${objectName}" does not declare, so its refusal \`message\` stays in the source ` +
              `locale.` + suggest(ruleName, facts.validations),
            `Match the key to the rule's \`name\`, or drop it if the rule was renamed or ` +
              `removed.`,
          );
        }

        // _milestones.<field>.<value>
        //
        // A milestone's summary template, keyed by the pair that fires it. A
        // key over a pair no milestone declares is never read: the row keeps
        // its authored sentence.
        for (const [field, rawValues] of Object.entries(asRecord(rawNode._milestones))) {
          for (const value of Object.keys(asRecord(rawValues))) {
            if (facts.milestones.get(field)?.has(value)) continue;
            const declared = facts.milestones.get(field);
            orphan(
              `${inLocale} · object "${objectName}" · milestone "${field}" → "${value}"`,
              `${objPath}._milestones${memberPath(field)}${memberPath(value)}`,
              declared
                ? `Translations are keyed to a milestone of field "${field}" firing on "${value}", ` +
                  `which object "${objectName}" does not declare, so no timeline row reads this key.` +
                  suggest(value, declared)
                : `Translations are keyed to a milestone watching field "${field}", which no ` +
                  `\`activityMilestones\` entry of object "${objectName}" watches, so no timeline row ` +
                  `reads this key.`,
              `Match the key to the milestone's \`field\` and \`value\`, or drop it if the milestone ` +
                `was changed or removed.`,
            );
          }
        }

        // _actions.<name>[.params.<name>[.options.<value>] | .outcomeMessages.<outcome>
        //                 | .resultDialog.(title|description|acknowledge)
        //                 | .resultDialog.fields.<path>
        //                 | .preflight.fields.<path>] — see `checkActionEntry`
        for (const [actionName, rawAction] of Object.entries(asRecord(rawNode._actions))) {
          const actionPath = `${objPath}._actions.${actionName}`;
          const action = facts.actions.get(actionName);
          if (!action) {
            orphan(
              `${inLocale} · object "${objectName}" · action "${actionName}"`,
              actionPath,
              `Translations are keyed to action "${actionName}", which object "${objectName}" ` +
                `neither declares nor has bound from \`stack.actions\`, so the button keeps its ` +
                `source-locale label.` + suggest(actionName, facts.actions.keys()),
              `Match the key to a defined action name, move it under the object that owns the ` +
                `action, or drop it.`,
            );
            continue;
          }
          checkActionEntry(findings, {
            rawAction,
            action,
            path: actionPath,
            where: `${inLocale} · object "${objectName}" · action "${actionName}"`,
            subject: `action "${actionName}"`,
          });
        }
      }

      // ── globalActions.<name> ──────────────────────────────────────────
      for (const [actionName, rawAction] of Object.entries(asRecord(rawData.globalActions))) {
        const actionPath = `${base}.globalActions.${actionName}`;
        const action = universe.globalActions.get(actionName);
        if (!action) {
          const owner = universe.actionOwners.get(actionName);
          orphan(
            `${inLocale} · global action "${actionName}"`,
            actionPath,
            owner
              ? `Action "${actionName}" is bound to object "${owner}", so the resolver reads its ` +
                `translations from \`objects.${owner}._actions.${actionName}\` and never reads this key.`
              : `Translations are keyed to global action "${actionName}", which no object-less ` +
                `action in this stack defines, so the button keeps its source-locale label.` +
                suggest(actionName, universe.globalActions.keys()),
            owner
              ? `Move these keys under \`objects.${owner}._actions.${actionName}\`.`
              : `Match the key to an object-less action's name, or drop it.`,
          );
          continue;
        }
        checkActionEntry(findings, {
          rawAction,
          action,
          path: actionPath,
          where: `${inLocale} · global action "${actionName}"`,
          subject: `action "${actionName}"`,
        });
      }

      // ── apps.<name>[.navigation.<id>] ─────────────────────────────────
      for (const [appName, rawApp] of Object.entries(asRecord(rawData.apps))) {
        const appPath = `${base}.apps.${appName}`;
        const navIds = universe.apps.get(appName);
        // A platform app a stock runtime serves beside this stack (Setup,
        // Account) that the stack does not declare itself: the runtime folds
        // this key over the served app, so it is no orphan. Its navigation is
        // assembled from the capability plugins the deployment composes and is
        // not visible from here, so the subtree is skipped WHOLLY, rung 2 of
        // the object ladder for the same reason — and that holds for an app
        // this stack only contributes into, too. At the save door the snapshot
        // carries the served apps themselves, which are judged as they are.
        if (
          !atSaveDoor &&
          (!navIds || universe.contributedOnlyApps.has(appName)) &&
          PLATFORM_PROVIDED_APP_NAMES.has(appName)
        ) {
          continue;
        }
        if (!navIds) {
          orphan(
            `${inLocale} · app "${appName}"`,
            appPath,
            `Translations are keyed to app "${appName}", which this stack neither defines nor ` +
              `contributes into, so the app launcher shows the source-locale label.` +
              suggest(appName, universe.apps.keys()),
            `Match the key to an app's \`name\`, or drop it.`,
          );
          continue;
        }
        if (!isRec(rawApp)) continue;
        // An app this stack only CONTRIBUTES into (#18442) resolves, but its
        // OWN navigation entries are invisible from here — so the diagnosis for
        // an unresolved id under it is "this package contributed no such item",
        // never "the app declares none", and the remedy names the owning
        // package instead of advising a deletion the runtime would honour.
        const contributedOnly = universe.contributedOnlyApps.has(appName);
        for (const navId of Object.keys(asRecord(rawApp.navigation))) {
          if (navIds.has(navId)) continue;
          orphan(
            `${inLocale} · app "${appName}" · navigation "${navId}"`,
            `${appPath}.navigation.${navId}`,
            contributedOnly
              ? `Translations are keyed to navigation item "${navId}" of app "${appName}", ` +
                `which this stack contributes into without declaring and contributes no such ` +
                `item to, so nothing reads this key.` + suggest(navId, navIds)
              : `Translations are keyed to navigation item "${navId}", which app "${appName}" ` +
                `does not declare, so the menu entry keeps its source-locale label.` +
                suggest(navId, navIds),
            contributedOnly
              ? `Match the key to a contributed item's \`id\`, or move it to the package that ` +
                `owns app "${appName}".`
              : `Match the key to the navigation item's \`id\`, or drop it.`,
          );
        }
      }

      // ── dashboards.<name>[.widgets.<id> | .actions.<url>] ─────────────
      for (const [dashName, rawDash] of Object.entries(asRecord(rawData.dashboards))) {
        const dashPath = `${base}.dashboards.${dashName}`;
        const dash = universe.dashboards.get(dashName);
        if (!dash) {
          orphan(
            `${inLocale} · dashboard "${dashName}"`,
            dashPath,
            `Translations are keyed to dashboard "${dashName}", which this stack does not ` +
              `define, so the dashboard title stays in the source locale.` +
              suggest(dashName, universe.dashboards.keys()),
            `Match the key to a dashboard's \`name\`, or drop it.`,
          );
          continue;
        }
        if (!isRec(rawDash)) continue;
        for (const widgetId of Object.keys(asRecord(rawDash.widgets))) {
          if (dash.widgets.has(widgetId)) continue;
          orphan(
            `${inLocale} · dashboard "${dashName}" · widget "${widgetId}"`,
            `${dashPath}.widgets.${widgetId}`,
            `Translations are keyed to widget "${widgetId}", which dashboard "${dashName}" ` +
              `does not declare, so the widget title stays in the source locale.` +
              suggest(widgetId, dash.widgets),
            `Match the key to the widget's \`id\`, or drop it.`,
          );
        }
        for (const actionKey of Object.keys(asRecord(rawDash.actions))) {
          if (dash.actions.has(actionKey)) continue;
          orphan(
            `${inLocale} · dashboard "${dashName}" · action "${actionKey}"`,
            `${dashPath}.actions.${actionKey}`,
            `Translations are keyed to header action "${actionKey}", which dashboard ` +
              `"${dashName}" does not declare, so the button keeps its source-locale label.` +
              suggest(actionKey, dash.actions),
            `Header-action translations are keyed by the action's \`actionUrl\`, not its label.`,
          );
        }
      }

      // ── [ADR-0159 D8] forms.<name>.sections.<section>[.fields.<field>] ──
      //
      // Only the `sections` branch is judged: a section the form names and an
      // entry `field` that section declares are the targets `translateForm`
      // reads there. A form this stack does not author is skipped, as a page
      // is (no rung judges `forms.<name>` itself yet).
      for (const [formName, rawForm] of Object.entries(asRecord(rawData.forms))) {
        const form = universe.forms.get(formName);
        if (!form || !isRec(rawForm)) continue;
        const formPath = `${base}.forms${memberPath(formName)}`;
        for (const [sectionName, rawSection] of Object.entries(asRecord(rawForm.sections))) {
          const entries = form.get(sectionName);
          if (!entries) {
            orphan(
              `${inLocale} · form "${formName}" · section "${sectionName}"`,
              `${formPath}.sections.${sectionName}`,
              `Translations are keyed to section "${sectionName}", which form "${formName}" does not ` +
                `declare, so nothing reads them.` +
                suggest(sectionName, form.keys()),
              `Key the section by its \`name\` in the form's \`sections\`, or drop the translation.`,
            );
            continue;
          }
          for (const fieldName of Object.keys(asRecord(asRecord(rawSection).fields))) {
            if (entries.has(fieldName)) continue;
            orphan(
              `${inLocale} · form "${formName}" · section "${sectionName}" · entry "${fieldName}"`,
              `${formPath}.sections.${sectionName}.fields.${fieldName}`,
              `Translations are keyed to entry "${fieldName}" of section "${sectionName}", which form ` +
                `"${formName}" does not declare in that section, so nothing reads them.` +
                suggest(fieldName, entries),
              `Key the entry by its \`field\` under the section's \`name\`, or drop the translation. A ` +
                `bare field name authors no copy: translate the field itself at \`objects.OBJECT.fields.FIELD\`.`,
            );
          }
        }
      }

      // ── pages.<name>.components.<id>.items.<value> / .submitBehavior ──
      //
      // Only the `items` and `submitBehavior` members are judged here: they
      // are the two page keys whose target this check can see whole — a
      // declared tabs component's item `value`s, and a declared
      // `object-form`. A page this stack does not declare is skipped (no rung
      // judges `pages.<name>` itself yet), and so is every other member.
      for (const [pageName, rawPage] of Object.entries(asRecord(rawData.pages))) {
        const page = universe.pages.get(pageName);
        if (!page || !isRec(rawPage)) continue;
        const pagePath = `${base}.pages.${pageName}`;
        for (const [componentId, rawComponent] of Object.entries(asRecord(rawPage.components))) {
          if (!isRec(rawComponent)) continue;
          // An `object-form`'s thank-you panel: `translatePage` reads the key
          // under a declared `object-form`'s id only, so one under any other
          // component (or under an id the page does not declare) resolves
          // nothing.
          if (rawComponent.submitBehavior !== undefined) {
            const panelPath = `${pagePath}.components.${componentId}.submitBehavior`;
            const component = page.get(componentId);
            const formHint = 'Thank-you panel translations go under the `id` of an `object-form` component.';
            if (!component) {
              orphan(
                `${inLocale} · page "${pageName}" · component "${componentId}"`,
                panelPath,
                `Translations carry a thank-you panel for "${componentId}", a component id page "${pageName}" ` +
                  `does not declare, so nothing resolves it.` +
                  suggest(componentId, [...page].filter(([, c]) => c.type === PAGE_FORM_COMPONENT_TYPE).map(([id]) => id)),
                formHint,
              );
            } else if (component.type !== PAGE_FORM_COMPONENT_TYPE) {
              orphan(
                `${inLocale} · page "${pageName}" · component "${componentId}"`,
                panelPath,
                `Translations carry a thank-you panel for "${componentId}", which page "${pageName}" declares as a ` +
                  `\`${component.type ?? 'component'}\`, not an \`object-form\`, so nothing resolves it.`,
                formHint,
              );
            }
          }
          if (rawComponent.items === undefined) continue;
          const itemsPath = `${pagePath}.components.${componentId}.items`;
          const where = `${inLocale} · page "${pageName}" · component "${componentId}"`;
          const tabsHint = 'Tab-item translations go under the `id` of a `page:tabs` component.';
          const component = page.get(componentId);
          if (!component) {
            orphan(
              where,
              itemsPath,
              `Translations carry tab items for "${componentId}", a component id page "${pageName}" does not ` +
                `declare, so nothing resolves them.` +
                suggest(componentId, [...page].filter(([, c]) => c.type === PAGE_TABS_COMPONENT_TYPE).map(([id]) => id)),
              tabsHint,
            );
            continue;
          }
          if (component.type !== PAGE_TABS_COMPONENT_TYPE) {
            orphan(
              where,
              itemsPath,
              component.type === PAGE_ACCORDION_COMPONENT_TYPE
                ? `Translations carry tab items for "${componentId}", which page "${pageName}" declares as a ` +
                  `\`page:accordion\`, whose panels have no stable key, so nothing resolves them.`
                : `Translations carry tab items for "${componentId}", which page "${pageName}" declares as a ` +
                  `\`${component.type ?? 'component'}\`, not a \`page:tabs\`, so nothing resolves them.`,
              component.type === PAGE_ACCORDION_COMPONENT_TYPE
                ? 'Localize an accordion panel label in place, as an inline locale map on `items[].label`.'
                : tabsHint,
            );
            continue;
          }
          for (const value of Object.keys(asRecord(rawComponent.items))) {
            if (component.tabValues.has(value)) continue;
            orphan(
              `${where} · tab "${value}"`,
              `${itemsPath}.${value}`,
              `Translations are keyed to tab "${value}", which \`page:tabs\` "${componentId}" on page ` +
                `"${pageName}" gives no item as its \`value\`, so the tab keeps its source-locale label.` +
                suggest(value, component.tabValues),
              "Tab-item translations are keyed by the item's `value`; give the item a `value` if it has none.",
            );
          }
        }
      }

      // ── picklists.<name>[.options.<value>] (#23566) ───────────────────
      for (const [listName, rawList] of Object.entries(asRecord(rawData.picklists))) {
        const listPath = `${base}.picklists.${listName}`;
        const declared = universe.picklists.get(listName);
        if (!declared) {
          // Rung 2b, applied to a list: an extension proves the stack means
          // this name, and the owner's options are not visible from here.
          if (universe.extendedPicklists.has(listName)) continue;
          orphan(
            `${inLocale} · picklist "${listName}"`,
            listPath,
            `Translations are keyed to picklist "${listName}", which no package in this stack ` +
              `declares, so every option of it renders its source-locale label.` +
              suggest(listName, universe.picklists.keys()),
            `Match the key to a picklist's \`name\`, or drop it.`,
          );
          continue;
        }
        if (!isRec(rawList)) continue;
        checkPicklistOptionKeys(findings, {
          optionMap: rawList.options,
          declared,
          listName,
          path: `${listPath}.options`,
          where: `${inLocale} · picklist "${listName}"`,
        });
      }

      // ── positions.<name> / permissions.<name> / capabilities.<name> / sharingRules.<name> / queues.<name> / knowledgeSources.<name> / reports.<name> / mappings.<name> ──
      const namedItemGroups = [
        { group: 'positions', noun: 'position', known: universe.positions, hint: "Match the key to a position's `name`, or drop it." },
        { group: 'permissions', noun: 'permission set', known: universe.permissionSets, hint: "Match the key to a permission set's `name`, or drop it." },
        { group: 'capabilities', noun: 'capability', known: universe.capabilities, hint: "Match the key to the `name` of a capability this stack declares, or drop it. The platform's own capabilities are already translated." },
        { group: 'sharingRules', noun: 'sharing rule', known: universe.sharingRules, hint: "Match the key to the `name` of a sharing rule this stack declares, or drop it. A rule another package or the platform declares is translated by that package." },
        { group: 'queues', noun: 'queue', known: universe.queues, hint: "Match the key to a queue's `name`, or drop it." },
        { group: 'knowledgeSources', noun: 'knowledge source', known: universe.knowledgeSources, hint: "Match the key to a knowledge source's `name`, or drop it." },
        { group: 'reports', noun: 'report', known: universe.reports, hint: "Match the key to a report's `name`, or drop it." },
        { group: 'mappings', noun: 'import mapping', known: universe.mappings, hint: "Match the key to an import mapping's `name`, or drop it." },
      ] as const;
      for (const { group, noun, known, hint } of namedItemGroups) {
        for (const name of Object.keys(asRecord(rawData[group]))) {
          if (known.has(name)) continue;
          orphan(
            `${inLocale} · ${noun} "${name}"`,
            `${base}.${group}.${name}`,
            `Translations are keyed to ${noun} "${name}", which no package in this stack declares, ` +
              `so nothing resolves this key and the ${noun} keeps its source-locale label.` +
              suggest(name, known),
            hint,
          );
        }
      }

      // ── books.<name>[.groups.<key>] (#26690) ──────────────────────────
      for (const [bookName, rawBook] of Object.entries(asRecord(rawData.books))) {
        const bookPath = `${base}.books.${bookName}`;
        const groupKeys = universe.books.get(bookName);
        if (!groupKeys) {
          orphan(
            `${inLocale} · book "${bookName}"`,
            bookPath,
            `Translations are keyed to book "${bookName}", which no package in this stack declares, ` +
              `so nothing resolves this key and the book keeps its source-locale title.` +
              suggest(bookName, universe.books.keys()),
            "Match the key to a book's `name`, or drop it.",
          );
          continue;
        }
        if (!isRec(rawBook)) continue;
        for (const groupKey of Object.keys(asRecord(rawBook.groups))) {
          if (groupKeys.has(groupKey)) continue;
          orphan(
            `${inLocale} · book "${bookName}" · group "${groupKey}"`,
            `${bookPath}.groups.${groupKey}`,
            `Translations are keyed to group "${groupKey}" of book "${bookName}", which declares no group ` +
              `with that \`key\`, so the docs sidebar keeps the section's source-locale title.` +
              suggest(groupKey, groupKeys),
            "Match the key to a group's `key` (not its label), or drop it.",
          );
        }
      }

      // ── packages.<manifest id> (#37993): a warning, in its own module ──
      if (!atSaveDoor) checkTranslationPackageKeys(findings, { packages: rawData.packages, known: packageIds, base, inLocale });

      // ── flows.<name>[.screens.<node_id>[.fields.<field_name>]] ────────
      for (const [flowName, rawFlow] of Object.entries(asRecord(rawData.flows))) {
        const flowPath = `${base}.flows.${flowName}`;
        const flow = universe.flows.get(flowName);
        if (!flow) {
          orphan(
            `${inLocale} · flow "${flowName}"`,
            flowPath,
            `Translations are keyed to flow "${flowName}", which this stack does not define, ` +
              `so the wizard renders its source-locale label and headings.` +
              suggest(flowName, universe.flows.keys()),
            `Match the key to a flow's \`name\` (the machine name, not its label), or drop it.`,
          );
          continue;
        }
        if (!isRec(rawFlow)) continue;
        // ── flows.<name>.successMessage | .errorMessage (#22507) ──────────
        // `translateFlow` overlays a toast only where the flow authors one, so
        // a translated toast over a flow that declares none resolves nothing.
        for (const key of FLOW_TERMINAL_MESSAGE_KEYS) {
          if (rawFlow[key] === undefined || flow.messages.has(key)) continue;
          orphan(
            `${inLocale} · flow "${flowName}" · ${key}`,
            `${flowPath}.${key}`,
            `Translations carry \`${key}\` for flow "${flowName}", which declares no \`${key}\`, so ` +
              `nothing resolves this key and the runner keeps its own sentence.`,
            `Declare \`${key}\` on the flow, or drop the key.`,
          );
        }
        for (const [nodeId, rawScreen] of Object.entries(asRecord(rawFlow.screens))) {
          const screenPath = `${flowPath}.screens.${nodeId}`;
          const screen = flow.screens.get(nodeId);
          if (!screen) {
            const otherType = flow.otherNodes.get(nodeId);
            orphan(
              `${inLocale} · flow "${flowName}" · screen "${nodeId}"`,
              screenPath,
              otherType === APPROVAL_NODE_TYPE
                ? approvalRedirect('screen', nodeId, flowName)
                : otherType
                  ? `Translations are keyed to screen "${nodeId}", which flow "${flowName}" ` +
                    `declares as a \`${otherType}\` node, not a \`screen\`; its label is keyed ` +
                    `\`nodes.${nodeId}.label\`.`
                  : `Translations are keyed to screen "${nodeId}", which flow "${flowName}" ` +
                    `declares no screen node for, so the wizard step keeps its source-locale heading.` +
                    suggest(nodeId, flow.screens.keys()),
              `Screen translations are keyed by the node's \`id\` (the client's ` +
                `\`ScreenSpec.nodeId\`), not its \`label\`.`,
            );
            continue;
          }
          if (!isRec(rawScreen)) continue;
          // ── …screens.<node_id>.description (#22507) ───────────────────
          // The engine translates the body text only where the screen
          // authors one, so a translation over a screen with none resolves
          // nothing — the toast rule one level down.
          if (rawScreen.description !== undefined && !screen.hasDescription) {
            orphan(
              `${inLocale} · flow "${flowName}" · screen "${nodeId}" · description`,
              `${screenPath}.description`,
              `Translations carry \`description\` for screen "${nodeId}" of flow "${flowName}", which ` +
                `declares no \`config.description\`, so nothing resolves this key.`,
              `Declare \`config.description\` on the screen, or drop the key.`,
            );
          }
          for (const [fieldName, rawField] of Object.entries(asRecord(rawScreen.fields))) {
            if (screen.fields.has(fieldName)) {
              // [#22507] …fields.<field_name>.options.<value>, judged against the
              // field's own declared options.
              checkScreenFieldOptionKeys(findings, {
                optionMap: isRec(rawField) ? rawField.options : undefined,
                declared: screen.fieldOptions.get(fieldName),
                subject: `screen field "${fieldName}" of screen "${nodeId}" in flow "${flowName}"`,
                path: `${screenPath}.fields.${fieldName}.options`,
                where: `${inLocale} · flow "${flowName}" · screen "${nodeId}" · field "${fieldName}"`,
              });
              continue;
            }
            const objectForm = screen.fields.size === 0 ? screen.objectName : undefined;
            orphan(
              `${inLocale} · flow "${flowName}" · screen "${nodeId}" · field "${fieldName}"`,
              `${screenPath}.fields.${fieldName}`,
              objectForm
                ? `Translations are keyed to screen field "${fieldName}", but screen "${nodeId}" ` +
                  `is an OBJECT-FORM screen over "${objectForm}", whose input labels come from ` +
                  `\`objects.${objectForm}.fields.*\`, so nothing reads this key.`
                : `Translations are keyed to screen field "${fieldName}", which screen "${nodeId}" ` +
                  `of flow "${flowName}" does not declare, so the input keeps its source-locale label.` +
                  suggest(fieldName, screen.fields),
              objectForm
                ? `Move this copy under \`objects.${objectForm}.fields.${fieldName}\`, or drop it.`
                : `Match the key to a \`config.fields[].name\` on that screen, or drop it.`,
            );
          }
        }
        // ── flows.<name>.refusals.<node_id> (#22450) ──────────────────────
        for (const nodeId of Object.keys(asRecord(rawFlow.refusals))) {
          if (flow.refusals.has(nodeId)) continue;
          const nodeType = flow.screens.has(nodeId) ? SCREEN_NODE_TYPE : flow.otherNodes.get(nodeId);
          orphan(
            `${inLocale} · flow "${flowName}" · refusal "${nodeId}"`,
            `${flowPath}.refusals.${nodeId}`,
            nodeType === APPROVAL_NODE_TYPE
              ? approvalRedirect('refusal', nodeId, flowName)
              : nodeType === END_NODE_TYPE
                ? `Translations are keyed to refusal "${nodeId}", which flow "${flowName}" declares as an ` +
                  `\`end\` node that completes, not one declaring \`outcome: 'refused'\`, so nothing ` +
                  `resolves this key.`
                : nodeType
                  ? `Translations are keyed to refusal "${nodeId}", which flow "${flowName}" declares as a ` +
                    `\`${nodeType}\` node, not a refusing \`end\`, so nothing resolves this key.`
                  : `Translations are keyed to refusal "${nodeId}", a node id flow "${flowName}" does not ` +
                    `declare, so the refusal keeps its source-locale message.` +
                    suggest(nodeId, flow.refusals),
            `Refusal translations are keyed by the \`id\` of an \`end\` node declaring ` +
              `\`outcome: 'refused'\`.`,
          );
        }
        // ── flows.<name>.notices.<node_id> (#28251) ───────────────────────
        for (const nodeId of Object.keys(asRecord(rawFlow.notices))) {
          if (flow.notices.has(nodeId)) continue;
          const nodeType = flow.screens.has(nodeId) ? SCREEN_NODE_TYPE : flow.otherNodes.get(nodeId);
          orphan(
            `${inLocale} · flow "${flowName}" · save notice "${nodeId}"`,
            `${flowPath}.notices.${nodeId}`,
            nodeType
              ? `Translations are keyed to save notice "${nodeId}", which flow "${flowName}" declares as ` +
                `${/^[aeiou]/.test(nodeType) ? 'an' : 'a'} \`${nodeType}\` node, not a \`save_notice\`, so ` +
                `nothing resolves this key.`
              : `Translations are keyed to save notice "${nodeId}", a node id flow "${flowName}" does not ` +
                `declare, so the notice keeps its source-locale message.` +
                suggest(nodeId, flow.notices),
            `Save-notice translations are keyed by the \`id\` of a \`save_notice\` node.`,
          );
        }
        // ── flows.<name>.records.<node_id>.fields.<field> (ruling 6913660232) ──
        for (const [nodeId, rawRecord] of Object.entries(asRecord(rawFlow.records))) {
          const marked = flow.records.get(nodeId);
          if (!marked) {
            const nodeType = flow.screens.has(nodeId) ? SCREEN_NODE_TYPE : flow.otherNodes.get(nodeId);
            orphan(
              `${inLocale} · flow "${flowName}" · record write "${nodeId}"`,
              `${flowPath}.records.${nodeId}`,
              nodeType
                ? `Translations are keyed to record write "${nodeId}", which flow "${flowName}" declares as ` +
                  `${/^[aeiou]/.test(nodeType) ? 'an' : 'a'} \`${nodeType}\` node, not a \`create_record\` or ` +
                  `\`update_record\`, so nothing resolves this key.`
                : `Translations are keyed to record write "${nodeId}", a node id flow "${flowName}" does not ` +
                  `declare, so the text it names keeps its authored language.` +
                  suggest(nodeId, flow.records.keys()),
              `Record-write translations are keyed by the \`id\` of a \`create_record\` or \`update_record\` node.`,
            );
            continue;
          }
          for (const fieldName of Object.keys(asRecord(isRec(rawRecord) ? rawRecord.fields : undefined))) {
            if (marked.has(fieldName)) continue;
            orphan(
              `${inLocale} · flow "${flowName}" · record write "${nodeId}" · field "${fieldName}"`,
              `${flowPath}.records.${nodeId}.fields.${fieldName}`,
              `Translations are keyed to field "${fieldName}" of record write "${nodeId}" in flow ` +
                `"${flowName}", whose \`fields\` value there is not marked as text, so nothing resolves this ` +
                `key: only a \`{ dialect: 'template', source }\` value is written in the organization's language, ` +
                `and a bare string is a value written as it is spelled.` +
                suggest(fieldName, marked),
              `Mark the value as text — \`{ dialect: 'template', source: '…' }\` — or drop the key.`,
            );
          }
        }
        // ── flows.<name>.approvals.<node_id> ──────────────────────────────
        for (const [nodeId, rawStep] of Object.entries(asRecord(rawFlow.approvals))) {
          const groups = flow.approvals.get(nodeId);
          if (groups) {
            for (const group of Object.keys(asRecord(isRec(rawStep) ? rawStep.groups : undefined))) {
              if (groups.has(group)) continue;
              orphan(
                `${inLocale} · flow "${flowName}" · approval step "${nodeId}" · group "${group}"`,
                `${flowPath}.approvals.${nodeId}.groups.${group}`,
                `Translations are keyed to approver group "${group}" of approval step "${nodeId}" in flow ` +
                  `"${flowName}", but the step's request shows no group by that name.` +
                  suggest(group, groups),
                `Key it by the \`group\` of an approver or fallback approver; the groups a \`resolveAs\` expression forms have no key.`,
              );
            }
            continue;
          }
          const nodeType = flow.screens.has(nodeId) ? SCREEN_NODE_TYPE : flow.otherNodes.get(nodeId);
          orphan(
            `${inLocale} · flow "${flowName}" · approval step "${nodeId}"`,
            `${flowPath}.approvals.${nodeId}`,
            nodeType === SCREEN_NODE_TYPE
              ? `Translations are keyed to approval step "${nodeId}", which flow "${flowName}" declares as a ` +
                `\`screen\` node; its heading is keyed \`screens.${nodeId}.title\`.`
              : nodeType
                ? `Translations are keyed to approval step "${nodeId}", which flow "${flowName}" declares as a ` +
                  `\`${nodeType}\` node, not an \`approval\`; its label is keyed \`nodes.${nodeId}.label\`.`
                : `Translations are keyed to approval step "${nodeId}", which flow "${flowName}" declares no ` +
                  `node for, so the step keeps its source-locale label.` +
                  suggest(nodeId, flow.approvals.keys()),
            `Approval-step translations are keyed by the \`id\` of an \`approval\` node.`,
          );
        }
        // ── flows.<name>.nodes.<node_id> (ruling 7076440876) ──────────────
        // Any node but an `approval` or an untitled `screen`, at any depth:
        // those two carry their label under a key of their own, so a `nodes`
        // key over one is pointed there rather than accepted as a second key.
        // A screen that authors its own `config.title` is titled apart from
        // its label, so its label is keyed here.
        for (const nodeId of Object.keys(asRecord(rawFlow.nodes))) {
          if (flow.screens.get(nodeId)?.titled) continue;
          const nodeType = flow.screens.has(nodeId) ? SCREEN_NODE_TYPE : flow.otherNodes.get(nodeId);
          if (nodeType && nodeType !== SCREEN_NODE_TYPE && nodeType !== APPROVAL_NODE_TYPE) continue;
          orphan(
            `${inLocale} · flow "${flowName}" · node "${nodeId}"`,
            `${flowPath}.nodes.${nodeId}`,
            nodeType === SCREEN_NODE_TYPE
              ? `Translations are keyed to node "${nodeId}", which flow "${flowName}" declares as a ` +
                `\`screen\` node with no \`config.title\` of its own, so its label is its heading, keyed ` +
                `\`screens.${nodeId}.title\`.`
              : nodeType === APPROVAL_NODE_TYPE
                ? approvalRedirect('node', nodeId, flowName)
                : `Translations are keyed to node "${nodeId}", which flow "${flowName}" does not declare, so ` +
                  `its drawn step keeps its authored label.` +
                  suggest(nodeId, [
                    ...[...flow.otherNodes].filter(([, type]) => type !== APPROVAL_NODE_TYPE).map(([id]) => id),
                    ...[...flow.screens].filter(([, screen]) => screen.titled).map(([id]) => id),
                  ]),
            `Node-label translations are keyed by a node's \`id\`, not its \`label\`.`,
          );
        }
      }

      // ── hooks.<name>.refusals.<CODE> (#26170) ───────────────────────────
      for (const [hookName, rawHook] of Object.entries(asRecord(rawData.hooks))) {
        const hookPath = `${base}.hooks.${hookName}`;
        const declared = universe.hooks.get(hookName);
        if (!declared) {
          orphan(
            `${inLocale} · hook "${hookName}"`,
            hookPath,
            `Translations are keyed to hook "${hookName}", which this stack does not define, so its ` +
              `refusals and texts keep their declared messages.` +
              suggest(hookName, universe.hooks.keys()),
            `Match the key to a hook's \`name\`, or drop it.`,
          );
          continue;
        }
        if (!isRec(rawHook)) continue;
        for (const [code, rawRefusal] of Object.entries(asRecord(rawHook.refusals))) {
          const reasons = declared.get(code);
          if (reasons) {
            // ── hooks.<name>.refusals.<CODE>.reasons.<REASON> (#33214) ──────
            for (const reason of Object.keys(asRecord(isRec(rawRefusal) ? rawRefusal.reasons : undefined))) {
              if (reasons.has(reason)) continue;
              orphan(
                `${inLocale} · hook "${hookName}" · refusal "${code}" · reason "${reason}"`,
                `${hookPath}.refusals.${code}.reasons.${reason}`,
                reasons.size === 0
                  ? `Translations are keyed to reason "${reason}" of refusal "${code}", but hook "${hookName}" ` +
                    `declares no \`reasons\` under that code, so nothing resolves this key.`
                  : `Translations are keyed to reason "${reason}", a reason refusal "${code}" of hook ` +
                    `"${hookName}" does not declare under \`reasons\`, so nothing resolves this key.` +
                    suggest(reason, reasons),
                `Reason translations are keyed by a reason the code's \`reasons\` declares; declare it there, ` +
                  `or drop the key.`,
              );
            }
            continue;
          }
          orphan(
            `${inLocale} · hook "${hookName}" · refusal "${code}"`,
            `${hookPath}.refusals.${code}`,
            declared.size === 0
              ? `Translations are keyed to refusal "${code}", but hook "${hookName}" declares no ` +
                `\`refusals\`, so nothing resolves this key.`
              : `Translations are keyed to refusal "${code}", a code hook "${hookName}" does not declare ` +
                `under \`refusals\`, so nothing resolves this key.` +
                suggest(code, declared.keys()),
            `Refusal translations are keyed by a code the hook's \`refusals\` declares; declare it there, ` +
              `or drop the key.`,
          );
        }
        // ── hooks.<name>.texts.<key> (#34374) ─────────────────────────────
        const texts = universe.hookTexts.get(hookName) ?? new Set<string>();
        for (const key of Object.keys(asRecord(rawHook.texts))) {
          if (texts.has(key)) continue;
          orphan(
            `${inLocale} · hook "${hookName}" · text "${key}"`,
            `${hookPath}.texts.${key}`,
            texts.size === 0
              ? `Translations are keyed to text "${key}", but hook "${hookName}" declares no \`texts\`, so ` +
                `nothing resolves this key.`
              : `Translations are keyed to text "${key}", a key hook "${hookName}" does not declare under ` +
                `\`texts\`, so nothing resolves this key.` +
                suggest(key, texts),
            `Text translations are keyed by a key the hook's \`texts\` declares; declare it there, or drop ` +
              `the key.`,
          );
        }
      }
    }
  }

  // [#38623] The save door advises and never refuses: an item naming a key an
  // upgrade removed must still load and save.
  if (atSaveDoor) return findings.map((f) => (f.severity === 'warning' ? f : { ...f, severity: 'warning' }));
  return findings;
}

/**
 * The verdict for a `screens` / `refusals` / `nodes` key written over an
 * `approval` node: the step's one translatable string is its label, under
 * `approvals`.
 */
function approvalRedirect(group: 'screen' | 'refusal' | 'node', nodeId: string, flowName: string): string {
  return (
    `Translations are keyed to ${group} "${nodeId}", which flow "${flowName}" declares as an ` +
    `\`approval\` node; its step label is keyed \`approvals.${nodeId}.label\`.`
  );
}

/** `v` as a record of sub-nodes, or an empty record when absent/malformed. */
function asRecord(v: unknown): Record<string, unknown> {
  return isRec(v) ? v : {};
}

/**
 * Option translations are keyed by the option's STORED VALUE. Keying them by
 * the display label — or by a near-miss of the value — is the second half of
 * issue #3583's option-key class: the map parses, ships, and never resolves.
 */
function checkOptionKeys(
  findings: TranslationRefFinding[],
  ctx: {
    optionMap: unknown;
    field: AnyRec;
    fieldName: string;
    objectName: string;
    path: string;
    where: string;
  },
): void {
  const optionKeys = Object.keys(asRecord(ctx.optionMap));
  if (optionKeys.length === 0) return;

  const declared = readOptions(ctx.field);
  if (!declared) {
    findings.push({
      severity: 'warning',
      rule: TRANSLATION_OPTION_KEY_UNKNOWN,
      where: ctx.where,
      path: ctx.path,
      // [#22161] One verdict sentence for every `translation-option-key-unknown`
      // message in this file; how option keys are read, on which surfaces,
      // and why this one only warns are `os explain translation-option-key-unknown`.
      message:
        `Option translations are keyed under field "${ctx.fieldName}" of object ` +
        `"${ctx.objectName}", which declares no \`options\` at all (field type ` +
        `"${strName(ctx.field.type) ?? 'unknown'}"), so nothing reads this map.`,
      hint:
        `Declare the options on the field, move the translations to the field that owns ` +
        `them, or drop them.`,
    });
    return;
  }

  for (const key of optionKeys) {
    if (declared.values.has(key)) continue;
    const byLabel = declared.byLabel.get(key.toLowerCase());
    findings.push({
      severity: 'warning',
      rule: TRANSLATION_OPTION_KEY_UNKNOWN,
      where: ctx.where,
      path: `${ctx.path}.${key}`,
      message: byLabel
        ? `Option translation is keyed by the DISPLAY LABEL "${key}" instead of the stored ` +
          `value "${byLabel}", so the resolver never finds it and the option renders untranslated.`
        : `Option translation is keyed by "${key}", which is not a value declared by field ` +
          `"${ctx.objectName}.${ctx.fieldName}", so the option renders untranslated.` +
          suggest(key, declared.values),
      hint: byLabel
        ? `Rename the key to "${byLabel}".`
        : `Option keys are the stored \`value\`, not the label and not a variant spelling ` +
          `(\`direct_mail\`, not \`direct-mail\`). Declared values: ${listNames(declared.values)}.`,
    });
  }
}

/** What every leg of {@link checkActionEntry} is handed. */
interface ActionEntryContext {
  /** The bundle's node for this action — `_actions.<name>` or `globalActions.<name>`. */
  rawAction: unknown;
  /** The action's stored definition — the record `translateAction` overlays. */
  action: AnyRec;
  path: string;
  where: string;
  subject: string;
}

/**
 * Every child of one action's translation entry that hangs off something the
 * action declares, judged against that declaration through the resolver that
 * reads it (#21216, #21264).
 *
 * Four groups under an action entry are records keyed by a name the action
 * itself declares, and `translateAction` (`@objectstack/spec/system`, the
 * resolver objectui's `useObjectLabel` mirrors) walks the DECLARED side of each,
 * never the bundle's keys — so a key the declaration does not carry is read by
 * nothing, and its copy silently never shows. The result dialog's own leaves
 * are prose, but they hang off a node the action may not declare at all, and
 * `resolveActionResultDialog` returns before reading any of them when it
 * declares none:
 *
 *   | bundle key                          | declared by                          | read by                         |
 *   |-------------------------------------|--------------------------------------|---------------------------------|
 *   | `params.<name>`                     | `params[].name` (`field` fallback)   | `translateActionParams`         |
 *   | `params.<name>.options.<value>`     | that param's inline `options[].value`| `translateActionParams`         |
 *   | `outcomeMessages.<outcome>`         | the action's `outcomeMessages` keys  | `resolveActionOutcomeMessages`  |
 *   | `resultDialog.fields.<path>`        | `resultDialog.fields[].path`         | `resolveActionResultDialog`     |
 *   | `resultDialog.title` / `.description` / `.acknowledge` | the action's `resultDialog`, present at all | `resolveActionResultDialog` |
 *   | `preflight.fields.<path>`           | `preflight.fields[].path`            | `resolveActionPreflight`        |
 *   | `resultDialog.columns.<path>.<col>` / `preflight.columns.<path>.<col>` | that field's `columns[].path` | `resolveActionResultDialog` / `resolveActionPreflight` |
 *   | `submitText`                        | a non-empty `params` (the param dialog) | `translateAction`            |
 *   | `cancelText`                        | `confirmText` or a non-empty `params` (either dialog) | `translateAction` |
 *   | `notices.<notice>.title` / `.body`  | the action's `notices` keys (only on an action with either dialog) | `overlayActionNotices` (#39182) |
 *   | `refusals.<CODE>[.reasons.<REASON>]` | the action's `refusals` codes (and each code's `reasons`) | `resolveActionRefusal` (#34273) |
 *   | `texts.<key>`                       | the action's `texts` keys            | `buildActionTextSurface` (#34374 PR2) |
 *
 * A dialog leaf under a DECLARED dialog is read whether or not the dialog
 * authors that leaf itself — the resolver overlays a translated `title` onto a
 * dialog that declares none — so declaring the dialog is the whole condition.
 *
 * `submitText` is the param dialog's button, the one leaf with a host of its
 * own: the dialog opens only for a non-empty `params`, and `translateAction`
 * overlays the key only then (#27944). `cancelText` is the dismiss button both
 * pre-run dialogs carry, so its host is either one: a declared `confirmText`
 * (the confirm dialog) or a non-empty `params` (the param dialog) (#28519).
 * The leaf keys beside them (`label`,
 * `description`, `confirmText`, `successMessage`, `disabledReason`) are prose
 * on a node that resolved, read whenever the action is, as on the object
 * branch.
 *
 * ⛔ One vocabulary: a key naming a target the action does not declare is
 * `translation-target-unknown` at `params`' severity; an OPTION key keyed off
 * a declared param's option values is `translation-option-key-unknown` at
 * warning, exactly as it is on a field's `options` — see the module's Severity
 * note for why the two differ.
 */
function checkActionEntry(findings: TranslationRefFinding[], ctx: ActionEntryContext): void {
  checkActionParams(findings, ctx);
  checkActionOutcomeMessages(findings, ctx);
  checkActionResultDialogLeaves(findings, ctx);
  checkActionResultDialogFields(findings, ctx);
  checkActionPreflightFields(findings, ctx);
  checkActionAnswerTableColumns(findings, ctx, 'resultDialog');
  checkActionAnswerTableColumns(findings, ctx, 'preflight');
  checkActionSubmitText(findings, ctx);
  checkActionCancelText(findings, ctx);
  checkActionNotices(findings, ctx);
  checkActionRefusals(findings, ctx);
  checkActionTexts(findings, ctx);
}

/**
 * [#34374 PR2] `texts.<key>` — the translations of the action's declared
 * texts (`ActionSchema.texts`). The action body runner
 * (`buildActionTextSurface`, `@objectstack/runtime`) reads them only for a key
 * the action declares, so any other key is read by nothing: the bundle cannot
 * add a text, only translate one — the hook texts' rule
 * (`hooks.<hook>.texts.*`), in the action vocabulary.
 */
function checkActionTexts(findings: TranslationRefFinding[], ctx: ActionEntryContext): void {
  const rawTexts = asRecord(isRec(ctx.rawAction) ? ctx.rawAction.texts : undefined);
  if (Object.keys(rawTexts).length === 0) return;
  const keys = new Set(Object.keys(asRecord(ctx.action.texts)));
  for (const key of Object.keys(rawTexts)) {
    if (keys.has(key)) continue;
    findings.push({
      severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
      rule: TRANSLATION_TARGET_UNKNOWN,
      where: `${ctx.where} · text "${key}"`,
      path: `${ctx.path}.texts.${key}`,
      message:
        keys.size > 0
          ? `Translations are keyed to text "${key}", a key ${ctx.subject} does not declare under ` +
            `\`texts\`, so nothing resolves this key.` + suggest(key, keys)
          : `Translations are keyed to text "${key}", but ${ctx.subject} declares no \`texts\`, ` +
            `so nothing resolves this key.`,
      hint:
        `Text translations are keyed by a key the action's \`texts\` declares; declare it there, ` +
        `or drop the key.`,
    });
  }
}

/**
 * [#34273] `refusals.<CODE>` and `refusals.<CODE>.reasons.<REASON>` — the
 * translations of the action's refusal catalogue (`ActionSchema.refusals`).
 * The action body runner (`resolveActionRefusal`, `@objectstack/runtime`)
 * reads them only for a code the catalogue declares, and a reason only under
 * a code that declares it, so any other key is read by nothing: the bundle
 * cannot add a refusal, only translate one — the hook catalogue's rule
 * (`hooks.<hook>.refusals.*`), in the action vocabulary.
 */
function checkActionRefusals(findings: TranslationRefFinding[], ctx: ActionEntryContext): void {
  const rawRefusals = asRecord(isRec(ctx.rawAction) ? ctx.rawAction.refusals : undefined);
  if (Object.keys(rawRefusals).length === 0) return;
  const declared = asRecord(ctx.action.refusals);
  const codes = new Set(Object.keys(declared));
  for (const [code, rawRefusal] of Object.entries(rawRefusals)) {
    if (!codes.has(code)) {
      findings.push({
        severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
        rule: TRANSLATION_TARGET_UNKNOWN,
        where: `${ctx.where} · refusal "${code}"`,
        path: `${ctx.path}.refusals.${code}`,
        message:
          codes.size > 0
            ? `Translations are keyed to refusal "${code}", a code ${ctx.subject} does not declare under ` +
              `\`refusals\`, so nothing resolves this key.` + suggest(code, codes)
            : `Translations are keyed to refusal "${code}", but ${ctx.subject} declares no \`refusals\`, ` +
              `so nothing resolves this key.`,
        hint:
          `Refusal translations are keyed by a code the action's \`refusals\` declares; declare it there, ` +
          `or drop the key.`,
      });
      continue;
    }
    const entry = declared[code];
    const reasons = new Set(Object.keys(asRecord(isRec(entry) ? entry.reasons : undefined)));
    for (const reason of Object.keys(asRecord(isRec(rawRefusal) ? rawRefusal.reasons : undefined))) {
      if (reasons.has(reason)) continue;
      findings.push({
        severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
        rule: TRANSLATION_TARGET_UNKNOWN,
        where: `${ctx.where} · refusal "${code}" · reason "${reason}"`,
        path: `${ctx.path}.refusals.${code}.reasons.${reason}`,
        message:
          reasons.size > 0
            ? `Translations are keyed to reason "${reason}", a reason refusal "${code}" of ${ctx.subject} does ` +
              `not declare under \`reasons\`, so nothing resolves this key.` + suggest(reason, reasons)
            : `Translations are keyed to reason "${reason}" of refusal "${code}", but ${ctx.subject} declares ` +
              `no \`reasons\` under that code, so nothing resolves this key.`,
        hint:
          `Reason translations are keyed by a reason the code's \`reasons\` declares; declare it there, or ` +
          `drop the key.`,
      });
    }
  }
}

/**
 * [#27944] `submitText` — the label of the param dialog's submit button. The
 * dialog opens only for an action with a non-empty `params`, and
 * `translateAction` overlays the key only for such an action, so under any
 * other action the translation is read by nothing: the result-dialog leaves'
 * rule (declaring the dialog is the whole condition), with `params` as the
 * declaration.
 */
function checkActionSubmitText(findings: TranslationRefFinding[], ctx: ActionEntryContext): void {
  if (!isRec(ctx.rawAction) || ctx.rawAction.submitText === undefined) return;
  if (Array.isArray(ctx.action.params) && ctx.action.params.length > 0) return;
  findings.push({
    severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
    rule: TRANSLATION_TARGET_UNKNOWN,
    where: `${ctx.where} · submit button`,
    path: `${ctx.path}.submitText`,
    message:
      `Translations carry a param dialog \`submitText\`, but ${ctx.subject} declares no ` +
      `\`params\`, so it opens no param dialog and nothing reads this label.`,
    hint:
      `Move the \`submitText\` translation under the action that collects the params, declare ` +
      `\`params\` on this action first if it should open a dialog, or drop it.`,
  });
}

/**
 * [#28519] `cancelText` — the label of the dismiss button on the dialog an
 * action opens before it runs. Two dialogs carry that button: the confirm
 * dialog of a declared `confirmText` and the param dialog of a non-empty
 * `params`; `translateAction` overlays the key only for an action that opens
 * one of them, so under any other action the translation is read by nothing —
 * {@link checkActionSubmitText}'s rule, with either declaration as the host.
 */
function checkActionCancelText(findings: TranslationRefFinding[], ctx: ActionEntryContext): void {
  if (!isRec(ctx.rawAction) || ctx.rawAction.cancelText === undefined) return;
  if (ctx.action.confirmText != null) return;
  if (Array.isArray(ctx.action.params) && ctx.action.params.length > 0) return;
  findings.push({
    severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
    rule: TRANSLATION_TARGET_UNKNOWN,
    where: `${ctx.where} · dismiss button`,
    path: `${ctx.path}.cancelText`,
    message:
      `Translations carry a dialog \`cancelText\`, but ${ctx.subject} declares neither ` +
      `\`confirmText\` nor \`params\`, so it opens no confirm or param dialog and nothing reads this label.`,
    hint:
      `Move the \`cancelText\` translation under the action whose dialog it dismisses, declare the ` +
      `\`confirmText\` or \`params\` that opens the dialog on this action first, or drop it.`,
  });
}

/** Action-parameter translations are keyed by the param's `name`. */
function checkActionParams(findings: TranslationRefFinding[], ctx: ActionEntryContext): void {
  const rawParams = asRecord(isRec(ctx.rawAction) ? ctx.rawAction.params : undefined);
  if (Object.keys(rawParams).length === 0) return;

  const declaredParams = new Map<string, AnyRec>();
  for (const param of recordsOf(ctx.action.params)) {
    const name = strName(param.name) ?? strName(param.field);
    if (name) declaredParams.set(name, param);
  }
  const declared = new Set(declaredParams.keys());

  for (const [paramName, rawParam] of Object.entries(rawParams)) {
    const param = declaredParams.get(paramName);
    if (param) {
      checkActionParamOptionKeys(findings, {
        optionMap: isRec(rawParam) ? rawParam.options : undefined,
        param,
        paramName,
        path: `${ctx.path}.params.${paramName}.options`,
        where: `${ctx.where} · param "${paramName}"`,
        subject: ctx.subject,
      });
      continue;
    }
    findings.push({
      severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
      rule: TRANSLATION_TARGET_UNKNOWN,
      where: `${ctx.where} · param "${paramName}"`,
      path: `${ctx.path}.params.${paramName}`,
      message:
        `Translations are keyed to parameter "${paramName}", which ${ctx.subject} does not ` +
        `declare, so its label and help text render untranslated in the action dialog.` +
        suggest(paramName, declared),
      hint: `Match the key to a declared param \`name\`, or drop it.`,
    });
  }
}

/**
 * Option translations under a DECLARED action param —
 * `params.<name>.options.<value>`, keyed by the option's stored value: the
 * field `options` leg ({@link checkOptionKeys}) one surface over, at its
 * severity and with its label-versus-value diagnosis.
 *
 * Judged against the param's INLINE `options` array, the one set both readers
 * agree on: `translateActionParams` overlays `String(option.value)` for each
 * entry of that array and nothing else, and objectui's action dialog resolves
 * `param.options ?? <the referenced field's options>` — an authored array wins.
 * A FIELD-BACKED param with no inline array inherits its list from the field
 * at render time; this rule does not re-derive that inheritance, so those
 * option keys are left unjudged rather than guessed at. A param with neither
 * has no options for anything to read.
 */
function checkActionParamOptionKeys(
  findings: TranslationRefFinding[],
  ctx: {
    optionMap: unknown;
    param: AnyRec;
    paramName: string;
    path: string;
    where: string;
    subject: string;
  },
): void {
  const optionKeys = Object.keys(asRecord(ctx.optionMap));
  if (optionKeys.length === 0) return;

  const raw = ctx.param.options;
  if (!Array.isArray(raw) && strName(ctx.param.field)) return;

  const values = new Set<string>();
  const byLabel = new Map<string, string>();
  for (const opt of Array.isArray(raw) ? raw : []) {
    if (!isRec(opt) || opt.value === undefined) continue;
    const value = String(opt.value);
    values.add(value);
    const label = strName(opt.label);
    if (label) byLabel.set(label.toLowerCase(), value);
  }

  if (values.size === 0) {
    findings.push({
      severity: 'warning',
      rule: TRANSLATION_OPTION_KEY_UNKNOWN,
      where: ctx.where,
      path: ctx.path,
      message:
        `Option translations are keyed under parameter "${ctx.paramName}" of ${ctx.subject}, ` +
        `which declares no \`options\`` +
        (Array.isArray(raw) ? '' : ' and references no field') +
        `, so nothing reads this map.`,
      hint:
        `Declare the options on the param, move the translations to the param that owns ` +
        `them, or drop them.`,
    });
    return;
  }

  for (const key of optionKeys) {
    if (values.has(key)) continue;
    const labelHit = byLabel.get(key.toLowerCase());
    findings.push({
      severity: 'warning',
      rule: TRANSLATION_OPTION_KEY_UNKNOWN,
      where: ctx.where,
      path: `${ctx.path}.${key}`,
      message: labelHit
        ? `Option translation is keyed by the DISPLAY LABEL "${key}" instead of the stored ` +
          `value "${labelHit}", so the resolver never finds it and the option renders untranslated.`
        : `Option translation is keyed by "${key}", which is not a value declared by parameter ` +
          `"${ctx.paramName}" of ${ctx.subject}, so the option renders untranslated.` +
          suggest(key, values),
      hint: labelHit
        ? `Rename the key to "${labelHit}".`
        : `Option keys are the stored \`value\`, not the label and not a variant spelling. ` +
          `Declared values: ${listNames(values)}.`,
    });
  }
}

/**
 * [#23566] Option translations under a DECLARED picklist —
 * `picklists.<name>.options.<value>`, keyed by the option's stored value: the
 * field `options` leg ({@link checkOptionKeys}) one surface over, at its
 * severity and with its label-versus-value diagnosis.
 *
 * Judged against the list's own `options` plus every `picklistExtensions[]`
 * entry's — the set a picklist-bound field is served with, and so the set
 * `lookupPicklistOption` is ever asked for. A list always declares at least one
 * option (`PicklistSchema`), so there is no "declares no options" arm here.
 */
function checkPicklistOptionKeys(
  findings: TranslationRefFinding[],
  ctx: {
    optionMap: unknown;
    declared: DeclaredOptions;
    listName: string;
    path: string;
    where: string;
  },
): void {
  for (const key of Object.keys(asRecord(ctx.optionMap))) {
    if (ctx.declared.values.has(key)) continue;
    const byLabel = ctx.declared.byLabel.get(key.toLowerCase());
    findings.push({
      severity: 'warning',
      rule: TRANSLATION_OPTION_KEY_UNKNOWN,
      where: ctx.where,
      path: `${ctx.path}.${key}`,
      message: byLabel
        ? `Option translation is keyed by the DISPLAY LABEL "${key}" instead of the stored ` +
          `value "${byLabel}", so the resolver never finds it and the option renders untranslated.`
        : `Option translation is keyed by "${key}", which is not a value declared by picklist ` +
          `"${ctx.listName}", so the option renders untranslated.` +
          suggest(key, ctx.declared.values),
      hint: byLabel
        ? `Rename the key to "${byLabel}".`
        : `Option keys are the stored \`value\` of the list or of a \`picklistExtensions\` entry for ` +
          `it, not the label and not a variant spelling.`,
    });
  }
}

/**
 * [#22507] Option translations under a DECLARED screen field —
 * `flows.<name>.screens.<node_id>.fields.<field_name>.options.<value>`, keyed
 * by the option's value read as text: the field `options` leg
 * ({@link checkOptionKeys}) and the action param's
 * ({@link checkActionParamOptionKeys}) one surface over, at their severity and
 * with their label-versus-value diagnosis.
 *
 * Judged against the screen field's own `options[]`, the one set
 * `translateFlow` walks — a screen field declares no binding to an object
 * field, so an object field's options are never borrowed here.
 */
function checkScreenFieldOptionKeys(
  findings: TranslationRefFinding[],
  ctx: {
    optionMap: unknown;
    declared: DeclaredOptions | undefined;
    subject: string;
    path: string;
    where: string;
  },
): void {
  const optionKeys = Object.keys(asRecord(ctx.optionMap));
  if (optionKeys.length === 0) return;

  if (!ctx.declared) {
    findings.push({
      severity: 'warning',
      rule: TRANSLATION_OPTION_KEY_UNKNOWN,
      where: ctx.where,
      path: ctx.path,
      message: `Option translations are keyed under ${ctx.subject}, which declares no \`options\`, so nothing reads this map.`,
      hint: `Declare the options on the screen field, move the translations to the field that owns them, or drop them.`,
    });
    return;
  }

  for (const key of optionKeys) {
    if (ctx.declared.values.has(key)) continue;
    const labelHit = ctx.declared.byLabel.get(key.toLowerCase());
    findings.push({
      severity: 'warning',
      rule: TRANSLATION_OPTION_KEY_UNKNOWN,
      where: ctx.where,
      path: `${ctx.path}.${key}`,
      message: labelHit
        ? `Option translation is keyed by the DISPLAY LABEL "${key}" instead of the stored ` +
          `value "${labelHit}", so the resolver never finds it and the option renders untranslated.`
        : `Option translation is keyed by "${key}", which is not a value declared by ` +
          `${ctx.subject}, so the option renders untranslated.` +
          suggest(key, ctx.declared.values),
      hint: labelHit
        ? `Rename the key to "${labelHit}".`
        : `Option keys are the stored \`value\` read as text (\`1\` for a number value, \`true\` for a ` +
          `boolean), not the label and not a variant spelling. Declared values: ${listNames(ctx.declared.values)}.`,
    });
  }
}

/**
 * `outcomeMessages.<outcome>` — keyed by an outcome the action's own
 * `outcomeMessages` declares (`ActionSchema.outcomeMessages`, #21095).
 *
 * `resolveActionOutcomeMessages` overlays key by key over the DECLARED map and
 * returns early when the action declares none, so a translated outcome the
 * action does not declare is never selected by anything: the bundle cannot add
 * an outcome, only translate one.
 */
function checkActionOutcomeMessages(findings: TranslationRefFinding[], ctx: ActionEntryContext): void {
  const rawOutcomes = Object.keys(
    asRecord(isRec(ctx.rawAction) ? ctx.rawAction.outcomeMessages : undefined),
  );
  if (rawOutcomes.length === 0) return;

  const declared = new Set(Object.keys(asRecord(ctx.action.outcomeMessages)));

  for (const outcome of rawOutcomes) {
    if (declared.has(outcome)) continue;
    findings.push({
      severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
      rule: TRANSLATION_TARGET_UNKNOWN,
      where: `${ctx.where} · outcome "${outcome}"`,
      path: `${ctx.path}.outcomeMessages.${outcome}`,
      message:
        (declared.size > 0
          ? `Translations are keyed to outcome "${outcome}", which ${ctx.subject} does not ` +
            `declare in \`outcomeMessages\`, so this copy is never shown.` +
            suggest(outcome, declared)
          : `Translations are keyed to outcome "${outcome}", but ${ctx.subject} declares no ` +
            `\`outcomeMessages\` at all, so nothing reads this map and this copy is never shown.`),
      hint:
        `Match the key to an outcome the action's \`outcomeMessages\` declares, declare the ` +
        `outcome there first, or drop it.`,
    });
  }
}

/**
 * [#39182] `notices.<notice>` — keyed by a notice the action's own `notices`
 * declares (`ActionSchema.notices`).
 *
 * `translateAction` overlays notice by notice over the DECLARED map
 * (`overlayActionNotices`), so a translated notice the action does not declare
 * is never drawn: the bundle cannot add a notice, only translate one — the
 * `outcomeMessages` rule. Nor can it add a leaf: only the `title` / `body` the
 * notice itself authors is overlaid, so a translated leaf the notice does not
 * write is reported at its own path. The spec refuses `notices` on an action
 * that opens no dialog, so a declared notice always has a dialog to be drawn in.
 */
function checkActionNotices(findings: TranslationRefFinding[], ctx: ActionEntryContext): void {
  const rawNotices = asRecord(isRec(ctx.rawAction) ? ctx.rawAction.notices : undefined);
  if (Object.keys(rawNotices).length === 0) return;
  const declaredNotices = asRecord(ctx.action.notices);
  const declared = new Set(Object.keys(declaredNotices));
  for (const [notice, translated] of Object.entries(rawNotices)) {
    if (!declared.has(notice)) {
      findings.push({
        severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
        rule: TRANSLATION_TARGET_UNKNOWN,
        where: `${ctx.where} · notice "${notice}"`,
        path: `${ctx.path}.notices.${notice}`,
        message:
          (declared.size > 0
            ? `Translations are keyed to notice "${notice}", which ${ctx.subject} does not ` +
              `declare in \`notices\`, so this copy is never drawn.` +
              suggest(notice, declared)
            : `Translations are keyed to notice "${notice}", but ${ctx.subject} declares no ` +
              `\`notices\` at all, so nothing reads this map and this copy is never drawn.`),
        hint:
          `Match the key to a notice name the action's \`notices\` declares, declare the notice ` +
          `there first, or drop it.`,
      });
      continue;
    }
    // A leaf the notice does not author is never overlaid (`overlayActionNotices`
    // translates only authored text), so a translated one is never drawn.
    const authored = asRecord(declaredNotices[notice]);
    for (const leaf of ['title', 'body'] as const) {
      if (!isRec(translated) || translated[leaf] === undefined || authored[leaf] !== undefined) continue;
      findings.push({
        severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
        rule: TRANSLATION_TARGET_UNKNOWN,
        where: `${ctx.where} · notice "${notice}" ${leaf}`,
        path: `${ctx.path}.notices.${notice}.${leaf}`,
        message:
          `Translations give notice "${notice}" a \`${leaf}\`, but ${ctx.subject} writes no ` +
          `\`${leaf}\` on it, so this copy is never drawn.`,
        hint: `Author the \`${leaf}\` on the notice first, or drop it from the bundle.`,
      });
    }
  }
}

/** The result dialog's prose leaves — every key `ActionResultDialogTranslationSchema` declares beside `fields`. */
const RESULT_DIALOG_LEAVES = ['title', 'description', 'acknowledge'] as const;

/**
 * `resultDialog.title` / `.description` / `.acknowledge` — prose, but prose
 * for a dialog the action must declare.
 *
 * `resolveActionResultDialog` returns the action's own `resultDialog` untouched
 * when it has none, before any lookup, so under an action that declares no
 * `resultDialog` these leaves are read by nothing: the bundle cannot add a
 * dialog, only translate one. Under a declared dialog every leaf is read, even
 * one the dialog does not author itself, so nothing further is judged there.
 */
function checkActionResultDialogLeaves(findings: TranslationRefFinding[], ctx: ActionEntryContext): void {
  if (isRec(ctx.action.resultDialog)) return;
  const rawDialog = asRecord(isRec(ctx.rawAction) ? ctx.rawAction.resultDialog : undefined);

  for (const leaf of RESULT_DIALOG_LEAVES) {
    if (rawDialog[leaf] === undefined) continue;
    findings.push({
      severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
      rule: TRANSLATION_TARGET_UNKNOWN,
      where: `${ctx.where} · result dialog "${leaf}"`,
      path: `${ctx.path}.resultDialog.${leaf}`,
      message:
        `Translations carry a result dialog \`${leaf}\`, but ${ctx.subject} declares no ` +
        `\`resultDialog\`, so nothing reads this copy.`,
      hint:
        `Move the \`resultDialog\` translations under the action that declares the dialog, ` +
        `declare the \`resultDialog\` on this action first if it should show one, or drop them.`,
    });
  }
}

/**
 * `resultDialog.fields.<path>` — keyed by the LITERAL `path` of a field the
 * action's `resultDialog.fields[]` declares (dots included: `"client.secret"`
 * is one key, never two levels).
 *
 * `resolveActionResultDialog` maps over the declared `fields[]` and looks each
 * one's label up by its `path`; it reads nothing at all when the action
 * declares no `resultDialog`, and no label when the dialog declares no
 * `fields` (it then renders the whole payload as JSON). A key naming any other
 * path is never read.
 */
function checkActionResultDialogFields(findings: TranslationRefFinding[], ctx: ActionEntryContext): void {
  const rawDialog = isRec(ctx.rawAction) ? ctx.rawAction.resultDialog : undefined;
  const rawPaths = Object.keys(asRecord(isRec(rawDialog) ? rawDialog.fields : undefined));
  if (rawPaths.length === 0) return;

  const dialog = isRec(ctx.action.resultDialog) ? ctx.action.resultDialog : undefined;
  const declared = new Set<string>();
  for (const field of dialog && Array.isArray(dialog.fields) ? dialog.fields : []) {
    if (isRec(field) && typeof field.path === 'string') declared.add(field.path);
  }

  for (const fieldPath of rawPaths) {
    if (declared.has(fieldPath)) continue;
    findings.push({
      severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
      rule: TRANSLATION_TARGET_UNKNOWN,
      where: `${ctx.where} · result field "${fieldPath}"`,
      path: `${ctx.path}.resultDialog.fields${memberPath(fieldPath)}`,
      message: !dialog
        ? `Translations are keyed to result field "${fieldPath}", but ${ctx.subject} declares ` +
          `no \`resultDialog\`, so nothing reads this label.`
        : declared.size > 0
          ? `Translations are keyed to result field "${fieldPath}", which ${ctx.subject}'s ` +
            `\`resultDialog.fields\` does not declare, so this label is never shown.` +
            suggest(fieldPath, declared)
          : `Translations are keyed to result field "${fieldPath}", but ${ctx.subject}'s ` +
            `\`resultDialog\` declares no \`fields\` (it renders the whole response as JSON), ` +
            `so nothing reads this label.`,
      hint: `Match the key to a declared field's literal \`path\` (dots included), or drop it.`,
    });
  }
}

/**
 * [#31885] `preflight.fields.<path>` — keyed by the LITERAL `path` of a field
 * the action's `preflight.fields[]` declares, the `resultDialog.fields` rule
 * on the preflight panel (dots included: `"verdict.summary"` is one key).
 *
 * `resolveActionPreflight` maps over the declared `fields[]` and looks each
 * one's label up by its `path`; it reads nothing when the action declares no
 * `preflight`, or a preflight with no `fields` (the panel then shows the
 * selected answer as JSON). A key naming any other path is never read.
 */
function checkActionPreflightFields(findings: TranslationRefFinding[], ctx: ActionEntryContext): void {
  const rawPreflight = isRec(ctx.rawAction) ? ctx.rawAction.preflight : undefined;
  const rawPaths = Object.keys(asRecord(isRec(rawPreflight) ? rawPreflight.fields : undefined));
  if (rawPaths.length === 0) return;

  const preflight = isRec(ctx.action.preflight) ? ctx.action.preflight : undefined;
  const declared = new Set<string>();
  for (const field of preflight && Array.isArray(preflight.fields) ? preflight.fields : []) {
    if (isRec(field) && typeof field.path === 'string') declared.add(field.path);
  }

  for (const fieldPath of rawPaths) {
    if (declared.has(fieldPath)) continue;
    findings.push({
      severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
      rule: TRANSLATION_TARGET_UNKNOWN,
      where: `${ctx.where} · preflight field "${fieldPath}"`,
      path: `${ctx.path}.preflight.fields${memberPath(fieldPath)}`,
      message: !preflight
        ? `Translations are keyed to preflight field "${fieldPath}", but ${ctx.subject} declares ` +
          `no \`preflight\`, so nothing reads this label.`
        : declared.size > 0
          ? `Translations are keyed to preflight field "${fieldPath}", which ${ctx.subject}'s ` +
            `\`preflight.fields\` does not declare, so this label is never shown.` +
            suggest(fieldPath, declared)
          : `Translations are keyed to preflight field "${fieldPath}", but ${ctx.subject}'s ` +
            `\`preflight\` declares no \`fields\` (its panel shows the answer as JSON), ` +
            `so nothing reads this label.`,
      hint: `Match the key to a declared preflight field's literal \`path\` (dots included), or drop it.`,
    });
  }
}

/**
 * [#34652] `resultDialog.columns.<path>.<column_path>` and
 * `preflight.columns.<path>.<column_path>` — a table field's column header
 * labels, keyed by the LITERAL `path` of a field the block's `fields[]`
 * declares and then the LITERAL `path` of one of that field's `columns[]`
 * (dots included at both levels).
 *
 * The resolvers map over the declared fields and, inside a field, over its
 * declared `columns[]`, looking each header up by those two paths; a field
 * path no row declares, a field that declares no `columns` (any format but
 * `table`), or a column path the field's `columns[]` does not list is never
 * read.
 */
function checkActionAnswerTableColumns(
  findings: TranslationRefFinding[],
  ctx: ActionEntryContext,
  block: 'resultDialog' | 'preflight',
): void {
  const rawBlock = isRec(ctx.rawAction) ? ctx.rawAction[block] : undefined;
  const rawColumns = asRecord(isRec(rawBlock) ? rawBlock.columns : undefined);
  const rawFieldPaths = Object.keys(rawColumns);
  if (rawFieldPaths.length === 0) return;

  const declaredBlock = isRec(ctx.action[block]) ? ctx.action[block] : undefined;
  const tables = new Map<string, Set<string>>();
  for (const field of declaredBlock && Array.isArray(declaredBlock.fields) ? declaredBlock.fields : []) {
    if (!isRec(field) || typeof field.path !== 'string' || !Array.isArray(field.columns)) continue;
    const columnPaths = new Set<string>();
    for (const column of field.columns) {
      if (isRec(column) && typeof column.path === 'string') columnPaths.add(column.path);
    }
    tables.set(field.path, columnPaths);
  }

  const noun = block === 'resultDialog' ? 'result' : 'preflight';
  for (const fieldPath of rawFieldPaths) {
    const fieldMember = `${ctx.path}.${block}.columns${memberPath(fieldPath)}`;
    const columns = tables.get(fieldPath);
    if (!columns) {
      findings.push({
        severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
        rule: TRANSLATION_TARGET_UNKNOWN,
        where: `${ctx.where} · ${noun} table "${fieldPath}"`,
        path: fieldMember,
        message: !declaredBlock
          ? `Headers are keyed to ${noun} field "${fieldPath}", but ${ctx.subject} declares no ` +
            `\`${block}\`, so nothing reads them.`
          : `Headers are keyed to ${noun} field "${fieldPath}", but ${ctx.subject}'s \`${block}.fields\` ` +
            `has no \`format: 'table'\` field at that path, so they are never shown.` +
            suggest(fieldPath, tables.keys()),
        hint:
          `Key the headers by the literal \`path\` of a table field (dots included), or drop them.`,
      });
      continue;
    }
    for (const columnPath of Object.keys(asRecord(rawColumns[fieldPath]))) {
      if (columns.has(columnPath)) continue;
      findings.push({
        severity: TRANSLATION_TARGET_UNKNOWN_SEVERITY,
        rule: TRANSLATION_TARGET_UNKNOWN,
        where: `${ctx.where} · ${noun} table "${fieldPath}" · column "${columnPath}"`,
        path: `${fieldMember}${memberPath(columnPath)}`,
        message:
          `A header is keyed to column "${columnPath}" of ${noun} table "${fieldPath}", which its ` +
          `\`columns\` does not list, so it is never shown.` +
          suggest(columnPath, columns),
        hint: `Match the key to a declared column's literal \`path\` (dots included), or drop it.`,
      });
    }
  }
}

/** A record key as a config-path member — bracketed when it is not an identifier. */
function memberPath(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? `.${key}` : `["${key}"]`;
}
