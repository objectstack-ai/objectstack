# ADR-0171: A package declares itself syncable; `os pull` and `os push` sync it with its files

**Status**: Accepted — implemented (2027-01-02). Proposed 2026-12-27, and accepted by the maintainer's approval and merge of PR #45639 (`034679924`, 2026-12-28). Built: `os pull` in PR #46508 (`19c2b87fb`), `os push` in PR #46529 (`80cbdadb4`), `os sync` in PR #47833 (`fcc41da7d`), and a Save in Studio that puts both together in PR #48264 (`60458d950`). Evidence: `packages/cli/src/commands/sync.ts` + `packages/cli/src/sync/sync-command-47779.test.ts`, `packages/cli/src/sync/pull.ts` + `packages/cli/src/sync/pull-46467.test.ts`, `packages/cli/src/sync/push.ts` + `packages/cli/src/sync/push-46467.test.ts`. Stage 3 was built as `os sync`, not as an automatic sync, and the types that stage 4 names are all synced: the dated addenda say so. Where the text above an addendum and the addendum differ, the addendum is what the commands do.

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

ADR-0131, ADR-0008 and ADR-0087 carry a dated note on this, each at its place (2027-01-02, card #48432).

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

## Addendum (2026-12-30, card 47030): what the commands and the batch door do now

A dated note. It adds to D2 to D7 and to stage 4, and rewrites none of them. It says what `main` holds at `137d96065`. Where a line above says something else, that line is the record as proposed, and this note is what the commands and the door do.

zhuangjianguo, as cards #47009, #47038 and #47136 record the words:

- 2026-12-29 12:55Z: 「草稿处理更细：现在有任何草稿，推送都会停下；改成只拦有冲突的那一项，也能避免极少数情况下 Studio 刚保存的修改被覆盖」
- 2026-12-29 14:30Z: 「sync 软件包中不能包含 hook action 这种脚本吗？这是开发的基本需求。」
- 2026-12-29 15:05Z, on the card 「是否让可同步的软件包支持钩子和动作脚本?」, the option 「支持,两个 PR 都做」, which reads 「先做脚本文本，再做 logic/ 里的函数，写法和普通应用一样；ADR-0171 的改动另请你批准。」
- 2026-12-30 03:11Z, on a question before a push of permission sets (card #47136): 「在界面上改也是一样的风险啊」

### D2: the types a package holds now

- The list of record is `packages/cli/src/sync/synced-types.ts#SYNCED_TYPES`, with `packages/spec/src/kernel/syncable-package.ts#SYNCABLE_PACKAGE_METADATA_TYPES` beside it: objects, hooks, flows, actions, list views, datasets, reports, dashboards, pages, apps, permission sets, positions and translations. Each has a folder and a file ending as D2's four have, one definition per file, and each entered by D2's round-trip gate. An item of any other type still stops both commands.
- Hooks and actions (PR #47045, `cd6575590`): `hooks/NAME.hook.ts` and `actions/NAME.action.ts`. The script is text in `body` (`language: 'js'`, `source`, `capabilities`), so the file stays data. D2's "Refused: ... code" stands for a definition file: a call, a constant, a spread or computed text is refused there as before. A hook's `object` and an action's `objectName` name objects of the package. A script written or changed in Studio comes back with a pull as any other change does.
- Pages and flows (PR #47203, `dab0d32aa`): `pages/NAME.page.ts` and `flows/NAME.flow.ts`. The code of an `html` or `react` page is text in its `source`. A flow may hold no `script` step, also inside a step that holds other steps: such a step calls a function of the server's own code, which a synced package does not have. Both commands refuse it at file and line. The objects that a flow's steps name are not checked: they may be the platform's or another package's.
- Permission sets and positions (PR #47213, `137d96065`): `permissions/NAME.permission.ts` and `positions/NAME.position.ts`. The files hold the definitions only. Who holds a set or a position is data of the server, and no command reads or writes it. A set gives rights on objects of its package and of the platform; `'*'` and another package's object are refused. Which sets a position names is not checked by the commands.
- `os generate TYPE NAME --package ID` writes a file into a syncable package, with its export line and its entry in `index.ts`, and keeps it only when the package then passes the check of a push (PR #47182, `c8d0e4ca1`; `packages/cli/src/sync/generate-into.ts`). A project that is one syncable package with no `objectstack.config.ts` needs no `--package`.

### D2, D3, D6 and D7: functions in the logic folder

PR #47056 (`b7eda01f8`).

- D2 gains a folder that is not data: `packages/ID/logic/`. A hook or an action file may import a named function from it and name it in `handler`, with `capabilities` beside it. That is the only name a definition file may use, and its only import besides `@objectstack/spec`. A definition holds a `body` or a `handler`, never both. An action inside an object's file cannot name a function.
- `os push` checks the types of those functions and bundles each, with what it imports from `logic/`, into one script, as `os build` does for an app (`packages/cli/src/utils/bundle-handlers.ts`). A type error stops the push. The server stores the script as text in `body`, so it holds no other form than D2's.
- D3's "nothing loads it as code" stands. The commands read `logic/` as text and for its types, and run none of it. They still refuse while the project's config imports a file under `packages/ID/`.
- D3's one check is put to the stored form, the definition with the script made of it, in both commands.
- D6 gains an exception. A pull writes every setting beside such a script and never the script, and it writes or deletes no file in `logic/`. A script that changed on the server is named, its text is saved under `.objectstack/sync/`, and the command exits 1. The next push puts the function's script back.
- The stored script opens with one comment line that names its function and file (`packages/spec/src/data/bundled-script.ts`). A function name and a path in `logic/` hold letters, digits, `_`, `-`, `.` and `$` only, and the line is always one line. Studio shows such a script locked, with that file beside it, and a person can unlock it ("Edit here anyway"). The line is text that anyone who may write a script can write, so nothing treats it as proof of where a script came from.
- D7's state gains the source maps of what this machine pushed, under `.objectstack/sync/body-maps/`. `os locate` reads them.

### D3: os validate judges a syncable package's files

PR #47145 (`f440ccfa5`).

- D3 says that `os build`, `os validate` and the server hold no rule of D1 and D2. That is no longer so for `os validate`. It puts every package under `packages/` that declares `syncable: true` through the check that `os push` makes before it looks at a server, names what is wrong by file and line, and exits 1 (`packages/cli/src/sync/session.ts#judgeSyncablePackages`). It needs no server and no key.
- `os build` and the server still hold none. The stack schema's refusal of a config that declares `syncable: true` stands as D3 has it.

### D4: which server, and whose key

PR #47145 (`f440ccfa5`); `packages/cli/src/sync/target.ts#syncTarget`.

- D4 says that the server and the key are resolved as `os package install` does. Now both commands go to the first of these: the server that `--url` or `OS_RUNTIME_URL` names; the server the project keeps; the one that `os environments use-runtime` remembers; the one of `os login`; `http://localhost:3000`.
- A project keeps the server of its first sync in `.objectstack/sync/server.json`, the address and no key. Naming another server for one run does not move it.
- The key is `--token` or `OS_RUNTIME_TOKEN`, else the one that `use-runtime` remembers, else the sign-in of `os login`. Neither of the last two is sent to any server but its own.

### D5: the batch names its drafts, each with its versions

PR #47029 (`40cbb80ff`), card #47009.

- `POST /api/v1/packages/:id/publish-drafts` reads an optional `items` list (`packages/spec/src/api/protocol.zod.ts#PublishPackageDraftsRequestSchema`). An entry is a `type` and a `name`, with an optional `draftVersion` and `parentVersion`, the two pins of the per-item publish. `parentVersion: null` says that nothing is published under that name.
- With the list, the named drafts alone are published, still all or nothing and as one commit. The package's other drafts stay pending, and a named item that needs one of them is refused. A named item with no draft, or a pin that does not hold, refuses the whole batch with `outcome: 'refused'`. A list that is empty, malformed or names an item twice answers `400`. Without the list the door publishes every pending draft, as before.
- Step 1 now: a draft is still taken as the push's own only when its body equals the file's. Another draft stops the push only when it is of an item the push changes or deletes. A draft of any other item stays a draft, and the command names it beside its plan.
- Step 4 now: the reread still stops the push when a published item of the package moved. Of the drafts it looks only at those of the items the push changes or deletes. The batch then names every item the push saved, with the version of its draft and the published version it replaces, `null` for a new item.
- The last line of D5, "The batch door takes no version pins", no longer describes a push. The server judges both pins with the write, so a change saved after step 4's read refuses the batch: it is not lost, and not published with the push. Step 5 follows as written.
- A server older than this door does not read `items` and publishes every draft. The command then names the drafts that went live unasked.

### D5 and D7: two bodies are compared by what they mean

PR #47182 (`c8d0e4ca1`); `packages/cli/src/sync/stored-form.ts`.

- D7 says that an item whose served body equals what the file would send is in sync. A server does not keep every body as it was sent: it fills in the defaults of an action, turns `requiresFeature` into `visible`, spells a filter's `operator` its own way, and adds `requires` to an HTML page. So both commands take two bodies for the same when the schema of their type reads the same out of both. A body that the schema refuses is compared as it stands.
- A pull writes what changed in the words the file already has, and leaves out a default that the file leaves out.

### D5: what the plan of a push says, and what the server may refuse

- A script of a hook or an action that is new or changed, what it may use (`capabilities`), and whether it runs as the system, which an action's script always does. A formula that is new or changed. For a hook that runs as the system, the objects and events it moved from and to (PR #47045; PR #47097, `c12ec0541`; `packages/cli/src/sync/scripts.ts`).
- The code of a `react` page that is new or changed, which runs in the browser of everyone who opens the page, and a flow that runs as the system. Such a flow is named without the object it starts on, which is not checked (PR #47203).
- What a permission set or a position gives and takes: rights object by object, each capability by its name, and the fields, tabs and row-level policies that differ. A set with `isDefault: true` is named as proposed for every member, which an administrator accepts in Setup. A position's `renamedFrom` is named as the move of its holders (PR #47213; `packages/cli/src/sync/access.ts`).
- Before it asks for a yes, a push of scripts reads `GET /meta/types`, whose `hook` and `action` entries say `runsAuthoredBodies`, and names the scripts that the server stores and will not run (PR #47107, `3bc66f37d`). A push of flows reads the discovery document and names the flows that a server without automation stores and will not run. Neither stops the push.
- Step 6 for a permission set or a position: the server refuses the delete while somebody holds it. The push names it, the publish stands, and the next push tries again.

### D6: an item that a pull leaves on the server

A pull that leaves an item unpulled because the check would refuse it, a flow that got a `script` step in Studio among them, now says that a push stops as long as it is there, and that the item is to be changed in Studio or moved to another package (PR #47213; `packages/cli/src/commands/pull.ts`).

### Stage 4: no confirmation of its own for permission sets

- Stage 4 says "permission sets last, with their own confirmation". The second half is taken back on the maintainer's word of 2026-12-30 03:11Z, quoted above from card #47136. A push of permission sets and positions is confirmed as any other push is: D4's question, which `--yes` answers. Whoever pushes needs `manage_metadata`, as in Studio.
- Of stage 4's list, pages, dashboards, reports, flows and permission sets have entered. Forms have not. Hooks, actions, datasets and positions entered without being on it.

### Known limits, and what is not established

- A server older than PR #47107 does not say whether it has authored scripts switched off (`OS_DISABLE_AUTHORED_HOOKS`, `OS_DISABLE_AUTHORED_ACTIONS`). The command then says nothing, and a script it sends may be stored and never run.
- No server says whether it shows `react` pages, so a push cannot tell.
- Not established: what a server does with a package's position that is saved under a built-in name, such as `everyone`. A push saves it through the door Studio uses, so it changes nothing there.

## Addendum (2026-12-31, card 47502): a flow with script steps syncs

A dated note. It adds to D2 and to the addendum of 2026-12-30, and rewrites neither. It says what `main` holds at `6df145f85`. Where a line above says something else, that line is the record as it was written, and this note is what the commands do.

zhuangjianguo, as card #47502 records the words: 「流程里的脚本步骤要支持同步」

### D2: a script step that carries its script

The addendum of 2026-12-30 says, under "D2: the types a package holds now", that a flow may hold no `script` step, because such a step calls a function of the server's own code. That was the only form a `script` step had. It has two more now, and a flow whose `script` steps all have one of them is synced.

- PR #47363 (`ff843bd9d`): a `script` step may carry its script as text in `config.body` (`language: 'js'`, `source`, `capabilities`), in the shape of a hook's or an action's body. The server runs it in the sandbox that runs those (`packages/runtime/src/sandbox/flow-script-runner.ts`). The script reads the values of the step's `inputs` and returns a value. It computes only: `capabilities` may name `log` and `crypto.uuid` and nothing else (`FLOW_SCRIPT_CAPABILITIES`, `packages/spec/src/automation/schemaless-node-config.zod.ts`), and the records are read and written by the flow's other steps. A step has a `body` or a `function`, never both and never neither.
- The scripts of flows have a switch of their own, `OS_DISABLE_AUTHORED_FLOW_SCRIPTS=1`. Neither `OS_DISABLE_AUTHORED_HOOKS` nor `OS_DISABLE_AUTHORED_ACTIONS` covers a flow. The text of such a script is served to people who may author metadata, as that of a hook or an action is, and everyone else is served the flow without it (`packages/metadata-core/src/handler-source-read.ts`).
- PR #47443 (`aeebc97e9`): `os push` and `os pull` carry such a step in one of two forms. Its file holds the script as text in `config.body`, so the file stays data, and a script changed in Studio comes back with a pull as any other change does. Or its `config` names a function of the package's `logic/` in `handler`, with `capabilities` beside it. The CLI then bundles the function and checks its types as it does for a hook and an action, and sends the script as `config.body`, so the server holds no other form. What the addendum of 2026-12-30 says of functions in the logic folder, under D2, D3, D6 and D7, holds for a step too: a `body` or a `handler` and never both, one comment line that names the function and its file, and a pull that never writes the script or a file in `logic/`. The argument of such a function is typed `FlowScriptContext` (`@objectstack/spec/automation`).
- A step that names a `function` of the server's own code is still refused, for the reason D2 gives for code: a synced package has none on the server. Both commands name the step by file and line, also inside a step that holds other steps (`packages/cli/src/sync/package-source.ts`, `packages/cli/src/sync/flow-steps.ts`). A pull leaves a flow that got such a step in Studio on the server and names it, as the note on D6 says.

### D5: what the plan of a push says

The plan names each step whose script is new or changed and what it may use, as it does for a hook and an action (`packages/cli/src/sync/scripts.ts`). On a server that has the scripts of flows switched off, the push names the flows whose scripts are stored and will not run, and does not stop.

### Not established

A server older than PR #47363 knows no `config.body` on a `script` step. What such a server does with a pushed flow that has one was not measured.

## Addendum (2027-01-01, card 47592): forms sync

A dated note. It adds to D2, to D5 and to the addendum of 2026-12-30, and rewrites none of them. It says what `main` holds at `b81fad2e2`. Where a line above says something else, that line is the record as it was written, and this note is what the commands do.

### D2: forms are a type a package holds

PR #47575 (`c66163068`).

- The list of record, `packages/cli/src/sync/synced-types.ts#SYNCED_TYPES` with `packages/spec/src/kernel/syncable-package.ts#SYNCABLE_PACKAGE_METADATA_TYPES` beside it, gains forms. The list that the addendum of 2026-12-30 gives under "D2: the types a package holds now" is one type short of it. Its line under "Stage 4", "Forms have not", held until this change: of stage 4's list, forms have entered too.
- A form's file is `forms/OBJECT.KEY.form.ts`, a typed constant (`UI.Form`), one definition per file. The form is named `OBJECT.KEY`, and so is its file. Its `object` names an object of the package; another name is refused at its file and line, as for a hook.
- A form that Studio made in such a package no longer stops both commands.

### D5: what the plan of a push says

A form with a public address is open to anyone who has the address, without signing in. The plan names each such address that the push opens, and each that takes no more submissions because its form was switched off, moved or deleted (`packages/cli/src/sync/scripts.ts#addressNote`). The server refuses a push that gives the address of one form to another in one step.

## Addendum (2027-01-02, card 47794): os sync, and no automatic sync in os dev

A dated note. It adds to D4, D5, D7, stage 3 and Known limits, and to the addendum of 2026-12-30, and rewrites none of them. It says what `main` holds at `60458d950`. Where a line above says something else, that line is the record as it was written, and this note is what the commands do.

zhuangjianguo, as two comments on #45433 record the words:

- 2027-01-01 10:31Z (comment 8279219534), on the card 「同意改为由 AI 自己运行 os sync 来同步，并开始开发吗？」, the option 「同意，按 5 个 PR 开发」.
- 2027-01-02 02:37Z (comment 8297156995): 「同意」, to the statement that a Save in Studio puts two versions together in production too, and between two people.

### D4: a third command, its server and its key

PR #47833 (`fcc41da7d`); `packages/cli/src/commands/sync.ts#Sync`.

- `os sync [ID]` does what `os pull` and then `os push` do, for one package or for every syncable package of the project. It pulls all of them, in the order of their ids, then pushes each after the packages that its `dependencies` name.
- It sends nothing, for any package, while a pull leaves something to settle. It says what, and exits 1.
- When a file or the server changes while it runs, it starts over. After three rounds it stops.
- The order of servers in the addendum of 2026-12-30 has one more entry: the project's own server, which `os dev` runs, at the port it has now. It stands after the server the project keeps and before the one that `use-runtime` remembers (`packages/cli/src/sync/target.ts#syncTarget`). A kept server that is the project's own counts as this entry, and the commands stop while it does not run. The last entry, `http://localhost:3000`, now needs a passed key.
- At a loopback address, with no key passed and none stored, or a stored one that the server refuses, the commands sign in for the run as the administrator that a development server seeded (`packages/cli/src/sync/server.ts#SyncServer.signIn`). The server itself names that account, in development only and while its password is unchanged.
- One sync command runs at a time in a project (`packages/cli/src/sync/lock.ts#lockProject`). The lock knows a command by its process number on this machine, so it does not hold between a container and its host.
- A sync of several packages is not all or nothing: each package is published on its own.

### D5 step 7: an object without records needs no flag

PR #47833, and PR #48095 (`ebbac0cc6`, card #48092).

- A `409 DESTRUCTIVE_CHANGE` and a deleted object still wait for `--allow-data-loss TYPE/NAME`, except for an object that holds no record: its save then goes again with `?force=true`, or it is deleted, without the flag (`packages/cli/src/sync/push.ts#saveDraft`, `packages/cli/src/commands/push.ts#pushPackage`).
- That counts only when it is certain (`packages/cli/src/sync/server.ts#SyncServer.hasNoRecords`). This key sees every record of the object, and there is none. And no entry of the environment's recycle bin holds a row of the object: a line deleted with its document lies in the document's entry.
- What cannot be told counts as a record, and the flag is asked for: a server that keeps organizations apart, a bin that this key is not shown, an entry that cannot be read, more than 2,000 entries.
- A push asks again right before it publishes and before it deletes an object (`packages/cli/src/sync/push.ts#sendPush`). With a record there by then, the push is refused, or the object stays and the push exits 1. A record that somebody adds between that last look and the write still gets no question: only the server could look and write in one step. Of a deleted object such a record stays in the table, where nothing shows it any more. Where a field was dropped, the record stays and its value of that field is no longer shown.

### D7: a push that was cut off, another database, no record

- PR #47775 (`86adf71bd`). Before it sends, a push writes down what it sends, in `ID.unfinished` beside the record (`packages/cli/src/sync/state.ts#UnfinishedPush`). The next command reads it (`packages/cli/src/sync/session.ts#lastSync`): when the server holds all of it, the push went through and is recorded. Otherwise the next push takes its drafts over, or takes back those that the files no longer ask for. So the known limit on a draft left by an interrupted run no longer holds on that machine.
- PR #47775, card #47747. A record names the newest entry of the server's metadata history at its sync (`packages/cli/src/sync/server.ts#SyncServer.newestEntry`). A server without that entry has another database behind the address, or an older copy, and the record does not count there. That is told only where the key may read the history (`studio.access`): without it no entry is written down, and another database behind the same address passes for changes made on the server.
- PR #48065 (`457cef1ac`). Where no record is, or git changed the files since the last sync, the commands work out the base (`packages/cli/src/sync/starting-point.ts#startingPoint`): the newest version that the commits of a file and the server's metadata history both hold. Where neither history tells, both sides count as changed. Where git took a file back behind a change made in Studio, `os sync` sends nothing and names the places.
- So D7's "With no state" line keeps its first sentence. Its stop until `--replace` is now for two cases (`packages/cli/src/sync/state.ts#noCommonSync`). One: no record is on this machine, and the key may not read the history, which takes `studio.access` (`packages/metadata-core/src/objects/sys-metadata-history.object.ts#SysMetadataHistoryObject`). Two: the record is of another database.
- D7 says that a pull merges with `git merge-file`. Since PR #47296 (`e272ab270`), where git finds a conflict though no value was changed on both sides, a pull merges by value (`packages/metadata-core/src/merge-values.ts#mergeValues`, called in `packages/cli/src/sync/pull.ts#mergeFolders`). Git's marks are left where both sides changed one value or the order of one list, where one side removed a part or changed its kind (its `type`, for one) and the other changed it, and where the merged values cannot be written back into the file.
- Only what changed is read, where the key may read the list of stored versions: an item whose version the record holds is not read again (`packages/cli/src/sync/server.ts#SyncServer.items`). Where it may not, every item is read (`#SyncServer.versions`).
- Three limits (PR #48065). The history does not say that a person chose an old value again, so an edit that sets a value the server had before, committed before the first sync on a machine, can be taken for that older version. The server keeps no history of the manifest: the oldest committed one stands for it. When git takes files back, only a change that a person made in Studio is asked about: what an `os push` had sent is taken back without a question.

### D5 step 1 and D7: a Save in Studio puts both together

PR #48264 (`60458d950`, card #48188).

- A Save in Studio, or in an app's design mode, of an item that changed on the server since it was opened puts the two together by the rules that a pull merges by, and says what came in (`ui/packages/app-shell/src/views/metadata-admin/liveMerge.ts#putTogether`, `ui/packages/app-shell/src/views/runtime-metadata-persistence.ts#saveInPlace`, `ui/packages/app-shell/src/layout/designModeObjectSave.ts#saveObjectChange`).
- Where both changed the same place, it asks the person which side counts, before anything is written (`ui/packages/app-shell/src/views/metadata-admin/LiveClashDialog.tsx#LiveClashDialog`). So D7's "Nobody is asked anything in Studio" stays true of a pull, and a person is asked at their own Save.
- A draft of an item that a push changes stops that push (D5 step 1, addendum of 2026-12-30). A person who goes on editing instead of answering leaves no such draft.
- Where the two together contradict each other, the server refuses the Save as it refuses any such item.
- It holds on every server, in production too, and between two people.
- Not covered: an item whose draft was pending when it was opened, an installed app's customization, and Setup's own pages of permission sets and positions. Nor the menu in an app's design mode: the person's edits are replayed on the stored menu, entry by entry, and nobody is asked (`ui/packages/app-shell/src/layout/designModeMenuSave.ts`). Nor a name typed in another language than the item's own, where the package stores a translation of that name: it is kept as that translation, and the one saved last counts (`ui/packages/app-shell/src/views/ownItemTexts.ts#textsAsSaved`).

### Stage 3: an AI agent runs the command

- No automatic sync is built, and `os dev` stays as it is (`packages/cli/src/commands/dev.ts`). An AI agent runs `os sync` before it changes the files of a syncable package, and again when it is done. The project template tells it so (`packages/create-objectstack/src/templates/AGENTS.md`). Stage 3 says "built only if it makes the developer's experience better", and that is how the maintainer chose.
- PR #48125 (`3d54f134e`, card #48074). On a server in development, a page that is open in a browser takes up what was published without a reload, and input that is not saved stays (`ui/apps/console/src/components/MetadataHmrReloader.tsx#MetadataHmrReloader`). The server says so on the stream `/api/v1/dev/metadata-events`, with a `reload` event whose `reason` is `published` (`packages/metadata/src/routes/hmr-routes.ts#broadcastPublishedChanges`). In production there is no stream (`#isDevMetadataEndpointEnabled`).
- All five parts are on `main`.
- Comment 8279219534 gives the reasons. It also records that a background sync is decided on after the command has been in use.
