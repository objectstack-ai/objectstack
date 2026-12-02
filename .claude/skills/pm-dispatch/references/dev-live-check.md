# os-dev 真机核查(diff 改 AI 客户端所见或所为才读)

单元测试量代码;真机核查量模型读到这次改动后做什么。一个 PR 一次,报告前做完。

## 欠不欠

- 欠:diff 改 MCP 工具的说明、结果或 `nextStep` 提示,`skills/**` 文本,问数或数据集行为,文档工具;或卡的验收写成「agent 会…」。
- 不及:云端 AI 服务与仅托管路径,归发版冒烟(验证席,或维护者亲手)。

## 怎么跑

- 本地从 PR 分支起改动所涉的应用,模型只经它的 `/mcp` 进。
- 有合适的场景卡 ⇒ 场景 runner 的 ask 模式,带 `--packages workspace`(默认量的是已发布包,不是本分支),一卡一条命令。
- 改 `skills/**` 文本 ⇒ `skill-evals --skills BUNDLE`。两者参数照 `packages/qa/scenarios/README.md`。
- 没有 ⇒ 一次性驱动,复用 runner 导出的 `bootDev`、`HttpApp` 与 `ClaudeCodeDriver` 的 `ask()`,⛔ 不手抄第二份。
- 它们已做到:MCP 配置写进 0600 文件、`--strict-mcp-config`、只放应用的工具、回合环境不带计费与记忆变量。
- 只用容器的订阅登录:`claude auth status` 答 `oauth_token`,`ANTHROPIC_API_KEY`、`ANTHROPIC_AUTH_TOKEN` 皆 unset;⛔ 永不用 API 计费的 key。

## 省 token

- 默认 `--model haiku --effort medium`,两者显式写;`--max-turns` 留 runner 默认。
- 只跑改动碰到的题或用例,成对:基线分支一次,PR 分支一次。
- 重复 1 次,只证行为出现与否;PR 声称比率才 3 次。
- 预计名义花费(CLI 报的 `total_cost_usd`,订阅下不计费)超约 $2 ⇒ 先问席位。

## 报告

- PR 正文 `## Live check` 节,排 `## Tests` 后:命令、模型与 effort、问了哪些题、改前与改后结果、名义花费。
- `NOT MEASURED` 只三种情形合法,皆写明哪个席位或谁来量:行为住在本仓之外;缺容器没有的凭据;harness 拒起 `claude -p`(照记 `classifier_refusals`,⛔ 不换路重发)。
