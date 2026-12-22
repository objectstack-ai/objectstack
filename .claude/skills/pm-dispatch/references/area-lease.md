# 区域租约模式(area-lease)

## 分不分区,动态定

- 区是席内文件簇租约,只防两 dev 同改一批文件,⛔ 不定席取何卡:照座位贴点名专题(`area:*`、epic)与级;一 `area:*` 可切几区或并入现有区。
- 坐席、交接或换班时席位重判:分不分、分几区、边界。
- 分区阈值(经验):可认领卡 ≥15 张且跨 ≥3 个互不相干模块簇;不足照常按卡认领。
- 边界按卡触及的文件与包聚类;⛔ 不按卡标题或词汇分。
- 排空区并入邻区,积压即再拆,⛔ 不抬一容器 dev 上限(住项目记忆)。
- 租约表(区→路径→线程会话)住座位贴,任一列变或线程轮换即重写,为唯一记录。
- L1 线程每 3 活跃区一条,新开名 `L1-a`、`L1-b`…,在跑留原名。
- 请 L1 审或 delta 发线程消息,只取区在 PR 评论宣布的定稿绿 head。
- ⛔ 不入区:大卡(`dispatch-runbook.md` 卡线程节)与队列值守(照 `lanes/queue.md`,含无席兜底)。

## 开席

1. 席位会话坐席:座位贴存根、自有信箱(`project-forms.md`)、租约表;信箱一步恒不省,重坐恒开新信箱。
2. 每区一条项目线程,由协调者开(`coordinator.md`);L1 线程照上节;开场消息逐字带:「照 `execution-duties.md`〈定档〉:认领 Container & model 行写档位与 effort,派 `os-dev` 显式传 model、effort 并贴该行」
3. 维护者在每条新席线程亲写一句授权行:auto mode 只认本线程维护者原话,转述与点选不算。
   - 席线程:「审批人批准后的 Tier H PR 你可以自主落地」
   - 授权行只解 auto mode 拦截,⛔ 不改 AGENTS.md 第 14 条落地档。
   - 区线程无需授权行:照区内规则自发认领、自落非受管 PR;分类器拒 ⇒ 照 `landing-operations.md` 停手报原文,⛔ 不换拼法、不经席位代发;兜底:分类器拒区写的项目,维护者在项目时间线写一句常设授权,协调者开每区时附该消息(服务端复制);⛔ 不逐区写。
4. W0:各区首小时交席位关/并/改级/呈裁清单,同时开首张卡(p0/p1 先);清单经维护者过目后落笔:定级照 `filing-gate.md`(自分诊例外住 `triage-duties.md`)。
5. 范围记录落座位贴,该区最新一条为准:新开的区取座位贴上无记录的区名,开张由区线程自记这一条(引维护者开该区的原话,无原话 ⇒ 交席位),席位下次醒来核原话与 `Scope-match:`,不合即重记;已有记录的区(含换线程)⛔ 不自记,维护者每改其范围由席位记。写法:签名首行后 `Zone scope: <区>`、`Scope-words:`(维护者原话逐字加出处)、`Scope-match:`(标签、`parent:`、`card:`,写法住 `zone-scope.mjs` 头部);取值只住记录,⛔ 不写进技能;无记录的在开区同此自补后才认领;「加速」「开新区」只加并发或加区,⛔ 不放宽范围;放宽须席位新记录带其原话。

## 区内规则

- 区会话署本席签名,签名第三位与 `Session:` 皆填区会话 ID;开轮互斥照 `seat-lifecycle.md`,现读 `round-open.mjs`。
- 认领前重读标签、assignee 与末条评论:他人 assignee 或 `Claim:`、他区 `Area:` 行 ⇒ 不碰。
- 认领前三查必过,各写认领评论一行;任一不过或遇大卡 ⇒ 不认领,当即交席位:
  - `Pre-claim lane:` 所改路径的 `domain:*`(只记文件归属),点名依据路径;交出只照留道行闭集。
  - `Pre-claim deps:` 卡点名的 `Blocked-by:`、「after #N」逐个已合;热文件照下文重叠检查。
  - `Prior rulings read:` 照 `decision-analysis.md`;grep `docs/adr/**`、链卡(⛔ 行在内)与反向 pin 测试;记录冲突,或路线改门的可见行为超出本卡裁决,同作不过。
