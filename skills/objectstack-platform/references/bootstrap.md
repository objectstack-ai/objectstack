# Platform — bootstrap examples and composition notes

`check:skill-examples` skips the unmarked blocks: each imports a file of the
project or calls an app helper.

### Minimal Example

<!-- os:check -->
```typescript
import { defineStack } from '@objectstack/spec';
import { Field } from '@objectstack/spec/data';

export default defineStack({
  manifest: {
    id: 'com.example.todo',
    version: '1.0.0',
    type: 'app',
    name: 'Todo Manager',
  },
  objects: [
    {
      name: 'task',
      label: 'Task',
      sharingModel: 'private',
      fields: {
        title:    Field.text({ required: true }),
        status:   Field.select({ options: [
          { label: 'Open', value: 'open' },
          { label: 'Done', value: 'done' },
        ], defaultValue: 'open' }),
        due_date: Field.date(),
      },
    },
  ],
});
```

### Strict Validation

`defineStack()` validates by default (`strict: true`):

1. **Zod schemas** — field names, types, enums
2. **Cross-references** — views/actions/flows reference defined objects
3. **Seed data** — dataset objects exist in the definition

Disable it with `defineStack(config, { strict: false })` (objects another plugin provides).

### Map Format (Key → Name)

All named collections support **map format** where the key becomes the `name` field:

<!-- os:check -->
```typescript
import { defineStack } from '@objectstack/spec';
import { Field } from '@objectstack/spec/data';

export default defineStack({
  // preferred
  objects: {
    task: { sharingModel: 'private', fields: { title: Field.text() } },
  },
});
```

### Manifest

The entry file holds the rules (`engines.protocol`, the namespace prefix, which
names carry it); this is the rest.

- `engines.protocol` is stamped by `create-objectstack`; an out-of-range app is
  refused at the boundary with the exact migration command.
- The prefix check is `validateNamespacePrefix` in `@objectstack/spec` (ADR-0048);
  the legacy `<ns>__<short>` double-underscore form is rejected, and
  `sys_`-prefixed names are platform-reserved and exempt.
- The namespace is also a package-ownership key — installing two packages that
  both claim `crm` fails with `NamespaceConflictError` (downgrade to a warning
  with `OS_METADATA_COLLISION=warn`). Never `actions`, `connectors`, `global`,
  `hooks`, `oauth`, `runs`, `trigger` (route literals; `os validate` and build
  refuse).
- A position holds one slot per environment (ADR-0150). The names that stay
  short (flows, actions, hooks, apps, pages, dashboards, reports, datasets,
  permission sets, tools, skills, agents, context packs) are identified by
  package and name. A prefixed name stays valid; no name starts with `_`, which
  the router reserves. `os lint`'s `naming/namespace-prefix` warns on a bare
  capability or position name, and when one package declares an app, page,
  dashboard, flow, report or dataset name twice, or an action name twice on one
  object.

### Project Structure Conventions

`objectstack.config.ts` at the root is THE entry point (`defineStack()`), beside
`package.json` and `tsconfig.json`. Metadata lives under `src/<collection>/` —
`objects/`, then the optional `views/`, `apps/`,
`flows/`, `actions/`, `dashboards/`, `reports/`, `datasets/`, `i18n/` and
`handlers/` (runtime hook handlers) — each with a barrel `index.ts`.
Files are named `{name}.{type}.ts` (`task.object.ts`, `main.app.ts`); machine
names and config keys follow **objectstack-data** → Naming.

### Barrel Import Pattern

```typescript
// src/objects/pm_task.object.ts: a named export, no default
export const PmTask = ObjectSchema.create({ name: 'pm_task', /* … */ });

// src/objects/index.ts: `.js` specifier
export { PmTask } from './pm_task.object.js';
export { PmProject } from './pm_project.object.js';

// objectstack.config.ts
import * as objects from './src/objects/index.js';
import * as views from './src/views/index.js';
import * as flows from './src/flows/index.js';

export default defineStack({
  manifest: { id: 'com.example.pm', namespace: 'pm', version: '1.0.0', type: 'app', name: 'PM',
    engines: { protocol: '^19' } },
  objects: Object.values(objects),
  views: Object.values(views),
  flows: Object.values(flows),
});
```

### Scaffolding Command

```bash
# On a terminal, asks for the template and the languages
npx create-objectstack my-app

# For an empty project; `--locale` answers the other question
npx create-objectstack my-app -t blank
```

