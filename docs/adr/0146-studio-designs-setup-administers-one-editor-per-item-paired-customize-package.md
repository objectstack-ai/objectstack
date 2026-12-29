# ADR-0146: Package-level override — every customization of an installed package lives in its paired `.custom` package, through one declared override shared by code and Studio; Studio designs, Setup administers

**Status**: Accepted (2026-10-31) — rewritten in place from the Proposed draft of 2026-10-30 (PR
[#28045](https://github.com/objectstack-ai/objectstack/pull/28045), hand-merged 2026-10-30 13:55Z; the replaced D2–D4
are readable in that PR's file) on the maintainer's instruction, verbatim: 「adr 146还没开始开发，可以直接改」 (2026-10-30, recorded on epic
[#28236](https://github.com/objectstack-ai/objectstack/issues/28236)). The decision is the maintainer's rulings of
2026-10-30 and 2026-10-31, quoted verbatim and untranslated at each point they fix; the maintainer's hand-merge of this
rewrite is the acceptance act for a governed surface (Prime Directive #14), and the record is in force from that merge.
**This record declares; it implements nothing** — every mechanism below is cut as a card of epic #28236 after the merge
([Rollout](#rollout)). It **supersedes in part** ADR-0126 D1, D4 wall 1 and §7.1's same-name prohibition, ADR-0131 D6,
ADR-0005's five-type tier, ADR-0048 §3.3 and §3.4 (inside a base's dependency closure), ADR-0141 D3's uninstall item and ADR-0070 D3/D5 for the paired case, and
**amends** ADR-0009 (the resume reading of `executionPinned`) and ADR-0029 D7 — each clause quoted in the
[Supersede table](#supersede-table), each record's Status line carrying the dated pointer. The 2026-10-30
draft's D1, D5, D6 and D7 stand as written; its D2 (in-place overlay editing) and D3 (`<base>.customize`) are replaced
here, and its D4 keeps the ledger switch and loses the clone. · **Amended in place** (2026-10-31, ruling **A** on
decision card [#28390](https://github.com/objectstack-ai/objectstack/issues/28390), ruling record
[`6542177429`](https://github.com/objectstack-ai/objectstack/issues/28390#issuecomment-6542177429), maintainer, verbatim:
「同意」): only the paired `<base>.custom` declares an override — the rider of ruling record 6540351677 that opened the
declaration to any package in the closure is withdrawn, and a dependent's same-named item has one fix, rename ([D2](#d2),
[D8](#d8), [D9](#d9)); `basedOn` records the base package's `manifest.version` (ruling record
[`6549129352`](https://github.com/objectstack-ai/objectstack/issues/28404#issuecomment-6549129352) on #28404, follow-up c);
[D9](#d9)'s `action` paragraph reads the landed ledger switch; the [Consequences](#consequences) carry the base-upgrade
displacement cost. The amendment lands as the rewrite did — by the maintainer's hand-merge of the PR cut from #28390.
· **Amended in place** (2026-11-06, decision D2 on epic [objectstack-ai/cloud#3652](https://github.com/objectstack-ai/cloud/issues/3652), ruling record [`6681380041`](https://github.com/objectstack-ai/cloud/issues/3652#issuecomment-6681380041), maintainer, verbatim: 「修订为允许只提示（推荐）」):
a base's upgrade plan may report, as advice, each `.custom` override that hides a vendor change; `basedOn` still never gates, and nothing is refused, merged or rebased on the finding ([D2](#d2), [D6](#d6), the [Supersede table](#supersede-table)'s §9 row, [Consequences](#consequences), merge question 2).
It lands by the maintainer's hand-merge of the PR cut from #30881.
· **Amended in place** (2026-11-06, ruling record [`6691022506`](https://github.com/objectstack-ai/objectstack/issues/29594#issuecomment-6691022506) on [#29594](https://github.com/objectstack-ai/objectstack/issues/29594), maintainer, verbatim: 「① 定制单位 = App；同意」, and the second ruling record [`6691217245`](https://github.com/objectstack-ai/objectstack/issues/29594#issuecomment-6691217245) there, verbatim: 「内核白名单，可以下一版本再处理，首批名单建议：Users、Organizations；其他同意。」): the customization unit is the App, so there is one pair per App, `<app id>.custom`, shared by every package its artifact delivers and never one per module; the kernel is one platform suite with one platform pair, `com.objectstack.kernel.custom`, whose range is the platform version; no kernel object is customizable in this version, and the kernel whitelist (Users, Organizations) belongs to the next one ([D3](#d3), [D11](#d11), Q4, [Consequences](#consequences), merge questions 8 to 12); the App of a package is read from the declarations the registry holds, a package that declares no App is its own unit, and a pair created under the old per-package unit is re-identified as, or moved into, its App's pair by the migration ceremony (merge questions 11 and 12). It lands by the maintainer's hand-merge of the PR cut from #31014.
· **Amended in place** (2026-11-17, card [#34724](https://github.com/objectstack-ai/objectstack/issues/34724) of epic [#34571](https://github.com/objectstack-ai/objectstack/issues/34571), maintainer, verbatim: 「打包动作不是应该在 studio 对应的软件包中自定义吗」, and on platform actions getting no switch, 「同意，立卡」; ruling record [`6944409840`](https://github.com/objectstack-ai/objectstack/issues/34724#issuecomment-6944409840), verbatim: 「保持原状并写明恢复方法」): the action's ledger switch moves onto the action in Studio and Setup › Packaged Actions retires, so the line above that says D4 "keeps the ledger switch" now reads as the switch living in Studio; the platform's own actions carry no switch in the console, a row that already switches one off stays in force, and the activation door is the way to turn it on again ([D4](#d4), [D9](#d9)). It lands by the hand-merge or authorized approval of the PR cut from #34724.
· **Amended in place** (2026-11-24, card [#36891](https://github.com/objectstack-ai/objectstack/issues/36891) of epic [#36890](https://github.com/objectstack-ai/objectstack/issues/36890), maintainer, verbatim: 「元数据列表如果全部改成点击之后弹出全屏的详情页呢？是不是对象流程这些可以用同一种风格，顶部的导航也不需要了。」, 「我们说的弹出窗口全屏，应该是右侧全屏对吧，左侧菜单和前端一样可以折叠。」, and on the epic's fifteen numbered decisions, twice, 「全部按建议」): the "All metadata" area is Studio's only entry and the four pillars are no longer places — an item opens on its metadata address and fills the content pane beside one collapsible left menu, the object, the flow and the permission set opening their designers there and no longer a pillar; the menu's six groups and its type-to-group table are [ADR-0084](./0084-application-builder-information-architecture.md)'s as amended the same day; the item's address, its ‹ › order, its leave guard, and where a dashboard or a report opens (an app's own edit state) and is created are fixed in [D1](#d1), and the pillar and landing wording of [D2](#d2), [D3](#d3), [D4](#d4), [D8](#d8), [D11](#d11) and the [Consequences](#consequences) is read through it (merge questions 13 to 15). It lands by the hand-merge or authorized approval of the PR cut from #36891.
· **Amended in place** (2026-11-24, [ADR-0159](./0159-forms-are-their-own-metadata-type-public-forms-are-form-items-view-is-lists-only.md) D4, on the maintainer's ruling 「拆成 form 类型，对外表单并入」, ruling record [`7123091354`](https://github.com/objectstack-ai/objectstack/issues/36444#issuecomment-7123091354)): `form`, the metadata type forms are carved into, joins [D2](#d2)'s "Which types" list as overridable by declaration, with no conditions; its classification row lands in the same change as its registry row, which the pin in `packages/spec/src/kernel/customization-package.test.ts` requires. It lands by an authorized approval or the maintainer's merge of the PR cut from #36868.
· **Amended in place** (2026-11-26, card [#37451](https://github.com/objectstack-ai/objectstack/issues/37451) of epic [#37424](https://github.com/objectstack-ai/objectstack/issues/37424), maintainer, verbatim, as that epic records them: 「App Studio 就是开发软件包的入口吧」, and on the epic's decision 12, 「同意」): [D1](#d1)'s scope sentence reads Studio as the entry for developing one package, its top-left control beside a restored package switcher; and one thing D1 gave Studio, the cross-package environment directory, is to move to Setup, to a group that holds access pages. The Diagnostics page stays Studio's, and disabling, enabling and deleting a package stay Setup's: both were put to the maintainer and ruled the same day ([comment 7187264388](https://github.com/objectstack-ai/objectstack/issues/37451#issuecomment-7187264388)), and neither changes this record. The frame is [ADR-0084](./0084-application-builder-information-architecture.md)'s, amended the same day. It lands by the hand-merge or authorized approval of the PR cut from #37451.
· **Amended in place** (2026-12-04, ruling **A** with its value-spelling rider on decision card [#39536](https://github.com/objectstack-ai/objectstack/issues/39536), ruling record [`7406020670`](https://github.com/objectstack-ai/objectstack/issues/39536#issuecomment-7406020670), maintainer, two decision cards tapped on 2026-12-04, verbatim as that record carries them: 「做成定制包里的正式条目」 at 08:21:42Z on 「要不要让客户给已装软件包的选项列表加值?」, and 「强制带专用后缀」 at 08:29:23Z on 「客户给已装软件包选项列表加的值,要不要强制带专用后缀?」): a customer adds values to an installed package's shared option list through a stored item of the pair, of type `picklist_extension`, the twin of `object_extension`; a shared list is extended, never replaced; and every value such an item adds ends in `__c`, its label free text ([D2](#d2), [D10](#d10)). The ruling of 2026-10-11, verbatim 「按组织追加 picklist 值，不考虑」, is reopened for that stored item only, and the per-organization axis stays as that ruling left it ([D6](#d6); the note under [D10](#d10)). It lands by the hand-merge or authorized approval of the PR cut from #39574.
· **Amended in place** (2026-12-08, card [#40186](https://github.com/objectstack-ai/objectstack/issues/40186), on the maintainer's words of 2026-12-07, verbatim as that card records them: 「你叫复制流程或者另存为我能理解，为什么叫 新建相似」, 「对啊，为什么不用大家通用的名字」 and 「同意，每一种语言都考虑一下。」): the action this record names "new similar" is shown to the user as "Save as new", in place of the labels "New similar" and "新建类似". In Studio the action reads "Save as new" and its dialog "Save as new flow" or "Save as new permission set"; in Chinese both read "另存为新流程" for a flow and "另存为新权限集" for a permission set; and the server's sentences that name the action use each language's common name for it (PR [#40197](https://github.com/objectstack-ai/objectstack/pull/40197), merged 2026-12-07 as `c20f591998`). Only the name moves: no behaviour, door, route, key name or contract changes, and what [D4](#d4) decides about the copy stands as written. "New similar" stays this record's term and no sentence is rewritten; each place that carries it is read as that action under its new name: in [D3](#d3), the "It receives" bullet, the "On top, one surface" paragraph and that paragraph's amendment of 2026-11-24; in [D4](#d4), the heading, the clone bullet and the last sentence of the 2026-11-17 bullet; [D6](#d6)'s bullet on permission sets; [D9](#d9)'s `action` paragraph; the ADR-0126 §7.1 and ADR-0131 D6 rows of the [Supersede table](#supersede-table); Q6 of [the eight questions](#q1-q8); and N-20, N-21 and N-22 of the [Rollout](#rollout). It lands by the hand-merge or authorized approval of the PR cut from #40186.
· **Amended in place** (2026-12-09, card [#40333](https://github.com/objectstack-ai/objectstack/issues/40333), maintainer, verbatim: on 2026-12-08, as the card's filing line records it, 「C 整个部署一个固定的「组织定制包」」; on two decision cards tapped on 2026-12-09, as ruling record [`7541385016`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7541385016) carries them, 「专用新包,只收岗位和权限集」 on 「组织定制包用哪个身份、收哪些类型?」 and 「「组织定制」」 on 「这个固定包在界面上叫什么名字?」; and twice on 2026-12-09 in the project chat of the card thread's project, as ruling record [`7549422592`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7549422592) carries them, at 10:38:24Z on the package's id, 「com.objectstack.organization-customization」, and at 10:44:04Z on the proposal that an install over the package add and update items and delete none, 「同意 只增改、不删」): the deployment has one fixed **organization customization package**, shown as 「组织定制」, with the id `com.objectstack.organization-customization`. It is a dedicated package, neither a pair nor the platform pair, and it takes positions and permission sets and no other type. Setup's create of a position or a permission set lands in it without the ask; an ensure door creates it on first use; it is never disabled or uninstalled; and it is exported and installed through the doors every package uses, an install over it adding and updating items and deleting none ([D3](#d3)'s paragraph *The organization customization package*, [D6](#d6)'s note of this date, [merge questions 16 to 23](#decided-here-where-the-rulings-were-silent-for-the-maintainers-merge)). For a position or a permission set created in Setup, and for nothing else, this reverses two things the maintainer's answer of 2026-11-28 approved, verbatim 「一、不开工作区定制包，「没地方放」的情形怎么处理，就按照你的方案」 ([comment 7234139193](https://github.com/objectstack-ai/objectstack/issues/37424#issuecomment-7234139193)): that no workspace customization package is built, and Q-a, that Setup's new permission sets and positions ask for a package. It supersedes in part ADR-0084's *Organization-level content* and ADR-0070 D3 and D4 for the same case, each clause quoted in a row added to the [Supersede table](#supersede-table), each record's Status line carrying a pointer of this date. Q-b and Q-d of that answer stand; ADR-0070 D1 stands, and the kernel defaults no create into this package; the platform pair `com.objectstack.kernel.custom` stays as [D3](#d3) has it, not created in this version. It lands by the hand-merge or authorized approval of the PR cut from #40333.
· **Amended in place** (2026-12-11, [ADR-0164](./0164-customer-agents.md), card [#40901](https://github.com/objectstack-ai/objectstack/issues/40901), on the maintainer's ruling of that day on objectstack-ai/cloud#5023, verbatim as that card records it: 「都同意」; the card's scope item, verbatim: 「agent 不再只走代码，仍不可覆盖（`allowOrgOverride`/环境覆盖保持关）」): `agent` is no longer one of the types ADR-0126 places outside the regimes as code, since an administrator may build an agent in a package the customer writes; it stays off [D2](#d2)'s "Which types" list, no declared override applies to one, and what [D6](#d6) refuses for it stands (the note of this date under D2's "Which types"). It lands by the maintainer's merge of the PR cut from #40901.
· **Amended in place** (2026-12-13, card [#41133](https://github.com/objectstack-ai/objectstack/issues/41133) of epic [#37424](https://github.com/objectstack-ai/objectstack/issues/37424), on the maintainer's re-ruling of question 1 on that epic, verbatim, as the card records it: 「按收窄版重裁」): one clarifying sentence is added to [D1](#d1)'s amendment of 2026-11-26 — lifecycle actions on a self-authored package are authoring actions, gated on `manage_metadata`, so they sit on Studio's side of the Studio/Setup split — with a note beside it on how that bullet's own "Disabling, enabling and deleting a package stay Setup's" and the sentence's "self-authored package" are read. D1's ruling itself is unchanged, and no other sentence of this record changes; which rows Studio's ⋯ menu gains and what stays in Setup → Packages are [ADR-0084](./0084-application-builder-information-architecture.md)'s, amended the same day. It lands by the hand-merge or authorized approval of the PR cut from #41133.
· **Amended by note** (2026-12-16, card [#41584](https://github.com/objectstack-ai/objectstack/issues/41584), on the maintainer's phase-1 console acceptance, recorded in hand-over comment [`7765975662`](https://github.com/objectstack-ai/objectstack/issues/34584#issuecomment-7765975662) on [#34584](https://github.com/objectstack-ai/objectstack/issues/34584), verbatim: 「对所有人都收掉」): the old Permission Set Grants entry and its page are retired from Setup for everyone, which overrides [D7](#d7)'s placement of the two assignment pages in the scope of `setup.access`; the note of this date under D7 says what is retired, what replaces it and what stays as written. It is an add-only note: no sentence of this record is rewritten. The note describes the navigation PR [#41659](https://github.com/objectstack-ai/objectstack/pull/41659) ships and lands after it. It lands by the hand-merge or authorized approval of the PR that carries it, Part of #41584.
· **Superseded in part by [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md)** (2026-12-17, card [#41793](https://github.com/objectstack-ai/objectstack/issues/41793), maintainer, verbatim: 「对于客户安装的软件包，其中的对象权限客户应该有完全的控制全」 and 「包括岗位和权限集的自定义」): [D6](#d6)'s second rule no longer means that an installed app's permission sets and positions cannot be customized. They are adjusted in place, under their own names, through a difference item of the app's paired `.custom` package; what the rule refuses, a same-name whole item of `permission`, `position` or `capability`, stands. [D10](#d10)'s object extension gains one key that reaches access, `sharingModel`, written by the pair alone. The notes of this date under D6 and D10 say what is superseded and what stays, and "Which types" in [D2](#d2) points at the D6 note; no sentence of this record is rewritten. It lands by the maintainer's merge of the PR cut from #41793.
· **Amended by note** (2026-12-19, card [#41899](https://github.com/objectstack-ai/objectstack/issues/41899), on the maintainer's words of 2026-12-18 on the agent page's screenshots of PR [#41779](https://github.com/objectstack-ai/objectstack/pull/41779), verbatim as that card records them: 「截图同意，但是我的问题是这个预览本身有价值吗」 and 「试运行等也应该拆到顶部tab吧，这里的设计预览很奇怪」, and on the maintainer's ruling of 2026-12-20 on the mockup, verbatim as card comment 7878152045 records it: 「认可,开关放「详情」顶部」): a type may contribute tabs of its own to the item page, and the agent is the first — a customer agent's test run, runs and background runs become top tabs of its page, and the agent loses its Preview tab and its canvas. The note of this date under [D1](#d1) says what changes and what stays. It is an add-only note: no sentence of this record is rewritten. It lands by the hand-merge or authorized approval of the PR that carries it, Part of #41899, ahead of the code PR.
· **Amended by note** (2026-12-20, card [#41414](https://github.com/objectstack-ai/objectstack/issues/41414), PR [#42340](https://github.com/objectstack-ai/objectstack/pull/42340), on the seat's ruling in claim amendment 1, record [`7882584918`](https://github.com/objectstack-ai/objectstack/issues/41414#issuecomment-7882584918) on that card): the pair's `relatedLists` has one exception to "Nothing is merged entry by entry" in [D10](#d10)'s note of 2026-11-24. An entry that shows a list and authors no `label` keeps the `label` of the replaced entry of that exact list, and nothing else of it, so the title that protocol 19.1 moves from a relationship field onto the owner's entry is not lost under a paired arrangement. The note of this date under [D10](#d10) states the exception and its bounds; a pointer to it is added in the 2026-11-24 note, and no sentence of this record is otherwise rewritten. It lands by the hand-merge or authorized approval of PR #42340, Part of #41414.
· **Amended by note** (2026-12-21, card [#40333](https://github.com/objectstack-ai/objectstack/issues/40333), on two rulings the maintainer gave, each by a tap: on 2026-12-17 at 03:50Z, as ruling record [`7794435020`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7794435020) carries it, verbatim 「A 一律存进「组织定制」」 on 「在设置里复制权限集，副本存进哪个包？」; and on 2026-12-20 at 07:52:21Z, as ruling record [`7882924148`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7882924148) carries it, verbatim 「改服务端，副本都进组织定制」 on 「决定在设置里复制权限集时，副本存进哪里」, which upholds the first after a measurement found the server refusing that landing): a permission set copied on Setup's permission-set page always lands in the organization customization package, without the ask, and the form says so before the save. This overrides the second sentence of [merge question 19](#decided-here-where-the-rulings-were-silent-for-the-maintainers-merge), which kept the landing-package choice for that copy. The permission-set copy door asks no dependency-closure question when the package it is given is the installed organization customization package, so the copy is judged as the plain create into that package is. The notes of this date under merge question 19 and in [D4](#d4) say what changes and what stays. It is an add-only note: no sentence of this record is rewritten. The note describes what PR [#42363](https://github.com/objectstack-ai/objectstack/pull/42363) (the server door, merged 2026-12-20 as `61864b9971`) and PR [#42489](https://github.com/objectstack-ai/objectstack/pull/42489) (the console, merged 2026-12-21 as `c1e522c0eb`) ship, and lands after them. It lands by the hand-merge or authorized approval of the PR that carries it, Part of #40333.
· **Amended by note** (2026-12-22, card [#42786](https://github.com/objectstack-ai/objectstack/issues/42786), on ruling record [`7942120532`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7942120532) on #42783, maintainer verbatim 「开发人员定制就不应该限制软件包」): the bullet "No kernel object is customizable in this version" of [D3](#d3) speaks of the customer's layer, and does not read on a package shipped as code that extends Users or Organizations. 19.0.0 shipped without the kernel whitelist, which was scheduled for v20 and now comes after the developer stage. The note of this date under that bullet says what it records and what it does not move. It is an add-only note: no sentence of this record is rewritten. It lands by the hand-merge or authorized approval of the PR that carries it.
· **Amended by note** (2026-12-23, card [#42515](https://github.com/objectstack-ai/objectstack/issues/42515), on the maintainer's ruling of 2026-12-22 at 21:21Z, given by a tap, as ruling record [`7968260606`](https://github.com/objectstack-ai/objectstack/issues/42515#issuecomment-7968260606) carries it, verbatim 「先整体检查,系统自带授权照收」 on 「「组织定制」装进另一个环境时,遇到对方没有的对象,怎么处理?(#42515)」): an install of the organization customization package's export judges every item before it writes one. If one is refused, no item is written, and one `422 INVALID_METADATA` lists each refused position and permission set with the objects the target does not have. By the ruling, a grant on a missing object is accepted when a permission set the platform ships in the target grants on that object too. The save door's own rule, older than the ruling and not part of it, also accepts one on an object that the set of the same name already published in the target's package grants on. Any other grant on a missing object is refused. This answers the paragraph "Not decided" of the 2026-12-21 note under [merge question 19](#decided-here-where-the-rulings-were-silent-for-the-maintainers-merge), except its last sentence; the note of this date there says what is ruled and what stays open, and [D3](#d3) and merge question 22 each gain a pointer to it. A third pointer of this date, in [D11](#d11), sends the reader of the **Close** bullet to the ADR-0150 D3 note of 2026-12-22 (card #42036). These are add-only: no sentence of this record is rewritten. The note describes what PR [#43530](https://github.com/objectstack-ai/objectstack/pull/43530) ships and lands after it. It lands by the hand-merge or authorized approval of the PR that carries it, Part of #42515.
· **Amended by note** (2026-12-23, card [#43814](https://github.com/objectstack-ai/objectstack/issues/43814), on the answer of the objectstack seat on that card, [comment 7989867356](https://github.com/objectstack-ai/objectstack/issues/43814#issuecomment-7989867356), which is not a ruling of the maintainer): an install of the organization customization package over a permission set that kept a grant on an object gone since stays accepted, as a save of that set is. The case was run through the install: the set then has the access the file gives, the grant opens nothing while the object is absent, and it is in force when the App is installed again. The second note of this date under [merge question 19](#decided-here-where-the-rulings-were-silent-for-the-maintainers-merge) says what was measured and names the pin; it takes up one of the two questions the first note of this date leaves under "Still not decided". It is an add-only note: no sentence of this record is rewritten. It lands by the hand-merge or authorized approval of the PR that carries it.
· **Amended in place** (2026-12-24, card [#42763](https://github.com/objectstack-ai/objectstack/issues/42763) of epic [#38172](https://github.com/objectstack-ai/objectstack/issues/38172), on four rulings the maintainer gave that day: by a tap at 00:01Z, as ruling record [`8013899317`](https://github.com/objectstack-ai/objectstack/issues/42761#issuecomment-8013899317) on #42761 carries it, verbatim 「开始，存进组织定制」; by a tap at 03:13Z, as ruling record [`8018737222`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-8018737222) on #42783 carries it, verbatim 「同事都能看到」; and in words at 04:45Z, as ruling record [`8020921410`](https://github.com/objectstack-ai/objectstack/issues/42761#issuecomment-8020921410) on #42761 carries them and [D3](#d3) quotes them; and by a tap at 07:03Z, as ruling record [`8024397878`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-8024397878) on #42783 carries it, verbatim 「能，和应用对象一样」): the interface stage starts, as the platform's standard ability opened for the platform's own objects. The organization customization package is their customer's layer: it also takes a new shared view of a platform object and a new field on Users and Organizations, with the standard field types and standard permissions. No platform pair is created ([D3](#d3), "The interface stage"; [D10](#d10); merge questions 24 to 32). It declares: no code card starts before the PR cut from #42763 is approved.
· **Amended by note** (2026-12-25, card [#45242](https://github.com/objectstack-ai/objectstack/issues/45242), on the maintainer's ruling of that day at 00:35:08Z, given by picking an option on a decision card in the project thread, verbatim as #45242 records it: 「都先存草稿」 on 「统一 Studio 里权限集和岗位的保存方式?」, the line under that option reading 「从哪里打开都是同一个页面,发布后才生效;改动中等,小修也要多点一次发布。」): in Studio, a person's Save on a package's permission set or position writes a draft, whether the item is opened from the menu's 访问 Access group or from 全部类型 All types, and the draft takes effect when the package is published. This is an exception to *One save model* in [D1](#d1)'s amendment of 2026-11-24, and one sentence of this date at the end of that bullet states it. The note carries a second exception, to *One address per item* in the same amendment, and one sentence of this date at the end of that bullet states it: a package's permission set or position opens on its address in the Access group, and its metadata address and the pillar address of a set redirect there and keep redirecting, so no bookmark is lost. [Merge question 13](#decided-here-where-the-rulings-were-silent-for-the-maintainers-merge) gains a pointer to it. The ruling does not name the address: the line under the option begins 「从哪里打开都是同一个页面」, which says one page and names no address. That page is the Access group's, as the card asks and the two code pull requests build. So this note decides which address is kept, and that part stands on the maintainer's approval of the pull request that carries it. An item that belongs to no package is not in the ruling: the card does not mention one, and this note changes nothing for it. It keeps its metadata address and its editor, its Save still takes effect at once, and its page says so before the save. Rolling back in History and deleting a position are not saves, and each still takes effect at once, after a question that says so. Setup saves as before: #45242 records that the decision card said none of its options changes how a permission set is saved there. Four passages of other records repeat the save rule without its exception and are read with it, and none of those records is edited here: [ADR-0084](./0084-application-builder-information-architecture.md)'s paragraph *What Pending counts*; the note of 2026-12-06 under D7 of [ADR-0086](./0086-authz-metadata-config-boundary-and-cross-package-composition.md), which says that the draft the package door writes for a permission set goes live by a person's Save; and the notes of 2026-11-24 in [ADR-0027](./0027-metadata-authoring-lifecycle.md) and [ADR-0037](./0037-live-canvas-draft-preview.md), which say that a person's Save in Studio's designers publishes the item. Three passages of other records give a permission set's page as its metadata address. They are read with the second exception, and none of them is edited here either: the same note under D7 of ADR-0086, which also has the old Access address with a `?surface=` link land on that page; the note of 2026-12-06 in the addendum of 2026-09-02 of [ADR-0130](./0130-release-artifact-as-co-ownership-boundary.md); and the note of 2026-12-06 in ObjectUI ADR-0056 (`ui/docs/adr/0056-permission-editing-studio.md`). In this record, the Status entry of 2026-11-24 for card #36891 has the permission set open its designer on its metadata address, and is read with that exception too. It is an add-only note: no sentence of this record is rewritten. The note describes what the two code pull requests of #45242 build: PR [#45564](https://github.com/objectstack-ai/objectstack/pull/45564) moves the item tools onto the Access group's pages, and the one that follows it opens an item from All types on those pages too, by the redirects above. In that second pull request a cross-package address (`/studio/~all/metadata/<type>/<name>`), which names no package, still opens an item that no package holds, in its editor. Where no such item has the name, it redirects to the Access address in the one package that holds the name, and asks which package where several do. Neither pull request is merged on this date, and the second waits for the approval of this note before it merges. Until it is merged, a Save from All types still takes effect at once, and the metadata address of a set or a position still opens a page of its own. It lands by the hand-merge or authorized approval of the PR that carries it, Part of #45242.
· **Amended by note** (2026-12-29, card [#46772](https://github.com/objectstack-ai/objectstack/issues/46772), on the maintainer's ruling of that day at 01:36Z, given by a tap, as ruling record [`8170649865`](https://github.com/objectstack-ai/objectstack/issues/46672#issuecomment-8170649865) on [#46672](https://github.com/objectstack-ai/objectstack/issues/46672) carries it, verbatim 「收翻译,只限这两个对象」 on 「要让“用户”和“组织”的改名对看中文的人也生效吗?」): the organization customization package of [D3](#d3) will take one more type, `translation`, and only an item whose keys name Users and Organizations and nothing else. For these two objects the ruling supersedes "a translation" in the list of what stays refused under "The interface stage" of [D3](#d3), and the sentence of merge question 31 that the translation of a patched label is not taken. The rest of that list stays refused, and so does a translation that names anything else. The note of this date under that list says what is taken, where it is judged and what Studio stores. Merge question 31 gains a note, and merge questions 18 and 29 each gain a pointer. It is an add-only note: no sentence of this record is rewritten. It declares; nothing of it is built when it merges. The code is the work of card #46672 and is to merge after this note. It lands by the hand-merge or authorized approval of the PR that carries it.
**Decided by**: the maintainer, 2026-10-30, in the desktop session that re-planned the epic, verbatim and
untranslated as epic #28236 records them — the direction 「方向定为包级覆盖：代码和 Studio 用同一机制，定制都进 .custom。」; the suffix 「同意 后缀改成 .custom」; the eight questions 「等我拍板的 8 个问题，全部同意」; the extension
fields 「扩展字段用 __c 后缀，只有 .custom 包能用。」; the item toolbar 「同意新增 2h「Studio 项工具栏」并放在 2a 之前」;
the Setup item tools 「setup 右侧这套界面，包括看版本历史的，本身就应该属于 studio」; the sequence 「我建议先等包级覆盖开发完，再考虑这个界面的修改」 and 「四个小问题 同意」; the fleet 「这些卡都可以放回车队开发吧」 · 「注意不能写epic车队才会认领」 (2026-10-31); the scope of Q1's refusal and `action`, 2026-10-31, on decision card [#28364](https://github.com/objectstack-ai/objectstack/issues/28364) (ruling record [`6540351677`](https://github.com/objectstack-ai/objectstack/issues/28364#issuecomment-6540351677)) — 「看的东西（视图、页面、报表、仪表盘），扩展包中不能覆盖吗？视图类和流程动作类有什么区别嘛」, 「没写这行声明、又恰好同名，是否建议统一规则，要么申明覆盖，要么禁止。这样会有什么坏处吗」, then 「同意」 to the uniform rule inside the dependency closure and to `action` following its ledger switch ([D2](#d2), [D9](#d9)). The 2026-10-30 boundary rulings the draft recorded (D1, D5, D6, the pairing idea under D3) are kept
where they are quoted. **Provenance a repository reader can reach**: epic #28236's body and its checklist
[`6530771225`](https://github.com/objectstack-ai/objectstack/issues/28236#issuecomment-6530771225); the row rulings of
the browser pass on [#27356](https://github.com/objectstack-ai/objectstack/issues/27356) as ruling record
[`6520616687`](https://github.com/objectstack-ai/objectstack/issues/27356#issuecomment-6520616687); the measurements on
[#28238](https://github.com/objectstack-ai/objectstack/issues/28238), [#28148](https://github.com/objectstack-ai/objectstack/issues/28148)
and [#28149](https://github.com/objectstack-ai/objectstack/issues/28149). The re-plan's own discussion has **no GitHub
record** beyond the epic's quotations — the maintainer's hand-review and hand-merge of this rewrite is its verification.
**Supersedes in part**: [ADR-0126](./0126-packaged-metadata-customization-model.md) D1, D4 wall 1 and §7.1 · [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D6 · [ADR-0005](./0005-metadata-customization-overlay.md) the five-type tier · [ADR-0048](./0048-cross-package-metadata-collision.md) §3.3 and §3.4, for a base's dependency closure · [ADR-0141](./0141-inter-app-dependency-declared-checked-before-install.md) D3's uninstall item · [ADR-0070](./0070-package-first-authoring.md) D3's prompt and D5's destination, for the paired case · [ADR-0084](./0084-application-builder-information-architecture.md) *Organization-level content* and [ADR-0070](./0070-package-first-authoring.md) D3 and D4, for the organization customization package (added 2026-12-09, card #40333) — each clause quoted in the [Supersede table](#supersede-table).
**Amends**: [ADR-0009](./0009-execution-pinned-metadata.md) (the resume reading of `executionPinned` — nothing reversed; [D9](#d9) delivers it) · [ADR-0029](./0029-kernel-object-ownership-and-platform-objects-decomposition.md) D7 (a contributed item is drawn greyed with its source package named in the base's Studio surface — [D3](#d3)).
**Builds on**: [ADR-0005](./0005-metadata-customization-overlay.md) (whole-document customizations; the registry
opt-in — superseded in part here), [ADR-0010](./0010-metadata-protection-model.md) (the protection envelope a packaged
item carries), [ADR-0048](./0048-cross-package-metadata-collision.md) (package id as identity; prefer-local resolution
— §3.3 superseded in part here; the 2026-10-08 addendum's one-name-per-deployment rule for the security catalog, which
[D6](#d6) keeps), [ADR-0070](./0070-package-first-authoring.md) (every authored item lives in a writable package; D3
"pick or create a base first" and D5's migration affordance — superseded in part here for the paired case; D6 retires
the package-less scope),
[ADR-0126](./0126-packaged-metadata-customization-model.md) (three regimes; the activation ledger
`sys_metadata_activation`; §9 — D1, D4 wall 1 and §7.1 superseded in part here, §7.4 moved by [D4](#d4), §9's first
bullet lifted in part by [D2](#d2)), [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D6 (managed
= sealed definitions; environment scope — the per-organization axis stays retired; D6 superseded in part here),
[ADR-0009](./0009-execution-pinned-metadata.md) (`executionPinned` — made real for `flow` by [D9](#d9); amended, not
superseded),
[ADR-0141](./0141-inter-app-dependency-declared-checked-before-install.md) (the declared dependency the paired
package carries; its D3 uninstall item superseded for the paired case by [D3](#d3)),
[ADR-0029](./0029-kernel-object-ownership-and-platform-objects-decomposition.md) D7/D9 (contributions; the extension
layer [D10](#d10) rides on; D7 amended here — a contributed item is drawn greyed with its source named, [D3](#d3)), [ADR-0142](./0142-ownership-queue-membership-claim-and-assignment-rules.md) D2 (queue
membership — the Setup page [D7](#d7) waits for).
**Governs**: the override declaration and the pairing constants in `packages/spec`; the metadata write and read doors
in `packages/metadata-protocol` (`packages/metadata-protocol/src/protocol-environment-rows.ts`,
`packages/metadata-protocol/src/protocol-packaged-base-refusal.ts`, `packages/metadata-protocol/src/protocol-authoring-gate.ts`,
`packages/metadata-protocol/src/protocol.ts`); the package and automation doors in `packages/runtime`
(`packages/runtime/src/domains/packages.ts`, `packages/runtime/src/domains/automation.ts`,
`packages/runtime/src/flow-clone.ts`); the automation engine's precedence, binding and resume
(`packages/services/service-automation/src/flow-precedence.ts`, `packages/services/service-automation/src/run-resume.ts`,
`packages/services/service-automation/src/engine.ts`); the object extension merge in `packages/objectql/src/registry.ts`;
the console's two authoring surfaces in `ui/packages/app-shell` — Studio (`views/studio-design/**`,
`ui/packages/app-shell/src/hooks/useStudioDesignGate.ts`) and Setup (`views/metadata-admin/**`, `views/setup/**`); the
QA checklist entries that drive the Setup designer as a door (`docs/qa/platform-checklist/areas/studio-authoring.json`
and neighbours). ⛔ It does not change the activation ledger's shape, the tenancy postures, or the organization axis
(ADR-0131 D1/D6 stand: no per-organization override).
**Consumers**: `domain:server` seats (the override core, P1), `domain:ui` seats (Studio and Setup cards), `domain:spec`
(the declaration and constants), the QA checklist maintainers, `content/docs` (the "then customize in Studio"
promise ADR-0126 §1.3 names), HotCRM (the first base a customer customizes).

---

## Context

Measured on `origin/main` `69ce01d7` (2026-10-31), code read, not run, except where a card's own measurement is cited
with its commit.

1. **Two editors per item** (the 2026-10-30 draft's finding, unchanged). Studio is four pillars (Data, Interfaces,
   Automations, Access) that design **7** metadata types — object, view, page, dashboard, report, flow, permission set
   — plus a create dialog, with no designer, for `dataset`, working per package with drafts and a publish review
   (ADR-0070). Setup → Metadata (`ui/packages/app-shell/src/views/metadata-admin/ResourceEditPage.tsx`) opens every
   item in one generic page — schema form, Source JSON, layered code / overlay / effective diff, history with rollback,
   audit, diagnostics, reset or delete — that saves at once. For the 7 pillar types the same item has two designers with
   two save models (#27356 row 19).
2. **The write door seals every item a managed package ships, for every type outside the five-type tier.**
   `packages/metadata-protocol/src/protocol-packaged-base-refusal.ts#refusePackagedBaseOverride` refuses a save onto an
   item the artifact loader registered, `403 NOT_OVERRIDABLE`, with the sentence
   `packages/metadata-protocol/src/packaged-base-regime.ts#managedItemSealedSentence` chooses per ADR-0126 regime; a
   write that names a read-only base answers `ITEM_LOCKED`. The guard is the registry's `allowEnvironmentOverlay`
   alone (`packages/spec/src/kernel/metadata-plugin.zod.ts#allowEnvironmentOverlay`): `view`, `dashboard`, `report`,
   `translation`, `email_template` may be overlaid by an environment row of the same name; every other type's packaged
   item admits nothing but a sibling under a new name. So Studio cannot change HotCRM's flow, and Setup's "customize"
   of HotCRM's view writes a row that belongs to **no package**.
3. **A package-less overlay row does not travel.** The row Setup writes is `sys_metadata` with `package_id` NULL
   (`packages/metadata-core/src/objects/sys-metadata.object.ts`; the uniqueness index
   `packages/metadata-protocol/src/migrations/overlay-index.ts` folds that NULL to `''`). `GET /packages/:id/export` of
   HotCRM does not carry it, no other environment receives it, and nothing in git records it. The 2026-10-30 walkthrough
   that re-planned the epic put it in one line (epic #28236 速读, verbatim): 「Setup 写的是不随包走的「无包覆盖行」」.
4. **A clone double-runs.** `packages/runtime/src/flow-clone.ts` strips the ADR-0010 envelope
   (`packages/spec/src/kernel/metadata-protection.zod.ts#MetadataProtectionFields`) and writes the copy with
   `packages/runtime/src/flow-clone.ts#FLOW_CLONE_STATUS` = `'draft'`, which is a lifecycle label and not an off-switch — its own notice says the copy runs
   beside the original. #28149 measured it at `d6c0a75f1a`: `showcase_urgent_task_alert` and its `_copy` both ran on one
   record change; the copy lands package-less, the scope ADR-0070 D5 retired.
5. **A same-named item in a dependent package silently replaces the base's** (#28238, measured at `d6c0a75f1a`). A
   writable package declaring `dependencies: { "com.example.showcase": "*" }` published a `view` named
   `showcase_task.default` with two columns; `?package=com.example.showcase` served the base's six, the dependent's own
   read two, and the **package-less read and the base app's list served two**, stamped `_packageId:
   com.example.showcase`. Where: `packages/metadata-protocol/src/protocol-environment-rows.ts#packagelessAddress` —
   a package-less read whose stored rows bind exactly one package serves that package's row, and the code package that
   ships the name is not a candidate; reached through `packages/metadata-protocol/src/protocol.ts#packagelessReadAddress`
   and ordered by `packages/metadata-protocol/src/protocol.ts#servedOverlayRowCandidates`. ADR-0048 §3.3 calls the
   context-free read "best-effort"; here it hands the vendor's app to whichever package wrote second, with no
   declaration and no marker.
6. **A flow's armed body is the loader's, and a stored row of its name is shadowed.**
   `packages/services/service-automation/src/flow-precedence.ts#resolveFlowPrecedence` ranks a packaged contender over a
   runtime one within a name the loader's set holds (ADR-0126 §2, "never an overlay read path"), warns once, and never
   dispatches the shadowed body. The remedy it prints is the regime's: clone under a new name, or switch the packaged
   flow off. There is no declared way for a customer's flow to **be** HotCRM's flow.
7. **A suspended run resumes on HEAD, not on the version it started on.**
   `packages/services/service-automation/src/run-resume.ts#resolveResumeTarget` reads `flows.get(run.flowName)` — the
   registered definition by name — and answers `RUN_NOT_FOUND` when the node id no longer exists in it. The engine keeps
   an in-process version list per name and `sys_metadata_history` keeps every version with
   `packages/metadata-protocol/src/sys-metadata-repository.ts#getByHash` (ADR-0009 §2.2), but nothing in
   `packages/services/service-automation/src` reads `getByHash`. ADR-0009 §2.1 pinned `flow` so that "Step executions
   can pause across redeploys"; the resume does not deliver it. Replacing a flow's definition under a suspended run is
   therefore unsafe today, which is why flow customization waits for [D9](#d9).
8. **Object extension exists, at package grain, with no reservation of names.**
   `packages/objectql/src/registry.ts#mergeObjectDefinitions` merges `fields`, `validations` and `indexes` additively and
   lets `label`, `pluralLabel` and `description` override last-writer-wins (ADR-0029 D9.2a's scalar yield aside); the
   declaring shape `packages/spec/src/data/object.zod.ts#ObjectExtensionSchema` is strict with exactly those keys plus
   `extend` and `priority`. Any package may extend any object, under any field name: a vendor's next version can take a
   name a customer's extension already uses.
9. **The paired package's namespace would be derived wrong.** The install primitive
   (`packages/metadata-protocol/src/protocol-package-install.ts#installPackage`) derives a missing `manifest.namespace`
   with `packages/spec/src/kernel/namespace-prefix.ts#deriveNamespaceFromPackageId`, the last dot-segment of the id: for
   `hotcrm.custom` that is `custom`, a namespace no object of the pair may carry and one every customer's `.custom` would
   share. An explicitly declared namespace always wins.
10. **Uninstall reads one relation.** `packages/objectql/src/registry.ts#uninstallPackage` refuses a package whose
    object another package extends (`packages/objectql/src/registry.ts#PackageUninstallExtendedError`, ADR-0029) and
    nothing else; ADR-0141 D3 defers uninstall protection for a declared dependent by name. A base uninstalled under its
    `.custom` would strand every override in it.
11. **The operational switch and the clone live only in Setup** (ADR-0126 §7.4; the 2026-10-30 draft's Context §5):
    `ui/packages/app-shell/src/views/setup/PackagedAutomationPage.tsx` carries the ledger toggle
    (`POST /api/v1/automation/<name>/toggle`, gated by
    `packages/runtime/src/domains/activation-gate.ts#refuseUngrantedActivationWrite`) and the clone. In Studio a
    read-only package's flow shows a locked definition switch beside a status chip that reads the ledger — #28148
    measured them disagreeing (「状态: 已停用 — 不会运行」 next to 「🔒 已启用」).
12. **The app → Studio bridge** draws "Open {app} in Studio" for a read-only package since PR
    [#28076](https://github.com/objectstack-ai/objectstack/pull/28076) (merged 2026-10-30, `6b125a7a`) — the draft's
    [D5](#d5), landed ahead of the record.
13. **Setup's metadata pages carry administration**: position holders
    (`ui/packages/app-shell/src/views/metadata-admin/PositionHoldersSection.tsx`) and permission-set assignment
    (`ui/packages/app-shell/src/views/metadata-admin/AssignedUsersSection.tsx`) render inside item pages; queue
    membership has no Setup page at this head (ADR-0142 D2).

The question the 2026-10-30 draft answered was where the line between Studio and Setup runs. The walkthrough of the
same day asked the prior question — **where does a customer's change to an installed package live** — and the maintainer
answered it for code and Studio at once: 「方向定为包级覆盖：代码和 Studio 用同一机制，定制都进 .custom。」

## Decision

### D1 — Studio owns all metadata; Setup owns the deployment's administration {#d1}

**Studio = the developer's surface: design, catalog, source, layers, references, history with rollback, audit,
diagnostics — all 30 types.** The four pillars stay the designers for the types they cover; an **"All metadata"** area
joins them, per package and across packages, holding what `views/metadata-admin` holds today: the type directory,
lists, the generic item page. A pillar type opened from the directory opens its pillar. *(These two sentences are
replaced by the 2026-11-24 amendment at the end of this decision: the area is the only entry, and no item opens a
pillar.)* **The item tools Setup's right
side offers today belong to Studio, on every pillar item, ahead of any customization work** — maintainer, verbatim:
「setup 右侧这套界面，包括看版本历史的，本身就应该属于 studio」 and 「同意新增 2h「Studio 项工具栏」并放在 2a 之前」
(#28239, N-05). On an item of a read-only package the five tools are read-only: layers, references, history, audit and
source are shown, and rollback, source save, reset and delete are offered only on the writable package open in Studio —
each of those writes a package-less row, and [D11](#d11) closes that write.

**Setup = the administrator's surface: people and organization, assignments, runtime configuration, operations.**
Users, organizations and business units, roles, position holders, permission-set assignment, queue membership,
delegated administration; datasources, system settings, app installation and marketplace, licences; deployment-wide
operational overviews. **Setup carries no metadata editor and no metadata catalog.** *(Narrowed 2026-11-26 for one
catalog, the cross-package environment directory: the amendment of that date at the end of this decision.)* The "Setup → Metadata" routes
retire behind redirects into Studio once [D7](#d7) has landed.

Maintainer, verbatim (2026-10-30): 「我认为还是应该在 studio」 (on the catalog, source, layers, history and diagnostics);
「studio 是给开发人员用的， setup 时给管理员用的」.

Not taken: (a) *Setup keeps the catalog as the "environment view" and Studio keeps the pillars* — the catalog's tools are
a developer's, and two homes for one item is the defect; (b) *everything metadata-shaped into Studio including the
administration reached through metadata pages* — rejected by [D7](#d7): holders, assignments and membership are
administration and get Setup pages of their own.

**Amended 2026-11-24 — the "All metadata" area is Studio's only entry, and an item opens on its metadata address,
filling the content pane** (card [#36891](https://github.com/objectstack-ai/objectstack/issues/36891) of epic
[#36890](https://github.com/objectstack-ai/objectstack/issues/36890); maintainer, verbatim:
「元数据列表如果全部改成点击之后弹出全屏的详情页呢？是不是对象流程这些可以用同一种风格，顶部的导航也不需要了。」 ·
「对象弹出之后不用再下拉了吧？关闭回到列表重新选就行。」 · 「也不需要在应用打开的按钮。」 · 「上一个下一个可以保留」 ·
「我们说的弹出窗口全屏，应该是右侧全屏对吧，左侧菜单和前端一样可以折叠。」; and, on the two decision cards that carried
the epic's fifteen numbered decisions, 「全部按建议」 — 1–9 at 06:36Z, 10–15 at 08:03Z). The two sentences marked above
are superseded. The rest of this decision stands: Studio owns all metadata, Setup owns the deployment's
administration, the item tools are Studio's, and both *Not taken*. "All 30 types" reads as every registered type —
32 at `origin/main` `151e8123`, listed in
[ADR-0084](./0084-application-builder-information-architecture.md)'s type-to-group table. **The amendment declares;
the epic's children implement it, and until they land the code still draws the pillars.** A decision is cited below
by its number in the epic's table; the discussion has no GitHub record beyond the epic's quotations.

- **One entry, no pillars.** Studio's navigation is the left menu of ADR-0084 as amended the same day: six groups
  that follow the spec's registered domains, a type's row opening that type's list in the content pane. The four
  pillars, and the "All metadata" tab that sat beside them, are no longer places. What the area held — the type
  directory, the lists, the item page, history, diagnostics — is what Studio is, and the directory's grouping is the
  menu. The Interfaces pillar is retired by its own card,
  [#36502](https://github.com/objectstack-ai/objectstack/issues/36502), ahead of this epic's menu; this amendment
  neither waits for that card nor repeats it. Data, Automations and Access go with this epic.
- **The item fills the content pane; the menu stays.** An item opened from a list fills the pane to the right of the
  menu — the whole pane, not a dialog over the page and not a side sheet. The menu stays, and collapses the way the
  app's sidebar does (maintainer, 06:31Z, above). The object, the flow and the permission set open **their
  designers** this way: the designer is that item's page, without the list column it carried as a pillar, because
  that type's list is now reached from the menu.
- **One address per item.** An item's address is its metadata address, `/studio/<package>/metadata/<type>/<name>`,
  and its type's list is `/studio/<package>/metadata/<type>`. An item that opens in Studio opens there and nowhere
  else; the two types that open in an app instead are below. A pillar
  address (`/studio/<package>/data?surface=object:<name>` and its Automations and Access siblings) redirects to the
  item's metadata address — each type switching in the change that mounts its designer there — and keeps redirecting
  after the pillar routes are deleted, so no bookmark is lost (merge question 13). `?package=`,
  `?scope=environment` and `?review=1` keep the meaning they have today.
  **Exception, 2026-12-25 (card [#45242](https://github.com/objectstack-ai/objectstack/issues/45242)):** a package's
  permission set or position opens on its address in the menu's Access group,
  `/studio/<package>/access-sets?set=<name>` or `/studio/<package>/access-positions?position=<name>`, and its metadata
  address and the pillar address of a set redirect there and keep redirecting, so no bookmark is lost; the line under
  「都先存草稿」, the option the maintainer picked that day, begins 「从哪里打开都是同一个页面」 (both verbatim, as the card
  records them), that page is the Access group's, and the ruling names no address, so this exception stands on the
  maintainer's approval of the pull request that carries it (merge question 13).
- **Changing item (decision 7).** × at the top left returns to the list, with its search, filters, sort and scroll
  position as they were; ‹ › at the top right open the previous and the next item; ⌘K opens any item by name. The
  item's page carries no item switcher and no "open in app" button (maintainer, above).
- **The ‹ › order is the list's (decision 10).** The list's search, filters and sort are in the list's address, and
  the item's address carries that list context: ‹ › walk the list as the person filtered and sorted it, and a
  refresh keeps the walk. An item opened with no list context — a pasted address, ⌘K, a link from another page — is
  walked in name order.
- **Leaving with unsaved edits (decision 12).** The item's page registers its edits with the console's one guard
  (`ui/packages/app-shell/src/chrome/unsavedEdits.ts#registerUnsavedEdits`,
  `ui/packages/app-shell/src/chrome/unsavedEdits.ts#confirmUnsavedLeave`): ×, ‹ ›, the left menu, an in-app link, a
  refresh and closing the tab all ask first. The browser's Back does not, by the platform's standing convention — the
  console mounts `BrowserRouter`, which gives no way to veto it — and Studio adds no history workaround of its own.
- **The item tools are tabs (decision 8).** The tools this decision gives Studio are tabs of the item's page, not
  side sheets: references and history are tabs, audit is read inside History, and the layered comparison inside
  Source, which a principal who cannot write can still open. The draft review is a status label in the page's
  header, and `?review=1` still opens it. "On every pillar item" above reads as on every item, a designer's page or
  the generic one. A type with an editing canvas keeps its Preview tab, which is that canvas (decision 4).
- **One save model (decisions 1 and 14).** A person's Save on the generic item page takes effect at once, as it has
  in the designers since epic [#36510](https://github.com/objectstack-ai/objectstack/issues/36510): the two save
  models of Context §1 become one. An AI's change stays a draft: the page shows the AI's draft version and says so,
  the person's Save publishes it with their own edit, and discarding the AI's changes is offered. A human draft that
  exists when this lands is not published by the change: it is marked as having unpublished changes, and a person
  publishes or discards it, item by item.
  **Exception, 2026-12-25 (card [#45242](https://github.com/objectstack-ai/objectstack/issues/45242)):** by the
  maintainer's ruling of that day (verbatim, as the card records it: 「都先存草稿」), a person's Save in Studio on a package's
  permission set or position writes a draft and publishes nothing, wherever the item is opened from, and the draft takes
  effect when the package is published; an item that belongs to no package is not in the ruling (the card does not
  mention one), and its Save still takes effect at once.
- **A dashboard or a report opens in the app (decisions 3, 6 and 15).** Maintainer, verbatim:
  「报表、仪表盘这些开发好的，可以页显示列表，点击之后直接弹出前端的设计页面吗？」 A dashboard's or a report's row opens
  the item in an app's own edit state — the page an end user sees, in editing — and × there returns to Studio's list. Which app, in order:
  ① the remembered app, when it belongs to the current package or its menu holds the item; ② otherwise the first
  app the current package publishes; ③ when there is neither, or the item belongs to no package, Studio's generic
  item page. That the person came from Studio travels in the address, as a parameter and not as navigation state,
  so × still returns to Studio's list after a refresh. `view`, `page` and `app` open Studio's generic editor for now
  (decision 3).
- **"New" on the dashboard list and on the report list (decision 13).** Neither list creates the item in Studio;
  each sends the person to where the app creates one, in the app the rule above chooses.
  - **Dashboard** → that app's design mode, opened on "Add menu item → Dashboard" (添加菜单项 → 仪表盘). Maintainer,
    verbatim, on the decision card 「Studio 仪表盘、报表列表的『新建』怎么做？」: 「新建跳到设计模式加菜单」. This is epic
    [#36359](https://github.com/objectstack-ai/objectstack/issues/36359)'s rule reached from a second door: a
    dashboard is created in design mode's "Add menu item" and lands on the menu position made for it, so none is
    left off every menu.
  - **Report** → the app's own new-report page, `/apps/<app>/reports/new`. The answer above named design mode for
    both lists; for a report it is read together with the ruling of the day before on
    [#36692](https://github.com/objectstack-ai/objectstack/issues/36692) — maintainer, verbatim: 「照 Twenty 分开」 —
    which made report editing its own entry, mutually exclusive with design mode. PR
    [#36848](https://github.com/objectstack-ai/objectstack/pull/36848) landed it on 2026-11-24: design mode links
    existing reports and no longer creates one, and "new report" is on the app's report list. An app lists its
    reports whether or not a menu holds them, so a report created there is not orphaned the way a dashboard without
    a menu entry is.
  - **The three rulings stand together**: #36359 for where a dashboard is created, #36692 for where a report is, and
    decision 13 for what Studio's two "New" buttons do with them. After decision 13 was ruled the maintainer asked
    (08:09Z, verbatim: 「新建报表从设计模式里移走了，这是之前的决定，现在建议调整吗」); the answer given was to keep the
    #36692 ruling (epic comment
    [`7125835005`](https://github.com/objectstack-ai/objectstack/issues/36890#issuecomment-7125835005)), and
    decision 13 stands as written unless the maintainer overrides it. Moving "new report" back into design mode
    would reverse #36692's ruling, which is the maintainer's to make.
- **Scope (decisions 5 and 9).** The scope unit is still the package, its pair included ([D3](#d3)). Studio is opened
  on one package and is the development surface of that package's app; its top-left control returns to the app and
  names the current package's app (ADR-0084, amended). Studio's landing page — the package cards at `/studio` — is
  removed by its own card, each entry it carries moved first; [D3](#d3)'s line per package is one of them.
  *(Amended 2026-11-26: the second sentence is reworded — Studio is the entry for developing that package, and the
  top-left control sits beside a restored package switcher. See the amendment of that date below.)*

Where each of the epic's fifteen decisions is written:

| # | Decision | Written in |
|:---|:---|:---|
| 1 | The generic item page saves at once; an AI's change stays a draft | this amendment, *One save model*; the mechanics are #36902's |
| 2 | Lists gain a "modified" column, empty for an item a code package ships; "has a draft" reads the existing `GET /api/v1/meta/_drafts` | not this record's: #36894, #36898 |
| 3 | `view`, `page` and `app` stay on the generic editor; a dashboard or a report with no app falls back to it | this amendment, *A dashboard or a report opens in the app* |
| 4 | A type with a canvas keeps its Preview tab | this amendment, *The item tools are tabs*; its default tab and shared save are #36901's |
| 5 | The scope unit is the package with its pair; the top left names the current package's app | this amendment, *Scope*; ADR-0084 |
| 6 | Which app opens a dashboard or a report | this amendment, *A dashboard or a report opens in the app* |
| 7 | Changing item: ×, ‹ ›, ⌘K; no switcher | this amendment, *Changing item* |
| 8 | The six side sheets become tabs; `?review=1` is kept | this amendment, *The item tools are tabs* |
| 9 | Studio's landing page is removed | this amendment, *Scope*; [D3](#d3); ADR-0084 |
| 10 | The ‹ › order | this amendment, *The ‹ › order is the list's* |
| 11 | The menu's six groups | ADR-0084, with the type-to-group table |
| 12 | The browser's Back is not intercepted | this amendment, *Leaving with unsaved edits* |
| 13 | "New" for dashboards and reports | this amendment, *"New" on the dashboard list and on the report list* |
| 14 | Human drafts that exist at rollout | this amendment, *One save model* |
| 15 | "From Studio" travels in the address | this amendment, *A dashboard or a report opens in the app* |

**Amended 2026-11-26 — Studio is the entry for developing one package; what is global is Setup's** (card
[#37451](https://github.com/objectstack-ai/objectstack/issues/37451) of epic
[#37424](https://github.com/objectstack-ai/objectstack/issues/37424); maintainer, verbatim, as that epic records
them: 「App Studio 就是开发软件包的入口吧」, and on the epic's decision 12, 「同意」; and the same day, on what that
decision had left open, 「同意」 again). The frame, the menu and the places
are [ADR-0084](./0084-application-builder-information-architecture.md)'s, amended the same day. This decision is
touched in two places, and the rest of it stands. **The amendment declares; the epic's cards implement it.**

- **Scope.** Studio is opened on one package and is the entry for developing that package, whether or not the
  package publishes an app. The scope unit is unchanged: the package, its pair included ([D3](#d3)). The top-left
  control still returns to the app. It is the first control of the top left's second row, beside a package
  switcher — restored, with "New package" — that names the open package and folds a pair under its base, as
  [D3](#d3) says.
- **What is global is Setup's (the epic's decision 12).** Studio develops one package; Setup runs the organization
  and holds what is global. One thing this decision gave Studio is to move to Setup on that line: the
  cross-package environment directory, to a Setup group that holds access pages (question 5 on #37424, ruled the
  same day: [comment 7187264388](https://github.com/objectstack-ai/objectstack/issues/37451#issuecomment-7187264388)).
  Until it moves, "Setup carries no metadata editor and no metadata catalog" holds as written. Once it moves, that
  sentence is narrowed by this one directory and by no editor: an item listed there still opens in Studio.
- **Diagnostics stays Studio's.** The epic's decision 12 also moved the Diagnostics page to Setup. That was set
  beside the 2026-10-30 ruling quoted above — 「我认为还是应该在 studio」, on the catalog, source, layers, history
  and diagnostics — and the maintainer ruled that the earlier word holds (the same record). On a package the
  page reads that package. Setup → Diagnostics keeps the records of the running system and gains no metadata
  page.
- **Not changed here.** Disabling, enabling and deleting a package stay Setup's (question 1 on #37424, ruled the
  same day; the same record). Datasources were Setup's already; Studio's menu is to stop drawing a row for them
  (ADR-0084).
  *(Clarified 2026-12-13, card [#41133](https://github.com/objectstack-ai/objectstack/issues/41133), on the maintainer's
  re-ruling of that question, verbatim: 「按收窄版重裁」. Lifecycle actions on a self-authored package are authoring
  actions, gated on `manage_metadata`, so they sit on Studio's side of the Studio/Setup split. D1's ruling itself
  is unchanged; the rows Studio's ⋯ menu gains, and what stays in Setup → Packages, are
  [ADR-0084](./0084-application-builder-information-architecture.md#amendment-2026-11-26-overview)'s. Two readings go
  with that sentence. First, this bullet's own "Disabling, enabling and deleting a package stay Setup's" records
  question 1 as it was first ruled. It is left as written and is read with this note: by the re-ruling the three are
  reachable from Setup → Packages and from Studio's ⋯ menu on the open package alike, while installing, importing,
  upgrading and uninstalling a package stay Setup's. Second, "a self-authored package" is narrower than where
  Studio draws the rows, which the served verdicts decide (item 1 of the ruling, as ADR-0084 quotes it): Delete only
  on a `writable` package, one authored in this environment, and Disable from `disableable`, which the server also
  gives a module of an installed app. Studio's menu therefore disables and enables such a module too, behind the
  same `manage_metadata` gate.)*

> **Note (2026-11-28, [#37245](https://github.com/objectstack-ai/objectstack/issues/37245), from
> [#37238](https://github.com/objectstack-ai/objectstack/issues/37238)).** The amendment above reads "All 30 types" as
> every registered type, and counts 32 at one commit. That number is a reading of that commit, and this decision keeps
> no count: the registry has gained types since (`ai_context`, then `form` and `knowledge_source`) and will gain more.
> "Every registered type" is each entry of
> `packages/spec/src/kernel/metadata-plugin.zod.ts#DEFAULT_METADATA_TYPE_REGISTRY`, however many there are.
> [ADR-0084](./0084-application-builder-information-architecture.md)'s type-to-group table lists them by group, and
> the dated notes under that table say at which commit each reading was taken and which registered type has no row
> yet. This note states no new count.

> **Note (2026-11-24, epic [#36359](https://github.com/objectstack-ai/objectstack/issues/36359)).** D1 and the amendment above
> speak of Studio. The running app is an editing surface too, for a workspace administrator. The maintainer's words
> on the epic (2026-11-22), quoted in part: 「我同意先做页面上的「编辑」」 · 「按这个改，重画」 · 「而且不需要 studio
> 打开了」. What is edited there, without opening Studio:
>
> - **The app's layout, in design mode** (`ui/packages/app-shell/src/layout/designMode.tsx`), entered from the
>   app-name menu ([D5](#d5)'s note of the same date) and never offered on a phone. It edits the app's menu
>   ([#36363](https://github.com/objectstack-ai/objectstack/issues/36363)) and, on an object's pages, which actions are pinned
>   in the header ([#36366](https://github.com/objectstack-ai/objectstack/issues/36366), the object's `actionLayout`,
>   [D10](#d10)'s notes). Changes are staged: Save commits them together, Cancel drops them.
> - **A dashboard, on its own page** ([#36372](https://github.com/objectstack-ai/objectstack/issues/36372)), and **a report, on
>   its builder page** ([#36374](https://github.com/objectstack-ai/objectstack/issues/36374)). Each has its own Save. Design
>   mode and these two editors exclude each other
>   ([#36692](https://github.com/objectstack-ai/objectstack/issues/36692)).
> - **A list or kanban view's settings, on the view**
>   ([#35955](https://github.com/objectstack-ai/objectstack/issues/35955),
>   [#36370](https://github.com/objectstack-ai/objectstack/issues/36370)).
>
> Each save is one item's. The item's draft is written with the first-write pin and that item is published in the
> same act (`ui/packages/app-shell/src/views/runtime-metadata-persistence.ts#saveAndPublishRuntimeMetadata`, ruling
> record [`7058616478`](https://github.com/objectstack-ai/objectstack/issues/35955#issuecomment-7058616478)). Over a draft
> already pending on the item nothing is written and the save says so: a draft left in Studio is never overwritten,
> and never published on its saver's behalf. Every write is judged again by the server's metadata doors.
>
> Where a save lands follows [D2](#d2) and [D3](#d3) for the menu, the action arrangement and a dashboard: the
> item's own package when the server lists it writable, otherwise the paired `.custom` package, asked of the ensure
> door. There the app and a dashboard are written as declared overrides, and the action arrangement as the pair's
> object extension ([D10](#d10)). A view created in the app is saved into the app's package when that is writable,
> otherwise into its pair. A report's save, and a change to an existing view's settings, name no package: the server
> addresses the item's stored row in a package when its rows are bound to exactly one, and the package-unbound row
> otherwise.
>
> Built by [#36397](https://github.com/objectstack-ai/objectstack/pull/36397) (the mode),
> [#36437](https://github.com/objectstack-ai/objectstack/pull/36437) (the menu),
> [#36629](https://github.com/objectstack-ai/objectstack/pull/36629) (the action arrangement),
> [#36405](https://github.com/objectstack-ai/objectstack/pull/36405) (the dashboard),
> [#36644](https://github.com/objectstack-ai/objectstack/pull/36644) (the report builder),
> [#36411](https://github.com/objectstack-ai/objectstack/pull/36411) (the kanban's view settings) and
> [#36848](https://github.com/objectstack-ai/objectstack/pull/36848) (the two editors apart from the mode). D1 and the
> amendment above are left as written; read "Studio owns all metadata" with this note.

> **Note (2026-12-19, card [#41899](https://github.com/objectstack-ai/objectstack/issues/41899)).** The amendment of
> 2026-11-24 names the item tools as tabs (decision 8) and says that a type with an editing canvas keeps its Preview tab,
> which is that canvas (decision 4). Read both with this note; no sentence above is rewritten.
>
> - **A type may contribute tabs of its own.** They sit after Details and before References, in the order the type
>   gives, after Preview and Related where the type has them. Each has its own `?tab=` address, is offered only to the callers its gate admits, and may carry a mark on
>   its label. The item page's one tab strip (`ui/packages/app-shell/src/views/item-tools/ItemToolTabs.tsx`) draws
>   them as it draws the others; the type draws their bodies. References, History and Source stay as decision 8 has
>   them.
> - **The agent is the first.** A customer agent, for a caller the run routes admit (`manage_metadata`), gets three:
>   Test run, Runs and Background, the run surfaces ADR-0164 (test run, runs) and ADR-0165 (background) give it.
>   Their rules are unchanged: a draft runs only as saved and only as a preview, nothing calls a model until the
>   person presses Run, and the Background tab's status read calls no model.
> - **The agent has no canvas.** Its Preview tab held a summary that repeated the form, beside the run surfaces; it
>   was not an editing canvas in decision 4's sense. The tab and the canvas retire: Details is the full-width form,
>   and what only the summary carried moves onto the form or the page (the tools note under the skills picker, the
>   background tab's idle mark on that tab's label). The activation switch (card #41034), which only the summary drew,
>   sits at the top of the Details tab, for the agents and callers it shows for today, with its gate and its logic
>   unchanged; the maintainer ruled that place on 2026-12-20, 「认可,开关放「详情」顶部」 (card comment 7878152045).
>   A platform agent, a create draft, or a caller the run routes do
>   not admit gets Details, References, History and Source; a platform agent's "Try in chat" moves to the page header.
> - **Old addresses keep working.** `?tab=preview` on an agent opens Test run where it is offered, and Details
>   otherwise.
> - **Every other type is unchanged.** A type whose canvas is where it is edited keeps its Preview tab as decision 4
>   says. The flow designer's own tabs stay on their own path; moving them onto the shared one is not part of this
>   note.

### D2 — One mechanism: a customization of an installed package is an item of its paired `.custom` package, and overriding an existing item is a declaration in that item's body {#d2}

**Where a customization lives.** Every change a customer makes to an installed base — HotCRM — is an item of the
customer's paired writable package **`<base>.custom`** ([D3](#d3)): a new item, an override of an existing item, or an
extension of a base object ([D10](#d10)). Code and Studio use the one mechanism: what a developer writes into
`hotcrm.custom` in a repository and what an administrator does in Studio produce the same package, which is exported
(`GET /packages/:id/export`), committed, reviewed and deployed to another environment as any package is (ADR-0070 D4).
Maintainer, verbatim: 「方向定为包级覆盖：代码和 Studio 用同一机制，定制都进 .custom。」 A dependent package a vendor or partner
ships adds items under its own names; it never declares an override (the refusal paragraph below).

**How an existing item is overridden — by declaration, in the body.** An item of the base's paired `.custom` package
([D3](#d3)) that carries the base's name and declares in its own body

```ts
overrides: { package: '<base package id>', basedOn: '<the base package's manifest.version the override was taken from>' }
```

replaces the base's item **whole** for every read that serves the base's name ([D8](#d8)). The declaration lives in the
item document — not in a manifest list, not in a side table — so it travels with the item through export and git, and
the `.custom` manifest needs no index of what it overrides (Q2, 「全部同意」: declaration in the item body). `package`
names the base; `basedOn` records which version of the base **package** — its `manifest.version`, not a history version
of the item — the author started from (ruling record 6549129352 on #28404, aligned here). **`basedOn` is recorded and
never gates** (epic #28236, *Not in this epic*: upgrade diff / `basedOn` checking, recorded only). **One reader is
admitted, as advice** (amended 2026-11-06, decision D2 on objectstack-ai/cloud#3652): a base's **upgrade plan** — the
preview of a base upgrade before it runs — may list as advisory findings (a) a `.custom` item whose declared override
names a base item the upgrade changes between the installed and the new version ("this override hides a vendor
change"), and (b) an override whose `basedOn` is not the installed base's `manifest.version`. On either finding no door
refuses, no token is asked, and nothing is merged, rebased or rewritten automatically; the upgrade proceeds as it would
without it, and re-basing stays the customer's act. The plan carries both findings in an **advisory class** that its
refusal never reads and that no finding-set token covers, so neither becomes a gate by sharing a response with a
refusing finding. The finding is not the base-upgrade interception ADR-0141 D3 defers, because it refuses nothing, and [D3](#d3)'s `^<major>`
reasoning (merge question 1) is unchanged. Whole-document
replace is ADR-0005's binding principle 3 and ADR-0131 D6's O rule carried over unchanged: no field-level patch, no
three-way merge — the author who changes one column ships the whole view.

**Undeclared same-name is refused at publish — one rule for the whole dependency closure** (Q1; scope ruled 2026-10-31
on decision card [#28364](https://github.com/objectstack-ai/objectstack/issues/28364)). Inside a base's dependency closure, an item of **any** dependent package — the
paired `.custom` or an ordinary dependent such as a partner's extension — that bears a base item's name **without** the
declaration is refused when its package publishes, for every overridable type alike. For the paired `.custom` the
refusal names both fixes: declare the override, or rename the item; for any other dependent it names the one fix it has:
rename. It is never served as a silent replacement and never kept as "that package's own item" under the base's name.
**The declaration is admitted from the paired `.custom` alone** (ruled **A** on decision card #28390, 2026-10-31, ruling
record 6542177429; the rider of ruling record 6540351677 that opened it to any package in the closure is withdrawn): a
dependent that carries `overrides` is refused at publish, at `os validate` and at the install door — the three points
[D10](#d10) uses for `__c` — so the overrider of a base item is fixed by role, never by publish order: `.custom` is the
customer's layer, a dependent is a contribution layer, the customer always has the last word, and the layered read keeps
its two layers ([D8](#d8)). A partner that wants a different base view ships it under its own name and reaches it through
its own navigation contribution (ADR-0029 D7); a real partner need to replace a base item, when it appears, reopens
#28390 as its option B with that evidence. Outside the closure nothing
changes — two packages with no dependency relation keep ADR-0048 §3.3/§3.4's coexistence on a bare name, each under its
own package id; the exception this record writes into §3.4 is the closure case only ([Supersede
table](#supersede-table)). Maintainer, 2026-10-31, verbatim: 「没写这行声明、又恰好同名，是否建议统一规则，要么申明覆盖，要么禁止。这样会有什么坏处吗」, then
「同意」 to the uniform rule; its cost, on record there, is renaming a generic name — a dependent's own `home` page — and
under ruling A renaming is also a dependent's only route to a different version of a base item. This is the rule Context
§5 was missing and the rule N-09 implements: a name
is overridden because the author said so, and the read can tell ([D8](#d8)). **N-09's precondition** (decision card
#28364): before the gate lands, the examples and test deployments are counted for undeclared same-name rows inside a
closure — zero, and the gate lands as is; otherwise the list goes to the maintainer before a migration is chosen.

**Only items inside the dependency closure can be overridden.** `.custom` declares its dependency on the base
([D3](#d3)); the write door judges an override against the transitive closure of `manifest.dependencies` the save door
already computes (`packages/metadata-protocol/src/protocol-write-package-scope.ts#resolveWritePackageScope`, ADR-0141 D1). An override of
an item outside the closure is refused with "declare a dependency" as the fix, the sentence that door already prints.

**Which types.** The declared override applies to the item types a package ships as standalone documents and Studio
or the metadata API can author: at least the five former overlay types (`view`, `dashboard`, `report`, `translation`,
`email_template`), `flow` (under [D9](#d9)'s conditions), `action` (direction only — its ledger switch landed 2026-10-30; under [D9](#d9)'s
conditions 1–3; no door in this epic), `page`, `app`, `dataset`, `doc`, `book` and `mapping`; the spec card (N-08) closes the list against the registry
(`packages/spec/src/kernel/metadata-plugin.zod.ts#allowRuntimeCreate`), and the closed list is a constant the write gate
reads, never a judgement the gate makes. Three types are excluded whatever the registry says — the ones the security
catalog holds one name per deployment for: **permission sets, positions and capabilities are not overridable**
([D6](#d6); ADR-0048's 2026-10-08 addendum, ADR-0131 D3). (Read with the note of 2026-12-17 under [D6](#d6).) `object` is **extended**, never replaced ([D10](#d10));
`field` rides with its object. The types ADR-0126 §3 assigns outside the regimes as code (`hook`, `job`, `api`,
`agent`, …) stay outside: customization of those is a new version of the package. **`form`** (amended 2026-11-24, [ADR-0159](./0159-forms-are-their-own-metadata-type-public-forms-are-form-items-view-is-lists-only.md) D4) is on the list from the change that adds the type to the registry: a declared override of a base's form in the paired `.custom` replaces that form whole, and it is what Setup's public-form switch writes. A `view` override of a form stored before that change is the same override; ADR-0159 D7's ceremony moves it to `form` with its `overrides` declaration and its `basedOn` unchanged, and until it is moved the anonymous form doors keep reading its withdrawal (ADR-0159 D6).
**`picklist_extension`** (amended 2026-12-04, ruling record 7406020670 on
[#39536](https://github.com/objectstack-ai/objectstack/issues/39536)) is a stored item type and is not on the list: a
shared option list, a `picklist`, is **extended**, never replaced ([D10](#d10)), as an object is. The type is the
twin of `object_extension`, the stored item of an object extension: one item per package per target list, stored
under the target list's name; its body is the declared extension shape, unchanged
(`packages/spec/src/data/picklist.zod.ts#PicklistExtensionSchema`: `extend` and `options`); the override table
(`packages/spec/src/kernel/customization-package.ts#OVERRIDE_TYPE_CLASSIFICATION`) classifies it `excluded`, as it
classifies its twin, in a row that lands with the type's registry row, so no declared override applies to one; and
it is written by the base's paired `.custom`, or by any writable package whose dependency closure holds the list.
It takes draft, publish, history and export as any item of its package does.

> **Note (2026-12-11, [ADR-0164](./0164-customer-agents.md), card #40901) — `agent` is authorable and still not
> overridable.** "Which types" above says that the types ADR-0126 §3 assigns outside the regimes as code, `agent` among
> them, stay outside, and that customization of those is a new version of the package. Since ADR-0164, `agent` is no
> longer code: an administrator may build one in a package the customer writes (ADR-0164 D1 and D3; ADR-0126's notes of
> this date). It is still not on the list. No declared override applies to an agent, in the paired `.custom` or anywhere
> else, and its row in the override table
> (`packages/spec/src/kernel/customization-package.ts#OVERRIDE_TYPE_CLASSIFICATION`) keeps the disposition `excluded`
> (ADR-0164 D2). The basis that row names moves in the same change as the registry row, card #40903's. A customer who
> wants a packaged agent to behave differently builds a new agent under a new name, and an agent in a package the
> customer writes is edited where it is. [D6](#d6)'s bullet "No code-only type" names `agent` too. What it refuses, an
> override channel, still holds for the type, on this ground and no longer because the type is code. Both passages are
> left as written.

**What this lifts from ADR-0126 §9 and ADR-0131 D6.** §9's first bullet deferred it: "The ServiceNow-style overlay layer
(badge / customization list / diff-vs-base / revert / upgrade skip-report) — recorded as the mature direction **if**
customer pull for in-place customization appears; deferred again here." The pull is on record (HotCRM's pass, the 2026-10-30 walkthrough), and this record charters
**three of the five** on facts the platform serves: the **badge** (an item of `.custom` is marked "customization"; an
override is marked "overrides `<base>`" from its declaration), the **customization list** (the per-package read of
[D8](#d8), and the landing's counts — whose page moves, [D3](#d3) as amended 2026-11-24) and **revert** ("Restore package original" = delete the overriding item from
`.custom`, so the base's document is served again). **The advisory upgrade finding above is chartered; a field-level
diff-vs-base view and the upgrade skip-report as a merge tool stay deferred** (amended 2026-11-06), and §9's
second bullet — no clone provenance — stands ([D4](#d4)). ADR-0131 D6's sentence that the customer's change is
"environment-level state beside" the managed item is superseded: the change is an item of a package beside it. Its
other sentences stand — no door edits a managed definition, environment scope, no per-organization axis.

Not taken: **in-place overlay editing of a read-only package's item in Studio** (the 2026-10-30 draft's D2, writing the
package-less overlay row) — superseded by this decision before any card implemented it (epic #28236: #28147 closed,
replaced by N-17); a **virtual package** standing for "this environment's customization layer" — the `.custom` package
is real, exported and versioned, which is what the maintainer asked of it under [D3](#d3).

### D3 — Every installed App gets one paired `<app id>.custom` package, and the kernel suite one platform pair: auto-created, dependency declared, namespace explicit, and the App cannot be uninstalled while its pair exists {#d3}

**Underneath, a real package.** ADR-0070 D1 holds: an item the customer adds "to HotCRM" lives in a writable package.
That package is **`app.objectstack.hotcrm.custom`** — an ordinary writable package, one per App, never one per module
of the App and never one per environment, that declares its dependency on the App in `manifest.dependencies`
(ADR-0141 D1/D5: checked before install, co-owning the namespace it shares by declaration). Maintainer,
verbatim, on the suffix: 「同意 后缀改成 .custom」. The pairing idea
is the maintainer's from the 2026-10-30 thread: 「假设未来客户安装了很多软件包，对具体软件包的定制岂不是在 软件包中直接看更方便，如果在setup，都混在一起了。」; 「流必须住在可写包里（ADR-0070），能否虚拟一个 hotcrm.customize 包，但是设计者看的时候应该在一个及诶慢。」 (verbatim; the last word is a typing slip for 界面, "one interface" — editorial note, not part of
the quote; the suffix was later ruled `.custom`).

**The unit is the App** (amended 2026-11-06, ruling record 6691022506 on #29594). An App is what a consumer installs
and sees: the `type: 'app'` package and every package its artifact delivers, whatever its type — `module`, `plugin`
or any other internal contribution of ADR-0019 D2 (ADR-0019 D1–D4) — one artifact at one version (ADR-0130 D1/D6).
Its customer's changes are therefore one package too.
HotCRM at `objectstack-ai/hotcrm` `6961ab1` is the App `app.objectstack.hotcrm` and four modules,
`app.objectstack.hotcrm.service`, `app.objectstack.hotcrm.revenue`, `app.objectstack.hotcrm.marketing` and
`app.objectstack.hotcrm.o2c`, all `namespace: 'crm'` and all `6.1.0`, so it has one pair,
`app.objectstack.hotcrm.custom`.

- **A module never owns a pair.** A customization of any item or object of any package of the App lands in the App's
  pair. Asked for any package of the App, the ensure door answers the App's pair: it creates the pair on the first ask
  (`201`) and answers the existing pair after (`200`), and it never answers `422` for a package of the same App.
  Which App a package belongs to is read from the declarations the registry holds, and a package that declares no
  App is its own unit (*decided here where the rulings were silent; merge question 11*).
- **`422 NAMESPACE_CONFLICT` stays** for a pair namespace held by a package outside the App's artifact; the registry's
  co-ownership arms (`packages/objectql/src/registry.ts#coOwnersOf`) are unchanged.
- **What the rest of this record means by the pair.** Elsewhere in this record, "the base's `<base>.custom`", "the
  pair" and "the paired `.custom`" name the pair this decision assigns a base: its App's pair, or the platform pair
  below for a kernel package. `hotcrm` is this record's shorthand for `app.objectstack.hotcrm`, so its `hotcrm.custom`
  names `app.objectstack.hotcrm.custom`.

Every pair has these properties:

- **Auto-created, without a prompt, on the customer's first customization of the App** (of any of its packages) —
  from Studio, from the clone door ([D4](#d4)), from the migration ([D11](#d11)). Epic #28236 records this as ruling
  D-3 without a quoted sentence;
  this record is its record. One **ensure door** creates it idempotently ("create if absent"; N-13) and is the only
  creation path: no second door builds the pair. This amends ADR-0070 D3 for the paired case: D3 forbade the *silent
  catch-all* and left a prompted auto-provision open (ADR-0070 open question 1); a deterministic, per-App,
  dependency-declaring target whose item header and folded switcher say where the item went is neither a catch-all nor
  silent, so the prompt is dropped here and stays everywhere else D3 names.
- **Namespace explicit: `<app namespace>_custom`, never derived** (Q4): the App package's own namespace plus the
  suffix. For HotCRM (`namespace: 'crm'`) the pair's namespace is `crm_custom`; the ensure door sets it, and
  `deriveNamespaceFromPackageId`'s answer for `app.objectstack.hotcrm.custom` — `custom` — is never written. So a new
  object authored into the pair is `crm_custom_<short>`, and the namespace gate (ADR-0048 §3.2) admits it beside the
  App's packages. A `sys_` object name is admitted only from a package whose namespace is `sys`
  (`packages/spec/src/kernel/namespace-prefix.ts#validateObjectNamespacePrefix`; ruling record 6691022506 closes
  today's pass-through for every other namespace), so no pair authors a bare `sys_<short>`. Extension **field** names
  on base objects are a different rule ([D10](#d10): `__c`); the namespace rule reads object names, not field names.
- **Dependency range.** The ensure door writes the installed App's major — `^<major>` of the App package's
  `manifest.version` at creation (HotCRM `6.1.0`: `^6`); the platform pair's range is the platform version's (below).
  Today that range is read where ADR-0141 D2 reads any dependency: when the pair itself is installed or re-installed
  (an export of `app.objectstack.hotcrm.custom` deployed into another environment), judged against the App record
  found there. Nothing intercepts an upgrade of the App (ADR-0141 D3 defers that), so the range is also the declaration
  a future interception would read. `^<major>` admits the App's minor and patch versions at a re-install and refuses a
  different major, which is where `basedOn` is read by a human. *Decided here where the rulings were silent; merge
  question 1.*
- **Walled postures.** Under `group` / `isolated` the ensure door answers `403` for a tenant administrator (the walled
  postures' rule for an environment-level write — ADR-0126 §5, ADR-0131 D12); the operator creates and fills the pair. Under `single` the
  administrator holding `manage_metadata` does.
- **A readable verdict before Customize** (ruling record 6691022506, (b)). The package list row and the ensure door
  serve a readable `customizable` verdict and the pair a Customize would land in, so the console offers Customize only
  where it would succeed.
- **Uninstall of the App is refused while its pair exists**, naming the pair — the epic's two-minute check,
  verbatim: 「卸载 HotCRM 被拒并点名 `hotcrm.custom`」. The administrator exports or deletes `hotcrm.custom` first; the
  refusal is a resource-state conflict in the family `uninstallPackage` already answers for an extended object (`409`,
  the `PackageUninstallExtendedError` shape), from the same door, so a refused uninstall leaves no half-removed base.
  This supersedes ADR-0141 D3's uninstall item for the paired case only; the general item — a dependent that is not
  the base's own `.custom` — stays deferred with its trigger (N-14).
- **It receives**: overrides and new items authored from the Studio surface of the App or of any of its modules
  ([D2](#d2)), "new similar" copies of their flows ([D4](#d4)), extensions of their objects ([D10](#d10)), the migrated
  package-less rows ([D11](#d11)), and environment-level permission sets **for** the App (new sets, never an override
  of the base's — [D6](#d6)). Upgrading the App never touches it (ADR-0126 D4 wall 3: upgrades rewrite the base, never
  the customer's choices — here the customer's package).

**The kernel is one platform suite with one platform pair** (ruling record 6691022506; the maintainer's premise,
verbatim: 「内核作为平台套件、版本随运行时、总是全套安装」). The kernel packages — manifest `scope` `system` or `cloud`
(`packages/metadata-protocol/src/package-writability.ts#READ_ONLY_PACKAGE_SCOPES`), the platform's own packages that
Studio's package list leaves out — form one suite, and the suite has one pair, the **platform pair**
`com.objectstack.kernel.custom` (*decided here where the rulings were silent; merge question 8*). Its namespace is
`sys_custom`, the kernel namespace `sys` plus the suffix. Everything above holds for it, except:

- **Its range is the platform version, never a kernel manifest's `version`.** The platform ships one version: the
  changeset `fixed` group (`.changeset/config.json`) is one group of 109 packages, at 18.3.0 on `origin/main`
  `33bc8ae5`, while the kernel manifests' own `version` fields (0.1.0 to 3.x) are unrelated to that release. The range
  is `^<major>` of the platform version at creation (`^18` today). It is declared in `engines.platform`, never as a
  `manifest.dependencies` entry, because no package holds `com.objectstack.kernel`. The platform pair's manifest
  carries `engines.platform` as its only `engines` key — no `engines.protocol`, which the install handshake reads
  first — and the ensure door reads that key, not `manifest.dependencies`, when it checks an existing platform pair.
  *Decided here where the rulings were silent; merge question 9.*
- **A kernel package may be absent, and its overrides stay.** "The kernel always installed in full" is a goal, not
  today's behaviour (ruling record 6691022506, ②): `serve` mounts by tier preset, by the stack's `requires`
  capabilities and by the always-on slate
  (`packages/spec/src/kernel/platform-capabilities.ts#PLATFORM_ALWAYS_ON_CAPABILITIES`), Security and Audit mount as
  optional, and a cloud host kernel has no Auth. So the platform pair never refuses an install because a kernel
  package is absent: an override of an absent package's item is kept and marked, and the `customizable` verdict is
  served for the packages present. An App's pair treats a module that a later version of the App no longer delivers
  the same way: the module's overrides are kept and marked, and neither the upgrade nor the pair's install is refused.
- **No kernel object is customizable in this version** (the second ruling record, 6691217245 on #29594). Every kernel
  object is served as not customizable: Studio offers no Customize on one, and the ensure door refuses a kernel
  package with that readable verdict, never with `422`, so no platform pair is created in this version. The **next
  version** opens the first kernel whitelist, Users and Organizations only (plugin-auth's user object and the
  organizations plugin's organization object): `__c` fields, forms, views and page layouts; never deleting or retyping
  a vendor field, never an identity flow, never permission or sharing semantics. Two prerequisites travel with it: the
  "system object" heuristics that test a `sys_` prefix are replaced by a declared reading — an object-level
  `isSystem` the next version adds to the object schema, which no spec key carries today — so a customer's
  `sys_custom_<short>` object inherits none of them; ⛔ that reading is not
  `packages/spec/src/system/constants/platform-object-names.ts#hasPlatformObjectPrefix`, the old `startsWith`
  heuristic over `sys_`, `cloud_` and `ai_`, which answers true for `sys_custom_<short>` and is one of the
  heuristics to retire; and `customizable` is judged at every write into the platform pair, by the package of the
  overridden object, not only at the ensure door.
  *(Amended 2026-12-24, ruling records `8013899317` and `8020921410`: no platform pair is created, and what opens is
  a new field and a new shared view, in the organization customization package. "The interface stage" below lists
  the sentences of this paragraph and its bullets that no longer hold.)*

> **Note (2026-12-22, card [#42786](https://github.com/objectstack-ai/objectstack/issues/42786), ruling record
> [`7942120532`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7942120532) on #42783).** Add-only: no
> sentence of the bullet above is rewritten, and this note builds nothing.
>
> **19.0.0 shipped without the kernel whitelist.** The ensure door still refuses every kernel package
> (`packages/metadata-protocol/src/protocol-customization-package.ts#customizationPairEnsureRefusal`). Ruling record
> [`7879699303`](https://github.com/objectstack-ai/objectstack/issues/38172#issuecomment-7879699303) on #38172 (2026-12-20) scheduled the
> whitelist and the platform pair for v20, Users and Organizations first. Ruling record `7942120532` (2026-12-22)
> puts them after the developer stage: the fields a developer adds in code come first. The maintainer's sentence, as
> that record carries it, opens: 「首先要解决开发人员定制，下一步再考虑界面定制」. Where the bullet above and the note of
> 2026-12-12 say "the next version", read: v20 as scheduled, and not before the developer stage.
>
> **The bullet speaks of the customer's layer, not of the code door.** "Customizable" here is what Studio's Customize,
> a `.custom` pair and its `__c` fields do. A package shipped as code that extends a kernel object through
> `objectExtensions` is another door: ADR-0029 D3 and D4 open it, and ruling record
> [`7652307414`](https://github.com/objectstack-ai/objectstack/issues/40894#issuecomment-7652307414) (Q2) left it as it is. Ruling
> record `7942120532` adds that any package shipped as code may extend Users and Organizations, with no list of
> admitted packages (maintainer, verbatim: 「开发人员定制就不应该限制软件包」). Who writes the field such a package adds
> is decided in the D2 Amendment of [ADR-0092](./0092-sys-user-profile-field-delegation.md) and the D7 Amendment of
> [ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md). The field keeps a plain name; `__c` stays the
> customer's ([D10](#d10)).
>
> **Three facts recorded here.** The first two are read at `origin/main` `7f47c106`.
>
> - An object-level `isSystem` key exists (`packages/spec/src/data/object.zod.ts#isSystem`), so "which no spec key
>   carries today" does not hold. The declared reading is still owed:
>   `packages/spec/src/data/field-customization.ts#isPlatformObjectSchema` answers true for that key or for a `sys_`
>   name, so it answers true for a customer's `sys_custom_<short>` object too.
> - The narrowing that the note of 2026-12-12 names as a separate card landed as PR [#41132](https://github.com/objectstack-ai/objectstack/pull/41132),
>   merged 2026-12-13. An `object_extension` item on an object that a kernel package owns is refused at save, publish
>   and restore, unless the owner's own package writes it
>   (`packages/metadata-protocol/src/protocol-object-extension-item.ts#objectExtensionItemRefusal`). A row stored
>   before it is still served, and boot names it. A package shipped as code does not come to these doors.
> - Census of production, read 2026-12-20
>   ([comment 7882491322](https://github.com/objectstack-ai/objectstack/issues/42338#issuecomment-7882491322) on #42338): 64 of 64
>   environments read. None holds a per-package kernel pair, a package-less row over a kernel item, or an
>   `object_extension` row on a kernel object.
>
> **What this note does not move.** No platform pair is created by this note, and no kernel object becomes
> customizable in Studio. The whitelist stays Users and Organizations only.

> **Note (2026-12-12, [#40894](https://github.com/objectstack-ai/objectstack/issues/40894), ruling record
> [`7652307414`](https://github.com/objectstack-ai/objectstack/issues/40894#issuecomment-7652307414)).** Two objects the
> platform ships are **not kernel objects: `sys_task` and `sys_note`**, tasks and notes. The list is closed at these
> two names. They are business objects, the records an organization keeps of its own work, and they sit outside the
> kernel suite: their package, `com.objectstack.platform-objects.work` (Tasks and Notes), is a business package the
> platform delivers, as Workbench is a business app it delivers. Maintainer, verbatim, on the decision card that
> record carries: 「改成平台自带业务包」; and before it, as topic card
> [#35947](https://github.com/objectstack-ai/objectstack/issues/35947) records his words: 「Twenty 的 notes tasks
> 我觉得就是两个内置对象，也都是可以自定义字段的」. So the package declares manifest `scope` `project`, never `system`,
> and the namespace `work`, the word that record carries. It declares no App, so it is its own unit, and everything
> this decision says of a pair holds for its pair, `com.objectstack.platform-objects.work.custom` in `work_custom`:
> the ensure door creates it on an administrator's first customization of a task or a note, Studio lists the package,
> and the bullet above does not read on these two objects. The platform still registers the package as code at boot.
> It is read-only, no environment disables or uninstalls it, and nobody authors a new object into it.
>
> **Their `sys_` names are an exception to the namespace sentence** in the pair properties above ("A `sys_` object
> name is admitted only from a package whose namespace is `sys`"). These two names, and no others, are admitted from
> the namespace `work`. The names stay as shipped. This note does not rest on the pass-through that sentence closes:
> `validateObjectNamespacePrefix` still admits every `sys_` name from every namespace on `origin/main` `63416b13`,
> and when it is closed as ruling record 6691022506 asks, these two names are what it admits from `work`. Nor does the
> exception reach the pair: an object an administrator authors into it is `work_custom_<short>`, and the rule that no
> pair authors a bare `sys_<short>` reads on this pair as on every other. A third business object the platform ships
> under a `sys_` name is a new entry in this note first, by the maintainer's ruling, never a reading of it.
>
> **What this note does not move.** No other platform object leaves the kernel suite. The kernel whitelist stays the
> next version's, Users and Organizations only, and the platform pair is still not created. The heuristics that
> test a `sys_` prefix still answer "system object" for these two names until the declared reading replaces them.
> Whether another App's pair may put a `__c` field on a kernel object was ruled in the same record as a separate
> narrowing card. It does not narrow these two: an App's pair may still extend a task or a note
> ([D10](#d10)), and only the pair named here declares their whole arrangement.

**The organization customization package** (amended 2026-12-09, card #40333, ruling record [`7541385016`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7541385016)). A position
or a permission set holds one name per deployment ([D6](#d6); ADR-0048's 2026-10-08 addendum), and one that an
administrator creates in Setup is the deployment's own, not an App's. Until this date that create asked the person to
pick a package or create one (Q-a of 2026-11-28), and a package can be switched off: in the walkthrough behind the
card, disabling the package an owner had made for one position took the position and its permission set from every
holder (#40301). The deployment now has **one fixed package for these two types**. The maintainer's three choices fix
that it exists, that it is a dedicated package holding positions and permission sets only, and its name. His two
rulings of 2026-12-09, given in the project chat of the card thread's project, as ruling record
[`7549422592`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7549422592) carries them, fix its
id and that an install over it adds and updates items and deletes none (merge questions 17 and 22). Everything else
below is the card's text or this record's, and is listed for the merge (merge questions 16 to 23).

*(Amended 2026-12-24, card [#42763](https://github.com/objectstack-ai/objectstack/issues/42763), ruling record `8013899317`: the bullets below are the text of 2026-12-09. "The
interface stage", after them, says what the package also takes and which of their sentences no longer hold.)*

- **A dedicated package, not the platform pair.** Its id is `com.objectstack.organization-customization`, by the
  maintainer's ruling of 2026-12-09, and its namespace is `org_customization`, this record's choice. Both are fixed
  constants of the spec (merge question 17). It is not `com.objectstack.kernel.custom` in `sys_custom`: the ensure
  door that stable 18.3.0 shipped created a pair for a kernel package, `<kernel id>.custom` in `sys_custom`, and
  the door has refused a kernel package only since 18.4.0, so a deployment may hold such a pair. That pair is
  served as it is until the whitelist version re-identifies it (merge question 12), and the install gate refuses a
  second owner of its namespace. The platform pair keeps its one purpose, the kernel whitelist of the next version,
  and is still not created. So Q-b of 2026-11-28 stands: a shared view or report made in a system app is still
  refused with its pointer.
- **Shown as 「组织定制」** wherever packages are listed (merge question 17). There is one per deployment and never
  one per organization: [D6](#d6)'s first bullet holds for it as for `.custom` (merge question 23).
- **It takes positions and permission sets, the types `position` and `permission`, and no other type.** A save of
  any other type into it is refused before anything is written, in a sentence that names the two types (merge
  question 18). Sharing rules, queues and assignment rules stay out: an organization's own are data rows with
  nothing to bind (Q-d of 2026-11-28 stands). Capabilities, overrides of a kernel item and every other type stay
  where this record puts them.
- **The interface names it; the kernel never does.** Setup's create of a position or a permission set ensures the
  package and saves naming it. It raises no ask, and its form says where it saves (merge question 19). The save
  names a package, so it needs no exemption from the kernel's close, and the kernel defaults no create into this
  package (ADR-0070 D1 stands). Every other create is unchanged: it lands in the package it names, or asks for one
  where it names none. Only where the item lands moves; Setup gains no editor ([D1](#d1)).
- **Created by an ensure door on first use**, idempotently, as a pair is (merge question 20).
- **Never disabled, never uninstalled.** The server refuses both, and the acts merge question 21 lists beside them,
  with a readable error and nothing written. The package row serves the verdict, so Setup and Studio offer neither
  action (merge question 21). Nothing an install does disables it, and an install over it that leaves out an item
  it holds removes nothing (merge questions 21 and 22).
- **Exported and installed through the doors every package uses; an install adds and updates, and deletes none.**
  The card asks that it be exported and deployed like any package. An install over it writes the items its body
  carries, each a create or an update, and leaves every other item the package holds as it is, by the maintainer's
  ruling of 2026-12-09, verbatim 「同意 只增改、不删」. An item leaves the package by its own delete and by no
  install. The local install door takes this id to the branch that writes items, as it takes a pair, and does not
  register the package as code (merge question 22).
  (Read with the note of 2026-12-23 under
  [merge question 19](#decided-here-where-the-rulings-were-silent-for-the-maintainers-merge): the install judges
  every item of the body before it writes one, and a refused install writes none.)
- **Nothing is moved.** A position or a permission set that lives in another package stays there, and no door moves
  an item from one package to another: that is a later card. So a package that already holds one can still be
  disabled with it, and the warning before that is #40301's. A loose one stays loose until the move-in door moves
  it (merge question 18).

**The interface stage: the package is the customer's layer of the platform's own objects** (amended 2026-12-24, card
[#42763](https://github.com/objectstack-ai/objectstack/issues/42763) of epic [#38172](https://github.com/objectstack-ai/objectstack/issues/38172); ruling records [`8013899317`](https://github.com/objectstack-ai/objectstack/issues/42761#issuecomment-8013899317) and
[`8020921410`](https://github.com/objectstack-ai/objectstack/issues/42761#issuecomment-8020921410) on #42761 and
[`8018737222`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-8018737222) on #42783). It declares; nothing below is built when it
merges.

- **The rule.** A platform object is customized as the object of an installed App is, and this package is to the
  platform's objects what `<app id>.custom` is to an App's. The platform is not an App, so **no platform pair is
  created**, in this version or a later one. The maintainer started the stage on the question
  「开始做界面定制吗？管理员在界面上给「用户」「组织」加的字段和共享视图，存进现有的「组织定制」」, with the choice, verbatim, 「开始，存进组织定制」; its text as
  shown, verbatim: 「不另建定制包；「组织定制」不再只收岗位和权限集。约 13–15 个 PR，有 p1、p2 时先让路。」 The maintainer then asked,
  verbatim, 「这些不应该是平台的标准能力吗？为什么要针对这两个表定制」, and agreed in words to the rule as ruling record
  `8020921410` carries it, 「应用对象没有的东西，「用户」「组织」也不单独做；只保留登录表必须的两项，即不丢新字段的值，以及拒绝会让人无法注册的字段。」:

  > 2026-12-24 04:45Z 「同意，用 fable 改卡」

- **A new shared view of any platform object.** The package takes the type `view`, and nothing of its own judges the
  view's object. Two rules that bind every package bound it. The first is the dependency closure
  (`packages/lint/src/runtime-gate.ts#narrowObjectsToPackageClosure`), judged when the view is published; a draft of
  it is saved without that judgement. This package declares no dependency, so the closure holds the platform's
  objects, and the objects that belong to no package, which that rule keeps for every package. A view of an App's
  object is refused at the publish; a view of an object that belongs to no package is taken (merge question 25). The
  second: only an object's own pair declares an override ([D2](#d2)), so no view the platform ships is changed.
  Q-b of 2026-11-28 speaks of what is made in a system app; it is superseded for a new shared view and stands for a
  report. The lists meant are those of Setup, as ruling record `8020921410` has it. That a list of a platform object
  in another system app follows the same rule is this record's reading: the rule is about the object, not the App.
- **A new field on Users and Organizations.** The package takes an `object_extension` of a platform object that the
  platform declares as taking a customer's fields. The first two are Users and Organizations (ruling record
  6691217245), and another object is one more name in that declaration (merge question 24). "The kernel whitelist" in
  this record now names that declaration and nothing else. The field is a real column on the object's own table
  (ruling record [`7932468829`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7932468829) on #42783, verbatim
  「直接加在这两张表上」), added through Studio's standard Add field, with the standard field types. [D10](#d10) has its rules.
- **Standard permissions decide who reads and who writes an added field**, as for a field that a developer's package
  adds (point 3 of the D2 Amendment of [ADR-0092](./0092-sys-user-profile-field-delegation.md)). No default of its
  own is built. Whoever may read a person's row reads the field: the choice, verbatim, 「同事都能看到」; its text as shown,
  verbatim: 「和现有的姓名、邮箱一样，不用新开发。添加时会提示；要保密就在权限集里关掉，关掉后本人也看不到。」 A person may change their own value until an
  administrator locks the field with a permission set: the option agreed to, 「全部按平台标准能力」, reads, verbatim,
  「员工默认能改自己的新字段（如工号）；要锁定或保密，管理员用权限集设置。约 10 个 PR。」 That changes question 5 of ruling record 7932468829,
  「默认管理员填、本人只读」. It also drops the notice in the Add field window that ruling record `8018737222` named: the
  window is the standard one, and the docs say who sees and who changes the field.
- **Two things exist only because these are sign-in tables.** The identity write guard keeps the value of an added
  field, where today it knows the fields of packages shipped as code only
  (`packages/plugins/plugin-auth/src/package-added-fields.ts#packageAddedFields`). And an extension that would stop
  people from signing up is refused when the item is saved, published or restored ([D10](#d10)).
- **Two more creates ensure the package and save naming it**: the console's save of a shared view in a system app,
  and Studio's Add field on the two objects. Neither raises the ask, and the kernel still defaults no create into the
  package (merge question 19).
- **What stays refused, each by a rule that exists.** Every other type, by the package's type gate (merge question
  18): a report, a dataset, an import mapping, a form, a page, a translation. An override of a view, a form or a page
  the platform ships. A field on any other platform object
  (`packages/metadata-protocol/src/protocol-object-extension-item.ts#objectExtensionItemRefusal`). The field layout,
  the related lists, the action layout and the default visibility of a platform object, which only an object's own
  pair declares ([D10](#d10)). A kernel package still has no pair: the pair ensure door refuses it, and Studio offers
  no Customize on a kernel object.

  > **Note (2026-12-29, card [#46772](https://github.com/objectstack-ai/objectstack/issues/46772), ruling record
  > [`8170649865`](https://github.com/objectstack-ai/objectstack/issues/46672#issuecomment-8170649865) on
  > [#46672](https://github.com/objectstack-ai/objectstack/issues/46672)) — for Users and Organizations, "a translation"
  > in the list above is superseded.** Add-only: no sentence of the bullet above is rewritten. It declares; nothing of
  > it is built when it merges. The code is the work of card #46672 and is to merge after this note. Below, the present
  > tense says what is true on `origin/main` today, and "will" says what that card builds.
  >
  > **Why.** Today the package takes no translation, so Studio stores a name that an administrator changes on Users or
  > Organizations as the field's own text, whatever language it is typed in
  > (`ui/packages/app-shell/src/views/studio-design/DataPillar.tsx`). Card #46672 measured it on a deployment whose
  > source language is English. A field of Users was renamed in Chinese. Readers of Chinese still saw the platform's
  > translation, and readers of English saw the Chinese text. On an App's object the same act works: the name is stored
  > as the Chinese translation, in the App's pair.
  >
  > **The ruling.** The maintainer was asked 「要让“用户”和“组织”的改名对看中文的人也生效吗?」 and chose, by a tap on 2026-12-29 at 01:36Z,
  > verbatim 「收翻译,只限这两个对象」. Its text as shown, verbatim: 「改名马上对看中文的人生效;这个包收的内容又多一类。」, with its cost
  > 「三周内第三次放宽这个包,要改一条架构决定,中等工作量。」 The options not chosen were 「只在界面上提示」 and 「保持现状」. The record states what is ruled:
  > "The organization customization package also takes a `translation` that names only Users and Organizations."
  >
  > **What is taken.** A `translation` item that names only Users and Organizations. In the keys of an item, the ruling
  > means this. Under `objects` the item may hold `sys_user` and `sys_organization` only, with any key inside them.
  > Beside `objects` it may hold only keys that translate nothing: those that describe the item itself (`locale`,
  > `name`, `label` and `overrides`), and those that the platform stamps, which begin with `_`. Each of them stays
  > under the rule that judges it in every package, so an `overrides` key will still be refused, as in every package
  > that is not a pair (`packages/metadata-protocol/src/protocol-packaged-base-refusal.ts#judgeOverrideWrite`;
  > [D2](#d2)).
  >
  > **Where it is judged.**
  > `packages/spec/src/kernel/organization-customization-package.ts#ORGANIZATION_CUSTOMIZATION_METADATA_TYPES` will gain
  > `translation`, and one new judge in the same module will read a translation's keys. The type gate
  > (`packages/metadata-protocol/src/protocol-organization-customization-package.ts#organizationCustomizationTypeRefusal`;
  > merge question 18) will ask that judge wherever it holds the item's body: at a save, whether the save names the
  > package or inherits it; at the publish; at the move-in; at an install of the package's export; at a rollback of the
  > item; and at a revert of a commit. An install also asks
  > `packages/metadata-core/src/organization-customization-package.ts#organizationCustomizationTypeRefusalMessage`
  > itself, in its own check of the types before it asks the save door
  > (`packages/cloud-connection/src/marketplace-install-local-plugin.ts`). A door that holds
  > no body will judge the type alone: the list of packages that a create may name is one. A refusal will name keys that
  > are not taken, and nothing will be written.
  >
  > **What stays refused**, in the words of the ruling record: "everything else in D3's closed list. A report, a
  > dataset, an import mapping, a form and a page stay refused, and so does a translation that names any other object."
  > So a translation of an app, a page or a message stays refused: its key stands beside `objects`. So does a
  > translation of the other things that the package holds: of a position, of a permission set, and of a view of any
  > other platform object.
  >
  > **What an administrator meets.** Studio will treat a rename on Users or Organizations as it treats one on an App's
  > object today. A field that the platform ships on them, or an option of one, renamed in a language that is not the
  > deployment's source language will be stored as that language's translation, in this package. Every other language
  > will keep what it had. The save will name the package and raise no ask, as the save of an added field does. Renamed
  > in the source language, the name stays the field's own text, in the extension's `fieldPatches`, as today, unless
  > Studio shows a translation in that language that differs from the saved text: the edit is then that translation, as
  > on an App's object. A field that the customer added keeps its name as its own text, whatever language it is typed
  > in, as today. Studio has no control that renames an
  > installed object or a platform object, so the name of Users or of Organizations will reach the package through its
  > other doors only. A translation will be exported and installed with the package (merge question 29), and a rollback
  > or a revert will restore it through the gate.
  >
  > **What this note does not move.** The other types the package takes, and what each may hold. The rule that only an
  > object's own pair declares an override ([D2](#d2)). The package is still offered first for a position or a
  > permission set only (merge question 25). No stored name will be converted: one that is already stored as the
  > field's own text stays there until an administrator changes it.

- **What no longer holds above.** In the bullet "No kernel object is customizable in this version": "so no platform
  pair is created in this version" (none is, in any version); that the next version opens the whitelist for "`__c`
  fields, forms, views and page layouts" (a new field and a new shared view open, with the cards of this amendment;
  the release is merge question 28); the declared `isSystem` reading as a prerequisite (this package holds no object,
  so no `sys_custom_<short>` name is made); and "`customizable` is judged at every write into the platform pair" (the
  extension gate judges the object). The paragraph "The kernel is one platform suite with one platform pair" and
  merge questions 8 and 9 describe a package that is not built; what that paragraph says of an App's pair stands. In
  this package's bullets: "holding positions and permission sets only", "and no other type", "The platform pair keeps
  its one purpose", and, for a shared view, "So Q-b of 2026-11-28 stands". Ruling record `8013899317` says what it
  supersedes "for these items only": 「专用新包,只收岗位和权限集」 (ruling record 7541385016) and 「只收岗位和权限集(维持)」 (ruling
  record 7867403089) on #40333, and the platform pair.

**On top, one surface.** Studio opens HotCRM and the designer sees **one** HotCRM: the pillar rails list the base's
items (read-only, viewable with the [D1](#d1) tools) and the pair's items (writable) **in the same list**, the latter
marked "customization" and an override marked with the base it overrides, filterable with "only customizations"; New,
"new similar" and "Customize" land in the pair without asking; the pending-changes and publish surfaces act on the pair;
the package switcher folds `hotcrm.custom` under HotCRM instead of giving it a row. Items another package contributes
to the base (flows watching its objects, fields extending its objects, ADR-0029 D7 navigation contributions) are listed
**greyed, with their source package named** — a presentation this record decides (ADR-0029 D7 defines the
contribution, not how a contributed item is drawn). **Studio's customization surface waits for the override core** —
maintainer, verbatim: 「我建议先等包级覆盖开发完，再考虑这个界面的修改」 — so this paragraph is P2 of the
[Rollout](#rollout), after P1.

**Amended 2026-11-24** ([D1](#d1)'s amendment of that date). "The pillar rails" reads as **the type lists of the left
menu**: one list per type, the base's items and the pair's items in the same list, marked and filterable as the
paragraph above says. Nothing else in it moves. New, "new similar" and "Customize" still land in the pair without
asking, and the scope unit is still the package with its pair (decision 5 of epic
[#36890](https://github.com/objectstack-ai/objectstack/issues/36890)).

**Upgrade and audit.** "What did we change on HotCRM" is one place: `hotcrm.custom` plus the base's switched-off items
([D4](#d4)). Studio's landing carries one line per package ("n customized, m switched off", read from [D8](#d8)'s
per-package read and the ledger); Setup carries nothing per package.

**Amended 2026-11-24** (decision 9 of epic #36890). Studio's landing page is removed by its own card
([#36908](https://github.com/objectstack-ai/objectstack/issues/36908)), so the line per package keeps its content and
its two sources and loses that page. **Its next home is not ruled, and this amendment does not choose one** (merge
question 15): #36908 proposes it — the package's own Studio overview, or Setup's package detail. A home in Setup
would reverse the last clause of the paragraph above, which is the maintainer's to rule on that card and not a
reading of this text. Until #36908 lands, the landing carries the line as it does today.

Not taken (2026-11-06, ruling record 6691022506): (a) **a pair per package**, which puts a pair on a module its consumer
cannot see (ADR-0019 D2); (c) **N pairs sharing `<ns>_custom`**; (e) **an explicit split key**: a vendor who wants
separate customization ships a separate App (ADR-0130 D6). ADR-0019 and ADR-0130 are not amended. Only this decision
moves, from one pair per read-only package to one pair per App and one platform pair.

### D4 — The operational switch is offered on the item in Studio; clone survives only as "new similar"; Setup › Packaged automation retires {#d4}

ADR-0126 §7.4 chose Setup as the first surface for the packaged-flow toggle and clone; that was a surface choice (its
Fork D), not one of the §9 walls. This record moves the switch to where the item is and re-homes the clone:

- **The ledger switch, on the item** (#28148, N-04). In Studio, on a **read-only package's flow**, the Enabled switch
  binds the **activation ledger** (`GET /api/v1/automation/_status`, `POST /api/v1/automation/<name>/toggle`) and reads
  "off for this deployment", with its three readings from
  `ui/packages/app-shell/src/views/setup/packagedFlows.ts#activationReading`; on a **writable package's flow** it stays
  the definition switch ("disabled; publish to apply"). Two switches, two words — never one control that means
  different things by package. Maintainer, verbatim: 「#28148 只继续本部署开关，克隆部分停」.
- **Authority is the ledger door's, not Studio's.** The toggle's gate
  (`packages/runtime/src/domains/activation-gate.ts#refuseUngrantedActivationWrite`) admits `manage_metadata` in the
  `single` posture and, under the walled `group` / `isolated` postures, only the PLATFORM_ADMIN posture rung (ADR-0126
  §5); a tenant administrator there is refused with a sentence naming the platform operator. Studio pre-judges that
  verdict from the two served facts the console already reads (`features.tenancyPosture` through
  `ui/packages/app-shell/src/hooks/useTenancyPosture.ts#useTenancyPosture`, and `user.isPlatformAdmin` on the session
  — the posture-and-rung half of `ui/packages/app-shell/src/views/metadata-admin/catalog-scope.ts#walledCatalogReadOnly`,
  without its catalog-type filter, because the ledger gate has no type input, and ⛔ not that function itself, which
  answers `false` for a flow): the switch draws **disabled, in the console's own words**, for a principal those facts
  refuse, and the server's refusal is shown verbatim after any attempt — never a live control that always answers 403,
  and never a client copy of the gate's sentence.
- **Clone is kept only as "new similar"** (Q6; #28149, N-21; Studio N-22). The door takes a target package: given, it
  must be an installed **writable** package inside whose dependency closure the flow's objects lie; omitted, the target
  is the source's `<base>.custom`, ensured through [D3](#d3)'s door. ⛔ No package-less clone after that card: the
  omission no longer writes a package-less row. The copy is written **inactive**, so a "new similar" never double-runs
  beside its original (Context §4), and the response says so. A new machine name stays mandatory (ADR-0126 §7.1); the
  copy carries no base envelope and no lineage (§9's second bullet stands: no `cloned_from`, no diff against the base,
  no "based on vN" notice — on either surface). What the clone used to be *for* — changing what HotCRM's flow does —
  is [D9](#d9)'s declared override, not a copy.
- **Setup › Packaged automation retires** after two things have landed: the ledger switch on the item (this decision's
  first bullet) and the landing counts ([D3](#d3), N-24) — Q8, 「全部同意」. Until then it stays the deployment-wide
  operations overview; its retirement is N-28, with the Setup → Metadata redirects. The 2026-10-30 draft left this
  open; it is decided.
- **The action ledger switch is out of this epic** (#27842, #27504; 「四个小问题 同意」): `action` keeps ADR-0126 §8's
  disable leg where it is.
- **Amended 2026-11-17 — the action switch moves onto the action in Studio; Setup › Packaged Actions retires**
  ([#34724](https://github.com/objectstack-ai/objectstack/issues/34724), child of epic
  [#34571](https://github.com/objectstack-ai/objectstack/issues/34571); maintainer, verbatim:
  「打包动作不是应该在 studio 对应的软件包中自定义吗」, and on platform actions getting no switch, 「同意，立卡」).
  The bullet above is superseded: in Studio, on a **read-only app package**, each vendor action carries the activation
  ledger's switch — on the object's Actions view for an action embedded in the object, on the item's page in the "All
  metadata" area for a standalone `action` item — with the flow switch's control, words ("on / off for this
  deployment"), pre-judged gate and verbatim refusals (the first two bullets of this decision, unchanged). The doors
  are the ones Setup's page used and are unchanged: the read is the `sys_metadata_activation` list (rows with
  `metadata_type: 'action'`, absence meaning active), the write `POST /api/v1/actions/_activation/:object/:action`
  (objectstack#12348), its gate the same `refuseUngrantedActivationWrite`. **The platform's own actions** (those a
  kernel package ships, on `sys_user`, `sys_api_key`, `sys_sso_provider` …) **carry no switch anywhere** in the
  console, and the server door is not changed. A row that already switches a platform action off stays in force:
  no boot or upgrade step re-enables it (maintainer ruling
  [6944409840](https://github.com/objectstack-ai/objectstack/issues/34724#issuecomment-6944409840), on the
  measurement [6943920659](https://github.com/objectstack-ai/objectstack/issues/34724#issuecomment-6943920659)).
  Turning one on again is the activation door's `{ enabled: true }`, and the `ACTION_DISABLED` sentence for a
  platform action names that door rather than Studio. Setup's `nav_packaged_actions` entry and its
  `automation:packaged-actions` page retire in the same change as the switch, so no window is left without one; a
  bookmark of the page opens Studio. Action-clone stays unchartered (ADR-0126 §8 item 2): ⛔ no "new similar" for an
  action, and a customer's own button stays a new action in `.custom` ([D9](#d9)).
- **Amended 2026-11-24 — where the two switches are found** ([D1](#d1)'s amendment of that date; neither switch, its
  door nor its gate changes). "On the item" in the first bullet, and "on the item's page in the "All metadata" area"
  in the 2026-11-17 bullet, both read as **the item's page on its metadata address**: a read-only package's flow
  carries the ledger switch on its designer there, a standalone `action` on its item page, and an action embedded in
  an object on the Actions tab of that object's designer, which opens on the object's metadata address. "The landing
  counts" in the retirement bullet, and in Q8, is a condition of a retirement that has landed: Setup ships no
  Packaged automation page at `origin/main` `151e8123`. Decision 9 of epic #36890 moves the page those counts are
  drawn on ([D3](#d3)) and reopens nothing here.
- **Note (2026-12-21) — a permission-set copy into the organization customization package asks no closure question**
  (card [#40333](https://github.com/objectstack-ai/objectstack/issues/40333); ruling records [`7794435020`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7794435020)
  and [`7882924148`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7882924148); built by PR [#42363](https://github.com/objectstack-ai/objectstack/pull/42363)).
  The clone bullet above states the target rule for a flow: a given target "must be an installed **writable** package
  inside whose dependency closure the flow's objects lie". The permission-set copy door
  (`POST /api/v1/security/permission-sets/:name/clone`, N-20) asks the same rule of the `package` it is given, as two
  questions: whether the target's dependency closure reaches the source's package, and whether it reaches every object
  the set grants on (`packages/runtime/src/domains/new-similar-target.ts#newSimilarTargetRefusal`). **A Setup copy
  skips that dependency-closure judge for the installed organization customization package.** When the `package` the
  door is given is that package, known by its id and its namespace together
  (`packages/runtime/src/domains/package-organization-customization.ts#isOrganizationCustomizationPackageIn`), the
  door asks neither closure question, and only the installed and writable questions remain. The reason is measured
  (analysis [7882683704](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7882683704) on the card, on main `44b44808`):
  the save into that package already admitted a set granting on an installed App's objects, while the copy door
  refused the same landing `409 RESOURCE_CONFLICT` for a copy of an App's set and for a copy of a set already in the
  package that grants on an App's object. A copy is now judged as the plain create into the package is. The exemption
  belongs to the target and not to the surface: the door has no input that says who asks, so any caller that names
  this package as `package` is answered as Setup is. Studio's "Save as new" dialog is one: it reaches the exemption
  when the person picks this package after the door's `422`. What stays: a package that only shares the id, under
  another namespace, is an author's package and is asked both questions; every other target, a pair included, is
  asked the rule as written; a copy that names no package lands where it did, and one with no package to land in is
  still refused (ADR-0070 D1's note of 2026-12-03); the flow copy door is unchanged, and the package takes no flow
  (merge question 18); the new machine name stays mandatory, and the copy carries no lineage. No key, code or route is
  added. Pins: `packages/runtime/src/domains/permission-set-clone.test.ts`,
  `packages/qa/dogfood/test/organization-customization-export-reinstall.dogfood.test.ts`. Where a Setup copy lands is
  the note of this date under [merge question 19](#decided-here-where-the-rulings-were-silent-for-the-maintainers-merge).
  It is an add-only note: no sentence of this decision is rewritten.

Maintainer, verbatim (2026-10-30): 「打包自动化开关，这个就很奇怪，正常的操作我应该是在studio中进入 hotcrm app，选中一个流程，点禁用或者复制更符合逻辑吧？」

### D5 — The app → Studio bridge draws for a read-only package, as a browse entry {#d5}

objectui#12615's reasoning ("a pencil promised an edit Studio cannot deliver") rules out the **pencil**, not the
**entry**. For a read-only package the app switcher row and the app bar entry draw as "Open {app} in Studio" (an eye,
not a pencil; zh 「在 Studio 中查看 {app}」), for the same principals through the same gate
(`ui/packages/app-shell/src/hooks/useStudioDesignGate.ts` answers a posture, ⛔ still never a second derivation of
`writable`); a writable package keeps "Edit {app} in Studio". Kernel packages and an unread or failed package list
still draw nothing. (#27356 row 12, letter B; landed as PR #28076, 2026-10-30.)

Maintainer, verbatim: 「「Edit {app} in Studio」代码包/已安装包一律不画，合理吗？ai写完代码，人类需要进去确认啊」.

> **Note (2026-11-24, [#36363](https://github.com/objectstack-ai/objectstack/issues/36363),
> [#36485](https://github.com/objectstack-ai/objectstack/issues/36485) and
> [#36758](https://github.com/objectstack-ai/objectstack/issues/36758)).** D5 names two places that draw the bridge, the app
> switcher row and the app bar entry. From 768 px up the app shell now draws no top bar, and the page's button group
> carries nothing that opens Studio or edits the app (`ui/packages/app-shell/src/layout/ShellPageActions.tsx`, PR
> [#36621](https://github.com/objectstack-ai/objectstack/pull/36621)). There the entries are two rows of the sidebar's
> app-name menu (`ui/packages/app-shell/src/layout/SidebarAppMenu.tsx`, PR
> [#36789](https://github.com/objectstack-ai/objectstack/pull/36789); the maintainer's ruling on #36758:
> 「编辑布局+编辑应用两行」, and on the wording, 「设计布局 编辑应用」):
>
> - **"Design layout"** (zh 「设计布局」) turns on the design mode for the app on screen ([D1](#d1)'s note of the
>   same date) and opens no Studio. It is drawn for the principals D5's gate admits, for a writable package and a
>   read-only one alike. On an installed app the mode's changes are saved as this environment's customization, in the
>   App's paired `.custom` package ([D3](#d3); PR [#36437](https://github.com/objectstack-ai/objectstack/pull/36437)). For a
>   read-only package it is not drawn where the customization door is walled off for the caller: an organization wall,
>   and a caller who is not a platform administrator.
> - **"Edit app"** (zh 「编辑应用」) is D5's bridge: it opens the app's package in Studio. For a read-only package the
>   row reads "View in Studio" (zh 「在 Studio 中查看」) behind an eye, never a pencil.
>
> Where a top bar is still drawn, below 768 px and on an app's documentation pages, D5's two places are as D5 says:
> the app switcher's Studio row keeps the pencil or the eye, and so does the bar's own entry where the bar has room
> for it. Kernel packages and an unread or failed package list still draw nothing. D5 is left as written; read "the
> app bar entry" with this note.

### D6 — Not done, recorded so silence cannot be read as consent {#d6}

- **No per-organization override.** ADR-0131 D6's environment scope stands: `.custom` is the environment's package;
  under a wall the operator customizes for every tenant and a tenant administrator is refused (D3's ensure door, every
  write door). The organization axis ADR-0131 D1 removed does not return under another name.
- **Permission sets, positions and capabilities are not overridable.** They hold one name per deployment (ADR-0048's
  2026-10-08 addendum; ADR-0131 D3/D4 reference them by bare name with no package context), so a same-name item in
  `.custom` is the ambiguity that addendum refuses, not a disambiguable override. A customer's own set is a **new** set
  in `.custom` ("new similar", N-20); the base's sets are read-only and switchable through the ledger as today.
- **No structural change to a base field.** Type, requiredness, uniqueness, reference target, default, formula and
  anything DDL or a stored value depends on stay the vendor's ([D10](#d10)); the customer hides through views and
  permissions, as ADR-0131 D6's table has it.
- **No code-only type** (`hook`, `job`, `api`, `agent`, `field` on its own, …) gains an override channel.
- **No clone lineage, no field-level upgrade diff, no gate on `basedOn`** ([D2](#d2), [D4](#d4)) — the upgrade plan's
  advisory finding ([D2](#d2), amended 2026-11-06) refuses, merges and rebases nothing.
- **No fields table in the object designer** (#27356 row 14, letter **C**, maintainer 2026-10-30T10:07Z). The Records
  grid's columns and the Form canvas each enumerate every field and open the one field inspector; objectui#5813 and
  objectui#12450 stand. Maintainer, verbatim: 「Studio 的对象设计器，第一栏数据不就是每一个字段吗？表单对应的不也是每一个字段吗」.
- **No Setup designer for any type**, transitional redirects excepted ([D1](#d1)).
- **No package-less authoring destination survives** [D11](#d11): ADR-0070 D5/D6, completed.

> **Note (2026-12-09, card #40333).** The second bullet's "A customer's own set is a **new** set in `.custom`" stands
> for a set made for an App, in Studio on that App. A position or a permission set created in Setup is a new item of
> the organization customization package ([D3](#d3)). Neither is an override, so what the bullet refuses is
> unchanged. The first bullet holds for that package as it does for `.custom`: there is one per deployment, and
> neither its name nor its id, which both say organization, adds an organization axis.

> **Note (2026-12-17, card [#41793](https://github.com/objectstack-ai/objectstack/issues/41793)) — superseded in part by
> [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md).**
> The second bullet's "the base's sets are read-only and switchable through the ledger as today" no longer
> describes what a customer can do with the access an installed app ships. Maintainer, verbatim:
> 「对于客户安装的软件包，其中的对象权限客户应该有完全的控制全」 and 「包括岗位和权限集的自定义」. An installed app's permission set and
> position are adjusted in place, under their own names, through a difference item of the app's paired `.custom`
> package (`permission_extension`, `position_extension`; ADR-0168 D3). The item stores only what the customer
> changed, and the effective value is composed at read (ADR-0168 D2). What the bullet refuses stands: no same-name
> whole item of `permission`, `position` or `capability` is a declared override, and a difference item is no second
> holder of the name, since it is stored under its target's name as the object extension of [D10](#d10) is.
> Capabilities are untouched. A set or a position the customer creates stays where the note above puts it. The
> bullet is left as written; read "not overridable" and "read-only" with this note.

### D7 — Setup pages the move owes {#d7}

Administration reached through Setup's metadata pages today gets a page of its own under Setup before those routes
retire: **position holders** (`ui/packages/app-shell/src/views/metadata-admin/PositionHoldersSection.tsx`) and
**permission-set assignment** (`ui/packages/app-shell/src/views/metadata-admin/AssignedUsersSection.tsx`) are the two
live sections the move re-homes (#28241, N-27); **queue membership** has no section at this head; its Setup page is a
child of ADR-0142's landing (a row for its console step at that record's acceptance), not of this record's epic —
never inside a metadata page either way. Each is a people-and-organization page (the scope of `setup.access` and the
delegated-administrator gate), not a metadata page. ⛔ The redirects do not retire a Setup → Metadata route whose
administrative action has no Setup home yet.

> **Note (2026-12-16, card [#41584](https://github.com/objectstack-ai/objectstack/issues/41584), describing what PR [#41659](https://github.com/objectstack-ai/objectstack/pull/41659) ships, landing after it; the maintainer's
> phase-1 console acceptance, recorded in hand-over comment
> [`7765975662`](https://github.com/objectstack-ai/objectstack/issues/34584#issuecomment-7765975662) on [#34584](https://github.com/objectstack-ai/objectstack/issues/34584)).**
> On the old Permission Set Grants entry, the maintainer ruled, verbatim: 「对所有人都收掉」. The entry and its page
> are retired for everyone, a caller who holds `setup.access` without `studio.access` included, and Setup offers no
> separate grant page in their place. This overrides the placement above in one respect: the two assignment pages
> are no longer people-and-organization pages in the scope of `setup.access` and the delegated-administrator gate.
> The card retires the Position Members entry and page with it. Who holds a position is the position's Members tab,
> and who carries a permission set is the set's Usage tab. Both are reached from Setup → Access & Sharing →
> Positions and Permission Sets, entries gated on `studio.access` like the access directory whose lists they open.
> The gates are not changed by this note: a caller with `setup.access` and without `studio.access` loses both
> the direct-grant entry and the Position Members page until those gates are revisited, and that revisit is a decision of its own. On capabilities,
> the maintainer ruled, verbatim: 「只留在 Studio」. Setup draws no capabilities entry, so the cross-package
> directory that [D1](#d1)'s amendment of 2026-11-26 moves to Setup is reached there without its capabilities list.
> The last sentence above stands: the old addresses redirect to the pages that now hold their action. No other
> sentence of D7 changes.

### D8 — One effective read: package-less, base-named, layered, list and export reads agree, and the code package that ships a name is always a candidate {#d8}

Five reads serve an installed item's content, and today they can disagree (Context §5). Under this record they answer
from **one** resolution:

1. **The address of a name a code package ships is that package.** A package-less read (`GET /api/v1/meta/:type/:name`
   with no `?package`, the base app's rendering) of a name the loader registered for package X resolves to **X** — the
   code package is a candidate of `packagelessAddress`, and a stored row bound to another package never wins by being
   the only stored row (#28238, N-03). A stored row with **no** package — the row Setup writes today — keeps winning
   over the code package until [D11](#d11) migrates it; ⛔ that card does not break an existing customization.
2. **Within X's address, a declared override is served over the base's document, in every read but the base's own
   export (item 3).** The reads that serve X's name or carry X's customizations — the
   package-less read, the read naming X (`?package=X`), the layered read (`packages/metadata-protocol/src/protocol.ts#getMetaItemLayered`: `code` = the base's
   document, `override` = the `.custom` item, `effective` = the served one), the list (`GET /api/v1/meta/:type`, scoped
   to X or not) and the export that carries X's customizations, the **pair's** export `GET /packages/X.custom/export`
   (item 3; ⛔ never `GET /packages/X/export`, the base's own export, which item 3 keeps unchanged) — serve the **one**
   document the declaration selects, the `.custom` item that declares it. An item of the pair that
   bears X's name **without** the declaration, and an item of any other dependent that bears X's name — declared or not —
   have no place under this record: each is refused when its package publishes ([D2](#d2)); until N-09 lands, item 1 keeps
   the code package the owner of X's address, so such a row is not served as X's (N-03). A same-named item of a package
   **outside** X's closure is not a candidate for X's address at all; it is that package's own item, served under its
   own address (ADR-0048 §3.3's qualified reference).
3. **Export carries the declaration.** `GET /packages/hotcrm.custom/export` carries the overriding item with its
   `overrides` block; `GET /packages/hotcrm/export` carries the base unchanged. The whole-deployment export
   `GET /packages/export` (#28914) composes those per-package exports unchanged — every installed package the
   deployment's own code does not register, each entry exactly what its own `GET /packages/:id/export` answers, in
   ADR-0141 D5's hydrate order, so a `.custom` pair comes after its base when both are listed, and the pair of a
   code-registered base (item 1's code package) is exported alone, that base travelling with the deployment's code
   and not with the bundle — and adds no reading of its own
   (`packages/runtime/src/domains/packages.ts#assemblePackageExportBundle`,
   `packages/spec/src/api/package-lifecycle.zod.ts#PackageExportBundleSchema`). The epic's two-minute check, verbatim:
   「HotCRM 视图「定制」→ 三处读取同一列集、导出带声明、「恢复包原版」回原样」.
4. **A per-package customization read** (N-15) answers, for a base, its overrides, its extensions and its switched-off
   items — served rows and ledger rows, nothing computed — and the landing's counts and Studio's "only customizations"
   filter read it. (Amended 2026-11-24: the page that draws the counts moves, [D3](#d3); the read and its two readers
   do not.)

The pin that holds this is one test across the five reads for one item (#28238's acceptance names the first three and
the app's list); `packages/metadata-protocol/src/protocol.item-read-overlay-cache.test.ts` and
`packages/objectql/src/environment-overlay-five-types.test.ts` keep their meaning for the unmigrated row.

This supersedes ADR-0048 §3.3's "best-effort" sentence for every read that carries a type and a name: the context-free
read has an owner — the shipping package or its declared override — and "first match" is no longer an answer.

### D9 — Flows: an override is served over the code package's name, rebound in one reload, inherits the ledger identity, and waits for real version pinning {#d9}

A flow is behavioural (ADR-0126 §2): two live versions double-fire, and a replacement under a suspended run breaks it.
The declared override of [D2](#d2) applies to `flow` under four conditions, all of them this record's:

1. **Served over the code package.** `resolveFlowPrecedence` arms the item that declares `overrides` on the base's
   name — from `.custom` ([D2](#d2)) — **over** the loader's body for that name. An *undeclared* row of a held name
   inside the closure, and a dependent's row declared or not, is refused at publish ([D2](#d2)); the rank keeps shadowing — and
   warning on — every undeclared runtime row that still reaches it (a package-less row until [D11](#d11) migrates it, a
   row of a package outside the closure, and a dependent's until N-09 lands), exactly as today. The rank gains one
   case, "declared override", and the remedy it prints for the undeclared case names the declaration or a new name
   instead of the clone.
2. **Rebound in one reload.** The trigger of a held name is unbound from the base's definition and bound to the
   override's in one reload step of the engine (`kernel:ready` / `metadata:reloaded` sync); there is no window in which
   both definitions are bound or neither is, so a record change fires exactly one of them. Dropping the override (the
   "Restore package original" of [D2](#d2)) rebinds the base the same way.
3. **Ledger identity inherited.** `sys_metadata_activation` keys a flow by `(metadata_type, name)`
   (`packages/platform-objects/src/system/sys-metadata-activation.object.ts`), and the override keeps the base's name,
   so one ledger row switches **whichever** definition is armed for that name; `packages/services/service-automation/src/engine.ts#packagedFlowOwner` keeps
   answering the base's package for the name, so the toggle door and the §7.3 subflow guard still see a packaged flow. No second
   switch, no second row.
4. **Real version pinning first** (Q3; 「四个小问题 同意」: flow customization waits for real version pinning, with no
   interim publish gate). A suspended run resumes on the **version it started on**: `resolveResumeTarget` reads the
   run's pinned version (`flowVersion`, resolved through `sys_metadata_history` — ADR-0009 §2.2's `getByHash`, or the
   version the engine recorded for that name) instead of `flows.get(name)`, and finishes there; new runs start on the
   armed definition. That is what ADR-0009 §2.1 promised for `flow` and the resume never delivered (Context §7); it
   lands as N-12 before N-11 (the override) and N-18 (Studio) are cut, and no interim gate refuses an override meanwhile
   — there is simply no override door until the pin exists. The epic's two-minute check, verbatim: 「流程定制只跑新定义、挂起运行按旧版完成」.

What does not change: the subflow cascade (ADR-0126 §7.3 — disabling a flow another packaged flow calls is refused
naming the callers), the `FLOW_DISABLED` consult at `execute()`, and the walled operator gate on the ledger write
(ADR-0126 §5).

**`action`, the other Regime C type, takes the same shape later** (ruled 2026-10-31 on decision card #28364, in Q3's
pattern). Its precondition has landed: the action ledger switch is on `main` (#27842 and #27504, both closed 2026-10-30), and since
2026-11-17 it is drawn on the action in Studio ([D4](#d4) as amended, #34724). A declared override of a base's `action` is admitted, once its door is cut, under conditions 1–3
above read for an action: served over the code package's name, rebound in one reload, one ledger row for the name;
condition 4 does not apply — an action has no suspended run. The door itself is not cut here: there is no override door
for `action` yet, no interim gate, and no card of this epic opens one. An undeclared same-name `action` in a dependent is
refused at publish like any other overridable kind ([D2](#d2)); until the action override opens, the only fix is rename.
A customer's own button is a new action in `.custom` ([D4](#d4), "new similar"). ADR-0126 §3 places `action` in Regime C
on the maintainer's 「动作 可能是需要开关的，因为有的 action 我不想启用。」, which is why the switch came first.

### D10 — Object extension: `__c` fields are reserved to `.custom`, and a base field changes only within a display-property whitelist {#d10}

Objects are **extended**, never replaced ([D2](#d2)). The extension is the `objectExtensions` entry
(`packages/spec/src/data/object.zod.ts#ObjectExtensionSchema`, merged by
`packages/objectql/src/registry.ts#mergeObjectDefinitions`), authored into `.custom` — Regime E of ADR-0126, with two
rules added:

- **Extension fields end in `__c`, and only a `.custom` package may declare one.** *(Amended 2026-12-24, card #42763:
  the organization customization package declares them too, on the platform objects that take a customer's fields.
  Read "On Users and Organizations" below and merge question 32.)* Maintainer, verbatim: 「扩展字段用 __c 后缀，只有 .custom 包能用。」 So a customer's field on `crm_account` is `region__c`; a vendor's next version can
  never take that name — the suffix is refused in a non-`.custom` package at publish, at `os validate` and at the install
  door (`packages/metadata-protocol/src/protocol-package-install.ts#installPackage`), so a vendor artifact that ships
  one is refused on entry — and a customer's extension can never be mistaken for the vendor's. A field a vendor package adds to another vendor's object
  (ADR-0029 D7 extension, the HotCRM module case of ADR-0141 D7) keeps the plain spelling; the suffix names the
  customer's layer, and nothing else. The epic's two-minute check, verbatim: 「对象加字段落 `.custom`、名为 `xxx__c`」.
- **A base field is changed only within a display-property whitelist** (Q7). The extension may **patch** a base field's
  display properties — the properties whose change alters no DDL, no stored value, no validation verdict and no
  permission: label, description, help text, placeholder and the labels of picklist options are the class; the exact
  member list is a closed `packages/spec` constant the spec card measures against `FieldSchema` (N-08, N-23a) — the
  whitelist the write gate reads, never a judgement the gate makes — and a property is admitted into it by that test,
  never by convenience. Everything else on a base field — type, `required`, `unique`,
  `reference`, `defaultValue`, formulas, `options` membership — is refused on the extension with a prescription naming
  the whitelist ([D6](#d6)). The patch is a per-field map in the extension body; `mergeObjectDefinitions` applies it
  after the additive merges, and the ADR-0029 D9.2a scalar yield applies to it as to the three scalars.

Studio's "add field" on a base object ([D3](#d3)'s one surface) writes exactly this: an extension in `.custom`, the
name suffixed, the base untouched (N-23c).

**On Users and Organizations** (amended 2026-12-24, card [#42763](https://github.com/objectstack-ai/objectstack/issues/42763), ruling
record [`8020921410`](https://github.com/objectstack-ai/objectstack/issues/42761#issuecomment-8020921410) on #42761). A field that the organization
customization package adds ([D3](#d3), "The interface stage") is a customer's field: it ends in `__c`, and for the
reservation above this package stands where a `.custom` package does (merge question 32). Every
standard field type is taken, and no list of types or attributes is kept. The extension is judged by the rules that judge every package's extension, and by
none of its own. So a field may be required, the extension may add validation rules, and it may patch the display
properties of a field the platform ships
(`packages/spec/src/data/field-customization.ts#BASE_FIELD_DISPLAY_WHITELIST`). A package shipped as code may do all
three on these objects today. That an administrator may too is the maintainer's answer of 2026-12-24, verbatim
「能，和应用对象一样」 (ruling record [`8024397878`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-8024397878) on
#42783; merge question 31). A rule that this package adds is named as a `.custom` package's is
(`packages/metadata-protocol/src/protocol-object-extension-item.ts#judgePairValidationRuleNames`): the name ends in
`__c`, and is never one that a package's rule holds. The field layout, the related lists, the action layout and the
default visibility stay an object's own pair's to declare
(`packages/metadata-protocol/src/protocol-extension-arrangement.ts#judgeExtensionArrangement`). What would stop a
person from signing up is refused by the judge that a developer's field passes
(`packages/metadata-protocol/src/protocol-extension-sign-up-refusal.ts#judgeExtensionSignUp`; point 7 of the D2
Amendment of ADR-0092), asked at the save, the publish and a restore as it is at an install and at boot. A required
field with no usable default is one such. That judge reads no validation rule today: the boot tries the rules and
leaves out one that refuses every new row (`packages/objectql/src/extension-sign-up-boot.ts#ExtensionSignUpBoot`).
No boot follows a save, so the judge gains that case before the gate opens. The field kinds that nobody has run on a
sign-in table are measured before the gate opens (merge question 30).

**A shared option list is extended, never replaced** (amended 2026-12-04, ruling record 7406020670 on
[#39536](https://github.com/objectstack-ai/objectstack/issues/39536)). What holds for an object holds for the list a
base ships as a `picklist` and binds its fields to. The list stays the base's: its type takes no runtime create, no
overlay and no declared override, and the extension shape is additive only, with no key that removes, renames or
relabels an option. A customer adds values to it through the `picklist_extension` item of [D2](#d2), and **every
value such an item adds ends in `__c`**, refused otherwise at the item's doors (its save, its draft promotion and
its restore); the option's label stays free text. Maintainer, on the question
「客户给已装软件包选项列表加的值,要不要强制带专用后缀?」, verbatim: 「强制带专用后缀」. So a customer's lead source is
`trade_show__c` under the label the customer writes, and the vendor's next version may ship `trade_show` beside it.
Without the suffix the two would be one value: the registry refuses a list that arrives carrying a value an
extension already added (`packages/objectql/src/registry-picklists.ts#assertPicklistValuesDistinct`), so the
vendor's upgrade would be refused until the customer deleted theirs. The ruling places the refusal at the item's
doors: it is asked of every `picklist_extension` item, the pair's or another writable package's, and of nothing
else. A list's own values and a code package's `picklistExtensions` entry, which is never stored as an item, do not
pass those doors; whether either is to be judged for the suffix was not asked and is not ruled, so this is one rule
and not the two-sided reservation of the field rule above. It reaches shared lists only: a base field that declares
its own `options` keeps them the vendor's, and `options` membership stays refused on the object extension, as the
second rule above has it.

> **Note (2026-12-04, [#39536](https://github.com/objectstack-ai/objectstack/issues/39536), ruling record
> [`7406020670`](https://github.com/objectstack-ai/objectstack/issues/39536#issuecomment-7406020670); carried by
> [#39574](https://github.com/objectstack-ai/objectstack/issues/39574)).** The paragraph above reopens an earlier
> ruling, and only this far. The ruling that named the kind (2026-09-30, record
> [`5904864936`](https://github.com/objectstack-ai/objectstack/issues/18164#issuecomment-5904864936) on #18164)
> admitted `picklistExtensions` as the package-level extension and left the per-organization overlay
> "deferred to its own sub-issue on a measured customer requirement". On 2026-10-11 the maintainer dropped
> it, verbatim: 「按组织追加 picklist 值，不考虑」
> ([#22869](https://github.com/objectstack-ai/objectstack/issues/22869), landed by PR
> [#22982](https://github.com/objectstack-ai/objectstack/pull/22982)). Ruling 7406020670 reopens that ruling
> **for the customization pair's stored item, and for nothing else**. The per-organization axis it names stays as
> it left it: no organization appends values to a list, no environment overlay of a `picklist` opens, and
> [D6](#d6)'s "No per-organization override" is unchanged. Whether a per-organization append axis outside the pair
> is opened was not asked and is not ruled.

> **Note (2026-11-22, [#35901](https://github.com/objectstack-ai/objectstack/issues/35901)).** A third rule rides on
> the extension: **it places only what it brings.** `ObjectExtensionSchema.place` puts a field of the extension's own
> `fields` into a group of the extended object after or before a member, a group of the extension's own after or before
> one of the object's groups, and a child list of the extension's own package after or before one of the object's tabs.
> A field of the base (or of another package's extension), a group key the base declares, and another package's list
> (placed as a tab or by a group's `relatedList`) are refused at parse or at `defineStack` and skipped by the merge with
> a warning: the base's arrangement stays the base's, as its fields beyond the whitelist do. A field is the extension's
> by where it comes from, not by its presence in the extension's `fields`: a base field the extension redeclares for its
> display (admitted above) is still the base's, and the extension cannot place it. The merge judges every door, the
> stored `object_extension` row and an unparsed manifest body included. The placements are applied once, by the registry fold
> (`packages/objectql/src/registry-extension-placement.ts#applyExtensionPlacements`, after every contributor's fields are
> merged), so the record page, the forms and Studio read one arrangement, and uninstalling or disabling the package
> leaves the base's order as it was. They arrange only what the base declares (ruling 7073014077: a list placement
> where it declares `relatedLists`, a group or field placement where it declares `fieldGroups`); elsewhere the base's
> automatic arrangement stays and the boot log names the placement. Studio shows such an item read-only with its
> source package, as it shows a contributed item ([D3](#d3)).

> **Note (2026-11-24, [#36498](https://github.com/objectstack-ai/objectstack/issues/36498), built by
> [#36517](https://github.com/objectstack-ai/objectstack/pull/36517)).** The rule of the 2026-11-22 note has one exception:
> the paired `.custom` package of the App the object belongs to. Maintainer, verbatim:
> 「软件包字段、子表自定义分三种，原始软件包，继承软件包和环境管理员覆盖，继承软件包 我记得已经有一套标准，只能申明插入位置，原始软件包、环境管理员
> 应该可以申明完整的配置」. The pair's object extension may declare `fieldGroups` and `relatedLists`, in the shape an
> object declares them in. Each key it writes replaces, whole, the result of the base's arrangement and every
> extension's placements; a key it does not write keeps that result. Nothing is merged entry by entry (one exception,
> a shown tab's `label` in `relatedLists`: the note of 2026-12-20 below). A field no
> group lists still shows, after the last group. A tab no entry names still shows, after the listed ones: only
> `{ list, hidden: true }` hides it. The registry fold applies the pair's keys last, after the placements
> (`packages/objectql/src/registry-custom-arrangement.ts#applyCustomArrangement`).
>
> Any other package that writes either key on an extension is refused by one judge
> (`packages/metadata-protocol/src/protocol-extension-arrangement.ts#judgeExtensionArrangement`): at the save, the
> restore and the draft promotion of the item (`VALIDATION_ERROR` / 400), at `os validate` and `os build`, and at
> marketplace install. The refusal prescribes `place`. A `.custom` package that is not the object's pair is not
> applied, and the boot log names it. Where the App's pair and a per-package pair an earlier version created both
> write a key, the App's pair is served ([D3](#d3)). The 2026-11-22 note is left as written; read "the base's
> arrangement stays the base's" with this note.

> **Note (2026-11-30, [#36548](https://github.com/objectstack-ai/objectstack/issues/36548), built by
> [#38706](https://github.com/objectstack-ai/objectstack/pull/38706); carried by
> [#38438](https://github.com/objectstack-ai/objectstack/issues/38438)).** One sentence of the note above no longer
> describes every door: "A `.custom` package that is not the object's pair is not applied, and the boot log names it."
> Maintainer ruling (record
> [`7268226134`](https://github.com/objectstack-ai/objectstack/issues/36548#issuecomment-7268226134); this note is its
> item 5, arm (c)), on the question 「非配对的定制包写页面排布，保存和安装时要不要当场拒绝？」, verbatim:
> 「保存和安装都拒绝」. So at every door that can read the installed packages, a `.custom` package that is not the
> object's pair is refused when its object extension writes `fieldGroups`, `relatedLists` or `actionLayout`: at the
> save, the restore and the draft promotion of the item (`VALIDATION_ERROR` / 400), and at marketplace install
> (`VALIDATION_ERROR` / 422, with nothing installed). A package duplicate saves each copied row through the save door,
> so it meets the same refusal row by row, and it answers in its own shape: the refused row is listed in the
> duplicate's `failed[]` with the save door's sentence as its `error` and no code, and nothing is stored for that row
> (`packages/metadata-protocol/src/protocol-package-commits.ts#duplicatePackage`; pinned in
> `packages/objectql/src/protocol-custom-arrangement.test.ts`). The refusal names the object's pair in its
> first sentence, or says that the object has none, and no error code is minted. The judge is the one the note above
> names, now asked with the lookup the registry fold serves by
> (`packages/metadata-core/src/customization-pair-lookup.ts#pairsOf`, of the object's owner). A per-package pair an
> earlier version created stays admitted on its own package's objects. A target whose owner the door does not know
> (at install, neither the delivered artifact nor the registry names it) is not judged by role, by item 3 of the same
> ruling; there the registry fold's skip is the backstop, as in the paragraph below.
>
> Where no door can read the installed packages, the sentence stands as written: `os validate` and `os build`, which
> keep the suffix rule alone, a code-defined stack booted without them, and a stack that names no package id. There
> the writer is still not applied and the boot log names it, because boot never refuses. With this note, the note
> above agrees with the note below ("Any other package is refused"). The upgrade guidance is the migration entry
> `non-pair-custom-arrangement-refused`. The note above is left as written; read that sentence with this note.

> **Note (2026-11-24, [#36366](https://github.com/objectstack-ai/objectstack/issues/36366), built by
> [#36629](https://github.com/objectstack-ai/objectstack/pull/36629)).** `actionLayout` is the third key of that exception
> (`packages/spec/src/data/field-customization.ts#CUSTOM_ARRANGEMENT_KEYS`). It arranges an object's actions for one
> scope each, in a `list` arm and a `record` arm
> ([ADR-0085](./0085-object-semantic-roles-over-surface-hint-blocks.md) §2's note of 2026-11-23). On an object
> extension only the object's paired `.custom` package may write it. Any other package is refused by the same judge
> at the same doors; for this key the refusal prescribes the action's own `locations` and `order`. Each arm the pair
> writes replaces the served arm for that scope, whole; an arm it does not write stays. The server's doors refuse the
> shape, not the reference: a name that is no action of the object, or one not placed in the arm's scope, is refused
> by design mode's Save and by the CLI rule
> (`packages/lint/src/validate-object-action-layout.ts#validateObjectActionLayout`) only.

> **Note (2026-12-17, card [#41793](https://github.com/objectstack-ai/objectstack/issues/41793)) — amended in place by
> [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md).**
> The pair's object extension gains one key that reaches access: `sharingModel`, the object's default visibility,
> which the customer may set tighter or wider than the base declares (ADR-0168 D3.1). Maintainer, verbatim:
> 「不应该存在 合并规则取『较窄者』，客户自定义的，就应该以客户为准」. Only the object's paired `.custom` package may write it. It is
> judged at the doors where the arrangement keys of the notes above are judged, and applied by role at the
> registry fold, never as a scalar of `mergeObjectDefinitions`. "Extended, never replaced", the `__c` rule and
> the display-property whitelist stand as written: the whitelist's "no permission" speaks of what a patch of a
> base field may alter, and the new key is the object's, not a field's. The key is declared here and exists from
> the card that enforces it (#41794), not before.

> **Note (2026-12-20, card [#41414](https://github.com/objectstack-ai/objectstack/issues/41414), PR
> [#42340](https://github.com/objectstack-ai/objectstack/pull/42340); the seat's ruling in claim amendment 1, record
> [`7882584918`](https://github.com/objectstack-ai/objectstack/issues/41414#issuecomment-7882584918)).** The note of
> 2026-11-24 on [#36498](https://github.com/objectstack-ai/objectstack/issues/36498) says of the pair's arrangement
> keys, "Nothing is merged entry by entry." For `relatedLists` that sentence has one exception, and it carries one
> field, `label`. An entry of the pair's `relatedLists` that shows a list (it is not `{ list, hidden: true }`) and
> authors no `label` of its own keeps the `label` of the entry that the base's arrangement and the extensions'
> placements gave for the same `list` name: the owner's entry, or a placement spliced into the owner's list. Nothing
> else of that entry is carried: its `columns` and every other key are replaced whole, as the 2026-11-24 note says.
>
> The reason is protocol 19.1. `@objectstack/spec` 19.1.0 retires a relationship field's `relatedListTitle`, and the
> conversion `field-title-keys-to-parent`
> (`packages/spec/src/conversions/entries/19/field-title-keys-to-parent.ts#fieldTitleKeysToParent`) moves that title
> onto the owner's `relatedLists` entry `{ list, label }`. Before 19.1 a paired arrangement still showed the title,
> because the page read it from the child's field. After the move, a bare `child` or a `{ list: 'child' }` with no
> `label` in the pair's arrangement replaced the owner's entry, and the title was lost; the contract review of PR
> #42340 found it (finding S1). The bounds:
>
> - The match is by the exact `list` name. A bare child name over an owner entry `child.field` carries nothing:
>   the title's translation key is `_relatedLists.<list>`, keyed by the owner's literal `list`, and the served name
>   would differ.
> - A hidden entry carries nothing.
> - A `label` the pair's entry authors always wins.
>
> The exception also widens what an owner `label` authored before 19.1 does: a bare arrangement entry used to drop
> it, and now keeps it. The registry fold applies it
> (`packages/objectql/src/registry-custom-arrangement.ts#applyCustomArrangement`), and the lint fold that decides
> which `_relatedLists.<list>.label` keys a translation may address mirrors it
> (`packages/lint/src/related-list-titles.ts#foldRelatedListExtensions`). The
> 2026-11-24 note is left as written apart from a pointer to this note; read its "Nothing is merged entry by entry"
> with this note.

### D11 — Migration, then closure: package-less overlay rows become declared overrides, the package-less write closes, and the stopgaps retire {#d11}

- **Migrate** (N-16, Q5). Every `sys_metadata` row with `package_id` NULL that overlays an item a code package ships
  becomes a declared override of that item in the base's `<base>.custom` (created by [D3](#d3)'s ensure door as needed),
  `basedOn` set to the installed base package's `manifest.version` at migration. A package-less row for an item **no** package ships is
  environment metadata, not an overlay, and is not touched. A row over an item a kernel package ships is not migrated
  while the ensure door refuses a kernel package ([D3](#d3), amended 2026-11-06): like the row of any base whose pair
  that door refuses (`packages/metadata-protocol/src/protocol-customization-package.ts#customizationPairEnsureRefusal`),
  it stays as it is, served as [D8](#d8) item 1 says, and its package-less write stays open until the kernel whitelist
  admits the item into the platform pair (*decided here where the rulings were silent; merge question 10*). A pair
  created under the per-package unit before 2026-11-06 — a module's `<module id>.custom`, or the one kernel
  package's pair that today's door creates before it answers `422` to the next — is re-identified by the same
  ceremony as its App's pair when it holds the App's own namespace (the installed record's id and dependency
  rewritten to the App's, its rows re-bound to the new id, its items and declared overrides kept against the same
  base), and moved into the App's pair when it holds a member's own namespace (ADR-0019 D4); until then it is
  served as it is, the ensure door serves the readable verdict naming the ceremony rather than `422`, and a kernel
  one waits for the whitelist with the rows above (*decided here where the rulings were silent; merge question
  12*). The migration is idempotent and reports per base what it moved; it runs as a CLI ceremony the
  administrator invokes, in the shape ADR-0131 D10 set.
- **Close** (N-16). After the migration, a package-less write onto a packaged item (`PUT /api/v1/meta/:type/:name` with
  no `?package`, the "Customize with an overlay" path Setup offers) is refused with a prescription naming the pair:
  `packagelessAddress` stops answering an unbound binding for a packaged name, and the five-type
  `allowEnvironmentOverlay` tier stops opening a write door — it survives as the predicate the migration reads and the
  read path honours for a row not yet migrated. The three Setup/Studio writes that produce such rows today — rollback
  onto a read-only package's item, source save, reset/delete of the overlay — are offered only on the writable package
  ([D1](#d1)).
  (Pointer added 2026-12-23: "a prescription naming the pair" is read with the amendment note of 2026-12-22 under D3
  of [ADR-0150](./0150-behavioural-metadata-addressed-by-package-objects-keep-the-literal-prefix.md), card #42036. For
  a `dashboard`, a `report` and an `email_template`, while every package that holds the name is disabled and a row or
  a draft is stored for the name under no package (for an `email_template`, at the locale the write addresses), the
  refusal gives the enable as its remedy and names no pair, on each of the five writes naming no package that the
  close answers. A `view` and a `translation` keep the sentence that names the pair; that note says what they wait
  for, and what does not move. An item a kernel package ships keeps its own sentence, which is chosen first.)
- **Retire**: the package-less clone ([D4](#d4)), the Setup designer routes for the seven pillar types ([D1](#d1), by
  redirect), Setup › Packaged automation ([D4](#d4), N-28), and the "Read-only · Customize with an overlay" link
  (#27927) that sends Studio to Setup. (Amended 2026-11-24: "the seven pillar types" is the 2026-10-31 name for the
  object, the view, the page, the dashboard, the report, the flow and the permission set. The redirects stay, and
  follow each item to where [D1](#d1) now opens it.)

This completes ADR-0070 D5 ("Retire the stopgaps via a migration affordance") for the overlay rows, which that record
left to "A small migration (or admin action)".

## Supersede table {#supersede-table}

Each clause this record supersedes or amends, quoted as recorded, then the rule now, then the gate and the pin that change —
every symbol as a `path#symbol` anchor the symbol gate resolves on `origin/main` `69ce01d7`. Prime Directive #13: the
recorded sentences stay in their records; their Status lines carry the dated pointer; nothing below is edited there.

| Record · clause | Recorded (verbatim) | Rule now | Gate and pin that change |
|:---|:---|:---|:---|
| **ADR-0126 D1** (§2, Regime C for behavioural types; §3 assigns `flow`) | "→ **Disable + clone** (Regime C — amendment ruling 2, the landed #11513 shape generalized). Three independent parts, no ceremony connecting them: the packaged base is **locked** — in-place edit refused loudly at the write door, the refusal naming the sanctioned path; each packaged behavioral artifact carries an **enable/disable switch** — a ledger row flip (§4), operator-gated per §5; customization is **authoring an ordinary sibling artifact** (clone or from scratch; new machine name mandatory, whole-definition copy — §7.1). There is no designated-replacement linkage. ⛔ Never silent override, never an overlay read path." | The base stays locked and the switch stays ([D4](#d4)); customization of a behavioural item is a **declared override** in `.custom`, served over the base's name under [D9](#d9)'s four conditions. "Never silent" stands — the override is declared and refused when undeclared ([D2](#d2)); "never an overlay read path" is superseded for the declared case. | `packages/metadata-protocol/src/protocol-packaged-base-refusal.ts#refusePackagedBaseOverride` admits a declared override from the base's paired `.custom` and keeps refusing every other write onto a sealed item; `packages/services/service-automation/src/flow-precedence.ts#resolveFlowPrecedence` gains the declared rank. Pins: `packages/metadata-protocol/src/protocol.packaged-base-refusal.test.ts`, `packages/services/service-automation/src/flow-name-shadowing.test.ts`, `packages/services/service-automation/src/flow-precedence-loader-set.test.ts`. Cards N-09, N-11. |
| **ADR-0126 D4 wall 1** (§6 item 1) | "**The #6190 phantom-overlay wall.** Any design that needs `allowOrgOverride` flipped on a behavioral type has drifted back into #6190 — that is a stop-and-report, not a pin to update. The identity pin (`protocol.org-scoped-write-refused.test.ts`, exactly five overlay types) turning red on such a flip is the pin working. This wall's corollary stands too: name-redirection — resolving a packaged artifact's name to some other artifact at dispatch — is an overlay **read** path under another name, rejected on the record (2026-08-25 discussion); with no designation linkage in the model (§4) there is also nothing to redirect to." | No registry flag is flipped and no organization axis returns: the opt-in is the item's own declaration, judged against the closure ([D2](#d2)). The corollary is superseded for the **declared** case only: a declared override is served at the base's name ([D8](#d8), [D9](#d9)); an undeclared redirection stays refused. | `packages/metadata-protocol/src/protocol.org-scoped-write-refused.test.ts` **stays green and unchanged** — it pins that no organization-scoped write is accepted, which this record keeps; the five-type exemption it once guarded is retired by [D11](#d11), not re-opened. The declared rank lands in `packages/services/service-automation/src/flow-precedence.ts#resolveFlowPrecedence`. Card N-11. |
| **ADR-0126 §7.1** (Clone, first bullet) | "⛔ No same-name clone in a second package: storage legitimately holds both — the uniqueness index keys on `(type, name, organization_id, COALESCE(package_id, ''), COALESCE(bundle_member, ''))` (ADR-0005, amended 2026-08-09 by #6825 and 2026-10-12 by #22877 ruling A; ADR-0048 governs the cross-package coexistence) — and the engine's name-keyed flow map makes the winner insertion-order: measured as a silent, non-deterministic replacement (#11665 §2.2; #11997 tracks the shadow diagnostics independently of this model)." | A same-name item in a second package is admitted in exactly one shape: the **declared** override from the base's paired `.custom`, the one package admitted to declare ([D2](#d2)) — served by its declaration and never by insertion order ([D8](#d8), [D9](#d9)). "New similar" keeps the mandatory new machine name ([D4](#d4)); the prohibition stands for every undeclared shape. | `packages/services/service-automation/src/flow-precedence.ts#resolveFlowPrecedence` arms by declaration, not arrival; `packages/runtime/src/flow-clone.ts#cloneFlowDefinition` keeps the new name mandatory. Pins: `packages/services/service-automation/src/flow-name-shadowing.test.ts`, `packages/services/service-automation/src/flow-sync-one-precedence.test.ts`. Cards N-09, N-11, N-21. |
| **ADR-0131 D6** (Managed; regimes re-homed at environment scope) | "**No door edits a managed definition** — not Setup, not Studio, not the data or metadata API; to change one, the vendor publishes a version and upgrades reach it untouched. What the customer changes lives **beside** the managed item, as environment-level state that upgrades never touch — the three regimes of [ADR-0126](./0126-packaged-metadata-customization-model.md), kept and re-homed at environment scope:" · O: "an environment row of the **same name** replaces the managed item **whole** — ADR-0005's environment layer, exactly as today, with the per-organization axis retired." · C: "**clone** is a whole-definition sibling under a **new name** with no linkage to the base (ADR-0126 §7.1, amendment ruling 2)." | The managed definition is still never edited. What the customer changes is an **item of `<base>.custom`** — a package, exported and deployed — not an environment row: O becomes the declared override (same whole replace), C's clone becomes "new similar" into `.custom` and the behavioural override of [D9](#d9), E's extension lives in `.custom` under [D10](#d10)'s rules. Environment scope stands; no per-organization axis. | `packages/metadata-protocol/src/protocol-environment-rows.ts#packagelessAddress` stops addressing a packaged name to an unbound row once [D11](#d11) has run; `packages/metadata-protocol/src/protocol.ts#servedOverlayRowCandidates` serves the declared override within the base's address. Pins: `packages/metadata-protocol/src/protocol.packageless-save-address.test.ts`, `packages/metadata-protocol/src/protocol.item-active-rows-one-read.test.ts`, `packages/metadata-protocol/src/protocol.item-read-overlay-cache.test.ts`. Cards N-10, N-16. |
| **ADR-0005 five-type tier** (binding principle 5; the 2026-05-22 amendment's whitelist; addendum (d)'s registry opt-in, spelled `allowEnvironmentOverlay` since protocol 18) | "**Whitelist by type.** Only types explicitly enabled for overlay can be saved through `PUT /api/v1/meta/*`. Phase 1 ships with `view` and `dashboard` enabled; other types return `400 customization_not_allowed`." · "only the metadata types whose runtime semantics are **render-time** can be overridden per organization. Anything that influences the **physical schema, persisted contract, or automation guarantees** must be platform-global." · "The **opt-in for runtime org customization** lives in exactly one place: the `allowOrgOverride` boolean on its `DEFAULT_METADATA_TYPE_REGISTRY` entry." | What a customer may override is decided by **declaration and closure** ([D2](#d2)), for every runtime-creatable item type except the three of [D6](#d6); the per-type tier no longer opens a write door. The registry flag survives as the migration's predicate and the read of an unmigrated row ([D11](#d11)). ADR-0005's whole-document rule, its `id`-stripping rule and its storage shape are untouched. | `packages/spec/src/kernel/metadata-plugin.zod.ts#allowEnvironmentOverlay` stops gating the write; the type half of the sealed-item predicate in `packages/metadata-protocol/src/protocol.ts` reads the declaration instead. Pins: `packages/objectql/src/environment-overlay-five-types.test.ts` (re-judged for the migrated state), `packages/metadata-protocol/src/protocol.packaged-base-refusal.test.ts`. Cards N-08, N-09, N-16. |
| **ADR-0048 §3.3** (prefer-local, qualify-to-cross) | "A *context-free* read (`getItem` with no package id) is best-effort: it returns the first match and the caller is expected to pass the package id when it cares." | A context-free read of a name a code package ships has an **owner**: that package, or its declared override in `.custom`; a same-named item of a package outside the closure is served only under its own address ([D8](#d8)); inside the closure it is a declared override or refused at publish (the §3.4 row). "First match" is no longer an answer for a read carrying a type and a name. | `packages/metadata-protocol/src/protocol-environment-rows.ts#packagelessAddress` (the code package becomes a candidate); `packages/metadata-protocol/src/protocol.ts#packagelessReadAddress`. Pin: the five-read agreement test of #28238 (new) beside `packages/metadata-protocol/src/protocol.item-read-overlay-cache.test.ts`. Cards N-03, N-10. |
| **ADR-0048 §3.4** (per-item cross-package detection retires) | "The cross-package **throw is retired**; two distinct packages coexist on the same bare name by construction." | Stands for packages with **no dependency relation**. Inside a base's dependency closure it is superseded: the paired `.custom`'s item bearing a base item's name is admitted only as a **declared** override and is otherwise refused at publish — declare or rename; any other dependent's item bearing a base item's name is refused at publish, declared or not — rename ([D2](#d2); ruled 2026-10-31 on #28364 and #28390). The same-package overwrite sentence and the 2026-10-08 narrowing stand. | The N-09 write gate reads the closure (`packages/metadata-protocol/src/protocol-write-package-scope.ts#resolveWritePackageScope`) and refuses the undeclared same-name item at publish; `packages/metadata-protocol/src/protocol-packaged-base-refusal.ts#refusePackagedBaseOverride` admits the declared one from the paired `.custom` alone. Pins: `packages/metadata-protocol/src/protocol.packaged-base-refusal.test.ts` (new case); the five-read agreement test of #28238. Cards N-09, N-10. |
| **ADR-0009 `executionPinned`** (§2, §2.1 `flow`, §2.4) — the resume reading; **amended, not superseded** | "A type with `executionPinned: true` gives a **stronger guarantee** than `supportsVersioning: true`" · `flow`: "Step executions can pause across redeploys" · "The row stores **only** the triple — never an inlined snapshot. The snapshot is recovered on demand via `repo.getByHash(ref, hash)`." | Nothing in ADR-0009 is reversed; its guarantee is **delivered** for `flow`: a suspended run resumes on the version it started on, and the version a flow's name serves may be a declared override's ([D9](#d9)). What changes is the engine's reading of the flag — resume by name, i.e. HEAD — which the record never sanctioned and the code did; ADR-0009's Status line says "Amended by", because no sentence of it is reversed. | `packages/services/service-automation/src/run-resume.ts#resolveResumeTarget` resolves the pinned version instead of `flows.get(name)`, through `packages/metadata-protocol/src/sys-metadata-repository.ts#getByHash` or the engine's recorded version. Pin: `packages/services/service-automation/src/unresumable-suspension-cause.test.ts` (re-judged: a renamed node on HEAD is no longer `RUN_NOT_FOUND` for a run pinned to the old version). Card N-12. |
| **ADR-0141 D3** (deferred, by name) — the uninstall row | "**Uninstall protection** — refusing to uninstall a package another installed package depends on" · "The uninstall proceeds; the dependent's lookups dangle. Only ADR-0029's extender refusal stands" · "A first customer uninstall that strands a dependent" | For the **paired case** the item is decided: uninstalling a base is refused while its `<base>.custom` exists, naming it ([D3](#d3)). The general item — a dependent that is not the base's own `.custom` — stays deferred with its trigger. | `packages/objectql/src/registry.ts#uninstallPackage` gains the pair check beside the ADR-0029 extender refusal (`packages/objectql/src/registry.ts#PackageUninstallExtendedError` is the shape). Pin: `packages/objectql/src/registry-assert-package-uninstallable.test.ts`. Card N-14. |
| **ADR-0070 D3** (select-or-create a base first) and **D5** (retire the stopgaps via a migration affordance) — the paired case | D3: "Every authoring surface follows the same contract; none silently defaults into a catch-all:" · D5: "Existing `package_id = null` rows are not broken." · "A small migration (or admin action) can bulk-assign legacy orphans to a default base named for the environment." | For a customer's first customization of an installed base, the base is `<base>.custom`, created by the ensure door without a prompt ([D3](#d3)) — a deterministic, declared, per-base target, not a catch-all; everywhere else D3's prompt stands. A package-less overlay row of a packaged item migrates into that pair as a declared override, not into "a default base named for the environment", and the package-less write then closes ([D11](#d11)); a package-less row no package ships keeps D5's treatment. | `packages/metadata-protocol/src/protocol-write-package-scope.ts#resolveWritePackageScope` (the target package the ensure door hands the write); `packages/metadata-protocol/src/protocol-environment-rows.ts#packagelessAddress` (closes after the migration). Pin: `packages/metadata-protocol/src/protocol.packageless-save-address.test.ts`. Cards N-13, N-16. |
| **ADR-0029 D7** (shell + slots; contributions) — amended, not superseded | the D7 heading, verbatim: *Shared admin surfaces are "shell + slots"; capability plugins contribute navigation* | The contribution model is unchanged. What D7 did not fix is fixed here: an item another package contributes to a base (a navigation contribution, an extension field, a flow on the base's objects) is drawn **greyed, with its source package named**, when the base is open in Studio ([D3](#d3)). | No gate or pin exists today for the drawing; the Studio one-surface card adds the pin. Card N-19. |
| **ADR-0126 §7.4** (surface) and **§9** first bullet — moved and lifted in part, not reversed | §7.4: "**Leaning D2 — a Setup page for packaged automation** (final call rides this ADR's merge)" · §9: "The ServiceNow-style overlay layer (badge / customization list / diff-vs-base / revert / upgrade skip-report) — recorded as the mature direction **if** customer pull for in-place customization appears; deferred again here." | The switch moves to the item in Studio and the Setup page retires after the landing counts ([D4](#d4)); badge, customization list and revert are chartered on served facts; the upgrade plan's advisory finding is chartered (amended 2026-11-06); a field-level diff-vs-base view and the skip-report as a merge tool stay deferred ([D2](#d2)). | `packages/runtime/src/domains/activation-gate.ts#refuseUngrantedActivationWrite` is unchanged (the authority stays the door's); the console binds it from Studio (`ui/packages/app-shell/src/views/setup/packagedFlows.ts#activationReading`). Cards N-04, N-15, N-24, N-28. |
| **ADR-0070 D3** (select-or-create a base first) and **D4** (the package is the lifecycle unit) — the organization customization package (row added 2026-12-09, card #40333) | D3: "Every authoring surface follows the same contract; none silently defaults into a catch-all:" · D4: "**Delete**: deleting a writable package **cascades** to all its metadata items" · "**Duplicate**: clone a base into a new writable package" | A position or a permission set created in Setup lands, without a prompt, in the organization customization package ([D3](#d3)): one fixed package that takes two types, named by the interface on a form that says so, so neither a catch-all nor silent. That one package is not deleted, as the card asks (item 3 of its *Asked* list; merge question 21: "uninstall, which is also delete"), and not duplicated, by this record's own choice (merge question 21); it is exported as D4 says. D3's contract and D4 stand for every other create and every other package, and D1 stands: the kernel defaults no create into it. | That create does not raise the ask (`ui/packages/app-shell/src/views/metadata-admin/PackageCreateAsk.tsx#usePackageCreateAsk`); `packages/runtime/src/domains/packages.ts#isDisableablePackage` answers false for the package, and `packages/spec/src/api/package-api-assembled.zod.ts#SERVED_ROW_VERDICTS` gains the verdict for uninstall; the kernel's close (`packages/metadata-protocol/src/protocol-packageless-create.ts#packagelessCreateError`) is unchanged. Pins: new, cut under #40333. |
| **ADR-0084** *Organization-level content* (the amendment of 2026-11-26, first and second bullets; the first note of 2026-12-03) — a position or a permission set created in Setup (row added 2026-12-09, card #40333) | "**There is no catch-all package.**" · "When no package resolves, the interface asks the person to pick a package or create one." · the note: "Q-a (answered A: Setup's new permission sets and positions ask for a package)" | For that create the ask is dropped and Q-a is reversed: the item lands in the organization customization package ([D3](#d3)). The first bullet is narrowed by that one package and no further: it takes two types, the kernel defaults nothing into it, and no package catches any other create, which still asks. Q-b and Q-d of the same note stand. | The ask and the pins of the row above. The type gate is new, judged where a save is judged (merge question 18). |
| **ADR-0084** Q-b of the first note of 2026-12-03 — a new shared view made in a system app (row added 2026-12-24, card #42763) | "Q-b (answered C: a shared view or report made in a system app is refused, with a pointer, until a platform pair exists)" | No platform pair is created. A new shared view of a platform object is saved into the organization customization package, which also takes a new field on Users and Organizations ([D3](#d3), "The interface stage"). A report stays refused. | `packages/spec/src/kernel/organization-customization-package.ts#ORGANIZATION_CUSTOMIZATION_METADATA_TYPES` gains the two types (cards #42766 and #44447; pin `packages/metadata-protocol/src/protocol-organization-customization-package.test.ts`); the console's `ui/packages/app-shell/src/views/runtime-metadata-persistence.ts#resolveRuntimeCreatePackage` ensures the package for a view in a system app (card #42776) |

Two anchors the epic's territory names are **not** superseded clauses and are listed so they are not read as one:
`packages/spec/src/kernel/namespace-prefix.ts#deriveNamespaceFromPackageId` keeps its rule — an explicitly declared
namespace always wins — and [D3](#d3) simply declares one for the pair (pin:
`packages/spec/src/kernel/namespace-prefix.test.ts`, `packages/metadata-protocol/src/protocol.duplicate-package-target-namespace.test.ts`;
card N-13); `packages/objectql/src/registry.ts#mergeObjectDefinitions` keeps its additive merge and gains the
display-property patch and the `__c` reservation ([D10](#d10); pins
`packages/objectql/src/registry-object-extension-nonenumerated-prop-discard.test.ts`,
`packages/objectql/src/registry-extension-system-columns.test.ts`; cards N-23a/b).

## The eight questions, as agreed {#q1-q8}

Maintainer, 2026-10-30, verbatim: 「等我拍板的 8 个问题，全部同意」. Epic #28236 lists the eight in this order; each
is fixed above where it bites.

| # | Question | Agreed answer | Where |
|:---|:---|:---|:---|
| Q1 | Undeclared same-name item of a base's item | Refused at publish — every dependent package in the base's closure, every overridable type; the paired `.custom` declares or renames, any other dependent renames (scope ruled 2026-10-31, #28364; the declarer ruled A on #28390) | [D2](#d2) |
| Q2 | Where the override is declared | In the item body (`overrides: { package, basedOn }`) | [D2](#d2) |
| Q3 | Flows under a changing definition | Real version pinning first; the override after it | [D9](#d9) |
| Q4 | The pair's namespace | Explicit `<base namespace>_custom`, never derived; the base is the App, so `<app namespace>_custom`, and `sys_custom` for the platform pair (amended 2026-11-06, ruling record 6691022506) | [D3](#d3) |
| Q5 | Package-less overlay writes | Closed after the migration | [D11](#d11) |
| Q6 | Clone | Kept only as "new similar" into `.custom` | [D4](#d4) |
| Q7 | Changes to a base field | Limited to a display-property whitelist | [D10](#d10) |
| Q8 | Setup › Packaged automation | Retired after the ledger switch on the item and the landing counts | [D4](#d4) |

## Consequences

- **One mechanism for code and Studio.** A developer's `hotcrm.custom` in git and an administrator's Studio session
  produce the same package; customizations export, review, deploy and roll back as a package does. The 2026-10-30
  walkthrough's four findings (epic #28236 速读: Studio cannot edit a read-only package; Setup writes a row that does not
  travel; a clone double-runs; a dependent's same-name view silently replaces the base's) each close under one rule.
- **One editor per item** stands ([D1](#d1)); the HotCRM pass's "two designers, two save models" disappears, and every
  future type answers "where is it edited" and "where does a customization live" by rule.
- **The vendor's upgrade and the customer's changes never meet.** Upgrades rewrite the base; `.custom` is untouched;
  `basedOn` tells a human what the override was taken from. The cost is ADR-0005's and ADR-0131's already: an overridden
  item shadows the vendor's later change to that one item until the customer re-bases it. The base's upgrade plan names
  each override that now hides a change, as advice ([D2](#d2), amended 2026-11-06); re-basing stays the customer's act,
  and the platform computes no field-level diff and merges nothing ([D6](#d6)).
- **The clauses of eight records move** — six superseded in part (ADR-0126, 0131, 0005, 0048, 0141, 0070) and two
  amended (ADR-0009, 0029) — each with its gate and pin named ([Supersede table](#supersede-table)); every
  implementation card cites its row and changes exactly that pin. No pin is deleted.
- **Cost, stated.** An App's uninstall needs the pair removed first; a customer with many Apps has many `.custom`
  packages (one per App and never one per module, folded under each in Studio); the migration of [D11](#d11) is an
  administrator's ceremony; the Setup overlay path customers use today closes once migrated; `__c` is a visible suffix
  on every customer field;
  a dependent that wants its own item under a name its base already uses renames it — only the paired `.custom` declares an
  override (#28364, #28390), so a partner that wants a different base view ships it under its own name, and a real partner
  need to replace a base item reopens #28390 as its option B with that evidence. Flow customization waits for pinning
  (N-12), so the first thing a customer can override is a view, not a flow.
- **A base upgrade that adds a name a `.custom` item already holds displaces that item.** The base's name has an owner
  and only a declared override is served over it ([D8](#d8) items 1–2), so the pair's item — authored when no base item
  bore the name, hence undeclared — stops being served and becomes an orphan; no door judges a base upgrade today
  (ADR-0141 D3 deferred). N-09 makes the install and upgrade door name each such collision, and N-10 surfaces the orphan
  in the layered read.
- Setup's item pages for the pillar types stop editing; QA checklist items and e2e specs that drive the Setup designer
  as "a sibling door onto the same save" (`docs/qa/platform-checklist/areas/studio-authoring.json`,
  `docs/qa/platform-checklist/areas/ux-conventions.json`, the live `ui/e2e/live/studio-object-designer.spec.ts`) are
  rewritten to the Studio door or marked transitional (N-29). Translations and email templates lose the Setup form; their
  simplified form editor is offered inside Studio's All-metadata area (N-25) — an administrator changing one line of
  mail copy enters Studio, behind `manage_metadata`, and the change is an override in `.custom`.
- **(Amended 2026-11-24) Studio has one navigation and one address per item** ([D1](#d1)). The pillars stop being
  places. "The pillar types" of the bullet above are the types whose item opens a designer (the object, the flow, the
  permission set) or an app's edit state (the dashboard, the report), and "Studio's All-metadata area" is Studio.
  The cost: every producer of a Studio address moves to one function before any type switches; the three designers
  lose their list column and are rehosted as the item's page; the tests that pin the pillar navigation and the pillar
  addresses are rewritten, or kept as pins of the redirects; and the page that draws [D3](#d3)'s line per package is
  not yet named.

## Rollout

Tracked by epic [#28236](https://github.com/objectstack-ai/objectstack/issues/28236), which carries the plan of record
below; every child is lane work claimed under the normal protocol, nothing in the subtree carries `pm:epic`
(maintainer, verbatim: 「这些卡都可以放回车队开发吧」 · 「注意不能写epic车队才会认领」). Cards marked *cut after this
record merges* bind no seat before that merge. The item toolbar (N-05) runs **ahead of** every customization card
(「同意新增 2h「Studio 项工具栏」并放在 2a 之前」), and the Studio customization surface waits for the override core
(「我建议先等包级覆盖开发完，再考虑这个界面的修改」).

1. **P0 — in the fleet now**: N-01 this record · N-03 #28238 the undeclared same-name leak ([D8](#d8) item 1) · N-04
   #28148 the ledger switch on the item ([D4](#d4)) · N-05 #28239 the item toolbar ([D1](#d1)) · N-07 #28240 object
   pickers inside the closure · N-27 #28241 the two Setup pages ([D7](#d7)).
2. **P1 — the override core** (cut after this record merges): N-06 change note and actor name (after N-05) · N-08
   spec — the override declaration, the `.custom` constants, the namespace rule, the `__c` reservation, the
   display-property whitelist · N-09 the write gate — admit declared (from `.custom`), refuse undeclared / out-of-closure / excluded type
   / a dependent's declaration ([D2](#d2); precondition: the #28364 count of existing closure same-name rows) · N-10 one effective read across the five read kinds ([D8](#d8)) · N-12 real flow
   version pinning ([D9](#d9) item 4) · N-11 flow override — served over the code package, rebound in one reload,
   ledger identity inherited ([D9](#d9) items 1–3; after N-12) · N-13 the `.custom` ensure door — explicit namespace,
   walled 403 ([D3](#d3)) · N-14 uninstall protection for the pair ([D3](#d3)) · N-15 the per-package customization
   read ([D8](#d8) item 4) · N-16 migrate package-less overlay rows, then close that write ([D11](#d11)).
3. **P2 — Studio customization** (after P1): N-17 customize view / dashboard / report (replaces #28147) · N-18
   customize a flow (after N-12) · N-19 base + `.custom` as one surface ([D3](#d3)) · N-20 permission set "new similar"
   ([D6](#d6)) · N-21 #28149 the clone door → "new similar" (`Blocked-by:` N-13; [D4](#d4)) · N-22 Studio "new similar"
   on a flow · N-23a/b/c object extension — the field-patch whitelist, the `__c` reservation, Studio add-field
   ([D10](#d10)) · N-24 landing counts · N-25 email template and translation editors into Studio.
4. **P3**: N-26 the metadata directory into Studio ([D1](#d1)) · N-28 Setup → Metadata redirects and Packaged automation
   retired ([D4](#d4), [D11](#d11)) · N-29 QA checklist and live e2e to the Studio door · N-30 skills and docs — the
   §1.3 promise pages say what [D2](#d2) delivers.

Landed ahead of this record, reversing no wall: PR #28076 (the browse entry, [D5](#d5)); #27356 row 19 letter A1 (Studio
deletes a writable package's flow from the item menu).

**The 2026-11-24 amendment** is tracked by epic [#36890](https://github.com/objectstack-ai/objectstack/issues/36890),
not by #28236. Card #36891 is its text. Of that epic's children: the menu is #36899; the item's page #36892, #36901
and #36902; the list #36896, #36897 and #36898; the one address function #36895; the three designers #36903, #36904
and #36905; the dashboard and report round trip #36906 and #36907; the landing page #36908; and the pillar routes go
last, #36909.

**The 2026-12-09 amendment** is tracked by card [#40333](https://github.com/objectstack-ai/objectstack/issues/40333),
not by #28236, and it declares as this record does: nothing of it is built when it merges. The spec's constants and
verdicts, the ensure door, the type gate, the lifecycle refusals, Setup's two creates and the install branch for
this package are cut under that card after the merge. The install branch is merge question 22's: the local install
door takes this id to the branch that writes items and deletes none, where as built it would register the package
as code. The warning before a package that holds positions or permission sets is disabled is
[#40301](https://github.com/objectstack-ai/objectstack/issues/40301)'s.

**The 2026-12-24 amendment** is tracked by card [#42763](https://github.com/objectstack-ai/objectstack/issues/42763) of epic
[#38172](https://github.com/objectstack-ai/objectstack/issues/38172), and it declares as this record does: nothing of it is built
when it merges, and no code card starts before it is approved. Eight cards: this text (#42763); the type `view`, at
every door (#42766); the extension gate, and the sign-up judge at the save with its case for a validation rule
(#44447); the write guard (#44451); the console's shared view in a system app (#42776); Studio's Add field on the two
objects (#44452); the upgrade entry and the data skill (#44453); the docs, the QA items and the export dogfood
(#42780).

## Status-line pointers

The eight records this record supersedes in part or amends carry, on their Status line and nowhere else, a dated
pointer in the form ADR-0005's line set, added with this rewrite. Six read `· **Superseded in part by
[ADR-0146](./0146-….md)** (2026-10-31) — CLAUSE`: ADR-0005 (the five-type tier), ADR-0048 (§3.3; §3.4 for the closure case), ADR-0126 (D1, D4
wall 1, §7.1; §7.4 moved, §9 first bullet lifted in part), ADR-0131 (D6), ADR-0141 (D3's uninstall item, paired case)
and ADR-0070 (D3's prompt and D5's destination, paired case). Two read `· **Amended by [ADR-0146](./0146-….md)**
(2026-10-31) — CLAUSE`, because no sentence of theirs is reversed: ADR-0009 (the resume reading of `executionPinned`
for `flow`, delivered by [D9](#d9)) and ADR-0029 (D7's contributed items drawn greyed with their source named). The
2026-10-30 draft listed the last three under *At acceptance*; they land with this rewrite.

**Amended 2026-12-09** (card #40333). Two pointers are added with this amendment. Both take the first form, dated
2026-12-09, because a sentence of each record is reversed for one case. ADR-0070 gains a second, beside its pointer
of 2026-10-31: D3's prompt, for a position or a permission set created in Setup, and D4's delete and duplicate, for
the organization customization package. It says where each of that package's lifecycle refusals comes from, the
card's text or merge question 21, and it reads the "there is no catch-all package" of D5's note of 2026-11-29 as
narrowed for that package; D5 itself stands. ADR-0084 gains its first and is the ninth record: the ask of its
*Organization-level content* and Q-a of its first note of 2026-12-03, for the same create; the
「一、不开工作区定制包」 of the answer that note quotes, for this one package; and "There is no catch-all package",
narrowed. Their rows are the last two of the [Supersede table](#supersede-table). The count of eight, here and in
the [Consequences](#consequences), is the count of 2026-10-31.

**Amended 2026-12-21** (card #40333). One pointer is added with the note of this date under merge question 19.
ADR-0070 gains a third, in the second form, because no ruling of that record is reversed: its D1 note of 2026-12-03
says "Setup's clone dialog asks for the landing package", and the pointer says that Studio's pages alone draw that
dialog now, and that the one copy Setup makes names the organization customization package and raises no ask.

**Amended 2026-12-24** (card #42763). Two pointers are added with this amendment. ADR-0084 gains one in the first
form: Q-b of its first note of 2026-12-03, for a new shared view made in a system app; its row is the last of the
[Supersede table](#supersede-table). ADR-0070 gains one in the second form: the exemption that its D1 note of
2026-12-03 keeps for an overlay of a kernel item "until the platform pair's whitelist exists" waits for no pair
(merge question 27). ADR-0092 and ADR-0105 carry a note of this date in their amendments.

## Decided here where the rulings were silent (for the maintainer's merge)

Merging accepts them; an objection names the number. The two edges the contract review named beside them — the scope
of Q1's refusal and `action` — were ruled by the maintainer on 2026-10-31 (decision card #28364) and are fixed in
[D2](#d2) and [D9](#d9), not listed here.

1. **The pair's dependency range** is the installed base's major at creation ([D3](#d3)). The range is read at the
   pair's own install or re-install (ADR-0141 D2), not on a base upgrade, which nothing intercepts today (ADR-0141 D3).
   `*` would declare nothing a re-install or a future interception could judge; an exact pin would refuse re-installing
   the pair after any patch of the base. The major is the reversible middle, and its payoff comes with ADR-0141 D3: when
   a base upgrade is intercepted, the pair's `^<major>` is what stops a major upgrade of the base until the
   customization is revisited.
2. **`basedOn` is recorded and never gates** — not silent, and nothing to accept here: the epic's *Not in this epic*
   line rules it, verbatim "upgrade diff / `basedOn` checking (recorded only)". It is listed only so the declaration's
   contract carries the ruling and no card reads `basedOn` as a gate ([D2](#d2)). One reader is admitted, as advice
   (amended 2026-11-06, decision D2 on objectstack-ai/cloud#3652): the upgrade plan's finding of [D2](#d2), which lists
   an override whose base item the upgrade changes or whose `basedOn` is not the installed base version, and refuses
   nothing.
3. **The uninstall refusal's shape** is the ADR-0029 extender refusal's family, `409`, from the same door ([D3](#d3)):
   one resource-state conflict for "another package still stands on this one", two causes, one envelope.
4. **The display-property class is defined by a test, not a list** ([D10](#d10)): a property is admitted when changing
   it changes no DDL, no stored value, no validation verdict and no permission; the spec card measures the members
   against `FieldSchema` and publishes them as one closed constant — the whitelist the write gate reads, in the shape of
   [D2](#d2)'s type list; the maintainer's 2026-10-31 reading: the criterion stays, the whitelist is that constant. A
   list written here would be either stale or invented.
5. **A declared override is served within the base's address for the four reads under it — package-less, named,
   layered and list — and travels in the pair's export, never the base's ([D8](#d8) items 2 and 3); the base's own
   document stays reachable as the layered read's `code` layer** ([D8](#d8)) — so "Restore package original" needs no
   second read path and the chip needs no computation.
6. **The migration is an administrator's CLI ceremony, idempotent, per base** ([D11](#d11)), in ADR-0131 D10's shape
   — not a boot step: a boot that rewrites rows into a package it creates is the recorded-verdict defect AGENTS.md's
   *Startup registry reads* section names.
7. **`__c` is refused outside `.custom` at publish, at `os validate` and at the install door** ([D10](#d10)) — three
   points, so a Studio author cannot write it into a non-paired package, an `os`-built artifact cannot carry it, and a
   vendor artifact that carries it is refused on entry. The ruling fixes who may use the suffix; the enforcement points
   are this record's.
8. **The platform pair's id is `com.objectstack.kernel.custom`** ([D3](#d3), amended 2026-11-06); ruling record
   6691022506 leaves the id to this record. Its base id `com.objectstack.kernel` names the suite, not one package, in
   the `com.objectstack.` family every kernel manifest's id uses. No package, fixture or example holds it (zero
   occurrences in `objectstack-ai/objectstack` `33bc8ae5` and `objectstack-ai/hotcrm` `6961ab1`). It satisfies
   `packages/spec/src/kernel/manifest.zod.ts#MANIFEST_ID_PATTERN`, and
   `packages/spec/src/kernel/customization-package.ts#customizationBasePackageId` inverts the pair to it. Weighed and
   not taken: `com.objectstack.platform`, the ruling's own word for the suite, because 22 test files at that head use
   it as a stand-in for one kernel package, where a pair derived per package and the platform pair would be the same
   id and no test could tell the two lookups apart; `com.objectstack.sys`, because it names a namespace and a package
   is identified by its id (ADR-0048); `com.objectstack`, because it names the vendor, whose own Apps are not the
   kernel.
9. **The platform pair's range is declared in `engines.platform`, as `^<major>` of the platform version** ([D3](#d3),
   amended 2026-11-06). `manifest.dependencies` cannot carry it: no package holds `com.objectstack.kernel`, so ADR-0141
   D2's check (`packages/metadata-core/src/protocol-handshake.ts#checkDeclaredDependencies`) would answer it absent at
   every install. `engines.platform` is the manifest's declared platform range, and the install handshake already
   reads it (`packages/metadata-core/src/protocol-handshake.ts#resolveDeclaredRange`) against the protocol major, which
   `packages/spec/src/kernel/protocol-version.ts#PROTOCOL_VERSION` keeps in lockstep with the platform's. `^<major>` is
   merge question 1's reversible middle, applied to the platform. The platform version is the release version the
   `fixed` group ships, `@objectstack/runtime`'s own `package.json` version, and ⛔ not whatever
   `packages/runtime/src/runtime-version.ts#resolveRuntimeVersion` answers: that is the injected `OS_RUNTIME_VERSION`
   stamp (an image tag or a git sha) whenever one is set.
10. **A package-less row over a kernel item waits for the kernel whitelist** ([D11](#d11), amended 2026-11-06). While
    the ensure door refuses a kernel package (ruling record 6691217245), the migration cannot create the platform pair,
    so the row is not migrated: it stays as it is, served as [D8](#d8) item 1 says, and its package-less write stays
    open, as for any base whose pair that door refuses today. Closing that write with no pair to name would leave an
    administrator no way to change an existing kernel customization until the next version.
    *(Amended 2026-12-24: no platform pair is created, so the row waits for none. Read merge question 27.)*
11. **The App of a package is read from the declarations the registry holds, and a package that declares no App is
    its own unit** ([D3](#d3), amended 2026-11-06). Nothing in the tree persists which artifact delivered a package:
    `packages/spec/src/kernel/package-registry.zod.ts#InstalledPackageSourceSchema` records `code`, `marketplace` or
    `authored`, and the artifact's package list (`packages/objectql/src/registry.ts#ArtifactInstallScope`) exists
    only while the artifact installs. So the ensure door reads the App of a package the way the registry already
    reads a module's co-ownership of its App's namespace (ADR-0141 D1/D5; the `dependency` arm of
    `packages/objectql/src/registry.ts#coOwnersOf`): a `type: 'app'` package is its own App; any other package's App
    is the `type: 'app'` package it directly declares in `manifest.dependencies` — where it declares more than one,
    the one that holds its namespace, and where that leaves none or several, the door serves the readable verdict
    (not customizable: no single App), never a guess and never an id prefix. HotCRM's four modules each declare
    `app.objectstack.hotcrm` `^6.1.0`. The reading decides ADR-0141 D3's standalone module too: it declares its App
    and holds its namespace, so for customization it is a member and its overrides land in the App's pair — a
    second pair in `crm_custom` is (c), not taken, and the namespace gate would refuse it — while it stays an App in
    its own right for install, open and uninstall (ADR-0141 D3 unchanged); uninstalling it alone keeps and marks its
    overrides, as for a module a later App version drops, and the uninstall refusal that names the pair is the
    App's. The reading walks declared parents: for a package that declares no `type: 'app'` package directly, the
    door takes the closure of its declared dependencies, each package visited once (so a cycle terminates) and
    the walk stopping at a `type: 'app'` package (an App's own dependencies are another App's business, ADR-0141
    D1); only the `type: 'app'` packages reached count, and a kernel package or an own-unit package on the way is
    skipped (a member that declares a module and `com.objectstack.audit` is still that App's member). One App in
    that set makes the package its member; several take the direct rule's tiebreak — the one that holds the
    package's namespace, and the readable verdict where that leaves none or several — and never `422` for a
    package of the same App (HotCRM has no such nested module today). A package that declares no `type: 'app'`
    package, directly or through its declared parents — an
    operator-provisioned internal contribution (ADR-0019 D2), a `type: 'plugin'` installed on its own, a
    code-registered package outside any App — is its own
    unit: its pair is `<its id>.custom` with namespace `<its namespace>_custom`, the rule this amendment retires for
    the members of an App; a kernel package is never such a unit, its pair is the platform pair. The lookup the
    server lane landed first (`pairOf(base)` = `customizationPackageId(appOf(base))`, PR #31026) carries this
    reading in `appOf`, which is the identity until the ensure door's change.
12. **A pair created under the per-package unit is re-identified as its App's pair by the migration ceremony, and
    served until then** ([D11](#d11), amended 2026-11-06). D3 has been in force since 2026-10-31 and the ensure
    door is landed, so an environment may already hold `app.objectstack.hotcrm.service.custom`, or the one kernel
    pair today's door creates before its `422`s. After this amendment such a package is the pair of nothing (the
    pair predicate answers false for the module, and its declared overrides would fall under [D2](#d2) Q1 with no
    place under this record), so [D11](#d11)'s ceremony re-identifies it as the App's pair when it holds the App's
    own namespace: the installed record's id and dependency are rewritten to the App's, its rows are re-bound to
    the new id (they bind by `package_id`), and its items and declared overrides are kept against the same base
    with the same `basedOn`. Creating the App's pair beside it cannot run against today's gates — the old pair
    owns `<app namespace>_custom`, so the ensure door answers `422` to the App's pair
    (`packages/metadata-protocol/src/protocol-customization-package.ts#customizationPairEnsureRefusal`) and the
    install door `NamespaceConflictError` — and uninstalling it first would drop its `__c` fields with their data.
    A member may hold a namespace of its own (ADR-0019 D4: an App owns a set of namespaces), so an App may also
    hold a pair in a member's namespace (`crm_svc_custom` for a `crm_svc` module): that pair is not re-identified
    but moved — its rows re-bound into the App's pair, created or re-identified first, and the package uninstalled
    once it owns nothing — never dropped. At most one pair per namespace existed, since a second owner was
    refused. Until
    the ceremony runs the pair is served as it is, its declared overrides honoured as today, and the ensure door
    serves the readable verdict naming the ceremony, not `422`, so nothing a customer built goes dark on upgrade.
    A kernel one waits with [D11](#d11)'s kernel rows: served as it is until the whitelist version re-identifies it
    as the platform pair and lists the rows it cannot admit. Refusing or deleting such a pair would discard
    customer work this record's earlier text invited.
    *(Amended 2026-12-24: a kernel pair is not re-identified, because no platform pair is created. Read merge
    question 27.)*
13. **A pillar address keeps redirecting to the item's metadata address after the pillar routes are deleted**
    ([D1](#d1), amended 2026-11-24). No ruling of epic #36890 speaks of bookmarks; the epic's plan cuts the
    redirects type by type and keeps them when the routes go. This record already retires routes that way — the
    Setup → Metadata routes "retire behind redirects into Studio" ([D1](#d1)) — and decision 8 keeps `?review=1`
    for the same reason: an address that a person, the CLI or an AI's review link holds must keep opening the item.
    (Pointer added 2026-12-25, card [#45242](https://github.com/objectstack-ai/objectstack/issues/45242): read "the
    item's metadata address" with the exception of that date at the end of *One address per item* in [D1](#d1). For a
    package's permission set or position, the pillar address of a set and the metadata address of either redirect to
    the item's address in the menu's Access group, and keep redirecting. The maintainer's ruling on that card names
    one page and no address. So the address is decided here, as this question's redirect was, and it stands on the
    maintainer's approval of the pull request that carries the exception.)
14. **The readings of the earlier wording** ([D2](#d2), [D3](#d3), [D4](#d4), [D8](#d8), [D11](#d11) and the
    [Consequences](#consequences), amended 2026-11-24): "the pillar rails" as the type lists of the left menu; "on
    the item" and "the item's page in the "All metadata" area" as the item's page on its metadata address; "the
    seven pillar types" as the 2026-10-31 name for seven types. The epic's rulings name [D1](#d1)'s shape and not
    these sentences. Each reading changes where a thing is drawn and no rule: the pair, the two switches, the
    per-package read and the redirects are as they were.
15. **The page for [D3](#d3)'s line per package is left unnamed** (amended 2026-11-24). Decision 9 removes the
    landing page and names no successor; the card that removes it proposes one. It is listed here so that merging
    this text is not read as choosing. Of the two candidates, the package's own Studio overview fits [D3](#d3) as
    written; Setup's package detail would reverse its last clause ("Setup carries nothing per package") and needs
    the maintainer's ruling on that card.
16. **What the card asks beyond the three choices, taken as written** ([D3](#d3), amended 2026-12-09). The choices
    are the maintainer's words, and so are the id (merge question 17) and the rule for an install over the package
    (merge question 22). The card's *Asked* list, items 1 to 4, is the fleet's text, filed on the order of
    2026-12-08 and confirmed at triage: the package is created on first use, never disabled, never uninstalled, and
    exported and deployed like any package; Setup's create of a position or a permission set saves into it without
    asking, and every other create keeps its ask; an item that lives in another package stays there, and a door
    that moves one is a later card. It is listed so that the merge accepts it by number. "Exported and deployed
    like any package" does not say what an install over the package does to an item its body leaves out. The
    maintainer ruled that on 2026-12-09, and merge question 22 carries his words. The card's proposal to reuse the
    platform pair, and its open mention of sharing rules and queues, were answered by choice A and are not taken.
17. **The package's id, namespace and labels** ([D3](#d3), amended 2026-12-09). The id is
    `com.objectstack.organization-customization`, by ruling: the maintainer, in the project chat of the card
    thread's project, 2026-12-09 at 10:38:24Z, as ruling record
    [`7549422592`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7549422592) carries it,
    verbatim 「com.objectstack.organization-customization」. No ruling
    spells the namespace: choice A fixes that it is dedicated, and `org_customization` is this record's choice,
    listed here for the merge. The manifest declares it and does not leave it to the id. The id's last segment as a
    namespace, `organization_customization`, is twenty-six characters where the grammar admits twenty, and the
    derivation that serves a manifest without a namespace would cut it to `organization_customi`
    (`packages/spec/src/kernel/namespace-prefix.ts#deriveNamespaceFromPackageId`). Both pass the manifest grammar
    (`packages/spec/src/kernel/address-grammar.ts#MANIFEST_ID_PATTERN`,
    `packages/spec/src/kernel/address-grammar.ts#NAMESPACE_PATTERN`), and neither occurs in
    `objectstack-ai/objectstack` `d3008c76` outside this record. A hyphen inside a segment of an id has precedent
    in the family: `com.objectstack.service-automation` (`packages/services/service-automation/src/plugin.ts`) and
    `com.objectstack.metadata-objects` (`packages/metadata/src/plugin.ts`). The id does not end in `.custom`, so
    `packages/spec/src/kernel/customization-package.ts#isCustomizationPackage` never reads it as a pair. The
    namespace does not end in `_custom`, the ending of a pair's namespace
    (`packages/spec/src/kernel/customization-package.ts#CUSTOMIZATION_NAMESPACE_SUFFIX`), and it begins with none
    of `sys_`, `cloud_` and `ai_`, the prefixes
    `packages/spec/src/system/constants/platform-object-names.ts#hasPlatformObjectPrefix` reads. In that tree two
    readers test the `com.objectstack.` family of ids, outside the tests.
    `ui/packages/app-shell/src/utils/platformApp.ts#isPlatformBuiltinApp`
    takes an app whose package id begins with it for a code-loaded built-in, and
    `ui/apps/console/src/pages/docs-index.ts#isPlatformPackage` reads the package of an app and of a book of
    documentation the same way. This package holds no app and no documentation, so neither reader meets it. The id
    says organization, as the label does, and it still names one package per deployment, not one per organization
    (merge question 23). The manifest declares no dependency: a position authored into a writable package
    binds permission sets of any package, resolved across the environment
    (`packages/qa/dogfood/test/position-in-package-binds-outside-sets-38149.dogfood.test.ts`). Where another
    package owns the namespace, the ensure door refuses and names it, as the pairs' door does
    (`422 NAMESPACE_CONFLICT`). Choice B fixes the Chinese label, 「组织定制」. In English it reads "Organization
    customization", this record's term, and other languages take their label from the platform's translations.
18. **Where the type gate stands** ([D3](#d3), amended 2026-12-09). Choice A fixes what the package holds; the
    enforcement points are this record's. The gate is judged where a save is judged, so it binds a draft and a
    publish, and the CLI and an AI tool as it binds Setup. The move-in door runs each item through the judges of a
    save (ADR-0084, *Organization-level content*, third bullet), so it moves a loose position or permission set
    into this package and refuses any other type. An install of this package whose body carries another type is
    refused whole. The package row serves the types it takes, so a create of another type does not offer this
    package. How Studio's menu draws a package that takes two types is its card's to say.
    *(Amended 2026-12-24, card #42763: the gate still asks the type alone, with no body. It admits `view` and
    `object_extension` too; what an extension extends is judged by the extension gate, not here. The package is
    still offered first for a position or a permission set only: merge question 25.)*
    (Pointer added 2026-12-29, card [#46772](https://github.com/objectstack-ai/objectstack/issues/46772): "the gate
    still asks the type alone, with no body" will have one exception. By the note of that date under "What stays
    refused" in [D3](#d3)'s "The interface stage", the package will take `translation` too, and the gate will judge that
    type by the keys of its body as well, at every door that holds the body. A door that holds none will still judge the
    type alone: the list of packages that a create may name is one. Until the code of card #46672 merges, the sentence
    holds as written.)
19. **Setup's create, and the creates beside it** ([D3](#d3), amended 2026-12-09). A position or a permission set
    created in Setup is saved and published as its type is today; only where it lands changes. Setup's copy of a
    permission set keeps the landing-package choice ruled on 2026-12-03 (ADR-0070 D1's note of that date), with
    this package among the writable packages it offers once the package exists. A create in Studio, by the CLI or
    by an AI tool still names its package, and may name this one for these two types.

    > **Note (2026-12-21, card [#40333](https://github.com/objectstack-ai/objectstack/issues/40333), ruling records
    > [`7794435020`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7794435020) and
    > [`7882924148`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7882924148)) — a permission set
    > copied in Setup always lands in this package.** The second sentence above, "Setup's copy of a permission set
    > keeps the landing-package choice ruled on 2026-12-03 (ADR-0070 D1's note of that date), with this package among
    > the writable packages it offers once the package exists", is overridden for the copy that Setup's permission-set
    > page makes. The maintainer ruled where that copy lands, by a tap on 2026-12-17 at 03:50Z, as the first record
    > carries it, verbatim 「A 一律存进「组织定制」」 on
    > 「在设置里复制权限集，副本存进哪个包？」. The copy lands in the organization customization package, whichever
    > package holds its source. The form says so before the save and raises no ask, and where the deployment does not
    > have the package yet the save asks the ensure door first, as Setup's create does. The record gives the reason:
    > the package cannot be disabled or deleted, so the holders of a copied set cannot lose it the way
    > [#40301](https://github.com/objectstack-ai/objectstack/issues/40301)'s did. Not taken, the record's B: the copy
    > follows its source's package, as the sentence above had it.
    >
    > **Upheld 2026-12-20.** A measurement on the card (analysis
    > [7882683704](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7882683704)) found the copy door refusing
    > that landing for a copy of an App's set, while the same set made by hand saved into the package. The maintainer
    > was asked whether the server or the ruling should move, and tapped at 07:52:21Z, as the second record carries
    > it, verbatim 「改服务端，副本都进组织定制」 on 「决定在设置里复制权限集时，副本存进哪里」. So the ruling of
    > 2026-12-17 stands as given, and the door changes: [D4](#d4)'s note of this date. Not taken: the copy follows its
    > source, which would put the copy of an App's set in that App's pair, a package that can be disabled.
    >
    > **What stays.** The first and the third sentence above stand. A copy made in Studio by "Save as new" is
    > unchanged: without asking, a copy of a set a read-only package ships lands in that package's pair
    > ([D3](#d3), [D6](#d6)). Where the door answers that the copy has no package to land in, as it does for a set a
    > kernel package ships, the dialog
    > (`ui/packages/app-shell/src/views/metadata-admin/PermissionSetCloneDialog.tsx`) keeps the choice of 2026-12-03 and
    > offers this package among the writable packages that take a permission set. What ADR-0070 D1's note of that
    > date rules is not reversed: the door still refuses a copy with no package to land in, and that dialog still
    > asks. The note calls it "Setup's clone dialog". Studio's pages alone draw it now, and the one copy Setup makes,
    > on its permission-set page, raises no ask; ADR-0070's Status line carries a pointer of this date that says so
    > ([Status-line pointers](#status-line-pointers)). Nothing is moved: a copy made before this date stays in the package it was saved in
    > ([D3](#d3), *Nothing is moved*).
    >
    > **Not decided.** An export of this package that holds a set granting on an App's object installs only where
    > that App's objects exist. Where they do not, the install answers `422 INVALID_METADATA` at the first such set,
    > as it already did for a set made by hand, and what it wrote before that set stays written
    > (`packages/qa/dogfood/test/organization-customization-export-reinstall.dogfood.test.ts`, pinned as observed).
    > Whether such an export should skip, carry or refuse those sets is not ruled; the finding is recorded in
    > [comment 7883926415](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7883926415) on the card.
    > What a holder of a copied set sees after the App whose objects it grants on is uninstalled was not run either
    > (the second record names both gaps).

    > **Note (2026-12-23, card [#42515](https://github.com/objectstack-ai/objectstack/issues/42515), ruling record
    > [`7968260606`](https://github.com/objectstack-ai/objectstack/issues/42515#issuecomment-7968260606)) — an install of
    > this package is checked whole before it writes; this answers "Not decided" above, except its last sentence.**
    > That paragraph is left as written and is read with this note. The maintainer ruled by a tap on 2026-12-22 at
    > 21:21Z, as the record carries it, verbatim 「先整体检查,系统自带授权照收」 on
    > 「「组织定制」装进另一个环境时,遇到对方没有的对象,怎么处理?(#42515)」. The option's own line, verbatim:
    > 「有装不了的就一次列全、什么都不写;系统自带权限集里本来就有的授权照常收下。约 2 个 PR。」
    > Some sentences below go past the ruling: the access stored as the file has it, what a refused install leaves
    > (audit rows, an empty package), and the write that fails after the check. They come from the card's analysis
    > and claim (record
    > [`7969423433`](https://github.com/objectstack-ai/objectstack/issues/42515#issuecomment-7969423433)) and from the code.
    >
    > **Every item is judged before one is written.** The install asks the save door about each position and
    > permission set of the file, and writes none unless all are accepted
    > (`packages/cloud-connection/src/marketplace-install-local-organization-check.ts#checkOrganizationCustomizationItems`).
    > If one is refused, the answer is one `422 INVALID_METADATA` and no item is written. Its `details.refused` lists
    > every refused item with the save door's own code and sentence and, for a permission set, `missingObjects`: each
    > object whose grant is refused because the target does not have it. The message names the ways out: install the
    > App those objects belong to and install again, or take the named sets, or those grants, out of the file. So "at
    > the first such set" and "what it wrote before that set stays written" no longer describe the install. A refused
    > install can still leave traces. Each refused item leaves in the audit log (`sys_metadata_audit`) the one
    > `denied` row a refused save of it leaves; a refusal whose code that log does not record, a held name's
    > `RESOURCE_CONFLICT` for one, leaves none. And where the target had no organization customization package, the
    > ensure door created it before the check (merge question 20), it is never uninstalled (merge question 21), and
    > the answer says that it was created and is empty.
    >
    > **A grant the platform's own sets carry is accepted.** By the ruling, a grant on an object the target does not
    > have is accepted when a permission set that a package of the platform's own namespace ships in the target
    > grants on that object too
    > (`packages/cloud-connection/src/marketplace-install-local-organization-check.ts#platformGrantObjects`). Each such
    > set is read as its package ships it, so nothing made in the environment adds a name to those the ruling
    > accepts: not a set authored there, and not an adjustment or a stored edit of a platform set. What is accepted
    > is the object's name; the access the file's set gives on it is stored as the file has it. The case behind it
    > was measured (analysis
    > [7957655825](https://github.com/objectstack-ai/objectstack/issues/42515#issuecomment-7957655825), row 8): a Setup copy of
    > `member_default` carries the platform's grants on objects of optional services that are not switched on, and a
    > fresh environment with the same apps as its source refused its export.
    >
    > **One more grant is accepted, by the save door's own rule and not by the ruling.** Before it refuses, that rule
    > leaves out every object that the published set of the same name, in the package the save names, already
    > grants on
    > (`packages/metadata-protocol/src/protocol-save-door-refusals.ts#unknownGrantObjectSaveRefusal`). The rule is
    > older than the ruling, and the install names the target's package. So where the target's set kept its grant on
    > an object that has gone since, its App uninstalled for one, the grant on that object in the file's set of that
    > name is accepted, with no platform set behind it and with the access the file gives. This is read in the rule
    > and in its pin at the save door
    > (`packages/metadata-protocol/src/protocol.unknown-grant-object-refusal.test.ts`), not run through the install.
    > Any other grant on a missing object is still refused by the save door's rule, and listed.
    >
    > **Not chosen.** Skipping or refusing such sets at the export, and holding a grant dormant until an App arrives.
    > The decision card's other two options were 「只做整体检查」 and 「先不改」.
    >
    > **What stays.** A passed check is no promise about the write. A write that fails after it, because the store
    > failed or something changed in between, answers failure with the save's own code and lists what was written,
    > which stays (`details.written`), and what was not (`details.notWritten`). An install still deletes nothing (merge
    > question 22).
    >
    > **Still not decided.** The last sentence of the paragraph above stands: what a holder of a copied set sees
    > after the App whose objects it grants on is uninstalled is still not run, and this ruling does not decide it.
    > Nor does it decide whether an install over a set that kept a grant on an object gone since should be accepted:
    > the analysis named the save door's allowance for a copy and not the one for a grant a set already holds, so
    > the case was not in view at the ruling. That question has a card of its own,
    > [#43814](https://github.com/objectstack-ai/objectstack/issues/43814).
    >
    > Built by PR [#43530](https://github.com/objectstack-ai/objectstack/pull/43530); this note lands after it. Pin:
    > `packages/qa/dogfood/test/organization-customization-export-reinstall.dogfood.test.ts`, which now holds the ruled
    > answer where the paragraph above reads "pinned as observed". It is an add-only note: no sentence of this record
    > is rewritten.

    > **Note (2026-12-23, card [#43814](https://github.com/objectstack-ai/objectstack/issues/43814),
    > [comment 7989867356](https://github.com/objectstack-ai/objectstack/issues/43814#issuecomment-7989867356)) — an
    > install over a set that kept a grant on an object gone since stays accepted, by the seat's answer and not by a
    > ruling; this takes up the second question of "Still not decided" above.** The note above is left as written
    > and is read with this one, and a pointer elsewhere in this record to "the note of 2026-12-23 under merge
    > question 19" means that note. The behaviour is kept by the answer of the objectstack seat on the card, in the
    > comment named here, which is not a ruling of the maintainer. Its reasons: the install answers as a save of the
    > same set does, and an administrator of the target put the grant there. Where the note above says "not run
    > through the install", the case is now run through it, on a booted server. The target's package held a
    > published set that granted read on an App's object, and the App was uninstalled through the local install
    > door: the object was gone, and the set kept its grant. The file's set of that name, granting read and edit on
    > that object, installed with `200`, and the set has the grant the file gives. Two controls were refused with
    > `422 INVALID_METADATA` and wrote nothing: a set the target did not hold, granting on the same object, was
    > listed with that object, and the held set with a grant on a second missing object was listed with the second
    > object only. The save door, asked the same questions directly, answered the same. While the object is absent
    > the grant opens nothing: a read or an edit of the object by a holder of the set answers
    > `404 OBJECT_NOT_FOUND`. When the App is installed again, the access the file gave is in force with no other
    > step: the holder reads and edits the object's records, and what the file did not give stays refused. Pin:
    > `packages/qa/dogfood/test/organization-customization-held-grant-43814.dogfood.test.ts`. The first question of
    > "Still not decided" stands. It is an add-only note: no sentence of this record is rewritten.
20. **The ensure door is the package's own** ([D3](#d3), amended 2026-12-09). The card asks for creation
    "by the ensure door on first use". The pairs' door, `POST /api/v1/packages/:id/ensure-customization`, is asked
    with a base, and this package has none. So it has a door of its own with the same contract: it creates the
    package on the first ask (`201`), answers it after (`200`), and writes nothing else; the spec card names its
    route. As an exported pair installs only with what its door writes, an install of this id is admitted only
    with the fixed namespace, and is otherwise refused in a sentence that names the door.
21. **What "never disabled, never uninstalled" covers, and the verdicts** ([D3](#d3), amended 2026-12-09). One
    predicate, which reads the spec's constant, refuses this package at five doors: disable; uninstall, which is
    also delete; duplicate, with it as the source; the manifest edit, so that no deployment renames it; and an
    install over it that asks to leave it disabled. So nothing an install does disables it; what an install does to
    the items it holds is merge question 22. A stored state that says it is disabled is not honoured: the boot
    serves it enabled and logs that it did. On the package row `writable` stays `true`, since the package is
    authored into; `disableable` is `false`
    (`packages/spec/src/api/package-api-assembled.zod.ts#SERVED_ROW_VERDICTS`); and one more served verdict, which
    the spec card names, says that it cannot be uninstalled. Setup and Studio read them and offer neither action;
    no client infers one from the id.
22. **An install over the package adds and updates items and deletes none** ([D3](#d3), amended 2026-12-09).
    Ruled: the maintainer, in the project chat of the card thread's project, 2026-12-09 at 10:44:04Z, as ruling record
    [`7549422592`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7549422592) carries it, verbatim
    「同意 只增改、不删」, on the proposal that an install over this package write the items its body carries and
    delete none. The card asks that the package be exported and deployed like any package, and it goes through the
    export and install doors every package uses. "Like any package" did not say what an install does to an item
    the package holds and the installed body leaves out, because two behaviours exist today. The branch of the
    local install door that installs a pair writes the body's items and deletes none
    (`packages/cloud-connection/src/marketplace-install-local-plugin.ts#installCustomizationPair`). The managed
    path, which registers a package as code, withdraws what the last body shipped and the new one does not
    (`packages/objectql/src/registry-items.ts#withdrawPackageBodyItemsNotShipped`). The ruling takes the first for
    this package: an install over it writes each item of its body, as a create or an update, and an item the body
    leaves out stays as it is. No position and no permission set is taken from its holders because a body left it
    out. An item leaves the package by its own delete, and by nothing an install does. What the ruling asks of the
    door is this record's reading, listed here for the merge. The local install door picks the pair's branch by
    `packages/spec/src/kernel/customization-package.ts#customizationBasePackageId`, which answers `null` for this
    id, so as built an install of this id would take the managed path: the package would be registered as code, a
    second install would withdraw what the first shipped and its own body left out, and the package would be
    read-only (`packages/metadata-protocol/src/package-writability.ts#isWritablePackage`) where Setup's creates
    save into it. So the door routes this id, which it knows by the spec's constant, to the branch that writes
    items, as it routes a pair, and the code-registration path is not taken for it. Three more things about an
    install over the package follow from the rest of this record: nothing an install does disables it, since an
    install that names no lifecycle flag keeps the row's state and one that asks for it disabled is refused (merge
    question 21); a body that carries another type is refused (merge question 18); and a position or a permission
    set whose name another holder holds is refused as ADR-0048's 2026-10-08 addendum refuses it for any package,
    the error naming both holders.
    (Read "writes each item of its body" with the note of 2026-12-23 under merge question 19: every item is judged
    before one is written, and a refused install writes none.)
23. **Multi-organization deployments** ([D3](#d3), [D6](#d6), amended 2026-12-09). The package is the deployment's,
    as `.custom` is ([D6](#d6)'s first bullet): one for every organization, and neither its name nor its id adds a
    copy per organization. Under a wall, creating it and writing into it are the operator's, by the rule that
    already governs an environment-level write there (ADR-0131 D12, items 7 and 8); a tenant administrator is
    refused at its ensure door and its write doors as at `.custom`'s. This amendment adds no exemption.
24. **The platform objects that take a customer's field are one declaration in the spec, with two names**
    ([D3](#d3), added 2026-12-24, card [#42763](https://github.com/objectstack-ai/objectstack/issues/42763)). Users and
    Organizations. It is the list the identity write guard reads today, moved into the spec. The extension gate, the
    guard and Studio read it; a view needs no list. A third object is a new name, by the maintainer's ruling.
    *Question for the merge: one list in the spec, and not a key that an object or a package declares? Recommended:
    yes. A declared key is new authorable surface, and a package could open its own table to every administrator.*
25. **The package is offered first for a position or a permission set only** ([D3](#d3), added 2026-12-24). Where a
    create names no package, the refusal's list, MCP's message and the console's ask name this package ahead of the
    rest for a type it takes (merge question 18). For a view that would be wrong: this package is a view's home when
    the view's object is the platform's, and an App's view belongs in the App's pair. So for the two new types it is
    listed in its ordinary place. A view of an object that belongs to no package is also taken when a person names
    this package for it, because the closure rule keeps such an object for every package. A refusal of it would be a
    rule of this package's own. *Question for the merge: first for those two types only, and no refusal of its own
    for a view of an object that belongs to no package? Recommended: yes.*
26. **A value on Users is one per person across organizations** ([D3](#d3), added 2026-12-24). The field is defined
    once for the deployment, because the package is the deployment's, and a person has one `sys_user` row (point 6 of
    the D2 Amendment of ADR-0092). Ruling record 7932468829 lists this under "Not put". *Question for the merge:
    accepted for the first release? Recommended: yes, and the docs say so. A value per organization needs
    `sys_member`, which no ruling opens.*
27. **A kernel pair made by 18.3.0, and a package-less row over a kernel item, stay served as they are, and no
    conversion is built** ([D11](#d11), added 2026-12-24). This departs from merge questions 10 and 12, which had
    both wait for the platform pair. The census of 2026-12-20 found neither in 64 of 64 production environments
    ([comment 7882491322](https://github.com/objectstack-ai/objectstack/issues/42338#issuecomment-7882491322) on #42338);
    self-hosted deployments are not measured. The exemption that keeps a package-less write over a kernel item open
    (merge question 10) is not closed here. *Question for the merge: no conversion? Recommended: yes. If such a pair
    or row is found, a conversion is a card cut on that deployment's facts.* Card #44447 rewords the two sentences in
    code that promise the re-identification, and card [#42778](https://github.com/objectstack-ai/objectstack/issues/42778)
    closes on this answer.
28. **The stage ships in a 19.x minor** (added 2026-12-24). Ruling record
    [`7879699303`](https://github.com/objectstack-ai/objectstack/issues/38172#issuecomment-7879699303) on #38172 (2026-12-20,
    maintainer, verbatim: 「都按你的推荐」) put the whitelist into v20, and ruling record `8013899317` starts the stage
    without naming a release. What the stage adds is additive: two types admitted into one package, and one
    declaration in the spec. No stored row changes shape. *Question for the merge: a 19.x minor, and not v20?
    Recommended: yes.*
29. **An install of the package writes its object extensions first, then permission sets, positions and views, and
    drops nothing** ([D3](#d3), added 2026-12-24). A permission set or a view may name a field that the same body
    adds, so the check that judges the whole body before the first write (the note of 2026-12-23 under merge question
    19) reads the body's fields too. A field that the target holds and the body leaves out stays, with its data
    (merge question 22). *Question for the merge: this order, and no column dropped by an install? Recommended: yes.*
    (Pointer added 2026-12-29, card [#46772](https://github.com/objectstack-ai/objectstack/issues/46772): by the note of
    that date under "What stays refused" in [D3](#d3)'s "The interface stage", the package will take translations of
    Users and Organizations. So the package's export will carry them. An install will write them last, after the items
    whose fields and views they may name
    (`packages/cloud-connection/src/marketplace-install-local-organization-check.ts#inOrganizationWriteOrder`), and the
    check of the whole body before the first write will judge them too.)
30. **A field kind that the measurement finds unsafe is refused by the sign-up judge, for every package**
    ([D10](#d10), added 2026-12-24). A lookup with a cascading delete, a master-detail, a formula, a summary, and
    `unique` where people leave the value empty have not been run on a sign-in table. Card #44447 runs them first,
    through today's code door. What stops a sign-up, or removes a person's row, becomes a rule of the judge. It then
    binds a developer's package too, so it is a narrowing with its own upgrade entry. The ruling names sign-up only;
    removing a row is this record's reading. *Question for the merge: one judge for both doors, and no list of
    allowed types? Recommended: yes. A rule that only the interface's door asked would be the special case the ruling
    removed.*
31. **The general rules and the sign-up judge stand where ruling record 7932468829 put three limits** ([D10](#d10),
    added 2026-12-24). Question 2 of that record (2026-12-22) kept an extension of these two objects from requiring
    a field, from adding a validation rule and from changing a field the platform ships. The text of the option
    chosen, verbatim: 「列表、筛选、导入都能用。不能必填、带校验或改自带字段；默认管理员填、本人只读。约 9 个 PR。」 The object of an installed App takes
    all three from its pair, and a package shipped as code may declare all three on these two objects today. A
    refusal of them would be code that exists for these two tables alone, which the rule of ruling record
    `8020921410` removes. That record's list of what is still in force names the three limits. The list is the
    reading of the seat that wrote the record, not the maintainer's words, so the question is put here. A required
    field needs a usable default, which the judge asks for today. A patch needs nothing: the display properties it
    may change alter no stored value, no validation verdict and no permission, which is D10's test for that list.
    The translation of a patched label, which a pair holds, is not taken, because the package takes no
    `translation` ([D3](#d3)). A validation rule needs one new case of the judge: a rule that refuses every new row
    is refused. It binds every package, as in merge question 30, so it narrows a developer's package: today the
    boot leaves such a rule out and the package still builds. Ruling record
    `8018737222` on #42783 repeats two of the limits (never required, no validation rule), and this answer covers that
    line too. *Question for the merge: the three limits give way, and the judge reads validation rules? Recommended:
    yes. Answered yes by the maintainer on 2026-12-24, before the merge, by a tap on a card that asked
    「管理员给「用户」「组织」加的字段，能设必填和校验规则吗？」, verbatim 「能，和应用对象一样」 (ruling record
    [`8024397878`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-8024397878) on #42783); its text as shown, verbatim:
    「可以必填（要有默认值）、带校验、改自带字段的显示名；会让人注册不了的设置保存时拒绝，开发人员的包也一样。」*

    > **Note (2026-12-29, card [#46772](https://github.com/objectstack-ai/objectstack/issues/46772), ruling record
    > [`8170649865`](https://github.com/objectstack-ai/objectstack/issues/46672#issuecomment-8170649865) on
    > [#46672](https://github.com/objectstack-ai/objectstack/issues/46672)) — for Users and Organizations, the sentence
    > above on the translation of a patched label is superseded.** The sentence is "The translation of a patched label,
    > which a pair holds, is not taken, because the package takes no `translation`". The maintainer's ruling of
    > 2026-12-29, verbatim 「收翻译,只限这两个对象」, supersedes it for these two objects: the package will take a `translation`
    > whose keys name them and nothing else. The note of this date under "What stays refused" in [D3](#d3)'s "The
    > interface stage" says what such an item may hold, what stays refused and what card #46672 builds. Until the code
    > of that card merges, the sentence still describes the code. Every other sentence of this answer stands. Add-only:
    > no sentence of this record is rewritten.

32. **In this package a customer's names end in `__c`, as in a `.custom` package** ([D10](#d10), added 2026-12-24).
    The maintainer's words on the suffix are 「扩展字段用 __c 后缀，只有 .custom 包能用。」, and this package's id does not end
    in `.custom`; no ruling speaks of the names it adds. The suffix names the customer's layer, and this package is
    that layer for the platform's objects. So a field and a validation rule it adds end in `__c`, and Studio's Add
    field writes the suffix as it does on an App's object. A platform release and a developer's package can then never
    take such a name. The alternative is a plain name, as point 8 of the D2 Amendment of ADR-0092 gives a developer's
    field; a later version of the platform could then ship a field of the same name. *Question for the merge: the
    suffix in this package too? Recommended: yes.*

## Refs

- Epic [#28236](https://github.com/objectstack-ai/objectstack/issues/28236) (rulings, territory, the N-numbered plan;
  supersedes [#28130](https://github.com/objectstack-ai/objectstack/issues/28130), closed not planned).
- Cards: [#28237](https://github.com/objectstack-ai/objectstack/issues/28237) (this rewrite),
  [#28238](https://github.com/objectstack-ai/objectstack/issues/28238), [#28148](https://github.com/objectstack-ai/objectstack/issues/28148),
  [#28239](https://github.com/objectstack-ai/objectstack/issues/28239), [#28240](https://github.com/objectstack-ai/objectstack/issues/28240),
  [#28241](https://github.com/objectstack-ai/objectstack/issues/28241), [#28149](https://github.com/objectstack-ai/objectstack/issues/28149),
  decision card [#28364](https://github.com/objectstack-ai/objectstack/issues/28364) (the scope of Q1's refusal and `action`, ruling record 6540351677);
  decision card [#28390](https://github.com/objectstack-ai/objectstack/issues/28390) (the declarer — ruled A, ruling record 6542177429, scope 6543281223;
  `basedOn` records the base package's version, ruling record 6549129352 on [#28404](https://github.com/objectstack-ai/objectstack/issues/28404));
  PR [#28145](https://github.com/objectstack-ai/objectstack/pull/28145) (closed unmerged; its three wording fixes
  S13–S15 are folded into this rewrite); PR [#28045](https://github.com/objectstack-ai/objectstack/pull/28045) (the
  Proposed draft this rewrite replaces, hand-merged 2026-10-30); card [#29601](https://github.com/objectstack-ai/objectstack/issues/29601)
  and PR [#29791](https://github.com/objectstack-ai/objectstack/pull/29791) (2026-11-03, wording only: [D8](#d8) item 2 names
  the pair's export and scopes its lead; *Decided here* #5 scoped with it); card [#29802](https://github.com/objectstack-ai/objectstack/issues/29802)
  and PR [#29830](https://github.com/objectstack-ai/objectstack/pull/29830) (2026-11-03, wording only: [D8](#d8) item 3
  names the whole-deployment export `GET /packages/export`, landed for
  [#28914](https://github.com/objectstack-ai/objectstack/issues/28914) by PR [#29755](https://github.com/objectstack-ai/objectstack/pull/29755),
  as composing the per-package exports unchanged, the pair after its base).
- Card [#30881](https://github.com/objectstack-ai/objectstack/issues/30881) (2026-11-06, the amendment in place that
  admits the upgrade plan's advisory finding — decision D2 on epic
  [objectstack-ai/cloud#3652](https://github.com/objectstack-ai/cloud/issues/3652), ruling record
  [`6681380041`](https://github.com/objectstack-ai/cloud/issues/3652#issuecomment-6681380041)); the finding itself is
  card [#30886](https://github.com/objectstack-ai/objectstack/issues/30886), on the upgrade plan of
  [#30884](https://github.com/objectstack-ai/objectstack/issues/30884).
- Card [#31014](https://github.com/objectstack-ai/objectstack/issues/31014) (2026-11-06, the amendment in place that
  makes the App the customization unit and names the platform pair: ruling records
  [`6691022506`](https://github.com/objectstack-ai/objectstack/issues/29594#issuecomment-6691022506) and
  [`6691217245`](https://github.com/objectstack-ai/objectstack/issues/29594#issuecomment-6691217245) on
  [#29594](https://github.com/objectstack-ai/objectstack/issues/29594)); ADR-0019 (D1–D4) and ADR-0130 (D1, D6) are
  read, not amended.
- Card [#36891](https://github.com/objectstack-ai/objectstack/issues/36891) (2026-11-24, the amendment in place that
  makes the "All metadata" area Studio's only entry and gives every item one address; the left menu and the
  type-to-group table are [ADR-0084](./0084-application-builder-information-architecture.md)'s amendment of the same
  day): epic [#36890](https://github.com/objectstack-ai/objectstack/issues/36890), decisions 1–15, ruled
  「全部按建议」 on 2026-11-24 at 06:36Z and 08:03Z, with its follow-up on decision 13
  ([`7125835005`](https://github.com/objectstack-ai/objectstack/issues/36890#issuecomment-7125835005)). The rulings
  decision 13 is read with: epic [#36359](https://github.com/objectstack-ai/objectstack/issues/36359) (design mode),
  and [#36692](https://github.com/objectstack-ai/objectstack/issues/36692) with PR
  [#36848](https://github.com/objectstack-ai/objectstack/pull/36848) (report editing its own entry). Also read: epic
  [#36510](https://github.com/objectstack-ai/objectstack/issues/36510) (the save model) and
  [#36502](https://github.com/objectstack-ai/objectstack/issues/36502) (the Interfaces pillar's retirement).
- Card [#39574](https://github.com/objectstack-ai/objectstack/issues/39574) (2026-12-04, the amendment in place that
  admits the stored `picklist_extension` item and the `__c` rule for the values it adds): decision card
  [#39536](https://github.com/objectstack-ai/objectstack/issues/39536), ruled **A** with the value-spelling rider,
  ruling record [`7406020670`](https://github.com/objectstack-ai/objectstack/issues/39536#issuecomment-7406020670),
  on the analysis [`7404705104`](https://github.com/objectstack-ai/objectstack/issues/39536#issuecomment-7404705104)
  (§6, "If A").
  The earlier rulings it is read with: record
  [`5904864936`](https://github.com/objectstack-ai/objectstack/issues/18164#issuecomment-5904864936) on
  [#18164](https://github.com/objectstack-ai/objectstack/issues/18164), and
  [#22869](https://github.com/objectstack-ai/objectstack/issues/22869) with PR
  [#22982](https://github.com/objectstack-ai/objectstack/pull/22982). This text is step 1 of that ruling's order;
  the type's registry row, its doors and its export are step 2, on #39536 itself.
- Card [#40333](https://github.com/objectstack-ai/objectstack/issues/40333) (2026-12-09, the amendment in place that
  gives the deployment one organization customization package for the positions and permission sets created in
  Setup): the maintainer's choice C of 2026-12-08, on the card's filing line; ruling record
  [`7541385016`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7541385016) for the two
  decision cards of 2026-12-09; and ruling record
  [`7549422592`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7549422592) for the
  maintainer's two answers of 2026-12-09 in the project chat of the card
  thread's project, verbatim: at 10:38:24Z, on the package's id, 「com.objectstack.organization-customization」,
  and at 10:44:04Z, on the proposal that an install over the package add and update items and delete none,
  「同意 只增改、不删」. The answer it reverses for that create:
  [comment 7234139193](https://github.com/objectstack-ai/objectstack/issues/37424#issuecomment-7234139193) on
  [#37424](https://github.com/objectstack-ai/objectstack/issues/37424), carried out by
  [#38149](https://github.com/objectstack-ai/objectstack/issues/38149). The incident behind it:
  [#40301](https://github.com/objectstack-ai/objectstack/issues/40301).
- Card [#40333](https://github.com/objectstack-ai/objectstack/issues/40333) again (2026-12-21, the note that a permission set
  copied in Setup always lands in the organization customization package): ruling record
  [`7794435020`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7794435020) for the maintainer's tap of
  2026-12-17, verbatim 「A 一律存进「组织定制」」; analysis
  [7882683704](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7882683704) for the measurement that found the
  copy door refusing that landing; ruling record
  [`7882924148`](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7882924148) for the maintainer's tap of 2026-12-20 that
  upholds it, verbatim 「改服务端，副本都进组织定制」; PR [#42363](https://github.com/objectstack-ai/objectstack/pull/42363)
  for the door and PR [#42489](https://github.com/objectstack-ai/objectstack/pull/42489) for the console; and
  [comment 7883926415](https://github.com/objectstack-ai/objectstack/issues/40333#issuecomment-7883926415) for the export
  finding left undecided.
- Card [#42786](https://github.com/objectstack-ai/objectstack/issues/42786) (2026-12-22, the note under the [D3](#d3) bullet "No kernel
  object is customizable in this version"): ruling record
  [`7942120532`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7942120532) on
  [#42783](https://github.com/objectstack-ai/objectstack/issues/42783) for the developer stage; ruling record
  [`7879699303`](https://github.com/objectstack-ai/objectstack/issues/38172#issuecomment-7879699303) on
  [#38172](https://github.com/objectstack-ai/objectstack/issues/38172) for v20; ruling record
  [`7652307414`](https://github.com/objectstack-ai/objectstack/issues/40894#issuecomment-7652307414) (Q2) for the code door; PR
  [#41132](https://github.com/objectstack-ai/objectstack/pull/41132) for the refusal at the save, publish and restore doors; and
  [comment 7882491322](https://github.com/objectstack-ai/objectstack/issues/42338#issuecomment-7882491322) on
  [#42338](https://github.com/objectstack-ai/objectstack/issues/42338) for the census. The note takes over card
  [#42760](https://github.com/objectstack-ai/objectstack/issues/42760), closed for it.
- Card [#42515](https://github.com/objectstack-ai/objectstack/issues/42515) (2026-12-23, the note under merge question 19 that an
  install of the organization customization package is checked whole before it writes): ruling record
  [`7968260606`](https://github.com/objectstack-ai/objectstack/issues/42515#issuecomment-7968260606) for the maintainer's tap of
  2026-12-22, verbatim 「先整体检查,系统自带授权照收」; analysis
  [7957655825](https://github.com/objectstack-ai/objectstack/issues/42515#issuecomment-7957655825) for the measurements and the
  options not chosen; and PR [#43530](https://github.com/objectstack-ai/objectstack/pull/43530) for the install door. The
  pointer of the same date in [D11](#d11): card [#42036](https://github.com/objectstack-ai/objectstack/issues/42036), PR
  [#43381](https://github.com/objectstack-ai/objectstack/pull/43381) for the refusal's sentence, and PR
  [#43610](https://github.com/objectstack-ai/objectstack/pull/43610) for the ADR-0150 D3 note of 2026-12-22.
- Card [#42763](https://github.com/objectstack-ai/objectstack/issues/42763) of epic [#38172](https://github.com/objectstack-ai/objectstack/issues/38172) (2026-12-24,
  [D3](#d3) "The interface stage", [D10](#d10), merge questions 24 to 32): ruling record
  [`8013899317`](https://github.com/objectstack-ai/objectstack/issues/42761#issuecomment-8013899317) on
  [#42761](https://github.com/objectstack-ai/objectstack/issues/42761) for the start, in the organization customization package;
  ruling record [`8018737222`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-8018737222) on
  [#42783](https://github.com/objectstack-ai/objectstack/issues/42783) for who reads an added field; ruling record
  [`8020921410`](https://github.com/objectstack-ai/objectstack/issues/42761#issuecomment-8020921410) on #42761 for the platform's standard ability,
  with the questions that led to it; ruling record
  [`7932468829`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7932468829) on #42783 for the real columns, and for the three
  limits that merge question 31 replaces; ruling record
  [`8024397878`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-8024397878) on #42783 for that replacement; and [comment 8019814353](https://github.com/objectstack-ai/objectstack/issues/42771#issuecomment-8019814353) on
  #42771 for the measurement that a stored shared view of a platform object is served to a member.
- Card [#46772](https://github.com/objectstack-ai/objectstack/issues/46772) (2026-12-29, the note under "What stays
  refused" in [D3](#d3)'s "The interface stage", the note at merge question 31 and the pointers at merge questions 18
  and 29): ruling record
  [`8170649865`](https://github.com/objectstack-ai/objectstack/issues/46672#issuecomment-8170649865) on
  [#46672](https://github.com/objectstack-ai/objectstack/issues/46672) for the maintainer's tap of that day, verbatim
  「收翻译,只限这两个对象」. Card #46672 is the card of the code, which is to merge after this note. Its body has the measurement on
  the showcase and the options. The measurement was taken on the branch of card
  [#46634](https://github.com/objectstack-ai/objectstack/issues/46634), which landed as PR
  [#46705](https://github.com/objectstack-ai/objectstack/pull/46705).
- [#27356](https://github.com/objectstack-ai/objectstack/issues/27356) rows 12, 13, 14, 19, 20, 21 and their landed
  PRs #27376, #27927, #28076.
- ADR-0005, ADR-0009, ADR-0010, ADR-0029, ADR-0048 (and its 2026-10-08 addendum), ADR-0070, ADR-0126, ADR-0131,
  ADR-0141, ADR-0142.
- objectui#12615 (bridge follows package posture), objectui#5813 and objectui#12450 (the Data pillar's tabs),
  objectui#11553 (the package-less scope), objectui#13270 (the clone result's offers).
