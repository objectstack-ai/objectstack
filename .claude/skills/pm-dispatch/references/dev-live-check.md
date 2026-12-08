# os-dev 真机核查(diff 改 AI 客户端所见或所为,或 PR 声称数字才读)

单元测试量代码;真机核查量模型读到这次改动后做什么。一个 PR 一次,报告前做完。

## 欠不欠

- 欠:diff 改 MCP 工具的说明、结果或 `nextStep` 提示,`skills/**` 文本,问数或数据集行为,文档工具;或卡的验收写成「agent 会…」。
- 不及:云端 AI 服务与仅托管路径,归发版冒烟(验证席,或维护者亲手)。
- 另欠:PR 声称 dev 能量出的数字(耗时、命中率、计数)⇒ 正文带实测值,同输入恒同值再加 pin。

## 怎么跑

- 只用容器的订阅登录:`claude auth status` 答 `oauth_token`,`ANTHROPIC_API_KEY`、`ANTHROPIC_AUTH_TOKEN` 皆 unset;⛔ 永不用 API 计费的 key。
- 改 `skills/**` 文本 ⇒ `skill-evals --skills BUNDLE`,只跑碰到的用例用 `--case`;照 `packages/qa/scenarios/README.md`。其余走应用路,下四行。
- 先建全仓(dev 脚本拒未建全的工作区):`pnpm build --concurrency=2`,走验证锁;一次前台跑不完就原样再跑,turbo 从缓存接着建。
- 起应用:PR 分支上 `pnpm dev:crm -- --fresh -p PORT` 或 `pnpm dev`,取演练到改动的那个;模型只经它的 `/api/v1/mcp` 进,用完照 AGENTS.md 拆掉。
- 问:scratchpad 里一份 `.mts` 脚本(不入库),`pnpm --filter @objectstack/scenarios exec tsx` 跑;复用 runner 导出的 `HttpApp`(`signInAdmin`,再 `adminApiKey` 或 `createPersona` 取 key)与 `ClaudeCodeDriver` 的 `ask()`,⛔ 不手抄第二份。
- `ask()` 已做到:MCP 配置写进 0600 文件、`--strict-mcp-config`、只放应用的工具、回合环境不带计费与记忆变量。
- ⛔ dev 不跑场景 runner 的整卡轮(`run-scenarios`):它要发布构建、整卡全问、放后台,归评测席。

## 省 token

- 默认 haiku、effort `medium`,两者显式写(`askModel`、`askEffort`,或 `--model`、`--effort`);回合上限留默认。
- 只问改动碰到的题或用例。
- 成对:PR 分支一次,基线一次。基线 = merge-base 上的第二个 worktree(AGENTS.md 的 `-cmp` 树),同样 install、建,另一端口起;没改的包 turbo 走缓存。`skill-evals` 两棵树各跑一次,读带技能那一臂。
- 重复 1 次,只证行为出现与否;PR 声称比率才 3 次。
- 预计名义花费(CLI 报的 `total_cost_usd`,订阅下不计费)超约 $2 ⇒ 先问席位,子代理经 `blocked` 报告问。

## 报告

- PR 正文 `## Live check` 节,排 `## Tests` 后:命令、模型与 effort、问了哪些题、改前与改后结果、名义花费。
- `NOT MEASURED` 只三种情形合法,皆写明哪个席位或谁来量:行为住在本仓之外;缺容器没有的凭据;harness 拒起 `claude -p`(照记 `classifier_refusals`,⛔ 不换路重发)。
