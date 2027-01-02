// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The RUNTIME publish gate over the author-time rule registry (#4463).
 *
 * ## The hole this closes
 *
 * #4409/#4445 put 26 author-time rules behind one table and made `os validate`,
 * `os build` and `os lint` run it by construction. All three are CLI commands.
 * The metadata WRITE path — Studio's designer, REST `/meta` item CRUD, an
 * MCP/AI author — reaches `saveMetaItem`, which ran a per-type Zod `safeParse`
 * and nothing else. Zero of the 26 rules ran there. For a tenant that is not
 * one weak door among four, it is the ONLY door: `os lint` cannot see a
 * `sys_metadata` overlay row at all, so there was no command they could run
 * instead.
 *
 * It also happens to be the door AI authors use. That is the axis the #4463
 * ruling weighted highest: metadata written by a model is exactly the metadata
 * most likely to be subtly wrong, and it was arriving through the one entrance
 * with no checks on it.
 *
 * ## Shape
 *
 * This module is a GATE, not a rule engine. It owns no judgement: every finding
 * it returns came from {@link AUTHORING_RULES}, the same array the three CLI
 * commands run. Delete a rule from that table and this gate stops enforcing it
 * in the same commit — which is the property the issue asked for, and the
 * reason a second "runtime rule list" was never on the table.
 *
 * ## Why it evaluates DIFFERENTIALLY
 *
 * The rules are `(stack) => findings`. A runtime write is one ITEM. The gate
 * therefore builds a per-write snapshot — the written item, plus the live
 * registry's objects as resolution context — and runs the rules on the
 * context alone and again with the item grafted in. Only findings the item
 * ADDED are attributable to this write.
 *
 * That is not defensive padding, it is the D4 requirement made structural:
 *
 * - a tenant's existing `sys_metadata` rows may already violate a rule that did
 *   not exist when they were written, and the read path must keep serving them
 *   (ADR-0087's asymmetry). Gating on the absolute finding set would make an
 *   unrelated legacy row block every future save;
 * - the context is resolution material, not subject matter. Without the
 *   subtraction, saving flow A would 422 because object B — untouched, already
 *   stored, possibly shipped in a package — has a bad predicate.
 *
 * ## What "added" means, exactly (#22118)
 *
 * The gate blocks new writes, never another stored row. Precisely:
 *
 * - a finding located on ANOTHER entry is this write's only when neither the
 *   universe without the item nor the stored universe already holds it. On an
 *   update into a context collection the stored universe includes the written
 *   item's stored self, so a stored detail's condition that only shows when
 *   its master is present is not charged to a label-only save of the master;
 * - a finding located on the written item itself is this write's whenever the
 *   universe without the item does not hold it — whatever the stored row held.
 *   Re-saving a row is writing it;
 * - a finding whose path names no entry the gate can locate
 *   ({@link isLocatedOnAnotherEntry}) is judged as one on the written item.
 *   That direction can leave a sibling's finding charged to a write; it can
 *   never wave the written item's own finding through.
 *
 * The cost is two passes over a small in-memory snapshot — three on an update
 * into a context collection — on a PUBLISH (not on a draft autosave). That is
 * the correct place to spend it.
 */

import {
  AUTHORING_RULES,
  EXPRESSION_INVALID,
  type AuthoringFinding,
  type AuthoringRule,
  type AuthoringRuleContext,
} from './authoring-rules.js';
import { hookConditionTraversalStableMessage } from './validate-hook-condition-traversals.js';
import { isSystemObject } from './validate-security-posture.js';
import {
  RELATED_LIST_GROUP_NOT_BODY,
  RELATED_LIST_REF_UNKNOWN,
  relatedListGroupNotBodyStableMessage,
  relatedListRefStableMessage,
} from './validate-related-list-refs.js';
import {
  TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE,
  TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER,
  transferCascadeSiblingFinding,
  transferCascadeStableMessage,
} from './validate-transfer-cascades.js';
import { membershipKeyOwnersOf } from './validate-membership-key-declarations.js';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import type { StoredObjectExtension } from './object-graph.js';
import type { AiToolRecordDoorReach } from './validate-ai-tool-records.js';
import type { AgentSkillCatalog } from './validate-ai-agent-authoring.js';

type AnyRec = Record<string, unknown>;

/**
 * The stack-key each gated metadata type occupies in a stack view.
 *
 * Only the types some rule declares in `runtimeTypes` need an entry; the guard
 * in `authoring-rule-wiring.test.ts` fails if a declared type is missing one,
 * so widening the gate cannot half-land.
 *
 * [#13390] The VALUES here are also one of the two inputs
 * {@link NAME_KEYED_STACK_KEYS} is derived from — a stack key that some write
 * type maps into is a key whose top-level index the caller cannot resolve. Adding
 * a mapping onto a context collection therefore name-keys it by construction; it
 * is no longer a second edit that nothing checks.
 */
const TYPE_TO_STACK_KEY: Readonly<Record<string, string>> = {
  flow: 'flows',
  object: 'objects',
  view: 'views',
  form: 'forms',
  action: 'actions',
  page: 'pages',
  dashboard: 'dashboards',
  agent: 'agents',
  hook: 'hooks',
  // [#7576] `data`, NOT `seeds`. The metadata TYPE is `seed`; the stack KEY that
  // holds seeds is `data` (`ObjectStackDefinitionSchema.data: z.array(SeedSchema)`)
  // — a stack has no `seeds` key at all, and `PLURAL_TO_SINGULAR` declares no
  // mapping onto one either.
  //
  // The wrong spelling was INERT rather than harmless, and it is the #4449 shape
  // one surface over: the wiring guard asks only that a declared type HAS a
  // mapping, never that the mapping names a key some rule reads. So it would
  // have stayed green while the gate built `{ objects, seeds: [item] }` for
  // every seed write and every rule reading `stack.data` saw nothing — wired,
  // and running on nothing, with `rulesRun` reporting the rules as having run.
  // Nothing declared `seed` in `runtimeTypes` at the time, so correcting it
  // changed no behaviour then; it was corrected here, with the measurement
  // that found it (#7576), rather than left for the rollout card to trip
  // over. The ADR-0091 seed pair now DOES declare `seed` (#8307), so this
  // mapping is load-bearing today, not merely inert-and-correct.
  seed: 'data',
  // [#8309] `permission`/`book` map ahead of their registration (#8310), the
  // same order `seed` arrived in: the mapping plus the enriched snapshot below
  // are this card's halves, and the `runtimeTypes` flip is deliberately NOT —
  // a mapping without a declaring rule is inert by construction (the gate
  // filters by `runtimeTypes` before it ever consults this table), while a
  // declaration without the mapping is the wired-onto-nothing state the wiring
  // guard refuses. Landing the mapping first keeps #8310 a registry data edit.
  permission: 'permissions',
  book: 'books',
  // [#19143] `dataset` — the ADR-0049 declared-not-enforced shape this table
  // was one half of. `DEFAULT_METADATA_TYPE_REGISTRY` declares the type
  // `allowRuntimeCreate: true`, so Studio, REST `/meta` and an MCP/AI author
  // may all mint one at runtime; nothing declared it in `runtimeTypes` and no
  // row stood here, and the two absences were CONSISTENT rather than
  // contradictory (the gate filters by `runtimeTypes` before it consults this
  // table, per the `permission`/`book` note above). What they summed to is
  // that a dataset write built no snapshot and dispatched no rule at all.
  //
  // ⛔ NOT a mapping ahead of its rules — that is the failure the `seed: 'data'`
  // note above records. The key is `datasets`, the collection
  // {@link RuntimeStackContext} already carries, and the rules crossed with
  // this row in the same commit READ it: `validateDatasetReferences` and
  // `validateDatasetMeasureAggregates` both open with
  // `recordsOf(stack.datasets)`, and `validateObjectReferences` walks
  // `datasets[].object`. The door controls that prove each one fires live in
  // `runtime-gate.dataset-writes.test.ts`.
  dataset: 'datasets',
  // [#19542] The three rows the ADR-0049 ruling 「declared ⇒ honoured; not
  // honourable ⇒ retired」 needs for its groups A and C. `action` and `hook`
  // above were already here and INERT — the gate filters by `runtimeTypes`
  // before it consults this table, so a row with no declaring rule dispatches
  // nothing — and the same ruling crosses their rules in this commit, which is
  // what lights those two rows rather than any edit to them.
  //
  // ⛔ NOT mappings ahead of their rules (the `seed: 'data'` failure above).
  // Each key below names a collection some rule crossed in THIS commit reads
  // with the written item as the finding's SUBJECT:
  //
  // - `reports` — `validatePresetComparands` and `validateEmptyCombinators`
  //   scan it as a first-class authored-filter surface (`{ key: 'reports',
  //   kind: 'report' }`), and the suite member `validateChartBindings` opens
  //   with `recordsOf(stack.reports)` and resolves each report's dataset
  //   binding against `stack.datasets`, a collection the snapshot carries.
  // - `emailTemplates` / `mappings` — `lintLivenessProperties` walks them
  //   through its own `TYPE_COLLECTIONS` rows, with `checkItem(type, item, …)`
  //   making the written item the subject. ⚠️ That rule is LEDGER-DRIVEN and
  //   `continue`s on an empty warn map: both ledgers carry 0 warn keys today,
  //   so these two rows are wired-and-silent BY CONSTRUCTION until a property
  //   needs a row. The ruling dispatched the wiring and ⛔ no ledger
  //   population («the empty warn maps stay empty until a real property needs
  //   a row»), so this is the ruled end state, not a half-landing.
  //
  //   ⚠️ Read the size of that proof honestly, because it is smaller than the
  //   others on this table: since those two rules judge NOTHING at this door,
  //   no behavioural case can tell a right key from a wrong one, and a
  //   `mapping: 'mapping'` typo — the `seed: 'data'` shape exactly — leaves
  //   every group C door case GREEN. What catches it is one string assertion,
  //   `each stack key is the collection the crossed rules actually read` in
  //   `runtime-gate.inert-type-writes.test.ts`, measured by ablating both keys.
  //   A table pin, not a door reading. ⛔ Do not delete that assertion as
  //   redundant with the door cases — for these two rows it is the only proof.
  //
  // ⛔ `skill` is NOT here, BY DESIGN: cross-item reference resolution belongs
  // to the whole-stack rule (ruling `5791822697` on #19527, letter B), so no
  // rule declares `skill` in `runtimeTypes` and a row here would be the inert
  // mapping-ahead-of-its-rules shape the `seed: 'data'` note refuses. See the
  // `validateAiToolReferences` member in `reference-integrity-suite.ts`, which
  // carries the reason, and the DARK pin that holds this row absent.
  report: 'reports',
  email_template: 'emailTemplates',
  mapping: 'mappings',
  // [#19143 above, commit a227afa41 here] `position` / `app` — the two collections only
  // `security-role-word` judges. They arrive together with that rule's
  // crossing, never ahead of it: `DEFAULT_METADATA_TYPE_REGISTRY` declares both
  // `allowRuntimeCreate: true`, so Studio's app designer, REST `/meta` and an
  // MCP/AI author all mint them at runtime, and until the rule declared them a
  // position named `sales_role` walked through the one door a tenant has while
  // an object of that name was refused. `validateSecurityRoleWord` READS
  // `stack.positions` and `stack.apps` — it opens on `objects` /
  // `permissions` and reaches these two further down — so the keys named here
  // are keys a crossed rule really consults, not the `seed: 'data'` shape.
  //
  // ⛔ NOT accompanied by a `RuntimeStackContext` row, and that asymmetry is
  // the measured answer rather than a half-landing. A collection joins the
  // CONTEXT because some rule RESOLVES REFERENCES INTO IT (objects, the three
  // cross-collection security rules' `permissions`/`books`, widget bindings'
  // `datasets`); the vocabulary freeze resolves nothing — it judges each
  // identifier and label on its own, so a sibling position tells it nothing
  // about the written one. Carrying them would be inert twice over: a
  // sibling's finding is produced byte-identically in both differential passes
  // and cancels, and a write's own collection already holds exactly one member
  // — its own item — so `positions[0]` IS this write and name-keying it would
  // say nothing the index does not (the `pages` reading in
  // `runtime-gate.derived-name-keys.test.ts`). Eleven of the fifteen mappings
  // above name a non-context key for the same reason — counted off this table,
  // where only `objects`, `permissions`, `books` and `datasets` are context
  // collections. (This sentence read «eight of the twelve» when the card that
  // added the two rows above wrote it. That card is numbered 19370 — written
  // WITHOUT the citation sigil on purpose, because it NO LONGER RESOLVES: it
  // and its PR were filed by an account since banned, so both answer 404 while
  // their work is landed and unaffected. A dead number dressed as a live link
  // is the dangling reference `check:issue-citations` exists to refuse, so it
  // is spelled as what it is: a historical card id. The live record is the
  // merge commit `a227afa415f596269ed36aae0a0631c84270ccc9`, which carries
  // that card's whole diff and is where its reasoning can still be read.
  // ⛔ Do not re-point it at a rebuild — unlike its sibling below it has none,
  // and guessing an upstream is how a dangling reference becomes a wrong one.
  //
  // «eight of the twelve» was true of the table it was written against;
  // #19542's three rows landed in the same merge, so the count is restated
  // against the merged table rather than left describing a table nobody has.
  // It was briefly restated as «twelve of the sixteen», counted while #19542
  // still carried a fourth row for `skill` — that row was withdrawn and the
  // count with it. The reasoning the sentence carries is unchanged throughout,
  // and the figure is arithmetic over the rows above: ⛔ recount them rather
  // than adjusting it.)
  // ⛔ Do not add a context row
  // "for symmetry": `RuntimeStackContext`'s set is bounded by what the wired
  // rules RESOLVE (measured, not projected), and every member of it costs the
  // publish door one indexed `sys_metadata` read per write.
  position: 'positions',
  app: 'apps',
  // [#19568] `datasource` — the THIRD row bridging `lintLivenessProperties`,
  // beside `email_template` / `mapping` above, and the last
  // `allowRuntimeCreate: true` type whose classification was open.
  //
  // ⛔ NOT a mapping ahead of its rule (the `seed: 'data'` failure above).
  // `lint-liveness-properties.ts` has carried `{ type: 'datasource', key:
  // 'datasources' }` in its own `TYPE_COLLECTIONS` since #4487, so the key
  // named here is the key that rule really opens on — and unlike the two group
  // C rows, that is proved BEHAVIOURALLY rather than by a string assertion:
  // `runtime-gate.datasource-writes.test.ts` drives the rule through its
  // ledger-directory seam over a stack built at `stackKeyForType('datasource')`
  // itself, so a `datasource: 'datasource'` typo reds a door-shaped case.
  //
  // ⚠️ MEASURED, and the reading this row records: the datasource ledger is 12
  // props / 0 warn keys, so the rule is dispatched here and judges NOTHING
  // today — the `email_template` / `mapping` end state exactly, and the same
  // ⛔ no-ledger-population fence applies (zero pull; the wiring is the whole
  // deliverable). The day a datasource property earns an `authorWarn` row the
  // door lights up with no second edit here.
  //
  // ⛔ NOT a `RuntimeStackContext` row, for the `position` / `app` reason one
  // paragraph up: the rule judges each written item against the ledger on its
  // own, resolves nothing into a sibling, and a write's own collection already
  // holds exactly one member — its own item.
  datasource: 'datasources',
  // [#29341] `connector` — `PUT /meta/connector/:name` publishes a declarative
  // connector entry, and `lintConnectorCredentialLiterals` crosses the wall with
  // this row. ⛔ NOT a mapping ahead of its rule: that rule opens with
  // `recordsOf(stack.connectors)`, the key `ObjectStackDefinitionSchema` gives
  // the collection, and the door case in its test builds the snapshot at
  // `stackKeyForType('connector')` itself. Not a context row either, for the
  // `position` / `app` reason above: the rule judges each entry on its own.
  connector: 'connectors',
  // [#43823] `webhook` — `PUT /meta/webhook/:name` publishes one, and
  // `validateFunctionalCompleteness` crosses the wall for it with this row. ⛔
  // NOT a mapping ahead of its rule: the rule walks `stack.webhooks`, the key
  // `ObjectStackDefinitionSchema` gives the collection, and
  // `runtime-gate.webhook-writes.test.ts` fires it through the door. Not a
  // context row either: the rule judges each entry on its own.
  webhook: 'webhooks',
  // [#31998] `object_extension` — `allowRuntimeCreate: true` (ADR-0146 D10):
  // Studio's add-field on a base's `.custom` pair and the `/meta` doors write
  // one, and its publish reaches this gate like any other item. Until this row
  // no rule ran on it at all, so a field named `role` the CLI refuses on the
  // extension (and the owner door refuses on the object) was published here.
  // `security-role-word` crosses with this row, whole, on its own entry.
  //
  // ⛔ NOT a mapping ahead of its rule (the `seed: 'data'` failure above): the
  // rule reads `stack.objectExtensions` through `objectExtensionsByTarget`, the
  // key `ObjectStackDefinitionSchema` gives the collection, and the door case in
  // `validate-security-posture.runtime-surface.test.ts` builds the snapshot at
  // `stackKeyForType('object_extension')` itself. Not a context row either, for
  // the `position` / `app` reason above: the vocabulary freeze judges each
  // written word on its own, and a write's own collection holds exactly one
  // member — its own item (an extension carries `extend` and no `name`, so it is
  // never name-keyed).
  //
  // [#33072] `validateStackExpressions` crosses with this row too, for one
  // pass: the extension walk over the written entry's fields. It resolves
  // `record.FIELD` into `objects`, which every snapshot already carries, so the
  // row still needs no context collection of its own.
  //
  // [#33644] `lintDuplicateFieldLabels` crosses too: it folds the written
  // entry onto its target in `objects` (as served, without the written
  // package's own extension), so it needs no context collection either.
  object_extension: 'objectExtensions',
  // [ADR-0160 D1] `ai_context` — `allowRuntimeCreate: true`, so Studio, REST
  // `/meta` and an MCP/AI author mint context packs at runtime, and the ADR
  // says a pack's author defects are reported at save as well as by
  // `os validate`. ⛔ NOT a mapping ahead of its rule: `validateAiContext`
  // crosses with this row and opens on `stack.aiContexts`, the key
  // `ObjectStackDefinitionSchema` gives the collection. Not a context row
  // either, for the `position` / `app` reason above: the rule resolves a
  // pack's names into `objects`, which every snapshot carries, and nothing
  // into a sibling pack.
  ai_context: 'aiContexts',
  // [ADR-0161 K4, row 4] `knowledge_source` — `allowRuntimeCreate: true`, so
  // Studio, REST `/meta` and an MCP/AI author mint sources at runtime, and the
  // ADR says a packaged item meets the gates that need no principal at
  // publish as in `os validate`. ⛔ NOT a mapping ahead of its rule:
  // `validateKnowledgeSource` crosses with this row and opens on
  // `stack.knowledgeSources`, the key `ObjectStackDefinitionSchema` gives the
  // collection. Not a context row either, for the `position` / `app` reason
  // above: the rule resolves a source's names into `objects`, which every
  // snapshot carries, and nothing into a sibling source. Unlike the
  // `ai_context` row, its errors refuse the publish (the rule is gating).
  knowledge_source: 'knowledgeSources',
  // [#38623] `translation` — `allowRuntimeCreate: true`, so Studio, REST
  // `/meta` and an MCP/AI author save translation items at runtime, and until
  // this row such an item naming a key nothing declares was published `valid`
  // while `os validate` refused it. ⛔ NOT a mapping ahead of its rule:
  // `validateTranslationReferences` crosses with this row and opens on
  // `stack.translations`. The written ITEM (one bundle entry plus its
  // `locale`) lands there as the sole member, and the rule's save-door reading
  // reads it as an item rather than a locale-keyed bundle. Not a context row:
  // the rule resolves the item's keys into `objects` and `permissions`, which
  // every snapshot already carries, and judges only the families those answer.
  // [#38649] …and into `apps` when the host states the served apps
  // (`runRuntimeAuthoringRules`' `servedApps`), carried on this write type only
  // and still not a context row: see that argument for why.
  translation: 'translations',
  // [ADR-0109 M2 publish half, ruled A′ on objectstack#40552] `tool` — a tool
  // record saved in an environment (MCP, REST `/meta`, every record of an
  // app's pair) was published `valid` with a binding `os validate` refuses.
  // ⛔ NOT a mapping ahead of its rule: `validateAiToolRecords` crosses with
  // this row and opens on `stack.tools`. Not a context row either: the targets
  // a record binds (the packages' actions, flows and objects) ride this write
  // type only, as the host's side input (`runRuntimeAuthoringRules`'
  // `toolRecordReach`), so `RuntimeStackContext` carries no `actions` and the
  // ruling that keeps them out of it for `skill` writes stands.
  tool: 'tools',
};

/**
 * Everything the gate needs from the host runtime to build a snapshot.
 *
 * [#8309] Each key here doubles as the stack key the collection occupies in
 * the per-write snapshot — see {@link CONTEXT_STACK_KEYS}, which is derived
 * from this shape and keeps the two from drifting. The set is deliberately
 * BOUNDED to what the runtime-wired rules actually read (measured, not
 * projected): the three cross-collection security rules compare
 * objects × permissions × books, `validateWidgetBindings` resolves widget
 * bindings against datasets (#7529). Widening the snapshot is a one-key edit
 * here plus a `CONTEXT_STACK_KEYS` entry, made when a rule that RESOLVES
 * REFERENCES INTO the collection actually crosses the wall — or [#32666] when
 * a write type's verdict needs the collection's entries as JUDGED SUBJECTS
 * (below) — never in advance.
 *
 * [#32666] Judged subjects are the second, narrower admission, and `flows` and
 * (#41954) `hooks` are the collections admitted on it. An OBJECT write can break a live flow
 * without touching it: the object makes a field `readonly`, and a `runAs:'user'`
 * flow that writes the field becomes a silent no-op (`flow-update-readonly-field`).
 * The verdict is about the flow, so the flow has to be in the snapshot — not as
 * something a reference resolves into, but as the entry a rule judges against
 * the written object. Three properties keep the admission as narrow as that:
 *
 * - Only the members that DECLARE the subject judge it. The gate withholds
 *   every {@link SUBJECT_ONLY_CONTEXT_KEYS} collection from its ordinary
 *   differential, so every rule of the door — `validatePresetComparands` and
 *   `validateStackExpressions` included, which walk `stack.flows` — judges
 *   exactly the snapshot it judged before the collection was carried. The
 *   subjects reach a separate SUBJECT differential that runs the
 *   reference-integrity suite with `subjectPass` set, which runs only its
 *   members declaring `subjects: ['flows']` (`validateReadonlyFlowWrites`).
 *   The host carries the WRITTEN package's live flows on an `object` write,
 *   and on a `permission` write (`validateDeciderWriteUngranted`), and its live
 *   hooks on an `object` write (`validateHookConditionTraversals`, the one
 *   member declaring `subjects: ['hooks']`).
 * - On a write of the subject's own type (a `flow` write), the gate drops the
 *   context copy, so the written flow stays the sole member of its collection
 *   and its findings keep the positional `flows[0]` spelling the flow-write
 *   wire has always carried.
 * - The subject differential has the ordinary differential's three passes, so
 *   a flow already broken on the tenant is in the stored universe and is not
 *   charged to the object write; only the conflicts this write ADDS refuse it.
 *   Its objects are `subjectObjects` when the host states them (the publish
 *   batch's fold WITHOUT the written object's own draft, so the stored self is
 *   the live body), `objects` otherwise; its permission sets are
 *   `subjectPermissions`, the same way, on a permission-set write. Such a write
 *   over a stored set has two passes, not three: the stored universe takes the
 *   baseline's place (`runRuntimeAuthoringRules` says why).
 *
 * [commit a227afa41] `positions` / `apps` are the measured limit of that sentence, and
 * the reason it now says RESOLVES rather than reads. `security-role-word`
 * crossed the wall reading both collections, and they are still not carried:
 * the rule judges each identifier and label on its own, so the universe it
 * needs for a position write is the written position, which
 * {@link TYPE_TO_STACK_KEY} supplies by mapping the type. A context row would
 * add a sibling whose finding is produced byte-identically in both
 * differential passes and cancels — inert, at one indexed `sys_metadata` read
 * per publish for each collection added. The full argument, and the ⛔ that
 * goes with it, lives on those two rows of the mapping table.
 *
 * [#13977] "Derived from this shape" is now the mechanism and not only the
 * intent: the second half of that edit is DEMANDED by the compiler rather than
 * remembered. Add a key here and this package stops building until the
 * collection has its row below — see {@link CONTEXT_STACK_KEYS} for what the
 * old `satisfies` clause could not ask, and what silently happened when the
 * row was forgotten.
 */
export interface RuntimeStackContext {
  /**
   * The live object declarations (registry + tenant overlay), as authored.
   *
   * Objects are the resolution universe almost every rule needs: `record.<field>`
   * in a CEL predicate, a flow node's target object, a template path. This is
   * where the runtime is strictly BETTER informed than `os lint`, which sees one
   * package's config file and has to hedge.
   */
  objects?: readonly unknown[];
  /**
   * The live permission-set declarations (stack key `permissions`).
   *
   * [#8309] The collection the three cross-collection security rules compare
   * against. Without it a per-write snapshot holds exactly ONE permission set
   * (the written item), so `security-master-detail-ungranted` reads every
   * detail object the tenant's OTHER sets grant as ungranted — measured as 38
   * phantom findings per-write vs 4 whole-stack over the shipped corpus
   * (PR #7886). `security-book-audience-unknown-set` needs the set NAMES to
   * resolve a book's `audience.permissionSet` for the same reason.
   */
  permissions?: readonly unknown[];
  /**
   * The live documentation-book declarations (stack key `books`).
   *
   * [#8309] Carried so a `book` write is judged with its siblings present and
   * replace-not-erase semantics apply to it (an updated book must not read as
   * a second book of the same name), and so book-derived findings cancel in
   * the differential for every other write type.
   */
  books?: readonly unknown[];
  /**
   * The live dataset declarations (stack key `datasets`).
   *
   * [#7529] The resolution universe `validateWidgetBindings` links a widget's
   * `dataset` / `dimensions` / `values` against. Without it a per-write
   * dashboard snapshot holds no datasets at all, so every widget on a fully
   * legitimate board reads as dangling — measured as 3 phantom
   * `widget-dataset-unknown` errors on a 3-widget board bound to a real
   * dataset, vs 0 with the collection carried (and the genuinely dangling
   * binding still yields exactly its 1 true error). Carrying it in BOTH
   * passes also cancels dataset-level findings (`measure-aggregate-incoherent`
   * is judged per dataset, independent of any widget) in the differential, so
   * a stored dataset's pre-existing condition is not this write's to answer
   * for (#4463 D4).
   *
   * [#19143] Since `dataset` joined {@link TYPE_TO_STACK_KEY} this collection is
   * also the one a DATASET write lands inside, with the same replace-not-erase
   * semantics `objects` / `permissions` / `books` already had — so an updated
   * dataset is not read as a second dataset of its own name. The cancellation
   * described above is unchanged and is what keeps a stored dataset's condition
   * off an unrelated publish; it is now also what keeps the tenant's OTHER
   * datasets off this one.
   */
  datasets?: readonly unknown[];
  /**
   * [#32666] The written package's live flow declarations (stack key `flows`),
   * carried as judged subjects (see the interface's docblock) on an OBJECT
   * write, and on a PERMISSION-SET write, where `validateDeciderWriteUngranted`
   * reports an approval flow whose step the written set no longer allows.
   *
   * `validateReadonlyFlowWrites` judges each against the candidate's objects:
   * an object write that makes a field `readonly` while a carried `runAs:'user'`
   * flow writes it adds a `flow-update-readonly-field` finding located on that
   * flow (`readonlyWhen` adds the `-when` advisory), and the object write is
   * refused for it — the admin is told, at that moment, which flow still writes
   * the field. A finding the stored universe already holds is not charged.
   *
   * ⛔ Not carried on a `flow` write: the gate ignores it there
   * ({@link SUBJECT_ONLY_CONTEXT_KEYS}). Flows of other packages are out of
   * scope, by the ruling that admitted this collection; so are hook and action
   * bodies, which are judged on their own writes.
   */
  flows?: readonly unknown[];
  /**
   * [#41954] The written package's live hook declarations (stack key `hooks`),
   * carried as judged subjects on an OBJECT write, for the hooks' `condition`
   * alone. `validateHookConditionTraversals` judges each against the
   * candidate's objects: a write that makes a field a reference while a live
   * hook's condition reads through it (`record.x.name`) adds the finding the
   * hook's own write is refused with, located on that hook, and the object
   * write is refused for it. A finding the stored universe already holds is
   * not charged.
   *
   * ⛔ Not carried on a `hook` write: the gate ignores it there
   * ({@link SUBJECT_ONLY_CONTEXT_KEYS}). Hooks of other packages are out of
   * scope, as flows of other packages are.
   */
  hooks?: readonly unknown[];
}

/**
 * [#32666] The context collections carried only as JUDGED SUBJECTS of another
 * write type, never as the universe a write of their own type lands in.
 *
 * On a write of a collection's own type the gate drops the context copy, so the
 * written item is the sole member of its collection, exactly as before the
 * collection was carried: `flows[0]` IS the written flow, its findings keep the
 * positional spelling ({@link nameKeyFindingPath}), and the flow write's
 * verdict is the one it always was. On every other write type the collection is
 * an ordinary context collection: in every pass, name-keyed on the wire.
 */
export const SUBJECT_ONLY_CONTEXT_KEYS: ReadonlySet<keyof RuntimeStackContext> = new Set(['flows', 'hooks']);

/**
 * Which package a write belongs to, and what that package is allowed to reach.
 *
 * [#9612] The maintainer's ruling, verbatim, is the product decision this type
 * exists for:
 *
 * > 大客户(420 个对象),就不应该出现在一个软件包中啊,这就是划分软件包的价值。
 * > 客户开发开发,校验是否也应该基于软件包
 * > 当然这里面要考虑系统对象
 *
 * A tenant that has grown to 420 objects is not ONE package — it is many — and
 * judging one package's write against all 420 is validating against the wrong
 * unit, not merely validating slowly. A package's declared `dependencies`
 * bound what it MAY reference, so `package + declared deps + platform/system`
 * is a closure the platform computes EXACTLY rather than estimates. That is
 * what separates this from "narrow to whatever the rule can be proven to
 * reach", which was considered and refused: a per-rule proof is a second
 * opinion that drifts the moment a rule changes.
 *
 * ⛔ Absent — or carrying a package whose dependency declaration cannot be
 * read — narrows NOTHING. The whole collection is handed over, exactly as
 * before. The fallback direction is deliberate and is the opposite of a size
 * threshold: an unknown provenance buys MORE validation input, never less, so
 * the gate never stops judging (the fail-open commit c7655d472 closed, #9261, ADR-0110 D3: the
 * shape this card was explicitly forbidden from re-creating).
 */
export interface RuntimePackageScope {
  /** The package the written item belongs to. */
  packageId: string;
  /**
   * Every OTHER package this one may reference — the transitive closure of the
   * written package's declared `dependencies`. Resolved by the host, which is
   * the side that holds the package registry; this module only reads the set.
   */
  dependencies: readonly string[];
  /**
   * [#46731] `true` for a package whose manifest the platform keeps fixed (the
   * organization customization package): it can declare no dependency, so the
   * target of a field it holds is not judged against the closure
   * ({@link fieldTargetsOutsideClosure}). Every other reader ignores it.
   */
  dependenciesFixed?: boolean;
  /**
   * [#47982] Names of the written package's own objects that are still drafts.
   * They stay outside the closure, so no verdict moves: `validateListViewFieldRefs`,
   * `validatePageObjectBindings`, `validateFlowTriggerReadiness` and
   * `validateObjectReferences` word their refusal by it (publish the
   * object, `ownDraftObjectWords`). Stated by the host only once one of them
   * refused the write. Every other reader ignores it.
   */
  ownDraftObjects?: readonly string[];
}

/** The empty limb-5 set: no object is reached through a dataset (#30005). */
const NO_NAMES: ReadonlySet<string> = new Set<string>();

/**
 * `objects` reduced to the written item's package closure (#9612).
 *
 * An object survives when ANY of these holds — the four limbs are the closure
 * the ruling names, and each one is load-bearing:
 *
 *  1. it is a **platform / system object** ({@link isSystemObject}, imported
 *     rather than re-decided). ⛔ Unconditional: a package legitimately
 *     references `sys_*` objects it never declares a dependency on, and a
 *     closure that dropped them would manufacture "unresolved reference"
 *     findings that describe nothing — the false-positive class PR #7886
 *     already paid for on the `permissions` collection;
 *  2. it carries **no package provenance** — a tenant-authored overlay row.
 *     Nothing declares what such a row may reference, so nothing bounds it and
 *     it is kept. Conservative by construction;
 *  3. it belongs to the **written package** itself;
 *  4. it belongs to one of that package's **declared dependencies**.
 *
 * [#30005] A fifth limb, stated by the caller and empty unless it says so:
 *
 *  5. it is the **base object of a dataset the written item binds**
 *     ({@link datasetBoundObjectNames}, for a dashboard or report write; the
 *     snapshot builder states it, this public spelling never does).
 *     `datasets` is never narrowed — a dashboard may bind a dataset of a
 *     package it declares, over an object of a package that one declares, and
 *     the dataset door binds it against the dataset's own object — so a
 *     filter key on that binding is judged against that object. A dataset the
 *     reader is refused is another question, answered by the host
 *     (`datasetReadRefusals`, #48246). Without
 *     this limb the object fell out of the snapshot while its dataset stayed,
 *     and `widget-filter-field-unknown` / `report-filter-field-unknown` took
 *     their "object absent" skip: a misspelled key published and every reader
 *     got an empty tile or an error panel.
 *
 * Pure, allocation-light, and total: a non-object member is kept rather than
 * inspected, because deciding it is not this function's job.
 */
export function narrowObjectsToPackageClosure(
  objects: readonly unknown[],
  scope: RuntimePackageScope | undefined,
): readonly unknown[] {
  return narrowObjectsToWriteClosure(objects, scope, NO_NAMES);
}

/**
 * {@link narrowObjectsToPackageClosure} with limb 5 stated — the one
 * implementation of both; the public spelling states an empty limb 5, so its
 * signature and answer are the four-limb ones they always were (#30005).
 */
function narrowObjectsToWriteClosure(
  objects: readonly unknown[],
  scope: RuntimePackageScope | undefined,
  datasetBoundObjects: ReadonlySet<string>,
): readonly unknown[] {
  if (!packageScopeInForce(scope)) return objects;
  const reachable = new Set<string>([scope.packageId, ...scope.dependencies]);
  return objects.filter((entry) => {
    if (!entry || typeof entry !== 'object') return true;
    const owner = (entry as AnyRec)[PACKAGE_PROVENANCE_KEY];
    // Limb 2 — no provenance, or the registry's rehydration sentinel, which
    // marks an overlay row rather than a real package (`registry.ts`'s
    // `isArtifactBacked` reads it the same way).
    if (typeof owner !== 'string' || owner === '' || owner === OVERLAY_PROVENANCE_SENTINEL) return true;
    // Limbs 3 and 4.
    if (reachable.has(owner)) return true;
    // Limb 5 — reached through a dataset the written item binds (#30005).
    const name = (entry as AnyRec).name;
    if (typeof name === 'string' && datasetBoundObjects.has(name)) return true;
    // Limb 1 — checked last only because it is the rarest, never because it is
    // the weakest: it is the one limb with no escape.
    return isSystemObject(entry as AnyRec);
  });
}

/**
 * The base objects of the datasets a written dashboard or report binds (#30005)
 * — limb 5 of {@link narrowObjectsToPackageClosure}.
 *
 * Read off the item at the positions the two dataset filter-key rules read:
 * a dashboard's `widgets[].dataset` (`validateWidgetBindings`, whose
 * dashboard-level filters resolve through the same widget datasets), a
 * report's `dataset` and each joined block's `dataset`
 * (`validateReportRuntimeFilters`). Each name is resolved against the carried
 * `datasets` collection, which is never narrowed; a name that resolves to
 * nothing contributes nothing (`widget-dataset-unknown` /
 * `chart-dataset-unknown` own that typo).
 *
 * ⛔ Every other write type answers the empty set, and that is the point, not
 * an omission. Limb 5 re-admits an object the package did not declare, and a
 * write that names an OBJECT directly is judged against the closure on
 * purpose: a flow trigger, a list view or a dataset's base object outside it
 * is refused (`flow-trigger-unknown-object` at `error` under a closure,
 * `list-view-object-outside-closure`, `page-object-outside-closure` for a page
 * or a block on it, the closure fix line on `object-reference-unknown`). A
 * list view's `chart.dataset` re-admitting the object the view lists would wave that verdict through. A dashboard or report
 * reaches an object only THROUGH a dataset, and the dataset door is what binds
 * it, so the re-admitted object is exactly the universe the door resolves the
 * filter in.
 *
 * Only the base object: a dotted key whose hop lands on an object the snapshot
 * still does not carry stays the rules' "unknowable" skip — never a refusal.
 */
export function datasetBoundObjectNames(
  type: string,
  item: unknown,
  datasets: readonly unknown[] | undefined,
): ReadonlySet<string> {
  if (type !== 'dashboard' && type !== 'report') return NO_NAMES;
  if (!item || typeof item !== 'object' || !Array.isArray(datasets) || datasets.length === 0) return NO_NAMES;
  const body = item as AnyRec;
  const bound = new Set<string>();
  const note = (v: unknown): void => {
    if (typeof v === 'string' && v !== '') bound.add(v);
  };
  if (type === 'dashboard') {
    for (const w of Array.isArray(body.widgets) ? body.widgets : []) {
      if (w && typeof w === 'object') note((w as AnyRec).dataset);
    }
  } else {
    note(body.dataset);
    for (const b of Array.isArray(body.blocks) ? body.blocks : []) {
      if (b && typeof b === 'object') note((b as AnyRec).dataset);
    }
  }
  if (bound.size === 0) return NO_NAMES;
  const objects = new Set<string>();
  for (const ds of datasets) {
    if (!ds || typeof ds !== 'object') continue;
    const { name, object } = ds as AnyRec;
    if (typeof name === 'string' && bound.has(name) && typeof object === 'string' && object !== '') {
      objects.add(object);
    }
  }
  return objects;
}

/**
 * [#46631, #46731] The objects a field of a write under `scope` may not point
 * at (a lookup's or master-detail's `reference`, a roll-up's
 * `summaryOperations.object`), each with the package that defines it: every
 * object {@link narrowObjectsToPackageClosure} leaves out. One rule for the
 * fields of a package's own object and for those an `object_extension` adds.
 *
 * Empty with no closure in force, and for a package that can declare no
 * dependency (`dependenciesFixed`): what it cannot declare is not asked of it.
 *
 * ONE function for the publish gate and Studio's object picker, so the picker
 * offers what the gate accepts. The `object_extension` item gate
 * (`objectExtensionItemRefusal` in `@objectstack/metadata-protocol`) judges the
 * EXTENDED object only, a draft's included, and leaves these targets to the
 * publish.
 */
export function fieldTargetsOutsideClosure(
  objects: readonly unknown[],
  scope: RuntimePackageScope | undefined,
): ReadonlyMap<string, string> {
  if (!packageScopeInForce(scope) || scope.dependenciesFixed === true) return new Map();
  const inside = new Set(narrowObjectsToPackageClosure(objects, scope));
  return new Map(objects.flatMap((entry): Array<[string, string]> => {
    if (inside.has(entry)) return [];
    // Left out means it carries both: a name and a real package's id.
    const { name, [PACKAGE_PROVENANCE_KEY]: owner } = entry as AnyRec;
    return typeof name === 'string' ? [[name, owner as string]] : [];
  }));
}

/**
 * [#46731] {@link fieldTargetsOutsideClosure} for a write that carries fields,
 * less the objects the same install or copy writes: those come with it, so a
 * copy also carries a field its source holds.
 */
function undeclaredFieldTargetsFor(args: {
  type: string;
  context?: RuntimeStackContext;
  packageScope?: RuntimePackageScope;
  plannedObjectNames?: readonly string[];
}): { undeclaredFieldTargets?: ReadonlyMap<string, string> } {
  if (args.type !== 'object' && args.type !== 'object_extension') return {};
  const planned = new Set(args.plannedObjectNames);
  const outside = [...fieldTargetsOutsideClosure(args.context?.objects ?? [], args.packageScope)]
    .filter(([name]) => !planned.has(name));
  return outside.length > 0 ? { undeclaredFieldTargets: new Map(outside) } : {};
}

/**
 * [#44031, #46695, #46730] `deploymentObjectNames` for a write that reads it,
 * with the objects the same install or copy writes. A host that supplied no
 * object at all states an empty set, planned names or not: nothing is judged.
 */
function deploymentObjectNamesFor(args: {
  type: string;
  context?: RuntimeStackContext;
  packageScope?: RuntimePackageScope;
  plannedObjectNames?: readonly string[];
}): { deploymentObjectNames?: ReadonlySet<string> } {
  const carriesFields = args.type === 'object' || args.type === 'object_extension';
  const planned = carriesFields ? args.plannedObjectNames ?? [] : [];
  const stated = args.type === 'object'
    || ((args.type === 'page' || carriesFields) && packageScopeInForce(args.packageScope))
    || planned.length > 0;
  if (!stated) return {};
  const held = objectNamesOf(args.context?.objects);
  return { deploymentObjectNames: held.size === 0 ? held : new Set([...held, ...planned]) };
}

/** [#46730] The written object's name, with its live self where `objects` holds one. */
function writtenObjectOf(
  item: unknown,
  objects: readonly unknown[] | undefined,
): { name: string; live?: { fields?: unknown } } {
  const name = String((item as AnyRec).name);
  const live = objects?.find((entry) => !!entry && typeof entry === 'object' && (entry as AnyRec).name === name);
  return { name, ...(live !== undefined ? { live: live as { fields?: unknown } } : {}) };
}

/** Every name in an object collection, narrowed or not. */
function objectNamesOf(objects: readonly unknown[] | undefined): ReadonlySet<string> {
  const names = (objects ?? []).map((entry) => (entry as AnyRec | null | undefined)?.name);
  return new Set(names.filter((name): name is string => typeof name === 'string' && name !== ''));
}

/**
 * Whether `scope` narrows anything (#9612): a stated, non-empty package id.
 *
 * ONE predicate for both readers — {@link narrowObjectsToPackageClosure}, and
 * {@link runRuntimeAuthoringRules} when it tells the rules a closure is in
 * force (`AuthoringRuleContext.packageScope`, #24563) — so a rule can never be
 * told "judged under a closure" about a snapshot that was not narrowed, or the
 * reverse.
 */
function packageScopeInForce(scope: RuntimePackageScope | undefined): scope is RuntimePackageScope {
  return !!scope && typeof scope.packageId === 'string' && scope.packageId !== '';
}

/**
 * The provenance key the registry stamps an item's owning package onto.
 * `registry.ts` writes it (`_packageId = this.getObjectOwner(fqn)?.packageId`)
 * and `listItems` tags with it, which is why the closure can be read off the
 * collection the host already hands over instead of needing a second lookup.
 */
const PACKAGE_PROVENANCE_KEY = '_packageId';

/**
 * The value `_packageId` carries for a row rehydrated from `sys_metadata`
 * rather than delivered by a package. Not a package id — `registry.ts` tests
 * for exactly this string before treating an item as artifact-backed — so the
 * closure reads it as "unpackaged" (limb 2) rather than as a package nobody
 * declared a dependency on.
 */
const OVERLAY_PROVENANCE_SENTINEL = 'sys_metadata';

/**
 * The package closure a write by `packageId` is judged against (#9612): the
 * package and the transitive closure of the `dependencies` its manifest
 * declares. ONE walk for the server's publish gate and Studio's object
 * pickers, so the two cannot disagree about what a package may reference.
 *
 * [epic #31527 child R2] The walk lives in `@objectstack/metadata-core`
 * (`package-closure.ts`, its docblock is the contract), beside the App-pair
 * widening and the package-scoped resolution closure that read it, so the
 * readers inside objectql's lean entry read the same walk. Re-exported here
 * under its name, so this package's surface is unchanged.
 */
export { resolvePackageClosure } from '@objectstack/metadata-core';

/**
 * The context collections the snapshot carries, in stack-key order — DERIVED
 * from {@link RuntimeStackContext}, not listed (#13977).
 *
 * ## What the spelling this replaces could not ask
 *
 * It was a hand-written literal carrying `as const satisfies readonly (keyof
 * RuntimeStackContext)[]`. That clause asks that every entry it NAMES is a real
 * context key — validity. It does not ask that every context key HAS an entry —
 * completeness, which the docblock on {@link RuntimeStackContext} nevertheless
 * claimed ("derived from this shape and keeps the two from drifting"). Declared,
 * not enforced.
 *
 * The cost was not a missing member, it was a WRONG VERDICT.
 * {@link buildRuntimeWriteSnapshots} fills the snapshot by iterating this set, so
 * a collection declared on the interface and absent here is never carried: the
 * host passes it in, the gate drops it, and every rule resolving references into
 * that collection judges a universe that is empty — findings that look correct
 * against something that is not there (the `shyx_customer_ds` shape). Measured
 * before this card: adding `widgets?: readonly unknown[]` to the interface and
 * rebuilding left `pnpm --filter @objectstack/lint build` at **exit 0** with
 * nothing in this package red. The only red was second-order and one package
 * over — `protocol.ts`'s `-?` accumulator in `@objectstack/metadata-protocol`,
 * about a different constant, naming this one nowhere. The same asymmetry #13390
 * removed from `NAME_KEYED_STACK_KEYS` and #13768 from
 * `CLOSURE_CONTEXT_KEY_BY_TYPE`.
 *
 * ## Why a keyed record, and why that is a derivation rather than an assertion
 *
 * A type's keys cannot be materialised as values, so the derivation needs
 * exactly one runtime spelling to derive FROM, and the job is to make that
 * spelling impossible to leave incomplete. {@link CONTEXT_STACK_KEY_ORDER} is
 * that spelling and the mapped type pins it in BOTH directions: `-?` over `keyof
 * RuntimeStackContext` demands a row per collection (a missing one is a type
 * error naming the collection, in this file, at `tsc --noEmit` and at the DTS
 * build), and the object-literal excess-property check refuses a row for a
 * collection the interface no longer has. The array is then computed, so it
 * cannot disagree with the record.
 *
 * That is `protocol.ts`'s `-?` accumulator, the mechanism this repo already
 * proves. #13768 had to settle for a completeness ASSERTION beside its constant
 * only because the type lived one package away and the set was not readable
 * there as a value; here both inputs are in this file, so the stronger shape is
 * available and is what ships.
 *
 * ## Order is load-bearing, so the derivation preserves it (measured, #13977)
 *
 * The order this encodes reaches two places, and it was worth measuring before
 * choosing a spelling — a mapped type does not guarantee declaration order:
 *
 * - **The snapshot's own key order.** The loop in
 *   {@link buildRuntimeWriteSnapshots} inserts in this order, so it is what
 *   `Object.keys(baseline)` yields — read as a VALUE by
 *   `runtime-gate.derived-name-keys.test.ts`, which feeds it to
 *   {@link deriveNameKeyedStackKeys} and asserts an ORDERED result.
 * - **The derived alternation.** {@link deriveNameKeyedStackKeys} filters in
 *   context order by contract ("Order follows `contextStackKeys`, deliberately"),
 *   and {@link buildTopLevelIndexPattern} interpolates that order into
 *   {@link TOP_LEVEL_INDEX}. Reordering does not change what the pattern MATCHES
 *   — the `\[` anchor defeats prefix shadowing, pinned in both orders — but it
 *   does change the pattern's `source`, which #13390 keeps byte-identical to the
 *   literal it replaced on purpose.
 *
 * So the requirement is: preserve the author's order. This spelling does, and
 * that is the reason it is a keyed record rather than any union-to-tuple trick:
 * `Object.keys` returns own enumerable string keys in declaration order
 * (ECMAScript `OrdinaryOwnPropertyKeys`), so the order below IS the stack-key
 * order, chosen here and readable here. Integer-like keys would sort ahead of
 * insertion order, which is why that rule is stated rather than assumed — a
 * stack key is an interface property name and never one of those.
 *
 * Ordering is pinned by `runtime-gate.derived-context-keys.test.ts` end to end,
 * because the pre-existing ordered pin could not see all of it: it filters
 * `datasets` out (no write type maps into it), so swapping `datasets` with a
 * neighbour left that assertion green.
 */
const CONTEXT_STACK_KEY_ORDER = {
  objects: true,
  permissions: true,
  books: true,
  datasets: true,
  // [#32666] Last, so the four collections ahead of it keep their order, their
  // snapshot key order and the derived pattern's source.
  flows: true,
  // [#41954] After it, for the same reason.
  hooks: true,
} as const satisfies { [K in keyof RuntimeStackContext]-?: true };

/**
 * The context collections the snapshot carries, in stack-key order. Derived
 * facts: every entry is a key of {@link RuntimeStackContext} AND a stack key
 * some runtime-wired rule reads (`runtime-gate.test.ts` pins membership);
 * every key of {@link RuntimeStackContext} has an entry (#13977 — the record
 * above, held by the compiler).
 *
 * `Object.keys` types as `string[]`, so the read-back is asserted. It is the one
 * assertion in the derivation and it is sound by construction: the record is
 * compiler-pinned to exactly `keyof RuntimeStackContext`, and `Object.keys`
 * returns exactly that record's own enumerable string keys. ⛔ Do not widen this
 * back into a literal — the list would stop being derived and the interface
 * would stop being the single source it says it is.
 */
const CONTEXT_STACK_KEYS = Object.keys(CONTEXT_STACK_KEY_ORDER) as readonly (keyof RuntimeStackContext)[];

/** One rule's verdict at the runtime surface, carrying which rule produced it. */
export interface RuntimeGateResult {
  /** Findings the written item ADDED, severity `error` — the reason to refuse the write. */
  errors: AuthoringFinding[];
  /** Findings the written item added at `warning` / `info`. Never blocks (#4463 P1). */
  advisories: AuthoringFinding[];
  /** Names of the registry rules that actually ran, in registry order. */
  rulesRun: string[];
}

/**
 * The rules the runtime publish gate runs for a write of `type` — read off
 * {@link AUTHORING_RULES}, never a list of its own.
 *
 * @param type Singular metadata type name (`flow`, `object`, …).
 */
export function runtimeAuthoringRulesFor(type: string): readonly AuthoringRule[] {
  return AUTHORING_RULES.filter(
    (r) => r.surfaces.includes('runtime-publish') && (r.runtimeTypes ?? []).includes(type),
  );
}

/** Every singular metadata type at least one rule gates at the runtime surface. */
export function runtimeGatedTypes(): string[] {
  const types = new Set<string>();
  for (const rule of AUTHORING_RULES) {
    if (!rule.surfaces.includes('runtime-publish')) continue;
    for (const t of rule.runtimeTypes ?? []) types.add(t);
  }
  return [...types].sort();
}

/** The stack key a metadata type occupies in a stack view, or null when unmapped. */
export function stackKeyForType(type: string): string | null {
  return TYPE_TO_STACK_KEY[type] ?? null;
}

/**
 * Stable identity of a finding, so two rule passes can be set-differenced.
 *
 * [#42467] A `related-list-ref-unknown` finding is keyed without the clause
 * that spells its parent's inbound relationships
 * ({@link relatedListRefStableMessage}): a write that adds a relationship to
 * that parent (an object save adding a lookup to it) respells a stored
 * dangling name's sentence without making it this write's.
 *
 * [#42969] A `related-list-group-not-body` finding is keyed without the
 * relationships its group's entry names
 * ({@link relatedListGroupNotBodyStableMessage}), for the same reason: a save
 * of the named child that adds a lookup to the parent respells it.
 *
 * [#37397] The two transfer-cascade findings that say why an object is
 * ineligible are keyed without that reason
 * ({@link transferCascadeStableMessage}): a parent save that swaps one reason
 * for another respells a stored cascade that could not run before it either.
 *
 * Every other rule keeps its whole sentence (`lintDuplicateFieldLabels` relies
 * on that).
 */
const fingerprint = (f: AuthoringFinding) => `${f.rule}\u0000${f.where}\u0000${f.path}\u0000${stableMessage(f)}`;

/** The part of a finding's sentence that says what is wrong, for {@link fingerprint}. */
function stableMessage(f: AuthoringFinding): string {
  switch (f.rule) {
    case RELATED_LIST_REF_UNKNOWN:
      return relatedListRefStableMessage(f.message);
    case RELATED_LIST_GROUP_NOT_BODY:
      return relatedListGroupNotBodyStableMessage(f.message);
    case TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER:
    case TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE:
      return transferCascadeStableMessage(f.message);
    case EXPRESSION_INVALID:
      return hookConditionTraversalStableMessage(f.message);
    default:
      return f.message;
  }
}

/**
 * The snapshots the gate judges one write against, or `null` when no snapshot
 * can be built (unmapped type, non-object body).
 *
 * Exported (#8309) so the tests that measure per-write vs whole-stack
 * agreement exercise the REAL construction instead of a hand-kept mirror —
 * `validate-security-posture.runtime-surface.test.ts` used to mirror this
 * logic in a local `wouldGateAdd`, which is exactly the drift surface a
 * snapshot change here would have missed.
 *
 * Shape:
 * - The baseline carries every context collection ({@link CONTEXT_STACK_KEYS})
 *   WITHOUT the written item. Anything found there is somebody else's
 *   pre-existing condition and is not this write's to answer for (#4463 D4).
 *   Carrying the sibling collections in BOTH passes is what makes their
 *   findings cancel in the diff — and what gives the cross-collection rules
 *   the sibling collection they compare against, so the per-write verdict
 *   agrees with the whole-stack one instead of inventing findings (the
 *   38-vs-4 measurement, PR #7886).
 * - The candidate is the same context with this write's item added. When the
 *   written type IS one of the context collections (an `object`, `permission`,
 *   `book` or `dataset` write), the item REPLACES its stored self rather than
 *   appearing beside it — otherwise an update reads as a duplicate name, and
 *   for `objects` every lookup in the tenant's model would read as dangling.
 *   For any other type the item is the sole member of its own collection, so
 *   index-0 paths in the findings are unambiguously this write.
 * - [#22118] The gate also judges a third snapshot on an update into a
 *   context collection, the STORED universe — see
 *   {@link buildRuntimeWriteSnapshotSet}, which this function reads its two
 *   snapshots off. It is not returned here: this signature is on both package
 *   entries, and the third snapshot is the gate's own business.
 *
 * Cost (the #4463 D2 question, measured rather than assumed): built per
 * write, never cached. The construction is one filter + one spread over the
 * written type's collection; the sibling collections are passed by reference.
 * Over the shipped corpus (30 objects, 10 permission sets, 1 book) that is
 * microseconds on a PUBLISH (never a draft autosave, D1) — a cache would buy
 * nothing and would need cross-org invalidation the gate has no seam for. An
 * update into a context collection pays one more spread, for the stored
 * universe.
 */
export function buildRuntimeWriteSnapshots(args: {
  /** Singular metadata type of the item being written. */
  type: string;
  /** The item body as it will be persisted. */
  item: unknown;
  /** Live resolution context from the host runtime. */
  context?: RuntimeStackContext;
  /**
   * [#9612] The written item's package and what it may reach. Omitted — or
   * carrying a package whose dependencies the host could not read — hands the
   * rules the WHOLE `objects` collection, exactly as before.
   */
  packageScope?: RuntimePackageScope;
}): { baseline: AnyRec; candidate: AnyRec } | null {
  const set = buildRuntimeWriteSnapshotSet(args);
  return set ? { baseline: set.baseline, candidate: set.candidate } : null;
}

/**
 * {@link buildRuntimeWriteSnapshots}' baseline and candidate, plus — on an
 * UPDATE into a context collection — `stored` (#22118).
 *
 * Exported for the pins in `runtime-gate.stored-self-baseline.test.ts` and for
 * that only — it is on neither package entry.
 *
 * `stored` is the STORED universe: the baseline with the written item's stored
 * self put back, at the slot the item takes in the candidate. Present only on
 * an update into a context collection — a create has no stored self, and a
 * non-context type's item is never carried as context — so in every other case
 * the gate runs exactly the two passes it always ran.
 *
 * It exists because the baseline alone answers the wrong question for a
 * SIBLING's finding that needs the written item present: a detail's
 * `lookupColumns` entry is judged against its master only when the master is
 * in the snapshot, so with the master dropped the baseline cannot hold the
 * finding, and a label-only master save was charged with a stored detail's
 * condition. The stored universe holds it.
 *
 * Its slot is the point: every sibling sits at the same index in all three
 * snapshots, and the stored self sits where the candidate puts the item, so a
 * positional path names the same entry in `stored` as in `candidate`.
 * {@link runRuntimeAuthoringRules} reads only the `stored` findings located on
 * ANOTHER entry; the stored self's own findings never cancel anything.
 */
export function buildRuntimeWriteSnapshotSet(
  args: Parameters<typeof buildRuntimeWriteSnapshots>[0],
): { baseline: AnyRec; candidate: AnyRec; stored?: AnyRec } | null {
  const stackKey = stackKeyForType(args.type);
  if (!stackKey) return null;
  if (!args.item || typeof args.item !== 'object') return null;

  const item = args.item as AnyRec;
  const itemName = typeof item.name === 'string' ? item.name : undefined;

  const baseline: AnyRec = {};
  // [#22118] The written item's stored self(ves), in stored order — what the
  // filter below drops from the baseline. Two only when two stored entries
  // (illegitimately) share the name; both go back into `stored`.
  let storedSelf: readonly AnyRec[] = [];
  for (const key of CONTEXT_STACK_KEYS) {
    // [#9612] `objects` — and only `objects` — is reduced to the written
    // item's package closure. The other collections are already bounded
    // by what a tenant authors (permission sets, books, datasets), and the
    // measured bill is entirely in what the rules walk over `objects`.
    //
    // ⭐ Narrowing here rather than at either call site is what makes this ONE
    // change covering BOTH doors: every gated write type is built through this
    // function, so a flow publish and an object publish are narrowed by the
    // same rule and cannot drift into two policies.
    //
    // ⛔ Applied to BOTH passes, necessarily. The gate's verdict is
    // candidate MINUS baseline, so narrowing one side and not the other would
    // not be a smaller input — it would be a different question.
    //
    // [#30005] `datasets` stays whole, so the objects a written dashboard or
    // report binds THROUGH a dataset are kept beside the closure (limb 5,
    // {@link datasetBoundObjectNames}) — in both passes, by the same rule.
    // [#32666] A judged-subject collection is dropped on a write of its own
    // type, so the written item is the sole member (SUBJECT_ONLY_CONTEXT_KEYS).
    const raw = (key === stackKey && SUBJECT_ONLY_CONTEXT_KEYS.has(key)
      ? []
      : args.context?.[key] ?? []) as readonly AnyRec[];
    const collection = key === 'objects'
      ? (narrowObjectsToWriteClosure(
          raw,
          args.packageScope,
          datasetBoundObjectNames(args.type, item, args.context?.datasets),
        ) as readonly AnyRec[])
      : raw;
    if (key === stackKey) {
      baseline[key] = collection.filter((o) => !itemName || o?.name !== itemName);
      if (itemName) storedSelf = collection.filter((o) => o?.name === itemName);
    } else {
      baseline[key] = collection;
    }
  }
  const siblings = (baseline[stackKey] as readonly AnyRec[] | undefined) ?? [];
  const candidate: AnyRec = { ...baseline, [stackKey]: [...siblings, item] };
  if (storedSelf.length === 0) return { baseline, candidate };
  const stored: AnyRec = { ...baseline, [stackKey]: [...siblings, ...storedSelf] };
  return { baseline, candidate, stored };
}

/**
 * Whether a finding's RAW path (positional, as the rules emit it) positively
 * names a collection entry other than the written item (#22118).
 *
 * It answers the ruling's "located on" question for the third pass, and it
 * answers it once for every rule — it keys on the path's spelling, ⛔ never on
 * which rule emitted it: a per-rule exemption would be a second policy beside
 * the one differential every door rule reads. It reads the three spellings the
 * door's rules locate an entry with:
 *
 *  - **positional** — `objects[3].fields.m.lookupColumns[0]`: the entry at
 *    that index of a collection the snapshot carries. The written item is the
 *    one at `writtenSlot` of its own collection ({@link buildRuntimeWriteSnapshots}
 *    puts the stored self and the item there, and every sibling at the same
 *    index in every snapshot);
 *  - **name-keyed** — `objects.acme_invoice.validations.x.regex`: the entry
 *    of that name in a collection the snapshot carries;
 *  - **an object named in prose** — `object 'fx_detail' · field 'qty'
 *    readonlyWhen`, the `path` a rule carrying its `where` as its path emits
 *    (`validateStackExpressions`, `lintAutonumberFormats`). Only that spelling
 *    is read — single-quoted, `object` — because it is the one in use.
 *
 * Anything else — a path into a collection the snapshot does not carry, a
 * rule's source file on an `authoring-rule-threw` finding, prose naming
 * something other than an object — is NOT positively located, and answers
 * `false`. That is the deliberate direction: a finding the gate cannot locate
 * keeps today's verdict (judged against the baseline alone), so a location the
 * gate fails to read can leave a sibling's finding charged to a write, and can
 * never wave a written item's own finding through.
 */
export function isLocatedOnAnotherEntry(
  path: string,
  args: {
    /** The snapshot the finding came from (its collections decide what a path can name). */
    snapshot: AnyRec;
    /** The written item's stack key. */
    stackKey: string;
    /** The written item's name. */
    itemName: string;
    /** The written item's index in its own collection. */
    writtenSlot: number;
  },
): boolean {
  const positional = /^([A-Za-z_][A-Za-z0-9_]*)\[(\d+)\]/.exec(path);
  if (positional && Array.isArray(args.snapshot[positional[1]!])) {
    return !(positional[1] === args.stackKey && Number(positional[2]) === args.writtenSlot);
  }
  const named = /^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)(?=[.[]|$)/.exec(path);
  if (named && Array.isArray(args.snapshot[named[1]!])) {
    return !(named[1] === args.stackKey && named[2] === args.itemName);
  }
  const prose = /^object '([A-Za-z_][A-Za-z0-9_]*)'(?=\s|$)/.exec(path);
  if (prose) {
    return !(args.stackKey === stackKeyForType('object') && prose[1] === args.itemName);
  }
  return false;
}

/**
 * The name-keyed stack keys implied by a context shape and a write-type table:
 * the context collections that some write type ALSO lands an item inside.
 *
 * Exported (#13390) as a pure function of its two inputs so the derivation can
 * be exercised on SYNTHETIC sets. The real inputs are four keys that agree with
 * the list they replaced, which shows the answer is right today and cannot show
 * that the DERIVATION is the reason — the property this card buys is about the
 * next widening, so it has to be measured on inputs that widen.
 *
 * Order follows `contextStackKeys`, deliberately: it keeps the derived value
 * comparable to the hand list it replaced position for position, and it keeps
 * the pattern built from it byte-identical to the literal it replaced.
 */
export function deriveNameKeyedStackKeys(
  contextStackKeys: readonly string[],
  writtenStackKeys: Iterable<string>,
): readonly string[] {
  const written = new Set(writtenStackKeys);
  return contextStackKeys.filter((key) => written.has(key));
}

/**
 * `['objects', 'pages']` → `/^(objects|pages)\[(\d+)\](.*)$/` — the top-level
 * index matcher, BUILT from the name-keyed set instead of restating it (#13390).
 *
 * A derived alternation has two hazards a hand-written literal did not, and both
 * are decided here rather than left implicit:
 *
 * - **Escaping.** Every member today is `[a-z]+`, so nothing needs escaping and
 *   nothing would notice if it were skipped. But a stack key is a
 *   {@link RuntimeStackContext} property name, and a quoted one may hold a `.`
 *   or a `-`; an unescaped `.` matches ANY character, which is the silent-failure
 *   direction. Members are escaped rather than trusted — one `replace`.
 * - **Prefix ordering.** Alternation is ordered, so `page|pages` reads as though
 *   the short branch shadows the long one. It does not in THIS pattern: the group
 *   is anchored by `\[`, which fails the short branch and forces the engine to
 *   backtrack into the long one. That is a property of the anchor, not of
 *   alternation — so it is pinned by test with a synthetic `page` / `pages` pair
 *   in BOTH orders, rather than papered over with a longest-first sort that would
 *   silently stop being exercised and would leave the claim untested either way.
 *
 * An empty set yields a pattern matching nothing. Interpolating it would produce
 * `^()\[(\d+)\](.*)$`, which name-keys EVERY top-level index — the failure
 * direction that widens the rewrite instead of narrowing it.
 */
export function buildTopLevelIndexPattern(stackKeys: readonly string[]): RegExp {
  if (stackKeys.length === 0) return /(?!)/;
  const alternation = stackKeys.map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`^(${alternation})\\[(\\d+)\\](.*)$`);
}

