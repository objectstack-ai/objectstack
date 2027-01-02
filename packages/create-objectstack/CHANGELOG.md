# create-objectstack

## 19.2.0

### Patch Changes

- 73d7588: fix(create-objectstack, example-starter): the Starter app no longer lists the platform's tasks and notes, and is named as a sample
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: a developer who runs `npm create objectstack` and opens the Console, and an organization that installs the Starter from the marketplace.
  
  - **Menu.** Tasks and Notes stood in the workbench's menu and a second time in the Starter app's. The Starter now lists its own companies, contacts, articles and overview; tasks and notes stay in the workbench.
  - **Name.** The app, its package and its two permission sets read **Sample: Companies & Knowledge** (示例：客户与知识库) in place of **Starter** (入门应用), in all eleven languages. The template is still chosen as `starter`, and no API name changes.
  - An existing project is not changed: its files were copied when it was made.
- 7596981: fix(create-objectstack): the scaffolder calls the folder it makes a project, says why a namespace was shortened, and the Blank project's first commands leave no warning
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: a developer who runs `npm create objectstack`.
  
  - **Wording.** The help text, the heading, the summary line, the success line and the project's README say "project" where they said "environment". A script that waits for `Environment created!` should wait for `Project created!`.
  - **Shortened namespace.** A name whose namespace is over the limit, such as `nu-interactive`, now prints one line under `Namespace` with the limit and the remedy: a shorter project name is kept whole. The namespace itself is unchanged.
  - **Blank project.** The README's first block and the closing summary add `objectstack generate view` as the third command, so `objectstack validate` prints no warning after them.
- a33b9f4: docs(create-objectstack): the scaffolded README says where the project's name is changed and translated
  
  A new project is listed in Setup and Studio under the name made from its folder, the same in every language, so it reads in English in a Chinese console. The README of a Starter or Blank project now names the two places that hold it: `manifest.name` in `objectstack.config.ts`, and the `packages` entry of each translation file.
  
  Clause-②: no
  Metadata-protocol: none
- fcc41da: feat(cli): `os sync` keeps the syncable packages of a project and a running server in step
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `os sync [ID]` brings what was changed on the server into the files, then sends what was changed in the files and publishes it, for every syncable package of the project, in the order of their `dependencies`. It sends nothing while a package lacks something that the server holds, and each stop says what to do. Before this change that took `os pull` and `os push` for each package, in the right order.
  
  `os pull` and `os push` get what it needs too:
  
  - With `os dev` running in the project they need no address and no sign-in. They find the server at the port it listens on, and sign in as the administrator it seeded, for the time of the run. Before this change a first push went to port 3000, whoever had that, and a new development database refused the sign-in of the last one.
  - When no server is known and none runs in the project, they stop and say so instead of going to `http://localhost:3000`. With a key in `--token` or `OS_RUNTIME_TOKEN` they still go there.
  - An object with no records, and with none in its recycle bin, loses a field, or goes, without `--allow-data-loss`.
  - An app or a dashboard whose `requiredPermissions` the caller does not hold is refused by name, with what it asks for. Before this change the publish ended in "You do not have permission to perform this action" each time.
  - One sync command runs in a project at a time, and a second one waits for it.
  - `os pull` lists the files it changed, and no longer names the drafts that an own push left when it was cut off.
  
  A new project tells its agent in `AGENTS.md` to run `os sync` before it changes a syncable package and again when it is done.
- 457cef1: feat(cli): a new clone syncs where the last one left off, and files that git took back undo nothing unasked
  
  Clause-②: no
  Metadata-protocol: none
  
  `os sync`, `os pull` and `os push` compare the versions that git has of a package's files with the versions that were live on the server, which its metadata history holds. For each value, the newest version that both of them had is what the two sides had in common.
  
  - On a machine with no record of a sync, such as a new clone, a git worktree or the machine of a new AI session, a change made in Studio comes into the files and a change of the files is sent. Before this change the first command stopped as soon as the two sides differed, and only `--replace` went on. It still stops so for a key that may not read the history, which takes `studio.access`.
  - When git took files back to an older version, by another branch or by `git checkout -- PATH`, `os sync` no longer undoes what people changed in Studio since. It lists these changes and stops: `os pull` brings them into the files again, and `os push` undoes them on the server and says so.
  - A commit that another machine synced is no change here, and an edit on top of it is sent without a conflict.
  - Only the items that changed since the last sync are read.
  - Conflict marks hold only what both sides changed. What one side alone changed beside it is merged.
  - A field that both sides added, in two places of an object, is in the file once. Before this change the file could hold it twice, with no mark.
- ecfb37d: fix(create-objectstack): a new app's docker-compose.yml lets people sign in at the server's own address, and keeps uploaded files when the container is replaced
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: whoever runs an app made with `npm create objectstack` from its `docker-compose.yml`, and the people who use it.
  
  - **Address.** The file now asks for `OS_BASE_URL` in `.env`, the address people open, and `docker compose up` stops with a message when it is missing. Before, signing in anywhere but `http://localhost:8080` was refused.
  - **Uploaded files.** They are kept in a new volume, `appdata`, and the `Dockerfile` creates its directory so that the image's user can write to it. Before, they were lost whenever the container was replaced.
  - **An existing project is not changed**: its files were copied when it was made, and its next update still loses the uploaded files. Copy them out first with `docker compose stop app` and `docker compose cp app:/srv/app/.objectstack ./appdata-copy`, then follow "A project created before its compose file had both" in the [self-hosting guide](https://objectstack.ai/docs/deployment/self-hosting#a-project-created-before-its-compose-file-had-both).

## 19.1.0

### Patch Changes

- 0fff1bb: feat(console): Setup › Public forms says where each form's submissions go, with a link to the routing recipe
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A submission to a public form arrives with no owner and tells nobody unless the object's automation routes it, and the page never said so. Each row now carries a 提交后 / After submit line: the assignment rules the evaluator runs on the form's object (a package's declared rules minus those the activation ledger switches off, plus the organization's own Setup › Assignment Rules records), and the running flows started by the record's creation that send a `notify` (as `GET /automation/_status` reports them, never by the definition's status alone). It reads 「无分配规则 · 无提醒流程」 when there are none, names them otherwise, and links the recipe ("Queues and assignment rules → Tell the person who received it") while either half is missing. A failed read says 「无法读取」, never "none", and leaves the rest of the page working. Seven `publicFormsSetup.afterSubmit*` keys in every pack. The blank template's README gains "Route form submissions to an owner".
- 20b5b67: feat(create-objectstack): the blank template wires a `src/forms` barrel, so `objectstack generate form` reaches the stack
  
  Clause-②: no
  Metadata-protocol: none
  
  A project made by `npm create objectstack` now ships an empty `src/forms/index.ts`, and its `objectstack.config.ts` hands that barrel to the stack's `forms` key, as it does for every directory `objectstack generate` writes into. A form written by `objectstack generate form` is part of the stack with no edit to the config. An existing project adds the same two lines by hand: `import * as forms from './src/forms/index.js';` and `forms: exportsOf(forms),`.
- 9ed2a28: fix(create-objectstack): scaffolding into a folder that already holds source leaves that source untouched
  
  Clause-②: no
  Metadata-protocol: none
  
  `create-objectstack` run in a directory that already had files under `src/` moved its template's identity onto the project across every `.ts` file there, the person's own included: a `biz_` name (the Starter) or a `blank_` name (the Blank) in their code was renamed to the new project's namespace, and a `com.example.starter` or `com.example.blank` package key was renamed too. The identity move now reads and rewrites only the files the scaffold itself wrote; every other file stays byte-identical, and its stale-name check no longer reads them either.
- 94fee2c: fix(create-objectstack): the generated project's language comments describe the menu the Console really shows
  
  Clause-②: no
  Metadata-protocol: none
  
  A project made by `npm create objectstack` said, in `objectstack.config.ts` and in `src/translations/index.ts`, that the Console's language menu offers only the languages listed in `i18n.supportedLocales`. It does not: the menu offers every platform language. The listed ones are the app's own languages, the ones its translations cover; pick any other and the Console's own text follows it while the app's content shows in `defaultLocale`, and the menu marks that language `*`. Both comments now say so. Only comments change; the generated code and its behaviour are the same. Existing projects need nothing.
- 8d0e61f: feat(cli): `os generate` and `os init` write their metadata under PascalCase names, exported by name, the way the starter's own files are
  
  Clause-②: no
  Metadata-protocol: none
  
  In a new project, the files `os generate` writes now look like the ones the project started with. `os generate object ticket` declares `export const Ticket` and adds `export { Ticket } from './ticket.object.js';` to `src/objects/index.ts`, next to the starter's `export { Company } …`. Every generator follows the same rule, the PascalCase of the name plus the kind: `TicketViews`, `ResolveTicketAction`, `TicketChangedFlow`, `TicketBoardDashboard`, `HelpdeskApp`, `TriageSkill`, `PriorityPicklist`, `TicketAgentPermissionSet`, `TicketStatsDataset`, `TicketIntakeForm`. A generated file has no default export any more, so `import { Ticket } from './objects'` is the one way to use it, as with the starter's files. `os init` and the Blank template write their starter object, list view and app the same way (`MyAppItem`, `MyAppItemViews`, `MainApp`).
  
  Files you generated before are not touched and keep working. Only a file generated from now on has the new shape: if your own code imported a generated file's default export, import its named export instead (`import Ticket from './ticket.object'` becomes `import { Ticket } from './ticket.object.js'`).
  
  `os generate view class` and other names that are reserved words were refused, because the index line would have bound a name no one can import. A PascalCase name is never a reserved word, so they now generate (`ClassViews`). `os generate object field` and `os generate object object_schema` are refused instead, because the object's name would clash with the `Field` or `ObjectSchema` it imports; pick another name, such as `field_def`.
- f390025: fix(scaffold): a new project type-checks under NodeNext module resolution
  
  Clause-②: no
  Metadata-protocol: none
  
  A project made by `npm create objectstack` (the Starter or `-t blank`) or by `objectstack init` (every template) now passes `tsc --noEmit` when you move its `tsconfig.json` to `"module": "NodeNext"` and `"moduleResolution": "NodeNext"`, the resolution plain Node ESM uses. It still passes under the `bundler` resolution the scaffolded `tsconfig.json` declares.
  
  Before, a fresh Starter failed with 19 errors under NodeNext, every one in a file the scaffolder wrote: `objectstack.config.ts` imported each `src/` directory as a directory (`./src/objects`), and the starter test imported without file extensions (`./objectstack.config`). NodeNext refuses both. `objectstack init` wrote the same shapes into its config, its starter test, its starter app and its barrels.
  
  Every relative import the two scaffolders write now names the file with a `.js` extension: `./src/objects/index.js`, `./objectstack.config.js`, `./main.app.js`, the shape the `src/` barrels already used. When `objectstack generate` reports that a new file is not wired into the config, the import line it prints to paste is in the same shape (`import * as views from './src/views/index.js';`).
  
  Existing projects are not changed. To make one type-check under NodeNext, add `/index.js` to each directory import in `objectstack.config.ts` and `.js` to each extensionless relative import. Both spellings keep working under `bundler`. Nothing to migrate.
- 05fd5b7: feat(plugin-security)!: a permission set given to a person directly must state its end date and its reason
  
  Clause-②: yes (narrowing) — widened: three new exports of `@objectstack/core` (`ACCOUNT_CREATION_GRANT`, `markAccountCreationGrant`, `isAccountCreationGrantFor`); narrowed: the `sys_user_permission_set` write doors
  Metadata-protocol: semantic
  Skills-docs: follow-up #42755
  
  <!-- adr-0087: registered direct-grant-end-date-and-reason-required -->
  
  **BREAKING** accept-set narrowing of the `sys_user_permission_set` write doors, for a write by a person, an integration or a flow that runs as a user. No switch restores the old behaviour.
  
  A permission set given to a person directly is an exception to what their positions give. Setup's dialog already asked for an end date and a reason, but the server accepted a grant with neither. Now:
  
  - **Creating a grant** with no `valid_until` or no `reason` answers `400 VALIDATION_FAILED` with `required` at each one missing, in the caller's language, and nothing is stored. The answer is the same at the data API, `createMany`, `/batch`, both import doors, a flow and MCP.
  - **Updating a grant** is refused when it clears either value. An update that moves the grant to another user or another permission set is judged as a new grant.
  
  Unchanged: ending a grant early (`valid_until` set to now), any other edit of a grant stored earlier with no end date or no reason, system writes (seed data, the platform's own reconcilers), and the permission sets a new account starts with in Create User and Add SSO users.
  
  What to change: send `valid_until` and `reason` with every grant your scripts, flows and integrations create. For access with no end date, give the person a position whose `permissionSets` name the set.
  
  The last-administrator guard's refusal now says how to leave a platform administrator with no end date: create another user with the `admin_full_access` set, or declare a platform owner in `OS_PLATFORM_OWNER_EMAIL`.
  
  The refusal for a window that ends before it starts no longer advises leaving Valid Until empty; it says Valid From may be empty for a grant that starts at once.
  
  `@objectstack/core` exports `ACCOUNT_CREATION_GRANT`, `markAccountCreationGrant` and `isAccountCreationGrantFor`, the server-side mark the two account-creation routes set on their own write. A request cannot set it.
  
  The scenario runner (`@objectstack/scenarios`) now sends both values when it gives a persona its permission set.
- 9b3055e: feat(create-objectstack): a Blank project ships no app of its own
  
  Clause-②: no
  Metadata-protocol: none
  
  A project made with `npm create objectstack` → **Blank** (`-t blank`) now starts empty: no app and no objects. It used to ship one app, "Workspace" (`src/apps/main.app.ts`), whose menu held only the platform's Tasks and Notes. Those are already in the Workbench, the app every environment has, so the Console showed two entries with nearly the same name and the second added nothing.
  
  The Console lists an object once an app lists it, so the closing summary and the project's README name the two commands, in this order: `objectstack generate object NAME`, then `objectstack generate app NAME --object OBJECT`. The project's `app.test.ts` now checks that the running project serves exactly the objects and the app `src/` holds, and shows its name in each of its languages. It stays green as you add your own.
  
  The Starter template is unchanged, and so is every project already created: its files are yours, and its app keeps working. To remove the "Workspace" app from an existing Blank project:
  
  1. Delete `src/apps/main.app.ts` and its export line in `src/apps/index.ts`.
  2. Delete the `apps` entry in each file of `src/translations/`.
  3. Replace `app.test.ts`: its one case reads that app's menu. Create a new Blank project in another directory (`npm create objectstack@latest scratch -- --template blank --skip-install`) and copy its `app.test.ts` over yours. The file names no project, so it needs no edit.
  4. Run `pnpm validate` and `pnpm test`.
- 0788da4: feat(create-objectstack): a new project builds and tests on Node 24
  
  Clause-②: no
  Metadata-protocol: none
  
  The `Dockerfile` of a generated project starts from `node:24-slim`, and its CI workflow runs on Node 24. The official image `ghcr.io/objectstack-ai/objectstack` moves to Node 24 with the same release. Node 24 is supported until April 2028; security support for Node 22 ends in April 2027.
  
  An existing project does not have to change. `engines` still accepts Node 22 and later, and the platform's test suite still runs on Node 22 every night. To move, change `node:22-slim` to `node:24-slim` in the `Dockerfile` and `node-version` to `24` in the CI workflow.
- 6585ef3: fix(create-objectstack): a project made with `create-objectstack@next` no longer names a runtime image that does not exist
  
  Clause-②: no
  Metadata-protocol: none
  
  The daily `next` snapshot is published to npm only, with no runtime image. The scaffolder still wrote the snapshot's version into the `FROM` line of the new project's `Dockerfile`, so `docker build` failed. It now leaves that line at `latest` for a snapshot, and both the closing message and the comment above the line say that a snapshot has no image. Stable versions and release candidates are pinned as before.
  
  A project already made from a snapshot: move its `@objectstack/*` packages to a released version, and change the tag in `FROM ghcr.io/objectstack-ai/objectstack:<version>` to the same version.

## 19.0.0

### Minor Changes

- 6ffa816: feat(create-objectstack): the blank scaffold lists no connector plugins until the app declares a connector
  
  Clause-②: no
  Metadata-protocol: none
  
  A new project's `objectstack.config.ts` no longer lists `ConnectorRestPlugin`, `ConnectorOpenApiPlugin` and `ConnectorMcpPlugin`, and its `package.json` no longer depends on the three connector packages. A plugin is code, so an app that lists any plugin installs managed only. The scaffold's own plugin list therefore kept every AI-built app from installing as an unmanaged copy, such as a marketplace trial.
  
  To use a connector, install its provider package and add it to `plugins:`, for example `plugins: [new ConnectorRestPlugin()]`. The template's README and the comment in `objectstack.config.ts` show how. The install contract is unchanged: a stack that lists plugins still validates for managed install only.

### Patch Changes

- c0053a1: Clause-②: no
  Metadata-protocol: none
  
  The Starter's every-member permission set (`biz_member`, `isDefault`: read, add and edit companies, contacts and help articles) is now part of the Starter app itself (`examples/app-starter`), not something only `npm create objectstack` adds. An environment that installs the Starter as a package — a hosted ObjectOS system installing it from the marketplace — now gets the set too, so a colleague the owner invites opens the companies and contacts instead of being told they do not exist. A project made by `npm create objectstack` gets the same two permission sets as before; its `src/security/index.ts` now carries the Starter's copyright line.
- afbd903: feat(skills): a process skill for running a metadata-app project
  
  Clause-②: no
  Metadata-protocol: none
  
  The skills catalog gains `objectstack-project`. The domain skills teach how to write each kind of metadata; this one teaches how a change moves through an app project: whether it belongs in the app or the platform, what to write at each stage, what the app tests itself (with `bootStack` from `@objectstack/verify`) and what `os validate`, `os lint` and `os verify` already check, how a platform defect is handled without a workaround, how a change is described for customers, and how to bump `@objectstack/*` and carry customer data across an upgrade with a backfill. Steps that matter only to an app shipped to customers are marked, and the light path is the default.
  
  A project that already syncs its skills gets the new one on its next `npx skills@1.7.2 experimental_sync --agent <runtime> --copy -y` after bumping `@objectstack/skills`.
  
  `npm create objectstack` projects now:
  
  - point `AGENTS.md` at `objectstack-project` in place of its hand-written skill table, which listed nine of the catalog's skills;
  - carry a three-line `.github/pull_request_template.md`: what a user can do now, how it was checked, which docs changed.
  
  Existing projects are not changed.
- 0188989: feat(scaffold): new projects run their tests in CI
  
  Clause-②: no
  Metadata-protocol: none
  
  `npm create objectstack` projects now run `pnpm test` in `.github/workflows/ci.yml`, after `validate`, `lint` and `typecheck`, so the starter `note.test.ts` and every test you add run on each push.
  
  `os init -t app` and `os init -t empty` now declare a `test` script (`vitest run`), list `vitest` in `devDependencies`, and ship one starter test (`app.test.ts`, `project.test.ts`) that reads the project's definition, so the same CI workflow passes on a project made either way. To test what the engine does with a record, add `@objectstack/verify` and boot the stack with `bootStack`; the `objectstack-project` skill shows how.
  
  Existing projects are not changed. To take the CI step, add `- run: pnpm test` after `- run: pnpm typecheck` in your `ci.yml`; a project with no `test` script adds vitest and the script first.
- 54ea3c8: feat(scaffold): new projects start with companies and contacts, with the platform's tasks and notes in the menu
  
  Clause-②: no
  Metadata-protocol: none
  
  `npm create objectstack` no longer ships the sample `note` object, whose name clashed with the platform's own notes. A new project now starts with the companies and contacts of the platform's Starter app, as source it owns: `src/objects/company.object.ts` and `contact.object.ts`, a grid and a board for each in `src/views/`, and a menu in `src/apps/main.app.ts` listing Companies, Contacts, Tasks and Notes. Tasks and Notes are the platform's `sys_task` and `sys_note`: the project declares no copy of them, so a task or a note never changes who may see the record it is about. The starter test is now `starter.test.ts`, and it boots the project and checks that a company needs a name, that a contact belongs to a company, and that the menu carries the four entries.
  
  Scaffolding now moves every quoted name under the template's namespace onto the project's, references included: a lookup's target, a related list, a view's object and a menu entry move with the object they name (`blank_company` becomes `my_app_company` everywhere). Before, only `name: '…'` literals moved. A literal that is not a whole namespaced name (a platform object, a navigation id, a longer string) is left alone.
  
  The closing summary prints what the project starts with, and the README's "What this project starts with" section says how to reshape or remove companies and contacts.
  
  Existing projects are not changed.
- 65d9617: feat(example-starter, create-objectstack): help articles in the Starter app and the blank template
  
  Clause-②: no
  Metadata-protocol: none
  
  The Starter app and the project `npm create objectstack` scaffolds now start with help articles: an Article object (`biz_article` in the Starter, `<namespace>_article` in a new project) with a title, a Markdown body, a category (How-to, FAQ, Reference) and a status (Draft by default, Published), a grid of every article, an Articles entry in the menu between Contacts and Tasks, and four sample articles of generic office help (setting up a laptop, a Wi-Fi and printing FAQ, a meeting rooms reference, and a draft on sharing files). Each sample body opens with the article's title as a `#` heading, then one `##` section per topic. The Starter labels the articles in English and Simplified Chinese; a new project's labels are the English ones in its source. A new project also gains `src/data/`, the sample rows seeded on each boot, listed by name in `data` in `objectstack.config.ts`. Neither app declares a knowledge source.
- 27bfd02: feat(create-objectstack): the blank template's help articles are a knowledge source, served only where an embedder is configured
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: a developer who scaffolds a project with `npm create objectstack`.
  
  - **New file `src/knowledge/articles.knowledge-source.ts`**, listed in `knowledgeSources` in `objectstack.config.ts`. It indexes the body of each published help article, one passage per `##` section, with the article's category kept beside each passage. Drafts are not indexed. It names no store, so the deployment's own store holds the index, and the stack does not add `requires: ['knowledge']`.
  - **With no embedder configured** (a fresh project, `pnpm dev`, `pnpm test`) the source is held: nothing is indexed or sent anywhere, and AI clients connected to the app's MCP server are offered no `search_knowledge` tool.
  - **To enable search on a self-hosted deployment**, save an embedder provider in Settings under AI, Embedder, and restart the server. The body of every published article is then sent to that provider. The README's "Search the help articles" section says how.
  - `starter.test.ts` gains two cases: with no embedder the boot prints no warning about knowledge and MCP lists no `search_knowledge`; with a small test embedder each published section is found by search.
  - To remove the help articles, also delete `src/knowledge/articles.knowledge-source.ts` and its `knowledgeSources` entry; the README's removal steps say so.
- 75108ea: fix(create-objectstack, example-starter): the scaffold summary and the descriptions name the help articles
  
  Clause-②: no
  Metadata-protocol: none
  
  `npm create objectstack` now lists the help articles in the "Your project starts with:" block it prints after creating a project: an Articles line beside Companies and Contacts, pointing at `src/objects/` and `src/views/` and at the sample articles in `src/data/`. The `Template: blank — …` line it prints first, the template table and the "What you get" tree in this package's README (the tree now lists `article.object.ts` and the `src/data/` seed), the blank template's description in `objectstack.config.ts` and in `objectstack.manifest.json`, and the Starter's package description (in English and in Simplified Chinese), its app description (in English and in Simplified Chinese) and its `package.json` description now read companies, contacts and help articles, with tasks and notes from the platform in the menu. A scaffolded project still drops the template's description from its own files.
- 25e8931: feat(create-objectstack): a new project starts in all 11 platform languages, with a translation file per language
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: anyone who creates a project with `npm create objectstack` and works, or ships to users, in a language other than English.
  
  - **`src/translations/` holds one file per platform language** — `en`, `zh-Hans`, `zh-Hant`, `es`, `ar`, `fr`, `pt-BR`, `ru`, `de`, `ja`, `ko` — and `objectstack.config.ts` lists them in `i18n.supportedLocales`, written out, so the Console's language menu offers all eleven. The companies, contacts and help articles are translated as in the platform's Starter app; a fresh project passes `objectstack i18n check --strict` at 100% in every language.
  - **`pnpm i18n:check`** (`objectstack i18n check --strict`) is a new package script, the release-time check for labels a language still lacks; `objectstack generate` writes English only. It is not added to the project's CI. The README's new "Languages" section says how to ship fewer languages.
  - **Scaffolding moves the translations with the project's identity**: an unquoted key under the template's namespace (`blank_company:`) moves to the project's namespace like a quoted name does, and the package entry (`packages: { 'com.example.blank': { name } }`) takes the project's package id and name. Scaffolding fails loudly if either is left behind.
- a630b68: fix(create-objectstack, example-starter): the app a new project starts with is named Starter (入门应用), the same name as the platform's starter app
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: a developer who runs `npm create objectstack` and opens the Console, and an organization that installs the platform's starter app.
  
  - **Before:** the project's one app read **Main** (主应用, Haupt-App, Principal …) on the Workbench home and in the app switcher, while the same app installed from the platform's starter package read **Starter** (起步应用). One app had two names.
  - **Now:** both read **Starter** in English and **入门应用** in Simplified Chinese, with matching wording in the other nine languages, and both carry the same description. The starter's own labels change too in Chinese and in several other languages, to shorter words that fit under a Workbench tile. A test holds the two equal, so they cannot drift again.
  - A new project's app is named `NAMESPACE_starter_app` (was `NAMESPACE_main_app`); `os init` writes the same name. The file stays `src/apps/main.app.ts`. Projects already scaffolded keep their own files: nothing in an existing project changes.
  - The starter package keeps its id and its app keeps the name `biz_app`. An environment that already installed it shows the new label once it upgrades the package.
- a370bb0: fix(create-objectstack): a new project lets an invited member open its companies, contacts and articles, and ships the Starter's export set
  
  Clause-②: no
  Metadata-protocol: none
  
  - The Starter template (`npm create objectstack`, the default answer) now ships two permission sets, `src/security/member.permission.ts` and the staff set in `src/security/permission-sets.ts`, exported from `src/security/index.ts` the way `objectstack generate permission` adds a set. (The `blank` template is an empty app and ships neither.) The member set, marked `isDefault: true`, grants read, create and edit on the template's companies, contacts and help articles, and is bound to every signed-in member when the app boots. Before, a colleague the owner invited held no grant on them: the menu showed only Tasks and Notes, and the list answered `PERMISSION_DENIED`.
  - The staff set is the platform Starter app's export set (read and export on the same three objects). Nobody holds it until an administrator grants it in Setup, the owner included: no built-in set grants export, and a set every member holds may not carry it. Before, the owner had to author such a set in Studio to see Export on a list.
  - Both sets are labelled in every language the template ships, so `pnpm i18n:check` reports nothing new.
  - `objectstack generate object` now says which permission set must grant the new object: it names the stack's `isDefault` set and prints the entry to add to its `objects` (it never edits the set), lists the stack's other sets when none is `isDefault`, and names `objectstack generate permission` when the stack has no set. Nothing is printed when a set already grants the object.
  - An existing project is not changed. To get the same grants, copy `src/security/member.permission.ts` and `src/security/permission-sets.ts` from a new Starter project, rename their object names to your namespace, and add both files' export lines to `src/security/index.ts`.
- df21404: feat(create-objectstack): a new project asks which languages it uses, and generates only those
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: someone running `npm create objectstack`.
  
  - **Before:** every new project carried all eleven platform languages with English as the default, so an owner who adds a field maintained ten translations or deleted languages by hand.
  - **Now:** on a terminal the scaffolder asks which languages the project uses, suggesting the system language; only those translation files are generated, `i18n.supportedLocales` lists them and the first is `i18n.defaultLocale`. When the default is not English, `i18n.sourceLocale: 'en'` records that the objects' own labels are written in English. `--locale zh-Hans,en` answers without asking, and `--locale all` keeps every language.
  - **Unchanged:** a run that is not on a terminal (a script, CI, a pipe) and passes no `--locale` gets every language with English as the default, as before.
- 16031ad: feat(create-objectstack): a new project starts from the Starter app or blank, and `-t blank` is now empty
  
  Clause-②: no
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) only the scaffolder's `--template blank` answer changes which files a new project starts with; no authorable metadata key, accepted value, stored row, export or type changes, and an existing project is not touched -->
  
  **BREAKING** for a script that runs `npm create objectstack -- -t blank` (or `--template blank`) and expects the companies, contacts and help articles: it now gets an empty app.
  
  Who sees it: someone running `npm create objectstack`, and any script that passes `-t blank`.
  
  - **Before:** there was one template, `blank`, and it scaffolded companies, contacts and help articles from a hand-kept copy of the platform's Starter app, which a parity test held to the example package.
  - **Now:** on a terminal the scaffolder asks how the project starts: **Starter app (recommended)** or **Blank**. `starter` is the platform's Starter app as source, generated at build time from `examples/app-starter` itself (its `src/` laid over the project shell, its names moved onto the project's namespace and package id), with the member permission set a project adds, sample companies and contacts, and the Overview dashboard; the hand-kept copy and its parity test are gone. `blank` is an empty app with the platform's tasks and notes in its menu and every `src/` directory an empty barrel. The README, the "Your project starts with" summary and the project's test follow the choice. `--template starter|blank` answers without asking.
  - **Changed meaning:** `-t blank` (and `--template blank`) used to scaffold the companies, contacts and help articles; it now scaffolds the empty app. A script that wants the previous project passes `-t starter`, or names no template.
  - **Unchanged:** a run that is not on a terminal (a script, CI, a pipe) and passes no `--template` gets the Starter's companies, contacts and help articles, as it did before.
