# ADR-0048: Cross-package metadata collision — package-id identity, namespace install gate, package-scoped resolution

**Status**: Revised (2026-06-13) — supersedes the original *per-item collision detection* framing. The runtime guard shipped under the original proposal is **retained as a same-package authoring backstop**; the strategic direction for the app-marketplace era is revised below. · **Superseded in part by [ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md)** (2026-10-31) — §3.3's sentence that a context-free read "is best-effort: it returns the first match": a read of a name a code package ships has an owner — that package, or the declared override its paired `<base>.custom` publishes — and a same-named item of a package outside that closure is served only under its own address (ADR-0146 D8); and §3.4's coexistence "by construction", for a base's dependency closure only: the paired `<base>.custom`'s item bearing a base item's name is a declared override or is refused at publish — declare or rename — and any other dependent package's item bearing a base item's name is refused at publish — rename; only the pair declares (ADR-0146 D2, ruled 2026-10-31 on #28364 and #28390). Packages with no dependency relation keep §3.3 and §3.4 as written; qualify-to-cross, the same-package overwrite and the 2026-10-08 addendum stand. · **Amended** (2026-11-07, [#30794](https://github.com/objectstack-ai/objectstack/issues/30794)): §3.5 — rename-on-install ships for **unmanaged** copies, through the one rename engine `duplicatePackage` applies; a managed install is never renamed and §3.2 stands for it as written. See the dated note under §3.5. · **Amended by [ADR-0150](./0150-behavioural-metadata-addressed-by-package-objects-keep-the-literal-prefix.md)** (accepted 2026-11-08): the 2026-11-06 addendum's one-holder refusal retires type by type as each type's readers carry the package; it stays for platform-requested bare names and, as ruled (ADR-0150 Q2 = A, record [`6724050556`](https://github.com/objectstack-ai/objectstack/issues/31527#issuecomment-6724050556) on #31527), for positions. This line has been in effect since 2026-11-08, when ADR-0150 was accepted by the maintainer's merge of #31586. · **Amended** (2026-11-09, [#31685](https://github.com/objectstack-ai/objectstack/issues/31685)): §5's authoring-lint bullet, rewritten in place — since ADR-0150 child P ([#31669](https://github.com/objectstack-ai/objectstack/issues/31669)) the bare-name finding of `naming/namespace-prefix` judges only capabilities and positions, and the refusal #30806 phase 3 was to add is withdrawn. §3.4's lint sentence stands as written; see the dated note under §3.4. · **Amended** (2026-11-15, [#34069](https://github.com/objectstack-ai/objectstack/issues/34069)): the sentence above that "Packages with no dependency relation keep §3.3 and §3.4 as written" no longer covers `doc` for §3.3's context-free read — a by-name read of a `doc` that names no package (`GET /meta/doc/NAME` and the in-process `MetadataFacade.get` alike), of a name two or more enabled packages hold, answers `409 RESOURCE_CONFLICT` naming every holder, so §3.3's "it returns the first match" no longer describes that read (ruling record [`6893582352`](https://github.com/objectstack-ai/objectstack/issues/33264#issuecomment-6893582352) on #33264, option A; shipped by PR [#34036](https://github.com/objectstack-ai/objectstack/pull/34036): `packages/objectql/src/registry.ts#resolveItem`, which the protocol's by-name read asks before any layer through `packages/metadata-protocol/src/protocol-meta-item-reads.ts#refuseAmbiguousBareDocRead`; pinned in `packages/objectql/src/package-scoped-e8-readers.test.ts`). Unchanged: a name one package holds, a read that names its package (`?package=`, a package caller) and the environment's own item, which still answers first where the registry holds it; a disabled package holds no name. Not a re-bucketing: `doc` keeps its literal global name and its addressing (ADR-0150 D1 bucket 1), and this entry moves nothing else — §3.4's half of that sentence and ADR-0146 D8 read as before. · **Amended** (2026-12-22, [#42670](https://github.com/objectstack-ai/objectstack/issues/42670)): §3.3's "it returns the first match" no longer describes the draft that a by-name read naming no package serves, on any of its three doors: the strict draft read (`?state=draft`), the draft-overlay preview (`?preview=draft`) and the layered read's draft layer (`/layers`). Where such a read reaches its draft with the item's active rows bound to two or more packages, or to none while two or more packages hold drafts, and no package-unbound draft is stored, each door served the first draft row the store returned. Now the packages the draft rows are bound to decide, for every type: two or more that count answer `409 RESOURCE_CONFLICT` naming them, one has its draft served, and with none there is no pending draft (the strict read answers `404 NO_DRAFT`, the preview answers the published read, and the draft layer is `null`). Which packages count depends on the type. In the two rules that follow, the holders of the name are those the registry counts, disabled packages included (`packages/objectql/src/registry-package-addressing.ts#packageScopedHoldersOf`): a package that ships the name, or one whose own published row of it the registry holds. A package that holds only a draft of the name is not a holder, so the customization pair of a disabled package that holds only a draft is not the pair of a disabled holder: its draft counts as any enabled package's does and, counted alone, is served. For a type in `packages/objectql/src/package-scoped-read.ts#PACKAGE_SCOPED_READ_TYPES`, a disabled package is not counted, nor is the customization pair of a disabled holder of the name. For a type outside `packages/objectql/src/package-scoped-read.ts#PACKAGE_SCOPED_READ_TYPES`, a disabled package is not counted either, though the customization pair of a disabled holder still is ([#42922](https://github.com/objectstack-ai/objectstack/issues/42922), PR #43157): beside an enabled package's draft both are named, and counted alone its draft is served for an `object`, while for any other type but `package` it is no pending draft where every holder of the name is disabled; for the `package` type, every package a draft is bound to counts, a disabled one included. **Corrected on 2026-12-27** ([#46114](https://github.com/objectstack-ai/objectstack/issues/46114)): the sentence before this one, which begins "For a type outside", says too much in two places, "the customization pair of a disabled holder still is" and "beside an enabled package's draft both are named". It stands for an `object` and a `package`. For every other type it speaks of, the two describe `main` only while no enabled package holds the name; the sentence is left as written. While an enabled package holds the name, the drafts of the customization pair of a disabled package that holds the name are named in no refusal and served on no door. Stored alone, the pair's draft is no pending draft; beside the one enabled holder's own draft, that draft is served and nothing is refused. An enabled package holds the name where it ships it or stores a published row of it. A published row of the disabled holder's pair does not make the pair one, and a package that stores only a draft is no holder, as this entry says above and as the maintainer ruled on [#46115](https://github.com/objectstack-ai/objectstack/issues/46115) (record [`8120119117`](https://github.com/objectstack-ai/objectstack/issues/46115#issuecomment-8120119117)). PR [#45819](https://github.com/objectstack-ai/objectstack/pull/45819) withheld the pair's drafts first, for [#44343](https://github.com/objectstack-ai/objectstack/issues/44343), where the disabled package and one enabled package each store a published row; PR [#46068](https://github.com/objectstack-ai/objectstack/pull/46068) made that the rule wherever an enabled package holds the name, for [#43184](https://github.com/objectstack-ai/objectstack/issues/43184) and [#44156](https://github.com/objectstack-ai/objectstack/issues/44156). Code: `packages/metadata-protocol/src/protocol-hidden-rows.ts#hiddenRowsOf`, which judges neither an `object` nor a `package`, and `packages/metadata-protocol/src/protocol-hidden-rows.ts#rowHoldersOf`; the doors take their draft address without the drafts it leaves out (`packages/metadata-protocol/src/protocol-lock-version-gates.ts#packagelessDraftAddress`), and `packages/metadata-protocol/src/protocol-draft-holders.ts#judgeAmbiguousDraftHolders` counts without them. The pin for the half that still counts, with no enabled holder, is in the "[#43550]" group cited below (a `view` and a `seed`: PR #43115 made `job` a type the registry reads by package, and "a `view` and a `job`" below is left as written): "%s, the pair's draft beside an enabled package's: every door refuses 409 naming both". The pins for the half that does not, beside an enabled holder: in that group, on the three doors, "%s, two enabled packages also ship the name: the pair's draft is on no door"; and in `packages/objectql/src/disabled-package-draft-write-doors.test.ts`, on the strict read and the preview, for a `view`, an `action`, a `translation` and a `doc` among others, "%s, the draft of the disabled package's pair beside one enabled package's row: no door reaches it" and "%s: the draft read and the preview show the enabled package's draft, never the draft of no package or of the disabled package's pair". None of these pins holds the arrangement where one enabled package holds the name in the registry and no row is stored. It was measured on `main` `3f4a6821` for a `view` and a `doc`, with these drafts stored: the pair's draft alone, which was no pending draft (`404 NO_DRAFT`, the preview answered the published read, the draft layer was `null`); then the pair's draft beside the enabled holder's own draft, and the holder's draft was served on the three doors. One exception is read in the code only, held by none of these pins and not run: the drafts of a pair that an enabled holder of the name has too, as two packages of one App share one pair, are not left out (`packages/metadata-protocol/src/protocol-hidden-rows.ts#hiddenHoldersOf`). In two arrangements beside a disabled package's published row, the one enabled holder's own draft is served ahead of a package-unbound draft stored with it. In the first, the holder stores a published row of the name: the strict read and the preview serve the holder's draft (the last pin named). In the second, the holder ships the name and stores no published row, and no package-unbound published row is stored either: the three doors served the holder's draft when measured in the review of this correction (record [`8124980915`](https://github.com/objectstack-ai/objectstack/pull/46306#issuecomment-8124980915)), for a `view`, an `action`, a `position`, a `doc`, a `form`, a `capability` and a `translation`. The code for the second is `packages/metadata-protocol/src/protocol-hidden-rows.ts#shipperBesideHiddenRowsOf`, which answers the one enabled package that ships the item. The words under "Unchanged" below, "still served ahead of any package's in that arrangement", describe neither of these two, and are left as written. No decision changes. A disabled package's only draft of a name is likewise no pending draft on the three doors, whether or not the read names that package; that rule withholds a draft of any type but `package`, an `object` draft included ([#42824](https://github.com/objectstack-ai/objectstack/issues/42824), PR #42932). The holder rule follows ruling record [`6893582352`](https://github.com/objectstack-ai/objectstack/issues/33264#issuecomment-6893582352) on #33264 (option A, ruled for `doc`; a disabled package is not a holder). Shipped for [#42621](https://github.com/objectstack-ai/objectstack/issues/42621) (the strict read, PR #42624), [#42667](https://github.com/objectstack-ai/objectstack/issues/42667) (the preview and the layer, PR #42672) and [#42708](https://github.com/objectstack-ai/objectstack/issues/42708) (the disabled package's only draft, PR #42814): `packages/metadata-protocol/src/protocol-draft-holders.ts#judgeAmbiguousDraftHolders` and `packages/metadata-protocol/src/protocol-meta-item-face.ts#withheldByDisable`, pinned in `packages/metadata-protocol/src/protocol.packageless-save-address.test.ts` and, for a `view` and a `job` with a draft in the customization pair of a disabled base, over the real registry in `packages/rest/src/meta-disabled-package-doors.test.ts` ("[#43550] RestServer: the draft doors naming no package, a draft in the pair of a disabled base, types other than object"). Unchanged: the address a draft read that names its package takes; a package-unbound draft, still served ahead of any package's in that arrangement, except where ADR-0150 hides it, which this entry does not change (while every holder of the name is disabled and at least one of them ships the name, a package-unbound draft is their customization and is no pending draft on the three doors, for every type but `object` and `package`; ADR-0150 D3 and D4, and the 2026-12-18 note under D3, "Its customization is hidden with it", which judges an `action` at D4's key, its object and name); every refusal or re-addressing a bare read meets before it reaches its draft (ADR-0150 D3's among them); the draft save, per-item publish and discard naming no package, which keep their own rules; and §3.3 as written for every other read.
**Deciders**: ObjectStack Protocol Architects
**Builds on**: [ADR-0003](./0003-package-as-first-class-citizen.md) (package as first-class citizen), [ADR-0005](./0005-metadata-customization-overlay.md) (artifact vs runtime overlay precedence), [ADR-0008](./0008-metadata-repository-and-change-log.md) (metadata repository, `MetaRef` identity), [ADR-0010](./0010-metadata-protection-model.md) (package provenance / `_packageId` stamping)
**Consumers**: `@objectstack/objectql` (`SchemaRegistry.registerItem`, `ObjectQL.registerApp`, install path), `@objectstack/console` / `objectui` (routing + metadata resolution), package authors, CLI/CI install path, the app marketplace registry.
**Surfaced by**: ADR-0046 review (doc naming) → generalised to all bare-named metadata → re-examined through the app-marketplace install lens.
**Addenda**: [2026-08-08 — publish-time / marketplace namespace exclusivity](#addendum-2026-08-08-publish-time--marketplace-namespace-exclusivity) (**Accepted** 2026-08-08 — maintainer ruling on #1825, [acceptance comment 5226411687](https://github.com/objectstack-ai/objectstack/issues/1825#issuecomment-5226411687), landed by PR #6671; additive to §3.2, supersedes nothing); [2026-11-06 — bare names resolved without a package hold one package](#addendum-2026-11-06-bare-names-resolved-without-a-package-hold-one-package--34-narrowed) (**Accepted**, ruling C on #30798, phase 1; narrows §3.4 for picklists, mappings, datasets, APIs, object-less actions, engine functions, flows, webhooks, connectors, email templates, agents and skills — phase 1 complete — and, by its dated note P1.10 (2026-11-08), tools; supersedes nothing).

---

## TL;DR

The metadata registry key is `org/type/name` — it has **no package
coordinate** (`refKey` in `packages/metadata-core/src/types.ts`). Objects
dodge collisions because their names are namespace-prefixed (`crm_account`)
and map to physical tables; a clash fails **loudly** at the DB. But
**bare-named UI/automation metadata** (`page`, `dashboard`, `flow`, `app`,
`action`, `doc`) is not container-scoped at resolution time: two installed
packages that each define a `page` named `home` produce the same logical key,
and the read path **silently returns whichever package registered first**.

The original decision was *per-item collision detection* at registration time
— turn the silent shadow into a loud error. That guard shipped and **stays**
as a cheap backstop. But re-examined for an **app marketplace**, per-item
detection is the wrong terminal design: two independent vendors that both ship
a `page/home` would be *unable to coexist*, and a marketplace whose packages
can't be installed together on common names is not a marketplace.

**Revised decision.** Treat the problem as one of **identity and scoped
resolution**, not write-time clash detection:

1. **Package id is the global identity and the routing/container key.** It is
   reverse-domain (`com.acme.crm`), so the vendor is baked in — two vendors'
   CRMs (`com.acme.crm` vs `com.beta.crm`) never collide, even though both
   want the word "crm". It is URL-safe and already the platform's dependency
   identity.
2. **`namespace` stays the object prefix, enforced unique *per installation*
   at install time.** A package whose namespace is already owned by a
   *different* installed package is **refused** — making explicit and early a
   constraint the object/table layer already enforces implicitly (a duplicate
   `CREATE TABLE crm_account` fails loudly at the DB).
3. **Resolution is package-scoped, keyed on the package id.** A bare name
   resolves within the caller's package first (`getItem(type, name,
   currentPackageId?)`; items already carry `_packageId`). Because package ids
   are globally unique, two packages shipping `page/home` coexist and each
   caller resolves to its own — a cross-package clash *cannot mis-resolve* for
   any caller carrying its package id.
4. **The per-item cross-package throw retires.** Distinct packages are always
   disambiguable by package id, so what the original guard flagged as a
   collision is now the *supported* coexistence case. Same-package writes
   overwrite (idempotent reload); the `os lint` namespace-prefix rule keeps
   authoring hygiene.
5. **Namespace rename-on-install is an explicit non-goal for now** (deep
   rewrite of every object name, cross-reference, and formula). v1 is
   *refuse-on-conflict*; rename is a separate future work item.
6. **The package-id URL is transparent; a per-tenant namespace alias is an
   optional sugar** (`/apps/crm` → `com.acme.crm`), never the stored identity.

## 1. Context

### 1.1 The registry key carries no package coordinate

Metadata identity is `(org, type, name)`:

```ts
// packages/metadata-core/src/types.ts
export function refKey(ref: Pick<MetaRef, 'org' | 'type' | 'name'>): string {
  return `${ref.org}/${ref.type}/${ref.name}`;
}
```

Nothing in that key says *which package* a `system/page/home` came from. For
objects this is harmless: object names are validated against a namespace
prefix in the kernel (`validateNamespacePrefix` in
`packages/spec/src/stack.zod.ts`) because they become physical table names, so
two packages cannot both ship `account` — and if they tried, the second
`CREATE TABLE` fails **loudly** at the database.

Bare-named UI/automation metadata has no such backstop. `page`, `dashboard`,
`flow`, `app`, `action`, and (as of ADR-0046) `doc` only require
`SnakeCaseIdentifierSchema`. Two packages can each legitimately declare a
`page` named `home`.

### 1.2 The silence is in the *read*, not the write

In the objectql `SchemaRegistry`, generic (non-object) metadata is stored
under a **composite** key when a package id is present:

```ts
// packages/objectql/src/registry.ts — registerItem()
const storageKey = packageId ? `${packageId}:${baseName}` : baseName;
collection.set(storageKey, item);
```

So `crm` and `hr` both shipping `page/home` do **not** overwrite one map entry
— they sit under `crm:home` and `hr:home`. The write keeps the package
coordinate. The corruption is one layer up, at **read** time, which throws it
away:

```ts
// getItem() — returns the FIRST composite key matching `:<name>`
for (const [key, item] of collection) {
  if (key.endsWith(`:${name}`)) return item as T;
}
```

`getItem('page', 'home')` takes **no package/app context** and returns
whichever entry the `Map` iterates first — i.e. whichever package registered
first. The other package's `home` is unreachable, with no error. The frontend
mirrors this exactly: `pages.find(p => p.name === pageName)` in `objectui` is
the same first-match-wins bug over the merged list.

**The root cause is context-free resolution + a missing package coordinate in
the address — not a write conflict.**

### 1.3 Why the marketplace lens changes the answer

The original ADR optimised for "don't touch the installed base" and chose
write-time detection. Run that forward in a marketplace:

- Vendor A ships `page/home`. Vendor B ships `page/home`. They never
  coordinate — that is the definition of a marketplace.
- A tenant installs A, then B → the **second install fails** with
  `MetadataCollisionError`.

For common names (`home`, `dashboard`, `settings`, `main`, `report`) this is
frequent. *Loud failure is correct for a single-repo authoring mistake; it is
the wrong behaviour for two independent vendors.* The `warn` escape hatch only
re-introduces the silent shadow it set out to kill.

### 1.4 Two "package names" — pick the right field

| field | shape | role | collision profile |
| --- | --- | --- | --- |
| **package id** (`manifest.id`) | reverse-domain `com.acme.crm` | global identity; dependency resolution already keys on it | vendor baked in → structurally safe |
| **namespace** (`manifest.namespace`) | short snake_case `crm` | mandatory object prefix (`crm_account`); URL-pretty | "land-grab" word; **most** collision-prone |
| package display name (`manifest.name`) | "Acme CRM" | human label | n/a (not an identifier) |

`namespace` is the *worst* candidate for a global unique key — everyone wants
`crm`. `package id` is the durable identity. This split drives the decision.

### 1.5 What is *not* a collision (must keep working)

- **Same-package reload** (dev reload, idempotent install) — same owner.
- **Runtime / DB overlay (ADR-0005)** — a `sys_metadata` row overlaying a
  packaged artifact; the sanctioned override path.
- **Object ownership / extension** — `own` / `extend` via `registerObject`,
  never through this guard.
- **Navigation contributions (ADR-0029)** — `appNavContributions`, not a
  duplicate `app` registration.
- **Deliberate cross-package references** — a package referencing another's
  page/app *by qualified reference* (see §3.3).

## 2. Goals & non-goals

**Goals**
- Make two independently-authored marketplace packages **coexist** even when
  they share bare names — without either silently shadowing the other.
- Give UI/automation metadata the same collision-safety objects already enjoy,
  by reusing the package container rather than renaming every artifact.
- Keep the cheap, shipped runtime guard as a backstop for the narrow
  same-package case.
- Zero false positives on overlays, same-package reloads, objects, and nav
  contributions.

**Non-goals**
- **Namespace rename-on-install.** Out of scope for v1 (see §3.5).
- Retrofitting `namespace_`-prefix *renames* onto existing bare-named artifacts
  (`page`, `flow`, …) — the container, not the artifact name, carries the
  scope.
- Changing the `org/type/name` key shape of `sys_metadata` rows.
- Cross-**org** overlay semantics (unchanged; ADR-0005 governs them).

## 3. Decision

### 3.1 Package id is the identity and the routing/container key

The route/container coordinate for an installed package's UI is its **package
id** (`manifest.id`, reverse-domain). With the current **one-app-per-package**
invariant, the app *is* the package container:

```
/apps/<packageId>/page/home          → com.acme.crm's home
/apps/<packageId>/dashboard/sales     → that package's dashboard
```

Reverse-domain ids are URL-safe (`.` is an unreserved path character) and make
two vendors' "crm" packages structurally distinct. This aligns app routing
with the identity the platform already uses for dependency resolution
(`packageId: 'com.acme.crm'`).

> **Identity vs display.** `packageId` is the key; the human label stays in
> `app.label` / `manifest.name` (i18n). The URL is `/apps/com.acme.crm`; the
> app switcher still shows "Sales CRM".

### 3.2 Namespace is the object prefix, gated unique-per-install

`manifest.namespace` remains the mandatory object-name prefix
(`${namespace}_${shortName}`, kernel-validated). The install path **refuses**
a package whose namespace is already owned by a *different* installed package
in the same installation, with an actionable error naming both packages.

This is not new work attributable to this ADR — the object/table layer
*already* requires per-install namespace uniqueness (two packages with
namespace `crm` both try to create `crm_account` and the second fails at the
DB). The gate just makes that constraint **explicit and early** (a clean
pre-install check) instead of a half-applied install blowing up at
`CREATE TABLE`.

Note the gate is **not load-bearing for routing** under §3.1 — routing keys on
the globally-unique package id, which is correct with or without the gate
(local dev, build-time, federation). The gate serves the object/table layer
and is the basis for the optional per-tenant alias (§3.6). Reserved namespaces
(`base`, `system`, `sys`) are exempt, as today.

### 3.3 Resolution is package-scoped (prefer-local, qualify-to-cross)

`getItem`/route resolution resolves a bare name **within the current package
first**, keyed on the **package id**:

- Within `/apps/<packageId>/…`, a bare `page/home` resolves to *this
  package's* `home`. The current package id is already known from the route and
  from React context (`activeApp._packageId`), so this is a single-field
  scoping — `getItem(type, name, currentPackageId?)` — not a signature change
  at every call site. Items already carry their owner (`_packageId`, ADR-0010),
  so the match is `_packageId === currentPackageId`.
- A **deliberate cross-package reference** uses a qualified form
  (`<packageId>:<name>`) — the only place a second package's metadata is
  reachable, and it is explicit.

The disambiguation rests on the **package id being globally unique**, *not* on
the namespace gate: two packages legitimately ship `page/home`, store under
distinct composite keys (`com.acme.crm:home`, `com.acme.hr:home`), and each
caller resolves to its own package's item. **A cross-package clash on
`page/home` therefore cannot mis-resolve for any caller that carries its
package id** — which every routed UI surface does. A *context-free* read
(`getItem` with no package id) is best-effort: it returns the first match and
the caller is expected to pass the package id when it cares.

### 3.4 Per-item cross-package detection retires; same-package overwrite stays

The original proposal's per-item guard threw `MetadataCollisionError` whenever
two **different** packages registered the same `(type, name)`. Under
package-scoped resolution that is exactly the case we now *support*: package
ids are always distinct, so prefer-local always disambiguates two different
packages — there is no unresolvable cross-package clash to detect. The
cross-package **throw is retired**; two distinct packages coexist on the same
bare name by construction.

What remains is the narrow, genuinely-ambiguous case the guard still earns its
keep on: **a write with no real package provenance** (a `sys_metadata`/runtime
overlay) is governed by the ADR-0005 overlay precedence (artifact-vs-DB warning,
unchanged), and **same-package re-registration** simply overwrites (idempotent
reload). Authoring-time hygiene — an author shipping two `page/home` in one
package — stays covered by the `naming/namespace-prefix` lint in `os lint`.

> **Narrowed (2026-10-08) — the security catalog is out of §3.4.** Positions,
> permission sets and capabilities each hold ONE namespace per deployment: a
> package whose position, permission set or capability bears a name an installed
> package, the environment catalog or a built-in already holds is refused at
> registration, and the error names both holders. §3.4 rests on every caller
> carrying its package id; an assignment carries a bare position or
> permission-set name with no package context (ADR-0131 D4), so for these three
> types a shared name is a real ambiguity, not the disambiguable one described
> above. Every other type keeps §3.4 as written. See
> [Addendum (2026-10-08)](#addendum-2026-10-08-the-security-catalog-holds-one-name-per-deployment--34-narrowed).

> **Narrowed (2026-11-06) — picklists, mappings, datasets, APIs, object-less
> actions, engine functions, flows, webhooks, connectors, email templates, agents
> and skills are out of §3.4, and tools since 2026-11-08 (P1.10).** Their consumers resolve the name with no package — a field's
> `picklist`, an import's `mappingName`, a dashboard's `datasetName`, the
> endpoint matcher's one API per name, `/actions/global/NAME`, a flow `script`
> node's function, the automation engine's one armed flow per name, the
> dispatcher's one declared webhook per name, the connector picker's one
> connector per name, a send's `template`, `/meta/agent/NAME`, an MCP client's
> skill prompt, `/meta/tool/NAME` and a skill's `tools` — so with two holders every caller is
> served one of them, chosen by registration order, measured on a booted
> two-package deployment (#30803). Once the cold boot has sealed the registry, a
> package whose picklist, mapping, dataset, API, object-less action, flow,
> webhook, connector, email template, agent, skill or tool bears a name another
> installed package holds is refused at managed install and at package registration (a built-in's
> name, at managed install), and a package whose handlers bring a function
> another package holds is refused at the hook binder's bind, each naming both
> holders and the rename. ⛔ The environment catalog is never a holder: an
> environment item under a package's name is the ADR-0005 overlay. ⛔ Nor is the
> email service's built-in template bundle: an app's same-named template
> overrides it by contract (ADR-0131 D6), so that package holds no template name
> and is refused none. Every other type keeps §3.4 as written, among them an
> action bound to an object. See
> [Addendum (2026-11-06)](#addendum-2026-11-06-bare-names-resolved-without-a-package-hold-one-package--34-narrowed).

> **Note (2026-11-09, [#31685](https://github.com/objectstack-ai/objectstack/issues/31685)) — the
> lint sentence above still holds.** [ADR-0150](./0150-behavioural-metadata-addressed-by-package-objects-keep-the-literal-prefix.md)
> child P ([#31669](https://github.com/objectstack-ai/objectstack/issues/31669)) retired the
> rule's bare-name finding for the types ADR-0150 D1 puts in buckets 2–4, and kept the finding
> this section relies on (ADR-0150 D9): two items of one type that land on one registry key
> inside one package — among its apps, pages, dashboards, flows, actions (per `objectName`),
> reports and datasets (`DUPLICATE_KEYED_TYPES`, `packages/cli/src/commands/lint.ts`) — are
> still reported. What the rule covers now is in §5.

### 3.5 Namespace rename-on-install is deferred (non-goal)

Renaming a colliding namespace on install would require rewriting **every**
object name (`crm_account` → `acme_account`), every cross-reference, and every
formula / view / flow that names `crm_account`. That is a deep rewrite, not a
URL change. v1 is **refuse-on-conflict** (§3.2). Rename-on-install is recorded
as future work, not part of this decision.

> **Amended (2026-11-07, #30794) — rename-on-install ships for unmanaged copies, and only for them.**
> An unmanaged install ([ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D6)
> may name a `targetNamespace`. The copy's new base takes it as its `namespace`. Every copied object
> name takes it in place of the package's, and a name that lacks the package's prefix takes it in front.
> Every reference the engine reads follows (the first bullet below says where). That is the deep rewrite this section describes, done by
> the one engine `duplicatePackage` already applies (ADR-0070 D4): `planNamespaceRename`,
> `packages/metadata-protocol/src/package-namespace-rename.ts`. Both doors call it, so the two renames
> cannot drift. The doors share the rename and nothing more: only the duplicate rebinds a permission
> set's `packageId` (ADR-0086 D3), which the import never does, and only the import judges the copy
> names against the item-name grammar and the identifier limits below.
>
> - **The rename runs after view containers are expanded.** A view item follows its object, and so
>   does a view container (a view named exactly like an object) and every view it expands into; this
>   holds on both doors, so a bare object's container now follows it under the duplicate too.
>   Translations are named `<targetNamespace>_<locale>`, with the object keys inside them renamed. A
>   field keeps its key. Free text is renamed only at a whole prefixed object name.
> - **Every refusal the names can answer comes before the base exists**: a copy name another object's
>   copy takes, a copy name the item-name grammar refuses, a copy name longer than an object's table
>   identifier (63) or an item name (255) may be, and a renamed key that meets a key the item already
>   holds. `targetNamespace` is judged by `manifest.namespace`'s own declaration, and the shared
>   namespaces `base`, `system` and `sys` are refused; both refusals answer `400 INVALID_REQUEST`,
>   naming `targetNamespace`.
> - **§3.2's refuse-on-conflict runs on the renamed names.** A `targetNamespace` another package owns
>   is refused, and so is a renamed name the environment or a managed package holds.
> - ⛔ **A managed install is never renamed.** It keeps the package's namespace and its upgrade
>   channel, and `targetNamespace` beside it is refused (`400 INVALID_REQUEST`) before anything is
>   fetched. For a managed install, §3.2 stands exactly as written.
> - **Provenance** is the import answer's `sourceNamespace` and the install-local answer's
>   `installedFrom.namespace`. Both are information only, as ADR-0131 D6 records provenance.
> - **The request carries it, the CLI does not.** `targetNamespace` is a key of the import's request
>   (`importUnmanagedPackage`) and of the `POST /api/v1/marketplace/install-local` body;
>   `os package install` sends none.
>
> Not in this amendment: renaming bare non-object names (ruling C on #30798 makes every
> package-authored top-level name carry the namespace, see the
> [2026-11-06 addendum](#addendum-2026-11-06-bare-names-resolved-without-a-package-hold-one-package--34-narrowed)),
> seed data (the import copies none), and the hosted-cloud default namespace
> (objectstack-ai/cloud#3624).

> **Note (2026-11-28, [#37245](https://github.com/objectstack-ai/objectstack/issues/37245); from
> #36166 — PR #37065, following #35823 — PR #36138).** On the amendment's rename sentence, "a name
> that lacks the package's prefix takes it in front". On the unmanaged rename path that sentence has
> three bounds.
>
> 1. **A package that declares no `namespace`** is refused, not renamed, when no object name carries
>    the namespace derived from its id and two or more object names share a first segment. Each
>    object of each such group is refused (`400 INVALID_REQUEST`), whether every object shares
>    the segment (#36138) or a stray object stands beside the group (#36166); the stray is not named
>    and does not lift the refusal. So two-word short names the package repeats (`purchase_order`
>    beside `purchase_item`) are refused too, and declaring `namespace` lifts the refusal
>    (`packages/metadata-protocol/src/package-unmanaged-install.ts#derivedNamespaceContradiction`).
> 2. **A package that declares a `namespace`** is refused for each object name the namespace-prefix
>    judge refuses under it
>    (`packages/spec/src/kernel/namespace-prefix.ts#validateObjectNamespacePrefix`, asked by
>    `packages/metadata-protocol/src/package-unmanaged-install.ts#declaredNamespaceContradiction`).
>    The rename has no declared prefix in such a name to replace, and every authoring door already
>    refuses that name.
> 3. **Decided to stay as written:** a namespace-less package's single object, foreign prefix or not
>    (`demoasset_asset` alone copies as `TARGET_demoasset_asset`), because one name cannot tell a
>    two-word short name from a foreign prefix. Namespace-less object names that share no first
>    segment (`purchase_order` beside `asset_owner`, bare `asset` beside `site`) also stay as
>    written.
>
> A body that writes the id-derived namespace out as `namespace` is judged as declared, so bound 2
> applies to it and the shapes in bound 3 are refused for it. Each refusal is raised before the base
> exists. Pinned in `packages/metadata-protocol/src/package-unmanaged-install.test.ts`.