- 重叠检查:认领前与每次推前跑 `overlap-check.mjs`,`check-handover.mjs --inflight` 命中的无 PR 卡加跑 `--base=origin/<其认领分支>`(先 fetch),只算与其冲突且本分支对 `main` 所改路径,PR 行只读首跑;exit 1 排所列 PR 或该卡后(p1/p2 卡遇拆分 PR 除外),3 补前提重跑。
- 区排卡于未合 PR 后(重叠 exit 1、`Pre-claim deps:` 未合、串行队)⇒ 卡同笔挂 `pm:blocked`+`Blocked-by:`;每个控制点(醒来、dev 批返回、派批前、收轮前)现读所等各 PR 并照 `execution-duties.md` 解锁行扫本区:已合即重跑三查认领,同批派;派批前所等 PR(含关所等卡者)已入合并队列(含本区刚落的)即先读到合并或弹出再派;批含 p0 或主干红修复即不等;每 PR 只等一次,一批合计封顶 45 分,等时照常落地;未合而属本区者同轮确保已 `subscribe_pr_activity`;他区他席的 PR ⛔ 不订,写进座位贴串行队交席;⛔ 派完即停不算等。
- 认领加宽:补 `Claim amendment` 前重跑 `check-handover.mjs --inflight --paths=PATH[,PATH…] --card=N`(只填新增文件与本卡号);无交即补;撞他人认领 ⇒ 该部分排其后(`Notify: serial`)或拆成带 `Blocked-by:` 的卡,⛔ 不越过;拆分认领 ⛔ 不挡 p1/p2 卡。
- 认领照 `execution-duties.md` 派发原子对与〈定档〉,`Claim:` 带 `Area: <区>`、`Scope-record: OWNER/NAME#issuecomment-ID`、`Grade:`(卡现 `priority:*`,无则 `none`);`label-write.mjs` 比对记录与卡现标签、父单,不覆盖、缺行或记录已旧即零写拒,卡入维护者待选。
- 认领后回读(SKILL.md 标签写四步)只查 `pm:dispatched` 与 assignee,缺即重挂;开 PR 照 `os-dev.md` 资源纪律 5。
- 认领前照 `dispatch-runbook.md` 派发前置核前提;开线程请求交席位攒批(`coordinator.md` 三)。
- 写码与开发期读码全经 `os-dev` 等子代理(一卡或一组耦合卡,文件面不相交)。
- 同系列卡可从前卡分支起步(AGENTS.md §2 主干形,⛔ 不叠 PR);新测试建按卡命名新文件(AGENTS.md 共享 harness 规则适用除外),由重叠检查定排队。
- 席线程只协调,随时能收信:有在开区即 ⛔ 不兼区、不派 dev、不自做 L2 也不起 L2 子代理(dev 归区或卡线程,L2 归卡线程或 L1 线程;披露纪律卡除外);⛔ 不读 diff 与日志;ACCEPT 欠的自读(`contract-review.md`、〈路径分叉〉)除外。所落 PR 欠的红检查日志派子代理读(`readings-ci.md`)。
- 每区 dev 位空即补;逐位上张 PR 入合并队列才领下张,此前跑修复轮;Tier H 或待裁 PR 让位。
- 席每轮逐区查,核认领 Container & model 行与区所等 PR,已合或关而区未动即当轮发线程消息叫醒,已合者并照 `state-machine.md` 解锁行代翻其等待卡、座位贴记一行;取卡照点名范围次序,p0/p1 插队;p3 留收口或搭同文件 PR 成批(每 PR ≤5 卡)。
- `seat-probe.mjs` 列出 idle after CI 的 PR ⇒ 当轮发线程消息叫醒其认领 `Area:` 区,点名 PR、head 与红检查。
- 认领必答:同区卡过 `execution-duties.md` 折叠五门即默认合一 PR,否则串行;额度墙亦照该文。
- 留道:修法已清的卡碰任何域路径都在本席开发与 L1/L2,先于 `domains/spec.md` 的移道;交出闭集:他席已认领、cloud 路由、披露纪律卡、ADR。
- 送审:≤50 行、只改文本或测试、`Clause-②: no` 且无他契约面 PR 由 L1 线程或隔离子代理照 `l1-review-checklist.md` 读 ACCEPT,区落地;余者归 L1 线程,先于 `contract-review.md` 不起第二个 agent;effort 照〈定档〉。
- 契约记录只欠 `contract-review.md` 四面,head 移动照其例外;同 patch-id 干净合 main 只保 ACCEPT。
- 落地:区先读 `check-governed-merges.mjs --pr N`;非受管 PR 照 `landing-operations.md` 自落。
- PASS 且全绿的非受管 PR 10 分钟内落地;挂前查已有落地评论,有即 ⛔ 不挂。
- 受管面与超 3000 行 PR 区 ⛔ 不落,交席位;席照 SKILL.md〈路径分叉〉①–④ 一笔交棒。
- 席位每轮照 `execution-duties.md` 四件套行复查全部已 PASS 受管 PR。
- 性能卡与 PR 提速数字只引已过 L1 的 bench PR 读数;⛔ 不引估算或未过 L1 本地测量。
- 席只裁路由(拆并延、归区;区边界扩缩并释放);改可见行为或解读 ADR 照 SKILL.md〈升级与决策〉呈维护者;自起达档分析四触发照 `decision-analysis.md`。
- 卡碰租约外文件 ⇒ 区交席位;席三选一:扩区;该区只认领此卡(文件级 `File surface:`,`--inflight` 复查);转他席。⛔ 不呈维护者,只留否决窗口。
- 租约外是共享热文件(如 `packages/core`)⇒ 默认逐卡认领、租约路径不动。
- 两卡排同一超 2,000 行源文件 ⇒ 席立其拆分卡,`Blocked-by:` 同文件 p1/p2 卡与其上 open PR,余卡排其后;严重拖累车队效率须即拆者,席写实测代价呈维护者。拆分取状态归属形:模块自有状态、构造器收窄依赖,原文件成组合根、公开方法一行委托,无 host 块,签名与文档注释各一份;先交席审状态归属图,再一状态簇一 PR 带行为测试;纯移动 facade 形仅凭维护者明令,已成 facade 者 `facade-delegation-registry.json` 行照留。
- 仅呈维护者选项组过独立评审(档位照 `decision-analysis.md`),多卡一批;席自裁 ⛔ 不起评审,自读码。均带 `Prior rulings read:` 行,开工前呈 ⛔ 不在施工中途。
- 席信箱只收:待裁、待落地受管 PR、跨区冲突、阻塞、交接完成;安全照 `security-findings.md`。
- 线程约 150k 即在干净点轮换,⛔ 不在 L1/L2 中途;交接写 `/mnt/project-files/<席>/handover-<区>.md`。
- 省耗:跨线程只传指针;⛔ 不减 dev。
- 每读用量即在座位贴评论记一行:用量 %、关卡数、合并 PR 数。

## 交接与换号

- 用量近 80% 即交接:停派任何级;在途照 `os-dev.md` 资源纪律 5 推完并点名分支末 sha;余照 `seat-post-protocol.md` 清单。
- 交接与各区现状落座位贴评论:所有权、open PR、下一步、待批、坑;⛔ 不只留项目或记忆。
- 换号 = 新号坐自己的席(席不过户);旧号卡逐卡 `Release:` 回队,新号照常认领。
