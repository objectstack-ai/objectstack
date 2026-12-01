---
name: objectstack-project
description: >
  Run an ObjectStack metadata-app project: decide whether a change belongs in
  the app or the platform, what to write before building, what the app tests
  and what the platform already checks, how a change is described for
  customers, released and upgraded. Use when deciding where a change belongs
  or what to write before building, filing an issue, writing a test, opening a
  PR, releasing, or bumping
  `@objectstack/*`. Not for writing metadata (the domain skills) or crossing a
  protocol major (objectstack-upgrade).
license: Apache-2.0
compatibility: Requires @objectstack/cli 19.x and @objectstack/verify 19.x; the check lists below are that version's.
metadata:
  author: objectstack-ai
  version: "19.0.0-next.3"
  domain: process
  tags: project, process, testing, verify, release, changeset, upgrade, backfill, platform-gap
---

# Running an ObjectStack metadata-app project

Where the installed `@objectstack/cli` differs from the `compatibility` line,
the installed command is right (`npx os <command> --help`).

## 0 · Three questions before any work

**1. App or platform?** Could someone who has only the metadata, and knows
nothing of this business, have written the change?

- No, it encodes this business's judgement (a discount ceiling, who approves
  what): the app.
- Yes, it only asks whether the metadata is consistent (references resolve, a
  write round-trips): the platform; read §2 first.
- Platform behaviour is missing or wrong: a platform **gap** until it ships
  (§3).

**2. Own use or product?** Ask the owner once whether the app is used by its
own team or installed and upgraded by customers, and record it as one line in
the project's `AGENTS.md`: `Project kind: own use` or `Project kind: product`.
Steps marked ★ apply only to a product.

Default to own use, and keep it light: a one-person app changing a label needs
the edit, the four checks (§2) and a commit. ⛔ Do not ask it for a requirement
record, a design note or a changeset.

**3. Does the platform ship it?** Before adding an object, a field or a flow,
read [the platform catalog](./references/platform-catalog.md); use what it
lists. Absent, and a second app would copy it: file a platform card at
`objectstack-ai/objectstack`, and build the app's own meanwhile, marked
`// PLATFORM-CANDIDATE: <link>`. A defect is different: never worked around (§3).

Building through MCP with no repository: only §0 and §3 apply.

## 1 · What to write at each stage

- **Requirement**, on the issue. Feature: who asked, their words, one
  acceptance sentence ("A user can …"). Bug: steps, expected, actual. ★ A
  feature customers will see also gets a file in `docs/requirements/`.
- **Design**, on the issue; a short note only when the change spans two
  packages or adds an object: objects and fields, access, automation,
  screens, translations, ★ data already installed, ★ the customer's upgrade
  steps.
- **Build**: one issue, one PR. Change `src/` only: a Studio change stays in
  that environment's database and never ships.
- **Acceptance**: the PR says which path was walked and as which user, and
  updates the docs a user reads.

## 2 · Testing: what the app pins, what the platform checks

Run all four before calling a change done, and in CI:

```bash
pnpm validate && pnpm lint && pnpm typecheck && pnpm test
```

Only errors fail `validate` and `lint`: a warning passes. `--strict` on either
fails warnings too; use it instead of re-checking them in a test.

