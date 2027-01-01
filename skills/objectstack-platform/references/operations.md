# Part 3 — Operations: CLI, Testing, Deployment

## Daily-loop commands

| Command | What it does |
|:--|:--|
| `os init` | Scaffold a new project (alternative to `npx create-objectstack`) |
| `os dev` | Start the dev server with hot metadata reload. `--seed-admin` (default **on** for plain `os dev`) seeds a loginable dev admin **in-process via the runtime** (env vars `OS_SEED_ADMIN*`) with **no login** yet (default `admin@objectos.ai` / `admin123`; override with `--admin-email` / `--admin-password`; disable with `--no-seed-admin`). `--fresh` = ephemeral clean OS_HOME/DB, implies `--seed-admin`. |
| `os dev --ui` | Also mount the bundled Console portal at `/_console/` (there is no separate `os studio` command) |
| `os validate` | Validate `objectstack.config.ts` — [Verify your work](#verify-your-work) |
| `os lint` | Style/convention lint on metadata files |
| `os info` | Print a metadata summary of the config (objects, apps, and other collections; `--json`) |
| `os doctor` | Diagnose common setup issues |

## Build & runtime

| Command | What it does |
|:--|:--|
| `os build` | Compile TS metadata, bundle, and produce `dist/` |
| `os compile` | Compile to portable JSON artifact |
| `os serve` | Serve a compiled stack in production mode |
| `os start` | Quick-start a server: auto-compiles `objectstack.config.ts` when no artifact is present, and falls back to an empty kernel with the Console + marketplace when there is no config at all. It does **not** validate env or apply migrations — run `os validate` / `os migrate apply` yourself |
| `os generate <kind>` | Scaffold `object` `view` `action` `flow` `dashboard` `app` `skill` `picklist` `permission` `dataset` `form`; the agent kind is retired, write `defineAgent` by hand (ADR-0164) |

The CLI ships an `os` binary; `objectstack` is an alias for it. Runtime
metadata comes from source files during local development or from a compiled
artifact, never through the environment's business database: `os compile`
writes `dist/objectstack.json`, and
`OS_ARTIFACT_PATH=./dist/objectstack.json os dev` boots from it.

## Verify your work

Metadata mistakes surface at runtime, not at edit time: a bare field ref in a
predicate (`done` for `record.done`) faults, so an `error` validation rule
refuses each write naming the rule and an action's `visible` hides it; a
dangling dashboard widget binding renders an empty chart. Both are caught at
author time by one command:

```bash
os validate     # the gates below; `os build` runs them too
```

1. **Zod protocol schema** — the stack conforms to `@objectstack/spec`.
2. **CEL / predicate validation (ADR-0032)** — every `visible` / `disabled` /
   `requiredWhen` / validation rule / flow condition / sharing rule is parsed
   for CEL syntax *and* checked that each `record.<field>` reference exists on
   the target object.
3. **Widget-binding integrity (ADR-0021)** — every dashboard widget's
   `dataset` / `dimensions` / `values` resolves to a declared dataset/field.

Both exit non-zero with a located, corrective message.

## Ports & networking

Port resolution is the same for `os dev` and `os start` (both spawn `os serve`):

```
--port <n>  ›  $OS_PORT  ›  $PORT  ›  3000   (default)
```

| Mode | If the resolved port is busy |
|:-----|:-----------------------------|
| **Dev** (`os dev`, or `NODE_ENV=development`) | Auto-hops to the next free port (up to +100). The startup banner shows the *actual* bound port. |
| **Production** (`os start`) | **Fails loudly and exits 1.** |

**Production guidance:**

- **Pin the port explicitly** — `PORT=8080 os start`.
- **Keep these in sync when you change the port** (mismatch ⇒ better-auth
  `Invalid origin` 403 / CORS failures):
  - reverse-proxy upstream (`nginx`/`caddy`)
  - `OS_BASE_URL`, the deployment's one public address (older name
    `OS_AUTH_URL` still works, and wins when both are set)
  - `OS_TRUSTED_ORIGINS` (CORS allow-list)
  - the app's `hostname`
- **Recommended topology:** TLS on a reverse proxy (`:443`) in front of the
  app's internal high port.

## Data & migrations

