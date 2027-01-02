# Upgrade Script — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Upgrade scripts: code a package ships to correct the rows an earlier version
of it wrote. The platform runs each one after an upgrade, once per
organization, one batch at a time. The design is
`docs/design/48137-upgrade-scripts.md`.

Not a metadata type: nobody lists, overlays or edits one in an environment.
It is a key of the package, and its code has the shape of a job's: a
`handler` function that `os build` bundles into a sandboxed `body`.

> **Source:** `packages/spec/src/system/upgrade-script.zod.ts`

## TypeScript Usage

```typescript
import { UpgradeScriptSchema } from '@objectstack/spec/system';
import type { UpgradeScript } from '@objectstack/spec/system';

// Validate data
const result = UpgradeScriptSchema.parse(data);
```

---

## UpgradeScript

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Name of the script (snake_case), unique in the package for ever. The record of what has run is kept under it: a script that has finished is never run again, whatever its text says later, so new work gets a new name. |
| **version** | `string` | ✅ | The release of the package that brings the script, as x.y.z. Scripts run oldest version first, then in the order they are declared. Not above the version of the package. A script stays in the package after its release, for the customers who skip versions. |
| **description** | `string` | ✅ | One sentence on what the script changes, for the administrator who decides on the upgrade. |
| **objects** | `string[]` | ✅ | The objects the script writes. They are shown before the upgrade, and a write to any other object fails the batch. Each is an object this package declares or extends, and never a platform object, even one it extends. What the script only reads is not listed. |
| **handler** | `any` | optional | The code of one batch: a function that a file in `logic/` exports, with `capabilities` beside it. `os build` bundles it with its imports into `body` and fails when it cannot. It is called as `(ctx)`. `ctx.cursor` is `null` in the first batch and then what the batch before returned. It returns `{ cursor, done, skipped? }`, and is called again until `done` is true. The cursor is JSON of at most 2 KB, and differs from the one before while `done` is false. Write it so that a batch that runs twice does no harm. |
| **capabilities** | `Enum<'api.read' \| 'api.write' \| 'api.transaction' \| 'crypto.uuid' \| 'log' \| 'email.send' \| 'activity.append' \| 'calendar.read' \| 'notification.send'>[]` | optional | What the function in `handler` may use (api.read, api.write, api.transaction, crypto.uuid, log; `[]` when it uses nothing). Required beside a function, refused without one. |
| **memoryMb** | `integer` | optional | Memory limit of the function in `handler`, in megabytes (1 to 256; 32 when absent); the build moves it into `body.memoryMb`. Refused without a `handler` function that has `capabilities` beside it: a hand-written `body` states its own. |
| **timeoutMs** | `integer` | optional | Time limit of ONE batch in milliseconds, at most 300000. When absent, the limits of a job's body hold. The whole run has no limit: it is as many batches as it takes. |
| **body** | `{ language: 'js'; source: string; capabilities?: Enum<'api.read' \| 'api.write' \| 'api.transaction' \| 'crypto.uuid' \| 'log' \| …>[]; timeoutMs?: integer; … }` | optional | The sandboxed script, as `os build` writes it from `handler`: the shape of a job's `body`. It runs as the system in one organization, with no hook, flow or webhook of the app started by its writes. |

### Nested Shape: `UpgradeScript.body`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **language** | `'js'` | ✅ |  |
| **source** | `string` | ✅ | Function body source |
| **capabilities** | `Enum<'api.read' \| 'api.write' \| 'api.transaction' \| 'crypto.uuid' \| 'log' \| …>[]` | optional (default: `[]`) | Granted capability tokens |
| **timeoutMs** | `integer` | optional | Per-invocation timeout (ms) |
| **memoryMb** | `integer` | optional | Per-invocation memory cap (MB) |


---

