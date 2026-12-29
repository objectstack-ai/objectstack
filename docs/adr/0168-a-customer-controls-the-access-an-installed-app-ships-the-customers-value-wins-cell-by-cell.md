# ADR-0168: A customer has full control over the access an installed app ships — the customer's value wins cell by cell, stored as differences in the app's paired `.custom` package

**Status**: Proposed (2026-12-17) — draft. `docs/adr/**` is a Tier H governed surface: the maintainer's merge adopts this record. Until then every decision below is a proposal, except where it repeats a ruling. **This record declares; it implements nothing**: no schema, no code, no test, no changeset; its one edit outside `docs/adr/` is a pointer comment in the lock module's header. Each mechanism is a card of phase 2 of epic [#41276](https://github.com/objectstack-ai/objectstack/issues/41276) ([Implementation split](#implementation-split)). It **supersedes in part** ADR-0146 D6 (second rule) and D10, ADR-0086 D1's default-visibility row, ADR-0005's security row, ADR-0094 D5-R and ADR-0090's "never by subtraction" consequence, each clause quoted in the [Supersede table](#supersede-table), each record carrying the dated pointer.
**Amended 2026-12-20** by card [#42247](https://github.com/objectstack-ai/objectstack/issues/42247): the maintainer ruled twice on 2026-12-19, on [#42121](https://github.com/objectstack-ai/objectstack/issues/42121) (11:03Z, verbatim 「A」 of the seat's options A, B and C, ruling record [comment 7865852152](https://github.com/objectstack-ai/objectstack/issues/42121#issuecomment-7865852152)) that the adjustment of an installed app's permission set is written only through the Setup adjustment door, and on [#41987](https://github.com/objectstack-ai/objectstack/issues/41987) (decision-card answer, 13:02Z, verbatim 「岗位也只在设置改」, ruling record [comment 7867516071](https://github.com/objectstack-ai/objectstack/issues/41987#issuecomment-7867516071)) that the adjustment of an app's position is too. [D3](#d3)'s "Export and history" bullet and the "At save" bullets of [D3.2](#d3-2) and [D3.3](#d3-3) each gain one sentence, marked with this date, that limits the bullet to what the two changes carrying out those rulings ship: PR [#42220](https://github.com/objectstack-ai/objectstack/pull/42220) (`cb8da87e7d`) for `permission_extension` and PR [#42294](https://github.com/objectstack-ai/objectstack/pull/42294) (`91337af2de`) for `position_extension`. Nothing else changes, and no sentence is reworded.
**Amended 2026-12-22**: three dated notes state the rules as merged on `main`. The note under [D3.3](#d3-3) says which cells a save stores, keeps and takes out (PR [#42682](https://github.com/objectstack-ai/objectstack/pull/42682), `ca6b61bc0c`). The note under [D4.7](#d4-7), with the one under [Consequences](#consequences) R3, says that a set whose adjustment cannot be read keeps what it denies (PR [#42713](https://github.com/objectstack-ai/objectstack/pull/42713), `8b4251f1e2`, which carries out the maintainer's ruling of 2026-12-21), and that the default visibility in an object row is judged on its own (PR [#42694](https://github.com/objectstack-ai/objectstack/pull/42694), `808781b763`). No decision changes, and no existing sentence is reworded.
**Amended 2026-12-23**: one dated note under [D4.7](#d4-7) states, as merged on `main`, whose assignment writes the delegated-administration gate refuses while the adjustment of a position cannot be read (PR [#43504](https://github.com/objectstack-ai/objectstack/pull/43504), `6e512c9f3b`). No decision changes, and no existing sentence is reworded.
**Amended 2026-12-26** by card [#40588](https://github.com/objectstack-ai/objectstack/issues/40588): one dated note under [D3.3](#d3-3) adds `allowDeleteOwn`, a person's delete of the records they own, to the operation bits a customer adjusts on an installed app's permission set (built by PR [#45782](https://github.com/objectstack-ai/objectstack/pull/45782), `8d116fc283`). [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D5, note of 2026-12-24, declares the bit and names this note. No decision changes, and no existing sentence is reworded.
**Amended 2026-12-27** by the group topic [#43915](https://github.com/objectstack-ai/objectstack/issues/43915), ruling record [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706): the default visibility gains "own company" on each of its two answers, who reads and who changes. One dated note under [D3.1](#d3-1) says what is ruled, what is a reading and what is proposed; that the pair is stored as one value, which is three more stored values, is proposed there. It has not landed: it lands with [#46270](https://github.com/objectstack-ai/objectstack/issues/46270), and until then the code is as the original text says. Read with that note the three places that speak of the key's three values: [D3.1](#d3-1)'s Key bullet, the `object_extension` row of [D4.7](#d4-7)'s table, and D4.7's note of 2026-12-22. [D5](#d5) is unchanged: a detail takes no default visibility of its own. No existing sentence is reworded.
**Amended 2026-12-29** by card [#46240](https://github.com/objectstack-ai/objectstack/issues/46240): one dated note under [D3.1](#d3-1) says that "own company" has landed. No decision changes, and no existing sentence is reworded.

- **Date**: 2026-12-17
- **Card**: [#41793](https://github.com/objectstack-ai/objectstack/issues/41793) (p1), the gate card of phase 2 of epic #41276: every other phase-2 card but #41805 is blocked by it.
- **Decided by**: the maintainer, 2026-12-17, verbatim and untranslated as card #41793 records them:
  - 「对于客户安装的软件包，其中的对象权限客户应该有完全的控制全」
  - 「不应该存在 合并规则取『较窄者』，客户自定义的，就应该以客户为准」 — it applies to widening and to tightening.
  - 「同名覆盖（原 O6）客户更好理解吧。你说的都是技术问题。」 — the experience is same-name and in place, marked 已调整, with restore.
  - 「包括岗位和权限集的自定义」 and 「需要考虑评估全场景的业务需求」
  - on the seven decisions of the design's §7: 「按建议定，改效果图，不考虑二期」 — all seven taken as recommended ([D4](#d4)).
- **Supersedes**: the epic's rulings of 2026-12-14 "positions overridden whole" and "object default visibility tighten-only", and the 「定制」 whole-override storage, as card #41793 states.
- **Leaves unchanged**: ADR-0146's declared override and its "Which types" list (no same-name whole item of `permission`, `position` or `capability` is admitted); ADR-0146 D10's "extended, never replaced" and its `__c` and display-whitelist rules; the lock on whole-set saves of a packaged set (`packages/plugins/plugin-security/src/packaged-permission-set-lock.ts`); ADR-0090's union of the sets a principal holds; ADR-0090 D12's delegated administration and its allowlist; the organization customization package as the home of what a customer creates.
- **Inputs**: the design `phase2-customization-design.md` on the evidence branch `evidence/positions-access-redesign` at commit `f6c86c20613e1617e071ff3af422929893404935` (§1.1, §2, §2.1, §3, §3.1, §6.1, §7), written against `main` at `67aaba9469`. The tree was read again, and the three [Measurements](#measurements) run, on `main` at `fc4dffa9`.
- **Consumers**: `@objectstack/spec` (one key on the object extension, two new extension types); `@objectstack/objectql` (the registry fold); `@objectstack/core` (the security catalog read); `@objectstack/metadata-protocol` (the judge at save, draft promotion and install); `@objectstack/plugin-security` (the save doors, the floor, explain, the upgrade report, the delegated-administration gate); `@objectstack/plugin-sharing` (the rule reconcile after a default-visibility change); the Setup pages of `ui/`.

---

## TL;DR

1. An administrator opens a position, a permission set or an object's default visibility that an **installed app** ships, changes it **in place under its own name**, and sees it marked 已调整 with a way back to the app's default.
2. What is stored is **only what the customer changed**: a difference item in the app's paired `.custom` package. Three shapes carry it: the object extension (one new key, `sharingModel`), `position_extension` and `permission_extension` ([D3](#d3)).
3. The effective value is composed at read, **cell by cell**: a cell the customer wrote is the customer's value, never compared with the app's and never narrowed; a cell the customer did not write is the app's current value and follows upgrades ([D2](#d2)).
4. Widening is confirmed and audited, not refused. The platform keeps a floor of **exactly five refusals** ([D5](#d5)).
5. A vendor's upgrade never rewrites a customer's cell. Where the vendor tightened a cell the customer had widened, the customer's value stays in force and four places report it ([Consequences](#consequences), R2).

## Context

### What the records said before this one

- ADR-0146 D6: permission sets, positions and capabilities "are not overridable"; the base's sets are "read-only and switchable through the ledger".
- ADR-0146 D10: an object is extended, never replaced, and the pair's extension writes fields, display patches and three arrangement keys (`packages/spec/src/data/field-customization.ts#CUSTOM_ARRANGEMENT_KEYS`). No key of it reaches access.
- ADR-0086 D1: for an object's default visibility "the environment can only make it *stricter*".
- ADR-0005: for the security types "overlays would create silent privilege drift".
- ADR-0094 D5-R: for a packaged set the supported channel is "edit the package and re-publish".
- ADR-0090, Consequences: restriction is done "by *not granting* (additive model), never by authoring 'subtraction sets'".
- The ruling of 2026-08-24, recorded in the header of `packages/plugins/plugin-security/src/packaged-permission-set-lock.ts`: lock the base, clone to customize. That header names an explicit in-place layer (badge, customization list, difference against the base, revert, upgrade report) as "the mature direction if customer pull for in-place customization ever appears". [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) restates the ruling in two places, §1.3 and D3.

The rulings of 2026-12-17 are that pull. **The in-place layer that header names as the mature direction is now the model.**

### What exists, as read

The design corrected five points of the proposal that preceded it. Each is a fact about the tree, re-read at `fc4dffa9`:

| | Fact | Where |
|---|---|---|
| A | The object extension is a closed shape with no default-visibility key, so the key is new, and it is written by the paired package only, as the arrangement keys are. | `packages/spec/src/data/object.zod.ts#ObjectExtensionSchema`; `packages/metadata-protocol/src/protocol-extension-arrangement.ts#judgeExtensionArrangement` |
| B | The tighten-only gate (R1, `owd_widening_forbidden`) is registered for whole `object` saves only. An extension never passes it. What this record supersedes is the principle and the gate's sentence, not a piece of blocking code. | `packages/plugins/plugin-security/src/object-posture-gate.ts#registerObjectPostureGate` |
| C | Six texts hold the superseded principle, not three. | [Supersede table](#supersede-table); ADR-0131 also restates the 2026-08-24 ruling, in two places |
| D | A set name on a position is resolved from the package that declares the position. A composed position that replaced the definition object would be read as the environment's reference, and where a name repeats the app's own sets would stop resolving. | `packages/core/src/security/security-catalog.ts#createSecurityCatalogReader`; pinned by `packages/qa/dogfood/test/position-in-package-binds-outside-sets-38149.dogfood.test.ts` |
| E | A shape's spec lands with its enforcement, never ahead of it (ADR-0049, ADR-0078). | [Implementation split](#implementation-split) |

## Decision

### D1 — The model: the app's value plus the customer's difference is the effective value {#d1}

| The app package (the vendor's, read-only) | The paired `.custom` package (the customer's) | The effective value (composed at each read) |
|---|---|---|
| `object` — its default visibility | `object_extension` — `sharingModel` | what the engine serves as the object's schema |
| `position` — its permission sets | `position_extension` — sets added, sets removed | what the security catalog answers for the position |
| `permission` — every cell of the set | `permission_extension` — only the cells the customer changed | what the security catalog answers for the set: per cell, the difference where there is one, the app's value where there is none |

An upgrade replaces the left column only. It does not touch the middle column. The right column is computed at every read.

The pair is the one ADR-0146 D3 names (`packages/spec/src/kernel/customization-package.ts#customizationPackageId`): `com.example.crm.custom` for `com.example.crm`.

### D2 — What "the customer's value wins" means for one cell {#d2}

A **cell** is the smallest unit: one operation on one object (account × export), one field's readable or editable, one feature permission, one object's record scope, one permission set on one position, one object's default visibility.

| Case | Effective value | At an upgrade |
|---|---|---|
| The customer did not write the cell | the app's current value | it follows the app: a vendor's tightening arrives, and so do the objects, fields and sets the vendor adds |
| The customer wrote the cell (tighter or wider, the same) | the customer's value, never compared with the app's and never narrowed | whatever the app does to that cell has no effect; the upgrade notice lists "the app changed this, your setting is still in force" with a one-click adopt |
| The customer sets the cell back to the app's current value | as if never written: the server removes the cell from the difference at save | it follows upgrades again |
| The customer restores the app default (one cell or all) | the app's current value | it follows upgrades |

Three consequences, all intended:

1. **A difference is normalised at save and never cleaned up at an upgrade.** If the customer turned a cell off and the vendor later turns it off too, the cell stays in the difference. Otherwise the customer's decision would lapse without notice when a later version turns it on again.
2. **There is no state "pinned at a value equal to the default".** A cell cannot be held at its present value against future versions while that value equals the app's.
3. **An unreadable difference never falls back to the app's default.** Falling back could widen. What is served instead is the closed value of the shape, and the failure is reported. For a permission set that is decided: it grants nothing ([D4](#d4) decision 7). For the other two shapes this record proposes the same rule: a position distributes no set, and an object is served `private` ([D4.7](#d4-7); [Consequences](#consequences), R3).

### D3 — Three stored shapes and the rules they share {#d3}

The rules common to the three:

- **Who writes.** Only the app's paired `.custom` package. Another package, or another `.custom` package, is refused at the save, at draft promotion and at install. A row that reaches the registry past those doors is skipped at the fold and named in the boot log. This is what the arrangement keys do today (`packages/metadata-protocol/src/protocol-extension-arrangement.ts#judgeExtensionArrangement`). Such a row is not the customer's difference, so leaving it out is not the fall-back that [D2](#d2)'s third consequence rules out. The pair's own row that cannot be read is the case of [D4.7](#d4-7).
- **Where.** One `sys_metadata` row per package per target: `package_id` is the pair, the row's name is the target's name. This is what the object extension does today (`packages/metadata-protocol/src/protocol-object-extension-item.ts#OBJECT_EXTENSION_TYPE`).
- **Restore.** Deleting the row, or deleting a key of it. There is no separate restore mechanism.
- **Who operates.** A holder of the metadata-management permission. A delegated administrator does not.
- **`basedOn`.** Where a row records it, it is the app's version at the write. It is advice for the upgrade notice only and gates nothing, as ADR-0146 D2 already reads it.
- **Export and history.** A difference is an item of the pair, so `os package export` carries it with the pair (`packages/cli/src/commands/package/export.ts`), and each save leaves a version in `sys_metadata_history` (`packages/metadata-core/src/objects/sys-metadata-history.object.ts`). For `position_extension` and `permission_extension` the export carries the row, and the pair install (`POST /api/v1/marketplace/install-local`) refuses a pair that carries one (`packages/cloud-connection/src/marketplace-install-local-customization-pair.ts#planCustomizationPairInstall`) (added 2026-12-20).

The normative examples, as stored:

```ts
// object_extension in com.example.crm.custom, row name crm_opportunity (S3)
{ extend: 'crm_opportunity', sharingModel: 'private' }

// position_extension in com.example.crm.custom, row name crm_sales_rep (S10)
{ extend: 'crm_sales_rep', basedOn: '4.0.0',
  addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }] }

// permission_extension in com.example.crm.custom, row name crm_sales_user (S15)
{ extend: 'crm_sales_user', package: 'com.example.crm', basedOn: '4.0.0',
  objects: { crm_account: { allowExport: false } } }
```

The effective result of each: a cell the customer wrote is the customer's value, never compared with the app's and never narrowed; a cell the customer did not write is the app's current value and follows upgrades. So `crm_opportunity` is private whatever the app declares; `crm_sales_rep` distributes the app's sets, in the app's order, and then `showcase_contributor`; `crm_sales_user` cannot export accounts, and every other cell of it is the app's.

#### D3.1 — The object extension gains `sharingModel` {#d3-1}

- **Key.** `sharingModel`, one of `private`, `public_read`, `public_read_write`. `controlled_by_parent` is not a value of it.
- **At save.** A value equal to the app's is removed, and a row left empty is deleted. A wider value is admitted when the request carries a confirmation, and the save is audited. The refusals are [D5](#d5)'s rows 2, 3 and 4.
- **Written key by key.** The row may already hold the customer's `__c` fields and arrangement from Studio. Setup changes this one key through a door that writes the key alone, in the published row and in a pending draft of it, and publishes no one else's draft ([Consequences](#consequences), R10).
- **Composed at the registry fold, by role**: only the pair's value is applied, beside the arrangement keys (`packages/objectql/src/registry-object-registration.ts#foldExtendersOntoDefinition`, `packages/objectql/src/registry-custom-arrangement.ts#applyCustomArrangement`). It is not a scalar of the priority merge (`packages/objectql/src/registry.ts#mergeObjectDefinitions`), where any extending package would win by priority ([Consequences](#consequences), R9). A disabled pair's extensions are already left out of the fold.
- **Readers.** Every reader takes the folded object from the engine, so it reads the effective value: the sharing service's read and write decisions (`packages/plugins/plugin-sharing/src/sharing-service.ts#effectiveSharingModel`), explain, the record-share cascade, the security plugin's per-object cache (cleared by the metadata change signal, `packages/plugins/plugin-security/src/metadata-change-invalidation.ts`) and the access overview. The build-time checks read the app's source, which is right: they judge the vendor's package.
- **After a save.** The object's sharing-rule grants are reconciled ([Measurements](#m1)).

> **Note (2026-12-27, group topic [#43915](https://github.com/objectstack-ai/objectstack/issues/43915), ruling record [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706)): "own company" on both answers.** Not landed; it lands with [#46270](https://github.com/objectstack-ai/objectstack/issues/46270). The maintainer's words: 「如果换一种方式，改为在对象或者权限集上申明共享给本公司呢」. Each sentence below that sets a rule is one of three kinds: the record's content, unmarked; a *reading*, which follows from the record or from today's code alone; *proposed*, which is everything else. All three wait for the approval of the pull request that carries this note.
>
> - **Two choices.** A default visibility is two answers, who reads and who changes, each of owner, own company, everyone. Setup asks them as two choices, "who can see" and "who can change". The maintainer's words, 2026-12-27 13:31Z (ruling record [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706)): 「为什么加三档，加上本公司可看，本公司可改两档不就够了吗」. So what an administrator gets is one more option on each choice.
> - **A detail takes none.** [D5](#d5)'s row 3 stands: an object its app declares `controlled_by_parent` follows its master and has no default visibility of its own, in Setup as elsewhere. An app whose documents must be apart by company does not declare them `controlled_by_parent`; they are then owned objects, and this note applies to them ([ADR-0117](./0117-owning-business-unit-record-stamp.md) D7, note of this date).
> - **"Changes" is update only** (*reading*). Delete is not opened by a default: it stays with the owner, a write depth and Modify All, as on `public_read_write` today (ruling record `7288570890`, `packages/plugins/plugin-sharing/src/sharing-service.ts#ownershipDecidesDeleteOnOpenWrites`). Transfer is not opened either.
> - **Refused**, at parse and at save (*reading*: it follows from where the column exists): a company value on an object that does not carry the `owning_company_id` column (`packages/objectql/src/owning-company-stamp.ts#carriesOwningCompany`). An object without an owner field is one, and is [D5](#d5)'s row 4 already. An object that declares an owner field of its own and gets no company column is the case this adds. It is a value the object cannot hold, refused in an app's own source in the same way, so it is not a sixth refusal of [D5](#d5).
> - **Write is never wider than read** (*proposed*). Setup does not offer a write wider than the read.
> - **Key** (*proposed*). What is stored is one value for the pair, so the key takes six values, the three of today among them. The new three: `company_read` (own company reads, the owner changes), `company_read_write` (own company reads and changes), `public_read_company_write` (everyone reads, own company changes).
> - **Fewer than two companies** (*proposed* in [ADR-0117](./0117-owning-business-unit-record-stamp.md) D6, note of this date, which also says who is in a company). "Own company" reads as "everyone" while the organization has fewer than two counted companies.
> - **One place splits a value** (*proposed*). A function in `@objectstack/spec` answers three things for a value: the bucket the sharing service works with today (`private`, `read`, `public`), whether own company is added for read, and whether it is added for write. `company_read` is `private` plus read; `company_read_write` is `private` plus read and write; `public_read_company_write` is `read` plus write. Every reader of `sharingModel` asks this function and none compares the literal, and a test pins the list of readers. A value the function does not know stays `private`, as today (`packages/plugins/plugin-sharing/src/sharing-service.ts#effectiveSharingModel`).
> - **Width is judged for read and for write apart** (*proposed*). "Wider" is no longer one line of three steps (`packages/spec/src/data/field-customization.ts#CUSTOM_SHARING_MODELS`): a value is wider than another when it widens read or widens write. Each gate keeps the two values it compares today. "At save" compares the new value with the app's, not with the stored one (`packages/runtime/src/domains/object-default-visibility.ts#widthOf`). The upgrade notice compares the customer's stored value with the app's (`packages/core/src/security/access-adjustment-findings.ts#SHARING_RANK`). The Console's dialog compares the chosen value with the served one and with the app's, and a restore the app's with the served one (`ui/packages/app-shell/src/views/setup/accessOverview/accessOverviewModel.ts#isWidening`). Where the app's value is `public_read`, `company_read_write` narrows read and widens write: it asks for the confirmation.
> - **An app may declare the three in its own source too** (*proposed*): the object's own `sharingModel` gains them beside its four ([ADR-0090](./0090-permission-model-v2-concept-convergence.md) D4, which carries a note of this date).

> **Note (2026-12-29, card [#46240](https://github.com/objectstack-ai/objectstack/issues/46240)): landed.** The note of 2026-12-27 above, and the line at the top of this record that names it, say "not landed". "Own company" on both answers has landed since, with PRs [#46495](https://github.com/objectstack-ai/objectstack/pull/46495) (`3213bdd660`), [#46670](https://github.com/objectstack-ai/objectstack/pull/46670) (`1c5f57455e`) and [#46719](https://github.com/objectstack-ai/objectstack/pull/46719) (`5aae6e3fc2`): the values and the one place that splits them are `packages/spec/src/data/default-visibility.ts#splitSharingModel`.

#### D3.2 — `position_extension` {#d3-2}

- **Keys.** `extend` (the app position's name); `addSets`, each entry a set's `name` and optionally the `package` that holds it; `removeSets`, names the app's position declares; `basedOn`.
- **Why an added set names its package.** A set's identity is (package, name), and a name on a position is resolved from the package that declares the position. A set the customer adds often lives in another app or in the organization customization package, out of that reach. So each added set carries its own scope: with `package`, read from exactly that package; without, read as the environment's reference. The app's own sets keep the scope they have.
- **At save.** The target is a position an app package declares. Every `addSets` entry resolves to exactly one set, repeats no set the app declares, and is not also in `removeSets`. Every `removeSets` entry is a set the app's position declares at that moment. Both lists empty deletes the row. A position holds one name per deployment (ADR-0150 D7), so the row's name is the position's name. The refusal is [D5](#d5)'s row 2. The row is written only through the Setup adjustment door (`PUT /api/v1/security/positions/:name/adjustment`, `packages/runtime/src/domains/position-adjustment.ts`): the generic doors (save, draft promotion, restore or revert of a version, delete of the published row, package-commit revert) refuse a change of the row and point to Setup (`packages/metadata-protocol/src/protocol-position-adjustment-judge.ts#positionAdjustmentDoorRefusalError`), and the pair install (`POST /api/v1/marketplace/install-local`) refuses a pair that carries the row (`packages/cloud-connection/src/marketplace-install-local-customization-pair.ts#planCustomizationPairInstall`) (added 2026-12-20). A position the customer created needs no extension: it is edited directly.
- **Effective value.** The app's declared sets less `removeSets`, in the app's order and scope, then `addSets`. A `removeSets` name the app no longer declares is ignored at read. An `addSets` entry that resolves to a set a later version of the app's position declares is listed once, in the app's place.
- **Composed at the security catalog read**, and without a new definition object. The catalog entry keeps the app's definition as it is and carries the adjustment beside it; one function answers the list of (name, scope), and every reader of a position's sets calls it: authorization (`packages/core/src/security/position-granted-sets.ts#positionGrantedSets`, read by `packages/core/src/security/resolve-authz-context.ts#positionBoundSetNames`), the position's grants in force, a set's reach, explain, the position access description, the delegated-administration gate and the boot reference report ([Consequences](#consequences), R6).

#### D3.3 — `permission_extension` {#d3-3}

- **Keys.** `extend` (the set's name); `package` (the app package that holds the set, stamped by the server); `basedOn`; and the cells, named as the set itself names them, so the difference is a sparse permission set:
  - `objects`: per object, the operation bits (`allowRead`, `allowCreate`, `allowEdit`, `allowDelete`, `allowExport`, `allowTransfer`, `allowRestoreOwnDeleted`, `manageRecycleBin`, `viewAllRecords`, `modifyAllRecords`, `viewAllFields`) and the record scopes (`readScope`, `writeScope`);
  - `fields`: per `object.field`, `readable` and `editable`;
  - `systemPermissions`: a set, so two lists, `add` and `remove`;
  - `tabPermissions`: per app, its visibility.
- **Not carried.** The set's name, its label (translation's), `isDefault` (the accept-or-decline of a suggestion to everyone), `adminScope`, `rowLevelSecurity` and the protection envelope. The shape is closed: what it does not carry is not adjustable through it.
- **At save.** The administrator edits the whole set as it reads. The edited whole goes to one server door, which reads the app's original, stores "edited less original" or deletes the row, and answers the composed set with the source of each cell. The browser computes no difference: it holds translated labels and no uncomposed original. A cell equal to the app's is dropped, and an empty difference deletes the row. A field key has the `object.field` form the set itself requires. A widening or an addition is admitted when the request carries a confirmation, and the save is audited. The refusals are [D5](#d5)'s rows 1, 2 and 5. The row is written only through that one server door, the Setup adjustment door (`PUT /api/v1/security/permission-sets/:name/adjustment`, `packages/runtime/src/domains/permission-set-adjustment.ts`): the generic doors (save, draft promotion, restore or revert of a version, delete of the published row, package-commit revert) refuse a change of the row and point to Setup (`packages/metadata-protocol/src/protocol-permission-set-adjustment-judge.ts#permissionSetAdjustmentDoorRefusalError`), and the pair install (`POST /api/v1/marketplace/install-local`) refuses a pair that carries the row (`packages/cloud-connection/src/marketplace-install-local-customization-pair.ts#planCustomizationPairInstall`) (added 2026-12-20).
- **Composed at the security catalog read** (`packages/core/src/security/security-catalog.ts#createSecurityCatalogReader`): where a reference resolves to an app's set, where sets are listed and where a name's holders are listed, the same composition, so a listing and a read by name never disagree. The composed definition keeps the app's package id, so the set's address (package, name) is unchanged, and grant rows and the activation ledger keep matching. Both authorization chains pass this one point: the resolve stage (feature permissions, tabs) and the enforcement stage (object, field and row permissions), where the catalog is the only source.

> **Note (2026-12-22, PR [#42682](https://github.com/objectstack-ai/objectstack/pull/42682)): which cells a save stores, keeps and takes out.** The "At save" bullet says that a cell equal to the app's is dropped. Read it with [D2](#d2)'s first consequence: it speaks of a cell the request sets back to the app's value, not of a cell the row already holds.
>
> - **A stored cell the request leaves alone stays.** A save that changes some cell of the set in force keeps every other stored cell as it is, whether or not it equals the value the installed version ships. "Changes" is the edit compared with the set in force, not with the app's set (`packages/core/src/security/permission-set-adjustment-kept-cells.ts#keepStoredCells`).
> - **What takes a cell out.** Changing it to the app's value restores that one cell. Content equal to the app's whole set deletes the row with every cell in it. Content equal to the set in force is the clean-up: it takes out the stored cells that equal the app's value and that the set reads the same without, and keeps the others; sent with `acknowledge: true`, it keeps them all. On an entry the app's set carries, a stored cell that already equals the app's value has the same value with it and without it, so no request names that one cell: the clean-up or the restore of the whole set takes it out.
> - **An entry the app's set does not carry** is the adjustment's own, and after the save the set reads as the edit says. For such an entry, equal to the app's value is not the test, so a cell it stores may hold the value the app's set gives there; [D2](#d2)'s second consequence is about an entry the app's set carries. An object entry stores each bit and record scope the edit gives, and stores `false` for a bit it closes that the set's `'*'` entry, as edited, gives. A field with no entry follows its object, so a field entry is stored when a cell of it differs from what the object gives, in the app's set or as edited; once stored, it spells each cell whose default (`readable: true`, `editable: false`) is not the edit's value (`packages/core/src/security/permission-set-adjustment-diff.ts#derivePermissionSetAdjustment`). Left out of the edit, the entry goes with its cells, and every other stored cell stays. This is also how [D2](#d2)'s row for a cell set back to the app's value reads on such an entry.
> - **Platform objects.** An entry for a platform object the app's set carries nothing for, and a `'*'` entry the app's set does not carry, are refused when they would store a cell, one that closes access included ([D5](#d5) row 2).
> - **The preview says what the save does.** The access-impact preview (`POST /api/v1/security/access-impact`) asks the same two functions with the same stored row.

> **Note (2026-12-26, [#40588](https://github.com/objectstack-ai/objectstack/issues/40588)): the operation bits also have `allowDeleteOwn`.** The bit lets a person delete, by id, a record they own. [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D5, note of 2026-12-24, declares it and says what it covers. Read the closed list in the "Keys" bullet with it: the customer gives it or takes it away on an installed app's set as they do `allowDelete`, and every rule of this record about a cell holds for it. Giving it is a widening, so the save asks for the confirmation.
>
> - **Object by object, never on `'*'`.** An edited set whose `'*'` entry carries `allowDeleteOwn: true` is refused (`400 VALIDATION_ERROR`, reason `shape`). Nothing is saved, and the answer says to tick it on each object instead. A `'*'` entry stored with it grants nothing through it. The rule is the permission set's own shape, the same in a set the customer writes, so it is not a sixth refusal of [D5](#d5).
> - **Everyone and guest.** [D5](#d5) row 1 reads the composed set as before. Giving the bit to a set bound to everyone is admitted. Giving it to a set bound to guest is refused.
> - **`allowDelete` implies it for the record, not for its lines.** With `allowDeleteOwn` taken away, an entry that keeps `allowDelete` or `modifyAllRecords` still admits the delete of a record the person owns. The record's detail lines are then judged by the person's own right to delete them: the rule that takes them along needs the key itself (ADR-0090 D5). Taking `allowDelete` away leaves `allowDeleteOwn` as the app's set or the adjustment states it.

### D4 — The seven decisions {#d4}

Each as decided: the design's §7, all seven as recommended (「按建议定，改效果图，不考虑二期」).

1. **Storage.** Differences are stored in the app's paired `.custom` package; the experience stays same-name and in place. Positions and permission sets the customer creates stay in the organization customization package (`packages/spec/src/kernel/organization-customization-package.ts#ORGANIZATION_CUSTOMIZATION_PACKAGE_ID`).
2. **A set the vendor adds to an adjusted position arrives automatically.** The upgrade notice says so, and the administrator may remove it.
3. **A vendor's tightening of a cell the customer widened leaves the customer's value in force**, with strong prompts and a one-click adopt. R2 is accepted ([Consequences](#consequences)).
4. **The platform floor is exactly five refusals** ([D5](#d5)). A set held by external members is not held to a stricter rule than these.
5. **A single permission added to a position creates a visible permission set** labelled 「〈岗位名〉· 补充权限」, marked as used by that position only, at most one per position. It is a set the customer creates, so it lives where decision 1 puts those.
6. **Four items are not considered** ([Not in scope](#not-in-scope)).
7. **An unreadable difference means the set it targets grants nothing**, until the difference is repaired or deleted. Nothing falls back to the app's default, and boot is not refused.

#### D4.7 — Decision 7, shape by shape {#d4-7}

Decision 7 as decided names the permission set. Its principle is [D2](#d2)'s third consequence, which holds for all three shapes, so this record states the closed value for the other two. **Those two rows are this record's proposal, not a ruling repeated**: the design does not speak of them.

| Shape | Unreadable | Served until the row is repaired or deleted |
|---|---|---|
| `permission_extension` | The pair's row for the set does not parse as the shape. | The set grants nothing (decision 7, as decided). |
| `position_extension` | The pair's row for the position does not parse as the shape. | The position distributes no set, the app's own included. Who holds the position is unchanged, and so are queues and assignment rules ([M2](#m2)). The delegated-administration gate does not read "no set" as "nothing outside the allowlist": it refuses a delegate's assignment writes on the position, as it does today when the catalog cannot be read (`packages/plugins/plugin-security/src/delegated-admin-gate.ts#setsBoundToPosition`). |
| `object_extension` | The pair's row for the object carries a `sharingModel` that is not one of the key's three values, or its body cannot be read far enough to say whether it carries the key. | The object is served `private`. The other keys of a row that can be read are treated as they are today. |

- **What unreadable means.** Corrupt data, or a shape another version wrote. The target is known from the row's address, the pair and the row's name ([D3](#d3)), so the rule holds for a body that cannot be read at all.
- **What it does not mean.** A row or a key written by a package that is not the pair is no difference of the customer's: it is skipped and named, and the app's value is served ([D3](#d3)). A row that parses and names something the app no longer has is [Consequences](#consequences) R4 and the `removeSets` rule of [D3.2](#d3-2).
- **Which targets.** Only a target a difference may have. A `permission_extension` or `position_extension` row addressed to what [D5](#d5) row 2 puts out of reach closes nothing: it is skipped and named. On an object that takes no `sharingModel` from a difference (rows 2, 3 and 4) the key is not applied, whatever it holds, and the object is served as declared. So no unreadable row closes a platform set, a built-in position or a platform object.
- **The object row is new behaviour against today's code.** Today a stored object extension the schema refuses is registered as stored and named in the boot log, and one with no `extend` is not registered (`packages/metadata-protocol/src/protocol-object-extension-item.ts#registrableStoredObjectExtension`). An arrangement key of the pair that is not the form the fold expects is not applied and is named (`packages/objectql/src/registry-custom-arrangement.ts#applyCustomArrangement`). Each serves the app's value for what could not be read. That is right for fields and arrangement. For `sharingModel` it would widen wherever the customer had set a tighter value than the app's. The two new types have no behaviour today.
- **Who builds it.** Card #41794 the object row, #41796 the position row, #41797 the set row.

> **Note (2026-12-22, PRs [#42713](https://github.com/objectstack-ai/objectstack/pull/42713) and [#42694](https://github.com/objectstack-ai/objectstack/pull/42694)): what the closed value keeps, and what is judged on its own.** The table above stands. This note says what "grants nothing" means for the denials of a set, and how an object row is judged when only part of it can be used.
>
> **`permission_extension`: the set grants nothing and keeps what it denies.** The set served in place of an unreadable difference carries no object entry, no feature permission, no shown tab and no delegated-administration scope. It keeps the app's name, labels, address and row-level rules, and it keeps these closed (`packages/core/src/security/permission-set-adjustment.ts#closedPermissionSet`):
>
> - **Fields, for reading and for editing:** every field the app's set hides or locks, a field locked by a condition on the record included, and every field the adjustment names, whatever value its cell holds. A locked field is closed for reading too, because a readable row would be a grant.
> - **Tabs:** every tab the app's set hides and every tab the adjustment names.
> - **When the names cannot be read.** They count as read only when the adjustment's `fields`, or its `tabPermissions`, is present and is a record. Otherwise every field the app's set names is closed; for tabs, the ones the app's set hides stay hidden and no other tab is.
>
> A closing row is this set's vote on the field. Another held set still votes on it, as beside any set, through its own row for the field or, for reading only, through `viewAllFields` on the object. A set that grants the object and has no row for the field casts no vote, so where no other held set votes the field open, it stays closed. For the fields still closed, the access explanation names the permission set and the adjustment as the cause.
>
> **`object_extension`: the default visibility is judged on its own.** The row holds `sharingModel` beside the customer's fields and arrangement. Fields and arrangement are accepted or refused as one declaration, and none of them is served alone. The default visibility does not depend on that verdict (`packages/metadata-protocol/src/protocol-stored-access-key.ts#serveStoredAccessKey`):
>
> - One of the key's three values stays in force as the customer set it, tighter or wider than the app's, also when the rest of the row is refused.
> - Any other value, and a value the registry refuses even on its own, serves the object `private` until the row is corrected or deleted.
> - A row that does not carry the key changes no default visibility: the app's value is served, as for any cell the customer did not write ([D2](#d2)). A body that cannot be read far enough to say whether it carries the key is the table's case, `private`.
>
> The log line that names the refused row says which default visibility is served, and the access upgrade report lists each object whose customer value stays in force this way (`keptDefaultVisibility`). Which targets a row can close is unchanged, and so is the `position_extension` row of the table.

> **Note (2026-12-23, PR [#43504](https://github.com/objectstack-ai/objectstack/pull/43504), `6e512c9f3b`): whose writes the gate refuses on a position whose adjustment cannot be read.** The table above stands. Its `position_extension` row speaks of a delegate. The gate gives an organization administrator the same answer for the same reason: which permission sets the position distributes is unknown (`packages/plugins/plugin-security/src/delegated-admin-gate.ts#setsCarriedByPosition`).
>
> - **Refused:** an organization administrator who assigns the position, or removes an assignment of it, in the organization they administer; a delegated administrator who assigns the position, or edits or removes an assignment of it; and a holder who passes the position on as a delegation of duty ([ADR-0091](./0091-grant-lifecycle-and-recertification.md) D3). The answer is `503 SERVICE_UNAVAILABLE` and names the adjustment. The position is also left out of the list of positions either administrator is offered.
> - **Not affected:** a tenant-level administrator, whom the gate admits before it reads the position's sets, and every position whose adjustment can be read or that has none.

### D5 — The platform floor: exactly five refusals {#d5}

A difference must be well formed: it names a target that exists, it is written by its one writer, and what it names resolves. Beyond that, these five are the only refusals. Every other widening or addition is confirmed and audited, not refused.

| # | Refused | Applies to |
|---|---|---|
| 1 | High-privilege bits on a set bound to everyone or to guest: the composed set must pass `packages/spec/src/security/high-privilege.ts#describeAnchorForbiddenBits`. | `permission_extension` |
| 2 | Adjusting what the platform ships: built-in positions (everyone, guest, the organization-identity positions) and positions of a platform package; platform permission sets (`packages/core/src/security/security-catalog.ts#permissionSetHolderIsPlatform`); platform objects (system objects and the `sys_` prefix), which includes adding a row for a platform object to an app's set. A row an app's set already carries for a platform object may be adjusted. | all three |
| 3 | Changing a detail object: an object the app declares `controlled_by_parent` follows its master, and takes no `sharingModel`. | `object_extension` |
| 4 | A default visibility on an object with no owner field: read and write pass such an object through, so the setting would do nothing. | `object_extension` |
| 5 | A composed result that contradicts itself, as the set's own shape judges it: edit without read is refused with the instruction to turn both off. | `permission_extension` |

A set held by external members is not held to a stricter rule than these five. Widening it is admitted with a prominent prompt ([Consequences](#consequences), R11).

### Not in scope {#not-in-scope}

By the ruling 「不考虑二期」 four things are not considered, and this record designs none of them: removing a permission for one position only (S22), switching a vendor's row-level rule (S21), a tool that converts earlier clones (S44), and a compliance freeze (S47).

## Measurements {#measurements}

Three questions the design answered by inference were measured on `main` at `fc4dffa9`. Two temporary probe tests booted `examples/app-showcase` through `packages/qa/dogfood/test/showcase-boot.ts#bootShowcase` and were run twice, with the same readings, by `pnpm --filter @objectstack/dogfood exec vitest run --maxWorkers=2` naming the two probe files. This card adds no test, so the probes are not in the tree; their source is in the pull request that carries this record.

### M1 — After a default visibility goes from public to private on a running server, are the sharing-rule grants for existing records in force? No. {#m1}

Set-up: `showcase_project` (declared `public_read_write`, owner field present, five seeded records), one member holding only the position `showcase_contributor`, one declared rule and one administrator-authored rule on the object, both with that position as recipient.

| Step | Default visibility served | Rule rows in `sys_record_share` for the object | Records the member reads, of 5 |
|---|---|---|---|
| While public | `public_read_write` | 0 | 5 |
| Changed to private; four seconds later, nothing else done | `private` | 0 | 0 |
| One matching record saved | `private` | 2 (that record, one per rule) | 1 |
| `evaluateAllRulesForObject('showcase_project')` called (it answered 2 rules) | `private` | 5 (3 declared, 2 authored) | 4 |

- **Why no row exists while public.** On a public object with a real owner field, a rule row is written only for an external member (`packages/plugins/plugin-sharing/src/sharing-service.ts#inertGrantReason`). The authored rule saved (201), and its evaluate answered 2 matched records, 1 expanded user and 0 grants created. The declared rule's backfill was recorded complete in `sys_sharing_rule_backfill` with no row written.
- **Why nothing recomputes on a running server.** `packages/plugins/plugin-sharing/src/sharing-plugin.ts#backfillRuleGrants` has one call site, at boot. That pass reconciles every administrator-authored rule and leaves declared rules out. A declared rule's backfill runs once per version of the declaration, and that version hashes the rule's object, criteria, recipient, access level and active flag, not the object's default visibility (`packages/plugins/plugin-sharing/src/declared-rule-backfill.ts#declaredRuleVersion`). So by the code, a restart that still serves the object private would write the authored rule's rows and would not redo the declared rule's backfill. Both halves were read, not run.
- **The function card #41794 calls after a save**: `packages/plugins/plugin-sharing/src/sharing-rule-service.ts#evaluateAllRulesForObject`. It lists the object's rules through `#listRules`, which in the probe answered both the authored rule and the declared one, and reconciles each. Its one caller today is the re-grant after a bulk write (`packages/plugins/plugin-sharing/src/rule-hooks.ts#bindRuleHooks`).
- **How the change was made.** No extension path changes a packaged object's default visibility yet: the object extension has no such key (fact A), and a registry extension contribution carrying `sharingModel` left the served value unchanged for three package ids, the pair's among them. So the probe set the value on the definition the engine serves. Card #41794 repeats the reading through its own door.
- **Not measured.** The opposite change, private to public.

### M2 — How do queues and assignment rules resolve a position name? By who holds it, and by nothing else. {#m2}

- **Code path.** A queue member spec of type `position` is expanded by `packages/plugins/plugin-sharing/src/ownership-queue-service.ts#expandSpecUncached`: it asks the activation ledger whether the position is switched on (`#positionActive`), then `packages/plugins/plugin-sharing/src/position-graph.ts#expandPositionUsers`, which reads the `sys_user_position` rows of that name inside their validity window and unions the membership role of the same name. An assignment rule (`packages/objectql/src/assignment-rules.ts#AssignmentRuleEvaluator`) names a queue or a user and reaches a queue's members through the queue service only; it never names a position. A declared queue loads after positions because its members name them (`packages/spec/src/kernel/metadata-plugin.zod.ts`).
- **Reading 1.** `grep -c -E "permissionSets|permission_set|permissionSet|securityCatalog|security-catalog|resolve\('position'"` over the eight files of that path (the queue service, the position and team graphs, the queue and assignment-rule hooks of plugin-sharing, the assignment evaluator of objectql, and the queue membership and queue gate of plugin-security) answered 0 in each. The same pattern answers 40 in `packages/plugins/plugin-security/src/delegated-admin-gate.ts`, which does read a position's sets.
- **Reading 2.** A customer position with no permission sets, held by one member, was the one member spec of an authored queue: the expansion answered that member. After the position was republished with a permission set it answered the same member. After a second holder was assigned it answered both.
- **So** an adjustment of a position's sets moves no queue membership and no assignment. Card #41796 owes queues nothing.

### M3 — May a delegated administrator assign a member to a position whose sets include one outside `assignablePermissionSets`? No. {#m3}

The design inferred yes (S37). The reading is no, and the same refusal meets an edit and a removal.

Set-up: a member holding the Showcase delegate set (`examples/app-showcase/src/security/permission-sets.ts#FieldOpsDelegatePermissionSet`, allowlist `showcase_contributor` and `showcase_manager`, subtree Field Operations); two customer positions published into a customer package, one distributing `showcase_contributor` only, one distributing `showcase_contributor` and `showcase_ops`.

| The delegate's request on `sys_user_position`, inside its subtree | Answer |
|---|---|
| Assign the app position `showcase_contributor` | 201 |
| Assign the customer position with the allowlisted set only | 201 |
| Assign the customer position that also distributes `showcase_ops` | 403 `DELEGATION_SCOPE_VIOLATION`: the position "distributes permission set 'showcase_ops', which is not in the scope's allowlist" |
| Assign the app position `showcase_ops` | 403, the same sentence |
| Edit an assignment on the off-list position that the system wrote (the delegate reads it: 200) | 403, the same sentence |
| Delete that assignment | 403, the same sentence; the row stays |
| Delete its own assignment on the allowlisted position | 200 |

- **Code path.** `packages/plugins/plugin-security/src/delegated-admin-gate.ts#assertAssignmentWrite` asks `#scopeAllows` of every set the position distributes (`#setsBoundToPosition`, which reads the position's definition from the catalog), for the row written and for the stored row an edit or a delete replaces.
- **What follows under this record.** The gate reads the position's definition from the catalog, which today is the app's declaration. Card #41796 makes it read the effective sets, as [D3.2](#d3-2) lists. From then on, adding a set outside a delegate's allowlist to an app's position takes that position out of that delegate's reach, for assigning, editing and removing alike. The supplementary set of [D4](#d4) decision 5 is on no allowlist an app declares, so the single-permission path has this effect on every delegate that staffs the position.
- **The two ways back.** Removing the off-list set from the position brings the position back into reach. The allowlist of an app's delegate set cannot be widened in place: `adminScope`, which holds it, is not carried by `permission_extension` ([D3.3](#d3-3)). So the other way is a delegate set the customer authors, whose allowlist names every set the position then distributes.
- **The outcome: the gate stays as measured, fail-closed.** Its rule is unchanged and this record does not relax it; ADR-0090 D12 is under "Leaves unchanged". Two other answers were not taken. Letting a delegate remove a member from such a position would change D12's rule, which binds a delegate the same way for assigning and for removing. Refusing the adjustment would be a sixth refusal ([D4](#d4) decision 4). Card #41796 makes the gate read the effective sets and repeats this reading in its acceptance.
- **No decision turns on it.** The three options the design weighed for decision 5 all add a set to the position, so the reading is the same under each.

## Supersede table {#supersede-table}

| Record | The clause | What this record supersedes | What stands |
|---|---|---|---|
| [ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md) D6, second rule | "the base's sets are read-only and switchable through the ledger as today" | An installed app's permission set and position are adjustable in place, through a difference item of the pair ([D3](#d3)). | No same-name whole item: `permission`, `position` and `capability` stay off the declared-override list (`packages/spec/src/kernel/customization-package.ts#OVERRIDE_TYPE_CLASSIFICATION`); a difference item is stored under its target's name, as the object extension is, and is no second holder of the name. Capabilities are untouched. That table changes with the mechanism cards, not here. |
| ADR-0146 D10 | the keys the pair's object extension may write | The pair's extension may also write `sharingModel` ([D3.1](#d3-1)). | "Extended, never replaced"; the `__c` rule; the display whitelist; the arrangement keys. |
| [ADR-0086](./0086-authz-metadata-config-boundary-and-cross-package-composition.md) D1, default-visibility row; Re-evaluation item 2 | "the environment can only make it *stricter*"; "customize a packaged set by editing the package and re-publishing" | The customer sets an installed app's default visibility tighter or wider; an installed set is adjusted in place. | The package ships the default. The gate R1 stays on whole-object saves until card #41794 changes its sentence. |
| [ADR-0005](./0005-metadata-customization-overlay.md), security row | "overlays would create silent privilege drift" | The conclusion that an installed app's access cannot be customized by the environment. | The row itself: no whole-document overlay of a security type. The drift it names is what [D2](#d2) and R2 answer by storing differences and reporting every one an upgrade touches. |
| [ADR-0094](./0094-sys-permission-set-pure-projection.md) D5-R | "The supported channel is the one ADR-0086 always named: edit the package and re-publish." | That it is the only channel. | The ADR-0005 overlay of a packaged set stays retired and refused. |
| [ADR-0090](./0090-permission-model-v2-concept-convergence.md), Consequences | "Restriction is done by *not granting* (additive model), never by authoring 'subtraction sets'." | An administrator also restricts by adjusting an installed app's set or position in place. | The union of the sets a principal holds: no set subtracts from another. |
| The ruling of 2026-08-24 (the lock header; restated by [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) in §1.3 and in D3) | the in-place layer is "explicitly NOT chartered"; in ADR-0131, "Customization is a **new org-owned row**, never an edit of the mirror" and "(clone to customize)" | It is chartered: it is this record's model. A clone is no longer the only way to customize. | The lock on whole-set saves of a packaged set, and the clone door. The packaged item itself is still never edited: a difference is a row of the pair. |

## Consequences {#consequences}

The design's risk register, R1 to R12. "Opens" means access a customer believes closed is open; "closes" means access that should exist is missing.

| | Consequence | Direction | Where it shows | What answers it |
|---|---|---|---|---|
| R1 | A reader of a set's or a position's content that bypasses the composed catalog read sees the app's original. | Opens, for a tightening; the page and the verdict disagree. | Card #41797 inventories every reader first; one end-to-end case per enforcement surface (query, export, field masking, app list, explain). | Composition at the catalog read only, and an architecture check that no other module reads a `permission` or `position` registry item for a verdict. |
| R2 | **A cell the customer widened holds back a vendor's security tightening. Accepted by [D4](#d4) decision 3.** | Opens, by design. | **Four places report it**: the upgrade plan before the upgrade runs, the boot report after it (#41803), the upgrade notices page in Setup (#41804) and the notification to administrators. | The notices page pins it on top, marked wider than the app's new default, with a one-click adopt of the app's value. |
| R3 | An unreadable difference: the set grants nothing, the position distributes no set, the object is served `private` ([D4.7](#d4-7)). | Closes: for everyone who holds the set or the position, and for everyone who reads the object's records by its default visibility. | Boot report, notices page, a named log line. | Strict validation at save. The main administrator enters Setup through a platform set, which no difference targets, as none targets a built-in position or a platform object ([D5](#d5) row 2), and can delete the adjustment. |
| R4 | A vendor's rename leaves a customer's tightening pointing at nothing. | Opens. | The upgrade plan, before the upgrade. | The plan lists "a tightening stops applying" on its own and asks for confirmation; a position that declares what it was renamed from gets a one-click move. |
| R5 | A node serves old content after another node saved. | Either, briefly. | #41797's acceptance. | Differences ride the existing metadata change signal; the composition cache is keyed by the identity of the two definitions. |
| R6 | Composing a position by replacing its definition object changes the scope every set name of it resolves from. | Closes: the app's own sets stop resolving where a name repeats. | #41796's acceptance. | No new definition object; each set carries its scope ([D3.2](#d3-2)). |
| R7 | Sharing-rule grants are not recomputed after a default-visibility change. | Closes: the people a rule shares with read nothing ([M1](#m1)). | #41794's acceptance. | The reconcile [M1](#m1) names, after the save. |
| R8 | Disabling the pair lifts every tightening at once. | Opens. | The confirmation of #41806. | The dialog lists the adjustments that stop applying before it disables or uninstalls. |
| R9 | `sharingModel` folded as an ordinary scalar, so any extending package writes it. | Opens. | #41794's acceptance. | Applied by role at the fold and judged at the doors ([D3.1](#d3-1)). |
| R10 | Setup writes the whole extension row back and drops a field draft Studio holds. | Data loss. | #41794's acceptance. | The key-wise door ([D3.1](#d3-1)). |
| R11 | Widening a set that external members hold. | Opens, inside the owner-only floor externals have on records. | The save dialog. | A prominent prompt; not refused ([D5](#d5)). |
| R12 | The record-scope choice lists a tier this edition does not enforce, and choosing it yields own-records only. | Closes. | #41801's acceptance. | Only enforced tiers are listed. |

> **Note (2026-12-22): R3 as [D4.7](#d4-7)'s note of this date reads it.** "The set grants nothing" includes that it keeps what it denies: fields and tabs stay closed until the adjustment is repaired or deleted, for a holder of this set, unless another set that person holds votes the field or the tab open. "The object is served `private`" is for a default visibility that cannot be read; a readable one stays in force while the rest of its row is refused. The direction stays "closes".

Two more, from the measurements. A position adjustment can take the position out of a delegated administrator's reach, or bring it in; the gate stays fail-closed, as measured ([M3](#m3)). A position adjustment changes no queue and no assignment ([M2](#m2)).

## Implementation split {#implementation-split}

| Card | Owns |
|---|---|
| #41793 | This record, the amendments it names, the three measurements. |
| #41794 | [D3.1](#d3-1): the key, the fold by role, the judge, the key-wise door, the reconcile after a save, the R1 gate's sentence, the unreadable case ([D4.7](#d4-7)). |
| #41795, #41800, #41801, #41802 | The Setup pages: access overview, position page, permission set page, and the 已调整 mark and the affected people in overview, explain and every save dialog. |
| #41796 | [D3.2](#d3-2): the type, the one function every reader calls, the readers, the unreadable case ([D4.7](#d4-7)). |
| #41797 | [D3.3](#d3-3), read side: the type, the composition at the catalog read, the reader inventory, the unreadable case. |
| #41798 | [D3.3](#d3-3), save side: the door that stores the difference, the floor, the confirmation and the audit. |
| #41799 | Who loses or gains what, asked before a save; explain says when an answer comes from an adjustment. |
| #41803, #41804 | The upgrade plan and boot report; the notices page with adopt, keep, clean up and move. |
| #41806 | The confirmation before the pair is disabled or uninstalled. |
| #41807 | The walkthrough on CRM and Showcase, and the administrator's guide. |

#41805 (position members) is independent of this record. A shape's spec lands in the card that enforces it (fact E).

## Alternatives considered

- **A whole same-name override of the item.** Simpler, and the customer sees the same pages. Not taken: a cell the customer never touched would stop following upgrades, so a vendor's tightening and a vendor's new permissions would both stop arriving.
- **The narrower of the two values wins.** Ruled out in the maintainer's words: 「不应该存在 合并规则取『较窄者』」.
- **A vendor's tightening marked as a security fix is forced.** Not taken: it contradicts the ruling, and no trusted mark exists on the vendor's side.
- **A set added by a vendor to an adjusted position waits for confirmation.** Not taken: that is the compliance freeze (S47), which is not in scope.
- **The supplementary set hidden, or not created.** Hidden leaves a set an audit cannot see; not created makes "give managers one more permission" a two-page task.
- **An unreadable difference ignored in part, or boot refused.** The first falls back to the app's default on some cells and may widen; the second lets one bad row stop an environment.

## Related

- [ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md) — the paired `.custom` package, the object extension, `basedOn`.
- [ADR-0150](./0150-behavioural-metadata-addressed-by-package-objects-keep-the-literal-prefix.md) — one name per deployment for a position; a set's address is (package, name).
- [ADR-0090](./0090-permission-model-v2-concept-convergence.md) — the permission model, delegated administration (D12), externals (D11).
- [ADR-0086](./0086-authz-metadata-config-boundary-and-cross-package-composition.md), [ADR-0094](./0094-sys-permission-set-pure-projection.md), [ADR-0005](./0005-metadata-customization-overlay.md) — the texts amended.
- [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) — restates the 2026-08-24 ruling in §1.3 and in D3; each place carries the dated pointer.
- [ADR-0049](./0049-no-unenforced-security-properties.md), [ADR-0078](./0078-no-silently-inert-metadata.md) — why no shape lands ahead of its enforcement.
