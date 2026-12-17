# 阶段二：客户对已安装应用的权限自定义 —— 完整设计

- 基线：`origin/main` `67aaba9469`（2026-12-17）
- 状态：设计稿，待维护者裁决后拆卡。本文不改任何代码、不立卡。
- 约定：凡是对现有代码的陈述都带 `文件:行`，是本次实际读过的；没读到、靠推理的地方标「推断」。
- 示例元数据全部取自仓库里的两个示例应用：`examples/app-crm`（包 `com.example.crm`，客户/商机/线索）和 `examples/app-showcase`（包 `com.example.showcase`，项目/任务/联系人/发票）。它们的配对定制包分别是 `com.example.crm.custom` 和 `com.example.showcase.custom`（规则见 `packages/spec/src/kernel/customization-package.ts:85-103`）。

---

## 1. 给维护者的摘要

1. 体验完全按你的裁决做：管理员在「设置」里直接打开应用自带的岗位或权限集，原地修改，名字不变，列表里标「已调整」，随时可以恢复应用默认。
2. 存储不做整件同名覆盖，只记「客户改了哪几处」。没改的地方继续跟着应用升级走；改过的地方永远以客户为准，升级只提示、不替客户改。
3. 可以调三样东西：对象的默认可见范围、岗位用哪些权限集、权限集里的每一格（对象操作、字段、功能权限、记录范围）。
4. 审批、共享规则、队列、应用可见性都按名字引用岗位和权限集。名字没变，所以这些全部照常工作，不用改任何引用。
5. 平台只保留少数底线：全体成员和访客拿不到高权限；系统内置的岗位、权限集、对象不让改；子表跟随主表；没有负责人的对象不设默认可见范围。其余的放宽一律是"确认加留痕"，不拒绝。
6. 这次复核发现上一版建议有五处要修正（见 1.1），工作量从 20–22 上调到约 26 个 agent 日，日历约三周。
7. 最大的风险是"某个读权限的地方绕过了客户的调整"，客户以为收紧了、实际没生效。所以权限集那张卡必须先清点全部读取点（清单见第 6 节）。
8. 共评估 47 个业务场景：30 个一期可以交付，14 个可以交付但有注意点，3 个本期不做。
9. 放到二期的有四件：只对某一个岗位减权、厂商行级规则的开关、克隆副本转换工具、合规冻结。
10. 需要你拍板 7 件事（第 7 节），其中最要紧的是确认"差异存储放应用配对定制包"这条取代此前两条存储裁决。

### 1.1 复核后与上一版建议的差别

| # | 上一版说法 | 复核结论 | 依据 |
|---|---|---|---|
| A | 「`object_extension` + `sharingModel`，读方已经读合并后的对象」 | 后半句成立，前半句还不存在。对象扩展今天是封闭形状，没有 `sharingModel` 这个键；合并函数也只抄列出的键。要新增一个"只有配对定制包能写"的键，走与 `fieldGroups` 同一套裁判和折叠。 | `packages/spec/src/data/object.zod.ts:7244` 起的形状；`packages/objectql/src/registry.ts:232-244`、`:263-325`；`packages/objectql/src/engine-registration.ts:141-178`；`packages/spec/src/data/field-customization.ts:135` |
| B | 「必须取代 R1」 | R1 这道门只挂在 `object` 类型的整件保存上，扩展这条路根本不经过它。要取代的是 ADR 里的原则和这道门的提示文案，不是一段拦路代码。 | `packages/plugins/plugin-security/src/object-posture-gate.ts:141-145` |
| C | 需修订 ADR-0146 D10、ADR-0090、ADR-0086 D1 | 还漏了三处：ADR-0005 安全类型一行（"覆盖会造成悄悄的权限漂移"）、ADR-0094 D5-R（已退役的权限集覆盖通道）、2026-08-24「锁底座、克隆定制」裁决（它自己把"原地定制层"记作成熟方向）。 | `docs/adr/0005-metadata-customization-overlay.md:60`；`docs/adr/0094-sys-permission-set-pure-projection.md:49`、`:143`；`packages/plugins/plugin-security/src/packaged-permission-set-lock.ts:1-22` |
| D | `position_extension` 形状是 `addSets: string[]` | 不够。岗位里写的权限集名字是"从声明岗位的那个包"解析的；合成后的岗位如果换了对象，整个岗位的解析口径会翻成"环境引用"，重名时原有权限集会被拒绝解析。加进来的权限集要自带解析口径，原有的保持原口径。 | `packages/core/src/security/security-catalog.ts:629-642`；`packages/core/src/security/resolve-authz-context.ts:1778-1794`、`:1899-1913` |
| E | 9 张卡，规格放第 1 张 | 规格不能单独先落地：只声明不执行的键违反 ADR-0049/0078。每种形状的规格必须跟它的执行同一张卡。重排后 15 张小卡加 1 张二期卡。 | `packages/objectql/src/registry.ts:232-244`（同一问题的现成教训） |

---

## 2. 一张图看模型

```
  应用包（只读，厂商的）            配对定制包 <应用>.custom（客户的）          生效值（读的时候合成）
 ┌───────────────────────┐      ┌──────────────────────────────────┐      ┌─────────────────────────┐
 │ object  crm_opportunity│  +   │ object_extension                 │  =   │ engine.getSchema()       │
 │   sharingModel: 读写   │      │   { sharingModel: 'private' }    │      │   sharingModel: private  │
 ├───────────────────────┤      ├──────────────────────────────────┤      ├─────────────────────────┤
 │ position crm_sales_rep │  +   │ position_extension               │  =   │ catalog.resolve(position)│
 │   permissionSets: [A]  │      │   { addSets:[B], removeSets:[] } │      │   [A（原口径）, B（新）] │
 ├───────────────────────┤      ├──────────────────────────────────┤      ├─────────────────────────┤
 │ permission crm_sales_  │  +   │ permission_extension             │  =   │ catalog.resolve(permis.) │
 │   user  （几十个格子）  │      │   { 只列客户改过的格子 }          │      │   每格：有补丁用补丁，   │
 │                        │      │                                  │      │         没补丁用应用值   │
 └───────────────────────┘      └──────────────────────────────────┘      └─────────────────────────┘
        升级只换左边                    升级不碰中间                           右边每次读都重新算
```

### 2.1 "以客户为准"在每一格上的含义

"格"是最小单位：一个对象的一项操作（如 客户 × 导出）、一个字段的可读或可改、一项功能权限、一个对象的记录范围、一个岗位的一份权限集、一个对象的默认可见范围。

| 情形 | 生效值 | 升级时 |
|---|---|---|
| 客户没碰这一格 | 应用当前版本的值 | 应用改了就跟着变，包括厂商的安全收紧，也包括厂商新加的对象、字段、权限集 |
| 客户改过这一格（收紧或放宽都一样） | 客户的值，不与应用值比较、不取较窄者 | 应用再怎么改这一格都不生效；升级提示里列出"应用改了、你的设置仍在生效"，给一键"采用应用新值" |
| 客户把这一格改回与应用当前值相同 | 等于没改：保存时服务器把这一格从补丁里去掉 | 之后重新跟随升级 |
| 客户点"恢复应用默认"（一格或全部） | 应用当前版本的值 | 之后跟随升级 |

三条推论，都是有意的：

1. **补丁只在保存时归一，升级时不自动清理。** 如果客户把某格关掉，后来厂商也关了，补丁里这一格仍然保留。否则厂商再下一版重新打开时，客户当初"关掉"的决定会悄悄失效。
2. **没有"钉住与默认相同的值"这个状态。** 想让某格"不管以后应用怎么改都保持现在这样"而它现在恰好等于默认，这一期做不到。这正是"合规冻结"场景（S47），暂缓。
3. **补丁读不出来时不回落到应用默认。** 回落可能等于放宽。读不出来的补丁所指向的那份权限集整体不授予任何权限，并且大声报告（风险 R3）。

---

## 3. 三种扩展形状

三种形状共用的规则先说一遍，后面不再重复：

- **谁能写**：只有该应用的配对定制包。别的包、别的定制包写了，在保存、发布草稿、安装时拒绝；万一绕过了门进到注册表，折叠时跳过并在启动日志里点名。这是对象排布键今天的做法（`packages/metadata-protocol/src/protocol-extension-arrangement.ts:1-50`），直接沿用。
- **存在哪**：`sys_metadata` 里的一行，`package_id` 是配对定制包，行名是被扩展对象的名字，一个包对一个目标只有一行。这是对象扩展今天的做法（`packages/metadata-protocol/src/protocol-object-extension-item.ts:5-17`）。
- **怎么恢复**：删掉这一行，或删掉行里的某个键。没有"恢复"这个专门机制。
- **谁能操作**：持有元数据管理权限的管理员。委派管理员不能（S37）。
- **怎么导出**：`os package export` 读 `GET /api/v1/packages/export`，会把每个应用的配对定制包一起导出，每个包一个目录（`packages/cli/src/commands/package/export.ts:9-21`）。扩展行是定制包的条目，跟着走。新类型要在包体里有自己的集合名（照 `picklistExtensions` 的先例，`packages/spec/src/data/picklist.zod.ts:104-131`）。
- **版本与审计**：每次保存在 `sys_metadata_history` 留一版，带操作人、时间、校验和、所属包（`packages/metadata-core/src/objects/sys-metadata-history.object.ts:60-220`）。
- **记录来源版本**：每行带 `basedOn`，记写入时应用的版本号，只用于升级提示，不拦任何东西（ADR-0146 D2 对 `basedOn` 的既有读法，`docs/adr/0146-*.md` 状态行 2026-11-06 修订）。

### 3.1 对象扩展新增一个键：`sharingModel`

```ts
// packages/spec/src/data/object.zod.ts —— ObjectExtensionSchema 增加一个键
{
  extend: string,                       // 目标对象，如 'crm_opportunity'（现有）
  // ……现有键：fields / fieldPatches / label / fieldGroups / relatedLists / actionLayout / …
  sharingModel?: 'private' | 'public_read' | 'public_read_write',   // 新增。注意没有 controlled_by_parent
}

// packages/spec/src/data/field-customization.ts —— 与 CUSTOM_ARRANGEMENT_KEYS 并列
export const CUSTOM_ACCESS_KEYS = Object.freeze(['sharingModel'] as const);
```

**校验规则**（全部在服务器门上判，因为要读应用原对象）：

1. 只有对象所属应用的配对定制包能写这个键。
2. 目标是平台对象（`isSystem` 或 `sys_` 前缀）拒绝。判定用现成的 `isPlatformObjectSchema`（`packages/plugins/plugin-sharing/src/sharing-service.ts:314-316`）。
3. 应用把对象声明为 `controlled_by_parent` 的，拒绝任何值；值本身也不允许是 `controlled_by_parent`。它是主从结构，不是权限设置（S6）。
4. 对象没有负责人字段时，这个键整体拒绝（任何值）。原因是读过滤和写过滤遇到没有负责人字段的对象都直接放行（`packages/plugins/plugin-sharing/src/sharing-service.ts:899`、`:1050`），默认可见范围对它不起任何作用，让管理员设了等于骗他（S7）。
5. 值与应用当前值相同：服务器把键去掉；行里没有别的内容了就删行。
6. 放宽（值比应用值宽）：不拒绝；要求请求带确认标记，并写审计。

**存储注意**：这一行可能已经存在，里面是客户在 Studio 给这个对象加的 `__c` 字段和排布。「设置」改默认可见范围时不能整行读出来再整行写回去：Studio 那边可能有没发布的草稿，而现有的设置页写法遇到别处的待发布草稿会拒绝写入（`ui/packages/app-shell/src/views/setup/positions/positionWrites.ts:14-19`）。所以要一道**按键写入的服务器门**，只改已发布行里的 `sharingModel`（有草稿时同步改草稿里的同一个键），不碰其他键、不替别人发布草稿。

**在哪里合成**：注册表折叠对象时。三处要动：

- `packages/objectql/src/engine-registration.ts:141-178`：`objectExtensionContribution` 把 `sharingModel` 带到扩展定义上。
- `packages/objectql/src/registry-object-registration.ts:899` 起的 `foldExtendersOntoDefinition`：在 `applyCustomArrangement`（`:1022`）旁边按"角色"应用，只认配对定制包的值。**不能**放进 `mergeObjectDefinitions` 的标量覆盖里（`packages/objectql/src/registry.ts:290-306`），那里是"谁优先级高谁赢"，任何扩展包都能写。
- 定制包被停用时，折叠本来就会把它的扩展扣掉（`registry-object-registration.ts:700`），不用另写。

**现有读方各看到什么**：都通过 `engine.getSchema(对象)` 拿折叠后的对象，不用改。

| 读方 | 位置 | 看到 |
|---|---|---|
| 共享服务的读过滤、写判定 | `packages/plugins/plugin-sharing/src/sharing-service.ts:299-306`、`:331-339`、`:877`、`:2256-2263` | 生效值 |
| 解释引擎的默认可见范围说明 | `packages/plugins/plugin-security/src/explain-engine.ts:1373-1392`、`:1510` | 生效值（来源标注要另加，卡 6） |
| 主从关系推导 | `packages/core/src/security/primary-record-read-parents.ts:126`；`packages/objectql/src/engine-readable-ids-permission-formula.ts:344-345` | 不受影响（规则 3 不许改主从） |
| 记录共享级联 | `packages/plugins/plugin-sharing/src/record-share-cascade.ts:151-153` | 生效值；它本来就是运行时按元数据判断（`:35-41`） |
| 安全插件的每对象缓存 | `packages/plugins/plugin-security/src/security-plugin.ts:1562-1567` | 生效值，靠元数据变更信号清缓存（`packages/plugins/plugin-security/src/metadata-change-invalidation.ts:1-48`） |
| 访问总览页 | `ui/packages/app-shell/src/views/setup/accessOverview/accessOverviewModel.ts:26-65` | 生效值（走对象读取）；「已调整」标记要另加 |
| 构建期检查（lint、`os validate`） | `packages/lint/src/validate-sharing-rule-enforceability.ts:388`、`packages/lint/src/validate-security-posture.ts` | 应用源码里的值。这是对的：它们检查的是厂商的包 |