- 6d69bf1: fix(cli): `os dev` and `os start` keep audit, activity and notifications in the project database
  
  Clause-②: no (a behaviour change of the dev default, stated FROM/TO in the changeset; whether it is a declared narrowing is the contract review's call, as ruling 7535247132 says)
  Metadata-protocol: none
  
  **FROM:** `os dev` on a file-backed SQLite database wrote the audit log, the activity feed, notifications and the other lifecycle-classed system objects into a second file, `<db>.telemetry.<ext>`, while `os serve` and `os start` wrote them into the database itself. A project moved from `os dev` to `os start` on one database file stopped showing the history written under dev, and `os audit verify` read the rows sealed under dev as `missing`.
  
  **TO:** every boot writes them into the database itself. No boot creates `<db>.telemetry.<ext>`.
  
  - An existing `<db>.telemetry.<ext>` is merged back once. A boot (`os dev`, `os serve`, `os start`) with no `OS_TELEMETRY_DB` copies its rows into the database before the server starts, prints one line that names the file, and no longer reads it. A row the database already holds is skipped; a later boot copies nothing twice and does not restore a row retention has deleted since. The file is left on disk, never deleted or renamed: delete it when you no longer need it.
  - If the merge cannot complete, nothing is written and the boot stops with one sentence that names the file. `OS_TELEMETRY_DB=<that file>` keeps using the file as it is.
  - `OS_TELEMETRY_DB` is unchanged. `OS_TELEMETRY_DB=<path>` keeps those objects in a separate SQLite file at that path, in every mode; `0`, `false` or `off` never does. A boot with it set merges nothing.
  - `os db clean` still reclaims an existing `<db>.telemetry.<ext>`, and the development ownership upgrade still copies it into its backup directory.
  - `os migrate plan` / `apply` and `os migrate organization-ownership` open a `telemetry` database only under `OS_TELEMETRY_DB=<path>`; `--dev` no longer adds one.
  - Audit seal (ADR-0154): a merged row keeps its id and columns, so rows sealed under `os dev` verify `unmodified` after the merge. A row the old file held unsealed, in a window the database's own sealer has already passed, is a late row: within seven days the sealer seals it as `late`; an older one reads `late` and unsealed, and `os audit verify` exits 1 on it.
  
  What to do: nothing for a new project. For a project that has a `<db>.telemetry.<ext>` file, start it once and read the boot line. To keep the two-file layout instead, set `OS_TELEMETRY_DB` to that file before that boot.
  
  The scaffold README and the audit plugin README now say where these rows live. ADR-0057 §3.6 carries the amendment.
- edccee9: Clause-②: no
  Metadata-protocol: none
  
  A new project now boots with the approvals service. The blank `create-objectstack` template and `os init -t app` add `'approvals'` to `requires`, so a fresh project's Workbench reads 首页 · 审批 · 任务 · 备忘 and 审批 opens the approvals inbox, as on a hosted environment. On a stack without the approvals service, the Workbench home no longer draws its 待审批 column or counts approvals in its greeting: it follows the Workbench menu, which drops 审批 there.

## 18.6.0

No changes in this release.

## 18.5.0

No changes in this release.

## 18.4.0

### Patch Changes

- 1c53783: feat(cli,create-objectstack): `os build` says when the local dev database holds Studio customizations the artifact leaves behind; the starter's `AGENTS.md` and README say a Studio change lives in the database and name `os package export`
  
  Clause-②: yes (widening) — the exported CompileCommand gains a protected reportsLocalCustomizations flag (default false); nothing removed or narrowed
  Metadata-protocol: none
  
  - **`@objectstack/cli`: `os build`** ends, on its text face, with one notice when the SQLite database `os dev` opens for the project (the same resolution, over the project's development `.env*` files) holds items of a `<base>.custom` package: how many, in which pair, the database file, and that `os package export` takes them out while `os dev` runs. A change saved in Studio is such an item (ADR-0146 D2), never part of `src/`, so neither the artifact nor the starter's `Dockerfile` carries it. The read is local and read-only; a database that is not a local SQLite file is not probed and prints nothing, and a file that cannot be read is said to be unchecked, never empty. `os compile`, which `os dev` runs on every boot and rebuild, and `os build --json` print nothing new.
  - **`create-objectstack`: the generated `AGENTS.md` and the blank starter's README** say that Studio saves into the environment's database as an item of `<package id>.custom`, that `build` and the `Dockerfile` leave it behind, that app changes are made in `src/`, and how a customization moves as a package (`os login`, `os package export`, then `os package install` on the deployment, in the numbered order).
- 959c26b: feat(cli,create-objectstack): a new project has a wired place for permission sets and datasets, `os g permission` / `os g dataset` write them, and the generated AGENTS.md names the package manager the project was created with
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`create-objectstack`: the blank starter ships `src/security/index.ts` and `src/datasets/index.ts`**, empty barrels already handed to the stack's `permissions` and `datasets` keys in `objectstack.config.ts`, like the eight directories it wired before. A permission set or a dataset exported from them is loaded and counted by `validate` with no edit to the config. The generated `AGENTS.md` lists both directories.
  - **`@objectstack/cli`: `os g permission NAME [--object OBJECT]`** writes `src/security/NAME.permission.ts`, a `definePermissionSet` granting read, create and edit (no delete) on the object `--object` names, or the stack's only object, with `readScope: 'own'` declared. **`os g dataset NAME [--object OBJECT]`** writes `src/datasets/NAME.dataset.ts`, a `defineDataset` over that object with a `record_count` measure, grouped by the record's title field when it has one. `defineDataset` types the literal, so it needs no `as const`. Both pass `os validate`, `os build` and `os lint` with no finding on a fresh project. `os init` wires both directories too.
  - **`create-objectstack`: the generated `AGENTS.md` (and `.github/copilot-instructions.md`) says `pnpm run validate` in a project created with pnpm**, and `npm run …` in one created with npm, the same package manager the install line and "Next steps" name. It used to say `npm run` in every project.
- a98e5cd: Clause-②: no
  Metadata-protocol: none
  
  The blank template now says its `note` object is a sample: the generated README gains a "The sample `note` object" section with the steps to delete or replace it, and `src/objects/note.object.ts` opens with a comment saying the same. A developer no longer finds a `note` object in their app, over REST or in an MCP client's object list, without anything telling them it came from the scaffold.
- 2fbddd4: fix(cli,rest)!: `os package install` names its server and credential `-u/--url` and `-t/--token`, like `os package export`; the `/meta` read gate's permission refusal is localized
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no key of any schema, export or stored row changes: a command-line option of one CLI command is renamed, which no metadata, artifact or database row records, so there is nothing for `objectstack migrate meta` to rewrite; the rename is for the person or script typing the command -->
  
  **BREAKING** for a script that runs `os package install` with `-r` or `--runtime`. The option is renamed with no alias, so the old spelling is refused as an unknown flag. Write `-u` / `--url` in its place:
  
  - FROM `os package install -r <url>` / `os package install --runtime <url>` TO `os package install -u <url>` / `os package install --url <url>`.
  
  The value, its default (`http://localhost:3000`) and its environment variable (`OS_RUNTIME_URL`) are unchanged. A script that sets only `OS_RUNTIME_URL` needs no change.
  
  `os package install` also takes `-t` / `--token` (environment variable `OS_RUNTIME_TOKEN`, new): a token the target runtime issued, sent as `Authorization: Bearer`, instead of signing in with `--email` / `--password`. Passing both is refused before any request. These are the spellings `os package export` and the other server-talking commands use.
  
  The scaffold's `AGENTS.md` and blank template README now spell the install command with `--url`.
  
  `@objectstack/rest`: an app, a dashboard or a list view a signed-in caller may not open is still refused `403 PERMISSION_DENIED`, and the sentence is now the operation catalog's `permission_denied` in the caller's locale, the sentence plugin-security's object refusals already use. Opening the Setup app without access in a Chinese console read `You do not have permission to open the 'com.objectstack.setup' app.`; it now reads 「您没有执行此操作的权限，如需访问请联系管理员。」. The sentence no longer carries the item's API name. A deployment's `errors.permission_denied` translation overrides it on the REST door, as it does for those refusals.
- 780c6c3: feat(cli): `os deploy` — one command from a local checkout to your ObjectOS Cloud environment; installs pick the organization's only environment, keep it across `os cloud login`, and refuse before any write when none resolves
  
  Clause-②: no
  Metadata-protocol: none
  
  **`os deploy`** (new). With no flags it builds the app (the same compile `os build` runs), publishes it as `<manifest.version>-dev.<YYYYMMDDHHMMSS>` (a UTC semver pre-release, so deploying again never needs a version bump and never collides with an existing version), installs exactly that version into your organization's environment, and waits until the environment serves it (it reads the control plane's served-version report for the package and, since an environment rebuilds only when it gets a request, sends the environment one on every poll). A failed local build prints its errors and exits 1 having published nothing; a build the environment reports as failed prints the environment's reason and exits 1. Flags only for the uncommon case: `--env <id>` when your account reaches several environments, `--no-wait`, `--wait-timeout <seconds>` (default 600: a failing build is reported only after three failed rounds in a row). Against a control plane that does not yet report which version an environment serves, the command says so and does not claim the version is live.
  
  **`os package publish --install`** keeps its meaning (a release version, the manifest's own), and now resolves its environment like `os deploy`: `--env` / `$OS_ENVIRONMENT_ID`, then the environment `os environments switch` recorded for this control plane, then the organization's only environment, asked of the control plane and printed. With none, several, or an unreadable list it exits 1 **before registering the package or publishing anything**, naming how to pass one. It used to print "Skipping auto-install", publish anyway and exit 0.
  
  **`os cloud login`** no longer drops the active environment: re-logging in to the same control plane as the same account keeps `activeEnvironmentId` in `~/.objectstack/cloud.json`. A different control plane or a different account still starts without one.
  
  **`os dev`** offers the deploy on a key once the local server is up: press `d` to run `os deploy` in the same terminal; when not logged in to ObjectOS Cloud, the same key logs in first. There is no deploy on save. **`os build`** ends with the next step (`os deploy`), and bare `os` lists the everyday commands first. New projects from `create-objectstack` (and `os init`'s app template) ship `npm run deploy`.
- 468e0c1: feat(spec)!: one marketplace taxonomy — business functions, industries, a solution type and a maturity flag replace the single `category` (#30904)
  
  Clause-②: yes (narrowing) — new facet keys and `maturity` widen; `category` retired and refused by name narrows; a contract review runs before the queue
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered marketplace-category-retired -->
  
  **BREAKING** for a package source, publish request or listing that still writes `category`.
  
  - **`@objectstack/spec`.** The marketplace taxonomy is defined once, in `@objectstack/spec/marketplace` (`taxonomy.zod.ts`): `businessFunctions` (1-3 distinct values, the primary one first: `sales`, `marketing`, `customer_service`, `finance`, `hr`, `supply_chain`, `administration`, `project`, `legal`, `it`, `collaboration`), `industries` (up to 3, optional; absent means cross-industry), `solutionType` (`app` | `template` | `connector`; absent means `app`) and `maturity` (`beta` | `stable`; absent means `stable`), on `PackageSchema`, `CreatePackageRequestSchema`, `UpdatePackageRequestSchema`, `TemplateManifestSchema` (`objectstack.manifest.json`) and `MarketplaceListingSchema`, where `businessFunctions` is required. A search filters by `businessFunctions` / `industries` / `solutionTypes` / `maturity` and reads one facet count list per facet. `explainSolutionTypeContradiction` is the publish cross-check (a `template` needs the `unmanaged` install mode, a `connector` a declared connector) and `LEGACY_CATEGORY_MAPPING` says what every old category value becomes.
  - **Retired.** `category` on all six schemas, and `MarketplaceSearchResponse.facets.categories`, are `retiredKey()` tombstones: `tsc` refuses them and a parse refuses them with the prescription. `MarketplaceCategorySchema` / `MarketplaceCategory` and `PackageCategorySchema` / `PackageCategory` are removed. `RETIRED_KEYS_BY_MAJOR[18]` lists the six keys, `RETIRED_DEFS_BY_MAJOR[18]` both defs, and the upgrade guide carries the semantic entry `marketplace-category-retired`. No ADR-0087 conversion: none of these shapes is a stack collection member, so `os migrate meta` has nothing to rewrite; a runtime boot never reads them.
  - **`@objectstack/cli`.** `os package publish` refuses a `category` in `objectstack.manifest.json`, or the now-hidden `--category` flag, before any network call, naming the facets for the value it held. It judges each facet with the spec's schema, checks a declared `solutionType` against the built artifact, and sends the facets as `business_functions`, `industries`, `solution_type` and `maturity`; an absent facet is not sent.
  - **`create-objectstack`.** The blank template no longer ships `category: "starter"`, which every project scaffolded from it inherited and which the hosted publish route refused.
  
  **The remedy.** FROM `"category": "<value>"` TO the facets: delete `category` and declare `businessFunctions` (and, where they apply, `industries` and `solutionType`) in `objectstack.manifest.json`. `os package publish` prints the mapping for the value you had — for example `"finance"` → `"businessFunctions": ["finance"], "solutionType": "app"` — and `LEGACY_CATEGORY_MAPPING` lists them all. A `"starter"` copied from the blank template is simply deleted. A TypeScript caller that imported `MarketplaceCategorySchema` or `PackageCategorySchema` uses `MarketplaceBusinessFunctionSchema` and `MarketplaceSolutionTypeSchema` instead.
- a1afbb9: feat(spec)!: retire five `objectstack.manifest.json` keys nothing read — `name`, `specVersion`, `skills`, `scaffold` and `visibility` (#31035)
  
  Clause-②: no (narrowing) — five authorable keys of `TemplateManifestSchema` become tombstones, and `os package publish` refuses the file's `visibility` by name
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered marketplace-template-manifest-inert-keys-retired -->
  
  **BREAKING** for an `objectstack.manifest.json` that still writes any of the five keys, and for `os package publish` run on a manifest that declares `visibility`.
  
  - **Retired (ADR-0049 enforce-or-remove).** `TemplateManifest.name`, `.specVersion`, `.skills`, `.scaffold` and `.visibility` are `retiredKey()` tombstones: `tsc` refuses them and a parse of `TemplateManifestSchema` refuses each with its prescription. None ever had an effect: no reader of the file's `name`, `specVersion`, `skills` or `scaffold` existed, and `os package publish` read `visibility` only to warn that it ignores it. `RETIRED_KEYS_BY_MAJOR[18]` lists the five keys and the upgrade guide carries the semantic entry `marketplace-template-manifest-inert-keys-retired`. No ADR-0087 conversion: this file is not a stack collection member, so `os migrate meta` has nothing to rewrite; a runtime boot never reads it. The publish request's own `visibility` (`CreatePackageRequestSchema`) is unchanged.
  - **Migration** — FROM → TO, in `objectstack.manifest.json`:
    - `name` → delete it. The project slug is `package.json` `name`; the published package id is `manifestId` (or the one `os package publish` derives from the compiled artifact).
    - `specVersion` → delete it. The protocol your package needs is `manifest.engines.protocol` in `objectstack.config.ts`; the spec release it builds against is its `@objectstack/spec` dependency.
    - `skills` → delete it. create-objectstack installs the whole skills catalog.
    - `scaffold` → delete it. Nothing prompted for `scaffold.variables` or ran `scaffold.postInstall`.
    - `visibility` → delete it and pass `os package publish --visibility <private|org|marketplace>`.
  - **`@objectstack/cli`.** `os package publish` refuses a manifest declaring `visibility` before any network call, naming `--visibility`. It names the other four in a warning for deletion and still publishes, because every project scaffolded from the blank template before this release carries them.
  - **`create-objectstack`.** The blank template's manifest drops the five keys it wrote (`name`, `specVersion`, `skills`, `scaffold`), and scaffolding strips every retired key (`category` and these five, one list pinned to the spec's registry rows) from the template's manifest instead of writing `name`, so a template authored before this release still scaffolds a manifest the schema accepts. The release version pass (`scripts/sync-template-versions.mjs`) no longer stamps `specVersion`.
  - **Not retired here:** `publisher` and `isStarter`. A first-party publish script sends both to the hosted packages route, so their fate is a maintainer decision.
- 150f740: feat(spec)!: retire `objectstack.manifest.json` `publisher` and `isStarter` — the platform decides both (#31035)
  
  Clause-②: no (narrowing) — two authorable keys of `TemplateManifestSchema` become tombstones, and `os package publish` refuses the file's `publisher` by name
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered marketplace-template-manifest-platform-decided-keys-retired -->
  
  **BREAKING** for an `objectstack.manifest.json` that still writes `publisher` or `isStarter`, and for `os package publish` run on a manifest that declares `publisher`.
  
  - **Retired (ADR-0049 enforce-or-remove).** `TemplateManifest.publisher` and `TemplateManifest.isStarter` are `retiredKey()` tombstones: `tsc` refuses them and a parse of `TemplateManifestSchema` refuses each with its prescription. Neither ever had an effect from this file: `publisher` is the trust tier that gates listing privileges, which the platform assigns from the publisher's credentials, and the platform honours a starter flag only on a first-party seed; `os package publish` never sent either. A trust claim does not belong in an author-editable file. `RETIRED_KEYS_BY_MAJOR[18]` lists both keys and the upgrade guide carries the semantic entry `marketplace-template-manifest-platform-decided-keys-retired`. No ADR-0087 conversion: this file is not a stack collection member, so `os migrate meta` has nothing to rewrite; a runtime boot never reads it. The publish request's own `publisher` and `isStarter` (`CreatePackageRequestSchema`) are unchanged.
  - **Migration** — FROM → TO, in `objectstack.manifest.json`:
    - `publisher` → delete it. The platform assigns a package's trust tier from the credentials it is published with.
    - `isStarter` → delete it. The platform decides which packages are starters; a first-party script that seeds one in service mode carries the flag itself, not in the manifest.
  - **`@objectstack/cli`.** `os package publish` refuses a manifest declaring `publisher` before any network call. It names `isStarter` in the deletion warning with `name`, `specVersion`, `skills` and `scaffold`, and still publishes, because every project scaffolded from the blank template before this release carries `isStarter: true`. Neither key is ever sent.
  - **`create-objectstack`.** The blank template's manifest drops `isStarter`, and scaffolding strips both keys (with the other retired ones) from a template's manifest, so a template authored before this release still scaffolds a manifest the schema accepts.
- 98583cd: fix(formula): the bare-reference and unbound-root refusals say the expression faults, not that it evaluates to null
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@objectstack/formula`.** In a `record`-scoped expression, a bare field name (`amount` where `record.amount` is meant) and a mistyped root (`pge.…` where the surface binds `page`) are unknown variables: the expression faults with `Unknown variable: NAME` and never reads the field. The `bare-reference` and `unbound-root` refusals used to say the name "resolves to nothing and the expression silently evaluates to null", which is true only of a formula field. They now say the expression faults, and `bare-reference` names three outcomes of that fault: a formula field reads null, an `error` validation rule refuses the write, an action's `visible` hides the action. `os validate`, `os build` and the `validate_expression` tool print the new sentences.
  - Codes and params are unchanged (`bare-reference` `{ name }`, `unbound-root` `{ name, roots, suggestion }`). What is refused, warned or passed is unchanged. Only the English `message` changed, so a consumer that matched the old text re-keys to the `code`.
  - **`create-objectstack`.** The scaffolded `AGENTS.md` no longer says a bare field reference "evaluates to `null`". It now says the predicate cannot be evaluated on any record, so an action whose `visible` reads it is hidden everywhere and an `error` validation rule that reads it refuses every write. Projects scaffolded earlier keep their copy until it is edited.
- 0eca80a: feat(create-objectstack): the blank starter ships an app and a list view, so a new project opens in the Console with its own data
  
  Clause-②: no
  Metadata-protocol: none
  
  A project made with `npm create objectstack` used to open the Console on the platform's own apps (Setup, Account) only: the sample `note` object was served over REST and MCP but no app listed it, and the README spent a section explaining that this was not a broken install. The blank template now ships `src/apps/main.app.ts` (an app named `Main` whose navigation opens the notes) and `src/views/note.view.ts` (the notes' list), the files `objectstack generate app main --object note` and `objectstack generate view note` write, with the object referenced as `Note.name` so the project's renamed namespace carries through. The README's Console section now says how to add another object or app, and the steps for deleting the sample object include the view and the app entry.
- 0dc84b0: fix(verify): a passing `os verify` run and a passing starter `pnpm test` no longer print the boot's INFO chatter, the `[Registry] …` lines or warnings about the harness's own secret
  
  Clause-②: no
  Metadata-protocol: none
  
  On the blank starter a passing `os verify` printed 626 lines before its verdict: 346 INFO records, 263 `[Registry] …` lines and four better-auth warnings that the harness's secret was short and low-entropy. A failing run still prints its failure: a boot that fails prints the kernel's ERROR record naming the plugin, and the error reaches the caller.
  
  - **`@objectstack/verify`**: `bootStack` boots at `warn` unless `OS_LOG_LEVEL` (or the legacy `LOG_LEVEL`) names another level, the default `objectstack serve` already uses. The ObjectQL registry's `[Registry] …` lines follow the same level unless `OS_REGISTRY_LOG` is set. To see the whole boot log, run with `OS_LOG_LEVEL=info` or `OS_LOG_LEVEL=debug`. The auth signing secret, when `authSecret` is not passed, is 32 random bytes held in the process's memory for its lifetime, instead of a fixed 25-character string; a restart in the same process over the same database file still accepts the sessions it issued.
  - **`create-objectstack`**: the starter's `vitest.config.ts` no longer sets `OS_REGISTRY_LOG`, because the booted stack is quiet by default; its comment names `OS_LOG_LEVEL=info pnpm test` for the whole boot log.
- 6930148: docs(create-objectstack, cli): the blank starter's README, `src/apps/main.app.ts` and the `src/apps/index.ts` that `os init` and the blank starter ship stop telling the author to generate a second app, which `objectstack generate app` refuses in an app package that already has one (ADR-0019 D3)
  
  Clause-②: no
  Metadata-protocol: none
  
  The starter ships one app, `src/apps/main.app.ts`, and a package whose manifest type is `app` holds at most one. Its README and the app file's comment now say what `os init`'s starter app already says: to put another object in the Console, add a navigation entry for it to that app (a `group` entry with children nests them) rather than a second app, and give it a list view with `objectstack generate view OBJECT`. Before, both suggested `objectstack generate app NAME --object OBJECT`, which exits 1 on the starter and writes nothing.
  
  The `src/apps/index.ts` barrel `os init` writes (every template) and the blank starter ships said `objectstack generate app NAME` writes one there. It now says a package whose manifest type is `app` holds at most one app: the generator writes it while there is none, and after that another object goes in as a navigation entry on that app, or the app is replaced. Every other barrel header is unchanged.

## 18.3.0

### Patch Changes

- 0f0b9f5: fix(create-objectstack): a project name npm would refuse is refused before anything is written, with the rule and a suggested name
  
  Clause-②: no
  Metadata-protocol: none
  
  `create-objectstack "My App!"` (or `MyApp`, or no argument inside a directory called `My App`) used to write that name verbatim into `package.json` and `objectstack.manifest.json`. `validate` and `build` passed, and the first refusal came from npm at `npm publish`.
  
  The resolved project name (the argument, or the current directory's name when there is none) is now checked against npm's rules for a new package name, using `validate-npm-package-name` (the module npm itself uses), before the first file is written. A refused name exits 1 and prints npm's reasons, the rule, and a suggested name (`My App!` and `MyApp` both suggest `my-app`). The name is never rewritten for you: re-run with the suggested name or one of your own. Names npm accepts, such as `my-app` and `@scope/my-app`, scaffold as before.
  
  `create-objectstack` gains one runtime dependency, `validate-npm-package-name`.
- a1ae469: fix(scaffold): a scaffolded namespace is at most 13 characters, so a fresh project from a long name validates with no `namespace-no-customization-pair` warning (#28992)
  
  Clause-②: no
  Metadata-protocol: none
  
  `npx create-objectstack` and `os init` derive `manifest.namespace` from the project name. They truncated it at 20 characters, the manifest grammar's limit, while a namespace longer than 13 has no paired customization namespace (ADR-0146 D3). So `qa-console-first-paint` scaffolded the namespace `qa_console_first_pai`, and the project's first `os validate` warned about it and about the object names it prefixes, none of which the author wrote.
  
  Both scaffolders now cap the namespace at `MAX_CUSTOMIZATION_BASE_NAMESPACE_LENGTH` (13): `qa-console-first-paint` gets `qa_console_fi`, and every object name and file the scaffold derives from the namespace follows it. A truncated namespace never ends in `_`. `os init` reads the constant from `@objectstack/spec/kernel`; `create-objectstack`, which does not depend on the spec at runtime, keeps its own copy, pinned equal to the spec constant by a test. Project names whose namespace already fit are scaffolded exactly as before.
- ad224b7: fix(create-objectstack)!: a scaffold into the current directory refuses, writing nothing, when a template file would overwrite one already there (#29134)
  
  Clause-②: no (narrowing) — `create-objectstack` with no name (or an empty one) in a current directory holding a file the template writes (`README.md`, `package.json`, …) refuses with exit 1 and leaves the directory untouched, where it overwrote those files and exited 0 before. Nothing is widened.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema, no export of a published entry and no stored shape changes: the scaffolder's command line refuses one more case before it writes, so there is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING** for a script that runs `create-objectstack` with no name inside a directory that already holds files the template writes.
  
  - **Before.** A named directory that was not empty was refused (`Directory already exists and is not empty`, exit 1), but the current directory was not checked at all: the template was copied over whatever was there, so an existing project's `README.md` and `package.json` were replaced without a word and the run exited 0.
  - **Now.** Before anything is written, the run compares the template's files with what the current directory holds. If any template file would replace an existing file (or a file stands where the template needs a directory), it refuses with exit 1, names each of those paths, and writes nothing.
  - **Unchanged.** A current directory that holds only files the template does not write (a `.git/`, a notes file) still scaffolds, and those files are left as they were; the closing summary still says the directory already had contents. An empty current directory and a named directory behave as before.
  
  **The remedy.** Move the named files aside and re-run, or scaffold into a new directory: `create-objectstack my-app`.
- 0a46a26: fix(create-objectstack): the scaffolded AGENTS.md lists only the `src/` directories the project's `objectstack.config.ts` loads
  
  Clause-②: no
  Metadata-protocol: none
  
  The "Project Structure" block of the `AGENTS.md` a new project gets named `src/reports/`, `src/agents/`, `src/i18n/` and `src/handlers/`, which the scaffolded `objectstack.config.ts` never imports, so metadata a coding agent wrote there was never loaded and `npm run validate` still passed. It left out `src/skills/` and `src/picklists/`, which the config does load. The block now lists exactly the eight wired directories (objects, views, actions, flows, dashboards, apps, skills, picklists) and says that a new `src/` directory is never loaded or validated until its barrel is imported in `objectstack.config.ts`. What the config loads is unchanged.
  
  An existing project keeps the `AGENTS.md` it was created with; to adopt the fix, edit its Project Structure block to match the directories its own `objectstack.config.ts` imports.

## 18.2.0

### Patch Changes

- dc6c7ee: fix(create-objectstack): the bundled blank template pins every `@objectstack/*` dependency at the exact release version
  
  Clause-②: no
  Metadata-protocol: none
  
  The `blank` template's committed `package.json` now lists each `@objectstack/*` package at the exact version of the `create-objectstack` release that ships it (`18.1.0`, a prerelease verbatim), instead of `^18.0.0`. A scaffolded project already received exact pins, because the scaffolder rewrites these entries at scaffold time; the template a reader opens in the tarball or on GitHub now says the same thing, which is what the v18 docs prescribe ("Pin exact versions").
  
  The template manifest's `specVersion` stays a range (`^18.0.0`): it names the `@objectstack/spec` line the template is authored against, not a build. The release-time version pass keeps both values current — the exact version in the dependencies, the major's range in `specVersion`.
  
  No action is needed in an existing project.
- 8061f33: chore(packages): publishing metadata — per-format types in `exports`, declared `sideEffects`, and a README for the 18 published packages without one
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a fresh `origin/main` build of all 73 published packages outside `ui/`, each staged as `npm pack` would ship it, with publint 0.3.25 and @arethetypeswrong/cli 0.18.5. Before: 73 of 73 packages carried at least one publint message and 48 carried an attw problem. After: 3 packages carry a publint message and 16 carry an attw problem, each remaining class needing a change this one deliberately does not make — an export-map shape change, or a dual-build fix in `@objectstack/core`.
  
  - **Types per module format.** On 38 manifests one `types` entry served both formats, so a TypeScript consumer importing the ESM build was handed the CJS declarations — every one of attw's 38 `FalseCJS`. Each `{types, import, require}` entry becomes `{import: {types, default}, require: {types, default}}` pointing at the declaration file the same tsup run already emits for that format. No subpath is added or removed, and no JavaScript target moves. `@objectstack/core` keeps its single `types` entry: its `.d.ts` and `.d.cts` declare the same classes with private members, so serving them per format gives a consumer that reaches `core` through both resolution modes two incompatible `ObjectKernel` types, which is `@objectstack/plugin-dev`'s declaration build (it awaits `import('@objectstack/objectql')` inside a CommonJS build). Its `FalseESM` therefore stays, measured and unfixed here.
  - **`sideEffects` on the 72 manifests that declared none**, read per package rather than set in bulk: `@objectstack/service-cluster-redis` registers its `redis` cluster driver at module load and `create-objectstack`'s bin reaches its program through a bare import, so both declare their entry files side-effectful; everything else is `false`.
  - **`publishConfig: { access: 'public' }`** on the 17 that had none, the value the other 56 already declare.
  - **`type`** on the 39 that shipped `.js` without declaring a format — every `.js` under their `dist/` was read first and is CommonJS, which is what the absent field already meant — **`engines.node >= 22.0.0`** on the 22 that had no `engines`, and **`repository.url`** as the full `git+https://` git URL on 71.
  - **A README for 18 published packages that had none**: one paragraph, the first import a reader writes, and a link to the package's docs page. They are the pages npm renders, and for these 18 npm rendered nothing.
- 40f5c6e: fix(metadata-core,service-cluster,create-objectstack): ESM-only subpaths declare their types under `import`
  
  Clause-②: no
  Metadata-protocol: none
  
  `@objectstack/metadata-core/testing`, `@objectstack/service-cluster/testing` and `create-objectstack/created-summary` are ESM-only, and now say so in their export maps: the subpath's `types` moved inside its `import` condition. `require()` of these subpaths already failed at runtime with `ERR_PACKAGE_PATH_NOT_EXPORTED`. Before this change, TypeScript under `node16`/`nodenext` resolved their declarations for a CommonJS caller anyway (attw `CJSResolvesToESM`). Now it resolves them for `import` only, which is what Node does. ESM callers, and every resolution mode that reads the `import` condition, see no change. Each package's README now says the subpath is ESM-only.
- 3b480e0: docs: TypeScript's legacy `node10` module resolution is unsupported for packages with subpath exports
  
  Clause-②: no
  Metadata-protocol: none
  
  These fifteen packages declare their entry points only through `exports`, including subpaths such as `@objectstack/spec/kernel`. TypeScript's legacy `node10` resolution (`moduleResolution: "node"`, the default when `module` is `commonjs`) ignores `exports`, so a project configured that way cannot resolve the types of any subpath import, while the root entry still appears to work. Each package's README now says so in one line, and the plugin development guide gains a "Module resolution" paragraph. No `exports` map changes and no `typesVersions` fallback is added.
  
  What to do: set `moduleResolution` to `node16`, `nodenext` or `bundler` in the consuming project's `tsconfig.json`.

## 18.1.0

### Patch Changes

- 80ec71d: fix(cli): retire the scaffold's five stale `peerDependencyRules` entries on the better-auth 1.7.12 pin
  
  Clause-②: no
  Metadata-protocol: none
  
  A project scaffolded by `objectstack init` or `npx create-objectstack` no longer carries a `peerDependencyRules.allowedVersions` block in its `pnpm-workspace.yaml`. All five entries suppressed peer mismatches that better-auth 1.7.12 no longer has: `better-auth` declares no `better-sqlite3` peer, and `@better-auth/core`, `@better-auth/oauth-provider`, `@better-auth/scim` and `@better-auth/sso` each peer `@better-auth/utils` as `^0.4.2 || ^0.5.0`, which the resolved 0.5.0 satisfies. `allowedVersions` only silences a report, so a scaffold resolves the same lockfile as before and its first `pnpm install` stays free of unmet-peer warnings. Projects scaffolded earlier can keep or delete the block; either way nothing changes.
- b6e8707: fix(cli,create-objectstack): new projects declare vitest `~4.1.12`, outside GHSA-qxg6-89mg-rqv8, and still install on npm 10
  
  Clause-②: no
  Metadata-protocol: none
  
  The vitest range every scaffold declares moves from `~4.0.0` to `~4.1.12`: the `create-objectstack` blank template, `os init -t plugin` and `os create plugin` (in `devDependencies`), and the npm `overrides` block that every standalone scaffold emits, `os init -t app` and `-t empty` included. `~4.0.0` resolved to vitest and `@vitest/mocker` 4.0.18, inside GHSA-qxg6-89mg-rqv8 (`@vitest/mocker` from 2.1.0-beta.7 up to the fix in 4.1.12), which has no 4.0.x fix. A new project now resolves vitest and `@vitest/mocker` 4.1.12 or a later 4.1.x patch, and `npm audit` of a fresh scaffold lists no vitest or `@vitest/*` advisory.
  
  npm 10, the npm Node 22 bundles, still installs every scaffold. The `overrides.vitest` entry, which equals `devDependencies.vitest`, is what makes that hold: it settles vitest 4.1.12's contradictory optional peer (`@vitest/browser-webdriverio`), which npm 10 otherwise crashes on with `Cannot read properties of null (reading 'edgesOut')`. Measured on npm 10.9.4, 10.9.9 and 11.21.1. pnpm ignores npm's `overrides` field.
  
  **An existing project made by an earlier `create-objectstack`, `os init` or `os create plugin`** keeps its own `~4.0.0`. To move it, set `overrides.vitest` to `~4.1.12` in `package.json`, and `devDependencies.vitest` too where the project declares it, then run `npm install`. npm refuses an override that differs from the direct dependency (`EOVERRIDE`), so the two move together.
- d0c56a2: fix(cli,create-objectstack): new projects override `uuid` below 12.0.0 to `^11.1.1`, so `npm audit` lists no GHSA-w5hq-g745-h8pq entry
  
  Clause-②: no
  Metadata-protocol: none
  
  `@objectstack/rest` depends on `exceljs ^4.4.0`, and exceljs 4.4.0, its newest release, depends on `uuid ^8.3.0`. GHSA-w5hq-g745-h8pq affects `uuid` below 11.1.1, so `npm audit` in a fresh npm-installed scaffold reported 9 moderate entries, all from that one advisory. The npm `overrides` block every standalone scaffold emits now carries `"uuid@<12.0.0": "^11.1.1"`: the `create-objectstack` blank template, `os init` (`-t app`, `-t plugin`, `-t empty`) and `os create plugin`. A new project resolves `uuid` 11.1.1 and `npm audit` lists no `uuid` entry, measured on npm 10.9.9 and 11.21.1. exceljs calls only `uuid`'s `v4()`, which `uuid` 11 keeps; exceljs's buffered and streaming writers, its loader and `@objectstack/rest`'s `parseXlsxToRows` were run on the installed tree. pnpm ignores npm's `overrides` field.
  
  The selector stops at `<12.0.0`, so a project can still add a newer `uuid` of its own: `npm install uuid@14` installs. A spec-less `npm install uuid` is refused with `EOVERRIDE` (npm reads it as `uuid@*`, which meets the selector); name the major instead.
  
  **An existing project made by an earlier `create-objectstack`, `os init` or `os create plugin`**, or any other npm project that installs `@objectstack/rest`, directly or through `@objectstack/runtime`, `@objectstack/cli`, `@objectstack/plugin-auth` or `@objectstack/verify`: add `"uuid@<12.0.0": "^11.1.1"` to the `overrides` block of its root `package.json` and run `npm install`. npm reads `overrides` only from the root manifest, so no `@objectstack/*` release can apply it for you.
- 975d5b3: fix(create-objectstack, cli): a scaffolded project pins every `@objectstack/*` dependency to the exact version of the tool that wrote it, not a `^` range
  
  Clause-②: no
  Metadata-protocol: none
  
  On the v18 line a breaking change may ship in a minor or a patch, and the release notes say "Pin exact versions". The scaffolders wrote `^<version>` instead, so the next re-resolve (`npm update`, a deleted lockfile, an install without the lock) could move a new project onto a release that breaks it without anyone deciding to upgrade.
  
  - **`npm create objectstack`** (`create-objectstack`), **`os init`** and **`os create`** (the default standalone placement) now write the scaffolder's own version, exactly, for every `@objectstack/*` entry in the emitted `package.json`: `18.0.0`, not `^18.0.0`. A prerelease is written verbatim (`18.1.0-rc.2`).
  - **Unchanged.** `os create --in-repo` still writes `workspace:*`. Third-party ranges (`typescript`, `vitest`, `zod`, `@types/node`) are not touched. Every `@objectstack/*` package is released on one version, so the exact version is published for each of them.
  - **An existing project** keeps whatever its `package.json` says. To follow the docs, replace each `^18.x.y` on an `@objectstack/*` entry with the exact version you run (for example `"@objectstack/runtime": "18.0.0"`), then reinstall.

## 18.0.0

### Minor Changes

- 19805d8: The blank starter ships a test story: `pnpm test` boots the scaffolded app's own stack with `bootStack` from `@objectstack/verify` and asserts one business fact through its in-process handle
  
  Clause-②: no
  
  A project scaffolded with `npx create-objectstack` used to start with no `test` script and no way to assert its own behaviour, so the first test an author wrote was a hand-assembled kernel or a faked `ctx`. The blank template now carries:
  
  - **`note.test.ts`**, one starter test. It boots the app the project declares (its objects, its plugins, the services it requires) on the real engine, in-process, with an in-memory database and no server, and asserts that a note without a title is refused with the engine's own `VALIDATION_FAILED` error naming `title`, beside the same note with a title being saved. It addresses the object as `Note.name`, so it follows the namespace scaffolding writes.
  - **`vitest.config.ts`**: a 60 s hook timeout for the boot, vitest's console capture switched off, so a log line the stack writes while a worker shuts down cannot fail a green run, and `OS_REGISTRY_LOG: 'warn'`, which drops the engine's one-line-per-registered-item boot log.
  - **`package.json`**: a `test` script (`vitest run`), and `@objectstack/verify` (at the project's `@objectstack/*` range) and `vitest` as devDependencies. The vitest range is `~4.0.0`, the one `objectstack init -t plugin` and `objectstack create plugin` declare, and it is generated from that shared policy rather than written by hand, so the three scaffolders cannot drift apart. `~4.0.0` is the range that installs on npm 10, the npm Node 22 bundles; `^4.0.0` does not.
  - **`tsconfig.json`** includes every root `*.ts` (`"*.ts"`, as `objectstack init` writes it), so `pnpm typecheck` checks the starter test and the vitest config.
  - **`README.md`** lists `pnpm test` beside `validate`, `lint` and `typecheck`.
  
  The project's CI workflow is unchanged: its steps are the script set every scaffolder's project must declare, and `objectstack init -t app` declares no `test` script.
- 5da2c0f: feat(create-objectstack): a scaffolded project installs its AI skills from the `@objectstack/skills` package at its own `@objectstack/spec` version, never from the repository's `main` branch
  
  Clause-②: no
  
  - **The project depends on the catalog.** The blank template's `devDependencies` gain `@objectstack/skills`, at the same `^<version>` as every other `@objectstack/*` dependency, so a new project's dependency set changes: the skills are the ones written for the `@objectstack/spec` it installs.
  - **The install reads `node_modules`.** After `<pm> install`, the scaffolder runs `npx -y skills@1.7.2 experimental_sync --agent claude-code --copy -y`, which copies the installed package's catalog into `.claude/skills/` as real files, once, beside a `skills-lock.json` that names the package as every skill's source. The GitHub `npx skills add objectstack-ai/objectstack/skills …` command is gone from the run, its summary and the `AGENTS.md` and `README.md` it writes into the project.
  - **The summary says what happened.** It names the package version installed and prints the same command for re-installing after an upgrade of the `@objectstack/*` packages, and for any other agent runtime. When the install leaves no catalog to read, or a skill did not come from the package, the run says so instead of reporting the skills installed.
  - **The flags keep their meaning.** `--skip-skills` skips the skills step. `--skip-install` installs no skills, because nothing is in `node_modules` yet; the summary names `<pm> install` and then the sync command.
  - **To move a project created earlier onto the package:** add `@objectstack/skills` to `devDependencies` at your `@objectstack/spec` range and run your package manager's install. Remove the skills `skills add` installed — `npx skills remove objectstack-data -y` and so on for each `objectstack-*` skill, or `npx skills remove --all` if you installed no others — because the sync skips a skill it did not install and leaves the old copy in place. Then run `npx skills@1.7.2 experimental_sync --agent claude-code --copy -y` (name your own runtime after `--agent`).

### Patch Changes

- 5f98778: fix(create-objectstack): the scaffolded Dockerfile installs from the lockfile the project carries
  
  Clause-②: no
  
  Where pnpm is on PATH, `create-objectstack` installs with pnpm and the project gets `pnpm-lock.yaml` and no `package-lock.json`. The `Dockerfile` it wrote copied `package*.json` and ran `npm ci`, so `docker build` stopped with `EUSAGE` before `os build` ran.
  
  - The build stage now copies `package.json` and whichever of `pnpm-lock.yaml`, `pnpm-workspace.yaml` and `package-lock.json` exist, then installs from the lockfile: `corepack pnpm@10 install --frozen-lockfile` for `pnpm-lock.yaml`, `npm ci` for `package-lock.json`. With neither, the build stops and says to install once and commit the lockfile.
  - pnpm is pinned to major 10, the major the template's `.github/workflows/ci.yml` installs with. An unpinned Corepack takes the registry's newest pnpm, which the Corepack bundled with Node 22 could not run when this was measured.
  - Unchanged: `os build` in the image, the runtime stage and its pinned image tag.
  - A project scaffolded before this release keeps its own `Dockerfile`. To fix one, replace its `COPY package*.json ./` and `RUN npm ci` lines with the build stage shown in the self-hosting guide.
- 31cd210: A new project's `pnpm-workspace.yaml` is now a short settings file: one comment line above each block instead of 57 to 66 lines of version history and measurements. `npm create objectstack`, `objectstack init` and a standalone `objectstack create` now write the same 21-line file.
  
  Clause-②: no
  
  - The settings are unchanged: `packages: []`, the same `onlyBuiltDependencies` and `allowBuilds` lists, and the same `peerDependencyRules.allowedVersions` entries, in the same order. A project installs exactly as before.
  - Each block keeps one line that says why it is there: which pnpm versions read each build-approval key, and that the peer rules only silence a warning that was measured harmless.
  - The measurements behind each setting now live in the `@objectstack/cli` source next to the values they explain, so they are kept up to date there instead of in every project.
  - Already-scaffolded projects are not touched. Their longer comments can be deleted or kept; the settings are identical.
- e4ad677: fix(create-objectstack): a project name that starts with the template's namespace scaffolds instead of being refused
  
  Clause-②: no
  
  A project whose namespace begins with the template's own namespace plus `_` (for example `blank-probe`, namespace `blank_probe`, under the `blank` template) was refused with exit 1: "1 object name(s) still carry the template's 'blank_' prefix … This is a bug in the scaffolder". The rewrite was correct (`blank_note` became `blank_probe_note`), but the check that verifies it tested each name against the template prefix alone, and `blank_probe_note` starts with `blank_`.
  
  - The check now reports a name as stale only when it carries the template's prefix and not the new namespace's prefix, so `blank-probe` scaffolds with objects named `blank_probe_*`.
  - A name the rewrite really missed (`blank_note` under namespace `blank_probe`) is still refused, as before.
  - The same rule applies to every template namespace; no name is treated specially.
  - No migration: a project that scaffolded before this release is unaffected, and a name that was refused before can be scaffolded again.
- d795719: fix(create-objectstack): a blank scaffold installs on npm 10 again — its `package.json` overrides `vitest` to the range it already declares
  
  Clause-②: no
  
  A project from `npm create objectstack` (or `npx create-objectstack`) could not be installed with npm 10, the npm that Node 22 bundles and the one the scaffolder falls back to when pnpm is absent. `npm install` exited 1 with `Cannot read properties of null (reading 'edgesOut')`. The template's own dependencies were not the cause. Optional `vitest` peers deeper in the dependency tree led npm 10 to vitest 4.1.12, whose peer declarations contradict each other, and npm 10's resolver crashes on that. npm 11 installs the same project.
  
  The blank template now ships:
  
  ```json
  "overrides": {
    "vitest": "~4.0.0"
  }
  ```
  
  This routes every `vitest` in the npm dependency graph to the range the project declares in `devDependencies`. npm 11 already resolves the whole tree to that version, and with the override npm 10.9.x installs the identical tree. pnpm does not read npm's `overrides` field, so pnpm installs are unchanged.
  
  If you change `devDependencies.vitest` in a scaffolded project, change `overrides.vitest` to the same value. npm refuses an override that differs from the direct dependency (`EOVERRIDE: Override for vitest@… conflicts with direct dependency`). An existing project that hits the `edgesOut` crash on npm 10 can install with npm 11 or later.
- 0b69564: Clause-②: no
  
  When the dependency install fails (a network error, a registry outage, an engine mismatch, an npm crash), the
  scaffolder's closing "Next steps" now lists `npm install` (or `pnpm install`, whichever package manager the run
  detected) before `npm run dev` and `npm run validate`, the same as it does under `--skip-install`. Before, a
  failed install printed the same list as a successful one, so the next command it named ran against an empty
  `node_modules`. A successful install still prints no install step. No flag, exit code, prompt or scaffolded file
  changes.

## 18.0.0-next.5

No changes in this release.

## 18.0.0-next.4

No changes in this release.

## 18.0.0-next.3

### Patch Changes

- d795719: fix(create-objectstack): a blank scaffold installs on npm 10 again — its `package.json` overrides `vitest` to the range it already declares
  
  Clause-②: no
  
  A project from `npm create objectstack` (or `npx create-objectstack`) could not be installed with npm 10, the npm that Node 22 bundles and the one the scaffolder falls back to when pnpm is absent. `npm install` exited 1 with `Cannot read properties of null (reading 'edgesOut')`. The template's own dependencies were not the cause. Optional `vitest` peers deeper in the dependency tree led npm 10 to vitest 4.1.12, whose peer declarations contradict each other, and npm 10's resolver crashes on that. npm 11 installs the same project.
  
  The blank template now ships:
  
  ```json
  "overrides": {
    "vitest": "~4.0.0"
  }
  ```
  
  This routes every `vitest` in the npm dependency graph to the range the project declares in `devDependencies`. npm 11 already resolves the whole tree to that version, and with the override npm 10.9.x installs the identical tree. pnpm does not read npm's `overrides` field, so pnpm installs are unchanged.
  
  If you change `devDependencies.vitest` in a scaffolded project, change `overrides.vitest` to the same value. npm refuses an override that differs from the direct dependency (`EOVERRIDE: Override for vitest@… conflicts with direct dependency`). An existing project that hits the `edgesOut` crash on npm 10 can install with npm 11 or later.
- 0b69564: Clause-②: no
  
  When the dependency install fails (a network error, a registry outage, an engine mismatch, an npm crash), the
  scaffolder's closing "Next steps" now lists `npm install` (or `pnpm install`, whichever package manager the run
  detected) before `npm run dev` and `npm run validate`, the same as it does under `--skip-install`. Before, a
  failed install printed the same list as a successful one, so the next command it named ran against an empty
  `node_modules`. A successful install still prints no install step. No flag, exit code, prompt or scaffolded file
  changes.

## 18.0.0-next.2

No changes in this release.

## 18.0.0-next.1

### Minor Changes

- 5da2c0f: feat(create-objectstack): a scaffolded project installs its AI skills from the `@objectstack/skills` package at its own `@objectstack/spec` version, never from the repository's `main` branch
  
  Clause-②: no
  
  - **The project depends on the catalog.** The blank template's `devDependencies` gain `@objectstack/skills`, at the same `^<version>` as every other `@objectstack/*` dependency, so a new project's dependency set changes: the skills are the ones written for the `@objectstack/spec` it installs.
  - **The install reads `node_modules`.** After `<pm> install`, the scaffolder runs `npx -y skills@1.7.2 experimental_sync --agent claude-code --copy -y`, which copies the installed package's catalog into `.claude/skills/` as real files, once, beside a `skills-lock.json` that names the package as every skill's source. The GitHub `npx skills add objectstack-ai/objectstack/skills …` command is gone from the run, its summary and the `AGENTS.md` and `README.md` it writes into the project.
  - **The summary says what happened.** It names the package version installed and prints the same command for re-installing after an upgrade of the `@objectstack/*` packages, and for any other agent runtime. When the install leaves no catalog to read, or a skill did not come from the package, the run says so instead of reporting the skills installed.
  - **The flags keep their meaning.** `--skip-skills` skips the skills step. `--skip-install` installs no skills, because nothing is in `node_modules` yet; the summary names `<pm> install` and then the sync command.
  - **To move a project created earlier onto the package:** add `@objectstack/skills` to `devDependencies` at your `@objectstack/spec` range and run your package manager's install. Remove the skills `skills add` installed — `npx skills remove objectstack-data -y` and so on for each `objectstack-*` skill, or `npx skills remove --all` if you installed no others — because the sync skips a skill it did not install and leaves the old copy in place. Then run `npx skills@1.7.2 experimental_sync --agent claude-code --copy -y` (name your own runtime after `--agent`).

## 18.0.0-next.0

### Minor Changes

- 19805d8: The blank starter ships a test story: `pnpm test` boots the scaffolded app's own stack with `bootStack` from `@objectstack/verify` and asserts one business fact through its in-process handle
  
  Clause-②: no
  
  A project scaffolded with `npx create-objectstack` used to start with no `test` script and no way to assert its own behaviour, so the first test an author wrote was a hand-assembled kernel or a faked `ctx`. The blank template now carries:
  
  - **`note.test.ts`**, one starter test. It boots the app the project declares (its objects, its plugins, the services it requires) on the real engine, in-process, with an in-memory database and no server, and asserts that a note without a title is refused with the engine's own `VALIDATION_FAILED` error naming `title`, beside the same note with a title being saved. It addresses the object as `Note.name`, so it follows the namespace scaffolding writes.
  - **`vitest.config.ts`**: a 60 s hook timeout for the boot, vitest's console capture switched off, so a log line the stack writes while a worker shuts down cannot fail a green run, and `OS_REGISTRY_LOG: 'warn'`, which drops the engine's one-line-per-registered-item boot log.
  - **`package.json`**: a `test` script (`vitest run`), and `@objectstack/verify` (at the project's `@objectstack/*` range) and `vitest` as devDependencies. The vitest range is `~4.0.0`, the one `objectstack init -t plugin` and `objectstack create plugin` declare, and it is generated from that shared policy rather than written by hand, so the three scaffolders cannot drift apart. `~4.0.0` is the range that installs on npm 10, the npm Node 22 bundles; `^4.0.0` does not.
  - **`tsconfig.json`** includes every root `*.ts` (`"*.ts"`, as `objectstack init` writes it), so `pnpm typecheck` checks the starter test and the vitest config.
  - **`README.md`** lists `pnpm test` beside `validate`, `lint` and `typecheck`.
  
  The project's CI workflow is unchanged: its steps are the script set every scaffolder's project must declare, and `objectstack init -t app` declares no `test` script.

### Patch Changes

- 5f98778: fix(create-objectstack): the scaffolded Dockerfile installs from the lockfile the project carries
  
  Clause-②: no
  
  Where pnpm is on PATH, `create-objectstack` installs with pnpm and the project gets `pnpm-lock.yaml` and no `package-lock.json`. The `Dockerfile` it wrote copied `package*.json` and ran `npm ci`, so `docker build` stopped with `EUSAGE` before `os build` ran.
  
  - The build stage now copies `package.json` and whichever of `pnpm-lock.yaml`, `pnpm-workspace.yaml` and `package-lock.json` exist, then installs from the lockfile: `corepack pnpm@10 install --frozen-lockfile` for `pnpm-lock.yaml`, `npm ci` for `package-lock.json`. With neither, the build stops and says to install once and commit the lockfile.
  - pnpm is pinned to major 10, the major the template's `.github/workflows/ci.yml` installs with. An unpinned Corepack takes the registry's newest pnpm, which the Corepack bundled with Node 22 could not run when this was measured.
  - Unchanged: `os build` in the image, the runtime stage and its pinned image tag.
  - A project scaffolded before this release keeps its own `Dockerfile`. To fix one, replace its `COPY package*.json ./` and `RUN npm ci` lines with the build stage shown in the self-hosting guide.
- 31cd210: A new project's `pnpm-workspace.yaml` is now a short settings file: one comment line above each block instead of 57 to 66 lines of version history and measurements. `npm create objectstack`, `objectstack init` and a standalone `objectstack create` now write the same 21-line file.
  
  Clause-②: no
  
  - The settings are unchanged: `packages: []`, the same `onlyBuiltDependencies` and `allowBuilds` lists, and the same `peerDependencyRules.allowedVersions` entries, in the same order. A project installs exactly as before.
  - Each block keeps one line that says why it is there: which pnpm versions read each build-approval key, and that the peer rules only silence a warning that was measured harmless.
  - The measurements behind each setting now live in the `@objectstack/cli` source next to the values they explain, so they are kept up to date there instead of in every project.
  - Already-scaffolded projects are not touched. Their longer comments can be deleted or kept; the settings are identical.
- e4ad677: fix(create-objectstack): a project name that starts with the template's namespace scaffolds instead of being refused
  
  Clause-②: no
  
  A project whose namespace begins with the template's own namespace plus `_` (for example `blank-probe`, namespace `blank_probe`, under the `blank` template) was refused with exit 1: "1 object name(s) still carry the template's 'blank_' prefix … This is a bug in the scaffolder". The rewrite was correct (`blank_note` became `blank_probe_note`), but the check that verifies it tested each name against the template prefix alone, and `blank_probe_note` starts with `blank_`.
  
  - The check now reports a name as stale only when it carries the template's prefix and not the new namespace's prefix, so `blank-probe` scaffolds with objects named `blank_probe_*`.
  - A name the rewrite really missed (`blank_note` under namespace `blank_probe`) is still refused, as before.
  - The same rule applies to every template namespace; no name is treated specially.
  - No migration: a project that scaffolded before this release is unaffected, and a name that was refused before can be scaffolded again.

## 17.7.0

### Minor Changes

- bcd68a2: feat(create-objectstack): the blank starter wires a `src/picklists` barrel for `objectstack generate picklist`
  
  Clause-②: yes (widening)
  
  A new blank project ships an empty `src/picklists/index.ts`, and its `objectstack.config.ts` imports it and hands its exports to `defineStack` under `picklists`, as it already does for every other directory `objectstack generate` writes into. `objectstack generate picklist NAME` then writes `src/picklists/NAME.picklist.ts` and its export line, and the list is part of the stack with no edit to the config. A select field takes its options from the list with `Field.select({ picklist: 'NAME' })`, and the server serves that field with the list's options.
  
  A project scaffolded by an earlier release keeps its config. There, `objectstack generate picklist NAME` writes the list, reports that it does not reach the stack, and prints the import line and the `defineStack` key that wire `src/picklists`.

### Patch Changes

- fa7b565: fix: a fresh project no longer warns about its own starter fields after the first `objectstack generate`
  
  Clause-②: no
  
  The blank starter's `note` object (`npm create objectstack`) and the item object of the `app` template (`objectstack init -t app`) now declare one field group, `fieldGroups: [{ key: 'details', label: 'Details' }]`, and place every field in it with `group: 'details'`. Before this, the first view, flow, dashboard or other metadata that can read a field made `objectstack validate` and `objectstack lint` report `field-no-consumers` on a field the author never wrote: the note's `body`, or the item's `description` and `status`. That held whether the author generated it or wrote it by hand. Both commands still exited 0. A field placed in a declared group is drawn by the object's form and detail page, and the rule counts that as displayed, so a fresh project now reports nothing. The `plugin` and `empty` templates are unchanged: the plugin's one field is the record's title, which the rule never reports, and the empty template declares no object.
  
  **What changes for an author.** In a new project, the object's form and detail page show the starter fields in one section labelled Details instead of a flat list. A field you add joins a section the same way, by naming its `key` in `group`. A project scaffolded by an earlier release keeps its files. To clear the warning there, add the same `fieldGroups` entry to the object and `group: 'details'` to each field the warning names, or give each field another consumer, such as a view column.

## 17.6.0

### Patch Changes

- f3b16fc: Raise the published dependency floors to the 2026-10 production dependency group. No API changes. A consumer install resolves these ranges:
  
  Clause-②: no
  
  - `zod` `^4.6.1` → `^4.6.5`: `@objectstack/spec`, `@objectstack/core`, `@objectstack/objectql`, `@objectstack/rest`, `@objectstack/runtime`, `@objectstack/cli`, `@objectstack/mcp`, `@objectstack/metadata`, `@objectstack/metadata-core`, `@objectstack/metadata-protocol`, `@objectstack/driver-turso`.
  - `@libsql/client` `^0.17.3` → `^0.18.0`: `@objectstack/driver-turso`. Every behaviour the driver documents was re-measured on 0.18.0 and holds unchanged. That covers the URL scheme routing, the `URL_INVALID` and `URL_SCHEME_NOT_SUPPORTED` refusals, the WebSocket transport having no `fetch` or timeout seam, `syncUrl` being read only by the embedded-replica client, and the `?authToken=` precedence on `url` and `syncUrl`. The driver's refusal messages now name 0.18.0 as the measured version. 0.18.0 changes only the local `file:` client, which now pools connections. The driver creates that client only for an embedded replica, and calls only `sync()` on it.
  - `@modelcontextprotocol/sdk` `^1.30.0` → `^1.30.1`: `@objectstack/connector-mcp`, `@objectstack/mcp`.
  - `chalk` `^6.0.0` → `^6.0.1`: `@objectstack/cli`, `create-objectstack`. `yaml` `^2.9.0` → `^2.9.1` and `tsx` `^4.23.12` → `^4.23.15`: `@objectstack/cli`.
  - `mongodb` `^7.5.0` → `^7.6.0`: `@objectstack/driver-mongodb`.
  - `sql.js` `^1.14.1` → `^1.14.2`: `@objectstack/driver-sqlite-wasm`.
  - `@noble/hashes` `^2.3.0` → `^2.4.0` and `jose` `^6.2.8` → `^6.2.12`: `@objectstack/plugin-auth`. The better-auth family stays at exactly `1.7.3`.
  - `hono` `^4.13.5` → `^4.13.9`: `@objectstack/plugin-hono-server`.
  - `pinyin-pro` `^3.29.1` → `^3.29.4`: `@objectstack/plugin-pinyin-search`.
  - `@noble/ciphers` `^2.3.0` → `^2.4.0`: `@objectstack/service-settings`.

## 17.5.0

### Minor Changes

- 097d268: feat(spec)!: `manifest.id` enforces the reverse-domain rule its registry face already had (#17534)
  
  <!-- adr-0087: registered manifest-id-reverse-domain-required -->
  
  **BREAKING** in the accept-set sense, landing in the launch window as `minor`
  (the repo's convention: `major` is refused by `check-changeset-no-major`, and
  breaking-ness is carried by this banner plus the ADR-0087 disposition):
  `ManifestSchema.id` was `z.string()` and accepted any string. It now enforces
  reverse-domain notation — the same rule `PackageSchema.manifestId` has always
  carried, now declared once and referenced from both sites so the two cannot
  drift again.
  
  Two declarations named one identity and disagreed. The registry enforced the
  shape; the key an author actually writes did not. So a package scaffolded,
  validated, built and booted with an id the publish path would refuse, and the
  author met the rule for the first time at the most expensive possible moment.
  
  FROM → TO, for metadata that used to parse and now fails:
  
  ```ts
  // FROM — accepted by defineStack, refused at publish
  defineStack({ manifest: { id: 'my_app',            /* … */ } });
  defineStack({ manifest: { id: 'com.acme.my_app',   /* … */ } });
  
  // TO — dot-separated lowercase segments; hyphens inside a segment, never underscores
  defineStack({ manifest: { id: 'com.example.my-app', /* … */ } });
  defineStack({ manifest: { id: 'com.acme.my-app',    /* … */ } });
  ```
  
  The refusal carries the repair rather than restating the rule: it names the key,
  echoes the value, shows both documented examples, and — having first checked the
  candidate against the pattern itself — suggests `com.example.blank` for a bare
  word and `com.dogfood.flow-fixture` for a value whose only fault is an
  underscore. A suggestion it cannot verify it does not make.
  
  ⚠️ **Changing an id is a republish, not an edit.** An id is an identity: the
  registry addresses a package by `manifest_id`, an installed row is keyed on it
  and a dependent declares it. Before renaming, confirm nothing still addresses
  the old value. That is why this ships as an ADR-0087 **semantic** entry
  (`manifest-id-reverse-domain-required`) with a structured TODO and no automatic
  rewrite — `objectstack migrate meta` will not rename an id for you.
  
  `manifest.namespace` is unchanged and still admits underscores, so the two are
  derived from a project name under different rules and neither is the other. Both
  scaffolders were producing ids the new rule refuses and both now derive a
  conforming one: the bundled `create-objectstack` template ships
  `com.example.blank` and interpolates `com.example.<project-name>` in kebab form,
  and `os init` derives its id from the project name instead of interpolating the
  snake_case namespace (`os init my-app` produced `com.example.my_app`).
  
  ## ⚠️ One consent path reverses direction: fail-OPEN → fail-CLOSED
  
  Narrowing `manifest.id` also narrows the **accept set of the artifact load
  path**, and on one route that is a **fail-OPEN → fail-CLOSED reversal on a
  consent/permission path**. Stating it explicitly because a reversal in that
  direction is owed a named direction and a named population, however small the
  population turns out to be.
  
  **What changed.** `AssembledPackageBodySchema` extends `ManifestSchema`, so the
  artifact package entry schema now carries this rule too. An assembled package
  whose `manifest.id` is `''` used to parse: `artifactPackageId` is
  `manifest.id || manifest.name`, so such a package was carried under its `name`,
  while an install-time `grantedPermissions` record keyed by `''` matched no
  carried package and was registered nowhere. The package loaded **with no
  consent record at all** — reported as unbound, warned about, and otherwise
  allowed to run. That is the fail-OPEN half. Such an entry is now refused
  outright (`INVALID_ARTIFACT_PACKAGE_ENTRY`, 422) and the artifact does not
  materialize at all — fail-CLOSED.
  
  **Who is affected: artifacts carrying `manifest.id: ''`, and they were already
  half-broken in both directions.**
  
  - They could never be **published**: the registry face
    (`PackageSchema.manifestId`) has carried this exact pattern all along — the
    same regex literal, now the shared `MANIFEST_ID_PATTERN` — so the publish path
    has always refused them.
  - Their granted-permissions **consent already did not apply**: a record keyed by
    `''` bound to nothing, silently, on every load.
  
  ⇒ For that population this converts a silent, already-ineffective consent
  binding into an explicit refusal that names `manifest.id`. Nobody who could
  publish an artifact loses the ability to load it; what they lose is a shape that
  only ever half-worked.
  
  ⛔ This is the **artifact package door** refusing a malformed id, **not** the
  permission enforcer acquiring teeth. The install-time granted permission set is
  still registered and not enforced (#17147) — nothing on the tree queries that
  registry, and the repo-wide pin asserting so is unchanged and still green.

### Patch Changes

- fce7cd4: The scaffolded `pnpm-workspace.yaml` records the retired `@better-auth/scim>better-call` peer rule instead of advertising it as live
  
  `objectstack init` wrote a paragraph into every project it scaffolds explaining
  an `@better-auth/scim>better-call` suppression that is not in the map it
  annotates — the entry retired with objectstack#3653, and `init.test.ts` pins its
  absence. All three of its claims were false on today's tree as well:
  `@better-auth/scim` is not "held at a release candidate deliberately" (it is
  pinned at exact stable `1.7.3`), and stable `@better-auth/scim@1.7.3` declares
  `peerDependencies["better-call"]` as the exact string `1.4.0` — the single copy
  `better-auth@1.7.3` itself depends on — so the `1.3.7` skew the paragraph
  described does not exist.
  
  It now records the retirement, in the shape `create-objectstack`'s bundled
  `blank` template already used, and dates the measurement the way the
  neighbouring `better-sqlite3` paragraph in the same block does. Both scaffold
  paths previously named `1.7.1` as the current pin; both now name the measured
  `1.7.3`, so the two paths tell a user the same thing.
  
  Comments only — no declaration moves. The rendered `allowedVersions` map is
  byte-identical before and after, so no resolution, lockfile or suppression
  changes.
- c577e66: fix(create-objectstack): the blank starter wires every directory `os generate` writes into
  
  `npm create objectstack` scaffolded an `objectstack.config.ts` that imported `./src/objects` alone. `os g view`, `action`, `flow`, `dashboard`, `app` and `skill` each wrote a file and a barrel `index.ts` that nothing imported, and `os validate` then exited 0 printing `Logic: 0 Flows`: the generated metadata was never loaded.
  
  **What a new blank project now ships** is the wiring `os init` writes:
  
  - `objectstack.config.ts` imports every directory `os generate` writes into (`src/objects`, `src/views`, `src/actions`, `src/flows`, `src/dashboards`, `src/apps`, `src/skills`) and hands each barrel's exports to `defineStack` under its key (`objects`, `views`, …). A file `os g` writes there is part of the stack with no edit to the config. The keys read the barrels through a small `exportsOf` helper declared in the config, because `Object.values` on an empty barrel does not type-check against `defineStack`'s collection types.
  - An `index.ts` containing only `export {};` in each of those directories except `src/objects`, which keeps the sample object.
  - `requires: ['automation', 'triggers']`. `automation` was already there for the three connector plugins. `triggers` fires a flow that starts on a record change, the kind `os g flow` writes, and without it the config stops loading as soon as it holds one. A project with no flow boots as before.
  
  **Projects scaffolded by an earlier release** keep their config. `os g` says when a file it wrote is not wired, and prints the lines to add.
- f6b7c53: fix(cli): re-measure the `better-auth` > `better-sqlite3` peer record, correct what it credits, and pin the declaration it justifies (#16813)
  
  A tree containing `@objectstack/cli` reports an unmet peer on every fresh
  resolve — `better-auth` peers `better-sqlite3@^12.0.0`, the CLI declares
  `^13.0.3` — and the reading that decides what to do about it lived only inside
  the scaffold generator's prose. No range moves here and no resolution moves:
  what changes is the recorded reason, which had two measured errors in it, plus
  a gate that now holds the declaration to that reason.
  
  **The declaration is correct and stays at `^13`.** Three readings, taken rather
  than inherited:
  
  - The peer is `optional`, and it governs exactly one configuration — a raw
    better-sqlite3 `Database` passed to better-auth's `database` option.
    `AuthManager.createDatabaseConfig()` returns an ObjectQL adapter factory, or
    `undefined` for better-auth's in-memory adapter. Never a `Database`.
  - better-auth cannot be incompatible with better-sqlite3 13, because it never
    touches it: of the 464 files in the published `better-auth@1.7.2` tarball,
    exactly one names better-sqlite3 — `package.json`, the peer declaration
    itself — and no code file references it (positive control: `kysely` names 9).
    It accepts a `Database` the caller constructs; its own sqlite test path uses
    node's built-in `node:sqlite`.
  - Pinning back to `^12` is not a neutral alternative. Measured on a bare
    project depending on `@objectstack/cli@17.3.0`, it clears the report only by
    resolving a **second** native better-sqlite3 (12.11.1 beside 13.0.3) that
    nothing loads. The scaffold's existing `allowedVersions` entry clears the
    same report with the lockfile byte-identical.
  
  **Two corrections to the record.** It credited `@objectstack/driver-sql` for
  the 13.x copy; on the chain that actually reports
  (`cli` → `runtime` → `plugin-auth` → `better-auth`) the binding copy is the
  CLI's own `optionalDependencies` entry, which pnpm names in the warning itself.
  And it was measured on better-auth 1.7.1 while the family has been pinned at
  1.7.2 since — re-measured, with the empirical reading replaced by a structural
  one.
  
  The scaffold's rendered `pnpm-workspace.yaml` comment changes wording in both
  producers (`objectstack init` and the `create-objectstack` blank template); the
  declarations, the widening entry and the resolution are untouched.

## 17.4.0

### Minor Changes

- 4998efa: Scaffolded projects now ship a CI workflow, and a `lint` script for it to run.
  The blank template carries `.github/workflows/ci.yml` — one job, on `push` and
  `pull_request`: checkout, pnpm, Node 22, `pnpm install --frozen-lockfile`, then
  `pnpm validate`, `pnpm lint` and `pnpm typecheck`.
  
  `lint` is new to the template (`objectstack lint`). It is not a second spelling
  of `validate`: the two share the authoring-rule engine but only `lint` runs the
  hook-body lowering check, which catches handlers that have silently stopped
  lowering to metadata-only bodies — a change of deployment shape produced by a
  refactor that looks like tidying.
  
  The scaffolder already created `.github/` at runtime for a single file
  (`copilot-instructions.md`) while the template's gates shipped as npm scripts
  nothing ever ran, so a fresh project started with no CI at all — and ObjectStack
  metadata mistakes fail silently at runtime, which makes `objectstack validate`
  the only place they surface early. That gate is now unskippable for a human and
  for an AI agent authoring metadata in the project, instead of advisory.
  
  Existing projects are unaffected; copy the file from a fresh scaffold to adopt
  it.
- 813d6c5: `npx create-objectstack` now declares the same TypeScript range as `os init` and
  `os create`, and the value is generated rather than restated.
  
  Three scaffolders write a new project's `package.json`, and the range that
  decides whether that project type-checks at all had split: `os init` and
  `os create` emitted `typescript: ^5.3.0` from a shared emission policy, while
  this package's bundled template carried `^6.0.0`. Two projects created the same
  day got different TypeScript **majors** depending on which documented entry
  point the reader followed.
  
  - **What changed for a scaffolded project.** Its declared `typescript`
    devDependency floor moves from `^6.0.0` to `^5.3.0`. Both resolve to the same
    installed compiler on a fresh install; what moves is the floor the project
    **declares**, and a floor is a support promise. `^5.3.0` is the promise the
    docs already make — "ObjectStack works with TypeScript 5.3+" on the getting
    started page, "TypeScript 5.3.0 or later" in the deployment troubleshooting
    page — and it is measured rather than assumed: TypeScript 5.3.3 type-checks
    every shape these scaffolders emit with results identical to 6.0.3. The repo's
    own `typescript@^6.0.3` devDependency is deliberately not this value; the same
    doc sentence states both halves ("…but the project itself is built and tested
    against TypeScript 6.x"). `engines.pnpm` was already in agreement and is now
    held there by the same mechanism.
  - **Why the value is generated.** This package cannot import from
    `@objectstack/cli`: the dependency edge runs the other way, and the `npx`
    package must not pull the CLI's package closure. So the values are stamped
    into the bundled template at build time by
    `scripts/sync-scaffold-emission-policy.mjs`, read out of the same
    `SCAFFOLD_*` constants the other two scaffolders import, and
    `pnpm check:scaffold-emission-policy` reddens the moment the inlined values
    disagree with that source. Editing the two into agreement by hand would have
    left them free to diverge again on the next move, silently, for the same
    structural reason — which is how they diverged the first time.
- fd75728: Scaffolded projects now install the AI skills bundle for **one** agent runtime
  instead of every runtime the skills CLI knows, so the bundle is committed once.
  
  **Route B of the two the card offered was taken**, and the choice was measured
  rather than argued. Against `skills@1.5.23` and the 11-skill catalog, the old
  `--all` (shorthand for `--skill '*' --agent '*' -y`) wrote the same bundle to
  three destinations — `.agents/` (46 real files, 604,102 B), `agent/` (46 real
  files, 602,682 B, identical bodies with re-serialised frontmatter) and
  `.claude/` (11 symlinks into `.agents/`). The template's `.gitignore` excluded
  none of it, so a new project's first `git add -A` staged 22 `SKILL.md` paths
  plus 11 symlinks. That reached the initial commit of a real app before anyone
  noticed.
  
  The scaffolder now runs
  `npx skills add objectstack-ai/objectstack/skills --skill '*' --agent claude-code -y`,
  which writes 46 real files to `.claude/skills/` and nothing else: 11 staged
  `SKILL.md` paths, no symlinks, and a clone of that commit has readable skill
  files on every platform.
  
  Route A (keep `--all`, exclude the duplicates in the template `_gitignore`) was
  built and cloned, not reasoned about, and both of its shapes were rejected.
  Ignoring `.agents/` and `agent/` while committing `.claude/` gives a fresh
  cloner 11 dangling symlinks and zero readable `SKILL.md`. Ignoring only
  `agent/` works on POSIX but commits 11 symlinks that a `core.symlinks=false`
  clone — git-for-Windows' default — materialises as ordinary files whose whole
  content is the link target. `--all --copy`, the other way to make `.claude/`
  real, fans out to 56 destination directories totalling 33.8 MB. A denylist is
  also the wrong shape regardless of which paths it names: this package does not
  choose the destination set, the skills CLI does, and it moves with that
  package's releases.
  
  The cost is the multi-runtime default, and it is paid in the open: the closing
  summary now always prints an **AI Skills** block naming where the bundle landed
  and the one-line command for any other runtime, one agent at a time. The
  bundle is identical whichever agent is named.
  
  Existing projects are unaffected. To shrink one that already carries the
  triplicate, delete `.agents/` and `agent/` and re-run the single-agent command
  above; `skills-lock.json` records source and hash, not paths, so it does not
  change.

## 17.3.0

### Minor Changes

- 366f895: feat(auth): migrate `@better-auth/scim` from `1.7.0-rc.1` to stable `1.7.1` — the whole-model SCIM migration (#3653, epic #11632)
  
  The stable line is the rc.2-lineage rewrite: the rc.1 `scimProvider` model,
  `/scim/generate-token` endpoint and `storeSCIMToken` option no longer exist,
  replaced by seven new models and a three-way connection contract. This lands
  the migration atomically:
  
  - **Seven new platform objects** back the stable models —
    `sys_scim_connection_binding`, `sys_scim_group`, `sys_scim_group_member`,
    `sys_scim_identity_tombstone`, `sys_scim_projection_grant`,
    `sys_scim_subject`, `sys_scim_user` — bridged via `AUTH_MODEL_TO_PROTOCOL`,
    registered in the platform-object-names registry, listed in
    `BETTER_AUTH_MANAGED_OBJECTS`, and column-pinned by the parity gate (whose
    `KNOWN_UNMAPPED_MODELS` shrinks to the empty set: the rc.1-era group
    provisioning gap — IdP `/Groups` pushes hitting tables that did not exist —
    is closed).
  - **SCIM connections stay runtime data.** The stable constructor is satisfied
    with an application-owned `authentication.verifyBearerToken` that resolves
    the connection from a row at request time — not static boot config, and not
    the upstream `managedConnections` catalog (deliberately not adopted).
  - **ObjectStack owns SCIM credentials outright** (stable upstream stores no
    credential at all): `sys_scim_connection_credential` plus
    `scim-connection-service.ts` mint/digest/verify. At rest only an
    HMAC-SHA-256 keyed by the deployment auth secret (base64url,
    domain-separated) is stored — at parity or better than the rc.1 unsalted
    SHA-256 — pinned by `credential-at-rest-posture.test.ts` including live
    401 paths for forged, revoked and expired bearers.
  - **The ObjectQL better-auth adapter gains native transactions**
    (`engine.transaction`, fail-closed on drivers without `beginTransaction`),
    which stable scim requires by assertion for atomic provisioning writes.
  - **Scaffold suppression retired**: the `@better-auth/scim>better-call`
    `allowedVersions` entry (CLI renderer + blank template) is gone — stable
    1.7.1 peers `better-call@1.4.0` exactly — and its presence ratchets flipped
    to absence pins. The `better-auth>better-sqlite3` and four
    `@better-auth/utils` entries stay; their retirement conditions are separate
    and unmet.
  - The pin resolves **1.7.1 exactly** (not `^1.7.1`): 1.7.2 peers
    `better-auth`/`@better-auth/core` at `^1.7.2`, which only the workspace
    overrides' silencing would "satisfy" while the family is 1.7.1. Floating is
    its own follow-up.
  
  **Semver: minor, argued.** The rc.1 SCIM surface this replaces (generate-token
  endpoint, rc.1 bearer tokens, `sys_scim_provider` rows) changes incompatibly —
  but that surface is default-off (`OS_SCIM_ENABLED`), was shipped with a
  documented "do not let the IdP push groups" boundary, and the maintainer ruled
  (2026-08-25) that SCIM has no real customers and old data need not carry: the
  one binding constraint is that an existing system upgrades smoothly, which it
  does — every table the installed library can write exists at this version, and
  SCIM-disabled deployments see no behavior change. A major would move the whole
  fixed version group for a feature surface with zero consumers. Deployments
  that had SCIM enabled must mint new connection credentials (digests are not
  portable from rc.1 on any path — IdP token reissue is a migration-day
  operator action regardless of semver level). `sys_scim_provider` itself is
  NOT removed here; its retirement is tracked separately (#11757).

### Patch Changes

- c6c7fec: fix(create-objectstack): stop reporting a failed pnpm probe as a deliberate npm choice (#11616)
  
  `detectPackageManager()` was `try { execSync('pnpm --version') } catch { return
  'npm' }`, so every failure mode collapsed into one answer. `npm install` in the
  scaffolder's output meant either *this machine has no pnpm* or *the probe
  threw*, and nothing — no log line, no message — could tell the two apart.
  
  That second case is reachable on an ordinary developer machine, not just in
  theory: `pnpm --version` resolves through Corepack and therefore depends on the
  directory it runs in. Measured on one machine, one binary, two directories —
  `10.31.0` inside a repo that pins `packageManager`, `10.33.0` outside it, where
  Corepack has to resolve, and may have to fetch, a version nothing pinned. A
  user who has pnpm installed but is on a slow or offline network was silently
  told to run npm.
  
  The probe now reports why as well as what:
  
  - `probe: 'ok'` — pnpm answered, so pnpm is used (unchanged, silent).
  - `probe: 'absent'` — no pnpm on PATH at all, so npm is a real choice
    (unchanged, silent).
  - `probe: 'failed'` — pnpm **is** on PATH and the probe still threw. npm is
    used exactly as before, and the run now says so, naming the underlying
    failure: `pnpm is installed but \`pnpm --version\` failed (<reason>); using
    npm as a fallback.`
  
  **Which package manager a run uses is unchanged in all three cases** — it is
  still pnpm if and only if the probe succeeded. The PATH lookup that separates
  `absent` from `failed` runs only after the decision is already made and feeds
  the message alone, so a miss there can change a warning's wording and never the
  tool's behaviour. The only output that moves is one warning in a case that was
  previously silent and wrong.

## 17.2.0

### Minor Changes

- 5a616d5: `create-objectstack` now closes with a "Created files" summary derived from a
  walk of the finished project directory, so it names everything the run wrote —
  including the files written after the template copy (#10323).
  
  The old summary was the template copy's own list, printed before
  `<pm> install` and before `npx skills add`. Measured against published
  `create-objectstack@17.1.0` (`create-objectstack demo-app`, then a full walk of
  the result): 12 entries printed, 18,045 paths on disk, **18,033 of them
  unreachable from the summary** — `AGENTS.md`, `.github/copilot-instructions.md`,
  `pnpm-lock.yaml`, `skills-lock.json`, `node_modules/`, and two ~968 KB trees of
  agent instructions at `.agents/skills/` and `agent/skills/`.
  
  That mattered because the same run ends with the `skills` CLI printing *"Review
  skills before use; they run with full agent permissions."* Advice to review
  files the run never named, at paths it never showed, is advice a newcomer
  cannot act on — the wrong failure direction for a security-flavoured warning.
  
  The list could not have been correct where it stood: two of the three write
  phases belong to other processes, and the `skills` installer's destination set
  moves with **its** releases, not ours. Reading the directory afterwards makes
  the summary self-correcting instead. Large directories collapse to one line
  carrying their path, entry count and size, so the bulk stays reviewable without
  18,000 lines of output, and the paths the skills installer created are marked
  `⚠ skills` with the permissions warning tied to them.
  
  Same run, after the change: 20 entries printed, **0 written paths unreachable**.

### Patch Changes

- cec9d23: Fix `create-objectstack`'s startup banner hardcoding `◆ Create ObjectStack v6.x`
  regardless of the package's real, released version — eleven majors stale, on
  the first line of output a newcomer ever sees (#10325). The banner now calls
  `readCliVersion()`, the same reader `.version()` already used, instead of a
  literal string.
  
  Dropping the real version in without recomputing the box's padding would have
  reintroduced the same defect one line later — the border is a fixed run of
  `═` computed for the 4-character `v6.x`, and a longer real version (`v17.1.0`
  is 7 characters) would push the right border out of alignment (the sibling
  bug fixed in #10322, one function away in the same file). The box now derives
  its width from the version string's plain length and widens the frame — never
  truncates — for a version long enough to need more room; ordinary versions
  still render at the historical box size.
  
  No behaviour change beyond the printed banner.
- 3a3f209: Tell a newcomer that the `blank` starter ships no app, so an empty Console
  reads as the intended starting point rather than a broken install (#10317).
  
  Measured on a real scaffold-and-boot (`create-objectstack my-app -t blank`,
  published 17.1.0 packages, `objectstack dev --ui`): `GET /api/v1/meta/app`
  returns the two platform apps (Setup, Account) and nothing of the project's
  own, while `GET /api/v1/data/my_app_note` serves the scaffolded object the
  whole time. The template ships `src/objects/` only — deliberately, as every
  scaffolder template in this repo does — but nothing the newcomer could reach
  said so, and `pnpm dev` advertises the Console URL on every boot.
  
  Documentation only: a new "The Console" section in the generated `README.md`
  naming the Console path, the consequence, and `src/apps/*.app.ts` as the
  remedy. No change to what the scaffolder writes into `src/`.
- 7bf3fb7: Point every documentation link in these packages' published READMEs — and in
  the project `create-objectstack` scaffolds — at the canonical docs origin
  `https://objectstack.ai`, replacing the `docs.objectstack.ai` spelling.
  
  Both spellings reach the same pages (the alias redirects to the apex,
  path-preserving), so no link was broken. The reason it needs a release rather
  than an in-repo fix alone: a README ships inside the npm tarball, so the
  version already on npm keeps showing the old host to every reader of the
  package page until a new one is published.
- 675ab57: **First-run polish:** a brand-new scaffold's very first `pnpm install` no longer reports two unmet peer dependencies (#10326).
  
  Reproduced on a clean scaffold from published `create-objectstack@17.1.0` — no lockfile, `node_modules` removed, nothing configured by the user — and again on the second scaffold path, `objectstack init`. Both printed the same two:
  
  ```
  ✕ unmet peer better-call
    Installed: 1.4.0
    Wanted:
      1.3.7:
        @better-auth/scim@1.7.0-rc.1
  
  ✕ unmet peer better-sqlite3
    Installed: 13.0.3
    Wanted:
      ^12.0.0:
        better-auth@1.7.1
  ```
  
  Nothing was broken — but it is the first screen a newcomer sees, and there is nothing they did to cause it or can do about it.
  
  **`better-sqlite3`: the pin is right and the upstream range is stale — so it is widened, not corrected.** better-auth 1.7.1 declares `better-sqlite3` as an **optional** peer at `^12.0.0`, and it governs exactly one configuration: a raw better-sqlite3 `Database` handed to better-auth's `database` option, which its Kysely dialect then drives. ObjectStack never takes that path — `AuthManager.createDatabaseConfig()` returns `createObjectQLAdapterFactory(dataEngine)`, and every `better-sqlite3` use under `plugin-auth` is knex's `client: 'better-sqlite3'` beneath ObjectQL. Measured anyway on the configuration the range *does* govern: better-auth 1.7.1 with `database: new Database(':memory:')`, running `getMigrations().runMigrations()`, `signUpEmail`, `signInEmail` and adapter `findOne`/`update`/`delete`, is green on **better-sqlite3 13.0.3** and byte-for-byte equivalent on **12.11.1**. The same probe with `Database.prototype.prepare` neutered fails, so that green is the driver's and not an unexercised path. Pinning our own `^13.0.3` declarations back to `^12` would downgrade a native module across the platform to satisfy a range measurement shows is simply behind.
  
  **`@better-auth/scim`: the rc pin stays, and one `better-call` copy is the correct tree.** `npm view @better-auth/scim dist-tags` reads `latest: '1.7.1'`, but stable 1.7.x ships the rc.2 whole-model rewrite, so adopting it is a separate migration rather than a version bump; the exact `1.7.0-rc.1` pin is deliberate. The rc peers an exact `better-call@1.3.7` while better-auth 1.7.1 depends on `1.4.0` — and a better-auth plugin has to share the **host's** better-call instance, so the single 1.4.0 copy every install already resolves is right, not a skew to repair. This declaration retires together with the rc pin.
  
  **What changed, and what deliberately did not.** Both remedies are pnpm `peerDependencyRules.allowedVersions` entries, scoped `<declaring package>><peer>` so each widens exactly one declaration. They ship *inside* the scaffold — the bundled `pnpm-workspace.yaml` template and the one `objectstack init` renders — because a block in this repo's own workspace file does not travel with published packages. `allowedVersions` changes what pnpm **reports**, never what it resolves: measured on both scaffold paths, the lockfile is byte-identical with and without it (0 lines of diff), and no dependency version, range or resolution moved anywhere. This repo's own resolutions are untouched.
- e85182d: Converge the blank scaffold template's `README.md` docs links on the ruled
  canonical origin, `https://objectstack.ai` (maintainer ruling, 2026-08-21:
  「这个仓的文档站规范 URL 是 https://objectstack.ai」; enforced by
  `CANONICAL_DOCS_ORIGIN` in `scripts/check-published-readme-links.mjs`). The
  template previously linked the accepted-but-unratified `docs.objectstack.ai`
  alias in three places, which disagreed with the root `README.md`'s already-
  canonical spelling — so a single `npm create objectstack@latest` run handed
  the user two different hostnames for the same docs site.
- aea1e64: Fix the declared bin (`bin/create-objectstack.js`) being tracked non-executable
  in git. It carries a `#!/usr/bin/env node` shebang and is pnpm's link target
  for the `create-objectstack` command, but was committed `100644` instead of
  `100755` — matching the sibling declared bin `packages/cli/bin/run.js`, which
  was already tracked executable.
  
  Patch bump: this is a packaging-mode correction with no content, API or
  behavior change (the blob hash is identical) — it only fixes how the file is
  tracked in git and therefore how it is packed for npm.
- 818e027: Fix `objectstack init`'s closing "Created files" summary omitting `pnpm-lock.yaml` / `package-lock.json` and `node_modules/` (#10557).
  
  The summary used to be printed from a list accumulated while the template
  files were written — before `<pm> install` ran — so it could never name what
  the package manager wrote. `init` now prints it after the install attempt
  (succeeded or failed) from a walk of the finished project directory, reusing
  `create-objectstack`'s `created-summary.ts` (now published as the
  `create-objectstack/created-summary` subpath) instead of a second copy of the
  same renderer.
- afe1c4e: fix(cli): declare the four `@better-auth/utils` peer skews a freshly scaffolded project reports (#10931)
  
  Both scaffold paths emit a `peerDependencyRules.allowedVersions` block whose
  stated purpose is that a brand-new project's first `pnpm install` does not open
  with a peer-skew report. It declared two skews and left four showing:
  
  ```
  ├─┬ @better-auth/core 1.7.1
  │ └── ✕ unmet peer @better-auth/utils@0.4.2: found 0.5.0
          ├─┬ @better-auth/scim 1.7.0-rc.1
          │ └── ✕ unmet peer @better-auth/utils@0.4.2: found 0.5.0
          ├─┬ @better-auth/oauth-provider 1.7.1
          │ └── ✕ unmet peer @better-auth/utils@0.4.2: found 0.5.0
          └─┬ @better-auth/sso 1.7.1
            └── ✕ unmet peer @better-auth/utils@0.4.2: found 0.5.0
  ```
  
  `@better-auth/core`, `/oauth-provider`, `/scim` and `/sso` each peer an **exact**
  `@better-auth/utils@0.4.2`. The 0.5.0 they are handed comes from
  `better-call@1.4.0` — better-auth's own HTTP layer — which *depends* on
  `^0.5.0`; `@objectstack/plugin-auth` names the four as direct dependencies
  without naming utils, so pnpm satisfies their peer from better-call's copy
  instead of better-auth's own exact 0.4.2 dependency.
  
  **Measured compatible before widening, not assumed.** Those four import three
  symbols in total: `base64`/`base64Url` (`@better-auth/utils/base64`),
  `createHash` (`/hash`) and, in core only, `createRandomStringGenerator`
  (`/random`). 0.5.0 declares all three with identical signatures; `/random` is
  unchanged apart from formatting, `/base64` swaps `new Uint8Array(data)` for a
  helper that *is* `new Uint8Array(data)` on non-strings, and `/hash` only widens
  its input coercion for views not backed by a plain `ArrayBuffer`. Run against
  the input shapes those call sites actually pass, the two versions agree on every
  value; run end to end — better-auth with the `sso`, `oauth-provider` and `scim`
  plugins — a tree where the four resolve 0.5.0 and one where they resolve 0.4.2
  produce the same transcript: sign-up, sign-in, session, both OAuth metadata
  documents, the RFC 7636 PKCE challenge, and the SCIM and SSO endpoint outcomes.
  
  A resolution change was measured too, and rejected: pinning utils back to 0.4.2
  clears the four lines only by dragging `better-call@1.4.0` off its own declared
  `^0.5.0` — manufacturing one real range violation to silence four benign ones.
  
  Four scoped entries, one per declaring package, matching the block's convention
  that each rule widens exactly one declaration. `allowedVersions` suppresses the
  report only: the lockfile a scaffold resolves is byte-identical with and without
  the block. The version is spelled `0.5.0` exactly rather than `0.5`, so a future
  `0.6.0` reports again instead of inheriting this finding.
  
  Both scaffold paths — `objectstack init` (rendered by the CLI) and
  `npx create-objectstack` (a copied template file) — are changed together, and
  `packages/cli/test/scaffold-workspace-consistency.test.ts` gains a limb that
  compares the peer maps the two produce, so they cannot drift apart again.
- 21756b3: fix(create-objectstack): converge scaffold docs on the canonical host and drop the last two dead monorepo references (#10990, #11022)
  
  A freshly scaffolded project shipped a handful of text lines a reader with
  only their own project — no monorepo, no `docs/adr/`, no issue tracker —
  could not follow:
  
  - `templates/AGENTS.md` linked `https://objectstack.com/docs`, a domain that
    is not this project's docs site at all (not even a redirecting alias).
  - `templates/blank/Dockerfile` and `templates/blank/docker-compose.yml` both
    linked `https://docs.objectstack.ai/...`, an accepted-but-unratified alias.
    All three now point at the ruled canonical origin, `https://objectstack.ai`
    (maintainer ruling, 2026-08-21).
  - `templates/blank/README.md` cited `ADR-0097` and named "the ObjectStack
    framework repo" as the home of `skills/` — both rewritten self-contained,
    keeping the fact each was carrying: the connector-materialization line now
    links the public [Automation → Connectors](https://objectstack.ai/docs/automation/connectors)
    page, and the skills line now names the followable
    `npx skills add objectstack-ai/objectstack/skills` install the scaffolder's
    own closing output already uses.
  
  `packages/create-objectstack/src/starter-comments-self-contained.test.ts`
  (#10324) gains two pin obligations these two fixes call for: a host-convergence
  assertion driven by the same `shippedFiles()` walker that already enumerates
  everything a scaffold ships (no other repo gate's population reaches these
  template files — `check:published-readme-links` reads publishable packages'
  published markdown only), and a fifth `MONOREPO_ONLY` pattern that catches a
  prose-shaped reference to this repo ("the ObjectStack framework repo") the
  first four, syntax-shaped patterns could not. The self-retiring `EXCLUDED`
  entry for `blank/README.md` is removed now that the file cites nothing
  monorepo-only.
- 568de19: Scaffolded projects declare an explicit empty `packages: []` in their
  `pnpm-workspace.yaml` (#10933). Both scaffold paths render it —
  `renderPnpmWorkspaceYaml` in `objectstack init`, and the bundled `blank`
  template `npx create-objectstack` copies.
  
  The file was deliberately keyless so it would act purely as a settings file.
  That intent is now written down rather than inferred from a missing key, and
  writing it down is what fixes a first-command failure: pnpm 9.x and 10.0–10.4
  parse `pnpm-workspace.yaml` **before** they read `engines`, so they refused a
  brand-new project outright with
  
  ```
   ERROR  packages field missing or empty
  ```
  
  naming a file the user never wrote and giving no hint that the cause is their
  pnpm version — and no `engines.pnpm` floor could reach them, because they never
  got as far as the engines check. Measured, one clean install per pnpm version,
  each with its own store:
  
  | pnpm | before | after |
  |---|---|---|
  | 9.15.9, 10.0.0, 10.4.0 | `ERROR packages field missing or empty` | `ERR_PNPM_UNSUPPORTED_ENGINE`, naming `>=10.15` |
  | 10.5.0–10.14.0 | `ERR_PNPM_UNSUPPORTED_ENGINE` | unchanged |
  | 10.15.0, 10.34.5, 11.22.0 | installs | installs, byte-identical `pnpm-lock.yaml` |
  
  So every unsupported pnpm now reports the same actionable cause, and supported
  pnpm is unaffected: the empty key was measured equivalent to omission on
  10.15.0, 10.34.5 and 11.22.0 — identical lockfile bytes, identical
  `node_modules/.modules.yaml` once the run-local `prunedAt`/`storeDir` fields are
  dropped, identical `pnpm ls -r --depth -1`, and an identical second-install
  "Already up to date".
  
  The declaration is an **empty** list on purpose. `packages: ['.']` satisfies the
  same parsers but declares the project root a workspace *member* — a monorepo
  root — which a single-package scaffold is not, and which reads to the next
  author (human or AI) as an invitation to add member packages to an app.
  
  `engines.pnpm` is unchanged at `>=10.15`.
- 8d21f7a: Fix `create-objectstack`'s closing "Next steps" and install-failure remedy
  hardcoding `npm` regardless of which package manager the run actually used
  (#10322). `detectPackageManager()` already prefers `pnpm` and falls back to
  `npm` only when `pnpm` is unreachable — confirmed still true at HEAD, and
  confirmed empirically: a real run with `pnpm` on `PATH` installs with `pnpm`
  (`pnpm-lock.yaml`, "Done in … using pnpm vX") and then told the newcomer to
  run `npm run dev` / `npm run validate` next, a package manager the run never
  touched. The detected package manager is now read once, up front, and reused
  consistently for the install command, the install-failure remedy, and every
  line of "Next steps" — so the printed guidance always names the tool the run
  actually used, in both the `pnpm` and the `npm`-fallback case.
  
  Also names `validate` — the step the generated `AGENTS.md` calls
  unskippable — in the "Getting started" section of the generated `blank`
  template's README, not only in its later "Verify your changes" section, so a
  newcomer reading top-to-bottom sees it at first touch.
  
  No install behaviour changes: the scaffolder still installs by default and
  still supports `--skip-install`; this is a messaging-only fix.
- 9d101d2: Declare a pnpm floor (`engines.pnpm: ">=10.15"`) in the `package.json` both
  scaffolders write, so an unsupported pnpm reports its own version instead of an
  error about a file the user never wrote.
  
  Both scaffold paths emit a settings-only `pnpm-workspace.yaml` with no
  `packages:` key. Early pnpm 10 refuses that file outright — `pnpm install` exits
  1 with `ERROR packages field missing or empty` before resolving a single
  dependency, so a brand-new project could not be installed at all. Measured on
  the rendered shape, one clean install per pnpm version, each with its own store:
  
  | pnpm | before | after |
  | --- | --- | --- |
  | 10.0.0 – 10.4.0 | `packages field missing or empty` | unchanged — see below |
  | 10.5.0 – 10.14.0 | `packages field missing or empty` | `ERR_PNPM_UNSUPPORTED_ENGINE`, naming the expected range |
  | >= 10.15.0 | installs | installs |
  
  The floor is a diagnosis, not a repair: pnpm 10.0.0–10.4.0 parse
  `pnpm-workspace.yaml` *before* they read `engines`, so they still print the raw
  workspace error. Closing that remaining sliver requires deciding what a
  single-package scaffold should declare under `packages:`, which is tracked
  separately and deliberately not decided here.
  
  `engines.pnpm` rather than a `packageManager` stamp: npm, yarn and bun ignore
  `engines.pnpm` entirely, so the scaffold keeps working for all four package
  managers `objectstack init` hands off to. A `packageManager: "pnpm@x.y.z"` stamp
  would declare the project pnpm-only (corepack-driven yarn refuses to run in such
  a project) and pin one exact version that goes stale on every pnpm release — and
  it buys nothing on 10.0–10.4, which reach the workspace error before reading
  that field either.
  
  No existing project is affected; this only changes what a newly scaffolded
  `package.json` contains.
- 6d441e4: Correct the pnpm boundary the blank template states for `allowBuilds`, and gate
  the two scaffold paths against each other (#10498, #10499).
  
  `packages/create-objectstack/src/templates/blank/pnpm-workspace.yaml` is copied
  verbatim into every scaffolded project, so its header comment is prose that
  ships **inside the user's own repository**. It said `allowBuilds` needs
  pnpm >= 10.31 and that `onlyBuiltDependencies` covers pnpm 10.0–10.30. Measured
  on a probe depending on `esbuild@0.28.2`, with a workspace file carrying only
  `allowBuilds`, one clean install per pnpm version and each with its own
  `--store-dir` (isolation matters — pnpm's side-effects cache will otherwise hand
  a later run a build an earlier run performed, and it reads as "the key worked"):
  
  | pnpm | `allowBuilds` alone |
  |:--|:--|
  | 10.15.0 – 10.25.0 | ignored — build not run |
  | **10.26.0** | **honoured — build ran** |
  | 10.28.0 – 10.33.0 | honoured — build ran |
  
  So the floor is 10.26.0 and the older-key band is 10.0–10.25. A user on pnpm
  10.28 was being told by the file in front of them that their pnpm cannot read
  the key it is in fact reading. Both load-bearing claims in that comment were
  correct and are unchanged: both keys are needed, and pnpm 11 reads only
  `allowBuilds`. No setting, no assertion and no install behaviour changes — the
  rendered `onlyBuiltDependencies` / `allowBuilds` values are byte-identical.
  
  The reason it was wrong for so long is the second half of this change.
  `objectstack init` renders the same file from `renderPnpmWorkspaceYaml()` in
  `packages/cli`, it was corrected to the measured numbers separately, and each
  package's ratchets are package-local — so neither could ever fail for the other
  file's regression, and the two scaffold paths shipped contradictory prose about
  the same rule with every gate green. `packages/cli/test/scaffold-workspace-consistency.test.ts`
  now compares the two **rendered outputs**: the packages each key actually grants
  a build to, and the pnpm versions each file actually names for each key. It was
  confirmed failing against the live divergence before this correction landed.
  
  Bumped `patch` rather than left out: the corrected text is user-visible — it is
  delivered into every new project — while nothing executable moves.
- ecd06f6: Rewrite the scaffolded project's starter comments so a newcomer can actually
  follow them (#10324). `objectstack.config.ts` and `src/objects/note.object.ts`
  are the first two files opened after scaffolding, and between them they cited
  four ADR identifiers, one bare issue number and the path of a release-time
  script in this monorepo — none of which ship in, or are linked from, a
  scaffolded project. `// per ADR-0097` read as a reference the reader was
  failing to follow rather than as the context it was meant to be.
  
  The explanations are kept and made self-contained; only the dead ends are
  gone. Each now states the fact the identifier stood for — the protocol range
  is checked before anything loads and was stamped to match the installed
  version rather than hand-tuned; `automation` must stay whenever `plugins:`
  lists a connector or the executors have nowhere to register; a declarative
  `mcp` stdio transport is denied by default; the org-wide default is required
  so the baseline is an authored decision — and points at the public docs page
  that covers it in full. The blank `Dockerfile` likewise stops pointing at a
  file in this repo and points at the self-hosting guide it already links.
  
  A pin (`starter-comments-self-contained.test.ts`) keeps it that way from both
  sides: no shipped template file may cite an ADR identifier, a bare issue
  number or a repo script path, and the facts those references carried must
  still be stated — so the comments cannot be "fixed" by deleting them. It also
  resolves every canonical-origin docs URL in the shipped tree against
  `content/docs`, because a link that 404s is the same defect one level out.

## 17.1.0

### Minor Changes

- 1eb28a1: Retire the five remote content templates from the scaffolder's catalog.
  
  `todo`, `compliance`, `content`, `contracts` and `procurement` were delisted
  from the official ObjectStack template marketplace and are no longer
  maintained, but the CLI carried its own hardcoded catalog and never learned
  that: `--help` recommended all five by name with marketing descriptions, and
  the `Available:` line on a bad `-t` offered them too.
  
  - `blank` (bundled, offline) is now the whole catalog, so the help text
    advertises only what is actually supported.
  - Asking for one of the five by name — `-t todo` in an old script or tutorial —
    is refused with a message that says the template was retired, instead of the
    generic "Unknown template" error that reads as a typo.
  - The GitHub tarball-fetch path that served the remote templates is removed
    along with its `tar` dependency; nothing else reached it.
  
  Note this corrects the catalog at HEAD only. Already-published versions keep
  advertising the retired templates until a new version of `create-objectstack`
  is released.

### Patch Changes

- 4906c90: Fix scaffolded projects describing themselves as the blank template (#9263)
  
  `rewriteProjectIdentity` rewrote `id` / `namespace` / `name` in both
  `objectstack.config.ts` and `objectstack.manifest.json` from the project name,
  but left `description` untouched — every scaffolded project carried the blank
  template's own line verbatim ("Minimal ObjectStack environment — a clean
  slate for building."), confidently wrong rather than empty, and printed by
  the first command the getting-started flow tells people to run (`os
  validate`).
  
  The scaffolder now drops `description` from both files instead of rewriting
  it. There is nothing but the project name to derive a replacement from, and a
  name-derived sentence (e.g. "Support Desk — an ObjectStack environment.")
  would be a bare restatement of the `name`/`displayName` row already shown —
  worse than no sentence at all. `os validate` already omits the description
  line entirely when the field is unset, so a freshly scaffolded project now
  prints cleanly:
  
  ```
    Support Desk v0.1.0
  ```
  
  instead of
  
  ```
    Support Desk v0.1.0
    Minimal ObjectStack environment — a clean slate for building.
  ```
- f2f09e4: fix(create-objectstack): the scaffolded Dockerfile pins the runtime image to the CLI that builds the artifact, instead of `latest` under a comment saying to pin (#9017)
  
  `src/templates/blank/Dockerfile` shipped `FROM ghcr.io/objectstack-ai/objectstack:latest`
  directly beneath a comment instructing the reader to "pin the tag to the
  `@objectstack/cli` version in your package.json so the runtime matches the CLI that built
  the artifact" — an instruction the scaffold itself did not follow. Every app made with
  `npx create-objectstack` shipped that contradiction from day one, and `docker/README.md`'s
  tag table already scopes `latest` to quick starts while documenting `X.Y.Z` as the
  production pin.
  
  Measured on scaffolded output rather than the template's bytes, before the fix:
  
  ```
  emitted package.json cli range : ^17.0.0
  emitted Dockerfile FROM        : FROM ghcr.io/objectstack-ai/objectstack:latest
  agreement (tag vs cli range)   : DISAGREE
  ```
  
  **The tag is resolved after `install`, from the installed CLI — not from the generated
  `package.json`.** That file carries a caret RANGE, and the two are not interchangeable:
  npm resolves `^17.0.0` to the newest 17.x, so pinning the range's floor would ship a
  runtime image *older* than the CLI that built the artifact — breaking the same promise in
  a new way. The rolling `:17` tag does match the range's float window but is exactly what
  the tag table tells production not to use. The resolved version is the only value that
  makes the sentence true, and it is the rule the repo already applies for this purpose in
  `.github/workflows/scaffold-e2e.yml` ("Pin the runtime's CLI to the SAME version the
  generated project actually resolved to — NOT a hardcoded `latest`").
  
  **Both halves move together.** Pinning the line while leaving an imperative to pin by hand
  would relocate the contradiction rather than remove it, so the comment above the `FROM`
  line is replaced in the same rewrite. With `--skip-install` there is no resolved version:
  the tag stays `latest` and the comment keeps telling the reader to pin — which is true on
  that path, because there the user really must do it by hand.
  
  The regression proof asserts on **scaffolded output**, never on the template: it scaffolds
  with the real copy/sync/pin path, plants an installed CLI whose version is deliberately
  *not* the range's floor (the normal case, and the one that a package.json-derived tag
  would get wrong), and checks the emitted `FROM` tag against the emitted `package.json`
  range with a satisfies-check rather than equality.
  
  `.github/workflows/scaffold-e2e.yml` now reads the tag it builds its local runtime image
  under **out of the generated Dockerfile** instead of hardcoding `:latest`. Those were two
  hand-matched literals; had they skewed, Docker would have quietly pulled the last
  published image instead of the one built from this checkout, and the job's own stated
  hermeticity would have been false while it stayed green.
- 0a5adba: fix(create-objectstack): the blank template's `specVersion` stops shipping eleven majors stale, and the version-time sync covers every declared surface on every template (#9264)
  
  The one bundled template declared the platform it targets in **two** places that
  disagreed by eleven majors:
  
  | file | key | was |
  |:--|:--|:--|
  | `objectstack.manifest.json` | `specVersion` | `^6.0.0` |
  | `objectstack.config.ts` | `engines.protocol` | `^17` |
  
  `scripts/sync-template-versions.mjs` re-stamped the config key and the template's
  `@objectstack/*` dependency ranges, and **never opened the manifest at all**. So
  `engines.protocol` tracked every major bump while `specVersion` sat at the value
  it held when the script was written — and a green `sync-template-versions` run
  was never evidence about it, because the script's failure mode was loud for the
  keys it covered and mute for the key it did not.
  
  **This is not confined to the registry contract.** `create-objectstack` copies
  the manifest into every scaffolded project, rewriting `name`, `displayName` and
  `namespace` and dropping `description` — it has never touched `specVersion`. So
  every project scaffolded since v7 was stamped with a `^6.0.0` spec range while
  installing `@objectstack/spec@^17.0.0`.
  
  **The two keys are two facts, and the fix keeps them apart.** `engines.protocol`
  is the ADR-0087 D1 runtime handshake range and carries the protocol major
  (`^17`). `specVersion` is documented by `TemplateManifestSchema` as the
  "Compatible `@objectstack/spec` semver range" and carries the package range
  (`^17.0.0`) — the same value the script already writes into the template's own
  `@objectstack/spec` dependency, so the manifest and the `package.json` now state
  one fact once. They agree on the major only because the spec package's major and
  the protocol major are kept in lockstep; they are stamped from two different
  values.
  
  Deleting the key was not available: `specVersion` is **required** by
  `TemplateManifestSchema`, and every shipped manifest is parsed against it by
  `check:template-manifests`.
  
  **Two structural changes, because one-key-one-file coverage is what let this
  sit:**
  
  - the sync script's file list is now **discovered**, not hard-coded — templates
    are found by walking `src/templates/`, the same way `check-template-manifests`
    finds the manifests it parses, so a second template is covered on the day it
    lands;
  - **every stamp is required**. A template whose file is missing, whose stamp is
    absent, or whose `package.json` declares no `@objectstack/*` dependency is a
    hard failure naming the path — never a skip. A skipped stamp is
    indistinguishable from a synced one in the log, which is the invisibility this
    fixes.
  
  The manifest is rewritten as **text** rather than parsed and re-serialized:
  `objectstack.manifest.json` keeps `scaffold.variables` compact on one line, and
  `JSON.stringify(…, null, 2)` would reformat unrelated structure on every release.
  
  CI coverage lands as four per-template ratchets in `template-consistency.test.ts`,
  generalized off `blank` onto the same directory walk — including the invariant
  that catches this exact class: the manifest's `specVersion` must equal the
  `@objectstack/spec` range the template actually installs. Either file alone can
  be self-consistently stale; only comparing them catches a stamp that covered one
  and not the other.

## 17.0.0

### Major Changes

- e47b342: feat!: require Node.js 22 — promise the runtime we actually test (#3825)

  Every published package declared `engines.node: ">=18.0.0"`. **Node 18 reached
  end-of-life on 2025-04-30 and Node 20 on 2026-04-30**, so the compatibility
  promise covered two runtimes nobody patches — and, after #3830 moved CI to Node
  22, two runtimes nothing in this repo verifies.

  That left the promise and the evidence with **no overlap at all**:

  |                                                                                                 | Node version |
  | ----------------------------------------------------------------------------------------------- | ------------ |
  | What CI validates every PR on                                                                   | **22**       |
  | What `release.yml` publishes from                                                               | **22**       |
  | What every shipped Docker image runs (`docker/Dockerfile`, `blank` template, self-hosting docs) | **22**       |
  | What `engines.node` promised users                                                              | **>=18**     |

  `engines.node` is now `>=22.0.0` across all 50 manifests. This is the honest
  floor: it is the only runtime the packages are built, tested and shipped on.

  ## Migration

  **If you are on Node 22 or newer, nothing changes.** Node 24 (Active LTS since
  2025-10-28) and Node 26 both satisfy the new range.

  If you are on Node 18 or 20, upgrade to Node 22+. Both are past end-of-life and
  receive no security patches:

  ```bash
  nvm install 22 && nvm use 22
  ```

  npm and pnpm surface an unsatisfied `engines` as an **`EBADENGINE` warning**, not
  a hard failure, so an existing install will not break the moment you upgrade —
  but the package is no longer tested on that runtime, and the failures are the
  kind that do not announce themselves. #3812 is the worked example: a native
  dependency whose `engines` required a newer Node loaded anyway on the older one
  and then killed the test worker at the process level, with no JS error and a
  summary that still said "passed".

  If your CI pins Node, pin it to 22 as well — running your gates on a runtime
  your dependencies no longer support is exactly the split this change closes.

  ## Also updated

  The "Node 18+" prerequisite was restated in ten user-facing places
  (`README.md`, `CONTRIBUTING.md`, the getting-started and deployment docs, the
  todo example, and the `objectstack-platform` skill's `compatibility` field).
  All now say 22. Changelogs and ADRs are historical records and were left alone.

### Patch Changes

- 9f060e5: chore(deps)!: better-auth 1.7.0-rc.2 (account identity restructuring) + the
  production-dependency batch from #3517

  **better-auth 1.7.0-rc.1 → 1.7.0-rc.2** across the family (`better-auth`,
  `@better-auth/core`, `@better-auth/oauth-provider`, `@better-auth/sso`, and the
  adapter/telemetry overrides). `@better-auth/scim` deliberately stays on
  1.7.0-rc.1 — rc.2 replaces its whole model (code-defined connections; the
  `scimProvider` model and the generate-token endpoint are gone), which is a
  feature migration, not a version bump. Its peer range accepts rc.2 core, and the
  advisory that forced the original pin (GHSA-j8v8-g9cx-5qf4) is still fixed.

  **BREAKING — account identity.** better-auth renamed `account.accountId` to
  `account.providerAccountId` and added a REQUIRED `account.issuer`; sign-in now
  resolves accounts by `(issuer, providerAccountId)`.

  - FROM `fields: { accountId: 'account_id' }` → TO
    `fields: { issuer: 'issuer', providerAccountId: 'account_id' }`. The provider
    account id keeps its `account_id` column — only the better-auth-side name
    moved — and `sys_account` gains an `issuer` column.
  - FROM `internalAdapter.createAccount({ providerId, accountId, … })` → TO
    `createAccount({ providerId, issuer, providerAccountId, … })`. A local
    password account carries the issuer better-auth mints for itself,
    `local:credential`.
  - FROM `client.auth.accounts.unlink({ providerId, accountId })` → TO
    `unlink({ accountId })`, where `accountId` is now the account ROW id (the `id`
    from `accounts.list()`), matching better-auth's narrowed body.
    `accounts.list()` returns `issuer` + `providerAccountId` in place of
    `accountId`.

  **Existing deployments:** rows written before 1.7 have no issuer and are
  invisible to sign-in until stamped. The auth plugin now runs an idempotent
  boot-time backfill that stamps what it can derive — `local:credential` for
  password accounts, `local:oauth:<providerId>` for configured social providers,
  and the registered IdP's real `iss` from `sys_sso_provider` for federated ones.
  Accounts from a federated IdP that is no longer registered cannot be derived;
  they are logged with their provider id and row count rather than guessed, and
  those users cannot sign in through that provider until the row is stamped with
  the IdP's issuer or removed so a fresh login re-links it.

  **Also required by 1.7:** `SecondaryStorage` gained two mandatory methods, both
  now implemented over the kernel cache service — `getAndDelete` (single-use
  verification values) and `increment` (fixed-window rate-limit counter;
  `rateLimit.storage: 'secondary-storage'` throws at boot without it).

  The rest of #3517's production-dependency batch rides along: `@oclif/core`
  4.13.0, `@hono/node-server` 2.0.12, `hono` 4.12.32, `tar` 7.5.22, `jose` 6.2.4,
  `pinyin-pro` 3.28.2, plus the private docs app's fumadocs/next/react bumps.

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- 4e9e184: chore(deps): OSV security batch — bump tar to ^7.5.21 (GHSA-r292-9mhp-454m) and
  js-yaml to ^5.2.2 (GHSA-pm4m-ph32-ghv5)

  Both are declared-range bumps to the patched releases, so downstream installs
  resolve the fixed versions from the published manifests, not just this
  workspace's lockfile. The same batch clears the remaining transitive advisories
  (next 16.2.11 in apps/docs; workspace overrides for brace-expansion, sharp,
  react-router, @sveltejs/kit, @hono/node-server) — those live in pnpm-workspace.yaml
  and the private docs app, which do not ship.

- 8d41998: fix(create-objectstack): scaffolding a remote template no longer produces a project that cannot build (#4926)

  `npx create-objectstack@latest my-app -t todo` (and `compliance`, `content`,
  `contracts`, `procurement`) generated a project that failed `objectstack build`
  immediately — 5 of the 6 offered templates. Only the bundled `blank` worked.

  The scaffolder read the template's original namespace from
  `objectstack.manifest.json`, and that filename names two different documents.
  The bundled template's is app-shaped and carries `namespace`; a remote
  template's is the template-registry document
  (`$schema: …/template-manifest.json`) and carries none — its namespace lives
  only in `objectstack.config.ts`. So the value came back `undefined` for every
  remote template and the object-name rewrite was skipped, while the config's
  `namespace:` was rewritten anyway. The result was `namespace: 'my_app'` sitting
  next to `name: 'todo_task'`, which the `${namespace}_${shortName}` rule rejects.
  Across the five templates, 74 object names were left unrewritten.

  `objectstack.config.ts` is now the authority for the template namespace (it
  holds the very literal the scaffolder overwrites, so the two cannot disagree),
  with the manifest as fallback. The rewrite also verifies itself: any surviving
  stale prefix throws at the scaffold, naming the files and lines, instead of
  surfacing as a build failure on the user's first command.

- 7309c81: chore(cli,create-objectstack): scaffolds no longer name a driver (#4065)

  `os init` and the `create-objectstack` blank template both listed
  `@objectstack/driver-memory` in the generated `dependencies`. It was the only
  driver named, which read as an endorsement — "this is the driver your app runs
  on" — when it is in fact the **last-resort rung** of the dev step-down (native
  `better-sqlite3` → WASM SQLite → mingo). A new project's first impression of the
  data layer should not be the engine that enforces no primary keys, no
  uniqueness, no `NOT NULL` and no column types.

  It was also redundant: `@objectstack/runtime` already depends on `driver-sql`,
  `driver-sqlite-wasm` and `driver-memory`, and every script in both scaffolds runs
  through the CLI, which carries all four. Removing the line changes nothing a
  generated project can do — `objectstack dev` still resolves SQLite by default,
  and `OS_DATABASE_URL` still selects Postgres / MySQL / MongoDB.

  Docs updated to match: the "packages you depend on" table in _Your first project_
  no longer lists a driver row (it now says where drivers come from), and the
  Memory Driver section of _Database Drivers_ documents the opt-in persistence
  default, carries a migration callout for the old `'auto'` behaviour, and points
  test authors at in-memory SQLite. That section also claimed "Data is lost when
  the process exits", which was simply false while `'auto'` was the default — it
  wrote a file into the working directory.

## 17.0.0-rc.6

## 17.0.0-rc.5

## 17.0.0-rc.4

### Patch Changes

- 8d41998: fix(create-objectstack): scaffolding a remote template no longer produces a project that cannot build (#4926)

  `npx create-objectstack@latest my-app -t todo` (and `compliance`, `content`,
  `contracts`, `procurement`) generated a project that failed `objectstack build`
  immediately — 5 of the 6 offered templates. Only the bundled `blank` worked.

  The scaffolder read the template's original namespace from
  `objectstack.manifest.json`, and that filename names two different documents.
  The bundled template's is app-shaped and carries `namespace`; a remote
  template's is the template-registry document
  (`$schema: …/template-manifest.json`) and carries none — its namespace lives
  only in `objectstack.config.ts`. So the value came back `undefined` for every
  remote template and the object-name rewrite was skipped, while the config's
  `namespace:` was rewritten anyway. The result was `namespace: 'my_app'` sitting
  next to `name: 'todo_task'`, which the `${namespace}_${shortName}` rule rejects.
  Across the five templates, 74 object names were left unrewritten.

  `objectstack.config.ts` is now the authority for the template namespace (it
  holds the very literal the scaffolder overwrites, so the two cannot disagree),
  with the manifest as fallback. The rewrite also verifies itself: any surviving
  stale prefix throws at the scaffold, naming the files and lines, instead of
  surfacing as a build failure on the user's first command.

## 17.0.0-rc.2

## 17.0.0-rc.1

### Patch Changes

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- 7309c81: chore(cli,create-objectstack): scaffolds no longer name a driver (#4065)

  `os init` and the `create-objectstack` blank template both listed
  `@objectstack/driver-memory` in the generated `dependencies`. It was the only
  driver named, which read as an endorsement — "this is the driver your app runs
  on" — when it is in fact the **last-resort rung** of the dev step-down (native
  `better-sqlite3` → WASM SQLite → mingo). A new project's first impression of the
  data layer should not be the engine that enforces no primary keys, no
  uniqueness, no `NOT NULL` and no column types.

  It was also redundant: `@objectstack/runtime` already depends on `driver-sql`,
  `driver-sqlite-wasm` and `driver-memory`, and every script in both scaffolds runs
  through the CLI, which carries all four. Removing the line changes nothing a
  generated project can do — `objectstack dev` still resolves SQLite by default,
  and `OS_DATABASE_URL` still selects Postgres / MySQL / MongoDB.

  Docs updated to match: the "packages you depend on" table in _Your first project_
  no longer lists a driver row (it now says where drivers come from), and the
  Memory Driver section of _Database Drivers_ documents the opt-in persistence
  default, carries a migration callout for the old `'auto'` behaviour, and points
  test authors at in-memory SQLite. That section also claimed "Data is lost when
  the process exits", which was simply false while `'auto'` was the default — it
  wrote a file into the working directory.

## 17.0.0-rc.0

### Major Changes

- e47b342: feat!: require Node.js 22 — promise the runtime we actually test (#3825)

  Every published package declared `engines.node: ">=18.0.0"`. **Node 18 reached
  end-of-life on 2025-04-30 and Node 20 on 2026-04-30**, so the compatibility
  promise covered two runtimes nobody patches — and, after #3830 moved CI to Node
  22, two runtimes nothing in this repo verifies.

  That left the promise and the evidence with **no overlap at all**:

  |                                                                                                 | Node version |
  | ----------------------------------------------------------------------------------------------- | ------------ |
  | What CI validates every PR on                                                                   | **22**       |
  | What `release.yml` publishes from                                                               | **22**       |
  | What every shipped Docker image runs (`docker/Dockerfile`, `blank` template, self-hosting docs) | **22**       |
  | What `engines.node` promised users                                                              | **>=18**     |

  `engines.node` is now `>=22.0.0` across all 50 manifests. This is the honest
  floor: it is the only runtime the packages are built, tested and shipped on.

  ## Migration

  **If you are on Node 22 or newer, nothing changes.** Node 24 (Active LTS since
  2025-10-28) and Node 26 both satisfy the new range.

  If you are on Node 18 or 20, upgrade to Node 22+. Both are past end-of-life and
  receive no security patches:

  ```bash
  nvm install 22 && nvm use 22
  ```

  npm and pnpm surface an unsatisfied `engines` as an **`EBADENGINE` warning**, not
  a hard failure, so an existing install will not break the moment you upgrade —
  but the package is no longer tested on that runtime, and the failures are the
  kind that do not announce themselves. #3812 is the worked example: a native
  dependency whose `engines` required a newer Node loaded anyway on the older one
  and then killed the test worker at the process level, with no JS error and a
  summary that still said "passed".

  If your CI pins Node, pin it to 22 as well — running your gates on a runtime
  your dependencies no longer support is exactly the split this change closes.

  ## Also updated

  The "Node 18+" prerequisite was restated in ten user-facing places
  (`README.md`, `CONTRIBUTING.md`, the getting-started and deployment docs, the
  todo example, and the `objectstack-platform` skill's `compatibility` field).
  All now say 22. Changelogs and ADRs are historical records and were left alone.

### Patch Changes

- 9f060e5: chore(deps)!: better-auth 1.7.0-rc.2 (account identity restructuring) + the
  production-dependency batch from #3517

  **better-auth 1.7.0-rc.1 → 1.7.0-rc.2** across the family (`better-auth`,
  `@better-auth/core`, `@better-auth/oauth-provider`, `@better-auth/sso`, and the
  adapter/telemetry overrides). `@better-auth/scim` deliberately stays on
  1.7.0-rc.1 — rc.2 replaces its whole model (code-defined connections; the
  `scimProvider` model and the generate-token endpoint are gone), which is a
  feature migration, not a version bump. Its peer range accepts rc.2 core, and the
  advisory that forced the original pin (GHSA-j8v8-g9cx-5qf4) is still fixed.

  **BREAKING — account identity.** better-auth renamed `account.accountId` to
  `account.providerAccountId` and added a REQUIRED `account.issuer`; sign-in now
  resolves accounts by `(issuer, providerAccountId)`.

  - FROM `fields: { accountId: 'account_id' }` → TO
    `fields: { issuer: 'issuer', providerAccountId: 'account_id' }`. The provider
    account id keeps its `account_id` column — only the better-auth-side name
    moved — and `sys_account` gains an `issuer` column.
  - FROM `internalAdapter.createAccount({ providerId, accountId, … })` → TO
    `createAccount({ providerId, issuer, providerAccountId, … })`. A local
    password account carries the issuer better-auth mints for itself,
    `local:credential`.
  - FROM `client.auth.accounts.unlink({ providerId, accountId })` → TO
    `unlink({ accountId })`, where `accountId` is now the account ROW id (the `id`
    from `accounts.list()`), matching better-auth's narrowed body.
    `accounts.list()` returns `issuer` + `providerAccountId` in place of
    `accountId`.

  **Existing deployments:** rows written before 1.7 have no issuer and are
  invisible to sign-in until stamped. The auth plugin now runs an idempotent
  boot-time backfill that stamps what it can derive — `local:credential` for
  password accounts, `local:oauth:<providerId>` for configured social providers,
  and the registered IdP's real `iss` from `sys_sso_provider` for federated ones.
  Accounts from a federated IdP that is no longer registered cannot be derived;
  they are logged with their provider id and row count rather than guessed, and
  those users cannot sign in through that provider until the row is stamped with
  the IdP's issuer or removed so a fresh login re-links it.

  **Also required by 1.7:** `SecondaryStorage` gained two mandatory methods, both
  now implemented over the kernel cache service — `getAndDelete` (single-use
  verification values) and `increment` (fixed-window rate-limit counter;
  `rateLimit.storage: 'secondary-storage'` throws at boot without it).

  The rest of #3517's production-dependency batch rides along: `@oclif/core`
  4.13.0, `@hono/node-server` 2.0.12, `hono` 4.12.32, `tar` 7.5.22, `jose` 6.2.4,
  `pinyin-pro` 3.28.2, plus the private docs app's fumadocs/next/react bumps.

- 4e9e184: chore(deps): OSV security batch — bump tar to ^7.5.21 (GHSA-r292-9mhp-454m) and
  js-yaml to ^5.2.2 (GHSA-pm4m-ph32-ghv5)

  Both are declared-range bumps to the patched releases, so downstream installs
  resolve the fixed versions from the published manifests, not just this
  workspace's lockfile. The same batch clears the remaining transitive advisories
  (next 16.2.11 in apps/docs; workspace overrides for brace-expansion, sharp,
  react-router, @sveltejs/kit, @hono/node-server) — those live in pnpm-workspace.yaml
  and the private docs app, which do not ship.

## 16.1.0

## 16.0.0

### Minor Changes

- 3f218e4: feat(create-objectstack): the blank scaffold ships the three generic connector executors by default

  `npm create objectstack` now generates an `objectstack.config.ts` that wires the
  `rest`, `openapi`, and `mcp` connector executor plugins (ADR-0022/0023/0024 +
  ADR-0097) into `plugins:`, alongside `requires: ['automation']`. This closes the
  last authoring gap in the ADR-0097 promise that integrations are expressible
  **and executable** as pure metadata: an author (human or AI) can now add a
  declarative `connectors:` entry naming `provider: 'rest' | 'openapi' | 'mcp'`
  and have it materialize into a live, dispatchable connector at boot — with no
  host-code edit.

  - `plugins:` — `new ConnectorRestPlugin()`, `new ConnectorOpenApiPlugin()`,
    `new ConnectorMcpPlugin()` (zero-arg = contribute the provider factory only).
  - `requires: ['automation']` — the automation service performs the
    materialization and owns the registry the executors register into. It is also
    a hard dependency of the connector plugins, so a scaffold that lists them in
    `plugins:` without it fails boot; automation ships transitively via
    `@objectstack/cli`.
  - deps — `@objectstack/connector-rest`, `@objectstack/connector-openapi`,
    `@objectstack/connector-mcp`.
  - Security (#3055): declarative `mcp` stdio transports stay denied by default —
    opt in per host with `new ConnectorMcpPlugin({ declarativeStdio: ['node'] })`.

  Brand connectors (Slack, …) remain marketplace/opt-in.

### Patch Changes

- 83e8f7d: feat(mcp): decouple the stdio auto-start switch from the HTTP surface + surface the MCP endpoint on `os dev` boot (#3167)

  The MCP HTTP surface (`/api/v1/mcp`) and the long-lived stdio transport used to
  share one env var: `OS_MCP_SERVER_ENABLED=true` turned the HTTP surface on **and**
  silently auto-started the stdio transport — which bridges the raw metadata service

  - data engine with no per-request principal (unscoped). An operator setting it to
    "make sure MCP is on" got an unscoped transport as a side effect.

  * **`@objectstack/types`** — new `resolveMcpStdioAutoStart()`. Stdio auto-start is
    now its own switch, `OS_MCP_STDIO_ENABLED` (default off); `OS_MCP_SERVER_ENABLED`
    governs only the HTTP surface. The legacy `OS_MCP_SERVER_ENABLED=true` trigger
    still starts stdio for one release, flagged as deprecated. `=false` is unchanged
    (it only ever gated HTTP).
  * **`@objectstack/mcp`** — `MCPServerPlugin.start()` gates stdio on the new switch
    and logs a one-time deprecation warning when started via the legacy alias.
  * **`@objectstack/cli`** — `os dev` now prints the MCP endpoint, the agent-skill
    URL, and a ready-to-paste `claude mcp add` command on boot (gated on the HTTP
    surface being on), so the "an agent operates the app it's building" loop is
    discoverable at dev time.
  * **`create-objectstack`** — the blank scaffold README documents that the app is
    itself an MCP server (the serve side), distinct from the consume-side connector.

- 3b6ef8a: Scaffolded projects ship with a `.gitignore` again — `npx create-objectstack` produced none, leaving `node_modules/` and `.env` un-ignored for every new user.

  `npm pack` / `pnpm pack` strip `.gitignore` from a tarball unconditionally, at every depth. The blank template committed one at `src/templates/blank/.gitignore` and the build faithfully copied it to `dist/templates/blank/.gitignore`, but `files: ["dist"]` publishing dropped it on the way to the registry — so the file was present in the repo, present in every local build, and absent from all 11 files of a real scaffold. Verified against the published 15.1.1 tarball, which ships `dist/templates/blank/.dockerignore` and no `.gitignore`.

  The template is now committed as `_gitignore` (a name npm does not strip) and restored to `.gitignore` when the template is copied, via a `TEMPLATE_FILE_ALIASES` map in the new `template-copy.ts`. Only `.gitignore` is aliased: the strip list is `.gitignore` and `.npmrc`, not "every dotfile" — `.dockerignore` packs fine and stays literal.

  The restored ignore rules also cover `.env` / `.env.*`, which they never did. The template README has users write `OS_AUTH_SECRET` and `OS_SECRET_KEY` into a `.env`, and `docker-compose.yml` calls that file "never committed" — but only the prose said so, and `.dockerignore` was the only file that listed it.

  A packing ratchet in `template-consistency.test.ts` guards both halves: it packs the real package, scaffolds from the extracted tarball with the real copy logic, and asserts every template file lands under its intended name. Source-level assertions cannot see this class of bug — the file only vanishes at publish.

- 3a8ce9d: fix(create-objectstack): the blank scaffold declares pnpm build approvals, so a fresh `pnpm install` no longer exits 1 on pnpm 11

  pnpm 11 turned an unapproved dependency build script from a warning into a hard
  error. The blank template declared no build approvals, so the very first command
  a new user runs failed on any current pnpm:

  ```
  npx create-objectstack myapp && cd myapp && pnpm install
  # [ERR_PNPM_IGNORED_BUILDS] Ignored build scripts: better-sqlite3@12.11.1, esbuild@0.28.1
  # exit 1
  ```

  The scaffold now ships a `pnpm-workspace.yaml` approving the two packages it
  actually depends on building — `better-sqlite3` (the native sqlite driver behind
  `@objectstack/driver-sql`) and `esbuild` (compiles `objectstack.config.ts`).

  Both approval keys are present because pnpm reads them by version, and neither
  alone covers the supported range:

  - `allowBuilds` (a package → boolean map) — the only key pnpm 11 honors, and
    understood back to pnpm 10.31. `onlyBuiltDependencies` alone still errors.
  - `onlyBuiltDependencies` (a list) — pnpm 10.0–10.30, which ignore `allowBuilds`.

  npm and yarn ignore the file, so the npm install path is unaffected. Both
  packages ship prebuilt binaries, so this was an install-time hard stop rather
  than a runtime defect — the project ran fine once installed.

  This is the #3091 failure class (in-repo settings masking what users resolve)
  and was caught by the publish smoke gate added in #3100, which installs the
  release candidate the way a user does — on whatever pnpm corepack hands a fresh
  machine.

- 809214f: Stop leaking repo-internal skills into scaffolded projects. The scaffolder (and the docs) advertised `npx skills add objectstack-ai/objectstack --all`, and the skills CLI's `--all` implies `--skill '*'` — which includes even `metadata.internal` skills — so repo-internal tooling like `.claude/skills/dogfood-verification` landed in every new project's `.agents/skills/`. All install commands are now scoped to the published catalog via the `/skills` subpath (`npx skills add objectstack-ai/objectstack/skills --all`), the internal skill is additionally marked `metadata.internal: true` to hide it from interactive discovery, and a template-consistency ratchet plus a scaffold-e2e assertion keep the boundary from regressing.

## 16.0.0-rc.1

## 16.0.0-rc.0

### Minor Changes

- 3f218e4: feat(create-objectstack): the blank scaffold ships the three generic connector executors by default

  `npm create objectstack` now generates an `objectstack.config.ts` that wires the
  `rest`, `openapi`, and `mcp` connector executor plugins (ADR-0022/0023/0024 +
  ADR-0097) into `plugins:`, alongside `requires: ['automation']`. This closes the
  last authoring gap in the ADR-0097 promise that integrations are expressible
  **and executable** as pure metadata: an author (human or AI) can now add a
  declarative `connectors:` entry naming `provider: 'rest' | 'openapi' | 'mcp'`
  and have it materialize into a live, dispatchable connector at boot — with no
  host-code edit.

  - `plugins:` — `new ConnectorRestPlugin()`, `new ConnectorOpenApiPlugin()`,
    `new ConnectorMcpPlugin()` (zero-arg = contribute the provider factory only).
  - `requires: ['automation']` — the automation service performs the
    materialization and owns the registry the executors register into. It is also
    a hard dependency of the connector plugins, so a scaffold that lists them in
    `plugins:` without it fails boot; automation ships transitively via
    `@objectstack/cli`.
  - deps — `@objectstack/connector-rest`, `@objectstack/connector-openapi`,
    `@objectstack/connector-mcp`.
  - Security (#3055): declarative `mcp` stdio transports stay denied by default —
    opt in per host with `new ConnectorMcpPlugin({ declarativeStdio: ['node'] })`.

  Brand connectors (Slack, …) remain marketplace/opt-in.

### Patch Changes

- 83e8f7d: feat(mcp): decouple the stdio auto-start switch from the HTTP surface + surface the MCP endpoint on `os dev` boot (#3167)

  The MCP HTTP surface (`/api/v1/mcp`) and the long-lived stdio transport used to
  share one env var: `OS_MCP_SERVER_ENABLED=true` turned the HTTP surface on **and**
  silently auto-started the stdio transport — which bridges the raw metadata service

  - data engine with no per-request principal (unscoped). An operator setting it to
    "make sure MCP is on" got an unscoped transport as a side effect.

  * **`@objectstack/types`** — new `resolveMcpStdioAutoStart()`. Stdio auto-start is
    now its own switch, `OS_MCP_STDIO_ENABLED` (default off); `OS_MCP_SERVER_ENABLED`
    governs only the HTTP surface. The legacy `OS_MCP_SERVER_ENABLED=true` trigger
    still starts stdio for one release, flagged as deprecated. `=false` is unchanged
    (it only ever gated HTTP).
  * **`@objectstack/mcp`** — `MCPServerPlugin.start()` gates stdio on the new switch
    and logs a one-time deprecation warning when started via the legacy alias.
  * **`@objectstack/cli`** — `os dev` now prints the MCP endpoint, the agent-skill
    URL, and a ready-to-paste `claude mcp add` command on boot (gated on the HTTP
    surface being on), so the "an agent operates the app it's building" loop is
    discoverable at dev time.
  * **`create-objectstack`** — the blank scaffold README documents that the app is
    itself an MCP server (the serve side), distinct from the consume-side connector.

- 3b6ef8a: Scaffolded projects ship with a `.gitignore` again — `npx create-objectstack` produced none, leaving `node_modules/` and `.env` un-ignored for every new user.

  `npm pack` / `pnpm pack` strip `.gitignore` from a tarball unconditionally, at every depth. The blank template committed one at `src/templates/blank/.gitignore` and the build faithfully copied it to `dist/templates/blank/.gitignore`, but `files: ["dist"]` publishing dropped it on the way to the registry — so the file was present in the repo, present in every local build, and absent from all 11 files of a real scaffold. Verified against the published 15.1.1 tarball, which ships `dist/templates/blank/.dockerignore` and no `.gitignore`.

  The template is now committed as `_gitignore` (a name npm does not strip) and restored to `.gitignore` when the template is copied, via a `TEMPLATE_FILE_ALIASES` map in the new `template-copy.ts`. Only `.gitignore` is aliased: the strip list is `.gitignore` and `.npmrc`, not "every dotfile" — `.dockerignore` packs fine and stays literal.

  The restored ignore rules also cover `.env` / `.env.*`, which they never did. The template README has users write `OS_AUTH_SECRET` and `OS_SECRET_KEY` into a `.env`, and `docker-compose.yml` calls that file "never committed" — but only the prose said so, and `.dockerignore` was the only file that listed it.

  A packing ratchet in `template-consistency.test.ts` guards both halves: it packs the real package, scaffolds from the extracted tarball with the real copy logic, and asserts every template file lands under its intended name. Source-level assertions cannot see this class of bug — the file only vanishes at publish.

- 3a8ce9d: fix(create-objectstack): the blank scaffold declares pnpm build approvals, so a fresh `pnpm install` no longer exits 1 on pnpm 11

  pnpm 11 turned an unapproved dependency build script from a warning into a hard
  error. The blank template declared no build approvals, so the very first command
  a new user runs failed on any current pnpm:

  ```
  npx create-objectstack myapp && cd myapp && pnpm install
  # [ERR_PNPM_IGNORED_BUILDS] Ignored build scripts: better-sqlite3@12.11.1, esbuild@0.28.1
  # exit 1
  ```

  The scaffold now ships a `pnpm-workspace.yaml` approving the two packages it
  actually depends on building — `better-sqlite3` (the native sqlite driver behind
  `@objectstack/driver-sql`) and `esbuild` (compiles `objectstack.config.ts`).

  Both approval keys are present because pnpm reads them by version, and neither
  alone covers the supported range:

  - `allowBuilds` (a package → boolean map) — the only key pnpm 11 honors, and
    understood back to pnpm 10.31. `onlyBuiltDependencies` alone still errors.
  - `onlyBuiltDependencies` (a list) — pnpm 10.0–10.30, which ignore `allowBuilds`.

  npm and yarn ignore the file, so the npm install path is unaffected. Both
  packages ship prebuilt binaries, so this was an install-time hard stop rather
  than a runtime defect — the project ran fine once installed.

  This is the #3091 failure class (in-repo settings masking what users resolve)
  and was caught by the publish smoke gate added in #3100, which installs the
  release candidate the way a user does — on whatever pnpm corepack hands a fresh
  machine.

- 809214f: Stop leaking repo-internal skills into scaffolded projects. The scaffolder (and the docs) advertised `npx skills add objectstack-ai/objectstack --all`, and the skills CLI's `--all` implies `--skill '*'` — which includes even `metadata.internal` skills — so repo-internal tooling like `.claude/skills/dogfood-verification` landed in every new project's `.agents/skills/`. All install commands are now scoped to the published catalog via the `/skills` subpath (`npx skills add objectstack-ai/objectstack/skills --all`), the internal skill is additionally marked `metadata.internal: true` to hide it from interactive discovery, and a template-consistency ratchet plus a scaffold-e2e assertion keep the boundary from regressing.

## 15.1.1

## 15.1.0

### Minor Changes

- f531a26: feat(protocol): complete ADR-0087 — load-seam handshake, chain backfill 12–15, release artifacts (#2643)

  Closes the remaining ADR-0087 gaps (see the ADR's as-built Addendum):

  - **P0 load seams (D1).** The protocol handshake now runs on the boot-time
    durable-package rehydration path (`@objectstack/service-package` refuses an
    incompatible `sys_packages` row with the structured `OS_PROTOCOL_INCOMPATIBLE`
    diagnostic and keeps booting) and on `AppPlugin` for code-defined stacks
    (fail-fast before the manifest is decomposed). `objectstack lint` gains
    `protocol/missing-engines-range` (warning + fix-it) and the
    `create-objectstack` blank template stamps `engines: { protocol: '^<major>' }`
    (re-stamped at version time by `scripts/sync-template-versions.mjs`) — the
    two ends of the grandfathering ratchet.
  - **Chain backfill (D2/D3).** `MetadataConversion.retiredFromLoadPath`
    implements the load-window's second half (retired entries replay only via
    `migrate meta` / fixture CI). Steps 12–15 land: the `api.requireAuth` flip
    (semantic), the ADR-0090 wave (3 retired conversions + 5 semantic TODOs), the
    `BookAudience` rename (retired conversion), and the ADR-0089 visibility
    unification (`visibleOn`/`visibility` → `visibleWhen` as LIVE load-window
    conversions) + the `.strict()` flip (semantic). The protocol-11
    `compactLayout` → `highlightFields` rename is backfilled as a retired step-11
    conversion. `migrate meta --from 10` now reaches protocol 15.
  - **Release artifacts (D4).** `spec-changes.json` is generated from the
    registries (`gen:spec-changes`, CI drift-checked), ships in the npm artifact
    together with `api-surface.json`, and is attached to each `@objectstack/spec`
    GitHub Release with `added[]`/`removed[]` filled from the api-surface diff
    against the previously published release. The upgrade guide
    (`docs/protocol-upgrade-guide.md`) is generated from the same registries and
    CI drift-checked — a projection that cannot drift.

- f531a26: Scaffolded projects are now container-ready out of the box: the `blank` template ships a `Dockerfile` (two-stage build onto the official `ghcr.io/objectstack-ai/objectstack` runtime image), a `docker-compose.yml` (app + Postgres single-host stack), and a `.dockerignore`, plus a Deploy section in the project README. `docker build -t my-app .` works immediately after `npm create objectstack`.

## 15.0.0

## 14.8.0

### Patch Changes

- eaff014: Scaffolded projects now install the current framework release instead of a stale major. The bundled `blank` template had `^6.0.0` ranges frozen in while the registry was publishing 14.x, so `npm create objectstack` produced a project eight majors behind the docs — and the template's code no longer compiled against 14.x anyway (`Field.longText` removed, `api.rest` no longer a `defineStack` key, `sharingModel` now required by the ADR-0090 security gate). The template is updated to the current API, and the scaffolder now rewrites every `@objectstack/*` range in the generated `package.json` to `^<its own version>` (all packages version in lockstep), so generated projects track the release even if the committed template drifts again. A consistency test ratchets the template's major and the README's template table against the registry. The template README also documents the seeded dev-admin sign-in that data-API curls need.

## 14.7.0

## 14.6.0

## 14.5.0

## 14.4.0

## 14.3.0

## 14.2.0

## 14.1.0

## 14.0.0

## 13.0.0

## 12.6.0

## 12.5.0

## 12.4.0

## 12.3.0

## 12.2.0

## 12.1.0

## 12.0.0

## 11.10.0

## 11.9.0

## 11.8.0

## 11.7.0

## 11.6.0

## 11.5.0

## 11.4.0

## 11.3.0

## 11.2.0

## 11.1.0

## 11.0.0

## 10.3.0

## 10.2.0

## 10.1.0

### Minor Changes

- 7cf283a: Make `os validate` the author-time verification gate and steer scaffolds toward it.

  - **`os validate`** now runs the same CEL/predicate gate as `os build`/`os compile`
    (ADR-0032): every `visible`/`disabled`/`requiredWhen`/validation/flow/sharing
    predicate is checked for CEL syntax and `record.<field>` existence on the target
    object. It already ran the protocol schema and widget-binding checks; the
    expression gate closes the gap so a bare field ref (`done` instead of
    `record.done`) — which silently hides an action on every record at runtime
    (#2183/#2185) — fails validation instead of shipping. `os validate` is now a
    read-only superset of the build's checks (no artifact emitted).
  - **`create-objectstack`** now emits an `AGENTS.md` (and `.github/copilot-instructions.md`)
    into every generated project instructing coding agents to run `npm run validate`
    after editing metadata, aligns the blank template's `dev`/`start` scripts with the
    example apps (`objectstack dev`/`objectstack start`), and sharpens the post-create
    "Next steps" output.

## 10.0.0

## 9.11.0

## 9.10.0

## 9.9.1

## 9.9.0

## 9.8.0

## 9.7.0

## 9.6.0

## 9.5.1

## 9.5.0

## 9.4.0

## 9.3.0

## 9.2.0

## 9.1.0

## 9.0.1

## 9.0.0

## 8.0.1

## 8.0.0

## 7.9.0

## 7.8.0

## 7.7.0

## 7.6.0

## 7.5.0

## 7.4.1

## 7.4.0

## 7.3.0

## 7.2.1

## 7.2.0

## 7.1.0

## 7.0.0

## 6.9.0

## 6.8.1

## 6.8.0

## 6.7.1

## 6.7.0

## 6.6.0

## 6.5.1

## 6.5.0

## 6.4.0

### Patch Changes

- 15fc484: Upgrade `@object-ui/*` packages to **v6.0**.

  - `@objectstack/cli`: `@object-ui/console` and `@object-ui/studio` from `^5.4.2` → `^6.0.0` — bundled Studio + Console assets now ship the v6 UI shell (new design language, refreshed sidebar, redesigned record header).
  - `@objectstack/account`: `@object-ui/i18n` from `^5.4.2` → `^6.0.0` — i18n runtime now matches the v6 console/studio API.
  - Root devDependency `@object-ui/console` from `^5.4.2` → `^6.0.0` so workspace scripts and the docs build pick up v6.
  - `create-objectstack`: `tar` from `^7.4.3` → `^7.5.15` (security + perf fixes when unpacking remote templates).

  **Heads-up for consumers:** `@object-ui/*` v6 is a major release of the bundled UI; pages rendered through the CLI's `studio` / `console` mounts may look different from v5. The protocol surface is unchanged.

## 6.3.0

## 6.2.0

## 6.1.1

## 6.1.0

## 6.0.0

## 5.2.0

## 5.1.0

## 5.0.0

## 4.2.0

## 4.1.1

## 4.1.0

## 4.0.5

### Patch Changes

- 15e0df6: chore: unify all package versions to a single patch release

## 4.0.4

## 4.0.3

## 4.0.2

## 4.0.0

## 3.3.1

## 3.3.0

## 3.2.9

## 3.2.8

## 3.2.7

## 3.2.6

## 3.2.5

## 3.2.4

## 3.2.3

## 3.2.2

## 3.2.1

## 3.2.0

## 3.1.1

## 3.1.0

## 3.0.11

## 3.0.10

## 3.0.9

## 3.0.8
