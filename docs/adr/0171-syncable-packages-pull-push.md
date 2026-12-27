# ADR-0171: A package declares itself syncable; `os pull` and `os push` sync it with its files

**Status**: Proposed (2026-12-27). `docs/adr/**` is Tier H: the maintainer's approval and merge adopt it.

- **Card**: [#45442](https://github.com/objectstack-ai/objectstack/issues/45442), under topic [#45433](https://github.com/objectstack-ai/objectstack/issues/45433). It replaces the text on PR [#45639](https://github.com/objectstack-ai/objectstack/pull/45639), never merged.
- **Read against**: `main` at `dcefe50d`; PR [#45549](https://github.com/objectstack-ai/objectstack/pull/45549) at `a3193039`.

## Context

An AI agent writes a simple app as files, and a person tunes it in Studio. Today the tune stays in the database.

As in Salesforce DX, a tool moves metadata between an environment and files in [a format it owns](https://developer.salesforce.com/docs/platform/sfdx-dev/guide/sfdx-dev-source-file-format.html), and conflicts are resolved in source.

**Measured** 2026-12-27 on platform 19.0.0, through Studio's doors:

- An export carries 8 injected system fields per object and defaults nobody wrote, yet three edits changed three places between two exports.
- A stale `If-Match` answered `409 METADATA_CONFLICT`, a dropped field `409 DESTRUCTIVE_CHANGE`.
- A base made under a package's own id (`POST /api/v1/packages`) took and served D2's four types. `os start` on that database, with the id as code, refused nothing: object and app came from code, the list view from its stored row.

## Whose words

zhuangjianguo (`os-zhuang` on GitHub), project thread, 2026-12-27:

- 14:46Z: 「感觉这个方案风险太大，要改的范围太多，能不能类似 salesforce dx，抽出一层元数据同步。」
- 14:47Z: 「如果有冲突，能在源码中解决就可以。」
- 14:54Z: 「可以只考虑新开发的简单软件包用这个模式。」
- 14:57Z: 「这种软件包应该约束一种类型吧，只有这种类型支持同步/」
- 15:01Z: 「受管的通常是复杂应用，简单的是不是就可以unmanaged」
- 15:02Z: 「unmanaged 应该是软件包上的申明，而不是安装方式」
- 15:04Z: 「非受管 有更好的名称吗」. 15:25Z, on the name: 「用 syncable」
- 15:24Z: 「如果按照非受管软件包的模式，启动的时候加载到数据库，可以在数据库中随意改，然后在本地可以用pull命令把代码拉回，是不是改动最小。」
- 15:25Z: 「如果 ai 改了本地的代码呢？怎么push」
- 15:26Z: 「如果开发者体验更好的话，就是自动 push 和pull，但是肯定不是在每个元数据保存的时候定制代码。」
- 15:27Z: 「这样所有的格式规范都可以在 pull push 的插件中约束」
- 15:28Z: 「但是还有一个场景，如果服务器在远端，还是需要靠命令」 and 「那还不如先开发命令的版本」

Everything else is proposed here.

## Decision

### D1 — The key

- `syncable: true`, a new optional manifest key: a **syncable package**. 15:25Z settled the name.
- In every environment, production too, it is a writable base under its own id, never registered as code, edited in Studio as a package made there. Under `group` and `isolated` it is refused, as an unmanaged copy is (`packages/metadata-protocol/src/package-unmanaged-install.ts#unmanagedInstallPostureRefusal`).
- `os pull` and `os push` read the key. A server only stores and serves it, so a pull can tell: `packages/spec/src/kernel/manifest.zod.ts#ManifestSchema` gains it, and the create door reads its manifest through that (`packages/spec/src/api/package-api.zod.ts#PackageInstallManifestSchema`).
- `installModes`, `--install-mode`, the marketplace and copies do not change, and nothing retires. For a syncable package 15:02Z is met: it declares, nobody chooses. Folding `installModes` into the key is a later decision.
- The commands refuse a manifest with both keys: nothing installs a syncable package.

### D2 — The synced form, and nothing else

- `packages/ID/`: `index.ts`, `objects/NAME.object.ts`, `views/NAME.view.ts`, `apps/NAME.app.ts`, `translations/LOCALE.translation.ts`. One definition per file. The `index.ts` files are the blank template's config and barrels, cut to these folders.
- Data only, as `os generate` and AI authors write it: `ObjectSchema.create` (ruling `5644350230`), `Field.*`, `defineTranslationBundle`, comments. No other call, constant, spread or computed text.
- First: objects with fields, list views, apps, translations. Refused: another type (`datasources` is one), code, sample rows, an extension or override of another package's items. It may refer to their objects.
- A type enters by its round-trip gate: pushed twice, the same body; pushed and pulled, the same file; a Studio change arrives alone.

### D3 — The rules live in the two commands

One check, in `os pull` and `os push`, holds every rule of D1 and D2 and names file and line (15:27Z). `os build`, `os validate` and the server hold none.

`packages/ID/` is outside the project's config, so nothing loads it as code. Three checks keep it so:

- `packages/spec/src/stack.zod.ts#defineStack` refuses a manifest with `syncable: true`, as it refuses the unknown key today, so no build, validate or boot takes one. The commands load `index.ts` as authored source, which hands the refused argument through (`packages/cli/src/utils/config.ts#loadConfig`).
- The commands refuse while the project's `objectstack.config.ts`, if any, imports a file under `packages/ID/`.
- The commands refuse a server that holds `ID` as anything but a writable base (`packages/metadata-protocol/src/package-writability.ts#isWritablePackage`).

### D4 — Commands only

- `os pull [ID]` and `os push [ID]`, on the developer's machine. The server writes no file and gains no door. `os dev`, `os start`, `os build` and `os deploy` are unchanged.
- One pair for a local and a remote server: `-u/--url` and `-t/--token`, resolved as `os package install` does (`packages/cli/src/utils/runtime-target.ts#runtimeInstallTarget`).
- Before writing to a server on another machine, a command prints its plan and waits for a yes. `--yes` answers in CI; it never stands for `--allow-data-loss` or `--replace`.

### D5 — `os push`

1. After D3's check it reads the package's items, versions and pending drafts, and stops, writing nothing, on D7's conflict or a pending draft of an item it would change.
2. An absent package is created under its own id, with the key (`POST /api/v1/packages`).
3. Each changed file is saved whole, with a precondition: `PUT /api/v1/meta/:type/:name?package=ID` with `If-Match`, a new item with `If-None-Match: *`, a removed file by `DELETE` with `If-Match` (`packages/rest/src/meta-item-write-routes.ts`, `packages/rest/src/meta-save-request.ts#metaSaveRequestOptions`). Objects go first, deletes last.
4. **It is not atomic.** The batch door, `POST /packages/:id/publish-drafts` (ADR-0067 D2), publishes other people's drafts too and stages no delete. Push stops at the first refusal, records what landed and prints the rest; a rerun continues.
5. It never sends `?force=true` or `?dropStorage=true` unasked. A `409 DESTRUCTIVE_CHANGE` or a deleted object waits for `--allow-data-loss TYPE/NAME`; the table is kept.

### D6 — `os pull`

1. It reads each published item with its version, names pending drafts and takes none.
2. It writes the environment's change alone, the served body now against that of the last sync, so what the server added never enters a file.
3. `main`'s writer writes it in place (`packages/cli/src/utils/authored-source-codemod.ts#planAuthoredSourceWrite`): it follows barrels, `ObjectSchema.create` and `Field.*`, and keeps comments and formatting. PR #45549's `literal-source.ts` refuses those calls and comments; only its `merge.ts` is reused.
4. A change the writer cannot place is named with file and line; the item stays unpulled, so D7 stops a push.
5. A new item becomes a file of plain data and an export line. A deleted item's file goes when unchanged since the last sync, and is otherwise kept and named.
6. **A package made in Studio** is in the first version: a new item needs the same writer. With no `packages/ID/`, `os pull ID` writes the folder when `ID` is a writable base holding only the four types, and otherwise names what is in the way. It puts the key in `index.ts` and on the base, for which `PATCH /api/v1/packages/:id` (`packages/runtime/src/domains/packages.ts`) must take it (today: name, description, version, dependencies).

### D7 — Sync state and conflict

- State: per server and package, git-ignored under `.objectstack/`; per item the version, the served body and the file text.
- With no state, a side that lacks the package is created from the other. If both hold it, both commands stop until `--replace` on one makes the other side equal, after showing the plan.
- Push stops, writing nothing, when the environment holds a change not pulled.
- Pull merges with `git merge-file`: base, the file text at the last sync; theirs, that text with the environment's change; ours, the file now.
- The same place changed on both sides leaves git's conflict markers. Push refuses a file that holds them. Nobody is asked anything in Studio.

## Alternatives, and what would reopen each

- **Studio edits any file, per property** (14:46Z), or **a managed app's `.custom` package pulled into its files** (14:54Z): a complex `src/` app to tune in Studio.
- **A plain-data package loaded as code, with a server door that writes files** (PR #45549): a synced package that must ship in the artifact.
- **Load at start**: `os dev` loads the project's package into the development database (15:24Z). It reaches no remote server (15:28Z): stage 3.
- **Replacing `installModes` with the key now**, a retirement at a protocol major (ADR-0087 D2): D1's later decision.
- **The names `editable: true` and `unmanaged`**: 15:25Z settled `syncable`.

## What this record amends

Dated notes on these records are owed in a later PR.

- **ADR-0131 D2**, 「代码推送过来的元数据就只能在代码中修改；studio 界面上配置的元数据，保存在库中，可以在界面上修改」, and huangyiirene on #45433 (2026-12-25), 「代码中定义的元数据，按设计应该不进数据库的，所以你现在是改设计了吗」: a syncable package comes from files, is stored in the database and is edited in Studio. It is never loaded as code, so no item has two sources. Both stand elsewhere.
- **The ruling on #41119**, 「按收窄版 (b)」, under which TypeScript write-back "would need its own ADR": this is it. The CLI writes; Studio does not.
- **ADR-0008 §2.7**, "Optional opt-in `writeMode: 'patch'` for future "Studio writes back to source files"": closed.

## Stages

Each opens when the one before is accepted.

1. **The loop by hand, on `main`**: the four types under the package's own id, through D5's doors and Studio's own screens, then a second server. Accepted by a table, per type, of what round-trips.
2. **The key, the check, `os pull`, `os push`, conflict.** Accepted by the same walk with the commands, on two servers: a pull's `git diff` shows the person's change alone, both sides changing one place leaves markers, and a package made in Studio pushes back unchanged.
3. **Automatic sync in a local `os dev`**, on the same two commands: a saved file is pushed; Studio's changes are pulled in batches, after a pause or at a publish, never at each save (15:26Z). A remote server always goes by command. No design yet. (huangyiirene, 2026-12-25: 「实际需求是我用 pnpm dev 启动一个开发项目，创建了软件包后，本地的文件可以自动更新？」)
4. **More types**, each by its gate: forms, pages, dashboards, reports, flows; permission sets last, with their own confirmation.

Later decisions, apart: folding `installModes` into the key, a refusal at boot, becoming managed (what each base then becomes is not known).

## Known limits

- State is local: a fresh clone or CI job facing a server that holds the package must choose `--replace`.
- A boot is not checked: a database that holds the base, booted with that id as code, serves the mix in [Context](#context).

## Not known

- Translations: 19.0.0's export did not carry them. `main`'s writes them as `translations` bundles (`packages/runtime/src/package-export-content.ts`); not run.
- Whether a pull of an item made in Studio, with no file to merge into, can leave out what the server added.
- Whether the writer, built for `os migrate meta --write`, takes an environment's change as it takes a conversion's.
- A list view: one container per object in the file, one item per view in the database.
