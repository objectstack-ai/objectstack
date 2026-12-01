---
'@objectstack/lint': patch
---

fix(lint): the `action-record-write-discarded` hint prescribes a write a sandboxed body can run

Clause-②: no
Metadata-protocol: none

The hint now reads `ctx.api.object('<object>').update({ id: ctx.recordId, <field>: … })`. It used to prescribe `ctx.api.object('<object>').updateById(ctx.recordId, { … })`, and the sandbox an action body runs in installs no `updateById` on `ctx.api.object(…)`: following the hint turned the discarded write into `TypeError: not a function` on the action's first run. The `os explain action-body-write-unknown-field` text no longer lists `create` and `updateById` among the calls an action body persists through, for the same reason. What lint judges is unchanged: an `updateById` payload in a body is still graded.
