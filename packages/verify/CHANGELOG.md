# @objectstack/verify

## 19.2.0

### Minor Changes

- 00da482: feat(datasource)!: a MongoDB database, and an in-memory datasource, are refused
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — the published skills are updated for this removal on their own card (#47621)
  
  <!-- adr-0087: registered datasource-mongodb-and-memory-drivers-refused -->
  
  **BREAKING** ObjectStack no longer opens MongoDB, and no longer opens the in-memory (mingo) driver as a datasource. Nothing is opened in place of either one, and the data in MongoDB is not touched.
  
  | FROM | TO |
  | --- | --- |
  | `OS_DATABASE_URL=mongodb://…` or `mongodb+srv://…` | `OS_DATABASE_URL=postgres://…` or `mysql://…`, after moving the data |
  | `OS_DATABASE_DRIVER=mongodb`, `--database-driver mongodb` | `postgres` or `mysql`, or leave it out and let the URL decide |
  | the `databaseDriver: 'mongodb'` option of the standalone stack | `'postgres'` or `'mysql'`, or leave it out |
  | a datasource with `driver: 'mongodb'`, managed or external | the same datasource on `driver: 'postgres'` or `driver: 'mysql'`, after moving the data |
  | a datasource with `driver: 'memory'` | `driver: 'sqlite'` with `config: { filename: ':memory:' }` |
  
  To move the data first, follow https://objectstack.ai/docs/deployment/move-from-mongodb
  
  - The URL, the variable and the flag get one refusal. It names PostgreSQL and MySQL and links the page above. It shows no address and no credentials.
  - A datasource **declared in code** that an object is bound to stops the start, as any declared datasource that cannot be opened does. A managed one that nothing is bound to never stops it: with `autoConnect: true` the refusal is reported and the server starts, and without it the datasource is not opened at all. An external one (`schemaMode: 'external'` or `'validate-only'`) is opened with or without `autoConnect`, so the refusal stops the start when `external.validation.onMismatch` is `'fail'`, the default. With `'warn'` or `'ignore'`, and nothing bound to it, the refusal is reported and the server starts.
  - A datasource **stored from Setup** never stops the start. It is still listed, with its credentials withheld. It can be edited, switched off, moved to another driver and deleted.
  - Setup no longer offers either driver. Setup and the `/api/v1/datasources` API refuse to create a datasource on one, to move one onto one, and to test a connection on one. One saved through the metadata API is stored and not opened: its connection gives the same refusal.
  - `objectstack verify` no longer runs a datasource on either driver on an in-memory stand-in. It refuses it as `objectstack start` does. This is also the rule in this release for `driver: 'memory'`, which the note on development and verify running on SQLite only still describes as running on a stand-in under verify and opening outside it. `objectstack db clean` refuses a URL of either one in the same words. The messages of `os db clean` name the database without its credentials.
  - Removed from `@objectstack/service-datasource`: `missingMongodbDriverMessage`, `MONGODB_DRIVER_PACKAGE`, `MONGODB_DRIVER_INSTALL_COMMAND`, `POOL_UNREAD_KEYS_BY_DRIVER`, `unreadPoolKeys` and `unreadPoolKeysMessage`. They described the driver that is no longer opened, and nothing replaces them.

### Patch Changes

- 0dba0fb: feat(service-datasource,plugin-dev,verify)!: development and verify run on SQLite only, and refuse when it cannot load
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  Skills-docs: none — no published skill names `databaseDriver: 'memory'`, the third engine of the SQLite fallback, or the database `DevPlugin` assembles
  
  Development used to have a third database behind the two builds of SQLite: an in-memory document store that treats filters, types and unwritten columns differently, so an app could pass there and fail on its real database. It is gone from `os dev`, from `DevPlugin` and from `@objectstack/verify`.
  
  **BREAKING**
  
  - **A development start where neither build of SQLite loads is refused.** Before, it ran on the document store with a warning. The refusal gives both load failures and the commands that repair them, `npm rebuild better-sqlite3` (`pnpm rebuild better-sqlite3`) or `npm install @objectstack/driver-sqlite-wasm`. `os db clean` and `DevPlugin` refuse the same way. A direct caller of `resolveSqliteDriver` gets it as `SqliteEngineUnavailableError`, exported by `@objectstack/service-datasource`; a boot throws the connection service's error with the same text. Native SQLite still comes first, with WASM SQLite behind it.
  - **`bootStack(config, { databaseDriver: 'memory' })` of `@objectstack/verify` is refused** with `INVALID_REQUEST` (400), and the type no longer admits it.
    - FROM `bootStack(config, { databaseDriver: 'memory' })`
    - TO `bootStack(config)`
  - **A managed datasource an app declares with `driver: 'memory'` runs on SQLite under verify**, as every other managed datasource already did. The declaration stays valid, and outside verify it still opens the in-memory driver.
  - **`NATIVE_SQLITE_MEMORY_FALLBACK_WARNING` is no longer exported** by `@objectstack/service-datasource`, and `SqliteFallbackEngine` no longer has `'memory'`. FROM a check on `resolved.engine === 'memory'` TO a catch of `SqliteEngineUnavailableError`.
  
  `DevPlugin` keeps its data in an in-memory SQLite database, empty at every start, and closes it when the stack stops. It now has a database under the `isolated` tenancy posture too, where the document store refused to be built and the stack ran without one. `@objectstack/plugin-dev` no longer installs `@objectstack/driver-memory`: an app that imports it has to declare it. The kernel service `driver.com.objectstack.driver.memory` is gone with it: the engine's default driver is the one to ask for. `DevPlugin` opens no database where the host mounts a `DefaultDatasourcePlugin`, before it, after it or in `extraPlugins`, and puts none in its place when that one cannot be opened: the boot is refused. It opens none either where a driver service is registered before it, other than an OData service or the `telemetry` store. A host whose driver is registered later turns DevPlugin's database off with `services: { driver: false }`.
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key or stored value changes, and `driver: 'memory'` in a datasource stays valid; what narrows is a test-harness option, one exported constant and one union member, which the compiler reports at the caller, and a development start with no loadable SQLite, which names its own repair -->
- 7791a05: A server can start its apps without their seed data: set `OS_SKIP_SEED_DATA=1`.
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Before, every start loaded the seed data of the apps the server starts itself, and the only way around it was a seed locale no dataset names, which printed a warning and counted an error at every start. With the setting none of it is loaded, and the start says so in one line: `Seeds:   not loaded, OS_SKIP_SEED_DATA is set (<app>)`. `GET /api/v1/ready` answers `seed: "settled"`, as after a seed that loaded.
  
  - It covers the start, the rows a new organization gets, and objects added while `os dev` runs. A package somebody installs works as before.
  - Rows already in the database are neither deleted nor updated, not even by an `upsert` dataset.
  - Keep it set: the first start without it loads the seed data. It leaves out every dataset but those with `sample: false`, the key for rows an app needs to work.
  - `os verify` reports such a seed as not run, with the name of the setting.
  - The refusal of an `OS_SEED_LOCALE` no dataset names now also names this setting.
  
  Without the setting nothing changes.
- 43bc4f3: feat(packages): an app can say which of its seed rows are no sample data
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  - New optional key `sample: false` on a seed dataset: the app needs these rows on every installation, such as a settings record. A dataset without the key is sample data, as before.
  - A package marks as needed only data of its own objects. `os validate`, `os build` and `os lint` refuse the key on a dataset of any other object (`seed-needed-object-not-own`), and the install answers `422 VALIDATION_ERROR`. Leave the key away there.
  - The marketplace's install preview names what comes without asking: how many records the app needs, and for which objects, also when the sample data is left out. The dialog for a cloud environment does so for an unmanaged copy only.
  - "Purge sample data" leaves the rows of such a dataset, and the sample-data counts leave them out. An upgrade after a purge loads the missing ones, and an install without sample data loads them too: an unmanaged copy, an install that holds its samples because an earlier one left some, and an app restored into an empty database.
  - An organization that purged before its app declared the key gets the rows back with the next version, with the values of the seed. A row a person had deleted before that purge comes back once as well.
  - A server started with `OS_SKIP_SEED_DATA=1` loads these rows, and leaves out every other dataset. The banner then says `sample data not loaded`.
  - `os validate`, `os build` and `os lint` warn when such a row links to a sample row (`seed-needed-row-names-sample`). After a purge, and on a load without the sample data, an optional link stays empty and is no error.
  - An earlier server refuses the key: it installs the package and loads none of its seed data, or does not start on the app's artifact. Set `engines.platform` to the first version that has the key. Servers enforce that range from 19.2.0 on, so name the needed release in your release notes for an older one.
  - In the install answer, `seeded.objects` marks these rows with `sample: false`, and an unmanaged copy's answer carries `objects` when it has any.
- Updated dependencies [0dbdacf]
- Updated dependencies [9970ce6]
- Updated dependencies [91be287]
- Updated dependencies [c72659f]
- Updated dependencies [7063689]
- Updated dependencies [521c92f]
- Updated dependencies [713bbf4]
- Updated dependencies [437cdfb]
- Updated dependencies [41da329]
- Updated dependencies [3aeb26d]
- Updated dependencies [0c0078b]
- Updated dependencies [87dad36]
- Updated dependencies [fdda891]
- Updated dependencies [c3d6cf3]
- Updated dependencies [aa0da79]
- Updated dependencies [67a44af]
- Updated dependencies [4faf763]
- Updated dependencies [302932b]
- Updated dependencies [5e90653]
- Updated dependencies [a207024]
- Updated dependencies [a207024]
- Updated dependencies [fd5087b]
- Updated dependencies [85a7bb0]
- Updated dependencies [ff646b0]
- Updated dependencies [3e1cec3]
- Updated dependencies [24c595b]
- Updated dependencies [8296b7c]
- Updated dependencies [78d61fd]
- Updated dependencies [9eff509]
- Updated dependencies [4726a12]
- Updated dependencies [2a8516c]
- Updated dependencies [404eae1]
- Updated dependencies [1e512c5]
- Updated dependencies [404eae1]
- Updated dependencies [b7206da]
- Updated dependencies [05f40d8]
- Updated dependencies [e9d3bb0]
- Updated dependencies [11ce6fe]
- Updated dependencies [11ce6fe]
- Updated dependencies [3a9ac08]
- Updated dependencies [8c1dfcb]
- Updated dependencies [0a06be2]
- Updated dependencies [2a5112e]
- Updated dependencies [8296b7c]
- Updated dependencies [a8a5983]
- Updated dependencies [3ff5279]
- Updated dependencies [af22a25]
- Updated dependencies [3422820]
- Updated dependencies [5c636b4]
- Updated dependencies [749572f]
- Updated dependencies [7ec34dd]
- Updated dependencies [15ebac5]
- Updated dependencies [15ebac5]
- Updated dependencies [24b68c3]
- Updated dependencies [63a5c22]
- Updated dependencies [1bfadf1]
- Updated dependencies [437ffc9]
- Updated dependencies [8c38052]
- Updated dependencies [b860a6a]
- Updated dependencies [4955acc]
- Updated dependencies [eb32ecb]
- Updated dependencies [d960e5f]
- Updated dependencies [556bb39]
- Updated dependencies [96c6120]
- Updated dependencies [bad4860]
- Updated dependencies [ae75db0]
- Updated dependencies [6928055]
- Updated dependencies [46476b7]
- Updated dependencies [fef6f8c]
- Updated dependencies [224fb08]
- Updated dependencies [4f30195]
- Updated dependencies [9c6edae]
- Updated dependencies [e1bcb2f]
- Updated dependencies [739f3bb]
- Updated dependencies [92555c9]
- Updated dependencies [cf4d623]
- Updated dependencies [62a49ab]
- Updated dependencies [ff843bd]
- Updated dependencies [aeebc97]
- Updated dependencies [a063e81]
- Updated dependencies [dac45cc]
- Updated dependencies [479b934]
- Updated dependencies [14cb1d3]
- Updated dependencies [8048c27]
- Updated dependencies [3680894]
- Updated dependencies [dfd8b9c]
- Updated dependencies [3287297]
- Updated dependencies [2db828a]
- Updated dependencies [9d3e216]
- Updated dependencies [bf7eb47]
- Updated dependencies [818cffa]
- Updated dependencies [01c9835]
- Updated dependencies [75a9c93]
- Updated dependencies [c2488a8]
- Updated dependencies [99aab2b]
- Updated dependencies [ef83862]
- Updated dependencies [2a37b2e]
- Updated dependencies [2d21b0b]
- Updated dependencies [5b2dc44]
- Updated dependencies [e1792a8]
- Updated dependencies [1998006]
- Updated dependencies [4193be5]
- Updated dependencies [bc71754]
- Updated dependencies [4aad016]
- Updated dependencies [27aab87]
- Updated dependencies [e552f22]
- Updated dependencies [cfbcd7e]
- Updated dependencies [a83771c]
- Updated dependencies [90963c1]
- Updated dependencies [b81fad2]
- Updated dependencies [567fdbb]
- Updated dependencies [5fe871a]
- Updated dependencies [dfb8af1]
- Updated dependencies [27538f2]
- Updated dependencies [85c7bbe]
- Updated dependencies [69e679e]
- Updated dependencies [f211048]
- Updated dependencies [b860a6a]
- Updated dependencies [1241145]
- Updated dependencies [a78107c]
- Updated dependencies [c661630]
- Updated dependencies [fb8a746]
- Updated dependencies [dbe23c6]
- Updated dependencies [c9bb544]
- Updated dependencies [8a95139]
- Updated dependencies [fa9bcef]
- Updated dependencies [05736ae]
- Updated dependencies [8b894cb]
- Updated dependencies [0dba0fb]
- Updated dependencies [0c0f484]
- Updated dependencies [00da482]
- Updated dependencies [558c373]
- Updated dependencies [449258f]
- Updated dependencies [ee53bc9]
- Updated dependencies [2d9df1c]
- Updated dependencies [774578e]
- Updated dependencies [cfca57f]
- Updated dependencies [8033542]
- Updated dependencies [c1ec880]
- Updated dependencies [9e695fb]
- Updated dependencies [1a724e2]
- Updated dependencies [c254a68]
- Updated dependencies [6056790]
- Updated dependencies [941f36d]
- Updated dependencies [8cb6d3c]
- Updated dependencies [98454d1]
- Updated dependencies [26f9058]
- Updated dependencies [a77e0c7]
- Updated dependencies [65d1718]
- Updated dependencies [4d92e6c]
- Updated dependencies [5517ee6]
- Updated dependencies [4eba238]
- Updated dependencies [719a504]
- Updated dependencies [9b6167a]
- Updated dependencies [c221ed3]
- Updated dependencies [86249f2]
- Updated dependencies [8a3c733]
- Updated dependencies [fc92fa5]
- Updated dependencies [b312b75]
- Updated dependencies [79a036e]
- Updated dependencies [0790d3a]
- Updated dependencies [d74f4a1]
- Updated dependencies [dd4fc98]
- Updated dependencies [0fca788]
- Updated dependencies [67b6eda]
- Updated dependencies [645460a]
- Updated dependencies [ee3c5f9]
- Updated dependencies [e870cd7]
- Updated dependencies [5c4bd90]
- Updated dependencies [bf034e4]
- Updated dependencies [4186391]
- Updated dependencies [f20ca08]
- Updated dependencies [7791a05]
- Updated dependencies [6636b26]
- Updated dependencies [290a8ea]
- Updated dependencies [e1d1a5b]
- Updated dependencies [cd6d813]
- Updated dependencies [ecadc4a]
- Updated dependencies [6297f4d]
- Updated dependencies [30a1b49]
- Updated dependencies [667afd3]
- Updated dependencies [f595b5b]
- Updated dependencies [88eaf1e]
- Updated dependencies [fd8c895]
- Updated dependencies [50c00ff]
- Updated dependencies [3ddfef6]
- Updated dependencies [6be4052]
- Updated dependencies [d55cdd7]
- Updated dependencies [62958b6]
- Updated dependencies [9e0e9a0]
- Updated dependencies [b804e76]
- Updated dependencies [7548772]
- Updated dependencies [e492bc6]
- Updated dependencies [6835206]
- Updated dependencies [1d21d09]
- Updated dependencies [61fe86a]
- Updated dependencies [0fb167f]
- Updated dependencies [efafe9f]
- Updated dependencies [c4407f0]
- Updated dependencies [dcb7334]
- Updated dependencies [43bc4f3]
- Updated dependencies [ce435a5]
- Updated dependencies [df901f7]
- Updated dependencies [3d54f13]
- Updated dependencies [42d6800]
- Updated dependencies [60618ea]
- Updated dependencies [4d4be29]
- Updated dependencies [83fbcb3]
- Updated dependencies [438a263]
- Updated dependencies [73af3e4]
- Updated dependencies [5b4ba4c]
- Updated dependencies [fcb5470]
- Updated dependencies [b3a08cb]
- Updated dependencies [b105abe]
- Updated dependencies [e453749]
- Updated dependencies [79bb73a]
- Updated dependencies [2ef3cdd]
- Updated dependencies [5a2a148]
- Updated dependencies [d612182]
- Updated dependencies [4c276df]
- Updated dependencies [1f0727c]
- Updated dependencies [fdbb6d1]
- Updated dependencies [c69b5c7]
- Updated dependencies [b7ad9a0]
- Updated dependencies [5d9cac5]
- Updated dependencies [5db755c]
- Updated dependencies [1d26d97]
- Updated dependencies [5e32d64]
- Updated dependencies [a3f0ded]
- Updated dependencies [a4a7071]
- Updated dependencies [d346cb3]
- Updated dependencies [62daa73]
- Updated dependencies [31cda85]
- Updated dependencies [14ccb4f]
- Updated dependencies [184bd8c]
- Updated dependencies [d399068]
- Updated dependencies [6f538f9]
- Updated dependencies [2c590e0]
- Updated dependencies [399297b]
- Updated dependencies [76050a4]
- Updated dependencies [7919127]
- Updated dependencies [9aff31d]
- Updated dependencies [524c8da]
- Updated dependencies [81a66a5]
- Updated dependencies [f07a26f]
- Updated dependencies [dc2de45]
- Updated dependencies [170b083]
- Updated dependencies [fcca3b5]
- Updated dependencies [dd23f16]
- Updated dependencies [1825048]
- Updated dependencies [45bc6f2]
- Updated dependencies [edbb3a9]
- Updated dependencies [830d98d]
- Updated dependencies [84ec9ce]
- Updated dependencies [ef16051]
- Updated dependencies [0bdd8e4]
  - @objectstack/plugin-approvals@19.2.0
  - @objectstack/service-datasource@19.2.0
  - @objectstack/service-automation@19.2.0
  - @objectstack/spec@19.2.0
  - @objectstack/core@19.2.0
  - @objectstack/objectql@19.2.0
  - @objectstack/plugin-audit@19.2.0
  - @objectstack/plugin-security@19.2.0
  - @objectstack/plugin-sharing@19.2.0
  - @objectstack/service-knowledge@19.2.0
  - @objectstack/service-storage@19.2.0
  - @objectstack/types@19.2.0
  - @objectstack/trigger-schedule@19.2.0
  - @objectstack/runtime@19.2.0
  - @objectstack/rest@19.2.0
  - @objectstack/service-messaging@19.2.0
  - @objectstack/mcp@19.2.0
  - @objectstack/platform-objects@19.2.0
  - @objectstack/plugin-webhooks@19.2.0
  - @objectstack/plugin-hono-server@19.2.0
  - @objectstack/service-settings@19.2.0
  - @objectstack/plugin-auth@19.2.0
  - @objectstack/service-analytics@19.2.0
  - @objectstack/service-job@19.2.0
  - @objectstack/service-mailbox@19.2.0
  - @objectstack/metadata@19.2.0
  - @objectstack/plugin-email@19.2.0
  - @objectstack/service-segmenter@19.2.0
  - @objectstack/service-package@19.2.0
  - @objectstack/trigger-record-change@19.2.0
  - @objectstack/knowledge-pgvector@19.2.0
  - @objectstack/plugin-pinyin-search@19.2.0
  - @objectstack/service-cache@19.2.0
  - @objectstack/service-print@19.2.0
  - @objectstack/service-push@19.2.0
  - @objectstack/service-queue@19.2.0
  - @objectstack/service-realtime@19.2.0
  - @objectstack/service-record-context@19.2.0
  - @objectstack/service-sms@19.2.0
  - @objectstack/trigger-api@19.2.0

## 19.1.0

### Minor Changes

- 4c6923d: feat(spec,cli): a hook, an action and a job take their code from an exported function (`handler` with `capabilities`), and the build bundles it
  
  Clause-②: yes
  Metadata-protocol: added
  
  `handler` on a hook, a `script` action and a job now takes a function that a file in `src/logic/` (or a package's `src/PACKAGE/logic/`) exports, with `capabilities` beside it. `os build` bundles the function with everything it imports into the `body` it always wrote, so two definitions can share a routine without a copy of its text. The artifact format and the sandbox are unchanged.
  
  ```ts
  import { postMovement } from '../logic/post-movement.js';
  
  defineAction({
    name: 'post_movement', label: 'Post', type: 'script', objectName: 'stock_movement',
    handler: postMovement,
    capabilities: ['api.read', 'api.write', 'api.transaction'],
    timeoutMs: 30_000,
  });
  ```
  
  - **`capabilities` is what the script may use**, `[]` when it uses nothing. The build follows the context through helper functions, and names the call that needs a capability the list does not have.
  - **A function that cannot be bundled stops the build**, with the definition, the file and line, and the reason: an npm or Node import, a path alias, a file outside `src/`, a definition file, another package's `logic/`, an import cycle, a name the sandbox does not have, or a bundle over 32 KB (hook) or 128 KB (action, job). `os validate`, `os lint`, `os dev` and `os serve` say the same; `os serve --prebuilt`, which has no sources to bundle from, refuses the boot and names the way: build, then start the artifact. This form never falls back to a runtime module.
  - **New action keys** `handler`, `capabilities` and `timeoutMs`; new `capabilities` on a hook and a job; a job's `handler` takes a function beside the deprecated name. `capabilities` on an action was refused before with the advice to write `requiredPermissions`; that is still the key for who may run it.
  - **`bootStack(config)` of `@objectstack/verify` refuses** a configuration that holds such functions and names the way: build, then `bootStack(config, { artifact: 'dist/objectstack.json' })`.
  - The CLI depends on esbuild 0.28.2 exactly, because the text of a bundle depends on it. An app that overrides the version is warned.
  - **The kernel does not bind** a hook that has a function in `handler`, `capabilities` and no `body`. It is logged as an error, and is fatal under `strict`: such a hook would run in the server process with its list ignored.
  
  No app has to change. A hook function without `capabilities` keeps the path it had, also when a file in `logic/` exports it; the build then warns that it did not bundle the function. `os validate --strict` and `os lint --strict` exit 1 on that warning, as on any other; add `capabilities`, or write the function inline, to clear it. Every existing hook, action and job builds to the same artifact as before.
- 7f47c10: feat(print): every served boot composes the print service, so a print button reaches its door on the official image
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  `print` is a new platform capability token, on the always-on slate. `os start`, `os dev` and `os serve` now compose `PrintServicePlugin` (`@objectstack/service-print`) for every app, without the app asking; `--preset minimal` composes none. `@objectstack/cli` and `@objectstack/verify` depend on the package, so the official image carries the provider. That brings `playwright-core`, the driver library only: no browser is installed, downloaded or detected anywhere. With no engine configured the library is never loaded; with one configured, the boot probes the engine, so the library loads at start.
  
  - **No engine configured.** The print door is mounted on every boot, so a print answers `503 SERVICE_UNAVAILABLE` instead of the transport's `404 Not found`. The console reads that answer and opens the record's print page for the browser's own print. The `503` sentence for a deployment where no engine was ever configured is new (`print_engine_unconfigured`): "Records cannot be printed to a file: printing is not set up on this deployment. Ask an administrator to set it up." (zh-CN: 「无法将记录打印为文件：此部署尚未设置打印，请联系管理员设置。」). An engine that is set up and not ready keeps the existing sentence. The code and status are the same for both.
  - **Boot line.** With no engine configured, `PrintServicePlugin` now logs its remedy once at `info`, not `warn`: every deployment that does not print would otherwise warn on every start. A misconfigured or unreachable engine still warns.
  - **An app that lists the plugin itself.** It keeps that one instance, with its options; the boot composes no second. Nothing to change in such an app, and it may drop the entry.
  - **Printing to a PDF** still needs the operator's own engine: `OS_PRINT_CHROMIUM_PATH` (a Chromium in the operator's image) or `OS_PRINT_BROWSER_ENDPOINT` (a browser service they run), with `OS_PRINT_CONSOLE_URL`.
  - **Skills.** `objectstack-platform`'s `requires:` table lists `print` (always-on, `@objectstack/service-print`) with its engine variables and the browser-print fallback, and `objectstack-project`'s generated platform catalog carries the token.
- 663dbca: feat(automation)!: package-authored scheduled work runs by default; `OS_AUTOMATION_SCHEDULED_WORK_ENABLED` becomes an opt-out
  
  Clause-②: yes (narrowing)
  Metadata-protocol: semantic
  Skills-docs: none owed — no published skill states the default
  
  <!-- adr-0087: registered package-scheduled-work-runs-by-default -->
  
  **BREAKING.** With `OS_AUTOMATION_SCHEDULED_WORK_ENABLED` unset, a deployment now runs what its packages ship on a clock: flows that start on a schedule or a `timeRelative` sweep, and packaged `defineJob` jobs. Until now unset meant off, so an app that shipped a schedule looked complete and that part of it silently never ran.
  
  **Before you upgrade.** A deployment that never set the variable starts running its jobs and sweeps after the upgrade, and those can write records and send notifications. To keep them off, set the switch first:
  
  ```bash
  OS_AUTOMATION_SCHEDULED_WORK_ENABLED=false
  ```
  
  A hosted fleet sets this, or hands each kernel a `scheduledWorkPolicy`, for every environment **before** it takes this release. A deployment of several servers needs a cluster driver that they share, or the variable set to `false` on all but one: with the in-memory driver each server runs every job.
  
  - **Off stays off.** `false`, `0`, `off` and `no` turn all of it off, and the startup summary, `GET /automation/_status` and `os doctor` still say so. A host's own `scheduledWorkPolicy` still wins over the variable and over the default.
  - **A mistyped value stays off, and is now reported.** Any other value, an empty one included, reads as off. The log and `os doctor` warn with the value, and so does the startup summary where a time-triggered flow is held back.
  - **`isolated` tenancy.** A pull job that declares no `organization` refuses the boot only where scheduled work was switched on by name, with the variable or by the host. Under the default the server starts, the job is not scheduled, and one error line names it.
  - **Jobs wait for the seed.** Packaged jobs, stored pull jobs, schedules and sweeps start only once the seed data of that start has finished loading, whether it succeeded or failed. Before, a seed that outlasted `OS_INLINE_SEED_BUDGET_MS` let a job run on half-loaded data.
  - **`os verify` and `bootStack`** keep scheduled work off when nobody set the variable, so a check runs beside no ticking job.
  
  - **A host policy reaches installed packages.** `MarketplaceInstallLocalPlugin` takes a `scheduledWorkPolicy`. A host that hands a kernel a policy hands it to this plugin too: without it, the jobs of packages installed through that door follow the variable, and unset now runs them.
  
  New exports: `readScheduledWorkSwitch`, `ScheduledWorkSwitch` and `scheduledWorkUnrecognizedReason` (`@objectstack/types`), and `bootSeedSettled` (`@objectstack/core`). `AppArtifactJobScheduling.withheld` gains `'boot-seed-loading'`, and `ScheduledWorkPolicy` gains the optional `unrecognizedValue`.

### Patch Changes

- 259b4e6: feat(verify): a flow refusal carries the userMessage the door served
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `VerifyRefusal`, the error `flows.run`, `flows.resume` and `actions.run` throw when the route refuses, now carries `userMessage` when the route's envelope served one. That is where a hook's catalogued, localized refusal sentence lives for a failed flow, while `message` keeps the run's diagnostic. A test can now pin that sentence through the handle, for example after a failed screen-flow submit, instead of calling the REST resume door directly. The field is optional and absent when the route served none. Nothing else on the refusal changes.
- 2080339: fix(automation): a notification about a deleted record no longer opens the record that is gone
  
  Clause-②: no
  Metadata-protocol: none
  
  - A `notify` step that names no link opens the record its flow is about. In a flow that starts when a record is deleted, that record is gone, and the notification opened a page that does not exist. It now has no link. A flow the delete flow calls has none either; a `map` step's items, which are stored records, keep theirs.
  - When saving or publishing raises many findings, the message lists the first five, each on its own line, and then says how many more there are. The title still counts all of them.
  - `@objectstack/verify`: `flows.resume` takes an optional `screenNodeId`, the screen the input answers. The run refuses the input, 409, when it shows another screen.
  - The MCP tool text of `import_object` also names the digits its review lists, and the connection's skill text, also in the console's download, says when `resume_run` can tell two screens apart: the flow's author gives them different node ids.
  - Two code comments on the audit row of "Run Again" name the answer that writes no row (501), and one on the refusal notice says when the notice has no text. Behaviour is unchanged.
- 465d011: fix(plugin-sharing): the "In a queue" filter list is worked out from assignment rules only, so `/auth/me/permissions` no longer reads every object that can hold queued records
  
  Clause-②: no
  Metadata-protocol: none
  
  `GET /api/v1/auth/me/permissions` carries `objectsUsingQueues`: the objects on which the Console's list toolbar offers the **In a queue** toggle. The Console's first screen waits on this response. It used to name an object when an active assignment rule routes its new records into a queue, or when a record of the object sits in a queue now. The second half cost one query per object that has the platform `queue` column, eight at a time. An organization with queues and 80 such objects paid about 80 extra queries and 10 extra store rounds on every Console load.
  
  The answer now comes from assignment rules only: the organization's own `sys_assignment_rule` rows, and the declared rules the activation ledger leaves on. The two reads it makes run side by side, in one store round, however many objects the stack has.
  
  What changes for users: an object that no assignment rule routes into a queue, and whose records are only moved into a queue by hand, no longer shows the **In a queue** toggle. To get it back, add an active assignment rule that routes the object's records into a queue. The response keeps the same keys and types. `hasAnyQueue` is unchanged.
  
  `@objectstack/spec`: the description of `MePermissionsAuthenticatedResponseSchema.objectsUsingQueues` and the `IOwnershipQueueService.objectsUsingQueues` contract text now state the rules-only answer. No schema shape changes.
  
  `@object-ui/permissions` and `@object-ui/plugin-list`: the doc comments on `PermissionContextValue.objectsUsingQueues` and on the exported `objectUsesQueues` now state the rules-only answer. `@objectstack/plugin-hono-server`: the comment on the `/auth/me/permissions` route states it too. `@objectstack/verify`: its end-to-end test pins that an object whose records are only moved into a queue by hand is not named. No code path changes in these four packages.
- ee0a46b: docs(automation): comments name the module that now owns each member the engine split moved
  
  Clause-②: no
  Metadata-protocol: none
  
  Comments and TSDoc in `service-automation`, the `cli` flow generator and `verify` still named `AutomationEngine` members that the engine state split moved off the class. Each now names the module that holds the member: `ExtensionsModule` (trigger binding and arming), `RunModule` (retry), `FlowCatalogModule` (registration checks), `EnablementModule` (the enablement gate and subflow re-judging) and `FlowSlotsModule` (slot readers). Documentation only; no behaviour changes.
- f305fe2: fix(verify): `os verify --parent-write-reach` judges a detail that declares `writeRequiresMasterRead` by read on its master
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A `controlled_by_parent` detail that declares `sharing.controlledByParent.writeRequiresMasterRead: true` may be written by anyone who can read its master, under the detail's own permissions (ADR-0055 §3 as amended). `os verify --parent-write-reach` expected edit on the master for every detail, so it reported the correct writes of such a detail as `CONTRADICTED` and exited 1.
  
  - **The expected answer follows the declaration.** For a detail with the key, the second half of the comparison is whether the persona can read the master, measured by its own read of the master record. A detail without the key is judged as before, by an empty update of the master.
  - **An unreadable master is probed for such a detail.** Its edit, delete and create are expected to be refused, and one that is admitted is reported `contradicted`. An app with such a detail runs one more verifier persona, `master-unreadable`, which is granted nothing on the root master and writes those details only.
  - **The report says which rule applied.** The object's line carries `[writeRequiresMasterRead: judged by read on the master, not edit]`, and the case and the object result carry `writeRequiresMasterRead: true`.
  
  An app that declares the key nowhere gets the same personas, probes and verdicts as before.
- 3a255e1: fix(verify): `os verify --parent-write-reach` judges the owner's edit of a detail that declares `ownerMayEdit` by read on its master
  
  Clause-②: no
  Metadata-protocol: none
  
  On a `controlled_by_parent` detail that declares `sharing.controlledByParent.ownerMayEdit: true`, the owner of a record may edit it with read access to the master (ADR-0055 §3 as amended). `os verify --parent-write-reach` expected edit on the master for every write, so it reported that correct edit as `CONTRADICTED` and exited 1.
  
  - **The owner's edit is judged by read on the master.** Every other write of such a detail is judged as before, by edit on the master: an edit of a record another principal owns, every delete, and every create.
  - **The owner's edit is probed under a master the owner cannot read**, and is expected to be refused. An app with such a detail runs the `master-unreadable` verifier persona, as one that declares `writeRequiresMasterRead` does.
  - **A detail below such a master still needs edit up the chain.** The owner of the master may edit it on read, and a write on the detail may not rely on that, so the edit of the master's own master is measured too.
  - **The report says which rule applied.** The object's line carries `[ownerMayEdit: the owner's edit judged by read on the master, every other write by edit]`, and the case and the object result carry `ownerMayEdit: true`.
  - **The `--parent-write-reach` help text names the key** beside `writeRequiresMasterRead`.
  
  On an object that carries no `owner_id` column the key names nobody, and every write is judged by edit. An app that declares the key nowhere gets the same personas, probes and verdicts as before.
- dcc057b: feat(spec)!: `unique: 'company'`, one holder per company of the organization
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up #46240 (`skills/objectstack-data/rules/indexing.md`). `content/docs/data-modeling/indexing.mdx` carries the rules.
  
  Two companies of one organization may each have an invoice `INV-0001`, and one company may not have two. A field and a declared index take the new scope beside `'organization'` and `'global'`:
  
  ```ts
  invoice_no: Field.text({ label: 'Invoice number', unique: 'company' }),
  indexes: [{ fields: ['fiscal_year', 'voucher_no'], unique: 'company' }],
  ```
  
  - **The company is the one the record names** in `owning_company_id`. Records without a company share one group per organization, so an organization that keeps no companies sees what `'organization'` gives it. A refused save answers `409 UNIQUE_VIOLATION`, as today.
  - **The object must have a company on its records**: `ownership: 'user'` (the default), stored by the platform. Anywhere else the declaration is refused at parse, by `os validate` and by `os lint` (`unique/company-without-company`), and the message names the field or the index. It is never read as another scope. An object extension is judged against the object it extends; where that object has no company, the unique is not built and an `error` line says that it is not enforced.
  - **Such a value does not name one record.** A reference cell of an import does not try the field. An import or a batch `upsert` whose whole match key is unique inside a company only is refused with a `400`: matched by the number alone, one company's file could rewrite another company's record. In an import, add `owning_company_id` to the key and to each row.
  - **A restore from the recycle bin**, the duplicate report of `os migrate duplicates`, `os generate`, `os verify` and the "save and new" of a form read the new scope.
  - **MongoDB does not support the scope yet**: the index is written but has not run on a real server. An object that declares it is not served there: the start names it and its fields in an error line, and every read and write of it answers `400 VALIDATION_ERROR` with the same sentence. The rest of the app runs. An extension that adds the scope to another package's object takes that object out of service too, and disabling the extension's package does not bring it back: uninstall it and restart the server, or change its scope. Declare `'organization'`, or keep these objects in a SQL database.
  
  **BREAKING** a business unit can no longer be created with the id `__none__`, in any letter case and with or without spaces around it: a seed, an import, a flow, a plugin and the API get `400 VALIDATION_FAILED` on `id`. That word stands for "no company" in the new keys. FROM `{ id: '__none__' }` TO any other id, or no id. A create that sets no id, and a unit already stored, are unchanged.
  
  New exports of `@objectstack/spec/data`: `isCompanyUnique`, `companyUniqueWithoutCompany`, `CompanyUniqueWithoutCompany`. `UniqueScope` and the declared index's `unique` gain a member, so a `switch` that lists every scope needs a third arm. Code that reads "declared unique, and not global" as "one holder per organization" (`isUniqueDeclared` and not `isGlobalUnique`) now also meets `'company'`: ask `isCompanyUnique` first.
  
  Every existing declaration means and builds what it did before.
  
  <!-- adr-0087: registered business-unit-id-none-reserved -->
- dd02cbd: feat(verify): `bootStack` runs on PostgreSQL, so an app can test two users acting at once
  
  Clause-②: yes
  Metadata-protocol: none
  
  `bootStack(config, { databaseDriver: 'postgres', databaseUrl })` boots the app on a PostgreSQL server. The `sqlite-wasm` and `memory` engines run writers one after another, so a test for overselling was green on them whether the app was right or wrong. The boot creates a schema of its own, `os_verify_` and a random suffix, and drops it at `stop()` or when the boot fails. `databaseUrl` must name the host and an empty database: one that holds a table, view or sequence is refused with `RESOURCE_CONFLICT` (409), and no environment variable is read in its place. Managed datasources the app declares still run on in-memory stand-ins. The other engines, the default and the in-process handle do not change.
- e1ac6c0: fix(verify): `objectstack verify` writes a real unit code into a field that holds one
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack verify` wrote `verify-sample` into every text field. The engine admits only a unit code in a text field that declares `unitConfig: { unitMode: 'code' }`, and in the text field a quantity names in `unitConfig: { unitMode: 'record', unitField }`, so an app that keeps quantities in units failed its own verification with `ERR_UNIT_CODE_UNKNOWN`, over a value the tool had made up. Every object that required such an object was skipped too, and its row-level-security proof with it.
  
  - **The sample is a standard code.** It is `H87` (piece) when no dimension is declared, and a unit of the declared `unitDimension` otherwise. Where two quantities ask one unit field for different dimensions, no code fits: the object is reported as not exercised when one of the fields is required, and the fields are left out when none is.
  - **A unique unit code gets distinct codes.** The delete behaviour, unique scope and reference shape checks wrote a tagged sample such as `H87-2` or `verify-sample-u15` into one, so its proof read "inconclusive". They now write other codes of the field's own dimension. A dimension with fewer codes than the unique scope check needs (six for a field written through both doors; `count` has three) is reported as not derivable, with that reason.
  - **The row-level-security probe leaves unit codes alone.** It takes another text field, or reports that the object has none. In `deriveCrudCases`, the assert of such a field carries `type: 'unit-code'` instead of `'text'`.
  - **A quantity whose unit code only the app may fill** (a `readonly` unit field left blank, `ERR_UNIT_CODE_REQUIRED`) is `needs-fixture`, no longer `create-failed`. Every other unit refusal still fails the run.
- 78897b8: fix(verify): `objectstack verify` fills a required reference to a user, and a field required only in one state
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack verify` had no value for a `user` field, so an object that requires one was skipped, every object that requires that one was skipped with it, and neither's access rules were proven. A field whose `requiredWhen` held on the sample record was left empty, the create was refused, and the report asked for a fixture that no flag or file takes.
  
  - **A required user is the user the record is written as**: the dev admin in `os verify`, in every proof family, for a `user` field (one or several) and for a `lookup` to `sys_user`. A row-level-security probe's own persona is never named on the row it probes, so an app rule that shows a record to its assignee or owner cannot decide the verdict. An optional user is still left empty.
  - **A field whose `requiredWhen` holds on the sample is filled**, judged by the function the engine's own insert calls. A lookup required that way has its target created first. Where verify has no value for the field's type (an image), or the condition reads the parent record, the report names the field and the condition.
  - **The report no longer asks for a fixture.** A `needs-fixture` line says that the app's validation refused the sample record, and the report says how to exercise such an object: write its record in a test of your own through `bootStack`.
  - **A text field with a `valueDomain`** gets one of its members (`USD`, `US`, `UTC`) instead of `verify-sample`. In `deriveCrudCases`, its assert carries `type: 'value-domain'` instead of `'text'`.
  
  For a caller of `deriveCrudCases` and `fillRelationalRefs`: an object that requires a user is no longer `blocked`. Its `relationalRefs` holds the field with `target: 'sys_user'`, so put a user's id under `sys_user` in the map you fill from; without one, `fillRelationalRefs` answers `missing`.
- c2e58b6: feat(runtime): the log line of a hook, action or job body that fails names the line
  
  Clause-②: no
  Metadata-protocol: none
  
  When a `body` throws, crashes, does not compile or is refused by the platform, its `[BodyRunner]` log line now carries `at`: the body, the line and column of `body.source`, and the lines that called it when the failure is inside a helper (`hook 'order_guard' line 12, column 9 (called from line 30, column 3)`). Before, a body of 20 KB that failed said what failed and not where.
  
  With `NODE_ENV=development` (`os dev`, and `bootStack` in an app's tests) the line also carries `sourceLine`, the text of that line, with credential-shaped values withheld as in every error text the loggers print. A production log has the position alone.
  
  Only the log has it. API answers, `sys_job_run`, `sys_automation_run` and the message a user reads are unchanged. A refusal keeps its `info` level, so its position shows with `OS_LOG_LEVEL=info`. A thrown plain object or string, a rejected call returned without `await`, and a body stopped at its time limit have no position.
- 87c4dab: feat(cli,runtime): a failed `handler` from `logic/` is traced to its file and line
  
  Clause-②: yes
  Metadata-protocol: none
  
  `os build` now writes the source map of each `handler` function it bundles to `dist/body-maps/`, beside the artifact and never in it: the artifact is the same, byte for byte. With `NODE_ENV=development` (`os dev`, and `bootStack` over a built artifact) the `[BodyRunner]` log line of a body that failed names the file and line it was written on, in `source`: `src/logic/price.ts:12:9 (called from src/logic/stock.ts:30:3)`.
  
  A production log has no maps to read, so its line carries `checksum`, the start of the body's sha256, and the new command `os locate server.log` (or a log piped into `os locate`) finds the map by it and prints the files and lines. It reads the maps beside `dist/objectstack.json`; `--artifact` names another build. Each build replaces the maps of the one before, so keep `dist/body-maps/` with a release, or build that release again.
  
  API answers and stored runs are unchanged. A body written as text keeps the line of its own text.
- 20457fa: feat(cli,verify): `os run` runs one hook, action or job of the app
  
  Clause-②: yes
  Metadata-protocol: none
  
  `os run hook NAME`, `os run action NAME` and `os run job NAME` run that one item once and print its result, or its refusal or error with the source file and line, its `ctx.log` lines, and what it wrote. Each run boots the app from its source on a new in-memory database with the seed data, and nothing is kept afterwards. No mail, SMS or webhook is sent.
  
  A hook runs through the write that fires it: `--input` alone inserts, `--record` with `--input` updates, and `--record` alone deletes, which the first line of the output says. An action runs through its HTTP route, on `--record` and with `--input` as its parameters. `--as` names an account the app declares in `demoStaff`. The command exits 0 when the item was accepted, and 1 when it was refused, failed or did not run.
  
  `@objectstack/verify` exports `runItem` and the types `ItemRunRequest` and `ItemRunReport`, which the command is built on. `runFlowProof` now reports `no_automation` for an app without the automation service; before, it threw.
- 1b9d681: fix(verify): `objectstack verify` passes on an app without a fault, so it can gate a CI run
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack verify` failed on an app whose own declarations refused or changed the sample record it writes. It now reads those declarations, and each object's row names the reason:
  
  - **An object nobody creates through the API is skipped.** This covers `managedBy: 'engine-owned'`, `'append-only'` and the other buckets whose create the server refuses, `enable.apiEnabled: false`, and `enable.apiMethods` without `create`. The create is still sent: an admitted one, or a refusal that is not the one the declaration gives, is a failure.
  - **A field the signed-in administrator may not write is left out.** A field with `requiredPermissions` no longer fails the whole object. When the field is required, the object is skipped and the field is named.
  - **A refusal a hook declares is `needs-fixture`.** The row names the hook and the code. A refusal the app does not declare is still a failure.
  - **A value the app's own hook changed is no fidelity gap.** The row names the value written and the value stored. A stored value other than the one the hooks left is still a gap.
  - **The stack's `demoStaff` exist before the seed runs**, as under `os dev`, in `objectstack verify` and in `bootStack`. A seed record that names one of these people is written instead of dropped. A test that boots an app with `demoStaff` now finds these accounts and those records.
  
  A cross-owner hole still ends the run with exit 1. There is no new flag.
- b799800: fix(verify): `bootStack` returns when the app's seed is complete, however long it takes
  
  Clause-②: no
  Metadata-protocol: none
  
  A test that boots an app with a large seed could read it with the last rows missing. The seed gets 8 seconds at boot and goes on in the background after that, and `bootStack` returned without waiting for it. Raising `OS_INLINE_SEED_BUDGET_MS` helped up to 30 seconds, and past that failed the boot.
  
  `bootStack` now returns once every seeded row is written and has its owner. There is nothing to set: a suite that set `OS_INLINE_SEED_BUDGET_MS`, or waited for the rows itself, can drop that. Give a suite with a large seed a timeout that fits it, because the boot has no limit of its own; the log says once what it waits for.
  
  `os verify` boots the same way: it now waits for a seed until it ends, where it failed after 120 seconds.
  
  An app without a seed, a seed that finishes in time and a multi-tenant boot take as long as before, and a seed that drops rows is reported as before.
- bca8268: A form answer that is sent twice is no longer taken by the next form where both forms have the same node id.
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An answer could already name its form by node id. Studio names the nodes of every flow `node_1`, `node_2` and so on, so a flow and a flow it calls share ids, and a repeated answer still filled the called form. The same happened where a flow came back to one form in a loop. Each time a run shows a form, the form now has an id of its own, and an answer that names it is refused once the run has moved on.
  
  - **REST.** The `screen` a paused run answers with carries `visitId`. `POST /api/v1/automation/:name/runs/:runId/resume` takes it back as the optional `screenVisitId`, beside `screenNodeId`. When the run shows the form for another answer, or shows another form, the answer is `409 RESUME_IN_PROGRESS`, nothing is stored and the run stays where it is. An empty string, `null` or a value that is not text is `400 VALIDATION_FAILED`.
  - **Console.** It sends the id with every step. A tab still on an old step shows the current one, empty, with a notice that the earlier submission went through.
  - **`@objectstack/client`.** `automation.resume` takes `screenVisitId`. Pass `screen.visitId` with every answer: the client keeps no screen between calls, so it does not add the id itself.
  - **MCP `resume_run`** takes `screenVisitId` and asks the agent for it on every call. A bridge of your own receives it in the second argument of `McpActionBridge.resumeRun`.
  - **`@objectstack/verify`.** `flows.resume` takes `screenVisitId` in its options.
  - **In process.** `ScreenSpec.visitId` and `ResumeSignal.screenVisitId`.
  
  The id is random and says nothing about the run. Read it from the screen and send it back as it is.
  
  An answer without `screenVisitId` is accepted as before, so clients of your own keep working, and keep the old behaviour until they send it. A run that was already waiting on a form when the server was updated has no id for that form; its next form has one.
  
  A server older than this release refuses the new key as unknown (`400 VALIDATION_FAILED`) and leaves the run paused. Update the server before a client that sends it. A console page only sends the id it was given, so it meets that answer only while two releases of the server run side by side.
  
  Not covered: an approval a person gives in the app for an AI agent's answer still names the form by its node id alone.
- 150a8f1: feat(plugin-sharing): the community edition allows one company in an organization
  
  **BREAKING**: a write of `sys_business_unit` that adds a company to an
  organization that has one already is refused with `403 COMPANY_LIMIT_REACHED`:
  creating a unit of kind `company`, changing a unit's kind to `company`, and
  moving a unit so that one more company results, from the screen, the API, an
  import, seed data and a package alike. The refusal carries
  `details: { reason: 'company_limit', allowed, current }`, and a sentence in the
  person's language.
  
  The top unit of a group is not counted once a company is below it. Departments,
  divisions, offices and cost centers are never counted. An organization that has
  several companies keeps all of them, and can rename, move, deactivate and delete
  them; only adding one is refused.
  
  A distribution says how many companies are allowed by registering a kernel
  service under `multi-company-gate` (`IMultiCompanyGate`,
  `MULTI_COMPANY_GATE_SERVICE`, `@objectstack/spec/contracts`). With none
  registered the number is one. Where the answer cannot be had, no company is
  added and the reason reads `license_unconfirmed`; where it says that a licence
  has ended, none is added beyond the first and the reason reads `license_ended`.
  
  **BREAKING** for code that writes business units as the system: a write whose
  context names one organization, for a unit of another, is refused with
  `400 VALIDATION_FAILED` on `organization_id` where it could add a company. Write
  the unit under the context of its own organization.
  
  An insert or an update of a business unit now runs in a transaction where the
  database has them, so a hook that fails after the write undoes it.
  
  A test whose organization has several companies boots with
  `bootStack(app, { companies: 'any-number' })` (`@objectstack/verify`).
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No declared metadata key and no stored record changes. An organization that has several companies keeps them, so an upgrading author has nothing to convert. -->
- 0dd1b6e: feat(spec)!: a permission set can use the record depths `unit`, `unit_and_below` and `own_and_reports` without declaring a capability
  
  Clause-②: yes (narrowing)
  Metadata-protocol: added
  Skills-docs: follow-up #46190
  
  <!-- adr-0087: registered stack-hierarchy-scope-capability-code-retired -->
  
  Every edition enforces these depths, so a stack declares nothing to use them.
  
  The hierarchy resolver belongs to the community edition now: `@objectstack/plugin-sharing` brings it. This replaces what the entry for `capabilities.hierarchyScopes` in the same release says, that the enterprise `hierarchy-security` capability registers it. What `hierarchyScopes` answers follows the same rule as before: `true` when a resolver is mounted.
  
  - `defineStack` accepts a grant with `readScope` or `writeScope` set to one of the three. Before, it refused the stack unless `requires` named `hierarchy-security`.
  - A stack that still declares `requires: ['hierarchy-security']` builds as before. The token mounts nothing: record sharing (`@objectstack/plugin-sharing`) applies the depths, and every start mounts it except one with `--preset minimal`. Such a stack declares `sharing` to use them. `os validate`, `os verify` and `os serve` no longer advise on it. You can delete it.
  - The lint hint on a private object that is read without a depth offers every scope.
  - In Studio and Setup the depths no longer carry the note that they need the enterprise edition. The Business Unit page, the Setup manual and the documentation say the same.
  - On a kernel composed without record sharing nothing changes: the depths behave as `own`, publishing a permission set that uses one is refused, and discovery answers `hierarchyScopes: false`. The refusal names the package that brings the depths.
  
  With `OS_SECURITY_STRICT_TENANT_GATE=1` the server also does not start when its objects or permission sets cannot be read. Without it, that case is a warning in the log.
  
  **BREAKING** for code that names the refusal: `STACK_HIERARCHY_SCOPE_CAPABILITY_REQUIRED` is removed from `ErrorCode` and `ERROR_CODE_LEDGER`, because nothing raises it. FROM a branch on `error.code === 'STACK_HIERARCHY_SCOPE_CAPABILITY_REQUIRED'` TO nothing: delete the branch.
- 905e47a: feat(spec,service-analytics,ui): a dataset measure can be the balance at the start or the end of the period
  
  A stock report needs three numbers: the quantity at the start of the period, the
  movement in it and the quantity at its end. A `sum` or `count` measure now takes
  `balance: { at: 'start' | 'end', dimension? }`:
  
  ```ts
  { name: 'opening_qty', aggregate: 'sum', field: 'quantity', balance: { at: 'start' } },
  { name: 'moved_qty', aggregate: 'sum', field: 'quantity' },
  { name: 'closing_qty', aggregate: 'sum', field: 'quantity', balance: { at: 'end' } },
  ```
  
  `start` reads every record before the first day of the period, `end` every record
  through its last day, so the opening plus the movement is always the closing. The
  period is the reader's: the report's `dateRange`, or the date conditions of the
  dashboard and the widget. Totals, `compareTo`, a measure `filter` and `derived`
  measures work as for any other measure.
  
  A click on such a number opens the records it read. The dataset answer states
  them in a new key, `balanceDrillRanges`, which a host lists by in place of the
  row's `drillRanges` on that date.
  
  `POST /analytics/query` does not compute a balance and refuses one with
  `400 INVALID_FIELD`. A dataset without `balance` answers as before.
  
  `list_datasets` says which measures are a balance, and at which end. `os verify
  --dashboard-windows` leaves a balance out and says so, because it reads records
  outside the window on purpose. Publishing does not warn about a tile of opening
  balances that reads 0, since no period is chosen at that moment.
  
  Clause-②: yes (widening)
  Metadata-protocol: added
- 3191edd: feat(spec,service-analytics): a measure that shows a sum with the opposite sign
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  - A `sum` measure of a dataset takes `reverseSign: true`. Records that add up to -9 are answered as 9, which is what a report
    of goods sold shows from a ledger that stores what goes out below zero:
  
    ```ts
    { name: 'sold_qty', aggregate: 'sum', field: 'quantity', filter: { reason: 'sale' }, reverseSign: true }
    ```
  
  - Totals, order, a `compareTo` column and a `derived` measure go by the number shown. It combines with a measure `filter`
    and with `balance`. A click opens the records of the sum, which a `derived` measure that turns the sign cannot do.
  - Refused with a message: `reverseSign` on another aggregate, on a `derived` or a `duration` measure, and such a measure on a
    query of the cube (`POST /analytics/query`), which would answer the stored sum under the same name.
  - Studio's dataset form has it as *Opposite Sign*, `list_datasets` names it, and `os verify --dashboard-windows` judges
    such a measure as it judges a sum.
- 799965b: fix(verify): `os verify --rls` can pass on an isolated project whose membership is invite-only
  
  Clause-②: no
  Metadata-protocol: none
  
  Where a sign-up joins no organization, the check could not write the grants of its own test people, and reported every one of them as a failure. It now has the administrator add each of them to the organization through `POST /auth/organization/add-member`, the way the platform offers for that. The membership policy is not changed, and a by-id write that skips the row scope still fails the check. A project whose sign-ups join by themselves runs as before.
- 75b498e: fix(verify): `os verify --parent-write-reach` can pass on an isolated project whose membership is invite-only
  
  Clause-②: no
  Metadata-protocol: none
  
  Where a sign-up joins no organization, the check could not write the grants of its own test people or its fixture records, and proved nothing. The administrator now adds those people to the organization through `POST /auth/organization/add-member`, as `os verify --rls` does, and the fixture records name that organization. The membership policy is not changed, and a detail whose write answer disagrees with its master still fails the check. A project whose sign-ups join by themselves runs as before.
- 28fd4bc: An administrator who may not use a field is no longer offered it as an empty box
  
  Clause-②: no
  Metadata-protocol: none
  
  A person who may open Setup or Studio, and who lacks the capability a field asks for (`requiredPermissions`), was offered that field as an empty input on every record form, and as an empty column and line elsewhere. A save of it was refused. `GET /api/v1/auth/me/permissions` now answers `{ "readable": false, "editable": false }` for such a field, and for every field computed from it, so forms, lists and record pages leave them out, as they do for any member. The verdict is the one that masks the served object definition. Anyone who is not served the whole definition is told no new field name, and a field row of a permission set no longer reads as open where the field's own capability closes it. A holder of the capability, and an app without the security plugin, are answered as before.
  
  In `@objectstack/verify` and `@object-ui/core` only a source comment about this answer is corrected.
- bc14365: feat(types)!: the `group` tenancy posture is no longer available
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  **BREAKING** narrowing of what a deployment can request. `OS_TENANCY_POSTURE=group` refuses the boot. `resolveTenancyPosture()` throws on it, so the refusal is the same under `os serve`, in a composed or embedded kernel, and with `OS_ALLOW_DEGRADED_TENANCY=1`. `os serve` and `os doctor` name the variable and the value to set. `@objectstack/organizations` declares `supportedPostures: ['isolated']`. No switch restores the posture. (ADR-0105 D1, as amended.)
  
  A deployment that sets `single`, `isolated`, `multi` or nothing is not affected.
  
  FROM → TO: `OS_TENANCY_POSTURE=group` → `OS_TENANCY_POSTURE=isolated`
  
  Fix: set `OS_TENANCY_POSTURE=isolated` and start the server. The stored data and the memberships stay as they are, and no migration runs. Then:
  
  - Each person works in one organization at a time and reaches the records of another by switching to it.
  - Declare `organization` on every time-triggered flow and packaged job; one that declares none does not run under `isolated`.
  - Replace an API key that carries no organization with one minted in the organization it should reach.
  - Remove `organization` from the approvers of an approval node; `isolated` refuses it.
  - Check records that point at a record of another organization. The stored value stays and other edits are saved, but a person in the record's organization cannot open the target, a new or changed link to it is refused (`reference_not_found`), and the integrity audit reports the record as a dangling reference. When every organization shares the target records and the object is your own app's, declare it `tenancy: { enabled: false }`. That opens every record of the object to every organization, not only the linked ones, so use it only where every organization may see the whole list. Then drop its old organization column with `os migrate apply --allow-destructive`, which also applies every other pending destructive change: read `os migrate plan` first, try both on a copy of the database, and take a backup. If the command names `os migrate organization-ownership`, run that first. A link to a record that must stay closed to the other organizations cannot be kept under `isolated`. Such a deployment needs its companies in one organization with business units; no command moves records from one organization to another, so plan that move before the upgrade.
  - Review an app's installation-wide unique constraints. `os doctor` and `os migrate plan` list them, and the next install of such a package stops until they are confirmed.
  
  Do not set `single` on a deployment that holds several organizations: it draws no line between them. To run several companies as one organization, model them as business units under `single`, on a deployment that holds one organization.
  
  `@objectstack/types` adds `REQUESTABLE_TENANCY_POSTURES`, `GROUP_POSTURE_REFUSAL` and `isGroupPostureRequest`. The upgrade guide lists the change as `group-tenancy-posture-refused`.
  
  <!-- adr-0087: registered group-tenancy-posture-refused -->
- 08128a2: fix(service-datasource,runtime)!: a postgres datasource answers for its whole connection
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none (no published skill shows a postgres datasource without a user or relies on a `PG*` variable)
  
  **BREAKING** A `postgres` datasource, whether declared in code or created in Setup, no longer takes a connection value from the environment of the server process (`PGUSER`, `PGPASSWORD`, `PGHOST`, `PGSSLMODE` and the other `PG*` variables, or a password file). What it leaves out is the default: host `localhost`, port 5432, no TLS, and, as PostgreSQL itself does, the user's name as the database. This holds for a connection test, a start, a refresh and the creation of a missing database.
  
  - **No user.** The datasource is refused by name. FROM `config: { host: 'db.internal', database: 'app' }` TO `config: { host: 'db.internal', database: 'app', username: 'app' }`, or write the user in the URL: `postgresql://app@db.internal/app`.
  - **No password.** The connection fails when the database asks for one, and the message says to bind a secret: the password field in Setup, or `OS_DATASOURCE_<NAME>_PASSWORD` for a datasource defined in code. A database that asks for none connects as before.
  - **TLS.** A datasource that left TLS to the server process goes on connecting, but without TLS: nothing fails unless the database insists on it. Look for `PGSSLMODE` on the server before the upgrade. FROM `PGSSLMODE=require` (or `verify-full`) TO `config.ssl: true`, or `?sslmode=verify-full` in the URL. FROM `PGSSLMODE=no-verify` TO `ssl: { enabled: true, rejectUnauthorized: false }` beside `config`, or `?sslmode=no-verify` in the URL. For a default database the project declares, write it in the URL: only its URL is read.
  - **A default database the project declares** (`datasourceMapping` with `default: true`). A server that starts today only because `PGPASSWORD` is set stops starting. The message at that start names the datasource and what to set: `OS_DATASOURCE_<NAME>_PASSWORD` with `OS_DATASOURCE_ENV_CREDENTIALS=on` (the default of `os serve`, `os start` and `os dev`), or `OS_DATABASE_URL`. An `external.credentialsRef` on this one datasource is not read, because the secrets are stored in the database it opens: leave it out.
  
  A database the operator names (`OS_DATABASE_URL`, `--database`) is unchanged and reads the `PG*` variables as before. So is a host's own `standalone.databaseUrl`.
  
  Also: a datasource with a URL and no bound secret now creates its database when the server answers that it does not exist, as one with a secret or with discrete fields does.
  
  For hosts that compose their own boot:
  
  - `DatasourceConnectionSpec.serverAddress` (`@objectstack/service-datasource`) says that a connection is the server's own address. A host that calls the driver factory itself for such an address sets it; without it the connection is an authored datasource's.
  - `DefaultDatasourcePlugin` takes `declared`, and `createStandaloneStack` takes `databaseUrlDeclared`: the name of the declared datasource a URL was resolved from. `databaseUrlFromProject: true` without a name counts as declared too. A host that sets none of them boots as before.
  - `@objectstack/verify` opens the test database a caller names (`BootOptions.databaseUrl`) as before.
  - In `SqlDriver`'s `connection` for `pg`, `options`, `application_name`, `client_encoding`, `replication` and `binary` given as `null` mean none, in a `connection` without a `connectionString`. Left out, they are read as before.
  
  <!-- adr-0087: registered postgres-datasource-answers-for-its-connection -->
- Updated dependencies [4c6923d]
- Updated dependencies [11a513d]
- Updated dependencies [815d00e]
- Updated dependencies [b08059b]
- Updated dependencies [3342d36]
- Updated dependencies [815d00e]
- Updated dependencies [f2a3ef3]
- Updated dependencies [101585b]
- Updated dependencies [c584bcc]
- Updated dependencies [a173a3c]
- Updated dependencies [3240c8a]
- Updated dependencies [1180845]
- Updated dependencies [764cedb]
- Updated dependencies [a26d685]
- Updated dependencies [53fc00b]
- Updated dependencies [e46c261]
- Updated dependencies [f281490]
- Updated dependencies [70e4759]
- Updated dependencies [cfe5b20]
- Updated dependencies [90e9e2b]
- Updated dependencies [259b4e6]
- Updated dependencies [4848a6c]
- Updated dependencies [7461a1b]
- Updated dependencies [db00998]
- Updated dependencies [d5966cd]
- Updated dependencies [5556b4c]
- Updated dependencies [f21e44d]
- Updated dependencies [31b4f79]
- Updated dependencies [c75e85c]
- Updated dependencies [2fdfb52]
- Updated dependencies [66e3236]
- Updated dependencies [5ea7e14]
- Updated dependencies [2477b84]
- Updated dependencies [d156225]
- Updated dependencies [a6e397f]
- Updated dependencies [d64c775]
- Updated dependencies [8e1bdaf]
- Updated dependencies [1d6694e]
- Updated dependencies [49ebb32]
- Updated dependencies [49ebb32]
- Updated dependencies [0c7959c]
- Updated dependencies [c26b3c6]
- Updated dependencies [1f0d878]
- Updated dependencies [72abbb5]
- Updated dependencies [f18a1b8]
- Updated dependencies [79606e5]
- Updated dependencies [7b8072c]
- Updated dependencies [e616fe4]
- Updated dependencies [ca04ff3]
- Updated dependencies [2bc14ef]
- Updated dependencies [e4e6a8b]
- Updated dependencies [aba2bd7]
- Updated dependencies [26ecc96]
- Updated dependencies [942eff4]
- Updated dependencies [fefeb16]
- Updated dependencies [45b8630]
- Updated dependencies [378fcff]
- Updated dependencies [00c70a4]
- Updated dependencies [547ad54]
- Updated dependencies [f1b64bb]
- Updated dependencies [3625b39]
- Updated dependencies [259b4e6]
- Updated dependencies [259b4e6]
- Updated dependencies [a442d47]
- Updated dependencies [62e3972]
- Updated dependencies [3c36c35]
- Updated dependencies [9558a2c]
- Updated dependencies [e0afdad]
- Updated dependencies [b75a578]
- Updated dependencies [2cf6526]
- Updated dependencies [c668f87]
- Updated dependencies [c1c6f1d]
- Updated dependencies [0507d7d]
- Updated dependencies [be76641]
- Updated dependencies [c019c17]
- Updated dependencies [4907260]
- Updated dependencies [e4a88c2]
- Updated dependencies [41974a3]
- Updated dependencies [2586315]
- Updated dependencies [312b9ef]
- Updated dependencies [e0e3004]
- Updated dependencies [704cf13]
- Updated dependencies [0491682]
- Updated dependencies [334088b]
- Updated dependencies [fedc665]
- Updated dependencies [85e8fbf]
- Updated dependencies [58a9c5b]
- Updated dependencies [c4da115]
- Updated dependencies [37a76a9]
- Updated dependencies [3c0db9d]
- Updated dependencies [c75cc19]
- Updated dependencies [65a3ada]
- Updated dependencies [f4c6c63]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [f93438b]
- Updated dependencies [f4c6c63]
- Updated dependencies [8dd4f6d]
- Updated dependencies [1bd5051]
- Updated dependencies [bf2ce07]
- Updated dependencies [2977b4a]
- Updated dependencies [b781b5a]
- Updated dependencies [0a47c5a]
- Updated dependencies [8863221]
- Updated dependencies [306f882]
- Updated dependencies [4f02fdf]
- Updated dependencies [287c473]
- Updated dependencies [085ad99]
- Updated dependencies [083506e]
- Updated dependencies [09bf141]
- Updated dependencies [a937aa7]
- Updated dependencies [f5090f7]
- Updated dependencies [262f3d2]
- Updated dependencies [62c7d13]
- Updated dependencies [20a0f20]
- Updated dependencies [8aa4747]
- Updated dependencies [1a53139]
- Updated dependencies [79b8a04]
- Updated dependencies [95aea0d]
- Updated dependencies [2bc8079]
- Updated dependencies [1645420]
- Updated dependencies [e616fe4]
- Updated dependencies [efb09e3]
- Updated dependencies [2080339]
- Updated dependencies [9fd2f02]
- Updated dependencies [0bd4be1]
- Updated dependencies [6935f88]
- Updated dependencies [c176f72]
- Updated dependencies [2bc8079]
- Updated dependencies [db8ee02]
- Updated dependencies [a844a80]
- Updated dependencies [7b46174]
- Updated dependencies [6cb5e03]
- Updated dependencies [e79431a]
- Updated dependencies [0a131f8]
- Updated dependencies [3fa0a4d]
- Updated dependencies [000cdde]
- Updated dependencies [82404a7]
- Updated dependencies [6a0b696]
- Updated dependencies [7e91033]
- Updated dependencies [cacbc0f]
- Updated dependencies [c8142d6]
- Updated dependencies [bf96088]
- Updated dependencies [a694652]
- Updated dependencies [35b28d6]
- Updated dependencies [942e6de]
- Updated dependencies [76ea6ac]
- Updated dependencies [adff987]
- Updated dependencies [f4df3a1]
- Updated dependencies [adff987]
- Updated dependencies [c8dbaa8]
- Updated dependencies [49eff8a]
- Updated dependencies [d4ff527]
- Updated dependencies [83b3d03]
- Updated dependencies [871ab1c]
- Updated dependencies [ba75be8]
- Updated dependencies [bf52b7a]
- Updated dependencies [c828771]
- Updated dependencies [2a7deab]
- Updated dependencies [52311bb]
- Updated dependencies [c65793f]
- Updated dependencies [a17f8bd]
- Updated dependencies [465d011]
- Updated dependencies [1d9ccc4]
- Updated dependencies [6ad334a]
- Updated dependencies [9dadb5b]
- Updated dependencies [5762ff4]
- Updated dependencies [f3eff5d]
- Updated dependencies [da28b1c]
- Updated dependencies [63c1d06]
- Updated dependencies [5a715a8]
- Updated dependencies [4871475]
- Updated dependencies [ae81901]
- Updated dependencies [819c4d7]
- Updated dependencies [bd1e8a0]
- Updated dependencies [49a5c8c]
- Updated dependencies [86b723c]
- Updated dependencies [c1e522c]
- Updated dependencies [ba0b78a]
- Updated dependencies [e4763ed]
- Updated dependencies [e3095d5]
- Updated dependencies [0214814]
- Updated dependencies [d1e10d1]
- Updated dependencies [61864b9]
- Updated dependencies [2e612cb]
- Updated dependencies [1ae9f34]
- Updated dependencies [7d8a50a]
- Updated dependencies [df9fddd]
- Updated dependencies [1555f9c]
- Updated dependencies [142f598]
- Updated dependencies [bb7c9d5]
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [ee0a46b]
- Updated dependencies [e351710]
- Updated dependencies [36d4659]
- Updated dependencies [bee9299]
- Updated dependencies [95b6441]
- Updated dependencies [292986b]
- Updated dependencies [2aabcde]
- Updated dependencies [d72d51c]
- Updated dependencies [207b75f]
- Updated dependencies [c579b87]
- Updated dependencies [8d116fc]
- Updated dependencies [877dec7]
- Updated dependencies [160e342]
- Updated dependencies [b2ba440]
- Updated dependencies [1645420]
- Updated dependencies [cd1ebf5]
- Updated dependencies [db1cb3f]
- Updated dependencies [2df4098]
- Updated dependencies [1c9fff1]
- Updated dependencies [d713572]
- Updated dependencies [4d2b470]
- Updated dependencies [0dce3b2]
- Updated dependencies [ce61bd0]
- Updated dependencies [473dc1c]
- Updated dependencies [9cec8fd]
- Updated dependencies [896a77f]
- Updated dependencies [cafae93]
- Updated dependencies [cafae93]
- Updated dependencies [08c65a1]
- Updated dependencies [b6832cf]
- Updated dependencies [23997ba]
- Updated dependencies [9510b47]
- Updated dependencies [991b30e]
- Updated dependencies [f013498]
- Updated dependencies [81e3f26]
- Updated dependencies [b3f4664]
- Updated dependencies [cfcd65e]
- Updated dependencies [80c4f2f]
- Updated dependencies [d656f97]
- Updated dependencies [b9c24da]
- Updated dependencies [17268d4]
- Updated dependencies [a22d4ee]
- Updated dependencies [66b503e]
- Updated dependencies [8115364]
- Updated dependencies [103c54b]
- Updated dependencies [72d796b]
- Updated dependencies [83697e6]
- Updated dependencies [db2d3b2]
- Updated dependencies [ead82c3]
- Updated dependencies [590963f]
- Updated dependencies [b2c2d2a]
- Updated dependencies [0302b6c]
- Updated dependencies [bd0b854]
- Updated dependencies [5c30fb5]
- Updated dependencies [2f0afd3]
- Updated dependencies [752363f]
- Updated dependencies [baf4e8c]
- Updated dependencies [b79fa53]
- Updated dependencies [2616903]
- Updated dependencies [65705a2]
- Updated dependencies [4c861da]
- Updated dependencies [69b329a]
- Updated dependencies [5d5ecd3]
- Updated dependencies [6cb499d]
- Updated dependencies [a8eb72b]
- Updated dependencies [be6c69c]
- Updated dependencies [ba7f411]
- Updated dependencies [990ea57]
- Updated dependencies [bdda6cc]
- Updated dependencies [e7d8393]
- Updated dependencies [dcd4901]
- Updated dependencies [3918944]
- Updated dependencies [8d04790]
- Updated dependencies [0fb3ab7]
- Updated dependencies [67d5678]
- Updated dependencies [cc2ad02]
- Updated dependencies [83f0bcf]
- Updated dependencies [e01dbc4]
- Updated dependencies [ab638f6]
- Updated dependencies [6ac6bc0]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [76d0eeb]
- Updated dependencies [5edf1d2]
- Updated dependencies [a2a26ab]
- Updated dependencies [b6516c6]
- Updated dependencies [4cd75c6]
- Updated dependencies [3f451de]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [0edc6b8]
- Updated dependencies [1fd9f3a]
- Updated dependencies [20a7a30]
- Updated dependencies [ffe79a2]
- Updated dependencies [43d8b41]
- Updated dependencies [a509018]
- Updated dependencies [da58113]
- Updated dependencies [7a1efc8]
- Updated dependencies [3f55ac0]
- Updated dependencies [b9e6c45]
- Updated dependencies [e9c44f7]
- Updated dependencies [331a258]
- Updated dependencies [f24b710]
- Updated dependencies [1e528d0]
- Updated dependencies [3015370]
- Updated dependencies [c7869c8]
- Updated dependencies [969f716]
- Updated dependencies [a1a6ef7]
- Updated dependencies [b041ccd]
- Updated dependencies [29f54dd]
- Updated dependencies [91158f3]
- Updated dependencies [05a5cfc]
- Updated dependencies [f28aecc]
- Updated dependencies [8c1b17e]
- Updated dependencies [58bc56b]
- Updated dependencies [ea8651b]
- Updated dependencies [a8e3037]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
- Updated dependencies [f53f5a6]
- Updated dependencies [f53f5a6]
- Updated dependencies [5e7ea61]
- Updated dependencies [5cebb41]
- Updated dependencies [c979ba5]
- Updated dependencies [da53019]
- Updated dependencies [0aaa3a4]
- Updated dependencies [0d1ff1d]
- Updated dependencies [9c40ffc]
- Updated dependencies [88ea89f]
- Updated dependencies [171530a]
- Updated dependencies [5ea6c4c]
- Updated dependencies [94650e7]
- Updated dependencies [d6991bd]
- Updated dependencies [5e170d4]
- Updated dependencies [5e170d4]
- Updated dependencies [b03a7df]
- Updated dependencies [84915fe]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [577b3b0]
- Updated dependencies [5092b5b]
- Updated dependencies [2b81ead]
- Updated dependencies [b478fd6]
- Updated dependencies [63c5587]
- Updated dependencies [4e194f3]
- Updated dependencies [d9fd5a4]
- Updated dependencies [6d281d5]
- Updated dependencies [2db81e2]
- Updated dependencies [7949539]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [3e477bd]
- Updated dependencies [f63dcab]
- Updated dependencies [09b3c34]
- Updated dependencies [509c0a0]
- Updated dependencies [c37597b]
- Updated dependencies [aa69d0c]
- Updated dependencies [fe1c39d]
- Updated dependencies [c40cc3d]
- Updated dependencies [099fb6a]
- Updated dependencies [fab77af]
- Updated dependencies [b8f01e8]
- Updated dependencies [6231c90]
- Updated dependencies [67aaba9]
- Updated dependencies [07e90f6]
- Updated dependencies [0d58aee]
- Updated dependencies [161d77f]
- Updated dependencies [98b8f4f]
- Updated dependencies [6231c90]
- Updated dependencies [842cb5c]
- Updated dependencies [bb3f4c3]
- Updated dependencies [7b32597]
- Updated dependencies [f157d8d]
- Updated dependencies [71b10e5]
- Updated dependencies [70e3c41]
- Updated dependencies [e269b84]
- Updated dependencies [bd997fc]
- Updated dependencies [c659531]
- Updated dependencies [585275d]
- Updated dependencies [007b1a9]
- Updated dependencies [d3a5b8f]
- Updated dependencies [ce0c0e2]
- Updated dependencies [4b1f58d]
- Updated dependencies [e7b5f35]
- Updated dependencies [7df350d]
- Updated dependencies [8ad74a9]
- Updated dependencies [c596704]
- Updated dependencies [78608f8]
- Updated dependencies [5cfa297]
- Updated dependencies [c4ade50]
- Updated dependencies [1e587b6]
- Updated dependencies [2441a7a]
- Updated dependencies [2441a7a]
- Updated dependencies [774f1f8]
- Updated dependencies [aae9bdb]
- Updated dependencies [9e0685d]
- Updated dependencies [d7aa411]
- Updated dependencies [9619945]
- Updated dependencies [7501e72]
- Updated dependencies [d7b6513]
- Updated dependencies [61f5eee]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [394c4bb]
- Updated dependencies [11cb717]
- Updated dependencies [b08b869]
- Updated dependencies [f5a9bd6]
- Updated dependencies [f2883d1]
- Updated dependencies [dc69f0d]
- Updated dependencies [dd3c79a]
- Updated dependencies [d5665c3]
- Updated dependencies [103b16a]
- Updated dependencies [5d5271b]
- Updated dependencies [c333f60]
- Updated dependencies [b9faaaf]
- Updated dependencies [25feadc]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [dfadfc2]
- Updated dependencies [eeccdaf]
- Updated dependencies [7097146]
- Updated dependencies [bb16b29]
- Updated dependencies [ceb4163]
- Updated dependencies [c245405]
- Updated dependencies [5042ee7]
- Updated dependencies [e684348]
- Updated dependencies [595f07b]
- Updated dependencies [d0154d5]
- Updated dependencies [6f40352]
- Updated dependencies [76a5e67]
- Updated dependencies [c592db6]
- Updated dependencies [092fcd5]
- Updated dependencies [f15fe5b]
- Updated dependencies [15a0e9e]
- Updated dependencies [945a6b7]
- Updated dependencies [6e3ab95]
- Updated dependencies [78eeb8f]
- Updated dependencies [833cac3]
- Updated dependencies [04ce6f1]
- Updated dependencies [7a7d3b2]
- Updated dependencies [60f8e95]
- Updated dependencies [045a0b9]
- Updated dependencies [746a64b]
- Updated dependencies [acb4bab]
- Updated dependencies [18bd119]
- Updated dependencies [d7f7290]
- Updated dependencies [7658dc8]
- Updated dependencies [cc8a0d8]
- Updated dependencies [3403d33]
- Updated dependencies [660744d]
- Updated dependencies [4bfc1f4]
- Updated dependencies [a77f7aa]
- Updated dependencies [2849019]
- Updated dependencies [cb8da87]
- Updated dependencies [4a9b07e]
- Updated dependencies [d802299]
- Updated dependencies [3ebd694]
- Updated dependencies [c1e90ad]
- Updated dependencies [287ecd6]
- Updated dependencies [da69403]
- Updated dependencies [f12bc7b]
- Updated dependencies [37fee99]
- Updated dependencies [bc45e9a]
- Updated dependencies [96546b0]
- Updated dependencies [4c89bcd]
- Updated dependencies [4502342]
- Updated dependencies [91337af]
- Updated dependencies [d0e97dc]
- Updated dependencies [5db01f4]
- Updated dependencies [a186d68]
- Updated dependencies [3903b28]
- Updated dependencies [290090f]
- Updated dependencies [83f8957]
- Updated dependencies [9b3088c]
- Updated dependencies [36948e8]
- Updated dependencies [a295b81]
- Updated dependencies [506a279]
- Updated dependencies [297fcee]
- Updated dependencies [d343cb9]
- Updated dependencies [48929d6]
- Updated dependencies [1acd044]
- Updated dependencies [2eeb90a]
- Updated dependencies [3e8be7e]
- Updated dependencies [496d06a]
- Updated dependencies [52555a2]
- Updated dependencies [3facb45]
- Updated dependencies [8f98dda]
- Updated dependencies [91d32de]
- Updated dependencies [75b73e0]
- Updated dependencies [cf5c08e]
- Updated dependencies [d6c2382]
- Updated dependencies [1de5d7f]
- Updated dependencies [17500a7]
- Updated dependencies [3a42e75]
- Updated dependencies [f9cc2a8]
- Updated dependencies [e5aabf5]
- Updated dependencies [707d8ae]
- Updated dependencies [2ee1d2a]
- Updated dependencies [5771104]
- Updated dependencies [b535805]
- Updated dependencies [f2eaa80]
- Updated dependencies [641bbc0]
- Updated dependencies [7206756]
- Updated dependencies [4354e26]
- Updated dependencies [9ba1bc0]
- Updated dependencies [367cb60]
- Updated dependencies [3cec4b3]
- Updated dependencies [a03b7e8]
- Updated dependencies [5e53fe5]
- Updated dependencies [8f5b22f]
- Updated dependencies [86e3be6]
- Updated dependencies [a24493b]
- Updated dependencies [6a80e41]
- Updated dependencies [0dcfc43]
- Updated dependencies [d70670a]
- Updated dependencies [a9696c4]
- Updated dependencies [7f47c10]
- Updated dependencies [e2c2a52]
- Updated dependencies [fea154e]
- Updated dependencies [b595f37]
- Updated dependencies [ae2251f]
- Updated dependencies [90ab22c]
- Updated dependencies [b2b6721]
- Updated dependencies [55f0059]
- Updated dependencies [8674aba]
- Updated dependencies [c4b4e28]
- Updated dependencies [94f9b12]
- Updated dependencies [6d3fb10]
- Updated dependencies [8627dfd]
- Updated dependencies [3a2af41]
- Updated dependencies [e7d9e67]
- Updated dependencies [45eece5]
- Updated dependencies [e32ed74]
- Updated dependencies [d866687]
- Updated dependencies [d6f762b]
- Updated dependencies [d4f6018]
- Updated dependencies [05fd5b7]
- Updated dependencies [88c82ed]
- Updated dependencies [eee52ca]
- Updated dependencies [e1f47ae]
- Updated dependencies [0bddcb5]
- Updated dependencies [8036882]
- Updated dependencies [6386b11]
- Updated dependencies [f887ed7]
- Updated dependencies [66abe4e]
- Updated dependencies [d7e803b]
- Updated dependencies [1e5f496]
- Updated dependencies [dc975f3]
- Updated dependencies [e72f157]
- Updated dependencies [77af6ee]
- Updated dependencies [0cb15ae]
- Updated dependencies [e0cb389]
- Updated dependencies [afd853c]
- Updated dependencies [deffbf0]
- Updated dependencies [6932803]
- Updated dependencies [863ee04]
- Updated dependencies [b7c549c]
- Updated dependencies [0d137ee]
- Updated dependencies [3970890]
- Updated dependencies [db0bbc7]
- Updated dependencies [46a4a37]
- Updated dependencies [5e79c27]
- Updated dependencies [3e5f0cd]
- Updated dependencies [ca6ec40]
- Updated dependencies [a783a25]
- Updated dependencies [0d4831a]
- Updated dependencies [c99990f]
- Updated dependencies [8fa6d4d]
- Updated dependencies [2cf0be6]
- Updated dependencies [1f1b2db]
- Updated dependencies [72f96be]
- Updated dependencies [74ee189]
- Updated dependencies [adbcc00]
- Updated dependencies [06151b1]
- Updated dependencies [f4c32f6]
- Updated dependencies [56f4e36]
- Updated dependencies [51f1c12]
- Updated dependencies [e21af03]
- Updated dependencies [180bb1f]
- Updated dependencies [dd8bc92]
- Updated dependencies [64108f3]
- Updated dependencies [2521267]
- Updated dependencies [bc20a7d]
- Updated dependencies [3f3ae54]
- Updated dependencies [87ca4a4]
- Updated dependencies [b31aa29]
- Updated dependencies [f3ae8b5]
- Updated dependencies [e0a7bf1]
- Updated dependencies [bb80438]
- Updated dependencies [f7e1074]
- Updated dependencies [b31205a]
- Updated dependencies [e73daa9]
- Updated dependencies [7e8e1cc]
- Updated dependencies [653e5be]
- Updated dependencies [84f3cac]
- Updated dependencies [1c32ef5]
- Updated dependencies [2371607]
- Updated dependencies [ef08b1e]
- Updated dependencies [ada6154]
- Updated dependencies [69ac64e]
- Updated dependencies [8c68584]
- Updated dependencies [6932803]
- Updated dependencies [9ee3eeb]
- Updated dependencies [142e558]
- Updated dependencies [7e1a1d0]
- Updated dependencies [b3682da]
- Updated dependencies [9065a76]
- Updated dependencies [64d8a89]
- Updated dependencies [2d64897]
- Updated dependencies [f578e5a]
- Updated dependencies [0941f80]
- Updated dependencies [73b94cf]
- Updated dependencies [6ebf7ec]
- Updated dependencies [9e23482]
- Updated dependencies [395e6f6]
- Updated dependencies [208f4e7]
- Updated dependencies [71cd326]
- Updated dependencies [feee648]
- Updated dependencies [66889f8]
- Updated dependencies [a0a5ba3]
- Updated dependencies [6d8238a]
- Updated dependencies [ac4e11f]
- Updated dependencies [ee23720]
- Updated dependencies [3c63b09]
- Updated dependencies [b689d34]
- Updated dependencies [8bd5d5f]
- Updated dependencies [aef95d2]
- Updated dependencies [1a44249]
- Updated dependencies [f1f1e20]
- Updated dependencies [75c5317]
- Updated dependencies [87a283c]
- Updated dependencies [41a3b70]
- Updated dependencies [3228c7a]
- Updated dependencies [03e7db2]
- Updated dependencies [2d64897]
- Updated dependencies [0842436]
- Updated dependencies [32e225c]
- Updated dependencies [4b8ffc9]
- Updated dependencies [4b8ffc9]
- Updated dependencies [0fd3ee7]
- Updated dependencies [b1824e5]
- Updated dependencies [ba30fe3]
- Updated dependencies [ba30fe3]
- Updated dependencies [4bf052c]
- Updated dependencies [eab5d15]
- Updated dependencies [062f668]
- Updated dependencies [44a1375]
- Updated dependencies [b79d031]
- Updated dependencies [1cab5c0]
- Updated dependencies [614322a]
- Updated dependencies [1e6c3e8]
- Updated dependencies [e2b927f]
- Updated dependencies [5ee600a]
- Updated dependencies [e5cc244]
- Updated dependencies [29916c0]
- Updated dependencies [8c5666a]
- Updated dependencies [cc0f275]
- Updated dependencies [31f5b10]
- Updated dependencies [4b342a9]
- Updated dependencies [c028a68]
- Updated dependencies [1488b8e]
- Updated dependencies [c986559]
- Updated dependencies [e09b596]
- Updated dependencies [c4a5d6c]
- Updated dependencies [a64c7de]
- Updated dependencies [ccd952c]
- Updated dependencies [e081648]
- Updated dependencies [acf5afc]
- Updated dependencies [eca6f7c]
- Updated dependencies [648304f]
- Updated dependencies [1115352]
- Updated dependencies [f679a85]
- Updated dependencies [f0f18a8]
- Updated dependencies [3894020]
- Updated dependencies [1bfdf93]
- Updated dependencies [161af62]
- Updated dependencies [8890abb]
- Updated dependencies [a7d4a70]
- Updated dependencies [4972935]
- Updated dependencies [7388931]
- Updated dependencies [e4f4935]
- Updated dependencies [c1b94e0]
- Updated dependencies [9d3f04e]
- Updated dependencies [885d761]
- Updated dependencies [32cb240]
- Updated dependencies [5216d15]
- Updated dependencies [dcf452f]
- Updated dependencies [7c19ac3]
- Updated dependencies [0a435e1]
- Updated dependencies [b7e8892]
- Updated dependencies [dce67e5]
- Updated dependencies [b85dbe4]
- Updated dependencies [11090b8]
- Updated dependencies [40cf12a]
- Updated dependencies [80c88bc]
- Updated dependencies [5113048]
- Updated dependencies [c043a79]
- Updated dependencies [182aafa]
- Updated dependencies [e7946ec]
- Updated dependencies [0bd7f02]
- Updated dependencies [cfa291a]
- Updated dependencies [fac0952]
- Updated dependencies [693f29e]
- Updated dependencies [f5eb61f]
- Updated dependencies [ef2bcaa]
- Updated dependencies [20ff6ac]
- Updated dependencies [d76de01]
- Updated dependencies [eab7341]
- Updated dependencies [7ecd1bd]
- Updated dependencies [e585d33]
- Updated dependencies [e30cff2]
- Updated dependencies [21b4e54]
- Updated dependencies [5d83780]
- Updated dependencies [4f8503d]
- Updated dependencies [343f88d]
- Updated dependencies [362f7cf]
- Updated dependencies [71704b6]
- Updated dependencies [7e8d62c]
- Updated dependencies [af74c0e]
- Updated dependencies [d32e1c0]
- Updated dependencies [87ff483]
- Updated dependencies [502e36c]
- Updated dependencies [40cd543]
- Updated dependencies [4d55b0a]
- Updated dependencies [97702d7]
- Updated dependencies [35e4404]
- Updated dependencies [8c59b43]
- Updated dependencies [d5e607e]
- Updated dependencies [e079194]
- Updated dependencies [9256dc9]
- Updated dependencies [6ff326c]
- Updated dependencies [9cf1164]
- Updated dependencies [baa7130]
- Updated dependencies [d59b415]
- Updated dependencies [01c0ba0]
- Updated dependencies [0855a71]
- Updated dependencies [0acf5cf]
- Updated dependencies [221ff00]
- Updated dependencies [625813c]
- Updated dependencies [92147f5]
- Updated dependencies [a22879d]
- Updated dependencies [18f6217]
- Updated dependencies [fbb8a3d]
- Updated dependencies [c2b1503]
- Updated dependencies [0498a31]
- Updated dependencies [f6b59e6]
- Updated dependencies [a7cd740]
- Updated dependencies [34b7990]
- Updated dependencies [9427c0e]
- Updated dependencies [d7d4a4d]
- Updated dependencies [54e88d4]
- Updated dependencies [5b1e697]
- Updated dependencies [be00508]
- Updated dependencies [e3af294]
- Updated dependencies [90bd287]
- Updated dependencies [4b34e1a]
- Updated dependencies [110d6b7]
- Updated dependencies [2642b60]
- Updated dependencies [1160477]
- Updated dependencies [8a6c80b]
- Updated dependencies [73c5566]
- Updated dependencies [73c5566]
- Updated dependencies [c5256a7]
- Updated dependencies [f423573]
- Updated dependencies [75061c3]
- Updated dependencies [1294586]
- Updated dependencies [dcc057b]
- Updated dependencies [06e1f91]
- Updated dependencies [6b0150c]
- Updated dependencies [5b305c1]
- Updated dependencies [f9ee636]
- Updated dependencies [7d2e3cd]
- Updated dependencies [f464cd4]
- Updated dependencies [12031a3]
- Updated dependencies [167191e]
- Updated dependencies [aa697c6]
- Updated dependencies [06b61b0]
- Updated dependencies [088cf57]
- Updated dependencies [481226f]
- Updated dependencies [bca2629]
- Updated dependencies [2a41584]
- Updated dependencies [518ed09]
- Updated dependencies [f6322df]
- Updated dependencies [0f8e0ca]
- Updated dependencies [aecc79e]
- Updated dependencies [4ab4b00]
- Updated dependencies [19f2f4e]
- Updated dependencies [166fd66]
- Updated dependencies [5955173]
- Updated dependencies [273dd8e]
- Updated dependencies [08b775b]
- Updated dependencies [94840c9]
- Updated dependencies [c040c39]
- Updated dependencies [ffb6be5]
- Updated dependencies [cb0254f]
- Updated dependencies [2a95b86]
- Updated dependencies [cb0254f]
- Updated dependencies [cb0254f]
- Updated dependencies [7d3594d]
- Updated dependencies [791d80c]
- Updated dependencies [23be5a2]
- Updated dependencies [36852d6]
- Updated dependencies [5793467]
- Updated dependencies [9ed97b4]
- Updated dependencies [e1f7c94]
- Updated dependencies [ed1a11b]
- Updated dependencies [8d14ae9]
- Updated dependencies [8929521]
- Updated dependencies [0895e1c]
- Updated dependencies [9890078]
- Updated dependencies [fe1dc02]
- Updated dependencies [60f248b]
- Updated dependencies [6c6b627]
- Updated dependencies [51b042c]
- Updated dependencies [3ec2c60]
- Updated dependencies [e7e82e5]
- Updated dependencies [cb79b9b]
- Updated dependencies [47330eb]
- Updated dependencies [649db08]
- Updated dependencies [349cb3b]
- Updated dependencies [8b9cd06]
- Updated dependencies [e21a7a8]
- Updated dependencies [56e3840]
- Updated dependencies [051b187]
- Updated dependencies [d13c413]
- Updated dependencies [3a7166e]
- Updated dependencies [01dca60]
- Updated dependencies [822c535]
- Updated dependencies [266e3dd]
- Updated dependencies [8182e94]
- Updated dependencies [c14ca05]
- Updated dependencies [6b79e2c]
- Updated dependencies [f70d090]
- Updated dependencies [61343a3]
- Updated dependencies [f0b1db5]
- Updated dependencies [e3ee4b9]
- Updated dependencies [383c7f2]
- Updated dependencies [97935af]
- Updated dependencies [c8334ee]
- Updated dependencies [343e5e2]
- Updated dependencies [3dcc5fc]
- Updated dependencies [8981e05]
- Updated dependencies [b00e06f]
- Updated dependencies [502fe49]
- Updated dependencies [dcd610b]
- Updated dependencies [78bdff6]
- Updated dependencies [5c21b38]
- Updated dependencies [960b871]
- Updated dependencies [77b9c1c]
- Updated dependencies [c6b31d0]
- Updated dependencies [51016a3]
- Updated dependencies [3c29e75]
- Updated dependencies [1f8ae50]
- Updated dependencies [1f8ae50]
- Updated dependencies [1f8ae50]
- Updated dependencies [6f2fa86]
- Updated dependencies [de56ea8]
- Updated dependencies [58e4b2d]
- Updated dependencies [bdb2613]
- Updated dependencies [94b3081]
- Updated dependencies [fbdf1f0]
- Updated dependencies [cb8262b]
- Updated dependencies [64a0035]
- Updated dependencies [d5b1962]
- Updated dependencies [ad231d5]
- Updated dependencies [1106e5b]
- Updated dependencies [b6976f8]
- Updated dependencies [d5bf2dd]
- Updated dependencies [84f7bb5]
- Updated dependencies [d93cd11]
- Updated dependencies [aa74450]
- Updated dependencies [1d35a7c]
- Updated dependencies [2b73990]
- Updated dependencies [fb7fd0c]
- Updated dependencies [6c463cc]
- Updated dependencies [2b018c8]
- Updated dependencies [ed5d1b5]
- Updated dependencies [e6b25cb]
- Updated dependencies [74b8d2c]
- Updated dependencies [636929d]
- Updated dependencies [27d33fd]
- Updated dependencies [f530f22]
- Updated dependencies [3a0d234]
- Updated dependencies [14a5c9d]
- Updated dependencies [ce992d8]
- Updated dependencies [c23098c]
- Updated dependencies [3185502]
- Updated dependencies [4c6936e]
- Updated dependencies [c2e58b6]
- Updated dependencies [87c4dab]
- Updated dependencies [b7fa96f]
- Updated dependencies [1c690f9]
- Updated dependencies [7fa69ef]
- Updated dependencies [fc2ef30]
- Updated dependencies [7808e32]
- Updated dependencies [346fb90]
- Updated dependencies [1b80e58]
- Updated dependencies [a2e5265]
- Updated dependencies [fc0f669]
- Updated dependencies [e6e5da5]
- Updated dependencies [5fe6523]
- Updated dependencies [c05cd14]
- Updated dependencies [e0b77ed]
- Updated dependencies [90b2f7c]
- Updated dependencies [5fb38a1]
- Updated dependencies [1325e14]
- Updated dependencies [8f83b2e]
- Updated dependencies [9aac550]
- Updated dependencies [5ed1653]
- Updated dependencies [5da2912]
- Updated dependencies [7c0b57c]
- Updated dependencies [092ba9d]
- Updated dependencies [3da872c]
- Updated dependencies [f7490c0]
- Updated dependencies [c4df167]
- Updated dependencies [b654bf1]
- Updated dependencies [295d24c]
- Updated dependencies [aea20fe]
- Updated dependencies [aea20fe]
- Updated dependencies [9e9f40b]
- Updated dependencies [e3edde2]
- Updated dependencies [e93e5da]
- Updated dependencies [8e75fe2]
- Updated dependencies [6f8921c]
- Updated dependencies [dbf386a]
- Updated dependencies [ee008ba]
- Updated dependencies [08eb3a3]
- Updated dependencies [1ccd5c8]
- Updated dependencies [fae8794]
- Updated dependencies [6fc662d]
- Updated dependencies [65c6cc7]
- Updated dependencies [2051878]
- Updated dependencies [31ecca6]
- Updated dependencies [24eb2d4]
- Updated dependencies [fe94a60]
- Updated dependencies [2481f9e]
- Updated dependencies [346fb90]
- Updated dependencies [5cb4dd4]
- Updated dependencies [5379f01]
- Updated dependencies [493297b]
- Updated dependencies [7a55063]
- Updated dependencies [f2bc30a]
- Updated dependencies [fded980]
- Updated dependencies [33c3a35]
- Updated dependencies [1cd7f21]
- Updated dependencies [fc8da51]
- Updated dependencies [17c7dd1]
- Updated dependencies [32f87c3]
- Updated dependencies [565684a]
- Updated dependencies [b4b3fb8]
- Updated dependencies [adc8bc4]
- Updated dependencies [adc8bc4]
- Updated dependencies [82b545b]
- Updated dependencies [6434c8a]
- Updated dependencies [ea61347]
- Updated dependencies [2ccfb14]
- Updated dependencies [f82b0ec]
- Updated dependencies [0b5944f]
- Updated dependencies [5810116]
- Updated dependencies [09ad21f]
- Updated dependencies [4e5da5e]
- Updated dependencies [4b5af49]
- Updated dependencies [ee2b7c9]
- Updated dependencies [e4e1730]
- Updated dependencies [727fbf1]
- Updated dependencies [d0f2958]
- Updated dependencies [37e9738]
- Updated dependencies [f34e5d5]
- Updated dependencies [03d28e4]
- Updated dependencies [02951d5]
- Updated dependencies [993031a]
- Updated dependencies [1b6eed0]
- Updated dependencies [84366d7]
- Updated dependencies [5b316e6]
- Updated dependencies [93afcf2]
- Updated dependencies [9e9f361]
- Updated dependencies [4f731e1]
- Updated dependencies [9d3cc77]
- Updated dependencies [d2b2ffb]
- Updated dependencies [ef43bf2]
- Updated dependencies [81f6e74]
- Updated dependencies [a19eb90]
- Updated dependencies [ba52057]
- Updated dependencies [6d64f5b]
- Updated dependencies [6dc38fb]
- Updated dependencies [0ae426c]
- Updated dependencies [5e8adf4]
- Updated dependencies [0b65c35]
- Updated dependencies [0ebaa5e]
- Updated dependencies [58a8b4d]
- Updated dependencies [44dd89f]
- Updated dependencies [89140d4]
- Updated dependencies [63a5c35]
- Updated dependencies [9822696]
- Updated dependencies [b675f51]
- Updated dependencies [12ae40f]
- Updated dependencies [b689ef7]
- Updated dependencies [441e6ff]
- Updated dependencies [4ed816a]
- Updated dependencies [1ad747f]
- Updated dependencies [82fc3ba]
- Updated dependencies [4b5b07c]
- Updated dependencies [17b8548]
- Updated dependencies [f3f8475]
- Updated dependencies [11a7f80]
- Updated dependencies [8d9aaa0]
- Updated dependencies [8815893]
- Updated dependencies [dba742f]
- Updated dependencies [30fc2db]
- Updated dependencies [3666405]
- Updated dependencies [3416b8f]
- Updated dependencies [6022bc6]
- Updated dependencies [7e4bd05]
- Updated dependencies [c02db7d]
- Updated dependencies [ae4490d]
- Updated dependencies [dcefe50]
- Updated dependencies [0acf8ae]
- Updated dependencies [9a9b120]
- Updated dependencies [5f2f43f]
- Updated dependencies [53d74a3]
- Updated dependencies [eff7a8b]
- Updated dependencies [bcd97e5]
- Updated dependencies [7259f2a]
- Updated dependencies [be37e8f]
- Updated dependencies [0286028]
- Updated dependencies [af0356e]
- Updated dependencies [366593d]
- Updated dependencies [a0a380c]
- Updated dependencies [afdbeac]
- Updated dependencies [017c5ab]
- Updated dependencies [d04c090]
- Updated dependencies [5155646]
- Updated dependencies [e2e1167]
- Updated dependencies [62d626a]
- Updated dependencies [8132f83]
- Updated dependencies [e766a5c]
- Updated dependencies [e766a5c]
- Updated dependencies [69d749a]
- Updated dependencies [3ebd94c]
- Updated dependencies [1db8920]
- Updated dependencies [f5ef024]
- Updated dependencies [6998c85]
- Updated dependencies [f1bef1c]
- Updated dependencies [8b5c059]
- Updated dependencies [43db914]
- Updated dependencies [f7ab04e]
- Updated dependencies [ca97532]
- Updated dependencies [fbe3d10]
- Updated dependencies [728082e]
- Updated dependencies [a55f8a1]
- Updated dependencies [db556c6]
- Updated dependencies [b6a8577]
- Updated dependencies [09b7bec]
- Updated dependencies [783bb9d]
- Updated dependencies [a64ee51]
- Updated dependencies [cbae3e6]
- Updated dependencies [0089770]
- Updated dependencies [596e851]
- Updated dependencies [0538da3]
- Updated dependencies [df177e4]
- Updated dependencies [8b483f5]
- Updated dependencies [c54e472]
- Updated dependencies [be3fde5]
- Updated dependencies [8b513a1]
- Updated dependencies [1b41573]
- Updated dependencies [f8bd78b]
- Updated dependencies [d5bed1b]
- Updated dependencies [4c00cd9]
- Updated dependencies [6ba064b]
- Updated dependencies [bca8268]
- Updated dependencies [9a8401c]
- Updated dependencies [40f2a2a]
- Updated dependencies [103cf20]
- Updated dependencies [4a5e3c4]
- Updated dependencies [21c4f11]
- Updated dependencies [e8dfa72]
- Updated dependencies [80916f0]
- Updated dependencies [e0e5926]
- Updated dependencies [23b7133]
- Updated dependencies [50e46f7]
- Updated dependencies [0daee4c]
- Updated dependencies [f413c43]
- Updated dependencies [df6bd42]
- Updated dependencies [a1bb004]
- Updated dependencies [ba2c714]
- Updated dependencies [b8ab7bb]
- Updated dependencies [8b5b150]
- Updated dependencies [0390cb7]
- Updated dependencies [7de29ed]
- Updated dependencies [040773e]
- Updated dependencies [b8bbaad]
- Updated dependencies [066cfec]
- Updated dependencies [6968906]
- Updated dependencies [8abaa69]
- Updated dependencies [4692873]
- Updated dependencies [b508016]
- Updated dependencies [68bd55e]
- Updated dependencies [397ffff]
- Updated dependencies [d291abc]
- Updated dependencies [5175b2c]
- Updated dependencies [e50ebd3]
- Updated dependencies [60bb6ad]
- Updated dependencies [69fcd26]
- Updated dependencies [8cc0eac]
- Updated dependencies [2b9d152]
- Updated dependencies [04bcdcd]
- Updated dependencies [26b7542]
- Updated dependencies [aad0f3b]
- Updated dependencies [40dfae6]
- Updated dependencies [2a46fdf]
- Updated dependencies [8e06ddb]
- Updated dependencies [1567efd]
- Updated dependencies [dc29d7b]
- Updated dependencies [d92a334]
- Updated dependencies [6cd6786]
- Updated dependencies [9929aad]
- Updated dependencies [62fad27]
- Updated dependencies [68385c9]
- Updated dependencies [96bdc0c]
- Updated dependencies [358e113]
- Updated dependencies [dc8ac5f]
- Updated dependencies [84030e7]
- Updated dependencies [150a8f1]
- Updated dependencies [36b16d0]
- Updated dependencies [0dd1b6e]
- Updated dependencies [8b80a1f]
- Updated dependencies [01d6eef]
- Updated dependencies [69ad978]
- Updated dependencies [7e50691]
- Updated dependencies [3f4a682]
- Updated dependencies [19f5913]
- Updated dependencies [0480c21]
- Updated dependencies [4daaa26]
- Updated dependencies [fdec6a7]
- Updated dependencies [c9f75cc]
- Updated dependencies [1c5f574]
- Updated dependencies [3213bdd]
- Updated dependencies [5aae6e3]
- Updated dependencies [262c31a]
- Updated dependencies [17c9d0d]
- Updated dependencies [c85cbd1]
- Updated dependencies [b156524]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [ac1c9a3]
- Updated dependencies [ac1c9a3]
- Updated dependencies [ac1c9a3]
- Updated dependencies [ac1c9a3]
- Updated dependencies [3c63447]
- Updated dependencies [a00c82c]
- Updated dependencies [8a31f1f]
- Updated dependencies [66ee374]
- Updated dependencies [c7839f0]
- Updated dependencies [8dc7b97]
- Updated dependencies [b213602]
- Updated dependencies [ff80c02]
- Updated dependencies [a1b6ff2]
- Updated dependencies [f99e568]
- Updated dependencies [c840b5c]
- Updated dependencies [5debde1]
- Updated dependencies [cc15f47]
- Updated dependencies [afc34f6]
- Updated dependencies [2585f74]
- Updated dependencies [bfce267]
- Updated dependencies [1f194da]
- Updated dependencies [dca9a4d]
- Updated dependencies [ab7c0ab]
- Updated dependencies [905e47a]
- Updated dependencies [3191edd]
- Updated dependencies [e435502]
- Updated dependencies [ecc9b4f]
- Updated dependencies [3d2061e]
- Updated dependencies [a9f639c]
- Updated dependencies [16fa46b]
- Updated dependencies [0879854]
- Updated dependencies [f8dbcfd]
- Updated dependencies [c487260]
- Updated dependencies [1b16b05]
- Updated dependencies [c941e11]
- Updated dependencies [663dbca]
- Updated dependencies [6f6eede]
- Updated dependencies [db03523]
- Updated dependencies [1dfc827]
- Updated dependencies [b056efa]
- Updated dependencies [700d6a8]
- Updated dependencies [82e1377]
- Updated dependencies [874b620]
- Updated dependencies [fc5b48b]
- Updated dependencies [49b8efb]
- Updated dependencies [eb6a1f1]
- Updated dependencies [9a56ad3]
- Updated dependencies [fa213c7]
- Updated dependencies [8b51bd5]
- Updated dependencies [4169105]
- Updated dependencies [2aaba36]
- Updated dependencies [49a9053]
- Updated dependencies [a0ee361]
- Updated dependencies [b56916a]
- Updated dependencies [4836c07]
- Updated dependencies [ffbecc7]
- Updated dependencies [9e451e7]
- Updated dependencies [a4144c0]
- Updated dependencies [4953aac]
- Updated dependencies [1a34dfc]
- Updated dependencies [844d9d5]
- Updated dependencies [19ceb3b]
- Updated dependencies [12e6b15]
- Updated dependencies [524d99e]
- Updated dependencies [7f32622]
- Updated dependencies [795f86e]
- Updated dependencies [db66fab]
- Updated dependencies [cac5fed]
- Updated dependencies [c79f946]
- Updated dependencies [6e13de7]
- Updated dependencies [de8761b]
- Updated dependencies [f02985c]
- Updated dependencies [a51b803]
- Updated dependencies [8773344]
- Updated dependencies [e4cf0a2]
- Updated dependencies [c34b261]
- Updated dependencies [407c63b]
- Updated dependencies [407c63b]
- Updated dependencies [b37e4f0]
- Updated dependencies [5710c28]
- Updated dependencies [ffabac8]
- Updated dependencies [c7c6991]
- Updated dependencies [3f89b13]
- Updated dependencies [0429a0e]
- Updated dependencies [28fd4bc]
- Updated dependencies [22b109f]
- Updated dependencies [b30fce9]
- Updated dependencies [1b8a074]
- Updated dependencies [3be042f]
- Updated dependencies [76eb34b]
- Updated dependencies [9dae52d]
- Updated dependencies [2d46d62]
- Updated dependencies [46a0c30]
- Updated dependencies [b850354]
- Updated dependencies [7fc83e3]
- Updated dependencies [2cdd524]
- Updated dependencies [40cbb80]
- Updated dependencies [ab1647b]
- Updated dependencies [cd65755]
- Updated dependencies [b7eda01]
- Updated dependencies [3b82bec]
- Updated dependencies [e5d023b]
- Updated dependencies [3bc66f3]
- Updated dependencies [0daa0da]
- Updated dependencies [8e79fa6]
- Updated dependencies [48ea299]
- Updated dependencies [2033e81]
- Updated dependencies [36e21e0]
- Updated dependencies [3ec46a4]
- Updated dependencies [84f4919]
- Updated dependencies [dee2590]
- Updated dependencies [dab0d32]
- Updated dependencies [137d960]
- Updated dependencies [51a5194]
- Updated dependencies [5fbc8b4]
- Updated dependencies [2a6a5c9]
- Updated dependencies [96a4e1c]
- Updated dependencies [1ea2643]
- Updated dependencies [5b90c25]
- Updated dependencies [7bebda0]
- Updated dependencies [5b98d88]
- Updated dependencies [71a3880]
- Updated dependencies [39f8cd5]
- Updated dependencies [bcb85af]
- Updated dependencies [02f5977]
- Updated dependencies [fcb6ed2]
- Updated dependencies [1e267a5]
- Updated dependencies [8b34a70]
- Updated dependencies [89d1f39]
- Updated dependencies [fce4479]
- Updated dependencies [e1418c1]
- Updated dependencies [f90de7a]
- Updated dependencies [c33f31f]
- Updated dependencies [e2e9bd3]
- Updated dependencies [644ebcb]
- Updated dependencies [d1d4aea]
- Updated dependencies [fa62b8f]
- Updated dependencies [04a9123]
- Updated dependencies [32cf777]
- Updated dependencies [3ddd142]
- Updated dependencies [da0cf7a]
- Updated dependencies [d312da9]
- Updated dependencies [d312da9]
- Updated dependencies [fef7709]
- Updated dependencies [df72c1b]
- Updated dependencies [b1961a3]
- Updated dependencies [86c6c04]
- Updated dependencies [f46c1b5]
- Updated dependencies [073f719]
- Updated dependencies [bdd12c5]
- Updated dependencies [63b080e]
- Updated dependencies [a9cdefb]
- Updated dependencies [490bf6f]
- Updated dependencies [7ba7692]
- Updated dependencies [26ffcb1]
- Updated dependencies [1a18380]
- Updated dependencies [d0ecc3b]
- Updated dependencies [648e7c8]
- Updated dependencies [860630b]
- Updated dependencies [f6fb0e1]
- Updated dependencies [6fe2a34]
- Updated dependencies [275a349]
- Updated dependencies [6589094]
- Updated dependencies [73cf270]
- Updated dependencies [25b50e4]
- Updated dependencies [8c278d9]
- Updated dependencies [dc4a308]
- Updated dependencies [1061c61]
- Updated dependencies [6f3fac8]
- Updated dependencies [74ad094]
- Updated dependencies [ef2d465]
- Updated dependencies [4a20148]
- Updated dependencies [bb38bc6]
- Updated dependencies [b1c9ff5]
- Updated dependencies [190a627]
- Updated dependencies [0bec31d]
- Updated dependencies [22f3915]
- Updated dependencies [99cfd3c]
- Updated dependencies [10503f0]
- Updated dependencies [acef5b1]
- Updated dependencies [dcbc9a6]
- Updated dependencies [89dffad]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [08dd976]
- Updated dependencies [2cb6b27]
- Updated dependencies [c99b1c3]
- Updated dependencies [81e5392]
- Updated dependencies [b24f51f]
- Updated dependencies [cb45508]
- Updated dependencies [c0a96ed]
- Updated dependencies [e5cd574]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [6563856]
- Updated dependencies [3bebc0f]
- Updated dependencies [3357a24]
- Updated dependencies [1c13844]
- Updated dependencies [8f637fe]
- Updated dependencies [16aa2a1]
- Updated dependencies [a214433]
- Updated dependencies [c087a03]
- Updated dependencies [2a93707]
- Updated dependencies [c12fbdd]
- Updated dependencies [35d0ed2]
- Updated dependencies [ed0c118]
- Updated dependencies [617d557]
- Updated dependencies [7e78a4d]
- Updated dependencies [8654050]
- Updated dependencies [9f0cd25]
- Updated dependencies [c880dac]
- Updated dependencies [a26f3ff]
- Updated dependencies [edc21c4]
- Updated dependencies [83f3f17]
- Updated dependencies [adfbca4]
- Updated dependencies [6184b14]
- Updated dependencies [b9bcc37]
- Updated dependencies [5a53ada]
- Updated dependencies [7d991ab]
- Updated dependencies [14f572c]
- Updated dependencies [ba971d9]
- Updated dependencies [3d8ac4f]
- Updated dependencies [bf6ae59]
- Updated dependencies [2d181e0]
- Updated dependencies [f0c3a97]
- Updated dependencies [058ab49]
- Updated dependencies [35f3285]
- Updated dependencies [0e91235]
- Updated dependencies [8d43080]
- Updated dependencies [a0b1c04]
- Updated dependencies [bbc8b00]
- Updated dependencies [e5cd574]
- Updated dependencies [654a8cc]
- Updated dependencies [8365b9f]
- Updated dependencies [71867f6]
- Updated dependencies [11a2fd0]
- Updated dependencies [46ef353]
- Updated dependencies [a9cdefb]
- Updated dependencies [7514e6b]
- Updated dependencies [bc14365]
- Updated dependencies [cda8802]
- Updated dependencies [90bbb78]
- Updated dependencies [b107824]
- Updated dependencies [6a318a2]
- Updated dependencies [726605f]
- Updated dependencies [c2d62e4]
- Updated dependencies [4b50c2e]
- Updated dependencies [daf50bb]
- Updated dependencies [67f673c]
- Updated dependencies [640d5f9]
- Updated dependencies [a9b772d]
- Updated dependencies [1c01a6f]
- Updated dependencies [ec40424]
- Updated dependencies [d25c799]
- Updated dependencies [161d6d9]
- Updated dependencies [bf389a8]
- Updated dependencies [3ac0107]
- Updated dependencies [c21e757]
- Updated dependencies [73cc7be]
- Updated dependencies [e24ed6a]
- Updated dependencies [d4c984e]
- Updated dependencies [27342ed]
- Updated dependencies [e46e723]
- Updated dependencies [40bbd9b]
- Updated dependencies [f7eda88]
- Updated dependencies [f586b7f]
- Updated dependencies [b26f06f]
- Updated dependencies [5717183]
- Updated dependencies [f981e0e]
- Updated dependencies [0b0e31f]
- Updated dependencies [13d304a]
- Updated dependencies [3af3191]
- Updated dependencies [1795479]
- Updated dependencies [c3ba1be]
- Updated dependencies [b3ed5a8]
- Updated dependencies [a325173]
- Updated dependencies [a325173]
- Updated dependencies [e15f44a]
- Updated dependencies [58cd18d]
- Updated dependencies [e7eedf7]
- Updated dependencies [e7eedf7]
- Updated dependencies [33e8b13]
- Updated dependencies [2c126c1]
- Updated dependencies [ebb175a]
- Updated dependencies [82d20a8]
- Updated dependencies [c615eb4]
- Updated dependencies [12a5f19]
- Updated dependencies [adcf39b]
- Updated dependencies [f740ce0]
- Updated dependencies [89315ce]
- Updated dependencies [f71b2f0]
- Updated dependencies [cdaafd2]
- Updated dependencies [27bd956]
- Updated dependencies [bc03aef]
- Updated dependencies [a8c5383]
- Updated dependencies [c2d62e4]
- Updated dependencies [acf6297]
- Updated dependencies [ce32b01]
- Updated dependencies [55fd362]
- Updated dependencies [287ce5c]
- Updated dependencies [d1d4aea]
- Updated dependencies [55fd362]
- Updated dependencies [652d06d]
- Updated dependencies [d7a984c]
- Updated dependencies [99913b2]
- Updated dependencies [c868d22]
- Updated dependencies [c9f9536]
- Updated dependencies [37370d5]
- Updated dependencies [29fe7b4]
- Updated dependencies [ccea750]
- Updated dependencies [72c9d11]
- Updated dependencies [c8f29ed]
- Updated dependencies [202afe1]
- Updated dependencies [a85c9ff]
- Updated dependencies [3924fdf]
- Updated dependencies [90a72b3]
- Updated dependencies [4a3693b]
- Updated dependencies [43e8d62]
- Updated dependencies [2ea54c2]
- Updated dependencies [cebcf21]
- Updated dependencies [7ec651c]
- Updated dependencies [160f4db]
- Updated dependencies [68d2158]
- Updated dependencies [38391a9]
- Updated dependencies [c46cae2]
- Updated dependencies [ca6b61b]
- Updated dependencies [03fdce3]
- Updated dependencies [9e5e5c4]
- Updated dependencies [46015a9]
- Updated dependencies [3965282]
- Updated dependencies [8774649]
- Updated dependencies [1111cec]
- Updated dependencies [53a5e3e]
- Updated dependencies [6e512c9]
- Updated dependencies [27a0c43]
- Updated dependencies [08128a2]
- Updated dependencies [4d4fe1c]
- Updated dependencies [9f96835]
- Updated dependencies [8069d8b]
- Updated dependencies [6f97086]
- Updated dependencies [764d2c9]
- Updated dependencies [93c070a]
- Updated dependencies [d338539]
- Updated dependencies [fee01fb]
- Updated dependencies [33bc81f]
- Updated dependencies [135bf33]
- Updated dependencies [c06d999]
- Updated dependencies [df50f34]
- Updated dependencies [89315ce]
- Updated dependencies [f6708fb]
- Updated dependencies [4f9d413]
- Updated dependencies [b7a139a]
- Updated dependencies [e57965c]
- Updated dependencies [1ce16e4]
- Updated dependencies [9ee5116]
- Updated dependencies [ba0d567]
- Updated dependencies [0021454]
- Updated dependencies [4d1af26]
- Updated dependencies [9247715]
- Updated dependencies [1cc1eb5]
- Updated dependencies [274f3a2]
- Updated dependencies [3ab18c8]
- Updated dependencies [15428bd]
- Updated dependencies [b4eb83a]
- Updated dependencies [f19fe6d]
- Updated dependencies [d5a63a5]
- Updated dependencies [09cf707]
- Updated dependencies [b1f211c]
- Updated dependencies [c2eeb93]
- Updated dependencies [06b8015]
- Updated dependencies [012a02a]
- Updated dependencies [155b1b0]
- Updated dependencies [67d0139]
- Updated dependencies [a0a6aea]
- Updated dependencies [f5917e5]
- Updated dependencies [b0396a2]
- Updated dependencies [b0396a2]
- Updated dependencies [a0b32aa]
- Updated dependencies [f6e2b2f]
- Updated dependencies [adbb1ab]
- Updated dependencies [a534355]
- Updated dependencies [ffd01e2]
- Updated dependencies [c2eaa7f]
- Updated dependencies [23e517e]
- Updated dependencies [101f479]
- Updated dependencies [a9b772d]
- Updated dependencies [a2ed15e]
- Updated dependencies [23207d2]
- Updated dependencies [0dbedad]
- Updated dependencies [4a10dd7]
- Updated dependencies [ddae5fa]
- Updated dependencies [5c80183]
- Updated dependencies [cec24da]
- Updated dependencies [586a697]
- Updated dependencies [b1556ca]
- Updated dependencies [83101be]
- Updated dependencies [e28c864]
- Updated dependencies [0186f13]
- Updated dependencies [d29f99d]
- Updated dependencies [fc32f68]
- Updated dependencies [8f0048d]
- Updated dependencies [2a09e09]
- Updated dependencies [2a60d89]
- Updated dependencies [11e584a]
- Updated dependencies [fe2471e]
- Updated dependencies [5b83b84]
- Updated dependencies [808781b]
- Updated dependencies [b046d89]
- Updated dependencies [cbf4e83]
- Updated dependencies [557de0e]
- Updated dependencies [9fa80d8]
- Updated dependencies [e7945d2]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [15428bd]
- Updated dependencies [5ba727d]
- Updated dependencies [3eaf46d]
- Updated dependencies [2231b10]
- Updated dependencies [63e4a8c]
- Updated dependencies [c2eaa7f]
- Updated dependencies [825fd45]
- Updated dependencies [e506e3a]
- Updated dependencies [ce00944]
- Updated dependencies [f6708fb]
- Updated dependencies [5758d88]
- Updated dependencies [8b4251f]
- Updated dependencies [f5218bb]
- Updated dependencies [4edaa5a]
- Updated dependencies [4e746b4]
- Updated dependencies [ac31071]
- Updated dependencies [e21975f]
- Updated dependencies [a0b32aa]
- Updated dependencies [ee0802f]
- Updated dependencies [112a0d3]
  - @objectstack/spec@19.1.0
  - @objectstack/objectql@19.1.0
  - @objectstack/service-automation@19.1.0
  - @objectstack/core@19.1.0
  - @objectstack/plugin-audit@19.1.0
  - @objectstack/runtime@19.1.0
  - @objectstack/plugin-auth@19.1.0
  - @objectstack/metadata@19.1.0
  - @objectstack/service-datasource@19.1.0
  - @objectstack/rest@19.1.0
  - @objectstack/plugin-security@19.1.0
  - @objectstack/service-analytics@19.1.0
  - @objectstack/service-settings@19.1.0
  - @objectstack/plugin-approvals@19.1.0
  - @objectstack/service-messaging@19.1.0
  - @objectstack/platform-objects@19.1.0
  - @objectstack/mcp@19.1.0
  - @objectstack/service-knowledge@19.1.0
  - @objectstack/plugin-sharing@19.1.0
  - @objectstack/plugin-webhooks@19.1.0
  - @objectstack/service-print@19.1.0
  - @objectstack/service-storage@19.1.0
  - @objectstack/plugin-email@19.1.0
  - @objectstack/plugin-hono-server@19.1.0
  - @objectstack/service-package@19.1.0
  - @objectstack/trigger-record-change@19.1.0
  - @objectstack/types@19.1.0
  - @objectstack/trigger-schedule@19.1.0
  - @objectstack/trigger-api@19.1.0
  - @objectstack/service-mailbox@19.1.0
  - @objectstack/service-realtime@19.1.0
  - @objectstack/service-job@19.1.0
  - @objectstack/plugin-pinyin-search@19.1.0
  - @objectstack/knowledge-pgvector@19.1.0
  - @objectstack/service-cache@19.1.0
  - @objectstack/service-push@19.1.0
  - @objectstack/service-queue@19.1.0
  - @objectstack/service-record-context@19.1.0
  - @objectstack/service-segmenter@19.1.0
  - @objectstack/service-sms@19.1.0

## 19.0.0

### Minor Changes

- 0296d97: feat(plugin-audit): the audit log is sealed by default, and sealed rows expire by whole checkpoints under a signed expiry amendment
  
  Clause-②: yes (narrowing) — narrowed: because `sys_audit_log` now declares `lifecycle.seal` on every deployment, `os migrate audit-key-material`, `audit-mail-bodies`, `audit-metadata-bodies` and `audit-side-copies` with `--apply` refuse on SQLite or Turso without `--sealer-stopped`, and on Postgres or MySQL take the audit seal lock and refuse when a sealer pass still holds it after ten minutes, where 18.6.0 ran them unlocked on a deployment that sealed nothing; `os audit verify` exits 1 on a row in a window at or before the newest window a trusted `window` checkpoint names that no checkpoint holds (`late`, unsealed), where it read the window unsealed and exited 0; `os audit verify` refuses with `archive_not_connected` and exits 2 wherever the `archive` datasource is declared and not connected on its own boot, where 18.6.0 printed that nothing is sealed and exited 0; `verifyAuditLedger` throws for `sys_audit_log` when the `archive` datasource it archives to is not connected and no `archive` is passed; and on an object whose packaged metadata declares `lifecycle.seal` and no `archive`, a `lifecycle` settings override of `retention.maxAge` or `ttl.expireAfter` below the declared window, global or for one organization, is rejected and reported at `error`, and the declared window applies, where 18.6.0 applied it. An object created at runtime is outside the override arm and outside signed expiry: it keeps the 18.6.0 row-cutoff retention sweep, and a settings override applies to it; the `os audit verify` arms hold for it as for any sealed object. This breaks the bound changeset `35c9a30` (#33675) set, "No object declares `lifecycle.seal` by default, so a deployment that did not opt in sees no change": this release is the one that opts every deployment in. Widened: `@objectstack/objectql` `LifecycleService.registerExpiryPrefix` and the types `LifecycleExpiryPrefix`, `LifecycleExpiryPrefixRequest` (with its `tenants` windows and `tenantColumn`), `LifecycleExpiryPrefixRun`, the predicate `takesSignedExpiry` with its type `SignedExpiryRegistryLike`, and three optional owner reads on `LifecycleEngineLike.registry`; a sweep entry's `policy` gains `'expiry'` and `skipped[].reason` gains `seal-expiry-pending` and `seal-delete-unsupported`.
  Metadata-protocol: semantic — on an object whose packaged metadata declares `lifecycle.seal`, the authored `retention.maxAge`, `ttl.expireAfter` and `archive.keep` no longer delete a row at its row cutoff: rows leave by whole checkpoints under a signed expiry amendment, counted to the start of a UTC day, at most 10,000 a sweep, and not at all while no sealer runs; an object created at runtime keeps its row cutoff
  Skills-docs: follow-up owed — this claim's second PR (amendment 7193137455) rewrites `skills/objectstack-data/rules/lifecycle.md`, which still says the sweeper deletes sealed rows
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed or renamed, and nothing stored is rewritten: the moved answers are whether an os migrate audit-* --apply run may proceed while a sealer could be sealing sys_audit_log, how os audit verify reads a lagging chain, and when a sealed row may be deleted. A declaration keeps its meaning as a lower bound, so no author's declaration needs rewriting. The one-line fix for each is in the body. -->
  
  **BREAKING** for operators and library callers, because the audit log is now sealed on every deployment:
  
  - **`os migrate audit-* --apply` on SQLite or Turso** stops before writing and names the flag. Fix: stop every server that seals the database, then run it again with `--sealer-stopped`.
  - **The same run on Postgres or MySQL** waits up to ten minutes for a sealer pass in flight, then refuses having changed nothing. Fix: run it again once that pass has finished.
  - **`os audit verify` exits 1** on a row it reads `late` and unsealed in a window another chain of the object already sealed. Fix: none is owed by the command; read the rows the report names (a chain a fault left behind), and run it again after the sealer's next pass.
  - **`os audit verify` exits 2** (`archive_not_connected`) where the `archive` datasource is declared and the command's boot does not connect it. Fix: declare the datasource with `autoConnect: true`, or make it reachable from where the command runs.
  - **`verifyAuditLedger`** (`@objectstack/plugin-audit`) throws for `sys_audit_log` when its `archive` datasource is not connected. Fix: pass `archive`, for example `archive: () => 'none'` where the deployment has no archive datasource.
  - **On a sealed object with no `archive` whose lifecycle is declared in packaged metadata, a retention override cannot shorten the declared window.** An override below it is rejected at every sweep, reported at `error` (`floorViolations` on the sweep report), and the declared window applies. On an object that archives, an override still sets when rows move to the archive. Fix: remove the override or raise it to at least the declared window; to keep rows for less time, shorten the window the object declares.
  
  Every dry run is unchanged. A deployment's own objects that do not declare `lifecycle.seal` keep the row-cutoff retention they had.
  
  ADR-0154 D8 and D10 (#31908, slice P4c, the last one).
  
  - **`sys_audit_log` is sealed.** Its lifecycle declares `seal: { valueFields: ['old_value', 'new_value', 'metadata'] }`, so every deployment whose `AuditPlugin` has a crypto provider (`os serve` hands it one) signs each hour's audit rows into a per-organization checkpoint, and `os audit verify` checks them. The three value columns enter each checkpoint as salted commitments; every other column enters in clear.
  - **Sealed rows leave only by whole checkpoints.** Signed expiry covers objects whose lifecycle is declared in packaged metadata; an object created at runtime keeps the 18.6.0 row-cutoff retention sweep, its rows then reading as missing. Extending signed expiry to runtime-created objects is a separate card. The LifecycleService no longer deletes a row of a sealed object whose lifecycle is declared in packaged metadata by a row cutoff (`retention.maxAge`, `ttl.expireAfter`, or the archive's `keep` prune). It hands each policy to the sealed expiry the audit sealer registers (`LifecycleService.registerExpiryPrefix`, `@objectstack/objectql`). Per chain, the sealer takes the consecutive checkpoints from the chain's first remaining one whose windows ended before the cutoff (aligned down to a UTC day, so once its backlog is drained a chain gains at most one expiry amendment a day), each admitted under a trusted signing key, at most 10,000 rows a sweep. It signs and stores the chain's `expiry` amendment first. The sweep then deletes exactly those rows, by id, from the hot store and the archive, and only after them the checkpoints and their seeds. A sweep stopped part way resumes under the stored amendment and signs no second one. A run a reap guard vetoes in part is not completed and is retried. The verifier reads an expired row as `expired` while its checkpoint stands, and after it is gone honours the range as before (D8).
  - **`os migrate audit-* --apply` on SQLite or Turso now needs `--sealer-stopped` for the audit log.** The rule 18.6.0 set for a sealed object now holds on every deployment, since `sys_audit_log` is one: stop every server that seals the database, then run with the flag. That includes the `os migrate audit-side-copies --apply` an upgrade from 18.4.0 or earlier runs. Postgres and MySQL take the audit seal lock, and a dry run is unchanged.
  - **No sealer, no deletion.** While no sealed expiry is registered (an `AuditPlugin` with no crypto provider, a one-shot boot), a sealed object's rows past their policy are kept, the archive copy still runs, the sweep reports `seal-expiry-pending`, and the lifecycle service says so once at `warn`; such a host keeps `sys_audit_log` past `archive.keep`, and its sealer reports the missing provider hourly at `error`. An archive store with no `bulkDelete` is never planned (`seal-delete-unsupported`), so no amendment is signed over rows it could not delete. A chain whose first remaining checkpoint does not follow its last expiry (a checkpoint removed outside the platform), or whose next checkpoint does not verify under a trusted key, is not expired past that point, and the sealer says so. An expiry acts only on the chain's own checkpoints and amendments, linked in order; a stopped expiry is resumed only over checkpoints that also each verify under a trusted key and run on to the amendment's last sequence and digest; otherwise nothing in its range is deleted, and the sealer says so. The verifier holds an expiry it honours to the same. An expiry deletes rows for good: a deleted row cannot be restored from the ledger.
  - **On a sealed object with no `archive`, a retention override cannot shorten the declared window.** `AuditPlugin` registers a retention floor (the mechanism the job queue uses for its idempotency window) for every object whose packaged metadata declares `lifecycle.seal` and no `archive`, at its declared `retention.maxAge` and `ttl.expireAfter`, refreshed before every sealer pass so it follows the declaration. An override, global or for one organization, may lengthen the window; one below it is rejected and the declared window applies. `archive.keep` takes no override. A lifecycle service that takes a sealed expiry but no retention floors is given no expiry, so its sealed rows are kept, and the plugin says so at `error`.
  - **A tenant-scoped retention override applies to its organization's chain where it is set on the chain column.** Tenant windows are set on the object's `organization_id` column, so this holds on an object chained by it (`seal.chainField: 'organization_id'`). The lifecycle service hands each tenant's window, through the same floors, to the sealed expiry (`LifecycleExpiryPrefixRequest.tenants`), with the column the windows are set on (`LifecycleExpiryPrefixRequest.tenantColumn`). Where that is the object's chain column, an organization's chain expires under its own window and its amendment signs that value. Every other chain expires under the longest window configured: the chain of rows about no organization, and every chain of an object whose windows are set on another column than its chain column, which may hold rows of several organizations. On such an object a shorter tenant window has no effect on its sealed rows: they are kept to the longest. No row expires under a window shorter than one set for it.
  - **A fully expired chain continues.** Its next checkpoint chains onto the expiry: sequence after the expiry's last, linked to its `last_removed_digest`.
  - **`os audit verify` stays loud for a chain a fault left behind** (seat ruling 6885452378, ADR-0154 D3 as amended): a window that starts at or before the newest window a trusted `window` checkpoint names is sealed, so a row there that no checkpoint holds reads `late` and unsealed, and the check fails.
  - **The verify harness hands its crypto provider to `AuditPlugin`.** `bootStack` gives an `AuditPlugin` it mounts (an `extraPlugins` entry, a stack `plugins` entry, or the provider `requires: ['audit']` constructs) the same `harnessCryptoProvider()` instance that settings and the engine get, never a bare `LocalCryptoProvider`; an instance composed with its own provider keeps it.
  - The `lifecycle.seal` description no longer says the retention sweeper deletes sealed rows.
- 87af66e: feat(core): `requires: ['knowledge']` mounts the knowledge service and one vector store
  
  Clause-②: yes
  Metadata-protocol: added
  Skills-docs: follow-up #37310
  
  ADR-0161, #37102.
  
  - **New capability token `knowledge`** (`PLATFORM_CAPABILITY_TOKENS`, provider `@objectstack/service-knowledge`, edition `open`). `os serve` and `@objectstack/verify` mount `KnowledgeServicePlugin` plus exactly one store, picked from the primary database: PostgreSQL gets `KnowledgePgvectorPlugin` (adapter `pgvector`, on the same database URL); any other database gets `KnowledgeTursoPlugin` (adapter `turso`) on a local libSQL file, `knowledge.db` in the directory of the default database: `.objectstack/data/`, or `<OS_HOME>/data/` when `OS_HOME` is set (`os start --home` sets it). An in-memory database gets an in-memory turso store. The in-memory adapter (`knowledge-memory`) is never mounted by the token.
  - No token: no knowledge service and no knowledge settings page, as before. A host that mounts `KnowledgeServicePlugin` itself keeps its own and gets no store from the runtime; a host that mounts only the store the token would choose keeps that store and gets the service.
  - New core exports: `resolveCapabilityExtras`, `resolveKnowledgeStore`, `KNOWLEDGE_STORE_PROVIDERS` and the `CapabilityDatabase` / `CapabilityExtra` / `KnowledgeStoreSpec` types. `constructServedProviders` (`@objectstack/verify`) takes an optional `database` (default: in-memory SQLite).
  - `os serve` now warns when a capability's extra plugin cannot be imported or constructed, instead of skipping it silently.
  - **A source whose adapter is not mounted** no longer fails silently. The service still mounts and boot does not fail; after boot the service logs one `error` per such source naming the mounted adapters, and indexing or searching that source answers `SERVICE_UNAVAILABLE` (503) with the same message. A search across several sources names the refused one beside the hits of the others. Before, indexing threw an uncoded error and search skipped the source with a warning.
  - **The turso store reads its URL from settings under the token.** `KnowledgeTursoPlugin` gains `urlFromSettings`: with no `url` option it reads the saved `knowledge.turso_url` / `turso_auth_token`. It reads them when the boot completes (`kernel:bootstrapped`), the first moment the settings service answers a saved value; the adapter is mounted from `start()` and answers `SERVICE_UNAVAILABLE` until the store has opened. A saved `file:` URL must resolve, after symlinks, inside that data directory; a URL that leaves it, names the platform database, or carries a NUL byte or another control character, written out or percent-encoded (`%00`, `%0a`), is refused before the libSQL client sees it (the client decodes the path, and a NUL byte in it kills the process inside the native library). New option `stateDir` (the token passes `OS_HOME`); new exports: `resolveSettingsStoreUrl`, `dataDirectoryOf`. `resolveStoreUrl` refuses control characters too, in both spellings. An auth token carrying a control character (a pasted line break, a NUL byte), saved or given as the `authToken` option, is refused the same way, read as written: the store answers `SERVICE_UNAVAILABLE` with a reason that never quotes the token.
  - **`@objectstack/knowledge-turso` is an optional dependency of `@objectstack/cli` and `@objectstack/verify`**, not a hard one: its libSQL client is a native module with an `os` / `cpu` list, and a hard dependency would refuse the whole install outside that list. Where it is absent `os serve` warns that the store was not mounted and boots on, `@objectstack/verify` does the same, and a source naming `turso` answers `SERVICE_UNAVAILABLE`. `KNOWLEDGE_STORE_PROVIDERS.turso` and the extra `resolveCapabilityExtras` answers for it carry `optional: true`.
  - The `turso_url` setting's example path now reads `file:./.objectstack/data/knowledge.db` in every locale.
- efaafe3: feat(capabilities): `requires: ['record-context']` mounts the record-context service, so `get_record_context` is served over MCP without host code
  
  Clause-②: yes
  Metadata-protocol: added
  Skills-docs: follow-up #37177
  
  An app that ships `aiContexts` packs can now serve `get_record_context` by declaring one token. Before this, the tool existed only where the host composed `RecordContextServicePlugin` in code, so an app booted from its stack file or a compiled artifact had packs that no tool read.
  
  - **`@objectstack/spec`: the `record-context` capability token.** `record-context` joins `PLATFORM_CAPABILITY_TOKENS`, provided by `@objectstack/service-record-context` in the open edition (`PLATFORM_CAPABILITY_PROVIDERS`). `defineStack` accepts `requires: ['record-context']`; near misses (`record_context`, `recordContext`) are still refused as unknown capabilities. The token is requested, never on the always-on slate: whether an app exposes a read tool is the app's own declaration, not a side effect of shipping packs. The `aiContexts` description names the token.
  - **`@objectstack/core`: the provider row.** `CAPABILITY_PROVIDERS['record-context']` names `RecordContextServicePlugin` (identities `com.objectstack.service.record-context` and the class name). `objectstack serve` and `@objectstack/verify`'s `bootStack` both read this table, so an app's tests get the service its server gets. A host that already mounts the plugin in `plugins[]` keeps its own instance; no second one is mounted.
  - **`@objectstack/cli` and `@objectstack/verify`** depend on `@objectstack/service-record-context`, so the provider the token names resolves out of the box.
  
  Without the token nothing changes: no service and no `get_record_context` tool. To turn it on:
  
  ```ts
  export default defineStack({
    // …
    aiContexts: [policyBrief],
    requires: ['record-context'],
  });
  ```
  
  The hosted runtime is not covered by this change.
- dbe0716: feat(knowledge): a knowledge source needs no `adapter` and no `requires: ['knowledge']` — it binds to the deployment's store, and shipping one mounts the service
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up #37310 — `skills/**` teaches the optional `adapter` and the item mount after this lands
  
  A `knowledge_source` may leave out `adapter` (ADR-0161 K4), and a stack that ships one in `knowledgeSources` is served the knowledge service and one vector store without listing `knowledge` under `requires` (ADR-0161 K8, item 12). One source written as metadata now builds on SQLite under `os dev` (the `turso` store, a libSQL file), on PostgreSQL (`pgvector`) and on a host that mounts its own store, with no change to the source.
  
  - **`@objectstack/spec`.** `KnowledgeSourceSchema.adapter` is optional. Omitted, the source is held by the deployment's adapter: the store the runtime mounted beside the knowledge service, else the only adapter registered. A named adapter is kept as written. `PlatformCapabilityProvider` gains an optional `mountedBy: { collection }`, set on the `knowledge` row of `PLATFORM_CAPABILITY_PROVIDERS` (`knowledgeSources`): a stack holding an item of that collection is served the capability as its token serves it.
  - **`@objectstack/core`.** `stackItemCapabilities(stack)` answers the tokens a stack's items mount (top level, then each package body), and `resolveServedCapabilities` takes them as `itemTokens`: appended after the declared tokens, read as declared (a provider that cannot be built fails the boot as for `requires`), and reported in a new `byItems` set. `resolveCapabilityArgument('knowledge', …)` now answers `{ deploymentAdapter }`, the adapter id of the store `resolveCapabilityExtras` mounts for the same database.
  - **`@objectstack/cli` and `@objectstack/verify`.** `os serve` / `os dev` / `os start` and `bootStack` read the item tokens, and hand the knowledge service the deployment's store (`pgvector` on PostgreSQL, `turso` otherwise). `os migrate plan` / `apply` read them too, so an item-only stack's migrate run composes the knowledge service as `os serve` mounts it (init only: no store, build or embedder call).
  - **`@objectstack/service-knowledge`.** `KnowledgeServicePlugin` and `KnowledgeService` take a `deploymentAdapter` option: the runtime's mark of the store it mounted. It is a service option, not an adapter-contract member, and `registerAdapter` is unchanged: an adapter application code registers is never the deployment's by registering. A source that names no adapter is placed where it is used (`adapterIdFor`, `adapterFor`), so one registered in code before its store started finds it. With several adapters registered and none the deployment's, such a source is refused at registration (both doors) and at its save, `400 VALIDATION_ERROR`, naming the adapters; registered first and left unplaceable by adapters that came later, it answers the same refusal at index and search, and the boot names it once at `error`. With no adapter registered it answers `503 SERVICE_UNAVAILABLE`, naming the deployment's store when one was marked. The `index_status` action reports the adapter a source is placed on.
  - **`@objectstack/runtime`.** The MCP draft door (`save_metadata_draft`) carries the knowledge service's refusal code through: a source refused `400 VALIDATION_ERROR` arrived over MCP as `SERVICE_UNAVAILABLE` with status 400, and now arrives as `VALIDATION_ERROR`, as on the REST door. A `403` is still `PERMISSION_DENIED`.
  
  Unchanged: a source that names an adapter that is not mounted answers `SERVICE_UNAVAILABLE` as before; a host that mounts `KnowledgeServicePlugin` itself keeps its own, gets no store from the runtime and no deployment's mark; without a source or the token nothing is mounted; an item saved at run time on a deployment that mounted no knowledge service is reported at boot exactly as before.
  
  What to do: nothing to change, with one behaviour to know. A stack on 19.0.0-next.1 that ships a source without `requires: ['knowledge']` held it inert, with a boot warning; it is now indexed: the service mounts, the boot pass builds the source's index, and its content fields are sent to the configured embedder (ADR-0161 K5: embedding is egress). A source that names `adapter: 'turso'` or `adapter: 'pgvector'` keeps working; drop the key to let the deployment choose, and drop `knowledge` from `requires` in an app that ships its sources.
- c99c8a5: fix(automation)!: a flow already published or stored that carries a durable-pause shape loads with a warning instead of being refused; new saves still refuse it (#39282)
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  Skills-docs: none — `skills/` describes the two durable-pause rules as authoring refusals, which they still are on every save and publish; what changes is only how an already-published or stored body is read on load
  
  The two rules that refuse a durable pause where the run cannot continue as written — `flow-sequential-branch-durable-pause-refused` (#38875) and `flow-concurrent-branch-durable-pause-refused` (#38838) — now judge a body differently by where it comes from:
  
  - **A save or a publish** (create, re-save, Studio draft, MCP `save_metadata_draft`, `registerFlow` from a write door, `os validate`, `defineFlow`) still refuses it, `422 INVALID_METADATA`, anchored at the edge, exactly as before.
  - **A load** of a body already published or stored — an installed package's artifact (through the objectql plugin, or the metadata plugin's artifact source that `createStandaloneStack`, `os serve` and the verify harness boot through, whether the flow sits in a package, in a single-package artifact's top-level `flows`, or inside the environment-artifact envelope), a marketplace install of a published version, a stored `sys_metadata` row the engine arms at boot or on sync — loads it. The flow is armed and runs, and the load logs a finding (`[artifact_at_rest_finding]` on the artifact read, `[flow_at_rest_finding]` on arming) naming the rule, the node and the edge. The engine's registration status serves the same finding as `atRestFindings` on the `registered` state. The run-time guard still fails a run that would really drop a branch; a run whose conditions are complementary parks and resumes as written. The concurrent guard's watch lives in process memory, which the warning says.
  - **`os migrate meta --stored`** previews such a stored row as pending, with its other conversions, and lists the rule as a TODO naming the node and the edge (it previously reported the row failed and skipped its other conversions). `--apply` still goes through the save door, so that row's rewrite is refused until it is rewritten by hand.
  - **Copying a package (`duplicatePackage`) and an `unmanaged` import** write through the save door and stay strict: a package carrying the shape (HotCRM 7.0.1 among them) cannot be duplicated or imported unmanaged until the flow is rewritten. Installing it, from the marketplace too, and booting it are loads and are unaffected.
  
  Before this change one such flow (HotCRM 7.0.1's `quote_generation`) made the whole artifact fail its all-or-nothing read, so a framework pin move dropped every package of the installed app.
  
  New in `@objectstack/spec/automation`: `parseAtRest`, `parseWithPosture`, `ParsePosture`, `AtRestFinding`, `describeAtRestFinding`, `AT_REST_TOLERATED_RULES` and the two rule-id constants. `FlowRegistration`'s `registered` arm gains the optional `atRestFindings`.
  
  **BREAKING** for TypeScript callers of `@objectstack/core`'s `resolveArtifactPackageEntries` and `resolveArtifactPackageOrder`: the read posture is now a required second argument. FROM `resolveArtifactPackageEntries(artifact)` TO `resolveArtifactPackageEntries(artifact, { posture: 'at-rest' })` on a load path (an artifact already built and published) or `{ posture: 'strict' }` on a build, publish or CLI check, which behaves as before. A returned entry carries `findings` only when the at-rest read loaded past a tolerated rule. `AutomationEngine.registerFlow` and `canonicalizeStoredFlow` take an optional `{ posture }` that defaults to strict, so existing callers are unchanged. No metadata changes and no stored metadata is refused.
  
  <!-- adr-0087: not-required (no-migration-prescription) no key, value or metadata type is removed or renamed: an exported function gains a required argument, and a stored body is accepted on load where it was refused, which no metadata rewrite migrates -->

### Patch Changes

- 00110fd: feat(verify): run a flow locally and report its node trace before it is submitted
  
  Clause-②: yes (widening: a new `os verify --flow` option, and new `@objectstack/verify` exports)
  Metadata-protocol: none
  
  `os verify --flow <name>` runs one flow once on a fresh in-memory boot of the app and reports what the engine did: each node's status as the run's log records it, the first failure with its code and the node named, and every write the run made.
  
  - The run starts the way production starts it. A record-change flow is fired by its own trigger: the run writes the record `--flow-record '{"field":"value"}'` names as the dev admin (inserted for a create or write leg; seeded and saved unchanged for an update leg; seeded and deleted for a delete leg). A flow its own trigger starts is started with no caller, with the context that trigger builds: an API-triggered flow gets `--flow-input '{...}'` as its record and its params (the request body); a time-relative flow gets the `--flow-record` row, seeded first, as its record (the acting organization a sweep can set is not reproduced); a schedule or another `runAs: 'system'` flow gets `--flow-input` as its params. Any other flow goes through the trigger route as the dev admin, with `--flow-input` as its params.
  - A node whose type no installed plugin runs is named, whether the run reached it or not. A flow whose trigger never binds is reported with the trigger and the engine's reason, and is not run. A schedule or time-relative trigger left unarmed by the deployment's scheduled-work switch (the default) is not a defect: it is reported as not armed and the flow is still run.
  - The run writes to the in-memory database the boot creates and nowhere else: a write to an object bound to any other datasource is refused before that datasource's driver is called, and the node that made it fails naming the object and the datasource. Four outbound node types are not executed: `http`, `connector_action` (with every connector a plugin contributes behind it), `notify` and `script`; a plugin's own node type that calls out under another name is not stood in and runs for real. A run that ends at one of them stops there and the report names it (`outbound_not_run`), in a child flow too; every node before it ran for real. A stop a `try_catch` catches is listed in `outboundStops`, and a later node that fails is still the first failure.
  - A failed run, a missing executor, an unbound trigger, a record-change or time-relative flow given no record, and a write refused outside the ephemeral stack each fail `os verify`. A run its start condition skipped, one that paused at a screen, wait or approval, and one stopped at an outbound node are reported and do not.
  - `--json` carries the report as `flowRun`.
  
  New exports from `@objectstack/verify`: `runFlowProof`, `formatFlowRunReport`, and the `FlowRunRequest`, `FlowRunVerdict`, `FlowRunStart`, `FlowRunStep`, `FlowRunWrite`, `FlowRunFailureKind`, `FlowRunFailure`, `FlowRunTrigger` and `FlowRunReport` types. Nothing that ran before changes.
- cf6bb70: fix(verify): `os verify` writes nothing to an object on an external datasource, even one whose write gate is open
  
  Clause-②: no
  Metadata-protocol: none
  
  The harness connects every datasource an app declares, the way `os dev` does. An object on an external datasource whose write gate was open (`external.allowWrites` on the datasource and `external.writable` on the object) was let into the CRUD round trip and every write family built on it, so a verify run could insert, update and delete test rows in the real database behind that datasource.
  
  Now `deriveCrudCases` blocks every object on an external datasource, whatever its write gate says, and the reason names the gate's state: `external datasource "NAME" (writes allowed): not exercised — verify writes only to its ephemeral store`, or `(read-only)` for a closed gate. The CRUD stage reports the object `skipped` with that reason, which does not fail the run; the RLS, reference-shape, delete-behaviour, unique-scope, parent-write-reach and dashboard-window families, which build their records from the same case, leave it out with the same reason. An object that requires a reference to it is skipped too. An object counts as on an external datasource when it carries an `external` block (verify's existing trigger) or when its datasource declares a `schemaMode` other than `managed` (the engine's write gate's own test). An object bound to a declared managed datasource, or one that declares no `schemaMode`, is still written through that datasource, as under `os dev`.
  
  A write the app itself makes to an external object (its seed, or a hook or flow that one of verify's writes fires) still goes where the app sends it, as under `os dev`; the `--flow` run already refuses every write routed away from the in-memory database. The package README and the harness header now say exactly this instead of "never touches a real database".
- 9a3a500: fix(verify)!: a managed `mongodb` datasource runs on verify's in-memory stand-in, and a managed datasource on a plugin's driver id refuses the boot
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or export is added, removed, renamed or re-shaped, and no stored row changes. What moves is what `os verify` (and `bootStack`) does with a datasource an app already declares: a managed `mongodb` one is built in memory instead of on its real connection, and a managed one on a driver id the platform does not ship refuses the boot. There is nothing for a migration to rewrite and no tombstone. -->
  
  Verify writes only to stores it creates. Until now that held for a managed datasource on a SQL engine or `memory`, but not for one on `mongodb` or on a driver id a plugin supplies: those kept their real driver, verify withheld only its own writes from their objects, and the app's seed, hooks and flows still wrote to the real database during the run, where verify could neither identify nor undo the rows it changed.
  
  - **`mongodb`, and every other engine the platform ships.** A declared managed datasource (`schemaMode: 'managed'`, or none declared) on any driver id the platform ships, `mongodb` included, now runs on verify's ephemeral in-memory stand-in, the same store verify builds for the SQL engines: nothing of its declared connection is used, every write to its objects (verify's and the app's seed, hooks and flows) stays in memory, and its objects are exercised by every derived family. The CRUD report no longer lists them as `managed datasource "NAME" (driver "mongodb"): not exercised`.
  - **BREAKING: a managed datasource on a plugin's driver id refuses the boot.** Such a datasource cannot be stood in: the plugin builds and registers its own driver, and the boot would write through it. `os verify` now refuses to boot while one is declared (any name other than `default`), before anything is composed. The refusal names each such datasource and its driver id, says why, and `os verify` exits 1 with it.
    - FROM: `os verify` booted the app, left the datasource's objects out of its own write families, and let the app's seed, hooks and flows write to the real database behind the plugin's driver.
    - TO: `os verify` refuses to boot, naming the datasource and the driver id. There is no flag, boot option or metadata key around the refusal.
    - The fix for an app author: correct the driver id if it is a misspelling, or verify a configuration that does not declare that datasource.
  - **BREAKING: a plugin driver registered under a managed datasource's name refuses the boot.** The datasource connection service keeps a driver already registered under a datasource's name, whatever driver id the datasource declares, so a plugin that registers a driver under a managed datasource's name on a shipped id (`mongodb`, `postgres`, …) would have run it on the plugin's driver. `os verify` now refuses that boot, naming the datasource and its declared driver id, when the driver is registered before verify's stand-in holds the name: as a `driver.*` service (matched by its key and by the driver's own name, before any plugin starts), or into the engine from an `objectql:drivers-ready` handler or anywhere else (refused at the engine's `registerDriver`, before the engine holds it). Either way no connect, schema sync or write reaches the plugin's driver. A driver registered under the name once the stand-in holds it (an app plugin's `start()`, a `runtime.onEnable` bridge) is discarded by the engine, as before, and that boot runs on the stand-in.
    - FROM: when the plugin's driver took the datasource's name before verify's stand-in did, `os verify` booted on it, and the app's seed, hooks and flows (and, for a SQL id, verify's own writes) reached the store behind it.
    - TO: `os verify` refuses that boot, even when the plugin catches the refusal and carries on. No flag, boot option or metadata key around it.
    - The fix for an app author: verify a configuration whose plugins do not register a driver under a managed datasource's name. An external datasource (`schemaMode: 'external'` or `'validate-only'`) on a plugin's driver is not affected: verify keeps its real driver and withholds its own writes from its objects, as before.
  
  This supersedes what two earlier notes in this release say about a managed datasource "with no faithful stand-in": neither `mongodb` nor a plugin's driver keeps its real driver under `os verify` any more.
- c03a8a3: fix(verify): the skip reason for a managed datasource with no stand-in no longer says verify never writes to it
  
  Clause-②: no
  Metadata-protocol: none
  
  For an object on a managed datasource whose engine has no ephemeral stand-in (`mongodb`, or a driver a plugin supplies), the CRUD report said `not exercised — verify has no ephemeral stand-in for this engine and never writes through to the real one`. That was not true: verify withholds only its own derived writes there, while the app's seed and the hooks and flows that verify's writes fire still write to that real database during the run. The reason now reads `… verify has no ephemeral stand-in for this engine, so it withholds its own writes; the app's seed, hooks and flows still write to the real database`, and the README says the same. Nothing else changes: which objects are skipped, and what reaches which store, are as before.
- ac0f928: fix(verify): a `bootStack` boot of a compiled artifact fills its `metadata` slot the way `os dev` does, so it seeds the way `os dev` seeds
  
  Clause-②: no
  Metadata-protocol: none
  
  `bootStack` could pass a seed that `os dev` stored wrongly. The case measured: a module package adds a lookup to the app package's object through `objectExtensions`, and seeds it by the target's natural key. On `os dev` the metadata service holds each object as its own package wrote it, because the `MetadataPlugin` that loads the artifact starts before the app seeds. Under `bootStack` that plugin started after the app's seed, or was not composed at all, so the seed read the registry's copy with the extension folded in. With the seed loader as it was before it learned to read the engine's schema first, `os dev` stored the raw key and `bootStack` stored the target's id, so a `bootStack` test could not catch the defect.
  
  Now:
  
  - `bootStack(config, { artifact })` composes a `MetadataPlugin` that loads the same artifact, ahead of the app, and the app leaves the four security collections (`positions`, `permissions`, `capabilities`, `sharingRules`) to it, as `os dev` declares it.
  - A `MetadataPlugin` passed in `extraPlugins` is registered in the `metadata` slot, ahead of the app, instead of after it. The harness composes no `MetadataPlugin` of its own beside it, as before.
  
  A source boot (no `artifact`, no `MetadataPlugin` in `extraPlugins`) is unchanged.
- 58b513a: **Shipped in 19.0.0-next.2**, whose CHANGELOG missed this entry; listed here one prerelease late.
  
  feat(spec)!: an action's `locations` say what it acts on, not the part of the page it sits in
  
  **BREAKING** (19.0.0): `ACTION_LOCATIONS` is `list`, `record`, `record_page`, `record_row`, `record_related`, `record_section`. The four words that named a part of a page are retired: `list_toolbar`, `list_item`, `record_header` and `record_more`. `record` is new: the action acts on one record, so it is drawn on the record page's header and in each list row's menu. Which actions are buttons and in what order stays the object's `actionLayout`.
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up #37895
  
  <!-- adr-0087: registered action-locations-acted-on -->
  
  A replacement with a registered conversion, so `yes (narrowing)` as on main's precedents (`.changeset/pre/37086-define-metadata-form-rename.md`, `.changeset/pre/37304-knowledge-source-governed-type.md`). Narrowed: the four retired words are refused wherever a location is read. Widened in the same change: the four newly accepted values `list`, `record`, `record_page` and `record_row` at the same positions; the new `@object-ui/types` export `actionFoldedIntoMenu`; and eight new `@object-ui/i18n` Studio keys for the location labels (en, zh), which replace the eight keys of the retired words.
  
  FROM → TO (each action is drawn in exactly the places it was drawn before):
  
  - `locations: ['list_toolbar']` → `locations: ['list']`.
  - `locations: ['list_item']` → `locations: ['record_row']`.
  - `locations: ['record_header']` or `['record_more']` → `locations: ['record_page']`.
  - `record_header` or `record_more` beside `list_item` → `locations: ['record']`.
  - `locations: ['record_more']` without `record_header` (the action lived only in the record header's ⋯ menu) → `locations: ['record_page'], component: 'action:menu'`. The fold is the action's `component`, the key that already sends an action into an action bar's overflow menu.
  - A component's single `location` (`record:quick_actions`, `action:group`, `action:bar`): `list_toolbar` → `list`, `list_item` → `record_row`, `record_header` → `record_page`.
  
  An old word is refused at authoring with the word to write instead. `os migrate meta --from 18 --write` rewrites sources (ADR-0087 conversion `action-locations-acted-on`, retired from the load path from day one, as every protocol-19 entry). Stored items (`applyConversionsToStoredItem`, `os migrate meta --stored`) and built artifacts replay the same conversion. It leaves a TODO, and changes nothing, where no lossless rewrite exists: a `record_more`-only action also on `list_toolbar` that does not already carry `component: 'action:menu'` (the list toolbar folds `action:menu` too); an action at `record_header` with an authored `component: 'action:menu'` (the record page header folded it into its ⋯ menu while a `record:quick_actions` bar at `record_header` drew it as a button, and `record_page` has one state for both); a component whose `location` is `record_more`; and an `action:group` at `record_header` with a `record_more`-only member. A site left as stored keeps its old word, which a protocol-19 runtime matches to no surface: that action or block is drawn nowhere until it is rewritten by hand. The protocol-19 upgrade guide carries the same step as the semantic entry `action-locations-page-parts-retired`.
  
  Also in this change:
  
  - `@object-ui/types`: `actionRendersAt` reads `record` as covering `record_page` and `record_row`. The new `actionFoldedIntoMenu(action)` answers whether an action is folded into the ⋯ (`component: 'action:menu'`). `arrangedHeaderActions` pins and unpins through `component` and no longer writes locations.
  - `@object-ui/components`: the record `page:header` routes every folded action to its ⋯ menu, and every other `record_page` action takes the inline budget, as `record_header` actions did.
  - `@object-ui/plugin-detail`: `record:quick_actions` defaults to `record_page` and leaves folded actions out at that location, as it left out `record_more`-only ones. The related list reads `record` as a row action.
  - `@object-ui/core`, `@objectstack/runtime`: the record-scoped checks (`isRecordScopedAction`, `requiresRecord`) accept `record`.
  - `@objectstack/lint`: the record-page header, related-list and action-layout rules read the new words.
  - Studio: the action inspector, the `record:quick_actions` location dropdown and the action preview offer `record` and draw the fold as "record_page · ⋯".
  - `@objectstack/platform-objects`, the examples and every other package: declarations and prose rewritten to the new words. The packages listed as `patch` change comments, test fixtures or authoring copy, except three that ship rewritten words: `@objectstack/plugin-approvals` and `@objectstack/service-datasource` (their declared actions' `locations`) and `@object-ui/layout` (a location literal it passes at runtime).
  
  Not moved: #37895 (the `skills/**` teaching of the new words; Blocked-by this change).
- 9e0ca91: **Shipped in 19.0.0-next.5**, whose CHANGELOG missed this entry; listed here one prerelease late.
  
  fix(knowledge): a Chinese question is cut into whole words once, with the platform segmenter and the administrator's search words, before every keyword search
  
  Clause-②: yes (the adapter contract `AdapterSearchOptions` gains a field)
  Metadata-protocol: none
  
  Who sees it: anyone asking the knowledge base a question in Chinese, in an environment whose knowledge search runs in keyword or hybrid mode.
  
  - **Whole words, not sliding windows.** The knowledge service now cuts each question once per source face with the segmenter (the Chinese dictionary plus the search words and stop words kept under Setup → Search Terms) and hands those words to the store. 「我在集团干了 12 年了，一年有几天年假？」 is matched as `集团`, `一年`, `年假`, `12` instead of sixteen overlapping fragments such as `我在集`, so 年假, 脱密, 应急采购 and 超预算 are matched whole. English questions are cut as before.
  - **Adapter contract.** `AdapterSearchOptions` gains one optional member, `keywordTerms?: readonly string[]` (ADR-0161, the dated note of 2026-12-05 under K8). The Turso and pgvector stores match the words they are handed; when the member is absent (no segmenter is running, or it failed) they cut the question themselves with `keywordTerms` from `@objectstack/core`, as before. Their private copies of that function are gone. The adapter contract suite (`@objectstack/service-knowledge/testing`) gains the member's case: a store with a keyword leg cuts as `@objectstack/core` does when the member is absent, matches the handed words without cutting when it is present, and matches nothing when it is empty; a store without one answers the same either way.
  - **A change to a search word reaches the next question.** The service caches the words per environment for 30 seconds at most; adding, editing or deleting a word clears the cache at once, and on a multi-replica deployment the change is broadcast to the other replicas on the `search-term.changed` cluster lane.
  - **The segmenter is mounted with knowledge.** An environment that requires `knowledge` now also mounts `@objectstack/service-segmenter`; `@objectstack/cli` and `@objectstack/verify` depend on it.
- d5be690: fix(automation)!: a flow run counts as a system start at a sub-flow step only with the system mark
  
  Clause-②: yes (narrowing) — widened: the optional `AutomationContext.startedBySystem` key
  Metadata-protocol: semantic
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key of any metadata schema is added, removed or re-shaped and no stored row is converted: the new key lives on the server-set run context, and what moves is who a subflow or map step starts a gated or elevated child for; each fix is an author's choice made by hand -->
  
  **BREAKING** for an app whose flow starts, from a `subflow` or `map` step, a child flow that declares `requiredPermissions` or `runAs: 'system'`, when the parent run names no user. No switch restores the old behaviour.
  
  - **The rule: a user is judged as that user.** A run that names a user is judged at the step as that user, whatever else its context carries: an elevated write or an action body on that user's behalf does not stand in for the user's grants.
  - **The rule: the system only with the system mark.** A run that names no user starts a gated child as the system principal only when it carries the system mark, the new optional `AutomationContext.startedBySystem` key, and did not begin for a guest. Only the server sets it, and it is never read from a request body, query, params or flow input. It is set by a schedule, a time-relative sweep, and the trigger, action and declared-endpoint doors when the system principal itself calls them (no user, no principal kind, no guest position, no flow run and no app-automation elevation). A record-change run never carries it, whatever wrote the record. It is carried to child runs and through a pause and resume. Every other run that names no user holds no capability at the step: a child that names any capability fails the step with `PERMISSION_DENIED`.
  - **The rule: an elevated child.** A child declared `runAs: 'system'` started from a `subflow` or `map` step is refused with `PERMISSION_DENIED` for a run that began for a guest, for a run that names no user and carries no system mark, and for a run acting for an AI service account. Where the run names a user whose principal kind cannot be read (no grants resolver wired, a resolver that throws, or one that answers nothing), the step refuses too. A run for a signed-in person, or one carrying the system mark, starts it.
  - **The public form door.** A public form submission's write context now names the guest principal kind (`principalKind: 'guest'`). The submission's own write carries no hook session; the kind reaches every context an app-authored hook or action body elevates from it. So an elevated hook or action body run under a public form submission is now judged by the organization wall as the guest entry: on a walled tenancy posture it reads nothing from walled objects and its other writes are refused. The fix: keep that body non-elevated, or do the elevated work in a record-change flow declared `runAs: 'system'`.
  - **The flow form.** The flow form's `requiredPermissions` help text states the rule, in every locale bundle.
  - **Who moves, and the fix.**
    - A record-change flow whose run names no user no longer starts a gated or elevated child, whatever wrote the record. Put the elevated steps in the record-change flow itself, declared `runAs: 'system'`, or start the work from a schedule; for a gated child, drop `requiredPermissions` from the child and gate the entry.
    - A flow behind a signed inbound hook (`type: 'api'`) that starts a gated child: move the gate to the entry, by declaring the `requiredPermissions` list on the parent and none on the child. One that starts an elevated child: do the elevated work in the hook's own flow, declared `runAs: 'system'`.
    - Server code that starts a flow in process for the system principal: set `startedBySystem: true` on the context it hands the engine.
    - A run that names a user who lacks a capability: grant the capability through a permission set's `systemPermissions`.
    - A run paused before this release that names no user and resumes at such a step is refused there: start it again from its trigger.
- 1104ee5: Clause-②: no
  Metadata-protocol: none
  
  `os verify` no longer writes test rows into a declared managed datasource's real database. A datasource the app declares with `schemaMode: 'managed'` (or none) is now built as a fresh in-memory store of the same kind as verify's own default store, so its objects are still exercised (CRUD, reference shapes, delete behaviours, unique scopes) and nothing reaches the database the datasource names. A managed datasource whose engine has no faithful in-memory stand-in (`mongodb`, or a driver a plugin supplies) keeps its real driver, and verify leaves its objects out, reported as `managed datasource "NAME" (driver "DRIVER"): not exercised`. An object that requires a reference to a withheld object (external, or one of those) is now reported as withheld on purpose with the target's reason, instead of "required relational target X is not synthesizable".
- Updated dependencies [f1cd3d4]
- Updated dependencies [30ee8b6]
- Updated dependencies [2fa5aec]
- Updated dependencies [18cba2c]
- Updated dependencies [1a55571]
- Updated dependencies [c2436f0]
- Updated dependencies [c7478b3]
- Updated dependencies [0296d97]
- Updated dependencies [8236d9b]
- Updated dependencies [1d28405]
- Updated dependencies [8c629b2]
- Updated dependencies [b02484e]
- Updated dependencies [f8da76b]
- Updated dependencies [7a3f86c]
- Updated dependencies [9abc732]
- Updated dependencies [80ff391]
- Updated dependencies [52a2398]
- Updated dependencies [b503291]
- Updated dependencies [4c2d8d7]
- Updated dependencies [cc03bdc]
- Updated dependencies [f38a3ca]
- Updated dependencies [f38a3ca]
- Updated dependencies [ef39b2c]
- Updated dependencies [a73edb3]
- Updated dependencies [7878cf0]
- Updated dependencies [93fa4f9]
- Updated dependencies [37e7fdf]
- Updated dependencies [37c9ccb]
- Updated dependencies [2a0cd20]
- Updated dependencies [a998964]
- Updated dependencies [1d19acf]
- Updated dependencies [1cbcf46]
- Updated dependencies [37c9ccb]
- Updated dependencies [f3028c5]
- Updated dependencies [1c05546]
- Updated dependencies [9fea316]
- Updated dependencies [cceb5c6]
- Updated dependencies [d558de0]
- Updated dependencies [38f702c]
- Updated dependencies [7f4970a]
- Updated dependencies [42b4d09]
- Updated dependencies [22e1089]
- Updated dependencies [4ffe9d3]
- Updated dependencies [5f18b9b]
- Updated dependencies [e6e5224]
- Updated dependencies [e606bab]
- Updated dependencies [9670e99]
- Updated dependencies [8455490]
- Updated dependencies [94a2d8b]
- Updated dependencies [c2a3e61]
- Updated dependencies [b38e133]
- Updated dependencies [34f7078]
- Updated dependencies [f796089]
- Updated dependencies [8f49499]
- Updated dependencies [d053c7d]
- Updated dependencies [b68f9ae]
- Updated dependencies [2e9e1ac]
- Updated dependencies [c4a73be]
- Updated dependencies [806bba8]
- Updated dependencies [4db08d5]
- Updated dependencies [c9b3f7a]
- Updated dependencies [01e6af6]
- Updated dependencies [8e46424]
- Updated dependencies [d5ece3e]
- Updated dependencies [2d33205]
- Updated dependencies [78f3ab2]
- Updated dependencies [3c038eb]
- Updated dependencies [f5cfdd2]
- Updated dependencies [f4dbcc2]
- Updated dependencies [1950f07]
- Updated dependencies [d17adf5]
- Updated dependencies [9c29d73]
- Updated dependencies [e22502c]
- Updated dependencies [e100a37]
- Updated dependencies [f848e37]
- Updated dependencies [bf69cb4]
- Updated dependencies [4026c44]
- Updated dependencies [4d5cfa9]
- Updated dependencies [0739dee]
- Updated dependencies [0b539b6]
- Updated dependencies [bb76b8c]
- Updated dependencies [f54fc93]
- Updated dependencies [89364b4]
- Updated dependencies [dfc6bbf]
- Updated dependencies [97b9d1e]
- Updated dependencies [0f29688]
- Updated dependencies [5ecf937]
- Updated dependencies [96faf44]
- Updated dependencies [e25207d]
- Updated dependencies [1f03dc5]
- Updated dependencies [d6ce9ba]
- Updated dependencies [7ed18b5]
- Updated dependencies [2df9691]
- Updated dependencies [bfd6b6b]
- Updated dependencies [961f474]
- Updated dependencies [a6cf988]
- Updated dependencies [f19e6c6]
- Updated dependencies [feb9b79]
- Updated dependencies [b7d2474]
- Updated dependencies [338448e]
- Updated dependencies [50f85e9]
- Updated dependencies [4b1eb0e]
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [9e65474]
- Updated dependencies [8596c80]
- Updated dependencies [ba304e0]
- Updated dependencies [cf4d9b2]
- Updated dependencies [fd471d3]
- Updated dependencies [4a1919d]
- Updated dependencies [ec227fc]
- Updated dependencies [ba6556c]
- Updated dependencies [8856afc]
- Updated dependencies [96a1f2b]
- Updated dependencies [c787255]
- Updated dependencies [c480f33]
- Updated dependencies [d9bc148]
- Updated dependencies [9062756]
- Updated dependencies [c42a045]
- Updated dependencies [d33183a]
- Updated dependencies [d578952]
- Updated dependencies [65b67be]
- Updated dependencies [1caee8c]
- Updated dependencies [dbb2f68]
- Updated dependencies [cdb327f]
- Updated dependencies [5cd2b54]
- Updated dependencies [6ffa816]
- Updated dependencies [09ba0c7]
- Updated dependencies [43639a6]
- Updated dependencies [d99b746]
- Updated dependencies [467b13b]
- Updated dependencies [338ef35]
- Updated dependencies [abb40ae]
- Updated dependencies [b863d2b]
- Updated dependencies [068a0f9]
- Updated dependencies [89ea9bf]
- Updated dependencies [e75a528]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [c321914]
- Updated dependencies [be2df75]
- Updated dependencies [61722e9]
- Updated dependencies [03865ae]
- Updated dependencies [37f7814]
- Updated dependencies [8384d18]
- Updated dependencies [f6902e9]
- Updated dependencies [d76d57a]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [3d6dea2]
- Updated dependencies [e6fa510]
- Updated dependencies [3ce6b65]
- Updated dependencies [aff34ba]
- Updated dependencies [6d0089c]
- Updated dependencies [99ece3c]
- Updated dependencies [3cfa5bc]
- Updated dependencies [bfd1049]
- Updated dependencies [2495486]
- Updated dependencies [16a96ac]
- Updated dependencies [cda16d4]
- Updated dependencies [fe75349]
- Updated dependencies [f4de1de]
- Updated dependencies [ec92c7c]
- Updated dependencies [4890cd0]
- Updated dependencies [c9aad65]
- Updated dependencies [53c9575]
- Updated dependencies [7eaa3f5]
- Updated dependencies [7411f9b]
- Updated dependencies [e114324]
- Updated dependencies [f71d488]
- Updated dependencies [c59ee99]
- Updated dependencies [f44758b]
- Updated dependencies [f7b172f]
- Updated dependencies [a0b01fa]
- Updated dependencies [5d2ce34]
- Updated dependencies [ab04434]
- Updated dependencies [59392ed]
- Updated dependencies [fcbebf2]
- Updated dependencies [74a15cb]
- Updated dependencies [eb9f8ed]
- Updated dependencies [73ec085]
- Updated dependencies [c99156e]
- Updated dependencies [c8e9bec]
- Updated dependencies [ea58563]
- Updated dependencies [7ee7a61]
- Updated dependencies [9b6db73]
- Updated dependencies [1e018d6]
- Updated dependencies [7c122ff]
- Updated dependencies [50d6da8]
- Updated dependencies [f98f18c]
- Updated dependencies [401eb44]
- Updated dependencies [61831d2]
- Updated dependencies [29f1280]
- Updated dependencies [eb7ad70]
- Updated dependencies [03bce5c]
- Updated dependencies [de25d58]
- Updated dependencies [7dd1a2f]
- Updated dependencies [fe19096]
- Updated dependencies [4fb7169]
- Updated dependencies [d953558]
- Updated dependencies [af566c2]
- Updated dependencies [81f2ff8]
- Updated dependencies [cedc094]
- Updated dependencies [d9be915]
- Updated dependencies [65ee4b7]
- Updated dependencies [a03c3d4]
- Updated dependencies [c9b0a23]
- Updated dependencies [a8126d2]
- Updated dependencies [c4d6acc]
- Updated dependencies [bb1c55d]
- Updated dependencies [80da086]
- Updated dependencies [d7c257e]
- Updated dependencies [40e22f1]
- Updated dependencies [ed33f8a]
- Updated dependencies [1c4db09]
- Updated dependencies [17ed9e7]
- Updated dependencies [5dbcc02]
- Updated dependencies [cf7e443]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
- Updated dependencies [83526c0]
- Updated dependencies [0a1b69c]
- Updated dependencies [2e07e61]
- Updated dependencies [643fe3b]
- Updated dependencies [0a3dd40]
- Updated dependencies [a7292a5]
- Updated dependencies [6b51822]
- Updated dependencies [f3c9d42]
- Updated dependencies [8df7bf2]
- Updated dependencies [170ca48]
- Updated dependencies [d33bf5a]
- Updated dependencies [a98c077]
- Updated dependencies [4dbee9f]
- Updated dependencies [ad3d04f]
- Updated dependencies [236c804]
- Updated dependencies [d71fe59]
- Updated dependencies [c261a7c]
- Updated dependencies [58570d8]
- Updated dependencies [0e91213]
- Updated dependencies [f548bdc]
- Updated dependencies [e72f2aa]
- Updated dependencies [62daf7d]
- Updated dependencies [a5a5312]
- Updated dependencies [f2a990b]
- Updated dependencies [a23164e]
- Updated dependencies [8c5a81e]
- Updated dependencies [6943af1]
- Updated dependencies [81c68b3]
- Updated dependencies [83e545a]
- Updated dependencies [6db1dc2]
- Updated dependencies [78437e2]
- Updated dependencies [751e839]
- Updated dependencies [ed4d322]
- Updated dependencies [eb683b8]
- Updated dependencies [5827212]
- Updated dependencies [00ae570]
- Updated dependencies [c06dac7]
- Updated dependencies [0628e08]
- Updated dependencies [b7fe94a]
- Updated dependencies [b7fe94a]
- Updated dependencies [011635f]
- Updated dependencies [0b2118f]
- Updated dependencies [81eae2b]
- Updated dependencies [ad65d82]
- Updated dependencies [cb5a975]
- Updated dependencies [7376505]
- Updated dependencies [92e0475]
- Updated dependencies [d12ac84]
- Updated dependencies [03dbbe4]
- Updated dependencies [9a82465]
- Updated dependencies [0d4f190]
- Updated dependencies [ad92dfd]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [abf1eeb]
- Updated dependencies [ec545de]
- Updated dependencies [7c9b22b]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [543585d]
- Updated dependencies [70194ff]
- Updated dependencies [0fc430a]
- Updated dependencies [a3381cc]
- Updated dependencies [0a49be3]
- Updated dependencies [7be1eed]
- Updated dependencies [0002eaf]
- Updated dependencies [0002eaf]
- Updated dependencies [7a5ae65]
- Updated dependencies [d24a502]
- Updated dependencies [70d07fd]
- Updated dependencies [0ab9b15]
- Updated dependencies [73f2cf4]
- Updated dependencies [60e79ed]
- Updated dependencies [561fe12]
- Updated dependencies [ddceb22]
- Updated dependencies [595844b]
- Updated dependencies [53733c1]
- Updated dependencies [f722411]
- Updated dependencies [28588d0]
- Updated dependencies [3b58921]
- Updated dependencies [c45dd80]
- Updated dependencies [48c5484]
- Updated dependencies [76bff41]
- Updated dependencies [6bc775f]
- Updated dependencies [cb2d6aa]
- Updated dependencies [d463c46]
- Updated dependencies [ac43336]
- Updated dependencies [a3ee862]
- Updated dependencies [7501d0c]
- Updated dependencies [756df0a]
- Updated dependencies [58b513a]
- Updated dependencies [acf3b33]
- Updated dependencies [45ef94e]
- Updated dependencies [3f568c1]
- Updated dependencies [573a376]
- Updated dependencies [cbc06ff]
- Updated dependencies [8f141a2]
- Updated dependencies [d24e4ab]
- Updated dependencies [f66340a]
- Updated dependencies [fed637c]
- Updated dependencies [4997cae]
- Updated dependencies [7e1b2b9]
- Updated dependencies [e17c2ae]
- Updated dependencies [37c9ccb]
- Updated dependencies [24ff03c]
- Updated dependencies [24ff03c]
- Updated dependencies [24ff03c]
- Updated dependencies [24ff03c]
- Updated dependencies [24ff03c]
- Updated dependencies [24ff03c]
- Updated dependencies [24ff03c]
- Updated dependencies [7a7ab47]
- Updated dependencies [c23e556]
- Updated dependencies [08f4bad]
- Updated dependencies [c3a4a30]
- Updated dependencies [70f454a]
- Updated dependencies [8644ce7]
- Updated dependencies [e343ab7]
- Updated dependencies [8aecf6d]
- Updated dependencies [b4c99b8]
- Updated dependencies [73d5e34]
- Updated dependencies [8ddadc1]
- Updated dependencies [a03bc4e]
- Updated dependencies [a56e1da]
- Updated dependencies [27ee984]
- Updated dependencies [1f1cd21]
- Updated dependencies [b1c41e5]
- Updated dependencies [ea1b70a]
- Updated dependencies [10321fa]
- Updated dependencies [021524c]
- Updated dependencies [129e637]
- Updated dependencies [13f5466]
- Updated dependencies [ff6f976]
- Updated dependencies [c8d4b90]
- Updated dependencies [00aa574]
- Updated dependencies [15e80d2]
- Updated dependencies [d95d34f]
- Updated dependencies [7abf25f]
- Updated dependencies [76eea0f]
- Updated dependencies [9b622bb]
- Updated dependencies [6cfb782]
- Updated dependencies [84b1e0c]
- Updated dependencies [151e812]
- Updated dependencies [6210a08]
- Updated dependencies [81c1ae9]
- Updated dependencies [51b67f1]
- Updated dependencies [66452df]
- Updated dependencies [4f9a3f8]
- Updated dependencies [1cda7ea]
- Updated dependencies [9c57bd2]
- Updated dependencies [fbb62e1]
- Updated dependencies [43ae80e]
- Updated dependencies [5078f2f]
- Updated dependencies [01967c3]
- Updated dependencies [5078f2f]
- Updated dependencies [8b1841f]
- Updated dependencies [012f0a1]
- Updated dependencies [dedc16c]
- Updated dependencies [586c3a2]
- Updated dependencies [227e952]
- Updated dependencies [422df61]
- Updated dependencies [30778f3]
- Updated dependencies [eec6fb3]
- Updated dependencies [bee9b68]
- Updated dependencies [039b288]
- Updated dependencies [06c1f54]
- Updated dependencies [489d9fe]
- Updated dependencies [c349576]
- Updated dependencies [c063734]
- Updated dependencies [0439a04]
- Updated dependencies [5bf7242]
- Updated dependencies [f92d271]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
- Updated dependencies [fce6f78]
- Updated dependencies [3d4f423]
- Updated dependencies [b8c8c88]
- Updated dependencies [d7f299c]
- Updated dependencies [f9fda2a]
- Updated dependencies [91138ec]
- Updated dependencies [a7bf18f]
- Updated dependencies [9981f27]
- Updated dependencies [fc7bdeb]
- Updated dependencies [87af66e]
- Updated dependencies [3801775]
- Updated dependencies [9f9db81]
- Updated dependencies [40570d6]
- Updated dependencies [3c617a2]
- Updated dependencies [f42afe7]
- Updated dependencies [8e1e15b]
- Updated dependencies [2a6f26a]
- Updated dependencies [ddd5941]
- Updated dependencies [b7dee0e]
- Updated dependencies [68250f6]
- Updated dependencies [fd462c5]
- Updated dependencies [d15e439]
- Updated dependencies [6831e04]
- Updated dependencies [efaafe3]
- Updated dependencies [875ae40]
- Updated dependencies [1de73c0]
- Updated dependencies [da50177]
- Updated dependencies [fe0473d]
- Updated dependencies [7e9c50c]
- Updated dependencies [6f82fd0]
- Updated dependencies [39e1ff3]
- Updated dependencies [5cf9941]
- Updated dependencies [204356a]
- Updated dependencies [59571b2]
- Updated dependencies [f131c83]
- Updated dependencies [c94191d]
- Updated dependencies [ebac615]
- Updated dependencies [d58bf7a]
- Updated dependencies [dbe0716]
- Updated dependencies [3550665]
- Updated dependencies [98b17fe]
- Updated dependencies [148c6eb]
- Updated dependencies [8a3315a]
- Updated dependencies [bebc2cf]
- Updated dependencies [8d60333]
- Updated dependencies [db46566]
- Updated dependencies [0a71cde]
- Updated dependencies [088852b]
- Updated dependencies [66452df]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [038ccf5]
- Updated dependencies [5797c2a]
- Updated dependencies [b0505c0]
- Updated dependencies [2776e88]
- Updated dependencies [c3da753]
- Updated dependencies [191235b]
- Updated dependencies [3806b2e]
- Updated dependencies [9ed54cb]
- Updated dependencies [9351562]
- Updated dependencies [73d0240]
- Updated dependencies [e86bf99]
- Updated dependencies [9a65a48]
- Updated dependencies [1af67b2]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [c9741f4]
- Updated dependencies [be61425]
- Updated dependencies [33a0d4f]
- Updated dependencies [33a0d4f]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [579b857]
- Updated dependencies [68aa1be]
- Updated dependencies [d92684a]
- Updated dependencies [50b4bf8]
- Updated dependencies [6b7b305]
- Updated dependencies [6679160]
- Updated dependencies [91875c7]
- Updated dependencies [520cf3f]
- Updated dependencies [1bc265f]
- Updated dependencies [39fafc0]
- Updated dependencies [ee2ffca]
- Updated dependencies [b1490f2]
- Updated dependencies [92b4167]
- Updated dependencies [44ccf94]
- Updated dependencies [1dbf19a]
- Updated dependencies [1490855]
- Updated dependencies [7d6742a]
- Updated dependencies [14badad]
- Updated dependencies [aca4960]
- Updated dependencies [f4d6bc5]
- Updated dependencies [ff63b02]
- Updated dependencies [5d37374]
- Updated dependencies [3e87d7b]
- Updated dependencies [8071f35]
- Updated dependencies [e2a0e90]
- Updated dependencies [f07d63a]
- Updated dependencies [709a087]
- Updated dependencies [2314b0e]
- Updated dependencies [724d6f3]
- Updated dependencies [58be677]
- Updated dependencies [fd9ac00]
- Updated dependencies [54dc93a]
- Updated dependencies [3c53b85]
- Updated dependencies [56c9cae]
- Updated dependencies [5df10ec]
- Updated dependencies [5e1d58a]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [f19ae3a]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [7b68db9]
- Updated dependencies [c826e8a]
- Updated dependencies [8fbae19]
- Updated dependencies [d2caaec]
- Updated dependencies [319b06f]
- Updated dependencies [94b0314]
- Updated dependencies [0bfdee9]
- Updated dependencies [e69fa46]
- Updated dependencies [b620c4b]
- Updated dependencies [7870900]
- Updated dependencies [98099ea]
- Updated dependencies [3ffa92d]
- Updated dependencies [0b87f12]
- Updated dependencies [2db5c6c]
- Updated dependencies [9609c13]
- Updated dependencies [cd10d6a]
- Updated dependencies [da08375]
- Updated dependencies [32dc5d8]
- Updated dependencies [b316afa]
- Updated dependencies [8b47659]
- Updated dependencies [86ce7a3]
- Updated dependencies [d769237]
- Updated dependencies [bbd9733]
- Updated dependencies [49c09ed]
- Updated dependencies [fea0712]
- Updated dependencies [9cbb41b]
- Updated dependencies [809c270]
- Updated dependencies [08a1a89]
- Updated dependencies [8db60b1]
- Updated dependencies [ecd10e9]
- Updated dependencies [8d598aa]
- Updated dependencies [f9c6f92]
- Updated dependencies [a145e24]
- Updated dependencies [d59478f]
- Updated dependencies [6e2a8f2]
- Updated dependencies [6e06729]
- Updated dependencies [a7f7f3f]
- Updated dependencies [93fa911]
- Updated dependencies [34daac1]
- Updated dependencies [03f39cc]
- Updated dependencies [898b056]
- Updated dependencies [e81a44f]
- Updated dependencies [d085e6c]
- Updated dependencies [887f4de]
- Updated dependencies [bd46e3d]
- Updated dependencies [9da8804]
- Updated dependencies [cf4d9b2]
- Updated dependencies [216524a]
- Updated dependencies [c665d05]
- Updated dependencies [d95948d]
- Updated dependencies [d994002]
- Updated dependencies [7971d24]
- Updated dependencies [a549983]
- Updated dependencies [61cde6d]
- Updated dependencies [783a569]
- Updated dependencies [ba2d960]
- Updated dependencies [923c406]
- Updated dependencies [49b2dd8]
- Updated dependencies [945334e]
- Updated dependencies [4fd11b9]
- Updated dependencies [a2205a8]
- Updated dependencies [c5281d0]
- Updated dependencies [951c779]
- Updated dependencies [37c9ccb]
- Updated dependencies [6c5a317]
- Updated dependencies [b29b77a]
- Updated dependencies [f5f77c8]
- Updated dependencies [f4d02e6]
- Updated dependencies [ba33ea2]
- Updated dependencies [9b783ee]
- Updated dependencies [f19ee34]
- Updated dependencies [0771cdd]
- Updated dependencies [6cc2024]
- Updated dependencies [f7252bc]
- Updated dependencies [91fc398]
- Updated dependencies [c1fb1fe]
- Updated dependencies [a705be0]
- Updated dependencies [430bbbf]
- Updated dependencies [688fddb]
- Updated dependencies [a133c8a]
- Updated dependencies [a5fe764]
- Updated dependencies [a5fe764]
- Updated dependencies [4bc5a0c]
- Updated dependencies [24d808d]
- Updated dependencies [d042837]
- Updated dependencies [d89d3e2]
- Updated dependencies [af457fe]
- Updated dependencies [959b20f]
- Updated dependencies [c35318c]
- Updated dependencies [1dccbb1]
- Updated dependencies [4a43d6c]
- Updated dependencies [acc6ca8]
- Updated dependencies [babd67f]
- Updated dependencies [62eecbc]
- Updated dependencies [b993a58]
- Updated dependencies [696d02f]
- Updated dependencies [e542b7b]
- Updated dependencies [3014176]
- Updated dependencies [a5e71ae]
- Updated dependencies [00f97b3]
- Updated dependencies [95a49ad]
- Updated dependencies [170f9f8]
- Updated dependencies [0d68ce2]
- Updated dependencies [ca26605]
- Updated dependencies [2d6102c]
- Updated dependencies [4b57756]
- Updated dependencies [0346b57]
- Updated dependencies [f13adae]
- Updated dependencies [e6b424b]
- Updated dependencies [ad83af4]
- Updated dependencies [16f8859]
- Updated dependencies [821e3fe]
- Updated dependencies [24ec8f4]
- Updated dependencies [ee22787]
- Updated dependencies [434a2a3]
- Updated dependencies [c966840]
- Updated dependencies [877e4a8]
- Updated dependencies [4266f76]
- Updated dependencies [ce01a26]
- Updated dependencies [db0748f]
- Updated dependencies [61657d9]
- Updated dependencies [7c38a6e]
- Updated dependencies [c8afe48]
- Updated dependencies [de6de6d]
- Updated dependencies [8338d07]
- Updated dependencies [f3f3265]
- Updated dependencies [828b6ec]
- Updated dependencies [58695bb]
- Updated dependencies [94b3463]
- Updated dependencies [5704d13]
- Updated dependencies [8a7e65b]
- Updated dependencies [d316627]
- Updated dependencies [f576dee]
- Updated dependencies [09eea10]
- Updated dependencies [643519b]
- Updated dependencies [9e0ca91]
- Updated dependencies [3872243]
- Updated dependencies [147f389]
- Updated dependencies [eecae94]
- Updated dependencies [9e0ca91]
- Updated dependencies [d7d4605]
- Updated dependencies [c8b1dbb]
- Updated dependencies [111ad63]
- Updated dependencies [f950e92]
- Updated dependencies [670bc89]
- Updated dependencies [fc198b2]
- Updated dependencies [4d9d12a]
- Updated dependencies [0fc9eab]
- Updated dependencies [fc65ca9]
- Updated dependencies [44d0f88]
- Updated dependencies [d38006b]
- Updated dependencies [38ab473]
- Updated dependencies [1095535]
- Updated dependencies [dbf6d27]
- Updated dependencies [f037f1c]
- Updated dependencies [0fff9ae]
- Updated dependencies [36e2766]
- Updated dependencies [cb9b2be]
- Updated dependencies [c69722e]
- Updated dependencies [951cd61]
- Updated dependencies [c69722e]
- Updated dependencies [51a31e0]
- Updated dependencies [aca32d2]
- Updated dependencies [aca32d2]
- Updated dependencies [51a31e0]
- Updated dependencies [82dfb09]
- Updated dependencies [951cd61]
- Updated dependencies [7f72b49]
- Updated dependencies [a294369]
- Updated dependencies [355e8e3]
- Updated dependencies [3af1b4b]
- Updated dependencies [301a378]
- Updated dependencies [b9292dd]
- Updated dependencies [7aaced0]
- Updated dependencies [d78a817]
- Updated dependencies [4374517]
- Updated dependencies [270d160]
- Updated dependencies [3c3a154]
- Updated dependencies [fb32a1c]
- Updated dependencies [4a3b532]
- Updated dependencies [84d209d]
- Updated dependencies [d0bce70]
- Updated dependencies [a0ee7d2]
- Updated dependencies [57657df]
- Updated dependencies [77d1564]
- Updated dependencies [7814822]
- Updated dependencies [1a3eb7f]
- Updated dependencies [05c3f32]
- Updated dependencies [f28c39f]
- Updated dependencies [7341b89]
- Updated dependencies [e43597b]
- Updated dependencies [1fe9c62]
- Updated dependencies [712b102]
- Updated dependencies [8d4395b]
- Updated dependencies [f927afa]
- Updated dependencies [93e0354]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [afc64fc]
- Updated dependencies [eb8895f]
- Updated dependencies [3497d8e]
- Updated dependencies [9a13387]
- Updated dependencies [f9d84a2]
- Updated dependencies [1e87dc1]
- Updated dependencies [dffe83e]
- Updated dependencies [0c45d66]
- Updated dependencies [c19307a]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [1e0063f]
- Updated dependencies [360820b]
- Updated dependencies [1536c07]
- Updated dependencies [08255e0]
- Updated dependencies [93a189f]
- Updated dependencies [3dc3983]
- Updated dependencies [69061e8]
- Updated dependencies [8d1a829]
- Updated dependencies [1a66d75]
- Updated dependencies [2b06762]
- Updated dependencies [f32b7d6]
- Updated dependencies [724b369]
- Updated dependencies [c9ea363]
- Updated dependencies [8c023b2]
- Updated dependencies [6810b2c]
- Updated dependencies [37c9ccb]
- Updated dependencies [d0c7b71]
- Updated dependencies [d07ece7]
- Updated dependencies [c99c8a5]
- Updated dependencies [68e76fa]
- Updated dependencies [2417d66]
- Updated dependencies [ad4984f]
- Updated dependencies [5c00c57]
- Updated dependencies [f00ab66]
- Updated dependencies [274182e]
- Updated dependencies [eb947b6]
- Updated dependencies [91f131b]
- Updated dependencies [79697ea]
- Updated dependencies [bb2c500]
- Updated dependencies [dfd06d8]
- Updated dependencies [4251444]
- Updated dependencies [1324973]
- Updated dependencies [5c2a41a]
- Updated dependencies [79d7153]
- Updated dependencies [726956e]
- Updated dependencies [a92f1ed]
- Updated dependencies [b5911b2]
- Updated dependencies [a53022e]
- Updated dependencies [061948f]
- Updated dependencies [526d87e]
- Updated dependencies [ea18263]
- Updated dependencies [8f241d4]
- Updated dependencies [d6508b1]
- Updated dependencies [d362eaa]
- Updated dependencies [27d92b1]
- Updated dependencies [8b1560b]
- Updated dependencies [8feef82]
- Updated dependencies [e6f8428]
- Updated dependencies [c0c6154]
- Updated dependencies [4eef1f5]
- Updated dependencies [3c0e8b4]
- Updated dependencies [5f55f96]
- Updated dependencies [fb9b1a5]
- Updated dependencies [deeb51e]
- Updated dependencies [54e71e9]
- Updated dependencies [3e83ef2]
- Updated dependencies [4b7826d]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [89b6da3]
- Updated dependencies [0b5a370]
- Updated dependencies [953ccfd]
- Updated dependencies [011532e]
- Updated dependencies [51395e7]
- Updated dependencies [01edf99]
- Updated dependencies [259cc46]
- Updated dependencies [a9fd276]
- Updated dependencies [ec3df88]
- Updated dependencies [4b5311b]
- Updated dependencies [14de0ff]
- Updated dependencies [347998b]
- Updated dependencies [6e07cd8]
- Updated dependencies [259cc46]
- Updated dependencies [9ebdf16]
- Updated dependencies [0bfa522]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [6b551a0]
- Updated dependencies [3adf532]
- Updated dependencies [35398d8]
- Updated dependencies [3c852e6]
- Updated dependencies [3b9c6ed]
- Updated dependencies [3c2f3ba]
- Updated dependencies [6cdd1f4]
- Updated dependencies [d99b3da]
- Updated dependencies [bf95e78]
- Updated dependencies [9a31dbc]
- Updated dependencies [6e9dd28]
- Updated dependencies [73bb48c]
- Updated dependencies [8fdb82a]
- Updated dependencies [8fdb82a]
- Updated dependencies [538565c]
- Updated dependencies [7642f26]
- Updated dependencies [d412014]
- Updated dependencies [bb1eb21]
- Updated dependencies [2475dac]
- Updated dependencies [791e151]
- Updated dependencies [1224c54]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [389b4f9]
- Updated dependencies [c9a2c40]
- Updated dependencies [2affdcd]
- Updated dependencies [5a65139]
- Updated dependencies [7017e4e]
- Updated dependencies [28d9947]
- Updated dependencies [c24c527]
- Updated dependencies [8e8b136]
- Updated dependencies [1a6ec92]
- Updated dependencies [38dc0b5]
- Updated dependencies [1d3472c]
- Updated dependencies [c254bd7]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [ad77eb1]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [2f640d9]
- Updated dependencies [b3d1e75]
- Updated dependencies [e8b5040]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [ac67006]
- Updated dependencies [8f24289]
- Updated dependencies [1265a30]
- Updated dependencies [5df2570]
- Updated dependencies [a817739]
- Updated dependencies [db16a83]
- Updated dependencies [478d982]
- Updated dependencies [111b057]
- Updated dependencies [6bf6e7f]
- Updated dependencies [91734b2]
- Updated dependencies [04bd17a]
- Updated dependencies [c385d91]
- Updated dependencies [e5d395d]
- Updated dependencies [860fa47]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [784e769]
- Updated dependencies [24187c9]
- Updated dependencies [f5ea436]
- Updated dependencies [1602a49]
- Updated dependencies [e090bdd]
- Updated dependencies [c0847eb]
- Updated dependencies [0401f07]
- Updated dependencies [cf323ff]
- Updated dependencies [c20f591]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [33a4274]
- Updated dependencies [6ccfb45]
- Updated dependencies [b82e007]
- Updated dependencies [c39a23b]
- Updated dependencies [5a6c3bf]
- Updated dependencies [3fd287b]
- Updated dependencies [04a5aaf]
- Updated dependencies [fd4fd3d]
- Updated dependencies [5c80f89]
- Updated dependencies [b931a45]
- Updated dependencies [fe31742]
- Updated dependencies [00347b5]
- Updated dependencies [35d5985]
- Updated dependencies [8824573]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [17aa635]
- Updated dependencies [58c5982]
- Updated dependencies [6d69bf1]
- Updated dependencies [92fef93]
- Updated dependencies [de8d2c3]
- Updated dependencies [89c571b]
- Updated dependencies [7692477]
- Updated dependencies [77cffda]
- Updated dependencies [1fa1195]
- Updated dependencies [2611a72]
- Updated dependencies [24810d7]
- Updated dependencies [bc3a0ac]
- Updated dependencies [c448c61]
- Updated dependencies [a071255]
- Updated dependencies [9fd31c7]
- Updated dependencies [97244dd]
- Updated dependencies [01e2725]
- Updated dependencies [a5e49ac]
- Updated dependencies [f28091a]
- Updated dependencies [e968ae1]
- Updated dependencies [5ca4e9e]
- Updated dependencies [2d8b7fa]
- Updated dependencies [72e54d5]
- Updated dependencies [f8dcd3e]
- Updated dependencies [5d8d69d]
- Updated dependencies [ae97480]
- Updated dependencies [66c854d]
- Updated dependencies [92ab056]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [c8bb9a5]
- Updated dependencies [ce93cf9]
- Updated dependencies [793e077]
- Updated dependencies [b3247dd]
- Updated dependencies [f72f335]
- Updated dependencies [98a4b0c]
- Updated dependencies [425f170]
- Updated dependencies [ef68c6e]
- Updated dependencies [372ce7c]
- Updated dependencies [c059e60]
- Updated dependencies [92b9906]
- Updated dependencies [398a798]
- Updated dependencies [57357ab]
- Updated dependencies [9d58002]
- Updated dependencies [69dd4b0]
- Updated dependencies [0ea3093]
- Updated dependencies [c151c49]
- Updated dependencies [fd06b7a]
- Updated dependencies [f782a12]
- Updated dependencies [d753fd9]
- Updated dependencies [69dd4b0]
- Updated dependencies [23c311e]
- Updated dependencies [c881f23]
- Updated dependencies [6588aec]
- Updated dependencies [d08d2ae]
- Updated dependencies [0c190a8]
- Updated dependencies [084156d]
- Updated dependencies [0dafdd8]
- Updated dependencies [2ef8735]
- Updated dependencies [6565978]
- Updated dependencies [babd660]
- Updated dependencies [0defe10]
- Updated dependencies [1e3d7bd]
- Updated dependencies [df8a1b8]
- Updated dependencies [75925e1]
- Updated dependencies [8a0afa8]
- Updated dependencies [59a53a6]
- Updated dependencies [dbf103d]
- Updated dependencies [ed32a0a]
- Updated dependencies [0bfd254]
- Updated dependencies [7d50dc8]
- Updated dependencies [777da7f]
- Updated dependencies [29588f4]
- Updated dependencies [bb365d2]
- Updated dependencies [560b558]
- Updated dependencies [d59d875]
- Updated dependencies [8e415bd]
- Updated dependencies [852270a]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [bc2aaf1]
- Updated dependencies [4e55e4e]
- Updated dependencies [64b278e]
- Updated dependencies [4101f1f]
- Updated dependencies [99bd6d1]
- Updated dependencies [53a5506]
- Updated dependencies [695b9db]
- Updated dependencies [7751753]
- Updated dependencies [c71328e]
- Updated dependencies [d2bc1ff]
- Updated dependencies [f8dcd3e]
- Updated dependencies [c6ce49b]
- Updated dependencies [6b61265]
- Updated dependencies [6927c3f]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [ecd4b2b]
- Updated dependencies [1e692d1]
- Updated dependencies [05e645b]
- Updated dependencies [d5be690]
- Updated dependencies [6f32107]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
- Updated dependencies [9e8a3b9]
  - @objectstack/plugin-approvals@19.0.0
  - @objectstack/service-automation@19.0.0
  - @objectstack/spec@19.0.0
  - @objectstack/objectql@19.0.0
  - @objectstack/platform-objects@19.0.0
  - @objectstack/runtime@19.0.0
  - @objectstack/metadata@19.0.0
  - @objectstack/plugin-hono-server@19.0.0
  - @objectstack/plugin-audit@19.0.0
  - @objectstack/plugin-auth@19.0.0
  - @objectstack/plugin-security@19.0.0
  - @objectstack/types@19.0.0
  - @objectstack/plugin-sharing@19.0.0
  - @objectstack/service-settings@19.0.0
  - @objectstack/service-knowledge@19.0.0
  - @objectstack/service-storage@19.0.0
  - @objectstack/service-messaging@19.0.0
  - @objectstack/plugin-webhooks@19.0.0
  - @objectstack/rest@19.0.0
  - @objectstack/mcp@19.0.0
  - @objectstack/service-analytics@19.0.0
  - @objectstack/core@19.0.0
  - @objectstack/trigger-record-change@19.0.0
  - @objectstack/service-realtime@19.0.0
  - @objectstack/service-datasource@19.0.0
  - @objectstack/trigger-schedule@19.0.0
  - @objectstack/knowledge-pgvector@19.0.0
  - @objectstack/service-record-context@19.0.0
  - @objectstack/service-queue@19.0.0
  - @objectstack/service-segmenter@19.0.0
  - @objectstack/service-package@19.0.0
  - @objectstack/plugin-email@19.0.0
  - @objectstack/service-sms@19.0.0
  - @objectstack/plugin-pinyin-search@19.0.0
  - @objectstack/service-cache@19.0.0
  - @objectstack/service-job@19.0.0
  - @objectstack/service-mailbox@19.0.0
  - @objectstack/service-push@19.0.0
  - @objectstack/trigger-api@19.0.0

## 18.6.0

### Patch Changes

- 8b7c5d5: fix(plugin-auth)!: accepting, declining and listing an organization invitation need a verified email address on every deployment, and an invitation sign-up joins by accepting once verified
  
  Clause-②: no (narrowing) — narrowed: from a session whose email address is not verified, `POST /api/v1/auth/organization/accept-invitation` and `POST /api/v1/auth/organization/reject-invitation` answer `403 EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION` and `GET /api/v1/auth/organization/list-user-invitations` answers `403 EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION`, on every deployment, whatever the state of its mail transport; nothing is accepted or declined and no membership is written. Under the `invite_only` posture with `membershipPolicy: 'auto'`, a sign-up admitted by the invitation it presents is not bound to the Default Organization while its address is unverified; it joins by accepting the invitation. The codes are better-auth's own. The `sys_invitation` actions **Accept Invitation** and **Decline Invitation** post to those routes and answer the same.
  Metadata-protocol: none
  Skills-docs: none — no skill under `skills/**` teaches accepting an organization invitation or invitation sign-up; `content/docs/deployment/self-hosting.mdx` gains the rules in this change.
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed, renamed or re-shaped. The moved answers are runtime refusals at three organization invitation routes and a membership the sign-up seam does not write for an unverified invitation sign-up, so there is nothing stored for a migration to rewrite and no tombstone. -->
  
  **BREAKING** for a deployment whose people answer invitations with an address that is not verified: email verification off (the default under `invite_only`, or declared off under `open`), no live mail transport, or a social or SSO provider that does not verify the address.
  
  - Accepting, declining and listing an organization invitation require a verified email address, on every deployment. A password account verifies by the verification mail; an account a social or SSO provider made counts only when the provider verified the address. The invitation's id, which its accept link and a copied link carry, is no proof of the mailbox, and no setting relaxes the rule.
  - Reading one invitation by its id (`GET /api/v1/auth/organization/get-invitation`) stays open, so the accept page can show it.
  - Under `invite_only` with `membershipPolicy: 'auto'`, an account a sign-up admitted by the invitation it presents is not bound to the Default Organization while its address is unverified. Its membership comes from accepting the invitation once the address is verified, with the role the invitation carries, or from a platform administrator.
  - A deployment without a live mail transport cannot onboard a password account by invitation link; an invitee whose social or SSO provider verifies the address can still accept a copied link there.
  
  Unchanged: the invitation mail's own link, which carries a proof of the mailbox and accepts in one step (`POST /api/v1/auth/organization/accept-invitation-one-step`); a verified account, which accepts, declines and lists its invitations as before; the first account of a deployment, accounts an administrator creates and accounts a boot command provisions, which are bound as before; sending, resending and cancelling invitations.
  
  The Console's accept-invitation page answers a refused decline with the verification-mail screen for the account's address, as it answers a refused accept, and that screen's link brings the person back to answer the invitation.
  
  `@objectstack/verify`: a booted stack's `signUp` mints its fixture member through the operator door (the ticket the stack's own auth manager stages for that address), so the account is bound at creation as before; a stack whose auth service offers no such door falls back to the invitation lane.
  
  What to do: an invitee completes the verification mail (`POST /api/v1/auth/send-verification-email`, then the link it carries) before answering, or opens the invitation mail's own link. On a deployment with no live mail transport, a platform administrator creates the account (`POST /api/v1/auth/admin/create-user`) or attaches an account that already exists with the member list's **Add Member** action, which is open to platform administrators only and attaches existing accounts only.
- Updated dependencies [e53e02e]
- Updated dependencies [35c9a30]
- Updated dependencies [661ede2]
- Updated dependencies [1f923d7]
- Updated dependencies [4f20614]
- Updated dependencies [a00b422]
- Updated dependencies [64c4285]
- Updated dependencies [b1efa37]
- Updated dependencies [afba96e]
- Updated dependencies [c493adb]
- Updated dependencies [84e6bbb]
- Updated dependencies [fb79d47]
- Updated dependencies [99a6ec0]
- Updated dependencies [69783b7]
- Updated dependencies [329f2f7]
- Updated dependencies [5af956f]
- Updated dependencies [bb17350]
- Updated dependencies [3372da0]
- Updated dependencies [66f6638]
- Updated dependencies [a061708]
- Updated dependencies [b820e16]
- Updated dependencies [b109659]
- Updated dependencies [c59198f]
- Updated dependencies [d1ab592]
- Updated dependencies [fb3d1ff]
- Updated dependencies [9a7f8c1]
- Updated dependencies [2068e03]
- Updated dependencies [5c7e448]
- Updated dependencies [8f052e9]
- Updated dependencies [de3538c]
- Updated dependencies [5326028]
- Updated dependencies [f7b2d02]
- Updated dependencies [54f8e16]
- Updated dependencies [1381f08]
- Updated dependencies [60fca0f]
- Updated dependencies [64807a9]
- Updated dependencies [bb3c163]
- Updated dependencies [3c2fb32]
- Updated dependencies [d635555]
- Updated dependencies [0ac112f]
- Updated dependencies [c934631]
- Updated dependencies [4176c95]
- Updated dependencies [d6b1c2e]
- Updated dependencies [63e47fe]
- Updated dependencies [b005638]
- Updated dependencies [b4ce310]
- Updated dependencies [7d42ba0]
- Updated dependencies [e5c2d76]
- Updated dependencies [db3bbd3]
- Updated dependencies [9f32c0f]
- Updated dependencies [109a903]
- Updated dependencies [2539ad9]
- Updated dependencies [568d416]
- Updated dependencies [d01f399]
- Updated dependencies [98a4449]
- Updated dependencies [fdfccbf]
- Updated dependencies [fa1fb6f]
- Updated dependencies [d10f652]
- Updated dependencies [ba03d5e]
- Updated dependencies [3e49033]
- Updated dependencies [d6d0090]
- Updated dependencies [ee90935]
- Updated dependencies [6091b64]
- Updated dependencies [f53bcce]
- Updated dependencies [6844e6b]
- Updated dependencies [021abd4]
- Updated dependencies [44fc2fc]
- Updated dependencies [61ded62]
- Updated dependencies [0d1443d]
- Updated dependencies [0d1443d]
- Updated dependencies [d3bea96]
- Updated dependencies [44fc2fc]
- Updated dependencies [888c3e1]
- Updated dependencies [18194fb]
- Updated dependencies [18194fb]
- Updated dependencies [c47e4ea]
- Updated dependencies [5c0b6f6]
- Updated dependencies [75ab117]
- Updated dependencies [6080387]
- Updated dependencies [8fd5004]
- Updated dependencies [071323e]
- Updated dependencies [898655a]
- Updated dependencies [41ff7c3]
- Updated dependencies [aab8b31]
- Updated dependencies [e0670b9]
- Updated dependencies [6cc3f97]
- Updated dependencies [183a89e]
- Updated dependencies [50d655f]
- Updated dependencies [3a08833]
- Updated dependencies [0e2e4f5]
- Updated dependencies [d5e6b20]
- Updated dependencies [803f909]
- Updated dependencies [bef80d3]
- Updated dependencies [e0670b9]
- Updated dependencies [162fe54]
- Updated dependencies [c9ef653]
- Updated dependencies [9e6fee1]
- Updated dependencies [52ec26f]
- Updated dependencies [c2cabce]
- Updated dependencies [4c0cf65]
- Updated dependencies [6fb3d0c]
- Updated dependencies [43dd565]
- Updated dependencies [2c296cf]
- Updated dependencies [fa9d695]
- Updated dependencies [d9c4b62]
- Updated dependencies [1ccb445]
- Updated dependencies [8c6ddc5]
- Updated dependencies [1bf90a0]
- Updated dependencies [27c0b20]
- Updated dependencies [80cdbd4]
- Updated dependencies [89d5a41]
- Updated dependencies [842637a]
- Updated dependencies [c4c0794]
- Updated dependencies [227ae36]
- Updated dependencies [1177058]
- Updated dependencies [23a07c8]
- Updated dependencies [b6a22b1]
- Updated dependencies [22bf910]
- Updated dependencies [371e5f1]
- Updated dependencies [11e0441]
- Updated dependencies [f23c71e]
- Updated dependencies [4240719]
- Updated dependencies [6302c2c]
- Updated dependencies [e3ef29f]
- Updated dependencies [c77f8ca]
- Updated dependencies [7b3e955]
- Updated dependencies [066177b]
- Updated dependencies [1a30a17]
- Updated dependencies [a8e09bb]
- Updated dependencies [ddab49d]
- Updated dependencies [1538596]
- Updated dependencies [21d84a8]
- Updated dependencies [d0348cf]
- Updated dependencies [b91cefa]
- Updated dependencies [4fb8790]
- Updated dependencies [36af6b0]
- Updated dependencies [a1082f3]
- Updated dependencies [f02f4f6]
- Updated dependencies [62d9d0d]
- Updated dependencies [e95210d]
- Updated dependencies [e61af97]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [583bbf3]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [cc5472e]
- Updated dependencies [a825152]
- Updated dependencies [c513d62]
- Updated dependencies [c6ecd1f]
- Updated dependencies [9cf74ae]
- Updated dependencies [c81f498]
- Updated dependencies [4771d66]
- Updated dependencies [6c1f9b3]
- Updated dependencies [4c8e853]
- Updated dependencies [b633afe]
- Updated dependencies [44c7a4a]
- Updated dependencies [0c60897]
- Updated dependencies [6320abb]
- Updated dependencies [aa0fde3]
- Updated dependencies [b85dff0]
- Updated dependencies [e556e3a]
- Updated dependencies [46991d0]
- Updated dependencies [a841e26]
- Updated dependencies [743308b]
- Updated dependencies [bb169c3]
- Updated dependencies [0465f4a]
- Updated dependencies [2487242]
- Updated dependencies [c0665c0]
- Updated dependencies [3a78b89]
- Updated dependencies [92a5cac]
- Updated dependencies [6932cb8]
- Updated dependencies [2f656af]
- Updated dependencies [d4b2a75]
- Updated dependencies [ad9b74b]
- Updated dependencies [bcfc8e4]
- Updated dependencies [80d474b]
- Updated dependencies [3b4ffb2]
- Updated dependencies [0ad377c]
- Updated dependencies [3db857b]
- Updated dependencies [1ee3bb8]
- Updated dependencies [047f37b]
- Updated dependencies [348fbc0]
- Updated dependencies [ea1edf9]
- Updated dependencies [0ff3b14]
- Updated dependencies [e2a4c66]
- Updated dependencies [f84dc19]
- Updated dependencies [6dd5716]
- Updated dependencies [5d01679]
- Updated dependencies [c37e47a]
- Updated dependencies [3f5ffe7]
- Updated dependencies [8319820]
- Updated dependencies [a6c2b83]
- Updated dependencies [8b7c5d5]
- Updated dependencies [6880b04]
- Updated dependencies [d18d54b]
- Updated dependencies [1354d2a]
- Updated dependencies [0593356]
- Updated dependencies [e735892]
- Updated dependencies [a2bb7d5]
- Updated dependencies [6aeb665]
- Updated dependencies [6eceb46]
- Updated dependencies [6feea4e]
- Updated dependencies [a8261ce]
- Updated dependencies [c1ec627]
  - @objectstack/platform-objects@18.6.0
  - @objectstack/spec@18.6.0
  - @objectstack/plugin-auth@18.6.0
  - @objectstack/plugin-audit@18.6.0
  - @objectstack/objectql@18.6.0
  - @objectstack/rest@18.6.0
  - @objectstack/runtime@18.6.0
  - @objectstack/plugin-security@18.6.0
  - @objectstack/service-settings@18.6.0
  - @objectstack/plugin-email@18.6.0
  - @objectstack/service-automation@18.6.0
  - @objectstack/service-analytics@18.6.0
  - @objectstack/core@18.6.0
  - @objectstack/service-storage@18.6.0
  - @objectstack/plugin-sharing@18.6.0
  - @objectstack/mcp@18.6.0
  - @objectstack/service-messaging@18.6.0
  - @objectstack/service-job@18.6.0
  - @objectstack/plugin-approvals@18.6.0
  - @objectstack/plugin-webhooks@18.6.0
  - @objectstack/metadata@18.6.0
  - @objectstack/plugin-hono-server@18.6.0
  - @objectstack/types@18.6.0
  - @objectstack/plugin-pinyin-search@18.6.0
  - @objectstack/service-datasource@18.6.0
  - @objectstack/service-mailbox@18.6.0
  - @objectstack/service-queue@18.6.0
  - @objectstack/service-realtime@18.6.0
  - @objectstack/service-cache@18.6.0
  - @objectstack/service-package@18.6.0
  - @objectstack/service-push@18.6.0
  - @objectstack/service-sms@18.6.0
  - @objectstack/trigger-api@18.6.0
  - @objectstack/trigger-record-change@18.6.0
  - @objectstack/trigger-schedule@18.6.0

## 18.5.0

### Patch Changes

- Updated dependencies [f229dfd]
- Updated dependencies [0b89b33]
- Updated dependencies [199e362]
- Updated dependencies [687e0a5]
- Updated dependencies [322ded7]
- Updated dependencies [2399e39]
- Updated dependencies [f4cafd5]
- Updated dependencies [4f0a5f3]
- Updated dependencies [4aceae5]
- Updated dependencies [c747cf0]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
- Updated dependencies [68cb68e]
- Updated dependencies [7c36f52]
- Updated dependencies [1cf2a5a]
- Updated dependencies [3c44a97]
- Updated dependencies [66919b6]
- Updated dependencies [605d712]
- Updated dependencies [05b56ef]
- Updated dependencies [f31f784]
- Updated dependencies [7ffbb1a]
- Updated dependencies [28a2f0f]
- Updated dependencies [89d7bef]
- Updated dependencies [89d7bef]
- Updated dependencies [895ace4]
- Updated dependencies [51ceb43]
- Updated dependencies [d635599]
- Updated dependencies [d635599]
- Updated dependencies [4e4b587]
- Updated dependencies [6a36b79]
- Updated dependencies [b96dd30]
- Updated dependencies [a1e0402]
- Updated dependencies [548f8ff]
- Updated dependencies [4dfb9f1]
- Updated dependencies [9951f46]
- Updated dependencies [dd966fc]
- Updated dependencies [fc283d6]
- Updated dependencies [0e9ff94]
- Updated dependencies [6718884]
- Updated dependencies [d3ceb1d]
- Updated dependencies [16e3486]
- Updated dependencies [16e3486]
- Updated dependencies [71ade1a]
- Updated dependencies [de31809]
- Updated dependencies [46a2ecf]
- Updated dependencies [8c88db6]
- Updated dependencies [834d5f5]
- Updated dependencies [5e250a6]
- Updated dependencies [d38ceba]
- Updated dependencies [6538ba4]
- Updated dependencies [5430b4a]
- Updated dependencies [932eab5]
- Updated dependencies [9673030]
- Updated dependencies [84c66d3]
- Updated dependencies [118d37a]
- Updated dependencies [a1604ce]
- Updated dependencies [b22be27]
- Updated dependencies [6c5d31f]
- Updated dependencies [c05c0c7]
- Updated dependencies [b462444]
- Updated dependencies [5ea8ce5]
- Updated dependencies [e0ce1b5]
- Updated dependencies [4ace1fa]
- Updated dependencies [5844346]
- Updated dependencies [702c562]
- Updated dependencies [534e115]
- Updated dependencies [61ed314]
- Updated dependencies [3c42e63]
- Updated dependencies [40c73a8]
- Updated dependencies [2c98485]
- Updated dependencies [3825f57]
- Updated dependencies [9317833]
- Updated dependencies [5e29b7e]
- Updated dependencies [b4c8461]
- Updated dependencies [0c2aeb9]
- Updated dependencies [ba35dfd]
- Updated dependencies [1f8ce6e]
- Updated dependencies [c312b26]
- Updated dependencies [fd7b378]
- Updated dependencies [bf02d33]
- Updated dependencies [a752057]
- Updated dependencies [f45c012]
- Updated dependencies [87330e8]
- Updated dependencies [6455104]
- Updated dependencies [7adb1b5]
- Updated dependencies [86c18df]
- Updated dependencies [0bd902c]
- Updated dependencies [1bed853]
- Updated dependencies [5b2ec82]
- Updated dependencies [3e19223]
- Updated dependencies [d4cfbfb]
- Updated dependencies [9562643]
- Updated dependencies [1b878e7]
- Updated dependencies [6482c08]
- Updated dependencies [6222ecb]
- Updated dependencies [69c77ad]
- Updated dependencies [a3a3cea]
- Updated dependencies [728be58]
- Updated dependencies [728be58]
- Updated dependencies [1fd5d8a]
- Updated dependencies [26b5994]
- Updated dependencies [28c9b42]
- Updated dependencies [24f2f40]
- Updated dependencies [8835532]
- Updated dependencies [0ba30eb]
- Updated dependencies [27d042f]
- Updated dependencies [4e1d327]
- Updated dependencies [f45c012]
- Updated dependencies [9f736f2]
- Updated dependencies [6e1ab9b]
- Updated dependencies [cbb876c]
- Updated dependencies [4dbcbdd]
- Updated dependencies [633d8c4]
- Updated dependencies [7e2eadd]
- Updated dependencies [d4fbb4d]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [bc50d11]
- Updated dependencies [8a8c21e]
- Updated dependencies [b194618]
- Updated dependencies [0be91f0]
- Updated dependencies [218b012]
- Updated dependencies [a2be78d]
- Updated dependencies [4a0c480]
- Updated dependencies [df9fe94]
- Updated dependencies [467ec26]
- Updated dependencies [8f9eb3d]
- Updated dependencies [6ff3eee]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [e3f0cfd]
- Updated dependencies [03dc626]
- Updated dependencies [498c967]
- Updated dependencies [babd5d4]
- Updated dependencies [8b53cc8]
- Updated dependencies [67725f1]
- Updated dependencies [a27d88d]
- Updated dependencies [d01f514]
- Updated dependencies [06b5669]
- Updated dependencies [b392ff7]
- Updated dependencies [6107290]
- Updated dependencies [3c231cd]
- Updated dependencies [489ef5f]
- Updated dependencies [480246b]
- Updated dependencies [b937b75]
- Updated dependencies [ee627c6]
- Updated dependencies [53b3544]
- Updated dependencies [b070e1c]
- Updated dependencies [c43bffd]
- Updated dependencies [426bb46]
- Updated dependencies [ea67b26]
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [1c25b50]
- Updated dependencies [06e53a7]
- Updated dependencies [481f642]
- Updated dependencies [f64c0f9]
- Updated dependencies [1c32f6d]
- Updated dependencies [b8f6237]
- Updated dependencies [63fcfb5]
- Updated dependencies [dd291b8]
- Updated dependencies [e997113]
- Updated dependencies [1e358cc]
- Updated dependencies [3eac63a]
- Updated dependencies [615c67f]
- Updated dependencies [8d523b5]
- Updated dependencies [67274ac]
- Updated dependencies [e540baf]
- Updated dependencies [de5eb08]
- Updated dependencies [0a6f193]
  - @objectstack/spec@18.5.0
  - @objectstack/objectql@18.5.0
  - @objectstack/service-automation@18.5.0
  - @objectstack/core@18.5.0
  - @objectstack/metadata@18.5.0
  - @objectstack/runtime@18.5.0
  - @objectstack/plugin-audit@18.5.0
  - @objectstack/rest@18.5.0
  - @objectstack/plugin-auth@18.5.0
  - @objectstack/platform-objects@18.5.0
  - @objectstack/mcp@18.5.0
  - @objectstack/plugin-hono-server@18.5.0
  - @objectstack/plugin-approvals@18.5.0
  - @objectstack/plugin-security@18.5.0
  - @objectstack/plugin-email@18.5.0
  - @objectstack/service-storage@18.5.0
  - @objectstack/plugin-webhooks@18.5.0
  - @objectstack/types@18.5.0
  - @objectstack/service-messaging@18.5.0
  - @objectstack/service-analytics@18.5.0
  - @objectstack/service-package@18.5.0
  - @objectstack/trigger-api@18.5.0
  - @objectstack/plugin-pinyin-search@18.5.0
  - @objectstack/plugin-sharing@18.5.0
  - @objectstack/service-cache@18.5.0
  - @objectstack/service-datasource@18.5.0
  - @objectstack/service-job@18.5.0
  - @objectstack/service-mailbox@18.5.0
  - @objectstack/service-push@18.5.0
  - @objectstack/service-queue@18.5.0
  - @objectstack/service-realtime@18.5.0
  - @objectstack/service-settings@18.5.0
  - @objectstack/service-sms@18.5.0
  - @objectstack/trigger-record-change@18.5.0
  - @objectstack/trigger-schedule@18.5.0

## 18.4.0

### Minor Changes

- 9ebca94: feat(push): `requires: ['push']` and the stack's `push` key turn mobile push on under `objectstack serve`, and a relay configuration is refused at boot
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up owed — #29969 (skills/objectstack-platform/evals/config-plugins-ops.json: no eval asks for `requires: ['push']` or the `push` key); this diff teaches both in `skills/objectstack-platform/SKILL.md` (the top-level key enumeration and the `requires` table) and in the new `content/docs/kernel/runtime-services/push-service.mdx`
  
  A deployment that runs `objectstack serve` from a stack file can now turn on mobile push without host code. Before this, the only way to register a push service was a host that composed `PushServicePlugin` in code, so a `notify` node naming `push` had nothing to deliver through on a served stack.
  
  - **`@objectstack/spec`: the `push` capability token and the `push` stack key.** `push` joins `PLATFORM_CAPABILITY_TOKENS`, provided by `@objectstack/service-push` in the open edition. It is requested, never on the always-on slate. The stack definition gains a top-level `push` key beside `email` and `sms`: it is `PushServiceConfigSchema`, composed as a single value (`COMPOSE_KEY_DISPOSITIONS`). Authoring accepts a direct block, a relay block and absence; it refuses an inline secret, by key name (`key`, `privateKey`, `serviceAccount`, …) with `credentialRef` as the remedy, or pasted into a `credentialRef` (ADR-0143 D3). `PushServiceConfigSchema`'s docblock now names the stack key and `objectstack serve` as its reader; `PushRelayTransportConfigSchema` keeps its `[PLANNED — not yet served]` marker.
  - **`@objectstack/core`: the `push` provider row and its argument.** `CAPABILITY_PROVIDERS.push` names `PushServicePlugin`, and `resolveCapabilityArgument('push', …)` builds its argument from the stack's `push` key through `resolvePushCapabilityArg`, read off the provider module as the `email` and `sms` readers are. Both `objectstack serve` and `@objectstack/verify`'s `bootStack` read this table, so an app's tests get the push service its server gets.
  - **`@objectstack/service-push`: `resolvePushCapabilityArg`.** It parses the `push` key with `PushServiceConfigSchema` and refuses, before the kernel boots, two configurations: the relay transport (an absent key and `push: {}` read as it), whose sender has not shipped, with a message that says so and prescribes `transport: 'direct'` with an `apns` and/or `fcm` block; and anything the schema refuses, an inline secret first among them, naming each path and the schema's guidance and never the value. On a stack that declares `requires: ['push']` either refusal fails the boot as `Capability "push" (@objectstack/service-push) failed to start: …`.
  - **`@objectstack/cli` and `@objectstack/verify`** depend on `@objectstack/service-push`, so the provider the token names resolves out of the box, as the open edition promises.
  
  To turn push on, add `requires: ['push']` and a direct block naming each vendor's secret by reference:
  
  ```ts
  push: {
    transport: 'direct',
    apns: { teamId: 'ABCDE12345', keyId: 'KEY1234567', topic: 'com.example.app', environment: 'production', credentialRef: 'APNS_SIGNING_KEY' },
    fcm: { projectId: 'example-app', credentialRef: 'FCM_SERVICE_ACCOUNT' },
  },
  ```
  
  In the open tier each `credentialRef` is the name of an environment variable holding the secret. A `push` key on a stack whose `requires` does not name `push` is not read, and `objectstack serve` logs one boot warning saying so. The runtime-services chapter has a new `services.push` page.
- 0373715: feat(security, verify): the `controlled_by_parent` write gate judges a detail row whose optional master is empty — its owner or Modify All on the detail writes it
  
  Clause-②: yes
  Metadata-protocol: semantic
  Skills-docs: follow-up #30907
  
  A `controlled_by_parent` object whose only `master_detail` is declared `required: false` (an optional master) could already be declared, and its rows that name no master were already read by their owner and by View All on the detail. Writing such a row was refused with `422 MISSING_REQUIRED_FIELD`. It is now judged:
  
  - **Create.** An insert that names no master is admitted to anyone the detail's own `create` grant admits, and its creator becomes its owner. A batch is admitted the same way; every master its rows do name is still asked.
  - **Update and delete.** A stored row that names no master is written by its owner (`owner_id` equal to the caller) and by a holder of `modifyAllRecords` on the detail, and refused `403 PERMISSION_DENIED` for everyone else, a holder of View All included. A row with no owner (a queue row), and every row of an object with no `owner_id` column, is Modify All's alone. The same rule judges each row a predicate update or delete (`multi: true`) selects, both principals of an on-behalf-of write, and `ISecurityService.checkControlledByParentWrite` (a refusal there is `deny` on the `master_chain` leg).
  - **Setting a master** (none → M, M1 → M2) asks edit on the master the body names, as before. **Emptying one** (M → none) asks edit on the master the row leaves: the `sharing.controlledByParent.ownerMayEdit` opt-in, which lets an owner update a row with read on its master, does not cover a body that empties the master, so an owner who only reads the account cannot detach a contact and make it private.
  - **Chains.** A master that is itself `controlled_by_parent` with an optional master of its own, and names none, ends the chain: writing its details asks the same rule of that row (its owner, or Modify All on its object).
  - Ownership transfer is unchanged: a body that names another owner is still gated by `allowTransfer`.
  - **`@objectstack/verify`.** The parent write reach family proves an optional-master detail in both cases: its records under a master, as every detail, and its records that name none, by the rule above (`ParentWriteReachReach.masters: 'none'`, with `masterRead: 'none'` and `unreadableDetails`).
  
  A required master is unchanged: a row whose stored required master is empty still answers `422 MISSING_REQUIRED_FIELD`.

### Patch Changes

- eb96480: fix(objectql)!: a non-system write may name, in a `lookup` or `user` field, only a record the caller can read (#29029)
  
  Clause-②: yes (narrowing) — the write's reference check narrows: a non-system `lookup` or `user` value naming a record the caller cannot read is refused, and an update's forgiveness of a value the row already stores compares only stored values the caller may read. The business-unit read widens: a delegated admin reads the business units inside the admin scope it holds, and no other.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export or type changes. The refusal is the engine's own localized reference_not_found, so there is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING** accept-set narrowing at the write's reference check (`@objectstack/objectql`), served by every write door.
  
  After the upgrade, an insert or update that is not a system write is refused with `400 VALIDATION_FAILED` and the field's localized `reference_not_found` when a `lookup` or `user` value it supplies names a record the caller cannot read, before the record's validation rules run.
  
  An update that carries back a `lookup`, `master_detail` or `user` value the row already stores is still not judged again, but that comparison reads only stored values the caller may read, by id and in bulk alike. In a column the caller may edit but not read (a field permission `{ readable: false, editable: true }`), every value is judged as new: one naming a record the caller cannot read is refused with `reference_not_found` even when the row already stores it. A caller who can read the column keeps the forgiveness, and a system write is unchanged.
  
  A delegated admin whose admin scope covers a business-unit subtree can read the business units in that subtree, and no business unit outside it (`@objectstack/plugin-security`).
  
  The parent-write-reach verifier's personas read every record of each object a probed detail's required reference names outside its master chain, so the create probe names records its writer reads (`@objectstack/verify`).
- aa57c76: feat(spec): three forward date-range presets: `next_month`, `next_quarter` and `next_30_days`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  The relative dates a dashboard date filter and the filter builder offer looked only backward. A forecast asks forward: what closes next month, next quarter, in the next 30 days. Those questions had to use a custom range, whose fixed dates go stale.
  
  `DATE_RANGE_PRESETS` now also declares `next_month` (the whole of next month), `next_quarter` (the whole of next quarter) and `next_30_days` (today and the 30 days after it, the mirror of `last_30_days`). Every place that accepts a preset accepts them: `dashboard.dateRange.defaultRange`, a date global filter's `defaultValue`, the filter builder's `between` row and `AnalyticsQuery.timeDimensions[].dateRange`. They sit beside the family they extend in the filter bar: `next_month` after `last_month`, `next_quarter` after `last_quarter`, `next_30_days` after `last_90_days`. Their `DATE_RANGE_PRESET_MACRO_WINDOWS` rows follow the inclusive last-day convention: `['{next_month_start}', '{next_month_end}']`, `['{next_quarter_start}', '{next_quarter_end}']` and `['{today}', '{30_days_from_now}']`. A preset name written as a bare filter comparand is refused with that window as the prescription, as for the other presets.
  
  `@objectstack/core`'s `resolveAnalyticsDateRangePreset` resolves the three in its half-open form. `next_30_days` stops before `{31_days_from_now}`. `next_month` and `next_quarter` stop before the month and the quarter after next, which no macro token names: the resolver reads `next_month_start` (or `next_quarter_start`) again from the start of the day it named, so the end is still a day the one token resolver computed. No macro token is added.
  
  In the console, the three presets have labels in all ten locale packs, and the client date-macro resolver now answers `{next_month_end}` and `{next_quarter_end}`, two spec tokens it did not resolve before. `@objectstack/verify`'s dashboard-window proof also writes fixture rows on a forward preset's future edges, so it judges the three new windows; the days it writes for the other presets are unchanged. `@objectstack/lint` changes documentation only.
- 6a70821: feat(security): the recycle bin's two grants are read: `restore` asks `allowRestoreOwnDeleted` and `purge` asks `manageRecycleBin`, and a member restores only the entries they deleted
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  Skills-docs: follow-up #30847
  
  Until now every `restore` and `purge` dispatch was refused for every caller but the system, whatever the caller's permission sets granted. The two recycle-bin keys on an object permission are now read (ADR-0148 D5):
  
  - **`allowRestoreOwnDeleted`** answers `restore`. It restores only the entries the caller deleted: restoring an entry someone else deleted is refused `403 PERMISSION_DENIED` unless the caller holds `manageRecycleBin` on the object. When the platform cannot tell what the caller holds, that restore is refused.
  - **`manageRecycleBin`** answers `purge`: purging one entry, emptying an object's entries, and the permanent delete (`delete(…, { permanent: true })`). It also restores any entry, not only your own.
  - **How the keys fold**: each is bounded by read; `modifyAllRecords` implies both; `manageRecycleBin` implies `allowRestoreOwnDeleted`; `allowDelete` implies neither. `objectPermissionGrants` (`@objectstack/spec/security`) answers both keys this way, and `/me/permissions` reports them.
  - **The tenant wall on the bin**: a caller the organization wall denies (for example, signed in with no active organization on a multi-organization deployment) now sees no entry: `restore` answers `null`, `purge` answers `false` and `empty` answers `0`. Before, such a caller's `purge` and `empty` were not scoped to any organization. The removal is scoped by the verdict the security layer recorded on the dispatch when it recorded one.
  - **Record sharing on the permanent delete**: the sharing write gate judges `purge` as the delete it is, so the permanent delete of a record by id is refused (`403 FORBIDDEN`) unless the caller may delete that record (ownership, write depth or Modify All Data; an edit share is not enough), and a bulk permanent delete is scoped to the records the caller may delete. `security/explain` reports a purge against the same delete gate.
  - **The retired `allowRestore` / `allowPurge` keys stay refused**, but their prescription (and that of the bare `restore` / `purge` keys) no longer says the operations do not exist: it says to delete the key and names the grants that gate the operations now, `allowRestoreOwnDeleted` and `manageRecycleBin`. The residue lint's rule explanation says the same.
  - `@objectstack/verify`: a write observer now also sees `purge` and `restore`.
  
  Grant `allowRestoreOwnDeleted` (with read) to the people who should take back what they deleted, and `manageRecycleBin` to the people who administer the bin. Nothing changes for a caller who holds neither.
- feb17f0: fix(verify): `os verify` loads the project's `.env*` files as `os dev` does, and fails a run whose boot drops a seed record
  
  Clause-②: yes
  Metadata-protocol: none
  
  `os dev`, `os serve`, `os start` and `os migrate` load the project's `.env*` files before anything reads the environment; `os verify` did not, so a value an app pins in its `.env` was missing from verify's boot alone. The showcase pins its home currency there (`OS_LOCALIZATION_CURRENCY=USD`): verify's boot had none, refused every seeded invoice and the lines under them (26 seed records), and still printed `✓ verify passed` and exited 0.
  
  - `os verify` now loads the app's `.env*` files first, from the directory holding its config, with the files `os dev` reads (the development mode), through the same loader `os serve` and `os migrate` use. A variable already exported in the shell still wins. Everything that reads the environment sees them, the tenancy posture included: a project whose `.env` asks for a walled posture now verifies under it, as `os serve` serves under it.
  - The run judges the boot's seed from the kernel's own records. Every record the seed dropped, every reference field it dropped from a written record and every marketplace install that came up empty counts as a runtime failure, so such a run ends `✗ verify FAILED` with exit 1, and the seed line names the count. A seed still writing when the wait ends, or one that settled without reporting an outcome, counts once: the run cannot say whether its rows landed. A boot that ran no inline seed on purpose (a multi-tenant boot replays it per organization) is reported as not judged and counts nothing.
  - `os verify --json` carries the judgement as a new top-level `seed` field (`status`, `suppressed`, `inFlight`, `sources`, `totals`, `hardFailures`), and `hardFailures` includes it. `@objectstack/verify` exports `readSeedOutcome`, `judgeSeedOutcome`, `formatSeedReport`, `DEFAULT_SEED_SETTLE_TIMEOUT_MS` and the `SeedReport`, `SeedSourceReport` and `SeedStatus` types.
  
  **The remedy** for a run this turns red: the `[Seeder]` warnings in the same run name each dropped record and why the engine refused it. Fix the seed or the setting it needs (for a home-currency refusal, `OS_LOCALIZATION_CURRENCY` in the project's `.env`), then verify again.
- 0dc84b0: fix(verify): a passing `os verify` run and a passing starter `pnpm test` no longer print the boot's INFO chatter, the `[Registry] …` lines or warnings about the harness's own secret
  
  Clause-②: no
  Metadata-protocol: none
  
  On the blank starter a passing `os verify` printed 626 lines before its verdict: 346 INFO records, 263 `[Registry] …` lines and four better-auth warnings that the harness's secret was short and low-entropy. A failing run still prints its failure: a boot that fails prints the kernel's ERROR record naming the plugin, and the error reaches the caller.
  
  - **`@objectstack/verify`**: `bootStack` boots at `warn` unless `OS_LOG_LEVEL` (or the legacy `LOG_LEVEL`) names another level, the default `objectstack serve` already uses. The ObjectQL registry's `[Registry] …` lines follow the same level unless `OS_REGISTRY_LOG` is set. To see the whole boot log, run with `OS_LOG_LEVEL=info` or `OS_LOG_LEVEL=debug`. The auth signing secret, when `authSecret` is not passed, is 32 random bytes held in the process's memory for its lifetime, instead of a fixed 25-character string; a restart in the same process over the same database file still accepts the sessions it issued.
  - **`create-objectstack`**: the starter's `vitest.config.ts` no longer sets `OS_REGISTRY_LOG`, because the booted stack is quiet by default; its comment names `OS_LOG_LEVEL=info pnpm test` for the whole boot log.
- 28a1527: fix(types): a duplicate value in an organization-scoped unique field now names the field
  
  Clause-②: yes (widening) — `@objectstack/types` newly exports `uniqueViolationField`, and a `409 UNIQUE_VIOLATION` for a duplicate in an organization-scoped unique field now carries `field` (and the engine envelope `fieldLabel`) where it carried none; nothing existing is removed, retyped or refused, and `uniqueViolationColumn` answers exactly as before.
  Metadata-protocol: none
  
  A field declared `unique: 'organization'` (or `unique: true`) is enforced by a composite index of the organization column and the field, so the database reports the violation as `UNIQUE constraint failed: t.organization_id, t.invoice_no` (SQLite) or `Key (organization_id, invoice_no)=(…)` (Postgres). The refusal treated that as a multi-column key and named no field, so the `409 UNIQUE_VIOLATION` answer carried no `field` and the form could only say "A record with this value already exists".
  
  The organization column is the implied scope of the uniqueness, not a value the user typed. The new `uniqueViolationField` sets it aside and names the remaining column, and the engine's `DuplicateRecordError` and the HTTP data doors read it: the engine envelope carries `field` and `fieldLabel`, and the HTTP answer reads "A record with this Invoice Number already exists" with `field: 'invoice_no'`. A key with more than one authored column (`organization_id, department, code`) still names no field, and so does a composite keyed on a tenant column other than `organization_id`.
  
  `uniqueViolationColumn` is unchanged and still answers `undefined` for that composite: the autonumber retry reads a named column as "every reservation on this field collided", and in a batch spanning several organizations only the per-row data probe can tell which organization's counter collided.
- f127b04: fix(plugin-auth)!: under invite_only, a self-serve sign-up is admitted only by the invitation it presents
  
  Clause-②: yes (narrowing) — under the `invite_only` audience posture an email-and-password sign-up for an invited address is admitted only when it presents that invitation's id as `invitationId`, and the address alone is refused `SELF_REGISTRATION_CLOSED`; a social OAuth creation is admitted by an invitation only when its identity provider verified the address. The sign-up request widens: `RegisterRequestSchema` and `RegisterRequest` gain `invitationId`, `SignUpData`, `RegisterForm` and the auth context's `signUp` gain it, and `os register` gains `--invitation`.
  Metadata-protocol: added — RegisterRequest gains the optional invitationId key (packages/spec/authorable-surface/api.json)
  
  <!-- adr-0087: not-required (no-migration-prescription) No key is removed, renamed or re-shaped and no stored row is rewritten: RegisterRequest gains an optional key, and a sign-up under invite_only that does not present its invitation is refused with the posture's existing code and message. -->
  
  **BREAKING** accept-set narrowing at the email-and-password sign-up door (`@objectstack/plugin-auth`), under the `invite_only` audience posture, the default.
  
  A sign-up under `invite_only` presents the invitation it is admitted by: the invitation's id, the last segment of the `/accept-invitation/` link the invitation mail carries, sent in the `/sign-up/email` body as `invitationId` beside `email`, `password` and `name`. The invitation must be pending, unexpired and addressed to that email. Anything else is refused `403 SELF_REGISTRATION_CLOSED` with the same message an uninvited sign-up gets, and nothing is written.
  
  **Upgrading.** A client that signs an invitee up sends `invitationId` beside the `email`, `password` and `name` it already sends. The one-line fix: send the id the invitation link carries as `invitationId`.
  
  **Who moves.** Nothing in this repository: the Console, the SDK, the CLI, the `@objectstack/verify` harness and the test fixtures all present the id; a client outside it that signs invitees up under `invite_only`, such as a custom front-end or a script, sends the accept link's last path segment as `invitationId`.
  
  **Operators.** Deploy the Console bundle together with the server; on a deployment with no mail transport, hand the invitee the link with the invitation's **Copy Invite Link** action; give an out-of-band recovery invitation row an `id` of your own, which the sign-up sends; and review accounts created before the upgrade that are unverified and hold or accepted an invitation.
  
  - **Unchanged:** the first account of a new deployment, and the operator's own provisioning (admin create, SCIM, the boot command's seed), need no invitation. The `open` and `email_domain` postures match an invitation by address as before. A magic-link or email-OTP creation, whose own flow answers from the mailbox, matches by address; an SSO provider's creation is unchanged.
  - **Social OAuth under `invite_only`:** a creation through a social provider is admitted by an invitation only when the provider verified the address; otherwise it is refused with the same code as an uninvited sign-up.
  - **No mail transport:** hand the invitee the link with the invitation's **Copy Invite Link** action; it carries the id.
  - `@objectstack/spec`: `RegisterRequestSchema` declares the optional `invitationId`.
  - `@objectstack/client`: `auth.register()` sends it through, typed by the widened `RegisterRequest`.
  - `@objectstack/cli`: `os register --invitation ID`.
  - `@objectstack/verify`: the harness's `signUp` presents the invitation it seeds.
  - `@object-ui/auth`: `SignUpData.invitationId`, `RegisterForm`'s `invitationId` prop and the sixth argument of the context's `signUp` send it.
  - `@object-ui/console`: `/register` opened from an invitation link sends that link's id with the sign-up; so does `@object-ui/app-shell`'s `DefaultRegisterPage`, whose package now also exports `invitationIdOf`.
- Updated dependencies [31fe289]
- Updated dependencies [a35fc66]
- Updated dependencies [7d0b47c]
- Updated dependencies [9728ab1]
- Updated dependencies [f6a429b]
- Updated dependencies [eb96480]
- Updated dependencies [8aa2e91]
- Updated dependencies [c17719d]
- Updated dependencies [de24d17]
- Updated dependencies [b90a6f7]
- Updated dependencies [6c6cfcc]
- Updated dependencies [abc7a94]
- Updated dependencies [486b0a9]
- Updated dependencies [9ed2ee1]
- Updated dependencies [769adff]
- Updated dependencies [13c0c5b]
- Updated dependencies [fe835b4]
- Updated dependencies [e8dc483]
- Updated dependencies [82142ed]
- Updated dependencies [bcdb1db]
- Updated dependencies [9ebca94]
- Updated dependencies [3b8c724]
- Updated dependencies [5cdaddb]
- Updated dependencies [75bbebb]
- Updated dependencies [509c40a]
- Updated dependencies [c23501b]
- Updated dependencies [140d8ce]
- Updated dependencies [699ebd8]
- Updated dependencies [5f47410]
- Updated dependencies [4c2cd29]
- Updated dependencies [4be8a2e]
- Updated dependencies [471add3]
- Updated dependencies [314ad95]
- Updated dependencies [b5eb61d]
- Updated dependencies [771b2db]
- Updated dependencies [97e4249]
- Updated dependencies [9037b13]
- Updated dependencies [8d5aab3]
- Updated dependencies [665db00]
- Updated dependencies [e3b56b2]
- Updated dependencies [18112bf]
- Updated dependencies [a52761f]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [cd5f554]
- Updated dependencies [f19fbb8]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
- Updated dependencies [f9e5bef]
- Updated dependencies [63b86b3]
- Updated dependencies [f3a52d3]
- Updated dependencies [d59a1eb]
- Updated dependencies [13aa6a3]
- Updated dependencies [391d748]
- Updated dependencies [af3451b]
- Updated dependencies [ddcdc80]
- Updated dependencies [000e773]
- Updated dependencies [7fc401f]
- Updated dependencies [4013e30]
- Updated dependencies [3a27208]
- Updated dependencies [cfb602c]
- Updated dependencies [171b6dd]
- Updated dependencies [f6f663a]
- Updated dependencies [343ddb2]
- Updated dependencies [0c666c3]
- Updated dependencies [f672e0d]
- Updated dependencies [38717d3]
- Updated dependencies [bfbdeec]
- Updated dependencies [4adc890]
- Updated dependencies [fdad178]
- Updated dependencies [bcdf8d3]
- Updated dependencies [ac890f5]
- Updated dependencies [59bcd22]
- Updated dependencies [aa57c76]
- Updated dependencies [fc869c2]
- Updated dependencies [fef212b]
- Updated dependencies [159930a]
- Updated dependencies [dc51811]
- Updated dependencies [b77c160]
- Updated dependencies [09720e2]
- Updated dependencies [a545a04]
- Updated dependencies [8fed00f]
- Updated dependencies [8fed00f]
- Updated dependencies [8fed00f]
- Updated dependencies [a77c2e9]
- Updated dependencies [04f36b6]
- Updated dependencies [25fea77]
- Updated dependencies [06cccd3]
- Updated dependencies [2fbddd4]
- Updated dependencies [86ae2ca]
- Updated dependencies [3da9a4c]
- Updated dependencies [4be9734]
- Updated dependencies [4be9734]
- Updated dependencies [1a3ea0c]
- Updated dependencies [bb86ff9]
- Updated dependencies [8f05e61]
- Updated dependencies [9afcd6a]
- Updated dependencies [870ebce]
- Updated dependencies [d1d90b7]
- Updated dependencies [977be38]
- Updated dependencies [2046d21]
- Updated dependencies [4fae0be]
- Updated dependencies [243eba1]
- Updated dependencies [740edc5]
- Updated dependencies [05a30e6]
- Updated dependencies [6f017e2]
- Updated dependencies [778aedf]
- Updated dependencies [71318af]
- Updated dependencies [db04e5c]
- Updated dependencies [fd749a4]
- Updated dependencies [a26abbc]
- Updated dependencies [8eca18f]
- Updated dependencies [8b117c0]
- Updated dependencies [d9d42d4]
- Updated dependencies [6a70821]
- Updated dependencies [9d939c5]
- Updated dependencies [d4a8439]
- Updated dependencies [69c7cd6]
- Updated dependencies [25e1c1a]
- Updated dependencies [6a8f415]
- Updated dependencies [67d5d53]
- Updated dependencies [47226e6]
- Updated dependencies [a545a04]
- Updated dependencies [c7d1367]
- Updated dependencies [f5aaa0b]
- Updated dependencies [0005fec]
- Updated dependencies [2d6402c]
- Updated dependencies [8589756]
- Updated dependencies [77c203a]
- Updated dependencies [8293c74]
- Updated dependencies [bee9836]
- Updated dependencies [a93ef3e]
- Updated dependencies [0e4dfbe]
- Updated dependencies [8cc709d]
- Updated dependencies [b5765be]
- Updated dependencies [5a878a3]
- Updated dependencies [22f0d65]
- Updated dependencies [fabd259]
- Updated dependencies [29702d5]
- Updated dependencies [1aeeafd]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [26c2efd]
- Updated dependencies [f7afab8]
- Updated dependencies [7b80724]
- Updated dependencies [1de7def]
- Updated dependencies [2445cb4]
- Updated dependencies [fb1ab89]
- Updated dependencies [6c4c43a]
- Updated dependencies [455b4f0]
- Updated dependencies [4dde0ae]
- Updated dependencies [94cef75]
- Updated dependencies [e8e924f]
- Updated dependencies [590724f]
- Updated dependencies [35cd64c]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [d5f3bc5]
- Updated dependencies [ae5bd5b]
- Updated dependencies [e3948ae]
- Updated dependencies [b55d6ab]
- Updated dependencies [1c5cee6]
- Updated dependencies [aad1603]
- Updated dependencies [135c2fb]
- Updated dependencies [898145b]
- Updated dependencies [a0c68ae]
- Updated dependencies [ede9e6b]
- Updated dependencies [eb68b98]
- Updated dependencies [1ebe0c5]
- Updated dependencies [2f05a46]
- Updated dependencies [b126c13]
- Updated dependencies [a11ef71]
- Updated dependencies [deac7f4]
- Updated dependencies [2ae3e30]
- Updated dependencies [7c164cf]
- Updated dependencies [ae82d05]
- Updated dependencies [c5101a0]
- Updated dependencies [e00bcc6]
- Updated dependencies [f41ddbd]
- Updated dependencies [561d532]
- Updated dependencies [08e0247]
- Updated dependencies [6701c08]
- Updated dependencies [ca37605]
- Updated dependencies [cabdfe8]
- Updated dependencies [ab159a9]
- Updated dependencies [0e88208]
- Updated dependencies [33043bd]
- Updated dependencies [66a8822]
- Updated dependencies [7145bf3]
- Updated dependencies [739c972]
- Updated dependencies [55d9dd4]
- Updated dependencies [af8aab1]
- Updated dependencies [63de248]
- Updated dependencies [c35fed1]
- Updated dependencies [a59d00a]
- Updated dependencies [a2437b5]
- Updated dependencies [4bf9a2d]
- Updated dependencies [0c9aa82]
- Updated dependencies [ea41c49]
- Updated dependencies [49c8568]
- Updated dependencies [4564d6f]
- Updated dependencies [f2ea193]
- Updated dependencies [ee874b1]
- Updated dependencies [deabe3b]
- Updated dependencies [badf24d]
- Updated dependencies [5268f50]
- Updated dependencies [a255a62]
- Updated dependencies [a30c4f4]
- Updated dependencies [e2bcd5c]
- Updated dependencies [0cba0ce]
- Updated dependencies [c893b3d]
- Updated dependencies [677d542]
- Updated dependencies [9bdeed2]
- Updated dependencies [b2a2b76]
- Updated dependencies [9052337]
- Updated dependencies [449c858]
- Updated dependencies [3479c33]
- Updated dependencies [000a4c0]
- Updated dependencies [7569fb5]
- Updated dependencies [b618224]
- Updated dependencies [f4d9c09]
- Updated dependencies [da3c742]
- Updated dependencies [4a3b186]
- Updated dependencies [a2826a1]
- Updated dependencies [2a6a28d]
- Updated dependencies [902f162]
- Updated dependencies [c77dd17]
- Updated dependencies [555eb1b]
- Updated dependencies [ebe0a98]
- Updated dependencies [87fc795]
- Updated dependencies [60dac8b]
- Updated dependencies [9038187]
- Updated dependencies [f108e6d]
- Updated dependencies [8847e09]
- Updated dependencies [40eaae7]
- Updated dependencies [45916c9]
- Updated dependencies [b2ce250]
- Updated dependencies [5cb7d7e]
- Updated dependencies [704efef]
- Updated dependencies [78eb352]
- Updated dependencies [2ce2646]
- Updated dependencies [468e0c1]
- Updated dependencies [6106b73]
- Updated dependencies [0373715]
- Updated dependencies [0f920b9]
- Updated dependencies [6bd00d2]
- Updated dependencies [6bd00d2]
- Updated dependencies [b48490e]
- Updated dependencies [b5696b4]
- Updated dependencies [616311c]
- Updated dependencies [ea62933]
- Updated dependencies [256a4b7]
- Updated dependencies [33bc8ae]
- Updated dependencies [293a85b]
- Updated dependencies [022b4e7]
- Updated dependencies [41dc302]
- Updated dependencies [ed4b832]
- Updated dependencies [d463b99]
- Updated dependencies [d9f8f7f]
- Updated dependencies [58f66b9]
- Updated dependencies [30002df]
- Updated dependencies [b065fad]
- Updated dependencies [8c9260f]
- Updated dependencies [b70d9aa]
- Updated dependencies [f6199a8]
- Updated dependencies [79a0d30]
- Updated dependencies [57675a2]
- Updated dependencies [4c31821]
- Updated dependencies [f5e23e2]
- Updated dependencies [6a01718]
- Updated dependencies [a1afbb9]
- Updated dependencies [150f740]
- Updated dependencies [42eb126]
- Updated dependencies [e11a575]
- Updated dependencies [8cf1fd0]
- Updated dependencies [4bf30da]
- Updated dependencies [9f61e06]
- Updated dependencies [cadd6aa]
- Updated dependencies [a5cb4f1]
- Updated dependencies [d36d4ad]
- Updated dependencies [3c1eb63]
- Updated dependencies [d57be87]
- Updated dependencies [2b752f1]
- Updated dependencies [8ef2523]
- Updated dependencies [c0068ed]
- Updated dependencies [fd3ab0a]
- Updated dependencies [7fe019f]
- Updated dependencies [e735425]
- Updated dependencies [1f37085]
- Updated dependencies [534a287]
- Updated dependencies [1aa4dd1]
- Updated dependencies [71d094c]
- Updated dependencies [4363945]
- Updated dependencies [8b16445]
- Updated dependencies [6ee8c61]
- Updated dependencies [b3bd75d]
- Updated dependencies [2f369cd]
- Updated dependencies [9b3c29d]
- Updated dependencies [131f855]
- Updated dependencies [95024e6]
- Updated dependencies [f4b4c8a]
- Updated dependencies [8817483]
- Updated dependencies [45540d5]
- Updated dependencies [db50231]
- Updated dependencies [0e1311d]
- Updated dependencies [8c75f83]
- Updated dependencies [3aa0b42]
- Updated dependencies [1f029a7]
- Updated dependencies [82e6da1]
- Updated dependencies [03533d2]
- Updated dependencies [acfc86c]
- Updated dependencies [18ed2db]
- Updated dependencies [e6a0b72]
- Updated dependencies [39aa3f6]
- Updated dependencies [b6e6545]
- Updated dependencies [ce965cf]
- Updated dependencies [90457e7]
- Updated dependencies [be67d60]
- Updated dependencies [1f30be1]
- Updated dependencies [c6c2426]
- Updated dependencies [dc8479e]
- Updated dependencies [6f9f008]
- Updated dependencies [76e4c2c]
- Updated dependencies [47bc621]
- Updated dependencies [bfe5282]
- Updated dependencies [4d165ac]
- Updated dependencies [22ee4c4]
- Updated dependencies [efbe1a0]
- Updated dependencies [efbe1a0]
- Updated dependencies [d5fa237]
- Updated dependencies [2d1a76b]
- Updated dependencies [467a01f]
- Updated dependencies [3b7219e]
- Updated dependencies [dced781]
- Updated dependencies [c0fb794]
- Updated dependencies [158cc2a]
- Updated dependencies [dc79e38]
- Updated dependencies [3fed8ce]
- Updated dependencies [bafbc68]
- Updated dependencies [0ebb080]
- Updated dependencies [907fdca]
- Updated dependencies [f25414e]
- Updated dependencies [34a30e8]
- Updated dependencies [75d7fb1]
- Updated dependencies [9e1f1f9]
- Updated dependencies [01cbbba]
- Updated dependencies [41106b5]
- Updated dependencies [00205e1]
- Updated dependencies [8aaa69f]
- Updated dependencies [698e8d4]
- Updated dependencies [59630d9]
- Updated dependencies [e43a169]
- Updated dependencies [fe88ecd]
- Updated dependencies [5e85952]
- Updated dependencies [ef4af73]
- Updated dependencies [ae31539]
- Updated dependencies [7e697ff]
- Updated dependencies [96b9350]
- Updated dependencies [d9a232f]
- Updated dependencies [d655caf]
- Updated dependencies [55c4e95]
- Updated dependencies [1cd0e01]
- Updated dependencies [3487ccc]
- Updated dependencies [43fb482]
- Updated dependencies [5d17aa6]
- Updated dependencies [1a2361c]
- Updated dependencies [f65c36f]
- Updated dependencies [785d432]
- Updated dependencies [cc16008]
- Updated dependencies [f2abd47]
- Updated dependencies [cfe3563]
- Updated dependencies [2b3e3eb]
- Updated dependencies [5b7269f]
- Updated dependencies [4fd8db3]
- Updated dependencies [2735ca4]
- Updated dependencies [ca3629f]
- Updated dependencies [da1a01a]
- Updated dependencies [6dd196d]
- Updated dependencies [d834a36]
- Updated dependencies [a74856d]
- Updated dependencies [0cd594b]
- Updated dependencies [8beac67]
- Updated dependencies [8afdcb2]
- Updated dependencies [b96b875]
- Updated dependencies [c62e72a]
- Updated dependencies [aab20c1]
- Updated dependencies [351c22c]
- Updated dependencies [450bfb6]
- Updated dependencies [5defbfe]
- Updated dependencies [f56354c]
- Updated dependencies [e55347d]
- Updated dependencies [5f84ef0]
- Updated dependencies [5f84ef0]
- Updated dependencies [9046e02]
- Updated dependencies [f647430]
- Updated dependencies [36a8700]
- Updated dependencies [69db709]
- Updated dependencies [ff8ef4c]
- Updated dependencies [fdfcc7a]
- Updated dependencies [5a8dbc7]
- Updated dependencies [c924627]
- Updated dependencies [fb94249]
- Updated dependencies [98ba756]
- Updated dependencies [e627eaa]
- Updated dependencies [74e85da]
- Updated dependencies [0243357]
- Updated dependencies [7231dc7]
- Updated dependencies [074a014]
- Updated dependencies [9253be4]
- Updated dependencies [c8223fb]
- Updated dependencies [4ed2092]
- Updated dependencies [3224545]
- Updated dependencies [b287761]
- Updated dependencies [d6e28c0]
- Updated dependencies [8fca8f7]
- Updated dependencies [bf06a50]
- Updated dependencies [26d30d7]
- Updated dependencies [a15b544]
- Updated dependencies [bd09b21]
- Updated dependencies [996bc3b]
- Updated dependencies [489f0ce]
- Updated dependencies [489f0ce]
- Updated dependencies [137ddf3]
- Updated dependencies [551b68e]
- Updated dependencies [3684d18]
- Updated dependencies [f159aaa]
- Updated dependencies [7aa8626]
- Updated dependencies [d9f626b]
- Updated dependencies [1a66fcf]
- Updated dependencies [64b46fe]
- Updated dependencies [3840914]
- Updated dependencies [07ab5bf]
- Updated dependencies [6180c87]
- Updated dependencies [bc41e01]
- Updated dependencies [f00fb1b]
- Updated dependencies [b4acdb7]
- Updated dependencies [c655af8]
- Updated dependencies [93ff5dd]
- Updated dependencies [78c1dac]
- Updated dependencies [f71bb41]
- Updated dependencies [c7dd505]
- Updated dependencies [f487bfc]
- Updated dependencies [bddd515]
- Updated dependencies [9a901a3]
- Updated dependencies [016ec88]
- Updated dependencies [1934918]
- Updated dependencies [99992dd]
- Updated dependencies [d5a3ad3]
- Updated dependencies [8b95df4]
- Updated dependencies [01559b8]
- Updated dependencies [09bf7de]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
- Updated dependencies [aad7d2f]
- Updated dependencies [4f6fb53]
- Updated dependencies [4b23a46]
- Updated dependencies [7d4fcb6]
- Updated dependencies [4c928f5]
- Updated dependencies [171cf6d]
- Updated dependencies [f75466c]
- Updated dependencies [7ac0479]
- Updated dependencies [ff04ad8]
- Updated dependencies [9526041]
- Updated dependencies [36b216b]
- Updated dependencies [84aabea]
- Updated dependencies [b96d492]
- Updated dependencies [ed95466]
- Updated dependencies [0561e60]
- Updated dependencies [45f0f81]
- Updated dependencies [fa4cb68]
- Updated dependencies [036a9fb]
- Updated dependencies [91d88ec]
- Updated dependencies [fb71296]
- Updated dependencies [aac03d9]
- Updated dependencies [f714b0a]
- Updated dependencies [ba8e993]
- Updated dependencies [9bff554]
- Updated dependencies [1368536]
- Updated dependencies [f97a2d9]
- Updated dependencies [577a4ff]
- Updated dependencies [02498c9]
- Updated dependencies [7aab601]
- Updated dependencies [5c5f382]
- Updated dependencies [d51079c]
- Updated dependencies [121640b]
- Updated dependencies [2830f31]
- Updated dependencies [c419609]
- Updated dependencies [b74db27]
- Updated dependencies [e34723f]
- Updated dependencies [9052363]
- Updated dependencies [eeb6cc1]
- Updated dependencies [b6fc890]
- Updated dependencies [38c528e]
- Updated dependencies [1ce6e0f]
- Updated dependencies [88282a7]
- Updated dependencies [ac9622e]
- Updated dependencies [d074c28]
- Updated dependencies [e267b96]
- Updated dependencies [146d190]
- Updated dependencies [e40f2df]
- Updated dependencies [225e179]
- Updated dependencies [be75078]
- Updated dependencies [9009270]
- Updated dependencies [de141e3]
- Updated dependencies [0bc0774]
- Updated dependencies [e765a09]
- Updated dependencies [1e474e3]
- Updated dependencies [4caa238]
- Updated dependencies [327ef0f]
- Updated dependencies [7575116]
- Updated dependencies [0763bf6]
- Updated dependencies [2b11a71]
- Updated dependencies [3dee601]
- Updated dependencies [8080763]
- Updated dependencies [eefda1a]
- Updated dependencies [3191e00]
- Updated dependencies [de6d893]
- Updated dependencies [c147fc2]
- Updated dependencies [c6e709e]
- Updated dependencies [5192297]
- Updated dependencies [326453e]
- Updated dependencies [c8794cf]
- Updated dependencies [6d6f86b]
- Updated dependencies [a95cb06]
- Updated dependencies [f1d1f6c]
- Updated dependencies [b3a5554]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [cc28407]
- Updated dependencies [8420864]
- Updated dependencies [36f0c6a]
- Updated dependencies [0115280]
- Updated dependencies [0208b68]
- Updated dependencies [3c1b8c7]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [d8a2f0d]
- Updated dependencies [cac0f1a]
- Updated dependencies [137cc36]
- Updated dependencies [81d404d]
- Updated dependencies [7d82b2d]
- Updated dependencies [3c18783]
- Updated dependencies [067349b]
- Updated dependencies [cbf40f8]
- Updated dependencies [4462b4d]
- Updated dependencies [724753d]
- Updated dependencies [c5758b0]
- Updated dependencies [74216b6]
- Updated dependencies [e336a33]
- Updated dependencies [e336a33]
- Updated dependencies [1a17e96]
- Updated dependencies [3452dec]
- Updated dependencies [e47da23]
- Updated dependencies [f0f729e]
- Updated dependencies [35929be]
- Updated dependencies [1af8253]
- Updated dependencies [1af8253]
- Updated dependencies [79aa1b4]
- Updated dependencies [295d806]
- Updated dependencies [23e94a0]
- Updated dependencies [be0c0a2]
- Updated dependencies [2166743]
- Updated dependencies [5694bf5]
- Updated dependencies [ada6a42]
- Updated dependencies [2ddd2e0]
- Updated dependencies [0f9b565]
- Updated dependencies [c54d60c]
- Updated dependencies [101adaf]
- Updated dependencies [64ce235]
- Updated dependencies [67c49d7]
- Updated dependencies [603e1bc]
- Updated dependencies [6219588]
- Updated dependencies [36f9477]
- Updated dependencies [6cec006]
- Updated dependencies [34890e0]
- Updated dependencies [2ca09de]
- Updated dependencies [af90f30]
- Updated dependencies [245afc1]
- Updated dependencies [ee9ad83]
- Updated dependencies [7e9f25b]
- Updated dependencies [6b58d7e]
- Updated dependencies [070e879]
- Updated dependencies [a888c5c]
- Updated dependencies [ade13d3]
- Updated dependencies [9ae8291]
- Updated dependencies [a2cb3aa]
- Updated dependencies [4f1de9f]
- Updated dependencies [fe9f59f]
- Updated dependencies [8c77203]
- Updated dependencies [386891e]
- Updated dependencies [b9e808f]
- Updated dependencies [9891065]
- Updated dependencies [ca1ddc3]
- Updated dependencies [870ce55]
- Updated dependencies [c54a23d]
- Updated dependencies [28a1527]
- Updated dependencies [ae9c134]
- Updated dependencies [b811f6a]
- Updated dependencies [9af0766]
- Updated dependencies [fd63747]
- Updated dependencies [1ff2c7f]
- Updated dependencies [2dfb780]
- Updated dependencies [b4f6971]
- Updated dependencies [c249611]
- Updated dependencies [25ee507]
- Updated dependencies [4c30b9c]
- Updated dependencies [61d15d8]
- Updated dependencies [0b23b2a]
- Updated dependencies [64c426a]
- Updated dependencies [fc45328]
- Updated dependencies [04c35f0]
- Updated dependencies [a596c03]
- Updated dependencies [ccaee99]
- Updated dependencies [d4b14a8]
- Updated dependencies [8e3d4a5]
- Updated dependencies [8004529]
- Updated dependencies [152b53c]
- Updated dependencies [3a83b53]
- Updated dependencies [4db1992]
- Updated dependencies [9df85e1]
- Updated dependencies [4079b06]
- Updated dependencies [e003ebb]
- Updated dependencies [2d04cd2]
- Updated dependencies [0f7389c]
- Updated dependencies [4a1e9cc]
- Updated dependencies [6739719]
- Updated dependencies [b58beb8]
- Updated dependencies [5d4f2aa]
- Updated dependencies [9dbcc1f]
- Updated dependencies [04127cc]
- Updated dependencies [cae2179]
- Updated dependencies [e1146e8]
- Updated dependencies [474c030]
- Updated dependencies [19f9053]
- Updated dependencies [133f75a]
- Updated dependencies [f4cd4ec]
- Updated dependencies [b3d2f4b]
- Updated dependencies [d0fbe11]
- Updated dependencies [70981e6]
- Updated dependencies [85c7374]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [614e831]
- Updated dependencies [fcb2122]
- Updated dependencies [bca2a51]
- Updated dependencies [767f110]
- Updated dependencies [adab62a]
- Updated dependencies [42e1211]
- Updated dependencies [18cdcb2]
- Updated dependencies [cd6618e]
- Updated dependencies [c86d3c9]
- Updated dependencies [c1e08fe]
- Updated dependencies [983abd9]
- Updated dependencies [669a8aa]
- Updated dependencies [7193160]
- Updated dependencies [065d955]
- Updated dependencies [6aa658a]
- Updated dependencies [8941669]
- Updated dependencies [3631d11]
- Updated dependencies [cbf6956]
- Updated dependencies [904dab2]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [ea757ff]
- Updated dependencies [e1dac19]
- Updated dependencies [83ffaaa]
- Updated dependencies [24bc259]
- Updated dependencies [56baf78]
- Updated dependencies [e542831]
- Updated dependencies [3299873]
- Updated dependencies [7d13a33]
- Updated dependencies [136eba4]
- Updated dependencies [4cd48e2]
- Updated dependencies [72d7db0]
- Updated dependencies [d0da880]
- Updated dependencies [7b2bb66]
- Updated dependencies [30dcd8a]
- Updated dependencies [c92b887]
- Updated dependencies [bb47215]
- Updated dependencies [2ff26aa]
- Updated dependencies [e06d04f]
- Updated dependencies [2fc3fce]
- Updated dependencies [a58fe66]
- Updated dependencies [44a030b]
- Updated dependencies [33bad96]
- Updated dependencies [43a51b5]
- Updated dependencies [c8c76f8]
- Updated dependencies [a794e32]
- Updated dependencies [e669735]
- Updated dependencies [99c0b22]
- Updated dependencies [21510bb]
- Updated dependencies [d7c0389]
- Updated dependencies [8304b08]
- Updated dependencies [6dd2ca5]
- Updated dependencies [917f024]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [5210acf]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [eb92a48]
- Updated dependencies [bdbaf80]
- Updated dependencies [a7293f7]
- Updated dependencies [6ffe37e]
- Updated dependencies [545161b]
- Updated dependencies [1f3e6fd]
- Updated dependencies [59e6463]
- Updated dependencies [bb67b98]
- Updated dependencies [cad764d]
- Updated dependencies [63a470a]
- Updated dependencies [4851668]
- Updated dependencies [adb2b89]
  - @objectstack/objectql@18.4.0
  - @objectstack/service-analytics@18.4.0
  - @objectstack/spec@18.4.0
  - @objectstack/runtime@18.4.0
  - @objectstack/plugin-auth@18.4.0
  - @objectstack/platform-objects@18.4.0
  - @objectstack/core@18.4.0
  - @objectstack/plugin-security@18.4.0
  - @objectstack/service-push@18.4.0
  - @objectstack/service-messaging@18.4.0
  - @objectstack/rest@18.4.0
  - @objectstack/metadata@18.4.0
  - @objectstack/service-automation@18.4.0
  - @objectstack/service-datasource@18.4.0
  - @objectstack/plugin-approvals@18.4.0
  - @objectstack/plugin-sharing@18.4.0
  - @objectstack/plugin-email@18.4.0
  - @objectstack/mcp@18.4.0
  - @objectstack/plugin-audit@18.4.0
  - @objectstack/service-queue@18.4.0
  - @objectstack/service-settings@18.4.0
  - @objectstack/trigger-api@18.4.0
  - @objectstack/trigger-record-change@18.4.0
  - @objectstack/service-storage@18.4.0
  - @objectstack/plugin-hono-server@18.4.0
  - @objectstack/plugin-webhooks@18.4.0
  - @objectstack/service-mailbox@18.4.0
  - @objectstack/service-realtime@18.4.0
  - @objectstack/service-sms@18.4.0
  - @objectstack/types@18.4.0
  - @objectstack/trigger-schedule@18.4.0
  - @objectstack/service-package@18.4.0
  - @objectstack/service-cache@18.4.0
  - @objectstack/service-job@18.4.0
  - @objectstack/plugin-pinyin-search@18.4.0

## 18.3.0

### Patch Changes

- d08b859: docs(verify): the `BootOptions.multiTenant: 'posture-only'` doc comment says what the stand-in walls and what it does not
  
  Clause-②: no
  Metadata-protocol: none
  
  Doc comments only; no behaviour changes. The `multiTenant` doc comment said a `'posture-only'` boot stamps no `organization_id`, scopes no query, and that a cross-organization fixture booted this way "would assert nothing". Since ADR-0131 (D8, D11) the organization wall keys on the posture in force, so that was the opposite of what the code does:
  
  - **Insert.** The engine lands a write in the caller's active organization, and the SQL driver stamps an absent `organization_id` from it.
  - **Read.** Layer 0 and the driver scope project one verdict, which walls under `isolated` (`organization_id = active org`) and `group` (`IN accessible_org_ids`).
  
  The comment now says a cross-organization fixture can boot this way, as long as it measures the wall: the other organization's row is hidden, its own row is served, and the stamp is checked. It also names what the stand-in does not give a fixture, for which `multiTenant: true` with `@objectstack/organizations` is still needed: the default-organization bootstrap, per-organization seed replay, the walled membership-policy gate, and the deployment declarations on the `org-scoping` service. It notes that `databaseDriver: 'memory'` refuses a walled posture. The `orgContext` comment no longer says `multiTenant: true` is the only cross-organization proof.
- Updated dependencies [ce12ad2]
- Updated dependencies [2282aa8]
- Updated dependencies [ea025d3]
- Updated dependencies [af1e1e0]
- Updated dependencies [2f21b48]
- Updated dependencies [0ea90c7]
- Updated dependencies [dbf7e04]
- Updated dependencies [a9f654e]
- Updated dependencies [b49b752]
- Updated dependencies [d8a9cc5]
- Updated dependencies [b53d9f3]
- Updated dependencies [8eeb3b3]
- Updated dependencies [4f05de4]
- Updated dependencies [95f818d]
- Updated dependencies [b3f7344]
- Updated dependencies [d90657b]
- Updated dependencies [ff26bc4]
- Updated dependencies [21a13f1]
- Updated dependencies [c68869c]
- Updated dependencies [162f668]
- Updated dependencies [43714ca]
- Updated dependencies [c3fb185]
- Updated dependencies [63e3873]
- Updated dependencies [9bf6598]
- Updated dependencies [f515124]
- Updated dependencies [a98693d]
- Updated dependencies [8c0306f]
- Updated dependencies [a3009cb]
- Updated dependencies [416d9dd]
- Updated dependencies [d9bf777]
- Updated dependencies [898703f]
- Updated dependencies [179598e]
- Updated dependencies [bb91ae8]
- Updated dependencies [fb91e97]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [f9f27a0]
- Updated dependencies [f9f27a0]
- Updated dependencies [6328a07]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [416a760]
- Updated dependencies [76a1275]
- Updated dependencies [13e85be]
- Updated dependencies [13dc413]
- Updated dependencies [eab4bba]
- Updated dependencies [cb8988e]
- Updated dependencies [e744244]
- Updated dependencies [6279efe]
- Updated dependencies [e438a55]
- Updated dependencies [2205863]
- Updated dependencies [2205863]
- Updated dependencies [dabe771]
- Updated dependencies [dabe771]
- Updated dependencies [9fab076]
- Updated dependencies [1f1eda4]
- Updated dependencies [74801d1]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [ef7067f]
- Updated dependencies [031d97a]
- Updated dependencies [0c47e87]
- Updated dependencies [7064615]
- Updated dependencies [e01edb2]
- Updated dependencies [7e9f814]
- Updated dependencies [da46b2a]
- Updated dependencies [479ad08]
- Updated dependencies [4f93696]
- Updated dependencies [f79fa74]
- Updated dependencies [b358e79]
- Updated dependencies [5374967]
- Updated dependencies [8a218fc]
- Updated dependencies [96e7a43]
- Updated dependencies [31a6ca7]
- Updated dependencies [1539aad]
- Updated dependencies [cdd9f0a]
- Updated dependencies [3fe9d25]
- Updated dependencies [2ecf6a7]
- Updated dependencies [b29a88c]
- Updated dependencies [fbe344b]
- Updated dependencies [354dfcd]
- Updated dependencies [1d7816d]
- Updated dependencies [d887aa9]
- Updated dependencies [2a40f98]
- Updated dependencies [39fd5fb]
- Updated dependencies [e1ab32e]
- Updated dependencies [5aad4e0]
- Updated dependencies [b2b3124]
- Updated dependencies [5bd3d2f]
- Updated dependencies [14ab711]
- Updated dependencies [67cf0b1]
- Updated dependencies [e46e25c]
- Updated dependencies [81b4599]
- Updated dependencies [c13ef04]
- Updated dependencies [6eaf404]
- Updated dependencies [c13ef04]
- Updated dependencies [79ed6f7]
- Updated dependencies [40320f1]
- Updated dependencies [40320f1]
- Updated dependencies [0eb2d21]
- Updated dependencies [49d652e]
- Updated dependencies [045cfa4]
- Updated dependencies [685d9f3]
- Updated dependencies [0fb0dda]
- Updated dependencies [693a729]
- Updated dependencies [9fa70b4]
- Updated dependencies [e3470ed]
- Updated dependencies [9ac5ae5]
- Updated dependencies [58d4ee6]
- Updated dependencies [c082af6]
- Updated dependencies [6dbff8e]
- Updated dependencies [c63ce2a]
- Updated dependencies [12b5aec]
- Updated dependencies [8b1740a]
- Updated dependencies [b88519e]
- Updated dependencies [e5b5c5b]
- Updated dependencies [a315560]
- Updated dependencies [835b2d1]
- Updated dependencies [d4ff1a0]
- Updated dependencies [10f27b6]
- Updated dependencies [10f27b6]
- Updated dependencies [fe9e856]
- Updated dependencies [d4ff1a0]
- Updated dependencies [ae16687]
- Updated dependencies [efdf11a]
- Updated dependencies [2655ebd]
- Updated dependencies [14e9685]
- Updated dependencies [0cd578f]
- Updated dependencies [a33fce2]
- Updated dependencies [ee9a8d6]
- Updated dependencies [385aa12]
- Updated dependencies [5b5cff1]
- Updated dependencies [79d5dac]
- Updated dependencies [8bb2c31]
- Updated dependencies [8bb2c31]
- Updated dependencies [8bb2c31]
- Updated dependencies [8d79bbd]
- Updated dependencies [b8f4acc]
- Updated dependencies [4145210]
- Updated dependencies [194e66c]
- Updated dependencies [57c51aa]
- Updated dependencies [3604371]
- Updated dependencies [1ed3360]
- Updated dependencies [a8ec04d]
- Updated dependencies [73b7270]
- Updated dependencies [6762dd9]
- Updated dependencies [6762dd9]
- Updated dependencies [291bf44]
- Updated dependencies [556f323]
- Updated dependencies [b445807]
- Updated dependencies [b445807]
- Updated dependencies [6abcb72]
- Updated dependencies [7735d1d]
- Updated dependencies [7735d1d]
- Updated dependencies [7735d1d]
- Updated dependencies [0c8c27e]
- Updated dependencies [7739573]
- Updated dependencies [99aeee6]
- Updated dependencies [bc4c963]
- Updated dependencies [86edcaf]
- Updated dependencies [ad3a640]
- Updated dependencies [a0cc51f]
- Updated dependencies [da7bcc8]
- Updated dependencies [8d66cbe]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [a1d8bf6]
- Updated dependencies [4fa4f2c]
- Updated dependencies [2dc69d7]
- Updated dependencies [a0413fc]
- Updated dependencies [76b4ae4]
- Updated dependencies [76b4ae4]
- Updated dependencies [e5c5035]
- Updated dependencies [85663a5]
- Updated dependencies [33ab543]
- Updated dependencies [21e5979]
- Updated dependencies [f57eddc]
- Updated dependencies [a2f434d]
- Updated dependencies [eac6d96]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [a3014cb]
- Updated dependencies [ca64f6f]
- Updated dependencies [fbb8bec]
- Updated dependencies [f557d90]
- Updated dependencies [b8b3208]
- Updated dependencies [aad9ad5]
- Updated dependencies [86f2afe]
- Updated dependencies [e29a1b1]
- Updated dependencies [72c0152]
- Updated dependencies [524befb]
- Updated dependencies [81d00a4]
- Updated dependencies [b2b4972]
- Updated dependencies [e0aed00]
- Updated dependencies [481ade6]
- Updated dependencies [a75ddba]
- Updated dependencies [e270dab]
- Updated dependencies [af52253]
- Updated dependencies [875d007]
- Updated dependencies [f40b777]
- Updated dependencies [72b08ee]
- Updated dependencies [bf658d1]
- Updated dependencies [3702be4]
- Updated dependencies [ca167f6]
- Updated dependencies [4a5396b]
- Updated dependencies [a3d24c9]
- Updated dependencies [6dc06b2]
- Updated dependencies [a7de844]
- Updated dependencies [ecd944f]
- Updated dependencies [9d29223]
- Updated dependencies [7538f27]
- Updated dependencies [21c4bdd]
- Updated dependencies [2c683cf]
- Updated dependencies [79d78b4]
- Updated dependencies [04141a6]
- Updated dependencies [2efd903]
- Updated dependencies [86c9d53]
- Updated dependencies [bfdaba4]
- Updated dependencies [a7c2595]
- Updated dependencies [8441a01]
- Updated dependencies [db44327]
- Updated dependencies [0027c4a]
- Updated dependencies [9cd54fa]
- Updated dependencies [684f2f6]
- Updated dependencies [64599ec]
- Updated dependencies [869fa76]
- Updated dependencies [dd9921e]
- Updated dependencies [2fc3861]
- Updated dependencies [d5151a7]
- Updated dependencies [bc496bf]
- Updated dependencies [01eab23]
- Updated dependencies [74aae1e]
- Updated dependencies [2b4b970]
- Updated dependencies [47c3e12]
- Updated dependencies [e063a87]
- Updated dependencies [ca54eac]
- Updated dependencies [6d9419b]
- Updated dependencies [03cc871]
- Updated dependencies [7811c3f]
- Updated dependencies [755e285]
- Updated dependencies [92493e3]
- Updated dependencies [8f25cee]
- Updated dependencies [07585bf]
- Updated dependencies [fdf844c]
- Updated dependencies [6a648ac]
- Updated dependencies [9cbe507]
- Updated dependencies [2695de7]
- Updated dependencies [e8cdf4e]
- Updated dependencies [0a4b0fb]
- Updated dependencies [b373263]
- Updated dependencies [e320e36]
- Updated dependencies [d8de26d]
- Updated dependencies [d3b0a40]
- Updated dependencies [ed8b237]
- Updated dependencies [3e039e0]
- Updated dependencies [b13a1ed]
- Updated dependencies [f5e6709]
- Updated dependencies [2a3dec2]
- Updated dependencies [7e1089e]
- Updated dependencies [a68430a]
- Updated dependencies [6da8c3c]
- Updated dependencies [1ea3fe9]
- Updated dependencies [3e0fd7a]
- Updated dependencies [3e0fd7a]
- Updated dependencies [f552fa8]
- Updated dependencies [5448585]
- Updated dependencies [8cb8c7f]
- Updated dependencies [0bf7aaf]
- Updated dependencies [b339465]
- Updated dependencies [8ec00cf]
- Updated dependencies [5954705]
- Updated dependencies [dc4755c]
- Updated dependencies [0a52b7d]
- Updated dependencies [bacb3e6]
- Updated dependencies [4793aa4]
- Updated dependencies [be16c6a]
- Updated dependencies [119931d]
- Updated dependencies [95f545e]
- Updated dependencies [5f6dc96]
- Updated dependencies [f3d2845]
- Updated dependencies [3a054cb]
- Updated dependencies [c4390f7]
- Updated dependencies [f934a41]
- Updated dependencies [00c9a0b]
- Updated dependencies [b6db369]
- Updated dependencies [0c64014]
- Updated dependencies [a7bdac4]
- Updated dependencies [c3842ac]
- Updated dependencies [916531a]
- Updated dependencies [d85ff19]
- Updated dependencies [7e3822c]
- Updated dependencies [50015d8]
- Updated dependencies [645534d]
- Updated dependencies [3cc45cc]
- Updated dependencies [3cc45cc]
- Updated dependencies [3a2f4c0]
- Updated dependencies [d6c0a75]
- Updated dependencies [5b7dbb8]
- Updated dependencies [8d36669]
- Updated dependencies [066ff51]
- Updated dependencies [ec7e15a]
- Updated dependencies [e26cf9a]
- Updated dependencies [6e0b16a]
- Updated dependencies [cc5586d]
- Updated dependencies [7c3cc88]
- Updated dependencies [9b1dc99]
- Updated dependencies [f3fe660]
- Updated dependencies [b59bf60]
- Updated dependencies [3739d8d]
- Updated dependencies [ba4ecf1]
- Updated dependencies [f4a8eed]
- Updated dependencies [8f36f6b]
- Updated dependencies [80a9f99]
- Updated dependencies [5f31470]
- Updated dependencies [d70e94a]
- Updated dependencies [c48cd2c]
- Updated dependencies [11a7f96]
- Updated dependencies [ae64120]
- Updated dependencies [96367f1]
- Updated dependencies [139bc18]
- Updated dependencies [b357250]
- Updated dependencies [75c2658]
- Updated dependencies [86c6955]
- Updated dependencies [35f2055]
- Updated dependencies [fb4e0bb]
- Updated dependencies [57faf5d]
- Updated dependencies [57faf5d]
- Updated dependencies [cbb6df1]
- Updated dependencies [50646f0]
- Updated dependencies [f9a1363]
- Updated dependencies [7d846b5]
- Updated dependencies [fc5d509]
- Updated dependencies [71de060]
- Updated dependencies [1e01924]
- Updated dependencies [2c0a97b]
- Updated dependencies [7abe151]
- Updated dependencies [6fd87b7]
- Updated dependencies [d359857]
- Updated dependencies [8882857]
- Updated dependencies [2db3281]
- Updated dependencies [3238750]
- Updated dependencies [df34d37]
- Updated dependencies [f23e051]
- Updated dependencies [bed8306]
- Updated dependencies [35ffb77]
- Updated dependencies [04c8930]
- Updated dependencies [8a33dff]
- Updated dependencies [776c1d8]
- Updated dependencies [001c04b]
- Updated dependencies [a426d36]
- Updated dependencies [d35db2c]
- Updated dependencies [4159c70]
- Updated dependencies [9633fff]
- Updated dependencies [8ce974c]
- Updated dependencies [2d3aa8c]
- Updated dependencies [85a1b9d]
- Updated dependencies [361ea24]
- Updated dependencies [744ad0a]
- Updated dependencies [898e439]
- Updated dependencies [890c2a6]
- Updated dependencies [ea1751b]
- Updated dependencies [3fd4d6b]
- Updated dependencies [6212fdc]
- Updated dependencies [a00f335]
- Updated dependencies [700ec85]
- Updated dependencies [f64724a]
- Updated dependencies [a2e7556]
- Updated dependencies [00a350f]
- Updated dependencies [1c61f48]
- Updated dependencies [8bceb6a]
- Updated dependencies [125ad06]
- Updated dependencies [a0f8654]
- Updated dependencies [f048e42]
- Updated dependencies [28c274f]
- Updated dependencies [d925ac7]
- Updated dependencies [8771726]
- Updated dependencies [ef0f6a1]
- Updated dependencies [4a7b99f]
- Updated dependencies [9eaa209]
- Updated dependencies [cd065d3]
- Updated dependencies [2c0a97b]
- Updated dependencies [e2d0dab]
- Updated dependencies [d3fdd46]
- Updated dependencies [9b4d193]
- Updated dependencies [a727ba2]
- Updated dependencies [aa46d14]
- Updated dependencies [ba0084e]
- Updated dependencies [cf6c8c9]
- Updated dependencies [a8d2fd7]
- Updated dependencies [462935d]
- Updated dependencies [0ecc2c4]
- Updated dependencies [1e346e9]
- Updated dependencies [eeec88d]
- Updated dependencies [d6e0967]
- Updated dependencies [519089e]
- Updated dependencies [3ee6af4]
- Updated dependencies [58cb05d]
- Updated dependencies [16e7a80]
- Updated dependencies [8e87403]
- Updated dependencies [93c0a63]
- Updated dependencies [044d201]
- Updated dependencies [12333ba]
- Updated dependencies [5e706e7]
- Updated dependencies [e7a6cc7]
- Updated dependencies [3944d2e]
- Updated dependencies [4d278c9]
- Updated dependencies [76bf6c5]
- Updated dependencies [1a95c74]
- Updated dependencies [d2c4874]
- Updated dependencies [d2c4874]
- Updated dependencies [0c03ce2]
- Updated dependencies [d94dd3a]
- Updated dependencies [f3f7b62]
- Updated dependencies [f3d84b3]
- Updated dependencies [20dcc07]
- Updated dependencies [c01690e]
- Updated dependencies [5114b0e]
- Updated dependencies [6e11a92]
- Updated dependencies [e62dcc5]
- Updated dependencies [0c1829a]
- Updated dependencies [bc02a77]
- Updated dependencies [0aaad18]
- Updated dependencies [67103cc]
- Updated dependencies [6b9c1ca]
- Updated dependencies [15e8311]
- Updated dependencies [36fa4ff]
- Updated dependencies [819b101]
- Updated dependencies [c594e1c]
- Updated dependencies [28ef35e]
- Updated dependencies [e170d42]
- Updated dependencies [e170d42]
- Updated dependencies [dd6349e]
- Updated dependencies [f5a400a]
- Updated dependencies [7b293c4]
- Updated dependencies [3fb74b6]
- Updated dependencies [0c6b7b8]
- Updated dependencies [d3175d5]
- Updated dependencies [86fb645]
- Updated dependencies [c16040d]
- Updated dependencies [1617b7f]
- Updated dependencies [6cbdef1]
- Updated dependencies [92a1638]
- Updated dependencies [b399cb8]
- Updated dependencies [a9782b3]
- Updated dependencies [a96bf3c]
- Updated dependencies [899782b]
- Updated dependencies [2587485]
- Updated dependencies [1c5b177]
- Updated dependencies [60d8522]
- Updated dependencies [fc28644]
- Updated dependencies [8f294e0]
- Updated dependencies [8196881]
- Updated dependencies [8d208a4]
- Updated dependencies [5493b88]
- Updated dependencies [663b7c0]
- Updated dependencies [c708de6]
- Updated dependencies [50df124]
- Updated dependencies [52de5a5]
- Updated dependencies [3cb8553]
- Updated dependencies [c5ac1b6]
- Updated dependencies [b95a856]
- Updated dependencies [70943dd]
- Updated dependencies [92b7bbd]
- Updated dependencies [2081a5e]
- Updated dependencies [7e60dc2]
- Updated dependencies [fa59f78]
- Updated dependencies [892eb66]
- Updated dependencies [2cba2eb]
- Updated dependencies [4a49ad7]
- Updated dependencies [bf03ebb]
- Updated dependencies [2c3574c]
- Updated dependencies [581d294]
- Updated dependencies [1335c6b]
- Updated dependencies [97680bb]
- Updated dependencies [3b920f6]
- Updated dependencies [4748bac]
- Updated dependencies [5d7cfe6]
- Updated dependencies [bdb19ca]
- Updated dependencies [0b99747]
- Updated dependencies [5e1b9b0]
- Updated dependencies [153869d]
- Updated dependencies [07450b5]
- Updated dependencies [d8c611d]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [2ac698b]
- Updated dependencies [62b3ec3]
- Updated dependencies [d0df873]
- Updated dependencies [462b4f9]
- Updated dependencies [e0dc077]
- Updated dependencies [9a0c622]
- Updated dependencies [138dacf]
- Updated dependencies [7f4258f]
- Updated dependencies [1ac1c24]
- Updated dependencies [97ca257]
- Updated dependencies [104cd1a]
- Updated dependencies [f1d795b]
- Updated dependencies [b3d1415]
- Updated dependencies [dedc350]
- Updated dependencies [0a41075]
- Updated dependencies [d659c1d]
- Updated dependencies [078e581]
- Updated dependencies [18e4ac1]
- Updated dependencies [d9885f5]
- Updated dependencies [de68479]
- Updated dependencies [31670f5]
- Updated dependencies [af8448f]
- Updated dependencies [51058ef]
- Updated dependencies [c470581]
- Updated dependencies [4df6292]
- Updated dependencies [f125ce4]
- Updated dependencies [2af0ae2]
- Updated dependencies [93153f0]
- Updated dependencies [0c0d3b6]
- Updated dependencies [b16ee8b]
- Updated dependencies [86d0a8c]
- Updated dependencies [d089dac]
- Updated dependencies [3557366]
- Updated dependencies [29c70ca]
- Updated dependencies [b5e7ba5]
- Updated dependencies [f6a04e3]
- Updated dependencies [38a278b]
- Updated dependencies [5f7d554]
- Updated dependencies [bb82da1]
- Updated dependencies [85ea12f]
- Updated dependencies [dfbe34d]
- Updated dependencies [c347d22]
- Updated dependencies [5556455]
- Updated dependencies [5d3f82b]
- Updated dependencies [85f7a0d]
- Updated dependencies [344a16d]
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [e66e309]
- Updated dependencies [73c2439]
- Updated dependencies [4138ce8]
- Updated dependencies [dbb7ea8]
- Updated dependencies [3ff32c4]
- Updated dependencies [391216f]
- Updated dependencies [1b22286]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [5cdaf9a]
- Updated dependencies [20f052d]
- Updated dependencies [fa5e863]
- Updated dependencies [a2fcede]
- Updated dependencies [4522c3e]
- Updated dependencies [4771869]
- Updated dependencies [239e3a8]
- Updated dependencies [ac4715a]
- Updated dependencies [9467a1b]
- Updated dependencies [e7d3ada]
- Updated dependencies [9e6df40]
- Updated dependencies [40eab63]
- Updated dependencies [08610a9]
- Updated dependencies [8b65633]
- Updated dependencies [c268b72]
- Updated dependencies [04e0c2c]
- Updated dependencies [e832ddb]
- Updated dependencies [d68d129]
- Updated dependencies [fe5ed7c]
- Updated dependencies [bd68248]
- Updated dependencies [f72bc9e]
- Updated dependencies [a20dcae]
- Updated dependencies [3291213]
- Updated dependencies [5d46f43]
- Updated dependencies [c9aaee9]
- Updated dependencies [3d6f230]
- Updated dependencies [186a83a]
- Updated dependencies [02bceb7]
- Updated dependencies [7eb0b19]
- Updated dependencies [8e6ab05]
- Updated dependencies [e756782]
- Updated dependencies [8209a2f]
- Updated dependencies [aee9c47]
- Updated dependencies [2789ba7]
- Updated dependencies [a922779]
- Updated dependencies [0e75081]
- Updated dependencies [45b4922]
- Updated dependencies [399df5b]
- Updated dependencies [31204d1]
- Updated dependencies [2c881fb]
- Updated dependencies [1bdf674]
- Updated dependencies [03797bd]
- Updated dependencies [4b8cbe2]
- Updated dependencies [de708b3]
- Updated dependencies [5f99582]
- Updated dependencies [63f962f]
- Updated dependencies [df8d020]
- Updated dependencies [f966f01]
- Updated dependencies [6f09464]
- Updated dependencies [772b356]
- Updated dependencies [4008e62]
- Updated dependencies [b64bb72]
- Updated dependencies [b861525]
- Updated dependencies [6903c93]
- Updated dependencies [c779611]
- Updated dependencies [4b06a54]
- Updated dependencies [107be28]
- Updated dependencies [ebbb5b8]
- Updated dependencies [9bdfe37]
- Updated dependencies [a81b7cb]
- Updated dependencies [eeb3117]
- Updated dependencies [c9c6828]
- Updated dependencies [dbe2a93]
- Updated dependencies [a5fcd06]
- Updated dependencies [56076fd]
- Updated dependencies [fdb9a07]
- Updated dependencies [57958aa]
- Updated dependencies [b391feb]
- Updated dependencies [81cd9eb]
- Updated dependencies [59775a0]
- Updated dependencies [2da42e7]
- Updated dependencies [744211f]
- Updated dependencies [87956dc]
- Updated dependencies [3482f3d]
- Updated dependencies [e0187d0]
- Updated dependencies [fc55892]
- Updated dependencies [3ff7fb7]
- Updated dependencies [fd43dc2]
- Updated dependencies [a6a369e]
- Updated dependencies [2ea6042]
- Updated dependencies [601832b]
- Updated dependencies [5c4e752]
- Updated dependencies [85ea224]
- Updated dependencies [33ee9aa]
- Updated dependencies [c9636f1]
- Updated dependencies [4ab2e7e]
- Updated dependencies [4898162]
- Updated dependencies [589049b]
- Updated dependencies [d0f308c]
- Updated dependencies [a565019]
- Updated dependencies [2b15e30]
- Updated dependencies [4dc41e6]
- Updated dependencies [eb05ea2]
- Updated dependencies [42ff86f]
- Updated dependencies [55a4898]
- Updated dependencies [f87239a]
- Updated dependencies [dde5df4]
- Updated dependencies [2ae8c89]
- Updated dependencies [a4daa85]
- Updated dependencies [b64980a]
- Updated dependencies [bbb98c4]
- Updated dependencies [1bb9536]
- Updated dependencies [2bf71ce]
- Updated dependencies [c1af99c]
- Updated dependencies [5afe7d7]
- Updated dependencies [2bfdc42]
- Updated dependencies [2a1be29]
- Updated dependencies [1fd68ea]
- Updated dependencies [6f35b74]
- Updated dependencies [99a6a78]
- Updated dependencies [6d1c659]
- Updated dependencies [1a8ba3f]
- Updated dependencies [1a8ba3f]
- Updated dependencies [3ac22c9]
- Updated dependencies [ceef714]
- Updated dependencies [54c2496]
- Updated dependencies [b388cfe]
- Updated dependencies [64646ae]
- Updated dependencies [6bc7643]
- Updated dependencies [04b1402]
- Updated dependencies [1a42b37]
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [79bf748]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [6cc5374]
- Updated dependencies [b48eeb1]
- Updated dependencies [f1c1ca5]
- Updated dependencies [3a856f6]
- Updated dependencies [909c8c9]
- Updated dependencies [e2772b4]
- Updated dependencies [790d9cf]
- Updated dependencies [cfd237f]
- Updated dependencies [ac9c2f0]
- Updated dependencies [0b740c6]
  - @objectstack/platform-objects@18.3.0
  - @objectstack/trigger-schedule@18.3.0
  - @objectstack/service-automation@18.3.0
  - @objectstack/service-job@18.3.0
  - @objectstack/spec@18.3.0
  - @objectstack/objectql@18.3.0
  - @objectstack/core@18.3.0
  - @objectstack/metadata@18.3.0
  - @objectstack/plugin-security@18.3.0
  - @objectstack/plugin-sharing@18.3.0
  - @objectstack/plugin-approvals@18.3.0
  - @objectstack/runtime@18.3.0
  - @objectstack/rest@18.3.0
  - @objectstack/plugin-audit@18.3.0
  - @objectstack/service-messaging@18.3.0
  - @objectstack/mcp@18.3.0
  - @objectstack/service-settings@18.3.0
  - @objectstack/service-storage@18.3.0
  - @objectstack/service-analytics@18.3.0
  - @objectstack/plugin-auth@18.3.0
  - @objectstack/plugin-email@18.3.0
  - @objectstack/types@18.3.0
  - @objectstack/service-datasource@18.3.0
  - @objectstack/plugin-hono-server@18.3.0
  - @objectstack/plugin-webhooks@18.3.0
  - @objectstack/trigger-record-change@18.3.0
  - @objectstack/service-mailbox@18.3.0
  - @objectstack/service-realtime@18.3.0
  - @objectstack/service-sms@18.3.0
  - @objectstack/plugin-pinyin-search@18.3.0
  - @objectstack/service-queue@18.3.0
  - @objectstack/service-package@18.3.0
  - @objectstack/service-cache@18.3.0
  - @objectstack/trigger-api@18.3.0

## 18.2.0

### Patch Changes

- 9657318: docs(verify): the README says how a local stack arms scheduled flows
  
  Clause-②: no
  Metadata-protocol: none
  
  The README's `flows.run(…, { system: true })` passage now says that this call works with scheduled work off. It also says that a local stack only arms time-triggered flows on their own cadence when `OS_AUTOMATION_SCHEDULED_WORK_ENABLED=true` is set; package-authored scheduled work is off by default in every posture.
  
  What to do: nothing. Only the packaged README changes.
- 2409c9c: chore(packages): ship a LICENSE in the 14 published packages that had none
  
  Clause-②: no
  Metadata-protocol: none
  
  npm packs a package's own `LICENSE` whatever its `files` says, and nothing in the release tooling copies the repository's root `LICENSE` into a package, so these 14 published tarballs carried no licence text at all while declaring `"license": "Apache-2.0"`. Each now carries a byte-for-byte copy of the root `LICENSE`, the same file the other 59 published packages already ship. With this, every one of the 73 published packages outside `ui/` ships a LICENSE and a README.
- 8061f33: chore(packages): publishing metadata — per-format types in `exports`, declared `sideEffects`, and a README for the 18 published packages without one
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a fresh `origin/main` build of all 73 published packages outside `ui/`, each staged as `npm pack` would ship it, with publint 0.3.25 and @arethetypeswrong/cli 0.18.5. Before: 73 of 73 packages carried at least one publint message and 48 carried an attw problem. After: 3 packages carry a publint message and 16 carry an attw problem, each remaining class needing a change this one deliberately does not make — an export-map shape change, or a dual-build fix in `@objectstack/core`.
  
  - **Types per module format.** On 38 manifests one `types` entry served both formats, so a TypeScript consumer importing the ESM build was handed the CJS declarations — every one of attw's 38 `FalseCJS`. Each `{types, import, require}` entry becomes `{import: {types, default}, require: {types, default}}` pointing at the declaration file the same tsup run already emits for that format. No subpath is added or removed, and no JavaScript target moves. `@objectstack/core` keeps its single `types` entry: its `.d.ts` and `.d.cts` declare the same classes with private members, so serving them per format gives a consumer that reaches `core` through both resolution modes two incompatible `ObjectKernel` types, which is `@objectstack/plugin-dev`'s declaration build (it awaits `import('@objectstack/objectql')` inside a CommonJS build). Its `FalseESM` therefore stays, measured and unfixed here.
  - **`sideEffects` on the 72 manifests that declared none**, read per package rather than set in bulk: `@objectstack/service-cluster-redis` registers its `redis` cluster driver at module load and `create-objectstack`'s bin reaches its program through a bare import, so both declare their entry files side-effectful; everything else is `false`.
  - **`publishConfig: { access: 'public' }`** on the 17 that had none, the value the other 56 already declare.
  - **`type`** on the 39 that shipped `.js` without declaring a format — every `.js` under their `dist/` was read first and is CommonJS, which is what the absent field already meant — **`engines.node >= 22.0.0`** on the 22 that had no `engines`, and **`repository.url`** as the full `git+https://` git URL on 71.
  - **A README for 18 published packages that had none**: one paragraph, the first import a reader writes, and a link to the package's docs page. They are the pages npm renders, and for these 18 npm rendered nothing.
- Updated dependencies [733b3c8]
- Updated dependencies [48e84a9]
- Updated dependencies [384bb7b]
- Updated dependencies [92a0073]
- Updated dependencies [fc4ac58]
- Updated dependencies [fc4ac58]
- Updated dependencies [a0fac02]
- Updated dependencies [a0fac02]
- Updated dependencies [ab0bc89]
- Updated dependencies [42d9fe8]
- Updated dependencies [0dc4b5d]
- Updated dependencies [50af6fa]
- Updated dependencies [e8de8a7]
- Updated dependencies [2af790f]
- Updated dependencies [cc10e74]
- Updated dependencies [431f065]
- Updated dependencies [8654435]
- Updated dependencies [65145d3]
- Updated dependencies [2e6d446]
- Updated dependencies [f1d6be0]
- Updated dependencies [d1e329e]
- Updated dependencies [e2b40a2]
- Updated dependencies [888d686]
- Updated dependencies [f6ba134]
- Updated dependencies [ca80f05]
- Updated dependencies [b77bb37]
- Updated dependencies [f1ddace]
- Updated dependencies [9993165]
- Updated dependencies [2351c8d]
- Updated dependencies [557973d]
- Updated dependencies [49653f9]
- Updated dependencies [6021b5e]
- Updated dependencies [f123f75]
- Updated dependencies [6444288]
- Updated dependencies [7cd2ebf]
- Updated dependencies [f9a1e93]
- Updated dependencies [4bcc4df]
- Updated dependencies [e44a1ff]
- Updated dependencies [47af3dd]
- Updated dependencies [073f08b]
- Updated dependencies [6a6ebff]
- Updated dependencies [07586f5]
- Updated dependencies [43edf90]
- Updated dependencies [5874d25]
- Updated dependencies [fa44dd2]
- Updated dependencies [0c81694]
- Updated dependencies [4034f47]
- Updated dependencies [3761710]
- Updated dependencies [3b8ea15]
- Updated dependencies [b4199c9]
- Updated dependencies [52f3f51]
- Updated dependencies [d727348]
- Updated dependencies [a4eae06]
- Updated dependencies [b0384f3]
- Updated dependencies [bb85f5f]
- Updated dependencies [5e113b3]
- Updated dependencies [493a6c4]
- Updated dependencies [d65cbb6]
- Updated dependencies [f00e8d5]
- Updated dependencies [d1663ba]
- Updated dependencies [2163e80]
- Updated dependencies [1ac2bb5]
- Updated dependencies [1ac2bb5]
- Updated dependencies [69fa23d]
- Updated dependencies [b00fc55]
- Updated dependencies [ef1fc78]
- Updated dependencies [dd5e355]
- Updated dependencies [e2a4b6a]
- Updated dependencies [be78977]
- Updated dependencies [3446d43]
- Updated dependencies [436d284]
- Updated dependencies [dc71845]
- Updated dependencies [6d9d3ef]
- Updated dependencies [d284ff3]
- Updated dependencies [be531f6]
- Updated dependencies [de2b7e0]
- Updated dependencies [f0b33ee]
- Updated dependencies [1cce9d8]
- Updated dependencies [7a04ba2]
- Updated dependencies [9ca36b1]
- Updated dependencies [e12d3f3]
- Updated dependencies [39a78b1]
- Updated dependencies [1d2a246]
- Updated dependencies [c8cb510]
- Updated dependencies [db5fca7]
- Updated dependencies [1ee1d1b]
- Updated dependencies [3117289]
- Updated dependencies [d5f4c2a]
- Updated dependencies [e3e936e]
- Updated dependencies [f6c6193]
- Updated dependencies [3821ec8]
- Updated dependencies [d12b0c1]
- Updated dependencies [83a26c3]
- Updated dependencies [9494dd8]
- Updated dependencies [1af2cea]
- Updated dependencies [7e4af20]
- Updated dependencies [d9e6ac2]
- Updated dependencies [07bdecd]
- Updated dependencies [2409c9c]
- Updated dependencies [8061f33]
- Updated dependencies [617f27e]
- Updated dependencies [1d3ad39]
- Updated dependencies [1a298dd]
- Updated dependencies [c496886]
- Updated dependencies [b7b04e5]
- Updated dependencies [c51aed4]
- Updated dependencies [b029c90]
- Updated dependencies [495fa07]
- Updated dependencies [69aa630]
- Updated dependencies [876aa27]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [14b5597]
- Updated dependencies [4548ba3]
- Updated dependencies [6a2866a]
- Updated dependencies [3a2d38c]
- Updated dependencies [1f40201]
- Updated dependencies [17f8217]
- Updated dependencies [5cf1b9d]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/plugin-security@18.2.0
  - @objectstack/core@18.2.0
  - @objectstack/objectql@18.2.0
  - @objectstack/types@18.2.0
  - @objectstack/rest@18.2.0
  - @objectstack/spec@18.2.0
  - @objectstack/platform-objects@18.2.0
  - @objectstack/plugin-approvals@18.2.0
  - @objectstack/plugin-email@18.2.0
  - @objectstack/runtime@18.2.0
  - @objectstack/service-datasource@18.2.0
  - @objectstack/plugin-auth@18.2.0
  - @objectstack/plugin-sharing@18.2.0
  - @objectstack/mcp@18.2.0
  - @objectstack/plugin-audit@18.2.0
  - @objectstack/plugin-hono-server@18.2.0
  - @objectstack/service-analytics@18.2.0
  - @objectstack/service-automation@18.2.0
  - @objectstack/service-storage@18.2.0
  - @objectstack/metadata@18.2.0
  - @objectstack/service-mailbox@18.2.0
  - @objectstack/plugin-pinyin-search@18.2.0
  - @objectstack/trigger-api@18.2.0
  - @objectstack/service-package@18.2.0
  - @objectstack/service-messaging@18.2.0
  - @objectstack/trigger-record-change@18.2.0
  - @objectstack/trigger-schedule@18.2.0
  - @objectstack/plugin-webhooks@18.2.0
  - @objectstack/service-cache@18.2.0
  - @objectstack/service-job@18.2.0
  - @objectstack/service-queue@18.2.0
  - @objectstack/service-realtime@18.2.0
  - @objectstack/service-settings@18.2.0
  - @objectstack/service-sms@18.2.0

## 18.1.0

### Patch Changes

- Updated dependencies [54df640]
- Updated dependencies [448374d]
- Updated dependencies [e207b97]
- Updated dependencies [94842ba]
- Updated dependencies [7cacad5]
- Updated dependencies [df8bb40]
- Updated dependencies [0091d84]
- Updated dependencies [d5d8146]
- Updated dependencies [5e9b100]
- Updated dependencies [7532ea3]
- Updated dependencies [fde7456]
- Updated dependencies [de9cd1f]
- Updated dependencies [9a06f0b]
- Updated dependencies [f90ea67]
- Updated dependencies [7035682]
- Updated dependencies [d606fc1]
- Updated dependencies [c2d4072]
- Updated dependencies [a8b44d4]
- Updated dependencies [78ab647]
- Updated dependencies [78ab647]
- Updated dependencies [78ab647]
- Updated dependencies [abd5acd]
- Updated dependencies [6b9e6df]
- Updated dependencies [fbb42d9]
- Updated dependencies [73a2b52]
- Updated dependencies [950f949]
- Updated dependencies [5872450]
- Updated dependencies [9ea5afe]
- Updated dependencies [6440cf1]
- Updated dependencies [72518d2]
- Updated dependencies [e5b3de0]
- Updated dependencies [925fd07]
- Updated dependencies [ad8cf92]
- Updated dependencies [e7befa7]
- Updated dependencies [02e6d73]
- Updated dependencies [4cef6e2]
- Updated dependencies [28ff8a9]
- Updated dependencies [55d7aab]
- Updated dependencies [98c3d00]
- Updated dependencies [5050442]
- Updated dependencies [2b1382a]
- Updated dependencies [3fbef41]
- Updated dependencies [72a302a]
- Updated dependencies [fcb40ad]
- Updated dependencies [ba69b16]
- Updated dependencies [865d2c8]
- Updated dependencies [865d2c8]
- Updated dependencies [2941a19]
- Updated dependencies [3b3830c]
- Updated dependencies [abc25a3]
- Updated dependencies [e282f32]
- Updated dependencies [644e4b2]
- Updated dependencies [3d8960c]
- Updated dependencies [0715fac]
- Updated dependencies [60b42cd]
- Updated dependencies [ea08ce5]
- Updated dependencies [19e5338]
- Updated dependencies [9cfc575]
- Updated dependencies [b9a79ef]
- Updated dependencies [63085c3]
- Updated dependencies [0603bfa]
- Updated dependencies [0b8bce4]
- Updated dependencies [5d2c5a1]
- Updated dependencies [b811c73]
- Updated dependencies [066dabc]
- Updated dependencies [4b8f597]
- Updated dependencies [f802213]
- Updated dependencies [86d2360]
- Updated dependencies [688052e]
- Updated dependencies [5d27d32]
- Updated dependencies [6b656bf]
- Updated dependencies [2069b81]
- Updated dependencies [7f99616]
- Updated dependencies [9532e27]
- Updated dependencies [157ebd0]
- Updated dependencies [1862d8d]
- Updated dependencies [30d21f6]
- Updated dependencies [eddffc3]
- Updated dependencies [58cd58f]
- Updated dependencies [58cd58f]
- Updated dependencies [69712d5]
- Updated dependencies [dfe60e3]
- Updated dependencies [d68aab6]
- Updated dependencies [aaee084]
- Updated dependencies [42b60b9]
- Updated dependencies [e939357]
- Updated dependencies [045858f]
- Updated dependencies [baedcec]
- Updated dependencies [03c12a5]
- Updated dependencies [f8c5fb3]
- Updated dependencies [d96f618]
- Updated dependencies [b289090]
- Updated dependencies [386f60f]
- Updated dependencies [c24203f]
- Updated dependencies [d6a5fa3]
- Updated dependencies [27dc53b]
- Updated dependencies [28c9a2c]
- Updated dependencies [4bf079c]
- Updated dependencies [0f1eeee]
- Updated dependencies [f46ef4d]
- Updated dependencies [3782b2d]
- Updated dependencies [2354058]
- Updated dependencies [ba244f1]
- Updated dependencies [edcc8ce]
- Updated dependencies [e5f194b]
- Updated dependencies [2aaee3b]
- Updated dependencies [a39389e]
- Updated dependencies [9340181]
- Updated dependencies [9340181]
- Updated dependencies [2e242bb]
- Updated dependencies [fccbd9d]
- Updated dependencies [c8f4c43]
- Updated dependencies [4f97aeb]
- Updated dependencies [c4b49c3]
- Updated dependencies [db9c02a]
- Updated dependencies [284e048]
- Updated dependencies [c6bdcac]
- Updated dependencies [02ad31a]
- Updated dependencies [0148071]
- Updated dependencies [03966ce]
- Updated dependencies [1b3b65e]
- Updated dependencies [331613c]
- Updated dependencies [5801a4f]
- Updated dependencies [425c743]
- Updated dependencies [d609f60]
- Updated dependencies [6b44efa]
- Updated dependencies [a1e51d6]
- Updated dependencies [e3aa111]
- Updated dependencies [863c580]
- Updated dependencies [7f5b19d]
- Updated dependencies [8010b64]
- Updated dependencies [fb7501b]
- Updated dependencies [504d8b3]
- Updated dependencies [14e7239]
- Updated dependencies [fe0ec2b]
- Updated dependencies [dfab597]
- Updated dependencies [9127f23]
- Updated dependencies [1f78b64]
- Updated dependencies [bc5daf0]
- Updated dependencies [3a440b0]
- Updated dependencies [279fdcf]
- Updated dependencies [24360dc]
- Updated dependencies [ecb4e69]
- Updated dependencies [8dfd126]
- Updated dependencies [bda53bb]
- Updated dependencies [b62f959]
- Updated dependencies [b964ea1]
- Updated dependencies [4395cbc]
- Updated dependencies [9019af9]
- Updated dependencies [45f9962]
- Updated dependencies [e5eab06]
- Updated dependencies [dc532e8]
- Updated dependencies [72fad92]
- Updated dependencies [d196748]
- Updated dependencies [9d60b42]
- Updated dependencies [a285ff2]
- Updated dependencies [829cb77]
- Updated dependencies [5f30f00]
- Updated dependencies [09e07c2]
- Updated dependencies [b9c7a8f]
- Updated dependencies [7db1697]
- Updated dependencies [b3fddd1]
- Updated dependencies [f5b6b3f]
- Updated dependencies [c109bfc]
- Updated dependencies [f4112a7]
- Updated dependencies [f4112a7]
- Updated dependencies [f4112a7]
- Updated dependencies [db1c7cc]
- Updated dependencies [258f4e6]
- Updated dependencies [882372d]
- Updated dependencies [303aef0]
- Updated dependencies [eee2f0d]
- Updated dependencies [b3034ee]
- Updated dependencies [d12e650]
- Updated dependencies [b3f3298]
- Updated dependencies [830a63a]
- Updated dependencies [1000cc7]
- Updated dependencies [ee63b47]
- Updated dependencies [bdf762c]
- Updated dependencies [27b3f1f]
- Updated dependencies [ab510f4]
- Updated dependencies [3306cad]
- Updated dependencies [c898bd8]
- Updated dependencies [4374f3c]
- Updated dependencies [d0a1361]
- Updated dependencies [431327b]
- Updated dependencies [97aa34e]
- Updated dependencies [2b7c331]
- Updated dependencies [8878c36]
- Updated dependencies [832a84e]
- Updated dependencies [832a84e]
- Updated dependencies [2581efb]
- Updated dependencies [8a49e37]
- Updated dependencies [7c68b10]
- Updated dependencies [915e940]
- Updated dependencies [0b8dbea]
- Updated dependencies [0ec4c5a]
- Updated dependencies [0fab7ba]
- Updated dependencies [35d942e]
- Updated dependencies [a57643d]
- Updated dependencies [b8c9590]
- Updated dependencies [74496c6]
- Updated dependencies [aa2dbab]
- Updated dependencies [4a25192]
- Updated dependencies [025f6de]
- Updated dependencies [9f39094]
- Updated dependencies [6abee03]
- Updated dependencies [1361a5a]
- Updated dependencies [f7d7403]
  - @objectstack/plugin-security@18.1.0
  - @objectstack/plugin-sharing@18.1.0
  - @objectstack/spec@18.1.0
  - @objectstack/core@18.1.0
  - @objectstack/runtime@18.1.0
  - @objectstack/plugin-approvals@18.1.0
  - @objectstack/objectql@18.1.0
  - @objectstack/plugin-webhooks@18.1.0
  - @objectstack/service-automation@18.1.0
  - @objectstack/service-messaging@18.1.0
  - @objectstack/service-storage@18.1.0
  - @objectstack/plugin-auth@18.1.0
  - @objectstack/platform-objects@18.1.0
  - @objectstack/service-settings@18.1.0
  - @objectstack/plugin-email@18.1.0
  - @objectstack/service-sms@18.1.0
  - @objectstack/service-datasource@18.1.0
  - @objectstack/plugin-audit@18.1.0
  - @objectstack/plugin-hono-server@18.1.0
  - @objectstack/service-analytics@18.1.0
  - @objectstack/rest@18.1.0
  - @objectstack/plugin-pinyin-search@18.1.0
  - @objectstack/mcp@18.1.0
  - @objectstack/types@18.1.0
  - @objectstack/metadata@18.1.0
  - @objectstack/service-cache@18.1.0
  - @objectstack/service-job@18.1.0
  - @objectstack/service-mailbox@18.1.0
  - @objectstack/service-package@18.1.0
  - @objectstack/service-queue@18.1.0
  - @objectstack/service-realtime@18.1.0
  - @objectstack/trigger-api@18.1.0
  - @objectstack/trigger-record-change@18.1.0
  - @objectstack/trigger-schedule@18.1.0

## 18.0.0

### Minor Changes

- 34dba5a: `bootStack` boots the production `single` shape: the Default Organization exists from the boot, every sign-up is its member, and the harness admin is its owner
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) A change in what the verification harness boots, following the runtime it verifies: no key of any metadata schema is removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite and no tombstone. `BootOptions.orgContext` keeps its name and type; what it asserts is described below. The package publishes (not unpublished); no ADR-0087 id covers this rule and this diff adds none (not registered / already-registered). -->
  
  **BREAKING** for fixtures that relied on an organization-less `single` boot, shipped as `minor` under the repo's launch-window convention for breaking changes (ADR-0131 D3, D11).
  
  - **What `bootStack` boots now.** Under `single`, `@objectstack/plugin-auth` creates the Default Organization before the seeds load, so every boot has one, and `bootStack` no longer turns off the platform admin's owner bind. The harness admin is the Default Organization's `owner`, every user a fixture signs up is its `member`, and their sessions carry it as the active organization. This is the shape `objectstack dev` and `objectstack serve` boot. Before, `bootStack` pinned `autoDefaultOrganization: false` and booted a `single` stack with no organization at all, a shape no deployment runs after this release.
  - **`orgContext` asserts, it no longer switches.** `orgContext: true` keeps its refusal: the boot fails when the harness admin holds no membership, and it still refuses to compose with `multiTenant`. The bind itself happens on every boot.
  - **Unchanged.** `multiTenant` boots a walled posture as before, and the open default-organization bootstrap still abstains under it.
  
  **The remedy.** A fixture that needs a principal outside the organization's `org_member` domain removes that user's membership (an administrator's act a real deployment performs) instead of booting without an organization. A fixture that minted its own `slug: 'default'` organization reads the one the boot created. A fixture that ran on `databaseDriver: 'memory'` and signs a user in meets the memory driver's tenant-scope refusal (`503`) until ADR-0131 C8; run that leg on the SQL in-memory driver.
- aa71c4d: `sys_user_permission_set` gains `permission_set`, the name of the permission set a grant holds, written beside `permission_set_id` (ADR-0131 D4)
  
  Clause-②: yes (widening)
  
  - **The column.** `permission_set` is a read-only text column, at most 100 characters, holding the `name` of the `sys_permission_set` row that `permission_set_id` points at. It is readable everywhere the grant row is readable. A grant written before this release has `NULL` here until the backfill stage rewrites it. No reader uses the column yet: the grant is still resolved from `permission_set_id`, which stays until it is dropped in a later major (ADR-0131 D10).
  - **The platform writes it, on every write that carries `permission_set_id`, for every caller.** Two `@objectstack/plugin-security` engine hooks (`beforeInsert` and `beforeUpdate` on `sys_user_permission_set`) look up the set by id and store its name. A write that sends only the id, which is how the data door and the Setup forms write, gets the name filled in.
  - **A name that names a different set is refused** with `400 VALIDATION_FAILED`, `invalid_value` at `permission_set`. This covers a name that disagrees with the id written beside it, or with the id already stored when only the name is written. For a non-system caller it also covers a name beside an id that names no set this caller's organization can see. A name that agrees is accepted. A cleared name (`null`) is not stored as a clear: the derived name is written back. Before this change the column did not exist, so a write naming it was refused with `400 INVALID_FIELD`. No write that was accepted before is refused now.
  - **Every platform grant writer writes both columns:** the organization-admin reconcile and the platform-admin promotion in `@objectstack/plugin-security`, the self-registration grant in `@objectstack/plugin-auth`, and the RLS probe persona in `@objectstack/verify`.
  - **Nothing to migrate.** No principal's grants change. To fill the column on grants written by your own code, write the set's name as `permission_set`, or leave it out and the platform fills it in. Do not write any other value there.
- 54f062b: feat(verify): the dashboard date-window family — every widget a dashboard's `dateRange` binds counts, under each preset of the picker, the rows that window selects, runnable as `os verify --dashboard-windows` (#15953)
  
  Clause-②: yes
  
  A seventh derived proof family beside `runCrudVerification`, `runRlsProofs`, `runReferenceShapeProofs`, `runDeleteBehaviorProofs`, `runUniqueScopeProofs` and `runParentWriteReachProofs`. It needs no hand-written test: from the app's own dashboards and datasets, read through the spec's own parse (`DashboardSchema`, `DatasetSchema`), it takes every dashboard that declares a `dateRange` and every widget that window binds, and asks the dataset door what each one counts.
  
  Where each half of the promise is read from:
  
  - the field a widget's window lands on is `DashboardWidgetSchema.filterBindings`' contract: `filterBindings.dateRange` names it, `false` opts the widget out (reported `unbound`), and absent means the dashboard's `dateRange.field` (`created_at` when unauthored). It resolves against the object behind the widget's dataset, as the stack registers it, and must be a `date` or `datetime` field;
  - a preset's window is `DATE_RANGE_PRESET_MACRO_WINDOWS`, the `{date-macro}` pair each of the 13 `DATE_RANGE_PRESETS` names. It is handed to `POST /analytics/dataset/query` as written (`{ $gte: '{7_days_ago}', $lte: '{today}' }`, `{ $gte: '{month_start}', $lte: '{month_end}' }`), ANDed with the widget's own filter as `runtimeFilter`, and the server resolves the tokens;
  - the days a window selects, for the ground truth, are that same window resolved by `@objectstack/core`'s `resolveFilterTokens` on the caller's reference timezone (UTC unless the `ExecutionContext` carries one), first and last day inclusive.
  
  Per bound widget and count measure, fixture rows are written through the seed door on every preset's first and last day and the day either side (never after today), each stamped at UTC noon (a `date` field takes the day itself), owned by the caller, with every column the widget's filter, the dataset's filter and the measure's filter compare held to a value they select, and read back before anything is judged. The widget is asked as the signed-in caller with no window and under every preset, before and after the fixtures, so each count is a difference and the app's own rows cancel out. With no window it must count every fixture row before any window is judged. Under each preset it must count exactly the fixture rows that window selects: a widget that shows nothing there is `blank`, one that counts another number is contradicted, and one whose every preset answers what no window answers is named inert.
  
  A widget is `proven`, `contradicted` (a preset went blank or counted other rows), `failed` (the door refused or faulted on a windowed query while the widget's own query answered), `inconclusive` (a fixture could not be written or did not read back as written, the widget with no window did not count every fixture row, its own query is refused, the day turned mid-probe, or the caller's timezone is not UTC), `unbound` or `excluded` (`excludedKind` names why: no count measure, a filter the ground truth cannot model, a window on a missing or non-temporal field, an undeclared or unparsed dataset or dashboard, an object the app does not declare or the CRUD derivation cannot synthesize). `contradicted + failed` widgets are the report's `hardFailures`. An average, a sum or a derived measure is counted as excluded; a held column is an equality, an `$in`, a `$nin` or `$ne` on a field that declares its options, or `{current_user_id}`.
  
  **`@objectstack/verify` — new exports.**
  
  - `runDashboardWindowProofs(stack, token, config, { now? })` → `DashboardWindowReport`. Run it on a fresh stack of its own, as a principal that reads the dashboards' objects: it writes fixture rows.
  - `deriveDashboardWindowCases(config)`, `formatDashboardWindowReport(report)`.
  - Types: `DashboardWindowExclusion`, `DashboardWindowMeasureCase`, `DashboardWindowCase`, `DashboardWindowDashboard`, `DashboardWindowPreset`, `DashboardWindowAnswer`, `DashboardWindowPresetProbe`, `DashboardWindowMeasureResult`, `DashboardWindowWidgetStatus`, `DashboardWindowWidgetResult`, `DashboardWindowReport`, `DashboardWindowProofOptions`.
  
  ```ts
  import { bootStack, runDashboardWindowProofs, formatDashboardWindowReport } from '@objectstack/verify';
  
  const stack = await bootStack(myApp);
  const report = await runDashboardWindowProofs(stack, await stack.signIn(), myApp);
  console.log(formatDashboardWindowReport(report)); // report.presets names what each preset handed the door
  expect(report.summary.hardFailures).toBe(0);
  await stack.stop();
  ```
  
  **`@objectstack/cli` — `os verify --dashboard-windows`.** Opt-in, like `--unique-scopes` and `--parent-write-reach`, on a fresh boot of its own, as the signed-in admin. A widget that went blank or counted other rows than its window selects, or a windowed query the door refused or faulted, counts in `hardFailures` and fails the run. The `--json` document carries the report as `dashboardWindows` when the flag is given; without the flag the run and its document are unchanged.
- 06dbc4e: fix(verify)!: `runDashboardWindowProofs` takes no options, so the dashboard date-window run can no longer be pinned to an instant the server does not resolve on, and a run that crosses UTC midnight after it starts reports `not-run` instead of a false red
  
  `runDashboardWindowProofs(stack, token, config)` loses its fourth parameter, and `DashboardWindowProofOptions` (its only member was `now`) is retired. The server resolves a dashboard's date preset per request on its own clock, so any `now` other than the current instant made every window read `contradicted`: the option could only produce false reds, and nothing passed it.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (runtime-export-retired @objectstack/verify#DashboardWindowProofOptions) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite. What retires is one type export of `@objectstack/verify`'s published entry, `DashboardWindowProofOptions`, together with the optional fourth parameter of `runDashboardWindowProofs` that it typed. The affected party is a TypeScript caller, and the compiler at that call site delivers the break. -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  - FROM `DashboardWindowProofOptions` TO nothing (no replacement): drop the fourth argument, so `runDashboardWindowProofs(stack, token, config, { now })` becomes `runDashboardWindowProofs(stack, token, config)`.
  
  Fix: the presets resolve when the run starts, and each count measure places its fixture rows on the day it is probed. A run that crossed UTC midnight between the two judged that measure against the previous day's edges and could read it `contradicted`. That measure is now `not-run`, and its detail names both days; the widget reads `inconclusive`. The guard that catches a day turning while a measure is being probed is unchanged.
- 9f4b652: feat(verify): the delete-behaviour family — every `deleteBehavior` a reference field declares is what a delete of the referenced record does, runnable as `os verify --delete-behaviors` (#15953)
  
  Clause-②: yes
  
  A fourth derived proof family beside `runCrudVerification`, `runRlsProofs` and `runReferenceShapeProofs`. It needs no hand-written test: from the app's own objects it takes every field whose type is in `REFERENCE_VALUE_TYPES` (`lookup`, `master_detail`, `user`, `tree`) and reads what the declaration states through the spec's own parse of the field (`FieldSchema`), which is the value a built artifact carries: a `lookup` or `tree` that authors nothing states `set_null`, an authored value is kept, and a bare `master_detail` states none. For each field it creates a fresh target record and a holder referencing it, deletes the target by id, and reads back what the engine left, through two doors: the REST data route as the signed-in caller, and the engine's own delete as the system principal.
  
  - `cascade` holds when the holder is gone with the target.
  - `set_null` holds when the holder survives and no longer references the deleted record.
  - `restrict` holds when the delete is refused with `DELETE_RESTRICTED` naming the holder's object, and both records are still there.
  - In every case a second holder, referencing another record of the same target object, must be untouched.
  
  A refusal for any other reason (a hook's veto, a validation rule, a permission) is `unattributed`, so an engine that refused every delete would not read as a proven `restrict`. A field is `proven`, `contradicted` (a delete did something else), `failed` (a door faulted), `inconclusive` (an unattributed refusal, or a fixture the app refused; the report says why), `excluded` or `not-derivable`. `contradicted + failed` is the report's `hardFailures`.
  
  Two shapes are `excluded` rather than given an expectation, because an engine rule decides what a delete does to them, not the declaration: a `set_null` on a required reference (it cannot be cleared), and a field whose parse carries no `deleteBehavior` (a bare `master_detail`, a `user`). A field is `not-derivable` when no fixture can be built from the app's metadata: its target is not an object the app declares (such as `sys_user`), it is `readonly` or `system`, or the CRUD derivation cannot synthesize its holder or target. Only by-id deletes are asked; a predicate or multi-row delete is outside the family.
  
  **`@objectstack/verify` — new exports.**
  
  - `runDeleteBehaviorProofs(stack, token, config, { doors? })` → `DeleteBehaviorReport`. Run it on a fresh stack of its own: every `restrict` probe leaves its records behind.
  - `deriveDeleteBehaviorCases(config)`, `formatDeleteBehaviorReport(report)`.
  - Types: `DeclaredDeleteBehavior`, `DeleteBehaviorCase`, `DeleteBehaviorDoor`, `DeleteBehaviorAnswer`, `DeleteBehaviorProbeResult`, `DeleteBehaviorFieldStatus`, `DeleteBehaviorFieldResult`, `DeleteBehaviorReport`, `DeleteBehaviorProofOptions`.
  
  ```ts
  import { bootStack, runDeleteBehaviorProofs, formatDeleteBehaviorReport } from '@objectstack/verify';
  
  const stack = await bootStack(myApp);
  const report = await runDeleteBehaviorProofs(stack, await stack.signIn(), myApp);
  console.log(formatDeleteBehaviorReport(report));
  expect(report.summary.hardFailures).toBe(0);
  await stack.stop();
  ```
  
  **`@objectstack/cli` — `os verify --delete-behaviors`.** Opt-in, like `--reference-shapes`, on a fresh boot of its own. A contradicted declaration, or a door that faulted, counts in `hardFailures` and fails the run. A `tree` field's delete is not honoured today (deleting the parent leaves the child's reference in place), so an app that declares one fails the run with the flag. The `--json` document carries the report as `deleteBehaviors` when the flag is given; without the flag the run and its document are unchanged.
- 965a1bf: feat(verify): the parent-derived write reach family — a write on a `controlled_by_parent` detail is admitted exactly when the caller holds that verb on the detail and can edit its master, runnable as `os verify --parent-write-reach` (#15953)
  
  Clause-②: yes
  
  A sixth derived proof family beside `runCrudVerification`, `runRlsProofs`, `runReferenceShapeProofs`, `runDeleteBehaviorProofs` and `runUniqueScopeProofs`. It needs no hand-written test: from the app's own objects it takes every object the spec's own parse (`ObjectSchema`) declares `sharingModel: 'controlled_by_parent'` with exactly one `master_detail` field, walks the chain of masters above it to the first one that governs its own rows, and asks the engine what a detail write meets as a signed-in caller: the insert, update and delete by id the REST data route makes, with the caller's context, where a refusal keeps the object and the operation it names (the REST envelope names the route's object whatever was refused). The system door bypasses authorization and is not asked.
  
  The promise is ADR-0055 §3 and its chain amendment: editing, deleting or creating a detail requires edit access to its master, and the detail's own object permission is the first door. So each write is expected admitted exactly when both halves hold:
  
  - the caller holds the verb on the detail's object — read from the server's effective permissions for the caller (`GET /auth/me/permissions`), folded by `objectPermissionGrants`;
  - the caller can edit the master — measured, never re-derived: an empty update of the master as the caller, which runs every write gate the master has, the gate above a master that is itself controlled by its parent included.
  
  The writes are made by three verifier personas whose permission sets the family authors from the app's own objects — the root master by the all-records grant (`modifyAllRecords`) with every verb on the detail; the root master readable but not editable with every verb on the detail; the all-records grant with no delete on the detail — and by one persona per position the app declares, whose capability is what the app binds to the position. Each writes under a master chain another principal owns (so the all-records grant, not ownership, is exercised) and one it owns, on a detail another principal owns and one it owns. A refusal holds only as the platform's `403 PERMISSION_DENIED` naming the detail and the operation; any other refusal (a rule, a hook's own code, a refusal on another object) is `unattributed`. An object is `proven`, `contradicted` (a write met the other answer), `failed` (a door faulted), `inconclusive`, `excluded` (no one master: none, two, an undeclared one, a cycle, or a chain at the write gate's depth bound) or `not-derivable`. `contradicted + failed` objects, plus personas that could not be provisioned, are the report's `hardFailures`.
  
  A detail two levels below its root master (a line under a quote under an account) is answered the same way: its write is admitted exactly when the caller holds the verb on the detail and may update the middle master directly, which also needs edit access to the root, and refused otherwise, so the family reports such a chain `proven`.
  
  **`@objectstack/verify` — new exports.**
  
  - `runParentWriteReachProofs(stack, config)` → `ParentWriteReachReport`. Run it on a fresh stack of its own, booted with `parentWriteReachSecurity(config)`: it signs up personas and writes, deletes and creates details. On a stack booted without it the verifier personas are reported not run, with the reason, and counted.
  - `parentWriteReachSecurity(config)` → the `SecurityPlugin` that registers the verifier personas' permission sets beside the app's declared default profile.
  - `deriveParentWriteReachCases(config)`, `formatParentWriteReachReport(report)`.
  - Types: `ParentWriteReachHop`, `ParentWriteReachCase`, `ParentWriteReachVerb`, `ParentWriteReachOwner`, `ParentWriteReachAnswer`, `ParentWriteReachProbeResult`, `ParentWriteReachReach`, `ParentWriteReachObjectStatus`, `ParentWriteReachObjectResult`, `ParentWriteReachPersona`, `ParentWriteReachReport`.
  
  ```ts
  import { bootStack, runParentWriteReachProofs, formatParentWriteReachReport, parentWriteReachSecurity } from '@objectstack/verify';
  
  const stack = await bootStack(myApp, { security: parentWriteReachSecurity(myApp) });
  const report = await runParentWriteReachProofs(stack, myApp);
  console.log(formatParentWriteReachReport(report)); // report.personas names who wrote
  expect(report.summary.hardFailures).toBe(0);
  await stack.stop();
  ```
  
  **`@objectstack/cli` — `os verify --parent-write-reach`.** Opt-in, like `--delete-behaviors` and `--unique-scopes`, on a fresh boot of its own with the verifier personas' sets registered. A write whose answer disagrees, a door that faulted, or a persona that could not be provisioned counts in `hardFailures` and fails the run. The `--json` document carries the report as `parentWriteReach` when the flag is given; without the flag the run and its document are unchanged.
  
  **The unique-scope family — one change and one correction.** `runUniqueScopeProofs` is new in this same release, and two sentences of its own entry in these notes no longer hold:
  
  - **Attribution changed.** A unique refusal that names no field is now `unattributed` where a unique `indexes[]` entry covers the probed column. That entry refuses the same second holder, naming no field either, and admits the twin, so there the refusal may be the entry's rather than the field's own declaration. This is a change to the family's attribution rule: a field-less refusal is attributed to the field only when its twin with only the probed value changed is admitted AND no unique `indexes[]` entry covers the field.
  - **How the second organization is provisioned, corrected.** The family provisions it by `signUp`, then `POST /auth/organization/create`, not by a sign-up that creates its own organization as that entry's parenthetical says.
- eab7236: feat(verify): the reference-value shape family — every client-writable reference field refuses a value that is not a record id (ADR-0104 D1), runnable as `os verify --reference-shapes` (#15953)
  
  Clause-②: yes
  
  A third derived proof family beside `runCrudVerification` and `runRlsProofs`. It needs no hand-written test: from the app's own objects it takes every field whose type is in `REFERENCE_VALUE_TYPES` (`lookup`, `master_detail`, `user`, `tree`), reads what the declaration promises from `valueSchemaFor(field, 'stored')` (a record-id string, or an array of them when the field is multi-valued), and asks the engine whether three wrong-shaped values are refused: a boolean, a number, and an embedded record object (the expanded read shape written back). A multi-valued field gets each one as an array element. Every probe is written on insert and on update, through two doors: the REST data routes as the signed-in caller, and the engine's own write as the system principal.
  
  A probe counts as refused only when the engine names the probed field in its refusal. A refusal that names something else is reported `unattributed`, so an engine that refused every write would not read as proven. A field is `proven` (every probe refused), `holes` (a probe was admitted), `failed` (a door faulted), `inconclusive` (a probe could not be attributed or written; the report says why) or `excluded` (declared `readonly` or `system`, which the caller does not write). `holes + failed` is the report's `hardFailures`.
  
  **`@objectstack/verify` — new exports.**
  
  - `runReferenceShapeProofs(stack, token, config, { doors? })` → `ReferenceShapeReport`. Run it on a fresh stack of its own: a door that admits a probe lands a row.
  - `deriveReferenceShapeCases(config)`, `referenceShapeProbeValue(kind, multiple, id)`, `formatReferenceShapeReport(report)`, `REFERENCE_SHAPE_PROBE_ID`.
  - Types: `ReferenceShapeCase`, `ReferenceShapeDoor`, `ReferenceShapeOperation`, `ReferenceShapeProbeKind`, `ReferenceShapeProbeResult`, `ReferenceShapeFieldStatus`, `ReferenceShapeFieldResult`, `ReferenceShapeReport`, `ReferenceShapeProofOptions`.
  
  ```ts
  import { bootStack, runReferenceShapeProofs, formatReferenceShapeReport } from '@objectstack/verify';
  
  const stack = await bootStack(myApp);
  const report = await runReferenceShapeProofs(stack, await stack.signIn(), myApp);
  console.log(formatReferenceShapeReport(report));
  expect(report.summary.hardFailures).toBe(0);
  await stack.stop();
  ```
  
  **`@objectstack/cli` — `os verify --reference-shapes`.** Opt-in, like `--rls`, on a fresh boot of its own. It is opt-in because the engine still admits wrong-shaped elements on a `multiple: true` `lookup` or `user` field (#22908), so an app that declares one would fail the run until the engine refuses them. A field with holes, or a door that faulted, counts in `hardFailures` and fails the run. The `--json` document carries the report as `referenceShapes` when the flag is given; without the flag the run and its document are unchanged.
- f93bf12: feat(verify): the unique-scope family — every field declared `unique` collides as its declared scope says, runnable as `os verify --unique-scopes` (#15953)
  
  Clause-②: yes
  
  A fifth derived proof family beside `runCrudVerification`, `runRlsProofs`, `runReferenceShapeProofs` and `runDeleteBehaviorProofs`. It needs no hand-written test: from the app's own objects it takes every field whose `unique` the spec's own parse of the field (`FieldSchema`) declares — the value a built artifact carries, so an `autonumber` that authors no `unique` states `'organization'` — and asks the engine what a second holder of one value meets, through two doors: the REST data route as a signed-in caller, and the engine's own write as the system principal.
  
  - **Within one organization** — by insert and by update — the second holder must be refused, whatever the scope. On a `single`-posture boot that organization is the install's one: the untenanted install, where every write lands in it.
  - **Across two organizations** — on an org-scoped boot only — the family provisions a second organization the way a user makes one (a sign-up that creates its own) and offers it the value. A `true` or `'organization'` field must admit it; a `'global'` field, or any field of an object with no organization column (`tenancy.enabled: false`), must refuse it. On a boot with one organization this leg is reported not run, with the reason, on the report's `boot`.
  
  A refusal proves the collision only when it is the platform's unique refusal (`UNIQUE_VIOLATION` at the REST door, `DUPLICATE_RECORD` at the system door) and it is this field's: it names the field, or it names none and the same record with only the probed value changed is admitted. A per-organization constraint is an expression index, which the driver reports by index name, so its refusal carries no `field`, and that twin is what attributes it. Any other refusal (an app hook's own dedupe, a validation rule, a permission, a constraint on another field) is `unattributed`, so an engine that refused every write would not read as a proven scope. A field is `proven`, `contradicted` (a second holder met something other than its scope), `failed` (a door faulted), `inconclusive`, `excluded` or `not-derivable`. `contradicted + failed` is the report's `hardFailures`.
  
  A field the caller cannot set (`readonly`, `system`, a runtime-issued `autonumber`) is probed through the system door only, which keeps an explicit value. A derived value (`formula`, `summary`) is `excluded`; a field with no fresh values to offer (a `boolean`, a `select`, a multi-valued reference, a target the app does not declare) is `not-derivable`. The population is the field-level declaration: a unique `indexes[]` entry is a different surface, with its own meaning of bare `true`, and is not in it.
  
  **`@objectstack/verify` — new exports.**
  
  - `runUniqueScopeProofs(stack, token, config, { doors? })` → `UniqueScopeReport`. Run it on a fresh stack of its own: it writes duplicates on purpose. Boot the stack with `{ multiTenant: true }` to run the cross-organization leg.
  - `deriveUniqueScopeCases(config)`, `formatUniqueScopeReport(report)`.
  - Types: `DeclaredUniqueScope`, `UniqueScopeCase`, `UniqueScopeDoor`, `UniqueScopeLeg`, `UniqueScopeOperation`, `UniqueScopeAnswer`, `UniqueScopeProbeResult`, `UniqueScopeFieldStatus`, `UniqueScopeFieldResult`, `UniqueScopeReport`, `UniqueScopeProofOptions`.
  
  ```ts
  import { bootStack, runUniqueScopeProofs, formatUniqueScopeReport } from '@objectstack/verify';
  
  const stack = await bootStack(myApp, { multiTenant: true });
  const report = await runUniqueScopeProofs(stack, await stack.signIn(), myApp);
  console.log(formatUniqueScopeReport(report)); // report.boot names the legs this boot ran
  expect(report.summary.hardFailures).toBe(0);
  await stack.stop();
  ```
  
  **`@objectstack/cli` — `os verify --unique-scopes`.** Opt-in, like `--reference-shapes` and `--delete-behaviors`, on a fresh boot of its own; with `--multi-tenant` it runs both legs. A second holder met wrongly, or a door that faulted, counts in `hardFailures` and fails the run. The `--json` document carries the report as `uniqueScopes` when the flag is given; without the flag the run and its document are unchanged.
- 7098aca: `bootStack` mounts the always-on capability slate `objectstack serve` mounts for every app, and builds each provider from the app's configuration the way `serve` builds it
  
  Clause-②: yes (narrowing: a configuration whose mail or SMS settings, or the OS_EMAIL_* / OS_SMS_* environment, name a transport that cannot deliver, now fails bootStack where it booted; widening: bootStack mounts the always-on slate objectstack serve mounts for every app and hands each provider the app's configuration, so the app's analytics cubes now reach the registry, where it mounted fewer and built them with defaults)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling or stored shape is removed, renamed or re-shaped, and no stored row is read, rewritten, converted or dropped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is the in-process verification boot of @objectstack/verify: a configuration whose mail or SMS settings (or the OS_EMAIL_* / OS_SMS_* environment) name a transport that cannot deliver now fails the boot where the provider was absent or built with defaults. The other categories are closed on facts: every bumped package publishes (not unpublished); no ADR-0087 id covers these paths and this diff adds none (not registered / already-registered); and the narrowed surface is a runtime boot function, not an interface or a type (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING** accept-set narrowing, shipped as `minor` under the repo's launch-window convention for breaking changes.
  
  **`@objectstack/verify` — the composition `serve` mounts, built the way `serve` builds it.** For one configuration, `bootStack(config, opts)` already mounted the providers the app's `requires` names and the plugins in its own `plugins` array. It now also:
  
  - **Mounts the always-on slate** `serve` mounts for every app, whether or not `requires` names it: `queue`, `job`, `cache`, `settings`, `email`, `storage`, `sms`, `sharing`, `messaging`, `analytics` and `package-registry`. Before, a slate provider was mounted only where a mounted plugin hard-depended on it, so an app's tests ran without the inbox delivery, the mail service, the file storage and the package registry its users' server has.
  - **Builds each provider from the app's configuration**, by the same rule `serve` reads: the analytics service gets the app's `analyticsCubes` (the top level, then each package body's), the email service the app's `email` block with `OS_EMAIL_*` over it, the SMS service the `sms` block with `OS_SMS_*` over it, and the storage service the `OS_STORAGE_LOCAL_ROOT` root (`.objectstack/data/uploads` under the working directory by default). Before, each was built with its own defaults: no cubes, no mail configuration. So the app's cubes now reach the analytics registry; a cube the service refuses (one over an object the API does not serve) is warned and skipped by the service, under `bootStack` as under `serve`, and no boot fails on it.
  - A caller's `extraPlugins`, `security` and `analytics` instances still take precedence by identity, and are not handed the configuration. A suite that needs a provider configured its own way (a temporary storage root, a mail transport) passes its instance in `extraPlugins`.
  - Not mounted, because they are decisions about a server process rather than about the configuration: `serve`'s MCP endpoint (`OS_MCP_SERVER_ENABLED`) and its pinyin search (`OS_SEARCH_PINYIN_ENABLED`). A suite that exercises either passes the provider in `extraPlugins`.
  
  **What now fails that booted before (the narrowing).** A provider `bootStack` constructs and cannot build fails the boot, naming the capability token and the package — whether the app declared the token or the slate appended it. `serve` logs a slate provider it cannot build and boots on; a test boot does not, so an app's tests never pass on a composition its server does not run. In practice:
  
  - a configuration whose `email` or `sms` settings, or the `OS_EMAIL_*` / `OS_SMS_*` environment of the test process, name a transport that cannot deliver (`provider: 'smtp'` with no host, `resend` / `postmark` with no API key, an unknown provider tag) is refused with the reader's own remedy. Set `OS_EMAIL_PROVIDER=log` / `OS_SMS_PROVIDER=log` in the test environment if it is not meant to send mail or SMS.
  
  **`@objectstack/core`** exports the rule both boots read: `resolveServedCapabilities` (given the tokens a stack declares, which capability tokens a served boot mounts providers for — those, `email` for a declared `auth`, the host's own defaults, the always-on slate unless the preset is `minimal`, and `job` / `queue` ahead of what schedules background work) and `resolveCapabilityArgument` (what each provider is constructed with), with their `ServedCapabilities`, `CapabilityArgumentInput` and `CapabilityArgument` types; and `resolveStorageCapabilityArg`, `resolveStorageLocalRootEnv` and `StorageCapabilityArg`, moved here from the CLI.
  
  **`@objectstack/plugin-email`** exports `resolveEmailCapabilityArg`, `resolveDeploymentAppName` and `EmailCapabilityArg`, and **`@objectstack/service-sms`** exports `resolveSmsCapabilityArg` and `SmsCapabilityArg` — the readers that build each provider from the deployment's configuration, moved from the CLI to sit beside the transport vocabulary they refuse against. `resolveCapabilityArgument` reads each off the provider module it is handed.
  
  **`@objectstack/cli`**: `serve` reads both rules from `@objectstack/core` and composes exactly what it composed before. `os migrate plan` / `apply`'s declaration boot reads the same token rule for the providers it composes (the same set as before; a declared `auth` now places `email` right after the declared tokens, as `serve` does). `os verify` boots through `bootStack`, so it now mounts the always-on slate and builds the providers from the app's configuration. The moved functions stay importable from the `serve` command module.
- 97610a5: `bootStack` composes what `objectstack serve` composes from the same configuration: the providers the app's `requires` names, and the plugins in the app's own `plugins` array
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling or stored shape is removed, renamed or re-shaped, and no stored row is read, rewritten, converted or dropped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is the in-process verification boot of @objectstack/verify: a second live boot of one configuration object is refused, and an entry of the app's own `plugins` array that cannot be loaded or registered fails the boot instead of being absent. The other categories are closed on facts: every bumped package publishes (not unpublished); no ADR-0087 id covers these paths and this diff adds none (not registered / already-registered); and the narrowed surface is a runtime boot function, not an interface or a type (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING** accept-set narrowing, shipped as `minor` under the repo's launch-window convention for breaking changes.
  
  **`@objectstack/verify` — one composition rule.** For one configuration, `bootStack(config, opts)` now mounts what `objectstack serve` mounts from it, so an app's tests boot the composition its users get:
  
  - **The providers the app's `requires` names**, by `serve`'s own reader and table (top-level `requires`, otherwise each package body's), plus the always-on providers a mounted plugin hard-depends on. An app no longer lists them in `extraPlugins` by hand.
  - **The plugins in the app's own `plugins` array**, by `serve`'s rule for an entry: an instance is mounted as written, a plain bundle is wrapped into `AppPlugin`, a package name is loaded from the app's root (`hostRoot`).
  - **The caller wins by identity.** An `extraPlugins` instance takes precedence over a `requires` provider it is (exact `name` or class name) and over an app plugin with the same `name`; that app plugin is not mounted. `security` and `analytics` instances take precedence over an app plugin of the same `name` the same way.
  - **`hostRoot` is the app's root** in the two places `serve` uses the config's directory: the automation service's `packageRoot` (where a declarative connector's package-relative file ref is read) — now also when `automation: true` asks for the service — and the root a string `plugins` entry is resolved from. A suite that does not run from the app's directory passes it.
  - **Offline CI.** An app whose `plugins` array wires the marketplace-facing `@objectstack/cloud-connection` plugins gets them mounted, pointed at `OS_CLOUD_URL` (by default the public catalog). Set `OS_CLOUD_URL=off` in the test environment, before the configuration module is imported, to keep the suite offline.
  
  **What now fails that booted before (the narrowing).**
  
  - **A second live boot of the same configuration object is refused** with `code: 'RESOURCE_CONFLICT'`, `status: 409`, and so is a copy (`{ ...config }`) that carries an app-plugin instance a live boot mounted: the instances in a `plugins` array are module-level, and two kernels must not share them. Live means until `stop()` resolves. Remedy: `stop()` the first stack before booting again; or share one boot with `bootStackOnce(config, opts)`; or, to keep two stacks of one app live at once, boot the second on a configuration built again (call its builder once more, or import a fresh module instance of it). A `{ ...config }` spread is not a configuration of its own: a live boot keeps references into the configuration's nested definitions.
  - **An app `plugins` entry that cannot be loaded or registered fails the boot**, naming the entry (`plugins[i]`) and its remedy. `serve` logs such an entry and boots on; a test boot does not, so a plugin the app declares is never silently absent from its tests.
  - **A provider or app plugin that refuses to start fails the boot** where the fixed plugin set never mounted it — for example a declarative connector whose package-relative file ref does not resolve from `hostRoot`.
  
  **`@objectstack/core`** exports the pieces both boots read: `CAPABILITY_PROVIDERS`, `CapabilitySpec`, `CapabilityIdentities` and `providesCapability` (the `requires` token → provider table and its exact identity match); `stackDeclaredCapabilities`, `resolveStackCollection`, `declaredPackageEntries`, `stackPackageBodies` and `collectFromPackageBodies` (the package-owned collection reader); and `materializeStackPlugin` with `StackPluginLoaders` (what a `plugins` entry becomes).
  
  **`@objectstack/cli`**: `os verify` boots the app anchored at the directory holding its config (`hostRoot`), as `serve` anchors it, so `os verify --app path/to/objectstack.config.ts` run from another directory reads the app's package-relative files (a declarative connector's spec, a string `plugins` entry) and resolves `--multi-tenant`'s organizations package from the app, not from the working directory. `serve` itself does not change: `Serve.CAPABILITY_PROVIDERS` and `Serve.providesCapability` are handles over the `@objectstack/core` declarations, the stack-collection readers are re-exported from there, and `serve`'s `plugins` loop reads the entry rule from there.
- fbb065f: feat(verify): the handle gains a door to the automation engine's condition evaluator
  
  Clause-②: yes (widening)
  
  An app's tests can evaluate a flow condition on the booted stack's own evaluator through the in-process handle, so a suite no longer calls the booted kernel's `automation` service by hand for a condition's truth table.
  
  - **`stack.automation.evaluateCondition(condition, variables)`** calls the booted `automation` service's `evaluateCondition`, the method a flow's start gate, its edges and its `decision` branches are decided by. It resolves with the engine's boolean, unchanged. It is for a truth table over variable shapes no write produces.
  - **`condition`** takes the shapes the engine takes, and is handed over as given: an envelope (`{ dialect: 'cel', source }`) or a string, which the engine reads as CEL; a `{var}` hole is refused as the brace trap, and a `template` or `flow` envelope is refused too (the legacy template dialect is deleted in this release). The engine's own flow sites hand the evaluator an envelope (a start node's string `condition` and a `decision` branch's `expression` are wrapped as `{ dialect: 'cel', source }`, and an edge's condition already is one), so pass the envelope to model any of them.
  - **`variables`** is a plain object. Each own key becomes one entry of the `Map` the engine takes: `{ record, previous }` binds `record` and `previous`.
  - **Refusals are not the handle's.** A condition the engine cannot evaluate rejects with the engine's own error, never `false`. On a stack with no automation service it rejects with the kernel's own `SERVICE_NOT_REGISTERED` error, whose `serviceName` is `'automation'` (`isServiceNotRegisteredError` from `@objectstack/core` answers `true`). Boot with `automation: true`, or have the app declare `requires: ['automation']`. No error code is added.
- 27f0d83: feat(verify): `bootStack(config, { artifact })` boots the compiled artifact as the app, so a test runs each hook's and action's lowered `body` in the sandbox, as a deployment does
  
  Clause-②: yes (widening)
  
  `objectstack build` lowers each inline hook `handler` and action `target` it can into a metadata-only `body`, and a deployment runs that body in the runtime's QuickJS sandbox, against the sandbox's `ctx`. `bootStack` mounted the source configuration only, so a handle test ran the function in-process, and a handler that refuses once lowered passed every test.
  
  - **`BootOptions.artifact`** names the compiled `objectstack.json`: a path, resolved against `hostRoot` (so `'dist/objectstack.json'` names the app's own build), or an `http(s)://` URL. The artifact is read by the runtime's own artifact loader (`loadArtifactBundle`, with the options every artifact boot reads it with) and mounted as the app, in place of `config`. `AppPlugin` binds each hook's `body` ahead of its `handler`, through the same sandbox runner every artifact boot uses, so every door (`hooks.run`, `actions.run`, `api`, …) runs what the build shipped.
  - **A refused body answers as the body-only path answers.** The handle rejects with the sandbox's `SandboxError`, which carries a `code` and `status` the body declared on its throw. A body that crashes (a `TypeError`) carries none, and REST answers it `500` `INTERNAL_ERROR`. For example, a handler that writes to `ctx.dispatch.scope` passes in-process and refuses every insert once lowered, because the sandbox hands a body `ctx.dispatch` without `scope`.
  - **The rest of the stack is still composed from `config`**: its `requires`, its own `plugins`, its declared default profile, its datasources. `objectstack serve <config>` composes the same way. So `config` is the configuration the artifact was built from.
  - **A local artifact gets its `objectstack-runtime.*.mjs` merged**, so a callable the build could not lower runs in-process from it, as under `objectstack start`. `objectstack build --strict-body` refuses such a callable at build time, and its artifact is body-only.
  - **Refused before anything boots**, each with its `code` and `status`: an artifact that cannot be loaded (`RESOURCE_NOT_FOUND`, 404; the boot never falls back to the source), an artifact built from another app (`RESOURCE_CONFLICT`, 409), and a configuration carrying `onEnable` (`INVALID_REQUEST`, 400). No artifact carries `onEnable`; for a configuration that mounts no plugin instance of its own, `objectstack serve <config>` grafts it from the configuration module, a `@objectstack/cli` rule this package does not re-derive. No error code is added.
  - The handle lowers nothing: build the artifact first. A stale artifact boots stale bodies.
- a8f24b0: feat(verify): the handle gains a door that observes the writes the engine receives, a hook's refused write included
  
  Clause-②: yes (widening)
  
  An app's tests can see what a hook handed the engine through the in-process handle, so a suite no longer wraps the booted engine's write methods in a spy to find a refused write, to wait for a fire-and-forget hook, or to stage a refusal.
  
  - **`stack.observeWrites(fn)`** runs `fn` and resolves with every insert, update and delete the booted engine received meanwhile, in the order each reached it. Each entry (`ObservedWrite`) carries `object`, `operation`, the payload (`data`), the update or delete selection (`where`), `multi`, the execution context the write carried (`context`), and the engine's answer (`outcome`): `pending`, then `resolved` with its result, or `refused` with the error the engine threw, unchanged, and that error's own `code`.
  - **What it is.** One global middleware on the engine's own chain (`registerMiddleware`), added on the first call. It passes every operation on unchanged and decides nothing. So it sits after the write gates the boot registered. Every write those gates let through is recorded, from any door (`hooks.run`, `seed`, a flow, a route, a hook's `ctx.api`), and so is every refusal the engine raises past them: a declared validation rule (`VALIDATION_FAILED`), a hook's throw, a unique conflict (`DUPLICATE_RECORD`). A write a gate refuses, the permission check among them, never reaches it and leaves no entry. Its refusal still reaches whoever made the write.
  - **An outcome is the engine's answer to that call, not a statement about stored rows.** A write an `after*` hook refuses was refused after the driver wrote, and its row can stay. Read rows back with `stack.rows`.
  - **The window is time, not cause.** A write the stack makes for its own reasons while `fn` runs is recorded too, so filter by `object`.
  - **An `async: true` hook.** Its write reaches the engine after the write that fired it has returned. `fn` is handed the live observation (`WriteObservation`), and `observation.settled(match)` resolves with the first write `match` accepts once the engine has answered it. It rejects after `timeoutMs` (default 2000), naming every write observed, or when the observation closes first. A hook that writes nothing leaves nothing to observe.
  - **Staging a refusal.** Arrange one the engine makes itself: seed the row that already holds a unique value the hook will write, or set up the state a declared validation rule refuses. The handle has no switch that refuses a write in the engine's place.
  - A `fn` that is not a function, a `match` that is not a function, and a `timeoutMs` that is not a positive number are refused with `code: 'INVALID_REQUEST'`, `status: 400`. A rejection of `fn` is rethrown unchanged once the observation has closed. No error code is added.
  - New exported types: `ObservedWrite`, `ObservedWriteOutcome`, `WriteObservation`.
- b4ce5e2: feat(verify): `hooks.run` takes the system principal on an insert and a delete, so a user-less record trigger can be driven
  
  Clause-②: yes (widening)
  
  An app's tests can drive a record-change flow fired by a write with no user (an integration's or a system job's insert or delete) through the in-process handle, so a suite no longer hands a flow a record through the booted kernel's `automation` service by hand.
  
  - **`hooks.run(object, 'insert' | 'delete', input, { system: true })`** is the engine's own `insert` / `delete` under `{ isSystem: true }`, the same call the person's write makes with only the context changed. `{ system: true }` on `update` is unchanged. No permission gate applies. The bound hooks still run (they see `session.isSystem` and no `userId`), declared validations still refuse, and the record-change trigger fires the object's flows with no trigger user.
  - **A record the engine no longer holds.** A system (or a person's) delete hands a `record-after-delete` flow the row's pre-image as `record` and as `previous`, and by then the engine no longer holds the row: the flow's `get_record` of that id finds nothing. A `record-before-delete` flow on the same delete still finds it.
  - **Not `seed`.** `seed(object, rows)` also runs as the system, and it sets `skipTriggers`, so it fires no record-change flow: use it for end-state fixture data, and `{ system: true }` for a write the app should react to.
  - A call naming both callers (`{ as: token, system: true }`) is still refused with `code: 'INVALID_REQUEST'`, `status: 400`, before anything is written. Every other refusal is the engine's own error, unchanged: assert on its `code` and `status`.
- 5910b5e: feat(verify): the handle gains a system-context update door and a predicate update door
  
  Clause-②: yes (widening)
  
  An app's tests reach two more engine write paths through the in-process handle, so a suite no longer calls the booted kernel's `objectql` service by hand for them.
  
  - **The system principal on an update.** `hooks.run(object, 'update', { id, ...fields }, { system: true })` writes one row by id under `{ isSystem: true }`, the context a system job or an integration writes under. No permission gate applies. The bound hooks still run (they see `session.isSystem` and no `userId`), declared validations still refuse, and the record-change trigger fires its flows with no trigger user. The new type is `AsSystem` (`{ system: true }`), exported beside `AsUser`.
    - `{ system: true }` beside an `as` token is refused with `code: 'INVALID_REQUEST'`, `status: 400` before anything is written. Fixture rows are still `seed(object, rows)`, which also skips record triggers. (`insert` and `delete` take `{ system: true }` too: see the system insert and delete entry.)
  - **The predicate update.** `hooks.updateWhere(object, where, data, opts)` is the engine's own predicate path, `update(object, data, { where, multi: true, context })`. It writes one payload to every row `where` selects and resolves with the affected-row count. The engine dispatches `beforeUpdate` and `afterUpdate` once per matched row, each bound to that row's own pre-image as `previous`, so record-change flows evaluate and fire per row. No REST door reaches this path: `POST /data/:object/updateMany` writes by id. The caller is `{ as: token }` or `{ system: true }`.
    - It refuses with `code: 'INVALID_REQUEST'`, `status: 400`, before the engine is touched, a `where` that is not an object, and a call the engine's own update dispatch would write by id: a `where` that names only an `id`, or an `id` in `data` beside a `where` that selects by nothing else. Write one row by id through `hooks.run(object, 'update', { id, ...fields }, opts)`. An `id` inside a larger predicate (`{ id, status: 'open' }`) stays a predicate update. An `id` in `data` beside a real predicate is refused by the engine itself, as it is on every caller.
  
  Every other refusal from either door is the engine's own error, unchanged: assert on its `code` and `status`.
- a6f3a13: fix(verify)!: `hooks.run(object, 'delete', …)` resolves with what the engine's `delete` answers, not with a row
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (runtime-interface-only packages/verify/src/handle.ts#VerifyHandle) One TypeScript-only declaration moves, and it is not metadata: the `hooks.run` member of the published `VerifyHandle` interface, whose `delete` answer narrows from a row to the engine's own declared delete answer. No spec key, authorable spelling, Zod schema, export name or stored shape moves, and no runtime behaviour changes, so `objectstack migrate meta` has nothing to rewrite. The party affected is a TypeScript author who read a field of a delete's answer: the compiler names that read at their own call site, and the body says what to assert instead. The other categories are closed on facts: the package publishes (not `unpublished`); no ADR-0087 id covers a test handle's return type, and this diff adds none (not `registered` / `already-registered`); and the member was typed with the named `EngineRow` at the merge base, which predicate 4 reads as concrete, not erased (not `type-surface-only`). -->
  
  **BREAKING** for TypeScript code that reads the answer of a `hooks.run` delete. It ships as `minor` under the launch-window convention for breaking changes. No runtime behaviour changes.
  
  `hooks.run(object, 'delete', { id }, opts)`, for a person (`{ as }`) and for the system (`{ system: true }`), was declared to resolve with a row (`Promise<EngineRow>`). The engine's `delete` answers `true` for the row it removed. So a test that read a field of the answer type-checked, and then read `undefined`.
  
  **What `hooks.run` declares now.** Both overloads are generic over the operation.
  
  - An `insert` or an `update` resolves with the row, as before.
  - A `delete` resolves with the engine's own declared delete answer, `boolean | number`. It is read off `ObjectQL['delete']` rather than re-declared, and a `hooks.run` delete, which is always by id, answers `true`.
  - A call whose operation is the union `'insert' | 'update' | 'delete'` still type-checks, and resolves with the union of the answers.
  
  **If your code read a field of a delete's answer.** That read was always `undefined` at run time, and it is now a compile error. Assert the answer itself, `expect(await stack.hooks.run(object, 'delete', { id }, opts)).toBe(true)`. If the test needs the deleted row, read it with `stack.rows(object, { id })` before the delete.
- be16feb: feat(verify): `flows.run` takes the system principal, `{ system: true }`, and starts the flow the way its own trigger does
  
  Clause-②: yes
  
  `flows.run(name, params, { system: true })` is a new overload beside `flows.run(name, params, { as })`. Nothing is removed, and the `{ as }` overload answers as before.
  
  - **What it does.** It calls the booted `automation` service's own `execute(name, { params, callerParamKeys: [] })`, in process. That is the call the schedule trigger's tick makes when it fires a flow. No HTTP route is involved, and no caller is resolved, admitted or refused. The engine applies the flow's own `runAs`, as it does for a run its trigger fired.
  - **Why.** The trigger route, `POST /automation/:name/trigger`, refuses a self-triggered flow declared `runAs: 'system'` (`type` `autolaunched`, `record_change` or `schedule`) to every caller, the platform admin included, with `PERMISSION_DENIED` / `403`. That refusal is unchanged. So an app had no kit door to start its own scheduled flow in a test, and had to call the automation service by hand.
  - **What it answers.** The same `FlowRun` the `{ as }` overload answers: the engine's result unchanged, plus `flowName`. A run that paused goes straight back to `flows.resume`. The engine answers a run that did not succeed with a result, not a throw, and this overload hands that result back unchanged: `success: false`, with `status: 'failed'` for a run that failed, a `code` for a refusal before dispatch (such as `FLOW_DISABLED`), and no `code` for an unknown flow name. Assert on `success` before asserting on the flow's side effects.
  - **What the context leaves out.** `params` are the trigger's seeds: like the tick, the context names no caller-supplied keys, so a `screen` node takes none of them as its submission. The context carries no `event`, no user and no organization. A schedule binding that declares an acting organization runs as that organization on a real tick; this overload does not read the binding.
  - **One caller.** A call that names both `as` and `system: true` is refused with `INVALID_REQUEST` / `400` before anything runs, as `hooks.run` refuses it.
  
  ```ts
  const run = await stack.flows.run('case_sla_monitor', {}, { system: true });
  expect(run.success).toBe(true);
  
  // The trigger door still refuses a person, the admin included.
  await expect(stack.flows.run('case_sla_monitor', {}, { as: admin }))
    .rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  ```

### Patch Changes

- f7eb860: fix(verify): the CRUD stage reads a refused create's whole answer before it calls the create a hard failure
  
  Clause-②: no
  
  - **A long validation message is `needs-fixture` again.** The stage used to cut a refused create's body to 280 characters and then look for the validation code in that cut. The `/data` door answers a validation refusal as `{ error, code, fields, object }`, with the app-authored message first, so a message long enough pushed `"code":"VALIDATION_FAILED"` past the cut. The object was then reported `create-failed`, a hard failure that makes `os verify` exit 1, although the app's own rule had refused the auto-derived record.
  - **The verdict reads the whole body.** When the body is JSON, the stage reads the envelope's `code`: `VALIDATION_FAILED` on a 400 is `needs-fixture`. A body that is not JSON, or has no string `code`, is matched against the full text with the stage's original pattern.
  - **Unchanged:** the stored `detail` still holds at most 280 characters, and the rule is the same: a 400 validation answer is `needs-fixture`, and anything else is `create-failed`.
  
  A patch: the stage reads the same answer correctly. No export, accepted value or published shape changes.
- 0253192: Grants name their permission set, with no `sys_permission_set` row read (ADR-0131 D4)
  
  - `@objectstack/plugin-auth`: the self-registration grant names the declared set alone. Admission asks the security catalog and the activation ledger whether the set grants, and the settlement writes `{ user_id, permission_set }` with no row read, so a deployment with no `sys_permission_set` row for the set still grants it. The last-administrator guard reads which set a grant holds from its name only; writing `permission_set_id` moves no standing.
  - `@objectstack/verify`: the RLS probe persona's grant names the registered probe set alone; it no longer needs, or refuses for want of, a boot-seeded `sys_permission_set` row.
  - `@objectstack/platform-objects`: Setup's user page grants a permission set by name: the Add picker stores the set's machine name (`valueField: 'name'`, `linkField: 'permission_set'`), and the list shows the name column. The picker still lists `sys_permission_set` rows; listing the security catalog itself is a console change.
- e078506: fix(verify): the RLS probe persona is provisioned through the registry — `provisionRlsProbePersona` no longer mints a `sys_permission_set` row
  
  Clause-②: no
  
  `provisionRlsProbePersona` used to find-or-create a `sys_permission_set` row named `verify_rls_probe` and grant it. Under ADR-0131 D3/D4 a permission set's one home is the registry: the authorization resolver reads the grant's `permission_set` name and takes the definition from the security catalog, never from a row. So a row this function minted was a copy of a definition nothing read.
  
  It now:
  
  - asks the security catalog (`securityCatalogReaderOf`, the read the resolver itself uses) whether `verify_rls_probe` is registered. `rlsProbeSecurity(config)` registers it at boot;
  - reads the id of the row the boot already seeded for that registered set, because `sys_user_permission_set.permission_set_id` is still a required column;
  - writes the one grant, carrying both columns.
  
  It throws, writing nothing, when the catalog does not serve the probe set or the boot seeded no row for it. `objectstack verify --rls` reports either as a degraded probe persona and fails the run, as it already does for any provisioning failure. Fix for a caller that hits it: boot the stack with `rlsProbeSecurity(config)` as the `security` option of `bootStack`.
- 1eae21f: fix(verify): the dashboard date-window family also proves sums and derived measures, and says why an average stays out
  
  Clause-②: no (no export, option or type moves: the family reads the measures it already read, and a widget it used to exclude can now be proven or contradicted)
  
  `runDashboardWindowProofs` (and `os verify --dashboard-windows`) now judges every verdict in fixture rows, so it compares every measure whose difference can be read back as rows:
  
  - **A `sum`** is probed. Each fixture row holds the summed field to the value the CRUD derivation synthesizes for it, or to the value the widget's own selection already holds there. The sum's difference over that value is the rows the window took in. FROM: a sum-only widget was `excluded` (`no-count-measure`), and a sum beside a count was an `excluded` measure (`not-a-count`). TO: `proven` or `contradicted` like a count. A sum of a relationship path, a summed field with no synthesizable value, and a held value that is not a non-zero number are `excluded` as `count-field-unsynthesizable`, and the reason names which.
  - **A `derived` measure** (`ratio`, `sum`, `difference`, `product`) is probed through its operands, which the widget's own answer carries beside it. Each operand must be a count or a sum of the same dataset, and the fixture rows meet every operand's filter. Under each preset every operand must take in exactly the rows the window selects. The value the widget shows must equal `evaluateDerivedMeasures` (the server's own evaluator, from `@objectstack/service-analytics`) over that row's operands, or the preset is `contradicted` and the detail names both values. A derived measure over a derived one, or over a measure that is not a count or a sum, stays `excluded` (`not-a-count`), and the reason names the operand.
  - **An `avg`, `min`, `max` or `count_distinct`** stays `excluded` (`not-a-count`, or `no-count-measure` for a widget with nothing else), with a reason that says why. What a fixture row does to it depends on rows the app already holds in the window: their number for an average, their extreme for a minimum or maximum, their values for a distinct count. Nothing the widget answers reveals that, so deriving it would mean guessing the data. The reason text changes: FROM `"avg_effort" aggregates avg of effort, not a row count` TO `"avg_effort" averages effort: an average is not additive — …`.
  - The widget-level `no-count-measure` reason reads `no measure the widget selects can be compared (…)`. The `excludedKind` values are unchanged.
  - **A new `not-run` cause.** The family gives up on a preset when a sum's own total is so large that its floating-point difference cannot resolve one fixture row. That needs 2^34 times the held value, and the detail says so.
  - **Upgrading:** on an app whose dashboards bind sums or derived measures, `os verify --dashboard-windows` now probes those widgets. A window that does not reach them now fails the run (`hardFailures`), where before they were only counted as `excluded`.
- 7958bdf: No flow position reads the single-brace `{…}` template dialect any more, and its resolver is deleted (ADR-0032 Sequencing 6: "delete the single-brace resolver"). `AutomationEngine.evaluateCondition` evaluates every condition as CEL: a condition carrying a `{var}` hole is refused as the CEL brace trap, naming its source, and a `template` or `flow` envelope is refused before evaluation, where the deleted path substituted the variables and compared the text. A literal in a value slot is handed on as written: a `Date` in a code-defined flow reaches the write as the `Date`, where the deleted interpolator wrote `{}`.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (already-registered flow-value-slot-template-dialect-refused, flow-text-slot-single-brace-refused) The two step-18 D3 entries, registered on this line before this change, record the retirement of the single-brace dialect from every value and text position; this change deletes the resolver behind those positions and the condition path no registered flow reached. No authorable flow surface changes: registerFlow and objectstack validate already refused a braced condition and a template or flow envelope at every condition slot (ADR-0032 §1a), and the residual calls the resolver kept saw literals only. No new D3 entry and no D2 conversion. -->
  
  **BREAKING**: a narrowing of a published runtime method and of published lint exports, shipped as `major` on the v18 line (`.changeset/pre.json` is open on `main` in `next` pre mode, so the release is `18.0.0-next.*`).
  
  **Why.** ADR-0032 Decision 3 keeps one template delimiter, `{{ }}`, and its Sequencing 6 deletes the single-brace resolver. The earlier changes on this line retired the dialect position by position — every value slot, the text slots, each CRUD filter operand — so the resolver's last readers were two calls that saw literals only and a condition path that only a direct call reached.
  
  **What changes.**
  
  - **Conditions.** `AutomationEngine.evaluateCondition(condition, variables, context?)` reads every condition as CEL — bare text, an envelope with `dialect: 'cel'`, or one naming no dialect. The template path it kept for a string carrying a `{var}` hole is deleted: such a string is refused as a CEL fault that names its source and says not to wrap field references in `{…}`, and an envelope with `dialect: 'template'` or `dialect: 'flow'` is refused before evaluation. `registerFlow` already refused both at every condition slot (a start node's `condition`, an edge `condition`, a `decision` branch's `expression`, a screen field's `visibleWhen`), so no registered flow changes. What changes is a direct caller: a plugin calling the method, or `@objectstack/verify`'s `stack.automation.evaluateCondition`, which hands the condition over as given.
  - **Value-slot literals.** A literal in a value slot — a `fields`, `input` or `templateData` value, an `assignment` value in any of its three shapes, a `notify` recipient, an `http` `body`, a screen's `defaults`, `defaultValue` or `recordId` — is handed on as a copy of what was written (arrays and plain objects copied, every other value as it is). The deleted interpolator walked every object's own entries, so a `Date` written in a code-defined flow reached the write as `{}`; it reaches it as the `Date`.
  - **`@objectstack/lint`.** `validateFlowTemplatePaths` reads the `{{ }}` holes of a node's strings and no single-brace token; a CRUD node's `filter` is not scanned, since each operand is a value slot that renders no template. So `flow-template-unknown-field` and `flow-template-lookup-traversal` report only `warning` now: their `error` at a filter operand, and every finding on a single-brace token, are gone, and the value-slot and text-slot judges refuse those tokens at the same doors as `expression-invalid`. Messages and hints spell a hole `{{ record.x }}`. `flow-double-brace-interpolation` and `flow-bare-dollar-reference`, at a string outside every value slot, text slot and declared literal (a plugin node's own config, a `connector_action` input), say the value is read as written, where they prescribed a `{var}` token nothing reads. The lint's mirror of the retired grammar is removed with its exports.
  - **`@objectstack/spec`.** The `FlowSchema` example's `connector_action` input holds a literal, since nothing reads a token there. The upgrade guide's step-18 text-slot entry says no other flow string reads the single-brace dialect, where it said every other one kept it, and its value-slot entry names every value slot the retirement reached on this line, where it named only the `assignment` values and the CRUD `fields` map.
  
  ## FROM → TO
  
  | you wrote | write instead | what changes |
  |:--|:--|:--|
  | `engine.evaluateCondition('{amount} > 100', vars)` | `engine.evaluateCondition('amount > 100', vars)` | the template substituted text and compared it; CEL compares the values and fails the run on an absent variable |
  | `"{status} == 'open'"`, `'{status} == open'` | `"status == 'open'"` | a string literal is quoted |
  | `{ dialect: 'template', source: "{flag} == true" }`, `dialect: 'flow'` | `{ dialect: 'cel', source: 'flag == true' }` | — |
  | `classifyFlowTemplateToken(inner)` (`@objectstack/lint`) | `valueSlotTemplateRefusals(value)` / `textSlotTemplateRefusal(text)` (`@objectstack/spec/automation`), which refuse a token with the spelling that replaces it | the grammar it classified is read by nothing |
  | `FLOW_TEMPLATE_DATE_FUNCTIONS`, `FLOW_TEMPLATE_VALUE_FUNCTIONS` | the CEL stdlib: `isoDate(today())`, `isoDatetime(now())`, `round`, `floor`, `ceil`, `abs`, `min`, `max` | — |
  | `FlowTemplateTokenVerdict` | nothing: the judges' reading of the retired grammar is internal to `@objectstack/spec` | — |
  
  **The one-line fix: write a condition as CEL, without `{…}` around a reference.**
  
  **Who is affected, measured.** In this repository at the base: no braced condition and no `template` or `flow` condition envelope in `examples/`, the docs or any package source; the deleted path's own pins in `@objectstack/service-automation` (`engine.test.ts`, `nested-region-parity.test.ts`) and `@objectstack/verify`'s door test are re-pinned to the refusal here. No authored `Date` literal in a flow was found; a compiled artifact serialises one to text, so only a flow handed to `registerFlow` in code carried one. Neither repository imports the removed lint exports. hotcrm at `0f84c9c` carries no braced condition and no `connector_action` input; its flows still author the single-brace dialect at value and text positions earlier changes on this line refuse, which its own upgrade migrates.
  
  ### The kit
  
  - **The engine.** `AutomationEngine.evaluateCondition` (`@objectstack/service-automation`): the template path, its hole discriminator and its text comparison are deleted. The value-slot resolvers' literal arm and the `assignment` executor copy a literal (`copyLiteral`, `builtin/value-slot-map.ts`). The single-brace interpolator (`interpolate`, `interpolateString`, `resolveToken`, its function table and `FlowExpressionFunctionError`), which the package did not export, is deleted with its tests.
  - **The lint.** `validateFlowTemplatePaths` and the two wrong-syntax hints (`lint-flow-patterns.ts`); `classifyFlowTemplateToken`, `FLOW_TEMPLATE_DATE_FUNCTIONS`, `FLOW_TEMPLATE_VALUE_FUNCTIONS` and `FlowTemplateTokenVerdict` are removed.
  - **The verify handle.** `stack.automation.evaluateCondition`'s documentation states the engine's reading: CEL, a `{var}` hole refused.
  - **ADR-0087.** No new entry: the step-18 D3 entries `flow-value-slot-template-dialect-refused` and `flow-text-slot-single-brace-refused` record the retirement.
- 37c7114: docs(verify): `hooks.run` names the anonymous public-form door a booted stack already serves
  
  Clause-②: no
  
  An app's web-to-lead or web-to-case branch runs on an anonymous public-form submission, and a booted stack already serves that write: it is the form's own route, `api('/forms/:slug/submit', { method: 'POST', body })` with no token. `bootStack` mounts that route, and the in-process handle has no method for it, by design: its one owner is `@objectstack/rest`. Nothing changes in what the package does. `hooks.run`'s documentation now names the door, so a suite reaches it instead of calling the engine with a hand-built guest context.
  
  What the door does, as the package's own tests now pin it on a booted stack:
  
  - It hands the engine the route's own context: the form's one-object grant, the `guest_portal` permission set, and `anonymous`. There is no user and no system principal.
  - A bound hook sees no session and no user, so an app's guest branch runs, and the record-change trigger fires the object's flows with no trigger user.
  - It keeps only the fields the form collects and answers `201` with `{ id }`. Read the row back with `rows(object, { id })`.
  - An unknown slug, or a form that is shared but not anonymous, is answered `404` with `code: 'FORM_NOT_FOUND'`, and nothing is written.
- 1e62f71: Inbound mail lands as a capability: `requires: ['mailbox']` registers the mirrored message `sys_mail_message`, its record links `sys_mail_association` and the mailbox directory `sys_mailbox`, with an unassociated pool restricted to mailbox owners and the new `manage_mailboxes` capability
  
  Clause-②: yes (widening)
  
  - **`@objectstack/spec`.** Two closed vocabularies each gain one entry; every stack and permission set that parsed before parses unchanged.
    - **`mailbox`** is a platform capability token (`PLATFORM_CAPABILITY_TOKENS`, provider `@objectstack/service-mailbox`, open edition). It is not on the always-on slate: an app that wants mailboxes declares `requires: ['mailbox']`.
    - **`manage_mailboxes`** is a curated organization capability (`PLATFORM_CAPABILITIES`), held by default by platform administrators (`ADMIN_FULL_ACCESS_CAPABILITIES`). Its holder reads the mailbox directory, and every mirrored message and association of its organization past the mail read gates, the unassociated pool included. Object grants and field-level security still apply to a holder.
  - **`@objectstack/service-mailbox`** (new). `MailboxServicePlugin` owns the three objects (ADR-0029 D1/D2: registered only where the capability is required) and installs two read gates on the data middleware, so a list's `total` agrees with its rows:
    - `sys_mail_message`, the RFC 5322 mirror of one inbound message (participants, Message-ID and threading headers, subject, text and HTML bodies, attachments as `sys_attachment` rows). A row is served to a caller who can read a record one of its associations names, to the owner of the mailbox it arrived in, or to a `manage_mailboxes` holder. A message no record matched (`association_state: 'unassociated'`) is therefore refused to an ordinary member as not found (`404 RECORD_NOT_FOUND`), never shown organization-wide.
    - `sys_mail_association`, one row per (message, record) link with the participant address and email field that matched. A row is served to a caller who can read the record it names, or to a `manage_mailboxes` holder.
    - `sys_mailbox`, the mailbox's address and owner, served only to a `manage_mailboxes` holder (`requiredPermissions`).
    - All three are `engine-owned` and the data API serves `get` and `list` only. The HTML body is plain text (`textarea`), never rendered markup. Nothing writes these rows yet: the IMAP connector and the ingest engine, which stamp associations from the email fields an app flags with `mailAssociation`, ship next in this package.
  - **`@objectstack/core`.** `resolveReadableParentIds` ("which of these parent records can the caller read", one caller-scoped engine read per parent object) is exported, so every parent-derived read gate asks the one evaluator. `CAPABILITY_PROVIDERS` gains the `mailbox` row.
  - **`@objectstack/plugin-security`.** `organization_admin` (and its derived no-bypass variant) holds `manage_mailboxes`: an organization administrator reads its own organization's mailboxes and pool.
  - **`@objectstack/plugin-audit`, `@objectstack/service-storage`.** The comment, activity, ledger and attachment gates import `resolveReadableParentIds` from `@objectstack/core` instead of carrying their own copies. The two copies were byte-identical, so no gate's answer changes.
  - **`@objectstack/cli`, `@objectstack/verify`.** Both depend on `@objectstack/service-mailbox`, so `objectstack serve` and `bootStack` mount the provider an app's `requires: ['mailbox']` names. The ADR-0131 organization-ownership inventory carries a row for each new object.
- de24373: fix(verify): `bootStack` composes the artifact-less `MetadataPlugin` that `objectstack serve` gives a host configuration, so a stack's declared `apis` endpoints answer under the harness as they answer under `serve` (#23088)
  
  Clause-②: no
  
  `bootStack`'s `metadata` slot was the kernel's in-memory fallback, which has no endpoint matcher (`matchEndpoint`). So every `apis` endpoint a stack declared answered `404 ENDPOINT_NOT_FOUND` in a test boot while `objectstack serve` of the same stack served it, and the boot logged `AppPlugin`'s "no endpoint matcher" warning. The harness now composes `@objectstack/metadata`'s `MetadataPlugin` the way `serve` composes it for a host configuration: no artifact, `bootstrap: 'lazy'`, and `rootDir` set to `BootOptions.hostRoot`. It reads none of the stack, so `AppPlugin` stays the single registrar of the stack's metadata.
  
  - A declared endpoint answers as it does under `serve`: `401` without a session where it is `authRequired`, and its declared answer with one. An undeclared path under the same mount keeps the bare `404`.
  - A `MetadataPlugin` you pass in `BootOptions.extraPlugins`, or one your app declares in its own `plugins`, takes the composed one's place. Pass your own to boot an artifact-backed one.
  - Two other answers of a test boot move with the slot: `GET /api/v1/discovery` reports the `metadata` service as `available` instead of `degraded`, and `GET /api/v1/dev/metadata-events` (the development-only metadata reload stream, mounted because `bootStack` boots in the development posture) answers `200` instead of `404`, as under `objectstack dev`. The `GET /api/v1/meta/TYPE` answers are unchanged, measured over 22 types on the showcase and CRM examples.
- b4d573a: fix(spec,core): the rolling `last_7_days`, `last_30_days` and `last_90_days` presets close on today, at the spec's prescription table, the save door's refusal and the analytics preset arm
  
  Clause-②: no (no accept set widens: the three rolling windows gain the inclusive `{today}` end every calendar preset already has)
  
  The three rolling windows were the open arm of `DATE_RANGE_PRESET_MACRO_WINDOWS`: `['{30_days_ago}', null]`, prescribed as `{ $gte: '{30_days_ago}' }`. A `$gte`-only window has no upper bound, so on a column that carries future dates (a close date, a due date) "last 30 days" also counted every later day. Measured on a `date` field with one row dated today−5 and one dated today+5: that window counted 2, while the console's preset lowering and the analytics preset arm counted 1.
  
  - `DATE_RANGE_PRESET_MACRO_WINDOWS` now closes every rolling window on `{today}`: `last_7_days` is `['{7_days_ago}', '{today}']`, and `last_30_days` and `last_90_days` follow the same shape. That is the inclusive last-day end every calendar preset already uses, and the extent the console's lowering already selects. The table's declared type narrows to match, `readonly [start: string, end: string]` (it was `end: string | null`). A reader that compared `end` with `null` still compiles; that branch can no longer be taken.
  - The save door's refusal of a bare preset comparand (`bareDateRangePresetComparandMessage`, and the `filter-preset-comparand` lint verdict that quotes it) now prescribes the closed window. For `last_30_days` it says: write `{ $between: ['{30_days_ago}', '{today}'] }`, where it used to say `{ $gte: '{30_days_ago}' }`.
  - `@objectstack/core`'s `resolveAnalyticsDateRangePreset`, the preset arm behind `timeDimensions[].dateRange`, selects the same extent. A rolling window now stops before tomorrow begins in the reference timezone, exactly as `today` does, with `endExclusive: true`. It used to end at the reference instant, so it dropped rows stamped later today. Its ends keep this module's own "the day the window stops before" spelling (`tomorrow`). Every preset this resolver returns is now `endExclusive: true`, and a caller's explicit `[a, b]` window keeps its inclusive reading, as before.
  - The semantic migration entry `filter-preset-ordering-comparand-refused`, which `spec-changes.json` and `os migrate meta` carry, now names `{ $between: ["{30_days_ago}", "{today}"] }` as the window for `last_30_days` in its replacement, where it named `{ $gte: "{30_days_ago}" }`.
  
  If you followed the old refusal and authored `{ $gte: '{N_days_ago}' }` for a rolling preset, add `$lte: '{today}'`, or write the `$between` pair above, to stop counting future-dated rows.
- d65826f: fix: framework writes on tenant-column objects name the organization they can derive (ADR-0131 D9)
  
  Clause-②: yes (widening)
  
  A write on a tenant-column object with no organization is derived under `single` and refused under a wall (ADR-0131 D9). Before the engine stops letting such writes through, each of these producers now names the organization it can derive itself. Under `single` that is the Default Organization, which is the owner the engine would derive anyway, so no reader changes. Under a wall the row names an organization only where the producer has one. The rows it cannot attribute are written exactly as before.
  
  - **`@objectstack/plugin-auth`.** The self-registration grant (`sys_user_permission_set`) and the auth mails about a user (verification, password reset, account invitation, magic link, change-email notice → `sys_email`) read one derivable organization: the `tenancy` service's `defaultOrgId()`. Under `single` that is the Default Organization. Under a wall it is none, because the registrant belongs to no organization yet. The verification and reset mails used to persist with no organization even under `single`.
  - **`@objectstack/plugin-audit`.** An activity row (`sys_activity`) about a record with no organization of its own (a `sys_user`, a platform setting), written with no session organization (a sign-up), takes the Default Organization under `single`. The record's own organization and then the session's still win. The ledger's `tenant_id` attribution is unchanged. New optional `AuditWriterOptions.getDefaultOrganizationId()`; `AuditPlugin` wires it to the `tenancy` service.
  - **`@objectstack/service-settings`.** The `sys_secret` ciphertext and the `sys_setting_audit` history row of a `tenant` or `user` value carry that value's organization, which is the same owner as its `sys_setting` row. A `global` value's rows name none. New optional `organization_id` on `SettingsSecretStore.insert`'s row and `organizationId` on `SettingsAuditWriter.write`'s entry; the built-in writers persist them. A failed `sys_setting_audit` write is now reported at `error`, not `warn`: the settings write succeeds while its history row is lost. The first report names the consequence and the fix. `buildSettingAuditWriter`'s optional logger argument keeps every sink it accepted (none, `{}`, or one with an optional `warn`) and additionally takes a sink that carries `error`. It reports through `error` when the sink has it, else through `warn`.
  - **`@objectstack/verify`.** The RLS probe and position personas' grants (`sys_user_permission_set`, `sys_user_position`) belong to the organization the persona is a member of (the Default Organization under `single`). They used to be written with an explicit `organization_id: null`. A persona that belongs to no organization, or to several, names none.
- Updated dependencies [5a871e4]
- Updated dependencies [f8ef144]
- Updated dependencies [fc34d00]
- Updated dependencies [fc34d00]
- Updated dependencies [fc34d00]
- Updated dependencies [ffba02e]
- Updated dependencies [b27f8de]
- Updated dependencies [29d0ed3]
- Updated dependencies [29d0ed3]
- Updated dependencies [1b40780]
- Updated dependencies [d11fa8c]
- Updated dependencies [d11fa8c]
- Updated dependencies [d11fa8c]
- Updated dependencies [666283a]
- Updated dependencies [ca426cb]
- Updated dependencies [4ad3ce5]
- Updated dependencies [f72ce93]
- Updated dependencies [8016a9d]
- Updated dependencies [df9d07e]
- Updated dependencies [913fd6d]
- Updated dependencies [8eac321]
- Updated dependencies [de43524]
- Updated dependencies [7d45c8e]
- Updated dependencies [a5a781b]
- Updated dependencies [04669a4]
- Updated dependencies [92ce3af]
- Updated dependencies [073b1b2]
- Updated dependencies [b61353f]
- Updated dependencies [9a7838e]
- Updated dependencies [191e043]
- Updated dependencies [b12e16a]
- Updated dependencies [fbafb85]
- Updated dependencies [35450f0]
- Updated dependencies [6464df3]
- Updated dependencies [23dae89]
- Updated dependencies [c395405]
- Updated dependencies [29527f2]
- Updated dependencies [7c7741d]
- Updated dependencies [1e8b628]
- Updated dependencies [65a8eeb]
- Updated dependencies [5018fc3]
- Updated dependencies [31e0735]
- Updated dependencies [bfc1539]
- Updated dependencies [12d1476]
- Updated dependencies [7c2eab9]
- Updated dependencies [bd6dab0]
- Updated dependencies [3b8e2b1]
- Updated dependencies [54159fd]
- Updated dependencies [14ccb1d]
- Updated dependencies [8fd3944]
- Updated dependencies [7879391]
- Updated dependencies [c0803b0]
- Updated dependencies [d117382]
- Updated dependencies [0ca8180]
- Updated dependencies [4bc3bec]
- Updated dependencies [1f949da]
- Updated dependencies [1f949da]
- Updated dependencies [71a8b5e]
- Updated dependencies [ecb7b44]
- Updated dependencies [41edf73]
- Updated dependencies [1c1144f]
- Updated dependencies [014863d]
- Updated dependencies [60571dd]
- Updated dependencies [b9d0c48]
- Updated dependencies [f7005cb]
- Updated dependencies [3983965]
- Updated dependencies [7e7e605]
- Updated dependencies [39e93b9]
- Updated dependencies [99e4eaa]
- Updated dependencies [9b2953d]
- Updated dependencies [3230d66]
- Updated dependencies [3230d66]
- Updated dependencies [0c910d5]
- Updated dependencies [21301a3]
- Updated dependencies [1366740]
- Updated dependencies [f7546a4]
- Updated dependencies [25e16ab]
- Updated dependencies [605b3e2]
- Updated dependencies [7282a95]
- Updated dependencies [5cb6e6e]
- Updated dependencies [7697ddc]
- Updated dependencies [4be7281]
- Updated dependencies [5fcc794]
- Updated dependencies [8a058d8]
- Updated dependencies [3465ad4]
- Updated dependencies [c849af2]
- Updated dependencies [0b7286f]
- Updated dependencies [9d13b5f]
- Updated dependencies [317cddd]
- Updated dependencies [b2e7870]
- Updated dependencies [fec87e7]
- Updated dependencies [34dba5a]
- Updated dependencies [34dba5a]
- Updated dependencies [34dba5a]
- Updated dependencies [959c209]
- Updated dependencies [c28f317]
- Updated dependencies [17e4425]
- Updated dependencies [7d7943d]
- Updated dependencies [aa71c4d]
- Updated dependencies [19bb55e]
- Updated dependencies [19bb55e]
- Updated dependencies [ba8af87]
- Updated dependencies [6a49efb]
- Updated dependencies [99801d8]
- Updated dependencies [2e10c9a]
- Updated dependencies [dac99c2]
- Updated dependencies [5c9bfb0]
- Updated dependencies [0d3ea29]
- Updated dependencies [67b669e]
- Updated dependencies [0253192]
- Updated dependencies [0253192]
- Updated dependencies [0253192]
- Updated dependencies [48cca4a]
- Updated dependencies [45e206e]
- Updated dependencies [bfc15d2]
- Updated dependencies [2ff0825]
- Updated dependencies [e7e6544]
- Updated dependencies [e7e6544]
- Updated dependencies [cd3d391]
- Updated dependencies [149294c]
- Updated dependencies [990341a]
- Updated dependencies [9646991]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [c8a9783]
- Updated dependencies [9e9e6f9]
- Updated dependencies [2fbe1fd]
- Updated dependencies [60bcfe7]
- Updated dependencies [66949b7]
- Updated dependencies [d112087]
- Updated dependencies [d112087]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [8c5aa50]
- Updated dependencies [7de0265]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [6729e10]
- Updated dependencies [1920cf3]
- Updated dependencies [1920cf3]
- Updated dependencies [41d0d40]
- Updated dependencies [c52bfb4]
- Updated dependencies [f9b4217]
- Updated dependencies [eebaf3b]
- Updated dependencies [9847f87]
- Updated dependencies [78652c0]
- Updated dependencies [c7d6037]
- Updated dependencies [240890c]
- Updated dependencies [72b26ed]
- Updated dependencies [2d21b9c]
- Updated dependencies [f66fdc7]
- Updated dependencies [9fdb127]
- Updated dependencies [615c696]
- Updated dependencies [968acc8]
- Updated dependencies [111ffff]
- Updated dependencies [12b9daf]
- Updated dependencies [7958bdf]
- Updated dependencies [d85615d]
- Updated dependencies [6a06e3b]
- Updated dependencies [0e9e7b7]
- Updated dependencies [0af4f66]
- Updated dependencies [9a0401f]
- Updated dependencies [9c93ce6]
- Updated dependencies [77a94d8]
- Updated dependencies [ac9f8bd]
- Updated dependencies [879bd38]
- Updated dependencies [a7a48b7]
- Updated dependencies [b88c356]
- Updated dependencies [a3bcbcf]
- Updated dependencies [8a399b2]
- Updated dependencies [04e776b]
- Updated dependencies [1c563af]
- Updated dependencies [1c563af]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [f0022c4]
- Updated dependencies [1fb274e]
- Updated dependencies [1fb274e]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [f85a83b]
- Updated dependencies [0db5ad5]
- Updated dependencies [93125ae]
- Updated dependencies [29678f2]
- Updated dependencies [56c8844]
- Updated dependencies [5cfd866]
- Updated dependencies [d4680d2]
- Updated dependencies [56bf27a]
- Updated dependencies [e67ba80]
- Updated dependencies [c8d06a9]
- Updated dependencies [cdeabec]
- Updated dependencies [4935c66]
- Updated dependencies [c6fe02d]
- Updated dependencies [c6fe02d]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [a543e24]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [4e4111c]
- Updated dependencies [6ff6ed6]
- Updated dependencies [2b61f2d]
- Updated dependencies [d0bb78e]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [fe98cc6]
- Updated dependencies [98998ca]
- Updated dependencies [3aa0c7b]
- Updated dependencies [3aa0c7b]
- Updated dependencies [9ad3d24]
- Updated dependencies [036bf1d]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [7518ee3]
- Updated dependencies [4049cac]
- Updated dependencies [7ebbc01]
- Updated dependencies [0e9371f]
- Updated dependencies [0b7ba4d]
- Updated dependencies [0b7ba4d]
- Updated dependencies [4578c56]
- Updated dependencies [fbcbcf1]
- Updated dependencies [fbcbcf1]
- Updated dependencies [c512c25]
- Updated dependencies [ffb31fc]
- Updated dependencies [0b997ea]
- Updated dependencies [3513ac7]
- Updated dependencies [81bd9fa]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [f4069c5]
- Updated dependencies [d8d0711]
- Updated dependencies [0ee2d15]
- Updated dependencies [a45d5d8]
- Updated dependencies [4f4c4ed]
- Updated dependencies [79c35d4]
- Updated dependencies [b15f8a1]
- Updated dependencies [f6e1d49]
- Updated dependencies [f2626c7]
- Updated dependencies [e175479]
- Updated dependencies [59d993c]
- Updated dependencies [e9a1f5c]
- Updated dependencies [40a6ee5]
- Updated dependencies [e87070e]
- Updated dependencies [5910b5e]
- Updated dependencies [7098aca]
- Updated dependencies [97610a5]
- Updated dependencies [081e6a0]
- Updated dependencies [c8c803c]
- Updated dependencies [f05649f]
- Updated dependencies [e030d43]
- Updated dependencies [ca135dc]
- Updated dependencies [e36ee53]
- Updated dependencies [1884948]
- Updated dependencies [3599fef]
- Updated dependencies [8a995b8]
- Updated dependencies [54c3ce1]
- Updated dependencies [3089848]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [43fc500]
- Updated dependencies [746637e]
- Updated dependencies [00bee27]
- Updated dependencies [fdfdd7e]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [3403be8]
- Updated dependencies [f66c440]
- Updated dependencies [440bed6]
- Updated dependencies [c572fe2]
- Updated dependencies [166a94f]
- Updated dependencies [dd986d8]
- Updated dependencies [b53b949]
- Updated dependencies [b2549a8]
- Updated dependencies [7806a14]
- Updated dependencies [ee8751d]
- Updated dependencies [96e4be4]
- Updated dependencies [194a42d]
- Updated dependencies [35ef501]
- Updated dependencies [faf6348]
- Updated dependencies [ce3d0ad]
- Updated dependencies [ce3d0ad]
- Updated dependencies [e148ca9]
- Updated dependencies [557ae7c]
- Updated dependencies [f782f17]
- Updated dependencies [6a3fe25]
- Updated dependencies [7731d70]
- Updated dependencies [5495331]
- Updated dependencies [da989bb]
- Updated dependencies [3073b72]
- Updated dependencies [c76edeb]
- Updated dependencies [5b12503]
- Updated dependencies [514bf3c]
- Updated dependencies [20e7d52]
- Updated dependencies [b3a3634]
- Updated dependencies [3e72f93]
- Updated dependencies [f89b5f5]
- Updated dependencies [d25b187]
- Updated dependencies [d25b187]
- Updated dependencies [0e00d36]
- Updated dependencies [d1d42ec]
- Updated dependencies [d303b3e]
- Updated dependencies [018b077]
- Updated dependencies [0fea05f]
- Updated dependencies [e194ab4]
- Updated dependencies [86bf9ed]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [25be876]
- Updated dependencies [ed1de8c]
- Updated dependencies [b98e984]
- Updated dependencies [76bc1e0]
- Updated dependencies [a00cf99]
- Updated dependencies [a00cf99]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [18d9990]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [26aa999]
- Updated dependencies [874a38d]
- Updated dependencies [3d0eeef]
- Updated dependencies [cb3bb93]
- Updated dependencies [83b8b80]
- Updated dependencies [1b99388]
- Updated dependencies [ad14957]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [e8c6666]
- Updated dependencies [a800912]
- Updated dependencies [4b7c630]
- Updated dependencies [87cd458]
- Updated dependencies [86da194]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [156ddfa]
- Updated dependencies [1bb1da1]
- Updated dependencies [5081090]
- Updated dependencies [5081090]
- Updated dependencies [5081090]
- Updated dependencies [243dd3c]
- Updated dependencies [615cba8]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [3b5475a]
- Updated dependencies [7399080]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [b62260c]
- Updated dependencies [91f46d0]
- Updated dependencies [e5899a6]
- Updated dependencies [d7b26df]
- Updated dependencies [9859e4e]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [ec7c7e0]
- Updated dependencies [896a434]
- Updated dependencies [c74d843]
- Updated dependencies [6d5191e]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [8558668]
- Updated dependencies [0984817]
- Updated dependencies [322ff1e]
- Updated dependencies [680a86b]
- Updated dependencies [d952358]
- Updated dependencies [7b0a9c9]
- Updated dependencies [8bd0fcd]
- Updated dependencies [5fc57b3]
- Updated dependencies [fe58bbc]
- Updated dependencies [75b6d6a]
- Updated dependencies [c4e7fa5]
- Updated dependencies [c4e7fa5]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [3f0b6f2]
- Updated dependencies [b7cd1af]
- Updated dependencies [f313fbc]
- Updated dependencies [9814035]
- Updated dependencies [f9c7588]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [c11b758]
- Updated dependencies [f9ebb7d]
- Updated dependencies [bb0db13]
- Updated dependencies [efcbac7]
- Updated dependencies [51f36e7]
- Updated dependencies [31b5a5f]
- Updated dependencies [20028df]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [8532783]
- Updated dependencies [eb20c33]
- Updated dependencies [9432bac]
- Updated dependencies [6373952]
- Updated dependencies [3caae97]
- Updated dependencies [3f69471]
- Updated dependencies [87e902d]
- Updated dependencies [8bc7836]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [3d830b7]
- Updated dependencies [777eed2]
- Updated dependencies [8258181]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [3fdb92d]
- Updated dependencies [8d8f965]
- Updated dependencies [147a0d1]
- Updated dependencies [21914c3]
- Updated dependencies [6a40a09]
- Updated dependencies [1959aac]
- Updated dependencies [ed03834]
- Updated dependencies [e1deaef]
- Updated dependencies [117817e]
- Updated dependencies [4663801]
- Updated dependencies [8e4a230]
- Updated dependencies [3071d3e]
- Updated dependencies [d294951]
- Updated dependencies [6a6a4d3]
- Updated dependencies [0cbfb7c]
- Updated dependencies [7f2f081]
- Updated dependencies [4267484]
- Updated dependencies [1badd31]
- Updated dependencies [58f5c90]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [4216796]
- Updated dependencies [a22e67b]
- Updated dependencies [5f37d36]
- Updated dependencies [62ce45d]
- Updated dependencies [84c4fff]
- Updated dependencies [c5b43b6]
- Updated dependencies [6662e3f]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [0aef788]
- Updated dependencies [c40a0dd]
- Updated dependencies [bb7ccde]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [646303e]
- Updated dependencies [e9bc60b]
- Updated dependencies [52ff308]
- Updated dependencies [d1f082d]
- Updated dependencies [8464380]
- Updated dependencies [8c10776]
- Updated dependencies [8024e12]
- Updated dependencies [c4b84ad]
- Updated dependencies [252a582]
- Updated dependencies [abf8655]
- Updated dependencies [f931e76]
- Updated dependencies [1912af4]
- Updated dependencies [0511341]
- Updated dependencies [a3d47c2]
- Updated dependencies [21c8644]
- Updated dependencies [dfb3ba2]
- Updated dependencies [e5f9f01]
- Updated dependencies [76815b9]
- Updated dependencies [4d1e4a8]
- Updated dependencies [d4aaeaf]
- Updated dependencies [5d63c37]
- Updated dependencies [dc93781]
- Updated dependencies [4cc3ff9]
- Updated dependencies [20949e7]
- Updated dependencies [3d6392f]
- Updated dependencies [c056979]
- Updated dependencies [4f68ba1]
- Updated dependencies [3490bf5]
- Updated dependencies [920bc12]
- Updated dependencies [107853c]
- Updated dependencies [543b33d]
- Updated dependencies [b529a5c]
- Updated dependencies [1623faf]
- Updated dependencies [b4d573a]
- Updated dependencies [3c1a046]
- Updated dependencies [6f4c518]
- Updated dependencies [08b38cb]
- Updated dependencies [bae5841]
- Updated dependencies [87d0619]
- Updated dependencies [917b1a0]
- Updated dependencies [d9d7edd]
- Updated dependencies [4e0838d]
- Updated dependencies [d45d0e9]
- Updated dependencies [cb9841a]
- Updated dependencies [b60eb78]
- Updated dependencies [60f9baf]
- Updated dependencies [f5ef054]
- Updated dependencies [0d34066]
- Updated dependencies [0c3db0f]
- Updated dependencies [8d3dd6f]
- Updated dependencies [8ed3786]
- Updated dependencies [584e737]
- Updated dependencies [37510aa]
- Updated dependencies [c857a93]
- Updated dependencies [01d5034]
- Updated dependencies [f24574a]
- Updated dependencies [e790cfc]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [09ef77c]
- Updated dependencies [5d3018d]
- Updated dependencies [404fc47]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [3d231ba]
- Updated dependencies [301eec6]
- Updated dependencies [572ecfb]
- Updated dependencies [5547ad4]
- Updated dependencies [94924e0]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [24e064f]
- Updated dependencies [0f05907]
- Updated dependencies [5e725b8]
- Updated dependencies [05e3b8e]
- Updated dependencies [6d96721]
- Updated dependencies [086fa46]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [c245986]
- Updated dependencies [28e294f]
- Updated dependencies [775ed65]
- Updated dependencies [0be162c]
- Updated dependencies [02a691a]
- Updated dependencies [e4ec6ec]
- Updated dependencies [fc1a55a]
- Updated dependencies [fc1a55a]
- Updated dependencies [b1e9280]
- Updated dependencies [b1e9280]
- Updated dependencies [05ab9ef]
- Updated dependencies [e1cefa5]
- Updated dependencies [1d79556]
- Updated dependencies [c980d11]
- Updated dependencies [0ecac96]
- Updated dependencies [b9dbc3d]
- Updated dependencies [07b27b3]
- Updated dependencies [d0c09e4]
- Updated dependencies [3fed1eb]
- Updated dependencies [1692cd1]
- Updated dependencies [0d784da]
- Updated dependencies [be50633]
- Updated dependencies [73c7dc4]
- Updated dependencies [8693110]
- Updated dependencies [ad5a7d7]
- Updated dependencies [dd29bbe]
- Updated dependencies [dd29bbe]
- Updated dependencies [6f21216]
- Updated dependencies [2372e0a]
- Updated dependencies [5afa1e0]
- Updated dependencies [56b2612]
- Updated dependencies [1418de4]
- Updated dependencies [7a96bf8]
- Updated dependencies [a35f7a6]
- Updated dependencies [daafae6]
- Updated dependencies [650933e]
- Updated dependencies [d1e2841]
- Updated dependencies [3f0a307]
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [cac0be8]
- Updated dependencies [1f3ac4f]
- Updated dependencies [57994c3]
- Updated dependencies [1eac7ad]
- Updated dependencies [70d4c06]
- Updated dependencies [989aa48]
- Updated dependencies [b1cfa3d]
- Updated dependencies [23e689d]
- Updated dependencies [9fcea20]
- Updated dependencies [0fb55fc]
- Updated dependencies [19c554d]
- Updated dependencies [5bb9a83]
- Updated dependencies [bc0538a]
- Updated dependencies [f606ba2]
- Updated dependencies [d176b0a]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [c5dd7fc]
- Updated dependencies [c263588]
- Updated dependencies [ee0e115]
- Updated dependencies [a6d0715]
- Updated dependencies [7c6b7f4]
- Updated dependencies [4feb2d0]
- Updated dependencies [f7cd580]
- Updated dependencies [c9810dd]
- Updated dependencies [9f81260]
- Updated dependencies [e611e2b]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [b513343]
- Updated dependencies [1ac24f2]
- Updated dependencies [0a052e6]
- Updated dependencies [30c33e3]
- Updated dependencies [7e6e4e1]
- Updated dependencies [462dff3]
- Updated dependencies [8044f4d]
- Updated dependencies [cd86e41]
- Updated dependencies [ae0ca66]
- Updated dependencies [c03077e]
- Updated dependencies [3bc407d]
- Updated dependencies [69351e9]
- Updated dependencies [395ca21]
- Updated dependencies [76560a1]
- Updated dependencies [4c21e57]
- Updated dependencies [9e0945c]
- Updated dependencies [23d0bc7]
- Updated dependencies [7428da0]
- Updated dependencies [069fd40]
- Updated dependencies [6ee483c]
- Updated dependencies [b55be42]
- Updated dependencies [abb6df0]
- Updated dependencies [5b6c257]
- Updated dependencies [0b1179f]
- Updated dependencies [941c78a]
- Updated dependencies [8776119]
- Updated dependencies [74b4362]
- Updated dependencies [f7a5ebe]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9d4fb3c]
- Updated dependencies [c5cf546]
- Updated dependencies [9cb9d95]
- Updated dependencies [cf07168]
- Updated dependencies [f846cc2]
- Updated dependencies [34b740f]
- Updated dependencies [30ce56e]
- Updated dependencies [2e0e451]
- Updated dependencies [94114c1]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [0cfd0c4]
- Updated dependencies [ae4dfaf]
- Updated dependencies [099cc9d]
- Updated dependencies [77efc66]
- Updated dependencies [747c8e9]
- Updated dependencies [6422da5]
- Updated dependencies [6422da5]
- Updated dependencies [8f4260f]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [67e8792]
- Updated dependencies [2e15620]
- Updated dependencies [0cb45e9]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [b74434c]
- Updated dependencies [f7af839]
- Updated dependencies [bbdfc05]
- Updated dependencies [605aa01]
- Updated dependencies [a33f3d5]
- Updated dependencies [d050a8f]
- Updated dependencies [9e797a8]
- Updated dependencies [b25d98a]
- Updated dependencies [75ced06]
- Updated dependencies [5fb8d15]
- Updated dependencies [2054a08]
- Updated dependencies [5c2ac83]
- Updated dependencies [a237d7f]
- Updated dependencies [4ffdebe]
- Updated dependencies [03ac4ec]
- Updated dependencies [33228c5]
- Updated dependencies [5e97907]
- Updated dependencies [d731b89]
- Updated dependencies [19955fb]
- Updated dependencies [905f57b]
- Updated dependencies [aefab7c]
- Updated dependencies [66d2757]
- Updated dependencies [c7168ac]
- Updated dependencies [44fe210]
- Updated dependencies [e246f06]
- Updated dependencies [a65a59b]
- Updated dependencies [b75129f]
- Updated dependencies [b0a1df0]
- Updated dependencies [6e43b7b]
- Updated dependencies [6dede7a]
- Updated dependencies [727091c]
- Updated dependencies [62f959d]
- Updated dependencies [c1c0a90]
- Updated dependencies [ab3ba2c]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [62c4441]
- Updated dependencies [f792290]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [544b8d7]
- Updated dependencies [45e6001]
- Updated dependencies [e46ce7b]
- Updated dependencies [d702b18]
- Updated dependencies [a06f0d4]
- Updated dependencies [a06f0d4]
- Updated dependencies [a19b2a7]
- Updated dependencies [9f024d8]
- Updated dependencies [9975c26]
- Updated dependencies [2ac0616]
- Updated dependencies [2ac0616]
- Updated dependencies [2ac0616]
- Updated dependencies [5a9a80b]
- Updated dependencies [1489952]
- Updated dependencies [04fd88a]
- Updated dependencies [aaaeeac]
- Updated dependencies [8eccf51]
- Updated dependencies [8a88901]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [99e9d29]
- Updated dependencies [70cfb12]
- Updated dependencies [aa31569]
- Updated dependencies [8259ea0]
- Updated dependencies [9040945]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [1bf5f6e]
- Updated dependencies [1bf5f6e]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [2bcd406]
- Updated dependencies [2bcd406]
- Updated dependencies [58a2faa]
- Updated dependencies [e74ec56]
- Updated dependencies [58a2faa]
- Updated dependencies [2bcd406]
- Updated dependencies [e74ec56]
- Updated dependencies [af284b0]
- Updated dependencies [cbfa5e4]
- Updated dependencies [14a8bd2]
- Updated dependencies [77e9f79]
- Updated dependencies [83dfbc0]
- Updated dependencies [9822b05]
- Updated dependencies [889bf12]
- Updated dependencies [7a8733f]
- Updated dependencies [1e001c7]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [e15897c]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [d79dc48]
- Updated dependencies [1173017]
- Updated dependencies [8baeda5]
- Updated dependencies [5da2e88]
- Updated dependencies [51ad8e4]
- Updated dependencies [ec749fb]
- Updated dependencies [c4526a7]
- Updated dependencies [fa26308]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [62e2b6d]
- Updated dependencies [01fafde]
- Updated dependencies [370833a]
- Updated dependencies [2f569a9]
- Updated dependencies [69147ab]
- Updated dependencies [3a734e0]
- Updated dependencies [6868514]
- Updated dependencies [ba5bfe9]
- Updated dependencies [26501ae]
- Updated dependencies [9112bcd]
- Updated dependencies [31e7d0b]
- Updated dependencies [94e60c0]
- Updated dependencies [94e60c0]
- Updated dependencies [538f923]
- Updated dependencies [9524666]
- Updated dependencies [d65826f]
- Updated dependencies [741aa85]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [cf16a0d]
- Updated dependencies [cf540a7]
- Updated dependencies [cf540a7]
- Updated dependencies [d8e11b5]
- Updated dependencies [44a5011]
- Updated dependencies [adb7910]
- Updated dependencies [adb7910]
- Updated dependencies [f573976]
- Updated dependencies [f573976]
- Updated dependencies [2a1e48a]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [2ec6827]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [71fa166]
- Updated dependencies [4d12b23]
- Updated dependencies [4d12b23]
- Updated dependencies [ff48407]
- Updated dependencies [e22defb]
- Updated dependencies [45bec43]
- Updated dependencies [964a237]
- Updated dependencies [b7a688e]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
- Updated dependencies [8311650]
- Updated dependencies [8311650]
- Updated dependencies [de70e97]
- Updated dependencies [74c4b34]
- Updated dependencies [e040b8c]
- Updated dependencies [f451a59]
- Updated dependencies [ba95607]
- Updated dependencies [b53b949]
- Updated dependencies [ea9fd99]
- Updated dependencies [1e44436]
- Updated dependencies [2acff87]
- Updated dependencies [299a2c6]
- Updated dependencies [325a92e]
- Updated dependencies [e23eccb]
- Updated dependencies [bf492c8]
- Updated dependencies [c7a3234]
- Updated dependencies [cdf3777]
  - @objectstack/core@18.0.0
  - @objectstack/objectql@18.0.0
  - @objectstack/plugin-webhooks@18.0.0
  - @objectstack/spec@18.0.0
  - @objectstack/plugin-security@18.0.0
  - @objectstack/platform-objects@18.0.0
  - @objectstack/service-automation@18.0.0
  - @objectstack/plugin-approvals@18.0.0
  - @objectstack/plugin-audit@18.0.0
  - @objectstack/service-analytics@18.0.0
  - @objectstack/plugin-sharing@18.0.0
  - @objectstack/runtime@18.0.0
  - @objectstack/service-settings@18.0.0
  - @objectstack/plugin-email@18.0.0
  - @objectstack/plugin-auth@18.0.0
  - @objectstack/rest@18.0.0
  - @objectstack/metadata@18.0.0
  - @objectstack/service-storage@18.0.0
  - @objectstack/types@18.0.0
  - @objectstack/service-datasource@18.0.0
  - @objectstack/plugin-hono-server@18.0.0
  - @objectstack/service-realtime@18.0.0
  - @objectstack/service-messaging@18.0.0
  - @objectstack/mcp@18.0.0
  - @objectstack/service-sms@18.0.0
  - @objectstack/trigger-api@18.0.0
  - @objectstack/service-mailbox@18.0.0
  - @objectstack/service-package@18.0.0
  - @objectstack/service-job@18.0.0
  - @objectstack/plugin-pinyin-search@18.0.0
  - @objectstack/service-cache@18.0.0
  - @objectstack/service-queue@18.0.0
  - @objectstack/trigger-record-change@18.0.0
  - @objectstack/trigger-schedule@18.0.0

## 18.0.0-next.5

### Patch Changes

- Updated dependencies [9847f87]
- Updated dependencies [8ed3786]
- Updated dependencies [fa26308]
- Updated dependencies [01fafde]
- Updated dependencies [26501ae]
- Updated dependencies [9112bcd]
- Updated dependencies [94e60c0]
- Updated dependencies [94e60c0]
- Updated dependencies [9524666]
- Updated dependencies [adb7910]
- Updated dependencies [adb7910]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [2ec6827]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [4d12b23]
- Updated dependencies [4d12b23]
- Updated dependencies [ff48407]
- Updated dependencies [45bec43]
- Updated dependencies [964a237]
- Updated dependencies [b7a688e]
  - @objectstack/plugin-sharing@18.0.0-next.5
  - @objectstack/plugin-hono-server@18.0.0-next.5
  - @objectstack/spec@18.0.0-next.5
  - @objectstack/objectql@18.0.0-next.5
  - @objectstack/runtime@18.0.0-next.5
  - @objectstack/plugin-security@18.0.0-next.5
  - @objectstack/plugin-auth@18.0.0-next.5
  - @objectstack/rest@18.0.0-next.5
  - @objectstack/platform-objects@18.0.0-next.5
  - @objectstack/mcp@18.0.0-next.5
  - @objectstack/service-datasource@18.0.0-next.5
  - @objectstack/plugin-approvals@18.0.0-next.5
  - @objectstack/service-automation@18.0.0-next.5
  - @objectstack/service-package@18.0.0-next.5
  - @objectstack/service-mailbox@18.0.0-next.5
  - @objectstack/core@18.0.0-next.5
  - @objectstack/metadata@18.0.0-next.5
  - @objectstack/plugin-audit@18.0.0-next.5
  - @objectstack/plugin-email@18.0.0-next.5
  - @objectstack/plugin-webhooks@18.0.0-next.5
  - @objectstack/service-analytics@18.0.0-next.5
  - @objectstack/service-cache@18.0.0-next.5
  - @objectstack/service-job@18.0.0-next.5
  - @objectstack/service-messaging@18.0.0-next.5
  - @objectstack/service-queue@18.0.0-next.5
  - @objectstack/service-realtime@18.0.0-next.5
  - @objectstack/service-settings@18.0.0-next.5
  - @objectstack/service-sms@18.0.0-next.5
  - @objectstack/service-storage@18.0.0-next.5
  - @objectstack/trigger-api@18.0.0-next.5
  - @objectstack/trigger-record-change@18.0.0-next.5
  - @objectstack/trigger-schedule@18.0.0-next.5
  - @objectstack/types@18.0.0-next.5
  - @objectstack/plugin-pinyin-search@18.0.0-next.5

## 18.0.0-next.4

### Patch Changes

- 1eae21f: fix(verify): the dashboard date-window family also proves sums and derived measures, and says why an average stays out
  
  Clause-②: no (no export, option or type moves: the family reads the measures it already read, and a widget it used to exclude can now be proven or contradicted)
  
  `runDashboardWindowProofs` (and `os verify --dashboard-windows`) now judges every verdict in fixture rows, so it compares every measure whose difference can be read back as rows:
  
  - **A `sum`** is probed. Each fixture row holds the summed field to the value the CRUD derivation synthesizes for it, or to the value the widget's own selection already holds there. The sum's difference over that value is the rows the window took in. FROM: a sum-only widget was `excluded` (`no-count-measure`), and a sum beside a count was an `excluded` measure (`not-a-count`). TO: `proven` or `contradicted` like a count. A sum of a relationship path, a summed field with no synthesizable value, and a held value that is not a non-zero number are `excluded` as `count-field-unsynthesizable`, and the reason names which.
  - **A `derived` measure** (`ratio`, `sum`, `difference`, `product`) is probed through its operands, which the widget's own answer carries beside it. Each operand must be a count or a sum of the same dataset, and the fixture rows meet every operand's filter. Under each preset every operand must take in exactly the rows the window selects. The value the widget shows must equal `evaluateDerivedMeasures` (the server's own evaluator, from `@objectstack/service-analytics`) over that row's operands, or the preset is `contradicted` and the detail names both values. A derived measure over a derived one, or over a measure that is not a count or a sum, stays `excluded` (`not-a-count`), and the reason names the operand.
  - **An `avg`, `min`, `max` or `count_distinct`** stays `excluded` (`not-a-count`, or `no-count-measure` for a widget with nothing else), with a reason that says why. What a fixture row does to it depends on rows the app already holds in the window: their number for an average, their extreme for a minimum or maximum, their values for a distinct count. Nothing the widget answers reveals that, so deriving it would mean guessing the data. The reason text changes: FROM `"avg_effort" aggregates avg of effort, not a row count` TO `"avg_effort" averages effort: an average is not additive — …`.
  - The widget-level `no-count-measure` reason reads `no measure the widget selects can be compared (…)`. The `excludedKind` values are unchanged.
  - **A new `not-run` cause.** The family gives up on a preset when a sum's own total is so large that its floating-point difference cannot resolve one fixture row. That needs 2^34 times the held value, and the detail says so.
  - **Upgrading:** on an app whose dashboards bind sums or derived measures, `os verify --dashboard-windows` now probes those widgets. A window that does not reach them now fails the run (`hardFailures`), where before they were only counted as `excluded`.
- d65826f: fix: framework writes on tenant-column objects name the organization they can derive (ADR-0131 D9)
  
  Clause-②: yes (widening)
  
  A write on a tenant-column object with no organization is derived under `single` and refused under a wall (ADR-0131 D9). Before the engine stops letting such writes through, each of these producers now names the organization it can derive itself. Under `single` that is the Default Organization, which is the owner the engine would derive anyway, so no reader changes. Under a wall the row names an organization only where the producer has one. The rows it cannot attribute are written exactly as before.
  
  - **`@objectstack/plugin-auth`.** The self-registration grant (`sys_user_permission_set`) and the auth mails about a user (verification, password reset, account invitation, magic link, change-email notice → `sys_email`) read one derivable organization: the `tenancy` service's `defaultOrgId()`. Under `single` that is the Default Organization. Under a wall it is none, because the registrant belongs to no organization yet. The verification and reset mails used to persist with no organization even under `single`.
  - **`@objectstack/plugin-audit`.** An activity row (`sys_activity`) about a record with no organization of its own (a `sys_user`, a platform setting), written with no session organization (a sign-up), takes the Default Organization under `single`. The record's own organization and then the session's still win. The ledger's `tenant_id` attribution is unchanged. New optional `AuditWriterOptions.getDefaultOrganizationId()`; `AuditPlugin` wires it to the `tenancy` service.
  - **`@objectstack/service-settings`.** The `sys_secret` ciphertext and the `sys_setting_audit` history row of a `tenant` or `user` value carry that value's organization, which is the same owner as its `sys_setting` row. A `global` value's rows name none. New optional `organization_id` on `SettingsSecretStore.insert`'s row and `organizationId` on `SettingsAuditWriter.write`'s entry; the built-in writers persist them. A failed `sys_setting_audit` write is now reported at `error`, not `warn`: the settings write succeeds while its history row is lost. The first report names the consequence and the fix. `buildSettingAuditWriter`'s optional logger argument keeps every sink it accepted (none, `{}`, or one with an optional `warn`) and additionally takes a sink that carries `error`. It reports through `error` when the sink has it, else through `warn`.
  - **`@objectstack/verify`.** The RLS probe and position personas' grants (`sys_user_permission_set`, `sys_user_position`) belong to the organization the persona is a member of (the Default Organization under `single`). They used to be written with an explicit `organization_id: null`. A persona that belongs to no organization, or to several, names none.
- Updated dependencies [b2e7870]
- Updated dependencies [6a49efb]
- Updated dependencies [eebaf3b]
- Updated dependencies [78652c0]
- Updated dependencies [194a42d]
- Updated dependencies [bb7ccde]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [646303e]
- Updated dependencies [e9bc60b]
- Updated dependencies [52ff308]
- Updated dependencies [d1f082d]
- Updated dependencies [f5ef054]
- Updated dependencies [0d34066]
- Updated dependencies [0c3db0f]
- Updated dependencies [8d3dd6f]
- Updated dependencies [f7af839]
- Updated dependencies [a237d7f]
- Updated dependencies [03ac4ec]
- Updated dependencies [5e97907]
- Updated dependencies [b0a1df0]
- Updated dependencies [6e43b7b]
- Updated dependencies [727091c]
- Updated dependencies [62c4441]
- Updated dependencies [f792290]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [e46ce7b]
- Updated dependencies [d702b18]
- Updated dependencies [a06f0d4]
- Updated dependencies [a06f0d4]
- Updated dependencies [a19b2a7]
- Updated dependencies [9975c26]
- Updated dependencies [2ac0616]
- Updated dependencies [2ac0616]
- Updated dependencies [2ac0616]
- Updated dependencies [5a9a80b]
- Updated dependencies [1489952]
- Updated dependencies [04fd88a]
- Updated dependencies [aaaeeac]
- Updated dependencies [8eccf51]
- Updated dependencies [8a88901]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [99e9d29]
- Updated dependencies [70cfb12]
- Updated dependencies [aa31569]
- Updated dependencies [8259ea0]
- Updated dependencies [9040945]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [1bf5f6e]
- Updated dependencies [1bf5f6e]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [2bcd406]
- Updated dependencies [2bcd406]
- Updated dependencies [58a2faa]
- Updated dependencies [e74ec56]
- Updated dependencies [58a2faa]
- Updated dependencies [2bcd406]
- Updated dependencies [e74ec56]
- Updated dependencies [af284b0]
- Updated dependencies [cbfa5e4]
- Updated dependencies [14a8bd2]
- Updated dependencies [77e9f79]
- Updated dependencies [83dfbc0]
- Updated dependencies [9822b05]
- Updated dependencies [889bf12]
- Updated dependencies [7a8733f]
- Updated dependencies [1e001c7]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [e15897c]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [d79dc48]
- Updated dependencies [1173017]
- Updated dependencies [8baeda5]
- Updated dependencies [5da2e88]
- Updated dependencies [51ad8e4]
- Updated dependencies [ec749fb]
- Updated dependencies [c4526a7]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [62e2b6d]
- Updated dependencies [370833a]
- Updated dependencies [2f569a9]
- Updated dependencies [69147ab]
- Updated dependencies [3a734e0]
- Updated dependencies [6868514]
- Updated dependencies [ba5bfe9]
- Updated dependencies [31e7d0b]
- Updated dependencies [538f923]
- Updated dependencies [d65826f]
- Updated dependencies [741aa85]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [cf16a0d]
- Updated dependencies [cf540a7]
- Updated dependencies [cf540a7]
- Updated dependencies [d8e11b5]
- Updated dependencies [44a5011]
- Updated dependencies [f573976]
- Updated dependencies [f573976]
- Updated dependencies [2a1e48a]
- Updated dependencies [71fa166]
- Updated dependencies [e22defb]
  - @objectstack/core@18.0.0-next.4
  - @objectstack/plugin-security@18.0.0-next.4
  - @objectstack/plugin-auth@18.0.0-next.4
  - @objectstack/objectql@18.0.0-next.4
  - @objectstack/spec@18.0.0-next.4
  - @objectstack/plugin-sharing@18.0.0-next.4
  - @objectstack/rest@18.0.0-next.4
  - @objectstack/service-settings@18.0.0-next.4
  - @objectstack/service-storage@18.0.0-next.4
  - @objectstack/plugin-audit@18.0.0-next.4
  - @objectstack/platform-objects@18.0.0-next.4
  - @objectstack/runtime@18.0.0-next.4
  - @objectstack/plugin-hono-server@18.0.0-next.4
  - @objectstack/plugin-email@18.0.0-next.4
  - @objectstack/plugin-webhooks@18.0.0-next.4
  - @objectstack/plugin-approvals@18.0.0-next.4
  - @objectstack/mcp@18.0.0-next.4
  - @objectstack/metadata@18.0.0-next.4
  - @objectstack/plugin-pinyin-search@18.0.0-next.4
  - @objectstack/service-analytics@18.0.0-next.4
  - @objectstack/service-automation@18.0.0-next.4
  - @objectstack/service-cache@18.0.0-next.4
  - @objectstack/service-datasource@18.0.0-next.4
  - @objectstack/service-job@18.0.0-next.4
  - @objectstack/service-mailbox@18.0.0-next.4
  - @objectstack/service-messaging@18.0.0-next.4
  - @objectstack/service-package@18.0.0-next.4
  - @objectstack/service-queue@18.0.0-next.4
  - @objectstack/service-realtime@18.0.0-next.4
  - @objectstack/service-sms@18.0.0-next.4
  - @objectstack/trigger-api@18.0.0-next.4
  - @objectstack/trigger-record-change@18.0.0-next.4
  - @objectstack/trigger-schedule@18.0.0-next.4
  - @objectstack/types@18.0.0-next.4

## 18.0.0-next.3

### Patch Changes

- Updated dependencies [b15f8a1]
- Updated dependencies [4216796]
- Updated dependencies [c40a0dd]
- Updated dependencies [60f9baf]
- Updated dependencies [b9dbc3d]
- Updated dependencies [3fed1eb]
- Updated dependencies [a35f7a6]
- Updated dependencies [1eac7ad]
- Updated dependencies [9fcea20]
- Updated dependencies [f606ba2]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [ee0e115]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [0a052e6]
- Updated dependencies [ae0ca66]
- Updated dependencies [23d0bc7]
- Updated dependencies [7428da0]
- Updated dependencies [b55be42]
- Updated dependencies [abb6df0]
- Updated dependencies [5b6c257]
- Updated dependencies [0b1179f]
- Updated dependencies [8776119]
- Updated dependencies [74b4362]
- Updated dependencies [f7a5ebe]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9d4fb3c]
- Updated dependencies [c5cf546]
- Updated dependencies [9cb9d95]
- Updated dependencies [cf07168]
- Updated dependencies [f846cc2]
- Updated dependencies [34b740f]
- Updated dependencies [30ce56e]
- Updated dependencies [2e0e451]
- Updated dependencies [94114c1]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [0cfd0c4]
- Updated dependencies [ae4dfaf]
- Updated dependencies [099cc9d]
- Updated dependencies [77efc66]
- Updated dependencies [747c8e9]
- Updated dependencies [6422da5]
- Updated dependencies [6422da5]
- Updated dependencies [8f4260f]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [67e8792]
- Updated dependencies [2e15620]
- Updated dependencies [0cb45e9]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [b74434c]
- Updated dependencies [bbdfc05]
- Updated dependencies [605aa01]
- Updated dependencies [a33f3d5]
- Updated dependencies [d050a8f]
- Updated dependencies [9e797a8]
- Updated dependencies [b25d98a]
- Updated dependencies [75ced06]
- Updated dependencies [5fb8d15]
- Updated dependencies [2054a08]
- Updated dependencies [5c2ac83]
- Updated dependencies [4ffdebe]
- Updated dependencies [33228c5]
- Updated dependencies [d731b89]
- Updated dependencies [19955fb]
- Updated dependencies [905f57b]
- Updated dependencies [aefab7c]
- Updated dependencies [66d2757]
- Updated dependencies [c7168ac]
- Updated dependencies [44fe210]
- Updated dependencies [e246f06]
- Updated dependencies [a65a59b]
- Updated dependencies [b75129f]
- Updated dependencies [6dede7a]
- Updated dependencies [62f959d]
- Updated dependencies [c1c0a90]
- Updated dependencies [ab3ba2c]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [544b8d7]
- Updated dependencies [45e6001]
- Updated dependencies [9f024d8]
- Updated dependencies [cdf3777]
  - @objectstack/spec@18.0.0-next.3
  - @objectstack/service-storage@18.0.0-next.3
  - @objectstack/plugin-security@18.0.0-next.3
  - @objectstack/rest@18.0.0-next.3
  - @objectstack/runtime@18.0.0-next.3
  - @objectstack/service-job@18.0.0-next.3
  - @objectstack/service-automation@18.0.0-next.3
  - @objectstack/metadata@18.0.0-next.3
  - @objectstack/objectql@18.0.0-next.3
  - @objectstack/plugin-hono-server@18.0.0-next.3
  - @objectstack/plugin-audit@18.0.0-next.3
  - @objectstack/platform-objects@18.0.0-next.3
  - @objectstack/plugin-approvals@18.0.0-next.3
  - @objectstack/plugin-auth@18.0.0-next.3
  - @objectstack/service-messaging@18.0.0-next.3
  - @objectstack/plugin-sharing@18.0.0-next.3
  - @objectstack/service-settings@18.0.0-next.3
  - @objectstack/core@18.0.0-next.3
  - @objectstack/plugin-email@18.0.0-next.3
  - @objectstack/service-package@18.0.0-next.3
  - @objectstack/mcp@18.0.0-next.3
  - @objectstack/service-mailbox@18.0.0-next.3
  - @objectstack/plugin-webhooks@18.0.0-next.3
  - @objectstack/service-analytics@18.0.0-next.3
  - @objectstack/service-cache@18.0.0-next.3
  - @objectstack/service-datasource@18.0.0-next.3
  - @objectstack/service-queue@18.0.0-next.3
  - @objectstack/service-realtime@18.0.0-next.3
  - @objectstack/service-sms@18.0.0-next.3
  - @objectstack/trigger-api@18.0.0-next.3
  - @objectstack/trigger-record-change@18.0.0-next.3
  - @objectstack/trigger-schedule@18.0.0-next.3
  - @objectstack/types@18.0.0-next.3
  - @objectstack/plugin-pinyin-search@18.0.0-next.3

## 18.0.0-next.2

### Minor Changes

- be16feb: feat(verify): `flows.run` takes the system principal, `{ system: true }`, and starts the flow the way its own trigger does
  
  Clause-②: yes
  
  `flows.run(name, params, { system: true })` is a new overload beside `flows.run(name, params, { as })`. Nothing is removed, and the `{ as }` overload answers as before.
  
  - **What it does.** It calls the booted `automation` service's own `execute(name, { params, callerParamKeys: [] })`, in process. That is the call the schedule trigger's tick makes when it fires a flow. No HTTP route is involved, and no caller is resolved, admitted or refused. The engine applies the flow's own `runAs`, as it does for a run its trigger fired.
  - **Why.** The trigger route, `POST /automation/:name/trigger`, refuses a self-triggered flow declared `runAs: 'system'` (`type` `autolaunched`, `record_change` or `schedule`) to every caller, the platform admin included, with `PERMISSION_DENIED` / `403`. That refusal is unchanged. So an app had no kit door to start its own scheduled flow in a test, and had to call the automation service by hand.
  - **What it answers.** The same `FlowRun` the `{ as }` overload answers: the engine's result unchanged, plus `flowName`. A run that paused goes straight back to `flows.resume`. The engine answers a run that did not succeed with a result, not a throw, and this overload hands that result back unchanged: `success: false`, with `status: 'failed'` for a run that failed, a `code` for a refusal before dispatch (such as `FLOW_DISABLED`), and no `code` for an unknown flow name. Assert on `success` before asserting on the flow's side effects.
  - **What the context leaves out.** `params` are the trigger's seeds: like the tick, the context names no caller-supplied keys, so a `screen` node takes none of them as its submission. The context carries no `event`, no user and no organization. A schedule binding that declares an acting organization runs as that organization on a real tick; this overload does not read the binding.
  - **One caller.** A call that names both `as` and `system: true` is refused with `INVALID_REQUEST` / `400` before anything runs, as `hooks.run` refuses it.
  
  ```ts
  const run = await stack.flows.run('case_sla_monitor', {}, { system: true });
  expect(run.success).toBe(true);
  
  // The trigger door still refuses a person, the admin included.
  await expect(stack.flows.run('case_sla_monitor', {}, { as: admin }))
    .rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  ```

### Patch Changes

- Updated dependencies [0d3ea29]
- Updated dependencies [f9b4217]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [cb9841a]
- Updated dependencies [b60eb78]
- Updated dependencies [584e737]
- Updated dependencies [3d231ba]
- Updated dependencies [301eec6]
- Updated dependencies [5547ad4]
- Updated dependencies [94924e0]
- Updated dependencies [0f05907]
- Updated dependencies [05e3b8e]
- Updated dependencies [086fa46]
- Updated dependencies [c245986]
- Updated dependencies [0be162c]
- Updated dependencies [fc1a55a]
- Updated dependencies [fc1a55a]
- Updated dependencies [b1e9280]
- Updated dependencies [b1e9280]
- Updated dependencies [05ab9ef]
- Updated dependencies [e1cefa5]
- Updated dependencies [1d79556]
- Updated dependencies [c980d11]
- Updated dependencies [0ecac96]
- Updated dependencies [07b27b3]
- Updated dependencies [d0c09e4]
- Updated dependencies [1692cd1]
- Updated dependencies [0d784da]
- Updated dependencies [73c7dc4]
- Updated dependencies [8693110]
- Updated dependencies [ad5a7d7]
- Updated dependencies [dd29bbe]
- Updated dependencies [dd29bbe]
- Updated dependencies [6f21216]
- Updated dependencies [2372e0a]
- Updated dependencies [5afa1e0]
- Updated dependencies [56b2612]
- Updated dependencies [1418de4]
- Updated dependencies [7a96bf8]
- Updated dependencies [daafae6]
- Updated dependencies [650933e]
- Updated dependencies [d1e2841]
- Updated dependencies [3f0a307]
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [cac0be8]
- Updated dependencies [1f3ac4f]
- Updated dependencies [57994c3]
- Updated dependencies [70d4c06]
- Updated dependencies [989aa48]
- Updated dependencies [b1cfa3d]
- Updated dependencies [23e689d]
- Updated dependencies [0fb55fc]
- Updated dependencies [19c554d]
- Updated dependencies [5bb9a83]
- Updated dependencies [bc0538a]
- Updated dependencies [d176b0a]
- Updated dependencies [c5dd7fc]
- Updated dependencies [c263588]
- Updated dependencies [a6d0715]
- Updated dependencies [7c6b7f4]
- Updated dependencies [4feb2d0]
- Updated dependencies [f7cd580]
- Updated dependencies [c9810dd]
- Updated dependencies [9f81260]
- Updated dependencies [e611e2b]
- Updated dependencies [b513343]
- Updated dependencies [1ac24f2]
- Updated dependencies [30c33e3]
- Updated dependencies [7e6e4e1]
- Updated dependencies [462dff3]
- Updated dependencies [8044f4d]
- Updated dependencies [cd86e41]
- Updated dependencies [c03077e]
- Updated dependencies [3bc407d]
- Updated dependencies [69351e9]
- Updated dependencies [395ca21]
- Updated dependencies [76560a1]
- Updated dependencies [4c21e57]
- Updated dependencies [9e0945c]
- Updated dependencies [069fd40]
- Updated dependencies [6ee483c]
- Updated dependencies [941c78a]
  - @objectstack/plugin-security@18.0.0-next.2
  - @objectstack/platform-objects@18.0.0-next.2
  - @objectstack/spec@18.0.0-next.2
  - @objectstack/core@18.0.0-next.2
  - @objectstack/rest@18.0.0-next.2
  - @objectstack/runtime@18.0.0-next.2
  - @objectstack/service-mailbox@18.0.0-next.2
  - @objectstack/objectql@18.0.0-next.2
  - @objectstack/plugin-audit@18.0.0-next.2
  - @objectstack/plugin-auth@18.0.0-next.2
  - @objectstack/plugin-sharing@18.0.0-next.2
  - @objectstack/service-datasource@18.0.0-next.2
  - @objectstack/service-settings@18.0.0-next.2
  - @objectstack/service-storage@18.0.0-next.2
  - @objectstack/plugin-email@18.0.0-next.2
  - @objectstack/plugin-hono-server@18.0.0-next.2
  - @objectstack/mcp@18.0.0-next.2
  - @objectstack/metadata@18.0.0-next.2
  - @objectstack/service-automation@18.0.0-next.2
  - @objectstack/plugin-approvals@18.0.0-next.2
  - @objectstack/plugin-webhooks@18.0.0-next.2
  - @objectstack/service-job@18.0.0-next.2
  - @objectstack/service-messaging@18.0.0-next.2
  - @objectstack/service-queue@18.0.0-next.2
  - @objectstack/service-realtime@18.0.0-next.2
  - @objectstack/service-analytics@18.0.0-next.2
  - @objectstack/service-cache@18.0.0-next.2
  - @objectstack/service-package@18.0.0-next.2
  - @objectstack/service-sms@18.0.0-next.2
  - @objectstack/trigger-api@18.0.0-next.2
  - @objectstack/trigger-record-change@18.0.0-next.2
  - @objectstack/trigger-schedule@18.0.0-next.2
  - @objectstack/types@18.0.0-next.2
  - @objectstack/plugin-pinyin-search@18.0.0-next.2

## 18.0.0-next.1

### Minor Changes

- 06dbc4e: fix(verify)!: `runDashboardWindowProofs` takes no options, so the dashboard date-window run can no longer be pinned to an instant the server does not resolve on, and a run that crosses UTC midnight after it starts reports `not-run` instead of a false red
  
  `runDashboardWindowProofs(stack, token, config)` loses its fourth parameter, and `DashboardWindowProofOptions` (its only member was `now`) is retired. The server resolves a dashboard's date preset per request on its own clock, so any `now` other than the current instant made every window read `contradicted`: the option could only produce false reds, and nothing passed it.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (runtime-export-retired @objectstack/verify#DashboardWindowProofOptions) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite. What retires is one type export of `@objectstack/verify`'s published entry, `DashboardWindowProofOptions`, together with the optional fourth parameter of `runDashboardWindowProofs` that it typed. The affected party is a TypeScript caller, and the compiler at that call site delivers the break. -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  - FROM `DashboardWindowProofOptions` TO nothing (no replacement): drop the fourth argument, so `runDashboardWindowProofs(stack, token, config, { now })` becomes `runDashboardWindowProofs(stack, token, config)`.
  
  Fix: the presets resolve when the run starts, and each count measure places its fixture rows on the day it is probed. A run that crossed UTC midnight between the two judged that measure against the previous day's edges and could read it `contradicted`. That measure is now `not-run`, and its detail names both days; the widget reads `inconclusive`. The guard that catches a day turning while a measure is being probed is unchanged.

### Patch Changes

- 7958bdf: No flow position reads the single-brace `{…}` template dialect any more, and its resolver is deleted (ADR-0032 Sequencing 6: "delete the single-brace resolver"). `AutomationEngine.evaluateCondition` evaluates every condition as CEL: a condition carrying a `{var}` hole is refused as the CEL brace trap, naming its source, and a `template` or `flow` envelope is refused before evaluation, where the deleted path substituted the variables and compared the text. A literal in a value slot is handed on as written: a `Date` in a code-defined flow reaches the write as the `Date`, where the deleted interpolator wrote `{}`.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (already-registered flow-value-slot-template-dialect-refused, flow-text-slot-single-brace-refused) The two step-18 D3 entries, registered on this line before this change, record the retirement of the single-brace dialect from every value and text position; this change deletes the resolver behind those positions and the condition path no registered flow reached. No authorable flow surface changes: registerFlow and objectstack validate already refused a braced condition and a template or flow envelope at every condition slot (ADR-0032 §1a), and the residual calls the resolver kept saw literals only. No new D3 entry and no D2 conversion. -->
  
  **BREAKING**: a narrowing of a published runtime method and of published lint exports, shipped as `major` on the v18 line (`.changeset/pre.json` is open on `main` in `next` pre mode, so the release is `18.0.0-next.*`).
  
  **Why.** ADR-0032 Decision 3 keeps one template delimiter, `{{ }}`, and its Sequencing 6 deletes the single-brace resolver. The earlier changes on this line retired the dialect position by position — every value slot, the text slots, each CRUD filter operand — so the resolver's last readers were two calls that saw literals only and a condition path that only a direct call reached.
  
  **What changes.**
  
  - **Conditions.** `AutomationEngine.evaluateCondition(condition, variables, context?)` reads every condition as CEL — bare text, an envelope with `dialect: 'cel'`, or one naming no dialect. The template path it kept for a string carrying a `{var}` hole is deleted: such a string is refused as a CEL fault that names its source and says not to wrap field references in `{…}`, and an envelope with `dialect: 'template'` or `dialect: 'flow'` is refused before evaluation. `registerFlow` already refused both at every condition slot (a start node's `condition`, an edge `condition`, a `decision` branch's `expression`, a screen field's `visibleWhen`), so no registered flow changes. What changes is a direct caller: a plugin calling the method, or `@objectstack/verify`'s `stack.automation.evaluateCondition`, which hands the condition over as given.
  - **Value-slot literals.** A literal in a value slot — a `fields`, `input` or `templateData` value, an `assignment` value in any of its three shapes, a `notify` recipient, an `http` `body`, a screen's `defaults`, `defaultValue` or `recordId` — is handed on as a copy of what was written (arrays and plain objects copied, every other value as it is). The deleted interpolator walked every object's own entries, so a `Date` written in a code-defined flow reached the write as `{}`; it reaches it as the `Date`.
  - **`@objectstack/lint`.** `validateFlowTemplatePaths` reads the `{{ }}` holes of a node's strings and no single-brace token; a CRUD node's `filter` is not scanned, since each operand is a value slot that renders no template. So `flow-template-unknown-field` and `flow-template-lookup-traversal` report only `warning` now: their `error` at a filter operand, and every finding on a single-brace token, are gone, and the value-slot and text-slot judges refuse those tokens at the same doors as `expression-invalid`. Messages and hints spell a hole `{{ record.x }}`. `flow-double-brace-interpolation` and `flow-bare-dollar-reference`, at a string outside every value slot, text slot and declared literal (a plugin node's own config, a `connector_action` input), say the value is read as written, where they prescribed a `{var}` token nothing reads. The lint's mirror of the retired grammar is removed with its exports.
  - **`@objectstack/spec`.** The `FlowSchema` example's `connector_action` input holds a literal, since nothing reads a token there. The upgrade guide's step-18 text-slot entry says no other flow string reads the single-brace dialect, where it said every other one kept it, and its value-slot entry names every value slot the retirement reached on this line, where it named only the `assignment` values and the CRUD `fields` map.
  
  ## FROM → TO
  
  | you wrote | write instead | what changes |
  |:--|:--|:--|
  | `engine.evaluateCondition('{amount} > 100', vars)` | `engine.evaluateCondition('amount > 100', vars)` | the template substituted text and compared it; CEL compares the values and fails the run on an absent variable |
  | `"{status} == 'open'"`, `'{status} == open'` | `"status == 'open'"` | a string literal is quoted |
  | `{ dialect: 'template', source: "{flag} == true" }`, `dialect: 'flow'` | `{ dialect: 'cel', source: 'flag == true' }` | — |
  | `classifyFlowTemplateToken(inner)` (`@objectstack/lint`) | `valueSlotTemplateRefusals(value)` / `textSlotTemplateRefusal(text)` (`@objectstack/spec/automation`), which refuse a token with the spelling that replaces it | the grammar it classified is read by nothing |
  | `FLOW_TEMPLATE_DATE_FUNCTIONS`, `FLOW_TEMPLATE_VALUE_FUNCTIONS` | the CEL stdlib: `isoDate(today())`, `isoDatetime(now())`, `round`, `floor`, `ceil`, `abs`, `min`, `max` | — |
  | `FlowTemplateTokenVerdict` | nothing: the judges' reading of the retired grammar is internal to `@objectstack/spec` | — |
  
  **The one-line fix: write a condition as CEL, without `{…}` around a reference.**
  
  **Who is affected, measured.** In this repository at the base: no braced condition and no `template` or `flow` condition envelope in `examples/`, the docs or any package source; the deleted path's own pins in `@objectstack/service-automation` (`engine.test.ts`, `nested-region-parity.test.ts`) and `@objectstack/verify`'s door test are re-pinned to the refusal here. No authored `Date` literal in a flow was found; a compiled artifact serialises one to text, so only a flow handed to `registerFlow` in code carried one. Neither repository imports the removed lint exports. hotcrm at `0f84c9c` carries no braced condition and no `connector_action` input; its flows still author the single-brace dialect at value and text positions earlier changes on this line refuse, which its own upgrade migrates.
  
  ### The kit
  
  - **The engine.** `AutomationEngine.evaluateCondition` (`@objectstack/service-automation`): the template path, its hole discriminator and its text comparison are deleted. The value-slot resolvers' literal arm and the `assignment` executor copy a literal (`copyLiteral`, `builtin/value-slot-map.ts`). The single-brace interpolator (`interpolate`, `interpolateString`, `resolveToken`, its function table and `FlowExpressionFunctionError`), which the package did not export, is deleted with its tests.
  - **The lint.** `validateFlowTemplatePaths` and the two wrong-syntax hints (`lint-flow-patterns.ts`); `classifyFlowTemplateToken`, `FLOW_TEMPLATE_DATE_FUNCTIONS`, `FLOW_TEMPLATE_VALUE_FUNCTIONS` and `FlowTemplateTokenVerdict` are removed.
  - **The verify handle.** `stack.automation.evaluateCondition`'s documentation states the engine's reading: CEL, a `{var}` hole refused.
  - **ADR-0087.** No new entry: the step-18 D3 entries `flow-value-slot-template-dialect-refused` and `flow-text-slot-single-brace-refused` record the retirement.
- b4d573a: fix(spec,core): the rolling `last_7_days`, `last_30_days` and `last_90_days` presets close on today, at the spec's prescription table, the save door's refusal and the analytics preset arm
  
  Clause-②: no (no accept set widens: the three rolling windows gain the inclusive `{today}` end every calendar preset already has)
  
  The three rolling windows were the open arm of `DATE_RANGE_PRESET_MACRO_WINDOWS`: `['{30_days_ago}', null]`, prescribed as `{ $gte: '{30_days_ago}' }`. A `$gte`-only window has no upper bound, so on a column that carries future dates (a close date, a due date) "last 30 days" also counted every later day. Measured on a `date` field with one row dated today−5 and one dated today+5: that window counted 2, while the console's preset lowering and the analytics preset arm counted 1.
  
  - `DATE_RANGE_PRESET_MACRO_WINDOWS` now closes every rolling window on `{today}`: `last_7_days` is `['{7_days_ago}', '{today}']`, and `last_30_days` and `last_90_days` follow the same shape. That is the inclusive last-day end every calendar preset already uses, and the extent the console's lowering already selects. The table's declared type narrows to match, `readonly [start: string, end: string]` (it was `end: string | null`). A reader that compared `end` with `null` still compiles; that branch can no longer be taken.
  - The save door's refusal of a bare preset comparand (`bareDateRangePresetComparandMessage`, and the `filter-preset-comparand` lint verdict that quotes it) now prescribes the closed window. For `last_30_days` it says: write `{ $between: ['{30_days_ago}', '{today}'] }`, where it used to say `{ $gte: '{30_days_ago}' }`.
  - `@objectstack/core`'s `resolveAnalyticsDateRangePreset`, the preset arm behind `timeDimensions[].dateRange`, selects the same extent. A rolling window now stops before tomorrow begins in the reference timezone, exactly as `today` does, with `endExclusive: true`. It used to end at the reference instant, so it dropped rows stamped later today. Its ends keep this module's own "the day the window stops before" spelling (`tomorrow`). Every preset this resolver returns is now `endExclusive: true`, and a caller's explicit `[a, b]` window keeps its inclusive reading, as before.
  - The semantic migration entry `filter-preset-ordering-comparand-refused`, which `spec-changes.json` and `os migrate meta` carry, now names `{ $between: ["{30_days_ago}", "{today}"] }` as the window for `last_30_days` in its replacement, where it named `{ $gte: "{30_days_ago}" }`.
  
  If you followed the old refusal and authored `{ $gte: '{N_days_ago}' }` for a rolling preset, add `$lte: '{today}'`, or write the `$between` pair above, to stop counting future-dated rows.
- Updated dependencies [dac99c2]
- Updated dependencies [5c9bfb0]
- Updated dependencies [66949b7]
- Updated dependencies [7958bdf]
- Updated dependencies [87e902d]
- Updated dependencies [3d830b7]
- Updated dependencies [777eed2]
- Updated dependencies [8258181]
- Updated dependencies [ed03834]
- Updated dependencies [5f37d36]
- Updated dependencies [8024e12]
- Updated dependencies [1912af4]
- Updated dependencies [76815b9]
- Updated dependencies [4d1e4a8]
- Updated dependencies [d4aaeaf]
- Updated dependencies [4cc3ff9]
- Updated dependencies [c056979]
- Updated dependencies [4f68ba1]
- Updated dependencies [3490bf5]
- Updated dependencies [920bc12]
- Updated dependencies [107853c]
- Updated dependencies [543b33d]
- Updated dependencies [b529a5c]
- Updated dependencies [1623faf]
- Updated dependencies [b4d573a]
- Updated dependencies [3c1a046]
- Updated dependencies [6f4c518]
- Updated dependencies [08b38cb]
- Updated dependencies [bae5841]
- Updated dependencies [917b1a0]
- Updated dependencies [d9d7edd]
- Updated dependencies [d45d0e9]
- Updated dependencies [37510aa]
- Updated dependencies [c857a93]
- Updated dependencies [01d5034]
- Updated dependencies [f24574a]
- Updated dependencies [e790cfc]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [09ef77c]
- Updated dependencies [5d3018d]
- Updated dependencies [404fc47]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [572ecfb]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [24e064f]
- Updated dependencies [5e725b8]
- Updated dependencies [6d96721]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [28e294f]
- Updated dependencies [775ed65]
- Updated dependencies [02a691a]
- Updated dependencies [e4ec6ec]
- Updated dependencies [be50633]
- Updated dependencies [325a92e]
  - @objectstack/plugin-security@18.0.0-next.1
  - @objectstack/spec@18.0.0-next.1
  - @objectstack/platform-objects@18.0.0-next.1
  - @objectstack/core@18.0.0-next.1
  - @objectstack/objectql@18.0.0-next.1
  - @objectstack/plugin-sharing@18.0.0-next.1
  - @objectstack/service-settings@18.0.0-next.1
  - @objectstack/service-automation@18.0.0-next.1
  - @objectstack/service-mailbox@18.0.0-next.1
  - @objectstack/rest@18.0.0-next.1
  - @objectstack/runtime@18.0.0-next.1
  - @objectstack/plugin-auth@18.0.0-next.1
  - @objectstack/plugin-approvals@18.0.0-next.1
  - @objectstack/types@18.0.0-next.1
  - @objectstack/service-storage@18.0.0-next.1
  - @objectstack/service-datasource@18.0.0-next.1
  - @objectstack/plugin-webhooks@18.0.0-next.1
  - @objectstack/metadata@18.0.0-next.1
  - @objectstack/service-messaging@18.0.0-next.1
  - @objectstack/mcp@18.0.0-next.1
  - @objectstack/plugin-audit@18.0.0-next.1
  - @objectstack/plugin-email@18.0.0-next.1
  - @objectstack/plugin-hono-server@18.0.0-next.1
  - @objectstack/service-analytics@18.0.0-next.1
  - @objectstack/service-cache@18.0.0-next.1
  - @objectstack/service-job@18.0.0-next.1
  - @objectstack/service-package@18.0.0-next.1
  - @objectstack/service-queue@18.0.0-next.1
  - @objectstack/service-realtime@18.0.0-next.1
  - @objectstack/service-sms@18.0.0-next.1
  - @objectstack/trigger-api@18.0.0-next.1
  - @objectstack/trigger-record-change@18.0.0-next.1
  - @objectstack/trigger-schedule@18.0.0-next.1
  - @objectstack/plugin-pinyin-search@18.0.0-next.1

## 18.0.0-next.0

### Minor Changes

- 34dba5a: `bootStack` boots the production `single` shape: the Default Organization exists from the boot, every sign-up is its member, and the harness admin is its owner
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) A change in what the verification harness boots, following the runtime it verifies: no key of any metadata schema is removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite and no tombstone. `BootOptions.orgContext` keeps its name and type; what it asserts is described below. The package publishes (not unpublished); no ADR-0087 id covers this rule and this diff adds none (not registered / already-registered). -->
  
  **BREAKING** for fixtures that relied on an organization-less `single` boot, shipped as `minor` under the repo's launch-window convention for breaking changes (ADR-0131 D3, D11).
  
  - **What `bootStack` boots now.** Under `single`, `@objectstack/plugin-auth` creates the Default Organization before the seeds load, so every boot has one, and `bootStack` no longer turns off the platform admin's owner bind. The harness admin is the Default Organization's `owner`, every user a fixture signs up is its `member`, and their sessions carry it as the active organization. This is the shape `objectstack dev` and `objectstack serve` boot. Before, `bootStack` pinned `autoDefaultOrganization: false` and booted a `single` stack with no organization at all, a shape no deployment runs after this release.
  - **`orgContext` asserts, it no longer switches.** `orgContext: true` keeps its refusal: the boot fails when the harness admin holds no membership, and it still refuses to compose with `multiTenant`. The bind itself happens on every boot.
  - **Unchanged.** `multiTenant` boots a walled posture as before, and the open default-organization bootstrap still abstains under it.
  
  **The remedy.** A fixture that needs a principal outside the organization's `org_member` domain removes that user's membership (an administrator's act a real deployment performs) instead of booting without an organization. A fixture that minted its own `slug: 'default'` organization reads the one the boot created. A fixture that ran on `databaseDriver: 'memory'` and signs a user in meets the memory driver's tenant-scope refusal (`503`) until ADR-0131 C8; run that leg on the SQL in-memory driver.
- aa71c4d: `sys_user_permission_set` gains `permission_set`, the name of the permission set a grant holds, written beside `permission_set_id` (ADR-0131 D4)
  
  Clause-②: yes (widening)
  
  - **The column.** `permission_set` is a read-only text column, at most 100 characters, holding the `name` of the `sys_permission_set` row that `permission_set_id` points at. It is readable everywhere the grant row is readable. A grant written before this release has `NULL` here until the backfill stage rewrites it. No reader uses the column yet: the grant is still resolved from `permission_set_id`, which stays until it is dropped in a later major (ADR-0131 D10).
  - **The platform writes it, on every write that carries `permission_set_id`, for every caller.** Two `@objectstack/plugin-security` engine hooks (`beforeInsert` and `beforeUpdate` on `sys_user_permission_set`) look up the set by id and store its name. A write that sends only the id, which is how the data door and the Setup forms write, gets the name filled in.
  - **A name that names a different set is refused** with `400 VALIDATION_FAILED`, `invalid_value` at `permission_set`. This covers a name that disagrees with the id written beside it, or with the id already stored when only the name is written. For a non-system caller it also covers a name beside an id that names no set this caller's organization can see. A name that agrees is accepted. A cleared name (`null`) is not stored as a clear: the derived name is written back. Before this change the column did not exist, so a write naming it was refused with `400 INVALID_FIELD`. No write that was accepted before is refused now.
  - **Every platform grant writer writes both columns:** the organization-admin reconcile and the platform-admin promotion in `@objectstack/plugin-security`, the self-registration grant in `@objectstack/plugin-auth`, and the RLS probe persona in `@objectstack/verify`.
  - **Nothing to migrate.** No principal's grants change. To fill the column on grants written by your own code, write the set's name as `permission_set`, or leave it out and the platform fills it in. Do not write any other value there.
- 54f062b: feat(verify): the dashboard date-window family — every widget a dashboard's `dateRange` binds counts, under each preset of the picker, the rows that window selects, runnable as `os verify --dashboard-windows` (#15953)
  
  Clause-②: yes
  
  A seventh derived proof family beside `runCrudVerification`, `runRlsProofs`, `runReferenceShapeProofs`, `runDeleteBehaviorProofs`, `runUniqueScopeProofs` and `runParentWriteReachProofs`. It needs no hand-written test: from the app's own dashboards and datasets, read through the spec's own parse (`DashboardSchema`, `DatasetSchema`), it takes every dashboard that declares a `dateRange` and every widget that window binds, and asks the dataset door what each one counts.
  
  Where each half of the promise is read from:
  
  - the field a widget's window lands on is `DashboardWidgetSchema.filterBindings`' contract: `filterBindings.dateRange` names it, `false` opts the widget out (reported `unbound`), and absent means the dashboard's `dateRange.field` (`created_at` when unauthored). It resolves against the object behind the widget's dataset, as the stack registers it, and must be a `date` or `datetime` field;
  - a preset's window is `DATE_RANGE_PRESET_MACRO_WINDOWS`, the `{date-macro}` pair each of the 13 `DATE_RANGE_PRESETS` names. It is handed to `POST /analytics/dataset/query` as written (`{ $gte: '{7_days_ago}' }`, `{ $gte: '{month_start}', $lte: '{month_end}' }`), ANDed with the widget's own filter as `runtimeFilter`, and the server resolves the tokens;
  - the days a window selects, for the ground truth, are that same window resolved by `@objectstack/core`'s `resolveFilterTokens` on the caller's reference timezone (UTC unless the `ExecutionContext` carries one), first and last day inclusive.
  
  Per bound widget and count measure, fixture rows are written through the seed door on every preset's first and last day and the day either side (never after today), each stamped at UTC noon (a `date` field takes the day itself), owned by the caller, with every column the widget's filter, the dataset's filter and the measure's filter compare held to a value they select, and read back before anything is judged. The widget is asked as the signed-in caller with no window and under every preset, before and after the fixtures, so each count is a difference and the app's own rows cancel out. With no window it must count every fixture row before any window is judged. Under each preset it must count exactly the fixture rows that window selects: a widget that shows nothing there is `blank`, one that counts another number is contradicted, and one whose every preset answers what no window answers is named inert.
  
  A widget is `proven`, `contradicted` (a preset went blank or counted other rows), `failed` (the door refused or faulted on a windowed query while the widget's own query answered), `inconclusive` (a fixture could not be written or did not read back as written, the widget with no window did not count every fixture row, its own query is refused, the day turned mid-probe, or the caller's timezone is not UTC), `unbound` or `excluded` (`excludedKind` names why: no count measure, a filter the ground truth cannot model, a window on a missing or non-temporal field, an undeclared or unparsed dataset or dashboard, an object the app does not declare or the CRUD derivation cannot synthesize). `contradicted + failed` widgets are the report's `hardFailures`. An average, a sum or a derived measure is counted as excluded; a held column is an equality, an `$in`, a `$nin` or `$ne` on a field that declares its options, or `{current_user_id}`.
  
  **`@objectstack/verify` — new exports.**
  
  - `runDashboardWindowProofs(stack, token, config, { now? })` → `DashboardWindowReport`. Run it on a fresh stack of its own, as a principal that reads the dashboards' objects: it writes fixture rows.
  - `deriveDashboardWindowCases(config)`, `formatDashboardWindowReport(report)`.
  - Types: `DashboardWindowExclusion`, `DashboardWindowMeasureCase`, `DashboardWindowCase`, `DashboardWindowDashboard`, `DashboardWindowPreset`, `DashboardWindowAnswer`, `DashboardWindowPresetProbe`, `DashboardWindowMeasureResult`, `DashboardWindowWidgetStatus`, `DashboardWindowWidgetResult`, `DashboardWindowReport`, `DashboardWindowProofOptions`.
  
  ```ts
  import { bootStack, runDashboardWindowProofs, formatDashboardWindowReport } from '@objectstack/verify';
  
  const stack = await bootStack(myApp);
  const report = await runDashboardWindowProofs(stack, await stack.signIn(), myApp);
  console.log(formatDashboardWindowReport(report)); // report.presets names what each preset handed the door
  expect(report.summary.hardFailures).toBe(0);
  await stack.stop();
  ```
  
  **`@objectstack/cli` — `os verify --dashboard-windows`.** Opt-in, like `--unique-scopes` and `--parent-write-reach`, on a fresh boot of its own, as the signed-in admin. A widget that went blank or counted other rows than its window selects, or a windowed query the door refused or faulted, counts in `hardFailures` and fails the run. The `--json` document carries the report as `dashboardWindows` when the flag is given; without the flag the run and its document are unchanged.
- 9f4b652: feat(verify): the delete-behaviour family — every `deleteBehavior` a reference field declares is what a delete of the referenced record does, runnable as `os verify --delete-behaviors` (#15953)
  
  Clause-②: yes
  
  A fourth derived proof family beside `runCrudVerification`, `runRlsProofs` and `runReferenceShapeProofs`. It needs no hand-written test: from the app's own objects it takes every field whose type is in `REFERENCE_VALUE_TYPES` (`lookup`, `master_detail`, `user`, `tree`) and reads what the declaration states through the spec's own parse of the field (`FieldSchema`), which is the value a built artifact carries: a `lookup` or `tree` that authors nothing states `set_null`, an authored value is kept, and a bare `master_detail` states none. For each field it creates a fresh target record and a holder referencing it, deletes the target by id, and reads back what the engine left, through two doors: the REST data route as the signed-in caller, and the engine's own delete as the system principal.
  
  - `cascade` holds when the holder is gone with the target.
  - `set_null` holds when the holder survives and no longer references the deleted record.
  - `restrict` holds when the delete is refused with `DELETE_RESTRICTED` naming the holder's object, and both records are still there.
  - In every case a second holder, referencing another record of the same target object, must be untouched.
  
  A refusal for any other reason (a hook's veto, a validation rule, a permission) is `unattributed`, so an engine that refused every delete would not read as a proven `restrict`. A field is `proven`, `contradicted` (a delete did something else), `failed` (a door faulted), `inconclusive` (an unattributed refusal, or a fixture the app refused; the report says why), `excluded` or `not-derivable`. `contradicted + failed` is the report's `hardFailures`.
  
  Two shapes are `excluded` rather than given an expectation, because an engine rule decides what a delete does to them, not the declaration: a `set_null` on a required reference (it cannot be cleared), and a field whose parse carries no `deleteBehavior` (a bare `master_detail`, a `user`). A field is `not-derivable` when no fixture can be built from the app's metadata: its target is not an object the app declares (such as `sys_user`), it is `readonly` or `system`, or the CRUD derivation cannot synthesize its holder or target. Only by-id deletes are asked; a predicate or multi-row delete is outside the family.
  
  **`@objectstack/verify` — new exports.**
  
  - `runDeleteBehaviorProofs(stack, token, config, { doors? })` → `DeleteBehaviorReport`. Run it on a fresh stack of its own: every `restrict` probe leaves its records behind.
  - `deriveDeleteBehaviorCases(config)`, `formatDeleteBehaviorReport(report)`.
  - Types: `DeclaredDeleteBehavior`, `DeleteBehaviorCase`, `DeleteBehaviorDoor`, `DeleteBehaviorAnswer`, `DeleteBehaviorProbeResult`, `DeleteBehaviorFieldStatus`, `DeleteBehaviorFieldResult`, `DeleteBehaviorReport`, `DeleteBehaviorProofOptions`.
  
  ```ts
  import { bootStack, runDeleteBehaviorProofs, formatDeleteBehaviorReport } from '@objectstack/verify';
  
  const stack = await bootStack(myApp);
  const report = await runDeleteBehaviorProofs(stack, await stack.signIn(), myApp);
  console.log(formatDeleteBehaviorReport(report));
  expect(report.summary.hardFailures).toBe(0);
  await stack.stop();
  ```
  
  **`@objectstack/cli` — `os verify --delete-behaviors`.** Opt-in, like `--reference-shapes`, on a fresh boot of its own. A contradicted declaration, or a door that faulted, counts in `hardFailures` and fails the run. A `tree` field's delete is not honoured today (deleting the parent leaves the child's reference in place), so an app that declares one fails the run with the flag. The `--json` document carries the report as `deleteBehaviors` when the flag is given; without the flag the run and its document are unchanged.
- 965a1bf: feat(verify): the parent-derived write reach family — a write on a `controlled_by_parent` detail is admitted exactly when the caller holds that verb on the detail and can edit its master, runnable as `os verify --parent-write-reach` (#15953)
  
  Clause-②: yes
  
  A sixth derived proof family beside `runCrudVerification`, `runRlsProofs`, `runReferenceShapeProofs`, `runDeleteBehaviorProofs` and `runUniqueScopeProofs`. It needs no hand-written test: from the app's own objects it takes every object the spec's own parse (`ObjectSchema`) declares `sharingModel: 'controlled_by_parent'` with exactly one `master_detail` field, walks the chain of masters above it to the first one that governs its own rows, and asks the engine what a detail write meets as a signed-in caller: the insert, update and delete by id the REST data route makes, with the caller's context, where a refusal keeps the object and the operation it names (the REST envelope names the route's object whatever was refused). The system door bypasses authorization and is not asked.
  
  The promise is ADR-0055 §3 and its chain amendment: editing, deleting or creating a detail requires edit access to its master, and the detail's own object permission is the first door. So each write is expected admitted exactly when both halves hold:
  
  - the caller holds the verb on the detail's object — read from the server's effective permissions for the caller (`GET /auth/me/permissions`), folded by `objectPermissionGrants`;
  - the caller can edit the master — measured, never re-derived: an empty update of the master as the caller, which runs every write gate the master has, the gate above a master that is itself controlled by its parent included.
  
  The writes are made by three verifier personas whose permission sets the family authors from the app's own objects — the root master by the all-records grant (`modifyAllRecords`) with every verb on the detail; the root master readable but not editable with every verb on the detail; the all-records grant with no delete on the detail — and by one persona per position the app declares, whose capability is what the app binds to the position. Each writes under a master chain another principal owns (so the all-records grant, not ownership, is exercised) and one it owns, on a detail another principal owns and one it owns. A refusal holds only as the platform's `403 PERMISSION_DENIED` naming the detail and the operation; any other refusal (a rule, a hook's own code, a refusal on another object) is `unattributed`. An object is `proven`, `contradicted` (a write met the other answer), `failed` (a door faulted), `inconclusive`, `excluded` (no one master: none, two, an undeclared one, a cycle, or a chain at the write gate's depth bound) or `not-derivable`. `contradicted + failed` objects, plus personas that could not be provisioned, are the report's `hardFailures`.
  
  A detail two levels below its root master (a line under a quote under an account) is answered the same way: its write is admitted exactly when the caller holds the verb on the detail and may update the middle master directly, which also needs edit access to the root, and refused otherwise, so the family reports such a chain `proven`.
  
  **`@objectstack/verify` — new exports.**
  
  - `runParentWriteReachProofs(stack, config)` → `ParentWriteReachReport`. Run it on a fresh stack of its own, booted with `parentWriteReachSecurity(config)`: it signs up personas and writes, deletes and creates details. On a stack booted without it the verifier personas are reported not run, with the reason, and counted.
  - `parentWriteReachSecurity(config)` → the `SecurityPlugin` that registers the verifier personas' permission sets beside the app's declared default profile.
  - `deriveParentWriteReachCases(config)`, `formatParentWriteReachReport(report)`.
  - Types: `ParentWriteReachHop`, `ParentWriteReachCase`, `ParentWriteReachVerb`, `ParentWriteReachOwner`, `ParentWriteReachAnswer`, `ParentWriteReachProbeResult`, `ParentWriteReachReach`, `ParentWriteReachObjectStatus`, `ParentWriteReachObjectResult`, `ParentWriteReachPersona`, `ParentWriteReachReport`.
  
  ```ts
  import { bootStack, runParentWriteReachProofs, formatParentWriteReachReport, parentWriteReachSecurity } from '@objectstack/verify';
  
  const stack = await bootStack(myApp, { security: parentWriteReachSecurity(myApp) });
  const report = await runParentWriteReachProofs(stack, myApp);
  console.log(formatParentWriteReachReport(report)); // report.personas names who wrote
  expect(report.summary.hardFailures).toBe(0);
  await stack.stop();
  ```
  
  **`@objectstack/cli` — `os verify --parent-write-reach`.** Opt-in, like `--delete-behaviors` and `--unique-scopes`, on a fresh boot of its own with the verifier personas' sets registered. A write whose answer disagrees, a door that faulted, or a persona that could not be provisioned counts in `hardFailures` and fails the run. The `--json` document carries the report as `parentWriteReach` when the flag is given; without the flag the run and its document are unchanged.
  
  **The unique-scope family — one change and one correction.** `runUniqueScopeProofs` is new in this same release, and two sentences of its own entry in these notes no longer hold:
  
  - **Attribution changed.** A unique refusal that names no field is now `unattributed` where a unique `indexes[]` entry covers the probed column. That entry refuses the same second holder, naming no field either, and admits the twin, so there the refusal may be the entry's rather than the field's own declaration. This is a change to the family's attribution rule: a field-less refusal is attributed to the field only when its twin with only the probed value changed is admitted AND no unique `indexes[]` entry covers the field.
  - **How the second organization is provisioned, corrected.** The family provisions it by `signUp`, then `POST /auth/organization/create`, not by a sign-up that creates its own organization as that entry's parenthetical says.
- eab7236: feat(verify): the reference-value shape family — every client-writable reference field refuses a value that is not a record id (ADR-0104 D1), runnable as `os verify --reference-shapes` (#15953)
  
  Clause-②: yes
  
  A third derived proof family beside `runCrudVerification` and `runRlsProofs`. It needs no hand-written test: from the app's own objects it takes every field whose type is in `REFERENCE_VALUE_TYPES` (`lookup`, `master_detail`, `user`, `tree`), reads what the declaration promises from `valueSchemaFor(field, 'stored')` (a record-id string, or an array of them when the field is multi-valued), and asks the engine whether three wrong-shaped values are refused: a boolean, a number, and an embedded record object (the expanded read shape written back). A multi-valued field gets each one as an array element. Every probe is written on insert and on update, through two doors: the REST data routes as the signed-in caller, and the engine's own write as the system principal.
  
  A probe counts as refused only when the engine names the probed field in its refusal. A refusal that names something else is reported `unattributed`, so an engine that refused every write would not read as proven. A field is `proven` (every probe refused), `holes` (a probe was admitted), `failed` (a door faulted), `inconclusive` (a probe could not be attributed or written; the report says why) or `excluded` (declared `readonly` or `system`, which the caller does not write). `holes + failed` is the report's `hardFailures`.
  
  **`@objectstack/verify` — new exports.**
  
  - `runReferenceShapeProofs(stack, token, config, { doors? })` → `ReferenceShapeReport`. Run it on a fresh stack of its own: a door that admits a probe lands a row.
  - `deriveReferenceShapeCases(config)`, `referenceShapeProbeValue(kind, multiple, id)`, `formatReferenceShapeReport(report)`, `REFERENCE_SHAPE_PROBE_ID`.
  - Types: `ReferenceShapeCase`, `ReferenceShapeDoor`, `ReferenceShapeOperation`, `ReferenceShapeProbeKind`, `ReferenceShapeProbeResult`, `ReferenceShapeFieldStatus`, `ReferenceShapeFieldResult`, `ReferenceShapeReport`, `ReferenceShapeProofOptions`.
  
  ```ts
  import { bootStack, runReferenceShapeProofs, formatReferenceShapeReport } from '@objectstack/verify';
  
  const stack = await bootStack(myApp);
  const report = await runReferenceShapeProofs(stack, await stack.signIn(), myApp);
  console.log(formatReferenceShapeReport(report));
  expect(report.summary.hardFailures).toBe(0);
  await stack.stop();
  ```
  
  **`@objectstack/cli` — `os verify --reference-shapes`.** Opt-in, like `--rls`, on a fresh boot of its own. It is opt-in because the engine still admits wrong-shaped elements on a `multiple: true` `lookup` or `user` field (#22908), so an app that declares one would fail the run until the engine refuses them. A field with holes, or a door that faulted, counts in `hardFailures` and fails the run. The `--json` document carries the report as `referenceShapes` when the flag is given; without the flag the run and its document are unchanged.
- f93bf12: feat(verify): the unique-scope family — every field declared `unique` collides as its declared scope says, runnable as `os verify --unique-scopes` (#15953)
  
  Clause-②: yes
  
  A fifth derived proof family beside `runCrudVerification`, `runRlsProofs`, `runReferenceShapeProofs` and `runDeleteBehaviorProofs`. It needs no hand-written test: from the app's own objects it takes every field whose `unique` the spec's own parse of the field (`FieldSchema`) declares — the value a built artifact carries, so an `autonumber` that authors no `unique` states `'organization'` — and asks the engine what a second holder of one value meets, through two doors: the REST data route as a signed-in caller, and the engine's own write as the system principal.
  
  - **Within one organization** — by insert and by update — the second holder must be refused, whatever the scope. On a `single`-posture boot that organization is the install's one: the untenanted install, where every write lands in it.
  - **Across two organizations** — on an org-scoped boot only — the family provisions a second organization the way a user makes one (a sign-up that creates its own) and offers it the value. A `true` or `'organization'` field must admit it; a `'global'` field, or any field of an object with no organization column (`tenancy.enabled: false`), must refuse it. On a boot with one organization this leg is reported not run, with the reason, on the report's `boot`.
  
  A refusal proves the collision only when it is the platform's unique refusal (`UNIQUE_VIOLATION` at the REST door, `DUPLICATE_RECORD` at the system door) and it is this field's: it names the field, or it names none and the same record with only the probed value changed is admitted. A per-organization constraint is an expression index, which the driver reports by index name, so its refusal carries no `field`, and that twin is what attributes it. Any other refusal (an app hook's own dedupe, a validation rule, a permission, a constraint on another field) is `unattributed`, so an engine that refused every write would not read as a proven scope. A field is `proven`, `contradicted` (a second holder met something other than its scope), `failed` (a door faulted), `inconclusive`, `excluded` or `not-derivable`. `contradicted + failed` is the report's `hardFailures`.
  
  A field the caller cannot set (`readonly`, `system`, a runtime-issued `autonumber`) is probed through the system door only, which keeps an explicit value. A derived value (`formula`, `summary`) is `excluded`; a field with no fresh values to offer (a `boolean`, a `select`, a multi-valued reference, a target the app does not declare) is `not-derivable`. The population is the field-level declaration: a unique `indexes[]` entry is a different surface, with its own meaning of bare `true`, and is not in it.
  
  **`@objectstack/verify` — new exports.**
  
  - `runUniqueScopeProofs(stack, token, config, { doors? })` → `UniqueScopeReport`. Run it on a fresh stack of its own: it writes duplicates on purpose. Boot the stack with `{ multiTenant: true }` to run the cross-organization leg.
  - `deriveUniqueScopeCases(config)`, `formatUniqueScopeReport(report)`.
  - Types: `DeclaredUniqueScope`, `UniqueScopeCase`, `UniqueScopeDoor`, `UniqueScopeLeg`, `UniqueScopeOperation`, `UniqueScopeAnswer`, `UniqueScopeProbeResult`, `UniqueScopeFieldStatus`, `UniqueScopeFieldResult`, `UniqueScopeReport`, `UniqueScopeProofOptions`.
  
  ```ts
  import { bootStack, runUniqueScopeProofs, formatUniqueScopeReport } from '@objectstack/verify';
  
  const stack = await bootStack(myApp, { multiTenant: true });
  const report = await runUniqueScopeProofs(stack, await stack.signIn(), myApp);
  console.log(formatUniqueScopeReport(report)); // report.boot names the legs this boot ran
  expect(report.summary.hardFailures).toBe(0);
  await stack.stop();
  ```
  
  **`@objectstack/cli` — `os verify --unique-scopes`.** Opt-in, like `--reference-shapes` and `--delete-behaviors`, on a fresh boot of its own; with `--multi-tenant` it runs both legs. A second holder met wrongly, or a door that faulted, counts in `hardFailures` and fails the run. The `--json` document carries the report as `uniqueScopes` when the flag is given; without the flag the run and its document are unchanged.
- 7098aca: `bootStack` mounts the always-on capability slate `objectstack serve` mounts for every app, and builds each provider from the app's configuration the way `serve` builds it
  
  Clause-②: yes (narrowing: a configuration whose mail or SMS settings, or the OS_EMAIL_* / OS_SMS_* environment, name a transport that cannot deliver, now fails bootStack where it booted; widening: bootStack mounts the always-on slate objectstack serve mounts for every app and hands each provider the app's configuration, so the app's analytics cubes now reach the registry, where it mounted fewer and built them with defaults)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling or stored shape is removed, renamed or re-shaped, and no stored row is read, rewritten, converted or dropped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is the in-process verification boot of @objectstack/verify: a configuration whose mail or SMS settings (or the OS_EMAIL_* / OS_SMS_* environment) name a transport that cannot deliver now fails the boot where the provider was absent or built with defaults. The other categories are closed on facts: every bumped package publishes (not unpublished); no ADR-0087 id covers these paths and this diff adds none (not registered / already-registered); and the narrowed surface is a runtime boot function, not an interface or a type (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING** accept-set narrowing, shipped as `minor` under the repo's launch-window convention for breaking changes.
  
  **`@objectstack/verify` — the composition `serve` mounts, built the way `serve` builds it.** For one configuration, `bootStack(config, opts)` already mounted the providers the app's `requires` names and the plugins in its own `plugins` array. It now also:
  
  - **Mounts the always-on slate** `serve` mounts for every app, whether or not `requires` names it: `queue`, `job`, `cache`, `settings`, `email`, `storage`, `sms`, `sharing`, `messaging`, `analytics` and `package-registry`. Before, a slate provider was mounted only where a mounted plugin hard-depended on it, so an app's tests ran without the inbox delivery, the mail service, the file storage and the package registry its users' server has.
  - **Builds each provider from the app's configuration**, by the same rule `serve` reads: the analytics service gets the app's `analyticsCubes` (the top level, then each package body's), the email service the app's `email` block with `OS_EMAIL_*` over it, the SMS service the `sms` block with `OS_SMS_*` over it, and the storage service the `OS_STORAGE_LOCAL_ROOT` root (`.objectstack/data/uploads` under the working directory by default). Before, each was built with its own defaults: no cubes, no mail configuration. So the app's cubes now reach the analytics registry; a cube the service refuses (one over an object the API does not serve) is warned and skipped by the service, under `bootStack` as under `serve`, and no boot fails on it.
  - A caller's `extraPlugins`, `security` and `analytics` instances still take precedence by identity, and are not handed the configuration. A suite that needs a provider configured its own way (a temporary storage root, a mail transport) passes its instance in `extraPlugins`.
  - Not mounted, because they are decisions about a server process rather than about the configuration: `serve`'s MCP endpoint (`OS_MCP_SERVER_ENABLED`) and its pinyin search (`OS_SEARCH_PINYIN_ENABLED`). A suite that exercises either passes the provider in `extraPlugins`.
  
  **What now fails that booted before (the narrowing).** A provider `bootStack` constructs and cannot build fails the boot, naming the capability token and the package — whether the app declared the token or the slate appended it. `serve` logs a slate provider it cannot build and boots on; a test boot does not, so an app's tests never pass on a composition its server does not run. In practice:
  
  - a configuration whose `email` or `sms` settings, or the `OS_EMAIL_*` / `OS_SMS_*` environment of the test process, name a transport that cannot deliver (`provider: 'smtp'` with no host, `resend` / `postmark` with no API key, an unknown provider tag) is refused with the reader's own remedy. Set `OS_EMAIL_PROVIDER=log` / `OS_SMS_PROVIDER=log` in the test environment if it is not meant to send mail or SMS.
  
  **`@objectstack/core`** exports the rule both boots read: `resolveServedCapabilities` (given the tokens a stack declares, which capability tokens a served boot mounts providers for — those, `email` for a declared `auth`, the host's own defaults, the always-on slate unless the preset is `minimal`, and `job` / `queue` ahead of what schedules background work) and `resolveCapabilityArgument` (what each provider is constructed with), with their `ServedCapabilities`, `CapabilityArgumentInput` and `CapabilityArgument` types; and `resolveStorageCapabilityArg`, `resolveStorageLocalRootEnv` and `StorageCapabilityArg`, moved here from the CLI.
  
  **`@objectstack/plugin-email`** exports `resolveEmailCapabilityArg`, `resolveDeploymentAppName` and `EmailCapabilityArg`, and **`@objectstack/service-sms`** exports `resolveSmsCapabilityArg` and `SmsCapabilityArg` — the readers that build each provider from the deployment's configuration, moved from the CLI to sit beside the transport vocabulary they refuse against. `resolveCapabilityArgument` reads each off the provider module it is handed.
  
  **`@objectstack/cli`**: `serve` reads both rules from `@objectstack/core` and composes exactly what it composed before. `os migrate plan` / `apply`'s declaration boot reads the same token rule for the providers it composes (the same set as before; a declared `auth` now places `email` right after the declared tokens, as `serve` does). `os verify` boots through `bootStack`, so it now mounts the always-on slate and builds the providers from the app's configuration. The moved functions stay importable from the `serve` command module.
- 97610a5: `bootStack` composes what `objectstack serve` composes from the same configuration: the providers the app's `requires` names, and the plugins in the app's own `plugins` array
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling or stored shape is removed, renamed or re-shaped, and no stored row is read, rewritten, converted or dropped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is the in-process verification boot of @objectstack/verify: a second live boot of one configuration object is refused, and an entry of the app's own `plugins` array that cannot be loaded or registered fails the boot instead of being absent. The other categories are closed on facts: every bumped package publishes (not unpublished); no ADR-0087 id covers these paths and this diff adds none (not registered / already-registered); and the narrowed surface is a runtime boot function, not an interface or a type (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING** accept-set narrowing, shipped as `minor` under the repo's launch-window convention for breaking changes.
  
  **`@objectstack/verify` — one composition rule.** For one configuration, `bootStack(config, opts)` now mounts what `objectstack serve` mounts from it, so an app's tests boot the composition its users get:
  
  - **The providers the app's `requires` names**, by `serve`'s own reader and table (top-level `requires`, otherwise each package body's), plus the always-on providers a mounted plugin hard-depends on. An app no longer lists them in `extraPlugins` by hand.
  - **The plugins in the app's own `plugins` array**, by `serve`'s rule for an entry: an instance is mounted as written, a plain bundle is wrapped into `AppPlugin`, a package name is loaded from the app's root (`hostRoot`).
  - **The caller wins by identity.** An `extraPlugins` instance takes precedence over a `requires` provider it is (exact `name` or class name) and over an app plugin with the same `name`; that app plugin is not mounted. `security` and `analytics` instances take precedence over an app plugin of the same `name` the same way.
  - **`hostRoot` is the app's root** in the two places `serve` uses the config's directory: the automation service's `packageRoot` (where a declarative connector's package-relative file ref is read) — now also when `automation: true` asks for the service — and the root a string `plugins` entry is resolved from. A suite that does not run from the app's directory passes it.
  - **Offline CI.** An app whose `plugins` array wires the marketplace-facing `@objectstack/cloud-connection` plugins gets them mounted, pointed at `OS_CLOUD_URL` (by default the public catalog). Set `OS_CLOUD_URL=off` in the test environment, before the configuration module is imported, to keep the suite offline.
  
  **What now fails that booted before (the narrowing).**
  
  - **A second live boot of the same configuration object is refused** with `code: 'RESOURCE_CONFLICT'`, `status: 409`, and so is a copy (`{ ...config }`) that carries an app-plugin instance a live boot mounted: the instances in a `plugins` array are module-level, and two kernels must not share them. Live means until `stop()` resolves. Remedy: `stop()` the first stack before booting again; or share one boot with `bootStackOnce(config, opts)`; or, to keep two stacks of one app live at once, boot the second on a configuration built again (call its builder once more, or import a fresh module instance of it). A `{ ...config }` spread is not a configuration of its own: a live boot keeps references into the configuration's nested definitions.
  - **An app `plugins` entry that cannot be loaded or registered fails the boot**, naming the entry (`plugins[i]`) and its remedy. `serve` logs such an entry and boots on; a test boot does not, so a plugin the app declares is never silently absent from its tests.
  - **A provider or app plugin that refuses to start fails the boot** where the fixed plugin set never mounted it — for example a declarative connector whose package-relative file ref does not resolve from `hostRoot`.
  
  **`@objectstack/core`** exports the pieces both boots read: `CAPABILITY_PROVIDERS`, `CapabilitySpec`, `CapabilityIdentities` and `providesCapability` (the `requires` token → provider table and its exact identity match); `stackDeclaredCapabilities`, `resolveStackCollection`, `declaredPackageEntries`, `stackPackageBodies` and `collectFromPackageBodies` (the package-owned collection reader); and `materializeStackPlugin` with `StackPluginLoaders` (what a `plugins` entry becomes).
  
  **`@objectstack/cli`**: `os verify` boots the app anchored at the directory holding its config (`hostRoot`), as `serve` anchors it, so `os verify --app path/to/objectstack.config.ts` run from another directory reads the app's package-relative files (a declarative connector's spec, a string `plugins` entry) and resolves `--multi-tenant`'s organizations package from the app, not from the working directory. `serve` itself does not change: `Serve.CAPABILITY_PROVIDERS` and `Serve.providesCapability` are handles over the `@objectstack/core` declarations, the stack-collection readers are re-exported from there, and `serve`'s `plugins` loop reads the entry rule from there.
- fbb065f: feat(verify): the handle gains a door to the automation engine's condition evaluator
  
  Clause-②: yes (widening)
  
  An app's tests can evaluate a flow condition on the booted stack's own evaluator through the in-process handle, so a suite no longer calls the booted kernel's `automation` service by hand for a condition's truth table.
  
  - **`stack.automation.evaluateCondition(condition, variables)`** calls the booted `automation` service's `evaluateCondition`, the method a flow's start gate, its edges and its `decision` branches are decided by. It resolves with the engine's boolean, unchanged. It is for a truth table over variable shapes no write produces.
  - **`condition`** takes the shapes the engine takes, and is handed over as given: an envelope (`{ dialect: 'cel', source }`) or a string, which the engine reads as CEL unless it carries a `{var}` hole (the legacy template dialect). The engine's own flow sites hand the evaluator an envelope (a start node's string `condition` and a `decision` branch's `expression` are wrapped as `{ dialect: 'cel', source }`, and an edge's condition already is one), so pass the envelope to model any of them.
  - **`variables`** is a plain object. Each own key becomes one entry of the `Map` the engine takes: `{ record, previous }` binds `record` and `previous`.
  - **Refusals are not the handle's.** A condition the engine cannot evaluate rejects with the engine's own error, never `false`. On a stack with no automation service it rejects with the kernel's own `SERVICE_NOT_REGISTERED` error, whose `serviceName` is `'automation'` (`isServiceNotRegisteredError` from `@objectstack/core` answers `true`). Boot with `automation: true`, or have the app declare `requires: ['automation']`. No error code is added.
- 27f0d83: feat(verify): `bootStack(config, { artifact })` boots the compiled artifact as the app, so a test runs each hook's and action's lowered `body` in the sandbox, as a deployment does
  
  Clause-②: yes (widening)
  
  `objectstack build` lowers each inline hook `handler` and action `target` it can into a metadata-only `body`, and a deployment runs that body in the runtime's QuickJS sandbox, against the sandbox's `ctx`. `bootStack` mounted the source configuration only, so a handle test ran the function in-process, and a handler that refuses once lowered passed every test.
  
  - **`BootOptions.artifact`** names the compiled `objectstack.json`: a path, resolved against `hostRoot` (so `'dist/objectstack.json'` names the app's own build), or an `http(s)://` URL. The artifact is read by the runtime's own artifact loader (`loadArtifactBundle`, with the options every artifact boot reads it with) and mounted as the app, in place of `config`. `AppPlugin` binds each hook's `body` ahead of its `handler`, through the same sandbox runner every artifact boot uses, so every door (`hooks.run`, `actions.run`, `api`, …) runs what the build shipped.
  - **A refused body answers as the body-only path answers.** The handle rejects with the sandbox's `SandboxError`, which carries a `code` and `status` the body declared on its throw. A body that crashes (a `TypeError`) carries none, and REST answers it `500` `INTERNAL_ERROR`. For example, a handler that writes to `ctx.dispatch.scope` passes in-process and refuses every insert once lowered, because the sandbox hands a body `ctx.dispatch` without `scope`.
  - **The rest of the stack is still composed from `config`**: its `requires`, its own `plugins`, its declared default profile, its datasources. `objectstack serve <config>` composes the same way. So `config` is the configuration the artifact was built from.
  - **A local artifact gets its `objectstack-runtime.*.mjs` merged**, so a callable the build could not lower runs in-process from it, as under `objectstack start`. `objectstack build --strict-body` refuses such a callable at build time, and its artifact is body-only.
  - **Refused before anything boots**, each with its `code` and `status`: an artifact that cannot be loaded (`RESOURCE_NOT_FOUND`, 404; the boot never falls back to the source), an artifact built from another app (`RESOURCE_CONFLICT`, 409), and a configuration carrying `onEnable` (`INVALID_REQUEST`, 400). No artifact carries `onEnable`; for a configuration that mounts no plugin instance of its own, `objectstack serve <config>` grafts it from the configuration module, a `@objectstack/cli` rule this package does not re-derive. No error code is added.
  - The handle lowers nothing: build the artifact first. A stale artifact boots stale bodies.
- a8f24b0: feat(verify): the handle gains a door that observes the writes the engine receives, a hook's refused write included
  
  Clause-②: yes (widening)
  
  An app's tests can see what a hook handed the engine through the in-process handle, so a suite no longer wraps the booted engine's write methods in a spy to find a refused write, to wait for a fire-and-forget hook, or to stage a refusal.
  
  - **`stack.observeWrites(fn)`** runs `fn` and resolves with every insert, update and delete the booted engine received meanwhile, in the order each reached it. Each entry (`ObservedWrite`) carries `object`, `operation`, the payload (`data`), the update or delete selection (`where`), `multi`, the execution context the write carried (`context`), and the engine's answer (`outcome`): `pending`, then `resolved` with its result, or `refused` with the error the engine threw, unchanged, and that error's own `code`.
  - **What it is.** One global middleware on the engine's own chain (`registerMiddleware`), added on the first call. It passes every operation on unchanged and decides nothing. So it sits after the write gates the boot registered. Every write those gates let through is recorded, from any door (`hooks.run`, `seed`, a flow, a route, a hook's `ctx.api`), and so is every refusal the engine raises past them: a declared validation rule (`VALIDATION_FAILED`), a hook's throw, a unique conflict (`DUPLICATE_RECORD`). A write a gate refuses, the permission check among them, never reaches it and leaves no entry. Its refusal still reaches whoever made the write.
  - **An outcome is the engine's answer to that call, not a statement about stored rows.** A write an `after*` hook refuses was refused after the driver wrote, and its row can stay. Read rows back with `stack.rows`.
  - **The window is time, not cause.** A write the stack makes for its own reasons while `fn` runs is recorded too, so filter by `object`.
  - **An `async: true` hook.** Its write reaches the engine after the write that fired it has returned. `fn` is handed the live observation (`WriteObservation`), and `observation.settled(match)` resolves with the first write `match` accepts once the engine has answered it. It rejects after `timeoutMs` (default 2000), naming every write observed, or when the observation closes first. A hook that writes nothing leaves nothing to observe.
  - **Staging a refusal.** Arrange one the engine makes itself: seed the row that already holds a unique value the hook will write, or set up the state a declared validation rule refuses. The handle has no switch that refuses a write in the engine's place.
  - A `fn` that is not a function, a `match` that is not a function, and a `timeoutMs` that is not a positive number are refused with `code: 'INVALID_REQUEST'`, `status: 400`. A rejection of `fn` is rethrown unchanged once the observation has closed. No error code is added.
  - New exported types: `ObservedWrite`, `ObservedWriteOutcome`, `WriteObservation`.
- b4ce5e2: feat(verify): `hooks.run` takes the system principal on an insert and a delete, so a user-less record trigger can be driven
  
  Clause-②: yes (widening)
  
  An app's tests can drive a record-change flow fired by a write with no user (an integration's or a system job's insert or delete) through the in-process handle, so a suite no longer hands a flow a record through the booted kernel's `automation` service by hand.
  
  - **`hooks.run(object, 'insert' | 'delete', input, { system: true })`** is the engine's own `insert` / `delete` under `{ isSystem: true }`, the same call the person's write makes with only the context changed. `{ system: true }` on `update` is unchanged. No permission gate applies. The bound hooks still run (they see `session.isSystem` and no `userId`), declared validations still refuse, and the record-change trigger fires the object's flows with no trigger user.
  - **A record the engine no longer holds.** A system (or a person's) delete hands a `record-after-delete` flow the row's pre-image as `record` and as `previous`, and by then the engine no longer holds the row: the flow's `get_record` of that id finds nothing. A `record-before-delete` flow on the same delete still finds it.
  - **Not `seed`.** `seed(object, rows)` also runs as the system, and it sets `skipTriggers`, so it fires no record-change flow: use it for end-state fixture data, and `{ system: true }` for a write the app should react to.
  - A call naming both callers (`{ as: token, system: true }`) is still refused with `code: 'INVALID_REQUEST'`, `status: 400`, before anything is written. Every other refusal is the engine's own error, unchanged: assert on its `code` and `status`.
- 5910b5e: feat(verify): the handle gains a system-context update door and a predicate update door
  
  Clause-②: yes (widening)
  
  An app's tests reach two more engine write paths through the in-process handle, so a suite no longer calls the booted kernel's `objectql` service by hand for them.
  
  - **The system principal on an update.** `hooks.run(object, 'update', { id, ...fields }, { system: true })` writes one row by id under `{ isSystem: true }`, the context a system job or an integration writes under. No permission gate applies. The bound hooks still run (they see `session.isSystem` and no `userId`), declared validations still refuse, and the record-change trigger fires its flows with no trigger user. The new type is `AsSystem` (`{ system: true }`), exported beside `AsUser`.
    - `{ system: true }` beside an `as` token is refused with `code: 'INVALID_REQUEST'`, `status: 400` before anything is written. Fixture rows are still `seed(object, rows)`, which also skips record triggers. (`insert` and `delete` take `{ system: true }` too: see the system insert and delete entry.)
  - **The predicate update.** `hooks.updateWhere(object, where, data, opts)` is the engine's own predicate path, `update(object, data, { where, multi: true, context })`. It writes one payload to every row `where` selects and resolves with the affected-row count. The engine dispatches `beforeUpdate` and `afterUpdate` once per matched row, each bound to that row's own pre-image as `previous`, so record-change flows evaluate and fire per row. No REST door reaches this path: `POST /data/:object/updateMany` writes by id. The caller is `{ as: token }` or `{ system: true }`.
    - It refuses with `code: 'INVALID_REQUEST'`, `status: 400`, before the engine is touched, a `where` that is not an object, and a call the engine's own update dispatch would write by id: a `where` that names only an `id`, or an `id` in `data` beside a `where` that selects by nothing else. Write one row by id through `hooks.run(object, 'update', { id, ...fields }, opts)`. An `id` inside a larger predicate (`{ id, status: 'open' }`) stays a predicate update. An `id` in `data` beside a real predicate is refused by the engine itself, as it is on every caller.
  
  Every other refusal from either door is the engine's own error, unchanged: assert on its `code` and `status`.
- a6f3a13: fix(verify)!: `hooks.run(object, 'delete', …)` resolves with what the engine's `delete` answers, not with a row
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (runtime-interface-only packages/verify/src/handle.ts#VerifyHandle) One TypeScript-only declaration moves, and it is not metadata: the `hooks.run` member of the published `VerifyHandle` interface, whose `delete` answer narrows from a row to the engine's own declared delete answer. No spec key, authorable spelling, Zod schema, export name or stored shape moves, and no runtime behaviour changes, so `objectstack migrate meta` has nothing to rewrite. The party affected is a TypeScript author who read a field of a delete's answer: the compiler names that read at their own call site, and the body says what to assert instead. The other categories are closed on facts: the package publishes (not `unpublished`); no ADR-0087 id covers a test handle's return type, and this diff adds none (not `registered` / `already-registered`); and the member was typed with the named `EngineRow` at the merge base, which predicate 4 reads as concrete, not erased (not `type-surface-only`). -->
  
  **BREAKING** for TypeScript code that reads the answer of a `hooks.run` delete. It ships as `minor` under the launch-window convention for breaking changes. No runtime behaviour changes.
  
  `hooks.run(object, 'delete', { id }, opts)`, for a person (`{ as }`) and for the system (`{ system: true }`), was declared to resolve with a row (`Promise<EngineRow>`). The engine's `delete` answers `true` for the row it removed. So a test that read a field of the answer type-checked, and then read `undefined`.
  
  **What `hooks.run` declares now.** Both overloads are generic over the operation.
  
  - An `insert` or an `update` resolves with the row, as before.
  - A `delete` resolves with the engine's own declared delete answer, `boolean | number`. It is read off `ObjectQL['delete']` rather than re-declared, and a `hooks.run` delete, which is always by id, answers `true`.
  - A call whose operation is the union `'insert' | 'update' | 'delete'` still type-checks, and resolves with the union of the answers.
  
  **If your code read a field of a delete's answer.** That read was always `undefined` at run time, and it is now a compile error. Assert the answer itself, `expect(await stack.hooks.run(object, 'delete', { id }, opts)).toBe(true)`. If the test needs the deleted row, read it with `stack.rows(object, { id })` before the delete.

### Patch Changes

- 0253192: Grants name their permission set, with no `sys_permission_set` row read (ADR-0131 D4)
  
  - `@objectstack/plugin-auth`: the self-registration grant names the declared set alone. Admission asks the security catalog and the activation ledger whether the set grants, and the settlement writes `{ user_id, permission_set }` with no row read, so a deployment with no `sys_permission_set` row for the set still grants it. The last-administrator guard reads which set a grant holds from its name only; writing `permission_set_id` moves no standing.
  - `@objectstack/verify`: the RLS probe persona's grant names the registered probe set alone; it no longer needs, or refuses for want of, a boot-seeded `sys_permission_set` row.
  - `@objectstack/platform-objects`: Setup's user page grants a permission set by name: the Add picker stores the set's machine name (`valueField: 'name'`, `linkField: 'permission_set'`), and the list shows the name column. The picker still lists `sys_permission_set` rows; listing the security catalog itself is a console change.
- e078506: fix(verify): the RLS probe persona is provisioned through the registry — `provisionRlsProbePersona` no longer mints a `sys_permission_set` row
  
  Clause-②: no
  
  `provisionRlsProbePersona` used to find-or-create a `sys_permission_set` row named `verify_rls_probe` and grant it. Under ADR-0131 D3/D4 a permission set's one home is the registry: the authorization resolver reads the grant's `permission_set` name and takes the definition from the security catalog, never from a row. So a row this function minted was a copy of a definition nothing read.
  
  It now:
  
  - asks the security catalog (`securityCatalogReaderOf`, the read the resolver itself uses) whether `verify_rls_probe` is registered. `rlsProbeSecurity(config)` registers it at boot;
  - reads the id of the row the boot already seeded for that registered set, because `sys_user_permission_set.permission_set_id` is still a required column;
  - writes the one grant, carrying both columns.
  
  It throws, writing nothing, when the catalog does not serve the probe set or the boot seeded no row for it. `objectstack verify --rls` reports either as a degraded probe persona and fails the run, as it already does for any provisioning failure. Fix for a caller that hits it: boot the stack with `rlsProbeSecurity(config)` as the `security` option of `bootStack`.
- 37c7114: docs(verify): `hooks.run` names the anonymous public-form door a booted stack already serves
  
  Clause-②: no
  
  An app's web-to-lead or web-to-case branch runs on an anonymous public-form submission, and a booted stack already serves that write: it is the form's own route, `api('/forms/:slug/submit', { method: 'POST', body })` with no token. `bootStack` mounts that route, and the in-process handle has no method for it, by design: its one owner is `@objectstack/rest`. Nothing changes in what the package does. `hooks.run`'s documentation now names the door, so a suite reaches it instead of calling the engine with a hand-built guest context.
  
  What the door does, as the package's own tests now pin it on a booted stack:
  
  - It hands the engine the route's own context: the form's one-object grant, the `guest_portal` permission set, and `anonymous`. There is no user and no system principal.
  - A bound hook sees no session and no user, so an app's guest branch runs, and the record-change trigger fires the object's flows with no trigger user.
  - It keeps only the fields the form collects and answers `201` with `{ id }`. Read the row back with `rows(object, { id })`.
  - An unknown slug, or a form that is shared but not anonymous, is answered `404` with `code: 'FORM_NOT_FOUND'`, and nothing is written.
- 1e62f71: Inbound mail lands as a capability: `requires: ['mailbox']` registers the mirrored message `sys_mail_message`, its record links `sys_mail_association` and the mailbox directory `sys_mailbox`, with an unassociated pool restricted to mailbox owners and the new `manage_mailboxes` capability
  
  Clause-②: yes (widening)
  
  - **`@objectstack/spec`.** Two closed vocabularies each gain one entry; every stack and permission set that parsed before parses unchanged.
    - **`mailbox`** is a platform capability token (`PLATFORM_CAPABILITY_TOKENS`, provider `@objectstack/service-mailbox`, open edition). It is not on the always-on slate: an app that wants mailboxes declares `requires: ['mailbox']`.
    - **`manage_mailboxes`** is a curated organization capability (`PLATFORM_CAPABILITIES`), held by default by platform administrators (`ADMIN_FULL_ACCESS_CAPABILITIES`). Its holder reads the mailbox directory, and every mirrored message and association of its organization past the mail read gates, the unassociated pool included. Object grants and field-level security still apply to a holder.
  - **`@objectstack/service-mailbox`** (new). `MailboxServicePlugin` owns the three objects (ADR-0029 D1/D2: registered only where the capability is required) and installs two read gates on the data middleware, so a list's `total` agrees with its rows:
    - `sys_mail_message`, the RFC 5322 mirror of one inbound message (participants, Message-ID and threading headers, subject, text and HTML bodies, attachments as `sys_attachment` rows). A row is served to a caller who can read a record one of its associations names, to the owner of the mailbox it arrived in, or to a `manage_mailboxes` holder. A message no record matched (`association_state: 'unassociated'`) is therefore refused to an ordinary member as not found (`404 RECORD_NOT_FOUND`), never shown organization-wide.
    - `sys_mail_association`, one row per (message, record) link with the participant address and email field that matched. A row is served to a caller who can read the record it names, or to a `manage_mailboxes` holder.
    - `sys_mailbox`, the mailbox's address and owner, served only to a `manage_mailboxes` holder (`requiredPermissions`).
    - All three are `engine-owned` and the data API serves `get` and `list` only. The HTML body is plain text (`textarea`), never rendered markup. Nothing writes these rows yet: the IMAP connector and the ingest engine, which stamp associations from the email fields an app flags with `mailAssociation`, ship next in this package.
  - **`@objectstack/core`.** `resolveReadableParentIds` ("which of these parent records can the caller read", one caller-scoped engine read per parent object) is exported, so every parent-derived read gate asks the one evaluator. `CAPABILITY_PROVIDERS` gains the `mailbox` row.
  - **`@objectstack/plugin-security`.** `organization_admin` (and its derived no-bypass variant) holds `manage_mailboxes`: an organization administrator reads its own organization's mailboxes and pool.
  - **`@objectstack/plugin-audit`, `@objectstack/service-storage`.** The comment, activity, ledger and attachment gates import `resolveReadableParentIds` from `@objectstack/core` instead of carrying their own copies. The two copies were byte-identical, so no gate's answer changes.
  - **`@objectstack/cli`, `@objectstack/verify`.** Both depend on `@objectstack/service-mailbox`, so `objectstack serve` and `bootStack` mount the provider an app's `requires: ['mailbox']` names. The ADR-0131 organization-ownership inventory carries a row for each new object.
- de24373: fix(verify): `bootStack` composes the artifact-less `MetadataPlugin` that `objectstack serve` gives a host configuration, so a stack's declared `apis` endpoints answer under the harness as they answer under `serve` (#23088)
  
  Clause-②: no
  
  `bootStack`'s `metadata` slot was the kernel's in-memory fallback, which has no endpoint matcher (`matchEndpoint`). So every `apis` endpoint a stack declared answered `404 ENDPOINT_NOT_FOUND` in a test boot while `objectstack serve` of the same stack served it, and the boot logged `AppPlugin`'s "no endpoint matcher" warning. The harness now composes `@objectstack/metadata`'s `MetadataPlugin` the way `serve` composes it for a host configuration: no artifact, `bootstrap: 'lazy'`, and `rootDir` set to `BootOptions.hostRoot`. It reads none of the stack, so `AppPlugin` stays the single registrar of the stack's metadata.
  
  - A declared endpoint answers as it does under `serve`: `401` without a session where it is `authRequired`, and its declared answer with one. An undeclared path under the same mount keeps the bare `404`.
  - A `MetadataPlugin` you pass in `BootOptions.extraPlugins`, or one your app declares in its own `plugins`, takes the composed one's place. Pass your own to boot an artifact-backed one.
  - Two other answers of a test boot move with the slot: `GET /api/v1/discovery` reports the `metadata` service as `available` instead of `degraded`, and `GET /api/v1/dev/metadata-events` (the development-only metadata reload stream, mounted because `bootStack` boots in the development posture) answers `200` instead of `404`, as under `objectstack dev`. The `GET /api/v1/meta/TYPE` answers are unchanged, measured over 22 types on the showcase and CRM examples.
- Updated dependencies [317cddd]
- Updated dependencies [fec87e7]
- Updated dependencies [34dba5a]
- Updated dependencies [34dba5a]
- Updated dependencies [34dba5a]
- Updated dependencies [959c209]
- Updated dependencies [c28f317]
- Updated dependencies [17e4425]
- Updated dependencies [7d7943d]
- Updated dependencies [aa71c4d]
- Updated dependencies [19bb55e]
- Updated dependencies [19bb55e]
- Updated dependencies [ba8af87]
- Updated dependencies [99801d8]
- Updated dependencies [2e10c9a]
- Updated dependencies [67b669e]
- Updated dependencies [0253192]
- Updated dependencies [0253192]
- Updated dependencies [0253192]
- Updated dependencies [48cca4a]
- Updated dependencies [45e206e]
- Updated dependencies [bfc15d2]
- Updated dependencies [2ff0825]
- Updated dependencies [e7e6544]
- Updated dependencies [e7e6544]
- Updated dependencies [cd3d391]
- Updated dependencies [149294c]
- Updated dependencies [990341a]
- Updated dependencies [9646991]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [c8a9783]
- Updated dependencies [9e9e6f9]
- Updated dependencies [2fbe1fd]
- Updated dependencies [60bcfe7]
- Updated dependencies [d112087]
- Updated dependencies [d112087]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [8c5aa50]
- Updated dependencies [7de0265]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [6729e10]
- Updated dependencies [1920cf3]
- Updated dependencies [1920cf3]
- Updated dependencies [41d0d40]
- Updated dependencies [c52bfb4]
- Updated dependencies [c7d6037]
- Updated dependencies [240890c]
- Updated dependencies [72b26ed]
- Updated dependencies [2d21b9c]
- Updated dependencies [f66fdc7]
- Updated dependencies [9fdb127]
- Updated dependencies [615c696]
- Updated dependencies [968acc8]
- Updated dependencies [111ffff]
- Updated dependencies [12b9daf]
- Updated dependencies [d85615d]
- Updated dependencies [6a06e3b]
- Updated dependencies [0e9e7b7]
- Updated dependencies [0af4f66]
- Updated dependencies [9a0401f]
- Updated dependencies [9c93ce6]
- Updated dependencies [77a94d8]
- Updated dependencies [ac9f8bd]
- Updated dependencies [879bd38]
- Updated dependencies [a7a48b7]
- Updated dependencies [b88c356]
- Updated dependencies [a3bcbcf]
- Updated dependencies [8a399b2]
- Updated dependencies [04e776b]
- Updated dependencies [1c563af]
- Updated dependencies [1c563af]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [f0022c4]
- Updated dependencies [1fb274e]
- Updated dependencies [1fb274e]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [f85a83b]
- Updated dependencies [0db5ad5]
- Updated dependencies [93125ae]
- Updated dependencies [29678f2]
- Updated dependencies [56c8844]
- Updated dependencies [5cfd866]
- Updated dependencies [d4680d2]
- Updated dependencies [56bf27a]
- Updated dependencies [e67ba80]
- Updated dependencies [c8d06a9]
- Updated dependencies [cdeabec]
- Updated dependencies [4935c66]
- Updated dependencies [c6fe02d]
- Updated dependencies [c6fe02d]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [a543e24]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [4e4111c]
- Updated dependencies [6ff6ed6]
- Updated dependencies [2b61f2d]
- Updated dependencies [d0bb78e]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [fe98cc6]
- Updated dependencies [98998ca]
- Updated dependencies [3aa0c7b]
- Updated dependencies [3aa0c7b]
- Updated dependencies [9ad3d24]
- Updated dependencies [036bf1d]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [7518ee3]
- Updated dependencies [4049cac]
- Updated dependencies [7ebbc01]
- Updated dependencies [0e9371f]
- Updated dependencies [0b7ba4d]
- Updated dependencies [0b7ba4d]
- Updated dependencies [4578c56]
- Updated dependencies [fbcbcf1]
- Updated dependencies [fbcbcf1]
- Updated dependencies [c512c25]
- Updated dependencies [ffb31fc]
- Updated dependencies [0b997ea]
- Updated dependencies [3513ac7]
- Updated dependencies [81bd9fa]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [f4069c5]
- Updated dependencies [d8d0711]
- Updated dependencies [0ee2d15]
- Updated dependencies [a45d5d8]
- Updated dependencies [4f4c4ed]
- Updated dependencies [79c35d4]
- Updated dependencies [f6e1d49]
- Updated dependencies [f2626c7]
- Updated dependencies [e175479]
- Updated dependencies [59d993c]
- Updated dependencies [e9a1f5c]
- Updated dependencies [40a6ee5]
- Updated dependencies [e87070e]
- Updated dependencies [5910b5e]
- Updated dependencies [7098aca]
- Updated dependencies [97610a5]
- Updated dependencies [081e6a0]
- Updated dependencies [c8c803c]
- Updated dependencies [f05649f]
- Updated dependencies [e030d43]
- Updated dependencies [ca135dc]
- Updated dependencies [e36ee53]
- Updated dependencies [1884948]
- Updated dependencies [3599fef]
- Updated dependencies [8a995b8]
- Updated dependencies [54c3ce1]
- Updated dependencies [3089848]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [43fc500]
- Updated dependencies [746637e]
- Updated dependencies [00bee27]
- Updated dependencies [fdfdd7e]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [3403be8]
- Updated dependencies [f66c440]
- Updated dependencies [440bed6]
- Updated dependencies [c572fe2]
- Updated dependencies [166a94f]
- Updated dependencies [dd986d8]
- Updated dependencies [b53b949]
- Updated dependencies [b2549a8]
- Updated dependencies [7806a14]
- Updated dependencies [ee8751d]
- Updated dependencies [96e4be4]
- Updated dependencies [35ef501]
- Updated dependencies [faf6348]
- Updated dependencies [ce3d0ad]
- Updated dependencies [ce3d0ad]
- Updated dependencies [e148ca9]
- Updated dependencies [557ae7c]
- Updated dependencies [f782f17]
- Updated dependencies [6a3fe25]
- Updated dependencies [7731d70]
- Updated dependencies [5495331]
- Updated dependencies [da989bb]
- Updated dependencies [3073b72]
- Updated dependencies [c76edeb]
- Updated dependencies [5b12503]
- Updated dependencies [514bf3c]
- Updated dependencies [20e7d52]
- Updated dependencies [b3a3634]
- Updated dependencies [3e72f93]
- Updated dependencies [f89b5f5]
- Updated dependencies [d25b187]
- Updated dependencies [d25b187]
- Updated dependencies [0e00d36]
- Updated dependencies [d1d42ec]
- Updated dependencies [d303b3e]
- Updated dependencies [018b077]
- Updated dependencies [0fea05f]
- Updated dependencies [e194ab4]
- Updated dependencies [86bf9ed]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [25be876]
- Updated dependencies [ed1de8c]
- Updated dependencies [b98e984]
- Updated dependencies [76bc1e0]
- Updated dependencies [a00cf99]
- Updated dependencies [a00cf99]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [18d9990]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [26aa999]
- Updated dependencies [874a38d]
- Updated dependencies [3d0eeef]
- Updated dependencies [cb3bb93]
- Updated dependencies [83b8b80]
- Updated dependencies [1b99388]
- Updated dependencies [ad14957]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [e8c6666]
- Updated dependencies [a800912]
- Updated dependencies [4b7c630]
- Updated dependencies [87cd458]
- Updated dependencies [86da194]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [156ddfa]
- Updated dependencies [1bb1da1]
- Updated dependencies [5081090]
- Updated dependencies [5081090]
- Updated dependencies [5081090]
- Updated dependencies [243dd3c]
- Updated dependencies [615cba8]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [3b5475a]
- Updated dependencies [7399080]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [b62260c]
- Updated dependencies [91f46d0]
- Updated dependencies [e5899a6]
- Updated dependencies [d7b26df]
- Updated dependencies [9859e4e]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [ec7c7e0]
- Updated dependencies [896a434]
- Updated dependencies [c74d843]
- Updated dependencies [6d5191e]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [8558668]
- Updated dependencies [0984817]
- Updated dependencies [322ff1e]
- Updated dependencies [680a86b]
- Updated dependencies [d952358]
- Updated dependencies [7b0a9c9]
- Updated dependencies [8bd0fcd]
- Updated dependencies [5fc57b3]
- Updated dependencies [fe58bbc]
- Updated dependencies [75b6d6a]
- Updated dependencies [c4e7fa5]
- Updated dependencies [c4e7fa5]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [3f0b6f2]
- Updated dependencies [b7cd1af]
- Updated dependencies [f313fbc]
- Updated dependencies [9814035]
- Updated dependencies [f9c7588]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [c11b758]
- Updated dependencies [f9ebb7d]
- Updated dependencies [bb0db13]
- Updated dependencies [efcbac7]
- Updated dependencies [51f36e7]
- Updated dependencies [31b5a5f]
- Updated dependencies [20028df]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [8532783]
- Updated dependencies [eb20c33]
- Updated dependencies [9432bac]
- Updated dependencies [6373952]
- Updated dependencies [3caae97]
- Updated dependencies [3f69471]
- Updated dependencies [8bc7836]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [3fdb92d]
- Updated dependencies [8d8f965]
- Updated dependencies [147a0d1]
- Updated dependencies [21914c3]
- Updated dependencies [6a40a09]
- Updated dependencies [1959aac]
- Updated dependencies [e1deaef]
- Updated dependencies [117817e]
- Updated dependencies [4663801]
- Updated dependencies [8e4a230]
- Updated dependencies [3071d3e]
- Updated dependencies [d294951]
- Updated dependencies [6a6a4d3]
- Updated dependencies [0cbfb7c]
- Updated dependencies [7f2f081]
- Updated dependencies [4267484]
- Updated dependencies [1badd31]
- Updated dependencies [58f5c90]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [a22e67b]
- Updated dependencies [62ce45d]
- Updated dependencies [84c4fff]
- Updated dependencies [c5b43b6]
- Updated dependencies [6662e3f]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [0aef788]
- Updated dependencies [8464380]
- Updated dependencies [8c10776]
- Updated dependencies [c4b84ad]
- Updated dependencies [252a582]
- Updated dependencies [abf8655]
- Updated dependencies [f931e76]
- Updated dependencies [0511341]
- Updated dependencies [a3d47c2]
- Updated dependencies [21c8644]
- Updated dependencies [dfb3ba2]
- Updated dependencies [e5f9f01]
- Updated dependencies [5d63c37]
- Updated dependencies [dc93781]
- Updated dependencies [20949e7]
- Updated dependencies [3d6392f]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
- Updated dependencies [8311650]
- Updated dependencies [8311650]
- Updated dependencies [de70e97]
- Updated dependencies [74c4b34]
- Updated dependencies [e040b8c]
- Updated dependencies [f451a59]
- Updated dependencies [ba95607]
- Updated dependencies [b53b949]
- Updated dependencies [ea9fd99]
- Updated dependencies [1e44436]
- Updated dependencies [2acff87]
- Updated dependencies [299a2c6]
- Updated dependencies [e23eccb]
- Updated dependencies [bf492c8]
- Updated dependencies [c7a3234]
  - @objectstack/spec@18.0.0-next.0
  - @objectstack/runtime@18.0.0-next.0
  - @objectstack/plugin-security@18.0.0-next.0
  - @objectstack/objectql@18.0.0-next.0
  - @objectstack/plugin-auth@18.0.0-next.0
  - @objectstack/core@18.0.0-next.0
  - @objectstack/platform-objects@18.0.0-next.0
  - @objectstack/service-automation@18.0.0-next.0
  - @objectstack/plugin-sharing@18.0.0-next.0
  - @objectstack/rest@18.0.0-next.0
  - @objectstack/plugin-email@18.0.0-next.0
  - @objectstack/metadata@18.0.0-next.0
  - @objectstack/plugin-audit@18.0.0-next.0
  - @objectstack/service-settings@18.0.0-next.0
  - @objectstack/service-realtime@18.0.0-next.0
  - @objectstack/service-storage@18.0.0-next.0
  - @objectstack/service-messaging@18.0.0-next.0
  - @objectstack/service-datasource@18.0.0-next.0
  - @objectstack/plugin-approvals@18.0.0-next.0
  - @objectstack/service-analytics@18.0.0-next.0
  - @objectstack/types@18.0.0-next.0
  - @objectstack/plugin-hono-server@18.0.0-next.0
  - @objectstack/mcp@18.0.0-next.0
  - @objectstack/plugin-webhooks@18.0.0-next.0
  - @objectstack/service-sms@18.0.0-next.0
  - @objectstack/trigger-api@18.0.0-next.0
  - @objectstack/service-mailbox@18.0.0-next.0
  - @objectstack/service-package@18.0.0-next.0
  - @objectstack/service-cache@18.0.0-next.0
  - @objectstack/service-job@18.0.0-next.0
  - @objectstack/service-queue@18.0.0-next.0
  - @objectstack/trigger-record-change@18.0.0-next.0
  - @objectstack/trigger-schedule@18.0.0-next.0
  - @objectstack/plugin-pinyin-search@18.0.0-next.0

## 17.7.0

### Patch Changes

- 2df621a: `bootStack` (and so `os verify`) no longer creates a data key file in the key home, and no longer seals its fixtures under a key the host already holds (#21499)
  
  Clause-②: no
  
  The harness composed the settings service with no crypto provider and bound the engine to a default `LocalCryptoProvider`. `bootStack` forces a development posture. In that posture, with no `OS_SECRET_KEY`, no `OS_DEV_CRYPTO_KEY` and no key file, both providers wrote a new key file into the key home. So `os verify`, a one-shot command over an in-memory database, left key material behind, and the next development-posture process on that host adopted it. On a host that already had a key, the harness sealed its throwaway fixtures under that real key.
  
  - **What the harness uses now.** One `LocalCryptoProvider` over a random key held in this process's memory only. It never reads `OS_SECRET_KEY`, `OS_DEV_CRYPTO_KEY` or the key file, and it never writes anywhere. The settings service and the engine get the same instance, so `secret` fields and encrypted settings still seal and open on a host with no key at all.
  - **One key per process, not per boot.** Two `bootStack` calls over one `databaseFile` in the same process (the harness's restart) still open each other's secrets.
  - **Unchanged.** `BootOptions` and the rest of the public API, and `os verify`'s stdout and `--json` report. The one stderr line announcing the minted key file is gone.
- bee8d1c: `os verify` writes each derived sample in the shape the engine stores it: a `select` declared `multiple: true` is written as a list and compared as a set
  
  Clause-②: no
  
  - The CRUD round-trip derivation now asks `@objectstack/spec`'s `isMultiValueField` whether a field is multi-valued, the same predicate the engine stores by. Before, the `select` / `radio` sample was one scalar option code compared `equal` whatever the field declared, so a multi-valued `select` read back as a one-element list and was reported as a fidelity gap the engine does not have. The shipped `examples/app-todo` (`todo_task.tags`) failed `os verify` with exit 1 on exactly that, and now passes.
  - A single-valued `select` or `radio` keeps its scalar sample and its `equal` comparison. `multiselect` and `checkboxes` are unchanged.
  - A relational field's `multiple` is answered by the same predicate. A `lookup` declared `multiple: true` still receives a list of ids. A `master_detail` or `tree` field carrying `multiple: true` now receives one id, which is how the engine stores those types. The spec already refuses `multiple` on those types at parse, so only an unparsed config could reach this.
  - No export, type or accept-set change.
- Updated dependencies [ecb6ca0]
- Updated dependencies [135daaa]
- Updated dependencies [22c2d6f]
- Updated dependencies [909229e]
- Updated dependencies [0721848]
- Updated dependencies [bdd3654]
- Updated dependencies [aead296]
- Updated dependencies [c205b6c]
- Updated dependencies [48fa7a3]
- Updated dependencies [ad7c351]
- Updated dependencies [e901c27]
- Updated dependencies [a387354]
- Updated dependencies [f6b7520]
- Updated dependencies [36e4647]
- Updated dependencies [93a54b8]
- Updated dependencies [f623e2f]
- Updated dependencies [f9bcd08]
- Updated dependencies [cc07862]
- Updated dependencies [e3ad492]
- Updated dependencies [4916168]
- Updated dependencies [f9f9f91]
- Updated dependencies [44072fc]
- Updated dependencies [96a9719]
- Updated dependencies [41a3c8d]
- Updated dependencies [c52c49d]
- Updated dependencies [cfa4d74]
- Updated dependencies [99589f9]
- Updated dependencies [99589f9]
- Updated dependencies [36ad321]
- Updated dependencies [dcc5ef4]
- Updated dependencies [748b240]
- Updated dependencies [9b7a0ef]
- Updated dependencies [50e1c65]
- Updated dependencies [713b0fa]
- Updated dependencies [5a9292e]
- Updated dependencies [30af17e]
- Updated dependencies [1878ef9]
- Updated dependencies [7aab759]
- Updated dependencies [1c52a5e]
- Updated dependencies [97239c3]
- Updated dependencies [c2cd651]
- Updated dependencies [99e1912]
- Updated dependencies [7ebb543]
- Updated dependencies [3911901]
- Updated dependencies [222ecc2]
- Updated dependencies [1caa603]
- Updated dependencies [04f0cc4]
- Updated dependencies [1fd5664]
- Updated dependencies [3937ad2]
- Updated dependencies [3a6d92f]
- Updated dependencies [7526058]
- Updated dependencies [53fd35e]
- Updated dependencies [23365ea]
- Updated dependencies [32d5769]
- Updated dependencies [ceb4a93]
- Updated dependencies [16eefc6]
- Updated dependencies [fbe2deb]
- Updated dependencies [ee75aae]
- Updated dependencies [6e33b67]
- Updated dependencies [1d0600b]
- Updated dependencies [ab52182]
- Updated dependencies [57cc695]
- Updated dependencies [0557c2f]
- Updated dependencies [db3fee3]
- Updated dependencies [4c8363f]
- Updated dependencies [49524f6]
- Updated dependencies [9f13c94]
- Updated dependencies [9f13c94]
- Updated dependencies [d956910]
- Updated dependencies [6d67ad5]
- Updated dependencies [d7d5b4f]
- Updated dependencies [ca0dfb6]
- Updated dependencies [8b123c0]
- Updated dependencies [45efcfa]
- Updated dependencies [45efcfa]
- Updated dependencies [6d728b8]
- Updated dependencies [6d728b8]
- Updated dependencies [c9c555a]
- Updated dependencies [b206403]
- Updated dependencies [68c5ab7]
- Updated dependencies [520f66f]
- Updated dependencies [b793010]
- Updated dependencies [5555047]
- Updated dependencies [5555047]
- Updated dependencies [81e69ca]
- Updated dependencies [85e29b8]
- Updated dependencies [086ad0a]
- Updated dependencies [0b82391]
- Updated dependencies [35dfb81]
- Updated dependencies [aa46322]
- Updated dependencies [100c394]
- Updated dependencies [2f837a5]
- Updated dependencies [abe8f28]
- Updated dependencies [72217cd]
- Updated dependencies [72af58c]
- Updated dependencies [1289925]
- Updated dependencies [958cfe2]
- Updated dependencies [ced3e1a]
- Updated dependencies [7d674df]
- Updated dependencies [3f1bc81]
- Updated dependencies [72f3c74]
- Updated dependencies [529d971]
- Updated dependencies [16d241a]
- Updated dependencies [4331a6b]
- Updated dependencies [83b3d32]
- Updated dependencies [a7ab047]
- Updated dependencies [f9a8eb8]
- Updated dependencies [6c5697d]
- Updated dependencies [9a4182a]
- Updated dependencies [41b1333]
- Updated dependencies [1ca1eb0]
- Updated dependencies [f1e4ae5]
- Updated dependencies [eb9ef79]
- Updated dependencies [eb9ef79]
- Updated dependencies [eb9ef79]
- Updated dependencies [f83d066]
- Updated dependencies [a4f0cb0]
- Updated dependencies [bd70706]
- Updated dependencies [1ac7308]
- Updated dependencies [10454b3]
- Updated dependencies [aa0d4b9]
- Updated dependencies [5d0e4e2]
- Updated dependencies [9e9d693]
- Updated dependencies [5c9138b]
- Updated dependencies [045b946]
- Updated dependencies [6ec54f0]
- Updated dependencies [316be32]
- Updated dependencies [5d095a0]
- Updated dependencies [a1ca156]
- Updated dependencies [6946f2f]
- Updated dependencies [98eb3b9]
- Updated dependencies [5b5e83f]
- Updated dependencies [96b0e31]
- Updated dependencies [f40bb32]
- Updated dependencies [5ac2ba1]
- Updated dependencies [1968d5e]
- Updated dependencies [be55fd2]
- Updated dependencies [31e3e00]
- Updated dependencies [a2aadab]
- Updated dependencies [8843505]
- Updated dependencies [234d1d8]
- Updated dependencies [fe10172]
- Updated dependencies [83e2fee]
- Updated dependencies [5259a35]
- Updated dependencies [ed15448]
- Updated dependencies [9d91f58]
- Updated dependencies [9059082]
- Updated dependencies [309224d]
- Updated dependencies [73b2246]
- Updated dependencies [c7a60e1]
- Updated dependencies [e83c9f6]
- Updated dependencies [3eb38ae]
- Updated dependencies [1c3a4d9]
- Updated dependencies [025008a]
- Updated dependencies [045f764]
- Updated dependencies [75ddcd1]
- Updated dependencies [2df3d13]
- Updated dependencies [07bf21f]
- Updated dependencies [6fb7115]
- Updated dependencies [53021e3]
- Updated dependencies [26d710e]
- Updated dependencies [a0176ef]
- Updated dependencies [07e933b]
- Updated dependencies [c9be1f1]
- Updated dependencies [149153c]
- Updated dependencies [ba57588]
- Updated dependencies [a43d90a]
- Updated dependencies [833d57c]
- Updated dependencies [607463d]
- Updated dependencies [607463d]
- Updated dependencies [088428f]
- Updated dependencies [cab6396]
- Updated dependencies [f5b8e29]
- Updated dependencies [e864db5]
- Updated dependencies [25eb7de]
- Updated dependencies [41a1135]
- Updated dependencies [54fb60a]
- Updated dependencies [7665c54]
- Updated dependencies [866683f]
- Updated dependencies [88a39c0]
- Updated dependencies [5e0b489]
- Updated dependencies [07c842d]
- Updated dependencies [8e35895]
- Updated dependencies [1f04696]
- Updated dependencies [dcb11c2]
- Updated dependencies [bc7747c]
- Updated dependencies [0728cbf]
- Updated dependencies [e6dc7a2]
- Updated dependencies [faf8dce]
- Updated dependencies [f243a29]
- Updated dependencies [d16b9fb]
- Updated dependencies [131b937]
- Updated dependencies [76fec88]
- Updated dependencies [13a22d0]
- Updated dependencies [753e7a1]
- Updated dependencies [80f9f7e]
- Updated dependencies [bab7685]
- Updated dependencies [fb69825]
- Updated dependencies [0d8ea5e]
- Updated dependencies [f76c622]
- Updated dependencies [48eb9c1]
- Updated dependencies [8832655]
- Updated dependencies [100f68b]
- Updated dependencies [8963dbf]
- Updated dependencies [1354e7b]
- Updated dependencies [1cbe165]
- Updated dependencies [3c7785d]
- Updated dependencies [6dd99b8]
- Updated dependencies [568dc0b]
- Updated dependencies [15fe567]
- Updated dependencies [0bddffd]
- Updated dependencies [7e0066a]
  - @objectstack/spec@17.7.0
  - @objectstack/platform-objects@17.7.0
  - @objectstack/runtime@17.7.0
  - @objectstack/service-automation@17.7.0
  - @objectstack/core@17.7.0
  - @objectstack/service-datasource@17.7.0
  - @objectstack/plugin-security@17.7.0
  - @objectstack/plugin-sharing@17.7.0
  - @objectstack/service-analytics@17.7.0
  - @objectstack/objectql@17.7.0
  - @objectstack/types@17.7.0
  - @objectstack/plugin-auth@17.7.0
  - @objectstack/service-settings@17.7.0
  - @objectstack/rest@17.7.0
  - @objectstack/plugin-hono-server@17.7.0

## 17.6.0

### Patch Changes

- 49d2a24: The `verify --rls` report and messages, the dev plugin's tenancy and no-auth messages and the Hono server's no-API warning no longer cite tracker numbers; each one states the decision behind it in words
  
  Clause-②: no
  
  Strings these three packages show to operators, and print in verification reports, sent the reader to an issue-tracker number for the reason behind them. The number goes; where the sentence did not already say what was decided, it now does.
  
  - `@objectstack/verify`, the `objectstack verify --rls` report: the header reads `=== objectstack verify (RLS / cross-owner by-id-write invariant) — <app> ===`, and the position-persona line reads `── position personas (each holds one declared position and nothing else) — N of M declared position(s) probed`.
  - `@objectstack/verify`, an `rls-hole` verdict's detail: it says the by-id write bypassed RLS, and that a caller that cannot read a record must not be able to write it.
  - `@objectstack/verify`, the refusal when the RLS probe persona cannot be provisioned (no ObjectQL engine): it says a by-id write that bypasses RLS is what becomes unreachable. The matching position-persona refusal drops its citation.
  - `@objectstack/verify`, the records the probe writes: the probe permission set's row-level-security policy description, the probe `sys_permission_set` row's description and the position persona's `sys_user_position` reason drop their citations. Each already said what it is for.
  - `@objectstack/verify`, the `bootStack` refusal for `multiTenant: true` when the app does not declare `@objectstack/organizations`: the citation beside "a package merely reachable through NODE_PATH or a hoisted workspace store is not accepted" goes.
  - `@objectstack/plugin-dev`, the `REST API NOT enabled` warning for a stack that mounts no auth: it says anonymous access to object data is always denied, with no setting that turns that off.
  - `@objectstack/plugin-dev`, the two refusals for an `OrganizationsPlugin` that refused to be constructed or failed to initialize: they drop their citations. Each already says `OS_ALLOW_DEGRADED_TENANCY` covers only an absent multi-org runtime, not a present one that declined.
  - `@objectstack/plugin-hono-server`, the boot warning for a server with no data or discovery API mounted: it drops its citation. It already says the plugin is a transport adapter that serves neither.
  
  Text only: no status, error code, exit code, route, field, export, verdict or count moves. A log filter or script that matched the old text (for example the report header's `RLS / #NNNN` spelling) needs the new spelling.
- Updated dependencies [e5c7d07]
- Updated dependencies [e5c7d07]
- Updated dependencies [e5c7d07]
- Updated dependencies [6f1f1c1]
- Updated dependencies [addbbf0]
- Updated dependencies [93d4e0e]
- Updated dependencies [88b484e]
- Updated dependencies [9905e61]
- Updated dependencies [fa0a4b6]
- Updated dependencies [f11b5f2]
- Updated dependencies [0cb72cf]
- Updated dependencies [c1d8051]
- Updated dependencies [a918fe7]
- Updated dependencies [41dcf11]
- Updated dependencies [c46279f]
- Updated dependencies [688ddef]
- Updated dependencies [b1aab1e]
- Updated dependencies [274e162]
- Updated dependencies [05a7547]
- Updated dependencies [0efbdc3]
- Updated dependencies [c8dd8dd]
- Updated dependencies [03cdb9a]
- Updated dependencies [15b586d]
- Updated dependencies [542670d]
- Updated dependencies [e73ee2d]
- Updated dependencies [92fe081]
- Updated dependencies [c4c68ca]
- Updated dependencies [d78a0bd]
- Updated dependencies [5363e2d]
- Updated dependencies [7001918]
- Updated dependencies [c876a74]
- Updated dependencies [f1e921a]
- Updated dependencies [7a1faf1]
- Updated dependencies [c9d234c]
- Updated dependencies [5a23096]
- Updated dependencies [a94f3ba]
- Updated dependencies [3fbf3ca]
- Updated dependencies [eb4b17c]
- Updated dependencies [24d521e]
- Updated dependencies [f4ce10c]
- Updated dependencies [b785c3b]
- Updated dependencies [97005ae]
- Updated dependencies [2473e26]
- Updated dependencies [3a89d45]
- Updated dependencies [c96beb2]
- Updated dependencies [6e3aa75]
- Updated dependencies [f379f57]
- Updated dependencies [889139c]
- Updated dependencies [05cb2bc]
- Updated dependencies [3f45b6c]
- Updated dependencies [14f80e2]
- Updated dependencies [7510663]
- Updated dependencies [4bf4e7e]
- Updated dependencies [4d04b6b]
- Updated dependencies [9a4b2bb]
- Updated dependencies [b80ab57]
- Updated dependencies [d282087]
- Updated dependencies [73155fe]
- Updated dependencies [0e9ad74]
- Updated dependencies [bbe03f4]
- Updated dependencies [a6866da]
- Updated dependencies [1a75e39]
- Updated dependencies [67c1b11]
- Updated dependencies [72f8c38]
- Updated dependencies [cd901d7]
- Updated dependencies [d7631d5]
- Updated dependencies [d830d71]
- Updated dependencies [89801cd]
- Updated dependencies [1ab9892]
- Updated dependencies [10c36cc]
- Updated dependencies [fbec216]
- Updated dependencies [35587f7]
- Updated dependencies [cd6d8a5]
- Updated dependencies [ace770d]
- Updated dependencies [7184436]
- Updated dependencies [ed54768]
- Updated dependencies [99786f9]
- Updated dependencies [5757463]
- Updated dependencies [63bfe69]
- Updated dependencies [96e7244]
- Updated dependencies [defc7f7]
- Updated dependencies [36d043b]
- Updated dependencies [679f95e]
- Updated dependencies [4b45afa]
- Updated dependencies [1940afd]
- Updated dependencies [4f83db5]
- Updated dependencies [f5c7b2c]
- Updated dependencies [6afccda]
- Updated dependencies [671d4c1]
- Updated dependencies [bbcd20c]
- Updated dependencies [165c1d4]
- Updated dependencies [d7b9817]
- Updated dependencies [f80e2a6]
- Updated dependencies [22e584c]
- Updated dependencies [0d9349f]
- Updated dependencies [c8111a5]
- Updated dependencies [c8111a5]
- Updated dependencies [c8111a5]
- Updated dependencies [7afdc5c]
- Updated dependencies [9ad6544]
- Updated dependencies [c9c182e]
- Updated dependencies [4b4ee88]
- Updated dependencies [4b4ee88]
- Updated dependencies [e47355b]
- Updated dependencies [b9087d7]
- Updated dependencies [f115b1f]
- Updated dependencies [7c5a311]
- Updated dependencies [49d2a24]
- Updated dependencies [f10d802]
- Updated dependencies [856321f]
- Updated dependencies [76bd58f]
- Updated dependencies [6b004c0]
- Updated dependencies [93e9e42]
- Updated dependencies [157baa7]
- Updated dependencies [ca5408c]
- Updated dependencies [ca5408c]
- Updated dependencies [b280546]
- Updated dependencies [00a92e1]
- Updated dependencies [975b248]
- Updated dependencies [ebb66aa]
- Updated dependencies [793fb83]
- Updated dependencies [ceee88f]
- Updated dependencies [8460592]
- Updated dependencies [e18fea6]
- Updated dependencies [f750119]
- Updated dependencies [660a9b2]
- Updated dependencies [dcd3309]
- Updated dependencies [f6ccca4]
- Updated dependencies [26437ae]
- Updated dependencies [33b6e8b]
- Updated dependencies [cb4c31d]
- Updated dependencies [27bf358]
- Updated dependencies [525b813]
- Updated dependencies [05be352]
- Updated dependencies [d67b942]
- Updated dependencies [8d329f0]
- Updated dependencies [d1633f3]
- Updated dependencies [32d3b3c]
- Updated dependencies [8f78495]
- Updated dependencies [c6b3a01]
- Updated dependencies [bee75ce]
- Updated dependencies [2742e53]
- Updated dependencies [bb2eccf]
- Updated dependencies [75519e1]
- Updated dependencies [a75311d]
- Updated dependencies [d98bf24]
- Updated dependencies [1571aed]
- Updated dependencies [5dbeb7d]
- Updated dependencies [8368f1c]
- Updated dependencies [8368f1c]
- Updated dependencies [8368f1c]
- Updated dependencies [8368f1c]
- Updated dependencies [8368f1c]
- Updated dependencies [31c3996]
- Updated dependencies [95555e7]
- Updated dependencies [657b6b7]
- Updated dependencies [a29a0ea]
- Updated dependencies [de8cd58]
- Updated dependencies [5f6b63a]
- Updated dependencies [83480c6]
- Updated dependencies [83480c6]
- Updated dependencies [83480c6]
- Updated dependencies [013f97d]
- Updated dependencies [5d5e679]
- Updated dependencies [e07566b]
- Updated dependencies [11d28c1]
- Updated dependencies [399e3aa]
- Updated dependencies [e161ad3]
- Updated dependencies [ae1e950]
- Updated dependencies [ba03198]
- Updated dependencies [94608a7]
- Updated dependencies [c35436c]
- Updated dependencies [9b81314]
- Updated dependencies [58a77db]
- Updated dependencies [a9d36d5]
- Updated dependencies [b3d7a70]
- Updated dependencies [514001a]
- Updated dependencies [b3917d9]
- Updated dependencies [c27404f]
- Updated dependencies [a11faee]
- Updated dependencies [2c1cef3]
- Updated dependencies [27c0cf3]
- Updated dependencies [097ef80]
- Updated dependencies [39ab294]
- Updated dependencies [70dae53]
- Updated dependencies [f20f669]
- Updated dependencies [c6954d6]
- Updated dependencies [2bddb19]
- Updated dependencies [bafb8c9]
- Updated dependencies [9c8b65a]
- Updated dependencies [665cab3]
- Updated dependencies [665cab3]
- Updated dependencies [682873d]
- Updated dependencies [1bd14c9]
- Updated dependencies [432c8ab]
- Updated dependencies [62b90d7]
- Updated dependencies [cb45469]
- Updated dependencies [7a606a9]
- Updated dependencies [f3b16fc]
- Updated dependencies [d6d6e87]
- Updated dependencies [df1feae]
- Updated dependencies [ef96c9e]
- Updated dependencies [336e191]
- Updated dependencies [336e191]
- Updated dependencies [454bbb6]
- Updated dependencies [9bdc6d3]
- Updated dependencies [3a7b6eb]
- Updated dependencies [24c554d]
- Updated dependencies [0b12b9e]
- Updated dependencies [55012df]
- Updated dependencies [ce4e205]
- Updated dependencies [3dc33b2]
- Updated dependencies [9969228]
- Updated dependencies [95e24b0]
- Updated dependencies [1a4c7f8]
- Updated dependencies [c7396f1]
- Updated dependencies [434c6c7]
- Updated dependencies [4b59a38]
- Updated dependencies [4727fcb]
- Updated dependencies [d2bc644]
- Updated dependencies [2791138]
- Updated dependencies [cfa9315]
- Updated dependencies [0803a8b]
- Updated dependencies [0d42104]
- Updated dependencies [a3d7588]
- Updated dependencies [b8191f7]
- Updated dependencies [315888d]
- Updated dependencies [01e78dc]
- Updated dependencies [1741c5d]
- Updated dependencies [04b202e]
- Updated dependencies [a186aea]
- Updated dependencies [3711e0b]
- Updated dependencies [a8acee2]
- Updated dependencies [a51920f]
- Updated dependencies [0f6dcac]
- Updated dependencies [682873f]
- Updated dependencies [2123fcc]
- Updated dependencies [00f045d]
  - @objectstack/rest@17.6.0
  - @objectstack/plugin-security@17.6.0
  - @objectstack/spec@17.6.0
  - @objectstack/platform-objects@17.6.0
  - @objectstack/objectql@17.6.0
  - @objectstack/core@17.6.0
  - @objectstack/service-analytics@17.6.0
  - @objectstack/service-automation@17.6.0
  - @objectstack/runtime@17.6.0
  - @objectstack/plugin-auth@17.6.0
  - @objectstack/plugin-sharing@17.6.0
  - @objectstack/service-datasource@17.6.0
  - @objectstack/service-settings@17.6.0
  - @objectstack/types@17.6.0
  - @objectstack/plugin-hono-server@17.6.0

## 17.5.0

### Minor Changes

- a675ad4: The remaining raw `FieldSchema.reference` readers now **REFUSE** a carrier they cannot read, instead of answering "no target" (#18550). The previous release routed the arbiter (`referenceCarrierOf`) and the lint target readers; these were the measured residue of the same ruling — every reader, not just the arbiter.
  
  `FieldSchema.reference` is `z.string().optional()`, so `ObjectSchema.safeParse` refuses an object- or array-valued carrier at the contract door. These reads are the other door: the one a value reaches only when it never went through parse — a hand-built fixture, a raw `registerObject`, a stored row rehydrated past its schema.
  
  **`@objectstack/objectql`** — both of the delete cascade's carrier reads (`planCascadeAtomicity` and `cascadeDeleteRelations`). This is the one with a measurable runtime consequence, and it is why the level is not `patch`:
  
  ```
  before   acct=1 task=1
  delete   RESOLVED true       <- success reported to the caller
  after    acct=0 task=1       <- an ORPHANED master_detail row
  ```
  
  An unreadable carrier made the relation invisible to the cascade, so the parent was deleted, the detail row stayed, and the caller was told the delete succeeded — no `restrict` refusal, no `set_null`, nothing logged. It now refuses before any row is touched.
  
  **`@objectstack/rest`** — the public-form lookup picker's field-def fallback. The field def is also hoisted out of the metadata fetch's `catch {}`, so an unreadable carrier is no longer reported as `LOOKUP_TARGET_MISSING`: "no target is declared" and "the declared target cannot be read" want different fixes from whoever owns the metadata.
  
  **`@objectstack/metadata-protocol`** — the seed dependency graph, which also retires an `as string` cast that asserted exactly what its truthiness guard had not checked.
  
  **`@objectstack/lint`** — the four remaining target readers: `masterDetailCount` (`validate-expressions`), the `displayField` consumer edge (`validate-field-consumers`), the field and action-param targets (`validate-object-references`), and `masterOf` (`validate-sharing-rule-enforceability`).
  
  **`@objectstack/verify`** — `relationTarget`, which no longer degrades an unreadable carrier to the generic "has no `reference` target" an object with no relationship metadata at all receives.
  
  `null`, `undefined` and `''` are ABSENCE, not a wrong shape, and still answer `undefined` at every one of these sites — a field is allowed to name no target, and `StrictField` declares `reference` nullable. Each site's absence answer is pinned alongside its refusal.
  
  Upgrading: nothing conformant changes. A non-string `reference` could not be authored, stored or parsed before this release either; what changes is that one now fails loudly at the read instead of being read as an absent target. If a test asserted the old silence, assert the refusal instead.
- 041d9fd: fix(service-analytics)!: `POST /analytics/dataset/query` asks the OBJECT-level read grant before it serves an inline dataset (#16645)
  
  <!-- adr-0087: not-required (no-migration-prescription) Nothing authorable is renamed, retired or re-typed: no `packages/spec` key changes its name, its type or its optionality, no stored shape moves, and every dataset, dashboard and analytics request body parses byte-identically to before — so `objectstack migrate meta` has nothing to rewrite and this changeset carries no rewrite instructions. What narrows is the ACCEPT SET of a published route at REQUEST time: `POST /analytics/dataset/query` (and the `/analytics/query` and `/analytics/sql` doors) now refuse a caller who holds no object-level read grant on an object the request reads, which is the same verdict `GET /data/<object>` already returns for that caller on that deployment. The remedy for a caller who is refused is a GRANT, held in permission-set data rather than in an authored file: the deployment gives the principal read on the object, exactly as it must today to use `/data`. There is no authored artifact and no stored representation for a migration to act on, and the additions to the contract are additive (a new OPTIONAL `ISecurityService.canReadObject`, new optional keys on three option payloads), which is a widening rather than a retirement. -->
  
  **BREAKING** in the accept-set sense — an accept-set narrowing on a published
  route — landing in the launch window as `minor` on all four packages (the
  lockstep convention: during the window the bump level is not the carrier, this
  banner and the disposition above are). Nothing that was already admitted
  becomes refused **except** the requests `GET /data/<object>` refuses today for
  the same principal, which is the defect, and every analytics read on a
  deployment that registers no `security` service (below). Nothing that was
  refused becomes admitted.
  
  `POST /analytics/dataset/query` now asks the OBJECT-level read grant before it serves an inline dataset, so the analytics door and `GET /data/<object>` reach one admission verdict on every driver.
  
  The route accepts an inline dataset definition (`body.dataset`) from any authenticated caller. On a SQL driver the compiled statement ran through the driver's raw `execute()`, which is documented as a tenant-isolation bypass and which no middleware sits in front of — so the request reached the database having passed exactly ONE of the three read layers (the row scope, threaded since ADR-0021 D-C). A caller with **no grant of any kind** on an object received its row count, and with `dimensions` its grouped counts by any column, where the `/data` door answered `403 PERMISSION_DENIED` for the same principal on the same deployment. On the memory driver the identical request fell through to the ObjectQL engine, which applies all three layers in one place, and was refused. The exposure is not opt-in and an application cannot decline it: a deployment shipping 0 datasets and 0 dashboards has the identical surface, because the reachable slot is the inline definition rather than a declared one.
  
  **This change NARROWS what the analytics doors accept.** Requests that were already refused by `/data` are now refused by analytics too; nothing that was refused becomes admitted. A deployment with no `security` service registered is refused too, fail-closed: `ObjectKernel` and `LiteKernel` throw on a `security` service nothing ever registered, so the bridge below gets no verdict and denies, naming the object. `/data` carries no object-level gate on that deployment, so there analytics refuses reads that `/data` serves. A composition that wants analytics to answer registers a security service, or its host supplies its own `admitObjectRead`.
  
  - **`ISecurityService.canReadObject(object, context)`** (`@objectstack/spec`, optional) — the object-level half of a read, the sibling of `getReadFilter`'s row-level half. It exists because the two are not interchangeable: `getReadFilter` answers "which rows" and answers `undefined` — "no row restriction" — for a caller who may not read the object at all, so a door holding only the filter reads a caller with NO grant as a caller with NO restriction. Fails CLOSED. Absence is a defined state and its fallback is **not** "admit": a consumer composes the same verdict from `explain`, which is not optional.
  - **`@objectstack/plugin-security` implements it** as the middleware's own read gate, arm for arm and in its order — the `isSystem` bypass, the "no permission sets resolved" skip, the #3545 fail-closed refusal on an unresolvable object posture, the ADR-0066 D3 `requiredPermissions` capability AND-gate, the `allowRead` CRUD grant, and the ADR-0090 D10 delegator intersection — from the same primitives the middleware calls, and it is exposed on the registered `security` service.
  - **`@objectstack/service-analytics` asks it once at the door**, for the base object and every joined object, **ahead of strategy selection**. Placement is the fix: two strategies each enforcing their own copy of three layers is the CAUSE of the divergence, not its remedy, so both strategies — and any strategy added later — inherit one verdict by construction. `AnalyticsServicePlugin` auto-bridges the new `admitObjectRead` hook to the `security` service (`canReadObject`, falling back to `explain`), the same way it already bridges `getReadScope`, and warns loudly at init when no security service is registered. The bridge tells three resolutions apart: a context that answers the `security` lookup with nothing (ABSENT) admits, and no in-repo kernel answers that way; a service that cannot be USED — resolving it throws, or it exposes neither `canReadObject` nor `explain` — DENIES and reports at `error`. Resolving it throws on `ObjectKernel` and `LiteKernel` when no `security` service was ever registered, so a deployment that ships no `plugin-security` (or any other security service) is refused here, although `/data` carries no object-level gate on it; for a wired service that cannot be used, `/data`'s middleware does not fall open either.
  - **`@objectstack/verify`** gains `bootStack(app, { databaseDriver: 'sqlite-wasm' | 'memory' })`, because a two-driver equivalence property cannot be measured on one driver — which is how the strategies were allowed to disagree.
  
  The refusal is `PERMISSION_DENIED` / 403, the same code and status the engine path already answers, and it names only the object the caller themselves named.
  
  *Erratum, 2026-10-08 — this entry said that a deployment with no `security` service registered "keeps its previous analytics behaviour by design", that "an ABSENT `security` service admits", and that this "keeps a deployment shipping no `plugin-security` working as before". The sentences were false when published: in the published 17.5.0 packages, `ObjectKernel` and `LiteKernel` throw on a `security` service nothing ever registered, so the bridge took its cannot-be-USED branch and refused the query, fail-closed. ABSENT is reached only by a context that answers the lookup with nothing, and no in-repo kernel does. Two passages above are corrected in place and the BREAKING banner now names that deployment among the requests that become refused; everything else this entry published is unchanged. (Corrected after publication, #22279.)*
- 611795e: verify: let `bootStack` be told which package `multiTenant: true` resolves, so the
  `declared-unresolvable` control can name a subject the workspace can never supply
  
  `BootOptions` gains an optional `organizationsPackage`. It defaults to
  `@objectstack/organizations` and production callers never pass it — the
  operator-facing error still names that package literally, because in every
  production boot it is the subject. Only the specifier moves.
  
  Why it exists: a fixture whose whole content is "this host root DECLARED the
  package and does not have it" cannot state the second half with a name the
  workspace owns. Since ADR-0132 the multi-org runtime is a tracked workspace
  package, pnpm's hoisted store carries it, and a `pnpm exec`-launched runner
  exports a `NODE_PATH` that reaches that store — so such a fixture resolved the
  package out of the ambient workspace the moment it had been built, and its
  verdict became a function of an unrelated package's build state rather than of
  its own directory. The harness's own host-resolution control now hands in a
  `@fixture/*` name and proves the absence instead of assuming it, the repair
  already landed for `packages/qa/dogfood` and `packages/types`.
- 6058cb2: **Clause-②: yes** — new exported symbols on a published package (`bootStackOnce`, `isVerifyRefusal`, and ten new members on the `VerifyStack` every `bootStack` caller already holds), so the accept set a consumer writes against widens. Contract-review tier.
  
  Every `VerifyStack` now carries an **in-process handle** on the stack `bootStack` boots — a way to run a hook, a validation rule, a flow, an action, a seed or a read against the REAL engine and assert on what the engine did, instead of writing through HTTP and inferring from persisted rows, or rebuilding the engine's semantics in a test stand-in.
  
  New members on `VerifyStack` (the same object `bootStack` returns; `api` / `apiAs` / `signIn` / `signUp` / `stop` are unchanged):
  
  - `hooks.run(object, 'insert' | 'update' | 'delete', input, { as })` — one write through the engine's own door as the caller `as` (a bearer token from `signIn` / `signUp`). The bound hook chain, field defaults, declared validations and the SecurityPlugin middleware run inside it, in the engine's order, because this is the very call the REST data ingress makes. Returns what the engine returned; a refusal rejects with the engine's own error (`code`, `statusCode`).
  - `validate(object, record, { as, mode? })` — the engine's dry-run validation pass (`ObjectQL.validate`), nothing written.
  - `flows.run(name, params, { as })` / `flows.resume(run, input, { as })` — the runtime's `/automation` trigger and resume routes driven in-process (no Hono, no socket): the caller's resolved identity is forwarded exactly as the route forwards it, and the engine's `AutomationResult` comes back (plus `flowName`, so the value hands straight to `resume`). A never-dispatched refusal or a failed run rejects with the route's ADR-0112 envelope.
  - `actions.run(object, action, { as, recordId?, params? })` — the `/actions/:object/:action` route driven in-process, the one door carrying the whole action contract (ADR-0066 D4 gate, ADR-0104 param contract, subject-record load, trusted body context). Returns the handler's value.
  - `seed(object, rows)` / `rows(object, where?, { as? })` — real ObjectQL writes (the platform's own seed-replay context) and reads (system-scoped, or as a caller under that caller's grants and RLS).
  - `metadata.object(name)` / `objects()` / `items(type)` / `types()` — the booted `SchemaRegistry`, by its own singular type vocabulary.
  - `tenancy()` — the `tenancy` service AuthPlugin registered (`posture`, `requestedPosture`, `isolationActive`, `degraded`).
  - `contextFor(token)` — the dispatcher's own request-identity resolution, exposed so a test can drive any kernel service as a real caller.
  
  Also new: `bootStackOnce(config, opts?)`, a per-process memo of `bootStack` keyed on the `config` and `opts` object identities — the worker-scoped shared boot `packages/qa/dogfood` kept privately, promoted for suites that run many files under `isolate: false`.
  
  Exported types: `VerifyHandle`, `VerifyRefusal` (with the `isVerifyRefusal` predicate), `AsUser`, `FlowRun`, `FlowRunRef`, `EngineRow`.
  
  **Zero re-implemented semantics.** Every method is a thin facade over a door the kernel wired at boot; the handle assembles no `ExecutionContext`, orders no hooks, evaluates no permission. The package's own tests pin each method against the real service behind it (the PR's ablation record breaks each service in turn and shows only that method's pin going red), pin `hooks.run` against the REST write on the same row **and** the same refusal, and port one hotcrm exemplar (`opportunity_lifecycle`) onto `hooks.run` as the proof of ergonomics.
  
  No boot option was added: the tenancy posture a stack runs under is still chosen by `multiTenant` (the `--multi-tenant` option `os verify` already has) and read back through `tenancy()`. `os verify`, `runCrudVerification` and `runRlsProofs` are unchanged.

### Patch Changes

- bdb247d: `@objectstack/spec/kernel` exports `SEED_WRITE_EXECUTION_CONTEXT`, the one spelling of the seed-write posture every seeder now reads
  
  The execution context a seed write must use — `isSystem`, `skipTriggers`,
  `seedReplay` — had **no exported form**, so every seeder held a private copy of
  it and nothing held the copies equal. There were three on `main`:
  `SeedLoaderService.SEED_OPTIONS` (`@objectstack/metadata-protocol`),
  `SEED_WRITE_OPTIONS` (`@objectstack/runtime`'s `AppPlugin`, whose own docblock
  already recorded that it "mirrors" the first) and `SEED_CONTEXT`
  (`@objectstack/verify`'s fixture writer, which spelled it a third time
  specifically because the runtime kept its copy module-private).
  
  **Why a shared constant rather than three accurate copies.** `skipTriggers` is
  what suppresses "on create" automation for seed rows, and `isSystem` alone does
  **not** suppress dispatch. A seed path that lost that flag once seeded with
  automation live while the main path had it suppressed — a self-trigger loop that
  wedged first boot (#3760). A constant whose divergence re-opens a boot-wedging
  defect is a kernel semantic, not a local detail.
  
  **What is exported, and what deliberately is not.** The **inner**
  `ExecutionContext` value, and nothing wrapped around it:
  
  ```ts
  import { SEED_WRITE_EXECUTION_CONTEXT } from '@objectstack/spec/kernel';
  
  await ql.insert(object, rows, { context: SEED_WRITE_EXECUTION_CONTEXT });
  ```
  
  The `{ context: … }` options bag stays at the call site. It is what all three
  sites ultimately hand to `insert`, but it is an options envelope rather than the
  posture: its type differs per engine method, so freezing one bag onto the
  protocol surface would serve `insert` and no other operation, and it is
  precisely the convenience bundle this export is not.
  
  ⛔ **No behaviour change.** The value is byte-identical to all three previous
  copies, the three flags keep their existing meanings, and no seed path changes
  what it writes or how. The three former copies now read this export, so the two
  option bags are `{ context: SEED_WRITE_EXECUTION_CONTEXT }` and the `verify`
  context is the export itself.
  
  **Additive, so `minor` on `@objectstack/spec`**: one new name on the existing
  `./kernel` entry point, no existing export removed, renamed or narrowed. The
  three consumers take `patch` — their published `dist` changes (an import edge,
  and the constant now resolves through `@objectstack/spec/kernel`) while their
  own public surfaces do not move.
- 5741ff1: Comment-only correction: the reason `bootStack`'s cross-tenant proofs stand in for `@objectstack/organizations` is now stated as the true one.
  
  Those doc comments said the enterprise multi-organization runtime was **cloud-private / not installable in this workspace**. ADR-0132 falsified that: the runtime is open core, Apache-2.0, and published on npm. The effect they describe has not changed, so the text now gives the reason that is actually load-bearing — **ADR-0132's entitlement boundary forbids any framework package DECLARING `@objectstack/organizations`** (`packages/plugins/organizations/src/no-framework-dependents.pin.test.ts`, its mechanical half: "Apps declare it; packages do not"), because the commercial repository ships a licence-gated subclass under the same package name. So `packages/verify` cannot depend on the runtime and cannot resolve it, the `'posture-only'` stand-in stays exactly what it was, and the proof that the real plugin walls tenants still lives in cloud's `security-enterprise` multi-organization integration test.
  
  ⛔ **No behaviour, no dependency and no public surface moves.** `BootOptions.multiTenant` accepts and does the same things it did; the only shipped bytes that change are the doc comments carried into `dist/index.d.ts`. Apps that mount the runtime keep declaring it in their own `package.json`, which is and remains the supported wiring.
- Updated dependencies [863c7c4]
- Updated dependencies [0f95f43]
- Updated dependencies [825d70f]
- Updated dependencies [6057357]
- Updated dependencies [a60e04d]
- Updated dependencies [7f62536]
- Updated dependencies [abc4b83]
- Updated dependencies [7382c5d]
- Updated dependencies [ea2940d]
- Updated dependencies [7d0f911]
- Updated dependencies [48f5200]
- Updated dependencies [245f360]
- Updated dependencies [d0f1845]
- Updated dependencies [9dcdb77]
- Updated dependencies [fdeeea0]
- Updated dependencies [6175da8]
- Updated dependencies [0283cb9]
- Updated dependencies [324968e]
- Updated dependencies [3a5eaea]
- Updated dependencies [c8a006f]
- Updated dependencies [3c48234]
- Updated dependencies [7843663]
- Updated dependencies [eac58c3]
- Updated dependencies [08b213e]
- Updated dependencies [7851fa3]
- Updated dependencies [ce57857]
- Updated dependencies [2d81e39]
- Updated dependencies [744a0a3]
- Updated dependencies [c7d4825]
- Updated dependencies [4844840]
- Updated dependencies [fe71032]
- Updated dependencies [74eaab8]
- Updated dependencies [0b788da]
- Updated dependencies [f7a3495]
- Updated dependencies [97f4f8c]
- Updated dependencies [482d34d]
- Updated dependencies [e526556]
- Updated dependencies [7a25a3e]
- Updated dependencies [305e7fc]
- Updated dependencies [216b066]
- Updated dependencies [839d1b0]
- Updated dependencies [b722547]
- Updated dependencies [ee6fbd7]
- Updated dependencies [2fc092b]
- Updated dependencies [2dfe070]
- Updated dependencies [4f1a56b]
- Updated dependencies [f39ea95]
- Updated dependencies [6059b29]
- Updated dependencies [89a652b]
- Updated dependencies [88a072e]
- Updated dependencies [9c577c1]
- Updated dependencies [d4a1a28]
- Updated dependencies [baf9745]
- Updated dependencies [3d8779d]
- Updated dependencies [0bd7dae]
- Updated dependencies [d34f9b6]
- Updated dependencies [57343f7]
- Updated dependencies [271d6bb]
- Updated dependencies [1e20f81]
- Updated dependencies [38472ce]
- Updated dependencies [8b48903]
- Updated dependencies [2d235bc]
- Updated dependencies [4af758d]
- Updated dependencies [86c5052]
- Updated dependencies [aaacf1d]
- Updated dependencies [6548118]
- Updated dependencies [9dacf61]
- Updated dependencies [146c291]
- Updated dependencies [4db1bf1]
- Updated dependencies [e0e4a56]
- Updated dependencies [7aae005]
- Updated dependencies [bdb247d]
- Updated dependencies [d5c91dd]
- Updated dependencies [63b6818]
- Updated dependencies [c9246fa]
- Updated dependencies [0e51278]
- Updated dependencies [48203ff]
- Updated dependencies [cea85fd]
- Updated dependencies [b6471ba]
- Updated dependencies [ada2869]
- Updated dependencies [d88a47d]
- Updated dependencies [2f1a6f6]
- Updated dependencies [23fc5d6]
- Updated dependencies [2d34f32]
- Updated dependencies [7b1e4a4]
- Updated dependencies [d7c0241]
- Updated dependencies [9e3c485]
- Updated dependencies [e1796ad]
- Updated dependencies [8271c81]
- Updated dependencies [1a25f4a]
- Updated dependencies [c9eb773]
- Updated dependencies [fbc12be]
- Updated dependencies [ec2ede0]
- Updated dependencies [4342c99]
- Updated dependencies [132dd13]
- Updated dependencies [d285bf0]
- Updated dependencies [dfeba25]
- Updated dependencies [9059a94]
- Updated dependencies [0a88a80]
- Updated dependencies [2c1011b]
- Updated dependencies [12bb672]
- Updated dependencies [97233b9]
- Updated dependencies [c199772]
- Updated dependencies [f5a7250]
- Updated dependencies [1a2bb9e]
- Updated dependencies [c54d8d6]
- Updated dependencies [eea7ccc]
- Updated dependencies [eea7ccc]
- Updated dependencies [097d268]
- Updated dependencies [182bbde]
- Updated dependencies [5ce3705]
- Updated dependencies [24d622b]
- Updated dependencies [0252320]
- Updated dependencies [bea41f6]
- Updated dependencies [2eb4724]
- Updated dependencies [e04a0af]
- Updated dependencies [6b97a20]
- Updated dependencies [e7ff9c2]
- Updated dependencies [75237a9]
- Updated dependencies [920f887]
- Updated dependencies [8a017af]
- Updated dependencies [310760d]
- Updated dependencies [2b6a207]
- Updated dependencies [497655f]
- Updated dependencies [ada7012]
- Updated dependencies [3a9ad22]
- Updated dependencies [2b08a72]
- Updated dependencies [758ac40]
- Updated dependencies [6d2571f]
- Updated dependencies [a2c2852]
- Updated dependencies [2bf6ef1]
- Updated dependencies [c744c0a]
- Updated dependencies [092d460]
- Updated dependencies [09e16a5]
- Updated dependencies [98bd798]
- Updated dependencies [cbcae14]
- Updated dependencies [8261ff7]
- Updated dependencies [24489f1]
- Updated dependencies [fc28c1d]
- Updated dependencies [6d64785]
- Updated dependencies [00c332b]
- Updated dependencies [b3b43b6]
- Updated dependencies [d93400f]
- Updated dependencies [b1d3945]
- Updated dependencies [134b410]
- Updated dependencies [84e6b05]
- Updated dependencies [cb1f274]
- Updated dependencies [5c28cc7]
- Updated dependencies [b0eb9a5]
- Updated dependencies [c81e7ff]
- Updated dependencies [17005cc]
- Updated dependencies [e233db9]
- Updated dependencies [176b035]
- Updated dependencies [b5cbfef]
- Updated dependencies [d438b3a]
- Updated dependencies [a83dbb6]
- Updated dependencies [d3a2331]
- Updated dependencies [51297e9]
- Updated dependencies [2d892dd]
- Updated dependencies [156792e]
- Updated dependencies [5ba2ec3]
- Updated dependencies [4d2008c]
- Updated dependencies [abb01f1]
- Updated dependencies [cf39b83]
- Updated dependencies [e64ae15]
- Updated dependencies [02bdeaa]
- Updated dependencies [5762eaf]
- Updated dependencies [66abef3]
- Updated dependencies [25c9a83]
- Updated dependencies [ee5812a]
- Updated dependencies [68fea8b]
- Updated dependencies [c049e74]
- Updated dependencies [bb9794a]
- Updated dependencies [d402e32]
- Updated dependencies [63a8eb4]
- Updated dependencies [9a910c4]
- Updated dependencies [adabccf]
- Updated dependencies [bce5270]
- Updated dependencies [340b6dc]
- Updated dependencies [fe0ae5c]
- Updated dependencies [99fcb4a]
- Updated dependencies [55095cc]
- Updated dependencies [ad067ad]
- Updated dependencies [6e4024c]
- Updated dependencies [0f1cd83]
- Updated dependencies [a3d4c59]
- Updated dependencies [922c755]
- Updated dependencies [74832b6]
- Updated dependencies [c17ff70]
- Updated dependencies [df1b275]
- Updated dependencies [1aa5026]
- Updated dependencies [ef67b47]
- Updated dependencies [877dc03]
- Updated dependencies [2b80461]
- Updated dependencies [2bdb81f]
- Updated dependencies [cd5fdaa]
- Updated dependencies [b9d5422]
- Updated dependencies [c7448dc]
- Updated dependencies [21b7c12]
- Updated dependencies [74327d3]
- Updated dependencies [627382b]
- Updated dependencies [a675ad4]
- Updated dependencies [0b31d90]
- Updated dependencies [5941246]
- Updated dependencies [4efb988]
- Updated dependencies [8015dc8]
- Updated dependencies [4b58dcf]
- Updated dependencies [c23cfb3]
- Updated dependencies [559041d]
- Updated dependencies [e0d0553]
- Updated dependencies [5100c42]
- Updated dependencies [596090e]
- Updated dependencies [5380daa]
- Updated dependencies [00b38d7]
- Updated dependencies [47a9002]
- Updated dependencies [7056ca5]
- Updated dependencies [731f020]
- Updated dependencies [5eebc9e]
- Updated dependencies [72c1640]
- Updated dependencies [5e5ec9f]
- Updated dependencies [170fd83]
- Updated dependencies [1f05ea4]
- Updated dependencies [922923b]
- Updated dependencies [2cac363]
- Updated dependencies [fc91239]
- Updated dependencies [97466dd]
- Updated dependencies [e6c34f6]
- Updated dependencies [062f5cd]
- Updated dependencies [0318faf]
- Updated dependencies [ef256e6]
- Updated dependencies [5d8319f]
- Updated dependencies [43f4766]
- Updated dependencies [4fef271]
- Updated dependencies [554e928]
- Updated dependencies [8e8ea99]
- Updated dependencies [a484966]
- Updated dependencies [b49728f]
- Updated dependencies [2767af8]
- Updated dependencies [021755a]
- Updated dependencies [b929e0a]
- Updated dependencies [dbd4744]
- Updated dependencies [14a762f]
- Updated dependencies [b146102]
- Updated dependencies [215840f]
- Updated dependencies [75c0dac]
- Updated dependencies [9bb059d]
- Updated dependencies [07c6f82]
- Updated dependencies [502f179]
- Updated dependencies [f20fe29]
- Updated dependencies [362035c]
- Updated dependencies [7e0bfce]
- Updated dependencies [c120dbd]
- Updated dependencies [32b5831]
- Updated dependencies [d7f7e34]
- Updated dependencies [875e9ad]
- Updated dependencies [74554a3]
- Updated dependencies [e56112c]
- Updated dependencies [aeaaa44]
- Updated dependencies [43460b9]
- Updated dependencies [13d5294]
- Updated dependencies [44a2332]
- Updated dependencies [f34dda6]
- Updated dependencies [488f4f5]
- Updated dependencies [15f9284]
- Updated dependencies [a4ca69a]
- Updated dependencies [1ff3a8f]
- Updated dependencies [61dd96f]
- Updated dependencies [74fb2f7]
- Updated dependencies [4be0868]
- Updated dependencies [b971924]
- Updated dependencies [2b321a4]
- Updated dependencies [6afa59d]
- Updated dependencies [e37ea4d]
- Updated dependencies [8f6d831]
- Updated dependencies [fa29803]
- Updated dependencies [b01bdbc]
- Updated dependencies [adbdbc5]
- Updated dependencies [6cc8dcd]
- Updated dependencies [ba77509]
- Updated dependencies [c02fa12]
- Updated dependencies [408ca2e]
- Updated dependencies [ec292cf]
- Updated dependencies [dc0ab6a]
- Updated dependencies [19e58e2]
- Updated dependencies [7e1b048]
- Updated dependencies [342808c]
- Updated dependencies [b3615f1]
- Updated dependencies [0b4022b]
- Updated dependencies [a60c913]
- Updated dependencies [0862063]
- Updated dependencies [c736eaa]
- Updated dependencies [4d0bd23]
- Updated dependencies [4045781]
- Updated dependencies [ecf56e7]
- Updated dependencies [0e658fb]
- Updated dependencies [9529989]
- Updated dependencies [236cec1]
- Updated dependencies [5c5b67f]
- Updated dependencies [f9977c1]
- Updated dependencies [eec56c3]
- Updated dependencies [3f9e2ea]
- Updated dependencies [77f54bf]
- Updated dependencies [ccccdcc]
- Updated dependencies [2aac821]
- Updated dependencies [48c91e9]
- Updated dependencies [2b52a5b]
- Updated dependencies [0f057b6]
- Updated dependencies [3875ae6]
- Updated dependencies [a754563]
- Updated dependencies [1c16889]
- Updated dependencies [1912237]
- Updated dependencies [fc29c74]
- Updated dependencies [95fb417]
- Updated dependencies [4ec3987]
- Updated dependencies [5b9402d]
- Updated dependencies [2cf9db7]
- Updated dependencies [3fd3a4f]
- Updated dependencies [dc1b986]
- Updated dependencies [655e8c0]
- Updated dependencies [041c8cf]
- Updated dependencies [5dba7f3]
- Updated dependencies [e3277c3]
- Updated dependencies [cc6dfd9]
- Updated dependencies [7536721]
- Updated dependencies [a5afe38]
- Updated dependencies [9df3934]
- Updated dependencies [0b83e01]
- Updated dependencies [ebc6afe]
- Updated dependencies [bc80e16]
- Updated dependencies [6696056]
- Updated dependencies [0e06f3b]
- Updated dependencies [c1dfa52]
- Updated dependencies [afc3b64]
- Updated dependencies [a6a4361]
- Updated dependencies [2548ba5]
- Updated dependencies [9282578]
- Updated dependencies [0e90a8d]
- Updated dependencies [ecf90b2]
- Updated dependencies [863a775]
- Updated dependencies [44ce049]
- Updated dependencies [2bbb462]
- Updated dependencies [90ff10a]
- Updated dependencies [3bd221d]
- Updated dependencies [2bbebf5]
- Updated dependencies [369bcbe]
- Updated dependencies [3bd28e2]
- Updated dependencies [b7b6cdd]
- Updated dependencies [9347c1f]
- Updated dependencies [c164186]
- Updated dependencies [e7344f0]
- Updated dependencies [4d7e740]
- Updated dependencies [de091b5]
- Updated dependencies [8490127]
- Updated dependencies [14add48]
- Updated dependencies [6aa3188]
- Updated dependencies [a34c27c]
- Updated dependencies [ae7a35a]
- Updated dependencies [ae0c90c]
- Updated dependencies [cf55914]
- Updated dependencies [17bd318]
- Updated dependencies [681868c]
- Updated dependencies [a9fb83e]
- Updated dependencies [0b866bf]
- Updated dependencies [c839986]
- Updated dependencies [2274894]
- Updated dependencies [e462186]
- Updated dependencies [009da14]
- Updated dependencies [b5853da]
- Updated dependencies [4ac9319]
- Updated dependencies [560b724]
- Updated dependencies [16c5473]
- Updated dependencies [55cd8d4]
- Updated dependencies [b276d44]
- Updated dependencies [3f86dc5]
- Updated dependencies [aa04ea2]
- Updated dependencies [e8f163f]
- Updated dependencies [172b4cf]
- Updated dependencies [b9e9609]
- Updated dependencies [b81da66]
- Updated dependencies [4463966]
- Updated dependencies [67c98f6]
- Updated dependencies [b98fbc2]
- Updated dependencies [60fdaa9]
- Updated dependencies [ab82001]
- Updated dependencies [7b76fff]
- Updated dependencies [26550c6]
- Updated dependencies [8e9a425]
- Updated dependencies [e7f69db]
- Updated dependencies [b373596]
- Updated dependencies [7465eeb]
- Updated dependencies [246314d]
- Updated dependencies [84156c7]
- Updated dependencies [ed3546f]
- Updated dependencies [7e6ca17]
- Updated dependencies [980bc05]
- Updated dependencies [bf37b99]
- Updated dependencies [e0f17a3]
- Updated dependencies [7766b62]
- Updated dependencies [0bf85ea]
- Updated dependencies [1df29df]
- Updated dependencies [7ddf396]
- Updated dependencies [226e00c]
- Updated dependencies [8a44ce7]
- Updated dependencies [d4c897e]
- Updated dependencies [ca753c0]
- Updated dependencies [8ecbe0f]
- Updated dependencies [6a4aec7]
- Updated dependencies [d624002]
- Updated dependencies [95ab93f]
- Updated dependencies [a8bcce6]
- Updated dependencies [fa00ebf]
- Updated dependencies [7c1039b]
- Updated dependencies [e4471e6]
- Updated dependencies [e8fcf55]
- Updated dependencies [a08e059]
- Updated dependencies [fe677ae]
- Updated dependencies [6780e34]
- Updated dependencies [536f2d5]
- Updated dependencies [fc646cf]
- Updated dependencies [8d1f7ab]
- Updated dependencies [cfc3bcf]
- Updated dependencies [dd1b803]
- Updated dependencies [949e99b]
- Updated dependencies [16c5a33]
- Updated dependencies [16c5a33]
- Updated dependencies [03d6cb0]
- Updated dependencies [9e7824a]
- Updated dependencies [16c5a33]
- Updated dependencies [9401b84]
- Updated dependencies [437bb0d]
- Updated dependencies [49144fc]
- Updated dependencies [e2c4e12]
- Updated dependencies [329ea2e]
- Updated dependencies [08c8484]
- Updated dependencies [93cfc3f]
- Updated dependencies [6ac33a5]
- Updated dependencies [cfe2387]
- Updated dependencies [443b2f4]
- Updated dependencies [7e7fab7]
- Updated dependencies [b09ce67]
- Updated dependencies [585c9af]
- Updated dependencies [2dccb7d]
- Updated dependencies [4df101c]
- Updated dependencies [6a6a17b]
- Updated dependencies [733822c]
- Updated dependencies [e5cf27d]
- Updated dependencies [a91d12a]
- Updated dependencies [2bcd5cf]
- Updated dependencies [bea6d2e]
- Updated dependencies [f415bcf]
- Updated dependencies [615c468]
- Updated dependencies [5f9d7d7]
- Updated dependencies [0d3ec47]
- Updated dependencies [31d281d]
- Updated dependencies [569d4d2]
- Updated dependencies [9e9bb46]
- Updated dependencies [0d7ed5a]
- Updated dependencies [2aa25ef]
- Updated dependencies [0e1afe8]
- Updated dependencies [288611e]
- Updated dependencies [dfd8e39]
- Updated dependencies [cc40033]
- Updated dependencies [89f87f2]
- Updated dependencies [28ad7e4]
- Updated dependencies [e6b7d8c]
- Updated dependencies [a78f731]
- Updated dependencies [3062e50]
- Updated dependencies [40b315b]
- Updated dependencies [f2c7eef]
- Updated dependencies [7e36a3c]
- Updated dependencies [5a6267f]
- Updated dependencies [0bbe400]
- Updated dependencies [a36a691]
- Updated dependencies [862b6ce]
- Updated dependencies [80153f5]
- Updated dependencies [26daf0b]
- Updated dependencies [826f327]
- Updated dependencies [7e5246d]
- Updated dependencies [c74de10]
- Updated dependencies [db74b16]
- Updated dependencies [2b24b8b]
- Updated dependencies [b810ddb]
- Updated dependencies [7dc45eb]
- Updated dependencies [95f729a]
- Updated dependencies [17e4f52]
- Updated dependencies [dcd3bce]
- Updated dependencies [c5d6b2b]
- Updated dependencies [2d91c9a]
- Updated dependencies [2f122b6]
- Updated dependencies [b285508]
- Updated dependencies [5049a3c]
- Updated dependencies [2c31070]
- Updated dependencies [7db1332]
- Updated dependencies [4a1df19]
- Updated dependencies [aeb0557]
- Updated dependencies [70ce802]
- Updated dependencies [1c1b8c8]
- Updated dependencies [05077d4]
- Updated dependencies [ba5927f]
- Updated dependencies [75b2169]
- Updated dependencies [7fa3e3e]
- Updated dependencies [de8c973]
- Updated dependencies [50e273f]
- Updated dependencies [c745e2b]
- Updated dependencies [9801da1]
- Updated dependencies [65352b7]
- Updated dependencies [e956924]
- Updated dependencies [5c7aa46]
- Updated dependencies [7d63088]
- Updated dependencies [87c37ae]
- Updated dependencies [24b7085]
- Updated dependencies [2304b16]
- Updated dependencies [c7ad16f]
- Updated dependencies [48efe91]
- Updated dependencies [8e02859]
- Updated dependencies [fb38607]
- Updated dependencies [2b53993]
- Updated dependencies [dc07593]
- Updated dependencies [397572e]
- Updated dependencies [e967cbd]
- Updated dependencies [9bf5e67]
- Updated dependencies [8255a51]
- Updated dependencies [45f428d]
- Updated dependencies [9449512]
- Updated dependencies [b2b6a06]
- Updated dependencies [8538edf]
- Updated dependencies [d1c01ff]
- Updated dependencies [6427e2c]
- Updated dependencies [9e1689f]
- Updated dependencies [fb194c7]
- Updated dependencies [b057434]
- Updated dependencies [b43a814]
- Updated dependencies [1378ec7]
- Updated dependencies [f6ceddc]
- Updated dependencies [92ea760]
- Updated dependencies [487a784]
- Updated dependencies [4c42fd1]
- Updated dependencies [76ddab7]
- Updated dependencies [344d475]
- Updated dependencies [5f392f0]
- Updated dependencies [a362e0e]
- Updated dependencies [f26fb8e]
- Updated dependencies [bc2ec80]
- Updated dependencies [40098a4]
- Updated dependencies [94c9302]
- Updated dependencies [0da638c]
- Updated dependencies [041d9fd]
- Updated dependencies [113050e]
- Updated dependencies [5d12b16]
- Updated dependencies [54b3d1d]
- Updated dependencies [634f23d]
- Updated dependencies [f03f6c7]
- Updated dependencies [374d9d3]
- Updated dependencies [ea4d164]
- Updated dependencies [b8ec127]
- Updated dependencies [cf79182]
- Updated dependencies [efa2533]
- Updated dependencies [2c87a48]
- Updated dependencies [a36b526]
- Updated dependencies [dd2fd20]
- Updated dependencies [92865f6]
- Updated dependencies [e81c4e5]
- Updated dependencies [28f9277]
- Updated dependencies [929d9e3]
- Updated dependencies [8a5240a]
- Updated dependencies [c1d54db]
- Updated dependencies [c7af6bd]
- Updated dependencies [1f0b565]
- Updated dependencies [23aa83c]
- Updated dependencies [357f499]
- Updated dependencies [72eeabd]
- Updated dependencies [3c557e2]
- Updated dependencies [80aef80]
- Updated dependencies [c3ebe4a]
- Updated dependencies [b940f32]
- Updated dependencies [e66da5c]
- Updated dependencies [a900841]
- Updated dependencies [65ad77d]
- Updated dependencies [a61ae59]
- Updated dependencies [fb59fb5]
- Updated dependencies [a54ecaa]
- Updated dependencies [854639b]
- Updated dependencies [0780e88]
- Updated dependencies [44c917a]
- Updated dependencies [613d35a]
- Updated dependencies [e08c8b0]
- Updated dependencies [0ee32ed]
- Updated dependencies [2bed4c3]
- Updated dependencies [58b36fa]
- Updated dependencies [4792049]
- Updated dependencies [53ec0b1]
- Updated dependencies [71629a1]
- Updated dependencies [2266438]
- Updated dependencies [0a56d3b]
- Updated dependencies [f8e5790]
- Updated dependencies [cefe068]
- Updated dependencies [d2c1d19]
- Updated dependencies [681871e]
- Updated dependencies [54e8234]
- Updated dependencies [706ad0f]
- Updated dependencies [288fe9c]
- Updated dependencies [e77a23f]
- Updated dependencies [f9e16d8]
- Updated dependencies [d127f9b]
- Updated dependencies [4bbf766]
- Updated dependencies [c17b494]
- Updated dependencies [96684bb]
- Updated dependencies [ab56ea3]
- Updated dependencies [9ca49eb]
- Updated dependencies [a016f08]
- Updated dependencies [d414e2b]
- Updated dependencies [af98a04]
- Updated dependencies [43cbe14]
- Updated dependencies [c86d351]
- Updated dependencies [9cc5010]
- Updated dependencies [6e3462d]
- Updated dependencies [6e3e546]
- Updated dependencies [c4d1759]
- Updated dependencies [f7a9740]
- Updated dependencies [3644fad]
- Updated dependencies [6af2901]
- Updated dependencies [96451ec]
- Updated dependencies [45c2cf9]
- Updated dependencies [0f38ab0]
- Updated dependencies [dfb42c5]
- Updated dependencies [9540590]
- Updated dependencies [ae6dcf6]
- Updated dependencies [9cdffbe]
- Updated dependencies [331a1a2]
- Updated dependencies [9788f1e]
- Updated dependencies [980dc78]
- Updated dependencies [5c8f5af]
- Updated dependencies [3cf6449]
- Updated dependencies [3cf6449]
- Updated dependencies [2bd53f1]
- Updated dependencies [e6965dd]
- Updated dependencies [576d5df]
- Updated dependencies [5f9f846]
- Updated dependencies [5a95b0e]
- Updated dependencies [ca31ff6]
- Updated dependencies [5d527f7]
- Updated dependencies [5bf2330]
- Updated dependencies [775e5ec]
- Updated dependencies [9165d5c]
- Updated dependencies [1c83ca2]
- Updated dependencies [9b9581b]
- Updated dependencies [9ca49eb]
- Updated dependencies [fb7d75f]
- Updated dependencies [d9e1587]
- Updated dependencies [07150b3]
- Updated dependencies [f3b28eb]
- Updated dependencies [fd5cff2]
- Updated dependencies [143c715]
- Updated dependencies [fb2bccf]
- Updated dependencies [0ced0aa]
- Updated dependencies [5b5bd36]
- Updated dependencies [2e8e118]
- Updated dependencies [cca6991]
- Updated dependencies [d2badf7]
- Updated dependencies [2a79726]
- Updated dependencies [d64bcb6]
- Updated dependencies [d4f5232]
- Updated dependencies [396eae3]
- Updated dependencies [470746a]
- Updated dependencies [b7c792b]
- Updated dependencies [ac24458]
- Updated dependencies [7026141]
- Updated dependencies [777d0c2]
- Updated dependencies [cf6e0a1]
- Updated dependencies [ecdfc94]
- Updated dependencies [f04be62]
- Updated dependencies [4280055]
- Updated dependencies [de1a611]
- Updated dependencies [4fba503]
- Updated dependencies [e758131]
- Updated dependencies [db76982]
- Updated dependencies [5cf58eb]
- Updated dependencies [66e266c]
- Updated dependencies [3b1dab9]
- Updated dependencies [7607076]
- Updated dependencies [1555ed4]
- Updated dependencies [776d64c]
- Updated dependencies [03b19d9]
- Updated dependencies [6154165]
- Updated dependencies [199002b]
- Updated dependencies [ab450f4]
- Updated dependencies [21ab410]
- Updated dependencies [025588a]
- Updated dependencies [a49e8ae]
- Updated dependencies [8c9bd8f]
- Updated dependencies [f3e3d59]
- Updated dependencies [9bd4344]
- Updated dependencies [029d8a4]
- Updated dependencies [4215417]
- Updated dependencies [51efbf1]
- Updated dependencies [43e17b8]
- Updated dependencies [9c44eed]
- Updated dependencies [bbca441]
- Updated dependencies [ab1c585]
- Updated dependencies [f6189a4]
- Updated dependencies [7cd5874]
- Updated dependencies [a2509d7]
- Updated dependencies [3cb84d0]
- Updated dependencies [119a02b]
- Updated dependencies [eea8787]
- Updated dependencies [7887077]
- Updated dependencies [29dd1a6]
  - @objectstack/spec@17.5.0
  - @objectstack/plugin-auth@17.5.0
  - @objectstack/platform-objects@17.5.0
  - @objectstack/core@17.5.0
  - @objectstack/types@17.5.0
  - @objectstack/runtime@17.5.0
  - @objectstack/service-settings@17.5.0
  - @objectstack/service-automation@17.5.0
  - @objectstack/rest@17.5.0
  - @objectstack/plugin-hono-server@17.5.0
  - @objectstack/plugin-sharing@17.5.0
  - @objectstack/objectql@17.5.0
  - @objectstack/service-analytics@17.5.0
  - @objectstack/plugin-security@17.5.0
  - @objectstack/service-datasource@17.5.0

## 17.4.0

### Patch Changes

- c550baf: fix(verify): `os verify` no longer reports a green run over a multi-package app it measured nothing about
  
  Every reader in this package took the artifact's **flattened** top level and
  nothing else. A multi-package app whose definitions live under `packages[]` —
  the shape ADR-0130 D4's option B emits — therefore reached `deriveCrudCases`
  with no objects and no datasources, and reached `rlsProbePermissionSet` and
  `declaredPositionNames` with no objects and no positions. Nothing threw. The run
  derived zero CRUD round-trip cases, built an empty RLS probe permission set,
  minted no persona for any declared position, and printed `✓ verify passed`.
  
  That is the most expensive place in the platform for a false green: `verify`'s
  entire job is to be the thing that notices. A missing collection is at least
  missing — zero coverage dressed as a passing run is not.
  
  The four reads now resolve through `resolveArtifactPackageOrder`
  (`@objectstack/core`, ADR-0130 D4+D5), **flattened top level first**:
  
  - `deriveCrudCases` — the objects it derives cases for, and the datasource-by-
    name map behind ADR-0015's double write gate. Both, because objects alone
    would leave a write-opted-in federated object judged against an empty
    datasource map and reported read-only, i.e. skipped by a verifier that says it
    covered it.
  - `declaredPositionNames` — one RLS persona per declared position.
  - `rlsProbePermissionSet` — the object grants and the owner-scoped narrowing
    that are what make an RLS run a probe rather than a report about the object
    gate.
  
  The top-level read still answers first and is returned untouched, so an app on
  today's additive artifact gets a bit-identical answer, and a stack that declares
  an empty collection (`objects: []` is truthy) still gets an empty one. Only a
  top level that does not carry the key at all consults `packages[]`. A malformed
  `packages` array now surfaces `resolveArtifactPackageOrder`'s ADR-0112 refusal
  instead of reading as "this app declares nothing".
- Updated dependencies [fe0d9a4]
- Updated dependencies [ecd2158]
- Updated dependencies [429ec1e]
- Updated dependencies [f2b5e46]
- Updated dependencies [2ed6be6]
- Updated dependencies [ed7243d]
- Updated dependencies [6ba0db4]
- Updated dependencies [625b0c3]
- Updated dependencies [233222e]
- Updated dependencies [dcad825]
- Updated dependencies [6136293]
- Updated dependencies [07f40e5]
- Updated dependencies [6573af9]
- Updated dependencies [54bb2f1]
- Updated dependencies [fd014b1]
- Updated dependencies [ceb4877]
- Updated dependencies [e9fcd6b]
- Updated dependencies [90e7e6d]
- Updated dependencies [98191d2]
- Updated dependencies [2bdabe6]
- Updated dependencies [ca326b5]
- Updated dependencies [f1a1028]
- Updated dependencies [8f404a5]
- Updated dependencies [954cb0b]
- Updated dependencies [159dbad]
- Updated dependencies [7079694]
- Updated dependencies [7783738]
- Updated dependencies [a56baa2]
- Updated dependencies [d4c2cb1]
- Updated dependencies [c1eafe6]
- Updated dependencies [ac9376a]
- Updated dependencies [a775510]
- Updated dependencies [60c0f61]
- Updated dependencies [68437d4]
- Updated dependencies [8b67272]
- Updated dependencies [44c849c]
- Updated dependencies [abb140c]
- Updated dependencies [2e6a2ea]
- Updated dependencies [8333a6c]
- Updated dependencies [3e3ecb0]
- Updated dependencies [3030369]
- Updated dependencies [8e500f2]
- Updated dependencies [4b3955e]
- Updated dependencies [d5d8d50]
- Updated dependencies [4e090ec]
- Updated dependencies [68f8f77]
- Updated dependencies [e08892d]
- Updated dependencies [ae05f2e]
- Updated dependencies [b548e43]
- Updated dependencies [c463d03]
- Updated dependencies [64bd6a3]
- Updated dependencies [13c48c2]
- Updated dependencies [d30ccb9]
- Updated dependencies [b0529e1]
- Updated dependencies [66dc6ab]
- Updated dependencies [6f94458]
- Updated dependencies [6e67b86]
- Updated dependencies [132742f]
- Updated dependencies [81919a7]
- Updated dependencies [85a2459]
- Updated dependencies [50dc214]
- Updated dependencies [e89fa92]
- Updated dependencies [e9fcd6b]
- Updated dependencies [8976ea1]
- Updated dependencies [fb447b4]
- Updated dependencies [56fe8c2]
- Updated dependencies [acabd24]
- Updated dependencies [ab50c8f]
- Updated dependencies [4bc9821]
- Updated dependencies [bc1c1ce]
- Updated dependencies [6491463]
- Updated dependencies [da1cffb]
- Updated dependencies [89cf4d6]
- Updated dependencies [ce8bfc9]
- Updated dependencies [21c5dcb]
- Updated dependencies [ddfbf04]
- Updated dependencies [6d4d5d3]
- Updated dependencies [ed5d557]
- Updated dependencies [65846bc]
- Updated dependencies [bca21f7]
- Updated dependencies [e9fcd6b]
- Updated dependencies [316a20f]
- Updated dependencies [2025b1f]
- Updated dependencies [33388f9]
- Updated dependencies [1a7a7c9]
- Updated dependencies [e9fcd6b]
- Updated dependencies [cbca47d]
- Updated dependencies [acf4d38]
- Updated dependencies [5a91387]
- Updated dependencies [ef3a138]
- Updated dependencies [68d5dfd]
- Updated dependencies [3e21cf0]
- Updated dependencies [4cfc93b]
- Updated dependencies [efd6b43]
- Updated dependencies [859ded3]
- Updated dependencies [fa125f3]
- Updated dependencies [74628d9]
- Updated dependencies [a646120]
- Updated dependencies [6f1ce7d]
- Updated dependencies [7778115]
- Updated dependencies [2c753fe]
- Updated dependencies [52804cd]
- Updated dependencies [3f89967]
- Updated dependencies [53cf263]
- Updated dependencies [21aabbc]
- Updated dependencies [9c270bb]
- Updated dependencies [76c8c5a]
- Updated dependencies [fa85759]
- Updated dependencies [61b4eb3]
- Updated dependencies [cfb64a6]
- Updated dependencies [5f7fa1d]
- Updated dependencies [088f761]
- Updated dependencies [a84e1ce]
- Updated dependencies [a84e1ce]
- Updated dependencies [65846bc]
- Updated dependencies [bf1054a]
- Updated dependencies [d8d2776]
- Updated dependencies [3e7ef9c]
- Updated dependencies [222dc0f]
- Updated dependencies [e9fcd6b]
- Updated dependencies [32c917d]
- Updated dependencies [f9a3c32]
- Updated dependencies [41cbc54]
- Updated dependencies [f502898]
- Updated dependencies [51ae731]
- Updated dependencies [3e560da]
- Updated dependencies [af7edfe]
- Updated dependencies [25a3d91]
- Updated dependencies [6615a02]
- Updated dependencies [9f39897]
- Updated dependencies [b60f48b]
- Updated dependencies [c78c918]
- Updated dependencies [be92d46]
- Updated dependencies [7bf96cf]
- Updated dependencies [142c01c]
- Updated dependencies [4ca358d]
- Updated dependencies [cf9bda4]
- Updated dependencies [784cb92]
- Updated dependencies [7629f4d]
- Updated dependencies [3bd9b34]
- Updated dependencies [51df9fd]
- Updated dependencies [a7da4de]
- Updated dependencies [de0bcdd]
- Updated dependencies [70f7d6d]
- Updated dependencies [d0ee598]
- Updated dependencies [e9fcd6b]
- Updated dependencies [1b6fe3f]
- Updated dependencies [48b0fcf]
- Updated dependencies [c677cda]
- Updated dependencies [6acb37e]
- Updated dependencies [7797102]
- Updated dependencies [f2f6684]
- Updated dependencies [554a160]
- Updated dependencies [f7da71e]
- Updated dependencies [7f745c3]
- Updated dependencies [0a038cc]
- Updated dependencies [26144c2]
- Updated dependencies [e9fcd6b]
- Updated dependencies [97adce2]
- Updated dependencies [a83482c]
- Updated dependencies [9e9f03a]
- Updated dependencies [5eb24f8]
- Updated dependencies [2a3decc]
- Updated dependencies [c64e65f]
- Updated dependencies [cc00df2]
- Updated dependencies [cc00df2]
- Updated dependencies [9fa5775]
- Updated dependencies [ac6213e]
- Updated dependencies [d770b3e]
- Updated dependencies [f4e6adf]
- Updated dependencies [a4816a7]
- Updated dependencies [d5c4022]
- Updated dependencies [ee4a59b]
- Updated dependencies [4db3c61]
- Updated dependencies [5ca314a]
- Updated dependencies [06c762e]
- Updated dependencies [e0af1a8]
- Updated dependencies [11f848e]
- Updated dependencies [4771bd9]
- Updated dependencies [414c1fc]
- Updated dependencies [22c0279]
- Updated dependencies [c930f85]
- Updated dependencies [0db2947]
- Updated dependencies [e13ede8]
- Updated dependencies [7d7ca6c]
- Updated dependencies [65ec530]
- Updated dependencies [92b5d7f]
- Updated dependencies [613bfbd]
- Updated dependencies [abae16a]
- Updated dependencies [e6279dc]
- Updated dependencies [53cbad9]
- Updated dependencies [ec5db7b]
- Updated dependencies [9b459b7]
- Updated dependencies [f5cc78b]
- Updated dependencies [1e43386]
- Updated dependencies [7370989]
- Updated dependencies [289bb43]
- Updated dependencies [094b8fd]
- Updated dependencies [46803fa]
- Updated dependencies [c7aca0d]
- Updated dependencies [1d73d45]
- Updated dependencies [8a12067]
- Updated dependencies [de75e40]
- Updated dependencies [e9fcd6b]
- Updated dependencies [401e50a]
- Updated dependencies [b834b48]
- Updated dependencies [ee32e1c]
- Updated dependencies [8341ed2]
- Updated dependencies [4b0508e]
- Updated dependencies [b31ebfe]
- Updated dependencies [4177ed3]
- Updated dependencies [4c0b22b]
- Updated dependencies [c1d8f98]
- Updated dependencies [8744de9]
- Updated dependencies [a646120]
- Updated dependencies [e9fcd6b]
- Updated dependencies [8e0b297]
- Updated dependencies [d4f9b2a]
- Updated dependencies [5f7fa1d]
- Updated dependencies [2024eca]
- Updated dependencies [6b8c677]
- Updated dependencies [2e35765]
- Updated dependencies [87f0ccc]
- Updated dependencies [aedbaef]
- Updated dependencies [a727043]
- Updated dependencies [c5d6803]
- Updated dependencies [10d05bb]
- Updated dependencies [69602e5]
- Updated dependencies [c3ce76c]
- Updated dependencies [7936b29]
- Updated dependencies [46803fa]
- Updated dependencies [c2a336c]
- Updated dependencies [9f890d3]
- Updated dependencies [0bb2318]
- Updated dependencies [f7db8f4]
- Updated dependencies [1ecee3e]
- Updated dependencies [0cf0867]
- Updated dependencies [4c31f02]
- Updated dependencies [5964124]
- Updated dependencies [9408b7f]
- Updated dependencies [1375344]
- Updated dependencies [ec0a6e7]
- Updated dependencies [3890244]
- Updated dependencies [1157e7b]
- Updated dependencies [2bb0614]
- Updated dependencies [b3820c3]
- Updated dependencies [e9fcd6b]
- Updated dependencies [9bcd9be]
- Updated dependencies [3e9065c]
- Updated dependencies [b398ad2]
- Updated dependencies [ce478db]
- Updated dependencies [6c439f2]
- Updated dependencies [eddd612]
- Updated dependencies [99261a7]
- Updated dependencies [81b426f]
- Updated dependencies [001af1c]
- Updated dependencies [fb77aa5]
- Updated dependencies [3d3f60e]
- Updated dependencies [581d8f8]
- Updated dependencies [f81afe3]
- Updated dependencies [40a44b9]
- Updated dependencies [f89812e]
- Updated dependencies [6d7d740]
- Updated dependencies [f7ffbd6]
- Updated dependencies [7a7fb03]
- Updated dependencies [d61d6e3]
- Updated dependencies [8fd246d]
- Updated dependencies [021a735]
- Updated dependencies [7bdb163]
  - @objectstack/spec@17.4.0
  - @objectstack/runtime@17.4.0
  - @objectstack/core@17.4.0
  - @objectstack/objectql@17.4.0
  - @objectstack/service-analytics@17.4.0
  - @objectstack/service-automation@17.4.0
  - @objectstack/platform-objects@17.4.0
  - @objectstack/plugin-auth@17.4.0
  - @objectstack/service-settings@17.4.0
  - @objectstack/service-datasource@17.4.0
  - @objectstack/rest@17.4.0
  - @objectstack/plugin-hono-server@17.4.0
  - @objectstack/types@17.4.0
  - @objectstack/plugin-security@17.4.0
  - @objectstack/plugin-sharing@17.4.0

## 17.3.0

### Minor Changes

- 50cf294: fix(security,verify): the last two tolerant `reference_to` readers — one made loud, one narrowed with a named reason (#13250)
  
  `@objectstack/spec` declares `reference` as the only relationship spelling and
  `FieldSchema` rejects `reference_to` / `referenceTo` (#11567, "one key, one
  answer"). Three live consumers still read the rejected alias as an accepted
  fallback. The lint reader was narrowed in #13322; the two remaining ones get
  **different** dispositions, because their failure modes are different in kind
  (maintainer ruling, 2026-08-30).
  
  **`@objectstack/plugin-security` — the tolerance STAYS, and is now LOUD.**
  `resolveCbpRelation` reads `ql.getSchema()`, i.e. the `SchemaRegistry`, and a
  raw `registerObject` skips Zod by design, so the alias genuinely reaches it
  (re-measured: a raw round-trip serves the field back as
  `["name","type","required","reference_to"]`, canonical absent). A miss there is
  not a quiet wrong answer, it is a **denial** — `resolveCbpRelation` returning
  null is fail-closed, giving `RLS_DENY_FILTER` (zero rows for every non-admin
  caller) on read and throwing `MasterDetailRelationMissingError` on write. So
  narrowing it would take a raw-registered, alias-spelled `controlled_by_parent`
  object from "access derived from its master" to "everything denied, and writes
  throw": an availability outage on a population that provably exists. The alias
  therefore still resolves, unchanged, and the plugin now reports it **once per
  object** through its own report sink — the same `warn` channel and console
  backed default as every other report site there. The message names the object,
  the field, the alias key and the rename, and states that access is unaffected
  so nobody goes hunting for an outage that did not happen. Nothing is reported
  for the canonical spelling, or when a canonical `reference` won over a stale
  alias on the same field.
  
  The report's granularity is the cache's: it sits inside `resolveCbpRelation`'s
  resolution body, which runs only on a `cbpRelCache` miss, so 25 reads of one
  object produce one report — and it re-arms when `metadata.watch('*')` clears
  that cache, which is exactly when a Studio / AI-authoring author is listening.
  
  **`@objectstack/verify` — narrowed, and the finding says WHY.** `deriveCrudCases`
  reads its config from `loadConfig()`, which does not validate ("the gate lives
  in the loaded module"), so the alias reaches it through two unparsed doors —
  a plain-object config, and the documented `defineStack(cfg, { strict: false })`
  (re-measured: the same fixture is refused by the default strict parse with
  *"Unrecognized key(s) on this field: `reference_to`"*, and survives both doors
  verbatim). Unlike the security reader, verify's failure mode is a **report
  line** rather than a refusal, so narrowing costs coverage, not availability —
  and it is safe. But a verifier that silently under-verifies is the defect
  #5262 was about, so the narrowing ships **with** its reason: an alias-spelled
  required relation now reports
  
  > required lookup field "company_id" spells the rejected alias `reference_to`
  > instead of `reference` — `reference` is the only relationship spelling
  > @objectstack/spec declares, so this app's target "company" was not derived;
  > rename the key
  
  rather than degrading to the generic "has no `reference` target", and an
  optional one is skipped under `relation-rejected-reference-alias:<key>` rather
  than the generic `relation-missing-reference`. Both land in the existing
  free-form `CrudCase.blocked` / `skippedFields[].reason` strings — no new
  exported type, no new status, no widened published surface.
  
  No shipped metadata spells either alias: the repo-wide sweep finds the spelling
  only in tests, the spec's own alias tables and other readers' documentation —
  no example app or platform object uses it.
  
  ⛔ Narrowing the security reader for real remains out of scope here, and is
  only honest behind a migration that sweeps stored / raw-registered metadata
  first.

### Patch Changes

- 4f24e9d: feat(spec,plugin-auth)!: one declared audience posture — `invite_only | email_domain | open`, default `invite_only`
  
  **BREAKING CHANGE (ships as `minor` under the launch-window rule; every publishable package rides the fixed group).** "Who may become a user of an environment's apps" is now ONE declaration instead of an emergent property of five switches — and its default flips to the safe end.
  
  - New authorable surface `auth.audience` on `AuthConfig` (`@objectstack/spec/system`): `posture` (`invite_only` | `email_domain` | `open`), `allowedEmailDomains` (required non-empty for `email_domain`), `selfRegistrationPermissionSet` (required whenever the posture permits self-registration; `admin_full_access` refused). Off-vocabulary postures and inert declarations (domains outside `email_domain`, a permission set under `invite_only`) are refused at parse AND at plugin-auth's config entry — never coerced.
  - **FROM:** an undeclared audience meant open email/password self-registration with no email verification, and self-registrants implicitly fell back to the `member_default` permission set. **TO:** an undeclared audience IS `invite_only` — self-serve sign-up (email/password, social-provider OAuth JIT, magic-link/OTP/phone/anonymous, and any unclassified creation method) is refused `403 SELF_REGISTRATION_CLOSED` unless the address holds a pending `sys_invitation` (the first account on a fresh install is exempt — the bootstrap bypass). One-line fix for deployments that mean to stay open: declare `auth: { audience: { posture: 'open', selfRegistrationPermissionSet: 'member_default' } }`.
  - `email_domain` admits only allowlisted domains (`403 EMAIL_DOMAIN_NOT_ALLOWED` otherwise; exact case-insensitive match, subdomains not implied, `+tag` local parts irrelevant). Any self-registration-permitting posture FORCES `requireEmailVerification` on (an explicit `false` beside it is refused at boot) and grants each self-registrant the DECLARED permission set (`sys_user_permission_set`); a declaration that cannot be resolved refuses admission (`403 AUTH_CONFIG_ERROR`) rather than admitting ungranted.
  - Operator-driven creation is never posture-gated: admin create-user / bulk import, SCIM provisioning, and JIT through operator-registered identity providers (`oidcProviders`, `@better-auth/sso`) keep working under every posture.
  - `/api/v1/auth/config` now serves `features.audiencePosture` and mirrors the forced verification flag; `SELF_REGISTRATION_CLOSED` and `EMAIL_DOMAIN_NOT_ALLOWED` are registered in the ADR-0112 ledger.
  - The BOOTSTRAP bypass counts non-system HUMANS, not `sys_user` rows, so a database still carrying the legacy `usr_system` service row is still a fresh install; the same predicate now backs the dev-admin seed's own precondition. The `emailAndPassword.disableSignUp` bootstrap bypass reads it too.
  - `@objectstack/verify`: `stack.signUp(...)` seeds a pending `sys_invitation` for the address before signing up, so harness fixtures that mint a second/third identity enter through the invitation carve-out under the new default. Fixtures asserting on their environment's pending invitations should filter by their own `organization_id` (the harness rows carry `org_verify_audience_gate`).
  
  <!-- adr-0087: registered audience-posture-default-invite-only -->
- e7191ce: fix(build): give each `exports` condition its own `types` target in the 28 dual-build packages (#13112)
  
  **Published-surface change, zero runtime change.** No emitted byte moves; what
  moves is which declaration file a resolver READS. Maintainer ruling 2026-08-29
  (decision batch #3, verbatim 「同意」) chose declaring the files over deleting
  them.
  
  ## What was wrong
  
  These 28 packages are `"type": "module"` and dual-built, and each spelled one
  `types` condition as a **sibling** of `import`/`require`:
  
  ```json
  "exports": { ".": {
    "types": "./dist/index.d.ts", "import": "./dist/index.js", "require": "./dist/index.cjs"
  } }
  ```
  
  A sibling `types` answers for **both** conditions, so a CommonJS consumer was
  handed `dist/index.d.ts` — an ES-module declaration, because the package is
  `"type": "module"` — for an entry point it reaches with `require`. Measured with
  `tsc --traceResolution` on a `"type": "commonjs"` fixture at `moduleResolution:
  node16`:
  
  ```
  error TS1479: The current file is a CommonJS module whose imports will produce
  'require' calls; however, the referenced file is an ECMAScript module and cannot
  be imported with 'require'.
  ```
  
  The JavaScript at `dist/index.cjs` loads perfectly (`check:dual-build-cjs-loads`
  has asserted that for months). It is the **types** that told the consumer the
  supported `require` entry point could not be required. The `dist/index.d.cts`
  twin tsup emits beside it — 36 files, 5,517,701 B on this build — was named by
  no condition at all and shipped in every tarball unreachable.
  
  ## What changed
  
  Each condition now names its own declaration, the shape TypeScript documents:
  
  ```json
  "exports": { ".": {
    "import":  { "types": "./dist/index.d.ts",  "default": "./dist/index.js" },
    "require": { "types": "./dist/index.d.cts", "default": "./dist/index.cjs" }
  } }
  ```
  
  33 entry points across 27 packages, subpaths included. The root `types` field is
  untouched, so `node10` resolvers are unaffected; the `import` condition resolves
  exactly what it resolved before, measured as an unchanged control in the same
  run.
  
  ## `@objectstack/core` is deliberately NOT changed
  
  Splitting a declaration in two makes TypeScript compare it nominally, and
  `ObjectKernel` carries a `private plugins` member that reaches every plugin
  through `PluginContext.getKernel()`. With core split, whole-repo `pnpm build`
  fails in `@objectstack/verify` with 5 × TS2345 ("Types have separate
  declarations of a private property 'plugins'"); with core held back and the
  other 27 split, 71/71 tasks pass. So core keeps the sibling-`types` shape and
  its two `.d.cts` files (220,854 B) stay unreachable, declared as such in
  `check:dual-build-cjs-loads`. Splitting it needs a decision about core's public
  types, not about an exports map.
  
  ## For consumers
  
  - **ESM consumers: nothing changes.** Same declaration file, byte for byte.
  - **CJS consumers under `node16`/`nodenext`: TS1479 goes away** and the
    declarations they get are the ones built for CommonJS.
  - **`node10` / `moduleResolution: node` consumers: nothing changes** — they never
    read `exports`.
  - Nothing is removed: every path that resolved before still resolves.
  
  Packages that are CJS-first (`require` → `./dist/index.js`, no `"type": "module"`)
  were already correct and are untouched — their `dist/index.d.ts` really is the
  CommonJS declaration. Their ESM mirror (an unreachable `.d.mts` under the
  `import` condition) is a separate, larger population and is filed separately per
  the ruling, not fixed here.
  
  `check:dual-build-cjs-loads` grew a fourth invariant (TYPED) that reds on the old
  shape, so the drift cannot return silently.
- 5cf1c88: fix(cli,verify): the multi-org runtime's remedy stops telling an operator to declare a package the app already declares
  
  The three consumers that turn a failed `@objectstack/organizations` import into
  operator-facing advice picked their remedy with a two-way branch, written when
  `HostImportFailureKind` had exactly two members. A third one — a package the app
  DECLARES, that the install DELIVERED, and whose own `exports` names no runtime
  entry Node can load (a `types`-only or `browser`-only publish, or an unexported
  subpath) — fell into the else leg and rendered the *declare* remedy:
  
  - `objectstack serve`'s ADR-0093 D5 stage-1 fatal ("add the package to THIS APP
    — declare it in the app's package.json and install"),
  - `bootStack({ multiTenant: true })`'s refusal ("Install/link it in THIS APP —
    and DECLARE it in that app's package.json"),
  - the enterprise dogfood probe's skip reason and its `MULTI_ORG=1` throw.
  
  Each of those three also prints the importer's own message, which words the case
  correctly — so the bullet an operator reads first contradicted the diagnosis
  printed underneath it, and prescribed two actions (declare it, install it) that
  were already done and could not have helped: no edit to the app and no install
  action changes what a package publishes.
  
  Every branch now asks *is the declaration the problem?* rather than testing one
  kind. `undeclared` keeps the declare remedy and `declared-unresolvable` keeps
  the install remedy, both byte-for-byte unchanged. The third kind prescribes
  nothing: it names the two things that are NOT the problem and defers to the
  importer's message, which already states that the remedy lives in the package
  and what the package has to publish. No fourth remedy sentence is minted — one
  wording of the package-shape case, in the one place that measured it.
- 9735662: fix(security): walled postures elevate only the env-declared platform owner, never the first registrant (#11184, the framework leg of cloud#1509)
  
  **BREAKING** for walled deployments (`OS_TENANCY_POSTURE=group` or
  `isolated`), shipped as `minor` under the repo's launch-window convention for
  breaking changes. Single-org deployments are byte-for-byte unchanged.
  
  Measured defect (cloud#1509): on a walled multi-tenant SaaS with
  `OS_TENANCY_POSTURE=isolated` and `OS_AUTH_MEMBERSHIP_POLICY=invite-only`, the
  FIRST self-registrant received the cross-tenant `admin_full_access` grant
  (`platform_admin`, `isPlatformAdmin: true`) and — because the default-org
  bootstrap binds "the platform admin" — was merged into the deployment's
  Default Organization as its owner. Whoever curls the public sign-up endpoint
  first owned the platform.
  
  Per the maintainer ruling of 2026-08-23 (verbatim:
  「1509 选择 env 指定 owner 邮箱」):
  
  - **Walled postures: platform admin comes ONLY from the env-declared owner.**
    `bootstrapPlatformAdmin` (plugin-security) no longer promotes the oldest
    human user when the requested posture is walled; it promotes exactly the
    account whose email matches the new `OS_PLATFORM_OWNER_EMAIL` variable
    (case-insensitive, matched whenever that account registers — arrival order
    is irrelevant). Self-registrants are never promoted and, since the shared
    `ensureDefaultOrganization` helper binds only the platform admin, are never
    auto-merged into the Default Organization either.
  - **Fail-closed startup refusal.** A walled posture with no
    `OS_PLATFORM_OWNER_EMAIL` declared refuses to boot from `AuthPlugin.init()`
    with a message naming the variable — never a silent fallback to
    first-registrant elevation. The elevation site itself also refuses
    (`reason: 'walled_owner_email_undeclared'`, logged at `error`) as
    defense-in-depth for compositions that reach the bootstrap without
    plugin-auth (`os meta resync`, bare embeddings).
  - **Single-org posture unchanged.** "First user is owner" stays as ruled
    reasonable there; the new variable is never consulted under `single`.
  - The requested posture (`resolveTenancyPosture()`) is deliberately the input,
    so a walled-requested deployment running degraded
    (`OS_ALLOW_DEGRADED_TENANCY=1`) still refuses first-registrant elevation.
  
  Operator action for walled deployments: set `OS_PLATFORM_OWNER_EMAIL` to the
  operator account's email address before upgrading. Deployments that already
  hold a human platform admin are untouched (the bootstrap remains a no-op once
  any human holds the cross-tenant grant); the variable governs installs that
  have not yet minted their admin. `@objectstack/types` gains the
  `resolvePlatformOwnerEmail()` resolver and the `PLATFORM_OWNER_EMAIL_ENV`
  constant; the verify harness declares the owner email (defaulting to its dev
  admin) for walled fixtures.
  
  <!-- adr-0087: not-required (no-migration-prescription) nothing authorable is removed, renamed or narrowed: no spec key, no metadata spelling and no stored row changes shape, so there is nothing for `os migrate meta` to rewrite and no ledger entry to make. The prescription above is a deployment-environment requirement (declare an env var before boot), which the ADR-0087 ledger does not carry — the refusal itself names the variable at startup. -->
- Updated dependencies [809d417]
- Updated dependencies [387e231]
- Updated dependencies [f794e4e]
- Updated dependencies [cae2169]
- Updated dependencies [bd8795e]
- Updated dependencies [b812a54]
- Updated dependencies [2d4fa75]
- Updated dependencies [0e4e51b]
- Updated dependencies [e84bbf6]
- Updated dependencies [f19475c]
- Updated dependencies [effae80]
- Updated dependencies [efb3513]
- Updated dependencies [d62f990]
- Updated dependencies [c45d8e6]
- Updated dependencies [8064e6d]
- Updated dependencies [6dd3e69]
- Updated dependencies [1dcb995]
- Updated dependencies [2e3e8c7]
- Updated dependencies [e621291]
- Updated dependencies [655b106]
- Updated dependencies [40a93b5]
- Updated dependencies [99ccbb9]
- Updated dependencies [101ad2c]
- Updated dependencies [c8be110]
- Updated dependencies [aa16721]
- Updated dependencies [74cee59]
- Updated dependencies [6747718]
- Updated dependencies [340c5e5]
- Updated dependencies [399ecad]
- Updated dependencies [d5b330d]
- Updated dependencies [39d625f]
- Updated dependencies [dda969c]
- Updated dependencies [1f45690]
- Updated dependencies [277948f]
- Updated dependencies [8bdd955]
- Updated dependencies [3171324]
- Updated dependencies [c5a9a43]
- Updated dependencies [7ef0268]
- Updated dependencies [f3bbbef]
- Updated dependencies [4f24e9d]
- Updated dependencies [e238c79]
- Updated dependencies [8e31083]
- Updated dependencies [cd288b4]
- Updated dependencies [4bb412b]
- Updated dependencies [a5b95ee]
- Updated dependencies [450e73b]
- Updated dependencies [2efa1e1]
- Updated dependencies [35e94c9]
- Updated dependencies [3798424]
- Updated dependencies [e27583e]
- Updated dependencies [4bd6faa]
- Updated dependencies [86cbe37]
- Updated dependencies [6a180e4]
- Updated dependencies [4bb09e8]
- Updated dependencies [474242f]
- Updated dependencies [63cd487]
- Updated dependencies [bd4aa4e]
- Updated dependencies [fe3d74f]
- Updated dependencies [266436a]
- Updated dependencies [803eaab]
- Updated dependencies [f8e8f03]
- Updated dependencies [983edf1]
- Updated dependencies [c6c895c]
- Updated dependencies [c33f185]
- Updated dependencies [eae824e]
- Updated dependencies [9c4c431]
- Updated dependencies [f6fa22c]
- Updated dependencies [56d3c7a]
- Updated dependencies [8bb05ea]
- Updated dependencies [8a483b3]
- Updated dependencies [e560b4d]
- Updated dependencies [3bc2e38]
- Updated dependencies [97bcd99]
- Updated dependencies [7181101]
- Updated dependencies [df59de0]
- Updated dependencies [96e25a8]
- Updated dependencies [f75a38a]
- Updated dependencies [bbbac0f]
- Updated dependencies [a7a7390]
- Updated dependencies [7a25e7d]
- Updated dependencies [d3bee87]
- Updated dependencies [1fa05a6]
- Updated dependencies [5cb62d8]
- Updated dependencies [c85a265]
- Updated dependencies [23843d3]
- Updated dependencies [dcb10a5]
- Updated dependencies [773a999]
- Updated dependencies [35dffea]
- Updated dependencies [ce744bc]
- Updated dependencies [4368411]
- Updated dependencies [77b91bd]
- Updated dependencies [6171331]
- Updated dependencies [73ad0bb]
- Updated dependencies [dc7c226]
- Updated dependencies [d8024f0]
- Updated dependencies [8120808]
- Updated dependencies [c5a7448]
- Updated dependencies [0010797]
- Updated dependencies [776a098]
- Updated dependencies [a58eac3]
- Updated dependencies [5060877]
- Updated dependencies [5a9b7a0]
- Updated dependencies [4f6325d]
- Updated dependencies [52954c0]
- Updated dependencies [2aa8456]
- Updated dependencies [c393b56]
- Updated dependencies [0db5520]
- Updated dependencies [3d79144]
- Updated dependencies [ef8a4b9]
- Updated dependencies [a35fb43]
- Updated dependencies [93809a3]
- Updated dependencies [e755295]
- Updated dependencies [7c0d0c3]
- Updated dependencies [daae7aa]
- Updated dependencies [8dc22d6]
- Updated dependencies [25b1b81]
- Updated dependencies [fa5d137]
- Updated dependencies [a392dbf]
- Updated dependencies [279431e]
- Updated dependencies [948dd6b]
- Updated dependencies [3b4c56c]
- Updated dependencies [ae8edd2]
- Updated dependencies [e25403c]
- Updated dependencies [a81aa9d]
- Updated dependencies [c54d4d3]
- Updated dependencies [1a68552]
- Updated dependencies [d2b2381]
- Updated dependencies [5c9e40a]
- Updated dependencies [0783d7b]
- Updated dependencies [a21d2a9]
- Updated dependencies [67ceb9a]
- Updated dependencies [64baa68]
- Updated dependencies [9fa70d7]
- Updated dependencies [09db64a]
- Updated dependencies [92916e7]
- Updated dependencies [a84f3ea]
- Updated dependencies [f2eaae8]
- Updated dependencies [56c093c]
- Updated dependencies [c09451b]
- Updated dependencies [ba64877]
- Updated dependencies [e7191ce]
- Updated dependencies [35202f1]
- Updated dependencies [7345308]
- Updated dependencies [79b6a22]
- Updated dependencies [30d96ab]
- Updated dependencies [30d96ab]
- Updated dependencies [30d96ab]
- Updated dependencies [f658793]
- Updated dependencies [b1b7d60]
- Updated dependencies [0fd4899]
- Updated dependencies [0dc0eff]
- Updated dependencies [836a29c]
- Updated dependencies [c95ad19]
- Updated dependencies [e58ea8b]
- Updated dependencies [9a71af3]
- Updated dependencies [4a17645]
- Updated dependencies [3795c5f]
- Updated dependencies [919beca]
- Updated dependencies [8ab926b]
- Updated dependencies [01da105]
- Updated dependencies [7317cf2]
- Updated dependencies [e7dfb1d]
- Updated dependencies [e25e839]
- Updated dependencies [5997207]
- Updated dependencies [8b13cc8]
- Updated dependencies [4a4a35d]
- Updated dependencies [86e765a]
- Updated dependencies [1d7e76a]
- Updated dependencies [53dc739]
- Updated dependencies [fd289be]
- Updated dependencies [c3c72a4]
- Updated dependencies [03bf7b1]
- Updated dependencies [7bd6447]
- Updated dependencies [86df0c9]
- Updated dependencies [5a22dd7]
- Updated dependencies [0d7b1f3]
- Updated dependencies [8155855]
- Updated dependencies [f90e820]
- Updated dependencies [b6d3d76]
- Updated dependencies [18d816a]
- Updated dependencies [e8bd715]
- Updated dependencies [b91c351]
- Updated dependencies [a28a3c0]
- Updated dependencies [daeaaf9]
- Updated dependencies [c459da6]
- Updated dependencies [e914733]
- Updated dependencies [f887e52]
- Updated dependencies [881f8d8]
- Updated dependencies [3bfa1e6]
- Updated dependencies [0a8ebf3]
- Updated dependencies [901355c]
- Updated dependencies [1524927]
- Updated dependencies [34ce8e7]
- Updated dependencies [8542bd4]
- Updated dependencies [2af5eac]
- Updated dependencies [c34f693]
- Updated dependencies [00ff228]
- Updated dependencies [33681ea]
- Updated dependencies [bfe13c8]
- Updated dependencies [0fb3044]
- Updated dependencies [4635f3e]
- Updated dependencies [fd289be]
- Updated dependencies [ee3595c]
- Updated dependencies [99d23b1]
- Updated dependencies [c61ad20]
- Updated dependencies [09b4f4e]
- Updated dependencies [30928a6]
- Updated dependencies [de47336]
- Updated dependencies [b2eab95]
- Updated dependencies [93940d4]
- Updated dependencies [3a04b01]
- Updated dependencies [45b9051]
- Updated dependencies [3954fb7]
- Updated dependencies [4805b56]
- Updated dependencies [ddea371]
- Updated dependencies [b9e9227]
- Updated dependencies [bbf1167]
- Updated dependencies [e7f56d6]
- Updated dependencies [6aea1f5]
- Updated dependencies [d395692]
- Updated dependencies [f074616]
- Updated dependencies [0e0bf80]
- Updated dependencies [5894d30]
- Updated dependencies [a3765f6]
- Updated dependencies [2d5cee3]
- Updated dependencies [e22158f]
- Updated dependencies [7404925]
- Updated dependencies [963e2f1]
- Updated dependencies [0c2334f]
- Updated dependencies [66bbb4c]
- Updated dependencies [778c59f]
- Updated dependencies [d2619fd]
- Updated dependencies [af56546]
- Updated dependencies [bd0c5cc]
- Updated dependencies [6acb11a]
- Updated dependencies [33c5fd3]
- Updated dependencies [20b0fdb]
- Updated dependencies [905019b]
- Updated dependencies [a286411]
- Updated dependencies [98c0d33]
- Updated dependencies [368a82e]
- Updated dependencies [a3d5724]
- Updated dependencies [93ea19b]
- Updated dependencies [9ee2dcf]
- Updated dependencies [8cb96ec]
- Updated dependencies [8f10a79]
- Updated dependencies [6269a55]
- Updated dependencies [a17da05]
- Updated dependencies [a8c00e2]
- Updated dependencies [a8fac3a]
- Updated dependencies [e170b0a]
- Updated dependencies [22e5236]
- Updated dependencies [0fb8760]
- Updated dependencies [9dd022a]
- Updated dependencies [e5ce2ed]
- Updated dependencies [3e9c0d8]
- Updated dependencies [9e72090]
- Updated dependencies [be21955]
- Updated dependencies [bc56e18]
- Updated dependencies [be21955]
- Updated dependencies [a9ee989]
- Updated dependencies [4d0d944]
- Updated dependencies [15d58db]
- Updated dependencies [aaa4e65]
- Updated dependencies [d63b014]
- Updated dependencies [9abe4e4]
- Updated dependencies [2cc7122]
- Updated dependencies [a4e4d2d]
- Updated dependencies [48d8ff3]
- Updated dependencies [50d6c92]
- Updated dependencies [9e0ba21]
- Updated dependencies [b8562ff]
- Updated dependencies [311433f]
- Updated dependencies [3a86a65]
- Updated dependencies [3e5ad08]
- Updated dependencies [9abe4e4]
- Updated dependencies [4cda78c]
- Updated dependencies [b7131f3]
- Updated dependencies [e5812fa]
- Updated dependencies [7085f90]
- Updated dependencies [dee4dd4]
- Updated dependencies [ce7e497]
- Updated dependencies [c351a84]
- Updated dependencies [51ecb2f]
- Updated dependencies [9086761]
- Updated dependencies [20b79be]
- Updated dependencies [f6344e7]
- Updated dependencies [42a117b]
- Updated dependencies [1401ae7]
- Updated dependencies [e577445]
- Updated dependencies [4297fe7]
- Updated dependencies [e398863]
- Updated dependencies [d16df74]
- Updated dependencies [d79c602]
- Updated dependencies [f11fc61]
- Updated dependencies [e808890]
- Updated dependencies [8f79379]
- Updated dependencies [e6ca40e]
- Updated dependencies [066dd3b]
- Updated dependencies [0c77ea4]
- Updated dependencies [017130a]
- Updated dependencies [52954c0]
- Updated dependencies [466b389]
- Updated dependencies [c5b9ccc]
- Updated dependencies [9e5cd71]
- Updated dependencies [b0d7d54]
- Updated dependencies [3800e42]
- Updated dependencies [c68c670]
- Updated dependencies [1f6d047]
- Updated dependencies [c616c2c]
- Updated dependencies [89eb997]
- Updated dependencies [7131f12]
- Updated dependencies [a02540f]
- Updated dependencies [d81838c]
- Updated dependencies [aa5994e]
- Updated dependencies [be93457]
- Updated dependencies [7c342f4]
- Updated dependencies [159e05e]
- Updated dependencies [090f230]
- Updated dependencies [a65db76]
- Updated dependencies [2cf5a96]
- Updated dependencies [15eb2c9]
- Updated dependencies [5691b07]
- Updated dependencies [14b1145]
- Updated dependencies [092b9da]
- Updated dependencies [9cfc1f7]
- Updated dependencies [dd999ce]
- Updated dependencies [63f3b43]
- Updated dependencies [8ce628a]
- Updated dependencies [2a6122b]
- Updated dependencies [225e769]
- Updated dependencies [5619aac]
- Updated dependencies [8af88dd]
- Updated dependencies [31bb2e7]
- Updated dependencies [502ff8b]
- Updated dependencies [fb5fbb8]
- Updated dependencies [d7b3963]
- Updated dependencies [33184fd]
- Updated dependencies [7c41693]
- Updated dependencies [db39dfc]
- Updated dependencies [3c0f3ea]
- Updated dependencies [4f65837]
- Updated dependencies [26deb31]
- Updated dependencies [b72db01]
- Updated dependencies [f64668d]
- Updated dependencies [dce5cd4]
- Updated dependencies [9688f58]
- Updated dependencies [9690d11]
- Updated dependencies [556ebc1]
- Updated dependencies [177ebdc]
- Updated dependencies [ad54eb3]
- Updated dependencies [599515d]
- Updated dependencies [8d237b4]
- Updated dependencies [936aa2d]
- Updated dependencies [b003cf2]
- Updated dependencies [c4e8bbc]
- Updated dependencies [7286dd5]
- Updated dependencies [2d2e6f0]
- Updated dependencies [2d8dd8d]
- Updated dependencies [6a571d3]
- Updated dependencies [22d573e]
- Updated dependencies [b5a2398]
- Updated dependencies [348860c]
- Updated dependencies [d48929e]
- Updated dependencies [5383fa6]
- Updated dependencies [5b3ff63]
- Updated dependencies [967402a]
- Updated dependencies [5c7cbe3]
- Updated dependencies [356bd71]
- Updated dependencies [878aa2e]
- Updated dependencies [1a6a19c]
- Updated dependencies [064d484]
- Updated dependencies [527e050]
- Updated dependencies [dd33bf9]
- Updated dependencies [4cb2a90]
- Updated dependencies [3f64fe6]
- Updated dependencies [f4e741b]
- Updated dependencies [fe72aa5]
- Updated dependencies [bc5156f]
- Updated dependencies [5700d83]
- Updated dependencies [df657d9]
- Updated dependencies [9c7d9d4]
- Updated dependencies [21196cf]
- Updated dependencies [74a7804]
- Updated dependencies [a548550]
- Updated dependencies [3519f8d]
- Updated dependencies [1394768]
- Updated dependencies [53d3689]
- Updated dependencies [da43fde]
- Updated dependencies [10220a7]
- Updated dependencies [a933ed7]
- Updated dependencies [ec4c4d2]
- Updated dependencies [87075b1]
- Updated dependencies [6202043]
- Updated dependencies [8519095]
- Updated dependencies [bb4ea80]
- Updated dependencies [d38ad7f]
- Updated dependencies [8965398]
- Updated dependencies [add6a1b]
- Updated dependencies [6e33394]
- Updated dependencies [b3a63d3]
- Updated dependencies [1c7adc7]
- Updated dependencies [6d178a4]
- Updated dependencies [f60ab90]
- Updated dependencies [911da5f]
- Updated dependencies [89448a5]
- Updated dependencies [7986d97]
- Updated dependencies [49f0dcf]
- Updated dependencies [033a34c]
- Updated dependencies [4d25d22]
- Updated dependencies [1ffee51]
- Updated dependencies [ab47816]
- Updated dependencies [192b2ba]
- Updated dependencies [09b0d7b]
- Updated dependencies [5ae4303]
- Updated dependencies [ece4dad]
- Updated dependencies [469cbc9]
- Updated dependencies [e9b377e]
- Updated dependencies [e6ac0c6]
- Updated dependencies [84199cb]
- Updated dependencies [146f448]
- Updated dependencies [735f5c7]
- Updated dependencies [7303cbf]
- Updated dependencies [a7e18de]
- Updated dependencies [366f895]
- Updated dependencies [29ef1e1]
- Updated dependencies [73c8466]
- Updated dependencies [dc75ba8]
- Updated dependencies [90ff957]
- Updated dependencies [cce0aa9]
- Updated dependencies [e764507]
- Updated dependencies [cff17af]
- Updated dependencies [39404f3]
- Updated dependencies [18b53ac]
- Updated dependencies [71627f7]
- Updated dependencies [e1d773e]
- Updated dependencies [ca1965f]
- Updated dependencies [8619f95]
- Updated dependencies [b706af9]
- Updated dependencies [db8c288]
- Updated dependencies [0e5fe7f]
- Updated dependencies [a3c4215]
- Updated dependencies [460134a]
- Updated dependencies [add4360]
- Updated dependencies [fc8627e]
- Updated dependencies [050d8d8]
- Updated dependencies [e0abc38]
- Updated dependencies [1e4d2eb]
- Updated dependencies [b853cf3]
- Updated dependencies [fc9ba76]
- Updated dependencies [13bf05d]
- Updated dependencies [20293d6]
- Updated dependencies [67192ce]
- Updated dependencies [953a81f]
- Updated dependencies [4af6c44]
- Updated dependencies [1272f0a]
- Updated dependencies [6c3f9f5]
- Updated dependencies [18b53ac]
- Updated dependencies [b70a55d]
- Updated dependencies [0f94cc7]
- Updated dependencies [8d06347]
- Updated dependencies [3194c91]
- Updated dependencies [65759ba]
- Updated dependencies [7307191]
- Updated dependencies [a11c1a5]
- Updated dependencies [71f9cd1]
- Updated dependencies [ee17d86]
- Updated dependencies [cdbd920]
- Updated dependencies [18c432e]
- Updated dependencies [3c418c4]
- Updated dependencies [47d9b77]
- Updated dependencies [fa8715a]
- Updated dependencies [a933ed7]
- Updated dependencies [b3ca463]
- Updated dependencies [a933ed7]
- Updated dependencies [0d4a6a8]
- Updated dependencies [518d5e5]
- Updated dependencies [6643ba1]
- Updated dependencies [eeba2ef]
- Updated dependencies [ec4c4d2]
- Updated dependencies [424f73c]
- Updated dependencies [cccbe51]
- Updated dependencies [a8d6b1d]
- Updated dependencies [e4a7695]
- Updated dependencies [87075b1]
- Updated dependencies [fc58a99]
- Updated dependencies [14cfc00]
- Updated dependencies [1c6f7b4]
- Updated dependencies [e854a53]
- Updated dependencies [dfebfc8]
- Updated dependencies [598b7ec]
- Updated dependencies [ffbb7a1]
- Updated dependencies [9981f31]
- Updated dependencies [a23603e]
- Updated dependencies [d028b37]
- Updated dependencies [5563bfb]
- Updated dependencies [06017ed]
- Updated dependencies [f7b25c5]
- Updated dependencies [122ef38]
- Updated dependencies [4a37870]
- Updated dependencies [428f9b2]
- Updated dependencies [aa7ff56]
- Updated dependencies [811a3c2]
- Updated dependencies [1401ae7]
- Updated dependencies [2fd3f1c]
- Updated dependencies [ebb0822]
- Updated dependencies [c41b42e]
- Updated dependencies [aae0cb3]
- Updated dependencies [8094834]
- Updated dependencies [e49d988]
- Updated dependencies [c4db311]
- Updated dependencies [a40c0f9]
- Updated dependencies [50cf294]
- Updated dependencies [750fff5]
- Updated dependencies [c19035e]
- Updated dependencies [ececf7a]
- Updated dependencies [d173125]
- Updated dependencies [4a0141c]
- Updated dependencies [7d3b1b7]
- Updated dependencies [8eeca27]
- Updated dependencies [8425c17]
- Updated dependencies [7cbe705]
- Updated dependencies [a5ef1d8]
- Updated dependencies [87ad30c]
- Updated dependencies [772d5de]
- Updated dependencies [ce80ec2]
- Updated dependencies [cc837db]
- Updated dependencies [9d7f725]
- Updated dependencies [b372318]
- Updated dependencies [97a2263]
- Updated dependencies [29d0676]
- Updated dependencies [0169d49]
- Updated dependencies [6bd3231]
- Updated dependencies [d2b5ba8]
- Updated dependencies [3c1bbd2]
- Updated dependencies [b799ac5]
- Updated dependencies [8f74307]
- Updated dependencies [d23dc08]
- Updated dependencies [644ad50]
- Updated dependencies [b997272]
- Updated dependencies [c0714eb]
- Updated dependencies [9735662]
- Updated dependencies [bf8d129]
- Updated dependencies [4d5b4f8]
- Updated dependencies [e3f056f]
- Updated dependencies [5d16379]
- Updated dependencies [aa0688a]
- Updated dependencies [0da7cd2]
- Updated dependencies [28a5c3e]
- Updated dependencies [4bc18e5]
- Updated dependencies [cad8b42]
- Updated dependencies [9f57f1e]
  - @objectstack/spec@17.3.0
  - @objectstack/runtime@17.3.0
  - @objectstack/objectql@17.3.0
  - @objectstack/plugin-security@17.3.0
  - @objectstack/platform-objects@17.3.0
  - @objectstack/core@17.3.0
  - @objectstack/service-automation@17.3.0
  - @objectstack/plugin-auth@17.3.0
  - @objectstack/service-settings@17.3.0
  - @objectstack/types@17.3.0
  - @objectstack/service-analytics@17.3.0
  - @objectstack/rest@17.3.0
  - @objectstack/service-datasource@17.3.0
  - @objectstack/plugin-sharing@17.3.0
  - @objectstack/plugin-hono-server@17.3.0

## 17.2.0

### Patch Changes

- 46d34ab: `createHostImporter`: resolve the undeclared fallback from the CALLER, not from `@objectstack/types`
  
  The helper's documented contract said the undeclared case "falls back to the importing
  package's own resolution". It did not. The fallback was a bare `import()` written inside
  `@objectstack/types`, and Node ESM resolves a bare specifier against the module that
  CONTAINS the call — so it resolved from `@objectstack/types`, which under a pnpm-isolated
  layout can see only its own single dependency, `@objectstack/spec`. Measured from an app
  declaring nothing: `@objectstack/plugin-auth`, `@objectstack/plugin-audit` and `chalk` all
  resolve from `packages/cli` and all failed through the helper. Under a hoisted npm/yarn
  layout the same fallback usually does find the caller's dependencies, so the claim was
  green in some installs and absent in others.
  
  `createHostImporter(hostRoot, options)` now takes the caller's resolution base as
  `options.fallbackImport` — the caller's own `import()`, written in the calling module:
  
  ```ts
  createHostImporter(hostRoot, { fallbackImport: (s) => import(s) })
  ```
  
  **minor, not patch, and not major.** New exported API (`HostImporterOptions`,
  `FallbackImport`, a second parameter) makes it additive rather than a fix-only patch. It
  is not a breaking change because the parameter is optional and omitting it keeps the
  previous resolution base exactly — an existing caller compiles and behaves as before. The
  `undeclared` failure text now names that retained default when a caller has not passed a
  base, so the gap reports itself instead of being rediscovered by measurement.
  
  `@objectstack/verify` (patch) passes its own base from `bootStack`. Measured: this changes
  nothing for `@objectstack/organizations`, the only specifier it routes through the helper —
  that package is cloud-private and resolves from nowhere in the framework workspace. It is
  what stops the next app-supplied package added to that path from silently missing
  `packages/verify`'s own dependencies.
  
  A string `parentURL` / `import.meta.url` base was measured on Node v22.22.2 and rejected in
  both spellings: `import.meta.resolve`'s parent argument is silently ignored without
  `--experimental-import-meta-resolve` (a change that would have compiled, run, and pinned
  green while ignoring the base), and `createRequire(parentURL)` is CJS resolution, which
  honours `NODE_PATH` — the hole the declaration gate exists to close, re-opened on the
  fallback path.
- Updated dependencies [8f04d9a]
- Updated dependencies [4d7c564]
- Updated dependencies [6936d07]
- Updated dependencies [59eb04d]
- Updated dependencies [9f05b7d]
- Updated dependencies [7d483e1]
- Updated dependencies [530c1df]
- Updated dependencies [163a162]
- Updated dependencies [26dea14]
- Updated dependencies [128684d]
- Updated dependencies [3b2af5e]
- Updated dependencies [5337ef1]
- Updated dependencies [7d2d112]
- Updated dependencies [03bdd14]
- Updated dependencies [5fa0d72]
- Updated dependencies [8cc8401]
- Updated dependencies [7bf3fb7]
- Updated dependencies [02b3b07]
- Updated dependencies [2570ab0]
- Updated dependencies [5886ee6]
- Updated dependencies [bbe643c]
- Updated dependencies [e634ecf]
- Updated dependencies [ec79b11]
- Updated dependencies [222d06f]
- Updated dependencies [95437e7]
- Updated dependencies [b20c8d2]
- Updated dependencies [f76fe42]
- Updated dependencies [4257e4e]
- Updated dependencies [3e26359]
- Updated dependencies [6ce58a7]
- Updated dependencies [d806081]
- Updated dependencies [d23e3a0]
- Updated dependencies [9a1ed7a]
- Updated dependencies [f3a8134]
- Updated dependencies [98ea344]
- Updated dependencies [b03a880]
- Updated dependencies [46d34ab]
- Updated dependencies [914c413]
- Updated dependencies [55809a0]
- Updated dependencies [5b0af2b]
- Updated dependencies [ee2ff45]
- Updated dependencies [5b39785]
- Updated dependencies [47cd3ec]
- Updated dependencies [1048500]
- Updated dependencies [52db1d1]
- Updated dependencies [5649efb]
- Updated dependencies [9d7d2de]
- Updated dependencies [c815c50]
- Updated dependencies [795ea05]
- Updated dependencies [2306a76]
- Updated dependencies [e5ea701]
- Updated dependencies [26f3588]
- Updated dependencies [9e04c3e]
- Updated dependencies [38cf397]
- Updated dependencies [67630c4]
- Updated dependencies [a40dcc1]
- Updated dependencies [def0d3e]
- Updated dependencies [8d0bb79]
- Updated dependencies [57e4571]
- Updated dependencies [112a8c6]
- Updated dependencies [13a3dca]
- Updated dependencies [5acb58d]
- Updated dependencies [a16ff50]
- Updated dependencies [e222a53]
- Updated dependencies [acb4dbc]
- Updated dependencies [2e3cf95]
- Updated dependencies [4c93387]
- Updated dependencies [d728325]
- Updated dependencies [504c8d5]
- Updated dependencies [a037f7c]
- Updated dependencies [c49007a]
- Updated dependencies [047ac86]
- Updated dependencies [3ee8ddf]
- Updated dependencies [16cef97]
- Updated dependencies [a79bd35]
- Updated dependencies [490879a]
- Updated dependencies [6ceaa4b]
- Updated dependencies [145ba75]
- Updated dependencies [15ea214]
- Updated dependencies [de19489]
- Updated dependencies [c684d00]
- Updated dependencies [d29e271]
- Updated dependencies [4389fe9]
- Updated dependencies [13a6cb4]
- Updated dependencies [9f483d9]
- Updated dependencies [923c424]
- Updated dependencies [b419135]
- Updated dependencies [88e32a8]
- Updated dependencies [0ab81d1]
- Updated dependencies [ba6c9ed]
- Updated dependencies [a24b7fa]
- Updated dependencies [1ec36b7]
- Updated dependencies [df287e6]
- Updated dependencies [93304c2]
- Updated dependencies [bc400af]
- Updated dependencies [5f2e54c]
- Updated dependencies [189373b]
- Updated dependencies [af1636c]
- Updated dependencies [86a8ec9]
- Updated dependencies [d9353b9]
- Updated dependencies [35ad101]
- Updated dependencies [ceb33a9]
- Updated dependencies [dccbcec]
- Updated dependencies [6439f8b]
- Updated dependencies [73d9795]
- Updated dependencies [8012960]
- Updated dependencies [266654d]
- Updated dependencies [45204a5]
- Updated dependencies [9b0172d]
- Updated dependencies [f34f56b]
- Updated dependencies [24ba050]
- Updated dependencies [f399618]
- Updated dependencies [75e9301]
- Updated dependencies [2810695]
  - @objectstack/platform-objects@17.2.0
  - @objectstack/plugin-auth@17.2.0
  - @objectstack/spec@17.2.0
  - @objectstack/objectql@17.2.0
  - @objectstack/runtime@17.2.0
  - @objectstack/core@17.2.0
  - @objectstack/plugin-security@17.2.0
  - @objectstack/service-analytics@17.2.0
  - @objectstack/service-automation@17.2.0
  - @objectstack/rest@17.2.0
  - @objectstack/service-datasource@17.2.0
  - @objectstack/plugin-hono-server@17.2.0
  - @objectstack/types@17.2.0
  - @objectstack/plugin-sharing@17.2.0
  - @objectstack/service-settings@17.2.0

## 17.1.0

### Patch Changes

- Updated dependencies [56656aa]
- Updated dependencies [c9f5950]
- Updated dependencies [d6e80b2]
- Updated dependencies [07e630e]
- Updated dependencies [66beee0]
- Updated dependencies [2f65b1b]
- Updated dependencies [ca2e020]
- Updated dependencies [720ee95]
- Updated dependencies [e717ba1]
- Updated dependencies [f287435]
- Updated dependencies [e7bccaa]
- Updated dependencies [2782805]
- Updated dependencies [e43d63a]
- Updated dependencies [e374b4d]
- Updated dependencies [5047cb8]
- Updated dependencies [ed4ca59]
- Updated dependencies [445ae4d]
- Updated dependencies [5aadce3]
- Updated dependencies [f2920e1]
- Updated dependencies [bcf2755]
- Updated dependencies [a433122]
- Updated dependencies [bc6434b]
- Updated dependencies [96f397a]
- Updated dependencies [9aa8890]
- Updated dependencies [48032c9]
- Updated dependencies [7c9c1dd]
- Updated dependencies [03520eb]
- Updated dependencies [2277443]
- Updated dependencies [a751f7d]
- Updated dependencies [eccb8b2]
- Updated dependencies [650cd3d]
- Updated dependencies [b735507]
- Updated dependencies [91c6c28]
- Updated dependencies [75b7c24]
- Updated dependencies [cf0d902]
- Updated dependencies [498f4e8]
- Updated dependencies [cc5c07b]
- Updated dependencies [d5552ca]
- Updated dependencies [d9813a9]
- Updated dependencies [4c178c1]
- Updated dependencies [8640fb2]
- Updated dependencies [5c38492]
- Updated dependencies [2420641]
- Updated dependencies [2ad91c3]
- Updated dependencies [f57fb38]
- Updated dependencies [3508678]
- Updated dependencies [00777a0]
- Updated dependencies [d491625]
- Updated dependencies [04d03c3]
- Updated dependencies [6a51704]
- Updated dependencies [2d0af57]
- Updated dependencies [c1731d0]
- Updated dependencies [c766ec3]
- Updated dependencies [7337f30]
- Updated dependencies [420804d]
- Updated dependencies [8656d67]
- Updated dependencies [51a46a4]
- Updated dependencies [c8e85fc]
- Updated dependencies [3d61924]
- Updated dependencies [5244fd7]
- Updated dependencies [716ac9b]
- Updated dependencies [a38408a]
- Updated dependencies [e9534a4]
- Updated dependencies [6feac91]
- Updated dependencies [62b1427]
- Updated dependencies [7ea1372]
- Updated dependencies [23abe27]
- Updated dependencies [985a9cd]
- Updated dependencies [b2789ad]
- Updated dependencies [5f5e234]
- Updated dependencies [a8189ae]
- Updated dependencies [26e70fb]
- Updated dependencies [27a567d]
- Updated dependencies [4ea921c]
- Updated dependencies [42b05af]
- Updated dependencies [0ccea4a]
- Updated dependencies [3ab2488]
- Updated dependencies [2b292ce]
- Updated dependencies [185c7bd]
- Updated dependencies [abcf853]
- Updated dependencies [8b9eba5]
- Updated dependencies [d575779]
- Updated dependencies [94f7ef8]
- Updated dependencies [c5ac5e4]
- Updated dependencies [a777944]
- Updated dependencies [66dbec4]
- Updated dependencies [6aceca9]
- Updated dependencies [dd88e1c]
- Updated dependencies [856527c]
- Updated dependencies [870f710]
- Updated dependencies [45862a5]
- Updated dependencies [79c46da]
- Updated dependencies [1e050a5]
- Updated dependencies [152bff8]
- Updated dependencies [7ff3975]
- Updated dependencies [29d055b]
- Updated dependencies [65589d6]
- Updated dependencies [2c86fe3]
- Updated dependencies [e196c6a]
- Updated dependencies [24173e9]
- Updated dependencies [4ab7523]
- Updated dependencies [19539b4]
- Updated dependencies [b705a6c]
- Updated dependencies [f8eb736]
- Updated dependencies [11b779e]
- Updated dependencies [4e71ae1]
- Updated dependencies [739fe5b]
- Updated dependencies [20067c5]
- Updated dependencies [d09d0fd]
- Updated dependencies [5ed8ee6]
- Updated dependencies [e783e16]
- Updated dependencies [4bfe1a5]
- Updated dependencies [b537855]
- Updated dependencies [2065e31]
- Updated dependencies [6cb88d9]
- Updated dependencies [b69d0f5]
- Updated dependencies [4dc8a61]
- Updated dependencies [4d47afe]
- Updated dependencies [4fc4a3c]
- Updated dependencies [90a12fb]
- Updated dependencies [e4e5c6e]
- Updated dependencies [72050cc]
- Updated dependencies [d70428a]
- Updated dependencies [4dfa369]
- Updated dependencies [9a56784]
- Updated dependencies [d00d2f6]
- Updated dependencies [df0c12d]
- Updated dependencies [d31785f]
- Updated dependencies [c308a4f]
- Updated dependencies [5e2f594]
- Updated dependencies [e2899f6]
- Updated dependencies [7ff5aa2]
- Updated dependencies [b6c7690]
- Updated dependencies [2a6ebaf]
- Updated dependencies [855591f]
- Updated dependencies [17854cb]
- Updated dependencies [e6e1de4]
- Updated dependencies [6a12e5e]
- Updated dependencies [3851f87]
- Updated dependencies [09b880b]
- Updated dependencies [c73eacd]
- Updated dependencies [f8537df]
- Updated dependencies [712e185]
- Updated dependencies [88e1bac]
- Updated dependencies [693c788]
- Updated dependencies [0961065]
- Updated dependencies [2a29caa]
- Updated dependencies [9e2e682]
- Updated dependencies [09a6eee]
- Updated dependencies [1a7f907]
- Updated dependencies [0425db9]
- Updated dependencies [cd455c8]
- Updated dependencies [e1bb0ca]
- Updated dependencies [05864fb]
- Updated dependencies [326f5de]
- Updated dependencies [501ed0e]
- Updated dependencies [f047810]
- Updated dependencies [30d3752]
- Updated dependencies [21995d7]
- Updated dependencies [c80e7ae]
- Updated dependencies [499f55e]
- Updated dependencies [09a9a8a]
- Updated dependencies [07026cf]
- Updated dependencies [5d4f3d5]
- Updated dependencies [4d80e8b]
- Updated dependencies [6a5e6ad]
- Updated dependencies [30b1c63]
- Updated dependencies [7fc01db]
- Updated dependencies [079b457]
- Updated dependencies [e43b211]
- Updated dependencies [c86799f]
- Updated dependencies [b030055]
- Updated dependencies [03fa4c9]
- Updated dependencies [5989b0d]
- Updated dependencies [19db5fa]
- Updated dependencies [8f266f1]
- Updated dependencies [2b9d33a]
- Updated dependencies [ad217b1]
- Updated dependencies [f01c0ee]
- Updated dependencies [fab693b]
- Updated dependencies [b53d38e]
- Updated dependencies [890b38f]
- Updated dependencies [8bee54b]
- Updated dependencies [b5f6b26]
- Updated dependencies [04f8fdb]
- Updated dependencies [7a537ce]
- Updated dependencies [593c4bf]
- Updated dependencies [b2a451f]
- Updated dependencies [c25b2d5]
- Updated dependencies [6158146]
- Updated dependencies [84cb121]
- Updated dependencies [ca19ee8]
- Updated dependencies [147eadc]
- Updated dependencies [a675b4d]
- Updated dependencies [b887013]
- Updated dependencies [ff08691]
- Updated dependencies [60e0f90]
- Updated dependencies [90c5285]
- Updated dependencies [402c125]
- Updated dependencies [7901b2d]
- Updated dependencies [7c2f386]
- Updated dependencies [56bca91]
- Updated dependencies [b3f9831]
- Updated dependencies [79394d7]
- Updated dependencies [730fd9a]
- Updated dependencies [8a9e7f4]
- Updated dependencies [3d0ded8]
- Updated dependencies [44bc51d]
- Updated dependencies [bbbfcfc]
- Updated dependencies [1258dca]
- Updated dependencies [4639cec]
- Updated dependencies [91c4ff5]
- Updated dependencies [73cfddf]
- Updated dependencies [d634e66]
- Updated dependencies [682b86b]
- Updated dependencies [6a1b45e]
  - @objectstack/spec@17.1.0
  - @objectstack/platform-objects@17.1.0
  - @objectstack/plugin-auth@17.1.0
  - @objectstack/types@17.1.0
  - @objectstack/runtime@17.1.0
  - @objectstack/plugin-security@17.1.0
  - @objectstack/rest@17.1.0
  - @objectstack/core@17.1.0
  - @objectstack/objectql@17.1.0
  - @objectstack/service-automation@17.1.0
  - @objectstack/service-datasource@17.1.0
  - @objectstack/plugin-sharing@17.1.0
  - @objectstack/plugin-hono-server@17.1.0
  - @objectstack/service-settings@17.1.0
  - @objectstack/service-analytics@17.1.0

## 17.0.0

### Major Changes

- d48aad5: refactor(driver-sql)!: `analyzeQuery` / `findWithWindowFunctions` 不再吃 `any`，窗口门自带扁平形类型 (#6212 批 A+E)

  #5181（PR #6076）收窄了 `IDataDriver` 声明的六个方法，#6075（PR #6210）让五个驱动的实现跟上。收尾漏下的是**驱动自有、不在 `IDataDriver` 上**的那批查询门：它们同样吃 query AST，签名却是 `any`。本次处理 SQL 驱动的两个。

  `any` 在 query 参数上不是「对象名没检查」，而是**检查全关**：`where` 的 filter 方言、`orderBy` 的 sort node 形状、`limit`/`offset` 是不是数字，全部被抹掉——而这两个方法体读的恰恰就是这些字段。`$like` 当年就是从同一个口子活到运行时的（cloud#1030、cloud#1053 实测 20 处）。

  **`analyzeQuery` → `DriverQuery`。** 它是 `explain()` 的实现体，而 `explain()` 本来就声明 `DriverQuery` 并一行转发过来——收窄前这一对是自相矛盾的：契约门声明 AST，它背后的实现声明 `any`。方法体只读 `fields` / `where` / `orderBy` / `limit` / `offset`，全在 `DriverQuery` 内，因此这是一次纯注解：driver-sql 与 driver-sqlite-wasm 实测零报错、零 fixture 改动。

  **`findWithWindowFunctions` → 驱动本地的扁平形类型**，新导出 `SqlWindowFunctionQuery` / `SqlWindowFunctionSpec`：

  ```ts
  import type { SqlWindowFunctionQuery } from "@objectstack/driver-sql";

  const ranked = await sqlDriver.findWithWindowFunctions("employee", {
    windowFunctions: [
      {
        function: "rank",
        alias: "salary_rank",
        partitionBy: ["department"],
        orderBy: [{ field: "salary", order: "desc" }],
      },
    ],
  });
  ```

  它**不能**标 `DriverQuery`：`query.windowFunctions` 在 spec 是 `retiredKey()` 墓碑（#4286），`QueryAST['windowFunctions']` 解析为 `undefined`，标上去会让这道门自己已发布文档里的载荷编译不过。类型因此写成 `Omit<DriverQuery, 'windowFunctions'> & { windowFunctions?: SqlWindowFunctionSpec[] }`——契约那一半照旧受检，驱动私有那一半由驱动自己声明。

  类型放在驱动层、**不进 `packages/spec`**，是接着 #4286 的判断往下走：那次删掉 `WindowFunctionNodeSchema` 的理由正是它声明了 `field` / `over` / `frame` 这些门从不读的成员；再往 spec 加一套窗口词汇就是反悔那个判断。spec 的删除注记与 `migrations/registry.ts` 的迁移处方里逐字写着的 `{ function, alias, partitionBy?, orderBy? }`，就是这个类型的出处，三处必须始终说同一句话。请求面的墓碑**没有**被重新打开：`analyzeQuery('o', { windowFunctions: [...] })` 依然是编译错误。

  **顺带（#6212 批 F）**：`@objectstack/verify` 的 `BucketableDriver.aggregate` 从 `query: unknown` 收到 `DriverQuery`。这是一个**已发布**的结构替身，cloud 的 driver-turso 照着它实现——声明 `unknown` 不叫「最小」，叫没检查，并且放任该文件里两处 AST 字面量各自把对象名多写一遍（#5181 的那种冗余）。同时删掉一处 `as never`：那个 cast 只是因为字面量推断把 `'count'` 放宽成了 `string`，注上类型就不需要它了。这里**不预断**驱动自身 `aggregate` 参数类型的收窄（#6212 批 B，排在 #6203 之后）——方法参数按双变比较，驱动那边声明 `any`、`QueryAST` 还是收窄后的类型，都照样满足这个替身。

  **零运行时改动**，全部是类型注解与两处冗余键的删除（实测全仓驱动无一读 `query.object`）。测试：driver-sql 935、driver-sqlite-wasm 254、driver-turso 804、verify 17、dogfood 520 全绿。

  **迁移面**：直接调用这两道门的嵌入方，把内联字面量里编译器指出来的键改对即可（TS2353）。本仓实测非测试生产者为零，两道门只有各自驱动包的测试在用，零处需要改动。标 major 的依据与 #5181 / #6075 一致：**源码级破坏性**（调用点内联字面量与 `BucketableDriver` 的导出形状），运行时行为零变化；`check:api-surface` 只记录导出的存在与否、不记录签名，所以这条说明是该变更唯一的下游载体。

### Minor Changes

- 587fc91: feat(analytics): the executeAggregate bridge carries ExecutionContext — ADR-0021 D-C second belt

  The analytics→engine bridge now forwards the request's `ExecutionContext` to
  `engine.aggregate`, so the engine's own middleware chain scopes analytics reads
  independently of the analytics layer's `getReadScope`.

  **Why.** `BaseEngineOptions.context` has always been `.optional()`, so nothing
  forced the bridge to pass it — and it did not. An authenticated aggregate
  reached the engine with no principal, plugin-security's principal-less fall-open
  skipped its RLS injection, and the only thing left scoping the query was the
  strategy remembering to call `getReadScope`. #3597 was a strategy that did not,
  and both belts were off at once.

  `getReadScope` stays: the two resolve scope through different paths (engine
  middleware vs `security.getReadFilter`), and a deployment without
  plugin-security has only the analytics layer. This is depth, not a replacement.

  - `StrategyContext` gains `context?: ExecutionContext`, bound per call by
    `AnalyticsService` from `query()` / `generateSql()` / `queryDataset()`.
  - `StrategyContext.executeAggregate` and the `AnalyticsServicePlugin` /
    `AnalyticsService` `executeAggregate` config options gain `context?:
ExecutionContext`. **Custom bridges should forward it** to their engine; the
    built-in auto-bridge does. Purely additive — an existing bridge that ignores
    it keeps working exactly as before.
  - `DimensionLabelDeps.fetchRecordLabels` and `resolveDimensionLabels` each gain
    an optional trailing `context`, beside the `scope` / `resolveScope` that
    #3639 added — the same two-belt split as the aggregate path.
  - `BootOptions.analytics` (`@objectstack/verify`) overrides the
    AnalyticsServicePlugin instance, so a gate can boot with the analytics belt
    off and assert the engine-side belt alone still scopes.

  **Also fixed on the same seam:**

  - `fetchRecordLabels` — the dimension display-label lookup — is row-granular
    (one row per record, real display names). #3639 gave it the analytics-layer
    belt (the referenced object's own read scope); it now also carries the
    context, so the engine scopes the same read independently.
  - `ObjectQLStrategy.generateSql` emitted no `WHERE` at all, so the
    `/analytics/sql` preview read as an unscoped table scan while the real
    aggregate was scoped. It now renders the caller's filters and the read scope.
    The preview never executed, so this was misleading output rather than a leak.

- 680e8e8: feat(verify): `checkDateBucketParity` — pin the seam between pushed-down and in-memory date bucketing

  A driver that advertises `supports.queryDateGranularity[g]` is telling
  `engine.aggregate` it may push `dateGranularity: g` down as SQL instead of
  fetching rows and bucketing them in JS. The two are then not two features but
  one feature with two implementations, and the engine picks between them per
  query — a granularity the driver advertises goes down as SQL, one it does not
  goes to `applyInMemoryAggregation`, and a non-UTC timezone forces the in-memory
  path regardless. A dashboard can cross that seam mid-drill-down.

  Nothing checked that they agree. That is how #3773 shipped: SQLite stores a
  `Field.datetime` as INTEGER epoch milliseconds, `strftime` read the bare integer
  as a Julian day number, and every row bucketed as NULL — a trend chart collapsed
  into a single bar while every gate stayed green. The driver's own bucket suites
  build their fixtures with `knex.schema.createTable` + `t.string(...)`, which is
  ISO TEXT — the half `strftime` parses natively — and the engine never
  second-guesses a granularity a driver claims to support.

  `checkDateBucketParity(driver)` rounds a fixture through the driver and, for
  every granularity it advertises, compares its pushed-down result against the
  REAL `applyInMemoryAggregation` over the driver's own `find()` rows. Both
  temporal storage forms are probed under one object (`Field.datetime` and
  `Field.date` naming the same calendar days), so a storage-form leak shows up as
  the two columns bucketing differently even when each is internally consistent.
  A granularity the driver does not advertise is skipped, never faulted.

  It follows `checkReadCoercion`: human-readable problems (empty = conformant), no
  test-runner dependency, driver taken structurally — so an out-of-tree driver
  runs the identical contract against itself. That matters most for cloud's
  `driver-turso`, which is remote SQLite with exactly the epoch storage that broke
  here.

  Wired up in `packages/qa/dogfood/test/date-bucket-parity-conformance.test.ts`
  against driver-sql and driver-sqlite-wasm, with negative controls that pin what
  the checker can detect. Verified against the real regression, not just fakes:
  reverting the #3773 fix turns the gate red on both drivers with a diagnostic
  naming the collapsed bucket.

  The three test files that hand-copy `bucketDateValue` (driver-sql cannot depend
  on objectql) now say what their `⚠️ Keep in sync` comments cannot enforce — a
  copy that stops tracking its original leaves the copy and the SQL agreeing with
  each other while both are wrong — and point at the executable check. The same
  pointer is on `bucketDateValue` itself, which is where an edit would start the
  drift.

- a227ed7: fix(objectql)!: one key for the empty group bucket — real `null`, on both aggregation paths (#3839)

  A grouped row whose dimension value is empty now carries `null` for that
  dimension no matter which way the aggregate ran. Downstream code can test the
  empty bucket with a plain `value == null` again: charts render their own empty
  label, drill-through on that bucket builds `field = null` and returns the rows
  it should, and a dashboard no longer changes shape when the driver, the
  granularity or the reference timezone changes.

  ### What was wrong

  `engine.aggregate` has two implementations of one feature. It pushes the
  aggregate down as SQL when the driver advertises every requested granularity and
  the reference timezone is UTC; otherwise it fetches rows and buckets them in JS.
  The two disagreed about how to spell "empty":

  ```
  --- same dataset, same query, one row with a NULL value ---
    pushed-down SQL : [{ "key": null,     "type": "null",   "total": 2 }, …]
    in-memory       : [{ "key": "(null)", "type": "string", "total": 2 }, …]
  ```

  The measures were always right — only the key's type and literal differed —
  which is why this went unnoticed for so long: every total reconciled. But the
  engine picks a path per query, so the same data produced a different bucket key
  on SQLite-plus-UTC-plus-`month` than on `week` (which SQLite does not advertise),
  a non-UTC timezone, or `driver-rest` / `driver-memory` / a remote Turso, all of
  which bucket in memory unconditionally.

  It was never date-specific either. A plain `groupBy: ['stage']` over a NULL
  column diverged the same way.

  Consumers are written against `null` — they check `== null` and supply their own
  empty label ('—', '(empty)', a localized "Uncategorized"). The sentinel defeated
  every one of them: it rendered a raw English debug string in the UI, and a drill
  on the empty bucket compiled to `field = '(null)'` and matched nothing.

  The in-memory path's comment justified the string as staying "consistent with
  the client `useReportData` hook". That hook was removed with ADR-0021, and the
  literal never appeared in it.

  ### What changed

  - `applyInMemoryAggregation` and `bucketDateValue` (`@objectstack/objectql`) key
    the empty bucket as `null`. `bucketDateValue` now returns `string | null`. A
    null instant and an unparseable one still share one bucket, because SQL cannot
    tell them apart either (`strftime('%Y-%m', 'not-a-date')` is NULL).
  - The internal composite bucket id is JSON-encoded, so the empty bucket stays
    distinct from a row whose value is the literal string `"null"`.
  - `bucketKeyToCalendarRange` (`@objectstack/core`) accepts `string | null`. The
    empty bucket has no calendar span, so a drill on it opens the unscoped
    superset instead of an invented bound — unchanged behavior, honest signature.
  - The driver output contract in `@objectstack/spec` now states the rule: a row
    with no value keys as `null`, never a sentinel. Propagating NULL through the
    bucket expression is the whole of it; a driver only breaks it by adding a
    `COALESCE`.

  ### Gates

  `checkDateBucketParity` (`@objectstack/verify`) deliberately carried no null
  instant, because the divergence would have failed it for a reason it was not
  about. Its fixture now has one, so the convergence is held in place — including
  for out-of-tree drivers that run the check against themselves.

  Two fixes were needed to make that fixture meaningful:

  - The check folded bucket labels through `String(value)`, which turns SQL NULL
    into `'null'` — a label a TEXT column can genuinely hold. A driver spelling
    "empty" as a string could compare equal to one returning real NULL. The empty
    bucket is now keyed out of band.
  - Label sets were compared with `JSON.stringify`, which is sensitive to key
    insertion order. Row order is not part of this contract and the two paths
    naturally differ (SQL sorts its groups; the in-memory path emits first-seen
    order), so a driver with entirely correct buckets could be reported as
    disagreeing — with an empty diff message, since nothing actually differed.
    The comparison is now order-insensitive.

  A new dogfood check covers the non-date half against real drivers: same dataset,
  plain and date-bucketed `groupBy`, both paths, one key.

- b25a116: fix(verify): resolve the enterprise organizations package from the HOST APP (#4700)

  `bootStack(app, { multiTenant: true })` — and therefore `objectstack verify
--multi-tenant` — could never load `@objectstack/organizations`. Node ESM
  resolves a bare `import()` against the **importer's own realpath**, which for
  `packages/verify` is inside the framework workspace, while the enterprise
  package is cloud-private and only ever lives in the verified app's
  `node_modules`. Every real host app fell into the catch and was told to
  "Install/link it in this workspace" — about a package it had already installed.
  Same defect class as cloud#1013, which fixed `objectstack serve`; #4699 fixed
  that one call site and this issue tracked the two the sweep left behind.

  **New: `@objectstack/types/node`.** The host-app resolver (`createHostRequire` /
  `createHostImporter`) moved out of `packages/cli/src/utils/import-from-host.ts`
  — where `@objectstack/verify` and the dogfood suite could not import it without
  inverting the dependency direction — into a **node-only subpath export** of
  `@objectstack/types`. One behaviour, one source; the CLI now consumes it and its
  private copy is deleted.

  It is a subpath and **not** the root export because `@objectstack/types` is a
  dependency of `@objectstack/hono` ("edge-compatible REST API server for
  Cloudflare Workers, Deno, Bun, and Node") and of the plugin layer a `LiteKernel`
  boots on Workers. The root entry reaches zero `node:` builtins, and a Workers
  bundle breaks on `node:module` even when nothing calls it. `tsup` emits the two
  entries as separate self-contained bundles (`splitting: false`), and a test
  walks the root's import graph and fails on the first reachable `node:`
  specifier, so the isolation is enforced rather than merely intended. Same
  arrangement `@objectstack/metadata` already ships for its `./node` subpath.

  **New: `BootOptions.hostRoot`** (optional, defaults to `process.cwd()`) names
  the app whose `node_modules` supplies those optional packages — for a harness
  booting an app that is not the working directory.

  **The dogfood multi-org gates had never run.** Two suites probed availability
  with the same bare `import()` and so were **constant-false** — not "false
  because absent" but false by construction, in every environment including the
  cloud CI whose comment claimed it ran them. The #1994 cross-tenant RLS proof and
  the attachments cross-tenant isolation block had therefore never executed while
  the suite reported green (Prime Directive #10, test-suite edition). They now
  resolve like the runtime does, and `OS_TEST_MULTI_ORG_ENABLED=1` declares that a
  run is expected to ship the package — turning a silent skip into a loud failure,
  so a run can no longer pass by quietly not running the gates it exists for.

- 02dc076: feat(types,cli,verify)!: 只解析 host app 声明过的包 —— `NODE_PATH` 不再算数,ADR-0093 D5 那道墙从此与启动方式无关 (#4719)

  **问题:契约写下了,但从没被检查过。** `@objectstack/types/node` 的
  `createHostRequire` 返回一个 CJS `createRequire`,而 CJS 解析认 `NODE_PATH`
  (`Module.globalPaths`)。pnpm 生成的 bin shim 第一件事就是
  `export NODE_PATH=<workspace>/node_modules/.pnpm/node_modules`,于是任何被工作区里
  **任意一个包**传递依赖到的包都能"从 host app 解析成功" —— 跟这个 app 声明了什么毫无关系。

  实测(cloud `apps/objectos-ee`,当时未声明 `@objectstack/organizations`):
  `pnpm start`(经 shim)boot 成功、插件表里有 `Organizations`、ADR-0093 D5 一声不吭;
  `node node_modules/@objectstack/cli/bin/run.js serve`(不经 shim)则
  `✖ FATAL: tenancy posture 'isolated' was requested…` 并 exit 1。同一个 app、同一份
  `package.json`、同一个 posture,**只因为进程是怎么被拉起来的**,走出两种结果。
  而 D5 的报错一直在教 operator "declare it in the app's package.json" —— 那正是
  CLI 从来没检查过的那件事。

  **改法:声明即执行。** 解析前先读 `<hostRoot>/package.json`;只有包名出现在
  `dependencies` / `devDependencies` / `optionalDependencies` / `peerDependencies`
  的 **键**里,才去 host 的 `node_modules` 里查它。仅仅"能被解析到"不再算数 ——
  那正是让契约失效的那个偶然。未声明的包退回到 importing package 自身的解析
  (ESM,不认 `NODE_PATH`),框架自有的包加载路径不受影响。

  **两种失败从此分开报。** 今天它们都塌成同一条 `MODULE_NOT_FOUND`,补救办法却相反:

  - **未声明** —— 指向"在 app 的 `package.json` 里声明并安装",并说明为什么
    hoisting / `NODE_PATH` 不被接受;
  - **声明了但解析不到** —— 明确说这是**安装**问题(`pnpm install`、生产 prune
    砍掉了它、dist 没构建),别再让人回去重看那份已经写对的 `package.json`。

  分类经新导出的 `hostImportFailureKind(err)` 暴露给调用方;两种错误都仍带
  `code: 'MODULE_NOT_FOUND'`,`isModuleNotFoundError` 的既有判定不变。

  **BREAKING — 哪类部署会从假绿变红,以及怎么修。**

  1. **靠 hoisting 苟着的部署。** 一个 app 请求了 walled tenancy posture
     (`OS_TENANCY_POSTURE=group` / `isolated` 或 `OS_MULTI_ORG_ENABLED=1`)、
     却没在自己的 `package.json` 里声明 `@objectstack/organizations`,过去经 pnpm
     shim 启动能正常 boot —— 现在会命中 ADR-0093 D5 并 exit 1。
     **修法:在那个 app 的 `package.json` 里声明该依赖并安装。**
     这些部署本来就在未声明状态下运行,红的是一直存在的事实,不是新引入的故障:
     同一个 app 不经 shim 启动今天就已经是 exit 1。
     (同样适用于 `@objectstack/service-ai` / `@objectstack/service-ai-studio`,以及
     `bootStack({ multiTenant: true })`、dogfood 的 enterprise 门。)

  2. **`createHostImporter` 的签名变了**,因为它现在需要 host 的**根目录**才能读到
     那份 manifest,而一个 `NodeRequire` 无法被问出它锚在哪里:

     ```diff
     - createHostImporter(createHostRequire(hostRoot))
     + createHostImporter(hostRoot)                     // 省略参数 = process.cwd(),同旧默认
     ```

     `createHostRequire` 本身保持不变,仍然导出。

  新增导出(`@objectstack/types/node`):`HOST_DECLARATION_FIELDS`、
  `HostDeclarationField`、`HostDeclaration`、`readHostDeclaration`、
  `isDeclaredByHost`、`packageNameFromSpecifier`、`HostImportFailureKind`、
  `HOST_IMPORT_FAILURE_KIND`、`hostImportFailureKind`。

- de113a4: BREAKING(auth): `organization/create` 改判**实际生效的** tenancy posture —— 没有组织墙的部署不再能创建组织 (#5261)

  `POST /api/v1/auth/organization/create` 的闸门此前判的是操作者**请求的** posture
  (`postureEnforcesWall(resolveTenancyPosture())`,一次纯 env 读)。现在判 `tenancy` 服务给出的
  **生效** posture —— `tenancy?.posture ?? resolveTenancyPosture()`,与 `/auth/config` 的
  `features.multiOrgEnabled` 是**同一次求值**。

  ## 为什么

  两个站点此前只在一种形状下分叉,而那种形状恰恰是最不该放行的一种 —— ADR-0093 D5 **降级态**:
  请求了 `isolated`/`group`,但企业包 `@objectstack/organizations` 缺席,于是 `tenancy.posture`
  解析为 `single` 且 `degraded=true`。此时:

  - 闸门读「请求」→ **放行**;
  - `/auth/config` 读「生效」→ `multiOrgEnabled=false`,console 把「创建组织」入口**藏起来**。

  结果是 UI 没有按钮而 API 打得通,并且建出来的每一个组织都是**没有任何引擎强制的租户边界** ——
  声明了但没强制,ADR-0049 最讨厌的那一类,只不过发生在部署层。改判生效 posture 之后两者同解、
  永不分叉:**没有墙,就没有组织**,无论这个部署是从未要过墙,还是要了没拿到。

  ## 破坏性影响(有意为之)

  **没有安装企业包 `@objectstack/organizations` 的部署将完全无法创建组织**,任何 env 组合都不行 ——
  `OS_TENANCY_POSTURE=isolated`、`OS_MULTI_ORG_ENABLED=true`、两个一起设,都不再能把闸门说通。
  这是一次实打实的能力收缩,不是 knob 纠正,所以搭 v17 主版本车。

  | 部署形状                                          | 改前   | 改后          |
  | ------------------------------------------------- | ------ | ------------- |
  | 有企业包,posture `isolated` / `group`(墙真的立着) | 200    | **200**(不变) |
  | **请求了墙但企业包缺席(D5 降级态)**               | 200    | **403** ⚠️    |
  | `single` / 两个 knob 都不设                       | 403    | 403(不变)     |
  | 未注册 `tenancy` 服务的精简嵌入(回落 env 解析)    | 按 env | 按 env(不变)  |

  `serve.ts` 本来就在降级态**默认拒绝启动**(要 `OS_ALLOW_DEGRADED_TENANCY=1` 才走),所以这条收缩
  命中的是一个已经需要显式选择才能到达的形状:从此那里的 org-create 路由也一并拒绝,而不是半通不通。
  cloud 控制面与任何装了企业包的部署不受影响。

  **迁移**:需要多组织能力的部署安装并声明 `@objectstack/organizations`(ADR-0081 D2)。仅靠 env
  声明一个墙、而没有实现它的运行时,不再被当作多组织部署对待。

  ## `@objectstack/verify`(minor,新增)

  `BootOptions.multiTenant` 增加 `'posture-only'` 取值:注册一个内置的 `org-scoping` 服务替身,
  让 `tenancy` 服务解析出真实、**非降级**的 `isolated` posture,从而打开受 posture 把守的路由 ——
  供那些「组织墙是**前置条件**而非被测对象」的 fixture 使用(#3624 的 `org-create-default-team`
  dogfood 就是为它而建:那条回归此前靠「boot 后翻 env、闸门 live 读」开路,本次收缩把这个绕法关死了)。

  ⛔ 它**不做任何租户隔离**:不 stamp `organization_id`,不 scope 任何查询 —— 它让部署的
  **posture** 为真,不是让**墙**为真。跨租户隔离的唯一诚实证明仍然是 `multiTenant: true` +
  真实的企业包,这也是那些 gate 在本仓继续 skip 而不是假装通过的原因。

- d19fb5c: fix(verify,plugin-security,cli): `bootStack` honours the app-declared default permission set, like `serve` always did (#7001)

  Two boot paths disagreed about whether an application's declared default
  permission profile exists.

  - **`objectstack serve` honoured it** — it read the permission set marked
    `isDefault: true` off `config.permissions` and passed the name as the
    `SecurityPlugin` `fallbackPermissionSet`.
  - **`bootStack` did not** — `@objectstack/verify` constructed a vanilla
    `new SecurityPlugin()` and never read `config.permissions` at all.

  So the profile an app declares was in force when a human ran the CLI and
  silently absent when the app's own suite booted it: a `declared ≠ enforced`
  split inside the harness that exists to catch that split. Green tests,
  different production behaviour.

  It was invisible until #5491. Until then the platform's `member_default`
  carried an `object_permissions['*']` wildcard, so a member with no application
  profile reached every object anyway and the declared fallback was never
  load-bearing. #5491 removed that floor deliberately and its Migration section
  prescribes exactly one consumer action — ship an app default profile via
  `isDefault: true` — which `bootStack` had no way to express. Measured in
  cloud's `ee-group-showcase`, adding the prescribed profile changed nothing: the
  same acceptance cases still failed at the object gate.

  **What changed.** The resolution now lives in one place and both boot paths call
  it: `appSecurityPluginOptions(config)`, new in `@objectstack/plugin-security`
  next to the existing `appDefaultPermissionSetName`. It answers the question a
  booter actually has — _what do I hand the `SecurityPlugin` constructor for this
  config_ — rather than just the name, because the second half
  (`name ? { fallbackPermissionSet: name } : undefined`) is a decision, not
  formatting, and while `serve.ts` had open-coded it, `bootStack` had simply never
  grown one. `serve.ts` is converged onto the same helper, so the two now agree by
  construction rather than by each caller remembering.

  **Behavioural change, `@objectstack/verify` only.** `bootStack(config)` on an
  app that declares an `isDefault` permission set now boots with that profile as
  the additive per-request baseline (ADR-0090 D5), matching `objectstack dev`. An
  app that declares no such set is unaffected — the resolution yields `undefined`
  and the plugin keeps deriving `member_default` from its built-in sets, exactly
  as before.

  A suite that deliberately wants the platform's own baseline over an app that
  declares a default now says so: `bootStack(config, { security: new SecurityPlugin() })`.
  A plugin passed in `opts.security` still wins whole and is never merged into —
  it arrives carrying its own constructor options, and silently rewriting one of
  them would be a worse surprise than the bug being fixed.

  Measured blast radius across the framework's own suites: of 86 dogfood files and
  524 tests, exactly one assertion moved — `me-apps-and-everyone-baseline`, which
  asserts the bootstrap binds `member_default` to the `everyone` anchor and whose
  header already read "Deliberately VANILLA". That dependence was real but silent,
  expressed only by the harness default; it is now stated in the argument. The
  showcase fixtures that needed the app profile were already hand-wiring a
  `SecurityPlugin` for it (`test/showcase-security.ts`, added by #5491) — the
  "custom security code" these dogfood apps exist to prove unnecessary — and are
  unchanged by this release.

- c2a1134: fix(verify): stop the harness pinning `suspendedRunStore: 'memory'` (#4470)

  `bootStack` hardcoded `suspendedRunStore: 'memory'` when it registered
  `@objectstack/service-automation`. That made the DB-backed suspended-run store
  **structurally unreachable** from every dogfood/e2e fixture — not under-tested,
  untestable. The coverage map had a clean seam nothing crossed:

  - unit tests covered ENGINE-side persistence (`suspended-run-store.test.ts`
    drives suspend → restart → resume against a fake table);
  - e2e covered the BUSINESS chain (approvals), but single-process and wholly in
    memory;
  - the ASSEMBLY between them — is `sys_automation_run` registered, is its table
    created, is the store actually attached to the engine — was covered by
    neither.

  #4420 grew in precisely that seam: the store hung off a table that was never
  created, every write failed into a `warn` nobody read, the pause reported
  success, and the run died at the next restart. #4460 added assembly unit tests;
  this makes the e2e half possible.

  The harness now boots the plugin's own `'auto'` default — the same wiring
  `objectstack dev` / `serve` get — so fixtures exercise the real assembly. Two
  new knobs:

  - `automation` accepts `{ suspendedRunStore: 'auto' | 'memory' }` as well as
    `true`, so a fixture that wants the old in-memory behaviour asks for it
    explicitly rather than getting it by default.
  - `databaseFile` backs the in-process SQLite database with a file instead of
    `:memory:`, so state can outlive a kernel.

  Answering the question the issue raised — was `'memory'` pinned for speed or
  because persistence could not run there? **Speed/simplicity.** The durable path
  works in this harness: the accompanying dogfood proof boots with it, and the
  whole existing dogfood suite passes on it unchanged (38 files, 239 tests). Note
  `databaseFile` does not yet deliver a true cold boot: a second `bootStack` over
  the same file reads a database whose tables exist but whose rows are gone —
  ordinary records do not survive it either, so it is a harness/driver persistence
  gap rather than anything to do with suspended runs, and it is filed as #4518.

- 76b9cf5: feat(verify): `bootStack({ orgContext: true })` — a harness admin whose execution context carries an organization (#7762)

  `bootStack` could not mint an admin whose resolved execution context carried an
  `organizationId`. Every `organization_id`-filtered read in the platform was
  therefore structurally **untestable at the HTTP layer** in the open core: the
  filter never engaged, so a fixture asserting on the difference between a
  filtered and an unfiltered read saw no difference and passed for the wrong
  reason.

  That is not theoretical. #7676 — package-seeded (`organization_id = null`)
  sharing rules invisible to an org-scoped admin — escaped **both** suites that
  should have caught it and needed a manual QA run to find. The HTTP-layer
  regression test written for its fix measured green against the _unfixed_ code
  and was correctly deleted rather than shipped as phantom coverage. Two earlier
  defects of the same class (`sys_business_unit` approver expansion,
  `sys_metadata` pending-draft listing) were found the same way.

  `orgContext: true` flips `AuthPlugin`'s ADR-0081 D1 default-organization
  bootstrap back on — the same one `objectstack dev` / `serve` give a real
  single-tenant deployment. The admin is bound to a real `sys_organization` as
  owner, their session carries `activeOrganizationId`, and org-scoped reads
  resolve it off the execution context. The boot **asserts** the bind and refuses
  to return a stack without it, because a best-effort bootstrap that quietly
  no-ops is the vacuum this option exists to close.

  ⛔ **It performs no tenant isolation.** It stamps the caller's organization; it
  stands up no organization wall. With no `org-scoping` service present,
  `SecurityPlugin` strips the wildcard `organization_id` RLS policies, so a
  fixture asserting "tenant B cannot read tenant A's rows" and booting this way
  would assert nothing and pass. Cross-tenant isolation still has exactly one
  honest proof: `multiTenant: true` with the real `@objectstack/organizations`.

  The tenancy **posture** is untouched, and that is a property of the seam rather
  than of this implementation: `TenancyService.probeIsolation` is
  `() => !!ctx.getService('org-scoping')`, so the effective posture derives from
  service registration alone and reads nothing about what any context carries.
  The posture and the `degraded` flag are pinned identical with the flag off vs
  on.

  `orgContext` does **not** compose with either spelling of `multiTenant` and the
  boot refuses the combination rather than booting something weaker than it
  reads: under `multiTenant: true` the enterprise package already owns the org
  bootstrap, and under `multiTenant: 'posture-only'` the open bootstrap
  deliberately abstains (walled posture), which would leave the admin org-less
  inside a fixture that reads as org-bound.

  Default boots are unchanged — the option is opt-in and the existing dogfood
  suite is unaffected.

- f5434b0: feat(verify): `--rls` runs one probe persona per DECLARED POSITION, so app-authored narrowing is exercised (#7978)

  `objectstack verify --rls` proves one invariant — **you cannot mutate what you
  cannot see** (#1994). Since #7685 its probe persona authors its own capability
  (object read+edit, owner-scoped `select` only), which makes the _platform's_
  by-id write gate reachable. That persona holds **no positions** by construction,
  and a policy carrying `positions: [...]` is never applicable to a caller who does
  not hold one — so an app's own position-gated narrowing was never exercised, only
  the platform gate underneath it. That is exactly the authoring shape the real
  #7665 defect wore: an ordinary `contributor` against
  `positions: ['contributor']` rules.

  ## What changed

  - **One persona per position the app DECLARES.** The set is derived from
    `config.positions` (`declaredPositionNames`), never a list kept in the
    verifier — a position added to an app is covered without touching this
    package. Each persona holds that position and nothing else, so its whole
    capability is what the app itself binds to it (`provisionRlsPositionPersona`
    writes one `sys_user_position` row; the built-in `everyone` / `guest` anchors
    are excluded, since no app declares them).
  - **Probe targets are established once and shared** by every persona, so a
    position costs 4 HTTP calls per object rather than re-deriving and re-creating
    a record per persona. Each persona mutates with a **distinct short marker**, so
    "did the row change" stays attributable — and short, because a probe field's
    `maxLength` would truncate a long marker into a false negative.
  - **Coverage is reported per position, never rolled into one number.**
    `RlsReport` gains `positionRuns[]` (one summary per position), `totals` (every
    persona's verdicts summed; the unit is one _object × persona_ probe) and
    `positionCoverage` (`declared` vs `ran`, plus `notRun` for a declared position
    whose persona could not be provisioned, and a `note` when the app declares no
    positions at all — "nothing to run" must not read like "nothing to find").
    `summary` / `results` / `unproven` still describe the base persona exactly as
    before.
  - **`verify` counts a position persona's holes.** The exit contract reads
    `totals.holes`, and an unprovisionable declared position is a hard failure for
    the same reason a degraded base persona is: the run covered less than its
    numbers read.

  ## Measured, before → after

  |        | showcase                                                                                                                                          | crm                                                                                        |
  | :----- | :------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------- |
  | before | 23 probes: 20 proven (20 consistent, **0 holes**), 3 unproven (0 probe-blocked, 3 skipped) — exit 0                                               | 6 probes: 6 proven, 0 holes, 0 unproven — exit 0                                           |
  | after  | 230 probes (base + 9 positions): 35 proven (33 consistent, **2 HOLES**), 195 unproven (54 member-visible, 111 probe-blocked, 30 skipped) — exit 1 | 24 probes (base + 3 positions): 6 proven, 0 holes, 18 unproven (18 probe-blocked) — exit 0 |

  Cost: showcase 22s → 50s, crm 10s → 12s (`dogfood-verify` budget is 20 min).

  **The two showcase holes are real and are NOT fixed here** — filed as #8059. A
  `contributor` reads `GET 404` on a `showcase_invoice` and still PATCHes it by id;
  the app's check-only `update` policy suppresses #7665's write-scope derivation,
  and the post-image `check` that should have caught it is dropped for
  position-scoped callers. Tuning the probe to keep the run green is the one thing
  this verifier must never do, so `verify --rls` on the showcase now exits 1 until
  #8059 lands.

  The new personas are falsifiable, not decorative: ablating the #7665 write-scope
  derivation flips the `contributor` persona's `showcase_task` from
  `rls-consistent` to `rls-hole` (and the base persona's 16, unchanged from #7685's
  measurement).

  ## No behaviour change outside the verifier

  Tooling only: no runtime, spec or enforcement path is touched. `runRlsProofs`'
  existing call shape still works, and consumers that only read the report gain
  fields rather than losing any.

- be37f85: fix(verify): `--rls` reported 0 HOLES over a probe that could not reach the class it claims to prove (#7685)

  `objectstack verify --rls` exercises one invariant — **you cannot mutate what you
  cannot see** (#1994). It reported `0 HOLES` on both example apps. Neither number
  was evidence.

  **The probe was answered by the OBJECT gate, not by record scope.** The persona
  was a bare `signUp()` member holding no object grants, so
  `checkObjectPermission` refused with 403 before the row-level gate was ever
  consulted — and the runner banked that 403 as `rls-consistent`. Measured on the
  stock showcase: **11 of 13 "consistent" verdicts were the object-gate 403**, and
  only 2 were a record-scope 404. On those 11 objects no platform regression could
  have produced `rls-hole`, so their green was unfalsifiable by construction.

  **A skip read as a pass, and it cascaded.** One `showcase_account` auto-record
  400 skipped that object and every object with a required relation to it — 8 of
  23 objects skipped — while the summary line still said `0 HOLES`.

  ## What changed

  - **The probe persona is now the one the class needs**: object read+edit on every
    declared object, narrowed by an owner policy authored `operation: 'select'`
    only, registered at boot (`rlsProbeSecurity`) so its policies are actually on
    the resolution path. That is deliberately the authoring shape that WAS the hole
    (#7665), so every object of every verified app is now a live regression guard
    for the by-id write-scope derivation.
  - **Reachability is measured, not assumed.** Before probing an object the runner
    asks whether the persona can list it at all; a 403 is reported as
    `probe-blocked` — a distinct status that is never a pass — instead of being
    recorded as a consistent verdict.
  - **An unsatisfiable create no longer cascades.** When the app's own validation
    rejects the derived record, the runner adopts an existing row as the probe
    target, so the object is probed and its dependents keep their master.
  - **The report distinguishes PROVEN from NOT-PROVEN.** `RlsReport.summary` gains
    `proven` / `unproven` / `probeBlocked`, `RlsReport.unproven` lists every object
    the run did not exercise with its reason, `RlsReport.probe` names the persona,
    and the formatted output prints an explicit "this run is not a clean bill of
    health" line whenever anything went unproven.
  - **A degraded probe fails the run.** If the persona cannot be provisioned the
    report says so and `verify` exits non-zero, rather than quietly probing with an
    ungranted member and reporting success.

  ## Measured, before → after

  |        | showcase                                                                   | crm                                                      |
  | :----- | :------------------------------------------------------------------------- | :------------------------------------------------------- |
  | before | 13 consistent (11 object-masked), 0 holes, 2 member-visible, **8 skipped** | 4 consistent (all object-masked), 0 holes, **2 skipped** |
  | after  | **20 of 23 PROVEN**, 0 holes, 3 unproven                                   | **6 of 6 PROVEN**, 0 holes, 0 unproven                   |

  The remaining 3 are honestly unprovable by this runner: one object has no
  plain-text field to mutate, two are read-only federated objects.

  The new green is falsifiable: ablating the #7665 write-scope derivation in
  `plugin-security` — while leaving the #1994 pre-image re-read fully in place —
  turns 16 of the 20 proven showcase objects into `rls-hole` and exits 1.

  ## No behaviour change outside the verifier

  This is tooling: no runtime, spec or enforcement path is touched.
  `runRlsProofs`' existing four-argument call shape still works, and consumers that
  only read the report gain fields rather than losing any.

### Patch Changes

- f78dd23: fix(verify): a conformance ledger's `proof` must NAME the row it proves, not merely exist (#7976)

  `checkLedger` asserted exactly one thing about a `proof`: that the file is on
  disk (`existsSync(join(proofRoot, r.proof))`). Nothing ever read it. So a row
  could cite a test that exercises a **neighbouring** primitive and stay green
  forever — and the ADR-0056 D10 authz matrix is where that bites, because it is
  the artifact reviewers consult _instead of_ re-deriving the audit by hand. Not
  hypothetical bookkeeping: `rls-read` and `rls-by-id-write` cite the **same**
  file, and until PR #7975 read it line by line nothing could tell whether it
  exercised one, the other, or both. That answer cost a manual read of two proof
  files and a live ablation; no gate could have produced it either way.

  "Does this test actually prove this row" is **not** mechanically decidable, and
  this does not attempt it — no heuristic, no coverage inference. It converts the
  undecidable question into a checkable one: **the proof file names the rows it is
  the proof for, and the pairing must be MUTUAL.**

  `CheckLedgerOptions.attribution` (opt-in; every existing ledger is unchanged
  until it opts in) takes a marker keyword — the authz matrix uses `authz-row` —
  which proof files declare in their header, one line per row:

  ```ts
  // authz-row: rls-read
  // authz-row: rls-by-id-write
  ```

  Both directions are then asserted:

  1. every row's cited proof file **claims that row's id**, and
  2. every claim is **reciprocated** — the claimed id is a real ledger row, and
     that row cites this very file.

  Direction 2 is why the option also takes a `scan`: a claim sitting in a file no
  row cites is invisible to the citation walk by construction, which is exactly
  what a renamed row or a re-pointed proof leaves behind.

  A **comment marker** rather than an exported manifest is deliberate. Proof files
  are test modules whose import registers — and can boot — real stacks, so a claim
  has to be readable without executing them; this is the same `readFileSync` the
  existence check already implied. It also mirrors the `@proof:` header idiom
  dogfood proofs already carry for the ADR-0054 liveness registry, while keeping a
  **separate keyword on purpose**: liveness proof ids and matrix row ids are
  different vocabularies (one file is `@proof: cbp-controlled-by-parent` _and_
  `authz-row: controlled-by-parent`), and collapsing them would let one gate's
  rename silently re-point the other's.

  All 24 authz rows that cite a proof were annotated by **reading the cited file**,
  never by pattern-matching names. One citation did not survive that read and was
  dropped rather than rubber-stamped: `requireAuth-removed` cited
  `showcase-anonymous-deny.dogfood.test.ts`, which drives the platform default and
  observes 401 — precisely what the `anonymous-deny` row (the same file) already
  claims. It never authors `requireAuth: false`, never reads the spec tombstone
  and never boots an auth-less stack, so it cannot prove this row's distinguishing
  half: that there is **no opt-out**. The row keeps `state: 'enforced'` on its
  unchanged enforcement site; it simply stops borrowing a sibling's credibility,
  and its note now says where the retirement really is pinned.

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

- c3bcb42: feat(runtime,datasource): the default-datasource connect seam accepts a host driver factory — adopt pre-built instances without forking the verdict (#3826)

  ADR-0062 D1's open-core convergence (#3869/#3886) left one structural question
  open: a host whose `default` needs a driver the shared factory cannot build —
  the cloud distribution's `turso`, or an instance pooled BEYOND one kernel (the
  cloud control-plane driver doubles as the proxy base of every environment
  kernel; per-environment drivers are cached across kernel rebuilds) — had only
  two options, both bad: stay on the legacy pre-built `DriverPlugin` path, whose
  connect verdict lives in `ObjectQLEngine.init()` (the second implementation
  #3826 exists to retire), or fork the connect orchestration. Either re-opens the
  #3741 → #3758 drift this whole line of work is about.

  Two additive pieces close it:

  - **`DefaultDatasourcePlugin` accepts an injected `IDatasourceDriverFactory`**
    (defaults to the shared open-core factory, byte-for-byte unchanged when
    omitted). The factory only changes what `create()` returns — the policy-free
    init connect, `bootCritical` fail-fast, `OS_ALLOW_DRIVER_CONNECT_FAILURE`
    escape hatch, and the start() replay into retained admin state are identical
    either way, and the new tests pin that (an adopted instance that cannot
    connect takes the exact same verdict).
  - **`createPrebuiltDriverFactory(driver, { driverId?, fallback? })`** in
    `@objectstack/service-datasource` — the "adopt an existing driver" seam the
    first #3826 pass found missing, landed AS a factory so it composes into the
    one connect path instead of becoming a second entry point. `create()` returns
    the SAME instance every call: construction, pooling, and reuse stay host
    concerns; only the verdict converges. Not for the common case — a `default`
    expressible as `{ driver, config }` should stay a plain definition.

  The `@objectstack/verify` dogfood harness now boots through
  `DefaultDatasourcePlugin` (declared `sqlite-wasm` definition) instead of a
  pre-built `DriverPlugin` — so the dogfood gate exercises the same declared
  -default connect path `objectstack dev`/`serve` use, which is the §Risk
  mitigation ADR-0062 promised ("behind the dogfood gate") and did not yet have.
  The degraded-boot parity guard stays: `ObjectQLEngine.init()`'s verdict is
  still live for the boot re-verification, `DriverPlugin` escape-hatch drivers,
  and the cloud compositions until they converge onto this seam.

- 0045682: feat(auth)!: membership grade is not a capability channel — the `sys_member.role`
  vocabulary is closed (ADR-0108, #3723)

  `sys_member.role` answers "what is your standing in this organization". It does
  not answer "what may you do" — that is what positions are for. One column was
  answering both.

  `resolve-authz-context` projects EVERY value stored in `sys_member.role` into
  `current_user.positions`, alongside the rows read from `sys_user_position`. So a
  business role handed out through the membership role _was_ capability — granted
  with none of the position system's controls: no `granted_by`, no ADR-0091
  validity window, no BU-subtree check, no `assignablePermissionSets` allowlist.
  That is what ADR-0057 D4 ruled out ("feed the names to better-auth **only** so
  invitations are accepted — **never as the authority for RBAC**"), what
  ADR-0090 D3's word ban restates (distribution = `position`), and what
  ADR-0095 D3 keeps out of the enforcement path.

  The vocabulary is therefore closed to the four framework-owned names:
  `owner` / `admin` / `delegated_admin` / `member`.

  **BREAKING — `additionalOrgRoles` is removed** from `AuthManagerOptions` and
  `AuthPluginOptions`, together with `plugin-auth/src/org-roles.ts` in full
  (`collectStackOrgRoles`, `collectRegisteredOrgRoles`,
  `normalizeAdditionalOrgRoles`, `membershipRoleOptions`,
  `withMembershipRoleOptions`, `membershipRoleLabel`, `orgRoleNames`,
  `MEMBERSHIP_ROLE_OBJECTS`, `OrgRoleDescriptor`, `OrgRoleInput`,
  `OrgRoleLogger`) and the `kernel:ready` derivation hook that fed them. From
  `@objectstack/spec`, `MEMBERSHIP_ROLE_NAME_PATTERN` and
  `MEMBERSHIP_ROLE_NAME_MIN_LENGTH` are removed — they existed only to validate
  app-supplied names. A TypeScript error is the intended failure: an option that
  is silently ignored is `declared ≠ enforced` one more time.

  FROM → TO:

  ```diff
  - new AuthPlugin({ additionalOrgRoles: ['sales_rep'] })
  + new AuthPlugin({ /* nothing — declare `sales_rep` as a position */ })

  - POST /organization/invite-member { email, role: 'sales_rep' }
  + POST /organization/invite-member { email, role: 'member',
  +                                    businessUnitId, positions: ['sales_rep'] }
  ```

  For an existing member, assign the position through `sys_user_position` (the
  governed write path). Invitation placement (ADR-0105 D8) is the one-step
  admission flow: issuance is authorized against the issuer's `adminScope` by
  dry-running `DelegatedAdminGate`, and acceptance writes real
  `sys_user_position` rows with a `granted_by` stamp. It reaches **further** than
  what it replaces — a delegated admin may use it within their subtree, where the
  membership-role route was open to org admins only (the invitation role cap holds
  anyone below admin grade to plain `member`).

  An invitation naming an app role now fails at better-auth's door with
  `ROLE_NOT_FOUND`, before any row is written.

  This reverses two changesets that were never consumed into a release
  (`app-org-roles-storable`, `auth-org-roles-self-derived`), so no published
  version ever offered the behaviour; both are removed rather than shipped and
  retracted in the same changelog. A pre-existing deployment could only have
  stored a custom value by direct DB write.

  Also derived rather than transcribed: `@objectstack/lint`'s `MEMBERSHIP_TIERS`
  now reads `BUILTIN_MEMBERSHIP_ROLES` from `@objectstack/spec`. The hand-kept
  copy carried `guest`, which the `sys_member.role` select has never offered — an
  approver authored as `{ type: 'org_membership_level', value: 'guest' }`
  resolved to nobody and the lint whose whole job is to catch that stayed silent.

- 64f8cbe: feat(platform-objects,service-settings,verify): `sys_secret` is platform infrastructure — registered by `PlatformObjectsPlugin`, not by the settings service (#4270)

  The environment's encrypted-secret store (`sys_secret`, ADR-0066 D2/④) was
  registered by `@objectstack/service-settings`, but it has three producer
  classes and only one of them is settings: the settings service's encrypted
  specifiers, the ObjectQL engine's own `secret`-field encryption
  (`encryptSecretFields`/`resolveSecret` — the generic write path of ANY
  business object carrying a `Field.secret()`), and the datasource credential
  binder. Unlike the `sys_migration` precedent (#4243), the failure posture is
  fail-CLOSED: on a kernel composed without settings, every insert/update of an
  object with a secret field threw — with an error message that told the
  operator to "Ensure the platform-objects (sys_secret) are registered", naming
  a package that did not register it.

  The registration now lives in `PlatformObjectsPlugin`
  (`@objectstack/platform-objects/plugin`) — the plugin `os serve` already
  auto-injects into every served kernel — so the store exists with the
  platform, independent of which optional services are composed, and the
  engine's fail-closed error message is true. Definition ownership is unchanged
  (`sys_secret` stays in `@objectstack/platform-objects` and in
  `PLATFORM_OBJECTS_BY_PACKAGE`); the settings service remains a producer and
  consumer through its `sys_secret`-backed secret store.

  Consequences:

  - `@objectstack/service-settings` no longer contributes `sys_secret` to the
    manifest (`settingsObjects` is now `[SysSetting, SysSettingAudit]`). An
    embedder composing `SettingsServicePlugin` on a hand-built kernel that
    relied on it for the `sys_secret` table must compose
    `PlatformObjectsPlugin` (the plugin every supported assembly path already
    includes). The move REPLACES the registration — nothing registers the
    object twice.
  - `@objectstack/verify`'s boot harness now composes `PlatformObjectsPlugin`,
    mirroring `os serve`'s auto-inject — which also means harness kernels now
    carry the `sys_migration` ledger + fresh-datastore attestation (#4243) the
    served assembly always had.

- e889386: `bootStack({ multiTenant: true })` now REQUESTS the `isolated` tenancy posture
  for the boot (ADR-0105 D1), restoring the request on `stop()` and respecting an
  explicit caller-provided `OS_TENANCY_POSTURE`.

  Since #3559 a walled posture is an explicit operator request resolved from env
  when AuthPlugin registers the `tenancy` service — mounting the enterprise
  organizations plugin only ENTITLES it. The harness's multi-tenant opt-in
  predates that split and only mounted the plugin, so multi-org fixtures silently
  booted `single`: no Layer 0 wall, D3 default-org write stamping, and every
  cross-tenant proof asserting against the wrong posture (first surfaced by
  cloud's security-enterprise multi-org integration test, which runs the licensed
  path open-core CI cannot).

  The verify package also gains a `test` script so its suite actually runs under
  `turbo run test`, including the new regression pin for this contract.

- Updated dependencies [c9c2d92]
- Updated dependencies [50616d9]
- Updated dependencies [bc35e00]
- Updated dependencies [430dcc2]
- Updated dependencies [690ccf2]
- Updated dependencies [6a67d7a]
- Updated dependencies [098f4bb]
- Updated dependencies [333a374]
- Updated dependencies [6e141bc]
- Updated dependencies [9fe9c1d]
- Updated dependencies [da5d1b4]
- Updated dependencies [3d5c090]
- Updated dependencies [e5bd768]
- Updated dependencies [30536e3]
- Updated dependencies [08b5a3d]
- Updated dependencies [e027b3e]
- Updated dependencies [48fcf70]
- Updated dependencies [e6ac4bd]
- Updated dependencies [c2429b0]
- Updated dependencies [445a0c2]
- Updated dependencies [d99aeb3]
- Updated dependencies [f6609e6]
- Updated dependencies [4727eb8]
- Updated dependencies [a70358a]
- Updated dependencies [0ecc656]
- Updated dependencies [a4e2684]
- Updated dependencies [06772eb]
- Updated dependencies [d4e0809]
- Updated dependencies [739f496]
- Updated dependencies [80334c7]
- Updated dependencies [f63cd09]
- Updated dependencies [97e7e3c]
- Updated dependencies [0c90ece]
- Updated dependencies [195ad76]
- Updated dependencies [c2bbd97]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [257d97a]
- Updated dependencies [5823d59]
- Updated dependencies [3140f9c]
- Updated dependencies [9500ba4]
- Updated dependencies [3ec8186]
- Updated dependencies [6169615]
- Updated dependencies [fa3d0cf]
- Updated dependencies [698cbc2]
- Updated dependencies [af5a224]
- Updated dependencies [71f76e1]
- Updated dependencies [37b1346]
- Updated dependencies [a749273]
- Updated dependencies [99736a0]
- Updated dependencies [fe67e34]
- Updated dependencies [b1863a5]
- Updated dependencies [fdb4f50]
- Updated dependencies [270650f]
- Updated dependencies [956e7f9]
- Updated dependencies [3aef718]
- Updated dependencies [1bd5652]
- Updated dependencies [735f850]
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [8828b9e]
- Updated dependencies [ffb003c]
- Updated dependencies [1ea6bce]
- Updated dependencies [e5e8b10]
- Updated dependencies [c1dcacd]
- Updated dependencies [ad303ed]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [2d3e255]
- Updated dependencies [a8940e4]
- Updated dependencies [7d7521f]
- Updated dependencies [5dc4d02]
- Updated dependencies [bb1ce2e]
- Updated dependencies [f724f69]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [53068c1]
- Updated dependencies [ee58392]
- Updated dependencies [f16e54e]
- Updated dependencies [63f3b87]
- Updated dependencies [c44dd5e]
- Updated dependencies [06be54e]
- Updated dependencies [28ad90e]
- Updated dependencies [76d74ec]
- Updated dependencies [201b31f]
- Updated dependencies [e6b1b69]
- Updated dependencies [c7f4417]
- Updated dependencies [259459d]
- Updated dependencies [3f7f14e]
- Updated dependencies [b4be309]
- Updated dependencies [e2616e0]
- Updated dependencies [6fa1827]
- Updated dependencies [6fdc5c6]
- Updated dependencies [0e79785]
- Updated dependencies [8b9d71e]
- Updated dependencies [7e7a605]
- Updated dependencies [05154a1]
- Updated dependencies [33f5e23]
- Updated dependencies [eb1b231]
- Updated dependencies [259af21]
- Updated dependencies [6877e9a]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [7a55913]
- Updated dependencies [c637387]
- Updated dependencies [0f12193]
- Updated dependencies [0bab8bb]
- Updated dependencies [2f05139]
- Updated dependencies [c113690]
- Updated dependencies [9a75790]
- Updated dependencies [840ee4b]
- Updated dependencies [705efeb]
- Updated dependencies [978fed2]
- Updated dependencies [c36abfe]
- Updated dependencies [2bc1876]
- Updated dependencies [9ecdca9]
- Updated dependencies [7101ca2]
- Updated dependencies [cfc293f]
- Updated dependencies [fa94b2c]
- Updated dependencies [587fc91]
- Updated dependencies [79c3145]
- Updated dependencies [de70b42]
- Updated dependencies [1792384]
- Updated dependencies [7a55913]
- Updated dependencies [2f6516e]
- Updated dependencies [e6b1bb0]
- Updated dependencies [415254c]
- Updated dependencies [a7b854f]
- Updated dependencies [1d0faa7]
- Updated dependencies [f56ebea]
- Updated dependencies [1f8390b]
- Updated dependencies [f5ab1c7]
- Updated dependencies [3167e29]
- Updated dependencies [9b6fe7c]
- Updated dependencies [64cd010]
- Updated dependencies [f522e95]
- Updated dependencies [0a6fb1e]
- Updated dependencies [fb3d99b]
- Updated dependencies [328ccc5]
- Updated dependencies [1eaea20]
- Updated dependencies [3abd233]
- Updated dependencies [628b028]
- Updated dependencies [b857356]
- Updated dependencies [fce4c73]
- Updated dependencies [1986594]
- Updated dependencies [f6385c7]
- Updated dependencies [6968885]
- Updated dependencies [eaed61f]
- Updated dependencies [3c8cfd1]
- Updated dependencies [52200b4]
- Updated dependencies [cdfbee2]
- Updated dependencies [ad4af62]
- Updated dependencies [debe2f6]
- Updated dependencies [d44dbfa]
- Updated dependencies [29c6c9d]
- Updated dependencies [d21c001]
- Updated dependencies [ad047d2]
- Updated dependencies [8c711fb]
- Updated dependencies [f1cc3a3]
- Updated dependencies [09e4547]
- Updated dependencies [97b0798]
- Updated dependencies [f92096b]
- Updated dependencies [474fe39]
- Updated dependencies [0bc685a]
- Updated dependencies [b949059]
- Updated dependencies [2826d1e]
- Updated dependencies [be1c52c]
- Updated dependencies [c5ff96d]
- Updated dependencies [5a84d41]
- Updated dependencies [84e7be9]
- Updated dependencies [91f4c78]
- Updated dependencies [ddc2527]
- Updated dependencies [fb90784]
- Updated dependencies [820eff9]
- Updated dependencies [a6c3f38]
- Updated dependencies [5fa04fb]
- Updated dependencies [debc23a]
- Updated dependencies [59768f7]
- Updated dependencies [0f8ad09]
- Updated dependencies [ad878e7]
- Updated dependencies [553a47f]
- Updated dependencies [43a7a8d]
- Updated dependencies [9dcc0ae]
- Updated dependencies [116c0d9]
- Updated dependencies [a98085f]
- Updated dependencies [20b1a9e]
- Updated dependencies [344a22a]
- Updated dependencies [4827e91]
- Updated dependencies [fec2f0e]
- Updated dependencies [8d895ff]
- Updated dependencies [ea24593]
- Updated dependencies [86f7a20]
- Updated dependencies [7a40b7a]
- Updated dependencies [7cf1531]
- Updated dependencies [f2eb850]
- Updated dependencies [586d6f7]
- Updated dependencies [8bd437f]
- Updated dependencies [5046afe]
- Updated dependencies [984396b]
- Updated dependencies [9f747ee]
- Updated dependencies [d0fea33]
- Updated dependencies [2d14b35]
- Updated dependencies [a3a884d]
- Updated dependencies [cfed092]
- Updated dependencies [203a449]
- Updated dependencies [8f9689f]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [3028326]
- Updated dependencies [f6472d7]
- Updated dependencies [6dcbbc3]
- Updated dependencies [c546c89]
- Updated dependencies [57a3bb3]
- Updated dependencies [627e65a]
- Updated dependencies [4c5df00]
- Updated dependencies [b16dcb4]
- Updated dependencies [22df871]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [fe2dfa1]
- Updated dependencies [c497d26]
- Updated dependencies [6f6fec7]
- Updated dependencies [e8dc61e]
- Updated dependencies [51fb081]
- Updated dependencies [9c82146]
- Updated dependencies [5f9a987]
- Updated dependencies [5f9a987]
- Updated dependencies [744b8f5]
- Updated dependencies [9f5cc79]
- Updated dependencies [ac37fc6]
- Updated dependencies [36c2f00]
- Updated dependencies [9f060e5]
- Updated dependencies [bc17d39]
- Updated dependencies [2f3e793]
- Updated dependencies [4820f55]
- Updated dependencies [462d9c4]
- Updated dependencies [78caf51]
- Updated dependencies [7d21581]
- Updated dependencies [bbdbf28]
- Updated dependencies [93929c2]
- Updated dependencies [37785ed]
- Updated dependencies [32f7188]
- Updated dependencies [62a789b]
- Updated dependencies [2e284b2]
- Updated dependencies [d8e8d9c]
- Updated dependencies [789ad63]
- Updated dependencies [f2445c9]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [3905c00]
- Updated dependencies [4335497]
- Updated dependencies [fccec22]
- Updated dependencies [9b51981]
- Updated dependencies [2af1988]
- Updated dependencies [0af50a3]
- Updated dependencies [f7d80f4]
- Updated dependencies [fce14ab]
- Updated dependencies [43ca399]
- Updated dependencies [1b49eaf]
- Updated dependencies [ae31a19]
- Updated dependencies [db31402]
- Updated dependencies [a0a206f]
- Updated dependencies [6df5135]
- Updated dependencies [2e836de]
- Updated dependencies [e0f300b]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [db02d47]
- Updated dependencies [b5bdf48]
- Updated dependencies [23338c3]
- Updated dependencies [6af87d7]
- Updated dependencies [7309c81]
- Updated dependencies [d3f2ff6]
- Updated dependencies [b7550d6]
- Updated dependencies [0164f40]
- Updated dependencies [e295ad1]
- Updated dependencies [1003125]
- Updated dependencies [12a19a8]
- Updated dependencies [6e62a93]
- Updated dependencies [ecda20c]
- Updated dependencies [6e62a93]
- Updated dependencies [fc968af]
- Updated dependencies [3f86a57]
- Updated dependencies [5b843fb]
- Updated dependencies [10c4ea9]
- Updated dependencies [62b6a2f]
- Updated dependencies [0b63b56]
- Updated dependencies [7e5af5c]
- Updated dependencies [8e2bbba]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [9d1d9c7]
- Updated dependencies [8140915]
- Updated dependencies [a019e52]
- Updated dependencies [35e7417]
- Updated dependencies [e8f8f6c]
- Updated dependencies [02a8256]
- Updated dependencies [41dcda3]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [64fc6d5]
- Updated dependencies [b746aa0]
- Updated dependencies [55635fc]
- Updated dependencies [b4487aa]
- Updated dependencies [1007379]
- Updated dependencies [846ed1f]
- Updated dependencies [65ca83a]
- Updated dependencies [0bfdf46]
- Updated dependencies [947d4f9]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [7df7c64]
- Updated dependencies [fae74b5]
- Updated dependencies [4ff8abf]
- Updated dependencies [c931e53]
- Updated dependencies [5c04b2a]
- Updated dependencies [e5bd2f6]
- Updated dependencies [545d931]
- Updated dependencies [e650d67]
- Updated dependencies [121852d]
- Updated dependencies [d8f65fe]
- Updated dependencies [58ffcab]
- Updated dependencies [04476e7]
- Updated dependencies [de6b7f1]
- Updated dependencies [67bf2e2]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [c6d1cb4]
- Updated dependencies [6513c17]
- Updated dependencies [462b713]
- Updated dependencies [36030ff]
- Updated dependencies [e38db3d]
- Updated dependencies [3949a43]
- Updated dependencies [a225ef5]
- Updated dependencies [0a515c8]
- Updated dependencies [79228cd]
- Updated dependencies [1f0e7cb]
- Updated dependencies [8dbd2a8]
- Updated dependencies [ab54608]
- Updated dependencies [6117f7b]
- Updated dependencies [be25f97]
- Updated dependencies [7bf5349]
- Updated dependencies [48c110e]
- Updated dependencies [87aca93]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [37b82ed]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [63b33e6]
- Updated dependencies [01faeb1]
- Updated dependencies [2c1988c]
- Updated dependencies [9ca2d85]
- Updated dependencies [c13350b]
- Updated dependencies [366105c]
- Updated dependencies [99d7a93]
- Updated dependencies [c9d254a]
- Updated dependencies [d92ed03]
- Updated dependencies [891d345]
- Updated dependencies [c8124e5]
- Updated dependencies [a52e2ef]
- Updated dependencies [5293114]
- Updated dependencies [376a061]
- Updated dependencies [ff17642]
- Updated dependencies [c142ced]
- Updated dependencies [211abdb]
- Updated dependencies [b3363e9]
- Updated dependencies [c3bcb42]
- Updated dependencies [19e3e6e]
- Updated dependencies [eda599e]
- Updated dependencies [a1a4140]
- Updated dependencies [c20b875]
- Updated dependencies [f205c32]
- Updated dependencies [6517448]
- Updated dependencies [7c7e246]
- Updated dependencies [89e9808]
- Updated dependencies [8e17759]
- Updated dependencies [7bf3d1c]
- Updated dependencies [f4d7f1d]
- Updated dependencies [2ef1807]
- Updated dependencies [c519533]
- Updated dependencies [f35cdc5]
- Updated dependencies [9ce0ca9]
- Updated dependencies [d03fe25]
- Updated dependencies [2a37694]
- Updated dependencies [217e2e6]
- Updated dependencies [4dc14cc]
- Updated dependencies [2672f85]
- Updated dependencies [b3de0dd]
- Updated dependencies [fec7848]
- Updated dependencies [20bc357]
- Updated dependencies [0373d52]
- Updated dependencies [11066f6]
- Updated dependencies [916af17]
- Updated dependencies [84c86fb]
- Updated dependencies [2a2a9fb]
- Updated dependencies [4f30943]
- Updated dependencies [db9c331]
- Updated dependencies [86a71d1]
- Updated dependencies [c001422]
- Updated dependencies [77022a9]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [217b791]
- Updated dependencies [bb192c4]
- Updated dependencies [fd8521f]
- Updated dependencies [35b36f2]
- Updated dependencies [86e6f6c]
- Updated dependencies [cbedd62]
- Updated dependencies [19aaf4b]
- Updated dependencies [0e4a7fb]
- Updated dependencies [98e7cc7]
- Updated dependencies [5966c2a]
- Updated dependencies [2382580]
- Updated dependencies [9ea2bc5]
- Updated dependencies [a2e157c]
- Updated dependencies [95c4227]
- Updated dependencies [2a61116]
- Updated dependencies [52760bf]
- Updated dependencies [5543020]
- Updated dependencies [880d343]
- Updated dependencies [6e82972]
- Updated dependencies [d4df105]
- Updated dependencies [4615a18]
- Updated dependencies [4cf7c61]
- Updated dependencies [f505689]
- Updated dependencies [76682cb]
- Updated dependencies [d9fa683]
- Updated dependencies [32d3800]
- Updated dependencies [2b63a00]
- Updated dependencies [606d577]
- Updated dependencies [4384921]
- Updated dependencies [55da611]
- Updated dependencies [e2798fa]
- Updated dependencies [e2798fa]
- Updated dependencies [e2798fa]
- Updated dependencies [3c628ce]
- Updated dependencies [347f460]
- Updated dependencies [c2d9098]
- Updated dependencies [0fd8556]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [4c45be1]
- Updated dependencies [18b8eaa]
- Updated dependencies [ac471a0]
- Updated dependencies [6fde910]
- Updated dependencies [60ae58e]
- Updated dependencies [a5d3aa1]
- Updated dependencies [9c82b89]
- Updated dependencies [7f62706]
- Updated dependencies [60cbf9d]
- Updated dependencies [667fa44]
- Updated dependencies [9c4f174]
- Updated dependencies [37e38d1]
- Updated dependencies [e906126]
- Updated dependencies [ce92674]
- Updated dependencies [08363a0]
- Updated dependencies [444de5b]
- Updated dependencies [cc5b048]
- Updated dependencies [8a341a4]
- Updated dependencies [78adc2e]
- Updated dependencies [a227ed7]
- Updated dependencies [7cb922e]
- Updated dependencies [1d22114]
- Updated dependencies [81e2744]
- Updated dependencies [277eb36]
- Updated dependencies [41e605e]
- Updated dependencies [2649ccb]
- Updated dependencies [1eb13a0]
- Updated dependencies [a70cd0a]
- Updated dependencies [c52e608]
- Updated dependencies [96d3d4d]
- Updated dependencies [c308064]
- Updated dependencies [9613396]
- Updated dependencies [3f7b4ff]
- Updated dependencies [74155c7]
- Updated dependencies [742a6a5]
- Updated dependencies [b5f9397]
- Updated dependencies [1b2eb1b]
- Updated dependencies [afa6aa5]
- Updated dependencies [ed77493]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [58a03d2]
- Updated dependencies [c39d713]
- Updated dependencies [24122a9]
- Updated dependencies [b0d54bf]
- Updated dependencies [b7d3be4]
- Updated dependencies [afb83d3]
- Updated dependencies [2a0d65e]
- Updated dependencies [2bacd1a]
- Updated dependencies [e47b342]
- Updated dependencies [861ee32]
- Updated dependencies [4022b78]
- Updated dependencies [4c54037]
- Updated dependencies [dc530b4]
- Updated dependencies [9f601e8]
- Updated dependencies [6a9dec6]
- Updated dependencies [0f7157b]
- Updated dependencies [4dc1c7d]
- Updated dependencies [d9bef45]
- Updated dependencies [f598aa8]
- Updated dependencies [4dfd002]
- Updated dependencies [f549a0d]
- Updated dependencies [51c5227]
- Updated dependencies [82da264]
- Updated dependencies [f586f1a]
- Updated dependencies [77be690]
- Updated dependencies [2b1e37f]
- Updated dependencies [245d1dc]
- Updated dependencies [6029cc1]
- Updated dependencies [4ed7ed4]
- Updated dependencies [d2d6e4c]
- Updated dependencies [ce1f100]
- Updated dependencies [9b9b70f]
- Updated dependencies [f0d6594]
- Updated dependencies [f5a9bc2]
- Updated dependencies [e59786e]
- Updated dependencies [2fa4ca1]
- Updated dependencies [bcf1112]
- Updated dependencies [baeb4f0]
- Updated dependencies [29488cc]
- Updated dependencies [2ad1eba]
- Updated dependencies [2f47489]
- Updated dependencies [7ef20d0]
- Updated dependencies [881a3cc]
- Updated dependencies [199ec47]
- Updated dependencies [b8c95a6]
- Updated dependencies [66360f3]
- Updated dependencies [f5a2320]
- Updated dependencies [ad6317b]
- Updated dependencies [811c30c]
- Updated dependencies [a4a85c8]
- Updated dependencies [859cb83]
- Updated dependencies [07a4e26]
- Updated dependencies [9774b78]
- Updated dependencies [8a88885]
- Updated dependencies [deb538f]
- Updated dependencies [05d8a54]
- Updated dependencies [b49ccfd]
- Updated dependencies [c7406b0]
- Updated dependencies [5b89711]
- Updated dependencies [edff010]
- Updated dependencies [85d95e7]
- Updated dependencies [08cd163]
- Updated dependencies [0c8a22f]
- Updated dependencies [5f7669e]
- Updated dependencies [becbe53]
- Updated dependencies [b127c8b]
- Updated dependencies [763931e]
- Updated dependencies [ec975f1]
- Updated dependencies [c892829]
- Updated dependencies [385c4b0]
- Updated dependencies [8108787]
- Updated dependencies [68c02c2]
- Updated dependencies [168f60f]
- Updated dependencies [c88eeda]
- Updated dependencies [b07d829]
- Updated dependencies [de9af8a]
- Updated dependencies [eb4204b]
- Updated dependencies [a80302a]
- Updated dependencies [5524f84]
- Updated dependencies [a648e96]
- Updated dependencies [a47ac06]
- Updated dependencies [e4c61a7]
- Updated dependencies [25784cf]
- Updated dependencies [cc60165]
- Updated dependencies [474f131]
- Updated dependencies [081aa6f]
- Updated dependencies [91f4c78]
- Updated dependencies [050cd82]
- Updated dependencies [4d552af]
- Updated dependencies [44d677c]
- Updated dependencies [c32944d]
- Updated dependencies [1dd780f]
- Updated dependencies [e8d0c21]
- Updated dependencies [244ca86]
- Updated dependencies [546ab3c]
- Updated dependencies [c4df271]
- Updated dependencies [c8d6f6e]
- Updated dependencies [0b51bb6]
- Updated dependencies [08f93bc]
- Updated dependencies [d9971d3]
- Updated dependencies [d97f2a2]
- Updated dependencies [7dc1067]
- Updated dependencies [4f13be2]
- Updated dependencies [a41ba5c]
- Updated dependencies [307e0fe]
- Updated dependencies [189854c]
- Updated dependencies [d9cac60]
- Updated dependencies [5d4de37]
- Updated dependencies [0e3a226]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
- Updated dependencies [5602211]
- Updated dependencies [bf0ae99]
- Updated dependencies [edb4af0]
- Updated dependencies [f09a2e7]
- Updated dependencies [eb3e650]
- Updated dependencies [abeb375]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [61cc079]
- Updated dependencies [45dc446]
- Updated dependencies [dfa8bad]
- Updated dependencies [d4720ca]
- Updated dependencies [43ff598]
- Updated dependencies [1fe436d]
- Updated dependencies [7cdbcbb]
- Updated dependencies [e5a4d26]
- Updated dependencies [839982e]
- Updated dependencies [623e555]
- Updated dependencies [0e96e46]
- Updated dependencies [7674859]
- Updated dependencies [c1d44f7]
- Updated dependencies [cb5a75e]
- Updated dependencies [84b6e58]
- Updated dependencies [f160ba4]
- Updated dependencies [59b794f]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [db59e9c]
- Updated dependencies [fc3a36a]
- Updated dependencies [ab9fb5c]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [290d944]
- Updated dependencies [042b9ee]
- Updated dependencies [55011af]
- Updated dependencies [284e7d2]
- Updated dependencies [b25a116]
- Updated dependencies [02dc076]
- Updated dependencies [f985b3f]
- Updated dependencies [795b6e1]
- Updated dependencies [d52d4fe]
- Updated dependencies [078c448]
- Updated dependencies [742cebb]
- Updated dependencies [175d789]
- Updated dependencies [f549a0d]
- Updated dependencies [127f091]
- Updated dependencies [524151c]
- Updated dependencies [427344c]
- Updated dependencies [8af76ae]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [b85cc54]
- Updated dependencies [a36db28]
- Updated dependencies [7a8476f]
- Updated dependencies [518ca7a]
- Updated dependencies [d1cabaa]
- Updated dependencies [41642b0]
- Updated dependencies [aff9e56]
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9a4932a]
- Updated dependencies [1a19e9d]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [9e2caf3]
- Updated dependencies [889d1b9]
- Updated dependencies [53ef057]
- Updated dependencies [4856789]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [a92b179]
- Updated dependencies [c3f4916]
- Updated dependencies [65ac468]
- Updated dependencies [ef5e72d]
- Updated dependencies [55dbbba]
- Updated dependencies [33e0385]
- Updated dependencies [dac6a08]
- Updated dependencies [72c3c86]
- Updated dependencies [71af9f5]
- Updated dependencies [88a6bed]
- Updated dependencies [a6b3ee7]
- Updated dependencies [9fd9ae7]
- Updated dependencies [3670cf9]
- Updated dependencies [2d8dba3]
- Updated dependencies [7f1a635]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [f9fc874]
- Updated dependencies [d62f8eb]
- Updated dependencies [d0a5ceb]
- Updated dependencies [a7586cd]
- Updated dependencies [4c5e80e]
- Updated dependencies [fce8e49]
- Updated dependencies [313d7be]
- Updated dependencies [4b5702a]
- Updated dependencies [011b386]
- Updated dependencies [5faeac6]
- Updated dependencies [e18a162]
- Updated dependencies [e98fb14]
- Updated dependencies [394b7a1]
- Updated dependencies [05ac83d]
- Updated dependencies [ce92674]
- Updated dependencies [5d3ced9]
- Updated dependencies [9fa6bab]
- Updated dependencies [0f2fdcd]
- Updated dependencies [d6d1a50]
- Updated dependencies [cf2c9b7]
- Updated dependencies [8ffa8b9]
- Updated dependencies [d127ff0]
- Updated dependencies [674ac99]
- Updated dependencies [833b512]
- Updated dependencies [9881074]
- Updated dependencies [af05400]
- Updated dependencies [1b9a53b]
- Updated dependencies [61dc08e]
- Updated dependencies [8dcf607]
- Updated dependencies [ea1d916]
- Updated dependencies [b691ba9]
- Updated dependencies [465c5fc]
- Updated dependencies [36d90fc]
- Updated dependencies [1eadac0]
- Updated dependencies [7777e8f]
- Updated dependencies [c804f19]
- Updated dependencies [7c2f7dd]
- Updated dependencies [9b86cf6]
- Updated dependencies [9b26699]
- Updated dependencies [c51ffa5]
- Updated dependencies [d063a96]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [677b591]
- Updated dependencies [fa48973]
- Updated dependencies [cf7c694]
- Updated dependencies [ddd0f06]
- Updated dependencies [d77d1b7]
- Updated dependencies [0f9faa2]
- Updated dependencies [2d1ddf0]
- Updated dependencies [354b00f]
- Updated dependencies [3de535b]
- Updated dependencies [fe2e15a]
- Updated dependencies [5b79a34]
- Updated dependencies [502564d]
- Updated dependencies [603cab8]
- Updated dependencies [c757854]
- Updated dependencies [471839d]
- Updated dependencies [babddf6]
- Updated dependencies [507b92a]
- Updated dependencies [46365ab]
- Updated dependencies [b508244]
- Updated dependencies [dbe92a7]
- Updated dependencies [49f208b]
- Updated dependencies [6146b67]
- Updated dependencies [fc71b84]
- Updated dependencies [8597a7d]
- Updated dependencies [df95346]
- Updated dependencies [3dede58]
- Updated dependencies [c6b6bb4]
- Updated dependencies [e1fa8d5]
- Updated dependencies [594508e]
- Updated dependencies [07383fe]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [402f534]
- Updated dependencies [99b4392]
- Updated dependencies [591f675]
- Updated dependencies [99ffc04]
- Updated dependencies [9e9445b]
- Updated dependencies [3987a48]
- Updated dependencies [59c544d]
- Updated dependencies [f3e26b7]
- Updated dependencies [8e0bb68]
- Updated dependencies [73dc89b]
- Updated dependencies [0045682]
- Updated dependencies [974c6d4]
- Updated dependencies [7309c81]
- Updated dependencies [ff39e63]
- Updated dependencies [870f90c]
- Updated dependencies [6ceffe0]
- Updated dependencies [667192b]
- Updated dependencies [2f59da0]
- Updated dependencies [114e727]
- Updated dependencies [7372d46]
- Updated dependencies [8aacf94]
- Updated dependencies [5e247fd]
- Updated dependencies [a6cd2c1]
- Updated dependencies [fc3a819]
- Updated dependencies [83a3b1f]
- Updated dependencies [2443bb4]
- Updated dependencies [d56012f]
- Updated dependencies [1a53a02]
- Updated dependencies [75fd301]
- Updated dependencies [623d008]
- Updated dependencies [495019b]
- Updated dependencies [54adb1f]
- Updated dependencies [73648ba]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [fdca3a1]
- Updated dependencies [1507ba3]
- Updated dependencies [9051802]
- Updated dependencies [20bc1ec]
- Updated dependencies [1c625ca]
- Updated dependencies [2f8328c]
- Updated dependencies [a954634]
- Updated dependencies [2a6c279]
- Updated dependencies [9319586]
- Updated dependencies [8c8f0df]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [90c2b15]
- Updated dependencies [7180ed5]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [08863dd]
- Updated dependencies [33a5ff4]
- Updated dependencies [39eb01b]
- Updated dependencies [071d0dc]
- Updated dependencies [f293d45]
- Updated dependencies [2604d34]
- Updated dependencies [56664f5]
- Updated dependencies [71f205d]
- Updated dependencies [f067930]
- Updated dependencies [cfeb9a0]
- Updated dependencies [7bc02f4]
- Updated dependencies [414395b]
- Updated dependencies [42eeb7d]
- Updated dependencies [31cbe90]
- Updated dependencies [6b7129a]
- Updated dependencies [bf42e76]
- Updated dependencies [edbf873]
- Updated dependencies [3208222]
- Updated dependencies [c5adfe1]
- Updated dependencies [97ace2a]
- Updated dependencies [26e1029]
- Updated dependencies [0a936ea]
- Updated dependencies [90bbf25]
- Updated dependencies [023c00b]
- Updated dependencies [eb91eba]
- Updated dependencies [8fbed3b]
- Updated dependencies [083c414]
- Updated dependencies [f28ef3b]
- Updated dependencies [ce15dc3]
- Updated dependencies [42da73d]
- Updated dependencies [01e124d]
- Updated dependencies [1cae606]
- Updated dependencies [4addd9d]
- Updated dependencies [ef7b5ef]
- Updated dependencies [9514767]
- Updated dependencies [8f20201]
- Updated dependencies [155507e]
- Updated dependencies [3a27c46]
- Updated dependencies [e3c8ed0]
- Updated dependencies [643b7c7]
- Updated dependencies [fa6dd59]
- Updated dependencies [018d22c]
- Updated dependencies [7bba90b]
- Updated dependencies [8813b90]
- Updated dependencies [108ba8d]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [fc5f126]
- Updated dependencies [adabaa8]
- Updated dependencies [55bbefc]
- Updated dependencies [030125b]
- Updated dependencies [7ce02eb]
- Updated dependencies [f1da948]
- Updated dependencies [b9cc17d]
- Updated dependencies [605c23f]
- Updated dependencies [255f2d7]
- Updated dependencies [29308ba]
- Updated dependencies [759a53a]
- Updated dependencies [b4ad984]
- Updated dependencies [00e9196]
- Updated dependencies [d99ff1a]
- Updated dependencies [bfe689b]
- Updated dependencies [e7a7506]
- Updated dependencies [59ed2e9]
- Updated dependencies [a9f32df]
- Updated dependencies [75f82f3]
- Updated dependencies [aeb9b27]
- Updated dependencies [1203bb2]
- Updated dependencies [7d27da0]
- Updated dependencies [d0d5205]
- Updated dependencies [b948a41]
- Updated dependencies [de113a4]
- Updated dependencies [caf144a]
- Updated dependencies [db8c285]
- Updated dependencies [8c767f5]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [0d24078]
- Updated dependencies [7e05d8e]
- Updated dependencies [8f1851e]
- Updated dependencies [b4b2c7d]
- Updated dependencies [2ee1ab9]
- Updated dependencies [2934761]
- Updated dependencies [b295e4b]
- Updated dependencies [61ea810]
- Updated dependencies [a3c0865]
- Updated dependencies [2233a85]
- Updated dependencies [67452d1]
- Updated dependencies [089767f]
- Updated dependencies [a13827e]
- Updated dependencies [66d99ec]
- Updated dependencies [de43f94]
- Updated dependencies [5b8f95b]
- Updated dependencies [d91fad5]
- Updated dependencies [a649d69]
- Updated dependencies [cb43296]
- Updated dependencies [0d9a779]
- Updated dependencies [91eddca]
- Updated dependencies [b61afc1]
- Updated dependencies [4c31321]
- Updated dependencies [2c81b92]
- Updated dependencies [79021fc]
- Updated dependencies [7733604]
- Updated dependencies [8e7955b]
- Updated dependencies [4921a95]
- Updated dependencies [40e420f]
- Updated dependencies [62dd69a]
- Updated dependencies [d13004a]
- Updated dependencies [be7360c]
- Updated dependencies [7dbf4c3]
- Updated dependencies [dadf542]
- Updated dependencies [e15e679]
- Updated dependencies [2ddba89]
- Updated dependencies [2ab1257]
- Updated dependencies [4b0ebdb]
- Updated dependencies [9bf4588]
- Updated dependencies [0fc6219]
- Updated dependencies [061406d]
- Updated dependencies [e4c8b6c]
- Updated dependencies [acb10f6]
- Updated dependencies [605e190]
- Updated dependencies [c6c59f1]
- Updated dependencies [b0e78a8]
- Updated dependencies [f31cc8d]
- Updated dependencies [f343dc4]
- Updated dependencies [8269e32]
- Updated dependencies [74f7339]
- Updated dependencies [a6c35a2]
- Updated dependencies [c2f1002]
- Updated dependencies [be7945a]
- Updated dependencies [d586366]
- Updated dependencies [54fe9d5]
- Updated dependencies [3ac243a]
- Updated dependencies [ef7845a]
- Updated dependencies [4cc4fb7]
- Updated dependencies [cc2de0e]
- Updated dependencies [9b2d720]
- Updated dependencies [95ef5c0]
- Updated dependencies [97b6658]
- Updated dependencies [28d1eb7]
- Updated dependencies [06770c0]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [5b47ab5]
- Updated dependencies [b09d8d9]
- Updated dependencies [b09d8d9]
- Updated dependencies [8675db6]
- Updated dependencies [b09d8d9]
- Updated dependencies [27358d5]
- Updated dependencies [1c3da1f]
- Updated dependencies [c1f344b]
- Updated dependencies [1fa224a]
- Updated dependencies [db48ad5]
- Updated dependencies [3eb1b2b]
- Updated dependencies [9c93465]
- Updated dependencies [a34fd2e]
- Updated dependencies [ebb209c]
- Updated dependencies [3cc8676]
- Updated dependencies [2cca98b]
- Updated dependencies [07f1822]
- Updated dependencies [76bcb83]
- Updated dependencies [e15bf7e]
- Updated dependencies [37a8f2b]
- Updated dependencies [e50e479]
- Updated dependencies [c41828d]
- Updated dependencies [3fb42d2]
- Updated dependencies [8e08bc3]
- Updated dependencies [441d79f]
- Updated dependencies [59b85c0]
- Updated dependencies [16adb3c]
- Updated dependencies [7f955e5]
- Updated dependencies [889ae47]
- Updated dependencies [4f4c3fb]
- Updated dependencies [78f0be8]
- Updated dependencies [6e357ed]
- Updated dependencies [d6938bf]
- Updated dependencies [35f7fb4]
- Updated dependencies [0410522]
- Updated dependencies [63b33e6]
- Updated dependencies [f163028]
- Updated dependencies [814db6d]
- Updated dependencies [a5302c7]
- Updated dependencies [dc6abfd]
- Updated dependencies [82397b6]
- Updated dependencies [31e0be9]
- Updated dependencies [4bfd455]
- Updated dependencies [ffd2ce2]
- Updated dependencies [4df747c]
- Updated dependencies [2a44c1d]
- Updated dependencies [7084313]
- Updated dependencies [31fb03d]
- Updated dependencies [47a4e67]
- Updated dependencies [f07808c]
- Updated dependencies [91cefb8]
- Updated dependencies [477195c]
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [62f8017]
- Updated dependencies [e98c9d3]
- Updated dependencies [32ff033]
- Updated dependencies [af5918b]
- Updated dependencies [a831df1]
- Updated dependencies [f752ee3]
- Updated dependencies [2c2a212]
- Updated dependencies [a1b61e0]
- Updated dependencies [cd6b9f2]
- Updated dependencies [9bc846b]
- Updated dependencies [2cb6d3c]
- Updated dependencies [39396bd]
- Updated dependencies [577cd27]
- Updated dependencies [3ba8d77]
- Updated dependencies [f690747]
- Updated dependencies [bbd902d]
- Updated dependencies [773f80a]
- Updated dependencies [5897552]
- Updated dependencies [d6f3f2f]
- Updated dependencies [6c87cc9]
- Updated dependencies [af2a095]
- Updated dependencies [bf478e1]
- Updated dependencies [dd5daac]
- Updated dependencies [5ac93d4]
- Updated dependencies [2efd2c9]
- Updated dependencies [f3f855a]
- Updated dependencies [3d5f726]
- Updated dependencies [695cfbd]
- Updated dependencies [91ec1ea]
- Updated dependencies [2d25303]
- Updated dependencies [0e043d8]
- Updated dependencies [70a1ce1]
- Updated dependencies [93f267f]
- Updated dependencies [72847c5]
- Updated dependencies [7445149]
- Updated dependencies [ec796d5]
- Updated dependencies [30f1b74]
- Updated dependencies [071d0dc]
- Updated dependencies [0024abf]
- Updated dependencies [77fadbf]
- Updated dependencies [8dd98bf]
- Updated dependencies [4fedb11]
- Updated dependencies [a3cb9c8]
- Updated dependencies [e87fea1]
- Updated dependencies [4be9d99]
- Updated dependencies [c65e529]
- Updated dependencies [8dcc0f5]
- Updated dependencies [0848bea]
- Updated dependencies [d51bed2]
- Updated dependencies [b03b0e1]
- Updated dependencies [dadd1ad]
- Updated dependencies [5b08389]
- Updated dependencies [acbf364]
- Updated dependencies [3ca34c1]
- Updated dependencies [7adc841]
- Updated dependencies [239c3a3]
- Updated dependencies [b8b3c64]
- Updated dependencies [2f2e63c]
- Updated dependencies [4845f85]
- Updated dependencies [486d526]
- Updated dependencies [94a0bbc]
- Updated dependencies [bf1edef]
- Updated dependencies [d6bfb3d]
- Updated dependencies [8a9c079]
- Updated dependencies [7b005b4]
- Updated dependencies [0931185]
- Updated dependencies [48d5a1c]
- Updated dependencies [cc3555e]
- Updated dependencies [f8fe47e]
- Updated dependencies [9e9445b]
- Updated dependencies [a2266a6]
- Updated dependencies [d25a0ec]
- Updated dependencies [57292a8]
- Updated dependencies [bdc8e70]
- Updated dependencies [5c13368]
- Updated dependencies [3216344]
- Updated dependencies [f5bfac8]
- Updated dependencies [6163393]
- Updated dependencies [688e9df]
- Updated dependencies [8f124a7]
- Updated dependencies [21ca1d5]
- Updated dependencies [03b11e8]
- Updated dependencies [89d7b35]
- Updated dependencies [0cd08d5]
- Updated dependencies [8891f93]
- Updated dependencies [6155c3c]
- Updated dependencies [1ee48bc]
- Updated dependencies [d729a31]
- Updated dependencies [b30963d]
- Updated dependencies [cb8322e]
- Updated dependencies [94f7b6a]
- Updated dependencies [1d5dc46]
- Updated dependencies [d13f627]
- Updated dependencies [5c94f83]
- Updated dependencies [ea936f3]
- Updated dependencies [0c0fbd9]
- Updated dependencies [667b83e]
- Updated dependencies [f3141d8]
- Updated dependencies [e5fd28c]
- Updated dependencies [5487c20]
- Updated dependencies [a841151]
- Updated dependencies [aa8b847]
- Updated dependencies [7687f7b]
- Updated dependencies [5a84d41]
- Updated dependencies [fd3013a]
- Updated dependencies [85ec26d]
- Updated dependencies [73e576f]
- Updated dependencies [f6476fc]
- Updated dependencies [69ac82c]
- Updated dependencies [4e74c18]
- Updated dependencies [8b90d68]
- Updated dependencies [4ac12ef]
- Updated dependencies [478f1fd]
- Updated dependencies [833ed84]
- Updated dependencies [a18abf3]
- Updated dependencies [86d2e5e]
- Updated dependencies [c6a4eeb]
- Updated dependencies [422e97b]
- Updated dependencies [7e04fd0]
- Updated dependencies [d318b24]
- Updated dependencies [21888ab]
- Updated dependencies [1659072]
- Updated dependencies [f450ae7]
- Updated dependencies [2680cd3]
- Updated dependencies [810a3a2]
- Updated dependencies [abceb0d]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [c5a5996]
- Updated dependencies [9981c1d]
- Updated dependencies [d60968c]
- Updated dependencies [0c302a7]
- Updated dependencies [b54aaab]
- Updated dependencies [1788e19]
- Updated dependencies [b88f5e8]
- Updated dependencies [857a6cf]
- Updated dependencies [5cfd4d5]
- Updated dependencies [1e38158]
- Updated dependencies [cba7454]
- Updated dependencies [65a3a84]
- Updated dependencies [5d7eabc]
- Updated dependencies [c08b5b3]
- Updated dependencies [6633337]
- Updated dependencies [21676eb]
- Updated dependencies [3f296bf]
- Updated dependencies [b40f81c]
- Updated dependencies [e474853]
- Updated dependencies [6ca0b49]
- Updated dependencies [e9cb9ab]
- Updated dependencies [4afdd3e]
- Updated dependencies [9566c38]
- Updated dependencies [f1f40b4]
- Updated dependencies [23bc6e1]
- Updated dependencies [8d01f0e]
- Updated dependencies [82a06af]
- Updated dependencies [d538647]
- Updated dependencies [42cc219]
- Updated dependencies [d42a92f]
- Updated dependencies [569611f]
- Updated dependencies [51d74ad]
- Updated dependencies [d7e0b42]
- Updated dependencies [6e66cbe]
- Updated dependencies [8e13ca8]
- Updated dependencies [4580597]
- Updated dependencies [0996899]
- Updated dependencies [de6daa5]
- Updated dependencies [378d8b1]
- Updated dependencies [3510e4a]
- Updated dependencies [d5749d7]
- Updated dependencies [f00d8d4]
- Updated dependencies [3415a61]
- Updated dependencies [17688fe]
- Updated dependencies [5326b36]
- Updated dependencies [aa4b90d]
- Updated dependencies [f226605]
- Updated dependencies [fd6572b]
- Updated dependencies [c272e48]
- Updated dependencies [225ab04]
- Updated dependencies [ccd9397]
- Updated dependencies [d34d9c9]
- Updated dependencies [503be86]
- Updated dependencies [647ec8b]
- Updated dependencies [ba5ff2f]
- Updated dependencies [54299ca]
- Updated dependencies [3264516]
- Updated dependencies [1f6ed16]
- Updated dependencies [db2ea82]
- Updated dependencies [51a587d]
- Updated dependencies [ae490ef]
- Updated dependencies [e124711]
- Updated dependencies [dc61def]
- Updated dependencies [bca935b]
- Updated dependencies [d92c72d]
- Updated dependencies [c54c822]
- Updated dependencies [2465133]
- Updated dependencies [1216dcc]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [9c90ea0]
- Updated dependencies [41c3b48]
- Updated dependencies [f61c8cf]
- Updated dependencies [e3ef52b]
- Updated dependencies [0a2f233]
- Updated dependencies [8621cdd]
- Updated dependencies [251e888]
- Updated dependencies [07f1822]
- Updated dependencies [e336549]
- Updated dependencies [3bb9340]
- Updated dependencies [1e604c4]
- Updated dependencies [04fab5e]
- Updated dependencies [183b4c4]
- Updated dependencies [7f713b6]
- Updated dependencies [d40f43a]
- Updated dependencies [2fdb36e]
- Updated dependencies [e51acd6]
- Updated dependencies [e218483]
- Updated dependencies [8669e5d]
- Updated dependencies [5f0852f]
- Updated dependencies [b41f51a]
- Updated dependencies [e787608]
- Updated dependencies [ef8b1ff]
- Updated dependencies [6f23667]
- Updated dependencies [cca11e9]
- Updated dependencies [cfb549d]
- Updated dependencies [77a77fd]
- Updated dependencies [d82f8c0]
- Updated dependencies [cde1975]
- Updated dependencies [20cb232]
- Updated dependencies [e231abb]
- Updated dependencies [0bc685a]
- Updated dependencies [20526f5]
- Updated dependencies [efedd28]
- Updated dependencies [5d21a48]
- Updated dependencies [304423e]
- Updated dependencies [5278e11]
- Updated dependencies [c5eef1d]
- Updated dependencies [e5e7ee0]
- Updated dependencies [23dba62]
- Updated dependencies [e0f300b]
- Updated dependencies [761a0ba]
- Updated dependencies [c960170]
- Updated dependencies [19365b7]
- Updated dependencies [ba98e26]
- Updated dependencies [b7ed26d]
- Updated dependencies [a2ebea2]
- Updated dependencies [800bdb0]
- Updated dependencies [9d4dfc4]
- Updated dependencies [1059965]
- Updated dependencies [def5919]
- Updated dependencies [ee264b2]
- Updated dependencies [d56bcdb]
- Updated dependencies [26bb053]
- Updated dependencies [ee3bde1]
- Updated dependencies [098b629]
- Updated dependencies [2053714]
- Updated dependencies [60b672e]
- Updated dependencies [779bab3]
- Updated dependencies [be90dea]
- Updated dependencies [f104bab]
- Updated dependencies [d86815e]
- Updated dependencies [4f99860]
- Updated dependencies [68dea0b]
- Updated dependencies [6b441a8]
- Updated dependencies [64f8cbe]
- Updated dependencies [6cb81c7]
- Updated dependencies [61282f9]
- Updated dependencies [2a18012]
- Updated dependencies [ce0cfe9]
- Updated dependencies [04f1182]
- Updated dependencies [3a2dde7]
- Updated dependencies [8c20f75]
- Updated dependencies [be87153]
- Updated dependencies [dd0f681]
- Updated dependencies [60f0dd8]
- Updated dependencies [a87c5cd]
- Updated dependencies [a47f338]
- Updated dependencies [b3a3d83]
- Updated dependencies [7a55913]
- Updated dependencies [35accbf]
- Updated dependencies [6038de7]
- Updated dependencies [c03108c]
- Updated dependencies [fc5f536]
- Updated dependencies [0a5dc29]
- Updated dependencies [e13fd91]
- Updated dependencies [5647006]
- Updated dependencies [e654bfd]
- Updated dependencies [01a7337]
- Updated dependencies [7e4783f]
- Updated dependencies [b45c71e]
- Updated dependencies [d71ff32]
- Updated dependencies [50185a8]
- Updated dependencies [7309c81]
- Updated dependencies [f8cfbb4]
- Updated dependencies [414083c]
- Updated dependencies [5aaa6fc]
- Updated dependencies [dca5bd3]
- Updated dependencies [d6bd5a1]
- Updated dependencies [6e6c872]
- Updated dependencies [c797473]
- Updated dependencies [2bd4e5e]
- Updated dependencies [2598216]
- Updated dependencies [11949fc]
- Updated dependencies [2c7e62d]
- Updated dependencies [eb95d97]
- Updated dependencies [b098b0e]
- Updated dependencies [4d00b13]
- Updated dependencies [1363084]
- Updated dependencies [488b66c]
- Updated dependencies [148d451]
- Updated dependencies [fa5758e]
- Updated dependencies [38f7e4f]
- Updated dependencies [eb7613c]
- Updated dependencies [c57f3cf]
- Updated dependencies [8657957]
- Updated dependencies [43f37e1]
- Updated dependencies [ecf0bef]
- Updated dependencies [68f5ecc]
- Updated dependencies [b0c16a5]
- Updated dependencies [ecc9110]
- Updated dependencies [9aa5510]
- Updated dependencies [a629074]
- Updated dependencies [e4c2dc8]
- Updated dependencies [97faca3]
- Updated dependencies [57bab76]
- Updated dependencies [43fc039]
- Updated dependencies [c89d18c]
- Updated dependencies [1bd2795]
- Updated dependencies [f7bd4e2]
- Updated dependencies [694c350]
- Updated dependencies [361bd5b]
- Updated dependencies [aac90a5]
- Updated dependencies [bd5fc38]
- Updated dependencies [3da3da5]
- Updated dependencies [6ad13bb]
- Updated dependencies [1e6ab15]
- Updated dependencies [b90086a]
- Updated dependencies [129b378]
- Updated dependencies [ec5a125]
- Updated dependencies [88f9d94]
- Updated dependencies [8186a70]
- Updated dependencies [a329cca]
- Updated dependencies [c87ef70]
- Updated dependencies [3cb0618]
- Updated dependencies [32a0874]
- Updated dependencies [6eec18c]
- Updated dependencies [4d7bebf]
- Updated dependencies [821ac7a]
- Updated dependencies [8f81731]
- Updated dependencies [7055c22]
- Updated dependencies [785a748]
- Updated dependencies [3af0354]
- Updated dependencies [866ff16]
- Updated dependencies [5a85e67]
- Updated dependencies [4965bfa]
- Updated dependencies [90fa077]
- Updated dependencies [8b50cb3]
- Updated dependencies [551f899]
- Updated dependencies [a0fdc56]
- Updated dependencies [946a131]
- Updated dependencies [909895d]
- Updated dependencies [b95577a]
- Updated dependencies [0dcbc11]
- Updated dependencies [54f479a]
- Updated dependencies [d88f3e9]
- Updated dependencies [ad5fe25]
- Updated dependencies [c183a12]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [b9f930b]
- Updated dependencies [f24cb83]
- Updated dependencies [5dbbb92]
- Updated dependencies [ea90179]
- Updated dependencies [1818998]
- Updated dependencies [ce92674]
- Updated dependencies [5ef0b5b]
- Updated dependencies [69a89ce]
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
- Updated dependencies [d19fb5c]
- Updated dependencies [0166bd5]
- Updated dependencies [8064b07]
- Updated dependencies [09ee21c]
- Updated dependencies [4a56dbd]
- Updated dependencies [289d04a]
- Updated dependencies [f549a0d]
- Updated dependencies [48fbacb]
- Updated dependencies [06df4fa]
- Updated dependencies [3fc2e48]
- Updated dependencies [c9b809f]
- Updated dependencies [e8f435c]
- Updated dependencies [89be40c]
- Updated dependencies [32386f8]
- Updated dependencies [9b702dc]
- Updated dependencies [c42a19a]
- Updated dependencies [ab16331]
- Updated dependencies [41610f6]
- Updated dependencies [f0d98e1]
- Updated dependencies [229d29e]
- Updated dependencies [b508244]
- Updated dependencies [69f1dfd]
- Updated dependencies [f46e987]
- Updated dependencies [bbe05de]
- Updated dependencies [355e951]
- Updated dependencies [e3a6f6e]
- Updated dependencies [c9bf940]
- Updated dependencies [a1dd1e4]
- Updated dependencies [a682670]
- Updated dependencies [dadb43f]
- Updated dependencies [2b52bc8]
- Updated dependencies [3556b67]
  - @objectstack/plugin-auth@17.0.0
  - @objectstack/spec@17.0.0
  - @objectstack/runtime@17.0.0
  - @objectstack/objectql@17.0.0
  - @objectstack/core@17.0.0
  - @objectstack/platform-objects@17.0.0
  - @objectstack/service-automation@17.0.0
  - @objectstack/plugin-security@17.0.0
  - @objectstack/rest@17.0.0
  - @objectstack/types@17.0.0
  - @objectstack/plugin-hono-server@17.0.0
  - @objectstack/plugin-sharing@17.0.0
  - @objectstack/service-analytics@17.0.0
  - @objectstack/service-settings@17.0.0
  - @objectstack/service-datasource@17.0.0

## 17.0.0-rc.6

### Major Changes

- d48aad5: refactor(driver-sql)!: `analyzeQuery` / `findWithWindowFunctions` 不再吃 `any`，窗口门自带扁平形类型 (#6212 批 A+E)

  #5181（PR #6076）收窄了 `IDataDriver` 声明的六个方法，#6075（PR #6210）让五个驱动的实现跟上。收尾漏下的是**驱动自有、不在 `IDataDriver` 上**的那批查询门：它们同样吃 query AST，签名却是 `any`。本次处理 SQL 驱动的两个。

  `any` 在 query 参数上不是「对象名没检查」，而是**检查全关**：`where` 的 filter 方言、`orderBy` 的 sort node 形状、`limit`/`offset` 是不是数字，全部被抹掉——而这两个方法体读的恰恰就是这些字段。`$like` 当年就是从同一个口子活到运行时的（cloud#1030、cloud#1053 实测 20 处）。

  **`analyzeQuery` → `DriverQuery`。** 它是 `explain()` 的实现体，而 `explain()` 本来就声明 `DriverQuery` 并一行转发过来——收窄前这一对是自相矛盾的：契约门声明 AST，它背后的实现声明 `any`。方法体只读 `fields` / `where` / `orderBy` / `limit` / `offset`，全在 `DriverQuery` 内，因此这是一次纯注解：driver-sql 与 driver-sqlite-wasm 实测零报错、零 fixture 改动。

  **`findWithWindowFunctions` → 驱动本地的扁平形类型**，新导出 `SqlWindowFunctionQuery` / `SqlWindowFunctionSpec`：

  ```ts
  import type { SqlWindowFunctionQuery } from "@objectstack/driver-sql";

  const ranked = await sqlDriver.findWithWindowFunctions("employee", {
    windowFunctions: [
      {
        function: "rank",
        alias: "salary_rank",
        partitionBy: ["department"],
        orderBy: [{ field: "salary", order: "desc" }],
      },
    ],
  });
  ```

  它**不能**标 `DriverQuery`：`query.windowFunctions` 在 spec 是 `retiredKey()` 墓碑（#4286），`QueryAST['windowFunctions']` 解析为 `undefined`，标上去会让这道门自己已发布文档里的载荷编译不过。类型因此写成 `Omit<DriverQuery, 'windowFunctions'> & { windowFunctions?: SqlWindowFunctionSpec[] }`——契约那一半照旧受检，驱动私有那一半由驱动自己声明。

  类型放在驱动层、**不进 `packages/spec`**，是接着 #4286 的判断往下走：那次删掉 `WindowFunctionNodeSchema` 的理由正是它声明了 `field` / `over` / `frame` 这些门从不读的成员；再往 spec 加一套窗口词汇就是反悔那个判断。spec 的删除注记与 `migrations/registry.ts` 的迁移处方里逐字写着的 `{ function, alias, partitionBy?, orderBy? }`，就是这个类型的出处，三处必须始终说同一句话。请求面的墓碑**没有**被重新打开：`analyzeQuery('o', { windowFunctions: [...] })` 依然是编译错误。

  **顺带（#6212 批 F）**：`@objectstack/verify` 的 `BucketableDriver.aggregate` 从 `query: unknown` 收到 `DriverQuery`。这是一个**已发布**的结构替身，cloud 的 driver-turso 照着它实现——声明 `unknown` 不叫「最小」，叫没检查，并且放任该文件里两处 AST 字面量各自把对象名多写一遍（#5181 的那种冗余）。同时删掉一处 `as never`：那个 cast 只是因为字面量推断把 `'count'` 放宽成了 `string`，注上类型就不需要它了。这里**不预断**驱动自身 `aggregate` 参数类型的收窄（#6212 批 B，排在 #6203 之后）——方法参数按双变比较，驱动那边声明 `any`、`QueryAST` 还是收窄后的类型，都照样满足这个替身。

  **零运行时改动**，全部是类型注解与两处冗余键的删除（实测全仓驱动无一读 `query.object`）。测试：driver-sql 935、driver-sqlite-wasm 254、driver-turso 804、verify 17、dogfood 520 全绿。

  **迁移面**：直接调用这两道门的嵌入方，把内联字面量里编译器指出来的键改对即可（TS2353）。本仓实测非测试生产者为零，两道门只有各自驱动包的测试在用，零处需要改动。标 major 的依据与 #5181 / #6075 一致：**源码级破坏性**（调用点内联字面量与 `BucketableDriver` 的导出形状），运行时行为零变化；`check:api-surface` 只记录导出的存在与否、不记录签名，所以这条说明是该变更唯一的下游载体。

### Minor Changes

- d19fb5c: fix(verify,plugin-security,cli): `bootStack` honours the app-declared default permission set, like `serve` always did (#7001)

  Two boot paths disagreed about whether an application's declared default
  permission profile exists.

  - **`objectstack serve` honoured it** — it read the permission set marked
    `isDefault: true` off `config.permissions` and passed the name as the
    `SecurityPlugin` `fallbackPermissionSet`.
  - **`bootStack` did not** — `@objectstack/verify` constructed a vanilla
    `new SecurityPlugin()` and never read `config.permissions` at all.

  So the profile an app declares was in force when a human ran the CLI and
  silently absent when the app's own suite booted it: a `declared ≠ enforced`
  split inside the harness that exists to catch that split. Green tests,
  different production behaviour.

  It was invisible until #5491. Until then the platform's `member_default`
  carried an `object_permissions['*']` wildcard, so a member with no application
  profile reached every object anyway and the declared fallback was never
  load-bearing. #5491 removed that floor deliberately and its Migration section
  prescribes exactly one consumer action — ship an app default profile via
  `isDefault: true` — which `bootStack` had no way to express. Measured in
  cloud's `ee-group-showcase`, adding the prescribed profile changed nothing: the
  same acceptance cases still failed at the object gate.

  **What changed.** The resolution now lives in one place and both boot paths call
  it: `appSecurityPluginOptions(config)`, new in `@objectstack/plugin-security`
  next to the existing `appDefaultPermissionSetName`. It answers the question a
  booter actually has — _what do I hand the `SecurityPlugin` constructor for this
  config_ — rather than just the name, because the second half
  (`name ? { fallbackPermissionSet: name } : undefined`) is a decision, not
  formatting, and while `serve.ts` had open-coded it, `bootStack` had simply never
  grown one. `serve.ts` is converged onto the same helper, so the two now agree by
  construction rather than by each caller remembering.

  **Behavioural change, `@objectstack/verify` only.** `bootStack(config)` on an
  app that declares an `isDefault` permission set now boots with that profile as
  the additive per-request baseline (ADR-0090 D5), matching `objectstack dev`. An
  app that declares no such set is unaffected — the resolution yields `undefined`
  and the plugin keeps deriving `member_default` from its built-in sets, exactly
  as before.

  A suite that deliberately wants the platform's own baseline over an app that
  declares a default now says so: `bootStack(config, { security: new SecurityPlugin() })`.
  A plugin passed in `opts.security` still wins whole and is never merged into —
  it arrives carrying its own constructor options, and silently rewriting one of
  them would be a worse surprise than the bug being fixed.

  Measured blast radius across the framework's own suites: of 86 dogfood files and
  524 tests, exactly one assertion moved — `me-apps-and-everyone-baseline`, which
  asserts the bootstrap binds `member_default` to the `everyone` anchor and whose
  header already read "Deliberately VANILLA". That dependence was real but silent,
  expressed only by the harness default; it is now stated in the argument. The
  showcase fixtures that needed the app profile were already hand-wiring a
  `SecurityPlugin` for it (`test/showcase-security.ts`, added by #5491) — the
  "custom security code" these dogfood apps exist to prove unnecessary — and are
  unchanged by this release.

### Patch Changes

- Updated dependencies [3d5c090]
- Updated dependencies [e5bd768]
- Updated dependencies [e027b3e]
- Updated dependencies [c2429b0]
- Updated dependencies [445a0c2]
- Updated dependencies [f6609e6]
- Updated dependencies [a70358a]
- Updated dependencies [97e7e3c]
- Updated dependencies [8828b9e]
- Updated dependencies [53068c1]
- Updated dependencies [ee58392]
- Updated dependencies [f16e54e]
- Updated dependencies [63f3b87]
- Updated dependencies [06be54e]
- Updated dependencies [259459d]
- Updated dependencies [3f7f14e]
- Updated dependencies [eb1b231]
- Updated dependencies [2bc1876]
- Updated dependencies [1d0faa7]
- Updated dependencies [6968885]
- Updated dependencies [eaed61f]
- Updated dependencies [debe2f6]
- Updated dependencies [97b0798]
- Updated dependencies [5fa04fb]
- Updated dependencies [ad878e7]
- Updated dependencies [43a7a8d]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [3028326]
- Updated dependencies [4c5df00]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [fe2dfa1]
- Updated dependencies [6f6fec7]
- Updated dependencies [e8dc61e]
- Updated dependencies [2f3e793]
- Updated dependencies [d8e8d9c]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [f7d80f4]
- Updated dependencies [ae31a19]
- Updated dependencies [e0f300b]
- Updated dependencies [10c4ea9]
- Updated dependencies [62b6a2f]
- Updated dependencies [0b63b56]
- Updated dependencies [8e2bbba]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [8140915]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e650d67]
- Updated dependencies [121852d]
- Updated dependencies [04476e7]
- Updated dependencies [de6b7f1]
- Updated dependencies [79228cd]
- Updated dependencies [ab54608]
- Updated dependencies [01faeb1]
- Updated dependencies [d92ed03]
- Updated dependencies [b3363e9]
- Updated dependencies [6517448]
- Updated dependencies [2ef1807]
- Updated dependencies [d03fe25]
- Updated dependencies [2672f85]
- Updated dependencies [fec7848]
- Updated dependencies [11066f6]
- Updated dependencies [916af17]
- Updated dependencies [84c86fb]
- Updated dependencies [2a2a9fb]
- Updated dependencies [86e6f6c]
- Updated dependencies [a2e157c]
- Updated dependencies [95c4227]
- Updated dependencies [2a61116]
- Updated dependencies [d4df105]
- Updated dependencies [55da611]
- Updated dependencies [e2798fa]
- Updated dependencies [e2798fa]
- Updated dependencies [e2798fa]
- Updated dependencies [0fd8556]
- Updated dependencies [6fde910]
- Updated dependencies [9c82b89]
- Updated dependencies [c308064]
- Updated dependencies [74155c7]
- Updated dependencies [742a6a5]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [24122a9]
- Updated dependencies [b0d54bf]
- Updated dependencies [b7d3be4]
- Updated dependencies [2a0d65e]
- Updated dependencies [861ee32]
- Updated dependencies [4c54037]
- Updated dependencies [0f7157b]
- Updated dependencies [d9bef45]
- Updated dependencies [f549a0d]
- Updated dependencies [82da264]
- Updated dependencies [f586f1a]
- Updated dependencies [6029cc1]
- Updated dependencies [9b9b70f]
- Updated dependencies [f5a9bc2]
- Updated dependencies [881a3cc]
- Updated dependencies [ad6317b]
- Updated dependencies [8a88885]
- Updated dependencies [5f7669e]
- Updated dependencies [becbe53]
- Updated dependencies [b127c8b]
- Updated dependencies [a80302a]
- Updated dependencies [474f131]
- Updated dependencies [050cd82]
- Updated dependencies [4d552af]
- Updated dependencies [44d677c]
- Updated dependencies [c32944d]
- Updated dependencies [1dd780f]
- Updated dependencies [c8d6f6e]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
- Updated dependencies [bf0ae99]
- Updated dependencies [edb4af0]
- Updated dependencies [f09a2e7]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [1fe436d]
- Updated dependencies [7cdbcbb]
- Updated dependencies [59b794f]
- Updated dependencies [db59e9c]
- Updated dependencies [fc3a36a]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [042b9ee]
- Updated dependencies [55011af]
- Updated dependencies [f549a0d]
- Updated dependencies [a36db28]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [53ef057]
- Updated dependencies [4856789]
- Updated dependencies [a92b179]
- Updated dependencies [c3f4916]
- Updated dependencies [33e0385]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [d0a5ceb]
- Updated dependencies [e18a162]
- Updated dependencies [d6d1a50]
- Updated dependencies [d127ff0]
- Updated dependencies [ea1d916]
- Updated dependencies [465c5fc]
- Updated dependencies [c804f19]
- Updated dependencies [9b86cf6]
- Updated dependencies [c51ffa5]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [2d1ddf0]
- Updated dependencies [354b00f]
- Updated dependencies [3de535b]
- Updated dependencies [fe2e15a]
- Updated dependencies [babddf6]
- Updated dependencies [dbe92a7]
- Updated dependencies [49f208b]
- Updated dependencies [6146b67]
- Updated dependencies [c6b6bb4]
- Updated dependencies [07383fe]
- Updated dependencies [9e9445b]
- Updated dependencies [59c544d]
- Updated dependencies [f3e26b7]
- Updated dependencies [870f90c]
- Updated dependencies [2f59da0]
- Updated dependencies [114e727]
- Updated dependencies [5e247fd]
- Updated dependencies [83a3b1f]
- Updated dependencies [2443bb4]
- Updated dependencies [1a53a02]
- Updated dependencies [623d008]
- Updated dependencies [73648ba]
- Updated dependencies [1507ba3]
- Updated dependencies [a954634]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [08863dd]
- Updated dependencies [2604d34]
- Updated dependencies [56664f5]
- Updated dependencies [cfeb9a0]
- Updated dependencies [31cbe90]
- Updated dependencies [bf42e76]
- Updated dependencies [90bbf25]
- Updated dependencies [eb91eba]
- Updated dependencies [8fbed3b]
- Updated dependencies [ce15dc3]
- Updated dependencies [42da73d]
- Updated dependencies [643b7c7]
- Updated dependencies [bfe689b]
- Updated dependencies [d0d5205]
- Updated dependencies [b948a41]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [2934761]
- Updated dependencies [b295e4b]
- Updated dependencies [2233a85]
- Updated dependencies [de43f94]
- Updated dependencies [4c31321]
- Updated dependencies [62dd69a]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
- Updated dependencies [d586366]
- Updated dependencies [54fe9d5]
- Updated dependencies [4cc4fb7]
- Updated dependencies [28d1eb7]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [1fa224a]
- Updated dependencies [3cc8676]
- Updated dependencies [e15bf7e]
- Updated dependencies [3fb42d2]
- Updated dependencies [78f0be8]
- Updated dependencies [35f7fb4]
- Updated dependencies [a5302c7]
- Updated dependencies [82397b6]
- Updated dependencies [4df747c]
- Updated dependencies [7084313]
- Updated dependencies [47a4e67]
- Updated dependencies [91cefb8]
- Updated dependencies [2c2a212]
- Updated dependencies [9bc846b]
- Updated dependencies [773f80a]
- Updated dependencies [f3f855a]
- Updated dependencies [0e043d8]
- Updated dependencies [72847c5]
- Updated dependencies [4fedb11]
- Updated dependencies [dadd1ad]
- Updated dependencies [2f2e63c]
- Updated dependencies [486d526]
- Updated dependencies [f8fe47e]
- Updated dependencies [9e9445b]
- Updated dependencies [89d7b35]
- Updated dependencies [6155c3c]
- Updated dependencies [d13f627]
- Updated dependencies [e5fd28c]
- Updated dependencies [a841151]
- Updated dependencies [85ec26d]
- Updated dependencies [f6476fc]
- Updated dependencies [4ac12ef]
- Updated dependencies [1788e19]
- Updated dependencies [b88f5e8]
- Updated dependencies [4afdd3e]
- Updated dependencies [9566c38]
- Updated dependencies [d538647]
- Updated dependencies [42cc219]
- Updated dependencies [d42a92f]
- Updated dependencies [51d74ad]
- Updated dependencies [d7e0b42]
- Updated dependencies [8e13ca8]
- Updated dependencies [0996899]
- Updated dependencies [378d8b1]
- Updated dependencies [3510e4a]
- Updated dependencies [3415a61]
- Updated dependencies [17688fe]
- Updated dependencies [aa4b90d]
- Updated dependencies [fd6572b]
- Updated dependencies [54299ca]
- Updated dependencies [3264516]
- Updated dependencies [1f6ed16]
- Updated dependencies [dc61def]
- Updated dependencies [2465133]
- Updated dependencies [251e888]
- Updated dependencies [183b4c4]
- Updated dependencies [2fdb36e]
- Updated dependencies [e218483]
- Updated dependencies [e787608]
- Updated dependencies [cca11e9]
- Updated dependencies [cfb549d]
- Updated dependencies [20526f5]
- Updated dependencies [c5eef1d]
- Updated dependencies [e0f300b]
- Updated dependencies [761a0ba]
- Updated dependencies [d86815e]
- Updated dependencies [61282f9]
- Updated dependencies [be87153]
- Updated dependencies [60f0dd8]
- Updated dependencies [a87c5cd]
- Updated dependencies [a47f338]
- Updated dependencies [e13fd91]
- Updated dependencies [2bd4e5e]
- Updated dependencies [2598216]
- Updated dependencies [2c7e62d]
- Updated dependencies [eb7613c]
- Updated dependencies [68f5ecc]
- Updated dependencies [b0c16a5]
- Updated dependencies [ecc9110]
- Updated dependencies [f7bd4e2]
- Updated dependencies [361bd5b]
- Updated dependencies [bd5fc38]
- Updated dependencies [129b378]
- Updated dependencies [88f9d94]
- Updated dependencies [1818998]
- Updated dependencies [d19fb5c]
- Updated dependencies [09ee21c]
- Updated dependencies [f549a0d]
- Updated dependencies [3fc2e48]
- Updated dependencies [e8f435c]
- Updated dependencies [41610f6]
- Updated dependencies [c9bf940]
- Updated dependencies [a682670]
  - @objectstack/spec@17.0.0-rc.6
  - @objectstack/service-automation@17.0.0-rc.6
  - @objectstack/objectql@17.0.0-rc.6
  - @objectstack/plugin-security@17.0.0-rc.6
  - @objectstack/platform-objects@17.0.0-rc.6
  - @objectstack/service-analytics@17.0.0-rc.6
  - @objectstack/service-settings@17.0.0-rc.6
  - @objectstack/rest@17.0.0-rc.6
  - @objectstack/runtime@17.0.0-rc.6
  - @objectstack/service-datasource@17.0.0-rc.6
  - @objectstack/core@17.0.0-rc.6
  - @objectstack/plugin-hono-server@17.0.0-rc.6
  - @objectstack/plugin-sharing@17.0.0-rc.6
  - @objectstack/plugin-auth@17.0.0-rc.6
  - @objectstack/types@17.0.0-rc.6

## 17.0.0-rc.5

### Patch Changes

- Updated dependencies [e8f8f6c]
- Updated dependencies [bdc8e70]
- Updated dependencies [7f713b6]
- Updated dependencies [c960170]
- Updated dependencies [def5919]
- Updated dependencies [ee3bde1]
- Updated dependencies [ce0cfe9]
- Updated dependencies [1363084]
- Updated dependencies [148d451]
  - @objectstack/spec@17.0.0-rc.5
  - @objectstack/service-automation@17.0.0-rc.5
  - @objectstack/objectql@17.0.0-rc.5
  - @objectstack/core@17.0.0-rc.5
  - @objectstack/platform-objects@17.0.0-rc.5
  - @objectstack/plugin-auth@17.0.0-rc.5
  - @objectstack/plugin-hono-server@17.0.0-rc.5
  - @objectstack/plugin-security@17.0.0-rc.5
  - @objectstack/plugin-sharing@17.0.0-rc.5
  - @objectstack/rest@17.0.0-rc.5
  - @objectstack/runtime@17.0.0-rc.5
  - @objectstack/service-analytics@17.0.0-rc.5
  - @objectstack/service-datasource@17.0.0-rc.5
  - @objectstack/service-settings@17.0.0-rc.5
  - @objectstack/types@17.0.0-rc.5

## 17.0.0-rc.4

### Minor Changes

- 02dc076: feat(types,cli,verify)!: 只解析 host app 声明过的包 —— `NODE_PATH` 不再算数,ADR-0093 D5 那道墙从此与启动方式无关 (#4719)

  **问题:契约写下了,但从没被检查过。** `@objectstack/types/node` 的
  `createHostRequire` 返回一个 CJS `createRequire`,而 CJS 解析认 `NODE_PATH`
  (`Module.globalPaths`)。pnpm 生成的 bin shim 第一件事就是
  `export NODE_PATH=<workspace>/node_modules/.pnpm/node_modules`,于是任何被工作区里
  **任意一个包**传递依赖到的包都能"从 host app 解析成功" —— 跟这个 app 声明了什么毫无关系。

  实测(cloud `apps/objectos-ee`,当时未声明 `@objectstack/organizations`):
  `pnpm start`(经 shim)boot 成功、插件表里有 `Organizations`、ADR-0093 D5 一声不吭;
  `node node_modules/@objectstack/cli/bin/run.js serve`(不经 shim)则
  `✖ FATAL: tenancy posture 'isolated' was requested…` 并 exit 1。同一个 app、同一份
  `package.json`、同一个 posture,**只因为进程是怎么被拉起来的**,走出两种结果。
  而 D5 的报错一直在教 operator "declare it in the app's package.json" —— 那正是
  CLI 从来没检查过的那件事。

  **改法:声明即执行。** 解析前先读 `<hostRoot>/package.json`;只有包名出现在
  `dependencies` / `devDependencies` / `optionalDependencies` / `peerDependencies`
  的 **键**里,才去 host 的 `node_modules` 里查它。仅仅"能被解析到"不再算数 ——
  那正是让契约失效的那个偶然。未声明的包退回到 importing package 自身的解析
  (ESM,不认 `NODE_PATH`),框架自有的包加载路径不受影响。

  **两种失败从此分开报。** 今天它们都塌成同一条 `MODULE_NOT_FOUND`,补救办法却相反:

  - **未声明** —— 指向"在 app 的 `package.json` 里声明并安装",并说明为什么
    hoisting / `NODE_PATH` 不被接受;
  - **声明了但解析不到** —— 明确说这是**安装**问题(`pnpm install`、生产 prune
    砍掉了它、dist 没构建),别再让人回去重看那份已经写对的 `package.json`。

  分类经新导出的 `hostImportFailureKind(err)` 暴露给调用方;两种错误都仍带
  `code: 'MODULE_NOT_FOUND'`,`isModuleNotFoundError` 的既有判定不变。

  **BREAKING — 哪类部署会从假绿变红,以及怎么修。**

  1. **靠 hoisting 苟着的部署。** 一个 app 请求了 walled tenancy posture
     (`OS_TENANCY_POSTURE=group` / `isolated` 或 `OS_MULTI_ORG_ENABLED=1`)、
     却没在自己的 `package.json` 里声明 `@objectstack/organizations`,过去经 pnpm
     shim 启动能正常 boot —— 现在会命中 ADR-0093 D5 并 exit 1。
     **修法:在那个 app 的 `package.json` 里声明该依赖并安装。**
     这些部署本来就在未声明状态下运行,红的是一直存在的事实,不是新引入的故障:
     同一个 app 不经 shim 启动今天就已经是 exit 1。
     (同样适用于 `@objectstack/service-ai` / `@objectstack/service-ai-studio`,以及
     `bootStack({ multiTenant: true })`、dogfood 的 enterprise 门。)

  2. **`createHostImporter` 的签名变了**,因为它现在需要 host 的**根目录**才能读到
     那份 manifest,而一个 `NodeRequire` 无法被问出它锚在哪里:

     ```diff
     - createHostImporter(createHostRequire(hostRoot))
     + createHostImporter(hostRoot)                     // 省略参数 = process.cwd(),同旧默认
     ```

     `createHostRequire` 本身保持不变,仍然导出。

  新增导出(`@objectstack/types/node`):`HOST_DECLARATION_FIELDS`、
  `HostDeclarationField`、`HostDeclaration`、`readHostDeclaration`、
  `isDeclaredByHost`、`packageNameFromSpecifier`、`HostImportFailureKind`、
  `HOST_IMPORT_FAILURE_KIND`、`hostImportFailureKind`。

- de113a4: BREAKING(auth): `organization/create` 改判**实际生效的** tenancy posture —— 没有组织墙的部署不再能创建组织 (#5261)

  `POST /api/v1/auth/organization/create` 的闸门此前判的是操作者**请求的** posture
  (`postureEnforcesWall(resolveTenancyPosture())`,一次纯 env 读)。现在判 `tenancy` 服务给出的
  **生效** posture —— `tenancy?.posture ?? resolveTenancyPosture()`,与 `/auth/config` 的
  `features.multiOrgEnabled` 是**同一次求值**。

  ## 为什么

  两个站点此前只在一种形状下分叉,而那种形状恰恰是最不该放行的一种 —— ADR-0093 D5 **降级态**:
  请求了 `isolated`/`group`,但企业包 `@objectstack/organizations` 缺席,于是 `tenancy.posture`
  解析为 `single` 且 `degraded=true`。此时:

  - 闸门读「请求」→ **放行**;
  - `/auth/config` 读「生效」→ `multiOrgEnabled=false`,console 把「创建组织」入口**藏起来**。

  结果是 UI 没有按钮而 API 打得通,并且建出来的每一个组织都是**没有任何引擎强制的租户边界** ——
  声明了但没强制,ADR-0049 最讨厌的那一类,只不过发生在部署层。改判生效 posture 之后两者同解、
  永不分叉:**没有墙,就没有组织**,无论这个部署是从未要过墙,还是要了没拿到。

  ## 破坏性影响(有意为之)

  **没有安装企业包 `@objectstack/organizations` 的部署将完全无法创建组织**,任何 env 组合都不行 ——
  `OS_TENANCY_POSTURE=isolated`、`OS_MULTI_ORG_ENABLED=true`、两个一起设,都不再能把闸门说通。
  这是一次实打实的能力收缩,不是 knob 纠正,所以搭 v17 主版本车。

  | 部署形状                                          | 改前   | 改后          |
  | ------------------------------------------------- | ------ | ------------- |
  | 有企业包,posture `isolated` / `group`(墙真的立着) | 200    | **200**(不变) |
  | **请求了墙但企业包缺席(D5 降级态)**               | 200    | **403** ⚠️    |
  | `single` / 两个 knob 都不设                       | 403    | 403(不变)     |
  | 未注册 `tenancy` 服务的精简嵌入(回落 env 解析)    | 按 env | 按 env(不变)  |

  `serve.ts` 本来就在降级态**默认拒绝启动**(要 `OS_ALLOW_DEGRADED_TENANCY=1` 才走),所以这条收缩
  命中的是一个已经需要显式选择才能到达的形状:从此那里的 org-create 路由也一并拒绝,而不是半通不通。
  cloud 控制面与任何装了企业包的部署不受影响。

  **迁移**:需要多组织能力的部署安装并声明 `@objectstack/organizations`(ADR-0081 D2)。仅靠 env
  声明一个墙、而没有实现它的运行时,不再被当作多组织部署对待。

  ## `@objectstack/verify`(minor,新增)

  `BootOptions.multiTenant` 增加 `'posture-only'` 取值:注册一个内置的 `org-scoping` 服务替身,
  让 `tenancy` 服务解析出真实、**非降级**的 `isolated` posture,从而打开受 posture 把守的路由 ——
  供那些「组织墙是**前置条件**而非被测对象」的 fixture 使用(#3624 的 `org-create-default-team`
  dogfood 就是为它而建:那条回归此前靠「boot 后翻 env、闸门 live 读」开路,本次收缩把这个绕法关死了)。

  ⛔ 它**不做任何租户隔离**:不 stamp `organization_id`,不 scope 任何查询 —— 它让部署的
  **posture** 为真,不是让**墙**为真。跨租户隔离的唯一诚实证明仍然是 `multiTenant: true` +
  真实的企业包,这也是那些 gate 在本仓继续 skip 而不是假装通过的原因。

### Patch Changes

- Updated dependencies [9fe9c1d]
- Updated dependencies [da5d1b4]
- Updated dependencies [d4e0809]
- Updated dependencies [739f496]
- Updated dependencies [f724f69]
- Updated dependencies [28ad90e]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [c637387]
- Updated dependencies [c113690]
- Updated dependencies [705efeb]
- Updated dependencies [978fed2]
- Updated dependencies [c36abfe]
- Updated dependencies [9ecdca9]
- Updated dependencies [cfc293f]
- Updated dependencies [de70b42]
- Updated dependencies [1792384]
- Updated dependencies [2f6516e]
- Updated dependencies [e6b1bb0]
- Updated dependencies [a7b854f]
- Updated dependencies [f56ebea]
- Updated dependencies [64cd010]
- Updated dependencies [f522e95]
- Updated dependencies [fb3d99b]
- Updated dependencies [628b028]
- Updated dependencies [b857356]
- Updated dependencies [fce4c73]
- Updated dependencies [f6385c7]
- Updated dependencies [cdfbee2]
- Updated dependencies [29c6c9d]
- Updated dependencies [d21c001]
- Updated dependencies [f1cc3a3]
- Updated dependencies [ddc2527]
- Updated dependencies [553a47f]
- Updated dependencies [7a40b7a]
- Updated dependencies [7cf1531]
- Updated dependencies [586d6f7]
- Updated dependencies [9f747ee]
- Updated dependencies [2d14b35]
- Updated dependencies [a3a884d]
- Updated dependencies [cfed092]
- Updated dependencies [c497d26]
- Updated dependencies [bbdbf28]
- Updated dependencies [93929c2]
- Updated dependencies [2e284b2]
- Updated dependencies [3905c00]
- Updated dependencies [4335497]
- Updated dependencies [43ca399]
- Updated dependencies [1b49eaf]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [b5bdf48]
- Updated dependencies [a019e52]
- Updated dependencies [02a8256]
- Updated dependencies [64fc6d5]
- Updated dependencies [b746aa0]
- Updated dependencies [846ed1f]
- Updated dependencies [947d4f9]
- Updated dependencies [d8f65fe]
- Updated dependencies [58ffcab]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [6513c17]
- Updated dependencies [1f0e7cb]
- Updated dependencies [8dbd2a8]
- Updated dependencies [99d7a93]
- Updated dependencies [c142ced]
- Updated dependencies [eda599e]
- Updated dependencies [f205c32]
- Updated dependencies [7bf3d1c]
- Updated dependencies [9ce0ca9]
- Updated dependencies [db9c331]
- Updated dependencies [c001422]
- Updated dependencies [77022a9]
- Updated dependencies [217b791]
- Updated dependencies [fd8521f]
- Updated dependencies [52760bf]
- Updated dependencies [5543020]
- Updated dependencies [880d343]
- Updated dependencies [6e82972]
- Updated dependencies [4615a18]
- Updated dependencies [2b63a00]
- Updated dependencies [18b8eaa]
- Updated dependencies [7f62706]
- Updated dependencies [667fa44]
- Updated dependencies [9c4f174]
- Updated dependencies [37e38d1]
- Updated dependencies [cc5b048]
- Updated dependencies [78adc2e]
- Updated dependencies [81e2744]
- Updated dependencies [277eb36]
- Updated dependencies [41e605e]
- Updated dependencies [2649ccb]
- Updated dependencies [1eb13a0]
- Updated dependencies [a70cd0a]
- Updated dependencies [c52e608]
- Updated dependencies [96d3d4d]
- Updated dependencies [afa6aa5]
- Updated dependencies [afb83d3]
- Updated dependencies [4022b78]
- Updated dependencies [4dfd002]
- Updated dependencies [77be690]
- Updated dependencies [811c30c]
- Updated dependencies [b49ccfd]
- Updated dependencies [c7406b0]
- Updated dependencies [85d95e7]
- Updated dependencies [8108787]
- Updated dependencies [168f60f]
- Updated dependencies [244ca86]
- Updated dependencies [546ab3c]
- Updated dependencies [0b51bb6]
- Updated dependencies [08f93bc]
- Updated dependencies [d9971d3]
- Updated dependencies [d97f2a2]
- Updated dependencies [d9cac60]
- Updated dependencies [eb3e650]
- Updated dependencies [abeb375]
- Updated dependencies [dfa8bad]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [290d944]
- Updated dependencies [02dc076]
- Updated dependencies [795b6e1]
- Updated dependencies [175d789]
- Updated dependencies [55dbbba]
- Updated dependencies [72c3c86]
- Updated dependencies [88a6bed]
- Updated dependencies [a6b3ee7]
- Updated dependencies [7f1a635]
- Updated dependencies [e98fb14]
- Updated dependencies [5d3ced9]
- Updated dependencies [9fa6bab]
- Updated dependencies [0f2fdcd]
- Updated dependencies [8ffa8b9]
- Updated dependencies [674ac99]
- Updated dependencies [1b9a53b]
- Updated dependencies [61dc08e]
- Updated dependencies [8dcf607]
- Updated dependencies [b691ba9]
- Updated dependencies [1eadac0]
- Updated dependencies [7c2f7dd]
- Updated dependencies [9b26699]
- Updated dependencies [502564d]
- Updated dependencies [471839d]
- Updated dependencies [46365ab]
- Updated dependencies [b508244]
- Updated dependencies [8597a7d]
- Updated dependencies [594508e]
- Updated dependencies [ff39e63]
- Updated dependencies [1c625ca]
- Updated dependencies [71f205d]
- Updated dependencies [414395b]
- Updated dependencies [c5adfe1]
- Updated dependencies [26e1029]
- Updated dependencies [1cae606]
- Updated dependencies [4addd9d]
- Updated dependencies [108ba8d]
- Updated dependencies [b9cc17d]
- Updated dependencies [b4ad984]
- Updated dependencies [a9f32df]
- Updated dependencies [75f82f3]
- Updated dependencies [aeb9b27]
- Updated dependencies [1203bb2]
- Updated dependencies [7d27da0]
- Updated dependencies [de113a4]
- Updated dependencies [caf144a]
- Updated dependencies [db8c285]
- Updated dependencies [0d24078]
- Updated dependencies [089767f]
- Updated dependencies [5b8f95b]
- Updated dependencies [dadf542]
- Updated dependencies [2ddba89]
- Updated dependencies [e4c8b6c]
- Updated dependencies [acb10f6]
- Updated dependencies [ef7845a]
- Updated dependencies [1c3da1f]
- Updated dependencies [a34fd2e]
- Updated dependencies [2cca98b]
- Updated dependencies [07f1822]
- Updated dependencies [37a8f2b]
- Updated dependencies [441d79f]
- Updated dependencies [7f955e5]
- Updated dependencies [889ae47]
- Updated dependencies [4f4c3fb]
- Updated dependencies [dc6abfd]
- Updated dependencies [39396bd]
- Updated dependencies [577cd27]
- Updated dependencies [5897552]
- Updated dependencies [91ec1ea]
- Updated dependencies [2d25303]
- Updated dependencies [7adc841]
- Updated dependencies [4845f85]
- Updated dependencies [bf1edef]
- Updated dependencies [7b005b4]
- Updated dependencies [0cd08d5]
- Updated dependencies [94f7b6a]
- Updated dependencies [5c94f83]
- Updated dependencies [73e576f]
- Updated dependencies [2680cd3]
- Updated dependencies [c5a5996]
- Updated dependencies [cba7454]
- Updated dependencies [b40f81c]
- Updated dependencies [82a06af]
- Updated dependencies [6e66cbe]
- Updated dependencies [f226605]
- Updated dependencies [c272e48]
- Updated dependencies [db2ea82]
- Updated dependencies [51a587d]
- Updated dependencies [ae490ef]
- Updated dependencies [1216dcc]
- Updated dependencies [9c90ea0]
- Updated dependencies [41c3b48]
- Updated dependencies [f61c8cf]
- Updated dependencies [e3ef52b]
- Updated dependencies [07f1822]
- Updated dependencies [04fab5e]
- Updated dependencies [ef8b1ff]
- Updated dependencies [efedd28]
- Updated dependencies [5278e11]
- Updated dependencies [23dba62]
- Updated dependencies [ba98e26]
- Updated dependencies [d56bcdb]
- Updated dependencies [f104bab]
- Updated dependencies [fc5f536]
- Updated dependencies [f8cfbb4]
- Updated dependencies [5aaa6fc]
- Updated dependencies [dca5bd3]
- Updated dependencies [488b66c]
- Updated dependencies [c89d18c]
- Updated dependencies [aac90a5]
- Updated dependencies [1e6ab15]
- Updated dependencies [c87ef70]
- Updated dependencies [3cb0618]
- Updated dependencies [32a0874]
- Updated dependencies [7055c22]
- Updated dependencies [785a748]
- Updated dependencies [3af0354]
- Updated dependencies [866ff16]
- Updated dependencies [5a85e67]
- Updated dependencies [90fa077]
- Updated dependencies [946a131]
- Updated dependencies [909895d]
- Updated dependencies [c183a12]
- Updated dependencies [69a89ce]
- Updated dependencies [8064b07]
- Updated dependencies [4a56dbd]
- Updated dependencies [06df4fa]
- Updated dependencies [c42a19a]
- Updated dependencies [f0d98e1]
- Updated dependencies [229d29e]
- Updated dependencies [b508244]
- Updated dependencies [2b52bc8]
  - @objectstack/spec@17.0.0-rc.4
  - @objectstack/runtime@17.0.0-rc.4
  - @objectstack/types@17.0.0-rc.4
  - @objectstack/service-analytics@17.0.0-rc.4
  - @objectstack/rest@17.0.0-rc.4
  - @objectstack/core@17.0.0-rc.4
  - @objectstack/plugin-hono-server@17.0.0-rc.4
  - @objectstack/platform-objects@17.0.0-rc.4
  - @objectstack/plugin-auth@17.0.0-rc.4
  - @objectstack/service-settings@17.0.0-rc.4
  - @objectstack/objectql@17.0.0-rc.4
  - @objectstack/service-automation@17.0.0-rc.4
  - @objectstack/plugin-security@17.0.0-rc.4
  - @objectstack/service-datasource@17.0.0-rc.4
  - @objectstack/plugin-sharing@17.0.0-rc.4

## 17.0.0-rc.2

### Minor Changes

- b25a116: fix(verify): resolve the enterprise organizations package from the HOST APP (#4700)

  `bootStack(app, { multiTenant: true })` — and therefore `objectstack verify
--multi-tenant` — could never load `@objectstack/organizations`. Node ESM
  resolves a bare `import()` against the **importer's own realpath**, which for
  `packages/verify` is inside the framework workspace, while the enterprise
  package is cloud-private and only ever lives in the verified app's
  `node_modules`. Every real host app fell into the catch and was told to
  "Install/link it in this workspace" — about a package it had already installed.
  Same defect class as cloud#1013, which fixed `objectstack serve`; #4699 fixed
  that one call site and this issue tracked the two the sweep left behind.

  **New: `@objectstack/types/node`.** The host-app resolver (`createHostRequire` /
  `createHostImporter`) moved out of `packages/cli/src/utils/import-from-host.ts`
  — where `@objectstack/verify` and the dogfood suite could not import it without
  inverting the dependency direction — into a **node-only subpath export** of
  `@objectstack/types`. One behaviour, one source; the CLI now consumes it and its
  private copy is deleted.

  It is a subpath and **not** the root export because `@objectstack/types` is a
  dependency of `@objectstack/hono` ("edge-compatible REST API server for
  Cloudflare Workers, Deno, Bun, and Node") and of the plugin layer a `LiteKernel`
  boots on Workers. The root entry reaches zero `node:` builtins, and a Workers
  bundle breaks on `node:module` even when nothing calls it. `tsup` emits the two
  entries as separate self-contained bundles (`splitting: false`), and a test
  walks the root's import graph and fails on the first reachable `node:`
  specifier, so the isolation is enforced rather than merely intended. Same
  arrangement `@objectstack/metadata` already ships for its `./node` subpath.

  **New: `BootOptions.hostRoot`** (optional, defaults to `process.cwd()`) names
  the app whose `node_modules` supplies those optional packages — for a harness
  booting an app that is not the working directory.

  **The dogfood multi-org gates had never run.** Two suites probed availability
  with the same bare `import()` and so were **constant-false** — not "false
  because absent" but false by construction, in every environment including the
  cloud CI whose comment claimed it ran them. The #1994 cross-tenant RLS proof and
  the attachments cross-tenant isolation block had therefore never executed while
  the suite reported green (Prime Directive #10, test-suite edition). They now
  resolve like the runtime does, and `OS_TEST_MULTI_ORG_ENABLED=1` declares that a
  run is expected to ship the package — turning a silent skip into a loud failure,
  so a run can no longer pass by quietly not running the gates it exists for.

- c2a1134: fix(verify): stop the harness pinning `suspendedRunStore: 'memory'` (#4470)

  `bootStack` hardcoded `suspendedRunStore: 'memory'` when it registered
  `@objectstack/service-automation`. That made the DB-backed suspended-run store
  **structurally unreachable** from every dogfood/e2e fixture — not under-tested,
  untestable. The coverage map had a clean seam nothing crossed:

  - unit tests covered ENGINE-side persistence (`suspended-run-store.test.ts`
    drives suspend → restart → resume against a fake table);
  - e2e covered the BUSINESS chain (approvals), but single-process and wholly in
    memory;
  - the ASSEMBLY between them — is `sys_automation_run` registered, is its table
    created, is the store actually attached to the engine — was covered by
    neither.

  #4420 grew in precisely that seam: the store hung off a table that was never
  created, every write failed into a `warn` nobody read, the pause reported
  success, and the run died at the next restart. #4460 added assembly unit tests;
  this makes the e2e half possible.

  The harness now boots the plugin's own `'auto'` default — the same wiring
  `objectstack dev` / `serve` get — so fixtures exercise the real assembly. Two
  new knobs:

  - `automation` accepts `{ suspendedRunStore: 'auto' | 'memory' }` as well as
    `true`, so a fixture that wants the old in-memory behaviour asks for it
    explicitly rather than getting it by default.
  - `databaseFile` backs the in-process SQLite database with a file instead of
    `:memory:`, so state can outlive a kernel.

  Answering the question the issue raised — was `'memory'` pinned for speed or
  because persistence could not run there? **Speed/simplicity.** The durable path
  works in this harness: the accompanying dogfood proof boots with it, and the
  whole existing dogfood suite passes on it unchanged (38 files, 239 tests). Note
  `databaseFile` does not yet deliver a true cold boot: a second `bootStack` over
  the same file reads a database whose tables exist but whose rows are gone —
  ordinary records do not survive it either, so it is a harness/driver persistence
  gap rather than anything to do with suspended runs, and it is filed as #4518.

### Patch Changes

- Updated dependencies [430dcc2]
- Updated dependencies [e6ac4bd]
- Updated dependencies [80334c7]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [257d97a]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [c44dd5e]
- Updated dependencies [e6b1b69]
- Updated dependencies [7e7a605]
- Updated dependencies [2f05139]
- Updated dependencies [fa94b2c]
- Updated dependencies [328ccc5]
- Updated dependencies [ad047d2]
- Updated dependencies [2826d1e]
- Updated dependencies [5a84d41]
- Updated dependencies [20b1a9e]
- Updated dependencies [f2eb850]
- Updated dependencies [8bd437f]
- Updated dependencies [5046afe]
- Updated dependencies [203a449]
- Updated dependencies [6dcbbc3]
- Updated dependencies [ac37fc6]
- Updated dependencies [4820f55]
- Updated dependencies [462d9c4]
- Updated dependencies [7d21581]
- Updated dependencies [f2445c9]
- Updated dependencies [23338c3]
- Updated dependencies [5b843fb]
- Updated dependencies [b4487aa]
- Updated dependencies [65ca83a]
- Updated dependencies [67bf2e2]
- Updated dependencies [c6d1cb4]
- Updated dependencies [462b713]
- Updated dependencies [36030ff]
- Updated dependencies [6117f7b]
- Updated dependencies [be25f97]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [63b33e6]
- Updated dependencies [9ca2d85]
- Updated dependencies [c13350b]
- Updated dependencies [891d345]
- Updated dependencies [a52e2ef]
- Updated dependencies [5293114]
- Updated dependencies [ff17642]
- Updated dependencies [20bc357]
- Updated dependencies [5966c2a]
- Updated dependencies [2382580]
- Updated dependencies [d9fa683]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [4c45be1]
- Updated dependencies [ac471a0]
- Updated dependencies [60ae58e]
- Updated dependencies [ce92674]
- Updated dependencies [9f601e8]
- Updated dependencies [51c5227]
- Updated dependencies [a4a85c8]
- Updated dependencies [07a4e26]
- Updated dependencies [05d8a54]
- Updated dependencies [ec975f1]
- Updated dependencies [68c02c2]
- Updated dependencies [eb4204b]
- Updated dependencies [25784cf]
- Updated dependencies [4f13be2]
- Updated dependencies [61cc079]
- Updated dependencies [0e96e46]
- Updated dependencies [cb5a75e]
- Updated dependencies [84b6e58]
- Updated dependencies [f160ba4]
- Updated dependencies [b25a116]
- Updated dependencies [d52d4fe]
- Updated dependencies [742cebb]
- Updated dependencies [127f091]
- Updated dependencies [9fd9ae7]
- Updated dependencies [ce92674]
- Updated dependencies [cf2c9b7]
- Updated dependencies [833b512]
- Updated dependencies [0f9faa2]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [8aacf94]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [071d0dc]
- Updated dependencies [0a936ea]
- Updated dependencies [023c00b]
- Updated dependencies [155507e]
- Updated dependencies [7bba90b]
- Updated dependencies [7e05d8e]
- Updated dependencies [0d9a779]
- Updated dependencies [061406d]
- Updated dependencies [c1f344b]
- Updated dependencies [9c93465]
- Updated dependencies [ebb209c]
- Updated dependencies [63b33e6]
- Updated dependencies [2a44c1d]
- Updated dependencies [695cfbd]
- Updated dependencies [7445149]
- Updated dependencies [071d0dc]
- Updated dependencies [0848bea]
- Updated dependencies [d51bed2]
- Updated dependencies [b8b3c64]
- Updated dependencies [1ee48bc]
- Updated dependencies [0c0fbd9]
- Updated dependencies [f3141d8]
- Updated dependencies [5a84d41]
- Updated dependencies [fd3013a]
- Updated dependencies [21676eb]
- Updated dependencies [ba5ff2f]
- Updated dependencies [e336549]
- Updated dependencies [d40f43a]
- Updated dependencies [304423e]
- Updated dependencies [e5e7ee0]
- Updated dependencies [a2ebea2]
- Updated dependencies [800bdb0]
- Updated dependencies [26bb053]
- Updated dependencies [be90dea]
- Updated dependencies [04f1182]
- Updated dependencies [c03108c]
- Updated dependencies [5647006]
- Updated dependencies [50185a8]
- Updated dependencies [d6bd5a1]
- Updated dependencies [38f7e4f]
- Updated dependencies [c57f3cf]
- Updated dependencies [97faca3]
- Updated dependencies [ad5fe25]
- Updated dependencies [ea90179]
- Updated dependencies [ce92674]
- Updated dependencies [5ef0b5b]
- Updated dependencies [48fbacb]
- Updated dependencies [355e951]
- Updated dependencies [dadb43f]
  - @objectstack/runtime@17.0.0-rc.2
  - @objectstack/spec@17.0.0-rc.2
  - @objectstack/objectql@17.0.0-rc.2
  - @objectstack/plugin-auth@17.0.0-rc.2
  - @objectstack/plugin-security@17.0.0-rc.2
  - @objectstack/platform-objects@17.0.0-rc.2
  - @objectstack/core@17.0.0-rc.2
  - @objectstack/service-analytics@17.0.0-rc.2
  - @objectstack/service-automation@17.0.0-rc.2
  - @objectstack/rest@17.0.0-rc.2
  - @objectstack/service-datasource@17.0.0-rc.2
  - @objectstack/plugin-sharing@17.0.0-rc.2
  - @objectstack/types@17.0.0-rc.2
  - @objectstack/service-settings@17.0.0-rc.2
  - @objectstack/plugin-hono-server@17.0.0-rc.2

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

- c3bcb42: feat(runtime,datasource): the default-datasource connect seam accepts a host driver factory — adopt pre-built instances without forking the verdict (#3826)

  ADR-0062 D1's open-core convergence (#3869/#3886) left one structural question
  open: a host whose `default` needs a driver the shared factory cannot build —
  the cloud distribution's `turso`, or an instance pooled BEYOND one kernel (the
  cloud control-plane driver doubles as the proxy base of every environment
  kernel; per-environment drivers are cached across kernel rebuilds) — had only
  two options, both bad: stay on the legacy pre-built `DriverPlugin` path, whose
  connect verdict lives in `ObjectQLEngine.init()` (the second implementation
  #3826 exists to retire), or fork the connect orchestration. Either re-opens the
  #3741 → #3758 drift this whole line of work is about.

  Two additive pieces close it:

  - **`DefaultDatasourcePlugin` accepts an injected `IDatasourceDriverFactory`**
    (defaults to the shared open-core factory, byte-for-byte unchanged when
    omitted). The factory only changes what `create()` returns — the policy-free
    init connect, `bootCritical` fail-fast, `OS_ALLOW_DRIVER_CONNECT_FAILURE`
    escape hatch, and the start() replay into retained admin state are identical
    either way, and the new tests pin that (an adopted instance that cannot
    connect takes the exact same verdict).
  - **`createPrebuiltDriverFactory(driver, { driverId?, fallback? })`** in
    `@objectstack/service-datasource` — the "adopt an existing driver" seam the
    first #3826 pass found missing, landed AS a factory so it composes into the
    one connect path instead of becoming a second entry point. `create()` returns
    the SAME instance every call: construction, pooling, and reuse stay host
    concerns; only the verdict converges. Not for the common case — a `default`
    expressible as `{ driver, config }` should stay a plain definition.

  The `@objectstack/verify` dogfood harness now boots through
  `DefaultDatasourcePlugin` (declared `sqlite-wasm` definition) instead of a
  pre-built `DriverPlugin` — so the dogfood gate exercises the same declared
  -default connect path `objectstack dev`/`serve` use, which is the §Risk
  mitigation ADR-0062 promised ("behind the dogfood gate") and did not yet have.
  The degraded-boot parity guard stays: `ObjectQLEngine.init()`'s verdict is
  still live for the boot re-verification, `DriverPlugin` escape-hatch drivers,
  and the cloud compositions until they converge onto this seam.

- 64f8cbe: feat(platform-objects,service-settings,verify): `sys_secret` is platform infrastructure — registered by `PlatformObjectsPlugin`, not by the settings service (#4270)

  The environment's encrypted-secret store (`sys_secret`, ADR-0066 D2/④) was
  registered by `@objectstack/service-settings`, but it has three producer
  classes and only one of them is settings: the settings service's encrypted
  specifiers, the ObjectQL engine's own `secret`-field encryption
  (`encryptSecretFields`/`resolveSecret` — the generic write path of ANY
  business object carrying a `Field.secret()`), and the datasource credential
  binder. Unlike the `sys_migration` precedent (#4243), the failure posture is
  fail-CLOSED: on a kernel composed without settings, every insert/update of an
  object with a secret field threw — with an error message that told the
  operator to "Ensure the platform-objects (sys_secret) are registered", naming
  a package that did not register it.

  The registration now lives in `PlatformObjectsPlugin`
  (`@objectstack/platform-objects/plugin`) — the plugin `os serve` already
  auto-injects into every served kernel — so the store exists with the
  platform, independent of which optional services are composed, and the
  engine's fail-closed error message is true. Definition ownership is unchanged
  (`sys_secret` stays in `@objectstack/platform-objects` and in
  `PLATFORM_OBJECTS_BY_PACKAGE`); the settings service remains a producer and
  consumer through its `sys_secret`-backed secret store.

  Consequences:

  - `@objectstack/service-settings` no longer contributes `sys_secret` to the
    manifest (`settingsObjects` is now `[SysSetting, SysSettingAudit]`). An
    embedder composing `SettingsServicePlugin` on a hand-built kernel that
    relied on it for the `sys_secret` table must compose
    `PlatformObjectsPlugin` (the plugin every supported assembly path already
    includes). The move REPLACES the registration — nothing registers the
    object twice.
  - `@objectstack/verify`'s boot harness now composes `PlatformObjectsPlugin`,
    mirroring `os serve`'s auto-inject — which also means harness kernels now
    carry the `sys_migration` ledger + fresh-datastore attestation (#4243) the
    served assembly always had.

- Updated dependencies [bc35e00]
- Updated dependencies [6a67d7a]
- Updated dependencies [6e141bc]
- Updated dependencies [48fcf70]
- Updated dependencies [0ecc656]
- Updated dependencies [a4e2684]
- Updated dependencies [06772eb]
- Updated dependencies [0c90ece]
- Updated dependencies [195ad76]
- Updated dependencies [c2bbd97]
- Updated dependencies [3ec8186]
- Updated dependencies [698cbc2]
- Updated dependencies [b1863a5]
- Updated dependencies [270650f]
- Updated dependencies [956e7f9]
- Updated dependencies [3aef718]
- Updated dependencies [ffb003c]
- Updated dependencies [1ea6bce]
- Updated dependencies [e5e8b10]
- Updated dependencies [c1dcacd]
- Updated dependencies [ad303ed]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [2d3e255]
- Updated dependencies [7d7521f]
- Updated dependencies [5dc4d02]
- Updated dependencies [bb1ce2e]
- Updated dependencies [b4be309]
- Updated dependencies [6fa1827]
- Updated dependencies [05154a1]
- Updated dependencies [7a55913]
- Updated dependencies [0f12193]
- Updated dependencies [7a55913]
- Updated dependencies [f5ab1c7]
- Updated dependencies [9b6fe7c]
- Updated dependencies [3abd233]
- Updated dependencies [8c711fb]
- Updated dependencies [09e4547]
- Updated dependencies [91f4c78]
- Updated dependencies [820eff9]
- Updated dependencies [8d895ff]
- Updated dependencies [ea24593]
- Updated dependencies [f6472d7]
- Updated dependencies [78caf51]
- Updated dependencies [62a789b]
- Updated dependencies [789ad63]
- Updated dependencies [fccec22]
- Updated dependencies [2af1988]
- Updated dependencies [0af50a3]
- Updated dependencies [fce14ab]
- Updated dependencies [2e836de]
- Updated dependencies [7309c81]
- Updated dependencies [12a19a8]
- Updated dependencies [41dcda3]
- Updated dependencies [7df7c64]
- Updated dependencies [fae74b5]
- Updated dependencies [545d931]
- Updated dependencies [a225ef5]
- Updated dependencies [7bf5349]
- Updated dependencies [366105c]
- Updated dependencies [c9d254a]
- Updated dependencies [c8124e5]
- Updated dependencies [c3bcb42]
- Updated dependencies [a1a4140]
- Updated dependencies [c20b875]
- Updated dependencies [f4d7f1d]
- Updated dependencies [217e2e6]
- Updated dependencies [4dc14cc]
- Updated dependencies [0373d52]
- Updated dependencies [4f30943]
- Updated dependencies [86a71d1]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [bb192c4]
- Updated dependencies [98e7cc7]
- Updated dependencies [4cf7c61]
- Updated dependencies [4384921]
- Updated dependencies [3c628ce]
- Updated dependencies [347f460]
- Updated dependencies [8a341a4]
- Updated dependencies [7cb922e]
- Updated dependencies [1d22114]
- Updated dependencies [b5f9397]
- Updated dependencies [ed77493]
- Updated dependencies [58a03d2]
- Updated dependencies [c39d713]
- Updated dependencies [dc530b4]
- Updated dependencies [f0d6594]
- Updated dependencies [e59786e]
- Updated dependencies [bcf1112]
- Updated dependencies [9774b78]
- Updated dependencies [385c4b0]
- Updated dependencies [b07d829]
- Updated dependencies [a648e96]
- Updated dependencies [a47ac06]
- Updated dependencies [e4c61a7]
- Updated dependencies [cc60165]
- Updated dependencies [081aa6f]
- Updated dependencies [91f4c78]
- Updated dependencies [e8d0c21]
- Updated dependencies [45dc446]
- Updated dependencies [d4720ca]
- Updated dependencies [43ff598]
- Updated dependencies [e5a4d26]
- Updated dependencies [839982e]
- Updated dependencies [623e555]
- Updated dependencies [c1d44f7]
- Updated dependencies [ab9fb5c]
- Updated dependencies [f985b3f]
- Updated dependencies [9a4932a]
- Updated dependencies [71af9f5]
- Updated dependencies [f9fc874]
- Updated dependencies [011b386]
- Updated dependencies [9881074]
- Updated dependencies [7777e8f]
- Updated dependencies [507b92a]
- Updated dependencies [99b4392]
- Updated dependencies [99ffc04]
- Updated dependencies [974c6d4]
- Updated dependencies [7309c81]
- Updated dependencies [495019b]
- Updated dependencies [20bc1ec]
- Updated dependencies [90c2b15]
- Updated dependencies [33a5ff4]
- Updated dependencies [39eb01b]
- Updated dependencies [42eeb7d]
- Updated dependencies [01e124d]
- Updated dependencies [55bbefc]
- Updated dependencies [7ce02eb]
- Updated dependencies [a13827e]
- Updated dependencies [7733604]
- Updated dependencies [40e420f]
- Updated dependencies [d13004a]
- Updated dependencies [be7360c]
- Updated dependencies [be7945a]
- Updated dependencies [cc2de0e]
- Updated dependencies [5b47ab5]
- Updated dependencies [b09d8d9]
- Updated dependencies [b09d8d9]
- Updated dependencies [8675db6]
- Updated dependencies [b09d8d9]
- Updated dependencies [3eb1b2b]
- Updated dependencies [59b85c0]
- Updated dependencies [6e357ed]
- Updated dependencies [d6938bf]
- Updated dependencies [31e0be9]
- Updated dependencies [4bfd455]
- Updated dependencies [ffd2ce2]
- Updated dependencies [62f8017]
- Updated dependencies [a831df1]
- Updated dependencies [f752ee3]
- Updated dependencies [a1b61e0]
- Updated dependencies [cd6b9f2]
- Updated dependencies [2cb6d3c]
- Updated dependencies [3ba8d77]
- Updated dependencies [6c87cc9]
- Updated dependencies [af2a095]
- Updated dependencies [bf478e1]
- Updated dependencies [dd5daac]
- Updated dependencies [ec796d5]
- Updated dependencies [77fadbf]
- Updated dependencies [a3cb9c8]
- Updated dependencies [e87fea1]
- Updated dependencies [4be9d99]
- Updated dependencies [c65e529]
- Updated dependencies [8dcc0f5]
- Updated dependencies [5b08389]
- Updated dependencies [3ca34c1]
- Updated dependencies [239c3a3]
- Updated dependencies [94a0bbc]
- Updated dependencies [d6bfb3d]
- Updated dependencies [0931185]
- Updated dependencies [a2266a6]
- Updated dependencies [d25a0ec]
- Updated dependencies [5c13368]
- Updated dependencies [1d5dc46]
- Updated dependencies [667b83e]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [857a6cf]
- Updated dependencies [1e38158]
- Updated dependencies [65a3a84]
- Updated dependencies [f1f40b4]
- Updated dependencies [4580597]
- Updated dependencies [de6daa5]
- Updated dependencies [d5749d7]
- Updated dependencies [ccd9397]
- Updated dependencies [bca935b]
- Updated dependencies [d92c72d]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [0a2f233]
- Updated dependencies [8621cdd]
- Updated dependencies [6f23667]
- Updated dependencies [77a77fd]
- Updated dependencies [d82f8c0]
- Updated dependencies [5d21a48]
- Updated dependencies [19365b7]
- Updated dependencies [b7ed26d]
- Updated dependencies [2053714]
- Updated dependencies [68dea0b]
- Updated dependencies [64f8cbe]
- Updated dependencies [b3a3d83]
- Updated dependencies [7a55913]
- Updated dependencies [35accbf]
- Updated dependencies [6038de7]
- Updated dependencies [7309c81]
- Updated dependencies [eb95d97]
- Updated dependencies [e4c2dc8]
- Updated dependencies [43fc039]
- Updated dependencies [1bd2795]
- Updated dependencies [8186a70]
- Updated dependencies [a329cca]
- Updated dependencies [6eec18c]
- Updated dependencies [4d7bebf]
- Updated dependencies [821ac7a]
- Updated dependencies [8f81731]
- Updated dependencies [4965bfa]
- Updated dependencies [8b50cb3]
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
- Updated dependencies [0166bd5]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
  - @objectstack/runtime@17.0.0-rc.1
  - @objectstack/spec@17.0.0-rc.1
  - @objectstack/objectql@17.0.0-rc.1
  - @objectstack/platform-objects@17.0.0-rc.1
  - @objectstack/plugin-sharing@17.0.0-rc.1
  - @objectstack/plugin-security@17.0.0-rc.1
  - @objectstack/rest@17.0.0-rc.1
  - @objectstack/core@17.0.0-rc.1
  - @objectstack/plugin-auth@17.0.0-rc.1
  - @objectstack/service-automation@17.0.0-rc.1
  - @objectstack/service-analytics@17.0.0-rc.1
  - @objectstack/plugin-hono-server@17.0.0-rc.1
  - @objectstack/service-datasource@17.0.0-rc.1
  - @objectstack/service-settings@17.0.0-rc.1

## 17.0.0-rc.0

### Minor Changes

- 587fc91: feat(analytics): the executeAggregate bridge carries ExecutionContext — ADR-0021 D-C second belt

  The analytics→engine bridge now forwards the request's `ExecutionContext` to
  `engine.aggregate`, so the engine's own middleware chain scopes analytics reads
  independently of the analytics layer's `getReadScope`.

  **Why.** `BaseEngineOptions.context` has always been `.optional()`, so nothing
  forced the bridge to pass it — and it did not. An authenticated aggregate
  reached the engine with no principal, plugin-security's principal-less fall-open
  skipped its RLS injection, and the only thing left scoping the query was the
  strategy remembering to call `getReadScope`. #3597 was a strategy that did not,
  and both belts were off at once.

  `getReadScope` stays: the two resolve scope through different paths (engine
  middleware vs `security.getReadFilter`), and a deployment without
  plugin-security has only the analytics layer. This is depth, not a replacement.

  - `StrategyContext` gains `context?: ExecutionContext`, bound per call by
    `AnalyticsService` from `query()` / `generateSql()` / `queryDataset()`.
  - `StrategyContext.executeAggregate` and the `AnalyticsServicePlugin` /
    `AnalyticsService` `executeAggregate` config options gain `context?:
ExecutionContext`. **Custom bridges should forward it** to their engine; the
    built-in auto-bridge does. Purely additive — an existing bridge that ignores
    it keeps working exactly as before.
  - `DimensionLabelDeps.fetchRecordLabels` and `resolveDimensionLabels` each gain
    an optional trailing `context`, beside the `scope` / `resolveScope` that
    #3639 added — the same two-belt split as the aggregate path.
  - `BootOptions.analytics` (`@objectstack/verify`) overrides the
    AnalyticsServicePlugin instance, so a gate can boot with the analytics belt
    off and assert the engine-side belt alone still scopes.

  **Also fixed on the same seam:**

  - `fetchRecordLabels` — the dimension display-label lookup — is row-granular
    (one row per record, real display names). #3639 gave it the analytics-layer
    belt (the referenced object's own read scope); it now also carries the
    context, so the engine scopes the same read independently.
  - `ObjectQLStrategy.generateSql` emitted no `WHERE` at all, so the
    `/analytics/sql` preview read as an unscoped table scan while the real
    aggregate was scoped. It now renders the caller's filters and the read scope.
    The preview never executed, so this was misleading output rather than a leak.

- 680e8e8: feat(verify): `checkDateBucketParity` — pin the seam between pushed-down and in-memory date bucketing

  A driver that advertises `supports.queryDateGranularity[g]` is telling
  `engine.aggregate` it may push `dateGranularity: g` down as SQL instead of
  fetching rows and bucketing them in JS. The two are then not two features but
  one feature with two implementations, and the engine picks between them per
  query — a granularity the driver advertises goes down as SQL, one it does not
  goes to `applyInMemoryAggregation`, and a non-UTC timezone forces the in-memory
  path regardless. A dashboard can cross that seam mid-drill-down.

  Nothing checked that they agree. That is how #3773 shipped: SQLite stores a
  `Field.datetime` as INTEGER epoch milliseconds, `strftime` read the bare integer
  as a Julian day number, and every row bucketed as NULL — a trend chart collapsed
  into a single bar while every gate stayed green. The driver's own bucket suites
  build their fixtures with `knex.schema.createTable` + `t.string(...)`, which is
  ISO TEXT — the half `strftime` parses natively — and the engine never
  second-guesses a granularity a driver claims to support.

  `checkDateBucketParity(driver)` rounds a fixture through the driver and, for
  every granularity it advertises, compares its pushed-down result against the
  REAL `applyInMemoryAggregation` over the driver's own `find()` rows. Both
  temporal storage forms are probed under one object (`Field.datetime` and
  `Field.date` naming the same calendar days), so a storage-form leak shows up as
  the two columns bucketing differently even when each is internally consistent.
  A granularity the driver does not advertise is skipped, never faulted.

  It follows `checkReadCoercion`: human-readable problems (empty = conformant), no
  test-runner dependency, driver taken structurally — so an out-of-tree driver
  runs the identical contract against itself. That matters most for cloud's
  `driver-turso`, which is remote SQLite with exactly the epoch storage that broke
  here.

  Wired up in `packages/qa/dogfood/test/date-bucket-parity-conformance.test.ts`
  against driver-sql and driver-sqlite-wasm, with negative controls that pin what
  the checker can detect. Verified against the real regression, not just fakes:
  reverting the #3773 fix turns the gate red on both drivers with a diagnostic
  naming the collapsed bucket.

  The three test files that hand-copy `bucketDateValue` (driver-sql cannot depend
  on objectql) now say what their `⚠️ Keep in sync` comments cannot enforce — a
  copy that stops tracking its original leaves the copy and the SQL agreeing with
  each other while both are wrong — and point at the executable check. The same
  pointer is on `bucketDateValue` itself, which is where an edit would start the
  drift.

- a227ed7: fix(objectql)!: one key for the empty group bucket — real `null`, on both aggregation paths (#3839)

  A grouped row whose dimension value is empty now carries `null` for that
  dimension no matter which way the aggregate ran. Downstream code can test the
  empty bucket with a plain `value == null` again: charts render their own empty
  label, drill-through on that bucket builds `field = null` and returns the rows
  it should, and a dashboard no longer changes shape when the driver, the
  granularity or the reference timezone changes.

  ### What was wrong

  `engine.aggregate` has two implementations of one feature. It pushes the
  aggregate down as SQL when the driver advertises every requested granularity and
  the reference timezone is UTC; otherwise it fetches rows and buckets them in JS.
  The two disagreed about how to spell "empty":

  ```
  --- same dataset, same query, one row with a NULL value ---
    pushed-down SQL : [{ "key": null,     "type": "null",   "total": 2 }, …]
    in-memory       : [{ "key": "(null)", "type": "string", "total": 2 }, …]
  ```

  The measures were always right — only the key's type and literal differed —
  which is why this went unnoticed for so long: every total reconciled. But the
  engine picks a path per query, so the same data produced a different bucket key
  on SQLite-plus-UTC-plus-`month` than on `week` (which SQLite does not advertise),
  a non-UTC timezone, or `driver-rest` / `driver-memory` / a remote Turso, all of
  which bucket in memory unconditionally.

  It was never date-specific either. A plain `groupBy: ['stage']` over a NULL
  column diverged the same way.

  Consumers are written against `null` — they check `== null` and supply their own
  empty label ('—', '(empty)', a localized "Uncategorized"). The sentinel defeated
  every one of them: it rendered a raw English debug string in the UI, and a drill
  on the empty bucket compiled to `field = '(null)'` and matched nothing.

  The in-memory path's comment justified the string as staying "consistent with
  the client `useReportData` hook". That hook was removed with ADR-0021, and the
  literal never appeared in it.

  ### What changed

  - `applyInMemoryAggregation` and `bucketDateValue` (`@objectstack/objectql`) key
    the empty bucket as `null`. `bucketDateValue` now returns `string | null`. A
    null instant and an unparseable one still share one bucket, because SQL cannot
    tell them apart either (`strftime('%Y-%m', 'not-a-date')` is NULL).
  - The internal composite bucket id is JSON-encoded, so the empty bucket stays
    distinct from a row whose value is the literal string `"null"`.
  - `bucketKeyToCalendarRange` (`@objectstack/core`) accepts `string | null`. The
    empty bucket has no calendar span, so a drill on it opens the unscoped
    superset instead of an invented bound — unchanged behavior, honest signature.
  - The driver output contract in `@objectstack/spec` now states the rule: a row
    with no value keys as `null`, never a sentinel. Propagating NULL through the
    bucket expression is the whole of it; a driver only breaks it by adding a
    `COALESCE`.

  ### Gates

  `checkDateBucketParity` (`@objectstack/verify`) deliberately carried no null
  instant, because the divergence would have failed it for a reason it was not
  about. Its fixture now has one, so the convergence is held in place — including
  for out-of-tree drivers that run the check against themselves.

  Two fixes were needed to make that fixture meaningful:

  - The check folded bucket labels through `String(value)`, which turns SQL NULL
    into `'null'` — a label a TEXT column can genuinely hold. A driver spelling
    "empty" as a string could compare equal to one returning real NULL. The empty
    bucket is now keyed out of band.
  - Label sets were compared with `JSON.stringify`, which is sensitive to key
    insertion order. Row order is not part of this contract and the two paths
    naturally differ (SQL sorts its groups; the in-memory path emits first-seen
    order), so a driver with entirely correct buckets could be reported as
    disagreeing — with an empty diff message, since nothing actually differed.
    The comparison is now order-insensitive.

  A new dogfood check covers the non-date half against real drivers: same dataset,
  plain and date-bucketed `groupBy`, both paths, one key.

### Patch Changes

- 0045682: feat(auth)!: membership grade is not a capability channel — the `sys_member.role`
  vocabulary is closed (ADR-0108, #3723)

  `sys_member.role` answers "what is your standing in this organization". It does
  not answer "what may you do" — that is what positions are for. One column was
  answering both.

  `resolve-authz-context` projects EVERY value stored in `sys_member.role` into
  `current_user.positions`, alongside the rows read from `sys_user_position`. So a
  business role handed out through the membership role _was_ capability — granted
  with none of the position system's controls: no `granted_by`, no ADR-0091
  validity window, no BU-subtree check, no `assignablePermissionSets` allowlist.
  That is what ADR-0057 D4 ruled out ("feed the names to better-auth **only** so
  invitations are accepted — **never as the authority for RBAC**"), what
  ADR-0090 D3's word ban restates (distribution = `position`), and what
  ADR-0095 D3 keeps out of the enforcement path.

  The vocabulary is therefore closed to the four framework-owned names:
  `owner` / `admin` / `delegated_admin` / `member`.

  **BREAKING — `additionalOrgRoles` is removed** from `AuthManagerOptions` and
  `AuthPluginOptions`, together with `plugin-auth/src/org-roles.ts` in full
  (`collectStackOrgRoles`, `collectRegisteredOrgRoles`,
  `normalizeAdditionalOrgRoles`, `membershipRoleOptions`,
  `withMembershipRoleOptions`, `membershipRoleLabel`, `orgRoleNames`,
  `MEMBERSHIP_ROLE_OBJECTS`, `OrgRoleDescriptor`, `OrgRoleInput`,
  `OrgRoleLogger`) and the `kernel:ready` derivation hook that fed them. From
  `@objectstack/spec`, `MEMBERSHIP_ROLE_NAME_PATTERN` and
  `MEMBERSHIP_ROLE_NAME_MIN_LENGTH` are removed — they existed only to validate
  app-supplied names. A TypeScript error is the intended failure: an option that
  is silently ignored is `declared ≠ enforced` one more time.

  FROM → TO:

  ```diff
  - new AuthPlugin({ additionalOrgRoles: ['sales_rep'] })
  + new AuthPlugin({ /* nothing — declare `sales_rep` as a position */ })

  - POST /organization/invite-member { email, role: 'sales_rep' }
  + POST /organization/invite-member { email, role: 'member',
  +                                    businessUnitId, positions: ['sales_rep'] }
  ```

  For an existing member, assign the position through `sys_user_position` (the
  governed write path). Invitation placement (ADR-0105 D8) is the one-step
  admission flow: issuance is authorized against the issuer's `adminScope` by
  dry-running `DelegatedAdminGate`, and acceptance writes real
  `sys_user_position` rows with a `granted_by` stamp. It reaches **further** than
  what it replaces — a delegated admin may use it within their subtree, where the
  membership-role route was open to org admins only (the invitation role cap holds
  anyone below admin grade to plain `member`).

  An invitation naming an app role now fails at better-auth's door with
  `ROLE_NOT_FOUND`, before any row is written.

  This reverses two changesets that were never consumed into a release
  (`app-org-roles-storable`, `auth-org-roles-self-derived`), so no published
  version ever offered the behaviour; both are removed rather than shipped and
  retracted in the same changelog. A pre-existing deployment could only have
  stored a custom value by direct DB write.

  Also derived rather than transcribed: `@objectstack/lint`'s `MEMBERSHIP_TIERS`
  now reads `BUILTIN_MEMBERSHIP_ROLES` from `@objectstack/spec`. The hand-kept
  copy carried `guest`, which the `sys_member.role` select has never offered — an
  approver authored as `{ type: 'org_membership_level', value: 'guest' }`
  resolved to nobody and the lint whose whole job is to catch that stayed silent.

- e889386: `bootStack({ multiTenant: true })` now REQUESTS the `isolated` tenancy posture
  for the boot (ADR-0105 D1), restoring the request on `stop()` and respecting an
  explicit caller-provided `OS_TENANCY_POSTURE`.

  Since #3559 a walled posture is an explicit operator request resolved from env
  when AuthPlugin registers the `tenancy` service — mounting the enterprise
  organizations plugin only ENTITLES it. The harness's multi-tenant opt-in
  predates that split and only mounted the plugin, so multi-org fixtures silently
  booted `single`: no Layer 0 wall, D3 default-org write stamping, and every
  cross-tenant proof asserting against the wrong posture (first surfaced by
  cloud's security-enterprise multi-org integration test, which runs the licensed
  path open-core CI cannot).

  The verify package also gains a `test` script so its suite actually runs under
  `turbo run test`, including the new regression pin for this contract.

- Updated dependencies [50616d9]
- Updated dependencies [08b5a3d]
- Updated dependencies [d99aeb3]
- Updated dependencies [4727eb8]
- Updated dependencies [f63cd09]
- Updated dependencies [6169615]
- Updated dependencies [fa3d0cf]
- Updated dependencies [af5a224]
- Updated dependencies [71f76e1]
- Updated dependencies [37b1346]
- Updated dependencies [a749273]
- Updated dependencies [99736a0]
- Updated dependencies [fe67e34]
- Updated dependencies [fdb4f50]
- Updated dependencies [1bd5652]
- Updated dependencies [735f850]
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [201b31f]
- Updated dependencies [c7f4417]
- Updated dependencies [e2616e0]
- Updated dependencies [6fdc5c6]
- Updated dependencies [8b9d71e]
- Updated dependencies [33f5e23]
- Updated dependencies [259af21]
- Updated dependencies [6877e9a]
- Updated dependencies [0bab8bb]
- Updated dependencies [840ee4b]
- Updated dependencies [7101ca2]
- Updated dependencies [587fc91]
- Updated dependencies [415254c]
- Updated dependencies [1f8390b]
- Updated dependencies [3167e29]
- Updated dependencies [0a6fb1e]
- Updated dependencies [1986594]
- Updated dependencies [3c8cfd1]
- Updated dependencies [ad4af62]
- Updated dependencies [d44dbfa]
- Updated dependencies [f92096b]
- Updated dependencies [474fe39]
- Updated dependencies [0bc685a]
- Updated dependencies [b949059]
- Updated dependencies [be1c52c]
- Updated dependencies [c5ff96d]
- Updated dependencies [84e7be9]
- Updated dependencies [fb90784]
- Updated dependencies [a6c3f38]
- Updated dependencies [debc23a]
- Updated dependencies [0f8ad09]
- Updated dependencies [9dcc0ae]
- Updated dependencies [984396b]
- Updated dependencies [d0fea33]
- Updated dependencies [8f9689f]
- Updated dependencies [57a3bb3]
- Updated dependencies [5f9a987]
- Updated dependencies [5f9a987]
- Updated dependencies [9f060e5]
- Updated dependencies [bc17d39]
- Updated dependencies [db02d47]
- Updated dependencies [d3f2ff6]
- Updated dependencies [b7550d6]
- Updated dependencies [0164f40]
- Updated dependencies [e295ad1]
- Updated dependencies [1003125]
- Updated dependencies [6e62a93]
- Updated dependencies [ecda20c]
- Updated dependencies [6e62a93]
- Updated dependencies [fc968af]
- Updated dependencies [0bfdf46]
- Updated dependencies [3949a43]
- Updated dependencies [48c110e]
- Updated dependencies [87aca93]
- Updated dependencies [376a061]
- Updated dependencies [19e3e6e]
- Updated dependencies [7c7e246]
- Updated dependencies [f35cdc5]
- Updated dependencies [cbedd62]
- Updated dependencies [9ea2bc5]
- Updated dependencies [32d3800]
- Updated dependencies [c2d9098]
- Updated dependencies [a227ed7]
- Updated dependencies [9613396]
- Updated dependencies [e47b342]
- Updated dependencies [4ed7ed4]
- Updated dependencies [ce1f100]
- Updated dependencies [2fa4ca1]
- Updated dependencies [2f47489]
- Updated dependencies [7ef20d0]
- Updated dependencies [f5a2320]
- Updated dependencies [deb538f]
- Updated dependencies [5b89711]
- Updated dependencies [0c8a22f]
- Updated dependencies [763931e]
- Updated dependencies [c88eeda]
- Updated dependencies [de9af8a]
- Updated dependencies [5524f84]
- Updated dependencies [c4df271]
- Updated dependencies [a41ba5c]
- Updated dependencies [307e0fe]
- Updated dependencies [189854c]
- Updated dependencies [5d4de37]
- Updated dependencies [0e3a226]
- Updated dependencies [5602211]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [d1cabaa]
- Updated dependencies [41642b0]
- Updated dependencies [aff9e56]
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9e2caf3]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [65ac468]
- Updated dependencies [ef5e72d]
- Updated dependencies [dac6a08]
- Updated dependencies [313d7be]
- Updated dependencies [5faeac6]
- Updated dependencies [394b7a1]
- Updated dependencies [677b591]
- Updated dependencies [d77d1b7]
- Updated dependencies [5b79a34]
- Updated dependencies [c757854]
- Updated dependencies [e1fa8d5]
- Updated dependencies [402f534]
- Updated dependencies [0045682]
- Updated dependencies [7180ed5]
- Updated dependencies [083c414]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [fc5f126]
- Updated dependencies [adabaa8]
- Updated dependencies [030125b]
- Updated dependencies [605c23f]
- Updated dependencies [67452d1]
- Updated dependencies [9bf4588]
- Updated dependencies [0fc6219]
- Updated dependencies [605e190]
- Updated dependencies [c6c59f1]
- Updated dependencies [b0e78a8]
- Updated dependencies [f31cc8d]
- Updated dependencies [f343dc4]
- Updated dependencies [8269e32]
- Updated dependencies [74f7339]
- Updated dependencies [a6c35a2]
- Updated dependencies [c2f1002]
- Updated dependencies [db48ad5]
- Updated dependencies [8e08bc3]
- Updated dependencies [16adb3c]
- Updated dependencies [f163028]
- Updated dependencies [f07808c]
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [32ff033]
- Updated dependencies [bbd902d]
- Updated dependencies [5ac93d4]
- Updated dependencies [3d5f726]
- Updated dependencies [70a1ce1]
- Updated dependencies [93f267f]
- Updated dependencies [0024abf]
- Updated dependencies [acbf364]
- Updated dependencies [48d5a1c]
- Updated dependencies [3216344]
- Updated dependencies [f5bfac8]
- Updated dependencies [6163393]
- Updated dependencies [688e9df]
- Updated dependencies [8f124a7]
- Updated dependencies [21ca1d5]
- Updated dependencies [03b11e8]
- Updated dependencies [8891f93]
- Updated dependencies [d729a31]
- Updated dependencies [cb8322e]
- Updated dependencies [aa8b847]
- Updated dependencies [7687f7b]
- Updated dependencies [d318b24]
- Updated dependencies [1659072]
- Updated dependencies [810a3a2]
- Updated dependencies [abceb0d]
- Updated dependencies [9981c1d]
- Updated dependencies [d60968c]
- Updated dependencies [0c302a7]
- Updated dependencies [5cfd4d5]
- Updated dependencies [6633337]
- Updated dependencies [f00d8d4]
- Updated dependencies [503be86]
- Updated dependencies [647ec8b]
- Updated dependencies [5f0852f]
- Updated dependencies [cde1975]
- Updated dependencies [20cb232]
- Updated dependencies [e231abb]
- Updated dependencies [0bc685a]
- Updated dependencies [11949fc]
- Updated dependencies [b098b0e]
- Updated dependencies [4d00b13]
- Updated dependencies [a629074]
- Updated dependencies [57bab76]
- Updated dependencies [b90086a]
- Updated dependencies [b95577a]
- Updated dependencies [54f479a]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [f24cb83]
- Updated dependencies [5dbbb92]
- Updated dependencies [69f1dfd]
  - @objectstack/spec@17.0.0-rc.0
  - @objectstack/objectql@17.0.0-rc.0
  - @objectstack/rest@17.0.0-rc.0
  - @objectstack/runtime@17.0.0-rc.0
  - @objectstack/plugin-auth@17.0.0-rc.0
  - @objectstack/plugin-security@17.0.0-rc.0
  - @objectstack/core@17.0.0-rc.0
  - @objectstack/plugin-hono-server@17.0.0-rc.0
  - @objectstack/service-analytics@17.0.0-rc.0
  - @objectstack/service-automation@17.0.0-rc.0
  - @objectstack/service-datasource@17.0.0-rc.0
  - @objectstack/plugin-sharing@17.0.0-rc.0
  - @objectstack/service-settings@17.0.0-rc.0
  - @objectstack/driver-sqlite-wasm@17.0.0-rc.0

## 16.1.0

### Patch Changes

- Updated dependencies [9e45b63]
- Updated dependencies [b20201f]
- Updated dependencies [818e6a3]
  - @objectstack/spec@16.1.0
  - @objectstack/core@16.1.0
  - @objectstack/service-automation@16.1.0
  - @objectstack/rest@16.1.0
  - @objectstack/plugin-hono-server@16.1.0
  - @objectstack/runtime@16.1.0
  - @objectstack/plugin-auth@16.1.0
  - @objectstack/plugin-security@16.1.0
  - @objectstack/plugin-sharing@16.1.0
  - @objectstack/service-settings@16.1.0
  - @objectstack/objectql@16.1.0
  - @objectstack/driver-sqlite-wasm@16.1.0
  - @objectstack/service-analytics@16.1.0
  - @objectstack/service-datasource@16.1.0

## 16.0.0

### Patch Changes

- Updated dependencies [b39c65d]
- Updated dependencies [f972574]
- Updated dependencies [6289ec3]
- Updated dependencies [2f3c641]
- Updated dependencies [e38da5b]
- Updated dependencies [f9b118d]
- Updated dependencies [22013aa]
- Updated dependencies [a9459e6]
- Updated dependencies [3ad3dd5]
- Updated dependencies [8efa395]
- Updated dependencies [3a18b60]
- Updated dependencies [02eafa5]
- Updated dependencies [deb7e7e]
- Updated dependencies [a8aa34c]
- Updated dependencies [e057f42]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [fdc244e]
- Updated dependencies [bfa3c3f]
- Updated dependencies [5e3301d]
- Updated dependencies [dd9f223]
- Updated dependencies [46e876c]
- Updated dependencies [780b4b5]
- Updated dependencies [2ea08ee]
- Updated dependencies [d1d1c40]
- Updated dependencies [616e839]
- Updated dependencies [b320158]
- Updated dependencies [ee0a499]
- Updated dependencies [5f05de2]
- Updated dependencies [021ba4c]
- Updated dependencies [158aa14]
- Updated dependencies [9d897b3]
- Updated dependencies [62a2117]
- Updated dependencies [f8c1b69]
- Updated dependencies [d2723e2]
- Updated dependencies [674457a]
- Updated dependencies [fefcd54]
- Updated dependencies [efbcfe1]
- Updated dependencies [2049b6a]
- Updated dependencies [beaf2de]
- Updated dependencies [1e145eb]
- Updated dependencies [369eb6e]
- Updated dependencies [06ff734]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [290e2f0]
- Updated dependencies [668dd17]
- Updated dependencies [8abf133]
- Updated dependencies [e0859b1]
- Updated dependencies [92f5f19]
- Updated dependencies [a2d6555]
- Updated dependencies [3a6310c]
- Updated dependencies [32899e6]
- Updated dependencies [515f11a]
- Updated dependencies [4174a07]
- Updated dependencies [ce468c8]
- Updated dependencies [04ecd4e]
- Updated dependencies [4d5a892]
- Updated dependencies [16cebeb]
- Updated dependencies [86d30af]
- Updated dependencies [8923843]
- Updated dependencies [a2795f6]
- Updated dependencies [f16b492]
- Updated dependencies [4b6fde8]
- Updated dependencies [2018df9]
- Updated dependencies [fc5a3a2]
- Updated dependencies [8ff9210]
  - @objectstack/runtime@16.0.0
  - @objectstack/spec@16.0.0
  - @objectstack/plugin-security@16.0.0
  - @objectstack/objectql@16.0.0
  - @objectstack/plugin-hono-server@16.0.0
  - @objectstack/service-automation@16.0.0
  - @objectstack/plugin-sharing@16.0.0
  - @objectstack/rest@16.0.0
  - @objectstack/service-analytics@16.0.0
  - @objectstack/plugin-auth@16.0.0
  - @objectstack/core@16.0.0
  - @objectstack/driver-sqlite-wasm@16.0.0
  - @objectstack/service-datasource@16.0.0
  - @objectstack/service-settings@16.0.0

## 16.0.0-rc.1

### Patch Changes

- Updated dependencies [6289ec3]
- Updated dependencies [8efa395]
- Updated dependencies [bfa3c3f]
- Updated dependencies [b320158]
- Updated dependencies [ee0a499]
- Updated dependencies [9d897b3]
- Updated dependencies [62a2117]
- Updated dependencies [f8c1b69]
- Updated dependencies [674457a]
- Updated dependencies [06ff734]
  - @objectstack/spec@16.0.0-rc.1
  - @objectstack/rest@16.0.0-rc.1
  - @objectstack/plugin-hono-server@16.0.0-rc.1
  - @objectstack/service-automation@16.0.0-rc.1
  - @objectstack/runtime@16.0.0-rc.1
  - @objectstack/plugin-security@16.0.0-rc.1
  - @objectstack/plugin-sharing@16.0.0-rc.1
  - @objectstack/objectql@16.0.0-rc.1
  - @objectstack/core@16.0.0-rc.1
  - @objectstack/driver-sqlite-wasm@16.0.0-rc.1
  - @objectstack/plugin-auth@16.0.0-rc.1
  - @objectstack/service-analytics@16.0.0-rc.1
  - @objectstack/service-datasource@16.0.0-rc.1
  - @objectstack/service-settings@16.0.0-rc.1

## 16.0.0-rc.0

### Patch Changes

- Updated dependencies [b39c65d]
- Updated dependencies [f972574]
- Updated dependencies [2f3c641]
- Updated dependencies [e38da5b]
- Updated dependencies [f9b118d]
- Updated dependencies [22013aa]
- Updated dependencies [a9459e6]
- Updated dependencies [3ad3dd5]
- Updated dependencies [3a18b60]
- Updated dependencies [02eafa5]
- Updated dependencies [deb7e7e]
- Updated dependencies [a8aa34c]
- Updated dependencies [e057f42]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [fdc244e]
- Updated dependencies [5e3301d]
- Updated dependencies [dd9f223]
- Updated dependencies [46e876c]
- Updated dependencies [780b4b5]
- Updated dependencies [2ea08ee]
- Updated dependencies [d1d1c40]
- Updated dependencies [616e839]
- Updated dependencies [5f05de2]
- Updated dependencies [021ba4c]
- Updated dependencies [158aa14]
- Updated dependencies [d2723e2]
- Updated dependencies [fefcd54]
- Updated dependencies [efbcfe1]
- Updated dependencies [2049b6a]
- Updated dependencies [beaf2de]
- Updated dependencies [1e145eb]
- Updated dependencies [369eb6e]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [290e2f0]
- Updated dependencies [668dd17]
- Updated dependencies [8abf133]
- Updated dependencies [e0859b1]
- Updated dependencies [92f5f19]
- Updated dependencies [a2d6555]
- Updated dependencies [3a6310c]
- Updated dependencies [32899e6]
- Updated dependencies [515f11a]
- Updated dependencies [4174a07]
- Updated dependencies [ce468c8]
- Updated dependencies [04ecd4e]
- Updated dependencies [4d5a892]
- Updated dependencies [16cebeb]
- Updated dependencies [86d30af]
- Updated dependencies [8923843]
- Updated dependencies [a2795f6]
- Updated dependencies [f16b492]
- Updated dependencies [4b6fde8]
- Updated dependencies [2018df9]
- Updated dependencies [fc5a3a2]
  - @objectstack/runtime@16.0.0-rc.0
  - @objectstack/spec@16.0.0-rc.0
  - @objectstack/plugin-security@16.0.0-rc.0
  - @objectstack/objectql@16.0.0-rc.0
  - @objectstack/plugin-hono-server@16.0.0-rc.0
  - @objectstack/service-automation@16.0.0-rc.0
  - @objectstack/plugin-sharing@16.0.0-rc.0
  - @objectstack/rest@16.0.0-rc.0
  - @objectstack/service-analytics@16.0.0-rc.0
  - @objectstack/plugin-auth@16.0.0-rc.0
  - @objectstack/core@16.0.0-rc.0
  - @objectstack/driver-sqlite-wasm@16.0.0-rc.0
  - @objectstack/service-datasource@16.0.0-rc.0
  - @objectstack/service-settings@16.0.0-rc.0

## 15.1.1

### Patch Changes

- Updated dependencies [9dbb883]
- Updated dependencies [01ba3b3]
  - @objectstack/plugin-auth@15.1.1
  - @objectstack/runtime@15.1.1
  - @objectstack/spec@15.1.1
  - @objectstack/core@15.1.1
  - @objectstack/objectql@15.1.1
  - @objectstack/rest@15.1.1
  - @objectstack/driver-sqlite-wasm@15.1.1
  - @objectstack/plugin-hono-server@15.1.1
  - @objectstack/plugin-security@15.1.1
  - @objectstack/plugin-sharing@15.1.1
  - @objectstack/service-analytics@15.1.1
  - @objectstack/service-automation@15.1.1
  - @objectstack/service-datasource@15.1.1
  - @objectstack/service-settings@15.1.1

## 15.1.0

### Minor Changes

- f531a26: feat(attachments): sys_file orphan lifecycle + parent-derived attachment access (#2755)

  **Orphan lifecycle (ADR-0057).** Deleting a `sys_attachment` join row used to
  orphan the backing `sys_file` row and its storage bytes forever. `sys_file`
  now declares a lifecycle (`ttl 30d` on a new `deleted_at` tombstone for
  orphans; `retention 7d onlyWhen status=pending` for abandoned uploads), the
  storage plugin's new hooks tombstone a file when its LAST join row is deleted
  (attachments scope only — `Field.file`/`Field.image`/avatar scopes are never
  touched) and un-tombstone on re-attach, and a new LifecycleService **reap
  guard** seam (`registerReapGuard`) re-verifies zero references at sweep time
  and deletes the storage bytes before confirming each row reap. A guarded
  object is never blind-deleted; an erroring guard fails safe (rows retained).

  **Attachment access (ADR-0049, Salesforce parent-derived semantics).**
  `sys_attachment` create now requires caller READ visibility of the parent
  record (403 `ATTACHMENT_PARENT_ACCESS`) and server-stamps `uploaded_by` from
  the session (client value ignored); delete requires uploader-or-parent-editor
  (403 `ATTACHMENT_DELETE_DENIED`). The storage upload routes require an
  authenticated session when an auth service is wired (401 `AUTH_REQUIRED`;
  bare kernels stay open) and stamp `owner_id` on new files.

  **REMOVED — `sys_attachment.share_type` / `sys_attachment.visibility`.**
  Both fields were modeled in v1 with zero runtime consumers (ADR-0049
  parsed-but-unenforced). There is no replacement key: attachment access is
  derived from the parent record by the hooks above. Writers of these fields
  should simply stop sending them (unknown-field validation will reject them);
  existing DB columns are left as unmanaged leftovers, no migration needed.

  `@objectstack/verify` gains `BootOptions.extraPlugins` for booting optional
  service pairs (e.g. storage + audit) in dogfood fixtures.

### Patch Changes

- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [3fe9df1]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [4109153]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [627f225]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [d75c7ac]
- Updated dependencies [f531a26]
  - @objectstack/spec@15.1.0
  - @objectstack/runtime@15.1.0
  - @objectstack/objectql@15.1.0
  - @objectstack/rest@15.1.0
  - @objectstack/plugin-hono-server@15.1.0
  - @objectstack/service-automation@15.1.0
  - @objectstack/core@15.1.0
  - @objectstack/plugin-security@15.1.0
  - @objectstack/plugin-sharing@15.1.0
  - @objectstack/plugin-auth@15.1.0
  - @objectstack/driver-sqlite-wasm@15.1.0
  - @objectstack/service-analytics@15.1.0
  - @objectstack/service-datasource@15.1.0
  - @objectstack/service-settings@15.1.0

## 15.0.0

### Patch Changes

- Updated dependencies [28b7c28]
- Updated dependencies [0fcef9b]
- Updated dependencies [13749ec]
- Updated dependencies [ca2b2f6]
- Updated dependencies [2ae78c6]
- Updated dependencies [5febe3f]
- Updated dependencies [e62c233]
- Updated dependencies [ed61c9b]
- Updated dependencies [698454e]
- Updated dependencies [29a4c90]
- Updated dependencies [ef70521]
- Updated dependencies [a581a65]
- Updated dependencies [31d04d4]
- Updated dependencies [5774a75]
  - @objectstack/spec@15.0.0
  - @objectstack/plugin-security@15.0.0
  - @objectstack/core@15.0.0
  - @objectstack/runtime@15.0.0
  - @objectstack/rest@15.0.0
  - @objectstack/objectql@15.0.0
  - @objectstack/plugin-auth@15.0.0
  - @objectstack/plugin-sharing@15.0.0
  - @objectstack/service-settings@15.0.0
  - @objectstack/driver-sqlite-wasm@15.0.0
  - @objectstack/plugin-hono-server@15.0.0
  - @objectstack/service-analytics@15.0.0
  - @objectstack/service-automation@15.0.0
  - @objectstack/service-datasource@15.0.0

## 14.8.0

### Patch Changes

- Updated dependencies [16b4bf6]
- Updated dependencies [16b4bf6]
- Updated dependencies [10e8983]
- Updated dependencies [a199626]
- Updated dependencies [607aaf4]
- Updated dependencies [e46169c]
- Updated dependencies [f0acf25]
- Updated dependencies [712328a]
- Updated dependencies [1dede32]
- Updated dependencies [bb71321]
- Updated dependencies [a199626]
  - @objectstack/spec@14.8.0
  - @objectstack/service-automation@14.8.0
  - @objectstack/plugin-security@14.8.0
  - @objectstack/rest@14.8.0
  - @objectstack/driver-sqlite-wasm@14.8.0
  - @objectstack/core@14.8.0
  - @objectstack/objectql@14.8.0
  - @objectstack/plugin-auth@14.8.0
  - @objectstack/plugin-hono-server@14.8.0
  - @objectstack/plugin-sharing@14.8.0
  - @objectstack/runtime@14.8.0
  - @objectstack/service-analytics@14.8.0
  - @objectstack/service-datasource@14.8.0
  - @objectstack/service-settings@14.8.0

## 14.7.0

### Patch Changes

- Updated dependencies [d6a72eb]
- Updated dependencies [da5e686]
- Updated dependencies [824a395]
  - @objectstack/spec@14.7.0
  - @objectstack/plugin-sharing@14.7.0
  - @objectstack/plugin-auth@14.7.0
  - @objectstack/plugin-security@14.7.0
  - @objectstack/core@14.7.0
  - @objectstack/objectql@14.7.0
  - @objectstack/driver-sqlite-wasm@14.7.0
  - @objectstack/plugin-hono-server@14.7.0
  - @objectstack/rest@14.7.0
  - @objectstack/runtime@14.7.0
  - @objectstack/service-analytics@14.7.0
  - @objectstack/service-automation@14.7.0
  - @objectstack/service-datasource@14.7.0
  - @objectstack/service-settings@14.7.0

## 14.6.0

### Patch Changes

- Updated dependencies [609cb13]
- Updated dependencies [160d565]
- Updated dependencies [e4cf774]
- Updated dependencies [ce6d151]
- Updated dependencies [8f4a261]
- Updated dependencies [6e2b8ae]
  - @objectstack/spec@14.6.0
  - @objectstack/plugin-auth@14.6.0
  - @objectstack/objectql@14.6.0
  - @objectstack/plugin-security@14.6.0
  - @objectstack/core@14.6.0
  - @objectstack/driver-sqlite-wasm@14.6.0
  - @objectstack/plugin-hono-server@14.6.0
  - @objectstack/plugin-sharing@14.6.0
  - @objectstack/rest@14.6.0
  - @objectstack/runtime@14.6.0
  - @objectstack/service-analytics@14.6.0
  - @objectstack/service-automation@14.6.0
  - @objectstack/service-datasource@14.6.0
  - @objectstack/service-settings@14.6.0

## 14.5.0

### Patch Changes

- Updated dependencies [526805e]
- Updated dependencies [5f43f88]
- Updated dependencies [261aff5]
- Updated dependencies [f70eb2c]
- Updated dependencies [d79ca07]
- Updated dependencies [a348394]
- Updated dependencies [4d9dd7b]
- Updated dependencies [5bced2f]
- Updated dependencies [3fd87b2]
- Updated dependencies [33ebd34]
- Updated dependencies [6da03ee]
- Updated dependencies [e2c05d6]
- Updated dependencies [c044f08]
- Updated dependencies [01274eb]
  - @objectstack/spec@14.5.0
  - @objectstack/service-automation@14.5.0
  - @objectstack/runtime@14.5.0
  - @objectstack/plugin-security@14.5.0
  - @objectstack/plugin-sharing@14.5.0
  - @objectstack/plugin-auth@14.5.0
  - @objectstack/rest@14.5.0
  - @objectstack/objectql@14.5.0
  - @objectstack/plugin-hono-server@14.5.0
  - @objectstack/service-settings@14.5.0
  - @objectstack/core@14.5.0
  - @objectstack/driver-sqlite-wasm@14.5.0
  - @objectstack/service-analytics@14.5.0
  - @objectstack/service-datasource@14.5.0

## 14.4.0

### Patch Changes

- Updated dependencies [7953832]
- Updated dependencies [82e745e]
- Updated dependencies [f3035bd]
- Updated dependencies [82c0d94]
- Updated dependencies [9887465]
- Updated dependencies [7449476]
  - @objectstack/spec@14.4.0
  - @objectstack/objectql@14.4.0
  - @objectstack/driver-sqlite-wasm@14.4.0
  - @objectstack/service-automation@14.4.0
  - @objectstack/core@14.4.0
  - @objectstack/plugin-security@14.4.0
  - @objectstack/plugin-sharing@14.4.0
  - @objectstack/plugin-auth@14.4.0
  - @objectstack/plugin-hono-server@14.4.0
  - @objectstack/rest@14.4.0
  - @objectstack/runtime@14.4.0
  - @objectstack/service-analytics@14.4.0
  - @objectstack/service-datasource@14.4.0
  - @objectstack/service-settings@14.4.0

## 14.3.0

### Patch Changes

- Updated dependencies [2a71f48]
- Updated dependencies [02f6af4]
- Updated dependencies [8f0b9df]
- Updated dependencies [ff648ad]
- Updated dependencies [c1064f1]
- Updated dependencies [bea4b92]
  - @objectstack/plugin-auth@14.3.0
  - @objectstack/rest@14.3.0
  - @objectstack/spec@14.3.0
  - @objectstack/plugin-security@14.3.0
  - @objectstack/objectql@14.3.0
  - @objectstack/service-settings@14.3.0
  - @objectstack/runtime@14.3.0
  - @objectstack/plugin-sharing@14.3.0
  - @objectstack/core@14.3.0
  - @objectstack/driver-sqlite-wasm@14.3.0
  - @objectstack/plugin-hono-server@14.3.0
  - @objectstack/service-analytics@14.3.0
  - @objectstack/service-automation@14.3.0
  - @objectstack/service-datasource@14.3.0

## 14.2.0

### Patch Changes

- Updated dependencies [ac8f029]
- Updated dependencies [4ab9958]
  - @objectstack/plugin-hono-server@14.2.0
  - @objectstack/plugin-security@14.2.0
  - @objectstack/spec@14.2.0
  - @objectstack/runtime@14.2.0
  - @objectstack/service-datasource@14.2.0
  - @objectstack/core@14.2.0
  - @objectstack/objectql@14.2.0
  - @objectstack/driver-sqlite-wasm@14.2.0
  - @objectstack/plugin-auth@14.2.0
  - @objectstack/plugin-sharing@14.2.0
  - @objectstack/rest@14.2.0
  - @objectstack/service-analytics@14.2.0
  - @objectstack/service-automation@14.2.0
  - @objectstack/service-settings@14.2.0

## 14.1.0

### Patch Changes

- Updated dependencies [5a8465f]
- Updated dependencies [7f8620b]
- Updated dependencies [82ba3a6]
  - @objectstack/spec@14.1.0
  - @objectstack/core@14.1.0
  - @objectstack/objectql@14.1.0
  - @objectstack/driver-sqlite-wasm@14.1.0
  - @objectstack/plugin-auth@14.1.0
  - @objectstack/plugin-hono-server@14.1.0
  - @objectstack/plugin-security@14.1.0
  - @objectstack/plugin-sharing@14.1.0
  - @objectstack/rest@14.1.0
  - @objectstack/runtime@14.1.0
  - @objectstack/service-analytics@14.1.0
  - @objectstack/service-automation@14.1.0
  - @objectstack/service-datasource@14.1.0
  - @objectstack/service-settings@14.1.0

## 14.0.0

### Patch Changes

- Updated dependencies [57b8fe0]
- Updated dependencies [0a8e685]
- Updated dependencies [afa8115]
- Updated dependencies [80f12ca]
- Updated dependencies [e2fa074]
- Updated dependencies [ac08698]
- Updated dependencies [23c8668]
- Updated dependencies [29f017d]
- Updated dependencies [bc26360]
- Updated dependencies [afa8115]
- Updated dependencies [216fa9a]
- Updated dependencies [6c22b12]
- Updated dependencies [d0531c4]
- Updated dependencies [cff5aac]
- Updated dependencies [bd39dc5]
- Updated dependencies [1056c5f]
  - @objectstack/runtime@14.0.0
  - @objectstack/spec@14.0.0
  - @objectstack/plugin-sharing@14.0.0
  - @objectstack/plugin-security@14.0.0
  - @objectstack/rest@14.0.0
  - @objectstack/objectql@14.0.0
  - @objectstack/core@14.0.0
  - @objectstack/driver-sqlite-wasm@14.0.0
  - @objectstack/plugin-auth@14.0.0
  - @objectstack/plugin-hono-server@14.0.0
  - @objectstack/service-analytics@14.0.0
  - @objectstack/service-automation@14.0.0
  - @objectstack/service-datasource@14.0.0
  - @objectstack/service-settings@14.0.0

## 13.0.0

### Patch Changes

- Updated dependencies [6d83431]
- Updated dependencies [01917c2]
- Updated dependencies [b271691]
- Updated dependencies [a5a1e41]
- Updated dependencies [466adf6]
- Updated dependencies [799b285]
- Updated dependencies [b1081b8]
- Updated dependencies [57b89b4]
- Updated dependencies [5be00c3]
- Updated dependencies [466adf6]
- Updated dependencies [a1766fe]
- Updated dependencies [2bee609]
- Updated dependencies [fc7e7f7]
  - @objectstack/spec@13.0.0
  - @objectstack/core@13.0.0
  - @objectstack/runtime@13.0.0
  - @objectstack/objectql@13.0.0
  - @objectstack/rest@13.0.0
  - @objectstack/plugin-security@13.0.0
  - @objectstack/plugin-sharing@13.0.0
  - @objectstack/plugin-auth@13.0.0
  - @objectstack/service-automation@13.0.0
  - @objectstack/plugin-hono-server@13.0.0
  - @objectstack/driver-sqlite-wasm@13.0.0
  - @objectstack/service-analytics@13.0.0
  - @objectstack/service-datasource@13.0.0
  - @objectstack/service-settings@13.0.0

## 12.6.0

### Minor Changes

- 3fd3576: Add `checkReadCoercion` — a reusable, driver-agnostic read-coercion conformance
  helper (a stored value must read back as its declared type: boolean as boolean,
  json as object, integer as number). Mirrors `checkLedger`: returns a list of
  problems (empty = conformant) with no test-runner dependency, so any driver —
  including out-of-tree ones like cloud's driver-turso — can run the identical
  contract against itself. This is the invariant behind the case_escalation
  `1 != true` incident.

### Patch Changes

- Updated dependencies [6cebf22]
- Updated dependencies [c4fd39f]
- Updated dependencies [0adcc1c]
- Updated dependencies [b5a87eb]
- Updated dependencies [21420d9]
  - @objectstack/spec@12.6.0
  - @objectstack/service-settings@12.6.0
  - @objectstack/service-automation@12.6.0
  - @objectstack/runtime@12.6.0
  - @objectstack/core@12.6.0
  - @objectstack/rest@12.6.0
  - @objectstack/objectql@12.6.0
  - @objectstack/driver-sqlite-wasm@12.6.0
  - @objectstack/plugin-auth@12.6.0
  - @objectstack/plugin-hono-server@12.6.0
  - @objectstack/plugin-org-scoping@12.6.0
  - @objectstack/plugin-security@12.6.0
  - @objectstack/plugin-sharing@12.6.0
  - @objectstack/service-analytics@12.6.0
  - @objectstack/service-datasource@12.6.0

## 12.5.0

### Patch Changes

- Updated dependencies [8b3d363]
  - @objectstack/spec@12.5.0
  - @objectstack/objectql@12.5.0
  - @objectstack/service-automation@12.5.0
  - @objectstack/core@12.5.0
  - @objectstack/driver-sqlite-wasm@12.5.0
  - @objectstack/plugin-auth@12.5.0
  - @objectstack/plugin-hono-server@12.5.0
  - @objectstack/plugin-org-scoping@12.5.0
  - @objectstack/plugin-security@12.5.0
  - @objectstack/plugin-sharing@12.5.0
  - @objectstack/rest@12.5.0
  - @objectstack/runtime@12.5.0
  - @objectstack/service-analytics@12.5.0
  - @objectstack/service-datasource@12.5.0
  - @objectstack/service-settings@12.5.0

## 12.4.0

### Patch Changes

- Updated dependencies [60dc3ba]
- Updated dependencies [1dd5dfd]
  - @objectstack/spec@12.4.0
  - @objectstack/objectql@12.4.0
  - @objectstack/runtime@12.4.0
  - @objectstack/core@12.4.0
  - @objectstack/driver-sqlite-wasm@12.4.0
  - @objectstack/plugin-auth@12.4.0
  - @objectstack/plugin-hono-server@12.4.0
  - @objectstack/plugin-org-scoping@12.4.0
  - @objectstack/plugin-security@12.4.0
  - @objectstack/plugin-sharing@12.4.0
  - @objectstack/rest@12.4.0
  - @objectstack/service-analytics@12.4.0
  - @objectstack/service-automation@12.4.0
  - @objectstack/service-datasource@12.4.0
  - @objectstack/service-settings@12.4.0

## 12.3.0

### Patch Changes

- Updated dependencies [5a0da03]
- Updated dependencies [e7eceec]
  - @objectstack/objectql@12.3.0
  - @objectstack/spec@12.3.0
  - @objectstack/plugin-sharing@12.3.0
  - @objectstack/rest@12.3.0
  - @objectstack/runtime@12.3.0
  - @objectstack/core@12.3.0
  - @objectstack/driver-sqlite-wasm@12.3.0
  - @objectstack/plugin-auth@12.3.0
  - @objectstack/plugin-hono-server@12.3.0
  - @objectstack/plugin-org-scoping@12.3.0
  - @objectstack/plugin-security@12.3.0
  - @objectstack/service-analytics@12.3.0
  - @objectstack/service-automation@12.3.0
  - @objectstack/service-datasource@12.3.0
  - @objectstack/service-settings@12.3.0

## 12.2.0

### Patch Changes

- Updated dependencies [fce8ff4]
- Updated dependencies [3962023]
- Updated dependencies [2bb193d]
- Updated dependencies [0426d27]
- Updated dependencies [da807f7]
- Updated dependencies [4f5b791]
  - @objectstack/rest@12.2.0
  - @objectstack/spec@12.2.0
  - @objectstack/plugin-security@12.2.0
  - @objectstack/objectql@12.2.0
  - @objectstack/runtime@12.2.0
  - @objectstack/core@12.2.0
  - @objectstack/plugin-sharing@12.2.0
  - @objectstack/driver-sqlite-wasm@12.2.0
  - @objectstack/plugin-auth@12.2.0
  - @objectstack/plugin-hono-server@12.2.0
  - @objectstack/plugin-org-scoping@12.2.0
  - @objectstack/service-analytics@12.2.0
  - @objectstack/service-automation@12.2.0
  - @objectstack/service-datasource@12.2.0
  - @objectstack/service-settings@12.2.0

## 12.1.0

### Patch Changes

- Updated dependencies [8bcd994]
- Updated dependencies [497bda8]
- Updated dependencies [93e6d02]
  - @objectstack/service-automation@12.1.0
  - @objectstack/runtime@12.1.0
  - @objectstack/spec@12.1.0
  - @objectstack/core@12.1.0
  - @objectstack/objectql@12.1.0
  - @objectstack/driver-sqlite-wasm@12.1.0
  - @objectstack/plugin-auth@12.1.0
  - @objectstack/plugin-hono-server@12.1.0
  - @objectstack/plugin-org-scoping@12.1.0
  - @objectstack/plugin-security@12.1.0
  - @objectstack/plugin-sharing@12.1.0
  - @objectstack/rest@12.1.0
  - @objectstack/service-analytics@12.1.0
  - @objectstack/service-datasource@12.1.0
  - @objectstack/service-settings@12.1.0

## 12.0.0

### Patch Changes

- 7c09621: feat(security)!: `api.requireAuth` now defaults to `true` — anonymous access to the data API is denied by default (ADR-0056 D2 flip)

  **BREAKING.** The global `requireAuth` default flipped FROM `false` TO `true`
  (`RestApiConfigSchema.requireAuth` in `@objectstack/spec`, mirrored by
  `RestServer.normalizeConfig` in `@objectstack/rest`). Anonymous requests to
  the `/data/*` CRUD + batch endpoints are now rejected with HTTP 401 unless the
  deployment explicitly opts out. (Scope note: this gate covers the REST
  `/data/*` surface — the metadata read/write endpoints and the dispatcher
  GraphQL route have their own pre-existing anonymous posture, tracked
  separately; this flip does not change them.)

  **Migration (one line):** a deployment that intentionally serves data publicly
  (demo / playground / kiosk) sets the flag on the stack config — now a declared
  `ObjectStackDefinitionSchema.api` field, so it survives `defineStack` strict
  parsing (previously an undeclared top-level `api` key was silently stripped):

  ```ts
  export default defineStack({
    // …
    api: { requireAuth: false },
  });
  ```

  The REST plugin logs a boot warning for the explicit opt-out so a fail-open
  posture is always visible. A misplaced `api.requireAuth` at the plugin level
  (one nesting short) is now also called out with a boot warning instead of
  being silently ignored.

  **What keeps working with no action:**

  - **Share links** — validate their token, then read under a system context.
  - **Public forms** — self-authorizing via the declaration-derived
    `publicFormGrant` (create + read-back on the declared target object only);
    no `guest_portal` profile needed.
  - **Control plane** — `/auth`, `/health`, `/discovery` are exempt.
  - **`objectstack serve` with an auth-less stack** — the CLI passes an explicit
    `requireAuth: false` for stacks whose tier set has no `auth` (nothing could
    authenticate against them), with the boot warning.

- Updated dependencies [a8df396]
- Updated dependencies [e695fe0]
- Updated dependencies [07f055c]
- Updated dependencies [1b1b34e]
- Updated dependencies [9796e7c]
- Updated dependencies [f84f8d5]
- Updated dependencies [9693a36]
- Updated dependencies [ffafb30]
- Updated dependencies [7c09621]
- Updated dependencies [2d567cb]
- Updated dependencies [e3498fb]
- Updated dependencies [24b62ee]
- Updated dependencies [7709db4]
- Updated dependencies [48ad533]
- Updated dependencies [2082109]
- Updated dependencies [7c09621]
- Updated dependencies [c2fdbf9]
- Updated dependencies [9860de4]
- Updated dependencies [069c205]
  - @objectstack/spec@12.0.0
  - @objectstack/plugin-auth@12.0.0
  - @objectstack/plugin-security@12.0.0
  - @objectstack/service-automation@12.0.0
  - @objectstack/runtime@12.0.0
  - @objectstack/objectql@12.0.0
  - @objectstack/rest@12.0.0
  - @objectstack/core@12.0.0
  - @objectstack/driver-sqlite-wasm@12.0.0
  - @objectstack/plugin-hono-server@12.0.0
  - @objectstack/plugin-org-scoping@12.0.0
  - @objectstack/plugin-sharing@12.0.0
  - @objectstack/service-analytics@12.0.0
  - @objectstack/service-datasource@12.0.0
  - @objectstack/service-settings@12.0.0

## 11.10.0

### Patch Changes

- Updated dependencies [6a9397e]
- Updated dependencies [c0efe5d]
  - @objectstack/spec@11.10.0
  - @objectstack/plugin-security@11.10.0
  - @objectstack/plugin-sharing@11.10.0
  - @objectstack/service-automation@11.10.0
  - @objectstack/core@11.10.0
  - @objectstack/objectql@11.10.0
  - @objectstack/driver-sqlite-wasm@11.10.0
  - @objectstack/plugin-auth@11.10.0
  - @objectstack/plugin-hono-server@11.10.0
  - @objectstack/plugin-org-scoping@11.10.0
  - @objectstack/rest@11.10.0
  - @objectstack/runtime@11.10.0
  - @objectstack/service-analytics@11.10.0
  - @objectstack/service-datasource@11.10.0
  - @objectstack/service-settings@11.10.0

## 11.9.0

### Patch Changes

- Updated dependencies [852bc8e]
- Updated dependencies [d3595d9]
  - @objectstack/runtime@11.9.0
  - @objectstack/spec@11.9.0
  - @objectstack/core@11.9.0
  - @objectstack/objectql@11.9.0
  - @objectstack/driver-sqlite-wasm@11.9.0
  - @objectstack/plugin-auth@11.9.0
  - @objectstack/plugin-hono-server@11.9.0
  - @objectstack/plugin-org-scoping@11.9.0
  - @objectstack/plugin-security@11.9.0
  - @objectstack/plugin-sharing@11.9.0
  - @objectstack/rest@11.9.0
  - @objectstack/service-analytics@11.9.0
  - @objectstack/service-automation@11.9.0
  - @objectstack/service-datasource@11.9.0
  - @objectstack/service-settings@11.9.0

## 11.8.0

### Patch Changes

- @objectstack/plugin-auth@11.8.0
- @objectstack/plugin-org-scoping@11.8.0
- @objectstack/plugin-security@11.8.0
- @objectstack/plugin-sharing@11.8.0
- @objectstack/rest@11.8.0
- @objectstack/service-settings@11.8.0
- @objectstack/runtime@11.8.0
- @objectstack/spec@11.8.0
- @objectstack/core@11.8.0
- @objectstack/objectql@11.8.0
- @objectstack/driver-sqlite-wasm@11.8.0
- @objectstack/plugin-hono-server@11.8.0
- @objectstack/service-analytics@11.8.0
- @objectstack/service-automation@11.8.0
- @objectstack/service-datasource@11.8.0

## 11.7.0

### Patch Changes

- Updated dependencies [5178906]
  - @objectstack/spec@11.7.0
  - @objectstack/core@11.7.0
  - @objectstack/objectql@11.7.0
  - @objectstack/driver-sqlite-wasm@11.7.0
  - @objectstack/plugin-auth@11.7.0
  - @objectstack/plugin-hono-server@11.7.0
  - @objectstack/plugin-org-scoping@11.7.0
  - @objectstack/plugin-security@11.7.0
  - @objectstack/plugin-sharing@11.7.0
  - @objectstack/rest@11.7.0
  - @objectstack/runtime@11.7.0
  - @objectstack/service-analytics@11.7.0
  - @objectstack/service-automation@11.7.0
  - @objectstack/service-datasource@11.7.0
  - @objectstack/service-settings@11.7.0

## 11.6.0

### Patch Changes

- @objectstack/spec@11.6.0
- @objectstack/core@11.6.0
- @objectstack/objectql@11.6.0
- @objectstack/runtime@11.6.0
- @objectstack/rest@11.6.0
- @objectstack/driver-sqlite-wasm@11.6.0
- @objectstack/plugin-auth@11.6.0
- @objectstack/plugin-hono-server@11.6.0
- @objectstack/plugin-org-scoping@11.6.0
- @objectstack/plugin-security@11.6.0
- @objectstack/plugin-sharing@11.6.0
- @objectstack/service-analytics@11.6.0
- @objectstack/service-automation@11.6.0
- @objectstack/service-datasource@11.6.0
- @objectstack/service-settings@11.6.0

## 11.5.0

### Patch Changes

- Updated dependencies [6ee4f04]
- Updated dependencies [c1e3a65]
  - @objectstack/spec@11.5.0
  - @objectstack/core@11.5.0
  - @objectstack/objectql@11.5.0
  - @objectstack/driver-sqlite-wasm@11.5.0
  - @objectstack/plugin-auth@11.5.0
  - @objectstack/plugin-hono-server@11.5.0
  - @objectstack/plugin-org-scoping@11.5.0
  - @objectstack/plugin-security@11.5.0
  - @objectstack/plugin-sharing@11.5.0
  - @objectstack/rest@11.5.0
  - @objectstack/runtime@11.5.0
  - @objectstack/service-analytics@11.5.0
  - @objectstack/service-automation@11.5.0
  - @objectstack/service-datasource@11.5.0
  - @objectstack/service-settings@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [5821c51]
- Updated dependencies [a0fce3f]
  - @objectstack/spec@11.4.0
  - @objectstack/core@11.4.0
  - @objectstack/objectql@11.4.0
  - @objectstack/driver-sqlite-wasm@11.4.0
  - @objectstack/plugin-auth@11.4.0
  - @objectstack/plugin-hono-server@11.4.0
  - @objectstack/plugin-org-scoping@11.4.0
  - @objectstack/plugin-security@11.4.0
  - @objectstack/plugin-sharing@11.4.0
  - @objectstack/rest@11.4.0
  - @objectstack/runtime@11.4.0
  - @objectstack/service-analytics@11.4.0
  - @objectstack/service-automation@11.4.0
  - @objectstack/service-datasource@11.4.0
  - @objectstack/service-settings@11.4.0

## 11.3.0

### Patch Changes

- Updated dependencies [58e8e31]
- Updated dependencies [b4a5df0]
- Updated dependencies [59576d0]
  - @objectstack/spec@11.3.0
  - @objectstack/plugin-auth@11.3.0
  - @objectstack/core@11.3.0
  - @objectstack/objectql@11.3.0
  - @objectstack/driver-sqlite-wasm@11.3.0
  - @objectstack/plugin-hono-server@11.3.0
  - @objectstack/plugin-org-scoping@11.3.0
  - @objectstack/plugin-security@11.3.0
  - @objectstack/plugin-sharing@11.3.0
  - @objectstack/rest@11.3.0
  - @objectstack/runtime@11.3.0
  - @objectstack/service-analytics@11.3.0
  - @objectstack/service-automation@11.3.0
  - @objectstack/service-datasource@11.3.0
  - @objectstack/service-settings@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [d0f4b13]
- Updated dependencies [302bdab]
  - @objectstack/spec@11.2.0
  - @objectstack/core@11.2.0
  - @objectstack/objectql@11.2.0
  - @objectstack/driver-sqlite-wasm@11.2.0
  - @objectstack/plugin-auth@11.2.0
  - @objectstack/plugin-hono-server@11.2.0
  - @objectstack/plugin-org-scoping@11.2.0
  - @objectstack/plugin-security@11.2.0
  - @objectstack/plugin-sharing@11.2.0
  - @objectstack/rest@11.2.0
  - @objectstack/runtime@11.2.0
  - @objectstack/service-analytics@11.2.0
  - @objectstack/service-automation@11.2.0
  - @objectstack/service-datasource@11.2.0
  - @objectstack/service-settings@11.2.0

## 11.1.0

### Patch Changes

- Updated dependencies [574e7a3]
- Updated dependencies [cbc8c02]
- Updated dependencies [18f9713]
- Updated dependencies [7cf81a7]
- Updated dependencies [d7a88df]
- Updated dependencies [4f8f108]
- Updated dependencies [ce0b4f6]
- Updated dependencies [90bce88]
- Updated dependencies [3209ec6]
- Updated dependencies [8c84c97]
- Updated dependencies [e011d42]
- Updated dependencies [6e5bdd5]
- Updated dependencies [13dbcf2]
- Updated dependencies [9ccfcd6]
- Updated dependencies [dc2990f]
- Updated dependencies [ecf193f]
- Updated dependencies [51bec81]
- Updated dependencies [3e593a7]
- Updated dependencies [fdb41c0]
- Updated dependencies [63d5403]
- Updated dependencies [7087cfe]
- Updated dependencies [69ae136]
  - @objectstack/plugin-security@11.1.0
  - @objectstack/plugin-auth@11.1.0
  - @objectstack/core@11.1.0
  - @objectstack/service-settings@11.1.0
  - @objectstack/rest@11.1.0
  - @objectstack/runtime@11.1.0
  - @objectstack/objectql@11.1.0
  - @objectstack/plugin-hono-server@11.1.0
  - @objectstack/spec@11.1.0
  - @objectstack/plugin-org-scoping@11.1.0
  - @objectstack/plugin-sharing@11.1.0
  - @objectstack/driver-sqlite-wasm@11.1.0
  - @objectstack/service-analytics@11.1.0
  - @objectstack/service-automation@11.1.0
  - @objectstack/service-datasource@11.1.0

## 11.0.0

### Patch Changes

- Updated dependencies [caa3ef4]
- Updated dependencies [22b32c1]
- Updated dependencies [4d99a5c]
- Updated dependencies [21b3208]
- Updated dependencies [9b5bf3d]
- Updated dependencies [cb5b393]
- Updated dependencies [ab5718a]
- Updated dependencies [61d441f]
- Updated dependencies [c224e18]
- Updated dependencies [d616e1d]
- Updated dependencies [910a8f0]
- Updated dependencies [1e8a813]
- Updated dependencies [4845c12]
- Updated dependencies [c1a754a]
- Updated dependencies [6fbe91f]
- Updated dependencies [715d667]
- Updated dependencies [715d667]
- Updated dependencies [5eef4cf]
- Updated dependencies [4b5ec6e]
- Updated dependencies [b6a4972]
- Updated dependencies [72759e1]
- Updated dependencies [6c4fbd9]
- Updated dependencies [ef3ed67]
- Updated dependencies [359c0aa]
- Updated dependencies [cd51229]
- Updated dependencies [7697a0e]
- Updated dependencies [e7e04f1]
- Updated dependencies [cfd5ac4]
- Updated dependencies [2be5c1f]
- Updated dependencies [9a810f8]
- Updated dependencies [ad143ce]
- Updated dependencies [5c4a8c8]
- Updated dependencies [3afaeed]
- Updated dependencies [a619a3a]
- Updated dependencies [8801c02]
- Updated dependencies [3d04e06]
- Updated dependencies [4a84c98]
- Updated dependencies [c715d25]
- Updated dependencies [aa33b02]
- Updated dependencies [d980f0d]
- Updated dependencies [a658523]
- Updated dependencies [82ff91c]
- Updated dependencies [638f472]
  - @objectstack/plugin-auth@11.0.0
  - @objectstack/objectql@11.0.0
  - @objectstack/runtime@11.0.0
  - @objectstack/service-settings@11.0.0
  - @objectstack/spec@11.0.0
  - @objectstack/service-analytics@11.0.0
  - @objectstack/service-automation@11.0.0
  - @objectstack/rest@11.0.0
  - @objectstack/core@11.0.0
  - @objectstack/plugin-sharing@11.0.0
  - @objectstack/plugin-org-scoping@11.0.0
  - @objectstack/plugin-security@11.0.0
  - @objectstack/driver-sqlite-wasm@11.0.0
  - @objectstack/plugin-hono-server@11.0.0
  - @objectstack/service-datasource@11.0.0

## 10.3.0

### Patch Changes

- Updated dependencies [f73d40a]
- Updated dependencies [211425e]
- Updated dependencies [c121d73]
- Updated dependencies [8cf4f7c]
- Updated dependencies [f2063f3]
  - @objectstack/service-analytics@10.3.0
  - @objectstack/objectql@10.3.0
  - @objectstack/service-settings@10.3.0
  - @objectstack/runtime@10.3.0
  - @objectstack/service-datasource@10.3.0
  - @objectstack/driver-sqlite-wasm@10.3.0
  - @objectstack/plugin-sharing@10.3.0
  - @objectstack/spec@10.3.0
  - @objectstack/core@10.3.0
  - @objectstack/rest@10.3.0
  - @objectstack/plugin-auth@10.3.0
  - @objectstack/plugin-hono-server@10.3.0
  - @objectstack/plugin-org-scoping@10.3.0
  - @objectstack/plugin-security@10.3.0
  - @objectstack/service-automation@10.3.0

## 10.2.0

### Patch Changes

- Updated dependencies [b496498]
  - @objectstack/spec@10.2.0
  - @objectstack/core@10.2.0
  - @objectstack/objectql@10.2.0
  - @objectstack/driver-sqlite-wasm@10.2.0
  - @objectstack/plugin-auth@10.2.0
  - @objectstack/plugin-hono-server@10.2.0
  - @objectstack/plugin-org-scoping@10.2.0
  - @objectstack/plugin-security@10.2.0
  - @objectstack/plugin-sharing@10.2.0
  - @objectstack/rest@10.2.0
  - @objectstack/runtime@10.2.0
  - @objectstack/service-analytics@10.2.0
  - @objectstack/service-automation@10.2.0
  - @objectstack/service-datasource@10.2.0
  - @objectstack/service-settings@10.2.0

## 10.1.0

### Minor Changes

- 49da36e: feat(datasource): reject field.columnName on external objects + drop showcase onEnable bridge (ADR-0062 Phase 4, D7/D8)

  **D7 — reconcile column mapping.** `os compile`/`build` (`validateStackExpressions`)
  now rejects `field.columnName` on a federated (external) object with a corrective
  message: the driver's query pipeline ignores `field.columnName` for external
  objects, so `external.columnMap` is the single authoritative mechanism. Managed
  objects are untouched.

  **D8 — drop the canonical example's driver bridge.** `examples/app-showcase`
  declares its external datasource with **no** `onEnable` driver registration — the
  declared datasource auto-connects at boot (ADR-0062 D1). `onEnable` now only
  provisions the "remote" fixture tables. To cover this end-to-end, the
  `@objectstack/verify` harness wires the datasource-admin plugin (registering the
  `'datasource-connection'` service) when an app declares datasources, so it mirrors
  `objectstack dev`/serve; a new dogfood test reads the federated objects through the
  real REST stack (incl. the `remoteName` remap). `onEnable` + `ctx.drivers.register`
  remains supported as an escape hatch for drivers built dynamically at runtime.

### Patch Changes

- Updated dependencies [49da36e]
- Updated dependencies [49da36e]
- Updated dependencies [ac79f16]
- Updated dependencies [94d2161]
- Updated dependencies [517dad9]
  - @objectstack/spec@10.1.0
  - @objectstack/service-analytics@10.1.0
  - @objectstack/service-datasource@10.1.0
  - @objectstack/runtime@10.1.0
  - @objectstack/rest@10.1.0
  - @objectstack/core@10.1.0
  - @objectstack/objectql@10.1.0
  - @objectstack/driver-sqlite-wasm@10.1.0
  - @objectstack/plugin-auth@10.1.0
  - @objectstack/plugin-hono-server@10.1.0
  - @objectstack/plugin-org-scoping@10.1.0
  - @objectstack/plugin-security@10.1.0
  - @objectstack/plugin-sharing@10.1.0
  - @objectstack/service-automation@10.1.0
  - @objectstack/service-settings@10.1.0

## 10.0.0

### Minor Changes

- ee86099: ADR-0060 P1 — add the reusable conformance-ledger helper. `@objectstack/verify`
  now exports `checkLedger(rows, opts)` + `ConformanceRow`: the static complement to
  its runtime harness, encoding the shared invariants the platform had hand-written
  twice (unique ids / valid state / enforced-has-site / experimental·removed-has-note
  / proof-file-exists / high-risk-has-proof / exactly-one-cover / discover ratchet).
  The ADR-0056 authz and ADR-0058 expression ledgers are refactored onto it.

### Patch Changes

- 0feea92: fix(verify): skip read-only federated (external) objects in CRUD verification.

  `objectstack verify` probe-inserts a record into every object. A federated object
  on an external datasource is read-only unless BOTH the datasource and the object
  opt into writes (ADR-0015 write gate), so that insert is correctly rejected —
  which `verify` was reporting as a `create-failed` runtime failure. `deriveCrudCases`
  now marks such objects `blocked` (skipped), matching the write gate's double
  opt-in rule, so the dogfood gate stays honest while supporting external datasource
  example apps.

- Updated dependencies [d7ff626]
- Updated dependencies [2a1b16b]
- Updated dependencies [2256e93]
- Updated dependencies [30c0313]
- Updated dependencies [e16f2a8]
- Updated dependencies [cfd86ce]
- Updated dependencies [e411a82]
- Updated dependencies [70609af]
- Updated dependencies [3187952]
- Updated dependencies [a581385]
- Updated dependencies [47d978a]
- Updated dependencies [d5f6d29]
- Updated dependencies [220ce5b]
- Updated dependencies [3efe334]
- Updated dependencies [3754f80]
- Updated dependencies [ce13bb8]
- Updated dependencies [feead7e]
- Updated dependencies [00c32f2]
- Updated dependencies [6ca20b3]
- Updated dependencies [5f875fe]
- Updated dependencies [b469950]
  - @objectstack/spec@10.0.0
  - @objectstack/objectql@10.0.0
  - @objectstack/rest@10.0.0
  - @objectstack/plugin-sharing@10.0.0
  - @objectstack/plugin-security@10.0.0
  - @objectstack/runtime@10.0.0
  - @objectstack/service-analytics@10.0.0
  - @objectstack/core@10.0.0
  - @objectstack/plugin-hono-server@10.0.0
  - @objectstack/driver-sqlite-wasm@10.0.0
  - @objectstack/plugin-auth@10.0.0
  - @objectstack/plugin-org-scoping@10.0.0
  - @objectstack/service-automation@10.0.0
  - @objectstack/service-settings@10.0.0

## 9.11.0

### Minor Changes

- 4c213c2: Master-detail "controlled by parent" permissions (ADR-0055).

  A detail object can now declare `sharingModel: 'controlled_by_parent'`: its read/write access is derived from its master record, with no authored RLS.

  - `@objectstack/spec`: `controlled_by_parent` added to the authorable `object.sharingModel` enum.
  - `@objectstack/plugin-security`: reads inject `masterFK IN (accessible master ids)` (resolved from the master's own RLS, reusing the existing filter machinery — zero RLS-compiler changes); by-id writes (insert/update/delete) to a detail now require edit access to its master, closing the #1994-class by-id hole for derived access.
  - `@objectstack/verify`: related-record **topological synthesis** — `deriveCrudCases` no longer skips objects with required relations; it builds the object dependency graph, orders it topologically, and threads real target ids, so relationship-dense objects (and the master-detail RLS proof) are verifiable. Honest `blocked` verdicts remain for required-reference cycles and external/missing targets.

  v1 limits (per ADR-0055): the accessible-master id set is unbounded (large-tenant scale is a documented future limit), and master-detail chains are single-level (not transitively traversed).

- a8e4f3b: `bootStack` gains an opt-in `automation` boot option. When set, it registers `@objectstack/service-automation` so the app's authored flows are pulled from the registry and `POST /api/v1/automation/:name/trigger` actually executes their nodes against the real in-process stack. This makes flow-node execution + variable wiring verifiable end-to-end (ADR-0054 Phase 2), mirroring the existing `multiTenant` opt-in. Default is `false`, so the standard boot stays lean for apps that don't exercise flows.
- fd2e1a2: Add `@objectstack/verify` — boot any ObjectStack app in-process and verify it through the real HTTP stack: auto-derived CRUD round-trip fidelity (`runCrudVerification`) plus the cross-owner RLS invariant (`runRlsProofs`, "you can't write what you can't read"). Also adds an `objectstack verify` CLI command that runs these proofs against an app config and exits non-zero on real failures.

  Extracted from the internal dogfood regression gate so third-party and template authors can run the same runtime proofs against their own apps. The private `@objectstack/dogfood` package now consumes this library for its golden regression tests.

### Patch Changes

- Updated dependencies [e7f6539]
- Updated dependencies [e7f6539]
- Updated dependencies [fa8964d]
- Updated dependencies [2365d07]
- Updated dependencies [6595b53]
- Updated dependencies [fa8964d]
- Updated dependencies [751f5cf]
- Updated dependencies [5a5a9fe]
- Updated dependencies [36138c7]
- Updated dependencies [a8e4f3b]
- Updated dependencies [4c213c2]
- Updated dependencies [2afb612]
  - @objectstack/spec@9.11.0
  - @objectstack/plugin-sharing@9.11.0
  - @objectstack/rest@9.11.0
  - @objectstack/plugin-security@9.11.0
  - @objectstack/objectql@9.11.0
  - @objectstack/runtime@9.11.0
  - @objectstack/core@9.11.0
  - @objectstack/driver-sqlite-wasm@9.11.0
  - @objectstack/plugin-auth@9.11.0
  - @objectstack/plugin-hono-server@9.11.0
  - @objectstack/plugin-org-scoping@9.11.0
  - @objectstack/service-analytics@9.11.0
  - @objectstack/service-automation@9.11.0
  - @objectstack/service-settings@9.11.0
