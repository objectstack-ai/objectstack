# @objectstack/workbench

The built-in Workbench app (工作台): the everyday app every signed-in person can enter, with the platform's basic capabilities — a home, tasks (`sys_task`), notes (`sys_note`) and the approvals inbox. It is a console navigation-shell app packaged as its own ObjectStack app package (ADR-0048: one app per package), registered by `os dev` and `os serve` beside Setup and Account. Its package (`com.objectstack.workbench`) is `scope: 'system'`, so it cannot be uninstalled, and the app is locked (`protection.lock: 'full'`).

```typescript
import { WorkbenchAppPlugin } from '@objectstack/workbench';
```

Documentation: [Apps](https://objectstack.ai/docs/ui/apps)