/**
 * The stack keys some write type lands an item INSIDE — the VALUES of
 * {@link TYPE_TO_STACK_KEY}, read off the table rather than restated, so a new
 * `type → key` mapping cannot arrive without this set seeing it.
 *
 * Exported for the pin in `runtime-gate.derived-name-keys.test.ts` and for that
 * only — it is not on either package entry. The pin asks, per context
 * collection, whether a top-level index is name-keyed, and it must ask that
 * against the SAME table the gate uses; a test that restated the answer would
 * be a sixth hand-written spelling of the very set this card removed.
 */
export const WRITTEN_STACK_KEYS: ReadonlySet<string> = new Set(Object.values(TYPE_TO_STACK_KEY));

/**
 * The collection-resident stack keys whose TOP-LEVEL index the gate rewrites
 * to a name key before findings leave it (commit def0d3e63) — DERIVED, not listed (#13390).
 *
 * These are the collections a written item lands INSIDE **and** that the
 * context also fills — so a finding's `objects[417]` is an offset into this
 * gate's per-write snapshot, an in-memory array the caller has never seen and
 * cannot enumerate. Every other write type is the sole member of its own
 * collection (`flows[0]` IS this write, trivially stable), and a context-only
 * collection holds no write at all — so both keep their positional spelling.
 *
 * ## Why it is derived
 *
 * That paragraph is not a judgement call, it is two conditions intersected, and
 * both are already written down: the context fills the collection
 * ({@link CONTEXT_STACK_KEYS}) and some write type maps into it
 * ({@link TYPE_TO_STACK_KEY}). Kept as a literal it was the one spelling of that
 * set with NO guard — at the time, `CONTEXT_STACK_KEYS` carried a `satisfies`
 * clause, which is validity, not completeness, and the compiler held nothing
 * else. Omitting a member here did not fail to build, fail a test, or fail a
 * gate; it emitted findings that LOOK correct whose `path` the caller cannot
 * resolve, which is the defect commit def0d3e63 fixed, re-created silently.
 *
 * [#13977] That reading of `CONTEXT_STACK_KEYS` is now history rather than
 * description: it is derived from `RuntimeStackContext` and complete by
 * construction. This derivation is unchanged — it always rested on the
 * MEMBERSHIP of that set, and it now inherits a set the compiler keeps whole.
 *
 * [#13216] `pages` was the measurement that made the case: adding it touched
 * FIVE spellings of this one set and only the fifth announced itself — the one
 * the compiler could see, and only after that accumulator was retyped as a
 * mapped type. The pairing is the rule rather than a coincidence, and [#17063]
 * proves it in the other direction: retiring `validateViewPageRefs` with the
 * `type: 'page'` view mount took the live page universe back out of
 * `RuntimeStackContext`, and `pages` left this derived set with it, in the same
 * one-key edit. That is the correct answer and not a regression — a `page`
 * write's snapshot again holds exactly ONE page, its own, so `pages[0]` IS this
 * write and name-keying it would say nothing the index does not
 * (`validatePresetComparands` runs on `page` writes and emits paths into this
 * collection; positional resolves for it again).
 *
 * ## Measured against the list it replaces (#13390)
 *
 * The members and their order are derived, never transcribed — today `objects`,
 * `permissions`, `books`, `datasets`, `flows`, `hooks`. So **no member needs a hand-written
 * exception** and none is kept. [#32666] `flows` is not one, nor (#41954) is `hooks`: each is name-keyed by
 * this derivation, and the one write that must keep its index — a write of its own type,
 * where the context copy is dropped — is decided per write by
 * {@link nameKeyFindingPath} from {@link SUBJECT_ONLY_CONTEXT_KEYS}, not by
 * leaving it out of this set. If a future member ever does need one, state it
 * here WITH its reason — quietly re-introducing a literal is the thing this
 * constant now exists to prevent.
 *
 * [#19143] `datasets` used to fall OUT on its own — context-only, no write type
 * mapped into it — and the old comment cited that as the exception it no longer
 * had to hand-write. Mapping the `dataset` type moved it IN, in the same one-key
 * edit and with no second spelling to remember: a dataset write's snapshot now
 * holds the tenant's other datasets beside the written one, so `datasets[3]` is
 * again an offset into an array the caller has never seen. That is the defect commit def0d3e63 fixed,
 * the one this constant exists to prevent, and the derivation caught the widening
 * rather than being told about it.
 */
