# @objectstack/types

## 19.2.0

### Patch Changes

- 3aeb26d: refactor(types,trigger-schedule,runtime)!: scheduled work no longer carries the rule of the retired tenancy posture `group`
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  Skills-docs: none — no published skill teaches the posture
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, metadata value or stored row changes; what leaves is one member of an exported type of `@objectstack/types` and the branches that read it, for a posture that a deployment cannot start with -->
  
  **BREAKING** for a host that builds a scheduled-work policy by hand. `ScheduledRunOwnership` of `@objectstack/types` is `'unscoped' | 'declared'`; `'per-record'` is gone. Fix: for a host with one organization write `posture: 'single'`, `requiresActingOrganization: false`, `runOwnership: 'unscoped'`; for a host with several write `posture: 'isolated'`, `runOwnership: 'declared'`, `requiresActingOrganization: true`, and declare `organization` on each scheduled flow and job. A policy that still says `'per-record'` is a type error; in plain JavaScript the value is no longer read: a scheduled flow or job that names no organization runs and carries none, one that names an organization runs as it.
  
  Nothing changes for a deployment. Under `single` a scheduled flow or job that names no organization runs and carries none. Under `isolated` it must name one or it is not scheduled. `OS_TENANCY_POSTURE=group` is refused at start with the same message as before. `os doctor` no longer describes what a scheduled flow owes under `group`.
- e1bcb2f: fix(import): the dry run and the import refuse the same row for a taken value, and both name the field
  
  Clause-②: yes
  Metadata-protocol: none
  
  - **The same row is refused.** In an upsert, one row can create a record with a unique value and a later row can update a stored record to that value. Where a row between them, or the later row itself, named a record of the same object that had to be looked for twice, the import refused the later row and the dry run the first one. The dry run now judges the rows in the order the import writes them. The number of refused rows was right before, and no wrong value was written.
  - **The field is named.** A taken value of a field that is unique inside a company (`unique: 'company'`) was refused with "A record with this value already exists" and no `field`. The refusal now names the field, on SQLite, PostgreSQL and MySQL, in an import and in every other write. A key of several fields is named by their labels in the sentence. The company itself is not named.
  - On MySQL a field with another `unique` scope is still refused without a `field` by the import, because MySQL does not state the column.
  - New exports: `uniqueViolationIndex(error)` in `@objectstack/types`, the name of the unique index a database refused; `buildIndexName` and `companyKeyColumns` in `@objectstack/core`, which `@objectstack/driver-sql` names its indexes with. No index gets another name.
- 2a37b2e: fix: five server answers name the right cause
  
  Clause-②: no
  Metadata-protocol: none
  
  - **MCP over stdio:** when the owner of the key is banned during an open session, every call is refused with `401 UNAUTHENTICATED`, as REST refuses the same key. It was a bare error without a code, which a client read as a server failure. Nothing was served before either.
  - **Analytics on a datasource that is not connected:** the answer is `503 ERR_DATASOURCE_UNAVAILABLE`, as the data API answers it. It was `500 ANALYTICS_QUERY_FAILED`. `DatasourceUnavailableError` now carries `status: 503`; the data API's answer is unchanged.
  - **A condition on a column the table lacks:** when the request is not shown to have named the column, the `400 INVALID_FILTER` no longer tells the caller to correct their filter. It says that the condition may come from an access rule, and whom to ask. A column that the request did name is reported as before.
  - **Update by id with no active organization:** it is refused with the `403 PERMISSION_DENIED` that a create gets, which names the missing organization. It was "not found", or "no access to this record". The answer is the same for every id. A delete answers as before (ADR-0123 D2).
  - **`limit: 0` on a grouped query:** it answers no group, with `total` the number of all groups, as `limit: 0` on a list answers no record. It answered every group: a caller that sends `limit: 0` with groups and reads the rows gets none from now on, and leaves `limit` out to read them all.
- 5fe871a: fix(i18n): mails, notifications, approvals, activity and refusals name the platform's objects in the reader's language, whatever languages the project declares
  
  Clause-②: yes
  Metadata-protocol: none
  
  In a project whose `i18n.supportedLocales` leaves a language out, the menus and pages of the platform already read in the language a person picked. The sentences about the same records did not: a German reader of a project that declares English read English names, and a Traditional Chinese reader of a project that declares Simplified Chinese read Simplified ones.
  
  - A mail, a notification, an approval, an activity line, a refused write, a formula's `label()`, the currency lock, the upload page, the share page and the knowledge source list now name the platform's objects, fields, options, permission sets and positions in the reader's language.
  - A sentence the platform ships in Traditional Chinese reaches a Traditional Chinese reader of a project that declares Simplified Chinese. Where only the project's Simplified text exists, they read that, as before. So a sentence the project reworded in Simplified Chinese alone no longer replaces the platform's Traditional one for them: reword it in `zh-Hant` too.
  - The names of a package that declares `i18n` stay in the languages it declares.
  - A package that declares no `i18n` and ships a Simplified Chinese translation of its own is named to a Traditional Chinese reader as the screen names it: its Traditional translation, else the text as written.
  - German: the field that says who created an import job or a file is "Erstellt von", the words the platform uses for it everywhere else.
  
  `@objectstack/types` exports `readerTranslation`, `readerTranslationTables`, `itemTranslationTable`, `readerLocale`, `readerLocaleAmong`, `readerTextLocale` and `readerText`. Code that names metadata to a person asks them instead of building a table from `getLocales()`.
- fa9bcef: fix(i18n): a project that declares a regional language tag keeps its own names for the platform's objects
  
  Clause-②: no
  Metadata-protocol: none
  
  A project can declare a regional tag that the platform's language list does not have, such as `de-DE`, `en-GB`, `fr-FR` or `ko-KR`. A reader who picked German or English in the Console asks for `de` or `en`, and saw the platform's names for its objects, fields and options even where the project had renamed them for `de-DE` or `en-GB`. On screen, and in mails, notifications, activity lines and refusals, that reader now sees the project's names first, and the platform's in the same language for every name the project does not give. A package that declares `i18n` is still read in the languages it declares.
- 45bc6f2: fix(ui,types): a field's `nullLabel` is drawn on cards, approval requests, line tables and shared records
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - A number, currency, percent, formula or summary field that declares a `nullLabel` ("Unlimited" on a credit limit nobody set) now shows that word on kanban and gallery cards, in the submitted, changed and current values of an approval request, in the cells of a line table that are not typed in, and on the page a share link opens. They showed a dash, a blank box, or left the field out.
  - `GET /share-links/:token/resolve` serves the word as `fields.NAME.nullLabel`, in the request's language, only for a field the shared record already shows. `ShareLinkFieldDisplay` of `@objectstack/types` has the new optional member.
  - Only a stored `null` shows the word. A value the answer does not carry and a line that is not saved yet stay as they were, and filters, sums and exports still read `null`.
- Updated dependencies [9970ce6]
- Updated dependencies [91be287]
- Updated dependencies [c72659f]
- Updated dependencies [7063689]
- Updated dependencies [521c92f]
- Updated dependencies [713bbf4]
- Updated dependencies [437cdfb]
- Updated dependencies [3aeb26d]
- Updated dependencies [0c0078b]
- Updated dependencies [c3d6cf3]
- Updated dependencies [4faf763]
- Updated dependencies [5e90653]
- Updated dependencies [a207024]
- Updated dependencies [fd5087b]
- Updated dependencies [ff646b0]
- Updated dependencies [3e1cec3]
- Updated dependencies [8296b7c]
- Updated dependencies [2a8516c]
- Updated dependencies [1e512c5]
- Updated dependencies [05f40d8]
- Updated dependencies [8296b7c]
- Updated dependencies [3422820]
- Updated dependencies [5c636b4]
- Updated dependencies [749572f]
- Updated dependencies [7ec34dd]
- Updated dependencies [15ebac5]
- Updated dependencies [24b68c3]
- Updated dependencies [63a5c22]
- Updated dependencies [1bfadf1]
- Updated dependencies [b860a6a]
- Updated dependencies [4955acc]
- Updated dependencies [d960e5f]
- Updated dependencies [556bb39]
- Updated dependencies [bad4860]
- Updated dependencies [fef6f8c]
- Updated dependencies [4f30195]
- Updated dependencies [9c6edae]
- Updated dependencies [92555c9]
- Updated dependencies [cf4d623]
- Updated dependencies [ff843bd]
- Updated dependencies [aeebc97]
- Updated dependencies [dac45cc]
- Updated dependencies [479b934]
- Updated dependencies [14cb1d3]
- Updated dependencies [5b2dc44]
- Updated dependencies [1998006]
- Updated dependencies [27aab87]
- Updated dependencies [cfbcd7e]
- Updated dependencies [b81fad2]
- Updated dependencies [69e679e]
- Updated dependencies [b860a6a]
- Updated dependencies [1241145]
- Updated dependencies [c661630]
- Updated dependencies [dbe23c6]
- Updated dependencies [c9bb544]
- Updated dependencies [8a95139]
- Updated dependencies [0dba0fb]
- Updated dependencies [0c0f484]
- Updated dependencies [00da482]
- Updated dependencies [558c373]
- Updated dependencies [449258f]
- Updated dependencies [ee53bc9]
- Updated dependencies [774578e]
- Updated dependencies [8033542]
- Updated dependencies [c1ec880]
- Updated dependencies [9e695fb]
- Updated dependencies [941f36d]
- Updated dependencies [65d1718]
- Updated dependencies [4d92e6c]
- Updated dependencies [9b6167a]
- Updated dependencies [c221ed3]
- Updated dependencies [86249f2]
- Updated dependencies [8a3c733]
- Updated dependencies [fc92fa5]
- Updated dependencies [dd4fc98]
- Updated dependencies [0fca788]
- Updated dependencies [67b6eda]
- Updated dependencies [5c4bd90]
- Updated dependencies [f20ca08]
- Updated dependencies [6636b26]
- Updated dependencies [290a8ea]
- Updated dependencies [d55cdd7]
- Updated dependencies [62958b6]
- Updated dependencies [9e0e9a0]
- Updated dependencies [7548772]
- Updated dependencies [61fe86a]
- Updated dependencies [0fb167f]
- Updated dependencies [efafe9f]
- Updated dependencies [43bc4f3]
- Updated dependencies [ce435a5]
- Updated dependencies [df901f7]
- Updated dependencies [60618ea]
- Updated dependencies [5b4ba4c]
- Updated dependencies [fcb5470]
- Updated dependencies [b3a08cb]
- Updated dependencies [b105abe]
- Updated dependencies [79bb73a]
- Updated dependencies [2ef3cdd]
- Updated dependencies [d612182]
- Updated dependencies [4c276df]
- Updated dependencies [fdbb6d1]
- Updated dependencies [5d9cac5]
- Updated dependencies [1d26d97]
- Updated dependencies [a3f0ded]
- Updated dependencies [a4a7071]
- Updated dependencies [62daa73]
- Updated dependencies [14ccb4f]
- Updated dependencies [9aff31d]
- Updated dependencies [524c8da]
- Updated dependencies [81a66a5]
- Updated dependencies [dd23f16]
- Updated dependencies [84ec9ce]
- Updated dependencies [ef16051]
  - @objectstack/spec@19.2.0

## 19.1.0

### Minor Changes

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
- 3357a24: feat(service-automation,cli)!: a connector reads only the server variables the operator lists
  
  Clause-②: yes (narrowing)
  Metadata-protocol: semantic
  Skills-docs: updated here — content/docs/automation/connectors.mdx, content/docs/deployment/environment-variables.mdx, skills/objectstack-automation/references/integration-recipes.md
  
  <!-- adr-0087: registered connector-credential-server-variable-not-listed -->
  
  **BREAKING** for a server that supplies a connector's credential as an environment variable.
  
  A connector's `auth.credentialRef` or `auth.vendorPublicKeyRef` is answered by the environment variable of the same name only when the operator lists that name in the new server setting `OS_CONNECTOR_ENV_CREDENTIALS`. The list holds exact names, separated by commas and compared as written. It is empty until it is written, on every server, in every posture, under `os serve` and `os dev`. A name that is not listed behaves as an unset variable: a value stored under Connector Credentials is used, and with none the connector is degraded with a reason that names the setting. A wildcard or another entry that is not a name lists nothing, and a name the platform keeps stays closed; the server says both at startup.
  
  **What to change:** list the variables your connectors read. FROM `BILLING_API_TOKEN=…` alone TO the same variable and `OS_CONNECTOR_ENV_CREDENTIALS=BILLING_API_TOKEN`. That restores the earlier behaviour for the names listed. Run `os doctor` before the upgrade is served: it names each connector, its variable and the line to write, and so does the server log at startup. Neither prints a value.
  
  A name that can be listed has ASCII letters, digits, `_`, `-` and `.`, and starts with a letter or `_`. A variable with another name has to be renamed, together with the connector's reference, or its value stored under Connector Credentials.
  
  A value stored under Connector Credentials is used as before, and a host that injects its own `credentialResolver` keeps its own rule.
  
  `@objectstack/types` exports `CONNECTOR_ENV_CREDENTIALS_ENV`, `readConnectorEnvCredentialList`, `connectorEnvCredentialListProblems`, `connectorEnvCredentialLine`, `isListableConnectorEnvCredential`, `unlistableConnectorEnvCredentialReason`, `unlistedConnectorEnvCredentials` and `unlistedConnectorEnvCredentialMessage`, with the types `ConnectorEnvCredentialList` and `ConnectorCredentialUse`. `@objectstack/spec/shared` exports `shownCredentialReference`, the one way a sentence shows a reference.
- 8f637fe: feat(plugin-security)!: a home amount and a base quantity follow the field permission of their source
  
  Clause-②: no (narrowing)
  Metadata-protocol: semantic — no key and no accepted value changes, but an unchanged `currencyConfig.homeAmount` or `unitConfig.baseQuantity` now has its stored result served by the field permissions of the amount or quantity that declares it.
  
  **BREAKING: a behaviour change for every app that declares `homeAmount` or `baseQuantity` and restricts who reads the declaring field.** The stored home amount (`currencyConfig.homeAmount.field`) follows the field-level security of the amount that declares it, and the stored base quantity (`unitConfig.baseQuantity.field`) follows the quantity that declares it, as an `expression` field follows the fields it reads. The maintainer ruled this for the home amount on 2026-12-29 (ADR-0144 D5); the question named amounts only. The base quantity half is the security seat's extension of the same rule (ADR-0158 U7): it was not ruled separately, and it was approved with this change.
  
  **Who is affected.** A person who is not served the amount or quantity whole. Any one of these is enough:
  
  - a permission set they hold marks it `readable: false`, and no other set of theirs opens it (a row of its own for the field with `readable: true`, or `viewAllFields` on the object). One set that hides it is enough; a set that says nothing about the field does not open it;
  - they lack a capability its `requiredPermissions` names;
  - it is served to them masked: it declares a `maskingRule`, and either they lack a capability its `requiredPermissions` names or it declares no `requiredPermissions` at all;
  - it is itself computed from a field they may not read.
  
  That person is no longer served the converted value:
  
  - it is absent from records, from the answer of a write and from an expanded reference;
  - a filter, sort, group or aggregate that names it is refused with `PERMISSION_DENIED` / 403, so a dashboard widget or a dataset measure that totals it is refused for them. The refusal names the converted field; the grant belongs on the amount or quantity;
  - it is left out of the object's fields and writable fields as they are served them;
  - **a save that names it is refused** with `PERMISSION_DENIED` / 403, and `details.forbiddenFields` names it. Before, such a save was accepted and the value ignored, because the engine stores its own conversion. Leave the converted field out of the payload or the import file; the same save without it is accepted;
  - a stored computed field that reads it follows it in turn.
  
  **The way back is one grant, except for a mask with no gate.** To let a permission set's holders read the converted value, let them read the amount or quantity that declares it, whole: delete the set's `readable: false` row for that field, or grant the capability the field's `requiredPermissions` names. No key turns the rule off.
  
  **A mask with no gate hides the converted value from everyone.** An amount or quantity that declares a `maskingRule` and no `requiredPermissions` is served masked to every caller, administrators included. Its converted value is therefore served to nobody (only system context reads it), and no grant brings it back. Either give the field `requiredPermissions`, whose holders then read the amount whole and the converted value with it, or take the `maskingRule` off. `os validate` does not report this case: look for a `maskingRule` on every field that declares `homeAmount` or `baseQuantity`.
  
  **What does not change.** The rate field, the factor fields, the currency and unit codes and the document date keep their own field permissions. Hiding only the converted value leaves the amount or quantity readable. A person served the amount or quantity whole reads the converted value, the rate and every total as before. A `summary` roll-up over the converted value answers to the parent field's own permissions. A save by a person who is not served the amount or quantity, and that does not name the converted value, still stores the right converted value. An object that declares neither key reads and costs as before.
  
  **A public share link follows the same rule** (`@objectstack/types`): where its answer is shaped from the object's declarations alone, because no security service answers, a home amount or base quantity is not served to the link's holder when the amount or quantity that declares it is masked or withheld there. A link shaped by a security service already follows through it.
  
  **`os validate` reads the two keys for what a permission set decides** (`@objectstack/lint`): `security-rollup-source-unreadable` now reports a roll-up over a home amount or base quantity whose declaring field a permission set hides (a `readable: false` row, or a capability the set lacks) while the roll-up stays readable, and `form-total-amount-unreadable` counts the declaring field for a line amount that is a converted value. Both stay warnings. Neither reports a declaring field that is masked with no gate (above). The hint of `form-total-several-currencies` now says that the rate field needs the same field permissions as the amount, and that the home amount follows by itself.
  
  <!-- adr-0087: registered converted-value-follows-source-field-permission -->

### Patch Changes

- da69403: feat(studio): an agent save or publish a host refuses for its plan is said in the user's language
  
  Clause-②: yes
  Metadata-protocol: added
  
  A host that refuses to save or publish a customer-built agent for its plan (the Free plan, on a hosted stack) can now name the reason instead of only an English sentence. `@objectstack/spec` exports `AiAgentSaveRefusalReasonSchema` (today `free_plan`, spelled as the background switch's refusal spells it) and `AiAgentSaveRefusalErrorSchema`, the 403 `PERMISSION_DENIED` envelope with `details.reason`.
  
  A host throws an error that declares `status: 403`, `code: 'PERMISSION_DENIED'` and `reason`; every metadata door now answers that reason as `details.reason` (`agentSaveRefusalReason` in `@objectstack/types`, read by the dispatcher's `resolveThrownHttpError` and the REST door alike). A reason outside the list stays off the wire. `MetadataClient` errors carry it as `reason`, and Studio's agent page words it in the reader's language (English and Chinese) on both the save and the publish, with the host's own sentence behind Details on the publish. A refusal that names no reason still shows the host's message. Nothing to migrate.
- b31aa29: fix(app-shell,types): Studio's action panel offers only the flows a person may run, and the switched-off flow message names the menu entry it means
  
  Clause-②: yes (widening) — `@objectstack/types` gains the exports `SELF_TRIGGERED_FLOW_TYPES` and `isElevatedSelfTriggered`
  Metadata-protocol: none
  
  - An action that runs a flow lists the flows to choose from in Studio. The list left in the flows the server refuses to every person who presses the button: a flow that runs as the system and starts on its own trigger (a record change, a schedule, or another flow). They are no longer offered. An action that already names one keeps it, under its own name.
  - The "More fields" part of the action panel no longer draws the `overrides` declaration as a block of raw inputs. The platform writes it on an installed app's customized copy. A stored one is kept when another field is edited.
  - The message a person reads when a flow an administrator switched off refuses to run now says where the switch is as Studio's menu names it: "under Automation > Flow in its package in Studio". It named a list "Automations", which no menu has. The code (`FLOW_DISABLED`) and the status are as before.
  - `@objectstack/types` exports the rule both sides read: `SELF_TRIGGERED_FLOW_TYPES`, the flow types that start on their own trigger, and `isElevatedSelfTriggered`. The runtime reads it from there. What it refuses is unchanged.
- e5cc244: fix(rest,runtime,client): an environment that is still starting answers the same retry signal at every door
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A host that throws `{ statusCode: 503, retryAfterSeconds: 15 }` while an environment is still starting used to reach callers as a plain `503`, or as a `500` at some routes, with nothing to say that waiting would help. The answer is now a `503` whose body carries `retryable: true`, `retryStrategy: 'retry_after'` and `retryAfterSeconds`, with the same number in the standard `Retry-After` header. The fields sit beside `code`: at the top level of the flat `/data` envelope, inside `error` in the nested one.
  
  These fields on a `503` mean the request was not executed, so a write may be sent again too. That is the producer's promise: do not throw this shape from code that may already have written something. A `503` for a store that cannot be read carries none of the fields, as before, and there is no new error code.
  
  `ApiErrorSchema` declares the three fields as optional, with no default; `retryAfterSeconds` is a whole number above zero. A body that already used one of these names with another kind of value used to parse with the key dropped, and now fails to parse. `@objectstack/client` errors carry `retryable` and `retryAfterSeconds` from either envelope. Nothing to migrate.
- 87ff483: fix(i18n): one English translation no longer turns an app written in another language English for its own readers
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  An app whose text is written in Chinese, and that never said so, showed English to its Chinese readers as soon as somebody added one English translation: a text with no Chinese translation was looked up in the deployment's fallback language before the text the author wrote.
  
  The languages a label is looked up in now depend on what the package that owns it declared:
  
  - **The package has no `i18n` block of its own.** Its labels read in the reader's own language, else as the author wrote them. Another app's `i18n`, or the fallback language the deployment assumes, no longer counts for it. An item that belongs to no package reads the same way.
  - **The package declares `i18n`.** Nothing changes: the reader's language, then the deployment's fallback, then the authored text.
  
  This holds everywhere a label is read: `GET /api/v1/meta/...`, write refusals, notifications, emails, approvals, activity summaries, analytics labels, upload and share pages, and the sentences of flows, hooks and actions.
  
  **What else changes for a package without `i18n`:** a reader whose language has no translation now sees the authored text where the English translation used to answer, so a Japanese reader of that Chinese app reads Chinese. To keep the fallback, declare the language the app is written in: `i18n: { defaultLocale: 'zh-CN', supportedLocales: ['zh-CN', 'en'], fallbackLocale: 'en' }` in `objectstack.config.ts`. List every language you translate into: only the listed ones are offered. The platform's own packages declare none and are written in English, so their object labels answer English, not the deployment's fallback, to a reader whose language they do not ship.
  
  In the console, switching the interface language without a reload now shows the same labels as after a reload. Before, column headers and options could stay in the language used earlier in the page.
  
  New for code that reads labels: `II18nService.getPackageSourceLocale` and `setPackageSourceLocale` (optional; a provider without them keeps the old lookup), `itemTranslateOptions` and its companions in `@objectstack/spec/system`, `recordPackageSourceLocales` in `@objectstack/core`, and the optional `fallbackFlows` in the answer of `GET /api/v1/i18n/locales`.
- ffb6be5: feat(automation): start one pull job now, outside its schedule
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: none — no published skill teaches when a pull runs; `content/docs/automation/jobs.mdx` carries the door and is updated here
  
  A new pull job showed no data until its next scheduled run, and none at all on a deployment that runs no packaged scheduled work, which is the default. `POST /api/v1/automation/_sync-run` (`client.automation.runPullJob`) starts one job, named by its package and name. ADR-0153 D7.
  
  - It answers `202` with the `sys_sync_run` id once every check before the first read of the source has passed; the read goes on in the background.
  - It needs `setup.write`, from a signed-in person. An agent, an OAuth token and an API key are refused. The organization is judged first: the job must run in the caller's current one, else `403`.
  - The deployment's schedule switch does not govern a run started by hand; to stop a sync, disable its job. Where the switch is off the answer says so (`scheduled: false`), and `GET /api/v1/automation/_status` says it in the new `scheduledWork: { enabled, reason?, hostDisabled? }`.
  - Where a host turned scheduled work off for the kernel (`ScheduledWorkPolicy.hostDisabledReason`), nothing starts by hand either: `409 RESOURCE_CONFLICT` with the host's reason, `details.reason` `sync_off_by_host`.
  - A mapping that is already being pulled or purged is refused `409 RESOURCE_CONFLICT`, with `details.reason` and the run in the way as `details.runId`. A job that is switched off is refused `409`, one that runs code `400`.
  - The run's `sys_sync_run` row keeps who asked in `requested_by`, and `trigger: 'manual'`. No `sys_job_run` row is written, and the job's `retryPolicy` and `timeoutMs` do not apply.
  
  `POST /api/v1/automation/_sync-purge` answers its refusals the same way now. Its `409` carries two new fields: `details.reason`, and on `DELETE_RESTRICTED` `details.references`, the records that hold the rows, which reached no client before.
  
  `IAutomationService` gains two optional methods, `startConnectorSourcePull` and `getScheduledWorkState`. An automation service without the first answers this door `501`.
- 94b3081: fix(security)!: the pending approver reads the details of the record under review
  
  Clause-②: yes (narrowing) — widened: a pending approver reads the details of the record under review, and `ISecurityService.canReadObject` takes an optional third argument. Narrowed: a surface that applies no row scope asks for a read by a grant, so a read admitted for particular records only does not count there.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes and no export is removed; what narrows is which read counts on a surface that applies no row scope, a runtime answer with no rewritten form -->
  
  While an approval step waits on a person, they may read the one record the request is about. The record's `controlled_by_parent` details, such as the lines of an invoice request, answered 403 to an approver whose permission sets grant no read on the detail object. They now read those details by id, in lists and in counts, and `explain` names the approval request.
  
  - Read only. The step lets nobody create, edit, delete, transfer or lock a detail, and it grants no export. They read the comments on a detail and add none of their own; whoever reads the detail by another right comments on it as before.
  - The details directly under that record alone. The details of any other record, and the records under a detail, are answered as if no step waited.
  - For the life of the step. The read ends when the step is decided, recalled or handed to someone else.
  - It holds whatever the record's own sharing model is. A detail object with a sharing model of its own still needs its own grant.
  
  `ISecurityService.canReadObject` takes an optional third argument, `{ byGrant: true }`: may this principal read the object by a grant? A read the platform admits for particular records only, such as a pending approver's, answers `false` to it. A caller that serves something of an object without applying `getReadFilter`, such as a count over every row, asks it; one that serves only the object's definition need not. Nothing changes for a caller that does not pass it, and a security service that predates it ignores it.
  
  **BREAKING** for a delegated administrator whose permission sets grant no read on `sys_business_unit`: the read their scope admits, of the units it covers, is not a read by a grant, so it does not count on a surface that applies no row scope. Their own reads of those units answer as before. Fix, where the delegate should have the whole object: grant read on `sys_business_unit`. The shipped baseline set already grants it to every internal member.
- fc0f669: fix(service-automation,runtime): a hook that crashes in a flow's write is masked, and one that refuses on purpose is read in its own words
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **A crash.** When a record hook crashes, or its sandbox stops it, a plain write answers "Internal server error". When a flow made the write, the answer carried the crash text, the hook's name and the node's id. The trigger route, a `type: 'flow'` action, a declared `type: 'flow'` endpoint and a resumed run now answer "Internal server error" too. The status (`400`), the code (`FLOW_FAILED`), `details.summary` and the flow's own `errorMessage` stay, and the full text stays in the run log and the server log.
  - **A refusal on purpose.** `throw new Error('The note is closed for this month.')` in a hook body, with no status, now reaches the caller as `details.innerRefusal`, `{ code: 'HOOK_ABORTED', message }`, so the Console shows that sentence alone. A hook that did declare a status had the wrapper text (`hook '…' (object=…) threw: …`) in `innerRefusal.message`; it now has the sentence alone.
  - **`create_record` over a list** goes on past the same records as before: those whose refusal declares a 4xx status.
  - `@objectstack/types` exports `HOOK_FAULT_MARK`, `HookFaultMark` and `carriesHookFault`, the mark a failed run carries from the engine to the doors. It is a symbol key, so no JSON answer holds it.
- 2ccfb14: fix(objectql): a delete refused while it clears references answers one sentence for the reader, in their language
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Deleting a record clears the lookups that point at it. When a validation rule on a referencing record reads through a reference, it cannot be judged on that write, and the delete is refused. The answer's `error`, which the Console shows as it is, was the diagnosis written for the app's author, always in English. It is now a sentence from the operation message catalog, in the caller's language, naming the referencing object by its label: "This record cannot be deleted because Quote records still depend on it. Contact your administrator." A refused row of a bulk delete reads the same sentence.
  
  - **The author's text is kept, word for word**, in `developerMessage`: on the thrown `ValidationError`, on the `400 VALIDATION_FAILED` body beside `error` (in `error.details` on a Hono door), and in the server log's "Update operation failed" and "Delete operation failed" lines. A client that read the rule's name or the repair out of `error` reads it there. When the refusal passes through any code that runs in the sandbox, such as the body of a hook or an action that deletes the record, or of a hook that updates the referencing records during the clean-up, the answer has the sentence only: the diagnosis is in the log, on the "Update operation failed" line. A row of a bulk answer carries no `developerMessage`, as before for `DELETE_RESTRICTED`; the log has it.
  - **Unchanged:** which deletes are refused, the status, the code and `fields[].constraint`.
  - **`@objectstack/spec`:** two new catalog keys, `delete_cleanup_refused` and `delete_cleanup_refused_opaque` (for an object with no label), in every built-in language. A deployment can override them as `errors.delete_cleanup_refused` and `errors.delete_cleanup_refused_opaque`.
  - **`@objectstack/objectql`:** `ValidationError` and `FieldValidationError` take an optional `developerMessage`.
- 0b5944f: Clause-②: no
  Metadata-protocol: none
  
  A list filtered by a field of a related object that cannot be read now gets an answer whose `object` names that related object in two more cases. When the related object belongs to a disabled package, `404 OBJECT_PACKAGE_DISABLED` named the listed object; it now names the related one, as its sentence already did. On a host composed with `createHonoApp`, `404 OBJECT_API_DISABLED`, `405 OBJECT_API_METHOD_NOT_ALLOWED` and `404 OBJECT_PACKAGE_DISABLED` about a condition's related object now carry that object in `error.details.object` (with `allowed` on the 405), where they carried none, so the console's list says which condition to remove when that object is closed to the data API. Status, `code` and sentence are unchanged, and a refusal of the listed object itself answers as before.
- a19eb90: fix(sharing): a record opened by a share link shows a quantity with its unit
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **The unit beside the number.** A shared record drew `4` and `BOX_12`. It now draws `4 Box of 12`, and the field that holds the unit's code shows the unit's name. A quantity with one fixed unit (`unitMode: 'fixed'`) shows it too.
  - **One new optional member in the answer.** Each field in the answer of `GET /share-links/:token/resolve` (`ShareLinkFieldDisplay` in `@objectstack/types`) may carry `unit: { code, label? }`: the unit this record's value is in, and its name in the request's language. Only a quantity and a field that holds a unit code carry it. A client that does not read it is unaffected.
  - **Nothing the link does not share.** When the unit field is redacted, masked, or one the link's owner may not read, the quantity carries no `unit` and the page shows the number alone. An organization's own unit is named only when the link's owner may read the organization's units; a retired unit, or one without a readable name, shows its code.
  - **`@object-ui/fields` exports `QuantityFace`**, the component that draws a quantity in a unit the caller already knows, without reading the units.
- 12ae40f: fix(service-datasource): a table or column named in Chinese imports under a readable name, with its own name as the label
  
  Clause-②: yes (widening) — a new public subpath `@objectstack/types/slug-han`; nothing is refused
  Metadata-protocol: none
  
  - **Importing an external table (`@objectstack/service-datasource`).** A column named in Chinese used to become the field `_`, then `__2`, `__3`, with labels made from those, and a table named in Chinese became the object `_`. Each is now named by its pinyin, the way Studio names a field from a Chinese label: `客户名称` → `kehu_mingcheng`, `客户ID` → `kehu_id` (it was `id`). The label is the remote name itself wherever the field name cannot carry it. A column with nothing to spell (Cyrillic, Japanese kana, bare symbols) is named by its place in the table, `column_7`, and such a table `table_` plus eight characters derived from its name; the draft's review asks for a better name. Names made only of Latin letters and digits are unchanged.
  - **Importing the same table again** keeps the names an object already gives its columns, `_`, `__2` and `usd` included, and the object's own name. Every stored field keeps reading the column it read: the fields take the remote columns' names as labels, and only a column added since is named by the new rule, also when it is spelled like a stored field. A field name a caller gave with `rename` is kept the same way. A table named partly in Chinese refreshes the object it was imported as: `客户Orders`, stored as `crm_orders`, stays `crm_orders`.
  - **The sync wizard (`@object-ui/app-shell`)** proposes an identifier for a table named in Chinese instead of leaving it empty. It now spells every table name by the shared `slugify`, so some Latin names are proposed differently too: `2024_orders` as `n_2024_orders` (it was `orders`), `Café` as `cafe` (it was `caf_`), `order__items` as `order_items`, and a name is cut at 64 characters. The proposal can be edited as before, and a sync already made is not touched.
  - **New entry `@objectstack/types/slug-han`:** `slugify`, `romanizeHan`, `needsRomanizer`, `SLUG_MAX_LENGTH` and the type `PinyinFn`, the one name-to-identifier rule the server and the Console share. It has no dependency: the caller passes in `pinyin-pro`'s `pinyin`. `@object-ui/react` exports the same functions as before.
- 4ed816a: fix(objectql): a write that is stored says so, or answers its record, when a hook spoils its answer
  
  Clause-②: yes
  Metadata-protocol: none
  
  An `after*` hook can leave a `ctx.result` that the operation cannot answer with. The caller then gets an error, although the record may be stored or deleted. That error now says so.
  
  - **Update and delete.** `UPDATE_HOOK_RESULT_NOT_WRITE_SHAPE` and `DELETE_HOOK_RESULT_NOT_WRITE_SHAPE` keep their code and the status 500. When the write is stored, the message says it, and the answer carries `userMessage` in the caller's language: do not send the write again. A write that was rolled back, or that is still open in the caller's own transaction, says nothing of the kind.
  - **A stored write is finished before the error reaches the caller.** The other rows of a batch, the roll-up recompute, the realtime event and, on a delete, the release of secret handles run as after any write. When something after the refusal fails as well, the caller still gets the refusal, and the other error is in the log.
  - **Import.** A row that is stored although its write answered such an error now counts as created or updated, with `ok: true`. Its `error` says that the row is stored, and its `code` is the code of the write's error. It carries the id of the record, also where the database makes the id, and an undo of the import covers it. The one exception is a row created in a batch to which a `beforeInsert` hook gave an id of its own: its `id` is then the one the import sent, and an undo does not delete the record. The import never sends such a row again, so the in-memory driver no longer stores it twice. If your code treats every row with an `error` as failed, read `ok` instead.
  - **Insert.** When the `afterInsert` hooks leave a value on `ctx.result` that is no record, the insert now answers the record it stored, and logs one warning that names the object and says what was left. This holds for `null` and `undefined`, for a text, a number, a boolean, a list and a `Date`, and in a batch for each row on its own. With `null`, `POST /data/OBJECT` answered `500` and now answers `201`; a batch create reported such a row as failed and now reports it as created; a create of many rows and `engine.insert` answered `null` in place of the record. Any other such value was answered as the hook left it. A record of another shape, also one without an `id`, is answered as the hook left it, as before. To keep a field out of the answer, remove it from the record the hook is given (`delete ctx.result.field`): setting `ctx.result` to `null` or to a text no longer replaces the answer.
  - **Lint.** `os validate`, `os build` and `os lint` warn about an `afterInsert` body that sets `ctx.result` to such a value, with the new rule `hook-insert-result-not-record`. It judges only a value written out in the assignment. It stays silent for a hook that also runs on another event which can be answered with the value, when the body tells the events apart.
  - **An update that found its row gone** does not say that it is stored, also when the hook's change to `ctx.result` could not be carried back.
  
  New exports: `HOOK_INSERT_RESULT_NOT_RECORD` (`@objectstack/lint`), `sayStoredWrite` and the type `StoredWriteWords` (`@objectstack/objectql`), and `storedWriteOf` (`@objectstack/types`).
- 21c4f11: fix(objectql)!: a chart or report that the server groups in memory is held to `OS_DATA_QUERY_ROW_BUDGET`
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  Skills-docs: none — no skill under `skills/**` names `OS_DATA_QUERY_ROW_BUDGET` or says how a grouped read is answered.
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the answer to a read on a deployment whose operator set a row budget, so there is nothing for a migration to rewrite -->
  
  **BREAKING** for a deployment that sets `OS_DATA_QUERY_ROW_BUDGET`, shipped as `patch`: no key an author writes changes. A deployment that does not set it is not affected.
  
  Some grouped reads cannot run in the database. The common one is grouping by day, week or month in a time zone other than UTC on SQLite, MySQL or MongoDB. The server then reads every matching record and groups them itself. The budget was judged only on the groups in the answer, so such a read could load a whole table into the server.
  
  - FROM: the read was answered, however many records matched. TO: when more records match than the budget, the read is refused with `400 QUERY_ROW_BUDGET_EXCEEDED`. The server reads one record more than the budget at most, and gives no partial answer.
  - This holds for the list door, dataset and page charts, reports, MCP tools, and a hook that aggregates through `ctx.api` as the person who saved.
  - What to do: narrow the filter, for example to a shorter date range, or raise `OS_DATA_QUERY_ROW_BUDGET`. The error message names both.
  - Not affected: a grouped read the database runs itself, and the platform's own aggregates in a system context, such as the recompute of a roll-up total.
  
  `@objectstack/types` exports `refuseGroupedRowsOverBudget`, which throws this refusal.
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
- b156524: feat(app-shell): a new app's object prefix comes from the initials of its name
  
  Clause-②: no
  Metadata-protocol: none
  
  - **New blank app** and **New package** proposed the full pinyin or the full words of the name as the object prefix, so an app named 维保复测 had objects named `wei_bao_fu_ce_customer`. They now propose the initials: 维保复测 gives `wbfc`, Equipment Maintenance Management gives `emm`. A name of one word gives that word (CRM gives `crm`), and a number stays as written.
  - When a package already holds the prefix, the next free number is added (`emm2`, `emm3`). New blank app used to refuse the create.
  - The proposal has at most 13 characters. A longer prefix was accepted, but a package that has one can never be customized. A name whose initials are too short or reserved for the platform, such as a name of one character, still gets a legal prefix.
  - A package ID typed by hand in New package still sets the prefix, now also within 13 characters. A prefix typed by hand is kept as typed.
  - Existing apps keep their prefix. The package ID and the names of objects, fields, views and options keep the full pinyin.
  - `romanizeHanByCharacter` (`@objectstack/types/slug-han`, `@object-ui/react`) spells Chinese text one character at a time, beside `romanizeHan`, which spells it by word.
- 49b8efb: fix(driver-sql)!: the same mistake on an external table answers the same client error on PostgreSQL, MySQL, SQL Server and Oracle
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  Skills-docs: none — no published skill says what an external table refuses; `content/docs/data-modeling/external-datasources.mdx` does and is updated here
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that sends a uuid followed by other characters for a uniqueidentifier column of an external SQL Server table, and the caller sends the uuid as the record answers it instead -->
  
  **BREAKING** for a caller that sends a UUID followed by other characters for a `uniqueidentifier` column of an external SQL Server table.
  
  - FROM a UUID followed by other characters being taken as the UUID alone, because SQL Server reads the first 36 characters and drops the rest: as the id of a find, an update or a delete, as a value compared with any `uniqueidentifier` column, a key or not, and as the `id` or a lookup of a new or changed row, TO `400`, with nothing read or written. The fix is to send the UUID as the record answers it. Braces around it and blanks after it are still taken.
  
  An id or a filter value that is no UUID, over a UUID column of an external
  PostgreSQL or SQL Server table, answered `500 DATABASE_ERROR`. It answers
  `400 INVALID_FILTER`, as over MySQL and Oracle.
  
  On an external Oracle table a duplicate answers `409 UNIQUE_VIOLATION`, and
  names its field where the database lists one column (23ai). On Oracle and SQL
  Server a missing required value, a value of the wrong type and one too long for
  its column answer `400 VALIDATION_FAILED` with the field. All of them were a
  `500`. What a trigger of the remote table could not store stays a `500`. So does a
  text these two refuse for a date or time column, unless it has no digit, or begins
  with a date written year first (`2024-02-30`) that exists under no regional
  setting, and on Oracle a number with a comma for its point.
  
  On SQL Server the column types of an external table are read once per table and
  connection pool, before its first write and before the first comparison with a
  text or a number that is no UUID. They are read again before a value is refused by
  a reading ten seconds old, so the refusal ends without a new connection pool once a
  column is changed from `uniqueidentifier` to text. Reconnect the datasource after
  such a change all the same: until then a text operator used on the object before it
  compares the column as a UUID, and a refused write is explained by the old types. On
  Oracle they are read once before the first write.
- 524d99e: fix(runtime,types): an action whose own code crashed says so, and whether anything was saved
  
  Clause-②: no
  Metadata-protocol: none
  
  When the `body` of an action crashed (a `TypeError`, a name that is not declared, a call to a method that does not exist, such as `ctx.api.findOne(…)`), its answer was a bare `500 INTERNAL_ERROR`, `Internal server error`. A person and an AI agent could not tell whose fault it was, whether anything was saved, or whether to try again.
  
  The status and the code are the same. The sentences are new, at `POST /api/v1/actions`, on the MCP tool `run_action` and for an action approved in the app:
  
  - **`message`**, for the developer or the agent: "Action 'post_receipt' did not finish: an error in its own code stopped it. Nothing it wrote was saved. Do not send the same call again. Check the record and the parameters it gave: the action may need one that was missing or empty. If nothing is missing, the action itself needs a fix. The error is in the server log."
  - **`userMessage`**, for the person, in the language of the request (all eleven platform languages) and with the action's label: "“Post receipt” could not finish because of an error in the app. Nothing was saved. Trying again will not help. Please tell your administrator."
  
  When the action had written outside a `ctx.api.transaction()`, had committed one, or had called `ctx.email.send` or `ctx.activity.append`, both say instead that part of its work may have been saved, and to look at the record.
  
  The text of the error stays out of the answer, as before, also when the thrown `TypeError` declares a status, a code or a `userMessage` of its own. It is in the server log. A refusal the body throws, a time limit, a database fault, a crash in an in-process handler, a crash in a record hook the action's write sets off, a crash of an action that such a handler or hook runs, and a record too large for the action's memory limit answer as before.
- 3bebc0f: fix(connectors): a connector's credential goes only to its configured origin and never appears in an error
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Three rules now hold for every built-in HTTP connector, whichever way its credential is configured:
  
  - **A credential goes only to the configured origin.** `rest`, `openapi` and `slack` still follow redirects. A redirect to another origin (scheme, host or port) is sent `Accept`, `Accept-Language`, `Content-Language`, `Content-Type` and `User-Agent` only: no credential, no default header and no per-request header. If your upstream redirects to an origin that needs the credential, for example from `http` to `https`, set `baseUrl` to that origin.
  - **A credential a request header cannot carry is refused before anything is sent.** The refusal names the connector, never the value. Set the credential again as a single line of text. An `mcp` instance over http is then degraded with that reason. The credential door still stores a multi-line value, because a signing key or a stdio server's environment can need one.
  - **Nothing a connector call throws carries the credential**: the value itself, trimmed, URL-encoded or base64. An error that carries it, or that is too large or too opaque to read whole, is replaced by one with the same message (the credential withheld), `name`, `code` and `status`, and without its stack, cause and other properties. Not read are functions and symbols, and, of an error, an array, a `Map`, `Set`, `Date`, `URL` or byte value, its private state and any accessor its class declares other than an error's `name`, `message`, `stack`, `cause`, `errors`, `code`, `status` and `statusCode`: a class of your own that keeps something secret there has to leave it out itself. A response that should be JSON and is not fails with the connector's name and, over `rest`, `openapi` and `slack`, the HTTP status, and quotes none of the body. For an instance declared with a custom provider, the automation service withholds the credential it resolved for the instance and the ones it recently handed out per dispatch.
  
  `@objectstack/types` exports the rules for a connector of your own: `fetchWithinCredentialOrigin` (a request is a URL and its init, not a `Request` object), `assertSendableHeaders`, `readConnectorAnswer`, `withoutBorrowedCredentialThrown` and `rewrittenThrown`, with the type `PresentedConnectorAuth`.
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
- 67f673c: fix(runtime): a hook body's change to `ctx.result` reaches the caller
  
  Clause-②: yes
  Metadata-protocol: none
  Skills-docs: none — `skills/objectstack-data/references/data-hooks.md` already lists `ctx.result` as mutable on an `after*` event and says nothing of a body that ends after its `timeoutMs`, so nothing in it becomes false
  
  A hook on an `after*` event may change `ctx.result`: edit a record in place, drop or add rows, remove a key, assign a new list or record, answer `null` on a single read or an update, or answer `false` on a delete. The change reaches the caller from a `body` as it does from source. It applies to every body: lowered by the build, or authored as `body`. An app built before this release needs no rebuild.
  
  **What a built app answers changes.** Before you upgrade, look for hooks on `afterFind`, `afterInsert`, `afterUpdate` or `afterDelete` that change `ctx.result`. Check that the change each of them makes is the one you want in the answer. `afterFind` also runs for a single record, where `ctx.result` is that record and not a list, and for the records a lookup expands. What a hook leaves is checked against what the operation can answer with, as it is from source: `FIND_HOOK_RESULT_NOT_ARRAY` on a list read, `FIND_ONE_HOOK_RESULT_NOT_RECORD` on a single read, `UPDATE_HOOK_RESULT_NOT_WRITE_SHAPE` and `DELETE_HOOK_RESULT_NOT_WRITE_SHAPE` on an update and a delete. An insert is not refused: a value that is no record, such as `null`, a text or a list, is answered with the record that was stored. The answer to a wrong shape on an update or delete says when the write is stored.
  
  - A value the body did not change keeps the engine's own type: a date stays a date, bytes stay bytes. That holds in a rebuilt record (`{ ...row, title }`) for every value left under its own key.
  - All of the change arrives, or the hook's read or write fails. A result that holds a function, a symbol, a cycle, an un-awaited promise or a class instance is refused with an error that names the hook and the key, under `onError: 'log'` too, and it is not retried. When the refused read is the one a lookup expands, the field keeps its bare ids and the read around it answers.
  - A write refused that way is rolled back where it can be: under `'abort'`, beside another hook that can abort the operation (one with a `condition` and a `before*` hook count), and inside a transaction its caller rolls back. Where nothing rolls it back, as for an object whose one hook declares `onError: 'log'`, the record is stored, and the error says so in its message and in `userMessage`: do not send the write again. The answers of the data API and of an action carry `userMessage`. The code is `INTERNAL_ERROR` and the status 500.
  - A stored write is finished before that error reaches the caller: the later hooks, the other rows of a batch, the roll-up recompute, the realtime event and, on a delete, the release of secret handles run as after any write. Where the write can still roll back, the error stops it at once.
  - The stored row is not changed, and the roll-up recompute and the realtime event are made from it, so the change reaches neither. Every later hook on the event reads what the hook left as `ctx.result`. The audit log and the activity timeline record the stored values, whatever a hook left. To change the answer after all the other hooks, give the hook a high `priority`, such as `1000`: a lower number runs first, and the default is `100`.
  - When a body ends after the hook's own `timeoutMs`, its change to `ctx.input` or `ctx.result` is not used. A body that throws changes neither. Under `onError: 'log'` the operation goes on with the input, and answers with the result, as it was before that hook.
  - A key that holds `undefined`, and an object the result holds in two places (one related record under two rows), are visible to the body as they are to a handler.
  - The change of an `async: true` hook is not used, because the caller does not wait for it. `os validate`, `os build` and `os lint` warn about one with the new rule `hook-async-result-write`, and the runtime logs one warning per hook when a run did change the result.
  - On a `before*` event a change to `ctx.result` is still not used: the operation sets its own result.
  
  New exports: `HOOK_ASYNC_RESULT_WRITE` (`@objectstack/lint`), and three optional members on the script-runner types of `@objectstack/runtime`: `ScriptRunOptions.resultChange`, `ScriptResult.resultChange` and `ScriptResult.resultChanged`. The operation-message catalog of `@objectstack/spec` has four new keys an app can translate: `record_saved_unanswered`, `record_saved_unanswered_opaque`, `record_deleted_unanswered` and `record_deleted_unanswered_opaque`.
- 3af3191: feat(list): a list can be filtered by a field of the related record, such as "Account › Industry is Technology"
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The filter panel now offers the fields of the record a lookup points at, the ones "Add column" offers, under the lookup's name. Two kinds are left out, because the server does not filter by them: a formula field, and the fields of an object whose records the data API does not list. The operators and the values to pick are those of the related field. This holds for the list page, on a phone too, and for the related lists on a record page.
  
  "Is not", "does not contain" and "is empty" leave out the records whose lookup is empty. The panel says so, and offers the records with no related record as a condition of its own.
  
  The address of an object's list, and of its data page, carries such a condition, so an opened link, Back and a view a person saved for themselves show it as they do a condition on the list's own field, and it can be changed and saved again. Before, the address and the personal view dropped it.
  
  Three answers of the server have words of their own now. When more than 1,000 related records match, the list says which lookup's condition to narrow. When the database cannot answer such a filter, it says to remove the condition. When the related object is closed to the data API, it says that, and names the lookup whose condition to remove; before, it said that the listed object was not available. The same goes for a condition on a formula field of the related record. In all of these the filter stays open to change.
  
  When a condition uses a related field that was deleted, or that the reader may not see, the list opens without that condition, says so, and marks it so it can be removed. Before, the list showed an error. A view's own filter that reaches a related record through an operator is now shown in words.
  
  An `object-view`, which Studio's preview of a view is drawn by, sends such a condition the same way. It waits for the object's fields before it asks for the records; a view without such a condition asks as before.
  
  `@object-ui/core` exports the functions that read and write such a condition: `relatedConditionRow`, `lowerRelatedConditions`, `relatedConditionPaths`, `comparesDottedName` and `omitRelatedConditions`.
  
  The server's `400 INVALID_FILTER` for those two answers carries `details` beside its sentence: `reason` (`relation_filter_limit` or `relation_filter_unsupported`), `field`, the reference field the request named, and `limit`. `@objectstack/types` exports the reader, `relationFilterRefusal`. Code, status and sentence are unchanged. Nothing to migrate.
- ce32b01: fix(storage,rest): starting an upload or a background import with no active organization is refused with 403, not 500
  
  Clause-②: yes
  Metadata-protocol: none
  
  Where organizations are kept apart (the `group` and `isolated` postures), a signed-in person with no active organization got a server fault from `POST /storage/upload/presigned`, `POST /storage/upload/chunked` (`INTERNAL`) and `POST /data/{object}/import/jobs` (`IMPORT_JOB_CREATE_FAILED`). These doors now answer what creating a record answers in the same session: `403 PERMISSION_DENIED`, with a message that says no organization is active and to select one. Nothing is stored, as before, and the refusal is no longer logged as a server fault. Any other failure stays a 500.
  
  `@objectstack/types` exports `noActiveOrganizationRefusal` and `noActiveOrganizationMessage`, the one wording these doors and the tenant wall share.
- 6f97086: fix(share-links): a public share link serves no more than its owner may read, shaped for an anonymous reader
  
  Clause-②: yes
  Metadata-protocol: none
  
  The record a public share link serves (`GET /share-links/TOKEN/resolve`), and the conversation messages a conversation link exposes (`GET /share-links/TOKEN/messages`), are served in one field shape on both mounts of those routes:
  
  - no field the link's owner may not read, judged when the link is redeemed;
  - shaped as for a reader who holds no permission set and no capability: a field with a `maskingRule` is served masked, and a field gated by `requiredPermissions` is not served, whatever the owner holds;
  - the link's `redactFields` still narrow it further.
  
  Which links serve does not change. The owner cap holds for every owner the server finds: an owner who may no longer read the object may read none of its fields, so the link still answers but serves no field of the record. The owner is judged in the organization the link belongs to, which is the shared record's, under the membership rule a session's organization is held to: the owner is judged in that organization only while a current membership there backs them, so a link whose owner is not, or is no longer, a member of its organization serves no field, whatever the owner holds in another organization. A link that carries no organization judges its owner with no organization: the membership rule is not asked there, and only the owner's sets that hold outside any organization (baseline and default sets) count. A link whose owner cannot be found (it names none, or the user no longer exists) keeps serving, in the anonymous-reader shape alone. Where the verdicts the answer is shaped by cannot be read, the answer serves no field. To show a field in full on a shared page, remove its masking rule or capability gate.
  
  **Upgrade:** a link minted on a record of an organization in which its owner holds no grant (for example under the `group` posture, by a member whose grants are held in another organization) now answers with no field of the record. A link whose owner is no longer a member of the record's organization answers with no field of the record as well. To have such a link serve the record's fields, its owner must be a member of the record's organization holding read on the object there.
  
  `@objectstack/types` adds `readShareLinkFieldShape`, `shapeSharedRecord`, `declaredShareLinkFieldShape`, `shareLinkNoFieldShape` and `shareLinkOwnerOf`, and `buildShareLinkResolveAnswer` takes the shape as an optional fifth argument (omitted, the object's declarations alone shape the record). The masking rule's value transform (`maskFieldValue`, `MASK_CHAR`) now lives in `@objectstack/types`; `@objectstack/plugin-security` re-exports both. `@objectstack/core` adds `resolveUserSecurityContext`, `resolveFoundUserSecurityContext` (`null` for a user id no `sys_user` row carries) and `contextOfUserGrants` (moved from the security plugin's explainer, which re-exports it). `registerShareLinkRoutes` takes a `security` option, which `SharingServicePlugin` wires to the `security` service.
- b0396a2: fix(core,types,observability): error text is redacted before a log line carries it, and a location check that fails counts as a mask
  
  Clause-②: no
  Metadata-protocol: none
  
  - **An error's message and stack are redacted as text.** `ObjectLogger` (`@objectstack/core`), the 5xx fault line (`logServerFault`, `@objectstack/types`), and `ConsoleLogger` and `JsonLogger` (`@objectstack/observability`) replace two things with `***REDACTED***` before they write the message or the stack of an error or of anything on its `cause` chain: the userinfo of a URL (`://user:password@`), and the value of a `key=value` or `key: value` pair whose key matches a redact word. The key is matched the way a record's field names are, so `apiKey` and `client_secret` are withheld and `keyword`, `monkey` and a bare `keys` are not. `ObjectLogger` uses the words it was configured with; the other three use the default words (`password`, `token`, `secret`, `key`). The message of a line logged with an error takes the same rule, since it commonly repeats the error's. Ordinary words, file positions in a stack and line breaks stand as they are.
  - **A location check that fails counts as a mask.** When the host's `locationReadable` reader (the `resolveCallerIdentity` option) throws, a business unit's location counts as masked from the caller: the walk stops there and the answer carries no `location`. A reader that answers `true` or `undefined`, and a host that passes none, are read as before.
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
- Updated dependencies [a26d685]
- Updated dependencies [53fc00b]
- Updated dependencies [e46c261]
- Updated dependencies [f281490]
- Updated dependencies [70e4759]
- Updated dependencies [90e9e2b]
- Updated dependencies [259b4e6]
- Updated dependencies [4848a6c]
- Updated dependencies [7461a1b]
- Updated dependencies [d5966cd]
- Updated dependencies [5556b4c]
- Updated dependencies [f21e44d]
- Updated dependencies [c75e85c]
- Updated dependencies [66e3236]
- Updated dependencies [2477b84]
- Updated dependencies [d156225]
- Updated dependencies [d64c775]
- Updated dependencies [49ebb32]
- Updated dependencies [0c7959c]
- Updated dependencies [c26b3c6]
- Updated dependencies [f18a1b8]
- Updated dependencies [79606e5]
- Updated dependencies [7b8072c]
- Updated dependencies [2bc14ef]
- Updated dependencies [e4e6a8b]
- Updated dependencies [aba2bd7]
- Updated dependencies [26ecc96]
- Updated dependencies [547ad54]
- Updated dependencies [3625b39]
- Updated dependencies [259b4e6]
- Updated dependencies [3c36c35]
- Updated dependencies [2cf6526]
- Updated dependencies [c668f87]
- Updated dependencies [be76641]
- Updated dependencies [4907260]
- Updated dependencies [e4a88c2]
- Updated dependencies [65a3ada]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [0a47c5a]
- Updated dependencies [8863221]
- Updated dependencies [4f02fdf]
- Updated dependencies [62c7d13]
- Updated dependencies [1a53139]
- Updated dependencies [95aea0d]
- Updated dependencies [1645420]
- Updated dependencies [e616fe4]
- Updated dependencies [9fd2f02]
- Updated dependencies [db8ee02]
- Updated dependencies [a844a80]
- Updated dependencies [7b46174]
- Updated dependencies [0a131f8]
- Updated dependencies [7e91033]
- Updated dependencies [c8142d6]
- Updated dependencies [35b28d6]
- Updated dependencies [942e6de]
- Updated dependencies [adff987]
- Updated dependencies [f4df3a1]
- Updated dependencies [adff987]
- Updated dependencies [c8dbaa8]
- Updated dependencies [49eff8a]
- Updated dependencies [d4ff527]
- Updated dependencies [83b3d03]
- Updated dependencies [ba75be8]
- Updated dependencies [c828771]
- Updated dependencies [52311bb]
- Updated dependencies [a17f8bd]
- Updated dependencies [465d011]
- Updated dependencies [6ad334a]
- Updated dependencies [9dadb5b]
- Updated dependencies [5762ff4]
- Updated dependencies [63c1d06]
- Updated dependencies [4871475]
- Updated dependencies [ba0b78a]
- Updated dependencies [e4763ed]
- Updated dependencies [e3095d5]
- Updated dependencies [0214814]
- Updated dependencies [d1e10d1]
- Updated dependencies [1ae9f34]
- Updated dependencies [7d8a50a]
- Updated dependencies [df9fddd]
- Updated dependencies [1555f9c]
- Updated dependencies [142f598]
- Updated dependencies [bb7c9d5]
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [e351710]
- Updated dependencies [95b6441]
- Updated dependencies [2aabcde]
- Updated dependencies [8d116fc]
- Updated dependencies [877dec7]
- Updated dependencies [160e342]
- Updated dependencies [b2ba440]
- Updated dependencies [cd1ebf5]
- Updated dependencies [db1cb3f]
- Updated dependencies [0dce3b2]
- Updated dependencies [ce61bd0]
- Updated dependencies [473dc1c]
- Updated dependencies [9cec8fd]
- Updated dependencies [896a77f]
- Updated dependencies [b6832cf]
- Updated dependencies [b3f4664]
- Updated dependencies [d656f97]
- Updated dependencies [b9c24da]
- Updated dependencies [17268d4]
- Updated dependencies [103c54b]
- Updated dependencies [83697e6]
- Updated dependencies [590963f]
- Updated dependencies [b2c2d2a]
- Updated dependencies [0302b6c]
- Updated dependencies [bd0b854]
- Updated dependencies [5c30fb5]
- Updated dependencies [2f0afd3]
- Updated dependencies [752363f]
- Updated dependencies [baf4e8c]
- Updated dependencies [2616903]
- Updated dependencies [65705a2]
- Updated dependencies [6cb499d]
- Updated dependencies [bdda6cc]
- Updated dependencies [e7d8393]
- Updated dependencies [3918944]
- Updated dependencies [0fb3ab7]
- Updated dependencies [e01dbc4]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [5edf1d2]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [1fd9f3a]
- Updated dependencies [ffe79a2]
- Updated dependencies [43d8b41]
- Updated dependencies [a509018]
- Updated dependencies [da58113]
- Updated dependencies [7a1efc8]
- Updated dependencies [b9e6c45]
- Updated dependencies [f24b710]
- Updated dependencies [1e528d0]
- Updated dependencies [a1a6ef7]
- Updated dependencies [29f54dd]
- Updated dependencies [05a5cfc]
- Updated dependencies [f28aecc]
- Updated dependencies [8c1b17e]
- Updated dependencies [ea8651b]
- Updated dependencies [a8e3037]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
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
- Updated dependencies [b03a7df]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [577b3b0]
- Updated dependencies [5092b5b]
- Updated dependencies [2b81ead]
- Updated dependencies [63c5587]
- Updated dependencies [d9fd5a4]
- Updated dependencies [2db81e2]
- Updated dependencies [7949539]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [3e477bd]
- Updated dependencies [509c0a0]
- Updated dependencies [c37597b]
- Updated dependencies [fe1c39d]
- Updated dependencies [099fb6a]
- Updated dependencies [6231c90]
- Updated dependencies [67aaba9]
- Updated dependencies [161d77f]
- Updated dependencies [98b8f4f]
- Updated dependencies [6231c90]
- Updated dependencies [842cb5c]
- Updated dependencies [7b32597]
- Updated dependencies [f157d8d]
- Updated dependencies [71b10e5]
- Updated dependencies [70e3c41]
- Updated dependencies [bd997fc]
- Updated dependencies [585275d]
- Updated dependencies [e7b5f35]
- Updated dependencies [7df350d]
- Updated dependencies [8ad74a9]
- Updated dependencies [78608f8]
- Updated dependencies [5cfa297]
- Updated dependencies [c4ade50]
- Updated dependencies [1e587b6]
- Updated dependencies [2441a7a]
- Updated dependencies [9e0685d]
- Updated dependencies [7501e72]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [11cb717]
- Updated dependencies [f5a9bd6]
- Updated dependencies [f2883d1]
- Updated dependencies [dd3c79a]
- Updated dependencies [d5665c3]
- Updated dependencies [103b16a]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [c245405]
- Updated dependencies [5042ee7]
- Updated dependencies [e684348]
- Updated dependencies [595f07b]
- Updated dependencies [76a5e67]
- Updated dependencies [c592db6]
- Updated dependencies [092fcd5]
- Updated dependencies [f15fe5b]
- Updated dependencies [945a6b7]
- Updated dependencies [746a64b]
- Updated dependencies [d7f7290]
- Updated dependencies [7658dc8]
- Updated dependencies [cc8a0d8]
- Updated dependencies [660744d]
- Updated dependencies [4bfc1f4]
- Updated dependencies [a77f7aa]
- Updated dependencies [2849019]
- Updated dependencies [cb8da87]
- Updated dependencies [d802299]
- Updated dependencies [c1e90ad]
- Updated dependencies [287ecd6]
- Updated dependencies [da69403]
- Updated dependencies [37fee99]
- Updated dependencies [4c89bcd]
- Updated dependencies [4502342]
- Updated dependencies [91337af]
- Updated dependencies [5db01f4]
- Updated dependencies [a186d68]
- Updated dependencies [9b3088c]
- Updated dependencies [d343cb9]
- Updated dependencies [496d06a]
- Updated dependencies [52555a2]
- Updated dependencies [cf5c08e]
- Updated dependencies [d6c2382]
- Updated dependencies [f9cc2a8]
- Updated dependencies [e5aabf5]
- Updated dependencies [641bbc0]
- Updated dependencies [7206756]
- Updated dependencies [8f5b22f]
- Updated dependencies [86e3be6]
- Updated dependencies [a24493b]
- Updated dependencies [7f47c10]
- Updated dependencies [e2c2a52]
- Updated dependencies [fea154e]
- Updated dependencies [ae2251f]
- Updated dependencies [55f0059]
- Updated dependencies [8674aba]
- Updated dependencies [c4b4e28]
- Updated dependencies [8627dfd]
- Updated dependencies [e32ed74]
- Updated dependencies [d4f6018]
- Updated dependencies [05fd5b7]
- Updated dependencies [eee52ca]
- Updated dependencies [0bddcb5]
- Updated dependencies [66abe4e]
- Updated dependencies [dc975f3]
- Updated dependencies [e0cb389]
- Updated dependencies [afd853c]
- Updated dependencies [deffbf0]
- Updated dependencies [863ee04]
- Updated dependencies [b7c549c]
- Updated dependencies [0d137ee]
- Updated dependencies [3970890]
- Updated dependencies [ca6ec40]
- Updated dependencies [a783a25]
- Updated dependencies [1f1b2db]
- Updated dependencies [72f96be]
- Updated dependencies [f4c32f6]
- Updated dependencies [bc20a7d]
- Updated dependencies [87ca4a4]
- Updated dependencies [bb80438]
- Updated dependencies [84f3cac]
- Updated dependencies [9ee3eeb]
- Updated dependencies [7e1a1d0]
- Updated dependencies [395e6f6]
- Updated dependencies [208f4e7]
- Updated dependencies [feee648]
- Updated dependencies [6d8238a]
- Updated dependencies [ac4e11f]
- Updated dependencies [3c63b09]
- Updated dependencies [b689d34]
- Updated dependencies [8bd5d5f]
- Updated dependencies [aef95d2]
- Updated dependencies [87a283c]
- Updated dependencies [03e7db2]
- Updated dependencies [32e225c]
- Updated dependencies [4b8ffc9]
- Updated dependencies [b1824e5]
- Updated dependencies [4bf052c]
- Updated dependencies [44a1375]
- Updated dependencies [5ee600a]
- Updated dependencies [e5cc244]
- Updated dependencies [29916c0]
- Updated dependencies [8c5666a]
- Updated dependencies [cc0f275]
- Updated dependencies [31f5b10]
- Updated dependencies [4b342a9]
- Updated dependencies [1488b8e]
- Updated dependencies [e09b596]
- Updated dependencies [648304f]
- Updated dependencies [f0f18a8]
- Updated dependencies [3894020]
- Updated dependencies [4972935]
- Updated dependencies [e4f4935]
- Updated dependencies [9d3f04e]
- Updated dependencies [885d761]
- Updated dependencies [5216d15]
- Updated dependencies [7c19ac3]
- Updated dependencies [b85dbe4]
- Updated dependencies [11090b8]
- Updated dependencies [80c88bc]
- Updated dependencies [5113048]
- Updated dependencies [c043a79]
- Updated dependencies [e7946ec]
- Updated dependencies [0bd7f02]
- Updated dependencies [cfa291a]
- Updated dependencies [693f29e]
- Updated dependencies [f5eb61f]
- Updated dependencies [7ecd1bd]
- Updated dependencies [21b4e54]
- Updated dependencies [5d83780]
- Updated dependencies [7e8d62c]
- Updated dependencies [af74c0e]
- Updated dependencies [87ff483]
- Updated dependencies [502e36c]
- Updated dependencies [40cd543]
- Updated dependencies [d5e607e]
- Updated dependencies [e079194]
- Updated dependencies [d59b415]
- Updated dependencies [0855a71]
- Updated dependencies [92147f5]
- Updated dependencies [a22879d]
- Updated dependencies [f6b59e6]
- Updated dependencies [a7cd740]
- Updated dependencies [9427c0e]
- Updated dependencies [d7d4a4d]
- Updated dependencies [54e88d4]
- Updated dependencies [e3af294]
- Updated dependencies [110d6b7]
- Updated dependencies [8a6c80b]
- Updated dependencies [73c5566]
- Updated dependencies [c5256a7]
- Updated dependencies [75061c3]
- Updated dependencies [dcc057b]
- Updated dependencies [06e1f91]
- Updated dependencies [f9ee636]
- Updated dependencies [7d2e3cd]
- Updated dependencies [12031a3]
- Updated dependencies [167191e]
- Updated dependencies [aa697c6]
- Updated dependencies [06b61b0]
- Updated dependencies [088cf57]
- Updated dependencies [481226f]
- Updated dependencies [bca2629]
- Updated dependencies [2a41584]
- Updated dependencies [0f8e0ca]
- Updated dependencies [aecc79e]
- Updated dependencies [4ab4b00]
- Updated dependencies [166fd66]
- Updated dependencies [08b775b]
- Updated dependencies [94840c9]
- Updated dependencies [c040c39]
- Updated dependencies [ffb6be5]
- Updated dependencies [cb0254f]
- Updated dependencies [791d80c]
- Updated dependencies [23be5a2]
- Updated dependencies [5793467]
- Updated dependencies [9ed97b4]
- Updated dependencies [e1f7c94]
- Updated dependencies [ed1a11b]
- Updated dependencies [8d14ae9]
- Updated dependencies [9890078]
- Updated dependencies [fe1dc02]
- Updated dependencies [6c6b627]
- Updated dependencies [e21a7a8]
- Updated dependencies [56e3840]
- Updated dependencies [d13c413]
- Updated dependencies [3a7166e]
- Updated dependencies [6b79e2c]
- Updated dependencies [f0b1db5]
- Updated dependencies [c8334ee]
- Updated dependencies [3dcc5fc]
- Updated dependencies [b00e06f]
- Updated dependencies [dcd610b]
- Updated dependencies [78bdff6]
- Updated dependencies [960b871]
- Updated dependencies [77b9c1c]
- Updated dependencies [51016a3]
- Updated dependencies [3c29e75]
- Updated dependencies [1f8ae50]
- Updated dependencies [de56ea8]
- Updated dependencies [94b3081]
- Updated dependencies [fbdf1f0]
- Updated dependencies [ad231d5]
- Updated dependencies [84f7bb5]
- Updated dependencies [aa74450]
- Updated dependencies [6c463cc]
- Updated dependencies [74b8d2c]
- Updated dependencies [636929d]
- Updated dependencies [f530f22]
- Updated dependencies [14a5c9d]
- Updated dependencies [ce992d8]
- Updated dependencies [c23098c]
- Updated dependencies [4c6936e]
- Updated dependencies [7fa69ef]
- Updated dependencies [fc2ef30]
- Updated dependencies [1b80e58]
- Updated dependencies [e6e5da5]
- Updated dependencies [1325e14]
- Updated dependencies [8f83b2e]
- Updated dependencies [9aac550]
- Updated dependencies [3da872c]
- Updated dependencies [f7490c0]
- Updated dependencies [c4df167]
- Updated dependencies [295d24c]
- Updated dependencies [aea20fe]
- Updated dependencies [aea20fe]
- Updated dependencies [e3edde2]
- Updated dependencies [8e75fe2]
- Updated dependencies [6f8921c]
- Updated dependencies [ee008ba]
- Updated dependencies [08eb3a3]
- Updated dependencies [2481f9e]
- Updated dependencies [5379f01]
- Updated dependencies [493297b]
- Updated dependencies [7a55063]
- Updated dependencies [f2bc30a]
- Updated dependencies [33c3a35]
- Updated dependencies [fc8da51]
- Updated dependencies [17c7dd1]
- Updated dependencies [b4b3fb8]
- Updated dependencies [adc8bc4]
- Updated dependencies [82b545b]
- Updated dependencies [6434c8a]
- Updated dependencies [2ccfb14]
- Updated dependencies [f82b0ec]
- Updated dependencies [5810116]
- Updated dependencies [4b5af49]
- Updated dependencies [727fbf1]
- Updated dependencies [d0f2958]
- Updated dependencies [f34e5d5]
- Updated dependencies [993031a]
- Updated dependencies [84366d7]
- Updated dependencies [93afcf2]
- Updated dependencies [9d3cc77]
- Updated dependencies [ef43bf2]
- Updated dependencies [81f6e74]
- Updated dependencies [6d64f5b]
- Updated dependencies [5e8adf4]
- Updated dependencies [0b65c35]
- Updated dependencies [89140d4]
- Updated dependencies [63a5c35]
- Updated dependencies [9822696]
- Updated dependencies [b689ef7]
- Updated dependencies [4ed816a]
- Updated dependencies [1ad747f]
- Updated dependencies [82fc3ba]
- Updated dependencies [17b8548]
- Updated dependencies [11a7f80]
- Updated dependencies [8d9aaa0]
- Updated dependencies [dba742f]
- Updated dependencies [30fc2db]
- Updated dependencies [3416b8f]
- Updated dependencies [6022bc6]
- Updated dependencies [7e4bd05]
- Updated dependencies [c02db7d]
- Updated dependencies [9a9b120]
- Updated dependencies [5f2f43f]
- Updated dependencies [eff7a8b]
- Updated dependencies [0286028]
- Updated dependencies [017c5ab]
- Updated dependencies [5155646]
- Updated dependencies [e2e1167]
- Updated dependencies [62d626a]
- Updated dependencies [8132f83]
- Updated dependencies [3ebd94c]
- Updated dependencies [1db8920]
- Updated dependencies [f5ef024]
- Updated dependencies [6998c85]
- Updated dependencies [8b5c059]
- Updated dependencies [ca97532]
- Updated dependencies [fbe3d10]
- Updated dependencies [728082e]
- Updated dependencies [a55f8a1]
- Updated dependencies [db556c6]
- Updated dependencies [09b7bec]
- Updated dependencies [783bb9d]
- Updated dependencies [a64ee51]
- Updated dependencies [0089770]
- Updated dependencies [0538da3]
- Updated dependencies [8b483f5]
- Updated dependencies [be3fde5]
- Updated dependencies [8b513a1]
- Updated dependencies [f8bd78b]
- Updated dependencies [4c00cd9]
- Updated dependencies [6ba064b]
- Updated dependencies [bca8268]
- Updated dependencies [9a8401c]
- Updated dependencies [40f2a2a]
- Updated dependencies [103cf20]
- Updated dependencies [e8dfa72]
- Updated dependencies [80916f0]
- Updated dependencies [23b7133]
- Updated dependencies [50e46f7]
- Updated dependencies [a1bb004]
- Updated dependencies [ba2c714]
- Updated dependencies [6968906]
- Updated dependencies [397ffff]
- Updated dependencies [d291abc]
- Updated dependencies [e50ebd3]
- Updated dependencies [60bb6ad]
- Updated dependencies [69fcd26]
- Updated dependencies [2b9d152]
- Updated dependencies [1567efd]
- Updated dependencies [6cd6786]
- Updated dependencies [9929aad]
- Updated dependencies [62fad27]
- Updated dependencies [68385c9]
- Updated dependencies [96bdc0c]
- Updated dependencies [358e113]
- Updated dependencies [84030e7]
- Updated dependencies [150a8f1]
- Updated dependencies [0dd1b6e]
- Updated dependencies [8b80a1f]
- Updated dependencies [01d6eef]
- Updated dependencies [fdec6a7]
- Updated dependencies [c9f75cc]
- Updated dependencies [1c5f574]
- Updated dependencies [3213bdd]
- Updated dependencies [5aae6e3]
- Updated dependencies [17c9d0d]
- Updated dependencies [c85cbd1]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [ac1c9a3]
- Updated dependencies [3c63447]
- Updated dependencies [8a31f1f]
- Updated dependencies [afc34f6]
- Updated dependencies [dca9a4d]
- Updated dependencies [ab7c0ab]
- Updated dependencies [905e47a]
- Updated dependencies [3191edd]
- Updated dependencies [e435502]
- Updated dependencies [ecc9b4f]
- Updated dependencies [3d2061e]
- Updated dependencies [f8dbcfd]
- Updated dependencies [c487260]
- Updated dependencies [1b16b05]
- Updated dependencies [c941e11]
- Updated dependencies [663dbca]
- Updated dependencies [1dfc827]
- Updated dependencies [82e1377]
- Updated dependencies [874b620]
- Updated dependencies [fc5b48b]
- Updated dependencies [49a9053]
- Updated dependencies [a0ee361]
- Updated dependencies [1a34dfc]
- Updated dependencies [19ceb3b]
- Updated dependencies [12e6b15]
- Updated dependencies [7f32622]
- Updated dependencies [db66fab]
- Updated dependencies [cac5fed]
- Updated dependencies [c79f946]
- Updated dependencies [6e13de7]
- Updated dependencies [de8761b]
- Updated dependencies [f02985c]
- Updated dependencies [8773344]
- Updated dependencies [e4cf0a2]
- Updated dependencies [c34b261]
- Updated dependencies [407c63b]
- Updated dependencies [ffabac8]
- Updated dependencies [0429a0e]
- Updated dependencies [1b8a074]
- Updated dependencies [3be042f]
- Updated dependencies [b850354]
- Updated dependencies [7fc83e3]
- Updated dependencies [2cdd524]
- Updated dependencies [40cbb80]
- Updated dependencies [cd65755]
- Updated dependencies [b7eda01]
- Updated dependencies [3b82bec]
- Updated dependencies [3bc66f3]
- Updated dependencies [8e79fa6]
- Updated dependencies [84f4919]
- Updated dependencies [dab0d32]
- Updated dependencies [137d960]
- Updated dependencies [51a5194]
- Updated dependencies [96a4e1c]
- Updated dependencies [1ea2643]
- Updated dependencies [5b98d88]
- Updated dependencies [71a3880]
- Updated dependencies [8b34a70]
- Updated dependencies [e1418c1]
- Updated dependencies [f90de7a]
- Updated dependencies [04a9123]
- Updated dependencies [d312da9]
- Updated dependencies [fef7709]
- Updated dependencies [df72c1b]
- Updated dependencies [7ba7692]
- Updated dependencies [26ffcb1]
- Updated dependencies [d0ecc3b]
- Updated dependencies [1061c61]
- Updated dependencies [dcbc9a6]
- Updated dependencies [89dffad]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [c0a96ed]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [3357a24]
- Updated dependencies [8f637fe]
- Updated dependencies [a214433]
- Updated dependencies [c087a03]
- Updated dependencies [c12fbdd]
- Updated dependencies [35d0ed2]
- Updated dependencies [ed0c118]
- Updated dependencies [617d557]
- Updated dependencies [8654050]
- Updated dependencies [9f0cd25]
- Updated dependencies [a26f3ff]
- Updated dependencies [83f3f17]
- Updated dependencies [b9bcc37]
- Updated dependencies [3d8ac4f]
- Updated dependencies [f0c3a97]
- Updated dependencies [058ab49]
- Updated dependencies [0e91235]
- Updated dependencies [bbc8b00]
- Updated dependencies [e5cd574]
- Updated dependencies [a9cdefb]
- Updated dependencies [bc14365]
- Updated dependencies [cda8802]
- Updated dependencies [6a318a2]
- Updated dependencies [4b50c2e]
- Updated dependencies [daf50bb]
- Updated dependencies [67f673c]
- Updated dependencies [640d5f9]
- Updated dependencies [c21e757]
- Updated dependencies [73cc7be]
- Updated dependencies [27342ed]
- Updated dependencies [f981e0e]
- Updated dependencies [13d304a]
- Updated dependencies [b3ed5a8]
- Updated dependencies [e15f44a]
- Updated dependencies [58cd18d]
- Updated dependencies [e7eedf7]
- Updated dependencies [33e8b13]
- Updated dependencies [ebb175a]
- Updated dependencies [f740ce0]
- Updated dependencies [f71b2f0]
- Updated dependencies [cdaafd2]
- Updated dependencies [a8c5383]
- Updated dependencies [acf6297]
- Updated dependencies [3924fdf]
- Updated dependencies [90a72b3]
- Updated dependencies [43e8d62]
- Updated dependencies [ca6b61b]
- Updated dependencies [46015a9]
- Updated dependencies [3965282]
- Updated dependencies [8774649]
- Updated dependencies [53a5e3e]
- Updated dependencies [27a0c43]
- Updated dependencies [08128a2]
- Updated dependencies [9f96835]
- Updated dependencies [93c070a]
- Updated dependencies [d338539]
- Updated dependencies [df50f34]
- Updated dependencies [89315ce]
- Updated dependencies [f6708fb]
- Updated dependencies [1ce16e4]
- Updated dependencies [0021454]
- Updated dependencies [9247715]
- Updated dependencies [274f3a2]
- Updated dependencies [3ab18c8]
- Updated dependencies [15428bd]
- Updated dependencies [f19fe6d]
- Updated dependencies [d5a63a5]
- Updated dependencies [09cf707]
- Updated dependencies [c2eeb93]
- Updated dependencies [06b8015]
- Updated dependencies [a0b32aa]
- Updated dependencies [101f479]
- Updated dependencies [e28c864]
- Updated dependencies [0186f13]
- Updated dependencies [fc32f68]
- Updated dependencies [8f0048d]
- Updated dependencies [fe2471e]
- Updated dependencies [5b83b84]
- Updated dependencies [9fa80d8]
- Updated dependencies [e7945d2]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [15428bd]
- Updated dependencies [5ba727d]
- Updated dependencies [63e4a8c]
- Updated dependencies [e21975f]
- Updated dependencies [ee0802f]
  - @objectstack/spec@19.1.0

## 19.0.0

### Minor Changes

- 51b67f1: feat(refusals)!: one refusal names several declared reasons, each in the person's language
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered refusal-reasons-list-literal-judged -->
  
  **BREAKING** accept-set narrowing beside a widening, shipped as `minor`. The widening is the new `reasons` list below. The narrowing is what that list makes of a `reasons` key that was ignored before: three sources that save and run on the previous release are refused now (see the migration at the end).
  
  A hook or a `script` action that declares `refusals` can now refuse with several declared sentences at once, for example when it checks a whole selection and refuses all of it. Under one declared code it throws an ordered list of the code's declared reasons, each with its own `params`, instead of one `reason`:
  
  ```js
  throw { code: 'SUBMIT_REFUSED', params: { count }, reasons: [
    { reason: 'on_report', params: { name: 'Taxi 12' } },
    { reason: 'approved', params: { name: 'Hotel 7' } },
  ] };
  ```
  
  - Each listed reason's sentence is picked in the caller's locale and its holes are filled from that reason's own `params`, as a single reason's sentence is. The answer's `userMessage` is those sentences joined by a line break, in the order thrown, then the code's own `message` as the last line (its holes are filled from the throw's top-level `params`). The code's status and the code on the wire are unchanged.
  - Every door that answers the refusal also carries each listed reason's sentence structured, as `details.refusals: [{ reason, message }, …]`. The `/data` door bounds `userMessage` at 500 characters as before, and `details.refusals` is not bounded, so each listed line stays whole there. The closing line (the code's own `message`) is not on `details.refusals`: on a list long enough that `/data` cuts `userMessage`, the closing line is lost on that door. A client that renders the list reads the lines from `details.refusals`.
  - Every listed reason must be one the code declares under `reasons`. One that is not makes the whole throw the loud `500` fault naming the hook or action, the code and the reason. Under a code that declares no `reasons`, every listed reason is undeclared. A literal list in the source (`throw { code, reasons: [{ reason: 'x' }] }`, or `e.reasons = [{ reason: 'x' }]` on an error the body throws) is refused when the hook or action is saved. Only a `reasons` key that is a direct member of the thrown object is a list; one nested deeper (`params: { reasons: [ … ] }`) is the body's own data, as before.
  - A throw that carries both a `reason` and a `reasons` list, an empty list, or a `reasons` value that is not a list of `{ reason, params? }` is the same loud fault.
  - The sandboxed body and the in-process hook handler read the list the same way and answer byte-identically.
  
  The catalogue entry (`message`, `status`, `reasons`, `params`) and the translation keys do not change, so no `os i18n` key is added. A throw with one `reason`, or none, is answered exactly as before.
  
  New exports: `@objectstack/spec` adds `isUndeclaredThrownReason`, `unreadableHookRefusalListAtRun`, `unreadableActionRefusalListAtRun` and the `HookRefusalThrownReason` and `RefusalListProblem` types (`data`); `hookRefusalReasonsThrownIn` now answers `HookRefusalThrownReason[]` (a listed pair carries `listed: true`). `@objectstack/types` adds `declaredRefusalLines` and the `DeclaredRefusalLine` type. `@objectstack/runtime` adds no export; its `SandboxError` gains an optional `refusals`, the list the doors read.
  
  **Migration (FROM → TO).** Each row was accepted and answered as if the `reasons` key were absent; it is refused now.
  
  | FROM (accepted before, refused now) | Where it is refused | TO |
  |:---|:---|:---|
  | A literal `throw { code: 'X', reasons: [{ reason: 'y' }] }` where `X` declares no `reasons` (a literal `y` under a code that declares `reasons` without it was already refused) | At save: `HookSchema` / `ActionSchema` at `body.source` (the metadata save door, `defineStack`, `os validate`, compile, an artifact's parse) | Declare `reasons` on `X` with `y` and its `message`, or remove the `reasons` key |
  | `e.code = 'X'; e.reasons = [{ reason: 'y' }]; throw e` with `y` undeclared under `X` | At save, as above | Declare `y` under `refusals.X.reasons`, or remove the `e.reasons` assignment |
  | A body that throws a declared code with a `reasons` property of its own: an empty list, a value that is not a list of `{ reason, params? }`, a list beside a `reason`, or a list naming an undeclared reason | At run: the loud `500` fault naming the hook or action and the code, where the declared sentence and status answered before | Rename the body's own property (for example to `items`, or put it under `params`), or throw it as the declared list |
  
  One-line fix: a `reasons` key on a thrown refusal is now the declared list, so name only reasons the code declares there, or rename the key.

### Patch Changes

- 9abc732: fix(share-links): the share-link page names the shared object by its label in the reader's language and no longer lists the fields the object hides
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `GET /api/v1/share-links/{token}/resolve` answers two more facts, on both of its mounts (the sharing plugin's route and the runtime dispatcher's `/share-links` domain):
  
  - `link.object_label` — the shared object's label in the request's locale: the request's `Accept-Language` top tag, else the i18n service's default locale, translated the way `GET /meta/object/NAME` translates it: the translation bundle over the served `label`, with the deployment's fallback locale and authored language, and the object's packaged declaration read through the metadata protocol. A renamed object therefore keeps its rename and is not given the bundle's translation of its old label. With no i18n service, or no bundle entry for that locale, the served label is served. An object that declares no label carries no `object_label`.
  - `fields[NAME].hidden: true` — for a field the object declares hidden, including the injected scope and queue columns, which are hidden at their source. A field that is not hidden carries no `hidden` key.
  
  Both public share-link routes (`/resolve` and `/messages`), on both mounts, now answer `Vary: X-Share-Password, X-Share-Password-Encoding, Accept-Language` (the new `SHARE_LINK_PUBLIC_VARY` in `@objectstack/types`). Before, they sent only the two password headers. They still send `Cache-Control: no-store`.
  
  `ShareLinkResolvedLink` and `ShareLinkFieldDisplay` (`@objectstack/types`) gain the two optional keys, and `buildShareLinkResolveAnswer` takes an optional fourth argument with the request's `Accept-Language` value, the i18n service and the metadata protocol. `registerShareLinkRoutes` (`@objectstack/plugin-sharing`) takes optional `i18n` and `protocol` resolvers, which `SharingServicePlugin` wires to the kernel's `i18n` and `protocol` services.
  
  The console's share-link page (`@object-ui/console`) titles the page with the label ("Shared Client Brief"), falling back to the object's name from a server that does not send one, and leaves off every field the answer marks hidden, as the record page does. Its resolve and messages requests state the console's UI language as `Accept-Language`, so the label arrives in the language the rest of the page is in.
  
  Nothing to migrate: a caller that reads neither key is unaffected.
- 9c57bd2: refactor(studio): every Studio address comes from one builder; no address changes
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Studio redesign groundwork (#36895, epic #36890). Every place that produced a `/studio...` URL now calls one builder, so a later change can move an item type to its metadata address in one place. Every address is byte-for-byte what it was: no link, bookmark or redirect changes.
  
  - **Console.** `studioAddress.ts` in `@object-ui/app-shell` builds every Studio address: the landing, a package, a pillar, an item (`studioItemPath`), the "All metadata" area, and the draft review links. `studioAddressTable.ts` lists every address family, every `?surface=` spelling and every query parameter, with what each becomes on the metadata address. The retired `/interfaces` redirect keeps exactly the parameters that table marks. New exports from `@object-ui/app-shell`: `STUDIO_ROOT_PATH`, `STUDIO_HOME_PILLAR`, `studioLandingPath`, `studioPackagePath`. Existing exports keep their names and values.
  - **Server.** `studioChangesReviewLink` and `studioItemReviewLink`, new in `@objectstack/types`, build the review links that `os meta register` prints and that the MCP authoring tools return after a draft save. The text an AI is handed is unchanged.
  - **Guards.** A test under `ui/` refuses a hand-built Studio address in any ui source. A test in `@objectstack/types` refuses one in any server package, and holds the review links quoted by the `objectstack-mcp-build` skill's evals equal to what the builder returns.
- 8d60333: fix(service-record-context): get_record_context leaves out a related child the caller is not served, and both MCP doors hand over the caller's queryable fields and their page cap
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  ADR-0160 D3 "Object level", as amended, and its second amendment. No pack, key or code changes. The published surface widens by optional members only: `RecordContextDoor.pageCap?()`, and `StdioDataBridgeDeps.security` may carry `getQueryableFields`; `@objectstack/types` adds `resolveQueryReadPageCap`.
  
  - **A related child this caller is not served is left out, not refused.** The answer carries the root and every served section, with the one `not_visible` note, and names the child nowhere; nothing of the child is read after its object-level judgement, its published definition included. A child is still refused whole, as before, when a gate refuses it for everyone: the read guard, or API exposure — which is now asked before the served definition, so a child whose package is disabled (`OBJECT_PACKAGE_DISABLED`, which also serves its object to nobody) keeps its `PERMISSION_DENIED` refusal. A served-definition read that fails refuses the call, unnamed, and is never read as a narrowing.
  - **Both doors supply `queryableFieldsOf`.** The `/mcp` door and the stdio door now hand the executor the security service's `getQueryableFields` answer for the caller they resolved, so a related list's `where` or `orderBy` is judged on that answer before the read. A field outside it drops the section with the note, and is never refused by the engine's guard; a masked field this caller is served whole (its unmask capability held) is now filtered and sorted on, where the fallback dropped the section.
  - **A door's page cap is a stated cut.** A door may report its page cap (`pageCap`, optional); the executor then asks a related list for at most that many rows, cuts the list one row under it, and states the cut. Both doors report the deployment's smaller read limit (`OS_DATA_MAX_PAGE_SIZE`, `OS_DATA_QUERY_ROW_BUDGET`). Before, under a maximum page size below a list's cut plus its probe row, the `/mcp` door refused the whole call `MAX_RECORDS_EXCEEDED` and the stdio door read the full list.
  - The `related_truncated` note kind's doc line, and the `rows` and `truncated` descriptions of a related list in the tool's output schema, now say a list is cut at its entry's `limit`, at the row cap, or below either at the door's page cap.
  - `@objectstack/types` exports `resolveQueryReadPageCap()`: the smaller of `OS_DATA_MAX_PAGE_SIZE` and `OS_DATA_QUERY_ROW_BUDGET`, `undefined` when neither is set. Both doors answer `pageCap` from this one function, so they cut at the same row.
- 6b7b305: fix: the 5xx fault log and `ObjectLogger` print an error's `cause` chain
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A server fault thrown with the original error on `cause` used to log the wrapper's message and stack only, so the root cause was missing from the operator's line. `logServerFault` (`@objectstack/types`) now prints the chain as `causes` beside `stack` on its console fallback, and `ObjectLogger` (`@objectstack/core`) prints it as `error.causes` for every `logger.error` / `logger.fatal` that passes an error. Each link carries its message and stack; a cycle stops at the first repeat and a chain stops after five links, each saying so in a last link. Nothing reaches a response body.
  
  `@objectstack/service-record-context` drops the `Caused by:` suffix it appended to a failed read's stack, since the fault line now renders the `cause` itself.
- 98099ea: fix: an error answer whose body carries a `userMessage` sends `Vary: Accept-Language`
  
  Clause-②: yes (widening) — `@objectstack/types` gains the exports `LOCALIZED_ANSWER_VARY` and `answerVariesByLanguage`
  Metadata-protocol: none
  
  A refusal's `userMessage` is written in the caller's language: the request's `Accept-Language` first, then the workspace default. The by-id read `GET /api/v1/data/:object/:id` answers a missing or unreadable record with `404 RECORD_NOT_FOUND` and such a sentence, and a `404` is cacheable by default. The answer did not say it depends on the request's language, so a cache could hand one caller's language to another.
  
  Every exit that renders a refusal body now adds `Accept-Language` to `Vary` when that body carries a `userMessage`, whatever the status:
  
  - **`@objectstack/rest`.** The `/data` read routes (`GET /data/:object` and `GET /data/:object/:id`).
  - **`@objectstack/hono`.** `createHonoApp`'s two catch arms, for a declared throw.
  - **`@objectstack/runtime`.** The dispatcher plugin's exit for a throw that leaves `dispatch()`.
  
  The token is appended, so a `Vary` another layer writes (`Origin`, `Accept-Encoding`) keeps its tokens. A refusal without a `userMessage` is unchanged. `@objectstack/types` exports the one predicate the three exits ask, `answerVariesByLanguage(body)`, which reads the flat body and the nested ADR-0112 body alike, and the header token `LOCALIZED_ANSWER_VARY`. Nothing to migrate.
- da08375: fix(runtime): the mounted-but-unimplemented `501` of `/ai`, `/automation`, `/notifications`, `/ui` and a custom flow endpoint answers in the request's language
  
  Clause-②: yes (widening) — `@objectstack/spec` `BUILTIN_OPERATION_MESSAGES` gains `capability_unavailable_install`, `capability_unavailable_unshipped`, `capability_unavailable_ui`, `capability_unavailable_ai` and `capability_unavailable_search` in every locale; `@objectstack/runtime` `HttpDispatcherResult.response` gains the optional, never-written `faultLogMessage`
  Metadata-protocol: none
  
  When a dispatcher domain's route is mounted and nothing implements the capability behind it, it answers `501 NOT_IMPLEMENTED` with the remedy sentence discovery reports for the slot. That sentence was fixed English for every reader. It now follows the request's top `Accept-Language` tag, as the other domain `501`s already do, and carries `Vary: Accept-Language`, so a shared cache cannot hand one reader's language to the next. The same holds for a custom API endpoint whose flow target finds no automation service.
  
  - The English sentence, the status and `error.code` are unchanged byte for byte. A request with no `Accept-Language`, or with a language the catalog does not carry, reads exactly the English it read before.
  - Discovery's `services.<slot>.message` stays English: it is read by SDKs, codegen and AI clients, and a host-level `/discovery` has no request to read a language from. A pin holds the `501`'s English equal to `serviceUnavailableMessage(slot)` for every slot, so the two still name the same remedy.
  - The operator's fault log stays English: the one line a declared capability absence earns per route per process prints the English sentence whatever language the first request asked for.
  - zh-CN now says 「定制包」 for the customization package in the three operation sentences that said 「定制软件包」, the term the console uses.
  
  Nothing to migrate.
- bd46e3d: fix(runtime,hono): an error answer a dispatcher domain returns with a `userMessage` says it varies by `Accept-Language`
  
  Clause-②: no
  Metadata-protocol: none
  
  An error answer whose body carries a `userMessage` is in the caller's language, so it now carries `Vary: Accept-Language`, as the thrown refusals already do. This covers the answers a dispatcher domain catches and composes itself: `HttpDispatcher.errorFromThrown`, a `deps.error` call carrying a `userMessage` (the automation resume and trigger doors' `FLOW_FAILED`), the `/actions` door, and the dispatch foot's marked `PERMISSION_DENIED`. Both exits that send such an answer ask the body: `@objectstack/runtime`'s dispatcher plugin and `@objectstack/hono`'s `createHonoApp`. The token is appended, so a `Vary` that CORS, compression or the route writes keeps its own tokens. Status codes, error codes and bodies are unchanged, and an answer with no `userMessage` gets no new header.
- 6c5a317: Clause-②: no
  Metadata-protocol: none
  
  A `/data` create, update, delete or query refusal that carries a `userMessage` now sends `Vary: Accept-Language`, as the `/data` reads and the runtime dispatcher already did. A shared cache in front of those routes can no longer hand one caller's refusal sentence, in its language, to a caller asking in another. Status, code and body are unchanged. In `@objectstack/types`, the `answerVariesByLanguage` module note now names the `/data` CRUD and query routes as asking it (comment only).
- 1dccbb1: Clause-②: no
  Metadata-protocol: none
  
  A refusal carrying a `userMessage` now says it varies by `Accept-Language` on four more REST routes: the record field projection (`GET /data/:object/:id/field-access`), the record page (`POST /data/:object/:id/page`), the global search (`GET /search`) and the public form submit (`POST /forms/:slug/submit`). The status, code and body are unchanged; the header is added in the multi-value form the hosts append, so a `Vary` another layer sets keeps its tokens. Before, a shared cache in front of these routes could serve one caller's localized sentence (the localized `404 RECORD_NOT_FOUND`, a hook refusal's own message) to a caller asking in another language. The API-key credential refusal on `sys_api_key` writes carries no `userMessage` and is unchanged. In `@objectstack/types`, the `answerVariesByLanguage` docblock now names these exits among the ones that ask it.
- b993a58: Clause-②: no
  Metadata-protocol: none
  
  A refusal carrying a `userMessage` now says it varies by `Accept-Language` on every REST route that answers its errors through the shared route error exit: the metadata reads and writes, the batch and bulk writes (`/batch`, `createMany`, `updateMany`, `deleteMany`), the data actions (clone, import, export), the approval and UI routes. The status, code and body are unchanged; the header is added in the multi-value form the hosts append, so a `Vary` another layer sets keeps its tokens. Before, a shared cache in front of these routes could serve one caller's localized sentence (the localized `404 RECORD_NOT_FOUND`, a hook refusal's own message) to a caller asking in another language. A refusal with no `userMessage` gets no `Vary` from this exit.
  
  In `@objectstack/types`, the who-asks note beside `LOCALIZED_ANSWER_VARY` now names the shared REST route error exit (`handleRouteError`) among the exits that ask the body; the note is documentation only, with no change to an export or its behaviour.
- a5e71ae: Clause-②: yes (widening)
  Metadata-protocol: none
  
  `sendError` now says `Vary: Accept-Language` when the nested error envelope it writes carries a `userMessage`, so every REST door that re-sends a classified, localized refusal through it says its answer varies by language: Change Owner (single and bulk, including the missing record's localized `404 RECORD_NOT_FOUND`), the recycle bin, the packages routes and the analytics batch (whose house-envelope wrapper now forwards headers to the response). Before, a shared cache in front of these doors could serve one caller's localized sentence to a caller asking in another language. The status, code and body are unchanged; the header is added in the multi-value form the hosts append, so a `Vary` another layer sets keeps its tokens. A refusal with no `userMessage` gets no `Vary`.
  
  `EnvelopeResponse` gains an optional `header(name, value)` member, the shape `IHttpResponse.header` already has; a response object without it still satisfies the interface and simply gets no header.
- 2d6102c: fix: a `409 FORM_ADDRESS_TAKEN` refusal names the form that holds the address as data, in `details.holder`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A `form` write left open on a public address another form holds is refused `409 FORM_ADDRESS_TAKEN`, as before, and the refusal now carries the holding form beside its message: `details.holder` is `{ name, packageId }` (`packageId` is `null` for a form bound to no package). Both doors that answer a metadata save carry it: `RestServer`'s `PUT /meta/:type/:name` in its flat body (`details.holder`) and the runtime dispatcher's `/meta` door in the nested envelope (`error.details.holder`). `@objectstack/types` exports the one recogniser, `formAddressRefusalHolder(error)`, and `resolveThrownHttpError` answers it in `details`. Setup's Public forms page names the holder from the refusal, so a list read before another form took the address no longer names the wrong form.
  
  Widening: `@objectstack/types` gains two exports, `formAddressRefusalHolder` and the `FormAddressRefusalHolder` type, and the `409 FORM_ADDRESS_TAKEN` body of both doors gains the `details.holder` member.
- 28d9947: fix(types): a write refused under `strictReadonlyWrites` is answered `403 FIELD_NOT_ACCESSIBLE`, not `404 OBJECT_NOT_FOUND`; plus record-lock and audit retention texts
  
  Clause-②: no
  Metadata-protocol: none
  
  - **@objectstack/types:** the shared data-error classification now reads the engine's `ERR_READONLY_FIELD_REJECTED` refusal by its code and answers `403 FIELD_NOT_ACCESSIBLE`, naming the object and the read-only fields, the same answer the record-file door and the change-owner verb already give it. Before, the engine's sentence quoted the object and said "not", so the unknown-object text heuristic answered `404 OBJECT_NOT_FOUND` ("Object 'X' is not registered"). No public data door passes `strictReadonlyWrites` without translating the refusal itself, so this reaches in-process callers that let the refusal through.
  - **@objectstack/plugin-approvals:** the data layer's lock read no longer reads a line object's foreign keys a second time for the approval-passage check when none of its masters declares `closedStates` (no such master can be in a passage). Answers are unchanged.
  - **@objectstack/plugin-audit:** the README now says that a permanent delete (the recycle bin's purge) does not erase the copies of a record's field values in the audit log, the activity feed or notifications, and how long each one lasts.
  - **@object-ui/plugin-report:** the package README documented `ReportBuilder` as removed in the 9.0 cutover while the package exports it. It now documents the exported builder and its props, including the `emptySource` slot (a host block under the data source picker, handed `pickSource`), and keeps the removal note for the pre-9.0 authoring parts that are really gone (`ScheduleConfig`, `ChartConfig`, the column and grouping editors, the drill-handler helpers).
- c059e60: Clause-②: yes (widening) — `@objectstack/types` gains root exports (`FLOW_RUNTIME_STATE_KEY`, `flowRuntimeStateOf`, `FlowRuntimeStateAnswer`), and the open door's `get_metadata_item` answer on a flow gains the key `runtimeState`; nothing that was accepted is refused, and no key a caller sends is added
  Metadata-protocol: none
  
  An MCP definition reader now says when an admin has switched a flow off. The open authoring door's `get_metadata_item` answers a flow with `runtimeState: { enabled }`, the engine's own reading (the one `GET /automation/_status` serves), placed ahead of the item; the switch moves only that bit and leaves the definition, `status: 'active'` included, as it was, so before this a switched-off approval read as running. The app-docs answer-order text sent on `initialize` (`packageDocAnswerRule`) now tells the agent that `runtimeState.enabled: false` means the process is switched off and does not run. `@objectstack/types` exports the key and the reading (`FLOW_RUNTIME_STATE_KEY`, `flowRuntimeStateOf`) for a host's own reader.
- Updated dependencies [2fa5aec]
- Updated dependencies [18cba2c]
- Updated dependencies [1a55571]
- Updated dependencies [c7478b3]
- Updated dependencies [0296d97]
- Updated dependencies [8236d9b]
- Updated dependencies [1d28405]
- Updated dependencies [b02484e]
- Updated dependencies [7a3f86c]
- Updated dependencies [80ff391]
- Updated dependencies [52a2398]
- Updated dependencies [b503291]
- Updated dependencies [f38a3ca]
- Updated dependencies [1cbcf46]
- Updated dependencies [1c05546]
- Updated dependencies [38f702c]
- Updated dependencies [42b4d09]
- Updated dependencies [22e1089]
- Updated dependencies [4ffe9d3]
- Updated dependencies [e606bab]
- Updated dependencies [9670e99]
- Updated dependencies [8455490]
- Updated dependencies [c2a3e61]
- Updated dependencies [b38e133]
- Updated dependencies [34f7078]
- Updated dependencies [f796089]
- Updated dependencies [8f49499]
- Updated dependencies [b68f9ae]
- Updated dependencies [2e9e1ac]
- Updated dependencies [8e46424]
- Updated dependencies [f4dbcc2]
- Updated dependencies [9c29d73]
- Updated dependencies [4d5cfa9]
- Updated dependencies [0739dee]
- Updated dependencies [0b539b6]
- Updated dependencies [bb76b8c]
- Updated dependencies [89364b4]
- Updated dependencies [dfc6bbf]
- Updated dependencies [97b9d1e]
- Updated dependencies [0f29688]
- Updated dependencies [5ecf937]
- Updated dependencies [2df9691]
- Updated dependencies [f19e6c6]
- Updated dependencies [feb9b79]
- Updated dependencies [b7d2474]
- Updated dependencies [50f85e9]
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [cf4d9b2]
- Updated dependencies [d9bc148]
- Updated dependencies [9062756]
- Updated dependencies [c42a045]
- Updated dependencies [d33183a]
- Updated dependencies [d578952]
- Updated dependencies [cdb327f]
- Updated dependencies [6ffa816]
- Updated dependencies [09ba0c7]
- Updated dependencies [b863d2b]
- Updated dependencies [e75a528]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [be2df75]
- Updated dependencies [61722e9]
- Updated dependencies [f6902e9]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [e6fa510]
- Updated dependencies [99ece3c]
- Updated dependencies [2495486]
- Updated dependencies [16a96ac]
- Updated dependencies [f4de1de]
- Updated dependencies [53c9575]
- Updated dependencies [7411f9b]
- Updated dependencies [e114324]
- Updated dependencies [f71d488]
- Updated dependencies [f44758b]
- Updated dependencies [f7b172f]
- Updated dependencies [a0b01fa]
- Updated dependencies [5d2ce34]
- Updated dependencies [ab04434]
- Updated dependencies [59392ed]
- Updated dependencies [74a15cb]
- Updated dependencies [c99156e]
- Updated dependencies [c8e9bec]
- Updated dependencies [7ee7a61]
- Updated dependencies [9b6db73]
- Updated dependencies [f98f18c]
- Updated dependencies [401eb44]
- Updated dependencies [29f1280]
- Updated dependencies [eb7ad70]
- Updated dependencies [de25d58]
- Updated dependencies [fe19096]
- Updated dependencies [4fb7169]
- Updated dependencies [d953558]
- Updated dependencies [af566c2]
- Updated dependencies [81f2ff8]
- Updated dependencies [cedc094]
- Updated dependencies [bb1c55d]
- Updated dependencies [d7c257e]
- Updated dependencies [40e22f1]
- Updated dependencies [5dbcc02]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
- Updated dependencies [0a1b69c]
- Updated dependencies [2e07e61]
- Updated dependencies [643fe3b]
- Updated dependencies [0a3dd40]
- Updated dependencies [6b51822]
- Updated dependencies [f3c9d42]
- Updated dependencies [8df7bf2]
- Updated dependencies [170ca48]
- Updated dependencies [d33bf5a]
- Updated dependencies [ad3d04f]
- Updated dependencies [236c804]
- Updated dependencies [c261a7c]
- Updated dependencies [58570d8]
- Updated dependencies [f548bdc]
- Updated dependencies [e72f2aa]
- Updated dependencies [f2a990b]
- Updated dependencies [a23164e]
- Updated dependencies [8c5a81e]
- Updated dependencies [81c68b3]
- Updated dependencies [6db1dc2]
- Updated dependencies [78437e2]
- Updated dependencies [751e839]
- Updated dependencies [ed4d322]
- Updated dependencies [eb683b8]
- Updated dependencies [c06dac7]
- Updated dependencies [0628e08]
- Updated dependencies [b7fe94a]
- Updated dependencies [0b2118f]
- Updated dependencies [ad65d82]
- Updated dependencies [cb5a975]
- Updated dependencies [92e0475]
- Updated dependencies [ad92dfd]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [7c9b22b]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [543585d]
- Updated dependencies [70194ff]
- Updated dependencies [0002eaf]
- Updated dependencies [7a5ae65]
- Updated dependencies [70d07fd]
- Updated dependencies [73f2cf4]
- Updated dependencies [60e79ed]
- Updated dependencies [561fe12]
- Updated dependencies [595844b]
- Updated dependencies [f722411]
- Updated dependencies [28588d0]
- Updated dependencies [3b58921]
- Updated dependencies [c45dd80]
- Updated dependencies [48c5484]
- Updated dependencies [cb2d6aa]
- Updated dependencies [d463c46]
- Updated dependencies [7501d0c]
- Updated dependencies [58b513a]
- Updated dependencies [acf3b33]
- Updated dependencies [45ef94e]
- Updated dependencies [573a376]
- Updated dependencies [cbc06ff]
- Updated dependencies [8f141a2]
- Updated dependencies [d24e4ab]
- Updated dependencies [f66340a]
- Updated dependencies [fed637c]
- Updated dependencies [4997cae]
- Updated dependencies [7e1b2b9]
- Updated dependencies [37c9ccb]
- Updated dependencies [7a7ab47]
- Updated dependencies [c23e556]
- Updated dependencies [08f4bad]
- Updated dependencies [c3a4a30]
- Updated dependencies [70f454a]
- Updated dependencies [8644ce7]
- Updated dependencies [8aecf6d]
- Updated dependencies [b4c99b8]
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
- Updated dependencies [00aa574]
- Updated dependencies [d95d34f]
- Updated dependencies [76eea0f]
- Updated dependencies [84b1e0c]
- Updated dependencies [151e812]
- Updated dependencies [6210a08]
- Updated dependencies [81c1ae9]
- Updated dependencies [51b67f1]
- Updated dependencies [66452df]
- Updated dependencies [4f9a3f8]
- Updated dependencies [1cda7ea]
- Updated dependencies [43ae80e]
- Updated dependencies [5078f2f]
- Updated dependencies [01967c3]
- Updated dependencies [5078f2f]
- Updated dependencies [8b1841f]
- Updated dependencies [012f0a1]
- Updated dependencies [dedc16c]
- Updated dependencies [227e952]
- Updated dependencies [422df61]
- Updated dependencies [06c1f54]
- Updated dependencies [489d9fe]
- Updated dependencies [c349576]
- Updated dependencies [c063734]
- Updated dependencies [0439a04]
- Updated dependencies [5bf7242]
- Updated dependencies [f92d271]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
- Updated dependencies [3d4f423]
- Updated dependencies [d7f299c]
- Updated dependencies [f9fda2a]
- Updated dependencies [91138ec]
- Updated dependencies [9981f27]
- Updated dependencies [87af66e]
- Updated dependencies [3801775]
- Updated dependencies [40570d6]
- Updated dependencies [3c617a2]
- Updated dependencies [f42afe7]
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
- Updated dependencies [5cf9941]
- Updated dependencies [204356a]
- Updated dependencies [59571b2]
- Updated dependencies [c94191d]
- Updated dependencies [ebac615]
- Updated dependencies [d58bf7a]
- Updated dependencies [dbe0716]
- Updated dependencies [3550665]
- Updated dependencies [98b17fe]
- Updated dependencies [148c6eb]
- Updated dependencies [bebc2cf]
- Updated dependencies [8d60333]
- Updated dependencies [db46566]
- Updated dependencies [0a71cde]
- Updated dependencies [c279520]
- Updated dependencies [038ccf5]
- Updated dependencies [2776e88]
- Updated dependencies [c3da753]
- Updated dependencies [9a65a48]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [579b857]
- Updated dependencies [50b4bf8]
- Updated dependencies [91875c7]
- Updated dependencies [1bc265f]
- Updated dependencies [39fafc0]
- Updated dependencies [ee2ffca]
- Updated dependencies [b1490f2]
- Updated dependencies [44ccf94]
- Updated dependencies [1dbf19a]
- Updated dependencies [7d6742a]
- Updated dependencies [14badad]
- Updated dependencies [f4d6bc5]
- Updated dependencies [3e87d7b]
- Updated dependencies [f07d63a]
- Updated dependencies [709a087]
- Updated dependencies [fd9ac00]
- Updated dependencies [54dc93a]
- Updated dependencies [3c53b85]
- Updated dependencies [56c9cae]
- Updated dependencies [5df10ec]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [7b68db9]
- Updated dependencies [c826e8a]
- Updated dependencies [8fbae19]
- Updated dependencies [d2caaec]
- Updated dependencies [319b06f]
- Updated dependencies [b620c4b]
- Updated dependencies [7870900]
- Updated dependencies [3ffa92d]
- Updated dependencies [0b87f12]
- Updated dependencies [2db5c6c]
- Updated dependencies [9609c13]
- Updated dependencies [cd10d6a]
- Updated dependencies [da08375]
- Updated dependencies [b316afa]
- Updated dependencies [8b47659]
- Updated dependencies [86ce7a3]
- Updated dependencies [d769237]
- Updated dependencies [49c09ed]
- Updated dependencies [fea0712]
- Updated dependencies [9cbb41b]
- Updated dependencies [08a1a89]
- Updated dependencies [8db60b1]
- Updated dependencies [f9c6f92]
- Updated dependencies [a145e24]
- Updated dependencies [d59478f]
- Updated dependencies [6e2a8f2]
- Updated dependencies [a7f7f3f]
- Updated dependencies [34daac1]
- Updated dependencies [03f39cc]
- Updated dependencies [898b056]
- Updated dependencies [9da8804]
- Updated dependencies [cf4d9b2]
- Updated dependencies [216524a]
- Updated dependencies [c665d05]
- Updated dependencies [d95948d]
- Updated dependencies [d994002]
- Updated dependencies [7971d24]
- Updated dependencies [a549983]
- Updated dependencies [ba2d960]
- Updated dependencies [945334e]
- Updated dependencies [4fd11b9]
- Updated dependencies [b29b77a]
- Updated dependencies [f4d02e6]
- Updated dependencies [f19ee34]
- Updated dependencies [91fc398]
- Updated dependencies [c1fb1fe]
- Updated dependencies [a5fe764]
- Updated dependencies [d042837]
- Updated dependencies [af457fe]
- Updated dependencies [c35318c]
- Updated dependencies [babd67f]
- Updated dependencies [62eecbc]
- Updated dependencies [e542b7b]
- Updated dependencies [0d68ce2]
- Updated dependencies [4b57756]
- Updated dependencies [0346b57]
- Updated dependencies [f13adae]
- Updated dependencies [e6b424b]
- Updated dependencies [8338d07]
- Updated dependencies [58695bb]
- Updated dependencies [94b3463]
- Updated dependencies [5704d13]
- Updated dependencies [d316627]
- Updated dependencies [f576dee]
- Updated dependencies [643519b]
- Updated dependencies [9e0ca91]
- Updated dependencies [3872243]
- Updated dependencies [147f389]
- Updated dependencies [d7d4605]
- Updated dependencies [c8b1dbb]
- Updated dependencies [f950e92]
- Updated dependencies [fc198b2]
- Updated dependencies [44d0f88]
- Updated dependencies [1095535]
- Updated dependencies [dbf6d27]
- Updated dependencies [951cd61]
- Updated dependencies [c69722e]
- Updated dependencies [51a31e0]
- Updated dependencies [aca32d2]
- Updated dependencies [7f72b49]
- Updated dependencies [a294369]
- Updated dependencies [3af1b4b]
- Updated dependencies [301a378]
- Updated dependencies [b9292dd]
- Updated dependencies [d78a817]
- Updated dependencies [4374517]
- Updated dependencies [fb32a1c]
- Updated dependencies [84d209d]
- Updated dependencies [77d1564]
- Updated dependencies [1a3eb7f]
- Updated dependencies [1fe9c62]
- Updated dependencies [93e0354]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [0c45d66]
- Updated dependencies [c19307a]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [1e0063f]
- Updated dependencies [1536c07]
- Updated dependencies [08255e0]
- Updated dependencies [93a189f]
- Updated dependencies [69061e8]
- Updated dependencies [1a66d75]
- Updated dependencies [2b06762]
- Updated dependencies [f32b7d6]
- Updated dependencies [724b369]
- Updated dependencies [c9ea363]
- Updated dependencies [8c023b2]
- Updated dependencies [d07ece7]
- Updated dependencies [c99c8a5]
- Updated dependencies [ad4984f]
- Updated dependencies [5c00c57]
- Updated dependencies [f00ab66]
- Updated dependencies [eb947b6]
- Updated dependencies [bb2c500]
- Updated dependencies [5c2a41a]
- Updated dependencies [79d7153]
- Updated dependencies [726956e]
- Updated dependencies [526d87e]
- Updated dependencies [8f241d4]
- Updated dependencies [d6508b1]
- Updated dependencies [3c0e8b4]
- Updated dependencies [5f55f96]
- Updated dependencies [54e71e9]
- Updated dependencies [3e83ef2]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [259cc46]
- Updated dependencies [ec3df88]
- Updated dependencies [14de0ff]
- Updated dependencies [6e07cd8]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [8fdb82a]
- Updated dependencies [2475dac]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [c9a2c40]
- Updated dependencies [2affdcd]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [ac67006]
- Updated dependencies [478d982]
- Updated dependencies [c385d91]
- Updated dependencies [e5d395d]
- Updated dependencies [860fa47]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [784e769]
- Updated dependencies [1602a49]
- Updated dependencies [cf323ff]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [33a4274]
- Updated dependencies [b82e007]
- Updated dependencies [04a5aaf]
- Updated dependencies [5c80f89]
- Updated dependencies [00347b5]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [1fa1195]
- Updated dependencies [bc3a0ac]
- Updated dependencies [a071255]
- Updated dependencies [01e2725]
- Updated dependencies [a5e49ac]
- Updated dependencies [5d8d69d]
- Updated dependencies [66c854d]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [98a4b0c]
- Updated dependencies [372ce7c]
- Updated dependencies [398a798]
- Updated dependencies [57357ab]
- Updated dependencies [69dd4b0]
- Updated dependencies [fd06b7a]
- Updated dependencies [69dd4b0]
- Updated dependencies [babd660]
- Updated dependencies [7d50dc8]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [64b278e]
- Updated dependencies [695b9db]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [d5be690]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
  - @objectstack/spec@19.0.0

## 18.6.0

### Patch Changes

- 62d9d0d: fix(approvals): a decision stranded by a refused next step says which refusal stranded it
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Say an approval flow's next step after the decision is an `update_record`, and a record hook refuses that write (a declared refusal, a validation rule, a permission). `POST /api/v1/approvals/requests/{id}/approve` answers `500 RESUME_FAILED`. The status code and the four #13807 facts are unchanged: the decision stands (`finalized: true`), and `runId` and `repairable` name the stranded run. The body did not say why the run stopped. The engine reported the refusal (`AutomationResult.innerRefusal` and `.userMessage`), and the approvals service dropped it before it built the error.
  
  The `RESUME_FAILED` body now also carries that refusal when there was one:
  
  - `innerRefusal`: `{ code, message }`, the same member the flow doors serve in their `FLOW_FAILED` details;
  - `userMessage`: the refusal's marked end-user text at the top level, for example a hook's declared sentence in the caller's locale.
  
  Both are absent when the run met a fault rather than a refusal. `StrandedDecisionDetails` (`@objectstack/types`) declares them as optional members, and `strandedDecisionDetails` drops a malformed one without dropping the four facts.
  
  A flow author who wants the refusal handled instead of stranded can draw a `fault` edge from that step. The engine routes the refusal down it, and the decision then answers normally. This is now pinned and documented in the approvals guide.
- 6c1f9b3: feat(studio): an installed app's action is switched on or off on the action itself, in Studio; Setup › Packaged Actions retires (ADR-0146 D4, amended 2026-11-17)
  
  Clause-②: yes (narrowing: Setup's `nav_packaged_actions` entry and its `automation:packaged-actions` console page retire, and `PackagedActionsPage` leaves the private `@object-ui/app-shell`; widening: new studio-namespace locale keys, an optional `options` argument and the exported `TurnedOffPackagedItemOptions` on `@objectstack/types`' `describeTurnedOffPackagedItem`, and `ActionActivationProjection.disabledPackageOf` plus an optional `platform` argument on `describeDisabled` in `@objectstack/objectql`)
  Metadata-protocol: none (no spec schema changes; `platform-objects` serves one fewer Setup navigation item, and one `.describe()` sentence changes)
  
  **BREAKING** for an administrator who used Setup › Packaged Actions, and for a nav entry or link that names its `automation:packaged-actions` page: the Setup entry and page are gone. An installed app's action is now switched on or off on the action itself in Studio (the object's Actions view, or a standalone action's page), and an old link to the page opens Studio. A platform action (one a kernel package ships) has no switch in the console any more; it is switched through the activation door, `POST /api/v1/actions/_activation/<object>/<action>`, and the `409 ACTION_DISABLED` message for one now says so.
  
  Before this change, the deployment's on/off switch for an installed app's actions lived on a separate Setup page, "Packaged Actions", away from where the action is read. It now sits on the action:
  
  - On the object's Actions view in Studio, a read-only app package's vendor action carries a "Switched on / off for this deployment" switch, the flow switch's twin. A switched-off action is marked in the list. A refusal is the server's sentence, shown verbatim; a caller the deployment's posture walls off sees the switch disabled with the reason.
  - A standalone `action` item's page in Studio's "All metadata" area carries the same switch.
  - The platform's own actions (any action a kernel package ships) carry no switch anywhere. When the package list cannot be read, no switch is offered.
  - Studio's landing leads to them: an app's "N switched off" count opens the switched-off action (one) or the action list (several), and when that does not land on an action (several, or flows among them), the line names each switched-off action as a link, three at most, then a "more" link to the list. An action its object holds opens on that object's Actions view (a new `?action=<name>` beside `?surface=object:<object>` in the Data pillar selects it), since an action declared inside its object has no page of its own; any other action opens its own page. The landing's "Customizations in this environment" panel links its switched-off action rows the same way.
  
  The doors are unchanged: the read is the `sys_metadata_activation` ledger, the write is `POST /api/v1/actions/_activation/:object/:action` with body `{ enabled }`.
  
  Setup › Packaged Actions is removed in the same change. A bookmark of `/apps/setup/component/automation/packaged-actions` redirects to Studio (to the package's Data pillar when the URL names `?package=`). The runtime's "turned off" sentence for a dispatched app action now points at the action in Studio, and the `disabledActions` description in `@objectstack/spec` says the same; no schema shape changes.
  
  **Platform actions already switched off.** The retired page also listed the platform's own actions (those a kernel package ships, such as `sys_user`'s Ban User), so a deployment may hold ledger rows that switch one off. Those rows stay in force: no boot or upgrade step turns them back on, and the activation door is unchanged. Because Studio has no switch for them, the `409 ACTION_DISABLED` sentence for a platform action now names the activation door instead of Studio. To find them on a deployment, as a platform operator:
  
  1. `GET /api/v1/data/sys_metadata_activation?top=1000` and keep the rows with `metadata_type: "action"` and `active: false`. If the response says `hasMore: true`, the list is incomplete; page through it before concluding.
  2. `GET /api/v1/packages`: a row whose `package_id` belongs to a package with `manifest.scope` `system` or `cloud` is a switched-off platform action.
  
  To turn one on again: `POST /api/v1/actions/_activation/<object>/<action>` with body `{"enabled": true}` (use `global` as `<object>` for an action that belongs to no object). The `packagedAutomation.*` console locale keys the page read are no longer read and are left in place for a later sweep.
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed or renamed, and nothing stored is rewritten: what retires is a Setup navigation entry, its console page and the PackagedActionsPage export of the private @object-ui/app-shell package. Ledger rows, the activation door and authored metadata are unchanged, so there is nothing for objectstack migrate meta to rewrite. -->
- Updated dependencies [e53e02e]
- Updated dependencies [1f923d7]
- Updated dependencies [64c4285]
- Updated dependencies [b1efa37]
- Updated dependencies [84e6bbb]
- Updated dependencies [69783b7]
- Updated dependencies [bb17350]
- Updated dependencies [a061708]
- Updated dependencies [c59198f]
- Updated dependencies [fb3d1ff]
- Updated dependencies [2068e03]
- Updated dependencies [5c7e448]
- Updated dependencies [de3538c]
- Updated dependencies [5326028]
- Updated dependencies [f7b2d02]
- Updated dependencies [bb3c163]
- Updated dependencies [d635555]
- Updated dependencies [0ac112f]
- Updated dependencies [c934631]
- Updated dependencies [63e47fe]
- Updated dependencies [b005638]
- Updated dependencies [e5c2d76]
- Updated dependencies [db3bbd3]
- Updated dependencies [9f32c0f]
- Updated dependencies [109a903]
- Updated dependencies [2539ad9]
- Updated dependencies [98a4449]
- Updated dependencies [fdfccbf]
- Updated dependencies [fa1fb6f]
- Updated dependencies [d10f652]
- Updated dependencies [ba03d5e]
- Updated dependencies [3e49033]
- Updated dependencies [6091b64]
- Updated dependencies [61ded62]
- Updated dependencies [75ab117]
- Updated dependencies [071323e]
- Updated dependencies [41ff7c3]
- Updated dependencies [aab8b31]
- Updated dependencies [e0670b9]
- Updated dependencies [50d655f]
- Updated dependencies [3a08833]
- Updated dependencies [0e2e4f5]
- Updated dependencies [bef80d3]
- Updated dependencies [e0670b9]
- Updated dependencies [9e6fee1]
- Updated dependencies [52ec26f]
- Updated dependencies [c2cabce]
- Updated dependencies [6fb3d0c]
- Updated dependencies [2c296cf]
- Updated dependencies [fa9d695]
- Updated dependencies [d9c4b62]
- Updated dependencies [8c6ddc5]
- Updated dependencies [1bf90a0]
- Updated dependencies [27c0b20]
- Updated dependencies [842637a]
- Updated dependencies [227ae36]
- Updated dependencies [1177058]
- Updated dependencies [22bf910]
- Updated dependencies [371e5f1]
- Updated dependencies [11e0441]
- Updated dependencies [f23c71e]
- Updated dependencies [4240719]
- Updated dependencies [6302c2c]
- Updated dependencies [7b3e955]
- Updated dependencies [066177b]
- Updated dependencies [ddab49d]
- Updated dependencies [1538596]
- Updated dependencies [21d84a8]
- Updated dependencies [4fb8790]
- Updated dependencies [a1082f3]
- Updated dependencies [f02f4f6]
- Updated dependencies [e61af97]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [9cf74ae]
- Updated dependencies [6c1f9b3]
- Updated dependencies [b633afe]
- Updated dependencies [aa0fde3]
- Updated dependencies [743308b]
- Updated dependencies [2487242]
- Updated dependencies [92a5cac]
- Updated dependencies [d4b2a75]
- Updated dependencies [ad9b74b]
- Updated dependencies [e2a4c66]
- Updated dependencies [c37e47a]
- Updated dependencies [a6c2b83]
- Updated dependencies [1354d2a]
- Updated dependencies [a2bb7d5]
  - @objectstack/spec@18.6.0

## 18.5.0

### Patch Changes

- 834d5f5: fix(types, rest): a package-scoped refusal's `details.candidates` is answered only when every element is a holder
  
  Clause-②: no
  Metadata-protocol: none
  
  `packageScopedRefusalCandidates` (`@objectstack/types`), the one recogniser every door reads for a package-scoped refusal's `details.candidates`, answered the refusal's list as `readonly unknown[]` without looking at its elements, and the rest door cast that to core's `PackageScopedHolder[]`. The recogniser now checks each element against the four holder kinds (`package` with a string `packageId`, `environment`, `platform`, `residual` with a string `ownerId`) and answers the list typed as those holders, so the rest door assigns it without a cast. Every holder core's `PackageScopedNameRefusedError` carries passes, so every answer a framework producer can cause is unchanged.
  
  One corner moves, for a refusal no framework producer throws: a `409 RESOURCE_CONFLICT` of the refusal's shape whose `refusal.candidates` holds an element that is not a holder. FROM `details.candidates` echoing the list as thrown TO no `details.candidates` member, the answer the recogniser already gave a `candidates` that is not an array. It moves on every door that reads the recogniser alike (the `/data` doors, a batch row's error, the `/meta` reads, the resolver's doors), so they keep agreeing. Status, `code` and the sentence are unchanged.
- 633d8c4: feat(plugin-auth): the organization's pending-invitation limit is a host setting, `OS_ORG_INVITATION_LIMIT`, that can be turned off
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An organization could hold at most 100 pending invitations: the auth library refuses the next one with `403 INVITATION_LIMIT_REACHED` when no limit is configured, and nothing configured one. A host can now set it with `OS_ORG_INVITATION_LIMIT`: a positive integer is the limit, and `off`, `unlimited` or `none` removes it, for a host that invites people in bulk. Unset, `0` or an unparsable value keeps today's limit of 100, so a deployment that sets nothing behaves exactly as before. `@objectstack/types` adds `resolveOrgInvitationLimit()` beside `resolveOrgMembershipLimit()`.
- 09da8c7: fix(objectql): the duplicate refusal (`409 UNIQUE_VIOLATION`) now reads in the writer's language and names the fields of a composite unique index
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A write refused by a unique constraint used to answer the fixed English sentence "A record with this value already exists" as the 409 body's `error`, whatever the request's `Accept-Language`, and never named the fields of a unique index over several columns, so the user could not tell which combination collided. The engine now composes that sentence in the writer's locale from the platform's operation message catalog, the catalog the `DELETE_RESTRICTED` refusal already uses, so a `zh-CN` request reads `已存在「工厂」、「牌号」、「成本周次」均相同的记录` where it read English. A composite key is named only when the columns the database reported match, as a set, a unique index the object declares, and only when every one of those fields has a label; otherwise the sentence names nothing, because a wrong field name is worse than none. The wire shape does not change: `code` stays `UNIQUE_VIOLATION`, the status stays 409, and `field` still names one column only when the database named exactly one. An English deployment reads the same sentences as before for a single field or none.
  
  Three additions ride along. `BUILTIN_OPERATION_MESSAGES` (`@objectstack/spec/system`) gains `duplicate_record`, `duplicate_record_field` and `duplicate_record_fields` in every platform locale, so a deployment can override them with an `errors.duplicate_record*` translation. `@objectstack/types` exports `uniqueViolationColumns(error)`, the columns of a composite unique key the driver named, with the organization part set aside. `DuplicateRecordError` carries the composed sentence as `endUserMessage`. A MySQL refusal names an index and not its columns, so it still names no field.
- Updated dependencies [f229dfd]
- Updated dependencies [322ded7]
- Updated dependencies [f4cafd5]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
- Updated dependencies [605d712]
- Updated dependencies [f31f784]
- Updated dependencies [7ffbb1a]
- Updated dependencies [89d7bef]
- Updated dependencies [51ceb43]
- Updated dependencies [d635599]
- Updated dependencies [548f8ff]
- Updated dependencies [16e3486]
- Updated dependencies [d38ceba]
- Updated dependencies [6538ba4]
- Updated dependencies [9673030]
- Updated dependencies [84c66d3]
- Updated dependencies [6c5d31f]
- Updated dependencies [b462444]
- Updated dependencies [61ed314]
- Updated dependencies [40c73a8]
- Updated dependencies [2c98485]
- Updated dependencies [9317833]
- Updated dependencies [1f8ce6e]
- Updated dependencies [c312b26]
- Updated dependencies [5b2ec82]
- Updated dependencies [3e19223]
- Updated dependencies [1b878e7]
- Updated dependencies [6482c08]
- Updated dependencies [6222ecb]
- Updated dependencies [728be58]
- Updated dependencies [1fd5d8a]
- Updated dependencies [26b5994]
- Updated dependencies [0ba30eb]
- Updated dependencies [27d042f]
- Updated dependencies [4dbcbdd]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [bc50d11]
- Updated dependencies [0be91f0]
- Updated dependencies [df9fe94]
- Updated dependencies [8f9eb3d]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [8b53cc8]
- Updated dependencies [b392ff7]
- Updated dependencies [489ef5f]
- Updated dependencies [ee627c6]
- Updated dependencies [53b3544]
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [06e53a7]
- Updated dependencies [f64c0f9]
- Updated dependencies [dd291b8]
- Updated dependencies [e997113]
- Updated dependencies [615c67f]
- Updated dependencies [67274ac]
  - @objectstack/spec@18.5.0

## 18.4.0

### Patch Changes

- 293a85b: feat(cli): `os serve` seals secrets with the crypto provider a plugin registers, so a KMS- or Vault-backed provider can hold the keys
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A plugin supplies the host's secret crypto provider by registering an `ICryptoProvider` as the kernel service `crypto-provider` — `CRYPTO_PROVIDER_SERVICE`, new in `@objectstack/types` — with `ctx.registerService` in its `init()`, and declaring it in `providesServices`. `os serve` then hands that one provider to everything that seals a `sys_secret` row: the data engine (secret fields), the datasource secret binder (datasource credentials) and the default settings service (encrypted settings). Before, `os serve` built `LocalCryptoProvider` itself after every plugin hook and overwrote whatever a plugin had set.
  
  Without a registration nothing changes: the host keeps `LocalCryptoProvider`, keyed off `OS_SECRET_KEY` or the persisted key file exactly as before, and a production boot without a stable key still refuses at `kernel:ready` with the same message. The one difference is that the default settings service now shares that local provider instead of building a second one from the same key source; what either sealed, the other opens.
  
  The provider holds every secret's key, so the boot refuses rather than guess:
  
  - two plugins that both declare `providesServices: ['crypto-provider']` refuse before either initializes, both named (an undeclared second `registerService` is refused by the kernel, naming the service);
  - a provider registered after plugin init, or the registered one replaced, refuses once the boot is up;
  - a value registered under the name that is not an `ICryptoProvider` refuses, naming the missing methods;
  - a secret sealed or opened while plugins are still initializing is refused, never sealed by a provider the boot has not chosen yet.
  
  No refusal prints a registered value.
- f4b4c8a: fix(mcp): `run_action` and `resume_run` answer a thrown error the way `POST /api/v1/actions` does, through that door's one reader
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  MCP `run_action` and `resume_run` answered an error thrown while running an action differently from `POST /api/v1/actions/:object/:action`, which runs the same action:
  
  | The action threw | MCP answered | `/actions` answers, and MCP now answers |
  | --- | --- | --- |
  | A sandboxed body's own `throw new Error('Not enough leave')` | the runner's wrapper as bare text, naming the body: `action 'NAME' threw: Error: Not enough leave` | `400`, `HOOK_ABORTED`, `Not enough leave` |
  | A plain `Error` | its bare text, no code | `400`, `VALIDATION_ERROR`, its own sentence |
  | A driver error with a string code (`SQLITE_BUSY`) | `{ code: 'SQLITE_BUSY', message }`, no status | `400`, `VALIDATION_ERROR`, `declaredCode: 'SQLITE_BUSY'` |
  | A sandboxed body that crashed (`TypeError`), with or without a declared code | the wrapper with the native error text | `500`, `INTERNAL_ERROR`, `Internal server error` |
  
  The tool error is `{ "error": { "code", "message", "status" } }` with `isError`, plus `declaredCode` and `userMessage` when the door serves them. The full wrapper and the fault line are logged on the server, as the door logs them. A refusal with a registered code (a body that throws `{ code: 'RECORD_LOCKED', status: 409 }`) keeps its code, its own sentence and its status. A refusal with an app's own unregistered code (`{ code: 'LEAVE_EXHAUSTED', status: 409 }`) now crosses as `/actions` serves it: the closed code its status derives (`RESOURCE_CONFLICT`), with `declaredCode: 'LEAVE_EXHAUSTED'` beside it; MCP used to answer `code: 'LEAVE_EXHAUSTED'`. A thrown `details` (the confirmation gate's) still rides on a refusal and is no longer served on a fault (status 500 and above), which answers only the door's sanitised envelope; the `PERMISSION_DENIED` withhold is unchanged. This supersedes the line in the `31218` changeset that says `run_action` and `resume_run` are unchanged.
  
  A driver string code answers what `/actions` answers. `/api/v1/data` answers the same throw `500 DATABASE_ERROR`; that difference between the two REST doors is not changed here.
  
  **New export (`@objectstack/types`): `actionsDoorAnswerOf(err, objectName?)` and its `ActionsDoorAnswer` type**, the `/api/v1/actions` door's answer to a thrown value, beside `mapDataError` (the `/api/v1/data` door's). The `/actions` door (`@objectstack/runtime`) now answers through it; its responses are unchanged byte for byte.
- db50231: fix(types): `POST /api/v1/actions` answers a driver error carrying a string code the way `/api/v1/data` does, as a server fault
  
  Clause-②: no (a status and code correction on an error answer: a driver fault inside an action body moves from a 400 refusal to the 5xx fault `/data` already answers; no accepted input and no success shape changes)
  Metadata-protocol: none
  
  An action body that hit a driver error carrying its own string code (`SQLITE_BUSY`, `ECONNREFUSED`, `57P01`) and no HTTP status was answered by `POST /api/v1/actions/:object/:action` as a client refusal: `400 VALIDATION_ERROR`, the driver's text as the message, and the driver's code in `declaredCode`. `/api/v1/data` answers the same throw as a server fault. The MCP `run_action` and `resume_run` tools answer what `/actions` answers, so they moved with it.
  
  | The action threw | `/actions` answered | `/actions` and `/data` now answer |
  | --- | --- | --- |
  | `{ code: 'SQLITE_BUSY', message: 'SQLITE_BUSY: database is locked' }` | `400`, `VALIDATION_ERROR`, the driver text, `declaredCode: 'SQLITE_BUSY'` | `500`, `DATABASE_ERROR`, `Internal data error` |
  | `{ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:5432' }` | `400`, `VALIDATION_ERROR`, the driver text, `declaredCode: 'ECONNREFUSED'` | `500`, `INTERNAL_ERROR`, `Internal server error` |
  
  The driver's code and text are logged on the server instead, as a `driver fault` line.
  
  - **Which throws move.** A throw that declared no status and whose `code` is not a closed ADR-0112 code, and only when the `/data` door's classifier (`mapDataError`) answers it as a server fault. `actionsDoorAnswerOf` (`@objectstack/types`) asks that classifier for this case; it holds no copy of its reading.
  - **Unchanged.** A closed code with no status (`RECORD_LOCKED`, `PERMISSION_DENIED`) is still the `400` refusal with that code. A bare `Error` is still `400 VALIDATION_ERROR` with its own sentence. A throw that declared its status keeps it, and an unregistered code beside it still rides `declaredCode`. A sandboxed action body's coded refusal (`code: 'CREDIT_LIMIT'` with no status) is still the `400` refusal with `declaredCode`, which is what `/data` answers for it.
  - **Stated cost.** An in-process action handler that throws its own unregistered code with no status, which `/data` also answers as a fault, now gets the fault answer here too and loses the code (the 2026-08-27 ruling on #12509: the discriminator is the status channel). It keeps its code by declaring the status it means.
  
  This supersedes the line in the `31271` changeset that says a driver string code answers `400 VALIDATION_ERROR` with `declaredCode` at `/actions` and that the difference from `/data` is not changed.
- 0e1311d: refactor(runtime): the dispatcher answers a thrown value through the one composition the `/actions` door reads
  
  Clause-②: no (fold onto one composition, no wire change)
  Metadata-protocol: none
  
  `HttpDispatcher.errorFromThrown` (`@objectstack/runtime`), the exit every dispatcher domain answers a thrown value through, composed its answer term by term beside the `/api/v1/actions` door's reader (`actionsDoorAnswerOf`, `@objectstack/types`): the resolver's closed `code`, the engine duplicate's wire spelling and context, the demoted `declaredCode`, the declared `userMessage`, and the 5xx leak withhold. The two agreed, and nothing tied them. Both now build their answer from one function, so a change to it moves every door that answers a throw this way.
  
  **New export (`@objectstack/types`): `thrownAnswerOf(err, fallbackStatus)` and its `ThrownAnswer` type**, the runtime dispatcher's answer to a thrown value at a fallback status: `status`, `code`, `message`, and `declaredCode`, `userMessage`, `details` when present. `actionsDoorAnswerOf`'s declared-status and rejection arms return it with the door's operator lines.
  
  No response changes: the dispatcher's existing envelope pins pass unedited.
- b6e6545: feat(runtime): package jobs honour the host's per-kernel `scheduledWorkPolicy`
  
  Clause-②: yes — an optional `scheduledWorkPolicy` member on `AppPlugin`'s options and on `AppArtifactJobSchedulingOptions` (both exported from the `@objectstack/runtime` entry), and `ScheduledWorkPolicySource` / `readScheduledWorkPolicy` newly exported by `@objectstack/types`, widen published surfaces; nothing narrows.
  Metadata-protocol: none
  
  A host that runs many kernels in one process can turn package-authored scheduled work off for one kernel by handing it a `scheduledWorkPolicy`. The automation engine and both schedule triggers have taken it since the per-kernel policy landed, but a package's `jobs` did not: `scheduleAppArtifactJobs` read only the deployment switch `OS_AUTOMATION_SCHEDULED_WORK_ENABLED`, so on a kernel whose host turned scheduled work off, the `schedule` flows stayed unarmed while the same package's jobs kept running.
  
  - `AppPlugin` takes an optional `scheduledWorkPolicy` in its third constructor argument and hands it to the jobs binder on `kernel:ready`.
  - `AppArtifactJobSchedulingOptions` takes the same optional `scheduledWorkPolicy`, a value or a resolver. When it is present, `scheduleAppArtifactJobs` reads it once per call in place of both deployment reads: `enabled` gates the call, and `requiresActingOrganization` / `runOwnership` decide whether each job must declare its `organization`.
  - When that policy is off, nothing is scheduled, the result is `withheld: 'scheduled-work-disabled'`, the jobs the app scheduled before are cancelled, and the info line carries the host's own `hostDisabledReason` when it gave one, instead of the sentence that tells the reader to set the environment variable.
  - A resolver that throws fails closed: nothing is scheduled, the app's earlier jobs are cancelled, the result is `withheld: 'scheduled-work-policy-unreadable'`, and the reason is logged at `error`.
  - When no policy is handed, the deployment switch decides, exactly as before.
  
  Give the kernel's engine, its schedule triggers and its `AppPlugin` the same policy.
  
  `ScheduledWorkPolicySource` and `readScheduledWorkPolicy` now live in `@objectstack/types` beside `ScheduledWorkPolicy`, so every binder spells the source type once. `@objectstack/trigger-schedule` re-exports `ScheduledWorkPolicySource` under the same name, so existing imports keep working.
- 6d6f86b: feat(types, rest, metadata-protocol)!: a package-scoped refusal names its candidates on every `/data` write door (`details.candidates`)
  
  Clause-②: yes (narrowing) — widened on the wire: a package-scoped refusal's `409 RESOURCE_CONFLICT` gains `details.candidates` on every door listed below, beside an unchanged status, `code`, `error` and `object`; narrowed through `@objectstack/client`: that `409`'s `err.details` is now `{ candidates }` where it was the whole response body, so its `error`, `code` and `object` keys are no longer under `err.details`.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no key of any packages/spec schema, registered type or stored row is added, removed or re-shaped: the change is the members of one HTTP error answer and the object the client SDK hands its caller for it, which `objectstack migrate meta` has nothing to rewrite -->
  
  **BREAKING** for a caller of `@objectstack/client` that reads `err.details.error`, `err.details.code` or `err.details.object` off this `409`.
  
  - FROM `err.details` = the whole response body (`{ error, code, object }` on the flat bodies, `{ success: false, error }` on the wrapped ones) TO `err.details` = `{ candidates }`, on every door that now answers `details.candidates`: the doors measured are, on flat bodies, `GET /data/:object`, `GET /data/:object/:id`, `POST /data/:object/query`, `POST`, `PATCH` and `DELETE` on `/data/:object` and `createMany`, and, on wrapped bodies, the dispatcher's `/data` on `@objectstack/hono`, `GET /meta/:type/:name/layers` and the bare action `/layers` and `/published`; every other door that answers from `mapDataError` or `resolveThrownHttpError` carries the member by the same rule (the `@objectstack/types` bullet above), read from the code rather than measured: the cross-object `POST /batch`, the public form submit, the record-page route, the data-action field projection, search, the endpoint executor, the storage, print, package and marketplace-install doors, and the dispatcher's other `errorFromThrown` doors.
  - The fix: read the code and the sentence from `err.code` and `err.message` (unchanged, as is `err.httpStatus`), and the holders from `err.details.candidates` (`addressCandidatesOf`).
  
  A write hook that refuses a by-name value two packages hold (ADR-0150 D5; the `sys_user_permission_set` grant hook's `409 RESOURCE_CONFLICT` when two packages ship a permission set of the name typed) now tells the caller which packages to choose between. The answer carries the refusal's holders as `details.candidates`, `[{ kind: 'package', packageId }, …]`, the shape the `/actions`, `/automation`, `/meta` and activation doors already answer. Status, `code`, `error` and `object` are unchanged on the wire; the member is added beside them.
  
  - **`@objectstack/types`: `packageScopedRefusalCandidates(error)`**, the one recogniser: by shape (`code === 'RESOURCE_CONFLICT'`, a declared 4xx `status` or `statusCode`, and a `refusal` whose `status` is `'refused'` and whose `candidates` is a list), which core's `PackageScopedNameRefusedError` satisfies. `resolveThrownHttpError` puts the candidates in `details.candidates`, so every door that answers from it gains them for such a refusal: the runtime dispatcher's `errorFromThrown` doors, the Hono adapters' declared-envelope answer (the dispatcher's `/data` on `@objectstack/hono`), the endpoint executor, and the storage, print, package and marketplace-install doors. `mapDataError` (`POST`, `PATCH` and `DELETE` on `/data/:object`) answers them beside `error`, `code` and `object`.
  - **`@objectstack/rest`**: `createMany` and the cross-object `POST /batch` answer them on a whole-request refusal; the `/meta` door's reader now asks the shared recogniser.
  - **`@objectstack/metadata-protocol`**: a batch row's error (`updateMany`, `deleteMany`, `POST /data/:object/batch` create, update, upsert and delete) carries them as `results[i].errors[0].details.candidates`.
  
  **`@objectstack/client` reads this as a change to `err.details`.** The client sets `err.details` to the body's `details`, else the wrapped `error.details`, else the whole body. So `err.details` for that `409` moves from the whole body (`{ error, code, object }` on a flat body, `{ success: false, error: { … } }` on a wrapped one) to `{ candidates }` on every door that now answers `details.candidates`: the doors measured are, on flat bodies, `GET /data/:object`, `GET /data/:object/:id`, `POST /data/:object/query`, `POST`, `PATCH` and `DELETE` on `/data/:object` and `createMany`, and, on wrapped bodies, the dispatcher's `/data` on `@objectstack/hono`, `GET /meta/:type/:name/layers` and the bare action `/layers` and `/published`; every other door that answers from `mapDataError` or `resolveThrownHttpError` carries the member by the same rule (the `@objectstack/types` bullet above), read from the code rather than measured: the cross-object `POST /batch`, the public form submit, the record-page route, the data-action field projection, search, the endpoint executor, the storage, print, package and marketplace-install doors, and the dispatcher's other `errorFromThrown` doors. So `err.details.error`, `err.details.code` and `err.details.object` are no longer there for that answer; read `err.message`, `err.code` and `err.httpStatus`, which are unchanged, and `err.details.candidates` (`addressCandidatesOf`) for the holders. A batch row's error is part of a `207` answer, which the client returns rather than throws, so it does not move.
  
  Every other `409` (unique violation, stale version, a `RESOURCE_CONFLICT` thrown with no refusal) answers exactly as before.
- 90106d6: fix(spec, types): retired-key, aggregation and filter-comparand refusals answer a one-line message on the data doors, with the full prescription as a hint
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  The data doors used to answer these refusals with the spec's whole author-facing prescription as the message, 300 to 1,300 characters, which a toast cannot show. Each one now also carries a hand-written head (one line, at most 160 characters, naming the refused key or shape and the fix), on every door that answers `fields[]` through `zodIssuesToFields` and on the thrown-filter exits:
  
  - `POST /api/v1/data/:object/query` (`400 VALIDATION_FAILED`), and likewise every other `fields[]` door (the batch and bulk routes, the record-page route, the analytics selection door, whose top-level `message` is composed from `fields[].message`, the runtime dispatcher's data and analytics domains, the dataset tools, and the `sys_personal_view` save hook in `plugin-auth`): `fields[].message` is the head, and the new optional `fields[].hint` (`FieldErrorSchema.hint`) is the prescription, for the retired `array_agg` / `string_agg` aggregation functions, `aggregations[].distinct`, the retired `joins` / `cursor` / `distinct` query keys and the refused `where` comparands (a scalar `$in` / `$nin`, an array in a single-value slot, a malformed or null / blank / `$field` `$between` bound, a null list member or ordering comparand, a non-boolean `$null` / `$exists` / `$empty`).
  - `GET /api/v1/data/:object?filter=` (`400 INVALID_FILTER`): `error` is the head, led by the engine's `find('…'):` context when both fit in 160 characters, and `details.hint` is the text the door answered before.
  
  Status, code and every accepted value are unchanged, and the same requests are refused. `os compile`, `os migrate` and the metadata save doors (`zodIssuesToMetadataIssues`) print the prescription byte for byte as before. The personal-view save (`sys_personal_view`) answers through `fields[]`, so it now answers the head in `fields[].message` and the prescription in `fields[].hint`. Nothing is cut from any prescription. A client that reads `fields[].message` gets the short line; read `hint` for the full rule and fix.
- 28a1527: fix(types): a duplicate value in an organization-scoped unique field now names the field
  
  Clause-②: yes (widening) — `@objectstack/types` newly exports `uniqueViolationField`, and a `409 UNIQUE_VIOLATION` for a duplicate in an organization-scoped unique field now carries `field` (and the engine envelope `fieldLabel`) where it carried none; nothing existing is removed, retyped or refused, and `uniqueViolationColumn` answers exactly as before.
  Metadata-protocol: none
  
  A field declared `unique: 'organization'` (or `unique: true`) is enforced by a composite index of the organization column and the field, so the database reports the violation as `UNIQUE constraint failed: t.organization_id, t.invoice_no` (SQLite) or `Key (organization_id, invoice_no)=(…)` (Postgres). The refusal treated that as a multi-column key and named no field, so the `409 UNIQUE_VIOLATION` answer carried no `field` and the form could only say "A record with this value already exists".
  
  The organization column is the implied scope of the uniqueness, not a value the user typed. The new `uniqueViolationField` sets it aside and names the remaining column, and the engine's `DuplicateRecordError` and the HTTP data doors read it: the engine envelope carries `field` and `fieldLabel`, and the HTTP answer reads "A record with this Invoice Number already exists" with `field: 'invoice_no'`. A key with more than one authored column (`organization_id, department, code`) still names no field, and so does a composite keyed on a tenant column other than `organization_id`.
  
  `uniqueViolationColumn` is unchanged and still answers `undefined` for that composite: the autonumber retry reads a named column as "every reservation on this field collided", and in a batch spanning several organizations only the per-row data probe can tell which organization's counter collided.
- Updated dependencies [7d0b47c]
- Updated dependencies [8aa2e91]
- Updated dependencies [c17719d]
- Updated dependencies [b90a6f7]
- Updated dependencies [e8dc483]
- Updated dependencies [bcdb1db]
- Updated dependencies [9ebca94]
- Updated dependencies [140d8ce]
- Updated dependencies [699ebd8]
- Updated dependencies [4c2cd29]
- Updated dependencies [4be8a2e]
- Updated dependencies [471add3]
- Updated dependencies [b5eb61d]
- Updated dependencies [97e4249]
- Updated dependencies [9037b13]
- Updated dependencies [e3b56b2]
- Updated dependencies [a52761f]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
- Updated dependencies [f3a52d3]
- Updated dependencies [d59a1eb]
- Updated dependencies [af3451b]
- Updated dependencies [3a27208]
- Updated dependencies [0c666c3]
- Updated dependencies [38717d3]
- Updated dependencies [ac890f5]
- Updated dependencies [aa57c76]
- Updated dependencies [fc869c2]
- Updated dependencies [fef212b]
- Updated dependencies [dc51811]
- Updated dependencies [b77c160]
- Updated dependencies [09720e2]
- Updated dependencies [25fea77]
- Updated dependencies [3da9a4c]
- Updated dependencies [4be9734]
- Updated dependencies [bb86ff9]
- Updated dependencies [2046d21]
- Updated dependencies [243eba1]
- Updated dependencies [fd749a4]
- Updated dependencies [d9d42d4]
- Updated dependencies [6a70821]
- Updated dependencies [9d939c5]
- Updated dependencies [d4a8439]
- Updated dependencies [69c7cd6]
- Updated dependencies [25e1c1a]
- Updated dependencies [47226e6]
- Updated dependencies [c7d1367]
- Updated dependencies [f5aaa0b]
- Updated dependencies [0005fec]
- Updated dependencies [2d6402c]
- Updated dependencies [77c203a]
- Updated dependencies [8293c74]
- Updated dependencies [29702d5]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [4dde0ae]
- Updated dependencies [590724f]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [b55d6ab]
- Updated dependencies [aad1603]
- Updated dependencies [7145bf3]
- Updated dependencies [55d9dd4]
- Updated dependencies [af8aab1]
- Updated dependencies [a59d00a]
- Updated dependencies [4bf9a2d]
- Updated dependencies [0c9aa82]
- Updated dependencies [49c8568]
- Updated dependencies [4564d6f]
- Updated dependencies [f2ea193]
- Updated dependencies [5268f50]
- Updated dependencies [a30c4f4]
- Updated dependencies [0cba0ce]
- Updated dependencies [c893b3d]
- Updated dependencies [677d542]
- Updated dependencies [9bdeed2]
- Updated dependencies [3479c33]
- Updated dependencies [000a4c0]
- Updated dependencies [f4d9c09]
- Updated dependencies [c77dd17]
- Updated dependencies [ebe0a98]
- Updated dependencies [9038187]
- Updated dependencies [f108e6d]
- Updated dependencies [40eaae7]
- Updated dependencies [45916c9]
- Updated dependencies [b2ce250]
- Updated dependencies [5cb7d7e]
- Updated dependencies [468e0c1]
- Updated dependencies [6106b73]
- Updated dependencies [0f920b9]
- Updated dependencies [33bc8ae]
- Updated dependencies [ed4b832]
- Updated dependencies [b70d9aa]
- Updated dependencies [a1afbb9]
- Updated dependencies [150f740]
- Updated dependencies [42eb126]
- Updated dependencies [8cf1fd0]
- Updated dependencies [a5cb4f1]
- Updated dependencies [3c1eb63]
- Updated dependencies [d57be87]
- Updated dependencies [2b752f1]
- Updated dependencies [c0068ed]
- Updated dependencies [7fe019f]
- Updated dependencies [71d094c]
- Updated dependencies [8b16445]
- Updated dependencies [8c75f83]
- Updated dependencies [3aa0b42]
- Updated dependencies [82e6da1]
- Updated dependencies [acfc86c]
- Updated dependencies [18ed2db]
- Updated dependencies [39aa3f6]
- Updated dependencies [76e4c2c]
- Updated dependencies [47bc621]
- Updated dependencies [efbe1a0]
- Updated dependencies [2d1a76b]
- Updated dependencies [3b7219e]
- Updated dependencies [3fed8ce]
- Updated dependencies [907fdca]
- Updated dependencies [f25414e]
- Updated dependencies [75d7fb1]
- Updated dependencies [41106b5]
- Updated dependencies [8aaa69f]
- Updated dependencies [ef4af73]
- Updated dependencies [7e697ff]
- Updated dependencies [d9a232f]
- Updated dependencies [2b3e3eb]
- Updated dependencies [0cd594b]
- Updated dependencies [8beac67]
- Updated dependencies [f56354c]
- Updated dependencies [5f84ef0]
- Updated dependencies [fdfcc7a]
- Updated dependencies [e627eaa]
- Updated dependencies [c8223fb]
- Updated dependencies [3224545]
- Updated dependencies [26d30d7]
- Updated dependencies [3684d18]
- Updated dependencies [6180c87]
- Updated dependencies [bc41e01]
- Updated dependencies [93ff5dd]
- Updated dependencies [c7dd505]
- Updated dependencies [016ec88]
- Updated dependencies [01559b8]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
- Updated dependencies [7d4fcb6]
- Updated dependencies [4c928f5]
- Updated dependencies [171cf6d]
- Updated dependencies [ff04ad8]
- Updated dependencies [36b216b]
- Updated dependencies [84aabea]
- Updated dependencies [b96d492]
- Updated dependencies [ed95466]
- Updated dependencies [91d88ec]
- Updated dependencies [f714b0a]
- Updated dependencies [ba8e993]
- Updated dependencies [1368536]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [de6d893]
- Updated dependencies [326453e]
- Updated dependencies [f1d1f6c]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [e336a33]
- Updated dependencies [e47da23]
- Updated dependencies [f0f729e]
- Updated dependencies [1af8253]
- Updated dependencies [be0c0a2]
- Updated dependencies [c54d60c]
- Updated dependencies [101adaf]
- Updated dependencies [6219588]
- Updated dependencies [6cec006]
- Updated dependencies [245afc1]
- Updated dependencies [a888c5c]
- Updated dependencies [9ae8291]
- Updated dependencies [4f1de9f]
- Updated dependencies [8c77203]
- Updated dependencies [386891e]
- Updated dependencies [9891065]
- Updated dependencies [870ce55]
- Updated dependencies [c54a23d]
- Updated dependencies [9af0766]
- Updated dependencies [fd63747]
- Updated dependencies [1ff2c7f]
- Updated dependencies [0b23b2a]
- Updated dependencies [fc45328]
- Updated dependencies [04c35f0]
- Updated dependencies [a596c03]
- Updated dependencies [ccaee99]
- Updated dependencies [8004529]
- Updated dependencies [152b53c]
- Updated dependencies [3a83b53]
- Updated dependencies [e003ebb]
- Updated dependencies [6739719]
- Updated dependencies [9dbcc1f]
- Updated dependencies [19f9053]
- Updated dependencies [133f75a]
- Updated dependencies [d0fbe11]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [767f110]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [e1dac19]
- Updated dependencies [44a030b]
- Updated dependencies [21510bb]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [6ffe37e]
- Updated dependencies [63a470a]
  - @objectstack/spec@18.4.0

## 18.3.0

### Minor Changes

- 1617b7f: fix(lint,metadata-protocol,rest,runtime,types): a roll-up the engine refuses at every recompute is refused at save and publish, and a child write that landed answers its success (#28661)
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — `skills/objectstack-data/rules/relationships.md` and `rules/field-types.md` teach `summaryOperations` only with `sum` over a numeric `amount` and `count`; no file under `skills/**` teaches a `sum`/`avg` over a text field, and every taught example stays admitted.
  
  **BREAKING** (narrowing) for a `summary` field whose `sum` or `avg` names a child field the engine does not aggregate (and, on `os validate`, `os build` and the runtime object save/publish door, a `min` / `max` whose answer is not a number, which `os lint` already refused).
  
  - **Before.** A published `summary` field with `sum` or `avg` over a child `text` field published as valid (`publish-drafts`, the draft's `_diagnostics: { valid: true }`, `os validate`, `os build`). Every later create, update and delete of a child then answered `500 INTERNAL_ERROR`, though the write had landed and the parent's valid roll-ups had recomputed: the recompute's aggregate refuses the pair after the commit. A client that retried a create made a duplicate.
  - **Now, at the doors.** The roll-up rule moves from `os lint` alone into the authoring-rule registry (`lintSummaryRollups`, gating, on `os validate`, `os build`, `os lint` and the runtime object save/publish door). A `sum` or `avg` over a child field outside the aggregate × field-type table (`AGGREGATE_FIELD_TYPE_COMPATIBILITY`, the table the engine's aggregate door reads) is refused under `rollup/non-numeric-aggregand`, at `objects.<parent>.fields.<field>.summaryOperations.field`, with the accepted child types and `count` as the fix. The `min`/`max` arm `os lint` already reported keeps its message and now also gates `os validate`, `os build` and the runtime object save/publish door. A child staged as a draft in the same publish batch is judged with it. `os lint` no longer reports the rule a second time.
  - **Now, after a write.** When a parent's roll-up cannot be recomputed after a child write — a roll-up stored before this gate, or any other recompute failure — `POST`, `PATCH` and `DELETE /api/v1/data/:object[/:id]` answer the write's own success (`201`/`200`, the same body the write answers when every roll-up recomputes), on both `RestServer` and the runtime dispatcher. The stale summary column is logged at `error`, with the fix, once per field per process (the memory is never cleared; a restart reports it again). The protocol's `createData`/`updateData`/`deleteData` still throw `ERR_SUMMARY_RECOMPUTE` carrying `written`, so the import runner and seed loader read it as before. The recogniser and the earned-answer carrier (`isSummaryRecomputeRefusal`, `earnedAnswerOf`, `staleSummaryAnswerLines`) are new exports of `@objectstack/types`, the one package the protocol, `rest` and `runtime` all depend on.
  - **Not refused.** A `summaryOperations.object` naming no object (the card's `qsf_nope`) is still admitted: an unmanaged install (`install-local --unmanaged`) saves a package's parent before the child its roll-up reads, so a door refusing a missing child would refuse that install.
  - **Who moves.** No `examples/**` or `hotcrm` roll-up is refused: every `sum`/`avg`/`min`/`max` there aggregates a `number` or `currency` child field.
  
  <!-- adr-0087: not-required (no-migration-prescription) the diff registers no retirement and no key changes shape: a roll-up summing or averaging a non-numeric child field never answered a value, and the fix is an authoring choice (a numeric child field, or count) that no mechanical rewrite can make -->

### Patch Changes

- 5aad4e0: fix(types): a unique refusal tells the user which field by its label, never by its API key
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A create or update refused by a single-column unique index answered `409 UNIQUE_VIOLATION` with a user-facing `error` that named the field by its API key ("A record with this gsku already exists"), while `developerMessage` named it by its label. The split was inverted: the developer read the label and the end user read `gsku`.
  
  - **The user-facing `error` names the field by its label.** For a field labelled `Global SKU`, the body now reads `"error": "A record with this Global SKU already exists"`. `field` still carries the API key (`gsku`) for programs, and `code`, the status and `developerMessage` are unchanged.
  - **In the writer's locale.** The label is read the same way the record validator and the `DELETE_RESTRICTED` refusal read theirs: the translation bundle for the request's locale, then the declared `label`. That one label feeds both the user-facing sentence and the engine's own `message` (the `developerMessage` on the wire). A request in `zh-CN` against a translated object reads its labels in `zh-CN` in both. The sentence around the label stays English.
  - **No label, no name.** When the field declares no label and the bundle holds none, the sentence is the generic `"A record with this value already exists"`, and `field` still names the key. The same applies to a raw driver unique error that no engine write door wrapped, since it carries no schema to read a label from, and to `sanitizeRowError` (`@objectstack/core`), the import runner's text cleaner. The composite-index answer is unchanged.
  - **`DuplicateRecordError` gains `fieldLabel`** (`@objectstack/objectql`): the conflicting field's display name in the writer's locale, set only when the field has one. `envelopeUniqueViolation` takes the write's message context as an optional fourth argument, and every engine write door passes it.
  
  If a client matched the old sentence text to find the field, read `field` instead. It has carried the API key on this body all along.
- 685d9f3: fix(runtime, plugin-sharing): a share link's resolve answer describes the fields it returns — authored label, type, picklist option labels, currency and lookup display bits — so the shared-record page no longer has only the field keys to show (#26991)
  
  Clause-②: no
  Metadata-protocol: none
  
  `GET /api/v1/share-links/TOKEN/resolve` answered `{ record, link, redactFields }` on both of its mounts (the `plugin-sharing` routes and the runtime dispatcher's `/share-links` domain). Its visitor is usually anonymous, and `GET /api/v1/meta/object/NAME` refuses an anonymous caller, so a page rendering the shared record could only humanize each key. The answer now also carries `fields`, keyed by field name:
  
  - **What an entry holds.** The field's authored `label` and `type`; a picklist's `options` (`value`, `label`, `color`); `multiple` when it is `true`; a currency field's `currencyConfig` (`currencyMode`, `defaultCurrency`); and a lookup's `reference` (the target object) and authored `displayField`. Labels are the authored ones the object schema holds, untranslated. A lookup's value in `record` is unchanged: the stored id.
  - **Which fields.** Exactly the keys `record` carries that the shared object declares. A field the link redacts is absent from both `record` and `fields`; a field the record read never returns (`internal`) is absent from both; no other field of the object is described. The meta door's anonymous refusal is unchanged.
  - **One builder.** Both mounts build the whole answer through `buildShareLinkResolveAnswer` (new in `@objectstack/types`, beside `redactSharedRecord` and `projectSharedRecordFields`), so they answer the same shape. Redaction is unchanged.
  
  The existing keys are unchanged, so a reader of the old answer reads the new one as before.
- 1ed3360: fix(types, console): a shared `record`-mode currency amount shows its record's own currency (ADR-0144 D2, D9)
  
  Clause-②: no
  Metadata-protocol: none
  
  The share-link resolve answer's field projection (`buildShareLinkResolveAnswer`, `@objectstack/types`) carried a currency field's `currencyMode` and `defaultCurrency` only, so a shared `record`-mode amount, whose currency lives in a sibling code field, rendered as a plain number. A currency field's projected `currencyConfig` now also carries `currencyField`, the amount's code-field pointer, when the answer's `record` carries that code field. A link that redacts the code field gets neither the code nor the pointer, so the answer still describes nothing the record hides, and the amount shows as a plain number.
  
  The shared-record page hands the shared record to the currency face, which reads the code from it, so the amount shows in the currency its own record names. Every other field and every other key of the answer is unchanged.
  
  ⛔ Not released alone: this ships in the same release as `currencyMode: 'record'` itself.
- 21c4bdd: fix(rest): a hook that aborts with free text answers the data door with `HOOK_ABORTED` instead of no `code`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **Before.** A sandboxed hook body that aborted a write with free text (`throw new Error('…')`, no `code`, no `refusals` catalogue) answered `/api/v1/data` with `400 {"error":"…","object":"…"}` and no `code`, the one refusal on that door a client could not branch on.
  - **Now.** The same abort answers `400 {"error":"…","code":"HOOK_ABORTED","object":"…"}`; a body that declared a 4xx `status` (or `statusCode`) keeps that status and gains the same code. `HOOK_ABORTED` is registered in the ADR-0112 ledger under `@objectstack/types` (`@objectstack/spec`), stamped by `mapDataError`'s sandbox unwrap door and its wrapper fallback (`@objectstack/types`, exported as `UNDECLARED_HOOK_REFUSAL_CODE`) and by the route door's declared-status passthrough (`@objectstack/rest`).
  - **Moved.** The same undeclared abort also changes value on doors that already carried a code, from the status-derived `VALIDATION_ERROR` to `HOOK_ABORTED`: the nested refusal envelopes of the sharing rules routes (`POST /api/v1/sharing/rules`, `DELETE /api/v1/sharing/rules/:idOrName`, `POST /api/v1/sharing/rules/:idOrName/evaluate`), the security suggested-bindings routes (`POST /api/v1/security/suggested-bindings/:id/confirm`, `…/dismiss`, `…/reopen`), the approvals request routes (`POST /api/v1/approvals/requests/:id/approve`, `…/reject`, `…/recall`, `…/reassign`, `…/comment`, `…/remind`, `…/request-info`, `…/resubmit`, `…/revise`), and each row of the `failures` list that `POST /api/v1/data/import/jobs/:jobId/undo` returns.
  - **Unchanged.** A refusal that declared a code keeps it: a `refusals` catalogue entry still answers `declaredCode` beside the status-derived `code`, and a registered code a body throws is still its own wire `code`. A non-hook producer that declared no code still gets none, and a crashed body is still the sanitised `500 INTERNAL_ERROR`. The server log line for the abort is not changed here.
- db44327: feat(rest,plugin-hono-server,cloud-connection): metadata lists, the uncached item reads, `runtime/config` and `auth/me/localization` answer an `ETag` and `304`; every timed response carries `db`, `meta` and `total`
  
  Clause-②: no
  Metadata-protocol: none
  
  The Console's first reads on every load sent no validator, so each one was a full download every time. Measured against HotCRM on `main`, none of these sent an `ETag`, a `Cache-Control` or a `304`: `GET /runtime/config`, `GET /auth/me/localization`, the type list (`GET /meta`, `GET /meta/types`), every `GET /meta/:type` list, and the item reads the shared item cache never serves (`GET /meta/app/:name`, `/meta/dashboard/:name`, `/meta/doc/:name`, `/meta/book/:name`, and drafts, `?package=` and member-scoped reads). Each of them now answers:
  
  - **`ETag`**: a weak validator (`W/"…"`) that hashes the body actually served, after every per-caller step (read gates, the app filter, the field mask, the translation, the host's environment). Two callers whose permissions change what they see get different validators, and one caller's validator never answers `304` for another caller's body.
  - **`Cache-Control: private, no-cache`**: the browser keeps the body and revalidates it on every use, so a publish, a permission change or a language switch shows on the next read. No shared cache stores it. A schema served under an undetermined field visibility keeps `private, no-store` and gets no validator.
  - **`304 Not Modified`**, with no body, when `If-None-Match` names the current validator.
  
  `metadata.enableCache: false` still switches the `/meta` validators off, as its description says ("Enable HTTP cache headers").
  
  `Server-Timing` (still opt-in: `OS_SERVER_TIMING=true`, or an admin's `X-OS-Debug-Timing: 1`):
  
  - Every timed response carries `db` and `meta` beside `total`. A request that ran no SQL or read no metadata says so with a zero member (`db;dur=0;desc="0 queries"`), so "nothing spent there" no longer reads like "not measured".
  - The `/meta` routes count each metadata read into `meta` (`meta;dur=…;desc="N reads"`).
  - `GET /runtime/config` now opens the timing gate for an admin who sends `X-OS-Debug-Timing`. It resolves the caller only when that header is sent; the payload never depends on who asked.
  
  `@objectstack/types` exports the rule the three packages share: `representationEtag(body)`, `ifNoneMatchHits(header, etag)` and `REVALIDATE_PRIVATE_CACHE_CONTROL`.
- 2fc3861: fix(types): a hook that aborts with free text answers `HOOK_ABORTED` on package publish and the runtime `/actions` doors too, not `VALIDATION_ERROR`
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** Since #27597 a sandboxed body that aborts with free text (`throw new Error('…')`, no `code`) answers `/api/v1/data` with `HOOK_ABORTED`. The doors that take their code from `resolveThrownHttpError` (`@objectstack/types`) instead of from the `/data` classification still answered the same abort with the code its `400` derives, `VALIDATION_ERROR`, so a client branching on the code had to know which door the abort came through.
  - **Now.** `resolveThrownHttpError` answers `UNDECLARED_HOOK_REFUSAL_CODE` (`HOOK_ABORTED`) for a sandboxed body's refusal that declared no code, at a 4xx status. It is the one constant `/data` already reads, now declared beside the resolver. The value moves, from `VALIDATION_ERROR` to `HOOK_ABORTED`, on these doors:
    - `POST /api/v1/packages/publish` (`@objectstack/rest`);
    - the runtime `/actions` doors: `POST /api/v1/actions/:object/:action`, `POST /api/v1/actions/:object/:action/:recordId`, `POST /api/v1/actions/global/:action` and `POST /api/v1/actions//:action`, for an action body's own free-text throw, a hook abort relayed through an action body, and an action body's unreadable rejection (`throw ''`, `throw Object.create(null)`) (`@objectstack/runtime`).
  - **Unchanged.** A code the body declared is kept: a registered code is still its own wire `code`, and an unregistered one (a `refusals` catalogue entry) still rides `declaredCode` beside the status-derived `code`. `declaredCode` stays absent for an undeclared abort. A producer that is not a sandboxed body still derives its code from the status, a crashed body is still the sanitised `500 INTERNAL_ERROR`, and a sandboxed refusal resolved at a 5xx keeps the fault's code. `/api/v1/data` answers exactly as before.
  - **Moved, not added.** No error code is added; `HOOK_ABORTED` is the one #27597 registered. `sandboxBusinessMessage` moved to its own module so the resolver can read it without an import cycle; `@objectstack/types` exports the same names as before.
- 03cc871: fix(types): a write to a registered object whose table is missing answers `500 DATABASE_ERROR`, as the read does, instead of `404 OBJECT_NOT_FOUND` "is not registered"
  
  Clause-②: no (an existing refusal is re-classified to an existing catalog code; nothing accepted today is refused)
  Metadata-protocol: none
  
  A registered object whose table was never created (a datasource that was never provisioned, schema drift) answered its two data doors differently. `GET /api/v1/data/:object` answered `500 DATABASE_ERROR`, which the SQL driver declares at its read exits. `POST /api/v1/data/:object` answered `404 OBJECT_NOT_FOUND` with "Object '…' is not registered", because the write paths leave the driver's own error undeclared and the shared data-error classification read its missing-relation line (`no such table: …`, Postgres `42P01 relation "…" does not exist`) as an unregistered object whenever the relation named the request's object.
  
  No unregistered name reaches a driver: the protocol's registry gate and the engine's name resolution both refuse one first, with the structured `OBJECT_NOT_FOUND` that the classification still answers `404`. So a driver's missing-relation line always means a registered object's storage is missing. The classification now answers it the sanitised, logged `500 DATABASE_ERROR` in every case, and the insert, update and delete doors agree with the read.
  
  - **What changes for a caller.** A write to such an object gets `500 {"error":"Internal data error","code":"DATABASE_ERROR"}` instead of a `404`. A bulk-import row that fails this way carries the same verdict. The driver text is withheld from the client and written to the server log, where the `404` used to leave no line.
  - **Unchanged.** An unregistered object is still `404 OBJECT_NOT_FOUND` on every door. A missing relation that names some other table was already `500 DATABASE_ERROR`.
- ed8b237: feat: a datasource that names a connector instance in `external.connector` borrows that instance's credential at runtime, and its driver presents it per request
  
  Clause-②: yes
  Metadata-protocol: none
  
  The runtime half of ADR-0015 amendment D7. A datasource over a vendor API that names a declared connector instance now reads with that instance's credential — the one set under Setup → Connector credentials (or the instance's environment variable, or the host's resolver) — so one credential serves the connector's flow actions and the datasource's virtual objects:
  
  ```ts
  connectors: [{ name: 'sap_s4', type: 'api', provider: 'openapi', providerConfig: { spec: './sap-openapi.json' },
    auth: { type: 'bearer', credentialRef: 'sap_token' } }],
  datasources: [{ name: 'sap_orders', driver: 'sap_orders', config: {},
    schemaMode: 'external', external: { connector: 'sap_s4' } }],
  // served by createODataDriverPlugin({ name: 'sap_orders', serviceRoot: '…' }), its auth left at 'none'
  ```
  
  - **`@objectstack/service-automation`** registers a `connector-credential-source` service that lends a declared instance's credential (bearer, API key, basic), resolved through the same chain the connector itself uses. A credential set or changed through the credential door is picked up by the datasource's next request, with no restart.
  - **`@objectstack/service-datasource`** borrows it when such a datasource connects (a plugin driver the engine already adopted from its `driver.<name>` service is judged at that connect too), is probed (Test connection) or is saved from the admin door, and hands the driver factory a credential handle on `DatasourceConnectionSpec.credential`. A datasource whose instance is not declared, is a catalog descriptor, has no `auth` credential or is disabled — or a stack with no automation service to lend it — is refused, fail-closed, with a reason naming the fix: it never connects to fail its first read with an upstream 401.
  - **`@objectstack/driver-odata`** presents it: a datasource it serves that names `external.connector` borrows the handle at its first request and sends every request through `callWithBorrowedCredential`, in the form the instance's `auth` declares (bearer, basic, or an API key as a header or query parameter). An upstream's error text is stripped of every spelling of the presented credential before it is thrown (`withoutBorrowedCredential`), so an API key sent as a query parameter never reaches an error body through a service that echoes the request URI. `external.credentialsRef` keeps its path; both channels at once, or an `auth.scheme` set on the plugin beside the connector, refuse the request.
  - **`@objectstack/types`** carries the contract (`IConnectorCredentialSource`, `ConnectorCredentialHandle`, `CONNECTOR_CREDENTIAL_SOURCE_SERVICE`) and `callWithBorrowedCredential`, the one rule a plugin driver presents a borrowed credential by: refreshed when it has expired, refreshed once and retried on a `401`, and a `503 SERVICE_UNAVAILABLE` naming the instance when the fresh one is refused too.
  
  Nothing changes for a datasource that binds its own secret with `external.credentialsRef`. The handle answers the grant-bearing kinds (OAuth2 and the app-credential exchange) through the same interface when connector instances can declare them; a driver written against it today needs no change then.
- 0a52b7d: feat: `os serve` publishes its datasource secret store's `resolve` as the kernel service `datasource-secret-resolver`, and `driver-odata` reads it when it is passed no secret store
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A stack served by `os serve` that mounts `createODataDriverPlugin` could not resolve its datasource's `external.credentialsRef`: the server's `sys_secret` store was handed only to the datasource admin, so a `sys_secret:` handle stored through Setup → Datasources did not resolve for the plugin, and the stack had to pass a `resolve` of its own. It now resolves with no code:
  
  ```ts
  plugins: [createODataDriverPlugin({ name: 'erp', serviceRoot: 'https://erp.example.com/odata/', auth: { scheme: 'bearer' } })],
  datasources: [{ name: 'erp', driver: 'erp', config: {}, schemaMode: 'external',
    external: { credentialsRef: 'sys_secret:…' } }],
  // no `secrets` option: under os serve the handle resolves through the server's own store
  ```
  
  - **`@objectstack/cli`**: `os serve` registers the read half of the datasource secret binder it builds as the kernel service `datasource-secret-resolver` (plugin `com.objectstack.cli.datasource-secret-resolver`). Only `resolve` is published; storing and removing a credential stays the datasource admin's. It decrypts datasource credentials only: a settings secret or a secret field's row in `sys_secret` does not open through it. When `os serve` builds no binder (no crypto provider), the service is not registered.
  - **`@objectstack/driver-odata`**: when `options.secrets` is absent, the plugin reads the `datasource-secret-resolver` service at the first request. An explicit `options.secrets` still wins. With neither, the request is refused as before, sent to nobody, and the message now names the service.
  - **`@objectstack/types`**: `DATASOURCE_SECRET_RESOLVER_SERVICE` and `IDatasourceSecretResolver`, the contract a host publishes the resolver under and every plugin driver that dereferences a `credentialsRef` reads it by: an explicit store first, the service looked up at the first request (never at `init`), fail-closed when neither resolves.
- 00c9a0b: fix: a plugin-driver datasource refused at boot for its connector instance's credential recovers on the next granted borrow, and the connector call path withholds the form-encoded spelling of a credential
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@objectstack/service-datasource`**: a datasource served by a plugin driver (driver-odata) that names `external.connector`, whose instance could not lend at boot (undeclared, disabled, no `auth`), was recorded `failed-credentials` and marked unavailable until a restart, although the driver borrows again on every request and served as soon as the instance was repaired. The first borrow the lender grants for that instance now retracts the verdict and the engine's unavailable mark, so Setup → Datasources shows it available again with no restart. A grant for any other instance leaves it standing. The degraded-boot banner says which recovery applies; with no lender registered the verdict still lasts until a restart.
  - **`@objectstack/types`**: `IConnectorCredentialSource` gains an optional `onLent(listener)`, called with the instance's name on every granted borrow and returning the unsubscribe. A source without it keeps working; nothing then retracts such a verdict.
  - **`@objectstack/service-automation`**: the connector credential source implements `onLent`. The connector call path's `credentialForms` now takes its list from `borrowedCredentialForms`, so an upstream that echoes an API key in a form-encoded query string (a space written `+`) has that spelling withheld from the degraded reason, the stored status and the logs, as a datasource borrowing the same credential already had.
- 645534d: fix: a flow an administrator switched off is refused with a plain sentence, the same one a switched-off action reads as
  
  Clause-②: no
  Metadata-protocol: none
  
  - **The flow refusal** (`@objectstack/service-automation`). A packaged flow an administrator switched off is still refused `FLOW_DISABLED`, at every door that runs it: its trigger, a direct run, and a parent flow that calls it as a subflow. The message now reads: "This flow is turned off for this deployment. An administrator can turn it on again in its package's Automations in Studio, or copy it there under a new name." It no longer names the ledger table or the ADR. The engine writes those, with the code and the flow's name, to an `info` log line each time it refuses one. A flow disabled by its own status (`obsolete` / `invalid`) still reads "Flow '…' is disabled", so the two reasons stay distinguishable.
  - **One sentence for both** (`@objectstack/types`, `@objectstack/objectql`). `describeTurnedOffPackagedItem('action' | 'flow')` builds the sentence. The action refusal (`ACTION_DISABLED`) reads from it too, and its wording is unchanged. The two sentences differ in two clauses: where an administrator turns the item back on (an action under Setup › Packaged Actions, a flow in its package's Automations in Studio), and what can be done meanwhile (a flow can be copied under a new name, and an action cannot, so the action sentence offers another action instead).
- 3238750: feat(spec)!: `oauth2` and `app-credential` join declarative connector-instance auth, and the runtime `oauth2` variant is retired (ADR-0143 S0, #28137)
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered connector-auth-config-oauth2-retired -->
  
  An upstream that takes no static credential (an OAuth 2.0 API, a Feishu, DingTalk or WeCom app) had no open-tier way to be declared: the instance `auth` stopped at four static kinds, and the runtime `authentication` shape had an `oauth2` variant that held a client secret and a refresh token inline and that nothing ran. ADR-0143 opens the grant-bearing kinds on the instance, with the secret as a reference.
  
  - **`@objectstack/spec`**: `ConnectorInstanceAuthSchema` gains `oauth2` (D2.1), one strict shape per `grant` (`authorization_code` with PKCE always on, `client_credentials` for a confidential client), and `app-credential` (D2.2, `vendor` `feishu` / `dingtalk` / `wecom`, `appId`, a required `credentialRef`). The publish door refuses a missing `tokenUrl`, `clientId` or `authorizationUrl` at its key under `auth`, except on `provider: 'mcp'` over `http`, where the MCP authorization flow discovers them. An inline `clientSecret`, `refreshToken`, `accessToken` or `appSecret` is refused by name with the `credentialRef` prescription. `signed` is not a member (#26710). `ConnectorOAuth2Schema` is removed from `ConnectorAuthConfigSchema` (D7), and `ResolvedConnectorAuth` stays the four static kinds. The per-dispatch handle types (`ConnectorCredentialHandle`, `BorrowedConnectorCredential`, `BorrowedConnectorAuth`, `ConnectorCredentialRequest`) move into `@objectstack/spec/integration`, and `ConnectorProviderContext` gains an optional `credentialHandle` (D4). The D3 entry `connector-auth-config-oauth2-retired` names the removal for `os migrate meta`.
  - **`@objectstack/types`**: re-exports the four handle types from `@objectstack/spec/integration`; the same names, structurally unchanged.
  - **`@objectstack/service-automation`**: this server does not run the per-dispatch token resolution yet (ADR-0143 S1). A grant-bearing instance is held **degraded** with a reason that names its kind, and its upstream is never called without the credential. A datasource that borrows it through `external.connector` is refused with `422`, naming the kind.
  
  **BREAKING** for a connector that writes `authentication: { type: 'oauth2', ... }`.
  
  - **Before.** `authentication: { type: 'oauth2', authorizationUrl, tokenUrl, clientId, clientSecret, refreshToken }` was accepted, with the secret and the refresh token inline, and no runtime obtained or refreshed a token from it.
  - **Now.** `ConnectorAuthConfigSchema` refuses it at `type`, with a prescription naming ADR-0143 D7 and the replacement. No first-party source declares it.
  - **Fix.** Declare the grant on a declarative instance's `auth`, with the secret as a reference: `auth: { type: 'oauth2', grant: 'authorization_code', authorizationUrl, tokenUrl, scopes, clientId, credentialRef: 'VENDOR_CLIENT_SECRET' }`, or `grant: 'client_credentials'` without `authorizationUrl`. Code that registers a connector with a token it already holds passes `{ type: 'bearer', token }`.
- 399df5b: fix: the switched-off packaged item sentence names where the switch is now, not the retired Setup › Packaged automation page
  
  Clause-②: no
  Metadata-protocol: none
  
  `describeTurnedOffPackagedItem`, the sentence both refusal engines send when an administrator has switched a packaged action or flow off (`ACTION_DISABLED`, `FLOW_DISABLED`), named Setup › Packaged automation as the place to turn it on again. That page is retired: an action's switch is on Setup's Packaged Actions page, and a flow's switch, with New similar beside it, is on the flow in its package's Automations in Studio. The sentence now names each:
  
  - Action: "This action is turned off for this deployment. An administrator can turn it on again under Setup › Packaged Actions, or you can use another action."
  - Flow: "This flow is turned off for this deployment. An administrator can turn it on again in its package's Automations in Studio, or copy it there under a new name."
  
  Words only. The envelope codes are unchanged, and a machine reads those, not the sentence.
- 9bdfe37: fix(plugins)!: team and position recipients reach every holder past 10,000 rows in sharing and approvals, and a team, position or role holder read that fails is refused loudly instead of answered with nobody
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped and no metadata changes: the team and position expansions read lists they already read, to completion, and the holder checks refuse a read that already failed. The one new export (isObjectAbsentError in @objectstack/types) is an addition. No author has anything to rewrite. -->
  
  **BREAKING** only where a `sys_team_member`, `sys_user_position` or `sys_member` read fails: the team and position expansions and the user-scoped holder checks used to answer nobody (an empty list, or `false`) then, and now refuse.
  
  This completes the family the role and membership-tier fix started. The team and position reads still read once with a 10,000-row bound and turned any read error into nobody.
  
  - **Every holder, nobody else.** In plugin-sharing, `TeamGraphService.expandUsers` (`sys_team_member`, every `team` sharing recipient) and the assignment limb of `PositionGraphService.expandPositionUsers` (`sys_user_position`, every `position` sharing recipient) now read in pages of 10,000 ordered by id until the holders are exhausted. In plugin-approvals, the `team` approver and the assignment limb of the `position` approver (and every caller of the position expansion: escalation targets, reassign checks, `resolveAs` expressions) do the same. Past 10,000 holders, the holders past the 10,000th row used to get no grant and no approval slot. They now do.
  - **Smaller groups are unchanged.** A team or position held by fewer than 10,000 people issues one read, as before, and answers the same set.
  - **Loud, never short or empty.** A read that fails, or a page the driver returned without honouring the id cursor, now throws.
    - Sharing, whole-rule passes: the expansion rejects, so that rule's reconcile or revoke pass fails, its callers log their existing per-rule warning, and the grants it already holds stay. Before, a failed team read answered `[]`, and a failed assignment read answered the `sys_member.role` holders alone, so the retired-recipient revoke took grants away from people who still held the recipient.
    - Sharing, per-user recompute (a write to `sys_team_member` or `sys_user_position`): the holder checks `teamHasMember`, `holdsRole` and `PositionGraphService.holdsPosition` now refuse a failed read instead of answering `false`. The recompute logs `recipient membership re-evaluation failed` for that rule and user, and the user's grants stay. Before, an outage revoked that user's grants.
    - Approvals: the approver slot falls back to its literal (`team:ID` or `position:NAME`) and logs `could not be expanded — a directory or read-filter lookup failed` with its `error`. Before, a failed team read logged "expanded to nobody", and a failed assignment read routed a `position` approver to its membership-tier holders alone, which looked like a complete slate.
  - **Ownership queues: a position specification now contributes nobody on a `sys_user_position` outage.** A queue team specification whose `sys_team_member` read fails still contributes nobody, as before. A queue position specification whose `sys_user_position` read fails now contributes nobody too, on the expansion and on the queue's holder check alike, where before it contributed that position's `sys_member.role` transition-source holders. That is the posture the queue declares for a failed member-table read, reached here for the first time. Both now log once. Whether a queue should refuse instead is left to a ruling.
  - **A missing object is still no holders.** A stack that never registers, or never creates, `sys_team_member`, `sys_user_position` or `sys_member` keeps answering no holders through it. That is judged by the new `isObjectAbsentError(error, readObject)` in `@objectstack/types`: the shared missing-table predicate for that object, or the engine's `OBJECT_NOT_FOUND` naming that object. Any other error, including an absence of a different object, stays loud.
  
  **The remedy.** None is needed. A refusal means the membership table could not be read: fix that read, and the next expansion succeeds. A failed read is never cached.
- b64980a: feat(data): a host-configured default and maximum page size for list, report and analytics reads, and a per-query row budget, refused with a code that names the limit
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  What Clause-② widens: the published error-code vocabulary. `ErrorCode` (the union `ApiErrorSchema.code` parses against) gains one registered member, `QUERY_ROW_BUDGET_EXCEEDED`. A page size over the maximum answers the existing standard `MAX_RECORDS_EXCEEDED` (400), which gains its first producer. No metadata an author writes changes, and no existing code, status or response shape moves.
  
  A deployment can now bound how many rows one data API read returns and walks. Three environment variables, each a positive integer; all three unset is today's behaviour exactly, so a self-hosted deployment that sets none of them answers as before:
  
  - **`OS_DATA_DEFAULT_PAGE_SIZE`** — the page a read gets when it names no `limit`. Unset with a maximum set, the maximum is the default.
  - **`OS_DATA_MAX_PAGE_SIZE`** — the largest `limit` a read may name.
  - **`OS_DATA_QUERY_ROW_BUDGET`** — the most rows one query may walk: its `offset` plus the rows it returns.
  
  **Over a limit is refused, never clamped.** A clamp answers a different page from the one asked for, and a caller paging by its own `limit` would skip the rows in between. So a `limit` over the maximum answers `400 MAX_RECORDS_EXCEEDED`, and an `offset` plus `limit` over the budget answers `400 QUERY_ROW_BUDGET_EXCEEDED`. Both messages name the configured number, and both are refused before the driver is asked. Each refusal writes one `warn` line with the surface, the object (or analytics cube), the row count and the limit, and never a row value.
  
  **A read that names no limit:**
  
  - A list read (`GET /data/:object`, `POST /data/:object/query`, grouped or not) runs with the default page size as its `limit`. Its answer already says when more rows exist (`hasMore`, `total`), so this is an ordinary first page.
  - An analytics read (`query()` behind `/analytics/query`, and `queryDataset()`, the dataset door reports and dashboards read through) has no `hasMore`, so it is never cut silently. It runs with one row more than the default page size, and an answer with more rows than the default is refused with `MAX_RECORDS_EXCEEDED`, telling the caller to name a `limit` and page with `offset`.
  - With a row budget and no page size, an unpaged read runs with one row more than the budget leaves after its `offset`; an answer over the budget is refused with `QUERY_ROW_BUDGET_EXCEEDED`, and one that fits is served whole.
  
  The budget counts the rows a query walks through its window. Rows a database scans inside an aggregate or behind an unindexed filter are not visible to the data API and are not what it counts. The analytics doors judge the caller's own window; the dataset executor's internal passes (totals, measure-scoped queries) are not judged separately.
  
  A value that is not a positive integer, or a default above the maximum, fails at construction of the protocol and of the analytics service, naming the variable, so a typo never leaves the guard silently off.
  
  `@objectstack/types` exports the rule (`resolveQueryReadLimits`, `planQueryReadWindow`, `assertQueryReadRows`, `QueryReadLimitError` with one subclass per code, `QueryPageSizeExceededError` and `QueryRowBudgetExceededError`, and the variable and code names). `QUERY_ROW_BUDGET_EXCEEDED` is registered in the error-code ledger, and the error catalog's `MAX_RECORDS_EXCEEDED` entry names the page-size cause.
- Updated dependencies [ea025d3]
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
- Updated dependencies [63e3873]
- Updated dependencies [9bf6598]
- Updated dependencies [d9bf777]
- Updated dependencies [bb91ae8]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [13e85be]
- Updated dependencies [13dc413]
- Updated dependencies [eab4bba]
- Updated dependencies [e438a55]
- Updated dependencies [2205863]
- Updated dependencies [9fab076]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [031d97a]
- Updated dependencies [0c47e87]
- Updated dependencies [e01edb2]
- Updated dependencies [f79fa74]
- Updated dependencies [b358e79]
- Updated dependencies [5374967]
- Updated dependencies [8a218fc]
- Updated dependencies [1539aad]
- Updated dependencies [cdd9f0a]
- Updated dependencies [3fe9d25]
- Updated dependencies [2ecf6a7]
- Updated dependencies [fbe344b]
- Updated dependencies [354dfcd]
- Updated dependencies [d887aa9]
- Updated dependencies [39fd5fb]
- Updated dependencies [81b4599]
- Updated dependencies [c13ef04]
- Updated dependencies [6eaf404]
- Updated dependencies [79ed6f7]
- Updated dependencies [40320f1]
- Updated dependencies [49d652e]
- Updated dependencies [0fb0dda]
- Updated dependencies [e3470ed]
- Updated dependencies [9ac5ae5]
- Updated dependencies [c082af6]
- Updated dependencies [6dbff8e]
- Updated dependencies [c63ce2a]
- Updated dependencies [12b5aec]
- Updated dependencies [8b1740a]
- Updated dependencies [b88519e]
- Updated dependencies [e5b5c5b]
- Updated dependencies [10f27b6]
- Updated dependencies [fe9e856]
- Updated dependencies [d4ff1a0]
- Updated dependencies [ae16687]
- Updated dependencies [efdf11a]
- Updated dependencies [2655ebd]
- Updated dependencies [14e9685]
- Updated dependencies [0cd578f]
- Updated dependencies [a33fce2]
- Updated dependencies [385aa12]
- Updated dependencies [8bb2c31]
- Updated dependencies [8d79bbd]
- Updated dependencies [b8f4acc]
- Updated dependencies [4145210]
- Updated dependencies [194e66c]
- Updated dependencies [57c51aa]
- Updated dependencies [3604371]
- Updated dependencies [73b7270]
- Updated dependencies [6762dd9]
- Updated dependencies [556f323]
- Updated dependencies [b445807]
- Updated dependencies [6abcb72]
- Updated dependencies [7735d1d]
- Updated dependencies [86edcaf]
- Updated dependencies [ad3a640]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [4fa4f2c]
- Updated dependencies [76b4ae4]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [fbb8bec]
- Updated dependencies [aad9ad5]
- Updated dependencies [e0aed00]
- Updated dependencies [72b08ee]
- Updated dependencies [bf658d1]
- Updated dependencies [3702be4]
- Updated dependencies [4a5396b]
- Updated dependencies [9d29223]
- Updated dependencies [7538f27]
- Updated dependencies [21c4bdd]
- Updated dependencies [2c683cf]
- Updated dependencies [86c9d53]
- Updated dependencies [bfdaba4]
- Updated dependencies [8441a01]
- Updated dependencies [0027c4a]
- Updated dependencies [684f2f6]
- Updated dependencies [869fa76]
- Updated dependencies [74aae1e]
- Updated dependencies [2b4b970]
- Updated dependencies [e063a87]
- Updated dependencies [7811c3f]
- Updated dependencies [755e285]
- Updated dependencies [07585bf]
- Updated dependencies [2695de7]
- Updated dependencies [0a4b0fb]
- Updated dependencies [b373263]
- Updated dependencies [d3b0a40]
- Updated dependencies [a68430a]
- Updated dependencies [6da8c3c]
- Updated dependencies [1ea3fe9]
- Updated dependencies [3e0fd7a]
- Updated dependencies [f552fa8]
- Updated dependencies [dc4755c]
- Updated dependencies [4793aa4]
- Updated dependencies [3a054cb]
- Updated dependencies [f934a41]
- Updated dependencies [0c64014]
- Updated dependencies [a7bdac4]
- Updated dependencies [c3842ac]
- Updated dependencies [916531a]
- Updated dependencies [7e3822c]
- Updated dependencies [3cc45cc]
- Updated dependencies [3a2f4c0]
- Updated dependencies [5b7dbb8]
- Updated dependencies [8d36669]
- Updated dependencies [e26cf9a]
- Updated dependencies [6e0b16a]
- Updated dependencies [7c3cc88]
- Updated dependencies [9b1dc99]
- Updated dependencies [f3fe660]
- Updated dependencies [3739d8d]
- Updated dependencies [f4a8eed]
- Updated dependencies [8f36f6b]
- Updated dependencies [80a9f99]
- Updated dependencies [11a7f96]
- Updated dependencies [b357250]
- Updated dependencies [75c2658]
- Updated dependencies [35f2055]
- Updated dependencies [fb4e0bb]
- Updated dependencies [7d846b5]
- Updated dependencies [fc5d509]
- Updated dependencies [71de060]
- Updated dependencies [6fd87b7]
- Updated dependencies [d359857]
- Updated dependencies [3238750]
- Updated dependencies [f23e051]
- Updated dependencies [bed8306]
- Updated dependencies [04c8930]
- Updated dependencies [001c04b]
- Updated dependencies [8ce974c]
- Updated dependencies [2d3aa8c]
- Updated dependencies [85a1b9d]
- Updated dependencies [361ea24]
- Updated dependencies [ea1751b]
- Updated dependencies [3fd4d6b]
- Updated dependencies [a00f335]
- Updated dependencies [700ec85]
- Updated dependencies [8bceb6a]
- Updated dependencies [8771726]
- Updated dependencies [ef0f6a1]
- Updated dependencies [9eaa209]
- Updated dependencies [ba0084e]
- Updated dependencies [462935d]
- Updated dependencies [0ecc2c4]
- Updated dependencies [d6e0967]
- Updated dependencies [519089e]
- Updated dependencies [16e7a80]
- Updated dependencies [044d201]
- Updated dependencies [12333ba]
- Updated dependencies [e7a6cc7]
- Updated dependencies [4d278c9]
- Updated dependencies [76bf6c5]
- Updated dependencies [1a95c74]
- Updated dependencies [5114b0e]
- Updated dependencies [e62dcc5]
- Updated dependencies [0c1829a]
- Updated dependencies [bc02a77]
- Updated dependencies [36fa4ff]
- Updated dependencies [c594e1c]
- Updated dependencies [e170d42]
- Updated dependencies [f5a400a]
- Updated dependencies [7b293c4]
- Updated dependencies [3fb74b6]
- Updated dependencies [b399cb8]
- Updated dependencies [a9782b3]
- Updated dependencies [8196881]
- Updated dependencies [8d208a4]
- Updated dependencies [5493b88]
- Updated dependencies [663b7c0]
- Updated dependencies [c708de6]
- Updated dependencies [50df124]
- Updated dependencies [3cb8553]
- Updated dependencies [70943dd]
- Updated dependencies [2081a5e]
- Updated dependencies [892eb66]
- Updated dependencies [2cba2eb]
- Updated dependencies [bf03ebb]
- Updated dependencies [2c3574c]
- Updated dependencies [1335c6b]
- Updated dependencies [bdb19ca]
- Updated dependencies [d8c611d]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [2ac698b]
- Updated dependencies [462b4f9]
- Updated dependencies [138dacf]
- Updated dependencies [7f4258f]
- Updated dependencies [1ac1c24]
- Updated dependencies [97ca257]
- Updated dependencies [104cd1a]
- Updated dependencies [f1d795b]
- Updated dependencies [b3d1415]
- Updated dependencies [078e581]
- Updated dependencies [18e4ac1]
- Updated dependencies [51058ef]
- Updated dependencies [f125ce4]
- Updated dependencies [b16ee8b]
- Updated dependencies [86d0a8c]
- Updated dependencies [d089dac]
- Updated dependencies [3557366]
- Updated dependencies [29c70ca]
- Updated dependencies [b5e7ba5]
- Updated dependencies [38a278b]
- Updated dependencies [bb82da1]
- Updated dependencies [85ea12f]
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [20f052d]
- Updated dependencies [9467a1b]
- Updated dependencies [8b65633]
- Updated dependencies [c268b72]
- Updated dependencies [d68d129]
- Updated dependencies [a20dcae]
- Updated dependencies [5d46f43]
- Updated dependencies [c9aaee9]
- Updated dependencies [3d6f230]
- Updated dependencies [7eb0b19]
- Updated dependencies [8e6ab05]
- Updated dependencies [e756782]
- Updated dependencies [aee9c47]
- Updated dependencies [0e75081]
- Updated dependencies [45b4922]
- Updated dependencies [31204d1]
- Updated dependencies [2c881fb]
- Updated dependencies [1bdf674]
- Updated dependencies [5f99582]
- Updated dependencies [63f962f]
- Updated dependencies [df8d020]
- Updated dependencies [6f09464]
- Updated dependencies [772b356]
- Updated dependencies [4008e62]
- Updated dependencies [b64bb72]
- Updated dependencies [b861525]
- Updated dependencies [6903c93]
- Updated dependencies [4b06a54]
- Updated dependencies [ebbb5b8]
- Updated dependencies [a81b7cb]
- Updated dependencies [eeb3117]
- Updated dependencies [a5fcd06]
- Updated dependencies [56076fd]
- Updated dependencies [fdb9a07]
- Updated dependencies [57958aa]
- Updated dependencies [59775a0]
- Updated dependencies [744211f]
- Updated dependencies [87956dc]
- Updated dependencies [3482f3d]
- Updated dependencies [a6a369e]
- Updated dependencies [5c4e752]
- Updated dependencies [4ab2e7e]
- Updated dependencies [589049b]
- Updated dependencies [d0f308c]
- Updated dependencies [4dc41e6]
- Updated dependencies [eb05ea2]
- Updated dependencies [55a4898]
- Updated dependencies [f87239a]
- Updated dependencies [2ae8c89]
- Updated dependencies [a4daa85]
- Updated dependencies [b64980a]
- Updated dependencies [bbb98c4]
- Updated dependencies [1bb9536]
- Updated dependencies [2bf71ce]
- Updated dependencies [c1af99c]
- Updated dependencies [99a6a78]
- Updated dependencies [1a8ba3f]
- Updated dependencies [1a8ba3f]
- Updated dependencies [3ac22c9]
- Updated dependencies [ceef714]
- Updated dependencies [b388cfe]
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [cfd237f]
  - @objectstack/spec@18.3.0

## 18.2.0

### Patch Changes

- 48e84a9: fix(objectql,types,rest)!: a database NOT NULL refusal on a declared field is the record validator's `ValidationError` at every door, named by the field's label
  
  A field declared `storage: { notNull: true }` without `required` is ADR-0113's engine-populated column: the record validator judges `required` only, so a write with no value for it reaches the driver and the database refuses it. The engine let the driver's error out, and each HTTP door classified it from the driver's text its own way. For the same refused write, the runtime dispatcher's `/data` POST and PATCH answered `500 INTERNAL_ERROR`, the actions door answered `400 VALIDATION_ERROR` with the driver's text and `declaredCode: 'SQLITE_CONSTRAINT_NOTNULL'`, and `RestServer` answered `400 VALIDATION_FAILED` relabelled by a second object read on its own `POST` / `PATCH` only.
  
  Clause-②: yes (narrowing: `@objectstack/types` adds the export `notNullViolationSite` and retires `notNullRefusalSite` and `relabelNotNullRefusal`; the HTTP doors' answer for this refusal moves to the record validator's envelope)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-export-retired @objectstack/types#notNullRefusalSite, @objectstack/types#relabelNotNullRefusal) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite. What retires is two function exports of `@objectstack/types`' published entry, whose only consumer was `@objectstack/rest`'s door-side relabel, retired in this same change; no other consumer was found in this repository (its `ui/` and `examples/` included) or in hotcrm. The affected party is a TypeScript caller, and the compiler at that call site delivers the break. -->
  
  **BREAKING** (an export retirement and a wire-answer change), shipped as `patch`: no metadata protocol kind moves.
  
  - **`@objectstack/objectql`.** The write doors' driver exits (single-row and batch insert, the autonumber retry, by-id and predicate update) translate a driver NOT NULL refusal on a field the object's field map holds into the record validator's own `ValidationError` (`code: 'VALIDATION_FAILED'`), built by the validator's own builder with the validator's message context: one field error, `code: 'required'`, the field named by its label (translation bundle, then declared `label`, then API name) in the caller's locale, with the sentence the validator gives the same verb (`required` on insert, `required_cleared` on update). The driver's error rides `cause`, and the doors' log line still carries the database's own diagnosis. Left as the driver threw it: a column no field declares, a refusal the driver attributes to another table, and a NOT NULL code whose column the driver did not name. `required` and `storage.notNull` stay apart (ADR-0113 D1 / D2): no pre-write check reads `storage.notNull`.
  - **Every door answers it alike**, because every door already answers that class alike: the dispatcher `/data` POST and PATCH now answer `400 VALIDATION_FAILED` (was `500 INTERNAL_ERROR`), the actions door `400 VALIDATION_FAILED` with the field envelope (was `400 VALIDATION_ERROR` with the driver's text), and `RestServer`'s `POST` / `PATCH` and its `/data/:object/batch` rows answer the validator's envelope and sentence. Import rows, the public form submit and MCP write through the same engine doors and answer the same class through the same arms; they were not driven separately. On `RestServer` the body is now exactly the validator's `required` shape: `fields[0]` carries `label`, there is no `hint`, and a `PATCH` writing null reads the clear-out sentence.
  - **`@objectstack/types`.** New export `notNullViolationSite(error)`: the column (and table, where the dialect names it) of a driver's NOT NULL refusal, read from the error's codes (better-sqlite3 `SQLITE_CONSTRAINT_NOTNULL`; libsql `extendedCode` / `rawCode: 1299`; node-postgres `23502` with its `column` / `table` fields; mysql2 `ER_BAD_NULL_ERROR` / `errno: 1048`), then its text (all sql.js gives), then one step down its `cause` chain. An error whose code names another refusal is not read for NOT NULL text. `mapDataError`'s NOT NULL branch is unchanged, and answers the column no field declares.
  - **`@objectstack/rest`.** The `/data` create and update doors' NOT NULL relabel (`not-null-refusal-label.ts`) retires: every path it served is an engine write.
  
  Migration, for a TypeScript caller of the retired exports:
  
  - FROM `notNullRefusalSite(answer)` TO `notNullViolationSite(error)`: ask the driver's error, not `mapDataError`'s answer.
  - FROM `relabelNotNullRefusal(answer, { message, declaresNotNull })` TO nothing (no replacement): write through the engine, which answers a declared field's NOT NULL refusal as a labelled `ValidationError` itself.
- 1af2cea: fix(runtime,types)!: a NOT NULL refusal on a column no field declares answers `RestServer`'s `400 VALIDATION_FAILED` body at the dispatcher `/data` and actions doors too
  
  Since #24768 the engine refuses a NOT NULL violation on a field the object declares as its own `ValidationError`, which every door answers alike. A column no field declares (drift: the field left the metadata and its NOT NULL column stayed in the table) still leaves the engine as the driver threw it, and the doors answered that refusal three ways. `RestServer`'s `POST /data/:object` answered `mapDataError`'s NOT NULL arm: `400 VALIDATION_FAILED`, the column's sentence, its `required` field entry and the drift `hint`. The runtime dispatcher's `POST /data/:object` let it reach the Hono exits, which answered `500 INTERNAL_ERROR`. The actions door answered `400 VALIDATION_ERROR` with the driver's text (the physical table and column) as the message and the driver's code as `declaredCode`.
  
  Clause-②: yes (widening: `@objectstack/types` adds the export `driverNotNullRefusalAnswer`)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition, stored row or stored shape is added, removed, renamed or re-shaped, and no exported declaration is removed or narrowed, so there is nothing for `objectstack migrate meta` to rewrite. What changes is the status, code and body two HTTP doors answer for one refusal, a driver NOT NULL refusal on an undeclared column: every write that was refused is still refused and every write that was served is still served. The remedy is on the consumer's side, reading `code` and `details`; never a rewrite of a package source or a stored row. The other categories are closed on facts: both packages publish (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (a wire-answer change), shipped as `patch`: no metadata protocol kind moves.
  
  - **`@objectstack/types`.** New export `driverNotNullRefusalAnswer(error, object?)`: `mapDataError`'s NOT NULL arm answer (`{ status, body }`) when classification answers the error with that arm, `undefined` for every other answer. Every arm ahead of it (a declared status, a sandboxed body's throw, a unique violation, an unknown column, the record validator's `ValidationError`) still decides first. `mapDataError`'s own answers are unchanged.
  - **`@objectstack/runtime`.** The dispatcher's `/data/:object` routes answer that refusal themselves with `400`, `error.code: 'VALIDATION_FAILED'`, the column's sentence as `error.message`, and `fields`, `hint` and `object` in `error.details` (was a thrown `500 INTERNAL_ERROR`). The actions door answers the same body (was `400 VALIDATION_ERROR` with the driver's text and `declaredCode`). The driver's text and code no longer reach either wire.
  - A `PATCH` cannot reach such a column: naming it is refused before the driver as an undeclared field (`400 INVALID_FIELD`), on both `/data` doors alike, as before.
  - The answers for a field the object declares are unchanged.
- 8061f33: chore(packages): publishing metadata — per-format types in `exports`, declared `sideEffects`, and a README for the 18 published packages without one
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a fresh `origin/main` build of all 73 published packages outside `ui/`, each staged as `npm pack` would ship it, with publint 0.3.25 and @arethetypeswrong/cli 0.18.5. Before: 73 of 73 packages carried at least one publint message and 48 carried an attw problem. After: 3 packages carry a publint message and 16 carry an attw problem, each remaining class needing a change this one deliberately does not make — an export-map shape change, or a dual-build fix in `@objectstack/core`.
  
  - **Types per module format.** On 38 manifests one `types` entry served both formats, so a TypeScript consumer importing the ESM build was handed the CJS declarations — every one of attw's 38 `FalseCJS`. Each `{types, import, require}` entry becomes `{import: {types, default}, require: {types, default}}` pointing at the declaration file the same tsup run already emits for that format. No subpath is added or removed, and no JavaScript target moves. `@objectstack/core` keeps its single `types` entry: its `.d.ts` and `.d.cts` declare the same classes with private members, so serving them per format gives a consumer that reaches `core` through both resolution modes two incompatible `ObjectKernel` types, which is `@objectstack/plugin-dev`'s declaration build (it awaits `import('@objectstack/objectql')` inside a CommonJS build). Its `FalseESM` therefore stays, measured and unfixed here.
  - **`sideEffects` on the 72 manifests that declared none**, read per package rather than set in bulk: `@objectstack/service-cluster-redis` registers its `redis` cluster driver at module load and `create-objectstack`'s bin reaches its program through a bare import, so both declare their entry files side-effectful; everything else is `false`.
  - **`publishConfig: { access: 'public' }`** on the 17 that had none, the value the other 56 already declare.
  - **`type`** on the 39 that shipped `.js` without declaring a format — every `.js` under their `dist/` was read first and is CommonJS, which is what the absent field already meant — **`engines.node >= 22.0.0`** on the 22 that had no `engines`, and **`repository.url`** as the full `git+https://` git URL on 71.
  - **A README for 18 published packages that had none**: one paragraph, the first import a reader writes, and a link to the package's docs page. They are the pages npm renders, and for these 18 npm rendered nothing.
- 3b480e0: docs: TypeScript's legacy `node10` module resolution is unsupported for packages with subpath exports
  
  Clause-②: no
  Metadata-protocol: none
  
  These fifteen packages declare their entry points only through `exports`, including subpaths such as `@objectstack/spec/kernel`. TypeScript's legacy `node10` resolution (`moduleResolution: "node"`, the default when `module` is `commonjs`) ignores `exports`, so a project configured that way cannot resolve the types of any subpath import, while the root entry still appears to work. Each package's README now says so in one line, and the plugin development guide gains a "Module resolution" paragraph. No `exports` map changes and no `typesVersions` fallback is added.
  
  What to do: set `moduleResolution` to `node16`, `nodenext` or `bundler` in the consuming project's `tsconfig.json`.
- Updated dependencies [384bb7b]
- Updated dependencies [fc4ac58]
- Updated dependencies [a0fac02]
- Updated dependencies [ab0bc89]
- Updated dependencies [42d9fe8]
- Updated dependencies [2af790f]
- Updated dependencies [cc10e74]
- Updated dependencies [8654435]
- Updated dependencies [888d686]
- Updated dependencies [f6ba134]
- Updated dependencies [b77bb37]
- Updated dependencies [f1ddace]
- Updated dependencies [9993165]
- Updated dependencies [557973d]
- Updated dependencies [49653f9]
- Updated dependencies [6021b5e]
- Updated dependencies [7cd2ebf]
- Updated dependencies [4bcc4df]
- Updated dependencies [47af3dd]
- Updated dependencies [07586f5]
- Updated dependencies [fa44dd2]
- Updated dependencies [0c81694]
- Updated dependencies [4034f47]
- Updated dependencies [52f3f51]
- Updated dependencies [d727348]
- Updated dependencies [5e113b3]
- Updated dependencies [493a6c4]
- Updated dependencies [d65cbb6]
- Updated dependencies [f00e8d5]
- Updated dependencies [d1663ba]
- Updated dependencies [2163e80]
- Updated dependencies [b00fc55]
- Updated dependencies [dd5e355]
- Updated dependencies [e2a4b6a]
- Updated dependencies [3446d43]
- Updated dependencies [436d284]
- Updated dependencies [dc71845]
- Updated dependencies [6d9d3ef]
- Updated dependencies [be531f6]
- Updated dependencies [f0b33ee]
- Updated dependencies [9ca36b1]
- Updated dependencies [39a78b1]
- Updated dependencies [c8cb510]
- Updated dependencies [9494dd8]
- Updated dependencies [8061f33]
- Updated dependencies [617f27e]
- Updated dependencies [b029c90]
- Updated dependencies [495fa07]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [4548ba3]
- Updated dependencies [6a2866a]
- Updated dependencies [3a2d38c]
- Updated dependencies [17f8217]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/spec@18.2.0

## 18.1.0

### Patch Changes

- 915e940: feat: under a walled posture, `OS_PLATFORM_OWNER_ORGANIZATION` raises the access upgrade report in-app in the platform operators' own organization, beside the operator log line
  
  Clause-②: yes (widening: a new optional environment variable, `PLATFORM_OWNER_ORGANIZATION_ENV` and `resolvePlatformOwnerOrganization()` exported from `@objectstack/types`; unset, every posture behaves as before)
  Metadata-protocol: none
  
  Under `group` and `isolated` the boot access upgrade report reached the operator only as one `error` line in the server log. The notification family is organization-owned, a walled system write that names no organization is refused (ADR-0131 D9), and the operator belongs to no organization by default.
  
  - **New setting:** `OS_PLATFORM_OWNER_ORGANIZATION`, the id or slug of the operators' own organization, beside `OS_PLATFORM_OWNER_EMAIL`. It is read only under a walled posture.
  - **What it does:** with it set, the report emits the same `security.access_upgrade` notification, with the same `dedupKey` per finding set, stamped with that organization and addressed to the `OS_PLATFORM_OWNER_EMAIL` operators. It lands in that organization's Notification Events and the operators' inbox, and in no other organization. The operator line stays beside it.
  - **Use a dedicated organization that holds the operators only.** Every administrator of it can read the notification in Setup, and the findings can name other organizations' ids and rule names. Boot logs a `warn` for a configured operator who is not a verified member of it. It logs another `warn` for an administrator of it who is not a configured operator: an `owner` or `admin` member, or an `admin_full_access` or organization-admin grant scoped to it.
  - **A value naming no organization** logs one `error` naming the value and the fix, and raises nothing in-app. It never falls back to another organization.
  - **Unchanged:** unset, the operator line is the only channel, worded as before. Under `single` the setting is ignored, and the Default Organization's administrators are told as before.
  
  The walled and `single` delivery now lives in one helper, `upgrade-report-delivery.ts`, so the non-access upgrade report (#24447) can raise its findings the same way.
- Updated dependencies [448374d]
- Updated dependencies [7cacad5]
- Updated dependencies [df8bb40]
- Updated dependencies [0091d84]
- Updated dependencies [5e9b100]
- Updated dependencies [7532ea3]
- Updated dependencies [fde7456]
- Updated dependencies [de9cd1f]
- Updated dependencies [925fd07]
- Updated dependencies [e7befa7]
- Updated dependencies [55d7aab]
- Updated dependencies [0715fac]
- Updated dependencies [60b42cd]
- Updated dependencies [b9a79ef]
- Updated dependencies [63085c3]
- Updated dependencies [0b8bce4]
- Updated dependencies [2069b81]
- Updated dependencies [1862d8d]
- Updated dependencies [30d21f6]
- Updated dependencies [eddffc3]
- Updated dependencies [69712d5]
- Updated dependencies [e939357]
- Updated dependencies [045858f]
- Updated dependencies [baedcec]
- Updated dependencies [03c12a5]
- Updated dependencies [386f60f]
- Updated dependencies [28c9a2c]
- Updated dependencies [2354058]
- Updated dependencies [edcc8ce]
- Updated dependencies [fccbd9d]
- Updated dependencies [c8f4c43]
- Updated dependencies [02ad31a]
- Updated dependencies [03966ce]
- Updated dependencies [e3aa111]
- Updated dependencies [863c580]
- Updated dependencies [7f5b19d]
- Updated dependencies [14e7239]
- Updated dependencies [fe0ec2b]
- Updated dependencies [dfab597]
- Updated dependencies [9127f23]
- Updated dependencies [24360dc]
- Updated dependencies [ecb4e69]
- Updated dependencies [bda53bb]
- Updated dependencies [b964ea1]
- Updated dependencies [9019af9]
- Updated dependencies [45f9962]
- Updated dependencies [e5eab06]
- Updated dependencies [dc532e8]
- Updated dependencies [5f30f00]
- Updated dependencies [7db1697]
- Updated dependencies [f5b6b3f]
- Updated dependencies [f4112a7]
- Updated dependencies [303aef0]
- Updated dependencies [d12e650]
- Updated dependencies [830a63a]
- Updated dependencies [1000cc7]
- Updated dependencies [bdf762c]
- Updated dependencies [27b3f1f]
- Updated dependencies [7c68b10]
- Updated dependencies [025f6de]
  - @objectstack/spec@18.1.0

## 18.0.0

### Minor Changes

- 3230d66: fix(types): a NOT NULL refusal's hint no longer tells the author to declare the field `required`, and the caller that holds the field map can name the field by its label
  
  Clause-②: yes (widening: three additive exports, `notNullRefusalSite`, `relabelNotNullRefusal` and the type `NotNullRefusalSite`, consumed by `@objectstack/rest`'s `/data` doors; no accept set, status or code moves, and the refusal's `fields[]` keys and codes do not move)
  
  - **The hint holds for both ways in.** `mapDataError` classifies a driver's NOT NULL refusal from the driver's text, which names the column and nothing else. Its hint used to lead with "provide it, or declare the field `required` in the object metadata". For a field declared `storage: { notNull: true }` without `required` (ADR-0113's engine-populated column, filled by a hook or a default), declaring `required` is the move ADR-0113 D1 / D2 rule out: it puts the demand back on the form. The hint now leads with "requires a value: provide one", and names drift (`os migrate`) only as the case where the object declares neither `required` nor `storage.notNull`.
  - **`notNullRefusalSite(answer)` and `relabelNotNullRefusal(answer, { message, declaresNotNull })`.** The first answers the column, and the table where the dialect names one (SQLite, Postgres), when `answer` is the NOT NULL refusal `mapDataError` built. It answers `undefined` for every other answer, including a record validator's own `required` refusal with the same `code`. The second replaces `error` and `fields[0].message` with the caller's sentence. For a field that declares `storage.notNull`, it also replaces the hint with one that names neither `required` nor `os migrate`. Every other key and value is unchanged. The classification itself still reads no field map.
- 5cfd866: feat(sharing): a share-link password can be sent in the `X-Share-Password` header whatever its characters, under a declared encoding (`X-Share-Password-Encoding: utf-8`)
  
  Clause-②: yes (widening)
  
  - **What was missing.** A browser cannot put a character above U+00FF in a request header (`Headers` throws a `TypeError` before the request leaves), and it strips leading and trailing spaces. `createLink` accepts any password, so a link whose password has a CJK character or an emoji could not be opened through the header.
  - **What is now accepted.** A new companion request header, `X-Share-Password-Encoding`, declares how `X-Share-Password` is encoded. Its one value is `utf-8`, compared case-insensitively. Under it, `X-Share-Password` carries the password's UTF-8 bytes percent-encoded, as `encodeURIComponent(password)` produces them, and both public routes (`GET /api/v1/share-links/:token/resolve` and `/:token/messages`) decode it on both mounts: the sharing plugin's routes and the runtime dispatcher's `/share-links` domain. Both read the pair through one helper, `readSharePasswordHeader`, exported from `@objectstack/types` with the header-name constants.
  - **Unchanged.** Without `X-Share-Password-Encoding`, `X-Share-Password` is read raw, exactly as before, so every value a client sends today resolves as it did. That includes a Latin-1 password and a raw password containing `%`; the server never percent-decodes a value nobody declared encoded. The `?password=` query parameter is still read first, and when it is present the header pair is not read.
  - **What is refused.** `X-Share-Password-Encoding` naming any other value, or a password header that is not percent-encoded UTF-8 under `utf-8` (a `%` without two hex digits, octets that are not well-formed UTF-8, a character outside visible ASCII), answers `400 VALIDATION_FAILED` before the token is looked up. It is never compared raw instead. The message names the headers and the rule, never the presented value.
  - **Response headers.** Both public routes now answer `Vary: X-Share-Password, X-Share-Password-Encoding`, still beside `Cache-Control: no-store`.
  - **Cross-origin clients.** `X-Share-Password-Encoding` is in the default CORS preflight allow-list (`DEFAULT_CORS_ALLOW_HEADERS` in `@objectstack/plugin-hono-server`, which the `@objectstack/hono` adapter also applies). A deployment that passes its own `allowHeaders` must add `X-Share-Password-Encoding` beside `X-Share-Password` to let a cross-origin client send an encoded password.
- 8f2e808: feat(meta): the `/meta` item read serves the ADR-0008 version token, `If-None-Match: *` pins a save that expects no row, and the 409 `METADATA_CONFLICT` body carries the current version as data
  
  Clause-②: yes (narrowing)
  
  **BREAKING** for two request shapes on `PUT /api/v1/meta/:type/:name` that were answered `200` before this release and are now refused `400 VALIDATION_ERROR`, with nothing written: an `If-None-Match` header whose value is anything but `*` (an entity-tag, a list, a weak `W/"*"`, an empty value), and an `If-None-Match` header sent beside `If-Match`. Before, the door did not read `If-None-Match` at all and wrote the body, unguarded or under the `If-Match` alone. The remedy: send `If-None-Match: *` alone to save only where no row exists, or `If-Match` with the version you read alone to save only over that version. No first-party client sends `If-None-Match` on a `PUT`: the SDK sends it only on its cached `GET`, and objectui's ETag hook has no caller.
  
  ADR-0008's optimistic lock on `PUT /api/v1/meta/:type/:name` takes the version a client read as `If-Match`, but a client can only send a token it was served, and only a save receipt served one. So the first save after a load could not be pinned: two editors who each loaded an item and saved once overwrote each other. Three additions close that.
  
  - **The read serves the token.** `GET /meta/:type/:name` now carries `version` (declared on `GetMetaItemResponseSchema`): the keyed token of the stored row a save to this item would compare against, at the read's scope (the caller's organization partition and `?package=`) and lifecycle (`?state=draft` for the draft row, the plain read for the active row). It is the same producer and the same row as the save receipt's `version`, so a read after a save serves the receipt's token byte for byte. Send it back as `If-Match`. `null` means no stored row is there (an item served from code or a package artifact, or from a row in a scope the save does not write), so the next save is a create. The cached published-value branch (the default plain read) and `?preview=draft` publish no `version`, as they publish no `lock`; their `ETag` stays the cache validator and is not the token.
  - **"Expect no row" can be said.** `If-None-Match: *` on `PUT /meta/:type/:name` (with `?mode=draft` for a draft) saves only where no row of that lifecycle exists, and is refused `409 METADATA_CONFLICT` once one does. This is the `parentVersion: null` pin `SaveMetaItemRequestSchema` already declared, now reachable over HTTP. The header takes `*` alone: any other value, or `If-None-Match` beside `If-Match`, is refused `400 VALIDATION_ERROR` and nothing is written. No first-party client sends `If-None-Match` on a `PUT`. A save with neither header is last-writer-wins, as before.
  - **The conflict body names the current version as data.** The 409 of the `/meta` item write doors (save, publish, rollback, reset) now carries `currentVersion` beside the unchanged `error` sentence: the token the sentence names, or `null` when no row of the target lifecycle exists (declared as `MetadataConflictErrorSchema`). On the save door it equals the token the next read at the same address serves, so a client offering "reload" or "overwrite" re-pins without parsing prose. The SDK already exposes it as `err.details.currentVersion`.
  - **The receipts' `version` describes are corrected.** `SaveMetaItemResponseSchema.version`, `PublishMetaItemResponseSchema.version` and the package publish door's `published[].version` said "Content hash … currently emitted as `sha256:`" and "409 `metadata_conflict`". The token has been the keyed `hmac-sha256:` digest of the stored content hash since the doors stopped serving the raw hash, and the conflict code on the wire is `METADATA_CONFLICT`. Only the description text moves.
  
  <!-- adr-0087: not-required (no-migration-prescription) A refusal at one runtime write door of two request-header shapes that door never read, not a metadata change: no spec key, export, response field or stored shape is removed, renamed or re-shaped, so there is no tombstone and nothing for `objectstack migrate meta` to rewrite. What narrows is which `PUT /meta/:type/:name` requests the door answers: a request carrying an `If-None-Match` value other than `*`, or `If-None-Match` beside `If-Match`, is refused before any write, where it was written unguarded. The remedy is a choice of precondition only the client can make (which of the two it meant), so no conversion entry can derive it. Census: measured on this repo at the merge base, no first-party sender puts `If-None-Match` on a `PUT` (`@objectstack/client` sends it only from `meta.getCached`, a `GET`); on the objectui checkout, `useETagCache` sets it and has zero in-repo callers. Not measured: third-party and hosted-tenant HTTP clients. The other categories are closed on facts: the packages publish (not unpublished); no ADR-0087 id covers this door and this diff adds none (not registered / already-registered); and the change is a door verdict over request headers, not a published runtime interface or a type surface alone (not runtime-interface-only / type-surface-only). -->
- a45d5d8: fix(auth): a server-side session read no longer renews a browser session behind its cookie (#22258)
  
  **What was wrong.** better-auth's `getSession` renews a session older than `session.updateAge`: it moves `sys_session.expires_at` to `now + expiresIn` and stages the renewed session cookie on that call's own response. Ten doors read the session in-process (`auth.api.getSession`) and answer with their own response, so the renewal landed in the database and its cookie was discarded. The browser kept its old cookie, later `GET /api/v1/auth/get-session` calls found a fresh row and re-issued nothing, and the cookie expired first: a dead cookie beside a live bearer, and every cookie-only path then saw a signed-out user. Measured on a fresh dev stack (better-auth 1.7.3, `expiresIn` 604800 s, `updateAge` 86400 s, a session aged to `now + expiresIn − updateAge − 60 s`): `GET /api/v1/data/:object`, `GET /api/v1/auth/me/permissions`, `GET /api/v1/meta/object`, `GET /api/v1/i18n/locales`, `GET /api/v1/packages`, `GET /api/v1/marketplace/install-local` and the MCP door each moved `expires_at` by +86460 s and set no session cookie.
  
  **The rule now, decided by what the request carries.**
  
  - **A session cookie** (a browser, including a console that sends its cookie beside its bearer): the in-process read passes `query.disableRefresh`. The session renews only through `GET /api/v1/auth/get-session`, which re-issues the cookie with `Max-Age = expiresIn`, so cookie and session expire together. Measured after the change: every door above leaves `expires_at` unchanged on a cookie request and sets no cookie.
  - **No session cookie** (a bearer-only client: `@objectstack/client` outside a browser, the `os` CLI): unchanged. A data read past `updateAge` still renews the session (+86460 s, measured on the same doors), so an active bearer client keeps sliding forward without calling `get-session`. No cookie is ever set on a response to a request that sent none.
  
  **Upgrading.** Nothing to change. A browser session renews whenever the app calls `GET /api/v1/auth/get-session`; a tab that never calls it now signs out at the session's real expiry instead of keeping a live bearer beside a dead cookie.
  
  `@objectstack/types` gains `inProcessSessionReadInput(headers)` (the `getSession` input for an in-process read: the request's own headers, plus `query: { disableRefresh: true }` when they carry a better-auth session cookie), `carriesSessionCookie(headers)` and the `InProcessSessionReadInput` type. A host that calls `auth.api.getSession` itself should read through `inProcessSessionReadInput` for the same reason.
  
  The same rule is applied to the in-process `auth.api.getSession` readers in `@objectstack/plugin-auth`, `@objectstack/plugin-webhooks`, `@objectstack/plugin-sharing`, `@objectstack/service-storage`, `@objectstack/service-settings` and `@objectstack/service-datasource` by their own changeset.
- 6d5191e: An import row for the sandbox's own fault reads the create door's fault sentence, not the runner's diagnostic text (#22741)
  
  Clause-②: yes (widening)
  
  The QuickJS runner raises some `SandboxError`s itself: a hook or action body that runs past its CPU budget or past the wall-clock ceiling, calls a capability it was not granted, or meets a failed install or marshal. These carry no `innerMessage`. `POST /api/v1/data/:object` and `/createMany` answer them `500 INTERNAL_ERROR` `Internal server error`. The sync `/import` row and the `/import/jobs` stored row answered the runner's text instead, for example `hook 'guard' exceeded CPU budget of 50ms (after 3 pump iterations)`.
  
  - **`@objectstack/types`** exports `isSandboxOwnFault(error)`. It is `true` for an error whose `name` is `'SandboxError'` and whose `innerMessage` is not a non-empty string, which is how the runner marks the faults it raises itself. A body's refusal or crash carries `innerMessage` and answers `false`.
  - **`@objectstack/core`**'s import row applies the rule a crashed body already gets: when the sandbox raised the error and the create door answers it with a 5xx, the row's `error` is the door's sentence. The row's `code` is unchanged (`IMPORT_ROW_FAILED`). A driver error, and an error a code-defined hook threw, keep the row text they had.
- 3c1a046: fix: a route's catch-all `500` answers its own generic text, never the caught error's message, and `@objectstack/types` exports the writer that does it, `sendServerFault`
  
  Clause-②: yes (widening) — `@objectstack/types` gains one export, `sendServerFault`; nothing is removed, renamed or narrowed, and no response field changes shape.
  
  A declared 5xx does not carry the text of the error it caught: that text can name server internals, such as a path, a host or a table. The REST layer already withheld it. The storage, settings and i18n route families and the share-link routes answer in the nested `{ success: false, error: { code, message } }` envelope and did not: their catch-all `500` sent the caught error's message to the caller.
  
  - **What a caller now reads.** The same `status` and `code` as before, with the route's own generic text as `error.message`: `Internal error` on the storage and i18n routes, the route's message on the settings routes (`Failed to list manifests`, `Failed to read namespace`, `Failed to write namespace`, `Action failed`), and the route's `Failed to …` message on the share-link routes. On the storage routes this includes the metadata store's outage sentence, which an operator now reads in the server log.
  - **What the operator reads.** The original error, stack included, in one `[5xx]` server-fault line. The storage byte routes, which already withheld the text, logged two lines per fault and now log one. A line names the mounted route pattern when the route passes one, never the request URL.
  - **Unchanged.** Every `4xx` answer. The settings `SETTINGS_CRYPTO_UNAVAILABLE` refusal, which keeps its prescription. The authorization-store outage `503`, which keeps its declared code and message. The storage `501 NOT_IMPLEMENTED` answers. On the share-link routes, any error that declares its own `status` keeps the envelope it declares.
  - **`sendServerFault(res, status, code, message, thrown, request?)`** (new, `@objectstack/types`): writes `message` in the declared envelope, and hands `thrown` to the server-fault log with its stack, as the fault's one line. Use it for an arm that answers a caught fault. Keep `sendError` for a `4xx` and for a `5xx` whose text you wrote for the reader. `request` is the mounted route pattern, never the request URL.

### Patch Changes

- 014863d: fix(types): a write an authored hook condition refused because it could not be evaluated answers a coded `400 VALIDATION_ERROR`, not the unclassified `500 INTERNAL_ERROR`
  
  Clause-②: no (the write is refused before and after, with nothing stored; only the refusal's status and code move, onto the published `StandardErrorCode` member `VALIDATION_ERROR`; no accept set moves and no code is added)
  
  - **What changed on the wire.** A `HookConditionError` whose condition compiled and then faulted on the record it judged (`reason: 'unevaluable'`) is now a refusal at every data door: `400`, code `VALIDATION_ERROR`, and the hook's own message, which names the hook and the CEL fault and never the condition source or a record value. Before, it matched nothing and was answered `500 INTERNAL_ERROR` — on `@objectstack/rest`'s doors with a `[REST] Unhandled error` line, and on the runtime dispatcher's `/data` door (through `@objectstack/hono`'s catch-all) with the hook's message at status 500. A `/batch` row for the same throw now reads `VALIDATION_ERROR` with `httpStatus: 400` and the hook's message, where it read `INTERNAL_ERROR` with a withheld message.
  - **Why `400` and `VALIDATION_ERROR`.** The status is the one a validation rule that cannot be evaluated answers, and the two share one message builder. The code is the catalog member `400` names, because a hook's gate addresses no field and the per-field `VALIDATION_FAILED` envelope does not fit it.
  - **The log.** The refusal is handed to the caller, so `@objectstack/rest` no longer prints `[REST] Unhandled error` for it. Its log verdict reads the declaration from `resolveThrownHttpError`, as it does for any declared client refusal.
  - **Unchanged.** A condition that never compiled (`reason: 'uncompilable'`) keeps its sanitised `500` and its log line. That fault does not depend on the request, and its message quotes the condition source. A hook that refuses on purpose answers exactly as before.
- ec7c7e0: fix(types): a thrown exposure refusal about a second object names that object on the REST body (#22737)
  
  The shared REST error classification gains one arm for `OBJECT_API_DISABLED` and `OBJECT_API_METHOD_NOT_ALLOWED`. Both REST error doors ask it: `mapDataError`, and `resolveErrorResponse` behind `sendThrownError`.
  
  When the thrown error names an object other than the one the route addressed, the body's `object` is that object, and a `405` carries the effective operation set as `allowed`. The generic data door throws this when a nested-relation condition's related object is not served by the API. The new body is the same one the REST door already sends for these codes about the addressed object. Before, the body named the route's object beside a code saying that object was switched off.
  
  An error naming the route's own object, or a door given no route object, answers exactly as before. No code is added.
- 8bc7836: fix(types): the data door answers the sandbox's own fault as a fault, not as "this object does not exist" (#22868)
  
  Clause-②: no
  
  **What was wrong.** The QuickJS runner raises some `SandboxError`s itself. These carry no `innerMessage`. Two of them name the object the hook body addressed: a denied capability on `ctx.api.object(...)` (`capability 'api.read' not granted to hook 'guard' (called ctx.api.object('account').find)`) and a `ctx.api` method the host does not implement (`ctx.api.object('account').find not implemented`). When that object was the one the request named, `mapDataError` read the quoted object name plus the word `not` as an unknown object. `POST /api/v1/data/account` then answered `404 OBJECT_NOT_FOUND` with `Object 'account' is not registered`. Every other runner fault already answered `500 INTERNAL_ERROR`, which is what the runner's contract says these errors are.
  
  **What changes.** `mapDataError` checks `isSandboxOwnFault` first, next to the existing check for a sandboxed body that crashed. An error the sandbox raised itself now answers `500 INTERNAL_ERROR` with `Internal server error`, whatever its text names. The runner's text goes to the server log only. The sync `/import` row and the `/import/jobs` stored row read that same sentence.
  
  **Unchanged.** A driver's unknown-object text (`no such table: account`, `relation "account" does not exist`) still answers `404 OBJECT_NOT_FOUND`. So does the same wording thrown by anything other than the sandbox: the check reads the error's producer, not its words. A hook body's refusal keeps its sentence and status, and a crash keeps its `500`.
- Updated dependencies [ffba02e]
- Updated dependencies [29d0ed3]
- Updated dependencies [1b40780]
- Updated dependencies [ca426cb]
- Updated dependencies [4ad3ce5]
- Updated dependencies [8016a9d]
- Updated dependencies [df9d07e]
- Updated dependencies [8eac321]
- Updated dependencies [a5a781b]
- Updated dependencies [191e043]
- Updated dependencies [b12e16a]
- Updated dependencies [fbafb85]
- Updated dependencies [35450f0]
- Updated dependencies [1e8b628]
- Updated dependencies [12d1476]
- Updated dependencies [14ccb1d]
- Updated dependencies [c0803b0]
- Updated dependencies [4bc3bec]
- Updated dependencies [1f949da]
- Updated dependencies [ecb7b44]
- Updated dependencies [41edf73]
- Updated dependencies [1c1144f]
- Updated dependencies [3983965]
- Updated dependencies [0c910d5]
- Updated dependencies [317cddd]
- Updated dependencies [fec87e7]
- Updated dependencies [dac99c2]
- Updated dependencies [0d3ea29]
- Updated dependencies [0253192]
- Updated dependencies [bfc15d2]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [60bcfe7]
- Updated dependencies [66949b7]
- Updated dependencies [d112087]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [7de0265]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [6729e10]
- Updated dependencies [1920cf3]
- Updated dependencies [41d0d40]
- Updated dependencies [c52bfb4]
- Updated dependencies [f9b4217]
- Updated dependencies [eebaf3b]
- Updated dependencies [c7d6037]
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
- Updated dependencies [ac9f8bd]
- Updated dependencies [04e776b]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [93125ae]
- Updated dependencies [56c8844]
- Updated dependencies [d4680d2]
- Updated dependencies [cdeabec]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [2b61f2d]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [9ad3d24]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [4578c56]
- Updated dependencies [c512c25]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [d8d0711]
- Updated dependencies [b15f8a1]
- Updated dependencies [40a6ee5]
- Updated dependencies [5910b5e]
- Updated dependencies [081e6a0]
- Updated dependencies [1884948]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [440bed6]
- Updated dependencies [b2549a8]
- Updated dependencies [ee8751d]
- Updated dependencies [96e4be4]
- Updated dependencies [194a42d]
- Updated dependencies [35ef501]
- Updated dependencies [faf6348]
- Updated dependencies [557ae7c]
- Updated dependencies [6a3fe25]
- Updated dependencies [7731d70]
- Updated dependencies [3073b72]
- Updated dependencies [c76edeb]
- Updated dependencies [5b12503]
- Updated dependencies [514bf3c]
- Updated dependencies [20e7d52]
- Updated dependencies [b3a3634]
- Updated dependencies [3e72f93]
- Updated dependencies [f89b5f5]
- Updated dependencies [d25b187]
- Updated dependencies [0e00d36]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [ed1de8c]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [a800912]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [5081090]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [e5899a6]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [322ff1e]
- Updated dependencies [5fc57b3]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [9432bac]
- Updated dependencies [3f69471]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [777eed2]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [147a0d1]
- Updated dependencies [1959aac]
- Updated dependencies [1badd31]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [4216796]
- Updated dependencies [a22e67b]
- Updated dependencies [5f37d36]
- Updated dependencies [62ce45d]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [c40a0dd]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [8464380]
- Updated dependencies [252a582]
- Updated dependencies [f931e76]
- Updated dependencies [1912af4]
- Updated dependencies [e5f9f01]
- Updated dependencies [76815b9]
- Updated dependencies [4d1e4a8]
- Updated dependencies [4cc3ff9]
- Updated dependencies [c056979]
- Updated dependencies [4f68ba1]
- Updated dependencies [107853c]
- Updated dependencies [543b33d]
- Updated dependencies [b529a5c]
- Updated dependencies [1623faf]
- Updated dependencies [b4d573a]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [60f9baf]
- Updated dependencies [584e737]
- Updated dependencies [c857a93]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [301eec6]
- Updated dependencies [572ecfb]
- Updated dependencies [5547ad4]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [0f05907]
- Updated dependencies [5e725b8]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [775ed65]
- Updated dependencies [e4ec6ec]
- Updated dependencies [b1e9280]
- Updated dependencies [05ab9ef]
- Updated dependencies [1d79556]
- Updated dependencies [07b27b3]
- Updated dependencies [d0c09e4]
- Updated dependencies [3fed1eb]
- Updated dependencies [1692cd1]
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
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [57994c3]
- Updated dependencies [23e689d]
- Updated dependencies [bc0538a]
- Updated dependencies [f606ba2]
- Updated dependencies [d176b0a]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [c5dd7fc]
- Updated dependencies [ee0e115]
- Updated dependencies [4feb2d0]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [1ac24f2]
- Updated dependencies [0a052e6]
- Updated dependencies [462dff3]
- Updated dependencies [ae0ca66]
- Updated dependencies [c03077e]
- Updated dependencies [23d0bc7]
- Updated dependencies [069fd40]
- Updated dependencies [941c78a]
- Updated dependencies [8776119]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9cb9d95]
- Updated dependencies [f846cc2]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [6422da5]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [bbdfc05]
- Updated dependencies [d050a8f]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [a65a59b]
- Updated dependencies [b0a1df0]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [45e6001]
- Updated dependencies [e46ce7b]
- Updated dependencies [9f024d8]
- Updated dependencies [1489952]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [70cfb12]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [af284b0]
- Updated dependencies [14a8bd2]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [1173017]
- Updated dependencies [fa26308]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [01fafde]
- Updated dependencies [370833a]
- Updated dependencies [3a734e0]
- Updated dependencies [ba5bfe9]
- Updated dependencies [26501ae]
- Updated dependencies [31e7d0b]
- Updated dependencies [94e60c0]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [adb7910]
- Updated dependencies [f573976]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [ff48407]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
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
  - @objectstack/spec@18.0.0

## 18.0.0-next.5

### Patch Changes

- Updated dependencies [fa26308]
- Updated dependencies [01fafde]
- Updated dependencies [26501ae]
- Updated dependencies [94e60c0]
- Updated dependencies [adb7910]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [ff48407]
  - @objectstack/spec@18.0.0-next.5

## 18.0.0-next.4

### Patch Changes

- Updated dependencies [eebaf3b]
- Updated dependencies [194a42d]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [b0a1df0]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [e46ce7b]
- Updated dependencies [1489952]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [70cfb12]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [af284b0]
- Updated dependencies [14a8bd2]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [1173017]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [370833a]
- Updated dependencies [3a734e0]
- Updated dependencies [ba5bfe9]
- Updated dependencies [31e7d0b]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [f573976]
  - @objectstack/spec@18.0.0-next.4

## 18.0.0-next.3

### Patch Changes

- Updated dependencies [b15f8a1]
- Updated dependencies [4216796]
- Updated dependencies [c40a0dd]
- Updated dependencies [60f9baf]
- Updated dependencies [3fed1eb]
- Updated dependencies [a35f7a6]
- Updated dependencies [f606ba2]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [ee0e115]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [0a052e6]
- Updated dependencies [ae0ca66]
- Updated dependencies [23d0bc7]
- Updated dependencies [8776119]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9cb9d95]
- Updated dependencies [f846cc2]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [6422da5]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [bbdfc05]
- Updated dependencies [d050a8f]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [a65a59b]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [45e6001]
- Updated dependencies [9f024d8]
  - @objectstack/spec@18.0.0-next.3

## 18.0.0-next.2

### Patch Changes

- Updated dependencies [0d3ea29]
- Updated dependencies [f9b4217]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [584e737]
- Updated dependencies [301eec6]
- Updated dependencies [5547ad4]
- Updated dependencies [0f05907]
- Updated dependencies [b1e9280]
- Updated dependencies [05ab9ef]
- Updated dependencies [1d79556]
- Updated dependencies [07b27b3]
- Updated dependencies [d0c09e4]
- Updated dependencies [1692cd1]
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
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [57994c3]
- Updated dependencies [23e689d]
- Updated dependencies [bc0538a]
- Updated dependencies [d176b0a]
- Updated dependencies [c5dd7fc]
- Updated dependencies [4feb2d0]
- Updated dependencies [1ac24f2]
- Updated dependencies [462dff3]
- Updated dependencies [c03077e]
- Updated dependencies [069fd40]
- Updated dependencies [941c78a]
  - @objectstack/spec@18.0.0-next.2

## 18.0.0-next.1

### Minor Changes

- 3c1a046: fix: a route's catch-all `500` answers its own generic text, never the caught error's message, and `@objectstack/types` exports the writer that does it, `sendServerFault`
  
  Clause-②: yes (widening) — `@objectstack/types` gains one export, `sendServerFault`; nothing is removed, renamed or narrowed, and no response field changes shape.
  
  A declared 5xx does not carry the text of the error it caught: that text can name server internals, such as a path, a host or a table. The REST layer already withheld it. The storage, settings and i18n route families and the share-link routes answer in the nested `{ success: false, error: { code, message } }` envelope and did not: their catch-all `500` sent the caught error's message to the caller.
  
  - **What a caller now reads.** The same `status` and `code` as before, with the route's own generic text as `error.message`: `Internal error` on the storage and i18n routes, the route's message on the settings routes (`Failed to list manifests`, `Failed to read namespace`, `Failed to write namespace`, `Action failed`), and the route's `Failed to …` message on the share-link routes. On the storage routes this includes the metadata store's outage sentence, which an operator now reads in the server log.
  - **What the operator reads.** The original error, stack included, in one `[5xx]` server-fault line. The storage byte routes, which already withheld the text, logged two lines per fault and now log one. A line names the mounted route pattern when the route passes one, never the request URL.
  - **Unchanged.** Every `4xx` answer. The settings `SETTINGS_CRYPTO_UNAVAILABLE` refusal, which keeps its prescription. The authorization-store outage `503`, which keeps its declared code and message. The storage `501 NOT_IMPLEMENTED` answers. On the share-link routes, any error that declares its own `status` keeps the envelope it declares.
  - **`sendServerFault(res, status, code, message, thrown, request?)`** (new, `@objectstack/types`): writes `message` in the declared envelope, and hands `thrown` to the server-fault log with its stack, as the fault's one line. Use it for an arm that answers a caught fault. Keep `sendError` for a `4xx` and for a `5xx` whose text you wrote for the reader. `request` is the mounted route pattern, never the request URL.

### Patch Changes

- Updated dependencies [dac99c2]
- Updated dependencies [66949b7]
- Updated dependencies [7958bdf]
- Updated dependencies [777eed2]
- Updated dependencies [5f37d36]
- Updated dependencies [1912af4]
- Updated dependencies [76815b9]
- Updated dependencies [4d1e4a8]
- Updated dependencies [4cc3ff9]
- Updated dependencies [c056979]
- Updated dependencies [4f68ba1]
- Updated dependencies [107853c]
- Updated dependencies [543b33d]
- Updated dependencies [b529a5c]
- Updated dependencies [1623faf]
- Updated dependencies [b4d573a]
- Updated dependencies [c857a93]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [572ecfb]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [5e725b8]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [775ed65]
- Updated dependencies [e4ec6ec]
- Updated dependencies [325a92e]
  - @objectstack/spec@18.0.0-next.1

## 18.0.0-next.0

### Minor Changes

- 5cfd866: feat(sharing): a share-link password can be sent in the `X-Share-Password` header whatever its characters, under a declared encoding (`X-Share-Password-Encoding: utf-8`)
  
  Clause-②: yes (widening)
  
  - **What was missing.** A browser cannot put a character above U+00FF in a request header (`Headers` throws a `TypeError` before the request leaves), and it strips leading and trailing spaces. `createLink` accepts any password, so a link whose password has a CJK character or an emoji could not be opened through the header.
  - **What is now accepted.** A new companion request header, `X-Share-Password-Encoding`, declares how `X-Share-Password` is encoded. Its one value is `utf-8`, compared case-insensitively. Under it, `X-Share-Password` carries the password's UTF-8 bytes percent-encoded, as `encodeURIComponent(password)` produces them, and both public routes (`GET /api/v1/share-links/:token/resolve` and `/:token/messages`) decode it on both mounts: the sharing plugin's routes and the runtime dispatcher's `/share-links` domain. Both read the pair through one helper, `readSharePasswordHeader`, exported from `@objectstack/types` with the header-name constants.
  - **Unchanged.** Without `X-Share-Password-Encoding`, `X-Share-Password` is read raw, exactly as before, so every value a client sends today resolves as it did. That includes a Latin-1 password and a raw password containing `%`; the server never percent-decodes a value nobody declared encoded. The `?password=` query parameter is still read first, and when it is present the header pair is not read.
  - **What is refused.** `X-Share-Password-Encoding` naming any other value, or a password header that is not percent-encoded UTF-8 under `utf-8` (a `%` without two hex digits, octets that are not well-formed UTF-8, a character outside visible ASCII), answers `400 VALIDATION_FAILED` before the token is looked up. It is never compared raw instead. The message names the headers and the rule, never the presented value.
  - **Response headers.** Both public routes now answer `Vary: X-Share-Password, X-Share-Password-Encoding`, still beside `Cache-Control: no-store`.
  - **Cross-origin clients.** `X-Share-Password-Encoding` is in the default CORS preflight allow-list (`DEFAULT_CORS_ALLOW_HEADERS` in `@objectstack/plugin-hono-server`, which the `@objectstack/hono` adapter also applies). A deployment that passes its own `allowHeaders` must add `X-Share-Password-Encoding` beside `X-Share-Password` to let a cross-origin client send an encoded password.
- 8f2e808: feat(meta): the `/meta` item read serves the ADR-0008 version token, `If-None-Match: *` pins a save that expects no row, and the 409 `METADATA_CONFLICT` body carries the current version as data
  
  Clause-②: yes (narrowing)
  
  **BREAKING** for two request shapes on `PUT /api/v1/meta/:type/:name` that were answered `200` before this release and are now refused `400 VALIDATION_ERROR`, with nothing written: an `If-None-Match` header whose value is anything but `*` (an entity-tag, a list, a weak `W/"*"`, an empty value), and an `If-None-Match` header sent beside `If-Match`. Before, the door did not read `If-None-Match` at all and wrote the body, unguarded or under the `If-Match` alone. The remedy: send `If-None-Match: *` alone to save only where no row exists, or `If-Match` with the version you read alone to save only over that version. No first-party client sends `If-None-Match` on a `PUT`: the SDK sends it only on its cached `GET`, and objectui's ETag hook has no caller.
  
  ADR-0008's optimistic lock on `PUT /api/v1/meta/:type/:name` takes the version a client read as `If-Match`, but a client can only send a token it was served, and only a save receipt served one. So the first save after a load could not be pinned: two editors who each loaded an item and saved once overwrote each other. Three additions close that.
  
  - **The read serves the token.** `GET /meta/:type/:name` now carries `version` (declared on `GetMetaItemResponseSchema`): the keyed token of the stored row a save to this item would compare against, at the read's scope (the caller's organization partition and `?package=`) and lifecycle (`?state=draft` for the draft row, the plain read for the active row). It is the same producer and the same row as the save receipt's `version`, so a read after a save serves the receipt's token byte for byte. Send it back as `If-Match`. `null` means no stored row is there (an item served from code or a package artifact, or from a row in a scope the save does not write), so the next save is a create. The cached published-value branch (the default plain read) and `?preview=draft` publish no `version`, as they publish no `lock`; their `ETag` stays the cache validator and is not the token.
  - **"Expect no row" can be said.** `If-None-Match: *` on `PUT /meta/:type/:name` (with `?mode=draft` for a draft) saves only where no row of that lifecycle exists, and is refused `409 METADATA_CONFLICT` once one does. This is the `parentVersion: null` pin `SaveMetaItemRequestSchema` already declared, now reachable over HTTP. The header takes `*` alone: any other value, or `If-None-Match` beside `If-Match`, is refused `400 VALIDATION_ERROR` and nothing is written. No first-party client sends `If-None-Match` on a `PUT`. A save with neither header is last-writer-wins, as before.
  - **The conflict body names the current version as data.** The 409 of the `/meta` item write doors (save, publish, rollback, reset) now carries `currentVersion` beside the unchanged `error` sentence: the token the sentence names, or `null` when no row of the target lifecycle exists (declared as `MetadataConflictErrorSchema`). On the save door it equals the token the next read at the same address serves, so a client offering "reload" or "overwrite" re-pins without parsing prose. The SDK already exposes it as `err.details.currentVersion`.
  - **The receipts' `version` describes are corrected.** `SaveMetaItemResponseSchema.version`, `PublishMetaItemResponseSchema.version` and the package publish door's `published[].version` said "Content hash … currently emitted as `sha256:`" and "409 `metadata_conflict`". The token has been the keyed `hmac-sha256:` digest of the stored content hash since the doors stopped serving the raw hash, and the conflict code on the wire is `METADATA_CONFLICT`. Only the description text moves.
  
  <!-- adr-0087: not-required (no-migration-prescription) A refusal at one runtime write door of two request-header shapes that door never read, not a metadata change: no spec key, export, response field or stored shape is removed, renamed or re-shaped, so there is no tombstone and nothing for `objectstack migrate meta` to rewrite. What narrows is which `PUT /meta/:type/:name` requests the door answers: a request carrying an `If-None-Match` value other than `*`, or `If-None-Match` beside `If-Match`, is refused before any write, where it was written unguarded. The remedy is a choice of precondition only the client can make (which of the two it meant), so no conversion entry can derive it. Census: measured on this repo at the merge base, no first-party sender puts `If-None-Match` on a `PUT` (`@objectstack/client` sends it only from `meta.getCached`, a `GET`); on the objectui checkout, `useETagCache` sets it and has zero in-repo callers. Not measured: third-party and hosted-tenant HTTP clients. The other categories are closed on facts: the packages publish (not unpublished); no ADR-0087 id covers this door and this diff adds none (not registered / already-registered); and the change is a door verdict over request headers, not a published runtime interface or a type surface alone (not runtime-interface-only / type-surface-only). -->
- a45d5d8: fix(auth): a server-side session read no longer renews a browser session behind its cookie (#22258)
  
  **What was wrong.** better-auth's `getSession` renews a session older than `session.updateAge`: it moves `sys_session.expires_at` to `now + expiresIn` and stages the renewed session cookie on that call's own response. Ten doors read the session in-process (`auth.api.getSession`) and answer with their own response, so the renewal landed in the database and its cookie was discarded. The browser kept its old cookie, later `GET /api/v1/auth/get-session` calls found a fresh row and re-issued nothing, and the cookie expired first: a dead cookie beside a live bearer, and every cookie-only path then saw a signed-out user. Measured on a fresh dev stack (better-auth 1.7.3, `expiresIn` 604800 s, `updateAge` 86400 s, a session aged to `now + expiresIn − updateAge − 60 s`): `GET /api/v1/data/:object`, `GET /api/v1/auth/me/permissions`, `GET /api/v1/meta/object`, `GET /api/v1/i18n/locales`, `GET /api/v1/packages`, `GET /api/v1/marketplace/install-local` and the MCP door each moved `expires_at` by +86460 s and set no session cookie.
  
  **The rule now, decided by what the request carries.**
  
  - **A session cookie** (a browser, including a console that sends its cookie beside its bearer): the in-process read passes `query.disableRefresh`. The session renews only through `GET /api/v1/auth/get-session`, which re-issues the cookie with `Max-Age = expiresIn`, so cookie and session expire together. Measured after the change: every door above leaves `expires_at` unchanged on a cookie request and sets no cookie.
  - **No session cookie** (a bearer-only client: `@objectstack/client` outside a browser, the `os` CLI): unchanged. A data read past `updateAge` still renews the session (+86460 s, measured on the same doors), so an active bearer client keeps sliding forward without calling `get-session`. No cookie is ever set on a response to a request that sent none.
  
  **Upgrading.** Nothing to change. A browser session renews whenever the app calls `GET /api/v1/auth/get-session`; a tab that never calls it now signs out at the session's real expiry instead of keeping a live bearer beside a dead cookie.
  
  `@objectstack/types` gains `inProcessSessionReadInput(headers)` (the `getSession` input for an in-process read: the request's own headers, plus `query: { disableRefresh: true }` when they carry a better-auth session cookie), `carriesSessionCookie(headers)` and the `InProcessSessionReadInput` type. A host that calls `auth.api.getSession` itself should read through `inProcessSessionReadInput` for the same reason.
  
  The same rule is applied to the in-process `auth.api.getSession` readers in `@objectstack/plugin-auth`, `@objectstack/plugin-webhooks`, `@objectstack/plugin-sharing`, `@objectstack/service-storage`, `@objectstack/service-settings` and `@objectstack/service-datasource` by their own changeset.
- 6d5191e: An import row for the sandbox's own fault reads the create door's fault sentence, not the runner's diagnostic text (#22741)
  
  Clause-②: yes (widening)
  
  The QuickJS runner raises some `SandboxError`s itself: a hook or action body that runs past its CPU budget or past the wall-clock ceiling, calls a capability it was not granted, or meets a failed install or marshal. These carry no `innerMessage`. `POST /api/v1/data/:object` and `/createMany` answer them `500 INTERNAL_ERROR` `Internal server error`. The sync `/import` row and the `/import/jobs` stored row answered the runner's text instead, for example `hook 'guard' exceeded CPU budget of 50ms (after 3 pump iterations)`.
  
  - **`@objectstack/types`** exports `isSandboxOwnFault(error)`. It is `true` for an error whose `name` is `'SandboxError'` and whose `innerMessage` is not a non-empty string, which is how the runner marks the faults it raises itself. A body's refusal or crash carries `innerMessage` and answers `false`.
  - **`@objectstack/core`**'s import row applies the rule a crashed body already gets: when the sandbox raised the error and the create door answers it with a 5xx, the row's `error` is the door's sentence. The row's `code` is unchanged (`IMPORT_ROW_FAILED`). A driver error, and an error a code-defined hook threw, keep the row text they had.

### Patch Changes

- ec7c7e0: fix(types): a thrown exposure refusal about a second object names that object on the REST body (#22737)
  
  The shared REST error classification gains one arm for `OBJECT_API_DISABLED` and `OBJECT_API_METHOD_NOT_ALLOWED`. Both REST error doors ask it: `mapDataError`, and `resolveErrorResponse` behind `sendThrownError`.
  
  When the thrown error names an object other than the one the route addressed, the body's `object` is that object, and a `405` carries the effective operation set as `allowed`. The generic data door throws this when a nested-relation condition's related object is not served by the API. The new body is the same one the REST door already sends for these codes about the addressed object. Before, the body named the route's object beside a code saying that object was switched off.
  
  An error naming the route's own object, or a door given no route object, answers exactly as before. No code is added.
- 8bc7836: fix(types): the data door answers the sandbox's own fault as a fault, not as "this object does not exist" (#22868)
  
  Clause-②: no
  
  **What was wrong.** The QuickJS runner raises some `SandboxError`s itself. These carry no `innerMessage`. Two of them name the object the hook body addressed: a denied capability on `ctx.api.object(...)` (`capability 'api.read' not granted to hook 'guard' (called ctx.api.object('account').find)`) and a `ctx.api` method the host does not implement (`ctx.api.object('account').find not implemented`). When that object was the one the request named, `mapDataError` read the quoted object name plus the word `not` as an unknown object. `POST /api/v1/data/account` then answered `404 OBJECT_NOT_FOUND` with `Object 'account' is not registered`. Every other runner fault already answered `500 INTERNAL_ERROR`, which is what the runner's contract says these errors are.
  
  **What changes.** `mapDataError` checks `isSandboxOwnFault` first, next to the existing check for a sandboxed body that crashed. An error the sandbox raised itself now answers `500 INTERNAL_ERROR` with `Internal server error`, whatever its text names. The runner's text goes to the server log only. The sync `/import` row and the `/import/jobs` stored row read that same sentence.
  
  **Unchanged.** A driver's unknown-object text (`no such table: account`, `relation "account" does not exist`) still answers `404 OBJECT_NOT_FOUND`. So does the same wording thrown by anything other than the sandbox: the check reads the error's producer, not its words. A hook body's refusal keeps its sentence and status, and a crash keeps its `500`.
- Updated dependencies [317cddd]
- Updated dependencies [fec87e7]
- Updated dependencies [0253192]
- Updated dependencies [bfc15d2]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [60bcfe7]
- Updated dependencies [d112087]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [7de0265]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [6729e10]
- Updated dependencies [1920cf3]
- Updated dependencies [41d0d40]
- Updated dependencies [c52bfb4]
- Updated dependencies [c7d6037]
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
- Updated dependencies [ac9f8bd]
- Updated dependencies [04e776b]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [93125ae]
- Updated dependencies [56c8844]
- Updated dependencies [d4680d2]
- Updated dependencies [cdeabec]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [2b61f2d]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [9ad3d24]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [4578c56]
- Updated dependencies [c512c25]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [d8d0711]
- Updated dependencies [40a6ee5]
- Updated dependencies [5910b5e]
- Updated dependencies [081e6a0]
- Updated dependencies [1884948]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [440bed6]
- Updated dependencies [b2549a8]
- Updated dependencies [ee8751d]
- Updated dependencies [96e4be4]
- Updated dependencies [35ef501]
- Updated dependencies [faf6348]
- Updated dependencies [557ae7c]
- Updated dependencies [6a3fe25]
- Updated dependencies [7731d70]
- Updated dependencies [3073b72]
- Updated dependencies [c76edeb]
- Updated dependencies [5b12503]
- Updated dependencies [514bf3c]
- Updated dependencies [20e7d52]
- Updated dependencies [b3a3634]
- Updated dependencies [3e72f93]
- Updated dependencies [f89b5f5]
- Updated dependencies [d25b187]
- Updated dependencies [0e00d36]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [ed1de8c]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [a800912]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [5081090]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [e5899a6]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [322ff1e]
- Updated dependencies [5fc57b3]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [9432bac]
- Updated dependencies [3f69471]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [147a0d1]
- Updated dependencies [1959aac]
- Updated dependencies [1badd31]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [a22e67b]
- Updated dependencies [62ce45d]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [8464380]
- Updated dependencies [252a582]
- Updated dependencies [f931e76]
- Updated dependencies [e5f9f01]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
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
  - @objectstack/spec@18.0.0-next.0

## 17.7.0

### Minor Changes

- 748b240: feat(types,automation): a host's per-kernel scheduled-work OFF reports the host's own reason (#21110)
  
  Clause-②: yes (widening)
  
  `ScheduledWorkPolicy` (`@objectstack/types`) gains an optional
  `hostDisabledReason`: the host's own sentence for why scheduled work is off on
  this kernel, such as a plan that does not include scheduled flows. A new
  export, `scheduledWorkDisabledReason(policy)`, gives the one answer for why
  scheduled work is not armed under a policy. It returns the host's reason when
  the policy carries one, and `SCHEDULED_WORK_DISABLED_REASON` otherwise.
  
  Every refusal site now reports that answer, read from the same policy reading
  that refused:
  
  - the automation engine's bind log;
  - the reason it records for `getTriggerBindingAudit()` and for the
    `FlowRuntimeState.reason` that `GET /automation/_status` serves;
  - the refusal of `ScheduleTrigger` and `TimeRelativeTrigger` when a host drives
    them directly.
  
  Before this, a kernel that a host turned off through `scheduledWorkPolicy`
  was reported with the deployment sentence. That sentence tells the reader to
  set `OS_AUTOMATION_SCHEDULED_WORK_ENABLED=true`, even on a process where the
  variable is already set, and to a tenant who cannot set it.
  
  Nothing changes without the new field. A policy with no `hostDisabledReason`,
  and the zero-argument deployment resolver `resolveScheduledWorkPolicy()`, which
  never sets it, report `SCHEDULED_WORK_DISABLED_REASON` byte for byte. The field
  is read only when `enabled` is `false`.
  
  To use it, a host that turns one kernel off for its own reason sets
  `hostDisabledReason` on the `enabled: false` policy it already hands to that
  kernel's `AutomationServicePlugin`, `ScheduleTriggerPlugin` and
  `TimeRelativeTriggerPlugin`. Give the same policy to all three, as before, and
  make the reason a whole sentence that names the cause and the remedy. It is
  shown verbatim.
- 6d728b8: feat(types): the driver-fault redaction is exported from types, so a driver's own log lines take the same cut the engine applies
  
  Clause-②: no
  
  - **New exports.** `redactBoundStatement`, `redactStatementFromMessage`, `redactPropagatedDriverFault` and the `DriverFaultOrigin` type are exported from `@objectstack/types`, by name. They moved here from `@objectstack/objectql`, which never exported them from its entries. The cut is unchanged by the move: the same split, the same structural cut at the separator, the same value templates and the same property rules.
  - **Why here.** `@objectstack/driver-sql`, `@objectstack/objectql` and `@objectstack/core` all depend on this package, and `operatorFacingErrorText` lives in it, so this is the lowest package all of them can import the cut from. The module imports only this package's own leak predicate, which is unchanged.
  - **One widening, on the log face.** `redactStatementFromMessage` takes an optional second argument, `{ statementSent: true }`. With it the cut runs without asking the shared leak predicate, as `redactPropagatedDriverFault` already did with the same flag. Without it the function answers exactly as before.
  - **Why minor.** The package gains four exported names, and `redactStatementFromMessage` gains the optional parameter above. No existing export of `@objectstack/types` changes.

### Patch Changes

- 85e29b8: fix(types): `operatorFacingErrorText` answers through the driver-fault redaction, so an operator-facing record carries no statement and no bound value
  
  Clause-②: no
  
  - **What changed.** `operatorFacingErrorText` passes every text it returns through `redactStatementFromMessage`, the one driver-fault redaction in this package. Text it reads off a raw-statement fault's `cause` is cut with `{ statementSent: true }`, which is the cut `@objectstack/driver-sql` applies to its own log line for the same fault. Every other text asks the shared leak predicate, as the engine's own log line does.
  - **What an operator reads now.** The records this helper fills, in `os db clean` and in the metadata migrations and probes, keep the dialect's own diagnostic: the missing column, the failed constraint or the locked database. The value slots the redaction's dialect templates own are cut from it, and the redaction's marker stands where the statement was removed. The records no longer carry the statement or the values bound into it.
  - **What does not change.** Text that is not a driver dump comes back exactly as before, empty text included. The thrown error is not touched: its `code`, `status`, class and `cause` reach every other reader as the driver composed them. The function's signature and the package's exports are unchanged.
- 149153c: Membership under the `auto` policy is settled when the user is created, per ADR-0093 D7.
  
  Clause-②: yes (widening)
  
  - **At creation.** A user created under `auto` is bound to the default organization at creation, and the first session of that creating request carries it. Membership is not decided again when the user signs in later.
  - **One-time backfill.** The ADR-0093 D6 backfill of pre-existing users runs once per deployment, and once per process even if its record cannot be written. Its verdict is recorded in the `sys_migration` ledger with id `adr-0093-membership-backfill`. A pass on a deployment with no organization at all records nothing, and the backfill runs again once the default organization is created. If the ledger is missing or cannot be read, the pass does not run and logs a warning. If the record cannot be written, that is logged as an error. `OS_SKIP_MEMBERSHIP_BACKFILL=1` still disables the pass.
  - **Default organization owner.** The platform admin is bound as owner of the default organization once, by the bootstrap that first decides it, in both the single-org and the walled organizations wiring. The decision is recorded in the same ledger with id `adr-0093-default-org-owner-bind` and held for the rest of the process even if the record cannot be written. After that, a missing default organization is recreated without binding anyone. To recover, an administrator re-adds members, including themselves, through member management. On a kernel without the ledger, the owner is bound only when the bootstrap creates the default organization. If the ledger exists but cannot be read, that call binds nobody and the next trigger decides.
  - **Full scan.** The backfill reads the user and membership tables page by page with no row cap. A scan that cannot read either table in full binds nobody and records nothing. With organizations present but no default target, as in multi-organization deployments, the refusal is recorded.
  - **Upgrade.** The first boot of an upgraded deployment runs the backfill once.
  - **Unchanged.** `invite-only` binds nobody. Multi-organization deployments get no automatic binding. Users created through sign-up, admin create-user, import or SSO are bound under `auto` as before.
  - **Narrowed.** A `sys_user` row inserted straight through the data engine never passes through user creation. Once the backfill is recorded, a later `app:seeded` pass leaves it unbound. That includes users written by a seed that finishes after its inline budget. Code that inserts users this way must write their membership itself; the showcase approval-demo personas now do.
  - **`keysetWalk` (`@objectstack/types`).** The walk now decides that a page did not advance only when it gets back the same cursor key or the same page again. It no longer compares keys in JavaScript string order, which disagrees with database collations and could report a healthy walk as truncated.
  - **New public surface of `@objectstack/plugin-auth` (additive).**
    - `createEnsureDefaultOrganizationOnce` and `EnsureDefaultOrganizationOnceOptions` are the gated bootstrap both wirings call.
    - `ObjectQLAdapterFactoryOptions` adds `onRecordCreated`, passed as the new optional second argument of `createObjectQLAdapterFactory`.
    - `EnsureDefaultOrganizationOptions` gains `bindOnlyOnCreate` and `bindOwner`.
    - `EnsureDefaultOrganizationResult.reason` gains `'owner_bind_decided'`.
    - `BackfillMembershipsResult.reason` gains `'scan-incomplete'`.
    - Code that switches exhaustively over those reasons sees one more member.
  - **`backfillMemberships` (exported) changed behaviour.** Its `limit` option used to cap the rows scanned (default 5000); it is now the page size of a full scan with no cap. The function now needs a reader that can page by `id`; a reader that cannot gets `scan-incomplete` and binds nobody, where it used to bind. A direct call is not gated by the one-time ledger and decides membership again on every call; call it through the one-time pass instead.
  - **Policy switch.** Once a pass under `invite-only` is recorded, switching the policy to `auto` later does not backfill the users who existed then; they get membership through invitation or member management.
  - **Deprecated, not removed.** The ungated `ensureDefaultOrganization`, both plugin-auth's helper and the `@objectstack/organizations` wrapper, is `@deprecated` in favour of `createEnsureDefaultOrganizationOnce`.
- Updated dependencies [ecb6ca0]
- Updated dependencies [135daaa]
- Updated dependencies [22c2d6f]
- Updated dependencies [909229e]
- Updated dependencies [0721848]
- Updated dependencies [bdd3654]
- Updated dependencies [aead296]
- Updated dependencies [ad7c351]
- Updated dependencies [e901c27]
- Updated dependencies [a387354]
- Updated dependencies [f6b7520]
- Updated dependencies [36e4647]
- Updated dependencies [93a54b8]
- Updated dependencies [f623e2f]
- Updated dependencies [96a9719]
- Updated dependencies [41a3c8d]
- Updated dependencies [c52c49d]
- Updated dependencies [cfa4d74]
- Updated dependencies [99589f9]
- Updated dependencies [36ad321]
- Updated dependencies [dcc5ef4]
- Updated dependencies [9b7a0ef]
- Updated dependencies [5a9292e]
- Updated dependencies [1c52a5e]
- Updated dependencies [99e1912]
- Updated dependencies [7ebb543]
- Updated dependencies [3911901]
- Updated dependencies [222ecc2]
- Updated dependencies [3937ad2]
- Updated dependencies [3a6d92f]
- Updated dependencies [7526058]
- Updated dependencies [53fd35e]
- Updated dependencies [23365ea]
- Updated dependencies [32d5769]
- Updated dependencies [16eefc6]
- Updated dependencies [6e33b67]
- Updated dependencies [57cc695]
- Updated dependencies [db3fee3]
- Updated dependencies [4c8363f]
- Updated dependencies [9f13c94]
- Updated dependencies [6d67ad5]
- Updated dependencies [ca0dfb6]
- Updated dependencies [45efcfa]
- Updated dependencies [c9c555a]
- Updated dependencies [68c5ab7]
- Updated dependencies [b793010]
- Updated dependencies [5555047]
- Updated dependencies [aa46322]
- Updated dependencies [100c394]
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
- Updated dependencies [6c5697d]
- Updated dependencies [9a4182a]
- Updated dependencies [41b1333]
- Updated dependencies [f1e4ae5]
- Updated dependencies [eb9ef79]
- Updated dependencies [f83d066]
- Updated dependencies [9e9d693]
- Updated dependencies [6ec54f0]
- Updated dependencies [98eb3b9]
- Updated dependencies [a2aadab]
- Updated dependencies [fe10172]
- Updated dependencies [ed15448]
- Updated dependencies [9d91f58]
- Updated dependencies [9059082]
- Updated dependencies [309224d]
- Updated dependencies [e83c9f6]
- Updated dependencies [045f764]
- Updated dependencies [2df3d13]
- Updated dependencies [07bf21f]
- Updated dependencies [6fb7115]
- Updated dependencies [53021e3]
- Updated dependencies [ba57588]
- Updated dependencies [a43d90a]
- Updated dependencies [607463d]
- Updated dependencies [cab6396]
- Updated dependencies [e864db5]
- Updated dependencies [866683f]
- Updated dependencies [88a39c0]
- Updated dependencies [8e35895]
- Updated dependencies [1f04696]
- Updated dependencies [bab7685]
- Updated dependencies [fb69825]
- Updated dependencies [48eb9c1]
- Updated dependencies [8832655]
- Updated dependencies [100f68b]
- Updated dependencies [8963dbf]
- Updated dependencies [1354e7b]
- Updated dependencies [1cbe165]
- Updated dependencies [15fe567]
- Updated dependencies [0bddffd]
- Updated dependencies [7e0066a]
  - @objectstack/spec@17.7.0

## 17.6.0

### Minor Changes

- 8368f1c: feat(types): the data-error classification table (`mapDataError` and its judgements) is exported from `@objectstack/types` (#20919)
  
  The classification half of `@objectstack/rest`'s error boundary — `mapDataError`
  (a thrown error → the `{ status, body }` ADR-0112 answer, without emitting it),
  `declaredHttpStatus`, `declaredServerFaultAnswer`, `sandboxBusinessMessage`,
  `boundedDeclaredUserMessage`, `boundedDeclaredRefusalMessage` and
  `isEngineDuplicateRecordEnvelope` — moved here unchanged, beside the primitives it
  composes, so the bulk-import runner in `@objectstack/core` judges a failed row with
  the same table the REST door answers with. `@objectstack/rest` keeps the emitters
  and re-exports every name it exported before. The module also exports the eight
  helpers the REST emitters compose (`truncateClientMessage`, `thrownCodeFields`,
  `withoutDeclaredCodePrefix`, `withDeclaredUserMessage`, `isSandboxOrigin`,
  `isSandboxCrash`, `fiveXxArmDisplacesDeclared4xx`, `structuredCodeAnswer`).

### Patch Changes

- b9087d7: CLI help, warnings and refusals no longer cite tracker numbers; each one states the decision behind it in words
  
  Clause-②: no
  
  Several lines the CLI prints sent the reader to an issue-tracker number for the reason behind them. The number goes; where the sentence did not already say what was decided, it now does.
  
  - `os build` / `os validate`: the provider preflight step now reads "Checking that every required capability has a provider installable in this edition...", and the undeclared-key header reads "Undeclared authoring keys (N) — dropped at load; reported here, never refused".
  - `os doctor`: the retired `referenceFilters` row now says the key was removed from FieldSchema as a key no runtime read; the `NODE_ENV` and config-load rows drop their citations.
  - `os serve`: the no-auth refusal says anonymous data access is always denied with no setting that turns that off; the organizations remedies drop their citations.
  - `os meta resync`, `os db clean` and the `os migrate duplicates` / `multi-value-columns` / `recorded-by` / `summary-nulls` descriptions, the `os dev --restart` flag help, the `os storage orphans` closing line and the storage-driver refusals each say what was decided instead of citing it.
  - `os serve`'s unknown-hostname 404 page spells its three short grey colours in six hex digits; they render the same.
  - `@objectstack/types`: the host importer's undeclared-package message says the fallback resolves from the caller once `fallbackImport` is passed, and drops the citation beside "Being merely REACHABLE is not enough".
  
  Text only: no exit code, error code, flag, field or control flow moves. A script that matches the old CLI text (for example the "Checking capability providers" step line) needs the new spelling.
- 00f045d: Provenance comments in `@objectstack/types` were re-anchored
  
  Comment and docblock lines under `src/` that cited tracker numbers which no
  longer resolve on GitHub now cite the commit in this repository's history that
  decided the matter, and say in their own words what was decided. Comments
  only: no error code, refusal text, type, export or runtime behaviour changes.
- Updated dependencies [e5c7d07]
- Updated dependencies [addbbf0]
- Updated dependencies [93d4e0e]
- Updated dependencies [88b484e]
- Updated dependencies [9905e61]
- Updated dependencies [f11b5f2]
- Updated dependencies [0cb72cf]
- Updated dependencies [c1d8051]
- Updated dependencies [a918fe7]
- Updated dependencies [41dcf11]
- Updated dependencies [c46279f]
- Updated dependencies [688ddef]
- Updated dependencies [b1aab1e]
- Updated dependencies [274e162]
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
- Updated dependencies [c876a74]
- Updated dependencies [f1e921a]
- Updated dependencies [7a1faf1]
- Updated dependencies [c9d234c]
- Updated dependencies [24d521e]
- Updated dependencies [3a89d45]
- Updated dependencies [f379f57]
- Updated dependencies [05cb2bc]
- Updated dependencies [7510663]
- Updated dependencies [1a75e39]
- Updated dependencies [d7631d5]
- Updated dependencies [d830d71]
- Updated dependencies [1ab9892]
- Updated dependencies [fbec216]
- Updated dependencies [35587f7]
- Updated dependencies [ace770d]
- Updated dependencies [ed54768]
- Updated dependencies [99786f9]
- Updated dependencies [63bfe69]
- Updated dependencies [1940afd]
- Updated dependencies [4f83db5]
- Updated dependencies [f5c7b2c]
- Updated dependencies [6afccda]
- Updated dependencies [671d4c1]
- Updated dependencies [bbcd20c]
- Updated dependencies [c8111a5]
- Updated dependencies [9ad6544]
- Updated dependencies [c9c182e]
- Updated dependencies [4b4ee88]
- Updated dependencies [f10d802]
- Updated dependencies [93e9e42]
- Updated dependencies [ca5408c]
- Updated dependencies [b280546]
- Updated dependencies [975b248]
- Updated dependencies [ebb66aa]
- Updated dependencies [ceee88f]
- Updated dependencies [e18fea6]
- Updated dependencies [f750119]
- Updated dependencies [660a9b2]
- Updated dependencies [f6ccca4]
- Updated dependencies [26437ae]
- Updated dependencies [32d3b3c]
- Updated dependencies [c6b3a01]
- Updated dependencies [bee75ce]
- Updated dependencies [2742e53]
- Updated dependencies [a75311d]
- Updated dependencies [d98bf24]
- Updated dependencies [8368f1c]
- Updated dependencies [31c3996]
- Updated dependencies [95555e7]
- Updated dependencies [a29a0ea]
- Updated dependencies [83480c6]
- Updated dependencies [013f97d]
- Updated dependencies [5d5e679]
- Updated dependencies [e07566b]
- Updated dependencies [11d28c1]
- Updated dependencies [399e3aa]
- Updated dependencies [ba03198]
- Updated dependencies [94608a7]
- Updated dependencies [b3d7a70]
- Updated dependencies [b3917d9]
- Updated dependencies [c27404f]
- Updated dependencies [27c0cf3]
- Updated dependencies [70dae53]
- Updated dependencies [665cab3]
- Updated dependencies [62b90d7]
- Updated dependencies [cb45469]
- Updated dependencies [f3b16fc]
- Updated dependencies [d6d6e87]
- Updated dependencies [df1feae]
- Updated dependencies [336e191]
- Updated dependencies [9bdc6d3]
- Updated dependencies [24c554d]
- Updated dependencies [3dc33b2]
- Updated dependencies [9969228]
- Updated dependencies [95e24b0]
- Updated dependencies [1a4c7f8]
- Updated dependencies [c7396f1]
- Updated dependencies [434c6c7]
- Updated dependencies [4b59a38]
- Updated dependencies [cfa9315]
- Updated dependencies [0803a8b]
- Updated dependencies [0d42104]
- Updated dependencies [a3d7588]
- Updated dependencies [b8191f7]
- Updated dependencies [315888d]
- Updated dependencies [1741c5d]
- Updated dependencies [3711e0b]
- Updated dependencies [a8acee2]
- Updated dependencies [a51920f]
- Updated dependencies [0f6dcac]
- Updated dependencies [682873f]
- Updated dependencies [2123fcc]
  - @objectstack/spec@17.6.0

## 17.5.0

### Minor Changes

- 758ac40: refactor(types): one `isNativeErrorName` reader, so three doors cannot disagree about what a crash is (#17681)
  
  The predicate that decides whether a sandboxed body's `throw` is a business
  REFUSAL (4xx, the author's words relayed) or a CRASH (5xx, the words withheld)
  had **three byte-identical copies** — measured, one distinct 74-character regex
  literal across three packages:
  
  | copy | package | its stated reason for being a copy |
  |:--|:--|:--|
  | `isScriptFaultMessage` | `@objectstack/rest` (`error-response.ts`, #7543) | the original |
  | `isScriptCrash` | `@objectstack/objectql` (`hook-withheld-readonly-fault.ts`) | this package must not depend on `@objectstack/rest` for a regex |
  | `sandboxRefusalMessage` | `@objectstack/runtime` (`sandbox/quickjs-runner.ts`, #17265) | rest declares one export subpath and re-exports nothing from `error-response` |
  
  ⭐ **Every reason is a statement about reaching `@objectstack/rest`, and none of
  them survives moving the rule.** `@objectstack/types` now owns
  `isNativeErrorName` — the name list, the `^` anchor, and the deliberate absence
  of a bare `Error:`. All three packages already depend on it and it depends on
  none of them, so this fold **adds zero dependency edges** and cannot cycle.
  
  ⚠️ The hazard was never style. One copy learning a new native error name and the
  others not means the same throw is a refusal at one door and a crash at the
  next — a crash message **leaked** at one boundary and **withheld** at another.
  #16013's argument for extracting exactly this class applies verbatim: the
  classification is the part nobody may get wrong, so one *tested* helper is worth
  more than N correct copies that must each stay correct forever.
  
  ⛔ **No behaviour changes at any door, per case.** This is a pure refactor and
  the three WRAPPERS are deliberately NOT folded, because they are not the same
  shape and merging them would move a door's answer:
  
  - rest asks a trimmed message and answers a boolean;
  - objectql asks **two** slots — `err.name` **or** `err.innerMessage.trim()` —
    because a code hook and a sandboxed body carry the native name in different
    places;
  - runtime asks the trimmed inner message and answers the **message**, not a
    boolean.
  
  What the three share is the predicate, so the predicate is what moved. Each call
  site keeps its own slot choice and its own trimming, and `isNativeErrorName`
  deliberately does **not** trim for its callers — a contract pinned in its test.
  
  **Shipped rather than `skip-changeset`**, measured on a real build: all four
  packages publish `files[]: ["dist", …]`, and the built `dist` of each carries
  the new call — `@objectstack/types` 4 files, `@objectstack/objectql` 4,
  `@objectstack/rest` 3, `@objectstack/runtime` 2 — with `looksLikeInternalErrorLeak`
  scoring 4 in `types/dist` as the lit control and a nonexistent symbol scoring 0.
  The retired copies are gone from the artifacts too: the regex literal scores
  **0** in `rest/dist`, `objectql/dist` and `runtime/dist`, and **2** in
  `types/dist` (the ESM and CJS bundles).
  
  `@objectstack/types` takes **minor**: a new export is a purely additive widening
  of a published surface, which is at least minor whatever the commit type says.
  The three consumers take `patch` — their artifacts change, their behaviour does
  not.
- c3ebe4a: A producer-declared 5xx **refusal** now keeps its message on the wire, at every door that reads the declaration.
  
  `ApiErrorSchema.refusal` (`@objectstack/spec`) is the producer-side declaration that a 5xx is a deliberate refusal whose `message` is authored for the caller. Until now nothing read it: all three arms that withhold a declared 5xx's prose could tell only that the producer had declared a *status*, so a refusal and a driver fault were sanitised alike and every producer-declared 5xx refusal reached the caller as `"Internal server error"`.
  
  The read is one new function, `declaredRefusalMessage` (`@objectstack/types`), called by all three arms — `declaredServerFaultAnswer` and `resolveErrorResponse`'s 5xx passthrough in `@objectstack/rest`, and `errorResponseBase` in `@objectstack/runtime`. REST's logging follows the same field: a declared refusal is no longer logged as `[REST] Unhandled error`.
  
  **What changes for a caller.** A 5xx whose producer sets `refusal: true` beside a `status` (or `statusCode`) in the 500-599 band and a non-empty `code` now carries that producer's message, bounded exactly as a 4xx message is. The first live case is `GET /api/v1/meta/:type/:name/references` for an unanswerable target, whose ADR-0110 D3 sentence ("Ask the owning object instead: …") reaches an operator again.
  
  **What does not change.** Everything else, and the default is fail-closed: a declared 5xx that carries no `refusal` is withheld exactly as before, an undeclared 5xx still goes through the leak heuristic, and a rewrap that drops the flag is withheld as a fault. A refusal cannot buy leaky prose past `looksLikeInternalErrorLeak` either — the declaration says the prose is *addressed* to the caller, not that it is *safe*.
  
  **For producers.** Setting `refusal: true` on a thrown 5xx is opt-in and additive; a producer that does not set it is unaffected. Platform and driver code must never set it on a fault.
- 0a56d3b: feat(spec,types,triggers)!: `group` runs package-authored scheduled work without a declaration, owning each run's writes per record (#18378)
  
  <!-- adr-0087: not-required (already-registered schedule-flow-acting-organization-required) This amends the EXISTING semantic entry rather than adding one: same authorable key, same deployment switch, same surface, and the entry predates this diff at the merge base. Nothing is renamed, retired or re-typed — the start node's `config` is an open record (ADR-0018), so every flow that parses today parses byte-identically afterwards and `objectstack migrate meta` has nothing new to rewrite. What moves is the BIND-time accept set (it WIDENS) and the RUN-time organization such a flow's writes carry; the entry's own surface/replacement/reason/acceptanceCriteria each gained their `group` row in this diff. -->
  
  `Clause-②: yes (widening)`
  
  **ADR-0087 disposition — `not-required (already-registered)`, not `registered`.**
  The ledger entry this change belongs to already exists
  (`schedule-flow-acting-organization-required`, entry 18) and predates this diff
  at the merge base, so `registered` would assert a registration this PR did not
  make. The entry's `surface`, `replacement`, `reason` and `acceptanceCriteria`
  each gained their `group` row here, the rejected bootstrap-organization arm
  included — recorded because it is the one a later reader will re-propose.
  
  **Marked breaking (`!`) for the behaviour change, not for a narrowing.** Nothing
  that worked stops working and nothing that was admitted becomes refused — the
  accept set WIDENS in one cell. What earns the banner is the other direction: on a
  `group` deployment with the switch already on, flows that were refused at bind
  now arm and run, so clock-driven work appears where an operator had none. That is
  worth reading before upgrading even though no consumer has to change anything.
  
  ## What changes
  
  With `OS_AUTOMATION_SCHEDULED_WORK_ENABLED` on and tenancy posture `group`, a
  time-triggered flow that declares no `config.organization` now **binds and
  runs**, where it was previously refused at bind. The organization its writes
  carry follows the record:
  
  | posture | declaration | a bound run's writes act as |
  |---|---|---|
  | `single` | not read | nothing — the install's one organization resolves beneath each write |
  | `group` | **optional** | declared ⇒ the declaration; undeclared ⇒ **the swept record's own organization** |
  | `isolated` | **required** | the declaration; undeclared ⇒ not armed, unchanged |
  
  A `timeRelative` sweep under `group` reads group-wide — inherent to the posture
  (ADR-0105 D1) — and stamps each run it launches with that record's organization:
  sweep contracts across four plants and each plant's contract yields a run acting
  as that plant, whose notifications reach that plant's inboxes.
  
  ## Why this is not a fallback that guesses
  
  It is the order `sys_automation_run` was **already** ruled to use.
  `ObjectStoreSuspendedRunStore` resolves a run's organization as
  `organizationOf(<subject record>) ?? ctx.tenantId` — subject first, acting
  context as the fallback and never the primary. Before this change those two
  halves disagreed under `group`: the history row was stamped from the record while
  the inbox and delivery rows followed an acting context that could not exist
  there, so they were refused while the tick summarised itself as healthy.
  
  ⚠️ With one stated exception, because the two halves ask different questions:
  the history row is STAMPED (`tenancy.organizationField` wins there) while the
  run's acting organization is a WALL reading that never consults that key. They
  agree on every object where the two coincide — which is every ordinary object,
  since a declared stamp column is what makes them differ and one shipped object
  declares one (`sys_api_key`, deliberately unwalled). Sweeping that object under
  `group` stamps its history row while the run itself acts as nothing: the correct
  pair of answers, not a residue of the old disagreement, and recorded rather than
  smoothed over.
  
  ⛔ A record-less run under `group` that declared nothing still resolves
  **nothing** and is refused at its first tenant-scoped write (`walled-posture`,
  ADR-0112), loudly and by name. The rejected alternative was a fallback to the
  bootstrap organization (`slug='default'`): under a wall that organization is
  minted admin-keyed by the enterprise organizations runtime and may not exist at
  all, and where it does it is whichever organization the platform owner
  registered under — plausibly one plant of many, not the group's head office.
  
  ## Upgrading
  
  **Most deployments: nothing to do.** The switch this depends on is OFF by default
  and ships unreleased alongside this change, so the `group`-is-walled behaviour
  being amended has never appeared in a published version — no released consumer
  can be relying on it.
  
  If you run posture `group` **and** turn the switch on, read your boot log: each
  time-triggered flow's bind line now names which of the three shapes it bound as
  ("as organization '…'", "with per-record acting organization", or "with NO
  acting organization"). Two things to check:
  
  - A flow you expected to act as ONE organization but which binds per-record is
    missing its `config.organization`. Add it — declaring still narrows, bounding
    the sweep's query as well as its identity.
  - A plain `schedule` cron flow that binds "with NO acting organization" has no
    record to derive one from. If it writes notifications, inbox messages or any
    other per-organization row, declare `organization` on its start node; the bind
    line says so, and so does the refusal at the first tick.
  
  ## Which organization a record belongs to — the WALL question, not the stamp one
  
  `@objectstack/metadata-core` gains a second face on the record→organization
  resolver, and the split is the point: `resolveRecordOrganizationField` /
  `createRecordOrganizationResolver` answer **"who is this row ABOUT"** (the STAMP
  question, whose `tenancy.organizationField` limb stays pinned to the three
  sanctioned platform-row writers), while the new
  `resolveRecordWallOrganizationField` / `createRecordWallOrganizationResolver`
  answer **"what is this row WALLED by"** — `tenancy.enabled: false` ⇒ nothing,
  then a declared `tenancy.tenantField`, then the kernel's `organization_id`.
  
  The sweep uses the WALL face, because "which organization does this run act as"
  is a question about the wall. ⛔ It never reads `tenancy.organizationField`: that
  key is declared on exactly one shipped object (`sys_api_key`, deliberately
  unwalled, #8287), and reading it here would turn "the audit trail should follow
  this row's own organization even though nothing walls it" into an acting
  identity. A sweep over such an object resolves **nothing** and takes the
  `walled-posture` refusal at its first tenant-scoped write, which is the honest
  answer. Limbs 1 to 4 are one implementation shared by both faces, pinned as
  such, so the half they agree on cannot drift apart.
  
  **API:** `ScheduledWorkPolicy` gains `runOwnership: 'unscoped' | 'per-record' |
  'declared'`, and `requiresActingOrganization` narrows from "any walled posture"
  to `isolated` only. The two are deliberately separate axes: the boolean decides
  whether BIND refuses, `runOwnership` decides what a run that DID bind carries.
  Inside `@objectstack/trigger-schedule`, both triggers share one bind-line
  vocabulary (`describeScheduleRunOwnership`) so they cannot describe one
  deployment differently. ⚠️ That helper is module-level, NOT a package export: it
  is not re-exported from the package barrel, whose own note says an export whose
  only consumers live inside its own package belongs in a non-barrel module. The
  new PUBLIC surface in this change is `ScheduledRunOwnership` and the
  `runOwnership` key on `@objectstack/types`, plus
  `resolveRecordWallOrganizationField` and
  `createRecordWallOrganizationResolver` on `@objectstack/metadata-core` — and
  those four are what put `Clause-②` at `yes`. Nothing existing is renamed or
  re-typed: both stamp-face exports keep their names, their signatures and their
  answers, limb 0 included.
- 6e3462d: Host importer: a `link:` / `file:` install is now verified by the LOCATION the app declared, so a correctly linked package loads instead of being refused.
  
  The ESM fallback finder (`createHostImporter`) verifies the one directory it consults — `<hostRoot>/node_modules/<key>` — against what the host's own `package.json` declares. Until now it could only do that by NAME, and a `link:` / `file:` value promises no name, so the KEY stood in for one: a package linked exactly as the app asked, whose own manifest happens to be named something else, was refused with `declared-unresolvable` / `MODULE_NOT_FOUND`. Nothing was broken, and the only way out was to stop using a supported linking mode.
  
  Such a declaration does name something checkable — a directory — so the finder now checks that too: `realpath(node_modules/<key>)` against `realpath(resolve(hostRoot, <declared path>))`, both sides canonicalised, compared exactly (no basename matching, no case folding). If they are the same directory, the host declared it and it loads.
  
  This is a second verification axis, not a looser first one. A directory the app declared neither by name nor by path is refused exactly as before, and the finder stays strictly tighter than the CommonJS resolution it backs up, which asks neither question. Unchanged: a plain version range licenses no path; an `npm:` alias is still checked by name; `github:` / tarball URLs and the bare `owner/repo` shorthand name no on-disk location, so they gain nothing; a package that publishes a `require` condition never reaches this fallback at all, so no load that succeeds today changes.
  
  Measured on pnpm 10.33: `link:` symlinks the key at the declared directory and verifies; a `file:` directory install routes through pnpm's virtual store (a copy), so it does not, and keeps today's refusal. The refusal's text now states what the location check compared instead of asserting a limit the finder no longer has.
- 5a95b0e: fix(types,metadata-protocol,metadata,cli): a stored operator record names the dialect again, not the driver's composed refusal
  
  Since the raw-SQL seam began declaring its own fault, `SqlDriver.execute()` no longer
  lets the dialect's error out: it raises `code: DATABASE_ERROR` / `status: 500` with a
  COMPOSED message that discloses neither the statement nor the diagnostic, and carries
  the dialect error whole under a non-enumerable `cause`. That envelope is deliberate and
  is unchanged here.
  
  What changed underneath it is what every consumer STORED. Each migration probe, backfill
  and rename in `@objectstack/metadata-protocol` / `@objectstack/metadata` embedded
  `error.message` into an operator-facing record, so those records began reading
  
      the database refused to run a raw statement
  
  where they used to read
  
      no such column: foo
  
  For a live console that costs nothing — the driver prints the statement and the dialect
  text to its warn sink one line earlier. For a record read later it costs everything:
  whoever opens a customer install's backfill result a week on never had that line, and the
  dialect's words were unrecoverable for them.
  
  `@objectstack/types` now exports `operatorFacingErrorText(error)` — a depth-bounded walk
  of the `cause` chain, shaped like the `matchesDriverError` beside it — and the thirteen
  stored-record sites plus `os db clean`'s console line read through it:
  
  - `runtime-index-preflight` — the per-probe `detail` and the seam-failure fan-out;
  - `seed-tenancy-backfill` — the `absent` detail, the organization-probe report and the
    three per-object warnings;
  - `partial-index-probe` — the `detail` both callers report (and its two module comments,
    which stated the opposite of what happened);
  - `migrate-env-id-to-project-id`, `migrate-project-id-to-environment-id`,
    `migrate-sys-notification-to-event`, `drop-projection-tables` — the per-table `error`;
  - `os db clean` — the `VACUUM failed` line.
  
  Two narrowings are part of the contract, not incidental: an UNDECLARED throw is returned
  on its own message channel, its `cause` never walked, and a declared envelope that is not
  the raw-path one — the typed read exits' terminal, which composes a different sentence —
  is left exactly as it arrived.
  
  That message channel is deliberately NOT byte-identical to what the replaced expressions
  computed. The RULE, rather than a catalogue of cases: an undeclared throw comes back as
  `messageChannelOf(error) || String(error)` — the thrown value's own string `message`, the
  string itself when a string was thrown, and `String(error)` when neither yields text. Every
  difference from the replaced expressions follows from that rule, so read the rule and not a
  list. Illustrations of it, not an exhaustive set: an empty-message `Error` reads its `name`,
  which for a named subclass is that subclass's name rather than `Error` / `TypeError`; a
  thrown non-`Error` reads its own text or `String(error)` where `(e as Error).message` read
  `undefined`, and where `null` / `undefined` threw a `TypeError` out of the catch, so no
  record was written at all and the operation aborted; an object carrying a NON-EMPTY string
  `message` reads it where `err instanceof Error ? … : String(err)` recorded `[object Object]`
  (one carrying an EMPTY `message` still reads `[object Object]`). A thrown EMPTY string reads
  `''`, so this channel is neither always prose nor never empty.
  
  ## The levels, and why they are not uniform
  
  `@objectstack/types` takes **`minor`**: it is the one package here that grows a published
  surface — `operatorFacingErrorText` is a new export, present in `dist/index.d.ts` and in the
  export list. A purely additive widening takes at least `minor`.
  
  The other four take **`patch`**, because none of them widens anything: they are a bug fix in a
  released package, which is exactly what `patch` is for. `@objectstack/driver-sql` is named
  because this change moves its `src/**` — by one ADDED file, the `.test.ts` that pins the helper
  against a real `SqlDriver.execute()` refusal. Its published `dist/` is byte-unchanged by this
  PR: no entry point reaches a test file, and `files` packs `dist` only.
  
  **Not breaking, and deliberately not marked so.** Nothing is removed, renamed or made stricter:
  what moves is the TEXT inside an operator-facing `detail` / `error` field, never a field name
  and never a type. The change these sites were made for is the declared raw-path fault, where
  the record gains the dialect's words in place of the driver's composed placeholder. Every
  other throw now reaches these records through the rule above rather than through the
  expression each site spelled out, so its text can move too — a consequence of the rule, not a
  bounded list of exceptions. At thirteen of the fourteen sites the rule is the whole record,
  and some shapes still record `''` there: a thrown empty string, a thrown empty array, and an
  `Error` whose `name` and `message` are both empty are the ones measured. The fourteenth was
  `seed-tenancy-backfill`'s organization probe, which kept a `|| 'unknown error'` fallback on
  top of the rule, so those same three shapes recorded `'unknown error'` there rather than `''`;
  that fallback was load-bearing — the site read an empty value as "the probe did not fail" —
  and #17167 removed it in this same release, so all fourteen sites now record the channel as
  is and that site carries its failure fact structurally. The sentence being replaced is not a value any
  consumer can have been parsing: it is an opaque human diagnostic. A consumer reading these
  records gets the dialect's words back where it had been getting a placeholder.
- f04be62: feat(types,triggers,service-automation,runtime,cli,spec,lint)!: package-authored scheduled work is a deployment decision — `OS_AUTOMATION_SCHEDULED_WORK_ENABLED`, off by default everywhere (#17396)
  
  <!-- adr-0087: not-required (already-registered schedule-flow-acting-organization-required) entry 18 is the ledger row for this exact surface — the start-node `config.organization` key of a time-triggered flow — and this change REWRITES it rather than adding a sibling: its surface, replacement, reason and acceptance criteria now carry the deployment switch and the posture split, so an upgrader reading `objectstack migrate meta`, `spec-changes.json` or the generated upgrade guide gets the narrowed rule from the one row that was always going to be their channel. A second entry would split one prescription across two rows and let a reader act on half of it. -->
  
  Maintainer ruling, 2026-09-12, verbatim, untranslated:
  
  > schedule 是风险很大的模型，尤其在云端，无算是单独多租户还是每库一租户，可能造成极大的资源浪费。对于单租户或着集团版私有部署，我觉得不需要做限制。定时任务 如果不好处理，现在也没想清楚，有没有可能定义为一个环境变量，根据环境变量控制？
  
  > 如果多租户暂时只接禁用定时任务，完整的考虑一下影响面。
  
  > group 默认也关，云端每库一租户全局默认关
  
  **A new deployment variable, `OS_AUTOMATION_SCHEDULED_WORK_ENABLED`, decides whether this deployment runs PACKAGE-AUTHORED scheduled work at all** — time-triggered flows (`type: 'schedule'` with a `config.schedule` cadence, and the `timeRelative` sweep) and packaged `defineJob` cron jobs. It is read at boot beside `resolveTenancyPosture` and is ⛔ **not** a metadata concept and ⛔ **not** a new spec key: whether a clock-driven workload is affordable is a fact about the deployment — its database, its tenants, its budget — that no package author can know, and a metadata key would ask them to.
  
  **OFF by default, in every posture and in every kernel.** Unset means off; `true` / `1` / `on` / `yes` (case-insensitive) means on. ⛔ Deliberately not the opt-out `!== 'false'` shape `OS_MULTI_ORG_ENABLED` uses, which reads a typo as "on" — here that would arm exactly the workload an operator meant to refuse.
  
  ⛔ **Platform-internal scheduled work is NOT gated** and runs either way: approvals escalation, the lifecycle Reaper, the messaging dispatch loop, membership backfill. The boundary is **authored by a package**, not "runs on the job service" — the platform's own maintenance is part of the runtime a deployment asked for.
  
  **BREAKING**, in two directions, and both land inside the same launch window as #16659 / PR #17334, so no published version ever saw the rule this narrows.
  
  1. **A NARROWING, and it is the one to plan for.** A deployment that upgrades and does nothing runs **no** packaged time-triggered flow and **no** packaged `defineJob`. Anything that was firing from a package stops. ⇒ Set `OS_AUTOMATION_SCHEDULED_WORK_ENABLED=true` if you depend on it. Nothing detects the shape for you at authoring time, by design — but nothing is silent either: every such flow is listed in `getTriggerBindingAudit()` and the `os dev` / `os start` startup summary with a DISTINCT reason, **disabled by deployment policy**, ⛔ never as "binding failed"; the packaged-job loop says so once per app at `info` with the count; and `os doctor` prints the effective value in both states.
  2. **A WIDENING of what binds.** With the switch on and tenancy posture `single`, a time-triggered flow that declares **no** `config.organization` now binds and runs — under #16659 alone it was refused. That posture holds exactly one organization (a second is refused), so the run carries **no** organization and every tenant-scoped insert beneath it resolves that one the way a single-organization install always did; a `timeRelative` sweep there runs **unscoped**. ⛔ Nothing is invented: the key is OMITTED, never filled from the install, the platform organization, or the swept record's own `organization_id`.
  
  **Under a walled posture (`group` / `isolated`) the 2026-09-08 ruling on #16659 stands unchanged**: a time-triggered flow declares `config.organization` or it is not armed, there is no fan-out, and no organization is ever chosen for it. `group` is walled here for a measured reason rather than by analogy — `resolveSystemWriteOrganization` refuses an organization-less system insert under any wall and `TenancyService.defaultOrgId()` answers `null` (ADR-0093 D3), so an organization-less group-wide sweep could read the whole group while every row it inserts is refused. Which organization such a sweep's inserts belong to is not yet decided; until it is, `group` behaves as walled.
  
  **`flow-schedule-organization-missing` is DELETED** from `@objectstack/lint` (the id and its exported constant, `FLOW_SCHEDULE_ORGANIZATION_MISSING`; both are unreleased — they were introduced by the still-unconsumed #16659 changeset in this same window, so no consumer can be holding either). The rule family's criterion is *is this stack enough to know the flow is dead?*, and the honest answer here is no: the deployment switch and the tenancy posture decide it, and neither is in any stack. A finding that is false for the default deployment is noise. ⛔ The near-miss diagnostic did **not** go with it — `describeMissingScheduleOrganization` and its `organizationId` / `tenantId` / … scan still fire at BIND, the one door that can read both facts, and only where the key is actually required.
  
  **ADR-0087 semantic entry 18 (`schedule-flow-acting-organization-required`) is REWRITTEN, not added.** Its acceptance criteria required every time-triggered flow to declare; that is no longer the rule. It now prescribes the two decisions in order — decide the switch, then declare per organization under a wall — and records that `os lint` reporting nothing is the criterion being met rather than a check that was skipped. The unconsumed `.changeset/schedule-trigger-acting-organization.md` carries a banner saying the same, so a reader of either one cannot get the narrower half alone.
  
  **Where the switch is read, and where it is not.** Both triggers gate at `start()`, ahead of the descriptor and the declaration, so an operator on a deployment that was never going to run a flow is not sent to fix a descriptor nothing would have read. `AutomationEngine.activateFlowTrigger` reads the same resolver and does not call `start()` at all when it is off — that is what keeps the audit's reason precise, since a refusal arriving as a THROW can only be reported through the catch that says "Failed to bind". Neither read is cached: the resolver reads `process.env` live, so a host that rebinds after the environment changes sees the value current at the bind. The scope is `schedule` and `time_relative` only — `record_change` and `api` are fired by a caller that already exists and already carries an identity, and a kind added to `FlowTriggerKind` later is OUTSIDE the switch until someone decides otherwise, because a new capability that disappears on arrival is the worse default.

### Patch Changes

- 7f62536: A **declared capability absence** — a 5xx answered because the deployment did not install an optional service — is now reported **once per route per process at `warn`**, naming the missing service, instead of one `error` line per request. Every other 5xx keeps the per-request `error` line #14310 shipped.
  
  Measured before the change, on a stock showcase boot: `GET /api/v1/ai/*` (the cloud-only AI service's declared `501 NOT_IMPLEMENTED`) printed one `error`-level line per request, and Studio opens it unprompted. A deployment that is working exactly as configured was training the channel built to mean "an operator must look" into noise — which is the failure mode `--log-level`-watching operators learn as "skim the errors".
  
  - **What counts as an absence** is the envelope the door composed: a producer-declared 5xx (`declaresServerFault` — the repo's existing declared-5xx predicate) whose ADR-0112 `code` is `NOT_IMPLEMENTED` or `SERVICE_UNAVAILABLE`. Nothing is invented to recognise one; the code the producer already declared *is* the declaration.
  - **The predicate is applied inside the shared funnel** (`logServerFault`, `@objectstack/types`), not at each door, so `sendError`'s nested-envelope exit and the runtime dispatcher read one answer by construction. A door cannot opt in, opt out, or drift.
  - **The dedupe key is (route, process).** A restart reports again, and a second, different route reports on its own — deliberately not a global "first N", which is the shape that hides the second route. A door that supplies no route coordinates is demoted to `warn` but never suppressed: an un-keyed bucket is that same hiding shape.
  - **A thrown 5xx keeps its `error` line even when it declared `501`.** The thrown exit hands the funnel the throw and no envelope `code`, so it is not recognised as an absence — fail-loud for the half that carries a stack.
  
  ⛔ **No wire byte moves.** Status, `code`, `message` and body shape are unchanged at both doors; this changes a log level and a count. The response bytes are pinned in `packages/runtime/src/declared-capability-absence-warn-once.test.ts`, and that block runs green on the pre-change tree too, which is what makes it a before/after measurement rather than a claim.
  
  Operators who were alerting on `[5xx]` at `error` level for an uninstalled optional service will now see one `warn` line per route per process instead. The line says so in its own text: `(declared capability absence — reported once per route per process)`.
- 75237a9: fix(spec)!: `timeDimensions[].dateRange`'s array arm is exactly two string bounds, and each refusal ORIGIN gets a true sentence (#17598; ruling A, decision batch #117 item 3)
  
  <!-- adr-0087: registered analytics-date-range-array-two-bounds-required -->
  
  **BREAKING** accept-set narrowing at `timeDimensions[].dateRange` — shipped as
  `minor` under this repo's launch-window convention for breaking changes
  (`scripts/check-changeset-no-major.mjs`), above the `patch` floor the `fix`
  commit type sets, and the same grade the one comparable precedent took: the
  STRING-arm closing on this same schema is #16041, and it shipped
  `"@objectstack/spec": minor` (`packages/spec/CHANGELOG.md` 17.4.0, under Minor
  Changes). ⚠️ Its driver half #16322 declares `"@objectstack/spec": patch`, but
  that entry is — in that changeset's own words — "a `PROVENANCE_WAIVERS` row
  only", not an accept-set narrowing, so it is not a grade this one is measured
  against. The maintainer
  ruling calls it a "major changeset"; under the launch window that phrase maps to
  the protocol MAJOR the migration registers against (18), not to the changeset's
  bump level, which `scripts/check-changeset-no-major.mjs` reserves. The semantic
  prescription is registered under protocol major 18 as
  `analytics-date-range-array-two-bounds-required`.
  
  ### What changed
  
  `AnalyticsDateRangeSchema`'s array arm was `z.array(z.string())` with **no length
  constraint**, so `['2026-01-01']`, `[]` and `['a', 'b', 'c']` were schema-valid.
  It is now `z.tuple([z.string(), z.string()])` — a tuple rather than a length
  refinement, so the arity is stated to the author's compiler before any parse runs.
  Preset names, two-bound windows and an absent `dateRange` parse byte-identically
  to before.
  
  `analyticsDateRangeRefusalMessage(input)` becomes
  `analyticsDateRangeRefusalMessage(input, origin)`, where `origin` is `'schema'` or
  `'runtime'` and is **required** — there is deliberately no default.
  
  ### Migration: FROM → TO
  
  | You wrote | Write instead |
  | --- | --- |
  | `dateRange: ['2026-01-20']` | `dateRange: ['2026-01-20', '2026-01-20']` — a single day is that day as both bounds, the shape the shipped #16322 table already prescribes |
  | `dateRange: []` | no conversion. An empty array names no window: write the two bounds the widget was meant to show, or omit `dateRange` (it is optional, and absent means the query is not time-bounded) |
  | `dateRange: ['a', 'b', 'c']` | no conversion. Decide which two bounds you meant and write them |
  | `analyticsDateRangeRefusalMessage(value)` | `analyticsDateRangeRefusalMessage(value, 'schema')` at a parse door, `…(value, 'runtime')` past one |
  
  `os migrate meta --from 17` emits the first three as a structured TODO rather than
  rewriting them: rewriting a one-element array to the same day twice at load would
  be the platform deciding, silently, that the author meant one day rather than a
  window whose end they forgot, and for the other two shapes there is nothing to
  decide from.
  
  ### Why it is not a new class of breakage
  
  Since PR #17593 all four analytics faces (`ObjectQLStrategy`, `NativeSQLStrategy`,
  the draft-preview evaluator, `DatasetExecutor.runCompare`) already refused anything
  that is not exactly two bounds with `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED`, so
  every stored range this narrowing refuses was **already failing at query time**.
  The contract door was looser than every reader behind it; this moves the refusal
  to authoring time and states it accurately. Blast radius is the WIDGET, not the
  page: a stored dashboard carrying a now-refused range loses that widget with the
  refusal shown and still loads.
  
  ### The wording half
  
  The shared sentence ended `"Refused at the schema"` and described every refused
  array as `"received an array with a non-string bound"`. For a one-element window
  refused by a face **both clauses were false** — every bound present is a string,
  and it was refused past the schema, not at it — which is why
  `@objectstack/service-analytics` had to overwrite the message rather than reuse it,
  leaving one condition with two wordings. The origin is now a parameter and the
  `received …` clause names the arity and the bad bound separately, so the sentence
  is true for each origin both before and after the arm narrows.
  
  The same rule reaches the WIRE. Narrowing the arm to a tuple gave the union a
  second voice: its arm answers `Too small: expected array to have >=2 items` for
  the very arity the prescription just prescribed, and the ADR-0114 union
  expansion emitted both as `fields[]` entries on `POST /analytics/query` and
  `POST /analytics/dataset/query`. `fieldsFromZodIssues` (`@objectstack/types`),
  the one mapper both doors report through, now drops the branch issues that land
  at the union's OWN path for this refusal — recognised structurally through
  `isAnalyticsDateRangeRefusalIssue`, never by message prose. A refusal that names
  a DEEPER position keeps it: `dateRange: ['2026-01-01', 3]` still reports
  `timeDimensions.0.dateRange.1`, because WHICH bound is not a string is a
  location the prescription does not carry. Every other union expands exactly as
  before. Client-visible effect: one `fields[]` entry for an arity refusal instead
  of two, with the prescriptive one kept.
- 99fcb4a: `FlowRuntimeState` now declares `reason` — the optional sentence saying WHY a flow is not armed — and the automation engine populates it, so `GET /automation/_status` can tell a policy-disabled flow apart from a broken binding (#18235).
  
  Ruling G item 6 on #17396 names three surfaces that must each carry a DISTINCT reason for a flow left unarmed because package-authored scheduled work is switched off, and must never read as "binding failed". Two of them shipped: `getTriggerBindingAudit()` and the CLI startup summary. The third — a console — could not be built: Studio's only status door answers `FlowRuntimeState` rows, and that shape had no field a reason could travel in, so on the wire a policy-disabled flow was `enabled: true, bound: false, triggerType: 'schedule'`, byte-identical to one whose trigger is missing.
  
  **Clause-②: yes (widening)** — one new key on an already-published payload, so the shape a consumer reads against grows. Nothing previously emitted is removed or renamed, and no producer is required to write it.
  
  - **Optional, and additive by measurement.** Every producer of these rows — the engine, and the test doubles in `packages/runtime`, `packages/cli` and `packages/qa/dogfood` — writes `{ name, enabled, bound }` at minimum; a required key would have broken all of them and would demand a reason from rows that have none. The key is absent (not `undefined`-valued) on any row that is bound, disabled, or declares no trigger.
  - **One vocabulary, not a new one.** The sentence is the one `getTriggerBindingAudit()` already answers for the same flow: both doors now read a single private `describeUnboundReason()` on the engine, so Studio and the boot summary cannot drift. A free-form string, matching the two surfaces that already carry this reason; ⛔ consumers render it, they do not parse it.
  - **Read from the RECORD, never re-derived.** The policy sentence comes from the engine's recorded refusal (`policyDisabledFlows`, cleared the moment a flow gets past the gate), never from a live `resolveScheduledWorkPolicy()` read at call time. `_status` is served on demand, arbitrarily long after the bind — re-deriving would report a binding failure for a trigger that was never called, the defect the implementing round of #17396 already caught once.
  - **Wire, not rendering.** `SCHEDULED_WORK_DISABLED_REASON`'s docblock is corrected: Studio's door now carries the reason, while displaying it distinctly remains objectui#9217's card. Declared is not delivered, and reaching the wire is not being shown. The published prose carrying the same claim moves with it — `content/docs/automation/flows.mdx`'s callout said the status door "has no field to say why", which this change makes false; both carriers are corrected in one landing, and neither now claims a console *renders* it.
- a484966: The TypeScript examples in these packages' **published** `README.md` now compile against the package they document — 43 of the 44 blocks the `measure-markdown-ts-blocks` census reported as syntactically valid and wrong, in documents that ship inside the npm tarball.
  
  `README.md` is listed in every one of these packages' `files[]`, so these bytes are the artefact a consumer — or a consumer's AI — reads and copies. What the census counted was not style: the examples named options the packages no longer accept, chained a method that returns a promise, and implemented interfaces they never imported.
  
  The corrections, by class:
  
  - **Legacy option vocabulary.** `@objectstack/client-react`'s hooks take `fields` / `orderBy` / `limit` / `where`, not `select` / `sort` / `top` / `filters`, and `PaginatedResult` carries `records`, not `value`. `@objectstack/service-job` takes `timeoutMs`, `@objectstack/service-queue` takes `maxAttempts`, and `IDataEngine.find` takes `where`.
  - **Async registration used synchronously.** `ObjectKernel.use()` returns `Promise<this>`, so `kernel.use(a).use(b)` does not chain; the examples now `await` each registration. `ObjectKernelConfig` has no `plugins` member.
  - **Interfaces implemented but never imported.** Several plugin examples wrote `implements Plugin` with no import, which bound to the DOM's `Plugin`; they now import `Plugin` / `PluginContext` and declare the required `init`. `PluginContext.getService<T>()` has no default type argument, so the examples that read a service now name its contract.
  - **Removed or never-existing API.** `@objectstack/driver-memory`'s default export is a legacy `onEnable` object that `kernel.use()` refuses — the quick start now registers through `DriverPlugin`; its persistence adapters take an options bag under `persistence.adapter`. `defineStack` has no `driver` key. `@objectstack/rest`'s `RestServer` takes the host `IHttpServer` first and `registerRoutes()` takes no arguments; `RouteManager` is constructed on a server. `@objectstack/spec`'s `ObjectSchema.parse()` returns the value — the `{ success, data }` envelope is `safeParse`'s. `useMutation` has no `onMutate` / mutation context.
  
  No runtime code changed and no gate was added (#18715 ruling F). One block is deliberately left: `@objectstack/knowledge-ragflow`'s README writes `source.options.datasetId`, which is what the shipped adapter reads and what `KnowledgeSourceSchema` does not declare — correcting the document either way would contradict one of the two, so the conflict is reported rather than papered over.
- 288fe9c: `createHostImporter` stops prescribing an install repair for a `link:` / `file:` install that is already correct. The refusal is unchanged; only its wording is.
  
  A host app declaring `{"foo": "link:../bar"}` links `node_modules/foo` to a directory whose manifest may be named anything. `link:`, `file:` and git or tarball URLs name a LOCATION or a remote artefact, never a package, so the specifier carries no name for the ESM-only fallback finder to expect and the KEY stays the expectation — kept deliberately, because widening it would accept any directory sitting at the key and trade a wrong REMEDY for a wrong LOAD. When the linked manifest names something else the finder therefore refuses, and it was reporting that refusal with the `declared-unresolvable` INSTALL wording: run `pnpm install`, check a production prune did not drop it, check the dist was built. Driven on a real symlinked install, all three are measurably false — the finder had just read the manifest at `node_modules/foo`, so the package is on disk, was not pruned, and its `import` target exists. The operator reinstalls, nothing changes, and they go looking for a build that is not broken.
  
  That sub-case now states what was actually measured: the directory it consulted, the name the manifest there carries, the name it expected, and why a location specifier leaves it with only the key. It says outright that this is neither an install nor a declaration problem, and closes with the remedy that does work — make the two names agree, by declaring the linked package under its own name or by renaming the linked manifest to the key. Both ends are pinned as loading.
  
  Unchanged: the refusal itself, its `declared-unresolvable` kind, its `MODULE_NOT_FOUND` code and every consumer branch that reads them; the finder's accept set, which is byte-for-byte what it was — a `link:` install whose manifest matches the key still loads silently, and a plain range or an `npm:` alias whose directory holds a different package still gets the INSTALL wording, because there the install really is the fault. The second verification axis that would make these installs LOAD (comparing `realpath(node_modules/<key>)` against the declared location) is deliberately not built here.
- Updated dependencies [863c7c4]
- Updated dependencies [0f95f43]
- Updated dependencies [825d70f]
- Updated dependencies [6057357]
- Updated dependencies [a60e04d]
- Updated dependencies [abc4b83]
- Updated dependencies [7382c5d]
- Updated dependencies [ea2940d]
- Updated dependencies [7d0f911]
- Updated dependencies [48f5200]
- Updated dependencies [245f360]
- Updated dependencies [d0f1845]
- Updated dependencies [9dcdb77]
- Updated dependencies [6175da8]
- Updated dependencies [0283cb9]
- Updated dependencies [324968e]
- Updated dependencies [7843663]
- Updated dependencies [ce57857]
- Updated dependencies [744a0a3]
- Updated dependencies [c7d4825]
- Updated dependencies [4844840]
- Updated dependencies [fe71032]
- Updated dependencies [74eaab8]
- Updated dependencies [0b788da]
- Updated dependencies [f7a3495]
- Updated dependencies [97f4f8c]
- Updated dependencies [482d34d]
- Updated dependencies [7a25a3e]
- Updated dependencies [839d1b0]
- Updated dependencies [2fc092b]
- Updated dependencies [2dfe070]
- Updated dependencies [6059b29]
- Updated dependencies [88a072e]
- Updated dependencies [d4a1a28]
- Updated dependencies [3d8779d]
- Updated dependencies [0bd7dae]
- Updated dependencies [d34f9b6]
- Updated dependencies [57343f7]
- Updated dependencies [271d6bb]
- Updated dependencies [1e20f81]
- Updated dependencies [38472ce]
- Updated dependencies [8b48903]
- Updated dependencies [2d235bc]
- Updated dependencies [aaacf1d]
- Updated dependencies [9dacf61]
- Updated dependencies [146c291]
- Updated dependencies [4db1bf1]
- Updated dependencies [e0e4a56]
- Updated dependencies [7aae005]
- Updated dependencies [bdb247d]
- Updated dependencies [d5c91dd]
- Updated dependencies [0e51278]
- Updated dependencies [48203ff]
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
- Updated dependencies [eea7ccc]
- Updated dependencies [097d268]
- Updated dependencies [182bbde]
- Updated dependencies [5ce3705]
- Updated dependencies [24d622b]
- Updated dependencies [0252320]
- Updated dependencies [2eb4724]
- Updated dependencies [e04a0af]
- Updated dependencies [6b97a20]
- Updated dependencies [75237a9]
- Updated dependencies [497655f]
- Updated dependencies [ada7012]
- Updated dependencies [3a9ad22]
- Updated dependencies [6d2571f]
- Updated dependencies [2bf6ef1]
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
- Updated dependencies [e233db9]
- Updated dependencies [176b035]
- Updated dependencies [a83dbb6]
- Updated dependencies [d3a2331]
- Updated dependencies [51297e9]
- Updated dependencies [2d892dd]
- Updated dependencies [156792e]
- Updated dependencies [5ba2ec3]
- Updated dependencies [abb01f1]
- Updated dependencies [e64ae15]
- Updated dependencies [02bdeaa]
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
- Updated dependencies [340b6dc]
- Updated dependencies [99fcb4a]
- Updated dependencies [55095cc]
- Updated dependencies [0f1cd83]
- Updated dependencies [a3d4c59]
- Updated dependencies [1aa5026]
- Updated dependencies [2b80461]
- Updated dependencies [2bdb81f]
- Updated dependencies [b9d5422]
- Updated dependencies [c7448dc]
- Updated dependencies [627382b]
- Updated dependencies [0b31d90]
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
- Updated dependencies [922923b]
- Updated dependencies [2cac363]
- Updated dependencies [fc91239]
- Updated dependencies [e6c34f6]
- Updated dependencies [062f5cd]
- Updated dependencies [5d8319f]
- Updated dependencies [43f4766]
- Updated dependencies [8e8ea99]
- Updated dependencies [a484966]
- Updated dependencies [021755a]
- Updated dependencies [b929e0a]
- Updated dependencies [dbd4744]
- Updated dependencies [14a762f]
- Updated dependencies [b146102]
- Updated dependencies [75c0dac]
- Updated dependencies [9bb059d]
- Updated dependencies [07c6f82]
- Updated dependencies [502f179]
- Updated dependencies [f20fe29]
- Updated dependencies [362035c]
- Updated dependencies [7e0bfce]
- Updated dependencies [c120dbd]
- Updated dependencies [32b5831]
- Updated dependencies [74554a3]
- Updated dependencies [e56112c]
- Updated dependencies [aeaaa44]
- Updated dependencies [43460b9]
- Updated dependencies [44a2332]
- Updated dependencies [f34dda6]
- Updated dependencies [488f4f5]
- Updated dependencies [15f9284]
- Updated dependencies [a4ca69a]
- Updated dependencies [1ff3a8f]
- Updated dependencies [61dd96f]
- Updated dependencies [b971924]
- Updated dependencies [6afa59d]
- Updated dependencies [e37ea4d]
- Updated dependencies [8f6d831]
- Updated dependencies [fa29803]
- Updated dependencies [b01bdbc]
- Updated dependencies [adbdbc5]
- Updated dependencies [6cc8dcd]
- Updated dependencies [ba77509]
- Updated dependencies [408ca2e]
- Updated dependencies [ec292cf]
- Updated dependencies [dc0ab6a]
- Updated dependencies [19e58e2]
- Updated dependencies [7e1b048]
- Updated dependencies [342808c]
- Updated dependencies [b3615f1]
- Updated dependencies [0b4022b]
- Updated dependencies [a60c913]
- Updated dependencies [5c5b67f]
- Updated dependencies [3f9e2ea]
- Updated dependencies [77f54bf]
- Updated dependencies [ccccdcc]
- Updated dependencies [48c91e9]
- Updated dependencies [2b52a5b]
- Updated dependencies [0f057b6]
- Updated dependencies [3875ae6]
- Updated dependencies [1c16889]
- Updated dependencies [1912237]
- Updated dependencies [fc29c74]
- Updated dependencies [95fb417]
- Updated dependencies [4ec3987]
- Updated dependencies [5b9402d]
- Updated dependencies [2cf9db7]
- Updated dependencies [dc1b986]
- Updated dependencies [655e8c0]
- Updated dependencies [041c8cf]
- Updated dependencies [e3277c3]
- Updated dependencies [cc6dfd9]
- Updated dependencies [7536721]
- Updated dependencies [9df3934]
- Updated dependencies [0b83e01]
- Updated dependencies [ebc6afe]
- Updated dependencies [6696056]
- Updated dependencies [0e06f3b]
- Updated dependencies [c1dfa52]
- Updated dependencies [2548ba5]
- Updated dependencies [9282578]
- Updated dependencies [ecf90b2]
- Updated dependencies [90ff10a]
- Updated dependencies [2bbebf5]
- Updated dependencies [369bcbe]
- Updated dependencies [3bd28e2]
- Updated dependencies [9347c1f]
- Updated dependencies [c164186]
- Updated dependencies [e7344f0]
- Updated dependencies [4d7e740]
- Updated dependencies [de091b5]
- Updated dependencies [6aa3188]
- Updated dependencies [ae7a35a]
- Updated dependencies [cf55914]
- Updated dependencies [17bd318]
- Updated dependencies [681868c]
- Updated dependencies [2274894]
- Updated dependencies [e462186]
- Updated dependencies [b5853da]
- Updated dependencies [4ac9319]
- Updated dependencies [560b724]
- Updated dependencies [16c5473]
- Updated dependencies [b276d44]
- Updated dependencies [3f86dc5]
- Updated dependencies [172b4cf]
- Updated dependencies [67c98f6]
- Updated dependencies [b98fbc2]
- Updated dependencies [e7f69db]
- Updated dependencies [84156c7]
- Updated dependencies [e0f17a3]
- Updated dependencies [0bf85ea]
- Updated dependencies [1df29df]
- Updated dependencies [8a44ce7]
- Updated dependencies [ca753c0]
- Updated dependencies [8ecbe0f]
- Updated dependencies [6a4aec7]
- Updated dependencies [e4471e6]
- Updated dependencies [e8fcf55]
- Updated dependencies [8d1f7ab]
- Updated dependencies [cfc3bcf]
- Updated dependencies [dd1b803]
- Updated dependencies [03d6cb0]
- Updated dependencies [9e7824a]
- Updated dependencies [08c8484]
- Updated dependencies [93cfc3f]
- Updated dependencies [6ac33a5]
- Updated dependencies [443b2f4]
- Updated dependencies [7e7fab7]
- Updated dependencies [b09ce67]
- Updated dependencies [4df101c]
- Updated dependencies [6a6a17b]
- Updated dependencies [733822c]
- Updated dependencies [a91d12a]
- Updated dependencies [bea6d2e]
- Updated dependencies [f415bcf]
- Updated dependencies [5f9d7d7]
- Updated dependencies [31d281d]
- Updated dependencies [569d4d2]
- Updated dependencies [9e9bb46]
- Updated dependencies [0d7ed5a]
- Updated dependencies [2aa25ef]
- Updated dependencies [0e1afe8]
- Updated dependencies [288611e]
- Updated dependencies [dfd8e39]
- Updated dependencies [28ad7e4]
- Updated dependencies [e6b7d8c]
- Updated dependencies [40b315b]
- Updated dependencies [f2c7eef]
- Updated dependencies [7e36a3c]
- Updated dependencies [5a6267f]
- Updated dependencies [0bbe400]
- Updated dependencies [862b6ce]
- Updated dependencies [80153f5]
- Updated dependencies [26daf0b]
- Updated dependencies [826f327]
- Updated dependencies [7e5246d]
- Updated dependencies [b810ddb]
- Updated dependencies [7dc45eb]
- Updated dependencies [17e4f52]
- Updated dependencies [dcd3bce]
- Updated dependencies [2d91c9a]
- Updated dependencies [b285508]
- Updated dependencies [2c31070]
- Updated dependencies [7db1332]
- Updated dependencies [aeb0557]
- Updated dependencies [1c1b8c8]
- Updated dependencies [05077d4]
- Updated dependencies [ba5927f]
- Updated dependencies [75b2169]
- Updated dependencies [de8c973]
- Updated dependencies [65352b7]
- Updated dependencies [e956924]
- Updated dependencies [2304b16]
- Updated dependencies [c7ad16f]
- Updated dependencies [48efe91]
- Updated dependencies [fb38607]
- Updated dependencies [dc07593]
- Updated dependencies [e967cbd]
- Updated dependencies [8255a51]
- Updated dependencies [d1c01ff]
- Updated dependencies [9e1689f]
- Updated dependencies [b057434]
- Updated dependencies [5f392f0]
- Updated dependencies [a362e0e]
- Updated dependencies [f26fb8e]
- Updated dependencies [0da638c]
- Updated dependencies [041d9fd]
- Updated dependencies [b8ec127]
- Updated dependencies [e81c4e5]
- Updated dependencies [28f9277]
- Updated dependencies [929d9e3]
- Updated dependencies [8a5240a]
- Updated dependencies [c1d54db]
- Updated dependencies [c7af6bd]
- Updated dependencies [1f0b565]
- Updated dependencies [23aa83c]
- Updated dependencies [357f499]
- Updated dependencies [80aef80]
- Updated dependencies [65ad77d]
- Updated dependencies [a61ae59]
- Updated dependencies [fb59fb5]
- Updated dependencies [a54ecaa]
- Updated dependencies [854639b]
- Updated dependencies [44c917a]
- Updated dependencies [613d35a]
- Updated dependencies [e08c8b0]
- Updated dependencies [0ee32ed]
- Updated dependencies [58b36fa]
- Updated dependencies [4792049]
- Updated dependencies [53ec0b1]
- Updated dependencies [0a56d3b]
- Updated dependencies [f8e5790]
- Updated dependencies [d2c1d19]
- Updated dependencies [681871e]
- Updated dependencies [54e8234]
- Updated dependencies [d127f9b]
- Updated dependencies [4bbf766]
- Updated dependencies [c17b494]
- Updated dependencies [d414e2b]
- Updated dependencies [af98a04]
- Updated dependencies [43cbe14]
- Updated dependencies [c86d351]
- Updated dependencies [6e3e546]
- Updated dependencies [c4d1759]
- Updated dependencies [f7a9740]
- Updated dependencies [96451ec]
- Updated dependencies [9cdffbe]
- Updated dependencies [331a1a2]
- Updated dependencies [9788f1e]
- Updated dependencies [3cf6449]
- Updated dependencies [3cf6449]
- Updated dependencies [2bd53f1]
- Updated dependencies [5f9f846]
- Updated dependencies [5d527f7]
- Updated dependencies [5bf2330]
- Updated dependencies [9165d5c]
- Updated dependencies [d9e1587]
- Updated dependencies [07150b3]
- Updated dependencies [143c715]
- Updated dependencies [fb2bccf]
- Updated dependencies [d2badf7]
- Updated dependencies [d64bcb6]
- Updated dependencies [d4f5232]
- Updated dependencies [396eae3]
- Updated dependencies [ecdfc94]
- Updated dependencies [f04be62]
- Updated dependencies [de1a611]
- Updated dependencies [4fba503]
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
- Updated dependencies [f3e3d59]
- Updated dependencies [9bd4344]
- Updated dependencies [51efbf1]
- Updated dependencies [9c44eed]
- Updated dependencies [bbca441]
- Updated dependencies [7cd5874]
- Updated dependencies [3cb84d0]
- Updated dependencies [119a02b]
- Updated dependencies [eea8787]
- Updated dependencies [7887077]
- Updated dependencies [29dd1a6]
  - @objectstack/spec@17.5.0

## 17.4.0

### Minor Changes

- 3d3f60e: An approval decision that lands while its flow run strands now says so in fields, not only in prose.
  
  `POST /api/v1/approvals/requests/{id}/reject` — and its sibling decision doors — could produce three coexisting outcomes from one call: the caller read HTTP 500, the request row **was** in its terminal status and had left the pending inbox, and the workflow run was stranded. A caller reading 500 has one honest inference available — "the rejection did not happen" — and it was the wrong one, so scripts and operators retried or escalated against a decision that was already durable. The only carrier of the truth was English prose in `error`, so finding the affected run meant regexing a run id out of a sentence, and nothing said whether that run could be repaired at all.
  
  The 500 stays. A recorded decision whose flow never advances is still a failure and is still reported as one; the door does not become atomic and no decision is ever rolled back. What changed is that it stops discarding what the engine already said:
  
  - **The `RESUME_FAILED` body gains four fields**, additively — `finalized` (always `true`: the decision stands), `decision`, `runId`, and `repairable`. Existing consumers see the same `code`, the same `error` and the same status.
  - **`repairable` carries the engine's own discriminator** — `AutomationResult.status === 'stranded'`, the state stamped on exactly the exit that journals a repair snapshot. `false` is the answer for every other failure, including a lost run: absence of the signal is not repairability, and a repair verb that would refuse is worse than no promise.
  - **`serviceResume` carries `status`** through to the door. It previously read only `success` / `code` / `error`, and the stranded exit reports a `status` and no `code` at all — so the platform's own repairability signal died one line before the envelope was built.
  
  `@objectstack/types` gains `strandedDecisionFailure` / `strandedDecisionDetails` and the `StrandedDecisionDetails` type — the constructor and its recogniser in one module, so the producing service and the REST door cannot drift. A `RESUME_FAILED` raised without that carrier answers exactly the body it always did; the door never synthesises the envelope.

### Patch Changes

- 088f761: `createHostImporter` now loads the `import` build of an ALIASED dual-published package, instead of silently keeping its `require` build.
  
  An alias declaration — `{"dependencies": {"foo": "npm:bar@1"}}` — installs a package whose manifest is named `bar` under the key `foo`. On the path where CommonJS resolution SUCCEEDS, the importer re-decides only the CONDITION (it asks the package which entry an `import()` gets, so the caller's ESM chain and this load share one instance). That re-decision recognised the package root by walking up from the resolved entry until it found a manifest named after the DECLARATION KEY — `foo` — while an aliased install's manifest is named `bar`. The walk therefore never matched, the re-decision produced nothing, and the load fell back to whatever the CommonJS resolver had answered: the `require` condition.
  
  For an aliased dual publish that left the process holding two live copies of one package — the CommonJS build behind the host importer, the `import` build in the caller's own chain — which is exactly the split the condition re-decision exists to remove: a plugin registry, a singleton kernel, a module-level cache, one copy each.
  
  The expectation now comes from the host's own declaration (`npm:name@range`, aliased `workspace:name@range`), the same reading the ESM-only fallback finder has used since it learned about aliases. Nothing about the check's strictness moves: an alias naming one package still does not license a directory holding another, and a non-aliased declaration is still verified against its key. Declarations that name a LOCATION rather than a package (`link:`, `file:`) carry no name to expect, so they keep today's behaviour unchanged.
  
  Measured population for the behaviour change: zero aliased declarations exist across this workspace's 875 dependency declarations, and 867 of 867 installed declarations already match their key — no ordinary, non-aliased install reaches this path.
- c5d6803: Published `.js.map` files no longer embed the complete original source text (`sourcesContent`) — comments included. `sourcemap: true` was esbuild shorthand, and esbuild's own default for `sourcesContent` is `true`; nobody had decided to publish every package's full source (including `@internal`/test-only comments) to npm inside its source maps, it fell out of a default nobody had looked at. Measured before this change: 55 of 57 publishable packages shipped embedded source text, and maps were roughly half of `@objectstack/spec`'s published bytes.
  
  `sourcesContent: false` is now set at one shared place (`scripts/tsup-drop-sources-content.mjs`, wired into every `tsup.config.ts` via tsup's `esbuildOptions` hook — most packages build through the repo-root config directly and pick this up with no config change of their own). `mappings` are untouched, so stack-trace positions still resolve correctly to the original file/line/column; only the embedded source text is gone.
  
  `@objectstack/cli` (built with `tsc`, not `tsup`) never embedded source text to begin with — its maps' `sources` entries point at `src/**` paths that are not part of the published tarball either way. That is not a defect unique to `cli`: every `tsup`-built package's `sources` entries are `../src/**`-relative paths that are equally outside `files: ["dist", …]`, and were merely masked by the embedded content that just stopped shipping. Shipping `src/**` in `files[]` to make `sources` resolve was rejected — it would put most of the removed bytes straight back. So `cli`'s maps are left exactly as `tsc` emits them: this is now the fleet-consistent shape (accurate `mappings`, non-resolving-but-honest `sources` labels, no embedded text), not an outlier.
  
  A new gate, `pnpm check:sourcemap-no-sources-content`, sweeps every built, non-private package's `dist/**/*.map` and fails if any of them carries a non-empty `sourcesContent` array — so a future `tsup.config.ts` that skips the shared hook, or a toolchain upgrade that changes esbuild's default back, is caught rather than silently re-publishing source text.
- Updated dependencies [fe0d9a4]
- Updated dependencies [ecd2158]
- Updated dependencies [f2b5e46]
- Updated dependencies [ed7243d]
- Updated dependencies [6ba0db4]
- Updated dependencies [625b0c3]
- Updated dependencies [233222e]
- Updated dependencies [07f40e5]
- Updated dependencies [ceb4877]
- Updated dependencies [e9fcd6b]
- Updated dependencies [90e7e6d]
- Updated dependencies [2bdabe6]
- Updated dependencies [ca326b5]
- Updated dependencies [8f404a5]
- Updated dependencies [68437d4]
- Updated dependencies [abb140c]
- Updated dependencies [8333a6c]
- Updated dependencies [3e3ecb0]
- Updated dependencies [3030369]
- Updated dependencies [d5d8d50]
- Updated dependencies [e08892d]
- Updated dependencies [ae05f2e]
- Updated dependencies [b548e43]
- Updated dependencies [c463d03]
- Updated dependencies [64bd6a3]
- Updated dependencies [13c48c2]
- Updated dependencies [132742f]
- Updated dependencies [85a2459]
- Updated dependencies [50dc214]
- Updated dependencies [e89fa92]
- Updated dependencies [e9fcd6b]
- Updated dependencies [8976ea1]
- Updated dependencies [56fe8c2]
- Updated dependencies [acabd24]
- Updated dependencies [ab50c8f]
- Updated dependencies [6491463]
- Updated dependencies [89cf4d6]
- Updated dependencies [21c5dcb]
- Updated dependencies [6d4d5d3]
- Updated dependencies [ed5d557]
- Updated dependencies [bca21f7]
- Updated dependencies [e9fcd6b]
- Updated dependencies [1a7a7c9]
- Updated dependencies [e9fcd6b]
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
- Updated dependencies [a84e1ce]
- Updated dependencies [bf1054a]
- Updated dependencies [d8d2776]
- Updated dependencies [222dc0f]
- Updated dependencies [e9fcd6b]
- Updated dependencies [32c917d]
- Updated dependencies [f9a3c32]
- Updated dependencies [f502898]
- Updated dependencies [af7edfe]
- Updated dependencies [b60f48b]
- Updated dependencies [c78c918]
- Updated dependencies [cf9bda4]
- Updated dependencies [784cb92]
- Updated dependencies [7629f4d]
- Updated dependencies [51df9fd]
- Updated dependencies [a7da4de]
- Updated dependencies [de0bcdd]
- Updated dependencies [70f7d6d]
- Updated dependencies [c677cda]
- Updated dependencies [554a160]
- Updated dependencies [f7da71e]
- Updated dependencies [7f745c3]
- Updated dependencies [5eb24f8]
- Updated dependencies [2a3decc]
- Updated dependencies [cc00df2]
- Updated dependencies [f4e6adf]
- Updated dependencies [ee4a59b]
- Updated dependencies [4db3c61]
- Updated dependencies [5ca314a]
- Updated dependencies [e0af1a8]
- Updated dependencies [414c1fc]
- Updated dependencies [22c0279]
- Updated dependencies [0db2947]
- Updated dependencies [92b5d7f]
- Updated dependencies [613bfbd]
- Updated dependencies [abae16a]
- Updated dependencies [094b8fd]
- Updated dependencies [c7aca0d]
- Updated dependencies [c1d8f98]
- Updated dependencies [8e0b297]
- Updated dependencies [5f7fa1d]
- Updated dependencies [87f0ccc]
- Updated dependencies [aedbaef]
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
- Updated dependencies [9408b7f]
- Updated dependencies [e9fcd6b]
- Updated dependencies [9bcd9be]
- Updated dependencies [b398ad2]
- Updated dependencies [99261a7]
- Updated dependencies [81b426f]
- Updated dependencies [001af1c]
- Updated dependencies [fb77aa5]
- Updated dependencies [581d8f8]
- Updated dependencies [f81afe3]
- Updated dependencies [40a44b9]
- Updated dependencies [7a7fb03]
- Updated dependencies [8fd246d]
  - @objectstack/spec@17.4.0

## 17.3.0

### Minor Changes

- 6a180e4: fix(core,rest,services)!: a permission-store read failure now fails LOUD instead of resolving as an authenticated caller holding zero capabilities (#13279)
  
  **BREAKING** runtime behaviour change on the shared authorization resolver,
  shipped as `minor` under the repo's launch-window convention.
  
  `resolveAuthzContext`'s per-read helper `tryFind` answered a THROWN read exactly
  the way it answered an EMPTY one: `[]`. So an outage of the permission store
  resolved as a well-formed context for an authenticated principal holding no
  capabilities, and the package-management door answered
  `403 FORBIDDEN` — "Reading packages requires the `studio.access` or
  `setup.access` capability." That answer was measured byte-identical
  (`JSON.stringify` equal, against a control that separates two answers which do
  differ) to what a caller who genuinely holds nothing receives. An administrator
  was told they lack a capability, during an outage of the store that holds the
  capability.
  
  Maintainer ruling 2026-08-30, verbatim 「第一批其余同意」: `tryFind` 区分「无行」
  与「读失败」,读失败 fail-loud —— 权限库不可达时不再解析为「已认证零能力」,而是
  响亮拒绝(与真实能力拒绝的 403 可区分)。
  
  Second maintainer ruling the same day (第 5 场总监席决裁批 #9, verbatim 「同意」),
  after implementing the first one showed that "the read failed" is two facts:
  采**选项 A** —— 把 `isMissingTableError` 从 `@objectstack/metadata` 迁至
  `@objectstack/types`(core 已依赖),metadata 保留 re-export 兼容;`tryFind` 仅对
  **未被判定为「表未 provision」**的读失败抛 `AuthzStoreUnavailableError`。
  
  **What changed.** A permission-store read that is issued and throws now raises
  `AuthzStoreUnavailableError`, which carries the EXISTING ADR-0112 wire code
  `SERVICE_UNAVAILABLE` and status `503`. No code is added to the closed wire
  vocabulary and no response envelope gains or loses a key — only which declared
  code an outage selects. Doors that map thrown errors through
  `resolveThrownHttpError` answer 503 with no per-door change.
  
  **What did NOT change**, and is pinned:
  
  - A reachable, genuinely EMPTY store (reads return no rows) still resolves to
    zero capabilities.
  - A genuine capability denial still answers `403 FORBIDDEN` with its message.
  - An ABSENT engine (`ql` unwired, so no read is ever issued) still resolves to
    an empty-but-valid envelope.
  - Anonymous requests never reach the store, so an outage cannot make them loud.
  - A REAL engine whose `sys_*` tables were never provisioned resolves to zero
    capabilities, quietly — pinned to be byte-identical to the empty-store
    envelope, in every dialect spelling and in the production wrapper shape where
    the driver's phrase is on `cause` rather than the outer message.
  
  **The boundary between the two kinds of read failure.** An earlier revision of
  this changeset claimed "embedders without a data plane are unaffected". That
  claim was too broad; it is retracted here, and the gap it named is now closed
  rather than merely disclosed. A read also throws when the table was never
  PROVISIONED — a real engine, wired and reachable, whose `sys_*` tables were
  never created — and that is a supported deployment shape, not an outage. There
  "zero capabilities" is the TRUE answer rather than a fabrication: nothing is
  provisioned, so nothing was withheld. Only an UNREACHABLE store — the ruling's
  own word 不可达 — leaves the capability set unknown, and only an unknown answer
  may not be reported as a denial.
  
  Treating the two alike was measured, not theorised: it turned four CI suites
  red, all from `no such table` on `sys_user` / `sys_member` /
  `sys_user_position` / `sys_user_permission_set`. Ordinary CRUD in
  `@objectstack/client` answered `503`; batch validation errors that owe `400`
  answered `503`, because authorization refused before validation ran; runtime
  notifications answered `401` where authenticated callers must be served `200`;
  and two `.integration.test.ts` noise guards reported that the driver and engine
  diagnostics for `sys_position` stopped being emitted — the eager throw aborted
  the resolution before that later read was ever issued, so a change made to stop
  a failed read being silent had made two other channels silent.
  
  `tryFind` therefore raises `AuthzStoreUnavailableError` only for a read failure
  that is NOT positively identified as an unprovisioned table.
  
  **`isMissingTableError` moved to `@objectstack/types`.** The classifier that
  draws that boundary already existed and was already right — driver-code based
  rather than prose-sniffing, documented so that "cannot say" never means "be
  loud". It lived in `@objectstack/metadata`, which DEPENDS ON `@objectstack/core`,
  so the resolver could not import it. Rather than keep a second copy of a
  security-relevant predicate, the ruling relocated the one classifier to
  `@objectstack/types` — the package core already depends on, and the repo's own
  stated Home rule for a cross-package error predicate ("every consumer of the
  question already depends on it, so adopting the predicate never adds an edge",
  `packages/types/src/unique-violation.ts`). `@objectstack/metadata/errors` still
  exports `isMissingTableError`, re-exported from the new home, so no consumer of
  that published subpath changes.
  
  Its sibling `isSchemaAlreadyExistsError` moved with it — the two are not two
  modules but two signatures over one matcher, and separating them would have
  meant re-rolling the matcher, which is the duplication the module exists to
  prevent. Both are now exported from `@objectstack/types`; the metadata subpath
  deliberately still publishes only `isMissingTableError`, which is the only one
  anything imports through it.
  
  ⚠️ **Signed-off risk, recorded because it is load-bearing.** Gating loudness on
  a driver-error predicate was approved with its false-positive direction stated:
  mis-reading a genuine outage as "table not provisioned" silently restores the
  quiet 403 this change removes, with no thrown error and no other failing test.
  That direction is accepted, not overlooked — the predicate keys on driver codes,
  SQLSTATEs and errnos first, excludes the known superstring traps up front, and
  returns `false` for anything it does not positively recognise, so an
  unrecognised outage stays loud by default. The risk is written beside the
  predicate in `resolve-authz-context.ts` and both directions are pinned by name
  in `authz-store-unavailable.test.ts`. ⛔ Do not widen `isMissingTableError` to
  make a first boot quieter: every widening moves outages into the quiet branch.
  
  **All-transport, not just REST.** Every transport authorizing through
  `resolveAuthzContext` inherits this. Six of the eight production transports
  wrapped the call in a fail-closed `catch` that would have re-silenced the
  outage — measured, not assumed: with the resolver loud but the nets untouched,
  the package door answered `401`, i.e. the outage merely changed disguises. Those
  `catch` blocks now re-raise via `isAuthzStoreUnavailableError` and keep their
  previous behaviour for every other fault. The transport set is rebuilt from
  source and audited for set equality on every test run, so a transport added
  later cannot inherit the old silence unnoticed.
  
  Callers that treat any throw from `resolveAuthzContext` as "anonymous" should
  re-raise `isAuthzStoreUnavailableError(err)` instead: degrading it restores the
  disguise this removes.
  
  <!-- adr-0087: not-required (runtime-interface-only packages/core/src/security/resolve-authz-context.ts#ResolvedAuthzContext, packages/core/src/security/authz-store-unavailable.ts#AuthzStoreUnavailableError) The breaking surface is runtime TypeScript in `@objectstack/core`'s security module and nothing else: `resolveAuthzContext` stops always-resolving and raises `AuthzStoreUnavailableError` when a permission-store read is issued and throws. NO metadata surface is touched in either direction. No Zod schema changes, no `packages/spec` declaration is added or removed, no authorable key moves, no stored row shape changes, and no object definition is edited — a customer's metadata app is byte-for-byte unaffected, so `objectstack migrate meta` has nothing to visit and there is no tombstone to mint. The wire vocabulary is likewise untouched: `SERVICE_UNAVAILABLE` is an EXISTING `StandardErrorCode` member that `HttpStatusErrorCodeMap` already maps to 503, so this change only selects a different DECLARED code for an outage rather than adding one. Both named symbols resolve at HEAD as exported declarations whose files are not `*.zod.ts`, are not under `packages/spec/src/contracts/`, are not object definitions and are not `z.input` projections; neither is referenced in code by any metadata surface (the `packages/spec` hits for `resolveAuthzContext` are comment prose describing the envelope, which this gate masks). The channel that reaches an affected consumer is therefore code review and this changeset, never the upgrade guide: a ledger entry could not express "your fail-closed catch should re-raise this error", because there is no metadata for a migration to rewrite. -->
- 0fb3044: fix(types): load a declared ESM-only host package through `createHostImporter`, and split its failure kind (#14041)
  
  The declared leg's finder is `hostRequire.resolve(pkg)` — a **CommonJS**
  resolution. A host-app package publishing only an `import` condition
  (`{"exports": {".": {"import": "./dist/index.js"}}}`, ordinary for pure-ESM
  publishes outside this workspace) made that resolve throw
  `ERR_PACKAGE_PATH_NOT_EXPORTED`, and the leg classified **every** resolver
  throw as `declared-unresolvable`: the load hard-failed, worded as an INSTALL
  problem — `pnpm install`, un-prune, rebuild — about an install that was fine.
  Nothing the message prescribed could help.
  
  **The finder.** When — and only when — `hostRequire.resolve` throws, the leg
  now consults exactly one directory: `<hostRoot>/node_modules/<name>` (name
  verified against the package's own manifest, then realpath'd, so its
  transitive imports resolve from its real location exactly as on the succeeding
  path). If that package's `exports` names an existing `import`-condition target
  for the requested subpath, it is imported. The fallback is **strictly
  tighter** than the CJS resolution it backs up — no `NODE_PATH`, no walk above
  `hostRoot`, no bare `require`, and Node's invalid-segment refusal mirrored
  before exports resolution (a subpath carrying `''`, `.`, `..` or
  `node_modules` segments is refused exactly as both of Node's resolvers refuse
  it, so a pattern key can never substitute a traversal span into its target) —
  so it cannot reopen the #4719 declaration-gate hole and cannot bypass the
  package encapsulation Node's resolvers enforce: a package reachable only
  through a hoisted store or a parent directory stays refused, even though CJS
  resolution can see it there, and a traversal specifier keeps the hard failure
  it has today. And because the fallback runs only inside a catch that was a
  hard failure before, no currently-succeeding load changes behaviour.
  
  **The split.** When the fallback cannot help either, the failure kind is
  decided by whether any install action could: a package absent from the host's
  `node_modules`, or one whose manifest names a runtime target whose file is
  missing (a dist never built, a partial publish), keeps `declared-unresolvable`
  and the existing INSTALL wording — it is right for both. A package that is
  installed and whose manifest names **no** runtime entry for the subpath under
  either the `require` or the `import` conditions (a `types`-only or
  `browser`-only publish, an unexported subpath) now fails as the new
  `HostImportFailureKind` value **`declared-no-loadable-entry`**, with a message
  about the package's own published shape — the remedy lives in the package,
  and an operator is no longer sent to re-run `pnpm install` against a correct
  install. The new error still carries `code: 'MODULE_NOT_FOUND'`, so every
  existing caller's missing-vs-crashed classification is unchanged, and an
  evaluation crash still propagates untouched with no kind.
  
  Consumers that branch on `HostImportFailureKind` should add an arm for
  `declared-no-loadable-entry`: a two-way branch written against the old
  two-member union will fall into its else leg for the new kind, whose wording
  ("declare it") is wrong for a package that is declared and installed.
- db8c288: fix(types): let `sendError`'s `extra` carry `declaredCode`, so a nested-envelope route can emit the ADR-0112 open channel (#11719)
  
  `ApiErrorSchema` has declared `declaredCode` since #9106 — the open,
  author-authored channel that carries a metadata app's own `.code` verbatim when
  the spelling is not a member of the closed `code` vocabulary. ADR-0112's
  2026-08-17 amendment rules that demote **platform-wide**, and #9232 extended it
  to the flat `/data` door, which emits the pair today.
  
  The shared nested-envelope writer could not. `sendError`'s `extra` was typed
  `Pick<ApiError, 'category' | 'httpStatus' | 'details' | 'requestId'>`, so
  passing a demoted spelling was a **compile error** and every route answering the
  nested envelope dropped it. Nothing invalid shipped — the closed `code` still
  carried the member derived from the status — which is exactly what made the loss
  silent and one-directional: the author's spelling gone, and a consumer told by
  the ADR to read `declaredCode` finding nothing there. Declared-but-unemittable
  is a `declared = enforced` gap, closed here at the one writer rather than per
  module.
  
  Additive: `declaredCode` joins the `Pick`. No existing call site changes, no
  wire byte moves for any body already being emitted, and the contract's accept
  set is untouched — the schema has always permitted the field.
  
  ⛔ Presence still MEANS demotion, and the writer does not re-derive that. The
  caller passes `demotedDeclaredCode(thrown)` (`@objectstack/types`), exactly as
  the flat door's `thrownCodeFields` does; that helper answers `undefined` when
  the producer's spelling is already the vocabulary member sitting in `code`, so a
  registered refusal never carries two spellings of one fact. Vocabulary and
  position stay two decisions (#9232).
  
  Pinned in `response-envelope.test.ts` by driving the real pipeline — a
  sandbox-shaped throw carrying a tenant-authored `.code` through
  `resolveThrownHttpError` and `demotedDeclaredCode` — and by parsing the emitted
  body with the real `ApiErrorSchema`, asserting the field is still on it *after*
  the parse. `ApiErrorSchema` is a plain `z.object` that strips undeclared keys,
  so a `.success` assertion alone would have passed against a schema declaring
  nothing.
- 0e5fe7f: fix(types): let `sendError`'s `extra` carry `userMessage`, so a nested-envelope route can emit the #9934 user-facing channel (#12404)
  
  `ApiErrorSchema` declares `userMessage` — the producer-side opt-in for "this
  exact text is addressed to the END USER" (#9934; maintainer ruling 2026-08-19 on
  objectui#5210, option 1), where **presence IS the marking** and a consumer that
  sees the field renders it verbatim instead of substituting its generic string
  (#3821 preserved by construction, for everything unmarked).
  
  Two of the three doors already emit it: the flat `/data` door through
  `withDeclaredUserMessage` (`@objectstack/rest`) and the dispatcher door through
  `thrown.userMessage` (`@objectstack/runtime`). The shared nested-envelope writer
  could not — `sendError`'s `extra` was typed
  `Pick<ApiError, 'category' | 'httpStatus' | 'details' | 'requestId' | 'declaredCode'>`,
  so passing the field was a **compile error** and every route answering the
  nested envelope dropped it. Nothing invalid shipped, which is what made the loss
  silent and one-directional: the author's deliberate, localized refusal text
  gone, and a consumer told to read `userMessage` finding nothing there.
  Declared-but-unemittable is a `declared = enforced` gap, closed here at the one
  writer rather than per module.
  
  Additive: `userMessage` joins the `Pick`. No existing call site changes, no wire
  byte moves for any body already being emitted, and the contract's accept set is
  untouched — the schema has always declared the field.
  
  The channel is live on both ends, which is what makes this a repair rather than
  a new declared-but-dead surface: a hook opts in at throw time (host-side, or a
  metadata app's sandboxed body whose `e.userMessage` crosses the QuickJS boundary
  through `SANDBOX_ERROR_PASSTHROUGH`), and `resolveThrownHttpError` already
  carries it onto `ThrownHttpError` for every caller of the shared resolver.
  
  ⛔ Unlike `declaredCode`, this field hands the caller **no invariant to
  re-derive**. `declaredCode`'s presence means demotion, so its caller passes
  `demotedDeclaredCode(thrown)`; `userMessage`'s presence means only that the
  producer opted in, which `declaredUserMessage` has already decided (a non-empty
  string, or nothing). The caller passes `thrown.userMessage` straight through,
  exactly as the dispatcher door does. That difference is why `extra` stays an
  explicit `Pick` rather than being derived from `ApiError`'s optional fields: a
  derivation would admit every future optional on the day it lands, with nobody
  asked what obligation the channel hands the caller — and these two fields needed
  opposite answers to exactly that question.
  
  Pinned in `response-envelope.test.ts` by driving the real pipeline — a hook
  refusal shaped like the one `hook-refusal-user-facing-marking.dogfood.test.ts`
  drives, through `resolveThrownHttpError` — and by parsing the emitted body with
  the real `ApiErrorSchema`, asserting the field is still on it *after* the parse,
  paired with a control showing an undeclared sibling being stripped from the same
  body. `ApiErrorSchema` is a plain `z.object` that strips undeclared keys, so a
  `.success` assertion alone would have passed against a schema declaring nothing.
  A blank marking is pinned ABSENT: the writer never invents a marked message for
  a producer that wrote none.
- 87ad30c: fix(types): `isMissingTableError` prefers the table a driver declared it targeted over the caller-supplied `readObject` — new `DRIVER_TARGETED_TABLE` / `declareTargetedTable` / `targetedTableOf` (#13438)
  
  `minor` because the public entry gains three exports; the predicate's signature
  `(error, readObject?)` is **unchanged**, and every existing caller compiles and
  behaves as before unless the error it holds carries a declaration.
  
  **The residual #13324 left behind.** `readObject` lets a caller say which table it
  read, so a phrase naming a *different* relation no longer earns the benign "not
  provisioned yet" verdict. But a caller names its **object**, and a driver compiles
  the statement against the **physical** table — for a federated object (ADR-0015,
  `external.remoteName`) two different names. A genuinely absent remote therefore
  raised a phrase naming `legacy_orders` against a caller naming `crm_order`, and the
  comparison read a real missing table as loud. The mapping lives on the driver
  instance; no call site can fold it away.
  
  **The channel (maintainer ruling 2026-09-01, option 2).** A driver that knows the
  table it targeted declares it on the error it composes:
  
  - `DRIVER_TARGETED_TABLE` — `Symbol.for('objectstack.driver.targetedTable')`, the
    well-known key, from the global registry so a duplicated package resolves it;
  - `declareTargetedTable(error, table)` — the producer's half: defines the name
    **non-enumerable and non-writable** (invisible to `JSON.stringify`, `{ ...err }`,
    `Object.keys`), first declaration wins, an empty or non-string name declares
    nothing;
  - `targetedTableOf(error)` — the reading half, `string | null`.
  
  `isMissingTableError` now compares the phrase against the **declared** table at
  any node of the `cause` chain that carries one — the nearest declaration to the
  dialect phrase wins — and ignores the caller-supplied `readObject` from that node
  down. Without a declaration the comparison is the #13324 one, byte-for-byte. The
  callers stay as they are: `crm_order` is still what they pass, and they never
  learn a federated object's remote name.
  
  **Two consequences, both pinned.** A genuinely absent federated remote reads
  benign again. And because a declaration is evidence the caller did not have, an
  envelope whose phrase names a relation *other* than its declared table reads
  **not benign even through the one-argument published form** — the #13324 verdict,
  reached without the caller's help, in the direction the module docblock calls
  cheap (one error line, never silent data loss). The #13324 narrowing itself does
  not reopen: a different relation's error — a view over a dropped base, a join
  target, a `sys_*` table hit inside the same statement — stays loud with the
  declaration present, on every dialect fixture the existing pins carry.
  
  `@objectstack/driver-sql` adopts the channel in the same release; the pattern is
  one call at any future driver's envelope. `isSchemaAlreadyExistsError` is
  untouched.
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
- 4d5b4f8: feat(auth): walled deployment's declared owner is email-verified at operator-provisioned creation (#12751)
  
  On a **walled** deployment (`OS_TENANCY_POSTURE` in the wall-enforcing
  family), the account whose email equals the declared platform owner
  (`OS_PLATFORM_OWNER_EMAIL`) is stamped `emailVerified` **at creation** when
  it comes into existence through an **operator provisioning path** — extending
  the #11343 dev-boot seeded-admin precedent to production walled boots
  (maintainer ruling 2026-08-28, cloud#1677: 「运营方创建即视为已验证」; the
  trust anchor is the operator's env-var declaration plus the
  operator-executed creation, not a mailbox round-trip; SMTP stays required
  only for inviting others).
  
  **Which creation paths qualify** (the [#11739] audience taxonomy, not a
  second classification):
  
  - the **bootstrap carve-out** — the very first account on a fresh install
    (zero human users), the one self-serve creation a walled boot admits;
  - **admin create-user / bulk import** (`method: 'admin'`) — an act only an
    authenticated admin session can perform;
  - **SCIM** (`method: 'scim'`) — provisioning executed by the
    operator-registered directory.
  
  **Never**: non-bootstrap self-registration (including an
  invitation-admitted registration typing the owner address), provider-class
  JIT (the IdP asserts its own `emailVerified` at insert), any non-owner
  address, any unwalled posture, and a later email **update** to the owner
  address (the stamp is staged at the admission gate and consumed once by the
  `user.create` before-hook — a seam an update cannot traverse). Dev-boot
  behaviour (#11343) is unchanged.
  
  The `WALLED_OWNER_NO_VERIFICATION_PATH` boot warning now probes the owner
  account's state: a fresh walled boot with no transport and no federated
  sign-in is **silent** (the operator's own first-account creation arrives
  verified — the case this closes), while an owner account that already
  exists **unverified**, a populated store whose bootstrap window is spent,
  and an unanswerable probe keep warning. A settled deployment whose owner is
  verified stops re-warning on every boot.
  
  `@objectstack/types` gains `isEmailVerifiedUserRow` — the [#11343]
  fail-closed verified-representation allow-list, moved from
  `plugin-security`'s private copy so the elevation gate and the boot
  diagnostic read ONE resolution (`plugin-security` now consumes it; no
  behaviour change there).

### Patch Changes

- 101ad2c: fix(types): an aliased install (`"foo": "npm:bar@1"`) is now found by the host importer's ESM-only fallback
  
  `createHostImporter`'s #14041 fallback finder verifies the one directory it
  consults — `<hostRoot>/node_modules/<key>` — by matching that directory's
  `package.json` `name` against the declared package name. An aliased install
  fails that check by construction: `{ "dependencies": { "foo": "npm:bar@1" } }`
  puts a manifest named `bar` at `node_modules/foo`. The finder answered
  `absent`, and an ESM-only aliased package therefore kept the pre-#14041 INSTALL
  wording — a confidently-wrong remedy sending an operator to run `pnpm install`
  against an install that is already correct, on a declaration shape
  `packageNameFromSpecifier`'s own documentation blesses.
  
  The declaration is now parsed for the name it promises: `npm:bar@1`,
  `npm:@acme/x@^2` and the aliased `workspace:bar@*` name the package installed
  under the key, so that is the manifest name the finder expects there. An
  aliased ESM-only package is rescued exactly as a plain one is, and an aliased
  install publishing nothing loadable gets the message about the PACKAGE's own
  shape instead of the INSTALL message.
  
  ⚠️ The manifest-name check itself is NOT loosened — that check is what keeps
  the fallback strictly tighter than the CJS resolution it backs up (#4719's
  declaration gate, from the fallback side). What moved is the EXPECTATION, still
  authored by the host and still read out of the host's own `package.json`: an
  alias naming one package refuses a directory holding another, a non-aliased
  declaration is unchanged, and a value that is not a bare package name — a
  `workspace:` range, an alias carrying a subpath — yields no expectation to move
  to, so the key stays and today's refusal is kept. `link:` and `file:` name a
  LOCATION rather than a package, so no name is derivable from them at all; they
  keep the key expectation, and with it the conservative direction the finder had
  before.
- a81aa9d: fix(types): a DEMOTED `declaredCode` is withheld on a 5xx the producer did not declare (#12509, ADR-0112)
  
  **Wire change, for undeclared server faults only.** When a 5xx has its prose
  withheld, the producer's demoted `declaredCode` is now withheld with it —
  but only when the fallback-to-500 picked that code up from a producer that
  declared no HTTP answer. An author-declared code is untouched at every status.
  
  FROM (`origin/main`, measured through the real routes):
  
  ```
  POST /api/v1/packages/publish   → 500 {"error":{"code":"INTERNAL_ERROR",
      "message":"Internal server error","declaredCode":"SQLITE_ERROR"}}
  POST /api/v1/analytics/query    → 500 {"error":{"code":"INTERNAL_ERROR",
      "message":"Internal server error","httpStatus":500,"declaredCode":"42P01"}}
  ```
  
  TO:
  
  ```
  POST /api/v1/packages/publish   → 500 {"error":{"code":"INTERNAL_ERROR",
      "message":"Internal server error"}}
  POST /api/v1/analytics/query    → 500 {"error":{"code":"INTERNAL_ERROR",
      "message":"Internal server error","httpStatus":500}}
  ```
  
  UNCHANGED — the author-authored channel the ADR-0112 amendment wrote
  `declaredCode` for:
  
  ```
  { status: 503, code: 'ACME_LEDGER_OFFLINE' }
      → 503 {"error":{"code":"SERVICE_UNAVAILABLE",…,"declaredCode":"ACME_LEDGER_OFFLINE"}}
  ```
  
  `SQLITE_ERROR` vs `42P01` names the backend, which is one of the two
  disclosures the 5xx message withhold exists to prevent (the other,
  identifiers, was already covered). Maintainer ruling 2026-08-27, option D.
  
  **What a consumer must know.** A `declaredCode` on a 5xx now means the
  producer declared that fault itself, which is a stronger guarantee than the
  field carried before; nothing that was a *registered* code moves, and no 4xx
  moves. A producer that spells a code but declares no status loses that code
  on a 5xx — declare the status the refusal means and the spelling is kept.
  
  The distinction lives in ONE place, `serverFaultProvenance`
  (`packages/types/src/thrown-http-error.ts`), read by `demotedDeclaredCode` —
  the read every door already makes — so all five emitting exits inherit it and
  no registrar carries a variant. The prose axis of the same ruling (the
  dispatcher door adopting the structural withhold for every declared 5xx
  message) is #12281 and is deliberately not applied here.
- 56c093c: fix(driver-memory): enforce field-level `unique`, so a colliding write is refused instead of landing silently (#13197)
  
  `InMemoryDriver` enforced **no uniqueness at all**. `create` was a
  `table.push()` and `syncSchema` allocated an array, so a `unique: true` field
  was declared-and-not-enforced — the ADR-0078 / Prime-Directive-#10 shape the
  platform refuses everywhere else. A colliding write did not fail; it landed, and
  a read returned both rows.
  
  The motivating instance is the worst-shaped one. The engine's
  `createWithAutonumberResync` re-seeds the counter and re-issues a record number
  when the STORE rejects it as a duplicate, so on a store that rejected nothing
  the whole branch was unreachable: an autonumber allocated out of process
  duplicated an existing business identifier with **no error anywhere**. The
  remedy's location was already ruled in-tree at that method — «uniqueness
  enforcement in the driver, NOT a pre-issue existence probe here» — and this is
  that remedy. Nothing in the new code knows what an autonumber is; the defect was
  that the driver constrained nothing.
  
  **The refusal** carries the ADR-0112 envelope the SQL family answers a conflict
  with: `code: 'UNIQUE_VIOLATION'`, `status: 409`, no `[driver-memory]` prefix. So
  a suite that swaps this driver for SQLite sees one envelope — the parity
  `memory-filter-refusal-envelope.test.ts` already states for the filter family,
  now held for the constraint family. It is checked before the row is written, so
  a refused write leaves the table exactly as it found it, and `updateMany`
  prepares and checks the whole batch before mutating any of it.
  
  **The scoping is `driver-sql`'s, measured — not a simpler invention.** Read off
  `uniqueIndexesFromFields` (ADR-0120 D1/D3) and reproduced arm for arm:
  `unique: 'global'` is platform-wide; bare `true` and `'organization'` are
  per-organization (bare `true` is the POSITIONAL spelling of `'organization'` at
  FIELD level — reading it as `'global'` is the #4986 trap and would make two
  organizations' identical values collide on a constraint neither can see); both
  degrade to a single column when the object has no tenant column, and a `unique`
  declaration on the tenant column itself stays single-column. NULL values stay
  NULL-DISTINCT, exactly as under SQL `UNIQUE`. The D3 NULL-organization fold
  needs no `'__global__'` token here — that sentinel is a SQL-expression artefact,
  and a JavaScript key holds `null` directly.
  
  **Not** widened into: object-level declared `indexes[]` (composite uniques),
  primary keys, or row-level tenant isolation. This driver still refuses to boot
  multi-tenant (#6915) and that guard is untouched.
  
  `@objectstack/types` (`patch`): `isUniqueViolationError` now reads the
  platform's own registered `UNIQUE_VIOLATION` code on the `code` channel. Not
  cosmetic — a conflict that predicate does not recognise leaves the autonumber
  resync unable to re-seed, so the counter stays warm and every following insert
  collides too (#5495's PROBE3 storm), i.e. a silent duplicate traded for a
  non-converging insert loop. It is a tautology rather than a widened heuristic
  (the code already MEANS this condition), and no existing in-repo producer's
  classification changes: `@objectstack/rest`'s own response body is the only
  other site carrying that string, and it is downstream of the predicate.
  
  **Grade.** `minor` for the driver, not `patch`: a write that previously
  succeeded is now refused (`409`), which is an accept-set narrowing under the
  repo's launch-window convention for breaking changes, and the package also gains
  public exports (`UNIQUE_VIOLATION_CODE`, `uniqueConstraintsFromFields`,
  `tenantFieldOf`, `uniqueKeyOf`, `assertNoUniqueViolation`,
  `uniqueViolationError`). `patch` for `@objectstack/types`: no API added or
  removed and no in-repo verdict changes — the limb exists to serve the new
  producer. Fixtures that relied on duplicates landing on a declared-unique field
  must stop declaring `unique`, or stop writing the duplicate; the repo's own
  suites were measured and none did.
- bfe13c8: fix(types,cli): resolve host-declared packages through the `import` condition, and read the cluster registry instead of assuming it (#13330)
  
  `createHostImporter`'s declared leg resolved with `hostRequire.resolve(pkg)` — a
  **CommonJS** resolution, which answers the `require` condition. Every `tsup`
  dual build publishes `{ "import": "./dist/index.js", "require": "./dist/index.cjs" }`,
  so a package loaded through that leg evaluated as its **CommonJS** build while
  the callers (`packages/cli` is `"type": "module"`) held the **ESM** build of the
  same package. The process ended up with two instances of everything the loaded
  package shares with its caller, each with its own module-scope state.
  
  Measured consequence, on the shipped EE multi-node path (ADR-0018): `os serve`
  loaded `@objectstack/service-cluster-redis` through this leg, the driver's
  load-time `registerClusterDriver('redis', …)` ran against the CommonJS copy of
  `@objectstack/service-cluster`, and the ESM `Runtime` read the ESM copy and
  found nothing — `OS_CLUSTER_DRIVER=redis` died at `defineCluster()` with
  `Cluster driver "redis" is not registered`, about a package that was installed,
  declared and resolvable. Any module-scope registry crossing this seam had the
  same defect; the cluster driver is the instance that shipped.
  
  **The seam.** The declared leg now imports the entry the `import` condition
  names. The host anchor is untouched — the CJS resolver still answers *where*
  the package is, because no flagless Node API resolves a bare specifier against
  an arbitrary parent; only the *condition* is re-decided, by reading that
  package's own `exports` map. Deliberately narrow at the **resolution** level —
  no load that works today resolves differently unless the package itself
  publishes a valid, existing import-condition target: a package with no
  `exports` map is untouched (CJS resolution already returned `main`), a package
  publishing no import-condition target is untouched, and anything unreadable or
  absent on disk falls back to the CJS-resolved path. That narrowness does not
  extend to **evaluation**: a dual-published package whose `import` build exists
  but throws while its `require` build works used to mask that break by silently
  loading the CJS build, and now surfaces it — arguably the correct reading of a
  broken published build, but a behaviour change, not a no-op.
  
  **The reading.** A residual split is still possible above the seam — two
  *physical* copies of one package are two instances in any module system, and no
  resolver condition merges them — so `os serve` no longer assumes the driver
  registered. `@objectstack/service-cluster` exports `listClusterDrivers()`, the
  registry `defineCluster()` itself consults, and `serve` queries it after the
  load. The silent `catch` is gone: a driver that loaded but stayed invisible, one
  that could not be resolved, and one that resolved and then crashed now read as
  three different diagnoses instead of arriving as `not registered` one line
  later. An app on an older `@objectstack/service-cluster` has no accessor to
  call; that case is silent — `serve` declines to claim either answer rather
  than printing one.
  
  No behaviour downstream of the diagnosis changed: an absent driver still reaches
  `defineCluster()`'s documented error (`cluster.mdx` §8.1) rather than silently
  downgrading to the in-memory cluster, and the only documented downgrade here —
  a multi-node gate denial — is untouched.
- 22e5236: fix(types,runtime): log every 5xx at `error` level instead of answering it silently (#14310)
  
  A 500 that leaves no server-side line is diagnosed from the browser or not at
  all. Measured on `main`, through the real plugin and the real route handlers: a
  plain `Error` thrown out of a dispatcher route answered `500 INTERNAL_ERROR`
  with **zero** log records at any level — the only evidence was the client's
  console and the response body. That is AGENTS.md "Route & surface ownership §3
  — absence must be loud" inverted, and it is why a `/api/v1/packages` regression
  stayed invisible for a week.
  
  The reporting that already existed was not a substitute, for two independent
  reasons:
  
  - `ErrorReporter.captureException` defaults to `NoopErrorReporter`. A dev
    server — the surface an operator actually watches — wires no APM, so the
    capture was a no-op every time. A log line is the operator's floor; APM is
    opt-in telemetry on top of it.
  - It is fed by `res.__obsRecordedError`, which only the THROWN exit sets. A
    route that catches its own fault and RETURNS a 5xx envelope — how every
    `/packages` handler answers, via `deps.errorFromThrown` — recorded nothing,
    so even a wired reporter never saw those.
  
  **The rule now has one definition.** `logServerFault` (new, in
  `@objectstack/types`) emits exactly one `error`-level record carrying method,
  path, request id, the message and — where the door still holds the throw — the
  stack. It shares a home with `resolveThrownHttpError` for the same reason that
  rule was moved there in #8016: a rule two doors must agree on cannot live
  inside one of them, because `@objectstack/runtime` depends on
  `@objectstack/rest` and an import could only ever point one way.
  
  Wired at each transport's single exit, so a fault costs one line and never two:
  
  - `sendError` — the one writer for every nested-envelope error in the repo. The
    REST direct-mount registrars (the `/api/v1/packages` door that mounts first
    in production) become loud through it with no per-door call, so a door added
    later cannot forget one.
  - The dispatcher's thrown exit (`errorResponseBase`), its returned exit
    (`sendResultBase`) and the AI-route mount that writes its own result.
  
  `packages/rest`'s `/data` doors were already loud via `logUnexpectedRouteError`
  and are untouched.
  
  `error` level is load-bearing: the CLI's default is `warn` and `error` (40)
  outranks `warn` (30), so the record clears `--log-level`'s default without
  bypassing the level system. `--log-level silent` still silences it, which is a
  deliberate instruction rather than the default this fixes.
  
  **4xx stays quiet**, decided once inside the helper rather than at each call
  site — client mistakes are already explained by the response, and logging them
  is how a `?state=draft` probe once printed 45 stack traces in one browsing
  session. The wire body is byte-identical at every door: this adds a side
  effect, never a field.
  
  ⚠️ Behaviour change worth knowing before upgrading: a deployment that answers
  a *declared* 5xx on a polled route — `501 NOT_IMPLEMENTED` from an uninstalled
  optional service, say — now prints one `error` line per request where it
  previously printed none. The band is the one the issue specifies ("4xx may stay
  quiet; 5xx never"); narrowing it for declared capability-absence would be a
  separate contract decision.
- 2cf5a96: An organization no longer stops accepting members at 100 — membership is not a
  limited axis, and the ceiling nobody chose is now stated explicitly
  
  A customer adding users was refused with `Organization membership limit
  reached`. Nothing in this codebase set that ceiling: better-auth's organization
  plugin substitutes a vendor default of **100** for an absent `membershipLimit`
  (`count >= (membershipLimit || 100)` in `routes/crud-members`), and
  `auth-manager` passed `organizationLimit` — how many organizations one user may
  CREATE — while never passing `membershipLimit`, which is a different question.
  
  The two read almost identically in a config block and mean nothing alike, which
  is why the gap survived: the option that WAS set looked like the option that
  was not. In the field the refusal is worse than merely wrong — it arrives while
  an operator is looking at licences and seat counts, and reads as an entitlement
  problem on an axis that carries no entitlement at all. Seats are metered on AI
  usage; plain membership has never been billed.
  
  - `membershipLimit` is now passed explicitly, defaulting to unbounded.
  - `OS_ORG_MEMBERSHIP_LIMIT` is the opt-in for a deployment that DOES want a
    ceiling (a pilot, a trial tenant). Unusable values (empty, non-numeric,
    zero, negative) read as unset rather than as a cap — a typo must not be the
    thing that locks an organization, which is exactly the failure mode being
    fixed.
  - The decision lives in `resolveMembershipLimitOption()` rather than inside the
    plugin-construction expression, so it is testable: the unset case, the
    explicit ceiling, the unusable-value direction, and — deliberately — that the
    chosen value clears the vendor's 100 by a wide margin. If a future
    better-auth changes that default, the test says so instead of leaving an
    unexplained constant behind.
  
  The unbounded value is `Number.MAX_SAFE_INTEGER`, not `Infinity`: the option is
  compared numerically but also travels through option plumbing that may assume a
  finite value, and nine quadrillion members is unlimited by any measure that
  reaches a real deployment.
- Updated dependencies [809d417]
- Updated dependencies [387e231]
- Updated dependencies [f794e4e]
- Updated dependencies [cae2169]
- Updated dependencies [b812a54]
- Updated dependencies [2d4fa75]
- Updated dependencies [0e4e51b]
- Updated dependencies [e84bbf6]
- Updated dependencies [effae80]
- Updated dependencies [d62f990]
- Updated dependencies [c45d8e6]
- Updated dependencies [2e3e8c7]
- Updated dependencies [e621291]
- Updated dependencies [40a93b5]
- Updated dependencies [d5b330d]
- Updated dependencies [dda969c]
- Updated dependencies [1f45690]
- Updated dependencies [277948f]
- Updated dependencies [8bdd955]
- Updated dependencies [f3bbbef]
- Updated dependencies [4f24e9d]
- Updated dependencies [474242f]
- Updated dependencies [63cd487]
- Updated dependencies [bd4aa4e]
- Updated dependencies [803eaab]
- Updated dependencies [f8e8f03]
- Updated dependencies [eae824e]
- Updated dependencies [f6fa22c]
- Updated dependencies [8a483b3]
- Updated dependencies [97bcd99]
- Updated dependencies [df59de0]
- Updated dependencies [96e25a8]
- Updated dependencies [f75a38a]
- Updated dependencies [7a25e7d]
- Updated dependencies [1fa05a6]
- Updated dependencies [c85a265]
- Updated dependencies [dcb10a5]
- Updated dependencies [773a999]
- Updated dependencies [35dffea]
- Updated dependencies [776a098]
- Updated dependencies [5060877]
- Updated dependencies [4f6325d]
- Updated dependencies [52954c0]
- Updated dependencies [2aa8456]
- Updated dependencies [93809a3]
- Updated dependencies [7c0d0c3]
- Updated dependencies [daae7aa]
- Updated dependencies [8dc22d6]
- Updated dependencies [279431e]
- Updated dependencies [948dd6b]
- Updated dependencies [3b4c56c]
- Updated dependencies [ae8edd2]
- Updated dependencies [e25403c]
- Updated dependencies [64baa68]
- Updated dependencies [9fa70d7]
- Updated dependencies [09db64a]
- Updated dependencies [92916e7]
- Updated dependencies [a84f3ea]
- Updated dependencies [f2eaae8]
- Updated dependencies [c09451b]
- Updated dependencies [ba64877]
- Updated dependencies [7345308]
- Updated dependencies [79b6a22]
- Updated dependencies [30d96ab]
- Updated dependencies [f658793]
- Updated dependencies [c95ad19]
- Updated dependencies [e58ea8b]
- Updated dependencies [4a17645]
- Updated dependencies [3795c5f]
- Updated dependencies [8ab926b]
- Updated dependencies [7317cf2]
- Updated dependencies [e25e839]
- Updated dependencies [5997207]
- Updated dependencies [8b13cc8]
- Updated dependencies [4a4a35d]
- Updated dependencies [86e765a]
- Updated dependencies [1d7e76a]
- Updated dependencies [53dc739]
- Updated dependencies [fd289be]
- Updated dependencies [03bf7b1]
- Updated dependencies [f90e820]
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
- Updated dependencies [901355c]
- Updated dependencies [34ce8e7]
- Updated dependencies [33681ea]
- Updated dependencies [4635f3e]
- Updated dependencies [ee3595c]
- Updated dependencies [b2eab95]
- Updated dependencies [93940d4]
- Updated dependencies [3a04b01]
- Updated dependencies [45b9051]
- Updated dependencies [b9e9227]
- Updated dependencies [d395692]
- Updated dependencies [5894d30]
- Updated dependencies [a3765f6]
- Updated dependencies [e22158f]
- Updated dependencies [7404925]
- Updated dependencies [0c2334f]
- Updated dependencies [778c59f]
- Updated dependencies [d2619fd]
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
- Updated dependencies [0fb8760]
- Updated dependencies [e5ce2ed]
- Updated dependencies [be21955]
- Updated dependencies [bc56e18]
- Updated dependencies [be21955]
- Updated dependencies [a9ee989]
- Updated dependencies [4d0d944]
- Updated dependencies [15d58db]
- Updated dependencies [d63b014]
- Updated dependencies [9abe4e4]
- Updated dependencies [2cc7122]
- Updated dependencies [50d6c92]
- Updated dependencies [9e0ba21]
- Updated dependencies [311433f]
- Updated dependencies [3e5ad08]
- Updated dependencies [9abe4e4]
- Updated dependencies [b7131f3]
- Updated dependencies [e5812fa]
- Updated dependencies [7085f90]
- Updated dependencies [dee4dd4]
- Updated dependencies [ce7e497]
- Updated dependencies [51ecb2f]
- Updated dependencies [9086761]
- Updated dependencies [42a117b]
- Updated dependencies [1401ae7]
- Updated dependencies [4297fe7]
- Updated dependencies [e398863]
- Updated dependencies [d16df74]
- Updated dependencies [f11fc61]
- Updated dependencies [e808890]
- Updated dependencies [8f79379]
- Updated dependencies [e6ca40e]
- Updated dependencies [0c77ea4]
- Updated dependencies [52954c0]
- Updated dependencies [89eb997]
- Updated dependencies [aa5994e]
- Updated dependencies [be93457]
- Updated dependencies [a65db76]
- Updated dependencies [15eb2c9]
- Updated dependencies [5691b07]
- Updated dependencies [2a6122b]
- Updated dependencies [225e769]
- Updated dependencies [8af88dd]
- Updated dependencies [fb5fbb8]
- Updated dependencies [d7b3963]
- Updated dependencies [b72db01]
- Updated dependencies [dce5cd4]
- Updated dependencies [177ebdc]
- Updated dependencies [8d237b4]
- Updated dependencies [2d2e6f0]
- Updated dependencies [2d8dd8d]
- Updated dependencies [22d573e]
- Updated dependencies [b5a2398]
- Updated dependencies [348860c]
- Updated dependencies [5383fa6]
- Updated dependencies [5b3ff63]
- Updated dependencies [1a6a19c]
- Updated dependencies [527e050]
- Updated dependencies [dd33bf9]
- Updated dependencies [4cb2a90]
- Updated dependencies [74a7804]
- Updated dependencies [53d3689]
- Updated dependencies [b3a63d3]
- Updated dependencies [033a34c]
- Updated dependencies [4d25d22]
- Updated dependencies [1ffee51]
- Updated dependencies [5ae4303]
- Updated dependencies [ece4dad]
- Updated dependencies [e9b377e]
- Updated dependencies [146f448]
- Updated dependencies [735f5c7]
- Updated dependencies [a7e18de]
- Updated dependencies [366f895]
- Updated dependencies [dc75ba8]
- Updated dependencies [cce0aa9]
- Updated dependencies [e764507]
- Updated dependencies [cff17af]
- Updated dependencies [39404f3]
- Updated dependencies [ca1965f]
- Updated dependencies [8619f95]
- Updated dependencies [b706af9]
- Updated dependencies [fc9ba76]
- Updated dependencies [0f94cc7]
- Updated dependencies [a11c1a5]
- Updated dependencies [71f9cd1]
- Updated dependencies [ee17d86]
- Updated dependencies [cdbd920]
- Updated dependencies [18c432e]
- Updated dependencies [3c418c4]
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
- Updated dependencies [d028b37]
- Updated dependencies [122ef38]
- Updated dependencies [4a37870]
- Updated dependencies [428f9b2]
- Updated dependencies [aa7ff56]
- Updated dependencies [c41b42e]
- Updated dependencies [c4db311]
- Updated dependencies [750fff5]
- Updated dependencies [c19035e]
- Updated dependencies [ececf7a]
- Updated dependencies [d173125]
- Updated dependencies [8eeca27]
- Updated dependencies [8425c17]
- Updated dependencies [a5ef1d8]
- Updated dependencies [772d5de]
- Updated dependencies [ce80ec2]
- Updated dependencies [b372318]
- Updated dependencies [97a2263]
- Updated dependencies [29d0676]
- Updated dependencies [0169d49]
- Updated dependencies [6bd3231]
- Updated dependencies [d2b5ba8]
- Updated dependencies [b799ac5]
- Updated dependencies [8f74307]
- Updated dependencies [d23dc08]
- Updated dependencies [644ad50]
- Updated dependencies [0da7cd2]
- Updated dependencies [28a5c3e]
- Updated dependencies [4bc18e5]
  - @objectstack/spec@17.3.0

## 17.2.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [6936d07]
- Updated dependencies [59eb04d]
- Updated dependencies [9f05b7d]
- Updated dependencies [7d2d112]
- Updated dependencies [5fa0d72]
- Updated dependencies [02b3b07]
- Updated dependencies [914c413]
- Updated dependencies [55809a0]
- Updated dependencies [52db1d1]
- Updated dependencies [5649efb]
- Updated dependencies [2306a76]
- Updated dependencies [e5ea701]
- Updated dependencies [a40dcc1]
- Updated dependencies [def0d3e]
- Updated dependencies [8d0bb79]
- Updated dependencies [5acb58d]
- Updated dependencies [2e3cf95]
- Updated dependencies [4c93387]
- Updated dependencies [a037f7c]
- Updated dependencies [3ee8ddf]
- Updated dependencies [16cef97]
- Updated dependencies [a79bd35]
- Updated dependencies [6ceaa4b]
- Updated dependencies [15ea214]
- Updated dependencies [de19489]
- Updated dependencies [c684d00]
- Updated dependencies [923c424]
- Updated dependencies [1ec36b7]
- Updated dependencies [5f2e54c]
- Updated dependencies [189373b]
- Updated dependencies [35ad101]
- Updated dependencies [ceb33a9]
- Updated dependencies [73d9795]
- Updated dependencies [8012960]
- Updated dependencies [f34f56b]
- Updated dependencies [f399618]
- Updated dependencies [75e9301]
- Updated dependencies [2810695]
  - @objectstack/spec@17.2.0

## 17.1.0

### Minor Changes

- 2f65b1b: `error.code` is a closed vocabulary at every door (#9106, maintainer ruling
  2026-08-16): the runtime dispatcher's thrown-error exits
  (`HttpDispatcher.errorFromThrown`, `dispatcher-plugin`'s `errorResponseBase`,
  `endpoint-executor`'s `endpointErrorAnswer` — the actions door among them) now
  serve the narrowed `code` the shared resolver (`resolveThrownHttpError`,
  `@objectstack/types`) has always computed, exactly as the REST door has since
  #8016. A thrown code that is not a member of `StandardErrorCode ∪
  ERROR_CODE_LEDGER` no longer reaches `error.code`.
  
  It is not dropped: `ApiErrorSchema` declares a new optional `declaredCode`
  field — the open, author-authored channel — and the demoted spelling rides
  there. Presence means demotion: the field is absent whenever the producer's
  code is a vocabulary member (it is already in `error.code`) or the producer
  declared none. The #7867 sandbox passthrough capability is preserved — a
  metadata app's own thrown `.code` still crosses the QuickJS boundary and still
  reaches the wire.
  
  For a metadata app that throws its own code (e.g.
  `Object.assign(new Error('pick another'), { code: 'DUPLICATE' })` in an action
  body) and reads it back from an actions-door failure:
  
  - FROM: `error.code === 'DUPLICATE'`
  - TO: `error.code` is the closed member the status derives (e.g.
    `VALIDATION_ERROR` on a 400) and `error.declaredCode === 'DUPLICATE'`.
    One-line fix: branch on `error.declaredCode` for app-specific spellings;
    branch on `error.code` for platform conditions.
  
  Platform producers are unaffected: every registered code reaches `error.code`
  verbatim, as before (post-#8846 the dispatcher-vocabulary gate holds that set
  registered). Measured before landing (the ruling's binding precondition): no
  existing consumer of the actions door branches on author-authored strings in
  `error.code`.
  
  `@objectstack/types` adds `demotedDeclaredCode(thrown)` — the one definition of
  "which spelling a boundary surfaces beside the closed `code`".
- 79c46da: feat(contract): a hook refusal can mark its message user-facing — `userMessage`, the producer-side opt-in channel (#9934, producer half of objectui#5210)
  
  <!-- adr-0087: not-required (no-migration-prescription) Purely additive: one
  new OPTIONAL field on the two error-envelope schemas, a new shared reader in
  @objectstack/types, and passthrough plumbing at the boundaries. Nothing
  authorable is renamed, retired, aliased or tombstoned, so there is no
  conversion to register. Unmarked errors produce byte-identical wire bodies. -->
  
  The console form deliberately discards the server `message` on 403 and
  substitutes a generic string — the recorded #3821 fix for platform diagnostics
  leaking to end users. That substitution also suppressed every deliberate,
  localized refusal an application hook author wrote (11 real hook guards in the
  objectui#5210 report), and incentivized misusing 400 for permission refusals.
  The maintainer-accepted ruling (2026-08-19, option 1): give the AUTHOR a
  producer-side way to mark a refusal message user-facing, once, at the contract
  level — status-agnostic, with #3821 preserved by construction for everything
  unmarked.
  
  **The marking**: set `userMessage` (non-empty string) on the thrown error at
  throw time. It is a text-carrying field, not a boolean beside `message` — the
  mark and the marked text are one value, so no boundary that rewraps or
  substitutes `message` can promote platform prose into the marked channel, and
  platform/driver code never sets it.
  
  - `@objectstack/spec`: `ApiErrorSchema.userMessage` and
    `EnhancedApiErrorSchema.userMessage` (optional, additive).
  - `@objectstack/types`: `declaredUserMessage(error)` — the ONE "is this
    marked?" read (non-empty string, nothing invented) — and
    `ThrownHttpError.userMessage` on `resolveThrownHttpError`.
  - `@objectstack/rest`: `mapDataError` / `resolveErrorResponse` ride a declared
    marking onto whatever envelope classification chose (flat body top-level
    `userMessage`, truncated at the same #5423 bound as the 4xx message).
  - `@objectstack/runtime`: the QuickJS side-channel carries `userMessage`
    across the sandbox boundary (both directions, joining `code`/`fields`/
    `status`), and the dispatcher door emits it as a declared sibling in the
    nested envelope.
  - `@objectstack/client`: the SDK attaches `err.userMessage` from both wire
    dialects, so a UI renders it verbatim when present and keeps its generic
    substitution when absent.
  
  The consumer half — the console form rendering a marked message instead of the
  generic `form.noPermissionToSave` — is objectui#5210.

### Patch Changes

- 2d0af57: fix(tests): give two default-vitest-timeout cases real margin instead of a bare default (#9311)
  
  Two cases only passed `pnpm test` when they were not competing for CPU — the
  same defect class as the already-closed precedents #3662, #4186, #4485,
  #5421, #6329: a test running under vitest's **default** `testTimeout` /
  `hookTimeout` with no margin for anything heavier than an idle box.
  
  **`packages/types/src/node.test.ts`** — `"falls back to the importing
  package's own resolution when the host does not declare"` is the only case
  in the file that performs a real dynamic `import()` of `@objectstack/spec` (a
  multi-megabyte package); every sibling in the same `describe` block resolves
  a small on-disk fixture or fails fast, all under 10ms. Measured on this box:
  ~0.9-1.1s unloaded, already observed failing at 5061ms against the 5000ms
  default under nothing heavier than `turbo run test --concurrency=2` (#9311's
  own isolation runs). Gave that one case an explicit 30s `testTimeout` — the
  same order of magnitude the repo already uses for subprocess/real-load cases
  (`#3662` precedent) — and left every sub-10ms sibling alone.
  
  **`packages/qa/dogfood/test/semantic-roles.dogfood.test.ts`** — its
  `beforeAll` boots the full showcase stack (ObjectQL + ~45 plugins) through
  `@objectstack/verify`'s `bootStack`, which does not fit vitest's 10s
  `hookTimeout` default with any margin at all: observed failing at 10027ms
  against the 10000ms budget, and this file's own isolated run measured 18.3s
  (vitest `Duration`) / 19.5s wall clock for the whole file even with the box
  otherwise idle. Gave the hook an explicit 180s timeout, matching this
  package's own existing house pattern for the identical
  `bootStack(showcaseStack, …)` call
  (`admin-identity-audit-trail.dogfood.test.ts`'s `beforeAll(…, 180_000)`)
  rather than inventing a new number for the same operation.
  
  **No behaviour change** — both suites already pass; this only gives the two
  timeout-sensitive cases room to finish on a loaded box. The repo's full test
  suite is confirmed green at low concurrency (#9311), so this is margin
  repair, not a product fix. `turbo.json`'s default concurrency is out of scope
  for this change (a maintainer-level default, per #9311's own filing).
- 27a567d: fix(types): teach the internal-leak predicate MySQL's three error templates (#8739)
  
  `looksLikeInternalErrorLeak` decides whether a message is a driver dump that
  must not reach an API client. It is applied at three HTTP boundaries
  (`@objectstack/rest`'s `mapDataError`, `@objectstack/runtime`'s
  dispatcher-plugin and endpoint-executor, the hono adapter) and by
  `@objectstack/objectql`'s log redactor. Its dialect list covered the SQLite
  family and Postgres; on a MySQL deployment it returned `false` for every one of
  these conditions — **silent, not clearing**.
  
  Under the maintainer's 2026-08-15 ruling on #8739, **MySQL is a supported
  deployment target**, not merely a tested dialect — the answer already implied by
  what is published (`OS_DATABASE_DRIVER=mysql` as a documented deployment knob,
  `MysqlConfig` as authorable datasource config, per-field MySQL DDL in
  `types.mdx`) and by a required CI check that stands up a live `mysql:8.0`. A
  supported target's driver text reaches those boundaries in production, so its
  templates belong in the list.
  
  **Now recognised** — one per condition the other two dialects were already
  covered for, each anchored on MySQL's own errmsg template rather than on a bare
  substring:
  
  - `Table 'app.t' doesn't exist` (ER_NO_SUCH_TABLE 1146). MySQL's contracted
    spelling quotes `db.table` as one identifier, so the Postgres
    `relation "t" does not exist` limb could never reach it.
  - `Unknown column 'c' in 'field list'` (ER_BAD_FIELD_ERROR 1054). Both quoted
    parts are required; the second is MySQL's clause name (`field list`,
    `where clause`, `order clause`, `on clause`), and it is what distinguishes the
    driver's template from a sentence that merely calls a column unknown.
  - `Duplicate entry 'x' for key 'i'` (ER_DUP_ENTRY 1062). The `for key` tail plus
    a quoted index is the anchor. This is the one MySQL template whose text embeds
    a **caller's value** rather than an identifier — SQLite's
    `UNIQUE constraint failed: t.c` and Postgres' `violates unique constraint "…"`
    both name only an index — which is why closing this gap was worth a behaviour
    change rather than another comment.
  
  **Deliberately still NOT recognised**, so the boundary of the change is on the
  record rather than inferred:
  
  - **MySQL's ACL family** — `Access denied for user 'u'@'h' to database 'd'`
    (1044), `SELECT command denied to user … for table 't'` (1142) — the
    counterpart of the Postgres `permission denied for table` limb. Nothing in
    this repo has raised one off a live server, and the standing rule in this
    neighbourhood (`unique-violation.ts`) is that a dialect's spelling is added
    once it has been MEASURED off a thrown error, never from a reading of the
    manual. `Access denied` also collides with this platform's own security prose
    (`[Security] Access denied: …`), so a guessed pattern here would over-match —
    and over-matching suppresses diagnostics an operator needs.
  - **MSSQL and Oracle** — `Invalid object name 'sys_metadata'.`,
    `ORA-00942: table or view does not exist` still return `false`.
  - **Prose that shares the keywords without the driver's anchoring** — an import
    summary saying `duplicate entry in the uploaded file`, a mapping message
    saying `Unknown column in the uploaded CSV header`, `The table you selected
    does not exist`. Pinned as negative cases, because a phrasing list that says
    "leak" too often replaces real answers with `Internal server error`.
  
  **The `false`-means-UNCOVERED rule survives the change and keeps a live
  subject.** A `false` here has never meant the text is safe, only that the
  predicate never learned that dialect — the reading a reviewer on PR #8737 got
  wrong while sizing a disclosure residual, which is what produced this card. The
  four `toBe(false)` pins PR #8824 planted as a tripwire for this exact moment
  went red as designed and are rewritten, not deleted: the same three measured
  messages now assert `true`, so a future change that silently drops MySQL
  coverage fails there, and a second block keeps the original `false`-means-
  uncovered shape pointed at MSSQL and Oracle. `declaresServerFault` remains the
  phrasing-independent answer.
  
  **No status mapping moves.** `@objectstack/rest` answers the 409 conflict
  question with `isUniqueViolationError`, above and independently of this
  predicate (#6250), so a MySQL duplicate-entry error is still `409
  UNIQUE_VIOLATION` and a MySQL unknown-column error is still `400 INVALID_FIELD`
  — both decided before the leak branch is reached. The log redactor is unchanged
  too: a bare MySQL diagnostic carries no knex ` - ` separator, so there is no
  statement to cut. Measured across the predicate's full consumer set — types,
  objectql, rest, runtime, metadata-protocol, hono, service-package,
  service-analytics — the only verdicts that moved are the two that measure this
  predicate directly.
  
  No live MySQL deployment leaking through these boundaries was measured; this
  closes a gap in what the boundary recognises, and the card is explicit that no
  leak was demonstrated.
- bbbfcfc: fix(types): `isUniqueViolationError` stops claiming the sentences that say a unique constraint is ABSENT (#8590)
  
  The shared predicate's message limb was a bare `unique constraint`, and a word
  pair is not a condition. Every dialect that can say "this row violated a unique
  constraint" can also say "there is no unique constraint here", and the same two
  words sit adjacent in both — so the predicate answered **true** for errors
  meaning the exact opposite of what it detects. `rest-server.ts` maps that
  verdict to `409 UNIQUE_VIOLATION`, which tells a client to change a value when
  nothing was ever compared, on a status an SDK will not retry.
  
  **Measured on live servers for this fix, all three supported dialect families**
  — SQLite via better-sqlite3, PostgreSQL 16.13 via `pg` 8.22.0, MariaDB 10.11.14
  via `mysql2` 3.23.1, all through knex 3.3.0 — driving each dialect through both
  conditions plus the NOT NULL / FOREIGN KEY near misses:
  
  ```
  sqlite   ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE constraint
             -> was true, WRONG (the reported defect, #8590)
  postgres there is no unique constraint matching given keys for referenced table "t"
             -> was true, WRONG (42830 — found by this fix's dialect sweep)
  postgres there is no unique or exclusion constraint matching the ON CONFLICT specification
             -> false (the pair is not adjacent here)
  mysql    the condition cannot arise: knex compiles to ON DUPLICATE KEY UPDATE,
           which carries no conflict target (confirmed against a live server)
  ```
  
  **Postgres was not clean either, and that chose the fix.** #8590 was filed
  reading the collision as SQLite-only, with Postgres escaping "by luck of word
  order". The sweep raised **42830** — a `FOREIGN KEY` referencing a non-unique
  column — where Postgres puts `unique constraint` adjacent in its own absence
  sentence. The card offered two candidate fixes; only one survives 42830. A
  negative lookahead on SQLite's missing-index sentence is a blocklist that can
  only enumerate absence sentences somebody already tripped over, and it answers
  `true` on 42830. So the limb now requires a **violation phrasing** —
  `unique constraint failed` (SQLite) or `violates unique constraint` (Postgres) —
  which restores the module's own stated default, *unrecognised is `false`*, to
  the message channel.
  
  **Both spellings the retired limb covered are preserved exactly**, which was the
  constraint on the fix: the limb was inherited verbatim from the REST branch
  #6250 replaced and covered SQLite's `UNIQUE constraint failed: t.c` *and*
  Postgres' `... violates unique constraint "..."`. The `unique violation`,
  `duplicate key` and `duplicate entry` limbs are untouched, as are the `code` and
  `errno` channels — MySQL's `Duplicate entry` path never went through the
  narrowed limb at all.
  
  **No user-visible behaviour changes today; this closes a latent inversion.** The
  one site compiling a caller-supplied conflict target (`SqlDriver.upsert`)
  recognises the unbacked target *first* in its catch and throws a refusal
  declaring `status: 400`, and `mapDataError` reads `declaredHttpStatus` before it
  reaches the unique-violation branch — so the 409 was gated off the wire by
  ordering, not by the verdict. That ordering was the only thing standing between
  this and a wrong status, which is why the verdict is now pinned rather than left
  to it. A repo-wide scan of every string literal whose verdict moves found no
  consumer relying on the old answer: all of them are prose, a different
  predicate's vocabulary (`looksLikeInternalErrorLeak` keeps its own list), or
  fixtures asserted through the status-passthrough path.
  
  `unbacked-conflict-target.test.ts`'s pin — written by #8567 to point at itself
  rather than go quietly green — is **inverted, not deleted**, and
  `unique-violation-absence-sentences.test.ts` pins the absence sentences per
  dialect in both directions, including the code channel, so re-reading `code`
  cannot undo the message-side fix from the other side.
- Updated dependencies [56656aa]
- Updated dependencies [07e630e]
- Updated dependencies [2f65b1b]
- Updated dependencies [720ee95]
- Updated dependencies [f287435]
- Updated dependencies [9aa8890]
- Updated dependencies [7c9c1dd]
- Updated dependencies [75b7c24]
- Updated dependencies [d5552ca]
- Updated dependencies [d9813a9]
- Updated dependencies [8640fb2]
- Updated dependencies [2420641]
- Updated dependencies [2ad91c3]
- Updated dependencies [f57fb38]
- Updated dependencies [00777a0]
- Updated dependencies [d491625]
- Updated dependencies [420804d]
- Updated dependencies [716ac9b]
- Updated dependencies [62b1427]
- Updated dependencies [7ea1372]
- Updated dependencies [23abe27]
- Updated dependencies [985a9cd]
- Updated dependencies [a8189ae]
- Updated dependencies [26e70fb]
- Updated dependencies [42b05af]
- Updated dependencies [2b292ce]
- Updated dependencies [abcf853]
- Updated dependencies [8b9eba5]
- Updated dependencies [d575779]
- Updated dependencies [94f7ef8]
- Updated dependencies [c5ac5e4]
- Updated dependencies [a777944]
- Updated dependencies [dd88e1c]
- Updated dependencies [856527c]
- Updated dependencies [870f710]
- Updated dependencies [79c46da]
- Updated dependencies [7ff3975]
- Updated dependencies [29d055b]
- Updated dependencies [65589d6]
- Updated dependencies [2c86fe3]
- Updated dependencies [e196c6a]
- Updated dependencies [4ab7523]
- Updated dependencies [19539b4]
- Updated dependencies [11b779e]
- Updated dependencies [739fe5b]
- Updated dependencies [4bfe1a5]
- Updated dependencies [2065e31]
- Updated dependencies [b69d0f5]
- Updated dependencies [4d47afe]
- Updated dependencies [e4e5c6e]
- Updated dependencies [9a56784]
- Updated dependencies [d00d2f6]
- Updated dependencies [df0c12d]
- Updated dependencies [d31785f]
- Updated dependencies [c308a4f]
- Updated dependencies [e2899f6]
- Updated dependencies [3851f87]
- Updated dependencies [2a29caa]
- Updated dependencies [09a6eee]
- Updated dependencies [1a7f907]
- Updated dependencies [cd455c8]
- Updated dependencies [30d3752]
- Updated dependencies [c80e7ae]
- Updated dependencies [09a9a8a]
- Updated dependencies [07026cf]
- Updated dependencies [5d4f3d5]
- Updated dependencies [4d80e8b]
- Updated dependencies [30b1c63]
- Updated dependencies [079b457]
- Updated dependencies [e43b211]
- Updated dependencies [890b38f]
- Updated dependencies [8bee54b]
- Updated dependencies [7a537ce]
- Updated dependencies [593c4bf]
- Updated dependencies [ff08691]
- Updated dependencies [60e0f90]
- Updated dependencies [90c5285]
- Updated dependencies [7901b2d]
- Updated dependencies [56bca91]
- Updated dependencies [79394d7]
- Updated dependencies [730fd9a]
- Updated dependencies [44bc51d]
- Updated dependencies [73cfddf]
- Updated dependencies [d634e66]
  - @objectstack/spec@17.1.0

## 17.0.0

### Minor Changes

- 879ea13: ADR-0105 Phase 0 + Phase 1: group tenancy posture; organization scope as a
  first-class authorization dimension.

  > This release carries BREAKING spec removals (see "Enforce-or-remove" below)
  > but is recorded as `minor`: every publishable package is in the Changesets
  > lockstep group, so one `major` would promote the whole monorepo. Breaking
  > changes ship as `minor` during the launch window — the migration notes below
  > are what reach consumers in `CHANGELOG.md`.

  ## Tenancy is now a spectrum (D1)

  `single | group | isolated`, resolved by the `tenancy` service and selected with
  the new `OS_TENANCY_POSTURE` env var. Existing deployments are unchanged:
  `OS_TENANCY_POSTURE` unset derives the posture from `OS_MULTI_ORG_ENABLED`
  (`true` ⇒ `isolated`, else `single`). An unrecognized value throws at boot
  rather than silently landing in a posture with no organization wall.

  - `single` — no wall (unchanged).
  - `group` — **new.** Organizations are membership boundaries over one shared
    dataset; Layer 0 becomes `organization_id IN accessible_org_ids` (union / MOAC
    semantics). Enforced by the OPEN engine.
  - `isolated` — today's `multi`, renamed. Behavior, enterprise `org-scoping`
    probe and degraded-boot handling all unchanged.

  ## Organization scope is a first-class context field (D2)

  `ExecutionContext.accessible_org_ids` — every organization the caller holds a
  currently-valid membership in (ADR-0091 validity windows) — is resolved once by
  `resolveAuthzContext` and carried by every transport. The `group` wall reads it
  directly; RLS policies may reference it as
  `organization_id IN (current_user.accessible_org_ids)`. An empty or absent set
  fails the wall closed.

  Only the Layer 0 PREDICATE widens. Composition is untouched: the wall is still
  computed independently of the RLS compiler, AND-composed outermost, and
  crossable only by a true `PLATFORM_ADMIN` on a posture-permitting object — so
  ADR-0095's W1/W2 invariants hold in every posture.

  ## Two P0 correctness fixes (D3, D4) — behavior changes

  **D3 — app-authored org-scoped RLS policies are no longer silently dropped**
  (finding F1, framework#3539). `collectRLSPolicies` used to strip any policy whose
  `using` contained the substring `current_user.organization_id` when isolation was
  inactive, which swallowed app-authored policies as well as the platform's own.
  Stripping is now decided by PROVENANCE (identity against the shipped
  declaration). **Upgrade impact:** in a deployment with no organization wall, an
  app-authored policy referencing the active organization is now RETAINED and
  fails closed (zero rows) with a one-time warning, where it previously vanished
  and the object read unscoped. `getReadFilter` shared the defect, so analytics and
  raw-SQL consumers were affected too. If a policy was only ever meant for
  multi-org, delete it or install `@objectstack/organizations`.

  **D4 — `viewAllRecords`/`modifyAllRecords` never cross an organization
  boundary** (finding F2, framework#3540). Under a wall-less posture nothing
  bounded the wildcard superuser bits `organization_admin` carries, so a
  deployment that accumulated organizations (personal orgs on signup) made every
  owner/admin an environment-wide superuser. `auto-org-admin-grant` now grants a
  de-VAMA'd `organization_admin_no_bypass` variant when no wall is enforced, and
  revokes the superseded variant whenever the posture changes. **Upgrade impact:**
  in `single` posture an org owner/admin keeps full CRUD but loses the blanket
  ownership/sharing/RLS bypass. Deliberate deployment-wide visibility remains
  available through `admin_full_access` or an explicitly authored permission set —
  it just stops being a side effect of a better-auth membership role.

  ## Engine-owned organization stamping (D5)

  Under any wall-enforcing posture the engine stamps `organization_id` from the
  caller's active organization on an insert that omits it, and validates every
  supplied value against the wall. Idempotent with the enterprise auto-stamp
  (neither overwrites a supplied value). This also closes a real hole: the
  pre-existing post-image check required a non-array payload, so a BULK insert
  could carry a forged `organization_id` per row. One forged row now denies the
  whole write.

  ## Group structure, extension fields and red-line lints (D6, D7)

  - `sys_organization` gains `parent_organization_id` and `sort_order` — a
    **reporting dimension only**.
  - New lint `validateOrgAxisRedLines` (`org-axis-permission-inheritance`,
    `org-axis-cross-org-bu-grant`), wired into `os lint` / `os compile` /
    `os validate`: an RLS policy or sharing rule that walks the org tree is an
    error, as is a business-unit grant on a platform-global object.
  - Extension fields on better-auth-managed objects ride the existing ADR-0092
    whitelist. A new guard derives better-auth's real field surface from
    `getAuthTables()` at the pinned version and fails the build on any name
    collision, so a library upgrade cannot silently take ownership of a column.

  ## Enforce-or-remove (D11) — BREAKING

  Both removals are of surface that had **zero runtime consumers**, so no
  behavior changes; authoring them is now a no-op instead of a lint warning.

  - **`PermissionSet.contextVariables` — REMOVED.** The RLS compiler never read
    it. FROM → TO: a set a policy needs as `field IN (current_user.<key>)` is now
    supplied by a registered membership resolver (below); a constant belongs in
    the policy itself as a literal (`status = 'published'`).
  - **`Territory` / `TerritoryModel` / `TerritoryType` (`security/territory.zod.ts`)
    — REMOVED.** No runtime object, stack field or resolver existed. FROM → TO:
    matrix requirements are served by multi-position × business-unit anchoring; a
    generalized dimension-security module will arrive with its own ADR.
  - **`ExecutionContext.rlsMembership` — PRODUCTIZED.** The bag the compiler has
    merged since ADR-0056 finally has a producer: register an
    `IRlsMembershipResolver` (`@objectstack/spec/contracts`) under the
    `rls-membership-resolver` service, declaring the keys it owns. Fail-closed by
    construction — an unresolved key makes its policies drop out. Kernel-owned
    keys (`accessible_org_ids`, `org_user_ids`, …) are reserved and cannot be
    overwritten from this seam.

  ## Edition boundary (D12)

  The `group` posture's enforcement primitives ship OPEN — the union wall,
  `accessible_org_ids` resolution, D5 stamping/validation, the D3/D4 correctness
  fixes and the D6 lints — because the correctness of a wall is never a paid
  feature (cloud ADR-0016 铁律「强制免费、治理收费」). `isolated` keeps its existing
  enterprise `org-scoping` probe, so the current commercial boundary for
  legal-entity isolation is unchanged by this release.

- 28ad90e: feat(types,cloud-connection,lint,cli): ADR-0120 17.x 收尾 —— `isolated` 安装期姿态硬门(D5e)、D5c 重拼写 advisory、成文契约扫荡与三姿态 conformance (#5081)

  ADR-0120 17.x 波的第三块,也是最后一块。前两块已在 main 上:#5212(driver 侧
  D3+D4 —— `COALESCE(organization_id, '__global__')` 物化、drift 两侧同步、重复预检)
  与 #5208(spec 词汇 `'organization'` + D5a/D5b lint)。本次补齐三件事:安装期的
  姿态决策点、剩余的成文契约、以及把「一个 app 包跑遍三种姿态」从假设变成测试。

  **D5e —— 装进 `isolated` 环境时的硬门。** 词汇本身是姿态无关的:作者说的是业务
  边界(`'organization'` 一个组织一份 / `'global'` 整个安装一份),没有任何索引形状
  读姿态。唯一的残留在一个方向上:`isolated` 下组织就是**不同客户**,此时 app 业务
  对象上的 `'global'` 唯一既跨客户过度约束,又变成跨客户的存在性预言机(S10/S14)。
  维护者裁定这是**硬门而非 advisory**:把带 `'global'` 唯一(非 `sys` 对象)的 app
  装进 `isolated` 环境会**停下来并逐索引列出**,安装者(通常是 AI agent)要么确认它
  确实是平台级的,要么改写为 `'organization'`;确认按 ADR-0104 attestation 风格
  留痕在安装清单里(`InstalledManifestEntry.globalUniqueAttestation` —— 确认了什么、
  谁确认的、何时、在哪个姿态下问的),**之后不复问**。

  - 停下的安装**什么都不留**:先于 hot-register 和任何 ledger 写入,所以作者改完
    元数据可以直接重试,不需要先卸载。
  - 逐索引确认是有牙齿的:`confirmGlobalUniques` 收 `true` 或明确的 id 数组,只确认
    其中一条仍会在剩下的那条上停住。
  - 升级引入的**新**约束会被问,老的答案继续算数。
  - 另一个姿态下给出的确认**不算同意** —— `isolated` 那个问题在 `single` 下从未被
    问过,所以按「未确认」处理(唯一不会静默放行跨客户约束的方向)。
  - ⛔ **永不做成启动期告警**(#4884 纪律)。boot 时的 rehydrate 不评估此门;门够不到
    的两类存量 —— 门禁上线前的安装、装后姿态变更的环境 —— 由 `os doctor` 与
    `os migrate plan` 的 advisory 形态覆盖。

  判定里有三条是承重的,别「简化」掉:声明索引上的裸 `unique: true` **算**(D1 说它
  就是 `'global'` 的位置式拼写,排除它等于让整个 17.x 可以靠拼写绕过);字段级
  `true` **不算**(它是 `'organization'`,永久合法);`sys_`/`base_` 对象**不算**
  (S5 那批引擎幂等键天然就是平台级的,每次安装都问一遍就是 #4884 的误报类)。

  CLI: `os package install` 新增 `--confirm-global-uniques`,并把 409 渲染成可读的
  逐条清单而不是一句 "Install failed (409)"。

  **D5c —— 遗留手写组织复合索引的 advisory。** 新规则
  `unique/legacy-organization-composite`:声明的唯一索引自己列出了组织列
  (`{ fields: ['name','organization_id'], unique: true }`)—— 这是词汇出现之前手写
  per-organization 的写法。它读起来像「每组织唯一」,物化出来却是普通复合索引,而
  SQL UNIQUE 是 NULL-distinct 的:组织列为 NULL 的行上它**什么都不约束**(#5030),
  在单组织部署上那就是每一行。改写成 `unique: 'organization'`(`fields` 原样保留,
  driver 会把已列出的组织列**就地**变成 NULL-safe 形式)正是补上这个洞的动作。
  **永远只是 advisory,永远不自动修**:老拼写永久合法、零强制 drift,而 opt-in 是
  真实的物理收紧,要走 D4 的 `recreate_index` + 重复预检。

  **D6 —— 成文契约扫荡。** `content/docs/data-modeling/indexing.mdx` 的
  §Two ways to say "unique" 全节按新词汇重写(含 `os:check` 代码块);
  `content/docs/protocol/objectql/schema.mdx` 的 §Uniqueness and tenancy 重写为
  §Uniqueness and scope —— 其中那句「单租户部署不受影响,租户列是常量,复合索引
  退化为单列索引」是 #5030 **证伪过的原话**,现已替换为 D3 的 NULL-safe 事实;
  `content/docs/deployment/cli.mdx` 的 `replace_unique_index` / `recreate_index`
  条目补上 NULL-safe 形状与重复预检;`content/docs/references/**` 经
  `gen:schema && gen:docs` 再生成,未手改。

  按 ADR-0120 Resolved #2 的非规范性引导(官方示例/脚手架/生成器在新代码中输出
  显式拼写),`skills/objectstack-data/**` 的索引与校验规则整体扫过:声明索引一律
  说清 scope,并新增一节完整讲 `'organization'` 的 NULL-safe 语义与「永远不写姿态」。
  顺带修掉那里长期使用的 `tenant_id` —— 平台的列叫 `organization_id`。
  `examples/**`、`create-objectstack` 模板与 `os generate` 经核查**根本没有声明任何
  唯一约束**,故无可扫;这是核查结论,不是遗漏。

  **三姿态 conformance(ADR §Acceptance tests)。** 同一个 fixture app 在
  `single | group | isolated` 三姿态下启动,逐 S 行用**真实的违规插入**断言 enforcement
  (S1/S2/S3/S4/S5/S6/S7/S8/S9/S11/S12),并逐姿态捕获物化出的索引键,断言三者
  **逐字节相同** —— 「没有任何索引形状读姿态」这句话一旦有两者不同就是假的。相同性
  断言配了一条正向断言(对着期望的键形状),这样「三次都什么都没建」不会读成「一致」。
  外加 ADR 只要的那一条 transition smoke:在 `single` 下建库、`isolated` 下重新打开,
  drift op 为零。

  对既有部署的影响:除新增的安装期确认外,本次不改变任何已有物化行为。字段级
  `unique: true` 一如既往合法。

- 840ee4b: fix(analytics,runtime,types): gate cube auto-inference on object existence; stop the dispatcher boundary returning raw SQL (#3867)

  Two independent defects on the `/analytics` surface, found while verifying #3770
  against a real server. On an authenticated CRM dev server, before this change:

  ```
  POST /api/v1/analytics/query {"cube":"sqlite_master","measures":["count"],"dimensions":["type"]}
  → 200 {"rows":[{"type":"index","count":262},{"type":"table","count":71},{"type":"view","count":1}],
         "sql":"SELECT type AS \"type\", COUNT(*) AS \"count\" FROM \"sqlite_master\" GROUP BY type"}
  ```

  That is SQLite's internal schema table — never a registered object — read
  successfully through the analytics endpoint. Not merely "the name reaches the
  driver and errors": **any table the connection can see was readable.**

  **① The cube name reached the driver as a table name.** `AnalyticsService.ensureCube`
  auto-infers a minimal Cube when none is registered, with `cube.sql = <the queried
name>`. That is the intended "metric over an object" path — an `object-metric` KPI
  widget queries `crm_account` with no authored Cube — but it accepted _any_ string,
  so the endpoint could aggregate over an arbitrary physical table. The
  analytics-side twin of the data-path gap #3770 closed, and it was not covered by
  that fix: #3770 gated the protocol's `analyticsQuery`, which is the _degraded
  fallback_; a deployment with `@objectstack/service-analytics` installed runs the
  real engine instead (`ctx.replaceService`).

  Inference is now gated on the same schema registry the data path consults, via a
  new optional `AnalyticsServiceConfig.isRegisteredObject` that `plugin.ts` wires
  from the `data` engine's `getObject`. Three-way rule: a registered Cube runs
  untouched (its `sql` is whatever it declares); an unregistered name that IS an
  object still auto-infers exactly as before; neither → `CUBE_NOT_FOUND` / 404
  raised before any SQL exists, naming both ways to make the request valid. With no
  probe configured the gate stands down and warns once — the same tiering #3770
  took for a missing registry. `generateSql` (`/analytics/sql`) is gated too.

  **② The dispatcher boundary returned `err.message` verbatim.** `errorResponseBase`
  is the single error exit for _every_ route the dispatcher plugin mounts —
  `/analytics`, `/packages`, `/i18n`, `/storage`, `/automation`, `/auth`,
  `/notifications`, `/mcp`. `@objectstack/rest` has guarded its data routes against
  driver dumps forever (`mapDataError`); this boundary guarded nothing, so any
  driver error on any of those routes shipped its SQL to the client. Unlike ①, this
  half is unconditional — it does not depend on the cube being invalid.

  The leak heuristic moved out of `rest-server.ts` into `@objectstack/types` as
  `looksLikeInternalErrorLeak` (both packages already depend on it) and is now
  applied at both boundaries — one predicate, one place to widen when a new
  dialect's phrasing shows up. `mapDataError`'s behaviour is unchanged. At the
  dispatcher it applies **only to 5xx**: a 4xx message is a deliberate
  business/validation answer and must reach the caller intact. Sanitising costs no
  diagnostics — the untouched error still reaches `errorReporter` through the
  existing `__obsRecordedError` side-channel.

  **Also fixed in the same function:** `errorResponseBase` read only
  `err.statusCode`, while domain errors across this codebase carry `status` (and
  `HttpDispatcher.errorFromThrown` already reads `status` first). Every deliberate
  4xx thrown through a dispatcher route — including #3770's `OBJECT_NOT_FOUND` on
  the analytics fallback path — was rendered as a **500**. It now reads `status`
  then `statusCode`.

  **Behaviour change.** `/analytics/query` and `/analytics/sql` return 404
  `CUBE_NOT_FOUND` for a cube that is neither registered nor a registered object;
  previously the name was passed to the driver. Dashboards and KPI widgets pointed
  at real objects or authored cubes are unaffected. A 5xx on a dispatcher route
  whose message looks like a driver dump now reads `Internal server error` — check
  server logs or your error reporter for the original.

- 64cd010: fix(runtime,types)!: `/analytics/query` no longer echoes RLS policy field names — the declared-server-fault withhold is shared by both HTTP boundaries (#5811)

  **Observable behaviour change — read this if you read, log, or assert on
  `error.message` from a dispatcher-plugin route.** An error that **declares a
  server fault** in the ADR-0112 envelope (`status >= 500` _and_ a non-empty
  `code`) now leaves `dispatcher-plugin.errorResponseBase` with its message
  replaced by `"Internal server error"`. It previously reached the caller verbatim
  unless it happened to _sound_ like a SQL/driver dump. This applies to every route
  that plugin mounts — `/analytics`, `/packages`, `/i18n`, `/automation`, `/auth`,
  `/notifications`, `/mcp`, … — not only the one that motivated it. Nothing a
  machine reads changed: the producer's `code` still arrives in the response
  (`error.code`, promoted there from `details` by the shared envelope builder,
  #3842), the status is untouched, and the full original text still goes to the
  server log and `errorReporter` via `__obsRecordedError`.

  ## What was wrong

  #5367 (maintainer ruling 2026-08-06) made `read-scope-sql.ts`'s ten fail-closed
  RLS lowering refusals `READ_SCOPE_COMPILE_FAILED` / 500 and taught
  `POST /analytics/dataset/query` to withhold their message, because those messages
  name the field names and comparands of an **administrator's** sharing rule:

  ```
  [read-scope-sql] unsafe field identifier "secret_policy_field" — refusing to
  build read scope (fail-closed).
  ```

  The caller never wrote that field name and must not be able to read it out of an
  error body. But the **sibling** analytics face was never closed.
  `compileScopedFilterToSql` runs on both `NativeSQLStrategy.applyReadScope` and
  `ObjectQLStrategy`'s echoed SQL, both of which serve `POST /analytics/query`,
  which exits through `dispatcher-plugin.errorResponseBase`. That exit's only
  message guard was `looksLikeInternalErrorLeak` — a heuristic over SQL/driver
  _phrasing_ — and all eleven read-scope message shapes return `false` from it.
  Measured at that boundary: **11 of 11 echoed verbatim**, at 500, with the policy
  content in `error.message`. A real reachable disclosure, not a theoretical one.

  ## What changed

  - **`@objectstack/types` gains `declaresServerFault(err)`**, exported from
    `error-leak.ts` beside `looksLikeInternalErrorLeak`. The heuristic asks whether
    a message _sounds_ internal; the declaration asks whether the producer _said
    so_. `error-leak.ts`'s own file header already states the principle — "do not
    ship driver internals to clients" is a property of the HTTP boundary, not of
    one router — and this is the second predicate that principle asks for.
  - **Both boundaries read it.** `dispatcher-plugin.errorResponseBase` gains the
    withhold (the fix); `rest-server.ts`'s `/analytics/dataset/query` catch drops
    its in-line copy of the same test in favour of the shared one. #5808 wrote that
    rule in-line on purpose — promoting a rule with one consumer is a speculative
    surface — and this is the second consumer, so it was promoted rather than
    duplicated (`#3843`/`#3867` paid for the two-implementations shape twice).
    The REST face's verdict is unchanged in every case: same `status >= 500` plus
    non-empty `code` test, over the same two fields.

  ## What deliberately did NOT change

  - ⛔ **This is not "withhold every 5xx".** #5667 kept **undeclared** 5xx errors
    legible on purpose: a bare `Error` from our own code ("no strategy can handle
    query …") is the operator's own bug report, names nothing tenant-sensitive, and
    still falls to `looksLikeInternalErrorLeak` alone. A 5xx carrying only half an
    envelope (a status with no code) is likewise still readable — inventing the
    withhold for it would be the consumer-side leniency Prime Directive #12 removes.
  - **4xx is untouched.** `declaresServerFault` requires `status >= 500`, so a
    deliberate business/validation answer can never be swallowed by it.
  - **`statusCode` is not accepted as a substitute for `status`.** `status` is the
    channel ADR-0112 declares; making a disclosure rule depend on which spelling a
    producer reached for would be the same leniency in a different place.
  - **The heuristic was not taught to recognise `[read-scope-sql]`.** That would be
    more prose sniffing — the mechanism #5352/#5367 exist to remove — and would only
    ever cover the family someone remembered to add.

  Coverage: `analytics-query-read-scope-withhold.test.ts` (runtime) drives six RLS
  policy shapes end-to-end through a **real** `AnalyticsService` on the real
  native-SQL path and the real mounted route, asserting the 500, that the whole
  serialized body contains no policy detail, that `error.code` still carries
  `READ_SCOPE_COMPILE_FAILED`, and that the full text is still on the
  `__obsRecordedError` side-channel — plus a positive control and both sides of the
  declared-vs-undeclared tiering. `error-leak.test.ts` (types) pins the predicate
  directly, including that all eleven read-scope shapes stay invisible to the
  heuristic. The REST face's existing `analytics-read-scope-refusal-envelope.test.ts`
  is green before and after, unchanged, which is the pin on the refactor.

- 9f5cc79: A bulk write's per-row `errors[].httpStatus` carries the status its producer declared, in any spelling (#8570)

  `toRowApiError` set the limb from `err.status` alone, so two well-defined client
  refusals shipped a batch row with no status at all: objectql's `ValidationError`
  (a 400 recognisable by shape, which deliberately declares no `status`) and
  `plugin-approvals`' record lock (a 409 spelled `statusCode`). Sibling rows in the
  same response did carry one — `rowRequiredIdError` → 400,
  `recordNotFoundError` → 404 — so a caller branching on `httpStatus` to tell "fix
  your input" from "the server broke" got an answer for some failure rows and
  silence for others, with nothing saying which. Same single-spelling defect #7525
  fixed at the HTTP door, one layer down.

  The limb now asks `resolveThrownHttpError` — the resolver the HTTP doors and the
  row's `message` limb already answer with — so a refusal declaring `.status`,
  `.statusCode` or the `VALIDATION_FAILED` shape reaches the row as the status it
  always meant. Rows whose throw declared nothing (a driver fault, a hook throwing
  a bare `Error`) still carry no `httpStatus`: the resolver's 500 there is the
  caller's fallback, not a producer's claim, and stamping it would add a field to
  the wire for those populations rather than restore a declared one. `code` reads
  the same resolution, so a row can no longer contradict itself.

  `ThrownHttpError` gains `declaredStatus` — the resolved status minus the
  fallback, absent when the throw declared none. `status` is unchanged, and every
  boundary that answers with the status itself keeps reading it; the new field is
  for sinks that mirror a status onto response DATA, where a fallback would be an
  invention.

- 2a37694: fix(plugin-dev,types): the production escape hatch stops being silent (#3900)

  `DevPlugin.init()` refuses to run under `NODE_ENV=production` (ADR-0115 D6), and
  `OS_ALLOW_DEV_PLUGIN` overrides that refusal. As shipped, the override returned
  early with **no output at all**: the process ran the development assembly while
  every log line and the ready banner read like an ordinary production start.

  That reproduces, one level up, the defect the guard exists to close. The guard's
  own precedent says so — `OS_ALLOW_DEGRADED_TENANCY` boots degraded _and brands
  it everywhere an operator looks_, and `OS_ALLOW_DRIVER_CONNECT_FAILURE`'s
  contract is "logged loudly at startup". An escape hatch that says nothing leaves
  the operator's only evidence of a degraded state in an env var they may not have
  set themselves.

  **The override now brands itself, twice.** A warning at `init()` — emitted
  before any assembly work, so it survives an assembly step that later throws —
  and a repeat on the ready banner, which is the surface an operator actually
  reads:

  ```
  ⚠ DEV ASSEMBLY UNDER NODE_ENV=production (OS_ALLOW_DEV_PLUGIN is set) — the boot
    guard was explicitly overridden. This process is running the DEVELOPMENT
    assembly, which is not hardened for production traffic (ADR-0115 D6).
      • Auth secret is the default published inside @objectstack/plugin-dev. It is
        public, so anyone can mint a session this stack accepts. Pass `authSecret`
        explicitly.
      • Data goes to the in-memory driver with persistence disabled — every record
        is lost when this process exits.
  ```

  Only hazards that are live for _that_ configuration are named: the secret line
  is suppressed when the operator passed their own `authSecret`, and the driver
  line when the `driver` toggle is off. The dev-admin seed is deliberately absent
  — `plugin-auth`'s `maybeSeedDevAdmin` is hard-gated to
  `NODE_ENV === 'development'` and cannot fire on this path, so warning about it
  would spend the attention the real hazards need.

  **New export — `resolveAllowDevPlugin()` (`@objectstack/types`).** The flag moves
  off a bare `process.env['OS_ALLOW_DEV_PLUGIN'] === '1'` and joins the
  `OS_ALLOW_*` family's shared truthy vocabulary, next to
  `resolveAllowDegradedTenancy` / `resolveAllowDriverConnectFailure`.

  FROM → TO for operators: `OS_ALLOW_DEV_PLUGIN=1` keeps working unchanged.
  `OS_ALLOW_DEV_PLUGIN=true` (and `on` / `yes`, case-insensitive, surrounding
  whitespace ignored) **now takes effect** where the strict comparison previously
  ignored it and failed the boot. That is a widening, in the direction an operator
  setting the flag already intended; falsy and unrecognised values still refuse to
  boot, and unset still means "fail fast". If you were relying on
  `OS_ALLOW_DEV_PLUGIN=true` being inert as a way to keep the guard armed, unset
  the variable instead.

  No change to the refusal path, which this issue re-verified end to end:
  `kernel.use()` only registers, `initPluginWithTimeout` does not catch,
  `bootstrap()` rethrows, and `os serve`'s outer handler prints the message and
  exits `1`. The `throw` is genuinely fatal here, so it needs none of the
  `process.exit(1)` the tenancy guard required for sitting inside a broad `catch`.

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

- 030125b: feat(objectql)!: `init()` refuses to boot when a data driver fails to connect (#3741)

  `ObjectQLEngine.init()` wrapped every driver's `connect()` in a try/catch, logged
  one error line, and carried on. A server whose database was unreachable therefore
  "started successfully" — health endpoints could even stay green — and then failed
  every request with an error that reads nothing like _the database is down_. The
  warning it printed (`Operations may recover via lazy reconnection or fail at query
time`) was half fiction: grep the repo and no reconnection exists in `driver-sql`
  or `driver-mongodb`, so only the "fail at query time" half was ever real. The
  caller made it worse — `ObjectQLPlugin.start()` runs `syncRegisteredSchemas()`
  immediately after `init()`, issuing DDL against a driver that isn't there.

  The structural half of the bug was worse than the operational one: the catch
  removed a driver's ability to **refuse startup at all**. Any fatal startup check —
  licence, server version, incompatible configuration, missing capability, not just
  an unreachable socket — is expressed by throwing from `connect()`, and every one
  of them was silently downgraded to a runtime error. That is why driver-mongodb's
  multi-tenancy guard (#3724 / #3734) had to be hoisted into its constructor.

  - `init()` now **throws** `DriverConnectError` (`code: 'ERR_DRIVER_CONNECT'`)
    when any boot-registered driver's `connect()` rejects, aborting kernel
    bootstrap. It still attempts every driver first, so one failed boot names all
    of them. The message is self-contained — each failed driver and its cause —
    because the CLI prints `error.message` alone; the first cause is also attached
    as `error.cause`. Exported from both `@objectstack/objectql` and
    `@objectstack/objectql/core`.
  - `connect()` is now a supported place for a driver to veto boot. Startup
    validation that needs a live connection (server version, capability probes)
    no longer has to be forced into a constructor.
  - The misleading "lazy reconnection" warning is gone.
  - New escape hatch `OS_ALLOW_DRIVER_CONNECT_FAILURE=1`
    (`resolveAllowDriverConnectFailure()` in `@objectstack/types`) restores the old
    lenient boot, but loudly: a `DEGRADED BOOT` banner names the failed drivers and
    states that they are never retried or reconnected and that every query and
    schema sync routed to them will fail for the process lifetime. The banner goes
    to stderr as well as the logger, because `os serve` swallows all of stdout
    during boot and `Logger` routes `warn` there — logger-only, the one message
    that matters would be invisible in exactly the deployment the flag is for.
    Defaults off.

  **Migration.** No code or config change is needed for a correctly configured
  deployment — a driver that connected before still connects. A deployment that was
  _silently_ booting without its database now fails the boot instead, with the
  driver name and cause in the error; fix the datasource configuration (typically
  `OS_DATABASE_URL`, credentials, or network reachability). To keep booting without
  it — deliberately, and knowing every request that touches it will fail — set
  `OS_ALLOW_DRIVER_CONNECT_FAILURE=1`.

- b4b2c7d: fix(rest,runtime,types): the direct-mount package door answers a coded refusal with its own status and code (#8016)

  **This changes HTTP status codes on a live surface.** Requests to
  `/api/v1/packages` that today come back `500 INTERNAL_ERROR` will come back as
  the refusal they always were — `409 DESTRUCTIVE_CHANGE` for an uninstall that
  would drop data, `400`/`403` for a coded refusal thrown from below. A client
  that keys on `500` to decide "the platform is down, retry later" for these
  routes must key on the `code` instead. No route, path, verb or success body
  changes.

  `/api/v1/packages` has two HTTP transports. The runtime dispatcher's
  (`packages/runtime/src/domains/packages.ts`) reads a thrown error's own
  `.status` and `.code` and answers with them. The direct-mount REST registrar
  (`packages/rest/src/package-routes.ts`) had **four** catch-alls that answered
  `sendError(res, 500, 'INTERNAL_ERROR', …)` regardless — and that registrar
  mounts _first_ in the production stack, so the status-blind answer was the one
  production actually returned. `packageService.publish`, `packageService.delete`
  and `protocol.deletePackage` all execute inside those blocks, and
  `@objectstack/metadata-protocol` throws coded, status-carrying refusals from
  that call path. So a caller who was **refused** was told the platform had
  **broken**: the wrong class of answer, a retry that cannot succeed, and the one
  field a client can branch on dropped.

  The four sites now leave through one shared exit. The mapping is not
  reimplemented here — that is how the two doors diverged in the first place. It
  moved to `resolveThrownHttpError` in **`@objectstack/types`** (alongside the
  `sendOk`/`sendError` envelope writer and `looksLikeInternalErrorLeak`, for the
  same reason: it is a property of the HTTP boundary, not of one router), and the
  dispatcher's `HttpDispatcher.errorFromThrown` is now its other caller. It could
  not live in `@objectstack/runtime`: that package depends on `@objectstack/rest`,
  so the import can only point one way.

  The rule, unchanged from what the dispatcher always applied:

  - **status** — the producer's `.status`, then `.statusCode` (both spellings are
    produced in this repo), then `400` for a record-validation failure, then the
    caller's fallback.
  - **code** — `VALIDATION_FAILED` for a validation failure, then the thrown
    `.code` **when it is a member of the declared ADR-0112 vocabulary**
    (`StandardErrorCode ∪ ERROR_CODE_LEDGER`), then the code the status derives.
    An unregistered code no longer reaches `error.code` on the dispatcher door
    either; it would have failed envelope parse, which is ADR-0112's closed
    vocabulary working rather than a dialect leaking onto the wire.
  - **the 500 survives** — a throw declaring neither status nor a registered code
    is a genuine fault and still answers `500 INTERNAL_ERROR`.

  `validation-failure.ts` moved from `@objectstack/runtime` to
  `@objectstack/types` for reachability and is re-exported from its old module
  path; every existing import site is unchanged.

  Unchanged and deliberately so: this REST door still ships a 5xx message
  verbatim, where the dispatcher withholds one that looks like an internal leak
  (`looksLikeInternalErrorLeak`, #3867). That asymmetry predates this fix and is
  filed separately.

- 91cefb8: refactor(types,rest,metadata,analytics): Postgres 的 `"x" of relation "y"` 短语收归一处，三个包不再各修一遍同一个超串洞（#6615）

  Postgres 把「关系内部某个子对象」的失败写成 `column "label" of relation "sys_team" does not exist`——里面**逐字包含**一句合法的「表不存在」短语 `relation "sys_team" does not exist`，含义却相反：关系正因为存在才被点名。任何对「这句话是不是在说表没了」的正则收紧都消不掉这个匹配，短语确实在里面；唯一的修法是**先问更具体的问题**。所以修的是**顺序**，不是模式。

  正因为如此，这个短语被分三次教给了这个仓库，分属三个包、三个 PR，其中两次是在别处已经踩过同一个洞之后：`@objectstack/rest` 的 `mapDataError`（#5352）、`@objectstack/service-analytics` 的缺列扣除（#6035 / PR #6346）、`@objectstack/metadata` 的 `MISSING_TABLE.excludes`（#6347 / PR #6613）。本次把它收进 `@objectstack/types`，与 `isUniqueViolationError`（#6250）和 `isModuleNotFoundError`（framework#3265）同一个理由与同一个位置。

  **两种宽度，故意保留成两个导出。** 三个消费者要的并不是同一条正则，差别也不是随手写的，而是**每个站点哪个方向的误差是安全的**：

  - `matchMissingColumnOfRelation(message)` —— 严格提取器，锚定 Postgres 的 errmsg 模板 `column "%s" of relation "%s" does not exist`，返回列名。`rest` 用它把 42703 答成 `400 INVALID_FIELD` 而不是 `404`；`service-analytics` 用它在分类前扣除缺列。这两处**过宽**会把真正缺失的表变成硬失败、回退 #5033 刻意保留的宽容，**漏匹配**只是让消息含糊一点——所以必须严格。
  - `isRelationSubObjectPhrase(message)` —— 宽检测器，丢掉 `column` / `[a-z0-9_]+` / `does not exist` 三个锚点：任意子对象、任意带引号标识符、任意判词。`metadata` 用它做排除。这一处**过宽**只会把良性判定变成响亮判定，**漏匹配**却会让 `event_seq` 从 1 重新开始、撞进一张已有行的历史表——方向正好相反。

  把两者合并成一条正则，无论哪种宽度胜出都会对其中一个调用方是错的；这是卡片记录在案的风险，两个导出即为此而设，理由是承重的而非风格的。仓库里第四份拷贝（`service-analytics` 测试内用于守护 fixture 的那条正则）同时收编：它本是为「两张面孔别对不上」而写，却把断言打在其中一面的私有复述上，因而正是它要防的漂移。

  行为逐字保持不变：搬进来的两条模式与原站点逐字节相同。`@objectstack/service-analytics` 因此新增一条对 `@objectstack/types` 的依赖边——这是本次唯一的依赖变化，构造上无环（`@objectstack/types` 只依赖 `@objectstack/spec`，后者无仓内依赖），且仓库 73 个包中已有 25 个、16 个 service 中已有 5 个携带同一条边。

- d5749d7: refactor(types,rest,services,plugin-sharing): one shared writer for the response envelope, and `error.code` is enforced at compile time (#3973)

  `BaseResponseSchema` declares one envelope for every REST body the platform
  emits. It declared it once; the code that _wrote_ it was copied per route
  module. After #3843 and #3983 converted the last drifting one, seven modules
  each carried their own two-line `sendOk` / `sendError` pair — so the envelope's
  shape lived in fourteen places rather than one.

  `pnpm check:route-envelope` proved those seven copies agreed, which is why this
  is a cleanup rather than a bug fix. But a guard proves agreement; it does not
  create it. An eighth module starts by copying the pair again — not
  hypothetically: `share-link-routes.ts` was found already drifting by the
  repo-wide scan, and its drift had broken `client.shareLinks.create()` and
  `.list()` through `unwrapResponse` (#3983).

  ## What moved

  `sendOk` / `sendError` now live once, in `@objectstack/types`
  (`response-envelope.ts`), and all seven modules import them:

  | Module                                |
  | ------------------------------------- |
  | `service-storage/storage-routes.ts`   |
  | `service-settings/settings-routes.ts` |
  | `service-datasource/admin-routes.ts`  |
  | `rest/external-datasource-routes.ts`  |
  | `rest/package-routes.ts`              |
  | `service-i18n/i18n-service-plugin.ts` |
  | `plugin-sharing/share-link-routes.ts` |

  Placement was the open question in #3973, not design. `packages/spec` is
  schemas-only (Prime Directive #2), and the callers span `rest`, four
  `services/*` and one `plugins/*`, which rules out anything depending on them.
  `@objectstack/types` depends on nothing but `@objectstack/spec`, so every caller
  can reach it, and it is already where the repo puts a helper the HTTP boundaries
  share — `looksLikeInternalErrorLeak` (#3867) sits one file over and made the
  same argument first.

  The builders take a structural `{ status(n), json(body) }`, so the package
  imports no HTTP contract at all: `IHttpResponse` satisfies it, and so does the
  `any`-typed `res` the older modules carry.

  ## `error.code` is now checked by the compiler

  All seven copies typed the parameter `code: string`. ADR-0112 (#3841) closed the
  vocabulary — `ErrorCode` is `StandardErrorCode ∪ ERROR_CODE_LEDGER` — but an
  invented code was still caught only at runtime, by a conformance suite parsing a
  driven body, i.e. only on routes some test happened to drive.

  The shared `sendError` types `code` as `ErrorCode`, so an unregistered code now
  fails to compile, at every call site at once:

  ```ts
  sendError(res, 400, "NOT_A_REGISTERED_CODE", "invented");
  // Argument of type '"NOT_A_REGISTERED_CODE"' is not assignable to parameter of type 'ErrorCode'.
  ```

  This cost no call-site churn: every code the seven modules emit was already
  registered.

  ## `extra` is closed at the same place

  `sendError`'s last parameter is `Pick<ApiError, 'category' | 'httpStatus' |
'details' | 'requestId'>` — exactly what `ApiErrorSchema` declares beside `code`
  and `message`.

  It was `Record<string, unknown>` while `settings-routes` still hung `namespace` /
  `key` / `reason` / `fields` beside `code`. Those bodies passed every gate anyway:
  `ApiErrorSchema` is a plain `z.object`, so unknown keys were STRIPPED rather than
  rejected, and `envelopeViolations` inspects only the body's top level —
  conformant _by stripping_ rather than by declaration. #4224 moved that module
  onto `details`, which is what lets the parameter close here. Closing it at the
  shared builder is the part that lasts: an undeclared sibling is now a compile
  error in every module at once, rather than a key that quietly evaporates in
  whichever module reintroduces it.

  ## Nothing changes on the wire

  The seven pairs were identical modulo the optional `status` and `extra`
  parameters this one unions, and each module's driven conformance suite still
  parses its real bodies against the real spec schemas. One internal call site was
  rewritten: `package-routes` passed `details` positionally and now passes
  `{ details }`, producing the same `error.details` it always did.

  ## The guard got stronger

  `scripts/check-route-envelope.mjs` counts response write sites per module. A
  module that routes everything through the shared pair builds **none** itself, so
  the seven now declare `0 / 0 / 0` where they used to declare `2 / 1 / 1`, and the
  shared pair is pinned separately at `2 / 1 / 1` so the invariant stays total for
  the surface rather than per-module. What the count asserts is no longer "your two
  builders are the enveloped ones" but "you have no builders" — and a new route
  that hand-rolls a body still moves it off zero and fails.

- 129b378: fix(types,rest): one named answer for "which column conflicted" — an index name is never returned as one (#6544)

  #6250 retired four private "is this a unique violation?" vocabularies into
  `isUniqueViolationError`. It left the harder half of the question behind: the
  import runner's `sanitizeRowError` still carried its own three-dialect regex
  chain, because it does **more** than answer yes/no — it names the offending
  column so the importer can say _"A record with this `email` already exists."_
  This lands that second answer as a shared export and migrates the last private
  copy onto it.

  **New — `uniqueViolationColumn(error)` in `@objectstack/types`** (`string |
undefined`), sibling to `isUniqueViolationError` and gated on it, reading the
  same channels one step down the same bounded `cause` chain, plus
  node-postgres' `detail` field.

  **Its contract, per the maintainer's 2026-08-08 ruling: a value comes back only
  when the identifier the driver printed is determinably a COLUMN.** When a
  dialect names an _index_ instead — MySQL's `Duplicate entry … for key
'idx_email_unique'`, Postgres' `violates unique constraint "sys_user_email_key"`,
  SQLite's `UNIQUE constraint failed: index 'x'` — the answer is `undefined`,
  never the index name. Callers render this into a form field, and an index name
  mistaken for a column points the user at a field that does not exist, whereas
  `undefined` degrades to generic copy. A **composite** key (`Key (tenant_id,
email)=(…)`) is `undefined` for the same reason: there is no single offending
  column, and naming the first is the same class of wrong answer.

  **⚠️ User-visible change on MySQL imports.** MySQL's duplicate-entry message
  names the index and never the column, so the importer no longer names a column
  there: rows that used to read _"A record with this `idx_email_unique` already
  exists."_ — or, on MySQL 8's table-qualified `for key 'sys_user.email'`, a
  plausible-looking _`email`_ that was still an index name — now read **"A record
  with this value already exists."** That is deliberate and is the accepted cost
  of the ruling. The conflict is still recognised as a conflict; only the naming
  narrowed.

  Three smaller import messages improve in the same move, all previously wrong
  rather than merely vague:

  - SQLite's expression/partial-index form used to render as _"A record with this
    **index** already exists."_
  - Postgres' expression index used to render the truncated fragment _"A record
    with this **lower(email** already exists."_
  - A Postgres conflict with no `DETAIL:` line used to fall through to the SQL
    backstop and echo the driver's own sentence — index name included — at the
    importer. It now gets the same generic conflict copy, which is also the exact
    wording `mapDataError` puts in the 409 `UNIQUE_VIOLATION` body, so the
    importer and the API say one thing about one condition.

  Not changed: the NOT NULL branch, the raw-SQL backstop, and every non-conflict
  message, which pass through exactly as before.

### Patch Changes

- a8940e4: The ADR-0114 D3 mapper (Zod issue codes → the closed `FieldErrorCode` catalog) is now
  `zodIssuesToFields`, exported from `@objectstack/spec` (`@objectstack/spec/api`), and it is
  the ONE implementation of D3's table in the repo (#8124).

  Why: `fields[].code` is declared as a closed catalog (`FieldErrorCode`, ADR-0114 D2), but
  `@objectstack/types`' `fieldsFromZodIssues` — the helper the runtime `/analytics`,
  `/notifications` and `/automation` entry refusals emit through — passed Zod's own issue
  codes through verbatim. A refusal carrying `unrecognized_keys` / `too_small` did not parse
  against the schema the protocol declares for it, and the same wire slot spoke two
  vocabularies depending on which route served it.

  What changed on the wire (all three runtime domain routes):

  - `fields[].code` values are now catalog members: `unrecognized_keys` → `unknown_field`,
    `too_small` → `min_length`/`min_value`/`min_items` (by origin), `too_big` → the `max_*`
    mirrors, enum misses → `invalid_option`, `custom` and any unmapped Zod code →
    `invalid_value`.
  - A rejection behind a `z.union` is expanded per #5014: the union's own entry is followed
    by the branch entries that explain it, so entry count is no longer issue count.
  - Two hand-spelled `unrecognized_keys` literals (the analytics `filters` hint and the
    automation toggle unknown-key refusal) now say `unknown_field`, the catalog member.

  `@objectstack/rest` re-exports the shared implementation from `rest-server.ts` and its
  behavior is unchanged (its own mapper tests pin that); `fieldsFromZodIssues` keeps its
  signature (plus an optional trailing `input` that upgrades a missing required property from
  `invalid_type` to `required`, per the D3 table) and keeps the `'(body)'` spelling for
  root-level failures.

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

- 87aca93: fix(datasource)!: a declared datasource that objects bind to must connect, or the boot fails (#3758)

  `DatasourceConnectionService.handleFailure()` fail-fasted only for an `external`
  datasource with `validation.onMismatch: 'fail'`. Everything else degraded to one
  `warn` line — including the case the D2 auto-connect gate itself flags as having
  **no fallback path**: a datasource that objects bind to explicitly via
  `object.datasource`. Those objects never fall through to the `default` driver;
  `engine.getDriver` throws `Datasource 'x' is not registered` for them.

  So an app declaring `datasource: 'analytics'` with 20 objects bound to it, booted
  against a wrong `ANALYTICS_URL`, started clean and exited zero — and then failed
  every read and write of those 20 objects with an error that reads nothing like
  _the analytics database is unreachable_. The rest of the app worked, which made it
  **harder** to locate than a total outage: it looks like "some pages are broken",
  not like a misconfigured datasource. This is the same decision #3741/#3751 fixed
  one layer up in `ObjectQLEngine.init()`; the boundary here was still drawn in the
  old place.

  - **Fail-fast is now keyed on "no fallback path", not on `onMismatch` alone.** At
    the `declared-auto` (boot) trigger, a connect failure aborts the boot when the
    datasource is `external` + `onMismatch: 'fail'` **or** when ≥1 object binds to
    it explicitly. `autoConnect: true` with nothing bound stays lenient — that is
    "connect it if you can", and nothing declares a dependency on it. The
    runtime-admin create/update and boot-rehydration triggers are unchanged and
    still always degrade: a UI action must never brick a running server.
  - **Every failure mode counts**, not just an unreachable socket: an unresolvable
    `external.credentialsRef` (D3) and an unsupported `driver` leave the bound
    objects exactly as dead, so they take the same verdict.
  - **The error names the bound objects** (up to 10, then `+N more`) alongside the
    underlying cause, so the message points at the real problem instead of just the
    datasource name. The service already receives the list for post-connect
    `syncObjectSchema`.
  - **`connectDeclared()` attempts every gated datasource before throwing**, and
    aggregates, so one failed boot reports all the misconfigured ones rather than
    one per restart — the same shape as `ObjectQLEngine.init()`'s
    `DriverConnectError`.
  - **The escape hatch is shared with the engine guard**:
    `OS_ALLOW_DRIVER_CONNECT_FAILURE=1` now also covers this path (and covers
    `onMismatch: 'fail'`, which previously had no opt-out). The operator intent is
    identical — "I know the database is unreachable, boot anyway" — and two flags
    would only guarantee one of them gets missed. When set, boot continues and a
    `DEGRADED BOOT` banner goes to stderr as well as the logger, because `os serve`
    swallows stdout during boot. `emitDegradedBootBanner` moved to
    `@objectstack/types` so both call sites share one implementation;
    `@objectstack/objectql` re-exports it unchanged.

  ADR-0062 D5 is amended with the new criterion and the shared flag.

  **Migration.** No change for a correctly configured deployment — a datasource that
  connected before still connects. A deployment that was _silently_ booting with a
  dead, explicitly-bound datasource now fails the boot instead, naming the
  datasource, the cause, and the objects that depend on it; fix the datasource
  configuration. To keep booting without it — deliberately, knowing every request
  touching those objects will fail — set `OS_ALLOW_DRIVER_CONNECT_FAILURE=1`.

- c20b875: **Correct the stale premise left behind by #4012: the degraded-boot stderr copy
  survives the operator's LOG LEVEL, not `os serve`'s boot-quiet window.**

  `emitDegradedBootBanner` writes the `OS_ALLOW_DRIVER_CONNECT_FAILURE` banner to
  stderr in addition to `logger.warn`, and every comment and test name explaining
  why cited the same reason: `os serve` swallowed all of stdout while the kernel
  booted, and `Logger` routes `warn` to stdout. #4012 fixed that — the boot window
  now buffers and replays `warn`-and-above — which retires the _stated_
  justification for a duplicate that is nonetheless still load-bearing:

  `Logger.write()` returns before touching a stream when the record is below
  `config.level`, so at `--log-level error`, `fatal` or `silent` the banner's
  `logger.warn` reaches **no** stream at all. A production host at `error` is
  exactly the deployment this escape hatch exists for, and exactly where a
  logger-only banner would vanish. Removing the stderr copy on the strength of
  #4012 would therefore have been a regression — so this documents the reason that
  is still true, in the places someone would read before deleting it:
  `degraded-boot.ts`, the engine's emit site, and all three parity tests
  (objectql, runtime, service-datasource), which are renamed off "which `os serve`
  boot-quiet cannot swallow" to "which the operator log level cannot filter away".

  The objectql parity test now proves the claim instead of asserting around it: it
  drives a **real** `ObjectLogger` at `level: 'error'` and requires the banner on
  stderr _and_ nothing on stdout. Set the level to `warn` and it fails — so the
  test is pinned to the level filter rather than passing for any reason.

  Also corrected in the same sweep, all comment-only, all previously overstating
  what #4012 had not yet fixed:

  - the automation wiring summary (`format.ts`, `serve.ts`, its test) claimed the
    boot window swallowed the engine's binding warnings. Its real justification is
    stronger and unchanged: a flow that silently fails to arm emits **no** log line
    at any level, so binding state has to be read off the live engine — absence of
    a warning was never evidence of a bound flow.
  - the seed summary (`seed-summary.ts`, `format.ts`, its test) and `AppPlugin`'s
    seed-outcome note attributed the silence to the boot window; the operative
    gate is that `SeedLoader`'s result logs are `info`, under the default `warn`.

  No behavior changes.

- 32d3800: fix(driver-sql): bound a connection attempt at 10s, and correct the "no reconnection" claim (#3769, #3759)

  Two related corrections, both from measuring what #3741/#3751/#3765 had only asserted.

  **The claim was wrong.** #3751 and #3765 shipped several statements that drivers
  never reconnect — "there is no lazy reconnection", "NOT retried and NOT
  reconnected", "stays disconnected for the process lifetime". Measured, both
  drivers recover on their own:

  - driver-mongodb: killing a real `mongod` and restarting it on the same port,
    the _same_ driver instance served the next write successfully (13ms), with no
    reconnect call from us — the official driver's topology monitor handles it.
  - driver-sql: a knex/pg pool is not poisoned by an outage. Its error tracks live
    server state (`ECONNREFUSED` while down → a handshake error once a listener is
    back → `ECONNREFUSED` again), i.e. every acquire opens a fresh connection.
    `storage-driver.ts` also configures `pool.min: 0`, so no stale idle
    connections are held.

  The original reasoning grepped this repo for `reconnect`, found nothing, and
  concluded recovery does not happen — but the recovery lives in the client
  libraries, not in our code. The claims are now corrected in `DriverConnectError`,
  the `DEGRADED BOOT` banner, `resolveAllowDriverConnectFailure`'s docs, and the
  drivers / self-hosting pages.

  **Fail-fast at boot is unchanged and still correct** — the reason is just
  different. It is not that the connection can never return; it is that the _boot
  sequence_ never re-runs. A driver that missed `init()` also missed
  `syncRegisteredSchemas()`, so its tables can simply not exist even after the
  database comes back. The banner now says that.

  **The real defect underneath.** `SqlDriver` passed its config to knex untouched,
  so a database endpoint that accepts TCP but never completes the handshake — an
  overloaded instance, a half-open firewall, a load balancer mid-failover — made
  every query wait out tarn's 30s default, then fail with `Timeout acquiring a
connection. The pool is probably full`, pointing an operator at pool sizing
  instead of the network. With a small `pool.max` a few such queries saturate the
  pool and everything else queues.

  `SqlDriver` now defaults `pool.createTimeoutMillis` to **10s**, matching
  driver-mongodb's existing `connectTimeoutMS ?? 10_000` so both drivers give up on
  an unreachable server at the same point. A host that sets its own
  `createTimeoutMillis` is left alone.

  **Migration.** None for a healthy datasource. A deployment that deliberately
  relies on connection establishment taking longer than 10s (a slow cross-region
  replica) should set `pool.createTimeoutMillis` explicitly on its `SqlDriver`
  config.

  Not fixed here, tracked in #3769: knex still reports the bounded wait as "the
  pool is probably full". An accurate message needs a dialect-specific connect
  timeout (pg's `connectionTimeoutMillis`), which changes the shape of `connection`
  and would regress the startup banner's URL display.

- f598aa8: Withhold the Postgres and bare-SQLite phrasings of a driver failure from HTTP error bodies

  `looksLikeInternalErrorLeak` recognised SQLite's `SQLITE_ERROR: no such table: sys_metadata`
  but not the Postgres phrasing of the same condition, `relation "sys_metadata" does not exist`.
  The result was that one failure disclosed a physical table name or not depending on which
  engine was underneath, from every boundary that applies the predicate — `HttpDispatcher.error`,
  the declarative endpoint executor, the dispatcher plugin, the direct-mount package door and the
  Hono auth-config route.

  The predicate now also recognises, for the engines this repo actually runs:

  - Postgres `relation "…" does not exist` and `column "…" does not exist` (42P01/42703), which
    covers the `… of relation "…"` sub-object family as a superstring;
  - Postgres `permission denied for table|relation|sequence|database …` (42501);
  - SQLite/libsql `no such table:` / `no such column:` in their bare, un-prefixed form.

  Each phrasing is anchored on the driver's own template — a quoted identifier, or the trailing
  colon — never on the bare tail, so ordinary business messages such as "user does not exist" are
  still returned to the caller unchanged. The predicate is applied only where the outcome is
  already a 5xx, and the full text still reaches the server log and the error reporter.

- 08f93bc: fix(auth): `organization/create` gates on the authoritative `OS_TENANCY_POSTURE`, not the demoted `OS_MULTI_ORG_ENABLED` (#5233)

  A deployment configured the documented way — `OS_TENANCY_POSTURE=isolated` (or
  `group`), legacy boolean unset — mounted the entire organization wall and still
  answered `403 Creating additional organizations is disabled on this deployment.`
  to `POST /api/v1/auth/organization/create`. Org-less users had no way to create
  their workspace, so the guided "Create your workspace" path was a dead end.

  ADR-0105 D1 made `OS_TENANCY_POSTURE` the canonical knob and demoted
  `OS_MULTI_ORG_ENABLED` to a back-compat _input_ of `resolveTenancyPosture()`.
  Two sites in `AuthManager` kept reading the demoted boolean directly, so both
  reported "single-org" on a deployment that had asked for a wall and got one:

  - `organizationHooks.beforeCreateOrganization` — the 403 above. It now judges
    `postureEnforcesWall(resolveTenancyPosture())`, matching the knob `serve.ts`'s
    own ADR-0093 D5 boot guard keys on. Intent is unchanged (single-org still
    refuses); only the knob is corrected.
  - `/auth/config`'s `features.multiOrgEnabled` — its no-tenancy-service fallback
    read the same boolean. It now falls back to the resolved posture, so a lean
    embedding advertises the capability its own gate allows.

  **No configuration change is needed anywhere.** Deployments that set only
  `OS_MULTI_ORG_ENABLED=true` keep working unchanged — `resolveTenancyPosture()`
  falls back to it — and the `OS_TENANCY_POSTURE=isolated` + `OS_MULTI_ORG_ENABLED=true`
  workaround people used to unblock themselves stays valid. Deployments that set
  only `OS_TENANCY_POSTURE` can now drop the redundant boolean.

  `resolveMultiOrgEnabled()`'s doc comment in `@objectstack/types` — which still
  instructed "the auth manager's `/auth/config` feature flag and org-create guard
  … MUST call this", written before the demotion — now says the opposite: ask the
  posture, and never gate on this boolean. Its behaviour is unchanged.

- 9881074: fix(batch): the background walks seek instead of counting, so they stop skipping rows (#4363)

  #4363 made a single paged read a partition of its result set. It could not make
  a _walk_ one: seven background scans paged with a growing `offset` while writing
  to the very rows they were reading, and an offset counts into a set those writes
  are changing. Rows slide past the cursor and are never visited.

  That is not a slow page in any of these — it is a wrong answer wearing the shape
  of a clean run:

  - **`rebuildApproverIndex`** built its desired state by walking
    `sys_approval_request WHERE status = 'pending'` with no `orderBy` at all, then
    **deleted** every index row that state did not explain. A skipped request
    meant an approver silently dropped from someone's queue. (The loop beside it
    ordered by `created_at` — not unique, so its pages were never a partition
    either.)
  - **`verifyFileReferences`** decides which files nothing references. A record it
    never visits is reported as an unreferenced file.
  - **`backfillFileReferences`** and the **pinyin companion backfill** rewrite
    each row they read, so their own writes were shifting the set out from under
    the cursor. Records were left unconverted and unsearchable by a run that
    reported success.
  - **`scanValueShapes`** exists to vouch that no stored value is off-shape, and
    it opens a migration gate on that evidence.

  All of them now go through `keysetWalk` (`@objectstack/types`): order by a
  unique key, and seek past the last one instead of counting from the start. A
  row's key does not move when the row is updated, and cannot be shifted when
  another is deleted, so the walk is stable under exactly the mutation these
  functions perform. It is also O(n) rather than O(n²/page) — measured on
  Postgres over 2M rows, deep pages cost ~1.1 s by offset against ~0.09 s by seek.

  One deliberate non-conversion: the REST **export** stream keeps its offset. It
  honors a caller-chosen sort, and a keyset walk would have to re-order the export
  by `id` to seek — changing what the user asked for to fix a cost. Its pages are
  already a partition since #4363; only the depth cost remains.

  `keysetWalk` merges the cursor with `$and` rather than spreading it into the
  caller's filter, so a walk whose own `where` constrains the key column
  (`{ id: { $in: [...] } }`) keeps that constraint instead of having it silently
  overwritten. When a `max` cap is set it reads one row beyond the cap to tell
  "the cap stopped us" from "the source ended exactly there" — without that, a
  walk that read everything still reports `truncated`, and a caller acting on it
  goes looking for rows that were never withheld.

  The storage suites' fake engines now **throw** on an `offset` instead of serving
  one, so the conversion is pinned rather than merely passing.

- 39eb01b: fix(runtime,cli,types): `os migrate` and the dev runtime now share one `__search` companion schema view (#3955)

  On a zh-locale deployment the dev runtime provisions the hidden `__search`
  pinyin companion column (ADR-0098) on every eligible object, but the
  `os migrate plan`/`apply` boot went through `createStandaloneStack`, which
  never derived the locale-gated pinyin decision from the compiled artifact.
  Its metadata therefore lacked every companion column, and `migrate plan`
  reported each live `__search` column of a dev-created database as a
  destructive orphan — with `--allow-destructive` as the printed remediation,
  which would have dropped live feature columns.

  - `@objectstack/types`: new `collectConfiguredLocales(i18n)` and
    `stampSearchPinyinEnabled(i18n)` — the single resolve-and-stamp helper for
    `OS_SEARCH_PINYIN_ENABLED`. An explicit env value still wins; only a
    positive locale-derived decision is stamped.
  - `@objectstack/runtime`: `createStandaloneStack` stamps the decision from
    the artifact's `i18n` before any plugin constructs a `SchemaRegistry`, and
    surfaces `i18n` on its result like `requires`/`objects`/`manifest`.
  - `@objectstack/cli`: the `serve`/`dev` boot now stamps through the same
    shared helper (behaviour unchanged), so create/serve and plan/apply cannot
    compute different schema views of the same source tree.

  A fresh CLI-created database is now also born with the same `__search`
  columns the dev runtime would provision, instead of acquiring them on the
  next dev boot.

- 694c350: fix(drivers): a `conflictKeys` upsert with no backing unique index refuses legibly on **Postgres** too, not only SQLite (#8567)

  `SqlDriver.upsert` recognised "the `ON CONFLICT` target is not backed by a
  PRIMARY KEY or UNIQUE index" on **SQLite only** (#8445). `driver-sql` serves
  three dialects, so on Postgres the raw driver error still escaped: `mapDataError`
  fell through to its default branch and served the thrown message as the whole
  response body — and that message is the **statement**, with no `code` for any
  client to branch on.

  **What a Postgres caller got, and now gets.** Measured against a real
  PostgreSQL 16.13 through the same knex + `pg` path the driver uses:

  ```
  before:  code=42P10  status=undefined
           message=insert into "plain" ("email", "id", "title") values ($1, $2, $3)
                   on conflict ("email") do update set "title" = excluded."title"
                   - there is no unique or exclusion constraint matching the ON CONFLICT specification

  after:   code=VALIDATION_ERROR  status=400
           message=Cannot upsert into "plain" on conflict keys ("email"): no PRIMARY KEY or
                   UNIQUE index backs them, … Fix by declaring the column(s) "unique: true" …
  ```

  The accept/reject set does not move: the same upserts fail, they fail legibly.
  The server's own sentence is preserved on the error's `cause`, which no error
  mapper puts on the wire, so an operator debugging the table keeps the ground
  truth while the caller stops receiving SQL text.

  **One clause of the refusal wording changed, on both faces.** "…and SQLite
  refuses the statement" is now "…and **the database** refuses the statement".
  Once recognition covers Postgres, naming SQLite points a Postgres operator at
  the wrong engine. `driver-turso`'s remote-face copy moved in the same commit —
  the two are held word-for-word identical (#5240) by #8568's cross-face parity
  pin. No other sentence of the refusal changed.

  **Recognition is now a named, shared predicate.**
  `isUnbackedConflictTargetError` is exported from `@objectstack/types` beside
  `isUniqueViolationError`, carrying one measured message limb per dialect that
  can raise the condition. ⚠️ It is deliberately a **separate** predicate:
  `isUniqueViolationError` answers the opposite condition (an index exists and the
  row violated it), and a merged one would report a working constraint as a
  missing one.

  **MySQL is unaffected, by measurement rather than omission.** knex compiles
  `onConflict(...).merge(...)` on that dialect to `ON DUPLICATE KEY UPDATE`, which
  takes no conflict target — the named keys never leave the process, so the server
  is never asked to find an index for them and the condition cannot arise. The
  compiled statement is pinned; the live MySQL cell is reported as un-run rather
  than passing vacuously.

- 88f9d94: fix(types,rest): one named unique-violation predicate — a MySQL conflict is 409 UNIQUE_VIOLATION, not 500 (#6250)

  **On MySQL, every unique-constraint conflict came back as `500 INTERNAL_ERROR`.**
  The API contract registers `UNIQUE_VIOLATION` as a 409 code
  (`packages/spec/src/api/error-code-ledger.zod.ts`), so a front end had no way to
  tell "this email is already taken" from "the server fell over" — no retry advice,
  no field to point at, and a 5xx in the operator's dashboards for what is an
  ordinary client outcome. SQLite and Postgres deployments never saw it, which is
  why it survived: their conflict prose happens to contain the words the mapping
  looked for.

  **Cause: the conflict verdict was nested inside a leak heuristic.** REST's 409
  branch lived inside the true-branch of `looksLikeInternalErrorLeak()`, keyed on
  the substrings `unique constraint` / `unique violation`. MySQL says
  `ER_DUP_ENTRY: Duplicate entry '…' for key '…'`, which matches no limb of that
  heuristic, so the conflict never reached the `if` at all and fell out of the
  terminal `UNCLASSIFIED_FAULT`. Two unrelated questions — "is this a conflict?"
  and "would echoing this text leak internals?" — had been fused into one, and
  MySQL is where they disagree.

  Measured on the previous release, through the real error mapper:

  ```
  mysql,    bare message       500 INTERNAL_ERROR  →  409 UNIQUE_VIOLATION
  mysql,    knex-wrapped SQL   500 DATABASE_ERROR  →  409 UNIQUE_VIOLATION
  postgres, SQLSTATE only      500 INTERNAL_ERROR  →  409 UNIQUE_VIOLATION
  sqlite,   message            409 UNIQUE_VIOLATION   (unchanged)
  postgres, message            409 UNIQUE_VIOLATION   (unchanged)
  ```

  So the hole was never MySQL-only: the mapping read one of the two channels
  drivers use. A Postgres error carrying SQLSTATE `23505` with unremarkable prose
  was a 500 as well.

  **New: `isUniqueViolationError(error)`, exported from `@objectstack/types`.** One
  named predicate replaces the substring test, reading every channel a driver
  uses — `code` (`23505` / `ER_DUP_ENTRY` / `SQLITE_CONSTRAINT_UNIQUE`), `errno`
  (`1062`), the message, and one step down the `cause` chain that pool and
  query-builder layers wrap with. Its vocabulary is the union of the four
  hand-written copies the repo already carried, so routing REST through it cannot
  narrow any verdict clients rely on today; an unrecognised error is never a
  conflict, because a false 409 tells an SDK not to retry and points the user at a
  value that is fine.

  **The internal-leak classifier is byte-identical.** The fix hoists the conflict
  question out of it rather than widening its criteria, so nothing else it guards
  is reclassified as safe-to-expose. And the 409 body is fixed text: MySQL embeds
  the offending user data in its message (`Duplicate entry 'a@b.com' …`) and
  Postgres the index and column names, none of which reaches the client. The full
  driver text still reaches the server log.

  No action needed. Clients that already handled `409 UNIQUE_VIOLATION` on SQLite
  and Postgres now receive it on MySQL too.

- Updated dependencies [50616d9]
- Updated dependencies [430dcc2]
- Updated dependencies [6a67d7a]
- Updated dependencies [333a374]
- Updated dependencies [9fe9c1d]
- Updated dependencies [3d5c090]
- Updated dependencies [e5bd768]
- Updated dependencies [08b5a3d]
- Updated dependencies [e027b3e]
- Updated dependencies [e6ac4bd]
- Updated dependencies [c2429b0]
- Updated dependencies [445a0c2]
- Updated dependencies [d99aeb3]
- Updated dependencies [f6609e6]
- Updated dependencies [4727eb8]
- Updated dependencies [a70358a]
- Updated dependencies [0ecc656]
- Updated dependencies [06772eb]
- Updated dependencies [d4e0809]
- Updated dependencies [80334c7]
- Updated dependencies [f63cd09]
- Updated dependencies [97e7e3c]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [5823d59]
- Updated dependencies [3140f9c]
- Updated dependencies [9500ba4]
- Updated dependencies [fa3d0cf]
- Updated dependencies [af5a224]
- Updated dependencies [71f76e1]
- Updated dependencies [37b1346]
- Updated dependencies [99736a0]
- Updated dependencies [fe67e34]
- Updated dependencies [fdb4f50]
- Updated dependencies [270650f]
- Updated dependencies [3aef718]
- Updated dependencies [1bd5652]
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [8828b9e]
- Updated dependencies [1ea6bce]
- Updated dependencies [c1dcacd]
- Updated dependencies [ad303ed]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [2d3e255]
- Updated dependencies [a8940e4]
- Updated dependencies [7d7521f]
- Updated dependencies [5dc4d02]
- Updated dependencies [f724f69]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [53068c1]
- Updated dependencies [ee58392]
- Updated dependencies [f16e54e]
- Updated dependencies [06be54e]
- Updated dependencies [28ad90e]
- Updated dependencies [76d74ec]
- Updated dependencies [201b31f]
- Updated dependencies [e6b1b69]
- Updated dependencies [259459d]
- Updated dependencies [3f7f14e]
- Updated dependencies [e2616e0]
- Updated dependencies [6fdc5c6]
- Updated dependencies [8b9d71e]
- Updated dependencies [05154a1]
- Updated dependencies [33f5e23]
- Updated dependencies [259af21]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [978fed2]
- Updated dependencies [cfc293f]
- Updated dependencies [587fc91]
- Updated dependencies [de70b42]
- Updated dependencies [9b6fe7c]
- Updated dependencies [fb3d99b]
- Updated dependencies [1986594]
- Updated dependencies [6968885]
- Updated dependencies [eaed61f]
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
- Updated dependencies [820eff9]
- Updated dependencies [a6c3f38]
- Updated dependencies [debc23a]
- Updated dependencies [0f8ad09]
- Updated dependencies [553a47f]
- Updated dependencies [43a7a8d]
- Updated dependencies [a98085f]
- Updated dependencies [20b1a9e]
- Updated dependencies [344a22a]
- Updated dependencies [4827e91]
- Updated dependencies [8d895ff]
- Updated dependencies [86f7a20]
- Updated dependencies [a3a884d]
- Updated dependencies [cfed092]
- Updated dependencies [203a449]
- Updated dependencies [8f9689f]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [f6472d7]
- Updated dependencies [57a3bb3]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [e8dc61e]
- Updated dependencies [9c82146]
- Updated dependencies [5f9a987]
- Updated dependencies [744b8f5]
- Updated dependencies [ac37fc6]
- Updated dependencies [2f3e793]
- Updated dependencies [4820f55]
- Updated dependencies [462d9c4]
- Updated dependencies [78caf51]
- Updated dependencies [7d21581]
- Updated dependencies [37785ed]
- Updated dependencies [62a789b]
- Updated dependencies [2e284b2]
- Updated dependencies [d8e8d9c]
- Updated dependencies [789ad63]
- Updated dependencies [f2445c9]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [2af1988]
- Updated dependencies [1b49eaf]
- Updated dependencies [ae31a19]
- Updated dependencies [e0f300b]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [db02d47]
- Updated dependencies [b5bdf48]
- Updated dependencies [23338c3]
- Updated dependencies [12a19a8]
- Updated dependencies [5b843fb]
- Updated dependencies [62b6a2f]
- Updated dependencies [7e5af5c]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [9d1d9c7]
- Updated dependencies [8140915]
- Updated dependencies [a019e52]
- Updated dependencies [e8f8f6c]
- Updated dependencies [41dcda3]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [64fc6d5]
- Updated dependencies [b4487aa]
- Updated dependencies [1007379]
- Updated dependencies [65ca83a]
- Updated dependencies [0bfdf46]
- Updated dependencies [947d4f9]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e5bd2f6]
- Updated dependencies [e650d67]
- Updated dependencies [04476e7]
- Updated dependencies [67bf2e2]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [c6d1cb4]
- Updated dependencies [6513c17]
- Updated dependencies [36030ff]
- Updated dependencies [79228cd]
- Updated dependencies [6117f7b]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [2c1988c]
- Updated dependencies [9ca2d85]
- Updated dependencies [c13350b]
- Updated dependencies [891d345]
- Updated dependencies [c8124e5]
- Updated dependencies [a52e2ef]
- Updated dependencies [5293114]
- Updated dependencies [376a061]
- Updated dependencies [c142ced]
- Updated dependencies [211abdb]
- Updated dependencies [b3363e9]
- Updated dependencies [eda599e]
- Updated dependencies [a1a4140]
- Updated dependencies [7c7e246]
- Updated dependencies [2ef1807]
- Updated dependencies [f35cdc5]
- Updated dependencies [d03fe25]
- Updated dependencies [217e2e6]
- Updated dependencies [2672f85]
- Updated dependencies [20bc357]
- Updated dependencies [11066f6]
- Updated dependencies [916af17]
- Updated dependencies [84c86fb]
- Updated dependencies [2a2a9fb]
- Updated dependencies [86a71d1]
- Updated dependencies [c001422]
- Updated dependencies [77022a9]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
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
- Updated dependencies [f505689]
- Updated dependencies [d9fa683]
- Updated dependencies [606d577]
- Updated dependencies [4384921]
- Updated dependencies [e2798fa]
- Updated dependencies [3c628ce]
- Updated dependencies [c2d9098]
- Updated dependencies [0fd8556]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [ac471a0]
- Updated dependencies [60ae58e]
- Updated dependencies [7f62706]
- Updated dependencies [667fa44]
- Updated dependencies [37e38d1]
- Updated dependencies [e906126]
- Updated dependencies [ce92674]
- Updated dependencies [08363a0]
- Updated dependencies [444de5b]
- Updated dependencies [a227ed7]
- Updated dependencies [7cb922e]
- Updated dependencies [1d22114]
- Updated dependencies [1eb13a0]
- Updated dependencies [c52e608]
- Updated dependencies [9613396]
- Updated dependencies [3f7b4ff]
- Updated dependencies [74155c7]
- Updated dependencies [b5f9397]
- Updated dependencies [ed77493]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [58a03d2]
- Updated dependencies [2bacd1a]
- Updated dependencies [e47b342]
- Updated dependencies [4c54037]
- Updated dependencies [dc530b4]
- Updated dependencies [9f601e8]
- Updated dependencies [6a9dec6]
- Updated dependencies [0f7157b]
- Updated dependencies [4dc1c7d]
- Updated dependencies [d9bef45]
- Updated dependencies [4dfd002]
- Updated dependencies [f549a0d]
- Updated dependencies [51c5227]
- Updated dependencies [82da264]
- Updated dependencies [77be690]
- Updated dependencies [4ed7ed4]
- Updated dependencies [9b9b70f]
- Updated dependencies [f5a9bc2]
- Updated dependencies [e59786e]
- Updated dependencies [2fa4ca1]
- Updated dependencies [bcf1112]
- Updated dependencies [baeb4f0]
- Updated dependencies [29488cc]
- Updated dependencies [881a3cc]
- Updated dependencies [f5a2320]
- Updated dependencies [ad6317b]
- Updated dependencies [811c30c]
- Updated dependencies [a4a85c8]
- Updated dependencies [859cb83]
- Updated dependencies [07a4e26]
- Updated dependencies [9774b78]
- Updated dependencies [8a88885]
- Updated dependencies [deb538f]
- Updated dependencies [b49ccfd]
- Updated dependencies [5b89711]
- Updated dependencies [85d95e7]
- Updated dependencies [08cd163]
- Updated dependencies [0c8a22f]
- Updated dependencies [5f7669e]
- Updated dependencies [becbe53]
- Updated dependencies [b127c8b]
- Updated dependencies [763931e]
- Updated dependencies [ec975f1]
- Updated dependencies [168f60f]
- Updated dependencies [b07d829]
- Updated dependencies [de9af8a]
- Updated dependencies [eb4204b]
- Updated dependencies [a80302a]
- Updated dependencies [a648e96]
- Updated dependencies [a47ac06]
- Updated dependencies [e4c61a7]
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
- Updated dependencies [d9971d3]
- Updated dependencies [7dc1067]
- Updated dependencies [4f13be2]
- Updated dependencies [a41ba5c]
- Updated dependencies [189854c]
- Updated dependencies [0e3a226]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
- Updated dependencies [bf0ae99]
- Updated dependencies [abeb375]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [61cc079]
- Updated dependencies [0e96e46]
- Updated dependencies [c1d44f7]
- Updated dependencies [59b794f]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [fc3a36a]
- Updated dependencies [ab9fb5c]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [042b9ee]
- Updated dependencies [f985b3f]
- Updated dependencies [795b6e1]
- Updated dependencies [d52d4fe]
- Updated dependencies [742cebb]
- Updated dependencies [175d789]
- Updated dependencies [f549a0d]
- Updated dependencies [427344c]
- Updated dependencies [8af76ae]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [b85cc54]
- Updated dependencies [a36db28]
- Updated dependencies [7a8476f]
- Updated dependencies [518ca7a]
- Updated dependencies [41642b0]
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9a4932a]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [9e2caf3]
- Updated dependencies [4856789]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [c3f4916]
- Updated dependencies [55dbbba]
- Updated dependencies [33e0385]
- Updated dependencies [dac6a08]
- Updated dependencies [72c3c86]
- Updated dependencies [2d8dba3]
- Updated dependencies [7f1a635]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [f9fc874]
- Updated dependencies [d62f8eb]
- Updated dependencies [d0a5ceb]
- Updated dependencies [a7586cd]
- Updated dependencies [4c5e80e]
- Updated dependencies [4b5702a]
- Updated dependencies [011b386]
- Updated dependencies [e18a162]
- Updated dependencies [394b7a1]
- Updated dependencies [ce92674]
- Updated dependencies [cf2c9b7]
- Updated dependencies [d127ff0]
- Updated dependencies [36d90fc]
- Updated dependencies [7777e8f]
- Updated dependencies [9b86cf6]
- Updated dependencies [d063a96]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [677b591]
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
- Updated dependencies [507b92a]
- Updated dependencies [b508244]
- Updated dependencies [df95346]
- Updated dependencies [3dede58]
- Updated dependencies [c6b6bb4]
- Updated dependencies [594508e]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [0045682]
- Updated dependencies [7309c81]
- Updated dependencies [2f59da0]
- Updated dependencies [d56012f]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [9051802]
- Updated dependencies [20bc1ec]
- Updated dependencies [1c625ca]
- Updated dependencies [2f8328c]
- Updated dependencies [2a6c279]
- Updated dependencies [8c8f0df]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [90c2b15]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [08863dd]
- Updated dependencies [f293d45]
- Updated dependencies [56664f5]
- Updated dependencies [71f205d]
- Updated dependencies [f067930]
- Updated dependencies [414395b]
- Updated dependencies [42eeb7d]
- Updated dependencies [31cbe90]
- Updated dependencies [6b7129a]
- Updated dependencies [97ace2a]
- Updated dependencies [26e1029]
- Updated dependencies [0a936ea]
- Updated dependencies [90bbf25]
- Updated dependencies [023c00b]
- Updated dependencies [eb91eba]
- Updated dependencies [42da73d]
- Updated dependencies [01e124d]
- Updated dependencies [ef7b5ef]
- Updated dependencies [9514767]
- Updated dependencies [8f20201]
- Updated dependencies [155507e]
- Updated dependencies [643b7c7]
- Updated dependencies [7bba90b]
- Updated dependencies [8813b90]
- Updated dependencies [108ba8d]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [7ce02eb]
- Updated dependencies [b4ad984]
- Updated dependencies [a9f32df]
- Updated dependencies [aeb9b27]
- Updated dependencies [7d27da0]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [7e05d8e]
- Updated dependencies [8f1851e]
- Updated dependencies [61ea810]
- Updated dependencies [2233a85]
- Updated dependencies [67452d1]
- Updated dependencies [089767f]
- Updated dependencies [a13827e]
- Updated dependencies [66d99ec]
- Updated dependencies [cb43296]
- Updated dependencies [b61afc1]
- Updated dependencies [79021fc]
- Updated dependencies [7733604]
- Updated dependencies [40e420f]
- Updated dependencies [62dd69a]
- Updated dependencies [d13004a]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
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
- Updated dependencies [4cc4fb7]
- Updated dependencies [97b6658]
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
- Updated dependencies [3eb1b2b]
- Updated dependencies [9c93465]
- Updated dependencies [a34fd2e]
- Updated dependencies [ebb209c]
- Updated dependencies [76bcb83]
- Updated dependencies [59b85c0]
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
- Updated dependencies [31e0be9]
- Updated dependencies [4bfd455]
- Updated dependencies [ffd2ce2]
- Updated dependencies [2a44c1d]
- Updated dependencies [7084313]
- Updated dependencies [f07808c]
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [62f8017]
- Updated dependencies [32ff033]
- Updated dependencies [a831df1]
- Updated dependencies [f752ee3]
- Updated dependencies [a1b61e0]
- Updated dependencies [cd6b9f2]
- Updated dependencies [2cb6d3c]
- Updated dependencies [af2a095]
- Updated dependencies [5ac93d4]
- Updated dependencies [695cfbd]
- Updated dependencies [0e043d8]
- Updated dependencies [93f267f]
- Updated dependencies [7445149]
- Updated dependencies [ec796d5]
- Updated dependencies [071d0dc]
- Updated dependencies [0024abf]
- Updated dependencies [8dd98bf]
- Updated dependencies [e87fea1]
- Updated dependencies [c65e529]
- Updated dependencies [0848bea]
- Updated dependencies [d51bed2]
- Updated dependencies [dadd1ad]
- Updated dependencies [acbf364]
- Updated dependencies [3ca34c1]
- Updated dependencies [7adc841]
- Updated dependencies [239c3a3]
- Updated dependencies [b8b3c64]
- Updated dependencies [2f2e63c]
- Updated dependencies [4845f85]
- Updated dependencies [486d526]
- Updated dependencies [94a0bbc]
- Updated dependencies [d6bfb3d]
- Updated dependencies [8a9c079]
- Updated dependencies [7b005b4]
- Updated dependencies [cc3555e]
- Updated dependencies [a2266a6]
- Updated dependencies [d25a0ec]
- Updated dependencies [89d7b35]
- Updated dependencies [94f7b6a]
- Updated dependencies [5c94f83]
- Updated dependencies [ea936f3]
- Updated dependencies [0c0fbd9]
- Updated dependencies [667b83e]
- Updated dependencies [f3141d8]
- Updated dependencies [7687f7b]
- Updated dependencies [5a84d41]
- Updated dependencies [fd3013a]
- Updated dependencies [85ec26d]
- Updated dependencies [73e576f]
- Updated dependencies [f6476fc]
- Updated dependencies [69ac82c]
- Updated dependencies [4ac12ef]
- Updated dependencies [833ed84]
- Updated dependencies [a18abf3]
- Updated dependencies [c6a4eeb]
- Updated dependencies [1659072]
- Updated dependencies [f450ae7]
- Updated dependencies [abceb0d]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [c5a5996]
- Updated dependencies [0c302a7]
- Updated dependencies [b88f5e8]
- Updated dependencies [65a3a84]
- Updated dependencies [6633337]
- Updated dependencies [21676eb]
- Updated dependencies [e9cb9ab]
- Updated dependencies [42cc219]
- Updated dependencies [d7e0b42]
- Updated dependencies [3510e4a]
- Updated dependencies [f00d8d4]
- Updated dependencies [5326b36]
- Updated dependencies [aa4b90d]
- Updated dependencies [ccd9397]
- Updated dependencies [503be86]
- Updated dependencies [54299ca]
- Updated dependencies [ae490ef]
- Updated dependencies [e124711]
- Updated dependencies [dc61def]
- Updated dependencies [bca935b]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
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
- Updated dependencies [6f23667]
- Updated dependencies [cde1975]
- Updated dependencies [0bc685a]
- Updated dependencies [20526f5]
- Updated dependencies [efedd28]
- Updated dependencies [5d21a48]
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
- Updated dependencies [60b672e]
- Updated dependencies [6b441a8]
- Updated dependencies [ce0cfe9]
- Updated dependencies [04f1182]
- Updated dependencies [be87153]
- Updated dependencies [dd0f681]
- Updated dependencies [60f0dd8]
- Updated dependencies [a87c5cd]
- Updated dependencies [a47f338]
- Updated dependencies [b3a3d83]
- Updated dependencies [7a55913]
- Updated dependencies [35accbf]
- Updated dependencies [6038de7]
- Updated dependencies [fc5f536]
- Updated dependencies [5647006]
- Updated dependencies [e654bfd]
- Updated dependencies [01a7337]
- Updated dependencies [b45c71e]
- Updated dependencies [f8cfbb4]
- Updated dependencies [6e6c872]
- Updated dependencies [2598216]
- Updated dependencies [11949fc]
- Updated dependencies [2c7e62d]
- Updated dependencies [eb95d97]
- Updated dependencies [b098b0e]
- Updated dependencies [4d00b13]
- Updated dependencies [1363084]
- Updated dependencies [fa5758e]
- Updated dependencies [38f7e4f]
- Updated dependencies [eb7613c]
- Updated dependencies [c57f3cf]
- Updated dependencies [ecc9110]
- Updated dependencies [e4c2dc8]
- Updated dependencies [97faca3]
- Updated dependencies [57bab76]
- Updated dependencies [c89d18c]
- Updated dependencies [1bd2795]
- Updated dependencies [f7bd4e2]
- Updated dependencies [361bd5b]
- Updated dependencies [aac90a5]
- Updated dependencies [3da3da5]
- Updated dependencies [1e6ab15]
- Updated dependencies [b90086a]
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
- Updated dependencies [8b50cb3]
- Updated dependencies [a0fdc56]
- Updated dependencies [b95577a]
- Updated dependencies [0dcbc11]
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
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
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
- Updated dependencies [32386f8]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
- Updated dependencies [41610f6]
- Updated dependencies [69f1dfd]
- Updated dependencies [bbe05de]
- Updated dependencies [355e951]
- Updated dependencies [a1dd1e4]
- Updated dependencies [dadb43f]
  - @objectstack/spec@17.0.0

## 17.0.0-rc.6

### Minor Changes

- 91cefb8: refactor(types,rest,metadata,analytics): Postgres 的 `"x" of relation "y"` 短语收归一处，三个包不再各修一遍同一个超串洞（#6615）

  Postgres 把「关系内部某个子对象」的失败写成 `column "label" of relation "sys_team" does not exist`——里面**逐字包含**一句合法的「表不存在」短语 `relation "sys_team" does not exist`，含义却相反：关系正因为存在才被点名。任何对「这句话是不是在说表没了」的正则收紧都消不掉这个匹配，短语确实在里面；唯一的修法是**先问更具体的问题**。所以修的是**顺序**，不是模式。

  正因为如此，这个短语被分三次教给了这个仓库，分属三个包、三个 PR，其中两次是在别处已经踩过同一个洞之后：`@objectstack/rest` 的 `mapDataError`（#5352）、`@objectstack/service-analytics` 的缺列扣除（#6035 / PR #6346）、`@objectstack/metadata` 的 `MISSING_TABLE.excludes`（#6347 / PR #6613）。本次把它收进 `@objectstack/types`，与 `isUniqueViolationError`（#6250）和 `isModuleNotFoundError`（framework#3265）同一个理由与同一个位置。

  **两种宽度，故意保留成两个导出。** 三个消费者要的并不是同一条正则，差别也不是随手写的，而是**每个站点哪个方向的误差是安全的**：

  - `matchMissingColumnOfRelation(message)` —— 严格提取器，锚定 Postgres 的 errmsg 模板 `column "%s" of relation "%s" does not exist`，返回列名。`rest` 用它把 42703 答成 `400 INVALID_FIELD` 而不是 `404`；`service-analytics` 用它在分类前扣除缺列。这两处**过宽**会把真正缺失的表变成硬失败、回退 #5033 刻意保留的宽容，**漏匹配**只是让消息含糊一点——所以必须严格。
  - `isRelationSubObjectPhrase(message)` —— 宽检测器，丢掉 `column` / `[a-z0-9_]+` / `does not exist` 三个锚点：任意子对象、任意带引号标识符、任意判词。`metadata` 用它做排除。这一处**过宽**只会把良性判定变成响亮判定，**漏匹配**却会让 `event_seq` 从 1 重新开始、撞进一张已有行的历史表——方向正好相反。

  把两者合并成一条正则，无论哪种宽度胜出都会对其中一个调用方是错的；这是卡片记录在案的风险，两个导出即为此而设，理由是承重的而非风格的。仓库里第四份拷贝（`service-analytics` 测试内用于守护 fixture 的那条正则）同时收编：它本是为「两张面孔别对不上」而写，却把断言打在其中一面的私有复述上，因而正是它要防的漂移。

  行为逐字保持不变：搬进来的两条模式与原站点逐字节相同。`@objectstack/service-analytics` 因此新增一条对 `@objectstack/types` 的依赖边——这是本次唯一的依赖变化，构造上无环（`@objectstack/types` 只依赖 `@objectstack/spec`，后者无仓内依赖），且仓库 73 个包中已有 25 个、16 个 service 中已有 5 个携带同一条边。

- 129b378: fix(types,rest): one named answer for "which column conflicted" — an index name is never returned as one (#6544)

  #6250 retired four private "is this a unique violation?" vocabularies into
  `isUniqueViolationError`. It left the harder half of the question behind: the
  import runner's `sanitizeRowError` still carried its own three-dialect regex
  chain, because it does **more** than answer yes/no — it names the offending
  column so the importer can say _"A record with this `email` already exists."_
  This lands that second answer as a shared export and migrates the last private
  copy onto it.

  **New — `uniqueViolationColumn(error)` in `@objectstack/types`** (`string |
undefined`), sibling to `isUniqueViolationError` and gated on it, reading the
  same channels one step down the same bounded `cause` chain, plus
  node-postgres' `detail` field.

  **Its contract, per the maintainer's 2026-08-08 ruling: a value comes back only
  when the identifier the driver printed is determinably a COLUMN.** When a
  dialect names an _index_ instead — MySQL's `Duplicate entry … for key
'idx_email_unique'`, Postgres' `violates unique constraint "sys_user_email_key"`,
  SQLite's `UNIQUE constraint failed: index 'x'` — the answer is `undefined`,
  never the index name. Callers render this into a form field, and an index name
  mistaken for a column points the user at a field that does not exist, whereas
  `undefined` degrades to generic copy. A **composite** key (`Key (tenant_id,
email)=(…)`) is `undefined` for the same reason: there is no single offending
  column, and naming the first is the same class of wrong answer.

  **⚠️ User-visible change on MySQL imports.** MySQL's duplicate-entry message
  names the index and never the column, so the importer no longer names a column
  there: rows that used to read _"A record with this `idx_email_unique` already
  exists."_ — or, on MySQL 8's table-qualified `for key 'sys_user.email'`, a
  plausible-looking _`email`_ that was still an index name — now read **"A record
  with this value already exists."** That is deliberate and is the accepted cost
  of the ruling. The conflict is still recognised as a conflict; only the naming
  narrowed.

  Three smaller import messages improve in the same move, all previously wrong
  rather than merely vague:

  - SQLite's expression/partial-index form used to render as _"A record with this
    **index** already exists."_
  - Postgres' expression index used to render the truncated fragment _"A record
    with this **lower(email** already exists."_
  - A Postgres conflict with no `DETAIL:` line used to fall through to the SQL
    backstop and echo the driver's own sentence — index name included — at the
    importer. It now gets the same generic conflict copy, which is also the exact
    wording `mapDataError` puts in the 409 `UNIQUE_VIOLATION` body, so the
    importer and the API say one thing about one condition.

  Not changed: the NOT NULL branch, the raw-SQL backstop, and every non-conflict
  message, which pass through exactly as before.

### Patch Changes

- 88f9d94: fix(types,rest): one named unique-violation predicate — a MySQL conflict is 409 UNIQUE_VIOLATION, not 500 (#6250)

  **On MySQL, every unique-constraint conflict came back as `500 INTERNAL_ERROR`.**
  The API contract registers `UNIQUE_VIOLATION` as a 409 code
  (`packages/spec/src/api/error-code-ledger.zod.ts`), so a front end had no way to
  tell "this email is already taken" from "the server fell over" — no retry advice,
  no field to point at, and a 5xx in the operator's dashboards for what is an
  ordinary client outcome. SQLite and Postgres deployments never saw it, which is
  why it survived: their conflict prose happens to contain the words the mapping
  looked for.

  **Cause: the conflict verdict was nested inside a leak heuristic.** REST's 409
  branch lived inside the true-branch of `looksLikeInternalErrorLeak()`, keyed on
  the substrings `unique constraint` / `unique violation`. MySQL says
  `ER_DUP_ENTRY: Duplicate entry '…' for key '…'`, which matches no limb of that
  heuristic, so the conflict never reached the `if` at all and fell out of the
  terminal `UNCLASSIFIED_FAULT`. Two unrelated questions — "is this a conflict?"
  and "would echoing this text leak internals?" — had been fused into one, and
  MySQL is where they disagree.

  Measured on the previous release, through the real error mapper:

  ```
  mysql,    bare message       500 INTERNAL_ERROR  →  409 UNIQUE_VIOLATION
  mysql,    knex-wrapped SQL   500 DATABASE_ERROR  →  409 UNIQUE_VIOLATION
  postgres, SQLSTATE only      500 INTERNAL_ERROR  →  409 UNIQUE_VIOLATION
  sqlite,   message            409 UNIQUE_VIOLATION   (unchanged)
  postgres, message            409 UNIQUE_VIOLATION   (unchanged)
  ```

  So the hole was never MySQL-only: the mapping read one of the two channels
  drivers use. A Postgres error carrying SQLSTATE `23505` with unremarkable prose
  was a 500 as well.

  **New: `isUniqueViolationError(error)`, exported from `@objectstack/types`.** One
  named predicate replaces the substring test, reading every channel a driver
  uses — `code` (`23505` / `ER_DUP_ENTRY` / `SQLITE_CONSTRAINT_UNIQUE`), `errno`
  (`1062`), the message, and one step down the `cause` chain that pool and
  query-builder layers wrap with. Its vocabulary is the union of the four
  hand-written copies the repo already carried, so routing REST through it cannot
  narrow any verdict clients rely on today; an unrecognised error is never a
  conflict, because a false 409 tells an SDK not to retry and points the user at a
  value that is fine.

  **The internal-leak classifier is byte-identical.** The fix hoists the conflict
  question out of it rather than widening its criteria, so nothing else it guards
  is reclassified as safe-to-expose. And the 409 body is fixed text: MySQL embeds
  the offending user data in its message (`Duplicate entry 'a@b.com' …`) and
  Postgres the index and column names, none of which reaches the client. The full
  driver text still reaches the server log.

  No action needed. Clients that already handled `409 UNIQUE_VIOLATION` on SQLite
  and Postgres now receive it on MySQL too.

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
- Updated dependencies [06be54e]
- Updated dependencies [259459d]
- Updated dependencies [3f7f14e]
- Updated dependencies [6968885]
- Updated dependencies [eaed61f]
- Updated dependencies [debe2f6]
- Updated dependencies [97b0798]
- Updated dependencies [43a7a8d]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [e8dc61e]
- Updated dependencies [2f3e793]
- Updated dependencies [d8e8d9c]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [ae31a19]
- Updated dependencies [e0f300b]
- Updated dependencies [62b6a2f]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [8140915]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e650d67]
- Updated dependencies [04476e7]
- Updated dependencies [79228cd]
- Updated dependencies [b3363e9]
- Updated dependencies [2ef1807]
- Updated dependencies [d03fe25]
- Updated dependencies [2672f85]
- Updated dependencies [11066f6]
- Updated dependencies [916af17]
- Updated dependencies [84c86fb]
- Updated dependencies [2a2a9fb]
- Updated dependencies [a2e157c]
- Updated dependencies [95c4227]
- Updated dependencies [2a61116]
- Updated dependencies [d4df105]
- Updated dependencies [e2798fa]
- Updated dependencies [0fd8556]
- Updated dependencies [74155c7]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [4c54037]
- Updated dependencies [0f7157b]
- Updated dependencies [d9bef45]
- Updated dependencies [f549a0d]
- Updated dependencies [82da264]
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
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [59b794f]
- Updated dependencies [fc3a36a]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [042b9ee]
- Updated dependencies [f549a0d]
- Updated dependencies [a36db28]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [4856789]
- Updated dependencies [c3f4916]
- Updated dependencies [33e0385]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [d0a5ceb]
- Updated dependencies [e18a162]
- Updated dependencies [d127ff0]
- Updated dependencies [9b86cf6]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [2d1ddf0]
- Updated dependencies [354b00f]
- Updated dependencies [3de535b]
- Updated dependencies [fe2e15a]
- Updated dependencies [c6b6bb4]
- Updated dependencies [2f59da0]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [08863dd]
- Updated dependencies [56664f5]
- Updated dependencies [31cbe90]
- Updated dependencies [90bbf25]
- Updated dependencies [eb91eba]
- Updated dependencies [42da73d]
- Updated dependencies [643b7c7]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [2233a85]
- Updated dependencies [62dd69a]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
- Updated dependencies [4cc4fb7]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [78f0be8]
- Updated dependencies [35f7fb4]
- Updated dependencies [a5302c7]
- Updated dependencies [7084313]
- Updated dependencies [0e043d8]
- Updated dependencies [dadd1ad]
- Updated dependencies [2f2e63c]
- Updated dependencies [486d526]
- Updated dependencies [89d7b35]
- Updated dependencies [85ec26d]
- Updated dependencies [f6476fc]
- Updated dependencies [4ac12ef]
- Updated dependencies [b88f5e8]
- Updated dependencies [42cc219]
- Updated dependencies [d7e0b42]
- Updated dependencies [3510e4a]
- Updated dependencies [aa4b90d]
- Updated dependencies [54299ca]
- Updated dependencies [dc61def]
- Updated dependencies [251e888]
- Updated dependencies [183b4c4]
- Updated dependencies [2fdb36e]
- Updated dependencies [20526f5]
- Updated dependencies [c5eef1d]
- Updated dependencies [e0f300b]
- Updated dependencies [761a0ba]
- Updated dependencies [be87153]
- Updated dependencies [60f0dd8]
- Updated dependencies [a87c5cd]
- Updated dependencies [a47f338]
- Updated dependencies [2598216]
- Updated dependencies [2c7e62d]
- Updated dependencies [eb7613c]
- Updated dependencies [ecc9110]
- Updated dependencies [f7bd4e2]
- Updated dependencies [361bd5b]
- Updated dependencies [1818998]
- Updated dependencies [09ee21c]
- Updated dependencies [f549a0d]
- Updated dependencies [3fc2e48]
- Updated dependencies [e8f435c]
- Updated dependencies [41610f6]
  - @objectstack/spec@17.0.0-rc.6

## 17.0.0-rc.5

### Patch Changes

- Updated dependencies [e8f8f6c]
- Updated dependencies [7f713b6]
- Updated dependencies [c960170]
- Updated dependencies [def5919]
- Updated dependencies [ce0cfe9]
- Updated dependencies [1363084]
  - @objectstack/spec@17.0.0-rc.5

## 17.0.0-rc.4

### Minor Changes

- 28ad90e: feat(types,cloud-connection,lint,cli): ADR-0120 17.x 收尾 —— `isolated` 安装期姿态硬门(D5e)、D5c 重拼写 advisory、成文契约扫荡与三姿态 conformance (#5081)

  ADR-0120 17.x 波的第三块,也是最后一块。前两块已在 main 上:#5212(driver 侧
  D3+D4 —— `COALESCE(organization_id, '__global__')` 物化、drift 两侧同步、重复预检)
  与 #5208(spec 词汇 `'organization'` + D5a/D5b lint)。本次补齐三件事:安装期的
  姿态决策点、剩余的成文契约、以及把「一个 app 包跑遍三种姿态」从假设变成测试。

  **D5e —— 装进 `isolated` 环境时的硬门。** 词汇本身是姿态无关的:作者说的是业务
  边界(`'organization'` 一个组织一份 / `'global'` 整个安装一份),没有任何索引形状
  读姿态。唯一的残留在一个方向上:`isolated` 下组织就是**不同客户**,此时 app 业务
  对象上的 `'global'` 唯一既跨客户过度约束,又变成跨客户的存在性预言机(S10/S14)。
  维护者裁定这是**硬门而非 advisory**:把带 `'global'` 唯一(非 `sys` 对象)的 app
  装进 `isolated` 环境会**停下来并逐索引列出**,安装者(通常是 AI agent)要么确认它
  确实是平台级的,要么改写为 `'organization'`;确认按 ADR-0104 attestation 风格
  留痕在安装清单里(`InstalledManifestEntry.globalUniqueAttestation` —— 确认了什么、
  谁确认的、何时、在哪个姿态下问的),**之后不复问**。

  - 停下的安装**什么都不留**:先于 hot-register 和任何 ledger 写入,所以作者改完
    元数据可以直接重试,不需要先卸载。
  - 逐索引确认是有牙齿的:`confirmGlobalUniques` 收 `true` 或明确的 id 数组,只确认
    其中一条仍会在剩下的那条上停住。
  - 升级引入的**新**约束会被问,老的答案继续算数。
  - 另一个姿态下给出的确认**不算同意** —— `isolated` 那个问题在 `single` 下从未被
    问过,所以按「未确认」处理(唯一不会静默放行跨客户约束的方向)。
  - ⛔ **永不做成启动期告警**(#4884 纪律)。boot 时的 rehydrate 不评估此门;门够不到
    的两类存量 —— 门禁上线前的安装、装后姿态变更的环境 —— 由 `os doctor` 与
    `os migrate plan` 的 advisory 形态覆盖。

  判定里有三条是承重的,别「简化」掉:声明索引上的裸 `unique: true` **算**(D1 说它
  就是 `'global'` 的位置式拼写,排除它等于让整个 17.x 可以靠拼写绕过);字段级
  `true` **不算**(它是 `'organization'`,永久合法);`sys_`/`base_` 对象**不算**
  (S5 那批引擎幂等键天然就是平台级的,每次安装都问一遍就是 #4884 的误报类)。

  CLI: `os package install` 新增 `--confirm-global-uniques`,并把 409 渲染成可读的
  逐条清单而不是一句 "Install failed (409)"。

  **D5c —— 遗留手写组织复合索引的 advisory。** 新规则
  `unique/legacy-organization-composite`:声明的唯一索引自己列出了组织列
  (`{ fields: ['name','organization_id'], unique: true }`)—— 这是词汇出现之前手写
  per-organization 的写法。它读起来像「每组织唯一」,物化出来却是普通复合索引,而
  SQL UNIQUE 是 NULL-distinct 的:组织列为 NULL 的行上它**什么都不约束**(#5030),
  在单组织部署上那就是每一行。改写成 `unique: 'organization'`(`fields` 原样保留,
  driver 会把已列出的组织列**就地**变成 NULL-safe 形式)正是补上这个洞的动作。
  **永远只是 advisory,永远不自动修**:老拼写永久合法、零强制 drift,而 opt-in 是
  真实的物理收紧,要走 D4 的 `recreate_index` + 重复预检。

  **D6 —— 成文契约扫荡。** `content/docs/data-modeling/indexing.mdx` 的
  §Two ways to say "unique" 全节按新词汇重写(含 `os:check` 代码块);
  `content/docs/protocol/objectql/schema.mdx` 的 §Uniqueness and tenancy 重写为
  §Uniqueness and scope —— 其中那句「单租户部署不受影响,租户列是常量,复合索引
  退化为单列索引」是 #5030 **证伪过的原话**,现已替换为 D3 的 NULL-safe 事实;
  `content/docs/deployment/cli.mdx` 的 `replace_unique_index` / `recreate_index`
  条目补上 NULL-safe 形状与重复预检;`content/docs/references/**` 经
  `gen:schema && gen:docs` 再生成,未手改。

  按 ADR-0120 Resolved #2 的非规范性引导(官方示例/脚手架/生成器在新代码中输出
  显式拼写),`skills/objectstack-data/**` 的索引与校验规则整体扫过:声明索引一律
  说清 scope,并新增一节完整讲 `'organization'` 的 NULL-safe 语义与「永远不写姿态」。
  顺带修掉那里长期使用的 `tenant_id` —— 平台的列叫 `organization_id`。
  `examples/**`、`create-objectstack` 模板与 `os generate` 经核查**根本没有声明任何
  唯一约束**,故无可扫;这是核查结论,不是遗漏。

  **三姿态 conformance(ADR §Acceptance tests)。** 同一个 fixture app 在
  `single | group | isolated` 三姿态下启动,逐 S 行用**真实的违规插入**断言 enforcement
  (S1/S2/S3/S4/S5/S6/S7/S8/S9/S11/S12),并逐姿态捕获物化出的索引键,断言三者
  **逐字节相同** —— 「没有任何索引形状读姿态」这句话一旦有两者不同就是假的。相同性
  断言配了一条正向断言(对着期望的键形状),这样「三次都什么都没建」不会读成「一致」。
  外加 ADR 只要的那一条 transition smoke:在 `single` 下建库、`isolated` 下重新打开,
  drift op 为零。

  对既有部署的影响:除新增的安装期确认外,本次不改变任何已有物化行为。字段级
  `unique: true` 一如既往合法。

- 64cd010: fix(runtime,types)!: `/analytics/query` no longer echoes RLS policy field names — the declared-server-fault withhold is shared by both HTTP boundaries (#5811)

  **Observable behaviour change — read this if you read, log, or assert on
  `error.message` from a dispatcher-plugin route.** An error that **declares a
  server fault** in the ADR-0112 envelope (`status >= 500` _and_ a non-empty
  `code`) now leaves `dispatcher-plugin.errorResponseBase` with its message
  replaced by `"Internal server error"`. It previously reached the caller verbatim
  unless it happened to _sound_ like a SQL/driver dump. This applies to every route
  that plugin mounts — `/analytics`, `/packages`, `/i18n`, `/automation`, `/auth`,
  `/notifications`, `/mcp`, … — not only the one that motivated it. Nothing a
  machine reads changed: the producer's `code` still arrives in the response
  (`error.code`, promoted there from `details` by the shared envelope builder,
  #3842), the status is untouched, and the full original text still goes to the
  server log and `errorReporter` via `__obsRecordedError`.

  ## What was wrong

  #5367 (maintainer ruling 2026-08-06) made `read-scope-sql.ts`'s ten fail-closed
  RLS lowering refusals `READ_SCOPE_COMPILE_FAILED` / 500 and taught
  `POST /analytics/dataset/query` to withhold their message, because those messages
  name the field names and comparands of an **administrator's** sharing rule:

  ```
  [read-scope-sql] unsafe field identifier "secret_policy_field" — refusing to
  build read scope (fail-closed).
  ```

  The caller never wrote that field name and must not be able to read it out of an
  error body. But the **sibling** analytics face was never closed.
  `compileScopedFilterToSql` runs on both `NativeSQLStrategy.applyReadScope` and
  `ObjectQLStrategy`'s echoed SQL, both of which serve `POST /analytics/query`,
  which exits through `dispatcher-plugin.errorResponseBase`. That exit's only
  message guard was `looksLikeInternalErrorLeak` — a heuristic over SQL/driver
  _phrasing_ — and all eleven read-scope message shapes return `false` from it.
  Measured at that boundary: **11 of 11 echoed verbatim**, at 500, with the policy
  content in `error.message`. A real reachable disclosure, not a theoretical one.

  ## What changed

  - **`@objectstack/types` gains `declaresServerFault(err)`**, exported from
    `error-leak.ts` beside `looksLikeInternalErrorLeak`. The heuristic asks whether
    a message _sounds_ internal; the declaration asks whether the producer _said
    so_. `error-leak.ts`'s own file header already states the principle — "do not
    ship driver internals to clients" is a property of the HTTP boundary, not of
    one router — and this is the second predicate that principle asks for.
  - **Both boundaries read it.** `dispatcher-plugin.errorResponseBase` gains the
    withhold (the fix); `rest-server.ts`'s `/analytics/dataset/query` catch drops
    its in-line copy of the same test in favour of the shared one. #5808 wrote that
    rule in-line on purpose — promoting a rule with one consumer is a speculative
    surface — and this is the second consumer, so it was promoted rather than
    duplicated (`#3843`/`#3867` paid for the two-implementations shape twice).
    The REST face's verdict is unchanged in every case: same `status >= 500` plus
    non-empty `code` test, over the same two fields.

  ## What deliberately did NOT change

  - ⛔ **This is not "withhold every 5xx".** #5667 kept **undeclared** 5xx errors
    legible on purpose: a bare `Error` from our own code ("no strategy can handle
    query …") is the operator's own bug report, names nothing tenant-sensitive, and
    still falls to `looksLikeInternalErrorLeak` alone. A 5xx carrying only half an
    envelope (a status with no code) is likewise still readable — inventing the
    withhold for it would be the consumer-side leniency Prime Directive #12 removes.
  - **4xx is untouched.** `declaresServerFault` requires `status >= 500`, so a
    deliberate business/validation answer can never be swallowed by it.
  - **`statusCode` is not accepted as a substitute for `status`.** `status` is the
    channel ADR-0112 declares; making a disclosure rule depend on which spelling a
    producer reached for would be the same leniency in a different place.
  - **The heuristic was not taught to recognise `[read-scope-sql]`.** That would be
    more prose sniffing — the mechanism #5352/#5367 exist to remove — and would only
    ever cover the family someone remembered to add.

  Coverage: `analytics-query-read-scope-withhold.test.ts` (runtime) drives six RLS
  policy shapes end-to-end through a **real** `AnalyticsService` on the real
  native-SQL path and the real mounted route, asserting the 500, that the whole
  serialized body contains no policy detail, that `error.code` still carries
  `READ_SCOPE_COMPILE_FAILED`, and that the full text is still on the
  `__obsRecordedError` side-channel — plus a positive control and both sides of the
  declared-vs-undeclared tiering. `error-leak.test.ts` (types) pins the predicate
  directly, including that all eleven read-scope shapes stay invisible to the
  heuristic. The REST face's existing `analytics-read-scope-refusal-envelope.test.ts`
  is green before and after, unchanged, which is the pin on the refactor.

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

### Patch Changes

- 08f93bc: fix(auth): `organization/create` gates on the authoritative `OS_TENANCY_POSTURE`, not the demoted `OS_MULTI_ORG_ENABLED` (#5233)

  A deployment configured the documented way — `OS_TENANCY_POSTURE=isolated` (or
  `group`), legacy boolean unset — mounted the entire organization wall and still
  answered `403 Creating additional organizations is disabled on this deployment.`
  to `POST /api/v1/auth/organization/create`. Org-less users had no way to create
  their workspace, so the guided "Create your workspace" path was a dead end.

  ADR-0105 D1 made `OS_TENANCY_POSTURE` the canonical knob and demoted
  `OS_MULTI_ORG_ENABLED` to a back-compat _input_ of `resolveTenancyPosture()`.
  Two sites in `AuthManager` kept reading the demoted boolean directly, so both
  reported "single-org" on a deployment that had asked for a wall and got one:

  - `organizationHooks.beforeCreateOrganization` — the 403 above. It now judges
    `postureEnforcesWall(resolveTenancyPosture())`, matching the knob `serve.ts`'s
    own ADR-0093 D5 boot guard keys on. Intent is unchanged (single-org still
    refuses); only the knob is corrected.
  - `/auth/config`'s `features.multiOrgEnabled` — its no-tenancy-service fallback
    read the same boolean. It now falls back to the resolved posture, so a lean
    embedding advertises the capability its own gate allows.

  **No configuration change is needed anywhere.** Deployments that set only
  `OS_MULTI_ORG_ENABLED=true` keep working unchanged — `resolveTenancyPosture()`
  falls back to it — and the `OS_TENANCY_POSTURE=isolated` + `OS_MULTI_ORG_ENABLED=true`
  workaround people used to unblock themselves stays valid. Deployments that set
  only `OS_TENANCY_POSTURE` can now drop the redundant boolean.

  `resolveMultiOrgEnabled()`'s doc comment in `@objectstack/types` — which still
  instructed "the auth manager's `/auth/config` feature flag and org-create guard
  … MUST call this", written before the demotion — now says the opposite: ask the
  posture, and never gate on this boolean. Its behaviour is unchanged.

- Updated dependencies [9fe9c1d]
- Updated dependencies [d4e0809]
- Updated dependencies [f724f69]
- Updated dependencies [28ad90e]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [978fed2]
- Updated dependencies [cfc293f]
- Updated dependencies [de70b42]
- Updated dependencies [fb3d99b]
- Updated dependencies [cdfbee2]
- Updated dependencies [29c6c9d]
- Updated dependencies [d21c001]
- Updated dependencies [f1cc3a3]
- Updated dependencies [ddc2527]
- Updated dependencies [553a47f]
- Updated dependencies [a3a884d]
- Updated dependencies [cfed092]
- Updated dependencies [2e284b2]
- Updated dependencies [1b49eaf]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [b5bdf48]
- Updated dependencies [a019e52]
- Updated dependencies [64fc6d5]
- Updated dependencies [947d4f9]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [6513c17]
- Updated dependencies [c142ced]
- Updated dependencies [eda599e]
- Updated dependencies [c001422]
- Updated dependencies [77022a9]
- Updated dependencies [52760bf]
- Updated dependencies [5543020]
- Updated dependencies [880d343]
- Updated dependencies [6e82972]
- Updated dependencies [4615a18]
- Updated dependencies [7f62706]
- Updated dependencies [667fa44]
- Updated dependencies [37e38d1]
- Updated dependencies [1eb13a0]
- Updated dependencies [c52e608]
- Updated dependencies [4dfd002]
- Updated dependencies [77be690]
- Updated dependencies [811c30c]
- Updated dependencies [b49ccfd]
- Updated dependencies [85d95e7]
- Updated dependencies [168f60f]
- Updated dependencies [244ca86]
- Updated dependencies [546ab3c]
- Updated dependencies [0b51bb6]
- Updated dependencies [d9971d3]
- Updated dependencies [abeb375]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [795b6e1]
- Updated dependencies [175d789]
- Updated dependencies [55dbbba]
- Updated dependencies [72c3c86]
- Updated dependencies [7f1a635]
- Updated dependencies [502564d]
- Updated dependencies [471839d]
- Updated dependencies [b508244]
- Updated dependencies [594508e]
- Updated dependencies [1c625ca]
- Updated dependencies [71f205d]
- Updated dependencies [414395b]
- Updated dependencies [26e1029]
- Updated dependencies [108ba8d]
- Updated dependencies [b4ad984]
- Updated dependencies [a9f32df]
- Updated dependencies [aeb9b27]
- Updated dependencies [7d27da0]
- Updated dependencies [089767f]
- Updated dependencies [e4c8b6c]
- Updated dependencies [acb10f6]
- Updated dependencies [1c3da1f]
- Updated dependencies [a34fd2e]
- Updated dependencies [889ae47]
- Updated dependencies [4f4c3fb]
- Updated dependencies [7adc841]
- Updated dependencies [4845f85]
- Updated dependencies [7b005b4]
- Updated dependencies [94f7b6a]
- Updated dependencies [5c94f83]
- Updated dependencies [73e576f]
- Updated dependencies [c5a5996]
- Updated dependencies [ae490ef]
- Updated dependencies [f61c8cf]
- Updated dependencies [e3ef52b]
- Updated dependencies [07f1822]
- Updated dependencies [04fab5e]
- Updated dependencies [efedd28]
- Updated dependencies [5278e11]
- Updated dependencies [23dba62]
- Updated dependencies [ba98e26]
- Updated dependencies [fc5f536]
- Updated dependencies [f8cfbb4]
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
- Updated dependencies [c183a12]
- Updated dependencies [8064b07]
- Updated dependencies [4a56dbd]
- Updated dependencies [06df4fa]
  - @objectstack/spec@17.0.0-rc.4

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

### Patch Changes

- Updated dependencies [430dcc2]
- Updated dependencies [e6ac4bd]
- Updated dependencies [80334c7]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [e6b1b69]
- Updated dependencies [ad047d2]
- Updated dependencies [2826d1e]
- Updated dependencies [5a84d41]
- Updated dependencies [20b1a9e]
- Updated dependencies [203a449]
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
- Updated dependencies [36030ff]
- Updated dependencies [6117f7b]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [9ca2d85]
- Updated dependencies [c13350b]
- Updated dependencies [891d345]
- Updated dependencies [a52e2ef]
- Updated dependencies [5293114]
- Updated dependencies [20bc357]
- Updated dependencies [5966c2a]
- Updated dependencies [2382580]
- Updated dependencies [d9fa683]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [ac471a0]
- Updated dependencies [60ae58e]
- Updated dependencies [ce92674]
- Updated dependencies [9f601e8]
- Updated dependencies [51c5227]
- Updated dependencies [a4a85c8]
- Updated dependencies [07a4e26]
- Updated dependencies [ec975f1]
- Updated dependencies [eb4204b]
- Updated dependencies [4f13be2]
- Updated dependencies [61cc079]
- Updated dependencies [0e96e46]
- Updated dependencies [d52d4fe]
- Updated dependencies [742cebb]
- Updated dependencies [ce92674]
- Updated dependencies [cf2c9b7]
- Updated dependencies [0f9faa2]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [0a936ea]
- Updated dependencies [023c00b]
- Updated dependencies [155507e]
- Updated dependencies [7bba90b]
- Updated dependencies [7e05d8e]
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
- Updated dependencies [0c0fbd9]
- Updated dependencies [f3141d8]
- Updated dependencies [5a84d41]
- Updated dependencies [fd3013a]
- Updated dependencies [21676eb]
- Updated dependencies [e336549]
- Updated dependencies [d40f43a]
- Updated dependencies [e5e7ee0]
- Updated dependencies [a2ebea2]
- Updated dependencies [800bdb0]
- Updated dependencies [04f1182]
- Updated dependencies [5647006]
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
  - @objectstack/spec@17.0.0-rc.2

## 17.0.0-rc.1

### Minor Changes

- 2a37694: fix(plugin-dev,types): the production escape hatch stops being silent (#3900)

  `DevPlugin.init()` refuses to run under `NODE_ENV=production` (ADR-0115 D6), and
  `OS_ALLOW_DEV_PLUGIN` overrides that refusal. As shipped, the override returned
  early with **no output at all**: the process ran the development assembly while
  every log line and the ready banner read like an ordinary production start.

  That reproduces, one level up, the defect the guard exists to close. The guard's
  own precedent says so — `OS_ALLOW_DEGRADED_TENANCY` boots degraded _and brands
  it everywhere an operator looks_, and `OS_ALLOW_DRIVER_CONNECT_FAILURE`'s
  contract is "logged loudly at startup". An escape hatch that says nothing leaves
  the operator's only evidence of a degraded state in an env var they may not have
  set themselves.

  **The override now brands itself, twice.** A warning at `init()` — emitted
  before any assembly work, so it survives an assembly step that later throws —
  and a repeat on the ready banner, which is the surface an operator actually
  reads:

  ```
  ⚠ DEV ASSEMBLY UNDER NODE_ENV=production (OS_ALLOW_DEV_PLUGIN is set) — the boot
    guard was explicitly overridden. This process is running the DEVELOPMENT
    assembly, which is not hardened for production traffic (ADR-0115 D6).
      • Auth secret is the default published inside @objectstack/plugin-dev. It is
        public, so anyone can mint a session this stack accepts. Pass `authSecret`
        explicitly.
      • Data goes to the in-memory driver with persistence disabled — every record
        is lost when this process exits.
  ```

  Only hazards that are live for _that_ configuration are named: the secret line
  is suppressed when the operator passed their own `authSecret`, and the driver
  line when the `driver` toggle is off. The dev-admin seed is deliberately absent
  — `plugin-auth`'s `maybeSeedDevAdmin` is hard-gated to
  `NODE_ENV === 'development'` and cannot fire on this path, so warning about it
  would spend the attention the real hazards need.

  **New export — `resolveAllowDevPlugin()` (`@objectstack/types`).** The flag moves
  off a bare `process.env['OS_ALLOW_DEV_PLUGIN'] === '1'` and joins the
  `OS_ALLOW_*` family's shared truthy vocabulary, next to
  `resolveAllowDegradedTenancy` / `resolveAllowDriverConnectFailure`.

  FROM → TO for operators: `OS_ALLOW_DEV_PLUGIN=1` keeps working unchanged.
  `OS_ALLOW_DEV_PLUGIN=true` (and `on` / `yes`, case-insensitive, surrounding
  whitespace ignored) **now takes effect** where the strict comparison previously
  ignored it and failed the boot. That is a widening, in the direction an operator
  setting the flag already intended; falsy and unrecognised values still refuse to
  boot, and unset still means "fail fast". If you were relying on
  `OS_ALLOW_DEV_PLUGIN=true` being inert as a way to keep the guard armed, unset
  the variable instead.

  No change to the refusal path, which this issue re-verified end to end:
  `kernel.use()` only registers, `initPluginWithTimeout` does not catch,
  `bootstrap()` rethrows, and `os serve`'s outer handler prints the message and
  exits `1`. The `throw` is genuinely fatal here, so it needs none of the
  `process.exit(1)` the tenancy guard required for sitting inside a broad `catch`.

- d5749d7: refactor(types,rest,services,plugin-sharing): one shared writer for the response envelope, and `error.code` is enforced at compile time (#3973)

  `BaseResponseSchema` declares one envelope for every REST body the platform
  emits. It declared it once; the code that _wrote_ it was copied per route
  module. After #3843 and #3983 converted the last drifting one, seven modules
  each carried their own two-line `sendOk` / `sendError` pair — so the envelope's
  shape lived in fourteen places rather than one.

  `pnpm check:route-envelope` proved those seven copies agreed, which is why this
  is a cleanup rather than a bug fix. But a guard proves agreement; it does not
  create it. An eighth module starts by copying the pair again — not
  hypothetically: `share-link-routes.ts` was found already drifting by the
  repo-wide scan, and its drift had broken `client.shareLinks.create()` and
  `.list()` through `unwrapResponse` (#3983).

  ## What moved

  `sendOk` / `sendError` now live once, in `@objectstack/types`
  (`response-envelope.ts`), and all seven modules import them:

  | Module                                |
  | ------------------------------------- |
  | `service-storage/storage-routes.ts`   |
  | `service-settings/settings-routes.ts` |
  | `service-datasource/admin-routes.ts`  |
  | `rest/external-datasource-routes.ts`  |
  | `rest/package-routes.ts`              |
  | `service-i18n/i18n-service-plugin.ts` |
  | `plugin-sharing/share-link-routes.ts` |

  Placement was the open question in #3973, not design. `packages/spec` is
  schemas-only (Prime Directive #2), and the callers span `rest`, four
  `services/*` and one `plugins/*`, which rules out anything depending on them.
  `@objectstack/types` depends on nothing but `@objectstack/spec`, so every caller
  can reach it, and it is already where the repo puts a helper the HTTP boundaries
  share — `looksLikeInternalErrorLeak` (#3867) sits one file over and made the
  same argument first.

  The builders take a structural `{ status(n), json(body) }`, so the package
  imports no HTTP contract at all: `IHttpResponse` satisfies it, and so does the
  `any`-typed `res` the older modules carry.

  ## `error.code` is now checked by the compiler

  All seven copies typed the parameter `code: string`. ADR-0112 (#3841) closed the
  vocabulary — `ErrorCode` is `StandardErrorCode ∪ ERROR_CODE_LEDGER` — but an
  invented code was still caught only at runtime, by a conformance suite parsing a
  driven body, i.e. only on routes some test happened to drive.

  The shared `sendError` types `code` as `ErrorCode`, so an unregistered code now
  fails to compile, at every call site at once:

  ```ts
  sendError(res, 400, "NOT_A_REGISTERED_CODE", "invented");
  // Argument of type '"NOT_A_REGISTERED_CODE"' is not assignable to parameter of type 'ErrorCode'.
  ```

  This cost no call-site churn: every code the seven modules emit was already
  registered.

  ## `extra` is closed at the same place

  `sendError`'s last parameter is `Pick<ApiError, 'category' | 'httpStatus' |
'details' | 'requestId'>` — exactly what `ApiErrorSchema` declares beside `code`
  and `message`.

  It was `Record<string, unknown>` while `settings-routes` still hung `namespace` /
  `key` / `reason` / `fields` beside `code`. Those bodies passed every gate anyway:
  `ApiErrorSchema` is a plain `z.object`, so unknown keys were STRIPPED rather than
  rejected, and `envelopeViolations` inspects only the body's top level —
  conformant _by stripping_ rather than by declaration. #4224 moved that module
  onto `details`, which is what lets the parameter close here. Closing it at the
  shared builder is the part that lasts: an undeclared sibling is now a compile
  error in every module at once, rather than a key that quietly evaporates in
  whichever module reintroduces it.

  ## Nothing changes on the wire

  The seven pairs were identical modulo the optional `status` and `extra`
  parameters this one unions, and each module's driven conformance suite still
  parses its real bodies against the real spec schemas. One internal call site was
  rewritten: `package-routes` passed `details` positionally and now passes
  `{ details }`, producing the same `error.details` it always did.

  ## The guard got stronger

  `scripts/check-route-envelope.mjs` counts response write sites per module. A
  module that routes everything through the shared pair builds **none** itself, so
  the seven now declare `0 / 0 / 0` where they used to declare `2 / 1 / 1`, and the
  shared pair is pinned separately at `2 / 1 / 1` so the invariant stays total for
  the surface rather than per-module. What the count asserts is no longer "your two
  builders are the enveloped ones" but "you have no builders" — and a new route
  that hand-rolls a body still moves it off zero and fails.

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

- c20b875: **Correct the stale premise left behind by #4012: the degraded-boot stderr copy
  survives the operator's LOG LEVEL, not `os serve`'s boot-quiet window.**

  `emitDegradedBootBanner` writes the `OS_ALLOW_DRIVER_CONNECT_FAILURE` banner to
  stderr in addition to `logger.warn`, and every comment and test name explaining
  why cited the same reason: `os serve` swallowed all of stdout while the kernel
  booted, and `Logger` routes `warn` to stdout. #4012 fixed that — the boot window
  now buffers and replays `warn`-and-above — which retires the _stated_
  justification for a duplicate that is nonetheless still load-bearing:

  `Logger.write()` returns before touching a stream when the record is below
  `config.level`, so at `--log-level error`, `fatal` or `silent` the banner's
  `logger.warn` reaches **no** stream at all. A production host at `error` is
  exactly the deployment this escape hatch exists for, and exactly where a
  logger-only banner would vanish. Removing the stderr copy on the strength of
  #4012 would therefore have been a regression — so this documents the reason that
  is still true, in the places someone would read before deleting it:
  `degraded-boot.ts`, the engine's emit site, and all three parity tests
  (objectql, runtime, service-datasource), which are renamed off "which `os serve`
  boot-quiet cannot swallow" to "which the operator log level cannot filter away".

  The objectql parity test now proves the claim instead of asserting around it: it
  drives a **real** `ObjectLogger` at `level: 'error'` and requires the banner on
  stderr _and_ nothing on stdout. Set the level to `warn` and it fails — so the
  test is pinned to the level filter rather than passing for any reason.

  Also corrected in the same sweep, all comment-only, all previously overstating
  what #4012 had not yet fixed:

  - the automation wiring summary (`format.ts`, `serve.ts`, its test) claimed the
    boot window swallowed the engine's binding warnings. Its real justification is
    stronger and unchanged: a flow that silently fails to arm emits **no** log line
    at any level, so binding state has to be read off the live engine — absence of
    a warning was never evidence of a bound flow.
  - the seed summary (`seed-summary.ts`, `format.ts`, its test) and `AppPlugin`'s
    seed-outcome note attributed the silence to the boot window; the operative
    gate is that `SeedLoader`'s result logs are `info`, under the default `warn`.

  No behavior changes.

- 9881074: fix(batch): the background walks seek instead of counting, so they stop skipping rows (#4363)

  #4363 made a single paged read a partition of its result set. It could not make
  a _walk_ one: seven background scans paged with a growing `offset` while writing
  to the very rows they were reading, and an offset counts into a set those writes
  are changing. Rows slide past the cursor and are never visited.

  That is not a slow page in any of these — it is a wrong answer wearing the shape
  of a clean run:

  - **`rebuildApproverIndex`** built its desired state by walking
    `sys_approval_request WHERE status = 'pending'` with no `orderBy` at all, then
    **deleted** every index row that state did not explain. A skipped request
    meant an approver silently dropped from someone's queue. (The loop beside it
    ordered by `created_at` — not unique, so its pages were never a partition
    either.)
  - **`verifyFileReferences`** decides which files nothing references. A record it
    never visits is reported as an unreferenced file.
  - **`backfillFileReferences`** and the **pinyin companion backfill** rewrite
    each row they read, so their own writes were shifting the set out from under
    the cursor. Records were left unconverted and unsearchable by a run that
    reported success.
  - **`scanValueShapes`** exists to vouch that no stored value is off-shape, and
    it opens a migration gate on that evidence.

  All of them now go through `keysetWalk` (`@objectstack/types`): order by a
  unique key, and seek past the last one instead of counting from the start. A
  row's key does not move when the row is updated, and cannot be shifted when
  another is deleted, so the walk is stable under exactly the mutation these
  functions perform. It is also O(n) rather than O(n²/page) — measured on
  Postgres over 2M rows, deep pages cost ~1.1 s by offset against ~0.09 s by seek.

  One deliberate non-conversion: the REST **export** stream keeps its offset. It
  honors a caller-chosen sort, and a keyset walk would have to re-order the export
  by `id` to seek — changing what the user asked for to fix a cost. Its pages are
  already a partition since #4363; only the depth cost remains.

  `keysetWalk` merges the cursor with `$and` rather than spreading it into the
  caller's filter, so a walk whose own `where` constrains the key column
  (`{ id: { $in: [...] } }`) keeps that constraint instead of having it silently
  overwritten. When a `max` cap is set it reads one row beyond the cap to tell
  "the cap stopped us" from "the source ended exactly there" — without that, a
  walk that read everything still reports `truncated`, and a caller acting on it
  goes looking for rows that were never withheld.

  The storage suites' fake engines now **throw** on an `offset` instead of serving
  one, so the conversion is pinned rather than merely passing.

- 39eb01b: fix(runtime,cli,types): `os migrate` and the dev runtime now share one `__search` companion schema view (#3955)

  On a zh-locale deployment the dev runtime provisions the hidden `__search`
  pinyin companion column (ADR-0098) on every eligible object, but the
  `os migrate plan`/`apply` boot went through `createStandaloneStack`, which
  never derived the locale-gated pinyin decision from the compiled artifact.
  Its metadata therefore lacked every companion column, and `migrate plan`
  reported each live `__search` column of a dev-created database as a
  destructive orphan — with `--allow-destructive` as the printed remediation,
  which would have dropped live feature columns.

  - `@objectstack/types`: new `collectConfiguredLocales(i18n)` and
    `stampSearchPinyinEnabled(i18n)` — the single resolve-and-stamp helper for
    `OS_SEARCH_PINYIN_ENABLED`. An explicit env value still wins; only a
    positive locale-derived decision is stamped.
  - `@objectstack/runtime`: `createStandaloneStack` stamps the decision from
    the artifact's `i18n` before any plugin constructs a `SchemaRegistry`, and
    surfaces `i18n` on its result like `requires`/`objects`/`manifest`.
  - `@objectstack/cli`: the `serve`/`dev` boot now stamps through the same
    shared helper (behaviour unchanged), so create/serve and plan/apply cannot
    compute different schema views of the same source tree.

  A fresh CLI-created database is now also born with the same `__search`
  columns the dev runtime would provision, instead of acquiring them on the
  next dev boot.

- Updated dependencies [6a67d7a]
- Updated dependencies [0ecc656]
- Updated dependencies [06772eb]
- Updated dependencies [270650f]
- Updated dependencies [3aef718]
- Updated dependencies [1ea6bce]
- Updated dependencies [c1dcacd]
- Updated dependencies [ad303ed]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [2d3e255]
- Updated dependencies [7d7521f]
- Updated dependencies [5dc4d02]
- Updated dependencies [05154a1]
- Updated dependencies [9b6fe7c]
- Updated dependencies [8c711fb]
- Updated dependencies [09e4547]
- Updated dependencies [91f4c78]
- Updated dependencies [820eff9]
- Updated dependencies [8d895ff]
- Updated dependencies [f6472d7]
- Updated dependencies [78caf51]
- Updated dependencies [62a789b]
- Updated dependencies [789ad63]
- Updated dependencies [2af1988]
- Updated dependencies [12a19a8]
- Updated dependencies [41dcda3]
- Updated dependencies [c8124e5]
- Updated dependencies [a1a4140]
- Updated dependencies [217e2e6]
- Updated dependencies [86a71d1]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [4384921]
- Updated dependencies [3c628ce]
- Updated dependencies [7cb922e]
- Updated dependencies [1d22114]
- Updated dependencies [b5f9397]
- Updated dependencies [ed77493]
- Updated dependencies [58a03d2]
- Updated dependencies [dc530b4]
- Updated dependencies [e59786e]
- Updated dependencies [bcf1112]
- Updated dependencies [9774b78]
- Updated dependencies [b07d829]
- Updated dependencies [a648e96]
- Updated dependencies [a47ac06]
- Updated dependencies [e4c61a7]
- Updated dependencies [cc60165]
- Updated dependencies [081aa6f]
- Updated dependencies [91f4c78]
- Updated dependencies [e8d0c21]
- Updated dependencies [c1d44f7]
- Updated dependencies [ab9fb5c]
- Updated dependencies [f985b3f]
- Updated dependencies [9a4932a]
- Updated dependencies [f9fc874]
- Updated dependencies [011b386]
- Updated dependencies [7777e8f]
- Updated dependencies [507b92a]
- Updated dependencies [7309c81]
- Updated dependencies [20bc1ec]
- Updated dependencies [90c2b15]
- Updated dependencies [42eeb7d]
- Updated dependencies [01e124d]
- Updated dependencies [7ce02eb]
- Updated dependencies [a13827e]
- Updated dependencies [7733604]
- Updated dependencies [40e420f]
- Updated dependencies [d13004a]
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
- Updated dependencies [af2a095]
- Updated dependencies [ec796d5]
- Updated dependencies [e87fea1]
- Updated dependencies [c65e529]
- Updated dependencies [3ca34c1]
- Updated dependencies [239c3a3]
- Updated dependencies [94a0bbc]
- Updated dependencies [d6bfb3d]
- Updated dependencies [a2266a6]
- Updated dependencies [d25a0ec]
- Updated dependencies [667b83e]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [65a3a84]
- Updated dependencies [ccd9397]
- Updated dependencies [bca935b]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [0a2f233]
- Updated dependencies [8621cdd]
- Updated dependencies [6f23667]
- Updated dependencies [5d21a48]
- Updated dependencies [19365b7]
- Updated dependencies [b7ed26d]
- Updated dependencies [b3a3d83]
- Updated dependencies [7a55913]
- Updated dependencies [35accbf]
- Updated dependencies [6038de7]
- Updated dependencies [eb95d97]
- Updated dependencies [e4c2dc8]
- Updated dependencies [1bd2795]
- Updated dependencies [8186a70]
- Updated dependencies [a329cca]
- Updated dependencies [6eec18c]
- Updated dependencies [4d7bebf]
- Updated dependencies [821ac7a]
- Updated dependencies [8f81731]
- Updated dependencies [8b50cb3]
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
- Updated dependencies [0166bd5]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
  - @objectstack/spec@17.0.0-rc.1

## 17.0.0-rc.0

### Minor Changes

- 879ea13: ADR-0105 Phase 0 + Phase 1: group tenancy posture; organization scope as a
  first-class authorization dimension.

  > This release carries BREAKING spec removals (see "Enforce-or-remove" below)
  > but is recorded as `minor`: every publishable package is in the Changesets
  > lockstep group, so one `major` would promote the whole monorepo. Breaking
  > changes ship as `minor` during the launch window — the migration notes below
  > are what reach consumers in `CHANGELOG.md`.

  ## Tenancy is now a spectrum (D1)

  `single | group | isolated`, resolved by the `tenancy` service and selected with
  the new `OS_TENANCY_POSTURE` env var. Existing deployments are unchanged:
  `OS_TENANCY_POSTURE` unset derives the posture from `OS_MULTI_ORG_ENABLED`
  (`true` ⇒ `isolated`, else `single`). An unrecognized value throws at boot
  rather than silently landing in a posture with no organization wall.

  - `single` — no wall (unchanged).
  - `group` — **new.** Organizations are membership boundaries over one shared
    dataset; Layer 0 becomes `organization_id IN accessible_org_ids` (union / MOAC
    semantics). Enforced by the OPEN engine.
  - `isolated` — today's `multi`, renamed. Behavior, enterprise `org-scoping`
    probe and degraded-boot handling all unchanged.

  ## Organization scope is a first-class context field (D2)

  `ExecutionContext.accessible_org_ids` — every organization the caller holds a
  currently-valid membership in (ADR-0091 validity windows) — is resolved once by
  `resolveAuthzContext` and carried by every transport. The `group` wall reads it
  directly; RLS policies may reference it as
  `organization_id IN (current_user.accessible_org_ids)`. An empty or absent set
  fails the wall closed.

  Only the Layer 0 PREDICATE widens. Composition is untouched: the wall is still
  computed independently of the RLS compiler, AND-composed outermost, and
  crossable only by a true `PLATFORM_ADMIN` on a posture-permitting object — so
  ADR-0095's W1/W2 invariants hold in every posture.

  ## Two P0 correctness fixes (D3, D4) — behavior changes

  **D3 — app-authored org-scoped RLS policies are no longer silently dropped**
  (finding F1, framework#3539). `collectRLSPolicies` used to strip any policy whose
  `using` contained the substring `current_user.organization_id` when isolation was
  inactive, which swallowed app-authored policies as well as the platform's own.
  Stripping is now decided by PROVENANCE (identity against the shipped
  declaration). **Upgrade impact:** in a deployment with no organization wall, an
  app-authored policy referencing the active organization is now RETAINED and
  fails closed (zero rows) with a one-time warning, where it previously vanished
  and the object read unscoped. `getReadFilter` shared the defect, so analytics and
  raw-SQL consumers were affected too. If a policy was only ever meant for
  multi-org, delete it or install `@objectstack/organizations`.

  **D4 — `viewAllRecords`/`modifyAllRecords` never cross an organization
  boundary** (finding F2, framework#3540). Under a wall-less posture nothing
  bounded the wildcard superuser bits `organization_admin` carries, so a
  deployment that accumulated organizations (personal orgs on signup) made every
  owner/admin an environment-wide superuser. `auto-org-admin-grant` now grants a
  de-VAMA'd `organization_admin_no_bypass` variant when no wall is enforced, and
  revokes the superseded variant whenever the posture changes. **Upgrade impact:**
  in `single` posture an org owner/admin keeps full CRUD but loses the blanket
  ownership/sharing/RLS bypass. Deliberate deployment-wide visibility remains
  available through `admin_full_access` or an explicitly authored permission set —
  it just stops being a side effect of a better-auth membership role.

  ## Engine-owned organization stamping (D5)

  Under any wall-enforcing posture the engine stamps `organization_id` from the
  caller's active organization on an insert that omits it, and validates every
  supplied value against the wall. Idempotent with the enterprise auto-stamp
  (neither overwrites a supplied value). This also closes a real hole: the
  pre-existing post-image check required a non-array payload, so a BULK insert
  could carry a forged `organization_id` per row. One forged row now denies the
  whole write.

  ## Group structure, extension fields and red-line lints (D6, D7)

  - `sys_organization` gains `parent_organization_id` and `sort_order` — a
    **reporting dimension only**.
  - New lint `validateOrgAxisRedLines` (`org-axis-permission-inheritance`,
    `org-axis-cross-org-bu-grant`), wired into `os lint` / `os compile` /
    `os validate`: an RLS policy or sharing rule that walks the org tree is an
    error, as is a business-unit grant on a platform-global object.
  - Extension fields on better-auth-managed objects ride the existing ADR-0092
    whitelist. A new guard derives better-auth's real field surface from
    `getAuthTables()` at the pinned version and fails the build on any name
    collision, so a library upgrade cannot silently take ownership of a column.

  ## Enforce-or-remove (D11) — BREAKING

  Both removals are of surface that had **zero runtime consumers**, so no
  behavior changes; authoring them is now a no-op instead of a lint warning.

  - **`PermissionSet.contextVariables` — REMOVED.** The RLS compiler never read
    it. FROM → TO: a set a policy needs as `field IN (current_user.<key>)` is now
    supplied by a registered membership resolver (below); a constant belongs in
    the policy itself as a literal (`status = 'published'`).
  - **`Territory` / `TerritoryModel` / `TerritoryType` (`security/territory.zod.ts`)
    — REMOVED.** No runtime object, stack field or resolver existed. FROM → TO:
    matrix requirements are served by multi-position × business-unit anchoring; a
    generalized dimension-security module will arrive with its own ADR.
  - **`ExecutionContext.rlsMembership` — PRODUCTIZED.** The bag the compiler has
    merged since ADR-0056 finally has a producer: register an
    `IRlsMembershipResolver` (`@objectstack/spec/contracts`) under the
    `rls-membership-resolver` service, declaring the keys it owns. Fail-closed by
    construction — an unresolved key makes its policies drop out. Kernel-owned
    keys (`accessible_org_ids`, `org_user_ids`, …) are reserved and cannot be
    overwritten from this seam.

  ## Edition boundary (D12)

  The `group` posture's enforcement primitives ship OPEN — the union wall,
  `accessible_org_ids` resolution, D5 stamping/validation, the D3/D4 correctness
  fixes and the D6 lints — because the correctness of a wall is never a paid
  feature (cloud ADR-0016 铁律「强制免费、治理收费」). `isolated` keeps its existing
  enterprise `org-scoping` probe, so the current commercial boundary for
  legal-entity isolation is unchanged by this release.

- 840ee4b: fix(analytics,runtime,types): gate cube auto-inference on object existence; stop the dispatcher boundary returning raw SQL (#3867)

  Two independent defects on the `/analytics` surface, found while verifying #3770
  against a real server. On an authenticated CRM dev server, before this change:

  ```
  POST /api/v1/analytics/query {"cube":"sqlite_master","measures":["count"],"dimensions":["type"]}
  → 200 {"rows":[{"type":"index","count":262},{"type":"table","count":71},{"type":"view","count":1}],
         "sql":"SELECT type AS \"type\", COUNT(*) AS \"count\" FROM \"sqlite_master\" GROUP BY type"}
  ```

  That is SQLite's internal schema table — never a registered object — read
  successfully through the analytics endpoint. Not merely "the name reaches the
  driver and errors": **any table the connection can see was readable.**

  **① The cube name reached the driver as a table name.** `AnalyticsService.ensureCube`
  auto-infers a minimal Cube when none is registered, with `cube.sql = <the queried
name>`. That is the intended "metric over an object" path — an `object-metric` KPI
  widget queries `crm_account` with no authored Cube — but it accepted _any_ string,
  so the endpoint could aggregate over an arbitrary physical table. The
  analytics-side twin of the data-path gap #3770 closed, and it was not covered by
  that fix: #3770 gated the protocol's `analyticsQuery`, which is the _degraded
  fallback_; a deployment with `@objectstack/service-analytics` installed runs the
  real engine instead (`ctx.replaceService`).

  Inference is now gated on the same schema registry the data path consults, via a
  new optional `AnalyticsServiceConfig.isRegisteredObject` that `plugin.ts` wires
  from the `data` engine's `getObject`. Three-way rule: a registered Cube runs
  untouched (its `sql` is whatever it declares); an unregistered name that IS an
  object still auto-infers exactly as before; neither → `CUBE_NOT_FOUND` / 404
  raised before any SQL exists, naming both ways to make the request valid. With no
  probe configured the gate stands down and warns once — the same tiering #3770
  took for a missing registry. `generateSql` (`/analytics/sql`) is gated too.

  **② The dispatcher boundary returned `err.message` verbatim.** `errorResponseBase`
  is the single error exit for _every_ route the dispatcher plugin mounts —
  `/analytics`, `/packages`, `/i18n`, `/storage`, `/automation`, `/auth`,
  `/notifications`, `/mcp`. `@objectstack/rest` has guarded its data routes against
  driver dumps forever (`mapDataError`); this boundary guarded nothing, so any
  driver error on any of those routes shipped its SQL to the client. Unlike ①, this
  half is unconditional — it does not depend on the cube being invalid.

  The leak heuristic moved out of `rest-server.ts` into `@objectstack/types` as
  `looksLikeInternalErrorLeak` (both packages already depend on it) and is now
  applied at both boundaries — one predicate, one place to widen when a new
  dialect's phrasing shows up. `mapDataError`'s behaviour is unchanged. At the
  dispatcher it applies **only to 5xx**: a 4xx message is a deliberate
  business/validation answer and must reach the caller intact. Sanitising costs no
  diagnostics — the untouched error still reaches `errorReporter` through the
  existing `__obsRecordedError` side-channel.

  **Also fixed in the same function:** `errorResponseBase` read only
  `err.statusCode`, while domain errors across this codebase carry `status` (and
  `HttpDispatcher.errorFromThrown` already reads `status` first). Every deliberate
  4xx thrown through a dispatcher route — including #3770's `OBJECT_NOT_FOUND` on
  the analytics fallback path — was rendered as a **500**. It now reads `status`
  then `statusCode`.

  **Behaviour change.** `/analytics/query` and `/analytics/sql` return 404
  `CUBE_NOT_FOUND` for a cube that is neither registered nor a registered object;
  previously the name was passed to the driver. Dashboards and KPI widgets pointed
  at real objects or authored cubes are unaffected. A 5xx on a dispatcher route
  whose message looks like a driver dump now reads `Internal server error` — check
  server logs or your error reporter for the original.

- 030125b: feat(objectql)!: `init()` refuses to boot when a data driver fails to connect (#3741)

  `ObjectQLEngine.init()` wrapped every driver's `connect()` in a try/catch, logged
  one error line, and carried on. A server whose database was unreachable therefore
  "started successfully" — health endpoints could even stay green — and then failed
  every request with an error that reads nothing like _the database is down_. The
  warning it printed (`Operations may recover via lazy reconnection or fail at query
time`) was half fiction: grep the repo and no reconnection exists in `driver-sql`
  or `driver-mongodb`, so only the "fail at query time" half was ever real. The
  caller made it worse — `ObjectQLPlugin.start()` runs `syncRegisteredSchemas()`
  immediately after `init()`, issuing DDL against a driver that isn't there.

  The structural half of the bug was worse than the operational one: the catch
  removed a driver's ability to **refuse startup at all**. Any fatal startup check —
  licence, server version, incompatible configuration, missing capability, not just
  an unreachable socket — is expressed by throwing from `connect()`, and every one
  of them was silently downgraded to a runtime error. That is why driver-mongodb's
  multi-tenancy guard (#3724 / #3734) had to be hoisted into its constructor.

  - `init()` now **throws** `DriverConnectError` (`code: 'ERR_DRIVER_CONNECT'`)
    when any boot-registered driver's `connect()` rejects, aborting kernel
    bootstrap. It still attempts every driver first, so one failed boot names all
    of them. The message is self-contained — each failed driver and its cause —
    because the CLI prints `error.message` alone; the first cause is also attached
    as `error.cause`. Exported from both `@objectstack/objectql` and
    `@objectstack/objectql/core`.
  - `connect()` is now a supported place for a driver to veto boot. Startup
    validation that needs a live connection (server version, capability probes)
    no longer has to be forced into a constructor.
  - The misleading "lazy reconnection" warning is gone.
  - New escape hatch `OS_ALLOW_DRIVER_CONNECT_FAILURE=1`
    (`resolveAllowDriverConnectFailure()` in `@objectstack/types`) restores the old
    lenient boot, but loudly: a `DEGRADED BOOT` banner names the failed drivers and
    states that they are never retried or reconnected and that every query and
    schema sync routed to them will fail for the process lifetime. The banner goes
    to stderr as well as the logger, because `os serve` swallows all of stdout
    during boot and `Logger` routes `warn` there — logger-only, the one message
    that matters would be invisible in exactly the deployment the flag is for.
    Defaults off.

  **Migration.** No code or config change is needed for a correctly configured
  deployment — a driver that connected before still connects. A deployment that was
  _silently_ booting without its database now fails the boot instead, with the
  driver name and cause in the error; fix the datasource configuration (typically
  `OS_DATABASE_URL`, credentials, or network reachability). To keep booting without
  it — deliberately, and knowing every request that touches it will fail — set
  `OS_ALLOW_DRIVER_CONNECT_FAILURE=1`.

### Patch Changes

- 87aca93: fix(datasource)!: a declared datasource that objects bind to must connect, or the boot fails (#3758)

  `DatasourceConnectionService.handleFailure()` fail-fasted only for an `external`
  datasource with `validation.onMismatch: 'fail'`. Everything else degraded to one
  `warn` line — including the case the D2 auto-connect gate itself flags as having
  **no fallback path**: a datasource that objects bind to explicitly via
  `object.datasource`. Those objects never fall through to the `default` driver;
  `engine.getDriver` throws `Datasource 'x' is not registered` for them.

  So an app declaring `datasource: 'analytics'` with 20 objects bound to it, booted
  against a wrong `ANALYTICS_URL`, started clean and exited zero — and then failed
  every read and write of those 20 objects with an error that reads nothing like
  _the analytics database is unreachable_. The rest of the app worked, which made it
  **harder** to locate than a total outage: it looks like "some pages are broken",
  not like a misconfigured datasource. This is the same decision #3741/#3751 fixed
  one layer up in `ObjectQLEngine.init()`; the boundary here was still drawn in the
  old place.

  - **Fail-fast is now keyed on "no fallback path", not on `onMismatch` alone.** At
    the `declared-auto` (boot) trigger, a connect failure aborts the boot when the
    datasource is `external` + `onMismatch: 'fail'` **or** when ≥1 object binds to
    it explicitly. `autoConnect: true` with nothing bound stays lenient — that is
    "connect it if you can", and nothing declares a dependency on it. The
    runtime-admin create/update and boot-rehydration triggers are unchanged and
    still always degrade: a UI action must never brick a running server.
  - **Every failure mode counts**, not just an unreachable socket: an unresolvable
    `external.credentialsRef` (D3) and an unsupported `driver` leave the bound
    objects exactly as dead, so they take the same verdict.
  - **The error names the bound objects** (up to 10, then `+N more`) alongside the
    underlying cause, so the message points at the real problem instead of just the
    datasource name. The service already receives the list for post-connect
    `syncObjectSchema`.
  - **`connectDeclared()` attempts every gated datasource before throwing**, and
    aggregates, so one failed boot reports all the misconfigured ones rather than
    one per restart — the same shape as `ObjectQLEngine.init()`'s
    `DriverConnectError`.
  - **The escape hatch is shared with the engine guard**:
    `OS_ALLOW_DRIVER_CONNECT_FAILURE=1` now also covers this path (and covers
    `onMismatch: 'fail'`, which previously had no opt-out). The operator intent is
    identical — "I know the database is unreachable, boot anyway" — and two flags
    would only guarantee one of them gets missed. When set, boot continues and a
    `DEGRADED BOOT` banner goes to stderr as well as the logger, because `os serve`
    swallows stdout during boot. `emitDegradedBootBanner` moved to
    `@objectstack/types` so both call sites share one implementation;
    `@objectstack/objectql` re-exports it unchanged.

  ADR-0062 D5 is amended with the new criterion and the shared flag.

  **Migration.** No change for a correctly configured deployment — a datasource that
  connected before still connects. A deployment that was _silently_ booting with a
  dead, explicitly-bound datasource now fails the boot instead, naming the
  datasource, the cause, and the objects that depend on it; fix the datasource
  configuration. To keep booting without it — deliberately, knowing every request
  touching those objects will fail — set `OS_ALLOW_DRIVER_CONNECT_FAILURE=1`.

- 32d3800: fix(driver-sql): bound a connection attempt at 10s, and correct the "no reconnection" claim (#3769, #3759)

  Two related corrections, both from measuring what #3741/#3751/#3765 had only asserted.

  **The claim was wrong.** #3751 and #3765 shipped several statements that drivers
  never reconnect — "there is no lazy reconnection", "NOT retried and NOT
  reconnected", "stays disconnected for the process lifetime". Measured, both
  drivers recover on their own:

  - driver-mongodb: killing a real `mongod` and restarting it on the same port,
    the _same_ driver instance served the next write successfully (13ms), with no
    reconnect call from us — the official driver's topology monitor handles it.
  - driver-sql: a knex/pg pool is not poisoned by an outage. Its error tracks live
    server state (`ECONNREFUSED` while down → a handshake error once a listener is
    back → `ECONNREFUSED` again), i.e. every acquire opens a fresh connection.
    `storage-driver.ts` also configures `pool.min: 0`, so no stale idle
    connections are held.

  The original reasoning grepped this repo for `reconnect`, found nothing, and
  concluded recovery does not happen — but the recovery lives in the client
  libraries, not in our code. The claims are now corrected in `DriverConnectError`,
  the `DEGRADED BOOT` banner, `resolveAllowDriverConnectFailure`'s docs, and the
  drivers / self-hosting pages.

  **Fail-fast at boot is unchanged and still correct** — the reason is just
  different. It is not that the connection can never return; it is that the _boot
  sequence_ never re-runs. A driver that missed `init()` also missed
  `syncRegisteredSchemas()`, so its tables can simply not exist even after the
  database comes back. The banner now says that.

  **The real defect underneath.** `SqlDriver` passed its config to knex untouched,
  so a database endpoint that accepts TCP but never completes the handshake — an
  overloaded instance, a half-open firewall, a load balancer mid-failover — made
  every query wait out tarn's 30s default, then fail with `Timeout acquiring a
connection. The pool is probably full`, pointing an operator at pool sizing
  instead of the network. With a small `pool.max` a few such queries saturate the
  pool and everything else queues.

  `SqlDriver` now defaults `pool.createTimeoutMillis` to **10s**, matching
  driver-mongodb's existing `connectTimeoutMS ?? 10_000` so both drivers give up on
  an unreachable server at the same point. A host that sets its own
  `createTimeoutMillis` is left alone.

  **Migration.** None for a healthy datasource. A deployment that deliberately
  relies on connection establishment taking longer than 10s (a slow cross-region
  replica) should set `pool.createTimeoutMillis` explicitly on its `SqlDriver`
  config.

  Not fixed here, tracked in #3769: knex still reports the bounded wait as "the
  pool is probably full". An accurate message needs a dialect-specific connect
  timeout (pg's `connectionTimeoutMillis`), which changes the shape of `connection`
  and would regress the startup banner's URL display.

- Updated dependencies [50616d9]
- Updated dependencies [08b5a3d]
- Updated dependencies [d99aeb3]
- Updated dependencies [4727eb8]
- Updated dependencies [f63cd09]
- Updated dependencies [fa3d0cf]
- Updated dependencies [af5a224]
- Updated dependencies [71f76e1]
- Updated dependencies [37b1346]
- Updated dependencies [99736a0]
- Updated dependencies [fe67e34]
- Updated dependencies [fdb4f50]
- Updated dependencies [1bd5652]
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [201b31f]
- Updated dependencies [e2616e0]
- Updated dependencies [6fdc5c6]
- Updated dependencies [8b9d71e]
- Updated dependencies [33f5e23]
- Updated dependencies [259af21]
- Updated dependencies [587fc91]
- Updated dependencies [1986594]
- Updated dependencies [ad4af62]
- Updated dependencies [d44dbfa]
- Updated dependencies [474fe39]
- Updated dependencies [0bc685a]
- Updated dependencies [b949059]
- Updated dependencies [be1c52c]
- Updated dependencies [c5ff96d]
- Updated dependencies [84e7be9]
- Updated dependencies [a6c3f38]
- Updated dependencies [debc23a]
- Updated dependencies [0f8ad09]
- Updated dependencies [8f9689f]
- Updated dependencies [57a3bb3]
- Updated dependencies [5f9a987]
- Updated dependencies [db02d47]
- Updated dependencies [0bfdf46]
- Updated dependencies [376a061]
- Updated dependencies [7c7e246]
- Updated dependencies [f35cdc5]
- Updated dependencies [9ea2bc5]
- Updated dependencies [c2d9098]
- Updated dependencies [a227ed7]
- Updated dependencies [9613396]
- Updated dependencies [e47b342]
- Updated dependencies [4ed7ed4]
- Updated dependencies [2fa4ca1]
- Updated dependencies [f5a2320]
- Updated dependencies [deb538f]
- Updated dependencies [5b89711]
- Updated dependencies [0c8a22f]
- Updated dependencies [763931e]
- Updated dependencies [de9af8a]
- Updated dependencies [c4df271]
- Updated dependencies [a41ba5c]
- Updated dependencies [189854c]
- Updated dependencies [0e3a226]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [41642b0]
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9e2caf3]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [dac6a08]
- Updated dependencies [394b7a1]
- Updated dependencies [677b591]
- Updated dependencies [d77d1b7]
- Updated dependencies [5b79a34]
- Updated dependencies [c757854]
- Updated dependencies [0045682]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [67452d1]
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
- Updated dependencies [f163028]
- Updated dependencies [f07808c]
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [32ff033]
- Updated dependencies [5ac93d4]
- Updated dependencies [93f267f]
- Updated dependencies [0024abf]
- Updated dependencies [acbf364]
- Updated dependencies [7687f7b]
- Updated dependencies [1659072]
- Updated dependencies [abceb0d]
- Updated dependencies [0c302a7]
- Updated dependencies [6633337]
- Updated dependencies [f00d8d4]
- Updated dependencies [503be86]
- Updated dependencies [cde1975]
- Updated dependencies [0bc685a]
- Updated dependencies [11949fc]
- Updated dependencies [b098b0e]
- Updated dependencies [4d00b13]
- Updated dependencies [57bab76]
- Updated dependencies [b90086a]
- Updated dependencies [b95577a]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [f24cb83]
- Updated dependencies [5dbbb92]
- Updated dependencies [69f1dfd]
  - @objectstack/spec@17.0.0-rc.0

## 16.1.0

### Patch Changes

- Updated dependencies [9e45b63]
  - @objectstack/spec@16.1.0

## 16.0.0

### Minor Changes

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

- 92f5f19: feat(runtime): sandbox budget is script CPU-time, not wall clock (ADR-0102 D1, #3295)

  The QuickJS sandbox now meters each hook/action invocation against how much
  **VM-active (CPU) time** the body burns, not wall clock. Idle host-await time and
  a nested hook's own execution (which runs host-side while the caller's VM is
  parked) are no longer charged to the caller — so a slow/loaded host or a deep
  nested-write chain can't trip the budget while a script is merely waiting (the
  root cause of the #3259 CI flake). A separate, generous **wall-clock ceiling**
  (default 30s, `max(ceiling, cpuBudget)`) remains as the backstop for a body stuck
  on a host call that never settles.

  What changes for consumers (behaviour, not API signatures):

  - **Meaning of the timeout knobs.** `body.timeoutMs`, the `hookTimeoutMs` /
    `actionTimeoutMs` runner options, and `OS_SANDBOX_HOOK_TIMEOUT_MS` /
    `OS_SANDBOX_ACTION_TIMEOUT_MS` keep their **names, defaults (250ms / 5000ms),
    and precedence** — but now bound CPU-time instead of wall-clock. In practice
    this only _loosens_ legitimate slow/nested work; a runaway synchronous script
    is still cut at the same budget.
  - **Error messages.** `exceeded timeout of Nms` → either `exceeded CPU budget of
Nms` (script burned its CPU budget) or `exceeded wall-clock ceiling of Nms
while awaiting host calls` (stuck on a never-settling host call). Update any
    code/tests matching the old string.

  New knobs (additive):

  - `QuickJSScriptRunner` option `wallCeilingMs` and env `OS_SANDBOX_WALL_CEILING_MS`
    — tune the wall ceiling (explicit option › env › 30s).
  - `resolveSandboxTimeoutMs` (`@objectstack/types`) gains a `'wallCeiling'` kind.

  Also fixes a latent init bug in the new accounting where the interrupt handler
  could fire during `installCtx` and corrupt ctx marshalling. The nested-write
  integration suites now run at the stock 250ms budget (previously forced to 10s),
  which is itself the regression guard for the nested-charging fix.

- 32899e6: feat(runtime): env-overridable sandbox hook/action timeout default (#3259)

  The QuickJS sandbox enforces a wall-clock deadline on every hook/action
  invocation (250ms hooks / 5000ms actions). Each invocation compiles a fresh
  WASM module, and a nested hook compiles ANOTHER one inside the parent's budget,
  so on a heavily loaded or slow host — an oversubscribed CI runner, constrained
  production hardware — that fixed VM-creation cost alone can trip the hook
  default even while the VM is still making progress. On CI this surfaced as an
  intermittent `hook '…' exceeded timeout of 250ms` flake on PRs that never
  touched the sandbox path.

  The per-invocation timeout DEFAULT is now resolvable from the environment via
  `resolveSandboxTimeoutMs` (`@objectstack/types`), which `QuickJSScriptRunner`
  consults, so an operator can raise the floor once, deployment-wide, instead of
  re-tuning every call site:

  - `OS_SANDBOX_HOOK_TIMEOUT_MS` — default hook budget (ms)
  - `OS_SANDBOX_ACTION_TIMEOUT_MS` — default action budget (ms)

  Precedence is unchanged: an explicit `hookTimeoutMs` / `actionTimeoutMs` passed
  to the runner still wins over the env var, and a body's own declared `timeoutMs`
  still wins over the resolved default (the smaller of the explicit values). Only
  a positive integer is honored; unset / empty / non-numeric / non-positive keeps
  the built-in 250ms / 5000ms defaults, so behaviour is byte-for-byte unchanged
  when the vars are absent — production is unaffected unless it opts in.

  CI's Test Core now sets `OS_SANDBOX_HOOK_TIMEOUT_MS=10000` so the shared-runner
  load flake can't recur; genuine hangs stay bounded by each test's own timeout.

### Patch Changes

- Updated dependencies [f972574]
- Updated dependencies [6289ec3]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [8efa395]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [bfa3c3f]
- Updated dependencies [5e3301d]
- Updated dependencies [46e876c]
- Updated dependencies [158aa14]
- Updated dependencies [62a2117]
- Updated dependencies [d2723e2]
- Updated dependencies [fefcd54]
- Updated dependencies [beaf2de]
- Updated dependencies [369eb6e]
- Updated dependencies [06ff734]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [668dd17]
- Updated dependencies [8abf133]
- Updated dependencies [e0859b1]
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
  - @objectstack/spec@16.0.0

## 16.0.0-rc.1

### Patch Changes

- Updated dependencies [6289ec3]
- Updated dependencies [8efa395]
- Updated dependencies [bfa3c3f]
- Updated dependencies [62a2117]
- Updated dependencies [06ff734]
  - @objectstack/spec@16.0.0-rc.1

## 16.0.0-rc.0

### Minor Changes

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

- 92f5f19: feat(runtime): sandbox budget is script CPU-time, not wall clock (ADR-0102 D1, #3295)

  The QuickJS sandbox now meters each hook/action invocation against how much
  **VM-active (CPU) time** the body burns, not wall clock. Idle host-await time and
  a nested hook's own execution (which runs host-side while the caller's VM is
  parked) are no longer charged to the caller — so a slow/loaded host or a deep
  nested-write chain can't trip the budget while a script is merely waiting (the
  root cause of the #3259 CI flake). A separate, generous **wall-clock ceiling**
  (default 30s, `max(ceiling, cpuBudget)`) remains as the backstop for a body stuck
  on a host call that never settles.

  What changes for consumers (behaviour, not API signatures):

  - **Meaning of the timeout knobs.** `body.timeoutMs`, the `hookTimeoutMs` /
    `actionTimeoutMs` runner options, and `OS_SANDBOX_HOOK_TIMEOUT_MS` /
    `OS_SANDBOX_ACTION_TIMEOUT_MS` keep their **names, defaults (250ms / 5000ms),
    and precedence** — but now bound CPU-time instead of wall-clock. In practice
    this only _loosens_ legitimate slow/nested work; a runaway synchronous script
    is still cut at the same budget.
  - **Error messages.** `exceeded timeout of Nms` → either `exceeded CPU budget of
Nms` (script burned its CPU budget) or `exceeded wall-clock ceiling of Nms
while awaiting host calls` (stuck on a never-settling host call). Update any
    code/tests matching the old string.

  New knobs (additive):

  - `QuickJSScriptRunner` option `wallCeilingMs` and env `OS_SANDBOX_WALL_CEILING_MS`
    — tune the wall ceiling (explicit option › env › 30s).
  - `resolveSandboxTimeoutMs` (`@objectstack/types`) gains a `'wallCeiling'` kind.

  Also fixes a latent init bug in the new accounting where the interrupt handler
  could fire during `installCtx` and corrupt ctx marshalling. The nested-write
  integration suites now run at the stock 250ms budget (previously forced to 10s),
  which is itself the regression guard for the nested-charging fix.

- 32899e6: feat(runtime): env-overridable sandbox hook/action timeout default (#3259)

  The QuickJS sandbox enforces a wall-clock deadline on every hook/action
  invocation (250ms hooks / 5000ms actions). Each invocation compiles a fresh
  WASM module, and a nested hook compiles ANOTHER one inside the parent's budget,
  so on a heavily loaded or slow host — an oversubscribed CI runner, constrained
  production hardware — that fixed VM-creation cost alone can trip the hook
  default even while the VM is still making progress. On CI this surfaced as an
  intermittent `hook '…' exceeded timeout of 250ms` flake on PRs that never
  touched the sandbox path.

  The per-invocation timeout DEFAULT is now resolvable from the environment via
  `resolveSandboxTimeoutMs` (`@objectstack/types`), which `QuickJSScriptRunner`
  consults, so an operator can raise the floor once, deployment-wide, instead of
  re-tuning every call site:

  - `OS_SANDBOX_HOOK_TIMEOUT_MS` — default hook budget (ms)
  - `OS_SANDBOX_ACTION_TIMEOUT_MS` — default action budget (ms)

  Precedence is unchanged: an explicit `hookTimeoutMs` / `actionTimeoutMs` passed
  to the runner still wins over the env var, and a body's own declared `timeoutMs`
  still wins over the resolved default (the smaller of the explicit values). Only
  a positive integer is honored; unset / empty / non-numeric / non-positive keeps
  the built-in 250ms / 5000ms defaults, so behaviour is byte-for-byte unchanged
  when the vars are absent — production is unaffected unless it opts in.

  CI's Test Core now sets `OS_SANDBOX_HOOK_TIMEOUT_MS=10000` so the shared-runner
  load flake can't recur; genuine hangs stay bounded by each test's own timeout.

### Patch Changes

- Updated dependencies [f972574]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [5e3301d]
- Updated dependencies [46e876c]
- Updated dependencies [158aa14]
- Updated dependencies [d2723e2]
- Updated dependencies [fefcd54]
- Updated dependencies [beaf2de]
- Updated dependencies [369eb6e]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [668dd17]
- Updated dependencies [8abf133]
- Updated dependencies [e0859b1]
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
  - @objectstack/spec@16.0.0-rc.0

## 15.1.1

### Patch Changes

- @objectstack/spec@15.1.1

## 15.1.0

### Minor Changes

- f531a26: Generic pinyin search recall (#2486, ADR-0098): a locale-gated
  `OS_SEARCH_PINYIN_ENABLED` switch (auto-on when the stack configures any
  `zh-*` locale) provisions a hidden `__search` companion column for each
  object's display/name field at compile time, the new
  `@objectstack/plugin-pinyin-search` fills it with full pinyin + initials
  ("张伟" → "zhangwei zw") on before-save (plus boot backfill and a
  `rebuildSearchCompanion` reconcile entry), and `$search` ORs the column in at
  query time — so lookup pickers, list quick-search and ⌘K transparently match
  `zhangwei` / `zw` against CJK names. Purely additive: `resolveSearchFields`,
  `searchableFields`, drivers and non-Chinese deployments are untouched; FLS
  restricted / secret / PII fields never feed the companion.

### Patch Changes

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
- Updated dependencies [4109153]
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
  - @objectstack/spec@15.1.0

## 15.0.0

### Patch Changes

- Updated dependencies [28b7c28]
- Updated dependencies [13749ec]
- Updated dependencies [e62c233]
- Updated dependencies [ed61c9b]
- Updated dependencies [31d04d4]
  - @objectstack/spec@15.0.0

## 14.8.0

### Patch Changes

- Updated dependencies [16b4bf6]
- Updated dependencies [16b4bf6]
- Updated dependencies [10e8983]
- Updated dependencies [607aaf4]
- Updated dependencies [bb71321]
  - @objectstack/spec@14.8.0

## 14.7.0

### Minor Changes

- 824a395: Tenancy mode as a first-class capability + a single owner for the user→membership
  lifecycle (ADR-0093, Phases 1–3).

  **Tenancy service (`@objectstack/types`, `@objectstack/plugin-auth`).** plugin-auth
  registers a `tenancy` service — the single source of truth for tenancy mode
  (`mode`, `isolationActive`, `requested`, `degraded`, `defaultOrgId()`). It derives
  `isolationActive` from the presence of the `org-scoping` service, so the
  enterprise `@objectstack/organizations` package lights it up with no change.
  SecurityPlugin's RLS-strip gate and `/auth/config` (`features.multiOrgEnabled`,
  new `features.degradedTenancy`) now consume it instead of re-deriving the fact.

  **Fail-fast on degraded tenancy (`@objectstack/cli`, ADR-0093 D5).**
  `OS_MULTI_ORG_ENABLED=true` without a working `@objectstack/organizations` now
  **refuses to boot** — a deployment that requested tenant isolation must not serve
  traffic without it (tenant RLS would be silently stripped). Escape hatch:
  `OS_ALLOW_DEGRADED_TENANCY=1` boots in an explicitly branded degraded state
  (`features.degradedTenancy`). **This may halt upgrades for deployments that were
  silently degraded — intentionally; install the enterprise package or set the
  escape hatch.**

  **Membership reconciler (`@objectstack/plugin-auth`, ADR-0093 D1–D3, D6).** A
  single reconciler composed into better-auth's `user.create.after` hook owns the
  "every new user gets a membership" invariant across all creation paths (signup,
  admin create-user, import, SSO JIT). It yields to any existing membership (host
  hooks win), honors a new `membershipPolicy: 'auto' | 'invite-only'` auth option
  (default `auto`), and binds only to an unambiguous target org (single-org default;
  multi-org binds nothing). A bounded, idempotent `kernel:ready` backfill covers
  pre-existing member-less users in single-org/auto deployments
  (`OS_SKIP_MEMBERSHIP_BACKFILL=1` to opt out). The endpoint-level create-user bind
  from #2882 now delegates to this shared reconciler.

  New env vars: `OS_ALLOW_DEGRADED_TENANCY`, `OS_SKIP_MEMBERSHIP_BACKFILL`. New docs:
  Deployment → Tenancy Modes & Membership.

### Patch Changes

- Updated dependencies [d6a72eb]
  - @objectstack/spec@14.7.0

## 14.6.0

### Patch Changes

- Updated dependencies [609cb13]
- Updated dependencies [ce6d151]
  - @objectstack/spec@14.6.0

## 14.5.0

### Patch Changes

- Updated dependencies [526805e]
- Updated dependencies [d79ca07]
- Updated dependencies [33ebd34]
- Updated dependencies [c044f08]
- Updated dependencies [01274eb]
  - @objectstack/spec@14.5.0

## 14.4.0

### Patch Changes

- Updated dependencies [7953832]
- Updated dependencies [82e745e]
- Updated dependencies [f3035bd]
- Updated dependencies [82c0d94]
- Updated dependencies [7449476]
  - @objectstack/spec@14.4.0

## 14.3.0

### Patch Changes

- Updated dependencies [2a71f48]
- Updated dependencies [02f6af4]
- Updated dependencies [c1064f1]
  - @objectstack/spec@14.3.0

## 14.2.0

### Patch Changes

- Updated dependencies [ac8f029]
- Updated dependencies [4ab9958]
  - @objectstack/spec@14.2.0

## 14.1.0

### Patch Changes

- Updated dependencies [5a8465f]
- Updated dependencies [7f8620b]
- Updated dependencies [82ba3a6]
  - @objectstack/spec@14.1.0

## 14.0.0

### Patch Changes

- Updated dependencies [0a8e685]
- Updated dependencies [afa8115]
- Updated dependencies [80f12ca]
- Updated dependencies [e2fa074]
- Updated dependencies [23c8668]
- Updated dependencies [29f017d]
- Updated dependencies [216fa9a]
- Updated dependencies [6c22b12]
  - @objectstack/spec@14.0.0

## 13.0.0

### Minor Changes

- 57b89b4: feat(mcp): the MCP surface is now **default-on** — a core platform capability (#2698)

  `/api/v1/mcp` is served (and advertised in `/discovery`) out of the box; the
  OAuth 2.1 authorization track and Dynamic Client Registration follow it, so a
  fresh deployment is connectable by any MCP client with zero configuration.
  Operators opt OUT with `OS_MCP_SERVER_ENABLED=false`.

  - New single decision point `isMcpServerEnabled()` in `@objectstack/types`
    (default on; explicit `false`/`0`/`off`/`no` disables). The runtime
    dispatcher's `/mcp` route gate, the CLI's MCP plugin auto-load, the REST
    `/discovery` advertisement, and the auth service's OAuth/DCR follow-defaults
    all delegate to it — the served route, the advertised route, and the
    authorization track can never disagree.
  - The env var is now effectively tri-state: unset → HTTP surface on;
    explicit `true` → additionally auto-start the long-lived **stdio** transport
    at boot (unchanged, still opt-in — a default must not claim the process's
    stdin/stdout); explicit `false` → everything off, fail-closed (404, no
    metadata, no DCR).
  - The OAuth 2.1 TLS rule is unaffected: on a plain-HTTP non-loopback origin
    the OAuth track stays dark and the default-on surface remains API-key-only.

### Patch Changes

- Updated dependencies [6d83431]
- Updated dependencies [01917c2]
- Updated dependencies [b271691]
- Updated dependencies [a5a1e41]
- Updated dependencies [466adf6]
- Updated dependencies [5be00c3]
- Updated dependencies [466adf6]
- Updated dependencies [2bee609]
- Updated dependencies [fc7e7f7]
  - @objectstack/spec@13.0.0

## 12.6.0

### Patch Changes

- Updated dependencies [6cebf22]
  - @objectstack/spec@12.6.0

## 12.5.0

### Patch Changes

- Updated dependencies [8b3d363]
  - @objectstack/spec@12.5.0

## 12.4.0

### Patch Changes

- Updated dependencies [60dc3ba]
  - @objectstack/spec@12.4.0

## 12.3.0

### Patch Changes

- Updated dependencies [e7eceec]
  - @objectstack/spec@12.3.0

## 12.2.0

### Patch Changes

- Updated dependencies [fce8ff4]
- Updated dependencies [3962023]
- Updated dependencies [2bb193d]
- Updated dependencies [0426d27]
- Updated dependencies [da807f7]
  - @objectstack/spec@12.2.0

## 12.1.0

### Patch Changes

- Updated dependencies [93e6d02]
  - @objectstack/spec@12.1.0

## 12.0.0

### Patch Changes

- Updated dependencies [a8df396]
- Updated dependencies [e695fe0]
- Updated dependencies [7c09621]
- Updated dependencies [7709db4]
- Updated dependencies [2082109]
- Updated dependencies [7c09621]
- Updated dependencies [9860de4]
- Updated dependencies [069c205]
  - @objectstack/spec@12.0.0

## 11.10.0

### Patch Changes

- Updated dependencies [6a9397e]
- Updated dependencies [c0efe5d]
  - @objectstack/spec@11.10.0

## 11.9.0

### Patch Changes

- Updated dependencies [d3595d9]
  - @objectstack/spec@11.9.0

## 11.8.0

### Patch Changes

- @objectstack/spec@11.8.0

## 11.7.0

### Patch Changes

- Updated dependencies [5178906]
  - @objectstack/spec@11.7.0

## 11.6.0

### Patch Changes

- @objectstack/spec@11.6.0

## 11.5.0

### Patch Changes

- Updated dependencies [6ee4f04]
- Updated dependencies [c1e3a65]
  - @objectstack/spec@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [5821c51]
- Updated dependencies [a0fce3f]
  - @objectstack/spec@11.4.0

## 11.3.0

### Patch Changes

- Updated dependencies [58e8e31]
- Updated dependencies [b4a5df0]
  - @objectstack/spec@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [d0f4b13]
- Updated dependencies [302bdab]
  - @objectstack/spec@11.2.0

## 11.1.0

### Minor Changes

- fdb41c0: Remove ObjectStack's own legacy env-var aliases (11.0); ecosystem-standard names stay.

  The framework's renamed env vars no longer accept their old ObjectStack names —
  rename them:

  | removed legacy name                 | use                    |
  | ----------------------------------- | ---------------------- |
  | `OS_MULTI_TENANT`                   | `OS_MULTI_ORG_ENABLED` |
  | `OBJECTSTACK_METADATA_WRITABLE`     | `OS_METADATA_WRITABLE` |
  | `OS_AUTH_BASE_URL`, `AUTH_BASE_URL` | `OS_AUTH_URL`          |

  **Ecosystem-standard names are NOT removed** — they remain accepted (and no longer
  emit a deprecation warning, since they are permanent conventions, not legacy):
  `DATABASE_URL`, `AUTH_SECRET`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `PORT`,
  `CORS_*`, `LOG_LEVEL`, `ROOT_DOMAIN`, `MCP_SERVER_*`. The generic
  `readEnvWithDeprecation` helper is unchanged.

### Patch Changes

- Updated dependencies [ecf193f]
- Updated dependencies [51bec81]
- Updated dependencies [3e593a7]
- Updated dependencies [63d5403]
  - @objectstack/spec@11.1.0

## 11.0.0

### Patch Changes

- 795b6d1: refactor: single-source the multi-org (`OS_MULTI_ORG_ENABLED`) flag resolution

  "Is this deployment multi-org?" was resolved in 10 places across 8 packages
  with three subtly different inline expressions:

  - the canonical `String(readEnvWithDeprecation('OS_MULTI_ORG_ENABLED',
'OS_MULTI_TENANT') ?? 'false').toLowerCase() !== 'false'` (objectql registry,
    plugin-dev, runtime app-plugin, cli serve/verify, cloud-connection),
  - a redundant `env.OS_MULTI_ORG_ENABLED !== undefined ? … : …` variant in
    plugin-auth (auth-manager `/auth/config` features + `beforeCreateOrganization`
    guard),
  - and a bare `process.env.OS_MULTI_ORG_ENABLED ?? process.env.OS_MULTI_TENANT`
    read in the SQL driver's `isMultiTenantMode()` — which skipped the
    `OS_MULTI_TENANT` deprecation warning every other site emits.

  Because the SQL driver computed the mode independently of the auth/security
  layer, the driver's tenant-audit gate and the rest of the system could in
  principle disagree about whether tenant isolation is active.

  Introduces `resolveMultiOrgEnabled()` in `@objectstack/types` (next to
  `readEnvWithDeprecation`, the natural leaf dependency) as the single source of
  truth, and routes all 10 sites through it. `@objectstack/driver-sql` gains a
  direct `@objectstack/types` dependency (previously it read `process.env`
  directly).

  Behaviour is unchanged everywhere except the SQL driver, which now also emits
  the one-shot `OS_MULTI_TENANT`-is-deprecated warning — consistent with every
  other site. This mirrors the `resolveAuthzContext` single-source pattern in
  `@objectstack/core`. Follow-up (not in this change): a lint gate forbidding new
  inline reads of these env vars outside the helper.

- Updated dependencies [ab5718a]
- Updated dependencies [4845c12]
- Updated dependencies [c1a754a]
- Updated dependencies [6fbe91f]
- Updated dependencies [715d667]
- Updated dependencies [5eef4cf]
- Updated dependencies [72759e1]
- Updated dependencies [6c4fbd9]
- Updated dependencies [ef3ed67]
- Updated dependencies [cd51229]
- Updated dependencies [7697a0e]
- Updated dependencies [e7e04f1]
- Updated dependencies [cfd5ac4]
- Updated dependencies [2be5c1f]
- Updated dependencies [ad143ce]
- Updated dependencies [5c4a8c8]
- Updated dependencies [3afaeed]
- Updated dependencies [8801c02]
- Updated dependencies [3d04e06]
- Updated dependencies [4a84c98]
- Updated dependencies [d980f0d]
- Updated dependencies [a658523]
- Updated dependencies [82ff91c]
- Updated dependencies [638f472]
  - @objectstack/spec@11.0.0

## 10.3.0

### Patch Changes

- @objectstack/spec@10.3.0

## 10.2.0

### Patch Changes

- Updated dependencies [b496498]
  - @objectstack/spec@10.2.0

## 10.1.0

### Patch Changes

- Updated dependencies [49da36e]
- Updated dependencies [ac79f16]
  - @objectstack/spec@10.1.0

## 10.0.0

### Patch Changes

- Updated dependencies [d7ff626]
- Updated dependencies [2a1b16b]
- Updated dependencies [e16f2a8]
- Updated dependencies [e411a82]
- Updated dependencies [a581385]
- Updated dependencies [220ce5b]
- Updated dependencies [3efe334]
- Updated dependencies [feead7e]
- Updated dependencies [6ca20b3]
- Updated dependencies [5f875fe]
- Updated dependencies [b469950]
  - @objectstack/spec@10.0.0

## 9.11.0

### Patch Changes

- Updated dependencies [e7f6539]
- Updated dependencies [2365d07]
- Updated dependencies [6595b53]
- Updated dependencies [fa8964d]
- Updated dependencies [36138c7]
- Updated dependencies [a8e4f3b]
- Updated dependencies [4c213c2]
- Updated dependencies [2afb612]
  - @objectstack/spec@9.11.0

## 9.10.0

### Patch Changes

- Updated dependencies [db02bd5]
- Updated dependencies [641675d]
- Updated dependencies [94e9040]
- Updated dependencies [1f88fd9]
- Updated dependencies [1f88fd9]
  - @objectstack/spec@9.10.0

## 9.9.1

### Patch Changes

- @objectstack/spec@9.9.1

## 9.9.0

### Patch Changes

- Updated dependencies [84249a4]
- Updated dependencies [11af299]
- Updated dependencies [d5774b5]
- Updated dependencies [134043a]
- Updated dependencies [90108e0]
- Updated dependencies [9afeb2d]
- Updated dependencies [6bec07e]
- Updated dependencies [601cc11]
- Updated dependencies [575448d]
  - @objectstack/spec@9.9.0

## 9.8.0

### Patch Changes

- Updated dependencies [97c55b3]
- Updated dependencies [1b1f490]
  - @objectstack/spec@9.8.0

## 9.7.0

### Patch Changes

- @objectstack/spec@9.7.0

## 9.6.0

### Patch Changes

- Updated dependencies [d1e930a]
- Updated dependencies [71578f2]
- Updated dependencies [5e3a301]
- Updated dependencies [5db2742]
  - @objectstack/spec@9.6.0

## 9.5.1

### Patch Changes

- Updated dependencies [ee72aae]
  - @objectstack/spec@9.5.1

## 9.5.0

### Patch Changes

- Updated dependencies [d08551c]
- Updated dependencies [707aeed]
- Updated dependencies [7a103d4]
- Updated dependencies [4b01250]
  - @objectstack/spec@9.5.0

## 9.4.0

### Patch Changes

- Updated dependencies [060467a]
- Updated dependencies [0856476]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
  - @objectstack/spec@9.4.0

## 9.3.0

### Patch Changes

- Updated dependencies [1ada658]
- Updated dependencies [3219191]
- Updated dependencies [290f631]
- Updated dependencies [50b7b47]
- Updated dependencies [f15d6f6]
- Updated dependencies [f8684ea]
- Updated dependencies [b4765be]
  - @objectstack/spec@9.3.0

## 9.2.0

### Patch Changes

- Updated dependencies [2f57b75]
- Updated dependencies [2f57b75]
  - @objectstack/spec@9.2.0

## 9.1.0

### Patch Changes

- Updated dependencies [b9062c9]
  - @objectstack/spec@9.1.0

## 9.0.1

### Patch Changes

- Updated dependencies [1817845]
  - @objectstack/spec@9.0.1

## 9.0.0

### Patch Changes

- Updated dependencies [4c3f693]
- Updated dependencies [0bf39f1]
- Updated dependencies [f533f42]
- Updated dependencies [1c83ee8]
  - @objectstack/spec@9.0.0

## 8.0.1

### Patch Changes

- @objectstack/spec@8.0.1

## 8.0.0

### Patch Changes

- Updated dependencies [a46c017]
- Updated dependencies [b990b89]
- Updated dependencies [99111ec]
- Updated dependencies [d5a8161]
- Updated dependencies [5cf1f1b]
- Updated dependencies [9ef89d4]
- Updated dependencies [3306d2f]
- Updated dependencies [bc44195]
- Updated dependencies [9e2e229]
  - @objectstack/spec@8.0.0

## 7.9.0

### Patch Changes

- @objectstack/spec@7.9.0

## 7.8.0

### Patch Changes

- Updated dependencies [06f2bbb]
- Updated dependencies [36719db]
- Updated dependencies [424ab26]
  - @objectstack/spec@7.8.0

## 7.7.0

### Patch Changes

- Updated dependencies [b391955]
- Updated dependencies [f06b64e]
- Updated dependencies [023bf93]
  - @objectstack/spec@7.7.0

## 7.6.0

### Patch Changes

- Updated dependencies [955d4c8]
- Updated dependencies [c4a4cbd]
- Updated dependencies [b046ec2]
- Updated dependencies [2170ad9]
- Updated dependencies [02d6359]
- Updated dependencies [7648242]
- Updated dependencies [8fa1e7f]
- Updated dependencies [55866f5]
- Updated dependencies [60f9c45]
  - @objectstack/spec@7.6.0

## 7.5.0

### Patch Changes

- @objectstack/spec@7.5.0

## 7.4.1

### Patch Changes

- @objectstack/spec@7.4.1

## 7.4.0

### Patch Changes

- Updated dependencies [23c7107]
- Updated dependencies [c72daad]
- Updated dependencies [f115182]
- Updated dependencies [2faf9f2]
- Updated dependencies [2faf9f2]
- Updated dependencies [2faf9f2]
- Updated dependencies [58b450b]
- Updated dependencies [82eb6cf]
- Updated dependencies [13d8653]
- Updated dependencies [ff3d006]
- Updated dependencies [5e831de]
  - @objectstack/spec@7.4.0

## 7.3.0

### Patch Changes

- Updated dependencies [5e7c554]
  - @objectstack/spec@7.3.0

## 7.2.1

### Patch Changes

- 9096dfe: **`OS_` env-var prefix migration** (issue #1382).

  All ObjectStack-owned environment variables now use the `OS_` prefix. Legacy
  names still work for one release and emit a one-shot deprecation warning via
  the new `readEnvWithDeprecation()` helper in `@objectstack/types`.

  **Renamed (with legacy fallback):**

  | New                       | Legacy (deprecated)                                    |
  | :------------------------ | :----------------------------------------------------- |
  | `OS_AUTH_SECRET`          | `AUTH_SECRET`, `BETTER_AUTH_SECRET`                    |
  | `OS_AUTH_URL`             | `AUTH_BASE_URL`, `BETTER_AUTH_URL`, `OS_AUTH_BASE_URL` |
  | `OS_PORT`                 | `PORT`                                                 |
  | `OS_DATABASE_URL`         | `DATABASE_URL`                                         |
  | `OS_ROOT_DOMAIN`          | `ROOT_DOMAIN`                                          |
  | `OS_MULTI_ORG_ENABLED`    | `OS_MULTI_TENANT`                                      |
  | `OS_CORS_ENABLED`         | `CORS_ENABLED`                                         |
  | `OS_CORS_ORIGIN`          | `CORS_ORIGIN`                                          |
  | `OS_CORS_CREDENTIALS`     | `CORS_CREDENTIALS`                                     |
  | `OS_CORS_MAX_AGE`         | `CORS_MAX_AGE`                                         |
  | `OS_AI_MODEL`             | `AI_MODEL`                                             |
  | `OS_MCP_SERVER_ENABLED`   | `MCP_SERVER_ENABLED`                                   |
  | `OS_MCP_SERVER_NAME`      | `MCP_SERVER_NAME`                                      |
  | `OS_MCP_SERVER_TRANSPORT` | `MCP_SERVER_TRANSPORT`                                 |
  | `OS_NODE_ID`              | `OBJECTSTACK_NODE_ID`                                  |
  | `OS_METADATA_WRITABLE`    | `OBJECTSTACK_METADATA_WRITABLE`                        |
  | `OS_DEV_CRYPTO_KEY`       | `OBJECTSTACK_DEV_CRYPTO_KEY`                           |
  | `OS_HOME`                 | `OBJECTSTACK_HOME`                                     |

  **Migration:** rename in your `.env`. Legacy names continue to work this
  release and will be removed in a future major. Industry-standard names
  (`NODE_ENV`, `HOME`, `OPENAI_API_KEY`, `TURSO_*`, OAuth
  `*_CLIENT_ID/SECRET`, `RESEND_API_KEY`, `POSTMARK_TOKEN`,
  `AI_GATEWAY_*`, `SMTP_*`) are NOT renamed.

  - @objectstack/spec@7.2.1

## 7.2.0

### Patch Changes

- @objectstack/spec@7.2.0

## 7.1.0

### Patch Changes

- Updated dependencies [47a92f4]
  - @objectstack/spec@7.1.0

## 7.0.0

### Patch Changes

- Updated dependencies [74470ad]
- Updated dependencies [d29617e]
- Updated dependencies [dc72172]
  - @objectstack/spec@7.0.0

## 6.9.0

### Patch Changes

- @objectstack/spec@6.9.0

## 6.8.1

### Patch Changes

- @objectstack/spec@6.8.1

## 6.8.0

### Patch Changes

- Updated dependencies [6e88f77]
- Updated dependencies [c8b9f57]
  - @objectstack/spec@6.8.0

## 6.7.1

### Patch Changes

- @objectstack/spec@6.7.1

## 6.7.0

### Patch Changes

- Updated dependencies [430067b]
- Updated dependencies [4f9e9d4]
  - @objectstack/spec@6.7.0

## 6.6.0

### Patch Changes

- Updated dependencies [a49cfc2]
  - @objectstack/spec@6.6.0

## 6.5.1

### Patch Changes

- @objectstack/spec@6.5.1

## 6.5.0

### Patch Changes

- @objectstack/spec@6.5.0

## 6.4.0

### Patch Changes

- Updated dependencies [f8651cc]
- Updated dependencies [f8651cc]
- Updated dependencies [0bf6f9a]
  - @objectstack/spec@6.4.0

## 6.3.0

### Patch Changes

- @objectstack/spec@6.3.0

## 6.2.0

### Patch Changes

- Updated dependencies [b4c74a9]
  - @objectstack/spec@6.2.0

## 6.1.1

### Patch Changes

- @objectstack/spec@6.1.1

## 6.1.0

### Patch Changes

- Updated dependencies [93c0589]
  - @objectstack/spec@6.1.0

## 6.0.0

### Patch Changes

- Updated dependencies [629a716]
- Updated dependencies [dbc4f7d]
- Updated dependencies [944f187]
  - @objectstack/spec@6.0.0

## 5.2.0

### Patch Changes

- Updated dependencies [bab2b20]
- Updated dependencies [fa011d8]
- Updated dependencies [b806f58]
  - @objectstack/spec@5.2.0

## 5.1.0

### Patch Changes

- Updated dependencies [75f4ee6]
- Updated dependencies [823d559]
  - @objectstack/spec@5.1.0

## 5.0.0

### Patch Changes

- Updated dependencies [2f9073a]
  - @objectstack/spec@5.0.0

## 4.2.0

### Patch Changes

- Updated dependencies [2869891]
  - @objectstack/spec@4.2.0

## 4.1.1

### Patch Changes

- @objectstack/spec@4.1.1

## 4.1.0

### Patch Changes

- Updated dependencies [2108c30]
- Updated dependencies [23db640]
  - @objectstack/spec@4.1.0

## 4.0.5

### Patch Changes

- 15e0df6: chore: unify all package versions to a single patch release
- Updated dependencies [15e0df6]
  - @objectstack/spec@4.0.5

## 4.0.4

### Patch Changes

- Updated dependencies [326b66b]
  - @objectstack/spec@4.0.4

## 4.0.3

### Patch Changes

- @objectstack/spec@4.0.3

## 4.0.2

### Patch Changes

- Updated dependencies [5f659e9]
  - @objectstack/spec@4.0.2

## 4.0.0

### Patch Changes

- Updated dependencies [f08ffc3]
- Updated dependencies [e0b0a78]
  - @objectstack/spec@4.0.0

## 3.3.1

### Patch Changes

- @objectstack/spec@3.3.1

## 3.3.0

### Patch Changes

- @objectstack/spec@3.3.0

## 3.2.9

### Patch Changes

- @objectstack/spec@3.2.9

## 3.2.8

### Patch Changes

- @objectstack/spec@3.2.8

## 3.2.7

### Patch Changes

- @objectstack/spec@3.2.7

## 3.2.6

### Patch Changes

- @objectstack/spec@3.2.6

## 3.2.5

### Patch Changes

- @objectstack/spec@3.2.5

## 3.2.4

### Patch Changes

- @objectstack/spec@3.2.4

## 3.2.3

### Patch Changes

- @objectstack/spec@3.2.3

## 3.2.2

### Patch Changes

- Updated dependencies [46defbb]
  - @objectstack/spec@3.2.2

## 3.2.1

### Patch Changes

- Updated dependencies [850b546]
  - @objectstack/spec@3.2.1

## 3.2.0

### Patch Changes

- Updated dependencies [5901c29]
  - @objectstack/spec@3.2.0

## 3.1.1

### Patch Changes

- Updated dependencies [953d667]
  - @objectstack/spec@3.1.1

## 3.1.0

### Patch Changes

- Updated dependencies [0088830]
  - @objectstack/spec@3.1.0

## 3.0.11

### Patch Changes

- Updated dependencies [92d9d99]
  - @objectstack/spec@3.0.11

## 3.0.10

### Patch Changes

- Updated dependencies [d1e5d31]
  - @objectstack/spec@3.0.10

## 3.0.9

### Patch Changes

- Updated dependencies [15e0df6]
  - @objectstack/spec@3.0.9

## 3.0.8

### Patch Changes

- Updated dependencies [5a968a2]
  - @objectstack/spec@3.0.8

## 3.0.7

### Patch Changes

- Updated dependencies [0119bd7]
- Updated dependencies [5426bdf]
  - @objectstack/spec@3.0.7

## 3.0.6

### Patch Changes

- Updated dependencies [5df254c]
  - @objectstack/spec@3.0.6

## 3.0.5

### Patch Changes

- Updated dependencies [23a4a68]
  - @objectstack/spec@3.0.5

## 3.0.4

### Patch Changes

- Updated dependencies [d738987]
  - @objectstack/spec@3.0.4

## 3.0.3

### Patch Changes

- c7267f6: Patch release for maintenance updates and improvements.
- Updated dependencies [c7267f6]
  - @objectstack/spec@3.0.3

## 3.0.2

### Patch Changes

- Updated dependencies [28985f5]
  - @objectstack/spec@3.0.2

## 3.0.1

### Patch Changes

- Updated dependencies [389725a]
  - @objectstack/spec@3.0.1

## 3.0.0

### Major Changes

- Release v3.0.0 — unified version bump for all ObjectStack packages.

### Patch Changes

- Updated dependencies
  - @objectstack/spec@3.0.0

## 2.0.7

### Patch Changes

- Updated dependencies
  - @objectstack/spec@2.0.7

## 2.0.6

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@2.0.6

## 2.0.5

### Patch Changes

- Updated dependencies
  - @objectstack/spec@2.0.5

## 2.0.4

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@2.0.4

## 2.0.3

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@2.0.3

## 2.0.2

### Patch Changes

- Updated dependencies [1db8559]
  - @objectstack/spec@2.0.2

## 2.0.1

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@2.0.1

## 2.0.0

### Patch Changes

- Updated dependencies [38e5dd5]
- Updated dependencies [38e5dd5]
  - @objectstack/spec@2.0.0

## 1.0.12

### Patch Changes

- Updated dependencies
  - @objectstack/spec@1.0.12

## 1.0.11

### Patch Changes

- @objectstack/spec@1.0.11

## 1.0.10

### Patch Changes

- @objectstack/spec@1.0.10

## 1.0.9

### Patch Changes

- @objectstack/spec@1.0.9

## 1.0.8

### Patch Changes

- @objectstack/spec@1.0.8

## 1.0.7

### Patch Changes

- @objectstack/spec@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [a7f7b9d]
  - @objectstack/spec@1.0.6

## 1.0.5

### Patch Changes

- b1d24bd: refactor: migrate build system from tsc to tsup for faster builds
  - Replaced `tsc` with `tsup` (using esbuild) across all packages
  - Added shared `tsup.config.ts` in workspace root
  - Added `tsup` as workspace dev dependency
  - significantly improved build performance
- Updated dependencies [b1d24bd]
  - @objectstack/spec@1.0.5

## 1.0.4

### Patch Changes

- @objectstack/spec@1.0.4

## 1.0.3

### Patch Changes

- @objectstack/spec@1.0.3

## 1.0.2

### Patch Changes

- a0a6c85: Infrastructure and development tooling improvements

  - Add changeset configuration for automated version management
  - Add comprehensive GitHub Actions workflows (CI, CodeQL, linting, releases)
  - Add development configuration files (.cursorrules, .github/prompts)
  - Add documentation files (ARCHITECTURE.md, CONTRIBUTING.md, workflows docs)
  - Update test script configuration in package.json
  - Add @objectstack/cli to devDependencies for better development experience

- 109fc5b: Unified patch release to align all package versions.
- Updated dependencies [a0a6c85]
- Updated dependencies [109fc5b]
  - @objectstack/spec@1.0.2

## 1.0.1

### Patch Changes

- @objectstack/spec@1.0.1

## 1.0.0

### Major Changes

- Major version release for ObjectStack Protocol v1.0.
  - Stabilized Protocol Definitions
  - Enhanced Runtime Plugin Support
  - Fixed Type Compliance across Monorepo

### Patch Changes

- Updated dependencies
  - @objectstack/spec@1.0.0

## 0.9.2

### Patch Changes

- Updated dependencies
  - @objectstack/spec@0.9.2

## 0.9.1

### Patch Changes

- Patch release for maintenance and stability improvements. All packages updated with unified versioning.
- Updated dependencies
  - @objectstack/spec@0.9.1

## 0.8.2

### Patch Changes

- Updated dependencies [555e6a7]
  - @objectstack/spec@0.8.2

## 0.8.1

### Patch Changes

- @objectstack/spec@0.8.1

## 1.0.0

### Minor Changes

- # Upgrade to Zod v4 and Protocol Improvements

  This release includes a major upgrade to the core validation engine (Zod v4) and aligns all protocol definitions with stricter type safety.

### Patch Changes

- Updated dependencies
  - @objectstack/spec@1.0.0

## 0.7.2

### Patch Changes

- fb41cc0: Patch release: Updated documentation and JSON schemas
- Updated dependencies [fb41cc0]
  - @objectstack/spec@0.7.2

## 0.7.1

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@0.7.1

## 0.6.1

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@0.6.1

## 0.6.0

### Minor Changes

- b2df5f7: Unified version bump to 0.5.0

  - Standardized all package versions to 0.5.0 across the monorepo
  - Fixed driver-memory package.json paths for proper module resolution
  - Ensured all packages are in sync for the 0.5.0 release

### Patch Changes

- Updated dependencies [b2df5f7]
  - @objectstack/spec@0.6.0

## 0.4.2

### Patch Changes

- Unify all package versions to 0.4.2
- Updated dependencies
  - @objectstack/spec@0.4.2

## 0.4.1

### Patch Changes

- Version synchronization and dependency updates

  - Synchronized plugin-msw version to 0.4.1
  - Updated runtime peer dependency versions to ^0.4.1
  - Fixed internal dependency version mismatches

- Updated dependencies
  - @objectstack/spec@0.4.1

## 0.4.0

### Minor Changes

- Release version 0.4.0

## 0.3.3

### Patch Changes

- Workflow and configuration improvements

  - Enhanced GitHub workflows for CI, release, and PR automation
  - Added comprehensive prompt templates for different protocol areas
  - Improved project documentation and automation guides
  - Updated changeset configuration
  - Added cursor rules for better development experience

- Updated dependencies
  - @objectstack/spec@0.3.3

## 0.3.2

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@0.3.2

## 0.3.1

### Patch Changes

- @objectstack/spec@0.3.1

## 0.3.0

### Patch Changes

- Updated dependencies
  - @objectstack/spec@1.0.0

## 0.2.0

### Minor Changes

- Initial release of ObjectStack Protocol & Specification packages

  This is the first public release of the ObjectStack ecosystem, providing:

  - Core protocol definitions and TypeScript types
  - ObjectQL query language and runtime
  - Memory driver for in-memory data storage
  - Client library for interacting with ObjectStack
  - Hono server plugin for REST API endpoints
  - Complete JSON schema generation for all specifications

### Patch Changes

- Updated dependencies
  - @objectstack/spec@0.2.0

## 0.1.1

### Patch Changes

- Remove debug logs from registry and protocol modules
- Updated dependencies
  - @objectstack/spec@0.1.2