**一个要补的动作**：默认可见范围从公开改成私有时，已声明的共享规则开始起作用。规则授予是物化的，启动时有一次全量回填（`packages/plugins/plugin-sharing/src/sharing-plugin.ts:258`、`:1523`）。运行中改默认可见范围后是否自动补算，没有读到对应的触发点（「推断：没有」）。卡 2a 要在保存后对该对象的规则触发一次重算，并写进验收。

### 3.2 新类型：`position_extension`

```ts
// packages/spec/src/identity/position-extension.zod.ts（新文件）
export const PositionExtensionSchema = strictObject({
  extend: SnakeCaseIdentifier,          // 应用岗位的名字，如 'crm_sales_rep'
  addSets: z.array(z.strictObject({     // 客户加进来的权限集
    name: SnakeCaseIdentifier,
    package: z.string().optional(),     // 持有它的包；省略 = 按"环境引用"解析
  })).optional(),
  removeSets: z.array(SnakeCaseIdentifier).optional(),   // 从应用声明里去掉的权限集名字
  basedOn: z.string().optional(),       // 写入时的应用版本，仅用于提示
});
```

为什么 `addSets` 带包：权限集的身份是（包，名字）；岗位里的名字从"声明岗位的包"出发解析，够不到的直接拒绝、不猜（`packages/core/src/security/security-catalog.ts:54-99`）。客户加进来的权限集常常来自别的应用或「组织定制」包，从应用包出发解析不到。所以加进来的每一份自带口径：写了包就按包精确读，没写就按"没有调用方的环境引用"读（同一文件 `:629-642` 对环境岗位已经是这个口径）。

**校验规则**：

1. 只有岗位所属应用的配对定制包能写。
2. 目标必须是应用包声明的岗位。内置岗位（全体成员、访客、组织身份类）和平台包的岗位拒绝；客户自己的岗位不需要扩展，直接改。
3. `addSets` 的每一项在保存时必须解析到唯一一份权限集；不能与应用已声明的重复；不能同时出现在 `removeSets`。
4. `removeSets` 的每一项在保存时必须是应用岗位当前声明的权限集。
5. 两个列表都空：删行。
6. 岗位名一名一槽（ADR-0150 D7，`security-catalog.ts:112-117`），所以这一行的行名就是岗位名，不会有歧义。

**生效值**：`（应用声明的权限集 − removeSets）` 在前，保持应用的顺序和原解析口径；`addSets` 在后。读的时候 `removeSets` 里已经不在应用声明里的名字直接忽略（孤儿，S34）。

**在哪里合成**：安全目录读取，也就是判权唯一读岗位定义的地方。

- 判权主路径：`packages/core/src/security/resolve-authz-context.ts:1899-1913` 的 `positionBoundSetNames` 读 `catalog.resolve('position', 名字)`，再由 `positionSetNamesOf` 取名字列表；每份权限集的解析口径来自 `catalogSetBody` 的 `position` 参数（`:1778-1794`）。
- **实现约束（差别 D）**：不要生成一个新的岗位定义对象。`referenceCaller` 用"这个定义是不是应用包自己发的那个对象"来判断口径（`security-catalog.ts:640`）；换了对象，整个岗位的口径就翻了。做法是：目录条目的 `definition` 保持应用原件不动，另带一个"调整"附件；由一个统一的函数给出 `[{ 名字, 口径 }]` 列表，所有读岗位权限集的地方都调它。

**现有读方**（卡 4 要逐个改成调统一函数）：

| 读方 | 位置 | 现状 |
|---|---|---|
| 判权解析（岗位绑定的权限集） | `resolve-authz-context.ts:2935-2957`、`:2970-2986`、`:3058-3067` | 走目录，要改成读统一函数 |
| 岗位列表的"实际授予" | `resolve-authz-context.ts` 的 `readPositionGrantsInForce`（`:2033` 起） | 同上 |
| 权限集"被哪些岗位使用" | `resolve-authz-context.ts:2172-2183` `describePermissionSetReach` | 同上 |
| 解释引擎 | `packages/plugins/plugin-security/src/explain-engine.ts:1701-1705` | 走目录 |
| 岗位访问说明 | `packages/plugins/plugin-security/src/security-plugin-position-access.ts:456` | 走目录 |
| 委派管理门 | `packages/plugins/plugin-security/src/delegated-admin-gate.ts:1054` | 走目录 |
| 启动时的引用报告 | `packages/plugins/plugin-security/src/catalog-reference-report.ts:351` | 走目录；要把扩展里的引用也查一遍 |
| 岗位改名搬人 | `packages/plugins/plugin-security/src/position-renamed-holder-carry.ts:335`、`:574` | 只读改名声明，不读权限集，不用改 |
| 审批时间线取岗位显示名 | `packages/plugins/plugin-approvals/src/approvals-plugin.ts:429-436` | 直接读元数据服务，只取显示名，不用改 |
| 设置页岗位列表 | `GET /meta/position?include=grants`（`ui/packages/app-shell/src/views/setup/positions/positionsModel.ts:8-12`） | 服务器算好的授予会跟着变；要另加「已调整」标记和"应用原值" |

### 3.3 新类型：`permission_extension`

```ts
// packages/spec/src/security/permission-extension.zod.ts（新文件）
export const PermissionExtensionSchema = strictObject({
  extend: SnakeCaseIdentifier,          // 权限集名，如 'crm_sales_user'
  package: z.string(),                  // 持有这份权限集的应用包，如 'com.example.crm'；服务器盖章
  basedOn: z.string().optional(),

  // 对象 × 操作 / 记录范围。只列改过的格。
  objects: z.record(ObjectName, z.strictObject({
    allowRead, allowCreate, allowEdit, allowDelete, allowExport, allowTransfer,
    allowRestoreOwnDeleted, manageRecycleBin,
    viewAllRecords, modifyAllRecords, viewAllFields,     // 以上都是 boolean
    readScope, writeScope,                               // 'own' | 'own_and_reports' | 'unit' | 'unit_and_below' | 'org'
  }).partial()).optional(),

  // 字段 × 可读 / 可改。键是 '<对象>.<字段>'，与权限集本身一致。
  fields: z.record(QualifiedFieldName, z.strictObject({
    readable: z.boolean(), editable: z.boolean(),
  }).partial()).optional(),

  // 功能权限是集合，所以是加/减两个列表。
  systemPermissions: z.strictObject({
    add: z.array(z.string()), remove: z.array(z.string()),
  }).partial().optional(),

  // 应用页签可见性。
  tabPermissions: z.record(AppName, z.enum(['visible', 'hidden', 'default_on', 'default_off'])).optional(),
});
```

格子名与权限集本身完全一致（`packages/spec/src/security/permission.zod.ts:358-596`、`:943-975`、`:1197-1250`），所以补丁就是一份"稀疏的权限集"。

**不能改的**：名字、显示名（走翻译）、`isDefault`（全体成员建议走已有的接受/拒绝）、`adminScope`（委派管理范围）、`rowLevelSecurity`（行级规则，S21，二期）、保护信封。

**校验规则**：

1. 只有权限集所属应用的配对定制包能写。`package` 必须是这个定制包的基座应用里的包。
2. 目标必须是应用包发的权限集。平台包的（`member_default`、`admin_full_access` 等，判定用 `permissionSetHolderIsPlatform`，`packages/core/src/security/security-catalog.ts:1029-1044`）拒绝。
3. 不能给应用权限集**新增**平台对象（`sys_` 前缀）的行。应用权限集里本来就有的平台对象行可以调整：委派管理类的应用权限集就带这样的行（`examples/app-showcase/src/security/permission-sets.ts:427-432`），客户应当能收紧它。
4. 字段键必须是 `对象.字段` 形式（权限集本身的规则，`examples/app-showcase/src/security/permission-sets.ts:72-76` 记录了不带对象前缀就完全不生效的事故）。
5. **合成后的结果**必须通过权限集自己的形状检查。例如"能编辑必须能读"（`permission.zod.ts:365-370`）：只关掉读、不关编辑的补丁在保存时拒绝，并说明要一起关。
6. **高权限底线**：如果这份权限集当前绑在全体成员或访客上，合成后的内容要过 `describeAnchorForbiddenBits`（`packages/spec/src/security/high-privilege.ts:247-257`）。不过就拒绝保存。这是唯一一种"放宽被拒绝"。
7. 其余的放宽和新增：不拒绝，要求确认标记，写审计。
8. 与应用当前值相同的格在保存时去掉；全空则删行。

**补丁怎么来**：管理员在页面上编辑的是整份权限集的样子，保存时把"编辑后的整份"发给一道**专门的服务器门**，服务器读应用原件、算"编辑后 − 应用原件"、写入或删除扩展行，然后返回合成结果和每一格的来源。不让浏览器自己算差：浏览器拿到的是翻译过的显示名，也拿不到未合成的应用原件。应用原件用注册表的 `getArtifactItem` 读（`security-catalog.ts:234-235`）。

**在哪里合成**：安全目录读取，`createSecurityCatalogReader` 里。

- `resolveReference`（`security-catalog.ts:868`）解析出一份应用包的权限集后，查这个包的配对定制包里有没有同名扩展行，有就返回合成后的定义。
- `list`（`:909`）和 `permissionHolderEntries`（`:883`）同样处理，保证"列表"和"按名字读"永远一致（这是该模块自己的原则，`:147-155`）。
- 合成结果按（应用定义对象，扩展定义对象）缓存，两者任何一个被注册表换掉就自然失效。合成定义保留应用的 `_packageId`，所以权限集的地址（包，名字）不变：个人授予行上记的包（`sys_user_permission_set.permission_set_package`）、启停台账都照旧对得上。

判权的两条读取链都经过这一个点，这是本设计能成立的关键事实：

| 读取链 | 位置 | 说明 |
|---|---|---|
| 解析阶段取功能权限、页签 | `resolve-authz-context.ts:1778-1794` `catalogSetBody` → `catalog.resolve` | 走目录 |
| 执行阶段取对象/字段/行级权限 | `packages/plugins/plugin-security/src/security-plugin.ts:2309-2338` `catalogSetLoader` → `resolveCatalogReference` | 走目录；并且有目录时它是**唯一**来源（`packages/plugins/plugin-security/src/permission-evaluator.ts:724-754`），启动时传入的权限集列表只用来排序（`:761-797`） |

其余读方的完整清单在第 6.2 节。

---
## 4. 场景目录

每个场景八项：(a) 业务情况 (b) 应用原声明 (c) 管理员在设置里怎么做 (d) 存下来的记录 (e) 生效结果与「查某个人能否访问」的回答 (f) 升级 (g) 恢复 (h) 结论。

结论记号：✅ 一期可交付（包括"按底线正确拒绝并指出该去哪改"）；⚠️ 可交付但有注意点；❌ 本期不做。频率：高/中/低。"卡"指第 5 节的最终卡号。

对话框和解释句子里的人名、人数、个别客户自建的权限集名字是示意，不是仓库里的数据。

解释句子沿用阶段一的句式：「能{操作}。来自：岗位「X」 → 权限集「Y」。」（`ui/packages/app-shell/src/views/setup/accessOverview/accessOverviewCopy.ts:142-153`），调整过的地方在后面加括号说明。

### 4.1 安装当天

#### S1 接受或拒绝应用给「全体成员」的建议

- (a) 装好 Showcase，应用建议把一份基础只读权限给所有成员。管理员逐条决定要不要。
- (b) `examples/app-showcase/src/security/permission-sets.ts:333-336`
  ```ts
  export const MemberDefaultPermissionSet = definePermissionSet({
    name: 'showcase_member_default',
    label: 'Showcase Member (Default)',
    isDefault: true,          // 只是建议，安装时不自动绑定
  ```
- (c) 设置 → 岗位 → 全体成员 → 「应用建议」，每条点「接受」或「不接受」。阶段一已有。
- (d) 不是扩展。是建议表里的一行状态（接受、拒绝、撤回），门是 `POST /security/suggested-bindings/:id/confirm|dismiss|reopen`（`packages/runtime/src/domains/security.ts:18-21`；页面读法见 `ui/packages/app-shell/src/views/setup/positions/positionsModel.ts:196-222`）。
- (e) 接受后每个内部成员都有这份权限集。解释：「能查看。来自：所有成员的基础权限 → 权限集「Showcase Member (Default)」。」外部成员不持有全体成员（`packages/core/src/security/resolve-authz-context.ts:2866-2882`），不受影响。
- (f) 厂商给这份权限集加对象：没调整过的格自动生效。厂商新发一份 `isDefault` 权限集：出现一条新的待决定建议，不自动生效。
- (g) 撤回接受即可。
- (h) ✅ 已有（阶段一）。高。无新卡；卡 3a 要保证接受时判断的是合成后的内容（见 S2）。

#### S2 安装当天先看默认值，改掉不合适的再接受

- (a) 管理员在访问总览里看到"所有成员都能新建询价"，公司不希望这样，想先关掉这一格再接受建议。
- (b) `examples/app-showcase/src/security/permission-sets.ts:343`
  ```ts
  showcase_inquiry: { allowRead: true, allowCreate: true },
  ```
- (c) 设置 → 权限集 → 搜「Showcase Member」→ 打开 → 「调整」→ 对象页签里「询价」一行取消勾选「新建」→ 保存 → 回到全体成员页接受建议。先接受再调整也可以，结果一样。
- (d) `com.example.showcase.custom` 里一行 `permission_extension`，行名 `showcase_member_default`
  ```ts
  { extend: 'showcase_member_default', package: 'com.example.showcase', basedOn: '0.1.0',
    objects: { showcase_inquiry: { allowCreate: false } } }
  ```