| Command | What it does |
|:--------|:-------------|
| `os data create` / `get` / `query` / `update` / `delete` | Record-level CRUD against a running server (there is no `os data seed` / `export` / `import` — seed data in the `data:` collection loads automatically at boot) |
| `os diff` | Compare two ObjectStack config files and detect breaking changes |
| `os meta register` | Register (create/update) metadata on a target server (there is no `os meta apply`) |
| `os migrate plan` / `os migrate apply` | Preview / reconcile DB drift from metadata; `apply` loosens only, `--allow-destructive` for drops/tightenings (forward-only; `os rollback` was removed) |

## Environments & deploy

| Command | What it does |
|:--------|:-------------|
| `os environments list` / `create` / `switch` | Manage cloud environments |
| `os environments use-runtime <url> --token <key>` | Deploy to a self-hosted runtime instead: the key (one it issued) is tried first (`--no-verify` skips), then kept in `~/.objectstack/cloud.json` (0600) across cloud login/logout. `--forget` or `os environments switch` targets the cloud again |
| `os cloud login` / `logout` / `whoami` | Cloud auth subcommands (there are no `os cloud logs/metrics/status`) |
| `os deploy` (or `npm run deploy`, or `d` in `os dev`) | See an edit on your org's ObjectOS Cloud environment: build, publish `<manifest.version>-dev.<timestamp>`, install, wait until served. Environment: `--env <id>`, else the one `os environments switch` recorded (kept across `os cloud login`), else your organization's only one. `--no-wait`; `--wait-timeout <seconds>` (600). A `use-runtime` target: below |
| `os package publish [dist/objectstack.json] [--env … --install --visibility org]` | Upload the compiled artifact as a versioned package to the cloud catalog (ADR-0008 P3). Listing, README, review, admin screens: [Marketplace handbook](https://objectstack.ai/docs/deployment/marketplace-handbook) |
| `os package install <manifest-id │ ./dist/objectstack.json> [--version │ -u/--url]` | Install a package into a **running** runtime. Catalog mode (by manifest id) or air-gapped local-artifact mode. Auths as a **target runtime** user (`-t/--token` or `--email/--password`; env `OS_RUNTIME_TOKEN` or `OS_RUNTIME_EMAIL`/`OS_RUNTIME_PASSWORD`), not the cloud login. No `-u`: the `use-runtime` runtime and, with no `-t`/`--email`, its key; else `http://localhost:3000` |
| `os mcp connect` | Register the cloud environment's MCP server (picked as `os deploy` picks it) with Claude Code (`claude mcp add`); `--url <base>` for a self-hosted or local server (named `objectstack`); `--name`; `--print` runs nothing (other clients). Stores no token: the client runs the server's own OAuth |

**`os deploy` exit 1, cloud:** a refusal before any write publishes nothing: log in (`os cloud login`), pick an environment (`--env`; none: create one in the ObjectOS Cloud console), or fix the local build or `manifest.version`; on `429 RATE_LIMIT_EXCEEDED` (installs per environment, default 5 at once then 6 a minute), deploy again after the `Retry-After` seconds the message names; on `413` (a publish over the default 16 MiB), trim seed data or inline documents. `could not build …: <reason>`: the environment's build failed, it keeps serving the previous one; fix and deploy again. `Timed out after …`: the install is recorded and a failing build reads as pending for minutes; deploy again with a longer `--wait-timeout`, or see the build in the ObjectOS Cloud console.

**A `use-runtime` target** (no `--env`) asks for no cloud login: build, dry-run plan, install, live on `hotLoaded`. Exit 1: a failed build; a dry run refused, unserved (no install-local) or ignored (an older runtime installed: upgrade it); an install refusal (rerun with the `--confirm-access-upgrade` / `--confirm-upgrade <token>` it printed, or `--confirm-global-uniques` if its installation-wide `unique` constraints are meant platform-wide, else set them `unique: 'organization'`); installed but not loaded (live after a restart).

> `os package install`'s install-local endpoint is served by `MarketplaceInstallLocalPlugin`
> (`@objectstack/cloud-connection`, ADR-0008/0009).

## Syncable packages

`os pull` / `os push` (ADR-0171) keep the files of a small NEW package of plain data and short scripts in step with a server where people adjust it in Studio: objects with fields, hooks, flows, forms, actions, list views, datasets, reports, dashboards, pages, one app menu, permission sets, positions, translations. Jobs, a flow step that calls a `function` of the app's code and other code stay in `src/`. [Guide](https://objectstack.ai/docs/deployment/syncable-packages).

- **Mark:** `syncable: true` in the manifest of `packages/<id>/index.ts`. `defineStack` refuses such a stack, so `objectstack.config.ts` never imports it. `os generate TYPE NAME --package ID` writes a file into it.
- **The files are read, never run.** One definition per file, named for it (`objects/ticket.object.ts`, `hooks/x.hook.ts`, `flows/x.flow.ts`, `forms/OBJECT.KEY.form.ts`, `actions/x.action.ts`, `views/ticket.view.ts`, `datasets/x.dataset.ts`, `reports/`, `dashboards/`, `pages/`, `apps/`, `permissions/x.permission.ts`, `positions/` alike, `translations/fr.translation.ts`), exported from the folder's `index.ts`. Literal values only: no constant, spread, template holding a value or import outside `@objectstack/spec` (but a `handler`'s function, below). The only calls are `ObjectSchema.create`, `Field.*` and `defineTranslationBundle`; the rest are typed constants (`export const X: UI.Dataset = { … }`, `UI.Report`, `UI.Dashboard`, `UI.Page`, `UI.Form`, `UI.Action`, `Data.Hook`, `Automation.Flow`, `Security.PermissionSet`, `Identity.Position`), never `defineDataset` / `defineReport`. A hook's `object` (never `'*'`), an action's `objectName`, a page's or form's `object` and a dataset name this package's objects, a report or widget its datasets, the menu its reports, dashboards and pages, never another's. A permission set gives rights on this package's objects and the platform's, never `'*'`. An `html` page leaves `requires` out: the server works it out. The push plan names each public form address it opens or closes.
- **Scripts:** the script of a hook, an action or a flow's `script` step (there in `config`) is text in `body` (`{ language: 'js', source, capabilities: [] }`; `source` is a template literal, a backslash is `\\`), and a Studio edit of it comes back with `os pull`. Or `handler: fn` with `capabilities` beside it, `fn` imported from the package's own `logic/` (`import { fn } from '../logic/FILE.js'`): `os push` checks its types, bundles it and replaces a server edit of that script; `os pull` never writes `logic/`. An action in an object's file cannot name a function, and a step with `config.function` is refused by file and line, in a loop too.
- **Any other type** (a job, a connector) in the package stops both commands and goes in one of its own.
- **Order:** `os pull` before editing and before pushing; `os validate` finds what a push would refuse in the files, with no server or key (`os build` leaves the package out); `os push`; commit after a pull. `--url` / `--token` or `OS_RUNTIME_URL` / `OS_RUNTIME_TOKEN`, else the server the project keeps (that of its first sync), then `use-runtime`'s, then `os login`'s.
- **Conflict:** `os pull` leaves git conflict marks, lists what each side changed and exits 1. Make the file say what both changed (a block can hold several), delete the marker lines, push.
- **After a pull** it lists what a push would send. Not your changes: the files are older (another git branch or commit). ⛔ Never push; get the newer files from git, or a person runs `os pull --replace`.
- **Confirmations:** `--yes` answers only the question for a server not on this machine. `--replace` and `--allow-data-loss TYPE/NAME` need a person's yes on a terminal, locally too: say what would be lost and let them run it. ⛔ A push stopped by an unpulled change is answered by `os pull`, never `--replace`. No sync recorded here (`.objectstack/sync/`: per machine, git-ignored) and the sides differ: both stop and a person picks one with `--replace`: `os pull` the server's, `os push` the files'.
- **Exit 1:** not in step, stopped before any write (no key, a key that may not change metadata or see everything, a question with no terminal, anything refused above), or a push of unknown outcome (push again). The output names each thing; a no on purpose exits 0.

