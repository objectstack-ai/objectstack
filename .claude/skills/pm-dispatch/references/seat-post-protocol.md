# 座位贴协议细则

## 贴的四段与派生视图

- 四段现值由在任座位在写侧刷新时收缩;⛔ 岗位说明 PR 不代改贴正文。
- 标题即状态板,固定格式 `[PM seat] <座位名> — <状态>`;`label:pm:seat` 列表页即舰队状态板。
- 贴住本席所管的仓;管多仓或全车队者住 objectstack。例外 `repo:cloud`:贴留 objectstack,因本仓各车道要找它敲 `Request: cloud-confirm`,而会话多读不到 cloud 仓。
- 座位名恒为 `LANE@ACCOUNT`(总监席除外),`@` 前后无空格;一账号一车道一席一贴,席不过户。
- 状态词表:`🟢 <github-login>` 在任、`🟢 Routine`、`⏳ vacant`、`⏸️ paused`。
- assignee = 在任 PM 账号,退场或置空时摘除;无 assignee = 空缺,与标题互校。
- 例外:Routine 座位的 bot 通常不可 assign,以标题为准。
- 直连多场总监席:`🟢` 后写召唤账号,逐场一行;项目席 🟢 即指派,接管见 `project-forms.md`。
- 当前 PM 段登记三元:GitHub 账号(`get_me` 自查)、会话 ID 或 Routine ID、上任时刻。
- 审计与认领评论的作者字段是平台盖章硬读数,坐席仲裁与活性判定优先用它对账正文。
- 信箱敲门同按作者字段:只认 `objectstack-fleet[bot]` 与 `GOVERNED_APPROVERS`(`readMailboxComment`)。
- 存根四项:在座账号与项目 · 上任时刻 · 热文件串行队 · 指针行「姿态台账住项目」。
- 加 `Patrol:` `Mailbox:`,可选撞墙注记(HH:MM 恢复);坐席、串行队/cron 改、撞墙、移交才刷存根。
- 标题与说明段接卡行同写本席接的 `area:*` 与 epic,工具只读标题;接卡面变即重写,重述照抄。
- 坐席压缩:继任会话按四段模板重述新正文;旧账留上版 body revision,审计评论带版本指针。
- 热文件串行队收重叠检查(`area-lease.md`)排后的卡与车道章程点名的串行链,跨轮跨班次常设:文件或链 → 有序卡片清单 → 每张卡认领的区域。
- 新增座位贴先查 `pm:seat` 索引再立贴;离场账号的卡逐卡 `Release:` 回队。
- 旧 `LANE#N` 记录恒可读、不重发,归其签名账号;在任贴原地改名,改名前署名与 `Seat:` 行仍写旧名。
- 改名席先以 PR 在 `scripts/pm/seat-numbers.mjs` 落行,合并后才改名;首次切换实测新名不渲染成提及。

## 活性、写侧刷新与收班

- 活性惰性半边在坐席冲突时评估一次:Routine 座位查调度器 `last_fired` 与 `next_run`。
- 会话座位查最新产出评论的时间戳;置空 = 改正文 + 审计评论。
- 可跑读法:本车道 `pm:dispatched` 卡按 `updated_at` 降序一搜,或读最新认领评论。
- 写侧刷新三时刻:派发、收班、暂停或交接前;时间戳恒取自 `post-stamped.mjs`。
- 帖与卡正文首行恒为署名 `座位名 · ACCOUNT · SESSION`;缺或他号签 `LANE@X` 即写工具拒发(`post-stamped.mjs` 头注)。
- PR 正文末非空行署 `<!-- signed: LANE@ACCOUNT · ACCOUNT · SESSION -->`,整篇经 `dispatch.mjs` 的 `issue_patch`;两处读方亦认旧 `LANE#N`。
- 刷新前回执敲门;`--body` 拦截:评论晚于末次戳 ⇒ `--ack-through=ID`;空座欠账无卡号 ⇒ 拒写。
- 耐久状态只住正文或以 App 写入;正文守中继上限 60,000 字节,超大贴由半状态巡查浮出。
- 协议升级迁移状态或巡检发现正文不符时,当场改正文 + 审计评论。
- Routine 座位的收尾简报也落本席座位贴,即下轮自退守卫的读数。
- 留守写面 = 简报点名的 PR,残余定时器同界;留不了才热移交:收单注记 + 点名看护者。
- 收单注记写评审判据、落地步骤与当前状态;看护只守落地,⛔ 评审判断不可外包。
- 看护者默认同车道在线兄弟席;在跑云会话经 poke 触发器投递,⛔ 非 `SendMessage` 直投。
- 收班序列不看维护者措辞:`check-handover.mjs` 退出 0 → 刷正文与标题 → 简报最终一笔。
- 末尾巴合并 ⇒ 贴上一条尾清注记;继任立即坐席,点名集作围栏。
- 标题滞后是可修半状态,坐席时顺手修,⛔ 非阻塞;留守登记(谁、哪些尾巴)= 说明段一行。
- 同席续班非交接:账号、贴、信箱 PR 不变;⛔ 不走下节清单、不发 `seat-offline`/`seat-online`。
- 旧会话把判断写进贴;继任重订信箱 PR 与在飞 PR,存根换会话 ID、记 `Successor-of:` 旧会话。
- 巡查改绑 = 继任自建自绑并删旧,`Patrol:` 换号;前任笔迹归继任不自退,旧会话即结束。
- 上下文读数:`get_session`(无参)`external_metadata.context_usage.used_tokens`;读不到或 0 归协调者读。

