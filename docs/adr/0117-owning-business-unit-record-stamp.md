# ADR-0117: 记录级业务单元归属（owning business unit）

**Status**: **Accepted (D1/D3 scoped)**（2026-08-05）—— 仅 **D1**（`ownership` 新增
  `business_unit` 一档与 `owning_business_unit_id` 记录戳的命名与语义）与 **D3**
  （`record.organization_id == sys_business_unit(owning_business_unit_id).organization_id`
  不变量）进入协议。**D5、D2 的默认盖章策略、D8 的启用门粒度、D4 的权限位选择仍为
  Proposed**，见文末「未决问题」——合并本 ADR **不**构成对这四项的裁定，它们需各自单独评审。
  · **Amended**（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)
  的裁决记录 [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452)、
  [`7994842944`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7994842944)、
  [`7998156414`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7998156414)
  与 [`7999258387`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7999258387)）——
  上面列为 Proposed 的四项已由该裁决回答，答案与下文的 Proposed 文字不同；D7 要解决的问题改由规则 3、6
  回答；D9 的开源与企业版分界按裁决的 D6 读；D6 没有裁定。见 D1 至 D9、「后果」、「落地状态」与「未决问题」
  下带日期的注记。集团版十条规则里的 1、2、3、6、7、8 写在这些注记里，其余四条写在 ADR-0057 与 ADR-0090 的同日
  注记里。下文原文不改。
- **日期**: 2026-07-31（提案）/ 2026-08-05（scoped 接受）
- **裁定依据**: #4611（ADR-0105 D13 的「scoping field」无元数据落点）维护者 2026-08-05
  选 1 —— 加速 ADR-0117，使 promotion 获得可校验的后置条件。该裁定回答了本 ADR 未决问题
  第 2 条（这一档值得新增），其余四条未被触及。
- **关联**: ADR-0057（BU 树与深度档位）、ADR-0090（岗位与任职锚点）、ADR-0091（授权时效）、
  ADR-0103（`managedBy` 写策略）、ADR-0105（租户姿态与 org 作用域）
- **动因**: 集团管控场景需要"记录属于哪个部门/法人"成为结构事实，而不是从所有者推导

## 背景

### 现状：记录归属只有两个坐标，中间一层缺失

今天一条业务记录携带两个系统维护的归属标记：

- `owner_id` —— 人。由 registry 按 `ownership` 轴自动注入
  （`packages/objectql/src/registry.ts` `applySystemFields`），SecurityPlugin 在插入时
  盖章，改动受 `allowTransfer` / `modifyAllRecords` 约束。
- `organization_id` —— 租户墙。列无条件注入（`packages/objectql/src/registry.ts#organization_id`，除显式
  `systemFields.tenant === false` / `tenancy.enabled === false` 外），值由多组织运行时
  权威盖章。

**中间的一层——"这条记录属于哪个部门 / 哪个法人"——不存在。** 它今天是从所有者
*推导*的：层级深度档位（`unit` / `unit_and_below` / `own_and_reports`）最终编译成
`owner_id IN (…)`（`packages/plugins/plugin-sharing/src/sharing-service.ts#owner_id`），
即"这条记录归属于当前在该组织单元里的某个人"。

### 这个推导带来三个问题

1. **归属漂移**：所有者调动部门，其历史单据的部门归属无声跟随。对订单、凭证、工单
   这类"钉在开出它的组织上"的记录，语义是错的——人走单不该走。
2. **无所有者语义的数据没有归属**：库存、设备台账、共享主数据属于组织而不属于个人，
   owner 派生模型对它们无话可说。
3. **报表没有可聚合列**：按部门汇总成本、按法人出报表需要行上有一个能 `GROUP BY`
   的列；`owner_id IN (一大串人)` 既不能用于聚合，谓词规模也是用户数量级。

### 业界坐标

- **Dataverse**：每条记录带 `owningbusinessunit`，与 `ownerid` 并存；表分
  User/Team-owned 与 Organization-owned 两类——与本仓既有的
  `ownership: 'user' | 'org' | 'none'`（`packages/spec/src/data/object.zod.ts#ownership`）
  同构。
- **SAP**：凭证同时携带成本中心与公司代码，法定报表按公司代码出。

### 可复用的既有部件

