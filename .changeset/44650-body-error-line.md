---
'@objectstack/runtime': patch
'@objectstack/verify': patch
---

feat(runtime): the log line of a hook, action or job body that fails names the line

Clause-②: no
Metadata-protocol: none

When a `body` throws, crashes, does not compile or is refused by the platform, its `[BodyRunner]` log line now carries `at`: the body, the line and column of `body.source`, and the lines that called it when the failure is inside a helper (`hook 'order_guard' line 12, column 9 (called from line 30, column 3)`). Before, a body of 20 KB that failed said what failed and not where.

With `NODE_ENV=development` (`os dev`, and `bootStack` in an app's tests) the line also carries `sourceLine`, the text of that line, with credential-shaped values withheld as in every error text the loggers print. A production log has the position alone.

Only the log has it. API answers, `sys_job_run`, `sys_automation_run` and the message a user reads are unchanged. A refusal keeps its `info` level, so its position shows with `OS_LOG_LEVEL=info`. A thrown plain object or string, a rejected call returned without `await`, and a body stopped at its time limit have no position.
