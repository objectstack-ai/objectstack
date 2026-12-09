# @objectstack/sdui-parser

## 19.0.0-next.7

No changes in this release.

## 19.0.0-next.6

No changes in this release.

## 19.0.0-next.5

No changes in this release.

## 19.0.0-next.4

No changes in this release.

## 19.0.0-next.3

No changes in this release.

## 19.0.0-next.2

No changes in this release.

## 19.0.0-next.1

No changes in this release.

## 19.0.0-next.0

No changes in this release.

## 18.6.0

No changes in this release.

## 18.5.0

No changes in this release.

## 18.4.0

No changes in this release.

## 18.3.0

No changes in this release.

## 18.2.0

### Patch Changes

- 8faba89: feat(sdui-parser)!: one parser body: the renderer copy's additions join `@objectstack/sdui-parser` (#25712)
  
  Clause-②: yes (narrowing: `validateTree` now also judges the nodes held in a manifest entry's declared `slots`, so a caller whose manifest carries `slots` gets diagnostics on slot-held nodes it did not get before)
  Metadata-protocol: none
  
  Two copies of this parser existed: this package, which the save gate runs, and `@object-ui/sdui-parser`, which the renderer runs. `check:sdui-lockstep` held them to one grammar and one code set, and they drifted everywhere else. This change makes this package the one body. The renderer moves onto it and the second copy is deleted in follow-up changes under the same card.
  
  **Added (from the renderer's copy).**
  
  - Node-slot validation (objectui#11170). `ManifestComponent.slots` lists the positions besides `children` where a renderer reads nodes, such as `trigger`, `items[].content` and `regions[].components`. `validateTree` descends each one the way it descends `children`. `manifestFromConfigs` gains a `slotsFor` option that writes the list, and a manifest built without it carries none, so the walk follows `children` alone.
  - The retired `body` child-list key (objectui#6771). Before, `body` drew the bare `unknown-prop`. Now the message names `children`. A `body` child list under a component that takes no children draws `not-a-container`, the code the `children` spelling draws. Both remain warnings. Exported as `checkRetiredBodyDialect` and `RETIRED_CHILD_LIST_KEY`.
  - html-tier provenance (objectui#4000). `parseJsx` stamps every element it builds with an enumerable symbol-keyed marker, `Symbol.for('@object-ui/sdui-parser.html-tier-node')`. `JSON.stringify` and `Object.keys` do not see it. Exported as `HTML_TIER_NODE`, `isHtmlTierNode` and `markHtmlTierNode`. The registry key keeps its original package name on purpose, so a node either copy stamped reads the same.
  - More exports:
    - `acceptsChildren`, `CHILD_LIST_KEY`, `SDUI_BASE_PROPS`, `SduiBaseProp` and `SduiBasePropScope`;
    - `assertFullyLoaded`, the manifest generators' guard against lazy stubs, with `RegistryConfigLike.lazy`;
    - `NodeSlotDeclarationLike`.
  - The generated `.d.ts` header gains `/* eslint-disable */` and names this package.
  
  **Renamed, with the old names kept.** `ParsedSchemaNode` is the parsed node and `ManifestValidationResult` is `validateTree`'s result. These are the names the renderer's copy took so it would not collide with `@object-ui/types`' `SchemaNode` or the spec's `ValidationResult` (objectui#6349, objectui#3161). `SchemaNode` and `ValidationResult` stay exported as `@deprecated` aliases of them, so nothing exported is removed.
  
  **Unchanged.**
  
  - Every `type-mismatch` and `member-type-mismatch` is still an `error`. The renderer's copy graded them `error` only beside an `enum` arm; this package's rule is the one kept.
  - `unconsumed-widget-option` is still emitted as an inline literal.
  - The grammar, the 25 diagnostic codes and the containment predicate.
  
  **BREAKING** (a narrowing of `validateTree` for a manifest that carries `slots`), shipped as `patch` because no metadata protocol kind moves. The save gate's verdicts do not move, and that was measured: the manifest that `objectstack validate`, `build`, `lint` and `serve` read is the tracked `sdui.manifest.json`, which `@objectstack/console` ships. It carries `slots` on 0 of its 106 entries, because its generator calls `manifestFromConfigs` without `slotsFor`. So no save that was accepted before is refused now. The walk has work only for a caller that builds its manifest with `slotsFor`, and today that is the renderer, whose own copy already walks the slots.
  
  Migration, for a TypeScript caller: none is required. To move off the deprecated names, change `SchemaNode` to `ParsedSchemaNode` and `ValidationResult` to `ManifestValidationResult`.
  
  `body-dialect.ts` and `provenance.ts` moved in from the MIT-licensed `@object-ui/sdui-parser` and keep that licence. Each carries the notice, and the package now ships `LICENSE-MIT`.
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition, stored row or stored shape is added, removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is `validateTree`, a function of this library, for a manifest that carries the new `slots` key: nodes held in those positions are now judged. No manifest the save gate reads carries that key (the tracked `sdui.manifest.json`: 0 of 106 entries), so no stored or authored page changes verdict there. A caller who builds a slotted manifest gets diagnostics on slot-held nodes, and the repair is the page author's per diagnostic, which no ledger entry can derive. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed, since the two renamed types stay exported as deprecated aliases (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
- e843b5b: feat(types,react,sdui-parser,app-shell)!: the node-level `visibleOn` / `hiddenOn` / `disabledOn` spellings are retired; `visibleWhen` / `hidden` / `disabled` are the one predicate each
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (no-migration-prescription) The three keys are `@object-ui/types` schema members on objectui's own node face, not an `@objectstack/spec` key, object definition, stored row or stored shape: the spec declares `visibleWhen` as the one conditional-visibility predicate at every layer (ADR-0089) and never declared a `*On` suffix on a page component, so the ADR-0087 registries in `packages/spec` have no entry to write and `objectstack migrate meta` has nothing to rewrite. Each old spelling is refused by name on both faces (the TypeScript compiler, the Zod mirror behind `objectui validate`), and the refusal names the surviving key; that is the same disposition the objectui retirements took when the package merged into this repository (maintainer ruling 28 = B on objectstack#25831). The guidance below is for the author of a page, not for a metadata upgrader. The other categories are closed on facts: the four packages publish (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and what narrows is a declared schema key on a published metadata face, not a runtime-only interface, a type annotation or a runtime export (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  `@objectstack/spec` declares exactly one conditional-visibility predicate at every layer, `visibleWhen`, and objectui carried three spellings of its own beside it: `visibleOn` beside `visibleWhen`, `hiddenOn` beside `hidden`, `disabledOn` beside `disabled`. Each pair was evaluated by the same code with the same polarity, so the second spelling added a dialect and nothing else. The three are retired, with no alias window.
  
  - **`@object-ui/types`**: `BaseSchema.visibleOn`, `hiddenOn` and `disabledOn` are `never` on the TypeScript face and alias refusals on the Zod mirror. A document that writes one is refused at that key, and the message names the key that survives (`visibleWhen`, `hidden`, `disabled`), says the polarity is the same, and says the value is unchanged. `objectui validate` reads the same mirror, so it prints the same refusal. The `object-view` table slot's refusal of the same three keys now names the surviving node key too (write `visibleWhen` / `hidden` / `disabled` on the object-view node itself) instead of sending the author to a retired spelling. Boolean `visible` stays: the spec declares it on actions, navigation entries, tabs, alerts and settings, and the renderer keeps evaluating it.
  - **`@object-ui/react`**: `SchemaRenderer`'s visibility chain has three legs, `visibleWhen` and `visible` (shown when truthy) and `hidden` (hidden when truthy), and the enablement gate has one, `disabled`. A stale retired key that reaches the renderer unvalidated is not consulted and is held out of the component's props, so it neither gates the node nor lands in the DOM.
  - **`@objectstack/sdui-parser`**: the three keys are no longer base props. `validateTree` reports each as an `unknown-prop` diagnostic that names the surviving key, so a TSX tree is told the same thing a JSON document is. `checkRetiredVisibilityDialect` and `RETIRED_VISIBILITY_DIALECTS` are exported for that reading.
  - **`@object-ui/app-shell`**: the command palette reads a navigation entry's `visible` only; the `visibleOn` fallback it carried read a key `NavigationItem` never declared.
  
  **BREAKING** (an accept-set narrowing) for any page, view or component document that writes `visibleOn`, `hiddenOn` or `disabledOn` on a node. No shipped example, fixture or skill example in this repository wrote one; the ones in the documentation and the `objectui` skill are rewritten in this change.
  
  - **Before.** The three keys parsed, were evaluated beside their canonical twin, and the docs taught both spellings.
  - **Now.** Each is refused by name on `objectui validate`, on the Zod mirror, by the TypeScript compiler and by the SDUI parser, and the renderer does not read it.
  - **Fix.** Rename the key and keep the value: `visibleOn` becomes `visibleWhen`, `hiddenOn` becomes `hidden`, `disabledOn` becomes `disabled`. A form field's `fields[].visibleOn` is a different, view-level slot and is unchanged.
- 2409c9c: chore(packages): ship a LICENSE in the 14 published packages that had none
  
  Clause-②: no
  Metadata-protocol: none
  
  npm packs a package's own `LICENSE` whatever its `files` says, and nothing in the release tooling copies the repository's root `LICENSE` into a package, so these 14 published tarballs carried no licence text at all while declaring `"license": "Apache-2.0"`. Each now carries a byte-for-byte copy of the root `LICENSE`, the same file the other 59 published packages already ship. With this, every one of the 73 published packages outside `ui/` ships a LICENSE and a README.
- 8061f33: chore(packages): publishing metadata — per-format types in `exports`, declared `sideEffects`, and a README for the 18 published packages without one
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a fresh `origin/main` build of all 73 published packages outside `ui/`, each staged as `npm pack` would ship it, with publint 0.3.25 and @arethetypeswrong/cli 0.18.5. Before: 73 of 73 packages carried at least one publint message and 48 carried an attw problem. After: 3 packages carry a publint message and 16 carry an attw problem, each remaining class needing a change this one deliberately does not make — an export-map shape change, or a dual-build fix in `@objectstack/core`.
  
  - **Types per module format.** On 38 manifests one `types` entry served both formats, so a TypeScript consumer importing the ESM build was handed the CJS declarations — every one of attw's 38 `FalseCJS`. Each `{types, import, require}` entry becomes `{import: {types, default}, require: {types, default}}` pointing at the declaration file the same tsup run already emits for that format. No subpath is added or removed, and no JavaScript target moves. `@objectstack/core` keeps its single `types` entry: its `.d.ts` and `.d.cts` declare the same classes with private members, so serving them per format gives a consumer that reaches `core` through both resolution modes two incompatible `ObjectKernel` types, which is `@objectstack/plugin-dev`'s declaration build (it awaits `import('@objectstack/objectql')` inside a CommonJS build). Its `FalseESM` therefore stays, measured and unfixed here.
  - **`sideEffects` on the 72 manifests that declared none**, read per package rather than set in bulk: `@objectstack/service-cluster-redis` registers its `redis` cluster driver at module load and `create-objectstack`'s bin reaches its program through a bare import, so both declare their entry files side-effectful; everything else is `false`.
  - **`publishConfig: { access: 'public' }`** on the 17 that had none, the value the other 56 already declare.
  - **`type`** on the 39 that shipped `.js` without declaring a format — every `.js` under their `dist/` was read first and is CommonJS, which is what the absent field already meant — **`engines.node >= 22.0.0`** on the 22 that had no `engines`, and **`repository.url`** as the full `git+https://` git URL on 71.
  - **A README for 18 published packages that had none**: one paragraph, the first import a reader writes, and a link to the package's docs page. They are the pages npm renders, and for these 18 npm rendered nothing.

## 18.1.0

No changes in this release.

## 18.0.0

No changes in this release.

## 18.0.0-next.5

No changes in this release.

## 18.0.0-next.4

No changes in this release.

## 18.0.0-next.3

No changes in this release.

## 18.0.0-next.2

No changes in this release.

## 18.0.0-next.1

No changes in this release.

## 18.0.0-next.0

No changes in this release.

## 17.7.0

### Minor Changes

- 99e1912: The metric sub-caption is retired at both ends. A dashboard widget keeps one authored description, `widget.description`, which renders as the card-header subtitle and is translated by the widget's `description` translation key. The widget translation key `subCaption` is refused, and the server no longer writes a widget's `options.description`.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered translation-widget-sub-caption-removed, translation-widget-sub-caption-retired -->
  
  **What is retired.** `dashboards.DASHBOARD.widgets.WIDGET.subCaption` in a translation bundle (`defineTranslationBundle`, `stack.translations`, the platform bundle) and in a registered `translation` item. It overlaid a caption under a metric's value onto the widget's `options.description`. The dashboard schema never declared `options.description`, and no authored widget wrote it, so `translateDashboard`'s overlay was the key's only writer. That overlay is removed: `translateDashboard` now translates a widget's `title` and `description` and carries `options` through untouched.
  
  **BREAKING** — an accept-set narrowing, shipped as `minor` under the launch-window convention.
  
  ### FROM → TO
  
  | wrote | write instead |
  | --- | --- |
  | `dashboards.DASHBOARD.widgets.WIDGET.subCaption: 'TEXT'` | delete the entry. If the copy belongs on the card, put it in the widget's `description` and translate it under `dashboards.DASHBOARD.widgets.WIDGET.description`. |
  | `dashboards.DASHBOARD.widgets.WIDGET.subtitle: 'TEXT'` | `subtitle` was only ever a rename suggestion for `subCaption`. Card-header copy goes under `description`; a caption under the value has nowhere to render, so delete it. |
  
  **The one-line fix: delete every `subCaption:` entry under `dashboards.*.widgets.*` in your translation bundles.** `os migrate meta --from 17` lists the mechanical edits for existing sources; stored `translation` items are converted when they are read.
  
  **What an author now sees.** Writing `subCaption` fails `tsc` (its input type is the retired-key mark) and fails the parse with a prescription naming the widget's `description`. Writing `subtitle` on a widget translation fails the parse with both readings named, instead of a rename suggestion onto a key that is refused next. `os validate`, `os build` and `os lint` now raise the `unconsumed-widget-option` warning on an authored widget `options.description`, like any other options key the dataset-bound render path does not read. It is a warning, so none of the three fails on it.
  
  **Measured producers: none.** Zero `subCaption` entries and zero authored widget `options.description` in the four example apps (`app-crm`, `app-todo`, `app-showcase`, `app-multi-package`) and in the bundles `@objectstack/platform-objects` ships, so no shipped exit code changes.
  
  ### The retirement kit
  
  - **Tombstone.** `subCaption` is a `retiredKey()` tombstone on the widget translation node, so the refusal carries the prescription on all three faces the node is spread into (per-app bundle entry, platform bundle entry, `translation` item). The node sits under two records (`dashboards`, `widgets`), below the authorable-surface walk, so it has no `RETIRED_KEYS_BY_MAJOR` row, the same as the `submitLabel` component-copy key before it.
  - **The former alias.** The `subtitle` → `subCaption` rename suggestion moves to the node's `guidance` table. An alias whose target is a tombstone is the shape the alias-integrity audit refuses, and repointing it at `description` would silently change what the word is taken to mean.
  - **Conversion.** `translation-widget-sub-caption-removed` (protocol 18) strips the key from bundle entries and bare translation items as a lossless delete. It is retired from the load path, so authors are refused at parse while stored rows and `os migrate meta` replay it. Its D3 record is the semantic entry `translation-widget-sub-caption-retired`.
  - **`@objectstack/sdui-parser`.** `CONSUMED_WIDGET_OPTION_KEYS` drops `description`, its one undeclared member, which existed only because the overlay wrote it. `check:widget-option-census`'s `NON_DECLARED_MEMBERS` ledger is now empty, so the census asserts that nothing writes an undeclared key into `options`.
- a4fd82a: A `kind: 'html'` page that hands a component input a literal of the wrong type now fails to compile, instead of compiling with a warning.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) A severity change on an existing diagnostic of the html-tier compiler: no authorable key, input declaration, export or stored shape is removed, renamed or re-shaped, so there is no tombstone and nothing for `objectstack migrate meta` to rewrite. The values now refused live inside a page's `source` string, which no ledger entry reads, and which value the author meant (an object, a number, a boolean) is authoring intent no conversion can supply. The in-tree authored population is zero: every `kind: 'html'` page in the example apps and every html example in the published skills compiles without a type mismatch against the committed `sdui.manifest.json` (census on the PR). The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers a compiler severity and this diff adds none (not registered / already-registered); and the change is compiler behaviour, not a runtime interface or a type surface alone (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING**: an accept-set narrowing on the html page compiler, shipped as `minor` under the launch-window convention for accept-set narrowings. No export, type or diagnostic code changes.
  
  **What changed.** `compile()` used to grade a `type-mismatch` as an `error` only when the input declared an `enum` arm, and as a `warning` otherwise. Every value the type check sees is a literal written in the source: a quoted attribute is a string, a bare attribute is `true`, and a braced value is the exact literal written. (A braced value that is not a literal is reported separately as `inert-expression`, which stays a warning.) A literal's type is known when the page compiles, so a mismatch is certain, and it is now an `error` for every declared type. `member-type-mismatch`, the same check applied to the members of an array or map, follows the same rule. Codes and messages are unchanged.
  
  **Why.** `aggregate="count"` on an `object-metric` passed `os build` with one warning. The tile reads `aggregate.function` and `aggregate.field`, received a string, and drew no number.
  
  **What an author now sees.** `os validate`, `os build` and `os lint` fail on the page, and the save door refuses it when the host has a component manifest, with the existing message, for example `<object-metric> prop "aggregate" expected an object`. To fix the page, write the value in the type the input declares: braces with JSON for an object (`aggregate={{"function":"count"}}`), braces for a number or a boolean (`limit={50}`, `invert={true}`), and braces with an array for an array (`fields={["name","amount"]}`). A string-typed input still takes a quoted value.

## 17.6.0

### Minor Changes

- a093ce3: The SDUI manifest now marks the html tier's intrinsic tags `tier: 'html'`, and this copy of the parser carries that marker the way the renderer's copy does.
  
  objectui's copy of `packages/sdui-parser` gained the marker when its registry started declaring the intrinsic HTML tags a `kind:'html'` page may author (`h1`–`h6`, `p`, `a`, `code`, `span`, `table`, the sectioning tags and the rest of the roster; never `div`). This copy still declared only `'public' | 'internal'` and dropped the key. The repo-root `sdui.manifest.json` is serialised through this copy, and `@objectstack/console` ships it in its `dist`, so the published manifest listed those tags with no marker. A reader could not tell them from curated blocks. The port is byte-faithful to objectui at the console pin `dd3f7e1be356`:
  
  - `RegistryConfigLike.tier` accepts `'html'`, the stamp objectui's `getPublicConfigs()` puts on the roster in its projection.
  - `ManifestComponent.tier?: 'html'` is new. `manifestFromConfigs` writes exactly `'html'` or omits the key, so every other entry serialises byte-identically to before.
  - `generateBlockList` counts only curated blocks in its title and lists the html tier in a section of its own.
  
  **What moved in the published manifest:** `"tier": "html"` on 48 entries, and nothing else. It still has the same 107 components in the same order, and no other field on any entry changed.
  
  **What did not move:** `compile()` and `validateTree()` read the manifest as a whitelist of keys and never read `tier`. So no page's verdict changes. Measured on the three shipped `kind:'html'` pages of `examples/app-showcase`: the full `compile()` result is identical against the old and the new manifest.
- 5bed1f6: `@objectstack/sdui-parser` now reads one base-prop list, ported from objectui's `SDUI_BASE_PROPS` at the console pin `db11afd4967c` (objectui#11008, #11044). Both `validateTree` and the generated JSX types (`generateDts`'s `SduiBaseProps`) are driven by it.
  
  - On every node, whatever the component declares: `bind`, `hidden`, `visibleWhen`, `hiddenOn`, `testId` are newly accepted. They no longer draw `unknown-prop`, and the generated types accept them as attributes.
  - Only on a type whose registration declares no input of that name: `name`, `label`, `description`, `placeholder`, `data`, `ariaLabel` are newly accepted. A type that declares one keeps its declared type check and its declared attribute type; its generated interface `Omit`s that key from `SduiBaseProps`.
  
  Effect for consumers: `os validate` stops warning `unknown-prop` on those keys, and a `.tsx` page that authors them now type-checks against `generateDts` output where it was a TypeScript error before. Measured on the tracked `sdui.manifest.json` (107 components), no component declares any of the five every-node keys, and every declared where-undeclared key is checked as before, so no diagnostic of error severity is removed for that manifest. The wider type surface is why this is a minor, not a patch.
- b8191f7: fix(sdui-parser)!: the interim `inert-quick-add` diagnostic is retired, mirroring objectui `6f864cf62` (objectui#8285)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) This is the ObjectStack mirror of objectui `6f864cf62`, one of the five upstream declared-breaking entries the console pin bump to objectui `e420df310f5b` carries, and the port `check:sdui-lockstep` demands so both parser copies keep one diagnostic-code set. It removes no ObjectStack-authorable key: `@objectstack/spec` already refuses `quickAdd` on `object-kanban` by tombstone, registered as `page.component.object-kanban.quickAdd` (#17260), so no document changes shape and `objectstack migrate meta` has nothing to rewrite. What moves is this package's own TypeScript surface and diagnostic payload, stated below. -->
  
  **BREAKING**: shipped as `minor` under the launch-window convention. The save-time parser stops emitting the interim `inert-quick-add` warning for an authored `quickAdd` on `<object-kanban>`. The prop walk's own `unknown-prop` warning replaces it, so severity is unchanged and no page that saves today stops saving. The package's barrel no longer exports `checkKanbanQuickAdd`, `INERT_QUICK_ADD`, `QUICK_ADD_HOST_TYPES` or `QUICK_ADD_KEY`. A caller that matched on the `inert-quick-add` code should match `unknown-prop` on the `quickAdd` key instead, and an importer of those four names should delete the import: nothing replaces them. On the authored side, delete the `quickAdd` key: the spec refuses it by name.

## 17.5.0

### Minor Changes

- 2e0401a: Retire the zero-writer `binding: 'field'` arm from all three of this copy's declarations, so the save gate states the same one-word vocabulary the renderer already does (#16583)
  
  objectui retired the same arm from its copy of this package: the maintainer
  ruling of 2026-09-07 on objectui#6950 (director decision batch #69) took the
  serializer's input boundary, objectui#8315 took the two faces in `types.ts`,
  both citing enforce-or-remove on a zero-writer measurement. That ruling names
  coordinates in objectui only, and nothing propagates a retirement across the
  two copies of `packages/sdui-parser` — so this one kept the arm on all three
  declarations while the renderer that ships beside it no longer has it. This is
  that port, measured here rather than inherited.
  
  - `RegistryConfigLike.inputs[].binding` — now `'object'`
  - `ManifestInput.binding` — now `'object'`
  - `ValidationResult.bindings[].kind` — now `'object'`
  
  **Breaking for TypeScript consumers, deliberately, and compile-time only.** A
  registry config, a hand-written `Manifest` literal or a `bindings[]` entry that
  spells `'field'` is now a `tsc` error. Runtime behaviour does not move: types
  are erased, this package runs no validator over a `Manifest` it is handed, and
  `validateTree` still forwards whatever the manifest says. A pin in
  `src/__tests__/binding-field-retired.test.ts` states that limit outright, so the
  narrowing is not mistaken for a runtime rejection, and it goes red in both
  directions — a `@ts-expect-error` that stops being needed is itself `ts(2578)`,
  so widening any of the three declarations back fails the package typecheck on
  the very line that documents the retirement.
  
  **Nothing measured has to be rewritten, and the key was never author-writable
  here.** `binding` is not a spec key, has no Zod schema and no stored
  representation; it reaches this package only through the structural
  `RegistryConfigLike` boundary, which exists so the package can be fed
  objectui's `ComponentRegistry.getAllConfigs()` without depending on it. Four
  readings on this tree, each with its control: `binding: 'field'` has zero
  writers in this repository against a firing `binding: 'object'` control of 2
  (both under `packages/sdui-parser/src/__tests__/`); the tracked
  `sdui.manifest.json` — the only manifest this repo produces — carries zero
  `binding` keys across all 339 of its inputs; nothing outside the package reads
  `binding` or `bindings[].kind` at all, the package's single importer
  (`@objectstack/lint`'s `validate-jsx-pages.ts`) destructuring `{ diagnostics }`
  only; and no arm of the vocabulary is branched on anywhere, so no consumer
  loses a case it was handling.
  
  **Why the reader face is narrowed too.** The counter-argument — producer to
  reader is a subset relation, so a permissive reader is not wrong — was answered
  rather than assumed away. `ManifestInput` is not a pure reader face
  (`manifestFromConfigs` returns it), and `bindings[].kind` is a pure **producer**
  face where the relation inverts: a wider union there accepts nothing extra, it
  obliges every consumer to handle an arm this package cannot emit. The two are
  coupled by `validateTree`'s `kind: input.binding` assignment, so narrowing one
  alone would need a cast at the only conversion site — the lenient consumer-side
  fallback Prime Directive #12 bans. The reasoning now lives on the declarations
  themselves, where a later reader lands.
  
  The reopen route is the ruling's own: a measured need for field bindings is
  filed as a widening with the vocabulary decided then, not pre-declared here for
  a producer that does not exist.
  
  <!-- adr-0087: not-required (no-migration-prescription) The retired arm has no metadata surface for `objectstack migrate meta` to reach: `binding` is not a `packages/spec` key, has no Zod schema and no stored `sys_metadata` representation — it is a member of three published TypeScript interfaces in `packages/sdui-parser`, delivered to the only affected party (a TypeScript consumer) by the compiler at their own call site. There is consequently no stored shape to rewrite and no prescription to ship, which the body states rather than omits: the arm has zero writers in this repository (firing `binding: 'object'` control = 2), zero `binding` keys of any spelling in the tracked `sdui.manifest.json` (339 inputs), and zero readers outside the package. -->
- fbc12be: The save gate now stamps `inert-quick-add` and `member-type-mismatch`, the two diagnostics that existed only in objectui's copy of this parser — so a page no longer saves clean here and renders with a different verdict there (#17645).
  
  The two copies of this parser owe each other one thing: byte agreement on the accepted grammar and on diagnostic codes. This copy runs the **save gate** and objectui's runs the **renderer**, so a code on one side only is a dialect — the author gets one reading when they save and another when the page draws, which is surface-dependent and therefore reaches them as intermittent. Measured at the ported revision: objectui stamped 26 codes, this copy stamped 24, and the missing two were exactly these.
  
  - **`inert-quick-add`** (warning) — `quickAdd` on `<object-kanban>` reaches no control. The Quick Add button is gated on **both** `quickAdd` and an `onQuickAdd` handler, and `onQuickAdd` takes a function, which no page on this tier can write (this tier parses, it never executes) and which the board substitutes none of its own for. It **replaces** the `unknown-prop` this copy used to emit for the key, which was false against the contract: `ComponentPropsMap['object-kanban']` publishes `quickAdd`, so an author who checked the spec found the warning contradicted and kept a key that will never do anything. Asked ahead of the declaration lookup on purpose — the claim is about the render path, so declaring the key must not silently disarm it. A falsy value and an unevaluated braced expression are deliberately untouched.
  - **`member-type-mismatch`** (warning; `error` when an `enum` arm is present) — the coarse type check one level down, over the member kind an input declares. This brings the `ManifestInput.of` key and its three readers with it: the validator, the serializer's canonicalization, and the codegen's element type. `of: 'string'` on an array input now types the members `string[]` in the generated `.d.ts` instead of `unknown[]`, and a member no declared arm accepts draws **one** diagnostic naming every offending position rather than one per member.
  
  **Nothing published changes shape for an input that declares no `of`.** The key is absent-means-undeclared: the validator checks no member, the codegen emits the unnarrowed element type, and `manifestFromConfigs` publishes no `of` at all, so an entry written before the key existed serializes byte-identically. Measured on the tracked `sdui.manifest.json`: 0 of 339 inputs declare `of`, and the artefact regenerates to the same sha256 across this change.
  
  ⚠️ **Both new codes are diagnostics, not a new red gate.** Each is a warning, so `compile().ok` — the save gate's pass/fail — is unchanged, and a page that saves today still saves. Escalating an inert authored key to `error` is a separate question and belongs at the save gate, not here.

### Patch Changes

- 338feda: fix(sdui-parser): `not-a-container` is decided by the declared `children` input, not `isContainer`. This matches the renderer's copy of the parser (#19969)
  
  The save gate's `validateTree` now warns `not-a-container` on a child list only when the component's manifest entry declares no input named `children`. It never reads `isContainer`, which now means layout containment only, and it has no fallback to it. This is a port of objectui#9910 (objectui `5ea623ea`), which is already inside the pinned console build. Saving and rendering now reach the same verdict on every page again.
  
  Against the served `sdui.manifest.json`, five of its 59 components change:
  
  - `badge`, `alert`, `button` declare a `children` slot and are not flagged `isContainer`. A child list under them no longer draws a false `not-a-container` warning.
  - `page:tabs`, `page:accordion` are flagged `isContainer` but declare no `children` input. They render `items[].children`, never `schema.children`, so a child list under them now draws the warning the flag used to silence.
  
  Clause-②: no
  
  `not-a-container` stays a `warning`, so the default save gate refuses no page it accepted before and accepts no page it refused. Only the two modes that treat warnings as errors see the five-component change: `os validate --strict` and `os lint --strict`. Both run `validateJsxPages`. The package's public entry adds no export.
- f55922f: `dashboard-widget-options.ts` header: `stageOrder` is a `funnel`-only key, not `funnel` / `pyramid`
  
  The accepted-set census comment at the top of the module (carried into the
  published `index.d.ts`) described `stageOrder` as "funnel/pyramid stage order".
  There is no `pyramid` widget type: `ChartTypeSchema` refuses it, so an author
  who copied the pair got a parse refusal. The line now says what the schema's
  own `.describe()` says: `funnel` is the only widget type that reads the key.
  Comment-only — the accepted set, the diagnostic code and the emitted JS are
  unchanged.

## 17.4.0

## 17.3.0

### Minor Changes

- 2182bd1: sdui-parser: `interpretBrace` materializes the JS literal subset, in lockstep with objectui
  
  The html tier's braced attribute values accepted strict JSON only, so the spelling every
  JSX author and every AI author writes — `columns={['name','amount']}` — compiled to the
  deferred `{ $expr }` marker that nothing downstream evaluates, and the author's data
  binding vanished at render. Under the maintainer's ruling on objectui#6614 (Q1-A,
  2026-08-28) `interpretBrace` now materializes the JS **literal subset**: exactly two
  widenings over JSON — single-quoted strings (value position and key position) and unquoted
  identifier object keys.
  
  Everything else JSON refuses is still refused and still becomes `{ $expr }`: trailing
  commas, comments, array holes, spreads, `undefined` / `NaN` / `Infinity`, `+1` / `.5` /
  `1.` / `0x1f`, template literals, and every genuine expression. `JSON.parse` still runs
  first and untouched, so strict-JSON behaviour is invariant by construction, and the subset
  contains no identifier lookup and no operator — the widening moves habitual spellings onto
  the materialized side, it does not move the data/code boundary (ADR-0080: this tier parses,
  never executes).
  
  An authored `__proto__` key is written as an own data property, the way `JSON.parse` gives
  it, never through the prototype setter — a plain assignment in the unquoted-key path would
  hand untrusted page source a prototype-pollution lever the strict-JSON path never had.
  
  The `inert-expression` diagnostic message is reworded to match: the old text advised
  writing the value as JSON with double-quoted strings and keys, which now names a legal
  spelling as the wrong one. Diagnostic **codes** are unchanged.
- 2a5c1cd: html tier: a braced attribute value that is not strict JSON now draws an `inert-expression` warning instead of vanishing silently
  
  `interpretBrace` materializes strict-JSON values only; anything else — the
  single-quoted array every JSX author writes (`columns={['name','amount']}`),
  unquoted object keys, any JS expression — compiles to the deferred `{ $expr }`
  marker, and nothing downstream evaluates that marker: this tier parses, never
  executes (ADR-0080), and no renderer consumes `$expr`. The value reached the
  renderer as an opaque object, defensive non-array/non-object reads degraded it
  to "not declared", and the author's binding vanished with zero diagnostics
  anywhere — a production page's `list-view` rendered its row count and toolbar
  with no data columns, through eight `columns` spellings (objectui#6598). That
  is ADR-0078's prohibited parsed-but-silently-inert state.
  
  `validateTree` now emits a warning-severity `inert-expression` diagnostic when a
  declared input's value is the `$expr` marker, with the fix in the message: write
  the value as JSON (double-quoted strings and keys).
  
  This is the lockstep port of objectui PR #6613 into this repo's hoisted copy of
  the parser. There are two copies, and the invariant is that both agree on the
  accepted grammar **and** on diagnostic codes — if they drift, the save gate and
  the renderer speak different dialects, and a page can save clean and render
  inert. The emitted diagnostic is byte-equal to objectui's.
  
  Warning, not error, per the objectui#5709 posture for inert authored keys: this
  reports an **already**-inert state, so the accept/reject set does not move.
  Pages that compiled before still compile, and a warning is non-gating on every
  consuming surface in this repo (`runtime-gate` files warnings as advisories, not
  as write refusals; `os lint` exits non-zero on error-severity findings only).
  The silence is what changed. Escalating the severity, widening the accepted
  literal grammar (single-quoted strings, unquoted keys), and wiring the registry
  manifest into `validate-jsx-pages` — without which this warning is recorded in
  compile output but displayed by no production surface — are separate decisions
  tracked on objectui#6614 and its follow-ups.
- 0e68ed2: html tier: an authored `type=` attribute is now refused at parse time instead of overwriting the component discriminator
  
  On a `kind:'html'` page the tag name **is** the node's `type`, so a `type` attribute is a
  name collision with the envelope's own discriminator. The parser now refuses it with one
  `forbidden-attr` error naming **both** the tag and the attribute — *Attribute "type" is
  not allowed on `<flex>` — on this tier the tag name IS the component…* — replacing two
  outcomes, neither good:
  
  - the value named another **registered** type (`<flex type="grid">`): the tree carried the
    author's value as its discriminator, `validateTree` resolved `grid` in the manifest,
    every check passed, and the page rendered a grid where the author wrote a flex — **zero
    diagnostics**, on the one tier whose premise is that unreviewed, AI-authored source is
    safe to accept;
  - the value named **nothing** registered (`<object-chart type="bar">`, the shape a
    react-tier author carries across): `unknown-component` naming `"bar"`, which reads as a
    missing plugin rather than as an attribute that should not be there.
  
  Alongside the refusal, `parseElement` builds the node as `{ ...props, type: tag }` rather
  than `{ type: tag, ...props }` — defense in depth, and correct only *because* the
  attribute is refused loudly: reversing the spread alone would trade a silent overwrite for
  a silent discard.
  
  The react tier is unaffected: its `specType` rescue (objectui#2880) stays where it lives
  and is deliberately **not** carried over — the two tiers are two source formats, and a
  consumer-side alias on a second tier is the tolerance ADR-0080's amendment declined.
  `validate.ts`'s `BASE_PROPS` is unchanged (`type` is correct there for every other
  member), and no warning grace period is introduced.
  
  **This narrows what the html tier accepts**: a page that compiles today with a `type=`
  attribute will be refused. The in-repo migration surface was measured before the change
  and is **zero** — no html-tier page source under `content/docs/**` or the example apps
  carries one. Maintainer ruling 2026-09-01, recorded as an amendment on ADR-0080.
- 8beb3de: html tier: a dashboard widget `options` key that reaches no renderer now draws an `unconsumed-widget-option` warning naming the consumed set
  
  `@objectstack/spec`'s `DashboardWidgetOptionsSchema` ends in `.passthrough()`
  ("declared query keys + open renderer extras"), so ANY key parses, validates
  and lints cleanly — including one no renderer reads. That is how a dashboard
  shipped `options: { invert: true }` on a gauge with a comment saying what it
  was believed to do and rendered the un-inverted measure with no diagnostic
  anywhere (objectui#5709). The 2026-08-23 maintainer ruling on that card: open
  extras stay open — they just stop being **silent**. A key that reaches no
  renderer draws a **warning** naming the consumed set.
  
  objectui's copy of this parser has emitted that warning since the ruling
  landed; this repo's hoisted copy emitted nothing, so the same authored page
  produced a diagnostic on one surface and silence on the other — the dialect
  split the two copies' invariant forbids (objectstack#12719 — both copies agree
  on the accepted grammar **and** on diagnostic codes). `validateTree` now ends
  its known-component branch with `checkDashboardWidgetOptions(node)`, and the
  new module is a byte-equal port of objectui's save for one token (the emitted
  `code` is spelled as an inline literal rather than through the exported
  constant, so this repo's ADR-0112 vocabulary gate can classify it — called out
  at the site, and pinned equal to the constant by test), so the emitted `code`,
  `severity`, `message` and census scope are identical.
  
  The warning is scoped to the only spec-legal render path: a `dashboard` /
  `dashboard-grid` host, a widget with a `dataset`, not in the legacy
  `component` format, and not carrying the spec's own
  `suppressWarnings: ['unconsumed-widget-option']` escape hatch. The consumed set
  is the five keys `DashboardWidgetOptionsSchema` declares (`dateGranularity`,
  `sortBy`, `sortOrder`, `limit`, `stageOrder`) plus `description`, the metric
  sub-caption channel `translateDashboard` writes into `options`.
  
  New exports for third-party manifest consumers: `checkDashboardWidgetOptions`,
  `CONSUMED_WIDGET_OPTION_KEYS`, `DASHBOARD_WIDGET_HOST_TYPES` and
  `UNCONSUMED_WIDGET_OPTION` (the diagnostic code, which is also the id
  `suppressWarnings` suppresses).
  
  Unlike the union-arm port that preceded it, this change is **additive**: it
  reports an already-inert state and emits `warning` only, so what this copy
  accepts and rejects is exactly where it stood — pinned by a dedicated test.
  Today it is latent in the production gate anyway: this repo resolves no
  `sdui.manifest.json`, so `validateJsxPages` runs parse-only and `validateTree`
  is not reached from it. Wiring that manifest (the second gap recorded on
  objectstack#12719, still unowned) is what makes this author-visible, and this
  port lands ahead of that wiring deliberately.
- 4a9f461: html tier: a union-typed manifest input is now coarse-type-checked over every declared arm instead of drawing no diagnostic at all
  
  `ManifestInput.type` now carries ONE coarse kind, or an ARRAY of kinds when the
  key's contract is a union (objectui#3832). Before this change, this copy's
  `checkType` was the older single-arm `switch (input.type)`: a manifest input
  declaring a union fell through `default: return null` and drew **no diagnostic
  at all** — silence indistinguishable from a value that validated cleanly —
  while objectui's copy checked every arm. The same authored page produced
  diagnostics on one surface and none on the other: the dialect split the two
  parser copies' invariant forbids (objectstack#12719 — both copies agree on the
  accepted grammar **and** on diagnostic codes).
  
  `validateTree`'s coarse check now clears a prop when **any** declared arm
  accepts the value, and when **no** arm accepts it emits **one** `type-mismatch`
  diagnostic naming every arm — at `error` severity when an `enum` arm is
  present (an enum's closed list is the one fact this layer can be certain
  about), `warning` otherwise. A single-arm input produces the byte-identical
  diagnostic it always did, `invalid-enum` included. `generateDts` emits a
  TypeScript union for a union declaration, and `manifestFromConfigs`
  canonicalizes union declarations through the new `input-type.ts` module
  (`inputTypeArms`, `canonicalizeInputType`, `MANIFEST_INPUT_TYPES` — all
  exported, so third-party manifest consumers read arms through the same
  accessor the gate does).
  
  This is the lockstep port of the objectui#3832 ruling into this repo's hoisted
  copy of the parser — the ported check is byte-equal to objectui's. It changes
  what the save gate accepts and rejects for union-typed inputs: a value fitting
  no arm of an enum-carrying union now draws an `error` where it previously drew
  nothing. Today that change is latent in the production gate — this repo
  resolves no `sdui.manifest.json`, so `validateJsxPages` runs parse-only; wiring
  the manifest (the second gap recorded on objectstack#12719) is what makes it
  author-visible, and this port lands ahead of that wiring deliberately.

### Patch Changes

- 34f60b7: The JSX-source parser no longer deletes the space that separates a text run
  from an adjacent sibling element. `parseChildren` collapsed each text run's
  whitespace to a single space (correct — that is HTML's own whitespace model)
  and then `.trim()`ed it (not correct — HTML collapses a whitespace run to one
  space, it does not delete it), so `A <strong>x</strong> page` compiled to
  `['A', {strong}, 'page']` and the words ran together wherever that tree is
  rendered.
  
  The rule now applied: collapse the run, then keep one leading space when a
  sibling precedes it and one trailing space when a sibling element follows it;
  at the parent's own start/end the edge space is still dropped, so
  `<p>  hi  </p>` still compiles to `['hi']`. It is deliberately mechanical — it
  invents no block/inline taxonomy for a schema tree that has none. Its one
  bounded cost is that a whitespace-only run between two siblings survives as a
  single space, so a pretty-printed `<ul>` gains one `' '` child per inter-item
  gap; the tests pin that bound. This matches the rule the downstream copy of
  this parser already applies, so the two agree on the tree they produce.

## 17.2.0

## 17.1.0

## 17.0.0

### Patch Changes

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- cc2de0e: chore(packaging): 20 packages stop publishing their sources, tests and build tooling (#4248)

  These 20 packages declared no `files` field, so npm fell back to packing the
  whole package directory. `npm pack --dry-run` on `@objectstack/plugin-webhooks`
  listed **21 files** — 15 under `src/`, three of them unit tests
  (`auto-enqueuer.test.ts`, `bootstrap-declared-webhooks.test.ts`, …), plus the
  build-time `scripts/i18n-extract.config.ts`. `dist/` lands on top of that at
  publish time rather than instead of it, so consumers were installing the
  TypeScript sources and the test suite alongside the artifact they asked for.

  Each now declares `"files": ["dist", "README.md"]`, matching the 29 packages
  that already did. Nothing a consumer imports moves: every `main` / `types` /
  `exports` target in all 20 already resolved inside `dist/`, which the new
  `check:published-files` guard verifies rather than assumes. The visible change
  is a smaller install and a smaller dependency-scanning surface — `npm pack` on
  `@objectstack/plugin-webhooks` now yields 2 files plus `dist/`.

  The other half of the fix is the gate. Half the packages declaring `files` and
  half not was the #3786 shape — a hand-copied convention with nothing enforcing
  it, where whoever forgets the line gets no signal at all. `check:published-files`
  (new, wired into the always-required `lint` job) holds every non-private
  workspace package to four invariants: `files` is **declared**; it is
  **sufficient** (covers every entry point, so tightening a whitelist cannot ship
  a package that fails to resolve); it is **minimal** (admits no test, test-harness
  config or build script); and anything beyond `dist` + `README.md` is
  **registered** with a reason, reconciled in both directions so a stale exemption
  is an error rather than dead text. `@objectstack/spec` is the one package with
  registered extras — its `.zod.ts` sources, JSON Schemas, liveness ledgers and
  `CHANGELOG.md` are product, not build input.

  This also closes an assumption #4206 was resting on. Excluding `<pkg>/scripts/**`
  from the docs-drift implementation test is sound only while no package publishes
  `scripts/` as runtime code; that held, but it held because someone read all three
  offenders by hand. It is now checked on every PR.

## 17.0.0-rc.6

## 17.0.0-rc.5

## 17.0.0-rc.4

## 17.0.0-rc.2

## 17.0.0-rc.1

### Patch Changes

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- cc2de0e: chore(packaging): 20 packages stop publishing their sources, tests and build tooling (#4248)

  These 20 packages declared no `files` field, so npm fell back to packing the
  whole package directory. `npm pack --dry-run` on `@objectstack/plugin-webhooks`
  listed **21 files** — 15 under `src/`, three of them unit tests
  (`auto-enqueuer.test.ts`, `bootstrap-declared-webhooks.test.ts`, …), plus the
  build-time `scripts/i18n-extract.config.ts`. `dist/` lands on top of that at
  publish time rather than instead of it, so consumers were installing the
  TypeScript sources and the test suite alongside the artifact they asked for.

  Each now declares `"files": ["dist", "README.md"]`, matching the 29 packages
  that already did. Nothing a consumer imports moves: every `main` / `types` /
  `exports` target in all 20 already resolved inside `dist/`, which the new
  `check:published-files` guard verifies rather than assumes. The visible change
  is a smaller install and a smaller dependency-scanning surface — `npm pack` on
  `@objectstack/plugin-webhooks` now yields 2 files plus `dist/`.

  The other half of the fix is the gate. Half the packages declaring `files` and
  half not was the #3786 shape — a hand-copied convention with nothing enforcing
  it, where whoever forgets the line gets no signal at all. `check:published-files`
  (new, wired into the always-required `lint` job) holds every non-private
  workspace package to four invariants: `files` is **declared**; it is
  **sufficient** (covers every entry point, so tightening a whitelist cannot ship
  a package that fails to resolve); it is **minimal** (admits no test, test-harness
  config or build script); and anything beyond `dist` + `README.md` is
  **registered** with a reason, reconciled in both directions so a stale exemption
  is an error rather than dead text. `@objectstack/spec` is the one package with
  registered extras — its `.zod.ts` sources, JSON Schemas, liveness ledgers and
  `CHANGELOG.md` are product, not build input.

  This also closes an assumption #4206 was resting on. Excluding `<pkg>/scripts/**`
  from the docs-drift implementation test is sound only while no package publishes
  `scripts/` as runtime code; that held, but it held because someone read all three
  offenders by hand. It is now checked on every PR.

## 17.0.0-rc.0

## 16.1.0

## 16.0.0

## 16.0.0-rc.1

## 16.0.0-rc.0

## 15.1.1

## 15.1.0

## 15.0.0

## 14.8.0

## 14.7.0

## 14.6.0

## 14.5.0

## 14.4.0

## 14.3.0

## 14.2.0

## 14.1.0

## 14.0.0

## 13.0.0

## 12.6.0

## 12.5.0

## 12.4.0

## 12.3.0

## 12.2.0

## 12.1.0

## 12.0.0

## 11.10.0

## 11.9.0

## 11.8.0

## 11.7.0

## 11.6.0

## 11.5.0

## 11.4.0

## 11.3.0

## 11.2.0

### Minor Changes

- 012c046: ADR-0080 M3b: hoist the constrained JSX-source → SchemaNode compiler into framework as `@objectstack/sdui-parser` (its canonical home — pure, isomorphic, zero React). Parse, never execute: whitelist-sanitizing parser + manifest validation + `JSX.IntrinsicElements` codegen. Consumed server-side by the (forthcoming) `os build` save-gate for `kind:'jsx'` pages, and re-exportable by `@object-ui/sdui-parser` on the client.
