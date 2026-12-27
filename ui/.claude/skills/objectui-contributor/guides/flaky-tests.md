# Flaky tests under `ui/` — why, and how the failure names its cause

Moved out of `ui/AGENTS.md` § 测试纪律, which keeps the rules; this page keeps the reasoning, the measurements and the incident behind them.

单跑稳定绿、全量并行下偶发红的测试,**根因几乎总是同一个**:一段**无界的模块加载被计入了一个有界的窗口**。满并行下 Vite 的 transform 管线是饱和的(单 `dom-heavy` 项目就 ~60s transform),实测一次首包 `import()` 可达 **976ms** —— 已吃掉 RTL `findBy`/`waitFor` 库自带的 **1000ms** 预算的 97.6%。于是断言在和模块加载器抢时间,红绿取决于机器负载而不是被测代码。

**共用默认时限已放宽,单个测试的规则不变**(objectstack#43497):`vitest.setup.dom-light.tsx` / `vitest.setup.dom.tsx` 把 RTL 等待设为 **5000ms**,`playwright.live.config.ts` 把 `expect` 设为 **15s**。这只吸收机器变慢,不修竞态:单个测试仍 ⛔ 不调高自己的时限来藏竞态。凡超过旧时限(1000ms / 5s)的等待都会打印一行、不判红:`[slow-wait] testing-library 1840ms (old limit 1000ms): <文件> > <用例>`。看到它,按 `ui/AGENTS.md` § 测试纪律找原因。例外:自己设了更高时限的等待(如 `waitFor(…, { timeout: 4000 })`)超过旧时限时也打印同一行,这样的一行不指认竞态。靠等待跑满来断言「不出现」的测试,现在每次多花 4 秒:改成断言一个会到达的状态。

- 失败现场会直接指认根因:dump 里若仍是 Suspense fallback(如 `Loading report renderer…`),就是本条;**hook 超时表现为「失败的*文件* + 0 个失败*测试*」**(其余全部 skipped),别误读成断言失败。
- 顺手体检:别把 `keysOf(x)` 这类整体计算写在 `.filter()` 谓词里(每个元素重算一遍)。`all-locales-key-parity` 曾因此 7.51s,提升出谓词后 **25ms**。

前情:objectui#3010(一次修掉五个文件,含一个已被「超时调到 15s」糊过、满负载下依然 15021ms 超时的例子)。