With no name it uses the current directory and its name. With no terminal
it asks nothing: no `-t` means `starter`, no `--locale` all languages.
`starter` holds companies, contacts and help articles; `blank` holds no object.
Both are bundled, with `requires: ['automation', 'triggers', 'approvals']`,
no `plugins:`, and each `src/*/index.ts` handed to its stack key. The
scaffolded `AGENTS.md` says how to add to them.

## Runtime Boot Sequence

```
objectstack.config.ts
  └── defineStack({ manifest, objects, views, ... })
        │
        ▼
CLI: `os serve` / `os dev`
  1. Load .env files (NODE_ENV-based)
  2. Dynamic import of config file
  3. Create Runtime + ObjectKernel
  4. Auto-detect and register plugins (in this order):
     ├── ObjectQLPlugin (if objects defined)
     ├── DriverPlugin (memory in dev, SQL in prod)
     ├── AppPlugin (loads the defineStack bundle)
     ├── I18nServicePlugin (if translations/i18n defined)
     ├── HonoServerPlugin (registered BEFORE AuthPlugin — the server must
     │     exist for plugins that mount routes during init/start)
     ├── AuthPlugin
     ├── Split platform-app plugins (ADR-0048, optional/best-effort):
     │     @objectstack/setup → createSetupAppPlugin   (first-run wizard)
     │     @objectstack/account → createAccountAppPlugin
     │     (@objectstack/studio is intentionally NOT default-loaded — the
     │      Console, mounted at /_console/ by `--ui`, ships its own Studio
     │      surface at /_console/studio/…)
     ├── RESTPlugin (auto-generated API)
     ├── DispatcherPlugin
     └── AIServicePlugin (reverse-mounted by a cloud host)
  5. Runtime.start() → init + start all plugins
  6. Server listens on the resolved port
```

