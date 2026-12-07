# ADR-0130: The release artifact is the co-ownership boundary — one artifact, N packages

**Status**: Accepted (2026-09-01) — accepted by the merge that landed it on `main` ([#14151](https://github.com/objectstack-ai/objectstack/pull/14151), commit `682d03ba7`), which is itself the acceptance act for a governed surface (Prime Directive #14).
**Scope bounded by the 2026-09-02 addendum**
([#14487](https://github.com/objectstack-ai/objectstack/issues/14487)): the permission matrix
§1.3(a) measures is **not** part of this boundary's payoff — permission sets stay whole in the
`type: app` package.
**D4's emitted shape amended by the 2026-09-22 addendum**
([#14512](https://github.com/objectstack-ai/objectstack/issues/14512)): a multi-package artifact
carries its metadata **once**, in `packages[]` — the flattened copy is no longer emitted beside
it. D4's read-both rule and D7 are unchanged, so every artifact already on disk still loads.
**D8's deferral end point amended by the 2026-10-25 addendum**
([ADR-0141](./0141-inter-app-dependency-declared-checked-before-install.md) D5,
[#25403](https://github.com/objectstack-ai/objectstack/issues/25403)): a package that declares
`dependencies` on an installed package and shares its namespace is that package's co-owner at the
install gate, across artifacts (and its declared siblings' — ADR-0141 D5), so the owner field is deferred until **marketplace publishing**
rather than until a module's first standalone artifact. The same addendum records that the
2026-09-02 addendum's #14488 line is stale. D1–D7 are unchanged.
**Deciders**: ObjectStack maintainer, 2026-09-01, live PM chat, verbatim and untranslated:
「立 ADR 起草卡派发」and 「14122 作为epic 任务集中跟踪」— approving the proposal in
[#14122](https://github.com/objectstack-ai/objectstack/issues/14122) into the ADR-drafting lane
and promoting that issue to the epic that tracks the whole work family. The director seat's
four-axis evaluation (recorded on
[#14122 comment 5490688405](https://github.com/objectstack-ai/objectstack/issues/14122#issuecomment-5490688405))
concluded "方案合理,建议接受" and added the two tightenings this record carries as D3 and D5.
**Builds on**: [ADR-0003](./0003-package-as-first-class-citizen.md) (the package as the
first-class versioned artifact — the noun this record composes),
[ADR-0019](./0019-app-as-consumer-unit.md) D1–D4 (the App is the only consumer-facing unit; an
App owns **a set of** namespaces), [ADR-0048](./0048-cross-package-metadata-collision.md) §3.2
(the install-time namespace gate this record amends) and its
[2026-08-08 addendum](./0048-cross-package-metadata-collision.md#addendum-2026-08-08-publish-time--marketplace-namespace-exclusivity)
D2 (the publisher-held reservation the deferred owner field will align with),
[ADR-0005](./0005-metadata-customization-overlay.md) (the org overlay keyed on object/field
names — why not renaming is a compatibility answer, not only an ergonomics one),
[ADR-0116](./0116-plugin-ordering-declared-contract.md) (plugin ordering is a **declared**
contract resolved by one topological sorter),
[ADR-0129](./0129-object-name-is-the-canonical-id.md) D1–D2 (the object `name` is the canonical
id and carries its module prefix literally — the reason a rename is a deep rewrite),
[ADR-0025](./0025-plugin-package-distribution.md) (`engines.protocol`, the forward-compatibility
mechanism this record reuses instead of inventing one).
**Evidence**: [#14122](https://github.com/objectstack-ai/objectstack/issues/14122) (hotlong,
including 修订 1), measured against running `@objectstack/*` **17.2.0** instances of
`steedos-labs/hotcrm-heimao` and `objectstack-ai/hotcrm`. Every anchor this record cites into
**this** repository was re-verified against `origin/main` `c85a2657` while drafting; the two
places where the proposal's citation did not survive that re-verification are recorded in
§7 rather than silently corrected.
**Consumers**: `@objectstack/spec` (`stack.zod.ts` — `ObjectStackDefinitionSchema`,
`ComposeStacksOptionsSchema`), `@objectstack/objectql` (`SchemaRegistry.installPackage`,
`ObjectQL.registerApp`, `ObjectQLPlugin`'s manifest service), `@objectstack/core`
(`plugin-order.ts`), `packages/cli` (`os compile` / `os build`), the marketplace install path,
`objectui` (the Studio package picker, §7), and every package author splitting a product into
modules.

---

## TL;DR

A product that wants internal module boundaries has exactly two options today, and both are
bad: keep everything in one flat package (no boundary at all), or split into packages with
separate namespaces — which means **renaming every object**, a rewrite
[ADR-0048](./0048-cross-package-metadata-collision.md) §3.5 already declared a non-goal.

This record takes a third road that costs no rename: **compile per package, ship one JSON, keep
N manifests inside it, register N packages in dependency-topological order at load time.**

The load-bearing insight is that the runtime registry was **already built multi-package**:
namespaces are stored as `Map<namespace, Set<packageId>>`
(`packages/objectql/src/registry.ts#registerApp`), registration is per-manifest
(`ObjectQL.registerApp`, `packages/objectql/src/engine.ts#registerApp`), uninstall is per-package
(`SchemaRegistry.unregisterObjectsByPackage`, `packages/objectql/src/registry.ts#unregisterObjectsByPackage`), and objects already carry a
per-item owner. **The only gate is `installPackage`** — and that gate's criterion
(`owner !== manifest.id`, `packages/objectql/src/registry.ts`) is a *proxy*. What it means to ask is "do these
packages have the same owner?"; what it actually asks is "are they the same package?". This
record corrects the proxy to its intent: **the release artifact itself is the co-ownership
declaration**, because everything inside one artifact is delivered atomically by one publisher.

No `owner` field is added to the manifest (D8). The consumer model of
[ADR-0019](./0019-app-as-consumer-unit.md) does not move a single letter (D2). And the gate
relaxation is **mechanically inseparable** from the install-time object-name uniqueness check
that today rides along on it for free (D3) — because relaxing one without the other is the only
part of this design that can reach customer data.

---

## 1. Context

The evidence below is #14122's, measured downstream on 17.2.0. It is summarised here because a
decision record must carry the need it answers; the instruments and full tables live on the
issue.

### 1.1 The boundary that does not exist is paid for as a fork

`steedos-labs/hotcrm-heimao` is a **fork** of the standard `hotcrm` — the only mechanism
available for "standard product plus customer customization". #14122 measures the fork tax
directly: upgrading `@objectstack/*` 17.1.0 → 17.2.0 had to be done **twice**, hitting the same
obstacles (sharing seeding, the StackBlitz double-lockfile gate) in both repositories, with the
knowledge carried across by hand.

The telling measurement is what the fork actually contains: the six files that touch standard
objects are **+1,000 / −15 lines**, and all fifteen deleted lines are *replacements*, not
removals of capability. Roughly **95% of the fork is additive**. It is a fork because the
platform offers no boundary, not because the work is divergent.

### 1.2 The product's own modules are expanding too

This is not only about customer forks. `hotcrm` wants to extend the sales module with CPQ;
黑猫 added "orders and gross-margin calculation" — 12 objects plus 8 hooks. All of it lands in
one `src/`, flat alongside the standard CRM objects.

### 1.3 Three measurable consequences

**(a) The maintainer cannot see their own system.** Studio's scope is the package. In 黑猫's
single package: 30 objects flat, 29 flows flat (two of which both truncate to
`Case Escalation…` and are visually indistinguishable), and a permission matrix of 30 rows × 9
CRUD columns × 6 permission sets that interleaves `客户/联系人/商机` with
`运费标准/等级政策/工厂成本`. The one section that *is* grouped — navigation — is grouped only
because it renders the single grouping an author was ever able to write down (`app.navigation`'s
group nodes).

That asymmetry is structural, and re-verified here: the object document has **no** grouping,
module, category or section key — the only `group` spelling in
`packages/spec/src/data/object.zod.ts#userActions` is a *rejection-guidance* entry redirecting the
author to the view's `userActions`. There is nothing for Studio to group by.

**(b) The context budget has no module boundary.** The product promise is that a CRM sales
module fits whole in an AI context window, and downstream that promise is ratcheted
mechanically. #14122 reports 黑猫 at `authored total 178,417 / 180,000`, headroom 1,583 — hard
against the ceiling. Without module boundaries there is no *per-module* budget: every module
pushes against one ceiling and no one can say which module consumed it.

**(c) There is no sellable unit.** CPQ is meant to be sold separately and sits in the same
package as the sales module. Commercially it does not exist as a thing.

### 1.4 The three obvious roads, and why each is closed (#14122 §2)

| Road | Why it fails | Verified against `origin/main` |
| --- | --- | --- |
| **Add a `module` tag to objects/flows** | A pure grouping key priced at ~1,100–1,200 tokens across 190 authored files — **70–75% of the downstream ratchet's remaining headroom**, for zero enforcement. Raising the ceiling is a maintainer floor item, not an agent's. | The absence it would fill is real (§1.3a); the ratchet itself is a downstream-app script, see §7. |
| **Split into packages with separate namespaces** | This is **rename-on-install by another name**. `${namespace}_${shortName}` is kernel-validated and the object `name` **is** the table name, the REST path, the formula token and the saved-view key (ADR-0129 D1–D2). `crm_account` → `sales_account` breaks all of them. | ADR-0048 §3.5 and its Non-goals (line 171) already record this as an explicit non-goal: *"Namespace rename-on-install is an explicit non-goal for now (deep rewrite of every object name, cross-reference, and formula)."* |
| **Merge with the existing `composeStacks`** | It **flattens**, and flattening is the whole loss. Its `manifest` option is `z.union([z.enum(['first','last']), z.number().int().min(0)]).default('last')` — it *picks one manifest and drops the rest*. Running the full refactor through it lands back on one 30-object flat package: the benefit evaporates exactly where it was supposed to appear. | `packages/spec/src/stack.zod.ts#composeStacks`, with the doc comment above it stating the selection semantics ("Which manifest to keep when multiple stacks provide one"). |

### 1.5 What the runtime already does (the reason this is small)

Re-verified in this worktree, not taken from the proposal:

| Fact | Anchor |
| --- | --- |
| Namespace ownership is stored **many-to-one**: `private namespaceRegistry = new Map<string, Set<string>>();` | `packages/objectql/src/registry.ts#namespaceRegistry` |
| `getNamespaceOwners()` returns an **array** of package ids | `packages/objectql/src/registry.ts#getNamespaceOwners` |
| Registration is **per manifest** — `registerApp(manifest)` stamps each object with that manifest's id/namespace | `packages/objectql/src/engine.ts#registerApp` |
| Uninstall is **per package**, not a namespace sweep | `packages/objectql/src/registry.ts#unregisterObjectsByPackage` (`unregisterObjectsByPackage`) |
| The one place a second package is refused | `packages/objectql/src/registry.ts#installPackage` — the gate and the throw are inside it |
| The load-time call site that registers exactly one manifest | `packages/objectql/src/plugin.ts` (`ql.registerApp(manifest)`) |
| `validateSingleApp` constrains only `type: 'app'` — it returns `[]` for every other type. ⚠️ **A reading of 2026-09-01, no longer true since 2026-11-12** ([#32586](https://github.com/objectstack-ai/objectstack/issues/32586), merged as `9ae829108c`): the function also holds a `type: 'module'` package to at most one app, under [ADR-0019](./0019-app-as-consumer-unit.md) D3 as amended, and returns `[]` for every type but those two. | `packages/spec/src/stack.zod.ts#validateSingleApp` |
| Shareable namespaces are `{base, system}` plus `sys` | `packages/objectql/src/registry.ts#isShareableNamespace` + `packages/objectql/src/registry.ts#isShareableNamespace` (`isShareableNamespace`) |
| The artifact's `manifest` key is **singular and optional** on the schema `os compile` validates and writes | `packages/spec/src/stack.zod.ts`; `packages/cli/src/commands/compile.ts` (parse) and `packages/cli/src/commands/compile.ts` (write); `os build` is an alias of `os compile` (`packages/cli/src/commands/build.ts`) |

#14122 also measured the authoring side: a sub-package declaring `namespace: 'crm'`, defining
`crm_*` objects and injecting navigation through `navigationContributions` is ACCEPTED by
`defineStack` for all three of `plugin` / `module` / `app`. Cross-package lookups and
`navigationContributions` into a foreign app are ACCEPTED; a package's own `app.navigation`
pointing at a foreign object, and a hook attached to a foreign object, are REJECTED. Those two
rejections are the shape of the seam: **navigation crosses only through contributions, and the
split must follow hook ownership.**

---

## 2. Decision

### D1 — The release artifact is the co-ownership declaration

A release artifact MAY carry N package manifests. Everything inside one artifact is delivered
**atomically by one publisher** — it is built together, versioned together (D7), downloaded as
one file and installed in one act. That joint delivery **is** the ownership proof; nothing else
needs to assert it.

> **Note (2026-11-09, [#31685](https://github.com/objectstack-ai/objectstack/issues/31685)) — what
> co-ownership does not decide: how a reference between two packages of one artifact resolves.**
> The CLI's picklist-reference check and the post-seal install judge read the paragraph above (the
> install judge until E6, #31731) as
> letting a package resolve a list a sibling package of the same artifact owns, with no declared
> dependency (`packages/cli/src/utils/picklist-references.ts`). That allowance narrows to declared
> dependencies: a bare reference resolves from the referring package's own items, then the unique
> holder in its declared dependency closure (ADR-0141, plus `sys`), else it is refused naming every
> candidate ([ADR-0150](./0150-behavioural-metadata-addressed-by-package-objects-keep-the-literal-prefix.md)
> D3). A sibling in the same artifact is in that closure only when the referring package's manifest
> declares it, and the author's fix is that one `dependencies` entry. Maintainer ruling N1 on
> #31678, recorded in
> [#31678 comment 6729820123](https://github.com/objectstack-ai/objectstack/issues/31678#issuecomment-6729820123).
> D1's co-ownership claim, and the install gate it corrects, are unchanged.

Therefore the install gate's criterion is corrected from *"is this the same package id?"* to
*"are these co-owners within one artifact?"*. This is not a new permission being granted; it is
an existing check being asked the question it was always meant to ask. The 2026-08-06 ruling
recorded in ADR-0048's addendum already located ownership at the **publisher**, not the package
(addendum D2, `docs/adr/0048-cross-package-metadata-collision.md`); one artifact is the smallest
publisher-atomic unit the runtime can observe without a new field.

### D2 — The consumer model does not move; the artifact stops at the control plane

[ADR-0019](./0019-app-as-consumer-unit.md) D1–D3 stand **verbatim and unamended**. The consumer
still installs one thing, opens one thing, uninstalls one thing: the single `type: app` package.
The other packages in the artifact are `type: module` / `plugin` — ADR-0019 D2's "internal
contribution" tier, which that record defines as *"the 'frameworks inside the `.app` bundle':
they ship inside an App or are operator-provisioned, and are never independently browsed or
installed by a consumer"* (`docs/adr/0019-app-as-consumer-unit.md`). `isConsumerInstallable(type)`
already filters them out of the consumer marketplace and
`MarketplaceListingSchema.packageType` already cannot represent a non-App listing — neither
changes.

> ⚠️ **Pointer (2026-11-14): ADR-0019 D3 was amended on 2026-11-12**
> ([#32585](https://github.com/objectstack-ai/objectstack/issues/32585), merged as `958734cbac`).
> "D1–D3 stand verbatim and unamended" above is the reading of 2026-09-01 and is kept as written.
> The amended rule: "A suite (one install: an app package plus the module packages it composes) MAY
> surface more than one app, provided each app is defined by a different package of the suite, and
> an app package defines at most one app." D1 and D2 are not amended, so the consumer still
> installs and uninstalls one thing, the single `type: app` package. Of the three verbs only
> "opens" reads differently: a user opens an app, and a suite may offer more than one (ADR-0019's
> note under D1).

D4 of ADR-0019 accommodates this case in its own words, unchanged: *"An App declares and owns
**a set of namespaces**; uninstall is atomic over that set"* (`docs/adr/0019-app-as-consumer-unit.md`,
`docs/adr/0019-app-as-consumer-unit.md`) — a **set**, and its parenthetical already cites the very `Map<namespace, Set<packageId>>`
this record leans on (`docs/adr/0019-app-as-consumer-unit.md`).

⛔ **The line this must not cross.** The artifact is a **control-plane and publishing** noun. The
moment it becomes something a consumer browses, installs or uninstalls, it is the **suite**
ADR-0019 D3 removed by name, and that record's Apple argument (`docs/adr/0019-app-as-consumer-unit.md`, `docs/adr/0019-app-as-consumer-unit.md`) applies
unaltered: *"there is no user-visible container above the app"*. The artifact must never appear
in the consumer marketplace, never be an install target a consumer selects, and never be a unit
a consumer can partially uninstall. It has exactly one consumer-visible consequence — the App
you installed brought its modules — and that is the same consequence a plugin inside a package
has today.

> ⚠️ **Pointer (2026-11-14), the same amendment** (`958734cbac`). ADR-0019's amendment note,
> under "Records that restate D3", reads this paragraph: the line "stands as drawn", and "What
> ADR-0130 calls a suite is a container a consumer browses or installs, and that stays removed."
> From the amendment ADR-0019 uses "suite" for one install of an app package with its modules, "a
> descriptive word, not a package type"; that is not the container this line excludes. "Exactly
> one consumer-visible consequence" above is the reading of 2026-09-01 and is kept as written; it
> "gains a second: a module the app package brought may surface an app of its own."

**Recording convention.** ADR-0019's text is **not rewritten**. This record cross-references it
and is listed in its own `Builds on` line; per this repository's convention a governed record is
amended by an additive addendum or by a successor that cites it (the shape ADR-0048's 2026-08-08
addendum uses: *"additive to §3.2, supersedes nothing"*). Should the maintainer prefer the
amendment be visible from 0019 itself, the follow-up is a one-line **Related** entry on 0019
pointing here — additive, superseding nothing. ⛔ No original text of 0019 or 0048 is edited by
this work.

### D3 — The gate relaxation and the object-name uniqueness check are ONE change, mechanically

This is the only part of the design that can reach customer data, and it is therefore the only
part specified as a machine constraint rather than an instruction.

Today's namespace exclusivity is **carrying a second guarantee for free**. ADR-0048's own TL;DR
says why: objects *"dodge collisions because their names are namespace-prefixed (`crm_account`)
and map to physical tables; a clash fails **loudly** at the DB"*
(`docs/adr/0048-cross-package-metadata-collision.md`), and §3.2 grounds the gate on exactly that:
*"two packages with namespace `crm` both try to create `crm_account` and the second fails at the
DB"* (`docs/adr/0048-cross-package-metadata-collision.md`). So "no two packages share a namespace" has been silently proxying for **"no
two packages define the same object name."**

Relax the first without adding the second, and two packages in one artifact both defining
`crm_account` produce: no install-time error; a failure deferred to the DB layer (duplicate
`CREATE TABLE`) — **or, driver-dependent, one package silently overwriting the other's table
definition.** That last form is the only outcome in this whole design that can damage customer
data.

**Therefore, as an acceptance criterion, not a recommendation:**

1. The namespace-gate relaxation (#14122 §5.4) and the **install-time per-object-name uniqueness
   check** (#14122 §5.6) MUST land in the **same pull request**. Neither may ship alone, in
   either order.
2. A **gate test** MUST assert the pair as one proposition: *given the namespace gate admits two
   co-owning packages, an artifact in which two packages define the same object name is
   REFUSED at install time, with an error naming both packages and the object.* The test fails
   if the relaxation is present and the refusal is not.
3. The uniqueness check is **install-time**, ahead of any DDL — its whole purpose is to move the
   failure earlier than the DB, which is where it lands today by accident.

The refusal assertion follows this repository's rejection-test contract (ADR-0112 envelope): it
asserts the error's **`code` and `status`**, never a bare "it throws" — a bare throw assertion
stays green against a driver that throws a plain `Error` for an unrelated reason, which is
exactly the failure this test exists to catch.

Per §6.2 of #14122, this new refusal is not a compatibility break: it can only reject
configurations that would have failed at the DB anyway, and it rejects them earlier and more
legibly.

### D4 — Artifact schema: `packages: [...]` is additive, and both shapes are read

⚠️ **Amended 2026-09-22 (#14512) — see the addendum at the foot of this record.** "Additive" below
describes the SCHEMA (the key is optional and `manifest` is retained) and the LOAD path (both
shapes are read), and both still hold. What no longer holds is the EMITTED shape: a multi-package
`composeStacks(…, { manifest: 'preserve' })` output carries its collections in `packages[]` only.

`ObjectStackDefinitionSchema` gains an **optional** `packages` key carrying an array of
manifests. `manifest` (singular, `packages/spec/src/stack.zod.ts`) is **retained**, and the load path reads
both:

- `packages` present → iterate it.
- `packages` absent → treat `manifest` as a **single-element list**.

This is stated as the schema decision, not as an implementation note, because it is the term on
which #14122 §6.1's compatibility claim rests: an existing single-`manifest` artifact takes the
second branch and its behaviour is unchanged. A *replacement* of `manifest` by `packages` would
break every artifact already built — the schema shape is the compatibility mechanism.

Forward compatibility rides on the mechanism that already exists: `manifest.engines.protocol`
(`packages/spec/src/kernel/manifest.zod.ts`, ADR-0025). A new-format artifact declares a new
protocol range and an older runtime **refuses it cleanly** rather than mis-parsing it into a
half-registered install. ⛔ No new version-negotiation mechanism is introduced.

**Segmented loading: the key position is reserved now, deliberately unimplemented.** 黑猫's
30-object artifact is already 2.6 MB; modules accreting into one JSON grow both marketplace
transfer and startup parse. This is not a blocker and this record does **not** decide to build
segmentation. But format is the hardest decision to revisit — an artifact schema is on disk at
every customer — so the position is reserved **at schema time** rather than retrofitted at 20 MB
(#14122 待决策 ④). Concretely: each entry in `packages` is an **object**, never a bare inlined
manifest body flattened into the array, so a future `{ ref, integrity }` external-segment form
is an additive key on an existing object rather than a shape change. The reservation is a
structural commitment only; the segmented form itself needs its own decision and is a Non-goal
here.

**The entry door refuses an unusable `manifest.id` before the id-or-name fallback is consulted**
(2026-09-16, [#17534](https://github.com/objectstack-ai/objectstack/issues/17534) — an addition
to this record; D4's two branches above read exactly as accepted). `ManifestSchema.id` now
carries `MANIFEST_ID_PATTERN` (`packages/spec/src/kernel/manifest.zod.ts#MANIFEST_ID_PATTERN`) —
the reverse-domain rule the registry face (`PackageSchema.manifestId`,
`packages/spec/src/marketplace/package.zod.ts`) has always enforced, declared once and referenced
from both sites — and `AssembledPackageBodySchema` inherits it through `.extend()`. The order an
entry meets the two doors in is therefore:

- **DOOR 1 — the schema.** `ArtifactPackageSchema.safeParse(entry)`
  (`packages/core/src/artifact-packages.ts#resolveArtifactPackageOrder`) refuses an `id` of `''`
  here, as `INVALID_ARTIFACT_PACKAGE_ENTRY` / `422`, naming `manifest.id` and echoing the value it
  refused. `''` is no longer a valid manifest id to the schema at all.
- **DOOR 2 — the id.** `artifactPackageId`
  (`packages/core/src/artifact-packages.ts#artifactPackageId`) is still `id || name` — ⛔
  deliberately untouched, because `ObjectQL.registerApp` still keys the installed package that way
  — but for `''` it never runs: DOOR 1 refuses the entry first, so `{ id: '', name: 'x' }` can no
  longer be carried under its sibling `name`. An entry that survives DOOR 1 carries an id matching
  the pattern, non-empty by construction, so DOOR 2's `no usable package id` refusal is
  unreachable from the `packages` branch. It is kept rather than deleted: it is the one
  declaration of that requirement, and `artifactPackageId` is read by seams outside this path.

**The direction is fail-OPEN → fail-CLOSED, on a consent path**, and it is recorded here rather
than left to the pins. Before: an artifact whose `grantedPermissions` record was keyed by `''`
was carried under its `name`, the consent record bound to nothing, it was reported `unbound`, and
the package registered with no consent record — nothing was denied. Now: the entry is refused at
materialize time and no package inside that artifact registers. The affected population is
artifacts that were already half-broken — their consent record never applied and the registry
face refused to publish them — so what changes is that a silent failure becomes an explicit one.
⛔ Read the refusal's provenance precisely: it is the artifact package door refusing a malformed
manifest id, **not** the permission seam acquiring teeth —
`packages/core/src/security/granted-permissions-not-enforced.pin.test.ts` still measures that
nothing on this tree enforces `grantedPermissions`.

The order is pinned behaviourally, each case asserting its own door's message **and** the absence
of the other door's, in `packages/runtime/src/security/artifact-granted-permissions.test.ts` (the
`#13457 / #17534` block) — an alternation over both messages would survive deleting a whole door.

### D5 — Topological ordering is an acceptance criterion, and reuses the one sorter

Packages inside an artifact MUST be registered in **dependency topological order**. A package
using `defineObjectExtension` to extend another package's object must register **after** the
package it extends.

This is specified as a machine criterion, not left to the implementer's judgement, because it is
**the one part of this design that fails silently**: get the order wrong and nothing throws —
the extension simply does not take effect. A silent failure that a reviewer cannot see is a
failure the tests must own.

⛔ **Reuse `resolvePluginOrder`; do not write a second ordering mechanism.**
`packages/core/src/plugin-order.ts#resolvePluginOrder` is the platform's single topological sorter, and
[ADR-0116](./0116-plugin-ordering-declared-contract.md) already established that ordering is a
**declared** contract resolved from `dependencies` / `optionalDependencies` — with the failure
mode ADR-0116 exists for being precisely "correctness rode on which array slot each caller put it
in." Sorting intra-artifact packages with a second, parallel implementation would re-create that
failure inside the artifact after ADR-0116 removed it between packages. `resolvePluginOrder`
already throws on a missing hard dependency and on a cycle; the intra-artifact case inherits both
behaviours rather than re-deciding them.

**The test that pins it** must be a *behavioural* one, not an assertion about a sorted array: an
artifact whose `packages` array is deliberately ordered **extension-before-base** installs, and
the extension is verified **present and in effect** on the extended object. Asserting only that
the sorter returns a permutation would pass on an implementation that computed the order and then
never used it — which is the silent failure restated.

### D6 — One artifact, one version

An artifact carries one version number for all packages inside it. #14122 待决策 ③ records both
halves, and both are recorded here.

**What it buys:** the version matrix disappears. A customer cannot assemble
`core 3.2 + cpq 1.4` — a combination nobody tested and nobody can support — because that
combination is not expressible. And `defineObjectExtension` cannot dangle: the extended package
cannot be upgraded out from under the extending one, because they upgrade as one act.

**What it costs, stated plainly:** you **cannot hot-fix one module.** A one-line fix in the order
module means re-publishing the whole artifact, re-testing the whole artifact, and every customer
taking the whole artifact. For internal modules of one product this trade is correct — they are
tested together anyway and the matrix they would otherwise create is real risk. **For a module
that must ship on its own cadence, this trade is wrong, and the answer is that such a module
becomes its own artifact** — at which point it needs the owner field D8 defers, and D8's deferral
ends.

### D7 — Existing artifacts register bit-identically through the new path

An existing single-`manifest` artifact, loaded through the new N-package path, MUST produce a
registration state **bit-identical** to today's, over at least: the package record, every object
FQN, every `_packageId` stamp, and the namespace-owner sets.

This is the acceptance criterion #14122 §6.4 asked for, and it is recorded here as an
**automated test, not a review judgement** — because "we checked the behaviour is unchanged" is
exactly the claim a reviewer cannot verify by reading a diff, and the entire compatibility story
of D4 rests on it. Reviewer attention is not a mechanism.

The comparison must be over the **registry state** after install, not over the install path's
return value: it is the state the DB, the API and every read path see.

### D8 — No owner/publisher field on the manifest (deferred, not rejected)

⛔ This record adds **no** `owner` or `publisher` field to `ManifestSchema`. D1 makes it
unnecessary: within one artifact, co-ownership is already proven by joint atomic delivery, and a
field would restate what the artifact structure already says — a second source of truth for the
same fact, which can drift from it.

The field becomes **necessary** the day a module ships as its own artifact and must assert
across artifacts *"I have the same publisher as HotCRM."* That is exactly the moment D6's cost
bites, and it is exactly the case ADR-0048's 2026-08-08 addendum already has a home for: **D2
holds the namespace reservation at the `publisherOrgId`, not at the package**
(`docs/adr/0048-cross-package-metadata-collision.md`). When the field lands, it aligns with that
key rather than inventing a parallel identity. Until then it is not built.

This deferral is a decision, recorded so the next author finds a reason instead of an absence.
It is listed again under Non-goals.

---

## 3. Non-goals

- **A manifest `owner` / `publisher` field.** Deferred, D8. Aligns with ADR-0048 addendum D2 when
  it lands.
- **Namespace rename-on-install.** Unchanged non-goal — ADR-0048 §3.5 and Non-goals (,
  ). This record's entire value is that it does **not** require a rename; it must never
  become the wedge that reintroduces one.
- **The artifact as a consumer-visible unit.** D2's ⛔ line. Not a suite, not a browse target, not
  an install target, not partially uninstallable.
  ⚠️ *Pointer (2026-11-14):* "suite" here is the container a consumer browses or installs, which
  stays removed after ADR-0019 D3's 2026-11-12 amendment (`958734cbac`); the amended D3 uses the
  word for one install of an app package with its modules, which may surface several apps, each
  defined by a different package (see the pointers under D2).
- **Implementing segmented artifact loading.** D4 reserves the key position only. The segmented
  form itself needs its own decision.
- **A second ordering mechanism.** D5. `resolvePluginOrder` or nothing.
- **Changing the marketplace transport.** Whatever the artifact contains, the marketplace still
  publishes, lists, downloads and installs **one file**. No distribution-path change is in scope.
- **Object, flow or permission-set grouping keys in `packages/spec`.** §1.4 rejected the `module`
  tag on cost. Grouping inside Studio follows from the package boundary this record creates; it
  is not a new authorable key.
- **Implementation code.** This record is prose only. The cards below are cut after it merges.

---

## 4. Consequences

**Positive**

- A product can be split into modules **with zero object renames** — so table names, REST paths,
  formulas, filters, integrations and every customer-saved view keep working, and the ADR-0005
  org overlay (keyed on object/field names) is untouched.
- Studio's scope is the package, so package boundaries **are** the grouping Studio has never had
  (§1.3a) — without adding a single authorable key or a single token to the ratcheted budget.
- A per-module context budget becomes expressible for the first time; "which module ate the
  headroom" becomes answerable.
- CPQ acquires a unit it can eventually be sold as (D6's escape hatch: it becomes its own
  artifact).
- Customers who do **not** split modules are affected in no way at all: D4's read-both branch,
  pinned by D7's bit-identical test. **No data migration for anyone.**
- The install gate stops asserting a proxy and starts asserting its intent (D1) — and the
  guarantee it was silently carrying becomes explicit and *earlier* (D3).

**Negative / costs**

- **No per-module hot-fix** (D6). Any fix re-publishes the whole artifact.
- **Artifact size grows** with each module folded in; 2.6 MB today for 30 objects. Mitigated only
  by D4's reserved position, which is not itself a mitigation until built.
- **One more thing an author can get wrong**: the split must follow hook ownership (§1.5 — a hook
  on a foreign object is rejected by `defineStack`), and navigation must cross via
  `navigationContributions`. Both fail loudly today, which is the good case, but they are new
  constraints an author must learn when splitting.
- **`installPackage` gains a second reason to refuse** (D3's object-name check). It can only
  reject what the DB would have rejected, but it is one more refusal an install can hit.

**Follow-up implementation surface** (from #14122 §5 — cards cut **after** this record merges;
⛔ none of them are authorised by this record's existence in draft):

| # | Change | Size | Repo |
| --- | --- | --- | --- |
| 1 | Artifact schema: optional `packages: [...]`, both shapes read (D4) | The one substantive change | objectstack |
| 2 | Load path: `ql.registerApp(manifest)` at `packages/objectql/src/plugin.ts` becomes an iteration, **topologically ordered** (D5) | A loop plus the sorter call | objectstack |
| 3 | `composeStacks`: add a **preserve** mode alongside today's deliberate pick semantics; default `'last'` unchanged (`packages/spec/src/stack.zod.ts#composeStacks`) | Small, additive | objectstack |
| 4 | `installPackage` namespace gate accepts co-owners within one artifact (D1) | ~One criterion | objectstack |
| 5 | **Install-time per-object-name uniqueness check — same PR as #4, with the pairing gate test** (D3) | Small, **not omittable** | objectstack |
| 6 | Studio package picker lists project-domain `module` packages (today only `app.objectstack.hotcrm` shows; 22 system plugins are filtered out) | UI, separate card | **objectui** |
| 7 | The D7 bit-identical registration test | Test | objectstack |

Row 6 is **objectui-side** and is cut as a cross-repo card against that repository, linked to the
#14122 epic — it does not ride in the objectstack PRs above.

**What downstream may do before any of this lands** (#14122 §8, recorded because its honesty is
part of the decision): 黑猫 and hotcrm control their own delivery chain and can split **source
structure** by package now, releasing in lockstep. The source layout will not need rework when
the artifact schema lands. ⚠️ Its stated defect stands: **lockstep is a convention, not a gate** —
nothing prevents installing a mismatched pair. That is precisely the half this record exists to
turn into a mechanism, and it does not become one until the cards above ship.

---

## 5. Alternatives considered

1. **A `module` grouping tag on objects and flows.** Rejected on measured cost (§1.4): ~75% of
   the downstream token headroom for a key that groups but enforces nothing — a false module
   boundary, since nothing would stop a "module" from being defined half in one place. It also
   asks the maintainer's ceiling floor-item to move for a grouping key.
2. **Separate namespaces per package.** Rejected: it is rename-on-install, ADR-0048's standing
   non-goal, and under ADR-0129 D1 the object `name` is the table name, so the rename reaches
   every customer's data plane.
3. **`composeStacks` as-is.** Rejected: it flattens by design and drops N−1 manifests
   (`packages/spec/src/stack.zod.ts#composeStacks`), destroying the sub-package identity that is the whole point.
4. **Add the `owner` field now, alongside the gate change.** Rejected for now as scope the pull
   does not justify (D8): within one artifact the field restates what delivery already proves,
   and a second source of truth for ownership can drift from the first. It is deferred with a
   named trigger, not dropped.
5. **Let the artifact be a consumer-visible container ("a suite, but a good one").** Rejected
   outright: it is ADR-0019 D3 by another name, and that record's argument does not weaken
   because the container is better built.
   ⚠️ *Pointer (2026-11-14):* ADR-0019 D3 was amended on 2026-11-12 (`958734cbac`): its fold is
   reversed, and a suite may surface several apps, each defined by a different package. The
   rejection stands on what the amendment keeps: D1 and D2 are unchanged, and a suite "is no
   second consumer unit. It has no listing and no package type of its own."

---

## 6. Open questions for the maintainer's merge decision

These are the points where the maintainer's hand-merge is the ruling, listed so the merge is an
informed act rather than a rubber stamp:

1. **D8's deferral.** #14122 待决策 ⑤ asked explicitly whether the `owner` field should land with
   ADR-0048 addendum D2 instead of being deferred. The director-seat evaluation recorded
   "owner 字段推迟" and this record follows it. Merging accepts the deferral.
2. **The recording convention for the ADR-0019 boundary** (D2): cross-reference from here only
   (as drafted), or additionally a one-line **Related** entry added to 0019. Either way ⛔ 0019's
   own text is not rewritten.
3. **D6's cost acceptance.** "No per-module hot-fix" is a real operational cost that lands on
   whoever supports the product. It is stated, not softened.

---

## 7. Verification notes — where #14122's citations did not survive re-verification

Recorded rather than silently corrected, because the proposal is this record's evidence base and
a reader deserves to know which of its anchors were re-measured:

- **`packages/objectql/src/engine.ts#registerApp` is off by one.** `registerApp(manifest: any)` is declared at
  **`#registerApp`**; line 4745 is the closing `*/` of its doc block. The claim it supports —
  registration is per-manifest and stamps that manifest's id/namespace — holds exactly as
  described.
- **`scripts/check-source-token-ratchet.mjs` does not exist in this repository.** The token
  ratchet #14122 §1.3b cites is a **downstream application repo's** script; `grep` across this
  worktree finds no occurrence of that filename. The measurement it produced
  (`178,417 / 180,000`) is therefore downstream evidence about the applications, not a gate in
  this repo — which does not weaken §1.3b's argument (the *absence* of a module boundary is a
  platform fact, verified here in §1.3a) but does change who owns the number.
- Every other anchor cited by #14122 and re-checked while drafting was found exactly as
  described: `packages/objectql/src/registry.ts#installPackage` with its gate and its throw,
  `#getNamespaceOwners`, `#unregisterObjectsByPackage`,
  `packages/objectql/src/plugin.ts`, `packages/spec/src/stack.zod.ts#composeStacks`, `RESERVED_NAMESPACES` at
  `packages/objectql/src/registry.ts#RESERVED_NAMESPACES` with `#isShareableNamespace`, and ADR-0048's rename-on-install
  non-goal in all three of its recorded places (`docs/adr/0048-cross-package-metadata-collision.md`).

---

## 8. References

- [#14122](https://github.com/objectstack-ai/objectstack/issues/14122) — the proposal and all
  measured evidence (hotlong), including 修订 1 (§5.6 and §6); the epic tracking this work family
- [#14144](https://github.com/objectstack-ai/objectstack/issues/14144) — this drafting card
- [ADR-0003](./0003-package-as-first-class-citizen.md) — package as first-class citizen
- [ADR-0005](./0005-metadata-customization-overlay.md) — org overlay keyed on object/field names
- [ADR-0019](./0019-app-as-consumer-unit.md) — D1–D4, the consumer surface (unamended by this
  record)
- [ADR-0025](./0025-plugin-package-distribution.md) — `engines.protocol`
- [ADR-0048](./0048-cross-package-metadata-collision.md) — §3.2 install gate, §3.5
  rename-on-install non-goal, and the 2026-08-08 addendum (D2, publisher-held reservation)
- [ADR-0116](./0116-plugin-ordering-declared-contract.md) — ordering is a declared contract, one
  sorter
- [ADR-0129](./0129-object-name-is-the-canonical-id.md) — D1–D2, the object `name` is the table
  name
- `packages/objectql/src/registry.ts`, `packages/objectql/src/engine.ts`,
  `packages/objectql/src/plugin.ts`, `packages/core/src/plugin-order.ts`,
  `packages/spec/src/stack.zod.ts`, `packages/spec/src/kernel/manifest.zod.ts`,
  `packages/cli/src/commands/compile.ts`

---

## Addendum (2026-09-02, #14487) — the permission matrix is outside this boundary's payoff; permission sets stay whole in the app package

**Provenance.** Maintainer ruling, 2026-09-02, live PM chat, recorded the same day on
[#14454](https://github.com/objectstack-ai/objectstack/issues/14454#issuecomment-5507189677)
and quoted here in the words that record carries — the PM seat's, not a transcript of the
maintainer's:「第 3 项（权限集）维护者 2026-09-02 拍板：取 B。」The same comment names what this
section must say:「权限集整体留在 app 包，权限矩阵不在包边界收益范围内」. The question ruled
on is item 3 of [#14454](https://github.com/objectstack-ai/objectstack/issues/14454) (carried
verbatim onto
[#14457](https://github.com/objectstack-ai/objectstack/issues/14457) as its decision card),
raised by the HotCRM split plan
[objectstack-ai/hotcrm#1449](https://github.com/objectstack-ai/hotcrm/pull/1449),
§上游缺口 / Upstream gaps item 3, which asked the maintainer to *"decide whether permission sets
can be composed per package (a module contributing its own object grants into a role the app
owns), or record that the permission matrix is explicitly out of scope for the boundary ADR-0130
creates."* **B is the second half of that sentence, and this section is that record.**

This section lands while the record is still **Proposed**: it bounds what the record claims and
settles nothing else — the maintainer's hand-merge remains the acceptance act, exactly as the
Status line says.

### What §1.3(a) measured, and what this boundary does not fix

§1.3(a) counts, among the three measurable consequences of having no boundary, *"a permission
matrix of 30 rows × 9 CRUD columns × 6 permission sets that interleaves `客户/联系人/商机` with
`运费标准/等级政策/工厂成本`"*, and §4 draws the payoff from that section: *"Studio's scope is the
package, so package boundaries **are** the grouping Studio has never had (§1.3a)"*. **The payoff
does not extend to the permission matrix.** Splitting a product into co-owning packages leaves
that matrix exactly as flat as §1.3(a) found it. This is said here, in the record, because
§1.3(a) lists the matrix as a pain and §4 answers §1.3(a) as a whole — a reader is otherwise
entitled to read a promise this record cannot keep.

**Why — measured, not reasoned.** A permission set grants across domains *by nature*: it is
authored per **role**, not per module, so no module owns it. hotcrm#1449 measured the standard
HotCRM product against its six planned modules — `core`, `sales`, `cpq`, `service`, `marketing`,
`activity`, all inside the one `crm` namespace D1 makes co-ownable, with the `type: app` package
declaring no objects at all. Of its **six** permission sets, **four span five or six of the six
modules** (`sales_rep`, `sales_manager` and `system_admin` at six; `service_agent` at five); the
remaining two span four (`marketing_user`) and two (`guest_portal`). **Not one is confined to a
single module.** The split therefore has nothing to distribute — whatever the module boundaries
are, every set still names objects on both sides of them. This is a second instance, independent
of the 黑猫 fork §1.3(a) measured: two products, the same shape.

**Where the sets live, and what Studio shows.** The six sets stay **whole in the `type: app`
package**. That is not a new rule but the standing one:
[ADR-0086](./0086-authz-metadata-config-boundary-and-cross-package-composition.md) D3 gives a
permission set exactly one owning `packageId` (implemented — `spec/security/permission.zod.ts`,
tagged `[ADR-0086 D3]`), so a set is in one package or in another and cannot be in several. In
Studio's **Access** pillar — the matrix of
[ADR-0084](./0084-application-builder-information-architecture.md), reached per package through
ADR-0086 D7's package door — the sets therefore appear **under the app package only**, and their
matrix stays as wide as the product. Modules group Data, Automation and Interface; they do not
group Access.

> **Note (2026-12-06, [#36910](https://github.com/objectstack-ai/objectstack/issues/36910)) — "Studio's Access pillar" is the Access group of Studio's menu now.**
> [ADR-0084](./0084-application-builder-information-architecture.md) was amended in place
> ([Amendment (2026-11-24)](./0084-application-builder-information-architecture.md#amendment-2026-11-24),
> [Amendment (2026-11-26)](./0084-application-builder-information-architecture.md#amendment-2026-11-26)): the pillars are groups of one left menu, and
> [ADR-0146 D1](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md#d1) gives each item its one editor in Studio. A permission set is listed under the
> package's **Access** group, at `/studio/<package>/metadata/permission`, and opens on its own page,
> `/studio/<package>/metadata/permission/<name>`. The paragraph above says where the sets appear and how
> wide their matrix is, and this note changes neither: it changes only where a reader looks for them.

⛔ This section changes no decision: D1–D8, §1 and §3's non-goal on grouping keys stand exactly
as written. In particular **no `module` or grouping key is added to a permission set** — §1.4
rejected that key on measured cost, and nothing here reopens it.

### What was NOT decided

Per-package composition of grants — a module contributing **its own** objects' grants into a role
the app package owns, by analogy with `navigationContributions` — is the other half of
hotcrm#1449's question. It is **filed, not decided**:
[#14488](https://github.com/objectstack-ai/objectstack/issues/14488), for the phase in which a
module ships on its own (the §1.3(c) CPQ case, where a module's objects would otherwise arrive
with no grants at all). It is out of this release and carries **no commitment** — neither that it
will be built, nor that the contribution shape is the one it will take.

Three inputs it inherits, recorded here because they are this record's own and would otherwise be
rediscovered:

- **ADR-0086 D4 stands until amended.** D4 chose Shape B — a package ships its own sets — and
  states flatly: *"A package never writes into a shared/foreign record."* A contribution
  mechanism is exactly such a write, so #14488 is an **amendment to that decision**, not an
  addition beside it.
- **D4's conflict-freedom argument does not survive co-ownership unexamined.** It is
  conflict-free *"because each set only grants `objects.<own-namespace>_*` keys"* — one namespace
  per package. D1 lets N packages co-own one namespace, so inside one artifact that
  discriminator is gone and #14488 must supply its own. (Both hotcrm#1449 and #14488 propose
  **refusing** a doubly-contributed `(set, object)` rather than unioning it — a shape to measure,
  not a decision this section makes.)
- **Which door edits a split product's app-owned sets is unmeasured.** ADR-0086 D7 scopes the
  package Access door to *"this package's own object slice"* and keeps the cross-package
  all-objects matrix at the environment-admin door. After a split the app package owns the sets
  but no objects, so where a *packaged* cross-module set's grants are authored is a UI question
  this record does not answer and #14488 inherits.

---

## Addendum (2026-09-22, #14512) — a multi-package artifact carries its metadata ONCE, in `packages[]`

**Provenance.** Maintainer ruling, 2026-09-03, live PM chat with the director seat (decision batch
#23), recorded on
[#14512](https://github.com/objectstack-ai/objectstack/issues/14512#issuecomment-5528589044).
Verbatim reply: 「同意」. It re-scopes the 2026-09-02 ruling of the same direction
([#14512 comment 5518059994](https://github.com/objectstack-ai/objectstack/issues/14512#issuecomment-5518059994),
also 「同意」) whose cost estimate — "an iteration change, not a shape adaptation" — a reader
enumeration falsified: the reader surface was at least fourteen sites across three packages, and
the one-fold option was measured dead. The ruling's own words for what stands:「B stands,
re-scoped as a program: readers first, emitter last; the release is not held」.

### What D4 said, and what this changes

D4 above declares `packages` **additive**: the load path reads both shapes, and
`composeStacks(…, { manifest: 'preserve' })` emitted the flattened collections **and** a package
list carrying the same definitions a second time. That second half is what changes. A
multi-package artifact now carries each object, view, flow, permission set and every other
package-owned collection **once**, in the body of the package that owns it.

**⛔ D4's read-both rule is untouched.** `packages` present → iterate it; `packages` absent →
`manifest` as a single-element list. An artifact built before this change carries both halves and
loads exactly as it did — which is why this is a producer change and not a format migration, and
why no artifact on disk anywhere is invalidated by it.

**D7 is untouched and is stated as a condition rather than trusted.** A single-package artifact
keeps today's shape byte for byte: the emitter strips nothing unless the artifact carries **two or
more** package entries.

### Why the copy goes, rather than being compressed

- **Size.** The reserved `{ ref, integrity }` external-segment position exists in D4 because
  artifact size is a real constraint at 2.6 MB for a single package. Emitting every definition
  twice moves in the opposite direction, and it did so in the same format that reserved the
  position. Measured on `examples/app-multi-package` (two packages, three definitions):
  8,223 → 5,328 bytes, −35%.
- **One source of truth.** Two copies of one definition, and nothing that keeps them equal once
  they are written. They are measured to differ whenever composition merges or overrides an object,
  and which copy a consumer sees is decided by the reader it goes through rather than by the
  artifact.

  ⚠️ **Stated precisely, because the imprecise version is load-bearing in the wrong direction**
  (PR #19666 review, 2026-09-22): where the two halves differ today, the flattened copy is the
  RECONCILED one and the platform's own reader deterministically prefers it —
  `resolveArtifactCollections` claims by name from the top level first, so a merged object is
  answered once, merged, and its two unmerged halves are dropped. The divergence this record
  objects to is therefore not "the reader picks arbitrarily"; it is that **one definition is
  serialized twice with nothing reconciling the copies**, which is a standing invitation for a
  producer, a hand-edit or a future reader to disagree with that preference. It also bounds what
  the emitter may do: dropping the flattened half is only ever legitimate where it is a COPY, and
  where composition reconciled something it is not.

### The order this landed in, which is the decision's substance

**Readers first, emitter last.** Every reader of a top-level collection gained a `packages[]` path
while the artifact stayed additive (#15004's acceptance probe, #15005 `@objectstack/runtime`,
#15006 `@objectstack/cli`, #15007 `@objectstack/plugin-security`, #15229 `@objectstack/verify`,
#15232 `@objectstack/plugin-dev`, and the `plugins` / `devPlugins` contract ruling #15219). The
emitter is the last step, and the acceptance probe — which boots a two-package collection zoo
through every load boundary in **both** shapes and fails if any subsystem sees an empty collection
— is the mechanical criterion for calling the program done, ⛔ never a card-state reading of the
blocker list.

The failure mode that order exists to contain is a reader nobody enumerated, and it is SILENT:
nothing throws, the collection is simply absent. ⛔ A missed reader is a new reader card, never a
fallback bolted onto the emitter.

### What is NOT decided here

- ⛔ **Not a partly flattened artifact.** The emitter flips whole-artifact. A shape carrying some
  collections flattened and others only in bodies is a new permanent shape and was refused by name
  in the same ruling (option D).
- ⛔ **Not the four envelope keys.** `packages`, `plugins`, `devPlugins` and `devLogins` are not
  package-owned collections (#15219, #17556): they stay at the artifact's top level, where
  `composeStacks` still concatenates them and the host reads them.
- **Three conditions hold the emitter to a copy-removal, and a composition failing any one of them
  keeps the additive shape** — by construction rather than by choice, since stripping there would
  delete metadata rather than a copy of it:

  1. **two or more package entries** (D7 above);
  2. **every input's collections attributed to a body** — an input declaring no `manifest` has no
     package that could own its collections (`manifest` is optional on the stack schema), and an
     input that already carries `packages` contributes those entries untouched, so its own
     collections are attributed to no body either;
  3. **the bodies reproduce the flattened collections, item for item.** Composition is not always a
     concatenation: `objectConflict: 'merge'` / `'override'` RECONCILE two packages' same-named
     objects into one, and `mergeActionsIntoObjects` binds a standalone action onto an object a
     SIBLING package owns. In both cases the flattened half carries a definition no body carries,
     so it is not a copy. Condition 2 cannot see this — it reads the INPUT stacks, while what the
     strip deletes is the COMPOSED result. Measured on a two-package `merge` composition: the
     registration-path reader answers one reconciled object with the flattened half present, and
     two conflicting partial objects with it gone (PR #19666 review, 2026-09-22).

  Every one of those shapes stays readable by D4's read-both rule, and none is refused: a
  composition that was legal before this change stays legal.

---

## Addendum (2026-10-25, #25403) — D8's deferral ends at marketplace publishing; the #14488 line is stale

**Provenance.** Two maintainer rulings on
[#25403](https://github.com/objectstack-ai/objectstack/issues/25403), recorded by
[ADR-0141](./0141-inter-app-dependency-declared-checked-before-install.md): letter B′
([`6369704387`](https://github.com/objectstack-ai/objectstack/issues/25403#issuecomment-6369704387),
「同意」 2026-10-23T16:28:30Z — an app may depend on another installed app; one pre-install check;
the rest deferred by name) and letter A
([`6377678758`](https://github.com/objectstack-ai/objectstack/issues/25403#issuecomment-6377678758),
「同意 #8」 2026-10-24T00:40:55Z — 「声明依赖即命名空间共有，单向，D3 对象名唯一检查跨发布物同行」). ⛔ This
section edits no text above: D1–D8, §1–§8 and both earlier addenda read as written; the two points
below say how two of their sentences now resolve.

### D8's deferral now ends at marketplace publishing

D6 and D8 above say the owner field becomes necessary *"the day a module ships as its own
artifact"*. ADR-0141 D5 answers that day without the field: a package that declares `dependencies`
on an installed package X and uses X's namespace is X's co-owner at the install gate — one-way (X
declares nothing and gains nothing), read from either end at registration, direct declarations
only, plus siblings under one declared parent that holds the namespace, as ADR-0141 D5 defines —
and D3's per-object-name uniqueness check spans those co-owners across artifacts exactly as
it spans co-owners inside one artifact, because the registry reads one co-owner set for both halves
of the pair. Inside one tenant the proof is the declaration plus the administrator's install act;
no manifest field is added.

So D8's deferral now ends at **marketplace publishing**: when a module is published for other
tenants and must assert *"I have the same publisher as HotCRM"* across vendors, the owner /
publisher field lands, aligned to the `publisherOrgId` reservation of ADR-0048's 2026-08-08
addendum (still Proposed; its A.5 precondition is the opening of third-party publishing), as D8
already requires. That field is the later superset of ADR-0141 D5 and needs no undo of it. D6's
cost statement stands for modules inside one artifact; a module that becomes its own artifact
trades that cost for the separate-version cost ADR-0141's Consequences state, bounded by the
declared range and judged once, at install.

### The #14488 line is stale

The 2026-09-02 addendum's *What was NOT decided* section lists
[#14488](https://github.com/objectstack-ai/objectstack/issues/14488) (per-package composition of
grants) as *"filed, not decided"*. It is decided: #14488 was closed `not_planned` on 2026-09-12 by
ruling [`5645322259`](https://github.com/objectstack-ai/objectstack/issues/14488#issuecomment-5645322259)
— an artifact installs whole, the app package's permission sets cover every module's objects,
nothing composes grants into another package's set, and a module carved out as its own artifact
ships its own permission sets under ADR-0086 D4; the card is ⛔ not reopened for that case. The three
inherited inputs listed under that line remain accurate as history; none is open work.

One sentence of that ruling is read beside B′ here, so a reader of both records is not left to
reconcile them: its premise 「目前的要求是发布物是完整安装的，没有设计单独安装其中 一个模块的需求。」 has
two halves. The first — an artifact installs whole — is unchanged: D2 above stands, and a module
shipped on its own under ADR-0141 is another artifact, not a partial install of the first. The
second — that no requirement to install one module alone existed — names the need the maintainer's
B′ ruling of 2026-10-23 (「而每个包可以独立安装」) now states, met by another artifact: the path the
ruling itself named for that case, a module carved out as its own artifact shipping its own
permission sets under ADR-0086 D4, never a partial install. The ruling's disposition is unchanged:
a standalone module's permission sets are the module author's work, not a platform blocker
(ADR-0141 D4, D6). What record-level access across a dependency means is ADR-0141 D4's open
section, decided with the first consumer.