## Mobile push

`requires: ['push']` reads the `push` key (`PushServiceConfigSchema`).
No key or `{}` is the hosted relay under the server's cloud binding (unbound,
the server boots and sends nothing); boot refuses it only when `OS_CLOUD_URL`
is `off`, `none`, `local` or `disabled`. White-label: `transport: 'direct'`,
one block per vendor, at least one:

<!-- os:check -->
```ts
import { defineStack } from '@objectstack/spec';
export default defineStack({ requires: ['push'], push: { transport: 'direct',
  apns: { teamId: 'A1B2C3D4E5', keyId: 'K1L2M3N4P5', topic: 'com.acme.app', environment: 'production', credentialRef: 'APNS_P8_KEY' },
  fcm: { projectId: 'acme', credentialRef: 'FCM_SA_JSON' } } });
```

`credentialRef` names each secret (an env-var name in the open tier); an inline
`privateKey`, `serviceAccount` or PEM/JSON value is refused.

## Shipping a plugin

Authoring stops at `kernel.use(plugin)`; these make it distributable.
`manifest.type: 'plugin'` is what marks the package as one.

| Command | What it does |
|:--|:--|
| `os plugin build [--out dist/x.osplugin]` | Bundle from `objectstack.plugin.json` into a reproducible ustar+gzip `ID-VERSION.osplugin` with per-file `sha256-` integrity |
| `os plugin sign` | Sign the built artifact |
| `os plugin publish` | Upload it to the catalog |