| 部件 | 位置 |
|---|---|
| 记录归属轴声明 `ownership` | `packages/spec/src/data/object.zod.ts#ownership` |
| 系统字段注入管线 `applySystemFields` | `packages/objectql/src/registry.ts` |
| BU 树与子树遍历 | `packages/platform-objects/src/identity/sys-business-unit.object.ts`、`packages/plugins/plugin-sharing/src/business-unit-graph.ts` |
| 用户主 BU 投影（**注意：这是用户属性，不是记录戳**） | `packages/platform-objects/src/identity/sys-user.object.ts`、`plugin-sharing/src/primary-bu-projection.ts` |
| 私有+层级对象必须带 org 列的门 | EE `hierarchy/tenant-scope-gate.ts` |

## 决策

### D1 字段与注入：挂靠既有 `ownership` 轴，新增一档

字段名 **`owning_business_unit_id`**（lookup → `sys_business_unit`）。注入规则由对象级
`ownership` 决定，该枚举**扩展一档**：

| `ownership` | `owner_id` | `owning_business_unit_id` | 适用 |
|---|---|---|---|
| `user`（默认） | ✅ | ✅ | 有责任人的业务对象（订单、工单、商机） |
| **`business_unit`**（新） | ❌ | ✅ | 属于组织单元而非个人（库存、设备台账、部门预算） |
| `org` | ❌ | ❌ | 全组织目录/编目表 |
| `none` | ❌ | ❌ | 连接表 |

`managedBy` 平台表与 `sys_` 命名空间照现有规则跳过注入。

> **注记（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)，裁决记录
> [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452) 的 D1）。**
> 这一列写到哪一级已经裁定。专题卡的建议是「写公司，不写部门；不会自己变；「查看全部」到任职的公司为止」，
> 裁决原文："Keep. The mark is the nearest company above, never a department; it does not change by itself;
> "View All" ends at the companies a person serves."
>
> 裁决里的 the mark 就是 `owning_business_unit_id`，company 指 `kind` 为 `company` 的业务单元，the group 指
> 树顶的单元。树顶下面一有公司，树顶就是集团，不论它自己是什么类型；树顶下面没有公司、它自己的类型是公司时，
> 它是普通公司（裁决记录 [`7999258387`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7999258387)，
> 原文见 D2 下的注记）。所以在 `ownership: 'user'` 的对象上，这一列写的是公司，不是部门。写入时怎样取值见 D2 下的
> 注记，谁能改见 D4 下的注记，「查看全部」到哪里为止见
> [ADR-0057](./0057-erp-authorization-core-business-units-and-scope-depth.md) D1 下的同日注记。
>
> 本注记**不裁定** `ownership: 'business_unit'` 这一档写到哪一级。裁决说 "never a department"；提请裁决的评论
> [`7989768321`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7989768321)（1a）说
> "Objects with `ownership: 'business_unit'` keep the exact unit"。两句对这一档的读法不同，这一档的卡动工前
> 先取得裁决。裁决记录 [`7998156414`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7998156414)
> 的 "Not ruled" 一节把它留到第一次真实使用："No object on main declares it, so it waits for a first real use."
> 上表不改。

### D2 盖章策略：按对象声明，默认"钉死"

对象可声明 `owningBusinessUnit.policy`：

| 策略 | 语义 | 默认适用 |
|---|---|---|
| **`pinned`（默认）** | 插入时盖章，此后不随所有者变动 | 单据、凭证、工单——ERP 语义 |
| `follow_owner` | 所有者变更时重算为新所有者的主 BU | CRM 语义（客户随销售转移） |
| `transferable` | 仅允许显式重新指派，不自动重算 | 需要人工调拨归属的对象 |

**默认值来源**（插入时，按序）：① 调用方显式传入且通过 D4 守卫；② 所有者的
`primary_business_unit_id` 投影；③ 若对象声明 `owningBusinessUnit.required = true`
则**拒绝插入**并给出可操作错误（"当前账号无主业务单元，请联系管理员分配"），
否则留空。

