---
'@objectstack/skills': patch
'@objectstack/runtime': patch
---

docs(skills): a job follows the write rules of the app's other automation

`objectstack-automation` names a job beside a `runAs: 'system'` flow where it teaches that a system write of `sys_user_position`, `sys_user_permission_set`, `sys_invitation` or `sys_member` is refused. `objectstack-query` and `objectstack-platform` say that a job `handler` named in `functions` passes the `executionContext` it is handed on each call. In `@objectstack/runtime` one source comment changes.
