# ADR-0126: The platform customization model for packaged metadata — three regimes, one activation ledger

**Status**: **Amended** (2026-09-04) by [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D6 — maintainer, verbatim: 「所以 ADR-0126 不能简单的关掉」「hotcrm 是标准的软件包，客户安装之后能根据业务需求实现具体的定制」「同意」. The three regimes stand at **environment scope only**: O's per-organization reading is retired (ADR-0005 amended), C's activation ledger stays as tenant-less deployment state (D3's reserved `organization_id`, written NULL, is withdrawn — ADR-0131 D1 forbids a nullable tenant column), E stands; the unreleased implementation (#12185, #12190, #12296, #12348, #12419, framework half of #12491) ships in 17.3 with that column dropped. The install mode ADR-0131 D6 adds (managed = sealed definitions + these regimes; template = copied once, fully editable, refused on shared-DB multi-tenant) is the frame the regimes now sit in. · **Amended** (2026-10-14, ADR-0131 D2/D3/D13): the permission projection §4 and §8 name is retired by #15204 stage 8 (`66949b7729`, 2026-10-13), which unwired the ADR-0094 projector and retired the `sys_permission_set` row object; see the notes in §4 and §8. · **Superseded in part by [ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md)** (2026-10-31) — D1 (§2 Regime C's "never an overlay read path", for a declared override), D4 wall 1 (§6 item 1's corollary against name-redirection, for the declared case only) and §7.1's "⛔ No same-name clone in a second package" (for a declared override from the paired `<base>.custom` only): customization of a packaged item is a declared override in the paired `<base>.custom` package, served at the base's name once real flow version pinning exists (ADR-0146 D2, D9); the lock, the ledger switch and the walled operator gate stand. §7.4's Setup surface moves to the item in Studio; of §9's first bullet the badge, the customization list and revert are chartered, diff-vs-base and the skip-report stay deferred. Original status line follows. · **Amended** (2026-11-17, [#34655](https://github.com/objectstack-ai/objectstack/issues/34655)): a packaged flow may declare §4's packaged default off (`defaultActive: false`); see the note under §4. · **Amended** (2026-12-11, [ADR-0164](./0164-customer-agents.md), card [#40901](https://github.com/objectstack-ai/objectstack/issues/40901)): `agent` leaves the code-only class. An agent may be authored in a package the customer writes, and a packaged one stays locked, with no overlay and no override; see the notes of that date under §1.1, §2, §3 and §9.
**Original status**: Proposed (2026-08-25) — awaiting the maintainer's hand-merge, which is itself the
acceptance act for a governed surface (Prime Directive #14) **and the ruling that settles the
tentative flow-instance directions in §7** (chartered on
[#12049](https://github.com/objectstack-ai/objectstack/issues/12049); ⛔ none of §7 is settled
until this merges).
**Deciders**: maintainer charter, 2026-08-25, live PM chat, verbatim and untranslated:
「要整体评估除了流程还有哪些需要自定义的也有类似的问题，开始写adr」, following
「很多所有的元数据都有类似的个性化需求，要统一考虑。」
**Amendment rulings** (maintainer, 2026-08-25, live PM chat, after reading the first draft —
verbatim and untranslated, all incorporated throughout this revision):
1. 「hook 也算代码类吧，我觉得也不需要修改。」 — `hook` is reclassified out of the model
   (§2, §3): packaged hooks are package code, no ledger rows, no disable switch.
2. 「行为类 能否搞一个启用停用的功能，我不想要可以停用，然后克隆一个。」 — Regime C is
   simplified to two independent primitives, enable/disable + clone-as-sibling, with **no
   designation linkage** (§2, §4, §7): `replaced_by` and `cloned_from` are dropped from the
   ledger; the clone is an ordinary artifact with no recorded linkage to its base.
3. 「动作 可能是需要开关的，因为有的 action 我不想启用。」 — `action` stays in Regime C
   (§3, §8): its **disable** half has first-party maintainer pull on record and follows the
   flow legs when the post-merge implementation cards are cut; its **clone** half stays
   pre-charted, waiting for real pull.
**Builds on**: [ADR-0005](./0005-metadata-customization-overlay.md) (org overlay + the two-tier
write model), [ADR-0029](./0029-kernel-object-ownership-and-platform-objects-decomposition.md)
D7/D9 (contributor kinds, navigation contributions),
[ADR-0049](./0049-no-unenforced-security-properties.md) (enforce-or-remove), the
[#11513](https://github.com/objectstack-ai/objectstack/issues/11513)
lock-and-clone ruling (2026-08-24, verbatim: 「同意 第一步(创业阶段,Salesforce 式)」), the
[#11665](https://github.com/objectstack-ai/objectstack/issues/11665) flow design
([comment 5404974967](https://github.com/objectstack-ai/objectstack/issues/11665#issuecomment-5404974967))
and its 2026-08-25 maintainer-discussion record
([comment 5406672100](https://github.com/objectstack-ai/objectstack/issues/11665#issuecomment-5406672100))
**Evidence**: the measured per-type survey on #12049
([comment 5406807988](https://github.com/objectstack-ai/objectstack/issues/12049#issuecomment-5406807988)),
pinned to `origin/main` `0b048393faa98151600598bcebf2ad905ee7021f`. Load-bearing facts are
re-cited inline; the survey carries the instruments and positive controls.
**Consumers**: every seat that designs or reviews a post-install customization surface; the
#11665 implementation cards; the permission-set convergence card; `packages/platform-objects`
(the ledger object, when built); `content/docs` (the capability-page promises §1.3 names)

---

> **Amended 2026-09-04 by [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D6** (see the Status line): regimes O, C and E stand at environment scope; the per-organization axis and D3's reserved `organization_id` are withdrawn; the activation ledger is tenant-less deployment state; §7 remains the contract the flow machinery implements. A third draft of ADR-0131 marked this record Superseded; the standard-package scenario (「hotcrm 是标准的软件包，客户安装之后能根据业务需求实现具体的定制」) reversed that the same day.

## TL;DR

The platform ships packaged apps and refuses nearly every post-install change to them, while two
shipped docs pages promise "install with one click, then customize in Studio". Three customization
mechanisms already exist — org **overlay** for exactly five presentation types, **clone-to-
customize** for permission sets, package-grain **extend** for objects and app navigation — and
each was invented per type, with its own ledger. This ADR writes the model down once:

1. **Three regimes, assigned by what the artifact does** (§3): presentational → overlay;
   behavioral → locked base + **enable/disable** + **clone-as-sibling**, ⛔ never silent
   override; structural → extend. Code-only types sit outside customization entirely.
2. **One generic data-plane activation ledger** for the disable+clone family (§4):
   `sys_metadata_activation` — operational row state per packaged artifact, nothing more.
   `sys_metadata` remains the **sole definition ledger**; the activation ledger stores no
   definitions and records no clone linkage, ever.
3. **Install-level scope now, operator-gated writes in multi-org postures, org column reserved**
   (§5).
4. **The walls stand** (§6): the #6190 phantom-overlay wall (no `allowOrgOverride` flip on a
   behavioral type, under any pressure), the sole-definition-ledger rule, and the
   upgrade-vs-choice separation.
5. **Flows are the first consumer** (§7, the worked example); permission sets converge in a later
   card; the five overlay types are untouched (§8).

New per-type customization questions stop arriving at the decision inbox: a new mechanism is
admitted by naming its regime under §3's rule, or it is not admitted.

---

## 1. Context

### 1.1 What exists today — measured, not recalled

The survey ([#12049 comment 5406807988](https://github.com/objectstack-ai/objectstack/issues/12049#issuecomment-5406807988))
enumerated all **27 declared metadata types** (`DEFAULT_METADATA_TYPE_REGISTRY`,
`packages/spec/src/kernel/metadata-plugin.zod.ts#DEFAULT_METADATA_TYPE_REGISTRY` — the total universe per #8586, plus the
dynamic-kind channel for plugin-registered kinds such as `connector`). The write door partitions
them into three tiers by flags × item provenance (`packages/metadata-protocol/src/protocol.ts`):

| Tier | Types | A packaged item can be… |
|:--|:--|:--|
| **A — org-overlayable** | view, dashboard, report, translation, email_template | overlaid env-wide and per-org (ADR-0005; pinned by identity in `protocol.org-scoped-write-refused.test.ts`) |
| **B — runtime-create only** | object, hook, seed, mapping, page, app, action, dataset, flow, datasource, external_catalog, doc, book, permission, position, tool, skill | **not customized at all** — writes against the packaged item answer 403 `NOT_OVERRIDABLE`; only brand-new sibling items can be authored |
| **C — code-only** | field, job, api, capability, agent | nothing — no runtime write channel exists |

> **Note (2026-11-20, #35731) — `capability` is no longer code-only.** The table above, measured
> when this record was written, puts `capability` in tier C, with no runtime write channel; §2,
> §3 and §9 repeat it. Since PR #35261 (`6ffa816e`, part of #35157) `capability` is
> runtime-creatable and overlay-closed: its `DEFAULT_METADATA_TYPE_REGISTRY` entry
> (`packages/spec/src/kernel/metadata-plugin.zod.ts`) reads `allowRuntimeCreate: true`,
> `allowEnvironmentOverlay: false` and `supportsOverlay: false`, the tier-B posture. A brand-new
> capability can be saved in the environment, and a packaged declaration cannot be re-declared or
> re-scoped there. The save door judges the body by `CapabilityDeclarationSchema` (422, the type's
> entry in `packages/spec/src/kernel/metadata-type-schemas.ts`), and refuses a platform capability
> name and a name another holder already declares before anything is stored
> (`packages/metadata-protocol/src/protocol-save-door-refusals.ts`). An unmanaged copy (ADR-0131
> D6) copies an app's capabilities and renames them with the copy when it takes a new namespace
> (`packages/metadata-protocol/src/package-namespace-rename.ts`). Ruled by the maintainer on
> #35157: option A, record 6999763503 (「同意」), and the bound of record 7000639892
> (「接受现有边界」). Of the five types the table lists in tier C, four stay there: field, job,
> api, agent. The registry on `main` holds more types with no runtime write channel, admitted
> after the survey this table records; this note does not re-measure the table, which is left as
> written.

> **Note (2026-12-11, [ADR-0164](./0164-customer-agents.md), card #40901) — `agent` is no longer
> code-only.** The table above puts `agent` in tier C, and §2, §3 and §9 repeat it. ADR-0164 D1
> opens the type to authoring: an administrator may build an agent in a package the customer writes.
> It rests on the maintainer's ruling of 2026-12-11 on objectstack-ai/cloud#5023, verbatim as
> card #40901 records it, 「都同意」, and on that card's scope item, verbatim,
> 「agent 不再只走代码，仍不可覆盖（`allowOrgOverride`/环境覆盖保持关）」. The posture the type takes is tier B's: a
> brand-new agent can be authored, and a packaged one, the platform's `ask` and `build` included, is
> not customized at all (ADR-0164 D2). `allowEnvironmentOverlay`, the flag that item calls
> `allowOrgOverride`, stays `false`, and so does `supportsOverlay`. ADR-0164 declares and implements
> nothing: the type's `DEFAULT_METADATA_TYPE_REGISTRY` entry
> (`packages/spec/src/kernel/metadata-plugin.zod.ts`) still reads `allowRuntimeCreate: false` until
> card #40903 lands, which also gives the type the history path it has not had. Of the five types
> the table lists in tier C, three stay there after this note and the one of 2026-11-20: field, job,
> api. This note does not re-measure the table, which is left as written.

Three real mechanisms operate across those tiers, each invented separately:

- **Org overlay** (ADR-0005): tier A only. Per-org rows for any other type are **phantom writes**
  — the #6190 measured defect (`packages/metadata-core/src/meta-write-org-scope.ts`).
- **Clone-to-customize** (#11513, permission sets only): server-side lock on the packaged base
  (`packaged-permission-set-lock.ts`), a clone action demanding a new name, and — the piece this
  ADR generalizes — the ruling that **switching a packaged artifact off is row state, not a
  definition write** (`packages/plugins/plugin-security/src/permission-set-projection.ts`, #4669; *Path note, 2026-10: #15204 stage 8 retired the `sys_permission_set` row whose `active` column carried that row state, and stage 7a (#23368) deleted the module; the path is kept as the record of what this section measured*).
- **Extend** (`objectExtensions`, `packages/spec/src/data/object.zod.ts`; navigation
  contributions, ADR-0029 D7): a package adds fields/validations/indexes to another package's
  object, or nav items to another package's app, merged at boot. Package-grain, additive,
  upgrade-safe.

And one **paper** mechanism: `packages/spec/src/kernel/metadata-customization.zod.ts` (*Path note,
2026-09: the module was retired and deleted whole on 2026-08-29, `9e0ba21a1` — the disposition §6.4
records; the path is kept as the record of what this section measured*) declares a
three-layer (system/platform/user) overlay protocol with field-level change tracking — exported,
published in the reference docs, and consumed by **zero** runtime packages
([#12057](https://github.com/objectstack-ai/objectstack/issues/12057)). §6.4 records its
disposition so it cannot be mistaken for this model — and ⚠️ **corrects that consumer count there**
(#13136, 2026-08-29: one unreachable build-against consumer in `packages/metadata`, zero
served-surface consumers; the disposition is unchanged).

### 1.2 Why per-type invention had to stop

#11665 (packaged flows) was about to mint the third regime instance with its own ledger shape.
The maintainer ruled the question platform-wide instead (the charter quotes above): most metadata
types have the same personalization need, so the model is decided **once**, and per-type cards
consume it instead of re-litigating it.

### 1.3 The shipped promise

Two published pages promise post-install customization generically —
`content/docs/capabilities/integrations.mdx` (*"install complete apps … objects, views, flows,
dashboards, and seed data included, **then customize in Studio**"*) and
`content/docs/build-without-code.mdx` (*"ready to customize in Studio"*). Measured against the
tier table, the promise is keepable today for views and dashboards, and for **no tier-B type**.
This is stronger pull than any wish-list: it is a shipped claim the platform cannot keep, and the
flows half of it is the #11665 breach specifically.

---

## 2. Decision rule (D1): regime follows what the artifact DOES

The regime of a metadata type is decided by one question — **what happens when two versions of
the artifact are live at once, or when a customization is wrong?**

- **Presentational** (render-time; a wrong overlay renders wrong, side-effect-free)
  → **Overlay** (Regime O). Per-org divergence is safe by construction; ADR-0005's admission
  pair (overlay schema + written render-only rationale) is the gate.
- **Behavioral** (runs with side effects — fires triggers, writes records, grants access, sends
  mail; two live versions double-fire, a silent replacement mis-fires invisibly)
  → **Disable + clone** (Regime C — amendment ruling 2, the landed #11513 shape generalized).
  Three independent parts, no ceremony connecting them: the packaged base is **locked** —
  in-place edit refused loudly at the write door, the refusal naming the sanctioned path; each
  packaged behavioral artifact carries an **enable/disable switch** — a ledger row flip (§4),
  operator-gated per §5; customization is **authoring an ordinary sibling artifact** (clone or
  from scratch; new machine name mandatory, whole-definition copy — §7.1). There is no
  designated-replacement linkage. ⛔ Never silent override, never an overlay read path.
- **Structural** (schema/wiring the physical world depends on — tables, columns, connections;
  per-org divergence diverges DDL)
  → **Extend** (Regime E). Additive contributions from another package (`objectExtensions`,
  navigation contributions), at package grain. The base is never edited; the extension is itself
  a packaged artifact with package provenance.
- **Code-only** types (field, job, api, capability, agent — each closed by its own recorded
  ruling) sit **outside** the model: customization = ship a new package version. This ADR does
  not reopen any of them. **`hook` joins them by amendment ruling 1** (「hook 也算代码类吧，
  我觉得也不需要修改。」): a hook body is imperative package code maintaining the package's own
  data invariants — the managed-package trigger analogy (Salesforce locks managed Apex triggers;
  customization = the vendor ships a new version). Packaged hooks get **no ledger rows and no
  disable switch** — the same posture as `job`. The registry flags are untouched: authoring a
  brand-new sibling hook stays open, exactly as today.

  > **Note (2026-11-20, #35731).** `capability` has left this list: since PR #35261 (`6ffa816e`)
  > it is runtime-creatable and overlay-closed, on the maintainer's ruling 6999763503 on #35157
  > (option A, with the bound of record 7000639892). Customizing a packaged capability is still
  > not possible; a new one can be authored in the environment. See the note under §1.1. The
  > bullet is left as written.

  > **Note (2026-12-11, [ADR-0164](./0164-customer-agents.md), card #40901).** `agent` has left this
  > list too: ADR-0164 D1 opens it to authoring in a package the customer writes, on the
  > maintainer's ruling of 2026-12-11 on objectstack-ai/cloud#5023 (「都同意」, as card #40901 records
  > it). Customizing a packaged agent is still not possible, by overlay or by override (ADR-0164
  > D2); a new one can be authored. See the note of this date under §1.1. The bullet is left as
  > written.

A **new metadata type** (or newly admitted dynamic kind) must declare its regime at admission,
in its registry-entry comment, using this rule. A customization mechanism that fits none of the
three regimes is not a gap in this ADR — it is a signal the mechanism is wrong (Prime Directive
#5). Items of dynamic kinds default to Regime C posture (locked base, clone by re-authoring)
until their kind declares otherwise, because "behavioral" is the safe assumption for an artifact
the platform cannot classify.

## 3. Per-type assignment (D1, continued)

From the survey's per-type table; classes are the survey's measurements, not aspirations.

| Regime | Types | Notes |
|:--|:--|:--|
| **O — overlay** | view, dashboard, report, translation, email_template | Unchanged, exactly these five. Promotion into this set is an ADR-0005 admission-pair revision, never a registry edit (the #6483 rollbacks are the precedent). |
| **C — disable + clone** | **flow** (first consumer, §7) · **permission** (landed machinery, converges later — §8) · **action** (disable half: maintainer pull on record 2026-08-25, amendment ruling 3 — follows the flow legs, §8; clone half pre-charted) · pre-charted as pull appears: tool, skill, position | Behavioral tier-B types (minus `hook`, reclassified out by amendment ruling 1; ruling 3 settles the boundary the pair leaves: internal package plumbing → code-only, customer-facing business behavior → disable + clone). Each type's implementation is its own card consuming this model; the ledger (§4) is shared. |
| **E — extend** | object (fields/validations/indexes via `objectExtensions`) · app (navigation via ADR-0029 D7 contributions) | Already live. No ledger involvement: the customization IS a package, and package identity supplies provenance and upgrade isolation. |
| **outside** | field, job, api, capability, agent (code-only) · **hook** (amendment ruling 1 — package code maintaining the package's own invariants; no ledger row, no disable switch; sibling authoring open as today) · seed, external_catalog (one-shot / derived — nothing durable to customize) · datasource (origin-gated: code-defined read-only, runtime-created free) | Recorded so their absence from the regimes reads as decided, not overlooked. |
| **unassigned, deliberately** | page, dataset, doc, book, mapping | Presentational/content tier-B types with no measured customization pull beyond re-authoring a sibling. Today's posture (locked base + free sibling authoring) stands. First real pull picks a regime **by the D1 rule** — likely O via the ADR-0005 admission pair (page/dataset/book) — and does so in an ADR-0005 revision, not ad hoc. |

> **Note (2026-11-20, #35731).** The **outside** row above lists `capability` as code-only.
> Since PR #35261 (`6ffa816e`) it is runtime-creatable and overlay-closed (ruling 6999763503 on
> #35157, option A, with the bound of record 7000639892): a packaged declaration stays locked, and
> a new capability can be authored in the environment. The ruling assigned it no regime, and
> this note assigns none. See the note under §1.1. The row is left as written.

> **Note (2026-12-11, [ADR-0164](./0164-customer-agents.md), card #40901).** The **outside** row
> above lists `agent` as code-only. ADR-0164 D1 makes it runtime-creatable, and D2 keeps it closed
> to overlay and to override: a packaged agent stays locked, and a new one can be authored in a
> package the customer writes. ADR-0164 assigns it no regime, and this note assigns none. See the
> note of this date under §1.1. The row is left as written.

Two clarifications the survey forces:

- **Managed extension fields** (`plugin-auth/src/managed-extension-fields.ts`) are **not** a
  regime: a build-time ownership declaration between ObjectStack and the embedded auth library on
  four sys objects. Its collision rule (an extension name must never collide with the base
  surface, gated at build) IS adopted as Regime E prior art.
- Regime E is **install-grain, not per-org**. A tenant wanting per-org structural divergence is
  asking for a different physical schema per org — refused by the same shared-DB invariant
  ADR-0005 records. That refusal is part of the model.

---

## 4. Decision (D2): one generic activation ledger — `sys_metadata_activation`

The disable+clone family shares **one data-plane platform object**. Proposed name:
**`sys_metadata_activation`** — it joins the existing data-plane siblings of the definition store
(`sys_metadata_history`, `sys_automation_run`, `sys_flow_dispatch`) and says what it is: the
activation record for packaged metadata artifacts. It is declared in
`packages/platform-objects` like its siblings, so it needs **zero `packages/spec` surface**
(#11665 §6 item 1).

| Column | Type | Meaning |
|:--|:--|:--|
| `metadata_type` | string | The artifact's registry type (`'flow'`, `'action'`, `'position'`, `'permission'`, `'sharing_rule'`, `'webhook'`; the runtime field description is the live list) |
| `name` | string | The packaged artifact's machine name |
| `package_id` | string | The package that ships the base artifact |
| `organization_id` | string, **nullable — reserved** | NULL today (install-level row, §5); the per-org dimension is an additive column later, never a redesign |
| `active` | boolean | Is the packaged artifact armed for this scope |

That is the whole schema — amendment ruling 2 (「行为类 能否搞一个启用停用的功能，我不想要
可以停用，然后克隆一个。」) removed the designation columns an earlier draft carried
(`replaced_by`, `cloned_from`): there is **no recorded linkage** between a clone and its base,
matching the landed #11513 posture ("an ordinary org-owned set with no upgrade linkage").
Uniqueness: one row per `(metadata_type, name, organization_id NULL-collapsed)`; absence of a row
means the packaged default — **active**. The ledger is written by the enable/disable actions and
read at each runtime's own consult point; an empty ledger changes nothing anywhere.

> **Amendment note (2026-11-17, [#34655](https://github.com/objectstack-ai/objectstack/issues/34655)) — a packaged flow may ship switched off.**
> The packaged default above may be declared by the item, for `flow`: `defaultActive: false` on a flow a package ships
> (`packages/spec/src/automation/flow.zod.ts#FlowSchema`) makes its packaged default **off**. Absence of a row still means
> the packaged default, so on an installation where no administrator has switched the flow it is not armed and does not run.
> A row is still the installation's choice and wins over the declared default in either state: a flow an administrator
> switched on stays on across a restart, an upgrade and a reinstall, and one switched off stays off. An "on" row counts
> only when it names the package that holds the flow now: a legacy row naming no package, or one naming a package that
> no longer holds the name, does not switch a flow shipped off on (an "off" row of either kind still switches it off).
> With no row the flow follows the declaration of the package's own body for the version installed now, so an upgrade
> that changes it moves only installations nobody switched. The default is the package's: a declared `.custom` override
> (ADR-0146 D2) armed in the base's place does not change it in either direction, whatever it declares, and is switched
> by the same row (`packages/services/service-automation/src/engine-flow-slots.ts#packagedFlowDefault`).
> The default is read at the consult point and never written as a row at install, so a row keeps meaning a recorded choice
> (`packages/services/service-automation/src/flow-activation-projection.ts#FlowActivationProjection`). "An empty ledger
> changes nothing anywhere" holds for every item that declares no default, and the ledger's shape does not move (§9's line
> on `packages/spec` is about the ledger itself; this key is on the flow). Only a flow a package ships has the switch, so
> the engine refuses the key on a flow authored in the environment, whose switch is its `status`
> (`packages/services/service-automation/src/engine-flow-slots.ts#refuseUnpackagedDefaultActive`); a clone drops it
> (`packages/runtime/src/flow-clone.ts#FLOW_CLONE_DROPPED_KEYS`), and an unmanaged install copies `false` as
> `status: 'obsolete'` (`packages/metadata-protocol/src/package-unmanaged-install.ts#copyUnmanagedFlowSwitch`).

**What the ledger is NOT:**

- ⛔ **Not a definition store.** `sys_metadata` remains the **sole definition ledger** — the
  maintainer probed exactly this in the 2026-08-25 discussion, and the recorded grounds are the
  #6190 phantom-overlay wall and the upgrade-vs-choice separation (§6). The activation ledger
  holds a boolean per artifact and nothing else; never fields, nodes, grants, or any fragment of
  an artifact body.
- ⛔ **Not a metadata type.** It is an ordinary platform object with ordinary rows: an ordinary
  `organization_id` column and an ordinary read path — the construction #6190's measurement
  leaves open, where an org-scoped `sys_metadata` row has neither (F3). The #11513 deactivation
  carve-out (row state is not a customization of the definition, #4669) is the precedent
  validating this plane split.
- **Not a central interceptor.** Consult points stay **per-runtime**: the automation engine
  consults it in `execute()` beside the existing `FLOW_DISABLED` guard (#11665 §2.3 — the one
  seam every entry path crosses); the permission projection keeps its own row-state door until
  convergence (§8). Each consumer documents its consult point; the ledger imposes no global
  dispatch layer.

> **Note (2026-10-14) — the permission projection's row-state door is gone.** #15204 stage 8
> (`66949b7729`, 2026-10-13) unwired the ADR-0094 projection and retired the `sys_permission_set`
> row object, by execution of [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D2/D3/D13, so
> the row-state door the bullet above names no longer exists; per ADR-0131 §4, a permission set's
> `active` state moves into the environment-authored definition's lifecycle.

## 5. Decision (D3): scope and write authority

- **Install-level rows now.** Every row is written with `organization_id NULL`. For the default
  `single` posture — one logical tenant (`packages/spec/src/security/tenancy-posture.ts`) —
  install-level and org-level are the same scope, so this is complete for the majority shape at a
  fraction of the surface (#11665 Fork A, ①–④ analysis).
- **Operator-gated in multi-org postures.** In `group`/`isolated` postures the ledger write
  requires the platform-operator capability: **a tenant org admin must never flip an
  install-wide switch**. This is #10243 made durable in the correct direction — that incident
  measured a tenant flipping a shipped flow off environment-wide through an unscoped in-process
  map; a durable install-wide row writable by tenants would be the same leak with persistence.
- **The org column is reserved, and per-org semantics are pre-charted narrowly:** when a real
  multi-org customer asks, per-org disable is added for **record-change-triggered flows only**
  (the one trigger type whose context carries an organization — F4: record-change 5 matches,
  schedule/time-relative/api 0). A per-org disable attempted on any other trigger type **refuses
  loudly at the moment of the attempt, naming the trigger type** — never a silent fallback to
  install scope. A3 (plumbing an org into the other trigger types) is **not opened**; it is a
  product question ("which org does a nightly sweep belong to"), not a plumbing one.

## 6. Decision (D4): the walls, restated so no implementation card re-derives them

1. **The #6190 phantom-overlay wall.** Any design that needs `allowOrgOverride` flipped on a
   behavioral type has drifted back into #6190 — that is a stop-and-report, not a pin to update.
   The identity pin (`protocol.org-scoped-write-refused.test.ts`, exactly five overlay types)
   turning red on such a flip is the pin working. This wall's corollary stands too:
   name-redirection — resolving a packaged artifact's name to some other artifact at dispatch —
   is an overlay **read** path under another name, rejected on the record (2026-08-25
   discussion); with no designation linkage in the model (§4) there is also nothing to redirect
   to.
2. **Sole definition ledger.** Definitions live in `sys_metadata` (or the shipped artifact),
   nowhere else. A customization that wants to store a definition fragment anywhere but a new
   artifact row is out of contract.
3. **Upgrade-vs-choice separation.** Package upgrades rewrite the packaged BASE (definitions);
   they never write the ledger — the ledger records the customer's **choices**, and no upgrade
   un-makes a choice. The converse holds too: disabling never blocks or edits the base's upgrade
   stream. The two never meet: the base's version history and the ledger share no columns.

   > **Note (2026-10-23, ruling of record `6259332195` on #24443, items 1–2, 4–5) — wall 3 is true
   > in practice for the access class.** Two stages of #24446 make this wall hold for sharing rules,
   > permission sets, positions and capabilities. They add no spec key and no rename spelling.
   >
   > - **The boot report** (U1, #25311, `54df640b38`). At `kernel:bootstrapped`, plugin-security
   >   compares the customer's access state with the registry the boot holds. That state is the
   >   activation-ledger rows, the environment-authored permission sets and positions (clones
   >   included) and the `sys_sharing_rule` rows. The report lists orphans, suspected re-enablements,
   >   sharing-rule collisions, broken references and field denies a customer set lacks. It writes and
   >   refuses nothing.
   > - **The marketplace refusal** (U2, #25355, `448374d3f8`). On a re-install over an installed
   >   package, before its first write, `POST /api/v1/marketplace/install-local` runs the same
   >   comparison through the `security.accessUpgradeCheck` service. It runs over the registry and
   >   over a projection with the incoming manifest. Only the delta refuses: 409
   >   `ACCESS_UPGRADE_CONFIRMATION_REQUIRED`, naming each finding, and nothing is written. A finding
   >   that predates the upgrade does not block it; the boot report keeps raising it. A check that
   >   cannot read its sources answers 503 and writes nothing.
   > - **The confirm token.** The refusal carries a `findingSet` token. The same call with
   >   `confirmAccessUpgrade` set to that token installs. The install's own entry in the marketplace
   >   install ledger, not the activation ledger, records the confirmation (`findingSet`,
   >   `confirmedBy`, `confirmedAt`). The token confirms exactly the findings it names: if they
   >   change, the call is refused again with the fresh set, and a bare `true` confirms nothing. The
   >   CLI sends it as `os package install … --confirm-access-upgrade`.
   > - **Who is told.** Under `single`, the administrator. The boot report notifies the Default
   >   Organization's `admin_full_access` holders and any `OS_PLATFORM_OWNER_EMAIL` address, once per
   >   finding set. The refusal answers the administrator who installs (`manage_metadata`). Under a
   >   wall (`group`, `isolated`), the operator. The boot report is one `error` line in the operator's
   >   log and writes into no organization (seat ruling `6353787407`, option A). Only the operator
   >   reaches the refusal: ADR-0131 D12 answers a tenant administrator 403 first, with no finding.
   >   A tenant administrator is never the fallback.
   > - **Two accepted limits**, both following from §9 (a clone records no base and no link) and from
   >   the bare `(metadata_type, name)` ledger key. A re-enablement is only *suspected*: nothing
   >   records which name replaced which, so a package with several unswitched names yields several
   >   candidates. The field-deny check reads "grants the same object", not "copied from that set",
   >   so it can name an unrelated customer set and is a review item.
   > - **Two doors are still open**, each with its card. `POST /api/v1/packages` with `overwrite`
   >   replaces an installed package without this check (#25382). A cloud-fetched marketplace
   >   install of a package shipping a catalog name an environment-authored item holds writes its
   >   install entry, and the next cold boot refuses; it is to be refused before the first write, not
   >   confirmed (#25366).
   > - **The other classes follow after v18** (ruling item 4). Until then this wall holds in
   >   practice for the access class only. Item 3 retired `kernel/package-upgrade.zod.ts` whole
   >   (#25608): its upgrade plan, diff, snapshot and rollback model had no implementation, so no
   >   upgrade protocol stands beside this wall.
4. **The paper protocol is not the model.** The three-layer
   `metadata-customization.zod.ts` surface (#12057 — exported, documented, zero consumers) is
   **superseded by this ADR as a matter of record**: nothing may build against it, and its
   retirement (ADR-0049 remove side) or re-scoping to what ADR-0005 actually implements is
   chartered as an implementation card. Until that card lands, the reference page it generates
   must not be cited as the customization architecture.

   ⚠️ **Correction (#13136, 2026-08-29):** the parenthetical above records "zero consumers". That
   predicate was **instrument blindness at measurement time, not later drift**. The #12057
   instrument grepped the module's **schema** names, and that set genuinely does read zero outside
   `packages/spec`, positive controls included — but it was blind to the module's exported **type**
   names, and one of those has a real build-against consumer: `packages/metadata`'s
   `packages/metadata/src/metadata-manager.ts` imports `type MetadataOverlay` from `@objectstack/spec/kernel` and
   backs a working three-layer overlay limb (in-memory map at 315-316; `getOverlay` /
   `saveOverlay` / `removeOverlay` / `getEffective` at 2166-2249). The corrected predicate is
   **one unreachable build-against consumer, zero served-surface consumers**: no route serves the
   paper endpoints, and the limb's only callers are that package's own unit tests. It is verified
   present at this ADR's own evidence ref `0b048393f`, so the zero-consumer reading was already
   wrong when it was recorded and §6.4 inherited it. ⛔ **The decision above is unaffected** — the
   maintainer's 2026-08-29 ruling adopts retirement on this widened evidence; the supersession and
   the enforce-or-remove charter stand, and "nothing may build against it" is now known to name one
   existing consumer that has to stop. Measurement:
   [#12057 comment 5451357017](https://github.com/objectstack-ai/objectstack/issues/12057#issuecomment-5451357017).

---

## 7. The worked example: packaged flows (first consumer)

Everything in this section is the 2026-08-25 maintainer discussion's tentative direction, **as
amended by the same-day rulings quoted in the header** (which supersede the earlier discussion
record where they conflict: the C3 provenance pointer, the Q3 base-moved notice, and the Q4
two-step takeover ceremony are all withdrawn; A1, C1 and the loud-refusal walls stand).
**Provenance: live chat; the final ruling is the maintainer's merge of this ADR — ⛔ none of the
following is settled until then.** Implementation stays on #11665's cards; this section is the
contract they consume.

### 7.1 Clone (Fork C: C1, without C3)

- **New machine name, mandatory** (the #11513 shape exactly). ⛔ No same-name clone in a second
  package: storage legitimately holds both — the uniqueness index keys on
  `(type, name, organization_id, COALESCE(package_id, ''), COALESCE(bundle_member, ''))`
  (ADR-0005, amended 2026-08-09 by #6825 and 2026-10-12 by #22877 ruling A; ADR-0048 governs the
  cross-package coexistence) — and the engine's name-keyed flow map makes the winner
  insertion-order: measured as a silent, non-deterministic replacement (#11665 §2.2; #11997
  tracks the shadow diagnostics independently of this model).
- **Whole-definition copy — ⛔ never param-list assembly.** The clone copies the parsed
  definition and mutates only `name`/`label`/`status`. #11703 measured the alternative: a clone
  assembled from an enumerated facet list silently dropped three of six facets; a flow has far
  more facets than a permission set. (#11753 carries the objectui half: carried-over definition
  blobs are not editable form fields.)
- **No linkage to the base** (amendment ruling 2): the clone is an ordinary org/install-owned
  flow with no recorded relationship to what it was copied from — exactly #11513's "ordinary
  org-owned set with no upgrade linkage". Upgrades keep flowing to the base untouched; nothing
  records, tracks, or reports the copy's ancestry (§9).

### 7.2 Enable / disable (Fork A: A1)

- **A single deliberate act**: flipping a packaged flow off (or back on) writes the ledger row's
  `active` bit — no clone required first, no designation to record, operator-gated per §5. Clone
  and disable are **independent primitives**: cloned-without-disabled and disabled-without-clone
  are both ordinary states the surface shows plainly (§7.4), not halves of an unfinished
  ceremony.
- Enforcement seam: `execute()`-time refusal beside the existing `FLOW_DISABLED` guard, reusing
  the `FLOW_DISABLED` code (no new ADR-0112 ledger entry; the distinction rides the message —
  #11665 §6.3). The install-level row may **also** unbind the trigger, preserving today's
  documented `toggleFlow` semantics; a future per-org row cannot unbind (the trigger's event
  hook is registered once env-wide) and is an entry-time refusal only — a stated cost, accepted.
- The durable ledger row **replaces** the process-local `flowEnabled` map as the sanctioned
  off-switch for packaged flows, retiring the #10243 leak's mechanism rather than refining it.

### 7.3 The subflow cascade (Q2: option (c), attached to disable)

**Disabling flow B is refused while any packaged flow references B as a subflow, and the refusal
names the callers** — otherwise a vendor flow breaks mid-run at its subflow node with an
inexplicable failure (`subflow 'B' failed: Flow 'B' is disabled`, composed from `execute()`'s
own refusal). Rationale on the record: silently letting the caller fail late (the Q2(a) shape)
ships exactly the class of invisible breakage this regime exists to close, and name-redirection
(the Q2(b) shape) is rejected under wall §6.1. The refusal is honest, actionable (disable the
callers first, or don't), and preserves "packaged code calls what it names".

### 7.4 The surface (Fork D: leaning D2)

- **Leaning D2 — a Setup page for packaged automation** (final call rides this ADR's merge):
  packaged flows with their activation state and the enable/disable and clone actions,
  contributed the way "nav_permission_sets" is (`packages/plugins/plugin-security/src/security-plugin.ts`; 2026-11-02 note: that entry is retired under N-28, #28578, and §7.4's surface moved per ADR-0146 D4). The maintainer
  corrected the record here: automation UI is **Studio-only today** (`packages/platform-objects/src/apps/studio.app.ts`),
  so this page is new work, and the Setup permission-set page is the precedent shape. Studio
  keeps the editing; Setup gets the operational state. Minimum honest content per packaged flow:
  **on/off for this scope** — that is all the ledger knows (§4), and the page claims nothing
  more.
- ⛔ **No drift or ancestry surface**: no diff-vs-base, no `drift_status` columns, no "Needs
  Attention" view, and — with `cloned_from` withdrawn (amendment ruling 2) — no base-moved
  notice either; the earlier draft's *"clone based on v3, base now v5"* line has no data source
  and is removed (§9). That is the ServiceNow-style layer the 2026-08-24 permission-set ruling
  recorded as deliberately unchartered, and it stays deferred (D3 in #11665's fork D table).
  Saying "no drift information exists" plainly beats a `customized` flag that the #11513
  precedent measured going silently wrong.

---

## 8. Decision (D5): convergence plan

1. **Flows first** — #11665's implementation cards consume §7 once this ADR merges (that card is
   `Blocked-by:` #12049 by its own record).
2. **The action-disable leg follows the flow legs** (amendment ruling 3 — 「动作 可能是需要开关
   的，因为有的 action 我不想启用。」, the first-party pull on record): same
   `sys_metadata_activation` ledger, same §5 write authority, a consult point at action dispatch,
   a surface row. ⛔ The action-**clone** half is not chartered — it stays on §3's pre-chart
   discipline until real pull appears. The consult point is the `/actions` door —
   `POST /actions/:object/:action` and the MCP `run_action` bridge, both through
   `packages/runtime/src/action-execution.ts#disabledActionRefusal` — and per ADR-0066 D4 as
   amended on 2026-10-29 (ruling of record 6499781492 on #27506) it covers `type: 'api'` too: a
   same-origin api action is dispatched through that same door, so the one consult at action
   dispatch is its consult (§4: each consumer documents its consult point), while an api action
   whose `target` is off-origin stays browser-only and the activation write door refuses to flip
   it. The switch stops the action's dispatch, not a direct call to its `target` endpoint: the
   door's half lands under #27506, and the console's click meets the consult only from step 3
   (#27611), which sends it to the door instead of fetching `target`.
3. **Permission sets converge in a later card — and the amendment made it simpler.** The landed
   #11513 machinery (lock, clone action, row-state `active`, drift detection of the enforced
   copy) **stays valid meanwhile** — it is the regime's first instance, not a violation of it,
   and with ruling 2 the regime's semantics are now **identical** to what already shipped
   (active row state + free clone, no linkage). The convergence card decides one thing only: how
   `sys_permission_set.active` and the generic ledger relate (projection vs migration). Nothing
   about it is urgent.

   > **Note (2026-10-14).** The convergence question has no row left to relate:
   > `sys_permission_set` is retired by #15204 stage 8 (`66949b7729`, 2026-10-13; ADR-0131
   > D3/D13), and ADR-0131 §4 moves `active` into the environment-authored definition's lifecycle.

4. **The five overlay types are untouched.** No overlay-type work is chartered, implied, or
   permitted by this ADR.
5. **Docs**: the §1.3 promise pages are corrected to promise what each regime actually delivers
   (own card, docs lane) once the flow surface exists — not before, which would trade an
   over-promise for a differently-shaped one.
6. **The paper protocol** (#12057) gets its enforce-or-remove card per §6.4.

## 9. Explicitly not chartered (recorded so silence cannot be read as consent)

- The ServiceNow-style overlay layer (badge / customization list / diff-vs-base / revert /
  upgrade skip-report) — recorded as the mature direction **if** customer pull for in-place
  customization appears; deferred again here.
- **Clone provenance and any base-moved notice** (amendment ruling 2): a clone's ancestry is
  deliberately not tracked — no `cloned_from` column, no *"clone based on v3, base now v5"*
  line — consistent with the deferred ServiceNow-style layer above and with the landed
  permission-set posture, where clone-vs-base drift is deliberately absent
  (`permission-set-drift.ts` covers only the enforced copy of the base against its own
  artifact).
- A3 (org-scoping the schedule / time-relative / api trigger contexts).
- Automatic re-pointing of references on clone (no reference index exists — #11665 §3.2; the
  clone's references stay pointed at what the original pointed at, and the surface tells the
  admin so).
- Reopening any code-only type (field, job, api, capability, agent).
  > **Note (2026-11-20, #35731).** For `capability` this item was reopened: the maintainer's
  > ruling 6999763503 on #35157 (option A, 「同意」) made it runtime-creatable, overlay stays
  > closed, and PR #35261 (`6ffa816e`) implements it. The other four code-only types stay as this
  > item says. See the note under §1.1. The item is left as written.
  >
  > **Note (2026-12-11, [ADR-0164](./0164-customer-agents.md), card #40901).** For `agent` this item
  > was reopened: the maintainer's ruling of 2026-12-11 on objectstack-ai/cloud#5023 (「都同意」, as
  > card #40901 records it) and ADR-0164 D1 make the type runtime-creatable, and overlay and
  > override stay closed (ADR-0164 D2). Card #40903 implements it. Of the five types this item
  > lists, three stay as it says: field, job, api. See the note of this date under §1.1. The item is
  > left as written.
- Any edit to `packages/spec` for the ledger itself (it is a platform object; §4).

## 10. Consequences

- A per-type customization request stops being a design question: classify by §2, apply the
  regime, consume §4's ledger if Regime C. The decision inbox sees new customization questions
  only when a type resists the D1 rule — which is the signal worth a human ruling anyway.
- The published "customize in Studio" promise becomes narrow-true (tier A), then broader-true as
  Regime C surfaces land, instead of broadly false.
- Two silent-failure classes are structurally closed for Regime C types, both measured in
  #11665: the double-fire is closed by **disable** (the packaged original can actually be
  switched off, durably), and the silent replacement is closed by **name uniqueness plus the
  no-redirection wall** (a clone can never shadow or capture its base's name).
- AI authors get one rule per regime instead of per-type folklore: a locked base that refuses
  loudly with the sanctioned path in the refusal message is the shape that keeps AI-written
  metadata from guessing (the axis-③ analysis in #11665's fork recommendations, adopted).

## Refs

#12049 (charter + survey) · #11665 (flow design + discussion record) · #11513 / #11702 / #11703 /
#11753 (permission-set precedent) · #6190 (phantom overlay) · #10243 (env-wide toggle leak) ·
#11997 (same-name shadow diagnostics) · #12057 (paper protocol) · ADR-0005 · ADR-0029 · ADR-0048 ·
ADR-0049 · ADR-0087 · ADR-0088 · ADR-0105 · ADR-0112
