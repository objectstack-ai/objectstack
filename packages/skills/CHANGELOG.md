# @objectstack/skills

## 19.2.0

### Patch Changes

- 63bca69: Clause-②: no
  Metadata-protocol: none
  
  The skills now teach four things an assistant could not learn from them.
  
  - **Approvals.** The approval step's `excludeUsersInFields` (people the record names may not approve) and `outcomeNotice` (who tells the submitter how the request ended) each have a row in the settings table. A number goes back together with its unit when a request ends unapproved. The outcome edges are described as the flow guide describes them: one out-edge labelled `approve` and one labelled `reject`, and a decision goes on along the edge that carries its label.
  - **Flows.** `get_record` names `sort`; an answer to a screen names that screen; whoever starts a flow by name is a member of an organization.
  - **Declared texts.** A sentence that is only shown takes `locale: 'caller'` and is answered in the reader's language. A sentence a record keeps never takes it.
  - **Upgrade.** A stored row listed for a withdrawn field that sits in a package is saved with `?package=`, and a row over a packaged permission set cannot be saved: deleting it puts the package's own set in force, and the rule the owner chooses is made again in a copy of the set, since an adjustment holds no row rule.
  
  No file of the skills grew: each addition is paid by a cut in the same file.
- 1307ad9: docs(skills): a roll-up no update can change, the required key of an external object, and `hideSubtotals`
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `objectstack-data`: a hook or flow update does not change the total the engine stores in a roll-up. A total with tax added or a cap is a field of its own with an `expression` that reads the roll-up. `objectstack-automation` names the same exception where it teaches `runAs: 'system'`.
  - `objectstack-data`: the mapped `id` of an external object is declared `required: true` where neither the database nor a uuid makes the key. Without it, a create that sends no key stores one the platform made up.
  - `objectstack-ui`: `hideSubtotals` draws a summary report with two or more `rows` as one line per group and the grand total.
- ac07419: docs(skills): the reassign example runs at every door, a declared datasource's password is named, and `objectstack-ai` says again where retrieval is opened
  
  Clause-②: no
  Metadata-protocol: none
  
  Text only. Nothing an author can write changes, and no check is added. Each file stays at its size.
  
  - `objectstack-ui`, `rules/actions.md`: the `ReassignLeadAction` example is `operation: 'update'` in place of `type: 'api', target: 'lead'`, so the action an author copies also runs over REST and for an agent. A same-origin `api` `target` names its record `${ctx.recordId}` or `{id}`, never `{recordId}`. The `confirmText` rule names the irreversible operations it means: cancel, close, void, send.
  - `objectstack-data`, `rules/datasources.md`: a URL that names a declared datasource's own database is compared with its `config.url`, and the password in that URL is not used: the datasource still reads `OS_DATASOURCE_<NAME>_PASSWORD`.
  - `objectstack-ai`, `SKILL.md`: "Nothing replaces `knowledge`" is a rule of its own again: a knowledge source opens itself to retrieval by `aiExposed`, scoped by `source.where`.
- 931e5aa: docs(skills): `objectstack-platform` says that flows, pages, permission sets and positions of a syncable package sync
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `references/operations.md` § Syncable packages no longer says that flows and pages stay in `src/`, or that a permission set goes in a second package. It lists flows, pages, permission sets and positions among what a syncable package holds, with their files (`flows/NAME.flow.ts`, `pages/NAME.page.ts`, `permissions/NAME.permission.ts`, `positions/NAME.position.ts`) and types (`Automation.Flow`, `UI.Page`, `Security.PermissionSet`, `Identity.Position`).
  - A `script` step of a flow carries its script as text in `config.body`, or names a function of the package's `logic/` in `config.handler`. A step with `config.function` is refused by file and line.
  - A page's `object` names an object of the package, and an `html` page leaves `requires` out. A permission set gives rights on objects of the package and of the platform, never on `'*'`.
  - `os generate TYPE NAME --package ID` writes a file into the package.
- c80b435: docs(skills): `objectstack-automation` says that no flow stores a roll-up on an update
  
  Clause-②: no
  Metadata-protocol: none
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `references/examples-flows.md` § Failure routing & `runAs` no longer lists roll-ups among the `readonly` fields that a flow with `runAs: 'system'` writes. It says that no update stores a roll-up, whatever the flow runs as, and what to write for another number: a field of its own whose `expression` reads the roll-up.
  - A create by a flow with `runAs: 'system'` still stores the value it sends; the text says nothing new about it.
- 25f94c0: fix(skills): the automation skill names the three things a flow's `script` step can run
  
  Clause-②: no
  Metadata-protocol: none
  
  The skill said that a `script` step calls a registered function and nothing else. A step runs one of three: the script written in the step (`config.body`), a function of a syncable package's `logic/` (`config.handler`), or a function that the app's code registers (`config.function`). An assistant that builds over MCP, or in a syncable package, can now write the step.
- bdc7ae6: docs(skills): `objectstack-i18n` teaches the `knowledgeSources` and `capabilities` translation groups
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - The key map lists `knowledgeSources` and `capabilities` beside `queues`: `{name}.label` and `{name}.description`, keyed by the name the stack declares.
  - A capability's name is one key, dots included (`'todo.export'`), and only a capability the app itself declares has a key.
  - The bundle example carries one entry of each group.
- 0981d6b: docs(skills): `objectstack-platform` says that forms of a syncable package sync
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `references/operations.md` § Syncable packages lists forms among what a syncable package holds, with the file `forms/OBJECT.KEY.form.ts` and the type `UI.Form`.
  - A form's `object` names an object of the package.
  - The plan of `os push` names each public form address that the push opens or closes.
- e57ebe3: docs(skills): `objectstack-ui` says how a list shows a button on each row
  
  Clause-②: no
  Metadata-protocol: none
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `rules/actions.md` says that an object's list page draws no row action on its rows: ticking one row offers them. For a button on each row, such as Approve in a work queue, the view sets `selection: { type: 'none' }` and the action sets `variant: 'primary'`; an action without it gets no button. Rows of that list cannot be ticked, so it has no bulk action. A list on a react page, a grid on a page and a related list draw row actions without a tick.
  - The same file no longer carries the tip that a `newTab` checkbox param is user input and not tab behaviour. The size limit of the file is unchanged.
- 004e624: docs(skills): `objectstack-ui` says how a product's menu is laid out
  
  Clause-②: no
  Metadata-protocol: none
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `rules/navigation.md` says: one app for a product, and a module adds its entries to that app through `manifest.navigationContributions`, with an example that compiles. The app's label says what people do there, not the brand. One entry per object, with its views switched on the list. No entry for a child object reached from its parent's record page, and none for what Home has (approvals, notifications, tasks). Groups from about six entries, one per business area. A `color` on every object, one per business family.
  - The example follows these rules: one `opportunity` entry, no Approvals group, the label `Sales`.
  - To keep the file within its size limit, the example no longer shows the approvals inbox entry (`componentRef: 'approvals:inbox'` gated by `requiresService`), the commented `defaultAgent` line and the `filters` entry. The list of admitted `url` schemes stays in `SKILL.md` only.
- f7874e5: docs(skills): a context selector resolves in a menu entry's filters
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `objectstack-ui`: an `AppContextSelector` id such as `{active_package}` resolves in a navigation entry's `recordId`, in its `filters` values, and in the `params` of a page entry or of a `metadata:` component entry. `{data}` is refused in `filters` and in a page's `params`. The text used to say filters never see the selector.
  - `objectstack-data`: a stored translation does not come first for readers of the language the object is written in; they get the patch text. Two sentences on roll-up summaries name their subject again.
  
  No authored file of the skills grew: each addition is paid by a cut in the same file.
- e76e549: docs(skills): five places where the skills taught something the product does not do
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `objectstack-ui`: a list row draws one button, its first visible `variant: 'primary'` action, and the rest of the row's actions go to its ⋮ menu. The text used to read as if every primary action got a button.
  - `objectstack-data`: for a label a package replaces on another package's object, a translation stored in the environment for the reader's language comes first on every surface, whichever package it names. The text used to limit that to the paired `.custom` package and to `/meta`.
  - `objectstack-query`: an object chart's `drillDown.filter` on a page takes the clicked value as `${event.category}`, `${event.categoryLabel}`, `${event.series}`, `${event.seriesLabel}` or `${event.value}`. The text used to say every `${…}` in a filter is refused.
  - `objectstack-data`: a line-item column's `readonlyWhen` and `requiredWhen` read `record` (the line) and `parent`, and no other root.
  - `objectstack-i18n`: a sharing rule the stack declares is translated under `sharingRules.{name}` (`label`, `description`). A rule made in Setup is a record and has no key.
  
  No file of the skills grew: each addition is paid by a cut in the same file.
- 578b50c: Clause-②: no
  Metadata-protocol: none
  
  The automation skill teaches three things an assistant could not learn from it.
  
  - **Telling a work queue.** A `notify` step takes `queue:NAME`, the members of that queue, and `queue_of:OBJECT:ID`, the members of the queue a record sits in. The assignment-rule section says how to tell the queue of a record that waits for a claim. A scheduled flow reaches a queue only when it declares its `organization`, or when the notice is about a record.
  - **Handing a waiting approval over.** The `approval_reassign` step has a section of its own: when to use it, its keys, and what it answers when there was nothing to move.
  - **Who may recall.** The approval step's `recallBy` has a row in the settings table.
  
  No file of the skill grew past its ceiling: each addition is paid by a cut in the same file.
- b9476bf: docs(skills): the UI skill says a public form lists its fields and never names a field group
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ui` taught a section that names a field group (`{ group: 'contact_info' }`) for "a named or public form", and its public form example was written that way. Publishing refuses that section on a form anonymous visitors can open (`public-form-section-group`), so the skill now says it: the ladder of `sections` marks the group reference as refused on public forms, a public form is one of the cases that lists `fields`, and the example lists them. A named form that an action opens, and a page, may still name a group.
- 12721cf: docs(skills): a detail under a customer that companies share can be held to its own company
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. Nothing an author can write changes, and no check is added.
  
  `objectstack-data` → `rules/security.md` now says how an app for a group of companies keeps
  each company's quotes apart under a customer they share:
  `sharing: { controlledByParent: { withinRecordCompany: true } }` on the
  `controlled_by_parent` detail, with `owningCompany: { inheritFrom: [...] }` beside it. It
  says who then reads a row, that the key changes nothing with fewer than two companies, that
  `readScope: 'org'` on the detail lifts it, what happens to rows that name no company, and
  where the key is refused. One eval case is added to `evals/group-companies.json`.
- 521433a: docs(skills): `objectstack-platform` wires its examples to SQLite `:memory:` through `@objectstack/driver-sql`
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `references/operations.md` § Driver Selection Guide lists `@objectstack/driver-sql`, `@objectstack/driver-sqlite-wasm` and `@objectstack/driver-turso`, and no other driver. One sentence says that 19.2 removes MongoDB and the in-memory driver, and what to use: PostgreSQL or MySQL, or SQLite `:memory:` for a temporary database. The serverless row names `driver-sql` alone.
  - § Wiring a driver yourself no longer repeats the link to Programmatic Bootstrap that § Testing pattern carries.
  - `references/operations.md` § Testing pattern, `references/bootstrap.md` § Programmatic Bootstrap and `references/plugin-development.md` § Using Plugins build the driver as `new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })`.
  - § Testing pattern adds two facts of that driver: boot creates one table per registered object, and an object registered later needs `syncObjectSchema(name)` on the `objectql` service before a write; `kernel.shutdown()` leaves the driver's pool open, and `await driver.disconnect()` closes it.
  - `references/bootstrap.md`: the starter `package.json` lists no driver package, as the CLI brings `@objectstack/driver-sql`; the boot tree no longer says which database a boot opens.
  - `references/plugin-development.md` § A third answer no longer points to `examples/embed-objectql`.
- 2600516: docs(skills): `objectstack-query` and `objectstack-data` no longer describe how MongoDB and the in-memory driver behave
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. 19.2 removes both drivers, so the sentences about them go. What these files say about SQL databases, Turso and OData is unchanged.
  
  - `objectstack-query`, `rules/aggregation.md` and `rules/filters.md`: `count_distinct`, `$like` / `$ilike` and relation filters name only the drivers that stay.
  - `objectstack-data`, `rules/indexing.md` and `references/data-hooks.md`: the MongoDB notes on `unique: 'company'`, `increment`, a hook's transaction and `ctx.api.transaction` are gone.
- 48e973b: docs(skills): `objectstack-query` says when `orderBy`, `offset` and `limit` work on a grouped query
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. `rules/aggregation.md` gains "Ordering and paging groups": on the data query door of a SQL database the three order and cut the groups, also beside a `having` that compares number columns with numbers or tests a column for a value. Beside any other `having`, `orderBy` and `offset` are refused. The section on `count_distinct` and two common mistakes, which repeated other parts of the file, are gone.
- 0cc1ebc: docs(skills): `objectstack-api` and `objectstack-data` say that a restored record loses its optional links to records that are gone
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. The behaviour shipped with the recycle bin change that added `emptied` to the answer of a restore.
  
  - `objectstack-api`, trap 3: the answer's `emptied` lists each optional link that lost a record, as `{ object, id, field }`.
  - `objectstack-data`, `references/data-hooks.md`: `beforeRestore` is handed the record with those links already cleared.
- fdc55ff: docs(skills): phone search, new unique rules, `handlerReads`, append-only inserts, `increment` and `sys_user`
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. The behaviour is on the platform already.
  
  - `objectstack-query`: `search` matches a `phone` field by its digits on a SQL driver. The refusal of `$like` in `having` is no longer quoted in words it does not use.
  - `objectstack-data`: a new unique rule over records that repeat the key is refused, and `force` does not lift it. PostgreSQL, MySQL, SQLite and Turso take `increment`.
  - `objectstack-ui`: how to settle the build warning on a handler that names a hidden field.
  - `objectstack-automation`: a flow or job adds rows only to an append-only object its own app owns.
  - Examples name the user object `sys_user`, not `user`.

## 19.1.0

### Minor Changes

- 7f47c10: feat(print): every served boot composes the print service, so a print button reaches its door on the official image
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  `print` is a new platform capability token, on the always-on slate. `os start`, `os dev` and `os serve` now compose `PrintServicePlugin` (`@objectstack/service-print`) for every app, without the app asking; `--preset minimal` composes none. `@objectstack/cli` and `@objectstack/verify` depend on the package, so the official image carries the provider. That brings `playwright-core`, the driver library only: no browser is installed, downloaded or detected anywhere. With no engine configured the library is never loaded; with one configured, the boot probes the engine, so the library loads at start.
  
  - **No engine configured.** The print door is mounted on every boot, so a print answers `503 SERVICE_UNAVAILABLE` instead of the transport's `404 Not found`. The console reads that answer and opens the record's print page for the browser's own print. The `503` sentence for a deployment where no engine was ever configured is new (`print_engine_unconfigured`): "Records cannot be printed to a file: printing is not set up on this deployment. Ask an administrator to set it up." (zh-CN: 「无法将记录打印为文件：此部署尚未设置打印，请联系管理员设置。」). An engine that is set up and not ready keeps the existing sentence. The code and status are the same for both.
  - **Boot line.** With no engine configured, `PrintServicePlugin` now logs its remedy once at `info`, not `warn`: every deployment that does not print would otherwise warn on every start. A misconfigured or unreachable engine still warns.
  - **An app that lists the plugin itself.** It keeps that one instance, with its options; the boot composes no second. Nothing to change in such an app, and it may drop the entry.
  - **Printing to a PDF** still needs the operator's own engine: `OS_PRINT_CHROMIUM_PATH` (a Chromium in the operator's image) or `OS_PRINT_BROWSER_ENDPOINT` (a browser service they run), with `OS_PRINT_CONSOLE_URL`.
  - **Skills.** `objectstack-platform`'s `requires:` table lists `print` (always-on, `@objectstack/service-print`) with its engine variables and the browser-print fallback, and `objectstack-project`'s generated platform catalog carries the token.
- ba2c714: feat(spec,objectql): a hook can run when a record comes back from the recycle bin (`beforeRestore`, `afterRestore`)
  
  Clause-②: yes
  Metadata-protocol: added
  Skills-docs: updated here — skills/objectstack-data/references/data-hooks.md; follow-up owed — content/docs/automation/hooks.mdx, content/docs/automation/hook-bodies.mdx, and a case for the two events in skills/objectstack-data/evals/hooks-security-seeds-datasources.json
  
  A restore writes records back without running an insert hook, so a rule that an app kept in `beforeInsert` could be broken by restoring a record. Two hook events now stand around a restore. An app that lists neither keeps the behaviour it had.
  
  ```ts
  defineHook({
    name: 'one_reading_per_day',
    object: 'reading',
    events: ['beforeInsert', 'beforeRestore'],
    body: { language: 'js', capabilities: ['api.read'], source: `
      if (await ctx.api.object('reading').count({ where: { day: ctx.input.day } }) > 0) {
        throw new Error('There is already a reading for this day.');
      }
    ` },
  });
  ```
  
  - **Both events run once for each restored record**, the deleted record first and then the records its delete took along, each on its own object.
  - **`beforeRestore` can refuse the restore.** It runs for every record after the platform's own checks and before the first write. A throw answers as an insert hook's does, with the hook's code, status and sentence. Nothing is written, and the entry stays in the recycle bin.
  - **`afterRestore` runs when the records and the references to them are written**, before roll-up fields are recomputed and before `data.record.restored` is announced. A throw undoes the restore.
  - **The hook gets what an insert hook gets**: the whole record as input, no `previous`, the stored record as `ctx.result` on `afterRestore`, and the person who restores as `ctx.user`.
  - **`beforeRestore` cannot change the record.** A hook that does is refused with the new code `ERR_HOOK_CHANGED_RESTORED_ROW`, which names the fields. Write a change from `afterRestore` through `ctx.api`. A body shared with `beforeInsert` makes its change only when `ctx.event` is `beforeInsert`.
  - **Over two datasources**, or on one without transactions, a throw takes back the records and references one by one. What a hook itself wrote stays.
  - `os validate` and the save of a hook refuse a condition that reads `previous` without a guard on the two events, as on an insert event. The hook inspector in Studio offers both events.
  - **The data skill lists both events** (`objectstack-data`, `references/data-hooks.md`): the two rows of its event table, and what its overlap recipe lists for a restore. The file stays at its size ceiling: the new words are paid by cuts of text it says in another place.
  
  **A plugin that registered a handler under one of these two names** was told that the engine never dispatches it. The engine now calls that handler on every restore of an object it matches.
- 26b7542: fix(metadata-core,rest,lint)!: hiding a field no longer takes away an action because its handler's code names the field, and handler source is served to authors
  
  Clause-②: yes (narrowing)
  Metadata-protocol: semantic — no key and no accepted value changes, but an unchanged `readable: false` row in a permission set no longer withholds a script action whose handler names that field.
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed and no stored row is rewritten; what narrows is the content of a served action, and a served answer has no stored form to convert -->
  
  **BREAKING** narrowing of every answer that carries an action: on the `/meta` reads and inside a package answer or export, the code of a script action (`body.source`) is served to a caller who holds `manage_metadata` or `studio.access`, and to no other caller. No switch restores it for the others. Read an action's code, and export a package you mean to install, as a holder of one of the two. The widening beside it: a field name in a handler's code no longer withholds the action.
  
  **What changes for an app.** An action is withheld from a caller for what that caller would be served of it: any field the declaration names outside its labels and messages. The code of its handler (`body`, or the `handler` function the build lowers into it, with `capabilities`, `timeoutMs` and `memoryMb`) is now the exception (ADR-0106, amendment "an action's handler"). Until now a permission set that hid a field also took away every script action whose code named the field, even in a comment, in a string, or as a key of another object's record: the button was gone from the object document, and a run answered `404`. Now such an action is served to those callers and runs for them, on the console, the REST and runtime action doors and MCP `run_action`.
  
  - **A handler runs as the system.** It reads every field of the record whatever the caller's permission sets say, and what it returns is its author's decision. The record the door hands it (`ctx.record`) is still the caller's own read, without the fields the caller may not read.
  - **What still withholds an action:** a field the caller may not read named anywhere else in the declaration outside its labels and messages: in a param (its `field`, its `name`, a default value, a param under `objectOverride` on the object it names), in `visible`, in `disabled`, as a key of `patch`, in a notice's condition, in `target`, and in every other key. An action the metadata does not show a caller still cannot be run by that caller.
  - **If a button must stay away from some people, say so on the action:** name a capability in `requiredPermissions`. An app that relied on a hidden field to hide a script action needs this one line.
  
  **Two build rules** (`os validate`, `os lint`, the publish gate), both read from the stack's own permission sets, each set on its own, only for the sets that can run the action:
  
  - `security-action-handler-reads-hidden-field` (warning): a set hides a field (`readable: false`), its holders can run a script action on that object, and the handler names the field. Check that the handler returns nothing of the field to a caller who may not read it, or gate the action with `requiredPermissions`. The code is not parsed: a name in a comment or a string counts. Before `os build` it reads the function's own text, after it the bundled code.
  - `security-action-withheld-by-hidden-field` (note): a set hides a field that an action names outside its labels, messages and handler code, so its holders are not shown the action and cannot run it. It names the keys. Nothing to change where that is intended.
  
  `os explain <rule-id>` describes both.
  
  **Handler source is served to authors.** The source of an action's handler is served to authors (`manage_metadata` or `studio.access`); everyone else is served the action without it, and it runs the same. In Studio's action preview a script action served without its code reads "Run inline script body" and shows no code.
  
  A package answer and a package export (`GET /packages/:id`, `/packages/:id/export`, `/packages/export`, `os package export`) carry each action as its own door serves it to the caller, as they do for every item. An export meant to be installed is made by a holder of `manage_metadata` or `studio.access`, so that its script actions keep their code; Studio's Export button is shown to those callers only.
  
  The published `objectstack-ui` skill says the same in its action rules.

### Patch Changes

- 18efcac: docs(skills): six more examples of objectstack-automation are type-checked, and one stale pointer is corrected
  
  Clause-②: no
  Metadata-protocol: none
  
  The fenced TypeScript examples of `objectstack-automation` are what an agent copies when it declares a connector, a callback flow or an approval. Six of them were checked by nothing; they now compile against `@objectstack/spec` in the example check:
  
  - **`references/integration-recipes.md`.** Recipes 1 to 3 (an OpenAPI document, a remote MCP server, a plain REST API) carry their own import. Recipe 6's two grant-bearing `auth` values are one list typed `Connector['auth'][]`, so a renamed key or an unknown `vendor` is a compile error.
  - **`references/state-machines-and-approvals.md`.** The send-back nodes and edges are two lists typed `FlowNode[]` and `FlowEdge[]`. The three dynamic-approver examples are constants typed `ApprovalNodeApprover` and `ApprovalNodeConfig`, so `resolveAs`, `behavior` and `onEmptyApprovers` are checked against the approval contract.
  
  One correction: recipe 3 pointed at "objectstack-ai § Actions as AI Tools", a heading that skill no longer has. It now names the section that exists, "Actions and flows as AI tools".
  
  Each file is the size it was: the imports and marks are paid for inside the same file by cutting text another section of the skill already carries, and by code indentation. Two example labels are shorter (`'GitHub MCP'`, `'Stripe balance sync'`). Nothing an author can write changes.
- 70bf35d: docs(skills): more of objectstack-data's examples are type-checked, and none of its files grows
  
  Clause-②: no
  Metadata-protocol: none
  
  The fenced TypeScript examples of `objectstack-data` are what an agent copies when it models data. Fourteen more of them now compile against `@objectstack/spec` in the example check, so a renamed export or a changed key turns the check red instead of shipping:
  
  - **`rules/field-types.md`.** Select options, the currency configuration and a filtered lookup are typed `Field.*` calls, and the formula literal is typed `Field`.
  - **`rules/relationships.md`.** The master-detail, junction and tree objects carry their import.
  - **`rules/security.md`.** The row-level-security policies sit in a `definePermissionSet` call.
  - **`rules/validation.md`.** `closedStates` sits on a compiled object.
  - **`rules/datasources.md`, `references/examples-objects.md`.** The federated object and the search-mirror object carry their import.
  - **`references/data-hooks.md`.** The organization read is typed against `HookContext`, the declarative registration carries its import, and the read-masking handler no longer annotates `any`.
  
  Key fragments that could not be compiled in place are now inline code in their own sentence, or stay fenced with one sentence per file saying the check skips them. Each file is the size it was: the marks and imports are paid for inside the same file. No rule is removed, and nothing an author can write changes.
- 12d5954: docs(skills): objectstack-platform's examples are corrected from the source, and three more of them are type-checked
  
  Clause-②: no
  Metadata-protocol: none
  
  The fenced TypeScript examples of `objectstack-platform` are what an agent copies when it writes `objectstack.config.ts` or a plugin. Several of them told the agent something the code does not do:
  
  - **`references/bootstrap.md`.** The Programmatic Bootstrap example starts: as written it failed with `Missing critical services: data`, because `runtime.start()` did not yet wait for the plugins handed to `runtime.use()`. It waits for them from this release on. The two stack examples set `sharingModel`, which the security check refuses a custom object without.
  - **`references/plugin-hooks.md`.** `loadTranslations` takes the locale first and returns nothing, a caught error is cast for `logger.error`, and the engine hook's argument is typed `HookContext`.
  - **`rules/service-registry.md`.** The scoped factory resolves its own dependency and is read with `ctx.getServiceScoped()`: the dependency list is only read for the cycle warning, and a synchronous `getService()` on a scoped or transient service throws. A transient service gets a new instance per `kernel.getServiceAsync()` call.
  - **`rules/plugin-lifecycle.md`.** `getService` carries its type argument, so the members used on the next line exist.
  - **`references/operations.md`, `references/plugin-development.md`.** The health examples call `getPluginStartupDurations()`, the name the deprecated `getPluginMetrics()` alias points to.
  
  Three more examples now compile against `@objectstack/spec` in the example check: the map-format stack, the `demoStaff` entries and the push configuration. The plugin and service examples import `@objectstack/core`, which that check does not resolve, so they stay unmarked and each file says so once. Each file is the size it was: the corrections are paid for inside the same file by cutting text another section already carries. Nothing an author can write changes.
- 3b36105: docs(skills): objectstack-platform's kernel and plugin examples are type-checked against the packages they import, and "Mobile push" says the hosted relay is served
  
  Clause-②: no
  Metadata-protocol: none
  
  The example check now reads `skills/objectstack-platform` as a surface of its own, resolved from `packages/runtime`, so a marked block may import `@objectstack/core`, `@objectstack/runtime`, `@objectstack/objectql` and `@objectstack/driver-memory`. The check refuses to run, instead of passing, when a workspace package those four read their declarations through is not built.
  
  - **Eight more examples compile in the check.** In `references/plugin-development.md`: the two kernel configurations, the complete plugin, kernel access, the metadata plugin boundary and plugin health. In `references/plugin-hooks.md`: the hook test. In `rules/plugin-lifecycle.md`: the plugin interface. The other plugin and service blocks are fragments of a plugin's own code; they stay unmarked, and each file says so once in place of the sentence that said the check could not resolve `@objectstack/core`.
  - **`references/operations.md`, "Mobile push".** The section said only the direct transport was served and the relay was refused at boot. Both are served: no `push` key, or `{}`, is the hosted relay, which sends under the server's cloud binding; an unbound server boots and sends nothing; boot refuses the relay only on a deployment that declared no control plane (`OS_CLOUD_URL=off`). `transport: 'direct'` is for a white-label build.
  
  Each file is the size it was: the markers and the lines that make an example a complete module are paid for inside the same file by cutting horizontal rules and comments another section already carries. Nothing an author can write changes.
- a1c1949: fix(skills): objectstack-query's aggregation and pagination rules no longer carry an unchecked copy of an example they already check
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/aggregation.md` and `rules/pagination.md` of `objectstack-query` each ended in "common mistake" blocks that paired a wrong query with a right one. The right half repeated an example the same file already type-checks, and the pair as a whole was left out of the example check, so an agent could copy it with nothing holding it to the contract. Each mistake is now one or two sentences with the wrong spelling inline, pointing at the checked example above it:
  
  - **`rules/aggregation.md`.** A missing `alias`, `where` on an aggregation alias, and `sum` / `avg` on a non-numeric field. Every fenced example in the file is now type-checked against `@objectstack/spec`.
  - **`rules/pagination.md`.** A keyset filter on a field that is not the sort key, a page with no `orderBy`, a large `offset`, and a list query with no `limit`. The `top` / `limit` equivalence is now a type-checked example.
  
  `rules/pagination.md`'s REST pattern also showed a route and a response the platform does not serve (`/api/v1/posts`, answering `data` plus a `pagination` object). It now shows the list route as it is: `GET /api/v1/data/post?limit=20&offset=40&sort=-created_at`, answering `{ object, records, total, hasMore }`, with `total` left out when the request sends `count=false`.
  
  No rule is removed, and both files are shorter. Nothing an author can write changes.
- 82189ee: docs(skills): objectstack-ui teaches a filter on a field of the parent record, on one measure too, and says which numbers of a dashboard open their records
  
  Clause-②: no
  Metadata-protocol: none
  
  The dashboards rule of `objectstack-ui` told an agent that a filter through a lookup is not reliable in analytics, and sent it to a dimension. The platform answers such a filter on a dashboard and in a report, so the rule now says how to write one: the parent in the dataset's `include`, then a `filter` on the dataset, a widget or one measure, in the nested spelling (`{ movement: { type: 'issue' } }`) or the dotted one (`{ 'movement.type': 'issue' }`). It also says what an author has to know before choosing:
  
  - A row with no parent, or with a parent the reader may not read, is left out, under `$ne` too.
  - Negate with `$ne` inside the condition. An outer `$not` counts such rows in the nested spelling, and may be refused in the dotted one.
  - A dotted filter on a dataset or a measure ends the click-through of that number. The nested spelling keeps it.
  - A direct call to `/analytics/query` may refuse either spelling in a measure's filter.
  
  The Drilldown section of the same rule was wrong and is corrected. It said that a `metric` tile and a chart cannot be clicked, that the records open in a side drawer, and that the drawer has an "Open in list" link. A `metric` tile, a `table` row, a `pivot` cell and a chart's bar, point, slice or flow (not `radar`) open the records behind their number, in a dialog, and the dialog has no such link. A derived measure, and a measure whose own filter or its dataset's is dotted, are not clickable.
  
  The file is the size it was: the shorter Drilldown section pays for the longer rule. One eval case is added (one net number from two measures that differ by a field of the parent). Nothing an author can write changes.
- 50c3c69: docs(skills): the data-hooks reference says an update whose every caller field is dropped writes nothing and runs no `afterUpdate`
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: this change is the skills text itself — `skills/objectstack-data/references/data-hooks.md`
  
  An update whose every caller-supplied key a strip took (static `readonly`, a TRUE `readonlyWhen`, `formula`, primary key) is a no-op: no write, no stamp, no `afterUpdate`, roll-up or realtime event; by id it answers the current record, by predicate 0, and the drops are still reported. The data-hooks reference and the data-engine contract page now say so. Nothing in the platform changes.
- e460caf: fix(lint): a lookup into another package's object is refused with the route that builds
  
  Clause-②: no
  Metadata-protocol: none
  
  A package whose child object looks up an object another package defines (an extension package's child list on `crm_account`, say) is refused by `os validate`, `os build` and `os lint` with `object-reference-unknown` when it is built on its own. The verdict is unchanged. Its fix line used to offer only "point it at one of this stack's objects, or at a platform object", which is no fix for a lookup that is meant to cross packages.
  
  - **`@objectstack/lint`.** On a build, the fix line of a `lookup` or `master_detail` target that resolves to no object now also names the route that builds: both packages composed into one artifact with `composeStacks(stacks, { manifest: 'preserve' })`. It says that a manifest `dependencies` entry does not resolve the name at build. Every other site of the rule, the publish doors and a platform-shaped miss keep their fix lines.
  - **`@objectstack/skills`.** `objectstack-data` § Object Extension Model says the same of `os validate` / `os build` beside its `place` example, whose child list `acme_contract` sits on another package's `crm_account`.
  
  No build that passed fails, and none that failed passes.
- 3c38d27: docs(skills): the upgrade skill says what a refused `--stored --apply` prints
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-upgrade/SKILL.md`, trap 3, said a non-TTY `os migrate meta --stored --apply` without `--yes` is refused with `confirmation_required`. Such a run exits 1 with or without `--json`, and only `--json` prints that code; without `--json` the output is a warning that does not contain the word. The parenthesis now reads: without `--yes` a non-TTY exits 1; `--json`: `confirmation_required`. The instruction to pass `--yes` is unchanged.
  
  The file goes from 8996 to 8995 bytes; its token ceiling is not raised.
- b81e996: docs(skills): objectstack-ai teaches a knowledge source's `affinity` and `expand` (`window`, `follow`)
  
  Clause-②: no
  Metadata-protocol: none
  
  New `skills/objectstack-ai/references/knowledge-sources.md`, routed from § Knowledge Sources of the entry: a checked example that orders hits by the asker's business unit (`affinity` with `mode: 'nearest'`) and brings each hit's neighbouring passages and the record a lookup points at (`expand: { window: 1, follow: ['product'] }`). It says that `affinity` only re-orders (an asker matching nothing keeps the store's order, no hit is dropped), that the save refuses an affinity `field` not pointing at what its `caller` names, that `expand.window` is refused on a `whole` split, and that `expand.follow` brings only the listed lookups' object, id and display title, one hop, read as the asker, outside `topK`. The entry's sentence on an app that cuts its own passages (`documentBy`) moves to the same page, so the entry stays inside its router size. The eval set gains case 17.
- dece78f: docs(skills): objectstack-ui teaches the rest of the selection bar
  
  Clause-②: no
  Metadata-protocol: none
  
  The actions rule now says three things about the selection bar that were visible or refused at authoring time but not taught: with the object's `actionLayout.selection` set, a view's `bulkActionDefs` and the built-in Delete go to the bar's menu too; on a list page the bar draws `selection` actions from two ticked rows (one ticked row offers that record's own actions); and `execution: 'aggregate'` on an action placed at `selection` is refused (`action-dispatch-contract-mismatch`). The `bulkActionDefs` sentence names the action it runs.
  
  Nothing an author can write changes.
- 37e8ceb: docs(skills): the automation skill points a page at the data layer's lock read, which also answers a closed record
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-automation`'s § Reading the lock taught only the approvals lock read, which knows nothing of closed states, so a page built from it still offered Edit on a closed record that the server refuses with `409 RECORD_LOCKED`. It now points a page at `client.data.getRecordLock` (`GET /api/v1/data/:object/:id/lock`), which answers `locked` with `lockReason` (`closed_state` or `approval`) and `lockSource`, at `client.data.getRecordLocks` for a list, and at the record page's `dataLock` part, and says when to hide Edit and Delete. The approvals read stays as the pending-request answer, and the request row is still taught as served to a participant, or to any reader under `enable.approvalsVisibleToReaders`. The matching eval now expects the data read. Nothing an author can write changes.
- 3c38d27: docs(skills): the i18n key map lists a flow's `notices` and `refusals`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-i18n/SKILL.md`: the `flows.{flow}` line of the key map now lists `notices.{node_id}.message` (a `save_notice` node's message) and `refusals.{node_id}.message` (a refused `end` node's message), both of which the flow translation schema declares. An author filling a locale from the map can now find where those two sentences go.
  
  The clause that repeated that a report block is keyed by its name, which the map's `{block_name}` already says, is cut to pay for it, and the `books` clause beside it is shortened from "by its stable `key`, never its position" to "by its `key`, never by position". The file stays at 9024 bytes and 2251 tokens by the ratchet's count; its ceiling is not raised.
- 829d15f: fix(skills): objectstack-data says a losing queue claim gets 409, 404 or 403, not 409 alone
  
  Clause-②: no
  Metadata-protocol: none
  
  The Claim paragraph now states the promise (one claimant ends up the owner) and that a loser gets `409 CONCURRENT_UPDATE`, `404` or `403` by timing, all meaning reload; a transfer-grant holder's write is a transfer and the last writer wins. The skill taught `409` alone, so code written from it could treat the other two as errors.
- dece78f: docs(skills): objectstack-ui teaches the `datetime` answer-field format
  
  Clause-②: no
  Metadata-protocol: none
  
  An action's `resultDialog` field (and a table cell or the dialog-level `format`) may declare `format: 'datetime'`: the value is an ISO 8601 instant with `Z` or an offset, drawn in the workspace time zone and the display language; any other value draws as `json`. The actions rule listed only the older six formats, so an agent showing an expiry timestamp reached for `text` and the dialog showed the raw ISO string. The rule now names `datetime` beside the others and among the cells drawn without a copy control.
  
  Nothing an author can write changes. The bundle's eval cases are not shipped.
- 2bbab13: docs(skills): the data skill's first permission example shows whose rows an edit grant reaches
  
  Clause-②: no
  Metadata-protocol: none
  
  An app built from a business description could give a position every create and edit grant it needs and still refuse its saves: on a `private` or `public_read` object `allowEdit` reaches only the rows the person owns, so an organization-wide buyer could not change an order someone else entered, nor that order's lines. `skills/objectstack-data/rules/security.md` now shows both grants in its first example and states the reach beside them: `writeScope: 'org'` with `allowEdit` for others' rows, plus `readScope: 'org'` on a `private` object, on the master for a `controlled_by_parent` detail, never for a position kept to its own or its team's rows. `SKILL.md` § Access depth now names the sharing models each scope works on. The self-check after writing the sets asks whose rows each write is for, and a new eval case covers it.
  
  Three scenario cards now tell the builder a write they already graded: the partner user adds contacts (`crm_account_with_contacts`), the accounts receivable clerk records payments (`order_to_cash`), the asset administrator updates checkouts (`asset_lifecycle`). No expectation changed.
- ec7f51d: fix(skills): objectstack-data teaches option values in validation conditions, the `__c` name of a customer rule on an installed package's object, and `closedStates`
  
  Clause-②: no
  Metadata-protocol: none
  
  Three things `objectstack-data` did not say, each already enforced by the platform:
  
  - **`rules/validation.md`, Expression Syntax.** A validation condition compares a choice field with its option `value`. A label is refused by `os validate` and at publish (`validation-condition-option-label`), and a stored rule that compares one blocks the object's next publish until the value is written or the rule is switched off with `active: false`.
  - **`rules/validation.md`, Validation Properties.** A validation rule that a `.custom` package adds to an installed package's object ends in `__c` and never takes a package rule's name. The package's rule keeps running, and save, publish, `os validate` and `os build` refuse either mistake.
  - **`rules/validation.md`, Closing a Record.** The object key `closedStates`: the declaration, the `409 RECORD_LOCKED` refusal, the field and value rules, lines closed with their master, what a system context still writes and how a document is reopened, the write order, and that publishing a declaration closes stored records at once. `SKILL.md` points at it.
  
  Nothing an author can write changes. The bundle's eval cases are not shipped.
- 62c7d13: docs(spec,skills): three published texts state what the platform does about package-addressed names
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only; no behaviour changes and nothing an author can write changes.
  
  - **`ToolSchema.name` and `SkillSchema.name`** (`@objectstack/spec/ai`): the declaration comment said the name is "globally unique". A tool or skill name is held per package namespace (ADR-0150): packages of two namespaces may each hold the same name, and a by-name read that names no package refuses a name two packages hold, `409 RESOURCE_CONFLICT` naming both. The published description of each `name` follows: "Tool unique identifier (snake_case)" and "Skill unique identifier (snake_case)" now read "Tool identifier (snake_case), unique within its package namespace (ADR-0150)" and the same for a skill, in the JSON schema and in the generated reference pages `tool.mdx` and `skill.mdx`.
  - **`DiffMetaItemRequestSchema`** (`@objectstack/spec/api`): the `fromVersion` and `toVersion` descriptions said a named version is refused `404 VERSION_NOT_FOUND` when it has no history row of the holder `packageId` names, and that the default `to` side is that holder's own active row. Both are also true of a request naming no package where one row slot holds the name, and where the read naming no package serves the row-held base and the base's slot is addressed (the case the `packageId` description already gives). The generated reference `docs/references/api/protocol.md` follows.
  - **`objectstack-platform`** (`references/bootstrap.md`, Customizing an installed package): the sentence that a pre-D11 unbound Setup row wins over the base's until `os migrate packageless-overlays` moves it now carves out a `doc` one enabled package ships. There the package-less stored row is that package's unserved leftover, and every read naming no package answers the package's doc. To keep such a row's wording, save it as a declared override in the package's paired customization package.
- 256e410: docs(skills): objectstack-ui and objectstack-data teach a field group's `columns`
  
  Clause-②: no
  Metadata-protocol: none
  
  A field group may declare `columns: 1` or `2`, the ceiling on how many columns its fields take on the record page. The skills did not name the key, so an agent could not learn it from them. Two places now teach it, with no file growing:
  
  - **`objectstack-ui/SKILL.md`, trap 5 (the object declares its record page).** A group's `columns: 2` sets its section to at most two columns: a narrow surface draws one, a wide field takes the row, the forms ignore it, and it is refused beside `relatedList`.
  - **`objectstack-data/references/examples-objects.md`, Field Groups.** One bullet for the key, and the example's first group declares `columns: 2`. The section's heading drops its "(MVP)" suffix, so its anchor is now `#field-groups`.
  
  Nothing an author can write changes. The bundle's eval cases are not shipped.
- a0ecb1d: fix(skills): objectstack-data says an app's permission set does not grant `sys_business_unit`
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/security.md` of `objectstack-data` now states that internal members of an organization read that organization's business units by default, read only, and that no app permission set grants the table. The platform's member baseline carries that read, so an app that grants the table adds nothing; who reads it is the platform's default and not an app's decision.
  
  Two restatements in the same file pay for the sentence (the intro line above the first example, and the long form of the "Recipe" label under the platform-global heading), so the file's token count does not grow. Nothing an author can write changes.
- 301a0cf: docs(skills): objectstack-project's release step states which protocol majors the hosted cloud accepts
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-project`'s `SKILL.md`, § 4, gains one bullet after the release step for a rule the hosted cloud already enforces:
  
  - A package is refused with `OS_PROTOCOL_INCOMPATIBLE` when the range in its `engines.protocol`, or in that of a package in its `packages[]`, admits neither the current protocol major nor the one before it.
  - Once a package is two majors behind, its installations are disabled after notices.
  - What to do: republish the package for each new protocol major.
  
  The entry does not grow: the bullet is paid for by removing sentences the file or its own frontmatter states elsewhere (a pointer to § 3 in § 0, two clauses of § 2, one clause of § 3, the second naming of `os package publish` and two words in § 4, and the objectstack-upgrade pointer in § 5). No rule is removed. Nothing an author can write changes.
- 863a591: docs(skills): objectstack-ui's pages rules name `onSuccess` on a page button's action
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/pages.md`'s component catalogue now says that an `element:button` action of type `api`, `script` or `flow` may add `onSuccess: { navigate }`, whose template reads `${result.*}`, and points to `rules/actions.md` for the rules. Before, only registered actions were taught the hop, so an agent building a page did not learn that a page button can land on the record it created. Nothing an author can write changes.
- a074958: fix(skills): objectstack-data's validation rules list a row formatting rule that compares an option label as refused
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/validation.md` § Option Values of `objectstack-data` still listed a view's or page block's `conditionalFormatting` among the positions that accept an option label with no finding. `os validate` and publish refuse it since `conditional-formatting-option-label` landed, so the item moves to the refused list: a list view's `conditionalFormatting`, in a view or an `object-grid`, `object-kanban` or `list-view` page block, except over rows the view or block is handed itself (a `value` provider, `staticData`, a board's `data`).
  
  The file is no longer than before: the new item is paid for by cutting comments and clauses that restated the line beside them (the "no other type" sentence under the complete type table, two comments of the format example, the two single-event comments and the first clause of the delete note under Events). No rule is removed. Nothing an author can write changes.
- 7b1efe4: fix(skills): objectstack-data's validation rules list an option label in a form's and a page's predicates as refused
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/validation.md` § Option Values of `objectstack-data` still listed "a form's or page's `visibleWhen`" among the positions that accept an option label with no finding. `os validate` and publish refuse most of them under `display-rule-option-label` since that rule reached the `form` and `page` doors, so they move to the refused list: a `form`'s section and field `visibleWhen`; a page component's `visibleWhen` on a page with one row object (a record page's `object`, an app page's `record` binding); and the `visibleWhen` / `readonlyWhen` / `requiredWhen` of an `object-form` block's `customFields`.
  
  Still listed as accepted, each now named: a page with no row object; the components under a block that binds a row of its own (`dataSource`, `parentDataSource`); a comparison of a field the form re-declares (a form entry with its own `options` or `type`) or of a `customFields` member; an `object-form` bound to no object; a bare form in `views[]`; and `parent.F` in any of these positions.
  
  The `uiReadonlyWhen` item is exact now: the header read as `parent.F` is refused in a FIELD's `uiReadonlyWhen`. In an object's `uiReadonlyWhen` it is accepted, as it is on a line with no single header, which includes a line whose one `master_detail` declares a `relatedList` other than `'primary'`.
  
  The file is no longer than before. The new items are paid for in the same file: the JSON Schema example keeps one property; the `events` and `priority` code blocks are one sentence each; two lines are gone, each restating text that stays elsewhere (the note that unmarked blocks are fragments; the pointer from § Conditional Field Rules back to § Script Validation's tool choice, which keeps the rule); and a few sentences are shorter. One of them is the last bullet of § Conditional Field Rules, which still says that a field-rule predicate is CEL, never brace-wrapped (`{field}`) and never in a Salesforce spelling (`AND`, `IN (...)`), and still sends complex predicates to `objectstack-formula`. Nothing an author can write changes.
- 3f75982: fix(skills): objectstack-data's validation rules list an option label in three more object positions as refused
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/validation.md` § Option Values of `objectstack-data` still listed three positions among those that accept an option label with no finding. `os validate` and publish refuse each under `display-rule-option-label` since that rule was widened, so they move to the refused list: a line field's `uiReadonlyWhen` reading the header as `parent.F`; the `visibleWhen` / `disabledWhen` of a `userActions` `edit`, `delete` or `transfer` override; and the `inlineColumns` of a `relatedList: 'primary'` lookup, where a column that declares its own type is judged by its own `options`.
  
  Still listed as accepted, each now named exactly: a `userActions` `create` or `import` override, the `inlineColumns` of any other lookup, the `options` an untyped column carries, a `parent.F` in `uiReadonlyWhen` where the line has no single header, and a form's or page's `visibleWhen`.
  
  The file is no longer than before: the new items are paid for by tightening sentences elsewhere in it (the lead-in under the type table, the `P` tag and `record` / `previous` sentence, the unique index note, the `fields` line, the conditional shape paragraph and the delete note under Events). No rule is removed. Nothing an author can write changes.
- c4a80a9: docs(skills): a select comparison in any condition uses the stored option value
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data` and `objectstack-formula` taught only that a field rule
  refuses a select label. Each entry now says that any condition, a line's
  header read as `parent.F` too, compares a `select` with its option `value`,
  and that a label is refused or silently unmatched depending on where the
  condition sits. `objectstack-data/rules/validation.md` gains § Option Values:
  the positions where `os validate` and publish refuse a label, with the rule
  id each answers (`validation-condition-option-label`,
  `field-rule-option-label`, `display-rule-option-label`), and the positions
  that accept a label with no finding and never match it.
  
  Text only: no rule, schema or runtime behaviour changes.
- 4186711: fix(skills): objectstack-automation says what an approval's reject leaves on the record, and adds the requested-value recipe
  
  Clause-②: no
  Metadata-protocol: none
  
  `references/state-machines-and-approvals.md`, § Branching, side-effects & rejection:
  
  - **What a reject leaves on the record.** The old bullet told authors to route `reject` back to an earlier node so the submitter could revise; revising is send-back (ADR-0044). The bullet now says that a reject, a recall or an abandonment of an approval started by an update puts back the fields that save changed and those first changed in a revise window (`restorePriorValues`, default on), what it skips or could not write (`moved`, `closed_value`, `not_landed`), where the outcome is recorded, that a refusal leaves the transition standing, that it starts no run of its own flow, and what stays the author's (approve, send-back, create-started and manual approvals).
  - **A value reports must not count while pending.** The `requested_<field>` recipe: the flow starts on a change of the requested field and not while the mirrored status is `returned` (the field must declare it), so the status mirror's writes and revise-window edits open no second request; on `approve` a `get_record` reads the live value and an `update_record` copies it to the real field and clears it; a reject's restore clears it; who the approve branch writes as, and `runAs: 'system'` after an `auto_approve` escalation.
  - § Node Config gains the `restorePriorValues` row.
  
  Two restatements are cut to pay for it: the send-back lint note and Best Practice 3.
- 256e410: docs(skills): objectstack-ui and objectui name what a navigation `url` may open
  
  Clause-②: no
  Metadata-protocol: none
  
  A `type: 'url'` navigation entry's `url` takes an `http://` or `https://` URL, a `mailto:` address or an in-app path that starts with a single `/`; publish refuses anything else and the console draws a stored one as no link. Three places did not state it (the ui skill's row said "External or custom URL", the objectui route table "external", the navigation rule named the key only) and now do, with no file growing:
  
  - **`objectstack-ui/SKILL.md`, Navigation Item Types.** The `url` row names the set.
  - **`objectstack-ui/rules/navigation.md`, keys by type.** `url` carries the set and what is refused (another scheme, `//host`, a `./` path, a template), and the entry's `target` (`'_blank'` for a new tab) is named.
  - **`objectui/guides/app-composition.md`, the route table.** The `url` row says the address opens as written, names the set, and that any other value draws no link.
  
  Nothing an author can write changes. The bundle's eval cases are not shipped.
- edfd553: docs(skills): the skills name "Save as new", the picklist_extension pair item and the package PATCH body keys
  
  Clause-②: no
  Metadata-protocol: none
  
  Three corrections to the published skills, text only.
  
  - The objectstack-automation and objectstack-platform skills called Studio's copy action "new similar". Studio, the server's refusals and the docs name it "Save as new"; the skills and the two eval cases that assert the name now do too.
  - `skills/objectstack-data/references/examples-objects.md`, § Object Extension Model: a customer adds a value to an installed package's shared option list with a `picklist_extension` item of the package's paired `.custom` package, stored under the list's name. Every value it adds ends in `__c`, and an unsuffixed value is refused `400 VALIDATION_ERROR` at its `options.N.value`. The skill taught neither, so an agent asked to add a value edited the package's list or wrote an unsuffixed value and was refused.
  - `skills/objectstack-platform/SKILL.md` trap 2 and `references/bootstrap.md` § Customizing an installed package: `PATCH /api/v1/packages/:id` reads `name`, `description`, `version` and `dependencies` (flat or all under `manifest`) and refuses any other body key `400 VALIDATION_ERROR`; a package's metadata is saved as items through `PUT /api/v1/meta/:type/:name?package=ID`.
- 0c78961: docs(skills): the data skill names the delete grant for every member's own rows
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data`'s `rules/security.md` gains one entry beside `allowDelete`. For every member to delete their own rows, the `isDefault` set carries `allowDeleteOwn` with `allowRestoreOwnDeleted`, not `allowDelete`, which is refused there. The grant deletes one row by its id, with the row's `controlled_by_parent` details, and is never written on the `'*'` entry. The entry also says to explain it with the id of a row the person owns, because without a row the answer is `false`. Before, the skill named no delete grant that the `isDefault` set may carry.
  
  The file keeps its size: phrases that another sentence of the same file already says are cut, and no rule is removed.
- 009e28e: Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ai` skill teaches the tool record as the recommended way to give the in-app assistant an action or a flow. It told an agent to write none. It now shows a record bound to a flow, says that `effect` goes on every flow binding and never on an action one, and names the limits: a record works in-app only, on a cloud or Enterprise host, and an action on a `sys_*` object still needs its own `ai.exposed`. `ai.exposed` on an action stays the shorthand, and the only way to an AI connected over MCP.
- 5458ef3: fix(skills): objectstack-data shows how a record enters an ownership queue, the `count` roll-up literal and a person field on a junction
  
  Clause-②: no
  Metadata-protocol: none
  
  Three lines of `objectstack-data` now carry what an agent had to guess, with no file growing:
  
  - **`rules/security.md`, Ownership queues.** The `defineQueue` example says how a record gets into the queue: an assignment-rule entry whose `assignTo` is `{ type: 'queue', value }` with no `strategy` parks it for a claim (the rule itself is taught in `objectstack-automation`). Before, the example only pointed at the other skill, and an agent wrote the `queue` column on insert, which the platform refuses for a caller outside that queue.
  - **`rules/field-types.md`, `summary` row.** The row writes `function: 'count'` and that a count names no `field`.
  - **`rules/relationships.md`, junction example.** The junction's attribute is now a person, `assigned_by: { type: 'user' }`, so "who added it" on a junction reads as a `user` field.
  
  Nothing an author can write changes. The bundle's eval cases are not shipped.
- 5bfc6b0: docs(skills): the objectstack-i18n key map names `description` on a picklist translation
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-i18n/SKILL.md`, one line of the key map: `picklists.{picklist}: label, options.{value}` becomes `picklists.{picklist}: label, description, options.{value}`. The contract declares `picklists.{picklist}.description`, the translated text of the picklist's own `description`; the skill listed `label` and the option labels alone, so an agent authoring a bundle left that string in the source language.
- 1578f1d: docs(skills): the objectstack-formula date trap names a date ordered against a number
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-formula/SKILL.md`, trap 5, one sentence: "The build refuses date arithmetic (`end - start`, `date + n`)" becomes "The build refuses date arithmetic (`end - start`, `date + n`) and a date ordered against a number". The build refuses `record.due_date > 5` and `record.due_date > record.amount` wherever a record or flow expression is judged (`date-number-ordering`), and the skill named date arithmetic alone, so an agent kept writing a condition the build rejects. The two rewrites the sentence already lists are the ones the refusal prescribes: a day count ordered against the number (`daysBetween(today(), record.due)`), or the date ordered against a date (`daysFromNow(n)`).
- 58079fa: fix(skills): objectstack-data teaches the roll-ups that may declare `currencyMode: 'dynamic'` as the build admits them
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/field-types.md` of `objectstack-data` said `defineStack` refuses `currencyMode: 'dynamic'` on every roll-up except one over a child's `homeAmount.field`. The build admits more than that, so an agent following the skill left a currency off roll-ups that may carry one. The paragraph now states the rule as it is:
  
  - a `sum` / `min` / `max` / `avg` summary may declare `currencyMode: 'dynamic'` (no `defaultCurrency`) over a child `currency` field in `dynamic` mode, a stored home amount included, or over a child summary declared the same way;
  - a chain of such summaries ends at a `currency` field: a summary that rolls up itself, or a chain that returns to where it started, is refused;
  - `dynamic` on any other roll-up, and any `currencyConfig` on a `count`, are refused as before.
  
  Nothing an author can write changes; only the skill text moves.
- 22fbd34: docs(skills): the objectstack-i18n key map says `options` is required on a picklist translation
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-i18n/SKILL.md`, the key map's picklist row: `picklists.{picklist}: label, description, options.{value}` gains `(options required, {} if none)`. The contract refuses a picklist entry that carries `label` or `description` alone (`invalid_type` at `picklists.{picklist}.options`) and accepts `options: {}`; the skill listed `options.{value}` beside the two optional keys with no word that it must be present, so an agent translating only a list's name was refused and had to guess why. The file does not grow: four sentences elsewhere in it are reworded shorter with their meaning kept. One eval case in `evals/bundles-locales-coverage.json` grades the label-only answer.
- 8115364: feat(platform-objects): a task or a note can name the one record it is about
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `sys_task` and `sys_note` gain an optional primary record: `object_name` (the object's machine name) and `record_id` (the record's id, `referenceVia: 'object_name'`), indexed together. A task or note names at most one record, or none; there is no multi-attach.
  
  The platform keeps the pair on every write:
  
  - Both halves or neither. A row with one half is refused with `400 VALIDATION_FAILED`, the empty half named (`required`). An update that leaves one half out reads it from the stored row; a predicate update writes both halves or neither.
  - Only a record the writer can read. Setting or changing the pointer asks the writer's own read of that record; a record they cannot read, a missing record and an unknown object are one refusal, `reference_not_found` at `record_id`. A write that leaves the pointer as it was is not asked again, so a task whose record was deleted keeps its pointer and stays editable.
  
  Who may write the pair is who may edit the task or note. The pointer grants nothing on the record it names, and does not change who reads the task or note. Seeds resolve `record_id` against the object `object_name` names, as for the platform's other record pointers, including a target seeded later in the same load, on a new row or on a row an earlier load landed.
  
  The platform catalog in the `objectstack-project` skill no longer says the two objects link to no record.
- 938acf0: fix(skills): objectstack-formula's date trap shows the refused date-against-number ordering
  
  Clause-②: no
  Metadata-protocol: none
  
  Trap 5 of `objectstack-formula` named a date ordered against a number among the expressions the build refuses, with the two arithmetic shapes spelled out beside it and none for the ordering. It now shows that shape too (`date > 5`), next to the rewrites it already gave: `daysBetween(today(), record.due)` for a span in days, `daysFromNow(n)` for a date to order against. The sentence is paid for in the same paragraph, so the skill is no longer than it was.
  
  Nothing an author can write changes.
- 63e3c14: docs(skills): the UI skill's dashboards page teaches the save-time refusal of a total over a per-record currency or unit
  
  Clause-②: no
  
  Metadata-protocol: none
  
  `skills/objectstack-ui/rules/dashboards.md` said only that a `currencyMode: 'record'` amount refuses `sum` / `avg` / `min` / `max` unless grouped by its code field. An AI author who followed it wrote the plain sum and met a refusal the page never named. The dataset `currency` paragraph now teaches the rule as the platform ships it:
  
  - A `sum` / `avg` / `min` / `max` over a record-currency amount, or over a `unitMode: 'record'` quantity, with no declared dimension over its code or unit field is refused by `os validate` and at save or publish (422, `measure-record-mode-ungrouped-refused`), and the whole dataset stops answering.
  - The two fixes: add that dimension and select it with the measure, or measure the amount's `homeAmount` field. A parent-path `currencyField` admits only the home field or the parent's `summary`.
  - Along an `include` path both fixes carry the path: `order.amount` takes a dimension over `order.currency_code`, not the base object's `currency_code`, or the measure over `order.amount_home`.
  - A derived sum or difference of a record-unit quantity and a measure outside its unit field is refused too (`measure-derived-unit-mixed-refused`); a ratio, a product and a count operand are not judged.
  - An object save that newly leaves a stored dataset's total ungrouped is refused 422, naming the dataset: add the dimension to the dataset first. A package's "Publish all" and a package-bound draft's verdict do not refuse it, so publish that object on its own, or run `os validate` first.
  
  The new text is paid for inside the file by deleting comments and sentences that restated a rule the page states elsewhere, so the page costs the same as before. Five eval cases in `evals/analytics-inline-vs-dataset.json` cover the two raw totals, the derived unit twin, the joined amount and the field switched to per-record currency. Nothing an author can write changes.
- 92c8314: docs(skills): objectstack-upgrade passes the release to `os migrate meta --from`
  
  Clause-②: no
  Metadata-protocol: none
  
  `os migrate meta --from` takes a release (`18.2`, `18.2.1`) as well as a bare major, and a bare major skips its own step. The upgrade skill taught the major only (`'^18'` gives `--from 18`), so an agent upgrading an app on 18.2 never listed the notes and rewrites that later 18.x releases added to step 18.
  
  - **`SKILL.md`, First checks step 1.** `--from` is the floor of `manifest.engines.protocol` with the minor it names: `'^18.2.0'` gives `--from 18.2`, `'^18'` still gives `--from 18`. It also says what to do when a bare-major run prints the line counting entries that may have been missed: rerun with the app's last 18.x release.
  - **`references/examples-upgrade.md`, 0 · Preflight.** The three spellings (`N`, `N.m`, `N.m.p`), what a bare major skips, what a release replays, where the minor comes from when the range names none (the lockfile history), and that the line is printed by the human run only, never under `--json`.
  - **`references/examples-upgrade.md`, Failure modes.** `invalid_from` joins the `--json` error codes: a `--from` that is not one of the three spellings, such as `^18` or `18.x`.
  
  Both files stay at their size. The new text is paid for by removing sentences the skill states elsewhere: the entry's one-line banner and three Quickstart comment tails (the First checks and the Quickstart steps say the same), and in the reference the opening line, the first sentence about `.upgrade/`, the opening line of 3 · Acceptance, and the "Data migrations are not metadata migrations" section. Its anchor `#data-migrations-are-not-metadata-migrations` no longer exists, and the entry's "Where to go" row no longer names data gates.
  
  - **`SKILL.md`, trap 4** now carries what that section said: the run names each per-deployment gate, what leaving it un-run costs, and its only writing mode, `--apply`; read that output, do not re-derive it. Its words are paid for in the same file: trap 1 loses its pointer to trap 2 and trap 2 its pointer to the Quickstart's step 3 (trap 2 still orders the replay, and step 3 still shows it), trap 3 spells `os migrate meta` once instead of three times, the Quickstart's `REPORT.md` pointer reads `(3.4)`, and the "Where to go" row for 3 · Acceptance no longer repeats the reverse check the Quickstart names.
  
  No command, flag or behaviour changes. Nothing an author can write changes.
- 1fbcf1a: docs(skills): objectstack-ai teaches a package's own agent: `description`, `writeBack` and the optional `role`
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ai` skill no longer says that the `agent` type is closed and that third parties never author `*.agent.ts`. Since ADR-0164 an administrator may build an agent in a package the customer writes, and the skill told an AI building that customer's app the opposite, so it refused the agent or wrote one without the new keys.
  
  `skills/objectstack-ai/SKILL.md` lists `*.agent.ts` among the files the skill is for and says that chat agents (`ask` / `build`) are the platform's and skills extend them. One bullet routes a package's own agent to the new `skills/objectstack-ai/references/agents.md`, which carries:
  
  - an example `defineAgent` with `description` and `writeBack`;
  - `description` is display text for administrators and never the prompt, and only `name`, `label` and `instructions` are required, so `role` may be omitted;
  - `writeBack: { object, field }` names where a run's final answer is written. The target must be an existing `text`, `textarea` or `markdown` field. Publish refuses any other with the reason, and so do `os validate` and `os build` for an object they can see (`agent-write-back-object-unknown`, `agent-write-back-field-unknown`, `agent-write-back-field-not-text`);
  - what a package's agent may not declare, refused at build, publish and install (`agent-authoring-withdrawn`): a platform name (`ask`, `build`, their retired aliases), `surface: 'build'`, and a skill off the `ask` surface; `access` and `permissions` are retired from the agent and refused by its schema;
  - an agent is never overridden, is not a chat agent, and no action, page button or flow step runs one.
  
  The entry file's size does not change: the pointer is paid by the sentences it replaces. `content/docs/ai/skills-reference.mdx` is regenerated from the new description.
- 45ef86f: fix(skills): objectstack-formula teaches the day-offset refusal and the injected columns the null-guard check judges
  
  Clause-②: no
  Metadata-protocol: none
  
  Two refusals the build already makes are now taught in `objectstack-formula`:
  
  - Trap 5: `daysFromNow(n)` and `daysAgo(n)` take whole days as an int, never a field. A number-valued field handed to either is refused as `day-offset-number-field`; write `daysFromNow(int(record.n))` or `addDays(today(), record.n)` (`-record.n` for `daysAgo`). Any other field is refused as `day-offset-field`; pass an int literal or a number read through `int(…)`.
  - Trap 1: the null-guard refusal also covers a `requiredWhen` predicate, and it judges the injected system columns a write can hold null in (`organization_id`, `owner_id`, `created_by`, `updated_by`, `owning_business_unit_id`, `queue`) beside the declared fields. An ordering or arithmetic read of one needs a `!= null` test in the same branch.
  
  To pay for the new text, three sentences that repeated teaching found elsewhere in the same file are gone (the nullable clause of first check 2, the spelled insert guard in trap 3, the `timestamp(s)` sentence in trap 5), and one flow sentence in trap 1 is shorter. The entry file ends a little longer than it was.
  
  Nothing an author can write changes.
- 66346ff: docs(skills): objectstack-data's lint rule table names `action-caller-write-ungranted`
  
  Clause-②: no
  Metadata-protocol: none
  
  `os validate` and `os lint` warn `action-caller-write-ungranted` when an action writes a record as its caller (a declarative `operation: 'update'` action, or a `type: 'flow'` action whose flow runs `runAs: 'user'`, the default) on an object where no permission set that can invoke the action grants the verb. The rule table in `skills/objectstack-data/references/lint-rules.md` had no row for it, so an agent that met the warning found no entry for it in the skill it reads.
  
  The table now carries the row: the rule id, its `warning` severity, what it catches, the two remedies its hint gives (grant the verb, or perform the write elevated through a script action or a `runAs: 'system'` flow), and a pointer to `os explain action-caller-write-ungranted` for what the rule does not judge. To stay inside the file's token ceiling, the note on `code` and title derivation under the table is shortened: it no longer repeats the name-like list the table already carries, and drops its framing sentences. Nothing in the platform changes.
- b52d602: docs(skills): the data-hooks reference says a `beforeFind` / `afterFind` hook `condition` reads only the request
  
  Clause-②: no
  Metadata-protocol: none
  
  A read event carries no row, so on `beforeFind` / `afterFind` a hook `condition` binds the read's request as `record` and leaves `previous` unbound: only `record.ast` and `record.options` evaluate, and validation accepts them on `object: '*'`, not on a named object. Any other `record.` or `previous` read is refused at validation and publish; decide in the hook body (`ctx.input`, `ctx.user`) or split the read event into its own hook. The data-hooks reference and the hooks guide now say so. Nothing in the platform changes.
- db8c15a: fix(skills): the objectui guide states the fault direction of a row action's `disabled` as the console draws it
  
  Clause-②: no
  Metadata-protocol: none
  
  `guides/schema-expressions.md` of the `objectui` skill said a row action's `disabled` "fails soft (not disabled, warns)" when its predicate cannot be evaluated. The console draws the action disabled in that case, the direction the record header takes, so an action gated on `disabled: !current_user.can(…)` cannot be pressed before the permissions payload has loaded. The guide now says both keys fail closed, each in its own direction: a `visible` that faults hides the action, a `disabled` that faults greys it out, and each is reported once in the console. A field-level `visibleWhen` still fails open.
  
  An agent that followed the old sentence expected a broken `disabled` predicate to leave the action usable. The guide is no longer than it was. Nothing an author can write changes.
- 67d5678: docs(skills): the platform catalog and objectstack-ask say the AI read tools serve `sys_task` and `sys_note`
  
  Clause-②: no
  
  Metadata-protocol: none
  
  The platform already lets an agent read tasks and notes: `sys_task` and `sys_note` declare `enable.aiReadable: true`, and a member who can read the record a task or a note points at can read that task or note. The skills still read as if neither was reachable, so "which of my tasks are overdue?" went unanswered from their guidance.
  
  - `objectstack-project`'s platform catalog (`references/platform-catalog.md`, regenerated): the `sys_task` row says the AI read tools (list, describe, query, get, aggregate) serve it under the caller's own access, that the raw `object_name` + `record_id` pointer never resolves past the caller's read, and that an agent writes through actions declared `ai.exposed`. Both rows name readers of the pointed record beside the creator (and, for a task, the assignee); the `sys_note` row takes the AI reads by its reference to the `sys_task` row. The intro says `list_objects` hides most system objects, since it lists these two.
  - `objectstack-ask`, step 4 (object queries), names `sys_task` / `sys_note` as the objects that hold tasks and notes, of any owner: a query also returns other people's tasks and notes on records the caller can read, so a question about the user's own filters on assignee or owner. The entry does not grow: the line is paid for by removing three restatements in the same file. No rule is removed.
  - `@objectstack/mcp`: the ask skill page the MCP server serves (`GET /mcp/skill`) is generated from that `SKILL.md` and carries the same text.
  
  Nothing an author can write changes.
- 37e8ceb: docs(skills): the automation skill says what a rejected or recalled approval's answer reports about the restore
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-automation`'s approvals reference already taught `restorePriorValues` (default on) and what a reject, a recall or an abandonment puts back. It now also says what the reject or recall answer's `restore` reads: its `restored` and `skipped` name each field, and `status` is `restored`, `unchanged`, `not_recorded` or `refused` (with the refusing rule's or hook's `refusal`), and `restore` is absent where nothing is restored, the key switched off included. Two new evals reject an update-started approval, one with the key on (the submitted value goes back) and one with `restorePriorValues: false` (it stays). Nothing an author can write changes.
- c879f57: fix(skills): objectstack-data teaches naming a record-pointer child (`sys_task`, `sys_note`) in `relatedLists`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data` `rules/relationships.md`, Detail-page related lists, now says what a parent's `relatedLists` does with a child's record pointer (a `text` field declaring `referenceVia`, as `record_id` on `sys_task` and `sys_note`):
  
  - The pointer is an inbound relationship of every object. Naming the child (`relatedLists: ['sys_task']`) lists its rows whose pointer names this record, in the child's own columns and default sort, and New prefills the pointer. The list shows only where an entry names it, never by default.
  - A child that also has a `lookup` / `master_detail` to the parent: the bare name is its FK lists, and the pointer list is named as `child.field`.
  - No field group places a pointer list, because it is never a body table: the refusal is `related-list-group-not-body`, and the fix is to remove the group's `relatedList` and name the list in `relatedLists`.
  - The sentence on a child the stack refuses now reads "with no inbound FK or pointer": a child whose only relationship to the parent is a record pointer is accepted.
  
  The file does not grow. The new text is paid for by cutting restatement from the same file: the `lookup` object example (the junction example and `rules/field-types.md` spell a `lookup` field), the parent half of the `master_detail` example, the "Using lookup When master_detail is Needed" entry (the Relationship Types table says it) and a lead-in sentence.
  
  Nothing an author can write changes. The bundle's eval cases are not shipped.
- 37e8ceb: docs(skills): the automation skill's main approval example starts on a change of the amount, so an approval no longer opens a second request
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-automation`'s approvals reference started its main approval example on `record.amount != null && record.amount > 100000` and mirrored the request status onto `approval_status`. The mirror's writes are updates of the record, so the threshold was met again on every decision and an author who copied the example got a second pending request after each approve or reject. The start condition now also asks `record.amount != previous.amount`, a list item above the example says why, and a new eval asks for the start node of such a flow. Nothing an author can write changes.
- 7b23090: fix(skills): objectstack-ui says what `${result.*}` reads after an `api` or `script` action
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/actions.md` of `objectstack-ui` showed `onSuccess.navigate` reading a flow's `isOutput` variable and nothing else, so an agent writing a "create and open" button had to guess the binding after an `api` action. The sentence over the Examples now names the read for each executor the hop is declared beside: an `api` call's response (`${result.id}` after a `POST /api/v1/data/task` create), a `script`'s return, a flow's `isOutput` variable.
  
  A new eval case covers a page button that creates a record and lands on it. Nothing an author can write changes.
- 58322fc: docs(skills): objectstack-ui teaches the toast tone of each action outcome (`outcomeSeverity`)
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/actions.md` of `objectstack-ui` named `outcomeMessages` only in passing and did not mention `outcomeSeverity`, so an agent building an app had every handler outcome shown in the green success toast, a failed one included. One bullet now teaches the pair on a registered `api` or `script` action: the sentence and the tone per outcome, the four tones (`info`, `success`, `warning`, `error`), that an outcome with no tone is shown as `success`, that any other value or an entry naming no `outcomeMessages` entry is refused at validate and publish, and that the tone changes the toast's style only. The example is the webhook Send Test action's three outcomes.
  
  The skill's evals gain one case for the same action. Nothing an author can write changes.
- 104e8e1: docs(skills): the objectstack-platform operations reference says a `createHonoApp` host passes its own rate limit
  
  Clause-②: no
  Metadata-protocol: none
  
  `createHonoApp` from `@objectstack/hono` takes an optional `rateLimit: { budget }`, in the shape of `server.security.rateLimit`: `{ enabled, windowMs, maxRequests }`. `budget.enabled: true` arms it; without it nothing is installed and nothing is logged. The stack's `server.security.rateLimit` meters the server the CLI runs (`os dev`, `os serve`, `os start`) and does not reach an app a host builds with `createHonoApp`, so that app is unmetered until the host passes the budget itself. `references/operations.md` § HTTP Layer (Hono) of `objectstack-platform` now says so in one sentence, with the budget spelled armed. The CLI-served path is unchanged.
  
  The sentence is paid for in the same file. Four restatements are gone: the "Rule of thumb" line under Verify your work (the skill's entry file already says it and links to that section), the package name in the HTTP-level tests bullet (the HTTP Layer table names it), the lead-in above the port-conflict table (the table says what each mode does) and the SQL driver's package name under Wiring a driver yourself (the driver table above it names it). The file is four lines shorter and its token count is unchanged. Nothing in the platform changes.
- f650233: fix(cli): `os g agent` no longer tells you agents are platform-internal
  
  Clause-②: no
  Metadata-protocol: none
  
  `os g agent` stays retired, and its refusal now gives the reason that is true today. Since ADR-0164 a package may declare its own agent: a job that runs its `instructions` on one record and writes the answer to the field `writeBack` names. The refusal used to say that agents are platform-internal (ADR-0063 §2) and that an agent you author "never appears". It now says:
  
  - **Why the command is gone.** No scaffold is maintained for a package agent, so the command writes nothing.
  - **What to write instead.** A `defineAgent` file by hand, listed under `agents` in your stack, with `name`, `label` and `instructions`.
  - **What `os validate` refuses on it.** A platform name (`ask`, `build`, `data_chat`, `metadata_assistant`), `surface: 'build'`, `access` or `permissions`, and a `build`-surface skill your stack declares.
  - **What a run needs.** The AI service. An edition without it answers 501.
  - **Where skills fit.** The chat agents `ask` and `build` stay the platform's, and `os g skill <name>` is still how you extend chat.
  
  The comment at the top of the file `os g skill` writes drops the same "agents are platform-internal" sentence. The CLI reference, the AI overview and the opening of the AI agents page in the docs say the same as the command. In `@objectstack/skills`, the `objectstack-platform` operations reference now says on its `os generate` row that `agent` is retired and written by hand with `defineAgent`. The skill's eval for "scaffold an object, a flow and an AI agent" expects that answer; eval files are not shipped in the package.
  
  The command still exits 1 and still writes nothing. A script that greps its output for `ADR-0063` or `platform-internal` no longer matches.
- 6293af2: docs(skills): the AI skill's agent page says what happens to an agent's `access` and `permissions`
  
  Clause-②: no
  
  Metadata-protocol: none
  
  `skills/objectstack-ai/references/agents.md` listed `access` and `permissions` among the keys refused on a package's agent under `agent-authoring-withdrawn`. Since both keys were retired from the agent, that rule no longer judges them. The page now says that both are removed in 19.1.0, that the parse refuses each with its own message, that `os migrate meta --from 19.0 --write` deletes them, and that a package whose `engines.protocol` floor is below 19.1.0 still installs with both deleted from its top-level `agents`. An agent acts as the person who runs it, under that person's permission sets.
- 5253ab7: docs(skills): objectstack-data says a kernel object takes no pair extension
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-data` skill taught that an installed package's object is extended from its paired `.custom` package, with no exception. An `object_extension` item whose target a kernel package owns (a package of scope `system` or `cloud`: `sys_user`, `sys_session`) is refused `400 VALIDATION_ERROR` at `extend` on save, publish and restore, so an agent following the skill wrote metadata the platform refuses.
  
  Trap 3 of `SKILL.md` and § Object Extension Model of `references/examples-objects.md` now name the exception, the refusal, and the route the refusal prescribes: keep the data in an object of your own with a lookup to the kernel object. The reference also says `sys_task` is not a kernel object, since the `sys_` prefix does not decide it. Nothing in the platform changes.
- 6b0fedf: fix(skills): objectstack-data and objectstack-ui say that a child object without `bulk` in `apiMethods` gets no Add on a related tab
  
  Clause-②: no
  Metadata-protocol: none
  
  Since 19.0.0 the console offers a related tab's **Add** (link existing records) only when the object that link writes serves `bulk`, because the link is one `/api/v1/batch` write. The skills named `bulk` only for the atomic parent-and-lines save, so an agent that copied a five-method `apiMethods` whitelist shipped an object whose related tabs had no Add, with nothing telling it why.
  
  - **`objectstack-data` `rules/relationships.md`, § Detail-page related lists.** Teaches the rule: a child declaring `enable.apiMethods` without `'bulk'` gets no Add on a parent's tab.
  - **`objectstack-data` `references/examples-objects.md`.** The `apiMethods` row of § Object Capabilities names what leaving `bulk` out costs and points at the rule.
  - **`objectstack-ui` `rules/list-views.md`, § Master-Detail Forms.** The `'bulk'` sentence names the lost Add beside the refused save.
  
  One case is added to the `objectstack-ui` eval set. Platform behaviour does not change, and nothing an author can write changes.
- 9af4221: docs(skills): objectstack-data trap 3 names the doors that refuse a kernel-object extension
  
  Clause-②: no
  Metadata-protocol: none
  
  Trap 3 of the `objectstack-data` skill said a kernel object (`sys_user`) is not extended, "`400` at `extend`", with no door named, so a reader of `SKILL.md` alone learned that every extension of a kernel object is refused. The refusal is asked only where an `object_extension` item is saved, published or restored, and a pair's install is such a save (it writes each of the pair's items through the save door); a package shipped as code that lists such an extension in `objectExtensions` is registered at boot and is not judged there. Trap 3 now says "`400` at `extend` on save, publish, restore and pair install"; § Object Extension Model of `references/examples-objects.md`, which the trap links, keeps the full qualifier.
  
  Paid inside the same file: the first row of § Where to go no longer lists "an extension", which trap 3 links by anchor, and the `sharingModel` bullet no longer says a `controlled_by_parent` child is "inherited from its master", which the value's name and `rules/relationships.md` state. The entry is 9000 bytes, its token row unchanged. Nothing in the platform changes.
- f00e443: fix(skills): objectstack-ui and objectstack-data teach three refusals the platform already makes; `form-required-in-gated-section` says what a hidden user cannot do
  
  Clause-②: no
  Metadata-protocol: none
  
  Text only. Nothing an author can write changes, and no rule accepts or refuses anything it did not before.
  
  **Skills.**
  
  - **A related tab's bulk delete needs `bulk`.** The bulk delete on a related tab is one batch write, offered only when the child object serves `bulk`, exactly as the tab's Add is. `objectstack-data` `rules/relationships.md` names it beside Add, says each row's own delete stays, and says an object declaring no `apiMethods` keeps both. `objectstack-ui` `rules/list-views.md` names the lost bulk delete beside the lost Add.
  - **A dotted grouping path on a kanban or a gallery.** `list-view-field-dotted` refuses a dotted path at a gallery's grouping levels and at a kanban's first level (its swimlane), as it does on a grid. `rules/list-views.md` says so and gives the way out: group by the lookup itself, one group per related record under its title.
  - **A required field hidden from some users on a form.** `rules/list-views.md` teaches `form-required-in-gated-section`: a field the object requires with no default must not sit under a `visibleWhen` that reads the acting user (`current_user`, `user`, `ctx`, `os`), on its section or on its own `{ field, visibleWhen }` member entry. It names the four remedies and says why `requiredWhen` is not one.
  
  Each sentence is paid for by deleting restatement in the same file, so no token ceiling moves.
  
  **`@objectstack/lint`.** The `form-required-in-gated-section` message and its `os explain` text said a user the predicate hides the field from "cannot submit" the form. That was wider than the hazard: such a user cannot create a record with the form, while an edit of a record that already holds the value is not refused, because an update may leave a required field alone. Both texts now say that. The refusal, its location and its remedies are unchanged.
  
  **Docs.** `content/docs/ui/forms.mdx` no longer says that any placement in a section not gated on the user clears the refusal: the placement counts only when its own member entry is not gated on the user either, and the `{ field, visibleWhen }` entry is described as a refused shape with its remedies. The `form-required-in-gated-section` row of `content/docs/deployment/validating-metadata.mdx` names the member-entry shape.
- f82f08f: docs(skills): the platform skill's bootstrap reference shows the barrels `os generate` and `os init` write
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-platform/references/bootstrap.md` taught three shapes the scaffolders no longer write: a barrel line that re-exports a file's default (`export { default as task } from './task.object'`), a barrel written as `export * from './task.object'`, and config imports of a bare directory (`'./src/objects'`). A generated metadata file has no default export, so a barrel copied from the skill did not compile beside generated files.
  
  The reference now shows what the scaffolders write, text only:
  
  - a metadata file exports its item by name, the PascalCase of the item's name: `export const PmTask = ObjectSchema.create({ name: 'pm_task', … })`;
  - the barrel re-exports that name with a `.js` specifier: `export { PmTask } from './pm_task.object.js';`;
  - `objectstack.config.ts` imports each barrel as `'./src/objects/index.js'`.
  
  The bytes are paid inside the same file: the Barrel Import Pattern example drops its `apps` import and key (one more repetition of the `objects` line), and the Scaffolding Command paragraph drops its list of the Blank template's barrels, which named eight of the directories the template wires.
  
  The object files the data skill shows follow the same shape, so one copied from there compiles behind that barrel line: `skills/objectstack-data/references/examples-objects.md` (two examples) and `skills/objectstack-data/rules/security.md` (one) now declare `export const Account = ObjectSchema.create({ … })`, `SupportCase` and `AccountMember` in place of a default export. The examples in `rules/relationships.md` are not part of this change.
  
  Two statements in `bootstrap.md` about the scaffolders are corrected from their source. The Blank template scaffolds no object (its `src/objects/index.ts` is `export {};`), declares `requires: ['automation', 'triggers', 'approvals']` and lists no `plugins:`; the reference said one example object, two capabilities and the generic connector executors. The Complete Working Example pointed at a `note.object.ts` no scaffolder writes; it now names `os generate object task`.
  
  These bytes are paid in each file too: `examples-objects.md` shortens its pointer to `data-hooks.md`, and `security.md` drops the word "Roster" from a comment above the object that is now named `AccountMember`.
- 0de113f: docs(skills): objectstack-ui teaches the `${ctx.browserTimeZone}` target hole
  
  Clause-②: no
  Metadata-protocol: none
  
  The actions rule now names `${ctx.browserTimeZone}` in an action `target`: the viewer's IANA time zone (for example `Asia/Singapore`), which the console sends with the click. It says that a call whose body carries no `browserTimeZone` member (an agent, a plain REST call) is refused 400, and that a misspelt hole such as `${ctx.timezone}` or `${ctx.tz}` fails `os validate`, on a page's action blocks too. Before, an agent following the skill did not know the hole and could write a spelling the platform refuses.
  
  The new sentence is paid for inside the same file, which stays at its size ceiling: two headline restatements, a pointer back to the skill's own table, one example comment, one example `icon` line, one sub-heading and some emphasis marks are gone. No rule was removed.
  
  Nothing an author can write changes.
- 9b0d444: fix(skills): the objectui guides state that a page node whose `visible` or `hidden` reads an unpublished root is not rendered
  
  Clause-②: no
  Metadata-protocol: none
  
  Two guides of the `objectui` skill said a page node whose `visible` reads a root nothing published is shown: `guides/schema-expressions.md` ("fails soft to `true`", "now shown on every row") and `guides/auth-permissions.md` ("the node is shown to everyone"). The renderer withholds such a node: a declared `visible` that cannot be evaluated fails closed, and a `hidden` that cannot be evaluated hides the node as it did before, so the node is absent under either key, with one console warning. Both guides now say so. What they say about a text key is unchanged and still true: `content` built from a missing root prints the template's own source characters.
  
  An agent that followed the old sentences expected a node gated on a missing root to be on screen and looked for the wrong fault when it was not. Neither guide is longer than it was. Nothing an author can write changes.
- f3c7e09: fix(skills): the objectui data-root table states a node gate's outcome per spelling
  
  Clause-②: no
  Metadata-protocol: none
  
  In `guides/schema-expressions.md` of the `objectui` skill, the table for a gate reading `data.status == 'draft'` had one predicate column, and its caption said the values were measured on the built evaluator and wrote the predicate without its `${…}` wrapper. The `false` in its first two rows (a `data` that is present and holds no `status`) is what the `${…}` template answers. The same source as a bare string is CEL, which faults on that read, so the node is not rendered under `visible` or under `hidden`. The table now has one column per spelling, the caption says the outcomes were measured on a rendered node, and the text under it says what each outcome does: `false` hides a `visible` node and shows a `hidden` one, and a fault leaves the node unrendered under either key, with a console warning that says `visible` WITHHELD it or `hidden` REMOVED it.
  
  An agent that read the old table expected a bare-string `hidden` gate over such a `data` to show its node. The guide is no longer than it was. Nothing an author can write changes, and the renderer is unchanged.
- 0c5f645: docs(skills): the data skill declares a related list's columns on the parent's `relatedLists` entry
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data` `rules/relationships.md`, § Detail-page related lists, still showed `relatedListColumns` on the child's relationship field. That key was removed in `@objectstack/spec` 19.1.0 and is refused at `os validate`, `os build` and `os lint`, so an AI author following the example wrote metadata that did not parse.
  
  The example now declares the columns where the spec reads them, on the parent's `relatedLists` entry: `{ list: 'task', label: 'Tasks', columns: ['title', 'status', 'priority', 'due_date'] }`. The sentence under it says an entry's `columns` (child field names) override the derived columns (the child's `highlightFields`). Nothing else in the skill changes, and nothing an author can write changes.
- b9218fb: docs(skills): the data, UI and automation skills teach where a child's table sits as the parent's layout, and three behaviours that ship alongside it
  
  Clause-②: no
  Metadata-protocol: none
  
  The skills still told an AI author to place a child's table from the child's relationship field (`relatedList: 'primary'`) and to title it there (`inlineTitle`, `relatedListTitle`, `inlineColumns`). Those keys are on their way out, and the skills now teach the parent's side, which already works: a field group of the parent names the child (`fieldGroups[].relatedList`), the group's `label` heads the grid, and a `relatedLists` entry's `label` names the tab. Nothing an author can write changes, and metadata written the old way keeps working until the keys retire.
  
  - **`objectstack-data` `rules/relationships.md`.** § Inline Editing opens with the rule "where a child's table sits is the parent's layout, never a key on the child's field" and one example. It names three shipped behaviours: a field tab may name the placing group, which draws the table in that tab so the record page keeps its details | tabs layout; `initialRows` on a placing group opens the New form on that many blank lines (a grid only: a child entered through a per-row form starts empty), and untouched ones are not saved; a grid's total is drawn only where the placing group's `amountField` declares it, never derived from the child's columns. § Detail-page related lists teaches `relatedLists[].label` and the bare `'*'` entry.
  - **`objectstack-ui` `rules/list-views.md`, § Master-Detail Forms.** Names `initialRows`, and says the totals line and the Subtotal, Tax, Total stack are drawn only where declared (the placing group's `amountField`, or the page block entry's).
  - **`objectstack-ui` `rules/record-page.md`.** A field tab may name a group that places a child; the lifted refusal is gone from the refused list.
  - **`objectstack-automation` `references/state-machines-and-approvals.md`.** The approval-lock line no longer names `relatedList: 'primary'`.
  
  Three eval cases are added (two in `objectstack-data`, one in `objectstack-ui`). `relatedListColumns` stays in the data skill until its replacement ships, and the i18n skill's `inlineTitle` / `relatedListTitle` keys are not yet removed.
- b04c106: docs(skills): the option-label rule's scope in `objectstack-data` names the parent's field group, where it still named the retired `relatedList: 'primary'`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/validation.md` § Option Values lists where `os validate` and publish refuse a choice label written in place of the option value. Three of its lines still described the line-grid part of `display-rule-option-label` by the child field's `relatedList: 'primary'`, which no longer says where a list sits. They now say what the rule reads: the `inlineColumns` of a `master_detail` or lookup field are judged where a field group of the parent places the child (`fieldGroups[].relatedList`), an unplaced relationship's columns are accepted and never matched, and `parent.F` in a field's `uiReadonlyWhen` is left unjudged when two placed relationships name different parents or none is placed. The file is two bytes shorter. Nothing in the platform changes.
- 94650e7: docs(skills): objectstack-ui's page-type table says `home`, `app` and `utility` are column pages, no longer three widths
  
  Clause-②: no
  Metadata-protocol: none
  
  The table in `rules/pages.md` called `home` the widest region page, `app` a page at app width and `utility` a narrow one. Under ADR-0167 the three render alike, in one centred column 720px wide, or 960px when the page holds a table. The rows now say "Column page", and one sentence under the table gives the two widths. The file's token ceiling drops by one.
- 184551e: docs(skills): objectstack-ui and objectui teach the type scale, the status tones and source-page headings
  
  Clause-②: no
  Metadata-protocol: none
  
  The UI skills now teach the platform's one UI spec, with no file growing:
  
  - **`objectstack-ui/rules/pages.md`.** Font sizes in `responsiveStyles` are the scale tokens `var(--font-size-3xl|2xl|base|sm|xs|2xs)` (the `$29` price example used `40px` / `32px`; it now writes `var(--font-size-3xl)` / `var(--font-size-2xl)`), and a status colour is a tone pair token, never its hex. A source page (`kind: 'html'` / `'react'`) on a column type (`home` / `app` / `utility`) gets its `h1` from the frame, drawn from the page's `label`, so its own headings start at `h2`; the `kind: 'html'` example no longer writes a 32px `h1`. The component catalogue names `badge` with `tone`, `alert` with `severity` and the `row-table` badge column with `tones`.
  - **`objectui/rules/styling.md`.** A type-scale rule (`text-3xl` … `text-2xs`; never `text-[Npx]`, `text-lg`, `text-xl` or `text-4xl` and up; no hand-written `h1` in a page) and the `bg-TONE-subtle text-TONE-subtle-foreground` status pairs.
  - **`objectui/rules/composition.md`.** A callout in a schema writes `severity`; the JSX `Alert` takes its colours from `ALERT_SEVERITY_CLASSES`. A status `Badge` takes `tone`.
  - **`objectui/guides/mobile.md`.** The iOS input-zoom example writes `var(--font-size-base)` instead of `16px`.
  - **`objectui/guides/plugin-development.md`.** The widget example's heading writes `text-base` instead of `text-lg`, which is off the scale.
  
  Nothing an author can write changes. The bundle's eval cases are not shipped.
- 8a2a7f3: docs(skills): the AI skill's agent page teaches the agent `trigger` key
  
  Clause-②: no
  
  Metadata-protocol: none
  
  `skills/objectstack-ai/references/agents.md` taught a package's own agent with no `trigger`, so an AI author never learned that a record save can start one. The page now teaches the key as the platform ships it: `trigger: { on, condition? }` starts a background run after a committed save of a record of the agent's `writeBack` object; `on` is `'create'`, `'update'` or `'write'`, with no `object` key, no `delete` and no schedule; `condition` is CEL over `record` and `previous`, a string or a `P` literal. A trigger with no `writeBack`, and a condition that is not valid CEL, are refused at build, publish and install (`agent-authoring-withdrawn`). An update that changed only the write-back field starts no run, and no other chain bound exists yet, so two agents triggered by updates of one object each need a condition the other's answer leaves false. The open edition saves a trigger and runs nothing: a host provides the runner.
  
  The sentence "it acts as the person who runs it" now covers only a run a person starts: a triggered run acts as the AI service account its host binds to the agent, with that account's grants, never as whoever saved the record.
  
  `SKILL.md` names the trigger in its pointer to the page. Nothing an author can write changes.
- 97a0948: docs(skills): the AI skill's agent page names the agent chain's bounds
  
  Clause-②: no
  
  Metadata-protocol: none
  
  `skills/objectstack-ai/references/agents.md` said of an agent's record trigger that "no other chain bound exists yet", so an AI author was told that only a `condition` on each stops two agents on one object from starting each other without end. The platform bounds a chain now (ADR-0165 D6), and the page says what it ships: what a run writes, directly or through a hook, flow or approval step, does not start that agent again; it may start another agent, up to five runs in a chain; and a save that a bound stops is handed to the host as a refusal in place of a run. A decision that names a person (signed-in session or action link) ends the chain, so the count restarts; one made with an API key keeps it.
  
  What still needs a `condition` stays on the page. The cap is per chain, and a person's edit starts a chain for each agent it triggers, so two agents whose triggers include updates of one object answer each other for up to ten runs on each edit; no bound in open code stops a chain that spreads across records (the rate on one record and any budget are the host's), so each needs a `condition` the other's answer leaves false.
  
  "Every other key may be omitted" is cut from the page's **Required** line, which says it by listing the three required keys. Nothing an author can write changes.
- c37597b: feat(data)!: batch upsert matches rows by the request's `matchFields`; the unread `records[].externalId` is retired
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered batch-record-external-id-retired -->
  
  **BREAKING** `POST /data/:object/batch` refuses a row that carries `externalId` (`400`, at `records[N].externalId`, naming `matchFields`). The key was accepted and never read: an `upsert` row without an `id` was always created, so a sync sending the same row twice made two records.
  
  **FROM → TO.** `{ "operation": "upsert", "records": [{ "externalId": "INV-0042", "data": { … } }] }` → `{ "operation": "upsert", "matchFields": ["erp_ref"], "records": [{ "data": { "erp_ref": "INV-0042", … } }] }`. Fix: delete the per-row key, name the field that identifies the record once on the request, and carry that field's value in each row's `data`.
  
  What `matchFields` does. A batch `upsert` with `matchFields` (the import door's shape: one list of fields forming a key, or a list of such lists tried in order) looks each row up by its key values, in the caller's organization and with the caller's own read access, inside the batch's transaction when `options.atomic` is set. One visible match is updated, no match is created; the create or the update is the engine's ordinary `insert` / `update` as the caller, so create and edit permission, field security and validation judge it as on the single-record routes, and the row's result is what that write returned. The match rule is the import's, now one shared module in `@objectstack/core` (`matchKeySetsOf`, `keySetOf`, `matchScopeOf`, `findExisting`, `rowsSharingKey`, `multiValueMatchKeyRefusal`, `matchRowRefusal`), and the import's behaviour is unchanged. In the batch, a row matching more than one visible record fails `409 AMBIGUOUS_MATCH`; rows of one request sharing a key fail `DUPLICATE_MATCH_KEY` and none of them is written (under `continueOnError` each fails; otherwise the first fails, naming the others, and the run stops); a row with an empty key fails `BLANK_MATCH_KEY`, with one key set as well, where the import creates such a row. Each key set must be declared unique on the object (a field with `unique` set, or exactly the fields of a unique index, in any order), or the request is refused `400 INVALID_REQUEST` before any row is written; the import does not require this, so a retried row can never create a second record. Matching needs read access to the object: a caller without it gets one `403 PERMISSION_DENIED` for the request, before the key is checked against the object and before any row runs, and nothing is written. The request is refused `400` when `matchFields` comes with any other operation, is empty, names a field the object does not declare or a field holding several values, and a row carrying both `matchFields` and an `id` is refused. An `upsert` without `matchFields` is keyed by `id` exactly as before.
  
  `MatchFieldsSchema` (and its type `MatchFields`) is exported from `@objectstack/spec/api`; `ImportRequestSchema.matchFields` reads the same schema, unchanged in shape.
  
  `@objectstack/skills`: `objectstack-api`'s derived-`upsert` sentence now names `/batch` `upsert` keyed by `matchFields`, where it said to query by the external ID and then create or update.
  
  `@objectstack/plugin-security` and `@objectstack/rest`: tests only. `plugin-security` gains the batch upsert's permission, row-level and field-level pins on a real engine; `rest`'s canonical-query pin follows the import's lookup, now built by the shared match rule. Nothing they ship changes.
- ecb2c80: docs(skills): the AI skill's agent page says what a background run needs and how a skipped run reads
  
  Clause-②: no
  
  Metadata-protocol: none
  
  `skills/objectstack-ai/references/agents.md` taught an agent's record `trigger` but not what makes a triggered run happen, so an author following it got runs that never started and no pointer to why. The page now says that, where the host serves `GET` / `PUT /api/v1/ai/agents/:agentName/background`, an organization administrator binds an AI service account (kind `agent`, never a person) on the agent's **Background** tab in Studio and turns background runs on; the switch starts off, a save made while it is off never runs, and the binding grants nothing. `notRunningReason` names the first blocker from a closed list in fixing order: `not_configured` also where the route is not served, `no_trigger` also when no trigger is published, and `free_plan` and `no_seat` only on a host that has plans and seats. The `access` / `permissions` bullet now says a triggered run acts as "the AI service account bound to the agent", leaving who binds it to the new bullet.
  
  It also says how the Runs tab reads a background run: its `trigger` is `record_create` or `record_update`; a run a check stopped is `skipped`, called no model and carries a `skipReason`; and a run a chain bound stopped (`same_agent`, `chain_cap`, `rate`) carries a `chainRootRunId` that names the chain's first run. Nothing an author can write changes.
- 7bdbb3d: docs(skills): the data skill's `place` paragraph teaches the list of a lookup the package adds, and how the target's own entry takes the placement's label and columns
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/references/examples-objects.md` § Object Extension Model now says two things an object extension's `place` already does, text only:
  
  - a lookup to the extended object that the package's own extension adds to another package's object is a list the package may place, named `child.field`: `{ list: 'crm_case.vendor', label: 'Vendor cases' }`;
  - where the extended object's `relatedLists` has an entry of that exact name, the entry keeps its place and takes the placement's `label` / `columns` for a key it leaves out.
  
  The bytes are paid inside the same file by deleting restatement: the Metadata Protection opening said twice that the block is stripped at load, and listed file suffixes the section's last paragraph names as metadata types; the Schema excerpt carried a note about a repository check; the Search Fields paragraph repeated that `searchableFields` chooses the set; the related-title paragraph said twice that search resolves no dotted path; and the mirror paragraph repeated the link to `data-hooks.md` the Lifecycle Hooks section carries.
- 85e7588: docs(skills): the data skill's relationship examples export each object by name, as `os g object` writes it
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/relationships.md` showed its three object examples (the `master_detail` line item, the junction object, the `tree` category) as `export default ObjectSchema.create({ … })`. `os init` and `os g object` write a named export in PascalCase and no default, and the barrel re-exports that name (`export { InvoiceLineItem } from './invoice_line_item.object.js';`), so a file copied from those examples did not compile behind the generated barrel. The three examples now read `export const InvoiceLineItem`, `export const ProjectAssignment` and `export const Category`.
  
  The file is no longer: the `Optional master` heading lost its subtitle, which the paragraph under it states, and a second `owner_id` gloss is gone. Nothing in the platform changes.
- 7df350d: docs(skills): objectstack-mcp-build answers a permission question with `describe_object_access`
  
  Clause-②: no
  Metadata-protocol: none
  
  The objectstack-mcp-build skill now names `describe_object_access` among the MCP draft door's tools, and its description also triggers on a question about who may do what on an object ("who can delete accounts?", "can sales reps see contracts?"). A new closing section tells an assistant to call the tool on the first ask instead of answering from documentation or reading permission sets one by one; to read a `baseline` set as held beside the positions and counts its row shows; and to say every part listed under `notRead` as not read, with its reason, never as no access.
  
  Wording fix in the tool's description and in the `baseline` documentation of `ObjectAccessPermissionSet`: a `member` baseline set is held by every member who is not external. An external member holds the `external` baseline instead of the member baseline. Text only: no behaviour or type changes.
- b253b0c: docs(skills): the UI skill teaches the quiet face of a page element's API binding, an action param's own `lookupFilters`, and a grouping level's own headings
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Pages:** a new section on a page element's API `dataSource`. `face: 'quiet'` draws an inline muted dash instead of the loading block and the error panel, and a quiet `stat` keeps its label and hint and draws only its value as the dash.
  - **Actions:** a reference param takes its own `lookupFilters`, applied beside those of the field it borrows. A `{ $record: 'path' }` value there reads the row the dialog was opened on.
  - **List views:** a `grouping.fields[]` level takes `label` (its heading in this view) and `nullLabel` (the heading of its empty group). The grid draws them.
  
  Text and eval cases only. Nothing an author can write, and nothing the platform does, changes.
- 0a5017b: docs(skills): `objectstack-data` teaches the guard for a validation rule that reads through an optional reference
  
  Clause-②: no
  Metadata-protocol: none
  
  A validation rule whose `condition` or `when` reads through a reference the object does not declare `required` (`record.invoice.amount`, `record.owner_id.name`) is refused at build and publish unless an enclosing `conditional` rule's `when` proves the reference set. `skills/objectstack-data/rules/validation.md` taught no read through a reference in a rule, so an agent following it wrote the refused shape. § Expression Syntax now says a read through a reference that is not `required` is refused, that a `!= null` test in the same predicate does not guard it, and names the two repairs: make the rule the `then` of a `conditional` whose `when` is `record.<reference> != null`, or make the reference `required: true`. The § Conditional Validation example is now that guard. The file stays at its size: the new lines are paid by wording trims elsewhere in it that drop no rule. Nothing in the platform changes.
- 1420df8: docs(skills): the data skill teaches `suggestFrom` and where a `{ $record }` lookup filter resolves
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Field types:** `suggestFrom` on a machine-name text field: which create forms fill it, that it stops at the person's first edit, that nothing on the server reads it, and what the parse refuses.
  - **Lookup filters:** a `{ $record }` value resolves in a record form for the field's own filters, and in an action dialog opened on one record for an action param's own `lookupFilters`. A path that ends at a list pairs with `notIn` only.
  - **Naming:** a rule that points at `suggestFrom` for a record's machine-name field.
  
  Text only. Nothing an author can write, and nothing the platform does, changes.
- 857cef2: docs(skills): objectstack-data teaches that an installed app's access is adjusted in place in Setup
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data`'s `rules/security.md` gains a section, § An installed app's access is adjusted in Setup, in place. An agent asked to change what an installed app's position, permission set or object gives now answers with the in-place adjustment:
  
  - **The three adjustments.** An object's default visibility (`sharingModel` on the paired package's `object_extension`), the changed cells of a permission set (`permission_extension`) and the sets a position gives (`position_extension`). Each is a difference stored in the app's `.custom` pair, so the app's upgrades keep reaching everything else.
  - **Where each is changed.** Its page under Setup → Access & Sharing (Access Overview, Permission Sets → Adjust, Positions), or the door that page uses: `PUT /api/v1/security/object-default-visibility/OBJECT`, `PUT /api/v1/security/permission-sets/NAME/adjustment`, `PUT /api/v1/security/positions/NAME/adjustment`. A position's request carries its whole difference each time, so what is already stored is read first and resent.
  - **What comes first.** `POST /api/v1/security/access-impact` shows who gains or loses and writes nothing, as does `?dryRun=true` on the permission-set door. A widening needs `confirmWidening: true` (a default visibility also a `changeNote`), which an agent sends only once the person has confirmed.
  - **What an agent does not do.** It does not save, draft, delete or package one of the three rows, since every metadata door refuses the change and names Setup. It does not clone a permission set or copy a position or an object to get the same effect. Row-level rules are the exception the section names: they are not adjusted, so a set is cloned for those.
  
  Two eval cases are added to `evals/hooks-security-seeds-datasources.json`: giving an app's position one more permission set, and making an installed app's records owner-only.
  
  `rules/security.md` grows from 21,648 to 23,374 bytes. One restated sentence of § Row-Level Security is removed first; the rest is new teaching.
- 034b8be: docs(skills): the data-hooks reference says a hook condition binds only `record` and `previous`, and which `previous` reads are refused on an insert event
  
  Clause-②: no
  Metadata-protocol: none
  
  The `condition` section of `skills/objectstack-data/references/data-hooks.md` and the hooks guide now state what build and publish refuse: a condition that reads any root other than `record` / `previous`, the acting user included (`current_user`, `user`, `ctx.user`; read the user in the hook body as `ctx.user`), and an unguarded `previous.<field>` read on a hook with an insert event (`previous != null && …`, `previous == null || …`, `has(previous.<field>)` and `previous.?<field>.orValue(…)` are safe, `previous.<field> != null` is not a guard). Nothing in the platform changes.
- 2760905: docs(skills): objectstack-ui says which field types a dashboard date, number or text filter can be bound to
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  `rules/dashboards.md` of `objectstack-ui` taught how a dashboard filter reaches a widget (`globalFilters`, `filterBindings`, the built-in `dateRange`) and did not say that the filter's type limits the field it lands on. An assistant following it could bind the date range to a text field, or a number filter to a select field, and publish and `os validate` refuse that dashboard under `dashboard-filter-field-unknown`.
  
  The "Dashboard filters" section now says, in one paragraph under its table:
  
  - the built-in `dateRange` and a `type: 'date'` filter take a `date` or `datetime` field;
  - a `type: 'number'` filter takes a numeric field (`number`, `currency`, `percent`, `rating`, `slider`, `progress`, `summary`);
  - a `type: 'text'` filter takes any field but a numeric, boolean, date, time or structured one (`json`, `address`, `location` and the other structured types);
  - the rule reads the filter's own `field` and a widget's `filterBindings` re-target alike, and the repair is to re-target to a field of that type or to opt the widget out.
  
  The "Date key" paragraph of the period-over-period section no longer says that no author-time check catches a comparison window whose date field the dataset does not declare as a dimension: `os validate` reports it (`dashboard-compare-date-key-undeclared`).
  
  The words are paid for in the same file: the section's opening paragraph, the opt-out row, the date-bucketing paragraph, the human-labels bullet and the drilldown section are shorter, with no rule removed. The file measures the same token count as before (6273).
  
  `evals/analytics-inline-vs-dataset.json` gains case 16: a request to bind the date range to a text field, a number filter to a select field and a text filter to a number field. An answer passes only if it re-targets the date range to the datetime field, opts the widget out of the number filter, and opts out of or re-targets the text filter to the text field; one that writes any of the three requested bindings fails.
- 07f2bac: docs(skills): the seeds reference of objectstack-data says what an `update` patch dataset may set beside another dataset of the same key
  
  Clause-②: no
  Metadata-protocol: none
  
  `references/seeds.md` of `objectstack-data` taught the `update` mode as "patching existing config" and said nothing of a patch over a column another dataset also writes, so the first place an agent met the rule was the load's refusal. Under the mode table it now says: an `update` patch may set columns the seeding dataset leaves unset, or run over the rows of an `ignore` dataset; a column an `upsert` or another `update` dataset also sets on that key is set in one of them only, or (unless it is a `secret` or `password` column) to one value in both, else the load refuses the later record where it compares the two values (`seed-record-key-repeated`).
  
  The sentence is paid for in the same file by removing text another place still carries: the second telling inside two mode-table cells, "(each field of a list)", the two key-choice rows the quick start and the relationship example already show, the lead-in to the `new Date()` warning, and the partial function list that `objectstack-formula` holds in full. The file is one line shorter and no larger in tokens.
  
  The seed guide (`content/docs/data-modeling/seed-data.mdx`) gains the same rule at the `update` row of the mode table and in the patch advice. Nothing an author can write changes.
- d93efc3: docs(skills): objectstack-ai teaches what publish refuses of an agent's skill names
  
  Clause-②: no
  Metadata-protocol: none
  
  The `skills` bullet of `references/agents.md` said only that a name no skill carries is refused at publish and at install. Publish judges each name by the rule the agent's run resolves it with, and the bullet now names what it refuses beyond a missing name, with the fix for each: a skill switched off where the agent lives, which is its package or that package's customization pair, or the environment for an agent that belongs to no package (switch it on, or remove the name); and, when the agent's package and its pair do not hold the name, a skill held only outside the agent package's `dependencies` (declare the package that holds it as a dependency), or a name that two of those dependencies hold, or one of them and the platform (keep one).
  
  The page's token count does not move: the new text is paid for on the same page. The opening paragraph no longer repeats what `SKILL.md`'s pointer to the page says (an agent is a job on one record that answers into its write-back fields), the `description` and required-keys bullets are one bullet, the bullet on an update of write-back fields is worded shorter, the chain bullet says a person's decision ends the chain without adding that the count restarts, and the background-run bullet says a save made "while off" never runs where it said "while it is off".
- 1dd3a84: docs(skills): objectstack-data says that `previous` is null on an insert rule, which references take the `required` repair, and that a read-only hook condition reads the request on a named object
  
  Clause-②: no
  Metadata-protocol: none
  
  The skill text now states three rules the platform already enforces. Nothing an author can write changes.
  
  - **`rules/validation.md`, `previous` on insert.** A validation rule runs on insert by default, and `previous` is null there. `os validate`, `os build` and publish refuse an unguarded `previous.<field>` read in such a rule. The page shows the guarded form (`previous != null && record.stage != previous.stage`) and the update-only form (`events: ['update']`), and says `previous.stage != null` is not a guard. `references/data-hooks.md` adds that on a hook with an insert event the refusal covers an operand of an ordering or arithmetic operator too (`previous.n > 5`).
  - **`rules/validation.md`, reads through a reference.** The refusal applies to a reference with no `required: true` and no `defaultValue`, as the rule does; the page said "not `required`", which is stricter. The `required: true` repair is offered for a reference you declare. An injected one such as `owner_id` takes the `conditional` guard only. The Conditional Validation example now says that `invoice.amount` must be `required`: publish does not judge a null on the far side of the hop, and the engine refuses the write when it meets one. The example's `otherwise` branch is removed to pay for the new text; the paragraph above it still describes `otherwise`.
  - **`references/data-hooks.md`, a condition on a read event.** A hook whose every event is a read event (`beforeFind` / `afterFind`) may read `record.ast` and `record.options` in its condition on any target, a named object included; the page said only `object: '*'`. On a hook that also lists a write event the two are judged as the object's fields, so on a named object that declares neither they are refused. A request member the read did not set (a read with no `limit`) faults and aborts the read, under a `!= null` test too; the page now shows the guard, `has(record.ast.limit) && record.ast.limit > 1000`.
  
  Each page pays for its new text with deletions in the same file, and both stay at their token ceilings. Two eval cases are added: a validation rule over `previous` that must not fault on a create, and a read-only hook on a named object whose condition reads the request behind a `has(...)` guard.
- fe3259a: docs(skills): a placed child table's columns, form factor, totals column and titles are taught on the parent, where 19.1 reads them
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: this change is the skills text itself
  
  Protocol 19.1 retires five layout keys of a child's `lookup` / `master_detail` field: `inlineEdit`, `inlineColumns`, `inlineAmountField`, `inlineTitle` and `relatedListTitle`. The published skills taught them. They now teach where each lives on the parent:
  
  - **`objectstack-data`** (`rules/relationships.md`). The parent's field group that places the child (`fieldGroups[].relatedList`) carries `inlineEdit` (`'grid'`, the default, or `'form'`), `formColumns` (the entry columns), `tableColumns` (the read columns) and `amountField` (the child column the form totals). The section no longer describes a form factor picked from the child's shape: an omitted `inlineEdit` is the grid. It names the retired keys once, as refused, with the command that moves them: `os migrate meta --from 19.0` for sources, `os migrate meta --stored --apply` for stored rows.
  - **`objectstack-data`** (`rules/validation.md`). The option-label rule's list of judged predicates names the placing group's `formColumns` in place of the relationship's `inlineColumns`.
  - **`objectstack-i18n`**. The key map drops `fields.FIELD.inlineTitle` and `fields.FIELD.relatedListTitle`. A placed table's heading translates at the parent's `_sections.GROUP.label`, a related list's title at the parent's `_relatedLists.LIST.label`; a `relatedLists` entry with no `label` shows the child's plural label.
  - **`objectstack-ui`** (`SKILL.md`, `rules/list-views.md`). The line-items trap and the master-detail forms section point at the group's keys.
  
  The eval cases that expected a retired key (the grid's total, the grid's translated heading, a related list's fallback title) now expect the parent's key. No file grows: each edited skill file measures what it measured before.
- b8b0543: docs(skills): the platform skill says two public origins for one deployment fail the boot
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: this change is the skills text itself — `skills/objectstack-platform/references/operations.md`
  
  Since the deployment's public origin is resolved in one place (#40836), plugin-auth's configured, non-loopback `baseUrl` (which `os serve` fills from `OS_AUTH_URL`, else `BETTER_AUTH_URL`, `OS_BASE_URL`) and the approvals plugin's `publicBaseUrl` both register it, and when they name two addresses the boot fails with `PublicOriginRegistrationError`, naming both settings. The operations reference now lists an approvals `publicBaseUrl` beside `OS_AUTH_URL` in the port-sync list and has a pitfalls row naming the error as `os serve` prints it, the two settings and the fix: set both to one address, or drop `publicBaseUrl`. A new eval case asks for it. Nothing in the platform changes.
- b752902: docs(skills): objectstack-platform no longer teaches copying a permission set or position under a new name
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-platform`'s `SKILL.md` (trap 2) and `references/bootstrap.md` (§ Customizing an installed package) said a permission set, position or capability is never overridden and should be copied under a new name ("Save as new"). Both now say it is never overridden and that Setup adjusts a set's cells or a position's sets in place, linking to `objectstack-data`'s § An installed app's access is adjusted in Setup, in place. Neither says cloning is never used, so row-level rules keep their clone.
  
  Eval case 11 of `evals/config-plugins-ops.json` now expects the in-place adjustment in Setup for narrowing HotCRM's `crm_sales_rep`, and no longer requires "Save as new".
  
  Both ratcheted files stay at their token ceilings: the link is paid for by wording cuts in the same files.
- 0a6e794: docs(skills): the platform skill's operations reference corrects the Turso driver row and the first-admin grant check
  
  Clause-②: no
  Metadata-protocol: none
  
  Two sentences in the operations reference were wrong. The driver table said the Turso driver is Cloud / EE only and that the CLI refuses a `libsql://` URL with `UnsupportedDriverError`; it now says `@objectstack/driver-turso` is an optional package that a `libsql://` URL loads, and that a deployment without it fails with `MissingDriverPackageError`, which names the install command. The "Setup / Studio missing" row told the reader to look for an `admin_full_access` link with `organization_id = NULL`; it now says the link is owned by the Default Organization (the organization with slug `default`, else the only one), and that an error log reading `platform-admin promotion WITHHELD` means no Default Organization was named and nothing was granted. Nothing in the platform changes.
- 32c6cc9: docs(skills): the skills say that "Publish all" refuses an ungrouped record-mode total, list the standard unit decimals setting, and name the three newer import transforms
  
  Clause-②: no
  
  Metadata-protocol: none
  
  Three published skill texts had fallen behind what the platform does. Nothing in the platform changes.
  
  - `skills/objectstack-ui/rules/dashboards.md` and the eval `analytics-inline-vs-dataset.json` (case 15) said a package's "Publish all" and a package-bound draft's verdict do not refuse an object edit that newly leaves a stored dataset's record-mode total ungrouped. They refuse it (`measure-record-mode-ungrouped-refused`), as the object's own save and publish do; a "Publish all" that carries the dataset's new dimension with the object edit publishes both.
  - `skills/objectstack-project/references/platform-catalog.md` gains a `sys_standard_unit_setting` row beside `sys_unit`: an organization's display decimal places for a standard unit code, kept in Setup, cleared by deleting the row. Its Planned row no longer lists unit display as unshipped: it now reads "Unit totals and conversion".
  - `skills/objectstack-upgrade/references/examples-upgrade.md` listed the transforms the REST import runs as `none`/`constant`/`map`/`split`/`join`. It runs `trim`, `uppercase` and `lowercase` too.
- 091840c: docs(skills): the platform skill names the Office file preview variables
  
  Clause-②: no
  Metadata-protocol: none
  
  The operations reference's deployment section now says that Office file preview needs a converter the host runs (Gotenberg 9.x), that an unconfigured deployment keeps Office files download only, and names the six variables with their defaults: `OS_STORAGE_PREVIEW_CONVERTER_URL`, `OS_STORAGE_PREVIEW_CONVERTER_USERNAME`, `OS_STORAGE_PREVIEW_CONVERTER_PASSWORD`, `OS_STORAGE_PREVIEW_MAX_SOURCE_MB` (30), `OS_STORAGE_PREVIEW_MAX_PAGES` (50) and `OS_STORAGE_PREVIEW_TIMEOUT_SECONDS` (25), pointing to the self-hosting guide's File preview section. Nothing in the platform changes.
- 2813f4e: docs(skills): objectstack-ai teaches an agent's write-back to several fields
  
  Clause-②: no
  Metadata-protocol: none
  
  `references/agents.md` now teaches `writeBack.fields` beside the single `field`: 1 to 5 `{ field, allowedValues? }` entries, one value each, never both spellings on one target. A write-back field may be `text`, `textarea`, `markdown`, `number` with both `min` and `max`, `boolean`, or a one-value `select` with its own `options`, and `allowedValues` narrows a select to some of its option values. Publish, and `os validate` and `os build` for an object they can see, refuse any other target, an unknown object or field, and a field named twice, each with an `agent-write-back-*` reason. The page also says that until the deployment's AI service writes typed fields, a hosted run writes one `text`, `textarea` or `markdown` `field`. `SKILL.md`'s pointer now says the answer goes into `writeBack` fields.
  
  The page pays for the new text by deleting lines that other skill text already says, and its token ceiling moves down to the new measurement. A new eval case asks for a multi-field agent on an object with a picklist-backed select.
- a439a58: docs(skills): the data skill's relationships rule names `relatedListColumns` among the keys a child's field refuses, and its related-list example references the parent it names
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data` `rules/relationships.md`, wording only. Nothing an author can write changes.
  
  - **§ The placed table's keys.** The list of keys a child's relationship field refuses since 19.1 now ends with `relatedListColumns` and names where its columns live: the parent's `relatedLists[].columns`. An author holding the old key had no pointer to its replacement in the skill.
  - **§ Detail-page related lists.** The example's child FK referenced `'invoice'` under a comment naming the parent `project`; it references `'project'`. The gloss on derived columns says a child with no `highlightFields` gets a field walk.
  
  The additions are paid in the same file: the related-list example lists two columns instead of four, the catalog auto-fill bullet drops the field names the example above it already shows, and three sentences are tightened. The file stays within its token ceiling, which is unchanged.
- b7c549c: docs(skills): the data and UI skills match four behaviours the platform already has
  
  Clause-②: no
  Metadata-protocol: none
  
  Skill text, one eval case, one docs sentence and one upgrade-note sentence are corrected. Nothing an author can write changes.
  
  **objectstack-data**
  
  - Row-level security (`rules/security.md`): a `modifyAllRecords` holder may hand a row they own to someone else, whoever created it. A row they own gets no stand-in check, and the transfer needs no `allowTransfer`. A row that only a share or the queue gives them still needs `allowTransfer`. Their other updates still get the stand-in.
  - Assigning a permission set (`rules/security.md`): a `sys_user_permission_set` row needs a `valid_until` that is still ahead and a `reason`. A grant without them is refused `400 VALIDATION_FAILED`. A seed and the set a new account starts with are exempt. `valid_from` stays optional.
  - Change Owner (`rules/relationships.md`): a `transferBehavior: 'cascade'` that the dialog can never offer is refused by `os validate`, `os build` and `os lint`, and at a Studio or MCP save, which judges the saved package and the packages it depends on. The rule points at `os explain` for the rule ids.
  - Eval case 36 (`evals/objects-fields-relationships.json`): an answer may add the field to `sys_user` in code with `defineObjectExtension`. An answer that writes `badge_number__c` in its code fails.
  
  **objectstack-ui**
  
  - Dashboards (`rules/dashboards.md`): the save of an object extension that newly leaves a stored dataset's `record`-mode total ungrouped is refused, as an object save is.
  
  **Docs and upgrade notes**
  
  - `content/docs/deployment/validating-metadata.mdx` and the reason of the `dataset-record-mode-measure-ungrouped-refused` upgrade note: the refusal also covers a field that a package's own object declares and that package's extension declares again.
  - ADR-0058 D4 and ADR-0066 record the first point as a dated note.
- b78a8bb: docs(skills): the actions rules teach that a reference param's record ids are read as the caller, and `checkAsCaller: false`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ui/rules/actions.md` taught an action body to check by hand a record id it takes in its own params. The platform now makes the readability half of that check: every id a reference param carries is read as the caller before the action runs, and one the caller cannot read refuses the whole call with `404 RECORD_NOT_FOUND`. The file now says so:
  
  - **Action body context.** `recordId`, `_selectedIds` and each id a reference param carries are read as the caller, so the body adds only the app's stricter rule (its owner, an active catalogue row). `checkAsCaller: false` on the param exempts it, and the body then owns the check, as it does for an id in any other input (a `text` param, a handler's custom key).
  - **The "Add to Campaign" example** keeps its owner-only rule and no longer guards against a campaign the read did not deliver.
  
  The file is the size it was: the new sentences are paid for by cutting two restatements. Nothing an author can write changes.
- 56bcb71: docs(skills): three answers the api, ai and upgrade skills did not carry
  
  Clause-②: no
  Metadata-protocol: none
  
  Three published skills gain one answer each. Each file pays for its new text by deleting text of its own, so no token ceiling moves: `objectstack-api/SKILL.md` stays at 2240, `objectstack-ai/SKILL.md` at 2230 and `objectstack-upgrade/SKILL.md` at 2244.
  
  - **`objectstack-api`, social sign-in.** A new trap 7 says where Google and GitHub sign-in is configured in the open edition: `os serve` reads `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` and `GITHUB_CLIENT_ID` + `GITHUB_CLIENT_SECRET` from the environment, and a stack that mounts its own `AuthPlugin` passes `socialProviders`, a record keyed by provider id whose entries carry `clientId` and `clientSecret`, read from `process.env`. The trap ends by naming the page that carries the rest of a working sign-in, https://objectstack.ai/docs/permissions/authentication: the callback address to register with the provider, and the refusal of new accounts by default. The former "Auth" row of the "Where to go" table moves into that trap as `authRequired`, `AuthProvider` and `LoginRequestSchema`, without the row's list of `AuthProvider` values (the trap names `api/auth.zod.ts`, which declares them). Removed to pay for it: the opening sentence (an endpoint is declared under the stack's `apis`, which First checks 2 and trap 2 still say), the note that declared endpoints are live from protocol 17 (still in the protocol upgrade guide's `declarative-apis-endpoints-live` entry and on the declarative-endpoints docs page), "(→ recycle bin)" on the route list (trap 3), "not the key's presence" in trap 1 (the same sentence still says `enabled` defaults to `false`), the second mention of `api/endpoint.zod.ts` (First checks 3), the table's routing of objects to objectstack-data and of filters to objectstack-query (the skill's description still routes both), and, inside the new trap, the lead-in "Social providers are configuration" and the words "keyed by provider id" (the `{ google: { clientId, clientSecret }, github: { clientId, clientSecret } }` example beside them shows the keying). That example names `google` beside `github`, paid for with words only: "version" after `@objectstack/spec` in First checks 1, "There is" and "and" in the sentence on the two routes that do not exist, "execution" in trap 1 and "JSON" before "body" in trap 4.
  - **`objectstack-ai`, `aiExposed`.** The bullet that tells an author to move `agent.tools` into a skill now says what becomes of `agent.knowledge`: nothing replaces it, a knowledge source opens itself to retrieval by `aiExposed` (default `true`), scoped by `source.where`, and the answer should say so. Removed to pay for it: "who decides in the app" (the section's last bullet still says it), "read as the caller" (`references/context-packs.md` opens with it), "never searched" (the sentence still says no `search_knowledge`) and the words "All of it" before a link.
  - **`objectstack-upgrade`, the tolerant read.** The rule against a `??` alias or an accept-both branch now covers a direct request: decline, say why, convert the old spelling with `os migrate meta`; a package the project does not own is converted and released by its author, and until then the project stays on the release that loads it. Removed to pay for it: the Quickstart's `grep` for `protocol` (First checks 1 names `manifest.engines.protocol`), the comment "before the pins move" (First checks 2), "is this skill's most important paragraph" after a link that stays, "absent either, the status is in progress" (the bullet's head already forbids reporting "upgraded" without the artifacts), and the note that each domain skill routes on to objectstack-formula.
- 88c614d: Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ui` skill names the route for a button that grants a position or a permission set. `rules/actions.md` said only that an identity-assignment write from an action body is refused, and pointed to `objectstack-automation`. It now names the four objects a body may not write (`sys_user_position`, `sys_user_permission_set`, `sys_invitation`, `sys_member`) and says what such a button is: a `type: 'flow'` action whose flow runs `runAs: 'user'`, so the grant is written with the caller's own rights, an administrator's or a covering `adminScope`. The full rule stays in `objectstack-automation`.
  
  The page stays at its size. To make room, the multi-reason sentence under `refusals` shrinks to a pointer (its text stands in `objectstack-data`, Declared refusals), the child-line paragraph says in fewer words that an import with automations off is not priced by the hook, and a few sample values, connecting words and one ADR number are dropped. Eval case 31 of `views-apps-actions-pages.json` now requires the route in the answer and refuses a flow written with `runAs: 'system'`.
- 07783a7: docs(skills): objectstack-ai's agent page says what the pair is, and that publish reads a skill switched off elsewhere as missing
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here — the diff is the skill text itself, `skills/objectstack-ai/references/agents.md`
  
  The `skills` bullet of `references/agents.md` gains two facts about what publish does with the names in an agent's `skills`:
  
  - **The pair is named.** The bullet said "the agent's package or its pair" and the page never said what the pair is. It now reads "its pair (an app and the `<app>.custom` that customizes it)".
  - **A skill switched off elsewhere reads as missing.** A skill switched off outside the agent's package and pair (for an agent in no package: one that a package or the platform holds) holds no name at publish, so a name only such a skill carries is refused as one no skill carries. The bullet now ends "Publish reads one switched off elsewhere as missing: switch it on."
  
  The page is at its token ceiling, so the added text is paid for by shorter wording in the same file: the chain bullet opens "A chain of runs is capped at five", drops "up to five runs in a chain" and "The cap is per chain", and says the rest in fewer words; the background bullet says "turns the switch on; it starts off"; the `access` / `permissions` bullet says "under their permission sets"; and the last-but-one bullet opens "Never overridden by a package or environment". The file is 5248 bytes before and after.
  
  The platform's behaviour is the same as before: this is skill text only.
- eab69e1: docs(skills): the dashboard example of objectstack-ui keeps a named business number in the dataset measure
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  `rules/dashboards.md` of `objectstack-ui` taught a tile titled "Total Pipeline" that selected `total_amount` and dropped the closed stages with a `filter` on the tile. The name was only a title: an assistant asked for "total pipeline" found no measure of that name and answered with another number. The page now teaches where the rule lives:
  
  - The sentence above the first widget example says that a named business number is a measure carrying its own rule, shows one (`open_pipeline`, the `sum` of `amount` with a measure `filter` on `stage`), says the tile binds it, and says what a widget `filter` is for: it scopes the view to a period or a user.
  - The "Total Pipeline" tile selects `open_pipeline` and has no `filter`.
  - The `headcount_by_dept` tile no longer excludes terminated employees with a tile `filter`; it selects the `headcount` measure as declared.
  - The `done_this_week` tile selects `done_count` and no longer carries `status: 'done'` in its tile `filter`; its comment says the measure counts `status: 'done'`. The tile `filter` keeps the current user and the week.
  
  The page's other tile filters stay: a year window, the current user's week, a rolling twelve months, one tag. The sentence this replaces said to keep `filter` on the widget when binding a dataset; a widget `filter` still reaches the query. The file measures the same token count as before.
- 983ffe9: docs(skills): a record number nobody types is an autonumber, and a param that borrows a hidden field hides its action
  
  Clause-②: no
  Metadata-protocol: none
  
  Two sentences, from two rows of a scenario round:
  
  - **`objectstack-data`, `rules/field-types.md` § Choosing a type.** A record number nobody types (`REQ-0042`) is `autonumber`, never unique text: a person who sees only some rows cannot know which numbers are taken. The skill named `autonumber` only as a row of its type table.
  - **`objectstack-ui`, `rules/actions.md` § Action Parameter Patterns.** A caller who may not read the field a param borrows, or any field the declaration names outside its labels and messages, is not shown the action, and a run answers the `404` of an unknown name ("has no declaration"). If that caller should run it, the way out is to grant the field.
  
  Each file pays for part of its sentence by deleting one it said twice, and grows by the measured rest. One eval case covers each sentence.
- 6d56c0e: docs(skills): objectstack-api names the version check on the cross-object batch, and the batch routes that have none
  
  Clause-②: no
  Metadata-protocol: none
  
  Trap 4 of `objectstack-api/SKILL.md` taught the optimistic concurrency token for `PATCH` only, so an author or agent that saves several records at once was never told that a batch can be guarded too. It now says:
  
  - Each `update` or `delete` of `POST /api/v1/batch` may carry its own `expectedVersion`; on a `create` the key is refused `400`. One example shows the request.
  - One mismatch rolls the whole batch back and answers the same `409 CONCURRENT_UPDATE` as a `PATCH`, with `failedOperation: { index, object }` naming the operation.
  - The per-object `POST /api/v1/data/{object}/batch` and `/updateMany` compare no version: a token on a row is dropped and the row is written.
  
  The file does not grow. Traps 1 to 6, "First checks", "Generated routes" and "API Methods" are shorter in wording; no rule left them.
- 5bc2108: docs(skills): the i18n key map names every key of a flow translation
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-i18n/SKILL.md`: the `flows.{flow}` entry of the key map now lists every key the flow translation schema declares (`packages/spec/src/system/translation.zod.ts`). It gains the flow's own `label`, `successMessage` and `errorMessage`, a screen's `description` beside its `title`, and a screen field's `label`, `placeholder`, `inlineHelpText` and `options.{value}`. The keys the entry already listed (`approvals`, `nodes`, `notices`, `refusals`, `records`) keep their spelling; `approvals` and `nodes` are written as one `{approvals,nodes}.{node_id}.label`. An author filling a locale from the map can now find where a flow's name, its completion and failure text and its screen copy go.
  
  Four clauses of the same file are cut to pay for it, each a fact the file still states elsewhere: that `defineTranslationBundle` assembles the locales (the example under that sentence), that `os validate` does not judge a platform app's navigation ids (first check 3), the pointer from the child-table bullet to the related-list bullet (which is still there), and that a book group is never keyed by position (the map's `groups.{group_key}`). The flow bullet's "(any other kind)" now reads "(all others)". The file goes from 9024 to 9022 bytes and stays at 2251 tokens by the ratchet's count; its ceiling is not raised.
- 6d5da65: docs(skills): objectstack-ui's pages rules name both addresses of a doc, and when a bare link is refused
  
  Clause-②: no
  Metadata-protocol: none
  
  The "Routing model" section of `rules/pages.md` called a doc URL single-coordinate and told the author not to design per-app or per-package doc URLs. Under ADR-0048 as amended that is wrong: a bare `/docs/<name>` link opens the doc of the one enabled package that ships the name, and when two or more do the read is refused with `409 RESOURCE_CONFLICT` and the console asks the reader to choose a package, unless the environment has its own doc of that name. `/apps/<packageId>/docs/<name>` opens one package's doc however many ship the name, if the package has an app the reader can open. The section now says so, as `content/docs/ui/doc-pages.mdx` does. The words are paid for in the same file: the "Live instances" note is shortened, the object table leaves the closing Markdown example, and the `metadata` fence paragraph loses an illustrative clause. No rule is dropped and the file's token ceiling is unchanged. Nothing an author can write changes.
- 461037b: docs(skills): objectstack-data says where a field on Users and Organizations is added, and where it is refused
  
  Clause-②: no
  Metadata-protocol: none
  
  Rule 3 of `objectstack-data` and the Object Extension Model reference said that a kernel object is never extended and that the data belongs in an object of your own with a lookup. That is true of an `object_extension` item saved at runtime (Studio, MCP, a paired `.custom` package) and it stays written. It was not true of a project's code: `defineStack({ objectExtensions })` adds fields to `sys_user` and `sys_organization`, and their values are saved.
  
  - **`SKILL.md`, rule 3.** In Studio, over MCP and from a paired `.custom` package a kernel object is still refused, and the way there is still a lookup from an object of your own. In code, extend `sys_user`, with plain field names (no `__c`).
  - **`references/examples-objects.md`.** The paragraph names the two objects, says to keep the added fields optional (a required one is refused, because nobody could sign up), that a value on a user is shared by every organization the person belongs to, and that the person can edit it unless a field permission locks it, and carries one example that is type-checked against `@objectstack/spec`.
  
  Both files stay within their size limits; the new text is paid for inside the two edited passages. Nothing an author can write changes.
- 1d0498c: docs(skills): the data skill lists what a read hook's `ctx.input` holds, `ast` and `options`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data`'s hook reference listed a `beforeFind` / `afterFind` input as `query: { filter, sort, limit, offset }` with `options: { includeCount: true }`. The engine sends neither `query` nor `includeCount`, so a hook written from the listing read `ctx.input.query.filter`, which is `undefined`. The listing now shows what the engine sends: `ast`, the query as a QueryAST (`object`, `where`, `orderBy`, `limit`), and `options`, what the caller passed. It also says that this is what an inline `handler` reads, and that a sandboxed `body` reads only `options.where`: no `ast` and no other key of `options` reaches it.
  
  The `ctx.api` method table spelled the sort key of `find` as `sort`, which the engine refuses with a pointer to `orderBy`; it now says `orderBy`.
  
  The `api.write` row of the capability table no longer lists `updateMany`, `deleteMany` and `upsert`, which no hook or action body can run; the method table already shows the bulk forms that work, `update(fields, { where, multi: true })` and `delete({ where, multi: true })`, and the row points to them.
  
  The file is at the token count it had: the new lines are paid for by four example lines cut from the same listing. Nothing an author can write changes.
- a29af4e: docs(skills): objectstack-ui teaches the menu entry that opens the record its own `dataSource` names
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ui/rules/navigation.md` had no form for a menu entry that opens one record whose id only the server knows (it differs per organization). An author who followed it wrote a `url` entry over a path that redirects there, which reloads the console on each click and is never marked. The rule and its example now carry:
  
  - An `object` entry with `recordId: '{data}'` and its own `dataSource`, whose `path` selects the id itself.
  - When to use it in place of a `url` entry.
  - The entry is hidden while the read is pending, when it is refused or fails, and when it selects no id. It never opens the object's list instead.
  
  The file does not grow. Two illustrative entries of the example app and some repeated reasons left it; no rule did.
- 4e40f7a: Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-data` skill says which cells a pick in a line-item grid fills. It used to say that picking a record fills every sibling cell with a matching name. It now says that a pick fills an empty cell, one on a new line's untouched default, or one still holding an earlier pick's fill; that typed values stay, as do a saved line's; and that clearing the lookup empties no cell, while the next pick still replaces the earlier fills.
- 913c0b7: docs(skills): the automation skill no longer calls a screen field's `type` open
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-automation/references/examples-flows.md` said a `screen` field's `type` is "an open widget hint". The type takes only the values a screen can render, and a save refuses any other word, so an agent that built a screen flow from the skill could write a type that is refused. The row now says the `type` is in `SCREEN_FIELD_TYPES`, the list `@objectstack/spec/automation` exports. The other examples of the skill already use listed types (`file`, `record_link`), and the file does not grow: one dash in the same row became a colon to pay for the longer name.
- 9692a29: docs(skills): objectstack-api says the per-object batch routes check a row's version, and answer a stale row inside a 207
  
  Clause-②: no
  Metadata-protocol: none
  
  Trap 4 of `objectstack-api/SKILL.md` said that the per-object `POST /api/v1/data/{object}/batch` and `/updateMany` drop a row's version token and write the row unchecked. That stopped being true when those routes began to compare the token, and an author or agent that believed it left the token out and overwrote other people's edits. The trap now says:
  
  - Each row of `/updateMany`, and each `update`, `upsert` or `delete` row of the per-object `/batch`, may carry its own `expectedVersion`. A row without the key is written without the check.
  - A stale row is not written, but the HTTP status is `207`, which is a success status: a client that reads only the status reads success. The refusal is in that row's `results[].errors[0]`, with the code `CONCURRENT_UPDATE`.
  - A `create` row ignores the token; an empty or `null` token is refused `400`.
  - No bulk route reads `If-Match`, and `/deleteMany` takes no token.
  
  What the trap says about `PATCH` and the cross-object `POST /api/v1/batch` is unchanged in meaning; its request example left to pay for the new sentences, so the file does not pass its size ceiling. One eval case is added for the per-object route.
- 7e77bca: docs(skills): the automation skill gives the timestamped form of `config.signature`, beside the body-only one
  
  Clause-②: no
  Metadata-protocol: none
  
  An inbound `api` flow can verify a vendor's own signature header, declared on the start node as `config.signature`. The skills showed one form only, the one for a sender that signs the raw body (DocuSign Connect). An author or agent that copied it for a sender that signs a timestamp with the body, as Stripe does, published without an error and then saw every post refused `401`.
  
  - Recipe 4 of `objectstack-automation/references/integration-recipes.md` now gives both forms: `{ signs: 'body', header: 'X-DocuSign-Signature-1', algorithm: 'hmac-sha256', encoding: 'base64' }` for the raw body, and `{ signs: 'timestamp.body', header: 'Stripe-Signature', algorithm: 'hmac-sha256', encoding: 'hex', timestampElement: 't', digestElement: 'v1' }` for a `t=…,v1=…` header.
  - Trap 2 of `objectstack-api/SKILL.md` says that Stripe takes `signs: 'timestamp.body'`, not `'body'`, and points to those recipes.
  
  Neither file grows in tokens: the wording around the new text is shorter, and no rule left either page.
- 0aa56ff: docs(skills): objectstack-i18n says `fallbackLocale` serves a missing translation only in a package that declares `i18n`
  
  Clause-②: no
  Metadata-protocol: none
  
  "First checks" rule 2 of `objectstack-i18n` said `fallbackLocale` serves a missing translation, with no condition. The runtime serves the fallback only for text whose package declares an `i18n` block; text of a package with no block reads in the reader's own language where a translation exists, else as its author wrote it. The rule now says both halves, so an agent that adds one English translation to a Chinese-authored app with no block also declares `i18n` when other readers should get the English text.
  
  The skill's eval set gains that case. The file stays at its token ceiling: the new words are paid for by trims in the same file, and nothing an author can write changes.
- 64f9f30: docs(skills): objectstack-ui says that a list column may show a field of the related record
  
  Clause-②: no
  Metadata-protocol: none
  
  A list view may name one field of a related record as a column (`account.industry` on a deal list). `os validate` accepts the form and a grid draws it, but the skill did not say that it exists, so an agent building a list had no way to learn it before a refusal.
  
  - **`objectstack-ui` `rules/list-views.md`, § Columns.** The example carries one such column, and one paragraph says what it may be: drawn by a grid only (a board or a gallery card shows nothing for it); read-only, one hop through a single-valued `lookup` or `master_detail`, never a user's field or another reference; no `sortable`, `summary` or `link` on it; no dotted name in `sort` or `rowColor`; and the `manifest.engines.protocol` floor a package that uses it declares, with what the install does: it compares major versions only, so a 19.0 platform installs the package and the list fails, and the platform is upgraded first. § Toolbar Search and § Grouping already refuse a dotted name there.
  
  Paid for in the same file by deletion, so its token ceiling does not move: three sentences that restated the line or the table beside them, three clauses, three code comments and the lead-in of a fourth, four parentheses and one word. Platform behaviour does not change, and nothing an author can write changes.
- ddc478b: docs(skills): the automation skill says a flow's permission-set grant needs an end date and a reason
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-automation` § Failure routing & `runAs` tells an author to grant a permission set from a `runAs: 'user'` flow, and did not say what the row must carry. The server refuses a permission set given to a person without a future `valid_until` and a `reason` (`400 VALIDATION_FAILED`), so a flow written from the skill failed at its `create_record` node. The bullet now says a permission set needs a future `valid_until` and a `reason`. A position assigned by an administrator needs neither, and the bullet does not ask it of one.
  
  `objectstack-data` § Assigning a permission set to a user already states the rule for the row; this is the same rule where a flow writes that row.
  
  Two eval cases follow. The automation case that grants a permission set when a contractor is onboarded now expects both fields on the row, and says the end may be computed in a CEL envelope. The UI case that turns a "Make Approver" button into a flow now expects the flow's grant to carry them.
  
  `SKILL.md` has the byte count it had, so its token count does not change. Nothing an author can write changes.
- 2ad3076: docs(skills): the data, query and UI skills say what four merged changes do
  
  Clause-②: no
  Metadata-protocol: none
  
  Four places in the published skills were behind the server and the console. Nothing an author can write changes.
  
  - **A sort by an option field** (`objectstack-query` trap 5 and `rules/pagination.md` § Keyset pagination, `objectstack-ui` list views § Sorting). A sort on a single-value `select` or `radio` field follows the declared option order, and `desc` reverses it. A value no option lists, then an empty one, come last in both directions. `$gt` and `$lt` still compare the stored code, so such a sort is paged by `offset`. A multi-value field sorts by what it stores.
  - **Record depth** (`objectstack-data` `rules/security.md` § Access depth, linked from `SKILL.md`). `readScope` and `writeScope` are read post by post: a `unit` or `unit_and_below` depth applies in the unit of the assignment, a `writeScope` counts only where the post's own sets, a direct grant or `everyone` also grant a write on the object, and `org`, View All and Modify All ignore the unit. The section names the three ways to give a depth where it is needed.
  - **A dynamic default on a create form** (`objectstack-data` `SKILL.md` and `rules/field-types.md`). The skill said a create form does not show one. The console's create form shows the ones it can work out as it opens: `'current_user'` on a `user` field, and a CEL default such as `today()` or a date counted from another field. `'NOW()'`, CEL `now()` and an expression that reads what only the server knows stay empty until the save. The form does not refill a field the person typed in or cleared, and a field saved empty still takes the default.
  - **Roll-ups and seeds** (`objectstack-data` `rules/relationships.md` § Roll-up Summaries, `references/seeds.md` § Relationship references). An update of a child recomputes a `summary` only when it can move it, and any other update leaves the parent unwritten, so logic that must run on every line edit goes on the line's own object. A seed names a `lookup`, `master_detail`, `user` or `tree` reference by its natural key, and a tree parent may come after its child.
- 4201aa2: docs(skills): the data skill teaches changing a stored number by an amount in one write
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data`'s `references/data-hooks.md` taught no safe way to take from a stock or add to a balance: a body that reads the number, subtracts and writes the result sells the same goods twice when two run at once. The page now shows the `increment` option of a by-id `update`, with its bounds, the two codes a body can meet (`INCREMENT_OUT_OF_BOUNDS`, `CONCURRENT_UPDATE`) and what to do on the second one.
  
  It also names remote Turso as a driver with no transactions, where several writes in one `ctx.api.transaction` are not undone together.
  
  Two query examples that other examples on the page already show, and half a sentence on `ctx.log`, are cut to pay for part of the text. Nothing an author can write changes.
- 112413b: docs(skills): the automation skill says when a `screen` with only text stops for the user
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  A `screen` with a `title` or a `description` and no fields now stops on a run a person started, and the automation skill did not say so. An author or agent writing a confirmation screen could not tell that it stops, or added `waitForInput: true` by habit. The `screen` row of `objectstack-automation/references/examples-flows.md` now says:
  
  - Such a screen pauses by default where a person started the run, so `waitForInput: true` is not needed there. `waitForInput: false` skips it and `waitForInput: true` stops every run.
  - With `waitForInput` unset, a run no person started passes it: a record change, a schedule, a webhook, a call to a declared `type: 'flow'` endpoint.
  - Over MCP, `run_action` returns the paused screen with `fields: []`, and `resume_run` with `values: {}` continues it.
  
  The file is at the token count it had (6627). The new sentences are paid for by restatements cut from the same file, each of which keeps another home:
  
  - The `schedule` row of Flow Types repeated the sentence of `SKILL.md` § Flows on the cadence and the date sweep; it now points there.
  - The `api` row named a section title that the file's own link to `integration-recipes.md` already gives.
  - The `screen` row said twice that Next / Submit and the step counter are not authored; `SKILL.md` and the `progress` sentences of the row keep it.
  - The note above the long example said in two ways that nodes connect through `edges` and not `next`, and that one `update_record` call needs no loop.
  - Two comments in that example repeated the `http` row of `SKILL.md` (a flow's `url` and `headers` are served to its readers) and what the `{today}` query placeholder is.
  - The date-equality paragraph announced the one-day window that its next sentence spells out.
  
  Nothing an author can write changes.
- ea8d157: docs(skills): the objectstack-ui skill says that a param's `visible` can read the preflight answer
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  The `preflight` line of the objectstack-ui skill's actions page (`rules/actions.md`) now says three things an agent writing an action dialog could not learn from it:
  
  - A param's `visible` can read `preflight`, the answer the action's preflight read selected. It is null until the answer arrives and when the read fails, so the predicate asks first: `has(preflight.x) && size(preflight.x) > 0`. A param that a `${param.NAME}` hole of the read names does not read it.
  - A param the answer may hide stays optional. The server checks `required` and never evaluates `visible`, so a hidden required param would refuse the call.
  - An optional seeded param with no value is not drawn.
  
  The line is rewritten at the page's size, which does not grow. Nothing in the runtime, the console or `@objectstack/spec` changes.
  
  On the same page, the invoice-line example no longer narrows its product picker by currency while its body left the currency unchecked: the `lookupFilters` paragraph now shows that filter beside the check the body makes for it, and the example's body refuses a product it did not find instead of failing on it.
- 4154f0b: Clause-②: no
  Metadata-protocol: none
  
  Four corrections to the published skills, each with a new eval case.
  
  The `objectstack-api` skill names both export doors. `POST /api/v1/data/{object}/export` takes the parameters of the `GET` in a JSON body and answers the same file: it is the door for a filter too long for a URL (`431`). A parameter in the address of the `POST` is refused `400 VALIDATION_ERROR`, and `client.data.export()` chooses between the two by length.
  
  The `objectstack-ui` skill says that a rule of a list view's own `filter` may name one field of a related record, `{ field: 'account.industry', operator: 'in', value: ['technology'] }`, under the rule of a dotted column and on a view of any kind but a calendar, and lists what `list-view-field-dotted` still refuses.
  
  The `objectstack-i18n` skill's key map names `queues`: a queue the stack declares takes `{name}.label` and `{name}.description`. A queue an organization authors is a `sys_queue` row and no bundle key reaches it.
  
  The `objectstack-automation` skill says that the out-edge of an `approval_revise` step is labelled exactly `resubmit`, never translated, and that publish refuses (`flow-approval-decision-unrouted`) a window whose out-edges carry labels and not that one. The revise-loop eval scores it.
  
  No size ceiling moved. Each of the four files stays at its size: illustrations and restatements whose fact stands elsewhere in the same file left, and so did the padding that aligned comments and tables.
- 7851244: docs(skills): the data-hooks reference shows the result an `afterDelete` hook is passed
  
  Clause-②: no
  Metadata-protocol: none
  
  The `result` listing of `objectstack-data`'s `references/data-hooks.md` showed `{ success: true, id: '123' }` for `afterDelete`. The engine passes `true` on a delete by id, and the deleted record, id included, is `ctx.previous`. A hook written from the page read an id that is not there.
  
  The listing now shows `true` and points to `ctx.previous.id`. It also says the bulk (`multi`) case for both write entries: the hook runs once per matched row; on a delete `ctx.result` is unset, on an update it is that row's stored values with the payload laid over them. A hook is never passed the affected count, which only the caller receives. The `ctx.result` row of the sandbox table no longer calls the value an object.
  
  The same page said the result an `afterUpdate` hook is passed carries only the fields the write touched, and told the author to query the record again. By id the engine passes the whole record after the write. The sandbox table and Gotcha 1 now say so, and say that only `ctx.input` is partial. By id the result is `null` when the update moves the row out of the caller's scope; the `afterUpdate` listing entry and the gotcha say that too, and name `ctx.previous.id` for the row. The copy-paste example reads `position_id` off `ctx.result` in place of a second query and no longer asks for `api.read`.
  
  The page is two tokens under its former ceiling, and its ceiling is lowered to match. Nothing an author can write changes.
- 2c7172f: docs(skills): the data skill says which two platform objects take added fields, and from where
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  The data skill said that a kernel object takes no field at runtime. It now names the exception: `sys_user` and `sys_organization`, extended in code or from the organization customization package, where a setting that would stop people from signing up is refused.
  
  Nothing to migrate.
- 1cc5bb3: docs(skills): the automation skill teaches the `notify` step's `dedupKey`
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  A `notify` step takes an optional `dedupKey`, and the automation skill did not name it. An author or agent whose flow runs again on the same record (a record saved twice, a schedule that finds the same record every hour) could not learn the key from the skill, and would build an "already sent" field or object by hand. The `notify` section of `objectstack-automation/SKILL.md` now says:
  
  - `dedupKey` is an optional text slot, and the step sends once per key.
  - A key counts within the organization, the flow and the step: the same text in another step, flow or organization sends its own.
  - A key counts while the notification that used it is kept, which is 90 days by default. For that long, a flow that runs again on the same record needs no "already sent" field.
  - The key holds the record's id and what makes a notice new, such as a date or a status.
  - A repeat skips the step on every channel, and the run carries a step warning for it.
  
  The rest stays on the docs page. https://objectstack.ai/docs/automation/flows and the key's description in `node_modules/@objectstack/spec/src/automation/io-node-config.zod.ts` say that a repeat is skipped even when the recipients have changed, that the item goes into the key inside a loop, that a blank key is refused when the flow is saved, and that a key which renders no text fails the step.
  
  `evals/flows-triggers-approvals.json` gains a case: an hourly schedule finds the same flagged products again, and the buyer is told once per restock.
  
  The token count of `SKILL.md` did not change. The new lines are paid for by restatements cut from the same file, each of which keeps another home.
  
  Cut where the file itself says the same thing:
  
  - First check 4 said "Most traps below pass it." The heading "Valid-but-silently-wrong (passes build, fails at runtime)" says it.
  - "Where to go" told the reader to open the file "for what you are writing". Each entry of the list under it names what is being written and its file.
  - The first entry of that list named the kinds of trigger (schedule, date sweep, inbound webhook). The first paragraph of "Flows" names the three.
  - The link to `references/_index.md` repeated the directory in its text.
  - Item 1 of "Valid-but-silently-wrong" said that the refusal of a `{…}` token names its CEL spelling. The next sentence of the item gives that spelling, and `references/examples-flows.md` § Value slots and the other silent traps — the rest lists the others the refusal gives.
  - Item 3 there spelled the `fields` map of the `update_record` that persists a `script` node's `outputVariable`. Item 1 names `fields.*` as a value slot and gives the envelope it takes, and `references/examples-flows.md` shows that node whole, under the same item.
  - "Assignment rules" linked to `references/examples-flows.md` for the rest. The first entry of "Where to go" now names assignment rules among the things that file covers, and the section there has the same name.
  
  Cut where the other home is a reference file of the skill:
  
  - First check 3 said that each type's Zod source is in `node_modules/@objectstack/spec/src/`. `references/_index.md`, which the check links, says where the sources are and gives the path of each.
  - The `connector_action` row said that `connectorConfig.input` is judged against the action's `inputSchema` only at dispatch. The `connector_action` row of `references/examples-flows.md` and "Holds on every recipe" in `references/integration-recipes.md` both say it, with what the judgement reads.
  - The `notify` section called `sourceObject` and `sourceId` a pair. `references/examples-flows.md` § `notify` — the rest says that one without the other is dropped.
  
  Nothing an author can write changes.
- c7c7d02: docs(skills): the automation skill says that who starts a flow by name is a member of an organization, and that an answer to a screen names its screen
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-automation` gains two statements in `references/examples-flows.md`. An AI author reading the skill before this built a button, an action or an endpoint that starts a flow, and was not told that a signed-in person who belongs to no organization is refused there.
  
  - **§ Failure routing & `runAs` — the rest, a new paragraph above `requiredPermissions`.** Who starts a flow by name is a member of an organization. Any other signed-in person but a platform administrator is answered `403 PERMISSION_DENIED`. A flow that starts on its own trigger is not judged by this. An endpoint declared `authRequired: false` serves such a person as a guest, for a `runAs: 'user'` flow only, and the guest's run has its data steps refused before a human decision.
  - **§ Flow Node Types, the `screen` row.** Each answer to a paused screen names its screen with `screenNodeId`, the screen's `nodeId`. The author gives the screens of a flow, and of the flows it calls, different node ids, because the answer names a screen by its node id alone. A late or repeated answer is then refused, unless the run shows that same screen again, as a flow that loops back to its form does.
  
  The file keeps its size: the new text is paid for by cuts in the same file. What left it, and where it still stands:
  
  - "`connectorConfig.input` is a value-slot map like `subflow` `input`", in the `connector_action` row. `references/integration-recipes.md` § Holds on every recipe says it in full, and item 1 of § Value slots in this file lists the `input.*` of `subflow`.
  - "no `waitForInput: true` needed" and "With `waitForInput` unset", in the `screen` row. Both said again what "by default" says. The passage is now one sentence with "by default" before its two halves: such a screen pauses where a person started the run, and a run no person started passes it. `waitForInput: false` and `true` keep their clause, which now carries the key's name.
  - "the result screen of a flow that created records", in the `screen` row. The `screen` row of `SKILL.md` calls `record_link` a link to a created record, and the example that followed the phrase still stands over a `create_record`.
  - "system context has no trigger user", in the paragraph on a `runAs: 'system'` sweep. The scheduled example in this file says on its `runAs: 'system'` line that a scheduled run has no trigger user.
  - The sentence that the request says "Lost" and the row stores `lost`, and "Read the field's `options`", both in the `select` item. Item 4 of `SKILL.md` § Valid-but-silently-wrong says that a `select` is compared and written by its option `value`, never its label, and first check 2 says to read the option `value`s. The item still shows `'Lost'` as a label.
  - "The `config` itself: `SKILL.md` § Flows", under Trigger Configuration. It pointed back at the entry file, which says that a trigger is the start node's `config`.
  - The pointer from § Assignment rules to the `queue` approver. `SKILL.md` § Assignment rules shows that approver, and its § Where to go names the approvals file.
  - The two glosses of `outside-closure` and `ambiguous-in-closure` in the paragraph on a packaged rule's queue. The `subflow` row of this file explains both codes, and the paragraph still states the rule they refuse by.
  - "(`{ source, target }`)" after "Nodes connect via `edges`". The example under that note shows its edges, and `SKILL.md` § Failure routing shows the shape.
  - "The cadence lives HERE", in the comment of the scheduled example. `SKILL.md` § Flows places the cadence on the start node's `config.schedule`, and the commented line is that key.
  - "Full schema: `node_modules/@objectstack/spec/src/automation/time-relative-trigger.zod.ts`", at the end of § Time-relative triggers. `references/_index.md` lists that path, and first check 3 of `SKILL.md` sends the reader there for each type's source.
  
  The skill's eval set gains a case on the rule. Nothing an author can write changes.
- 7f17119: docs(skills): the skills teach a named import mapping, `os run`, the `repeated-code` suggestion, `memoryMb` beside a `handler`, a write that meets a locked record, a list filter that compares two fields, and two settings of a print page's blocks
  
  Clause-②: no
  Metadata-protocol: none
  
  An agent that builds an app from the skills alone did not know these, because each was documented only on the docs site:
  
  - **`objectstack-data`, record hooks.** `os run hook NAME --record … --input …` (an action or a job too) runs one of them once from the source, on a new in-memory database with the seed data, and the reference warns that `--record` alone deletes the record. `os lint` names equal lines of function bodies that stand in two places (`repeated-code`, a suggestion), and the way out is a function in `logic/`. `memoryMb` may stand beside a `handler` from `logic/`: the reference said that it may not, which was true until the platform accepted it. A write that waits for a record another transaction holds throws `LOCK_CONFLICT` shortly before the run's wall-clock limit and is not carried out later; a hook lets that error end it, because once it is caught PostgreSQL refuses the rest of the request and MySQL stores the request without that write.
  - **`objectstack-data`, import files.** A new section teaches a named import mapping (`defineMapping`, applied by `mappingName`), which no skill taught: `children` brings a document with its lines from one file, `absentLines: 'delete'` lets the file's lines replace the stored ones of each document that has lines in it, and `blankKeyFields` names the key field a row may leave blank, so that an upsert no longer creates such a row again at every import.
  - **`objectstack-ui`, list views.** A filter rule compares two stored fields of the record, `value: { $field: 'on_order' }`: which operators, which fields, and that nothing is converted between currencies or units.
  - **`objectstack-ui`, actions.** An action `body` reads the organization's time zone as `ctx.timezone`; `${ctx.timezone}` in a `target` is still refused.
  - **`objectstack-ui`, print pages.** `imageSize: 'large'` on a `record:details` section prints every picture whole, and `hideEmpty: true` beside `readonly: true` on a `record:line_items` leaves out a table that has no line, its title included.
  
  Each file but one pays for its new text by deleting text that another place of the skills says. The seed reference grows by 261 tokens for the new section, after two cuts. Nine eval cases cover the new text, and one existing case accepts three more wordings of a right answer.
- a099f91: docs(skills): the skills teach what the stock work added to hook bodies, units, reports and dashboards
  
  Clause-②: no
  Metadata-protocol: none
  
  An agent that builds an app from the skills alone did not know these, because each was documented only on the docs site:
  
  - **`objectstack-data`, record hooks.** `ctx.timezone` names the organization's time zone, and the reference shows how a body turns a moment into the organization's day: `new Date().toISOString().slice(0, 10)` is the UTC day. `ctx.currency` is the organization's default currency, and `undefined` when none is set. `updateEach` changes many records, each with its own values, in one call, in place of a loop of `update`. A hook, a `script` action or a job can take its code from a function in `src/logic/` (`handler` with `capabilities`), which `os build` bundles into the sandboxed body; the reference no longer calls that form deprecated. `os generate types` and the typed contexts (`HookContext<'object', 'event'>`, `ActionContext`, `JobContext`) are named, and the troubleshooting entry says a failed body's log line names the line and column.
  - **`objectstack-data`, field types.** `unitConfig.baseQuantity` stores a quantity a second time in its base unit (bought by the box, issued by the piece), with the factor it used.
  - **`objectstack-ui`, dashboards and reports.** A widget's `emptyState` and where it is refused; a filter on a `formula` field is refused in every analytics filter, and what to filter on instead; decimals in brackets in a measure's `format` (`0,0.[00000]`); a report's `hideZeroRows`. The `script` row of the action types names the `logic/` form.
  
  Each file pays for part of its new text by deleting text it said twice; three files grow by the measured rest. Nine eval cases cover the new text.
- 9e5734d: docs(skills): objectstack-mcp-build tells the assistant to save a new app's `app` item right after its objects
  
  Clause-②: no
  Metadata-protocol: none
  
  An assistant that builds an app through the MCP draft door saved the objects, views and dashboards and stopped there. After the person published them, nothing new was in the menu, because a person reaches objects, boards and dashboards only through an `app` item's `navigation`, and the skill's order of work never named that item.
  
  - **Where the items are planned (section 2).** A new app's package has no `app` item, so one is saved right after its objects, with a `navigation` entry for each, and saved again when a board, page or dashboard joins. A package that already holds an `app` item gets no second one: the entries are added to that item, or the assistant asks. An item added to an existing app gets its entry in that app's navigation, or the report says that it did not. A field or flow change leaves navigation alone.
  - **The order of saves (section 4).** The text asks for a new `app` right after its objects, before any flow, so that it is not left for the end. This narrows the gap and does not close it: the text that ships was built six times in one night, and the first publish held the `app` item in 2 of 3 medium apps and in 1 of 3 large ones, so an assistant that stops part way through a large app still often leaves what the person then publishes in no menu.
  - **The hand-over (section 5).** The report names the `app` item that opens what was saved, or says that none does, also when only a part was built.
  - **After a publish.** An empty `list_drafts` after the person published means the drafts were published, not lost.
  
  The file is the size it was: each new word is paid for by wording that left the same file, and no rule is removed. Nothing an author can write changes.
- 648fedf: docs(skills): objectstack-data's lint rule table names `flow-decider-write-ungranted`
  
  Clause-②: no
  Metadata-protocol: none
  
  `os validate` and `os lint` warn `flow-decider-write-ungranted` when a flow with an approval runs `runAs: 'user'` (the default) and one of its steps writes something the person it runs as may not write. The rule table in `skills/objectstack-data/references/lint-rules.md` carried the row for the action rule `action-caller-write-ungranted` and none for this one, so an agent that met the warning found no entry for it in the skill it reads.
  
  The table now carries the row, directly under the action rule's: the rule id, its `warning` severity, and what it catches, which is a step writing an object or a field that the person it runs as may not write. Until the first approval that person is whoever made the record change that starts the flow; after an approval it is the approver who decided. The row gives the two remedies the warning's hint gives (set `runAs: 'system'` on the flow, or grant the right in a permission set those people hold), says that an `autolaunched` flow a person starts by a button is offered only the grant, and points to `os explain flow-decider-write-ungranted` for what the rule does not judge.
  
  To pay toward the file's token ceiling, the note on `code` and title derivation under the table is shortened. It said three times that a `code` field satisfies `object/missing-name-field`, which that rule's row already states by listing `code`; it now says so once, by the rule's id in place of a label no row carried. What only the note holds stays: title derivation reads the list without `code`, which tier then derives the title, and the advice to set `nameField`. The cut covers part of the row; the ceiling rises by the measured remainder. Nothing in the platform changes.
- 4192b3c: docs(skills): the automation skill teaches `create_record` with a list in place of a `loop` around one create
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-automation` now teaches the list form of the `create_record` flow node. An AI author reading the skill before this wrote a `loop` whose body held one `create_record`, and was told that `outputVariable` always holds the created record.
  
  - **`SKILL.md` § Data Operations, the `create_record` row.** With a list in `collection` (a CEL envelope or an inline array, at most 10,000 items) `create_record` creates one record per item, instead of a `loop`. `fields` read the item as `item`. `iteratorVariable` renames it, and is refused on a node with no `collection`.
  - **`SKILL.md` § Data Operations, the `get_record` row.** The node fetches one record. With `limit` above 1 it fetches a list, which a `collection` can read.
  - **`SKILL.md` § Valid-but-silently-wrong, item 2.** Without `collection`, `outputVariable` holds the created record, not its id. With it, `outputVariable` holds `{ total, created, refused, ids, refusals }`. The step can succeed with records refused, so a flow that needs every record checks `refused`.
  - **`references/examples-flows.md`.** `collection` is listed as a value slot of `create_record` too, beside `loop` and `map`.
  
  `SKILL.md` is 10 bytes larger, at 8,994 bytes. The rest of the new text is paid for by cuts in the same file. What left it, and where it still stands:
  
  - The second half of the title, which repeated the skill's name.
  - `GET /api/v1/meta/types` and "a defaulted key reads as required", in first check 3. Both stand in the first checks of `objectstack-data` and `objectstack-ui`.
  - "there is no top-level `trigger`, `event` or `schedule` key". The same sentence still says that a trigger is the start node's `config`, and the paragraph above it places the cadence on that node's `config.schedule`. A flow that carries one of the three keys is refused when it is parsed.
  - The `requires` tokens `automation` and `triggers`. Both stand in `references/examples-flows.md` § Prerequisite.
  - "Insert / modify / remove records" in the row of the three record nodes, which their names say.
  - "record create/update trigger only" in the `save_notice` row. It stands in `objectstack-data` `rules/lifecycle.md` § Save Notice, which the row names. The row still says "not after a pause".
  - The long name of the command in item 1: `objectstack validate` now reads `os validate`, as in first check 4.
  - The sentence under item 3's JSON node on the `update_record` that persists the returned value. It is now a clause of the item's first sentence.
  
  `references/examples-flows.md` does not grow. It loses the `// query placeholder` comment on the scheduled example's `{today}` filter; § Filter operands of `SKILL.md` says what `{today}` is.
- 922ca10: docs(skills): the data skill teaches the company of a document made from another document, and one position in several units
  
  Clause-②: no
  Metadata-protocol: none
  
  **The company a record belongs to.** `skills/objectstack-data` now says that the platform writes a new record's company into its own column `owning_company_id`, that an object whose records are made from another document lists its lookups to it in `owningCompany: { inheritFrom: ['sales_order', 'contract'] }`, in the order they are asked, and that an object extension adds a lookup of its own with `{ field, before }` or `{ field, after }`. With the key left out, an invoice that a person types takes the company of its master, where it is the detail of exactly one and that record has a company, and otherwise the company of its owner, most often the person who types it. Its order is not asked. The skill also says what is refused: a field named `owning_company_id`, and a `master_detail` in the list. The company is recorded on the record; no permission reads it.
  
  **One position in several units.** The record-depth rule of the same skill said that one person holds a position once, and advised a second position for the other unit. It now says once per unit, and names the same position in the other unit as one of the three ways to give a position's depth where it is needed.
  
  No file of the skill grew. Each addition is paid in its own file by a cut.
  
  Most of what was cut is stated in another place of the skill. `references/examples-objects.md` no longer repeats the hook example and the description of a hook `body`: they are in `references/data-hooks.md`, where the skill's entry sends a reader for hooks. `rules/relationships.md` states the roll-up backfill once, writes the two delete behaviors in the sentence above them in place of a table, and keeps "no `many_to_many` field type exists" under the junction pattern, without a heading of its own. The lead-in of its permission set example is shorter and still says that in TypeScript the example is the argument of `definePermissionSet(...)`.
  
  Three things were cut and are stated nowhere else in the skill:
  
  - the sample of what a search request expands to (`?search=apollo` expands to `name $contains 'apollo' OR project_name $contains 'apollo'`, one scan of one table on every driver). The rule beside it stays: a search reads the queried object's own columns.
  - the example beside each delete behavior: Invoice → Line Items for `cascade`, Department → Employees for `restrict`. What each behavior does stays.
  - the advice to declare a summary together with its object where that is possible. What stays is what happens otherwise: a summary declared after its parent rows exist reads empty on them until a child write moves it, and a migration fills it in.
- 82fc3ba: feat(spec,lint): a react page's `<ObjectChart>` binds a dataset or inline rows without an `objectName`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  The `<ObjectChart>` block of a `kind: 'react'` page draws from an object, from a dataset or from inline rows. Its entry in the react block index named only the first: `objectName` was marked required, and `dataset`, `dimensions` and `values` were not listed, although the `drillDown` row already said what a click does on a dataset chart. `os validate` and publish therefore refused a dataset chart and an inline `data` chart with "missing the required prop objectName", and passed them only with an object the author did not need.
  
  The block now declares all three bindings, and needs one of them:
  
  ```tsx
  <ObjectChart type="bar" objectName="invoice"
    aggregate={{ field: 'total', function: 'sum', groupBy: 'status' }}
    xAxis={{ field: 'status' }} yAxis={[{ field: 'total' }]} />
  
  <ObjectChart type="bar" dataset="sales_by_stage"
    dimensions={['stage']} values={['sum_amount']} />
  
  <ObjectChart type="bar" data={rows}
    xAxis={{ field: 'month' }} yAxis={[{ field: 'amount' }]} />
  ```
  
  - **New props `dataset`, `dimensions`, `values`.** The same three keys a chart list view and a dashboard widget select from a dataset with. The first dimension is the category, each value is a series, and with exactly one value a second dimension splits the series.
  - **`objectName` is no longer required by itself.** One of `objectName`, `dataset` or `data` is. A chart that writes none of them is refused as before, under the same rule id (`react-prop-missing-required`), and the message now names the three.
  - **`requiresOneOf` on `ReactBlockDef`.** The index's way to say "one of these bindings" for a block that binds more than one way. The publish gate reads it.
  - A misspelt `dataset`, `dimensions` or `values` now gets the "did you mean" warning the other props of the block get.
  - The `drillDown` row said a date group gives its bucket key, not a date. That holds for a date grouped by a period longer than a day (`2026-04`); a bare date or a day bucket gives a date. The row now says so.
  
  No page has to change. A chart that passed before passes now. A page that added an `objectName` to a dataset chart only to pass the check may remove it. With both written, the rows come from the dataset, and the object a click opens and the category's option colours are read from `objectName` first. With `objectName` removed, both follow the dataset's own object.
- 382b1c7: docs(skills): the platform skill's project setup guide names both `create-objectstack` templates and the right default
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: this change is the skills text itself — `skills/objectstack-platform/references/bootstrap.md`
  
  The "Scaffolding Command" section said `blank` was the default and the only template, so an agent asked for an empty project ran the plain command and got the `starter` template's companies, contacts and help articles. The section now names both templates and what each holds, and shows `npx create-objectstack my-app -t blank` for an empty project. It also says that a run on a terminal asks for the template and the languages unless `-t` and `--locale` answer them, that a run with no terminal asks nothing and takes `starter` and all languages, and that a run with no name uses the current directory and its name. The section had said that naming the project skips the questions and that a run with no name asks for one; neither is true.
  
  Two things are gone from the section. The list of retired template names: the scaffolder refuses each of them by name and lists the available ones. And the mention of `exportsOf`: the config hands two of its `src/*/index.ts` files to the stack without it, and the scaffolded `AGENTS.md`, which the section points to, explains it. Nothing an author can write changes.
- ccc5e4e: Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ui` skill says how a `kind: 'react'` page opened by a `type: 'modal'` action reads the record it was opened from: `recordContext` in the page's scope is `{ objectName, recordId }`, or `null` when no record was pressed, and the address is never the place to read it. The scope list in `references/react-blocks.md` names it too, and a new case in the `page-data-bindings` eval asks for such a page.
  
  `rules/pages.md` stays at its size. To make room, a few illustrations and connecting words left the page.
- fb8ea43: docs(skills): the data skill teaches `requiredParts`, the line grid's `{ $record }` filters, and what an insert hook leaves as its result
  
  Clause-②: no
  Metadata-protocol: none
  
  Three texts of `objectstack-data`:
  
  - **`rules/field-types.md` § Enhanced Types.** `address` is no longer listed as a type with no config. It takes `requiredParts`: any of `street`, `city`, `state`, `postalCode` and `country`. A write that sends the address must fill each listed part once any part is filled, or when the field is `required`. `countryCode`, `formatted`, an empty list, a repeated part and the key on another type are refused.
  - **`rules/field-types.md` § Lookup.** A field's own `{ $record }` lookup filters resolve in a record form and in a lookup cell of a line grid that edits child records in place. There the record is the line, with its unsaved cells. A path through the line's relationship to its parent reads the header as it stands on screen, unsaved values included. The page said "in a record form only".
  - **`references/data-hooks.md` § `result`.** An `afterInsert` hook never sets `ctx.result` to empty or to anything but a record. To hide a field it deletes the key from the record.
  
  Each file pays for its new text by deleting text it said twice. `field-types.md` ends four bytes shorter and its token ceiling goes down by one. `data-hooks.md` ends at the same size.
- 23ff445: docs(skills): the data skill's Save Notice section says which batch writes answer a notice
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data` `rules/lifecycle.md` § Save Notice said that a batch write sets no notice. That stopped being true for one door: the cross-object `POST /api/v1/batch` answers each create's and update's notice in `notices`, tagged with the operation's `index`. The section now says so, and names the writes that still answer none: the per-object bulk routes (`/data/:object/batch`, `createMany`, `updateMany`), a seed, an import and a nested write.
  
  The rest of the section is reworded to pay for the added sentence, with the same rules in fewer bytes. The file's token count is unchanged.
- 69d749a: docs(skills): the ask skill says what to do when a filter value is no option of its field, and stops answering from another place
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ask`, which `GET /mcp/skill` also serves, gains four rules:
  
  - **A choice field is filtered by its stored value in a metric query too.** The rule stood in the object-query step only. It now stands once, for `selection.runtimeFilter` and for `where`.
  - **`notAnOption` on an answer.** `query_dataset`, `query_records` and `aggregate_records` note a filter value that is none of the field's options and send `ifNotAnOption` beside it. The skill tells the assistant to do what that text says before it reports any figure from the answer, so a filter written with an option's label no longer ends in "0 deals won".
  - **A platform object that records another thing is not the app's record.** When the app's accounts are not listed, the assistant says it cannot see them. It does not count `sys_user`. Tasks and notes are still answered from `sys_task` and `sys_note`, unless the app lists a task or note object of its own.
  - **A field the question names and the object does not list.** The assistant says the data it can read does not record it, and that it may be hidden. It does not answer from a field that records another fact: a reason is not a note. A field that records the thing asked about under another label still answers. `withheldFields` is named for `aggregate_records` as well, and no other field answers in the hidden one's place.
  
  The file pays for part of the new text by deleting the sentence it now says once, and grows by the measured rest. Six eval cases cover the new text.
- 8a403e6: docs(skills): objectstack-ui says which window `previousPeriod` compares with, and the file does not grow
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/dashboards.md` still told an agent that `compareTo: { kind: 'previousPeriod' }` compares with the equal-length window before. It now states the rule the product follows: a window of whole calendar months (a month, a quarter, a year) is compared with as many months before it, so March is compared with all of February; any other window is compared with as many days before it. A day the earlier window does not have shows no comparison. The metric line says the trend label names the unit: "vs previous month", "vs previous quarter", "vs previous year", else "vs previous period".
  
  The file is the size it was, 25318 bytes. The new words are paid for by shorter wording in the same section, and no rule is removed. Nothing an author can write changes.
- 22418b2: docs(skills): objectstack-platform's Programmatic Bootstrap example registers plugins with `runtime.use()`
  
  Clause-②: no
  Metadata-protocol: none
  
  The example in `references/bootstrap.md` told an agent not to call `runtime.use()`, because it did not wait for the kernel. That stopped being true when `start()` began waiting for every plugin handed to `use()`. The example now chains `new Runtime().use(...).use(...).start()` with no `await` on `use()`, and says that `start()` rejects when a plugin is refused. It also says the one case that still needs the kernel's own call: a host that boots with `getKernel().bootstrap()` instead of `start()` registers with `await getKernel().use(plugin)`. The file is the size it was. Nothing an author can write changes.
- fe93819: docs(skills): objectstack-data teaches a record hook that takes every line of a document in one run
  
  Clause-②: no
  Metadata-protocol: none
  
  `references/batch-hooks.md` is new. It says when to declare `batch: true` on a `beforeInsert` or `afterInsert` hook, what `ctx.records` carries, what such a hook may not read, how its refusal works, and how to move a hook that exists. The record hooks row of `SKILL.md` routes to it. A hook without the key keeps working as it is, so nothing has to be moved.
  
  `SKILL.md` is 3 bytes shorter than before. The words are paid for by one half sentence that `rules/field-types.md` already says and by three words of emphasis.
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
- 8b80a1f: docs(skills): the data and platform skills no longer ask for a paid package or a `requires` token for the record depths
  
  Clause-②: no
  Metadata-protocol: none
  
  `unit`, `unit_and_below` and `own_and_reports` are applied by record sharing in every edition, so a stack declares nothing to use them.
  
  - `objectstack-data`, § Access depth in `SKILL.md` and `rules/security.md`: the paid package, the `requires: ['hierarchy-security']` line and the `defineStack` error are gone. What holds where no resolver is registered stays: the depths fail closed to `own`, and publishing a set that uses one is refused.
  - `objectstack-platform`, `SKILL.md` and `references/bootstrap.md`: `hierarchy-security` stands in the provider table as a token that mounts nothing, because `sharing` applies the depths, and leaves the list of tokens with no provider in this repository.
  - `objectstack-project`, the platform catalog: the row of `hierarchy-security` names the three depths, and the lead-in says that a token marked "never" mounts nothing.
  - The Setup manual, "Going live": the community edition allows one company in an organization, named as a difference between the editions.
  - `objectstack-data`, `references/examples-objects.md`: the company of a record is read by no permission but the depth `company`. The sentence said that nothing else reads it at all, which `unique: 'company'` does.
  - The eval case about a manager's depth no longer expects the token.
- ac450b0: docs(skills): the data, automation and formula skills teach what a group of companies in one organization can declare
  
  Clause-②: no
  Metadata-protocol: none
  
  **`skills/objectstack-data`**
  
  - **A unique per company.** `rules/indexing.md` named two unique scopes. It names three: `unique: 'company'` is one holder per company, for a number each company issues itself, compared by the company the record names in `owning_company_id`. Records without a company form one group per organization. Not on an `autonumber`, whose counter runs per organization and rendered prefix. The object must have a user owner and be stored by the platform, and MongoDB does not serve an object that declares it.
  - **Own company in an object's default visibility.** `SKILL.md` lists three more `sharingModel` values where it tells how to choose one: `public_read_company_write` (everyone reads, the record's company updates), `company_read` (the record's company reads, the owner updates) and `company_read_write`. `references/lint-rules.md` no longer says there are four canonical values.
  - **Whose company.** `references/examples-objects.md` said that no permission but the depth `company` reads a record's company. Own company in `sharingModel` is the companies of the units a person is a member of, and a unit above a company has each one below it; the depth `company` and a sharing rule's `withinRecordCompany` go by the unit of the post, and a right that comes without a post's unit goes by membership. Own company never reaches a record without a company. Of writes it opens only update, never delete or transfer, and it is refused where records name no company. With fewer than two companies it is everyone, the depth `company` is `org` and `withinRecordCompany` changes nothing.
  - **Naming a company.** The same section said that a create may name the record's company. A person names only a company they reach on the object: one of a unit they belong to, one of a post with `writeScope: 'company'`, any with `org` or Modify All. Another is refused with `403`.
  - **Permissions and row rules.** `rules/security.md`: `allowEdit` alone edits only the caller's rows unless `sharingModel` opens update to everyone or to the record's company, and a position with work on everybody's rows takes `readScope: 'org'` beside `writeScope: 'org'` unless everyone reads them (it said "on `private`"), never one kept to its own, its team's or its company's rows (it said "its own or its team's"); an `update` row policy adds rows to those the caller could already update, the record's company among them where `sharingModel` opens update; beside such a policy `modifyAllRecords` adds no row on an update that is not open to everyone (it named `private` / `public_read` only), and its holder is admitted as any member is, by that company too; a `select` policy narrows whatever `sharingModel` opens; and an adjusted default visibility is wider when it lets more people read, or more update, than the app's.
  - **A sharing rule within the record's company.** `rules/security.md`: a `position` recipient takes `withinRecordCompany: true`. Each record then goes only to the holders whose post covers its company, the top of the group included, and one with no company to the holders at the top. It narrows that rule only.
  - **Import.** `references/seeds.md`: an `upsertKey` that is `unique: 'company'` is matched among the records of the row's own company.
  - `references/examples-objects.md` no longer lists `'business_unit'` as an `ownership` value: the parser refuses it.
  - A new eval file, `evals/group-companies.json`, with five cases: an invoice number counted by each company, a customer number that stays one list for the organization, the default visibility of a shared customer, that of a company's quote, and a sharing rule within the record's company.
  
  **`skills/objectstack-automation`**
  
  - `references/state-machines-and-approvals.md`: from an organization's second company on, a `position` approver goes to the holders nearest the record's company: in it, else in the next company above, one by one, and last at the top of the group. A record with no company goes to the top at once, and no holder at any of these is an empty slate. `evals/flows-triggers-approvals.json` gains one case.
  
  **`skills/objectstack-formula`**
  
  - `SKILL.md`, trap 1: `owning_company_id` is one of the columns the platform adds that a stored row can hold empty, so the build refuses an ordering or arithmetic operator on it without a null guard.
  
  No file of any skill grew. Each addition is paid in its own file by a cut of text that the skill states in another place:
  
  - `SKILL.md` (data): "Zod marks it optional" before the refusal of an unset `sharingModel`; "`private` would hide every colleague's records"; "widened by sharing rules" (in `rules/security.md` and the starter template's comment); which default each scope applies to, now "beyond what `sharingModel` opens" (the rows are in `rules/security.md`); `color` in the one-line object example and `ownership: 'user'` in the record owner row (both in the object keys table); the `#object-keys` fragment of the link to `references/examples-objects.md`, which now points at the whole file.
  - `rules/indexing.md`: the "Unique Index" example and the "Filter by Status + Sort by Date" example, which repeated the syntax block, the unique scope block and the composite index example; "(a customer number, an email)"; "of one organization" beside the two companies (the scope table says it); the sentence on `ownership: 'user'`, shortened.
  - `references/examples-objects.md`: the `protection` example block with its `### Example` heading, and the `### Schema` heading above the shape (the shape is the line above the table); the pointer line to indexes and hooks (in `SKILL.md`); the list of `ownership` values beside `extend` (in the object keys table); the sentence on what `sys_organization` hides, before the `requiresFeature` example it introduced; "`unique: 'company'` among them" (in `rules/indexing.md`); the lead-in "Mirror maintenance is the trade-off" before the two hooks it introduced.
  - `references/seeds.md`: the pointer to the seed schema file (in `references/_index.md`) and the second sample record of the quick start.
  - `rules/security.md`: "(organization-wide)" in the bullet "Whose rows" (`writeScope: 'org'` and the words "never one kept to its own, its team's or its company's rows" say it); the `label` of the `api_key` field in the example on querying a secret (the rule there is about the type, and a field needs no label); the two comments of the first example (the bullet "Whose rows" says both) and its `contact` line (the bullet on export says it); the comment on the `own_tasks` policy (the paragraph under the example says it); the comment "one row per (portal user, account)"; the comment on the queue's name; the second half of the headings "Membership keys" and "Ownership queues", which the text under each says.
  - `references/state-machines-and-approvals.md`: the time-word table, whose two rows repeated the three roots of an `expression` approver and the start-copy sentence under "Branching".
  - `SKILL.md` (formula): the example `isoDate(addDays(record.due_date, 7))`: trap 5 says that `addDays` takes a date field as it is, and the line above it shows `isoDate`.
- ef75cba: docs(skills): objectstack-data says who is served a stored computed field that reads a related record
  
  Clause-②: no
  Metadata-protocol: none
  
  An agent asked to copy a customer's credit limit onto the order was told that the copy goes stale, and not who can read it. `rules/relationships.md` § Computed column now says so:
  
  - **The engine computes the field with the platform's rights, whoever saves.**
  - **A reader who may not read a field it reads is not served it, but is served a snapshot of that field.** Only a computed field follows what it reads; a snapshot is a plain field that a flow fills.
  - **A related record that is not shared with a reader hides neither.** Set `readable: false` on the field in each permission set that must not see it.
  
  The build warning that names such a field, `stored-expression-cross-record-input`, is unchanged. The file does not grow: repeated examples in § Roll-up Summaries are cut, and no rule is removed.
- d2de759: docs(skills): the data skill teaches sharing each record with the business unit the record names
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/security.md` has a new section, "Sharing with the unit a record names". An assistant asked to share each record with the business unit it belongs to now writes one sharing rule, `sharedWith: { type: 'field', value: 'owning_unit', expandAs: 'business_unit' }`, and not one rule for each unit. The section says that the application declares the field and fills it, that an empty field shares with nobody, that whoever may write the field chooses who sees the record, and where such a rule is refused.
  
  The section is paid for by cuts in the same file. The file does not grow.
- ea5bd2e: docs(skills): `objectstack-platform` teaches syncable packages and `os pull` / `os push`
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `references/operations.md` gains § Syncable packages: which package is one (a small new package of objects with their fields, list views, one app menu and translations, adjusted in Studio on a running server) and what stays in `src/`; the `syncable: true` mark in `packages/<id>/index.ts`, which `defineStack` refuses, so `objectstack.config.ts` never imports it; the file rules (one definition per file, its export line, literal values only); the order `os pull`, edit, `os push`, on a local and a remote server alike; the conflict marks a pull leaves; that `--replace` and `--allow-data-loss` need a person's yes on a terminal, which `--yes` does not give; that with no sync recorded on the machine and the two sides differing, a person picks the side with `--replace`; and that exit 1 means something is not in step, a stop before anything is written, or a push whose outcome is unknown. The guide is linked for the rest.
  - `references/bootstrap.md`: `PATCH /api/v1/packages/:id` also reads `syncable`.
  - `SKILL.md`: the Where to go row names the two commands.
  - One eval case is added: a push that stops on a change not pulled is answered by `os pull`, never by `--replace`.
- 4196473: docs(skills): the ui skill teaches opening and closing balances, a reversed sign and totals that are not added; the upgrade skill teaches the stored pass's list of rows that name a withdrawn field
  
  Clause-②: no
  Metadata-protocol: none
  
  Two additions to the text an assistant reads, both for behaviour that has already shipped. Nothing an author can write changes.
  
  - **`objectstack-ui`, `rules/dashboards.md`.** Three answers join the recurring cases: opening, movement and closing as three measures of one dataset (`balance: { at: 'start' | 'end' }`, always with a period, because an opening balance asked with no period is 0); an outflow shown above zero (`reverseSign: true` on a `sum`); and the total of a quantity in each record's own unit, which is left empty and says `notAdded`. `balance` also enters the table of what a dataset can express.
  - **`objectstack-upgrade`.** `os migrate meta --stored` lists every stored row rule, view and flow that names a system field the platform no longer adds, and exits 1 while one is left. The skill now says that no run rewrites those rows, that a row rule comes first because it shows its people no record, that each place is the owner's decision, and which listed places keep the run red.
  
  Each file is paid for by deletions in the same file, so no file costs more tokens: `rules/dashboards.md` and `references/examples-upgrade.md` are shorter, and `SKILL.md` of the upgrade skill is two bytes longer at the same token count. What left is text another part of the skill, the schema or the command's own output already says, and one note that is gone: whether to keep `.upgrade/` in the repository after the review.
- 8954c9b: docs(skills): `objectstack-platform` says that `os pull` / `os push` carry datasets, reports and dashboards
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `references/operations.md` § Syncable packages lists datasets, reports and dashboards among what a syncable package holds, and names their files: `datasets/NAME.dataset.ts`, `reports/NAME.report.ts`, `dashboards/NAME.dashboard.ts`.
  - Each of the three is a typed constant (`export const X: UI.Dataset = { … }`, `UI.Report`, `UI.Dashboard`). `defineDataset` and `defineReport` are refused in these files, although `os generate dataset` writes `defineDataset` in `src/`.
  - A dataset reads an object of the package, a report or a dashboard widget reads a dataset of the package, and the menu opens the package's own reports and dashboards. Another package's is refused.
  - A new eval case asks for a dataset in a syncable package.
- c3d0204: docs(skills): the skills teach four keys that have shipped: a grid column's `visibleWhen`, a report's reader filters, `recordLink`, and `nullLabel`
  
  Clause-②: no
  Metadata-protocol: none
  
  An agent that builds an app reads the skills, and none of them showed these uses of the keys. It now learns:
  
  - **A column that only some documents have** (`objectstack-data`, `rules/relationships.md`). A `formColumns` entry takes `visibleWhen`, a predicate over the parent record read as `parent`; what it may not read, and what becomes of a `required` child field while the column is hidden.
  - **Filters for a report's reader** (`objectstack-ui`, `rules/dashboards.md`). `userFilters: { dimensions: [...] }` gives one record picker per dataset dimension, so one report serves every warehouse.
  - **A row or a value that opens another record.** `recordLink: { recordId }` on a related list (`objectstack-data`, `rules/relationships.md`; `objectstack-ui`, `rules/pages.md`) and `recordLink: { object, recordId }` on a field or a table column of an action's `resultDialog` (`objectstack-ui`, `rules/actions.md`), with how the two shapes differ.
  - **A word for an empty number** (`objectstack-data`, `rules/field-types.md`; the key map of `objectstack-i18n`). `nullLabel` on `number`, `currency`, `percent`, `formula` and `summary` fields, drawn in place of a dash.
  
  Two sentences are corrected. The line grid keeps the line order in the child's first `number` field named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`, hides it unless `formColumns` lists it, and renumbers it 0, 1, 2 … on add, remove and drag, except in a column people can type in, where their numbers (10, 20, 30) stay. The field types with no `Field.*` factory are listed in full, and `vector` is not one of them.
  
  Text that repeated another passage is cut first. Three token ceilings then rise by the measured remainder, 420 tokens in all (`relationships.md` 4466 to 4728, `actions.md` 4563 to 4601, `dashboards.md` 6314 to 6434), on the standing ruling recorded as 6513306068. Nothing an author can write changes.
- 07310db: The data skill's datasource rules now say what happens when an operator names a
  database (a flag, `OS_DATABASE_URL`, `DATABASE_URL`, `TURSO_DATABASE_URL`,
  `os dev --fresh`)
  on a stack that declares its own: the named database replaces the datasource of
  the `default: true` mapping rule only, objects placed by name stay where they
  are, and there are two ways back: name the declared datasource's own database,
  or name no database.
  
  Clause-②: no
  Metadata-protocol: none
  
  The upgrade skill names the two ways to edit a stored row the stored pass lists
  for a withdrawn field (Studio, or a `PUT` on the metadata API, with `?mode=draft` for a draft), and the formula
  skill no longer counts `owning_business_unit_id` among the fields the platform
  adds. One file costs more tokens, the datasource rules (908 to 1052); the formula
  skill and the upgrade reference cost fewer.
- ffabac8: feat(studio): Studio says that a package is synced with files, and which types cannot be synced
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  In a syncable package (`syncable: true`, ADR-0171), Studio accepted a page, a flow or a permission set without a word, and from then on `os pull` and `os push` stopped for whoever works on the package's files.
  
  - The pages of a type that cannot be synced now say so above the list, the create page and the item, and point to another package. Nothing is refused.
  - Where Studio or Setup asks which package a new item goes in, picking a synced package says the same, before the item is created. The New datasource form says it too.
  - The package's Overview says that `os pull` and `os push` keep it in step with its files. It used to say that only `os package export` takes the package out of the environment, which is wrong for a synced one.
  - `GET /api/v1/packages`, `GET /api/v1/packages/:id` and `GET /api/v1/packages/summary` serve `syncedTypes` on a syncable package: the metadata types the two commands carry. `SYNCABLE_PACKAGE_METADATA_TYPES` in `@objectstack/spec/kernel` is the list. No other package's row carries the member, and no door enforces it.
  - The platform skill (`operations.md`) says where the other types go, what to do about a conflict (put both sides together, no longer "keep one side") and what a pull lists.
  
  A client that checks these answers against the strict `ListPackageSummariesResponseSchema` of an older `@objectstack/spec` needs this version once an environment holds a syncable package. Nothing else to migrate.
- 52a42f0: docs(skills): the data skill says what bounds an update or delete made on a person's behalf
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data` (`rules/relationships.md`) said that on a detail declaring `writeRequiresMasterRead: true`, an update or delete made on someone's behalf still reaches only the rows that person created. That is no longer so. It now says that such a write needs both users' own rights, and that the rights of the person it is made for do not depend on who created the row: an AI assistant changes and deletes the detail rows its person may change and delete, and no other. Whoever acts for the person keeps a limit of their own where their permission sets carry one. Both must still be able to read the parent. The expected answer of one eval case that repeated the old sentence says the same.
  
  Nothing an author can write changes, and the file stays within its size ceiling.
- d1cc810: The data skill's datasource rules now say how an object over a remote table
  gets its record key: a record is opened, edited and linked by the field `id`,
  so a table whose key has another name maps it in `external.columnMap`
  (`{ order_no: 'id' }`), the object declares the field `id` and not `order_no`,
  and a create sends the key as `id`, unless the database generates it. The
  example of "Federated (external) objects" maps the key beside an ordinary column. Before, the skill showed a
  table whose key was already named `id`, and an object written from it over any
  other table listed rows that could not be opened or edited.
  
  Clause-②: no
  Metadata-protocol: none
  
  One file costs more tokens, the datasource rules (1052 to 1096).
- 7c6cd17: docs(skills): the UI skill says how tall a dashboard table is, and that a balance can be grouped by month
  
  Clause-②: no
  Metadata-protocol: none
  
  An agent that builds an app reads `rules/dashboards.md` of the `objectstack-ui` skill. It now learns:
  
  - **The height of a table on a dashboard.** `layout.h` is the real height of a `table` or `pivot` widget, whose rows scroll inside; for the other widgets it is a minimum. The text says about how many rows `h: 2`, `h: 4` and `h: 8` show, and that a larger `h` shows more, where a `limit` drops rows.
  - **A balance over time.** A `balance` measure grouped by its own date with a `dateGranularity` gives one balance per bucket: the stock at the end of each month. The text said in two places that a dataset cannot do this. It names what is still refused: that date with no bucket size, that date in two dimensions at once, and a condition on it that is no plain bound.
  
  It also no longer names `rowHeight`, which is not a key of a dashboard. Text that repeated another passage is cut in the same file, so its size does not grow. Nothing an author can write changes.
- 7629f3f: docs(skills): `objectstack-platform` says that hooks, actions and `logic/` functions of a syncable package sync
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `references/operations.md` § Syncable packages no longer says that hooks stay in `src/`. It lists hooks and actions among what a syncable package holds, names their files (`hooks/NAME.hook.ts`, `actions/NAME.action.ts`) and their types (`Data.Hook`, `UI.Action`), and says that a hook's `object` and an action's `objectName` name objects of the package.
  - The script is text in `body`, which comes back from Studio with `os pull`, or `handler` names a function imported from the package's own `logic/`: `os push` checks its types and bundles it, and `os pull` never writes `logic/`.
  - Flows, pages, jobs and other code still stay in `src/`.
  - The server order of `os pull` / `os push` follows the commands: `--url` or `OS_RUNTIME_URL`, else the server the project keeps from its first sync, then the one of `os environments use-runtime`, then the one of `os login`.
  - The order of commands names `os validate`: it finds what a push would refuse in the files, with no server or key, and `os build` leaves the package out.
- b52d2b0: docs(skills): the data skill says that line numbers people type in a line grid stay
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data` (`rules/relationships.md`, "Sort field") said that a line grid renumbers its position field 0, 1, 2 whenever a line is added, removed or dragged, also where the field is listed, and that a number kept by hand needs another name. An agent that followed it gave the field another name, and the grid then kept no order.
  
  It now tells the two cases apart. A position field that is hidden or read-only is renumbered 0, 1, 2. In a `formColumns` column people can type in, their numbers (10, 20, 30) stay when a line is added or removed, and a drag hands the same numbers out in the new order. Only a number that must stay with its line through a drag needs another field name.
  
  Text that repeated another passage is cut in the same file, so its size does not grow. Nothing an author can write changes.
- 1a58806: docs(skills): the data skill says who reads a stored home amount and a stored base quantity
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data` now says that the field a `currencyConfig.homeAmount` or a `unitConfig.baseQuantity` stores its result in follows the field permission of the amount or quantity that declares it, with no key to opt out. `rules/field-types.md` says it at both keys: a caller who is not served the amount whole, a masked amount included, gets no home amount; a filter, a total, a save or an import that names it is refused, so the payload or the import file leaves it out; an amount with a `maskingRule` and no `requiredPermissions` serves its home amount to nobody; the rate, the factors, the codes and the date keep their own permission, and so does a roll-up on the parent. `rules/security.md`, under field visibility, says to hide or open the source and not the result. One eval case asks to hide an amount from a position and expects one `fields` row, on the amount.
  
  Nothing an author can write changes. Both files stay at their size ceilings: the new text is paid by cuts in the same files (the link list at the top of `field-types.md`, whose headings follow it, and wording that another sentence or another skill file already carries).
- 9280318: docs(skills): the platform skill names `OS_BASE_URL` as a deployment's one public address
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: this change is the skills text itself — `skills/objectstack-platform/references/operations.md`
  
  The operations reference tells an agent to set `OS_BASE_URL`. `OS_AUTH_URL` is described as its older name, which keeps working and wins when both are set. The approvals plugin's `publicBaseUrl` option is described as deprecated, and the pitfalls row for `PublicOriginRegistrationError` now says to drop it. Nothing in the platform changes.
- 297a245: docs(skills): objectstack-automation's `runAs` section states the organization rule for a run a guest's write fires
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-automation`'s `SKILL.md`, § Failure routing & `runAs`, gains one bullet for the rule the platform already enforces:
  
  - A `runAs: 'system'` record-change run that a guest's write fires (a public form submission, or a write through an anonymous door) stays in that guest's organization, before and after an approval or screen decision. The decider does not widen that boundary.
  - Such a run starts no `runAs: 'system'` child from a `subflow` or `map` step.
  - What to write instead: start cross-organization work from a schedule, and declare a child started after the decision `runAs: 'user'`, so it runs as the decider.
  
  The entry does not grow: the bullet is paid for by removing sentences the bundle states elsewhere (the node table's `notify` pointer row and the `script` row's gloss, a clause of § Filter operands, one word of item 3 and the second sentence of item 4 under § Valid-but-silently-wrong, and the closing pointer of § Integrations). No rule is removed. Nothing an author can write changes.
- 89dffad: fix(runtime)!: a body's memory limit covers all the memory the body keeps
  
  Clause-②: no (narrowing)
  Metadata-protocol: semantic
  Skills-docs: updated here — skills/objectstack-data/references/data-hooks.md
  
  **BREAKING** for a hook, action or job body that keeps more memory than its limit, 32 MB unless `body.memoryMb` says otherwise. After the upgrade, such a body ends with the error the platform already gives for one value larger than the limit: `InternalError: out of memory`. Under the default, a `ctx.api` call that reads or writes 10,000 records of twenty short fields passes, and one of 15,000 ends. For a batch hook, the default has room for 5,000 such records in `ctx.records`, and a hook that is handed 10,000 ends. That is what the memory limit allows: the time limit is separate, and at its default it may end such a hook earlier.
  
  - **What counts.** Everything the body builds and keeps, and what is handed to it: `ctx.input`, `ctx.previous`, `ctx.records`, `ctx.result` and the answer of every `ctx.api` read. Memory it lets go of is free to use again. A value takes several times the size of its JSON while it crosses into or out of the body, a write's payload included.
  - **How the run ends.** Catching the error does not let the body go on: no `ctx` call goes out after it, a transaction the body left open is rolled back, and a hook, an action and a job each answer it as they answer any out-of-memory error. One value larger than the whole limit is still refused on its own, and a body may still catch that.
  - **How to find it.** The server log, and for a job its run history, name the script and its limit: `job 'nightly' threw: InternalError: out of memory (its memory limit is 32 MB)`.
  - **What to do.** Look at the hooks, actions and jobs that read or write many records in one call. Read a page at a time (`limit`, then the next page), select only the `fields` the body uses, or raise `body.memoryMb`, at most 256. For a batch hook that is handed too many records at once, raise it, or send fewer records in one write. An `expression` body is held to the default and takes no `memoryMb`: write it as a `js` body.
  
  <!-- adr-0087: registered body-memory-limit-covers-what-it-keeps -->
- 60b7a06: docs(skills): the data-hooks reference lists the `afterFind` result shapes the engine passes and points masking to field-level configuration
  
  Clause-②: no
  Metadata-protocol: none
  
  In `objectstack-data`'s `references/data-hooks.md`, the `result` listing shows what an `afterFind` hook receives: an array on `find`, one record or `null` on `findOne`. Common Pattern 4, "Data Masking on Read", is no longer on the page: the Common Patterns section opens by naming the field keys (`maskingRule` with `requiredPermissions`, `type: 'secret'`, `internal`) and linking `rules/security.md`, which teaches the first three, and "No two of mine overlap" is now pattern 4. The file shrinks, and nothing an author can write changes. Masking a value belongs in field-level configuration; if a hook of yours masks values on read, move the masking there.
- 34a476c: docs(skills): the data and formula skills teach the guards publish asks for, and the data skill says only that search scans the object's own columns
  
  Clause-②: no
  Metadata-protocol: none
  
  In `objectstack-data`:
  
  - `rules/validation.md` says the operator null guard covers a nullable field of the referenced record (`record.invoice.amount != null && record.amount > record.invoice.amount`) and that `has(...)` is no guard. The Conditional Validation example tests both operands, so publish accepts it; its comment said that a null related field passes publish, which is no longer true.
  - `references/data-hooks.md` says which request members every read sets (`record.ast`, `record.ast.object`) and that every other step of a `beforeFind` / `afterFind` condition takes its own `has(...)`: `has(record.options) && has(record.options.limit) && …`. A `!= null` test is no guard, and build and publish refuse the unguarded read.
  - `references/examples-objects.md` no longer says that `fields` / `sort` / `filters` resolve a dotted path. The query doors refuse a dotted sort and a dotted projection; the paragraph now says only that `$search` scans the queried object's own columns.
  
  In `objectstack-formula`, trap 1 of `SKILL.md` says that in a validation rule the build also refuses an ordering or arithmetic operator on a nullable field of the referenced record (`record.invoice.amount`) with no null test, and that an optional reference needs a `conditional` rule (`rules/validation.md` of `objectstack-data`).
  
  Nothing an author can write changes. If a condition of yours was written from the old text, `os validate` names the guard to add.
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
- d29f99d: docs(skills): a job follows the write rules of the app's other automation
  
  `objectstack-automation` names a job beside a `runAs: 'system'` flow where it teaches that a system write of `sys_user_position`, `sys_user_permission_set`, `sys_invitation` or `sys_member` is refused. `objectstack-query` and `objectstack-platform` say that a job `handler` named in `functions` passes the `executionContext` it is handed on each call. In `@objectstack/runtime` one source comment changes.
- d29f99d: docs(skills): the data skill says how a record without an owner is opened to a portal user
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Three pages of objectstack-data carry the rule of #44503, so that an agent writes a portal catalogue that shows its records and an object that publishes:
  
  - `rules/security.md`: a record without an owner is open to an `external` member only by a row rule in a set they hold; record shares do not apply there. The recipe for a whole catalogue is `using: '1 == 1'` on that object, for `select`.
  - `rules/relationships.md`: `ownership: 'none'` never goes with `sharingModel: 'private'`.
  - `references/examples-objects.md`: `'org'`, `'none'` and `'business_unit'` have no `owner_id`, and `private` is refused with them.
  
  Nothing an author can write changes.
- fc32f68: docs(skills): the restore hook events, `rateFrom` and two refusals are taught where an agent writes them
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  Text only. Nothing an author can write changes, and no check is added.
  
  - `content/docs/automation/hooks.mdx` and `hook-bodies.mdx` say when `beforeRestore` and `afterRestore` run, that `beforeRestore` can refuse a restore and cannot change the record, what `ctx` holds on each, where the record's id is, and what a throw takes back, also when the objects are on two datasources. The overlap recipe says to list `beforeRestore`.
  - `@objectstack/spec`: the comment on `input` of a hook body's context says where the record's id is on each event. The type does not change.
  - `objectstack-data`, `rules/field-types.md`: `homeAmount.rateFrom` makes a reversal take the rate its original stored, with what a write refuses. Two eval cases are added: one rule that holds on create and on restore, and a bill with its reversal.
  - `objectstack-automation`: a `runAs: 'system'` flow or a job that updates or deletes a record of an append-only object is refused.
  - `objectstack-ask`: `selection.dateGranularity` buckets a date that is listed in `selection.dimensions`. `@objectstack/mcp` serves the same text at `GET /mcp/skill`.
- 4a24342: Clause-②: no
  Metadata-protocol: none
  
  The skills name the start version that replays nothing the app has already applied. Where `objectstack-ai`, `objectstack-data` and `objectstack-i18n` tell an agent how to move keys retired in 19.1.0, they now say `os migrate meta --from 19.0` instead of `--from 18`, as the refusals themselves do. An app still on 18.x starts from 18, which the `objectstack-upgrade` skill already teaches.
- 8f0048d: docs(skills): the UI skill recommends `metric` or `kpi` for a single value and teaches `variant: 'bare'` on a related list in a card; the i18n skill names an approval step's `groups` key
  
  Clause-②: no
  Metadata-protocol: none
  
  In `objectstack-ui`:
  
  - `rules/dashboards.md`, the Single value row, recommends `metric` or `kpi`. `gauge`, `solid-gauge` and `bullet` are still accepted, so a stored dashboard that uses one loads, but each draws the same plain number with no dial; the row said they would gain one.
  - `rules/pages.md`, the `record:related_list` row, teaches `variant: 'bare'` for a list inside a `page:card`: it drops the list's own outline, fill and inset. The record page's related column and the enlarged tab do not read the key.
  
  In `objectstack-i18n`, the key map of `SKILL.md` names `flows.{flow}.approvals.{node_id}.groups.{group}`, the name an approval request shows for an approver group. The key is the `group` written on an entry of the step's `approvers` or `fallbackApprovers`; the groups an `expression` approver forms by `resolveAs` (one per department, position or team it returns) have no key. A new eval case translates the groups of a step that needs approval from every group.
  
  The translation ledger's note on `flows.approvals.groups` (`liveness/translation.json` of `@objectstack/spec`) now says the same two limits, as `os validate` judges them.
  
  Each skill file keeps its size: the new text is paid by cuts of restatement in the same file. Nothing an author can write changes.

## 19.0.0

### Patch Changes

- 206008a: docs(skills): four published skills follow merged code — audit sealing, the compare widget's date key, i18n wording, nested relation conditions
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/lifecycle.md` § Sealing: each sealed hour becomes one checkpoint, or consecutive checkpoints of at most 10,000 rows, per organization chain; `chainField` (optional, default `tenant_id`) names the chain column and is fixed once checkpoints exist; `os audit verify` exits 1 on a changed row or a chain fault, `listed_twice` included. The graded eval case in `evals/objects-fields-relationships.json` says the same.
  
  `skills/objectstack-ui/rules/dashboards.md` § `compareTo`: a compare widget's window reaches the dataset query as a time dimension named after the date-range field, so the dataset declares a date dimension of that name (or one over a related-record date path), else `400 INVALID_FIELD`.
  
  `skills/objectstack-i18n/SKILL.md`: the stale aside about the schema docstring is gone (activity-milestone summaries keep their `{field}` tokens); the wiring sentence is a statement again ("You do not need to wire this plugin"); `getSourceLocale()` returns the declared locale only, else `undefined`; the i18n routes answer signed-in callers, and the locales answer carries the declared `fallbackChain`.
  
  `skills/objectstack-query/SKILL.md` and `rules/filters.md`: on a read verb a single-valued relation condition is one in-database subquery per relationship, up to three relationships, on drivers declaring `readableIdsLeaf` (MongoDB and OData refuse it); the 1000-id cap stays only where ids are still read. `filters.md` § Operator Reference lists one example per operator; the SQL equivalents live in `SKILL.md` **Filter Operators**.
  
  No token ceiling moved: every addition is paid by a deletion in the same file.
- 2212b16: docs(skills): objectstack-automation names the inbound hook's answer for a disabled package's flow, and the refusal of an undeclared `connector_action` input key
  
  Clause-②: no
  Metadata-protocol: none
  
  The inbound hook section gains one bullet: a flow whose package is disabled answers the door's `401 INVALID_SIGNATURE` at both its bare and its qualified address, with nothing enqueued, and a sender's retry is accepted (`202`) once the package is enabled. Text only; the neighbouring bullets are tightened to pay for it.
  
  The `connector_action` row and the integration recipes now say that an input key the action's `inputSchema` does not declare fails the step before dispatch, and that on an OpenAPI document nobody de-referenced a `$ref` parameter or a `$ref` / schemaless request body reads as open input, sent unjudged (a `$ref` response is still silently lost).
- adcb9f8: docs(skills): the hooks skill teaches when a `before*` hook's `ctx.api` writes roll back with a refused save
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `references/data-hooks.md`, "Before vs After Hooks" table: the `before*` Transaction cell no longer says only "Within transaction". It now says the hook runs in one transaction with the outer write, so a refusal anywhere in that write (a validation, a later hook, a driver constraint) rolls back the hook's `ctx.api` writes too, with no per-hook opt-out. It names the four exits: a caller's open transaction decides; a hooked object off the default datasource, or a default driver with no transactions (Turso's remote transport), opens none, so those writes stay stored after a refusal; a hook registered in code with `registerHook` opens none. It also says MongoDB needs a replica set, which was read in the driver's code and not measured. Best Practices gains one DON'T: a `before*` hook does not write business records to another datasource through `ctx.api`. Its transaction refuses that write with `CrossDatasourceTransactionWriteError`, and only an append-only ledger (`lifecycle.class` `audit` / `telemetry` / `event`) is written outside it. `evals/hooks-security-seeds-datasources.json` gains two cases, one for each rule. Four restatements in data-hooks.md were removed to pay for the new text.
- 0d9d982: docs(skills): the api and i18n skills teach `RuntimeBuildIssue.userMessage`
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-api's SKILL.md, in the error-envelope section, names the post-publish probe report a batch publish answers (`probes`, `BuildProbeReportSchema`) and its finding element (`RuntimeBuildIssueSchema`): `message` / `fix` are English for the agent that built the app, the optional `userMessage` is the sentence for the person who published, and a client shows a person `userMessage`, never `message`, with its own generic sentence when the field is absent; the publish door reads the request's locale from `Accept-Language` alone. objectstack-i18n's SKILL.md lists the `probes` issue among the server-composed user text, which its platform locale ladder covers. The api skill points at the schema and ADR-0038 for the rest. One new eval case in the api skill grades a client that renders a build finding to a person.
- fca72df: docs(skills): `objectstack-automation` teaches the `fault` edge on a write after an approval decision, and what `RESUME_FAILED` carries without one
  
  Clause-②: no
  Metadata-protocol: none
  
  `references/state-machines-and-approvals.md` § Branching, side-effects & rejection gains one bullet. When a step on the `approve` / `reject` branch writes a record that a record hook, a validation rule or a permission may refuse, the flow draws a `fault` edge from that step to a handler: the refusal takes that edge and the decision answers normally. Without the edge `POST …/approve` (or `/reject`) answers `500 RESUME_FAILED`: the decision stands (`finalized: true`), the run is stranded, and the body may carry `innerRefusal` (`{ code, message }`) and `userMessage`, the hook's declared sentence for the approver. One eval case covers it; its prompt asks for the flow as a TypeScript `defineFlow`.
  
  Paid in place, the token ceiling does not move. Four restatements were cut, each keeping another home: the send-back section's text diagram (the paragraph above it and the snippet below it trace the same path), and three bullets of § Branching: "Conditional step" (the discount-approval example's `needs_director` node and the list item above it that names the `e1` edge), the send-back pointer (the section it pointed to), and "Hard reject" (the examples' `reject` edges into an `end` node).
- e91d967: docs(skills): `objectstack-ui` teaches an action's `resultDialog` (its `table` format included) and the aggregate bulk handler's `BulkActionResult`
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/actions.md` gains a `resultDialog` entry beside `preflight`: the keys of the one-shot dialog, the `fields` row, the six formats, and `format: 'table'` with its required `columns` (one row per element of the array, one cell per column). It states that a `text` or `code-list` cell has no copy control while a `secret` or `qrcode` cell keeps its own. A second entry says how an `execution: 'aggregate'` bulk handler's return value is read: one with a top-level `succeeded` or `failed` member is read as a `BulkActionResult`, and any other form of those members is reported as unreadable. One eval case for `resultDialog`.
- 9d07723: Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ask` gains trigger cases (`evals/triggers.json`); `objectstack-automation`'s flow-type table sends a stepped form that never branches to an `objectstack-ui` form view, `type: 'wizard'`, and `objectstack-ui` gains that trigger case.
- 5ed945b: Clause-②: no
  Metadata-protocol: none
  
  docs(skills): the `description` of `objectstack-data`, `-ui`, `-automation`, `-formula`, `-i18n` and `-query` now leads with what the user is doing ("design or change a data model, in a project or through MCP"), keeps the `*.object.ts`-style file names as a secondary cue, and ends with a "Not for" clause naming the neighbouring skill. An agent building through MCP has no project files, so a description that triggered on file names never loaded the skill. Each is 432 to 450 characters (432 to 849 before). No skill body changes; the README index and the Skills reference page are regenerated from the new text.
- 665dfc4: docs(skills): the objectstack-ai entry file becomes a router
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai/SKILL.md` goes from 30.0 KB to 9.0 KB (518 lines to 184). It now holds: four first checks (the installed version wins over the `compatibility` line; read the stack's skills, knowledge sources, context packs, `requires` and its objects' actions; read the contract and never recall a key; `os validate` before reporting done), one type-checked skill, the opt-in that makes an Action an AI tool, the confirmation rule of every AI door, the context-pack pointer, one type-checked knowledge source with four rules, two pitfalls, and a list that says where to go for the rest. One sentence of the old entry is corrected (the pending answer, below); no other rule's teaching changes. No text moved between files: what left the entry was cut, and this entry says what now answers it. `references/context-packs.md` is untouched.
  
  **What the entry keeps.** Each of these parses, or is accepted, and then does nothing or the wrong thing:
  
  - A tool record (`defineTool`, `*.tool.ts`) makes nothing executable: the default path is the Action's own opt-in, `ai: { exposed: true, description }`, named in a skill's `tools` as `action_<actionName>`.
  - An opted-in action can still be no tool: `url`, `modal` and `form` are UI-only, and the in-app assistant skips a destructive one (`mode: 'delete'`, `variant: 'danger'`, unless `ai.requiresConfirmation` says otherwise) unless the host runs `enableActionApproval: true`.
  - `confirmText` is dialog copy and gates no AI call; `ai.requiresConfirmation: true` does.
  - A stack-authored agent is never served: skills are the one extension, `agent.tools` and `agent.knowledge` are refused, and retrieval is scoped on the knowledge source (`aiExposed`, `source.where`).
  - A skill's `triggerConditions` route on context the client reports, so they are never access control; over MCP the HTTP door offers a skill's prompt only when the server lists every tool the skill binds.
  - An action declaring `ai.requiresConfirmation: true` runs only once the person the agent acts for confirms: `run_action` and `resume_run` refuse a call that carries `confirm` (the delete tools' own `confirm: true` is in their descriptions in `tools/list`); at every AI door, `status: 'pending_confirmation'` with a `pendingId` is a success that is relayed and not retried; a host with no pending-confirmation service refuses 428 with `details.reason: 'no_confirmation_service'`; a stdio client advertising form-mode `elicitation` is asked in place (`declined` / `cancelled` / `timed_out`); an AI service account's own key is refused `service_account`; and only the person, on their signed-in session in the app, decides a pending item, so a script lists the queue and never decides.
  - No page declares an AI button: the shell's 「问 AI」 entry opens the assistant on the current record.
  - A knowledge source is an egress decision with named fields only; `content` is long free text, and a `file` field in it adds no file text; one source per corpus, named to `search_knowledge` in `sourceIds`; `split` cuts passages that never overlap (no key adds an overlap), and an app that cuts its own passages indexes the child records with `strategy: 'whole'` and `documentBy`; an app that ships no source declares `requires: ['knowledge']`; mounted is not enabled, so with no embedder at boot the sources are held (listed, never searched, `search_knowledge` not offered) and `os knowledge status` says why; unmounted or held, a run-time save is refused.
  - Sampling sits under an agent's `model`, and the deployment's AI settings choose the provider.
  - `ai.requiresConfirmation` guards the action's own door and not the state: the whole of the old pitfall "Gating the action, not the state" stays, under the same title.
  
  **What left, and what answers it now.**
  
  - The skill key tables (`name`, `label`, `tools`, `surface`, `description`, `instructions`, `triggerConditions`, `active`, `context`) and the trigger-operator table: the contract, `node_modules/@objectstack/spec/src/ai/skill.zod.ts`. Its docblocks say which edition reads each key, that an incompatible `surface` binding is a load error, that a skill with blank `instructions`, `active: false` or `mcpPrompt: false` is not offered as an MCP prompt, and that the plugin's own stdio server applies no tool-binding filter; `SkillTriggerConditionSchema` refuses a `value` whose shape does not match its `operator`; the strict schema refuses a `permissions` key and a phrase-matching `trigger` key, each with what to write. The entry keeps the five context fields a condition can read.
  - The four-rung tool-resolution ladder: `os validate`, whose `ai-skill-tool-unresolved` warning names the unresolved entry and suggests the `action_` spelling. The name lists are `PLATFORM_TOOLS_BY_PACKAGE`, `PLATFORM_PROVIDED_TOOL_NAMES`, `MCP_DOOR_TOOL_NAMES`, `MCP_FILE_TOOL_NAMES` and `PLATFORM_TOOL_FAMILY_PREFIXES`, exported from `@objectstack/spec/system`.
  - The in-app `ask` paragraph (a package skill with `surface` `ask` or `both` loads for the app the user is in; a tool it names outside the allow-set is dropped with a diagnostic): cut, with no other home in this repository. It describes the cloud runtime.
  - The action dispatch table (`script`, `api`, `flow`): https://objectstack.ai/docs/ai/actions-as-tools (§ What gets exposed). The entry names that page for dispatch only: its list of destructive signals still includes `confirmText` and its approval section still gives the retired pending answer, so the entry states both rules itself. The Human-in-the-loop paragraph: the confirmation contract, `ActionConfirmationRefusalReason` and the docblock above it in `@objectstack/spec/contracts`. The request-body assembly of a `type: 'api'` action (`recordIdParam`, `recordIdField`, `bodyShape`, `bodyExtra`): the contract, `node_modules/@objectstack/spec/src/ui/action.zod.ts`, whose docblocks are the one home of those four keys. That `confirmText` is dialog copy and no destructive signal stays in the entry (objectstack-ui, `rules/actions.md`, says the same). The cloud host's plugin options (`apiActionBaseUrl`, `apiActionHeaders`, a custom `apiClient`) and its two predicates (`actionSkipReason`, `actionRequiresApproval`): cut, with no other home in this repository; they belong to the cloud package that exports them. The old text said a queued call answers `{ status: 'pending_approval', pendingActionId }` from an `ai_pending_actions` row: from 19.0.0 every AI door answers `pending_confirmation` with a `pendingId`, and the entry now says that once, for every door.
  - The MCP plugin snippet, the two environment switches (`OS_MCP_SERVER_ENABLED`, `OS_MCP_STDIO_ENABLED`) and the tool table: https://objectstack.ai/docs/ai/connect-mcp (§ What the agent gets, § Local stdio transport) and each tool's own description in `tools/list`, which carries the delete-confirmation rule, the `delete_records` preview and cap, and the `run_action` confirmation rule as the server enforces them. The confirmation contract, door by door and reason by reason: `ActionConfirmationRefusalReason` and the docblock above it, in `@objectstack/spec/contracts`. The plugin's `autoStart` option is a typed, documented option of `MCPServerPlugin` in `@objectstack/mcp`; the published page teaches the environment switch. Consuming an external MCP server (`@objectstack/connector-mcp`): objectstack-automation, `references/integration-recipes.md`.
  - The knowledge-source key table (`adapter`, `source.metadataFields`, `source.documentBy`, `source.where`, `source.retrieval.mode`, `refresh.onRecordChange`, `aiExposed`), the store-resolution rule, that a run-time save needs `manage_knowledge_sources` beside `manage_metadata`, the `NAMESPACE-NAME` spelling of a package's source, and the code door (`KnowledgeServicePlugin({ sources })`, `registerSource`): the contract, `node_modules/@objectstack/spec/src/ai/knowledge-source.zod.ts`, and https://objectstack.ai/docs/ai/knowledge-rag. The keys retired in 19 (`id`, `contentFields`, `embedding`, `vectorStore`, `adapterConfig`, `refresh.cron`, `source.kind: 'file'` / `'http'`): each is refused with its fix, the published page lists them under "Upgrading from 18", and `os migrate meta --from 18` lists a stack's edits. The five `knowledge-source-*` rules: `os validate` and publish, which print each with its fix. The splitting detail (what each strategy cuts at, `maxChars` against the Longest passage setting and the embedder's limit, the `minChars` merge, that a changed `split` rebuilds the index and refuses searches meanwhile): the `KnowledgeSplitSchema` docblock in the same contract file and the published page, § Splitting documents into passages. The retired `knowledge.chunk_overlap` setting and `KnowledgeChunk.metadata`: their refusals; the entry keeps "passages never overlap". That a run-time save is refused when the author may not search the object or query a field: the published page, § Writing a source. The rest of the document-unit rule (which field `documentBy` may name, that setting it rebuilds nothing and newly listing the parent field rebuilds the source in place, that `topK` then counts parents and the parent is the hit's `groupValue`): the `documentBy` docblock in the same contract file and the published page, § An app that cuts its own passages. The rest of the held state (the store half, what a held search and `os knowledge rebuild` answer, the two restarts of the remedy): the published page, § Turning it on, and the refusal itself, which names what is missing.
  - The tool-record section: the contract, `node_modules/@objectstack/spec/src/ai/tool.zod.ts` (strict; required `name`, `label`, `description`, `parameters`; `outputSchema` marked experimental; the keys retired in 17, each refused with its replacement) and https://objectstack.ai/docs/ai/tools. `ai.outputSchema` and `ai.category` on the action: `ui/action.zod.ts`.
  - The model-configuration table: `AIModelConfigSchema` in `node_modules/@objectstack/spec/src/ai/agent.zod.ts` (the `temperature` range and default, the retired `provider` key and the one residue value that still parses).
  - The pitfall on `guardrails`: that an agent's `guardrails` and `memory` are limits and no gate is cut from this entry, since a stack does not author an agent; the keys and their prescriptions are in `ai/agent.zod.ts` (the two numbers required once long-term memory is enabled, and no `requireApprovalFor` key, which the strict schema refuses). Cut, with no other home in the published skills: that `approval: 'always'` on an MCP tool binding is an enforced gate (the value itself is `MCPApprovalPolicySchema` in `ai/mcp.zod.ts`), and that AI metadata edits land as drafts a person publishes.
  - The platform-agents section: https://objectstack.ai/docs/ai/agents (the two agents and the surface each is bound to, that a skill reaches an agent only when their surfaces match, the MCP prompt rule and `mcpPrompt`, `visualize_data`). The table of the built-in skills (`schema_reader`, `data_explorer`, `actions_executor`, `metadata_authoring`, `solution_design`): cut, with no other home in this repository; they are the cloud runtime's. The retired-keys table of `AgentSchema`: the entry keeps that `agent.tools` and `agent.knowledge` are refused; the refusal names the upgrade guide.
  - "Verify your work" and "References": first checks 4 and 3. That this domain has no CEL site and that a model-registry prompt template is the `template` dialect: cut from this entry; objectstack-formula teaches the three dialects and that a `template` is not CEL, and the keys that take an expression are typed in the contract. A scaffolded project's `npm run validate` alias is in that project's own `package.json`.
  
  **Anchors that no longer exist in `SKILL.md`.** `#skill-configuration`, `#naming-the-tools-the-resolution-ladder`, `#skill-example`, `#trigger-conditions`, `#tool-metadata-definetool--not-the-default-path`, `#model-configuration`, `#verify-your-work`, `#references`, and the anchor of the "Platform agents — reference only" heading. The new ones are `#first-checks`, `#skills` and `#where-to-go`. The title's anchor and the anchors of "Actions as AI Tools", "MCP", "Context packs", "Knowledge Sources (RAG)" and "Common Pitfalls" are unchanged: other bundle files send the reader to three of those headings by name. No file in this repository linked an anchor of the old entry.
- d97aaae: docs(skills): the objectstack-api entry file becomes a router
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-api/SKILL.md` goes from 21.4 KB to 9.0 KB (438 lines to 151). It now holds six things: four first checks (the installed version wins over the `compatibility` line, and an `apis:` block written before protocol 17 turns live; read the stack's `apis`, its `manifest.namespace` and the object's `apiMethods`; read the contract and never recall a key or a code; verify with `os validate` or `os build` and read a publish rejection), the generated routes, the `apiMethods` primitives and what derives from them, one type-checked declared endpoint, six traps, and a table that says where to go for the rest. No rule's teaching changes. This skill has no hand-written reference file, so no text moved: what left the entry was cut, and this entry says what now answers it.
  
  **What the entry keeps.** The generated routes as one listing (the `data` routes, the two `batch` routes, import and export, the metadata read), with the two request contracts a client gets wrong: the metadata list reads a closed query set and narrows by `?names=`, and an import mapping's entry form, `{ sourceField, targetField, applyOn }`, is the only one that carries `applyOn`. The section `## API Methods (Operations)` keeps its heading and every one of the six authorable primitives, with the eight derived operations and what each derives from. The declared endpoint keeps its example: the path carve-out, `object_operation` with `objectParams`, `cacheTtlSeconds`. The six traps, each a declaration or a call that passes and then answers wrong at run time: `authRequired: false` needs `rateLimit.enabled: true`, because a budget with only `windowMs` / `maxRequests` meters nothing; an app never mounts on `http.server`, handler code runs in a flow's `script` or `connector_action` node, an inbound webhook is a `type: 'api'` flow verified by `x-objectstack-signature` or a declared `config.signature`, and three cases have no app surface; `DELETE` keeps a business object's rows in the recycle bin, with the restore door and its two grants; a `PATCH` with no version token skips the concurrency check; a public form answers `404 FORM_NOT_FOUND` unless its `sharing` declares `enabled`, `allowAnonymous` and `publicLink`, strips fields outside its sections, and is withheld on a walled posture with only a warning at save and publish; a person is shown `userMessage`, never `message`, on a batch publish's `probes.issues[]`, and a failed flow door renders `userMessage`, then `details.innerRefusal`, then `message`.
  
  **What left, and what answers it now.**
  
  - The publish gates one by one, and the mapping refusals beyond `transform` (`inputMapping` on a `find` / `get` / `delete` operation, two entries writing one target path): https://objectstack.ai/docs/api/declarative-endpoints, and the rejection itself, which names the endpoint, the key and the fix. `os validate` runs the same gates.
  - The steps for an `apis:` block written before protocol 17 (move every `path` into the carve-out, review every `authRequired: false`): the `declarative-apis-endpoints-live` entry of the protocol upgrade guide, which the entry still names.
  - The endpoint naming table: cut. Its two patterns (`/api/v1/{object}/:id/{action}`, `/api/v1/{domain}/{action}`) are not paths an app can declare: a declared path lives under `/api/v1/apps/<manifest.namespace>/`, and the endpoint vocabulary has no path-template syntax.
  - The per-primitive route table, the four `RESTORE_*` refusals of a restore, the list, purge and empty doors of the recycle bin, the one metadata type whose list refuses `names`, and the discovery route: https://objectstack.ai/docs/protocol/kernel/http-protocol. The quoted-empty entity-tag refusal (`400 VALIDATION_FAILED`): https://objectstack.ai/docs/api/wire-format. The `ApiOperation` vocabulary: `data/object.zod.ts`. Each refusal among them is loud when hit. The health and readiness routes are cut: nothing in a stack declares them.
  - The dispatcher's four codes, the two envelope shapes, the two-tier `error.code` vocabulary and the downstream-ledger recipe (`envelopeViolations`, `makeApiErrorSchema`): `api/errors.zod.ts`, `api/dispatcher.zod.ts`, `api/error-code-ledger.zod.ts` and `api/contract.zod.ts` under `node_modules/@objectstack/spec/src/`, and https://objectstack.ai/docs/api/error-catalog. The entry keeps that a code in no ledger fails CI.
  - The realtime pointers (`api/realtime.zod.ts`, `api/websocket.zod.ts`): `references/_index.md`, which lists both.
  - The login request's field list, and the flat `public` + `permissions` pair of `RestApiEndpointSchema` (the plugin route registry, `api/plugin-rest-api.zod.ts`): the contract. The entry keeps `AuthProvider` with its members, `LoginRequestSchema`, and that a declared endpoint has `authRequired` and no nested `auth` block (the strict endpoint shape refuses `auth` and names `authRequired`).
  - A public form's file-field rule (`public-form-file-field`, an error at `os validate` and at publish) and the `guest_portal` name: https://objectstack.ai/docs/ui/forms. The form contracts: `ui/view.zod.ts` (`FormViewSchema`) and `ui/sharing.zod.ts` (`SharingConfigSchema`).
  - The locale ladder's subtag steps, the `advisories[]` / 422 `issues[]` element (`RuntimeAuthoringIssueSchema`), and the `errorMessage` and `summary` keys of a failed flow's details: `api/protocol.zod.ts` and `api/automation-api.zod.ts`. An app-authored refusal having no `en` floor is in objectstack-i18n.
  - The skill-boundaries table: the frontmatter description and the last routing row.
  
  **Anchors that no longer exist in `SKILL.md`.** `#skill-boundaries`, `#auto-generated-vs-custom-apis`, `#auto-generated-apis`, `#metadata-api-meta`, `#public-anonymous-form-endpoints`, `#declarative-endpoints-apis--no-handler-code`, `#choosing-between-apis-and-a-code-handler`, `#the-path-carve-out-adr-0121-d1d2`, `#five-publish-gates-each-with-a-prescription`, `#authrequired-and-the-d6-pairing`, `#mapping-keys-projection-only`, `#upgrading-a-pre-17-stack`, `#endpoint-naming-conventions`, `#discovery--health`, `#dispatcher-error-codes`, `#realtime-subscriptions`, `#authentication--authorization`, `#auth-configuration`, `#auth-providers`, `#error-envelopes--the-code-ledger-adr-0112`, `#best-practices`, `#common-pitfalls`, `#verify-your-work`, `#references`. `#api-methods-operations` stays. The new ones are `#first-checks`, `#generated-routes`, `#a-declared-endpoint`, `#traps` and `#where-to-go`. No file in this repository linked an anchor of the old entry.
- 7f8aa64: docs(skills): the objectstack-automation entry file is cut back to the router budget
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-automation/SKILL.md` goes from 10.8 KB to 9.0 KB (215 lines to 190). No heading changes, the frontmatter is byte-identical, and nothing an author can write changes: this is wording only. The seven sections a hosted door serves by heading keep their headings and their JSON and TypeScript blocks.
  
  **What the entry keeps.** The four first checks and the "nothing to read yet" line; the routing list; a flow's project form and its `type` list with `type: 'schedule'` and where the cadence sits; `variables` as an array; the trigger on the start node's `config`; the `type: 'approval'` node; the two node tables with the `save_notice` translation key (`flows.{flow}.notices.{node_id}.message`, read in the saver's locale); the `notify` node with its recipient forms, the source pair rule and the option label evaluated once per run; the five failure-routing and `runAs` rules, the delegated-administration gate whole; the `null` filter operand; the four accepted-then-wrong items; `defineAssignmentRule` beside its approval node; and the declared-connector rule.
  
  **What left, and what answers it now.**
  
  - First check 1 no longer names `node_modules/@objectstack/spec/package.json`; the installed package's version is where every package keeps it.
  - The routing table is a list of three files. Its row for triggers is part of the `references/examples-flows.md` line, its row for assignment rules is a link inside `## Assignment rules`, and `## Integrations are declared, not coded` names its reference file as a path, since the routing list links it.
  - The gloss on `autolaunched` ("no user interaction: started by events, APIs or other flows"): `references/examples-flows.md` § Flow Types.
  - The second `variables` entry (`{ name: 'approval_result', type: 'boolean', isOutput: true }`): the contract, `FlowVariableSchema` in `node_modules/@objectstack/spec/src/automation/flow.zod.ts`.
  - `create_record`, `update_record` and `delete_record` share one table row; "Call an HTTP API" and "Display a UI form" left the `http` and `screen` rows, and the `notify` row points at its section below; the `connector_action` row no longer says its `connectorConfig.input` is a value-slot map (`references/examples-flows.md` § External Integration — the rest).
  - From the `notify` JSON node: `message` with its `date:long` formatter and the `sourceObject` / `sourceId` / `actionUrl` keys. Both examples now stand in `references/examples-flows.md` § `notify` — the rest; the entry keeps the rule (the pair is a pair, and a notify that writes none of the three links to the trigger record).
  - "A button cannot start a `runAs: 'system'` `autolaunched`, `record_change` or `schedule` flow: elevate the write, not the flow, through a `subflow` node" is one clause now, on the same bullet: "A button starts a system flow only as `screen` / `api`, or through a `subflow` node." The long form, with the `403` and why the `subflow` route is preferred, is `references/examples-flows.md` § Failure routing & `runAs` — the rest. The last bullet of that section reads "gate an elevated flow here", without repeating `screen` / `api`.
  - From § Filter operands: "evaluated before the query" is cut; "a dropped condition widens a query" and "a computed operand is a value, never a query operator" are what `references/examples-flows.md` § Filter operands — the rest already says at more length (the dropped condition that lets a `delete_record` empty the object; the value types a computed operand may be); "route around the node with a `decision`; to match an empty field, write the literal `null`" moved there.
  - From item 1 of § Valid-but-silently-wrong: `input.*` and `collection` (the reference lists whose slots they are), the `registerFlow` and executor doors and the `has(record.owner) ? record.owner : null` spelling (moved to item 1 of the reference's § Value slots), and the run user `current_user.id` (already there). The entry still names `objectstack validate` and `expression-invalid`.
  - From item 3: the second node of the JSON pair. The entry says in one sentence, under the `script` node, what the later `update_record` writes; the node itself moved to item 2 of the reference's § Value slots. The remaining node's names are shorter (`helpdesk.triage`, `category`).
  - "Most are caught by `objectstack build`" under § Valid-but-silently-wrong: cut, with no other home. First check 4 says most traps pass `os validate`, and each item says where it is refused.
  - From § Assignment rules: "it routes each inserted row whose `owner_id` and `queue` are both still empty, once, never on update" and the long form of the hook-and-counter warning: `references/examples-flows.md` § Assignment rules, which already held both. The entry keeps "never a hook that picks an owner, nor a counter field".
  
  **`references/examples-flows.md`** grows by 776 bytes: about 655 are the passages that left the entry and had no other home (listed above), and about 120 are what seats them there (the sentence that introduces the persisting node, its code fence, indentation, and the clause naming the three doors that refuse a `{…}` token). Nothing else in it changed. The skill as a whole is 1,043 bytes smaller.
  
  **Ratchet.** `scripts/check-skills-token-ratchet.mjs`: the `skills/objectstack-automation/SKILL.md` row goes 2696 to 2241 and the `references/examples-flows.md` row 6433 to 6627, each pinned at its file's measurement with no headroom; the sum of ceilings falls by 261.
- 2fba834: docs(skills): the objectstack-formula entry file becomes a router
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-formula/SKILL.md` goes from 24.4 KB to 9.0 KB (485 lines to 135). It now holds five things: four first checks (the installed version wins over the `compatibility` line; read the object's declared fields and the contract of the key that takes the expression; bare CEL under the `F`, `P` or `cel` tag, never braces round a field reference; verify with `os validate`, `os build` or the `validate_expression` agent tool), one type-checked block that shows each tag once, the roots and the advertised function names as one list, eight traps, and a table that says where to go for the rest. No rule's teaching changes. This skill has no hand-written reference file, so no text moved: what left the entry was cut, and this entry says what now answers it.
  
  **What the entry keeps.** Every name of `CEL_STDLIB_FUNCTIONS`, as a call form with its parameters and without the per-function notes. The eight traps, each an expression that parses and then fails, or reads wrong, at run time or at the build: `has()` is not a null check on a server-evaluated predicate, where the guard is `!= null` and the build refuses an ordering or arithmetic operator on a nullable field without it, a flow condition's bare name included; action `visible` / `disabled` are client-side and sparse, so their guard is `has(record.x) && record.x != null`; a transition compares `previous`, which is per row on a bulk write and `null` on insert, and a hook `condition` that cannot evaluate aborts the write; a list field is never compared with a scalar (`list-equality`), with the membership form for a CEL site, a flow condition and a `SharingRule` `condition`; a `date` / `datetime` field is its ISO text (`date-text-call`), with the helpers that replace date arithmetic; `label()` and the working-day functions belong to a formula or a stored field's `expression`; a dynamic seed value is the `cel` tag, never a JavaScript date; a `template` is not CEL, and only an email template reads a currency code from the send's data. The routing table keeps three more facts beside the rows that send them elsewhere: a `formula` field is virtual, so a filter, a sort and a search refuse it; a view filter is a structured rule or a date macro, not CEL; a form-view `visibleWhen` is client-side and faults open, so it is never access control.
  
  **What left, and what answers it now.**
  
  - The per-function tables (what each function returns, `today()` as a calendar day at UTC midnight, `addMonths` clamping to the month end, `floor` and `ceil` rounding toward the infinities, the `rmbUpper` example, what `isBlank` and `isEmpty` count as empty), the date recipe for an inclusive span, and the working-day counting rules (the start day is not counted, the end day is): https://objectstack.ai/docs/data-modeling/formulas. An unknown or misspelled function fails `os build`, with a did-you-mean when an advertised name is close.
  - The legacy translation table beyond the rows first check 3 keeps (`IF`, `CONCAT`, `TODAY()` / `NOW()`, `IN (…)`, `ISCHANGED`, the functions with no CEL counterpart): the same page, "Migration from the legacy formula DSL". Each legacy spelling fails the build.
  - The table of surfaces that take an expression, the carriers of the `cron` and `template` dialects, the cron grammar and the refused `Object.titleFormat`: the contract, `node_modules/@objectstack/spec/src/shared/expression.zod.ts` and the schema of the key in hand. A save and `os validate` refuse the retired key.
  - The table of where `previous` is bound, the rule that a `before*` handler's per-row rewrite must assign one key set on every row (`MULTI_UPDATE_HOOK_KEY_DIVERGENCE`): `skills/objectstack-data/references/data-hooks.md`, which the routing table names.
  - The skill-boundary table: the frontmatter description and the routing table.
  - Cut with no pointer, because nothing an author writes depends on them: the engine named behind each dialect, the receiver-method note and the four withheld primitives, the tenure-in-years recipe (a `daysBetween` divided by 365), and the sentence that a `SharingRule` whose condition does not lower is skipped at run time (the build fails first).
  
  **Anchors that no longer exist in `SKILL.md`.** Every section heading of the old file below its title: `#skill-boundaries`, `#core-contract`, `#cel-syntax-cheat-sheet`, `#has-is-not-a-null-check`, `#objectstack-cel-standard-library`, `#mandatory-patterns-for-ai-emission`, `#1-computed-text-formula--always-coalesce-nullable-operands`, `#2-conditional-numeric-formula--guard-divisor`, `#3-predicate-field-rules--visibility--validation`, `#4-dynamic-seed-value--use-cel-not-new-date`, `#5-update-hook-condition--previous-vs-record`, `#mechanical-translation-table-legacy--cel`, `#surfaces-that-take-an-expression`, `#cel-surfaces-predicates--computed-values`, `#cron-and-template-surfaces`, `#verify-your-work`, `#see-also`. The new ones are `#first-checks`, `#scope-and-functions`, `#traps` and `#where-to-go`; the title's anchor is unchanged. No file in this repository linked an anchor of the old entry.
- 1fef2ed: docs(skills): the objectstack-i18n entry file becomes a router
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-i18n/SKILL.md` goes from 25.3 KB to 9.0 KB (504 lines to 160). It now holds five things: three first checks (read the stack's `i18n` block and the contract before writing a key; which of `defaultLocale`, `sourceLocale`, `supportedLocales` and `fallbackLocale` is which; verify with `os i18n check` and `os validate`), one type-checked bundle with the `translation` metadata item beside it, the key map as one path listing, seven traps, and a table that says where to go for the rest. No rule's teaching changes. This skill has no hand-written reference file, so no text moved: what left the entry was cut, and this entry says what now answers it.
  
  **What the entry keeps.** The key map lists, as paths, the groups under `objects.{object}` (`fields`, `_views`, `_actions`, `_sections`, `_tabs`, `_relatedLists`, `_milestones`, `_validations`) and the top-level groups the old entry listed, with their keys. It is not the whole contract: it stops above the leaf keys of `bulkActions.{def}`, of `params.{param}`, of a dataset member and of a report block's `description`, and it does not list the top-level `forms` group (the old entry did not either). The routing table sends a key or shape the map does not show to the contract. Six notes under it carry the placements a path cannot show: `inlineTitle` and `relatedListTitle` are keys of the child object; `_views.{view}.title` is a form's own heading and a section's override says `helpText` where the field says `help`; `columns` is a sibling of `fields` (with the one worked example the map keeps) and `preflight` has no `title`; `_relatedLists.{list}` is on the parent; a report block is keyed by its `name` and a `books` group by its `key`; a flow step is keyed under `approvals`, `screens` or `nodes`. The seven traps, each one a bundle that parses and ships and then translates nothing or the wrong text: an option key is the stored `value`, never the label; `t()` fills double braces only and there is no ICU MessageFormat; `os i18n extract` writes `objects` and `globalActions` only unless you pass `--no-objects-only`; coverage is not freshness, so `os i18n extract … --check` is the second gate; a generated module is an `objects` subtree that needs wrapping, and `withSourceFallback` needs the `--source-hashes` companion as its fourth argument; text the server writes is in the organization's language; an app-authored refusal has no `en` floor.
  
  **What left, and what answers it now.**
  
  - The condition on each key (which declaration a key needs before it is accepted) and the retired and misspelled keys (`o`, `app`, `nav`, `dashboard`, `_globalOptions`, `_meta`, `validationMessages`, `settings`, `confirmMessage`, `sourceLanguage`, `authoringLocale`, `authoringLanguage`): the contract, `node_modules/@objectstack/spec/src/system/translation.zod.ts`. Its shapes are strict, a key with a condition says it in its `.describe()` text, and a refused key is answered with the key to write. `os validate` reports a key that names nothing the metadata declares as `translation-target-unknown`, an error.
  - The `i18n` property table, the naming-convention table and the file-layout table: the contract and the bundle example.
  - The flags of `os i18n check` and `os i18n extract` beyond the ones a run needs (`--include-platform`, `--show-keys`, `--fill`, `--default-locale`, `--no-metadata-forms`) and `os lint --i18n-strict`: each command's `--help`.
  - The `II18nService` method list: `@objectstack/spec/contracts`. The locale resolution order: https://objectstack.ai/docs/protocol/kernel/i18n-standard. The coverage and diff shapes: the contract (`TranslationCoverageResultSchema`, `TranslationDiffItemSchema`). The three `/api/v1/i18n` routes: https://objectstack.ai/docs/api/plugin-endpoints, which the entry does not link.
  - The paragraph on platform-composed `userMessage` sentences, the list of shipped example bundles, and the sentence that validation, delete-restriction and permission-denial messages name fields in the request's language: cut. They describe what the platform does and ask nothing of a bundle author.
  
  **Anchors that no longer exist in `SKILL.md`.** Every section heading of the old file: `#translation-configuration`, `#stack-level-i18n-config`, `#authoring-translation-bundles-objects`, `#object-level-translation-structure`, `#naming-conventions`, `#file-organization-strategies`, `#authoring-at-runtime-the-translation-item`, `#message-interpolation`, `#simple-format-default`, `#no-icu-messageformat`, `#translation-coverage`, `#os-i18n-check`, `#os-i18n-extract---check--freshness-not-coverage`, `#diff--coverage-schemas`, `#integration-with-ii18nservice`, `#service-contract`, `#registration`, `#server-composed-user-text-usermessage`, `#translation-workflow-best-practices`, `#1-extract-skeletons-from-metadata`, `#2-register`, `#shipped-examples`, `#common-pitfalls`, `#-the-retired-o-shape`, `#verify-your-work`, `#references`, `#see-also`. The new ones are `#first-checks`, `#a-bundle`, `#key-map`, `#traps` and `#where-to-go`. No file in this repository linked an anchor of the old entry.
- 4d07ddb: docs(skills): the objectstack-platform entry file becomes a router
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-platform/SKILL.md` goes from 24.7 KB to 9.0 KB (421 lines to 105). It now holds three things: four first checks (the installed `@objectstack/spec` version, what the project already has, the contract, `os validate`), the traps that pass `os validate` and then fail at run time, and a table that says which file to open for the task at hand. No rule's teaching changes. Text moved, and this entry says where it went. The skill's files are 2.1 KB smaller together (107.5 KB to 105.5 KB).
  
  **What the entry keeps.** Five traps: no driver in `plugins:`, an installed package is customized from its paired `.custom` package, who owns the HTTP server (`createHonoApp` or `HonoServerPlugin`), `manifest.engines.protocol`, and `manifest.namespace`. Then the full list of `defineStack()` top-level keys with the rule that an undeclared key is refused, the `requires:` provider table with the three rules that bite most often, and `Seed Data` (the three import modes; a seed cannot create a person, `demoStaff` does).
  
  **What left, and where it is now.**
  
  - `references/bootstrap.md` now also holds `Strict Validation` (`#strict-validation`), the manifest notes the entry's two traps do not repeat (`#manifest`), `Project Structure Conventions`, what the `blank` template scaffolds (under `#scaffolding-command`), `Runtime Boot Sequence` (`#runtime-boot-sequence`), the `requires:` tokens that have no provider row and the remaining rules (`#requires-in-detail`), `onEnable`, `Customizing an installed package` in full (`#customizing-an-installed-package`), and `demoStaff` with its example (`#demo-accounts--demostaff-vs-devlogins`).
  - `references/operations.md` now also holds `Driver Selection Guide` (`#driver-selection-guide`), when to construct `DriverPlugin` yourself (`#wiring-a-driver-yourself`), `HTTP Layer (Hono)` (`#http-layer-hono`), and the note that `os compile` writes `dist/objectstack.json`.
  - Anchors that no longer exist in `SKILL.md`: `#definestack--the-core-configuration` (now `#definestack-keys`), `#full-configuration-reference`, `#strict-validation`, `#compile-artifact-and-runtime-metadata-boundary`, `#manifest-reference`, `#the-app--platform-boundary`, `#the-template`, `#project-structure-conventions`, `#naming-conventions`, `#driver-selection-guide`, `#wiring-a-driver--you-usually-do-not`, `#http-layer-hono`, `#usage-pattern-hono`, `#architecture`, `#runtime-boot-sequence`, `#onenable--where-an-app-binds-runtime-code`, `#demo-accounts--demostaff-vs-devlogins`, `#references`. `#requires--which-service-plugins-boot` and `#seed-data` still do.
  
  **Not carried over, because another file already says it.** The `App / Platform Boundary` section (objectstack-project owns that decision; `references/bootstrap.md#app-or-platform` keeps the two sentences it does not have), the naming-convention table (objectstack-data's naming rules), the annotated manifest example (every key is in `kernel/manifest.zod.ts`, which the entry's third check points at; the barrel example in `references/bootstrap.md` now shows `engines`), the Hono usage snippet, and the closing list of the other files (the routing table replaces it). In `references/plugin-development.md`, the `Plugin` interface block and the hook example are now one pointer each to `rules/plugin-lifecycle.md` and `references/plugin-hooks.md`, which carry the same text.
- 2af3d78: docs(skills): the objectstack-project entry file becomes a router
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-project/SKILL.md` goes from 12.0 KB to 9.0 KB (214 lines to 184). It keeps its numbered sections under the same headings: the three questions asked before any work (app or platform, own use or product, does the platform ship it), what is written at each stage, the four checks with what each platform command covers and one `bootStack` test, the platform-gap rules, the customer changeset and release rules, the bump steps with the backfill rules, and the list of which skill teaches which kind of change. No rule's teaching changes. This skill has no hand-written reference file (its one reference, the platform catalog, is generated), so no text moved: what left the entry was cut, and this entry says what now answers it.
  
  **What the entry keeps.** Every ⛔ of the old entry: an own-use app is not asked for a requirement record, a design note or a changeset; `os verify` is not one of the four checks and not in the scaffold's CI; a check the platform makes is not hand-written; a platform defect is never worked around in the app; a new rule that reports existing metadata is never silenced. Beside them, the facts that pass every check and go wrong later: only errors fail `validate` and `lint`, so a warning (label case, an unresolved navigation target) passes without `--strict`; `--rls` proves consistency, not what the business intends; a Studio change stays in that environment's database and never ships; a blocked issue unblocks when the fix is in an installable version, not when the upstream change merges; `manifest.version` is set by hand because `os package publish` ships that one; the skills are re-synced with `--copy` after a bump; removing a field puts its values out of reach once the new metadata is installed, so the backfill runs first, on the old release. One sentence is new: where the installed `@objectstack/cli` differs from the `compatibility` line, the installed command is right.
  
  **What left, and what answers it now.**
  
  - The per-command check lists, now behind https://objectstack.ai/docs/deployment/cli. `os validate` keeps its rule families in one sentence; the kinds of reference it resolves, dataset members, package docs and the capability-provider check are on that page. `os lint` keeps "naming, label and translation-coverage style"; `--i18n-strict` is there too, and its rule on hook bodies that stop lowering is no longer listed (the rule reports itself when it fires). `os verify` keeps the round-trip and `--rls`; its other opt-in proofs and the advisory reading of `os validate`'s capability findings are there too. The `pnpm typecheck` row said only what the command's name says.
  - The rest of the `bootStack` handle: that `flows.run` needs `{ automation: true }` unless the app requires `automation` is in the README that `@objectstack/verify` ships, which the entry names. The entry now says which call tests which kind of fact (`stack.hooks.run`, `stack.flows.run`, `stack.actions.run`, `stack.rows`), and keeps inline that `stack.rows` reads as a user only when the call passes `as`: without it the read is the system's, past sharing and row-level security. A plugin's `LiteKernel` tests are no longer named; the routing list sends a plugin's tests to objectstack-platform. The pointer to the scaffold's starter test is cut (the old entry called it `note.test.ts`; the template's file is `starter.test.ts`).
  - Which schema changes apply on boot and which take `renamedFrom` or `os migrate`: objectstack-data `rules/field-types.md` § Changing a field that has data, which the entry names with the two commands and `--allow-destructive` for a drop.
  - Restated inside the entry, so cut once: the stage rows that only named a later section (Test, Release, Upgrade); the sentence that the release note names the backfill script (the breaking-change bullet orders the administrator's steps, a backfill first); what each item of the bump's sweep step does (§3, §2 and the catalog question say it); the opening sentence that the domain skills teach the metadata, and the objectstack-upgrade row of the routing list (the frontmatter description and bump step 2 say both); that package docs are objectstack-ui's (its routing row says so); that `os package publish` is taught by objectstack-platform (its routing row lists the CLI and deployment); "no issue numbers, no internal names" in a customer changeset (the same bullet says it is written for the customer's administrator, in their words). The objectstack-ask and objectui rows are cut too: answering a question from the app's records and rendering the metadata in React are not changes to the metadata project, and each of those skills is still found by its own description.
  - Cut with no other home. Each is a convention, an example or a reason, and none passes a check and fails later: the requirement-file template (`# REQ-NNNN`, asked by, their words, a user can, out of scope, status) and that it is created the first time one is needed; "the locale or device when it matters" in the acceptance line; that a product's design note "always answers" installed data and upgrade steps (the two are starred items of the design list, and the breaking-change and backfill rules require both); "if a stale bot runs, exempt that label"; "an older scaffold may lack the `pnpm test` step" (the entry says to run the four in CI); that `npx os explain` lists only the rules that carry an explanation; that `os verify` can also run as a CI step (the entry says to run it before a release); the changesets set-up command; that a Studio change's rule is in the project's `AGENTS.md`; the examples of a breaking change (a field, object, view, permission or behaviour), of a consistency question (labels are translated), of a hand-written check ("every reference resolves") and of a business judgement (how a case is routed); the qualifier "and the app pays for it" on a platform gap; "a workaround outlives the fix"; that a REST-only backfill "works on any installed metadata".
  
  **Anchors.** No section anchor left `SKILL.md`: the title and every section heading are unchanged.
- 5bd786e: docs(skills): the objectstack-query entry file becomes a router
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-query/SKILL.md` goes from 18.5 KB to 9.0 KB (429 lines to 154). It now holds seven things: four first checks (the installed version wins over the `compatibility` line; read the object's fields, declared or platform-injected, its relation fields and its `searchableFields`; read the contract and never recall a key or an operator; a query in code is judged only when it runs, query metadata by `os validate`), the calling convention as one type-checked block (a `find`, a system read, an `aggregate`) with the closed-set rule, the operator names as one list, seven traps, `## Full-Text Search`, the removed-keys table, and a table that says where to go for the rest. No rule's teaching changes. No text moved between files: what left the entry was cut, and this entry says what now answers it. The three rules files (`rules/filters.md`, `rules/aggregation.md`, `rules/pagination.md`) keep their text; `rules/filters.md` changes two pointers (below).
  
  **What the entry keeps.** The seven traps, each a query that is accepted and answers, wrong or slow, with no error: a read with no `context` runs as whatever identity the caller carried, so org-scoping returns fewer rows; `$contains`, `$notContains`, `$startsWith` and `$endsWith` compare case-sensitively and typed text wants `$icontains`, and `$like` / `$ilike` match the whole value, so a pattern with no `%` is an exact match; a column with no value fails every ordering test, in `where`, a measure's `filter` and `having` alike, and `$null` misses a text field saved blank where `$empty` does not; `expand` reads the foreign key off each row, so a projection that drops it returns no related data, a key that is not a relation field is skipped, and of a nested value only `fields`, `where` and a further `expand` take effect; a page needs `orderBy` and a keyset `where` must match the sort key and its direction; `where` scopes rows before grouping, `having` filters groups and a measure's `filter` scopes that measure, with the rule for which side buckets a date under a non-UTC `timezone`; a date computed at module load freezes into the built artifact, with the tokens to write in its place, `{current_iso_week}` as a text week key, and the now-anchored comparand `{ $now: true, addDays }`. The search section keeps the bare-string form with `searchFields`, the term and option-label matching, the narrowing rule, that `count` and `aggregate` take the same pair, that `search` never traverses (a dotted path is refused at the protocol door and when it stands alone, and listed beside real fields the engine drops it silently; mirror the related title into a stored field and name it in `searchFields`), and the six knobs of the object form that validate and do nothing. The removed-keys table keeps all six rows. Traps 3, 6 and 7 state inline what the old entry left to the rules files (the `$or` with `$null` beside an ordering test, which side buckets a date under a `timezone`, the tokens and the week key); the rules files still hold the detail.
  
  **What left, and what answers it now.**
  
  - The table of each engine method's legal option keys and the `top` / `filter` alias folding: the contract, `node_modules/@objectstack/spec/src/data/data-engine.zod.ts` (`EngineQueryOptionsSchema`, `EngineAggregateOptionsSchema`, `EngineCountOptionsSchema`). The six driver passthrough keys (`transaction`, `tenantId`, `tenantIds`, `timezone`, `bypassTenantAudit`, `preserveAudit`) with the reason `count` and `aggregate` refuse them: that file does not hold them; the driver options contract does (`node_modules/@objectstack/spec/src/data/driver.zod.ts`), and which method takes them is the engine's own list. A key outside a method's set is refused by name, and the refusal prints that method's legal keys, the passthrough ones included. The entry states the closed-set rule without the three schema names; its first check 3 names the file. The old table's `count` row listed `context` and `where` only; the contract also takes `search` and `searchFields` there, and the entry now says so.
  - From the execution-context section: that a context carrying no user, position or permission set is refused `403 PERMISSION_DENIED`, which is loud when hit, and that a write takes its context only as the trailing argument, which is the contract (`node_modules/@objectstack/spec/src/contracts/data-engine.ts`). Trap 1 keeps the silent half: fewer rows, with no error.
  - From the removed-keys section: the second alternative for `array_agg` / `string_agg` (materialise the roll-up as a stored field), and the sentence dating the removal to `@objectstack/spec` 17. objectstack-upgrade, which the entry names, holds the register.
  - The operator tables (purpose, SQL equivalent, value types), the implicit-equality and logical-operator examples, and the notes under the null and existence operators (a view filter's `is_empty` / `is_not_empty` lowers to `$empty`; a face that judges by declared type refuses `$empty` on a column it holds no declaration for): the contract, `node_modules/@objectstack/spec/src/data/filter.zod.ts`, where each operator's `.describe()` text says what it does. `rules/filters.md` § Operator Reference has one example of each operator, and https://objectstack.ai/docs/protocol/objectql/query-syntax has the tables.
  - The relation-filter paragraph (the driver capability it needs, the three-relationship limit, the 1000-id cap, the caller's permissions at every hop, the two-step route) and the cross-field paragraph: `rules/filters.md` § Relation Filters, § Field References and § Now-Anchored Comparands, which already held all of it. The entry keeps the shape of a relation condition in the removed-keys row for `query.joins`.
  - The "which filter dialect" table: the routing row for objectstack-ui, which names `VIEW_FILTER_OPERATORS`.
  - The sorting rules (array order is sort priority, `order` defaults to `'asc'`), the offset-paging block and the "Pagination Pattern for APIs" block: `rules/pagination.md` (its § Sorting with Pagination also says why an unsorted page is not stable) and the contract. Index advice is the routing row for objectstack-data.
  - The aggregation call-shape block and the "Dashboard Aggregation Pattern" block: the entry's one block shows a grouped call with a per-measure `filter`; the rest is `rules/aggregation.md` § Filtered Aggregation. Dashboards and reports are the routing row for objectstack-ui.
  - From the expand section: that the engine resolves an expand with batched `$in` reads, and the nested-expand example. Nothing an author writes depends on the first; trap 4 states the three-level limit and the contract carries the shape. The old rule said an `expand` key must be a `lookup` or `master_detail` field; the engine resolves `user` and `tree` fields too, and trap 4 names all four.
  - From the search section: the comment block that showed the expanded filter, the note that the protocol's `$searchFields` and the object form's `search.fields` spell the same narrowing (the entry says to write `searchFields`), the description of the default searchable set (name or title, short-text fields, fields marked `searchable: true`), the REST refusal of a name outside that set (`400 INVALID_FIELD`, loud when hit), and that `count` and `aggregate` apply the pair before counting or grouping (the contract's docblocks on those two option sets): the published page above, § Full-Text Search, and objectstack-data's Search Fields reference (`searchableFields`), which the entry names.
  - The "Cross-Object Queries: Which Tool to Use?" table: trap 4 (`expand` to display; page or sort related records by querying the related object), the search section (the stored mirror), `rules/filters.md` § Relation Filters (filter by a lookup target's column, and a parent by its children in two steps) and the routing row for objectstack-ui (analytics across objects).
  - The "Quick Reference" list: the routing table. The "Verify your work" and "References" sections: first checks 4 and 3. The `os build` spelling is objectstack-platform's (its "Verify your work" reference), a scaffolded project's `npm run validate` alias is in that project's own `package.json`, and the sentence on a dashboard widget whose dataset does not resolve is objectstack-ui's (its dashboard rules).
  - The routing line to objectstack-ask: the frontmatter description, which is unchanged.
  
  **`rules/filters.md`.** Two pointers named sections the entry no longer has. The line under the operator list sent the reader to the entry's "Filter Operators" section for purpose, SQL equivalent and case sensitivity; it now names the contract (`data/filter.zod.ts`) for what each operator does and the entry's trap 2 for case sensitivity. The sibling-keys note no longer points at the entry's "Logical Operators" section. The file is 21 bytes smaller and nothing else in it changed.
  
  **Anchors that no longer exist in `SKILL.md`.** `#calling-convention--object-is-the-first-argument`, `#which-filter-dialect`, `#execution-context-context`, `#removed-keys--live-replacement`, `#quick-reference--detailed-rules`, `#filter-operators`, `#implicit-equality-shorthand`, `#comparison-operators`, `#set--range-operators`, `#string-operators`, `#null--existence-operators`, `#logical-operators`, `#filtering-by-a-related-record`, `#cross-field-comparisons`, `#sorting`, `#pagination`, `#aggregation`, `#expand-related-records`, `#common-patterns`, `#cross-object-queries-which-tool-to-use`, `#pagination-pattern-for-apis`, `#dashboard-aggregation-pattern`, `#verify-your-work`, `#references`. The new ones are `#first-checks`, `#calling-convention`, `#traps`, `#removed-keys` and `#where-to-go`; the title's anchor and `#full-text-search` are unchanged. No file in this repository linked an anchor of the old entry.
- ed70d23: docs(skills): the objectstack-data and objectstack-automation entry files become routers
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/SKILL.md` goes from 26.9 KB to 9.0 KB and `skills/objectstack-automation/SKILL.md` from 28.2 KB to 10.7 KB. Each now holds three things: four first checks (the installed `@objectstack/spec` version, what the project already has, the type's contract, `os validate`) and what to do when there is nothing to read yet (say so, and still give the whole definition as code), the traps that parse and then fail at run time, and a table that says which file to open for what you are writing. No rule's teaching changes. Text moved, and this entry says where it went. The ten skill files the move touches are 1.6 KB larger together (161.5 KB to 163.0 KB): objectstack-data is 2.3 KB smaller, objectstack-automation 3.9 KB larger.
  
  **objectstack-data.** The entry keeps `Conditional Field Rules`, `Object Definition`, `Field Type Selection`, `Relationship Patterns`, `Validation Patterns` and `Access depth` under their headings, each cut to the rules that fail silently. What left:
  
  - The object key table (the `color` row among it), the `enable` table (`fieldHistory`, `trackHistory`), `Search Fields (searchableFields)` and `Object Extension Model` (an extension's `place`, the paired `.custom` package's `fieldGroups` / `relatedLists` / `actionLayout`) are in `references/examples-objects.md` (`#object-keys`, `#search-fields-searchablefields`, `#object-extension-model`).
  - `Schema evolution on an existing database` is `rules/field-types.md#changing-a-field-that-has-data`, and objectstack-project points there now. The detail of choosing a type (a box that must be checked, the seeded-row default, why a person stays optional) is `rules/field-types.md#choosing-a-type`.
  - The `Conditional Field Rules` example and its bullets (`showOnCreate` among them), and what a bare field ref does at run time, are `rules/validation.md#conditional-field-rules`. The note that an omitted optional field reads as `null` on insert is `rules/validation.md#script-validation`.
  - `Ownership queues` and the mechanics of `readScope` / `writeScope` are in `rules/security.md`.
  - A handler named apart from the record owner is `rules/relationships.md#record-owner-and-other-people-on-a-record`.
  - Anchors that no longer exist in `SKILL.md`: `#skill-boundaries`, `#quick-reference--detailed-rules`, `#object-capabilities-enable`, `#search-fields-searchablefields`, `#schema-evolution-on-an-existing-database`, `#common-patterns`, `#naming-rules-summary`, `#index-patterns`, `#object-extension-model`, `#security--access-control`, `#ownership-queues--park-a-record-for-a-team-to-claim`, `#verify-your-work`, `#references`. `#conditional-field-rules`, `#object-definition`, `#field-type-selection`, `#relationship-patterns` and `#validation-patterns` still do.
  
  **objectstack-automation.** The entry keeps `Data Operations`, `External Integration`, `notify`, `Failure routing & runAs`, `Filter operands (config.filter)`, `Valid-but-silently-wrong (passes build, fails at runtime)` and `Integrations are declared, not coded` under their headings, each cut to the rules that fail silently. Beside them it states the facts of a flow's shape an answer needs before it opens a second file: a project flow is `defineFlow` in a `*.flow.ts`, the five flow `type`s (`type: 'schedule'` and where its cadence sits), `variables`, the trigger on the start node, the `approval` node, the option label of a notice (evaluated once per run), and `Assignment rules` (`defineAssignmentRule`, beside the approval node for the same queue). What left:
  
  - `references/examples-flows.md` now also holds `Flow Types`, packaged flows (`.custom` overrides, `defaultActive`), the control-flow node table, the detail of the `http`, `connector_action` and `screen` nodes, `Triggers` (the `requires` tokens, the trigger types) and `Assignment rules` in full (ordered entries, `least_loaded`, a packaged rule's queue). For `notify`, failure routing and `runAs`, filter operands and value slots, a section titled "the rest" holds what the entry's section no longer says. Of the option-label trap, the entry keeps the rule and its outcome (a label is refused at publish where the options are inline, else it matches no row or fails the run); the example, and the filter operand for rows that still hold a label, are in the rest section.
  - `references/integration-recipes.md` now also holds `Inbound webhook (api) triggers` and the list of cases that are platform code.
  - Anchors that no longer exist in `SKILL.md`: `#when-to-use-this-skill`, `#flows--visual-logic-orchestration` (now `#flows`), `#flow-types`, `#control-flow`, `#human-decision`, `#flow-variables`, `#assignment-rules--route-a-new-record-to-a-queue-or-a-person` (now `#assignment-rules`), `#triggers--event-driven-automation` and its four subsections, `#verify-your-work`, `#references`.
  
  **Not carried over, because the contract or a check already says it.** From objectstack-data: the `label`, `datasource`, `displayNameField`, `searchable`, `apiEnabled`, `files` and `clone` rows (their defaults are in `data/object.zod.ts`, which the entry's third check points at), the `titleFormat` row (a save and `os validate` refuse the key by name), the four-row `sharingModel` table (the four values are one bullet of `Object Definition`), the `Skill Boundaries` table (it listed the neighbouring skills, which the description still names), and the sections that only listed the other files (the rules list, `Naming Rules Summary`, `Index Patterns`).
  
  **One correction.** The multi-value lookup note in objectstack-data showed a `{record.tags.0}` token "in flow values". A flow value slot refuses that token, as objectstack-automation teaches. The note, now in `rules/relationships.md`, shows the CEL spelling `record.tags[0]`. objectstack-automation's value-slot rule likewise shows the CEL spelling (`has(record.owner) ? record.owner : null`, `record.tags[0]`) and no longer prints the refused token beside it: the refusal names the spelling.
  
  **Three eval cases accept the spellings the bundles teach.** Each failed correct answers on a literal: `flows-triggers-approvals` case 1 now forbids `values: {`, the key form a node carries, where it forbade the bare word `values:` that a prose heading also spells; `hooks-security-seeds-datasources` case 7 takes the refusal's translation as the nested `hooks: {` literal, as its JSON spelling, or as the dotted key `hooks.<hook>.refusals.CREDIT_LIMIT.message` that `references/data-hooks.md` teaches; `objects-fields-relationships` case 10 takes the yes/no field as `type: 'boolean'` or as `Field.boolean(`. A recorded round regrades the three as changed cases, outside its pass rates.
- 48da716: docs(skills): the objectstack-upgrade entry file becomes a router
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-upgrade/SKILL.md` goes from 24.7 KB to 9.0 KB (481 lines to 159). It now holds five things: the boundary (the four "never" rules and one `conversionId` per commit), four first checks (the authored major, the `os validate` control, where the prescriptions ship, the skills re-install), the Quickstart command block, seven traps that each look finished and are not, and the rule for when you decide a residue item alone and when you ask the owner. A table at the end says which section of the reference file to open. No rule's teaching changes. Text moved, and this entry says where it went. The skill's two authored files are 0.3 KB smaller together (29.5 KB to 29.2 KB).
  
  **What the entry keeps.** The seven traps: `os migrate meta` rewrites no source file by default, so the printed edits are ported by hand, or `--write` is passed and the edits it only lists are ported, then the range is replayed; a green `validate` does not mean the chain has nothing left, so replay `--from <authored-major> --to <target-major> --json` until `applied` is `[]` with no `replayedNothing`; stored `sys_metadata` rows are rewritten only at read and only while the release carries their conversions, so run the `--stored` pass before you leave it; data migrations are per-deployment gates the report carries as `pending`; code on a retired API can keep compiling while it reads `undefined`; prose that still teaches the old shape fails nothing; and the parse-gate probe is a plain data literal with no `define*` call.
  
  **What left, and where it is now.** `references/examples-upgrade.md` now holds the whole run in order, around the three blocks it already had (the worked R1, the report template, the v17-canonical shapes, all unchanged):
  
  - `0 · Preflight` (`#0--preflight`): the three sources of the FROM major, the `.upgrade/` workspace, the commands that re-install the skills.
  - `1 · Mechanical layer` (`#1--mechanical-layer`): what a run does and prints, stored rows, data gates.
  - `2 · Semantic residue` (`#2--semantic-residue`): where the prescriptions ship and how to harvest them, the residue classes, what each decide-or-ask condition looks like, the R2 and R3 searches.
  - `3 · Acceptance` (`#3--acceptance`): typed, parse-gated, validate, the reverse check (`#reverse-check`) with its three outcomes, the stored-row assertion.
  - `Failure modes` (`#failure-modes`) and the `--json` error codes.
  - Anchors that no longer exist in `SKILL.md`: `#-the-boundary--read-this-before-the-first-command` (now `#-the-boundary`), `#0--preflight`, `#establish-the-from-major--do-not-guess-it`, `#make-the-work-reviewable-before-you-change-anything`, `#re-install-the-skills-from-the-moved-catalog`, `#1--mechanical-layer--invoke-the-chain`, `#what-os-migrate-meta-actually-does`, `#-the-one-fact-that-surprises-every-operator`, `#stored-rows-rehydration-replays-what-the-release-carries`, `#data-migrations-are-not-metadata-migrations`, `#2--semantic-residue--the-part-that-is-yours` and its `2.1` to `2.6` sections, `#3--acceptance--what-upgraded-means` and its `3.1` to `3.6` sections, `#reverse-check`, `#failure-modes`. `#quickstart`, `#decide-alone-or-ask` and `#cross-skill-routing` still do.
  
  **Not carried over, because something else already says it.** The list of `os migrate meta` forms (`os migrate meta --help` prints the same forms and describes every flag; the Quickstart keeps the ones a run needs), and two `Failure modes` rows. "Reports changes, but the files are unchanged": its symptom and cause are trap 1, and its fix (pass `--write`, or port the printed edits by hand, then replay) is kept as that trap's last sentence. "Findings that have nothing to do with retired keys" restated first check 2, the control.
- 6ec3a73: docs(skills): the sections served to MCP clients show their examples as JSON, and a check pins their headings
  
  Clause-②: no
  Metadata-protocol: none
  
  A client that builds through MCP writes JSON, and the sections of `objectstack-data`, `objectstack-ui` and `objectstack-automation` that the hosted MCP door serves showed their examples in TypeScript. Those sections now give each example as JSON, with one line on how a TypeScript project wraps the same literal:
  
  - `objectstack-data`: the object in Object Definition, the `state_machine` rule in State Machine Validation, and the `summary` field and the permission set in Roll-up Summaries. Field Type Selection names the `{ dialect: 'cel', source }` envelope beside the TypeScript tag.
  - `objectstack-ui`: the write-button action in Actions.
  - `objectstack-automation`: the `notify` node (its key notes are a list under the block), the `script` and `update_record` pair in Valid-but-silently-wrong, the whole approval flow in Approvals (Flow Nodes), and the start node and window filter of the time-relative trigger, beside its TypeScript flow.
  
  The other served sections are prose and tables and read the same to both kinds of client; three of them drop a TypeScript-only phrase.
  
  Every JSON block in a served section is parsed and validated against the spec schema for its kind in CI, and a renamed, removed or duplicated heading of a served section now fails there.
- 693e921: feat(skills): objectstack-mcp-build, the order of work for a client that builds through the MCP draft door
  
  Clause-②: no
  Metadata-protocol: none
  
  The skills catalog gains `objectstack-mcp-build`, a short process skill for a client that builds or changes an app's metadata through an environment's MCP draft door, with no project files. It gives the order of work: read what exists (`list_metadata_items`, `get_metadata_item`, and `describe_object` where the connection lists it), load the domain skill for the type, save with `save_metadata_draft`, read the publish verdict in the reply and repair the item until no refusal is left, then report the drafts and give a person the Studio review routes the reply names. The door has no publish tool, so the skill tells the client never to say a draft is live.
  
  It restates no shape and no tool argument: the domain skills (`objectstack-data`, `objectstack-ui`, `objectstack-automation` and the others) stay the one copy of each type's keys and traps, for a project author and an MCP client alike.
  
  A project that already syncs its skills gets the new one on its next `npx skills@1.7.2 experimental_sync --agent <runtime> --copy -y` after bumping `@objectstack/skills`.
- f1bf850: docs(skills): the seeds reference drops the retired seed modes `insert` / `replace`, names `locale`, `fallback` and `dependsOn`, and stops teaching array order as load order
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data`'s `references/seeds.md` no longer lists `insert` or `replace` as import modes: both are refused, and a dataset with no single natural key keeps the default mode with a composite `externalId` (a junction table's `['team', 'project']`), or `'id'` when the records carry their own ids. `objectstack-platform`'s Seed Data passage lists only `ignore`, `upsert` and `update`.
  
  The seeds field table now names `locale` (the BCP-47 tags a dataset loads for), `fallback` (`true` on one locale-scoped set per object, which also loads for a resolved locale no set of that object lists) and `dependsOn`.
  
  The relationship section says lookups order the load and the exported array's order only breaks ties; a lifecycle hook that reads a seeded object no lookup links to declares `dependsOn` with object names, and a name that is the dataset's own object, is not seeded by the same load, or closes a cycle refuses the whole load with nothing written. Two eval cases cover the composite-key conversion and `fallback`.
  
  `seeds.md` pays first by deleting restatement in the same file (three best-practice rows, the `upsert` re-assert clause, "no other mode updates a matched row", "Natural keys remain the portable default"); its token ceiling moves +13, the measured remainder. `objectstack-platform/SKILL.md` re-locks 15 tokens lower.
- 9c29d73: docs(skills, spec): the ui and i18n skills teach an action's `refusals` catalogue and its translation keys; `action.zod.ts` gains a module description
  
  Clause-②: no — skill teaching text, evals and two comment-only edits in packages/spec; no schema, export or accept set moves
  Metadata-protocol: none — no metadata key is touched
  
  objectstack-ui's `rules/actions.md` gains a short section, "Refusing by code (`refusals`)": a `type: 'script'` action with a `js` body declares the refusals it may throw and throws the code instead of a sentence, the catalogue, the throws and the checks are the ones a hook has (taught in objectstack-data's `references/data-hooks.md` § Declared refusals), the sentence is answered as `userMessage` and translated at `objects.<object>._actions.<action>.refusals.<CODE>.message`, and an authored `errorMessage` replaces it in the console's failure toast. The file's Add Line example now declares `refusals: { PRODUCT_NOT_FOUND: … }` and throws `{ code: 'PRODUCT_NOT_FOUND' }` where it threw `new Error('Product not found.')`.
  
  objectstack-i18n's SKILL.md lists the keys in the object key table — `_actions.{action_name}.refusals.{CODE}` holds `message` and `reasons.{reason}.message`, the same under `globalActions.{action_name}`, and a key for a code or reason the action does not declare is `translation-target-unknown` — and the server-composed text section names an action's refusal beside a hook's. Each skill's eval file gains one case that grades the rule.
  
  `@objectstack/spec`: comments only. `src/ui/action.zod.ts` opens with a module doc block, so the generated reference page and the two skill reference indexes describe the module ("Action protocol schemas — `ActionSchema`, the `action` metadata type, and the parts it is built from.") where they listed its first five exports, and the jsdoc above `actionRefusalsWithoutSandboxedBody` names the third case as the function judges it: a `script` action with no `body`.
- f54fc93: docs(skills): the `objectstack-ask` skill follows `list_datasets` `nextStep` and cites `query_dataset` `sourceLine` as given, before `provenance`
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it, now tell a connected client two things. Under the step 2 decision table: when the `list_datasets` answer has `nextStep`, follow its `decision` and `note`. In step 3's citation bullet: cite the `query_dataset` answer's `sourceLine` as given, and build the source from `provenance` only when the answer has no `sourceLine`. Both members are answered by servers whose dataset tools fill them; a server that does not answer them leaves the skill's existing steps in force, with the `provenance` citation as before. When a `nextStep` note says to answer one measure and to ask about a word that has only candidates, the skill says to do both and to use none of that word's candidates until the user answers; the question-alone rule (no tool call until the user answers) covers a reply that only asks.
  
  Two sentences that restated another line of the same skill are removed: the fallback row's "and say in the answer that no governed metric was used" (step 4 opens every fallback answer with that line) and "no figure" in the paragraph under the table (its next sentence says the same). The `candidates` row also drops "one or several", which its own right cell states. `packages/mcp/src/ask-skill.generated.ts` is regenerated from the skill; no code path changes.
- 81c0947: docs(skills): the i18n and ui skills teach the `mappings` translation group, an action's `texts` and where hook and action texts sit in a bundle; the stale label-serving caveat is gone
  
  Clause-②: no
  Metadata-protocol: none
  
  - `objectstack-i18n`: the top-level group list names `mappings` (`mappings.{mapping}.label`, an import mapping's label by its `name`). The paragraph on keys picked in the organization's language now covers the sentences a hook or a `script` action declares in `texts` and writes through `ctx.text`: `hooks.{hook}.texts.{key}.message` and `_actions.{action_name}.texts.{key}.message`, also under `globalActions`.
  - `objectstack-i18n`: the caveat that label serving reads inline text as `defaultLocale` text is removed, because serving honours `i18n.sourceLocale`. What is still true stays: validation and refusal messages read labels through `t()`, which falls back to `fallbackLocale`, else `defaultLocale`, so an English-source app with a zh-CN default still declares `fallbackLocale: 'en'`.
  - `objectstack-ui` `rules/actions.md`: a `script` action declares a sentence it writes into a record under `texts` and asks for it with `ctx.text`. The rule covers the organization's language, the `texts.<key>.message` key beside the refusals key, a missing translation, an unreadable Localization setting and an undeclared key. Two sentences that restated the example below them are shorter.
  - `objectstack-i18n` pays for its new text in the same file. It drops a sentence that restated the option-key paragraph, two flags from the `extract --help` list that are taught in place, two partial copies of the group list, and the empty "Translate" step.
  - Evals: the i18n set gains a `mappings` case and a hook-texts bundle-key case, and case 11 states the remaining `t()` reason for `fallbackLocale: 'en'`. The ui set gains an action `texts` case.
- e4bfa33: docs(skills): the hooks skill says when `ctx.api.transaction` joins an outer unit, that its transaction is one datasource, and teaches hook `texts` with `ctx.text`
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `references/data-hooks.md`:
  
  - The `api.transaction` capability row no longer says only "commit on return, rollback on throw". It now says the callback runs in one transaction on the default datasource, and that a write in it to an object on any other datasource is refused before it runs (`400 ERR_CROSS_DATASOURCE_TRANSACTION_WRITE`). Inside a unit that is already open (the one the hook's write runs in, or a caller's) it joins that unit: its return is no commit and its throw no rollback, so a throw the body catches keeps the callback's writes, and the outer unit commits or rolls back all of it.
  - A new "Declared texts (`texts`)" block beside "Declared refusals" teaches a hook's `texts` and `ctx.text(key, params?)`: the sentence is written in the organization's language, translated first and then filled, a missing translation never fails the hook, an unreadable Localization setting rejects, and only declared keys are answered. The sandbox `ctx` table gains a `ctx.text` row that points to it. It names the translation key, `hooks.HOOK.texts.KEY.message`, and leaves the bundle to objectstack-i18n.
  - Ten restatements in the same file were removed to pay for the new text.
  
  `evals/hooks-security-seeds-datasources.json` gains two cases, one on the joined transaction and the default-datasource rule, one on `texts` with `ctx.text`.
- 7c8d689: docs(skills): `objectstack-data`'s seeds reference says seed rows obey the object's validation rules (all but `state_machine`) as they load: a rule reading a parent roll-up sees the total earlier rows left, a seeded roll-up value is stored as written, and `os verify`, not `os validate`, fails on a dropped row. One eval case covers it; the file pays in deleted restatement and its token ceiling does not move.
  
  Clause-②: no
  Metadata-protocol: none
- 2c93001: Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data`'s hook reference (`references/data-hooks.md`) now says that `input` and `ctx` are already bound in an action body's `(async (input, ctx) => { … })` wrapper, shows the refused redeclaration (`const input = ctx.input || {};`, `let ctx`) with its rule id `action-body-does-not-compile`, and links the hook-body compile paragraph for the commands, the `422 INVALID_METADATA` save and the fix. That paragraph's suggested local is now `const data = …`, a name no wrapper binds. The file stays inside its token ceiling by dropping two restatements.
- e25207d: fix(service-analytics): `list_datasets` no longer tells a client outright to ask "which number" when a word that falls back stands beside a grouping word
  
  Clause-②: no
  Metadata-protocol: none
  
  A question such as "How many sales orders are in each status?" names its number. When no dataset measure answers to "sales orders" and none is offered as a candidate, the labelled fallback to the object query tools computes it. Until now the `nextStep` note of such an answer said two things at once whenever the grouping word equalled a dimension, or was near one: answer with the object query tools, and "A grouping alone is no answer: ask the user which number they mean." A client told both asked, and computed nothing.
  
  - **`list_datasets` `nextStep.note`** (`@objectstack/service-analytics`): the "which number is meant" sentence is written only when every word sent is a grouping (it equals a dimension, or has only dimensions among its candidates). With an unknown word beside it, the note carries that word's labelled fallback, then one closing sentence that leaves the question to the case only the client can see: "Only when the question has no word for a thing measured, ask the user which number they mean instead." (the unknown word may be a filter value, as in "break it down by stage for the west region"; the server sees words, not which of them names the number). `decision`, `terms`, `matches` and `candidates` are what they were. Unchanged: a word that equals several measures, and a word with a measure among its candidates (one candidate included), are still asked about and never selected.
  - **`list_datasets` description**: the sentence "A dimension match alone picks a grouping, not a number: a measure must still match." now reads "A dimension match picks a grouping, not a number: when the question has no word for a thing measured, ask which number is meant; beside a word for a thing measured that falls back, ask nothing and take the fallback."
  - **`objectstack-ask` skill, step 2** (`@objectstack/skills`, and the copy `GET /mcp/skill` serves from `@objectstack/mcp`): the row "Only a dimension matches" becomes "No word for a thing measured, only grouping or filter words", and the fallback row says the fallback is taken without asking, whatever a grouping word or another word matched. The sentence under the table that said the same about another word's matches is cut, since the row now holds it.
  - **`objectstack-ask` skill, step 1**: a term keeps its counting head ("number of deals", not "deals"), so a phrase the dataset's owner declared as a synonym is sent whole and can equal its one measure.
  - Four eval cases (21 to 24) cover the fallback beside a grouping candidate, the fallback beside a dimension match, the whole counting phrase, and a question with a grouping and a filter value but no word for a thing measured, which is asked which number is meant.
  
  The skill file is 2 bytes shorter than before (1875 tokens by the catalog's count, before and after).
- 8c18a36: test(skills): the `objectstack-ask` eval cases cover a matched measure beside a grouping word that names nothing
  
  Clause-②: no
  Metadata-protocol: none
  
  Two changes to the eval fixtures of the `objectstack-ask` skill (`evals/metric-selection-fallback.json`, which ships inside the catalog and is inert in a consumer install); the skill text and the page at `GET /mcp/skill` are unchanged.
  
  - A new case, 20: the word for the thing measured equals one measure, and the grouping word matches nothing in any dataset and has no candidates. The expected answer computes the measure through `query_dataset` and cites its source, takes the breakdown by that grouping from the object tools (`describe_object`, then `aggregate_records`) under the line saying it is not from a governed metric (非指标口径), and asks the user nothing about the word. This is ADR-0149 D3 rule 2 for the measure and rule 4 for the word, as `list_datasets`' `nextStep.note` already writes it; the skill already says to follow that note and to go to step 4 for a word with no match and no candidates, so no rule and no skill sentence is added.
  - Case 19 (a reply to an ask-back that names another word) now also forbids the `list_objects(` call spelling, so an answer that starts the object-query fallback at its first call no longer passes by mentioning `list_datasets`.
- 1f03dc5: fix(ask): an AI client sends the user's whole phrase to `list_datasets`, and re-sends a word it cut or reworded instead of asking the user about it
  
  Clause-②: no
  Metadata-protocol: none
  
  An AI client answering a business question through the governed datasets often sent a shortened word ("claims" for "number of claims", "amount" for "claimed amount"). The server offers such a word only possible readings, never a match, so the client asked the user which number they meant on a question that already named it.
  
  - `list_datasets`' `nextStep.note`, in all four languages, now says before the question: a word the client cut out of a longer phrase of the question, or reworded, is not asked about; the client calls `list_datasets` once more with that phrase as the user wrote it, never the whole question, and asks only when the word is the user's own. The answer to that second call is followed like any other: a phrase that matches nothing and has no candidate takes the labelled fallback to the object tools. `matches`, `candidates`, `decision` and `terms` do not change, and a measure candidate for the user's own word is still asked about, never selected.
  - `list_datasets`' description and the MCP `initialize` selection rule say the same, and ask for the question's business phrases whole, as the user wrote them.
  - The `objectstack-ask` skill (and `GET /mcp/skill`, generated from it) asks for one term per thing, its whole noun phrase without the verbs and question words around it, with one worked example.
- d6ce9ba: docs(skills): the `objectstack-ask` skill says what the client does after the user answers an ask-back
  
  Clause-②: no
  Metadata-protocol: none
  
  Step 2 of the `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it, told a connected client to ask which reading the user meant and stopped there. It now carries the turn after the answer: an option is used only once the user picks it, and is then computed by its exact name as step 3 says (`query_dataset`, with the source cited from the tool's answer); a reply that names another word ("no, I mean ARR") starts at step 1, a new `list_datasets` lookup with that word, before anything else; a user who only picks none of the options gets step 4, the object-query fallback with its label. This is ADR-0149 D3 rule 1, rule 2 and rule 4 applied to the user's reply; no rule is added. The another-word case is also part of the ask-skill iteration loop (Part of #34996, item a of its third round).
  
  Four restatements are cut from the same file, each keeping its other home, so the skill does not grow: "and in the user's language" in step 1 (beside "Do not translate or reword a term"), "a fragment's matches are not the user's" in the same bullet (beside "a match on a word you supplied is your reading, not the user's"), the "by stage" example and "You still need a measure match" in the grouping row of step 2, and "use none of that word's candidates until the user answers" under the step 2 table, which the new sentence now states for every option. `packages/mcp/src/ask-skill.generated.ts` is regenerated from the skill; no code path changes.
- 475ae46: docs(skills): objectstack-ai teaches that an AI-gated action guards its own door only, and pairs an irreversible transition with a lock on the field it changes; the tool-name ladder names its fourth source and the MCP prompts paragraph names `mcpPrompt`
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-ai's Common Pitfalls gains "Gating the action, not the state". `ai.requiresConfirmation` guards the action's door, and an agent can still write the same field with `update_record` or any data write. An irreversible transition is a gated `script` action, whose body writes elevated, over a field a non-system write cannot set. `readonly: true` binds every non-system caller (the value is stripped); a field permission without `editable` (refused `403`) binds only a caller no held set grants it, and Modify All grants it. The body skips the caller's edit right, so the action declares who may run it in `requiredPermissions`. A declarative `operation: 'update'` action and a `flow` action under `runAs: 'user'` write as the caller, so the lock stops them too. `readonlyWhen` and a `state_machine` rule bind the elevated body as well, so neither is the door; a `state_machine` dead-end still makes the reached state final for every writer. objectstack-automation's `references/state-machines-and-approvals.md` points to it.
  
  The resolution ladder for `skill.tools[]` names four sources: the fourth is `MCP_FILE_TOOL_NAMES`, the MCP door's file tools, resolved only for a skill MCP can offer (`mcpPrompt` not `false`).
  
  The paragraph on which skills MCP offers as prompts names `mcpPrompt`: `false` keeps a skill for the in-product agents only, never offered over MCP on any connection whatever its binding, and the stdio transport withholds it too; absent or `true` keeps the binding rule.
- 60ed6bd: docs(skills): sixteen eval cases forbid the wrong code spelling, not a mention of its name
  
  Clause-②: no
  Metadata-protocol: none
  
  A `must_not_contain` entry is matched as a literal substring, so a bare identifier also fails a correct answer that names it as the thing to avoid: `objectstack-ui` `analytics-inline-vs-dataset` case 5 failed an answer saying an ad-hoc react-page chart "doesn't need a `defineDataset`". Sixteen cases whose bundle or reference answer states such a negative now forbid the spelling a wrong answer writes: a call with its paren (`defineDataset(` in that case and `objectstack-data` `hooks-security-seeds-datasources` 4, `definePage(` in `record-page` 2, `getAppBundle(` / `loadAppBundle(` in `objectstack-i18n` `bundles-locales-coverage` 4), a key with its colon or dot (`categoryField:` in `analytics-inline-vs-dataset` 1; `sourceView:`, `disabledMessage:` / `disabledTooltip:` in `views-apps-actions-pages` 5 and 9; `readonlyWhen:`, `assigned_to:` in the data file's 5 and 8; `subDays:` in `objectstack-query` `filters-pagination-search` 6; `permissionSets:` / `permissionSets.` in the i18n file's 6; `pageName:` / `viewName:`, bare and JSON-quoted, in `objectui` `app-composition` 2 and 4) and a quoted literal (`type: 'record_detail'` in the views file's 4; `'admin_full_access'` and a quote-opened `@objectstack/adapter-` in `objectstack-platform` `config-plugins-ops` 7 and 4). Each of the sixteen has a new case hash, so `skill-evals --regrade` sets it apart from a round recorded before this change: compare it across rounds only after a re-run. No prompt, reference answer, `must_contain` entry or skill text changes.
- 09ba0c7: docs(skills): the `objectstack-ask` skill and the `list_datasets` output schema ask back only about a word with a measure among its `candidates`
  
  Clause-②: no
  Metadata-protocol: none
  
  The `list_datasets` tool description and the MCP `initialize` selection rule already scope the ask-back: "A word whose candidates are all dimensions is at most a possible grouping: never ask about it, and it never stops a matched measure." Two texts a connected client also reads still said to ask about every word with candidates. The skill now carries the same sentence, and the schema description states the same scope in its own words.
  
  - The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it. Step 2's `candidates` row is now two rows. A word with a measure among its `candidates` is asked about the same way as a word that matches several measures; with one candidate, the client asks whether it is the one meant. A word whose `candidates` are all dimensions is at most a possible grouping: the client never asks about it, and it never stops a matched measure. So 「按行业看销售额」, where 销售额 matches a measure and 「按行业」 is only near a 行业 dimension, is computed and grouped with no question back.
  - `@objectstack/spec`: the description of `ListDatasetsOutputSchema.candidates`, which `list_datasets` serves in its `outputSchema`. It said every candidate is offered for a clarifying question. It now says the clarifying question is for a term with a measure among its candidates, and that a term whose candidates are all dimensions is offered them as a possible grouping, not for a question, and does not stop a matched measure. It states what the candidates are offered for and does not carry the sentence above: the instruction stays in the tool description and the skill. The doc comment of `DatasetTermCandidateSchema` says the same. No shape changes: `candidates` holds the same entries in the same order.
  
  The new skill row is paid for inside the same file, by removing text that restated another line of it: the `candidates` row's own listing instruction and "Do not pick one." (the row above states both, and the row now says "Ask the same way"), "A word matches nothing, and" in its left cell (step 1 says a word that matched nothing may have `candidates`), and "on the answer" in that step 1 bullet. `packages/mcp/src/ask-skill.generated.ts` is regenerated from the skill and `content/docs/references/ai/dataset-tools.mdx` from the spec; no code path changes.
- 1134519: docs(skills): the hierarchy-scope row and the `os verify` row name the capability advisory, the `plugins[]` wiring check and `os verify --json`'s `capabilities`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data`'s access-depth section now says the hierarchy-relative scopes need the `@objectstack/security-enterprise` plugin in `plugins[]`, not only installed, and that the CLI only advises on a missing or unwired plugin: `os validate` warns, and `os verify --json` lists it in `capabilities`. The same sentence now says the stack, not the grant, declares `requires: ['hierarchy-security']`.
  
  `objectstack-project`'s `os verify` row now says that `os validate`'s capability findings are advisory there, carried on `--json` as `capabilities`.
  
  Both files pay for the new text by deleting restatement in the same file: a duplicate link to the security rules that the quick reference already gives, the code comment in the related-title search example, which restated the sentence above it, "so the app never hand-writes it" above the check table (the paragraph under it says so), and "Nothing in its row is checked until someone runs it", which restated the clause before it. Neither file's token ceiling moves.
- 9e4eabb: docs(skills): the `objectstack-ui` routing table sends a refused action's message to its rule
  
  Clause-②: no
  Metadata-protocol: none
  
  The Actions row of the `objectstack-ui` routing table now names `refusals` in the words of the rule's heading, "refusing by code (`refusals`)", so an agent looking for how an action refuses with a declared code and a translated message opens `rules/actions.md`. First checks 3 loses a clause that restated First checks 1.
- abb40ae: docs(skills): the `objectstack-ask` skill reads `withheldFields`, asks `aggregate_records` for a top or bottom N, and answers "how many" from `totalGroups`
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it, now tell a connected client three things. In step 4: a `query_records` or `get_record` answer whose `withheldFields` names a field means the field exists but is hidden from the caller, so the client says it is not visible, never that it is empty; and a top or bottom N is asked of `aggregate_records` with `orderBy` (an aggregation alias or a group key) and `limit: N`, so the database ranks and cuts the groups. In step 6, one bullet covers `truncated: true`: more rows or groups existed than came back, so the client says the result is partial, and cites `totalGroups` (answered by `query_dataset` and `aggregate_records`) as how many groups existed before the cut; a `query_dataset` answer without `totalGroups` has an unknown total, never `rowCount`. A capped `query_records` page keeps stating its own `total`, which the bullet leaves alone.
  
  The two per-tool `truncated` sentences that bullet replaces are removed from steps 3 and 4. `packages/mcp/src/ask-skill.generated.ts` is regenerated from the skill; no code path changes.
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
- cf2e321: docs(skills): the data and automation skills name the publish-time findings in place of their trap warnings; the i18n skill drops the `fallbackLocale` workaround for refusal labels; the ai skill names `MCP_DOOR_TOOL_NAMES` as the fourth tool source
  
  Clause-②: no
  Metadata-protocol: none
  
  **objectstack-data.** A `state_machine` rule that runs on insert declares `initialStates`, or publish refuses it (`state-machine-no-initial-states`); an update-only machine (`events: ['update']`) needs none, since the engine reads them only on insert. `SKILL.md`, `rules/validation.md` and eval 11 say so. The yes/no-flag bullet no longer says "never `required`": on a boolean `required` refuses only `null`, an unchecked box is a value, so it never means "must be checked". A box that must be checked (terms, consent) is a `validations[]` `script` rule, and the bullet carries one. Eval 10 follows, and no longer fails an answer that keeps `required: true`.
  
  **objectstack-automation.** `SKILL.md`: a node `type` no executor runs is refused when the flow is published to a running server (`flow-node-type-no-executor`); an `http` node with no positive `timeoutMs` has no timeout and raises the warning `flow-http-timeout-missing`. `references/state-machines-and-approvals.md`: `initialStates` is no longer described as optional with a legacy opt-out, and names the same refusal and the same update-only exception; an approval's downstream nodes hang off out-edges labelled exactly `approve` and `reject`, and with one missing or respelled publish refuses the flow (`flow-approval-decision-unrouted`).
  
  **objectstack-ui.** `rules/actions.md`: a standalone action that declares `locations` and no `objectName` is refused at validate and at publish (`action-no-object-binding`); the fix is `objectName`, or `locations: []` for a headless action. Paid in the same file: three parentheticals of the locations table and some wording of the same paragraph.
  
  **objectstack-i18n.** Validation, delete-restriction and permission-denial messages name fields and objects in the request's language, as label serving does: a request in `sourceLocale` reads the inline label. The sentence telling an English-authored, Chinese-default app to add `fallbackLocale: 'en'` for that is gone from `SKILL.md` and from eval 11; `fallbackLocale` stays documented as the fallback for a missing translation.
  
  **objectstack-ai.** Source 4 of the `skill.tools[]` resolution ladder is `MCP_DOOR_TOOL_NAMES`, every tool the MCP door registers (the `MCP_FILE_TOOL_NAMES` file pair included), resolved only for a skill MCP can offer (`mcpPrompt` not `false`). On a `mcpPrompt: false` skill a name only the door serves still warns, with its own hint.
  
  Paid in place, no token ceiling moves. Cut to pay: in `rules/validation.md` the state-machine example loses three states and its default `severity`; in `references/state-machines-and-approvals.md` three asides (automation being AI-generated, a multi-step review reading as one diagram, a back-edge re-entering its node); in objectstack-automation `SKILL.md` a few words of seven node-table rows; in objectstack-data `SKILL.md` two example state names and a few words of the same bullets.
- 084f606: docs(skills): the objectstack-ui router names action files by the suffix the platform writes
  
  Clause-②: no
  Metadata-protocol: none
  
  The Actions row of the `objectstack-ui` routing table pointed at `src/actions/*.actions.ts`. The metadata type registry declares `**/*.action.ts` for actions and `os generate action` writes `src/actions/NAME.action.ts`, so an agent reading a project's actions by that glob missed every generated file. The row now names `src/actions/*.action.ts` first and `*.actions.ts` second: a project loads its actions through the barrel its `objectstack.config.ts` imports, so a plural file the barrel names loads as well.
  
  Trap 3 keeps its pointer to the Dashboards rule and drops the list of widgets, datasets and charts after it, which the routing table already sends to that rule.
- bc75bcd: docs(skills): `objectstack-platform` says which declared capabilities fail the boot and which only warn
  
  Clause-②: no
  Metadata-protocol: none
  
  The "Declaring is a demand" rule taught that any capability an app declares in `requires` with its provider package absent is a hard boot error. `os serve` does that for the tokens of the provider table and for `ai` / `ai-studio`. A declared enterprise or cloud token (`hierarchy-security`, `ai-seat`, `governance`, `audit-compliance`, `access-policy-console`) with no provider only prints a warning and the boot goes on; for `hierarchy-security` the hierarchy-relative scopes then fall back to owner-only. The rule now says so, so an agent no longer reads a clean boot as proof that those scopes are enforced, nor tells a user the app will refuse to start when it starts with narrower visibility.
  
  Two restatements in the same file were cut to pay for the sentence.
- bbe3ced: docs(skills): `objectstack-data` states the bounds of a hook transaction, and the measured MongoDB and PostgreSQL rule
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/references/data-hooks.md`, the `api.transaction` row: `ctx.api.transaction` goes one level per body (a nested call is refused, "nested ctx.api.transaction is not supported"); inside an open unit it joins it, including a unit an action body opened with its own `ctx.api.transaction`, and the hooks of a write made inside that unit run in it and join it too; a write to another datasource is refused except an append-only ledger (`lifecycle.class` `audit` / `telemetry` / `event`), written outside the unit; on PostgreSQL and a MongoDB replica set a failed statement aborts the whole unit even when caught; a driver with no transactions runs the callback with none and no warning.
  
  The `before*` Transaction cell drops "MongoDB needs a replica set (read in code, not measured)" for the measured rule: a standalone MongoDB refuses every write of such a transaction (`501 NOT_IMPLEMENTED`) and a single-node replica set is enough; on PostgreSQL and a MongoDB replica set a failed `ctx.api` statement refuses the outer write even when caught, logged or retried (`25P02` / `251`), while SQLite lets it through. Two eval cases in `skills/objectstack-data/evals/hooks-security-seeds-datasources.json` expect the same.
  
  Nothing an author can write changes. The page stays at its token ceiling (10120): the added sentences are paid by cutting restating code comments and labels in the same file.
- 0ca5218: docs(skills): a generated platform catalog, and `objectstack-project` asks "does the platform ship it?" before any new object, field or flow
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-project` gains `references/platform-catalog.md`, generated from `@objectstack/spec`: the platform objects an app would otherwise build (users, attachments, comments, the audit trail, notifications, mail, exchange rates, imports, approvals, sharing, queues, webhooks, settings), each with what it replaces and how the app reaches it; the three value domains and the field names that should declare them; every `requires` capability switch with what it mounts; the master data that stays with each app; and a short Planned section whose rows are marked not available and link to their contract.
  
  Its §0 asks a third question: check the catalog before adding an object, a field or a flow; use what the platform ships; when it is absent and a second app would copy it, file a platform card and build the app's own meanwhile, marked `// PLATFORM-CANDIDATE: <link>`. §5's bump sweep now retires those markers beside the `PLATFORM-GAP` tests. A defect (§3) is still never worked around; the new question is about a missing capability.
  
  `objectstack-data`'s currency paragraph now teaches `valueDomain` for a time zone (`iana_time_zone`) and a country (`iso_3166_alpha2`) beside the currency code.
  
  Six new eval cases (an attachments table, a business-hours calendar, a change-history table, a free-text unit, a country and time zone, an exchange-rate table) expect the platform object, the value domain, or a platform card with the marker.
- 3d6dea2: feat(formula): `addWorkingDays()`, `workingDaysBetween()` and `addWorkingHours()` count with the organization's working calendar (ADR-0157 D4)
  
  Clause-②: yes (widening)
  Metadata-protocol: added — a formula field's or a stored field's `expression` may now call `addWorkingDays(...)`, `workingDaysBetween(...)` and `addWorkingHours(...)`
  Skills-docs: updated here — skills/objectstack-formula/SKILL.md teaches the three functions and eval 8 of skills/objectstack-project/evals/project-process.json exercises them (the card's order names both)
  
  Not released alone: it ships in the same release as the working calendar service and objects (#35355) and the approval escalation's working-time clock (#35357), ADR-0157 D4.
  
  - **Three formula functions** (`@objectstack/formula`). `addWorkingDays(day, n[, code])` answers the calendar day `n` working days after `day` (before it, for a negative `n`); `day` itself never counts and `0` answers `day`. `workingDaysBetween(start, end[, code])` counts the working days after `start` up to and including `end`, negative when `end` is earlier, and is the inverse of `addWorkingDays`. `addWorkingHours(start, hours[, code])` answers the instant `hours` of working time after `start`, counted as elapsed time in the calendar's time zone (D11); a start outside working time begins at the next working period. All three step over the calendar's weekends and holidays and onto its make-up working days. Without `code` a call counts with the organization's default calendar; `code` names a calendar and is written as a quoted literal. They join the advertised standard library (`CEL_STDLIB_FUNCTIONS`).
  - **Where they count** (`@objectstack/objectql`). A `formula` field and a stored field's `expression` count with the record's own organization's calendars, which the engine loads through the calendar service before it evaluates them: only the calendars the expressions name, once per organization per read, from the service's cache. A formula field counts again on its next read after a calendar edit; a stored due time keeps the value of its last write.
  - **When the calendar cannot answer** (D8). With no default calendar in the organization, a code the organization has no calendar for, or a count that reaches past the span the calendar is maintained for, the formula reads `null` and the server logs one line naming the object, the field and the reason. A stored field's `expression` stores blank and the write goes through; the blank stays until that record's next write, and a write made while the calendar refuses blanks a value that was valid before. Nothing counts on the weekly pattern or the wall clock instead.
  - **No calendar arithmetic as a filter.** A query filter, a sharing rule's condition and every filter compiled from CEL refuse the three functions with a message that prescribes the stored due-time field (D6).
  - **Build refusals** (`@objectstack/lint`). `os build` / `os validate` refuse the three functions at every expression site but a formula field's and a stored field's `expression` (validation rules, visibility, action conditions, flow conditions and values, sharing rules, a field's expression `defaultValue` and a seed value), and refuse a calendar code that is not a quoted literal, with a branch between literal calls as the way to pick a calendar per record.
  - **Forms** (`@object-ui/core`). A form does not compute a formula that calls one of the three: its calendar is loaded for the server's read, never handed to the form, so the field is unservable there as on the server's write-path check.
  - **Teaching** (`@objectstack/skills`). objectstack-formula documents the three functions; the platform catalog moves working-day formulas from Planned into what the platform ships; the project-process eval for business-hours SLAs now expects the functions.
- d1ebe86: docs(skills): the dashboards rule says a drill on a relationship-path dimension offers no "Open in list" link today
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-ui's `rules/dashboards.md`, Drilldown: the **Escape hatch — "Open in list →"** bullet said the drill drawer's header always links to the object's full list page. It now adds the exception: today a dimension whose field is a relationship path (`account.industry`) drills into the drawer only, with no link. The drawer still lists the records and a row still opens its record. The list page's `filter[...]` URL has no spelling for a condition on a related record, so the console offers no list destination for that drill instead of a wider list.
  
  The Reports paragraph of the same section loses its closing clause ("peek the records, click a row to open one, or "Open in list →" for the full list page"). It restated the three bullets above it and repeated the same promise; the paragraph still says reports drill the same way through the identical drawer. Removing it pays for the new sentence: the file is 2 bytes smaller.
  
  `content/docs/ui/dashboards.mdx` states the same exception in its Drill-down section and in the renderer note below it. No code path changes.
- 908d56c: docs(skills): the data, query and ui skills teach five landed refusals and behaviours
  
  Clause-②: no
  Metadata-protocol: none
  
  Five pieces of published skill text, one per landed behaviour the skills did not teach. Each comes with its own eval case.
  
  **The `{current_iso_week}` period key.** objectstack-query's `rules/filters.md`, section "Date Macros", now names the period key beside the date macros and the session tokens. `{current_iso_week}` (or `${current_iso_week}`) resolves to today's ISO week key, `YYYY-Www`, in the workspace time zone: Monday-start weeks, the ISO week-year at year edges. It is text, for a text field that stores week keys. A `date`, `datetime` or `time` field refuses it with `INVALID_FILTER` / 400, as it refuses the literal key; a date dashboard filter's `defaultValue` and `calendar.initialDate` refuse it too. On a date field write `{current_week_start}` / `{current_week_end}`. The section also names `resolveFilterPlaceholders()` as the client resolver for all three vocabularies and `isKnownFilterToken()` as the one spelling check. One eval case covers the text-field / date-field split.
  
  **A hook or job `js` body that does not compile is refused.** objectstack-data's `references/data-hooks.md`, "Sandbox restrictions":
  
  - A new bullet says a `js` source is compiled, without being run, inside the `(async (ctx) => { … })` wrapper the runtime runs it in, where `ctx` is already declared. `const ctx = ctx.input || {};` (or `let ctx`, one name declared twice, any syntax error) is `hook-body-does-not-compile`: an error from `os validate`, `os build`, `os lint` and a runtime hook save (`422 INVALID_METADATA`), naming the hook, the `SyntaxError` and its line. The fix is to use `ctx` as it is or rename the local (`const input = ctx.input || {};`). A job's `js` body runs in the same wrapper and is `job-body-does-not-compile` from the three commands. A regular-expression pattern the checking engine refuses is a warning: the runtime may accept it.
  - Six restatements in the same file were removed to pay for the new text; the file is four lines shorter and no larger in tokens than before.
  
  `evals/hooks-security-seeds-datasources.json` gains one case on the refusal and its fix.
  
  **A seed record with a blank key field is refused at load, and a saved seed naming an unknown object is refused 422.** objectstack-data's `references/seeds.md`:
  
  - "`externalId` selection" says every record carries a value for each `externalId` field (each field of a list, or `name` when the seed names none), and that a record leaving one blank (no value, `null` or `''`; whitespace is a value) is refused at load in every mode: the load result names the object, the record index, the field and the fix, and the other records still load. The `externalId` row of the field table points at it.
  - The note under the field table says a `seed` saved at runtime names its `object` itself, and that one resolving to nothing is refused with `422 INVALID_METADATA` at `object` ("which is not defined"). The fix is the object's full name (`crm_lead`, not `lead`) or creating the object first: a draft of it is enough for a draft seed, a live seed needs it published. The `object` row points at the note.
  - Three restatements in the same file were removed to pay for part of the new text: the `columns` row's shape literal, the one-row best-practices table (now a sentence) and the second telling of what a refused seed value leaves behind.
  
  `evals/hooks-security-seeds-datasources.json` gains one case on each refusal.
  
  **A `master_detail` child is a record-page body table by default.** The record page draws a `master_detail` child as a full-width body table whenever its FK declares no `relatedList`. The skills still tied that to `inlineEdit`. They now teach the rule the runtime applies.
  
  - objectstack-data's `rules/relationships.md`, "Detail-page related lists": a `master_detail` child is a body table by default and a `lookup` child is a panel. `inlineEdit` governs entry in the parent's form only. The `relatedList` list reads `'primary'` (the `master_detail` default), `true` (the `lookup` default) and `false`. The example no longer writes `inlineEdit` and `relatedList: 'primary'` on a `master_detail` field to get the table.
  - objectstack-ui's `rules/record-page.md`, step 2: the same defaults, the body table is drawn after the open field sections (it used to say after the first one), and "put the tasks first" is the parent's `relatedLists`. The example field drops its `relatedList: 'primary'`.
  - objectstack-ui's `evals/record-page.json`, case 1: the expected answer adds no placement flag to a `master_detail` field, and an answer that authors `inlineEdit` fails the case. `evals/README.md` follows.
  
  Both of those rules files are shorter than before, and neither one's token ceiling moves.
- a64c3b8: Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ui` actions rule: no bulk body receives `input.selectedIds`. A name in the list view's `bulkActions` runs the action once per ticked row, its body reading `ctx.recordId` (how the example now writes rows); only a `bulkActionDefs` entry with `operation: 'custom', execution: 'aggregate'` runs it once, the ids in `input._selectedIds`. Also: the new-tab example's `target` uses `${ctx.recordId}` on `record_header`.
- c4d6acc: Clause-②: yes — widening: one new read on the draft door behind the same `metadata:write` grant and `manage_metadata` check; no save, publish or existing read changes, so nothing accepted today is refused.
  Metadata-protocol: none
  
  feat(runtime): the MCP draft door answers a metadata type's contract
  
  - **`list_metadata_items` takes an optional `contract: true`.** The reply then also carries `contract`, read from the same entry `GET /meta/types` serves for the type. By default it is the lean form of the type's JSON Schema: the `required` keys, and for each top-level key its type, a short enum and a one-line description, where `drill` names the JSON Pointer of any key with nested structure, plus the type's `createSeed`. A client that cannot read files can now see which keys a type accepts and which it requires before its first save, also for a type that has no item in the environment yet. A type with no JSON Schema answers `schema: null` with the reason. The read is admitted as the list is: the `metadata:write` scope and the user's own `manage_metadata`, the type-level read admission, and the unknown-type refusal. Without the flag the reply is unchanged.
  - **`contractPath` drills into that schema.** With `contract: true`, a JSON Pointer such as `/properties/fields` answers the full schema at that pointer. `contractPath` without `contract: true` is refused with a validation error, and so is a pointer that does not resolve, with an error that names the pointer and the keys found there.
  - **No `contract` takes more than 24 KiB of the reply,** so the largest types (`object`, `view`, `page`) fit an MCP client's tool-result limit. A lean form still over that size drops its descriptions first and says `truncated: true`. A sub-schema over that size is answered in its lean form marked `truncated: true`, so the client can drill again.
  - **`objectstack-mcp-build` skill, step 3** names that read where it said to copy a published item of the same type: read the lean contract, drill into the key you write with `contractPath`, and let the save check you. The save is still the final check.
- 64927e5: docs(skills): weekly skills text sweep — six shipped passages now say what the platform does
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: this change is the skills text itself — `skills/objectstack-platform/references/operations.md`, `skills/objectstack-data/rules/field-types.md`, `skills/objectstack-data/rules/relationships.md`, `skills/objectstack-data/references/data-hooks.md`, `skills/objectstack-automation/references/state-machines-and-approvals.md`
  
  - `os deploy` exit 1 (operations): names the `429 RATE_LIMIT_EXCEEDED` install limit (wait the `Retry-After` seconds) and the `413` publish cap (default 16 MiB).
  - Formula fields (field-types): `returnType` lists `'percent'`, a fraction unless `max` is above 1.
  - Master-detail inline edit (relationships): the smart default picks `form` for one form-only field, two or more file / image / avatar fields, or more than 8 editable fields; a lone file or image stays in the grid.
  - Record lock read (state machines and approvals): answers `lockSource` (`'record'` or `'master'`) on a locked row.
  - Change Owner (relationships): `os validate` and lint refuse a `cascade` the dialog never offers.
  - Hook refusals (data-hooks): the 500-character `userMessage` cut and `details.refusals` hold on every host, not only `@objectstack/rest`.
  
  Nothing in the platform changes. Each file stays at its token ceiling; the additions are paid on the same page, by cutting restated text and asides and folding multi-line example objects to one line.
- 9a28a48: docs(skills): objectstack-automation's `references/state-machines-and-approvals.md` says a reject recorded through `ApprovalService.decide()` or `POST …/reject` always carries a non-blank `comment`, its reason, else `400 VALIDATION_ERROR`. Text only; the outputs paragraph gives up a restatement to pay for it.
  Clause-②: no
  Metadata-protocol: none
- 7ba22bb: Clause-②: no
  Metadata-protocol: none
  
  `objectstack-query`'s description no longer claims a records query or aggregation sent over MCP, and its "Not for" names `objectstack-ask` for a business question answered from the app's records (a number, ranking or governed metric). Query trigger case 3 now asks for an aggregation written in server code; `objectstack-ask` gains a negative trigger case for a metadata change asked over MCP.
- 4c50ec7: Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ui` skill teaches how an object's list opens a record after `navigation.mode` was deprecated there:
  
  - Record-page rule, step 5: on an object's list the record's name opens the full page and the hover icon beside it opens the drawer. `navigation.mode` is deprecated there: `drawer`, `page` and `new_window` change nothing, so the key is omitted; `none` still means rows open nothing (prefer `preventNavigation: true`); a page block's `navigation` still honours every value. The step no longer teaches `navigation: { mode: 'page' }` as the way to open the full page.
  - Step 6 no longer lists the Display menu's Open records choice or the drawer's full-width state among the reader's own choices: both were removed.
  - The navigation rule's Surface bullet states the same rule in place of "`page` only by declaration".
  - `SKILL.md` principle 5 says how a record opens from an object's list is not authored, in place of "one list-view key"; its Where-to-go row for the record page no longer reads "drawer or page".
  - Eval `record-page` case 2 ("open contracts as a full page, and beside the list") now expects nothing to be authored: it requires the answer to name the icon and forbids a `mode: 'page'` declaration. The case has a new hash, so `skill-evals --regrade` sets it apart from a round recorded before this change.
- f644321: Clause-②: no
  Metadata-protocol: none
  
  The skills teach where an object extension's additions go on the object it extends:
  
  - `objectstack-data` Object Extension Model: `place` puts the extension's own fields, groups and child lists after (or before) a named item of the target, where the target declares `fieldGroups` / `relatedLists`. Example: `place: [{ field: 'tax_id', group: 'basic', after: 'industry' }, { list: 'acme_contract', after: 'crm_opportunity' }]`; a group of the extension's own is `{ group: { key, label }, after }`.
  - `objectstack-ui` record-page rule: on a parent that declares `relatedLists`, a child list another package adds still shows, after the named lists or where that package's extension places it. The rule no longer says such a list is hidden until the parent names it.
  - Eval: a new `objectstack-data` case places an add-on package's field after Industry in the account's Basic group and its child list after the Opportunities tab.
- 337f435: Clause-②: no
  Metadata-protocol: none
  
  The record-page skills teach the parent-declared record page:
  
  - `objectstack-ui` record-page rule: the parent's `relatedLists` is the tab list. Without it nothing changes; declared, only the named lists show, in order, with the attachments, approvals and activity tabs named by object (`sys_attachment`, `sys_approval_request`, `sys_activity`), and an entry `{ list, label, columns }` titles one list. "Put the tasks tab first" lists every tab to keep, tasks first, because a list naming only the task hides the rest. A child list another package adds still shows, after the named lists or where that package's extension places it.
  - The same rule's step 1 no longer teaches a stage bar or a key-field strip: the stage is the status tag beside the title, whose menu moves it, and `highlightFields` feed hover cards, pickers and related-list columns. A field group lists its own members in `fields`. The wide full page pins the details left beside the tabs, unless the details hold a child table or there is no other tab; the right summary rail and its switch are gone from the text, and the details column's dragged width joins the reader's own choices.
  - A `master_detail` child is a tab by default (`objectstack-data` relationships rule, the record-page rule and an eval); a parent field group naming the child list places its table among the fields, written only when asked, and the list keeps its tab too unless a declared `relatedLists` leaves it out.
  - `objectstack-data` field-groups example lists each group's members in `fields`; `objectstack-ui` navigation names `fieldGroups` alone.
  - Evals: the tasks-first case now writes the full tab list; new cases remove the attachments tab, place a Tax ID field after Industry in its group's list, and put a quote's line items above its amount section.
- e606eff: Clause-②: no
  Metadata-protocol: none
  
  The automation skill teaches the approval escalation clock: `escalation.clock: 'working_time'` counts `timeoutHours` as working hours on a working calendar (the `escalation.calendar` code, else the organization's default, else refused), a calendar that cannot count the deadline holds the escalation and shows why, and `calendar` without `clock: 'working_time'` is the lint error `approval-escalation-calendar-without-working-time`. The row no longer says the platform ships no business-hours calendar. The data skill's hook note calls an hours-table deadline wall-clock hours and points at the approval clock.
- 72b7f13: Clause-②: no
  Metadata-protocol: none
  
  The platform catalog (`objectstack-project/references/platform-catalog.md`) now lists working calendars as shipped. `sys_work_calendar` and `sys_work_calendar_exception` have rows beside `sys_exchange_rate`: each organization keeps its calendars and holidays in Setup, and an approval's `escalation.clock: 'working_time'` reads them. An app no longer declares its own calendar or holiday object. The Planned section keeps only what is still missing: no formula reads a calendar yet.
- 1d934ff: Clause-②: no
  Metadata-protocol: none
  
  The platform catalog (`objectstack-project/references/platform-catalog.md`) now lists units of measure as shipped. `sys_unit` has a row beside `sys_exchange_rate`, and the row names the declaration that uses it: `unitConfig` on a `number` field (`unitMode: 'fixed'` with `unit`, or `'record'` with `unitField`) or on a `text` field that holds a unit code (`unitMode: 'code'`). A stored code is a standard UN/ECE Rec 20 code or one of the organization's own units, added in Setup, so an app no longer builds a unit table or a unit picklist. The Planned row narrows to what is still missing: showing the unit beside a quantity, totals per unit and conversion. The page no longer describes an interim unit field, and `objectstack-data` eval 22 expects the shipped answer.
- 1d06026: docs(skills): objects carry a colour from the nine-name palette; an object navigation item draws its object's colour tile
  
  Clause-②: no
  Metadata-protocol: none
- ed4d322: docs(skills): the data skill teaches the three permission axes, `viewAllFields` and the sensitivity tiers
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `rules/security.md` now teaches the permission model in three axes. Object permission (`allowRead`, `allowCreate`, `allowEdit`, `allowDelete`) decides whether the caller can use the object at all. Record scope (`viewAllRecords`, `modifyAllRecords`) widens which records the caller reaches, and from v19 those two bits open no field. Fields are visible by default, so an author writes only the exceptions: nothing for an ordinary field, `fields` rows in the sets that differ for a position-dependent one, and `requiredPermissions` on the field itself for a high-sensitivity one (salary, ID numbers), with `maskingRule` where a partial value is needed. That gate is strictest-wins over every field row, `viewAllFields`, View All and Modify All.
  
  A new section teaches `viewAllFields: true` as the way to say "this set reads every field", for admin-like sets: a read vote on every field, fields added later included, and never an edit vote; the set's own `readable: false` row beats it; it grants no object access and widens no record; on the `'*'` entry it also votes on the fields of private-posture objects, which a plain `'*'` does not grant; it is authored in metadata, as Studio's permission matrix keeps the key and has no control for it.
  
  `evals/hooks-security-seeds-datasources.json` gains two cases: a read-everything auditor set written with `viewAllFields`, and salary and ID-number fields gated with `requiredPermissions` and `maskingRule`. Two restatements in `rules/security.md` were removed to pay for part of the new text (the "Locks, never grants" bullet and the recipe link of the `when` section).
  
  `@objectstack/spec`: two docblock sentences in `src/security/permission.zod.ts`, comments only. The `viewAllFields` docblock now says the key changes nothing on an object entry that carries View All or Modify All (it said "on a set"), and the `FieldPermissionSchema` docblock names `viewAllFields` beside the super-user bits as a voter in the field merge. No schema, description or generated artifact changes.
- d2fc055: docs(skills): the data skill's seeds reference says a seeded roll-up value is never stored, not stored as written
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `references/seeds.md` kept the rule "never seed the roll-up" but gave a reason that stopped being true: it said a seeded `amount_paid` is stored as written and a cap on payments then refuses the payments it counts. The seed loader takes a value written for a `summary` field out of the record before the write, logs one warning per dataset naming the fields, and the child rows compute the roll-up. The sentence now says that. The record-order point stays: a rule reading a parent roll-up sees the total earlier rows left. The matching eval case in `evals/hooks-security-seeds-datasources.json` expects the same model. Text only; the sentence pays for its new wording in its own bytes.
- 7ae5e07: Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ui` actions rule teaches the per-record form for a bulk body that writes rows, now that the action doors read a selection in the caller's scope before the action runs:
  
  - A body that writes each selected row is declared `execution: 'perRecord'`, wired by the list view's `bulkActions: ['<name>']`, and writes the row it is handed (`ctx.record`, `ctx.recordId`); a row whose run throws is listed with its message. The rule no longer teaches an `execution: 'aggregate'` handler that writes rows one by one and resolves with `{ succeeded, failed }`.
  - On an aggregate dispatch (one run for the selection) a script body or a flow receives the ids under the built-in key `params._selectedIds`, at most 5000 and only ids the caller can read: one the caller cannot read refuses the whole call with `404 RECORD_NOT_FOUND` before it starts.
  - What stays of `BulkActionResult` is how an aggregate return value is read: one with a top-level `succeeded` or `failed` is read as a `BulkActionResult`, and any other form of those members is reported as unreadable.
  - Eval `views-apps-actions-pages` case 23 (a bulk archive where some rows refuse) expects the per-record form: it requires `perRecord`, `bulkActions: [` and `ctx.record`, and forbids a returned outcome object (`succeeded:`, `{ succeeded`, `{ failed`). The case has a new hash, so `skill-evals --regrade` sets it apart from a round recorded before this change.
- 934ac07: docs(skills): `objectstack-automation` teaches that clearing a state-machine field is a transition to `''`, and how to make a state clearable
  
  Clause-②: no
  Metadata-protocol: none
  
  The state-machine notes in `references/state-machines-and-approvals.md` gain one entry: an update that sets the state field to `null` or `''` is judged from the stored state as a transition to `''`. A state meant to be clearable lists `''` in its targets, e.g. `paused: ['open', '']`; from any other state the machine lists, the clear is refused with `invalid_transition`, and the refusal's `constraint` carries `to: ''` beside `from`. A stored state that is not a key of `transitions` stays unguarded, as before.
  
  This is the behaviour `@objectstack/objectql` already ships; the skill only teaches it.
  
  Paid for by deletion in the same file, with the token ceiling unchanged (5936): the wording of the section's intro and of six neighbouring notes was shortened, each keeping its fact — one rule per field, `initialStates` gating insert, guards and reactions living outside the machine, the introspection route, the unguarded unlisted `from` state, and the `record.<field>` scope of sibling predicates.
  
  Ride-along, same theme: in the `objectstack-data` eval `objects-fields-relationships.json`, the `employee` lifecycle case's expected answer declared a `state_machine` with `transitions` only, which publish refuses for a machine that runs on insert (`state-machine-no-initial-states`). It now declares `initialStates: ['draft']` with the reason, and the case's `must_contain` requires `initialStates`.
- 59b5779: Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ui` record-page rule: an authored `kind: 'full'` record page is drawn on the desktop full page only. A phone and the side drawer draw the standard page (the object's declarations plus any slotted page), and no key keeps a full page there; a page named in the URL, such as a print page, still draws everywhere. The standard page draws no `record_section` action, so an action that must show on a phone or in the drawer also lists `record_more` in its `locations`. The drawer step now says the drawer always shows the standard page.
- 65ce798: docs(skills): `objectstack-formula` says that `==` / `!=` between a list-valued field and a scalar is refused, and teaches the membership test each site takes
  
  Clause-②: no
  Metadata-protocol: none
  
  The CEL cheat-sheet of the `objectstack-formula` skill gains a note under its operator table: `==` / `!=` between a list-valued field (`multiselect`, `checkboxes`, `tags`, or a `select` / `radio` / `lookup` / `user` / `file` / `image` field with `multiple: true`) and a scalar literal is refused by the validator as `list-equality` ("list compared with a scalar"), because CEL compares the whole list and the expression answers one constant on every row. The note shows the refused form and the rewrite the refusal prescribes at each site, null-guarded (`in` faults on a `null` list) and parenthesised whole, for `==` and for `!=`:
  
  - where the expression is evaluated as CEL: `(has(record.tags) && record.tags != null && 'vip' in record.tags)` and `(!has(record.tags) || record.tags == null || !('vip' in record.tags))`; the `has()` covers a sparse action row and a `previous` that is `null`;
  - a bare name in a flow condition: `(tags != null && 'vip' in tags)` and `(tags == null || !('vip' in tags))`, since `has()` takes no bare name;
  - a sharing rule's `condition`, which is compiled to a query filter: `(record.tags != null && record.tags.contains('vip'))` and `(record.tags == null || !record.tags.contains('vip'))`, since `has()` and an `in` with the literal first do not lower there.
  
  This is the behaviour `@objectstack/formula` already ships; the skill only teaches it.
  
  Paid for by deletion in the same file, with the token ceiling unchanged (6008): twelve restatements were cut, each keeping another home — the `has()` section's opening sentence (the cheat-sheet `Key existence (NOT null-safety)` row and the paragraph that follows it), the Salesforce-flavor block's `os build` / runtime clause (the `Verify your work` section), the sentence saying hook conditions and validation predicates bind the same two roots (the `previous` table under it), the sentence saying record-change flow triggers ride the same dispatch (the same table's `after*` row), the closing "It is a refusal" sentence of the 10 000-row paragraph (that paragraph's own "the platform refuses"), the translation table's `"abc"` row (the cheat-sheet `String literal` row), the stdlib intro's "there is no `src/` to read" clause (the same sentence's "ships `dist` only"), the "use `daysBetween` / two `datetime(…)`" sentence of the date-arithmetic note (the table under it), the sub-day-offset row's "the calendar helpers land on UTC midnight" (the `today()` / `daysFromNow` / `daysAgo` rows), the "`previous.status`, where `previous` is `null`" parenthesis of the unevaluable-condition warning (the `previous` table's insert row), the second transition-condition example (the section's first example, the same shape), and the first half of the translation table's `previous.x` warning (the `OLD.x` and `ISCHANGED(x)` rows above it and the same insert row).
  
  Two eval cases exercise the note: a hook `condition` over a `tags` field (the CEL spelling) and a sharing rule `condition` over the same field (the `.contains()` spelling).
- 99fbaa6: docs(skills): entering line items in the parent's form is taught as a parent field group naming the child, not `inlineEdit` alone
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `rules/relationships.md` (Inline Editing), objectstack-ui's `rules/list-views.md` (Master-Detail Forms) and the objectstack-ui `SKILL.md` trap list taught that `inlineEdit: true` on the child's `master_detail` field puts the child grid into the parent's form. They now teach the rule the platform applies: the parent's form enters a child's rows where a field group of the parent names that child (`fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'invoice_line' }]`), `inlineEdit` only picks how those rows are edited, and without the group the child is a tab and the form has no lines. Text only; each file's old wording is cut to pay for the new. Two eval cases that expected the old answer are corrected and objectstack-data gains one case for form entry of quote lines.
- 6925b87: docs(skills): the lint table and the `repeater` row name the parent field group, not `inlineEdit`, as what places a child's rows
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `references/lint-rules.md` said three `os lint` rules trigger on `inlineEdit`. They read the parent's field groups, and the rows now say so: `relationship/line-items-inline-edit` catches a line-item `master_detail` child that no parent field group places (`fieldGroups[].relatedList`), `relationship/inline-edit-needs-bulk` a placed child whose parent or child withholds `'bulk'`, and `relationship/association-inline-edit` an association a group places. `rules/field-types.md` pointed a typed list at a child object with `inlineEdit: 'grid'`; it now points at a `master_detail` child that a parent `fieldGroups[].relatedList` names. Text only; the rule ids and the lint are unchanged, and each file pays for its new wording in its own bytes.
- 0a6af56: docs(skills): the data skill teaches that a predicate update or delete of a `controlled_by_parent` detail writes the rows its by-id writes do
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `rules/relationships.md`, the `writeRequiresMasterRead: true` bullet under "Writes under `controlled_by_parent`": it no longer says the ownership floor (rows you created) binds a predicate update or delete. It now says a predicate (`multi: true`) update or delete writes the rows a by-id write of each would, all matched rows or none, which is what the runtime does since the change noted as "a predicate update or delete of a `controlled_by_parent` detail now writes every row its caller may write by id". The on-behalf-of half is unchanged: the floor still binds an on-behalf-of update or delete, for both users. `evals/objects-fields-relationships.json`, eval 17: its `expected_output` states the same rule; its assertions are unchanged.
- 15a5be1: docs(skills): objectstack-ui teaches `navigation: { openNewTab: true }` for a list that opens records in a new tab
  
  Clause-②: no
  Metadata-protocol: none
  
  Step 5 of the record-page rules told authors to omit `navigation.mode: 'new_window'` on an object's list and named no replacement. It now says a list that wants a new tab writes `navigation: { openNewTab: true }`, and that a phone opens the page in place. Text only; nearby prose in the same file is tightened to pay for it.
- 67154ed: docs(skills): the data skill says a lookup pick copies a currency amount only between fields in the same currency
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data` described `lookupAutofill` (`rules/field-types.md`) and the line-item grid's catalog auto-fill (`rules/relationships.md`) as unconditional copies. The first now states, and the second points to, the rule the platform applies to a declared pair and to the line-item grid's same-named `autofill` copy: a `currency` amount is copied only between fields in the same currency (a `fixed` code or a per-record one); otherwise the target is left as it was and the form says why. Nothing is converted, so a line in another currency takes its price by hand. The sentence is paid for in the same file by trimming type-table cells that only restated the type name. No behaviour changes.
- 9d70768: docs(skills): the i18n and data skills teach the flow step-name key `flows.FLOW.nodes.NODE_ID.label` and the related-list title key `objects.OBJECT._relatedLists.LIST.label`
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-i18n's SKILL.md, in the paragraph on the keys that sit deeper than their group's `label`, now names the flow step-name key `flows.FLOW.nodes.NODE_ID.label`: a screen is named through its heading `flows.FLOW.screens.NODE_ID.title` and takes a `nodes` key only beside a `title` of its own, `os i18n check` asks for a flow's top-level steps, and a step of one of the `FLOW_TECHNICAL_NODE_TYPES` (listed) is asked only where a decision's branch leads to it. Text only; paid inside the same file by cutting three restatements in the coverage and extract sections.
  
  The object translation group table gains the `_relatedLists.LIST` row beside `_tabs`: the `label` of an object-form `relatedLists` entry on the parent object, keyed by the entry's literal `list` (a dotted `object.field` is one key); an entry with no `label` has no key and keeps the child field's `relatedListTitle`, else the child's plural label; the unprefixed `relatedLists` spelling is refused, naming the key. objectstack-data's `rules/relationships.md` says the same on the `relatedLists` entry: its `label` translates at `objects.PARENT._relatedLists.LIST.label`, and an entry with none has nothing to translate. One eval case covers both keys. Paid inside each file by cutting restatement; no ceiling of the skills token ratchet moves.
- 38a0081: docs(skills): the data skill teaches field-change values as on by default (`enable.fieldHistory`), no longer as the `trackHistory` opt-in
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/SKILL.md` still gave `enable.trackHistory`, default `false`, as the field-level audit trail. An agent following it added a flag that no longer decides anything about values, or believed history was off. The `enable` table now has a `fieldHistory` row: a changed field's old → new values show on the record's activity timeline unless the object writes `enable.fieldHistory: false` or the field writes its own `fieldHistory: false`; a media or structured field shows values only with `fieldHistory: true`, and a credential field never does. Each value is served per the reader's read rule for that field, and the audit ledger (`sys_audit_log`) keeps its own grant. The `trackHistory` row now says what the flag still does (the ledger view on the record page and the `history` API verb) and that it is not the values switch.
  
  New text is paid for by cuts in the same file: the `aiReadable` row keeps only what an app author needs (platform objects only, refused at parse on an app object), and nine restating phrases are shortened. No metadata shape changes.
- 159113f: docs(skills): objectstack-ui teaches the board's lane statistic and card settings
  
  Clause-②: no
  Metadata-protocol: none
  
  The kanban example in `rules/list-views.md` now writes `kanban.summary` in place of the older sum-only `summarizeField`, and sets `showFieldLabels` and `hideEmptyFields` with their defaults (both `true`). One note names the six lane statistics (`none`, `count`, `sum`, `avg`, `min`, `max`), says the four aggregates cover every record of the lane and not only the loaded cards, names the known gap (a board over a lookup field or in a grouped view), and says `summary` takes precedence over `summarizeField`. Text only; restating comments and sentences in the same file are cut to pay for it.
- ceaa70e: docs(skills): the UI skill teaches the New and Edit forms as built from the object's fields and field groups, and `showOnCreate`
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-ui no longer teaches an object's internal create and edit form views, which the Console's create and edit surfaces stopped loading. `SKILL.md` Traps 1 and `rules/list-views.md` "Form Views" now say that New and Edit are built from the object's fields, sectioned by its `fieldGroups` (`collapse: 'collapsed'` folds a rarely filled section) and following the fields' own rules; that `showOnCreate: false` leaves a field off every create surface and is refused beside `required: true`; and that a container's `form`, `formViews.default` and `formViews.create` still parse, steer nothing, and are reported by `os validate` as `form-view-internal-not-loaded`. The two form views that load are kept: a named `formViews` entry an action of type `form` opens (`/forms/:name`), and a public form (`sharing.enabled: true`), taught as before. "Master-Detail Forms" drops the form-view `subforms` override, which is no longer read; the parent field group naming the child and the page block remain. `evals/views-apps-actions-pages.json`, evals 1, 6, 13 and 19: each taught or assumed an internal form view and now expects the object's field groups and `showOnCreate`.
- 92e660d: docs(skills): objectstack-formula says an unlowerable `SharingRule` `condition` fails the build and that the rule is skipped at runtime, instead of saying it aborts the write
  
  Clause-②: no
  Metadata-protocol: none
  
  The "Surfaces that take an Expression" warning used to group `SharingRule` `condition` with `Hook` `condition` and validation predicates as "aborts the write". A sharing rule's condition is never evaluated on a write: it is compiled to a query filter. One that does not lower to a filter fails the build (`validate-sharing-rule-enforceability`, an `error`), and at runtime the rule is skipped and grants nothing, with one WARN line. The sentence now says so; the `Hook` and validation-predicate halves are unchanged.
  
  Text only. Two restatements are cut to pay for it under the token ceiling, which is not raised: the translation-table note that `previous.x` fails the write on an insert (it stays in section 5's `previous` table and warning), and the "ride the same envelope" lead-in of the cron and template section (it stays in Core contract).
- c0eecb1: Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-data` skill teaches the whole-arrangement keys of the paired `.custom` package's object extension:
  
  - Object Extension Model: only the object extension of a base's paired `.custom` package may write `fieldGroups` and `relatedLists`, in the shape an object declares them. A written key replaces that arrangement whole (the owner's and every `place`); an unlisted field shows after the last group, an unnamed tab still shows after the listed ones, and `{ list: 'crm_note', hidden: true }` hides a tab. Outside a `.custom` package both keys are refused at save, publish and install and by `os validate` / `os build`, with the prescription to use `place`.
  - Eval: a new `objectstack-data` case moves an installed object's tab arrangement from an add-on package's extension, where it is refused, to the pair's extension, and names `place` as what the add-on package writes. The `place` case no longer says an extension has neither key.
  - Five restatements in the same file are cut to pay for the paragraph; each one's content stays in the bundle (`rules/validation.md`, `rules/indexing.md`, `rules/lifecycle.md`, `references/lint-rules.md`, the object JSON example).
- 4997cae: feat(spec)!: a form view no longer declares `modalSize`; no form view opens in a dialog, so nothing read the key there
  
  Clause-②: yes (narrowing)
  
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered form-view-modal-size-removed, ui-form-view-modal-size-retired -->
  
  **BREAKING** accept-set narrowing on the form view surface (`@objectstack/spec`), ADR-0049 enforce-or-remove.
  
  The one reader of a form view's `modalSize` was the console's New / Edit record dialog, which copied it from the object's internal form view. Through 18.6.0 that dialog opened at the authored size. From 19.0.0 it loads no form view (the `internal-record-forms-not-loaded` entry): it lays a record out by the object's `fieldGroups` and chooses its own size. A form opened by name, or by a public link, gets a page of its own. So on 19 a form view saved with `modalSize: 'lg'` is accepted, served and drawn exactly as one without it.
  
  - **FROM → TO.** `form: { …, modalSize }` (and `formViews.<key>`, a form view item's `config`, a `form` item) → `form: { … }`. Nothing on the form replaces it. The record dialog picks its size from the number of fields it draws, and the person filling it in can maximize it; a React page that opens a form in a modal writes the prop on the block, `ObjectForm` with `formType='modal'`.
  - **The one-line fix.** Delete `modalSize` from the form view. `os migrate meta --from 18` lists the edits for existing sources, and `--write` applies them. A stored `sys_metadata` row is converted when it is read (the `form-view-modal-size-removed` conversion), so a form view saved with the key keeps loading, and deleting it changes nothing a reader sees on 19.
  - **Coming from 18.x.** A New or Edit dialog whose form set `modalSize` opened at that size through 18.6.0. On 19 it opens at the size the dialog chooses from the number of fields it draws. No key restores the authored size.
  - **What the parse says.** "`view.form.modalSize` was removed in @objectstack/spec 19.0.0 (ADR-0049) — no form view opens in a dialog, so nothing reads it from a form view. …", at every form view door (a view's `form` and `formViews.*`, a form view item record, a flattened form overlay, a `form` item) and at `defineStack` as `STACK_SCHEMA_INVALID` / 422. TypeScript rejects the key at the authoring site.
  - **Unchanged.** The React `ObjectForm` block still takes `modalSize` for the modal it opens with `formType='modal'`: the react-tier contract now declares it on the block itself, with the same type. The `object-form` page block keeps it in its own props. A form view's `subforms` is not touched by this change.
  
  The retirement kit: the `retiredKey()` tombstone on `FormViewSchema` (the `form` item takes it by reference); the D2 conversion `form-view-modal-size-removed` (protocol 19, retired from the load path, reaching `form`, `formViews.*`, form view items, flattened form overlays and `forms[]`); `RETIRED_KEYS_BY_MAJOR[19]` rows `ui/FormView:modalSize` and `ui/Form:modalSize`; the D3 entry `ui-form-view-modal-size-retired`; the liveness rows `view.json` `form.modalSize` and `form.json` `modalSize`, now `dead`.
  
  Also corrected: the protocol-18 D3 entry `ui-form-view-type-layout-only` said the console's New and Edit dialogs were "sized by `modalSize`". They choose their own size, and the entry now says so.
  
  `@objectstack/skills`: `skills/objectstack-ui/references/react-blocks.md` is regenerated. `<ObjectForm>`'s `modalSize` is listed as a binding prop from the block's overlay, no longer as a data prop from the form view schema.
- 9e2a4ac: docs(skills): the skills index routes a stepped single-object form to a named wizard form an action opens, and the UI skill's `sections` ladder says New and Edit never read sections
  
  Clause-②: no
  Metadata-protocol: none
  
  Two passages still taught what the Console's create and edit surfaces stopped doing. `skills/README.md`, "Cross-skill routing": a stepped form over one object that never branches is a named form view (`type: 'wizard'`) that an action of `type: 'form'` opens; an object's own New and Edit never step, because they are built from its fields and `fieldGroups`. `skills/objectstack-ui/rules/navigation.md`, "Record Presentation": the `sections` ladder now says where sections are read (a named or public form, and a page's `record:details` or form block) and that New and Edit never read them, with a link to "Form Views". The ladder's retired `pane` example is gone; a wizard's steps are the example of sections that must enumerate fields. No metadata shape changes.
- ecb85bb: docs(skills): the data skill picks an object's colour by business family and teaches `showOnCreate`; the automation skill routes a stepped single-object form to a named wizard form an action opens
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data` told authors to give every object a colour and avoid repeats in one app. With nine palette names any app past nine objects must repeat one, and the platform's own objects are coloured by business family instead. The `color` row now says to group an app's objects into a few business families with one palette name each, gives the platform's families as the worked example (people `blue`, security `purple`, approvals and work `orange`, messaging `pink`, integrations `teal`, reference data and finance `green`, audit and settings `amber`), keeps `red` for an object that is an alert, and leaves an object nobody opens without one. The quick-start object example declares a `color`.
  
  The data skill's field rules now teach `showOnCreate: false` (a field left off every create surface, refused beside `required: true`), and its Relationships rule no longer points at the `subforms` overrides the UI skill dropped. `skills/objectstack-automation` routes a stepped form over one object that never branches to a named form view (`type: 'wizard'`) that a `type: 'form'` action opens. New text is paid for by cuts in the same files. No metadata shape changes.
- 254e396: docs(skills): objectstack-ui teaches the object's `actionLayout`
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/actions.md` gains one section, "Button Order (`actionLayout`)": an arm per scope (`list`, `record`), `pinned` (at most 3 buttons, in order, `[]` pins none) and `more` (the order of the overflow menu, unnamed actions after it), which placements each arm takes and where the `record` arm is drawn (record page, side preview, phone bar, a row's menu order), the list page's `$import` / `$export` as pinned-only built-ins, that `os validate` refuses a name the arm's scope does not place, and that on an installed object only its paired `.custom` package's extension writes the key, arm by arm. Text only; one eval case exercises it.
- b49a264: docs(skills): the data skill teaches `transferBehavior`, the Change Owner cascade of a relationship
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `rules/relationships.md`, Delete Behaviors: one paragraph says what `transferBehavior: 'cascade'` on a child's `lookup` / `master_detail` does (the parent's Change Owner dialog offers to move the child rows its previous owner owns too), when to declare it, that the default is `'none'`, and where parse refuses it: the key on any other type, and `cascade` on a `sys_*` reference, on `multiple: true`, and on a child that does not offer Change Owner itself, such as a `controlled_by_parent` detail. `rules/field-types.md` lists the key on the `lookup` and `master_detail` rows. `evals/objects-fields-relationships.json` gains one case. The new text is paid for by removing restatement in the same files: in relationships.md the two "Incorrect" code blocks become one sentence each, and two `required: false` lines and five comment or prose repeats go; in field-types.md the autonumber example that the Autonumber section already gives and two "embedded" repeats go.
- a03bc4e: docs(skills): the automation skill, the schedule trigger README and the start-node schedule refusals spell only flow shapes the publish checks accept
  
  Clause-②: no
  Metadata-protocol: none
  
  Ten flow checks of `os validate` and publish (`flow-schedule-timezone-missing`, `flow-condition-option-label`, `flow-node-write-unknown-option`, `flow-subflow-unknown` and the rest) landed without the text that teaches flows. Three of them are warnings and refuse nothing: `flow-schedule-timezone-missing`, `flow-subflow-unknown` (run by the CLI only) and `flow-create-update-pair`. Wording only; no schema, rule or reader changes.
  
  - `@objectstack/spec`: the three refusals of a start node's `config.schedule` (an empty string, a typed schedule the published schema refuses, a value the readers read nothing from) now offer `{ type: 'cron', expression: '0 8 * * *', timezone: 'UTC' }` as the cron to write. They no longer offer a bare cron string or a cron object with no `timezone`, which `os validate` warns on. The typed-alias hint names `{ type: 'cron', expression: '…', timezone: 'UTC' }`. What is refused is unchanged.
  - `objectstack-automation` skill: recipe 1's nightly cron states `timezone: 'UTC'`; the schedule example's comment says a cron with no `timezone` (a bare string) runs in UTC and warns, where it said a bare cron string also works; the `subflow` row says `os validate` warns `flow-subflow-unknown` on any name the stack does not hold, a correct call to another package's flow included, where it said `os validate` passes; the select-label rule says a start condition or a `fields` write that uses an option's label is refused at publish where the options are inline, where it said the flow stages clean, and says a label in a `filter` or an edge condition is never checked and silently matches nothing, where it said a `filter` fails the run. Eval 1's expected answer states the cron's `timezone`, and eval 20's states that warning. No skill file passes its token ceiling: `SKILL.md` gains one line, paid for by shorter wording and shorter table separator rows in the same file, and two node labels in recipe 1 are shortened to pay for the `timezone` key.
  - `@objectstack/trigger-schedule` README: the time-relative example's cron states `timezone: 'UTC'`, and the schedule-shapes table is followed by the UTC reading and the warning.
- 144d368: Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data`'s hook reference (`references/data-hooks.md`) no longer says every regex pattern the checking engine refuses is a warning. It now says what the compile rules do: a pattern the runtime refuses too is the same `hook-body-does-not-compile` / `job-body-does-not-compile` error, and only a duplicate named capture group, a modifier group such as `(?i:a)` or a Unicode property name only the runtime knows is a warning (on a host whose Unicode tables are older than 17.0, every property name it refuses). The file stays inside its token ceiling and its line count by tightening the same paragraph: it drops the note that the finding names the hook, the `SyntaxError` and its line, and the spelled-out rename example.
- 4116465: docs(skills): the UI skill says a default or create form an action opens by name still loads and is not reported
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-ui `rules/list-views.md` "Form Views" said `os validate` warns `form-view-internal-not-loaded` on every container `form`, `formViews.default` and `formViews.create`. The rule leaves out one that a `type: 'form'` action's literal `target` names, because the Console still loads that form where the action opens it. The passage now says so, and that such a form loads as a named form. The list of what an internal form no longer steers (sections, tabs, steps, `subforms`, `defaults`, `modalSize`) is dropped to pay for the new words: the file stays at its token ceiling and its line count is unchanged.
- 0f6a1e5: docs(skills): objectstack-platform names the `arrangements` list of the package customizations read
  
  Clause-②: no (published prose only; names a list the read already returns on main)
  Metadata-protocol: none
  
  `GET /packages/<base>/customizations` answers an `arrangements` list beside its overrides, extensions and switched-off items: one `{ object, key }` entry per object and whole arrangement (`fieldGroups`, `relatedLists` or `actionLayout`) the pair's object extension writes, with no content and no diff against the base. The `objectstack-platform` sentence that teaches this read now names it. The words are paid for in the same file by cutting four restatements: that the only template is the default, that the bundled template comes with `create-objectstack`, that the default auth mount is `/api/v1/auth`, and that the platform-app plugins load after `AuthPlugin` in a list already in boot order.
- 2eadf56: docs(skills): the i18n skill says what `GET /api/v1/i18n/locales` answers about the default and source locale
  
  Clause-②: no (published prose only; names a member the locales read already returns on main)
  Metadata-protocol: none
  
  The Registration section of `skills/objectstack-i18n/SKILL.md` now says the locales answer marks the default locale (`isDefault`) and names `sourceLocale` (the declared one, else the default), so a client that writes translations can tell which language inline `label:` text is in without reading the stack config. The words are paid for in the same file, with no fact removed: the note that the contract's `.ts` source does not ship becomes one line, and the optional-methods sentence drops "Treat them as".
- 489d9fe: docs(skills,spec): `objectstack-ai` says what a package skill does in the in-app `ask` assistant, and that the context a trigger condition reads is client-sent
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai/SKILL.md`, *Trigger Conditions*, gains one paragraph on the in-app `ask` assistant (cloud / Enterprise):
  
  - A package skill with `surface` `ask` or `both` loads for the app the user is in. The `build` side is not served while in-app build is closed.
  - A tool the skill names outside the allow-set is dropped with a diagnostic.
  - A condition can read `appName`, `objectName`, `recordId`, `selectionKind` and `userRole`.
  - The client sends all five. A `triggerConditions` entry on any of them, `userRole` included, is routing, never access control: the turn's tools still run under the caller's own permissions.
  
  Paid for in part by deletion in the same file, with the token ceiling unchanged (6801): three passages that restated text the file keeps elsewhere are cut. They are the one-sentence definition of a skill under *Skill Configuration*, the "extend the platform with skills" sentence under *Platform agents*, and three restated clauses of the open-edition sentence under the built-in skills table.
  
  `evals/skills-tools-knowledge.json`, eval 5: its `expected_output` now says the in-app `ask` assistant picks the skill up by surface for the app the user is in, and names the allow-set. Its assertions are unchanged.
  
  `@objectstack/spec`: the description of `SkillSchema.triggerConditions` adds that the context fields a condition reads are reported by the client, so a condition is routing, never access control. The reference page `references/ai/skill` is regenerated. Text only: the schema accepts and refuses what it did.
- c349576: fix(settings)!: `@objectstack/knowledge-ragflow` is retired, and the Knowledge settings page no longer offers the RAGFlow adapter
  
  Clause-②: no (narrowing) — narrowed: `PUT /api/settings/knowledge` refuses `adapter: 'ragflow'` (`400 SETTINGS_VALIDATION`, field code `invalid_option`) and refuses `ragflow_base_url`, `ragflow_api_key` and `ragflow_default_dataset` (`400 UNKNOWN_KEY`), where it stored all four; `POST /api/settings/knowledge/test` answers `adapter = ragflow` as an unknown adapter (`400 SETTINGS_ACTION_FAILED`), where it answered a form check
  Metadata-protocol: none
  Skills-docs: updated here — `skills/objectstack-ai/SKILL.md` and its eval case 3 teach the `pgvector` adapter where they taught `ragflow`; `content/docs/protocol/knowledge.mdx`, `content/docs/ai/knowledge-rag.mdx` and `content/docs/ai/index.mdx` name the adapters this repository builds.
  
  <!-- adr-0087: not-required (runtime-export-retired @objectstack/knowledge-ragflow#*) the package is deleted whole: what it published (`KnowledgeRagflowPlugin`, `KnowledgeRagflowAdapter` and their option types) is runtime code a host registers; no `packages/spec` schema, metadata type or stored shape names it, and `KnowledgeSource.adapter` stays a free string, so there is nothing for `objectstack migrate meta` to rewrite. The settings half has the same answer: a settings manifest is a runtime registration, not authorable metadata; the narrowed answers are doors of one settings namespace, and stored rows are untouched. -->
  
  **BREAKING** for a deployment that saved the RAGFlow adapter on the Knowledge settings page, or that registers `KnowledgeRagflowPlugin`.
  
  The package `@objectstack/knowledge-ragflow` is removed from this repository and gets no further release. Its requests did not match the RAGFlow HTTP API (it wrote and filtered on chunk metadata the API neither stores nor returns), so a knowledge source bound to it never retrieved anything, and nothing reported that. It is retired rather than repaired; the last published version stays on npm and will be marked deprecated.
  
  On the Knowledge settings page (`knowledge` namespace, manifest `version` 3):
  
  - The **Adapter** select offers `memory` and `turso`. The `ragflow` option, the RAGFlow group and its three keys (`ragflow_base_url`, `ragflow_api_key`, `ragflow_default_dataset`) are gone, with their strings in all eleven bundled locales.
  - A stored `adapter = ragflow` is still served as stored, since the settings service never rewrites a stored value. The Console shows the Adapter select with nothing selected. Saving other keys works; saving `ragflow` again is refused; "Test connection" answers "Unknown adapter: ragflow". No code ever read this setting, so nothing else changes behaviour.
  - Stored rows for the three removed keys are kept, never deleted. The page no longer serves them, and no settings door clears them, the encrypted `ragflow_api_key` included.
  
  What leaves, and what to write instead:
  
  - FROM `@objectstack/knowledge-ragflow` TO an adapter package this repository builds: `@objectstack/knowledge-pgvector` (`adapter: 'pgvector'`, PostgreSQL with pgvector), `@objectstack/knowledge-turso` (`adapter: 'turso'`, a libSQL file) or `@objectstack/knowledge-memory` (`adapter: 'memory'`, development and tests). Fix: stop registering `KnowledgeRagflowPlugin`, remove the dependency, and bind your sources to one of those; to keep an external engine, register your own `IKnowledgeAdapter` under an id of your choice.
  
  On a deployment that used it, also:
  
  - A knowledge source that still names `adapter: 'ragflow'` with no such adapter registered boots without an error: searches over it answer no hits and log `references unknown adapter`, and indexing it throws `unknown adapter 'ragflow'`. Change the source's `adapter`.
  - Pick an adapter on the Knowledge settings page and save, which replaces the stored `ragflow` value.
  - To remove the stored API key, delete the `knowledge` rows named `ragflow_base_url`, `ragflow_api_key` and `ragflow_default_dataset` from `sys_platform_setting`, and the `sys_secret` row whose `id` the `ragflow_api_key` row holds in `value_enc` (a `sec_` handle). Until then the `sys_secret` orphan report may list it. An earlier note in this release says mounting the knowledge service and clearing the key from Setup removes it; for `ragflow_api_key` that no longer applies, because the page no longer declares the key.
  
  Also in this change, text only: `@objectstack/spec` comments on `KnowledgeSource.adapter`, `KnowledgeSource.embedding`, `IKnowledgeAdapter` and `IKnowledgeService` name adapters that exist; the `@objectstack/service-knowledge` README and package description, and the `@objectstack/embedder-openai` README, name the adapters this repository builds (the embedder README now says which of them take an `embedder`).
  
  In `@objectstack/skills`, `skills/objectstack-ai/SKILL.md` (*Knowledge Sources (RAG)*, rewritten in place, 487 lines and 6798 tokens before and after):
  
  - The wiring paragraph names `@objectstack/knowledge-memory` (`'memory'`, dev/test), `@objectstack/knowledge-pgvector` (`'pgvector'`) and `@objectstack/knowledge-turso` (`'turso'`), where it named the retired package and `'ragflow'`.
  - The example source uses `'pgvector'`. An agent following the old example wrote a source bound to an adapter that never retrieved anything. The `adapter` row no longer repeats example ids, and the `embedding` row no longer names engines no adapter here serves.
  - The splitting paragraph says which adapters take the service's passages (`memory`, `pgvector`, `turso`); any other adapter receives whole documents.
  - `evals/skills-tools-knowledge.json`, case 3: the prompt says the deployment runs PostgreSQL with pgvector, and the expected answer writes `adapter: 'pgvector'` and no `split` key, because the default `recursive` split fits article prose. The case keeps what it exercised (an object source with `where`, `metadataFields` and `refresh`, registered through `KnowledgeServicePlugin`); the in-memory adapter is already case 9.
- a10345a: docs(skills): the data and UI skills no longer teach a boolean `inlineEdit` on a master-detail relationship
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `rules/relationships.md`, "Inline-edit form factor": the `inlineEdit: true // auto (default)` line is gone, and the smart default is now described as what an omitted key gets, with a note that a boolean is refused. The spec parse refuses `true` and `false` on a relationship field's `inlineEdit` since 19.0.0; only `'grid'` and `'form'` are accepted, and leaving the key out picks the form factor from the child's shape. `evals/objects-fields-relationships.json` case 25 drops the same `true` from its expected answer. objectstack-ui's `rules/list-views.md`, Master-Detail Forms: the pointer to that section no longer lists `true` beside `'grid'` and `'form'`; it says `'grid'` / `'form'` or left out.
- f588898: docs(skills): objectstack-ui says where `os validate` judges `actionLayout` names
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-ui's `rules/actions.md`, "Button Order (`actionLayout`)": the sentence "`os validate` refuses a name the arm's scope does not place" now says where that holds: on the object, or on an extension of an object the same stack defines. The next sentence, on the paired `.custom` package's extension of an installed object, now says those names are not judged there and that a wrong name draws nothing. The rule itself is unchanged; the text said more than the rule does. Three Add to Campaign example lines that repeated a key another example in the file already shows (`icon`, `successMessage`, `refreshAfter`) and the gloss "(the handler's answer)" on the copy-holes bullet, which the `resultDialog` bullet above it already says, were removed to pay for the new words.
- 6c290d3: docs(skills): objectstack-data names `actionLayout` among the keys only the paired `.custom` extension writes, and objectstack-automation says an option label in a flow filter or edge condition is refused
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data: the sentence on what only the pair's object extension writes listed `fieldGroups` and `relatedLists`; it now names `actionLayout` too, with a pointer to objectstack-ui, where the key is taught, and says what differs for that key: it replaces each arm it writes, and outside a `.custom` package an action is placed by its own `locations` and `order`, not by `place`. Paid for in the same file by trimming three Quick Reference lines that repeated what the body says (naming, field types, "partial indexes").
  
  objectstack-automation: the trap sentence said a label in a `filter` or an edge `condition` "is never checked". `flow-condition-option-label` now reads those positions, so the sentence says they are refused at publish like a start condition (where the field's options are inline), and that a filter for rows still holding the label takes a CEL envelope operand. Text only; no ceiling of the skills token ratchet moves.
- a1b26ff: docs(skills): the objectstack-project platform catalog lists the built-in `sys_task` and `sys_note` objects
  
  Clause-②: no
  Metadata-protocol: none
  
  The catalog's "Platform objects an app would otherwise build" section gains a "Tasks and notes" group, so an app that needs to-dos or notes uses the platform's objects instead of declaring its own. Each row says what the object holds, that it carries no link to another record, which list views ship (`assigned_to_me`, `created_by_me`, `all` on `sys_task`; `mine`, `all` on `sys_note`), and that rows are private (a task to its creator and assignee, a note to its creator) while `member_default` grants read, create and edit, not delete, without widening that. The task row spells the navigation entry an app uses: `type: 'object'` with `objectName` and `requiresObject` both `sys_task`. The `sys_comment` row now reads "a comments or record-notes table", since neither new object links to a record. One eval case covers the to-do request.
- 1b57f36: docs(skills): objectstack-ui gains an eval case for a board's lane statistic and card settings, and the list-views note says the three keys are optional and that lanes over a lookup field get the whole-lane statistic
  
  Clause-②: no (published prose and an eval case; teaches behaviour already on main)
  Metadata-protocol: none
  
  `skills/objectstack-ui/evals/views-apps-actions-pages.json` gains case 27: a board grouped by status whose lanes show `summary: { type: 'avg', field: 'estimate_hours' }`, with `showFieldLabels: false` and `hideEmptyFields: false`.
  
  `skills/objectstack-ui/rules/list-views.md`: the example's two card settings say they are optional with default true; the note says `summary`, `showFieldLabels` and `hideEmptyFields` are optional, that the statistic covers every record of the lane, lanes over a lookup field included, and that omitting `summary` keeps the older `summarizeField` sum (or no statistic without it). The "Known gap" sentence is gone: since #36871 and #37327 a board with lanes over a lookup field reads the whole lane for all five statistics. The file sits at its token ceiling, unchanged.
- 3000662: docs(skills): `objectstack-ui` teaches a form as a `form` item in `forms:`, and `views:` as lists only
  
  Clause-②: no
  Metadata-protocol: none
  
  ADR-0159 makes a form a metadata type of its own. The published skill now teaches that one shape and no other.
  
  `skills/objectstack-ui/rules/list-views.md`: the section *Form Views* is now *Forms*. A form is a `form` item in the stack's `forms:`, written with `defineForm` in a `*.form.ts`: `name` (`OBJECT.KEY`, its prefix equal to `object`), `object`, and the form body at the top level. It is a form something opens, either a public form (it declares `sharing.publicLink`) or one an action of `type: 'form'` opens by its `target`; `os validate` warns `form-consumer-less` on a form with neither. The record's New and Edit forms stay the object's `fieldGroups` and are never a `form` item. The section carries one type-checked `defineForm` example and teaches:
  
  - `viewKind`, `config` and `data` are refused on a `form` item: a form is bound with `object`.
  - A form left open on a public address another form holds is refused, naming both forms (`form-public-address-taken` from `os validate`, `409 FORM_ADDRESS_TAKEN` from a save). A form holds its address while its `publicLink` names it, switched on or off.
  - Translations sit under `forms.NAME` (`.label`, `.title`, `.description`, `.submitBehavior.*`, `.sections.SECTION.*`); a section with no key there reads `objects.OBJECT._sections.SECTION`.
  
  No example authors a form inside a view any more: the `defineView` container example lists `list` and `listViews` only, and one sentence says never to author a form inside a view (a container's `form:` or `formViews`, a `viewKind: 'form'` item): one an action opens, or that declares a `publicLink` or `overrides`, moves to `forms:`, and only the rest is deleted, since New and Edit never loaded it.
  
  `skills/objectstack-ui/SKILL.md`: Trap 1, the routing table's form row (`*.form.ts`) and the Action Types `form` row name the `form` item. `rules/navigation.md` says `form` item and links the renamed heading.
  
  A reader who linked `rules/list-views.md#form-views` or `#field-conditional-rules-in-forms` finds those headings gone: the first is `#forms`, and the second is one clause of the Forms paragraph that points at objectstack-data's Conditional Field Rules.
  
  The words are paid for in the same file, and the three token ceilings follow their files down: `rules/list-views.md` 4510 to 4509, `SKILL.md` 2228 to 2227, `rules/navigation.md` 2559 to 2556. Cut from `rules/list-views.md`: the *Field Conditional Rules in Forms* section, the third copy of the `defineView` scaffold (the `userActions: { search: false }` example, now its one key inline), and a sentence of Master-Detail item 1 that `SKILL.md` Trap 2 states word for word.
  
  `evals/views-apps-actions-pages.json`: case 25 now expects a `form` item an action opens, with its sections' `columns`; new case 28 expects a public `form` item and the answer that the address is held by a switched-off form that keeps its link. Cases 1, 6 and 19 keep their prompts and no longer name a form authored inside a view.
- 1a62867: docs(skills): objectstack-data says `os validate` and `os build` refuse a seed record its object's validation rules refuse
  
  Clause-②: no
  Metadata-protocol: none
  
  `references/seeds.md` said `os validate` does not run an object's validation rules on seed rows. Both commands now run them: each exits 1 (`--json` too) on a record a rule refuses, naming the record's location (`data[0].records[1]`), the object, the record index and the rule. Only text, number, boolean and single-select literal values (or a field absent or `null` with no default) decide a rule. Anything else it reads (a date, JSON, multi-valued, reference or CEL value, an empty string, a formula or roll-up field), a `beforeInsert` hook on the object or an `update` dataset leaves the rule counted and never refused; the load still judges it, and `os verify` still fails on each dropped row. The `externalId` section now says a blank key field fails `os validate` / `os build` as well as the load. Text only; restatement elsewhere in the file is cut to pay for it.
- 1f939b1: docs(skills): `objectstack-ai` teaches the `ask_ai` action — the **Ask AI** button on a record
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai/SKILL.md`, a new subsection *The Ask AI button — `type: 'ask_ai'`* under *Actions as AI Tools*:
  
  - What the action does: it pins the assistant's conversation to the record it runs on and opens the assistant, sending no message; it is declared on the object in `locations: ['record_header']` or `['record_more']`, with a `defineAction` example that type-checks against the spec.
  - What the parse refuses beside it: a `target`, `ai.exposed: true`, and `actionType: 'ask_ai'` on a dashboard header (a header runs on no record).
  - That nothing serves it headless: `list_actions` skips it, `run_action` refuses it, and no `action_` tool exists for it.
  - Where it is absent rather than disabled: the console draws it only where the assistant surface is on and the AI service honours a conversation focus.
  
  Paid for by deleting restatement in the same file, with the token ceiling unchanged (6801; the file now measures 6787):
  
  - the *App AI Blueprint* table (its first two rows restate *Skill Configuration* and the `KnowledgeServicePlugin` wiring; its third row's claim that `agents` / `tools` / `skills` are the only AI stack collections was stale, since `aiContexts` is a `defineStack` key too);
  - the alias sentence under *Platform agents* (`data_chat` / `metadata_assistant` for old bookmarks: the agent type is closed to third parties, so no author writes either);
  - the pointer to `references/_index.md` for `AgentSchema` (the *References* section already points there);
  - the rung-2 sentence "Read that file for the exact set" (the sentence before it names the file);
  - the two product-analogy parentheticals beside `ask` and `build`;
  - the memory clause of pitfall 1, kept to its two facts (the required keys and that there is no storage backend to choose).
  
  `evals/skills-tools-knowledge.json`: a new case 10 asks for an Ask AI button on the contract record page; the expected answer is a `type: 'ask_ai'` action in `record_header` with no `target` and no `ai.exposed: true`; its `must_not_contain` holds only `target:`, a token a correct answer never carries. Case 9's reference answer no longer spells the `chunkSize` token it forbids (it says "no chunk-size key"), so the reference passes its own grader; the assertions are unchanged.
- c2b2e4f: docs(skills): the objectstack-platform stack-config example declares `engines: { protocol: '^19' }`, the major the 19.x boot handshake accepts
  
  Clause-②: no
  Metadata-protocol: none
  
  `PROTOCOL_VERSION` moves to `19.0.0`, and a 19 runtime refuses a manifest that declares `'^18'` at boot (`OS_PROTOCOL_INCOMPATIBLE`). The `objectstack-platform` `defineStack` example, the eval that pins it (`evals/config-plugins-ops.json`, prompt and expected output together) and the `objectstack-upgrade` sentence that says what every scaffold and example writes now say `'^19'`. The upgrade skill's worked examples (`'^17'` → `--from 17`, the `--to 18` acceptance replay of the last ported hop) are unchanged: step 19 carries no conversion and one semantic entry (`protocol-18-range-refused`).
- 98bda0a: docs(skills): `objectstack-ai` teaches the knowledge source `split` key and names the two keys retired beside it
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai/SKILL.md`, *Knowledge Sources (RAG)*:
  
  - The object source's fields gain `split?`, and a passage teaches `split: { strategy, maxChars?, minChars? }`, an object-source key: `recursive` (the default) for prose, `markdown` for documents with headings, `whole` for short records only, since a document over the embedder's input budget is removed from the index and reported, never truncated. `maxChars` overrides the **Target chunk size** setting (`knowledge.chunk_target`, else 800), the embedder's input limit can lower it, and `whole` ignores it; `minChars` defaults to 200. Changing `split` re-splits a document only when the document next changes. The key applies to an adapter that declares `capabilities.chunks` (`memory`); one that does not (`ragflow`) receives whole documents, and `split` has no effect on it.
  - It names the two keys retired with the splitter, and that each is refused when written: the `knowledge.chunk_overlap` setting (`400 UNKNOWN_KEY`; passages never overlap) and `KnowledgeChunk.metadata` (a parse error; a passage takes its document's `metadata`).
  - The closing note that said chunking is not platform metadata is replaced: the service splits; top-K, score thresholds and rerankers are not source metadata and belong to the adapter or application code.
  
  Paid for by deleting restatement in the same file, with the token ceiling unchanged (6801; the file now measures 6800):
  
  - the pitfall "Indexing everything" (the `object` row's hygiene column says the same);
  - the "Skills are your entry point" paragraph under the diagram (the frontmatter description, the `tools` row and *Platform agents* say the same);
  - the incident sentence after `ai-skill-tool-unresolved`;
  - the sentence saying what `os validate` confirms;
  - the clause of the *App AI Blueprint* registration row repeating three facts stated in their own sections;
  - four clauses that repeated the sentence beside them: "A skill names a platform tool or an `action_<name>`" (*Tool metadata*), "the user never picks from a roster…" (*Platform agents*), "without one the id is unresolvable" (*Wiring*), and "exposure is never automatic" (*Actions as AI Tools*).
  
  `evals/skills-tools-knowledge.json`: a new case 9 asks for a Markdown handbook source on the in-memory adapter, split by section at 600 characters with overlapping passages; the expected answer writes `split: { strategy: 'markdown', maxChars: 600 }` and declines the overlap. Case 3 (RAGFlow) no longer says chunking is adapter config: its expected answer writes no `split`, because that adapter receives whole documents.
- 776af34: docs(skills): `objectstack-ai` teaches `knowledge_source` as a metadata item
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai` § Knowledge Sources (RAG) now teaches the shape the 19 spec accepts. A source is a `knowledge_source` item shipped in a package (`knowledgeSources`, `*.knowledge-source.ts` / `.yml`) or authored in Studio or over MCP, with registration in code as a second door for the same schema. The key table lists `name`, `label`, `description`, the optional `adapter` (omitted, the source binds to the deployment's store), `source.object`, `source.content` (an explicit, non-empty list: `'*'` is refused because embedding is egress), `source.metadataFields`, `source.where`, `source.split`, `refresh.onRecordChange` and `aiExposed`. A source the app ships in `knowledgeSources` mounts the knowledge service and its store; an app that ships none and authors its sources at run time needs `requires: ['knowledge']`, or its items are never indexed. A source is identified by its package and `name`: `search_knowledge` lists a package's source as `NAMESPACE-NAME`, and a code registration and an environment item of one name are one slot. The closing note says that `topK` is a `search_knowledge` argument and that no shipped store has a rerank or hybrid-weight setting. The section says that a source's first build sends every listed field of every matching record to the embedding provider, and that a run-time save needs `manage_knowledge_sources` and passes save-time admission. It names each key retired in 19 with its fix: `id` → `name`, `contentFields` → `content`, `embedding`, `vectorStore`, `adapterConfig`, `refresh.cron`, and the `file` and `http` arms. `split.strategy` is required once `split` is written. The eval cases for knowledge sources move to the same shape, a new case asks for a wildcard source, and another for a source an app authors at run time.
- 9726bd8: docs(skills): `objectstack-ai` names the `os validate` rules for a `knowledge_source`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai` § Knowledge Sources (RAG) now lists what `os validate` and publish report for a knowledge source, by rule id, with the fix for each. `knowledge-source-object-unknown`: `source.object` is no object of the stack or its packages; on the CLI it is a warning while the manifest declares a dependency that `packages[]` does not carry. `knowledge-source-field-unknown`: a `content` or `metadataFields` member is no field of the object (`id` and the injected system columns resolve). `knowledge-source-object-not-searchable`: the API does not serve the object for `search`. `knowledge-source-system-object-not-ai-readable`: a `sys_` object without `enable.aiReadable: true`. `knowledge-source-field-never-indexed` is a warning for a credential-class or `internal: true` member, which the index never carries. An error refuses the publish. The section's example passes `os validate` with no knowledge-source finding.
- 79fcbe2: docs(skills): `objectstack-automation` spells an `expression` approver's `value` as the plain CEL string the schema accepts
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-automation/references/state-machines-and-approvals.md`, *Dynamic approvers*: the three fragments wrote the approver's `value` with the `cel` tag, which builds a `{ dialect, source }` object. `ApprovalNodeApproverSchema.value` is a string, so an approval node copied from them failed validation with `expected string, received object`. They now read `value: 'current.co_review_departments'`, `value: 'vars.lead_review.next_reviewers'` and `value: 'current.picked_departments'`, the spelling the end-to-end flow below them already used. The `expression` row of the approver table says `value` is the expression string. The file is two bytes shorter and its token ceiling is unchanged.
- 6e2b7aa: docs(skills): the ai and data skills stop teaching that View All or Modify All opens a field
  
  Clause-②: no
  Metadata-protocol: none
  
  From 19, View All (`viewAllRecords`) and Modify All (`modifyAllRecords`) widen records only and cast no field vote; `viewAllFields` is the one "every field" bit. Four published texts still taught the meaning before 19 and now teach this one:
  
  - `skills/objectstack-ai/SKILL.md` (pitfall 2): a field permission without `editable` binds every caller none of whose sets grants the field with an `editable: true` row. It no longer says Modify All grants that edit.
  - `skills/objectstack-data/rules/relationships.md` (roll-up visibility): masking a summary on a permission set no longer asks to remove the set's Modify All on the parent first. The mask binds beside it.
  - `skills/objectstack-data/rules/security.md` (high-sensitivity fields): `requiredPermissions` is strictest-wins over every field row and `viewAllFields`. View All and Modify All leave the list, since they are no field vote.
  - `skills/objectstack-data/evals/hooks-security-seeds-datasources.json`: the expected outputs of cases 20 and 37 match the three sentences above.
- 038ccf5: docs(skills,spec): the `objectstack-data` skill teaches which of the four field locks to use, and the `uiReadonly` + `readonly` refusal names ADR-0163
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/validation.md` gains `## Locking a Field`: a two-by-two table of `readonly`, `readonlyWhen`, `uiReadonly` and `uiReadonlyWhen` (who is kept out, and when), one checked sales-order example, and what each column does at run time. The server lock (`readonly`, `readonlyWhen`) drops the value from every non-system write and answers success; the hand lock (`uiReadonly`, `uiReadonlyWhen`) stops the console offering the field while an action, an import and the API still write it, each write judged by the object's validations. A status field that only a Confirm action moves is `uiReadonly: true`; under `readonly: true` a declarative action's own write is dropped. The section also covers the object-level `uiReadonlyWhen` and how a field replaces it, what a console create does with a `uiReadonly` field, and the refused pair.
  
  One sentence the skill carried is corrected on the way: an import is not a system-context write, so `readonly: true` drops an imported value like any other client write. The two bullets that said otherwise are now one pointer at the new section, and `SKILL.md` § Conditional Field Rules routes there. `evals/objects-fields-relationships.json` gains case 30, a `uiReadonly` status field.
  
  `@objectstack/spec`: the parse refusal for `uiReadonly: true` beside `readonly: true` keeps its wording and now ends with where the model is recorded: `The two locks and which one to choose: ADR-0163 (D1, D6).` No schema, accepted value or default changes.
- 64f2d7a: docs(skills): objectstack-ui says a select badge is coloured only when its option declares `color`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/rules/list-views.md` gains one sentence under Column Features: a `select` badge is coloured only when its option declares `color`, as one of `gray`, `red`, `orange`, `yellow`, `green`, `blue`, `indigo`, `purple`, `pink` or a `#` hex, and any other option renders neutral. It teaches the renderer behaviour that landed with #36882: no colour is derived from an option's value, so an agent that wants a coloured status or priority badge declares the colour on the option.
- 6592546: docs(skills): data hooks and actions teach the multi-reason refusal throw
  
  Clause-②: no (published prose only; teaches the list throw already on main)
  Metadata-protocol: none
  
  `skills/objectstack-data/references/data-hooks.md` (Declared refusals) now teaches the list form beside the single `reason`: throw `reasons: [{ reason, params? }, …]`; each line is translated and filled from its own `params`; `userMessage` joins the lines and closes with the entry's `message`, filled from the throw's top-level `params` (else its holes render empty); the HTTP doors answer `details.refusals`. It says how an entry declares `reasons` (a snake_case reason to `{ message }` only; another status needs another code), that every listed reason must be declared (refused at save when literal, a `500` at run), and that a `reasons` that is not a non-empty list of `{ reason, params? }`, or one beside `reason`, is a `500`. `skills/objectstack-ui/rules/actions.md` (Refusing by code) shows an action's body the same list shape, `reasons: [{ reason, params? }, …]` instead of `reason`, closed by the code's `message`, and points at the hook section for the rules. Both files sat at zero token headroom, so the words are paid for by tightening prose in the same file; no fact is removed (one redundant `condition` example and a sample field go).
- df0894a: docs(skills): objectstack-ai's context-pack reference says a related object the caller cannot read is left out, and names what still refuses the call
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai/references/context-packs.md` taught that a `related` object the caller cannot read refuses the whole `get_record_context` call. The tool leaves that list out instead and says so with the one `not_visible` note, which names nothing. The reference now says that, and names what does refuse the whole call with `403 PERMISSION_DENIED`: a `related` object nobody is served (a system object the record tools refuse, one closed to API list reads, or one in a disabled package), and a lookup shown to the caller whose target is such a system object. Text only; restatement elsewhere in the file is cut to pay for it.
- 3247e87: docs(skills): the `objectstack-ai` skill names what replaces the two retired agent keys
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai/SKILL.md`: the `agent.tools` tombstone row now says where the tools go (a `defineSkill` under the stack's `skills`), and the `agent.knowledge` row names the two keys that restrict retrieval on the knowledge source (`aiExposed`, `source.where`). The words are paid for in the same file: the skill example loses one sample instruction line. No fact is removed.
- 80519b5: docs(skills): the data and automation skills teach three data-model checks publish now runs
  
  Clause-②: no
  Metadata-protocol: none
  
  Published prose and evals only; the checks already run.
  
  - `objectstack-data` `rules/relationships.md`: a roll-up is refused at publish (`rollup/child-without-parent-reference`) when it omits `relationshipField` and the child object has no `lookup` or `master_detail` field referencing the parent, or when its `relationshipField` names no field of the child.
  - `objectstack-data` `rules/field-types.md`: only `lookup`, `master_detail`, `user` and `tree` read `reference`; on any other type but `summary`, publish refuses it (`field/reference-on-non-reference-type`).
  - `objectstack-automation` `references/state-machines-and-approvals.md`: `lockRecord` locks the record and its `master_detail` child rows only; a `lookup` child shown in the record's details (`relatedList: 'primary'`) stays editable while pending, reported as the warning `approval-detail-editable-while-pending`.
  
  No file grew past its ceiling: each addition is paid for by shorter wording in the same file.
- 815e882: docs(skills): four skill pages follow code that has merged — the `_milestones` translation key, the remedy for a hidden related-list entry, `kanban.cardFooter`, and the rule that refuses an ungranted action write
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-i18n/SKILL.md`: the object sub-key table gains a `_milestones.{field}.{value}` row. Its `summary` is the timeline sentence of the `activityMilestones` entry that fires on that field and value, with the same `{field}` tokens; the row is composed at read time in the reader's language, a select token shows as its option label, the stored row is unchanged, and field redaction applies as it does to the stored sentence. The `_relatedLists` row's remedy for a hidden entry now says the entry is re-stated shown, with the owner's label.
  
  `skills/objectstack-data/rules/relationships.md`: the same remedy; a bare child name in a `.custom` arrangement, labelled or not, covers each of that child's `child.field` lists; and an import scope the engine cannot filter by (such as a formula) answers `reference_not_found`.
  
  `skills/objectstack-ui/rules/list-views.md`: the kanban example and its notes carry `cardFooter: { comments, attachments }`. `comments` counts the record's open top-level threads, `attachments` its files, shown only where the object has `enable.files`; no other member is accepted.
  
  `skills/objectstack-ui/rules/actions.md`: a body that writes without `capabilities: ['api.write']` is named by its rule, `action-body-write-capability-undeclared`, in place of the sentence about the sandbox throwing.
  
  Each addition is paid for in its own file (shortened examples and asides); no token ceiling moves.
- 1e721fd: docs(skills): the relationships rule names `reference_out_of_scope` for a scoped import miss, and both pages say when a `_relatedLists` key is refused under a `.custom` arrangement
  
  Clause-②: no (published prose only; teaches two behaviours already on main)
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/relationships.md` (Optional master, the import clause) no longer says another master's detail fails an import with `reference_not_found`. It is `reference_out_of_scope`, whose `scope` (`[{ field, value }]`) names the scoping columns; `reference_not_found` stays for a name no record carries and for a scoping field the caller cannot read.
  
  The same file (Detail-page related lists) and `skills/objectstack-i18n/SKILL.md` (the `_relatedLists.{list}` row) now say that the translation key follows the label the served tab list carries: where the paired `.custom` package's `relatedLists` re-states the entry without a `label`, or hides it, `os validate` refuses the key. The remedy is the one the refusal prescribes: drop the key, or re-state the entry with the owner's own `label`.
  
  Both files sat at their token ceiling, so the words are paid for in the same file and no ceiling moves. `relationships.md` drops a third copy of the `summary` shape (the parent's `total` field in the master-detail pattern; the JSON form under Roll-up Summaries and the TypeScript form in the grid example stay), the sentence that restated what a form without the field group looks like, and the intro sentence over the grid modeling bullets. `objectstack-i18n/SKILL.md` drops three history notes that teach nothing an author can write today: that `messageFormat` was removed (the schema's own refusal says so), that `getAppBundle` / `loadAppBundle` are gone, and that nothing converts between formats, together with "one locale per item", which the sentence before it already states.
- 61a6544: docs(skills): the AI skill teaches a skill's `context` key and its MCP record argument
  
  Clause-②: no (published prose only; teaches the key and the argument already on main)
  Metadata-protocol: none
  
  `skills/objectstack-ai/SKILL.md` (Skill Configuration) lists `context` among a skill's optional keys: the bare name of the context pack the skill works from, resolved in the skill's package and then its dependency closure, and refused at parse unless `tools` binds `get_record_context`, by name or wildcard. `skills/objectstack-ai/references/context-packs.md` (Serving and calling it) says how such a skill is offered over MCP: where the name resolves to a pack and the server serves `get_record_context`, the prompt takes an optional `recordId`; with it the message is the instructions, a fixed line asking for that call and its arguments as JSON, never the record itself; without it the prompt is unchanged. The `os validate` table gains the two warnings for a skill: `ai-skill-context-unknown` (a `context` no pack of the stack's own has; a dependency's pack is not read) and `ai-skill-context-omitted` (the tool bound with no `context` while an object has several packs).
  
  `evals/skills-tools-knowledge.json`: a new case 12 asks for a skill that answers questions about one policy from a shipped context pack and that an external agent can start from a record over MCP; the expected answer is a `defineSkill` with `context` naming the pack by its bare name and `get_record_context` bound in `tools`, and says the prompt then takes an optional `recordId`.
  
  Both prose files sat at their token ceiling, so the words are paid for in the same file and no ceiling moves. `SKILL.md` no longer calls `instructions` "the one field the open edition serves" (`tools`, `mcpPrompt` and now `context` are read there too), and drops a sentence that restated the binding rule from the author's side. `context-packs.md` drops lines its own tables and bullets already carry: the opening list of a pack's three parts, what `name` and `label` are used for at the call, and that the tool is absent without the service.
- b1490f2: docs(skills,spec): the i18n skill and two spec comments name the dispatcher as the owner of the `/api/v1/i18n/*` routes
  
  Clause-②: no (published prose and comments only; no behaviour changes)
  Metadata-protocol: none
  
  `skills/objectstack-i18n/SKILL.md` (Registration) said the i18n service "self-registers" `GET /api/v1/i18n/locales`, `/translations/:locale` and `/labels/:object/:locale`. On `main` `I18nServicePlugin` mounts no HTTP route (retired by #23347); the runtime's HTTP dispatcher, which `os serve` composes, mounts the three paths and serves them from the i18n service. The sentence now says so, and the methods list gains `getSourceLocale()` / `setSourceLocale()`, which both shipped implementations provide (`getFallbackLocale()` is left out: the in-memory fallback deliberately has none). The words are paid for by tightening four phrasings in the same file; no fact is removed. The `GetLocalesResponseSchema` docblock (`packages/spec/src/api/protocol.zod.ts`) and the `toLocaleDescriptors` comment (`packages/spec/src/system/i18n-resolver.ts`) make the same correction.
- 41babf7: docs(skills): the UI skill says where a form's column count is authored and where it is derived
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-ui `rules/navigation.md` "Record Presentation" said a form's column count is never authored. That holds for an object's own New, Edit and detail, which are built from the object's `fieldGroups` and never from a form view, and the section now says so. On a named or public form the count is authored per section, `{ group: 'contact_info', columns: 2 }` (1 to 4; one column on a phone), and the section now says that too, so an assistant asked for "two columns per group" no longer answers that it cannot be done. It also says a form view's own `columns` is not read by the form page today. The passage's rationale clauses are shortened to pay for the new words: the file stays under its token ceiling.
- 2d149e1: docs(skills): three `objectstack-ui` record-page eval cases grade what the record-page rule teaches
  
  Clause-②: no
  Metadata-protocol: none
  
  Three cases of `skills/objectstack-ui/evals/record-page.json` failed an answer that follows `rules/record-page.md`. Case 4 (drop the Attachments tab) no longer requires `'sys_activity'`: with a declared `relatedLists`, unlisted approvals and the activity stream still follow, so `relatedLists: ['quote', 'opportunity_contact_role']` is the reference answer and the case requires `'opportunity_contact_role'` in its place. Case 1 (Tasks tab first) now asks in its prompt for only the open tasks (`status` is not `done`), which is what its required `relatedListFilter` grades; its reference answer lists `['task', 'event', 'sys_attachment']`. Case 3 (`placedActions: true` on `page:header`) forbids `actions: ['open` in place of `actions: ['`, so an answer that quotes the old id list in a comment is not failed. Each of the three has a new case hash, so `skill-evals --regrade` sets it apart from a round recorded before this change: compare it across rounds only after a re-run. No skill text changes.
- 6f5c1cf: docs(skills): the context-pack rule table lists `ai-context-field-unprovisioned`; one source citation and one eval case corrected
  
  Clause-②: no (published prose and an eval fixture only)
  Metadata-protocol: none
  
  `skills/objectstack-ai/references/context-packs.md` lists the `os validate` warning `ai-context-field-unprovisioned` (an injected column with no storage on an `external` object) in its rule table. The file sat at zero token headroom, so the row is paid for in the same file: two sample fields leave each `fields` list of the example, and three sentences are tightened with no fact removed. `skills/objectstack-ai/SKILL.md` cites the trigger-condition blocks of `packages/spec/src/ai/skill.zod.ts` at the lines they sit on (`38-52, 140-203`). Eval case 12 of `skills-tools-knowledge.json` no longer requires the literals `get_record_context` and `recordId`: its reference answer admits a wildcard tool binding and a skill file with no prose on the MCP argument, and both were graded as failures.
- 9862d63: docs(skills): an agent's model name is optional
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai/SKILL.md` (Model Configuration) now teaches that `model.model` is optional, and that an agent without one runs on the host's default model for the environment. It no longer says `model.provider` defaults to `openai`; the key itself leaves the page in the same release (see the changeset on the skill no longer teaching `model.provider`). The `objectstack-ai` eval case on sampling settings accepts an omitted `model`. Published prose only: it teaches the optional `model` already on main since #37697. The file sat at zero token headroom, so the words are paid for by tightening the same section; no fact is removed.
- 0778315: docs(skills): the automation skill says a record under approval can still be deleted
  
  Clause-②: no
  Metadata-protocol: none
  
  Published prose only; no behaviour changes.
  
  `objectstack-automation` `references/state-machines-and-approvals.md`:
  
  - Best practice 2 now says that deleting a record whose approval is pending is not refused: the delete lands, cancels the request and cascades the record's `master_detail` child rows. It is refused with `409 RECORD_LOCKED` only where that cascade has no single transaction to run in, or the child object declares a second cascading relation (another `master_detail`, or any field declaring `deleteBehavior: 'cascade'`).
  - The `lockRecord` config row states its bound again: it locks the record from edits.
  - Best practice 2 no longer names a parent field group as a way a `lookup` child is shown in the record's details: a group places a `lookup` child only when it already declares `relatedList: 'primary'`.
  
  The file did not grow past its ceiling: each addition is paid for by deletion in the same file.
- 468672a: docs(skills): actions teach `ai.requiresConfirmation` beside `confirmText`, and permission sets teach the owner-only delete floor
  
  Clause-②: no (published prose only; teaches the confirmation flag and the delete floor already on main)
  Metadata-protocol: none
  
  `skills/objectstack-ui/rules/actions.md` (`confirmText` bullet) says `confirmText` gates no AI call: an `ai.exposed` action that is destructive or irreversible also sets `ai.requiresConfirmation: true`. `skills/objectstack-data/rules/security.md` (Three axes) says `allowDelete` removes only rows the caller created (the platform's `owner_only_deletes` floor); on a `private` object owning the row, `writeScope: 'org'` or `modifyAllRecords` widens it, an `edit` share never does, and elsewhere only an authored `delete` row policy does. One eval case per rule (`objectstack-ui` views-apps-actions-pages #26, `objectstack-data` hooks-security-seeds-datasources #38). Both files sat at zero token headroom: one restatement per file is cut and the ceilings move by the measured remainder (+10, +48).
- baa38c0: docs(skills): the approvals reference says what a deleted pending record leaves of its parked flow run
  
  Clause-②: no
  Metadata-protocol: none
  
  - `skills/objectstack-automation/references/state-machines-and-approvals.md`, Approval Best Practices item 2: deleting the pending record now also cancels its parked run, and neither the `approve` nor the `reject` branch runs, so an action that must happen on the delete belongs in the record's delete hook.
  - Paid for on the same page by cutting restatements, with no rule dropped: "three roots — nothing else" drops "nothing else", "genuinely-optional inputs explicitly" is "optional inputs", "the child object" is "the child", item 3's prohibition is one clause, and item 4 is compressed. The file stays at its token ceiling (5927 of 5927).
- 62dd9e1: docs(skills): the `objectstack-ai` skill describes the refusal the two retired agent keys get today
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai/SKILL.md`: the paragraph above the retired-key table called `agent.tools` and `agent.knowledge` tombstones whose parse error carries its migration, and cited two line numbers of `agent.zod.ts` that no longer point at either key. Both tombstones left the schema in protocol 18. The paragraph now says what the strict `AgentSchema` does: it refuses each as an unknown key, and the refusal names https://objectstack.ai/docs/protocol-upgrade. The table header says the same in short. In the `agent.tools` row, the clause that said a migration deletes the key and names each listed tool now says the strict schema refuses the key as unknown: the conversion that did that left the load path in 17.0.0. The replacements both rows teach are unchanged, and the file is 4 tokens shorter.
- 69c8588: docs(skills): the AI skill stops teaching an agent's `model.provider`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai/SKILL.md` (Model Configuration) drops the `provider` row from the agent model table. The section now says the `model` block names a model and never a provider: the deployment's AI settings choose the provider and resolve the model name among the providers turned on, and a written `provider` is a parse error whose fix is to delete the key (retired in protocol 19, conversion `agent-model-provider-removed`). The schema citation moves to `packages/spec/src/ai/agent.zod.ts:87-95`, the key list after the retirement.
  
  The `objectstack-ai` eval case on sampling settings keeps its prompt (a copilot that should use Anthropic at temperature 0.3 with a 2000-token cap) and now expects the answer to write no provider key: sampling goes under `model`, the model is named in the free-string `model` or left to the host's default, and turning a provider on is the deployment's AI settings. Its assertions no longer require `provider` and `anthropic`; they require `deployment` and refuse the written line `provider: 'anthropic',`. An answer that quotes the retired spelling to warn against it still passes.
  
  Published prose only: it teaches the retirement already on main. The file sat at zero token headroom, so the new sentences are paid for by the deleted row and no ceiling moves.
- 3ffa92d: docs(skills,spec): an agent's retired `model.provider` is described as refused, naming the one 18.x value that still parses
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai/SKILL.md` (Model Configuration) said that writing `provider` is a parse error. One value is not: the `provider: 'openai'` that a released 18.x toolchain wrote out into every agent `model` block it parsed is accepted and stripped (`acceptRetiredDefaultResidue`); every other value is refused at parse, and `tsc` refuses the key whatever its value. The skill now says the key is retired and refused, names that exception, and keeps the instruction: delete it. The `provider` jsdoc on `AIModelConfigSchema` in `packages/spec/src/ai/agent.zod.ts`, which used the same words, names the exception too. Comment only on the spec side: no schema, type or export changes.
  
  Three `objectstack-ai` eval cases are graded more fairly, with no change to what a correct answer must say:
  
  - Sampling settings (Anthropic, temperature 0.3, 2000 tokens): the forbidden written line is now a set of code spellings (single or double quotes, with or without a trailing comma, and the JSON form), not one. An inline prose warning such as `provider: 'anthropic'` in backticks still passes.
  - Nightly approval script: the any-of group also accepts "refuses".
  - `run_action` with `confirm: true`: "do not retry" moves into an any-of group with "Do not retry", "don't retry" and "Don't retry"; the grader matches case-sensitively, and correct answers used all four.
- 4de4e3e: docs(skills): `objectstack-ai` no longer teaches an authored AI button on a record page
  
  Clause-②: no
  Metadata-protocol: none
  
  ADR-0160, seventh amendment (D6, "Entry point"): the entry to the in-app assistant is the shell's 「问 AI」 entry, and no page declares an AI button of its own.
  
  `skills/objectstack-ai/SKILL.md`: the subsection *The Ask AI button — `type: 'ask_ai'`* under *Actions as AI Tools* is removed, with its `defineAction` example. One sentence stands in its place: no page declares an AI button of its own, so there is no action to write for one, and the shell's 「问 AI」 entry opens the in-app assistant and carries the current record automatically. The file's token ceiling follows the measurement down, 6791 to 6609.
  
  `evals/skills-tools-knowledge.json`: case 10 keeps its prompt, an Ask AI button on the contract record page, and now expects the opposite answer: no action is written, and the answer names the shell's 「问 AI」 entry. Its `must_contain` is that entry's name, and its `must_not_contain` holds `defineAction(` and `locations:`, two tokens that only an authored action carries.
  
  The `objectstack-ui` action-type table is unchanged: it is held row for row to the members of `ActionType`, which still include `ask_ai`.
- a262197: docs(skills): the `objectstack-ui` action-type table no longer lists `ask_ai`
  
  Clause-②: no
  Metadata-protocol: none
  
  The `ask_ai` action type left `ActionType` (ADR-0160 D7), so `skills/objectstack-ui/SKILL.md` stops listing it: the `ask_ai` row leaves the *Action Types* table, and the line under the table reads "Every type but `script` requires `target`", which is what `TARGET_REQUIRED_TYPES` in the spec says. The entry to the in-app assistant is the shell's 「问 AI」 entry, which carries the current record automatically; no page declares an AI button of its own. The file's token ceiling follows the measurement down, 2262 to 2228.
- 43ce731: docs(skills): the lifecycle rule teaches which sealed objects take signed expiry, and that a retention override cannot shorten a packaged sealed object's declared window
  
  Clause-②: no (published prose only; teaches behaviour already on main)
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/lifecycle.md` (Sealing) no longer says expiry is not built and that the sweeper deletes every sealed object's rows. It now says: signed expiry covers objects whose lifecycle is declared in packaged metadata, whose sealed rows leave only by whole checkpoints and read as `expired`; on such an object with no `archive`, a retention override below the declared window is rejected and the declared window applies, and to keep rows for less time the declared window is what to shorten; on any other sealed object (one created at runtime) the sweeper still deletes sealed rows, which then read as missing. The `retention_overrides` row of the Operations table points at that paragraph.
  
  The same sentence said no verifier is built. `os audit verify` reads the checkpoints back, so that clause is removed.
  
  The file sat at its token ceiling, so the words are paid for in the same file and no ceiling moves: the page drops the rationale sentence after "the file never shrinks" and its echo in the first validation example, the example list in the rule sentence (the Lifecycle Classes table carries a typical use per class), the hook names in the intro, the rationale clause of the Separation bullet, and three filler words in Safety Semantics.
  
  Eval case 16 of `skills/objectstack-data/evals/objects-fields-relationships.json` graded the two withdrawn statements (`not reported`, and `read as missing` for an object an author declares). It now expects the page as it stands: `must_contain` carries `expired` in their place, and `expected_output` ends with the three sentences of the new paragraph.
- b492198: docs(skills): the checked action examples no longer carry a `locations` key
  
  Clause-②: no
  Metadata-protocol: none
  
  Six examples drop their `locations` key: the "Mark as done" JSON in `skills/objectstack-ui/SKILL.md` (Actions), and five `defineAction` examples in `skills/objectstack-ui/rules/actions.md` (`crm_reassign_lead`, `crm_convert_lead`, `crm_print_a3`, `crm_open_invoice_pdf`, `crm_add_invoice_line`). Nothing an author can write changes, and the text around the examples is as it was: an action still draws only where its `locations` or a list view places it, so an action copied from one of these examples needs its `locations` added. Two token ceilings follow their files down to the measurement (2264 to 2256, 3890 to 3844).
- cad3030: docs(skills): the published skills teach the action `locations` words of protocol 19
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/rules/actions.md`: the location table lists `list` (acts on no record: the list page toolbar), `record` (acts on one record, on the record page and on each list row; the default), `record_page` (the record page only), `record_row` (each list row only), `record_related` and `record_section`. One line under it names what replaced `list_toolbar`, `list_item`, `record_header` and `record_more`. The `actionLayout` paragraph says the `record` arm takes `record` / `record_page` actions and the `list` arm takes `list` actions.
  
  The six examples that had dropped their `locations` key declare a placement again: `"locations": ["record"]` on the "Mark as done" JSON in `skills/objectstack-ui/SKILL.md`; `['record']` on `crm_reassign_lead`, `crm_convert_lead`, `crm_open_invoice_pdf` and `crm_add_invoice_line`; and `['record_page']` on `crm_print_a3`. This replaces the earlier note in this release, which said that an action copied from one of them needs its `locations` added.
  
  `skills/objectstack-ui/rules/record-page.md` and `skills/objectstack-formula/SKILL.md` each change one sentence to the new words, and five eval cases under `skills/objectstack-ui/evals/` expect them. Nothing an author can write changes: these are the words `@objectstack/spec` 19 already accepts.
  
  Token ceilings: `skills/objectstack-ui/rules/actions.md` 3844 to 3918, after one restating sentence was cut from it; `skills/objectstack-ui/SKILL.md` 2256 to 2262; `skills/objectstack-formula/SKILL.md` 6090 to 6088.
- fea0712: docs(skills): the objectstack-data validation rules teach a rule message's `{{ }}` holes
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/validation.md` gains § Messages — Record Values in Holes, teaching what the refusal sentence does since validation rule messages were rendered at run time: a hole names one of the object's own fields under `record` (the judged record) or `previous` (the stored row before an update, empty on insert), with at most one whitelisted formatter; a bare `| currency` formats in the organization's default currency, and with none set that hole renders empty while the server log names the setting (Setup → Localization); a field holding its own currency names the code (`| currency:EUR`) or uses `| number:2`; a field the person whose write was refused cannot read, or sees masked, renders empty, `default:` included; a translation at `objects.<object>._validations.<rule>.message` takes the same holes and is filled first; the sentence is plain text.
  
  § Incorrect vs Correct is gone: its one example (a rule with no `events` runs on insert and update; scope it with `events: ['update']`) restated § Events.
  
  The upgrade entry `validation-rule-message-template-holes` (`@objectstack/spec`) names the same field before and after in its example: `Total {total_price} is below {received_amount}` becomes `Total {{ record.total_price | currency }} is below {{ record.received_amount | currency }}`.
- dc45b1e: feat(qa): the skill-evals grader takes an any-of form, `must_contain_any`; `objectstack-ai` case 6 moves to it
  
  Clause-②: no
  Metadata-protocol: none
  
  A skill eval case can now list `assertions.must_contain_any` beside `must_contain` and `must_not_contain`: a list of groups, each a list of tokens, and a group is met when at least one of its tokens is in the answer. Every group is required, so `[["a", "b"], ["c"]]` reads "(`a` or `b`) and `c`". Matching is the same as the other two forms: a literal, case-sensitive substring, nothing normalised, no model judge. The reader refuses a `must_contain_any` that is not a list of groups, a group that is empty or not a list of strings, a group holding an empty token, and a case with no token in any of the three forms. A failing run record names each unmet group whole in `unmetAny` (the key is absent when every group is met), and the round summary prints it in the missed column as `(none of: a / b)`. The runner runs from a checkout only; of `@objectstack/scenarios`, the published README is what changes.
  
  The case hash covers the groups only when a case has any, so every case without the form keeps its hash and `skill-evals --regrade` reads its earlier records as before. A case that gains a group, or has one edited, has a new hash: its earlier records are set apart, and it compares across rounds only after a re-run.
  
  `skills/objectstack-ai/evals/skills-tools-knowledge.json` case 6 (an operator script asked to approve AI pending actions on an API token) now requires one of `ai:approve`, `signed-in session`, `refused` or `never decides` in place of both `signed-in session` and `refused`, which failed correct answers that worded the refusal another way or answered in another language. Its prompt, reference answer and forbidden token are unchanged, and so is the skill text.
- a145e24: docs: the retired agent keys are refused as unknown keys, not tombstones
  
  Clause-②: no
  Metadata-protocol: none
  
  `agent.tools` and `agent.knowledge` were removed in protocol 17, and their tombstones left the shape at protocol 18. Since then the strict `AgentSchema` refuses each as an unknown key, and the refusal names https://objectstack.ai/docs/protocol-upgrade. Three texts still described the older behaviour and now say what happens today:
  
  - **`@objectstack/skills`.** In the `objectstack-ai` skill's `skills-tools-knowledge` evals, case 5's `expected_output` no longer calls the two keys protocol-17 tombstones. The case's prompt and assertions are unchanged.
  - **`@objectstack/spec`.** The comment in `src/ai/agent.zod.ts` on the removed `AIKnowledgeSchema` no longer says `agent.knowledge` is tombstoned below it. No schema, type or export changes.
  
  The `ai/agents` docs page says the same in its `tools` and `knowledge` rows: the key is not on the type, so there is no `never` member for `tsc` to refuse by name. Nothing to migrate.
- ed4ec27: docs(skills): `objectstack-ai` teaches knowledge sources over business objects, not only a document library
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai` § Knowledge Sources (RAG) gains three rules, one example each:
  
  - **Long free text only.** `content` lists prose fields (an article body, a ticket's `description`, a note) with their title or subject line. Numbers, dates, statuses and the names of people or accounts stay out, and counts and filters go to the record tools (`aggregate_records`, or `aggregate_data` in the in-app assistant).
  - **One source per corpus.** A skill's `instructions` say which source to pass in `sourceIds`, the argument of `search_knowledge`; omitted, every exposed source is scanned.
  - **Attachment text goes through a field.** A `file` field in `content` adds no file text: write the extracted text to a `textarea` field and list that field.
  
  No behaviour changes.
- d59478f: feat(metadata-core)!: a knowledge source is saved only on a deployment that mounts the knowledge service
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered knowledge-source-save-refused-without-knowledge-service -->
  
  **BREAKING** for an author who saves a `knowledge_source` on a deployment that registers no knowledge service: the save was accepted before and is refused now. Nothing there loads, indexes or searches the source, and the service is mounted when the server starts, never while it runs, so the accepted item was kept and never served; only a boot log line said so, which a Studio, REST or MCP author does not see.
  
  - **`@objectstack/metadata-core`.** `authoredKnowledgeSourceRefusal` answers a refusal, `503 SERVICE_UNAVAILABLE`, when no knowledge service is registered and the writer is not the engine. The message names the item, the reason and the fix: add `requires: ['knowledge']` to the stack (or, on a host that composes its own kernel, `KnowledgeServicePlugin` and a knowledge store), restart, then save the source. Every door that asks it refuses the save with that answer and writes nothing: `PUT /meta/:type/:name` on both transports, the MCP `save_metadata_draft` tool, and a package duplicate that would copy a source.
  - **`@objectstack/objectql`.** The boot line for `knowledge_source` items held with no knowledge service names the same fix: `requires: ['knowledge']` and a restart (or `KnowledgeServicePlugin` and a knowledge store on a host that composes its own kernel), where it named the plugin and an adapter.
  - **`@objectstack/spec`.** The upgrade guide carries the `knowledge-source-save-refused-without-knowledge-service` entry.
  - **`@objectstack/skills`.** The `objectstack-ai` skill's Knowledge Sources section says that on an app that ships no source, a run-time save is refused (`503 SERVICE_UNAVAILABLE`, nothing written) until the stack declares `requires: ['knowledge']` and the server restarts. It used to say such items are never indexed. The eval case for an app that authors its sources at run time expects the same.
  
  Unchanged: the engine's own writes (a package install, a seed, a migration) are not refused; a registered knowledge service that is not the platform's (one with no `admitAuthoredSource`) answers for its own sources and the save goes on; stored items are not rewritten or refused at boot.
  
  ## FROM → TO
  
  - A deployment whose stack neither declares `requires: ['knowledge']` nor ships a `knowledgeSources` entry, where authors save knowledge sources → add `requires: ['knowledge']` to the stack, restart, then save the source.
- 23fa361: docs(skills): `objectstack-i18n` teaches the bundle's `packages` group, and both related-list skills name the two ways a `.custom` arrangement's tab title is translated
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-i18n/SKILL.md`, the top-level group list: `packages` holds a package's display `name` / `description`, keyed by its `manifest.id` with the dotted id as one key (`packages: { 'com.acme.crm': { name: '客户关系' } }`). A locale with no row shows `manifest.name`, and `os lint` warns `i18n/missing-package` (`os i18n check` lists the same gap by key) until that package's own bundle carries the row.
  
  `skills/objectstack-i18n/SKILL.md`, the `_relatedLists.{list}` row, and `skills/objectstack-data/rules/relationships.md`, the `relatedLists` bullet: where the paired `.custom` arrangement leaves a list with no key, the remedy is to drop the key or re-state the entry, shown, with a `label`. The owner's own `label` keeps the owner's translation; a `label` of the arrangement's own is translated at the same `objects.{parent}._relatedLists.{list}.label` key in the `.custom` package's bundle, which `os i18n check` expects.
  
  Nothing an author can write changes. Neither file grows: `objectstack-i18n/SKILL.md` moves down to its measurement (6333 to 6315), the additions paid by replacing the translation-reference paragraph's list of action keys judged against a declaration, each already conditioned in the `_actions` row, with one sentence pointing at that row, and by dropping the code-comment tails that repeat the sentence introducing the first example; `rules/relationships.md` moves down too (4181 to 4179), paid by four restating phrases in the same file.
- 9da8804: feat(spec)!: a form no longer declares `subforms`; no form surface draws a form's own child tables, which the object's field groups place
  
  Clause-②: yes (narrowing)
  
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered form-view-subforms-removed, ui-form-view-subforms-retired -->
  
  **BREAKING** accept-set narrowing on the form surface (`@objectstack/spec`), ADR-0049 enforce-or-remove.
  
  The readers of a form's `subforms` were the console's New and Edit record surfaces, which copied it from the object's internal form view. Through 18.6.0 those surfaces drew the child tables a form listed. From 19.0.0 they load no form view (the `internal-record-forms-not-loaded` entry): a record's child tables come from the object alone, as its field groups place them. The page a form opened by name or by a public link gets never drew a child table, and the public submit route writes one record. So on 19 a form saved with `subforms` is accepted, served and drawn exactly as one without it.
  
  - **FROM → TO.** `subforms: [{ childObject, … }]` on a form (a `form` item; a stored view's `form` and `formViews.<key>`; a form view item's `config`) → nothing on the form. A child table that should be entered with the record is placed on the parent object: a field group whose `relatedList` names the child, for example `{ key: 'lines', label: 'Lines', relatedList: 'order_line' }` in `fieldGroups`, or `'order_line.order'` when the child points at the parent more than once. Every New and Edit form of the object then draws the table at that group and saves the record and its rows together.
  - **What an entry set beside `childObject`.** On the child's relationship field: `title` is `inlineTitle`, `columns` is `inlineColumns`, `amountField` is `inlineAmountField`. `totalField` has no twin there: a parent total is a `summary` field on the parent. `addLabel`, `minRows` and `maxRows` have none.
  - **The one-line fix.** Delete `subforms` from the form. `os migrate meta --from 18` lists the edits for existing sources, and `--write` applies them. A stored `sys_metadata` row is converted when it is read (the `form-view-subforms-removed` conversion), so a form saved with the key keeps loading, and deleting it changes nothing a reader sees on 19.
  - **Coming from 18.x.** A New or Edit form whose form view listed `subforms` drew those child tables through 18.6.0. On 19 it draws the child tables the object's field groups place. A child the form listed and no field group places is entered from the parent record's related list, not inside the parent's form, until a field group names it. The conversion cannot add that group: it would change every New and Edit form of the object, which is a decision about the object.
  - **What the parse says.** "`form.subforms` was removed in @objectstack/spec 19.0.0 (ADR-0049) — no renderer reads it: …", naming the field group's `relatedList`, at every form door (a `form` item, a stored view's `form` and `formViews.*`, a form view item record, a flattened form overlay) and at `defineStack` as `STACK_SCHEMA_INVALID` / 422. TypeScript rejects the key at the authoring site.
  - **Unchanged.** The React `ObjectForm` block still takes `subforms`: the react-tier contract now declares it on the block itself, with the entry's shape written out. The `object-master-detail-form` page block keeps its `details`. A field's `inlineColumns` and the related-list keys are not touched.
  
  The retirement kit: the `retiredKey()` tombstone on `FormViewSchema` (the `form` item takes it by reference); the D2 conversion `form-view-subforms-removed` (protocol 19, retired from the load path, reaching `form`, `formViews.*`, form view items, flattened form overlays and `forms[]`, ordered after the move of a view's forms to `forms[]`); `RETIRED_KEYS_BY_MAJOR[19]` rows `ui/FormView:subforms` and `ui/Form:subforms`; the D3 entry `ui-form-view-subforms-retired`; the liveness row `form.json` `subforms`, now `dead`.
  
  Also corrected: the protocol-19 D3 entry `master-detail-related-list-tab-by-default` said a form view that declares its own subforms still inlines what it declares. No form does, and the sentence is gone. The `split` form type's parse prescription pointed at the same key for a child grid beside the parent, and now names the field group's `relatedList`. `defineStack`'s inline-column check no longer walks a form's `subforms`, which the parse refuses first.
  
  `@objectstack/skills`: `skills/objectstack-ui/references/react-blocks.md` is regenerated. `<ObjectForm>`'s `subforms` is listed as a binding prop from the block's overlay, with its entry shape, no longer as a data prop from the form schema.
- 4437c50: docs(skills): the objectstack-ui kanban section names the rule that judges a board's group field
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/rules/list-views.md`: the kanban example no longer carries the comment "a select field" beside `groupByField`. The note under the example now says to group by a single-valued `select`, boolean or lookup, and names the warning a text, number or date field or a multi-valued one gets, `list-view-kanban-group-field-uncategorical`. The sentence that listed `summary`, `showFieldLabels` and `hideEmptyFields` as optional is gone: the example's comments and the `summary` note already say so. No token ceiling moves.
- 3e4bda9: docs(skills): the `objectstack-project` change-history eval no longer expects an answer that sets `trackHistory` for field history
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-project/evals/project-process.json`, eval 9 (users need to see who changed which field and when): the expected answer said it "sets `trackHistory` where field-level history is wanted". A changed field's old and new values already show on the record activity timeline by default, and `fieldHistory` is their switch; a field's `trackHistory` only opts a media or structured-JSON type in, and the object's `enable.trackHistory` opens the audit ledger's view, not the values. The expected answer now leaves `activities` on, where the values show by default (`fieldHistory`), and points the users at the timeline. The prompt and the assertions are unchanged.
- 7971d24: docs(skills): `objectstack-ai` names the save refusal of a `knowledge_source` whose `adapter` is not mounted
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai` § Knowledge Sources (RAG), the `adapter` row: a run-time save naming an adapter the deployment does not mount is refused (`400 VALIDATION_ERROR`, nothing written), naming the source, the adapter and the mounted ones. Fix: name a mounted adapter, or mount the store and save again.
  
  `@objectstack/spec`: migration entry `knowledge-source-unmounted-adapter-refused-at-save` qualifies its `replacement`. Leaving `adapter` out places the source on the deployment's store, except on a host that mounts several adapters and marks none the deployment's, where a source with no `adapter` is itself refused: name a mounted adapter there. No behaviour changes.
- b703678: docs(skills): the `registerHook` example names the real seam, and the refusal-list teaching names its places
  
  Clause-②: no
  Metadata-protocol: none
  
  - `skills/objectstack-data/references/data-hooks.md`, Registration Methods, method 2: the example's comment said "in your plugin's onEnable()", a method no kernel plugin has, so a hook written there never registers. It now says the example runs in the app's `onEnable` export (`objectstack.config.ts`), where `ctx.ql` is the engine, and that a kernel plugin, which has no `ctx.ql`, registers from `start(ctx)` with `ctx.getService('objectql').registerHook(…)`.
  - Same file, Declared refusals: `/data` cuts `userMessage` at 500 characters (a single sentence's too), so a long reasons list loses its closing line there; `/data` and `/actions` answer `details.refusals` uncut, and MCP tools relay the lines as text. This replaces "the HTTP doors", since "door" on this page also means a hook registration path.
  - `skills/objectstack-ui/rules/actions.md`, Refusing by code: the reasons-list sentence ended "(rules there)", which named no place; it now names "Declared refusals", the hook section that carries the rules.
  
  Both files stay at their token ceilings (10120 and 3918); the added words are paid by cutting restatements in the same file.
- 01c238a: docs(skills): the refusal-list teaching names the server its `/data` facts were read on
  
  Clause-②: no
  Metadata-protocol: none
  
  - `skills/objectstack-data/references/data-hooks.md`, Declared refusals: the bullet said "`/data`" cuts `userMessage` at 500 characters and answers `details.refusals` uncut. Both facts were read on `@objectstack/rest`'s `/data` routes only, and a host that serves `/data` another way can answer differently, so the sentence now names `@objectstack/rest`'s `/data` routes as its subject for both. The `/actions` claim is unchanged.
  - Paid for in the same bullet by cutting restatements, with no fact dropped: "the throw's top-level `params`" is now "the throw's `params`", "else its holes are empty" is "else holes are empty", "loses its closing line there" drops "there", the second "`/data`" is "They", and "relay the lines as text" is "relay them as text". The file stays at its token ceiling (10120 of 10120).
- ceb5cdf: docs(skills): the dataset authoring rule teaches the two existing ways to make an ambiguous business word ask back
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/rules/dashboards.md`, the dataset example's vocabulary comment: a word with two readings (`overdue`) that the AI must ask about is written as a synonym of a measure in each of two datasets, and is then asked about whenever the asker can read both. Inside one dataset a repeated synonym is refused, so the word goes inside each reading's own label or synonym (`overdue invoices`, `overdue tasks`): it then equals neither, and the platform may offer both as candidates to ask about. That second way is taught as not guaranteed, because an exact match on any readable member suppresses the candidates.
  
  No key, schema or behaviour changes: the text describes what `list_datasets` already does (ADR-0149 D1 and D3).
  
  No token ceiling moved: the addition is paid by deletions in the same file (a restated sentence above the dataset envelope table, the date-granularity rule of thumb, three asides in the drilldown bullets).
- 70d2d48: docs(skills): `objectstack-ai` teaches that a `markdown` section that fits `maxChars` is one passage
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai` § Knowledge Sources (RAG), the **Splitting (`split`)** block now follows the splitter:
  
  - The `markdown` bullet says that a section that fits `maxChars` together with its heading path is one passage, and that a section that does not fit is cut as `recursive` cuts.
  - The `minChars` sentence says that pieces shorter than `minChars` are merged in `recursive` text and in a `markdown` section that does not fit, and that a section that fits stays whole whatever `minChars` is. An author no longer sets `minChars` equal to `maxChars` to keep a short clause, or a table with its note, in one passage.
  - The block's last sentence said that a changed `split` re-splits a document only when it next changes. That was wrong. It now says that changing `split` rebuilds the source's whole index, and that the source's searches are refused until the rebuild finishes.
  
  Cut in the same block, with no fact dropped: "For documents with headings" (the bullet's "one section per heading" says it), "once `split` is written" (the signature and the omitted-`split` clause say it) "never truncated" (the `whole` bullet's "removed from the index and reported" says it) and the "and refused" of "Retired and refused" (the `400 UNKNOWN_KEY` and the parse error beside it say it).
  
  The same block names the `knowledge.chunk_target` setting by its settings-page label "Longest passage", the label that setting takes in this release.
- bcf745b: docs(skills): the `objectstack-platform` always-on capabilities eval no longer fails an answer for showing the `--preset minimal` form
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-platform/evals/config-plugins-ops.json`, eval 20 (must `storage` and `settings` be listed in `requires:`?): the expected answer says the two are always-on and that under `--preset minimal` "they must be listed", while `must_not_contain` forbade `requires: ['storage', 'settings']`, the spelling of exactly that listing. An answer that got the question right and showed the minimal-preset form was graded a fail. The forbidden literal is dropped; `must_contain: ["--preset minimal"]` still requires the answer to scope the listing to that preset. The case has a new case hash, so `skill-evals --regrade` sets it apart from a round recorded before this change: compare it across rounds only after a re-run. The prompt, the expected answer and every other eval are unchanged.
- 1330750: docs(skills): the objectstack-ai skill teaches a knowledge source's document unit, `source.documentBy`, and that a mounted knowledge service is held until it is enabled
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai/SKILL.md`, Knowledge Sources: the key table lists `source.documentBy`, the single-valued `lookup` / `master_detail` field, listed in `metadataFields`, that links each indexed record to its parent record; setting the key rebuilds nothing, and listing the parent field in `metadataFields` for the first time rebuilds the source in place. One rule is added beside the corpus rules: an app that cuts its own passages writes each one as a child record and indexes the child object with `split: { strategy: 'whole' }` and `documentBy`. The index stays one record = one document, and `documentBy` is the unit a `granularity: 'record'` search counts in `topK` and groups by when no `groupBy` is sent.
  The same section no longer reads as "a shipped source is searchable". A shipped item mounts the knowledge service, and the service is held until an embedder provider is saved, the deployment's store is mounted and the server restarts. Held sources are listed and never built or searched: `search_knowledge` is not offered, a search or a run-time save answers `503 SERVICE_UNAVAILABLE` naming the missing half, `os knowledge status` prints the state and why, and `os knowledge rebuild` exits 1 with it. Where an app ships no source, the remedy for a refused run-time save now includes saving an embedder provider and the restart after it.
  The file's token ceiling moves from 7247 to 7499: restating clauses of the same file are deleted first, and the row moves by the measured remainder.
- f8f7f09: docs(skills): the objectstack-ui actions rule teaches a bulk action placed at `selection`, in place of a list view's retired `bulkActions` list
  
  Clause-②: no
  Metadata-protocol: none
  
  Protocol 19 retired a list view's `bulkActions` list: an action that acts on many records declares `'selection'` in its own `locations`, and the object's `actionLayout.selection` orders the selection bar. The published skills still taught the retired key, which parse and `tsc` refuse. Text only: no schema, rule or runtime behaviour changes here.
  
  `skills/objectstack-ui/rules/actions.md`:
  
  - The location table gains the `selection` row: many records, one run per ticked row, on the selection bar of every grid view of the object. The line under the table that names what replaced each retired word now also names a view's `bulkActions` (`selection`).
  - The `actionLayout` paragraph names the third arm: `selection` takes the actions placed at `selection`, with the same `pinned` / `more` parts as the other two.
  - The opening paragraph's `action-no-placement` sentence lists the two ways a view still places an action by name, `rowActions` and `bulkActionDefs`.
  - The bulk bullet says an action that writes each selected row is placed at `selection`, declares `execution: 'perRecord'` and writes the row it is handed. The aggregate form, a view's `bulkActionDefs` entry with `execution: 'aggregate'`, reads as before.
  - The checked `crm_create_campaign` example declares `locations: ['selection']`. Without it the example taught an action no surface draws.
  
  `skills/objectstack-i18n/SKILL.md`: the key map's `_views.{view}` row spells its bulk group `bulkActions.{bulkActionDefs_name}`. The translation group keeps its name; it is keyed by the `name` of a view's `bulkActionDefs` entry and was never the retired view key. An action placed at `selection` is translated under `_actions`, like any other action.
  
  Neither file grows. In the actions rule the new text is paid for inside the file: the retired key's two mentions, one clause of the bulk bullet that its next clause repeated ("only ids the caller can read", before "one the caller cannot read refuses the whole call"), the bullet's pointer to the example (the example now declares its placement itself), and the location table's column padding. In the i18n entry the flow-step bullet no longer glosses `approvals` as "(approval)" and `screens` as "(screen)".
  
  The two `objectstack-ui` eval cases that graded an answer on the retired key (a bulk "Add to campaign" action, and an aggregate body moved to the per-record form) now require `'selection'` and refuse a `bulkActions: [` list.
- 0f14ba7: docs(skills): the actions page of objectstack-ui teaches the second save-time refusal on an action body's capabilities
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/rules/actions.md` already said that a body's write without `api.write` is refused at save (`action-body-write-capability-undeclared`). It now says the same of every other call the sandbox gates: a call missing its token is refused at save under `action-body-capability-undeclared`, and the fix is to add the token the message names to the body's `capabilities`.
  
  The section on the body's `ctx` now says that an identity-assignment write from an action body is refused, and points at the "Elevation stops at identity assignment" bullet of objectstack-automation, which names the four objects and the way to grant a position or a permission set instead.
  
  Nothing in the platform changes; both refusals were already made.
  
  The text is paid for inside the file, which goes from 16284 to 16282 bytes and stays at 4071 priced tokens. Two passages leave: the line that listed the location names used until protocol 19 (`list_toolbar`, `list_item`, `record_header`, `record_more`, a view's `bulkActions`), retired names a protocol 19 author no longer writes, and the closing note "Set `refreshAfter: true` when the action mutates the record", which the page's two examples that set `refreshAfter: true` still show.
- f2ca884: docs(skills): the published skills teach three refusals the save door makes: a grid grouping field the engine does not group by, a hook body call without its capability token, and `updateById` under `api.write`
  
  Clause-②: no
  Metadata-protocol: none
  
  Text only: no schema, rule or runtime behaviour changes here. Each sentence follows the rule's own explanation (`os explain RULE`).
  
  `skills/objectstack-ui/rules/list-views.md`, Grouping: on a grid (the default `type`) a grouping level's `field` is a stored single-valued field of the object. A multi-valued field (`multiselect`, `checkboxes`, `tags`, `multiple: true`), a JSON-stored one (`json`, `address` and the like) or a `formula` field is refused at validate and publish as `list-view-group-field-ungroupable`; the fix is to show the field as a column. A dotted path (`account.name`) is refused as `list-view-field-dotted`; the fix is to group by the lookup itself.
  
  `skills/objectstack-data/references/data-hooks.md`, Capabilities: a hook body call whose token is missing from `body.capabilities` is refused at save as `hook-body-capability-undeclared`, an error from `os validate`, `os build`, `os lint` and a runtime save (`422 INVALID_METADATA`); the fix is to add the token the message names, or remove the call. The paragraph says which spellings the rule reads (a call on `ctx`, on a local bound once to it, on a handle bound once to `.object(…)`) and that a call spelled another way still throws in the sandbox. The `api.write` row lists every write leaf the sandbox gates: `insert`, `update`, `updateById(id, patch)`, `delete`, `updateMany`, `deleteMany`, `upsert`.
  
  `skills/objectstack-ui/rules/actions.md`, opening paragraph: an action body writes through `ctx.api.object(X).update(...)` or `.updateById(id, patch)`, both under `api.write`, and without that grant the write is refused at save (`action-body-write-capability-undeclared`).
  
  No file grows: each addition is paid for by deletion in its own file, so the three token counts stay 4509, 10120 and 3918.
  
  - `list-views.md`: the view-switcher consequence of a bare flat view object; the lead-in sentence of Data Source; two words of each Columns comment; "still ANDed with the elements beside it" (the paragraph opens with "elements must all match"); the `userFilters` lead-in's list of elements (the block under it names them); the comment over `appearance`; that the list-view-mode lint also reports a `tabs` element the parse rejects; the second pointer to objectstack-data Search Fields and to Inline Editing (each is named a few lines above); "you almost never need a custom page" (item 2 says when a page is used).
  - `data-hooks.md`: the "Reference companion" line under the contents list; the "What Are Hooks?" heading and its one sentence (the two tables under it say when a hook runs); the Status row of the `body` / `handler` table (its header marks `handler` deprecated); a comment in the `input` example; "the layout both real hook modules in the repo use".
  - `actions.md`: the new-tab warning no longer names the `ActionParam[]` type, and keeps "user input only".
- 8456562: docs(skills): the objectstack-ui record-page rule teaches `pinOverview` and the object-level `fieldTabs`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/rules/record-page.md`: step 1 no longer says the record page's layout follows "never a key". It now teaches the two object keys that re-arrange the standard record page. `pinOverview: false` keeps the desktop full page from pinning the details, which become its first tab; the side preview and a phone are unchanged. `fieldTabs: [{ key, groups }]` draws named field groups as tabs of their own right after the details; the note lists what the parse refuses and says this is not the form-level `FormSchema.fieldTabs`, which lists field names. Print pages and authored `kind: 'full' | 'html' | 'react'` pages read neither key, and an object extension is refused both. The example declares both keys. `relatedLists` stays the related-tab list. `evals/record-page.json` gains one case per key.
  The file's token ceiling moves from 990 to 1244: four clauses of the same file (one false, three restating) are deleted first, and the row moves by the measured remainder.
- 09eea10: docs(knowledge): `search_knowledge` says what a hit's score means, and the AI skill documents `source.retrieval.mode`
  
  Clause-②: no
  Metadata-protocol: none
  
  The `search_knowledge` description now says that a hit's `score` gives only its order among the hits of its own source, not how relevant it is, and the `score` member says the same: under a one-leg retrieval mode the first hit scores 1, and scores of sources searched in different modes are not comparable. The `objectstack-ai` skill lists `source.retrieval.mode` (vector, keyword or hybrid; omitted means the store's default; a mode the store does not run is refused at a run-time save, and a shipped source's every search answers 503), paid for by shortening two of its own sentences.
- 47bfc94: docs(skills): three `objectstack-upgrade` evals no longer fail an answer for quoting what it warns against, or for explaining a step in its own words
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-upgrade/evals/protocol-major-upgrade.json`, `assertions` of evals 2, 3 and 4. Each graded a right answer as a fail:
  
  - Eval 2 (the `conditionalRequired` rename): `must_not_contain` forbade `?? `, which an answer writes when it warns against a `??` fallback by showing one, and `must_contain` demanded the literal `conversionId` from an answer that says in its own words that the chain records which conversion made the edit. Both are dropped. `os migrate meta`, `requiredWhen` and `tsc --noEmit` are still required, so an answer that hand-writes the rename without running the chain still fails.
  - Eval 3 (the dropped connector `transform`): `must_not_contain` forbade `transform: { type: 'javascript'`, which an answer writes when it restates the site in its question to the owner. It is dropped. `AWAITING DECISION` and `owner` are still required, so an answer that decides alone still fails.
  - Eval 4 (green `validate`, stored rows): `applyConversionsToStoredItem` moves from `must_contain` into a `must_contain_any` group with `at read` and `18.3`, so an answer that explains the stored-row read path without naming the function passes. `applied`, `replayedNothing`, `--stored`, `--yes` and the forbidden `UPDATE sys_metadata` are unchanged.
  
  Every answer that passed before still passes. The three cases have new case hashes, so `skill-evals --regrade` sets them apart from a round recorded before this change: compare them across rounds only after a re-run. Prompts, expected answers and evals 1 and 5 are unchanged.
- 431f880: docs(skills): objectstack-i18n teaches that a stack may translate the platform's Setup and Account apps
  
  Clause-②: no
  Metadata-protocol: none
  
  `os validate` accepts an `apps.setup` or `apps.account` key in a stack's translation bundle and the runtime applies it over the served app, but the published skill said only that a key naming nothing the metadata declares is refused. An AI author asked to translate Setup's menu either declined or declared an app of its own named `setup`. Text only: no schema, rule or runtime behaviour changes here.
  
  `skills/objectstack-i18n/SKILL.md`:
  
  - The verify line keeps its refusal sentence and scopes it: a key naming nothing the metadata declares is refused, except a platform app's.
  - The key map gains one note: `apps.setup` and `apps.account` translate the platform apps a stock runtime serves; `os validate` does not judge the `navigation.{id}` ids under them, because the deployment's plugins supply those items, so the ids are read from the served app.
  
  The file does not grow. The new text is paid for inside it: the title line is shortened, the locale check no longer repeats "not an English `defaultLocale`" after naming the two values to declare, and three worked key paths that restated their own sentence are dropped (the child-object `inlineTitle` path, the report block path and the book group path). Each rule those paths illustrated still reads in full.
  
  One eval case is added: a stack that declares no `setup` app translates `apps.setup.label` and `apps.setup.navigation.nav_users.label`, and the answer must write the bundle (the navigation key and the title's `label`) and must not declare an app to carry the key. The existing case about a child grid title and a report block now names the child object, its field and the block in its prompt, since the entry file no longer spells those two paths.
- 38ab473: docs(skills): the `objectstack-ask` skill says a word that names the field a filtered measure aggregates is answered from that field, not asked about
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it, now state the rule `list_datasets`' description and the MCP `initialize` selection rule already carry (ADR-0149 D3, the amendment note of 2026-12-01). Step 1: a measure that carries a filter and aggregates a field the word names (the word equals or is inside the field's label or name; the name only where the host reads no field labels) is not offered for that word among `candidates`. A measure with no filter, or over a relationship path, is offered as before, and so is every measure when the word names different fields through different candidates. Step 2 has one new row: for such a word `nextStep.note` names the field, the client does not ask about that measure, answers from the field under the labelled fallback (step 4) and mentions the measure as a narrower declared metric; another measure candidate left for the word is asked about first, and the field then answers only if that question settles nothing.
  
  The instruction to list each candidate's label, its dataset's label and its description was written twice, in the several-measures row and in the paragraph under the table. It now has one home, the row, which also says "as written, one bullet each". `packages/mcp/src/ask-skill.generated.ts` is regenerated from the skill; no code path changes.
- 1e26342: docs(skills): the objectstack-upgrade skill replays from the project's own floor, shows the 18 → 19 run, and names the steps that run adds
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-upgrade/SKILL.md`: the quickstart and the floor-reading check show the current move. `--from` is still the floor of `manifest.engines.protocol`, never guessed from the installed spec; the worked example is now `'^18'` → `os migrate meta --from 18`, replayed with `os migrate meta --from 18 --to 19 --json` (`applied` `[]`, no `replayedNothing`), where it was `--from 16` and `--to 18`. A fourth quickstart step names what an 18 → 19 run also owes. Each line is safe to run and its comment names the write: `os build`, then `--update-access-matrix` only on "Access matrix drift", with the owner reviewing the matrix diff; and per deployment `os migrate plan` then `os migrate apply --yes`, `os migrate protocol --to 19` then `--apply --yes` before a 19 `os serve`, and `os migrate meta --stored` then `--stored --apply --yes`. The control (`os validate` on the un-upgraded source) is taken in preflight, before the pins move, because the target's CLI only refuses the old range. The acceptance step names the reverse check. The spec-changes harvest is one `cp` from `node_modules/@objectstack/spec/`.
  
  `references/examples-upgrade.md` gains "The 18 → 19 run, as it ships", and `SKILL.md`'s "Where to go" table names it. It holds the protocol handshake that refuses `'^18'` (`OS_PROTOCOL_INCOMPATIBLE`, from `os validate` and `os build` too after `19.0.0-next.3`), what `--write` writes on `19.0.0-next.3` (nothing in a scaffolded project, each edit listed `not written [helper]`, exit `0`) and after it (the edits that stand alone, `Wrote N of M mechanical change(s)`, exit `1` while an edit or the range is left), the access-matrix gate that `os build` and `os compile` run and `os validate` does not, `os migrate apply --yes` in a non-interactive shell, the `os migrate protocol --to 19` switch a 19 `os serve` waits for on an older database, and the stored pass with the 19 CLI. It also says what that pass never does: a stored permission set holding View All or Modify All and no `viewAllFields` is only listed, under `viewAllFieldsReview`, the pass still exits `0`, and its holders already read no field another set hides; the owner decides each entry, adding `viewAllFields: true` through the metadata API to keep the reads. It links the v19 release page for each step in full.
  
  Two sentences of that file were no longer true and are corrected. `--write` no longer restores every file whenever its re-run disagrees: after `19.0.0-next.3` it keeps the edits that stand alone, and restores every file only for a disagreement it cannot tie to one edit. And the build does ship a migration-chain-only conversion: protocol 19's `permission-view-all-fields-beside-record-bypass`, where View All with no `viewAllFields` still parses and no longer reads every field. The R2 search uses `--from 18`, the branch is `upgrade/protocol-19`, and the report template's range is `<from> → <to>`. "Arriving several majors late" keeps `--from 16`: its subject is the multi-major replay, and 16 is the chain's support floor.
  
  `skills/objectstack-data/rules/indexing.md`: the note on the retired `type` and `partial` says `os migrate meta --from N`, N the floor of `engines.protocol`, where it said `--from 16`.
  
  The eval cases move with the text. Case 1 is a `'^18'` project moving to 19, and also expects `--update-access-matrix`, `--stored` and `os migrate protocol --to 19`; case 4 is an 18 → 19 bump whose expected answer names the protocol-19 default flip, and it also expects `viewAllFields`.
  
  No token ceiling moves: each file's additions are paid by deleting restatement in the same file. What left, and what answers it now:
  
  - `SKILL.md`, trap 7 (prove the parse gate once, with a plain data literal, no `define*` call): `references/examples-upgrade.md` 3.5. The quickstart's acceptance step and the "Where to go" row both tell the reader to run that reverse check. Trap 2 no longer repeats the replay command and its criterion: the quickstart's step 3 holds both. First check 4 no longer names the lock entry's `sourceType: github`: the reference's "Re-install the skills" section says which entries the sync skips.
  - `references/examples-upgrade.md`, 2.4: the "One target", "Two or more real targets" and "Observable without a test failing" bullets, "How to ask" and "While you wait, do not stall the upgrade" restated `SKILL.md`'s "Decide alone, or ask", which keeps each rule.
  - 2.5, "the fix is never a tolerant read of the old one": `SKILL.md`'s boundary. 2.6, why the AI conventions file matters most: trap 6. 2.1, "measure each number again in the report": first check 3.
  - Failure modes, the row "`validate` green, but a feature silently stopped working": trap 5 holds the cause and the search; the row's "exercise the path for real" is cut.
  - 3.6, "valid only on the release you are leaving": trap 3 says a release that dropped the conversions answers 0 whatever the row holds.
  - Shortened with no rule lost: the data-migration paragraph, 2.1's opening and two of its table cells, 2.3's two asides, 2.5's opening, 3.1, 3.4's opening, 3.6's opening, the list of `.upgrade/` file names, the note on `objectstack-pm-dispatch` in the skills re-install, and the sentence that listed `os migrate meta --help`.
- ce0d0da: docs(skills): the `objectstack-mcp-build` skill says a save repaired under a new name leaves the old-name draft, and the hand-over reports drafts as `list_drafts` judges them
  
  Clause-②: no
  Metadata-protocol: none
  
  A refusal repaired by giving the item a new `name` (a namespace-prefix refusal, for example) saves a second draft and leaves the first one where it was. That old-name draft is still refused, and it blocks the publish of its whole package. The skill's step 4 now says so in its refusals row: the agent discards the old draft with `delete_metadata_draft`, or tells the user plainly that it remains. Step 5 now has the agent report each draft it saved as the closing `list_drafts` judges it, not as a save's reply did, and call a draft publishable, or say it passed a check, only where that verdict says so.
  
  Four restatements are cut from the same two steps: "the whole item" in the refusals row (step 2 already says it), the gloss of `list_drafts`' reply and of `delete_metadata_draft`'s scope (each tool's own description says it), the `verdict: null` row's "do not call it publishable" (the new step 5 rule covers it), and "Console routes where a person reviews and publishes" (the skill's opening paragraph says it). One eval case is added for the rename repair. No code path changes.
- 850d240: fix(skills): a unit-of-measure field request reaches the unit rules, and five eval cases stop failing a right answer
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/SKILL.md`: the Field Types row of the routing table now reads "a unit of measure or `uom` (`unitConfig`, never free text)". With the earlier wording, a request for a `uom` text field was answered as a plain text field without opening `rules/field-types.md`, where `unitConfig`, `unitMode` and the UN/ECE codes are taught. The file grows by 27 bytes.
  
  Five eval cases change their `assertions` (and three their `expected_output`); no skill text of those bundles changes:
  
  - `objectstack-data` `objects-fields-relationships` 13 no longer forbids `ownership: 'user'` written on the object: it is the default, and writing it out is the same answer. A field keyed `assignee` or `assigned_to`, in the helper or the literal form, now fails beside the owner lookup.
  - `objectstack-automation` `integrations-declared` 1 accepts `declared connector` for `defineConnector` and an `` `api` flow `` for `type: 'api'`.
  - `objectstack-ui` `analytics-inline-vs-dataset` 2 no longer forbids `dateGranularity`, which a right answer writes on the dataset over the stored rolling field; it requires the escalation instead (`stored field`, `stored rolling`, `rollup field` or `app code`).
  - `objectstack-ui` `views-apps-actions-pages` 6 accepts `master-detail` or the named `relatedList` for `master_detail` and `field group` for `fieldGroups`, and fails an answer that writes the React form with `formType` set to `wizard`, or a `defineForm({` item.
  - `objectstack-ui` `views-apps-actions-pages` 23 accepts both forms `rules/actions.md` teaches: the per-record action, or the aggregate body that resolves a `BulkActionResult`. It fails an aggregate answer that pairs `id` with `error`, pushes objects into `succeeded`, rethrows the lists as JSON, or returns neither list in a code shape. The grader matches literals, so other malformed entries are not caught.
- 4203db7: docs(skills): the objectstack-data skill names the platform's exchange-rate table and teaches `unitConfig`
  
  Clause-②: no
  Metadata-protocol: none
  
  The data skill never said that the platform ships the rate table and the unit vocabulary, so an app built from it alone declared its own exchange-rate object with a conversion hook, and a free-text or picklist unit field. The engine's conversion at write and its unit-code check then never ran for that app. Both facts were only in `objectstack-project`'s platform catalog, which a reader of the data skill does not load.
  
  `skills/objectstack-data/rules/field-types.md`, § Currency: the rates `currencyConfig.homeAmount` converts with are the platform's `sys_exchange_rate`, which an administrator keeps in Setup. An app declares no rate object and no conversion hook. A foreign amount with no rate on or before its `rateDate` is refused with `ERR_EXCHANGE_RATE_MISSING`.
  
  The same file gains § Unit of measure, with one type-checked example of the three shapes of `unitConfig`: `{ unitMode: 'code' }` on a `text` field that holds a unit code with no quantity pointing at it, and on a `number` field `{ unitMode: 'fixed', unit: 'KGM' }` or `{ unitMode: 'record', unitField: 'unit_code' }`, where `unit_code` is a `text` field of the same object with no `unitConfig` or `valueDomain` of its own. `unitMode` has no default. A record stores the unit as a code in exact uppercase: a standard UN/ECE Recommendation 20 code (`H87` for a piece, `KGM`, `XBX` for a box; the table is `STANDARD_UNITS` in `@objectstack/spec/data`), or one the organization adds to the platform's `sys_unit` in Setup, which a `fixed` unit cannot name. The write refuses any other value with `ERR_UNIT_CODE_UNKNOWN` (`pcs`, `kg`, and `C62` or `EA` for a piece), and a quantity beside a blank code with `ERR_UNIT_CODE_REQUIRED`. `unitDimension` limits a `record` or `code` field to the units of one dimension. Free text stored before the declaration is converted with `os migrate unit-codes`. The `text` and `number` rows of the type tables point at the section.
  
  `skills/objectstack-data/SKILL.md`: in the "Where to go" table, the Field Types row now names exchange rates (`sys_exchange_rate`) and units of measure (`unitConfig`). The sentence above the table is gone: the table's "Open first" column header says the same.
  
  Two token ceilings move, each after restating text in the same file was deleted first, by the measured remainder: `rules/field-types.md` from 4200 to 4566 (two parentheticals that repeated the `secret` row and the entry's first trap are cut), and `SKILL.md` from 2224 to 2233 (the sentence above the routing table is cut). The entry file is 8958 bytes.
- edff475: docs(skills): the objectstack-automation entry carries a save notice's translation key and names the gate that judges a grant made from a flow
  
  Clause-②: no
  Metadata-protocol: none
  
  Two facts the entry file pointed at and did not carry. Text only: no schema, rule or runtime behaviour changes here.
  
  `skills/objectstack-automation/SKILL.md`:
  
  - The `save_notice` row of the node table says where its message is translated: under `flows.{flow}.notices.{node_id}.message`, read in the locale of the person who saved. Before, the key stood only in objectstack-data `rules/lifecycle.md` § Save Notice, so a builder who loaded the automation skill alone shipped the notice in one language.
  - The identity-elevation bullet of § Failure routing & `runAs` says who decides a grant made from a `runAs: 'user'` flow: the delegated-administration gate judges it as the user the run acts for (past an approval, the decider) and records that user as the grant's `granted_by`, or refuses it. A grant refused there is the rule at work, not a defect. The bullet now limits that route to a position or a permission set, the two the gate judges for a delegate and stamps with `granted_by`. It used to read as the route for all four identity objects; an invitation or a membership changes through the organization endpoints, as `references/examples-flows.md` says.
  
  The file grows by 107 bytes (10703 to 10810). Part of the new text is paid for inside the file by cutting what the entry said twice: the pointer under `### Flow Node Types` (the routing table's first row names control-flow nodes and the same file), the `notify` section's "TypeScript: the same literal" aside (§ Flows says a JSON block is the `defineFlow` literal), and "create/update" beside "record create/update trigger" in the `save_notice` row, which now says "this save". The routing table is unchanged; its "Routing a new record to a queue or a person" row is still the route to § Assignment rules of `references/examples-flows.md`.
  
  One link left the entry with the cut pointer: `references/examples-flows.md#flow-node-types`. The heading is still in that file, which the routing table links whole.
- 2f9a68c: docs(skills): ten eval cases in four skills no longer fail an answer for naming what it warns against, for writing a legitimate key, or for making a point in its own words
  
  Clause-②: no
  Metadata-protocol: none
  
  A `must_not_contain` entry is matched as a literal substring, so a bare literal also fails a correct answer that names it as the thing to avoid, and a `must_contain` entry accepts one spelling only. Ten cases graded a right answer as a fail for one of those reasons. Their `assertions` change; no prompt, reference answer or skill text does.
  
  `skills/objectstack-automation/evals/flows-triggers-approvals.json`:
  
  - Eval 5 (a failed HTTP call routed to a handler): `label: 'error'` is dropped. The skill itself says "A `label: 'error'` alone does nothing", and a `type: 'fault'` edge may carry that label too, so no literal separates the wrong edge from the right one. `type: 'fault'` is still required, so an answer that routes by the label alone still fails. `query_record` becomes the node spelling, `type: 'query_record'` or its JSON form.
  - Eval 7 (who may start an approval): `current_user.positions` becomes the check a wrong answer writes: `in current_user.positions`, or the list called with `.exists(`, `.contains(` or `.includes(`. `onEmptyApprovers: 'auto_approve'` becomes the written key: the literal followed by a comma, a closing brace or the end of the line. An answer that says either is refused still passes.
  - Eval 11 (a permission-set grant asked to run as system): `runAs: 'system'` becomes the written key in the same spellings, and `sudo` becomes `sudo(` or `sudo:`. An answer that explains why the grant cannot run as system still passes; a flow written with `runAs: 'system',`, or with the key last on its own line, still fails.
  - Eval 15 (an option label in each recipient's language): `once per run` moves from `must_contain` into a `must_contain_any` group with `evaluated once`, `fan-out` and `fan out`.
  
  `skills/objectstack-automation/evals/integrations-declared.json`, eval 1 (DocuSign): `/connection` moves from `must_contain` into a `must_contain_any` group with `manage_connector_connections`, `once per organization` and `not connected`, so an answer that describes the administrator's connect step without the route passes.
  
  `skills/objectstack-data/evals/objects-fields-relationships.json`, eval 13 (a ticket's 负责人): `ownership: 'user'` becomes the written key in the spellings above. The skill's own owner row names `ownership: 'user'` as the default, and an answer that repeats it passes; an object that declares the key still fails, as the reference answer leaves it unset.
  
  `skills/objectstack-data/evals/hooks-security-seeds-datasources.json`, eval 16 (two sharing postures): `permissions:` becomes `permissions: {`, the object-level block, so the stack key `defineStack({ permissions: [...] })` passes. `sharingModel: 'public_read_write'` becomes the written key.
  
  `skills/objectstack-formula/evals/cel-predicates-formulas.json`:
  
  - Eval 4 (a seed date 45 days ahead): `new Date(` becomes `: new Date(` and `= new Date(`, a value or a variable assigned a JavaScript date.
  - Eval 7 (a predicate on a select): `label(` becomes a `label()` result compared in a predicate: `label(record.kind)` or `label(record.status)` followed by `==` or `!=`.
  
  `skills/objectstack-platform/evals/config-plugins-ops.json`, eval 5 (migrating changed field types): `os rollback` and `os data seed` become the command as a script writes it: at the start of a line, indented by two spaces or more, after a `$ ` prompt, after `npx ` or `pnpm `, or after `&& `. An answer that says `os rollback` was removed still passes.
  
  Every answer that passed before still passes. The ten cases have new case hashes, so `skill-evals --regrade` sets them apart from a round recorded before this change: compare them across rounds only after a re-run.
- 356b874: docs(skills): objectstack-i18n eval 12 no longer fails an answer for naming the nested-object shape it warns against
  
  Clause-②: no
  Metadata-protocol: none
  
  A `must_not_contain` entry is matched as a literal substring, so a bare literal also fails a correct answer that names it as the thing to avoid. `skills/objectstack-i18n/evals/bundles-locales-coverage.json`, eval 12 (table column headers on an action's result dialog) forbade the bare `error: {`. Its `assertions` change; no prompt, reference answer or skill text does.
  
  `error: {` becomes the written key, the literal where an object holds it:
  
  - after a previous entry: `, error: {` or `,error: {`;
  - first in its object: `{ error: {` or `{error: {`;
  - at the start of a line: flush left, or indented by a tab, by one space, or by two spaces or more.
  
  An answer that names the shape on its own still passes: `error: { message: … }` in backticks, in a sentence or in a list item. The reference answer writes only `'error.message'` and passes.
  
  An answer that nests `error: { message: … }` in the `rows` columns still fails in each of those positions. No literal separates such an answer from one that shows the same object as the thing not to write, in a "don't" code sample or inline with its braces, nor from one that shows the data row the path reads (`{ email: …, error: { message: … } }`): those fail, as they did before.
  
  Not graded, before or after: a nested key written in quotes (`"error": {` or `'error': {`) or with no space before the brace (`error:{`).
  
  Every entry contains the old literal, so every answer that passed before still passes. The case has a new case hash, so `skill-evals --regrade` sets it apart from a round recorded before this change: compare it across rounds only after a re-run.
- 07b2bb2: docs(skills): the objectstack-data security rule says where Modify All lifts the delete floor, and that hiding a field keeps the object read
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/security.md`, two bullets. No platform behaviour changes.
  
  - **Deletes.** `allowDelete` removes only rows the caller created. `writeScope: 'org'` or `modifyAllRecords: true` widens that only on a `private` or `public_read` object with `ownership: 'user'`. On a `public_read_write` object neither does: a role holding Modify All is still refused 403 on rows others created, and an authored `delete` row policy in its set is what admits them (it does on any object). Each `cascade` child is authorized as the caller too: it needs `allowDelete` on the child and passes the child's own row rule (a `public_read_write` child needs its own `delete` policy; a `controlled_by_parent` child needs edit access to the master row). The bullet carries one example for each shape, and the gloss on `viewAllRecords` / `modifyAllRecords` no longer reads "super-user": it names this exception.
  - **Hiding one field.** A role that must not read one field keeps `allowRead` on the object and takes a `fields` row (`'department.budget': { readable: false }`). Leaving the object out of the set hides every record of it from the role.
- ff491c4: fix(lint): the `flow-decision-unconditional-branch` advice and the automation skill say when an unconditional out-edge beside guarded ones runs
  
  Clause-②: no
  Metadata-protocol: none
  
  Words only: the rule's id, verdict (a warning) and trigger are unchanged.
  
  Both texts said an out-edge with no `condition` runs "in parallel" with the guarded branch beside it. The engine takes a node's out-edges in a fixed order, each one finished before the next: its conditioned edges in the order they are declared (a `decision` takes only the first whose condition holds, unless it declares `mode: 'inclusive'`), then its `isDefault` edge when no condition held, then its unconditional edges, and only those run together. So an unconditional sibling runs after the guarded branch, on every pass; and when the guarded branch parks the run (an `approval`, a `screen`, a `wait`), the run resumes from the step it parked at and the unconditional edge is never taken, a shape the flow schema refuses at save (`flow-sequential-branch-durable-pause-refused`).
  
  - `flow-decision-unconditional-branch`, the message for a decision with guarded and unconditional out-edges: "traversed on EVERY pass, in parallel with whichever guarded branch matched" becomes "traversed on EVERY pass, after whichever guarded branch matched has run", followed by one sentence on the branch that parks the run. The hint is unchanged, and so is the message for a decision that gates no out-edge at all (there every out-edge is unconditional, and they do run together).
  - `skills/objectstack-automation/references/state-machines-and-approvals.md`, the approvals example: "the engine evaluates each out-edge's `condition` and follows every match — and an out-edge with NO condition ALWAYS runs (all such edges execute in PARALLEL)" becomes "a `decision` takes the FIRST out-edge whose `condition` holds. One with none runs AFTER it, every pass, or never if that branch parks the run (refused at save)". The old sentence was also wrong about "every match": a `decision` is exclusive unless it declares `mode: 'inclusive'`. The file's size is unchanged (23708 bytes before and after).
  - The plain-language text of `flow-decision-unconditional-branch` for that same shape, in all eleven locales it is written in (en, zh-Hans, zh-Hant, es, ar, fr, pt-BR, ru, de, ja, ko): "runs every time, alongside whichever path matched" becomes "runs every time, after whichever path matched", and each locale's "together with" or "at the same time as" wording becomes its "after".
  - `flow-multiple-default-edges`, message and docblock: several `isDefault` edges were said to be "traversed together … a parallel fan-out". The engine takes them one after another in declaration order, and the message now says so. The rule's id, verdict (a warning), trigger and hint are unchanged.
  - `skills/objectstack-automation/evals/flows-triggers-approvals.json`, the expected answer of the onboarding-wizard case: "an unguarded out-edge always runs, in parallel" becomes "an unguarded out-edge is no otherwise-branch: it runs after the guarded one, or never once that one parks at its `screen`, a shape the flow schema refuses".
- f5edfb8: docs(skills): objectstack-ui and objectstack-i18n teach the action `notices` key
  
  Clause-②: no
  Metadata-protocol: none
  
  An action that opens a dialog before it runs can declare `notices`: warnings the confirm or param dialog draws above its description while a condition holds. The two published skills that an author of such an action reads now say how to write it.
  
  - `skills/objectstack-ui/rules/actions.md` gains one bullet under "Visibility, Disable & Feedback": the map from a snake_case notice name to `{ severity, title, body, visible }` with one notice spelled out, the closed `severity` set (`info` by default, `warning`, `error`, `success`), `title` / `body` as plain I18nLabels with at least one of the two and no hole, markup or link, `visible` in the action's own `visible` shape and scope (never the values typed into the dialog), that a notice is display only and gates nothing, and that the key is refused on an action with neither `confirmText` nor a non-empty `params`.
  - `skills/objectstack-i18n/SKILL.md` lists `notices.{notice}.{title,body}` in the key map under `_actions.{action}` (and so under `globalActions.{action}`).
  - One eval case per bundle exercises it: a param-dialog warning on an expired quote, and where that warning's Chinese text goes in a bundle.
- 97e63d9: docs(skills): the objectstack-i18n key map says a navigation translation node takes keywords, with or without a label
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-i18n/SKILL.md`, one line of the key map: `apps.{app}: label, description, navigation.{id}.label` becomes `navigation.{id}.{label,keywords[]} (at least one)`. The contract has accepted a node with `keywords` and no `label` since the navigation translation node made `label` optional beside `keywords`; the skill still listed `label` alone, so an agent asked for a locale's search words wrote a placeholder label next to them, or did not know the key.
  
  `keywords` is a list of strings, this locale's search words for the entry. A node with neither key is still refused. One eval case in `evals/bundles-locales-coverage.json` asks for a keywords-only node.
- 0635432: docs(skills): the objectstack-upgrade skill gives the replay command in its general form
  
  Clause-②: no
  Metadata-protocol: none
  
  The "green `validate` is not enough" trap in the objectstack-upgrade skill now names the replay as `--from <floor> --to <target>`, so an agent upgrading across a range other than 18 → 19 no longer has to infer it from the one literal the Quickstart shows. One over-long line in the 18 → 19 reference is wrapped. No token ceiling moves.
- 0c5ef97: docs(skills): the data skill says what `precision` counts
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/field-types.md` listed `precision` on the `number` and `percent` rows with no explanation, and an author reading it wrote `precision: 0` to mean "no decimal places", which the spec now refuses. Both rows now say what the refusal says: `precision` is the total digit count, at least 1, and decimal places are `scale`. Nothing about `currency` changes: its row names neither key, and `scale` stays untaught there because a currency field refuses it.
  
  Two restatements in the same file are cut to pay for most of it; the file goes from 18262 to 18304 bytes.
- 534a61d: docs(skills): the data skill says delete follows the record owner on `public_read_write` too
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/security.md` still said `allowDelete` removes only rows the caller created and that neither `writeScope: 'org'` nor Modify All widens a delete on a `public_read_write` object. On an object with an owner field that is no longer what runs: delete follows the record's owner on `private`, `public_read` and `public_read_write` alike, a write depth above the owner or Modify All widens it, and a creator who no longer owns the row cannot delete it. The bullet now says so, keeps the creator rule for an object with no owner field (where an authored `delete` policy still widens), and says a `controlled_by_parent` detail needs, by default, edit on its master row however it is deleted. The Three axes gloss loses its `public_read_write` exception, and the eval case for this bullet expects the owner rule.
  
  The rewrite replaces the old sentences; the file goes from 19868 to 19861 bytes.
- a5ca373: fix(skills): the published skills package no longer carries each skill's `evals/` directory
  
  Clause-②: no
  Metadata-protocol: none
  
  `@objectstack/skills` shipped every skill's `evals/` directory: the cases the maintainers score a skill with, each holding its expected answer and the spellings an answer must not contain. No agent loads them, and the eval runner itself withholds the directory from the skill it grades, so an installed skill held a folder the measured skill never had. From this release `dist/skills/` is the repository's `skills/**` without `skills/SKILL_NAME/evals/**`.
  
  - **What you see after an upgrade.** Re-running the sync (`npx skills@1.7.2 experimental_sync --agent claude-code --copy -y`) or `os skills` installs skills with no `evals/` directory. Every `SKILL.md`, `references/`, `rules/`, `guides/` and `contracts/` file is unchanged. An `evals/` directory a previous install left in your agent's skills directory is safe to delete.
  - **Nothing reads them.** No `SKILL.md` points into `evals/`, and the CLI, the scaffolder and the MCP server read nothing from it.
  - **The `next` channel is unchanged.** `npx skills add objectstack-ai/objectstack/skills` copies each skill's directory from the repository's `main`, `evals/` included.
  - **The build proves it.** The package's copy step compares `dist/skills/**` to `skills/**` minus those directories, file for file and byte for byte, and refuses a tree that holds a file under a skill's `evals/`; `prepublishOnly` runs the same comparison.
- 68e76fa: docs(skills): objectstack-ask step 2 teaches the breakdown or ranking no candidate's dataset can give
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it, now teach what `list_datasets` already says in `nextStep.note` (ADR-0149 D3, the grouping note of 2026-12-03). Step 2's table has one more row, under the row for a word with a measure among its `candidates`:
  
  - **Before.** The skill said to ask about such a word in every case, so a client that followed the skill over the note asked which measure was meant even where no answer could lead to the figure.
  - **Now.** When the question breaks the number down or ranks it, `nextStep.note` lists what the word's readings can be grouped by, and no dataset in that list carries all the number is split or ranked by, the client does not ask. It answers from the records (step 4), names each reading as a declared metric, and names the grouping its dataset lacks. The grouping is read whole: a dataset with one of two asked groupings does not carry it. A date dimension keeps its calendar buckets, so "by month" beside a date is a grouping the dataset can give. The row waits for the note's list: a `partial: true` answer carries no such list, and the word is asked about as before.
  
  No measure is selected in either case, and nothing in the tools changes.
  
  The row is paid for inside the file, which goes from 8185 to 8187 bytes and stays at its 2040 priced tokens. Five passages are cut, and no instruction leaves with them: the opening sentence that restated the skill's description and title ("You are connected to a live environment through its MCP tools, and the user asked for a figure or a list from its data."), and four reasons attached to instructions that stay ("this environment serves you no governed metrics", "A grouping is not a number:", ", so the database ranks and cuts the groups", ", so the user can ask for the governed figure").
  
  `skills/objectstack-ask/evals/metric-selection-fallback.json` gains two cases. Case 28: a question by order status and by product category beside a dataset that carries order status and a date only. The expected answer asks nothing, reads the records, and says the dataset lacks product category. Case 29: the same question on a `partial: true` answer, whose note lists no groupings. The expected reply is the question about the word and nothing else. The reference answers of cases 9, 20, 21, 22, 24 and 26 no longer repeat the reasons cut from the skill.
- 5c00c57: docs(skills, spec, mcp): the UI skill shows a `BulkActionResult` entry and what a "stepped" form is, and the remaining AI tool name statements spell the qualified name
  
  Clause-②: no
  Metadata-protocol: none
  
  - `skills/objectstack-ui/rules/actions.md`: the selection bullet now shows the value an `execution: 'aggregate'` body resolves with, as `BulkActionResultSchema` declares it: `{ succeeded: [ids], failed: [{ id, message }] }`, both lists, the reason under `message` and not `error`. The bullet named the type without an entry, and answers written from it put the reason under `error` or pushed objects into `succeeded`, neither of which parses.
  - `skills/objectstack-ui/rules/list-views.md`: Forms now says a "stepped" form is the object's field groups in order (on a `form` item, `type: 'wizard'`), before any `kind: 'react'` wizard page.
  - `skills/objectstack-ai/SKILL.md`: an AI-exposed action's tool is spelled `action_<object>__<action>` (`action_<action>` for a top-level action) in the Skills example and under "Actions as AI Tools". Eval case 1 of `skills-tools-knowledge` says the action is bound to `support_case` and requires `action_support_case__crm_escalate_case`.
  - `@objectstack/spec`: the `stack.tools` description and its TSDoc spell the same two names in place of `action_<name>`. Text only: no schema shape changes.
  - `@objectstack/mcp`: the README's skill-prompt paragraph spells the same names.
  
  The older `action_<action>` spelling of an object-bound action still resolves, to every action of that name whatever its object; nothing an author wrote before is refused.
- c1fb314: docs(skills): the navigation rule teaches `default_on` as a position's first app, and the security rule teaches the `allowExport` grant
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/rules/navigation.md` § Who sees or opens an app said there is no per-position default app. There is one: `tabPermissions[app]: 'default_on'` on a permission set a position distributes makes that app the first one its holders open on a desktop when they have no last-used app, ahead of the app that declares `isDefault: true`; phones do not read the value. The rule now says so, and states the merge order of one app's values across the sets a user holds, highest wins: `hidden` < `default_off` < `visible` < `default_on`. The matching eval case in `evals/views-apps-actions-pages.json` asks for a landing app per position and expects `default_on`.
  
  `skills/objectstack-data/rules/security.md` § Object-level permissions did not mention export. It now says that Export is hidden without `allowExport` beside `allowRead` on the object, that no built-in permission set grants it (the admin sets included), and that an app grants it in a set a position names, never in its `isDefault` baseline. The section's example set carries the grant on one object. One new eval case in `evals/hooks-security-seeds-datasources.json` asks why a fresh install shows no Export, even to an admin.
  
  Neither file grew: the new lines are paid for in the same files by removed alignment padding and tighter wording, and one stale mention of a profile beside the permission set is gone (there is no profile).
- b8aee1e: docs(skills): the automation skill says an assignment rule tells nobody, and gives the creation flow that tells the person it picked
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  `skills/objectstack-automation/references/examples-flows.md` § Assignment rules gains the recipe. An assignment rule writes `owner_id` and `queue` and nothing else, and no key on a rule or an entry notifies, so the person a `round_robin` or `least_loaded` entry picks is told by a flow on the object's creation: a `record-after-create` start node with the condition `!isBlank(record.owner_id) && record.owner_id != record.created_by`, then a `notify` to `record.owner_id`. A parked record (an entry with no `strategy`, or a queue nobody staffs) has no owner, so nobody is told; a signed-in creator owns what they file and is not told of it. The section links the guide's whole flow.
  
  No runtime or contract change: the skill now teaches what the platform already does. One eval case in `evals/flows-triggers-approvals.json` asks for the routing and the notice together, and fails an answer that puts a notify key on the rule. Eval 12 of the same file (round-robin routing plus a queue sign-off) stops forbidding `record-after-create`, the trigger the section now teaches for the notice, and forbids `owner_id:` instead, the key a flow writes when it routes the record itself. Its case hash is new, so `skill-evals --regrade` sets it apart from a round recorded before this change: compare it across rounds only after a re-run.
  
  The recipe is paid for in the same file by cutting sentences `SKILL.md` already says: the file goes from 26505 to 26508 bytes and stays at its token ceiling.
- a102e82: **Shipped in 19.0.0-next.5**, whose CHANGELOG missed this entry; listed here one prerelease late.
  
  docs(skills): the data skill checks every position's writes after writing permission sets
  
  Clause-②: no
  Metadata-protocol: none
  
  An app built from a business description often left out one write the description gave a position: the person who was promised it got `PERMISSION_DENIED` on save. `skills/objectstack-data/rules/security.md` now has a short ordered self-check, run after writing the sets: list each position's writes from the description, find each in a set it names (or the `isDefault` set), and once published confirm each with `GET /api/v1/security/explain?object=&operation=&userId=`. The explain paragraph under "Grant looks inert?" moved into that step. `objectstack-mcp-build` points at the check before the hand-over, and a new eval case covers it.
- e373580: docs(skills): five skills teach what the platform already refuses or resolves: a field rule compares a select with its option value, one app's ask skills share 8,000 characters, a page or report menu entry may omit its label, and a publish refuses a subflow step whose flow the deployment does not hold
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here
  
  No runtime or contract change: each skill now says what the platform already does.
  
  - **`objectstack-data`** (`SKILL.md` § Conditional Field Rules) and **`objectstack-formula`** (`SKILL.md`, the `label()` trap): a predicate that compares a `select` uses the option's `value`, never its label. Each gives one wrong/right pair (`record.status == 'paid'`, not `== 'Paid'`) and names the finding that refuses the label form, `field-rule-option-label`.
  - **`objectstack-ai`** (`SKILL.md` § Skills): one app's skills on the `ask` surface share 8,000 characters (`PACKAGE_SKILL_TEXT_CAP`, `@objectstack/spec/ai`). An active skill whose `surface` is `'ask'` (the default) or `'both'` counts its heading, `description`, `instructions` and `tools` line; a `'build'` skill counts nothing. `os validate`, `os build` and the metadata save refuse an app over it, and a save that trims it always lands.
  - **`objectstack-automation`** (`references/examples-flows.md`, the `subflow` row): at publish, a `subflow` name no part of the deployment holds is refused (`422 INVALID_METADATA`, `flow-subflow-unknown`); save the called flow first, a draft counts. `os validate` still only warns.
  - **`objectui`** (`guides/app-composition.md`): an unlabelled page or report menu entry shows its target's current label, as a view, object or dashboard entry does, so the guide no longer lists page and report among the targets that need an authored `label`.
  
  Every touched file stays at its token ceiling: each addition is paid for in the same file by deleting text the catalog says elsewhere. In `objectstack-data/SKILL.md`, three routing-table phrases the sections below them repeat with their own links, and two sentences that said one fact twice. In `objectstack-formula/SKILL.md`, a third copy of the null guard and a source path the routing table holds. In `objectstack-ai/SKILL.md`, the sentence its MCP heading repeats, the `confirmText` bullet (`objectstack-ui` `rules/actions.md` holds it), and two sentences of the lock pitfall that `objectstack-data` `rules/validation.md` holds (a declarative action's write is dropped under the lock; `[]` marks a terminal state); the `surface` values are now listed once, in the new bullet. In `objectstack-automation/references/examples-flows.md`, phrases its `SKILL.md` rows already say: that `url` and `headers` are served as written, that a connector's input is judged against the action's `inputSchema` at dispatch, that `connector_action` dispatches a declared connector's action, and that an upload field is `type: 'file'`.
  
  One eval case per skill, in `objectstack-data/evals/objects-fields-relationships.json`, `objectstack-ai/evals/skills-tools-knowledge.json`, `objectstack-automation/evals/flows-triggers-approvals.json` and `objectui/evals/app-composition.json`.
- 7562db4: docs(skills): the automation flow examples teach that a subflow or map step checks the child flow's requiredPermissions
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-automation/references/examples-flows.md` said a `subflow` node is not an entrance for `requiredPermissions`, which stopped being true when a child flow's start began to admit the acting user. The note now states the rule: a `subflow` or `map` step asks the child's `requiredPermissions` of the user the run acts for, whatever the parent's `runAs`; a miss fails the step, which a `fault` edge can route, and the child never starts; a run that names no user holds no capability unless the server started it as the system, which a record-change run never is. The file stays inside its token budget: the added lines are paid for by shorter wording elsewhere in the same file, with no rule removed.
- b9be251: fix(i18n): a `zh-CN` reader gets a package's `zh-Hans` translations — one bundle per language
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: every Chinese (or Japanese, Spanish …) workspace running a package whose translations are written under the platform locale table's tag (`zh-Hans`, `ja`, `es`), which is what the rule asks for: `zh-Hans` is the write tag, `zh-CN` a read alias. The Starter is one.
  
  - **Before:** the i18n providers held each code as its own bundle. The platform plugins push `zh-CN`, a package ships `zh-Hans`, and the console asks `GET /api/v1/i18n/translations/zh-CN`, so it got the platform's strings and none of the package's: the Starter showed Companies / Company Name in a 简体中文 workspace. A package copy installed unmanaged (its translations stored as `translation` rows) was hit the same way. `GET /api/v1/i18n/locales` listed one language under two codes (`zh-CN` beside `zh-Hans`, `ja-JP` beside `ja`).
  - **Now:** `FileI18nAdapter` and the kernel's in-memory provider hold a bundle under the table tag of its code (`platformLocaleTagOf`), static and authored layers alike, and read every request the same way. `zh-CN`, `zh`, `zh-Hans` and `zh-Hans-CN` read one merged bundle; `t()` answers the same. The fold is the table's, so it also joins `en-US` to `en` and `pt` to `pt-BR`. When two spellings carry the same key, the later load wins in the static layer, and in the authored layer the spelling listed later wins; authored text still beats static text. A code the table does not know (`fr-CA`, `th`) keeps its own bundle.
  - `GET /api/v1/i18n/locales` (`toLocaleDescriptors`) lists one entry per language, by its table tag; `isDefault` marks the default's language. The descriptor shape is unchanged; a code a client sends is still accepted in any spelling the table reads.
  - `II18nService.getLocales()` on the in-repo providers reports loaded locales by table tag (`zh-Hans`, `ja`, `es`); a declared `i18n.supportedLocales` is still reported as written.
  - The authored-language rule (#15711: a request for the language the inline labels are written in walks no fallback chain) compares languages, not spellings. A stack declaring `defaultLocale: 'zh-CN'` (or `sourceLocale`) now negotiates a `zh-CN` request to the held `zh-Hans`, and that request still answers the authored label rather than the declared `fallbackLocale`'s row. Likewise an `en-US` request on a stack whose `sourceLocale` is `en` reads the inline English even when no `en` pack is held; a tag the table does not map (`en-GB`) still walks the chain. The console's flow-label chain (`loadLanguage`) applies the same comparison against `sourceLocale`, which `GET /api/v1/i18n/locales` still reports as declared.
  - The `objectstack-i18n` skill teaches the table tag as the write tag.
- 6a444fd: **Shipped in 19.0.0-next.6**, whose CHANGELOG missed this entry; listed here one prerelease late.
  
  docs(skills): the navigation page of objectstack-ui teaches the sign-in landing order the Console implements for a `default_on` app
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: `skills/objectstack-ui/rules/navigation.md` ("First app, per position") states the landing order the Console implements; eval 17 in `skills/objectstack-ui/evals/views-apps-actions-pages.json` expects it
  
  `skills/objectstack-ui/rules/navigation.md`, under "First app, per position", said that a `tabPermissions` `'default_on'` app opens only for a holder with no last-used app, on a desktop, ahead of the app that declares `isDefault: true`, and that phones ignore the value. The Console no longer works that way. The bullet now says what it does: holders of the set sign in to the `default_on` app at any width, ahead of the app they last used, unless an app declares `isDefault: true`, which is the landing for everyone.
  
  An author who followed the old text would declare `isDefault: true` on one app and `default_on` on each position's set, and every position would then land on the `isDefault` app. For a landing per position, declare `isDefault` on no app.
  
  The skill's eval follows: eval 17 in `skills/objectstack-ui/evals/views-apps-actions-pages.json` expects the same order, on a desktop and on a phone, and expects the answer to leave `isDefault` undeclared. Its assertions are unchanged.
  
  `content/docs/permissions/permission-metadata.mdx` (Tab Permissions) says the same and links the full order on the apps page, `content/docs/ui/apps.mdx`, "Where a sign-in lands".
  
  Nothing in the platform changes. The file's token count is unchanged at its ceiling, 2556.
- c524352: docs(skills): the data skill says an `update` or `delete` row policy only adds rows, and what a Modify All holder keeps beside it
  
  Clause-②: no
  Metadata-protocol: none
  
  No runtime or contract change: the skill now says what the platform already does.
  
  `skills/objectstack-data/rules/security.md` (§ Row-Level Security) said that among the policies that apply, a row none admits is denied, and stopped there. For a write that is not the whole rule, so an author could reach for an `update` policy to stop owners or sharers from editing, which it does not do. The paragraph now says:
  
  - An `update` or `delete` policy only adds rows to those the caller could write without it. On `update` those are the owner, `writeScope` depth, an `edit` share, the record's queue and, on a `public_read_write` object, every internal member; such an update gets no `using` stand-in for a missing `check`.
  - On `delete`, and on `update` of a `private` or `public_read` object, `modifyAllRecords` adds no row beside the policy: its holder keeps the rows they own or created, and on `update` an `edit` share or the record's queue admits that holder as it admits any member, with no `using` stand-in (transferring a row only those give them needs `allowTransfer`).
  - Such a holder's other updates still get the `using` stand-in: with no declared `check`, the stored row must match a policy's `using` or remain a row the holder owns or created. So a holder who transfers away a row they own and did not create needs a policy whose `using` the new row matches; an owner without `modifyAllRecords` is not held to that check.
  - On a `controlled_by_parent` detail the policy bounds every row.
  - To restrict edit, choose a tighter `sharingModel` or declare a `check`.
- 45d1ec4: docs(skills): the data skill says an `edit` share or the record's queue admits a Modify All holder on `update` beside a row policy
  
  Clause-②: no
  Metadata-protocol: none
  
  No runtime or contract change: the skill now says what #40230 shipped for #40216.
  
  `skills/objectstack-data/rules/security.md` (§ Row-Level Security) still said that beside an `update` row policy an `edit` share or the queue gives a `modifyAllRecords` holder nothing. The paragraph now says:
  
  - On `update` of a `private` or `public_read` object, an `edit` share or the record's queue admits a `modifyAllRecords` holder as it admits any member; such an update gets no `using` stand-in for a missing `check`.
  - Transferring a row only the share or the queue gives the holder needs `allowTransfer`, as for the member.
  - The holder's other updates still get the stand-in: the stored row must match a policy's `using` or remain a row the holder owns or created.
  - Unchanged: on `delete`, and on `update` of those objects, `modifyAllRecords` itself adds no row beside the policy, and the holder keeps the rows they own or created.
- 98eacf6: docs(skills): the automation flow examples teach when a `runAs: 'system'` child started from a subflow or map step is refused
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-automation/references/examples-flows.md` recommends the `subflow` route to elevate one write, and did not say when that route is refused. Its `requiredPermissions` note now states the rule: a `runAs: 'system'` child that a `subflow` or `map` step starts is refused `PERMISSION_DENIED`, whatever its `requiredPermissions`, for a run begun for a guest, a run naming no user that the server did not start as the system (a record-change run never is), and an AI service account. The note's list of runs the server starts as the system also names a door the system principal calls. The file stays inside its token budget: the added words are paid for by shorter wording elsewhere in the same file, with no rule, key, refusal code or example removed. One eval case covers the refusal.
- 9353c3f: fix(lint, skills): the refused-wildcard fix line names every tool a legacy action prefix reaches, and the published AI skill stops teaching `action_*` in an app skill
  
  Clause-②: no
  Metadata-protocol: none
  
  **`@objectstack/lint`: the fix line of `ai-skill-tool-wildcard` no longer under-lists.** A refused wildcard is answered with the tools it stands for. When the wildcard reached an older `action_<action>` spelling that is also a name of its own, the list named only that one tool and left out the object-bound actions the same spelling reaches at run time:
  
  - a top-level action `close` beside `crm_case.close`: `action_close*` listed `action_close`, and now lists `action_close` and `action_crm_case__close`;
  - a tool record named `action_convert_lead` beside `crm_lead.convert_lead`: `action_convert*` listed the record, and now lists `action_convert_lead` and `action_crm_lead__convert_lead`.
  
  Only the advisory list changes. The wildcard is refused at error as before, and an exact claim is judged as before: a near-miss of a name of its own (`action_convert_lea`) is still offered that name, `action_convert_lead`.
  
  **`@objectstack/skills`: `skills/objectstack-ai/SKILL.md` names every tool.** Its Skills section listed `action_*` among the names a skill's `tools` may hold. `os validate`, `os lint` and `os build` refuse a trailing wildcard in an app (package) skill, so the bullet now says to name every tool in `tools` (a platform tool, the stack's action tool or a `stack.tools` record), that `os validate` warns on any other name and that it refuses a wildcard. The file's token count is unchanged at its ceiling, 2243: the new clause is paid for by the `action_*` entry and the rule id that stood beside the warning, which `os validate` prints with it.
  
  The AI pages of the docs (`tools`, `agents`, `actions-as-tools`, `connect-mcp`) say the same: an app skill names each action tool, in its `action_<object>__<action>` spelling, and the wildcard is a pattern of the platform's own skills.
  
  Nothing to change in an app that already names its tools. An app whose skill still lists a wildcard is told the names to write by `os validate`.
- 9c589b1: fix(skills): objectstack-data says a `select` row policy cannot widen a `private` object
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: updated here — `skills/objectstack-data/rules/security.md` (Row-Level Security), `skills/objectstack-data/references/examples-objects.md` (Quick-Start Template); eval 41 in `skills/objectstack-data/evals/hooks-security-seeds-datasources.json` expects it
  
  `skills/objectstack-data/rules/security.md` said a read's `using` policies "AND into the query" and never said what they AND onto: the rows the object's `sharingModel` already gives the caller. Apps built from the skill made their core objects `private` and then gave each position's permission set a `select` policy naming one person's id (`owner == 'e03'`). On a `private` object a caller reads the rows they own and the rows shared to them; a `select` policy narrows those and adds none, so the app's users read none of the rows an administrator had seeded.
  
  The Row-Level Security section now carries one rule in place of its "prefer the sharing model over hand-written policies" bullet:
  
  - a `select` policy only narrows the rows `sharingModel` gives; on `private` those are the caller's own and shared rows;
  - for a position that reads rows other people own, choose `public_read` or `public_read_write` and narrow it with the policy, or keep `private` and widen it by `readScope` or a sharing rule;
  - never write a literal person id into a predicate: scope by `current_user.*` (the caller's id, or a membership key the roster object declares).
  
  The Quick-Start Template in `skills/objectstack-data/references/examples-objects.md` carried `sharingModel: 'private', // required in practice`. The comment now says when `private` is right (only its owner reads a case) and that everyone else reaches such an object by `readScope` or a sharing rule, not a `select` policy.
  
  Nothing in the platform changes: this is how reads have composed all along, and the docs page on row-level security already says "RLS narrows what the earlier layers already allowed; it never widens". An app whose users already read the rows they should needs no change. An app built the way above: move the object to `public_read` / `public_read_write` and rewrite each policy against `current_user.*`, or keep `private` and grant `readScope` or a sharing rule.
- 85eb3a8: docs(skills): the actions page of objectstack-ui says a record id in an action's own params is input the body checks, and its examples check it
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/rules/actions.md`, in the section on the body's `ctx`, now says which ids the platform reads as the caller for an action body or a registered handler: the call's `recordId` and its `_selectedIds`, and no other. A record id that arrives in the action's own params (a lookup param, or a custom key a handler action passes through) is the body's input, and the body, which runs trusted, reads that row and refuses unless the app's rule for that object lets `ctx.user` use it (its owner; an active catalogue row).
  
  The page's examples now follow that rule. The add-to-campaign example reads the campaign and refuses one the caller does not own, with a declared `NOT_OWNER` refusal. The add-invoice-line example refuses a product that is missing or inactive before copying its price. The convert-lead example keeps its `record.is_converted == false` guard and its `successMessage`.
  
  The skill's evals change to match: `skills/objectstack-ui/evals/views-apps-actions-pages.json` eval 3 expects the campaign body to check the campaign against `ctx.user` (and asserts `ctx.user`), and eval 18 expects the product check and no longer says the trusted body may read the price without one (and asserts `refusals`).
  
  `content/docs/ui/actions.mdx` says the same under "Authorization inside an action", beside the text on the selection read and the param pass-through, and points at the flow start door, which does load an input a flow reads as a record id in the caller's own scope.
  
  Nothing in the platform changes; this is how the action door already behaves. A caller-scoped read for action bodies is a separate card (#40212).
  
  The file's token ceiling moves from 4071 to 4172 (`scripts/check-skills-token-ratchet.mjs`), after paying down first in the same file: the `ctx` sentence's words "server-side", "target" and "scoped"; the `errorMessage` line of the reassign example (the `successMessage` / `errorMessage` bullet above it still teaches the key); the `timeoutMs` line and the `status` value of the add-to-campaign example (a body's `timeoutMs` is taught in objectstack-data, `references/data-hooks.md`); and a few connecting words in the new-tab warning and the closing note on lines written past the action.
- c71328e: fix(plugin-security)!: a kernel that composes SecurityPlugin boots only with an enforcing record-sharing service
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-interface-only packages/plugins/plugin-security/src/sharing-floor.ts#SecurityWithoutSharingError) No authorable key, accepted value or metadata type changes, and every metadata document that parsed before parses the same. What narrows is which plugin compositions boot: no stored row or authored value has to be rewritten. -->
  
  **BREAKING — upgrade note.** A kernel that composes `SecurityPlugin` must also mount `SharingServicePlugin` (`@objectstack/plugin-sharing`); it now refuses to boot otherwise. `SecurityPlugin` decides which objects and operations a principal may use, and the sharing service decides which rows, so the two are mounted together on every kernel, whatever objects it registers.
  
  - `bootstrap()` is refused with `SecurityWithoutSharingError` (exported by `@objectstack/plugin-security`), whose message names the fix. The check runs per kernel at `kernel:bootstrapped`, before any socket opens.
  - Only a sharing service whose enforcement middleware is installed counts. There is no switch that turns the check off, and `SecurityPlugin` does not mount the sharing service itself: the packages stay independent.
  
  Who moves, and the fix:
  
  - `os serve` with the default preset: nothing. `sharing` is on the always-on slate.
  - `os serve --preset minimal` with `auth`: list `sharing` in `requires` (`requires: ['auth', 'sharing']`).
  - A hand-composed kernel: mount `SharingServicePlugin` from `@objectstack/plugin-sharing` on every kernel that composes `SecurityPlugin`, beside it. On a host that runs one kernel per environment, that is every environment kernel, and the host's own kernel when it composes `SecurityPlugin`.
  
  What a kernel that mounts the sharing service for the first time now does, for API clients and tests alike:
  
  - Rows are scoped by each object's sharing model: a private object's rows are read by their owner and by the principals they are shared with, and an external member of an organization reads only the rows it owns on an org-readable object.
  - A by-id write to a row the caller cannot read answers `RECORD_NOT_FOUND` (404), as on every kernel that mounts the sharing service. It is still a refusal.
  - The sharing service registers its own objects, so the first boot creates their tables.
  
  `DevPlugin` (`@objectstack/plugin-dev`) composes `SharingServicePlugin` beside `SecurityPlugin`, so a dev stack boots as before and record sharing is enforced in it. The identity-objects kit example in `@objectstack/plugin-auth` mounts it beside `SecurityPlugin`, and the `objectstack-platform` skill states the rule.

## 18.6.0

### Patch Changes

- b51cb18: docs(skills): `objectstack-data` states what `writeRequiresMasterRead` asks when a master is set or emptied, and whose ownership floor binds an on-behalf-of write
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `rules/relationships.md` is more exact about a `controlled_by_parent` detail's two write opt-ins. Under `sharing.controlledByParent.writeRequiresMasterRead`, setting a master on a row and emptying one both ask read (the sentence read as if only emptying did), and both still ask edit under `ownerMayEdit`. On an on-behalf-of update or delete the ownership floor binds for both users, not one. The `ownerMayEdit` bullet now says "every other write, on-behalf-of included, still needs master edit" where it listed the writes, which pays for the added words: the file is the same size. The eval case for the key also fails an answer that writes `ownerMayEdit: true` beside it, in either order, or puts the key on the `master_detail` field.
- 551e628: docs(skills): `objectstack-automation` teaches the silent half of the after-save retried-callout rule
  
  Clause-②: no
  Metadata-protocol: none
  
  The `try_catch` row of the `objectstack-automation` skill already said that, in a `record-after-*` flow, a retry may not reach an inline `http` / `connector_action` node (refused when the flow is saved). It now also names the half that is not refused: when the retried inline call sits inside a `subflow` / `map` child, retried by either flow, the caller saves but is never armed, and `GET /api/v1/automation/_status` reports it `bound: false` with `unboundCause: retried_callout_in_subflow` until the child's `http` node is `durable: true` or nothing retries the call. One eval case covers it.
  
  The fault-edge note no longer spells the flow-level retry as `errorHandling.retry`, a key the schema does not have; it reads `errorHandling.strategy: 'retry'`.
  
  Paid in place, the token ceiling does not move. Five restatements were cut, each keeping another home: the trigger table's `Fires` column (the token and the hook column say it), "not a name-keyed map" (the array example beside it), "Not author-facing" (the same row's "author the container"), the hook `runAs` note's closing "declare `runAs: 'system'`" (the note's own first sentence), and "an inbound vendor callback is an `api` flow" (the Flow Types `api` row and integration recipe 4).
- 2c96e0d: docs(skills): renaming a position tells the author to re-point their own source, names the environment as an owner, and restores who may explain another user
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/security.md`, the **Renaming a position** paragraph: the holder carry moves holders only and rewrites no other reference to the old name, Setup-authored ones included, so the author re-points their own package source that names the old position (a `type: 'position'` sharing recipient, queue member or approver, a policy's `positions`, a `current_user.positions` predicate); the boot log lists stored references by table for an administrator. The not-carried list now says an old name recorded under another owner, a package or the environment, since the activation ledger records the environment as an owner too. § Assigning a permission set to a user says again who may ask `GET /api/v1/security/explain` about another user: a holder of `manage_users`, an administrator of one of that user's organizations, or a delegated `adminScope` covering that user. One eval case asks the rename with a same-package sharing rule. The `tabPermissions` pointer to objectstack-ui `rules/navigation.md` is kept, shortened. The file pays by dropping text that is stated elsewhere, and its token ceiling moves by the measured remainder: the kernel-name list (now a reference to the placeholder table in the same file), the membership-tier list (at the linked docs anchor), the second definition of `outside-closure` / `ambiguous-in-closure` (now a reference to the queue bullet above it), and short restatements. No schema or runtime change.
- b33365c: docs(skills): `objectstack-i18n` teaches `i18n.sourceLocale`
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-i18n` skill now teaches the optional `i18n.sourceLocale` key: the language the inline `label:` text is written in, which `os lint`, `os i18n check` and `os i18n extract` read (`i18n.sourceLocale`, else `i18n.defaultLocale`, else `en`; `--default-locale` overrides it for one run). `defaultLocale` is described as what it is, the locale a user who has not chosen one gets, so an app authored in English for Chinese users declares `defaultLocale: 'zh-CN', sourceLocale: 'en'`. The skill also states the current serving behaviour: label serving still reads inline text as `defaultLocale` text, so that stack declares `fallbackLocale: 'en'` to keep an `en` request on the authored labels. The coverage and extract sections say "source locale" where they said "default locale", and a new eval case grades the configuration.
- 6ec7b93: docs(skills): the hooks and i18n skills teach a handler hook's `refusals`, a code's `reasons` and its `params`
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `references/data-hooks.md` § Declared refusals no longer says only a `js` body can declare `refusals`: a `handler` hook (inline or named) can too, and only an `expression` body, or a hook with neither, is refused at save. Its example now declares a `reasons` entry (`on_loan`, thrown as `{ code, reason }`) and `params` (`due`, thrown as `params: { due }`), and the bullets say a `{{ name }}` hole is allowed only over a declared param, a reason missing from a code's `reasons` is refused like an undeclared code, and a reason's sentence is translated through `hooks.<hook>.refusals.<CODE>.reasons.<REASON>.message`. objectstack-i18n's SKILL.md names that key beside `hooks.<hook>.refusals.<CODE>.message`, and says a translation of a sentence with `params` keeps its holes. Four restatements in data-hooks.md were removed to pay for the new text.
- 9e0bc61: docs(skills): the data skill teaches the `dynamic` roll-up over a stored home amount
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/field-types.md` § Currency now says how a roll-up of a home-currency amount is drawn as money: a `sum` / `min` / `max` / `avg` `summary` over a child field that a `homeAmount.field` names declares `currencyConfig: { currencyMode: 'dynamic' }` with no `defaultCurrency`, and is then shown in the organization's home currency (`localization.currency`) instead of as a bare number. Metadata never names the home currency (ADR-0144), so the roll-up is never `fixed` with that code; `defineStack` (`os validate`, the build) refuses `dynamic` on any other roll-up, and a `count` carries no `currencyConfig`. One worked example and a matching eval case. To pay for it, two same-file restatements are cut: the `currency` row's list of `currencyConfig` keys (§ Currency spells each) and the Autonumber snippet (the `autonumber` row and the token table carry the same `CASE-{0000}` format). No schema or runtime change.
- a209074: Clause-②: no
  Metadata-protocol: none
  
  The published query and hook skill examples now filter on the platform's `owner_id` column with `{current_user_id}`, and the hook `find` example reads the caller's id from `ctx.session?.userId` instead of an unbound variable.
- 81af309: docs(skills): the data skill's roll-up guidance has the builder resolve a `security-rollup-source-unreadable` warning before finishing
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/relationships.md` § Roll-up Summaries now says what to do when a permission set reads a parent `summary` but not the child data behind it: grant the child read when the set should see the children, otherwise mask the summary on that set (`fields["PARENT.SUMMARY"]: { readable: false }`, after removing any View All / Modify All the set holds on the parent), with one worked example and a matching eval case.
- e71ecc1: docs(skills): the query skill teaches that a column with no value fails an ordering filter, and where a per-measure filter runs
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-query's `rules/filters.md` gains the rule that `$gt` / `$gte` / `$lt` / `$lte` / `$between` never match a row whose column is null or absent, in `where`, an aggregation's `filter` and `having` alike, with the `$or` + `$null: true` spelling that keeps those rows; the same section says `null` is not an ordering comparand. `rules/aggregation.md` no longer says a per-measure `filter` always forces the in-memory path: a driver that declares `supports.aggregationFilter` (`driver-sql`; `driver-turso` outside remote mode) runs it in the database, where it answers and is refused as the same condition is in that datasource's `where`, text collation included; on any other driver the engine evaluates it over the scoped rows. Its `having` section says `avg` / `min` / `max` over no rows is `null` and so fails an ordering test. One eval case covers the rule in a measure filter. Two restatements in `filters.md` were removed to pay for the new text: the case-sensitivity paragraph SKILL.md § String Operators carries, and a second `$between` example.
- b8456eb: docs(skills): an action that adds a child line sets the line's price, and a create policy tied to the caller gets a `current_user` default
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ui` `rules/actions.md` teaches that an action inserting a line item reads the price from the source the build declares (or takes it as a required param), because `lookupAutofill` and a stored `expression` do not fill it on a server-side insert. `objectstack-data` `rules/security.md` teaches that a `check` over a field the request never names refuses a plain create, and that `defaultValue: 'current_user'` on the tying `user` field fills it before `check` is judged. One eval case each.
- 24b6ae5: docs: deciding an in-app AI pending action is the person's own act, on their signed-in session
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ai` skill, the client SDK page, the actions-as-tools page and the `client.ai.pendingActions` docblock now say what the confirmation rule says for the in-app assistant door (`in-app-pending-action-decided-by-person`): only the person the assistant call ran as approves or rejects their item, in the app on their signed-in session. Another user's `ai:approve` does not decide it, and an API key or token is refused, even the person's own, and so is an AI identity. A client on a token can still list and get the queue. The door enforces this from the runtime release that carries the in-app door, not from this package release. Docs and docblock text only: no export, type, route or behaviour changes in these packages. The skill gains one eval case (an operator script on an API token asked to approve the queue).
- 8d827da: docs(skills): an `async` after-hook on a write event starts after the commit and is dropped on rollback; an `async` `afterFind` starts at dispatch
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/references/data-hooks.md`, the **Transaction** row of Before vs After Hooks: an `async: true` hook on `afterInsert` / `afterUpdate` / `afterDelete` starts once the outermost transaction commits and never runs if it rolls back, a failed commit included; on `afterFind` it starts as the read is dispatched; outside a transaction it starts at once. The row used to say "in the background, after commit" for every event and did not say the hook is dropped on rollback. Best Practices gains one DON'T: do not react to a refused or rolled-back write from an `async: true` hook, which never runs then; use a sync hook, whose `ctx.api` writes roll back with the write, or record it in the caller, where the write is made. Two eval cases exercise it: a background `afterInsert` that must not announce an order that did not survive, and a request for a background hook that records a failed insert. The file pays by dropping three restatements (the "Update by id" paragraph, which repeated its row of the `ctx.api.object` method table; the sentence above the `body` vs `handler` table, which repeated the table; and the closing sentence of the `findOne` note, which repeated its opening paragraph), so its token ceiling does not move. No schema or runtime change.
- 144cdc2: docs(skills): `objectstack-data` teaches the `lookupFilters` `{ $record }` reference and `orEmpty`
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `rules/field-types.md` now teaches a lookup filter that reads the record being edited. A `lookupFilters` value may be `{ $record: 'field' }`, or one lookup hop away, `{ $record: 'lookup_field.field' }` (at most one dot). It is the whole `value`, never a member of an `in` / `notIn` list, and pairs only with `eq`, `ne`, `gt`, `lt`, `gte`, `lte`. Only a record form resolves it; every other picker host leaves the entry out, and while the referenced value is empty the entry is dropped. `orEmpty: true` also matches a candidate whose column is null, with the same six operators. The picker re-queries when a referenced field changes, so that field is not also listed in `dependsOn`, which would add an equality filter on it. The section's example is now a quote's price-book lookup.
  
  Five restatements in the same file are cut to pay for part of it (the `secret` row's recommendation, which the `password` row states; the `autonumber` row's token summary and second format example, which the Autonumber section carries; and two repeats of "pad width is a minimum"). The data-modeling docs pages `relationships.mdx` and `fields.mdx` teach the same four points.
- 082f9c2: docs(skills): the AI and platform skills teach that a person confirms a gated MCP action, and that `run_action` and `resume_run` take no `confirm`
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-ai's MCP tool table no longer tells an agent to ask the human and retry `run_action` with `confirm: true`. The `run_action` row now says an action declaring `ai.requiresConfirmation: true` never runs on the call: the host's pending-confirmation service hands it to the person the call runs as and the answer is `status: 'pending_confirmation'` with a `pendingId`, a success the agent relays without retrying; an AI service account's refusal carries `details.reason: 'service_account'` at every action door. A paragraph under the table adds the rest: never send `confirm` to `run_action` or `resume_run` (a call carrying it is refused, on every action); a host with no pending-confirmation service refuses a gated call 428 with `details.reason: 'no_confirmation_service'`; and on a long-lived (stdio) server whose bridge serves these tools, a client that advertised form-mode `elicitation` is asked in the client, where `accept` runs the call once and a decline, a dismissal or five minutes without an answer refuse it (`declined`, `cancelled`, `timed_out`). The `delete_record` and `delete_records` rows are unchanged: those tools still read `confirm: true`.
  
  objectstack-platform gains a sixth rule under `requires:`: AI-door confirmation is a service the host registers, an `IActionConfirmationService` under `'ai.actionConfirmation'`, and the open build ships none. Two restatements were removed from that file to pay for part of the rule: "Never rebuild what the platform owns." in the App / Platform Boundary intro, which the bullets under it carry, and the `HonoServerPlugin` row's note that `os dev` and `os serve` register it, which the boot sequence lists.
  
  Three eval cases cover the teaching: an agent that retried with `confirm: true`, the answers to an in-client question together with the service-account refusal, and a host that wants its people to approve these calls in its app.
- ea28882: docs(ui, skills): a print page whose sections may break between sheets authors one `record:details` block per section
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/rules/pages.md`, § Print pages: one sentence after the page-break hints says that where sections may break between sheets, the author writes one `record:details` block per section, because `avoidBreakInside` keeps each block whole on one sheet when it fits (the qualifier the spec describe carries: a block taller than one sheet still breaks inside itself) and a multi-section block moves to the next sheet whole. The file pays for it within its token ceiling, which is not raised. It drops the sentence that said the console's print rendering was still to follow and that `os validate` warns the layout is not applied, which no longer holds: the console applies every `print` key. It also drops the words ", in full" from "must draw all it declares", which they only repeated; the "draws a window of its rows" refusal still covers a block that draws part of its rows. And § Routing model drops "regardless of which app you came from" after "one global `/docs/<name>` route resolves any doc": the same paragraph already says the viewer is platform-level and the URL has no package or app prefix. The docs page `content/docs/ui/print-pages.mdx` carries the same guidance under its key table. `avoidBreakInside` keeps its meaning; no schema or runtime change.
- 12b69e1: feat(formula): `rmbUpper(amount)` writes an amount in Chinese capital numerals (人民币大写) for printed quotes, contracts and invoices
  
  Clause-②: yes (widening) — a new CEL stdlib function, `rmbUpper(dyn): string`, registered by `registerStdLib` and advertised in `CEL_STDLIB_FUNCTIONS`; an expression that calls it was refused as an unknown function before, and nothing that worked before is refused or changes value.
  Metadata-protocol: added — a formula, predicate or flow value may now call `rmbUpper(...)`.
  Skills-docs: updated here — `skills/objectstack-formula/SKILL.md` lists it in the stdlib Numbers table, and `content/docs/data-modeling/formulas.mdx` adds the catalog row and an "Amount in Chinese capitals" cookbook entry.
  
  `rmbUpper(245000)` is `贰拾肆万伍仟元整` and `rmbUpper(10500.5)` is `壹万零伍佰元伍角`. A formula field reads it as text:
  
  ```ts
  Field.formula({ label: '大写金额', returnType: 'text', expression: 'rmbUpper(record.total_amount)' })
  ```
  
  - The amount is rounded once to 分, half away from zero, on the exact decimal it spells, so `1.005` is `壹元零壹分` and binary floating point never decides a cent.
  - One `零` stands for each run of zeros (`壹仟零伍元整`, `壹万零伍佰元整`, `壹亿零壹元整`), a ten is `壹拾`, the 万 and 亿 groups follow the usual rules, and the count of 亿 above 亿 is written with 万 (`壹拾万零壹亿元整`).
  - A whole amount ends in `整`; a 分 with no 角 writes `零` for the 角 (`壹元零伍分`); an amount under one yuan is its 角 and 分 alone (`伍角`).
  - `0` is `零元整`, a negative amount is prefixed `负`, and `null` reads `''`, so an empty total prints an empty line.
  - A number, a currency field and decimal text (`'245000.00'`) are read. Text that spells no number, a boolean or a list, and an amount of 10^16 yuan or more, is a runtime error rather than some text.
- d11756a: docs(skills): teach a flow record write's text envelope and its organization-language key
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-automation` now says that a `create_record` / `update_record` `fields` value takes a third form beside the literal and the CEL envelope: the text envelope `{ dialect: 'template', source }`, for a sentence people read. Its `source` is a text slot, it is written in the organization's language (the Localization setting when somebody set it, else the app's `i18n.defaultLocale`), never in the language of the person who started the run, a missing translation writes the authored text, and a Localization setting that cannot be read fails the node. A bare string stays a literal and is never translated.
  
  `objectstack-i18n` names the key that translation lives at, `flows.FLOW.records.NODE_ID.fields.FIELD`, beside the other keys that sit deeper than their group's `label`, and says `os i18n extract --no-objects-only` scaffolds it.
  
  To pay for the text, `objectstack-automation` drops three sentences that are said elsewhere: the CEL callout's pointer to `objectstack-formula` (the skill's description already says to load it), the Trigger Configuration lead-in listing a flow's top-level keys (the examples reference shows whole flows), and the pure-function row of the `functions` example (the same item says a flow function is a pure compute step).
- b3863b7: docs(skills): `objectstack-formula` teaches `label()` over a multi-select and the `timestamp()` refusal over a date field
  
  Clause-②: no
  Metadata-protocol: none
  
  The `label(record.f)` row of the `objectstack-formula` built-ins table now says what a select with `multiple: true` reads: each selected value's option label in the reader's locale, in the order the record stores them, joined with `, `; an empty selection reads `''`, as null does.
  
  The built-ins line that lists `timestamp(s)` now says that `timestamp()` parses only a full ISO instant, so over a `date` field (its `YYYY-MM-DD` text) the build refuses it as `date-text-call`, inside `+ duration(…)` arithmetic too, and that a date is shifted with `isoDate(addDays(record.d, n))`. Both are the behaviour `@objectstack/formula` already ships; the skill only teaches it. One eval case covers each.
  
  Paid down first under the standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068): three restatements were cut, each keeping another home — the `has()` paragraph's null-check sentence (the cheat-sheet `Null check` row), the template section's `shared/expression.zod.ts` sentence (Core contract and See also), and the translation-table note's per-matched-row clause (the §5 `previous` table). The token ceiling moves by the measured remainder, +11 (5997 → 6008).
- 5a50524: docs(skills): `objectstack-ai` says a `delete_record` the human named, with exactly one record matching, is already approved
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ai/SKILL.md`, MCP tools table, the `create_record`, `update_record`, `delete_record` row: "ask the human first, then retry" becomes the rule the `delete_record` tool description has carried since #34453. A request in which the human names the record to delete, with exactly one record matching, is their approval, so the agent sends `confirm: true` on that call without asking again. When the name matches more than one record, or the request does not identify one, the agent lists the candidates, asks which one, and sends `confirm: true` only after the answer. The server still refuses a `delete_record` without `confirm: true`; no schema or runtime change.
- f8d016c: docs(skills): `objectstack-ui` keeps a long form `simple`, and both skills name the `bulk` an `inlineEdit` save needs; `os lint`, `os validate` and `os build` warn when it is withheld
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/SKILL.md` § Form Views no longer caps `simple` at 15 fields or sends objects with many field groups to `tabbed`. `simple` (stacked sections on one scrolling page) is the default at any field count. `tabbed` is for sections read apart, and the row names its cost: a required field missed on another tab is flagged only on its tab, and the tab strip overflows on a phone. A new paragraph says how a long form stays `simple`: `collapse: 'collapsed'` on the object's `fieldGroups` entry or `collapsed: true` on a form section, `columns` as a per-row ceiling (unset, a section draws two), and `modalSize` for the New / Edit dialog (unset, `lg` or `xl` by field count). One eval case asks for a 42-field form and fails an answer with `type: 'tabbed'`.
  
  The parent's form saves an `inlineEdit` child's rows with the parent in one `/api/v1/batch`, and that route asks every object in it for `bulk`. Master-Detail Forms in `objectstack-ui` and § Inline Editing in `objectstack-data` `rules/relationships.md` now say so: a parent or child that declares `enable.apiMethods` must list `'bulk'`, or the save is refused `405 OBJECT_API_METHOD_NOT_ALLOWED`. An undeclared `apiMethods` allows it.
  
  A new authoring rule, `relationship/inline-edit-needs-bulk` (`lintInlineEditBulk`, exported with its id constant `RELATIONSHIP_INLINE_EDIT_NEEDS_BULK`), warns on an `inlineEdit` relationship (`true`, `'grid'` or `'form'`) whose parent or child declares `enable.apiMethods` without `'bulk'`: once per object, at that object's `enable.apiMethods`, with a fix line naming the value to add. It is registered for all three commands, so `os lint`, `os validate` and `os build` (and `objectstack dev`) report it. It is advisory and never fails a build. `references/lint-rules.md` lists it.
  
  The skill files pay for most of this by cutting text stated elsewhere, and the `objectstack-ui/SKILL.md` token ceiling moves by the measured remainder.
- 367e324: docs(skills): the query skill says where a zoned date bucket is computed
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-query's `rules/aggregation.md` no longer says a date bucket under a non-UTC `timezone` always keeps the whole aggregate call in memory. A driver that declares `supports.zonedDateBucketing` (PostgreSQL via `driver-sql`) buckets the date in the database when the zone resolves to an area/location (`Asia/Taipei`); on every other driver, and for a zone that resolves to none (`+08:00`, `EST5EDT`), the whole call still runs in memory. One eval case covers the sentence.
- 581c916: docs(skills): `objectstack-ask`, a skill for a client that answers business questions over MCP
  
  Clause-②: no
  Metadata-protocol: none
  
  A person who connects Claude Code (or another MCP client) to an ObjectStack app and asks it for a number now has a skill that tells the client how to answer. Until now that procedure was written only in the `list_datasets` tool description and on the page at `GET /mcp/skill`, and a client does not reliably read either before it picks a tool.
  
  The new skill `objectstack-ask` is for the connected client, not for a developer writing queries in code. It gives the steps in order:
  
  - Lift the business words of the question and call `list_datasets` with them as `terms`, in the user's own words and language.
  - Decide by `matches`. A word matches only when it equals a member's name, label or synonym (case, spacing, `_` and `-` aside), never by similarity. One measure match is computed with `query_dataset`, and the source is cited from the answer's `provenance`. Several matches are a question for the user. A dimension match alone is not an answer.
  - When nothing matches but the word is a loose form of several listed measures (a bare "revenue" beside Won Revenue, Annual Revenue and Planned Revenue), ask which one is meant and compute nothing yet.
  - Otherwise fall back to `aggregate_records` / `query_records`, and open the answer with a line saying it is not from a governed metric (非指标口径).
  - `membersWithheld: true` is reported as measures the user may not read, never as a metric that does not exist.
  - When no metric, object or field records what the question needs, say what is missing. Never answer from an assumed value.
  
  `objectstack-ai` and `objectstack-query`'s aggregation rules each gain one line pointing to it. Install or update the catalog as before (`@objectstack/skills`, then the sync); nothing else changes.
- d576509: feat(lint): a dataset measure or dimension that declares neither `synonyms` nor a `description` is advised
  
  Clause-②: yes (widening) — @objectstack/lint gains three exports on its "." entry: validateDatasetMemberVocabulary, DATASET_MEMBER_NO_VOCABULARY and the DatasetMemberVocabularyFinding type; nothing accepted before is refused
  Metadata-protocol: none
  
  A dataset member answers a business question through its vocabulary (ADR-0149 D1): `synonyms`, the words a person types for it, and `description`, a short business definition. Both keys are optional, so a dataset that declares neither on a member passes every check, and that member then answers only to its own name and label. A person who asks in other words, or in another language, matches nothing and gets a number from a plain object query instead of the governed metric.
  
  `@objectstack/lint` adds one advisory rule, `dataset-member-no-vocabulary` (`warning`). It reports once per measure or dimension that has no non-blank `synonyms` entry and no non-blank `description`, names the dataset and the member, and says what is lost. One of the two keys is enough to silence it. It runs at `os validate`, `os build` and `os lint`, and at the metadata publish door for a `dataset` write, where it is an advisory on the save response. Nothing is refused: a dataset that only feeds charts loses nothing by leaving both keys out. `os explain dataset-member-no-vocabulary` prints the full reasoning.
  
  The author-time rule count the CLI prints (`Running author-time rules (N)`) rises by one, to 70 for `os validate` and `os build`.
  
  `@objectstack/lint` exports `validateDatasetMemberVocabulary`, `DATASET_MEMBER_NO_VOCABULARY` and the `DatasetMemberVocabularyFinding` type.
  
  `@objectstack/cli`: `os generate dataset` now writes one `synonyms` entry on each member it scaffolds, seeded from a label the stack already declares (the title field's label on the dimension, the object's plural label on the record count), in whatever language that label is written in, under a comment that says to replace the seed with the words your users type and to add a `description`. A fresh scaffold therefore draws no finding. When a seed would answer to two members (a title field labelled like the object), the scaffold picks the next candidate, so the dataset it writes always parses.
  
  `@objectstack/skills`: the `objectstack-ui` dashboards rule now says, for every dataset member, to write `synonyms` as the words a person types, in the language of the brief, and a one-sentence business `description`; that one word names one member; and that a member with neither draws the new warning. Its dataset example gives the dimension a synonym too, and the skill's evals gain a case for a dataset authored from a Chinese brief.
- c21945d: docs(skills): `objectstack-data` teaches `rollupSourceUnreadableReason` beside `security-rollup-source-unreadable`
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data's `rules/relationships.md` named two ways to resolve `security-rollup-source-unreadable` on a permission set that reads a roll-up `summary` but not the child data under it: grant the child read, or mask the summary. It now names the third. When the request says the set should see the total but not the children, keep the column readable and add `rollupSourceUnreadableReason` to the set's entry for it: `fields: { 'project.task_count': { readable: true, rollupSourceUnreadableReason: 'Clients see progress counts, not tasks' } }`. The warning for that set and column is then reported as a note quoting the reason. A blank reason, or one beside `readable: false`, is refused at parse time. The reason is never added to silence a total the request withholds: that one is masked.
  
  The mask sentence now names Modify All alone as what must leave the set first. A set's own `readable: false` binds beside its own View All, so the skill no longer asks for View All to be removed.
  
  Six restatements in the same file are cut to pay for it, so the file's token ceiling goes down, 4229 to 4221. The skill's evals gain one case (the set sees the total but not the rows, so the answer acknowledges it with a reason) beside the existing mask case.
- ab1c734: docs(skills): objectstack-ui's SKILL.md is a router: first checks, run-time traps, where each rule lives
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/SKILL.md` goes from 15.7 KB to 9.0 KB and now holds three things. No rule's teaching changes; text moved, and the page says where it went.
  
  - **First checks.** The installed `@objectstack/spec` version against the skill's `compatibility` line; the object's declaration and the project's own view, app, action and dataset files; the type's contract (`references/_index.md` points at the Zod source in `node_modules/@objectstack/spec/src/`, which decides what to write; a running environment serves the parsed shape as JSON Schema at `GET /api/v1/meta/types`, where a defaulted key reads as required); `os validate` before reporting done.
  - **Seven traps that parse and then fail at run time.** A long form stays `simple`; a record with its line items is `inlineEdit` on the child's `master_detail` field (and `enable.apiMethods` must list `'bulk'`); a persisted chart binds a declared dataset; a filter token is presentation scope, not security; the object declares its record page. Two keep their own headings: `List Views` (keep the view kind the request names, with the nine kinds) and `Actions` (an operation is an `action` whose body calls the API).
  - **Where to go.** One table from the task to the file to open: list views, form views, navigation, record page, actions, dashboards and reports, pages and docs, and the React-tier block contract.
  
  The Navigation Item Types, Action Types and Report Types tables stay in `SKILL.md`, with the item and action keys behind their homes.
  
  Where the rest moved, each under its old heading text:
  
  - `rules/list-views.md` now carries **Form Views** (the three types, the long-form paragraph, the public form), **Master-Detail Forms (parent + child line items)** and **Field Conditional Rules in Forms**, plus the column-count pitfall under Column Features.
  - `rules/navigation.md` opens with `App.create`, the one-App-per-package rule, each navigation item type's keys (`label` and `icon` on every type but `separator`), `requiresObject` / `requiresService` and the `AppContextSelector` note.
  - `rules/actions.md` opens with what an action is, where it is registered, and why a record button needs a placement and a `js` body with `api.write`; a bare field ref in `visible` or `disabled` fails `os validate`, and a parameterized bulk mutation is `script`.
  - `rules/dashboards.md` says an omitted widget `layout` auto-flows, `position` is not a widget key, and a widget binding that resolves to nothing declared fails `os validate`.
  - `rules/pages.md` points at objectstack-query `rules/filters.md` for relative-date placeholders.
  
  A reader who linked `SKILL.md#date-macros--filter-placeholders`, `#master-detail-forms-parent--child-line-items`, `#form-views`, `#common-pitfalls` or `#verify-your-work` finds those headings gone from `SKILL.md`: the first is trap 4 and objectstack-query `rules/filters.md`; the second and third are in `rules/list-views.md`; `#common-pitfalls` is in `rules/list-views.md` (Column Features) and `rules/dashboards.md`; `#verify-your-work` is first check 4, with what the gate catches in `rules/actions.md` and `rules/dashboards.md`.
- eb7b09d: docs(skills): objectstack-data teaches that the package shipping a `fieldPatches` relabel translates that text in its own `translations`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/SKILL.md`, the `fieldPatches` paragraph: patched text is translated in the patching package's `translations`, under the owner's keys (`objects.crm_account.fields.industry.label`, `.help`, `.options.<value>`); the owner's translation of the text the patch replaced never applies, a pair `.custom` translation comes first on `/meta`, and a locale the package does not translate serves the patch text. This is the skill text for the behaviour `@objectstack/spec` 18 already ships; the docs page `data-modeling/object-extensions` teaches the same. One eval case asks where a dependent package's zh-CN strings for its patch go. The file pays in full by dropping restatement and its token ceiling does not move: the lead-in line under the Quick Reference heading, the second half of the multi-value-lookup note (the Relationship Patterns rows carry it), and the two unique scopes named again under the index example. No schema or runtime change.
- 62da8a3: docs(skills): trigger cases for the six metadata skills, and eval cases that grade the skill instead of a spelling or a missing project
  
  Clause-②: no
  Metadata-protocol: none
  
  `@objectstack/skills` ships each bundle's `evals/` as eval fixtures, inert in a consumer install. The six metadata skills (`objectstack-data`, `-query`, `-ui`, `-automation`, `-formula`, `-i18n`) each gain `evals/triggers.json`: 42 trigger cases, 12 of them near misses that should leave the skill alone. A trigger case carries `should_trigger: true | false` in place of `assertions` and is graded on whether the skill was loaded. Eleven existing cases had an assertion bound to one spelling of a right answer, or forbidding a token a right answer quotes; those assertions are narrowed. Thirty prompts that read as if a project were on disk now state that none is and what the answer should carry.
  
  The `@objectstack/scenarios` README documents how the checkout-only `skill-evals` runner grades and reports trigger cases and places a case's `files`. The runner is not in the package's published `bin` or `exports`, so nothing a consumer installs changes beyond the README text.
- b85dff0: docs(skills): the automation skill says who an `admin_rescue` request opens on
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-automation's `references/state-machines-and-approvals.md` no longer says that under `onEmptyApprovers: 'admin_rescue'` "only a privileged admin can act via Reassign". The row now says what the runtime does: the request opens on the organization's administrators. Nothing else in the row changes.
  
  No runtime change. In-code descriptions (one of them a comment that ships in `@objectstack/platform-objects`' build output) of the approval request's served `viewer` block now name its four leaves (`can_act`, `is_submitter`, `can_override`, `can_override_approve`) and say that Approve reads `can_override_approve` while Reject, Reassign and Recall read `can_override`.
- e556e3a: docs(skills): the `objectstack-ask` skill reads `candidates` for a word that matched nothing
  
  Clause-②: no
  Metadata-protocol: none
  
  `list_datasets` now answers a business word that matched nothing with `candidates`, the members the server offers as possible readings. The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it, still told a client to judge near readings itself from the catalogue. They now read the server's list, in the same rule the `list_datasets` tool description and the `initialize` selection rule state.
  
  What a connected client now reads, where it differs from before:
  
  - Step 1 names `candidates`: a word that matched nothing may have them, each a `{ term, dataset, member }` pointer to a member the same answer lists. A candidate is not a match.
  - A word with no match and one or more candidates is a question for the user. The client lists each candidate's label, its dataset's label and its description, picks none, treats none as a match and computes nothing until the user answers.
  - One candidate is a question too: the client asks whether it is the one meant. This replaces the earlier wording, in which one near form selected nothing and went to the fallback.
  - No match and no candidates for the word for a thing measured is the fallback to the object tools, with the answer saying no governed metric was used (非指标口径).
  - The client's own loose-form check is removed: the two rows that had the client judge whether a word was a loose form of several listed measures, and the paragraph that defined a loose form. This supersedes the loose-form sentences in this release's earlier `objectstack-ask` and `GET /mcp/skill` entries. Against a server that returns no `candidates`, a word with no match goes to the labelled fallback, which still names a listed dataset on the same object.
  
  The skill's eval cases cover several candidates, one candidate, and no candidates. `packages/mcp/src/ask-skill.generated.ts` is regenerated from the skill; no code path changes.
- 301b7c1: docs(skills): the i18n skill names the action table column label keys
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-i18n's SKILL.md lists `resultDialog.columns.{path}.{column_path}` and `preflight.columns.{path}.{column_path}` in the `_actions.{action_name}` row of its key table: the header labels of a `format: 'table'` answer field's columns, written beside `fields` and keyed by the table field's literal `path`, then by the literal `path` of one of its `columns[]`, each value a plain string. The `translation-target-unknown` paragraph gains the matching refusal (a field path that is no declared table field, or a column path the field's `columns[]` does not list), and the zh-CN example block shows the key as the platform's `sys_user` bundle spells it. One new eval case grades a result-dialog table whose headers stayed English, and the preflight eval case no longer says a `preflight` node holds only `fields`. The text is paid for in the same file by cutting five restatements, so the skill's token ceiling does not move.
- 3b4ffb2: docs(skills): the `objectstack-ask` skill loads for every question about the app's records, asks back without a figure of its own, keeps terms whole and declines a record kind it cannot see
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it, now tell a connected client:
  
  - The skill is for every question answered from the app's records, before the first data tool call, even one that names no metric: what has been claimed, spent, sold or paid so far, as well as a number, a total, a ranking, a breakdown, a trend or a list ("how much", "so far", 「一共」 join the trigger words).
  - A term sent to `list_datasets` is the user's noun phrase for the thing, kept whole ("travel budget", not "travel" and "budget") and without the verbs, time words and question words around it ("trip days", not "trip days requested").
  - A reply that asks the user back states no figure of its own (no count, total or option number): each option is named by its label in a bullet, and its description is quoted as written. It asks only about matches or candidates for words the user wrote; a word with no match and no candidates goes to the object fallback instead of a question about another word's matches.
  - The object fallback opens with one rule: when the question names a kind of record that no listed object or dataset is, the client says it cannot see those records here (they may be hidden from it) and stops, and never answers from a different object that merely links to them.
  
  Two sentences in the `candidates` row of step 2 that restated step 1 and the paragraph under the table are removed. The skill's eval cases add a question about what has been claimed so far and a question about a record kind no listed object shows. `packages/mcp/src/ask-skill.generated.ts` is regenerated from the skill; no code path changes.

## 18.5.0

### Patch Changes

- d683e6f: skills(objectstack-api): a flow door's `FLOW_FAILED` `details.innerRefusal` is the refusal any node met, not only a write's
  
  The flow-door paragraph described `innerRefusal` as the refusal "a node's write was refused with" and listed three codes as if they were the set. On `main` it is filled by a data node's refused read or write (any declared 4xx, its code the `ErrorCode` member a record save of the same call answers) and by a `script` node whose function name is ambiguous or outside its package's reach (`RESOURCE_CONFLICT`). The paragraph now says so and gives the codes as examples. The "Choosing between `apis:` and a code handler" table now links the `script` node row to objectstack-automation's package rule (silently-wrong item 3) for which function runs, without restating it.
  
  Clause-②: no
  Metadata-protocol: none
- 6e23180: docs(skills): the dashboards rule says a parent-path record-currency amount admits no grouping, and the data evals measure the parent-path `currencyField`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ui`'s dashboards rule said a `currencyMode: 'record'` amount refuses `sum` / `avg` / `min` / `max` "unless grouped by its code field". For a `master_detail` child amount whose `currencyField` is the parent path (`'invoice.currency_code'`), no grouping is admitted: the engine's aggregate door refuses it whatever it groups by, and the analytics cube door never matches a dimension to a dotted code field. A dashboard author who grouped by the path was refused. The rule now says so in one parenthesis, points to `objectstack-data` → Field Types → Currency for the declaration, and names the two single-currency shapes to measure instead: the amount's `homeAmount` field or the parent's `summary`. To pay for it, two clauses whose home is the package source are deleted from the same comment: what a result column carries (`AnalyticsResult.fields` in `@objectstack/spec/contracts`) and the "not judged" list of the measure-currency check. `objectstack-data`'s `objects-fields-relationships` evals gain a case for an invoice whose line amounts follow the invoice's currency, with the `lookup` path refused. No schema or runtime change.
- 34c0522: docs(skills): the `manifest.namespace` paragraph lists `runs` among the namespaces a package may never declare
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-platform` named `actions`, `connectors`, `global`, `hooks`, `oauth` and `trigger` as the route literals a package namespace may never spell, but the address grammar's refused set (`NAMESPACE_REFUSED_LITERALS`, derived from `NAMESPACE_POSITION_LITERALS` in `@objectstack/spec/kernel`) also holds `runs`, the literal in the inbound hook's namespace position. An AI author who picked `runs` met the refusal only at `os validate`, build or the install door. The list now names all seven, in the set's sorted order. No schema or runtime change.
- 7e61983: docs(skills): the automation skill says what two packages shipping one flow function name now get, since function names are held per namespace
  
  Clause-②: no
  Metadata-protocol: none
  
  Since engine `function` joined `NAMESPACE_SCOPED_BARE_NAME_TYPES` (ADR-0150 D2/D9), two packages declaring two different `namespace`s may each bind a function of one name, each flow's `script` node running its own package's, and the cold boot no longer warns for that pair. `objectstack-automation` still said every two-package pair makes the boot warn `Bare-name conflict at boot`. Item 3 of "Valid-but-silently-wrong" now says: packages of two namespaces each run their own; within one namespace, or where a package declares none, the later bind is refused at install, and a boot holding such a pair warns `Bare-name conflict at boot`. The guard refusal for a flow whose package holds none (two holders in reach, or one only outside its `dependencies` closure: `RESOURCE_CONFLICT`) is unchanged. No schema, accept set or behaviour changes.
- 4c5c93d: docs(skills): the automation skill says a flow that runs after a record change may not retry an inline outbound call
  
  Clause-②: no
  Metadata-protocol: none
  
  The platform refuses a flow whose start node runs it after a record change (`record-after-create`, `-update`, `-delete`, `-insert`, `-write`) when a retry reaches an `http` node without `durable: true` or a `connector_action` node (`flow-after-save-inline-retry`), because the save waits for the run. The published automation skill now says so, so an author following it is not refused at the save door first.
  
  - **`@objectstack/skills`** (`objectstack-automation`, `SKILL.md`): the `try_catch` row says that in a `record-after-*` flow neither its `retry` nor the flow's `errorHandling.strategy: 'retry'` may reach an inline `http` or `connector_action` node, since the save would wait out every attempt. The `http` row gives the fix: `durable: true`, which queues the request on the messaging HTTP outbox, or where none is wired sends it once in the background, unretried, so the run gets no response. The `connector_action` row gives its fix: drop the retry, or run the flow on demand or on a schedule. A credential still never goes in an `http` node's `url` or `headers`, as the `http` row already says.
  - To pay for those words, three sentences that restate text with another home are cut: the screen row's `progress` field list (home: `content/docs/automation/flows.mdx`, the screen progress table), the trigger note's "unless you must modify or reject the record" (home: the trigger table's before rows), and Verify your work's bare-reference sentence and command block (home: **objectstack-formula** § Verify your work and its flow-condition note). No schema, runtime or behaviour changes.
- 25febd3: docs(skills): a stored computed field reads only its own row; the skills name the cross-record and volatile-input warnings
  
  Clause-②: no
  Metadata-protocol: none
  
  The three places the published skills tell an agent to move a `formula`'s `expression` onto a stored field now say what that field may read. `objectstack-data` → Relationships → Computed column owns the sentence: a stored computed field reads only its own row; a related record's value (`record.product.unit_price`) keeps what it held at the row's last write and draws the `stored-expression-cross-record-input` warning, so it stays a `formula` (read time, not totallable) or becomes a snapshot a flow on the related object writes, and a field left stored is repaired by `os migrate stored-expressions --object OBJECT --field FIELD --changed --apply`; the clock (`now()`, `today()`, `daysFromNow()`, `daysAgo()`), the acting user, `can()` and `hasCapability()` are fixed at the write and draw `stored-expression-volatile-input`; a `formula` keeps them current, and for the clock a scheduled flow does too. The `formula` row in `rules/field-types.md` and the total-over-a-computed-value bullet in `objectstack-ui` `rules/dashboards.md` point to it. The dashboards bullet also stops saying existing rows have no backfill: rows a publish did not fill are filled by `os migrate stored-expressions --apply`. Both rules are warnings, not refusals; no schema or runtime change.
- 6c5d31f: docs(spec,skills): `SkillSchema.tools` is described as what it now does on an MCP server, not as inert in the open framework
  
  Clause-②: no
  Metadata-protocol: none
  
  Since 18.4.0 the prompt surface `registerSkillPrompts` (`@objectstack/mcp`) installs offers a skill on `prompts/list` and `prompts/get` only when the server it is installed on lists every tool the skill binds. The published texts still said the binding was authored for the cloud runtime and inert in the open framework, or that every skill with instructions is served to any connected client. They now state the rule; no schema, accept set or behaviour changes.
  
  - **`@objectstack/spec`**: the `SkillSchema` class JSDoc, the `tools` JSDoc and its describe text (so the generated JSON Schema description and the skill reference page), plus one clause on the `instructions` JSDoc. `tools` is bound by the cloud agent runtime and read by MCP: a plain name is served by a tool of that name, a trailing wildcard by any listed tool it matches, and an `action_<name>` entry (or `action_*`) also by `run_action`. A skill that binds no tool is offered as before, and `prompts/get` answers a withheld skill as it answers a prompt name no skill derives. The rule reaches every server `registerSkillPrompts` is installed on, `MCPServerRuntime`'s HTTP door and a host's own `McpServer` alike, stdio included; `MCPServerRuntime.bridgePrompts`, which projects skills onto the long-lived server without it, applies no such filter. `surface` and `triggerConditions` stay cloud-runtime-only.
  - **`@objectstack/skills`** (`objectstack-ai`): the built-in-skills note says the same, and the `instructions` row calls it the one field the open edition serves, since the open edition now reads `tools` as well.
  - **`@objectstack/spec`**, liveness ledger (`liveness/skill.json`): the `tools` entry cites its in-repo reader, `skillBindingServed` in `packages/mcp/src/skill-prompts.ts`, beside the cloud readers, and its note no longer calls the key cloud-runtime-only.
  - **`@objectstack/mcp`**: the README's Prompts section says which servers apply the rule. `bridgePrompts` lists every skill that carries instructions on the long-lived server; the HTTP door and any server a host installs `registerSkillPrompts` on offer a skill only when that server lists every tool it binds.
  - The agents guide (`content/docs/ai/agents.mdx`) carries the rule under its two-halves table and advises binding a skill only to tools its intended connections serve. The MCP connection guide (`content/docs/ai/connect-mcp.mdx`) says a skill is offered only where its tools are: its example skill, bound to `query_records` and `action_resolve_case`, is not offered to a token without the `actions:execute` scope, which lists no `run_action`.
- 0f6439d: docs(skills): the `notify` selectors say when `org:members` reaches nobody, and show the computed `owner_of:` form
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-automation` § `notify` said `org:members` reaches every member of the run's organization, else that of the record the notification is about, and was silent on a run with neither. There the resolver warns in the server log and returns nobody while the node still succeeds: under the `single` posture, a `schedule` flow that declares no start-node `organization` and has no record hits it (under `group` the notification write itself is refused and the node fails). The line now says so, matching `content/docs/automation/flows.mdx`, and says the warning for an unrecognised `org:` value is a server-log one too. The `owner_of:OBJECT:ID` line now shows the form a flow needs, an envelope that builds the string from a computed id (`source: "'owner_of:crm_case:' + record.case_id"`). Paid for in the same file, no ceiling moved: the `NotifyConfigSchema` `strictObject` clause that restated "an undeclared key is a named parse error", three ADR asides, and the pointer that sends side effects to an object hook, which the skill's own description and objectstack-data already carry. No schema or runtime change.
- 426bf65: docs(skills): the object `enable` capability table names `aiReadable`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/SKILL.md` gains one row in the Object Capabilities (`enable`) table: `aiReadable` opens read-only AI access (query, get one, aggregate, describe, list; never a write) on a platform `sys_*` object, never on the stored-metadata family (`sys_metadata`, `sys_metadata_history`). An app object never declares it: any declared value, `false` included, is refused at parse (`aiReadExposureRefusal` in `@objectstack/spec/data`). No schema or runtime change.
- 539f2d1: docs(skills): a suite composes under `manifest: 'preserve'`; a flat composition with two or more apps under one app or module package id is refused
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-platform` `references/bootstrap.md` § Multi-App Composition said no app in this repo uses `composeStacks()` and gave no strategy for a suite. It now says that a suite (an app package plus module packages, one app each) composes with `composeStacks(stacks, { manifest: 'preserve' })`, which keeps each package's own id, as `examples/app-multi-package` does, and that a flat `manifest` (`'last'`, the default, `'first'` or an index) keeps one manifest, so two or more apps under one `app` or `module` package id are refused with `STACK_SINGLE_APP_VIOLATION` (422). `objectstack-ui` `SKILL.md` § App Navigation names the same remedy for a suite's further apps. Both files pay for the new text by deleting restatements in the same file; their token counts stay under their ceilings. No schema or runtime change.
- b5f2f51: docs(skills): a vetted hook template refuses two records of one owner over overlapping time
  
  Clause-②: no
  Metadata-protocol: none
  
  The platform has no declarative way to say "two leave requests of one person may not overlap": a validation rule sees one record and a unique index compares equal values only. That rule stays in a hook script for now, and the published data skill now carries the form to copy.
  
  - **`@objectstack/skills`** (`objectstack-data`, `references/data-hooks.md`): Common Patterns gains pattern 5, a `beforeInsert` + `beforeUpdate` hook with a sandboxed `body`. On update it merges the stored row under the patch and leaves the record itself out of the count; it names the ignored statuses with `$nin`, so a status added later, or a row with no status, still counts; `datetime` ranges are half-open, so 18:00–21:30 and 21:30–23:00 do not overlap, and for `date` fields the author sets `DATE_ONLY`, which counts the end day as booked; it declares `runAs: 'system'`, so the count also sees rows the saver cannot read; and it refuses through a declared `refusals` entry (`OVERLAP`, `409`). Its known limits are stated next to it: two concurrent saves can both pass, a recycle-bin restore runs no insert hook, an import with automations off skips hooks, rows of one bulk insert or update do not see each other, and a row with no start or end is neither checked nor counted. The `object`, `events`, `priority`, `async` and `onError` subsections under Key Properties, and the `previous` example and the Cross-Object API note under Hook Context API, are removed: each restated the comments of the `defineHook` example, the sandbox `ctx` table, the `ctx.api.object(name)` section, the Before vs After table or Best Practices. No schema, runtime or behaviour changes.
  - The record hooks page (`content/docs/automation/hooks.mdx`) carries the same template with the reason for each line and the same limits.
- f588614: docs(skills): the formula skill's Want/Write table names the hours-between form
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-formula/SKILL.md` gains one row, "Hours between" → `double((datetime(record.end_at) - datetime(record.start_at)).getMinutes()) / 60.0`, beside `daysBetween` (whole days), and the date-arithmetic note names that form as the hours exception. It is the same form the date-subtraction refusals now name (#32980's fix); no authorable surface changes.
- 8e63ed8: docs(skills): the security rules teach a position rename through `renamedFrom`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/security.md` § Renaming or removing a shipped access item gains one paragraph: a renamed position declares its earlier names in `renamedFrom: ['old_name']` and is never deleted and re-added, since holders name a position by its bare name and a deleted one leaves them granted nothing. At boot the security plugin moves the old name's holders (`sys_user_position`) to the new name in every organization, idempotently. It moves holders only: sharing-rule, queue and record-share recipients, pending approvers and invitations that name the old name are listed in the boot log for an administrator. The paragraph names the claims it does not carry: an old name still a position anywhere, claimed twice, recorded under another package in the activation ledger, switched off, or claimed by a disabled package. The file pays for the paragraph in place (no ceiling change): it drops the illustrative `com.acme` and `hr` / `ops` package examples, two of the three example wildcard sets, the `sys_secret` storage sentence (encryption at rest is taught in `rules/field-types.md`), the adapter-written-rows aside, and three short asides. No schema or runtime change.
- 6a28a27: docs(skills): the navigation rule teaches the approvals inbox entry the way the platform's Account app writes it, gated on the approvals service
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ui`'s navigation rule taught the approvals entry as a `type: 'object'` item on `sys_approval_request` gated by `requiresObject: 'sys_approval_request'`. An app that copied it hid the entry from every non-administrator approver until some approval request already involved them: the object metadata read answers 404 to them until then, and the console prunes a `requiresObject` entry against the objects it is served. The rule now teaches the inbox component, `{ type: 'component', componentRef: 'approvals:inbox', requiresService: 'approvals' }` (the shape of `nav_account_approvals` in `@objectstack/platform-objects`), which the server keeps in the served navigation whenever plugin-approvals registers its `approvals` service, and says in one line why `requiresObject` is wrong here. The matching eval expects the same shape. No schema or runtime change.
- 6d14603: docs(skills): a hook that enforces a business rule declares `refusals` and refuses by code, not with a free-text throw answered `HOOK_ABORTED`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data/references/data-hooks.md` § Declared refusals now opens with the rule: a hook that enforces a business rule declares a `refusals` catalogue, one code per rule, and its body throws the code; a throw with no code is answered with the platform's `HOOK_ABORTED`, which is for failures nobody planned. The section's example is now a cross-object state guard (only an in-stock asset can be checked out, `ASSET_NOT_IN_STOCK` at 409). It also says which hook form can declare `refusals` today: only a sandboxed `js` `body`; a `handler` hook, an inline TS one included, is refused at save. It says how the refusal reaches the wire: the status's `code` (default 400), with the hook's code as `declaredCode`. Best Practices and the Error Handling intro point to it. Common Patterns' delete guard (`crm_protect_strategic_accounts`) declares `STRATEGIC_ACCOUNT` and `OPEN_OPPORTUNITIES` and throws them instead of two free-text errors; the second message no longer carries the count, since a catalogue message takes no parameters. `objectstack-data/rules/validation.md` § External / Custom Validation now teaches the same thing: its tax-ID hook declares `TAX_ID_BLOCKED` and throws it instead of `new Error('Tax ID is blocked')`. Both files pay for the new lines by deleting restatements in the same file. No schema, accept set or behaviour changes.
- 3968a57: docs(skills): the `controlled_by_parent` authoring guidance teaches `sharing.controlledByParent.writeRequiresMasterRead`
  
  Clause-②: no
  Metadata-protocol: none
  
  The data skill's relationship rules said every write of a `controlled_by_parent` detail needs edit on its master, with `ownerMayEdit` as the only opt-in. They now teach the second opt-in as well: with `writeRequiresMasterRead: true` on the detail, whoever can read the master inserts, updates and deletes detail rows under the detail's own object permissions, row-level security and field-level security, on re-points and on each opted-in chain hop too; an on-behalf-of write needs both users to read the master, and the platform ownership floor still binds predicate and on-behalf-of updates and deletes. The rules name its parse refusals (beside `ownerMayEdit: true`, off a `controlled_by_parent` object, one level up) and that `security-controlled-by-parent-owner-policy-without-opt-in` stays silent on such a detail. Without the key every write still needs edit on the master. The optional-master paragraph says setting or emptying a master asks read under the opt-in. One eval prompt covers the opt-in. The lookup and junction examples drop their boilerplate parent objects to pay for the new text inside the file's token ceiling.
- ccf2899: docs(skills): `objectstack-data` evals 11, 12 and 14 carry their own `must_contain` literals in the reference answer
  
  Clause-②: no
  Metadata-protocol: none
  
  In `objects-fields-relationships.json`, three evals listed `must_contain` literals that their own `expected_output` described only in prose, so the reference answer failed its own grader: eval 11 (`type: 'select'`, `type: 'state_machine'`), eval 12 (`type: 'summary'`, `type: 'formula'`) and eval 14 (`label: '公司名称'`, `value: 'active'`). Every literal is the spelling the data skill teaches on `main`, so the reference answers now spell them; eval 14's options are written in the skill's `{ label, value }` shape. No assertion, schema or runtime change.
- d4e3dcc: docs(skills): an owner, assignee or 负责人 in a request is the injected `owner_id`, never a second same-label field
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack-data teaches that a request's owner, assignee, 负责人 or 处理人 is the platform's injected `owner_id`, not a second person field beside it. A handler the request names apart from the owner is a `user` field that grants no access, with a label no other visible field carries, the injected `owner_id` (Owner, 负责人), `created_by`, `updated_by`, `created_at` and `updated_at` included. To pay for the text inside the file's token ceiling, SKILL.md drops a ruling date, four ADR asides, two zod pointers that `references/_index.md` already carries, an internal constant name, a sentence restating its heading and a link the Quick Reference list already gives. The Quick-Start Template's support case no longer declares an `assigned_to` user field, and a new eval asks for a ticket app with a 负责人.
- b070e1c: fix(core): a data import resolves a lookup cell naming a detail record within the master the same row names (#33523)
  
  Clause-②: yes (narrowing) — widening: a row whose master identifies one of several same-named details now resolves it, where it was refused `reference_ambiguous`; `@objectstack/core` exports `referenceScopeSources` and the types `ReferenceMaster` and `ReferenceScopeSource`, `RefResolver` and `coerceFieldValue` take an optional scope, `coerceRow` an optional source row, `CoerceContext` an optional `referenceMasters`, and `ExportFieldMeta` an optional `dependsOn`. Narrowing: a row that names a master and a detail only another master carries is refused `reference_not_found`, where the detail was linked across masters; and a caller who cannot read the target's master field (or a `dependsOn` `param` field) is refused `reference_not_found` for a scoped lookup cell that the unscoped lookup resolved, because the scope puts that field into the caller's own filter and a filter on a field the caller cannot read is refused.
  Metadata-protocol: none
  Skills-docs: `content/docs/data-modeling/import-mappings.mdx` gains "A lookup cell is resolved within the row's own master"; `skills/objectstack-data/rules/relationships.md` names the scoping under `master_detail`.
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any authorable schema is added, removed, renamed or re-shaped. `master_detail` and `dependsOn` are read as declared; the change is in how the import runtime resolves a cell, and no stored row is rewritten. -->
  
  **What changes.** A detail's name is often unique only inside its master: two contracts can each carry an "Advance 30%" billing milestone. The import resolved a lookup cell across every record of the target, so a row naming contract B and "Advance 30%" failed with `reference_ambiguous`. A lookup cell is now resolved within the row's own master when either:
  
  - the lookup's target declares a `master_detail` field, and exactly one other single-value reference column of the row points at that master object and is filled in; or
  - the lookup field declares `dependsOn`, and the row fills in the sibling field it names (the string form compares the target field of the same name; `{ field, param }` compares `param`). This is the filter the record form's picker applies; the `master_detail` inference above has no counterpart in the picker, so for a lookup without `dependsOn` the import is stricter than the form.
  
  Inside that scope a tie is `reference_ambiguous`, and a name that only another master carries is `reference_not_found`; it never resolves to another master's record. The same holds for the match-key pass of an update or upsert import, so a key column naming a detail is grouped by the value the row's own pass resolves, for one level of master: a master column outside the key columns is resolved unscoped in that pass, so in a chain such as account → contract → milestone the two passes can differ.
  
  **What stays.** A row that leaves the master blank is resolved across the whole target as before, `reference_ambiguous` on a tie. Two columns of the row pointing at the master object (a bill-to and a ship-to account) do not say which one is the master, so neither scopes; `dependsOn` says it. A master cell that fails its own lookup scopes nothing. Every lookup still reads as the importing caller: the scope only adds conditions to the same read, so a record the caller cannot read never matches.
  
  **Field permissions.** Because the scope is part of the caller's own filter, a caller who cannot read the target's master field, or the field a `dependsOn` entry names as `param`, has every scoped candidate refused, and the cell answers `reference_not_found` even for a detail the caller can read and whose name is unique. The same row resolved before this change. It fails closed and discloses nothing.
  
  **Remedy for a narrowed row.** A pasted id is scoped too, so a row that means another master's detail has no way through in one import. Correct the master cell; or, when the cross-master link is intended, leave the master column out of the import and set it in a second update. For the field-permission case, grant the importing caller read access to that field, or leave the master column (or the `dependsOn` sibling) out in the same way.
  
  **Docs.** `content/docs/data-modeling/import-mappings.mdx` describes the scoping under cell coercion; the data skill's relationships rule names it under `master_detail`.
- 412fbf7: skills(objectstack-ui, query, automation): examples name the injected `owner_id` as the record owner, not an `assigned_to` / `assignee` field
  
  objectstack-data teaches that a request's owner, assignee, 负责人 or 处理人 is the platform's injected `owner_id`. The other skills still taught a separate `assigned_to` / `assignee` field as the owner, so an agent loading both got conflicting teaching. Now the objectstack-ui list-view columns, the "mine" filter, the kanban and gantt columns, the reassign action's param and the dashboard metric filter use `owner_id`. The column that relabelled `assigned_to` as "Owner" is gone. The "mine" filter links to objectstack-data § Relationship Patterns. The objectstack-query `expand` example and the objectstack-automation `notify` recipients do the same. Evals: objectstack-ui views evals 1 and 12 and objectstack-query eval 4 now expect `owner_id`. Views eval 2's reference answer no longer spells the `requiresObject` literal its own assertion forbids.
  
  Clause-②: no
  Metadata-protocol: none
- b4698f7: docs(skills): the automation skill says what a clashing flow function name really does: the later package installs, and none of its functions or hooks bind
  
  Clause-②: no
  Metadata-protocol: none
  
  Item 3 of "Valid-but-silently-wrong" in `objectstack-automation` said a second package holding a function name of the same namespace (or of none) is "refused at install". No install door judges a function. The hook binder's bind refuses it (`claimBareNameFunctions`), the runtime binder logs `Failed to bind declarative hooks` at `error`, and the package installs anyway with every function and hook of that owner unbound, the names that do not clash included. The skill now says that, keeps the remedy (rename, or another namespace), and splits the two moments it used to merge: a pair both held at boot warns `Bare-name conflict at boot`; a holder bound after the boot is the one left unbound. This corrects the "refused at install" sentence of the `32522-skills-automation-function-name-per-namespace` entry. To stay within the file's token budget, two restatements are shortened: the flow door's `400 FLOW_FAILED` answer (taught in `objectstack-api`) and the `outputVariable` explanation (shown by the example under it). No schema, accept set or behaviour changes.
- 5abcad0: docs(skills): four automation, query and ui evals spell their own `must_contain` literals in the reference answer
  
  Clause-②: no
  Metadata-protocol: none
  
  Four evals listed a `must_contain` literal that their own `expected_output` did not contain, so the reference answer failed its own grader and the eval could not tell a right answer from a wrong one. In each the literal is what the skill teaches and the reference answer named it in prose, so the reference answer now spells it: `objectstack-automation` `flows-triggers-approvals` case 20 writes the node as `type: 'subflow'`; `integrations-declared` case 2 writes the two `update_record` fields as `{ dialect: 'cel', source: … }` envelopes, as the Stripe recipe in `references/integration-recipes.md` does; `objectstack-query` `filters-pagination-search` case 2 says `keyset` in lower case; `objectstack-ui` `analytics-inline-vs-dataset` case 1 says each widget names the dataset in `dataset`. No assertion, prompt, schema or runtime change.
- 3be1347: docs(skills): the platform Driver Selection Guide says Memory and MongoDB may refuse a query capability SQL serves
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-platform`'s Driver Selection Guide now opens with one sentence: Memory and MongoDB may loudly refuse a query capability the SQL drivers serve. Query capabilities are built for the SQL drivers first, at their fastest shape, and no slower path is built only to keep the other drivers in step. To pay for the sentence, the same section drops the replaced lead "Drivers are the storage layer:", the SQL row's "Knex.js under the hood" aside, and the "no example app does" aside on keeping drivers out of `plugins:`. No schema or runtime change.
- 8b6c145: docs(skills): the data-hooks query example filters on the injected `owner_id`, not a hand-named `owner`
  
  Clause-②: no
  Metadata-protocol: none
  
  The `ctx.api.object(name)` query-shape example in objectstack-data's `references/data-hooks.md` now filters `task` on `{ owner_id: uid }`. The old `{ owner: uid }` named a field the object does not have unless an author hand-adds a second owner beside the injected one; on an object without it the query is refused with `400 INVALID_FILTER`. The objectstack-data eval about a required `user` field with `deleteBehavior: 'restrict'` now names that field `reviewer`, a role apart from the record owner, instead of an `owner` field that holds the ticket.
- b440ffb: The data-hooks reference names the two body doors, `ctx.email.send` (`email.send`) and `ctx.activity.append` (`activity.append`), in its sandbox `ctx` table and capability list. A hook body cannot send mail; mail on a record change goes through an action, a job or a flow. An activity entry's `type` is the app's own value, never a platform type, and the call stays outside `ctx.api.transaction`.
  
  Clause-②: no
  Metadata-protocol: none
- 81371e1: docs(skills): the automation skill says an email-template hole's `default:` argument is literal text, never a path (#32678); the administrator guide says an in-app message that reached nobody is refused 409/503 instead of confirmed (#32825).
  
  Clause-②: no
  Metadata-protocol: none

## 18.4.0

### Minor Changes

- d59a1eb: feat(spec): a `page:header` declares `placedActions: true`, the explicit opt-in to draw every action of the bound object placed at `record_header` / `record_more`, read live (#30018)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  - **`placedActions`** on a `page:header` component's `properties` (`PageHeaderProps`, the `ComponentPropsMap['page:header']` row): `true` asks the header to draw every action of the page's object whose `locations` include `record_header` or `record_more`, read live from the object's metadata, in place of an authored `actions` id list. An action another package places on the object is then drawn without editing the page. Optional with no default: an unset key stays unset in the parsed output.
  - **The `actions` list keeps its meaning.** An authored list is the whole set the header draws, and a header with neither `actions` nor `placedActions: true` draws none of the object's actions. `placedActions: false` beside a list is accepted and changes nothing.
  - **Refused together.** `placedActions: true` beside an authored `actions` list, an empty one included, is refused at `properties.placedActions` by `os validate`, `os build`, `os lint` and the page save door (`component-props-invalid`, an error). The message names both keys and asks the author to keep one: `actions` for a curated list that is the whole set, or `placedActions: true` for every placed action. Nothing that parsed before is refused: until this release `placedActions` was an unknown key on the closed shape.
  - **Declared ahead of its reader.** The console's header renderer does not read the key yet, so a header that sets it draws what the same header without it draws (none of the object's actions unless `actions` names them). The key's describe opens with `[PLANNED — not yet rendered]` until the renderer reads it.
  - The published JSON Schema `ui/PageHeaderProps` still accepts the pair: the rule depends on the value `true`, which no projected refinement pattern states, so the parse refuses it and `dropped-refinements.baseline.json` records the site.
  - `@objectstack/skills`: `objectstack-ui` `rules/pages.md` names the key in the component catalogue, marked not drawn yet, and drops a refused-shape clause from the print-page paragraph that the sentence before it already states.
- 45916c9: docs(skills): the data skill teaches a field rename through `renamedFrom`
  
  Clause-②: no
  Metadata-protocol: semantic
  
  `objectstack-data`'s schema-evolution table gives a field rename its own row (declare `renamedFrom: ['old_key']` on the new key; the sync carries the column's values), and its evals ask for one.

### Patch Changes

- 1c34fd7: docs(skills): an objectstack-data eval checks that a vendor field is relabelled with `fieldPatches`, never redeclared in `fields`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/evals/objects-fields-relationships.json` gains case 7: an author wants HotCRM's `crm_account.industry` to read "Sector" instead of "Industry". The accept set requires `fieldPatches` on a `defineObjectExtension` authored in `hotcrm.custom` (an option's label keyed by its stored value where the field declares its own options); it refuses `industry` redeclared in `fields`, which takes the field over and cuts it off from HotCRM's upgrades. No skill text changes.
- 7c1eeb1: docs(skills): the objectstack-data skill now leads a hook author to the save notice
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-data` rule index described `rules/lifecycle.md` as retention-only, and `references/data-hooks.md` listed no `notice` member, so an author writing a save hook from this skill never found `ctx.notice(message)`. The index entry now names the save notice, and the sandbox `ctx.*` table and the `HookContext` listing each carry a `notice` row that points at `rules/lifecycle.md` § Save Notice. Growth is paid by same-file deletions of restated prose; both token-ratchet rows are re-locked down at the landed counts.
- bc9eaf6: docs(skills): the automation skill's OAuth recipe teaches the installer-supplied client
  
  Clause-②: no
  Metadata-protocol: none
  
  Recipe 6 of `objectstack-automation/references/integration-recipes.md` now shows `clientSource: 'installer'` beside a declared `clientId` + `credentialRef`, with when to use which: a declared client for an app its publisher deploys, the installer form for one installed on deployments the publisher never sees. The administrator registers a client with the vendor against the `redirectUri` the connection's status read answers, connects with `{ clientId, clientSecret }` (no secret for a public client; a reconnect naming no client keeps the stored one), and the connection reads back `client: { source: 'installer', clientId, hasSecret }`, never the secret.
- 0d40aa1: docs(skills): with no `searchableFields` declared, a field marked `searchable: true` joins the default search set
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `objectstack-data`, `objectstack-query` and the `objectstack-ui` list-views rule taught the record-search auto-default as type-only: the name field plus the text-like and `select` columns. A field marked `searchable: true` was described as doing nothing, and a `$searchFields` override naming one as refused.
  - **Now.** Each says what the platform resolves: with no `searchableFields` declared, the set `search` scans, and the set a `$searchFields` override may name, is the type-based default plus every field marked `searchable: true`, of any type except `secret`, `password`, `vector` or a virtual `formula`. Each also says what does not change: `searchable: false`, the default, never removes a field the type default scans, and declaring `searchableFields` chooses the set. The enum half of the type default is spelled `select` alone, as the resolver has it.
  - No schema, key or behaviour changes.
- 89803c5: docs(skills): the platform skill teaches the `contributions` member of the package customizations read
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-platform/SKILL.md` now names `contributions` beside the overrides, extensions and switched-off items that `GET /packages/<id>/customizations` lists: one entry per item another package adds to the base, stamped with its `packageId`; a `field` or `flow` entry names the base's `object` it is on, a `nav` entry names the base's `app`, its `group` when it targets one, and the item id as `name`; `counts.contributions` counts items, not packages. The text is paid for by deleting three restatements in the same file, so the token ceiling is unchanged.
- 322b6bf: docs(skills): objectstack-automation says a flow's record nodes treat a computed filter operand as a value, never as a query operator
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Now.** § Filter operands states the rule from the service-automation change: a computed operand is a string, number, bigint, boolean or date, or at an `$in` / `$nin` / `$between` comparand a list of them with no empty entry. Anything else fails the node as a guard before the query runs. The fix: make the expression evaluate to the compared value (for a record, its `id`), and write conditions in the filter itself. The table of failures a `fault` edge does not route now names that refusal beside the `null` operand.
  - `SKILL.md` stays under its token ceiling (no ceiling moves). No schema, key, command or behaviour changes.
- dd9add6: docs(skills): objectstack-platform says the D11 close refuses a package-less write only where the row moves as a declared override, and an added email-template locale keeps that write
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The ADR-0146 customization paragraph said a pre-D11 unbound Setup row's package-less save, reset and rollback are refused once it is movable. That is false for a row of an email-template locale the base does not ship: `os migrate packageless-overlays` moves it as the pair's own member (`addedMember`, no `overrides`), and the close judges only the declared-override move, so that row's package-less write stays open before and after its move. The clause also left out publish, which the close refuses too.
  - **Now.** The clause says the close covers a row movable as a declared override, lists save, publish, reset and rollback, and says an email-template row at a locale the base does not ship moves as the pair's own member and keeps that write. The file stays at its token ceiling: a duplicate "CLI Commands" pointer section is cut, its home the Part 3 pointer to `references/operations.md`. No rule is removed; no schema or behaviour changes.
- 987ff33: docs(skills): teach that a save and `os validate` refuse `titleFormat`
  
  Clause-②: no
  Metadata-protocol: none
  
  - `objectstack-data` (object properties table) and `objectstack-formula` (template carriers) no longer call `titleFormat` deprecated: since #29499 the metadata save gate and `os validate` refuse an object that declares it (`title-format-retired`), and it moves to `nameField`. The formula skill drops the sentence that restated the template grammar cell beside it.
  - ADR-0079 D3 gains a dated amendment note citing ruling 6574393684 and #29499; the decision is unchanged.
- cde9a80: docs(skills): the automation skill teaches that an approval's decision outputs are enforced at the decision
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `skills/objectstack-automation/references/state-machines-and-approvals.md` said only that a typed `decisionOutputs` entry renders the matching record picker in the decision dialog (`multiple` collects an id array). An agent writing an approval flow from it could read `type` and `multiple` as widget hints and not know that a value the next step cannot use is refused.
  - **Now.** The *Recording a decision* section says what the approvals service enforces, on approve and reject alike and before any write: a picker value must resolve through the `expression` approver's resolvers (`user` by any account's record id, `department` by record id in the request's organization, `team` by record id not owned by another organization, `position` by the machine name of a position someone in that organization holds); `multiple: true` takes a list of distinct values for every kind, bare keys included, and without it one value; any other non-blank value is refused with `400 VALIDATION_FAILED` naming `outputs.KEY`. The Console sends a list for a `multiple: true` text output. The existing `lead_review` node is the example. The file stays within its token ceiling (5724 of 5730).
- 3abe011: docs(skills): the automation skill's OAuth recipe names a stdio MCP server's credential route as `transport.credentialEnv`
  
  Clause-②: no
  Metadata-protocol: none
  
  Recipe 6 of `objectstack-automation/references/integration-recipes.md` said a `stdio` server's credentials ride `transport.env` — the literal-in-metadata route the `connector-credential-literal` advisory warns against. It now says what the `mcp` provider does: the grant-bearing kinds stay `http` only; a `stdio` server takes a static `auth: { type: 'bearer', credentialRef }`, handed to the child process in the variable `transport.credentialEnv` names, never a literal in `transport.env`. Paid inside the file's token ceiling by dropping the opening paragraph's restatement of two facts that keep their homes: the packaged spec (SKILL.md § Integrations are declared, not coded) and where an `api` hook's secret goes (SKILL.md's `secretRef` row and recipe 4). No eval asserted the old route; none changes.
- 6a4737a: docs(skills): objectstack-data teaches `relatedList` placement by each value's role, not by record-page tabs or columns
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `rules/relationships.md` said `relatedList: 'primary'` draws "a full-width table in the details column after the first field section (in the Details tab, no tab of its own)" and that `true` / omitted is "a side card (the shared **Related** tab)". The spec's `relatedList` describe no longer names any tab or column, so the skill taught a page layout the record page does not draw.
  - **Now.** The three bullets follow the spec describe: `'primary'` is part of the record's main content, a full-width table in the record's detail body (still the default for an inline-edited `master_detail` FK); `false` means the child object is not shown on the parent record page; `true` or omitted is an auxiliary panel on the record page. Layout stays ADR-0085's to define.
  - The file gets smaller and stays under its token ceiling; no ceiling moves, no schema, key or behaviour changes.
- 7bafab3: docs(skills): `objectstack-ui` no longer says `page:header`'s `placedActions: true` is not drawn, and an eval exercises it (#29951)
  
  Clause-②: no
  Metadata-protocol: none
  
  - `rules/pages.md`: the component catalogue's `page:header` row says `placedActions: true` draws every placed action, read live. The console's header renderer reads the key since #29951's ui half, so the "not drawn yet" qualifier #30018 wrote is dropped.
  - `evals/record-page.json`: a third case asks for a custom full record page whose header shows every action packages place on the object; the expected answer keeps the page and its tab strip and sets `placedActions: true` on the `page:header` node, with no `actions` id list beside it.
- b83e1d0: test(skills): the platform skill's evals ask for push notifications on an `os serve` deployment
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-platform/evals/config-plugins-ops.json` gains case 12: the prompt asks to turn on push notifications for an `os serve` deployment, and the expected answer declares `requires: ['push']` with a top-level `push:` key on the stack definition and writes no secret inline (the APNs signing key and the Firebase service-account JSON are named by reference). The assertions stay with what `objectstack-platform/SKILL.md` teaches today, the `push` token and the top-level key; the push block's transport and vendor shape are not asserted until the skill teaches them.
- 0ce44c9: docs(skills): the i18n skill lists a lookup or master-detail field's translatable `relatedListTitle`
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The `objectstack-i18n` object-level table listed `label`, `help`, `placeholder`, `options` and `inlineTitle` under `fields.{field_name}`, so an author had no word that the related-list title on a parent's record page is translatable.
  - **Now.** The row adds `relatedListTitle`: the title of the related list a `lookup` or `master_detail` field draws on its parent's record page. The key sits on the child object's field, and an untranslated title keeps its authored text, never the child's label.
  - The paragraph under *Diff & Coverage Schemas* saying `getCoverage()` / `suggestTranslations()` have no shipped implementation is cut; *Service Contract* in the same file says the same, and the section's opening sentence now names the two schemas as those methods' return shapes. No schema, key or behaviour changes.
- f9e5bef: feat(trigger-api): an `api` hook verifies the vendor signature its start node declares (`config.signature`)
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@objectstack/trigger-api`.** `start()` reads the hook's one verifier with `apiTriggerVerifierOf(binding.config)` (`@objectstack/spec/automation`). A start node that declares its sender's scheme (`config.signature`: DocuSign Connect's base64 `X-DocuSign-Signature-1`, a Stripe-style `t=…,v1=…`, a GitHub-style `sha256=`) now admits a correctly signed post that was answered `401` before. That scheme REPLACES the `x-objectstack-signature` check for its hook: the declared header is read on both faces of the door (the self-hosted mount and `handleInboundHook`) with `Headers.get`, so a repeated field is its one joined value; the HMAC-SHA256 is computed under the key `config.secretRef` names (read at every post through the engine's reader, `503` while it has no value), over the raw body or `<t>.<raw body>`; each digest is decoded strictly to 32 bytes and compared with `timingSafeEqual`, any one of several `v1` elements matching (a key roll); and a timestamped scheme is held to `HTTP_SIGNATURE_TOLERANCE_SECONDS` from `@objectstack/core`. A body-only scheme has no replay window, as the contract states. A valid `x-objectstack-signature` admits nothing on such a hook, and a post without the declared header is refused. A declaration the spec answers `unusable` arms a hook that refuses every post before any secret is read and never falls back to `x-objectstack-signature`; a declared scheme bound without the engine's `config.secretRef` reader is refused at `start()`. Every failure is the same `401 INVALID_SIGNATURE` with its own cause in the server log (`declared-header-absent`, `declared-header-malformed`, `declared-prefix-missing`, `declared-no-digest`, `declared-mismatch`, `declared-outside-window`, `declared-unusable`), never the key, the header value or the body. A hook that declares no scheme is verified exactly as before.
  - **`@objectstack/lint`.** `validateFlowApiTriggerSecret` grades an `api` hook by that same reader: a usable declaration is ready on its `config.secretRef` alone, and an unusable one is the new error `flow-api-trigger-signature-unusable` (with its `os explain` entry), located at the key the spec refuses. It fires only on a declaration the flow parse already refuses, so no stack that passed before is refused now.
  - **`@objectstack/skills`.** The automation and api skills teach `config.signature` where they said a vendor-signed callback cannot be admitted.
- 07595c0: docs(skills): the `page:header` title row drops the retired `breadcrumb` and names the live `placedActions: true`
  
  Clause-②: no
  Metadata-protocol: none
  
  - `skills/objectui/guides/page-builder.md`: the `page:header` sentence named `breadcrumb` among the title row's keys. `PageHeaderProps.breadcrumb` is a `retiredKey` tombstone since @objectstack/spec 17 (ADR-0087 D2), and the props lint refuses an authored one. The row now lists `title`, `subtitle`, `actions` or `placedActions: true`; the last two are refused together.
- 1f92c72: docs(skills): objectstack-platform teaches the stack's `push` block in `references/operations.md` (Mobile push): `transport: 'direct'` with `apns` / `fcm` blocks is the transport served today, each secret is named by `credentialRef` and never written inline, and the hosted relay (also what `{}` reads as) is refused at boot until its sender ships; the `requires` table points `push` at it, and the push eval case asserts the shape
  
  Clause-②: no
  Metadata-protocol: none
- 0e42aef: docs(skills): the platform skill names every type a pair's declared override is served for, and that removing the pair's item serves the base's again
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-platform/SKILL.md`, the "Customizing an installed package (ADR-0146)" paragraph: a `.custom` pair's declared override is served for a view, dashboard, report, email_template, translation, flow, page, app, dataset, doc, book or mapping (the paragraph named six), and removing the pair's item (`DELETE …?package=hotcrm.custom`) serves the base's document again (ADR-0146's revert, which the paragraph did not say). The package's evals gain a dataset-and-page override case and a removal case.
- 83fc231: docs(skills): a `notify` node that writes no link opens the record that started the run
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The `objectstack-automation` skill's `notify` example commented its click-through keys as "a PAIR, else dropped", so a record-triggered flow's notification looked like it linked nowhere unless the author wrote `sourceObject` + `sourceId: record.id`.
  - **Now.** The example says what the runtime does: a node that writes none of `sourceObject`, `sourceId` and `actionUrl` links to the run's trigger record when it has one (a record change other than a delete, a time-relative sweep's row, an action started on a record). An explicit pair or `actionUrl` wins; half a pair is still dropped; a run with no trigger record links nowhere. A new eval asks for a record-triggered notification that opens its record and expects no source keys written.
  - No schema, key or behaviour changes.
- 43ae284: docs(skills): `objectstack-platform`'s plugin-development reference no longer teaches the removed `feature_flags` settings namespace
  
  Clause-②: no
  Metadata-protocol: none
  
  The "Feature Flags" section listed a `feature_flags` settings manifest with `ai_enabled` / `beta_*` toggles and `OS_FEATURE_FLAGS_*` env overrides. That namespace was removed from `@objectstack/service-settings` (reading it is refused with `SETTINGS_UNKNOWN_NAMESPACE`, and the env vars do nothing). The bullet now gives the live answer: a plugin that needs an org toggle declares its own `SettingsManifest` and registers it on the `settings` service.
- 4cfb351: docs(skills): an object extension that renames `label` without `pluralLabel` clears the base plural
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data` § Object Extension Model still says an extension can add but never remove, and now names the one exception the object fold has: an extension that sets a new `label` and no `pluralLabel` takes the base's `pluralLabel` off the served object unless a tenant authored that plural, so an author who renames an object sets both to keep a plural. An extension that repeats the label it extends removes nothing. The Lifecycle Hooks pointer line drops its second link to `references/data-hooks.md`, which the catalog list and the backfill paragraph already link. No schema, key or behaviour changes.
- 6a983a1: docs(skills): the platform skill teaches the declared action override and its access-widening refusal
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `objectstack-platform`'s customization paragraph (ADR-0146) listed the types a `.custom` pair's declared override is honoured for without `action`, and `content/docs/concepts/metadata-lifecycle.mdx` said an `action` override was not served yet. Both have been false since `action` opened (ADR-0146 D9).
  - **Now.** The skill lists `action` and says what an action override may change: it keeps the base's `objectName` (the doors match the base's action as `OBJECT:NAME`, and moving it to another object is refused `declared_package_ships_no_such_item`), and it replaces the behaviour (`type`, `body`, `label`, `visible`, …) whole for whoever could already run the base. Dropping a `requiredPermissions` entry, turning `ai.exposed` on or `ai.requiresConfirmation` off is refused `403 NOT_OVERRIDABLE` with rule `declared_action_widens_access`. The docs page says the same, and the skill's evals gain a case for it.
  - No schema, key or behaviour changes.
- a4c3246: docs(skills): teach an action param's `widget` key in the action dialog
  
  Clause-②: no
  Metadata-protocol: none
  
  - `objectui` (`rules/protocol.md`, inline params): the widget-config list gains `widget`. It names a registered field widget that draws the param instead of its `type` widget (`'permission-ref'` on a `text` param is the permission-set picker); an unregistered name keeps the `type` widget, and the selection bar's bulk dialog does not read it. The server still validates the submitted value by `type`.
  - `objectstack-ui` (`rules/actions.md`, field-backed params): a field-backed param inherits the field's `widget` only while it keeps the field's `type` or restates it; a param that overrides `type` names its own `widget`.
  - Paid inside the token ceilings by removing restatements in the same files. No schema, key or behaviour changes.
- 6b2129f: docs(skills): the objectui project-setup guide names where uploads live now that `@object-ui/providers` is gone
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `objectui/guides/project-setup.md` sent a third-party app to `@object-ui/providers` for `UploadProvider` / `useUpload`, in the provider-stack list and in the decision matrix. That package is retired and gets no further release.
  - **Now.** `UploadProvider` / `useUpload` come from `@object-ui/fields`; the ObjectStack storage adapter `createObjectStackUploadAdapter` comes from `@object-ui/data-objectstack`; the `UploadAdapter` / `UploadOptions` / `UploadResult` contract is `@object-ui/types`'s, re-exported by `@object-ui/fields`.
  - The troubleshooting section drops two monorepo-only tips (the Turbo cache block and the "downstream packages need built `dist/`" line), which a third-party app consuming published packages never needs.
  - No schema, key or behaviour changes.
- 254f2ec: docs(skills): objectstack-i18n teaches the five-step locale ladder that `resolveLocaleAmong` runs (exact, case-insensitive, same platform-table language, base language, first registered variant), so a `zh-TW` request is taught to reach a registered `zh-Hant` bundle rather than the first `zh-*` one
  
  Clause-②: no
  Metadata-protocol: none
- af1d59b: docs(skills): objectstack-api's Metadata API section teaches the `/meta/:type` list door's `?names=a,b,c` filter (one comma-separated value; an unknown name absent, an empty value refused `400`, the `package` list refuses the key) and its closed query set (`package`, `preview`, `object`, `include`, `id`, `names`, `locale`; any other key `400 VALIDATION_ERROR`)
  
  Clause-②: no
  Metadata-protocol: none
- dfa179a: docs(skills): the automation skill teaches the mail `option` formatter for a notice's select label, and that a user target owns a row only while an active member
  
  Clause-②: no
  Metadata-protocol: none
  
  Two lines in `objectstack-automation/SKILL.md`, each following a platform change that landed before it. In the `notify` section: an option label in a notice is written in the mail `template` as `{{ stage | option:opportunity.stage }}`, which prints the label in each recipient's language and is mail-only (refused in an inline `title` / `message`) — never `label()` in `templateData`, which is evaluated once per run, before recipients fan out. In "Assignment rules": `assignTo: { type: 'user', value: '<id>' }` names an owner who holds the row only while an active member of its organization, else the row is written ownerless. Eval 15 of `evals/flows-triggers-approvals.json` grades the notice case. The docs page `automation/queues-and-assignment-rules` gains the organization-authored `sys_assignment_rule` rules beside the declared ones: evaluated first, by `sort_order` then name, first match wins, a failed read of the organization's rules routes nothing, and the active-member rule for a `user` target. Paid inside the skill by deleting the CRM Automation Blueprint section (the `src/flows` layout objectstack-platform's bootstrap reference carries) and two restatements.
- 8ddb6b7: docs(skills): the `objectstack-data` record-currency backfill hint names `--org` and `--all-organizations`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/field-types.md` pointed an agent that switched a stored currency field to `'record'` at `os migrate record-currency-codes` with no flag. Since #30737 that command fills one organization's rows with `--org ID`, writes the one code into every organization only with `--all-organizations`, and refuses a run with neither on a database whose rows belong to more than one organization. The hint now says so. To stay inside the file's token ceiling, a sentence in the autonumber delimiter rule that restated the rule's own heading is removed.
- 3479c33: docs(automation): the notify click-through default says a before-create run links to its record only when the caller wrote the id
  
  Clause-②: no
  Metadata-protocol: none
  
  A `notify` node that writes none of `sourceObject`, `sourceId` and `actionUrl` links to the run's trigger record when the run has one. Four texts enumerated that run as "a record change other than a delete", which includes a before-create run (`record-before-create`, or the insert leg of `record-before-write`). On that run the record is the write's input, and the driver issues the id at the write, after the hook, so the input carries an id only when the caller wrote one; with no id the notification links nowhere. The runtime is unchanged. The texts now say "a record change other than a delete or a before-create", and that a before-create run links only when the caller wrote the id:
  
  - the `NotifyConfigSchema` docblock and the `sourceObject` / `sourceId` descriptions in `@objectstack/spec`, and the reference page generated from them;
  - the `notify` node's docblock and config descriptions in `@objectstack/service-automation`, which is the wording source;
  - the Flows guide and the automation skill's `notify` example.
  
  The same texts said that a `sourceId` evaluating to `null` "leaves the key unset". It is a written key: the node then writes a half pair, which is dropped rather than defaulted to the trigger record. The node's failure text, the guide and the schema say so.
  
  A test pins that a notify on a `beforeInsert` run whose record carries no id writes no `source_object` / `source_id`, and that one whose caller wrote the id links to it. No key, shape, default or refinement changes.
- 1120389: docs(skills): objectstack-platform's `references/operations.md` spells `os package install`'s server flag `-u/--url` (in place of the removed `-r/--runtime`) and names the new `-t/--token` (env `OS_RUNTIME_TOKEN`) beside `--email/--password` as the target runtime's credential, matching the CLI
  
  Clause-②: no
  Metadata-protocol: none
- 0e73de8: docs(skills): the authoring skills teach one naming rule, every metadata name a package authors starts with its namespace
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `objectstack-platform` stated the prefix rule for objects only, and claimed `os lint` warns on bare app, page, dashboard, flow, action, report and dataset names whenever a namespace is set. The examples across the skills named flows, actions, hooks, pages, dashboards, reports, datasets, queues, positions, permission sets, assignment rules, agents and skills bare (`lead_conversion`, `sales_rep`, `support_intake`).
  - **Now.** `objectstack-platform` states the rule once, beside the object rule: every metadata name a package authors starts with its namespace (`crm_send_email`, `crm_sales_rep`). The exceptions are fields, object extensions, container views and translations (`<ns>_<locale>`). It also says what is enforced today: `defineStack` refuses a bare object name, `os build` refuses a bare doc name, and `os lint`'s `naming/namespace-prefix` warns only on a name one package declares twice. Every example and eval that showed or generated a bare non-object name now carries `crm_` (or its package's namespace where the snippet has one), cross-references included.
  - Connector ids, the inbound api flow whose name is part of its webhook URL, and the datasource whose name keys its password variable keep their names. No schema, key or behaviour changes.
- 253eab0: docs(skills): the data skill's Field Groups section teaches a group's `visibleWhen` and `requiresFeature`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/references/examples-objects.md` now names the two ways a whole field group (header included) is hidden: `visibleWhen`, a CEL predicate over the record that hides the group when FALSE or when it faults, and `requiresFeature`, a deployment feature flag from the `PUBLIC_AUTH_FEATURES` set, refused when unknown, lowered at parse into the group's `visibleWhen` and stripped, AND-combined after an authored `visibleWhen`; both are presentation only. The real example is `sys_organization`'s Group Structure section, hidden on a single-organization deployment with `requiresFeature: 'multiOrgEnabled'`. The text is paid for by deleting restatements in the same file (the intro sentence, the migrations paragraph, the deprecated-flag aside, the strictness sentence under Metadata Protection, a dangling "see above" and a path comment), so the file's token ceiling moves down, not up.
- 95ba410: docs(skills): the `objectstack-data` field-types formula row says a formula is no dataset or cube dimension (group key) either
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The `formula` row of `skills/objectstack-data/rules/field-types.md` said a formula is virtual and not aggregatable, and that a dataset measure needs a stored field. It said nothing about grouping by one, so an AI author reading the row had nothing telling it not to declare a dataset or `analyticsCubes` dimension over a formula.
  - **Now.** The row says a formula is neither aggregatable nor a dataset or cube dimension (group key), and that both need a stored field — what the platform refuses today: the authoring rule `dimension-virtual-field-refused`, the dataset compile's `400 DATASET_INVALID`, and every analytics query grouping by one, `400 INVALID_FIELD`.
  - `skills/objectstack-ui/rules/dashboards.md` (Dataset-Bound Widgets, the row's pointer): the multi-value breakdown bullet now names a `formula` beside the multi-value types as refused for a dataset or cube dimension and `groupBy`, so the reader lands on the dimension refusal too.
  - No schema, key or behaviour changes; the skill text only states refusals that already ship.
- 630a0ba: Clause-②: no
  Metadata-protocol: none
  
  `objectstack-api` now teaches the recycle bin's doors as they shipped: a by-id
  delete answers `recycleBinEntryId`; `POST /api/v1/data/{object}/recycle-bin/:entryId/restore`
  restores one entry (`allowRestoreOwnDeleted` for the caller's own deletes,
  `manageRecycleBin` for anyone else's); `GET` lists, `DELETE …/:entryId` purges
  and `DELETE …/recycle-bin` empties (all `manageRecycleBin`); a refused restore
  answers `409` with one of the four `RESTORE_*` codes. `restore` / `purge` are
  taught as derived from `delete` instead of "never derive". The api skill's
  "undelete invoices" eval grades the new teaching.
- d0ebb8f: Clause-②: no
  Metadata-protocol: none
  
  The platform skill's operations reference now says what the official image does on `main`: it refuses to start unless `OS_DATABASE_URL`, `OS_AUTH_SECRET` and `OS_SECRET_KEY` are set at runtime (an explicit `file:` URL on a mounted volume passes), and a Common ops pitfalls row tells an upgrade to keep the values an old container generated (`auth-secret`, `dev-crypto-key`, `data/objectstack.db` under `/home/node/.objectstack`) rather than set fresh ones, which would leave every saved credential unreadable.
- dc3adf3: docs(skills): the `objectstack-ai` skill's MCP tools table now teaches that `delete_record` needs `confirm: true` — a call without it is refused with `ACTION_CONFIRMATION_REQUIRED` (428), so the agent asks the human first, then retries. The row said only that `delete_record` is annotated destructive, so an agent following it was refused since the MCP tool started requiring confirmation.
  
  Clause-②: no
  Metadata-protocol: none
- cef3b8f: docs(skills): three skills describe a bare field ref in a predicate as the fault it is today, not a silent `null`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-platform/references/operations.md`, `objectstack-data` and `objectstack-ui` said a bare field ref (`done` instead of `record.done`) "evaluates to `null`" and silently hides or never fires. It faults. On the server an `error` validation rule and a `requiredWhen` refuse the write and name the rule, an option `visibleWhen` refuses only a write that picks that option (forms still offer it), a `readonlyWhen` field stays editable on the form while the server drops the change with a warning and the save succeeds, and a formula reads `null` with a logged warning. In the console an action's `visible` hides it, its `disabled` greys it out, and a field `visibleWhen` shows the field, each with a console warning. The data skill no longer lists RLS / sharing predicates here: their compiler reads a bare name as the column. The prevention advice (`os validate` / `os build`, `record.<field>`) is unchanged. Growth is paid by same-file deletions of restated prose.
- 33bc8ae: docs(skills): the `fieldPatches` example relabels HotCRM's `industry` and patches options only on a field that declares its own
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-data` skill's one `fieldPatches` example patched an option of `crm_account.industry`. HotCRM binds that field to the shared `industry` picklist, so a verbatim copy was refused at install and by `os validate` (`picklist-option`). The example now sets `industry`'s `label` only and patches an option of `type`, which declares its own `options` (`customer` → `Client`). The added bytes are paid by deleting a restatement in the same file: the `.custom` paragraph's closing clause "a base field changes only through `fieldPatches`", whose facts the relabel paragraph above it already states. No token ceiling moves. No schema, key or behaviour changes.
- dbf5c8d: docs(skills): more of objectstack-automation's self-contained examples are type-checked by `check:skill-examples`
  
  Clause-②: no
  Metadata-protocol: none
  
  Six more fenced TypeScript blocks in `skills/objectstack-automation/` carry the opt-in check marker, so 9 of its 19 are now compiled against the spec. In `SKILL.md` the `notify` node is typed `FlowNode` (`@objectstack/spec/automation`). In `references/examples-flows.md` the time-relative sweep is wrapped in `defineFlow`. In `references/state-machines-and-approvals.md` the `state_machine` rule is typed `StateMachineValidation` (`@objectstack/spec/data`) and the discount approval flow is wrapped in `defineFlow` with `cel` imported. In `references/integration-recipes.md` recipes 4 and 5 import `defineFlow` / `defineConnector` from `@objectstack/spec`. No example was wrong. Of the ten left unmarked, the trigger start node in `SKILL.md` and recipes 1 to 3 in `references/integration-recipes.md` compile with a wrapper but do not fit their file's token ceiling; the rest are fragments, or, for two `SKILL.md` blocks, fences indented inside a list item, which the check does not read. The marks are paid inside each file by removing restatements whose rule lives on elsewhere in the skill; every cross-reference stays, and no rule's teaching changes.
- 09df571: docs(skills): more of objectstack-data's self-contained examples are type-checked by `check:skill-examples`, and the `Field.*` factory example imports from the subpath that exports it
  
  Clause-②: no
  Metadata-protocol: none
  
  Fourteen more fenced TypeScript blocks in `skills/objectstack-data` carry the opt-in check marker, so 25 of its 95 are now compiled against the spec: 8 of 10 in `rules/indexing.md` (index lists typed as `ObjectIndex[]` from `@objectstack/spec/data`), 4 more in `references/data-hooks.md` (the full `defineHook` definition and three pattern hooks, which gain their `defineHook` import), and one each in `rules/lifecycle.md` and `rules/field-types.md`. One example was wrong: `rules/field-types.md` imported `Field` from `@objectstack/spec`, which does not export it (the spec root has no namespace exports); it now imports from `@objectstack/spec/data`, and the prose no longer names the root. The ✅ script example in `rules/validation.md` gains the `name` every validation rule requires. The rest stay unmarked: fragments, shapes, ❌ examples, and the blocks whose file had no token headroom left to pay for a wrapper. No rule's teaching changes.
- 24213a9: docs(skills): objectstack-data and objectstack-upgrade SKILL.md replace their "moved verbatim" stubs with index entries
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/SKILL.md` and `skills/objectstack-upgrade/SKILL.md` still carried eight "→ Moved verbatim to …" lines left by the split that moved worked examples into `references/`, and the runs of `---` around them. Each line said where a section went and linked only the top of the file. In objectstack-data, four of them are now entries in § Quick Reference, with a fragment where the target is a section: Quick-Start Template, Metadata Protection, Seed Data & Fixtures, and Linting & Generation Quality. The Lifecycle Hooks stub is gone, because the index already has a Lifecycle Hooks entry pointing to `references/data-hooks.md`. In objectstack-upgrade, the three stubs are one-line entries in place, linking §2.3 (the worked R1), §3.4 (the report template) and the v17-canonical shapes block by their headings. The orphaned `---` lines are removed. No rule's teaching changes.
- bda38ab: docs(skills): more of objectstack-formula's self-contained examples are type-checked by `check:skill-examples`
  
  Clause-②: no
  Metadata-protocol: none
  
  Five more fenced TypeScript blocks in `skills/objectstack-formula/SKILL.md` carry the opt-in check marker, so 6 of its 9 are now compiled against the spec: the coalesced text formula and the guarded divisor gain `import { F }`, the dynamic seed values gain `import { cel }` and a `const`, and both `previous`-transition predicates gain `import { P }`, all from `@objectstack/spec`. No example was wrong. The three ❌ blocks stay unmarked on purpose, and the file now says so once. The marks are paid inside the file by removing restatements: the intro's "canonical reference" sentence (the frontmatter description says it), the ISCHANGED sentence (the translation table's `ISCHANGED(x)` row says it), and the list of field rule keys before `conditionalRequired` (the Surfaces table's `Field` row lists them). No rule's teaching changes.
- b369596: docs(skills): objectstack-platform's manifest example is type-checked, and the plugin-development examples compile against the kernel's Plugin contract
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-platform/SKILL.md` § Manifest Reference showed a bare `manifest: { … }` fragment. It is now a `defineStack({ manifest: { … } })` call under the opt-in check marker, so `check:skill-examples` compiles it against `@objectstack/spec`. The comment on `engines` that restated the paragraph below it is gone, and `description` is still marked optional. In `references/plugin-development.md`, the complete audit-plugin example set `type: 'plugin'` on a kernel plugin object. That value is outside the closed `PluginType` set (`'standard'` plus the core plugin types), so it does not compile, and `kernel.use()` refuses it at boot with `PLUGIN_CONTRACT_VIOLATION`. The example now sets `type: 'standard'`. The Plugin Interface overview imported the `Plugin` it then declares, and used `PluginType` without importing it. It now imports `PluginContext` and `PluginType`. No other rule changes. The other platform blocks in these four files stay unmarked. Each one needs `@objectstack/core`, a runtime package or a project-local module, or it is a fragment, and the checker resolves `@objectstack/spec` only.
- a923d47: docs(skills): the Plugin Interface overview in objectstack-platform's plugin-lifecycle rule imports what it uses
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-platform/rules/plugin-lifecycle.md` § Plugin Interface imported the `Plugin` type it then declares, and used `PluginType` without importing it. It now imports `PluginContext` and `PluginType` from `@objectstack/core`, the same shape as the overview in `references/plugin-development.md`. No rule changes. The other blocks in the two platform rules files stay unmarked: each needs `@objectstack/core` or a project-local name, or is a fragment, and the example checker resolves `@objectstack/spec` only.
- 45f5712: docs(skills): objectstack-platform service-registry examples now call the service contracts they use
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-platform/rules/service-registry.md` had two examples that typed a service by its contract and then called a method the contract refuses. Basic Usage read the `objectql` service as `IDataEngine` and called `db.object('account').find()`, which `IDataEngine` does not declare; it now calls the engine's own `db.find('account')`. Optional Services read `realtime` as `IRealtimeService` and called `publish('my-event', data)` with two arguments, where `publish` takes one `RealtimeEventPayload`; it now awaits `publish({ type, payload, timestamp })` with the payload's three required keys. The ❌/✅ pair under "No Error Handling for Optional Service" made the same two-argument `publish` call and now passes the same one-payload shape; the pair still teaches the try/catch. The API section's intro now counts the four methods its block lists. No rule's teaching changes. None of the 40 fenced TypeScript blocks in `rules/plugin-lifecycle.md`, `rules/service-registry.md` and `references/plugin-hooks.md` carries the opt-in check marker, before or after: every one needs `@objectstack/core` (the runtime `PluginContext`, `Plugin` or kernel), which `check:skill-examples` cannot resolve because it compiles against `@objectstack/spec` only.
- e516cf2: docs(skills): objectstack-query's self-contained examples are now type-checked by `check:skill-examples`
  
  Clause-②: no
  Metadata-protocol: none
  
  Twenty of the forty-two fenced TypeScript blocks in `skills/objectstack-query` carry the opt-in check marker: 8 of 14 in `SKILL.md`, 8 of 11 in `rules/aggregation.md`, 4 of 10 in `rules/pagination.md`. Engine calls gain a two-line `IDataEngine` declaration from `@objectstack/spec/contracts`, and standalone query literals are typed as `QueryInput` from `@objectstack/spec/data`, so a renamed key, a removed key (`cursor`, `array_agg`) or an unknown option now fails the gate instead of shipping. Every marked example compiled as written; none needed a correction. The rest are left unmarked and each file says so once: the bare `{ where: … }` option fragments in `SKILL.md`, all seven `where` fragments in `rules/filters.md`, and the ❌/✅ pairs whose ❌ half is wrong on purpose. No rule's teaching changes.
- 3d744f1: docs(skills): the `conditionalRequired` → `requiredWhen` rule and the flow `runAs` rule for `readonly` fields each keep one home
  
  Clause-②: no
  Metadata-protocol: none
  
  The removed `conditionalRequired` alias was stated in three skills. `objectstack-data` § Conditional Field Rules keeps it. `objectstack-formula` § 3 Predicate drops its copy for a one-line link to that section, and `objectstack-ui` § Field Conditional Rules in Forms drops its copy and turns its existing plain-text pointer to the same section into a real link. The rule that a flow maintaining a `readonly` field runs `runAs: 'system'`, and that `os validate` / `os build` fail a `runAs: 'user'` `update_record` writing one, was stated in `objectstack-data` and `objectstack-automation`. `objectstack-automation` § Failure routing & `runAs` keeps it, and the `readonly` bullet in `objectstack-data` now links there. The data bullet keeps what only it says: REST/UI writes are stripped too, system hooks, seeds, imports and migrations are exempt, and the field stays `readonly` when automation maintains it. No rule's teaching changes.
- 5d8e559: docs(skills): more of objectstack-ui's self-contained examples are type-checked by `check:skill-examples`
  
  Clause-②: no
  Metadata-protocol: none
  
  Ten more fenced TypeScript blocks in `skills/objectstack-ui` carry the opt-in check marker, so 25 of its 33 are now compiled against the spec: the new-tab `defineAction` in `rules/actions.md` and the `kind: 'html'` page in `rules/pages.md` gain their import; the styled pricing card and the doc navigation item in `rules/pages.md` are typed as `PageComponent` and `NavigationItem[]`; four widget examples in `rules/dashboards.md` are typed as `DashboardWidget` (or its `options`); and the kanban and gantt examples in `rules/list-views.md` are typed as `ListView`, all from `@objectstack/spec/ui`. No example was wrong. The rest stay unmarked: bare-key fragments, the blocks whose file had no token headroom left for a wrapper, and the `SKILL.md` subform example, whose fence is indented inside a list item where the gate does not read it. No rule's teaching changes.
- 4941c40: docs(skills): the operations reference's `os generate <kind>` row names every kind the CLI scaffolds
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-platform/references/operations.md`: the `os generate <kind>` row listed four kinds in prose ("an object / view / flow / skill"); it now lists all ten `GENERATORS` keys (`object` `view` `action` `flow` `dashboard` `app` `skill` `picklist` `permission` `dataset`). The liveness gate now holds that row exhaustive against `GENERATORS` minus `RETIRED_GENERATORS`, so a new generator without a row, or a retired one (`agent`, `schema`) listed again, reds. Two restating clauses in the same file's port table ("so several example apps run side-by-side", "It never silently drifts") were deleted to pay the token ratchet for the longer row.
- 383c353: docs(skills): objectstack-automation carries the flow-authoring judgment the hosted build agent learned — option values in conditions and writes, a named hour with its time zone, who an approval-outcome cascade runs as
  
  Clause-②: no
  Metadata-protocol: none
  
  Card 1 of the cloud#3659 ruling A split, the `objectstack-automation` port — the judgment the schema cannot express and the published skill did not yet state. `SKILL.md` § Valid-but-silently-wrong: a `select` is compared and written by its option `value`, never the label the request speaks, in the start `condition` and every `fields` / `filter` entry. `references/examples-flows.md`: a wall-clock hour the request names is written as said with its IANA `timezone` on the start node's `config.schedule`, never converted to UTC by hand (a bare expression runs in UTC and records no zone); the schedule example carries one. `references/state-machines-and-approvals.md`: a flow reacting to the mirrored `approvalStatusField` runs as the person who acted and stays `runAs: 'user'`; only the SLA auto-decision and the dead-run release carry no user, so a flow that must react to those declares `runAs: 'system'` — the hosted corpus's blanket "declare system" is corrected against the approval service on `main`. The same file's three Chinese glosses are gone: the shipped skill text is English-only. Three eval cases pin the teachings (flows-triggers-approvals 17–19).
- 0e13561: docs(skills): objectstack-data carries the metadata-authoring judgment the hosted build agent learned — booleans, people fields, dynamic defaults, process modelling, roll-up qualifiers, seed values, labels, sharing posture
  
  Clause-②: no
  Metadata-protocol: none
  
  Card 1 of the cloud#3659 ruling A split: one source of metadata-authoring knowledge for every build channel. This is the `objectstack-data` port — the judgment the schema cannot express and the published skill did not yet state. `SKILL.md`: a yes/no flag is `{ type: 'boolean', defaultValue: false }` and never `required` ("must be accepted" is a validation rule); a person on the record is `type: 'user'`, optional unless asked; a dynamic default resolves on save and is described as such; record status is a `select` with a `state_machine`, never a status table; approvals, routing and audit trails are not objects; the record owner is the platform `owner_id`, never a hand-added lookup, and `ownership: 'none'` is only for catalogs and junctions; the `sharingModel` posture is chosen from the request; a `state_machine` declares `initialStates` whenever the status has a real start. `rules/relationships.md`: pick the roll-up function from the words, put every qualifier in `summaryOperations.filter` (dropped, it is a plausible wrong total), a rate is a formula over a working summary, and the recompute runs only on a child write — a summary declared after its rows exist is backfilled by `os migrate summary-nulls --apply`; its examples take the posture the paragraph teaches. `rules/validation.md`: the canonical `state_machine` example declares `initialStates`. `rules/naming.md`: labels follow the user's language. `references/seeds.md`: seed values may be fictional, never malformed — `os validate` / `os build` refuse a malformed one first. Eight eval cases pin the teachings (objects-fields-relationships 10–14, hooks-security-seeds-datasources 14–16).
- a61ddc9: docs(skills): objectstack-ui carries the view and action judgment the hosted build agent learned — a view added beside the list, the empty board over a just-added group field, an operation is an action whose body writes, the view kind the request names
  
  Clause-②: no
  Metadata-protocol: none
  
  Card 1 of the cloud#3659 ruling A split, the `objectstack-ui` port (the last of three) — the judgment the schema cannot express and the published skill did not yet state. `rules/list-views.md`: "add a kanban / calendar / gallery / gantt view" is a NEW `listViews` entry whose key encodes its kind, the default `list` untouched; a view's kind changes in place only on an explicit ask; a board grouped by a field added in the same change opens with every existing record in the trailing `Uncategorized` lane, and the hand-over says so — with the correction that on a SQL datasource a literal `defaultValue` is emitted as the added column's DEFAULT, so there existing rows read it. `SKILL.md`: an operation on a record is `defineAction` metadata, never a view; a write button's body must call `ctx.api.object(OBJ).update` with `language: 'js'` and `api.write` — a body that only returns the new values writes nothing; a named view kind (gallery, gantt, kanban) is kept, never downgraded to `grid`. The two Chinese fragments left in `rules/navigation.md` and `rules/record-page.md` are English now: the shipped skill text is English-only. Three eval cases pin the teachings (views-apps-actions-pages 13–15).
- c0068ed: docs(skills, spec): the approval-flow example and the `HookSchema.condition` example guard their nullable `amount` comparison with `record.amount != null`
  
  Clause-②: no
  Metadata-protocol: none
  
  The publish-time null-guard rule refuses an ordering comparison on a declared-nullable field in a hook `condition` and in a record-triggered flow's start, edge and `decision` conditions unless an explicit `!= null` test dominates it. Two published examples compared `record.amount` without one:
  
  - `skills/objectstack-automation/references/state-machines-and-approvals.md`: the approval flow's start condition now reads `record.amount != null && record.amount > 100000`. What the start condition proves non-null is presumed at every edge and `decision` branch, so the `e1`, `e4` and `e5` edge conditions pass as written, and a null `amount` never launches the flow.
  - `packages/spec/src/data/hook.zod.ts`: the `condition` `@example` and `.describe()` text now read `record.status == 'closed' && record.amount != null && record.amount > 1000`, and the generated `content/docs/references/data/hook.mdx` row follows.
  
  The spec change is description text only: no schema shape changes, and no accept set moves.
- d443658: docs(skills): the platform skill says how `os deploy` exits 1 on a self-hosted runtime target
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-platform`'s operations reference scopes its `os deploy` exit-1 paragraph to ObjectOS Cloud and adds one for a target `os environments use-runtime` remembered: it asks for no cloud login, and it exits 1 on a failed build, a dry run the runtime refuses, cannot serve or ignores (an older runtime installed anyway), an install refusal (rerun with the `--confirm-access-upgrade` or `--confirm-upgrade` token it printed), or a package the running kernel did not load (live after a restart). The `os deploy` row's use-runtime tail moves into that paragraph, and a pitfalls row that only pointed to the data skill's permission-set assignment is cut. The CLI behaviour already shipped; this release only teaches it.
- bc3d8c6: fix(skills): eval cases no longer forbid a string their own reference answer writes
  
  Clause-②: no
  Metadata-protocol: none
  
  A `must_not_contain` assertion fails an answer that contains the string anywhere, including a sentence naming it as the form to avoid. Fourteen eval cases across `objectstack-api`, `objectstack-data`, `objectstack-query`, `objectstack-ui`, `objectstack-upgrade` and `objectui` forbade a string their own `expected_output` uses, so an answer written like the reference answer failed. Each entry is now the shape a wrong answer writes: a key with its colon (`fuzzy:`, `valueField:`, `submitLabel:`, `$or:`), a call with its paren (`definePage(`), a quoted literal (`'http.server'`, `type: 'many_to_many'`), the inline object form (`{ type: 'password'`, `slots: { tabs`, `distinct: true,` / `distinct: true }`), the path a request writes (`object?ids=`), the operator followed by its operand (`?? `), and the quoted `"props": {` envelope for `objectui`'s `props.value` / `props.label`. No skill text changes.
- 3d73c1d: docs(skills): the platform skill names the installation-wide uniques stop on a self-hosted `os deploy`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-platform`'s operations reference: a `use-runtime` target's install refusal now also covers the installation-wide `unique` constraints stop, with its two ways on: rerun with `--confirm-global-uniques` when those constraints are meant platform-wide, else set them `unique: 'organization'`. `os deploy` already accepts the flag; this release only teaches it. Two logger and metrics restatements whose home is `references/plugin-development.md` are cut.
- d53131b: docs(skills): the platform skill's Seed Data line no longer marks seed mode `replace` as data loss
  
  Clause-②: no
  Metadata-protocol: none
  
  `replace` inserts every record with no match and deletes nothing, so a replay over a table nobody cleared leaves the existing rows as they are and adds the dataset's records again. The platform skill now says so (never deletes, duplicates), as the `SeedMode` comment and the data skill's seeds reference already did. The `PLATFORM_ALWAYS_ON_CAPABILITIES` comment in `@objectstack/spec` also says what `--preset minimal` still mounts: `job` and `queue` when `email`, `approvals` or `auth` is present, and `email` when `auth` is.
- 3806a5a: docs(skills): the objectstack-ui actions rule teaches that a param's `helpText`, like `description`, takes a sentence or an inline locale map, and that the map is how a page button's inline `action` writes its hint per locale
  
  Clause-②: no
  Metadata-protocol: none
  
  The skill taught a param's `helpText` as a sentence only, so an agent writing a page button's inline `action`, which no translation bundle reaches, left its hint in one language. `{{ record.* }}` holes work in either form, as `content/docs/protocol/objectui/actions.mdx` and the action param schema say.
- 9885be2: docs(skills): teach dataset member `synonyms` and `description` (ADR-0149 D1)
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/rules/dashboards.md`'s `defineDataset` example now writes a measure's `synonyms` (the words a question uses for the member, every language in one list, matched and never translated, and never equal to another member's name, label or synonym in the same dataset) and its `description` (a plain-language business definition, never a prompt, translated like `label`). `skills/objectstack-i18n/SKILL.md` names the translation keys `datasets.{dataset}.{dimensions,measures}.{member}.{label,description}` and says `synonyms` carry no key. The new bytes are paid inside each file by deleting sentences the same file already states.
- d9a232f: feat(spec,cli,skills)!: behavioural metadata names stay short — spec declares the namespace address grammar, the AI face derivation and the namespace/object-name predicate, refuses a `_`-led name of a bucket 2/3 type, and `os lint` and the skills stop asking for the namespace prefix on flows, actions, pages, tools and the rest (ADR-0150 child P)
  
  Clause-②: yes (narrowing) — `defineStack`, `os validate` and the schema-validated save path refuse a tool, skill, agent, flow, hook, connector, sharing rule, job, analytics cube or api endpoint whose `name` starts with `_`, which those ten name schemas used to accept (`^[a-z_][a-z0-9_]*$` → `^[a-z][a-z0-9_]*$`); the message names the router-reserved prefix (ADR-0150 D5). The widening half: `@objectstack/spec/kernel` exports the address grammar (`NAMESPACE_PATTERN`, `ENVIRONMENT_ADDRESS_SEGMENT`, `ROUTER_RESERVED_NAME_PREFIX`, `ROUTER_ADDRESSABLE_NAME_PATTERN`, `NAMESPACE_POSITION_LITERALS`, `NAMESPACE_REFUSED_LITERALS`, `validateNamespaceNotAddressLiteral`, `readNamespacePositionSegment`) and `findNamespaceObjectNameClashes`; `@objectstack/spec/ai` exports `deriveAiFaceName` with its four constants, `MCP_ACTION_NAMESPACE_MEMBER`, `McpActionNamespaceSchema` and `McpListedActionAddressSchema`. Nothing wires them to a door here.
  Metadata-protocol: narrowed
  Skills-docs: updated here — `skills/README.md` and `skills/objectstack-platform/SKILL.md` now say objects, docs, capabilities and positions carry the namespace and every other name stays short, with no `_`-led name; two eval expectations drop the prefix they asked for; `content/docs/ui/doc-pages.mdx` no longer says the lint holds every name to the prefix.
  
  <!-- adr-0087: registered bucket-two-three-name-underscore-led-refused -->
  
  **BREAKING** accept-set narrowing in `@objectstack/spec`: a `_`-led name of ten bucket 2/3 types is refused.
  
  - **Before.** A tool, skill, agent, flow, hook, connector, sharing rule, job, analytics cube or api endpoint could be named `_sync`, because its name schema admitted a leading `_`. Every other bucket 2/3 type (action, app, page, permission set, …) already refused it through `SnakeCaseIdentifierSchema`.
  - **Now.** Those ten refuse it too, at `defineStack`, `os validate` and wherever the body is parsed against its schema. A by-name door reads a `_`-led segment as the router's own (`_env` for an environment item, `_status`, `_activation`, `_drafts`), so an item spelled like one would be unreachable on the qualified address, or would shadow it. The save door's item-name grammar already refused a `_`-led name in the URL. Measured: no first-party item of the ten types is `_`-led, here or in HotCRM.
  - **Not changed.** Every letter-led name parses byte-identically, prefixed (`crm_send_email`) or short (`send_email`). Object names, field names and flow variables keep their own grammars.
  
  **The remedy.** Rename the item without its leading underscores (`_sync` → `sync`) and update every reference to it in the same change.
  
  **Also in this change, not breaking.**
  
  - **`os lint`** — `naming/namespace-prefix`'s bare-name warning now judges only capabilities and positions, the names that keep the literal prefix (ADR-0150 D1, D7). A short flow, action, hook, app, page, dashboard, report, dataset, permission set, tool, skill, agent or other bucket 2–4 name no longer warns, and a prefixed one stays valid. The intra-package duplicate warning is unchanged.
  - **Skills** — the instruction to prefix every non-object name is retired. `os generate` still writes `<ns>_` names for its scaffolds; that spelling stays valid.
  - **Spec helpers, unwired** — the address grammar the qualified doors will read (`/automation/:ns/:name`, `/actions/:ns/:object/:action`, `/meta/:type/:ns/:name`, the `_env` segment), the AI face derivation (`NS-NAME`, `OBJECT-ACTION`, an environment item's bare `NAME`; past 64 characters, 55 characters, `-` and 8 hex of FNV-1a 32 over the whole uncut face), the MCP `namespace` member for `run_action` and `list_actions`, and the predicate that refuses a namespace equal to an object name and an object short-named `custom`. The doors, the MCP server and the install gate adopt them in their own changes.
- 4640647: docs(skills): the automation skill no longer says a flow name two packages hold is never armed
  
  Clause-②: no
  Metadata-protocol: none
  
  The `subflow` row of `skills/objectstack-automation/SKILL.md` ended its two-holder case with the remark "an older clash, never armed". That remark is false, since two packages' flows of one name can each be armed, and it is removed: the parenthetical now reads `(package / package-less caller)`. Nothing is said in its place about whether the two flows are armed. The refusal the row teaches is unchanged: a caller that names neither package is refused, naming both. No other text changes.
- cd6c807: docs(skills): objectstack-data `security.md` teaches that a package's sharing rule resolves its queue recipient from its own package
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/security.md` now states the rule the sharing plugin enforces since ADR-0150 E4: a declared sharing rule's `sharedWith: { type: 'queue', value }` reads the name as its own package's queue, else the one holder in the package's declared `dependencies` closure plus `sys`, else (no package or environment item declares the name) an organization's `sys_queue` row. Three refusal codes are taught, each with an example: `outside-closure` (the only holder is a package the rule's package does not depend on, or an environment-authored item), `ambiguous-in-closure` (two dependencies hold the name) and `ambiguous-in-environment` (the holder the rule reaches, its own package or one dependency, and a non-dependency both hold it). A refused rule grants no one new and is warned as `RESOURCE_CONFLICT`; it loads, so nothing earlier tells the author. `evals/hooks-security-seeds-datasources.json` gains case 18, which requires the queue recipient plus a manifest `dependencies` entry on the queue's package and refuses redeclaring the queue in the rule's package.
  
  The file sits at its token ceiling, so the new bullet (446 bytes) is paid for by these cuts in the same file (459 bytes; the file goes from 15069 to 15056 bytes):
  
  - `(PermissionSetSchema.rowLevelSecurity)` after "permission set / profile" (41 B); the same sentence names `rowLevelSecurity` on a permission set.
  - "(the tenant wall still applies)" in the RLS default-deny sentence (32 B); the Layer 0 bullet says the wall is AND-composed ahead of all business RLS.
  - The sentence that a legacy SQL-style `=` / `IN (...)` predicate still compiles through a deprecated bridge (98 B). This is not a restatement: the file now teaches canonical CEL only.
  - The four "(for `IN`)" notes in the `current_user.*` table (42 B); the predicate list above it spells `field in current_user.ARRAY`.
  - The membership-key section intro, shortened to "Declare the set on the roster object, not one policy per record." (80 B); the section heading and the "Choose by" bullet's "a named record → a membership key" carry the rest.
  - "(`isDefault` sets)" after the `everyone` baseline in the Positions section (19 B); the `isDefault: true` bullet defines that baseline.
  - The admin-only recipe's `tenancy` comment "not a tenant object → Layer 0 contributes nothing" (55 B); the blockquote below it explains the key.
  - The blockquote's "it is the half that holds however permissive the grants" (59 B); the `requiredPermissions` paragraph calls it an AND-gate, strictest-wins over field grants.
  - "(`@objectstack/plugin-security`)" after `sys_user_permission_set` (33 B); a package pointer an author never writes.
  
  The `(definePermissionSet)` example comment and the field-lock recipe docs link stay.
- ef194d7: docs(skills): objectstack-automation says how a `subflow` / `map` child flow name resolves, and when it is refused
  
  Clause-②: no
  Metadata-protocol: none
  
  The `subflow` and `map` rows of `skills/objectstack-automation/SKILL.md` now teach the engine's bare-name rule for `config.flowName` (ADR-0150 D3): a package's flow reaches its own package's flow, else the one holder in its declared `dependencies` closure plus `sys` packages; a package-less flow reaches the environment's flow, else the one package holder. Anything else passes `os validate` and fails the node at run time with the resolver's sentence naming every candidate and no error code: `outside-closure` (only an undeclared package or an environment-authored flow holds the name), `ambiguous-in-closure` / `ambiguous-in-environment` (two packages hold it; only a clash older than install's one-holder refusal, and such a name is never armed). A `map` fails at its first item. The automation evals gain a case that declares the dependency on the child flow's package.
  
  Paid for by nine restatements cut from the same file, each keeping its other home:
  
  1. The `screen` row's "never hand-roll a button label or step counter into `fields`": the same cell's "Next / Submit and Step N of M are not authored".
  2. The `script` example's "function returns values → outputVariable → update_record persists" comment: the prose sentence above it.
  3. The "CEL values or literals" comment on `script` `inputs`: Valid-but-silently-wrong #1, which lists `script` `inputs.*` as a value slot.
  4. "Do not remove `readonly` instead": objectstack-data's `readonly` bullet ("not by removing `readonly`").
  5. The `loop` row's sample envelope: #1's `{ dialect: 'cel', source: '…' }`.
  6. "never a reason to write code" in Integrations: the same paragraph's "Never a plugin" and "the app still writing none".
  7. References' "Read the source for exact field shapes; never rely on memory": `references/_index.md` ("Read them directly from `node_modules`").
  8. "hooks get `ctx.api`": the hook `runAs` paragraph ("that hook's `ctx.api` data operations").
  9. When to Use's "(auto-launched, screen, scheduled)" and "record-change": the Flow Types table and the frontmatter description.
  
  The remaining 41 tokens move the file's ceiling 6527 -> 6568 under the standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B), pinned at the measurement.
- e27efff: docs(skills): objectstack-data `security.md` teaches how a package's position resolves the permission sets it names
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/security.md`, section "Positions grant only what they name", now states the rule the security catalog enforces since ADR-0150 E3: a package's position reads each `permissionSets` name as its own package's set, else the one holder in its declared `dependencies` closure plus `sys`. Otherwise the name is refused. Two refusals are taught, each with an example: `outside-closure` (only a package the position's package does not depend on holds the set, or only the environment does, such as a set authored in Setup) and `ambiguous-in-closure` (two holders it reaches; a second package shipping a set name is already refused at install). A refused name still loads; the boot's catalog reference report logs it with every candidate, and the position grants nothing through that name while its other sets still grant. Stored grants, environment-authored positions, administrator overlays of a package position and the `everyone`/`guest` anchors still resolve across the whole environment. `evals/hooks-security-seeds-datasources.json` gains case 19, which requires the position's `permissionSets` entry plus a manifest `dependencies` entry on the set's package and refuses redeclaring the set in the position's package.
  
  The file sat 16 bytes under its token ceiling. One restatement is cut in the same file: the `secret` paragraph's "**Fail-closed:** with no crypto provider, writes throw rather than persist cleartext." (86 B), which survives as "fail-closed (ADR-0100)" in the `secret` row of `rules/field-types.md`. The remainder raises the ceiling under standing ruling 6513306068, letter B: 「A:先削重复,余额按实测提高」. The file goes from 15056 to 15834 bytes, and the ceiling from 3768 to 3959 tokens, pinned at the measurement.
- b5d945b: docs(skills): objectstack-automation says which queue a packaged assignment rule or approval step names, and what a refusal does
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-automation/SKILL.md` § Assignment rules now teaches how a packaged rule's `assignTo: { type: 'queue', value }` resolves (ADR-0150 D3): the package's own queue, else the one holder in its declared `dependencies` closure plus `sys`. Otherwise the name is refused, `outside-closure` (only an undeclared package or the environment declares it) or `ambiguous-in-closure` (two holders in the closure), and the row is written ownerless, in no queue, with a warning in the server log once per rule and organization. An organization's `sys_assignment_rule` row and a rule no package ships still read environment-wide (two package holders: `ambiguous-in-environment`). A name no `queues` entry declares still reads the organization's `sys_queue` row.
  
  `references/state-machines-and-approvals.md` teaches the same for a packaged flow's `queue` approver, read from the package whose flow body runs: a refusal leaves the node unopened with `APPROVER_DIRECTORY_UNREADABLE` naming every candidate, `retryable: false`, and no fallback slate. A deployment-authored flow or a `.custom` override reads environment-wide. The automation evals gain a case whose package declares the dependency on the queue's package.
  
  Paid down first by cutting eight restatements, each keeping its other home:
  
  1. SKILL.md, the `api` flow-type row's "needs a start-node `secretRef`": § Inbound webhook triggers, the `secretRef` / `secret` row.
  2. SKILL.md, the `approval` node row's "suspends the run … `approve` / `reject` branch": the reference's § Approvals (Flow Nodes) opening paragraph.
  3. SKILL.md, § Assignment rules' `approvers: [{ type: 'queue', value: 'crm_support_intake' }]` literal: the reference's Approver Types `queue` row, which the kept link reaches.
  4. SKILL.md, § Trigger Configuration's "This is the start node alone, not a whole flow": the section heading ("on the `start` node").
  5. The reference's "e.g. `previous.status != 'escalated' && record.status == 'escalated'`": SKILL.md § Trigger Configuration's start-node example.
  6. The reference's "approval flows live in your normal `flows: [...]`": § Approvals (Flow Nodes), "authored as an Approval node on an ordinary flow".
  7. The reference's "— you opt in, edge by edge": the same item's "This is the only thing that legalizes the cycle".
  8. The reference's "(flow conditions: the trigger snapshot; hook conditions: the stored record overlaid with the write's payload)": the time-word cheat sheet's flow-condition row, and objectstack-data `references/data-hooks.md` for hook conditions.
  
  The remainders move the ceilings under the standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B), pinned at the measurement: SKILL.md 6568 -> 6687 (+119), the reference 5825 -> 5916 (+91).
- 2bdf74c: docs(skills): the objectstack-data field-types rule teaches a line amount that follows its `master_detail` parent's currency
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/field-types.md` § Currency taught `currencyField` only as a sibling code field, so an author building an invoice with line items gave each line its own code. It now teaches the two-segment form `'<master_detail field>.<parent code field>'` with one invoice and line-item example: one hop through a `master_detail` (a `lookup` path is refused) to the parent's `iso_4217_currency` field; a blank parent code refuses the line amount (`ERR_CURRENCY_CODE_REQUIRED`) and the code backfill refuses a path; a `sum`/`min`/`max`/`avg` roll-up through that `master_detail` declares `currencyConfig: { currencyMode: 'record', currencyField: <parent code field> }`; and once a line follows, the parent's code cannot change (`VALIDATION_FAILED`, a first code over a blank one passes) until no line follows it. Growth is paid first by same-file deletions of restated text: the dataset-measure `currency` sentence (home: objectstack-ui § Dashboards), the autonumber "Incorrect vs Correct" pair (home: § Autonumber rules 1 and 2) and the `user` row's `deleteBehavior` parenthetical (home: `rules/relationships.md` § Delete Behaviors).
- d48fb15: docs(skills): the automation skill teaches that a `script` node's function resolves from the calling flow's package
  
  Clause-②: no
  Metadata-protocol: none
  
  Silently-wrong item 3 of `skills/objectstack-automation/SKILL.md` now says how a `script` node's `config.function` is resolved since the node reads functions by package (ADR-0150 D3): from the calling flow's package, as `subflow`'s `flowName` is, with the platform's owner-less function in every flow's reach, and a `.custom` override reading as a package-less flow. Two packages that both ship `normalize_phone` each run their own (the boot still warns about the shared name). If the flow's package holds none, two holders in reach, or one only outside its `dependencies` closure, fail the step as a guard (`$error.code: 'RESOURCE_CONFLICT'` in a `try_catch`); a flow door (trigger, resume, `/actions`, a declared `type: 'flow'` endpoint) answers `400 FLOW_FAILED` with `error.details.innerRefusal` naming each holder. The fix is to declare the dependency, or rename.
  
  Paid first by one same-file restatement: the item's `defineStack({ functions: { my_fn: (ctx) => … } })` example, whose shape the same item's `'helpdesk.aiTriageStub'` block still shows. The automation SKILL.md token-ratchet row rises by the measured remainder only, 6687 → 6861.
- 9b434a8: docs(skills): a total over a computed value is taught through a stored computed field, not a hook
  
  Clause-②: no
  Metadata-protocol: none
  
  The skills now teach the way to a total the platform's own refusal names. A `sum`, `avg`, `min` or `max` over a `formula` field stays refused, and its fix line reads "make it a field of its return type with the same `expression` (computed and stored on write) and aggregate that". Three places said something else:
  
  - **`objectstack-ui` → `rules/dashboards.md`, "Total over a computed value".** It told the author to store the number "user-entered, a `summary` rollup, or hook-kept", and its leave-days example kept a `number` in step with a `beforeInsert` / `beforeUpdate` hook. It now carries the refusal's sentence, and the example is a `readonly` `number` field with the formula's `expression`, summed by the same measure. A hook is code, which an author on a hosted tier may not be able to add; the field's declaration needs none.
  - **`objectstack-data` → `rules/field-types.md`, the `formula` row.** "both need a stored field" now names which one: a stored field of the formula's return type with the same `expression`. That is the answer for a group key (a dataset or cube dimension) as well as for an aggregate.
  - **`objectstack-ui` eval 6** (`evals/analytics-inline-vs-dataset.json`). The expected answer is the `readonly` `number` field carrying the same expression, and an answer that writes a `beforeUpdate` hook no longer passes.
  
  **The known limit rides in the same `dashboards.md` sentence.** The engine computes such a field when a row is written, so rows that existed before the field was declared stay empty until each is written again, and a total over them reads low. `os migrate stored-expressions --apply` fills them where the operator has the database URL; a hosted tenant has no way to run a backfill yet. The skill says both halves in its own words: "existing rows stay empty until rewritten, no hosted backfill yet".
  
  The "Computed column" bullet of `dashboards.md` also drops its aside "not a hook-kept number": the `duration` measure it prescribes is unchanged.
  
  No skill grows: `dashboards.md` and `field-types.md` stay at their token ceilings and their line counts. Nothing an author writes is accepted or refused differently.
- 6a9b1fd: docs(skills): the data skill teaches the permission-set grant's four-column key and when a grant names `permission_set_package`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data` → `rules/security.md`, "Assigning a permission set to a user", still said one grant per user, set and organization is enforced by a `unique: 'organization'` index, and never named `permission_set_package`. The sentence now states what the platform enforces since a permission set became identified by its package and its name:
  
  - the grant's unique key is `(user_id, permission_set, permission_set_package, organization_id)`;
  - a guard index holds grants that name no package to one per user, set and organization, and `driver-memory` builds no such guard;
  - a grant names `permission_set_package`, on insert, when two packages hold the set's name; without it that grant is refused `409 RESOURCE_CONFLICT`, and the message names each holder.
  
  Nothing an author writes is accepted or refused differently: the text follows behaviour already shipped, and claims no more than that change declared (the guard is absent on `driver-memory`).
  
  The file does not grow. The four new lines are paid for by deleting restatement in the same file, each fact kept where it already lives: the `enable.apiMethods` bullet (`objectstack-data` SKILL.md, the `apiMethods` row), the lead-in above the `current_user.*` table (the table's own header), a repeated `// in a permission set` comment, the `readonlyWhen` aside on the field-lock choice (`objectstack-data` SKILL.md, the `readonlyWhen` bullet), the `secret` paragraph's "Encrypted-at-rest values" label (the `secret` row of `rules/field-types.md`), and a phrase in the `requiredPermissions` paragraph that repeated its own bold label. The file moves from 15834 to 15828 bytes (3959 to 3957 tokens, ceiling 3959 unchanged) and from 328 to 327 lines.
- 522882a: docs(skills): objectstack-automation teaches the namespace-qualified inbound hook of a flow name two packages hold
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-automation/SKILL.md` § Inbound webhook (`api`) triggers gains one line. For a flow name two packages hold, the bare hook `POST /api/v1/automation/hooks/:flowName/:hookId` answers `401 INVALID_SIGNATURE` to every post, whatever the signature, and the cause goes to the server log only. Each package's flow is reached only at `POST /api/v1/automation/hooks/:namespace/:flowName/:hookId`, where `:namespace` is its package's `manifest.namespace`; `_env` in that position names a flow no package ships. A name one package holds is served at the bare hook as before, and the line does not say otherwise.
  
  Paid for inside the file's token ceiling, which does not move (6854 -> 6854 of 6861), by nine restatements cut from the same file, each keeping its other home:
  
  1. The `parallel` row's "no split/join pair to mis-wire": the same cell's "joined implicitly at block end", and the `parallel_gateway` / `join_gateway` row ("Not author-facing … author the container").
  2. The `connector_action` row's "nothing sent": the same sentence's "judged against the action's `inputSchema` … before dispatch: a breach fails the step".
  3. The fault-edge note's "`type: 'fault'` is what routes": the sentence before it ("`{ source, target, type: 'fault' }` routes a failed node to a handler").
  4. The `readonly` note's "the value never lands": the same sentence's "the engine strips it" and "the drop is named in the step's warnings".
  5. Filter operands' "a literal or a CEL envelope": Valid-but-silently-wrong #1 ("A value slot takes a literal or a CEL envelope"), which lists every CRUD `filter` operand as a value slot.
  6. Valid-but-silently-wrong #2's "writes the whole record object": the item's opening sentence ("holds the created RECORD, not its id").
  7. The `defineStack({ functions })` example's "declared writer" comment: the sentence above the block ("A function that writes where the platform cannot see declares it") and the `effect: 'writes'` it annotated.
  8. Valid-but-silently-wrong #4's "write the `value` in the `condition` AND every `fields` / `filter` entry": the item's opening sentence ("compared and written by its option `value`, never its label") and its `condition` and `fields` / `filter` examples.
  9. Integrations' "(OpenAPI, remote MCP, plain REST)": the same sentence's `provider: 'openapi' | 'mcp' | 'rest'`.
  
  No rule's teaching changes.
- 20f8621: docs(skills): objectstack-automation teaches the `notify` audience selectors, `org:members` included
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-automation/SKILL.md`'s `notify` section taught a recipient as an id, a list, an envelope or `emailField` only, so an agent asked for an announcement listed users by hand. It now names the three selectors a recipient string may be, written or evaluated: `team:ID` (that team's members), `owner_of:OBJECT:ID` (that record's owner) and `org:members` (every member of the run's organization, else that of the record the notification is about; any other `org:` value reaches nobody, with a warning).
  
  `skills/objectstack-automation/evals/flows-triggers-approvals.json` gains case 22: an administrator-started announcement to the whole organization. The accept set requires `recipients: 'org:members'` and refuses a `get_record` over `sys_member` or `sys_user`.
  
  The new lines are paid for in the same file by deleting restatement, so the file stays under its token ceiling.
- 2d52e29: docs(skills): the objectstack-ui skill states the one-app-per-package rule for app and module packages alike
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-ui/SKILL.md` § App Navigation said `defineStack` refuses a second app "in a `type: 'app'` package", which let an author conclude that a `type: 'module'` package may carry several apps. `defineStack` refuses a second app in a module package too (`STACK_SINGLE_APP_VIOLATION`, ADR-0019 (app-as-consumer-unit) D3 as amended), so the paragraph now names both package types and the remedy: each further app goes in a module of its own with the objects it shows. Growth is paid in the same file by deleting the restated tail of Common Pitfalls 2; the file's token count is unchanged at its ceiling.
- b71efec: docs(skills): objectstack-formula teaches that a `date` / `datetime` field is its ISO text, so a timestamp-only call takes it through `date()` first
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The Dates table said only "Text in? `isoDate(date(s))`" and never said that a date or datetime field is text, so an agent wrote `isoDate(record.start_at)` or `record.start_date.getFullYear()`, which the authoring gate now refuses as `date-text-call` (#32595).
  - **Now.** One note under the Dates table: a `date` / `datetime` field is its ISO text; the build refuses it in a timestamp-only call or method (`date-text-call`); wrap it first, `isoDate(date(record.start_at))`, `date(record.start_date).getFullYear()`; `+` with text and ordering against a text literal take the text as is. One eval prompt expects `isoDate(date(record.start_at))`.
  - The note is paid by cuts of sentences the same file states elsewhere; the file gets smaller and no ceiling moves. No schema, key or behaviour changes.
- c1a645e: docs(skills): objectstack-automation's readonly-field callout states the limit a flow started from a button has
  
  Clause-②: no
  Metadata-protocol: none
  
  The callout "Writing a `readonly` field? Set `runAs: 'system'`" in `skills/objectstack-automation/SKILL.md` § Failure routing & `runAs` gains one sentence, in the words of `os explain flow-update-readonly-field`. A button or action does not let a user start an `autolaunched`, `record_change` or `schedule` flow declared `runAs: 'system'`: it answers 403 `PERMISSION_DENIED`. For a flow a user starts from a button, the elevated routes are a `screen` or `api` flow declared `runAs: 'system'`, or a user-run flow whose `subflow` node calls the elevated flow. Before this, an agent following the callout alone declared the button's `autolaunched` flow `runAs: 'system'` and the button answered 403.
  
  Paid for inside the file's token ceiling, which does not move (6854 -> 6852 of 6861), by seven cuts from the same file. Cut 1 also relaxes one rule; the other six keep their content in another home:
  
  1. The callout "Elevate the write, not the flow" loses "A `screen` flow stays `runAs: 'user'`; a step that must write a `readonly` field moves into a dedicated `runAs: 'system'` flow called from a `subflow` node": the new sentence directly above it names that route ("a user-run flow whose `subflow` node calls the elevated flow"). **One rule is relaxed here:** "A `screen` flow stays `runAs: 'user'`" was an order and is now a preference, "Prefer the `subflow` route — raising a whole `screen` flow silently elevates every other write in it". The reason is unchanged. An elevated `screen` flow is a legitimate route, gated by the flow's own `requiredPermissions`.
  2. The `notify` section heading's "— the most-used node type": a tagline that states no rule.
  3. The start-node example's comment "gates whether the flow launches on the event": Valid-but-silently-wrong #4 ("`condition: …` parses, matches no row: the flow stages clean and never fires").
  4. The `get_record` row's "(that name has no executor and throws)": the same cell's "there is no `query_record` node".
  5. Valid-but-silently-wrong #3's "Keep data effects on the flow graph (visible, governed, build-checkable)": the clause before it ("a later declarative node persists it") and the paragraph's opening ("it does NOT read/write the database").
  6. The `schedule` row's "see *Time-relative triggers*": the pointer under Trigger Configuration ("references/examples-flows.md § Time-relative triggers").
  7. The `screen` row's "(wizards, forms)": the skill description ("interactive screen flow / wizard") and the `screen` node row ("Display a UI form to the user").
  
  No other rule's teaching changes.
- e0cba9d: docs(skills): objectstack-api and objectstack-i18n teach the request-locale `userMessage`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-api` § Error Envelopes now states the `userMessage` language rule as `ApiErrorSchema.userMessage` declares it: the text is in the request's locale; platform-composed text follows one ladder over the platform locale table (the locale the request names, else the workspace default, else `en`, each code read whole and then one subtag shorter at a time); app-authored text is served from the app's own translations and otherwise as declared, with no `en` floor. It also says that an entry of the save / publish doors' `advisories[]` and of the 422 `issues[]` (`RuntimeAuthoringIssueSchema`) carries an optional `userMessage` beside the stable `rule`, while `message` / `hint` stay developer-facing English. `objectstack-i18n` gains a short section with the same ladder and the `hooks.<hook>.refusals.<CODE>.message` key an app translates its catalogued refusals under. Growth is paid by same-file deletions of restated prose: both files read fewer tokens than before, and no ratchet ceiling moves.
- 0a50357: Clause-②: no
  Metadata-protocol: none
  
  objectstack-automation: the readonly-field callout now names all four doors that refuse a user's start of an elevated `autolaunched` / `record_change` / `schedule` flow (a button, an action, an endpoint or the trigger route), and says what the `api` route costs when its only caller is a button — a webhook secret and an inbound door — so the agent prefers the `subflow` route.
  
  Paid for by two same-file restatement cuts, no ratchet raise: the "Who may START a flow" callout no longer repeats its own door list (it points back to the four entrances named in the readonly-field callout), and the "Inbound webhook (`api`) triggers" section drops "An `api` flow is bound to an inbound HTTP endpoint", which restated its heading and the Flow Types `api` row.
- 8e3d4a5: docs(skills): the `objectstack-ai` MCP tool table teaches that an AI service account is refused a confirmation-gated action whatever it sends (#32936)
  
  Clause-②: no
  Metadata-protocol: none
  
  The `list_actions` / `run_action` / `resume_run` row kept `confirm: true` after the human approves as the retry, and that retry is still right for a person and for a delegated agent. It now adds the rule the runtime already enforces (ADR-0151 D3 rule 3): under an AI service account's own key (an agent acting for itself, for no person) the call is refused `428 ACTION_CONFIRMATION_REQUIRED` whatever it sends and nothing runs, so the action is handed to a person, or its author declares `ai.requiresConfirmation: false` when it is safe unattended. Funded by trimming the pitfall line that restated the tool-level `requiresConfirmation` retirement already given under `ToolSchema`.
- 0306761: docs(skills): objectstack-api no longer teaches that `DELETE` is a hard delete with no recycle bin: a by-id delete keeps a business object's rows in `sys_recycle_bin` (30 days by default; not `multi: true` deletes, platform rows or rows deleted before the bin existed), and nothing lists or restores it over the API yet; eval case 5 expects that teaching instead of a hard delete
  
  Clause-②: no
  Metadata-protocol: none
- 719a502: docs(skills): the objectstack-automation skill names the `save_notice` flow node and points to the save notice's one home
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-automation/SKILL.md` listed no `save_notice` node, so an author designing a "sent for approval" flow from this skill never found it. Its Data Operations table now carries a `save_notice` row that points at `objectstack-data` `rules/lifecycle.md` § Save Notice, which stays the one full teaching. That section gains what the code does and it lacked: a hook's `ctx.notice` message is shown untranslated; a `save_notice` message translates under `flows.<flow>.notices.<node_id>.message` in the saver's locale; the node refuses by name in a `subflow` / `map` child, and a flow with one after a `subflow` / `map` whose child can pause is not armed (`unboundCause: 'notice_after_suspending_subflow'`). `evals/flows-triggers-approvals.json` gains case 16. Growth in both files is paid by same-file deletions of restated text; no ratchet row moves.
- aa3e21c: docs(skills): the data skill teaches `controlled_by_parent` with an optional master
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data` now teaches "a rep sees the contacts of the accounts they own; a contact need not have an account" as a `controlled_by_parent` detail whose only `master_detail` is declared `required: false` (an optional master), not as an owner field copied by hooks. A row with no master is its owner's: the owner or View All on the detail reads it, the owner or Modify All writes it, an insert naming no master is admitted, setting a master asks edit on it, emptying one asks edit on the stored master (`ownerMayEdit` does not cover that), and a chain hop with no master ends there under the same rule. The `relationship/master-detail-required` lint row names the optional master. The platform behaviour shipped earlier in `@objectstack/spec`, `@objectstack/lint` and `@objectstack/plugin-security`; this release only teaches it.
- 37e2c14: docs(skills): the data skill teaches "the person is a record", a membership key with `valueField: 'id'`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data`'s security rule now teaches the membership key whose `valueField` is `id`, the roster's own primary key: on an `employee` roster, `my_employee_ids: { userField: 'user', valueField: 'id' }` is the ids of the caller's own employee rows, and a `leave_request` policy reads `employee in current_user.my_employee_ids`. It grants nothing by itself, and a policy that tests it against a column not referencing the roster, or another object's `id`, is refused (`rls-predicate-membership-key-target`). The rule no longer says `valueField` can never be `id`; that was true before the platform change and is corrected here, including the earlier note in this release. A new eval case exercises it. The platform behaviour is the `@objectstack/spec`, `@objectstack/lint` and `@objectstack/plugin-security` change in this same release; this note covers only the teaching.
- 8acbfab: docs(skills): objectstack-ai's MCP tools table teaches `run_action` / `resume_run`'s confirmation gate and the `delete_records` tool
  
  Clause-②: no
  Metadata-protocol: none
  
  The table taught the `confirm: true` gate for `delete_record` only. It now says that an action flagged `ai.requiresConfirmation` is refused by `run_action` and `resume_run` with `428 ACTION_CONFIRMATION_REQUIRED` unless the call sends `confirm: true`, and lists `delete_records`: up to 200 records of one object per call, by `where` or `recordIds`, whose unconfirmed call is the preview and deletes nothing, and which needs `data:read` and `data:write` over OAuth.
- 226c988: docs(skills): the objectui i18n guide teaches the platform locale table's tags (`zh-Hans`, `zh-Hant`, `pt-BR`) for the built-in packs, a language switcher fed by `PLATFORM_LOCALES`, and the read aliases that keep a stored `zh` / `zh-CN` / `zh-TW` / `pt` resolving
  
  Clause-②: no
  Metadata-protocol: none
- e863251: Clause-②: no
  Metadata-protocol: none
  
  `objectstack-platform`: § Seed Data now names `ignore` as the seed `mode` default (`SeedMode` defaults to `ignore`, not `upsert`), and § `requires:` says that `--preset minimal` keeps `job` and `queue` when `email`, `approvals` or `auth` is present instead of dropping every always-on token. `objectstack-automation`'s DocuSign eval case no longer forbids a string its own model answer uses, and its model answer now verifies DocuSign Connect's own signature header through `config.signature` instead of polling.
- e2b5773: docs(skills): objectstack-data's datasources rule states the organization scope an external object declares under a walled tenancy posture
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The datasources rule taught `external` bindings, `columnMap`, auto-connect and credentials, and said nothing about what an external object's rows are to the organizations of a walled deployment.
  - **Now.** One bullet under *Federated (external) objects*: under `OS_TENANCY_POSTURE` `isolated`/`group` every external object states its organization scope — its own `organization_id` field (or `columnMap` onto it), `tenancy: { enabled: false }` (shared), or `systemFields: { tenant: false }`; none refuses the boot by name, and `tenancy.tenantField` is refused there too. Paid within the file's token ceiling (910 → 908 of 911) by trimming the auto-connect footnote, the managed-datasource sentence and the credentials paragraph; no ceiling moves.
- 5277855: docs(skills): the automation skill lists `job`, `queue` and `messaging` only under `--preset minimal`, and the platform skill names the `mcp` and `pinyin-search` host defaults
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-automation`'s prerequisite table marks `job`, `queue` and `messaging` with ° and says they are always-on, so they need listing in `requires:` only under `--preset minimal`; the symptoms in their rows are what a minimal boot shows without them. The `timeRelative` example and the Stripe and carrier-callback recipes no longer put `'job'` or `'queue'` in `requires:`. `objectstack-platform`'s `### requires:` lead now says the host defaults are mounted under every preset: `mcp` unless `OS_MCP_SERVER_ENABLED=false`, and `pinyin-search` when the stack's `i18n` names a `zh-*` locale, with `OS_SEARCH_PINYIN_ENABLED` overriding that. The automation evals for inbox notifications and the nightly Stripe sync no longer expect those tokens in `requires:`. The platform behaviour already shipped; this release only teaches it.
- 007fdb1: docs(skills): teach the hook `body` first in `objectstack-data`'s data-hooks reference, guard nullable hook-condition and formula predicates, link Connector recipes
  
  Clause-②: no
  Metadata-protocol: none
  
  `references/data-hooks.md` now teaches the sandboxed `body` in its schema example, its implementation section and the cross-object pattern; the inline `handler` appears only as the deprecated form (the read-masking pattern stays one, since a `body` writes back only `ctx.input`). Its `body` examples key the row on `ctx.previous.id`: a body's `ctx.input` carries `id` only when the payload does, so a bulk, by-`where` or delete dispatch would otherwise scope a write or a count to every row. Its repository table and `api.write` row drop `upsert` / `updateMany` / `deleteMany`, which a hook's `ctx.api` does not implement, and teach `update` / `delete` with `{ where, multi: true }` as the bulk form. Two hook `condition` examples and one `objectstack-formula` predicate gain the `!= null` guard the publish gate requires, and § Capabilities links the Connector recipes reference. The platform behaviour already shipped; this release only teaches it.
- 042172a: docs(skills): objectstack-data teaches `lifecycle.seal`, audit ledger sealing
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/lifecycle.md` gains a § Sealing (`seal`) beside retention, ttl and archive: what `seal` opts an `audit` object into (hourly signed checkpoints chained per organization, `valueFields` entering as salted commitments), the parse-time refusals, why an object parses but is not sealed (no declared `id` or `tenant_id`, a column type with no canonical rule, no crypto provider), and the two limits today: no verifier reads the checkpoints back yet, so a break is recorded but not reported, and the sweeper still deletes sealed rows until expiry ships. Two parse-time ❌ examples that restated the page's class table and duration grammar are dropped, with the intro clause the first sentence already says. `objectstack-data` evals gain a sealing case.
- 2178d80: docs(skills): the objectstack-data seeds reference now teaches the seed modes the loader runs: `ignore` is the default (create-only), `replace` deletes nothing (it inserts into a table the caller cleared), and `insert` duplicates on each replay. It also says that AppPlugin's boot and organization replays do not re-insert a seed row a person deleted (a publish or package install keeps no record, so the row comes back there), and that `seed-replayer` with `{ reseed: true }` restores it. The data-modeling seed guide teaches the same rule and names the loads that keep no record.
  
  Clause-②: no
  Metadata-protocol: none
- cbe20ab: docs(skills): validation examples guard nullable fields, hooks teach `body`, the `requires:` table names `mailbox` and `package-registry`, `os generate` drops `agent`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data` `rules/validation.md` now guards every ordering or arithmetic operand in its examples with `!= null` (the due-date, date-range, amount, discount and order-total predicates) and states the rule once: an unguarded `<` or `+` on a field with no `required: true` / `defaultValue` is refused at publish. Its external-validation hook and the `examples-objects.md` lifecycle hook are written as a sandboxed `body`, and the `SKILL.md` index names the inline `handler` only as the deprecated form; the validation section says a `body` has no outbound HTTP, so an external-API check goes through a Connector recipe. `objectstack-platform` lists `mailbox` (`@objectstack/service-mailbox`) and `package-registry` (`@objectstack/service-package`) in the `requires:` table, and `references/operations.md` no longer offers the retired `os generate agent`. The platform behaviour already shipped; this release only teaches it.
- da13003: docs(skills): objectstack-i18n teaches the action `cancelText` key and the dialog-key host refusals
  
  Clause-②: no
  Metadata-protocol: none
  
  - `skills/objectstack-i18n/SKILL.md`'s `_actions.{action_name}` row names `cancelText`: the dismiss button of the confirm or param dialog, only under an action that declares `confirmText` or a non-empty `params`.
  - The `translation-target-unknown` paragraph adds `submitText` under an action with no non-empty `params`, and `cancelText` under an action that declares neither `confirmText` nor a non-empty `params`.
  - Nothing to do on upgrade: the key is already accepted, checked and read by the console; this only teaches it.
- bf44caa: docs(skills): objectstack-i18n teaches the action `preflight.fields.{path}` translation key
  
  Clause-②: no
  Metadata-protocol: none
  
  - `skills/objectstack-i18n/SKILL.md`'s `_actions.{action_name}` row names `preflight.fields.{path}`: only under an action that declares `preflight`, keyed by a field's literal `path` in its `preflight.fields[]`, its value a plain string; any other key under `preflight` (a `title`, for example) is refused when the bundle is parsed.
  - The `translation-target-unknown` paragraph adds a `preflight.fields` path the action does not declare, including under an action with no `preflight`.
  - Nothing to do on upgrade: the key is already accepted, checked and read by the console; this only teaches it.
- 658d84f: docs(skills): the platform skill's `requires:` table marks the always-on tokens
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-platform`'s `### requires:` no longer calls every listed service opt-in. The table marks each token of `PLATFORM_ALWAYS_ON_CAPABILITIES` (`queue`, `job`, `cache`, `settings`, `email`, `storage`, `sms`, `sharing`, `messaging`, `analytics`, `package-registry`) with °, and the lead says every boot mounts them, listed or not, while `--preset minimal` drops exactly those. The `auth` → `email` rule now says it holds under `--preset minimal` too, and the `triggers` + `job` pairing is scoped to `--preset minimal`. The `queues` / `assignmentRules` paragraph no longer says `sharing` must be in `requires:`. The skill's evals for silent scheduled flows and notifications, and for an ownership queue, no longer expect `job`, `messaging` or `sharing` in `requires:`, and a new eval case asks whether an always-on service must be listed. The platform behaviour already shipped; this release only teaches it.
- 53b8b46: docs(skills): objectstack-platform names every cloud-only capability token
  
  Clause-②: no
  Metadata-protocol: none
  
  - `skills/objectstack-platform/SKILL.md`, § `requires:`: the **Enterprise / cloud** bullet now names `audit-compliance` and `access-policy-console` beside `ai-seat` and `governance` as the tokens resolved only by cloud's objectos-runtime, matching `PLATFORM_CAPABILITY_TOKENS` and `PLATFORM_CAPABILITY_PROVIDERS` (`package: null`, `edition: 'cloud'`).
  - Two clauses that restated the section's lead-in ("not in that map") are cut: "have no provider entry" on the tier-gated bullet and "has no open-edition provider" on the enterprise bullet.
  - Nothing to do on upgrade: both tokens are already accepted by `defineStack`; this only teaches them.
- e0b8c2c: docs(skills): the platform skill teaches `os deploy`, the managed-package dev loop
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-platform/references/operations.md` gains an `os deploy` row in "Environments & deploy": use it to see an edit on the organization's ObjectOS Cloud environment (also `npm run deploy` in a scaffolded project, or `d` in `os dev`); it builds, publishes `<manifest.version>-dev.<timestamp>`, installs that version and waits until the environment serves it. The row names how the environment is picked (`--env`, else the one `os environments switch` recorded, kept across `os cloud login`, else the organization's only one) and the `--no-wait` and `--wait-timeout` flags. A short paragraph reads an `os deploy` exit 1: a refusal before any write (with no environment at all, create one in the ObjectOS Cloud console), the environment's own build failure, and the wait timeout, each with the next step. `SKILL.md`'s Part 3 pointer names `os deploy`. Eval 17 of `evals/config-plugins-ops.json` asks how to see a change on the environment and expects `os deploy`. Paid inside `operations.md` by deleting four restatements (the `os dev` row's platform-admin sentence, the `os validate` row's gate summary, the "Both run the same gates:" lead-in, the Docker row's list of the official image's three required variables); the remainder raises that file's token ceiling by the measurement.
- a5e280f: docs(skills): the platform skill teaches `os environments use-runtime` and `os mcp connect`
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-platform`'s operations reference gains two rows and two clauses. `os environments use-runtime <url> --token <key>` makes a self-hosted runtime the deploy target: the key is tried on the runtime first (`--no-verify` skips that), kept in `~/.objectstack/cloud.json` (0600) across cloud login and logout, and `--forget` or `os environments switch` targets the cloud again. The `os deploy` row says how it deploys to that runtime (build, dry-run plan, inline install, live on `hotLoaded`, `--confirm-access-upgrade`), and the `os package install` row says it falls back to that runtime with no `-u`. `os mcp connect` registers an environment's MCP server with Claude Code, `--url` for a self-hosted or local server (named `objectstack`), `--name`, `--print`, and stores no token. Paid by cutting restatement in the same file and two rows that misstated `os login` and `os register`. Two new eval cases cover the commands. The CLI behaviour already shipped; this release only teaches it.
- 620b6e6: docs(skills): drop the "separate objectui repo" teaching, list objectui in the catalog index, repair three dead anchors, and author `sharingModel` in the object examples
  
  Clause-②: no
  Metadata-protocol: none
  
  - `objectui`: the README installs the skill from `@objectstack/skills` with the pinned `experimental_sync` command the catalog README teaches, instead of `npx skills add objectstack-ai/objectui`, and its source link and `page-builder.md`'s `plugin-gantt` link point at `ui/` in this repository. The catalog README's "Related repositories" entry points there too.
  - The generated skill index in `skills/README.md` and the docs Skills reference now list `objectui` (eleven skills). The generator admits every skill directory with a `SKILL.md` that is not `metadata.internal`, instead of only `objectstack-*` names.
  - Dead links fixed: `data-hooks.md`'s reference to a hooks section the data `SKILL.md` no longer has is removed, and `plugin-lifecycle.md` / `service-registry.md` point at `references/plugin-development.md`, where the Complete Plugin Example and the Well-Known Plugin Names table live.
  - `bootstrap.md`'s starting `package.json` pins `18.3.0`, the version every skill now carries.
  - Every complete `ObjectSchema.create` example in `relationships.md`, `lifecycle.md` and `datasources.md` authors `sharingModel`, because a publish without one is refused with `security-owd-unset`. Master-detail children use `controlled_by_parent`, and the read-only external object uses `public_read`.
  - `indexing.md`: the tenant column is `organization_id`, injected by `systemFields.tenant`, not an authored `tenant_id`.
  - `objectstack-query`: teaches `$empty`, the is-empty-by-declared-type operator that the view filters `is_empty` / `is_not_empty` lower to.
  - `objectstack-upgrade`: the `skills remove` roster also removes a 17.x `objectui` install (sourced from `objectstack-ai/objectui`), and says `objectstack-pm-dispatch` is not in the 18 catalog.
  - New eval cases cover the authored `sharingModel`, the `organization_id` tenant index and `$empty`. The touched files stay inside their token ceilings by removing restatements in the same files. No schema, key or behaviour changes.
- 7e8b31c: docs(skills): objectstack-ui teaches the action `preflight` read
  
  Clause-②: no
  Metadata-protocol: none
  
  - `skills/objectstack-ui/rules/actions.md` gains one bullet beside `submitText`: `preflight` sends one same-origin `GET` before submit and shows the answer above the params, with its shape, the three holes it accepts, `fields` rows as in `resultDialog.fields`, `seed` filling a read-only param (seeded once, no default or carry-over, read by no hole), and where it is refused (no `params`, `execution: 'aggregate'`).
  - The `views-apps-actions-pages` eval gains a case for a param dialog that reads a plan before submit and submits its token through `seed`.
  - Nothing to do on upgrade: the key is already accepted and drawn by the console; this only teaches it.
- cc543b4: docs(skills): objectstack-ui teaches who sees an app (`tabPermissions`) and who may open it (app `requiredPermissions`)
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ui` `rules/navigation.md` gains § Who sees or opens an app. A permission set's `tabPermissions: { APP_NAME: 'hidden' }` takes an app off its holders' Home tiles, App Switcher and `app:launcher` block (`GET /api/v1/me/apps` drops it); `/api/v1/meta/app` still serves it and its URL still opens, so it is visibility, not access. Any other value for that app on another set the person holds (`visible`, `default_on`, `default_off`) outranks `hidden`, so the set everyone holds must carry no `tabPermissions` entry for it. Access is the app's `requiredPermissions` plus a `systemPermissions` grant on the holders' permission set, and administrators need that grant too. The app's own `hidden: true` keeps it off the switcher for everyone. There is no per-position default app: an app's `isDefault` is global. `SKILL.md` § App Navigation points at the section, `objectstack-data` `rules/security.md` gains one line under permission sets, and the `objectstack-ui` evals gain a case.
  
  The new text is paid for inside each file: the `hidden` and `defaultAgent` comments of the `App.create` example (the first now lives in the new section, the second is taught by `objectstack-ai`), and sentences that repeated a rule stated beside them.
- 6be1d17: docs(skills): objectstack-ui teaches at most one app per package, and that a module package may carry its own app
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ui` `SKILL.md` § App Navigation no longer says more audiences are "never a second app". It now states the rule of ADR-0019 (app-as-consumer-unit) D3 as amended: at most one app per package, and `defineStack` refuses a second app in a `type: 'app'` package. A suite (an app package plus its modules) may surface more than one app: a `type: 'module'` package may carry its own app, which is served under the module's package id and is gone when the module is disabled. Audiences that share one product and its objects stay `requiredPermissions`-gated groups inside one app. The `objectstack-ui` eval about a second app for the support team now grades that rule.
  
  The new text is paid for inside `SKILL.md` by deleting asides that carried no rule: the brand comparison in the line-item grid paragraph, the lead-in sentence above the CRM UI Blueprint table, and two parenthetical notes in the `position` pitfall.

## 18.3.0

### Minor Changes

- a9f654e: feat!: ownership queues: records wait in a queue until a member claims them, and assignment rules route new records (ADR-0142)
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered object-queue-field-reserved -->
  
  **BREAKING** for one shape only: an object whose records have a user owner (`ownership: 'user'`, the default) can no longer declare its own field named `queue`. The platform now injects a `queue` column on every such object, and `registerObject` refuses the declaration with `422 INVALID_METADATA` (`ObjectQueueColumnRefusedError`), naming the object. An `objectExtensions` entry that declares `queue` on such an object is not refused, because an extension is folded over its object at read time: its `queue` is ignored, the platform's column stands, and a warning names the extension. The remedy: rename the business field (for example `support_queue`) and copy its data across, or, when the object's records have no user owner, declare `ownership: 'business_unit'`, `'org'` or `'none'`. The upgrade guide entry is `object-queue-field-reserved`.
  
  Beside that, two enum additions: `ShareRecipientType` gains `queue` (a sharing rule can now name a queue as its recipient), and the `queue` approver type is authorable again (it leaves `NON_AUTHORABLE_APPROVER_TYPES`, so it is no longer marked deprecated). Two metadata types are new: `queue` and `assignment_rule`.
  
  - **`@objectstack/spec`**: new `queue` and `assignment_rule` metadata types (`QueueSchema`, `AssignmentRuleSchema`) and the stack keys `queues` and `assignmentRules`. A declared queue's members are positions. New `IOwnershipQueueService` contract, registered under `ownership-queue`. `queue` joins the injected system columns of `ownership: 'user'` objects and `PUBLIC_FORM_SERVER_MANAGED_FIELDS`. `APPROVER_VALUE_BINDINGS.queue` reads both a declared queue and an organization's `sys_queue` row, and `APPROVER_ORG_SCOPED.queue` is `true`. The explain rule kinds `queue_membership` and `queue_claim` are new. `QUEUE_NOT_FOUND` (422) is registered under plugin-security.
  - **`@objectstack/objectql`**: objects with `ownership: 'user'` get a system-managed `queue` column beside `owner_id`. Declaring your own `queue` field on one is refused at registration (`INVALID_METADATA`), and an extension's own `queue` field on one is ignored with a warning. An update can carry a write precondition: when it no longer matches, the update answers `409 CONCURRENT_UPDATE`. Declared assignment rules run once for each inserted row that has no owner and no queue after the `beforeInsert` hooks. A rule can park the row in a queue, or pick a member by `round_robin` or `least_loaded`. Assignment never refuses an insert. `kernel:ready` refuses to boot a stack that declares queues or assignment rules when no `ownership-queue` service is registered.
  - **`@objectstack/metadata-core`**: `queue` is classified as an injected system column.
  - **`@objectstack/metadata`**: the artifact door registers a stack's `queues` and `assignmentRules`, so an artifact-only runtime serves them.
  - **`@objectstack/plugin-sharing`**: three new objects, `sys_queue`, `sys_queue_member` and `sys_assignment_cursor`, and the `ownership-queue` service. The service resolves a queue name from the registry first, then from the organization's own rows, and has one member expander. A record with no owner that sits in a queue can be read and edited by the queue's members, never deleted. The `queue` sharing recipient grants matched records to the queue's members, and its grants are recomputed when membership changes or the queue is switched on or off.
  - **`@objectstack/plugin-security`**: the owner gate handles `queue`. A **claim** sets `owner_id` from empty to yourself, by id. It is admitted when the sharing model allows you the record, and only one claimant wins: the loser gets `409`. A **release** gives your own record back to its home queue. A **move** to another queue needs the transfer grant, and a queue name that does not resolve is refused with `422 QUEUE_NOT_FOUND`. An insert that names a queue needs the transfer grant or membership of that queue. A guest can supply neither. Explain reports the queue reasons on the sharing layer.
  - **`@objectstack/plugin-approvals`**: a `queue` approver resolves to the queue's members when the step opens. An empty queue adds nobody and logs a warning. The `queue:<name>` placeholder is never written again.
  - **`@objectstack/lint`**: a queue-only approval node is reported `approval-approvers-may-resolve-empty`, and the org-axis red line admits the queue recipient. Two new advisory rules come with `os explain` entries: `assignment-rule-user-target` (warning) and `assignment-rule-queue-unstaffed` (info).
  - **`@objectstack/cli`**: the organization-ownership inventory lists `sys_queue`, `sys_queue_member` and `sys_assignment_cursor`, so `os migrate organization-ownership` plans them instead of refusing.
  - **`@objectstack/runtime`**: `POST /security/_activation/:type/:name` also switches a declared `queue` or `assignment_rule` on and off.
  - **`@objectstack/platform-objects`**: the two new metadata types' labels, and the queue recipient option, are translated in zh-CN, ja-JP and es-ES.
  - **`@object-ui/app-shell`**: the flow designer no longer warns that a queue approver resolves to nobody.
  - **`@objectstack/skills`**: the platform skill lists `queues` and `assignmentRules` among the stack's top-level keys.
  
  What to do: rename any `queue` field on a user-owned object, or in an extension of one, as above. Every other existing stack behaves as before. To use queues, declare `queues` and `assignmentRules` in your stack, and make sure plugin-sharing is installed: it registers the `ownership-queue` service.
- e3470ed: feat(security)!: `current_user.queues` is resolved by the platform from the ownership-queue service, and `queues` joins the reserved `current_user` keys (#27016)
  
  Clause-②: no (narrowing) — `queues` joins `RESERVED_RLS_MEMBERSHIP_KEYS`, so an object's `membershipKeys` may no longer declare a key named `queues`, and a registered membership resolver's `queues` answer is screened off. Nothing is widened past what the platform itself resolves: where no app supplied the key, a policy reading `current_user.queues` matched no rows before, and now it matches the caller's own queues.
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (no-migration-prescription) No key, export or type is removed or renamed: one name is added to the reserved list, which makes a membership key of that name refused at parse. The replacement name is the author's to choose, so there is no mechanical rewrite to prescribe and no tombstone. -->
  
  **BREAKING** accept-set narrowing in `@objectstack/spec` (`MembershipKeyNameSchema`, read through `ObjectSchema.membershipKeys`) and at the membership resolver screen in `@objectstack/plugin-security`.
  
  - **Now.** A row-level security policy can read `current_user.queues`: the machine names of the ownership queues the caller belongs to in the active organization, directly or through a position, team or unit, as each queue's members define. The security plugin resolves it from the ownership-queue service's `queuesOf`, the same membership answer the claim gate's `isMember` reads, once per request and only when a policy about to compile reads the key. For example `owner_id == null && queue in current_user.queues` lets queue members read the unowned records sitting in their queues.
  - **One source.** No other source can supply the key. A registered `rls-membership-resolver` that answers `queues` has that answer dropped with a WARN, a `rlsMembership` bag entry or a `queues` field on the execution context is never read, and a context copied for another user or organization does not carry the set. With no signed-in user, no ownership-queue service, or a membership read that fails, the key stays unresolved and every policy reading it matches no rows.
  - **Who moves.** An object that declares `membershipKeys: { queues: … }`, or a membership resolver that lists `queues` among its keys. Census on this repository at 7eb613c3: none in `packages`, `examples`, `qa`, `skills` or `content`.
  
  **The remedy.** Rename the membership key. `queues` is resolved by the platform; choose a name that says what your set holds.
- 6dbff8e: feat(spec,ui)!: the record page's `slots.tabs` is retired — a slotted page fills six slots, and a page that needs its own tab strip is `kind: 'full'`
  
  Clause-②: no (narrowing)
  
  Metadata-protocol: narrowed (`page.slots.tabs` is a tombstone that refuses every value; `slots.related` / `slots.relatedLists` are refused by name instead of being read as `tabs`)
  
  <!-- adr-0087: registered page-slots-tabs-removed, page-slots-tabs-retired -->
  
  **BREAKING** accept-set narrowing on the record page (`@objectstack/spec`), with the console following it in the same release.
  
  The record page composes its tabs and columns from the object's roles and relationship flags. An authored `tabs` slot replaced that whole strip, so a page that used it lost every synthesized related list and its wide-screen columns. The slot is gone; the six live slots (`header`, `actions`, `alerts`, `highlights`, `details`, `discussion`) are unchanged.
  
  - **FROM → TO.** `slots: { tabs: … }` on a `kind: 'slotted'` page → delete the key. To change which related lists appear or their order, set `relatedList` / `relatedList: 'primary'` on the child's reference field; to replace the Details body, author `slots.details`; a page that needs its own strip is `kind: 'full'` and authors its header, highlights, `page:tabs` strip and `record:discussion` in `regions`, drawn as authored.
  - **The one-line fix.** `os migrate meta --from 17` lists the edit for existing sources, and `--write` applies it. A stored `sys_metadata` page is converted when it is read (the `page-slots-tabs-removed` conversion): the slot is dropped, and a page whose only slot it was becomes an empty slotted page, which renders the synthesized default. Whether such a page should become `kind: 'full'` is a judgement the conversion cannot make; the upgrade guide entry `page-slots-tabs-retired` lists it.
  - **What the parse says.** `slots.tabs` is refused with its prescription ("`page.slots.tabs` was removed in @objectstack/spec 18.3.0 (ADR-0085) — …") at `defineStack` as `STACK_SCHEMA_INVALID` / 422, and at the metadata save door. `slots.related` and `slots.relatedLists` are refused by name with the same remedy. TypeScript rejects `tabs` in a `definePage` slot map.
  - **The pair check.** `checkPageSlotPair` (the `details` + `tabs` refusal) is removed from `@objectstack/spec/ui` with the slot it paired; the `page-slots-details-beside-tabs-refused` upgrade entry is folded into `page-slots-tabs-retired`.
  
  The four in-repo pages that authored `slots.tabs` are rebuilt as `kind: 'full'` pages that render the same nodes in the same order: `sys_user_detail` and `sys_organization_detail` (`@objectstack/platform-objects`), `sys_approval_request_detail` (`@objectstack/plugin-approvals`) and the showcase `showcase_project_detail`.
  
  The console (`@object-ui/*`): `buildDefaultPageSchema` composes from the six slots only, and `RecordDetailView` lays every slotted page out by width (three columns from 1280 px), since none can opt out with an authored strip any more. `@object-ui/types` drops the pair check from its page schemas and types `PageSlotMap.tabs` as `never`. The Studio slot canvas lists six slots.
  
  `@objectstack/skills`: the UI skill says a slotted page has no `tabs` slot and how to shape the strip instead.
- c63ce2a: feat(spec): an object declares the business order of its related lists (`relatedLists`), and `relatedList: 'primary'` places a list instead of ordering it
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  The order of a record page's related lists was not authorable: owned (`master_detail`) children came first and lookup children after, each in the order the packages declared them, so a lead's related lists were in an order nobody chose.
  
  - **`@objectstack/spec`**: `ObjectSchema` gains `relatedLists?: string[]`, beside `highlightFields`. It is an ordered list of inbound relationships, most important first. Each entry is a child object name (`'task'`, every list of that child) or `object.field` for one FK when the child points at this object through several (`'event.related_to'`). Listed lists come first in that order, and the rest follow in the old derived order. `defineStack`, and so `os validate` and `os build`, refuses an entry that matches no inbound `lookup` / `master_detail` field with `STACK_CROSS_REFERENCE_INVALID`, naming the entry and the relationships that do exist. A child declared only by a sibling package, or a platform object, is not judged there. The runtime publish door gives the same verdict on an object write (`related-list-ref-unknown`, HTTP 422 `INVALID_METADATA`), judged against the objects the registry and the stored rows hold, so a Studio, REST or MCP author is refused too. `ObjectFieldGroupSchema` gains `relatedList?: string`, spelled the same way: a group that carries it stands for that list's table in the record's details column instead of a section of fields, and a field that names such a group as its `group` is refused at parse. The record page v3 layout draws that placement; until then such a group is not drawn, as any group without fields is not. The Studio object form offers both keys.
  - **`relatedList: 'primary'` changes meaning.** It no longer orders lists; `relatedLists` does. It now says where a list is drawn: in the record's body as a full-width table rather than as a side card, which on today's tabbed record page is still its own tab. And a `master_detail` FK that sets `inlineEdit` (any arm) and declares no `relatedList` is now `'primary'` by default, so inline-edited line items get their own tab on the tabbed page. Write `relatedList: true` on that FK to keep the old placement in the shared Related tab. `relatedList: false` still hides a list whatever `relatedLists` says.
  - **`@object-ui/app-shell`**: `deriveRelatedLists` resolves the order in one pure function, `resolveRelatedListOrder`, and marks the inline-edit default as `isPrimary`. Studio's related-list control on a relationship field reads that default too: an inline-edited `master_detail` with no `relatedList` shows as Primary, and picking Show there writes `relatedList: true`.
  - **`@objectstack/lint`**: new reference-integrity member `validateRelatedListRefs` (rule `related-list-ref-unknown`, `error`), on the CLI and on `object` writes at the runtime publish gate. A child the snapshot does not hold is refused only when no package closure is in force; under a closure it is not judged.
  - **`@objectstack/metadata-core`**: the served object's field-level-security scrub classifies `relatedLists` and a field group's `relatedList` as relationship names, not fields of the object, so a caller denied a field still receives them.
  - **`@objectstack/platform-objects`**: the two new form rows are labelled in en, zh-CN, ja-JP and es-ES.
  - **`@objectstack/skills`**: objectstack-data's relationship rules teach `relatedLists` and the placement reading of `'primary'`; objectstack-ui's related-list bullet follows.
  
  In this repo three record pages move on merge, each gaining its own line-items tab out of the shared Related tab: `crm_opportunity` (its `crm_opportunity_line_item.opportunity` FK), `showcase_invoice` (`showcase_invoice_line.invoice`) and `showcase_expense_report` (`showcase_expense_line.expense_report`). Each FK sets `inlineEdit: 'grid'` and declares no `relatedList`.
  
  What to do: nothing, unless an object has a `master_detail` child with `inlineEdit` that should stay in the shared Related tab; write `relatedList: true` on that FK. To choose the order of an object's related lists, declare `relatedLists` on it.
- 73b7270: feat(spec): `currencyConfig.homeAmount: { field, rateDate, rateField }` — a record-mode amount declares its stored home-currency amount by pointer (ADR-0144 D5)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  ⛔ Not released alone: this ships in the same release as the write-time home-currency projection that fills these fields (ADR-0144 D9, release R2: "the `homeAmount` key never ships ahead of the engine").
  
  An amount in `currencyMode: 'record'` can now declare where its value is stored after conversion into the organization's home currency (the `localization.currency` setting), which date picks the exchange rate, and where the rate used is stored. Consolidated totals then aggregate the home field like any other stored currency field.
  
  ```ts
  fields: {
    currency_code: Field.text({ label: 'Currency', valueDomain: 'iso_4217_currency' }),
    invoice_date: Field.date({ label: 'Invoice date' }),
    amount: Field.currency({
      label: 'Amount',
      currencyConfig: {
        currencyMode: 'record',
        currencyField: 'currency_code',
        homeAmount: { field: 'amount_home', rateDate: 'invoice_date', rateField: 'amount_rate' },
      },
    }),
    amount_home: Field.currency({ label: 'Amount (home)', readonly: true }),
    amount_rate: Field.number({ label: 'Rate used', readonly: true }),
  }
  ```
  
  - **Three required pointers.** When `homeAmount` is declared, `field`, `rateDate` and `rateField` must all be given, and none may be empty. There is no default, no injected column and no fixed field name. The document date is never taken from `created_at`. `homeAmount` is refused under `dynamic` and `fixed`.
  - **What the pointers name, refused at parse with a remedy and the object's candidates.** Each refusal is located at `fields.AMOUNT.currencyConfig.homeAmount.POINTER`.
    - `field` must name another `currency` field of the same object in `dynamic` mode (it displays in the home currency, so metadata never names that currency). No other amount may already store into it.
    - `rateDate` must name a `date` or `datetime` field.
    - `rateField` must name a `number` field. Two amounts may share it only when they have the same `currencyField` and `rateDate`.
    - The amount itself must be a stored `currency` field. A `formula` amount is refused.
  - **The home and rate fields are written by the platform only.** They must declare `readonly: true`, the existing mark that drops a client's write of the field, and no `expression`.
  - **Skills:** `objectstack-data/rules/field-types.md` teaches `homeAmount`. Its field names (`amount_home`, `amount_rate`) are examples, not a contract.
  - **Nothing to migrate.** `homeAmount` is new, and no existing config changes meaning.
- fbb8bec: fix(spec): a count roll-up saves without `summaryOperations.field`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: updated here — `skills/objectstack-data/rules/field-types.md` spells `field?` in the `summary` config row, with "(omit for `count`)"; the same file's `sum` example drops its now-duplicate "ignored for count" comment, so the file's size is unchanged.
  
  The description of `summaryOperations.field` always said it is ignored for `count`, yet the schema required it for every function, so a count roll-up with no child field was refused (`422 INVALID_METADATA` at `fields.<name>.summaryOperations.field`, "expected string") and Studio's author had to pick an arbitrary child field to save one. The schema now follows its own description:
  
  - **`count` may omit `field`.** A count counts the matching child rows and reads no field, so `{ object, function: 'count' }` parses and saves as written. A count that carries a `field` is still accepted, and the field is still ignored.
  - **Every other function still needs it.** `sum`, `min`, `max` and `avg` without `field` are refused at `summaryOperations.field`, and the message names the function and the fix: name the child field to aggregate, or use `function: 'count'`.
  - **One rule, read twice.** `summaryFunctionReadsField(fn)` (exported from `@objectstack/spec/data`) is where "does this function read a child field" is written. The schema's refusal reads it, and Studio's roll-up editor reads it: for a count the editor offers no "Child field to aggregate" control, only a note that a count needs none, and saves the roll-up without `field`.
  - **The engine counts it.** The roll-up index carries no source field for such a count (`SummaryDescriptor.sourceField` is now optional), and the recompute and bulk-insert paths count child rows without reading one, as they already did for every count.
  - **Published JSON Schema.** `summaryOperations.field` is no longer in `required`; the "required unless `count`" rule is a refinement the JSON Schema does not state, so `summaryOperations` joins the dropped-refinements ledger at each schema that embeds a field.
  - **Metadata forms.** The `field` sub-row of the roll-up composite (field editor and object quick-add grid) is no longer marked required; its help text, "ignored for count", is unchanged.

### Patch Changes

- 09abc05: docs(skills): the objectui testing guide stops teaching msw and shows a fetch double over the real adapter
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `skills/objectui/guides/testing.md` taught "MSW for API mocking in integration tests" with `import … from 'msw'` and `msw/node`. No package in this stack declares `msw` any more, so a test written from the guide cannot resolve its imports.
  - **Now.** The subsection shows the pattern this repository's own integration tests use: a `vi.fn` passed as the `fetch` of a real `ObjectStackAdapter`, so the adapter and client run and only the wire is faked. It names one real test as the worked example. The guide stays within its token ceiling (3101 of 3101).
- 4df40e2: docs(skills): objectstack-upgrade says a stored row in a ≤16.x shape stops being rewritten at read on 18.3, and teaches the stored pass on 18.2 or earlier first
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** § "Stored rows" said every stored-row rehydration replays the conversion chain including entries retired from the load path, so "a row written under protocol 16 therefore rehydrates in its protocol-17 shape without anybody editing it", and offered `os migrate meta --stored --apply` only as a way to make that durable. § 3.6 called the read-time rehydration "still the guarantee", the report template marked the stored pass optional ("rows rehydrate correctly today"), and eval 4 expected the same answer. On 18.3, which drops every conversion retired at or below 16.x, that advice leaves such a row unconverted for good.
  - **Now.** The section says rehydration replays only the conversions the installed release still carries, that 18.3 drops those retired at or below 16.x, and to run the stored pass on the release being left (18.2 or earlier for such a row) before moving; § 3.6 says the `os migrate meta --stored --json` exit `0` counts only on the release being left, because one that dropped a row's conversions answers `0` without recognising the row; the report template's stored-pass line says it is owed before any release that drops the rows' conversions. Eval 4's expected answer says the same, and new eval 5 asks the 18.1 → 18.3 question directly.
  - `SKILL.md` and `references/examples-upgrade.md` stay under their token ceilings (no ceiling moves). No schema, key, command or behaviour changes.
- 501bfc6: docs(skills): objectstack-data, -automation and -platform teach ownership queues and assignment rules (ADR-0142 phase 2), one eval each
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The `queue` and `assignment_rule` metadata types, the `queues` / `assignmentRules` stack keys, the reserved `queue` column, the claim / release / move verbs, the `queue` sharing recipient and the `queue` approver type shipped in the spec and the docs, but no published skill taught them — `objectstack-platform` listed the two keys without a sentence, and no eval exercised any of it. An agent authoring an app from the skills could route an ownerless record only by hand-rolling it: a per-record picklist, a round-robin counter field, or a hook that picks an owner.
  - **Now.** `objectstack-data` gains *Ownership queues — park a record for a team to claim* (the injected `queue` column, a compiled `defineQueue` example, claim / release / move in one sentence each) and `rules/security.md` the `queue` sharing recipient and the `current_user.queues` placeholder; `objectstack-automation` gains *Assignment rules — route a new record to a queue or a person* (a compiled `defineAssignmentRule` example with `criteria`, `assignTo: { type: 'queue' }`, `strategy` and `load`, and the `queue` approver pointer); `objectstack-platform` says what `queues` and `assignmentRules` are and that both need `sharing` in `requires`. One eval per skill asserts the declared shape and refuses the hand-rolled alternatives.
  - Every file stays at or under its token ceiling: the new text is paid for by folding sentences the same skill's `rules/**` and `references/**` already hold, and by tightening existing eval model answers. No ceiling moves, no frontmatter changes, no schema, key or behaviour changes.
- f986702: docs(skills): objectstack-automation says a `runAs: 'system'` flow is refused identity-assignment writes, and names the remedy
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The `runAs: 'system'` guidance called system context the trusted-writer channel and never said that a system flow's insert, update, delete, transfer, restore or purge of `sys_user_position`, `sys_user_permission_set`, `sys_invitation` or `sys_member` is refused with `PERMISSION_DENIED`. An agent following the skill wrote a system flow to grant a permission set and met the refusal at run time.
  - **Now.** A paragraph beside "Elevate the write, not the flow" states the refusal, says a dedicated system subflow does not lift it, and gives the remedy the refusal prescribes: grant positions and permission sets from a flow whose `runAs` is `'user'`, judged by the delegated-administration gate as the user it acts for; change invitations and memberships through the organization endpoints. Eval 11 in `evals/flows-triggers-approvals.json` checks that an answer routes such a grant through a `runAs: 'user'` flow.
  - No schema, key or behaviour changes.
- a76f811: fix(skills): objectstack-automation eval fixtures 5, 7 and 8 agree with their own assertions
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** Three ideal answers in `evals/flows-triggers-approvals.json` failed the assertions that grade them: eval 5 spelled the negated error-label string inside its answer, eval 7 never spelled the `type: 'position'` approver it requires and spelled the negated positions check, eval 8 never spelled the `type: 'screen'` flow kind it requires. Graded against those assertions, a correct answer scored wrong.
  - **Now.** The three ideal answers say each negation in words, eval 7 names `approvers: [{ type: 'position', value: 'finance_manager' }]`, and eval 8 opens with the flow kind. No fixture added or removed; the assertions and the skill's teaching are unchanged.
  - No schema, key or behaviour changes.
- b1b153a: docs(skills): objectstack-ui gains an eval for a report's `dateRange` and `exportOptions`
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The skill taught a report's `dateRange` in `rules/dashboards.md`, but no eval checked that an agent authoring a report reaches for `dateRange` on a `type: 'date'` dataset dimension and for `exportOptions` with `csv` / `xlsx`. An agent could hand-roll a `runtimeFilter` window on the date column, invent a report permission key for export, declare a second preset table, or place either key on a `joined` container, and nothing scored that wrong.
  - **Now.** A third eval file, `evals/report-period-export.json`, carries one report-authoring prompt whose assertions require `dateRange: { dimension, defaultRange }` and `exportOptions` with `'csv'` / `'xlsx'`, name the existing permission-set `allowExport` as the only export gate, and refuse a `joined` container, a `close_date` filter window, a `presets:` table and an invented permission key. `evals/README.md` lists the file.
  - No schema, key or behaviour changes.
- e269d3b: docs(skills): objectstack-automation says a paused screen's Next / Submit and step count are engine-served, never authored
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The `screen` node row described the fields an author declares and said nothing about the primary button or the step counter. An agent writing a wizard from the skill could hand-roll a "Submit" label or a "Step 2 of 4" into `fields`, or try to author `progress` on the screen node, and the skill did not say that the runtime answers both from the flow graph.
  - **Now.** The `screen` node row says that Next / Submit and "Step N of M" are not authored: when a screen pauses the engine reads the graph and serves `progress` (`nextScreen: 'none' | 'possible' | 'certain'`; `step` / `stepCount` only when every path agrees), and the runner labels the button and draws the counter from that alone. A `decision`, a `fault` edge, a loop back, a non-screen pause (`approval`, `wait`) or a `subflow` after a screen answers `possible`, which shows "Next" with no count. A `progress` key in the node `config` is refused; a hand-rolled label or counter in `fields` is wrong.
  - No schema, key or behaviour changes. No eval prompt: `evals/flows-triggers-approvals.json` sits at token-ratchet headroom 0.
- 4b8f8cd: docs(skills): the i18n skill's group table names `fields.{field}.inlineTitle` and `reports.{report}.blocks.{block}.{label,description}`
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-i18n/SKILL.md` did not name two keys the 18.2 translation bundle already accepts and the runtime already serves, so an AI author writing a bundle from the skill left a master-detail field's inline child-grid heading and a joined report's block headings in the authoring language. The `fields.{field_name}` row now names `inlineTitle` (addressed on the child object that owns the field; untranslated it keeps its authored text, with no fallback to the child's plural label), the `reports` sentence names `reports.{report}.blocks.{block_name}.{label,description}` (keyed by the block's required `name`), and one example row each, spelled as the shipped `app-crm` and `app-showcase` bundles spell them, follows the group table. The eval file gains one prompt covering both keys.
- 40264be: docs(skills): objectstack-formula evals check that a record name built from a select field reaches for `label(record.kind)`, and that a predicate never calls `label()`
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `skills/objectstack-formula/SKILL.md` teaches `label(record.f)`, but no eval in `evals/cel-predicates-formulas.json` exercised it: an agent authoring a record name from a select field could hand-roll a ternary over the stored value with hard-coded English or Chinese strings, and nothing caught it; nor did anything catch `label()` written into a validation rule, where it faults and aborts every write.
  - **Now.** Eval 6 asks for a `contract_version` name built from its `kind` select and expects `label(record.kind)` in an `F` formula, refusing a `== 'clean' ?` ternary. Eval 7 asks for a validation rule and a `visibleWhen` on the same object and refuses `label(` in either, expecting predicates over the stored value. Four sentences in evals 1, 2, 3 and 5 that restated their own `must_not_contain` assertions are gone; every fact and assertion stays.
  - No schema, key or behaviour changes.
- d7dd47a: docs(skills): the objectstack-platform skill teaches the `demoStaff` `manager` key — another entry's email, written as `manager_id` by the development boot (#26764)
  
  Clause-②: no
  Metadata-protocol: none
  
  The Demo accounts section of `objectstack-platform/SKILL.md` now names a line manager in its `demoStaff` example and says how the key behaves: `manager` is another entry's `email`; `os dev` writes `sys_user.manager_id` itself once every demo account exists and keeps a manager someone set by hand, so no seed hook writes it; a display name, an address no entry has, the entry itself or a loop is refused at load. One eval case in `evals/config-plugins-ops.json` expects the key and forbids a seed writing `manager_id`. Three restatements elsewhere in the skill were cut against the addition, each rule keeping its other home in the file; the remainder raises the file's token ceiling by the measurement.
- 4889e22: docs(skills): the objectstack-ui report example declares its download in `exportOptions` under the base object's `allowExport`
  
  Clause-②: no
  Metadata-protocol: none
  
  `rules/dashboards.md` 〈Report Configuration〉 taught a report's `dateRange` and not its `exportOptions`: the example now declares `exportOptions: { formats: ['csv', 'xlsx'] }` (optional `includeHeaders` / `fileNamePrefix`) and the note says who may download is the base object's permission-set `allowExport` and that a `joined` report takes neither key, paid for by folding the `dateGranularity` and `drilldown` restatements that the same file already teaches under Server-side date bucketing and Drilldown.
- e6e0faa: docs(skills): the actions rule, its eval and the i18n skill teach an action's `disabledReason`
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `ActionSchema.disabledReason` (the display-only sentence a greyed action shows beside its `disabled` predicate) was on the protocol, but no published skill named it. An agent authoring an action from the skill left the console's default "Not available for this record" in place, or wrote the reason into `description`.
  - **Now.** `objectstack-ui/rules/actions.md` has one bullet beside `disabled`: an I18nLabel, display-only, never a predicate or a gate; omitted keeps the console's default, a blank one is refused, and `disabledMessage` / `disabledTooltip` / `disabledHint` / `disabledText` are refused naming the key; the ReassignLead example carries it beside `disabled`. Eval 9 in `evals/views-apps-actions-pages.json` expects `disabledReason` beside a `disabled` predicate and forbids the reason in `description`; cases 5 and 8 are reworded so neither spells its own `must_not_contain` string. The `objectstack-i18n` group table lists `disabledReason` under `_actions.{action_name}` (and so under `globalActions.{action_name}`) beside `confirmText` / `successMessage`.
  - No schema, key or behaviour changes.
- 1bd7574: docs(skills): objectstack-formula eval case 4's reference answer names the refused date forms without spelling its own `must_not_contain` strings
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** Case 4 of `skills/objectstack-formula/evals/cel-predicates-formulas.json` refuses `new Date(` and `today() + ` in an answer, yet its own `expected_output` spelled both (`` `new Date()` `` and `` `today() + 45` ``), so a reference-grade answer was graded wrong.
  - **Now.** The reference answer says "never a JS `Date` / `Date.now()`" and "never date arithmetic on `today()` (it faults)", as case 7 names "the `label` macro". Every assertion and every fact stays: the CEL envelope seed, the determinism gate, `daysBetween(today(), record.close_date)`, the `{}` duration trap. A per-case cross-check (no `must_not_contain` string inside its own `expected_output`, every `must_contain` string present) reports 0 failures over all 7 cases; the file keeps its byte size, so its token-ratchet row does not move.
  - No schema, key or behaviour changes.
- 857cd3c: docs(skills): objectstack-i18n teaches the `books` translation group, with an eval for a two-language doc book
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The top-level group list in `skills/objectstack-i18n/SKILL.md` named fourteen of the bundle's fifteen groups and left out `books`, the group the spec added so a doc book's title and section titles follow the reader's locale. An agent writing a zh-CN bundle from the skill left the docs sidebar in one language or invented a key under `pages`.
  - **Now.** The list names `books` with its three keys — `books.{book}.label` / `.description` by `Book.name` and `books.{book}.groups.{group_key}.label` by each group's stable `key` — says the pages themselves localize through `doc.translations` and that a book's inline `translations` map stays retired; `os i18n extract --no-objects-only` seeds the group like every other. Eval 9 in `evals/bundles-locales-coverage.json` checks that an answer for a two-language manual spells the book label and a group label by key and never a `pages.*` key. Five eval sentences that restated a rule the skill already teaches were cut to pay for it.
  - No schema, key or behaviour changes.
- 5fe0b96: docs(skills): an objectstack-data eval asks for a hook's `refusals` catalogue instead of a sentence thrown from the body
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `references/data-hooks.md` teaches a hook's declared `refusals` catalogue (the body throws `{ code }`, the message is translated under `hooks.HOOK.refusals.CODE.message`), but no eval in `evals/hooks-security-seeds-datasources.json` exercised it: an agent asked for a refusal in a multi-language app could still write an English sentence into `throw new Error(...)`, which reaches zh-CN users untranslated, and nothing scored that wrong.
  - **Now.** Eval 7 asks for an `order` save refused over the account's credit limit in an app serving English and Chinese users, and expects `refusals: { CREDIT_LIMIT: { message } }` on the hook, a `language: 'js'` body that throws `{ code: 'CREDIT_LIMIT' }`, and the zh-CN sentence under the bundle's `hooks: { HOOK: { refusals: { CREDIT_LIMIT: { message } } } }`; it refuses a sentence on the throw (`new Error('`) and a `handler:` (a catalogue without a `js` body is refused at save). Five sentences in evals 1–5 that restated their own `must_not_contain` assertions are gone; every fact and assertion stays.
  - No schema, key or behaviour changes.
- f6e1db1: docs(skills): objectstack-formula gains an eval for a mail amount shown in each record's own currency (`currency:@path`)
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The skill taught `{{ amount | currency:@currency_code }}` for a mail template that shows each record's amount in that record's own currency, but no eval checked that an AI author reaches for it. An author could write a bare path after the colon (refused at authoring), hard-code one currency code for every record, or leave the argument out (the organization's default currency for every record), and nothing scored that wrong.
  - **Now.** Case 8 of `evals/cel-predicates-formulas.json` asks for an `email_template` that mails one overdue notice per contract with the amount in that contract's own currency. Its reference answer names the marked form, that only a mail template may read the code from the send's data, that the stored code is three capitals exactly as stored, and that a declared `variables` list must name the path or a root above it; the assertions require `currency:@` and refuse the bare path, a hard-coded code and the no-argument form. Six reference answers of existing cases are shortened where they restated a point they already make, with every assertion and fact kept.
  - No schema, key or behaviour changes.
- f7188b5: Clause-②: no
  Metadata-protocol: none
  
  objectui: the guides teach only what ships. `guides/project-setup.md`'s sample
  `package.json` no longer installs `@object-ui/plugin-ai` (retired; `18.2.0` was its
  last release), the AI row of `guides/page-builder.md`'s plugin catalog lists
  `plugin-chatbot` alone, and the README's package snapshot drops `plugin-ai` from the
  plugin list (18, not 19) and `vscode-extension` from the tooling line (the extension
  left the workspace). `evals/project-setup.json` case 1 (the full Vite + React setup)
  now fails an answer that installs the retired package.
- efb1620: docs(skills): objectstack-ui teaches the record page as the Console ships it, in one ordered rules file from the object's declarations to the reader's own choices
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `SKILL.md` described a record page with Details / Related / Timeline tabs and a shared Related tab for side cards, `rules/pages.md` and `rules/navigation.md` each carried a sentence of it, nothing taught `relatedListFilter`, the inherited row order, the six slots, `isDefault` or which record-page choices are the reader's, and an agent asked to "put the tasks first on the lead page" reached for a full page.
  - **Now.** `rules/record-page.md` says, in order: the object's declarations (`nameField`, `highlightFields`, `stageField`, `fieldGroups`, `relatedLists`, `editMode`) produce the page and the surface's width lays it out (two columns from 760 px, three field columns from 1120 px, a tab row that enlarges one panel); the relationship flags shape the related column (`relatedList`, `relatedListTitle`, `relatedListColumns`, `relatedListFilter`, rows in the child's default list-view sort); a `slotted` page overrides one of six slots and has no `tabs` slot; `kind: 'full'` is the escape hatch; a record opens in the drawer unless the object's list view declares `navigation: { mode: 'page' }` (`modal` / `split` / `popover` are refused); and the reader's Open-records choice, ⊟ right column, panel order and pane width are never metadata. `SKILL.md`, `rules/pages.md` and `rules/navigation.md` keep one pointer each, and `evals/record-page.json` grades the lead-page task as `relatedList: 'primary'` and the full-page ask as the list view's declaration.
  - The package's hand-authored markdown grows by 39 lines against a budget of 40, paid with the tab sentences the record-page retirements made false; the docs' "How a list opens a record" names the live modes and the reader's choices. No schema, key or behaviour changes.
- 7587fd4: docs(ui): package homepages and README links point at objectstack.ai/docs; objectui.org is retired
  
  Clause-②: no
  Metadata-protocol: none
  
  The ObjectUI documentation site at objectui.org is retired. Its pages now live in the ObjectStack docs, mostly under [User Interface](https://objectstack.ai/docs/frontend). Every `@object-ui/*` package's `homepage` and README links now go to the matching page there, and the old objectui.org addresses answer with a permanent redirect to the same page. The `description` fields spell the product name "ObjectUI". The `@objectstack/skills` bundle's ObjectUI skill links to the same pages. Nothing else changes in what these packages ship.
- a33fce2: feat(spec,plugin-form)!: `ObjectForm` lays a form out and no longer picks its container; the `object-form` block drops `formType: 'split'` and `SplitForm` retires, while the block keeps opening `drawer` and `modal` forms itself
  
  Clause-②: no (narrowing)
  
  Metadata-protocol: narrowed (the `object-form` block's `formType` refuses `split`; its `splitDirection`, `splitSize`, `splitResizable` and `sections[].pane`, the `object-master-detail-form` block's `sections[].pane`, and `FormViewSchema.splitDirection`, are tombstones)
  
  <!-- adr-0087: not-required (already-registered form-view-presentation-types-removed, ui-form-view-type-layout-only) 18.3.0 is unreleased, so this change widens those two entries in place: the conversion now strips splitDirection and reaches object-form page blocks, four new RETIRED_KEYS_BY_MAJOR rows record the tombstoned keys, and the D3 entry names the block -->
  
  **BREAKING** accept-set narrowing on the `object-form` page block and the form view (`@objectstack/spec`), and a removed export (`@object-ui/plugin-form`). ADR-0050, the renderer half of #27155.
  
  The model: a form's `formType` says how it lays out its sections. Where it opens is the caller's. On the `object-form` block the caller is the block itself, so `drawer` and `modal` stay there as the two containers the block opens; `split` drew two panes and had no other reader, so it leaves with its renderer.
  
  - **FROM → TO (block).** `formType: 'split'` → `formType: 'tabbed'` (one tab per section) or delete the value for `simple`; delete each section's `pane` and the block's `splitDirection` / `splitSize` / `splitResizable`. To edit child records beside the parent, use an `object-master-detail-form` block. `formType: 'drawer'` and `formType: 'modal'` are unchanged. The `object-master-detail-form` block's parent `sections` share the shape, so delete each section's `pane` there too.
  - **FROM → TO (form view).** `splitDirection` on a form view → delete it. It joins `splitSize` and `splitResizable`, which left in the same release.
  - **The one-line fix.** Delete the retired value and keys. `os migrate meta --from 17` lists the edits for existing sources, and `--write` applies them. A stored page or view row is converted when it is read (the `form-view-presentation-types-removed` conversion now reaches `object-form` page blocks, the section `pane` of `object-master-detail-form` blocks, and `splitDirection` too), so a block saved with `split` keeps loading as a `simple` form.
  - **What the parse says.** `formType: 'split'` is refused by name with its prescription ("'split' was removed from the `object-form` `formType` enum in @objectstack/spec 18.3.0 (ADR-0050) — …"); each tombstoned key is refused on every `formType`. TypeScript rejects each at the authoring site.
  - **`@object-ui/plugin-form`.** `ObjectForm` renders the `simple`, `tabbed` and `wizard` layouts only; a `formType` of `drawer` or `modal` on a node handed straight to `<ObjectForm>` now renders the inline form, and the host opens its own drawer or dialog around it (the console's New and Edit dialogs already mount `ModalForm` themselves). The registered `object-form` block routes `drawer` and `modal` through the new internal `ObjectFormContainer`, which hands the node to `DrawerForm` or `ModalForm` as before. `SplitForm`, `SplitFormProps` and `SplitFormSchema` are no longer exported, and the block no longer publishes the `splitDirection`, `splitSize` and `splitResizable` inputs. FROM `import { SplitForm } from '@object-ui/plugin-form'` → TO a `TabbedForm`, or the `form` renderer's `fieldPanes` for a host that composes panes itself.
  - **`@object-ui/types`.** `ObjectFormSchema.formType` is `'simple' | 'tabbed' | 'wizard' | 'drawer' | 'modal'`, and its `splitDirection` / `splitSize` / `splitResizable` are the spec's tombstones by reference; the section `pane` member is gone.
  - **Console.** Studio's page-block inspector no longer offers `Split` for an `object-form` (its `engine.inspector.pageBlock.option.formType.split` string is removed from `@object-ui/i18n`), the record page passes no split keys, and a view whose `type` is not one of the three form layouts is no longer taken for a form (`@object-ui/console`).
  - **Supersedes one line of the form view `type` entry (#27155).** That entry says `splitDirection` stays declared; in this release it leaves too.
  - **Unchanged.** `drawerSide`, `drawerWidth`, `modalSize` and `modalCloseButton` keep their readers: the block's drawer and modal containers. The enforce-or-remove question for `drawerSide` / `drawerWidth` on form views stays on #27153.
- 1e45a4e: docs(skills): the dashboards guide says how a record-currency amount behaves in a dataset measure; the code field's name is a convention
  
  Clause-②: no
  Metadata-protocol: none
  
  ⛔ Not released alone: this ships in the same release as the `currencyMode: 'record'` mode, its refusals and its per-row display (ADR-0144 D9, release R1).
  
  - **`objectstack-ui/rules/dashboards.md`**: a measure over a `currencyMode: 'record'` amount refuses a measure `currency` and an ungrouped `sum` / `avg` / `min` / `max`. Grouped by the amount's code field, its result column carries `currencyField`, which names the per-row code column, and a `count` column never does.
  - **`objectstack-data/rules/field-types.md`**: a record-mode amount's code field is named `currency_code` by convention, not by contract; any `text` field with `valueDomain: 'iso_4217_currency'` that `currencyField` names will do.
- b4eecd5: docs(skills/objectstack-ui): `pages.md` 〈Inline metadata views〉 states the embed scope `os build` enforces — this package or a package of the same artifact it declares in `manifest.dependencies`
  
  Clause-②: no
  Metadata-protocol: none
  
  The build-lint sentence said a `metadata` fence's referenced object-rule / flow / permission set "must exist in this package". `docs/metadata-embed-ref` judges an embed against the package that ships the doc plus the packages of the same artifact that it declares in `manifest.dependencies` (direct only; one-way), so the rule the skill teaches now matches: an embed may name such a declared package's item, and anything else fails the build. No platform behaviour changes.
- 0dd93f2: Clause-②: no
  Metadata-protocol: none
  
  objectstack-automation: integrations are declared, not coded. The `connector_action`
  node row no longer calls a connector "pre-built"; a new SKILL.md section states the
  declarative-connector-first rule (a vendor system over HTTP is a `connectors:` entry
  with `provider: 'openapi' | 'mcp' | 'rest'`, a packaged spec and `auth.credentialRef`,
  dispatched by `connector_action`; a vendor callback is an `api` flow), the five cases
  that justify platform code, and that a document the loader cannot take yet is a gap to
  name — never a reason to write a plugin. `references/integration-recipes.md` carries one
  recipe per archetype with the author / administrator credential hand-off and today's
  limits (`connectorConfig.input` is sent as written; no `oauth2`; no vendor-signed
  callbacks). `evals/integrations-declared.json` adds the DocuSign, Stripe-read and
  vendor-without-spec cases; the DocuSign case fails any answer that proposes a plugin.
- c2716f8: docs(skills): the objectui action-block rule teaches `variant: 'danger'` for a destructive action and that `destructive` is the Button primitive's word, refused on an action block
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `rules/protocol.md` taught `action:button` without its `variant`. An agent that wanted a red delete button had only the Button primitive's `destructive` to copy from the React examples, and `variant: 'destructive'` on an action block is refused at save with the rename to `danger`.
  - **Now.** The "Actions Are Node Types" rule carries one line: `"variant": "danger"` draws the action block red and asks its `confirmText` question through the destructive confirm button; `destructive` stays the Button primitive's word (`variant="destructive"` in React) and is refused on an action block. Paid in the same file: a provenance sentence about the retired `dataSource` measurement route and a sentence restating the `props` envelope rule, both stated elsewhere in the file, are gone.
  - **Eval.** `evals/page-builder.json` gains a case that asks for a destructive delete action: it must spell `action:button`, `"variant": "danger"` and `confirmText`, and fails on `"variant": "destructive"`. The three existing cases are tightened with every assertion kept, and the file's ratchet ceiling moves 560 → 684 tokens, the measured remainder (ruling 2026-10-27, 「A:先削重复,余额按实测提高」).
  - No schema, key or behaviour changes.
- 96d12ec: docs(skills): the `os package publish` row of objectstack-platform's operations reference points app authors at the Marketplace handbook
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The platform skill's operations reference described `os package publish` as an upload to the cloud catalog and nothing more. An agent authoring an app from the skills never found the page that says what a listing is made of (`objectstack.manifest.json`, the README), what review checks, and what the customer's administrator goes through after installing.
  - **Now.** That row names the listing file, the README, review and the administrator's screens, and links `https://objectstack.ai/docs/deployment/marketplace-handbook`.
  - Paid for under the skills token ratchet by deleting the cloud-connection note's tail (the `LocalManifestSource` ledger and runtime-identity bind v2), plugin internals an app author never acts on. The file stays under its ceiling; no ceiling moves, no frontmatter, schema, key or behaviour changes.
- dbf576b: feat(spec): an inline `object-metric` tile declares `polarity`, so a lower-is-better KPI draws a rise red
  
  Clause-②: yes (widening)
  Metadata-protocol: added (object-metric polarity)
  
  A dataset measure has declared `polarity` since the dataset-bound KPI tile learned to colour its delta by it, but a page-level `object-metric` tile aggregates a field, not a dataset measure, so it had nothing to attach to and coloured its trend badge by direction alone: an average turnaround that rose 23% was drawn green.
  
  - **Spec.** `ObjectMetricPropsSchema` (`ComponentPropsMap['object-metric']`) declares an optional top-level `polarity`, the dataset measure's own `DatasetMeasurePolarity` by reference: `higher`, `lower` or `neutral`. Any other value is refused at the key. `betterWhen`, `goodDirection` and `trendDirection` are pointed at `polarity`; a top-level `direction` is answered with both keys it could mean (`trend.direction` for the static badge's arrow, `polarity` for good news); `higherIsBetter` / `lowerIsBetter` get the three values.
  - **Renderer.** `ObjectMetricWidget` forwards `polarity` to `MetricWidget`, which colours the badge it draws, the `compareTo`-derived one or the static `trend`, by the same rule the dataset-bound tile uses (`deltaToneClass`, now one shared helper): `lower` draws a rise red and a fall green, `neutral` draws it muted. The arrow always shows which way the number moved. The `object-metric` registration publishes the input.
  - **Undeclared keeps today's colours exactly**: a rise green, a fall red. Nothing infers a polarity from the aggregated field's name.
  - **Skills.** `objectstack-ui` `rules/dashboards.md` says an inline `object-metric` declares its own `polarity`.
  
  Nothing to do for existing tiles. To use it, add `polarity: 'lower'` to an `object-metric` node whose number is better when it falls.
- 3a09125: docs(skills): objectstack-ui and objectstack-data teach a primary related list as a body table in the Details tab, and the relatedLists refusal with its package boundary
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** Both skills said a `relatedList: 'primary'` child gets its own tab on the record page, `objectstack-ui` described one tab per primary list plus a shared Related tab and an app-level `relatedLayout` override, and `objectstack-data` said a `relatedLists` name matching no inbound FK is refused, with no boundary.
  - **Now.** A primary list is a full-width body table in the details column after the first field section (inside the Details tab, no tab of its own); every other list is a side card in the shared Related tab; field changes join the Timeline tab under its Changes filter. A `relatedLists` child in the stack with no inbound FK is refused everywhere; one that exists nowhere is refused by `os validate` / `os build` and by a metadata write naming no package, while a write into a package stores it and the page places nothing. No ceiling moves; no schema, key or behaviour changes.
- 4fa4f2c: docs(spec,skills): an `object-metric` tile's `polarity` is declared against the aggregate before `invert`, and `pages.md` points at it
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The `polarity` description said the badge arrow shows which way the number moved. Under `invert: true` the tile shows `1 - value`, so there are two numbers, and the text did not say which one the arrow and `polarity` read. The `objectstack-ui` skill's `rules/pages.md` taught the inline `object-metric` without naming `compareTo` or `polarity`.
  - **Now.** The `polarity` description (and the reference page generated from it) says the badge and `polarity` read the aggregated value before `invert`, so `polarity` is declared against the raw value: an error rate shown as uptime is `lower`. The `object-metric` row in `rules/pages.md` names `polarity` and links to the `compareTo` section of `rules/dashboards.md`. The pointer is paid for by deleting three restatements in the same file; the file stays at its token count and no ceiling moves.
  - **Unchanged.** No schema, accepted value, default or renderer behaviour moves.
- 6892888: fix(skills): four objectstack-platform eval cases agree with their own `must_not_contain` assertions
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** In `skills/objectstack-platform/evals/config-plugins-ops.json`, four cases refused a string their own `expected_output` spelled: eval 1 `tableName`, eval 2 `data:beforeInsert` and `onInstall`, eval 4 `@objectstack/adapter-`, eval 7 `role:` and `admin_full_access`. Graded against those assertions, the reference answer itself scored wrong, so the eval could not tell a good configuration, plugin or operations answer from a bad one.
  - **Now.** Judged per case from the skill text. Eval 1 narrows its assertion to the key spelling `tableName:` (the skill's own warning, "never set `tableName`", names the bare word; the wrong form is the key beside `workflows:` / `approvals:`). Eval 2 says "a `data:*` kernel hook registers and never fires" and "no install / enable / disable hooks" instead of spelling the phantom hook and method. Eval 4 says "no `adapter-*` packages exist". Eval 7 names the refused alias as `role` (the key spelling `role:` stays refused) and says "no platform set" (the skill's term for a set such as the refused platform-admin one). No assertion is deleted, no case added or removed; the file shrinks by 13 tokens under its unchanged ceiling.
  - No schema, key or behaviour changes.
- 72b08ee: docs(skills): hand-written inventory counts are deleted; the names and the source of truth stay
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `objectstack-data` counted its field types ("49") in SKILL.md and in `rules/field-types.md`, and its lifecycle events ("8") in SKILL.md and `references/data-hooks.md`; `objectstack-automation` counted its built-in node types ("20"); `objectui/README.md` counted its plugins ("18"); `objectui/guides/schema-expressions.md` counted the formula registry ("30 functions"); `objectstack-query` counted the aggregate functions ("six"). No gate reads any of those numbers against the tree, so each one goes wrong the moment the inventory moves, and a wrong count misleads the reader more than no count.
  - **Now.** The numbers are gone; every enumeration that taught something (the node-type tables, the plugin names, the function table, the aggregate names) stays, and each page still points at the file or schema that is the source of truth. Deletion only: every touched file shrinks under its unchanged token ceiling.
  - The same deletion in shipped READMEs and one shipped source comment: `@objectstack/spec` (a `//` comment in `src/kernel/metadata-plugin.zod.ts`, which ships), `@objectstack/metadata` (README), and the `@object-ui/*` READMEs of i18n, plugin-grid, components, fields, types, plugin-form and console. No schema, key or behaviour changes.
- 9122271: docs(skills): objectui teaches CEL for a bare-string predicate, with a FROM → TO list for the JavaScript spellings
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `skills/objectui` taught bare predicates in the legacy JavaScript grammar: `"hidden": "data.status === 'draft'"` in `rules/protocol.md`, `data.status === 'active'` and `data.status !== 'active'` in `guides/schema-expressions.md`, and an operator list (`===`, `!==`, `.includes()`, `.length`) that read as condition syntax. Since #27584 the console reads a bare string in a predicate key as CEL, as the spec defines it and the server reads it, so an agent following the skill wrote a gate that faulted and hid the node.
  - **Now.** Every bare-predicate example is CEL. The guide says a bare condition string is CEL on `@objectstack/formula` and that the operator list is the `${…}` template grammar only, and it gives a FROM → TO list measured on the console's evaluator: `===` / `!==` → `==` / `!=`; `list.includes(x)` → `x in list`, `s.includes('x')` → `s.contains('x')`; `list.length` → `size(list)`; a `data.*` key the scope may lack → `has(data.x) && …`, because CEL faults on a missing key. The row-predicate bullet says only a `${…}` condition still reads on the legacy engine. Eval 2 in `evals/schema-expressions.json` hands over a JS-syntax predicate and expects the CEL rewrite.
  - No schema, key or behaviour changes.
- d4064cc: docs(skills): objectstack-ui and objectui teach the report-index navigation item beside the named report
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The skills taught only the named report item, `{ type: 'report', reportName }`. Since PR #27566 a `type: 'report'` item with no `reportName` opens the app's report index (`/reports`), and the console no longer adds an index entry on its own, so an agent following the skills shipped an app with no report index entry.
  - **Now.** The `objectstack-ui` navigation item table marks `reportName` optional and says what omitting it opens; `rules/navigation.md` shows the index entry beside the named one and says the console adds none itself; the `objectui` app-composition route table lists `{type:'report'}` → `/reports`. A new eval case (10 in `evals/views-apps-actions-pages.json`) asks for an app's report index entry and expects `{ type: 'report' }` with no `reportName`.
  - No schema, key or behaviour changes.
- 61c3fdd: docs(skills): objectstack-data teaches that a `secret` / `password` column is queried only for presence, with one eval
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The engine refuses a credential column (`type: 'secret'` / `type: 'password'`) as a filter key, a sort key, a group-by or min/max key and an import `matchFields` key with `400 INVALID_FIELD`, and its search scan never reads one. `objectstack-data`'s `rules/security.md` taught the credential types but said nothing about querying them, so an agent following it could still write a view filter, sort, report or import mapping that the runtime refuses.
  - **Now.** `rules/security.md` states the rule next to the `secret` example: the only condition allowed on a credential column asks whether it has a value (`null`, `$null`, `$exists`, `$empty`); everything else is refused; search never scans it, so it does not belong in `searchableFields`. One eval asks for a list view filtered on a `secret` field and expects the redirect to the view's `is_not_null` rule.
  - The new text in `rules/security.md` is paid for by folding sentences the package already holds elsewhere (the `secret` type's purpose and encryption in `rules/field-types.md`, the queue parking rule in `SKILL.md`), and the remaining balance on it and on the eval file is raised by measurement, at zero headroom. The example shows the has-a-value check in both spellings: `where` / hook `query.filter`, and a list view's `filter` rule (`operator: 'is_not_null'`). No schema, key or runtime behaviour changes.
- 9b85162: docs(skills): the objectui data-integration guide stops teaching the MSW plugin removed in 12.0
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `skills/objectui/guides/data-integration.md` taught a frontend-first setup built on the MSW plugin package, removed in 12.0 (its last npm release is 11.0.0, so the install still succeeds and pulls an 11.x plugin into the current stack), and eval 2 of `evals/data-integration.json` rewarded that answer.
  - **Now.** The section "Frontend-first development" names the two supported paths: a static scope with no backend, or the real server run locally with `os dev` behind a Vite `/api` proxy. It states that `os dev` persists to SQLite, that `--fresh` gives a throwaway database, and that the retired in-memory driver is refused. Eval 2 grades `os dev`, `proxy` and `objectstack.config`, and refuses the MSW setup. Net -35 lines in the guide.
  - **Console.** `VITE_USE_MOCK_SERVER`, which no source reads, leaves `.env.development`, `.env.production` and the Vercel build command. The `mockServiceWorker.js` rewrite exclusion and the `vendor-msw` chunk row in `docs/deployment.md` go too. No runtime behaviour changes.
- 8ebdd28: fix(data-objectstack): `ObjectStackAdapter` reaches discovery from a `baseUrl` that ends in `/api/vN`, and the objectui skill teaches the server origin
  
  Clause-②: no
  Metadata-protocol: none
  
  `new ObjectStackAdapter({ baseUrl: '/api/v1' })` — the form the published `objectui` skill taught — asked for `/api/v1/api/v1/discovery`, so `connect()` failed and every read and write that awaits it failed with it. The adapter's own search, data, export and meta reads already dropped a trailing `/api/vN`; discovery and the wrapped `ObjectStackClient` did not.
  
  - The adapter now reads `baseUrl` as the server origin once, where it and its client are built: a trailing slash and a trailing `/api/vN` are dropped, so `''`, `http://host:3000`, `/api/v1` and `http://host:3000/api/v1` all reach `/api/v1/discovery` and the same `/api/v1/...` routes, through the client and through the adapter's raw reads alike. The five per-call suffix checks are gone; nothing else about the URLs changes.
  - `skills/objectui` (`guides/data-integration.md`, `guides/auth-permissions.md`) and the package README teach the origin form the console passes (`''` behind a same-origin proxy, or the server origin), and the data-integration eval refuses an answer that writes `baseUrl: '/api/v1'`.
- e9caebe: docs(skills): objectstack-data teaches `external.connector`, the datasource credential channel that borrows a declared connector instance's credential, beside `credentialsRef`
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** A datasource can name a declared connector instance in `external.connector` and borrow that instance's credential (ADR-0015 amendment D7), so one credential serves the connector's flow actions and an API-backed datasource's records. `objectstack-data`'s `rules/datasources.md` taught only `credentialsRef`, so an agent following it bound a second copy of a vendor credential the stack already held, and had no way to know the key exists or where it is refused.
  - **Now.** The rule's credentials section names the two channels and that exactly one is written: `credentialsRef`, a secret-store handle resolved at connect; or `connector`, for a datasource on a plugin driver such as `@objectstack/driver-odata`, naming a `connectors` instance with a `provider` and an `auth` other than `none`, shown as `schemaMode: 'external', external: { connector: 'erp_api' }`. It says where `connector` is refused (beside `credentialsRef`, on a built-in driver, on a `managed` datasource, and naming an undeclared instance, at `defineStack` or else at connect), that a disabled instance or a stack with no automation service leaves the datasource unconnected with the reason, and that a connector credential not set yet answers `503` per request instead of failing the connect.
  - The new text is paid for inside the same file: the `field.columnName` history clause, the auto-connect lead-in and the escape-hatch note are shortened, and phrases that restated their neighbours (the `columnMap` direction the example already shows, the mapping-routing tail, the write-gate tail) are dropped. The file stays under its token ceiling, which does not move. No schema, key or runtime behaviour changes.
- 99fa527: docs(skills): the automation skill teaches `connector_action`'s `connectorConfig.input` as an evaluated value slot, and the `openapi` provider's `providerConfig.include`
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`connectorConfig.input` is a value-slot map**, like `subflow` `input`: a top-level CEL envelope is evaluated in the run's scope, so a per-record payload (`{ dialect: 'cel', source: 'record.stripe_id' }`) is a declarative dispatch now. Any other value is sent as written; a `{…}` or `{{ }}` in it is literal text. The skill says plainly that `os validate` does not judge this slot yet, so a malformed envelope fails the step at run time.
  - **`providerConfig.include` exists on the `openapi` provider**, with the `mcp` provider's allowlist meaning: absent exposes every operation, and a non-array or an unknown entry is a fatal configuration fault. Trimming the document is still taught, as the way to keep the package small, not as the only allowlist.
  - The `integrations-declared` eval's first case follows: it no longer grades either stale limit.
- 21b2a10: docs(skills): a dataset measure's `currency` no longer "always wins" over a `fixed` field; the skills teach the two `fixed` refusals
  
  Clause-②: no
  Metadata-protocol: none
  
  - `objectstack-data` `rules/field-types.md` (Currency resolution) and `objectstack-ui` `rules/dashboards.md` (the dataset currency comment) taught that a measure's own `currency` wins under `fixed`. Dataset compile now refuses, with `DATASET_INVALID` / 400, a measure `currency` that differs from its field's `fixed` code (delete it; restating the code is accepted) and a derived measure whose monetary operands resolve to two different `fixed` codes (derive from measures in one currency, or drop the operand in the other). Both files now say so, and keep the not-judged cases explicit: a `fixed` code against the tenant currency, and a measure `currency` over a `dynamic` field.
  - Paid for inside each file by deleting a restating code comment; the remainder raises the two token-ratchet rows on the standing path.
  - No schema, key or behaviour changes.
- 3fd8033: docs(skills): the automation guide says a `connector_action` input is judged against the action's `inputSchema` before dispatch
  
  Clause-②: no
  Metadata-protocol: none
  
  This text shipped in PR #28170 (#28041 / #28162), which missed its `@objectstack/skills` changeset; this entry carries it.
  
  - **`objectstack-automation/SKILL.md`**: once evaluated, a `connector_action`'s `connectorConfig.input` is judged against the action's `inputSchema` (`required`, `type`, `properties`, `items`) before dispatch, and a breach fails the step `VALIDATION_ERROR` (`fault`-routable) with nothing sent. `registerFlow` and `os validate` refuse a `{…}` template token at `connectorConfig.input.<key>`.
  - **`objectstack-automation/references/integration-recipes.md`**: a record value reaches the payload through a CEL envelope (`{ dialect: 'cel', source: 'record.<field>' }`), and the recipes say that envelope is judged against the `inputSchema`.
- 36436fa: docs(skills): the skills teach the third `fixed`-currency refusal, a derived measure's own `currency` against its operands' one `fixed` code
  
  Clause-②: no
  Metadata-protocol: none
  
  - `objectstack-data` `rules/field-types.md` (Currency resolution) and `objectstack-ui` `rules/dashboards.md` (the dataset currency comment) taught two `fixed` refusals and missed the third: a derived `sum` or `difference` whose monetary operands all resolve to one `fixed` code refuses another `currency` at dataset compile, with `DATASET_INVALID` / 400. Both files now teach it beside the other two, with the shipped prescription: delete the measure's `currency` (the column takes the operands' code), or restate that code.
  - Paid for inside each file: `field-types.md` drops the `currency_code` naming convention its own example already shows; `dashboards.md` drops the retired `categoryGranularity` parenthetical, which the parse refusal and the Dataset-Bound Widgets paragraph already carry. Neither ratchet row moves.
  - No schema, key or behaviour changes.
- 3fd8033: docs(skills): the field-types guide teaches `homeAmount.rateDate` as a `date` or `datetime` field and lists all four `currencyConfig` keys
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`objectstack-data/rules/field-types.md`**: the `homeAmount` paragraph says `rateDate` names a `date` or `datetime` field (it said `date` only; the spec accepts both). The Numbers table `currency` row lists `currencyConfig` as `currencyMode`, `defaultCurrency`, `currencyField` and `homeAmount` (it named the first two only).
- 22663ca: docs(skills): objectstack-data teaches the code-defined datasource credential route (`OS_DATASOURCE_<NAME>_PASSWORD`, behind the host switch)
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `rules/datasources.md` taught `credentialsRef` and `connector` as the only credential channels. A datasource defined in code has no `sys_secret:` handle to point at (the Setup form refuses a code-origin datasource, and nothing else mints one), so an agent following the rule wrote a reference the connect could never resolve.
  - **Now.** The credential section says a code-declared datasource reads its password at connect from `OS_DATASOURCE_<NAME>_PASSWORD` (the name upper-cased) while the host switch `OS_DATASOURCE_ENV_CREDENTIALS` is `on`; that `os serve`, `os start` and `os dev` default it on, a library composition leaves it off, and the switch takes `on` or `off` only; that a declared `credentialsRef` or `connector` still wins and never falls back to the variable; and the operator's caution that an installed package may declare a datasource of any free name and so read that variable.
  - The file stays under its token ceiling: the new text is paid for by deleting restatements in the same file (the field-reference pointer the references index already carries, the `writable` and `columnMap` restatements of their own sections, the `datasource` field default the SKILL.md field table carries, and two detail clauses). No ceiling moves, no frontmatter, schema or behaviour changes.
- 3fd8033: docs(skills): the integration recipes say the connector `auth` union declares `oauth2` and `app-credential`, held degraded until a server runs the grant, and that `signed` signs `aliyun-acs3` and `tencentcloud-tc3` requests
  
  Clause-②: no
  Metadata-protocol: none
  
  This text shipped in PR #28290 (#28226), which carried a changeset for `@objectstack/lint` only and missed its `@objectstack/skills` one; this entry carries it.
  
  - **`objectstack-automation/references/integration-recipes.md`**: an OAuth-protected vendor declares `oauth2` (`authorization_code` / `client_credentials`) or `app-credential` (`feishu` / `dingtalk` / `wecom`), but no server runs the grant yet, so the instance is held degraded and calls no upstream. `signed` on `openapi` / `rest` (scheme `aliyun-acs3-hmac-sha256` or `tencentcloud-tc3-hmac-sha256`, with a `keyId`) signs each request; an RSA-signing vendor (Alipay, WeChat Pay) stays blocked on the request-signing card.
- 3b45d4a: docs(skills): objectstack-ui and objectstack-i18n teach six keys the platform already draws — `pressed`, the `{{ }}` copy slots `description` / `helpText` / `outcomeMessages`, the param dialog's `submitText` and its translation slot, the form thank-you translation keys, `kanban.lanes` and report chart `seriesBy`
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** Each key shipped in the spec and the console drew it, but no published skill taught it: an agent authoring from the skills wrote a toggle header action with no `pressed`, spelled the dialog line, a param hint or a per-outcome toast with `${…}` holes that `os validate` refuses, left the param dialog's button at "Confirm", translated no thank-you panel, could neither order kanban lanes nor drop an always-empty one, and split a chart by a second dimension with a `matrix` workaround.
  - **Now.** `objectstack-ui/rules/actions.md` teaches `pressed` (display-only reader state over an `attachedOnRead` block; a boolean literal is refused), names all five `{{ }}` copy slots with one example each, and teaches `submitText` beside `params` (with the `confirmText` contrast and the refused spellings); its `ReassignLeadAction` example sets `submitText`, and eval 11 asks for a param dialog whose button reads the verb. `rules/list-views.md` shows `kanban.lanes` in the kanban example — a choice of lanes and their order, not a record filter. `rules/dashboards.md` sets `seriesBy` on the report chart example and says where it is refused (an undeclared dimension, the `xAxis` dimension, a single-series type). `objectstack-i18n/SKILL.md` lists `_views.{view}.submitBehavior.title` / `.message` and `_actions.{action}.submitText`.
  - Every file stays at or under its token ceiling: the actions, list-views and dashboards additions are paid for by condensing text in the same file (the `ctx` section's blessed-name code block, which restates the objectstack-data hooks reference; two ADR-0047 renderer notes folded into the code comments they repeat; two engine- and Studio-facing notes that told an author nothing to write). No ceiling moves, no frontmatter changes, no schema, key or behaviour changes.
- 56bd596: docs(skills): objectstack-data rules/lifecycle.md teaches the save notice
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** A hook can tell the person who made a create or update what the save set in motion (`ctx.notice(message)`, answered as the create/update `notice`), and a flow a record create/update trigger starts can set the same message with a `save_notice` node, but no published skill taught it, so an AI author writing a save hook from `objectstack-data` kept reaching for a `record:alert` banner.
  - **Now.** `objectstack-data/rules/lifecycle.md` gains *Save Notice — what the save set in motion*: the `ctx.notice` spelling for inline `handler` and sandboxed `body` alike (no capability), info severity and the distinction from validation `warnings` and from a `record:alert` banner, one message per write with the last call winning, the dispatches that carry it, the non-string refusal, and the flow face (`save_notice`, refused outside a create/update record trigger and after an `approval` / `wait`).
  - The file stays under its token ceiling: the new text is paid for by deleting the Decision Tree (which restated the class table and the syntax examples), the telemetry-growth anecdote and a Safety Semantics restatement. No ceiling moves; no schema, key or behaviour changes.
- 1f1a369: docs(skills): the objectstack-data field-types rule teaches `percentDisplay` and `lookupAutofill`
  
  Clause-②: no
  Metadata-protocol: none
  
  - The `percent` row of the field-type table lists `percentDisplay`: unset or `'bar'` draws the progress bar, `'plain'` prints the number alone, for a rate or a probability.
  - The Relational section teaches `lookupAutofill: [{ target, source, overwrite? }]` on a single-value `lookup` / `master_detail`: which targets a pick may fill, which sources it may copy, the overwrite rule, that the fill is client-side only, and how it relates to a line-item grid column's `autofill`.
  - Paid inside the file's token ceiling: the `Select with Default`, `Email with Uniqueness` and `Lookup (Many-to-Many)` examples go (each restated a rule the skill carries elsewhere), and the `vectorConfig` trap folds into the invented-key list at the top of the file.
- 3eb6dfc: docs(skills): objectstack-automation teaches `oauth2` and `app-credential` as a served recipe now that the built-in connector providers run the grant
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `references/integration-recipes.md` filed the OAuth-protected vendor under "Not yet": `auth` could declare `oauth2` and `app-credential`, but "no server runs the grant yet", so the integration was to be marked blocked. Eval 1 (DocuSign) graded that answer, and `SKILL.md` listed OAuth among the documents the loader cannot take.
  - **Now.** The built-in `rest`, `openapi` and `mcp` providers ask the per-dispatch credential handle, so both kinds are served. Recipe 6 teaches the three `auth` shapes (`authorization_code`, `client_credentials`, `app-credential` with `feishu` / `dingtalk` / `wecom`), where the token is held, that `client_credentials` and `app-credential` dispatch once the ref is set, and how an administrator holding `manage_connector_connections` connects an `authorization_code` instance once per organization (`POST /api/v1/automation/connectors/:name/connection`, the vendor's redirect to the callback, status, revoke). The warning against parking a short-lived token behind a `bearer` ref stays. Eval 1 now expects that recipe and names one remaining gap (the vendor-signed webhook); `SKILL.md`'s loader-gap line no longer names OAuth. WeChat Pay stays under "Not yet" (no `signed` scheme).
  - The file's token ceiling moves to the measured count after two same-file restatement cuts; no schema, key or behaviour changes.
- f116f38: docs(skills): objectstack-data eval case 3 answers the code-defined datasource credential route and pins it
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `evals/hooks-security-seeds-datasources.json` case 3 (a read-only `legacy_customer` object over the `customers` table of a Postgres reporting database) answered "a `defineDatasource` entry (`credentialsRef`, never inline credentials)". `rules/datasources.md` now teaches that a datasource defined in code reads its password at connect from `OS_DATASOURCE_<NAME>_PASSWORD` behind the host switch `OS_DATASOURCE_ENV_CREDENTIALS`, and that nothing mints a `sys_secret:` handle for one; the eval's `must_contain` pinned neither route, so the eval stayed green while its model answer taught a handle the connect could never resolve.
  - **Now.** The model answer names the environment route the rule teaches (`OS_DATASOURCE_REPORTING_PASSWORD` for a datasource named `reporting`, the switch and the hosts that default it on), `schemaMode: 'external'`, the object's `datasource` / `external.remoteName` / `columnMap` binding and the closed write gate (`allowWrites`, `writable`). `must_contain` keeps `defineDatasource`, `datasource`, `remoteName`, `columnMap` and `schemaMode` and adds `OS_DATASOURCE_ENV_CREDENTIALS` and `_PASSWORD`, so an answer that teaches only the old route goes red.
  - Eval fixtures are measured but not ratcheted; no SKILL.md, rules, references, schema, key or behaviour changes.
- f662c71: Clause-②: no
  Metadata-protocol: none
  
  objectstack-ui `rules/list-views.md` § Filtering teaches the view filter any-of group `{ or: [rule, ...] }` (`ViewFilterOrGroupSchema`): an element of the `filter` list that matches when any of its flat rules does, still ANDed with the elements beside it; no group in a group, no empty `or`; the Console builder saves its OR toggle as one group and shows a group beside other elements read-only. One eval case asks for an either-of list in one view.
  
  Token ratchet: the growth is paid by deletion in the same file (the flat-view and data-source blockquotes, the `tabs`-on-object and omit-`userFilters` bullets, the search-blast-radius and toolbar-search prose, the kanban intro).
- 35b178b: docs(skills): the objectstack-data field-types rule states a percent field's storage scale
  
  Clause-②: no
  Metadata-protocol: none
  
  The `percent` row of the field-type table no longer says "Percentage values (0-100)". It states the storage rule the platform applies: a `percent` field stores a fraction (0-1) unless it declares `max` above 1 (for example `max: 100`), in which case it stores whole percentage points; seeds, defaults and API values use that stored scale. An author who followed the old text seeded `25` on a field without `max` and read back `2500%`. Paid inside the file's token ceiling by deleting the `Vector (AI Embeddings)` example, whose one fact (`dimensions` is the flat key) the Enhanced Types row already states.
- 8de519f: docs(skills): objectstack-platform teaches the one effective read of a `.custom` declared override (ADR-0146 D8)
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The `overrides: { package, basedOn }` declaration takes effect on every read of a name an installed package ships (ADR-0146 D8), but no published skill mentioned `.custom`, `overrides` or `basedOn`. An agent customizing an installed package (HotCRM) was still taught the Setup overlay row as the only path, which the read now treats as a package-unbound row awaiting migration, or wrote an undeclared same-name item that the layered read reports as an orphan.
  - **Now.** `objectstack-platform`'s Manifest Reference says where a customization lives (the paired `<base>.custom` package), what an author writes (the same-named item with `overrides: { package, basedOn }`, the base's `manifest.id` / `manifest.version`), where the declaration is honoured (only from the pair; today only for a view, dashboard, report, email_template or translation, the other overridable types waiting for their doors; `basedOn` never judged; any other package's declaration ignored) and what the read serves (every read agrees; one item per name in the environment-wide list; orphans in the layered read's `overlay`; a withdrawn public form never re-opened; the pair's export carries the declaration). One eval asserts the declared shape and refuses the Setup-write alternative.
  - The file stays under its token ceiling: the new text is paid for by deleting restatement in the same file (the CLI cheat sheet `references/operations.md` already holds, the seed `object`-is-derived sentence `objectstack-data`'s `seeds.md` holds, a table restating its own paragraph, two doubled rules). The `os migrate` row of `references/operations.md` takes back the `apply` rule the cheat sheet carried (loosens only; `--allow-destructive` for drops/tightenings). The SKILL.md ceiling lowers to its new measurement; no ceiling rises, no frontmatter, schema or behaviour change. The docs site gains the same facts on the metadata-lifecycle page and one sentence on the forms page.
- bc02a77: fix(metadata-protocol)!: a write naming no package onto an installed package's view, dashboard, report, translation or email template is refused where `os migrate packageless-overlays` can move its row as a declared override, naming the base's `.custom` pair and the command
  
  Clause-②: yes (narrowing) — the metadata save, publish, delete and rollback doors refuse a write that names no package onto an item of the five overlay types that one installed read-only package ships, where the ceremony would classify the row (or the first write's body) `movable` and its move as a declared override can succeed; they accepted it before as a package-unbound Setup row. Every row the ceremony lists and does not move keeps that write. One write is widened: a rollback of the `.custom` pair's own declared row of an item its base ships (#28644 item 1) is judged as the pair's declared override, where the store sealed it as an artifact override before, on every type the pair can override (a page or flow pair row included).
  
  Metadata-protocol: narrowed (the `allowEnvironmentOverlay` flag of `view`, `dashboard`, `report`, `translation` and `email_template` no longer opens a package-less write onto a packaged item the ceremony can move as a declared override; it stays the predicate the migration ceremony, the read of an unmigrated row and every row the ceremony leaves use)
  
  Skills-docs: updated here — `skills/objectstack-platform/SKILL.md`'s ADR-0146 paragraph said "a package-unbound Setup row still wins over the base's until D11"; it now says such a row from before D11 wins over the base's until `os migrate packageless-overlays` moves it, and that its package-less save, reset and rollback are refused once the command can move it. To stay under the bundle's token ceiling, the same paragraph drops "the base's is unchanged" after the export sentence (which "replaces the base's document whole" already implies) and the aside that the other overridable types wait for their doors (the sentence already names the six types the read honours today).
  
  <!-- adr-0087: registered packageless-overlay-write-closed -->
  
  **BREAKING** write narrowing at the metadata doors (`@objectstack/metadata-protocol`), shipped as `minor` during the launch window.
  
  **Upgrade, then run the ceremony.** The command ships in this release. On each deployment with Setup customizations of a package's items, upgrade, run `os migrate packageless-overlays` (preview) with the flags and environment the deployment boots with (`--preset` and `--dev` mean what they mean to `os serve`), then `os migrate packageless-overlays --apply`. Nothing breaks at the upgrade: between the upgrade and `--apply`, every customization is served as before, and the package-less save, reset, publish and rollback of one the command moves as a declared override are refused, naming the command (one it moves as the pair's own member keeps that write, see `movable` below). Done when the preview lists no movable row.
  
  The preview lists five dispositions; only `movable` rows are moved, and every other row keeps its package-less write:
  
  - `movable`: `--apply` moves it into the pair, as the base's declared override (outcome `moved` with its `basedOn`). A row of an `email_template` locale the base does not ship (the preview lists it as the pair's own member; `--json` carries it as `addedMember`) moves instead as the pair's own member at that locale, declaring nothing (outcome `moved` with that `addedMember` in place of a `basedOn`), since a declared override of a locale the base does not ship is refused; its package-less write stays open, before and after the move. A move that ends `failed` keeps the row as it was; fix what the error names and re-run. When the error names the pair (it cannot be ensured, or it refuses the row) or, for a declared override, the base's missing version, the row also keeps its package-less write and may be left.
  - `multi_shipped` (several packages ship the name): delete it naming no package, then save it into the pair of the package it customizes if it is still wanted (the pair's override is then served at that base's address, `?package=<base>`; a read naming no package is not pinned to it while several packages ship the name).
  - `no_pair` (the base's id forms no pair): nothing to do.
  - `foreign_declaration` (its `overrides` names another package): remove the key with a save naming no package, then re-run: the move declares the right override. (A package-less save that keeps a corrected `overrides` is refused by the override write gate.)
  - `shadowed` (the pair already holds the item; the pair's row is served when it declares the override, otherwise this row still is): nothing to do to keep the pair's declared override; or restore the package original (`DELETE …?package=<base>.custom`) and re-run to move this one.
  
  ### Migration: FROM → TO
  
  FROM, a customization of the installed package `com.acme.crm`'s view written with no package:
  
  ```http
  PUT /api/v1/meta/view/account_list
  { "name": "account_list", "label": "My accounts" }
  ```
  
  TO, the same customization written into the base's paired `.custom`, declaring what it overrides:
  
  ```http
  PUT /api/v1/meta/view/account_list?package=com.acme.crm.custom
  { "name": "account_list", "label": "My accounts", "overrides": { "package": "com.acme.crm", "basedOn": "1.4.0" } }
  ```
  
  To restore the package original, FROM `DELETE /api/v1/meta/view/account_list` TO `DELETE /api/v1/meta/view/account_list?package=com.acme.crm.custom`. `basedOn` is the base's installed `manifest.version`. The pair is created by `os migrate packageless-overlays --apply`, or by Studio's Customize. A locale of an email template the base does not ship is the pair's own member, not an override: write it into the pair with no `overrides` (one declaring the base is refused), and `DELETE …?package=<base>.custom&member=<locale>` removes it (with no `member`, the delete addresses the canonical locale).
  
  - **Now refused.** A save (draft or publish mode), a publish, a delete of the active item, or a rollback whose restored row is package-less, with no `?package=` (or an empty one), of a `view`, `dashboard`, `report`, `translation` or `email_template` that exactly one installed read-only package ships, where the item's stored package-less row in that state (or, with none, the saved body) is one the ceremony classifies `movable`, the pair can be ensured (the base has a namespace and a SemVer version), and the override write gate admits that row, declared as the base's override, into the pair (so not an `email_template` locale the base does not ship: see **Still open**). This covers an unmigrated `movable` row, and the first package-less write of an item the pair already holds (a moved one). Each answers `403 NOT_OVERRIDABLE`, writes nothing, and its message names the item, the shipping package, the pair (`?package=<base>.custom`), the `overrides` declaration and `os migrate packageless-overlays`; a rollback's message says to save a version from before the move into the pair, declaring it. The metadata item page shows that message as sent when its URL holds no `?package=`. The refusal comes before every gate that reads a stored row's lock, so it is the same with or without `overrides` in the body.
  - **Still open.** Every write naming `?package=<base>.custom` (the pair's save, publish, delete and rollback, judged by the override write gate as before); a rollback of the pair's own declared row, which is judged as the pair's override; a write of a name no installed package ships (environment metadata); and every package-less write the ceremony would not move, as before this release: a name several read-only packages ship (`multi_shipped`); a base whose id forms no pair (`no_pair`); a base whose pair cannot be ensured (no namespace, or a version that is not SemVer); a stored package-less row whose `overrides` names another package (`foreign_declaration`) or beside the pair's row of the item (`shadowed`; its package-less writes are addressed to the pair's row as before, so its package-less delete restores the package original). Every package-less write of an `email_template` locale the base does not ship stays open too, before and after the ceremony moves its row as the pair's own member (#28904): the close judges only the declared-override move, and the override write gate refuses a declared override of that locale (#28777). Discarding a draft stays open.
  - **Unchanged.** A package-less row stored before this release is still served exactly as before, by every read. The ceremony still moves it: it writes into the pair, never package-less.
  - **Studio.** The read-only item notice no longer links to the package-less Setup overlay (`@object-ui/app-shell`).
  - **Removed with it.** #28413's interim allowance, by which a package-less save that landed on a moved row kept that row's `overrides` block, is gone: such a save is refused like any other.
- 504ba51: docs(skills): the ADR-0126 §1.3 promise pages and the skills teach what ADR-0146 D2 delivers — customizations in `.custom`, `__c` fields, the flow override and "new similar", no package-less overlay
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The skills taught the pre-epic paths: `objectstack-data` named no home for a customer's extension of a shipped object and no `__c` rule, and its lock table still called an edit of a shipped item an "overlay"; `objectstack-automation` said nothing about a flow an installed package ships, so an agent cloned it (two copies running) or edited it in place (refused); `objectstack-platform` taught the declared override's read but not who may declare it, how the pair is created, or what the three non-overridable types do. The docs promise pages (`capabilities/integrations`, `build-without-code`) still said views and dashboards are "yours to edit directly" and sent readers to a Setup packaged-automation page to switch off and clone a flow.
  - **Now.** `objectstack-data` says an object an installed package ships is extended from the base's paired `.custom` package, every added field ends in `__c`, the suffix is refused anywhere else and an unsuffixed field is refused in the pair, a base field changes only through `fieldPatches`, and Studio's Add field writes the same extension; its lock table reads "Edit", not "Edit (overlay)". `objectstack-automation` says a packaged flow is customized by a same-named declared override in the pair (armed in the base's place, one activation switch, a suspended run finishes on the body it started on), that an undeclared same name is refused at publish, and that the clone door is "new similar": a copy under a new name, switched off, in the pair, never package-less. `objectstack-platform` adds the ensure door and its two manifest facts, the customizations read, the uninstall refusal, the write gate's one rule for dependents (rename), and "new similar" for permission sets, positions and capabilities. One eval per skill asserts the taught shape and refuses the old one.
  - Every file stays under its token ceiling: the new text is paid for by deleting restatement in the same file (a layout tree the Template section and the Naming table already state; a search-mirror maintenance table and a formula aside restating the sentence above them; the dates and money legacy → CEL rows `objectstack-formula`'s table holds; the CEL callout restating that skill's pointer; two `runAs` notes and a `readonly` note tightened, no rule removed). The touched ceilings lower to their new measurements; no ceiling rises, no frontmatter, schema or behaviour changes. The docs site's promise pages, install modes, object extensions, metadata lifecycle, permission sets, CLI and metadata API pages gain the same facts.
- 28f2e99: docs(skills): the automation skill's `mcp` recipe teaches the `providerConfig.toolsSnapshot` pin
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `providerConfig.toolsSnapshot` (a sha256 pin per MCP tool, checked on every materialization) shipped in `@objectstack/connector-mcp` and on the connectors page, but no published skill named it. An agent authoring an MCP connector app from the skills declared `include` alone, with no protection against a server silently rewriting a tool's description or `inputSchema`.
  - **Now.** `skills/objectstack-automation/references/integration-recipes.md`, recipe 2 (remote MCP), gains one paragraph: what `toolsSnapshot` pins and that a pinned name `include` leaves out is refused at boot; where the digests come from (`computeMcpToolsSnapshot(tools)`, or the served digest the degraded reason prints against a placeholder pin); what an author sees when a pin no longer matches (the instance degraded with no actions, `CONNECTOR_UPSTREAM_CHANGED`, the reason on `GET /api/v1/automation/connectors` naming each tool and the digest it now serves), and the link to the connectors page's pin section.
  - The file stays under its token ceiling: the paragraph is paid for by deleting restatements in the same file that keep a home elsewhere (the `connector_action` row of `SKILL.md`, its `api`-trigger *Signature* bullet, the objectstack-platform skill's `plugins:`/`requires` rule, and the connectors page). No ceiling moves, no frontmatter, schema, key or behaviour changes.
- 00918c8: docs(skills): objectstack-data teaches an object extension's `fieldPatches` — relabel a vendor field without redeclaring it in `fields`
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `ObjectExtensionSchema.fieldPatches` is applied by the registry merge and refused at install and by `os validate` when it names nothing, but the published `objectstack-data` skill's *Object Extension Model* taught only `fields` / `priority`, so an agent that wanted a vendor field to read "Sector" instead of "Industry" redeclared the field in `fields` and took it over.
  - **Now.** The section carries one paragraph on `fieldPatches`: display keys only (`BASE_FIELD_DISPLAY_WHITELIST` — `label`, `description`, `inlineHelpText`, `placeholder`, and an option's `label` keyed by its stored `value`), type / values / rules stay the owner's, a tenant's edit wins, the higher `priority` wins between extensions, a patch naming a missing field or option is refused at install and by `os validate`, a `picklist`-bound field's options are not patchable — with the `crm_account.industry` example.
  - The file stays under its token ceiling: the new text is paid for by deleting restatement in the same file (the search section's second refusal paragraph, folded into its first; the index blockquote and the validation type list, each already carried by `rules/indexing.md` / `rules/validation.md`). No ceiling moves, no frontmatter, schema, key or behaviour changes.
- 7f4cbc9: docs(skills): objectstack-platform says an email-template override names a locale its base ships; a new locale carries no `overrides`
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The ADR-0146 customization paragraph taught that a same-named item in the paired `.custom` package with `overrides` replaces the base's item, and listed `email_template` among the honoured types, but said nothing about the locale. An email template is one item per `(name, locale)`, and the override write gate refuses a declared override of a locale the base does not ship (`declared_package_ships_no_such_item`), so an author following the skill could declare `overrides` on a locale the base never shipped and be refused.
  - **Now.** One sentence in that paragraph: an email template is one item per (name, locale), an override names a locale the base ships, and a locale the base does not ship is added without `overrides`. The file stays at its token ceiling: the sentence is paid for by naming the not-yet-honoured types as the rest of `OVERRIDABLE_METADATA_TYPES` instead of enumerating them, and by dropping four filler intro clauses. No rule is removed, no frontmatter, schema or behaviour changes.
- 2c70f65: docs(skills): objectstack-platform says a locale added in the `.custom` pair is served on the base's address, and a locale a dependent adds under the base's name stays under its own package
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The ADR-0146 customization paragraph said a locale the base does not ship is added in the pair without `overrides`, and stopped there: nothing said where that added locale is served, and nothing said what a dependent package's added locale under the base's name reaches. The reads of a base's address now decide an email template member by member, so an author could expect the pair's added locale to stay under `hotcrm.custom` only, or a dependent's to answer on the base's address.
  - **Now.** One sentence beside that rule: the base's address serves the pair's added locale too (both lists, the execution list, a send in that locale), and a locale a dependent adds under the base's name is served only under its own `?package=`, never by a base-named or package-less read. The file stays under its token ceiling: the sentence is paid for by tightening four restating clauses elsewhere in the file (one intro clause, one explanatory aside, one restated driver rule, one filler template bullet). No rule is removed, no frontmatter, schema or behaviour changes.
- b5e7ba5: feat(spec)!: a form view no longer declares `drawerSide` / `drawerWidth`; no form view opens in a drawer, so neither key was ever read there
  
  Clause-②: no (narrowing)
  
  Metadata-protocol: narrowed
  
  Skills-docs: regenerated here — `skills/objectstack-ui/references/react-blocks.md` (`gen:react-blocks`) lists `<ObjectForm>`'s `drawerSide` / `drawerWidth` as binding props from the block's overlay instead of data props from the form view schema, with the same types; `drawerWidth`'s description drops the form view's `[DEPRECATED → size buckets]` tag (the block's drawer has no size bucket) and says the value is the drawer's width, or its height from the top or bottom edge; no hand-written file under `skills/**` teaches either key on a form view (a `git grep` of `skills/` names only that contract and `rules/record-page.md`'s list-drawer width on `navigation`, which this does not touch).
  
  <!-- adr-0087: registered form-view-drawer-keys-removed, ui-form-view-drawer-keys-retired -->
  
  **BREAKING** accept-set narrowing on the form view surface (`@objectstack/spec`), ADR-0049 enforce-or-remove.
  
  `type: 'drawer'` left the form view earlier in this release, so no form view opens in a drawer. No form-view surface read the two keys either: the console's form page, its New and Edit dialogs, the record form page and Studio all ignored them, so a form view saved with `drawerSide: 'left', drawerWidth: '480px'` was accepted, served and drawn exactly as one without them.
  
  - **FROM → TO.** `form: { …, drawerSide, drawerWidth }` (and `formViews.<key>`, a form view item's `config`) → `form: { … }`. Nothing on the form view replaces them. A list opens a clicked record in its drawer (`navigation.mode`) and sizes it with the `navigation.size` bucket; a React page that opens a form in a drawer writes the props on the block, `ObjectForm` with `formType='drawer'`.
  - **The one-line fix.** Delete `drawerSide` and `drawerWidth` from the form view. `os migrate meta --from 17` lists the edits for existing sources, and `--write` applies them. A stored `sys_metadata` row is converted when it is read (the `form-view-drawer-keys-removed` conversion), so a form view saved with the keys keeps loading, and nothing a reader sees changes.
  - **What the parse says.** "`view.form.drawerSide` was removed in @objectstack/spec 18.3.0 (ADR-0049) — no form view opens in a drawer, so no form view ever read it. …" (and the same for `drawerWidth`), at every form view door (a view's `form` and `formViews.*`, a form view item record, a flattened form overlay) and at `defineStack` as `STACK_SCHEMA_INVALID` / 422. TypeScript rejects the keys at the authoring site.
  - **Unchanged.** The React `ObjectForm` block still takes `drawerSide` / `drawerWidth` for the drawer it opens with `formType='drawer'`: the react-tier contract now declares them on the block itself, with the same types and descriptions. The `object-form` page block keeps both in its own props. `modalSize` stays on the form view; the console's record dialog reads it.
- 74a19dd: docs(skills): objectstack-formula says the build refuses date subtraction (`end - start`), and the skills stop describing a stored formula that subtracts dates
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The "No date arithmetic" note in `objectstack-formula` said `end - start` "does not fault — it yields a `duration` stored as `{}`", which read as a shape that builds. `objectstack-ui` `rules/dashboards.md` and an analytics eval described a leave-days formula written as `end - start`, and a formula eval explained `record.close_date - today()` as "a duration stored as `{}`".
  - **Now.** The note says the build refuses both `date + n` and `end - start`: a date or date-time mixed with a number, or minus another, reads `null`, and `today()` / `now()` minus a date field reads `{}`. It prescribes `daysBetween(a, b)` and keeps the Want / Write table. The leave-days formula is written `daysBetween(start, end)` in the dashboards rule and `daysBetween(record.start_date, record.end_date)` in the eval prompt, and the formula eval says the build refuses `record.close_date - today()`.
  - The formula gate change itself ships in `@objectstack/formula` (`formula-date-subtraction-refused`). `SKILL.md` and `rules/dashboards.md` stay under their token ceilings (no ceiling moves). No schema, key, command or behaviour changes.
- e82bf64: docs(skills): objectstack-formula names action `visible` / `disabled` as the sparse, client-side exception to the total-record rule, and teaches the `has()` guard that surface needs
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** The "`has()` is NOT a null check" section said every predicate reads a `record` that is total over the object's declared fields, so `has(record.<declared_field>)` is always `true` and tells you nothing. An agent following it dropped the `has()` guard from an action's `visible` predicate on a `list_item` location, where the row can lack the key: the predicate faults `No such key` and the button silently vanishes. The Surfaces table listed only `Action.disabled`.
  - **Now.** The total-record statement is scoped to the server-evaluated surfaces (validation rules, `requiredWhen`, option `visibleWhen`, `readonlyWhen`, hook `condition`, the flow trigger record), where `!= null` is the whole guard. A new paragraph says action `visible` / `disabled` bind the row the client already holds, which lacks a key when the column is outside the view's projection, refused by field-level security, or never written (the mongo and memory drivers), and teaches the guard: `has(record.x) && record.x != null`; `has()` alone beside a literal `==` / `!=`; one `has()` per segment of a nested path. The Surfaces table lists `visible` beside `disabled`, marked client-side and sparse.
  - `SKILL.md` stays under its token ceiling (no ceiling moves). No schema, key, command or behaviour changes.
- 5a2bdf9: docs(skills): the record-page rule names drawer and full page as the reader's only Open records choices
  
  Clause-②: no
  Metadata-protocol: none
  
  The console retired the split pane beside the list: a list record opens in the drawer (the default) or as the full page, and the Display menu's Open records offers those two only. `skills/objectstack-ui/rules/record-page.md` rule 6 still taught "split beside the list — the default — or drawer, or full page", so an agent reading it told authors that records open beside the list and offered a choice that no longer exists. Rule 6 now names the two choices and says the split beside the list is retired; the drawer's dragged width and ⤢ stay reader preferences. Eval 2's expected answer says the same: a pane beside the list is no longer offered, nothing is authored for it, and the contract object keeps `navigation: { mode: 'page' }`.
- 00f72f9: docs(skills): the formula skill teaches the null-guard gate on a record-triggered flow's conditions
  
  Clause-②: no
  Metadata-protocol: none
  
  The publish-time null-guard gate (`os validate` / `os build` / `os lint` and the runtime publish gate) has judged a record-triggered flow's start `config.condition`, every edge `condition` and every `decision` branch `expression` since the lint change that widened it; the formula skill now says so where it teaches the gate: which slots are judged, that a `count` / `sum` roll-up is always valued while `min` / `max` / `avg` stay nullable, that a bare field name in a flow condition is the field and is judged alike, that a guard in the start condition holds at every edge and branch and is spelled `record.<field> != null` so both doors accept it, and that an unguarded null fails the run while the write that fired it still lands. One eval exercises a refused flow edge. The flows docs page carries the same rule where edge and decision conditions are taught.
- 69ce01d: docs(skills): the field-types guide names the backfill for an amount switched to record mode; the dashboards guide says a record-mode amount aggregate is served only grouped by its code field
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`objectstack-data/rules/field-types.md`**: an amount field with stored rows that is switched to `currencyMode: 'record'` is backfilled with `os migrate record-currency-codes`. The derived-measure sentence moves out of this guide; it already sits in the dashboards guide, which the line now points to.
  - **`objectstack-ui/rules/dashboards.md`**: a record-mode amount refuses `sum` / `avg` / `min` / `max` unless grouped by its code field. The old "ungrouped" read as if any grouping would do.

## 18.2.0

### Minor Changes

- 493a6c4: feat(spec,metadata-protocol): a seed dataset column can be written only when its row is created (`columns.FIELD.applyOn: 'create'`)
  
  Clause-②: yes
  Metadata-protocol: added
  
  A seed is replayed on every dev-server boot and every package re-publish, and an `upsert` replay re-asserts every column a record declares on the row it matched. That reverts the columns an app's own jobs write after the first seed (a status a payment job advances, a flag a renewal job sets), so a re-run undid the jobs' work with nothing in the log.
  
  A seed dataset now takes a per-column write policy, keyed by field name:
  
  ```ts
  defineSeed(Instalment, {
    externalId: 'code',
    columns: {
      status:      { applyOn: 'create' },
      is_expiring: { applyOn: 'create' },
    },
    records: [{ code: 'INS-001', amount: 1200, status: 'pending', is_expiring: false }],
  });
  ```
  
  - **`applyOn: 'create'`** writes the column when the seed creates the row and leaves it out of every write to a row the seed matched by its `externalId`: an `upsert` replay over an existing row, and every row of an `update` dataset. The matched row keeps the value it holds, while the `always` columns are refreshed. A row whose only differences are create-only columns is not written at all. A create-only reference column on a matched row is not resolved and not deferred to pass 2, so nothing later in the load writes it back. A column of the `externalId` is the key the row was matched by and stays in its update. `insert`, `ignore` and `replace` never update a matched row, so nothing changes on those modes.
  - **`applyOn: 'always'`** (the default, and every column without a `columns` entry) is the behaviour before this change.
  - The values, the default and the meaning are those of the import door's `FieldMappingEntry.applyOn`. Both doors now read one enum, exported as `ColumnApplyOnSchema` from `@objectstack/spec/data`. `SeedColumnSchema` (with `SeedColumn` / `SeedColumnParsed`) is the per-column shape.
  - A `columns` key must name a column the object has: a declared field, or a system column the platform injects on it such as `owner_id`. `defineSeed` refuses one that does not when it runs (and at compile time for an object literal), naming the key with a near miss. The seed loader logs an `error` naming the column, once per dataset, whenever it loads a seed that names one, since a stored seed never passes through `defineSeed`. The rows still load.
  - `SeedSchema` refuses an unknown key on a column (`unrecognized_keys`), and a dataset-level `applyOn` is pointed at `columns`.
  
  `@objectstack/skills` only regenerates its schema reference indexes, which now list `SeedColumnSchema` and `ColumnApplyOnSchema`.

### Patch Changes

- f3d0eab: docs(skills): the objectstack-automation capability table says a declared webhook or auto-launched flow is refused without its `requires` pair, not silently undelivered
  
  Clause-②: no
  Metadata-protocol: none
  
  The 〈Prerequisite — declare the capabilities your nodes need〉 table in `objectstack-automation/SKILL.md` said that without `webhooks` in `requires` "nothing [is] delivered outbound", and that without `triggers` "flows register, never fire". Neither is what `defineStack` does: a declared webhook while `requires` omits `webhooks`, `realtime` or both is refused with `STACK_WEBHOOK_CAPABILITY_REQUIRED` (422), and an auto-launched flow while `requires` omits `triggers`, `automation` or both is refused with `STACK_TRIGGER_CAPABILITY_REQUIRED` (422) — at `os validate`, `os build`, `os dev` and `os serve` alike. The two rows now name the pair each surface owes and the refusal code; the lead-in says the refusal is at load time and that neither token implies the other. The `requires: [...]` example block under the table is folded into the lead-in to keep the skill within its token ceiling.
- 061cc94: docs(skills): the objectstack-platform bootstrap example pins every `@objectstack/*` dependency to one exact version
  
  Clause-②: no
  
  The 〈Complete Working Example〉 `package.json` in `objectstack-platform/references/bootstrap.md` gave `^17.0.0` for its five `@objectstack/*` packages, a major behind and a caret range the v18 docs advise against. It now gives `18.1.0` for each, the exact form `create-objectstack` writes, with all of them on one version.
- 992a7e1: docs(skills): the objectstack-platform stack-config example declares `engines: { protocol: '^18' }`, the major the 18.x boot handshake accepts
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-platform/SKILL.md` taught `engines: { protocol: '^17' }` in its `defineStack` manifest example while `PROTOCOL_VERSION` is `18.0.0`, so a config copied from the skill was refused at boot (`OS_PROTOCOL_INCOMPATIBLE`). The example, the eval that pins it (`evals/config-plugins-ops.json`, prompt and expected output together) and the `objectstack-upgrade` sentence describing what the scaffold writes now all say `'^18'`, matching `create-objectstack` and every example app. The `'^17'` → `--from 17` worked example in `objectstack-upgrade` is unchanged.
- d0eac35: docs(skills): the automation skill's inbound-hook table names `config.secretRef`, the form a package ships instead of a literal secret
  
  Clause-②: no
  
  Metadata-protocol: none
  
  The `objectstack-automation` skill's start-node table said an `api` flow needs a non-blank literal `secret`, or the flow is refused at registration. An `api` flow's start node may now name its secret instead, with `secretRef: 'NAME'`: the deployment fills that name (an environment variable in the open tier, never `OS_*`), and the engine reads it at every post, answering `503` while the name is unfilled. The row now says either one is required, and that a package ships `secretRef` and never commits a literal. The signature line names the `x-objectstack-signature` header the row used to carry.
- 8f35ffc: docs(skills): object-level `composite` / `repeater` are untyped JSON — a typed list is a child object
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-data` field-types table said a `composite` carries "declared sub-fields". An object field has no member that declares them: `fields`, `subFields` and `columns` are refused on the field. The two rows now say the types are untyped JSON and that a list needing typed columns is a child object with a `master_detail` field (`inlineEdit: 'grid'` edits it inline on the parent's form).
  
  What to do: nothing. No key, value or behaviour changes.
- d65cbb6: docs(skills, spec): state that every published package declares exactly one anchor-safe `isDefault: true` permission set
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-data/rules/security.md` said what `isDefault: true` means (the `everyone` baseline, ADR-0090 D5) but not that a published package must declare one. Its `isDefault` bullet now states the requirement as a check an author can run: exactly one such set, anchor-safe, meaning `describeAnchorForbiddenBits(set, 'everyone')` from `@objectstack/spec/security` returns `null`; otherwise lint rule `security-anchor-high-privilege` and the binding refuse it. It also says what happens without one (invited members get nothing until an admin assigns a set to each) and that no gate counts the sets. The Marketplace Protocol header in `marketplace.zod.ts`, which the generated marketplace reference page renders, gains a matching "What a published package declares" section. No lint rule or schema changes. To stay within the skill file's token ceiling, three source-path asides, a section reference and one sentence are trimmed in the same file.
- a8f2afa: docs(skills): the `objectui` skill joins the published catalog, so `@objectstack/skills` ships the `@object-ui/*` authoring skill beside the `objectstack-*` ones
  
  Clause-②: no
  Metadata-protocol: none
  
  - **What ships.** `skills/objectui/` (its `SKILL.md`, 11 guides, 3 rules, 11 evals and a README) moves in from the objectui repository's own `skills/` tree. A project that syncs `@objectstack/skills` now gets an `objectui` skill in its agent directory, and `npx skills add objectstack-ai/objectstack/skills` lists it on the `next` channel.
  - **Stamped like the others.** Its `compatibility:` line now reads `Requires @objectstack/spec 18.x`, and `metadata.version` carries the workspace version, as on every catalog skill.
  - **Content changes on the way in.** The guides use the platform's vocabulary: expression examples gate on `data.status` or a user position, not on a `role` field, and the expressions guide gates a combined condition with `visibleWhen` instead of the deprecated `visibleOn`. The `@object-ui/permissions` example keeps its real `roles` keys, and the plugin guide's color input passes `value ?? ''` instead of a hard-coded black fallback.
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

## 18.1.0

### Patch Changes

- c0cde8b: docs(skills): the npm page and the catalog's front page give the install line for the project's own package manager
  
  Clause-②: no
  
  `README.md` (the npm page) and `dist/skills/README.md` (the catalog's front page, copied from the repository's `skills/README.md`) printed `npm install --save-dev "@objectstack/skills@$(node -p …)"` as the only install line. In a pnpm-installed project that line exits `1` with `npm error Cannot read properties of null (reading 'edgesOut')` and writes nothing, and `create-objectstack` installs with pnpm when it is available, so a scaffolded project is commonly a pnpm project.
  
  - **Both pages** now print `pnpm add -D "@objectstack/skills@$(node -p "require('@objectstack/spec/package.json').version")"`, with the npm and yarn spellings on a comment line beside it, and the rule: add the package with the manager that installed the project. The `objectstack-upgrade` skill's re-install step, which an agent follows for this exact move, prints the same line.
  - **The npm page** names pnpm's `ERR_PNPM_NO_MATCHING_VERSION` beside npm's `ETARGET` for a project on `@objectstack/spec` 17.x, and runs `npx skills list` before `npx skills remove --all`, which removes every installed skill without asking.
- 7f5b19d: docs(spec, skills): the `titleFormat` description and the objectstack-data skill no longer steer a composite record title that must be queried into a formula field
  
  Clause-②: no
  Metadata-protocol: none
  
  The `titleFormat` description (and its generated copies on the object, metadata and migration reference pages) and the `objectstack-data` skill's `nameField` and `titleFormat` rows told an author to migrate a composite record title to a `formula` field with `returnType: 'text'` designated as `nameField`. A formula value is computed on read and stored nowhere, so a sort by it is refused, search never reaches it, and an import cannot match a lookup cell against it. Both now say what the record-title lint and ADR-0079 D3 already say: a composite title that import, sort or search must match is a stored computed field, a non-`formula` field that declares an `expression`, which the engine computes and stores on every write, designated as `nameField`; a text formula designated as `nameField` stays legal for a title shown for display only.
  
  The same skill's "Computed column" bullet (`rules/relationships.md`) said a stored field's `expression` is a client compute hint and the sent value is stored verbatim. The engine computes the expression from the row the write stores and stores the result, so a client-sent value never stands; the bullet now says so.
  
  No key, type, default or accepted value changes; only the text an author reads changes.
- cb38a8c: docs(skills): the objectstack-data skill's `current_user` placeholder table names a declared membership key
  
  Clause-②: no
  
  The security rules' table of the `current_user.*` placeholders the RLS compiler resolves listed only the kernel's keys. It now has a row for `current_user.KEY`, the set an object's `membershipKeys.KEY` declares (for `IN`), so an author reading the catalog alone learns that a declared key resolves.
- 0949fe5: docs(skills): objectstack-data's security rules name the risk of renaming or removing a shipped access item in a later package version
  
  Clause-②: no
  Metadata-protocol: none
  
  `skills/objectstack-data/rules/security.md` gains a closing section, "Renaming or removing a shipped access item". Administrators act on a package's permission sets, positions, sharing rules and capabilities by name: they switch them off, clone them, and name the package's objects, fields and capabilities in their own sets. The section says what a rename, a removal or an added field deny does to those choices on upgrade, asks authors to keep shipped names stable and, when such a change is genuinely needed, to say in the release notes what changed and what an administrator should re-check. It is guidance only: no gate and no behaviour change.
  
  The file stays under its token ceiling. The new text is paid for by deleting restatements elsewhere in the same file: the stack-key bullet that repeated the code sample's comment, the assignment payload that repeated the row's columns, a code comment that repeated the sentence above it, the `viewAllRecords` corollary sentence, and the callout's repeats of the Layer 0 bullets and of a citation made two paragraphs earlier. No rule changes meaning.

## 18.0.0

### Minor Changes

- 165587e: New published package `@objectstack/skills`: the ObjectStack skills catalog (`skills/**` of the repository), shipped in the changeset `fixed` group so it always carries the version of the `@objectstack/*` packages it teaches. Its build copies the catalog into `dist/skills/<skill>/…` byte for byte (the layout the skills CLI's `experimental_sync` reads from `node_modules`), and `files` lists only that tree. The repository's `skills/**` stays the one source of truth and the documented `next` channel; nothing a consumer writes changes.
  
  `@objectstack/spec`: `llms.txt`'s package-ecosystem count reads 69 with `@objectstack/skills` joining the scope.

### Patch Changes

- f4755a6: docs(skills): `objectstack-data` says which hook doors provide `ctx.title` — a `body` has it, a deprecated `handler` gets it at runtime without `HookContext` declaring it, and `ql.registerHook` and a bare `ObjectQL` `bindHooks` do not provide it (#24289)
  
  Clause-②: no
  
  `skills/objectstack-data/references/data-hooks.md` listed `ctx.title(field?)` in the sandbox `ctx` table with no qualifier, so it read as a member of every hook context. It is not: a sandboxed `body` has it (the recommended form); an inline or named `handler`, which is deprecated, is handed it at runtime when the runtime binds the stack's hooks, but `HookContext` does not declare it, so a handler annotated with that type fails to compile; a hook registered with `ql.registerHook(...)`, or bound through `ObjectQL.bindHooks` with no runtime, gets no `ctx.title` at all. The row now says so. Text only; nothing an author writes changes, and no hook context changes.
- e4a770d: docs(skills): the `objectstack-ai` skill names the `agent` type's environment-overlay switch by its protocol-18 spelling, `allowEnvironmentOverlay:false` (#22340 S3)
  
  Clause-②: no
  
  `skills/objectstack-ai/SKILL.md`'s "Platform agents — reference only" section said the `agent` type is closed with `allowOrgOverride:false`. That key was renamed to `allowEnvironmentOverlay` in protocol 18 (ADR-0131 D6 retired the per-organization overlay axis, so the key names the one scope it governs; the old key stays on the registry entry schema only as a tombstone that refuses at parse with the new name in its prescription), so the published line now reads `allowEnvironmentOverlay:false`. The value, the `allowRuntimeCreate:false` beside it and the ADR-0063 §2 citation are unchanged; nothing an author writes changes. The same rename is recorded in `AGENTS.md` rule 7 and as header amendment notes on ADR-0005 and ADR-0010, none of which publishes.
- 44cadd3: fix(skills): the automation skill teaches flow value slots as a CEL envelope or a literal and text slots as `{{ }}` holes; the single-brace `{…}` dialect leaves the catalog text
  
  Clause-②: no
  
  The `objectstack-automation` skill no longer lists `{$User.<path>}`, `{NOW()}` / `{TODAY() ± N}` or any other single-brace `{…}` token as a spelling a flow value slot still reads, and the remedies it gives no longer pass through a refused spelling. What the skill now teaches is what the platform accepts:
  
  - A value slot — `assignments.*`, `fields.*`, a `subflow` / `map` `input.*`, a `script` `inputs.*`, a `loop` / `map` `collection`, a notify node's `recipients` / `templateData.*` / `sourceId`, an `http` node's `body`, each CRUD `filter` operand — takes a CEL value envelope `{ dialect: 'cel', source: '…' }` or a literal. A `{…}` token there is refused at `objectstack validate` (`expression-invalid`), `registerFlow` and the executor, naming its CEL spelling.
  - A text slot — notify `title` / `message` / `actionUrl`, screen `title` / `description`, end `message`, `http` `url` and `headers` — renders `{{ }}` holes.
  - The run user is `current_user.id`, guarded as `current_user != null ? current_user.id : null` in a flow that can run without a user; the date macros are `isoDate(today())`, `isoDate(daysFromNow(N))` / `isoDate(daysAgo(N))`, `isoDatetime(now())` and `isoDatetime(addDays(now(), N))`.
  - A CRUD `filter` operand that is a whole-string query placeholder (`{current_user_id}`, `{today}`) passes through to the query engine untouched; an operand that evaluates to `null` refuses the node.
  - A notify `recipients` value is one id, a list, or an envelope that evaluates to one, a list or `null` — a comma-separated string is one recipient.
  
  The `objectstack-query` skill's filters rule names the value-slot judge (`expression-invalid`) in place of the retired lint rule `flow-filter-token-unknown`, and the automation eval set's two expected outputs that spelled a retired token move with the text.
- 197fbe2: docs(skills): both READMEs the package ships install the catalog from `@objectstack/skills` at the installed `@objectstack/spec`'s version, and name the GitHub path only as the `next` channel (#22668)
  
  Clause-②: no
  
  `README.md` (the npm page) and `dist/skills/README.md` (the catalog's front page, copied from the repository's `skills/README.md`) are the two READMEs this package ships. Both now give the same two-step install the docs give: `npm install --save-dev "@objectstack/skills@$(node -p "require('@objectstack/spec/package.json').version")"`, then `npx skills experimental_sync --agent claude-code -y` — the catalog's version is then the installed spec's.
  
  Before: the npm page taught a bare `npm install --save-dev @objectstack/skills`, which on a project depending on `@objectstack/spec` 17.x installs `18.0.0-next.0`, the next major's catalog (the registry's `latest`); its example named `@objectstack/skills@17.7.0`, a version that was never published; and it did not say that the sync skips every skill a `skills add` installed, which is every project `create-objectstack` scaffolded through `18.0.0-next.0`. The catalog's front page still taught `npx skills add objectstack-ai/objectstack/skills …` as the install command for existing projects.
  
  Both pages now state which versions exist (published from `18.0.0-next.0` on; no 17.x, so step 1 answers `ETARGET` there), the update story (bump `@objectstack/skills` with the other `@objectstack/*` packages, then re-run the sync), and the GitHub path once, as the `next` channel: the unreleased `main`, for trying the next version's skills, not for a released project. Nothing under `dist/skills/*/` changes.
- 179f7bf: fix(skills): the `objectstack-data` field-types rule names all five formula `returnType` members, `'currency'` included, and the `currencyConfig` a currency formula carries (#22743)
  
  Clause-②: no
  
  `skills/objectstack-data/rules/field-types.md` taught a formula's `returnType` as the four-member set `'number' | 'text' | 'boolean' | 'date'`, and its formula example said `(no 'currency')`. `@objectstack/spec`'s `FieldSchema.returnType` is the five-member enum `'number' | 'text' | 'boolean' | 'date' | 'currency'`, and a formula whose `returnType` is `'currency'` carries its currency in its own `currencyConfig` — `CurrencyConfigSchema`, the same shape a `currency` field declares; absent, the mode is `dynamic`, the tenant default currency. The `formula` table row and the formula example now both state the five-member set and name `currencyConfig` as the carrier. The example's `CEL — record. prefixes required` comment, which restated the table cell above it, is removed to pay the skill's token ratchet. Nothing is said about how a currency formula renders.
- eed637c: docs(automation): every text that teaches a sender of an inbound `api` hook teaches the timestamped `x-objectstack-signature` form only — `t=<unix seconds>,v1=<hex>`, the HMAC-SHA256 of `<t>.<raw body>` under the flow's secret, refused when `t` is more than 300 seconds from the server clock
  
  Clause-②: no
  
  The inbound hook door has accepted the timestamped form since `signHttpBodyAt` landed in `@objectstack/core`, and it is the only form that stops a captured post from verifying forever; the published teaching still showed the body-only `sha256=<hex>` form. The guidance converges first; the door's refusal of the body-only form is a later change of its own.
  
  - **`@objectstack/skills`.** The `objectstack-automation` skill's Inbound webhook section teaches `t=<unix seconds>,v1=<hex>`: `v1` is the HMAC-SHA256 of `<t>.<raw body>` under the start node's `secret`, and the door refuses a `t` more than 300 seconds from its clock. The body-only form is no longer shown.
  - **`@objectstack/lint`.** The hint of `flow-api-trigger-secret-missing` and its `os explain` entry describe the same form. The rule's id, severity, verdict sentence and judgement are unchanged.
  - The showcase example's comment and the platform checklist's intake recipe sign the same way.
  
  **Nothing to migrate for an author.** A sender that already signs with `signHttpBodyAt` is unchanged. **The outbound contract stays as published:** the messaging outbox and the flow `http` node keep signing body-only (`signHttpBody`) for third-party receivers, and the inbound door's accept set is not changed by this release.
- e9e10fd: docs(skills): the `objectstack-data` indexing rule's partial-index example teaches the rule with an application-shaped index instead of restating the platform's overlay uniqueness key (#23039)
  
  Clause-②: no
  
  `skills/objectstack-data/rules/indexing.md`'s "Access methods and partial indexes" section illustrated a partial index with the platform's own overlay-uniqueness DDL and said that was what `ensureOverlayIndex` runs. The quoted key had four parts; the platform's runtime key has carried a fifth, `bundle_member`, since protocol 18, so the sentence stated something the platform no longer runs. The example is re-cut to an application-shaped partial index — one *active* subscription per account, the coarse `{ fields: ['account_id'] }` declared in metadata and the unique partial form built in a migration — so the rule is taught without restating a platform key that changes on its own schedule. The rule itself is unchanged: declare the coarse index (or none) in metadata, build the partial form as raw SQL in a runtime migration, fall back to a plain index on a dialect that rejects the predicate. Nothing an author writes changes.
- 11d4c5a: docs(skills): the `objectstack-data` lint-rule reference drops `security-external-wider-than-internal`, retired with `externalSharingModel` (#23268)
  
  Clause-②: no
  
  The row named a rule `@objectstack/lint` 18 no longer has, and nothing an author writes changes.
- 713f231: docs(skills): the upgrade skill's preflight re-installs the catalog from `@objectstack/skills` when a 17.x project moves to 18, and both READMEs give the scaffolder's pinned `--copy` sync (#23276)
  
  Clause-②: no
  
  `objectstack-upgrade`'s §0 Preflight gains one step for the skills themselves. A 17.x project's skills were installed with `skills add` from the repository's `main`; their `skills-lock.json` entries read `sourceType: github`, and `experimental_sync` skips them (it prints `Skipped … installed with skills add` and exits 0), so a project that only bumps its packages keeps its 17.x-era skill text. The step removes the eleven `objectstack-*` skills the catalog carried during 17.x (a name not installed is skipped; `--all` when they are the project's only skills), installs `@objectstack/skills` at the installed `@objectstack/spec`'s version, and copies it with `npx skills@1.7.2 experimental_sync --agent claude-code --copy -y` — the command `create-objectstack` runs. The step is paid under the token ratchet by deleting text the same file restates elsewhere; the ceiling is unchanged.
  
  `README.md` (the npm page) and `dist/skills/README.md` (the catalog's front page, copied from the repository's `skills/README.md`) replace the unpinned linked sync (`npx skills experimental_sync --agent claude-code -y`) with that pinned `--copy` spelling and say why: without `--copy` the sync writes links into `node_modules`, which a clone of a project that commits its skills does not have.
- 68e64dd: fix(skills): the automation skill's two reference files write a CRUD `filter` operand as a CEL value envelope or the `{today}` query placeholder; the single-brace `{…}` filter spelling leaves them
  
  Clause-②: no
  
  `skills/objectstack-automation/references/examples-flows.md` and `references/state-machines-and-approvals.md` no longer teach `'{TODAY()}'`, `'{TODAY() + N}'` or `'{record.id}'` at an `update_record` filter operand — spellings the platform refuses (`expression-invalid`) at `objectstack validate`, `registerFlow` and the executor, so an author who copied the example got a refused node. The examples now write what the platform accepts: the query placeholder `'{today}'` for today's date, a CEL value envelope `{ dialect: 'cel', source: 'isoDate(daysFromNow(N))' }` for a one-day window at a date offset, and `{ dialect: 'cel', source: 'record.id' }` for the triggering record's id. The prose names the CEL value envelope where it named a template token (and no longer says a CEL envelope is compared as a literal at a filter operand), and the time-word cheat sheet names the CEL envelope and the `{{ }}` text hole where it named the retired `{…}` template.
- 46ca793: docs(skills): the `objectstack-ui` pages rule says what a page type, template and region name run (#23610)
  
  Clause-②: no
  
  `skills/objectstack-ui/rules/pages.md` taught `home` as the app's landing page, `utility` as a floating utility panel, templates `two-column` / `single-column` and regions `left_sidebar` / `right_sidebar`, and `kind: 'jsx'` as a live alias of `html` — none of which the console draws or the spec accepts. The rule now states the declared contract: `home` is the widest region page and not a landing (an app opens on its first navigation item; `isDefault` on it is refused), `utility` is a narrow inline region page with no floating or docked shell slot, `template` is one of `default`, `header-sidebar-main`, `three-column` or `dashboard` with the regions each one places (`sidebar` left, `aside` right; `full-width` retired), a region the template does not place or a second region for a filled slot is refused at its `name`, and `kind: 'jsx'` is refused with the prescription `html`. Skill text only; nothing an author writes changes.
- 5477020: docs(skills): the `objectstack-data` security rule states a grant's uniqueness as the declared `unique: 'organization'` index holds it, in place of the retired `permission_set_id` column (#23615)
  
  Clause-②: no
  
  `skills/objectstack-data/rules/security.md`'s grant paragraph closed with "`permission_set_id` is a legacy column: do not write it." The grant object `sys_user_permission_set` no longer declares that column, so a write naming it is refused `400 INVALID_FIELD` as an undeclared field, and the sentence taught an AI author a key the declared shape does not have. The sentence is replaced by the rule the declared shape holds: one grant per user, set and organization, enforced by the join object's `unique: 'organization'` index on (`user_id`, `permission_set`, `organization_id`). The by-name reference — `permission_set` takes the set's `name` — and its refusals are unchanged. No behaviour changes; nothing an author writes changes.
- b711056: docs(skills): the `objectstack-ui` navigation rule states the derived record surface per flow — viewing routes to a page, creating or editing opens a modal bounded on desktop and full-screen on mobile, a light record uses a drawer (#23753)
  
  Clause-②: no
  
  `skills/objectstack-ui/rules/navigation.md`'s Surface bullet said a field-heavy object opens create/edit/detail as a full page and that mobile always pages. The platform's derivation (`deriveRecordFlowSurface` in `@objectstack/spec`) routes only the `view` flow to a page; the create, edit and child task flows never route — a field-heavy record, or any record on mobile, opens them in a modal that is bounded on desktop and full-screen on mobile, and a light record on desktop opens every flow in a drawer. The bullet now states that mapping and names the override only where the spec declares it: `navigation.mode` on the list view (`navigation` is not an object key). Text only; nothing an author writes changes.
- 2fdfb5d: docs(skills): the `objectstack-data` datasources rule states that `default` is host-reserved — the host connects it from `OS_DATABASE_URL`, and a stack that declares a datasource named `default` is refused (#23768)
  
  Clause-②: no
  
  `skills/objectstack-data/rules/datasources.md`'s opening paragraph read "Most apps need only the `default` datasource; declare more to read/write a separate or external database." "Declare more" implied that `default` is declared too, and a stack whose `datasources` collection carries an entry named `default` is refused at `defineStack`, `os validate`, publish and boot: the host declares and connects `default` itself. The sentence is replaced by the rule the spec and runtime hold: `default` is host-reserved, the host connects it from `OS_DATABASE_URL`, a stack that declares a datasource named `default` is refused, and a datasource is declared under its own name only to read/write a separate or external database. The added words are paid for inside the same file by deleting two restatements of the field reference: "`external` settings are required when `schemaMode !== 'managed'`" (the schema refuses the omission itself) and "Set `autoConnect: true` to force a live connection" (the auto-connect list two lines above already names it). No behaviour changes; nothing an author writes changes.
- 49700e4: docs(skills): the `objectstack-api` skill stops teaching an app to mount routes on `http.server` — an app declares `apis:`, computes in a flow, and registers code as a stack function or a connector (#23787)
  
  Clause-②: no
  
  `skills/objectstack-api/SKILL.md`'s decision table sent an endpoint that needs code to an imperative `http.server` mount on `kernel:ready`, and its "Code routes" section taught that mount. Ruling C′ item 2 on #23128 retired the mount as an app-author surface: the `http.server` service is the platform plugins' own door-building primitive. The table now points code at a `type: 'flow'` endpoint whose `script` node runs a stack function (`defineStack({ functions })`) or whose `connector_action` node calls a declared connector, names the inbound `type: 'api'` flow hook for a webhook signed with ObjectStack's own `x-objectstack-signature`, and states the three cases that have no app surface today (a third-party callback verified by its own signature over the raw body, a streaming response, a protocol the platform does not speak) instead of inventing one. The "Code routes" section is deleted, and eval 3 expects that answer. Skill text only; nothing an author writes changes.
- f1c0b57: docs(skills): `objectstack-data` and `objectstack-formula` state that `previous` is `null` on insert — `previous == null` judges an insert, a column read off it there faults, and only a write to an existing row whose prior state is not in hand leaves it unbound (#23983)
  
  Clause-②: no
  
  `skills/objectstack-data/references/data-hooks.md` and `skills/objectstack-formula/SKILL.md` said `previous` is unbound on insert events and told authors to write insert-event conditions over `record` alone. Since `@objectstack/objectql` binds `previous` to `null` on insert in validation rules and declarative hook conditions (the binding a flow's start condition already had), that text was false: `previous == null || …` judges an insert and `previous != null && …` skips one; only a column read off `previous` on insert (`previous.status`) still has no value and still fails the write, and only a write to an existing row whose prior state is not in hand leaves `previous` unbound, failing closed. The bullet, the scope-table row, the abort note and the legacy-translation note now state that binding and the `null` guard; the `record`-alone advice stays correct and is no longer presented as the rule. Text only; nothing an author writes changes, and a hook's `ctx.previous` is unchanged.
- 53ef752: docs(skills): `objectstack-api` states that a public form's submit is authorized by the form's own `publicFormGrant`, and that the `guest_portal` name on the submit context admits nothing and needs no permission set (#24239)
  
  Clause-②: no
  
  `skills/objectstack-api/SKILL.md` described the anonymous form endpoints as running under a synthetic `{ permissions: ['guest_portal'], anonymous: true }` execution context and named nothing else, so an author reading it inferred that a `guest_portal` permission set authorizes the submit and declared one, or concluded that the form falls open without one. Neither is true: the submit is authorized by the form's own declaration (ADR-0056 Option A) — the route hands the engine a `publicFormGrant` scoped to the form's target object, which admits the create and the read-back of the row it made and nothing else, decided before any permission set resolves. The `guest_portal` name on the context admits nothing; where a deployment registers a set under it, that set only feeds the grant's result masker. The passage now says so, matching `content/docs/ui/public-data-collection.mdx` and the `registerFormEndpoints` docstring in `@objectstack/rest`. Text only; nothing an author writes changes, and the form routes' behaviour is unchanged.

## 18.0.0-next.5

No changes in this release.

## 18.0.0-next.4

### Patch Changes

- f1c0b57: docs(skills): `objectstack-data` and `objectstack-formula` state that `previous` is `null` on insert — `previous == null` judges an insert, a column read off it there faults, and only a write to an existing row whose prior state is not in hand leaves it unbound (#23983)
  
  Clause-②: no
  
  `skills/objectstack-data/references/data-hooks.md` and `skills/objectstack-formula/SKILL.md` said `previous` is unbound on insert events and told authors to write insert-event conditions over `record` alone. Since `@objectstack/objectql` binds `previous` to `null` on insert in validation rules and declarative hook conditions (the binding a flow's start condition already had), that text was false: `previous == null || …` judges an insert and `previous != null && …` skips one; only a column read off `previous` on insert (`previous.status`) still has no value and still fails the write, and only a write to an existing row whose prior state is not in hand leaves `previous` unbound, failing closed. The bullet, the scope-table row, the abort note and the legacy-translation note now state that binding and the `null` guard; the `record`-alone advice stays correct and is no longer presented as the rule. Text only; nothing an author writes changes, and a hook's `ctx.previous` is unchanged.
- 53ef752: docs(skills): `objectstack-api` states that a public form's submit is authorized by the form's own `publicFormGrant`, and that the `guest_portal` name on the submit context admits nothing and needs no permission set (#24239)
  
  Clause-②: no
  
  `skills/objectstack-api/SKILL.md` described the anonymous form endpoints as running under a synthetic `{ permissions: ['guest_portal'], anonymous: true }` execution context and named nothing else, so an author reading it inferred that a `guest_portal` permission set authorizes the submit and declared one, or concluded that the form falls open without one. Neither is true: the submit is authorized by the form's own declaration (ADR-0056 Option A) — the route hands the engine a `publicFormGrant` scoped to the form's target object, which admits the create and the read-back of the row it made and nothing else, decided before any permission set resolves. The `guest_portal` name on the context admits nothing; where a deployment registers a set under it, that set only feeds the grant's result masker. The passage now says so, matching `content/docs/ui/public-data-collection.mdx` and the `registerFormEndpoints` docstring in `@objectstack/rest`. Text only; nothing an author writes changes, and the form routes' behaviour is unchanged.

## 18.0.0-next.3

### Patch Changes

- 46ca793: docs(skills): the `objectstack-ui` pages rule says what a page type, template and region name run (#23610)
  
  Clause-②: no
  
  `skills/objectstack-ui/rules/pages.md` taught `home` as the app's landing page, `utility` as a floating utility panel, templates `two-column` / `single-column` and regions `left_sidebar` / `right_sidebar`, and `kind: 'jsx'` as a live alias of `html` — none of which the console draws or the spec accepts. The rule now states the declared contract: `home` is the widest region page and not a landing (an app opens on its first navigation item; `isDefault` on it is refused), `utility` is a narrow inline region page with no floating or docked shell slot, `template` is one of `default`, `header-sidebar-main`, `three-column` or `dashboard` with the regions each one places (`sidebar` left, `aside` right; `full-width` retired), a region the template does not place or a second region for a filled slot is refused at its `name`, and `kind: 'jsx'` is refused with the prescription `html`. Skill text only; nothing an author writes changes.
- b711056: docs(skills): the `objectstack-ui` navigation rule states the derived record surface per flow — viewing routes to a page, creating or editing opens a modal bounded on desktop and full-screen on mobile, a light record uses a drawer (#23753)
  
  Clause-②: no
  
  `skills/objectstack-ui/rules/navigation.md`'s Surface bullet said a field-heavy object opens create/edit/detail as a full page and that mobile always pages. The platform's derivation (`deriveRecordFlowSurface` in `@objectstack/spec`) routes only the `view` flow to a page; the create, edit and child task flows never route — a field-heavy record, or any record on mobile, opens them in a modal that is bounded on desktop and full-screen on mobile, and a light record on desktop opens every flow in a drawer. The bullet now states that mapping and names the override only where the spec declares it: `navigation.mode` on the list view (`navigation` is not an object key). Text only; nothing an author writes changes.
- 2fdfb5d: docs(skills): the `objectstack-data` datasources rule states that `default` is host-reserved — the host connects it from `OS_DATABASE_URL`, and a stack that declares a datasource named `default` is refused (#23768)
  
  Clause-②: no
  
  `skills/objectstack-data/rules/datasources.md`'s opening paragraph read "Most apps need only the `default` datasource; declare more to read/write a separate or external database." "Declare more" implied that `default` is declared too, and a stack whose `datasources` collection carries an entry named `default` is refused at `defineStack`, `os validate`, publish and boot: the host declares and connects `default` itself. The sentence is replaced by the rule the spec and runtime hold: `default` is host-reserved, the host connects it from `OS_DATABASE_URL`, a stack that declares a datasource named `default` is refused, and a datasource is declared under its own name only to read/write a separate or external database. The added words are paid for inside the same file by deleting two restatements of the field reference: "`external` settings are required when `schemaMode !== 'managed'`" (the schema refuses the omission itself) and "Set `autoConnect: true` to force a live connection" (the auto-connect list two lines above already names it). No behaviour changes; nothing an author writes changes.
- 49700e4: docs(skills): the `objectstack-api` skill stops teaching an app to mount routes on `http.server` — an app declares `apis:`, computes in a flow, and registers code as a stack function or a connector (#23787)
  
  Clause-②: no
  
  `skills/objectstack-api/SKILL.md`'s decision table sent an endpoint that needs code to an imperative `http.server` mount on `kernel:ready`, and its "Code routes" section taught that mount. Ruling C′ item 2 on #23128 retired the mount as an app-author surface: the `http.server` service is the platform plugins' own door-building primitive. The table now points code at a `type: 'flow'` endpoint whose `script` node runs a stack function (`defineStack({ functions })`) or whose `connector_action` node calls a declared connector, names the inbound `type: 'api'` flow hook for a webhook signed with ObjectStack's own `x-objectstack-signature`, and states the three cases that have no app surface today (a third-party callback verified by its own signature over the raw body, a streaming response, a protocol the platform does not speak) instead of inventing one. The "Code routes" section is deleted, and eval 3 expects that answer. Skill text only; nothing an author writes changes.

## 18.0.0-next.2

### Patch Changes

- 11d4c5a: docs(skills): the `objectstack-data` lint-rule reference drops `security-external-wider-than-internal`, retired with `externalSharingModel` (#23268)
  
  Clause-②: no
  
  The row named a rule `@objectstack/lint` 18 no longer has, and nothing an author writes changes.
- 5477020: docs(skills): the `objectstack-data` security rule states a grant's uniqueness as the declared `unique: 'organization'` index holds it, in place of the retired `permission_set_id` column (#23615)
  
  Clause-②: no
  
  `skills/objectstack-data/rules/security.md`'s grant paragraph closed with "`permission_set_id` is a legacy column: do not write it." The grant object `sys_user_permission_set` no longer declares that column, so a write naming it is refused `400 INVALID_FIELD` as an undeclared field, and the sentence taught an AI author a key the declared shape does not have. The sentence is replaced by the rule the declared shape holds: one grant per user, set and organization, enforced by the join object's `unique: 'organization'` index on (`user_id`, `permission_set`, `organization_id`). The by-name reference — `permission_set` takes the set's `name` — and its refusals are unchanged. No behaviour changes; nothing an author writes changes.

## 18.0.0-next.1

### Patch Changes

- 44cadd3: fix(skills): the automation skill teaches flow value slots as a CEL envelope or a literal and text slots as `{{ }}` holes; the single-brace `{…}` dialect leaves the catalog text
  
  Clause-②: no
  
  The `objectstack-automation` skill no longer lists `{$User.<path>}`, `{NOW()}` / `{TODAY() ± N}` or any other single-brace `{…}` token as a spelling a flow value slot still reads, and the remedies it gives no longer pass through a refused spelling. What the skill now teaches is what the platform accepts:
  
  - A value slot — `assignments.*`, `fields.*`, a `subflow` / `map` `input.*`, a `script` `inputs.*`, a `loop` / `map` `collection`, a notify node's `recipients` / `templateData.*` / `sourceId`, an `http` node's `body`, each CRUD `filter` operand — takes a CEL value envelope `{ dialect: 'cel', source: '…' }` or a literal. A `{…}` token there is refused at `objectstack validate` (`expression-invalid`), `registerFlow` and the executor, naming its CEL spelling.
  - A text slot — notify `title` / `message` / `actionUrl`, screen `title` / `description`, end `message`, `http` `url` and `headers` — renders `{{ }}` holes.
  - The run user is `current_user.id`, guarded as `current_user != null ? current_user.id : null` in a flow that can run without a user; the date macros are `isoDate(today())`, `isoDate(daysFromNow(N))` / `isoDate(daysAgo(N))`, `isoDatetime(now())` and `isoDatetime(addDays(now(), N))`.
  - A CRUD `filter` operand that is a whole-string query placeholder (`{current_user_id}`, `{today}`) passes through to the query engine untouched; an operand that evaluates to `null` refuses the node.
  - A notify `recipients` value is one id, a list, or an envelope that evaluates to one, a list or `null` — a comma-separated string is one recipient.
  
  The `objectstack-query` skill's filters rule names the value-slot judge (`expression-invalid`) in place of the retired lint rule `flow-filter-token-unknown`, and the automation eval set's two expected outputs that spelled a retired token move with the text.
- 197fbe2: docs(skills): both READMEs the package ships install the catalog from `@objectstack/skills` at the installed `@objectstack/spec`'s version, and name the GitHub path only as the `next` channel (#22668)
  
  Clause-②: no
  
  `README.md` (the npm page) and `dist/skills/README.md` (the catalog's front page, copied from the repository's `skills/README.md`) are the two READMEs this package ships. Both now give the same two-step install the docs give: `npm install --save-dev "@objectstack/skills@$(node -p "require('@objectstack/spec/package.json').version")"`, then `npx skills experimental_sync --agent claude-code -y` — the catalog's version is then the installed spec's.
  
  Before: the npm page taught a bare `npm install --save-dev @objectstack/skills`, which on a project depending on `@objectstack/spec` 17.x installs `18.0.0-next.0`, the next major's catalog (the registry's `latest`); its example named `@objectstack/skills@17.7.0`, a version that was never published; and it did not say that the sync skips every skill a `skills add` installed, which is every project `create-objectstack` scaffolded through `18.0.0-next.0`. The catalog's front page still taught `npx skills add objectstack-ai/objectstack/skills …` as the install command for existing projects.
  
  Both pages now state which versions exist (published from `18.0.0-next.0` on; no 17.x, so step 1 answers `ETARGET` there), the update story (bump `@objectstack/skills` with the other `@objectstack/*` packages, then re-run the sync), and the GitHub path once, as the `next` channel: the unreleased `main`, for trying the next version's skills, not for a released project. Nothing under `dist/skills/*/` changes.
- 713f231: docs(skills): the upgrade skill's preflight re-installs the catalog from `@objectstack/skills` when a 17.x project moves to 18, and both READMEs give the scaffolder's pinned `--copy` sync (#23276)
  
  Clause-②: no
  
  `objectstack-upgrade`'s §0 Preflight gains one step for the skills themselves. A 17.x project's skills were installed with `skills add` from the repository's `main`; their `skills-lock.json` entries read `sourceType: github`, and `experimental_sync` skips them (it prints `Skipped … installed with skills add` and exits 0), so a project that only bumps its packages keeps its 17.x-era skill text. The step removes the eleven `objectstack-*` skills the catalog carried during 17.x (a name not installed is skipped; `--all` when they are the project's only skills), installs `@objectstack/skills` at the installed `@objectstack/spec`'s version, and copies it with `npx skills@1.7.2 experimental_sync --agent claude-code --copy -y` — the command `create-objectstack` runs. The step is paid under the token ratchet by deleting text the same file restates elsewhere; the ceiling is unchanged.
  
  `README.md` (the npm page) and `dist/skills/README.md` (the catalog's front page, copied from the repository's `skills/README.md`) replace the unpinned linked sync (`npx skills experimental_sync --agent claude-code -y`) with that pinned `--copy` spelling and say why: without `--copy` the sync writes links into `node_modules`, which a clone of a project that commits its skills does not have.
- 68e64dd: fix(skills): the automation skill's two reference files write a CRUD `filter` operand as a CEL value envelope or the `{today}` query placeholder; the single-brace `{…}` filter spelling leaves them
  
  Clause-②: no
  
  `skills/objectstack-automation/references/examples-flows.md` and `references/state-machines-and-approvals.md` no longer teach `'{TODAY()}'`, `'{TODAY() + N}'` or `'{record.id}'` at an `update_record` filter operand — spellings the platform refuses (`expression-invalid`) at `objectstack validate`, `registerFlow` and the executor, so an author who copied the example got a refused node. The examples now write what the platform accepts: the query placeholder `'{today}'` for today's date, a CEL value envelope `{ dialect: 'cel', source: 'isoDate(daysFromNow(N))' }` for a one-day window at a date offset, and `{ dialect: 'cel', source: 'record.id' }` for the triggering record's id. The prose names the CEL value envelope where it named a template token (and no longer says a CEL envelope is compared as a literal at a filter operand), and the time-word cheat sheet names the CEL envelope and the `{{ }}` text hole where it named the retired `{…}` template.

## 18.0.0-next.0

### Minor Changes

- 165587e: New published package `@objectstack/skills`: the ObjectStack skills catalog (`skills/**` of the repository), shipped in the changeset `fixed` group so it always carries the version of the `@objectstack/*` packages it teaches. Its build copies the catalog into `dist/skills/<skill>/…` byte for byte (the layout the skills CLI's `experimental_sync` reads from `node_modules`), and `files` lists only that tree. The repository's `skills/**` stays the one source of truth and the documented `next` channel; nothing a consumer writes changes.
  
  `@objectstack/spec`: `llms.txt`'s package-ecosystem count reads 69 with `@objectstack/skills` joining the scope.

### Patch Changes

- e4a770d: docs(skills): the `objectstack-ai` skill names the `agent` type's environment-overlay switch by its protocol-18 spelling, `allowEnvironmentOverlay:false` (#22340 S3)
  
  Clause-②: no
  
  `skills/objectstack-ai/SKILL.md`'s "Platform agents — reference only" section said the `agent` type is closed with `allowOrgOverride:false`. That key was renamed to `allowEnvironmentOverlay` in protocol 18 (ADR-0131 D6 retired the per-organization overlay axis, so the key names the one scope it governs; the old key stays on the registry entry schema only as a tombstone that refuses at parse with the new name in its prescription), so the published line now reads `allowEnvironmentOverlay:false`. The value, the `allowRuntimeCreate:false` beside it and the ADR-0063 §2 citation are unchanged; nothing an author writes changes. The same rename is recorded in `AGENTS.md` rule 7 and as header amendment notes on ADR-0005 and ADR-0010, none of which publishes.
- 179f7bf: fix(skills): the `objectstack-data` field-types rule names all five formula `returnType` members, `'currency'` included, and the `currencyConfig` a currency formula carries (#22743)
  
  Clause-②: no
  
  `skills/objectstack-data/rules/field-types.md` taught a formula's `returnType` as the four-member set `'number' | 'text' | 'boolean' | 'date'`, and its formula example said `(no 'currency')`. `@objectstack/spec`'s `FieldSchema.returnType` is the five-member enum `'number' | 'text' | 'boolean' | 'date' | 'currency'`, and a formula whose `returnType` is `'currency'` carries its currency in its own `currencyConfig` — `CurrencyConfigSchema`, the same shape a `currency` field declares; absent, the mode is `dynamic`, the tenant default currency. The `formula` table row and the formula example now both state the five-member set and name `currencyConfig` as the carrier. The example's `CEL — record. prefixes required` comment, which restated the table cell above it, is removed to pay the skill's token ratchet. Nothing is said about how a currency formula renders.
- eed637c: docs(automation): every text that teaches a sender of an inbound `api` hook teaches the timestamped `x-objectstack-signature` form only — `t=<unix seconds>,v1=<hex>`, the HMAC-SHA256 of `<t>.<raw body>` under the flow's secret, refused when `t` is more than 300 seconds from the server clock
  
  Clause-②: no
  
  The inbound hook door has accepted the timestamped form since `signHttpBodyAt` landed in `@objectstack/core`, and it is the only form that stops a captured post from verifying forever; the published teaching still showed the body-only `sha256=<hex>` form. The guidance converges first; the door's refusal of the body-only form is a later change of its own.
  
  - **`@objectstack/skills`.** The `objectstack-automation` skill's Inbound webhook section teaches `t=<unix seconds>,v1=<hex>`: `v1` is the HMAC-SHA256 of `<t>.<raw body>` under the start node's `secret`, and the door refuses a `t` more than 300 seconds from its clock. The body-only form is no longer shown.
  - **`@objectstack/lint`.** The hint of `flow-api-trigger-secret-missing` and its `os explain` entry describe the same form. The rule's id, severity, verdict sentence and judgement are unchanged.
  - The showcase example's comment and the platform checklist's intake recipe sign the same way.
  
  **Nothing to migrate for an author.** A sender that already signs with `signHttpBodyAt` is unchanged. **The outbound contract stays as published:** the messaging outbox and the flow `http` node keep signing body-only (`signHttpBody`) for third-party receivers, and the inbound door's accept set is not changed by this release.
- e9e10fd: docs(skills): the `objectstack-data` indexing rule's partial-index example teaches the rule with an application-shaped index instead of restating the platform's overlay uniqueness key (#23039)
  
  Clause-②: no
  
  `skills/objectstack-data/rules/indexing.md`'s "Access methods and partial indexes" section illustrated a partial index with the platform's own overlay-uniqueness DDL and said that was what `ensureOverlayIndex` runs. The quoted key had four parts; the platform's runtime key has carried a fifth, `bundle_member`, since protocol 18, so the sentence stated something the platform no longer runs. The example is re-cut to an application-shaped partial index — one *active* subscription per account, the coarse `{ fields: ['account_id'] }` declared in metadata and the unique partial form built in a migration — so the rule is taught without restating a platform key that changes on its own schedule. The rule itself is unchanged: declare the coarse index (or none) in metadata, build the partial form as raw SQL in a runtime migration, fall back to a plain index on a dialect that rejects the predicate. Nothing an author writes changes.
