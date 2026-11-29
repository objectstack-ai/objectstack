---
name: objectstack-platform
description: >
  Bootstrap, configure, extend, and operate ObjectStack runtimes. Covers
  project setup (`defineStack`, drivers, scaffolding), declaring platform
  capabilities (`requires:` — which service plugins boot), plugin and
  service development (PluginContext, DI, kernel hooks like `kernel:ready`),
  and operations (CLI commands, migrations, deployment, test
  harnesses via LiteKernel). Use when the user is writing
  `objectstack.config.ts`, building a plugin or driver, turning a platform
  capability on, mounting the Hono HTTP layer, running `os` CLI commands, or
  planning deployment. Do not use for
  data schema design (see objectstack-data) or query patterns (see
  objectstack-query); data lifecycle hooks (beforeInsert / afterUpdate)
  belong in objectstack-data — only kernel / service-level events live here.
license: Apache-2.0
compatibility: Requires @objectstack/spec 19.x and @objectstack/core 19.x (Zod v4 schemas), Node 22+
metadata:
  author: objectstack-ai
  version: "19.0.0-next.2"
  domain: platform
  tags: project, defineStack, driver, hono, plugin, kernel, service, requires, capability, DI, lifecycle, cli, deploy, ops
---

# Platform — ObjectStack Bootstrap & Plugin System

## First checks