**Port resolution** and conflict behaviour: [Ports & networking](./operations.md#ports--networking).

### Plugin Loading Order Matters

Plugins initialize in registration order.

| Plugin | Depends On | Reason |
|:--|:--|:--|
| ObjectQLPlugin | (none) | Core data engine, should load first |
| DriverPlugin | (none) | Registers driver service |
| AppPlugin | ObjectQLPlugin | Registers objects/metadata with engine |
| AuthPlugin | ObjectQLPlugin | Needs user/session objects |
| RESTPlugin | ObjectQLPlugin, AppPlugin | Generates routes from registered objects |
| AIServicePlugin | ObjectQLPlugin, AppPlugin | Needs metadata for tool generation. **Cloud / EE only** — `@objectstack/service-ai` moved to cloud (cloud ADR-0025); the open edition has no in-UI AI plugin and uses `@objectstack/mcp` (BYO-AI) |

### `requires:` in detail

The entry file's `requires:` section holds the provider table and the rules
that bite most often; this is the rest.

- Under `--preset minimal`, `email`, `approvals` or `auth` keeps `job` and `queue`.
- The host defaults are mounted under every preset: `mcp` unless
  `OS_MCP_SERVER_ENABLED=false`, and `pinyin-search` when `i18n` names a `zh-*`
  locale (`OS_SEARCH_PINYIN_ENABLED` overrides).
- `record-context` serves `get_record_context`, **objectstack-ai**
  [context packs](../../objectstack-ai/references/context-packs.md).

The tokens in `PLATFORM_CAPABILITY_TOKENS` not in the provider table do not
resolve through it:

- **Tier-gated** — `ai`, `ai-studio`, `i18n`, `ui`, `auth`: dedicated blocks
  in `serve.ts` `run()` open their tier instead
  (`ai`/`ai-studio` through the intent-driven AI block).
- **Enterprise / cloud** — `hierarchy-security` ships in
  `@objectstack/security-enterprise`, loaded through `plugins[]`; `ai-seat`,
  `governance`, `audit-compliance` and `access-policy-console` are resolved
  only by cloud's objectos-runtime.

The authoritative list is `PLATFORM_CAPABILITY_TOKENS`
(`@objectstack/spec`, `kernel/platform-capabilities.ts`) — an unknown token is
**rejected by `defineStack` at authoring time**.

- **Precedence:** `requires` › `tiers` › `--preset` › built-in default. An
  explicit instance in `plugins:` always shadows capability resolution.
- **Declaring is a demand** covers a provider-table token or `ai`/`ai-studio`
  YOU declared; one the platform auto-injects for you stays best-effort (warn
  and continue). An enterprise / cloud token with no provider only warns at
  boot.
- **`auth` implies `email`**, even under `--preset minimal`: auth callbacks
  need the mail service.
- **Keep `automation` whenever `plugins:` lists a connector** — connector
  executors register their provider factories with it, and without it boot
  fails.
- **AI-door confirmation:** `mcp`'s `run_action` and `resume_run` never run an
  action declaring `ai.requiresConfirmation: true` on the call, and refuse any
  call that sends `confirm`; with no registered service (the open build) the
  428 carries `details.reason: 'no_confirmation_service'`. An AI service
  account is refused `service_account`; a stdio client asked through
  `elicitation`, `declined` / `cancelled` / `timed_out`: objectstack-ai → **MCP**.

### `onEnable` — where an app binds runtime code

`objectstack.config.ts` may export `onEnable` beside its default stack.
`AppPlugin` invokes it during boot with live runtime handles, to register action
handlers or provision a fixture datasource. A job `handler` named in `functions`
needs none: it gets `ql`, and the `executionContext` for each call's `context`.

```typescript
export const onEnable = async (ctx: { ql: { registerAction: (...a: unknown[]) => void } }) => {
  registerTaskActionHandlers(ctx.ql);
};
```

### Programmatic Bootstrap (Without CLI)

```typescript
import { Runtime, DriverPlugin, AppPlugin } from '@objectstack/runtime';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { InMemoryDriver } from '@objectstack/driver-memory';
import appConfig from './objectstack.config';

// start() waits for every use(), and rejects if a plugin is refused.
// Booting with getKernel().bootstrap(): await getKernel().use(plugin)
const runtime = await new Runtime()
  .use(new ObjectQLPlugin())
  .use(new DriverPlugin(new InMemoryDriver()))
  .use(new AppPlugin(appConfig))
  .start();
```

## Multi-App Composition

Host several apps in one runtime by registering an `AppPlugin` per app
(`packages/cli/src/commands/serve.ts`). Each app contributes its objects under
their globally unique `name`; use it directly in queries, hooks, formulas, and
REST URLs.

`composeStacks()` (`@objectstack/spec`) merges stacks at authoring time, with
`objectConflict` / `manifest` strategies. A suite (an app package plus module
packages, one app each) composes with
`composeStacks(stacks, { manifest: 'preserve' })`, which keeps each package's
own id (`examples/app-multi-package`). A flat `manifest` (`'last'`, the
default, `'first'` or an index) keeps one, so two or more apps under one `app`
or `module` package id are refused (`STACK_SINGLE_APP_VIOLATION`, 422).

## Customizing an installed package

ADR-0146: customize a base `hotcrm` in its paired writable `hotcrm.custom`: a same-named item there with `overrides: { package: 'hotcrm', basedOn: '3.2.0' }` (its `manifest.id`/`manifest.version`) replaces the base's document whole. Reads honour it only from the pair (the row's `package_id`), for a view, dashboard, report, email_template, translation, flow, action, page, app, dataset, doc, book or mapping, never judging `basedOn`. An email template is one item per (name, locale): an override names a locale the base ships; one it does not ship is added without `overrides`. Then no `?package`, `?package=hotcrm`, the layered read and both lists serve it, and removing the pair's item (`DELETE …?package=hotcrm.custom`) serves the base's again; the env-wide list holds one item per name one code package ships (a dependent's stays under its own `?package=`); a pre-D11 unbound Setup row wins over the base's (not `doc` one enabled package ships) until `os migrate packageless-overlays` moves it, and once movable as a declared override, its package-less save, publish, reset and rollback are refused; an email-template row at a locale the base does not ship moves as the pair's own member and keeps that write. The base's address serves the pair's added locale too (both lists, the layered read with `code` null and `effective` the pair's, the execution list, a send in that locale); one a dependent adds under the base's name is served only under its own `?package=`. An undeclared pair row or a dependent's row at a base-shipped locale is an orphan in the layered read's `overlay`, `effective` = the base's. An override may narrow a public form's anonymous intake, never re-open one any honoured body withdrew. `GET /packages/hotcrm.custom/export` carries it with `overrides`.

