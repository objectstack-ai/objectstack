# ADR-0131: Organization ownership is total — no NULL `organization_id`; declared metadata stays in code; a row exists only when an organization authored it

**Status**: Accepted (2026-09-04) — accepted by the merge that landed it on `main` ([#14976](https://github.com/objectstack-ai/objectstack/pull/14976), commit `0ed271574`), which is itself the acceptance act for a governed surface (Prime Directive #14). Execution is paused under #15193 and the maintainer's standing instruction; that pause is carried there, not by this status line. · **Amended** (2026-09-17, [#18413](https://github.com/objectstack-ai/objectstack/issues/18413) — maintainer ruling option **B** on [#18336](https://github.com/objectstack-ai/objectstack/issues/18336), 2026-09-16: **D5's assignment of `reportLegacyPlatformAdminGrant` and `resetLegacyPlatformAdminGrantReport` to D13 is withdrawn**. Those two symbols retire on the **17.x** line under [#11663](https://github.com/objectstack-ai/objectstack/issues/11663)'s design, **walled posture only**; the `single` posture keeps its zero-config first-user promotion and its grant row. **D5's Default-Organization ownership of that row is unchanged** and still lands on the v18 line under C3 — nothing about NULL ownership moves here. D14 gains one named exception. See **"Amendment (2026-09-17, #18413): the legacy-anchor retirement leaves D13 for the walled posture"** at the end.) · **Amended** (2026-10-16 — maintainer ruling on the v18 upgrade of long-lived development databases: **`os dev` runs D10's ceremony itself on a local SQLite development database**, after copying it, and boots again; `os serve` / `os start` and every other database keep the manual ceremony and the boot refusal, and **what the ceremony decides on the operator's behalf is printed as a warning before its first write**. The ceremony plans and applies **each object in the database the deployment keeps it in** (the `telemetry` sibling included), and **adopts the shipped permission sets an install seeded as `admin` rows** as the platform seeds they are. See **"Amendment (2026-10-16): the development exception, the telemetry sibling, and the legacy shipped-set seeds"** at the end.) · **Amended** (2026-10-22, #24897 — maintainer ruling letter **A** on [#25134](https://github.com/objectstack-ai/objectstack/issues/25134), record `6328195425`, 「25134 … 同意」: **D1's text states where the tenant column is NOT NULL and which nullable columns remain**, adopting the card's wording; the decision that NULL is not a state is unchanged. Dated notes beside D1, D2, D5, D7, D8, D9 and D14 record the 18.x line as shipped: the release scope of 18.0.0, the lean-embedding exception and its boundaries under ruling A on [#25133](https://github.com/objectstack-ai/objectstack/issues/25133), and the step 7 parts each describes.) · **Superseded in part by [ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md)** (2026-10-31) — D6's sentence that what the customer changes "lives **beside** the managed item, as environment-level state": it lives in the paired `<base>.custom` package, exported and deployed as a package (ADR-0146 D2, D3); "no door edits a managed definition", environment scope and the retired per-organization axis stand. · **Amended** (2026-11-07, [#30794](https://github.com/objectstack-ai/objectstack/issues/30794)): D6's **Unmanaged** copy may take a namespace of its own (`targetNamespace`, renamed by the duplicate's engine; [ADR-0048](./0048-cross-package-metadata-collision.md) §3.5 as amended), extending Q3 on #15213; Q6 does not apply to a renamed copy (maintainer ruling **B**, record `6709037798`) and stands as written for a copy that kept the source namespace. See the dated note after D6's **Unmanaged** bullet. · **Amended by [ADR-0171](./0171-syncable-packages-pull-push.md)** (2027-01-02, card #48432) — a package that declares `syncable: true` comes from files and is environment metadata, stored in the database and edited in Studio, never loaded as code; D2 stands for every other package, and D6 stands; see the dated note in D2.
**Deciders**: ObjectStack maintainer, 2026-09-03/04, live chat on
[#13564](https://github.com/objectstack-ai/objectstack/issues/13564), verbatim and untranslated,
in the order the model was built: the premise 「我理解只有代码定义的元数据是跨租户的，对象、字段、视图等
元数据，不落库；其他诸如角色、岗位、权限集 代码声明的会 seed 进库 … 但是应该是每个组织一套？」; the
principle 「或者说我们数据库中，不应该有允许 org_id 为空的状况。」; the rejection of per-tenant seeding
「既然你不让改，又要求每个租户 seed 一遍，好像很蠢，有没有更好的方案。」; the templates ruling
「在组织没有提出编辑诉求前，强制为每个组织 seed 也是很蠢。我宁可先不让他编辑。」; the withdrawal of
group-level template rows 「不考虑集团级模板行，作废相关需求」「不考虑 分层主数据」; the posture that
breaks every remaining tie: 「我们现在创业阶段，应该定一套最稳定可靠的方案，而不是盲目追求功能。」; and the
provenance rule for editing: 「可以先约定代码推送过来的元数据就只能在代码中修改。studio 界面上配置的元数据，
保存在库中，可以在界面上修改，包括 ../cloud build agent 构建的元数据，因为也是保存在库中，可以在界面上修改。」;
the sealing ruling that fixes D6: 「你这么说还不如先完全封死。flow 也先不让改。然后软件包应该有两种安装方式，
有一种是模版形式直接进库，那就是所有都可以修改。但是单库多租户禁止安装这种模版软件包；有一种是受管软件包，什么都以
软件包中的为准，就是不让改。」; and the catalog ruling that fixes D3: 「角色、岗位、权限集，Setup 里组织自建的是组织级。
这个说的是单库单租户吧，单库多租户我可以禁止他们创建。但是你要支持我绑定到人员。」; and, on the proposals this record
carried as open questions and on the post-17.2 audit (§7), 「接受你的建议」(2026-09-04) — recorded per item below;
finally the reversal of the sealing draft once the standard-package scenario was put on the table:
「所以 ADR-0126 不能简单的关掉」「hotcrm 是标准的软件包，客户安装之后能根据业务需求实现具体的定制」「同意」
(2026-09-04) — D6 as it now stands.
**Builds on**: [ADR-0005](./0005-metadata-customization-overlay.md) (the metadata overlay — its
environment layer is re-keyed by D6), [ADR-0049](./0049-no-unenforced-security-properties.md)
(enforce or remove — the posture of D13), [ADR-0066](./0066-unified-authorization-model.md) D2
(`tenancy.enabled:false` — given the single meaning "no tenant column" by D1),
[ADR-0078](./0078-no-silently-inert-metadata.md) (declared-but-unread metadata is a defect — the
reason the seeders existed, answered differently by D2/D4),
[ADR-0093](./0093-tenancy-mode-and-membership-lifecycle.md) D5 (degraded tenancy fails fast) and its
Default Organization bootstrap (made load-bearing by D3), [ADR-0094](./0094-sys-permission-set-pure-projection.md)
D1 (the metadata layer is the only authoritative store for a permission-set definition — D2
generalizes this to the whole declared catalog and stops materializing the projection),
[ADR-0095](./0095-authz-kernel-tenant-layer-and-posture-ladder.md) D1 (Layer 0),
[ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md) D2/D6/D10 (the `group` union
scope; the org-axis red lines; D10 withdrawn — D12), [ADR-0120](./0120-unique-scope-vocabulary-and-null-safe-tenant-uniqueness.md)
D3/D4/D7 (`COALESCE(organization_id, '__global__')`, the migration ceremony, the 17.x → protocol 18
staging), [ADR-0123](./0123-no-active-organization-session-semantics.md) D2–D4 (no silent NULL
stamping — generalized by D9), [ADR-0126](./0126-packaged-metadata-customization-model.md) D1–D3
(the three customization regimes for packaged metadata — overlay, disable + clone, extend — and the
activation ledger; D6 maps them onto this record's provenances and amends D3's reserved column),
[ADR-0129](./0129-object-name-is-the-canonical-id.md) D1 (the `name` is the canonical id — extended by
D4 to catalog items).
**Evidence**: the two censuses on #13564 (2026-08-31, 2026-09-02) and the 2026-09-03 cloud-side
supplement; [#10103](https://github.com/objectstack-ai/objectstack/issues/10103);
[#13491](https://github.com/objectstack-ai/objectstack/issues/13491);
[#2734](https://github.com/objectstack-ai/objectstack/issues/2734);
[#12699](https://github.com/objectstack-ai/objectstack/issues/12699);
[#14484](https://github.com/objectstack-ai/objectstack/issues/14484);
[#14547](https://github.com/objectstack-ai/objectstack/issues/14547);
[#13636](https://github.com/objectstack-ai/objectstack/issues/13636) and its draft PR #14923 (the
write-side diagnosis of the same root, and the mechanism this record supersedes — §1.6); cloud#1232 /
cloud#1239 / cloud#1663 / cloud#1664. Framework anchors re-verified against `origin/main` `2514d49f3`;
cloud anchors against `cloud` `main` `3856fbf7`.
**Consumers**: `@objectstack/spec` (`injected-system-columns.ts`, the org-scoping entitlement),
`@objectstack/objectql` (`engine.ts` `buildDriverOptions`, `tenancy/system-write-organization.ts`,
`tenancy/platform-object-tenancy.ts`), every driver with a tenant scope (`driver-sql`
`applyTenantScope` and the `driver-memory` / `driver-mongodb` / `driver-turso` / `driver-sqlite-wasm`
guards), `plugin-security` (`tenant-layer.ts`, `per-organization-catalog.ts`, the five bootstrap
seeders, `bootstrap-platform-admin.ts`, `permission-set-projection.ts`), `plugin-auth`
(`ensure-default-organization.ts`), `@objectstack/core` (`security/resolve-authz-context.ts`),
`plugin-email` (`bootstrap-declared-email-templates.ts`, `email-template-provenance.ts`,
`template-loader.ts`), `plugin-sharing`, `metadata-core` / `metadata-protocol`, `service-settings`,
`plugin-audit`, `service-storage`, `plugin-approvals`, `service-automation`, `objectui` (Setup /
Studio / pickers — D7), and in their own repository `cloud`'s control plane and `objectos-ee`.

> **Note (2026-10-14) — C3 retired the `plugin-security` consumers it names.** The five bootstrap
> seeders went with #15204 stages 6a and 6b (ADR-0131 D2), and `permission-set-projection.ts` with
> stage 7a (#23368), after stage 8 (`66949b7729`) unwired it. `tenant-layer.ts`,
> `per-organization-catalog.ts` and `bootstrap-platform-admin.ts` remain. The list above is the
> consumer set as this record was written.

---

## TL;DR

Today a NULL `organization_id` means two things at once — **"this row belongs to the platform"**
and **"whoever wrote this row forgot to say whose it is"** — and the SQL driver's tenant predicate
`(organization_id = :tenant OR organization_id IS NULL)` (#2734) hands the second kind to every
tenant. cloud#1239 measured that on a credentials table.

The obvious repair — give the platform's rows an owner — was drafted and rejected: it needed a
"platform organization", a concept that is an organization for the database and not for anyone
else. The maintainer's model is simpler and this record adopts it whole:

1. **Metadata is the registry, and the registry has two provenances.** A **managed** package —
   objects, fields, views, and equally positions, permission sets, capabilities, sharing rules,
   templates, flows — is code: edited **in code only**, changed by publishing a new version, **never
   materialized as rows**, and its **definitions are sealed** at runtime. What a customer changes is
   environment-level state beside them — an overlay of a presentational item, an on/off switch on a
   behavioural item, a clone, an extension (D6) — so a standard package stays customizable **and**
   upgradeable. Metadata
   authored at runtime — in Studio, by the cloud build agent, or by installing a **template** package
   (a one-time copy into the database) — is **saved in the database and edited in the UI**; it is the
   environment's, not any organization's, and its ledger carries **no organization column**. Template
   packages are **refused on shared-DB multi-tenant deployments**. Both provenances are cross-tenant
   by nature: every organization runs the same schema.
2. **A row with an organization column exists only when an organization authored it** — an assignment
   (this user holds this position, this user holds this permission set), a business unit, a sharing
   rule, a record share. Every such row carries its organization, NOT NULL, and references registry
   items **by name**, the way ADR-0129 already treats objects. **Catalog definitions — positions,
   permission sets, capabilities — are never organization rows**: they live only in the environment
   registry. In a single-tenant deployment the organization *is* the environment, so its admins author
   them there; in a shared-DB multi-tenant deployment tenants **assign but do not define**.
3. **A table with no organization column is deployment-level or code-level**, governed by permission,
   not by a wall. There is no third shape.

Consequences: NULL has nothing left to mean (D1); the driver's NULL arm and Layer 0's strict
equality stop disagreeing because there is one predicate (D8); a forgotten stamp is a refused write
(D9); the seeders, the per-organization catalog machinery and the #13491 ledger retire (D13);
managed definitions are sealed while ADR-0126's three customization regimes stand at environment
scope; ADR-0005's per-organization overlay axis is retired, so `sys_metadata` needs no split (D6).
Startup posture throughout: the stable answer, not the feature-complete one.

---

## 1. Context

### 1.1 One column, two meanings

`applyTenantScope` (`packages/drivers/driver-sql/src/sql-driver.ts`) emits two arms with a NULL
disjunct — the equality arm and, under `group`, the `whereIn` union arm — and states why:

> a NULL tenant column marks a GLOBAL/platform row (bootstrap-seeded positions and permission sets,
> business units, pre-org first-boot seeds) … with strict equality every tenant admin saw ZERO RBAC
> rows on a fresh deployment, because every platform row is org-less (#2734).

True of the rows it names; equally true of every row a writer forgot to stamp. cloud#1239 measured an
organization admin of tenant A reading tenant B's `sys_environment_credential` rows through exactly
this arm, on a control plane whose requested `isolated` posture had degraded to `single`.

### 1.2 What the censuses established

1. Whether the arm fires is a property of the **caller**: the dominant platform read shape is a bare
   `{ isSystem: true }` context, which scopes nothing at all; the arm's live consumers are internal
   `{ isSystem: true, tenantId }` passes.
2. On a walled deployment running `plugin-security`, tenants already do not see NULL rows — Layer 0's
   strict equality ANDs over the arm and wins (#10103's symptom, the other face of the same coin).
3. The measured leak's precondition — many organizations with Layer 0 inert — is **reachable today**,
   not a refused boot: a deployment that never *requests* a walled posture and merely *holds* more
   than one `sys_organization` row under `single` boots and serves. Since #17010 (PR #17460)
   `TenancyService` takes a `count(sys_organization)` census and **reports** that state at `error` at
   boot — naming the posture the deployment declared, the count it holds and the two remedies — and
   does not refuse it; [ADR-0093](./0093-tenancy-mode-and-membership-lifecycle.md) D5 refuses the
   different case of a *requested*-but-absent wall (cloud#1020, cloud#1664). The discount this item
   gives the leak therefore rests on a reported state, not a refused one.
4. Beyond `sys_position`'s authorization read and the catalog's residue detection, the #12699
   deployment-level platform-global declaration depends on the arm: it disarms Layer 0 only, so a
   tenant's read of a declared-global object sees the deployment's NULL rows *through the driver*
   (cloud's control plane declares 32 such objects). Neither census could see this from the framework.
5. 59 platform objects carry the column; 38 could not be placed as "by design" or "accidental",
   because NULL cannot say which it is.

### 1.3 Why the seeders exist, and what they actually do

The maintainer's first question was whether declared roles, positions and permission sets need to be
in the database at all. Read from the seeders' own docblocks:

- **Declared items are seeded so the admin surface can see them** (Setup reads the table;
  [ADR-0078](./0078-no-silently-inert-metadata.md) names the alternative "false compliance"), so
  runtime resolution can join on rows (`resolveExecutionContext → sys_position →
  sys_position_permission_set`), and so uninstall and provenance have an axis (`managed_by`,
  `package_id`).
- **Seeded rows are read-only mirrors of code.** The machine name is immutable after creation;
  package-managed rows refuse `update` and `delete` through the admin door ("change it by editing its
  package and re-publishing"); platform-managed built-ins are "visible but not repurposable"; every
  boot re-seeds package rows from the declaration. The maintainer's 2026-08-24 ruling — lock the base,
  clone to customize — closed the last edit path. Customization is a **new org-owned row**, never an
  edit of the mirror.
  **Superseded in part by [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md) (2026-12-17):**
  the lock on whole-item saves stands, and so does the clone. A clone is no longer the only way to
  customize: an administrator also adjusts an installed app's permission set or position in place, as a
  difference stored in the app's paired `.custom` package and composed at read. The packaged item itself
  is still never edited.
- **For permission sets the mirror is not even the authority**: [ADR-0094](./0094-sys-permission-set-pure-projection.md)
  D1 makes the metadata layer the only authoritative store; the evaluator resolves registry-first;
  the row is a derived read-model.
- **Under a walled posture the mirror is copied once per organization** (#10103 Option C), and under
  `single` once with no owner — the NULL population this record is about.

So the seed's purpose was never "so admins can modify them". Its three real purposes — visibility,
id-resolution, provenance — are each answerable without rows (D2, D4, D7).

### 1.4 Templates are the one place editing is a requirement — and still not a reason to seed

`sys_email_template` is record-authoritative today: declared and built-in templates are materialized
into rows on every boot (`seedTemplates`, `bootstrapDeclaredEmailTemplates`), an admin edit stamps
`customized: true` and the seeder skips that row thereafter, and `sendTemplate` resolves by
`(name, locale)` with **no organization in the key**. Two opposite doctrines therefore coexist for
"declared in code, editable at runtime": permission sets are metadata-authoritative with a projected
row; templates are row-authoritative with a seeded row. The maintainer's ruling settles both under
one rule: the requirement is real, the seed is not the way to meet it, and until an organization asks,
the door stays closed (D6).

### 1.5 The rejected middle: a platform organization

The first draft of this record gave deployment-level rows an owner — a reserved `sys_organization`
row with no members. It is recorded here as the alternative considered (§5) because it is the
natural repair and the wrong one: it keeps every mixed table mixed, adds a concept every organization
enumerator must special-case, and exists only to give NULL a new name. Under the maintainer's model
the mixed tables un-mix instead (D6, D7), and no owner is needed.

### 1.6 The same root, diagnosed from the write side: #13636 and PR #14923

While #13491's tenant-audit control was being implemented, its seat found a **third** tenancy state
the two-state ruling could not express: objects holding both org-stamped and legitimately org-less
rows, where org-less is a property of the **row** (specimens: `sys_metadata`'s env-wide writes under
the #6190 ruling; `sys_audit_log`'s records about objects that have no organization column). #13636's
own root sentence is this record's: 「today the same `NULL` means both "deliberate" and "bug"」. Its
option B — **declare** a legitimately org-less write per call, loud and countable — is implemented in
draft PR #14923 (`orgless-write-declaration.ts`, ~1400 lines), paused by the maintainer.

This record resolves the third state the other way round. A row that is legitimately org-less is a row
on an object that should have **no organization column**: `sys_metadata` becomes the tenant-less
environment ledger (D6/D7); `sys_audit_log` is a deployment ledger whose organization attribution is a
plain data field, not the tenancy anchor (D7). Once the column is gone there is nothing to declare, and
a declared-NULL mechanism would keep alive exactly the state D1 removes. #14923 therefore does not
merge; #13636 closes as superseded when this record merges (§8, C11).

### 1.7 What ADR-0126 found, and what this record keeps of it

ADR-0126 (2026-08-25) surveyed every metadata type for post-install customization pull and found
three mechanisms already in the tree, each invented per type with its own ledger: an **organization
overlay** for exactly five presentational types (ADR-0005 tier A), **clone-to-customize** for permission
sets (the 2026-08-24 lock-the-base ruling), and **package-grain extend** for objects and app navigation
(`objectExtensions`, ADR-0029 D7). It recorded that two shipped documentation pages promised "install
with one click, then customize in Studio" while the platform refused nearly every post-install change;
that a tenant had once switched a shipped flow off environment-wide through an unscoped in-process map
(#10243); and that behavioral types must never gain an org overlay (the #6190 wall). Its answer was a
per-type regime table plus a generic activation ledger. This record keeps both, at **environment scope
only**: the regimes stand (D6), the ledger stays as deployment-level state without its reserved
organization column (D7), and the documentation promise becomes "install managed and customize at the
environment level, or install as a template" (C11). A third draft of this record sealed managed content
completely; the standard-package scenario reversed it (§5).

---

## 2. Decision

### D1 — NULL is not a state

Every object whose tenant column is `organization_id` carries it NOT NULL at the engine from the start
(D9), and at the DDL on every table the driver creates and on every table the D10 ceremony has cleared.
A database the published 18.0.0 created is certified at birth with its tenant columns nullable;
`os migrate organization-ownership`, which it does not require, tightens them. The ceremony leaves
nullable only: an activity shard rotated before the driver created shards NOT NULL (it expires with its
retention), a table whose object is retired and left in place by ruling, `sys_email_template` until its
D13 retirement, a table still holding a reported NULL row, and every table on a datasource whose
transport cannot rebuild a table (the Turso remote face). A column named `organization_id` on an object
with tenancy disabled (`sys_sso_provider`) is not a tenant column. An object whose rows belong to no
organization declares `systemFields.tenant: false` (or `tenancy.enabled: false`,
[ADR-0066](./0066-unified-authorization-model.md) D2) and has **no column**.

> **Amended (2026-10-22, ruling of record `6328195425` on #25134, letter A, 「25134 … 同意」) — D1 says where the column
> is NOT NULL, and which nullable columns remain.** The paragraph above is the wording the ruling
> adopted: the paragraph under 「A 让 D1 变成的样子」 in #25134's card. It replaces this text, as
> accepted on 2026-09-04: "Every object that carries `organization_id` carries it **NOT NULL** — at the
> DDL once D10 has cleared the table, and at the engine from the start (D9). … There is no nullable
> tenant column anywhere." The decision is unchanged: NULL is not a state, and nothing reads a NULL
> tenant value as an owner. The text now matches the stores the 18.x line actually holds, as #24919
> measured them (6323585273, on `main` `d5d8146012`, the same under `single`, `group` and `isolated`):
> an 18.0.0-born store booted on that head held 65 nullable tenant columns out of 66; the same store
> after the ceremony held 4; a v17 store after the ceremony held 4; a fresh install on that head held 1
> (`sys_sso_provider`, which is not a tenant column). Every store held 0 NULL organization rows. The
> ruling binds three more things:
>
> 1. **The ceremony stays voluntary.** `ORGANIZATION_OWNERSHIP_SHAPE_GENERATION` stays 1, no store is
>    refused at boot for a nullable tenant column, and no boot tightens one (D10 stands).
> 2. **`os migrate plan` lists the tenant columns still nullable**, in an advisory section that names
>    `os migrate organization-ownership` as the remedy. The section is not drift, proposes no op and
>    changes no exit code. No boot line is added. The same advisory goes into the 18.0 upgrade notes.
>    #25179 (`6251f59051`) shipped it: each listed column is marked `tightens` or `leaves`, with the
>    reason, and `--json` carries it as `nullableTenantColumns`. The ceremony now reports a shard the
>    driver created NOT NULL as `already-not-null`.
> 3. **Order.** The advisory's "the ceremony leaves nullable only …" holds only once a production boot
>    that composes no organization object is refused (#25155, `ab488d9b7d`; see the D9 note).

> **Note (2026-10-22, record `6323222024` on #24583) — the driver creates the tenant column NOT NULL.**
> From step 7 part 7b-0 on (#24940, `5e9b100743`), a table the SQL or Turso driver creates carries its
> tenant column NOT NULL at CREATE TABLE: a fresh install, a newly rotated activity shard, a fresh
> Turso remote store. No metadata changes (execution record `6285122667` on #24583, item 1). An upgraded
> remote store, or a shard that existed before 7b-0, keeps what the ceremony left, as the ceremony
> reports it. The in-memory driver enforces no NOT NULL.

> **Note (2026-10-22, ruling of record `6303358360` on #24948, letter B) — deleting an organization
> never sets a tenant column to NULL.** The delete is refused with `409 DELETE_RESTRICTED` and a count
> per table while any tenant-column row outside the delete's own cascade set still names the
> organization (#25016, `688052e147`). The refusal runs at the auth door, before the vendor handler
> writes anything, and again in the engine on a by-id `sys_organization` delete, before the walk
> cascades or clears anything. A predicate delete of `sys_organization` is refused outright. The
> organization's own auth structure (`sys_member`, `sys_invitation`, `sys_team`, `sys_team_member` and
> its `organization_admin` grants) goes with it. The append-only ledgers and the engine-owned rows keep
> their reference to the deleted organization: they are neither cleared nor deleted, nor counted. Only
> pointers that are not tenant columns (`active_organization_id`, `parent_organization_id`) keep
> `set_null`.

### D2 — Declared metadata is code and is never materialized as rows

Everything a stack, package or the platform itself **declares** lives in the metadata registry and
only there: objects, fields, views, dashboards, reports, translations — and equally positions,
permission sets, the built-in identity roles (`platform_admin`, `org_owner`, `org_admin`,
`org_member`) and audience anchors (`everyone`, `guest`), capabilities, declared sharing rules,
declared and built-in email and notification templates, declared settings defaults.

Declared items are cross-tenant by nature (every organization runs the same code), upgrade with the
code, and are immutable at runtime (the 2026-08-24 lock). **No seeder writes them into any table**, in
any posture, for any organization. Resolution reads the registry (D4). Setup and pickers read the
registry (D7).

**The registry has a second provenance: environment metadata authored at runtime.** What a metadata
author creates in Studio, through the metadata door (ADR-0070), or through the cloud build agent —
objects, fields, views, flows, and equally positions, permission sets or templates created there — is
**saved in the database** (`sys_metadata`, the environment definition ledger) and **edited in the UI**.
It is hydrated into the same registry the code layer feeds (`loadMetaFromDb`), so everything below
that says "registry" means both provenances. The rule that separates them is provenance, verbatim:
「代码推送过来的元数据就只能在代码中修改；studio 界面上配置的元数据，保存在库中，可以在界面上修改」.
Environment metadata belongs to the deployment, not to an organization: its ledger carries **no
organization column** (D6/D7). It has **two authoring doors** with different gates. **Studio** — every
type — requires the metadata-authoring capability (`manage_metadata` / `studio.access`), which
`organization_admin` deliberately does not hold. **Setup** — the security catalog only (positions,
permission sets, capabilities) — keeps the security-administration authority an organization admin holds
today (the object grants on the catalog), and is **open under `single`** (the organization is the
environment) and **refused under a wall** (a plant is not the environment). This is what keeps a
single-tenant admin's Setup experience unchanged: the same page, the same editor, the write landing in the
environment ledger exactly as ADR-0094 D3 already redirects it today.
*Read against the code on 2026-10-10* (#22621, record `6094985249`): that authority is read-only, and
Setup authoring under `single` requires `manage_metadata` — D14's execution-plan note, item 4.

> **Note (2027-01-02, [ADR-0171](./0171-syncable-packages-pull-push.md), card #48432) — a syncable package comes from
> files and is environment metadata.** A package that declares `syncable: true` is written as files,
> stored in the database and edited in Studio. It is never loaded as code, so no item has two sources:
> it is this decision's second provenance. The files are a second copy that the commands keep in step:
> `os push` writes them into the database through the metadata door, and `os pull` brings a change made
> in Studio back into them. The rule quoted above stands for every other package. D6 stands too:
> nothing installs a syncable package, and it is no third install mode.

A package reaches a deployment in one of **two install modes** (D6): **managed** — registered as code,
sealed, upgradeable; or **unmanaged** — copied once into the environment ledger as environment
metadata, fully editable, no upgrade channel, refused on shared-DB multi-tenant postures.

This retires: `bootstrapBuiltinRoles`, `bootstrapDeclaredPositions`, `bootstrapDeclaredPermissions`,
`bootstrapDeclaredSharingRules`, `bootstrapSystemCapabilities`, `bootstrapPlatformAdmin`'s
`defaultPermissionSets` materialization, `bootstrapDeclaredEmailTemplates`, `seedTemplates`, the
`sys_permission_set` projector and reconciler of [ADR-0094](./0094-sys-permission-set-pure-projection.md)
D2/D4 (D1 of that record stands and is generalized; its projection is no longer needed), and the whole
per-organization catalog machinery (`per-organization-catalog.ts`, #10103 Option C) — there is
nothing left to copy per organization.

> **Note (2026-10-22, execution record `6285122667` on #24583, item 2) — a declared sharing rule is
> deployment-wide by a typed marker, never by a NULL organization.** When `criteriaContext`'s NULL
> branch retired, a declared rule kept the cross-tenant reach this decision gives it through
> `deploymentWide: true` on the declared projection (`SharingRuleRow.deploymentWide`, read by
> `isDeploymentWideSharingRule` in `packages/plugins/plugin-sharing/src/sharing-rule-service.ts`). That
> is the shape the declared webhooks took under step 4's ruling A (`6278609968`). Projecting declared
> rules into the Default Organization was not taken: under a wall it would make them
> single-organization, against this decision. Step 7 part 7a-3 shipped it (#24828, `7cacad5348`), and
> #25140 (`60b42cd0b7`) retired the "null = global" help text on `sys_sharing_rule.organization_id`.

### D3 — A row exists only when an organization authored it; the catalog is environment-level, assignments are organization-level

**The catalog has one home.** Positions, permission sets and capabilities are **definitions**, and a
definition lives only in the environment registry — code-declared (managed, sealed) or
environment-authored (Studio, template package; editable by metadata-authoring capability holders).
**The position → permission-set binding is part of the position's definition** — and today it is not
declared anywhere: `PositionSchema` and `PermissionSetSchema` carry no binding key (verified 2026-09-04;
the only declared relation is `isDefault`, which ADR-0090 D5 binds to the `everyone` position), packages
may only *suggest* a binding (ADR-0090 D9), and the binding exists solely as `sys_position_permission_set`
rows an admin accepted or created in Setup. Which sets a position carries is what the position **means**,
so under this record it is a definition, not an assignment: the spec gains `PositionSchema.permissionSets`
(the one new authoring key this record adds — a contract change, `needs:contract-review`), a code-declared
position names its sets there, a Studio-authored position names them in its definition, the `everyone`
baseline stays derived from `isDefault`, and an ADR-0090 D9 suggestion, when accepted, edits the position's
definition instead of inserting a row. Under `single` an admin binding a set to a position in Setup is an
environment metadata write; under a wall a plant admin cannot rebind a position. **Ruled 2026-09-04**
(「ok」 to the reading that a position's sets are its definition): the alternative — an org-owned binding
table letting each plant compose roles from the environment's sets — is recorded and rejected in §5; the
escape valves are direct user ↔ permission-set assignment (`sys_user_permission_set`, organization-level),
a plant-specific position authored centrally, or a plant's own environment. There is **no
organization-level catalog**: the objects `sys_position`,
`sys_permission_set`, `sys_position_permission_set` and `sys_capability` retire (D13), completing
[ADR-0094](./0094-sys-permission-set-pure-projection.md) D1 — the metadata layer was already the sole
authoritative store; the projected row no longer exists either. Consequences by posture, verbatim from
the ruling 「单库多租户我可以禁止他们创建。但是你要支持我绑定到人员」:

- **Single-tenant** (`single`): the organization is the environment. An admin who creates or edits a
  position or permission set in Setup performs an environment metadata write — the redirect ADR-0094 D3
  already makes today — under the security-administration authority `organization_admin` already holds;
  no Studio capability is required *(withdrawn 2026-10-10 by #22621, record `6094985249`: Setup
  authoring under `single` requires `manage_metadata` — D14's execution-plan note, item 4)*.
  Managed-package items stay locked as they have been since 2026-08-24 (clone to customize).
  **Superseded in part by [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md) (2026-12-17):**
  the lock on whole-item saves stays. "Clone to customize" is no longer the only way: an installed app's
  permission set or position is also adjusted in place, through a difference item of the app's paired
  `.custom` package (ADR-0168 D3).
- **Shared-DB multi-tenant** (`group` / `isolated`): tenant admins **cannot create or edit catalog
  items**; the operator defines the catalog for every tenant (managed packages, Studio). Creation
  through Setup or the API is refused with a message naming the posture and the capability.

**Assignments are organization rows, in every posture.** `sys_user_position` (this user holds this
position) and `sys_user_permission_set` (this user holds this set) are owned by the organization the
assignment is made in, NOT NULL, reference the catalog item **by name** (D4), and are created and
removed by that organization's admins for its own members — walled by Layer 0 like any other
organization data. So are the other things an organization writes: business units, sharing rules and
record shares it authors, approvals, files, and every business row. Every such row carries the
authoring organization, NOT NULL.

> **Note (2026-10-17, ruling of record `6228728551` on #23960, letter B).** The organization's admins
> who create and remove assignments in the paragraph above are the organization-level administrators
> of [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D12's 2026-10-17 amendment, and the
> sentence runs under that amendment's boundary: they assign only sets with no wildcard superuser bit,
> no `adminScope` and only `scope: 'org'` capabilities.

Under `single` the authoring organization is the Default Organization
([ADR-0093](./0093-tenancy-mode-and-membership-lifecycle.md); `ensure-default-organization.ts`), which
becomes **load-bearing**: it exists before the first write that needs an owner (today it is created on
`kernel:ready` best-effort; a failure becomes a boot error). The catalog needs no ordering because it is
never seeded — but **application seed data** (`SeedSchema` datasets: a showcase's accounts, business
units, sample records) still is, and today lands `organization_id = NULL` on a first boot because the
organization does not exist yet (`seed-loader.ts::resolveSoleOrganizationId` correctly finds none; the
`seed-tenancy-backfill` migration exists for exactly that residue). Two rules close it: the Default
Organization is created **before** application seed datasets load under `single`, and the seed loader's
exemption of `sys_` / `cloud_` / `ai_` seeds from stamping ("intentionally global") is withdrawn — there
are no platform-global seeds left; a seeded `sys_business_unit` is the organization's business unit
(D9 derives the owner; #14547 is this defect seen from the sharing side).

An organization has no rows until it authors something. A fresh deployment with ten organizations
has **no catalog tables at all** and empty assignment tables until an admin assigns someone.

### D4 — Catalog items are referenced by name; resolution reads the registry

[ADR-0129](./0129-object-name-is-the-canonical-id.md) made the object `name` the canonical id; this
record extends the principle to catalog items. A position or permission set has no row id, so every
reference to one — `sys_user_position`, `sys_user_permission_set`, sharing-rule recipients, grants —
names it by its machine name. The namespace is the environment registry's: code-declared and
environment-authored items share it, and Studio refuses a name a managed package holds.

Resolution reads the **registry** — one source, both provenances. `resolve-authz-context.ts` already
looks positions up by name (`grants.positions`); the change is that the lookup is a registry read
instead of a table read, and the position → permission-set binding is read from the position's
definition (`permissionSets`, D3) instead of a junction table. A name that resolves nowhere — a declaration removed or renamed
in code — **fails closed** for that reference and is **reported at boot** per organization, by name.
This is loud where today's behaviour is a zombie: a seeded mirror of a removed declaration stays in the
table and keeps granting.

Because the catalog has one home (D3), nothing is merged at selection time: a picker lists the
registry, an assignment names one of its entries. The read-time-merge failures of the overlay model
(§5) cannot arise.

### D5 — Platform standing is configuration, or a Default-Organization row under `single`

`PLATFORM_ADMIN` derives from `OS_PLATFORM_OWNER_EMAIL` (#13514 L4) — configuration, not a row. The
`single`-posture first-user promotion (Choice 4A), which today writes an `admin_full_access` grant row
with a NULL organization, writes it **owned by the Default Organization** instead; under a walled
posture no grant row is written (unchanged). That ownership change is C3's, on the v18 line, and it is
**unchanged by the 2026-09-16 ruling** — so **no NULL grant row is ever produced once C3 has landed**;
until then the `single` row carries the NULL organization it carries today, and D10's migration is what
clears it. The legacy unscoped anchor retires with D13 **for the `single` posture only**: its **walled**
half, together with the two symbols that carry the migration window —
`reportLegacyPlatformAdminGrant` and `resetLegacyPlatformAdminGrantReport` — **left D13 on 2026-09-16**
and retire on the **17.x** line under #11663's design instead (#18336; see the Amendment at the end).
The `single` anchor's own disposition is #11979's (Choice 4B), which this record does not pre-empt.
**Amended** (2026-10-16, [#23385](https://github.com/objectstack-ai/objectstack/issues/23385) — objectstack-ai/cloud#2872 ruling A′, comment `6160165869`, maintainer 「同意」, item 3): under a walled posture the deployment-level acceptance of package defaults for the `everyone` anchor (ADR-0090 D5) is configuration too — the security plugin's `acceptedDefaultPermissionSets` option, read only under a wall, each name held to the anchor's ADR-0090 D7 gate — with no NULL-owner row and no reserved organization (§1.5); the `single` posture keeps its Default-Organization row.

> **Note (2026-10-22, seat decision `6324268472` on #24883, option A) — the last-admin guard counts
> only the Default Organization's grant.** Since step 7 part 7a-2 (#24872, `94842bad2a`) the
> authorization resolver gives an `admin_full_access` grant platform standing only under `single`, and
> only when the Default Organization owns it (`grantAnchorsPlatformStanding`). An organization-less grant
> anchors nothing in any posture. #25141 (`abc25a3536`) brought plugin-auth's two readers to the same
> rule. The last-admin guard's `anchorOwnerTest` counts a holder only through the Default
> Organization's grant; under a wall, or with no nameable Default Organization, no grant anchors. The
> default-organization bootstrap reads only that grant. The organization-less anchor the guard still
> counted was its only fail-open: on a lean embedding over a nullable tenant column, or on a host
> outside `os serve` over a database built before 18.x, it let the deployment's only platform
> administrator be banned. That anchor is retired.

> **Note (2026-10-22, #25286, `09e07c259a`; landed record `6353078154` on #25271) — under `single`,
> no slug change makes another organization the Default Organization.** Under `single`, a
> `sys_organization` slug changed to `default` is admitted only on the organization that is already
> the Default Organization. Every other such write is refused 403 `PERMISSION_DENIED` by the
> last-admin guard's `sys_organization` `beforeUpdate` hook, for every context: better-auth's
> `organization/update`, seeds and plugins alike, `isSystem` included. A read the guard cannot
> complete refuses too. Before this hook, such a re-slug made that organization the Default
> Organization, and every holder of a grant it owned a platform administrator. Walled postures are
> unchanged, because no grant anchors there.
>
> - **Removed, with no in-place replacement:** moving the Default Organization among several
>   organizations. Its second write, another organization re-slugged to `default`, is exactly the
>   refused capture. To move the anchor, move the grant, not the slug: a grant re-owned by the
>   Default Organization anchors.
> - **The stranding it leaves.** Re-slugging the Default Organization away while other
>   organizations exist is still admitted when an administrator stays standing (ADR-0135 D5.2,
>   unchanged). After it, no organization is the Default Organization and none can take `default`,
>   the previous holder included, until the store holds one organization again or declares a wall.
>   The tenancy census already reports that shape at error level
>   (`SINGLE_POSTURE_MANY_ORGANIZATIONS`), with those two ways out.

### D6 — Managed definitions are sealed; customization is environment-level state beside them, never an edit and never per organization

**Two install modes.** The package **declares** the modes it permits (`installModes`, default
`['managed']`); the installer picks one at install time; a shared-DB multi-tenant deployment refuses
`unmanaged` whatever the package permits (ruled 2026-09-04).

**Spelling note (2026-10-11, #22831).** The second install mode is spelled `unmanaged`: the maintainer's
ruling **B** on [#15213](https://github.com/objectstack-ai/objectstack/issues/15213) (record `6108509158`,
「同意」, 2026-10-11) and, for the bullet label below, the maintainer's decision **B** on #22831 (record
`6109891008`, 2026-10-11). This record was accepted spelling it `template`; the value now reads `unmanaged`
in this paragraph, in the **Unmanaged** bullet label below, in D2's install-mode sentence, in §6's record of
the accepted install-mode question and in §8's C12 row. Why: it is the industry's name for this mode —
Salesforce's unmanaged packages and Power Platform's unmanaged solutions, both already in
[ADR-0086](./0086-authz-metadata-config-boundary-and-cross-package-composition.md)'s comparison;
`managed` and `unmanaged` are the two states of one property, whether the package stays the authority; and
`template` already names other things in the code — the scaffold manifest
(`TemplateManifestSchema`), the `email_template` metadata type and the `os init` templates. ⛔ Only the
spelling moves: the copy-once import, full editability, no upgrade channel and the refusal on `group` /
`isolated` stand as decided. The rest of this record's prose — "template package", "template import",
"template install mode" — is kept as written and names this same mode.

- **Managed** (default). The package is registered into the registry as code. **No door edits a managed
  definition** — not Setup, not Studio, not the data or metadata API; to change one, the vendor publishes a
  version and upgrades reach it untouched. What the customer changes lives **beside** the managed item, as
  environment-level state that upgrades never touch — the three regimes of
  [ADR-0126](./0126-packaged-metadata-customization-model.md), kept and re-homed at environment scope:
  - **O — overlay** (the five presentational types: `view`, `dashboard`, `report`, `translation`,
    `email_template`): an environment row of the **same name** replaces the managed item **whole** —
    ADR-0005's environment layer, exactly as today, with the per-organization axis retired. The customer
    re-lays the lead list or re-words the welcome mail; the vendor's later change to that one item is
    shadowed until the customer drops the overlay (Salesforce's custom layout has the same cost).
  - **C — disable + clone** (behavioural types: `flow`, `action`; pre-charted `workflow`, validation,
    scheduled job): **disable** is one `active` bit of deployment-level state in the tenant-less activation
    ledger `sys_metadata_activation` (ADR-0126 D2, without D3's reserved organization column — D7);
    **clone** is a whole-definition sibling under a **new name** with no linkage to the base (ADR-0126 §7.1,
    amendment ruling 2). The two are independent primitives: switch a managed automation off; or clone it,
    change the clone, and switch the base off. Operator-gated under a wall (ADR-0126 D3).
  - **E — extend** (`object`, `app`): fields, validations, navigation arrive as a package.
  Managed is the **only** mode a shared-DB multi-tenant deployment (`group` / `isolated`) accepts, and every
  regime there is environment-wide and operator-gated — a plant admin neither overlays, switches nor clones.
- **Unmanaged.** The package's metadata is copied **once** into the environment definition ledger as
  environment-provenance items — from then on it is the environment's own metadata, editable in Studio like
  anything authored there, with no upgrade channel (a later version is a new import, refused where names
  collide; provenance recorded for information only). ⛔ **Refused on `group` / `isolated`** with a message
  naming the posture: a template import would hand every tenant an editable shared schema. Under `single`
  it is how a customer takes an app and makes it theirs wholesale — Salesforce's unmanaged package.

> **Note (2026-11-07, #30794) — the copy may take a namespace of its own (Q3 on #15213, extended).**
> Q3 (a seat answer in the #15213 stage-0 ACCEPT, record `6108175106`; not this record's §6 Q3) put the copied rows in a NEW writable base that keeps the
> source namespace. The base is still new, and the copy still never lands in an existing base: Q3's
> reason, an existing base's namespace broken on export, is untouched. The namespace is now kept
> *unless* the install names a `targetNamespace`
> ([ADR-0048](./0048-cross-package-metadata-collision.md) §3.5 as amended). In that case every copied
> name is renamed into it, by the rename `duplicatePackage` applies. A managed install is never renamed.
> The provenance recorded for information only gains the source namespace beside the package id and
> version.
>
> Q6 (the same record's, not this record's §6 Q6: a later managed install of the same package is refused at the door, before any
> write, on both install branches, naming the copy base) **does not apply to a renamed copy**, by the
> maintainer's ruling **B** of 2026-11-07 (record `6709037798` on #30794, 「B 不拒绝（推荐）」): a renamed
> copy does not hold the source namespace, so a later managed install of the same source package is not
> refused. Q6 guards against shadowing by name: a managed registration over a writable base of the same
> namespace would stop serving the customer's edited copy at the next boot. A renamed copy holds no
> namespace of the package's, and its object names and every name that carried the package's prefix
> are its own, so the namespace guard has nothing to shadow; a name the two still share is judged at
> the managed install by ADR-0048 §3.2 and its addenda, as between any two packages. The two stand side
> by side, each with its own data, and the customer decides when to retire the copy. For a copy that
> kept the source namespace, Q6 stands exactly as written: a `targetNamespace` equal to the source
> namespace renames nothing, and the copy holds the source namespace as before.

> **Note (2026-10-19, ruling of record `6258883445` on #24378, letter A, which supersedes ruling
> `6257388265`, letter B′) — `sharing_rule` is charted under regime C.** A managed declared sharing rule
> is read-only and clonable. **Switching it off** is the `active` bit of a `sys_metadata_activation` row
> of type `sharing_rule`. Like the bit for flows and actions, it is deployment-level and operator-gated
> under a wall. There is no per-organization switch-off, and organizations still author their own rules
> (D3). **Customising** is a clone under a new name, plus the base switched off. **Same-name shadowing is
> retired.** A `sys_sharing_rule` row that takes a declared rule's name in its scope is refused, whether
> it is new or renamed. A declaration that arrives over an authored row, as in a package upgrade, is
> reported loudly at load and never becomes an overlay. **D10's ownership ceremony** migrates each
> existing customised copy to a clone plus the base switched off, and deletes the uncustomised mirrors
> (fate 2). The promise that a customised copy keeps answering and a switch-off survives redeploys is
> kept by that migration and the ledger, not by shadowing. *(2026-10-22: this decision shipped in
> 18.0.0. #24428 (`964a23700f`) added the `sharing_rule` activation type and the same-name refusal,
> #24599 (`1e8b6284c0`) closed the `/meta` door, and the D10 ceremony's clone migration is in
> `packages/cli/src/utils/organization-ownership-apply.ts`. #24421, the card this note named, was filed
> for the superseded B′ shape.)*

Creating one's own item — a new permission set, position, view, flow — is environment authoring
(Studio, or Setup acting as a metadata editor under `single`), gated as D2/D3 describe and refused to
tenants of a shared-DB deployment. It is not customization of a managed item; pre-filling the form from a
managed item is a UI convenience that records no linkage.

**What each customer need maps to** (the standard-package scenario, maintainer 2026-09-04: 「hotcrm 是标准的
软件包，客户安装之后能根据业务需求实现具体的定制」):

| The customer wants to… | Mechanism | The managed item | Upgrades |
|:--|:--|:--|:--|
| add a field, a validation, a menu entry | E — extension package | untouched | flow |
| change the lead list's columns and filters | O — environment overlay, same name | shadowed, untouched | flow; that view's vendor changes are shadowed |
| re-word the welcome e-mail | O — `email_template` overlay | shadowed | flow |
| stop "send SMS on lead conversion" | C — disable | off, untouched | flow; stays off |
| run their own approval flow instead of the vendor's | C — clone under a new name + disable the base | off | flow to the base; the customer re-clones when they want the new logic |
| define their own roles | Setup / Studio authoring (D3) | managed sets read-only, clonable | flow |
| flip a business option the vendor exposed | a setting in the package | n/a | flow |
| delete or rename a vendor object or field | **not possible** — hide through views and permissions | untouched | flow |

Every row changes **which item is in effect** in this environment, never the managed definition. That is
the managed-package contract customers already know.

**Templates.** A managed e-mail or notification template renders from the registry and is immutable; the
environment may overlay it (O) or author its own; there is **no per-organization template override** (the
door the maintainer chose not to open: 「我宁可先不让他编辑」) — if a measured organization-level pull ever
returns, it opens as copy-on-write, one org-owned row, never as a seed.

**Environment-provenance metadata is edited in the UI.** What Studio, the cloud build agent or a
template install wrote into `sys_metadata` is the environment's to change there, by anyone holding the
authoring authority the two doors of D2 describe. This is [ADR-0005](./0005-metadata-customization-overlay.md)'s
environment layer, kept — and made the **whole** ledger: **`sys_metadata` is the environment definition
ledger and carries no organization column** (D1/D7).

**ADR-0005's per-organization overlay axis is retired for now.** The five `allowOrgOverride` types were the
only reason `sys_metadata` carried an organization. With customization environment-level and template
content environment-owned there is no per-organization metadata left to hold: under `single` the
organization *is* the environment; under a wall no plant customizes. So there is **no split and no second
object** — org-scoped metadata writes are refused (the existing identity pin flips from "exactly five types
accepted" to "none"), and the environment layer is the ledger. ADR-0005 is amended (status note); its "no
overlay row = the registry" reading and its layered resolution (environment → code) are unchanged. If a
measured pull for per-organization presentational overlays returns, it comes back as an org-owned overlay
object holding D3 rows — never as a nullable column on the environment ledger.

**What this does to ADR-0126.** It is **amended, not superseded**: its three regimes stand, at environment
scope only; its per-type assignment (§3) stands, with the O row's per-organization reading gone; its
activation ledger stands as tenant-less deployment state (D7), D3's "org column reserved, written NULL"
withdrawn — a reserved nullable tenant column is the shape D1 forbids; its D3 operator gate under a wall
stands and is the same rule as D12 item 7. The unreleased machinery (#12185, #12190, #12296, #12348,
#12419, #12491) **ships in 17.3** once the reserved column is dropped (C0). ADR-0126 carries the amendment
note. The lesson of the maintainer's prior platform is honoured where it applies: an overlay replaces an
item **whole**, never field by field; there is no per-organization second layer; no list merges two
sources server-side.

### D7 — Deployment-level state has no organization column; the UI never merges sources server-side

Rows that belong to the deployment and not to an organization live in objects **without** the column
(D1): the environment metadata ledger and its family (`sys_metadata`, `sys_metadata_audit`,
`sys_metadata_commit`, `sys_metadata_history` — D6; `sys_metadata_activation` is reverted before 17.3 and
does not return; `sys_view_definition` is not in this family — see D13), operational plumbing whose
rows no writer attributes to an organization (`sys_job`, `sys_job_run`, `sys_job_queue`,
`sys_flow_dispatch`, `sys_migration`, `sys_migration_journal`), the audit ledger
(`sys_audit_log`, whose rows may concern deployment-level actions — the organization an audit row is
*about* becomes a plain attribution field under a name the tenant-field resolver does not claim, never
the tenancy anchor; cloud's `tenant_id` rule already reads it this way), and deployment-level runtime
settings — `sys_setting`'s global rung leaves the tenant-scoped table: infrastructure values go to
configuration; a tenant-less object holds only values an operator must change without a restart (ruled
2026-09-04). Such objects are governed by object permission, not by the wall.

> **Note (2026-10-19, ruling of record `6257388265` on #24378, letter B′) — the activation ledger reads
> one way.** The clause above saying `sys_metadata_activation` "is reverted before 17.3 and does not
> return" is left over from the draft before the standard-package reversal, which re-scoped its card
> (#15024) from a revert to a column drop (§7). D6, D13, D14 and C0 hold the reading: the object
> stays as the tenant-less activation ledger and carries regime C's disable bit. It is off D13's
> retirement list, and its reserved organization column was dropped before 17.3. It is a member of this
> paragraph's family. The code follows this reading: the object is declared with
> `systemFields: { tenant: false }` (`packages/platform-objects/src/system/sys-metadata-activation.object.ts`),
> and flows, actions, positions and permission sets read it. Sharing rules join them as a fifth reader by
> ruling `6258883445` on #24378, which is ruled and not yet shipped (the D6 note above). The clause stays
> as written, and this note governs how it is read.

> **Note (2026-12-12, #40866 `80c4f2f36d` and #40962 `b79fa53cf3`) — the tenant-less settings object
> also holds values the platform records once.** The paragraph above says that a tenant-less object
> "holds only values an operator must change without a restart". That object is
> `sys_platform_setting`, the global rung of the settings cascade
> (`packages/platform-objects/src/system/sys-platform-setting.object.ts`). Since #40866 it also holds
> a second kind of row, which is not a rung of the cascade:
>
> - **What the rows are.** A value the platform records once for the whole deployment, under a
>   namespace that starts with `internal:`. `SettingsService.recordOnce`
>   (`packages/services/service-settings/src/settings-service.ts`) writes it with one insert and never
>   overwrites it. A later boot reads the row back. When replicas boot together, the object's unique
>   index over `namespace` and `key` lets one insert win, and the others read the winner's row back.
> - **What is there today.** One row: `internal:auth` / `api_key_policy_started_at`, the date the
>   API-key lifecycle policy took effect on the deployment. `AuthPlugin#recordApiKeyPolicyStart`
>   (`packages/plugins/plugin-auth/src/auth-plugin.ts`) records it, and outside tests nothing else in
>   this repository calls `recordOnce`. The `auth` setting of the same key serves the recorded date as
>   its declared default. A date an operator saves on that setting is an ordinary global-rung row, and
>   it wins over the record. A deployment that declares the date in its own configuration records no
>   row.
> - **No door writes them.** `registerManifest` refuses a namespace under the `internal:` prefix, in
>   any letter case (#40962), so no settings manifest can register one. `SettingsService` refuses a
>   read or a write that names such a namespace (`UnknownNamespaceError`, code
>   `SETTINGS_UNKNOWN_NAMESPACE`), and the settings API answers `404 UNKNOWN_NAMESPACE`. Setup's
>   settings pages go through that API, so they neither list nor write these rows. The cascade does
>   not read them either: it resolves a registered namespace and reads that namespace's rows. The data
>   API does not write them: the object is `managedBy: 'engine-owned'`, and `get` and `list` are its
>   only API methods.
> - **Why the row exists.** #40866 implements ruling of record `7618416629` on #40808 (route b′). One
>   of its conditions is that the durable copy of the date is an internal key Setup cannot write. The
>   ruling record does not name the object that holds it.
>
> The rest of D7 applies to these rows as it does to the rung's: the object has no organization
> column, and object permission governs it. The sentence stays as written and is read with this note,
> which records what `main` holds and makes no decision.

⚠️ **Membership in this list is decided by the writer, not by the object's name.** The read-side ledger
grouped `sys_http_delivery`, `sys_inbox_message`, `sys_notification*` and `sys_email` as "plumbing"; the
tree has since decided otherwise for each — #13565 stamps `sys_http_delivery` from the webhook's
organization *because* `redeliver()` walls by tenant, #11741 widened `SendEmailInput` so `sys_email` is
stamped at its producers (#11303 Decision 2), and the notification family is recipient-anchored in
cloud's reading. An object whose writer attributes rows to an organization is tenant data and keeps the
column (NOT NULL, D3); an object no writer attributes is deployment-level and loses it. The C7
inventory records the verdict per object with the writer fact as its citation — this record names only
the objects whose verdict the tree already states.

> **Note (2026-10-19, ruling of record `6257510973` on #24377, letter Q2 A) — identity mail is
> deployment-level.** Some mail goes to a person before any organization is theirs to stamp: verify,
> reset, magic link, email change, and an account invitation to a person with no organization. That
> mail is written to a sibling of `sys_email` that has no organization column and the same row shape.
> The same outbox, status and attachment pipeline serves it. Tenant mail stays in `sys_email` with
> its organization NOT NULL, and #11303 decision 2 keeps it stamped at its producers. ⛔ Neither a
> nullable column nor unpersisted mail. This is a ruled decision that a C8 stage builds; it has not
> shipped.

> **Note (2026-10-19, ruling of record `6257510973` on #24377, letter Q4 A) — `sys_secret` has no
> organization column.** A secret's ownership follows the row that references it: `sys_setting` /
> `sys_platform_setting`, the webhook, the flow credential, the field's record, or the datasource.
> Every read stays by id under privilege. This is a ruled decision that a C8 stage builds; it has not
> shipped.

> **Note (2026-10-19, ruling of record `6257510973` on #24377, letter Q4 A) — `sys_setting_audit`'s
> global rung moves to a deployment-level sibling.** This is the same departure `sys_setting`'s global
> rung already makes. The settings audit's tenant and user rows stay in `sys_setting_audit` with the
> organization NOT NULL. This is a ruled decision that a C8 stage builds; it has not shipped.

> **Note (2026-10-19, ruling of record `6259141885` on #24435, letter Q1 A) — `sys_flow_credential` is
> deployment-level.** The object is to declare `systemFields: { tenant: false }`, so it has no
> organization column. A credential's ownership follows the flow it belongs to, and a flow is
> environment metadata (D2, D6). This matches the `sys_secret` note above. This is a ruled decision that
> a C8 stage builds; it has not shipped.

> **Note (2026-10-22, contract review `6287357347` on #24825, judgment 3) — `sys_audit_log.tenant_id`
> keeps its NULL arm, by design.** `sys_audit_log` declares `systemFields: { tenant: false }`, and its
> `tenant_id` is the plain attribution field the paragraph above names: the tenant-field resolver does
> not claim it, so it is not a tenant column, and D1 and D8 do not reach it. When step 7 part 7a-1
> (#24825, `7c2eab929c`) retired the drivers' NULL arms, the lifecycle service's global retention pass
> kept the `{ tenant_id: null }` disjunct on this attribution partition alone
> (`ATTRIBUTION_PARTITION_COLUMNS`, `packages/objectql/src/lifecycle/lifecycle-service.ts`). On an
> `organization_id` partition the pass is the bare `$nin`. Retiring the disjunct would be wrong: once any
> tenant override exists, a bare `$nin` on `tenant_id` never selects a deployment-level row, so
> retention would stop for exactly the rows the ledger exists to age out.

The #12699 deployment declaration becomes **total**: an object a deployment declares platform-global
gets **no organization column on that deployment** (the injected-columns plan reads the declaration),
so Layer 0 and the driver agree by having nothing to scope. This is how the cloud control plane
expresses that its own settings, metadata and jobs are deployment-level while the same objects are
per-organization on a tenant runtime.

**Presentation** (the lesson of the maintainer's prior platform, where a merged list of in-memory and
database metadata forced search, sort and paging to be re-implemented in application code): no surface
merges sources. The catalog has one source, the registry (D3): Studio lists and edits it; Setup's
position and permission-set pages read the same registry — as an editor under `single` for capability
holders, read-only under a wall — and the assignment pages list the organization's own rows with the
data API's native search, sort and paging. Pickers (assign a user to a position, choose a recipient)
list the registry. Catalogs are tens of items; nothing about them needs a server-side merge.

### D8 — One predicate, computed once

The engine computes the tenant read scope from posture and context — `organization_id = :tenant`
under `isolated`, `IN accessible_org_ids` under `group`
([ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md) D2), nothing under `single` —
and threads the **same** value to Layer 0 (`computeTenantLayer0Filter`) and to every driver. No layer
has a NULL arm; no layer has a shared-owner set (there are no shared owners — D2/D7 removed the need).
#10103 cause 1 cannot recur: one input, one predicate. `check-tenant-chokepoint` refuses an
`IS NULL` arm on a tenant column.

> **Note (2026-10-22, record `6323222024` on #24583) — the gate's refusal is implemented.** When step 7
> part 7a-1 retired the drivers' `orWhereNull` arms, the sentence above described a refusal the script
> did not perform (contract review `6287357347` on #24825, residual R1). Step 7's closing part 7z
> (#24880, `0091d845e2`) added it: `scripts/check-tenant-chokepoint.mjs` refuses an arm on the resolved
> tenant field in every spelling Knex compiles to `IS NULL`: `whereNull` / `orWhereNull` /
> `andWhereNull`, a `where` / `orWhere` / `andWhere` with a `null` comparand, an object-form
> `where({ [field]: null })`, and a raw fragment whose own text says `IS NULL` and names the column. Its
> self-test pins each spelling. #25140 (`60b42cd0b7`) aligned it for `where(col, 'is not', null)`,
> which compiles to `IS NOT NULL` and is not an arm. Only that literal operator is exempt, and a
> non-literal operator stays refused.

> **Note (2026-10-22, seat decision `6325596117` on #25140, Q1 letter A) — one organization-less
> answer is left, on an uncertified database only.** `organizationOutOfWriteReach`
> (`packages/services/service-storage/src/metadata-store.ts#organizationOutOfWriteReach`) answers "in
> reach" for an upload row stamped with no organization; the comment above
> `packages/services/service-storage/src/storage-routes.ts#requireStartingOrganization` says so ("a row
> stamped with no organization stays in reach"). Four doors ask it: the commit, chunk and
> chunked-completion doors before their first write, and the progress door when its expiry stamp is
> due. Under this decision no scoped read reaches that row, so the answer is wrong. Such a row cannot
> reach those doors through `os serve`. A v17 or pre-release store, which may hold one, is refused at
> boot until the D10 ceremony has run. An 18.0.0-born store is served, but the storage doors ride the
> HTTP server, which the production refusals of a boot with no auth or no auth secret gate, so no served
> write leaves such a row there. A table 7b-0's driver created refuses the row at NOT NULL. The seat
> kept the function as it is, and records the case here.

### D9 — A missing stamp is a refused write, in every posture

`resolveSystemInsertOrganization` generalizes [ADR-0123](./0123-no-active-organization-session-semantics.md)
D3 to every writer: a write on a tenant-column object with no organization is **derived** under
`single` (the Default Organization is the only one) and **refused** otherwise, with a message naming
what is missing (ADR-0123 D4). ⛔ Nothing defaults to any owner other than the derivable one. The
#13491 classification (`tenant-scoped` / `global` / `unclassified`) becomes structural — column ⇒ in
scope — and its ledger retires (D13).

> **Note (2026-10-22, #24583 reports `6284717698` and `6288405082`; ruling of record `6328987873` on
> #25133, letter A, 「同意」) — the lean-embedding exception, and where it stops.** The rule above applies where
> an organization can exist. When the composition registers no `sys_organization`, there is none to
> derive and none a write could name: `resolveSystemWriteOrganization`
> (`packages/core/src/security/system-write-organization.ts`) answers `no-organization-object`,
> `Engine.resolveSystemInsertOrganization` stamps nothing, and the row is stored with its tenant column
> NULL. The sequence counter keys such a row under `__global__` (step 7 part 7b-3, #24845,
> `df8bb40a03`). This is a lean embedding (`@objectstack/objectql` or `@objectstack/core` and a driver,
> with no identity objects), and the exception is deliberate. Three boundaries now hold it to that
> case:
>
> 1. **A table the driver creates refuses the row.** From 7b-0 on (#24940, `5e9b100743`), the tenant
>    column is NOT NULL at CREATE TABLE (the D1 note), so the NULL insert fails loudly there. Where the
>    driver registered `sys_organization`, the counter refuses an organization-less row on a tenant
>    table (`ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED`, #24845).
> 2. **A production boot that composes no organization object is refused.** 7b-3 refused `os serve`
>    when it serves a data API with the auth tier on and no secret resolved (#24845, under the seat
>    decision `6284744613`, rule A1 of #3963). Ruling `6328987873` extends that to every production
>    boot, and #25155 (`ab488d9b7d`, the fix for #25133) shipped it: `os serve` or `os start` without
>    `--dev`, with the `auth` tier off and no `AuthPlugin` mounted, or with the tier on and no secret, is
>    refused whether or not `--server`, before any plugin starts. A migrate-and-exit job is such a boot.
>    The refusal texts no longer offer `--no-server` as the remedy. The `host-kernel` reason (the cloud
>    runtime) keeps its warn-only path.
> 3. **So the exception holds only for programmatic embedding and `--dev`** (`os dev` included). No
>    served production composition reaches it.
>
> Not taken (the same ruling): letter B, the engine refusing every organization-less write, which would
> withdraw this exception, and letter C, documenting the path while ownerless rows kept landing.

### D10 — Migration: four fates, loud, per table; mirrors are the one sanctioned deletion

Driven by the inventory the two censuses seed (59 platform + 28 example objects; cloud's supplement
for cloud-declared ones). Every object gets one fate; every row in it follows:

1. **Column dropped** — D7 objects (through the [ADR-0120](./0120-unique-scope-vocabulary-and-null-safe-tenant-uniqueness.md)
   D4 ceremony and an [ADR-0087](./0087-metadata-protocol-upgrade-contract.md) registry entry).
2. **Mirror deleted** — rows that are re-derivable from code and nothing else: seeded catalog copies
   (per-organization and NULL residue alike), seeded templates, seeded capabilities. They are deleted
   **after** every reference to them has been rewritten from row id to name (D4) and the rewrite has
   been verified to resolve. ⚠️ This is the one deletion this record sanctions, and the reason it is
   safe is the reason it is allowed: a mirror carries no information the code does not.
3. **Attributed** — organization-authored and accidental rows take their real organization from a
   parent anchor (`childKey` / `parentObject` / `parentOrgColumn`, the shape
   `backfill-sys-file-organizations.ts`, `plugin-approvals`' `backfill-platform-row-organizations.ts`
   and cloud's `org-id-backfill.ts` share); under `single`, the Default Organization.
4. **Reported** — a row whose owner cannot be derived is left NULL and listed at boot, per table, with
   counts and the remedy. ⛔ Never guessed, never deleted. The NOT NULL constraint lands on a table
   **only when it reports zero NULL rows**.

Template rows an admin has customized (`customized: true`) are the one population the maintainer must
rule on (§6 Q1): keep them readable as the Default Organization's overrides (half of the D6 door), or
accept the loss under the startup posture with a release note.

**The migration is a manual, operator-run ceremony — never an automatic boot step** (one exception, a
local SQLite development database under `os dev` — see the 2026-10-16 amendment). Maintainer,
2026-09-04, verbatim: 「我建议 18.0 的主要考虑是客户数据变化比较大，而且需要手工执行升级脚本。」 The v18
change rewrites customer data at a scale no boot may perform silently — column drops and mirror-row
deletions are irreversible, attribution rewrites ownership, the constraint locks the shape — so it ships
as an `os migrate`-family command the operator runs, in this order and with these guarantees:

1. **Preflight, read-only** (`--plan`): per table, the fate, the row counts each fate will touch, the rows
   whose owner cannot be derived (listed by id), and the tables that will and will not receive the NOT
   NULL constraint. The plan is written to a file the operator keeps; nothing is changed. ⛔ A plan that
   cannot enumerate a table refuses instead of reporting it as empty.
2. **Backup is the operator's act and the precondition** the apply step asks about explicitly; the
   platform does not take backups for the operator and does not assume one exists.
3. **Apply** (`--apply`) executes the plan in fate order — attribution before mirror deletion (D10 fate
   2's gate is the verified rewrite), column drops last — **idempotent and resumable**: a second run
   after an interruption continues from the recorded checkpoint, never re-derives owners already written.
4. **Post-check** re-runs the plan and prints zero-remaining per table; the constraint lands only on
   tables that read zero, exactly as D10 states. Tables still reporting NULL rows are named with the
   remedy and stay unconstrained until the operator resolves them and re-runs.
5. **A v18 runtime refuses to boot against a database the ceremony has not completed** — the same
   fail-fast shape as [ADR-0093](./0093-tenancy-mode-and-membership-lifecycle.md) D5 — naming the
   command to run; it never auto-migrates, never runs degraded on a half-migrated schema, and offers no
   escape hatch that silently skips the check (an operator who wants to run 17.x semantics runs 17.x).
   (`os dev` alone runs the ceremony for a refused local SQLite development database, after copying it —
   the 2026-10-16 amendment; the served boot's refusal itself is unchanged.)

The ceremony reuses the [ADR-0120](./0120-unique-scope-vocabulary-and-null-safe-tenant-uniqueness.md)
D4 migration ceremony where it exists (index and column changes) rather than inventing a second one.
On cloud each customer environment is its own database: the ceremony runs per environment, and the
control plane's own database is one more environment — cloud's release runbook carries the sequence
(C10). Documentation for self-hosters (C11) leads with this ceremony, not with the feature list.

### D11 — Postures differ only in enforcement

Ownership rules, refusals and constraints are identical under `single`, `group` and `isolated`; only
whether the wall is enforced differs. Degraded tenancy stays a refused boot. `single` is never a
reason for a row to be org-less.

### D12 — The `group` posture, rule by rule

[ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md) defines `group` as "organizations =
membership boundaries over one shared dataset". This record does not redefine the posture; it states,
for each of its own decisions, what a group deployment gets. The maintainer asked for the list
(2026-09-04: 「你目前新的 ADR 有重新考虑集团版的规则吗？帮我具体列一下」).

**Unchanged from ADR-0105, restated so nothing is inferred:**

1. **The wall is membership union.** Reads are bounded by `organization_id IN accessible_org_ids`
   (ADR-0105 D2), resolved from the caller's valid memberships; an empty set fails closed. A
   headquarters analyst sees every plant they are a member of, on one screen. This is D8's one
   predicate under `group`, threaded identically to Layer 0 and to every driver — and with **no NULL
   arm**, so a plant's unstamped row can no longer be seen by the whole group.
2. **The active organization is the write target** (ADR-0105 D2/D5): a row written in plant A is owned
   by plant A, NOT NULL (D1/D3).
3. **The org-axis red lines stand** (ADR-0105 D6): no permission inheritance along
   `parent_organization_id`; business-unit trees stay inside one organization. This record adds no
   sharing source and no tree walk (D12, above).
4. **Cross-organization approvals** (ADR-0105 D9): the request row belongs to the plant; a
   headquarters approver reaches it through membership union or the system-context mirror; `$root`
   resolution keeps its single chain walk. Unaffected.
5. **Delegated administration and scoped invitations** (ADR-0105 D8): unaffected.
6. **Layered master data** (ADR-0105 D10): **withdrawn** — 「不考虑集团级模板行，作废相关需求」「不考虑
   分层主数据」. ADR-0105 carries the note. There are no group-shared business rows; a headquarters that
   wants a plant to read its data makes the plant's users members of the organization that owns it.

**What this record decides for `group`:**

7. **One environment, one schema, one catalog.** A group deployment is one environment. Its managed
   packages' definitions are sealed and every customization — overlay, switch, clone, extension — is
   environment-wide and operator-gated (D6); its Studio-authored metadata — objects, views, flows,
   positions, permission sets, templates — belongs to the deployment, not to any plant (D2/D6). The
   metadata-authoring capability (`manage_metadata` / `studio.access`) is what headquarters IT holds and
   plant admins do not. This is 集团统管 for roles by construction: the group defines positions and
   permission sets once, every plant assigns from the same list (D3/D4).
8. **Plants assign; plants do not define.** A plant admin assigns its members to positions and
   permission sets (org-owned rows, NOT NULL, by name — D3/D4), authors its business units, sharing
   rules and record shares, and manages its data. It cannot create a position, a permission set, a
   capability, a template or any metadata (D3, verbatim ruling 「单库多租户我可以禁止他们创建。但是你要支持我
   绑定到人员」). A plant that needs its own catalog is given its own environment.
9. **No per-plant catalog copies.** #10103 Option C's one-pass-per-organization seeding under `group`
   retires with the seeders (D2/D13); the catalog tables retire (D3). There is nothing to copy.
10. **Template packages are refused; managed only.** A shared-DB deployment accepts only the managed
    install mode (D6): a template import would hand every plant an editable shared schema.
11. **No per-plant overlays, switches or template overrides.** ADR-0005's per-organization overlay
    axis is retired (D6) and the activation ledger is environment-level; a plant cannot re-word an email
    template, re-lay a view or switch off a flow for itself — headquarters does it for the environment.
    Presentation customization per plant, if it is ever pulled for, returns as an org-owned overlay
    object (D3 shape), never as a nullable column.
12. **Seeds under `group` must name their organization.** D9 derives an owner only under `single`.
    Application seed datasets on a group deployment carry an explicit `organizationId` (the plant they
    populate) or the load is refused; a system writer without an organization is refused, never
    defaulted (D9). Boot seeds no longer exist (D2), so nothing runs before the organizations do.
13. **Platform standing is configuration.** Under `group` no grant row is written by first-user
    promotion (D5); `OS_PLATFORM_OWNER_EMAIL` and the platform-exclusive capabilities decide who crosses
    the wall (ADR-0095 D3, #12974 for the verified owner). Unchanged, restated.
14. **Deployment-level state has no organization column** (D7) — the environment metadata ledger, the
    audit ledger, operational plumbing, deployment settings. Recipient-anchored objects (a person who is
    a member of several plants has one inbox) are decided by their writer facts in the C7 inventory,
    with cloud's reading — anchor on the person, not on the active organization — as the evidence on
    file.
15. **Migration on a group database.** Existing NULL rows take D10's fates: mirrors deleted, business
    rows attributed to the plant their parent anchor names, unattributable rows reported per table and
    left NULL until an operator resolves them; the NOT NULL constraint lands per table only when that
    table reports zero (D10). Nothing is attributed to a "group root" or to any default plant.

**Costs specific to `group`, stated once:** a plant cannot define its own roles, templates or views
(items 8, 11); a group that wants HQ-authored business data visible in plants expresses it through
membership, not through a shared row (item 6). Both are the startup posture applied to the shared-DB
shape; the escape hatch is an environment per plant.

### D13 — Retirements (ADR-0049)

When D10 reports zero NULL rows on every table: both `orWhereNull` arms and any sibling driver's
equivalent; the seeders and projector of D2; `per-organization-catalog.ts` including
`warnPreFixOrganizationLessRows`; the NULL readings in `resolve-authz-context.ts` (§4, §6, §6a, §6b),
`sharing-rule-service.ts::criteriaContext`, `settings-service.ts`'s global rung,
`meta-write-org-scope.ts`'s NULL layer, `bootstrap-system-capabilities.ts`; the email-template seed
and `email-template-provenance.ts`; the `__global__` sentinel and ADR-0120 D3's `COALESCE`;
`platform-object-tenancy.ts` and `isPlatformObjectOutOfTenantAuditScope`; #12699's stand-down
semantics (replaced by D7's no-column); ADR-0005's org-scoped write path for the five tier-A types;
the catalog objects `sys_position`, `sys_permission_set`, `sys_position_permission_set` and
`sys_capability` (D3 — definitions live in the registry; ADR-0094's projection is no longer needed);
`sys_view_definition` with its two runtime index migrations (`view-definition-active-index.ts`, the
`runtime-index-preflight` row) and the `overlay-views-to-sys-view-definition` runbook — **verified inert
on 2026-09-04**: no writer and no reader exists in the framework, `objectui` has never referenced the
object in its history (its `createView` / `updateView` / `listViews` write ADR-0005 `view` overlays through
`client.meta.saveItem`), and cloud lists it only in permission tables. ADR-0017 §3.4/§3.6's runtime-view
store never acquired its consumer; runtime-authored views are environment metadata (D6) and a per-user
"personal view" scope stays the parked v18 direction objectui records — if pulled, it returns as a
user-owned D3 object, not as this table. ADR-0017 carries the amendment note.
`sys_metadata_activation` is **not** on this list: it stays as the tenant-less activation ledger of
D6/D7; only its reserved organization column goes (C0, before 17.3). Each retirement of an authorable
shape is an [ADR-0087](./0087-metadata-protocol-upgrade-contract.md) entry.

> **Note (2026-11-02, ruling of record `6570568131` on [#28971](https://github.com/objectstack-ai/objectstack/issues/28971),
> letter C, 「同意」) — named personal views are a user-owned D3 object; the direction is ruled, no longer
> parked.** The paragraph above keeps a per-user "personal view" scope as "the parked v18 direction" and
> says that, if pulled, it "returns as a user-owned D3 object, not as this table". The maintainer pulled
> it: a reader's named personal view is a row of a user-owned data object, as this paragraph anticipated.
> It is not a view item (ADR-0017's `ViewItem`), and it does not reuse `scope: 'personal'`;
> `sys_view_definition` stays retired. The first version follows #28949, #28948, #28950 and #28912 and
> gets its own execution card once the four cards above have landed. Retiring the inert `scope: 'personal'` and `sharing.type: 'personal'`
> declarations is #29037's, not this note's. The paragraph stays as written, and this note governs how its
> "parked" clause is read; ADR-0017 carries the matching note beside its `personal` layer.

### D14 — Staging: one pre-17.3 column fix, everything else on the v18 line

Maintainer, 2026-09-04: 「我发 17.3，然后后续这么大的改动应该放到 v18」. Two consequences:

- **Before 17.3 is cut**, `sys_metadata_activation` drops its reserved `organization_id`
  (`systemFields.tenant: false`; C0) so the unreleased ADR-0126 machinery ships tenant-less, and the
  NULL-inclusive business-unit screen of #14949 is reverted (#15030). Nothing else of this record ships in
  17.x. The #13491 tenant-audit ledger (#13635, also unreleased) **may** ship in 17.3: internal protection
  with no authorable surface, retired in v18 as machinery.
- **Everything else is the v18 line** — one major, one migration: D1's constraint, D2/D3's retirements,
  D4's name references, D6's template mode and the retirement of the per-organization overlay axis, D7's
  column drops, D8's single predicate, D9's refusals, D10's four-fate migration, D13's retirements. Within
  the line the order of §8 holds (C1–C6 before C7 before C8), and the migration keeps its per-table gate
  (D10). The driver arms are removed in the same major, after C7. **The v18 upgrade is a manual
  operator ceremony with a boot refusal behind it (D10) — the release notes and the self-hoster docs lead
  with it.** ⛔ No 17.x card narrows or removes an arm, adds a name column beside an id column, or ships
  a half of this record.
- **One named exception, ruled 2026-09-16** (#18336 option B; Amendment 2026-09-17, #18413): the
  **walled-posture** retirement of the legacy row-id grant dual read and its deprecation log — #11663
  leg L5 — lands on **17.x**, under #18336. It is not "a half of this record", because the ruling put
  that leg under #11663's design: it is no longer this record's to stage. It is not an arm either — the
  arms this bullet fences are the drivers' `orWhereNull` arms inside `applyTenantScope` (D8/D13, C8), and
  that leg touches none of them, adds no column, and changes no row's ownership. `single` is untouched,
  and #15193 does not gate it. ⛔ The exception is exhausted by that leg and those two symbols; every
  other retirement in D13 keeps this bullet and stays gated on D10's zero-NULL report.

Doing it in one major rather than additively across 17.x avoids carrying dual id/name columns and a
registry-first-then-rows resolution through a public release — compatibility shims for a shape nobody
has used yet.

**Execution-plan note (2026-10-10, #22619).** Four ruling records of the maintainer, all dated
2026-10-10, adjust the staging inside the v18 line and settle one reading of D2/D3. ⛔ None changes a
decision of this record: D6 stands, the fence above stands, and §8's rows stand as written — this note
sits beside them.

1. **The cutover** — #22601, option **B**, 「同意」 (record `6094045326`). C2's remaining reader switch
   (stages S8a, S8b and S9 of C2's census plan on #15196) and C3 land as **one cutover batch**: a
   sequence of PRs merged in a short window, each green on its own and leaving `main` usable, with no
   transition piece built for an intermediate state the batch removes. The batch still lands before C7 —
   before its apply half, C7b (item 2). Under `single` a position name is unique per deployment
   (sub-question Q, answer (a)); the migration reports an existing same-name pair as `conflicting`
   (D10, fate 4: reported for the operator, never guessed, never merged).
2. **The C7 split** — #15211, batch #310 item 2, 「cloud 冻结在 v17 没问题，其他同意你的建议。」 (record
   `6094175435`). **C7a** — the inventory, the read-only `--plan`, the design of the completion marker the
   boot refusal reads — starts at once and does not wait for the cutover (#22617). **C7b** — `--apply`,
   the post-check, the boot refusal — keeps the dependency on the cutover, C4 and C5 (C6, #15207, is
   closed). The C7 row's substance holds: nothing is applied before the data shape is final.
3. **The C12 move** — #15213, batch #310 item 5, the same answer (record `6094183024`). C12, D6's
   template install mode, leaves the v18.0 release-blocking set and lands on the 18.x line — still the
   v18 line this decision names; v18.0 offers the managed mode, which D6 already makes the default. D6
   itself is unchanged: both install modes stay decided, and only when the second one is built moves.
4. **The D2/D3 reading** — #22621, option **A**, 「同意」 (record `6094985249`). Read against the code on
   2026-10-10, the "security-administration authority an organization admin holds today (the object
   grants on the catalog)" that D2 names is read-only: the anti-escalation rule in
   `packages/plugins/plugin-security/src/objects/default-permission-sets.ts`. Setup authoring of
   positions, permission sets and capabilities under `single` requires `manage_metadata` (the metadata
   door's gate, `packages/metadata-core/src/meta-write-capability.ts#metaWriteCapabilityVerdict`),
   which the platform administrator holds through `admin_full_access`
   (`packages/spec/src/identity/eval-user.zod.ts#ADMIN_FULL_ACCESS_CAPABILITIES`). D7's "as an editor
   under `single` for capability holders" is the accurate wording, and D3's "no Studio capability is
   required" is withdrawn by this ruling.

**Release-scope note (2026-10-22, records `6291577585` on #15194 and `6323222024` on #24583).** This
note replaces the release-scope note of 2026-10-19 (ruling records `6259608309` and `6259698357` on
#15194, 「同意」 twice), which split the v18 line between 18.0 and later 18.x releases and planned the
upgrade ceremony and the walled postures for a release after 18.0. Both landed before the GA, so that
split no longer describes a release. ⛔ Neither note changes a decision of this record: the line, the
fence above and §8's order stand, and this note sits beside them.

1. **18.0.0 is published** (`chore: version packages`, #24524, `06cab4849a`; record `6291577585`). The
   maintainer published it; no seat released it. It carries steps 1–6 of the 18.x line, including the
   walled lift (step 4, #24667, `fc34d000fc`) and the open upgrade ceremony (steps 5 and 6, #24681,
   `12d14765c7`): a v17 or pre-release database takes `os migrate organization-ownership`, and a server
   serves only a database it created or one the ceremony certified. Stage 8b ships with it: every
   system insert is stamped or refused, in every posture.
2. **Step 7 (C8's 8c and 8d, and the removal of the dual reads) is split by the GA.** 18.0.0 carries
   parts 7a-1 (#24825, `7c2eab929c`), 7a-3 (#24828, `7cacad5348`), 7b-3 (#24845, `df8bb40a03`) and 7c
   (#24836, `bd6dab0091`). These landed after it, and ship in the next 18.x release:
   - 7a-2, the authorization resolver's organization-less grant readers retired (#24872,
     `94842bad2a`);
   - 7b-0, the tenant column NOT NULL at CREATE TABLE (#24940, `5e9b100743`; the D1 note);
   - 7b-1 and 7b-2, `COALESCE(tenant)` read as the plain key on a certified database, and new DDL plain
     (#24893, `d5d8146012`);
   - 7z, the step's closing part, with D8's gate (#24880, `0091d845e2`; the D8 note).

   Step 7 closed on 2026-10-21 (record `6323222024`, whose table lists every part with its PR and merge
   commit). On every merge the line held: a fresh install boots, the 18.0.0 → HEAD upgrade harness
   passes, a v17 or pre-release database is refused until the ceremony, and walled postures boot.
3. **The D7 notes of 2026-10-19 that end "it has not shipped" describe stages 18.0.0 carries.** At the
   version commit `06cab4849a`, `sys_identity_email`, `sys_platform_setting_audit`, `sys_secret` and
   `sys_flow_credential` are each declared with `systemFields: { tenant: false }`, and declared
   webhooks are served deployment-wide from the registry (step 4). Those notes stand as the record of
   the rulings.
4. **What 18.0.0 fixed for its databases.** Every database it creates is birth-marked at
   `ORGANIZATION_OWNERSHIP_SHAPE_GENERATION` 1, with nullable tenant columns and `COALESCE` unique
   indexes. ⛔ No post-GA part bumps the generation, and 7a-2, 7b-0 and 7b-1+7b-2 are each held to
   such a database booting on their head with zero refusals and zero destructive drift (record
   `6291577585`). The pin is the upgrade harness's fixture-18.0.0 leg (#24911, `81e6edd463`), which
   held on every merge of step 7 (record `6323222024`). The ceremony, which it does not
   require, tightens its tenant columns (D1).

Items 1 to 3 of the scope note below are read against items 1 and 4 here. The walled half of stage 8b
and the walled lift shipped in 18.0.0, so the walled postures are not refused at the boot path. A
database 18.0.0 created is certified at birth and needs no upgrade path.

**Scope note (2026-10-19, ruling records `6259899486` and `6261853191` on #15194).** ⛔ It changes no
decision of this record and sits beside the release-scope note above.

1. **The sprint** (record `6259899486`; 「不需要压缩到 3000内，你推送给我我会尽快审批」「并发上限 可以放宽」
   「按照你的建议继续」). Stage 8b lifts the system-insert exemption under `single` only in 18.0. Under a
   walled posture the exemption stands in 18.0, and the walled half lands in 18.x.
2. **Databases.** A database an 18.0 install creates takes the same 18.x upgrade path as a v17 one.
3. **Where the walled refusal stands.** It covers the `os` boot path only: `os serve`, and through it
   `os dev` and `os start`. The one-shot `os` kernel boots (the `os migrate` family, `os verify`,
   `os secret`, `os storage`) and embedded hosts (`createStandaloneStack`, `@objectstack/adapter-hono`)
   are not refused, and none of them is a supported walled deployment in 18.0.
4. **Docs are off the release gate** (record `6261853191`; 「文档可以延后」「或者并行处理，不要影响我发版本」).
   C11 (#15214) runs in parallel to 18.0 and never holds it.

---

## 3. Non-goals

- **Changing what a tenant can see or do.** Declared items remain visible to every organization (they
  are code); organizations keep creating their own items and cloning declared ones. Only the
  mechanism moves.
- **Editing a managed definition.** No mechanism in this record edits managed content; customization is
  environment-level state beside it (D6). Per-organization customization of any kind stays closed.
- **A platform organization** in any form (§1.5, §5).
- **Group-level shared business rows** (D12; ADR-0105 D10 withdrawn, not deferred).
- **better-auth-managed tables** — no tenant column; untouched.
- **Reaping data.** The only deletion is D10 fate 2, mirrors re-derivable from code.
- **cloud's environment- and invoice-anchored scope rules** — they stay; only ownership changes.

---

## 4. Consequences

**What becomes true.**

- A forgotten stamp is a refused write (D9) and then a constraint violation (D1); the cloud#1239
  class is closed structurally.
- Nothing is seeded, per tenant or otherwise; a fresh deployment's catalog tables are empty; upgrades
  need no reconciliation pass and leave no residue; a removed declaration fails loudly instead of
  granting from a zombie mirror (D4).
- The two doctrines of §1.4 collapse into one (registry-authoritative, rows only when authored).
- One predicate in one place (D8); ADR-0120 D3's NULL-safe uniqueness becomes plain per-organization
  uniqueness; #14547's class (a service open-coding the strict equality and losing seeded rows) has
  nothing left to lose.
- #13564's three options are all moot: the arm is retired with its reason, not narrowed.

**What it costs.**

- **Reference columns move from id to name** (D4): `sys_user_position`, `sys_user_permission_set`,
  sharing recipients, grants — a schema migration with an id→name rewrite over existing rows, and the
  verified rewrite is the precondition of D10 fate 2.
- **One new authoring key** (D3): `PositionSchema.permissionSets` — the binding had no declared vocabulary;
  every existing `sys_position_permission_set` row is migrated into the position definitions it binds
  (environment metadata under `single`; under a wall the residue is reported per organization, D10).
- **The v18 upgrade is a manual operator ceremony** (D10): plan → backup → apply → post-check, per-table
  gate, resumable; a v18 runtime refuses to boot until it has run. Every self-hoster and every cloud
  environment pays one operator session; the price of not paying it silently at boot.
- **Four catalog objects retire** (D3/D13): `sys_position`, `sys_permission_set`,
  `sys_position_permission_set`, `sys_capability`. Every reader of those tables — authorization
  resolution, hierarchy security, delegated admin, sharing recipients, the Setup pages — moves to the
  registry. The read-side ledger counted the tenant-threaded readers; the bare-context readers are the
  larger population and are enumerated by C2.
- **Setup changes shape** (D7): its catalog pages become registry views (editors under `single`,
  read-only under a wall); its assignment pages stay data pages. No server-side merge is built.
  ⚠️ **Parity is an acceptance criterion, not a hope**: the permission-set page keeps its list views,
  filters, the object × CRUD / field-level matrix editor and the active/inactive switch (the `active`
  row state moves into the environment-authored definition's lifecycle, since there is no row). A JSON
  textarea in place of the matrix editor fails C9.
- **Tenants of a shared-DB deployment lose catalog authoring** they nominally have today (creating a
  position or set in Setup). They keep assignment. A tenant that needs its own catalog gets its own
  environment.
- **Organization-level template editing is unavailable** (D6); existing customized template rows
  need a ruling (§6 Q1). Studio-authored and template-installed templates remain editable in Studio.
- **Deployment-level settings leave `sys_setting`** (D7): configuration or a tenant-less object.
- **`sys_metadata` loses its organization column and ADR-0005's per-organization overlay axis is
  retired** (D6): org-scoped writes of the five tier-A types are refused; the identity pin, the layered
  read in `metadata-protocol` (`getMetaItem`), `meta-write-org-scope.ts`, the ADR-0094 write-through and
  `sys-metadata-repository.ts` all simplify. A live feature is switched off; the maintainer confirms it
  in §6 Q6.
- **Managed definitions are sealed; ADR-0126's regimes stand at environment scope** (D6): the
  unreleased disable/clone machinery ships in 17.3 with its reserved organization column dropped (C0).
- **The template install mode is new work** (D6): a manifest declaration of permitted modes, a
  one-time importer into the environment ledger, and the posture refusal on `group` / `isolated`.
- Tests pinning NULL semantics and seeded rows are rewritten (`deal_p1`, `sql-driver-tenant-scope`,
  `memory-tenancy-guard`, `rule-criteria-org-scope`, `per-organization-catalog`,
  `bootstrap-declared-email-templates`, cloud's `unscoped-control-plane-tenant-wall`).

**Risks.**

- A writer defaulting a missing organization to *something* to silence a refusal. D9 forbids it; the
  boot report shows the pile reforming.
- A name reference outliving its declaration. D4 fails closed and reports; the report is the control.
- The Default Organization bootstrap failing under `single`. D3 makes it a boot error.
- A surface quietly re-introducing a merged, paged list of two sources. D7 names the pattern and
  refuses it; the objectui card carries the rule.

---

## 5. Alternatives considered

| Alternative | Why not |
|---|---|
| **Keep the arm; per-object scope rules above the driver** (#13564 option a) | Keeps NULL's double meaning; every new writer inherits fail-open; repairs are per table after a measurement. Rejected by the maintainer in terms. |
| **Narrow the arm to declared-global objects / switch on posture** (options b, c) | Keeps two predicates and NULL's meaning under `single`; blanks #12699 objects or revokes pre-fix grants silently; would have kept the arm on cloud#1239's degraded posture. |
| **A platform organization owning deployment-level rows** (this record's first draft) | Gives NULL a new name instead of removing it; keeps every mixed table mixed; adds an organization every enumerator special-cases; puts business editing behind platform standing. The maintainer's model removes the need. |
| **Per-organization seeded read-only mirrors of the declared catalog** (today under a wall; Salesforce-style managed components) | Copies immutable code into N tables to be read back; needs boot reconciliation, residue guards and provenance columns; is exactly the "既然不让改，又每个租户 seed 一遍" the maintainer rejected. |
| **Read-time overlay of code and database metadata for the same item** (the maintainer's prior platform; ADR-0005's mechanism) | Field-level precedence ambiguity, silent drift on upgrade, no way to delete a code item from the database, merged lists that re-implement search/sort/paging. D4 avoids it by keeping the sets disjoint and unioned by name; D7 avoids it by never merging lists server-side. |
| **A string sentinel (`__global__`) as owner** | Breaks the FK to `sys_organization`; every layer special-cases it forever (ADR-0120 D3's COALESCE is the running cost). |
| **Declare a legitimately org-less write per call** (#13636 option B, draft PR #14923) | Makes NULL a *declared* state instead of removing it; every future writer of a conditionally-scoped object must know to declare; the column stays nullable, so the constraint D1 wants can never land. Superseded by taking the column off the objects whose rows are legitimately org-less (§1.6). |
| **An organization-level catalog beside the environment one** (this record's second draft: tenant-created positions and sets as org-owned rows, pickers unioning registry and rows) | Two sources at selection time, a uniqueness check spanning both, a resolution order — three costs paid so that a tenant of a shared-DB deployment can define its own roles, a need no customer has stated. Deferred: if it arrives, it returns as an org-owned catalog object (the same shape), never as rows in a nullable-column table. |
| **Position → permission-set binding as an organization-level assignment table** (each plant composes roles from the environment's sets) | A position name is the public vocabulary approvals, sharing rules, reports and audits reference; per-plant rebinding gives one name N meanings, lets a plant admin silently widen a shared role for every holder in the plant, and puts a managed package's shipped bindings in conflict with the plant's. SAP master/derived roles, Salesforce permission-set groups (org = environment) and 集团统管 all keep role content central. Exceptions are expressed by assigning a set to a person, not by redefining the role. Rejected 2026-09-04. |
| **Seal managed content completely — no overlay, no disable, no clone** (this record's third draft, 「先完全封死」) | A standard package's customer could then change nothing without a vendor release or a template install that forfeits upgrades — not even switch off an unwanted automation. The standard-package scenario (install HotCRM, customize to the business, keep upgrading) is the product; sealing *definitions* while keeping environment-level *choices* — which view, which switch, which clone — is what managed packages mean everywhere. Rejected 2026-09-04 (「所以 ADR-0126 不能简单的关掉」「同意」). |

---

## 6. Open questions for the maintainer's merge decision

Four of the five questions this draft carried were **accepted as proposed** on 2026-09-04 (「接受你的建议」)
and are now part of the decisions: the `single`-posture first-user grant row is owned by the Default
Organization (D5); the package **declares** the install modes it permits (`installModes`, default
`['managed']`), the installer picks one, and a shared-DB multi-tenant deployment refuses `unmanaged`
whatever the package permits (D6); deployment-level settings go to configuration, with a tenant-less
object only for values an operator must change without a restart (D7); ADR-0005's per-organization
overlay axis is retired (D6). One remains:

1. **Existing customized template rows** (D10): keep readable as the Default Organization's overrides
   (builds the read half of a copy-on-write door now), or accept the loss under the startup posture
   with a release note? Depends on whether any deployment relies on the feature — this record cannot
   see that; the maintainer rules it when the C4 card is cut.

   **Ruled 2026-10-06: C** ([#22005](https://github.com/objectstack-ai/objectstack/issues/22005), ruling
   record `6020178017`, the maintainer's 「同意」). At the v18 upgrade the migration ceremony (C7) promotes
   every customer-edited email template to an environment-level Studio template — both populations: the
   `sys_email_template` rows stamped `customized: true`, and the organization-scoped `email_template`
   overlays Studio saved under `single`. Under `single` the meaning is unchanged; on a deployment with more
   than one organization a name conflict is listed in the plan and the operator chooses per row (D10 fate 4,
   never guessed). After a verified promotion the customized rows are mirrors (D10 fate 2) and the row table
   retires under D13 with an ADR-0087 entry. Not taken: A (a kept `(organization, name, locale)` resolution,
   the door D6 closed) and B (deleting customer rows, which D10 does not sanction). Email templates only:
   notification templates have no metadata type, so their seed retires and no type is added. C4's retirement
   list is rewritten for "promote to environment level" and gains `bootstrapEffectiveEmailTemplates` /
   `EffectiveEmailTemplateSources`.


## 7. Verification notes

**`sys_view_definition` (2026-09-04, maintainer: 「现在就核实」).** Read across three repositories: the
framework holds the declaration, two runtime index migrations, a CLI migration allowlist entry, the
registry name and a runbook for migrating overlay views *into* it — and **no writer or reader of its rows**;
`objectui` `origin/main` has **zero** references and `git log -S sys_view_definition` is empty across its
history (its runtime-view CRUD writes the ADR-0005 `view` overlay via `client.meta.saveItem`; per-user
scope is recorded there as "a parked platform-side v18 direction"); cloud references it only in
`control-plane-permissions.ts` and the platform-global list. Verdict: not a projection — an ADR-0017 store
whose consumer never landed; retired under D13. The read-side ledger's "no direct read call site" was the
same fact seen from one repository.

**The post-17.2 audit (2026-09-04, maintainer: 「查 17.2 之后的修改就可以」).** Every merged change between the
17.2.0 tag (2026-08-23) and `origin/main` touching organization ownership was read, with a mechanical
scan of the unreleased diff for newly added NULL-tolerant reads (`organization_id: null`, `IS NULL`,
`orWhereNull`, `$or … null`); the scan's positive control is that it found the ADR-0126 machinery.
Verdicts: **fix before 17.3** — the ADR-0126 machinery (#12185, #12190, #12296, #12348, #12419, framework
half of #12491) ships with its reserved organization column dropped (card #15024, re-scoped from a revert
after the standard-package reversal); **revert before 17.3** — the NULL-inclusive business-unit screen added
by #14949 (its strict member screen stays; card #15030); **ship in 17.3, retire in v18 as
machinery** — the #13491 ledger (#13635, #13584), per-organization catalog resolution (#13818),
seed-ownership batching (#14718, #14687), ADR-0120 D3's COALESCE shadow (#13016), the capability lookup
batching (#11537), the deployment platform-global declaration (#12704); **consistent, keep** — every
stamp-and-backfill repair (#12929, #13180, #13527, #13572, #13565, #14726) and #14635, #13685, #14129;
**closed unmerged** — PR #14923. Pre-17.2 behaviour (Choice 4A's NULL grant row, the legacy grant anchor,
#10103 Option C, ADR-0005 overlays) is out of the audit's scope and moves in v18 — **except the legacy
anchor's walled half and its deprecation pointer, which moved to the 17.x line on 2026-09-16** (see the
Amendment at the end); Choice 4A's NULL grant row itself is unaffected and still moves in v18 (C3).

- The issue body of #13564 cites the arm by a bare line number (7320) that had drifted by ~4,600 lines
  before the first census read it; on `origin/main` `2514d49f3` the
  arms are inside `applyTenantScope` (~12016–12066) and there are **two**. This record cites symbols.
- `ensure-default-organization.ts` cites "cloud ADR-0081 D1" for the Default Organization; in this
  repository `docs/adr/0081` is the trusted React page tier — the "0081" is cloud's numbering, and the
  record is **cloud ADR-0081** (*Organization Management — Open Basics, Enterprise
  `@objectstack/organizations`*, Accepted 2026-07-09), identified 2026-09-04, so the citations now carry
  the qualifier rather than resolving here. The framework record is
  [ADR-0093](./0093-tenancy-mode-and-membership-lifecycle.md).
- `resolve-authz-context.ts` already resolves positions **by name** (`{ name: { $in: grants.positions } }`
  against `sys_position`); D4 changes where that lookup goes first, not what it is keyed on.
- `template-loader.ts` resolves by `(name, locale)`; a grep for `organization` / `tenant` in it returns
  nothing — templates are deployment-wide today, which is what makes "close the door" behaviour-neutral
  for every organization that never edited one.
- `driver-memory` and `driver-mongodb` carry tenancy **guards** keyed on `tenancy.enabled === true`,
  not a NULL-armed predicate; D8 holds every driver to the one computed predicate, and each driver's
  actual behaviour is measured by its card, not assumed here.

---

## 8. Execution plan (cards are cut from the merged record)

One epic tracks the family. C0 and #15030 land before 17.3; every other card is on the **v18** line (D14), in this order.

**Read with D14's execution-plan note (2026-10-10, #22619):** C2's remainder and C3 land as one cutover batch, C7 splits into C7a and C7b, and C12 leaves the v18.0 release-blocking set for the 18.x line; the rows below stand as written.

| # | Card | Decisions | Blocked by |
|---|---|---|---|
| C0 | Drop the reserved `organization_id` from `sys_metadata_activation` (`systemFields.tenant: false`) so 17.3 ships the activation ledger tenant-less | D6, D7, D14 | ADR merge; **before 17.3** |
| C1 | Default Organization load-bearing under `single` and created before application seed datasets load; the seed loader and `seed-tenancy-backfill` stamp every seed (the `sys_` / `cloud_` / `ai_` regexp exemption withdrawn — #14096, ruled 2026-09-04); `resolveSystemInsertOrganization` derives it, refuses elsewhere | D3, D9, D11 | ADR merge |
| C2 | Catalog resolution reads the registry; assignment tables reference by name (id→name columns + rewrite); dangling-name boot report; every reader of the four catalog tables enumerated and converted | D2, D3, D4 | ADR merge |
| C3 | Retire the seeders, the per-organization catalog machinery and the four catalog objects; `PositionSchema.permissionSets` added and `sys_position_permission_set` rows migrated into definitions; built-ins and audience anchors as declared metadata; Setup catalog creation = environment metadata write under `single`, refused under a wall; platform-admin grant row owned by the Default Organization | D2, D3, D5, D13 | C1, C2 |
| C4 | Templates: `sendTemplate` resolves the registry; seed and provenance stamp retired; door closed; customized-rows ruling applied | D6, D10 | ADR merge (+ §6 Q1) |
| C5 | `sys_metadata` family tenant-less (environment definitions, UI-editable by metadata authors); per-organization overlay axis retired (org-scoped writes of the five tier-A types refused); `sys_view_definition` and its two runtime index migrations retired as inert (ADR-0087 entry; ADR-0017 amended); ADR-0005 amended | D6, D7, D13 | C1 |
| C12 | Unmanaged install mode: manifest `installModes`, one-time import into the environment ledger with provenance, refusal on `group` / `isolated`, CLI + marketplace surfaces | D6 | C5 |
| C6 | Deployment-level state has no column: settings global rung leaves `sys_setting`; plumbing objects drop the column; #12699 declaration made total | D7 | ADR merge (+ §6 Q3) |
| C7 | Inventory + the manual migration ceremony (`os migrate` family: plan / apply / post-check, idempotent + resumable, per-table constraint gate) and the v18 boot refusal against an un-migrated database. First named fate-3 members (the #14096 census, ruled 2026-09-04): `sys_file`, `sys_upload_session`, `sys_approval_request`, `sys_approval_action`, `sys_approval_approver`, `sys_automation_run`, `sys_notification_delivery`, `sys_record_share` | D10 | C2, C3, C4, C5, C6 |
| C8 | One predicate; NOT NULL per cleared table; every-posture refusal; both arms and the ledger retired — protocol 18 | D1, D8, D9, D13, D14 | C7 |
| C9 | objectui: Setup catalog pages read the registry (editor under `single`, read-only under a wall); assignment pages stay data pages; pickers list the registry; Studio lists and edits environment metadata | D3, D7 | C2 |
| C10 | cloud: control plane and objectos-ee adopt the record (per-deployment no-column, backfill, tests) | D7, D8, D10 | C6, then C8 |
| C11 | Docs and card-family close-out (#13564, #11611, #10103 posture; #13636 superseded, PR #14923 closed unmerged) | — | C8, C10 |

⛔ Rules every card inherits: no card touches the driver's arms before C8; no writer ever defaults a
missing organization to anything but the derivable Default Organization; no deletion except D10
fate 2 after a verified rewrite; no surface builds a merged server-paged list of two sources;
`content/docs/releases/` is never edited in a code PR.

---

## 9. References

- Issues: [#13564](https://github.com/objectstack-ai/objectstack/issues/13564) ·
  [#10103](https://github.com/objectstack-ai/objectstack/issues/10103) ·
  [#13491](https://github.com/objectstack-ai/objectstack/issues/13491) ·
  [#2734](https://github.com/objectstack-ai/objectstack/issues/2734) ·
  [#12699](https://github.com/objectstack-ai/objectstack/issues/12699) ·
  [#14484](https://github.com/objectstack-ai/objectstack/issues/14484) ·
  [#14547](https://github.com/objectstack-ai/objectstack/issues/14547) ·
  [#11611](https://github.com/objectstack-ai/objectstack/issues/11611) ·
  [#13636](https://github.com/objectstack-ai/objectstack/issues/13636) (PR #14923) ·
  [#6190](https://github.com/objectstack-ai/objectstack/issues/6190) ·
  [#8844](https://github.com/objectstack-ai/objectstack/issues/8844) ·
  [#13514](https://github.com/objectstack-ai/objectstack/issues/13514) ·
  [#4509](https://github.com/objectstack-ai/objectstack/issues/4509) · cloud#1020 · cloud#1232 ·
  cloud#1239 · cloud#1257 · cloud#1663 · cloud#1664.
- Records: [ADR-0005](./0005-metadata-customization-overlay.md) ·
  [ADR-0049](./0049-no-unenforced-security-properties.md) · [ADR-0066](./0066-unified-authorization-model.md) ·
  [ADR-0078](./0078-no-silently-inert-metadata.md) · [ADR-0087](./0087-metadata-protocol-upgrade-contract.md) ·
  [ADR-0093](./0093-tenancy-mode-and-membership-lifecycle.md) · [ADR-0094](./0094-sys-permission-set-pure-projection.md) ·
  [ADR-0095](./0095-authz-kernel-tenant-layer-and-posture-ladder.md) ·
  [ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md) ·
  [ADR-0120](./0120-unique-scope-vocabulary-and-null-safe-tenant-uniqueness.md) ·
  [ADR-0123](./0123-no-active-organization-session-semantics.md) ·
  [ADR-0126](./0126-packaged-metadata-customization-model.md) · [ADR-0129](./0129-object-name-is-the-canonical-id.md).
- Code (framework, `origin/main` `2514d49f3`): `packages/drivers/driver-sql/src/sql-driver.ts`
  (`applyTenantScope`); `packages/objectql/src/engine.ts` (`buildDriverOptions`);
  `packages/objectql/src/tenancy/system-write-organization.ts`;
  `packages/objectql/src/tenancy/platform-object-tenancy.ts`;
  `packages/plugins/plugin-security/src/tenant-layer.ts`;
  `packages/plugins/plugin-security/src/per-organization-catalog.ts`;
  `packages/plugins/plugin-security/src/bootstrap-declared-permissions.ts`;
  `packages/plugins/plugin-security/src/bootstrap-declared-positions.ts`;
  `packages/plugins/plugin-security/src/bootstrap-builtin-positions.ts`;
  `packages/plugins/plugin-security/src/bootstrap-system-capabilities.ts`;
  `packages/plugins/plugin-security/src/bootstrap-platform-admin.ts`;
  `packages/plugins/plugin-security/src/permission-set-projection.ts`;
  `packages/plugins/plugin-security/src/packaged-permission-set-lock.ts`;
  `packages/plugins/plugin-auth/src/ensure-default-organization.ts`;
  `packages/core/src/security/resolve-authz-context.ts`;
  `packages/plugins/plugin-email/src/bootstrap-declared-email-templates.ts`;
  `packages/plugins/plugin-email/src/email-template-provenance.ts`;
  `packages/plugins/plugin-email/src/template-loader.ts`;
  `packages/metadata-core/src/meta-write-org-scope.ts`;
  `packages/spec/src/data/injected-system-columns.ts`; `scripts/check-tenant-chokepoint.mjs`.
  *Note (2026-10-14):* of the `plugin-security` files above, `bootstrap-declared-permissions.ts`,
  `bootstrap-declared-positions.ts`, `bootstrap-builtin-positions.ts` and
  `bootstrap-system-capabilities.ts` were deleted by #15204 stages 6a and 6b, and
  `permission-set-projection.ts` by stage 7a (#23368). The list is kept as measured at `2514d49f3`.
- Code (cloud, `main` `3856fbf7`): `packages/service-cloud/src/control-plane-platform-global.ts`;
  `packages/service-cloud/src/control-plane-org-scope-plugin.ts`;
  `packages/service-cloud/src/migrations/org-id-backfill.ts`;
  `apps/cloud/test/unscoped-control-plane-tenant-wall.test.ts`.

---

## Amendment (2026-09-17, #18413): the legacy-anchor retirement leaves D13 for the walled posture

**Authority.** Maintainer ruling, option **B** on
[#18336](https://github.com/objectstack-ai/objectstack/issues/18336), taken in session
`session_01LmoCFLwGkcAGefVf7jryEV` on 2026-09-16T09:54Z and recorded on that card. The option text the
maintainer selected, verbatim and untranslated:

> **B — #11663 设计说了算**
> 修订 ADR-0131 D13，把这两个符号从其退役清单里摘掉，本卡留在 17.x 线执行。

Recorded here under **Prime Directive #13** — reversing a recorded decision is itself a decision, and
it needs an amended record rather than a changeset that quietly does the opposite. This section is that
act. The record it amends stays **Accepted**; only the staging of one leg moves.

### What the ruling decided

1. **Between the two governance records that name these symbols, #11663's design governs** — for these
   symbols, and for nothing else. This record's D5 had claimed their retirement for D13; that claim is
   withdrawn.
2. **#18336 stays on the 17.x line.** It is not re-targeted to v18, and **#15193 does not gate it** —
   that gate binds this record's execution cards, and this leg is no longer one of them.
3. **`reportLegacyPlatformAdminGrant` and `resetLegacyPlatformAdminGrantReport` leave D13.**

### What the ruling did NOT decide — two standing constraints, verbatim and untranslated

The ruling was about which record governs two symbols. It touched neither of these, and both still bind:

> The rest of Choice 4A (#11974, 2026-08-25) stands: **retiring the walled write must not retire the
> `single` one**

(maintainer, 2026-09-08 — [#16682](https://github.com/objectstack-ai/objectstack/issues/16682) comment
`5587754690`)

> 比如临时启动的开发环境，我不可能去配置啊

(maintainer, 2026-09-16, the same session as the ruling — the zero-config constraint: a development
environment started for a moment cannot be asked to configure an administrator first)

⇒ **Mechanically: the retirement is walled-posture only.** The `single` posture keeps its zero-config
first-user promotion and keeps its grant row until [#11979](https://github.com/objectstack-ai/objectstack/issues/11979)
(Choice 4B) disposes of it. The all-postures reading is excluded twice over, once by each constraint.
It is also excluded by the code the leg retires: the deprecation pointer is already posture-keyed
(`postureEnforcesWall(resolveTenancyPosture())` at the §6b-config arm of
`packages/core/src/security/resolve-authz-context.ts`), so under `single` there is no pointer behaviour
to retire in the first place.

### The question this amendment CLOSES

This record's core rule is that NULL is not a state (D1). `single` keeps writing its grant row, and that
row's `organization` is NULL today — so dropping two symbols from D13 has to say what becomes of that
row, or the record is left self-contradictory. It says this:

> **Decision (2026-09-17, #18413).** The `single`-posture first-user grant row **still becomes owned by
> the Default Organization**. That is D5's own answer, accepted by the maintainer on 2026-09-04 (§6, one
> of the four open questions answered 「接受你的建议」), and the option-B ruling does not touch it. It
> still lands **on the v18 line, under C3** (§8), exactly where it was before this amendment. **Until C3
> lands, the row keeps the NULL organization it carries today** — the state D10's migration exists to
> clear — and D1's NOT NULL constraint still reaches that table only when D10 reports zero for it.

**Why no new ruling was needed to close it: the drop moves no row.** `reportLegacyPlatformAdminGrant` is
a once-per-process `warn` naming one holder and pointing at `OS_PLATFORM_OWNER_EMAIL`;
`resetLegacyPlatformAdminGrantReport` drops that latch for tests. Neither writes the grant row, neither
reads its `organization`, and neither participates in the derivation that confers `PLATFORM_ADMIN` —
that derivation is the unscoped-grant read at §6/§6b, which this amendment leaves exactly as it is. So
the 17.x retirement this amendment authorizes **adds no NULL row, removes none, and re-owns none**. The
NULL-ownership question is not created by the drop and is not answered by it; it is answered by D5, on
D5's own schedule.

### Reconciliation with D14

D14's 「⛔ No 17.x card … ships a half of this record」 gains exactly one named exception, written into
D14 itself. Two independent reasons, either sufficient:

1. **It is not a half of this record.** The ruling assigned the leg to #11663's design. Work this record
   no longer governs cannot be a half of it.
2. **It narrows no arm.** The arms D14 fences are the drivers' `orWhereNull` arms inside
   `applyTenantScope` (D8/D13, removed in the same major after C7, §8 C8). The walled legacy-anchor read
   and its pointer are neither of those, add no name column beside an id column, and move no row.

⛔ The exception is exhausted by that leg and those two symbols. Every other retirement in D13 keeps
D14's fence and stays gated on D10's zero-NULL report.

### Text changed by this amendment

- **Status line** — the `**Amended**` note above.
- **D5** — the sentence 「`reportLegacyPlatformAdminGrant` and the legacy unscoped anchor retire with
  D13」 is replaced: the anchor retires with D13 for `single` only; the walled half and both symbols
  move to the 17.x line; `No NULL grant row is ever produced` is stated against the moment it becomes
  true (once C3 has landed), which is what it always meant and what the open question needed spelled out.
- **D14** — the named exception above.
- **§7** — the post-17.2 audit's 「moves in v18」 line gains the same exception; Choice 4A's NULL grant
  row itself is unaffected and still moves in v18.
- **D13's own retirement list is unchanged** — see the reading note below.
- **§8** — unchanged. C3 still carries 「platform-admin grant row owned by the Default Organization」
  against D5, on the v18 line.

### Reading note — where the symbols actually were

The card that cut this amendment reported that D13's list named both symbols. Measured on `origin/main`
`32be735e5`: **D13's own list names neither.** This record names `reportLegacyPlatformAdminGrant`
exactly **once**, in **D5**, in the sentence that assigns its retirement to D13, and names
`resetLegacyPlatformAdminGrantReport` **nowhere** (`grep -ro` over `docs/adr/`: 1 and 0; positive
control — the same grep over `packages/`: 15 and 17). The **assignment** is what the ruling reaches, so
this amendment edits D5, D14 and §7 and leaves D13's list as it stands. The substance of the card is
unaffected: before this amendment the retirement was D13's and therefore v18's; after it, it is
#11663's and 17.x's.

## Amendment (2026-10-16): the development exception, the telemetry sibling, and the legacy shipped-set seeds

**Authority.** Maintainer ruling, taken in a Claude Code session on 2026-10-16 after the v18 ceremony
refused to complete on two long-lived 17.x development databases (`hotcrm`'s and the showcase's). The
maintainer's words, verbatim and untranslated, in the order they were given:

> 平台的bug要修正啊，要不然客户的项目也启动不了。
>
> 我关注的尤其是开发环境的临时数据不能让客户很麻烦。
>
> 生产环境的数据又不能出问题，需要提示告警。

and the options the maintainer selected, verbatim: 「os dev 自动完成（推荐）」 for a v17-shape local
development database; 「自动当作种子副本」 for the shipped permission sets stored as `admin` rows;
「完整覆盖：每个对象在它所在的库里处理（推荐）」 for the `telemetry` sibling; 「migrate 命令加 --dev，开发启动的拒绝
提示带上它（推荐）」 for the ceremony's composition.

Recorded here under **Prime Directive #13**: D10 said **never an automatic boot step**, and this
amendment makes one exception to it. The record stays **Accepted**.

### What was measured

On both databases the ceremony stopped, in sequence, at:

1. `sys_scim_provider` — retired before the first census, its table left in place by ruling — had no
   inventory row, so the plan refused every database created before its retirement (fixed beside this
   amendment as an inventory row, fate 4).
2. A ceremony run from a shell boots unlike `os dev`: no development auth secret, so no security
   plugin, so the authored-conversion step could not resolve the shipped permission sets.
3. The eight shipped permission sets an install created before the 2026-08-15 seeder ruling stores as
   `managed_by: 'admin'` (the object's `defaultValue`) read as Setup-authored, and the step refused each
   one whose stored body differs from the shipped definition, prescribing a rename.
4. The lifecycle-classed objects a development boot keeps in the `telemetry` sibling (ADR-0057 §3.6)
   were never planned there: the boot refusal reads their columns in the sibling, the ceremony read only
   the primary, so a database could pass every step and still never boot; and copies of those tables a
   boot from before the sibling left in the primary blocked the column drops instead.

### What the ruling decided

1. **The development exception.** When the guard refuses the `serve --dev` child of `os dev`, the child
   says so to its parent and exits; `os dev` copies the database file and its `telemetry` sibling (each
   with `-wal` / `-shm`) into `<data dir>/backups/organization-ownership-<timestamp>/`, runs the ceremony
   — the read-only plan, then `--apply` of that plan — with `--dev`, and boots again only when every step
   finished. A blocked step ends `os dev` with the blocker, the copy's location and how to resume; it is
   attempted once per session. A database that is not a local SQLite file is not upgraded in place.
   `os serve` / `os start` keep item 5 exactly: the refusal, naming the ceremony.
2. **Warnings in production.** What the ceremony decides on the operator's behalf — the legacy seeds it
   adopts, the leftover copies it leaves alone — is a `warnings` list in the plan, printed by the plan and
   again by `--apply` before its first write, and kept in the apply report.
3. **The legacy shipped-set seeds are adopted.** A `sys_permission_set` row named as one of the security
   plugin's shipped sets and stored as `managed_by: 'admin'` is re-owned `platform` at the start of the
   authored-conversion step, so mirror deletion (D10 fate 2) takes it once every grant names its set and
   the shipped definition stands. plugin-security's own resync keeps skipping such rows; the ceremony is
   the one place they are re-owned, and its warning names each row and where the pre-upgrade copy is read.
4. **Each object in its own database.** The plan reads every database the deployment keeps objects in —
   the primary and the `telemetry` sibling — and plans each object where the booted engine routes it,
   its anchors read where theirs live; attribution writes and column drops land in that database. A
   table in a database its object no longer lives in, beside the one it does, is listed (`staleCopies`)
   and warned about, and no step touches it.
5. **`--dev` on the ceremony.** `os migrate organization-ownership --dev` composes as `os serve --dev`
   does (development auth secret, `.env*` files, the `telemetry` sibling) — the security plugin and the
   audit plugin included — and a development boot's refusal names the command with `--dev`.

### Text changed by this amendment

- **Status line** — the second `**Amended**` note.
- **D10** — the bold sentence and item 5 each name the exception.

