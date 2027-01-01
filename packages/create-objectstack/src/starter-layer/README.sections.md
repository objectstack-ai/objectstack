<!--
  The Starter's README sections. create-objectstack builds a Starter project's
  README.md from the Blank template's: the text above the first `##` heading
  below replaces the Blank's preamble, a section whose heading the Blank's
  README has replaces that section, and any other is inserted after the
  section placed before it here. This comment is not copied.
-->

An ObjectStack environment that starts with companies, the people at them
and help articles — the platform's Starter app, a sample as source you own.

## What this project starts with

The same companies, contacts and help articles as the platform's Starter app,
as source you own:

- `src/objects/company.object.ts` — **Company**: a company the organization
  works with (a customer, a prospect, a partner, a supplier), with its type,
  industry, phone, website and address. Its record page lists its contacts.
- `src/objects/contact.object.ts` — **Contact**: a person at one of those
  companies, with a job title, an influence, an email and a phone. A contact
  is not a user and never signs in.
- `src/objects/article.object.ts` — **Article**: a help article (a how-to, a
  common question or a reference page) with a Markdown body, a category and a
  status.
- `src/views/` — a grid of every company, contact and article, and a board
  for companies (by type) and contacts (by influence).
- `src/data/index.ts` — sample companies and contacts, and
  `src/data/articles.ts` four sample help articles, one a draft, seeded on
  each boot.
- `src/datasets/` and `src/dashboards/overview.dashboard.ts` — company and
  contact counts, and the Overview dashboard that charts them.
- `src/apps/starter.app.ts` — the menu: Companies, Contacts, Articles and the
  Overview. Its label, **Sample: Companies & Knowledge**, is yours to change,
  there and under `apps` in each file of `src/translations/`.