const NAME_KEYED_STACK_KEYS: readonly string[] = deriveNameKeyedStackKeys(
  CONTEXT_STACK_KEYS,
  WRITTEN_STACK_KEYS,
);

/**
 * Machine names safe to splice into a dotted path. Matches the spec's
 * machine-name shape (`snake_case`; see `FieldSchema.name` in
 * `packages/spec`) with room for legacy capitalisation — anything else keeps
 * the positional spelling rather than minting an unparseable path.
 */
const PATH_SAFE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const TOP_LEVEL_INDEX = buildTopLevelIndexPattern(NAME_KEYED_STACK_KEYS);

/**
 * `objects[417].sharingModel` → `objects.acme_invoice.sharingModel` (commit def0d3e63).
 *
 * The maintainer-ruled wire shape for collection-resident findings: the
 * top-level collection index no caller can resolve is replaced by the entry's
 * NAME, read from the same candidate snapshot the finding was produced
 * against. Nested positions (`.indexes[1]`, `.actions[0]`) stay positional on
 * purpose — within one named item they index the author's own document, which
 * the receiver holds and can resolve.
 *
 * [#13390] Exported for the pin, not for callers (it is on neither package
 * entry). It is the one place the derived set and the derived pattern MEET, so
 * it is where the invariant is observable end to end: for each context
 * collection, is the top-level index rewritten exactly when a write type maps
 * into that collection? Asked here, the answer cannot be produced by a list
 * that agrees with the derivation by luck.
 *
 * Fallback is the positional spelling, never a hole: an entry that is missing,
 * unnamed, or whose name will not splice into a dotted path keeps the index.
 *
 * [#32666] `writtenStackKey` is the written type's stack key. A judged-subject
 * collection ({@link SUBJECT_ONLY_CONTEXT_KEYS}) is name-keyed on every other
 * write type and keeps its index on a write of its own type, where the context
 * copy was dropped and `flows[0]` IS the write. Omitted, every name-keyed
 * collection is rewritten.
 *
 * Applied AFTER the differential, not before it: the fingerprint diff keys on
 * the rules' raw positional paths, where two entries can never collide — two
 * stored items that (illegitimately) share a name must not have their distinct
 * findings merged or cancelled by the rewrite.
 */