> **注记（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）。**
> D2 的默认盖章策略已经裁定，答案与上文不同。上文原样保留，按本注记读。
>
> **什么时候变。** 裁决记录
> [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452) 的 D1 写的是
> "it does not change by itself"。归属在写入时确定，此后不随负责人变更或负责人调动而重算；要变只有一条路，
> 由有权的人移动，见 D4 下的注记。提请裁决的评论
> [`7989768321`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7989768321)（1b）写明了
> 后果："This drops ADR-0117 D2's three policies. `follow_owner` on a CRM customer is the very thing the customer
> wants stopped; `pinned` cannot be corrected; what remains is one rule, so no key." 所以上表的 `pinned`、
> `follow_owner`、`transferable` 三种策略和 `owningBusinessUnit.policy` 声明都不采用。所有对象是同一种行为，
> 没有可选的策略，也就没有哪个是默认值的问题。
>
> **写入时取什么值。** 上文「默认值来源」的第 ② 步（负责人的 `primary_business_unit_id` 投影）不采用，改为
> 下面两条规则。
>
> **规则 1**（裁决记录
> [`7994842944`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7994842944)）：
>
> > The mark is the nearest company above the writer's unit. With no company above, the mark stays empty: rule 7
> > covers the record and it shows in the unmarked list. The group mark is only ever set on purpose.
>
> **规则 2**（裁决记录
> [`7994842944`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7994842944)）：
>
> > A detail takes its master's company. Under a group-marked master it takes, in this order: the company of the
> > document it comes from, as declared on the object (the order of an invoice, the quote of an order); then the
> > company of the person creating it; else empty. Never the group by default. When a customer is made shared, its
> > existing details do not move.
>
> 规则 1 里的 "on purpose" 有哪些入口，同一份裁决记录列了四个："Four entrances, each open to a person who holds
> a post at the group and to nobody else: "make shared" on a record, single or in bulk, with a preview and a history
> entry; a choice at create, where the company field offers the companies the person reaches and the group; an import
> row that names the group in its company column; an assignment from the unmarked list."
>
> 规则 1 的三处读法：
>
> - **"above" 包含单元自己。** 裁决记录 [`7998156414`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7998156414)
>   说规则 4 的向上查找 "is the same walk rule 1 uses for the mark"，规则 4 写的是 "the nearest company at or above
>   the unit it is held at"。专题第 1-2a 行的卡 [#44081](https://github.com/objectstack-ai/objectstack/issues/44081) 写的也是 "the nearest unit of kind company at or
>   above a unit, else none"。所以写入人的单元自己就是公司时，归属是这家公司，不是它上面的那一家。树顶是例外，见
>   下面第三条。
> - **"the writer's unit" 是写入人的主部门。** 上文第 ② 步里换掉的是两样：负责人换成写入人；写进这一列的不再是
>   主部门这个单元本身，而是从它往上找到的公司。起点没有换，仍是主部门。三份裁决记录里没有 "primary" 这个词，
>   出处是 #44081 的验收："张三 (primary department under 华东) creates an opportunity: marked 华东"。
> - **向上查找不返回集团，树顶的类型设成 `company` 也一样。** 裁决记录
>   [`7999258387`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7999258387) 的原文：
>   "The top unit of the tree is the group as soon as a company exists below it, whatever its own type. The walk
>   of rule 1 (the mark) and of rule 4 (the post) then never returns it: the mark stays empty, and a post held
>   at a head-office department covers no company. A post held at the top unit itself still covers every company
>   below it. When no company exists below the top unit and it is typed as a company, it is an ordinary company
>   and both walks return it."
>   维护者在决策卡 「定组织树顶设成「公司」时，怎么算归属」 上选的是 「下面有公司，树顶就当集团」。同一份记录接着写：
>   "The first company below a top unit typed as a company changes what the marks already written at the top
>   mean: they become the group mark, shared by every company. It goes through the preview of row 1-5, like a
>   change of a unit's type."
>   第 1-5 行是转公司的那张卡（#44086）。规则 9 写在
>   [ADR-0057](./0057-erp-authorization-core-business-units-and-scope-depth.md) D2 下的同日注记里。
>
> 规则 2 的两处读法：
>
> - 上面说不采用的键是策略（`owningBusinessUnit.policy`）。规则 2 的 "as declared on the object" 是另一个声明：
>   对象指明哪个查找字段是它的来源单据。这个键的名字和写法由 #44081 定，那张卡写的是 "This is a new key; it lands
>   here with this reader"，本注记不定。
> - 规则 2 没有回答下面三种情形。它们未裁定，随 #44081 和 [#44086](https://github.com/objectstack-ai/objectstack/issues/44086) 提问，本注记不裁定：
>   主记录没有归属时，明细取什么；明细有两个主记录时跟哪一个（规则 2 写的是 "its master"，规则 3 写的是
>   "top master"）；主记录从一家公司移到另一家公司时，已有的明细怎么办（规则 2 只写了 "made shared" 这一种）。
>
> 对上文其余两步的读法：
>
> - 第 ① 步（调用方显式传入）：裁决记录列出的新建时的显式选择，是上面四个入口里的 "a choice at create, where the
>   company field offers the companies the person reaches and the group"，其中集团这一项只对在集团任职的人开放。
>   明细有带归属的主记录时，它的公司由规则 2 定，调用方传入的值不构成例外。
> - 第 ③ 步的「拒绝插入」在规则 1 里没有对应的一支：找不到公司时留空，记录按规则 7 处理（D8 下的注记）。
>   裁决记录另有一条写明没有裁定的建议："Proposed by this seat and not ruled: the company field has no default
>   for a person with no company of his own, and the interface requires it." 本注记不把它写成规则。