- `src/knowledge/articles.knowledge-source.ts` — a knowledge source over the
  published help articles, each `##` section one passage: see
  [Search the help articles](#search-the-help-articles).
- `src/security/member.permission.ts` and `src/security/permission-sets.ts` —
  who may do what with them. The member set (`isDefault: true`) lets every
  signed-in member read, add and edit companies, contacts and articles, so a
  colleague you invite opens them with no grant of their own. The staff set
  reads and **exports** them: nobody holds it until an administrator grants it
  in Setup, under the user's permission sets, so grant it to yourself to see
  Export on a list. An object you add is in neither set until you add it
  there; `objectstack generate object` prints the entry.

**Tasks and Notes are the platform's own objects** (`sys_task`, `sys_note`),
which every environment carries and the workbench lists. This project declares
no copy of them and does not repeat them in its menu, so they stay when your
app changes or goes, and a task or a note never changes who may see the record
it is about.

Change any of it freely: rename a field, add one, or replace the objects with
your own. To remove companies and contacts entirely (help articles go the same
way: their object, view, menu entry, seed and knowledge source):

1. Delete `src/objects/company.object.ts` and `src/objects/contact.object.ts`
   and their export lines in `src/objects/index.ts`.
2. Delete `src/views/company.view.ts` and `src/views/contact.view.ts` and
   their export lines in `src/views/index.ts`, and the Companies and Contacts
   entries in `src/apps/starter.app.ts` (put your own objects there instead —
   see [The Console](#the-console) below).
3. Delete the dashboard and the two datasets (`src/dashboards/`,
   `src/datasets/`) and their export lines, and the Overview entry in the
   menu, and the company and contact seeds in `src/data/index.ts`.
4. Delete the `<namespace>_company` and `<namespace>_contact` entries, and
   those of the dashboard and datasets, in each file of `src/translations/`:
   `pnpm validate` refuses a translation of an object, or a view, the app no
   longer has. Delete their entries in both sets,
   `src/security/member.permission.ts` and `src/security/permission-sets.ts`,
   too, and grant your own objects there instead.
5. Point `app.test.ts` at your own objects. It imports `Company`, `Contact`
   and `Article`, so it stops compiling until you do.
6. Run `pnpm validate` and `pnpm test`.

## Search the help articles

`src/knowledge/articles.knowledge-source.ts` makes the published articles
searchable by meaning, through the `search_knowledge` tool AI clients see on
your app's MCP server. It is served only where knowledge retrieval is enabled:
with no embedder configured (as after scaffolding, in `pnpm dev` and in
`pnpm test`) the source is held. Nothing is indexed or sent anywhere, no
`search_knowledge` tool is listed, and the boot says so in one `info` line.

To enable it on a self-hosted deployment:

1. In the Console, open Settings, then **AI → Embedder**, and save a provider
   and its API key.
2. Restart the server. The embedder is read when the server starts, so a saved
   change takes effect only after a restart.

At that start the published articles are indexed, and each time one changes
afterwards. **The body of every published article is sent to the embedding
provider you saved**, and only the body (which opens with the title): drafts
and the other fields are not. To send another field, list it in the source's
`content`.

## The Console

`pnpm dev` also serves the admin Console at `http://localhost:3000/_console/`,
and prints the link on boot. Open it and you will see this project's app,
**Starter**, beside the platform's own apps (Setup, Account), with Companies,
Contacts, Articles, Tasks, Notes and the Overview in its menu.

**An object appears in Console navigation only when an app lists it.**
`src/apps/starter.app.ts` lists companies, contacts and articles, and the
files in `src/views/` draw their lists. A package whose manifest type is `app`
holds at most one app, so `starter.app.ts` is the one: to show another object,
add a navigation entry for it to that app's `navigation` (a `group` entry with
children nests them) rather than a second app, and give it a list view.
`objectstack generate view OBJECT` writes the view and its export line
together; the Console renders both after the next `pnpm dev` rebuild. The
`objectstack-ui` skill covers the shape; describing the app you want to your
coding agent is the intended path.

## Layout

- `objectstack.config.ts` — environment manifest (objects, API, plugins), and
  the wiring for every directory below
- `src/objects/` — object definitions (one file per object): companies,
  contacts and articles, described [above](#what-this-project-starts-with)
- `src/apps/` — the app, `starter.app.ts`, described in
  [The Console](#the-console); `src/views/` — the companies', contacts' and
  articles' list views
- `src/datasets/` (analytics datasets) and `src/dashboards/` — the company
  and contact counts and the Overview dashboard
- `src/data/` — sample rows, seeded on each boot
- `src/knowledge/` — the knowledge source over the help articles, described in
  [Search the help articles](#search-the-help-articles)
- `src/security/` — the member and staff permission sets
- `src/translations/` — one file per language, described in
  [Languages](#languages)
- `src/actions/`, `src/flows/`, `src/skills/`, `src/picklists/` — empty to
  start. Each directory's `index.ts` exports what it holds and
  `objectstack.config.ts` hands those exports to the stack, so `objectstack
  generate flow NAME` (or `view`, `action`, …) adds a file and one export
  line, and the item is loaded, and counted by `pnpm validate`, with no edit
  to the config
- `app.test.ts` — the test `pnpm test` runs, configured by `vitest.config.ts`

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

`pnpm test` checks what the app *does*. `app.test.ts` boots this app's stack
in-process with `bootStack` from `@objectstack/verify` (in-memory database, no
server) and asserts business facts through its handle: a company without a
name is refused, a contact belongs to a company, the sample articles are
loaded, and the menu lists Companies, Contacts, Articles, Tasks, Notes and the
Overview. Write your own the same way: `stack.hooks.run` makes a real write
through validation, permissions and hooks, and the same handle runs flows and
actions, seeds fixtures and reads rows as a given user.

## Next steps

- Open the Console (`pnpm dev`, then `http://localhost:3000/_console/`) and
  add a company and a contact; reshape them in `src/objects/` to fit your
  business — see [What this project starts with](#what-this-project-starts-with).
- Add an object: see the `objectstack-data` skill.
- Add a view or app: see `objectstack-ui`.
- Add a flow or automation: see `objectstack-automation`.
- Add an AI agent: see `objectstack-ai`.