1. **Version.** Where the installed `@objectstack/spec` version differs from this skill's `compatibility` line, the installed contract is right.
2. **Read what exists.** `objectstack.config.ts` and the `src/*/index.ts` barrels it imports.
3. **Read the contract.** [references/_index.md](./references/_index.md) points at each Zod source in `node_modules/@objectstack/spec/src/`. `Read` it for exact keys, never from memory.
4. **Verify before reporting done.** `os validate` must pass ([Verify your work](./references/operations.md#verify-your-work)). Most traps below pass it.

## Traps

1. **No driver in `plugins:`.** `os dev` / `os serve` / `os start` resolve the driver from the database URL (`@objectstack/driver-sql` for SQL) and register `DriverPlugin` themselves. Construct one only when you own the runtime ([Driver Selection Guide](./references/operations.md#driver-selection-guide)).
2. **An installed package is customized from its pair, never edited.** In `hotcrm`'s paired writable `hotcrm.custom`, a same-named item with `overrides: { package: 'hotcrm', basedOn: '3.2.0' }` replaces the base's document whole (a view, flow, action, page, dataset, …); `DELETE …?package=hotcrm.custom` serves the base's again. Only the pair declares: a dependent's same-named item is refused, and its one fix is a new name. A permission set, position or capability is never overridden: copy it under a new name ("new similar"). An action override never widens who runs it: dropping a `requiredPermissions` entry is refused `declared_action_widens_access` ([the rest](./references/bootstrap.md#customizing-an-installed-package)).
3. **You own the server: `createHonoApp({ kernel })` from `@objectstack/hono`** (`prefix` defaults to `/api`). `HonoServerPlugin` is for when ObjectStack owns the socket; there are no `@objectstack/adapter-*` packages. `prefix` does not move auth: `/auth/*` follows the auth service's `basePath`, and a `prefix` that `basePath` is not inside refuses at boot ([HTTP Layer](./references/operations.md#http-layer-hono)).
4. **`manifest.engines.protocol`** (`engines: { protocol: '^19' }`) is checked before the runtime loads anything, and an out-of-range app is refused: change it when you move to a new protocol major, never to silence a mismatch.
5. **`manifest.namespace` is enforced once set**: with `namespace: 'crm'` every `object.name` must start with `crm_` or `defineStack` errors. Object and doc names, capabilities (`crm.export_data`) and positions carry it; every other name stays short (`send_email`). The object `name` is the table name: never set `tableName` or the retired object-level `namespace` field (refused at load), and never add a `sys_metadata` object ([Manifest](./references/bootstrap.md#manifest)).

## `defineStack()` keys

`defineStack()` accepts an `ObjectStackDefinitionInput` whose top-level keys
are `manifest`, `packages`, `objects`, `objectExtensions`, `picklists`,
`picklistExtensions`, `views`, `forms`, `apps`, `pages`, `dashboards`, `reports`,
`datasets`, `actions`, `flows`, `jobs`,
`emailTemplates`, `docs`, `books`, `positions`, `permissions`,
`capabilities`, `sharingRules`, `queues`, `assignmentRules`, `apis`, `webhooks`, `api`, `server`,
`agents`, `tools`, `skills`, `aiContexts`, `knowledgeSources`, `hooks`, `functions`, `mappings`,
`analyticsCubes`, `connectors`, `data` (seed), `datasources`,
`datasourceMapping`, `translations`, `i18n`, `plugins`, `devPlugins`,
`devHint`, `devLogins`, `demoStaff`, `requires`, `tiers`, `onEnable`, `appName`, `email`, `sms`, `push`.

There is **no** top-level `workflows` or `approvals` collection:
an approval is a flow with Approval nodes, and record
state machines are a `state_machine` validation rule on each object.
A phantom key (`roles:`, `policies:`) is no silent no-op:
the top level refuses it and the stack fails to load.
Each `objects[]` entry and field refuses an undeclared key too (`TS2353`). A surface not
closed yet (`connectors` is one) only warns that the key's
`value is dropped at load`: an error-in-waiting.

`queues` (`defineQueue`, `@objectstack/spec/security`; objectstack-data) and
`assignmentRules` (`defineAssignmentRule`, `@objectstack/spec/automation`;
objectstack-automation) need the ownership-queue service
`@objectstack/plugin-sharing` registers: a stack declaring either without it is
refused at boot.

### `requires:` — which service plugins boot

Tokens marked ° are always-on: every boot mounts them, and only `--preset minimal` drops them. Every other service plugin is opt-in (`requires: [...]` on the stack root turns it on), except the host defaults `mcp` and `pinyin-search`. Providers (`CAPABILITY_PROVIDERS`, `@objectstack/core`):

| Token | Provider package |
|:--|:--|
| `automation` | `@objectstack/service-automation` — flows, and any declarative `connectors:` entry |
| `analytics`° `cache`° `storage`° `queue`° `job`° `messaging`° `realtime` `settings`° `sms`° `push` `record-context` `knowledge` | `@objectstack/service-` + the token ([the `push` block](./references/operations.md#mobile-push)) |
| `mailbox` | `@objectstack/service-mailbox` — inbound mail |
| `marketplace` `package-registry`° | `@objectstack/service-package` |
| `audit` `email`° `sharing`° `approvals` `webhooks` `pinyin-search` | `@objectstack/plugin-` + the token |
| `mcp` | `@objectstack/mcp` |
| `triggers` | `@objectstack/trigger-record-change`, plus `trigger-schedule` and `trigger-api` |

- **Declaring is a demand.** A table token or `ai`/`ai-studio` YOU declared whose provider package is absent is a hard boot error; `hierarchy-security` only warns, and its scopes fall back to owner-only.
- **Under `--preset minimal`, pair `triggers` with `job`:** `triggers` alone arms record-change triggers; schedule and time-relative ones run on the job service, so scheduled flows stay silent.
- **AI-door confirmation is a service you register**: an `IActionConfirmationService` under `'ai.actionConfirmation'` gives the person the hand-off (`status: 'pending_confirmation'`, a `pendingId`); with none, `mcp`'s `run_action` is refused 428 `no_confirmation_service`.

The rest: [`requires:` in detail](./references/bootstrap.md#requires-in-detail).

## Seed Data

`data:` is authored with `defineSeed()`, which **objectstack-data** owns; `mode` (`ignore` default · `upsert` · `update`) decides what a replay does to existing rows: [Import modes](../objectstack-data/references/seeds.md#import-modes).

**A seed cannot create a person.** A `sys_user` row written through `data` is a directory row with no account. Declare the people in `demoStaff` (`name`, `email`, `manager` = another entry's `email`, a `position` / `permissionSets` this stack declares); `os dev`, and no other boot, creates each account and writes `manager_id` itself. `devLogins` creates and grants nothing ([Demo accounts](./references/bootstrap.md#demo-accounts--demostaff-vs-devlogins)).

## Where to go

| Task | Open first |
|:--|:--|
| A minimal stack, map format, barrels, project layout, the template, `strict: false`, `onEnable`, boot order, composing stacks | [bootstrap.md](./references/bootstrap.md) |
| A plugin: kernels, `PluginContext`, an example, its tests | [plugin-development.md](./references/plugin-development.md) |
| `init` / `start` / `destroy`, dependencies; services | [Plugin Lifecycle](./rules/plugin-lifecycle.md) · [Service Registry](./rules/service-registry.md) |
| Kernel events (a `data:*` hook registers and never fires) | [plugin-hooks.md](./references/plugin-hooks.md) |
| The `os` CLI, ports, `os migrate`, `os deploy` to your Cloud environment, `os mcp connect`, push, Docker, health, pitfalls | [operations.md](./references/operations.md) |
| App or platform? | **objectstack-project** |
