# ADR-0171: A package declares itself syncable; `os pull` and `os push` sync it with its files

**Status**: Proposed (2026-12-27). `docs/adr/**` is Tier H: the maintainer's approval and merge adopt it.

- **Card**: [#45442](https://github.com/objectstack-ai/objectstack/issues/45442), under topic [#45433](https://github.com/objectstack-ai/objectstack/issues/45433).
- **Read against**: `main` at `9d6d4eab`; PR [#45549](https://github.com/objectstack-ai/objectstack/pull/45549) at `a3193039`.

## Context

An AI agent writes a simple app as files, and a person tunes it in Studio. Today the tune stays in the database.

**Measured** 2026-12-27 on platform 19.0.0, through Studio's doors:

- An export carries 8 injected fields per object and defaults nobody wrote, yet three edits changed exactly three places.
- A base made under a package's own id (`POST /api/v1/packages`) took and served D2's four types.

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

- `syncable: true` (15:25Z), a new optional manifest key: a **syncable package**.
- In every environment, production too, it is a writable base under its own id, never registered as code, edited in Studio as a package made there.
- The commands hold no posture rule. A server keeps today's rule: the caller needs `manage_metadata` and, under `group` or `isolated`, must be the platform operator.
- `os pull` and `os push` read the key. A server only stores and serves it: `packages/spec/src/kernel/manifest.zod.ts#ManifestSchema` gains it, and the create door reads its manifest through that (`packages/spec/src/api/package-api.zod.ts#PackageInstallManifestSchema`).
- `installModes`, `--install-mode`, the marketplace and copies do not change. 15:02Z is met for a syncable package: it declares, nobody chooses. Nothing installs one, so the commands refuse a manifest with both keys.

### D2 — The synced form, and nothing else

- `packages/ID/`: `index.ts`, `objects/NAME.object.ts`, `views/NAME.view.ts`, `apps/NAME.app.ts`, `translations/LOCALE.translation.ts`. One definition per file.
- Data only, as `os generate` and AI authors write it: `ObjectSchema.create` (ruling `5644350230`), `Field.*`, `defineTranslationBundle`, comments. No other call, constant, spread or computed text.
- Only an `index.ts`, the blank template's config or barrel cut to these folders, also holds `defineStack`, `exportsOf`, and barrel imports and exports.
- First: objects with fields, list views, apps, translations. Refused: another type (`datasources` is one), code, sample rows, an extension or override of another package's items. It may refer to their objects by a lookup, or a menu entry that carries `requiresObject`. A list view shows the package's own objects only. A package of type `app` or `module` holds at most one app.
- A type enters by its round-trip gate: pushed twice, the same body; pushed and pulled, the same file; a Studio change arrives alone.

### D3 — The rules live in the two commands

One check, in `os pull` and `os push`, holds every rule of D1 and D2 and names file and line (15:27Z). `os build`, `os validate` and the server hold none. Before the first write it also puts the stack, without the key, through everything strict `defineStack` runs. That is stricter than the save door.

`packages/ID/` is outside the project's config, so nothing loads it as code. Three checks keep it so:

- The stack schema (`packages/spec/src/stack.zod.ts#ObjectStackDefinitionSchema`) gains a rule that refuses a manifest with `syncable: true`, so `defineStack`, `os build` and `os validate` refuse it. The commands load `index.ts` as authored source, which hands the refused argument through (`packages/cli/src/utils/config.ts#loadConfig`). `authoredSource` gains two readers, which changes its rule "Only the codemod is entitled to read past it".
- They refuse while the project's `objectstack.config.ts`, if any, imports a file under `packages/ID/`.
- They refuse a server that holds `ID` as anything but a writable base (`packages/metadata-protocol/src/package-writability.ts#isWritablePackage`), and a pair-shaped id (`BASE.custom`) by name. An unmanaged copy is allowed.

### D4 — Commands only

- `os pull [ID]` and `os push [ID]`. The server writes no file and gains no door. `os dev`, `os start`, `os build`, `os deploy`, managed packages and HotCRM are unchanged.
- One pair for local and remote servers: `-u/--url` and `-t/--token`, resolved as `os package install` does (`packages/cli/src/utils/runtime-target.ts#runtimeInstallTarget`).
- Before writing to a server, a command prints its plan, naming the resolved server, and waits for a yes unless the address is loopback. A forwarded port reads as loopback. `--yes` answers in CI, never for `--allow-data-loss` or `--replace`.

### D5 — `os push`

1. It reads the manifest, the items with their versions, and the pending drafts. A draft is taken as the push's own only when its body equals the file's. Any other stops it, named: the batch door publishes them all.
2. An absent package is created, with the key (`POST /api/v1/packages`). Otherwise a changed `name`, `description`, `version` or `dependencies` goes first (`PATCH /api/v1/packages/:id`). That door takes no `If-Match`: push rereads just before. Id and namespace are fixed at creation.
3. Each changed file is saved whole as a draft, unless step 1 took one: `PUT /api/v1/meta/:type/:name?package=ID&mode=draft` (`packages/rest/src/meta-save-request.ts#metaSaveRequestOptions`). A published item sends `If-Match: <published version>`: with no draft stored, that pins the published row; a draft refuses, unless its body is that row's. A new item sends `?createOnly=true`: a published row or draft of that name refuses. `409 DESTRUCTIVE_CHANGE` answers here, in either mode (`packages/metadata-protocol/src/protocol-save.ts`).
4. It rereads the published versions and draft list; any move stops it as in step 5. Then `POST /api/v1/packages/:id/publish-drafts`: all or nothing, one revertible commit (ADR-0067 D2). `published_unregistered` or a missing `commitId` is reported to the caller.
5. On a refusal, a batch answered `200` with `outcome: 'refused'` included, push discards its own drafts and prints all refusals. A discard is step 6's `DELETE` with `?state=draft` and `If-Match` on the version its save answered, or step 1 read for a draft it took. No item went live. Step 2's write stays; a rerun continues.
6. Removed files go last: `DELETE` with `If-Match` (`packages/rest/src/meta-item-write-routes.ts`), outside the batch. A refused or failed delete is named and stays for the next push, and the publish stands; a discard refused in step 5 is named too.
7. It never sends `?dropStorage=true`, and `?force=true` only under `--allow-data-loss TYPE/NAME`. A `409 DESTRUCTIVE_CHANGE` or a deleted object waits for that flag; the table is kept.

The batch door takes no version pins: a change after step 4's read is lost, or published with it.

### D6 — `os pull`

1. It reads the manifest and each published item with its version, names pending drafts and takes none.
2. It writes the environment's change alone, the served body now against that of the last sync, so what the server added never enters a file. A served value is written as a literal only. A served name or locale is checked before it becomes a path, as `packages/cli/src/commands/package/export.ts#exportedPackagePath` checks a package id.
3. `main`'s writer writes it in place (`packages/cli/src/utils/authored-source-codemod.ts#planAuthoredSourceWrite`) if stage 1's reading holds: it follows barrels, `ObjectSchema.create` and `Field.*`, and keeps comments and formatting. If the reading fails, it gains an entry for a stated change, with the same text edits. PR #45549's reader refuses `Field.*` and a comment inside a definition; only its `merge.ts` is reused.
4. A change the writer cannot place is named with file and line; the item stays unpulled, so D7 stops a push. A served item the check would refuse is named with the reason and stays unpulled; for a refusal about a set, such as two apps, every item is named and none is pulled. Such an item holds every push until it changes on the server.
5. A new item becomes a plain-data file and an export line. A deleted item's file goes when unchanged since the last sync, and is otherwise kept and named.
6. **A package made in Studio** joins only when a person pulls it, in the first version. With no `packages/ID/`, `os pull ID` writes the folder if `ID` is a writable base holding only the four types; otherwise it names what is in the way. It puts the key in `index.ts` and on the base, so `PATCH /api/v1/packages/:id` (`packages/runtime/src/domains/packages.ts`) must take it.

### D7 — Sync state and conflict

- State, per server and package, git-ignored under `.objectstack/`: each item's version and served body, the manifest's synced values, and the text of the whole `packages/ID/` folder, `index.ts` and barrels included.
- A change is told by the served body; an item's version is kept for `If-Match` only. An item whose served body equals what the file would send is in sync, whatever its version.
- With no state, a side that lacks the package is created from the other. If both hold it and differ, both commands stop until `--replace` on one makes the other side equal, after showing the plan.
- Push stops, writing nothing, when the environment holds a change not pulled, or a file holds conflict markers.
- Push writes the state right after the create in D5 step 2 (package present, no items synced), a manifest patch, the publish and each delete, so a rerun continues: it meets no `--replace` stop and never reads its own write as a change not pulled.
- Pull merges with `git merge-file`: base, the file text at the last sync; theirs, that text with the environment's change; ours, the file now. The same place changed on both sides leaves git's conflict markers. Nobody is asked anything in Studio.
- The manifest's four keys follow the same rules: one changed on both sides stops a push, and a pull writes it to `index.ts` or leaves markers.

## Alternatives, and what would reopen each

- **Studio edits any file, per property** (14:46Z), or **a managed app's `.custom` package pulled into its files** (14:54Z): a complex `src/` app to tune in Studio.
- **A plain-data package loaded as code, with a server door that writes files** (PR #45549): a synced package that must ship in the artifact.

## What this record amends

Dated notes on these records are owed in a later PR.

- **ADR-0131 D2**, 「代码推送过来的元数据就只能在代码中修改；studio 界面上配置的元数据，保存在库中，可以在界面上修改」, and huangyiirene on #45433 (2026-12-25), 「代码中定义的元数据，按设计应该不进数据库的，所以你现在是改设计了吗」: a syncable package comes from files, is stored in the database and is edited in Studio. It is never loaded as code, so no item has two sources. Both stand elsewhere.
- **The ruling on #41119**, 「按收窄版 (b)」, under which TypeScript write-back "would need its own ADR": this is it. The CLI writes; Studio does not.
- **ADR-0008 §2.7**, "Optional opt-in `writeMode: 'patch'` for future "Studio writes back to source files"": closed.
- **ADR-0087, Boundaries**, "source rewriting only happens via D3's explicit `migrate meta`": changes. `os pull` is a second explicit rewriter.
- **ADR-0131 D6** stands: nothing installs a syncable package.
- **ADR-0146 D2** stands: D2 here refuses overrides and extensions.
- **ADR-0070 D2 and D4** stand: it is a writable base.
- **ADR-0067 D2** stands: a push publishes through its batch door.

## Stages

Each opens when the one before is accepted; stage 4 opens after stage 2, not 3.

1. **The loop by hand, on `main`**: the four types under the package's own id, through D5's doors and Studio's own screens, then a second server, with the readings under [Not known](#not-known). `os meta register`, `os meta delete` and `os package export` do parts of it today; a pull writes such an export into source. Accepted by a table, per type, of what round-trips.
2. **The key, the check, `os pull`, `os push`, conflict.** Accepted by the same walk with the commands, on two servers: a pull's `git diff` shows the person's change alone, both sides changing one place leaves markers, and a package made in Studio pushes back unchanged. PR #45549 then closes without merging, its `merge.ts` taken, and #45441 and #45802 with it.
3. **Automatic sync in a local `os dev`**, built only if it makes the developer's experience better (15:26Z), on the same two commands: the files are pushed at start (15:24Z: 「启动的时候加载到数据库」) and when saved; Studio's changes are pulled in batches, never at each save. A remote server always goes by command. (huangyiirene, 2026-12-25: 「实际需求是我用 pnpm dev 启动一个开发项目，创建了软件包后，本地的文件可以自动更新？」)
4. **More types**, each by its gate: forms, pages, dashboards, reports, flows; permission sets last, with their own confirmation.

Later decisions: folding `installModes` into the key, a refusal at boot, becoming managed, widening the check.

## Known limits

- A boot is not checked. `os start` on a database that holds the base, with that id as code, refused nothing and served a mix of code and stored rows (measured; no raw record kept). `os serve` does not judge a stack it reads directly with `strict: false`.
- With several replicas declared on the Redis cluster driver, the create and patch doors answer `409 MULTI_REPLICA_PACKAGE_CHANGE_REFUSED`.
- A host with only the `@objectstack/hono` catch-all door refuses `?force=` and answers `DELETE` with `405`: a removed file's item and a refused push's drafts stay there.
- A draft left by an interrupted run or a refused discard, whose file is edited again, stops every push until someone discards or publishes it.

## Not known

- Translations: 19.0.0's export did not carry them. `main`'s writes them as `translations` bundles (`packages/runtime/src/package-export-content.ts`); not run. Reading: one round trip.
- Whether a pull of a Studio-made item, with no file to merge into, can leave out what the server added. Reading: one Studio-made object against its hand-written twin.
- Whether the writer, built for `os migrate meta --write`, takes an environment's change. Reading: the walk's three edits and one reorder, put through the writer over a D2 layout.
- A list view: one container per object in the file, one item per view in the database. Reading: one container against its items.
- The order inside D5's draft batch. Reading: a dropped field with the view that named it; two new objects that look each other up.
