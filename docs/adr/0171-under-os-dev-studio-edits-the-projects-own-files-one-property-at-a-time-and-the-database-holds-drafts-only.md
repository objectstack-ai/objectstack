# ADR-0171: Under `os dev`, Studio edits the project's own files, one property at a time, and the database holds drafts only

**Status**: Proposed (2026-12-27). `docs/adr/**` is Tier H (Prime Directive #14): the maintainer's approval and merge adopt it. The direction is ruled ([Whose words](#whose-words)); the rest is proposed. **This record declares; it implements nothing.**

- **Date**: 2026-12-27. It replaces the text of 2026-12-25 on PR [#45639](https://github.com/objectstack-ai/objectstack/pull/45639).
- **Card**: [#45442](https://github.com/objectstack-ai/objectstack/issues/45442), under topic [#45433](https://github.com/objectstack-ai/objectstack/issues/45433).
- **Read against**: `main` at `04bcdcd3`, PR [#45549](https://github.com/objectstack-ai/objectstack/pull/45549) at `a3193039`, HotCRM at `511528f`. What was run: [Readings](#readings).
- **Amends**: [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D2 (one sentence) and D6, [ADR-0070](./0070-package-first-authoring.md) D2, a ruling on [#41119](https://github.com/objectstack-ai/objectstack/issues/41119), [ADR-0008](./0008-metadata-repository-and-change-log.md) §2.7, [ADR-0067](./0067-commit-history-and-rollback-for-ai-authoring.md) D1 and D3, and [ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md) D2 and D3 for the project's own app.

## Context

The scenario: an AI coding agent writes an app's files, and a person tunes the app in Studio on the running `os dev` server.

- **The apps are in `src/`.** HotCRM and the examples have no root `packages/` folder, and all 72 of their object files use `Field.*` calls.
- **Today a tune is lost.** A Studio change to the project's own app is stored in the app's paired `.custom` package in the development database, and `os build` leaves it behind (`packages/cli/src/utils/local-customizations.ts`).
- **A property writer is on `main`**, behind `os migrate meta --write`. It splices text at node positions and puts back what its re-check rejects (`packages/cli/src/utils/authored-source-codemod.ts#planAuthoredSourceWrite`, `#restoreAuthoredSources`). It cannot reach an app composed by the project's own factories, as HotCRM is (`packages/cli/src/utils/authored-source-site-finder.ts#SiteFinder`).

**Words.** A **site**: the one node of one file that states a property's value. A **mirror**: a second served place the build fills from the same site. **The writer**: the engine above. The **file host**: the part of the `os dev` server that finds, writes and checks; no released code has it.

## Whose words

zhuangjianguo, who approves on GitHub as `os-zhuang`, in the topic's project thread, 2026-12-27:

- 08:25:47Z, the scenario, asked as a question: 「这种开发模式的适用场景是什么？有一个开发中的应用，用ai写代码，人类在界面上微调？还有哪些问题？」
- 10:09:53Z, the design document's bullet on this record, sent back: 「规则草稿（PR #45639）： 不批准现在的版本，按本方案重写，再请你审批。」
- 10:10:21Z, on the points below, as two lines: 「需要定的事」, 「同意」

The six points are that document's lead question and five of its six bullets:

1. Studio may edit the AI-written code files under local development.
2. The rule 「代码推送过来的元数据就只能在代码中修改」 opens for local development only. Hosted systems and installed packages are unchanged.
3. This record is rewritten.
4. PR #45549 is not merged as it is. Its write door, queue, error recovery and tests are kept; its whole-literal writer and the automatic loading of `packages/ID/` go.
5. The switch is an experimental start flag, off by default, announced at startup. Default-on is discussed after acceptance and one release of trial.
6. Packages created in Studio come after stage 3, on the same writer.

D1 keeps what the body of #45433 records from huangyiirene, 2026-12-25: 「代码中定义的元数据，按设计应该不进数据库的，所以你现在是改设计了吗」. The ruling on #41119, 「按收窄版 (b)」 (2026-12-13), names no person.

**Proposed here and not ruled**: every mechanism below that the six points do not name, above all the anchored write (D4, D5), save before build (D8), the loopback rule with no opt-out (D9), and the fate of stored `.custom` rows (D1).

## Decision

### D1 — The record

- The project's files are the only record of what the project defines, `src/` included. An item a file defines has no published row; a write that would store one is refused.
- The development database holds drafts, requests (D6) and the write door's audit rows (`packages/metadata-protocol/src/protocol-lock-version-gates.ts#recordMetadataAudit`). A draft is a list of property operations, each with the value the person saw.
- With the switch on, no Studio change to such an item goes to the app's `.custom` package. Rows already there are still served, and lock what they cover until the override is discarded (ADR-0146 D2's "Restore package original").

### D2 — Which files take part

**In**: a file reached from `objectstack.config.ts` through relative imports, inside the project root. **Never**: `node_modules`, an installed package, a git-ignored or generated file, a file outside the root, a file that does not parse.

### D3 — One property at a time

- An operation names one property of one item: `set` first; insert, remove and move come by stage.
- The writer changes that site alone: no other byte moves, and no formatter runs.
- A type or an operation enters only when its round-trip gate is green: every property its Studio editor can send is written and read back equal, or shown locked.

### D4 — Finding the site

1. **The walk**, the writer's own proof: syntax followed from the config's default export to one literal.
2. **The anchor**, new here and for the file host only, for apps the walk cannot reach, read against the built stack before translation:
   - Candidates: properties in the files that take part with the same key and literal value.
   - A candidate's enclosing object literals are climbed beside the built stack's objects, through casts, parentheses and call arguments, until the keys part or a literal is no property's value. A scalar a literal states must equal the built one, if any, or the candidate drops. A literal holding a spread is not compared; nor is an array position.
   - A translation row is found by its key path and its locale. The climb must end at the top of the candidate's literal, not where keys part. The locale is the locale key it reaches, or else a whole path segment or file name (`zh-CN/app.ts`, `en.ts`). Any other candidate drops. The figures used a looser test, on zh-CN's files alone: candidates in a path containing the locale's name (`src/expense` contains `en`), taken alone, if any.
   - Candidates rank by a `name` equal to the built object's, then by the climb's length. One alone on top is the site; none, or a tie: locked.

   **Order.** A site is found when a build is applied, against it and the files of that moment. A file changed since is D7's to judge. If the same climb, the value left free, still ends at one property, another value there is a conflict. If not, the property is locked until the next build.

   `main` never writes on such a match; here D5's third check must confirm every write.

**A text has one source** (`packages/spec/src/system/i18n-resolver.ts#translateMetadataDocument`, `#ResolveOptions`): the asked locale's row; else the first row along the declared fallback chain, not walked in the definitions' own language; else the definition's own property. The edit goes there, and Studio names the file. An editor shows that text, as the reader sees it: D7's value seen. Today Studio's help text box shows the definition's text while the form shows the row (`ui/packages/app-shell/src/views/metadata-admin/inspectors/fieldDisplayTranslation.tsx`); stage 1 corrects it first. Stage 1 locks a text served from a fallback locale, naming it.

**Mirrors are a closed list**, each kind with its test. Stage 1 has two: an action bound to an object is copied onto it (`packages/spec/src/stack.zod.ts#mergeActionsIntoObjects`); and one constant is read at several sites the writer can list. Studio names every place before the save. A value that project code derives is not a mirror: it is locked.

### D5 — The write proof

All three hold, or nothing stays written.

1. The site is accepted (D4) and still holds the value the person saw (D7).
2. The writer parses its own output: only the asked node changed, and no comment was lost.
3. After the next build, the property and its named mirrors serve the wanted value; and when no other source file changed in that build, nothing else in the built stack changed. If not, the value is put back where the file still holds it, and the item is locked (a translation: the row). The journal keeps the write until then, across restarts.

### D6 — What is locked, and how it is shown

- A value the source does not state as a literal: computed, built by a call the writer does not follow, or a tagged template with a substitution.
- A value from a spread or a shared constant, unless it is a named mirror (D4). The writer refuses all of these today (`packages/cli/src/utils/authored-source-codemod.ts#CodemodRefusalKind`).
- **A value the platform matches on, whatever its key.** An approval out-edge's `label` selects the branch (`packages/spec/src/automation/approval.zod.ts#APPROVAL_BRANCH_LABELS`) and is not wording; nor is an identity key such as `name`.

The lock shows before any edit, with the reason, the file and the line. From stage 4 the wanted value can be handed to the coding agent as a request, which closes when the file holds it.

Today Studio locks the project's own app as an installed package (`packages/metadata-protocol/src/package-writability.ts#isWritablePackage`). With the switch on, this record's locks replace that rule for items the project's files define; without it nothing changes.

### D7 — Conflict

- At save the writer reads the file. It holds the value seen: write. It holds the wanted value: done. Anything else is a conflict on that property.
- Studio shows three values: seen, in the file now, mine. The person picks. Nothing is merged.
- A branch switch or a pull voids no draft: an operation whose value seen still matches applies, and one whose item is gone says so.
- One queue orders every write.

### D8 — Save, build, apply

1. The door checks the caller (D9) and judges the change by the item's schema.
2. One save is one unit: written whole, or restored whole.
3. The answer, "Saved to FILE:LINE", comes when the file is written. No build runs first.
4. `os dev`'s own watcher rebuilds. The server applies the build in place for a type proven equal to a restart, and restarts for any other, saying so. On `main` a reload serves a changed definition but not a changed translation file: the app's bundles load at boot only (`packages/runtime/src/app-plugin.ts#loadTranslations`; [Readings](#readings)).
5. A build this write breaks (green before it, red after, no other source change between) puts the value back, with the build's message. Any other failed build leaves the save "saved, not live yet".
6. After a save in Studio, the page the person is on shows the new value at once, marked not live until served, then refreshes itself. After an edit by the agent or by hand, an open page stays as it is until reloaded; D7 catches a save made from it.

A change that drops data keeps today's confirmation.

### D9 — Who may write, and from where

The development server names no host when it listens (`packages/plugins/plugin-hono-server/src/adapter.ts#tryListen`), and `os dev` seeds an admin with a documented password (`packages/cli/src/commands/dev.ts`). So the write door answers this machine only, from stage 1, with no opt-out in it; a later opt-out, or another `Host` name, needs the maintainer's word in a dated note on this record (Prime Directive #13), not a new record:

- the remote address is loopback, `Host` is `localhost`, `127.0.0.1` or `[::1]`, and `Origin` is the server's own, or a loopback origin `OS_TRUSTED_ORIGINS` names with its port and no `*`; otherwise `403`, also with no `Origin`. That list is auth's (`packages/cli/src/commands/serve.ts`); the write door, its second reader, takes only such an origin from it. The address alone is not enough: a page in the developer's browser can reach a loopback port (precedent: GHSA-vg6x-rcgg-rjx6);
- the caller holds `manage_metadata` (`packages/runtime/src/domains/packages.ts#requireManageMetadata`);
- the target's real path passes D2;
- the process that writes is the `os serve --dev` child `os dev` starts: `serve` installs the file host only on a development boot (`packages/core/src/stack-auth.ts#isDevelopmentBoot`) carrying `os dev`'s internal variable, which `os start` clears ([#45802](https://github.com/objectstack-ai/objectstack/issues/45802)). A hand-run `os serve` that meets both writes too. This holds against accident, not against the machine's owner;
- the MCP draft door (`packages/runtime/src/domains/mcp-authoring.ts`) and the built-in agent still save drafts only. A file is written at a person's publish in Studio: Save on an item's page, itself a publish (`ui/packages/app-shell/src/views/metadata-admin/detailSaveAtOnce.ts#publishDetailSave`), or Publish on pending drafts. D7 and D8 call it "save".

### D10 — What is never written

- **Code**: hooks, script bodies, functions, plugins. The file host writes data only: strings, numbers, booleans, `null`, arrays, objects, and from stage 4 the text of an expression inside a kept tag (`packages/spec/src/shared/expression.zod.ts#cel`). One printer spells every value (`packages/cli/src/utils/authored-source-codemod.ts#spellValue`).
- Datasources, secrets, a package's `settings`, `.env` files, records.

### D11 — The switch

- A flag of `os dev`, experimental in its help, off by default; proposed name `--studio-writes-files`. `os dev` says so at startup when it is on, and refuses it when it does not rebuild: `--no-watch`, `--artifact`, `OS_ARTIFACT_URL` (`packages/cli/src/commands/dev.ts#devWatchActive`). No config key ([Alternatives](#alternatives)).
- **Default-on returns to the maintainer** (point 5). Proposed floor: every authorable type round-trip green or shown locked; D9 shipped; a walk on HotCRM and the showcase that changes no byte outside edited sites; no lost-edit report; the scenario card "the agent does not undo a Studio edit" passing.

### D12 — History and undo

- A write into files stores no commit row and no history row, and the commit revert doors refuse such an item. History is git; Studio makes no git commit.
- The file host keeps a local, git-ignored journal under `.objectstack/`, one line per write. Undo, from stage 2, is the reverse `set`, applied only where the file still holds Studio's value. From stage 4, Studio reports a Studio value another writer put back.

### D13 — Build, start, hosted

`os build` and `os start` never write a source file, and `os serve` only as D9 says. A hosted environment keeps its database as its record, and an installed package its `.custom` pair. No two-way sync is built.

### D14 — New items, and packages created in Studio

- From stage 3 a new item is a new file where `os generate` puts it, with one barrel line (`packages/cli/src/commands/generate.ts#barrelExportLine`).
- A package created in Studio comes after stage 3, on the same writer. Until then it is stored as today, and Studio's notice of #41119 stays.
- No folder is loaded because of its name: "A directory that is not wired here is never loaded" (the template's config).

## Alternatives

| Option | Long-term soundness | Business need | An AI author's mistakes | Not spreading scope | Reopened by |
|---|---|---|---|---|---|
| **A, chosen**: Studio edits the files, per property | one record, on the line the agent wrote | the scenario | reads the tune in `git diff`; may regenerate a file and erase it | one flag; the writer exists | (1) the anchor often fails on real apps; (2) more than about one tune in five is locked; (3) agents keep erasing tunes |
| **B**, the earlier text: Studio-made `packages/ID/` literal files only | a loading rule the config does not state | one trial; nothing in `src/` | nothing to forget | a folder convention | a Studio-first need, with no AI-written code |
| **C**: the database is the record, exported or synced | two copies; #45433 measured a refused boot and 18 types serving the stored row | fastest on screen | cannot see the tune | sync rules | a shared server for analysts: the hosted product |
| **D**: an overlay beside the code, folded in later | an override replaces the item whole (ADR-0146 D2), hiding the agent's next edit | today's state | a second place to read | a fold step | (3) |
| **E**: Studio emits a request, the agent applies it | sound | too slow for a label | fewest | a queue | kept for locked properties; the main path under (2) |

**The switch as a config key** (hotlong, comment [`8112029532`](https://github.com/objectstack-ai/objectstack/pull/45639#issuecomment-8112029532)). For it: one committed setting, visible in the config. Against. Soundness: a key is public surface kept for good, and it says how a developer runs, not what the app is. Need: the committed `dev` script already shares the setting. AI author: the stack schema is strict (`packages/spec/src/stack.zod.ts#ObjectStackDefinitionSchema`), so an older CLI refuses a project that carries the key, and a committed key turns file writes on for everyone who runs `os dev` there. Scope: a new key in `packages/spec`. The flag takes the comment's other points (D11). Reopened when default-on is decided.

## What this record amends

Each change holds only under `os dev` with the switch on. Dated notes on these records are owed in a later PR.

| Record | Its words | What changes |
|---|---|---|
| ADR-0131 D2 | 「代码推送过来的元数据就只能在代码中修改；studio 界面上配置的元数据，保存在库中，可以在界面上修改」 | Studio becomes one more editor of the code. The change still lands in code, and "never materialized as rows" stands |
| ADR-0131 D6 | "No door edits a managed definition" | amended with D2, for the project's own app |
| ADR-0070 D2 | "Code / installed packages … **Read-only.**" | a package the project's files define becomes an authoring target (`packages/metadata-protocol/src/package-writability.ts#isWritablePackage` answers no today), and the write goes to its files |
| The ruling on #41119, 「按收窄版 (b)」 | TypeScript write-back is out of scope and needs its own ADR | this is that ADR, and it writes `src/` |
| ADR-0008 §2.7 | "Optional opt-in `writeMode: 'patch'` for future "Studio writes back to source files"" | this is that feature, and not an option of `packages/metadata-fs/src/repository.ts#FileSystemRepository`, which has none. The reservation is closed |
| ADR-0087 Boundaries | "source rewriting only happens via D3's explicit `migrate meta`" | stands: said of the conversion layer; the file host converts nothing |
| ADR-0067 D1, D3 | a turn is a commit; `revertCommit` restores it | D12 |
| ADR-0146 D2, D3 | a customer's change to an installed base is an item of its paired `.custom` package | unchanged for an installed package. **Changed for the project's own app**: its Studio changes land in the file (D1) |

## What lands where

- **This record** lands by PR #45639: this file under its new name, and the regenerated index.
- **PR #45549 is not merged as it is.** Kept, for stage 1: the write door (`PackageSourceFiles`, reshaped from package to property), the queue, the whole-unit write and restore, the refusal of a stored row, the reload service, the test harness. Proposed to go, beyond point 4: file digests as the conflict test, the compile before every write, the second watcher.

Stages. Each opens when the one before is accepted, unless it says otherwise.

1. **Change what is written**: values on objects, fields, list views and menu names, and in translation files of every locale; with locks, D9, the journal, and apply without a restart. Named work: the reload of translation bundles and the open page (D8), the help text box (D4), D6 in place of Studio's rule, and no "Built-in" (「系统自带」) label on the project's own app (`ui/packages/app-shell/src/views/studio-design/StudioPackageOverviewPage.tsx#StudioPackageOverviewPage`). Opens when this record is approved. Accepted by a walk on HotCRM in the zh-CN interface: ten edits, ten one-line diffs with comments intact, each new text on screen; a computed value locked; a hand edit before the save a conflict; the locked share counted.
2. **Lists**: add, remove and reorder columns and menu items; add a missing translation row; undo. Needs insert, remove and move proven after a build.
3. **Create and delete**, with a reference check and the code diff shown before a delete; then packages created in Studio (D14).
4. **Conditions**, and handing a locked change to the coding agent. After stage 1.
5. **Speed**: live in about a second, a target. After stage 1; timed per type on HotCRM.
6. **More types**: dashboards, pages, reports, flows; folding a hosted environment's customizations into files. After stages 3 and 5, each type by its gate (D3).
7. **Permissions**, last, with their own confirmation: a file edit there becomes production access. Opens on the maintainer's word.

## Known limits

- A shared development server cannot write files: each person runs their own and meets the others in git. Nor can a port published from a container, which arrives from a non-loopback address, or a container reached by its own host name; not tested.

## Not known

- Whether the anchor holds on a running HotCRM. Stage 1 tests it first: option A's condition (1).
- How often option A's condition (2) holds: stage 1's walk counts the locked share; above about one in five, stage 4's hand-off comes sooner.
- How often its condition (3) holds: the journal's put-back notices (D12) and D11's scenario card decide default-on and option D's return.

## Readings

2026-12-27, HotCRM at `511528f`, platform 19.0.0, throwaway scripts kept with the topic, outside the repository.

- **Tokens.** A unique token in every wording literal (3,475 in definition files, 3,487 in zh-CN translation files), one `os build`, compared with the untouched build: all landed, nothing unrelated changed. One place only: 2,318 of 2,334 outside actions and flows, 3,422 of 3,487 in zh-CN. An action always changed two places or more. 421 of 1,000 flow labels also fed an English pack the project computes. 56 `approve` and `reject` labels were left out: changing one fails the build.
- **Locating** the source line from the built artifact alone, by D4's anchor, texts only, over all tracked files: 2,324 of 2,359 outside actions and flows and 3,644 of 3,659 in zh-CN, none wrong; flows 1,009 of 1,037, one wrong; the computed English pack 40 of 422, nine wrong.
- **Screen.** Every object and field has English and zh-CN rows: an edited `label` in an object file changed nothing on screen. Edit to live under today's `os dev`: about 20 s (build 9 s, restart 11 s).
- **Reload.** HotCRM at `309ace2a`, `os dev --no-restart`, 4 cores, one run per edit, on 19.0.0 and `main` at `75061c3f8`. Object, field, list view sort and menu definitions were served 10 to 12 s after the write, where no row covers the text; translation rows never, or in 12 to 15 s on `main` with a trial call of `packages/spec/src/contracts/i18n-service.ts#replacePackageTranslations`, bundle precedence not checked. No open page changed by itself. Field label, menu name and list view editors hold the value seen; no save sends it.