export function nameKeyFindingPath(path: string, candidate: AnyRec, writtenStackKey?: string): string {
  const m = TOP_LEVEL_INDEX.exec(path);
  if (!m) return path;
  const [, stackKey, index, rest] = m;
  if (!NAME_KEYED_STACK_KEYS.includes(stackKey!)) return path;
  // [#32666] On a write of a judged-subject collection's own type the context
  // copy was dropped, so the written item is the sole member and its index is
  // the stable spelling (SUBJECT_ONLY_CONTEXT_KEYS).
  if (stackKey === writtenStackKey && SUBJECT_ONLY_CONTEXT_KEYS.has(stackKey as keyof RuntimeStackContext)) {
    return path;
  }
  const collection = candidate[stackKey!] as readonly unknown[] | undefined;
  const entry = collection?.[Number(index)];
  const name = entry && typeof entry === 'object' ? (entry as AnyRec).name : undefined;
  if (typeof name !== 'string' || !PATH_SAFE_NAME.test(name)) return path;
  return `${stackKey}.${name}${rest}`;
}

/**
 * [#20611] The host's restored-credential positions, re-spelled from the
 * redactor registry's item-relative dotted form (`nodes.1.config.secret`) into
 * the finding-path form the rules emit and compare against, anchored at the
 * written item's place in `candidate` (`flows[0].nodes[1].config.secret`).
 *
 * The written item is the LAST member of its collection in the candidate —
 * {@link buildRuntimeWriteSnapshots} appends it — so that index is the anchor.
 * Each segment is spelled `[n]` exactly where the item holds an array at that
 * point of the walk and `.key` everywhere else: read off the item, never
 * guessed from the segment's digits, so a record key that happens to be
 * numeric keeps its key spelling. A path that walks off the item keeps the key
 * spelling from there on; it names no position any rule reports, so it
 * excuses nothing.
 */