The pair comes from `POST /api/v1/packages/hotcrm/ensure-customization`: `namespace` = the base's + `_custom`, `dependencies: { hotcrm: '^<major>' }`; `GET /packages/hotcrm/customizations` lists its overrides, extensions, switched-off items and `arrangements` (`{ object, key }` per `fieldGroups`, `relatedLists` or `actionLayout` its object extension writes; no content, no diff), and uninstalling the base is refused (`409`) while the pair exists. Only the pair declares: the save, publish and install doors, `os validate` and `os build` refuse `overrides` from any other package, and a dependent's item under a base item's name: rename it. A permission set, position or capability is never overridden: [Setup adjusts](../../objectstack-data/rules/security.md#an-installed-apps-access-is-adjusted-in-setup-in-place) a set's cells or a position's sets in place, stored in the pair. An object is extended (`__c` fields, **objectstack-data**); a flow is overridden or copied (**objectstack-automation**). An action override keeps the base's `objectName` (keyed `OBJECT:NAME`; another object is refused `declared_package_ships_no_such_item`) and replaces its behaviour (`type`, `body`, `label`, `visible`, …) whole, for whoever could already run the base: dropping a `requiredPermissions` entry, turning `ai.exposed` on or `ai.requiresConfirmation` off is refused `declared_action_widens_access`, both `403 NOT_OVERRIDABLE`.

`PATCH /api/v1/packages/:id` reads `name`, `description`, `version`, `dependencies` and `syncable` (`true`: [`os pull` / `os push`](./operations.md#syncable-packages) keep the package and its files in step), flat or all under `manifest`, and refuses any other body key (`400 VALIDATION_ERROR`): a package's metadata is saved as items, `PUT /api/v1/meta/:type/:name?package=hotcrm.custom`.

That read's `contributions` lists what other packages add to the base, one entry per item with its `packageId`: a `field` or `flow` names the base's `object` it is on, a `nav` item the base's `app`, its `group` if any, and its id as `name`; `counts.contributions` counts items, not packages.

## Demo accounts — `demoStaff` vs `devLogins`

A seed deals records to people (`owner_id: 'Legal Counsel 1'`) declared in
`demoStaff`; `os dev` creates each account after the development admin,
signing in with the seed password (`--admin-password`, default `admin123`) —
an entry carries no `password`:

<!-- os:check -->
```typescript
import type { DemoStaff } from '@objectstack/spec/system';

const demoStaff: DemoStaff[] = [
  { name: 'Legal Lead', email: 'lead@example.com' },
  { name: 'Legal Counsel 1', email: 'counsel1@example.com', manager: 'lead@example.com',
    position: 'crm_legal_counsel', permissionSets: ['crm_contracts_editor'] }];
```

`name` is what a seed reference resolves by; a platform set such as
`admin_full_access` in `permissionSets` is refused; for `manager` the
boot writes `manager_id` itself once every account exists and keeps one set
by hand, so no seed hook writes it; a display name, an address no entry
has, the entry itself or a loop is refused at load; `os build` drops the
key. `devLogins` only prints an existing account on the boot
banner.

## App or platform

Business features belong in the app; capability belongs in the platform. The
test, and what to do with a platform gap, are **objectstack-project**'s. Two
things it does not say: never "land the half we can" (that spends the
contract-first option and leaves a decision half-executed), and before
resuming, re-run the defect's own reproduction on the version you pin.

## Complete Working Example

**`package.json`**:
```json
{
  "name": "my-todo-app",
  "type": "module",
  "scripts": {
    "dev": "objectstack dev",
    "start": "objectstack start",
    "build": "objectstack build",
    "validate": "objectstack validate"
  },
  "dependencies": {
    "@objectstack/spec": "19.0.0",
    "@objectstack/runtime": "19.0.0",
    "@objectstack/driver-memory": "19.0.0",
    "@objectstack/plugin-hono-server": "19.0.0"
  },
  "devDependencies": {
    "@objectstack/cli": "19.0.0",
    "typescript": "^5.3.0"
  }
}
```

**`src/objects/task.object.ts`** — `export const Task = ObjectSchema.create({ … })`. Field
types, `indexes:` and the rest of the object surface are **objectstack-data**'s;
`os generate object task` writes the shape to copy.

**`src/objects/index.ts`** and **`objectstack.config.ts`**: the
[Barrel Import Pattern](#barrel-import-pattern) with `objects` alone, under the
[Minimal Example](#minimal-example)'s manifest.

```bash
os dev --ui
# → Server at http://localhost:3000
# → REST API at http://localhost:3000/api
# → Console at http://localhost:3000/_console/
```