### 3.6 The package-id URL is transparent; a friendly alias is optional

A reverse-domain URL — `/apps/com.acme.crm/page/home` — is **self-describing**:
vendor (`acme`), product (`crm`), and surface are legible at a glance, the way
Android package names, Java FQNs, and `k8s` `namespace/name` are. For a host
that runs third-party packages this is a feature, not noise: "which package is
this page from?" is answerable from the URL alone — a trust, support, and
debugging win — and one vendor's `crm` cannot be mistaken for another's.

Its one real cost is **length**. When a short URL is wanted, a host MAY expose a
**per-tenant friendly alias** — `/apps/crm` resolving to `com.acme.crm` —
because the namespace gate (§3.2) makes the namespace unique *within a tenant*.
The alias is a tenant-local presentation convenience layered over the canonical
package-id route; it is **never** the stored identity. Canonical = package id
(robust, coordination-free); alias = namespace (pretty, tenant-scoped). The
alias is optional and out of scope for the phases below.

## 4. Consequences

- **Two vendors' packages coexist.** `com.acme.crm` and `com.beta.crm` install
  side by side; each `home` page is reachable under its own
  `/apps/<packageId>/…` container. The marketplace becomes viable for
  common-named packages.
- **Cross-package safety becomes structural, not detected.** Package-scoped
  resolution (§3.3) keyed on the unique package id means two packages never
  mis-resolve a shared bare name, so the `O(every page/dashboard/flow)`
  per-item registration scan is retired. The remaining install-time work is a
  single `O(1)`-per-package namespace check for the object/table layer (§3.2).