- (e) 成员不能新建询价，仍能查看。解释：「不能新建。权限集「Showcase Member (Default)」原本允许新建询价，本组织已调整为不允许。」接受建议时的高权限检查读的是目录里的定义（`packages/plugins/plugin-security/src/suggested-audience-bindings.ts:511`、`:692`），目录合成之后它判断的自然是调整后的内容；调整发生在接受之后时，由保存门的规则 6 再判一次。
- (f) 厂商给这份权限集新加一个只读对象：自动生效。厂商改「询价 × 新建」：仍是客户的"不允许"，升级提示列出。
- (g) 在这一格上点「恢复应用默认」，或整份「全部恢复」。
- (h) ✅ 高（每次装应用都会做一遍）。卡 3a、3b、5b。

### 4.2 对象的默认可见范围

#### S3 收紧「商机」：所有人可读写 → 仅负责人

- (a) 销售之间不应互相看到对方的商机。
- (b) `examples/app-crm/src/objects/opportunity.object.ts:12`
  ```ts
  sharingModel: 'public_read_write',
  ```
- (c) 设置 → 访问总览 → 「商机」行 →「默认谁能看到记录」选「仅负责人」→ 保存。保存前的对话框：
  > 改成「仅负责人」后，成员只能看到自己负责的商机，以及共享给自己的。
  > 「销售经理」岗位的 3 人目前只有"本人"范围，改完后看不到下属的商机。要让经理看全部，可以给「销售经理」加一项"查看全部商机"（见 S11）。
  > 商机明细跟随商机，一起收紧。
- (d) `com.example.crm.custom` 里 `object_extension`，行名 `crm_opportunity`
  ```ts
  { extend: 'crm_opportunity', sharingModel: 'private' }
  ```
  如果客户之前在 Studio 给商机加过 `region__c` 字段，这个键就写进那同一行里。
- (e) 共享服务读到的是 `private`，读过滤变成"负责人是我，或共享给我"。商机明细是 `controlled_by_parent`（`examples/app-crm/src/objects/opportunity-line-item.object.ts:22`），自动跟随。解释：「不能查看这条记录。对象「商机」默认仅负责人可见（本组织已调整；应用默认：所有人可读写）。这条商机的负责人是王芳，没有共享给他。」
- (f) 厂商后来改这个对象的默认可见范围：见 S8、S9。厂商给商机加字段、加校验：照常生效，互不相干。
- (g) 访问总览同一处点「恢复应用默认」。因为这是放宽，弹一次确认。
- (h) ✅ 高。卡 2a、2b。

#### S4 收紧「客户」：所有人可读写 → 所有人可读

- (a) 所有人都该能查客户资料，但只有负责的销售能改。
- (b) `examples/app-crm/src/objects/account.object.ts:11`
  ```ts
  sharingModel: 'public_read_write',
  ```
- (c) 访问总览 → 「客户」→ 选「所有人可查看，负责人可编辑」→ 保存。
- (d) ```ts
  { extend: 'crm_account', sharingModel: 'public_read' }
  ```
- (e) 读不过滤，写只认负责人。解释（编辑）：「不能编辑这条记录。对象「客户」默认所有人可查看、仅负责人可编辑（本组织已调整），这条客户的负责人不是他。」
- (f)(g) 同 S3。
- (h) ✅ 高。卡 2a、2b。

#### S5 放宽一个私有对象：「联系人」仅负责人 → 所有人可读

- (a) Showcase 的联系人默认只有负责人能看，公司希望通讯录全员可查。
- (b) `examples/app-showcase/src/data/objects/contact.object.ts:36`
  ```ts
  sharingModel: 'private',
  ```
- (c) 访问总览 → 「联系人」→ 选「所有人可查看，负责人可编辑」。因为是放宽，对话框要求确认：
  > 放宽后，所有有「联系人」查看权限的成员都能看到全部联系人，现在只有负责人和被共享的人能看到。受影响：现有 41 人。
  > 外部成员和访客不受这次放宽影响。
- (d) `com.example.showcase.custom`
  ```ts
  { extend: 'showcase_contact', sharingModel: 'public_read' }
  ```
- (e) 有对象级读权限的内部成员都能看全部联系人。对象级权限是另一道门，没有读权限的人照样进不来（`examples/app-showcase/src/security/permission-sets.ts:358-365` 说明了两道门相互独立）。外部成员的默认范围被压到"仅负责人"（`packages/plugins/plugin-sharing/src/sharing-service.ts:318-339`），访客一律拒绝（同文件 `:879-890`），所以放宽不会漏到这两类人。应用自带的共享规则「关键客户合格联系人 → 经理」（`examples/app-showcase/src/security/sharing-rules.ts:103-114`）在读这一侧变得多余，不报错，访问总览里提示一句。解释：「能查看这条记录。来自：对象「联系人」默认所有人可查看（本组织已放宽；应用默认：仅负责人）。」
- (f) 厂商后来也改成所有人可读：客户的值与新默认相同，继续保留，升级提示里标"与应用默认相同，可以清理"。
- (g) 恢复应用默认即回到仅负责人。这是收紧，不用确认。
- (h) ✅ 中。卡 1（修订"环境只能收紧"）、2a、2b。今天这条路被拒：整件覆盖对象时放宽会被 `owd_widening_forbidden` 拒掉（`packages/plugins/plugin-security/src/object-posture-gate.ts:122-131`）。

#### S6 跟随主表的子表：「商机明细」

- (a) 管理员想单独把商机明细设成仅负责人。
- (b) `examples/app-crm/src/objects/opportunity-line-item.object.ts:22`
  ```ts
  sharingModel: 'controlled_by_parent',
  ```
- (c) 访问总览里「商机明细」这一行不提供下拉，显示「跟随「商机」」，点了跳到商机那一行。直接调接口会被拒绝，提示「子表的可见范围跟随主表，请调整「商机」」。
- (d) 不产生记录。
- (e) 解释：「能查看。这条明细跟随它所属的商机，他能看到那条商机。」
- (f) 厂商以后把它改成独立对象，那时才可以调整。因为从来没存过客户值，没有孤儿。
- (g) 不适用。
- (h) ✅ 按底线拒绝并指路。中。卡 2a（规则 3）、2b。

#### S7 没有负责人字段的对象

- (a) 应用里有一个全公司共用的目录类对象（比如价目表），没有"负责人"这一说。管理员想把它设成仅负责人。示例应用里没有这样声明的对象，这里按平台规则说明：对象可以用 `ownership: 'org' | 'none'` 声明不要负责人字段（`packages/objectql/src/registry.ts:369`）。
- (b) 假设的应用声明：
  ```ts
  ObjectSchema.create({ name: 'crm_price_book', ownership: 'org', sharingModel: 'public_read_write', … })
  ```
- (c) 访问总览里这一行不提供下拉，显示「这个对象的记录不按负责人区分，用权限集控制谁能用它」。
- (d) 不产生记录。
- (e) 没有负责人字段时读过滤和写过滤都直接放行（`packages/plugins/plugin-sharing/src/sharing-service.ts:899`、`:1050`），默认可见范围不起作用。如果允许保存，页面上显示"仅负责人"而实际全员可见，是最坏的结果。
- (f) 厂商以后给它加了负责人字段，才可以调整。
- (g) 不适用。
- (h) ✅ 按底线拒绝并指路。低。卡 2a（规则 4）、2b。

#### S8 客户调整之后，厂商又收紧了同一个对象

- (a) 客户在 S4 把「客户」设成所有人可读。CRM 4.1.0 出于合规把默认改成了仅负责人。
- (b) 升级后的应用声明：`sharingModel: 'private'`（原来是 `'public_read_write'`）。
- (c) 升级前，升级计划里多一条提示；升级后，设置 → 应用升级提示页出现一条：
  > 「客户」的默认可见范围：应用 4.1.0 改成了「仅负责人」。你的设置是「所有人可查看」，仍在生效，比应用新默认更宽。
  > [采用应用新默认] [保持我的设置]
- (d) 记录不变：`{ extend: 'crm_account', sharingModel: 'public_read' }`，`basedOn` 仍是旧版本。点「保持」会把 `basedOn` 更新成 4.1.0，这条提示不再出现。点「采用」就是删掉这个键。
- (e) 客户的值继续生效。解释里的括号变成「（本组织已调整；应用默认：仅负责人）」。
- (f) 就是本场景。
- (g) 「采用应用新默认」。
- (h) ⚠️ "以客户为准"的直接后果：厂商的安全收紧到不了改过这一格的客户。靠提示页加通知来补（风险 R2）。中。卡 7a、7b。

#### S9 客户调整之后，厂商又放宽了同一个对象

- (a) 客户在 S3 把「商机」设成仅负责人。CRM 新版把默认改成所有人可读。
- (b) 升级后的应用声明：`sharingModel: 'public_read'`。
- (c) 提示页：「「商机」的默认可见范围：应用改成了「所有人可查看」。你的设置是「仅负责人」，仍在生效。」同样两个按钮。
- (d) 记录不变。
- (e) 仍是仅负责人。厂商的放宽不会悄悄到达。
- (f) 就是本场景。
- (g) 「采用应用新默认」，因为是放宽，要确认。
- (h) ✅ 客户收紧过的东西不会被升级放开，正是要的效果。中。卡 7a、7b。

### 4.3 岗位

#### S10 给应用岗位加一份权限集

- (a) 销售代表也要用 Showcase 里的项目和任务，给「销售代表」岗位加上 Showcase 的贡献者权限集。
- (b) `examples/app-crm/src/security/sales-positions.ts:12-17`
  ```ts
  export const SalesRepPosition = definePosition({
    name: 'crm_sales_rep',
    label: 'Sales Representative',
    permissionSets: ['crm_sales_user'],
  });
  ```
- (c) 设置 → 岗位 → 销售代表 → 「权限集」页签 →「添加权限集」→ 搜「Showcase Contributor」→ 选中 → 保存。今天这个按钮只对客户自己的岗位出现（`ui/packages/app-shell/src/views/setup/positions/positionsModel.ts:118-120`），二期对应用岗位也出现。
- (d) `com.example.crm.custom` 里 `position_extension`，行名 `crm_sales_rep`
  ```ts
  { extend: 'crm_sales_rep', basedOn: '4.0.0',
    addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }] }
  ```
- (e) 岗位的生效权限集是 `crm_sales_user`（按 CRM 包解析，原口径）加 `showcase_contributor`（按写明的包解析）。岗位列表这一行标「已调整」，卡片上新加的那份标「本组织添加」。解释：「能编辑任务。来自：岗位「销售代表」 → 权限集「Showcase Contributor」（本组织添加到这个岗位）。」
- (f) 厂商给这个岗位再加一份权限集：自动出现（S32）。厂商删掉 `crm_sales_user`：客户加的那份还在。Showcase 被卸载：这份解析不到，不授予任何东西，启动报告和提示页点名（S30）。
- (g) 在那份权限集卡片上点「移除」，或整个岗位「恢复应用默认」。
- (h) ✅ 高（最常见的定制）。卡 4、5a。

#### S11 给岗位加单独一项权限，不用手工建权限集

- (a) S3 之后销售经理看不到下属的商机。管理员只想给「销售经理」加一项：查看全部商机。也可能是"让销售经理能删除商机"或"能导出"，形状相同。
- (b) `examples/app-crm/src/security/sales-positions.ts:19-24`、`:57`
  ```ts
  export const SalesManagerPosition = definePosition({
    name: 'crm_sales_manager', permissionSets: ['crm_sales_user'] });
  // crm_sales_user 里：
  crm_opportunity: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true },
  ```
- (c) 岗位 → 销售经理 → 「能做什么」页签 → 「添加权限」→ 选对象「商机」→ 勾「查看」并把范围选成「全公司」→ 保存。页面说明：「会为这个岗位建一份补充权限集「销售经理 · 补充权限」，只有这个岗位使用。」以后再加别的单项，都进同一份。
- (d) 两条记录。
  「组织定制」包（`com.objectstack.organization-customization`，只收岗位和权限集，`packages/spec/src/kernel/organization-customization-package.ts:46`、`:66-68`）里一份普通的客户权限集：
  ```ts
  { name: 'position_crm_sales_manager_extra', label: '销售经理 · 补充权限',
    objects: { crm_opportunity: { allowRead: true, readScope: 'org' } } }
  ```
  `com.example.crm.custom` 里 `position_extension`：
  ```ts
  { extend: 'crm_sales_manager',
    addSets: [{ name: 'position_crm_sales_manager_extra', package: 'com.objectstack.organization-customization' }] }
  ```
- (e) 并集：经理仍有 `crm_sales_user` 的全部，另加全公司范围的商机查看。解释：「能查看这条记录。来自：岗位「销售经理」 → 权限集「销售经理 · 补充权限」，范围是全公司。」
- (f) 补充权限集是客户自己的，升级不碰。厂商删了商机对象：补充权限集里出现无效引用，启动报告已经会列这一类（`packages/plugins/plugin-security/src/access-upgrade-report.ts:36-42`）。
- (g) 在「能做什么」里移除这一项；补充权限集空了就连同岗位上的引用一起删掉。
- (h) ⚠️ 可交付，但那份自动生成的权限集会出现在权限集列表里，要不要显示、叫什么名字需要你定（决定 5）。高。卡 4、5a。

#### S12 从应用岗位去掉应用自带的权限集

- (a) 「财务审批人」只是用来走审批的，不应该有销售的增删改权限。应用却给了它整份销售权限集。
- (b) `examples/app-crm/src/security/sales-positions.ts:32-37`
  ```ts
  export const FinanceApproverPosition = definePosition({
    name: 'crm_finance_approver',
    label: 'Finance Approver',
    permissionSets: ['crm_sales_user'],
  });
  ```
- (c) 岗位 → 财务审批人 → 「权限集」→ 「CRM 销售用户」卡片上点「移除」→ 保存对话框给出实际影响（S23）→ 确认。
- (d) ```ts
  { extend: 'crm_finance_approver', basedOn: '4.0.0', removeSets: ['crm_sales_user'] }
  ```
