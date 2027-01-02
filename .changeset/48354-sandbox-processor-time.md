---
'@objectstack/runtime': patch
'@objectstack/spec': patch
'@objectstack/plugin-approvals': patch
'@object-ui/types': patch
'@object-ui/data-objectstack': patch
'@object-ui/plugin-detail': patch
'@object-ui/i18n': patch
---

A hook, action or job is no longer stopped for running too long because the server was busy with something else, and a recall whose next steps failed says so.

- The CPU budget of a body (`timeoutMs`, `OS_SANDBOX_HOOK_TIMEOUT_MS`, `OS_SANDBOX_ACTION_TIMEOUT_MS`) now counts the processor time the body used. Before, it also counted the time in which the machine ran other processes, so on a loaded server a hook that needs 30 ms could be refused at the 250 ms limit. The wall-clock ceiling (`OS_SANDBOX_WALL_CEILING_MS`, 30 seconds) is unchanged and still counts all time. A body that reaches it while it computes is no longer described as waiting for host calls.
- When an approval request is recalled and the steps of the flow that follow do not all run, the recall answers `outcome: 'continuation_failed'` beside `resumeError`, and the person who pressed Recall sees a warning instead of a plain "Recalled". The request is recalled either way, as before.

Clause-②: yes (widening)
Metadata-protocol: none
