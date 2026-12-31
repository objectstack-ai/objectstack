# L1 审核清单细则

见 execution-duties.md 〈L1 审核〉;本文展开其判据,机械项现读 `l1-face.mjs --pr N`。

- 判决评论照下块,REWORK/REJECT 同形;⛔ 无他拼法。
```
## 席位核对
**ACCEPT** · head `SHA8` · read YYYY-MM-DDThh:mmZ
```

## 修后 delta

- delta 碰代码、测试断言或已发布契约面,或新 head 无下行所指记录(原记录凭 `Regen-provenance:` 续管亦然)⇒ L1 delta 照欠;改安全、权限或租户行为的代码,L1 delta 恒欠,L2 按面。
- 唯一免除(SKILL.md 〈审核两级〉):已有 L2 记录的 PR,新 head 落了写明纯文字与 diff 范围的达档 L2 delta PASS 记录(`contract-review.md`)⇒ ⛔ 不重过判断项;机械项现读后照上块落钉新 head 的 ACCEPT,点名该记录 id。

## PR 形态与卡片关系

- PR 存在、是 draft、目标 `main`,正文首行引用卡片。
- `Fixes #<n>` 仅当合并应当关卡;只落地了可实施的一半 ⇒ 必须 `Part of #<n>`。
- 切 `Part of` 的正文最易再武装自动关闭:否定句、记账句、引号包裹,解析器一律照关。
- 安全拼法 = 卡号旁零动词,关闭安排写进评论。
- 闭合关键词两读:翻 ready 前亲核首行、亲扫全正文,⛔ 关键词永不挨另一张 open 卡编号。
- `Part of` 收口的卡不会自动关,`pm:dispatched` 必须手工摘,动作要件见落地细则 B。
- ACCEPT 那一刻记进落地待办,⛔ 不留给下次巡检。

## 范围与 changeset

- 无 `content/docs/releases/` 改动、用户可见改动有 changeset、无卡外或超 `Scope-review:` 的文件。
- 种类非 `none` 或带 `(narrowing)`:`Skills-docs:` 行在且属实;`follow-up owed` 立卡改 `#N`;缺 ⇒ REWORK。
- changeset/CHANGELOG、`content/docs/**`、`apps/docs/**`:逐句核 diff,ACCEPT 点名所核句,⛔ 不起子代理。
- Tests/docs-only 按仓库分流:本仓库走 `skip-changeset` 标签,⛔ 不走空 changeset。
- 含读者可见生成产物时 dev 改选 changeset 亦对。
- dev 挂 `skip-changeset` 遭分类器拒 ⇒ 席位转维护者定夺,⛔ 不径自代挂。
- 其言与席位自核 tests/docs-only 俱备方挂,评论载两者;dev 报告 `deviations` 须逐字载被拒命令。
- 就地修范围外的邻接缺陷 ⇒ 四条件逐条核:同缺陷类、机械、无他人认领、同门禁族。
- 再核 claim 文件面同轮已修订、PR 正文点名该修并载证据;缺一条即判 REWORK。
- 已发布 = 各包 `files[]` 实际发运的内容;spec 发运 `src/**/*.zod.ts`,假 TSDoc/`.describe()` 即缺陷。
- `.js.map` 的 `sourcesContent` 不算已发布:构建关闭其内嵌源码,关闭前也不计。
- 本轮令其变假或触碰的已发布缺陷必修;只注意到、未触碰的立卡不修,记明已发布面。
- 每个被触及的包,`private: false` 即已发布 ⇒ 读 `package.json` 核 changeset 在不在。
- ⛔ 判据不是改动大小,也不是用户可见的感觉判断;⛔ 缺了不入队。
- 一次性 codegen/codemod/迁移脚本,产物即本 PR 自身 diff ⇒ ⛔ 不入仓,head diff 含它即判 REWORK。
- 它住 PR 分支历史或附件,审核人亲跑;证明读数写进 PR 正文。
- 不在此列:合并后还会再跑的工具,如门禁、regen 步骤、客户照迁移指南跑的 codemod。
- 移动/拆分重构净增远超纯移动:逐文件点清多出各块用途,记进 ACCEPT 评论;点不清判 REWORK。
- 非测试源文件已超 2,000 行又净增 >300 行:ACCEPT 点名为何进不了新模块,无理由 ⇒ REWORK。

## 测试与门禁证据

