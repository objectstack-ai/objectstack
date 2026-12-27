---
name: spec-property-retirement
description: >
  Internal playbook for retiring an authorable `packages/spec` property under
  ADR-0049 enforce-or-remove — choosing the removal route, the liveness-ledger
  discipline each route implies, the ADR-0087 conversion, the generated
  baselines, forms, docs and pin tests a removal needs, and the gates that fail
  when any of it is missing. Use when a metadata key is declared-but-unenforced
  and the job is to REMOVE it, or when a ledger `dead` verdict needs confirming
  before you act on it: "retire this property", "enforce-or-remove", "the ledger
  says dead", "remove the inert key", "close out the liveness worklist". NOT a
  customer-published skill — internal agent tooling (lives in .claude/, never in
  the published `skills/` dir).
metadata:
  # Hides this skill from interactive `npx skills add objectstack-ai/objectstack`
  # discovery, same as dogfood-verification. Enforced by
  # packages/create-objectstack/src/template-consistency.test.ts.
  internal: true
---

# Spec 属性退役(ADR-0049 enforce-or-remove)

被解析却不被强制执行的属性是静默 no-op;对安全或能力类属性,它是**假合规** ——
`tool.permissions` 承诺过一道没人强制的调用门,`flow.active: false` 从未停下过任何
flow。ADR-0049 说这样的属性必须**被强制执行**、标 **`experimental`**,或**不存在**。
本技能是第三条路:一次删除真正的代价是什么,按什么顺序付。

删掉键本身也许只占 5% 的工作。其余 95% 在于:一个键可以在 ~14 个地方被编写,各有门禁。CI
lane 里一道门红了其余照跑(`lint.yml` 头注 EVERY GATE RUNS);实测仍会遮蔽的三处:构建步红则
读它的门与测试都跳过;`Spec property liveness` 逐步串行,前一步红则其后各步(含
`check:variant-docs`)不跑;dogfood 不在 PR 上跑,只在合并队列跑(§4 末项)。

先读验证侧:`packages/spec/liveness/README.md`(裁定怎么得出、`verifiedAt`、为什么
preview renderer 不算消费者)与 AGENTS.md §"Touched `packages/spec`?"(生成产
物)。本文不重复它们。

## 0. 动手删之前:删除是正确的处置吗?

- [ ] **它是安全/能力形状的吗?** 那么 ADR-0049 约束成立,惰性是缺陷不是债。
      `rls.enabled` 曾是「证据错误的 live」而实际**无人读取** —— disabled 的
      policy 仍在贡献它的授权。那个键最后是**被强制执行**,不是被删除。功能存在时,强制
      执行赢。
- [ ] **主流平台有没有这个能力?** 声明而未执行的键每族问这句,按维护者原话(裁决评论
      `5727134555`):「有 ⇒ 补消费端(一次做对);没有 ⇒ 退役,而不是看仓里有没有人读」。
      文档形状的键(`hook.label`、`flow.description`)为下一个读者记录意图(ADR-0033),是「有」的
      一例:补渲染、不退役,判定写进台账 `note`,下次审计不再重审。`description`、`tags`、`icon`
      不自动豁免:RLS 策略的 `tags` 主流没有 ⇒ 退役。`authorWarn` 另按 README 判。
- [ ] **有已承诺的路线图吗?** 那就是 `experimental` + `.describe()` 里的
      `[EXPERIMENTAL — not enforced]` 标记,不是删除。
- [ ] **同 major 记账。** 同一个*未发布 major* 里更早的 conversion 改名了你现在要删
      的键,就**吸收**它:把改名折进删除,删掉改名条目。二者复合后效果不可观测,而
      conversion 表的 fixture 不相交契约(§3)会因叠放而失败。先例:
      `agent.knowledge` 在发布前吞掉了 `topics`→`sources` 改名。
- [ ] **台账判它 `live-elsewhere` 吗?** 本仓实测无消费者、姊妹仓真在强制执行的
      键 —— **永不是删除候选**。该核的不是删除面,是它的佐证纪律:外仓指针、
      `evidenceScope: "cross-repo"`、带日期的 `verifiedAt`、180 天过期 —— 四条由
      `packages/spec/scripts/liveness/elsewhere.mts` 执行,出处见 README 的
      `live-elsewhere` 一节。
