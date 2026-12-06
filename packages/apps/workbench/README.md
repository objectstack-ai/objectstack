# @objectstack/workbench

The built-in Workbench app (工作台): the everyday app every signed-in person can enter, with the platform's basic capabilities — a home, tasks (`sys_task`), notes (`sys_note`) and the approvals inbox. It is a console navigation-shell app packaged as its own ObjectStack app package (ADR-0048: one app per package), registered by `os dev` and `os serve` beside Setup and Account. It is not a kernel package: the package (`com.objectstack.workbench`) is project-scoped and the app is unlocked, so an administrator can customize it through its `.custom` pair, and hide it for some or all people with a permission set.

```typescript
import { WorkbenchAppPlugin } from '@objectstack/workbench';
```

Documentation: [Apps](https://objectstack.ai/docs/ui/apps)
