---
'@objectstack/workbench': minor
'@objectstack/platform-objects': minor
'@objectstack/spec': minor
'@objectstack/cli': minor
'@objectstack/plugin-dev': minor
---

feat(workbench): the built-in Workbench app (工作台), served by `os dev` and `os serve`

Clause-②: yes (widening)
Metadata-protocol: added

Who sees it: every signed-in person, in every environment the stock boot serves, and the administrator who tailors it.

- **A new built-in app, Workbench (工作台).** The new package `@objectstack/workbench` (`com.objectstack.workbench`) registers it beside Setup and Account in both stock boot loops, so `os dev`, `os serve` and the examples carry it. Its menu: Home (首页, the `workbench:home` console component), Tasks (任务, `sys_task` opening on Assigned to Me), Notes (备忘, `sys_note` opening on My Notes) and Approvals (审批, the approvals inbox, shown where the approvals service runs). Labelled in every platform locale.
- **Visible to everyone, hideable.** It declares no `requiredPermissions`, so every signed-in person is offered it. A permission set's `tabPermissions: { workbench: 'hidden' }` hides it like any app, for some people or for everyone; a customer who does not want it hides it for everyone.
- **An ordinary platform app, not a kernel package.** Its package is project-scoped and the app carries no protection lock, so an administrator customizes it through its `.custom` pair (`POST /packages/com.objectstack.workbench/ensure-customization`), and every person is served the customized app.
- **`PLATFORM_PROVIDED_APP_NAMES`** (`@objectstack/spec/system`) now lists `workbench`: a stack's translation bundle may carry `apps.workbench.*` keys, and `os validate` resolves them against the served platform app instead of refusing them as orphans.
