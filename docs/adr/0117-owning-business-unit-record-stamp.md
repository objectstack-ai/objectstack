# ADR-0117: 记录级业务单元归属（owning business unit）

**Status**: **Accepted (D1/D3 scoped)**（2026-08-05）—— 仅 **D1**（`ownership` 新增
  `business_unit` 一档与 `owning_business_unit_id` 记录戳的命名与语义）与 **D3**
  （`record.organization_id == sys_business_unit(owning_business_unit_id).organization_id`
  不变量）进入协议。**D5、D2 的默认盖章策略、D8 的启用门粒度、D4 的权限位选择仍为
  Proposed**，见文末「未决问题」——合并本 ADR **不**构成对这四项的裁定，它们需各自单独评审。
  · **修订**（2026-12-24，#44503）—— D1：没有 `owner_id` 的三档不能与 `private` 同用，见 D1 末尾的说明。
- **日期**: 2026-07-31（提案）/ 2026-08-05（scoped 接受）
- **裁定依据**: #4611（ADR-0105 D13 的「scoping field」无元数据落点）维护者 2026-08-05
  选 1 —— 加速 ADR-0117，使 promotion 获得可校验的后置条件。该裁定回答了本 ADR 未决问题
  第 2 条（这一档值得新增），其余四条未被触及。
- **修订**（2026-12-24，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）: 维护者 2026-12-24 在决策卡上选了「先做归属，隔离等客户答复」，专题的阶段 1
  （每条记录写明归属公司）开工。现行规则是裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417)，更早的记录只在它没有另说的地方有效。本次只加同日的注记，
  原文不改；两处不一致时以注记为准。规则 1 在 D1 下，规则 2、3 在 D2 下，规则 4 在 D5 下，规则 5 在 D6 下，各写一次。
  上面 Status 列为 Proposed 的四项见文末「未决问题」的注记。公司隔离（专题的阶段 2）没有裁定，见 D6 下的注记。