function restoredCredentialStackPaths(
  candidate: AnyRec,
  type: string,
  dottedPaths: readonly string[],
): ReadonlySet<string> {
  const stackKey = stackKeyForType(type);
  const collection = stackKey ? candidate[stackKey] : undefined;
  if (!stackKey || !Array.isArray(collection) || collection.length === 0) return new Set();
  const index = collection.length - 1;
  const item: unknown = collection[index];
  const out = new Set<string>();
  for (const dotted of dottedPaths) {
    let path = `${stackKey}[${index}]`;
    let node: unknown = item;
    for (const segment of dotted.split('.')) {
      if (Array.isArray(node) && /^(0|[1-9][0-9]*)$/.test(segment)) {
        path += `[${segment}]`;
        node = node[Number(segment)];
      } else {
        path += `.${segment}`;
        node = node !== null && typeof node === 'object' ? (node as AnyRec)[segment] : undefined;
      }
    }
    out.add(path);
  }
  return out;
}

function runRules(
  rules: readonly AuthoringRule[],
  stack: AnyRec,
  ctx: AuthoringRuleContext,
): AuthoringFinding[] {
  const findings: AuthoringFinding[] = [];
  for (const rule of rules) {
    // A rule that throws on an unexpected runtime body must not take the write
    // down with it: the gate's job is to REFUSE bad metadata, and an internal
    // error is not a verdict about the author's document. Surfaced as a
    // warning-tier finding so it is neither silent nor fatal.
    try {
      findings.push(...rule.run(stack, ctx));
    } catch (err) {
      findings.push({
        severity: 'warning',
        rule: 'authoring-rule-threw',
        where: rule.name,
        path: rule.source,
        message: `rule ${rule.name} threw while judging this write: ${err instanceof Error ? err.message : String(err)}`,
        hint:
          'This is a bug in the rule, not in the metadata — the write was not blocked by it. '
          + 'Please report it with the body that triggered it.',
      });
    }
  }
  return findings;
}