- (e) 这个岗位不再发任何权限集，岗位本身还在，成员不变，审批照样找这个岗位的人（S25）。卡片位置显示一条灰色的「CRM 销售用户 — 已从这个岗位移除」，可以点回来。解释：「不能编辑客户。岗位「财务审批人」原本带权限集「CRM 销售用户」，本组织已从这个岗位移除。」
- (f) 厂商给这个岗位加了新的权限集：自动出现。厂商自己也去掉了 `crm_sales_user`：客户这条移除变成孤儿，不影响结果，提示页给「清理」。厂商把 `crm_sales_user` 改了名：见 S34，这是需要人看的情况。
- (g) 点灰色条上的「恢复」。
- (h) ✅ 中。卡 4、5a。

#### S13 整个停用一个应用岗位

- (a) 公司不设「客户联络人」这个岗位，不想让任何人通过它拿到权限。
- (b) `examples/app-showcase/src/security/positions.ts:84-89`（`showcase_client_liaison`）。
- (c) 岗位 → 客户联络人 → 「停用」。已有功能。
- (d) 启停台账里的一行，不是扩展。停用的岗位不授予任何东西，名字也从持有的岗位里去掉（`packages/core/src/security/resolve-authz-context.ts:2917-2933`、`:2972-2974`）。
- (e) 成员保留，权限没有。解释里显示"岗位已停用"（解释引擎已有这一类，`packages/plugins/plugin-security/src/explain-engine.ts:844`）。
- (f) 停用按名字保存。厂商给岗位改名会让新名字默认是启用状态；启动报告已经把这种情况列为"疑似被重新启用"（`packages/plugins/plugin-security/src/access-upgrade-report.ts:20-28`）。
- (g) 「启用」。
- (h) ✅ 已有。低。无新卡。停用的岗位上如果有调整记录，记录保留，启用后继续生效。

#### S14 把调整过的岗位恢复成应用默认

- (a) S10 到 S12 的调整做乱了，想回到应用原样。
- (b) 应用原声明不变。
- (c) 岗位页右上角「已调整」标记旁边 →「对照应用默认」并排看差异 →「恢复应用默认」→ 确认。对话框列出会发生什么：「去掉你添加的 1 份权限集；恢复应用自带的 1 份权限集。影响 5 位成员。」
- (d) 删除 `position_extension` 那一行。S11 自动生成的补充权限集如果不再被任何岗位使用，一并询问是否删除。
- (e) 回到应用声明。历史版本还在，恢复错了可以从历史里找回来。
- (f) 恢复后完全跟随升级。
- (g) 就是本场景。
- (h) ✅ 中。卡 4、5a。

### 4.4 权限集的内容

#### S15 对所有使用这份权限集的岗位，去掉「客户」的导出（或删除）

- (a) 公司规定任何销售都不能导出客户名单。
- (b) `examples/app-crm/src/security/sales-positions.ts:51-55`，这份权限集被三个岗位使用（同文件 `:16`、`:23`、`:36`）
  ```ts
  export const SalesUserPermissionSet = definePermissionSet({
    name: 'crm_sales_user',
    objects: {
      crm_account: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true },
  ```
- (c) 设置 → 权限集 → 「CRM 销售用户」→ 「调整」→ 对象页签「客户」行取消勾选「导出」→ 保存。对话框：
  > 这份权限集被 3 个岗位使用：销售代表、销售经理、财务审批人，共 18 人。他们都将不能导出客户。
  > 其中 0 人还能通过别的来源导出。
- (d) `com.example.crm.custom` 里 `permission_extension`，行名 `crm_sales_user`
  ```ts
  { extend: 'crm_sales_user', package: 'com.example.crm', basedOn: '4.0.0',
    objects: { crm_account: { allowExport: false } } }
  ```
- (e) 三个岗位的人都不能导出客户，其余照旧。解释：「不能导出。权限集「CRM 销售用户」原本允许导出客户，本组织已调整为不允许。」
  关于"删除"：这份示例权限集本来就不给删除（`allowDelete: false`）。应用给了删除时做法完全一样，格名是 `allowDelete`。示例里真正带删除的一格是 `showcase_ops` 的 `showcase_project_membership`（`examples/app-showcase/src/security/permission-sets.ts:253`）。
- (f) 厂商给这份权限集加一个新对象（比如报价单）：自动生效。厂商改「客户 × 导出」这一格：客户的"不允许"不变，提示页列出。
- (g) 这一格上点「恢复应用默认」。
- (h) ✅ 高。卡 3a、3b、5b。

#### S16 隐藏一个字段（预算，相当于"成本价"）

- (a) 项目的预算数字不该让普通贡献者看到。
- (b) `examples/app-showcase/src/security/permission-sets.ts:77-81`
  ```ts
  fields: {
    'showcase_project.budget': { readable: true, editable: false },
    'showcase_project.spent': { readable: true, editable: false },
    'showcase_project.budget_remaining': { readable: true, editable: false },
  },
  ```
- (c) 权限集 → 「Showcase Contributor」→ 「调整」→ 字段页签 → 「项目.预算」取消「可见」。页面提示：「「剩余预算」是用预算算出来的，只隐藏预算可以被反推，建议三项一起隐藏。」（应用自己的注释说的就是这件事，同文件 `:309-312`。）
- (d) ```ts
  { extend: 'showcase_contributor', package: 'com.example.showcase',
    fields: {
      'showcase_project.budget': { readable: false },
      'showcase_project.spent': { readable: false },
      'showcase_project.budget_remaining': { readable: false },
    } }
  ```
- (e) 这三个字段从返回的记录里整个去掉，不是打码（同文件 `:288-291`）。解释：「看不到字段「预算」。权限集「Showcase Contributor」原本允许查看，本组织已调整为隐藏。」
- (f) 厂商给项目加了新的金额字段：没有任何权限集提到它，默认可见可改（`packages/plugins/plugin-security/src/access-upgrade-report.ts:43-47`）。提示页应当提醒"你隐藏了同一对象的金额类字段，这个新字段是可见的"。这一条做成普通提示即可。
- (g) 逐个字段或全部恢复。
- (h) ⚠️ 可交付。注意点是字段权限的并集规则与对象操作不同（S24）。中。卡 3a、3b、5b。

#### S17 给应用权限集加一个它原来没有的对象

- (a) 销售要能查看 Showcase 里的项目，但公司不想给他们整份 Showcase 贡献者权限。
- (b) `crm_sales_user` 里没有 `showcase_project`（`examples/app-crm/src/security/sales-positions.ts:54-68`）。
- (c) 权限集 → 「CRM 销售用户」→ 「调整」→ 对象页签底部「添加对象」→ 搜「项目」→ 勾「查看」。页面提示：「如果是想让这些人完整使用另一个应用，给岗位加那个应用的权限集更合适（见 S10）。」
- (d) ```ts
  { extend: 'crm_sales_user', package: 'com.example.crm',
    objects: { showcase_project: { allowRead: true } } }
  ```
- (e) 三个销售岗位都能查看项目。这一行在页面上标「本组织添加」。解释：「能查看项目。来自：岗位「销售代表」 → 权限集「CRM 销售用户」（「项目」是本组织添加到这份权限集的）。」
- (f) 厂商后来自己也加了 `showcase_project`：客户写过的格以客户为准，没写的格（比如导出）跟厂商。Showcase 被卸载：这一行指向不存在的对象，不授予任何东西，启动报告点名。
- (g) 移除这一行。
- (h) ✅ 中。卡 3a、3b、5b。

#### S18 改记录范围

- (a) 经理应当能处理所有询价，而不只是自己的。
- (b) `examples/app-showcase/src/security/permission-sets.ts:173`
  ```ts
  showcase_inquiry: { allowRead: true, allowEdit: true, allowExport: true, readScope: 'org', writeScope: 'own' },
  ```
- (c) 权限集 → 「Showcase Manager」→ 「调整」→ 「询价」行「可编辑范围」从「本人的」改成「全公司」。这是放宽，要确认。
- (d) ```ts
  { extend: 'showcase_manager', package: 'com.example.showcase',
    objects: { showcase_inquiry: { writeScope: 'org' } } }
  ```
- (e) 经理可以编辑任何人的询价。解释：「能编辑这条记录。来自：岗位「项目经理」 → 权限集「Showcase Manager」，可编辑范围是全公司（本组织已调整；应用默认：本人的）。」
  反方向同理：把高管的私人笔记查看范围从全公司收回到本人（同文件 `:187`），存 `{ showcase_private_note: { readScope: 'own' } }`。
- (f)(g) 同 S15。
- (h) ⚠️ 可交付。注意点：「本人及下属」「本部门」「本部门及以下」三档是企业版能力，开源版遇到这三档按"仅本人"处理（同文件 `:160-167`；`packages/spec/src/security/permission.zod.ts:37-43`）。下拉只能列出当前版本真正执行的档位，否则管理员选了"本部门"，实际变成"仅本人"。中。卡 3a、3b、5b。

#### S19 开关一项功能权限

- (a) 运营岗位不该能进「设置」。
- (b) `examples/app-showcase/src/security/permission-sets.ts:258`
  ```ts
  systemPermissions: ['setup.access', 'showcase.export_data'],
  ```
- (c) 权限集 → 「Showcase Operations」→ 「调整」→ 功能页签 → 取消「进入设置」。
- (d) ```ts
  { extend: 'showcase_ops', package: 'com.example.showcase',
    systemPermissions: { remove: ['setup.access'] } }
  ```
- (e) 运营的应用列表里不再有「设置」：应用声明了所需功能权限，要求持有的所有权限集合起来具备才显示（同文件 `:218-221`）。解释：「不能打开「设置」。权限集「Showcase Operations」原本带「进入设置」，本组织已去掉。」
  反方向：给经理加上「导出数据」，存 `systemPermissions: { add: ['showcase.export_data'] }`。如果这份权限集绑在全体成员上，加功能权限属于高权限位，保存被拒（规则 6）。
- (f) 厂商新增一项功能权限：自动带上。厂商删除了客户 `add` 过的功能权限：那一项成为无效引用，提示页点名。
- (g) 恢复这一项。
- (h) ✅ 中。卡 3a、3b、5b。

#### S20 恢复一格，或全部恢复

- (a) 调整做多了，想撤掉其中一处，或者整份回到应用原样。
- (b) 任意调整过的权限集。
- (c) 调整过的每一格旁边有一个小标记，悬停显示「应用默认：允许 · 恢复」。页头显示「已调整 3 处 · 对照应用默认 · 全部恢复」。「对照应用默认」并排显示两列，只列不同的格。
- (d) 恢复一格：从补丁里去掉这一格。全部恢复：删除这一行。
- (e) 恢复的格回到应用当前版本的值。如果这是放宽（应用值比客户值宽），弹确认。
- (f) 恢复之后跟随升级。
- (g) 就是本场景。恢复错了可以从版本历史里找回。
- (h) ✅ 高。卡 3b、5b。

#### S21 关掉厂商的行级规则

- (a) Showcase 规定贡献者只能看到分配给自己的任务，公司希望贡献者能看到所有任务。
- (b) `examples/app-showcase/src/security/permission-sets.ts:91-100`
  ```ts
  rowLevelSecurity: [
    { name: 'task_own_rows', object: 'showcase_task', operation: 'select' as const,
      using: 'assignee == current_user.email', enabled: true },
  ```
- (c) 一期页面上这些规则只读展示，不能开关。
- (d) 一期不存。二期的形状会是 `rowLevelSecurity: { task_own_rows: { enabled: false } }`。
- (e) 一期的替代办法：把这份权限集「另存为新的」，在副本里去掉规则，再用 S12、S10 把岗位换到副本上。代价是副本不跟随升级。
- (f)(g) 不适用。
- (h) ❌ 本期不做。行级规则是条件表达式，关掉一条等于放宽全部持有者的记录范围，而且多份权限集的规则怎样合并没有在本次读到，需要单独评估。低到中。二期（决定 6）。

### 4.5 「只对这一个岗位」减权

#### S22 销售代表不能导出客户，销售经理可以

- (a) 两个岗位用的是同一份权限集，只想对其中一个减。
- (b) `crm_sales_rep` 和 `crm_sales_manager` 都是 `permissionSets: ['crm_sales_user']`（`examples/app-crm/src/security/sales-positions.ts:16`、`:23`）。
- (c) **为什么在权限集上打补丁是错的**：补丁是对"这份权限集"生效的，三个岗位一起变（就是 S15）。经理也会失去导出。
  **一期就能用的办法**（两步，结果等价，而且仍然跟随升级）：
  1. 按 S15 在权限集上去掉「客户 × 导出」。
  2. 按 S11 给「销售经理」加一项「导出客户」。
  页面在 S15 的保存对话框里直接提供这个引导：「只想对部分岗位去掉？先对整份去掉，再给需要的岗位加回来。」
- (d) 一期存的是 S15 加 S11 的两种记录。二期真正的"岗位级补丁"形状：
  ```ts
  // position_extension，行名 crm_sales_rep
  { extend: 'crm_sales_rep',
    setPatches: { crm_sales_user: { objects: { crm_account: { allowExport: false } } } } }
  ```
  含义：通过这个岗位拿到的 `crm_sales_user` 是"减过的那一版"；通过别的岗位拿到的还是完整版。
- (e) 同时担任两个岗位的人仍然能导出，因为权限是并集。
- (f) 一期办法：两条记录各自按 S15、S11 的规则走。
- (g) 分别恢复两处。
- (h) ❌ 岗位级补丁本期不做，一期用两步法覆盖这个需求。二期难点：同一份权限集在一次请求里要以两种内容出现，而解析和执行两处都按（包，名字）去重（`packages/core/src/security/resolve-authz-context.ts:2998-3003`；`packages/plugins/plugin-security/src/security-plugin.ts:2333-2336`），请求内缓存的键也是名字加地址（`packages/plugins/plugin-security/src/security-plugin-permission-sets.ts:107-125`）。要给"岗位版"一个独立地址，牵动面大。中。卡 14。