- [ ] **零编写实例普查要并跑一个同族已知存活的键作对照**,两读数都报;同得零即没测出。
- [ ] **拿 `cross-repo` 行当论据,就当刻重核路径与行号**:漂了读作重新取证,⛔ 不是 `dead`。
- [ ] **「零编写实例」≠「没有代码读它」。** 前者答的是示例应用,后者才证 `dead`。

## 1. 裁判是构建,不是台账

台账的 `dead` 裁定是删除的**输入**,不能替代构建自己的证明。代码在它底下双向移动
(`flow.status` 与 `action.undoable` 都被*低估*过)。

所以:**先尝试删除,让构建来裁。** #3896 收尾里,`view.form.data` 挂在工作清单上是
dead(「两个仓都没有 form 路径的读者」),而删除打断了 `gen:schema`。正确的
回应**不是**硬删:把台账条目改回 `live`、附真实证据与 `verifiedAt`,收窄
conversion,钉上 non-warn。十四个键里有一个是这样被证伪的 —— 给它留预算。

两条推论:

- **`tsc` 和门禁是你最好的清扫器。** `retiredKey()` 墓碑把键的类型定为 `never`,于
  是 monorepo 里*每个*编写点都编译失败。`examples/app-showcase` 三处
  `template: true` 里有两处是 grep 漏掉、墓碑找到的。让墓碑替你找调用者,再去人肉搜。
- **grep 只能证明存在。** 要证明不存在,要么手工闭合调用图(声明 → 注册 →
  accessor → *调用者*),要么编写该属性并启动应用。见 README 的 "How to verify a
  claim without fooling yourself" —— 包括 macOS 上 `git grep -E` 不认 `\b`。

## 2. 分叉:走哪条删除路线(决定下游一切)

| Schema | 路线 | 机制 |
|---|---|---|
| **任何 shape**(strict 与否) | `retiredKey()` 墓碑 | `packages/spec/src/shared/retired-key.ts` 的 `retiredKey(guidance)` —— `z.never({ error: () => guidance }).optional()`。两个通道:`tsc`(输入类型 `never`)与 parse(处方本身)。strict 上裸删也响,但只报 "unrecognized key",两通道都丢。 |
| **从未声明的拼写** | guidance map | 退役键的旧 alias、错层指针,墓碑无属性可换:向 `*_RETIRED_KEY_GUIDANCE` 加条目,由 `strictObject()` 的 `guidance:` 槽消费(整族走 `guidanceSets`)。样板 `data/mapping.zod.ts`,审计 `shared/alias-integrity.test.ts`。⛔ 别手写 `$ZodErrorMap`。 |
| **没人 parse 它** | 都不用 | 没人能收到的处方是噪音。有意删掉 baseline 行并在 changeset 里写明 —— 先例 #3896 与 #4834(PR #4878),都在 kernel plugin-runtime 家族。家族删除后幸存的解释块在 `packages/spec/src/kernel/index.ts`(搜 `plugin-runtime.zod`)。 |