## Testing pattern

Test a plugin with `LiteKernel` — it skips the cloud bits and plugin
discovery. An app tests itself with `bootStack` (objectstack-project). Assemble the same plugins the
CLI would auto-register (`use()` is synchronous and chainable):
`new ObjectQLPlugin()`, `new DriverPlugin(new InMemoryDriver())` and
`new AppPlugin(stack)` (imports: [Programmatic Bootstrap](./bootstrap.md#programmatic-bootstrap-without-cli)).
The vitest shape: [Testing Plugins](./plugin-development.md#testing-plugins).

- **Reset between tests:** create a fresh `LiteKernel` per test, and there is no `reset()`.
- **HTTP-level tests:** mount `createHonoApp({ kernel })` and drive it with `app.request(...)` / `fetch`.

## Driver Selection Guide

Memory and MongoDB may loudly refuse a query capability SQL serves.

| Driver | Package | Best For | Notes |
|:-------|:--------|:---------|:------|
| **Memory** | `@objectstack/driver-memory` | Dev, testing, prototyping | `InMemoryDriver` — data lost on restart |
| **SQL** | `@objectstack/driver-sql` | Production (PostgreSQL, MySQL, SQLite) | `SqlDriver` (`pg` / `mysql` / `better-sqlite3` clients) |
| **MongoDB** | `@objectstack/driver-mongodb` | Production (document store) | `MongoDBDriver` |
| **SQLite WASM** | `@objectstack/driver-sqlite-wasm` | Browser / WebContainer | `SqliteWasmDriver` — in-process, no server |
| **Turso** | `@objectstack/driver-turso` | Edge, serverless, multi-tenant | Optional package: a `libsql://` URL loads it; if missing, `MissingDriverPackageError` names the install command |

### Wiring a driver yourself

`plugins:` is for plugins the CLI cannot infer (connector executors, your
own plugins). Construct `DriverPlugin` yourself only when
**you** own the runtime — embedding via `Runtime` / `ObjectKernel`, or a test
that boots a kernel directly:
`new DriverPlugin(new SqlDriver({ client: 'pg', connection: process.env.DATABASE_URL }))`
(imports and a full boot:
[Programmatic Bootstrap](./bootstrap.md#programmatic-bootstrap-without-cli)).

## HTTP Layer (Hono)

| Package | Export | Use When |
|:--------|:-------|:---------|
| `@objectstack/hono` | `createHonoApp({ kernel, prefix })` | You own the server |
| `@objectstack/plugin-hono-server` | `HonoServerPlugin` | ObjectStack owns the socket |

To integrate another framework, mount the Hono app (a web-standard `fetch`
handler) or call the dispatcher yourself. `createHonoApp` creates an
`HttpDispatcher`, mounts explicit routes for auth and discovery, and delegates
everything else to it. The auth service's `basePath` defaults to
`/api/v1/auth` (`AuthPlugin`); a `prefix` it is not inside refuses the boot,
naming both.
Pass `createHonoApp` its own `rateLimit: { budget: { enabled: true, windowMs, maxRequests } }`
(without `enabled: true`: unmetered, no warning); `server.security.rateLimit` reaches only the CLI's own server.

## Deployment targets

| Target | Driver | HTTP layer | Notes |
|:-------|:-------|:-----------|:------|
| Node.js server | `driver-sql` | `plugin-hono-server` / `@objectstack/hono` | Default |
| Edge (Cloudflare Workers, Vercel Edge) | `driver-turso` | `@objectstack/hono` | Cold-start friendly; LiteKernel only |
| Serverless (Lambda, Vercel functions) | `driver-sql` (`pg` with pooler) / `driver-mongodb` | `@objectstack/hono` | Mind cold-start: prefer LiteKernel |
| Docker / Kubernetes | any | any | Use `os start` as the entrypoint; pin `PORT` and `EXPOSE` it. The official image (`ghcr.io/objectstack-ai/objectstack`): its required variables (pitfalls below): never baked in; `OS_DATABASE_URL=file:/path/on/a/mounted/volume/app.db` keeps SQLite |

**Office file preview** needs a host-run Gotenberg 9.x; without it Office files only download.
`OS_STORAGE_PREVIEW_CONVERTER_URL`, `OS_STORAGE_PREVIEW_CONVERTER_USERNAME`, `OS_STORAGE_PREVIEW_CONVERTER_PASSWORD`
(all or none); `OS_STORAGE_PREVIEW_MAX_SOURCE_MB` (30), `OS_STORAGE_PREVIEW_MAX_PAGES` (50),
`OS_STORAGE_PREVIEW_TIMEOUT_SECONDS` (25). Setup and fonts:
[Self-hosting](https://objectstack.ai/docs/deployment/self-hosting#file-preview-word-excel-powerpoint).

## Health & observability

- **Health endpoints:** the HTTP dispatcher exposes `GET /health` and
  `GET /ready` under the API prefix.
- **Logs:** plugins log via `ctx.logger`. Logger config is a **kernel
  construction** option (`new ObjectKernel({ logger })`), not a `defineStack` key.
- **Metrics:** the kernel's built-ins — `kernel.getPluginStartupDurations()`
  and `await kernel.checkAllPluginsHealth()`.
  There is no `metrics` service and no `@objectstack/plugin-prometheus`.

## Common ops pitfalls

| Symptom | Likely cause |
|:--------|:-------------|
| `os dev` hangs at "Loading metadata…" | Circular import in `objectstack.config.ts` — run `os validate` |
| Migrations apply locally but not in cloud | `env` scoping on the dataset excludes the target environment |
| Adapter 404s on auto-generated routes | `enable.apiEnabled: false` on the object, or missing `os build` |
| LiteKernel test passes, ObjectKernel boot fails | Compare your test's `use()` list against the `os dev` boot log |
| Hot reload misses new objects | Barrel `src/objects/index.ts` not re-exporting |
| Login works but **Setup / Studio missing** | The user isn't a platform admin: Setup/Studio are gated by `setup.access` / `studio.access` on `admin_full_access`, auto-granted only to the first registered **human**. Either sign up first or check `sys_user_permission_set` for your user's `admin_full_access` link owned by the Default Organization (slug `default`, else the only one). An error log `platform-admin promotion WITHHELD` means none was named and nothing was granted. Don't edit nav code first. |
| Boot exits: `Public origin: '…' registers …, but '…' already registered` (`PublicOriginRegistrationError`) | plugin-auth's `baseUrl` (filled by `os serve` from `OS_BASE_URL` or the older `OS_AUTH_URL`; a loopback one registers nothing) and plugin-approvals' `publicBaseUrl` name two public origins. Set `OS_BASE_URL` and drop `publicBaseUrl` (deprecated). |
| The official image exits at start naming `OS_DATABASE_URL` / `OS_AUTH_SECRET` / `OS_SECRET_KEY` | The image presets `OS_DEPLOYMENT_DURABILITY_CHECK_ENABLED=true`: with any of the three unset, `os start` exits 1 before it writes a database file or a secret. Set the named ones on the run command. Upgrading a container that ran on the image's defaults? **Keep its generated values**, read from the old container's `/home/node/.objectstack` (`docker exec <container> cat <file>`, or its volume): `OS_AUTH_SECRET` is the contents of `auth-secret`, `OS_SECRET_KEY` the contents of `dev-crypto-key`, and the data is `data/objectstack.db` (`OS_DATABASE_URL=file:…` on the kept volume, or migrate it). Fresh values leave every saved credential unreadable and sign everyone out. |