### D3 不变量：`org_id` 由 BU 链推导

**`record.organization_id == sys_business_unit(owning_business_unit_id).organization_id`**

盖章中间件在服务端推导并校验；客户端传入的值一律被覆盖而非采信（与
`organization_id` 现有的权威盖章纪律一致）。两个戳因此不可能互相矛盾，也不存在
"把记录塞进别的公司"的写入路径。

> **注记（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）。**
> 上文的「别的公司」指别的组织，也就是 `organization_id` 不同的记录。这条不变量和它的结论不变。集团版里公司是
> 同一个组织内的业务单元，把记录从一家公司移到另一家公司是一条有守卫的写入路径，见 D4 下的注记。它不跨组织，
> 所以不在这条不变量禁止的范围里。

### D4 写入守卫：归属变更是转移类操作

- 改动 `owning_business_unit_id` 复用 **`allowTransfer`**（或 `modifyAllRecords`）
  ——语义上与改 `owner_id` 同类：都是重新指派记录归属；
- 且**目标 BU 必须落在调用方的写作用域内**，否则拒绝。这防止"把记录推到自己看不见
  的地方"或"从别人手里拉过来"两种越权形态；
- `pinned` 策略下，即便持有 `allowTransfer` 也不允许改（策略优先于权限位）。

> **注记（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)，裁决记录
> [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452) 的 D4）。**
> D4 的权限位选择已经裁定：不加独立的权限位。专题卡的建议是
> 「有移交权限、且两家公司都管得到的人；人的跨公司调动只由集团管理员做」，
> 裁决原文是 "Keep."，并补了一句：""Make this customer shared" is a move to the
> group unit and only a group person does it"。
>
> 与上文的两处差别：
>
> - 上文第二条写「目标 BU 必须落在调用方的写作用域内」。裁决保留的说法是「两家公司都管得到」，即移出和
>   移入的两家公司调用方都管得到。一个人管得到哪些公司由他的岗位决定，见
>   [ADR-0090](./0090-permission-model-v2-concept-convergence.md) 增补下同日注记里的规则 4。提请裁决的评论
>   [`7989768321`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7989768321)（D4）给了
>   改写的理由："D4 says "inside the caller's write scope", and that scope does not exist for `own` depth or
>   without the enterprise resolver, so we say "both companies served"."
> - 上文第三条说的 `pinned` 策略不采用（D2 下的注记），所以「策略优先于权限位」这一句没有适用的对象。
>
> 「有移交权限」里的移交权限按公司算。裁决记录 [`7999258387`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7999258387)
> 把移交（`allowTransfer`）和增删改查、导出、还原、回收站管理列在一起：这些权限只在带来它的岗位所覆盖的公司生效。
> 原文写在 [ADR-0090](./0090-permission-model-v2-concept-convergence.md) 增补下的同日注记里，这里不重复。同一份
> 记录写明有一处没有裁定，本注记也不裁定：
> "What a transfer from one company to another needs in the target company. D4 says that the person reaches both
> companies; whether the transfer right itself has to come from a post covering both, or only from one covering
> the source, is asked with #44086."
>
> 转为共用以后已有明细怎样处理，见 D2 下的规则 2。归属写在集团的记录由谁删除、移交和移动，见 D7 下的规则 6。

### D5 法人归属：解析规则，不新增列 ⚠️ *偏离父 ADR，需评审*

"这条记录属于哪个法人"的答案由部署形态决定：法人建成组织时是 `organization_id`；
法人建成 `kind='company'` 的 BU 节点时，是 `owning_business_unit_id` 沿树向上最近的
company 祖先。本 ADR **提供框架侧解析helper，不新增物化列**。