/**
 * [#32666] The registry entries the SUBJECT differential runs. Only the
 * reference-integrity suite has members that declare a judged subject
 * (`ReferenceIntegrityRule.subjects`), and with `subjectPass` set it runs only
 * those members; no other entry is run on that pass, so no other rule ever
 * reads a carried subject.
 */
export const SUBJECT_PASS_ENTRIES: ReadonlySet<string> = new Set(['validateReferenceIntegrity']);

/**
 * [ADR-0144 "At build"] The registry entries that judge an `object` write
 * against the written object's LIVE self, on their own differential whose
 * objects are `subjectObjects` (the publish batch's fold without the written
 * object's own draft), and are withheld from the ordinary differential there.
 *
 * `validateDatasetRecordModeMeasures` puts an object write's finding on a
 * stored dataset — another entry — so the #22118 stored pass decides whether
 * it is new. With the written draft folded into the objects, the stored self
 * IS the edit, the dataset already reads as ungrouped there, and an edit that
 * makes a totalled field `record`-mode would cancel against itself: "Publish
 * all" and the package-bound draft verdict published what the item doors
 * refuse. Against the live self it is new, and a dataset already ungrouped
 * before the edit still cancels. Every other entry keeps the full fold, so a
 * draft that breaks a live sibling under another rule cancels as before.
 *
 * [#37397] `validateTransferCascades` has the same shape: turning Change Owner
 * off on a parent puts the finding on the stored child that cascades to it, so
 * "Publish all" with only the parent drafted published what a save refuses.
 *
 * [#42541] On an `object_extension` write the live self is the package's
 * published extension (`liveObjectExtension`): the door hands the target
 * WITHOUT it, so without a stored pass every re-save of an extension under an
 * already ungrouped dataset read as the write that ungrouped it.
 *
 * [#45489] `validateSummaryReadableColumns` too: hiding a column puts the
 * finding on the stored object whose roll-up reads it, so "Publish all" with
 * only the child drafted said nothing where a save warns.
 */
export const LIVE_SELF_PASS_ENTRIES: ReadonlySet<string> = new Set([
  'validateDatasetRecordModeMeasures',
  'validateTransferCascades',
  'validateSummaryReadableColumns',
]);

/** [#32666] `context` with every judged-subject collection withheld. */
function withoutSubjectCollections(context: RuntimeStackContext | undefined): RuntimeStackContext | undefined {
  if (context === undefined) return undefined;
  if (![...SUBJECT_ONLY_CONTEXT_KEYS].some((k) => context[k] !== undefined)) return context;
  const out: Record<string, unknown> = { ...context };
  for (const k of SUBJECT_ONLY_CONTEXT_KEYS) delete out[k];
  return out as RuntimeStackContext;
}

/**
 * [#32666] The context of the SUBJECT differential, or `null` when this write
 * carries no subject to judge: none was handed, or the written type is the
 * subject's own (a `flow` write is judged on its own verdict).
 */
function subjectContextFor(
  type: string,
  context: RuntimeStackContext | undefined,
  subjectObjects: readonly unknown[] | undefined,
  subjectPermissions: readonly unknown[] | undefined,
): RuntimeStackContext | null {
  if (context === undefined) return null;
  const writtenKey = stackKeyForType(type);
  const carried = [...SUBJECT_ONLY_CONTEXT_KEYS].filter(
    (k) => k !== writtenKey && (context[k]?.length ?? 0) > 0,
  );
  if (carried.length === 0) return null;
  return {
    ...context,
    ...(subjectObjects !== undefined ? { objects: subjectObjects } : {}),
    ...(subjectPermissions !== undefined ? { permissions: subjectPermissions } : {}),
  };
}

/**
 * [#38649] The snapshot set with the host's served apps carried as `apps`, on a
 * `translation` write that states them; unchanged otherwise. The same array in
 * every pass, so it moves no baseline (see `servedApps` on
 * {@link runRuntimeAuthoringRules}).
 */
function withServedApps(
  snapshots: ReturnType<typeof buildRuntimeWriteSnapshotSet>,
  type: string,
  servedApps: readonly unknown[] | undefined,
): ReturnType<typeof buildRuntimeWriteSnapshotSet> {
  if (!snapshots || type !== 'translation' || servedApps === undefined) return snapshots;
  return {
    baseline: { ...snapshots.baseline, apps: servedApps },
    candidate: { ...snapshots.candidate, apps: servedApps },
    ...(snapshots.stored ? { stored: { ...snapshots.stored, apps: servedApps } } : {}),
  };
}

/** The writes `servedPositions` rides: the two `validateDeciderWriteUngranted` judges. */
const POSITION_READING_WRITE_TYPES: ReadonlySet<string> = new Set(['flow', 'permission']);

/**
 * The snapshot set with the host's positions carried as `positions`, on a write
 * that reads them; unchanged otherwise. The same array in every pass, so it
 * moves no baseline (see `servedPositions` on {@link runRuntimeAuthoringRules}).
 */