- 测试证据要有真实命令与通过输出,⛔ 不接受一句 tests pass。
- 测量类交付先看阳性对照:对照失败 ⇒ 该读数记 INCONCLUSIVE,⛔ 不入账。
- L1 审核项证据已销毁(评论、卡或 PR 答 404)⇒ 记 NOT MEASURED 并写因,⛔ 不记通过或无旗。
- 引 entry `.d.ts` 逐字节相同的读数必须同块带阳性对照,它只判名字集。
- 对 barrel 已转发符号的形状恒无效:`export *` 与 `export type { X } from` 都不复述形状。
- 判据是同块点名声明该符号的模块那份移动了的产物,或具名探针;缺则记 INCONCLUSIVE。
- 报告证据里有 git 本可回答的 API 读吗:`list_issues`/`search_issues` 一类,或重跑去重读数。
- ⛔ 不因此判 REWORK,但把这条记进 ACCEPT 评论。
- 翻 ready、挂 auto-merge 或入队前,亲核 Lint & Repo Gates 与 TypeScript Type Check 皆 `success`。
- 两 job 只是 required 地板,入队另要求全 check 绿(draft 缺 `Test Core`/`Test UI`,ready 才跑;第三种情形见 SKILL.md);跑法见 `true-green.md`。
- 收敛期转红走补丁轮续派原 dev,⛔ 不作 REWORK 的理由;重量级卡可在派发令写本单等 CI。
- 门禁读数钉当前 head:run `head_sha` 或 dev 所抄短 sha 不符 `head.sha`、或没抄 ⇒ 双向不入账。
- ⛔ 非当前 head 上的 `cancelled` 零动作、永不重跑:新推送自带全套 run。
- 席位核对门禁证据 = check-runs(名+结论);本地并集只证本地子集,⛔ 不替缺席者。
- `!` 或 `(narrowing)`:入队前核 head 上 `Dogfood battery (opt-in)` success;缺则挂 `needs:dogfood-battery`。
- 把发送或写挪到应答之后的 PR:dogfood 门禁不跑于 PR、跑于队列,全绿 PR 照样被队列弹出。
- ⇒ 入队前 grep `packages/qa/dogfood/test` 里应答后紧读该副作用的用例,同一 PR 改为有界等待。

## 界面质量

- diff 触界面 ⇒ 欠什么照 `dev-ui-quality.md` 判(按 diff,⛔ 不按 PR 自述);亲自打开 `## Screenshots` 的图,照它逐条判质量线。
- 所欠截图、宽度或验收点名的状态缺一 ⇒ REWORK;⛔ 不凭测试绿或 dev 自检放行。
- 客户会说简陋或坏了的界面 ⇒ REWORK,点名不过的那条。
- ACCEPT 评论点名所读截图与逐条结论。

## 断言与收益

- 收益穿过必经边界之后还在吗:价值主张依赖下游如实转发时,至少端到端验一次。
- 必经边界含 HTTP 错误信封、序列化、日志汇聚、跨进程传输;⛔ 不是每单都做。
- 裁决实施 PR:grep 消费层(REST 信封测试、objectql、runtime)确认旧立场零拷贝。
- 且真正非法形状的拒收断言仍逐字在。
- 拒收类用例的绿是不是它抛了的绿:判据是验收点含应当被拒收。
- 抽查 diff 里的拒收用例有没有断言 `code` 与 `status`(ADR-0112 信封)。
- 缺 `code`/`status` 断言判 REWORK 补齐,⛔ 不接受绿色输出。
- N 个包全绿要问清方向与时序,否则不算清扫证据;判据是含跨包签名收窄或契约收紧。
- 问一:filter 用的是前缀 `'...pkg'`(下游消费者)还是后缀 `'pkg...'`(上游依赖)。
- 问二:typecheck 之前建过依赖闭包吗;没建则读的是陈旧 `dist/*.d.ts`。
- 两问都没答案 ⇒ 以全仓门禁结论为准,或判 REWORK 要证据。

## 前提、停条件与删除

- dev 验证过前提吗;应用仓 diff 重写平台已有能力而无在案裁决 + 移除卡 ⇒ REWORK。
- dev 纠正 PM 要当众认:更正落在 PR 或 issue 评论,错前提的正文另立跟进卡。
- 报告清掉了它被要求停下的停条件 ⇒ 亲核证据再 ACCEPT,⛔ 不接受结论散文。
- 判据是它报的证据面(搜了什么、找到什么)加 PM 自己在 `origin/main` 上的复核。
- 验收判据本身也可被证伪:dev 用测量推翻字面判据、换上更强的不变量门禁照 ACCEPT。
- 但推翻过程必须写在 PR 正文并附 main 语料上的实测信噪比,否则按 REWORK 要证据。
- `+0/-0` 先疑 NUL,以 blob 定论;要求源侧写转义序列。
- 以死代码或不可达为由的删除,PM 先在 `origin/main` 用带引号精确名核引用面,再 ACCEPT。
- 卡的交付物含系统性 sweep 时,ACCEPT 评论把范围外产出成组列出并写明 sweep 判据。