理由：物化列若要同时指向组织行与 BU 行，只能做成多态外键，代价大于收益；而两种
部署形态下答案都可由既有两个戳解析得出。**这偏离了上游"盖章时物化"的表述**，
若报表性能实测需要，可后续按 `primary_business_unit_id` 的先例增加去规范化投影列。
提交评审确认。

> **注记（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)，裁决记录
> [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452) 的 D5）。**
> D5 已经裁定。专题卡的建议是「分开两栏，卖方默认取归属；资料放平台」，裁决原文："Keep. Seller company is its
> own field, defaulted from the mark; the company profile lives on the platform."，并补了一句："The seller's full
> name and tax number are stored on the document at signing, so a later rename does not change old contracts."
>
> 按这条裁决读 D5：
>
> - 「这条记录属于哪家公司」和「这张单据由哪家公司签」是两个问题。前一个读归属这一列；后一个是单据上自己
>   的一栏，默认取归属。
> - 归属已经写到公司一级（D1 下的注记）。所以在法人建成 `kind='company'` 业务单元的形态下，`ownership: 'user'`
>   对象的答案直接读这一列。上文说的「沿树向上最近的 company 祖先」发生在写入时（D2 下的规则 1），不在读取
>   时。平台不因此新增第二个物化列，上文「不新增物化列」这一点不变。
>
> 归属除了访问以外还有一个读者，它读的就是上面第一个问题的答案，所以写在这里。
>
> **规则 8**（裁决记录
> [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452)）：
>
> > Uniqueness and duplicate checks look at the own company plus the units above it.
>
> 这一档怎样拼写、怎样接入 [ADR-0120](./0120-unique-scope-vocabulary-and-null-safe-tenant-uniqueness.md)
> 的唯一性范围词汇，由专题第 1-4 行的卡定。本注记不定拼写，也不改 ADR-0120。

### D6 契约变更：解析器返回"谓词规格"而非 owner id 列表 💥 *破坏性*

现契约只能表达所有者集合：

```ts
// packages/spec/src/contracts/sharing-service.ts#resolveOwnerIds
resolveOwnerIds(ctx, scope): Promise<string[]>
```

改为返回**按哪个戳过滤**的规格，由 `sharing-service` 编译成对应列的谓词：

```ts
type ScopeResolution =
  | { field: 'owner_id'; ids: string[] }                    // own 档保留
  | { field: 'owning_business_unit_id'; ids: string[] }     // unit / unit_and_below
  | { field: 'organization_id'; ids: string[] }             // 公司轴（后续）
resolveScope(ctx, scope): Promise<ScopeResolution>
```

`packages/plugins/plugin-sharing/src/sharing-service.ts#OWNER_FIELD` 的 `OWNER_FIELD` 硬编码随之解除。这是**破坏性契约变更**，
唯一实现方是企业版层级解析器，需与其同步发布。收益：谓词从"数千用户"缩短为
"几十个 BU"，归属漂移消除，且为公司轴（`organization_id`）留出同形位置。

> **注记（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）。**
> 集团版裁决没有裁定 D6，D6 仍是 Proposed。专题卡把业务单元范围单列为第 0-2 行：
> 「业务单元范围（unit depth）的修订，另行进行」。归属写到公司一级以后（D1 下的注记），提请裁决的评论
> [`7989768321`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7989768321)（1a）对公司
> 以内的说法是 "Nothing changes inside a company; department access stays live from the owner, as today."
>
> D6 起草时，`unit` / `unit_and_below` 档位按 `owning_business_unit_id` 过滤。这一列现在写的是公司，照原样实现，
> 部门负责人的 `unit` 档位会得到整家公司的记录。本注记只指出这一点，D6 怎样修订由第 0-2 行定。

### D7 豁免：哪些对象不参与

`ownership` 为 `org` / `none` 的对象、显式关闭租户列的对象、以及被声明为集团集中
管控的配置/主数据对象，**不注入该列，也不受 BU 轴过滤约束**——集团统一维护的科目
表、客商不应因"调用方的 BU 集合不含集团根"而被挡掉。豁免清单必须显式维护；遗漏的
表现形式是"子公司看不到集团主数据"。