### 4.6 并集陷阱

#### S23 从岗位去掉了，但别的来源还在给

- (a) S12 里从「财务审批人」去掉了销售权限集。但其中一位同时是「销售经理」，全体成员还有一份只读权限。管理员以为这些人都没有销售权限了。
- (b) 同 S12。
- (c) 保存对话框不只说"去掉了什么"，而是说"谁真的会失去什么"：
  > 从「财务审批人」移除「CRM 销售用户」。这个岗位有 3 人：
  > · 李娜 —— 将不能查看、新建、编辑客户、商机、线索。
  > · 张伟 —— 没有变化。他还担任「销售经理」，那个岗位也带这份权限集。
  > · 陈静 —— 将不能新建、编辑；仍能查看客户，来自全体成员的「CRM 只读」。
  > [查看明细] [仍然保存] [取消]
- (d) 同 S12。对话框的数据来自一次服务器计算：对这个岗位的每位成员，按"改之前"和"改之后"各解析一次，比较差异。
- (e) 就是对话框里说的。解释张伟：「能编辑客户。来自：岗位「销售经理」 → 权限集「CRM 销售用户」。」
- (f)(g) 不适用。
- (h) ✅ 高（每一次减权都会遇到）。卡 6a 提供计算，卡 5a、5b 使用。成员很多时只列出前若干人和总数。

#### S24 字段方向的并集陷阱

- (a) S16 隐藏了预算，但有人还持有另一份明确写着"可见"的权限集。
- (b) 字段权限的合并规则写在应用注释里（`examples/app-showcase/src/security/permission-sets.ts:279-286`）：只要持有的任何一份权限集提到这个字段，它就先按"不可见"进入合并；只有某一份明确写了可见，才重新打开。
- (c) 保存对话框：
  > 隐藏后，持有这份权限集的 9 人里有 2 人仍能看到「预算」，因为他们还持有明确允许查看的权限集「项目财务」。
  反过来，在某份权限集里把字段从隐藏改成可见时，对话框要说：「这会让同时持有「Showcase Client Liaison」的 1 人也看到预算，尽管那份权限集隐藏了它。」
- (d) 同 S16。
- (e) 按合并规则。
- (f)(g) 不适用。
- (h) ⚠️ 规则本身不改，只是必须在保存时说清楚，否则"隐藏"和"取消隐藏"都会出乎管理员意料。中。卡 6a、5b。

### 4.7 按名字的引用照常工作

#### S25 审批

- (a) 审批流指定"项目经理"岗位审批。客户调整过这个岗位之后审批不能断。
- (b) `examples/app-showcase/src/automation/flows/index.ts:257`
  ```ts
  approvers: [{ type: 'position', value: 'showcase_manager' }],
  ```
- (c) 不需要做任何事。
- (d) 无。岗位名字 `showcase_manager` 没变，岗位成员没变。
- (e) 审批人照旧是这个岗位的成员。即使客户把这个岗位的权限集全去掉了，待审批的人仍然能读到那一条待审记录：这是审批自己给的准入，与权限集无关（`packages/plugins/plugin-security/src/pending-approver-read-admission.ts:5-17`）。
- (f) 厂商给岗位改名：平台按 `renamedFrom` 搬成员；流程里的旧名字不会被改写，只在日志里列出（`packages/spec/src/identity/position.zod.ts:137-185`）。客户的扩展行是按旧名字存的，属于 S34 的孤儿。
- (g) 不适用。
- (h) ✅ 高。无新卡。同名整件覆盖和差异存储在这一点上一样好，这是"名字不变"带来的。

#### S26 共享规则

- (a) 应用把合格联系人共享给"项目经理"岗位。
- (b) `examples/app-showcase/src/security/sharing-rules.ts:103-114`
  ```ts
  object: 'showcase_contact',
  accessLevel: 'read',
  sharedWith: { type: 'position', value: 'showcase_manager' },
  ```
- (c) 不需要做任何事。
- (d) 无。
- (e) 规则继续把记录共享给这个岗位的成员。有一个联动要在保存时提醒：共享只在对方有对象级读权限时才看得见效果（同文件 `:96-101`）。如果客户从 `showcase_manager` 权限集里去掉了「联系人 × 查看」，对话框加一句：「共享规则「关键客户合格联系人 → 经理」把联系人共享给这个岗位，去掉查看权限后这条规则对他们不再起作用。」
- (f)(g) 不适用。
- (h) ✅ 中。提醒由卡 6a 提供。

#### S27 队列与分配规则

- (a) 应用声明的队列用岗位来定成员，分配规则把新记录派给队列。
- (b) 元数据类型表里的说明：声明的队列在岗位之后加载，因为队列成员引用岗位名字（`packages/spec/src/kernel/metadata-plugin.zod.ts:1361-1370`）。
- (c)(d) 不需要做任何事，不存任何东西。
- (e) 按名字引用，名字和成员都没变。
- (f)(g) 不适用。
- (h) ⚠️ 结论是"照常工作"，但队列和分配的执行代码这次没有逐行读（推断）。卡 4 的验收里加一条实测。低。

#### S28 应用和页面的可见性

- (a) 运营岗位不该在应用列表里看到 Showcase 主应用。
- (b) 应用名 `showcase_app`（`examples/app-showcase/src/ui/apps/index.ts:22`）。权限集可以对应用页签投"显示/隐藏"票，多份权限集按最高可见度合并（`packages/core/src/security/resolve-authz-context.ts:2987-2988`）。
- (c) 权限集 → 「Showcase Operations」→ 「调整」→ 应用页签 → 「Showcase」选「隐藏」。
- (d) ```ts
  { extend: 'showcase_ops', package: 'com.example.showcase',
    tabPermissions: { showcase_app: 'hidden' } }
  ```
- (e) 只持有这份权限集的人看不到这个应用。同样有并集陷阱：别的权限集投了"显示"就仍然显示，保存对话框照 S23 说明。靠"所需功能权限"控制的应用入口见 S19。
- (f)(g) 同 S15。
- (h) ✅ 中。卡 3a、5b。

### 4.8 多个应用

#### S29 客户自己的岗位，组合两个应用的权限集

- (a) 「大客户经理」既用 CRM 又用 Showcase。
- (b) 两个应用各自的权限集 `crm_sales_user`、`showcase_contributor`。
- (c) 设置 → 岗位 → 新建 → 起名 → 添加两份权限集。阶段一已有。
- (d) 「组织定制」包里一个普通岗位，不是扩展：
  ```ts
  { name: 'position_key_account_manager', label: '大客户经理',
    permissionSets: ['crm_sales_user', 'showcase_contributor'] }
  ```
- (e) 环境自己的岗位按"没有调用方"解析权限集名字（`packages/core/src/security/security-catalog.ts:84-92`）。两个应用如果各有一份同名权限集，这个名字会被拒绝解析并点名两个候选，不会猜。
- (f) 应用升级了权限集内容：自动生效，包括客户在 S15 里对那份权限集做的调整。
- (g) 直接编辑或删除自己的岗位。
- (h) ✅ 已有。高。无新卡。

#### S30 卸载一个带着调整的应用

- (a) 公司不用 Showcase 了，要卸载；它上面有 4 处权限调整，CRM 的岗位上还加过它的权限集（S10）。
- (b) 不适用。
- (c) 卸载应用时，平台先要求处理它的配对定制包：应用的定制包还在时不能卸载（ADR-0146 D3，`docs/adr/0146-*.md:526`）。对话框要列出定制包里有什么：
  > 「Showcase」上有：4 处权限调整、1 个默认可见范围调整、2 个自定义字段。卸载会一并删除。
  > 另外 2 处引用了 Showcase 的权限集，卸载后它们不再授予任何东西：岗位「销售代表」（添加的权限集「Showcase Contributor」）、岗位「大客户经理」。
- (d) 配对定制包连同里面的扩展行一起删除。别的应用的定制包里、组织定制包里指向 Showcase 的名字留着。
- (e) 留下的名字解析不到，不授予任何东西，不报错；启动时的引用报告点名（`packages/plugins/plugin-security/src/catalog-reference-report.ts:351`）。
- (f) 不适用。
- (g) 重新安装应用后，别处留着的引用自动重新生效；被删掉的定制包里的调整不会回来，除非事先导出过。
- (h) ⚠️ 可交付，注意点是卸载对话框必须列出这两类内容，否则管理员不知道丢了什么、哪里悬空了。低。卡 12。

#### S31 两个应用声明了重名的岗位

- (a) 两个应用都想叫 `sales_rep`。
- (b) 岗位是一名一槽，第二个包来占同一个名字时被拒绝（`packages/core/src/security/security-catalog.ts:112-116`）。正常情况下应用都带自己的前缀（`crm_`、`showcase_`），不会撞。
- (c) 这不是定制能解决的事：第二个应用装不上，由厂商改名。客户想"把两个应用的岗位合成一个"，做法是 S29。
- (d)(e)(f)(g) 不适用。
- (h) ✅ 平台已拒绝，本设计不改变。低。无新卡。

### 4.9 厂商升级

#### S32 厂商给岗位加了一份权限集

- (a) CRM 4.1.0 新增报价功能，给「销售代表」加了「报价用户」权限集。客户在 S10 给这个岗位加过东西。
- (b) 升级后的应用声明：
  ```ts
  definePosition({ name: 'crm_sales_rep', permissionSets: ['crm_sales_user', 'crm_quote_user'] })
  ```
- (c) 不需要做任何事。提示页有一条普通信息：「应用给「销售代表」新增了权限集「报价用户」，已生效。」
- (d) 客户的记录不变：`{ extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', … }] }`。
- (e) 生效：`crm_sales_user`、`crm_quote_user`、`showcase_contributor`。解释里新来的那份没有任何括号，它就是应用给的。
- (f) 就是本场景。
- (g) 不想要这份新权限集：按 S12 从岗位移除。
- (h) ✅ 中。卡 4、7a。这正是差异存储相对整件覆盖的主要好处。它与 12 月 14 日晚"岗位定制是整件覆盖，厂商新增不自动到达"那条裁决相反，需要你确认以哪条为准（决定 2）。受监管客户不接受"升级自动带来新授权"时，见 S47。

#### S33 厂商给权限集加了对象或字段

- (a) CRM 4.1.0 在销售权限集里加了报价单对象，并给客户对象加了一个"信用额度"字段的隐藏规则。客户在 S15 调整过这份权限集。
- (b) 升级后：
  ```ts
  objects: { …, crm_quote: { allowRead: true, allowCreate: true, allowEdit: true } },
  fields: { 'crm_account.credit_limit': { readable: false } },
  ```
- (c) 不需要做任何事。
- (d) 客户的记录不变：`{ objects: { crm_account: { allowExport: false } } }`。
- (e) 新对象、新的字段隐藏都自动生效；客户的"客户不能导出"继续生效。两边互不干扰，因为它们是不同的格。
- (f) 就是本场景。
- (g) 不适用。
- (h) ✅ 中。卡 3a。厂商对没改过的格做的安全收紧能自动到达，这是差异存储的第二个主要好处。

#### S34 厂商删除或改名了客户调整过的东西（孤儿）

- (a) 五种情况，危险程度不同。
- (b)(c)(d)(e) 逐项：

  | 厂商做了什么 | 客户原来的调整 | 升级后 | 危险 |
  |---|---|---|---|
  | 删除了权限集 `crm_sales_user` | 这份权限集的补丁 | 补丁指向不存在的东西，不起作用 | 无 |
  | 把权限集改名为 `crm_sales` | "客户不能导出"的补丁 | 新名字的权限集没有补丁，**导出重新被允许** | 高：客户的收紧悄悄失效 |
  | 岗位改名并声明了 `renamedFrom` | 岗位的加减记录 | 成员被平台搬到新名字（`packages/spec/src/identity/position.zod.ts:137-185`），加减记录留在旧名字上不起作用；如果客户减过权限集，**新名字的岗位又带上了它** | 高 |
  | 删除了客户隐藏过的字段 | 字段隐藏 | 那一格不起作用 | 无 |
  | 字段改名 | 字段隐藏 | 新名字的字段没有隐藏规则，**重新可见** | 高 |

- (f) 这些都必须在**升级之前**的升级计划里列出，而不是等升级之后。升级计划今天已经会把"应用删掉了被覆盖的条目"单列（`packages/objectql/src/package-upgrade-environment.ts:626-632`），但只读整件覆盖；要加一个读扩展的分支，逐格对照。启动报告今天已经有"孤儿"一类，针对启停台账（`packages/plugins/plugin-security/src/access-upgrade-report.ts:15-17`），同样要扩到扩展行。提示文案区分两种：「这处调整不再起作用」（无害）和「这处收紧在新版本里不再生效，请重新设置」（要处理）。对声明了 `renamedFrom` 的岗位，提供一键「迁到新名字」。平台不自动改写：现有的搬迁逻辑只搬成员，其他引用一律只在日志里列出（同上文件 `:176-181`），这里保持一致。
- (g) 无害的孤儿：一键清理。
- (h) ⚠️ 改名这三种是本设计里最容易出"悄悄放宽"的地方，靠升级前提示来补（风险 R4）。低到中（厂商不常改名，但 HotCRM 18.4.0 一次改过十二个岗位名，见同上文件 `:141-143`）。卡 7a、7b。

#### S35 厂商收紧了客户放宽过的格（安全修复）