永不从非 strict schema 上裸删一个键:zod 会静默剥掉它,你只是用一个静默 no-op 换了
另一个(#2169 "Mark Done does nothing" 的形状)。

### ⚠ 台账纪律按路线是相反的 —— 两种失败也不对称

liveness 门禁走的是 **schema 的 shape**,逐个属性去
`packages/spec/liveness/<type>.json` 里查。`retiredKey()` 在那个 shape 里仍是一个属
性。因此:

| 路线 | 键还在被走的 shape 里? | 它的台账条目 |
|---|---|---|
| `retiredKey()` 墓碑 | **在**(`z.never()` 是属性) | **保留** —— `status: "dead"`、一个 `verifiedAt`、一条 `note` 写明 REMOVED + 条目为何还在 |
| 删键(无墓碑) | 不在 | **删除**,连同 CLI advisory-lint 的预期 |

现在两个方向都会红 CI,搞反了两边都很响:

- 删掉**墓碑**键的行,报 **UNCLASSIFIED**(#3896 清扫一次 14 个 —— 本节就是防它);
- 留着**无墓碑删除**的键的行,报 **ORPHAN** 行。

orphan 这条腿住 `packages/spec/scripts/liveness/orphans.mts`,来历见其头注。你撞上 orphan 报错而属性
确实还可编写时,要修的是 **walk**,不是行:walk 看不见的属性就是 ratchet 管不到的属性。

墓碑条目的 note 模板(house style 原文,如 `liveness/action.json`):

> `REMOVED <date> — tombstoned at the schema (retiredKey carries the prescription; authoring it is a tsc error and a parse error) and stripped from sources by the protocol-<N> conversion. The entry stays because retiredKey keeps the key in the walked shape (the rls.priority precedent); <what to do instead>.`

### ⚠ 四张 ratchet 的可见性,按路线是**相反**的 —— 拿错对照就会判错

验收时最常问的一句是「四张 ratchet 零变化,正常吗?」。**答案完全取决于你走的是哪条
路线**,2026-08-03 一天内两种形态各实测到一例,正好互为对照:

| 退役形态 | `api-surface` / `authorable-surface` / `json-schema.manifest` / `api-surface-signatures` | 实例 |
|---|---|---|
| 枚举**值**收窄(def 还在,少一个 value) | **字节完全相同 —— 仪器上不可见** | #4391 `crypto.hash`(PR #4871) |
| 整 **def** 删除(schema 不再被 emit) | **必须变化** | #4834(PR #4878):`api-surface −12` / `authorable −23` / `manifest −5` |

为什么会这样:这四张 ratchet 记录的是**导出面与 def 的存在性**,不是 def 内部的取值
集合。枚举少一个 value,导出的名字、schema 的 key、def 的数量都没变,于是四张全都
一模一样。

后果是双向的,两边都很贵:

- 把「枚举值收窄」的零变化**判成异常** → 白折腾,以为 agent 漏做了生成物;
- 把「整 def 删除」的零变化**判成正常** → 放过一个**根本没真正删掉**的 def。

所以验收顺序是:**先确定路线,再决定该期待什么读数**,不要反过来用读数去猜路线。
整 def 删除还有一条自证信号:`json-schema.manifest/`(#5837 起按 category 分片)的
ratchet(#2978)会先开火,要求你**有意删除**对应的 manifest key;删完重跑,per-key ratchet 会自行判定
为 #4650
路径 3(`def no longer emitted by this build`)。这串输出本身就是路线的证据,留在 PR 里。

枚举值收窄既然对四张 ratchet 不可见,它的处方就只能挂在**枚举自己**上:用
`enumWithRetiredValues()`(`shared/retired-key.ts`)声明退役值及其处方,⛔ 不再手写 `error` map ——
三条路线里没有一条适用于「def 存活、只少一个值」。

### guidance 字符串怎么写

五条惯例,树上每个墓碑都遵守 —— 逐点判定归下面那个 pin 测试,不归这段散文:

1. 反引号包着的**全限定**键打头 —— `` `flow.errorHandling.fallbackNodeId` ``,不是裸尾段。
2. `was removed in @objectstack/spec <version> (ADR-XXXX[ Dn])`;`#<n>` 归 schema 注释,`check:doc-authoring` 把门。
3. 一个破折号从句讲**它为何惰性或错误** —— "it never had an effect"、"no renderer ever read it"。
4. 祈使句修复:改名写 "use `<replacement>`" + "Rename the key; the value (…) is unchanged.";删除写 "Delete
   the key." + **真正生效的机制是什么**。
5. ``Run `os migrate meta --from <N>` to list the mechanical edits for existing sources;
   `--write` applies the ones it can prove, and you apply the rest by hand.``
   `<N>` 是起点:`T.0.0` 退役的键写 `T-1`;`T` 线上此后退役的键写其 conversion 的 `retiredAfter`(19.1.0
   退役即 `19.0`),正文另写明来自 `T-1` 线的应用从 `T-1` 起;`T.0.0` 已拒收的值仍写 `T-1`(`guidanceFor`)。
   规则住 `shared/retired-key.ts` 头注;`retired-key-removal-version.pin.test.ts` 推导起点。
   消息不点名 conversion id;conversion 由 CLI 命令引用。唯一允许的变体(按形状、不按站点):
   conversion 只覆盖值的一部分时,两从句形点名覆盖的部分 —— ``Run `os migrate meta --from <N>`
   to list the mechanical edits for the <X> case; `--write` applies the ones it can prove, and
   <what the tool does with the rest>.``
   (样板:`ui/dashboard.zod.ts` `compareTo.offset`)。守这两个形状的 pin 人群含本文件:
   `packages/spec/src/shared/retired-key-migrate-sentence.test.ts`。

这个字符串*就是*撞上它的人的迁移文档 —— 包括一次跳好几个 major、load-path
conversion 已不再覆盖的那位。

## 3. 注册面(ADR-0087 D2/D3)—— 否则门禁拦你

`scripts/build-schemas.ts` 的门 (b) 会打红任何没按**精确** `${defKey}:${name}` 注册
进 `RETIRED_KEYS_BY_MAJOR` 的新墓碑键:墓碑只对*撞上*它的人可闻,而
`spec-changes.json`、生成的 upgrade guide 与 `spec_changes` MCP 工具才是主通道,不
注册它们就一直空着。

⚠ **这是三个独立义务,其中只有一个是字符串匹配。** registry 条目是门禁读的;
conversion 是消费者跟的;D3 条目是升级方的 agent 读的。三个都要写。

- [ ] **一条 `MetadataConversion`**,单独一个模块 `packages/spec/src/conversions/entries/<toMajor>/<id>.ts`
      (文件名即 `id`,按名 `export`);手写、无生成器的 `conversions/registry.ts` 加 import 与列表项。
      kebab-case 的 `id` 以 `-removed` 结尾、`toMajor`、每键一条 `emit({ from, to: '(removed)', path })`
      (共享的 `stripKeys` 住 `entries/shared.ts`),以及一个 `fixture`,其 `expectedNotices` 等于**键**数,
      不是条目数。walker(`mapCollection`、`mapFlowNodes`、`renameKey`)住在 `conversions/walk.ts`,
      copy-on-write —— 没命中就原样返回输入引用。
- [ ] **一条 `RETIRED_KEYS_BY_MAJOR` 条目**,在 `packages/spec/src/migrations/entries/retired-keys/`
      加一个文件(命名见 `entries/README.md`),再跑 `pnpm --filter @objectstack/spec gen:migration-registry`
      把它生成进 `registry.ts`,⛔ 永不在那里手打。条目值是字面 `'<defKey>:<name>'`,拼法照
      `authorable-surface/<category>.json`(去掉 `[RETIRED]` 标),挂在本 major 下。
      这就是门 (b) 按精确集合成员读的字符串;不做推断,也不从邻键辐射。
      ⚠ **不要**在墓碑落地前先加条目:点名一个还活着的键的
      条目,会以「无人消费的注册」打红门 (b2)。
      *为什么要第二张表:* 按叶名比对 `surface` 会串键:`dashboard.aria` 曾替 `ui/FormView:aria` 注册(#4658)。
      *条目同时启动老化时钟(#5898):* 门 (c) 读同一张表来决定这个墓碑的
      `authorable-surface/` 行何时可删(一个 major —— ADR-0087 2026-10-26 修订,#25767;
      此前 ~两个),时钟从你写它的那个 major 的 release 数起。更老的退役由第二个来源
      定日期:上一个 major 的 tag 上已带 `[RETIRED]` 的行可删;tag 不可读时只按表判。
      两个来源都不认的墓碑**不可删**(叶匹配曾把 `data/Index:type` 定到 major 11);
      要删那类行,先考证真实 major、补条目、在 PR 里写明。
      ⚠ 永不加一行你定不了日期的:这里的估计会被之后每个门当成事实读。
- [ ] **`surface` 保持散文 —— 它不再被匹配。** 按作者写元数据的方式写
      (`flow.nodes[].outputSchema`),那也是 upgrade guide 打印的。多键 conversion
      仍用恰好 `' / '` 连接子句。
- [ ] **`retiredFromLoadPath: true` 与 `retiredAfter: 'x.y.z'`** —— 后者必填(缺则 `tsc` 拒),新退役填
      落地时最新 stable 发布(标签为 `x.y.z-next.N` 时永不填它或 `x.y.z`;`retired-after.census.test.ts`
      逐值钉;artifact 门据它逐条开窗;TSDoc 为准)。前者退役恒真,但管辖权只有 authoring 漏斗
      `normalizeStackInput`;三处 data-at-rest seam 以 `includeRetired: true` 故意重放退役
      条目,它**一处也拦不住**:`applyConversionsToStoredItem`(钉死)、automation
      engine 的 flow rehydration、`applyArtifactForwardConversions`。对*改名*它意味着
      「没有 alias 窗口,故意的」;对**默认值翻转**,只有确知输入早于翻转的 seam 才可重
      放,其余按 id 退订 `excludeConversionIds` —— `flow-decision-mode-inclusive-explicit` 在
      artifact 门即如此(`app-hidden-to-unpublished` 曾是另一例,随 ≤16.x 套件在 #25767 退役)。
- [ ] **一步 D3 链**,在 `packages/spec/src/migrations/registry.ts.template`(`registry.ts` 由
      `gen:migration-registry` 从它与 `entries/` 整文件生成并被 git 忽略,在 `registry.ts` 里手改不会
      进提交);`conversion.toMajor` **必须等于**该步的 major。**18 步**:conversion 只进
      `conversions/registry.ts` 的 `MAJOR_18_CONVERSIONS`:照其头注按标识符插入 `{ conversion, order }`;
      其 import 插在后继条目的 import 正上方(头注的「定义」拆分后即 import),本步 `conversionIds`
      由它派生;`rationale` 只加一个 `STEP18_RATIONALE` 片段,按其头注插在你 D3 semantic id 的排序
      位;尾部追加被两处头注点名的 merge 测试拒收。
      **更早的步**:id 加进 `MIGRATIONS_BY_MAJOR[N].conversionIds`,扩写该步 `rationale`。⚠ 没有东西
      直接断言「每个 conversion 都接进了某一步」,拼错的 id 在 replay 时被**静默跳过**;
      chain-replay 测试抓得到它,只因为没接线的 fixture 永远到不了自己的 `after`。
      所以把那个测试的失败读作「没接线」,不是「transform 坏了」。
- [ ] **fixture 必须不相交 —— 两重。** 每个 fixture 都被整张表 replay,必须恰好等于
      自己的 `after`,每条 notice 都归属自己的 id。`before` 保持最小、避开其它条目的
      键。第二重容易漏:`retiredFromLoadPath` 的 fixture 还必须不被任何 *live-window*
      conversion 碰到,因为另有测试断言它以零 notice 走过默认加载路径。这条不相交契
      约正是逼出同 major 吸收(§0)的东西。
- [ ] **幂等靠构造,不靠测试。** 没有测试把 conversion replay 两遍。`stripKeys` 删
      除天然幂等(`if (!(key in next)) continue`),`renameKey` 拒绝覆盖已存在的
      canonical 值;默认值翻转**不是**幂等安全的,靠它自己的守卫加
      `retiredFromLoadPath`。你的 transform 不属于这些形状,就自己证明幂等 —— CLI
      e2e(`packages/cli/test/migrate-meta.e2e.test.ts`)会 replay 迁移后的快照并断
      言 `applied` 为空。
- [ ] **每个退役家族一条 D3 `semantic` 条目**(`SemanticMigration`;按家族,不按键),
      即使 D2 conversion 无损也欠 —— D2 只承载机械数据修复。`reason`(升级方仍欠的判断)
      与 `acceptanceCriteria` 非空;一条一个文件,见 `packages/spec/src/migrations/entries/`
      的 README。**没有 source 可重写的响应面键**写不出 conversion,只走这一条 ——
      `EnhancedApiError.fieldErrors` 是成品示例。

## 4. 面清单

从上往下做;每一行背后都有一个门。

- [ ] **Schema** —— 墓碑或无墓碑删键(§2),外加 schema 内注释:删了什么、真正生
      效的机制是什么。
- [ ] **孤儿值 schema** —— 一个键的 `XxxConfigSchema` 没有别的消费者就随它一起走
      (`PerformanceConfigSchema`、`AIKnowledgeSchema`、`ToolCategorySchema`)。没有
      消费者的导出 schema 会被发现它的人读成能力(#3950 先例)。这 —— 且**只有**这
      —— 会动 `api-surface/`:那份快照打印的是类型*引用*,不是展开的 shape,对键级收
      窄全盲(#3883 从 `defineAction` 的输入删了三个键,快照没动)。它的门住在
      `Type Check · consumer gates`,不在 `check:docs` 等 spec 生成物门所在的 `Type Check · source gates`
      (二者同汇入必需的 `TypeScript Type Check`),读的是该 lane 先构建出的 `dist/*.d.ts`。
- [ ] **Conversion + 链步 + 精确键 `RETIRED_KEYS_BY_MAJOR` 条目 + 每家族一条 D3 `semantic` 条目**(§3)。
- [ ] **Liveness 台账** —— 按 §2 的路线表,带 `verifiedAt`。更新 README 的按类型行
      **连同计数**(那张表狠狠漂过一次;用 README 里的 python 片段重新生成计数,不
      要手改)。
- [ ] **生成 baseline** —— `pnpm --filter @objectstack/spec gen:schema` 会动
      `authorable-surface/<category>.json`(墓碑 → 一条新的 `… [RETIRED]` 行;
      无墓碑删键 → 该行**消失**,这是门 (a) 的绊线,所以同一个 PR 里有意删掉它)与
      `json-schema.manifest/<category>.json`。#5837 起两者都按 category 分片 —— 门
      禁把整个目录读成一个集合,退役流程不变;变的只是那一行住在哪个文件。然后
      `gen:api-surface`、`gen:docs`;新条目跑 `gen:migration-registry`;D4 投影不提交,本地不重生成。
- [ ] **Forms** —— 从 `packages/spec/src/**/*.form.ts` 剪掉 `{ field: '<key>' }` 输
      入。未强制能力的表单输入是假合规的 UI 半边。原位留一行注释。
- [ ] **i18n bundle** —— 剪掉表单输入会改变抽取出的标签:`pnpm i18n:extract` 重新生
      成 `packages/platform-objects/src/apps/translations/*.metadata-forms.generated.ts`
      (merge 模式;退役是纯删除)。由 `pnpm check:i18n` 把门。
- [ ] **CLI advisory lint** —— `packages/lint/src/lint-liveness-properties.ts`
      是台账驱动的,退役键会自动停止告警;更新它的**测试**去断言 non-warn(「strict
      parse 现在接管它们」)。
- [ ] **Pin 测试** —— 一条阴性,断言处方本身
      (``.toThrow(/<key>.*removed.*use `<replacement>`/s)`` —— `s` 标志是 house
      style,因为消息跨行),一条阳性,对非 strict 剥除路径断言
      `not.toHaveProperty(key)`。参考 `packages/spec/src/ai/agent.test.ts:69-95`。
      ⭐ **缺席 pin 一律 tree-scoped,永不 file-scoped**:file-scoped 只看得见作者想得
      到的那个文件,漏网的恰是他不知道的引用(实测五处、三个包、两张卡,其中两处还
      是删除**之后**新写的)。排除 `**/CHANGELOG.md`、`.changeset/` 与 pin 自身,理由
      写在旁边,⛔ 不建允许清单文件;⛔ 缺席断言不是陈旧提及,「修好它」即删掉守卫。
      ⭐ **半径按包申报一次**:`CROSS_PACKAGE_TEST_INPUTS` 写进 `scripts/cross-package-test-inputs.mjs`,并配
      齐 `turbo.json`:声明 `test:repo` 脚本的包配 `<pkg>#test:repo` 且 `<pkg>#test` 不带根输入,否则配
      `<pkg>#test`;分歧以 `scripts/check-cross-package-test-inputs.mjs` 为准。walk 降在循环变量上、门禁
      点不出名字的 glob 另配 `heldBy` 证人。⛔ 半径未申报的 tree-scoped pin 不是完成的退役。
- [ ] **Examples** —— `examples/app-showcase/**` 必须停止编写该键。墓碑路线上
      `tsc` 替你找齐。
- [ ] **已发布 skills** —— 另立 `domain:skills` 卡,⛔ 不进退役 PR;先后由门禁定。标记示例写着
      键或值 ⇒ `check:skill-examples`/`check:yaml-examples` 红退役 PR ⇒ skills 卡先落(删键或改值),
      退役卡 `Blocked-by:` 它。`check:skill-identifier-liveness` Leg 1 读首格为单个反引号标识符的
      表行(否定列除外),该名在 `packages/**`、`ui/packages/**` 零词元命中即红:无墓碑删键且他处
      无名时同上序,墓碑或缺席 pin 留名则不红。其登记穷举段(Leg 2)与 `check:skill-top-level-keys`
      先删活成员即红 ⇒ 退役先落,skills 卡 `Blocked-by:` 退役卡;值兼在标记示例与穷举段 ⇒
      skills 卡拆前后两张(合一则 `Blocked-by:` 成环)。值走 `enumWithRetiredValues` 则绑定 stale,退役
      PR 照处方改指。顶层键墓碑仍算声明,删它欠维护者的 `NOT_AUTHORED` 行 ⇒ `needs_decision`。
      `_index.md`(`check:skill-refs`)随退役 PR 重生成;未标记块与不红表行无门禁,grep 后排退役后。例外:改名替代者是顶层键或所绑活成员 ⇒ 其枚举行随退役 PR,上限照 `domains/skills.md`。
- [ ] **Docs** —— `content/docs/**` 的散文、表格与代码块 —— **除了
      `content/docs/releases/`,代码 PR 永不碰它**(AGENTS.md Documentation
      Guardrails)。`content/docs/**` 的其余部分:先 grep 键名,再读周边文件 —— 被删的键
      会藏在离参考表三节远的一个 `defineFlow` 示例里。
- [ ] **Changeset** —— `@objectstack/spec` 用 `minor`,⛔ 不用 `major`:逐 PR 的 `Check Changeset` 跑
      `scripts/check-changeset-no-major.mjs`,发射窗口期内拒收 `major`,照抄即红。破坏性语义由 BREAKING
      banner 承载 —— AGENTS.md:breaking changeset 必须带 FROM → TO 映射与一行修复;它作为 npm 包里
      的 `CHANGELOG.md` 发出,是升级中的 agent 撞上墓碑报错后 grep 的东西。样板抄任一条活着的
      `.changeset/*-retired.md` 的 "The retirement kit:" 段。⚠ 并带上 ADR-0087 处置标记(AGENTS.md 的
      changeset 一节;`pnpm check:adr-0087-registration` 把门)—— 退役正是它点名的那一类。
- [ ] **`check:generated` 明确不跑的源码审计 —— 整组跑,永不单点。** 它的输出会点名
      它们;陷阱是跑了五个漏了第六个。咬退役的是 `check:variant-docs`:删掉一个
      discriminated union 会孤儿化它的 variant/doc-ledger 条目(实测:条目比它的 union
      多活了一轮复核),本地跳过则只在 CI 变红。
- [ ] **`packages/qa/dogfood` 在退役的默认消费半径之内** —— 不只是 import 该
      schema 的那些包。它持有 ADR-0058 D7 表达式面 conformance 台账
      (`test/expression-conformance.test.ts`),删掉任何带表达式面的 schema 成员都
      会搁浅一条 `covers` 条目("STALE covers — surface no longer in source",同一
      个 PR,第二次漏)。推送前跑它的定向套件,不管你的 import 图怎么说。

**更正(§1)也必须传播到上面每一行。** `form.data` 翻回 `live` 时,台账、conversion
与测试都改了 —— 但 release-notes 行与台账 README 行还写着它已删除,教作者去删一个
`defineForm` 会写的键。更正路径是没有人给它准备清单的那条;用这一份。

## 5. 把门禁跑到真能失败

```bash
pnpm --filter @objectstack/spec build            # REQUIRED first — 见 §6 的 dist 陷阱
pnpm --filter @objectstack/spec check:generated  # 一条命令跑齐,首个失败不挡住其余
pnpm check:i18n; I=$?; pnpm --filter @objectstack/spec test; echo "i18n=$I test=$?"  # 不用 &&:前红不挡后,两码都读
```

## 6. 各费过一轮红构建的陷阱

⚠️ 三个陷阱不写在这里,因为它们对每个 dev 都成立:过期 `dist` 的假红、
管道吃掉退出码、`--check` 是门而裸模式重写。锚点是 AGENTS.md 的「Touched `packages/spec`?」
一节及其 `build-and-test.md` 与 `.claude/agents/os-dev.md` 的「本地验证范围」;⛔ 这里不留第二份拷贝。

- **截断的 grep 漏掉编写者。** `| head -8` 藏掉了 `SKILL.md` 的 `defineSkill` 示例;先按上下文找
  文件,再进文件里 grep 键 —— 且把 `tsc` 和门禁当权威清扫器。
- **只改 conversion 的 `summary` 不欠重生成。** 它逐字进两条 D4 投影,都不提交;PR 渲染其 diff。