What the platform checks (in full: https://objectstack.ai/docs/deployment/cli):

- `os validate`, the rules `os build` runs: the protocol schema, CEL
  expressions and their `record.<field>` paths, references between metadata,
  widget bindings, view, form and page shape, and flows, sharing rules and
  seed rows that cannot work as declared.
- `os lint`: the shared rules again, plus naming, label and
  translation-coverage style.
- `os verify` boots the app and writes over REST: every field type
  round-trips, and with `--rls` a user who cannot read a record cannot write
  it. ⛔ It is not one of the four, nor in the scaffold's CI: run
  `npx os verify --rls` before a release.

⛔ Do not hand-write one of those checks ("every view names real fields").
Asked to write one, run the command that already checks it and show its output
instead. A consistency check the platform does **not** make is a gap (§3):
until the rule ships, the app may carry the test, marked
`// PLATFORM-GAP: <link>`. When it lands, inject the same defect, confirm the
platform command fails on it, then replace the test with
`// RETIRED: <rule id>, checked by os <command>`.

The app tests its own business facts, with `bootStack` from
`@objectstack/verify` on the real engine: the numbers in its rules, who
approves what, what a flow or an action does, and who sees which records
**as this business intends** (`--rls` proves consistency, not intent).

```ts
const stack = await bootStack(config); // objectstack.config.ts's default export
const admin = await stack.signIn();    // the seeded admin; signUp(email): a plain member
await expect(
  stack.hooks.run('crm_quote', 'insert', { name: 'Q-1', discount: 0.35 }, { as: admin }),
).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
await stack.stop();
```

`stack.hooks.run` is one real write as that user, `stack.flows.run` one flow
run; `stack.actions.run`, `stack.seed` and `stack.rows` are in the package's
README.

## 3 · Platform gaps

- ⛔ Never work around a platform defect in the app: no duplicate route, no hook
  that patches the engine's answer, no hand-rolled permission check, no
  metadata reshaped to dodge a bug.
- File it at `objectstack-ai/objectstack`: the platform version, the smallest
  metadata that shows it, expected and actual.
- Mark the app's issue blocked (a `blocked` label and a `Blocked by: <link>`
  line) and keep its priority.
- It unblocks when the fix is in a version the app can install, not when the
  upstream PR merges: `npm view @objectstack/<package> version`, then its `CHANGELOG.md`.
- Relief for customers before the fix ships: the owner decides, on the issue.

## 4 · ★ Describing a change for customers

- Every PR that changes what ships adds a changeset (`pnpm changeset`), written
  for the customer's administrator: what they can do now, in their words. No
  issue numbers, no internal names.
- A breaking change (anything removed, renamed or changed in meaning) is
  `major` and states: FROM → TO, the minimum `@objectstack/*` version, and the
  administrator's steps in order, a backfill (§5) first.
- To release: `pnpm changeset version` writes `CHANGELOG.md` and bumps
  `package.json`. Set `manifest.version` in `objectstack.config.ts` to match
  by hand: `os package publish` ships that one. Then `os build` and
  `os package publish` (objectstack-platform).

## 5 · Bumping the platform, and customer data on upgrade

Bump:
1. Move every `@objectstack/*` package to one version, `@objectstack/skills`
   included, then re-sync the skills and commit them:
   `npx skills@1.7.2 experimental_sync --agent claude-code --copy -y`
   (`--agent`: your runtime).
2. Read each package's `CHANGELOG.md` between the versions for breaking
   entries. Crossing a protocol major: objectstack-upgrade.
3. Run the four checks. A new rule that reports existing metadata is fixed in
   the metadata, ⛔ never silenced.
4. Sweep what the bump may have settled: the blocked issues (§3), the
   `PLATFORM-GAP` tests (§2) and the `PLATFORM-CANDIDATE` markers (replace
   each the catalog now lists).

Data already installed:
- Schema changes (`renamedFrom`; `os migrate plan` then `os migrate apply`,
  `--allow-destructive` for a drop): objectstack-data `rules/field-types.md`
  § Changing a field that has data.
- Removing a field or object, or changing what its value means, puts the old
  values out of reach once the new metadata is installed. Copy them first with
  a backfill script in `scripts/`:
  - run it on each deployment while still on the old release;
  - REST API only, no import from `src/`;
  - report by default, write only with `--apply`; touch only rows that need
    it, so a second run reports zero;
  - sign in as an administrator named on the command line; the password or
    token comes from the environment or a prompt, never an argument.

## 6 · Where each kind of change is taught

- objectstack-data: objects, fields, validations, hooks, permissions, seed data
- objectstack-query: queries, filters, aggregation
- objectstack-ui: views, apps, dashboards, reports, actions, pages, package docs
- objectstack-automation: flows, triggers, approvals, jobs, webhooks
- objectstack-ai: agents, tools, knowledge, the MCP server
- objectstack-formula: CEL formulas and predicates
- objectstack-i18n: translations
- objectstack-api: REST endpoints, auth, realtime
- objectstack-platform: project setup, plugins and their tests, the CLI, deployment