- (a) 客户放宽了一处，厂商后来出于安全原因在同一处收紧。
- (b)(c)(d)(e) 按格的类型分三种：
  1. **开关型的格**（允许/不允许）。客户能放宽，说明应用值本来就是"不允许"，厂商在这一格上已经没有可收紧的了。真正会发生的是两步走：厂商某一版也改成"允许"（与客户相同，补丁保留），再下一版作为安全修复改回"不允许"。客户的"允许"仍然生效，提示页：
     > 「线索 × 删除」：应用 4.2.0 改成了「不允许」。你的设置是「允许」，仍在生效，比应用新默认更宽。[采用应用新默认] [保持我的设置]
  2. **多档的格**（默认可见范围、记录范围）。厂商可以越过客户的值，就是 S8。
  3. **厂商把整行拿掉了**（比如把线索对象从这份权限集里整个移除）。客户补丁里只剩 `{ crm_lead: { allowDelete: true } }`，合成出来是"能删除但不能读"，不合法（`packages/spec/src/security/permission.zod.ts:365-370`）。这一行整行不授予，提示页点名，要求客户重新设置或清理。
- (f) 就是本场景。
- (g) 「采用应用新默认」。
- (h) ⚠️ "以客户为准"的代价。必须做到三件事：升级前在计划里看得到、升级后提示页置顶、同时发通知给管理员（现成的投递通道 `packages/plugins/plugin-security/src/upgrade-report-delivery.ts`）。低。卡 7a、7b。

#### S36 厂商放宽了客户收紧过的格

- (a) 客户在 S15 关掉了客户导出。厂商某一版自己也关了，再下一版又打开。
- (b) 应用值：允许 → 不允许 → 允许。
- (c) 第二版时提示页说"与应用默认相同，可以清理"，客户没理会。第三版时提示页说「应用改成了「允许」。你的设置是「不允许」，仍在生效。」
- (d) 记录从头到尾不变：`{ objects: { crm_account: { allowExport: false } } }`。
- (e) 客户导出一直是不允许。
- (f) 就是本场景。这也是 2.1 节推论 1"升级时不自动清理补丁"的理由：如果第二版时平台替客户把这一格清掉了，第三版就会悄悄把导出放开。
- (g) 「采用应用新默认」，要确认。
- (h) ✅ 低。卡 3a、7a。

### 4.10 委派管理员、访客、外部成员

#### S37 委派管理员

- (a) 外勤部门有自己的委派管理员，可以在本部门范围内安排岗位成员、发指定的权限集。
- (b) `examples/app-showcase/src/security/permission-sets.ts:433-438`
  ```ts
  adminScope: {
    businessUnit: 'Field Operations', includeSubtree: true, manageAssignments: true,
    assignablePermissionSets: ['showcase_contributor', 'showcase_manager'],
  },
  ```
- (c) 委派管理员在设置里看得到岗位和权限集，但没有「调整」按钮。岗位发什么、权限集里有什么是环境级的定义，只有持有元数据管理权限的人能改，委派范围够不到（同文件 `:420-422`）。
- (d) 无。
- (e) 三个联动：
  1. 主管理员调整了清单里的权限集（如放宽 `showcase_manager`）：委派管理员能发出去的东西随之变大。保存对话框加一句：「这份权限集在「外勤委派管理员」可分配的清单里。」
  2. 委派范围本身（`adminScope`）不在可调整的内容里。
  3. 清单是按名字和包判断的（`packages/plugins/plugin-security/src/delegated-admin-gate.ts:343`、`:1826-1840`），名字不变，所以清单继续有效。
- (f)(g) 不适用。
- (h) ⚠️ 可交付。注意点：主管理员给岗位加了一份不在清单里的权限集之后，委派管理员还能不能把人安排到这个岗位上，这次没有读到对应判断（推断：能，因为清单只管直接发权限集）。卡 4 验收里实测并写明。低。卡 4、5b。

#### S38 访客

- (a) 没登录的访问者通过公开表单提交线索。
- (b) 访客岗位是内置的；今天没有任何入口把权限集绑到访客上（`examples/app-showcase/src/security/permission-sets.ts:395-398`）。公开表单靠表单自己的授权工作，不靠权限集（`examples/app-crm/src/security/sales-positions.ts:76-80`）。
- (c) 访客岗位没有「调整」。
- (d) 无。
- (e) 放宽对象的默认可见范围不会影响访客：访客在记录共享这一层一律拒绝（`packages/plugins/plugin-sharing/src/sharing-service.ts:879-890`）。唯一沾边的是公开表单按名字请求的 `guest_portal` 权限集，它的字段规则会用来遮蔽表单返回的内容（`examples/app-crm/src/security/sales-positions.ts:82-87`）。对这份权限集的调整只应允许收紧字段（推断：需要在卡 3a 里把"被访客入口按名字请求的权限集"也纳入访客级检查）。
- (f)(g) 不适用。
- (h) ✅ 低。卡 3a 的一条验收。

#### S39 外部成员（门户用户）

- (a) 客户门户的外部用户通过「客户门户用户」岗位拿到一份很窄的权限集。公司想让他们也能看公告之外的项目进度。
- (b) `examples/app-showcase/src/security/positions.ts:97-102`、`permission-sets.ts:400-407`
  ```ts
  definePosition({ name: 'showcase_client_portal_user', permissionSets: ['showcase_guest_portal'] });
  definePermissionSet({ name: 'showcase_guest_portal',
    objects: { showcase_announcement: { allowRead: true }, showcase_inquiry: { allowCreate: true } } });
  ```
- (c) 权限集 → 「Showcase Guest Portal」→ 「调整」→ 添加对象「项目」勾「查看」。对话框多一句醒目的提示：
  > 这份权限集由外部成员持有（岗位「客户门户用户」，7 人）。外部成员只能看到自己负责的或明确共享给他们的记录，默认可见范围对他们不放开。
- (d) ```ts
  { extend: 'showcase_guest_portal', package: 'com.example.showcase',
    objects: { showcase_project: { allowRead: true } } }
  ```
- (e) 外部成员获得「项目」的对象级读权限，但只看得到共享给自己的项目：对外部成员，对象的默认可见范围被压到"仅负责人"（`packages/plugins/plugin-sharing/src/sharing-service.ts:318-339`）。他们不持有全体成员（`packages/core/src/security/resolve-authz-context.ts:2866-2882`），所以 S1、S2 的任何调整都到不了他们。
- (f)(g) 同 S17。
- (h) ⚠️ 可交付。对外部成员持有的权限集放宽，按裁决是"确认加留痕、不拒绝"；要不要比照访客加一道更严的检查，这次按不加处理，只加强提示。低。卡 3b、5b。

### 4.11 人员

#### S40 个人例外

- (a) 销售助理临时需要一周的销售权限。
- (b) 应用权限集 `crm_sales_user`。
- (c) 权限集 → 「CRM 销售用户」→ 「个人例外」→ 添加 → 选人、到期日（默认 30 天）、原因。阶段一已有：到期日和原因在添加时必填（`ui/packages/app-shell/src/views/setup/permission-sets/exceptions/exceptionsModel.ts:28`、`:154-164`）。
- (d) `sys_user_permission_set` 一行，带 `valid_until` 和 `reason`。不是扩展。
- (e) 这个人拿到的是**调整后**的权限集：个人授予和岗位授予读的是同一个目录定义。解释：「能编辑客户。来自：个人例外（到 2027-01-16） → 权限集「CRM 销售用户」。」
- (f) 同 S33。
- (g) 「结束例外」把到期日设成现在，不删行（同文件 `:13-16`）。
- (h) ✅ 已有。中。注意点：必填目前只在页面上看到，服务器端是否也强制这次没有核对（推断：没有），卡 13 的走查里加一条。

#### S41 成员调岗、改有效期

- (a) 张伟从「销售代表」升为「销售经理」；或者只改他在岗位上的到期日和所属部门。
- (b) 不适用。
- (c) 岗位 → 销售代表 → 成员 → 张伟这一行 →「调到其他岗位…」或直接改到期日、部门、说明。
- (d) 阶段一的界限是"成员行从不原地修改"：移除是删行，重新加入是先删已结束的行再写新行，两次请求（`ui/packages/app-shell/src/views/setup/positions/members/MembersTab.tsx:33-42`）。两次请求之间失败，这个人就既不在旧岗位也不在新岗位。二期把"删旧行、写新行"放进一次请求。跨对象批量接口本身只支持整体成功或整体失败（`packages/rest/src/cross-object-batch-failed-operation.test.ts:14-15`）。
- (e) 要么全部完成，要么什么都没变。委派管理员做这件事时，两步各自过委派管理门，任一步被拒则整体不做。
- (f)(g) 不适用。
- (h) ✅ 中。卡 8。与三种扩展无依赖，可以最先开工。

### 4.12 运维

#### S42 审计：谁改了什么

- (a) 审计员问：谁在什么时候把客户导出关掉的，原因是什么。
- (b) 不适用。
- (c) 权限集页 →「调整记录」：
  > 2026-12-20 11:12 张伟：「客户 × 导出」允许 → 不允许。说明：合规要求。
  > 2026-12-22 09:40 李娜：「线索 × 删除」不允许 → 允许。**放宽**。说明：清理重复线索。
- (d) 每次保存在版本历史表里留一行（字段见 `packages/metadata-core/src/objects/sys-metadata-history.object.ts:60-220`）：
  ```ts
  { type: 'permission_extension', name: 'crm_sales_user', package_id: 'com.example.crm.custom',
    version: 2, operation_type: 'publish',
    recorded_by: 'usr_zhangwei', recorded_at: '2026-12-20T03:12:44Z',
    change_note: '合规要求',
    checksum: 'sha256:9f2c…', previous_checksum: 'sha256:41ab…',
    metadata: '{"extend":"crm_sales_user","package":"com.example.crm","objects":{"crm_account":{"allowExport":false}}}' }
  ```
  时间线上的"哪一格从什么变成什么"是比较相邻两版得出的，不另存。
- (e) 放宽和新增的保存要带确认标记，时间线上加粗标「放宽」。恢复应用默认也是一条记录。
- (f) 升级本身不写这张表里客户的行；「采用应用新默认」是客户的一次保存，会写。
- (g) 从任意历史版本恢复。
- (h) ✅ 中。卡 3b（确认标记与说明）、5b（时间线）。同样适用于岗位和默认可见范围。

#### S43 从开发环境导出，导入到生产环境，两边应用版本不同

- (a) 在测试环境（CRM 4.1.0）调好权限，导出后装到生产环境（CRM 4.0.0）。
- (b) 不适用。
- (c) `os package export --out ./export`，得到按安装顺序编号的目录（`packages/cli/src/commands/package/export.ts:9-21`）：
  ```
  export/01-com.example.crm/objectstack.json          （市场包才有；部署自己用代码注册的包不导出）
  export/02-com.example.crm.custom/objectstack.json   （里面有三种扩展行）
  export/03-com.objectstack.organization-customization/objectstack.json   （客户自己的岗位、权限集，含 S11 的补充权限集）
  ```
  在生产环境按编号安装。
- (d) 定制包声明对应用的依赖范围是"同一个大版本"（`packages/spec/src/kernel/customization-package.ts:190-216`），所以 4.1 上做的定制可以装到 4.0 上。
- (e) 每一格存的是绝对值而不是"相对默认的变化"，所以应用版本不同也不会算错：客户写了什么，生效就是什么。指向 4.0 里还不存在的对象、权限集的格暂时不起作用，生产环境升到 4.1 后自动生效。安装时给出提示：「这份定制是在 4.1.0 上做的，这里是 4.0.0。2 处调整指向这个版本没有的内容，暂不生效。」
- (f) 生产环境以后升级：按 S32 到 S36。
- (g) 不适用。
- (h) ⚠️ 可交付。两个注意点：安装定制包会不会整包替换掉生产环境原有的调整，这次没有读到（推断：会），安装前要提示；S11 的记录分在两个包里，必须两个都装。低到中。卡 7a（安装时的提示）、13（走查）。

#### S44 已经用「另存为新的」做过克隆的环境

- (a) 有的环境在二期之前已经用克隆办法定制过：克隆了应用权限集、改了副本、把岗位换到副本上。
- (b) 不适用。
- (c) 不自动迁移。副本照常工作。在副本页面上加一句说明：「这是「CRM 销售用户」的副本，不跟随应用升级。现在可以直接调整应用原件。」
- (d) 不变。克隆今天不记录来源（`packages/plugins/plugin-security/src/access-upgrade-report.ts:53-56`），所以平台没法可靠地知道哪份是谁的副本；12 月 14 日"克隆记录来源，仅用于提醒"那条裁决落地之后才有依据。
- (e) 不变。
- (f) 副本不跟随升级；启动报告已经会提示"厂商新隐藏了某字段而客户的权限集没有"（同文件 `:43-47`）。
- (g) 二期可以做一个转换工具：比较副本和原件，预览差异，确认后写成对原件的补丁，把岗位和个人例外从副本改回原件，再删掉副本。难点是所有按名字指向副本的地方都要改写，所以不能自动做。
- (h) ⚠️ 一期只做说明，不做迁移。另有一类更老的遗留（锁定之前产生的同名覆盖行）与本设计无关：有这种行的环境启动会被拒，由离线命令 `os migrate security-catalog-overlays` 列出并删除（`packages/plugins/plugin-security/src/packaged-permission-set-overlay-detection.ts:16-19`）。扩展行是另一种类型，不应被这条命令扫到（推断），卡 3a、4 的验收各加一条。低。

#### S45 代码声明的包与存在数据库里的包

- (a) 三种包，客户的操作方式不同。
- (b)(c)(d)(e)

  | 包的来历 | 设置里的岗位、权限集 | 存哪 |
  |---|---|---|
  | 已安装的应用（市场包，或部署用代码注册的包） | 只读，带「调整」 | 差异，存配对定制包 |
  | 客户在 Studio 里自己建的包（可写） | 直接可编辑，没有「调整」这回事。页面把可写包里的条目当作"自己的"（`ui/packages/app-shell/src/views/setup/positions/positionsModel.ts:103-120`） | 改定义本身 |
  | 「组织定制」包（设置里新建的岗位、权限集） | 直接可编辑 | 改定义本身 |

  部署自己用代码声明的包，Studio 里只读并提示去改代码（12 月 14 日裁决）；在设置里仍然可以像对待已安装应用一样调整，差异存在它的配对定制包里。导出时这个代码包本身不导出，它的定制包会导出（`packages/cli/src/commands/package/export.ts:9-12`）。
  代码包自己的 `objectExtensions` 里写 `sharingModel`、或代码包自带 `permission_extension`：在 `os validate`、构建和安装时拒绝，因为它不是配对定制包。