> **注记（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）。**
> Status 行只让 D1、D3 进入协议，D7 不在其中。D7 要解决的问题是集团统一维护的数据不应被子公司的过滤挡掉。
> 集团版裁决用下面两条规则回答这个问题，不用手工维护的清单。
>
> **规则 3**（裁决记录
> [`7994842944`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7994842944)）：
>
> > The company layer reads the record's own mark. It applies to an object when the sharing setting of its top
> > master is private; a detail follows its top master's setting, so under an open catalogue the layer does not
> > apply.
>
> **规则 6**（裁决记录
> [`7994842944`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7994842944)）：
>
> > A group-marked record is behind no wall, and a position lookup on it is not filtered by company. It is deleted,
> > handed over and moved by a group person only.
>
> 读法：
>
> - the company layer（公司层）是什么、它和「查看全部」的关系，写在
>   [ADR-0057](./0057-erp-authorization-core-business-units-and-scope-depth.md) D1 下的同日注记里，这里不重复。
> - 哪些对象受公司层约束，由对象的共享设置推出（规则 3），不靠清单。上文
>   「被声明为集团集中管控的配置/主数据对象」这一类声明，和需要显式维护的豁免清单，都不采用。提请裁决的评论
>   [`7989768321`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7989768321) 对整套
>   方案的说法是 "It removes three policies and a hand-kept exemption list, and adds one yes/no on the unit."
> - 上文担心的故障是「子公司看不到集团主数据」。规则 6 的第一句回答它：归属写在集团的记录不在任何公司的墙
>   后面。集团共用是一条记录的事实，不是对象上的声明，同一个对象里可以既有归某家公司的记录，也有归集团的
>   记录。
> - 规则 6 里的 "a position lookup" 是按岗位找人。裁决记录
>   [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452) 的中文
>   速读写的是「归集团的记录按岗位找人时不按公司筛」。
> - 上文「`ownership` 为 `org` / `none` 的对象」不注入该列，这是 D1 表格已有的内容，本注记不改。这类对象没有
>   归属可读。这样的对象自己是私有的，或者挂在私有的主记录之下时，公司层怎样适用，裁决没有回答，本注记不裁定。
> - 归集团的共用记录不是 [ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md) D10 的分层
>   主数据。D10 保持撤回，本注记不恢复它的任何部分。

### D8 迁移：回填 + 启用门（fail-closed）

存量记录该列为空。空值在 BU 轴过滤下不可见——若直接开启，会把历史数据从所有
unit 档用户眼前抹掉。因此：

1. 提供回填作业：按 `pinned` 语义从记录所有者当时的主 BU 推导（无法推导的留空并
   计数）；
2. **启用门**：BU 轴过滤在某对象上启用前，校验该对象无未回填行，否则拒绝启用并
   报告待回填数量。**不做"空值回退到 owner 判定"的兼容层**——那会把迁移期变成
   两套并存的事实契约（AGENTS.md「契约优先」）。

> **注记（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)，裁决记录
> [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452) 的 D3）。**
> D8 的启用门已经裁定，答案与上文不同。专题卡的建议是
> 「先补归属再关闭，逐家关闭；补不上的只对负责人、所在队列和集团开放」，
> 裁决原文："Keep. Fill the marks first, then isolate, company by company; a record that could
> not be filled is open to its owner, its queue and the group only."，并补了一句："The first isolation hides
> unmarked records in the whole organization, so the fill (1-6) and the impact report (2-4) run organization-wide
> before the first company is isolated." 括号里的 1-6、2-4 是专题的行号。
>
> **规则 7**（裁决记录
> [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452)）：
>
> > An unmarked record, once any company is isolated, is open to its owner, its queue and the group only.
>
> 规则 7 是公司层的一部分。它和上面那句 "hides unmarked records in the whole organization" 说的都是公司层适用的
> 对象上的记录，哪些对象适用由规则 3 定（D7 下的注记）。公司层不适用的对象，例如开放目录下的明细，不受这两句
> 影响。
>
> 与上文的差别：
>
> - **粒度。** 既不按对象启用，也不按部署一次性启用，而是按公司逐家隔离。裁决记录给这个开关在界面上定的
>   名字是「公司隔离」。
> - **门。** 上文第 2 条写「校验该对象无未回填行，否则拒绝启用」。提请裁决的评论
>   [`7989768321`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7989768321)（3a）说明
>   这道门过不去："Cannot be passed: there will always be an owner without a unit, or no owner"。裁决改为先补，
>   再列出补不上的；补不上的记录按规则 7 处理，隔离不再因为还有空值而被拒绝。
> - **保留的。** 上文「不做"空值回退到 owner 判定"的兼容层」保留，同一评论的说法是 "Keeps D8's "no fallback to
>   the owner", with a gate that can be passed." 规则 7 让没有归属的记录对它的负责人开放，这是针对没有归属
>   的记录的一条固定规则，不是拿负责人的公司去推这条记录的公司。
> - **回填取值。** 上文第 1 条写「按 `pinned` 语义从记录所有者当时的主 BU 推导」。`pinned` 策略不采用（D2 下
>   的注记）。回填怎样推导由专题第 1-6 行的卡定，已定的有两点：写到公司一级（D1 下的注记），并且从不写集团
>   （D2 下的规则 1："The group mark is only ever set on purpose"）。

