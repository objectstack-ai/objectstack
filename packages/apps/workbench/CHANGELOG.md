# @objectstack/workbench

## 19.0.0-next.6

### Minor Changes

- ac67006: feat(workbench): the built-in Workbench app (工作台), served by `os dev` and `os serve`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Who sees it: every signed-in person, in every environment the stock boot serves, and the administrator who tailors it.
  
  - **A new built-in app, Workbench (工作台).** The new package `@objectstack/workbench` (`com.objectstack.workbench`) registers it beside Setup and Account in both stock boot loops, so `os dev`, `os serve` and the examples carry it. Its menu, in order: Home (首页, the `workbench:home` console component), Approvals (审批, the approvals inbox, shown where the approvals service runs), Tasks (任务, `sys_task` opening on Assigned to Me) and Notes (备忘, `sys_note` opening on My Notes). Labelled in every platform locale.
  - **Visible to everyone, hideable.** It declares no `requiredPermissions`, so every signed-in person is offered it. A permission set's `tabPermissions: { workbench: 'hidden' }` hides it like any app, for some people or for everyone; a customer who does not want it hides it for everyone.
  - **An ordinary platform app, not a kernel package.** Its package is project-scoped and the app carries no protection lock, so an administrator customizes it through its `.custom` pair (`POST /packages/com.objectstack.workbench/ensure-customization`), and every person is served the customized app.
  - **It claims the namespace `workbench` and the app name `workbench`.** A customer package whose namespace is `workbench`, or a customer app named `workbench`, now collides with the built-in one: the package is refused at install or boot as a namespace conflict, a bare `workbench` read becomes ambiguous, and `/me/apps` merges the two apps by name. To fix it, rename your package's namespace or your app (for example `acme_workbench`) and update the references to it (navigation, permission-set `tabPermissions`, translation keys `apps.workbench.*`).
  - **`PLATFORM_PROVIDED_APP_NAMES`** (`@objectstack/spec/system`) now lists `workbench`: a stack's translation bundle may carry `apps.workbench.*` keys, and `os validate` resolves them against the served platform app instead of refusing them as orphans.

### Patch Changes

- Updated dependencies [80ff391]
- Updated dependencies [9e0ca91]
- Updated dependencies [147f389]
- Updated dependencies [eecae94]
- Updated dependencies [9e0ca91]
- Updated dependencies [1a3eb7f]
- Updated dependencies [ef4e8c5]
- Updated dependencies [40bc109]
- Updated dependencies [2f640d9]
- Updated dependencies [ac67006]
  - @objectstack/spec@19.0.0-next.6
  - @objectstack/platform-objects@19.0.0-next.6