- (f)(g) 不适用。
- (h) ✅ 中。卡 2a、3a、4 各自的校验。

#### S46 停用配对定制包

- (a) 排查问题时，管理员想临时停用 CRM 的定制包。
- (b) 不适用。
- (c) 停用前的确认对话框必须列出权限方面的后果：
  > 停用后，这个应用上的全部调整暂时失效：
  > · 3 处收紧会失效，相关权限**恢复为应用默认**：客户不能导出；商机仅负责人可见；财务审批人不带销售权限集。
  > · 2 处放宽会收回。
  > 重新启用后全部恢复。
- (d) 不改任何记录。
- (e) 被停用的包，它的对象扩展在折叠时被扣掉（`packages/objectql/src/registry-object-registration.ts:700`），它的目录条目也不再被提供（`packages/core/src/security/security-catalog.ts:148-155`）。所以合成时找不到扩展，生效值就是应用默认。这与"补丁读不出来不回落到默认"不矛盾：这里是管理员看过后果后的明确决定。
- (f)(g) 不适用。
- (h) ⚠️ 可交付，关键是这个确认对话框。没有它，停用定制包等于悄悄放宽。低。卡 12。

#### S47 合规冻结：升级不得自动带来任何新授权

- (a) 受监管的客户要求：应用升级带来的每一项新权限（S32、S33）都要管理员确认后才生效。
- (b)(c)(d)(e)(f)(g) 本期不做。差异模型做得到：升级时由平台把"厂商新打开的每一格"自动写成客户的"关闭"补丁，把厂商新加到岗位的权限集自动写进 `removeSets`，管理员逐项放行。形状不用变，多一个按应用的开关和一段升级时的逻辑。
- (h) ❌ 暂缓。启动条件：出现第一个明确提出这个要求的客户，或者平台要做面向审计合规的版本。低。届时另立卡。

---
## 5. 任务复核

### 5.1 对原 9 张卡的逐张复核

| 原卡 | 原范围 | 复核结论 | 处理 |
|---|---|---|---|
| 1 ADR + 规格 | 写 ADR，同时落三种形状的规格 | ADR 该单独一张，而且要先合。规格不能跟它走：只声明不执行的键是 ADR-0049/0078 明令禁止的，注册表里就留着一段同类教训的注释（`packages/objectql/src/registry.ts:232-244`）。另外漏了三处要修订的文字（1.1 节差别 C）。 | 拆：ADR 留在卡 1，规格并入各自的机制卡 |
| 2 默认可见范围 | "加个键就行" | 低估。要动四处（形状、带出、按角色折叠、裁判），加一道按键写入的门、保存后重算共享规则、访问总览界面。服务器和界面可以并行。 | 拆成 2a、2b |
| 3 `permission_extension` | 类型加合成 | 最大的一张，也是风险最集中的一张。新类型要进分类表、类型注册表、包体集合、CLI 校验与编译、安装（照 `picklist_extension` 的先例，那次动了约 25 个源文件）。合成与"算差的门"是两件事，后者还带高权限检查和审计。漏了：元数据门给界面的装饰、读取点清点。 | 拆成 3a、3b |
| 4 `position_extension` | 类型加合成 | 漏了差别 D（每份权限集各自的解析口径），以及"所有读岗位权限集的地方走同一个函数"。 | 保留，范围补全 |
| 5 设置界面 | 岗位和权限集的调整界面 | 两块界面互不依赖，各自依赖不同的服务器卡。 | 拆成 5a、5b |
| 6 解释与实际影响 | 解释里标来源 | 漏了最重要的一块：保存前的"谁真的会失去什么"（S23、S24）。这是服务器计算，界面只是展示。 | 拆成 6a、6b |
| 7 升级提示 | 升级时提示冲突 | 现有的提示只读整件覆盖（`packages/objectql/src/package-upgrade-environment.ts:597-651`），启动报告只看启停台账和客户权限集（`packages/plugins/plugin-security/src/access-upgrade-report.ts:1-80`）。两处都要加读扩展的分支；提示页和一键操作是界面。 | 拆成 7a、7b |
| 8 成员行原地编辑 | 调岗、改有效期一次完成 | 范围准确。与扩展完全无关，可以第一天就开工。 | 保留 |
| 9 只对某个岗位减权 | 岗位级补丁 | 牵动面大（S22），而一期有两步法能覆盖需求。 | 移到二期，编号 14 |
| （缺） | —— | 停用和卸载定制包时的确认（S30、S46）没有卡。没有它，停用定制包等于悄悄放宽。 | 新增卡 12 |
| （缺） | —— | 没有整体走查。这次设计里有十来处标了「推断」，要靠实测落定。 | 新增卡 13 |

### 5.2 最终卡片清单

大小：S 约 1 天以内，M 约 1.5–2.5 天，L 约 4 天。单位是 agent 日。

#### 卡 1 · ADR：客户对已安装应用的权限自定义（M，1.5 天）

- 范围：新 ADR，写明第 2、3 节的模型和平台底线；同一个 PR 里修订被它取代的文字：ADR-0146 D6 第二条和 D10、ADR-0086 D1"环境只能收紧"一行（`docs/adr/0086-*.md:149`）、ADR-0005 安全类型一行（`:60`）、ADR-0094 D5-R、ADR-0090"不做减法权限集"的后果段、2026-08-24 锁定裁决的记录。另含三项实测，结果写进 ADR：改默认可见范围后共享规则是否自动重算；队列和分配按岗位名解析的实际路径；委派管理员对"带了清单外权限集的岗位"能否安排成员。
- 依赖：第 7 节的决定 1–4、7。
- 需要你手工合并（ADR 属于 L2）。
- 验收：ADR 合入；被修订的每处旧文字都指向新 ADR；三项实测有结论。
- 风险：裁决没定就开工，后面的卡全部返工。

#### 卡 2a · 默认可见范围：服务器（M，2 天）

- 范围：3.1 节全部。形状加键、带出、按角色折叠、裁判（保存、发布草稿、安装三处）、按键写入的门、保存后重算该对象的共享规则授予、对象整件保存那道门的提示文案改成"到设置的访问总览里调整"。
- 依赖：卡 1。
- 验收（都是外面看得见的行为）：
  1. 把 `crm_opportunity` 设成仅负责人后，另一位销售查询商机列表只返回自己负责的；解释接口说"本组织已调整"。
  2. 对 `crm_opportunity_line_item` 调接口返回拒绝，文字指向「商机」。
  3. 非配对定制包带这个键：`os validate` 报错，安装被拒。
  4. 停用 `com.example.crm.custom` 后同一查询返回全部商机；重新启用后恢复。
  5. 设成仅负责人后，一条已有的共享规则对存量记录立即生效，不用重启。
  6. Studio 里对同一对象有未发布的字段草稿时，设置里改默认可见范围成功，草稿原样保留。
- 风险：折叠放错位置变成任何扩展包都能写（失效方向：放开）。

#### 卡 2b · 默认可见范围：访问总览界面（S，1 天）

- 范围：访问总览每个对象一行的下拉、三种不能调的情况的说明（S6、S7、平台对象）、放宽确认、「已调整」标记和恢复。
- 依赖：卡 2a。可以先用假数据并行。
- 验收：S3–S7 每个场景照着点一遍，截图与本文描述一致；中英文文案齐全。

#### 卡 4 · 岗位调整：服务器（M，2.5 天）

- 范围：3.2 节全部。新类型（分类表一行、类型注册、包体集合、CLI、安装）、裁判、"岗位生效权限集"统一函数并替换 3.2 节表里的每个读方、岗位列表接口加「已调整」和应用原值、引用报告覆盖扩展里的名字。
- 依赖：卡 1。与卡 2a 并行。
- 验收：
  1. S10：加了 `showcase_contributor` 后，该岗位成员能编辑任务；`crm_sales_user` 的权限一项没少。
  2. 环境里另装一个也有 `crm_sales_user` 同名权限集的包，岗位原有的那份仍然解析到 CRM 包的（差别 D 的回归用例）。
  3. S12：移除后该岗位成员不能编辑客户；同时担任销售经理的人仍然能。
  4. 应用升级给岗位加了一份权限集，调整过的岗位上自动出现。
  5. 删掉扩展行，一切回到应用声明。
  6. `os migrate security-catalog-overlays` 不把扩展行当成要清理的覆盖。
- 风险：漏掉一个读方，那个地方看到的岗位内容与判权不一致。

#### 卡 3a · 权限集调整：类型与合成（L，4 天）

- 范围：3.3 节的类型和合成。开工第一步是按 6.2 节的清单把所有读取点过一遍并在 PR 里列出结论。新类型的全套接入；目录读取合成与缓存；补丁读不出来时该权限集不授予并报告；元数据门对设置返回合成结果加逐格来源，对 Studio 返回应用原件。
- 依赖：卡 1。建议排在卡 4 之后，因为两张卡改同一个目录读取文件。
- 验收：
  1. 手工放一行 S15 的扩展，三个销售岗位的成员导出客户被拒，其余操作照常。
  2. 同一行里故意写坏（比如未知的格名），这份权限集整体不授予，启动日志和提示页点名；不是回落到允许导出。
  3. 多节点部署里一个节点保存，另一个节点下一次请求就生效。
  4. 应用升级给权限集加了对象，自动生效；补丁里的格不变。
  5. 接受全体成员建议时，判断的是合成后的内容：补丁里加了高权限位的权限集不能被接受。
  6. 个人例外持有的也是合成后的权限集。
  7. 智能体的权限上限仍然在合成之后再收一次，不被补丁绕过。
- 风险：R1、R3。

#### 卡 3b · 权限集调整：保存门、底线、审计（M，2 天）

- 范围：接收"编辑后的整份"，算差，写或删扩展行；3.3 节校验规则 3–8；放宽要确认标记；说明写入版本历史；恢复一格、恢复全部。
- 依赖：卡 3a。
- 验收：
  1. 提交与应用原件完全相同的内容，不产生扩展行；已有的行被删除。
  2. 只关读不关编辑，被拒并说明原因。
  3. 对绑在全体成员上的权限集加"查看全部记录"，被拒；对普通岗位的权限集加同样的东西，带确认标记则成功，不带则返回"需要确认"。
  4. 每次保存在版本历史里多一行，带操作人和说明。
  5. 只有元数据管理权限的人能调用；委派管理员被拒。

#### 卡 6a · 解释与实际影响：服务器（M，1.5 天）

- 范围：解释接口加只读字段，标出某个结论来自客户调整以及应用原值；新接口"这次修改实际影响谁"，输入是拟议的修改，输出是按人列出的变化和仍然保留的来源（S23、S24、S26 的联动）。
- 依赖：卡 3a、卡 4。
- 验收：S23 的三个人得到对话框里那三种不同的回答；成员上千时接口在可接受时间内返回前若干人和总数。

#### 卡 5a · 岗位调整界面（M，1.5 天）

- 范围：应用岗位上出现「添加权限集」「移除」「添加权限」；已调整标记；对照应用默认；恢复；保存对话框接卡 6a。
- 依赖：卡 4；对话框依赖卡 6a，可以后接。
- 验收：S10–S14 逐个点通；列表用搜索，不出现按包切换；从设置不跳到 Studio。

#### 卡 5b · 权限集调整界面（M，2.5 天）

- 范围：应用权限集的「调整」模式，五个页签（对象、字段、功能、应用、行级规则只读）；每格的已调整标记和恢复；对照应用默认；调整记录时间线；记录范围下拉只列当前版本执行的档位。
- 依赖：卡 3b；对话框依赖卡 6a。
- 验收：S15–S20、S28 逐个点通；Studio 里打开同一份权限集看到的是应用原件、只读。

#### 卡 6b · 解释界面（S，1 天）

- 范围：访问总览和"查某个人"页面显示括号里的调整说明。
- 依赖：卡 6a。

#### 卡 7a · 升级提示：读取扩展（M，1.5 天）

- 范围：升级计划和启动报告各加一个读三种扩展的分支；分类为：仍在生效且与应用新值不同（区分客户更宽、客户更窄）、与应用新值相同、指向已不存在的东西（区分无害与"收紧失效"）；安装定制包时的版本差提示（S43）；给管理员发通知。
- 依赖：卡 2a、3a、4 各自落地后分三次接入，或最后一次接齐。
- 验收：S8、S9、S34 的五种情况、S35、S36 各造一个升级，升级计划在升级**之前**就列出对应条目；CLI 输出里也有。

#### 卡 7b · 升级提示页与一键操作（M，1.5 天）

- 范围：设置里的提示页；采用应用新值、保持我的设置、清理、迁到新名字。
- 依赖：卡 7a。

#### 卡 8 · 成员行原地编辑与调岗（M，1.5 天）

- 范围：S41。
- 依赖：无。
- 验收：调岗中途让第二步失败，这个人仍在原岗位；委派管理员越界调岗整体被拒。

#### 卡 12 · 停用、卸载定制包前的确认（S，0.5 天）

- 范围：S30、S46 的两个对话框和它们需要的清点接口。
- 依赖：卡 2a、3a、4。

#### 卡 13 · 整体走查、文档、示例（M，1.5 天）

- 范围：用 CRM 和 Showcase 两个示例应用把 47 个场景里标 ✅ 和 ⚠️ 的走一遍；本文所有「推断」逐条给出实测结论；管理员文档；个人例外的必填是否在服务器强制。
- 依赖：全部。

#### 卡 14 · 只对某个岗位减权（二期，L）

- 一期不做。启动条件：两步法在实际使用中被反复抱怨。

### 5.3 顺序与并行

