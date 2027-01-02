# L2 契约审核细则(按面)

## L2 归属与资格

- 欠不欠按面判 ⛔ 不按车道:diff 或认领申报碰下列任一面即欠达档 L2,交付后当轮完成。
- L2 面 = 契约四面:`Clause-②: yes` 申报、收窄申报、已发布 schema(`packages/spec/src/**` 非测试)、governed 规则文本(定义见 SKILL.md);`.changeset`/CHANGELOG、`content/docs/**`、`apps/docs/**` 散文面 ⛔ 不在其列。
- 档随面定:已发布 schema 或 governed 规则文本 ⇒ `CONTRACT_REVIEW_TIER`,混合 diff 一处命中即此档;PR 正文与 changeset 行首 `Clause-②: no (narrowing)` 申报的收窄亦此档,范围为散文面外全 diff;仅凭 `Clause-②: yes` 申报而欠 ⇒ `TIER_DEFAULT`;档恰等不作下限。
- 混合 diff 的达档 L2 范围 = `reviewFace` 的 `hits` + diff 内直接实现或执行它的文件;后者审其合契约,diff 外被引代码只读;`Scope:` 行分列两者,可放宽、⛔ 不窄于 `hits`。
- 余部归车道席位 `TIER_DEFAULT` 的 ACCEPT,同单独开 PR 并点名;Tier H 人批与队列守卫仍整张 PR。
- 面读 PR 已提交树的文件清单(同队列守卫判 governed 路径)与申报行;⛔ 不读席位自述。
- 已发布面以包的 `exports` 映射为准:从入口类型图不可达且 `exports` 不可寻址的 `.d.ts` 是出货字节,⛔ 不是已发布接受集,改它不触发 `Clause-②: yes`;legacy node10 深引用在契约之外。
- 四面皆不碰(元数据应用仓另照其节)⇒ CI 加席位自读 ⛔ 不另起 agent;谁跑 = 派发席,档经子代理或卡线程取;有在开区的席 ⛔ 不自审、不起子代理,只经卡线程或 L1 线程(`area-lease.md` 区内规则)。
- p1 卡线程卡交回且欠 L2 ⇒ L1 线程起隔离 L2 子代理,与其 L1 并行,两份意见同回席。
- 送审路由只住此处:车道能取 `CONTRACT_REVIEW_TIER` 才自审;取不到(账号够不到、配额拒 429、维护者限配)⇒ ⛔ 不降档 ⛔ 非分诊,落交接行并同笔请 L2 席(`lanes/l2-review.md`);无 L2 席在座改点能取该档的兄弟席,皆无则挂等 L2 标记留欠审表待 (a)(b)(c)。交接行:
- `Contract-review-handoff: <l2-review@ACCOUNT|repo:NAME@ACCOUNT|epic:#N@ACCOUNT> — CONTRACT_REVIEW_TIER unavailable (<HTTP status / error>, <UTC time>) · head <sha>`
- 欠审 PR(含 draft)现 head 无记录无活认领且 (a)(b)(c) 之一 ⇒ 车道达档自审或交接,⛔ 非分诊
- (a) 交接行/敲门点名现 head(同轮所点席接)或带等 L2 标记;(b) 现 head 已等满一轮(`seat-lifecycle.md`);
- (c) 车道收班或离总表,欠审入交班简报;L2 席只接 (a) 所点、自记录 delta、他席皆禁之 head。
- L2 席或车道起审前读 PR:现 head 有记录或活认领 ⇒ ⛔ 不起;否则先落认领行,一 head 一行:
- `Contract-review-claim: <session> · head <full sha> · <UTC>`
- 认领随 head 移动或贴后 2 小时无记录失效;双认 ⇒ 先贴者持有,后者回帖撤回、弃产出。
- 车道暂缓本 head 送审落 `Contract-review-hold: <session> · head <sha> · <reason> · until <condition>`
- 新 head 即清;点名现 head 时 (b) 不起;条件满足由持有车道挂等 L2 标记或落交接行。
- 逾 24 小时条件未满的 hold 列入分诊轮次记录(`check-owed-reviews.mjs` 标出)。
- L2 记录 = 一条评论落 PR 或卡,席内与各子代理同形;散文、dev 自评、`os-dev-report` 不算。
- 同形 = `## Contract review` 题头之下 `Head-sha:` 行独占码段、①②③逐项、独立性对、PASS/FAIL。
- 同形含首行 `Served-tier:`:值为该面档常量名 `CONTRACT_REVIEW_TIER` 或 `TIER_DEFAULT`;无此行不成裁决;模板 `record-recognisers.mjs --template`;前者只经写工具带 `--tier-evidence=`:子代理(显式传该档 model)给输出文件;卡线程未起 agent/发信/调 Skill 给会话转录;无转录 `review-transcript-from-events.mjs` 导 `list_events` 页,不全或不能才 `--declared`,无人臂不认;判拒即子代理重跑 ⛔ 不改档名。
- ④ 设计判断欠 schema、governed 规则文本、收窄三面:逐 `hits` 文件判改动对所引代码与验收场景是否成立,ADR 另判首个消费者与执行计划;①–④ 合称完整 L2,余面同形无 ④。
- 实质 head 各欠一轮完整 L2,发现逐条定 must-fix/should-fix/nit(无碍正确与契约,如 changeset、PR 正文、注释、测试标题措辞;教作者假事的 `skills/**`、`content/docs/**` 散文非 nit);仅 nit 即终轮,逐项照 `filing-gate.md` 四出路,(1) 本 PR 改限散文面。
- 有前两级才由原审核者读 delta:简报只载旧 head..新 head diff 与未闭前两级,只读此;全枚举与逐句表只属首轮。
- 不碰已发布契约面的纯文字 delta(`execution-duties.md` 定档节):其达档 L2 delta 记录即全部审核,免 L1 delta;记录写明纯文字并点名范围,其内散文面一并读;读出不合 ⇒ 不写该句,L1 delta 照欠;head 后移例外:纯重生成或只动散文面原记录续管,一行 `Regen-provenance:`,⛔ 不另起 L2。
- 另记作者:PR `user.login` 非 `objectstack-fleet[bot]` ⇒ ③ 注点名该 login(脱中继写),落地前读。
- ③ 恒查(席位自读同):SQL 可下推处新增 id 物化或应用内 join 无因由 ⇒ 记发现(AGENTS.md)。
- 卡有读写清单(`decision-analysis.md` 触发 3)⇒ ③ 逐条对,缺结论或测试即发现。
- 简报从 `--brief-template` 起稿:只读条款与输入集内建,⛔ 不删 ⛔ 行。
- 独立性对、`Security-touching:`、`Rule-change-verified:` 行取值见 `--template`;子代理记采纳席位。
- ④ 恒由起草者之外的 agent 达档跑,起草已达档不免;喂入同上,⛔ 不喂起草者的结论。
- 卡线程或 L1 线程隔离子代理照上落现 head 记录并贴简报 ⇒ 席核简报、`Scope:` 与独立性对后采纳,ACCEPT 点名其评论 id;`Scope:` 窄于 `hits` 不采纳;席的补缺记录只管缺口,⛔ 不单充 head 记录。
- 轮次报告 L2 清单专节与呈裁清单同为强制审计。
- 请审/求批与落地前检,过则 S 入队、H 等人批:① 现 head 末条同形达档 PASS,无未闭前两级。
- 非例外 head 移或现 head 落 FAIL 而已挂 auto-merge ⇒ 派发席读到即照 AGENTS.md 指令 14 撤挂,FAIL 记录点名欠撤挂;重挂照 ①。
- ② PR check 全绿(draft 缺 `Test Core`/`Test UI`,H 请审照 SKILL.md ③),⛔ 非 required 子集;例外:merge-base 同签名红不计、按设计而红见 SKILL.md。
- 签名 = 失败步 + 首错行,读 base check runs ⛔ 不凭口述。
- 落地时仍欠 L2 的 PR 在落地 head 补审,L2 席或车道席按 (a)(b)(c) 接;FAIL ⛔ 不修已关 PR。
- 每条 must-fix 引该记录立卡、按发现定级;回退仅限主干红(p0,main-red 约定①)或安全边界。

## 等 L2 标记 `needs:contract-review`

- 只作等 L2 标记,⛔ 不是闸门:无 check、workflow 或队列守卫读它与认领/hold 行;单载体 = PR。
- 挂:ACCEPT 时条款②任一肢命中而现 head 无同形 PASS 在案 ⇒ 派发席同笔挂于 PR。
- 摘:现 head 同形 PASS 在案 ⇒ 写记录的席同笔摘;PR 合并或关闭 ⇒ 派发席摘;FAIL 不摘。

## 元数据应用仓

- 本节只管以平台发布包写元数据应用的仓(hotcrm、hothr 一类)的派发 PR;cloud、mobile ⛔ 不属。
- 下列 PR 四面外亦欠 `CONTRACT_REVIEW_TIER` 档 L2,由未写该改动的会话跑,记录同形:改谁能看或做什么、金额怎么算,删或改名既有对象或字段,或跨 `@objectstack/*` 大版本。
- 卡写明因复杂要此审 ⇒ 同欠;写卡者写在卡上。
- 只改文档或翻译且 check 全绿 ⇒ L1、L2 皆免;governed 面文件 ⛔ 不算文档。
- 该仓 `AGENTS.md` 相异处以它为准。
