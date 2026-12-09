# @objectstack/workbench

## 19.0.0-next.7

### Patch Changes

- 8f24289: feat(workbench): the workbench home is a served page of registered blocks
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - `@objectstack/platform-objects/pages` exports `WorkbenchHomePage` (`workbench_home`, `type: 'home'`, `kind: 'full'`): a `header` region with the greeting, ask-AI and apps blocks, and a `main` region with today, recent, start, drafts, activity and connect-assistant, in the default order. Its `label` carries a `pages.workbench_home` entry in every shipped locale.
  - `@objectstack/workbench` registers the page beside the workbench app, so it is served from `com.objectstack.workbench`.
  - The console's workbench home (`workbench:home`) reads that page by name and draws its regions in order through the workbench's own block registry, from one shared reading. The default arrangement looks as it did; on a phone the apps block still sits right under the greeting. An environment that does not serve `workbench_home` (one that registers the workbench app without `WorkbenchAppPlugin`) draws the page-not-found state on the home instead of the sections.
- Updated dependencies [cf4d9b2]
- Updated dependencies [cf4d9b2]
- Updated dependencies [951cd61]
- Updated dependencies [c69722e]
- Updated dependencies [51a31e0]
- Updated dependencies [aca32d2]
- Updated dependencies [b9292dd]
- Updated dependencies [d78a817]
- Updated dependencies [2475dac]
- Updated dependencies [2affdcd]
- Updated dependencies [7017e4e]
- Updated dependencies [8f24289]
- Updated dependencies [1265a30]
- Updated dependencies [860fa47]
- Updated dependencies [33a4274]
- Updated dependencies [04a5aaf]
- Updated dependencies [fd4fd3d]
- Updated dependencies [5c80f89]
- Updated dependencies [b931a45]
- Updated dependencies [00347b5]
- Updated dependencies [35d5985]
- Updated dependencies [8824573]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [1fa1195]
- Updated dependencies [24810d7]
- Updated dependencies [bc3a0ac]
- Updated dependencies [01e2725]
- Updated dependencies [98a4b0c]
  - @objectstack/spec@19.0.0-next.7
  - @objectstack/platform-objects@19.0.0-next.7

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
- Updated dependencies [37c9ccb]
- Updated dependencies [43ae80e]
- Updated dependencies [d769237]
- Updated dependencies [9e0ca91]
- Updated dependencies [147f389]
- Updated dependencies [eecae94]
- Updated dependencies [9e0ca91]
- Updated dependencies [1a3eb7f]
- Updated dependencies [1e0063f]
- Updated dependencies [726956e]
- Updated dependencies [d6508b1]
- Updated dependencies [27d92b1]
- Updated dependencies [54e71e9]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [c9a2c40]
- Updated dependencies [c24c527]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [ac67006]
- Updated dependencies [5df2570]
- Updated dependencies [a817739]
- Updated dependencies [db16a83]
- Updated dependencies [478d982]
- Updated dependencies [111b057]
- Updated dependencies [6bf6e7f]
- Updated dependencies [c385d91]
- Updated dependencies [e5d395d]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [784e769]
- Updated dependencies [1602a49]
- Updated dependencies [c0847eb]
- Updated dependencies [cf323ff]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [b82e007]
- Updated dependencies [a071255]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [57357ab]
- Updated dependencies [d5be690]
  - @objectstack/spec@19.0.0-next.6
  - @objectstack/platform-objects@19.0.0-next.6