```
          第 1 周                    第 2 周                      第 3 周
数据线    卡1(实测部分) → 卡2a ─────→ 卡7a ───────────────────→ 卡12
安全线    卡1(ADR) → 卡4 ──→ 卡3a ─────────→ 卡3b → 卡6a
界面线    卡8 → 卡2b → 卡5a ───────→ 卡5b ───────→ 卡6b → 卡7b → 卡13
```

- 默认可见范围（2a）和岗位（4）并行，权限集（3a）排在岗位之后，因为它们改同一个目录读取文件，并行会互相冲突。这也符合"先 2 和 4，后 3"的原定顺序。
- 界面线第一周不被服务器卡住：卡 8 没有依赖，卡 2b 可以先用假数据。
- 卡 1 是唯一需要你动手的关口。

### 5.4 总量

| 卡 | 天 | 卡 | 天 |
|---|---|---|---|
| 1 | 1.5 | 5b | 2.5 |
| 2a | 2 | 6a | 1.5 |
| 2b | 1 | 6b | 1 |
| 4 | 2.5 | 7a | 1.5 |
| 3a | 4 | 7b | 1.5 |
| 3b | 2 | 8 | 1.5 |
| 5a | 1.5 | 12 | 0.5 |
| | | 13 | 1.5 |

合计 26.5 个 agent 日（原估 20–22）。多出来的部分：保存前的实际影响计算（卡 6a）、停用确认（卡 12）、走查（卡 13）、默认可见范围的按键写入门和规则重算。三条线并行，日历约三周，前提是卡 1 在第一周前半合入。

---

## 6. 风险与读取点清单

### 6.1 风险登记

"失效方向"指这个风险发生时系统是放开了（客户以为收紧、实际没收紧）还是关上了（该有的权限没了）。放开更危险。

| 编号 | 风险 | 失效方向 | 怎么发现 | 怎么缓解 |
|---|---|---|---|---|
| R1 | 某个读权限集或岗位内容的地方没走合成后的目录读取，看到的是应用原件 | 放开（对收紧而言）；页面显示与实际不一致 | 卡 3a 开工先清点；每个执行面一条端到端用例：查询、导出、字段遮蔽、应用列表、解释 | 合成只放在目录读取这一个点；加一条架构检查，禁止在目录模块之外直接读注册表里的 `permission`、`position` 条目用于判权 |
| R2 | 客户放宽过的格挡住了厂商的安全收紧（S8、S35） | 放开，而且是模型有意为之 | 升级计划、启动报告、提示页、通知 | 四处都报；提示页置顶并标"比应用新默认更宽"；一键采用 |
| R3 | 补丁读不出来（数据损坏、形状版本不兼容）时该权限集整体不授予 | 关上，影响面是持有该权限集的所有人 | 启动报告、提示页、日志点名 | 保存时严格校验，尽量不让坏数据进来；主管理员靠平台内置权限集进入设置，不依赖应用权限集，所以总能进去修；提供"删除这份调整"的入口 |
| R4 | 厂商改名导致客户的收紧悄悄失效（S34） | 放开 | 升级前的升级计划 | 升级计划把"收紧失效"单列并要求确认；对声明了改名来源的岗位提供一键迁移 |
| R5 | 缓存或多节点不同步：一个节点保存了，另一个节点还在用旧内容 | 两个方向都可能，时间短 | 卡 3a 验收 3 | 扩展行的变更走现有的元数据变更信号（`packages/plugins/plugin-security/src/metadata-change-invalidation.ts:1-48`），它已经覆盖跨节点；合成缓存按对象身份失效 |
| R6 | 岗位合成时换了定义对象，导致整个岗位的权限集解析口径翻转（差别 D） | 关上：原有权限集在重名环境里解析不到 | 卡 4 验收 2 | 不生成新定义对象，口径随每份权限集携带 |
| R7 | 改默认可见范围后共享规则授予没有重算 | 关上：该看到的人暂时看不到 | 卡 2a 验收 5 | 保存后触发重算；卡 1 先实测现状 |
| R8 | 停用定制包悄悄放开所有收紧 | 放开 | —— | 卡 12 的确认对话框 |
| R9 | 默认可见范围的键被当成普通标量折叠，任何扩展包都能写 | 放开 | 卡 2a 验收 3 | 按角色折叠加裁判，两道 |
| R10 | 设置页整行回写对象扩展，冲掉 Studio 的字段草稿 | 数据丢失 | 卡 2a 验收 6 | 按键写入的门 |
| R11 | 对外部成员持有的权限集放宽（S39） | 放开，但受"外部成员默认仅负责人"保护 | 保存对话框 | 醒目提示；不拒绝（裁决） |
| R12 | 记录范围下拉列出了当前版本不执行的档位，选了之后实际变成"仅本人" | 关上 | 卡 5b 验收 | 只列执行的档位 |

### 6.2 读取权限集、岗位内容的地方

"走目录"指通过安全目录读取（卡 3a、卡 4 的合成点），合成落地后自动看到调整后的内容。

| # | 读方 | 位置 | 读什么 | 走目录 | 要做什么 |
|---|---|---|---|---|---|
| 1 | 判权解析：功能权限、页签 | `packages/core/src/security/resolve-authz-context.ts:1778-1794` | 权限集内容 | 是 | 无 |
| 2 | 判权执行：对象、字段、行级 | `packages/plugins/plugin-security/src/security-plugin.ts:2309-2338` | 权限集内容 | 是，且是唯一来源（`permission-evaluator.ts:724-754`） | 无 |
| 3 | 请求内的权限集缓存 | `packages/plugins/plugin-security/src/security-plugin.ts:1639`；键见 `security-plugin-permission-sets.ts:107-125` | 解析结果 | 间接 | 确认扩展行变更会让它失效 |
| 4 | 岗位绑定的权限集 | `resolve-authz-context.ts:1899-1913`、`:2935-2986` | 岗位定义 | 是 | 卡 4 改成统一函数 |
| 5 | 岗位列表的实际授予 | `resolve-authz-context.ts:2033` 起 | 岗位定义 | 是 | 同上 |
| 6 | 权限集被谁使用 | `resolve-authz-context.ts:2172-2183` | 岗位定义 | 是 | 同上 |
| 7 | 停用名单 | `resolve-authz-context.ts:1652` 起 | 启停台账 | 不涉及 | 无 |
| 8 | 全体成员基线的高权限检查 | `security-plugin.ts:2541-2550` | 启动时传入的权限集列表 | **否** | 卡 3a 核对：它判断的内容要改为合成后的 |
| 9 | 接受建议时的高权限检查 | `packages/plugins/plugin-security/src/suggested-audience-bindings.ts:511`、`:692`、`:1130` | 权限集内容 | 是 | 无，卡 3a 验收 5 |
| 10 | 解释引擎 | `packages/plugins/plugin-security/src/explain-engine.ts:863-871`、`:1701-1705`、`:1727-1731` | 两者 | 是 | 卡 6a 加来源 |
| 11 | 岗位访问说明 | `security-plugin-position-access.ts:456` | 岗位 | 是 | 卡 4 |
| 12 | 委派管理门 | `delegated-admin-gate.ts:343`、`:1054`、`:1826-1840` | 名字、清单 | 是 | 无（按名字） |
| 13 | 智能体账号授予的拒绝判断 | `agent-account-grant-refusal.ts:426` | 权限集内容 | 是 | 无 |
| 14 | 启动引用报告 | `catalog-reference-report.ts:351` | 两者 | 是 | 卡 4：覆盖扩展里的名字 |
| 15 | 启动升级报告 | `access-upgrade-report.ts:317`、`:468` | 两者 | 是 | 卡 7a 加扩展分支 |
| 16 | 应用权限集的锁 | `packaged-permission-set-lock.ts:227` | 注册表，直接读 | 否 | 无：只认身份，不读内容 |
| 17 | 冷启动的覆盖检查 | `packaged-permission-set-overlay-detection.ts` | 存储行 | 否 | 确认不把扩展类型算进去（推断） |
| 18 | 岗位改名搬人 | `position-renamed-holder-carry.ts:335`、`:574` | 注册表，直接读 | 否 | 无：只读改名声明 |
| 19 | 个人授予行的包戳记与回填 | `stored-permission-set-package-stamp.ts:209`、`:225`；`stored-permission-set-package-backfill.ts:139`、`:239-241` | 名字、包 | 是 | 无：地址不变 |
| 20 | 卸载包时清理权限 | `cleanup-package-permissions.ts:151` | 名字 | 是 | 卡 12 核对 |
| 21 | 目录回显 | `security-catalog-echo.ts:155`、`:161` | 元数据服务，直接读 | **否** | 这次没有细读（推断：只用于写入后的回显）。卡 3a 核对 |
| 22 | 最后一位管理员保护 | `packages/plugins/plugin-auth/src/last-admin-guard.ts:1231` | 名字 | 是 | 无 |
| 23 | 启停接口 | `packages/runtime/src/domains/catalog-activation.ts:604`、`:684` | 名字 | 是 | 无 |
| 24 | 无调用方的权限集名字解析 | `packages/objectql/src/callerless-permission-set-names.ts:106-115` | 名字 | 注册表 | 无 |
| 25 | 审批取岗位显示名 | `packages/plugins/plugin-approvals/src/approvals-plugin.ts:429-436` | 显示名 | 否 | 无 |
| 26 | 界面：设置的岗位、权限集列表与编辑页 | `ui/packages/app-shell/src/views/setup/positions/positionsModel.ts:8-12`；`permission-sets/permissionSetWrites.ts` | 元数据门 `GET /meta/permission`、`/meta/position` | **否** | 卡 3a、4：门对设置返回合成结果加来源 |
| 27 | 界面：Studio 权限集页 | `ui/…/studio-design/StudioPermissionSetPage.tsx:128` | 元数据门 | 否 | 保持应用原件、只读 |
| 28 | 界面：通用元数据编辑页 | `ui/…/metadata-admin/ResourceEditPage.tsx:1425` | 元数据门 | 否 | 卡 3a 核对它对应用权限集是只读 |
| 29 | 界面：能力受众、访问入口、建议标签 | `capabilityAudience.ts:177-178`、`accessPillarLanding.tsx:26`、`components/suggestedSetLabel.ts:48` | 元数据门，取名字和显示名 | 否 | 无 |
| 30 | 默认可见范围的读方 | 见 3.1 节表 | 折叠后的对象 | 不涉及 | 无 |

需要动手的是第 8、21、26、28 行；第 17 行要确认。其余要么已经走目录，要么只读名字。这张表是这次读代码得到的，不保证穷尽：卡 3a 的第一步就是用搜索重做一遍并把差异写进 PR。

---

## 7. 需要你决定的事

只列真正属于你的决定。实现细节不在这里。

### 决定 1 · 存储方式：最终确认

- 背景：12 月 14 日先后有两条关于存储的裁决（先是存「组织定制」包，后是在配对定制包里做整件同名覆盖），12 月 17 日又有"以客户为准，不取较窄者"。
- 选项 A（建议）：差异扩展存在应用的配对定制包，体验仍是原地同名修改。取代前两条存储裁决；客户自己新建的岗位和权限集仍在「组织定制」包。
- 选项 B：整件同名覆盖。实现更简单，但没碰过的格也不再跟随升级，厂商的安全收紧到不了，厂商新增的功能权限也到不了。
- 建议 A。客户看到的东西两种方案一样，差别只在升级时。

### 决定 2 · 厂商升级给调整过的岗位新增权限集，是否自动到达

- 这与 12 月 14 日晚"岗位定制是整件覆盖、厂商新增不自动加入"相反；与岗位效果图上那句"升级新加的权限集仍会加到这个岗位"一致。
- 选项 A（建议）：自动到达，提示页告知，不想要可以移除。
- 选项 B：不自动到达，逐项确认。这就是 S47 的合规冻结，建议作为以后的可选开关而不是默认。

### 决定 3 · 厂商收紧了客户放宽过的格

- 选项 A（建议）：客户的值继续生效；升级前、升级后、通知三处强提示；一键采用。
- 选项 B：厂商标为"安全修复"的收紧强制生效。这违背"以客户为准"，而且需要厂商一侧有可信的标记，现在没有。
- 建议 A，并接受风险 R2。

### 决定 4 · 平台底线的范围

- 建议保留的拒绝只有这些：全体成员和访客上的高权限位；平台内置的岗位、权限集、对象不可调整；子表跟随主表；没有负责人字段的对象不设默认可见范围；合成结果自相矛盾（如能编辑不能读）。
- 其余一切放宽和新增：确认加留痕，不拒绝。包括对外部成员持有的权限集放宽（S39）。
- 需要你确认这份清单，特别是外部成员这一条要不要比照访客加严。

### 决定 5 · 给岗位加单项权限时自动生成的补充权限集（S11）

- 选项 A（建议）：自动生成，在权限集列表里可见，名字固定为「〈岗位名〉· 补充权限」，标明"仅此岗位使用"，每个岗位最多一份。
- 选项 B：自动生成但在列表里隐藏。列表干净，但审计时会多出一份"看不见的权限集"。
- 选项 C：不自动生成，管理员自己先建权限集再加到岗位。最简单，但"给经理加一项删除权限"要走两个页面。
- 建议 A。

### 决定 6 · 放到二期的四件事

- 只对某个岗位减权（S22，一期用两步法）；厂商行级规则的开关（S21）；克隆副本转换工具（S44，已有副本不自动迁移）；合规冻结（S47）。
- 需要你确认这四件一期都不做。如果其中某件必须进一期，行级规则开关约加 2 天，岗位级补丁约加 4–5 天。

### 决定 7 · 补丁读不出来时的行为

- 选项 A（建议）：该权限集整体不授予，直到修复或删除这份调整。影响面是持有它的所有人，但不会放开任何东西。
- 选项 B：只忽略读不出来的那部分，其余按应用默认。影响面小，但等于在某些格上回落到应用默认，可能放宽。
- 选项 C：拒绝启动，像今天对遗留覆盖行那样。最严，但一行坏数据会让整个环境起不来。
- 建议 A。
