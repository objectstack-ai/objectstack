# ADR-0171: A package folder of the project is the record: under `os dev`, a Studio publish writes its files, and the database holds drafts only

**Status**: Proposed (2026-12-25) — draft. The maintainer's merge adopts this record (`docs/adr/**` is Tier H, Prime Directive #14); until then every decision below is a proposal. **This record declares; it implements nothing.** [Whose words](#whose-words) separates huangyiirene's words from the proposals.

- **Date**: 2026-12-25
- **Card**: [#45442](https://github.com/objectstack-ai/objectstack/issues/45442), a child of topic [#45433](https://github.com/objectstack-ai/objectstack/issues/45433), milestone M1.
- **Read against**: PR [#45549](https://github.com/objectstack-ai/objectstack/pull/45549) (draft, head `2663a35b`, then commit `9334ee8e`) for card [#45441](https://github.com/objectstack-ai/objectstack/issues/45441), its contract review records [`8066301552`](https://github.com/objectstack-ai/objectstack/pull/45549#issuecomment-8066301552) and [`8067512636`](https://github.com/objectstack-ai/objectstack/pull/45549#issuecomment-8067512636), and `main` at `648fedfb`. Code was read, not run.
- **Amends**: an unnamed maintainer's ruling recorded on [#41119](https://github.com/objectstack-ai/objectstack/issues/41119) (2026-12-13, 「按收窄版 (b)」), [ADR-0070](./0070-package-first-authoring.md) D2 and [ADR-0008](./0008-metadata-repository-and-change-log.md) §2.7 ([What this record amends](#what-this-record-amends)).
- **Leaves unchanged**: [ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md) D2, [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D6, [ADR-0130](./0130-release-artifact-as-co-ownership-boundary.md), [ADR-0003](./0003-package-as-first-class-citizen.md), [ADR-0067](./0067-commit-history-and-rollback-for-ai-authoring.md) and [ADR-0066](./0066-unified-authorization-model.md) D1.

## TL;DR

1. **The files are the record.** A package folder's published definitions are stored nowhere else. The database holds drafts.
2. **Writable in one place**: under `os dev` with the switch on. Everywhere else the folder is read-only code.
3. **The build judges first.** A refused publish changes no file.
4. **Hand-written code is never overwritten. A file changed under an open draft stops the publish, with one known gap** ([D6](#d6--a-file-changed-under-an-open-draft)).
5. **Main question.** A folder that declares its own package joins the project for every command, switch or no switch, a plain-object config excepted ([D9](#d9--a-package-folder-is-part-of-the-project)). Recommended, with one addition (built at `9334ee8e`, awaiting review).

## Context

**Words.** A **project** is a folder that holds `objectstack.config.ts`. A **package folder** is `packages/ID/` beside that config, whose `index.ts` declares the package `ID` ([D9](#d9--a-package-folder-is-part-of-the-project) has the exact rule). A **definition file** is a file of a package folder that holds one item. **The switch** is `os dev --studio-files`, off by default. The **file host** is the part of the `os dev` server that reads and writes package folders; it exists in PR #45549 only. A **stored package** keeps its published definitions as rows in `sys_metadata`.

Today a package created in Studio is a stored package of one database. It cannot be reviewed, committed or built with the project, and #41119 made Studio say so.

## Whose words

Sentences the body of #45433 records as huangyiirene's, verbatim (2026-12-25):

| Said | The topic reads it as |
|---|---|
| 「实际需求是我用 pnpm dev 启动一个开发项目，创建了软件包后，本地的文件可以自动更新？」 | the need |
| 「按清单立专题」 (05:38:39Z) | the topic is filed as listed |
| 「第一阶段先做一个最小化的例子？」 (05:38:51Z) | M1 is a minimal example |
| 「代码中定义的元数据，按设计应该不进数据库的，所以你现在是改设计了吗」 (05:42:43Z) | code-defined metadata is not stored, and the design keeps that rule |

Only the second is a statement; the others are questions, as asked. The right column is the topic's reading, not a ruling record. D1 rests on the last sentence. D1 to D8 follow card #45442's eight points: card text, not huangyiirene's words. "The maintainer" is only whoever approves and merges this record, not known to be huangyiirene. **Proposed here and not ruled**: the folder as the criterion (D2), the reading of "never overwritten" and the shape of an object's file (D3), the permission and the absence of a new gate (D7), loading by default (D9) and history (D10).

## Decision

### D1 — The record is the files

- For a package folder, the files are the only copy of what is published. It has no published row in `sys_metadata` and no stored package row.
- The database holds its drafts and audit rows. Whether the package is disabled here stays in the server's state file (`packages/runtime/src/package-state-store.ts#setPackageDisabled`).
- A clone of the files on an empty database serves the same app and can be published to.

**Weighed and not taken: a copy in the development database, synced both ways.** #45433, on `main` at `6fae3beb`, puts it at about 2 s to the screen, against 3.4 to 4.2 s for files ([Readings](#readings)). But it stores code-defined metadata, and its two copies can disagree: #45433 measured an artifact that refuses to boot over a database that still stores the package's positions or permission sets, and 18 other types that serve the stored row instead of the code.

### D2 — Which packages take part: the folder is the criterion

Card #45442 says "Only a package created in Studio". **This record proposes something wider.** Nothing in the files marks a package as made in Studio, and card #45441's acceptance wants a clone to be publishable. So the criterion must travel with the files: with the switch on, every package folder is writable, a hand-written one included.

These do not take part:

- the `src/` app and any package kept outside `packages/`: read-only code. `examples/app-multi-package` keeps its packages in `src/packages/` and imports them;
- an installed package: sealed (ADR-0131 D6);
- a `.custom` package: stored (ADR-0146 D2);
- a package already stored: moving one into files is M2.

With the switch on, Studio's New Package always creates a folder.

### D3 — What a file holds

- A definition file holds one item as a **plain literal**: objects, arrays, strings, numbers, booleans and `null`. `index.ts` holds the manifest and lists the items by imported name.
- **Code** in a definition is anything else, such as a call, a function, a spread or a computed key.
- **Rewriting.** A publish that would change a definition holding code, or a comment inside it, is refused, naming the file and the line. Otherwise the writer replaces that literal alone: every other statement stays as written. So the card's "never overwritten" holds for the code, not the whole file. The writer writes a key only where the draft differs from what was served. A publish with no change leaves every file byte-identical.
- **Deleting** an item removes its file, comments included. It is refused when the file holds, beside its imports, a second statement or declaration, or when the definition holds code.

**The shape of an object's file is already ruled.** Ruling record [`5644350230`](https://github.com/objectstack-ai/objectstack/issues/17418#issuecomment-5644350230) (2026-09-12, an unnamed maintainer's 「同意」) made `ObjectSchema.create({ … })` "the one authorised shape for a `.object.ts`". At `2663a35b` PR #45549 wrote the annotated literal that ruling retired, and read a definition wrapped in `ObjectSchema.create` as code. Proposed (built at `9334ee8e`, awaiting review): before it merges, an object's file is `ObjectSchema.create( … )` around a plain literal, read and written through that one call. Keeping two shapes is that ruling's rejected option and needs the maintainer's own word. List views and apps stay typed literals.

### D4 — Dev, build, start

| Where | A package folder is |
|---|---|
| `os dev`, switch on | created and published from Studio. A hand edit is served with no restart, and records are kept |
| `os dev`, switch off | read-only code. A hand edit is rebuilt as an edit in `src/` is |
| `os build` | part of the artifact |
| `os start`, `os serve`, a deployed server | read-only code; D7 names the exception |

The switch needs the artifact the project builds (it is refused with `--artifact`).

### D5 — Publish

One order for every door that makes a definition live: a package publish, an item publish, a save made live, a delete.

1. The drafts are judged by the gates a stored publish runs.
2. The project is built as the files would be, by the compile `os build` runs. A refusal carries the build's own message.
3. The files are written and the server reloads. If it does not take them, the files and the artifact are put back.
4. Only then are the drafts removed.

A refusal at any step leaves every file as it was and every draft pending. A change that drops data keeps the existing confirmation: the save answers `409 DESTRUCTIVE_CHANGE` until the person confirms. The types are object, list view and app. Any other type is refused, naming the type and the item, and nothing is stored aside.

### D6 — A file changed under an open draft

- The first save of a draft notes which version of the item's file it was opened over. At publish, a different file stops the publish, naming the file. So does a changed file the server has not taken yet.
- **Nothing is merged.** The platform never combines a hand edit with a draft and never picks a winner. A person chooses one whole version: discard the draft, or put the file back and publish.
- **Known exception.** An edit between the page load and the first save of a draft is not caught. The publish can undo it, and the git diff shows it. Closing it needs every Studio editor to send the version it loaded.

### D7 — Who may publish, and where the switch can be on

**Permission (proposed).** `manage_metadata`, as every package door and `/meta` write door demands today (`packages/runtime/src/domains/packages.ts#requireManageMetadata`, ADR-0066 D1). Whoever may publish already decides what the app does.

**Where.** Only `os dev` sets the switch. It passes it to its server in an internal variable that it clears first, and the server honours it only on a development boot: `--dev` or `NODE_ENV=development` (`packages/core/src/stack-auth.ts#isDevelopmentBoot`). So the card's "never" holds against accident, not the machine's owner: `os start` does not clear that variable, so set by hand with `NODE_ENV=development` it installs the host there, as on `os serve --dev`.

**Exposure.** The development server listens on every network interface (`packages/plugins/plugin-hono-server/src/adapter.ts#tryListen` names no host), and a new development database has a seeded admin with a documented password. So with the switch on, anyone who can reach the port can publish into the developer's source files. What they can write is bounded: plain literals with escaped strings, three types, safe file names, inside `packages/ID/`, built first. New is the reach: the repository, not only a development database.

**Proposed: no new gate now.** ⛔ Two later steps put this question to the maintainer again before they ship: writing any type whose definition carries code that the build or the server runs (hooks, flows, actions, jobs), and turning the switch on by default.

### D8 — What is never written

- **Connection details and secrets**: datasources, external catalogs and a package's `settings`. Creating a package with settings is refused.
- **Records**: a publish writes definitions, never rows.
- **Deployment settings**: no environment value and no `.env` file.
- **The platform's own keys**, those that start with `_`.
- **Anything outside the package folder**, except D6's notes (`.objectstack/studio-files.json`) and the build output (`dist/` by default). The template's `.gitignore` lists both directories.

### D9 — A package folder is part of the project

The recommended answer to [the main question](#the-main-question-does-a-package-folder-load-by-default), as PR #45549 builds it:

```ts
import { defineStack } from '@objectstack/spec';

export default defineStack({ manifest: { id: 'com.acme.leave' } });
```

- `packages/ID/` counts when `ID` matches the package-id grammar, which needs a dot (`packages/spec/src/kernel/address-grammar.ts#MANIFEST_ID_PATTERN`), and its `index.ts` default-exports one `defineStack` call, imported by name from `@objectstack/spec`, whose `manifest.id` is the string literal `ID`. That is read from the text, not by running it.
- Every command that reads the project loads such a folder: `os build`, `os validate`, `os dev`, `os serve`. Each package keeps its id and the artifact keeps the project's (ADR-0130 D4). An error in it fails the command.
- A folder named like a package id that declares another id, or none, is left out with a warning that names the file. None of its code runs, with one corner: an `index.ts` whose text declares `ID` but whose evaluated `manifest.id` differs (a spread after `id`) is evaluated, then left out with that warning. Other folders (`packages/web`) are not looked at. A file the config imports by a relative path is not loaded twice.
- When `objectstack.config.ts` default-exports a plain object instead of what `defineStack` returns, no package folder is loaded, a declaring one included; the command warns and builds the project as before.

### D10 — History (proposed)

- A publish into files writes no commit row and no history row (ADR-0067). An entry would keep a copy of the definition in the database. The files' history is git.
- So Studio has nothing to revert or roll back to, and a door that would store a published row for such a package is refused. So are the package acts that change the server and not the files: edit, delete, revert and move-in.
- What Studio shows as history is M3's.

## The main question: does a package folder load by default?

`os build` has no switch. For a package made in Studio to be in the build, something else must make its folder part of the project. Which fact?

| | The fact | An existing project with such a folder, not imported | Cost |
|---|---|---|---|
| **A**, as built | the folder itself (D9) | the package joins the next build (a plain-object config excepted): its app and tables appear at the next deploy, or its error fails the build. Opt-out: rename the folder | one convention |
| **B** | a line in `objectstack.config.ts`, carried by the template | nothing changes | a new key, kept for good. An older project edits its config, against #45441's "with no edit to `objectstack.config.ts`" |
| **C** | a marker Studio writes into the folder | nothing changes | says twice what `index.ts` says. A hand-written folder without it is left out |
| **D** | the switch | nothing changes | the package is missing from the build: "The developer learns this when the deploy comes up without the package" (#41119) |

**Long-term soundness, which decides.** End state: a project's packages are folders in its repository, and every command reads one project. A gets there with one rule: the folder states its own identity, and a clone carries it. B puts the same always-on line in every project and adds a state where folders exist and are not loaded. C keeps two statements that can disagree. D lets `os dev` and `os build` read different projects. Three texts speak against A: AGENTS.md, "Explicit composition over default magic"; the template's config, "A directory that is not wired here is never loaded"; and card #45441, "With the switch off, which is the default, nothing changes". A's only answer is the addition below: it makes the load visible, not opt-in.

**Business need.** One puller: huangyiirene's trial, in a new project. Nobody is known to need the "off" state that B and C protect ([Readings](#readings)).

**An AI author's mistakes.** Under A there is nothing to forget, and a wrong folder is warned about or fails the build. Under B a removed line is a silent drop unless more is built. C and D fail silently.

**Not spreading scope.** A adds no authorable key and no gate. B's line is a transition device: old projects off, new ones on.

**Recommendation: A, with one addition owed before PR #45549 merges (built at `9334ee8e`, awaiting review).** At every build, `os build` and `os dev` name each package folder they loaded without a config import (a watch rebuild too, in a later commit on that PR), so an existing project sees it at its first build after the upgrade. The template's config comment gains the `packages/ID/` exception. The PR's changeset, from which the release note is compiled, already states the rule and the opt-out.

Long-term soundness alone picks A; no other axis flips it.

**Not known.** Projects outside the four repositories searched. One real project with such an unimported folder gives B a puller and reopens this question. One layout was not run (contract review `8067512636`): a package folder imported by a bare package name is not seen as imported and would be composed twice.

## What this record amends

| Record | It says | What changes |
|---|---|---|
| An unnamed maintainer's ruling on #41119, 「按收窄版 (b)」 | TypeScript write-back is out of scope and needs its own ADR | this is that ADR. Nothing is written into `src/`. Studio's notice stays for a stored package |
| ADR-0070 D2 | a code package is read-only; only a database-backed package is an authoring target | a package folder is also an authoring target, only under `os dev` with the switch on. `packages/metadata-protocol/src/package-writability.ts#isWritablePackage` answers yes for it |
| ADR-0008 §2.7 | reserves an opt-in `writeMode: 'patch'` for "Studio writes back to source files" | `packages/metadata-fs/src/repository.ts#FileSystemRepository` has no such option, and PR #45549 does not use that repository. Proposed: this record answers the reservation and closes it |
| ADR-0146 D2 | a customisation of an installed package is an item of its paired `.custom` package | unchanged. A package folder is a package of its own |

## What lands where

- **This record** lands by its own PR: this file and the regenerated index only.
- **PR #45549 may merge only after this record is approved.** Under these proposals it owed the addition of the main question and the object file's shape (D3), both built at `9334ee8e`; still owed: their review and that approval.
- **After PR #45549 lands**, its landing seat owes dated notes on ADR-0070 D2 and ADR-0008 §2.7, and this record's status line, in a PR of their own.
- **Later cards are bound** by D3 (every type M2 writes), D6 (M3's choice screen) and D7 (types that carry code, and the default).

## Known limits, not decided here

- A duplicated package is still stored in the database.
- An open page does not refresh after a hand edit, and removing a whole package folder by hand needs a restart.
- The template's `tsconfig.json` does not include `packages/`, so the project's own type-check does not read these files. The build does.
- Other types are M2. None of these limits has a card.

## Readings

- **PR #45549's own figures (its body), 4 cores.** Publish to served: 3.4 to 4.2 s over six publishes in Studio. A publish that changes nothing: 0.6 s.
- **Population, 2026-12-25.** `git ls-files` shows no `packages/ID/index.ts` with a dotted `ID` in objectstack at `648fedfb` (examples and the project template included), hotcrm at `c09dc6a7`, cloud at `2868d851` or docs at `4e539c2a`.
