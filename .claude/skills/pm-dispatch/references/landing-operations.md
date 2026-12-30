# 入队与落地细则

## 入队与落地

- 条款②入队闸门:翻 ready / 入队前先取 PR 实际 diff。
- `--tier` 嫌疑行是提示非裁定;双肢命中任一 ⇒ 无达档 L2(条款②)PASS 在案 ⛔ 禁止入队。
- 路径肢 = diff 触及契约面 `packages/spec/src/**` 非测试,含 error-code-ledger、`*.zod.ts` 契约 schema。
- 声明肢 = 认领评论声明 `Clause-②: yes`,与路径无关;错误的 `no` 是可审计的假申报。
- 子代理起不来 ⇒ L2 缺席,PR 带 `needs:contract-review` 留 draft 队列外;旁路仅维护者逐次亲审
- DELIBERATE CORRECTION:逐 note `Changeset-correction: .changeset/FILE.md — REASON`,仅所列绿;⛔ 不等维护者,确认件点名每个被改 note:
- diff 只改 release 文字或注释者:派发席 ACCEPT 确认,逐句引改前与改后,免第二次同 head L2。
- 其余(含改代码)照全套:同 head 达档 L2 PASS 记录即确认,记录逐句判改写句。
- 无确认不入队;门禁不改
- 设计分叉进决策箱,席内 L2 ⛔ 不替代维护者裁定;外部评审链仅事后审计。
- 默认分支 push 即触发对外部署的仓,无验证层 ⛔ 不合并。
- 验证层 = 部署以 CI 为闸、发布后探测线上面、失败自动回滚并立卡。
- 该类仓落地 = 已发布且探测通过,⛔ 非 MERGED;跟到发布为止。
- 合并后工作流不在 PR 检查清单,按独立检查类登记分开读。
- ⛔ 不以人闸代探测。
- 落地记账:座位贴清单逐轮即时记;确需全仓核对用 `head:claude/` 过滤。
- 红/踢出在同一落地窗口处置:机器输入是 merge-queue triage 分诊评论。
- 判据只出自签名台账(锚点 issue),优先于现场判断;仅人工可升级。
- 疑似新 flaky 只留提请,⛔ 不自行加表;纯计数不记,仅改修法作用域才记。
- 四分支,head 未变只凭 flake 重投:已知 flaky ⇒ 原样重投;已修签名再现 ⇒ 判新问题重诊。
- 基上缺已合修复 ⇒ merge main 推新提交,重跑无效;新语种包落地致翻译门禁红同属此支。
- 新签名 ⇒ ⛔ 不重投,PR 与其 `Fixes` 卡各留全签名与初判;下条三事实全立可重投一次。
- 三事实:失败文件 import 闭包与 diff 不相交、队列基座同 shard 绿、首错是超时非断言。
- 每次处置留审计评论,重投写签名与台账依据或三行回执;同签名再弹即停,交下一席重诊。
- 插队(中继 `pr_enqueue_front`)限 ACCEPT 后三因之一,⛔ 不为图快越过同事:
- (a) 带着正把**他人** PR 踢出队列的签名之修复;(b) 是他车道 PR/卡具名前置(`Blocked-by`/串行行),该线经维护者或账户主人定为最高优先;(c) 账户主人点名插队。
- 送前先在 PR 贴审计评论点名字母与依据;一笔一 PR,同仓同时至多一个插队者在队。
- 中继另拒 draft、head 已移、受管面与发版 PR;读回非队首即 FAILED,⛔ 不重发,报维护者。
- 逾 3,000 行须授权批准在现 head,或维护者非席位签名评论点名现 head 承接(`approval_comment`)。
- 出队(中继 `pr_dequeue`)限三因:(a) 与基座冲突;(b) 自身改动致队列构建红,三事实判非 flake;(c) PR 正文签名尾行之席以签名评论自请。审计评论在先,回读离队且仍开未合才落地。
- 第四因 `stopped-job` 只由工作流发,⛔ 席位不发:出队后原样重投一次,再停同一步 ⇒ 先读该步。
- 该 op 实测离队见 `readings-queue.md`;在队受管面 PR 亦由落地席发(Prime Directive #14)。
- 谁入队谁看护;退回(自因红、FAIL/前两级、维护者要改)⇒同笔撤挂摘 `pm:awaiting-merge`,一轮内修;复审过再挂、入队,其间不补四件;flake/缺批准被踢不摘。
- 授权账号早先入队在案即批准(任一 head,其后该号要求修改即失效),踢出/变基同法。
- PR 侧红(非队列)同在本窗口处置:转 ready 后才红 ⇒ 推修前先退 draft(即撤挂),修后复审再落;义务与三步只住 `readings-ci.md`「红检查先读日志」。
- 挂 auto-merge/入队前读 `landing-k.mjs --pr N`:K(PRBASE 至 origin/main 首父提交数)与腿。
- PRBASE = 末次绿 PR 跑 Test Core 所印 `Affected-set diff base`,⛔ 不取该跑起始时刻;draft 的现 head 无绿跑 ⇒ 取 GitHub 测试合并的首父。
- K ≥ 40 ⇒ 先 merge main 等重跑绿,`behind` 例外;K ≥ 15 遇冲突或 PRBASE 后 main 碰本 PR 文件同;任何 K 同:标签 PR 遇 main 落新语种包;
- 或共享预算 PR 遇 main 碰同本输入/账本;两本 输入:账本
- `skills/**`:`scripts/check-skills-token-ratchet.mjs`;`ui/**/locales/en.ts`:`ui/scripts/check-eager-closure-budget.mjs`
- 标签即 `check-generated-translation-bundles`、`check-no-new-untranslated-declared-labels` 所计显示标签。

## 绿、必需集、两速与重挂

- 绿 = 承载门禁的 job `conclusion` 为 `success`,`in_progress` 不算;给红 PR 挂 auto-merge 只会藏红。
- 恒读两处:队列与 `origin/main`,读法住 `readings-queue.md`。
- 队列只强制必需集:名单住 `readings-ci.md`,全部 `check:*` 门禁在内;其余检查对队列只是 advisory,红也不拦合并(入队资格仍照 SKILL.md)。
- 必需检查按 check-run 名匹配,改名即静默脱闸 ⇒ 名字当契约。
- 两速:PR 跑快集,draft 的绿不含 `Test Core`/`Test UI`,转 ready 才起跑,已挂的 PR 等它们;队列另加 dogfood 分片,两套里只跑 `Test Core`;`main` 定时跑全量,push 跑两套加 main 独有 job。
- 队列构建红 ⇒ 踢出并掉 auto-merge:先照分诊评论按上节四分支诊断,准重挂者只挂一次,⛔ 不反射式重挂。
- 连带踢出无声:不在 `main` 也不在队列 = 已掉队。
- 先 ready 后挂:未入队的 PR 退回 draft 即掉 auto-merge。
- PR 上的陈旧红只有新提交能清(`git merge origin/main`),重跑无效。
- ⛔ 不试探 `gh pr merge` 会否被拒。
- 队列不可用 ⇒ 串行合并:远端 CI 全绿才合,合下一个前先变基其他 open 分支。
- 缘由见 `docs/agents/multi-agent-discipline.md`。

## A. 碰生成物的 PR:入队前先同步 + 整体重生成

- `merge=os-regen` 路径清单当场读 `grep os-regen .gitattributes`,唯一权威。
- ⛔ 不把该清单抄进派发令当常量;文档产物同在清单、同样被吞。
- 四步序走 `bash scripts/pm/os-regen-merge.sh`。
- 重生成后断言兄弟单条目都还在。
- 再查上一单实现体完好:`git grep` 带引号精确名对 `origin/main` 与实现文件。

## B. 跟到 MERGED 为止

- 车道 PM 的权责三件:验收(L1 清单)、首次入队、确认 MERGED;落地执行在案判决,非自批。
- 首次入队:ACCEPT 后挂 6–9 分钟 flip 定点,到点核门禁 job 结论。
- 绿(draft 不跑 `Test Core`/`Test UI`:ready 起跑,绿前不入队)即落地评论与 `pr_ready`+`automerge_enable` 一笔中继:`label-write --land`;未绿按阶梯重挂定点。`--land` 拒 `!`/`(narrowing)` PR,除非 head 上 dogfood 泳道(`needs:dogfood-battery`)为 success。
- 写节流拒(exit 10) ⇒ `write-pace.mjs --status` 现空槽再重试。
- CI 忙(exit 12)⇒ 含 `pr_ready`/`pr_update_branch` 的一笔整笔未发:到所印时刻原样重发。p0/p1、修 CI、发版不拦,维护者点名者挂 `ci:go-first`;数字只住 `ci-hold.mjs`。
- CI success webhook 不可靠:⛔ 不坐等、不忙轮询。
- undraft 429 ⇒ 卡记 `resets at`,到点一次重试裸 op(`rest-channel.md`),⛔ 不重发评论、不报阻塞。
- 落地遭分类器拒 ⇒ 停手、报维护者、卡记命令与拒因;⛔ 不换拼法、不退回 ccr 绕过。
- 落地评论 = 两个读数的探针表 + 一行状态变更(摘标/关卡/收口),⛔ 不复述 `## 席位核对`。
- 转 ready/入队前跑 `check-governed-merges.mjs --pr N`,判定读全文 ⛔ 不 tail/head;四件套照 SKILL.md。
- ⛔ 两层不由席位批准;清标即落地同受此闸。
- 行数线按单个 PR 计:该 PR additions+deletions(含生成物)>3000 即 Tier H;同卡别的 PR 各按自身定档。
- 唯一例外 `www.objectos.ai`:文件全属单篇 `content/blog/SLUG/` 及其 `scripts/covers/specs/SLUG.mjs`、行数出自该篇语种文件、无受管面 ⇒ 席照常落地不请人批;多碰一处(专题页、他篇回链、脚本)即照上行。
- 拆分仍交维护者,派发令 ⛔ 不写「停下提拆分」。
- 挂 auto-merge 同一动作里重测生成物漂移,⛔ 不复用更早的零;非零 ⇒ 按 A 的固定序。
- 零 `enqueued` 事件按序查三条:① `mergeable_state` 是否 `dirty`。
- ② enable-auto-merge 调用没落地,重发与效果验证序列见 `readings-queue.md`。
- ③ PR 碰 `.github/workflows/**`:令牌常驻 `workflows: write`,仍拒即授权漂移。
- MERGED 同笔收口:`Fixes` 卡代关亦摘标;`Part of` 卡剩余物落其车道一态并清 assignee;测量剩余物落测量 hold,hold 评论具名测量席与到期日,⛔ 不留无主停放;唯维护者能测者例外,照 awaiting 节立维护者卡(皆见 `state-machine.md`)。
- 一态 = `pm:queue`/`pm:blocked`+`Blocked-by:`/hold+`Restart-when:`。
- 同笔评论写清交付了什么、剩余归谁;摘态不补态写门拒收(`state-machine.md` 跨状态通则)。
- 每次合并后重拉车道盘点对账预期状态。
- 预期外从 open 消失的即被闭合关键词静默误关的卡;每次合并读 `sweep-closed-cards.mjs --pr N`。
- 落地后再核一次落地判据:队列合并同会静默吞并(见 A)。
- 验收要 staging 读数:合并后经中继派 cloud `deploy-staging.yml`,同合并仅一次,卡记运行号。
- cloud 发版候选恰为其 `main` 最新提交 ⇒ 席可经中继起其 `test.yml` 强制全量(`force_tests: true`),同候选仅一次,卡记缘由与运行号;他候选由人起。
- 送前核它 ref `main` 无在跑或排队 run(任何提交、来源):并发组后起取消前者,含每日全量;生产部署、tag、环境审批仍归维护者。
- 发版后义务见 `release-aftercare.md`。
- PR 至 MERGED 每看一眼(唤醒/巡检/报告前)读检查与 `mergeable_state`,`unknown` 重读:`pr-state.mjs`。
- `dirty` ⇒ 当即合 `origin/main` 推新提交,⛔ 不等冲突通知;未见非 `dirty` ⛔ 不报无需你做。此移 head 的撤挂重挂照 `contract-review.md` head 后移例外条。
- MERGED 或关闭即退订,同刻把 `mode:cloud` 派的会话 `archive_session`:限卡终局且报告已过 L1,⛔ 合并前不归档。
- 暂停或交接时在挂订阅清点进座位贴。
- main-red 约定①:见主干/队列全量红的席位先找锚卡,无则立 p0 锚卡(门类 ①),域随失败面。
- 认领并派止血,⛔ 不等分诊首触、不等维护者。
- 首道止血 = 回退引入红的提交(主干末绿与首红之间找),根因另立卡。
- p0 fix-forward 止血跳队,限机械、根因已核实;维护者可按 governed 例外人工直合一行修复。
- 全量红是归属车道的头等活:该车道下一个 PR 修它,其间 ⛔ 该车道别的 PR 不挂队列。
- 止血非机械 ⇒ 锚卡点名归属车道、敲其信箱 `Notify: main-red`;根因卡恒归该车道。
- main-red 约定②:一个失败 check 只锚一张卡,先立者赢,后见者评论到锚卡,⛔ 不另立。
- 约定③:锚卡一轮(`seat-lifecycle.md`)分诊无人认领 ⇒ 分诊与总监当轮轮报点名卡与归属车道。
- 再一轮无人认领 ⇒ 分诊贴标准认领行、派一个 os-dev 只做止血;每轮一张,分诊不成车道。
- 止血 PR 的 L1/L2 归车道席或总监,⛔ 非分诊;Tier H 仍等审批人;车道席到场经认领行交回。

## C. 依赖前棒才能转绿的 PR

- 这种 PR 停 draft,正文写预期红清单:逐条失败测试名 + 报错签名。
- 正文同写解除条件:依赖 PR 或锚卡修复合入;因 main 红停放者加行首 `Waits-on: main-red #n`。
- 每个 CI-failure 事件与清单比对:签名匹配跳过,新签名才是真问题。
- 依赖合入后:末轮同步走中继 `pr_update_branch`(`rest-channel.md`)→ 红清零 → 转 ready → 入队。
- 收 `Notify: main-green` 即照上行合 `origin/main`、删 `Waits-on:` 行,续走 §C 落地。

## D. 串行接力:多个已实现 PR 全碰生成物,一次只放行一个

- 每棒一整圈:merge main + A 的四步 + AGENTS.md §10 所划受影响门禁 + 兄弟单断言复核。
- 前棒回报写明共享文件改动性质:改名、提取变量、增补断言、纯追加。
- PM 原样转告下一棒,要求两 PR 意图叠加,⛔ 不机械取一边。
- 两棒散文互锁分工由 PM 指派,允许前棒留占位交接;PM 在两侧指令写明谁动、谁不动。