### D9 开源 / 企业边界

- **开源（framework）**：列的定义与注入、盖章中间件、D3 不变量、D4 守卫、回填与
  启用门。结构与归属是所有部署都该有的能力；
- **企业版**：由哪些 BU 构成作用域集合的**层级解析**（`hierarchySecurity`）。

这与"结构开放、隔离与层级付费"的既有边界一致，也让无企业版许可的部署照样获得
正确的部门归属与报表列。

> **注记（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)，裁决记录
> [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452) 的 D6）。**
> 上文把「回填与启用门」列在开源一侧。D8 下的注记把启用门读成按公司逐家隔离。两处连起来读，会得出公司隔离的
> 开关在开源一侧，这不是裁决的意思。裁决原文："Direction kept: mark, filter, statistics, in-company uniqueness and
> seller company in the open edition; isolation and the "who can see this company" list in the enterprise edition."，
> 并写明 "Pricing is not decided here."
>
> 按这条裁决读 D9：
>
> - 归属这一列、按公司筛选和统计、公司内唯一性和卖方公司在开源一侧。回填属于专题的第一阶段，裁决记录对这一阶段写的是
>   "every record knows its company; nobody's visibility changes; open and enterprise"。
> - 公司隔离，也就是 D8 下注记里的开关，在企业版一侧。裁决记录对第二阶段写的是
>   "companies can be isolated one by one; enterprise; one release"。
> - 上文企业版一侧的层级解析不受本注记影响。定价没有裁定。

### D10 命名纪律

**不得复用 `primary_business_unit_id`**。它是 `sys_user` 上的用户属性（由
`sys_business_unit_member.is_primary` 投影而来），与本 ADR 的记录戳是不同对象上的
不同概念；同名会造成难以察觉的语义混淆。

## 后果

**正面**

- 部门/法人归属成为**结构事实**：报表可直接按列聚合，审计可直接回答"这条记录属于
  哪个组织单元"，不再依赖"它的所有者现在在哪"；
- **归属漂移消除**：所有者调动不再改变单据的组织归属（`pinned`），而确需跟随的
  对象仍可声明 `follow_owner`——两种业务语义都能表达；
- **谓词大幅缩短**：层级档位从 `owner_id IN (数千用户)` 变为
  `owning_business_unit_id IN (几十个 BU)`，并可退役 owner 集合的展开与缓存；
- **无所有者的数据获得归属**：`ownership: 'business_unit'` 覆盖库存、台账这类对象；
- 为公司轴（`organization_id` 过滤）留出同形位置，无需再改一次契约。

**负面 / 成本**

- **D6 是破坏性契约变更**，必须与企业版层级解析器同步发布；
- **迁移有真实工作量**：回填作业 + 启用门 + 无法推导行的人工处理；
- 新增一个对象级声明（`owningBusinessUnit`）与一档 `ownership` 值，元数据面变宽；
- D7 豁免清单需长期维护，遗漏的故障形态（子公司看不到集团主数据）在测试里不显眼，
  需要专门的 conformance 用例守住。

> **注记（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）。**
> 这一节是照上文 D1 至 D9 的原文写的。下面六句按同日注记读，原文不改：
>
> - 「部门/法人归属成为**结构事实**」：在 `ownership: 'user'` 的对象上，这一列写的是公司，不是部门（D1 下的
>   注记）。
> - 「确需跟随的对象仍可声明 `follow_owner`——两种业务语义都能表达」：三种策略都不采用，所有对象是同一种行为
>   （D2 下的注记）。同一条的前半句说所有者调动不再改变归属，这与裁决一致，裁决的说法是
>   "it does not change by itself"。
> - 「层级档位从 `owner_id IN (数千用户)` 变为 `owning_business_unit_id IN (几十个 BU)`」：D6 没有裁定。这一列
>   写的是公司以后，照这句话实现会得到什么，见 D6 下的注记。
> - 「回填作业 + 启用门 + 无法推导行的人工处理」：启用门按 D8 下的注记读。
> - 「新增一个对象级声明（`owningBusinessUnit`）」：不采用（D2 下的注记）。
> - 「D7 豁免清单需长期维护」，以及为它准备的 conformance 用例：清单不采用，改由规则 3、6 回答（D7 下的注记）。