## 交接收尾清单

1. 立即停止新派发。
2. 认领卡落地,或同笔 `Release:`+`Resume-from:`+清 assignee 交回 `pm:queue`;`needs_decision` 进决策箱。
3. 全量枚举本车道队列、决策箱与 findings,成继承台账。
4. 台账义务逐条带卡号(条件型开 `pm:blocked`+`Blocked-by:`,定时型 `Restart-when:`),正文只放指针。
5. 第 2、3 步由 `node scripts/pm/check-handover.mjs --session=ID --account=LOGIN --since=ISO` 核(ISO = 贴上登记的上任时刻),退出 0 才写空座正文。
6. 贴正文改 `⏳ vacant` + 台账:前任会话 ID、注销时间、队列快照、串行队、跨车道备忘。
7. 收班简报与审计评论存档;本账号再坐席先读座位贴。
8. 在飞卡与留跑会话贴里点名(卡号+派发会话 ID);派出的会话离任 PM 自 `archive_session`。
9. 项目记忆里本席的状态行全删,只留一行指针:状态住 GitHub。
10. 关本席信箱(`mailbox-open.mjs --close N`),再坐席时重开;向维护者交最终报告。

## 座位 Routine 创建

- Routine 席由维护者在 claude.ai Routines UI 创建,凭据随所挂 repo sources 走;项目席自建自绑。
- `create_trigger` 开新会话的 Routine 拿不到 GitHub 工具、零产出;⛔ 不把它当座位 Routine 在跑。
- 创建后先手动 fire 一轮烟测,判据取 GitHub 产出:标签写入、审计评论、座位贴编辑。
- 回滚 = `delete_trigger` + 清空座位登记 + 失败注记。
- Routine 席的档位与 cron 由维护者在 UI 调。
- 项目席巡查照收集节②(总监席无);存根记 `Patrol: TRIGGER_ID · CRON`、`Mailbox: PR #n`,放宽注由。

## Epic 收尾与集中例外

- 收尾:子卡全关且表完成 ⇒ 父单总结评论 → 关父单;例外领地段注收官。
- 迁移:有在线专题席的旧式专题跑完当前里程碑,下个里程碑或离席时迁;孤儿专题即迁。
- 例外由维护者开,走 `/pm-dispatch epic:#<n>`:父单打 `pm:epic`,只点名的链挂。
- 父单正文写会话 ID、例外理由与文件领地;领地越窄越诚实,越宽越要写明理由。
- 被保留卡 ⛔ 不 `pm:queue`,单卡离开子树同笔摘 `pm:epic` 加 `pm:queue`;他席读索引避开领地。
- 离席必移交:点名接班席与续点,或同笔未起工子卡摘 `pm:epic` 转 `pm:queue`,留 `Blocked-by:`。
- 僵尸:保留卡 ~48h 无认领/分支/PR 且未移交 ⇒ 分诊在父单问,静默一窗后代做默认移交。
- 领地防撞是声明式、非机械保证;撞上由合并队列兜底。

## 发版板运维(`priority:p0`)

- 生产者(为发版升降 p0,窗与回落见 `filing-gate.md`):主仓归总监席,cloud 归其整仓座位。
- 其余座位不为发版升降 p0,误判走上报;⛔ 两个生产者各扫各的 backlog。
- 消费者:维护者的发版清单 = 两仓两条查询 `label:priority:p0 is:open`,列窗内全部 open p0。
- 等价的 org 级搜索仅是备用写法;归零 = 可发版指两张板都空。
- ⛔ 不用姊妹仓命中即误标的旧读法:它教读者销毁真实阻塞的唯一证据。
- 鲜度:每 ~5 轮对板上 open 项做过时前提检查,已修或不成立的撤 p0 + 一句评论。
- 发版时刻 = 清板不是重扫,板上每条三选一:修掉、撤 p0、明示接受带病发布。
- 明示接受 = 回查表所得的级 + accepted-for-GA 评论留痕,并进 release notes 的 known issues。
- 两仓各自执行、读数回贴;⛔ 不因 `ui/` 前端或独立部署整批默认接受。