function withServedPositions(
  snapshots: ReturnType<typeof buildRuntimeWriteSnapshotSet>,
  type: string,
  servedPositions: readonly unknown[] | undefined,
): ReturnType<typeof buildRuntimeWriteSnapshotSet> {
  if (!snapshots || !POSITION_READING_WRITE_TYPES.has(type) || servedPositions === undefined) return snapshots;
  return {
    baseline: { ...snapshots.baseline, positions: servedPositions },
    candidate: { ...snapshots.candidate, positions: servedPositions },
    ...(snapshots.stored ? { stored: { ...snapshots.stored, positions: servedPositions } } : {}),
  };
}

/**
 * The snapshot set of a permission-set write with the other packages' sets of
 * the written name kept (ADR-0150 D4): the builder drops every entry of the
 * name, and the write replaces only its own package's. The written item says
 * its package too, which a body does not. Unchanged on every other write and on
 * one bound to no package. Read by the subject pass alone, whose one rule asks
 * which set a position's name means.
 */
function withNamesakeSets(
  snapshots: ReturnType<typeof buildRuntimeWriteSnapshotSet>,
  args: { type: string; item: unknown; packageScope?: RuntimePackageScope | undefined },
): ReturnType<typeof buildRuntimeWriteSnapshotSet> {
  const owner = args.packageScope?.packageId;
  if (!snapshots || args.type !== 'permission' || owner === undefined) return snapshots;
  const siblings = snapshots.baseline.permissions as readonly AnyRec[];
  const ofTheName = (snapshots.stored?.permissions as readonly AnyRec[] | undefined)?.slice(siblings.length) ?? [];
  const isOther = (set: AnyRec): boolean => {
    const id = set[PACKAGE_PROVENANCE_KEY];
    return typeof id === 'string' && id !== '' && id !== OVERLAY_PROVENANCE_SENTINEL && id !== owner;
  };
  const kept = [...siblings, ...ofTheName.filter(isOther)];
  const baseline = { ...snapshots.baseline, permissions: kept };
  return {
    baseline,
    candidate: { ...baseline, permissions: [...kept, { ...(args.item as AnyRec), [PACKAGE_PROVENANCE_KEY]: owner }] },
    ...(snapshots.stored ? { stored: { ...baseline, permissions: [...kept, ...ofTheName.filter((set) => !isOther(set))] } } : {}),
  };
}

/**
 * The differential over one snapshot set: the findings the candidate holds
 * that neither the baseline nor (#22118) the stored universe answers for,
 * name-keyed for the wire.
 *
 * The candidate is judged first, and an entry is asked about the baseline only
 * where it found something in the candidate, about the stored universe only
 * where some of that is left: most entries find nothing in a clean stack, and a
 * pass over the snapshot costs the same whatever it finds. A package publish
 * runs this once for each item over the whole collection. A finding is
 * therefore cancelled by the entry that made it, which is what a fingerprint
 * compares anyway: it opens with the rule id.
 */
function addedFindings(
  rules: readonly AuthoringRule[],
  snapshots: NonNullable<ReturnType<typeof buildRuntimeWriteSnapshotSet>>,
  ctx: AuthoringRuleContext,
  type: string,
  item: unknown,
): AuthoringFinding[] {
  const stackKey = stackKeyForType(type)!;
  const located = {
    stackKey,
    itemName: (item as AnyRec).name as string,
    writtenSlot: (snapshots.candidate[stackKey] as readonly unknown[]).length - 1,
  };
  // [#22118] The stored universe answers for a sibling's finding that needs
  // the written item present: one located on ANOTHER entry that the stored
  // universe already holds is not new, so it is not this write's. Findings
  // located on the written item are never read from this pass — the stored
  // self's own condition cancels nothing — so they are judged as before,
  // against the baseline alone. Positional paths compare across the passes
  // because `stored` puts the stored self at the item's slot.
  const notStored = (left: AuthoringFinding[], entry: readonly AuthoringRule[]): AuthoringFinding[] => {
    const { stored } = snapshots;
    if (!stored || left.length === 0) return left;
    const held = new Set(runRules(entry, stored, ctx)
      .filter((f) => isLocatedOnAnotherEntry(f.path, { ...located, snapshot: stored }))
      .map(fingerprint));
    return left.filter((f) => !held.has(fingerprint(f)));
  };
  return rules
    .flatMap((rule) => {
      const entry = [rule];
      const found = runRules(entry, snapshots.candidate, ctx);
      if (found.length === 0) return found;
      const before = new Set(runRules(entry, snapshots.baseline, ctx).map(fingerprint));
      return notStored(found.filter((f) => !before.has(fingerprint(f))), entry);
    })
    // [#39764] A transfer cascade this write stops on another entry is worded
    // for this write's author. After the differential, which compares the
    // rule's own sentences.
    .map((f) => (isLocatedOnAnotherEntry(f.path, { ...located, snapshot: snapshots.candidate })
      ? transferCascadeSiblingFinding(f)
      : f))
    // [commit def0d3e63] The wire shape: collection-resident findings key their
    // top-level collection entry by NAME, not by this gate's private snapshot
    // index. Rewritten only on what leaves the gate — the differential above
    // ran on the rules' raw positional paths.
    .map((f) => {
      const path = nameKeyFindingPath(f.path, snapshots.candidate, stackKey);
      return path === f.path ? f : { ...f, path };
    });
}

/**
 * Judge one about-to-be-published metadata item against the shared registry.
 *
 * Returns an empty `errors` array when the item is clean OR when no rule gates
 * its type — callers must not treat "no rules ran" as a failure, and
 * `rulesRun` is there so a caller can tell the two apart.
 *
 * Pure: no I/O, no `process.env`, no logging. The escape hatch and the HTTP
 * status live at the call site, where the request context is.
 */
