# Upgrade-source gate (v18 → v19)

The source-upgrade path a real 18.x user takes, walked end to end against this
checkout by `.github/workflows/upgrade-source-gate.yml`. No model key is used
anywhere.

| Path | What it is |
|---|---|
| `.fixture-18.6.0/` | An 18.6.0 project shaped like a user's (see below). Never edited to suit 19: it is the "before". |
| `fixture-db-18.6.0/` | The SQLite database the **published** 18.6.0 CLI wrote for that project, as SQL text, with `manifest.json` (what was put in it, and what 18.6.0 served) and `provenance.json` (the command, the versions, the hashes). |
| `generate-fixture-db.mjs` | The generator behind `fixture-db-18.6.0/`. Run it again rather than editing its output. |
| `.helper-wiring/` | The second wiring: the same sources behind `composeStacks(createCrmStack(…))`, the shape a larger app (HotCRM) takes. It is an overlay laid over a copy of the fixture. |
| `run.mjs` | The walk and its assertions (`--self-test` covers its pure judgements). The header lists every step. |

## Why here, and why the two source trees are dot-directories

The fixture's `.ts` files are 18.6.0 sources, and this checkout's 19 spec
refuses them (`view.list.bulkActions`), which is the point. So nothing in this
repository may type-check or import them:

- `packages/` is outside the root type-check program (`tsconfig.json` excludes
  it), and this directory has no `package.json`, so it is not a workspace member.
- Tests and gates that walk the tree for source files (a sweep that imports every
  `*.object.ts` under `packages/`, the type-check coverage walk) skip
  dot-directories, as they skip `node_modules` and `dist`. So the two source
  trees are `.fixture-18.6.0/` and `.helper-wiring/`. A name without the dot is
  imported by those sweeps as if it were code this repository ships, and fails
  there.

`.fixture-18.6.0/package.json` pins `18.6.0`, and the runner moves those pins to
the checkout's version, as a user's upgrade does.

## The fixture

It was scaffolded with `npx create-objectstack@18.6.0 crm18 --skip-skills`, and
its metadata was written with that install's own `os generate` and then edited
by hand. `os validate` and `os build` pass on 18.6.0. It holds:

- the blank template's `objectstack.config.ts`, with its `exportsOf(…)` wiring unchanged;
- `crm18_account`, and `crm18_contact` with a master-detail and a lookup to it;
- list views carrying `list.bulkActions`, and three actions;
- `crm18_auditor`: View All and Modify All on contacts, plus its own row hiding `crm18_contact.salary`;
- `crm18_member`, with a field row hiding the account notes;
- a validation rule, a record-triggered flow, a dataset and a dashboard;
- a committed `access-matrix.json` (written by 18.6.0's `os build --update-access-matrix`).

The sample `note` object from the template stays, because a user's project
usually still has it. The template's Dockerfile, docs and starter test are left
out: the gate does not use them.

## The database

`node packages/qa/upgrade-source/generate-fixture-db.mjs` (needs the npm
registry, pnpm and Node 22.13 or later) does the following:

1. Installs the fixture from the registry at its 18.6.0 pins.
2. Builds it and boots it with that install's own `os start` on a new SQLite file.
3. Signs up the owner. On 18.6.0 self-registration then closes, so the owner
   creates the member and the auditor, and each sets their own password.
4. Assigns the two permission sets and creates three accounts and four contacts.
5. Saves the contact list view the way Studio does: GET, drop a column, PUT. The
   save is stored as an overlay row that still carries `bulkActions`.
6. Records what 18.6.0 served for the reads the gate asserts on 19, then stops
   the server and dumps the database.

`OS_AUTH_SECRET` and `OS_SECRET_KEY` are fixed, published values (see
`FIXTURE_ENV`). They protect nothing; they let any runner open what 18.6.0
sealed.