- **Object and UI metadata share one scope model.** The package container
  scopes both; the long-standing "objects are safe, UI metadata isn't"
  asymmetry disappears, with **zero artifact renames**.
- **A namespace land-grab is now a clear, early install error** rather than a
  `CREATE TABLE` failure mid-install or a silent first-registered-wins read.
- **Local development is unaffected** until install: a dev can use namespace
  `crm` locally; the conflict is only adjudicated when installing into an
  installation that already owns `crm`.
- No change to the `sys_metadata` key shape, the overlay model, or object/nav
  paths.

## 5. Implementation phasing

Status legend: **[done]** shipped · **[proposed]** not yet built ·
**[deferred]** out of scope here.

- **[done]** Authoring lint: `naming/namespace-prefix` in `os lint` reports two
  warning-only findings over the declarations of one package (amended in place
  2026-11-09, [#31685](https://github.com/objectstack-ai/objectstack/issues/31685), after
  ADR-0150 child P, [#31669](https://github.com/objectstack-ai/objectstack/issues/31669)).
  - **The duplicate finding** (§3.4, kept by ADR-0150 D9): a name declared twice in one
    package among its apps, pages, dashboards, flows, actions (per `objectName`), reports
    and datasets (`DUPLICATE_KEYED_TYPES`). It asks for a distinct name, never for a prefix.
  - **The bare-name finding** judges only the collections whose names keep the literal
    prefix (`PREFIX_JUDGED_COLLECTIONS`): capabilities, spelled `NS.SHORT` (ADR-0150 D1
    bucket 1; maintainer ruling 2026-11-06T11:08Z, recorded in
    [#30804 comment 6683456244](https://github.com/objectstack-ai/objectstack/issues/30804#issuecomment-6683456244)),
    and positions, one slot per name in the environment (ADR-0150 D7). It judges a package
    that declares `manifest.namespace`, and gives the rename as its `fix`. A name carries
    the namespace when it is the namespace itself, starts with `<ns>_`, is a dotted
    `<ns>.<short>` name, or starts with `sys_`; an item that declares `overrides` is not
    judged.
  - **Every other type keeps its short name.** ADR-0150 identifies buckets 2–4 by
    (package, name) (D1), so child P retired the warning that asked for `<ns>_<short>`
    there (D9), and a name already prefixed stays valid. The permission set `guest_portal`,
    exempted by ruling 2026-11-06T14:57Z
    ([#30804 comment 6687835712](https://github.com/objectstack-ai/objectstack/issues/30804#issuecomment-6687835712);
    `PLATFORM_REQUESTED_BARE_NAMES`), is no longer judged at all: permission sets are
    bucket 2.
  - **No refusal follows.** Phase 3 of ruling C on #30798 (#30806), which was to turn the
    bare-name finding into a refusal at `defineStack` and the save door, is withdrawn
    (maintainer ruling A 「转向包寻址」, recorded in
    [#30806 comment 6721941146](https://github.com/objectstack-ai/objectstack/issues/30806#issuecomment-6721941146);
    ADR-0150's status line).
- **[done] Phase 1 — install-time namespace gate.** `NamespaceConflictError` +
  the gate in `SchemaRegistry.installPackage` (refuses a package whose
  `manifest.namespace` is already owned by a different installed package;
  same-package reload and shareable `base`/`system`/`sys` exempt;
  `OS_METADATA_COLLISION=warn` downgrades). Tests:
  `registry-namespace-install-gate.test.ts`.
- **[done] Phase 2 (backend) — package-scoped resolution.**
  `getItem(type, name, currentPackageId?)` prefers the current package's
  composite entry, keeping ADR-0005 overlay precedence; backward compatible.
  The per-item **cross-package throw is retired** (§3.4) — two distinct
  packages coexist on the same bare name. Tests:
  `registry-prefer-local-resolution.test.ts`; the original
  `*-cross-package-collision.test.ts` are rewritten from "throws" to
  "coexists + prefer-local resolves".
- **[done] Phase 2 (frontend) — prefer-local in objectui.**
  `preferLocal(list, name, ownerPackageId)` keyed on `_packageId`, wired at the
  page/dashboard/report/header bare-name sites.
- **[proposed] Phase 2 (frontend, remaining) — package-id routing.** Move the
  `/apps/:appName` segment to the package id and select the active app by
  `_packageId` (closing the app-selection ambiguity that `appName` leaves
  open). Optional: the per-tenant namespace alias (§3.6).
- **[proposed] Phase 3 — qualified cross-package references.** Define and
  document the `<packageId>:<name>` reference form for the deliberate
  cross-package case (nav contributions, shared pages); resolution falls back
  to it after the prefer-local lookup.
- **[deferred] Phase 4 — namespace rename-on-install.** Out of scope here;
  separate ADR if/when pursued.

## 6. Notes

- The `metadata-core` repository (`refKey`, `put`) is the conceptual root of
  the missing package coordinate; its optimistic-concurrency `parentVersion`
  check already rejects a blind base-layer double-create with `ConflictError`.
  The genuinely *silent* path was the objectql `SchemaRegistry` read
  resolution — which §3.3 makes package-scoped.
- `objectui` route inventory (for Phase 2): metadata reachable by name divides
  into (a) already-safe — `object`/`view` (kernel namespace), `component`
  (`:ns/:name` segment), `doc` (ADR-0046 authoring prefix), marketplace/package
  routes (already keyed on `packageId`); (b) package-scoped via this ADR —
  `page`/`dashboard`/`report`; (c) one-off — `app` (now keyed on `packageId`);
  (d) intentionally global — `action`, Studio's `metadata/:type/:name` admin.

---

## Addendum (2026-08-08): publish-time / marketplace namespace exclusivity

> **Status of this addendum: Accepted (2026-08-08).** The maintainer accepted
> it as drafted, D2 and D3 rule 2 included, on #1825
> ([acceptance comment 5226411687](https://github.com/objectstack-ai/objectstack/issues/1825#issuecomment-5226411687),
> 2026-08-08 13:55Z); PR #6671 landed it the same day with this line still
> reading "Proposed", that comment being the acceptance record of authority
> until the line caught up (2026-11-06, #30814). It is **additive to §3.2** and
> **supersedes no text above** — §§1–6 stand verbatim, the install-time gate's
> semantics are unchanged, and §3.5 (namespace rename-on-install) stays
> deferred. What it adds is a **second, earlier checkpoint** in front of the
> install gate: a global `namespace → publisher` exclusive registration made at
> **marketplace publish time**.
>
> **Ruling this addendum executes** (maintainer-approved fleet decision,
> 2026-08-06, issue #1825 — quoted verbatim):
>
> 「准——立 ADR-0048 addendum,定 publish-time / marketplace 全局命名空间独占注册契约。
> 起步口径:保留粒度从**纯 namespace** 起步(不含 version-range,复杂度不前置);
> 共享命名空间(base/system/sys)白名单、存量 grandfathering、install-time 反查
> 平台注册表三个 open question 在 ADR 内逐条定。」
>
> *(Approved — establish an ADR-0048 addendum defining the publish-time /
> marketplace global namespace exclusive-registration contract. Starting
> position: reservation granularity starts at the **bare namespace** (no
> version-range — do not front-load that complexity); the three open questions —
> shared-namespace whitelist (base/system/sys), grandfathering of existing
> packages, and install-time reverse lookup against the platform registry — are
> each settled inside the ADR.)*
>
> The same disposition also fixed: reservation granularity = pure namespace;
> shared-namespace whitelist aligned with the install gate's `base`/`system`/
> `sys`; existing packages grandfathered first-come; rename/transfer stays
> **deferred**. This addendum honours all four.

### A.0 Where the surface actually stands today (verified against `main`, 2026-08-08)

Recording the measured state, because the whole addendum is a claim about a gap:

- **Install time is the only enforcement point that exists.**
  `SchemaRegistry.installPackage()` in `packages/objectql/src/registry.ts`
  refuses a package whose `manifest.namespace` is already owned by a
  *different* installed package (`NamespaceConflictError`), exempting shareable
  platform namespaces via `isShareableNamespace()` (`RESERVED_NAMESPACES =
  {base, system}` plus `sys`) and same-package reload, with
  `OS_METADATA_COLLISION=warn` as the documented downgrade. Pinned by
  `packages/objectql/src/registry-namespace-install-gate.test.ts`; surfaced on
  the service contract as `PackageService`'s `namespaceConflicts` /
  `conflicts` (`packages/spec/src/contracts/package-service.ts`).
- **Publish time has zero namespace surface — not partial, none.**
  `PackageSchema` (`packages/spec/src/cloud/package.zod.ts`) carries
  `manifestId`, `ownerOrgId`, `visibility`, `publisher`, and listing metadata,
  and has **no `namespace` field at all**; `CreatePackageRequestSchema` does
  not accept one; `objectstack package publish`
  (`packages/cli/src/commands/package/publish.ts`) derives and transmits
  `manifest_id` only. The namespace never leaves the artifact.
- **The marketplace review pipeline** (enterprise-side, outside this repo)
  today checks the `manifest_id` **reserved-prefix** rule and nothing about
  namespaces. Adding the namespace uniqueness check to it is exactly
  **minimal version A** below.

So the exposure is precise: two vendors can each publish a package claiming
namespace `crm`, both listings are valid, and the collision is only discovered
by the **tenant** — the one party who cannot fix it — at the moment they try to
install the second one.

### A.1 Decision

#### D1 — The reserved unit is the bare `namespace`. No version-range.

The reservation record is keyed on the namespace string alone, as validated by
`manifest.namespace` today (`/^[a-z][a-z0-9_]{1,19}$/`,
`packages/spec/src/kernel/manifest.zod.ts`):

```
reservation := {
  namespace:        'crm',              // the key — globally unique
  publisherOrgId:   <sys_package.owner_org_id>,
  claimedByManifestId: 'com.acme.crm',  // the manifest that first claimed it
  claimedAt:        <ISO-8601>,
  grandfathered:    false,              // see D4
}
```

Rationale on the three axes:

- **Real business need (实际业务需求).** The thing that breaks is a physical
  table name — `crm_account` — and a table name has no version axis. Two
  versions of the *same* vendor's package never collide (same owner); two
  vendors' packages collide at *every* version pair. A version-range dimension
  would therefore be reserved capacity that no real conflict can consume.
- **Long-term soundness (长远合理性).** `(namespace, version-range)` would let
  vendor A own `crm@1.x` and vendor B own `crm@2.x`. Since the install gate is
  per-installation and version-blind, a tenant installing A@1 and B@2 still
  collides — the finer key would grant reservations the enforcement layer
  cannot honour, which is worse than no key at all. Granularity can only be
  *widened* later (a range is a refinement of the whole); starting narrow is
  the reversible direction.
- **AI-mistake prevention (防 AI 犯错).** One key, one owner, one answer to
  "who owns `crm`?". A range-keyed registry has an interval-overlap predicate
  at its heart, and an agent asked to "check the namespace is free" would have
  to know that "free" is a function of the version being published. The bare
  key makes the wrong answer unrepresentable.

#### D2 — The reservation is held by the **publisher**, not by the package

A publish is rejected when the namespace is reserved by a **different**
`publisherOrgId`. Within one publisher it is allowed, and merely records an
additional `claimedByManifestId` under the existing reservation.

This is deliberate and is the only place the publish gate is *looser* than the
install gate. The reason is which conflicts are **resolvable by someone**:

- *Cross-vendor* collision is unresolvable by any party — neither vendor can be
  made to yield, and the tenant is the one who suffers. That is the case the
  registry exists to make impossible, and it hard-fails.
- *Same-vendor* collision (a vendor publishing `com.acme.crm2` as the successor
  to a retired `com.acme.crm`, reusing namespace `crm`) is entirely within one
  party's control. Blocking it would permanently strand a vendor's own
  namespace behind their own deprecated package, with no transfer flow to
  escape through (transfer is deferred — §A.4). The install gate still refuses
  to co-install the two, which is the correct outcome for a successor pair, and
  the publish response carries a warning naming the sibling.

#### D3 — Shared-namespace whitelist: exactly the install gate's set, and it is *unreservable*

`base`, `system`, `sys` — i.e. `RESERVED_NAMESPACES ∪ {'sys'}`, the identical
set `isShareableNamespace()` already exempts. Two distinct rules apply to them,
and conflating the two is the trap:

1. **They are never reserved and never conflict.** A publish carrying one of
   them neither creates a reservation nor consults one, exactly mirroring the
   install gate's exemption. This is required for correctness, not convenience:
   `sys_*` objects are contributed by many packages by design
   (`registerNamespace` is intentionally many-to-one), so an exclusivity check
   over them would reject the platform's own composition.
2. **They are restricted by publisher tier, not by first-come.** Only
   `publisher: 'objectstack'` (the first-party tier already in
   `PackagePublisherSchema`) may publish a package whose namespace is in the
   whitelist. Anyone else is rejected. Exemption from *exclusivity* must not
   read as *open season*: `manifest.zod.ts` already states these are
   "platform-reserved" and that `sys_`-prefixed object names belong to the
   platform, and without rule 2 the whitelist would be the single cheapest way
   for a third party to ship objects that shadow platform tables.

Rationale on the three axes: **real need** — the platform genuinely ships many
packages under `sys`, so the whitelist must exist; **long-term soundness** —
deriving it from the same constant the install gate uses means the two gates
cannot drift into disagreeing about what is shareable, which is the drift the
issue's acceptance criterion ("compose without drift") names; **AI-mistake
prevention** — an agent generating a manifest that picks `system` as a
"neutral-sounding" namespace is refused at publish with a tier reason, instead
of silently acquiring shadowing rights.

#### D4 — Grandfathering: first-come, frozen, and shrink-only

When the registry is switched on, back-fill it rather than starting empty:

1. For every namespace appearing in already-published marketplace packages,
   award the reservation to the publisher of the **earliest published version**
   carrying it (first-come). Ties break on `sys_package.created_at`, then on
   `manifest_id` lexicographically, so the back-fill is deterministic and
   re-runnable.
2. Every *other* publisher already shipping that namespace is recorded as a
   **grandfathered claim** (`grandfathered: true`). A grandfathered claim
   permits **new versions of the packages that already existed** under that
   namespace, and permits nothing else — in particular it does **not** permit a
   *new* package to take the namespace.
3. The grandfathered set is **closed at switch-on and shrink-only** thereafter.
   No new entry can ever be created; entries leave when the package is
   unlisted or migrates off the namespace.

Rationale on the three axes: **real need** — retroactively invalidating a
published package breaks tenants who already installed it, and this addendum
must not create an outage to close a future hole; **long-term soundness** —
first-come is the only rule that needs no adjudicator, and a shrink-only
exception list is the same ratchet shape the repo uses everywhere else (an
exception that cannot grow eventually costs nothing); **AI-mistake
prevention** — the alternative rules all require judgement ("who deserves
`crm`?"), and a judgement call in a gate is a call an agent will make wrongly
and confidently.

A grandfathered pair remains **un-co-installable** — the install gate says so
today and continues to. That is the pre-existing state being preserved, not a
regression introduced here. Note also the expected size: third-party publishing
is not open (§A.5), so at switch-on the corpus is first-party plus internal, and
the grandfathered set is expected to be empty or near-empty. If the back-fill
finds a non-trivial set, that is evidence the switch-on is late.

#### D5 — Install-time cross-check of the platform registry: **advisory, fail-open, never authoritative**

The contract is defined here; the implementation is deferred to the
enterprise-side card.

`PackageService` gains an **optional** namespace-registry lookup port. When a
host has a platform connection (`@objectstack/cloud-connection`), the install
path MAY resolve `namespace → { publisherOrgId, grandfathered }` and compare it
against the incoming artifact's provenance. On mismatch it emits a **warning and
a trust signal** in the install surface — *"this package claims namespace `crm`,
which is reserved on the ObjectStack Marketplace by another publisher"* — and
**installs anyway**. On lookup failure, timeout, or no platform connection, it
**fails open silently**: no warning, no block, no log noise.

This is a refusal to make the remote registry load-bearing, for three reasons:

- **Local development and air-gapped installs must keep working.** §4's "Local
  development is unaffected until install" is a load-bearing property of this
  ADR, and a hard remote check would repeal it.
- **The local correctness property is already fully enforced locally.** The
  invariant that matters — *no two installed packages in this installation
  share a namespace* — is completely decided by Phase 1's in-process gate with
  no network involved. The registry adds **provenance** ("who is the legitimate
  owner of this name in the world"), which is a trust signal, not a correctness
  one. A trust signal that can hard-fail an install turns a marketplace outage
  into a total install outage across every tenant.
- **Sideloading is the case this addresses, and sideloading is a deliberate
  act.** The user installing an artifact from outside the marketplace has
  already stepped outside it; what they lack is *information*, and information
  is what the advisory check gives them.

Rationale on the three axes: **real need** — the only scenario this covers is a
sideloaded artifact squatting a marketplace name, which is a trust problem, not
a data-integrity one; **long-term soundness** — the advisory can be promoted to
blocking later behind an explicit host policy, whereas a blocking check cannot
be relaxed once tenants depend on it; **AI-mistake prevention** — "advisory,
fail-open" is stated here as the contract so an implementer cannot reasonably
read the deferred card as licence to add a network dependency to the install
path.

#### D6 — The per-tenant alias (§3.6) is unaffected, and stays tenant-local

The friendly alias `/apps/crm → com.acme.crm` is unchanged. Making it explicit,
because the issue asked how alias and exclusivity interact:

- The alias is derived from the **installed** namespace, whose uniqueness within
  the tenant is guaranteed by the local install gate — not by the global
  reservation.
- The global registry is **never consulted to resolve a route**. Route
  resolution stays offline and canonical-package-id-keyed (§3.1/§3.3).
- A tenant cannot alias a namespace it has not installed, and a global
  reservation confers no alias anywhere.

Global reservation and tenant alias therefore do not interact at all: one is a
publish-time authority record, the other a tenant-local presentation
convenience. That non-interaction is the design, not an oversight.

### A.2 The publish-time check — minimal version A

The pipeline gains exactly one check. Stated as an algorithm so the enterprise
implementation and this repo's gate cannot drift:

```
onPublish(manifestId, namespace, publisherOrgId, publisherTier):

  if (namespace is absent)                       -> allow      # namespace is optional today
  if (namespace ∈ {base, system, sys})                          # D3
      return publisherTier === 'objectstack'
        ? allow                                                 # no reservation written
        : reject NAMESPACE_RESERVED_PLATFORM

  r := registry.lookup(namespace)                               # D1
  if (r is null)                 -> registry.claim(...); allow  # first claim wins
  if (r.publisherOrgId === publisherOrgId)                      # D2
      -> registry.addManifest(manifestId); allow (+warn if new manifestId)
  -> reject NAMESPACE_ALREADY_RESERVED { namespace, ownerPublisher, since }
```

Notes that are part of the contract:

- **`namespace` must travel with the publish payload.** It does not today
  (§A.0), so `PackageSchema` / `CreatePackageRequestSchema` gain a `namespace`
  field mirroring `manifest.namespace`, and the CLI reads it off the artifact
  the way it already reads `manifest.id`. This is the one open-side schema
  change the contract implies, and it is the first item of the deferred card —
  without it, the enterprise gate has nothing to check.
- **Only `visibility: 'marketplace'` publishes are gated.** `private` and `org`
  packages never enter the global namespace, are never checked, and never
  create a reservation. A private package is protected by the install gate
  alone, exactly as today.
- **The rejection is a first-class error code**, registered in the ADR-0112
  ledger (`packages/spec/src/api/error-code-ledger.zod.ts`) alongside the
  existing `PACKAGE_PUBLISH_FAILED` / `MANIFEST_CONFLICT` family, so a client
  can distinguish "your namespace is taken" from a generic publish failure. The
  names above are the proposed spellings; registration lands with the
  implementation card, not with this ADR.
- **The error must name the remedy**, on the precedent of
  `NamespaceConflictError`'s message: which namespace, who holds it, since
  when, and that the fix is to choose another namespace (the manifest field and
  every object-name prefix) — not to retry.

### A.3 Open / commercial boundary

Aligned with the cloud ADR-0016 iron rule **强制免费、治理收费** (*mandatory
things are free; governance is paid*), as this repo already applies it in
ADR-0105 D12 — the split is **code vs. activation**, not code vs. code.

**Open, in this repo (free):**
- `manifest.namespace` and its validation; the `namespace` field on the publish
  payload schemas.
- The install-time gate, `NamespaceConflictError`, `isShareableNamespace()`,
  the shareable-namespace constant, and `OS_METADATA_COLLISION=warn` —
  unchanged.
- The advisory lookup **port** and its fail-open semantics (D5), plus the error
  codes and this contract.

**Enterprise / marketplace (governance, paid):**
- The reservation registry itself — storage, the publish-time gate, ownership
  records, the D4 back-fill and grandfathered ledger, dispute handling, and any
  future transfer administration.

The iron rule is satisfied because the free half is the half that keeps an
installation **correct**: any deployment, on any tier, offline or not, is fully
protected from a namespace collision corrupting its schema, because the local
gate refuses the install. The paid half prevents a collision from being
*discovered late* and provides an operated global authority to adjudicate names
— a hosted governance service, which is precisely what 治理收费 designates. A
deployment without it is never unsafe, only less informed.

### A.4 Non-goals (explicit)

- **Version-range reservation granularity** — D1; not deferred pending design,
  actively rejected as a starting position.
- **Namespace rename / ownership transfer** — remains **deferred**, as in the
  original issue (「暂不考虑」) and reaffirmed in the 2026-08-06 disposition. A
  reservation is created and released; it is never moved between publishers.
  D2's publisher-scoped key is what keeps the absence of a transfer flow from
  stranding a vendor's own name.
- **Namespace rename-on-install** — unchanged non-goal, §3.5.
- **Squatting policy and dispute adjudication** — operational marketplace
  policy, not a protocol decision; out of scope for this ADR.
- **Any change to install-gate semantics**, its shareable set, its
  same-package-reload exemption, or the `OS_METADATA_COLLISION=warn` downgrade.
- **Enforcement outside the marketplace.** Local dev, private registries, and
  sideloading are not policed and are not intended to be (D5).

### A.5 Activation precondition (hard)

> **The `namespace → publisher` uniqueness check MUST land before third-party
> publishing opens.** It is an acceptance criterion for opening third-party
> publishing, not a follow-up to it.

Recorded verbatim from the same issue thread:
「**三方 publisher 开放前必须完成 namespace→publisher 唯一性检查**」 (*the
namespace→publisher uniqueness check must be completed before third-party
publisher access opens*).

The ordering is not stylistic. Every package published before the check exists
becomes, by D4, a **grandfathered** entry that the registry can never revoke —
so each day the gate is late permanently enlarges a set that is otherwise
shrink-only. While publishing is first-party only, that set is bounded by our
own discipline; the moment it is open, it is bounded by nothing. Conversely,
building the gate earlier than this buys nothing: with no third-party
publishers there is no cross-vendor collision to prevent, which is exactly why
the work sat on hold. This addendum therefore draws the **contract** now and
lets the enterprise-side implementation be scheduled against the opening date.

> **Note (2026-11-06, #30814) — where the precondition stands; no decision
> changes.** Phase A2, the publish-time gate (§A.6), stays bound to this
> precondition: it lands before third-party publishing opens, and the opening
> waits for it. While publishing is first-party only, first-party namespaces
> are reserved at switch-on by D2 and D4 (the D3 whitelist aside, which is
> never reserved and stays first-party-tier only): the back-fill awards each
> published namespace to the publisher of its earliest published version, and
> the reservation is held by that publisher. So no separate official reserved
> list is needed. Phase A1 is landed: PR #6864 (2026-08-09) carries
> `namespace` on the publish payload in this repository, read off the
> artifact's `manifest.namespace`, with its cloud-side receiver in
> objectstack-ai/cloud#1927 (per #30814).

### A.6 Phasing

Status legend as in §5.

- **[done] Phase A1 — carry the namespace to publish.** `namespace` on
  `PackageSchema` / `CreatePackageRequestSchema`; `objectstack package publish`
  reads it off the artifact manifest. Open-side, this repo. Prerequisite for
  everything below. Landed by PR #6864 (2026-08-09).
- **[proposed] Phase A2 — the publish-time gate (minimal version A).** §A.2's
  algorithm in the marketplace review pipeline, plus the reservation store.
  Enterprise-side. **This is the item bound by §A.5.**
- **[proposed] Phase A3 — grandfathering back-fill.** D4's deterministic
  back-fill, run once at switch-on, emitting the closed grandfathered set as a
  reviewable artifact. Enterprise-side.
- **[deferred] Phase A4 — advisory install-time cross-check.** D5's optional
  port and its fail-open advisory. Contract fixed here; implementation
  scheduled independently, and explicitly *not* a precondition for A2.
- **[non-goal] rename / transfer of a reservation** — §A.4.

### A.7 Consequences

- **A namespace collision becomes the publisher's problem at publish time**,
  where exactly one party can fix it cheaply (pick another namespace before
  anything ships), instead of the tenant's problem at install time, where
  nobody can.
- **Two gates, one vocabulary.** Both keyed on the bare namespace, both
  exempting the same `base`/`system`/`sys` set from the same constant. The
  issue's "compose without drift" criterion is met by construction rather than
  by convention.
- **The gates are deliberately asymmetric in exactly one respect** (D2:
  publisher-scoped vs package-scoped). This is documented rather than
  accidental, and it is the loose direction — publish never accepts something
  install would have to refuse *between different vendors*; it accepts one
  vendor's successor package, which install correctly refuses to co-install.
- **The install path acquires no network dependency** (D5), so offline, local,
  and air-gapped installs behave identically to today.
- **A grandfathered exception set exists but cannot grow** (D4), so the cost of
  switching the registry on late is bounded at switch-on and decays thereafter.
- **Open-source deployments lose nothing.** They keep the gate that prevents
  corruption; what they do not get is the global authority that would have told
  them earlier.

---

## Addendum (2026-10-08): the security catalog holds one name per deployment — §3.4 narrowed

> **Status of this addendum: Accepted** — it records a maintainer ruling. It
> **narrows §3.4 for three metadata types and supersedes no other text**: §§1–6
> and the 2026-08-08 addendum stand verbatim.
>
> **Ruling this addendum records** — Q4 on #15196, answered by the maintainer
> 「15196 Q3 A Q4 A」 (ruling record 6050490870, 2026-10-08); the ruled option's
> text, verbatim:
>
> > The three security catalog types (positions, permission sets, capabilities)
> > each hold one namespace per deployment. Installing or registering a package
> > whose position, permission set or capability bears a name an installed
> > package, the environment catalog or a built-in already holds is refused, the
> > error naming both holders. ADR-0048 §3.4's retirement of the cross-package
> > throw is narrowed to leave these three types out: an assignment carries a
> > bare name with no package context, so for the security catalog a shared name
> > is a real ambiguity, not the disambiguable one §3.4 describes for UI metadata.
>
> Not taken: **B** (assignments carrying `package + name`, which rewrites the
> ADR-0131 D4 reference syntax and puts a prefix on every assignment) and **C**
> (resolution by registration order: who holds a permission would depend on load
> order).

### N.1 Why §3.4's premise does not hold for these three types

§3.4 retires the cross-package throw because "prefer-local always disambiguates
two different packages": every routed UI surface carries the package id of the
caller, so two packages' `page/home` never compete for one caller. The security
catalog has no such caller. A user holds the position `sales_manager`, a position
binds the permission set `sales_user`, a permission set grants the capability
`export_data` — each reference is a **bare name** (ADR-0131 D4), stored in
assignment rows and junction rows with no package coordinate, and resolved by a
read that takes no package context. Two holders of one name therefore leave the
grant to whichever definition that read happens to reach first.

That is not hypothetical. Measured before the ruling, on a booted kernel with two
packages sharing one name per type: the by-name catalog read resolved the
permission set and the capability to the **first**-registered package and the
position to the **last**-registered one — two different precedence rules inside
one catalog. An app declaring a permission set named `admin_full_access` beside
the platform's own was accepted, and the by-name read answered the app's set.

### N.2 What is refused

A package registration is refused when a position, permission set or capability
it declares names something another holder already holds. The holders:

- **an installed package** — including a disabled one, which is still installed
  and still holds its names;
- **the environment catalog** — an item authored in this environment rather than
  shipped by a package;
- **a built-in** — the platform's built-in identity positions and audience
  anchors, and its curated capabilities. The platform's permission sets are
  declared by the security plugin's own package and are held by it like any
  other package's.

The error names both holders and carries an ADR-0112 envelope (`422`, with the
code the §3.2 namespace gate already uses): the condition is the same one — a
name in a deployment-wide namespace is already taken — and so is the remedy:
rename, or uninstall the other holder.

### N.3 What stays as §3.4 has it

- **Same-package re-registration** — an idempotent reload, a re-install, a hot
  reload — is one holder, not two, and simply overwrites.
- **Every other metadata type** keeps §3.4's coexistence: two packages' `page/home`
  still coexist under distinct composite keys.
- **A write with no package provenance** — an environment save over a
  package-held name, which is how every `sys_metadata` hydration arrives — stays
  under ADR-0005 overlay precedence. The ruling covers installing or registering a
  package, not a metadata author's save; that path is unchanged by this addendum.
- **No downgrade.** `OS_METADATA_COLLISION=warn` softens the §3.2 namespace gate
  only; no ruling extends it to this refusal.

> **Amended (2026-10-08) — the cold boot.** The hydration write stays unjudged as
> a write, and the post-hydration check judges the package's claim against it:
> after `sys_metadata` hydration and before `kernel:ready`, every package-held
> permission set and position name is checked against the environment catalog,
> and a name the environment already holds fails the boot with the N.2 envelope,
> naming both holders (ruling record 6063176077 on #22307, letter A).

### N.4 Where it is implemented

`@objectstack/objectql`: the rule and its holders in `security-catalog-namespace.ts`;
the package door in `SchemaRegistry.installPackage` (ahead of every mutation, so a
refused package leaves no record) and the item seam in `SchemaRegistry.registerItem`
for a package-bound registration that reaches the registry directly. Every package
registration reaches the package door before any in-memory registrar runs, so the
boot of a conflicting composition — an artifact boot included — is refused in its
first phase.

---

## Addendum (2026-11-06): bare names resolved without a package hold one package — §3.4 narrowed

> **Status of this addendum: Accepted** — it records phase 1 of a maintainer
> ruling. It **narrows §3.4 for more metadata types, one family per change (P1.2,
> P1.7, P1.8, P1.9 — the last), and supersedes no other text**: §§1–6, the 2026-08-08 addendum and
> the 2026-10-08 addendum stand verbatim.
>
> **Ruling this addendum records** — #30798, answered by the maintainer
> 「同意 c」 (ruling record 6676670839, 2026-11-06). The ruled option's text,
> verbatim:
>
> > **C. Every name carries the namespace** — Extend ADR-0129's literal prefix to
> > every package-authored top-level metadata name (`crm_send_email`), except
> > names already derived from a prefixed object (fields, object extensions,
> > container views) or already namespaced (translations `<ns>_<locale>`);
> > enforced at `defineStack`/`os validate` and the save door; same-name clashes
> > become impossible by construction
>
> and its phasing, verbatim: "**Now:** extend the existing registration refusal
> (A's mechanism) to the silent types. It closes silent mis-resolution for
> packages already in the field. After phase 3 it remains only as the backstop
> for the cases C cannot reach: packages that declare no namespace, the shared
> `base`/`system`/`sys` namespaces, and third-party packages inside the
> deprecation window." Phase 1 is #30803; the lint, the templates and the skills
> are phase 2 (#30804, #30805); `defineStack`, the save door and the ADR-0129
> amendment are phase 3 (#30806).

### P1.1 Why §3.4's premise does not hold for the data family: `picklist`, `mapping`, `dataset`

§3.4 rests on every caller carrying its package id. These three consumers carry
none when they resolve the name. Measured on a booted showcase with two packages,
`alpha` and `beta`, each shipping one item per type under the same bare name, in
both registration orders (#30803, stage 1):

- **`picklist`** — a field's `picklist: NAME` resolves the first-registered
  package's list for both packages' objects: the second package's object is
  served the other package's options, and its own values are refused at write
  (`VALIDATION_FAILED`).
- **`mapping`** — an import's `mappingName` resolves the first-registered
  package's mapping; the other package's import answers `400
  MAPPING_TARGET_MISMATCH`.
- **`dataset`** — a dashboard's `datasetName` query runs the first-registered
  package's dataset.

Each answer flips with registration order, and none warns.

### P1.2 What is refused

Once the cold boot has sealed the registry (P1.3), a package registration is
refused when a picklist, mapping or dataset it declares bears a name another
holder already holds — at managed install (the package door,
`SchemaRegistry.installPackage`, ahead of every mutation) and at package
registration (the item seam, `SchemaRegistry.registerItem`, for a package-bound
registration that reaches the registry directly). The holders:

- **an installed package** — including a disabled one, which is still installed
  and still holds its names; a nested plugin declares under its parent package;
- **a built-in** — none today for these types; the vocabulary keeps the holder so
  a platform-held name is refused the way the security catalog refuses one, and,
  as there, only the package door asks it.

⛔ **Never the environment catalog** — the one difference from N.2. For these
types an item authored in this environment under a package's name is the ADR-0005
overlay of that package's item, not a second holder; a registration with no
package is never judged, and the registry's bare slot is never read as a holder.

The error is N.2's envelope (`422`, the §3.2 namespace gate's code), lists every
conflicting name in one refusal, names both holders, and carries the rename that
clears it: the incoming package's namespace prefixed to the name (`beta_status`),
the one naming rule ruling C ends at. A package with no namespace, or one in a
shared `base`/`system`/`sys` namespace, is refused without a rename.

### P1.3 The cold boot

Every package registers again at every boot, through the same two doors, so a
deployment that already holds a clash would stop booting if the doors refused
then. During a boot the doors therefore judge nothing. Once every package of the
boot has registered — `kernel:bootstrapped`, after the `kernel:ready` rehydrates —
the engine plugin seals the registry, and every name two installed packages
already hold is handled by one switch, `BARE_NAME_COLD_BOOT_MODE`:

- **`'warn'`** — one warning line naming every such name, both holders and the
  rename; the boot continues and changes nothing about which holder each caller
  is served;
- **`'refuse'`** — the boot is refused with the P1.2 envelope, as N.3's
  amendment refuses the security catalog's.

The maintainer ruled the cold boot of a deployment that already holds a clash on
2026-11-06 (#30803): it warns, and only a new holder is refused — the switch is
`'warn'`. In either mode the doors refuse a NEW
holder after the seal. A package that already holds a name is never a new holder
of it: a reload, a re-install or an upgrade of a package that came through the
boot beside another holder keeps its name, while a third package is refused,
naming both. A kernel that withholds the boot-phase hooks never seals, and there
the doors never refuse.

### P1.4 What stays as §3.4 has it

- **Same-package re-registration** is one holder, not two.
- **Every type not listed** keeps §3.4's coexistence: two packages' `page/home`
  still coexist, an object-bound action stays keyed `objectName:name`, a job stays
  keyed `appId:jobName`, and the unmanaged import's own all-type refusal is
  unchanged.
- **A picklist extension** (`picklistExtensions`) adds values to another
  package's list by design; it holds no name.
- **A paired `.custom` package's declared override** (ADR-0146 D2) is a stored
  row bound to its pair, never a package holder, so the refusal does not close
  the override path.
- **No downgrade.** `OS_METADATA_COLLISION=warn` softens the §3.2 namespace gate
  only.

### P1.5 The series, complete

Phase 1 joined P1.2's list one family per change under #30803, each measured
first, as the maintainer ordered on 2026-11-06 (all of them kept in #30803): the
data family (P1.1), the request family (P1.7), the flow family (P1.8) and, last,
the AI family — `agent` and `skill` (P1.9). P1.9's change closes phase 1. `tool`
and `rag_pipeline` were never in the ruling's list; P1.9 records what was
measured of them. `tool` joined afterwards, on its own card and measurement
(P1.10, 2026-11-08); `rag_pipeline` stays out.

### P1.6 Where it is implemented

`@objectstack/objectql`: the rule, the holders, the overridable baseline
(`OVERRIDABLE_BASELINE_PACKAGES`, P1.8) and the switch in
`bare-name-one-holder.ts`; the package door in `SchemaRegistry.installPackage` and
the item seam in `SchemaRegistry.registerItem`; the function door in
`bindHooksToEngine`, through `SchemaRegistry.claimBareNameFunctions`; the seal in
`SchemaRegistry.sealBareNameHolders`, called by the engine plugin at
`kernel:bootstrapped` through `sealBareNameHoldersAtColdBoot`.

### P1.7 The request family: `api`, the object-less `action`, the engine function registry

Measured with P1.1's two packages, in both orders (#30803, stage 1):

- **`api`** — the endpoint matcher keeps one API per name, the last-registered:
  that package's path answers `200` and the other package's declared path `404`.
- **the object-less `action`** — `/actions/global/NAME` runs the last-registered
  package's handler while `/meta/action/NAME` serves the first-registered
  package's declaration, so the button a client draws and the code that runs
  come from two packages. The handler bind warns that it replaces one, naming
  neither package.
- **the engine function registry** — one function per name, the last-registered,
  resolved with no package by a flow `script` node's `function` and an action's
  `target`.

**What is refused.** An API and an object-less action join P1.2's list: the same
two doors, the same holders, the same envelope and rename. An action **bound to
an object** (`objectName`, or a collector's `object`) is not covered — it is keyed
`objectName:name` from declaration to handler — so it neither holds a name nor is
refused over one, whatever object-less action shares its name.

A function is not a registry item: a package's functions are code its runtime
module brings, and the one door they pass is the hook binder's bind
(`bindHooksToEngine`, `functions`), which the runtime makes for a package under
the handler owner `app:<packageId>` — read as that package. The bind records the
package's claim to each function name; once the cold boot has sealed the
registry, a bind bringing a function another package holds is refused ahead of
every registration and bind it would make, every conflicting name in one
refusal, naming both holders and the rename. A package binding its own functions
again (a hot reload) is no new holder, and uninstalling a package releases its
claims. Not judged: a bind naming no owner, an entry with no callable handler,
and a direct `ObjectQL.registerFunction` call — the imperative registration a
host's own code makes outside any package's bind. A hook's `handler` was never
ambiguous: the binder resolves it among its own package's functions only.

**The cold boot** reads the bind claims with the registry's holders, under P1.3's
switch: two packages of one boot binding one function name are named in the same
warning line, as packages, never as their handler owners.

### P1.8 The flow family: `flow`, `webhook`, `connector`, `email_template`

Measured with P1.1's two packages, in both orders (#30803, PR 3):

- **`flow`** — the automation engine keys its flow map by the bare name and
  arms ONE flow per name: the lexicographically-first package's
  (`resolveFlowPrecedence`), whichever registered first, with a warning naming
  both — the one type of the nine that warns; `/meta/flow/NAME` serves the
  FIRST-registered package's declaration, so in one order the body the designer
  opens and the body that runs come from two packages. A third package installed
  after the boot under that name installs (`200`) and is shadowed.
- **`webhook`** — the dispatcher's declared-webhook reader keeps the
  FIRST-registered package's declaration per name and never subscribes the
  other, silently; `/meta/webhook/NAME` serves the same one.
- **`connector`** — `/meta/connector/NAME` (the by-name door the designer's
  connector picker reads) serves the FIRST-registered package's descriptor,
  silently. Two provider-bound instances under one name at boot are already
  refused by the automation service (ADR-0097's duplicate, fatal at boot); after
  the boot the second is logged at `error` and skipped, its install answering
  `200`.
- **`email_template`** — a send's `template: NAME` resolves the
  FIRST-registered package's bundle, silently; `/meta/email_template/NAME` serves
  the same one.

**What is refused.** All four join P1.2's list: the same two doors, the same
holders, the same envelope and rename. A provider-bound connector instance and a
catalog descriptor hold the name alike — it is the connector's identity in the
engine's registry and the picker both. An email template's NAME holds its
bundle: the registry keys the type by `(name, locale)` (`pkg:name@locale`), the
holder reading strips the member, two members of one package's bundle are one
holder, and another package's member of that name — another locale included — is
one conflict, on the name.

**The overridable baseline.** The platform's built-in auth templates are
code-declared under the email service's own package
(`EmailServicePlugin.init`, `@objectstack/plugin-email`), and the template loader
serves any OTHER package's `(name, locale)` member over them by contract
(ADR-0131 D6/D10: an app declaring `auth.password_reset` overrides the
platform's copy). So that package is an overridable baseline for
`email_template` (`OVERRIDABLE_BASELINE_PACKAGES`): it neither holds a template
name nor is refused one, at the package door, the item seam and the cold boot
alike. The first other package to take a built-in name holds it; a second is
refused naming the first, never the baseline. No other type has a baseline today.

**Not judged.** A paired `.custom` package's declared override of a base
package's flow (ADR-0146 D9 item 1) is a stored row bound to its pair, hydrated
into the bare slot — the environment catalog, never a package holder, so the
override path stays open. The automation service's own duplicate refusal of two
provider-bound instances in ONE boot (ADR-0097) runs before the seal and stands;
the doors here judge the install that follows a boot. The kernel `metadata`
service's `(type, name)` overwrite is not a consumer of these four on a
composed runtime (the webhook reader falls back to it only with no registry),
and is not judged.

**The cold boot** reads the four with the registry's other holders, under
P1.3's switch: the flow precedence warning keeps naming both packages and arming
one, as before; the bare-name warning names every clash once with its rename.

### P1.9 The AI family: `agent`, `skill` — the series' last

Measured with P1.1's two packages, in both orders, plus a third package
installed after the boot (#30803, PR 4):

- **`agent`** — `/meta/agent/NAME` serves the FIRST-registered package's
  agent, silently. It is the one by-name read of an agent the open framework
  serves: the kernel `metadata` service, which the MCP `agent_prompt` reads,
  answers no package agent at all on the composed runtime (ADR-0063 §2: agents
  are platform-owned), and the agent runtime that resolves an agent by name for
  chat is the cloud's, not measured here.
- **`skill`** — an MCP client's `prompts/get` of a skill resolves the
  FIRST-registered package's skill (`listSkillPrompts` keeps the first row per
  name and drops the other), silently; `/meta/skill/NAME` serves the same one.
  ADR-0063 §2 names the skill the third-party extension primitive, so this is
  the family's live collision.

A third package installed after the boot under either name installs (`200`) and
is shadowed. Neither type warns.

**What is refused.** Both join P1.2's list: the same two doors, the same
holders, the same envelope and rename. Neither is bundled, and neither has an
overridable baseline or a built-in name. An agent and a skill are two types: one
package's agent and another's skill under one name never meet.

**Not in the list.** A `tool` is not covered by this change — the ruling's types
do not name it. Measured beside them: `/meta/tool/NAME` serves the
first-registered package's tool as well. (It joined the list later, on its own
card and measurement: P1.10.) A
`rag_pipeline` cannot be declared through `defineStack` (the stack schema
refuses `ragPipelines`) and registered nothing in the measurement. `rag_pipeline` is left
as §3.4 has it.

**The cold boot** reads the two with the registry's other holders, under P1.3's
switch (`'warn'`). This is the series' closing change: phase 1's list is
complete, and phase 2 (#30804, #30805) and phase 3 (#30806) follow.

### P1.10 (2026-11-08) `tool` joins the list, after the AI family

A dated note under this addendum; it narrows §3.4 for one more type. The
header's Addenda entry, §3.4's 2026-11-06 note, P1.5 and P1.9's "Not in the
list" name it beside the earlier types. The maintainer accepted a separate card for `tool` out of P1.9's
measurement (「以上都同意」, 2026-11-08, #31414): measure the readers that resolve a
tool by name, and if any carries no package, `tool` joins P1.2's list the way
the AI family did.

**Measured** on objectstack `69244406`, beside P1.9's booted measurement:

- `/meta/tool/NAME` serves the FIRST-registered package's tool, silently, in
  either registration order (P1.9), and a third package installed after the boot
  under that name installs (`200`) and is shadowed.
- Every reference to a tool carries its bare name and nothing else. A skill's
  `tools` list admits only a snake_case name (the spec's `SkillSchema`, bound by
  the cloud agent runtime); an AI tool definition and a tool call carry a name
  and no package (`AIToolDefinition`, `ToolCallPart` in the AI service
  contract); the MCP bridge registers each tool under its name and calls it by
  that name, and an MCP server holds one tool per name (a second registration of
  a name throws). An agent's guardrail matches a tool by its name.
- The cloud agent runtime (read by the cloud seat at objectstack-ai/cloud
  `ba6f0fa`, #31414) resolves a tool by bare name too, for chat (a skill's
  `tools`) and MCP alike, against an in-process tool registry keyed by the name
  that plugins fill in code; the metadata `tool` item is a mirror for Studio and
  reaches no handler there. So no reader on either side carries a package, and
  one such reader is enough.

**What is refused.** `tool` joins P1.2's list, last: the same two doors, the
same holders, the same envelope and rename. It is not bundled, and it has no
overridable baseline and no built-in name. An agent, a skill and a tool are
three types: one package's item of one and another package's item of another
under one name never meet.

**The cold boot** reads it with the registry's other holders, under P1.3's
switch (`'warn'`). `rag_pipeline` stays as P1.9 left it.