export function runRuntimeAuthoringRules(args: {
  /** Singular metadata type of the item being written. */
  type: string;
  /** The item body as it will be persisted. */
  item: unknown;
  /** Live resolution context from the host runtime. */
  context?: RuntimeStackContext;
  /**
   * [#9612] The written item's package closure. Omit to judge against the
   * whole collection — the pre-#9612 behaviour, and the behaviour every caller
   * that cannot state a package keeps.
   */
  packageScope?: RuntimePackageScope;
  /** ADR-0080 SDUI manifest, when the host has one. */
  sduiManifest?: unknown;
  /**
   * [#20158] The host engine's judge-only filter admission
   * (`IObjectQLEngine.judgeFilter`), bound to that engine — handed to the rules
   * as `AuthoringRuleContext.judgeFilter`. The host probes for it
   * (`typeof engine.judgeFilter === 'function'`); omitted, the rules that read
   * it skip the engine's judgement and answer as they did without it.
   */
  judgeFilter?: IObjectQLEngine['judgeFilter'];
  /**
   * [#45489] The host engine's `summaryReadRefusal`, bound to that engine and
   * handed to the rules as `AuthoringRuleContext.summaryReadRefusal`. Omitted,
   * a write says nothing about the roll-ups it stops.
   */
  summaryReadRefusal?: AuthoringRuleContext['summaryReadRefusal'];
  /**
   * [#48246] The datasets the written item newly binds and its reader is
   * refused, handed to the rules as `AuthoringRuleContext.datasetReadRefusals`.
   * The host asks its own read resolution; omitted, every dataset the context
   * carries resolves.
   */
  datasetReadRefusals?: AuthoringRuleContext['datasetReadRefusals'];
  /**
   * [#20611] The positions in `item` at which the host's write path restores a
   * credential from the stored row before it persists the item — dotted and
   * item-relative, the `@objectstack/spec/kernel` redactor registry's
   * `redactedKeys` spelling (`nodes.1.config.secret`). The read path withholds
   * those credentials, so a body saved back after a read arrives without them,
   * and the host restores them only after this gate has run.
   *
   * Handed to the rules as `AuthoringRuleContext.restoredCredentialPaths`,
   * translated into the candidate snapshot's finding-path spelling; see
   * {@link restoredCredentialStackPaths}. Omitted, every position is judged on
   * the body as sent. ⛔ Positions only: no credential value reaches this gate.
   */
  restoredCredentialPaths?: readonly string[];
  /**
   * [#25234] The keys the host's registered membership resolver owns
   * (`IRlsMembershipResolver.keys`), `[]` when the host has none registered.
   * Present, the gate states the deployment's membership-key owners to the
   * rules (`AuthoringRuleContext.membershipKeyOwners`): these keys, plus every
   * key the WHOLE `context.objects` declares, read before the package-closure
   * narrowing. Omitted, the rules judge as on the CLI, where any key may have
   * an owner they cannot see.
   */
  rlsMembershipResolverKeys?: readonly string[];
  /**
   * [#32666] The objects the SUBJECT differential judges the carried subjects
   * against, when they differ from `context.objects`. A package publish folds
   * the batch's drafts into `context.objects`, the written object's own draft
   * among them, so there the written object's stored self IS the candidate and
   * a finding the write adds on a carried flow or hook would cancel against itself. The
   * host hands the fold without the written draft here; the ordinary
   * differential keeps `context.objects`, so no other rule's verdict moves.
   * Omitted, the subject differential uses `context.objects`.
   *
   * [ADR-0144 "At build"] On an `object` write it is also the objects the
   * {@link LIVE_SELF_PASS_ENTRIES} are judged against, on their own
   * differential: the host states it whenever the batch carries the written
   * object's own draft, flows or not. Omitted, those entries judge on the
   * ordinary differential, whose stored self is then the live body anyway.
   */
  subjectObjects?: readonly unknown[];
  /**
   * On a `permission` write: the permission sets the SUBJECT differential
   * judges the carried flows against, for the reason `subjectObjects` states on
   * an object write: the publish batch's fold WITHOUT the written set's own
   * draft, so the stored self is the live set and a right the draft takes away
   * is charged to it. The ordinary differential keeps `context.permissions`.
   * Omitted, the subject differential uses `context.permissions`.
   */
  subjectPermissions?: readonly unknown[];
  /**
   * [#33494] On an `object_extension` write: the written entry's target's
   * OTHER packages' published extensions, as the host's registry holds them
   * (package, priority, fields), disabled packages left out. `context.objects`
   * carries their fields on the target as plain fields with no priority; with
   * these the expression rule folds the written entry among them by priority,
   * the build's own fold, so it judges the definition the build judges.
   * Handed to the rules as `AuthoringRuleContext.storedObjectExtensions`, the
   * same value in every pass. Read on no other write type; omitted, the door
   * folds the written entry over the target as served, as before.
   */
  storedObjectExtensions?: readonly StoredObjectExtension[];
  /**
   * [#42541] On an `object_extension` write: the written package's own
   * published extension of the target, which the write replaces and which
   * `context.objects` therefore leaves out. The {@link LIVE_SELF_PASS_ENTRIES}
   * judge the stored universe with it put back in the written entry's place,
   * so a finding on another entry that already stands is not charged to this
   * write. [#46695] `validateObjectReferences` reads its fields too, handed as
   * `AuthoringRuleContext.liveObjectExtension`. No other entry reads it. Omitted for a first extension, or by a
   * host that cannot answer: those entries then judge against the baseline
   * alone. Ignored on every other write type.
   */
  liveObjectExtension?: StoredObjectExtension;
  /**
   * The node types the host's automation engine runs, stated only once the host
   * has SEALED that vocabulary (`AutomationEngine.getSealedNodeTypeVocabulary()`).
   * Handed to the rules as `AuthoringRuleContext.flowNodeTypeVocabulary`, the
   * same value in every pass. Omitted, a flow node's type is not judged.
   */
  flowNodeTypeVocabulary?: readonly string[];
  /**
   * [#38174] On a `flow` write: the channels the host's messaging service
   * knows, stated only once the host's boot has SETTLED. Handed to the rules
   * as `AuthoringRuleContext.notifyChannelRoster`, the same value in every
   * pass. Omitted, a `notify` node's channels are not judged.
   */
  notifyChannelRoster?: readonly string[];
  /**
   * On a `flow` write: the names of every flow the deployment holds, as the
   * host read them (every installed package's flows, a disabled package's
   * included, the stored flow rows in every state, the flows of the batch or
   * package install, the automation engine's flows).
   * Handed to the rules as `AuthoringRuleContext.deploymentFlowNames`, the
   * same value in every pass, so it moves no baseline. Omitted, or empty, a
   * `subflow` / `map` call to another flow is not judged at this door.
   */
  deploymentFlowNames?: readonly string[];
  /**
   * [#38649] On a `translation` write: the apps the host serves, each with its
   * navigation as served (registry and stored rows, every navigation
   * contribution folded in — the `GET /meta/app` answer), plus the batch's
   * own app drafts. Carried into every snapshot of that write as `apps`, the
   * same array in every pass, so it moves no baseline; with it the translation
   * rule judges the `apps` family (`apps.APP`, `apps.APP.navigation.ID`).
   * Omitted, the snapshot carries no `apps` and that family is not judged.
   *
   * ⛔ Not a {@link RuntimeStackContext} row, on purpose. A context row is
   * carried for EVERY write type and is the collection an `app` write lands
   * in: an app write would be judged among its siblings and its findings
   * name-keyed (`apps[0]` → `apps.NAME`), a wire change for a type whose rule
   * judges each app on its own (the `position` / `app` reason on
   * {@link TYPE_TO_STACK_KEY}). Only the translation rule resolves into apps,
   * so the apps ride only the write that rule judges. Ignored on every other
   * write type.
   */
  servedApps?: readonly unknown[];
  /**
   * On a `flow` or `permission` write: the positions the host serves, plus the
   * batch's own position drafts. Carried into every snapshot of that write as
   * `positions`, the same array in every pass, so it moves no baseline; with it
   * `validateDeciderWriteUngranted` reads the permission sets an approver named
   * by position holds. Omitted, such an approver is judged as one the metadata
   * does not resolve.
   *
   * ⛔ Not a {@link RuntimeStackContext} row, for the `servedApps` reason: only
   * this rule resolves into positions, so they ride only the writes it judges.
   * Ignored on every other write type.
   */
  servedPositions?: readonly unknown[];
  /**
   * [ADR-0109 M2 publish half] On a `tool` write: the packages' targets as the
   * host read them (registry and stored rows folded, the batch's own action
   * and flow drafts on top), with the written record's package named. Handed
   * to the rules as `AuthoringRuleContext.toolRecordReach`, the same value in
   * every pass, so it moves no baseline; with it `validateAiToolRecords`
   * judges the record as `os validate` judges it in its package's pass.
   * Omitted (a host whose registry cannot list, or a write bound to no
   * package), the record's binding is not judged at this door.
   *
   * ⛔ Not a {@link RuntimeStackContext} row, for the `servedApps` reason: a
   * context row is carried for every write type, and only this rule resolves
   * into actions and flows of a package. Ignored on every other write type.
   */
  toolRecordReach?: AiToolRecordDoorReach;
  /**
   * [#46730] On an `object` or `object_extension` write: the names of objects
   * the same install or copy also writes, which are not in `context` yet. A
   * field may point at one of them. Names only, and only added: a name can let
   * a field through, never refuse one. Ignored on every other write type.
   */
  plannedObjectNames?: readonly string[];
  /**
   * [ADR-0164 D1, point 1] On an `agent` write: every skill the deployment
   * holds as the host read them, `complete` when it could list. Handed to the
   * rules as `AuthoringRuleContext.agentSkills`, the same value in every pass,
   * so it moves no baseline; with it `validateAgentDeclarations` refuses a
   * skill name that does not exist. Omitted, an unknown skill name is not
   * judged at this door. Ignored on every other write type.
   */
  agentSkills?: AgentSkillCatalog;
  /**
   * [#48415] On a `dataset` write: the i18n catalog the host serves readers,
   * language tag to that language's texts. Handed to the rules as
   * `AuthoringRuleContext.servedTranslations`, the same value in every pass, so
   * it moves no baseline; with it `validateDatasetSynonymTranslations` reports a
   * synonym that hides another member's translated label. Omitted, it says
   * nothing.
   *
   * ⛔ Not a {@link RuntimeStackContext} row, for the `servedApps` reason: only
   * this rule resolves into translations, and it judges the written dataset,
   * never a translation. Ignored on every other write type.
   */
  servedTranslations?: Readonly<Record<string, unknown>>;
}): RuntimeGateResult {
  const rules = runtimeAuthoringRulesFor(args.type);
  const empty: RuntimeGateResult = { errors: [], advisories: [], rulesRun: [] };
  if (rules.length === 0) return empty;

  // The baseline/candidate construction — replace-not-erase for a write into
  // a context collection, the written item as sole member of its own
  // collection otherwise, every context collection present in EVERY pass so
  // sibling-derived findings cancel in the diff, and (#22118) the stored
  // universe on an update into a context collection. See the builder's own
  // docblock; it is exported precisely so tests exercise this construction
  // and not a mirror of it.
  // [#32666] The ordinary differential never sees a judged-subject collection:
  // withheld here, every rule of the door judges the snapshot it judged before
  // the collection was carried. The subjects are judged below, on their own.
  const ordinaryContext = withoutSubjectCollections(args.context);
  const snapshots = withServedPositions(withServedApps(
    buildRuntimeWriteSnapshotSet({
      type: args.type,
      item: args.item,
      ...(ordinaryContext !== undefined ? { context: ordinaryContext } : {}),
      ...(args.packageScope !== undefined ? { packageScope: args.packageScope } : {}),
    }),
    args.type,
    args.servedApps,
  ), args.type, args.servedPositions);
  if (!snapshots) return empty;

  // [#9313] `runtimeWriteType` tells a registry-of-registries entry (the
  // reference-integrity suite) which per-write snapshot it is judging, so it
  // can dispatch its MEMBERS as this gate dispatches entries. CLI callers
  // never set it; see `AuthoringRuleContext`.
  const ctx: AuthoringRuleContext = {
    sduiManifest: args.sduiManifest,
    runtimeWriteType: args.type,
    judgeFilter: args.judgeFilter,
    summaryReadRefusal: args.summaryReadRefusal,
    ...(args.datasetReadRefusals !== undefined ? { datasetReadRefusals: args.datasetReadRefusals } : {}),
    // [#24563] The closure the snapshots' `objects` were narrowed to, stated
    // exactly when the builder above narrowed them (the same predicate), so a
    // rule can tell an object outside the package's declared reach from one
    // that exists nowhere. [#24668] Absent here, the snapshots carry the whole
    // collection the host serves, so an object missing from them exists
    // nowhere in this deployment; only the CLI, whose stack is one app, still
    // cannot decide that.
    ...(packageScopeInForce(args.packageScope) ? { packageScope: args.packageScope } : {}),
    // [#44031, #46695, #46730] On a page or extension write under a closure, and on an
    // object write, the names of the WHOLE collection the builder above narrowed;
    // the same value in every pass, so it moves no baseline. Names only: the
    // snapshot's `objects` stay the closure.
    ...deploymentObjectNamesFor(args),
    // [#46731] …and, on both, the objects its fields may not point at.
    ...undeclaredFieldTargetsFor(args),
    // [#46730] The object an object write replaces, so a field it already points
    // at the same object is not judged again: the live one, never the batch's
    // draft of it (`subjectObjects` is the fold without that draft).
    ...(args.type === 'object' ? { writtenObject: writtenObjectOf(args.item, args.subjectObjects ?? args.context?.objects) } : {}),
    // [#20611] Spelled against the CANDIDATE, the one snapshot that holds the
    // written item. The baseline pass shares the set and cannot match it: the
    // item is not in the baseline, and every other entry sits at an index the
    // item does not. [#22118] The `stored` pass shares it too, and there it
    // CAN match — the stored self sits at the item's index — but only
    // findings located on the written item are affected, and the differential
    // never reads those from that pass.
    ...(args.restoredCredentialPaths !== undefined && args.restoredCredentialPaths.length > 0
      ? {
          restoredCredentialPaths: restoredCredentialStackPaths(
            snapshots.candidate,
            args.type,
            args.restoredCredentialPaths,
          ),
        }
      : {}),
    // [#25234] Read off the host's WHOLE collection, never the narrowed
    // snapshot: a key declared in a package outside this write's closure is
    // still owned. The same value in every pass, so it moves no baseline.
    ...(args.rlsMembershipResolverKeys !== undefined
      ? { membershipKeyOwners: membershipKeyOwnersOf(args.context?.objects, args.rlsMembershipResolverKeys) }
      : {}),
    // [#33494] Stated on an extension write only; the same value in every
    // pass, so it moves no baseline (the baseline carries no written entry).
    ...(args.type === 'object_extension' && args.storedObjectExtensions !== undefined
      ? { storedObjectExtensions: args.storedObjectExtensions }
      : {}),
    // [#46695] The entry the write replaces, so a field it already points at
    // the same object is not judged again.
    ...(args.type === 'object_extension' && args.liveObjectExtension !== undefined
      ? { liveObjectExtension: args.liveObjectExtension }
      : {}),
    // The sealed vocabulary, stated by the host; the same value in every pass,
    // so it moves no baseline.
    ...(args.flowNodeTypeVocabulary !== undefined && args.flowNodeTypeVocabulary.length > 0
      ? { flowNodeTypeVocabulary: new Set(args.flowNodeTypeVocabulary) }
      : {}),
    // [#38174] The settled channel roster, stated by the host on a flow write;
    // the same value in every pass, so it moves no baseline. An EMPTY roster
    // is a verdict too (the deployment registers no channel), so it is passed.
    ...(args.notifyChannelRoster !== undefined
      ? { notifyChannelRoster: new Set(args.notifyChannelRoster) }
      : {}),
    // The deployment's flow names, stated by the host on a flow write; the
    // same value in every pass, so it moves no baseline.
    ...(args.deploymentFlowNames !== undefined && args.deploymentFlowNames.length > 0
      ? { deploymentFlowNames: new Set(args.deploymentFlowNames) }
      : {}),
    // [ADR-0109 M2 publish half] The host's read of the packages' targets, on
    // a tool write only; the same value in every pass, so it moves no baseline.
    ...(args.type === 'tool' && args.toolRecordReach !== undefined
      ? { toolRecordReach: args.toolRecordReach }
      : {}),
    // [ADR-0164 D1] The host's read of the deployment's skills, on an agent
    // write only; the same value in every pass, so it moves no baseline.
    ...(args.type === 'agent' && args.agentSkills !== undefined
      ? { agentSkills: args.agentSkills }
      : {}),
    // [#48415] The served catalog, on a dataset write only.
    ...(args.type === 'dataset' && args.servedTranslations !== undefined
      ? { servedTranslations: args.servedTranslations }
      : {}),
  };
  // [ADR-0144 "At build"] On an object write the host states `subjectObjects`
  // for, the LIVE_SELF_PASS_ENTRIES judge on their own differential below and
  // are withheld from this one, so each finding is charged once.
  // [#42541] So on an extension write the host states `liveObjectExtension` for.
  const liveSelfObjects = args.type === 'object' ? args.subjectObjects : undefined;
  const liveSelfExtension = args.type === 'object_extension' ? args.liveObjectExtension : undefined;
  const liveSelfRules = liveSelfObjects !== undefined || liveSelfExtension !== undefined
    ? rules.filter((r) => LIVE_SELF_PASS_ENTRIES.has(r.name))
    : [];
  const ordinaryRules = liveSelfRules.length > 0 ? rules.filter((r) => !LIVE_SELF_PASS_ENTRIES.has(r.name)) : rules;
  const added = addedFindings(ordinaryRules, snapshots, ctx, args.type, args.item);

  // [ADR-0144 "At build"] The LIVE-SELF differential: the same three passes
  // over the fold without the written object's own draft. Baseline and
  // candidate equal the ordinary ones (the baseline drops the written name,
  // the candidate puts the item in its place); only the stored self differs,
  // the live body instead of the draft.
  if (liveSelfObjects !== undefined && liveSelfRules.length > 0) {
    const liveSelfSnapshots = buildRuntimeWriteSnapshotSet({
      type: args.type,
      item: args.item,
      context: { ...(ordinaryContext ?? {}), objects: liveSelfObjects },
      ...(args.packageScope !== undefined ? { packageScope: args.packageScope } : {}),
    });
    if (liveSelfSnapshots) {
      // No live-self entry reads `restoredCredentialPaths`, spelled against
      // the ordinary candidate, so it is not carried across.
      const { restoredCredentialPaths: _spelledForOrdinary, ...liveSelfCtx } = ctx;
      added.push(...addedFindings(liveSelfRules, liveSelfSnapshots, liveSelfCtx, args.type, args.item));
    }
  }

  // [#42541] …and on an extension write, over the ordinary baseline and
  // candidate, with the live extension as the stored self at the written
  // entry's slot.
  if (liveSelfExtension !== undefined && liveSelfRules.length > 0) {
    const liveSelfSnapshots = {
      ...snapshots,
      stored: { ...snapshots.baseline, [stackKeyForType(args.type)!]: [liveSelfExtension] },
    };
    added.push(...addedFindings(liveSelfRules, liveSelfSnapshots, ctx, args.type, args.item));
  }

  // [#32666] The SUBJECT differential: the carried subjects, judged by only
  // the members declaring them (`ReferenceIntegrityRule.subjects`), against
  // `subjectObjects` when the host states them. Same three passes, so a
  // conflict the stored universe already holds is not charged; a permission-set
  // write over a stored set has no baseline pass (below).
  const subjectContext = subjectContextFor(args.type, args.context, args.subjectObjects, args.subjectPermissions);
  if (subjectContext) {
    const subjectRules = rules.filter((r) => SUBJECT_PASS_ENTRIES.has(r.name));
    const subjectSnapshots = subjectRules.length > 0
      ? withServedPositions(withNamesakeSets(buildRuntimeWriteSnapshotSet({
          type: args.type,
          item: args.item,
          context: subjectContext,
          ...(args.packageScope !== undefined ? { packageScope: args.packageScope } : {}),
        }), args), args.type, args.servedPositions)
      : null;
    if (subjectSnapshots) {
      // `restoredCredentialPaths` is spelled against the ordinary candidate;
      // no subject member reads it, so it is not carried across.
      const { restoredCredentialPaths: _spelledForOrdinary, ...subjectCtx } = ctx;
      // A permission-set write is compared with the stored universe alone. The
      // stack WITHOUT the written set is no state that ever was: there the set
      // grants nothing, so a flow the set used to allow already reads as
      // broken, and the right this write takes away would be cancelled by it.
      const compared = args.type === 'permission' && subjectSnapshots.stored
        ? { ...subjectSnapshots, baseline: subjectSnapshots.stored }
        : subjectSnapshots;
      added.push(...addedFindings(subjectRules, compared, { ...subjectCtx, subjectPass: true }, args.type, args.item));
    }
  }

  return {
    errors: added.filter((f) => f.severity === 'error'),
    advisories: added.filter((f) => f.severity !== 'error'),
    rulesRun: rules.map((r) => r.name),
  };
}