- **修订**（2026-12-25，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）: 维护者 2026-12-25 定了三件事：公司写进新列 `owning_company_id`；平台不再自动创建
  `owning_business_unit_id`；专题 [#44845](https://github.com/objectstack-ai/objectstack/issues/44845) 的第三步加一种共享方式。本次只加注记，与原文或 2026-12-24 的注记不一致时以本次为准。
  裁定 1、2 和一条**提议**（退役 `ownership: 'business_unit'`；不是裁定，批准带这些注记的 PR 才算批准）在 D1 下，裁定 3 在 D6 下。
- **修订**（2026-12-27，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）: 上一条的提议已批准（带它的 [#45753](https://github.com/objectstack-ai/objectstack/pull/45753) 由 os-zhuang 于 2026-12-27 合并）并落地：`ownership: 'business_unit'` 退役，不能再写。
  本次只加注记，在 D1、「落地状态」和「未决问题」下；与原文或此前的注记不一致时以本次为准。
- **修订**（2026-12-27，[#44085](https://github.com/objectstack-ai/objectstack/issues/44085)）: 维护者 2026-12-25 在决策卡上选了「只比同一家公司」，规则 4 不再比上级公司。
  本次只在 D5 下加一条注记，与原文或此前的注记不一致时以本次为准。第三个值的写法和其余做法是**提议**（不是裁定，批准带这条注记的 PR 才算批准），
  写在 [ADR-0120](./0120-unique-scope-vocabulary-and-null-safe-tenant-uniqueness.md) D1 下同日的修订里。
- **修订**（2026-12-27，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）: 维护者 2026-12-27 定了三次，前两次在决策卡上，第三次用文字。第一次选「两样都进社区版」（裁决记录
  [`8115276143`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8115276143)）：公司之间要分开；这件事和「上级看下级」的三档范围都在社区版；官方发布的社区版一个组织只能有一家公司，第二家起要企业版许可。
  它代替裁决记录 `8035626417` 里「隔离等客户答复」一句，那份记录的其余规则照旧；也代替 D9 对隔离和层级的版本划分。第二次（裁决记录
  [`8116223788`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8116223788)）把导出、移交、还原和回收站管理「按公司算」留到以后。
  第三次（裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706)）换了分开的做法，原话：「如果换一种方式，改为在对象或者权限集上申明共享给本公司呢」。平台不加公司边界，没有组织开关，新建公司时也没有预览；对象的默认范围在「谁能看」「谁能改」上各多一个「本公司」，
  权限集的范围多一档 `company`；分阶段做，第一阶段是核心功能。
  它代替 `8115276143` 的第 1 条（平台加公司边界）和第 4 条的第一点（一个组织一个开关），以及 `8116223788` 的第 3 条（开关什么时候自己打开）。`8115276143` 第 4 条的第三、四点（共用客户上的单据）
  结果照旧，由应用自己的声明做到，平台不另立规则（D7 下）。
  照旧的：三档范围在社区版；谁看得到什么不看许可；官方社区版一个组织一家公司；那四项权限按公司算留到以后（[#46191](https://github.com/objectstack-ai/objectstack/issues/46191)）。
  本次只加同日的注记，与原文或此前的注记不一致时以本次为准。`8115276143` 的四条在注记里叫规则 6 至 9：规则 6 和代替它的做法在 D6 下，规则 7、8 在 D9 下，规则 9 分在 D6、D7、D8 下。
  Status 里列为 Proposed 的「D8 的启用门粒度」不再需要答案（D8 下）。方案的另一半写在同日
  [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md) D3.1 下和
  [ADR-0057](./0057-erp-authorization-core-business-units-and-scope-depth.md) D1 下的注记里；[ADR-0090](./0090-permission-model-v2-concept-convergence.md) D4 和
  [ADR-0111](./0111-record-share-management-authority-and-verb-boundary.md) D1 下各有一条同日的注记，指到这里和 ADR-0168。
  注记里立规则的每一句是三种之一（D6 下同日的注记）：裁决记录的内容、**读法**、**提议**。提议不是裁定；三种都要等带这些注记的 PR 得到批准。
  这些规则都还没有落地，各在哪个阶段、由哪张卡落地见「落地状态」下同日的注记。
- **修订**（2026-12-29，[#46240](https://github.com/objectstack-ai/objectstack/issues/46240)）: 2026-12-27 各条注记里的**读法**和**提议**已随带它们的 [#46192](https://github.com/objectstack-ai/objectstack/pull/46192) 批准。它的正文写明
  「Approving this pull request approves all three」，并把新建和转公司时的公司限制列为第 7、8 条提议；os-zhuang 于 2026-12-27 17:05Z 把它放进合并队列，17:30Z 合并
  （评论 [`8150634657`](https://github.com/objectstack-ai/objectstack/pull/46393#issuecomment-8150634657)、[`8126280793`](https://github.com/objectstack-ai/objectstack/issues/46272#issuecomment-8126280793) 照此读）。这是随 PR 的批准，不是维护者用文字作的裁定。
  所以 D2、D4 下同日注记和「落地状态」表里的「还没有答复」，D6 下标**提议**的各段，和各处「批准带这条注记的 PR 才算批准」，都读作已批准。
  照旧没有答复的：回款计划和开票申请要不要也不跟随客户（D7 下，hotcrm#3069）。本次只加注记：D2 下一句，「落地状态」下写哪些规则已经落地；原文和此前的注记不改。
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

> **注记（2026-12-24，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：这一列写什么。** 用词：「归属」和引文里的 the mark 都指 `owning_business_unit_id`；
> 「公司」指 `kind` 为 `company` 的业务单元；「专题 D1」指专题卡上的决策，与本 ADR 的 D1 至 D10 不是一回事。标「seat's」的是
> 写裁决记录的席位从维护者的回答推出来的，维护者可以更正（裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417)）；标「读法」的是本注记自己的推断。
>
> **规则 1**（裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417)）：
>
> > **What the mark is.** The nearest unit of kind company at or above the unit the walk starts from. A top unit
> > that has a company below it is never returned (7999258387). The mark names a company or it is empty. No code path
> > writes the top unit, and there is no "group" value.
>
> - 写的是公司，不是部门：张三的主部门在华东下面，他建的记录归「华东」。公司下面还有公司时，取最近的一家。
> - 树顶下面有公司时，树顶就是集团，类型设成 `company` 也不写进归属；整棵树只有树顶一家公司时，它是普通公司，照常写入
>   （裁决记录 [`7999258387`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7999258387)）。引文里「No code path writes the top unit」说的是前一种（读法，与 [#44081](https://github.com/objectstack-ai/objectstack/issues/44081) 的卡一致）：
>   界面、接口或导入行写入它，或者写入不是公司的单元，都被拒绝（#44081、[#44082](https://github.com/objectstack-ai/objectstack/issues/44082)）。
> - 把单元的类型改成或改掉 `company`，或者在类型为 `company` 的树顶下建第一家公司，都先出预览：哪些记录和人换了公司。
>   后一种情况下，已经写着树顶的归属从此指向一个不算公司的单元，可以在预览里转走（[#44086](https://github.com/objectstack-ai/objectstack/issues/44086)）。
> - `ownership: 'business_unit'` 的对象写到哪一级没有裁定，留到第一个真实用例（裁决记录 [`7998156414`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7998156414)）。
>
> **建模规则**（裁决记录 [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452) 的第 9 条）：
>
> > Modelling rule: the top node is a summary node that does no business; a group head office that signs contracts is
> > its own company under it; an office that is not a legal entity is a department.
>
> 专题卡把「公司」写作要分开管理的单元，不一定是法人。

> **注记（2026-12-25，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）：公司写进新列，旧列平台不再加。** 用词：「旧列」是 `owning_business_unit_id`，「新列」是
> `owning_company_id`，「单元」是业务单元（部门和公司都是单元）；「读法」同上一条注记，是本注记自己的推断。
>
> - **裁定 1，公司写进新列。** 维护者 2026-12-25 16:02Z 在决策卡上选了「新加 owning_company_id」（记录 [`8071071746`](https://github.com/objectstack-ai/objectstack/issues/44081#issuecomment-8071071746)、
>   [`8071074063`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8071074063)），由 [#45633](https://github.com/objectstack-ai/objectstack/pull/45633) 落地，对象上的键叫 `owningCompany.inheritFrom`。2026-12-24 注记里的「归属」和 the mark 改指新列。
>   新列只加在 `ownership: 'user'` 的对象上；应用自己声明同名字段被拒绝、写入的值不是公司返回 400，这两条只管新列。
> - **裁定 2，平台不再加旧列。** 维护者 16:14Z：「平台不再自动创建这个字段。」此前 16:07Z：「记录留在老部门好像没必要」（裁决记录
>   [`8070841443`](https://github.com/objectstack-ai/objectstack/issues/45641#issuecomment-8070841443)；后一句引在决策卡的正文里）。任何对象都不再加，`ownership: 'business_unit'` 的也一样。记录属于哪个部门，
>   看负责人现在在哪个部门，平台不另存一份。应用要在记录上记一个单元，就自己声明字段，可以沿用旧列的名字（读法，记录
>   [`8071071746`](https://github.com/objectstack-ai/objectstack/issues/44081#issuecomment-8071071746)），平台不往里写值。
> - 生效：旧列从 17.0.0 起就有，平台里没有代码写过或读过它。19.0.0 已发布，摘掉它随以后的版本，是 #45641 下排在 #45633 之后的
>   单独工作，此前照旧；库里已有的列和值不删。之后上面的表只剩 `user` 一行有 `owner_id` 和 `owning_company_id`，另外三行都没有。
>   摘掉旧列不解除规则 `security-private-no-readable-owner`（[#44129](https://github.com/objectstack-ai/objectstack/pull/44129)：对象同时写了 `sharingModel: 'private'` 和
>   `ownership: 'business_unit'`，保存和发布被拒绝，已存的在启动时被点名），
>   平台答「给不给这个对象 `owner_id`」（`resolveInjectedSystemColumns(...).owner`）时，对 `'business_unit'` 仍答「不给」；
>   这个值以后留不留都如此（由负责安全的席位提出，记录 [`8071501816`](https://github.com/objectstack-ai/objectstack/pull/41231#issuecomment-8071501816)）。
>
> **提议，不是裁定：退役 `ownership: 'business_unit'` 这个值（以后不能再写）。** 维护者批准带这条注记的 PR 即批准，否则删去本段。
> 理由：没有旧列，它和 `'org'` 是一回事（记录没有负责人，平台不加列）；objectstack、cloud、hotcrm 和文档站里只有平台的测试用它。
>
> - 条件，由负责安全的席位提出，必须守住（记录 [`8071501816`](https://github.com/objectstack-ai/objectstack/pull/41231#issuecomment-8071501816)）：对象同时写了 `sharingModel: 'private'`（只有负责人和被共享到的
>   人能读）和这个值，今天保存和发布被拒绝，已存的在启动时被点名（规则 `security-private-no-readable-owner`，[#44129](https://github.com/objectstack-ai/objectstack/pull/44129)）；
>   退役以后照旧，平台不自己把它当成 `'org'`。
> - 做法：升级时逐个对象问规则的判断（`packages/spec/src/data/private-object-owner.ts#isPrivateObjectWithoutReadableOwner`）。
>   - 答「否」的改写成 `'org'`（[ADR-0087](./0087-metadata-protocol-upgrade-contract.md) 的「转换」：加载旧写法时自动改成新写法，并给出提示）；应用的对象里，就是共享模型
>     写明为 `private` 以外三种之一的。改写前后谁能读写记录不变：除了旧列，代码里这两个值只差这条规则和两处提示文字。
>   - 答「是」的不改写，只提示要人来改，照旧被拒绝、被点名：写明 `private` 的，和应用的对象没写或写错共享模型的；
>     平台的对象写错的也答「是」，逐个问规则时一并算上。一律改写的话，其中自己声明了 `owner_id` 字段的对象就不再被这条规则拒绝，
>     没有人选过这个结果。
>   - 规则靠两样：平台答「给不给这个对象 `owner_id`」（`resolveInjectedSystemColumns(...).owner`），和它自己认这个值的一句判断。
>     退役以后，前者对 `'business_unit'` 仍答「不给」，后者和 #44129 的测试都保留，已存的这类对象照常加载。

> **注记（2026-12-27，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）：`ownership: 'business_unit'` 已退役。** 上面的提议随 [#45753](https://github.com/objectstack-ai/objectstack/pull/45753) 批准，按它的条件和做法落地。
> D1 的表只剩 `user`、`org`、`none` 三行；本 ADR 里把 `business_unit` 当作可写的一档的地方，都以本注记为准。
>
> - 写这个值，解析时就被拒绝，草稿也一样；拒绝的文字说怎样改（`packages/spec/src/data/object.zod.ts`）。
> - 已存的和已安装的对象，升级时逐个问 `isPrivateObjectWithoutReadableOwner`：答「否」的读成 `'org'`；答「是」的不改写，照旧加载，启动时被点名，下一次保存和发布被拒绝，
>   直到作者改掉（转换 `object-ownership-business-unit-to-org`，迁移条目 `object-ownership-business-unit-retired`）。
> - 比提议多一个例外，由负责安全的席位提出（记录 [`8130367555`](https://github.com/objectstack-ai/objectstack/pull/46373#issuecomment-8130367555)）：自己声明了 `owner_id` 字段的对象，答「否」也不改写，照旧加载，留给作者决定。
>   启动时只点名答「是」的。
> - **做法**：上面「已存的这类对象照常加载」一句没有说用什么做法。值一旦离开枚举，一个没有改写的对象会让整个应用包加载失败，所以把这个值的拒绝放进
>   `AT_REST_TOLERATED_RULES`（`packages/spec/src/automation/at-rest-tolerance.ts`）：只在加载已存的内容时放行，并报告一条。问题记在
>   [`8128476848`](https://github.com/objectstack-ai/objectstack/issues/45641#issuecomment-8128476848)；本专题的维护者 2026-12-28 07:26Z 选了「继续加载，只提醒」（记录
>   [`8142856587`](https://github.com/objectstack-ai/objectstack/issues/45641#issuecomment-8142856587)），随 os-zhuang 批准带本注记的 PR 生效。
> - 对象要记下记录属于哪个单元，自己声明一个指向 `sys_business_unit` 的字段（2026-12-25 注记的裁定 2）。

> **注记（2026-12-27，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：新建单元时没有预览。** 2026-12-24 注记的第三点说，在类型为 `company` 的树顶下建第一家公司也先出预览。这一半不做。
> 维护者 2026-12-27 13:40Z 的原话（裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706)）：「建第二家也不需要预览吧？而且这么多对象如何预览呢？肯定要用脚本迁移的」。
>
> - 改已有单元的类型或上级，预览照旧（[#44086](https://github.com/objectstack-ai/objectstack/issues/44086)；维护者同日 10:08Z 同意了它的图，记录
>   [`8117662358`](https://github.com/objectstack-ai/objectstack/issues/44086#issuecomment-8117662358)）。新建单元时不问，不管它是什么类型。
> - 代替它的不是新功能。旧记录的公司用已合并的脚本标（D8 下同日的注记）；已经写着树顶的记录，用转公司（D4）转到一家公司。
> - **提议**：指南写一句提醒。原来那家公司以后还要当一家公司用，就不要直接在它下面建公司：先在它上面建一个集团单元，再建和它并列的公司。直接建在下面，
>   它按规则 1 成了集团（`packages/core/src/owning-company.ts`），写着它的记录从此每一家公司都算本公司的（D6 下同日的注记）。

`managedBy` 平台表与 `sys_` 命名空间照现有规则跳过注入。

> **修订（2026-12-24，维护者 2026-12-23T23:57Z 裁决「默认看不到，要写规则才开放」，#44503）**：
> 没有 `owner_id` 的三档（`business_unit`、`org`、`none`）不能与 `sharingModel: 'private'` 同用，
> 发布时拒绝；外部成员只有凭行规则才能读写这些对象的记录（ADR-0090 D11）。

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

> **注记（2026-12-24，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：新记录归哪家，以后变不变。** 上文的策略表、默认值来源和 `required` 由规则 2、3 代替。
>
> **规则 2**（裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417)）：
>
> > **Which company a new record gets.** The first line that gives an answer wins; the mark is read once, at insert:
> > 1. the company chosen on purpose: the field at create, the company column of an import row, the company an
> >    integration is configured for, the seed's own value;
> > 2. the object declares its source documents: the first declared lookup that is filled and whose record has a mark.
> >    For such an object line 3 is skipped;
> > 3. a master-detail child that declares nothing: its master's mark;
> > 4. a system write with none of these: the mark of the record that triggered it;
> > 5. the company of the record's owner at insert; with no owner, of the acting person;
> > 6. empty, and the record shows in the unmarked list.
>
> **规则 3**（裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417)；引文里的 row 1-5 是转公司，见 D4 下的注记）：
>
> > **The mark does not move by itself.** Not when the owner, the master or the source document changes. Only the move
> > of row 1-5 changes it.
>
> - 第 1 行代替上文的 ①。裁决记录只对转公司要求移交权限，没有给新建时的选择加条件，① 的「且通过 D4 守卫」不再适用（读法）。
>   界面上新建时可以从全部公司里选，默认是规则 2 的结果；规则 2 找不到公司时界面要求选一家，接口留空；没有公司的组织
>   看不到这个字段（seat's，[#44086](https://github.com/objectstack-ai/objectstack/issues/44086)）。
> - 第 3、4 行：主记录或触发记录没有归属时，这一行没有答案，往下看（对「The first line that gives an answer wins」的读法）。
> - 第 5 行代替上文的 ②：从负责人（没有负责人时是操作人）的主部门往上找，写入找到的公司，不是主部门本身（[#44081](https://github.com/objectstack-ai/objectstack/issues/44081)）。
> - 界面和接口的新建由 #44081 落地；流程、导入、对接和种子数据这些写入入口，连同第 4 行，由 [#44082](https://github.com/objectstack-ai/objectstack/issues/44082) 落地。
>
> 第 2 行的来源单据在对象上声明。这是新键，由 #44081 连同它的第一个读者一起落地（[ADR-0049](./0049-no-unenforced-security-properties.md)）：
>
> ```ts
> owningBusinessUnit: { inheritFrom: ['crm_sales_order', 'crm_contract'] }
> ```
>
> 列表里是本对象查找字段的名字，按顺序逐个看；名字不是本对象的单值查找字段，构建失败。查找字段可以来自对象扩展，
> 所以扩展也可以往列表里加。提出过的 `default` 键不加（裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417)）。上文的两个键不采用：
>
> - **`owningBusinessUnit.policy`**：规则 3 对所有对象是同一种行为。理由在分析 [`7989768321`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7989768321) 的 1b：`follow_owner`
>   让客户跟着调走的销售换公司，正是集团客户要停掉的；`pinned` 写错了不能改；剩下一种行为，不需要键。
> - **`owningBusinessUnit.required`**：第 6 行对所有对象都是留空并进「没有归属」清单（[#44089](https://github.com/objectstack-ai/objectstack/issues/44089)），没有「拒绝插入」这一支（读法）。
>
> 例子（来源单据按 HotCRM 的声明，seat's，由 [hotcrm#3067](https://github.com/objectstack-ai/hotcrm/issues/3067) 落地）：「甲集团」是华东的张三建的，归华东，用一条共享规则给各公司使用。
>
> | 记录 | 归属 | 依据 |
> |---|---|---|
> | 张三给甲集团建的报价 | 华东 | 报价声明了来源单据（商机），不看主记录：填了商机就跟商机的归属（第 2 行），否则取负责人的公司（第 5 行） |
> | 华南的小陈给甲集团建的报价 | 华南 | 同上。跟主记录就会记到华东头上，这是声明了来源单据的对象跳过第 3 行的原因（seat's） |
> | 总部会计给华南的订单开的发票 | 华南 | 发票声明的来源单据里填了订单（第 2 行），不看开票的人在哪家公司 |
> | 小陈给甲集团加的联系人 | 华东 | 联系人没有声明来源单据，跟主记录（第 3 行） |
> | 张三调到华南以后，他原来的客户 | 华东 | 归属不会自己变（规则 3） |

> **注记（2026-12-25，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）。** 规则 2、3 管的是新列，上面声明里的 `owningBusinessUnit` 现在写作 `owningCompany`。
> 原文的三种策略本来也管部门；部门平台不存，跟着负责人走（裁定 2），没有策略可选。

> **注记（2026-12-27，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：新建时能选哪家公司。** **提议**：新建时点名的公司，只能是这个人够得到的公司。维护者看过说明，还没有答复（裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706) 的「Not decided」）。
> 组织里算数的公司不到两家时没有可比的，照 2026-12-24 的注记。下面各点也是**提议**，批准带这条注记的 PR 才算批准：
>
> - 「够得到的公司」按对象算：这个人自己的公司（D6 下同日的注记）；加上他在这个对象上写范围是 `company` 的岗位的公司；在这个对象上有 `org` 写范围或修改全部的，是每一家。
> - 规则 2 第 1 行里人在界面或接口上选的公司按这一条判断；导入行里的公司列按导入的人算，动作里由人启动的新建按启动的人算。选了别的，写入被拒绝，先于任何唯一性判断。
> - 规则 2 找不到公司、这个人又没有公司时，界面不要求选：记录不写公司，等人分配（裁决记录 [`7999258387`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7999258387)：「归属留空等分配」），界面写明这一点。
> - 为对接配置的公司、种子数据自己的值和系统写入不受这一条限制。
> - 这一条只管点名的公司，不代替今天的规则：新建时把负责人写成别人，照旧要移交权限
>   （`packages/plugins/plugin-security/src/security-plugin-authz-middleware.ts`）。这样建的记录没有点名公司时，公司照规则 2 定，这一条不管。

> **注记（2026-12-29，[#46240](https://github.com/objectstack-ai/objectstack/issues/46240)）。** 上一条注记已批准并落地（文首同日的修订，[#46513](https://github.com/objectstack-ai/objectstack/pull/46513)）。它的第三点按落地的代码读：
> 自己没有公司、但在这个对象上有写入范围是 `company` 的岗位够得到几家公司的人，界面请他选一家；写入范围是 `org` 或有「修改全部」的人，哪一家都可以选，界面不要求选；
> 自己没有公司、也没有这样的岗位的人，界面照那一点不要求选
> （`packages/rest/src/move-company-routes.ts#formHintsOf`、`ui/packages/plugin-form/src/formCompanyField.tsx#needsChoice`）。不点名公司的新建照旧由平台按规则 2 定。

### D3 不变量：`org_id` 由 BU 链推导

**`record.organization_id == sys_business_unit(owning_business_unit_id).organization_id`**

盖章中间件在服务端推导并校验；客户端传入的值一律被覆盖而非采信（与
`organization_id` 现有的权威盖章纪律一致）。两个戳因此不可能互相矛盾，也不存在
"把记录塞进别的公司"的写入路径。

> **注记（2026-12-25，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）：这条等式没有代码在用。** 等式写的是旧列，旧列没有代码写，也没有代码校验它。[#4611](https://github.com/objectstack-ai/objectstack/issues/4611)
> 要它做「升格」（[ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md) D13：把一棵单元子树变成独立的组织）的后置条件，即做完后的核对条件；升格工具没有做，cloud 仓库跟踪它的
> [cloud#874](https://github.com/objectstack-ai/cloud/issues/874) 在 2026-09-27 按不做关闭。所以摘掉旧列时没有东西要顶替；以后做升格时凭什么认定记录属于哪棵子树，没有裁定。
> 新列上同样的保证由 #45633 在写入时做到：只在写入所在的组织里找公司，别的组织的单元按不存在处理（读法）。

### D4 写入守卫：归属变更是转移类操作

- 改动 `owning_business_unit_id` 复用 **`allowTransfer`**（或 `modifyAllRecords`）
  ——语义上与改 `owner_id` 同类：都是重新指派记录归属；
- 且**目标 BU 必须落在调用方的写作用域内**，否则拒绝。这防止"把记录推到自己看不见
  的地方"或"从别人手里拉过来"两种越权形态；
- `pinned` 策略下，即便持有 `allowTransfer` 也不允许改（策略优先于权限位）。

> **注记（2026-12-24，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：谁能转公司。** 专题 D4，裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417)：
>
> > **D4 in stage 1:** the transfer permission on the record is what a move needs; any company can be the target.
> > "Reaches both companies" comes with stage 2.
>
> - 上文第一条成立：沿用改负责人用的移交权限，不新增权限位。
> - 上文第二条（目标在调用方的写作用域内）阶段 1 不采用：任何公司都可以是目标。阶段 1 不计算谁管得到哪家公司（规则 5）。
> - 上文第三条随 `pinned` 一起不采用（D2 下的注记）。
> - 读法：「任何公司」是记录所在组织里的任何公司，D3 没有改；D3 末句的「把记录塞进别的公司」说的是别的组织，不是转公司。
> - 转公司只改点名的记录，它下面的明细不跟着变（规则 3）；预览说明有多少条明细留在原公司，并可以把归属相同的一起转。
>   给没有归属的记录分配公司也是转公司（[#44089](https://github.com/objectstack-ai/objectstack/issues/44089)）。单条、批量、预览和历史由 [#44086](https://github.com/objectstack-ai/objectstack/issues/44086) 落地。

> **注记（2026-12-25，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）。** 转公司改的是新列。应用自己声明的单元字段是普通字段，D4 不管（读法）。

> **注记（2026-12-27，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）。** 2026-12-24 引文的末句「"Reaches both companies" comes with stage 2」说，转公司要两家都够得到，随阶段 2 来。新建和转公司的限制，维护者这一次还没有答复，所以整条是**提议**：
> 转公司除了移交权限，还要记录现在的公司和目标公司都是这个人够得到的公司（D2 下同日的注记）。组织里算数的公司不到两家时照 2026-12-24 的注记。
> 下面是**提议**，不是裁定，批准带这条注记的 PR 才算批准：
>
> - 这个人还要改得了这条记录。
> - 没有写公司的记录没有「现在的公司」：改得了它、目标公司够得到，就可以给它分配公司。
> - 写着集团的记录：要在这个对象上有 `org` 写范围或修改全部，或者站在集团树顶；目标公司照旧要够得到。

### D5 法人归属：解析规则，不新增列 ⚠️ *偏离父 ADR，需评审*

"这条记录属于哪个法人"的答案由部署形态决定：法人建成组织时是 `organization_id`；
法人建成 `kind='company'` 的 BU 节点时，是 `owning_business_unit_id` 沿树向上最近的
company 祖先。本 ADR **提供框架侧解析helper，不新增物化列**。

理由：物化列若要同时指向组织行与 BU 行，只能做成多态外键，代价大于收益；而两种
部署形态下答案都可由既有两个戳解析得出。**这偏离了上游"盖章时物化"的表述**，
若报表性能实测需要，可后续按 `primary_business_unit_id` 的先例增加去规范化投影列。
提交评审确认。

> **注记（2026-12-24，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：归属公司和签约公司。** 专题 D5，裁决记录 [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452)，由 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417) 确认用于阶段 1：
>
> > Keep. Seller company is its own field, defaulted from the mark; the company profile lives on the platform.
>
> - 「这条记录归哪家公司」读归属。公司在写入时就写进这一列（规则 1），读取时不用再沿树向上找；上文留待评审的那一点
>   （做成解析规则而不物化）不再需要评审（读法）。
> - 「这张单据由哪家公司签」读单据自己的卖方公司字段。它是应用加在单据上的字段（HotCRM：[hotcrm#3050](https://github.com/objectstack-ai/hotcrm/issues/3050)、[hotcrm#3066](https://github.com/objectstack-ai/hotcrm/issues/3066)），
>   默认取归属，可以与归属不同，不影响任何人的权限。
>
> **规则 4，公司内唯一**（裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417)）：
>
> > **Uniqueness "in company"** compares records by their own marks: the record's company and the companies above it. It
> > does not read the writer's company.
>
> 例：华东和华南的 ERP 各有一张 INV-001，两张发票都能存；华东已有的值，华东下面的苏州公司不能再用。这是字段和声明索引的
> 唯一范围里 `global`、`organization` 之外的第三个值。[ADR-0120](./0120-unique-scope-vocabulary-and-null-safe-tenant-uniqueness.md)
> 写着「Deliberately no third word」，它否决的 `'company'` 由租户姿态决定含义，这里比较的是记录自己的归属，不是同一件事
> （读法）。第三个值叫什么、ADR-0120 怎样随之修订，都不在本注记里定，由 [#44085](https://github.com/objectstack-ai/objectstack/issues/44085) 提出。
> 没有归属的记录怎样比较、以后补上归属时
> 怎样处理，由 [#44085](https://github.com/objectstack-ai/objectstack/issues/44085) 的 PR 写明。

> **注记（2026-12-25，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）。** 标题里的「不新增列」不再成立：公司有了自己的列（裁定 1），不从旧列沿树向上找。

> **注记（2026-12-27，[#44085](https://github.com/objectstack-ai/objectstack/issues/44085)）：规则 4 只比同一家公司。** 维护者 2026-12-25 在决策卡上选了「只比同一家公司」（裁决记录
> [`8057218844`](https://github.com/objectstack-ai/objectstack/issues/44085#issuecomment-8057218844)）。规则 4 引文里的「and the companies above it」作废：
> 记录只和同一家公司的记录比，仍然不看写入的人在哪家公司。上面例子的后半句改为：华东已有的值，华东下面的苏州公司也可以用，华东自己不能再用。
>
> 以下是**提议**，不是裁定，批准带这条注记的 PR 才算批准，写在
> [ADR-0120](./0120-unique-scope-vocabulary-and-null-safe-tenant-uniqueness.md) D1 下 2026-12-27 的修订里：
> 第三个值写作 `'company'`；没有归属的记录算作一组，彼此不能重复；转公司或补归属时撞号，只拒绝撞号的那一条。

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

> **注记（2026-12-24，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：归属不参与权限。**
>
> **规则 5**（裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417)）：
>
> > **The mark opens and closes nothing.** Stage 1 computes nobody's reach and no permission reads the mark.
>
> - 谁能看什么和今天一样，层级深度档位仍从所有者推导；界面和文档写明现在只记录、不隔离（专题卡）。
> - D6 没有进入协议（见 Status），阶段 1 也不实现。它起草时这一列写的是所有者的主 BU（D2 原文的 ②）。现在这一列写公司：
>   一个在部门里的人，`unit` 档位给出的是他的部门，照原文编译出的条件对不上写着公司的记录（读法）。
> - **公司隔离（专题的阶段 2）没有裁定**，等客户在 [hotcrm#3062](https://github.com/objectstack-ai/hotcrm/issues/3062) 上的答复；专题的 D2、D1 的「查看全部」一句和 D3 的隔离一半属于它。
> - **与 [ADR-0169](./0169-record-relative-sharing-recipient-names-a-unit-team-or-position.md) 的接口**：ADR-0169 D1 在没有代码写这一列时，按名字拒绝把它用作共享规则的接收方，并写着
>   「The refusal is lifted by the PR that lands the stamp」。卡 [#44071](https://github.com/objectstack-ai/objectstack/issues/44071) 把两件事分开：#44081 开始写入，解除属于 [#44845](https://github.com/objectstack-ai/objectstack/issues/44845)。
>   照此，写入归属的各张卡都不解除这条拒绝，ADR-0169 D1 要解除它的 PR 做的四件事留给 #44845（读法）；ADR-0169 那一句
>   没有随本注记修改。

> **注记（2026-12-25，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)、专题 [#44845](https://github.com/objectstack-ai/objectstack/issues/44845)）：部门怎样参与权限。** `field: 'owning_business_unit_id'` 那一支按旧列过滤，
> 旧列平台不再有。D6 本来也没有实现，层级深度档位仍从负责人推导；这样读在大组织里够不够快，没有裁定（裁决记录 [`8070841443`](https://github.com/objectstack-ai/objectstack/issues/45641#issuecomment-8070841443)）。
>
> - **裁定 3。** 维护者 2026-12-25 16:29Z 在决策卡上选了「加进专题第三步」（记录 [`8071131173`](https://github.com/objectstack-ai/objectstack/issues/44845#issuecomment-8071131173)）：专题 #44845 的第三步（M3）
>   再加一种共享方式，记录的字段里写着一个单元，这个单元和它上面各级单元的人都能看这条记录。现有的两种只到这个单元和它下面的单元。
>   怎么做由专题的席位写进 M3 的设计，设计还要维护者批准。
> - 上一条注记里 [ADR-0169](./0169-record-relative-sharing-recipient-names-a-unit-team-or-position.md) 按名字拒绝的「这一列」是旧列。旧列摘掉以后，这条拒绝和解除它要做的四件事都不再需要（席位的推断，
>   记录 `8071131173`）；ADR-0169 的原文本次不改。新列能不能当共享规则的接收方，没有裁定。

> **注记（2026-12-27，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：「本公司」。** 2026-12-24 注记里「公司隔离（专题的阶段 2）没有裁定」一句不再成立。
> 规则 5 说的是阶段 1；阶段 2 起，记录上写的公司参与权限。裁决记录 [`8115276143`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8115276143) 的四条下称规则 6 至 9
> （编号是本注记起的，依次是那份记录的第 1 至 4 条）。
>
> **规则 6**：
>
> > The platform gets a company bound. View All, Modify All and every depth stop at the companies a post serves, read from
> > the record's `owning_company_id`. A person's own records, a queue, a share by hand, a sharing rule and a pending
> > approval still pass.
>
> 规则 6 被裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706) 代替，维护者的原话：「如果换一种方式，改为在对象或者权限集上申明共享给本公司呢」。平台不加公司边界，也没有组织开关；查看全部、修改全部和各档范围不被任何东西截住。
> 公司之间分开，靠把「本公司」配在两个已有的位置上。规则 6 留下一点：按记录的 `owning_company_id` 判断。**规则 9** 的第二点照旧：
>
> > what a post reaches follows from the unit it is held at;
>
> 下面立规则的每一句是三种之一。不标的是裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706) 的内容：引文，或者它「What is decided」七条的转述。标**读法**的，只凭裁决记录或今天的代码就推得出。
> 标**提议**的是其余的全部，不是裁定。标记写在一段或一张列表开头的，管到整段、整张列表。三种都要等带这条注记的 PR 得到批准。
>
> **一个条件，两个入口。**
>
> - 条件只有一个：记录的 `owning_company_id` 在这个人（或这个岗位）的公司里。它不看负责人现在在哪个部门。
> - 入口一，对象的默认范围：「设置」里逐个对象问两件事，「谁能看」和「谁能改」，各从负责人、本公司、所有人里选一个。
>   维护者 2026-12-27 13:31Z 的原话（裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706)）：「为什么加三档，加上本公司可看，本公司可改两档不就够了吗」。多出来的就是这两个选项：本公司能看，本公司能改。
> - 入口二，权限集的范围：读范围和写范围各多一档 `company`，按岗位所在的单元算
>   （[ADR-0057](./0057-erp-authorization-core-business-units-and-scope-depth.md) D1 下同日的注记）。
> - 查看全部、修改全部和 `org` 的意思不变，仍是全组织。
> - **读法**：两个入口都只放开，不收回。一个人够得到的记录，是对象默认放开的，加上他各个岗位的范围，加上自己的记录、所在队列的、手工共享和共享规则给他的、待他审批的。
>   对象默认对组织里每个内部成员生效；它的「改」只是修改，删除和移交照旧归负责人、写范围和修改全部。写范围和今天的各档一样，修改和删除都算。
> - **提议**：「改」不能比「看」宽。存下来的是这一对选择合成的一个值，所以值多三个，名字和各自的意思在
>   [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md) D3.1 下同日的注记。
>
> **谁的公司。** 岗位按它所在的单元算，是上面规则 9 的第二点。这一段其余的是**提议**，标**读法**的一点除外。
>
> - 一个单元的公司：往上最近的那家公司，加上这个单元下面的每一家，嵌套的和停用的也算。往上找的走法和规则 2 第 5 行是同一个。
>   树顶单元下面有公司时树顶是集团：站在树顶的，是下面每一家，并且够得到没有写公司的记录。
>   上面和下面都没有公司的单元（总部部门）没有公司：总部的人把岗位放在集团树顶，或者用 `org`。
> - 没有单元的岗位（直接授给人的权限集、人人都有的默认权限集、成员角色）和对象默认按这个人算：他所在的每个单元各算一次，合在一起，
>   所以在两家公司都有单元的人，两家都是他的公司。按单元得到的访问，跟着成员关系的起止日期和单元的启用开关走。
> - 不属于任何单元的人和账号（AI 服务账号按人算）没有公司：「本公司」什么也不给他们，别的路照旧。
> - 外部用户和游客不因对象默认里的「本公司」多得到任何东西。游客的权限集上写 `company`，保存时拒绝。
> - **读法**：所有者和管理员不需要例外。有组织墙的部署里，他们的权限集在每个对象上有查看全部和修改全部。没有组织墙的部署发给他们的那一份不带这两项，
>   他们今天就只够得到自己的和共享给自己的记录，这一轮不改变这一点。
>
> **不到两家公司。** 整段是**提议**。
>
> - 组织里算数的公司不到两家（一家也没有也算；算法见 D9 下同日的注记）时，`company` 读作 `org`，对象默认里的「本公司」读作「所有人」（本公司能看读作所有人能看，本公司能改读作所有人能改），
>   没有写公司的记录同样够得到。只有一家公司的组织因此和今天一样，没有任何访问取决于记录上写的公司。
> - 没有存着的状态，也没有开关：第二家算数的公司存进去的那一刻起，「本公司」按公司算；回到一家时，立刻又是全组织。平台不在这两个时刻改任何记录的公司（D8 下同日的注记）；
>   还没处理的审批重新找人，是下面「按岗位找人」里的另一条提议。
> - 回到一家时的放开是有意的：全组织每个对象默认和每个范围里的「本公司」同时读作「所有人」和 `org`，看和改都是。让数目变少的写入有三种：删除一家公司，改掉它的类型，挪动单元（换上级或换组织）；
>   停用不是，停用的公司照旧算数（D9 下同日的注记）。这次放开没有
>   [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md) D3.1 给单个对象放宽时要的确认和审计记录。
>   [#44086](https://github.com/objectstack-ai/objectstack/issues/44086) 给改类型和改上级做的预览（写这条注记时还没有合并）在界面上保存之前出现：它说有多少人换了公司，
>   数出写着那个不再是公司的单元的记录和这些人在原公司名下的记录，可以勾选转走；它不说谁因此多看到、多改得了什么。删除单元和经接口保存不问。
> - 一次请求读到几个组织的记录时，按每条记录所在的组织判断。
>
> **记录这一头。**
>
> - **提议**：没有写公司的记录（写的单元已经不是本组织的公司、也不是集团树顶的，算在这里），「本公司」够不到。负责人、队列、共享、待审批、`org`、查看全部和站在集团树顶的 `company` 够得到；
>   对象默认放开给所有人的读和改不受影响。
> - **提议**：写着集团的记录（记录写的是树顶，树顶下面有公司），同一棵树里每一家公司都算本公司的。这样的记录有三个来源：直接在一家公司下面建了第一家子公司，把它下面的一个单元改成了公司，
>   或者把一家公司挪到了它下面。后两种有 #44086 的预览；新建没有，指南提醒先在上面建集团单元（D1 下同日的注记）。已经成了这样的，用转公司（D4）转到一家公司；
>   不转的，在本公司能改的对象上每家公司的人都改得了它们。
> - 没有公司这一列的对象（`ownership` 不是 `user` 的，见 D7 下 2026-12-25 的注记；自己声明了负责人字段的对象也可能没有）。**读法**：带「本公司」的对象值在解析和保存时被拒绝，
>   因为这一列只在一部分对象上有（ADR-0168 D3.1 下同日的注记）。**提议**：`company` 范围在它上面不起作用，发布检查提醒。
> - 跟随主记录的明细：范围在它上面照旧不起作用，谁读得到主记录谁就读得到它，「设置」也照旧不给它单独的默认范围。要让单据按公司分开，见 D7 下同日的注记。
>
> **没有第二道墙**（**读法**，由裁决记录的第 1 条推出）。这是这个方案的代价：平台不保证「不管权限怎么配，公司之间都互相看不到」。带查看全部、修改全部或 `org` 的权限集，接收方跨公司的共享规则，成员来自几家公司的队列，
> 下属在别的公司的经理（三档范围按负责人的单元算，不按记录的公司算），默认范围放开给所有人的对象，都照样跨公司，平台一样也不拒绝。
> 仍跟随共用主记录的明细也在其中：读得到主记录的每一家公司都读得到它，谁能改它照应用给这种明细的声明，平台这一轮不按公司收窄（D7 下同日的注记）。
> 这一轮没有东西代替那道墙：「谁能跨公司」的清单不做，新建公司时也没有预览（D8 下同日的注记）。管理员用已有的访问总览和权限解释逐个对象查。要硬保证，只能分成不同的组织。
> **提议**：发布检查对上面几样只提醒；指南写明上线前查哪几处。
>
> **这一轮不按公司算的。**
>
> - 导出、移交、还原和回收站管理这些权限「按公司算」（记录 `7999258387`），已裁定留到以后（裁决记录
>   [`8116223788`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8116223788) 第 4 条，[#46191](https://github.com/objectstack-ai/objectstack/issues/46191)）：这一轮给了谁，谁就在全组织用得上。
>   **读法**：修改全部自带移交、还原和回收站管理，`company` 不带，把修改全部换成 `company` 的应用，要把还用得着的几项单独写上。
> - **提议**（裁定的只有上面四项）：审计日志的查看、审批的代办、共享规则的管理、配置对外推送（webhook）的权限，这一轮也不按公司收窄，只能不给子公司的人；
>   它们不经范围就看得到或送得出记录的内容。一个 webhook 可以只发一家公司的记录（[#44090](https://github.com/objectstack-ai/objectstack/issues/44090)，已落地），那管的是发什么，不是谁能配。
>   以系统身份运行的流程、钩子和动作不看公司，由人启动的也一样。
> - **读法**，这个方案做不到的：没有负责人的对象按公司分开；跟随主记录的明细按公司分开（应用把它声明成不跟随主记录的对象才行，D7 下同日的注记）；
>   共用记录上的汇总字段只算本公司的（汇总是存在记录上的一个数）；同一条记录上某几个字段只给本公司看；
>   子公司自己的超级管理员（组织管理员总是全组织，子公司只能有委派管理员）；一键退回（出了问题只能把对象默认和权限集改回去）。
>
> **按岗位找人。** 整段是**提议**，末尾标**读法**的一句除外。分层找审批人出自裁决记录 [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452) 里专题 D9 的一行：
> 「when the company has nobody holding the post, the lookup walks up level by level」。此后的裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417) 没有确认它（「D8 and D9 stay out, as before」），
> 裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706) 的七条里也没有这一段的两条规则。
>
> - 按岗位找审批人：从组织有第二家算数的公司起分层找，先找到人的那一层就是审批人。第一层是岗位在记录所属公司里的人（岗位所在单元是这家公司，或是它里面的部门）；
>   这一层没有人，找上面最近的一家公司，一家一家往上；最后一层是集团树顶和它那棵树里上面没有公司的总部部门。没有写公司的记录和写着集团的记录直接找最后一层；
>   各层都没有人时，和今天岗位上没有人一样处理。第二家公司建成时，和升级时已经有两家以上公司的组织，还没处理的审批重新找一次人，版本说明写明后一种。
> - 按岗位共享的规则：今天给这个岗位在全组织的每个持有人，以后也是这样，除非规则选了新的选项「只给记录所属公司的持有人」。选项默认不选，已有的规则不变。
>   选了以后，规则只给岗位的公司里有这条记录所属公司的持有人；没有写公司的记录只给站在集团树顶的持有人。键写在接收方上，名字提议 `sharedWith.withinRecordCompany`。
> - **读法**：待审批的人读得到这条记录和直接在它下面的明细，和今天一样（记录
>   [`8067048813`](https://github.com/objectstack-ai/objectstack/issues/44501#issuecomment-8067048813)）。
>
> **提议**，不是裁定：
>
> - 管理共享：写范围是 `company` 的人，可以管理这个范围之内记录的共享，和三档范围一样；`org` 照旧不能
>   （[ADR-0111](./0111-record-share-management-authority-and-verb-boundary.md) D1 下同日的注记）。
> - D6 原文的契约（解析器返回按哪一列过滤）仍不实现。公司这个条件由共享服务加，解析器的契约不变。
> - 2026-12-25 注记的末句（新列能不能当共享规则的接收方，没有裁定）不变。

### D7 豁免：哪些对象不参与

`ownership` 为 `org` / `none` 的对象、显式关闭租户列的对象、以及被声明为集团集中
管控的配置/主数据对象，**不注入该列，也不受 BU 轴过滤约束**——集团统一维护的科目
表、客商不应因"调用方的 BU 集合不含集团根"而被挡掉。豁免清单必须显式维护；遗漏的
表现形式是"子公司看不到集团主数据"。

> **注记（2026-12-24，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：各公司共用的数据。** 阶段 1 没有按归属的过滤（规则 5），上文要豁免的东西还不存在，
> 豁免清单阶段 1 不需要（读法）。
>
> 各公司共用的客户不用新的归属值，也不用新的键。维护者原话：「以后写一条共享规则，把客户共享给整个集团就行。那就改专题」
> （裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417)）。做法是管理员写一条共享规则，把客户共享给树顶单元及其下级（`unit_and_subordinates`，现在就有）；
> 客户的归属仍是建它的那家公司。这条规则打开的不只是客户：明细的共享设置跟随主记录时（HotCRM 的报价、合同、订单、发票、
> 回款和联系人等），规则到达的人也能读这些明细。HotCRM 不随包启用它；在 [hotcrm#3062](https://github.com/objectstack-ai/hotcrm/issues/3062) 得到答复之前不要启用。

> **注记（2026-12-25，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）。** 新列只加在 `ownership: 'user'` 的对象上；`business_unit`、`org`、`none` 的对象
> （库存、设备这类没有负责人的）记录上没有公司，设计公司隔离时要算上这一点（读法，记录 [`8071074063`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8071074063)）。

> **注记（2026-12-27，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：共用客户上的单据。** 规则 9 的第三、四点：
>
> > on a shared customer, the other companies read the customer and its contacts and make their own quotes, orders and
> > contracts, and do not edit the customer;
>
> > colleagues do not see each other's documents on a shared customer, unless the administrator chooses it;
>
> 这两点要的结果照旧，做法由裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706) 换了：平台不给「共用客户上的单据」单独立规则，也不在「设置」里让明细离开主记录。单据要按公司分开，由应用把它声明成不跟随主记录的对象。
> 维护者 2026-12-27 13:44Z 的原话（裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706)）：「HotCRM 把报价、订单、合同、发票、回款声明成“不要跟随客户”不就行了吗」；得知这样改 HotCRM 已有的客户升级后也跟着变，13:46Z：「能接受现有客户的这些变化」。
> 上文「豁免清单」仍不需要。标记同 D6 下同日的注记：不标的是裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706) 的内容，另有**读法**和**提议**；三种都要等带这条注记的 PR 得到批准。
>
> - **跟随主记录的明细不变**：读得到主记录就读得到它，范围在它上面不起作用，「设置」不给它单独的默认范围。[ADR-0055](./0055-master-detail-controlled-by-parent.md) 和
>   [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md) D5 的第 3 行都不改。
> - **不跟随主记录的单据**是有负责人的普通对象：有自己的默认范围，`company` 范围在它上面起作用，管理员在「设置」里照 ADR-0168 D3.1 调整。跟随不跟随是应用的声明
>   （`sharingModel: 'controlled_by_parent'`），不声明它的对象可以留着 `master_detail` 字段。HotCRM 的报价、订单、合同、发票、回款由
>   [hotcrm#3069](https://github.com/objectstack-ai/hotcrm/issues/3069) 改成这样。这对它的每个客户都生效，只有一家公司的也一样：今天靠客户读得到单据的人，升级后要靠单据自己的范围和共享。HotCRM 的版本说明写明。
> - 已有单据的公司不会自己变（规则 3）。要改，用转公司（D4），或者临时写脚本（D8 下同日的注记）。
>
> **读法**：
>
> - **仍跟随共用主记录的明细**：读得到主记录的每一家公司都读得到它；谁能改它，照应用给这种明细的声明；平台这一轮不按公司收窄。
>   那五种单据离开以后，HotCRM 仍跟随客户的对象有四种（读自 hotcrm `27cfa3b`）：联系人、客户的开票资料、回款计划的各期、开票申请。联系人是规则 9 第三点要共用的。
>   回款计划和开票申请要不要也不跟随客户，是维护者还没有答复的提议（hotcrm#3069）。**提议**：开票资料加进那张清单。
> - **2026-12-24 注记的提醒照旧**：「这条规则打开的不只是客户」一句，对跟随主记录的明细仍然成立。「得到答复之前不要启用」读作：那五种单据不再跟随客户、并且这四种逐个有了结论之前，
>   不要启用那条共享规则；把客户选成所有人能看是同一回事。
> - **第三点这样配**：客户选所有人能看、本公司能改；或者客户保持只有负责人能看，用一条只读的共享规则把要共用的那几个客户给集团树顶及其下级。
>   别的公司读得到客户和仍跟随它的明细，建自己的单据，改不了客户。在客户下建单据要读得到客户，不要求改得了。
> - **第四点就是单据的「谁能看」选什么**：选负责人，同事之间互相看不到，经理靠 `company` 范围看本公司的；选本公司，本公司的同事互相看得到。
> - **单据归哪家公司**照规则 2，这一轮不改。声明了来源单据（`owningCompany.inheritFrom`，[#44081](https://github.com/objectstack-ai/objectstack/issues/44081)、
>   [#44082](https://github.com/objectstack-ai/objectstack/issues/44082) 已落地）的对象跟来源单据，来源没有填就取负责人的公司。没有声明的，只要留着 `master_detail` 字段就跟主记录（第 3 行）：
>   这一行看的是字段，不看默认范围（`packages/objectql/src/owning-company-stamp.ts#sourcesOf`）。
>   **单据属于卖方的应用必须声明来源单据**（HotCRM 的声明由 [hotcrm#3067](https://github.com/objectstack-ai/hotcrm/issues/3067) 落地，D2 下的例子）。不声明，「单据只给本公司看」的结果正好反过来：客户所在的公司看得到，建单据的人的同事看不到。
> - 共用记录上把各公司单据加在一起的汇总字段，平台不处理；应用不要把跨公司的汇总放在共用记录上。
>
> 例子（接 D2 下的例子：甲集团归华东，张三是负责人；客户是所有人能看、本公司能改；联系人仍跟随客户；报价不跟随客户，是本公司能看、负责人能改）：
>
> | 人 | 客户甲集团 | 甲集团的联系人 | 华东的报价 | 华南的报价 |
> |---|---|---|---|---|
> | 张三、李四（华东销售） | 读得到，改得了 | 读得到 | 读得到，自己的改得了 | 读不到 |
> | 小陈（华南销售） | 读得到，改不了 | 读得到 | 读不到 | 读得到，自己的改得了 |
> | 华南的销售经理（报价上读、写范围都是 `company`） | 读得到，改不了 | 读得到 | 读不到 | 读得到，改得了，删得了 |
> | 总部财务（`org`，只读） | 读得到 | 读得到 | 读得到 | 读得到 |
>
> 联系人一列只写了读；谁能改它，见上面「仍跟随共用主记录的明细」一点。

### D8 迁移：回填 + 启用门（fail-closed）

存量记录该列为空。空值在 BU 轴过滤下不可见——若直接开启，会把历史数据从所有
unit 档用户眼前抹掉。因此：

1. 提供回填作业：按 `pinned` 语义从记录所有者当时的主 BU 推导（无法推导的留空并
   计数）；
2. **启用门**：BU 轴过滤在某对象上启用前，校验该对象无未回填行，否则拒绝启用并
   报告待回填数量。**不做"空值回退到 owner 判定"的兼容层**——那会把迁移期变成
   两套并存的事实契约（AGENTS.md「契约优先」）。

> **注记（2026-12-24，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：旧记录先补归属。** 专题 D3 的前一半，由裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417) 确认用于阶段 1，
> 由 [#44087](https://github.com/objectstack-ai/objectstack/issues/44087) 落地：全组织一次补完，先试算，再分批写入。
>
> - 取值用规则 2 里的三行，按这个顺序：声明的来源单据；没有声明的明细跟主记录；负责人现在的公司。上文第 1 条的
>   「所有者当时的主 BU」不采用：早先换过公司的人会把旧记录带到现在的公司，试算和结果都要写明这一点。
> - 来源单据先补，由它生成的单据后补；两个对象互为来源时（HotCRM 的订单和合同），PR 写明先后。
> - 只填空着的归属（规则 3 的读法），填的值同样受规则 1 约束；三行都定不下来的留空，进「没有归属」清单。
> - 启用门（上文第 2 条）在阶段 1 没有可守的东西：没有按归属的过滤（规则 5），归属空着的记录照常可见。
>   它的粒度属于公司隔离，没有裁定。

> **注记（2026-12-25，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）。** 补的是新列。旧列不补，库里已有的列和值也不删（D1 下的注记）。

> **注记（2026-12-27，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：没有开关，建公司没有预览，旧记录用脚本标。** 规则 9 的第一点，和裁决记录
> [`8116223788`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8116223788) 第 3 条：
>
> > one state for the whole organization, with a report before it is switched on, and it can be switched off;
>
> > When the second company of an organization is created, the platform computes the report itself. If nobody would read or
> > change less, the bound is on from that moment. If somebody would, it stays off, Setup says so until the administrator has
> > seen the report and switches it on. An organization that already has several companies when it upgrades starts with the
> > bound off and gets the same notice.
>
> 这两条被裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706) 代替：没有组织的状态，没有先看报告再打开的开关，也没有自己打开的判断。上文的启用门因此没有东西可守：「启用门的粒度」（Status、未决问题第 3 条）和
> 2026-12-24 注记里「它的粒度属于公司隔离，没有裁定」一句，都不再需要答案。
> 标记同 D6 下同日的注记：不标的是裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706) 的内容，另有**读法**和**提议**；三种都要等带这条注记的 PR 得到批准。
>
> - **新建公司时没有预览，也没有统计的页面**，建第一家、第二家时都没有（维护者 13:40Z 的原话在 D1 下同日的注记）。改已有单元的类型或上级时，#44086 的预览照旧。
> - **旧记录用脚本标**：已合并的 `os migrate owning-companies`（`packages/cli/src/commands/migrate/owning-companies.ts`，做事的一半在
>   `packages/objectql/src/owning-company-backfill.ts`）。它默认只试算，加 `--apply` 才写入；只写空着的，写的是规则 2 今天会给出的公司（来源单据、主记录、负责人现在的公司）；
>   不改最后修改时间，不触发应用的自动化。
> - **从一家公司变成几家，这一轮不另外开发。** 维护者同一分钟的原话（裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706)）：「有需求的时候临时写脚本」。所以平台不自己建单元，不把树顶默认成公司，升级时不写任何记录的公司；
>   建公司的表单上没有新的选择；脚本不加新的模式，托管环境里也没有运行它的入口。
> - **「谁能跨公司」的清单这一轮不做**（[#44105](https://github.com/objectstack-ai/objectstack/issues/44105)）。管理员用已有的访问总览和权限解释查（D6 下同日的注记）。
> - 已有的公司不因许可到期、升级或换版本而互相打开（规则 7、8，D9 下的注记）。**读法**：平台升级本身不因「本公司」改变任何人够得到什么，没有人配它，就没有东西变。
>
> 下面是**提议**：
>
> - 「本公司」按不按公司算，只看组织里算数的公司有几家（D6 下同日的注记）。不到两家时没有任何访问取决于记录上写的公司，所以上面不另外开发的可以等到有客户要的时候。
> - 上文的「不做空值回退」照旧：没有写公司的记录不算进任何一家公司，也不读作树顶（D6 下同日的注记）。负责人读自己的记录不是回退。
> - **顺序**（已经有数据的组织），趁还只有一家公司时先标：① 建好集团的顶层单元和它下面的第一家公司；② 把人放进各自的单元，将来属于第二家公司的人先放在集团下面的普通部门里，
>   不放进第一家公司；③ 试算，再写入；④ 建第二家公司，或者把那个部门改成公司；⑤ 再试算、写入一次，标上第二家的记录。
>   第一次写入时只有一家公司，「本公司」还是全组织，没有人少看到记录。第二家存进去以后，还没写公司的记录只有负责人、被共享到的人和总部
>   （`org`、查看全部、站在集团树顶的 `company`）够得到，直到第 ⑤ 步跑完，所以 ④ 和 ⑤ 安排在下班时间做。
>   脚本只写空着的：第 ② 步把人放错，他的记录就会写成第一家公司，改正要用转公司（D4）。
>   指南写明这个顺序和 D1 下同日注记里的提醒。托管环境的客户没有命令行，要标时由运营方执行。
> - 公司字段从第二个类型是公司的单元起显示，这一条已有记录（[`8113158732`](https://github.com/objectstack-ai/objectstack/issues/44083#issuecomment-8113158732)）；「本公司」从第二家算数的公司起按公司算。
>   这两条线不同，是有意的：树顶是公司类型、下面只有一家公司的组织，有字段，「本公司」仍是全组织。

### D9 开源 / 企业边界

- **开源（framework）**：列的定义与注入、盖章中间件、D3 不变量、D4 守卫、回填与
  启用门。结构与归属是所有部署都该有的能力；
- **企业版**：由哪些 BU 构成作用域集合的**层级解析**（`hierarchySecurity`）。

这与"结构开放、隔离与层级付费"的既有边界一致，也让无企业版许可的部署照样获得
正确的部门归属与报表列。

> **注记（2026-12-24，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：版本分界。** 专题 D6 的开源一半由裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417) 确认，不含定价：归属、筛选、
> 统计、公司内唯一和卖方公司在开源版；阶段 1 的各行（包括转公司和补归属）两个版本都有（裁决记录 [`7993197452`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-7993197452)）。
> 上文开源一侧的「启用门」随公司隔离等裁定。

> **注记（2026-12-27，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）：版本分界改了。** 规则 7、8（裁决记录
> [`8115276143`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8115276143)）：
>
> > The bound and the depths (`unit`, `unit_and_below`, `own_and_reports`) are in the community edition. An ended licence
> > changes neither.
>
> > The official community build allows one company in an organization. A second one needs an Enterprise licence. The top
> > unit of a group does not count. Companies that exist stay, and stay apart.
>
> - 规则 7 引文里的 the bound，已由裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706) 换成「本公司」（D6 下同日的注记）。规则 7 说的版本这一半照旧：「本公司」和三档范围都在开源版，不看许可（落地的卡见「落地状态」下同日的注记）。
>   上文「企业版：…层级解析（`hierarchySecurity`）」和「结构开放、隔离与层级付费」不再成立。2026-12-24 注记末句的「启用门」，结果见 D8 下同日的注记。
> - 企业版在这里卖的是一个组织里的第二家及以后的公司。已有的公司不因许可到期、升级或换版本而减少、合并或互相打开。
>   「本公司」放在开源版，是为了许可到期以后，已有的几家公司照旧分开。
> - 版本怎么分是商业边界，记在 cloud 仓库；按 AGENTS.md Prime Directive 13，这里引作 `cloud ADR-0016`（授权的开源与付费边界）和 `cloud ADR-0116` D5。
>   本节只带机制的一半：怎么数公司、在哪里拦、许可怎么问、解析器放在哪。
>
> 下面是**提议**，不是裁定，批准带这条注记的 PR 才算批准：
>
> - 那两份 cloud 记录写上这次裁决之前，以裁决记录 `8115276143` 为准。
> - **算数的公司**：类型是「公司」的单元，并且按 D1 的走法它自己就是自己的公司。树顶单元下面有公司时树顶是集团，不算；整棵树只有树顶一家公司时，它算一家。
>   嵌在公司下面的公司各算一家。停用的公司也算。按组织数。「本公司」按不按公司算只看这个数，不看许可；不到两家时它就是全组织（D6 下同日注记里的提议）。
> - **拦在哪**：平台在写业务单元时判断，界面、接口、导入、种子数据、安装应用包、流程和系统写入都经过同一处。一次写入让组织里算数的公司变多，并且超过允许的数目，就被拒绝，
>   返回 `403 COMPANY_LIMIT_REACHED`。新建、把单元的类型改成公司、挪动单元（换上级或换组织）都算。两次写入同时发生时，最多放过一次；下面几种情况各自计数，不保证这一点，日志各说明一次：
>   数据库没有事务或行锁、服务器启动时写入的种子数据、没有写明组织的单元、单元写着的组织找不到、组织和它的单元不在同一个数据源、部署里没有组织记录。
>   公司算在单元真正存进去的那个组织里，写入有没有说明组织都一样。写明在替一个组织做事的系统写入，不能给另一个组织加公司，被拒绝。业务单元不进回收站，没有「还原」这条路；停用的公司本来就算数，「启用」也不是。
> - **不拦什么**：已有的公司照常改名、停用、挪到不让数目变多的位置。数目已经超过的组织什么都不丢，只是不能再多。删除从不被这条规则拒绝。
> - **例子**：只有一家公司的组织，直接在它下面建第一家子公司，原来那家成为集团，算数的仍是一家，社区版允许；它原来的记录从此是写着集团的（D1、D6 下同日的注记）。再建一家，被拒绝。
>   照指南先在上面建集团单元、再建并列的一家，算数的是两家，社区版拒绝第二家。
> - **许可怎么问**：开源代码里留一个问法（内核服务 `multi-company-gate`，契约在 `@objectstack/spec/contracts`），回答「这个组织最多几家公司」。没有人回答，就是一家。
>   企业版发行物登记回答的一方，每次写入时现读许可。读不出许可、许可到期或回答出错：不能再增加公司，提示写明原因，已有的一切不变。数公司的读取失败，这次写入失败。
> - **三档范围搬进开源**（[#46190](https://github.com/objectstack-ai/objectstack/issues/46190)）：层级解析，连同随它一起的三样保护（经理链不跨组织、范围不出本组织、跨组织的经理关系记入审计），搬进 `@objectstack/plugin-sharing`，默认就有。
>   授权里写三档范围不再要求在 `requires` 里声明 `hierarchy-security`：去掉的只有读 `requires` 的两处，`defineStack` 构建时的拒绝和 lint 里的提示。
>   运行时那条规则读的是有没有登记解析器，它留在原来的每一处（保存草稿、发布、调整权限集、发现接口）：默认有解析器时它自己就通过，没有解析器的内核发布时照旧被拒绝。
>   `hierarchy-security` 这个名字在一个大版本内照常接受，不再多挂任何东西，之后按 [ADR-0087](./0087-metadata-protocol-upgrade-contract.md) 的「转换」摘掉。
> - **升级时有一处放宽，事先说明**：此前写了三档范围、而部署里没有层级解析的权限集，一直按「仅本人」生效；升级后按所写的范围生效，相关的人会多读到本单元或下属的记录。
>   版本说明写明这一点。`os migrate record-depth` 随 #46190 加上这一项比较（今天这份报告按有解析器算）：没有登记过解析器的部署，「之前」只是本人的记录。
>   客户在新版本开始服务之前，用新版本的这条命令对着原来的数据库跑一遍，它只读不写。升级后第一次启动点名这些权限集和对象。不想放宽的，升级前把这些格子改回「仅本人」。
> - **升级时还有一处小的收紧，一并写进版本说明**：两个人没有共同组织，就不能设成经理和下属，这条规则管理页面和各种导入今天已经有；升级后，种子数据和直接写这一列的代码也照它办。已有的这种关系不改，只在日志里点名。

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

> **注记（2026-12-24，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）。** 上面几句按同日的注记读：
>
> - 「部门/法人归属成为**结构事实**」：这一列写公司，可以按公司汇总；部门不在这一列里（D1）。
> - 「（`pinned`）」和「确需跟随的对象仍可声明 `follow_owner`」：没有策略可选，所有对象的归属都不会自己变（D2）。
> - 「新增一个对象级声明（`owningBusinessUnit`）」：仍有这个声明，成员是 `inheritFrom`（D2）。
> - 「**谓词大幅缩短**」和「**D6 是破坏性契约变更**」：阶段 1 不实现 D6（D6）。
> - 「启用门」：随公司隔离等裁定（D8）。「D7 豁免清单」：阶段 1 不需要（D7）。

> **注记（2026-12-27，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）。** 上一条注记有两句按同日的注记读：「阶段 1 不实现 D6」之后也不实现，
> 公司这个条件由共享服务加在对象默认和 `company` 范围上（D6）；「启用门：随公司隔离等裁定」：没有启用门，也没有开关（D8）。原文「必须与企业版层级解析器同步发布」里的解析器已裁定进开源版，随 #46190 落地（D9，「落地状态」下同日的注记）。
> 这一轮自己的代价写在 D6 下同日注记的「没有第二道墙」和「这一轮不按公司算的」两段，D7 下同日的注记写了应用把单据改成不跟随主记录以后变的事。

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

> **注记（2026-12-24，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）。** 上表是 2026-08-05 的状态，不再逐行更新：这一列现在已经放在每个有负责人的对象上，
> 还没有代码写它（专题卡）。「D2 默认值等四项**尚未裁定**」见「未决问题」的注记。本注记只写规则，不实现；落地的卡写在
> 各条注记里。

> **注记（2026-12-25，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）。** 现在的状态：旧列加在 `user` 和 `business_unit` 两类对象上，等 #45641 下的工作摘掉；
> 新列和 `owningCompany.inheritFrom` 由 [#45633](https://github.com/objectstack-ai/objectstack/pull/45633) 落地；`ownership: 'business_unit'` 仍是合法值，D1 下提议退役它。

> **注记（2026-12-27，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）。** 旧列已摘掉（[#46200](https://github.com/objectstack-ai/objectstack/pull/46200)），平台不再加在任何对象上；`ownership: 'business_unit'` 已退役（D1 下同日的注记）。
> 上表和表下一句里关于这个值的部分只是历史：它现在又被拒绝，原因是退役，不是还没有实现。

> **注记（2026-12-27，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)）。** 同日在 D1、D2、D4、D6 至 D9 下的注记只写规则，都还没有落地；落地之前，代码照此前的文字。
> 分阶段做，维护者 2026-12-27 13:35Z 的原话（裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706)）：「如何分阶段？第一阶段做核心功能。」14:13Z 他定下先做第一阶段。各张卡由谁做、等什么，见专题卡。
> 这里的阶段是专题阶段 2 之内的划分，和此前注记里专题的阶段 1、阶段 2 不是一回事。第二阶段是集团上线之前要有的（裁决记录的第 6 条）。
> 下表只说哪张卡落地哪些规则、放在哪个阶段，这个安排是**提议**；每条规则是裁定、读法还是提议，看各节同日的注记。
>
> | 阶段 | 规则 | 卡 |
> |---|---|---|
> | 第一阶段，核心 | 这些注记 | [#46188](https://github.com/objectstack-ai/objectstack/issues/46188) |
> | 第一阶段 | 一个单元、一个岗位、一个人的公司，算一次，在分配岗位的地方显示 | [#44093](https://github.com/objectstack-ai/objectstack/issues/44093) |
> | 第一阶段 | 权限集的 `company` 范围，和它用的公司条件 | [#44094](https://github.com/objectstack-ai/objectstack/issues/44094) |
> | 第一阶段 | 对象默认里的「本公司」（「谁能看」「谁能改」两个选择），用同一个公司条件，在上一行之后落地 | [#46270](https://github.com/objectstack-ai/objectstack/issues/46270) |
> | 第二阶段，集团可以上线 | 按岗位找审批人（规则是 D6 下的**提议**） | [#44096](https://github.com/objectstack-ai/objectstack/issues/44096) |
> | 第二阶段 | 按岗位共享的规则的选项（规则是 D6 下的**提议**） | [#46271](https://github.com/objectstack-ai/objectstack/issues/46271) |
> | 第二阶段 | 验收：每一个读写入口用同一个判断；场景表自动运行，两家公司的试点 | [#44098](https://github.com/objectstack-ai/objectstack/issues/44098)、[#44106](https://github.com/objectstack-ai/objectstack/issues/44106) |
> | 第二阶段 | 解释说出是对象默认还是哪个范围放行的，公司叫什么 | [#44101](https://github.com/objectstack-ai/objectstack/issues/44101) |
> | 第二阶段 | 指南：怎样给一个集团配权限，从一家公司变成几家的顺序，上线前查哪几处，给应用作者的几句 | [#44092](https://github.com/objectstack-ai/objectstack/issues/44092) |
> | 第二阶段，平台做完并发布 next 版本之后 | HotCRM：报价、订单、合同、发票、回款不再跟随客户；经理和财务的权限集换成 `company`，按岗位共享的规则逐条定；仍跟随客户的四种对象逐个定（D7 下同日的注记） | [hotcrm#3069](https://github.com/objectstack-ai/hotcrm/issues/3069) |
> | 第二阶段，平台做完并发布 next 版本之后 | HotCRM：单据声明来源单据 | [hotcrm#3067](https://github.com/objectstack-ai/hotcrm/issues/3067) |
> | 不卡上线，可以在集团上线以后 | **提议**，维护者看过，还没有答复：新建和转公司时的公司限制（D2、D4 下同日的注记） | [#46272](https://github.com/objectstack-ai/objectstack/issues/46272) |
> | 不分阶段 | 官方社区版一个组织一家公司 | [#46189](https://github.com/objectstack-ai/objectstack/issues/46189) |
> | 不分阶段 | 三档范围进社区版 | [#46190](https://github.com/objectstack-ai/objectstack/issues/46190) |
>
> 第一阶段做完只够试用，集团还不能上线：审批和按岗位共享的规则照旧跨公司，HotCRM 的单据还跟随客户。
> 这一轮不做的：「谁能跨公司」的清单（[#44105](https://github.com/objectstack-ai/objectstack/issues/44105)）；从一家公司变成几家的新功能（D8）；导出、移交、还原和回收站管理按公司算
> （[#46191](https://github.com/objectstack-ai/objectstack/issues/46191)）。没有写公司的记录的清单是专题阶段 1 的卡（[#44089](https://github.com/objectstack-ai/objectstack/issues/44089)），不变。

> **注记（2026-12-29，[#46240](https://github.com/objectstack-ai/objectstack/issues/46240)）。** 上一条注记说同日的规则「都还没有落地」，现在已经落地的有：
> 每个岗位管到哪几家公司（[#44093](https://github.com/objectstack-ai/objectstack/issues/44093)）；权限集的 `company` 范围（[#44094](https://github.com/objectstack-ai/objectstack/issues/44094)）；
> 对象默认里的「本公司」（[#46270](https://github.com/objectstack-ai/objectstack/issues/46270)，由 [#46495](https://github.com/objectstack-ai/objectstack/pull/46495)、[#46670](https://github.com/objectstack-ai/objectstack/pull/46670)、[#46719](https://github.com/objectstack-ai/objectstack/pull/46719)）；
> 按岗位找审批人（[#44096](https://github.com/objectstack-ai/objectstack/issues/44096)，由 [#46393](https://github.com/objectstack-ai/objectstack/pull/46393)）；新建和转公司时的公司限制（[#46272](https://github.com/objectstack-ai/objectstack/issues/46272)，由 [#46513](https://github.com/objectstack-ai/objectstack/pull/46513)）；
> 按岗位共享的规则的选项（[#46271](https://github.com/objectstack-ai/objectstack/issues/46271)，由 [#46395](https://github.com/objectstack-ai/objectstack/pull/46395)、[#46590](https://github.com/objectstack-ai/objectstack/pull/46590)、[#46826](https://github.com/objectstack-ai/objectstack/pull/46826)）。
> 表里其余各行不在这条注记里。表里「**提议**，维护者看过，还没有答复」一格照文首同日的修订读。

## 未决问题

**已裁定**

- ~~2. **`ownership: 'business_unit'` 是否值得新增**~~ —— **是**（#4611 维护者 2026-08-05
  裁定选 1）。ERP 场景（库存、台账、部门预算）有真实需求，且 promotion 的可校验后置条件
  依赖它。
  （2026-12-27 注：已退役，见 D1 下同日的注记，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)。）

**仍待评审（合并本 ADR 不视为通过）**

1. **D5 的偏离**：法人归属做成解析规则而非物化列，是否接受？（上游表述为"盖章时
   物化"。）若坚持物化，需先决定多态外键 vs 两个可空列。
2. **`pinned` 作为默认值**是否正确——平台既有对象以 CRM 形态居多，默认 `pinned`
   会与它们的直觉相反；但对新建的 ERP 类对象，默认 `follow_owner` 更危险。
3. **D8 启用门的粒度**：按对象启用，还是按部署一次性启用？前者迁移更平滑，后者
   语义更简单。
4. **是否需要独立的权限位**（如 `allowChangeOwningUnit`）而不是复用 `allowTransfer`。

> **注记（2026-12-24，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)，裁决记录 [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417)）。** 上面四条的结果：
>
> 1. **D5 的偏离**：不再需要评审（读法）。公司在写入时就写进这一列，签约的公司是单据自己的字段（D5 下的注记）。
> 2. **`pinned` 作为默认值**：没有策略，归属不会自己变（规则 3，D2 下的注记）。
> 3. **D8 启用门的粒度**：阶段 1 不需要启用门；它的粒度属于公司隔离，没有裁定（D8 下的注记）。
> 4. **独立的权限位**：不加，沿用移交权限（D4 下的注记）。

> **注记（2026-12-25，决策卡 [#45641](https://github.com/objectstack-ai/objectstack/issues/45641)）。** 「已裁定」第 2 条：当时的两条理由都变了。库存、台账要记单元，由应用声明字段（裁定 2），
> 「后果」里的「**无所有者的数据获得归属**」不再成立；升格的后置条件没有代码在用（D3 下的注记）。这一档值留不留见 D1 下的提议。

> **注记（2026-12-27，集团版专题 [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)，裁决记录 [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706)）。**
> 第 3 条不再需要答案：没有启用门。「本公司」不按对象启用，也不按部署或组织启用。**提议**：它按不按公司算，只看组织里算数的公司有几家（D6 下同日的注记）。
