# Blank

An empty ObjectStack project: no app and no objects, ready for your own.

## Getting started

```bash
pnpm install
pnpm dev
```

After editing any metadata (an object, view, flow, …), run `pnpm validate` —
see [Verify your changes](#verify-your-changes) below. It is the one command
this project's `AGENTS.md` calls unskippable: it catches mistakes that
otherwise fail silently at runtime.

The REST API is served at `http://localhost:3000/api/v1`. Data endpoints
require a session — the dev server seeds a login-ready admin
(`admin@objectos.ai` / `admin123`) on an empty database:

```bash
curl -c cookies.txt -X POST http://localhost:3000/api/v1/auth/sign-in/email \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@objectos.ai","password":"admin123"}'

curl -b cookies.txt "http://localhost:3000/api/v1/data/<your_object>"
```

## What this project starts with

Nothing of its own: this project ships no app and no objects. It holds the
settings, one empty directory for each kind of thing you can add, the
languages you chose, and `app.test.ts`, a test that boots the project (see
[Verify your changes](#verify-your-changes)).

Tasks, notes and approvals are there without it: they are in the **Workbench**,
the platform's own app, which every environment has.

Add your first object, an app that lists it, then its list view:

```bash
npx objectstack generate object invoice
npx objectstack generate app billing --object invoice
npx objectstack generate view invoice
```

Keep that order: the app's menu opens the object, so the object has to exist
first. The view is the list people see, with the columns and sorting you choose.
Each command writes a file and its export line in the directory's `index.ts`,
so all three are part of the project with no other edit. The names carry this
project's namespace: `<namespace>_invoice` and `<namespace>_billing_app`. The
`objectstack-data` skill covers objects and fields; describing the app you want
to your coding agent is the intended path.

## The Console

`pnpm dev` also serves the admin Console at `http://localhost:3000/_console/`,
and prints the link on boot. Open it and you will see the platform's own apps
(Workbench, Setup, Account) and none of this project's, because it has none
yet.

**An object appears in Console navigation only when an app lists it.** An
object you add is served over the REST API and MCP right away, but the Console
has no menu entry for it until an app has one. The two commands are:

1. `objectstack generate object NAME` writes the object.
2. `objectstack generate app NAME --object OBJECT` writes the app, in
   `src/apps/`, with that object in its menu.

A package whose manifest type is `app` holds at most one app. So for the next
object, add an entry to that app's `navigation` (a `group` entry with children
nests them) rather than a second app. `objectstack generate view OBJECT` adds
a list view, where you choose the columns. The Console shows each change after
the next `pnpm dev` rebuild. The `objectstack-ui` skill covers the shape.

## Your app is an MCP server

Every ObjectStack app is itself a
[Model Context Protocol](https://modelcontextprotocol.io) server — **on by
default**, no plugin to install. `pnpm dev` prints the endpoint and a
ready-to-paste connect command on boot; point a coding agent (Claude Code,
Cursor, any MCP client) at it and it can read your schema, query data, and run
your exposed actions — all under the caller's own permissions and RLS:

```bash
claude mcp add --transport http my-app http://localhost:3000/api/v1/mcp
```

Set `OS_MCP_SERVER_ENABLED=false` to turn it off. This is the *serve* side — the
reverse of the `mcp` connector below (which lets your app *call* other MCP
servers). See [Connect an MCP Client](https://objectstack.ai/docs/ai/connect-mcp)
for OAuth, API keys, and which objects/actions become tools.

## The project's name

The scaffolder made this project's name from its folder, and wrote it the same
in every language. Setup's Installed Apps and Studio's package list show it.

- To change it, edit `name` under `manifest` in `objectstack.config.ts`, and
  `name` under `packages` in each file in `src/translations/`.
- To translate it, edit `name` under `packages` in that language's file only.

## Languages

The app ships in every language the platform does — English, Simplified and
Traditional Chinese, Spanish, Arabic, French, Brazilian Portuguese, Russian,
German, Japanese and Korean — and the Console's language menu offers each one.
`src/translations/` holds one file per language (`zh-Hans.translation.ts`, …),
and `objectstack.config.ts` lists the same languages in `i18n.supportedLocales`.
English is the source language: your objects' own labels are written in it,
and `en.translation.ts` restates them.

`objectstack generate` writes labels in English only, so a field or object you
add is untranslated in the other languages until you add it to their files:

```bash
pnpm i18n:check   # every label each language still lacks; fails while any is missing
```

Run it before a release, not on every change: neither `pnpm validate` nor CI
checks that every label is translated, and an untranslated label shows its
English text.

To ship fewer languages, for each one you drop:

1. Delete its file in `src/translations/` (`ja.translation.ts`), and its
   import and its entry in `src/translations/index.ts`.
2. Delete its tag (`'ja'`) from `supportedLocales` in `objectstack.config.ts`.
3. Run `pnpm i18n:check` and `pnpm validate`.

Keep `en`: it is the source language, the one the others fall back to.

## Layout

- `objectstack.config.ts` — project manifest (objects, API, plugins), and
  the wiring for every directory below
- `src/translations/` — one file per language, described in
  [Languages](#languages)
- `src/objects/`, `src/apps/`, `src/views/`, `src/actions/`, `src/flows/`,
  `src/dashboards/`, `src/datasets/` (analytics datasets), `src/skills/`,
  `src/picklists/`, `src/security/` (permission sets), `src/data/` (sample
  rows, seeded on each boot) and `src/knowledge/` (knowledge sources) — empty
  to start. Each directory's `index.ts` exports what it holds and
  `objectstack.config.ts` hands those exports to the stack, so `objectstack
  generate object NAME` (or `view`, `flow`, …) adds a file and one export line,
  and the item is loaded, and counted by `pnpm validate`, with no edit to the
  config
- `app.test.ts` — the test `pnpm test` runs, configured by `vitest.config.ts`

## Connectors (add a provider when you need one)

A **generic connector executor** lets you call an external system from a flow
as pure metadata — no host code:

| Provider | Package | Use for |
|:---|:---|:---|
| `rest` | `@objectstack/connector-rest` | Any JSON/HTTP REST API |
| `openapi` | `@objectstack/connector-openapi` | An API described by an OpenAPI document |
| `mcp` | `@objectstack/connector-mcp` | A Model Context Protocol server |

This project lists none of them in `plugins:`. A plugin is code, and an app
with code in `plugins:` installs only as a managed package — never as an
editable copy (`manifest.installModes: ['unmanaged']`, how a marketplace trial
template is installed), because a copy is made of metadata alone. So add a
provider when the app first needs one: install its package
(`pnpm add @objectstack/connector-rest`), list its executor in `plugins:`
(`new ConnectorRestPlugin()`), and add a `connectors:` entry that names its
`provider`. The `automation` capability materializes that entry into a live,
dispatchable connector at boot — see
[Automation → Connectors](https://objectstack.ai/docs/automation/connectors)
for how that materialization works; a flow's `connector_action` node then
calls it. A brand connector (e.g. Slack) is added the same way, with its own
package and `new ConnectorSlackPlugin()`.

> **Security — declarative MCP over stdio.** An `mcp` connector whose transport
> spawns a local process (`stdio`) is denied by default, because the command
> comes from metadata. Opt in per host with
> `new ConnectorMcpPlugin({ declarativeStdio: ['node'] })`; `http` transports
> need no opt-in.

See [Automation → Flows](https://objectstack.ai/docs/automation/flows) for
the full connector and `connector_action` guide.

## Route form submissions to an owner

A public form (a website's "Contact us", listed in Setup › Public forms) is
filled in by a visitor who is not signed in, so each submission arrives as a
record with **no owner, and nobody is told**. Two pieces of automation route
it, and both are yours to choose:

1. **An assignment rule picks the owner.** Add one in Setup › Assignment Rules,
   or declare it in the stack: a named person, round robin across a team, or a
   queue the team claims from.
2. **A flow on the record's creation tells them.** A `record-after-create` flow
   with a `notify` step, started on the form's object. Write one with
   `objectstack generate flow NAME`; this project's `requires` already lists
   `automation` and `triggers`, which it needs.

Setup › Public forms says, on each form's row, which rule and which flow its
submissions go through, or that there are none yet. The recipe, with a flow you
can copy:
[Queues and assignment rules → Tell the person who received it](https://objectstack.ai/docs/automation/queues-and-assignment-rules#tell-the-person-who-received-it).

## Verify your changes

After editing any metadata, run:

```bash
pnpm validate     # schema + CEL predicates + widget bindings (no artifact)
pnpm lint         # authoring rules validate does not run — e.g. a handler that
                  # stopped lowering to a metadata-only body
pnpm typecheck    # TypeScript types against @objectstack/spec
pnpm test         # your app's own tests, against the real engine
```

`pnpm validate` runs the same gates as `pnpm build` and catches mistakes that
otherwise fail *silently at runtime* — e.g. a bare `done` (instead of
`record.done`) in an action predicate that would hide the action on every
record. See `AGENTS.md` for the full convention.

`pnpm test` checks what the app *does*. `app.test.ts` boots this project's
stack in-process with `bootStack` from `@objectstack/verify` (in-memory
database, no server) and reads it through the routes the Console uses: it
serves the objects and the app `src/` holds, and the project's name in each of
its languages. Write your own the same way, as you add objects: `stack.hooks.run` makes a real write through
validation, permissions and hooks, and the same handle runs flows and actions,
seeds fixtures and reads rows as a given user.

## Deploy

The project ships container-ready — the `Dockerfile` builds your metadata into
an artifact and runs it on the official ObjectStack runtime image
(`ghcr.io/objectstack-ai/objectstack`):

```bash
# Image only
docker build -t my-app .

# Or the full app + Postgres stack
cat > .env <<EOF
OS_BASE_URL=http://localhost:8080
POSTGRES_PASSWORD=$(openssl rand -hex 16)
OS_AUTH_SECRET=$(openssl rand -hex 32)
OS_SECRET_KEY=$(openssl rand -hex 32)
EOF
docker compose up -d
curl -fsS http://localhost:8080/api/v1/health
```

On a server, set `OS_BASE_URL` to the address people open, such as
`http://192.168.1.20:8080` or `https://crm.example.com`: signing in at any other
address is refused. Uploaded files are kept in the `appdata` volume and the
database in `pgdata`, so both outlive the containers. Back up both.

Bare Node, Kubernetes, reverse-proxy wiring, and the required secrets are
covered in [Self-Hosted Deployment](https://objectstack.ai/docs/deployment/self-hosting).

The audit log, the activity feed and notifications live in the project
database, under `pnpm dev` and under `pnpm start` alike, so a database you move
from one to the other keeps its history. To keep them in a separate SQLite file
instead, set `OS_TELEMETRY_DB=<path>`.

### A Studio change is not in the image

The image carries what `src/` builds into, and nothing else. A change you save
in Studio, in the Console `pnpm dev` serves, is stored in that environment's
database (locally, `.objectstack/data/`) as an item of the package
`<this app's package id>.custom`. It is never written to `src/`, so
`pnpm build`, the `Dockerfile` and `docker compose` leave it behind.

- To make it part of the app, make the same change in `src/`: that is what is
  validated, reviewed and deployed. Ask your coding agent to do it in code, not
  in Studio.
- To keep it as a customization, take it out as a package while `pnpm dev`
  runs: `npx os login --url http://localhost:3000` once, then
  `npx os package export --url http://localhost:3000`, writes every package the database holds that
  `src/` does not register, the `.custom` package among them, to
  `objectstack-export/NN-ID/objectstack.json`. Commit that directory, and once
  the deployment is up install each file into it in the numbered order with
  `npx os package install objectstack-export/NN-ID/objectstack.json --url URL`.

`pnpm build` prints a notice when your local dev database holds such a change.

## Next steps

- Add an object, then an app that lists it:
  [What this project starts with](#what-this-project-starts-with) has the two
  commands. See the `objectstack-data` skill for the object.
- Open the Console (`pnpm dev`, then `http://localhost:3000/_console/`) and
  add a record.
- Add a view or a menu entry: see `objectstack-ui`.
- Add a flow or automation: see `objectstack-automation`.
- Add an AI agent: see `objectstack-ai`.

## AI skills

Skills live in `.claude/skills/` and are committed with this project, once.
They come from the `@objectstack/skills` dev dependency, at the version of
`@objectstack/spec`, are installed one agent runtime at a time (see
`AGENTS.md`), and also show up in the in-IDE assistant catalog. Re-install them
from `node_modules` after upgrading the `@objectstack/*` packages:

```bash
npx skills@1.7.2 experimental_sync --agent claude-code --copy -y
```