## 落地状态（2026-08-05，scoped 接受时）

被接受的 D1/D3 是**协议决定**，其运行时执行分两步落地，本轮只完成第一步：

| 面 | 本轮（#4611） | 后续 |
|---|---|---|
| 规范名 `owning_business_unit_id` | ✅ 已登记为 `SystemFieldName.OWNING_BUSINESS_UNIT_ID`，标注 **open-core 暂不注入**，并进入公开表单 server-managed 拒收名单（防御纵深，匿名面永不可由客户端提供） | —— |
| `ownership: 'business_unit'` 枚举档 | ❌ **本轮不加**。`packages/objectql/src/registry.ts` 的 `wantOwner` 是**排除式**判定（只排除 `org` / `none`），此时加入枚举会让该档照常注入 `owner_id`，与 D1 表格相反 —— 属 ADR-0049 所禁止的「声明而不执行」 | #5678（须与 #5677 同 PR 或严格后置） |
| 列注入（`wantOwner` 翻为正面清单 + 列） | ❌ 未实现 | #5677（engine-core 车道） |
| 盖章策略（D2）/ D3 校验 / D4 守卫 / D8 迁移 | ❌ 未实现，且 D2 默认值等四项**尚未裁定** | 各自单独评审后再开单 |

即：**协议已接受，执行待实现**；在注入落地前，`ownership: 'business_unit'` 会被 Zod
以「合法值为 user / org / none」响亮拒绝，这是**正确**行为，不得「顺手补全」。

> **注记（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）。**
> 上表最后一行说「D2 默认值等四项尚未裁定」。这四项已由集团版裁决回答，见 D2、D4、D5、D8 下的同日注记。
> 本注记只记录裁决，不实现其中任何一项：盖章、守卫、回填和公司隔离各由专题的子卡落地。上表是 2026-08-05
> 的状态，本注记不更新它的其余各行。

## 未决问题

**已裁定**

- ~~2. **`ownership: 'business_unit'` 是否值得新增**~~ —— **是**（#4611 维护者 2026-08-05
  裁定选 1）。ERP 场景（库存、台账、部门预算）有真实需求，且 promotion 的可校验后置条件
  依赖它。

**仍待评审（合并本 ADR 不视为通过）**

1. **D5 的偏离**：法人归属做成解析规则而非物化列，是否接受？（上游表述为"盖章时
   物化"。）若坚持物化，需先决定多态外键 vs 两个可空列。
2. **`pinned` 作为默认值**是否正确——平台既有对象以 CRM 形态居多，默认 `pinned`
   会与它们的直觉相反；但对新建的 ERP 类对象，默认 `follow_owner` 更危险。
3. **D8 启用门的粒度**：按对象启用，还是按部署一次性启用？前者迁移更平滑，后者
   语义更简单。
4. **是否需要独立的权限位**（如 `allowChangeOwningUnit`）而不是复用 `allowTransfer`。

> **注记（2026-12-23，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)，裁决记录
> [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452) 与
> [`7994842944`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7994842944)）。**
> 上面四条都已有裁决。答案写在各自决策下的同日注记里，这里只列去处：
>
> 1. **D5 的偏离**：归属本身写到公司一级，签约公司是单据上自己的一栏，平台不新增第二个物化列。见 D1、D5
>    下的注记。
> 2. **`pinned` 作为默认值**：三种策略都不采用，归属不会自己变，所以没有默认值可选。见 D2 下的注记。
> 3. **D8 启用门的粒度**：既不按对象，也不按部署，按公司逐家隔离。见 D8 下的注记。
> 4. **独立的权限位**：不加，复用移交权限，并要求两家公司都管得到。见 D4 下的注记。
>
> 这份裁决没有回答的有两处，都不在上面四条里：D6（见 D6 下的注记），以及 `ownership: 'business_unit'` 这一档
> 写到哪一级（见 D1 下的注记）。
