# @objectstack/plugin-audit

## 19.1.0

### Minor Changes

- f6406c8: feat(auth)!: an OIDC provider may declare `linkByIdentity`; an explicit link checks the address, and plugin-auth owns `allowDifferentEmails`
  
  Clause-②: yes (narrowing)
  Metadata-protocol: added
  Skills-docs: none — no skill under `skills/` teaches account linking, `accountLinking` or `/link-social`; content/docs/permissions/sso.mdx and content/docs/kernel/runtime-services/audit-service.mdx are updated in this change
  
  An `oidcProviders` entry (`OidcProviderConfig`) may now carry `linkByIdentity: true` (ADR-0166 D1). Such a provider identifies a person by the provider's own account id rather than by an email address — an enterprise IM directory whose address is missing, unverified or a placeholder. It reaches a person only through a binding the person made while signed in:
  
  ```ts
  oidcProviders: [
    {
      providerId: 'corp_im',
      name: 'Corp IM',
      clientId: '…',
      clientSecret: '…',
      discoveryUrl: 'https://im.example.com/.well-known/openid-configuration',
      linkByIdentity: true,
      disableSignUp: true, // required with linkByIdentity
    },
  ],
  ```
  
  - **Only an explicit link binds.** A signed-in person's `link-social` (redirect form) binds the provider's account id to them whatever address the provider reports, and the person's own address is left as it was. A sign-in through the provider with no binding is refused: with `account_not_linked` when its address matches an account (even a verified one the provider vouches for), and with `signup_disabled` when it matches no one.
  - **Auto-trusted.** A declaring provider joins `accountLinking.trustedProviders`.
  - **Refused at start.** `linkByIdentity` without `disableSignUp: true`, a non-boolean `linkByIdentity`, `linkByIdentity` on the platform IdP (`objectstack-cloud`), a declaring provider id that more than one `oidcProviders` entry carries, and a declaring provider id that is also a `socialProviders` key are refused when the auth manager is built and when a config patch is applied.
  
  **BREAKING** accept-set narrowing of plugin-auth's account linking, for hosts and API callers:
  
  1. **`account.accountLinking.allowDifferentEmails` is refused at any value.** plugin-auth now pins it to `true` and enforces the address rule itself, so a host that sets it (even to `false`) fails at start with an error naming ADR-0166 D1 rule 3.
  2. **An explicit link through a provider that does not declare `linkByIdentity` must report the account's own address.** The check runs on every `link-account`, case-insensitively, and fails closed: a different address is refused with `email_does_not_match`, a missing or empty address with `email_does_not_match`, and an unreadable OAuth state or stored address with `validation_failed`. Before, a host that set `allowDifferentEmails: true` let any provider bind an account under a different address. The address is compared before the vendor's trust check, so a link that is both of another address and not vouched for now answers `email_does_not_match` where it answered `unable_to_link_account`.
  3. **The id-token form of `POST /link-social` (a body with `idToken`) is refused** with 400 `ACCOUNT_LINK_ID_TOKEN_REFUSED`, for every provider, over HTTP and through `auth.api.linkSocialAccount`. The vendor's id-token link never runs the address check, so it cannot be kept. The redirect form (no `idToken`) is unchanged.
  
  **Audit.** A binding writes `identity_linked` when an account row of a social or OIDC provider is created, and `identity_unlinked` when a person removes one through `/unlink-account`; both are `sys_audit_log` rows on the person (`sys_user`), in the `auth_events` filter.
  
  Migration (host code, not metadata):
  
  - `account: { accountLinking: { allowDifferentEmails: … } }` → remove the key. If it was there so that a provider with unreliable addresses could bind, declare `linkByIdentity: true` and `disableSignUp: true` on that provider's `oidcProviders` entry instead. A built-in `socialProviders` provider or an SSO connection has no replacement: through those, a link must carry the account's own address.
  - `POST /link-social` with `{ provider, idToken: { token, … } }` → send `{ provider, callbackURL }` and follow the redirect it returns.
  
  <!-- adr-0087: not-required (no-migration-prescription) no metadata an author writes is refused or rewritten: `linkByIdentity` is a new optional key, and what narrows is host code (`account.accountLinking`, a better-auth option that no Zod schema or stored row carries) and an HTTP request body, neither of which `objectstack migrate meta` can reach -->

### Patch Changes

- e0afdad: fix(setup): the audit log opens on people's actions, the unused time zone field is hidden, and settings help leads with a plain sentence
  
  - Audit log: the default view is now "People's actions" (rows with a user). Rows a service or the system wrote are listed by "All, including system events", the view switcher being the toggle (ADR-0047 §3.4a). Nothing is deleted or hidden from the API.
  - Business unit and Organization: the Timezone field is hidden from forms and lists. The column stays; the organization's working timezone is set under Settings → Localization.
  - Authentication, Access policy and Localization: the help of five fields (allowed IP ranges twice, timezone, language, currency) opens with what the field does, and names the standard and its example after it.
  
  Clause-②: no
- f4c6c63: fix(objectql): a stalled connection no longer hangs the taking of a database session lock
  
  Clause-②: no
  Metadata-protocol: none
  
  The database session lock (the schema-migration lock and the audit seal lock ride on it) already gave a held lock's session `DATABASE_SESSION_LOCK_ANSWER_MS` (10 s) to answer its liveness probe, its unlock and its close. The statements sent to TAKE the lock had no bound, so a connection stalled half-open (no reply and no reset) hung the sealer pass, an `os migrate audit-* --apply` run or a migrator before it held anything, silently and for good.
  
  Each of those statements now gets the same 10 s: the run's marker, the try, the check that the run already holds the lock on that database, and Postgres's `lock_timeout` setting. The blocking wait keeps its own timeout, which the database still decides (`lock_timeout` on Postgres, `GET_LOCK`'s whole seconds on MySQL), and is bounded on top of it by that wait plus 10 s.
  
  A statement the session leaves unanswered is read as "not taken": the session is closed, nothing runs under the lock, and the taker fails with a line naming the stalled connection and the statement, for example `The Postgres session opened to take the lock 'objectstack:audit-seal' stopped answering: the try for the lock had no answer after 10000 ms, ...`. It is never read as free, never as held by another session, and never as the caller's wait refusal. The sealer logs the failed pass at `error` and writes no checkpoint; `os migrate audit-* --apply` and `os migrate apply` print the line and exit non-zero.
  
  A live session answers each statement in milliseconds, so it waits exactly as long as before. Nothing an author can write changes, and no export is added or changed.
- ba75be8: fix(plugin-audit): an activity summary stores a rich text, html or markdown change as plain text
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A tracked change to a `richtext`, `html` or `markdown` field used to land in `sys_activity.summary` as raw markup, so an API reader, a notice or an AI answer reading the summary saw tags and markdown syntax. The summary sentence is now composed from the words a reader sees: tags and syntax out, line breaks kept, and a value that reads as nothing (an empty paragraph) as the existing empty marker `∅`; a milestone sentence interpolates a rich token the same way, and one that reads as nothing interpolates nothing. The reading is chosen by the field's declared type; a `textarea` holding markup-shaped text keeps it. The stored summary code keeps each side's value as written, so the console, which reads that side once when it draws the change, still draws it once.
  
  The plain-text reading objectui's change line already used (`fieldValuePlainText`, with `htmlToPlainText`, `markdownToPlainText` and `PLAIN_TEXT_READING_OF_TYPE`) moves to `@objectstack/spec/data`, so the summary and the console's change line take the same reading, each exactly once. `@object-ui/plugin-detail` re-exports it from there under the same names.
  
  Rows written before this change are not rewritten.
- 7d8a50a: feat(approvals): an approval request carries the prior values and the reading of the record as it opened, served as the snapshot is
  
  Clause-②: yes
  Metadata-protocol: none
  
  `sys_approval_request` gains `prior_values_json` (ADR-0019 R3 and R8): the values the fields the run's triggering update changed held before that update, the record as the request opened, and the record as the request was sent back. The approval request row (`ApprovalRequestRow`) serves them as `prior_values`, `opening_reading` and `send_back_reading`. `prior_values` is `null` when the request holds none (the run was not started by an update of this record) and absent on a request opened before the column; `{}` is an update that changed nothing the set holds, or, as served, a set every field of which is withheld from the reader. Each value is narrowed per reader by the same field-level answer as the snapshot (`payload`), on the generic data door as on the approvals door: `prior_values_json` is served under the reader's field-level redaction on every read, whatever columns the read projects. Prior values are withheld whenever the reader's field answer is unavailable: on both doors, a reader for whom no field-level answer can be had, or whose redaction fails, is served none of the three; a system read is served them whole.
  
  The description of `payload_json` now says what it is: the run's own copy of the record, taken when the run started and the same on every request of the run. At a later step or round the record as that request opened is `opening_reading`.
  
  Every place that guarded the snapshot column alone now guards `prior_values_json` with it. On the generic data door, a reader withheld a field of the subject record who filters, sorts, searches or groups requests by `prior_values_json` is refused with `PERMISSION_DENIED` / 403, as for `payload_json`; the refusal names the column the query named. A query over the prior values follows the same withholding rule as their serving: a non-system reader for whom no field-level answer can be had is refused it the same way, while a query naming only `payload_json` is judged as before and a system read is not judged. The approvals door's `listRequests` and `getRequest` narrow the three readings per reader with the snapshot. `@objectstack/plugin-audit` omits `prior_values_json` from the audit log and activity copies of a request, as it omits `payload_json` (`SIDE_COPY_COLUMNS`).
  
  What a request writes, and when. The first request of an approval takes the prior values from the update that started its run: the fields that save changed, without the status field the approval mirrors onto, formula, summary and autonumber fields, credential-class and `internal` fields, and the engine's stamps. A request opened in a `subflow` under that run holds them too. A run started by a create, a manual submit, an action, an API call, a schedule, or a `map` item over another record holds none (`null`). Every later step and every later round of the same approval carries the set: each opening carries the sets of every earlier request of the approval merged, a field held on more than one keeping its earliest-held value, so a revision's growth reaches the next round whichever step the resubmission re-enters. Each request keeps its own reading of the stored record as it opens. A send-back keeps the reading as the revise window opens, and a resubmit or a recall from the window adds each field first changed inside the window, with the value it held when the window opened. A value the set already holds never changes. Nothing is restored yet: these values are recorded and served only.
- 0302b6c: Clause-②: yes
  Metadata-protocol: none
  
  An agent run's write can now be told apart from a chat's in the audit log (ADR-0164 D6). `ExecutionContext.performedBy` gains an optional `runId`: the id of the run record the server opened when a person ran an agent on a record, set beside `agentId` and never for a chat turn. The engine copies it to hooks as `HookContext.provenance.performedByRunId`, and the record-write audit writer records it as `sys_audit_log.metadata.agent_run_id`, only when the in-product agent is the recorded performer (the same rule as `conversation_id`); the action-invocation, data-export and dataset-query rows carry it by the same shared rule, and a lowered hook body sees it on `ctx.provenance` like the other marks. `performedBy.agentId`'s contract text now covers an agent run as well as a chat. Nothing changes for a write without `runId`, and an OAuth client row never carries it. No producer in this repository sets `runId` yet; the hosted agent run is the first.
- 3f55ac0: fix(plugin-audit): an audit log entry page whose values are held back says so
  
  Clause-②: no
  Metadata-protocol: none
  
  The `sys_audit_log` entry page (`sys_audit_log_detail`) now shows an info banner on a create, update or delete row that is served with neither `old_value` nor `new_value`. That is the row the ledger's read gate serves when the object it is about is not available in this environment: its values are withheld, the Changes section is then empty and hidden, and the Old / New columns of the "Changes to the same record" list are blank. The banner carries the same sentence as the Setup Audit Log drawer: the object is not available in this environment, so the values recorded on this row are not shown, and they remain stored in the audit log. It names no value, and every row served with its values (a create row's `null` old value included, and a row narrowed by field permissions) renders as before.
  
  The banner is drawn on the authored full page, which the Console uses on desktop widths. On a phone, and in a drawer or split pane, the Console draws the standard record page, which does not carry it.
- d3a5b8f: fix(plugin-audit): a record's activity row now names the agent and the run when an AI employee writes back
  
  Clause-②: no
  Metadata-protocol: none
  
  When an agent run wrote to a record, its compliance row in `sys_audit_log` named the agent (`performed_by`), the account it ran as (`on_behalf_of`) and the run (`agent_run_id`), but the `sys_activity` row the record's activity feed reads named only the account. The feed credited the write to the signed-in person (a test-panel run) or to the AI service account (a background run), and nothing on the row said which agent or which run made it.
  
  The activity row now carries the same performer keys in its `metadata`, by the same rule the ledger row uses, so the two rows always agree. A write with no performer (a person's own edit) carries none of them, as before. No field is added to `sys_activity` and nothing an author can write changes; rows written before this release keep their old shape.
- fa62b8f: fix(audit)!: an activity query answers as if a referenced record's title were absent wherever the reader is not served that title
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, stored row or metadata shape changes; what narrows is which queries a reader may run, and a refused query has no rewritten form -->
  
  **BREAKING** (a query now answers less than the last release did for some readers):
  
  - FROM: a query over the activity stream's text that named its parent object was judged only by the fields of that parent the reader is served.
  - TO: it is also judged by the titles that text can name. A non-system reader is refused a filter, count, sort, grouping or named search over `summary`, `record_label` or `metadata` (`403 PERMISSION_DENIED`) unless they are served the title of every record the parent's reference fields can name, and admitted to that record's object, by the answer that already decides which of those titles an activity row serves them; a query naming no parent asks it of every registered object. A server-chosen search leaves those columns out of its set for such a reader instead of refusing.
  
  A reference into an object the deployment does not register serves no title to anyone, so a query that can reach such a reference is refused for every non-system reader, except a reference into an object only the cloud runtime provides (`CLOUD_PROVIDED_OBJECT_NAMES`), which names no title here: on a stock boot a reader served every field and title, such as the platform admin, still filters and sorts the activity text with no parent named. A system read, a reader served every title the text can name, a column that holds no title (`changed_fields`, `milestone_key`), the compliance ledger's snapshots, and a deployment with no field-visibility service are unchanged.
- bb38bc6: fix(audit)!: the audit copies of a record are served only where the reader's field answer can be had
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, stored row or metadata shape changes; what narrows is what a read serves a reader, and a value withheld from a reader has no rewritten form -->
  
  The values the activity stream and the compliance ledger hold of a record follow the record's own door. Where a field-visibility service is installed but cannot say which fields of the record a reader may see, that non-system reader is served none of the value columns below: an activity row about the record (`GET /api/v1/data/sys_activity`) is served without its `summary`, `record_label`, `metadata`, `changed_fields` and `milestone_key`; an update row, a fired-milestone row and an unstamped row about the record are withheld as rows (their count and grouped totals agree); a reference title naming a record of such an object is not served on an activity row; a ledger row (`GET /api/v1/data/sys_audit_log`) is served without its `old_value` and `new_value`; a filter, sort or grouping by any of those columns by that reader is refused (`403 PERMISSION_DENIED`); and a search the server chooses the columns of leaves them out of its set. No sign is served on these rows.
  
  **BREAKING**: FROM: the activity stream and the compliance ledger served a record's values whole to a reader no field answer could be had for. TO: they are withheld from a non-system reader when a field-visibility service is installed but cannot answer for that reader about the record's object.
  
  Unchanged: a reader with a field answer is served the values narrowed to it, a system read is served them whole, and with no field-visibility service installed the values are served whole, as the record is, on every read the last release served them on.
- b1c9ff5: fix(console): an audit or activity row served without its recorded details says "Details not shown for now"
  
  Clause-②: no
  Metadata-protocol: none
  
  A record write's row that the server serves without its before/after values (an audit-log row with neither `old_value` nor `new_value`, an activity row with neither `summary` nor `metadata`) now says so instead of drawing an empty line, a guessed "updated", or nothing at all. The notice reads "Details not shown for now", in all eleven console languages, and is read from the served row alone: no API or protocol member changes.
  
  - Audit log (Setup): the table row carries the notice under its object, and the drawer reads "The values recorded on this row are not shown for now. They remain stored in the audit log." in place of the Change payload. The drawer used to say the row's object "is not available in this environment", and only when the console's object list lacked it; the sentence now names no cause, and shows for every such row.
  - The audit log's entry page (`sys_audit_log` record page): the banner over such a row reads the same cause-neutral sentence.
  - Record page: the activity stream keeps such an entry (an audit entry used to be dropped) and reads the notice on its line, or where the values sit on an activity row paired with it; such an entry is not folded into a run of edits. The history tab reads the notice in place of the entry's summary and changes.
  - The organization's activity feed (the bell's Activity tab, Home's activity card, the activity panel) keeps such a row, which it used to drop for saying nothing, and reads the notice.
  
  `@object-ui/core` exports the two readings, `auditRowDetailsWithheld` and `activityRowDetailsWithheld`; `FeedItem` gains an optional `detailsWithheld`. A row whose columns are present (stored empty as `null`, or emptied for a reader served no field of the record) is served as before, with no notice.
- 0bec31d: fix(audit)!: a ledger row naming a parent object has its before/after values judged by that object's field answer whatever its action
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, stored row or metadata shape changes; what narrows is which before/after values a reader is served on a ledger read, and a narrowed read has no rewritten form -->
  
  **BREAKING** (a ledger read can serve less than the last release did, for rows no in-repo writer writes):
  
  - FROM: `sys_audit_log`'s `old_value` / `new_value` were judged by the parent object's field answer only on a `create`, `update` or `delete` row, or a `config_change` row about a settings store; a row of any other action was served as written.
  - TO: every row that names a parent object (`object_name`) and carries a value is judged the same way, whatever its action: a field the reader is not served is dropped, a reader with no field answer for the parent is served neither column, and a value that is not a JSON object is dropped. Two rows are served as written, each matched by its action and the object its writer stamps: the platform-admin standing row (`platform_admin_standing_change` on `sys_user`) and the deployment notice's hide (`config_change` naming no object). A row of another action that names no object loses its values.
  
  Every in-repo writer of a value is the record-write mirror, the settings sink or one of those two rows, so no in-repo writer's served answer changes. What can narrow is a row another writer stored with another action (an app's own ledger write, or a row from an earlier release). A system read, a reader served every field of the parent, and a deployment with no field-visibility service are unchanged.
- 7ba9931: feat(plugin-sharing): a member who can read the record a task or a note points at reads that task or note
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A task (`sys_task`) and a note (`sys_note`) were read by their creator, by the task's assignee and through a share. A manager who opened an account did not see the follow-ups on it. Now a member who can read the record a task or note points at (`object_name` + `record_id`) reads the task or note too: by id, in lists, in counts and aggregates, through MCP, search and analytics, and in the comment thread on the task. Writing is unchanged: a member who reads a task or note only through its record writes nothing on it, the record it points at included. Who could edit or delete it before (its creator, the task's assignee, an edit share) still can, under the same rules.
  
  What an operator sees and can do:
  
  - A record that is deleted, or that the member cannot read, gives no read of its tasks and notes: they fall back to creator, assignee and share.
  - An external (portal) principal reads no task or note this way.
  - A task or note is never read through another task or note, through an object narrowed by an object-scoped read middleware, through an object on another datasource, through an object whose chain of `controlled_by_parent` masters is too deep to compose, or through an object in the legacy `namespace__name` form. Boot names those objects once at `info`; no read is refused for them.
  - Where the driver that stores tasks and notes does not declare `supports.readableIdsLeaf` (MongoDB and OData today), they keep the old rule, and boot says so once at `warn`. The SQL drivers and the in-memory driver declare it. An engine implementation without `compilesReadableIdsLeafFor` gets the same old rule and the same line at boot.
  - `security/explain` on a task or note names the record that admits the row, and answers what the read answers.
  
  For plugin authors, every addition is optional or new, and nothing is removed:
  
  - `IObjectQLEngine` (`@objectstack/spec/contracts`) gains one optional member, `compilesReadableIdsLeafFor(objectName)`: the engine's answer for whether the driver serving an object compiles a `ReadableIds` leaf. An implementation without it keeps satisfying the interface, and gets no arm.
  - `@objectstack/core` gains eleven value exports. Moved from `@objectstack/plugin-audit`, which keeps its own exports with their signatures: `PARENT_OBJECT_NAME_RE`, `doorServedParentObjects`, `namedParentObjects`, `enumerateParentObjects`, `parentProbeClassOf`, `planParentReads`. New: `PRIMARY_RECORD_READ_OBJECTS`, `PRIMARY_RECORD_READ_MAX_CHAIN_DEPTH`, `derivesReadFromPrimaryRecord`, `judgePrimaryRecordParents`, `withheldPrimaryRecordParents`. Their types come with them.
  - The exported `SharingEngine` of `@objectstack/plugin-sharing` gains six optional members, the ones the arm asks of the engine: `registry`, `hasObjectMiddleware`, `resolveEffectiveDatasource`, `compilesReadableIdsLeafFor`, `aggregate`, `getDriverForObject`. An engine double written before this change still satisfies it.
- Updated dependencies [53fc00b]
- Updated dependencies [e46c261]
- Updated dependencies [f281490]
- Updated dependencies [259b4e6]
- Updated dependencies [4848a6c]
- Updated dependencies [7461a1b]
- Updated dependencies [5556b4c]
- Updated dependencies [f21e44d]
- Updated dependencies [31b4f79]
- Updated dependencies [c75e85c]
- Updated dependencies [2477b84]
- Updated dependencies [d156225]
- Updated dependencies [a6e397f]
- Updated dependencies [d64c775]
- Updated dependencies [1d6694e]
- Updated dependencies [f18a1b8]
- Updated dependencies [79606e5]
- Updated dependencies [ca04ff3]
- Updated dependencies [2bc14ef]
- Updated dependencies [e4e6a8b]
- Updated dependencies [aba2bd7]
- Updated dependencies [26ecc96]
- Updated dependencies [547ad54]
- Updated dependencies [f1b64bb]
- Updated dependencies [3625b39]
- Updated dependencies [259b4e6]
- Updated dependencies [3c36c35]
- Updated dependencies [e0afdad]
- Updated dependencies [2cf6526]
- Updated dependencies [c668f87]
- Updated dependencies [e4a88c2]
- Updated dependencies [312b9ef]
- Updated dependencies [334088b]
- Updated dependencies [c4da115]
- Updated dependencies [65a3ada]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [f93438b]
- Updated dependencies [f4c6c63]
- Updated dependencies [083506e]
- Updated dependencies [a937aa7]
- Updated dependencies [62c7d13]
- Updated dependencies [1645420]
- Updated dependencies [a844a80]
- Updated dependencies [e79431a]
- Updated dependencies [0a131f8]
- Updated dependencies [3fa0a4d]
- Updated dependencies [000cdde]
- Updated dependencies [7e91033]
- Updated dependencies [c8142d6]
- Updated dependencies [942e6de]
- Updated dependencies [76ea6ac]
- Updated dependencies [adff987]
- Updated dependencies [f4df3a1]
- Updated dependencies [adff987]
- Updated dependencies [c8dbaa8]
- Updated dependencies [49eff8a]
- Updated dependencies [d4ff527]
- Updated dependencies [83b3d03]
- Updated dependencies [ba75be8]
- Updated dependencies [c828771]
- Updated dependencies [a17f8bd]
- Updated dependencies [465d011]
- Updated dependencies [6ad334a]
- Updated dependencies [9dadb5b]
- Updated dependencies [5762ff4]
- Updated dependencies [63c1d06]
- Updated dependencies [5a715a8]
- Updated dependencies [4871475]
- Updated dependencies [ae81901]
- Updated dependencies [49a5c8c]
- Updated dependencies [e4763ed]
- Updated dependencies [0214814]
- Updated dependencies [d1e10d1]
- Updated dependencies [1ae9f34]
- Updated dependencies [7d8a50a]
- Updated dependencies [df9fddd]
- Updated dependencies [1555f9c]
- Updated dependencies [bb7c9d5]
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [bee9299]
- Updated dependencies [95b6441]
- Updated dependencies [2aabcde]
- Updated dependencies [877dec7]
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
- Updated dependencies [17268d4]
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
- Updated dependencies [65705a2]
- Updated dependencies [6cb499d]
- Updated dependencies [e7d8393]
- Updated dependencies [3918944]
- Updated dependencies [e01dbc4]
- Updated dependencies [ab638f6]
- Updated dependencies [6ac6bc0]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [5edf1d2]
- Updated dependencies [4cd75c6]
- Updated dependencies [3f451de]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [0edc6b8]
- Updated dependencies [1fd9f3a]
- Updated dependencies [ffe79a2]
- Updated dependencies [43d8b41]
- Updated dependencies [a509018]
- Updated dependencies [da58113]
- Updated dependencies [7a1efc8]
- Updated dependencies [b9e6c45]
- Updated dependencies [e9c44f7]
- Updated dependencies [f24b710]
- Updated dependencies [1e528d0]
- Updated dependencies [a1a6ef7]
- Updated dependencies [b041ccd]
- Updated dependencies [29f54dd]
- Updated dependencies [05a5cfc]
- Updated dependencies [f28aecc]
- Updated dependencies [8c1b17e]
- Updated dependencies [ea8651b]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
- Updated dependencies [f53f5a6]
- Updated dependencies [5cebb41]
- Updated dependencies [c979ba5]
- Updated dependencies [da53019]
- Updated dependencies [0aaa3a4]
- Updated dependencies [5ea6c4c]
- Updated dependencies [94650e7]
- Updated dependencies [d6991bd]
- Updated dependencies [b03a7df]
- Updated dependencies [84915fe]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [2b81ead]
- Updated dependencies [63c5587]
- Updated dependencies [2db81e2]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [3e477bd]
- Updated dependencies [f63dcab]
- Updated dependencies [c37597b]
- Updated dependencies [fe1c39d]
- Updated dependencies [099fb6a]
- Updated dependencies [fab77af]
- Updated dependencies [6231c90]
- Updated dependencies [67aaba9]
- Updated dependencies [07e90f6]
- Updated dependencies [161d77f]
- Updated dependencies [98b8f4f]
- Updated dependencies [6231c90]
- Updated dependencies [f157d8d]
- Updated dependencies [71b10e5]
- Updated dependencies [70e3c41]
- Updated dependencies [bd997fc]
- Updated dependencies [585275d]
- Updated dependencies [ce0c0e2]
- Updated dependencies [4b1f58d]
- Updated dependencies [e7b5f35]
- Updated dependencies [7df350d]
- Updated dependencies [8ad74a9]
- Updated dependencies [78608f8]
- Updated dependencies [5cfa297]
- Updated dependencies [c4ade50]
- Updated dependencies [d7b6513]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [394c4bb]
- Updated dependencies [11cb717]
- Updated dependencies [f5a9bd6]
- Updated dependencies [dd3c79a]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [7097146]
- Updated dependencies [ceb4163]
- Updated dependencies [c245405]
- Updated dependencies [092fcd5]
- Updated dependencies [f15fe5b]
- Updated dependencies [15a0e9e]
- Updated dependencies [833cac3]
- Updated dependencies [7658dc8]
- Updated dependencies [660744d]
- Updated dependencies [04a9123]
- Updated dependencies [d312da9]
- Updated dependencies [d312da9]
- Updated dependencies [7ba7692]
- Updated dependencies [26ffcb1]
- Updated dependencies [1061c61]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [8654050]
- Updated dependencies [b9bcc37]
- Updated dependencies [3d8ac4f]
- Updated dependencies [bbc8b00]
- Updated dependencies [a9cdefb]
- Updated dependencies [7514e6b]
- Updated dependencies [4b50c2e]
- Updated dependencies [73cc7be]
- Updated dependencies [13d304a]
- Updated dependencies [33e8b13]
- Updated dependencies [f740ce0]
- Updated dependencies [a8c5383]
- Updated dependencies [d1d4aea]
- Updated dependencies [90a72b3]
- Updated dependencies [6f97086]
- Updated dependencies [93c070a]
- Updated dependencies [df50f34]
- Updated dependencies [4f9d413]
- Updated dependencies [0186f13]
- Updated dependencies [2a60d89]
- Updated dependencies [11e584a]
- Updated dependencies [5b83b84]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [5ba727d]
- Updated dependencies [63e4a8c]
- Updated dependencies [e506e3a]
  - @objectstack/spec@19.1.0
  - @objectstack/metadata-core@19.1.0
  - @objectstack/objectql@19.1.0
  - @objectstack/core@19.1.0
  - @objectstack/platform-objects@19.1.0
  - @objectstack/plugin-hono-server@19.1.0
  - @objectstack/types@19.1.0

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
- 70194ff: feat(audit): a record's activity stream shows each changed field's old → new values by default, with a new `fieldHistory` off switch on the object and the field, and a reader is served only the changes of fields they may read
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  A record's activity stream now shows `Field: old → new` for every changed field, on every object, unless the object or the field turns it off. Before, values showed only for a field that declared `trackHistory: true`. Every other change was named by its field label alone.
  
  - **New `enable.fieldHistory`, with no default.** Absent: values show. `false`: off for the object, and a change names its fields only. It has no default so that a parsed body never writes one. A built artifact or a stored definition therefore gets values when it is upgraded, with no rebuild.
  - **`enable.trackHistory: false` alone no longer turns values off.** The flag keeps its meaning: with `true`, the default record page shows the compliance ledger's field changes to a reader the ledger serves, and the derived `history` API verb is served. To keep an object's activity free of values, write `enable: { fieldHistory: false }`. Every platform object that wrote `trackHistory: false` now also writes `fieldHistory: false`.
  - **New field `fieldHistory`, with no default: the field's off switch.** Absent shows the values, `false` names the change without them, `true` shows them (a media or JSON type included). Under an object with `enable.fieldHistory: false`, values stay off whatever a field says.
  - **Field `trackHistory: false` no longer means anything: it reads like absent, so the values show.** The field designer wrote it on every save while the key meant nothing, so a stored `false` cannot be told from a choice. `trackHistory: true` keeps one job: it opts a media or JSON field in. A credential field (`secret`, and `password` off better-auth objects) never shows values, because both sides are the same mask. A media or structured-JSON field (`image`, `file`, `avatar`, `video`, `audio`, `signature`, `composite`, `repeater`, `record`, `location`, `address`, `code`, `json`, `vector`) shows them only with an explicit `true` (`fieldHistory` or `trackHistory`).
  - **The new field key is classified where every `FieldSchema` key is.** The SQL driver counts `fieldHistory` as a presentation key, so creating a column never reads it. The field-level-security scrub keeps it as written, because a boolean names no field.
  - **Who reads a value:** the field-change code (`metadata.summary_message`) is now served to readers. It is narrowed change by change with the same field answer as `metadata.old` and `metadata.new`. A reference field's change is kept only for a reader served the referenced record's title. When a reader is not served some of a summary's changes, the summary is rebuilt from the changes they are served instead of being dropped whole. The full audit ledger is not widened.
  - **A long value no longer fails the activity insert.** The stored summary is fitted to `sys_activity.summary`'s `maxLength` (500): each side is cut first, then trailing changes are left out. The code keeps every change, with each side capped at 1,000 characters.
  
  To keep an object's activity free of values, set `enable: { fieldHistory: false }` on it. For one field, set `fieldHistory: false` on that field; `trackHistory: false` does not turn values off.
- d07ece7: feat(plugin-list, plugin-audit): a scroll-loading list view that hides its record count no longer asks for the total, and the audit log opens without counting the ledger
  
  Clause-②: yes (widening) — one new optional host prop, `onTotalDeclined?: () => void`, on `@object-ui/plugin-list`'s `ListView` (`ListViewProps`); `onTotalChange` keeps its `(total: number) => void` signature; nothing removed or narrowed
  Metadata-protocol: semantic
  
  `showRecordCount: false` now also stops the count where nothing on screen reads it. An ungrouped grid view with no declared `pagination` loads as it scrolls; when that view also declares `showRecordCount: false`, the list view sends the declined total (`count=false`). The server then skips the `count(*)` it otherwise runs over the whole filtered table beside every window, and the list pages on "the last window came back full". On a large table the list opens at the speed of one window of rows.
  
  - A view that hides its count but keeps a numbered pager (declares `pagination`) still asks for the total, which its pager needs.
  - A grouped grid, and a list shown in a page region's compact or capped posture, still ask for it.
  - On the declined path no surface prints the rows loaded so far as a record count:
    - the grid footer's summary row prints no 「Count N」, asks the server for no whole-set figure (that query would scan the set the list declined to count), and labels each declared figure (sum, average, …) as over the rows on screen, `Sum (this page)`; once the last window is in, the loaded rows are the set and the footer reads as before;
    - `ListView` never calls `onTotalChange` on the declined path; it calls the new optional `onTotalDeclined()` once per settled load instead, so a host drops a count an earlier view gave it (a page tab's badge gets no number);
    - the record drawer and the record page a declined list opens step ↑ ↓ through the loaded rows with no 「N / M」 counter (the page's `from` state carries `totalUnknown: true` in place of a total).
  
  `sys_audit_log`: every declared list view (`recent`, `writes_only`, `auth_events`, `record_views`, `config_changes`, `all_events`) declares `showRecordCount: false` and no longer declares `pagination`. Setup → Audit log loads as it scrolls, with no "N records" figure and no page numbers; `all_events` loads in windows of the default page size instead of 100. Opening the audit log no longer reads every ledger row for a total (measured at 1.7 s cold on 200k rows on SQLite, with every other request stalled meanwhile; the window itself is a few milliseconds).
  
  The standalone audit page (`/system/audit-log`) pages on the row past its window and never read the total; it now declines it too.
  
  To get the old behaviour on your own view, keep `showRecordCount` unset (or `true`), or declare `pagination`.

### Patch Changes

- ef39b2c: fix(objectql, plugin-audit): a database session lock whose connection stalls no longer hangs the audit sealer, `os migrate audit-* --apply` or a migrator's release
  
  Clause-②: no
  Metadata-protocol: none
  
  A held database session lock (the audit seal lock, and the schema-migration lock) used to wait for its connection with no limit when it checked or let go of the lock. A connection stalled half-open, with no reply and no reset, never fails a statement, so the liveness probe (`select 1`), the unlock statement and the close of the raw connection could each wait for good. That hung a sealer pass checking its lock before a checkpoint, the `finish()` of an `os migrate audit-* --apply` run, and a migrator's release.
  
  Each of the three steps now gives up after 10 seconds (`DATABASE_SESSION_LOCK_ANSWER_MS`). A live session answers each one in milliseconds and waits exactly as before.
  
  - A probe the session does not answer in time reads as a lost lock. The session is not probed again, and the release sends it no unlock: it closes the connection, which releases the lock.
  - An `--apply` run whose lock's session stopped answering reports the lock lost, as for a session that ended: it prints the line at error, names `os audit verify` and exits non-zero. The line now reads `(its database session ended, or stopped answering)`.
  - A sealer pass whose lock's session stops answering reports that the audit seal lock lapsed and writes no checkpoint. The next pass tries again.
  - The schema-migration lock runs the same statements. A release on a session that has stopped answering returns after the bound instead of hanging the migration or the boot. The lock then stays with the database session until that connection dies, as it would if the process had been killed.
  
  Nothing an author writes, no exported signature and no statement changes.
- 2a0cd20: feat(plugin-audit): export the readers that rebuild a stored checkpoint or amendment row into its signed body
  
  Clause-②: yes
  Metadata-protocol: none
  
  `@objectstack/plugin-audit` now exports `checkpointBodyFromRow` and `amendmentBodyFromRow` from its package entry, with the two body types they answer, `CheckpointSignedBody` and `AmendmentSignedBody` (ADR-0154 D11).
  
  A checkpoint sink (`audit.checkpointSink`) is handed each signed checkpoint and amendment once, and re-delivers what a failed call missed by re-reading the stored records. Read from an unaltered stored `sys_audit_checkpoint` or `sys_audit_amendment` row, these readers answer the body the sink was handed: its RFC 8785 serialization is the bytes the row's `signature` covers, so a sink outside the package can rebuild and re-send a record without copying the body's shape or its parsing. A malformed row is refused with an error whose `name` is `SignedBodyError` and whose message names the field.
  
  The readers validate and normalize; they never verify the signature. A row whose signed columns were rewritten reads back into a body that fails verification (a rewrite of an unsigned column, `id`, `chain_key` or a checkpoint's `leaf_hashes`, reads back into the same body, and a malformed one is refused with a `SignedBodyError`). A row rewritten and re-signed under a key planted on the host fails under a key the sink trusts itself. A row rewritten and re-signed by whoever holds the genuine signing key verifies, and only the copies already off the host can catch it: a later checkpoint's signed `previous_digest` no longer matches a rewritten checkpoint, while no later record carries an amendment's digest at all. So a sink verifies the row's `signature` over the rebuilt body, under a key it trusts itself, before it treats the row as delivered.
  
  A sink assembles the entry it re-delivers itself: `kind` is `checkpoint` or `amendment`, from the table it read; `keyId` is `body.signing_key_id`; and `signature` is the row's `signature` column. The signed bytes are the body's RFC 8785 (JCS) serialization, which the sink computes with its own serializer: this package does not export one.
- cceb5c6: fix(audit): the action invocation row of an aggregate bulk call records how many selected rows succeeded, failed or were not confirmed
  
  Clause-②: yes
  Metadata-protocol: none
  
  An `execution: 'aggregate'` bulk action is one call for the whole selection, with the ids in `params._selectedIds`. When its handler moved some rows and failed others, it resolves with a `BulkActionResult` (`{ succeeded: [ids], failed: [{ id, message }] }`, `@objectstack/spec/ui`) and does not throw. The `action_invocation` row in `sys_audit_log` recorded only `outcome: 'succeeded'` for that call, so the audit trail said a partly failed run fully succeeded.
  
  The outcome stays `succeeded`. When the call carried `_selectedIds` and its resolve value carries a `succeeded` or `failed` member, the row's `metadata` now also records what that value reads as under `BulkActionResultSchema`, counted by the rules the console's bulk dialog counts with: an id outside the selection is dropped, a duplicate counts once, an id in both lists counts as failed, and a selected id in neither list is not confirmed.
  
  - `bulk_selected`, `bulk_succeeded`, `bulk_failed` and `bulk_unconfirmed`, where `bulk_selected = bulk_succeeded + bulk_failed + bulk_unconfirmed`;
  - or, when the value carries a member but does not parse, `bulk_unreadable: true` alone and no succeeded count.
  
  A handler that resolves with nothing, or with a value that has neither member (a summary, a download link), records the row as before. A call with no `_selectedIds`, a failed call and a `resume_run` add no bulk key. Both the REST `POST /actions/:object/:action` door (and a host's `dispatchAction`) and the MCP `run_action` tool record the counts.
  
  `ActionInvocationAuditEvent` gains an optional `bulk` member in both packages, and `@objectstack/plugin-audit` exports its type, `ActionInvocationBulkReading`. A reader of the ledger that lists `metadata` keys sees the new keys on these rows only.
- 4db08d5: fix(audit): a search the server widens never names a column the caller may not query (#34700)
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: none — no skill or docs page teaches this search set.
  
  - The server-chosen search set of an object now leaves out every column the object's own query guard would refuse this caller, as it already leaves out a field the caller may not query (#25672). A column the caller names in `searchFields` is not left out: the guard judges it as before.
  - `registerMiddleware(fn, { object, withholdSearchFields })`: a guard middleware names those columns in its own registration (`EngineMiddlewareOptions.withholdSearchFields`, asked for the reads the middleware runs on). plugin-audit's guards on `sys_audit_log` and `sys_activity` declare one, answered by the guard's own rule.
- 4b1eb0e: fix(plugin-audit): the platform's own audit and activity rows are no longer judged as an automation's insert
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The audit writer records every audited write with a `sys_audit_log` row and its `sys_activity` mirror. It wrote both through the `sudo()` of the hook api it is handed, and `sudo()` spreads the audited write's context. When that write was made by app-authored automation, the elevation kept the automation's provenance: an action body's or a system hook's app-automation elevation mark, or a flow run's `flowRunId`. plugin-security therefore read the platform's own ledger rows as the automation inserting into an append-only object. Today that logged the "Deprecated: inserting into 'sys_audit_log'" (and `'sys_activity'`) warning on the first such write. Once the announced refusal of those inserts ships, it would have refused the rows and lost the audit trail of every action-body, system-hook and flow write.
  
  - The audit writer now writes both rows through the platform's own system api. `platformSystemApi(api)` is a new export of `@objectstack/objectql` and `@objectstack/objectql/core`. It derives from a hook's api the same elevated context `sudo()` gives, minus the app-automation mark and minus `flowRunId`. Every other key is kept, so the rows stay in the write's transaction, organization and attribution. On an app-authored hook's api it sheds nothing: there it returns what that api's `sudo()` returns, the mark and `flowRunId` kept.
  - `withoutAppAutomationElevation(context)` is a new export of `@objectstack/core`. It returns the context without the mark.
  - What an automation writes itself is unchanged. An action body's or a hook's insert into `sys_activity` or `sys_audit_log`, through its `ctx.api` or its `ctx.api.sudo()`, still carries the mark and still logs the deprecation. `sudo()` itself is unchanged too: it never sheds the mark.
- aff34ba: fix(approvals,audit): an approval's flow and position labels, and a renamed object's label in approvals and activity summaries, read as the metadata translators serve them
  
  Clause-②: no
  Metadata-protocol: none
  
  In a deployment whose `i18n.sourceLocale` differs from its `i18n.defaultLocale` (an app authored in English that defaults its users to Chinese, say), the approvals door still looked up a request's flow label (`flows.<flow>.label`) and a position's label (`positions.<name>.label`) through `II18nService.t()`, which falls back to the `defaultLocale` row when the reader's locale has no entry. So an `en` or `en-US` reader saw the Chinese flow name on the inbox, the request page and the generic data door's request rows, and the Chinese position name in a timeline note, where the authored text was expected. Both labels now resolve through the spec translators of their types (`translateFlow`, `translatePosition` from `@objectstack/spec/system`) over every locale the i18n service holds. They use the resolve options the metadata route builds: the reader's locale, the declared fallback chain, and the authored language (the declared `sourceLocale`, else `defaultLocale`). A reader in the authored language now reads the label as written, and every other reader reads the same row as before.
  
  A packaged object renamed by a code extension was named in the reader's language by the bundle's translation of its OLD label. This hit the approvals inbox, request page and object-naming refusals, and the object label inside an activity summary, where `GET /meta/object` serves the rename. Both readers now hand `translateObject` the object's served definition and its packaged base (`packagedBase`, read off the engine's registry through `getPackagedObjectBase`, the base `/meta` reads). So the rename stands in every locale, as on `/meta`, and an unrenamed object reads its translation as before.
  
  An approval step's label (`flows.<flow>.approvals.<node_id>.label`) is still read through `t()`: no spec translator reads that key yet.
- 6d0089c: fix(objectql,approvals,audit): an authored rule message, an approval's object label and an activity summary's labels read as `/meta` serves them in a declared `i18n.sourceLocale`
  
  Clause-②: no
  Metadata-protocol: none
  
  In a deployment whose `i18n.sourceLocale` differs from its `i18n.defaultLocale` (an app authored in English that defaults its users to Chinese, say), three readers still looked metadata text up through `II18nService.t()`, which falls back to the `defaultLocale` row when the reader's locale holds no entry. An `en` reader was shown the Chinese text where `GET /meta` and every other refusal label showed the English one as authored:
  
  - objectql: the author-written message of a validation rule (`objects.<object>._validations.<rule>.message`) in a `400 VALIDATION_FAILED` refusal;
  - plugin-approvals: the object label on the approvals inbox, the request page, the generic data door's request rows and the approval refusals that name an object;
  - plugin-audit: the object, field and select-option labels inside an activity summary composed in the reader's language.
  
  Each now resolves through `translateObject` (`@objectstack/spec/system`) over every locale the i18n service holds, with the resolve options the metadata route builds: the reader's locale, the declared fallback chain and the authored language (the declared `sourceLocale`, else `defaultLocale`). A reader in the authored language reads the text as written; every other reader reads the same row as before. `t()` keeps carrying the catalog sentences.
  
  An i18n service that cannot hand its translations over (no `getLocales()` / `getTranslations()`) no longer has these labels and rule messages translated through `t()`: the authored text stands. Every service the platform ships implements both.
- 5827212: feat(plugin-audit): a comment thread can be marked resolved and reopened
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `sys_comment` gains three columns on the top-level comment of a thread: `is_resolved` (boolean, default `false`), `resolved_by` (the user who resolved it) and `resolved_at` (when). A thread is a top-level comment together with its replies.
  
  - **Resolve and reopen** by updating `is_resolved` on the top-level comment through the data API. An update that names `is_resolved` on a reply is refused, `VALIDATION_ERROR` / 400.
  - **Who may.** Anyone who may comment on the record (who can read it) may resolve and reopen its threads (maintainer ruling record 7063285032, option A). This is the one widening: an update that changes nothing but `is_resolved` is admitted without the author-or-record-editor rule. Any other change to a comment still needs its author or an editor of the record. Resolving is an update, so a permission set that grants `create` but not `edit` on `sys_comment` can post comments but cannot resolve or reopen threads. A caller who cannot read the record gets the not-visible refusal, on a reply too.
  - **Platform-written.** `resolved_by` and `resolved_at` are stamped by the platform when `is_resolved` turns `true` and cleared when it turns `false`; both are read-only, so a client's value is replaced by the stamp or dropped and reported in `droppedFields`. A new comment is always unresolved.
  - **A reply reopens.** A reply posted into a resolved thread sets the thread back to unresolved.
  - **Reading.** Unresolved threads of one record: `object_name = OBJECT`, `record_id = ID`, `parent_id = null`, `is_resolved: { $ne: true }`; count the same filter for the record's unresolved-thread count.
  - **Stored rows** need no migration: the SQL column default is `false`, and `$ne: true` also matches a row that carries no value.
  
  Resolving or reopening writes no entry on the record's activity tab; the comment's own write is recorded in the audit ledger as every comment write is.
- 00ae570: feat(plugin-audit): a reply in a comment thread notifies the thread's starter and the people who replied in it before
  
  Clause-②: yes (widening) — `@objectstack/plugin-audit` emits a new notification topic, `collab.reply` (inbox and e-mail), and loads three new `messages.*` keys (`repliedToYourComment`, `repliedInYourThread`, `repliedAnonymous`) in all eleven locales into the host i18n service; `@objectstack/service-messaging` offers `collab.reply` in its platform topic list; nothing removed or refused
  Metadata-protocol: none
  
  Before, only an `@mention` notified anyone about a comment. Someone who started a thread, or replied in it, heard nothing when another person answered.
  
  - **Who is notified.** When a comment is written as a reply (`parent_id` set), the writer finds the thread: it follows `parent_id` up to the top-level comment (whose author is the starter), then reads every distinct author of a reply to that comment in one grouped query (`author_id … WHERE parent_id = ? GROUP BY author_id`). Each of them is notified, except the reply's author and anyone this reply mentions (they get the mention notification, not two).
  - **Who is not.** Each participant passes the same recipient gate as a mention: they are notified only when they can read the record and the reply itself, judged with their own permissions. A starter who has since lost access to the record gets nothing. Editing a reply, or writing a top-level comment, notifies no participant.
  - **What arrives.** A new topic, `collab.reply`, through the same `messaging.emit` ingress as `collab.mention`: an inbox notice per reply and person, and an e-mail with the comment preview and a link that opens the record. The title says who replied, in the recipient's language: "Bob replied to your comment" for the starter, "Bob replied in a comment thread you are in" for the others. The e-mail templates are the mention e-mail's, registered under `collab.reply` in every catalog locale.
  - **E-mail rate.** At most one reply e-mail per person per 10-minute window, the mention e-mail's window under its own key. In one window a person can therefore get one mention e-mail and one reply e-mail. Inbox notices are not limited.
  - **Preferences.** Nothing new to set. A `sys_notification_preference` row `(collab.reply, email, enabled: false)`, or `(*, email)`, mutes the reply e-mail and keeps the inbox notice, as for any topic.
  - **The topic list offers it.** `@objectstack/service-messaging` lists `collab.reply` among the platform's fixed topics (`PLATFORM_NOTIFICATION_TOPICS`), so `GET /api/v1/messaging/preference-options` offers it in the preference and template topic pickers even in an organization that has not received a reply notice yet.
  
  Mention notifications are unchanged.
- d12ac84: feat(comments): a member resolves and reopens any thread they can read, and deletes their own comments
  
  Clause-②: yes (widening) — `@objectstack/plugin-audit`'s `AuditPlugin` mounts two new HTTP routes, `PUT /api/v1/comments/:id/resolution` and `DELETE /api/v1/comments/:id`, and the stamp of who resolved a thread now reads a system write's `provenance.attributedUserId`. `@objectstack/core`'s `OwnRowDeleteDoor` adds an optional member, `refuseRemoval(row, engine, context)`, asked after the owner check. `@object-ui/react`'s `DiscussionContextValue` adds the optional `ownCommentDeletesOnly`; `@object-ui/plugin-detail`'s `RecordCommentsData` adds the optional `ownDeletesOnly`, and `RecordCommentThreadProps['comments']` may carry it; `@object-ui/core`'s affordance-to-grant map adds the row `feedCommentDeleteOwn`. Nothing existing is removed or re-typed.
  Metadata-protocol: none
  
  Two server doors carry the maintainer's comment permission rulings past the platform's row floor (`owner_only_writes`, which lets a rank-and-file member update only the rows they created) and past the delete grant no every-member set may hold (ADR-0090 D5). Neither changes the floor, `sys_comment_moderation` or any permission set, and the data API answers exactly what it answered before.
  
  - **Resolve and reopen: `PUT /api/v1/comments/:id/resolution`** with the body `{ "resolved": true }` or `{ "resolved": false }` and nothing else. Whoever can read the thread and may post a comment on it may, external members included (ruling record 7063285032, option A: anyone who can see the record, the same gate as posting a comment): the door reads the comment as the caller (a comment they cannot read answers `404 RECORD_NOT_FOUND`, as an unknown id does), refuses a caller who reads comments but may not post one (`403 PERMISSION_DENIED`), refuses a reply (`400 VALIDATION_ERROR`) and then writes `is_resolved` alone, attributed to the caller. `resolved_by` names the caller. It answers `200` with `{ id, is_resolved, resolved_by, resolved_at }`. Any other query parameter or body is `400 VALIDATION_ERROR`; a signed-out request is `401`.
  - **Delete your own comment: `DELETE /api/v1/comments/:id`.** It removes a comment the caller wrote (`author_id`), with no delete grant needed, on the platform's shared own-row delete door. Another member's comment is `403 PERMISSION_DENIED` and stays, even for a record editor: moderating someone else's comment stays the data API's, behind the delete grant. A comment that has replies stays too, whoever wrote them, `409 DELETE_RESTRICTED`, because removing it would turn each reply into a thread of its own (ruling record 7069889899: no one deletes or rewrites someone else's comment); its author may still edit its text. It answers `200` with `{ id, deleted: true }`.
  - **Unchanged:** comment text stays its author's alone; a member's data-API update of a colleague's comment, `is_resolved` included, and a member's data-API delete are still `403`; administrators keep the data API for resolving, editing and deleting anyone's comment.
  
  The desktop comment panel follows the doors:
  
  - ✓ is on every thread, the viewer's and anyone else's, for a viewer holding the `sys_comment` create grant, and writes through the resolution door. It no longer asks the explain engine; that probe now gates only Edit on someone else's comment.
  - A viewer without the `sys_comment` delete grant (an ordinary member) is offered Delete on their own comments that have no reply, and it goes through the own-comment delete door; a viewer with the grant deletes through the data API as before, others' comments included where they may edit the record.
  
  Corrections to two earlier notes of this release, which stay as written:
  
  - A rank-and-file member now resolves and reopens a colleague's thread through the resolution door; this replaces the #36071 note's line "This is the one widening: an update that changes nothing but `is_resolved` is admitted without the author-or-record-editor rule", because the platform's row floor (`owner_only_writes`) runs first, so through the data API such a member still resolves only the threads they started and an administrator resolves any.
  - The desktop comment panel offers ✓ on every thread to a viewer who may post a comment and writes it through the resolution door; this replaces the #36075 note's line "✓ is offered under the `sys_comment` update grant: on a thread the viewer started, and on anyone's only where the explain engine admits …", and its "Unchanged" line's "a deployment without the explain service shows ✓ and Edit on the viewer's own rows only" now holds for Edit alone.
- 53733c1: fix: a comment notification opens the record with its comments at that comment
  
  Clause-②: no
  Metadata-protocol: none
  
  Opening an @mention or reply notification used to land on the record page with the comments closed (or, on a phone, with no comments page), so the reader had to find the comment they were told about.
  
  - **`@objectstack/plugin-audit`**: the `collab.mention` and `collab.reply` inbox notices now link `/{object}/{id}?comments={rootCommentId}`, plus `&comment={commentId}` when the comment is a reply. A reply's thread is found from `parent_id`; a mention inside a reply links that reply's thread. The mention and reply e-mails carry the same link. Notices already in an inbox keep their old record link: nothing is backfilled. Other notifications are unchanged.
  - **`@object-ui/plugin-detail`**: `CommentsPanel` takes `focusThreadId` / `focusCommentId`. With them, it shows that thread even when the filter hides it, opens its replies, marks the comment and scrolls the list to it. `CommentsPage` takes `focusCommentId`, and the thread opens scrolled to that comment, marked. `CommentThread` takes `openSignal` / `targetId`, and `CommentItem` takes `targeted`.
  - The Console's record page reads the link: on desktop, `?comments=` (a thread id) opens the comment panel at that thread without changing the stored open or closed choice, and closing the panel drops the link. On a phone, the existing `?comments=` page opens the thread scrolled to `?comment=`.
- d463c46: fix(comments): unreact, resolve and own-comment delete work on a kernel with no `http.server` (a hosted tenant kernel) instead of answering 404
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The three comment doors, `DELETE /api/v1/comments/reactions/:id`, `PUT /api/v1/comments/:id/resolution` and `DELETE /api/v1/comments/:id`, were mounted by `AuditPlugin` only on the kernel's `http.server`. A hosted tenant kernel owns no socket and registers no `http.server`, so the host's `createHonoApp` catch-all handed each of them to the runtime dispatcher, which had no domain for them and answered `404 ROUTE_NOT_FOUND`, and removing a reaction, resolving or reopening a thread and deleting your own comment failed there.
  
  - `@objectstack/spec/contracts` declares `ICommentDoorsService` with one optional, transport-neutral member, `handleCommentDoor(request: Request): Promise<Response>`, and types the `comments` service slot with it (`ServiceSlotContracts.comments`). A service without the member still satisfies the contract.
  - `AuditPlugin` registers the `comments` service with that member. It runs the same registrars over the same dependencies the `http.server` mount runs, on a private route table that never listens, so every answer is the mount's own. The `http.server` mount is unchanged, and no path is mounted twice. `@objectstack/plugin-audit` now depends on `@objectstack/plugin-hono-server` at runtime (the private table is a `HonoHttpServer`), and the `comments` service name is now taken: a composition that registers its own `comments` service alongside `AuditPlugin` fails to boot with a duplicate-service error.
  - The runtime dispatcher gains a `/comments` domain that claims exactly the three method and path shapes and forwards the request, body unread, to the request kernel's `comments` service. Every other `/comments` shape keeps the dispatcher's `404 ROUTE_NOT_FOUND`. With no `comments` service, or one without `handleCommentDoor`, the doors answer `501 NOT_IMPLEMENTED` naming `@objectstack/plugin-audit`. The doors stay behind the dispatcher's authentication and project-membership gates.
- 7501d0c: feat(studio): the Field History setting offers Default, On and Off, and Default says what it resolves to
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The Field History setting on the field form, on each row of the object form's field list, and in the object's capabilities is now a three-way choice instead of a switch. Default leaves the setting unset, so the field (or object) follows the platform, and it names what that means for the row: "Default (On)" for most field types, "Default (Off)" for a media or JSON field unless the field opts in with Track History, and for a credential field always. On and Off write `true` and `false` as before. A setting turned off can now be returned to Default, which removes the key.
  
  `@objectstack/spec/data` exports `resolveFieldHistory(field, object)` and `FIELD_HISTORY_DEFAULT_OFF_TYPES`: whether a changed field's old → new values show on the activity timeline, and the types that are off by default. The activity writer in `@objectstack/plugin-audit` now asks this predicate instead of its own copy of the type list, so the default the form shows and what the writer keeps cannot disagree. Behaviour of the writer is unchanged.
- 24ff03c: feat(plugin-audit): the audit log carries a palette colour
  
  Clause-②: no
  Metadata-protocol: none
  
  The console draws an object's icon as a white glyph on a square of the object's palette colour, and an object that declares no `color` is drawn in the neutral `gray`. Until now no built-in object declared one, so every platform object read the same. The audit log is now `amber` (audit).
  
  Each colour is one of the palette names (`OBJECT_COLORS`), picked by business family, not by status: people and organisation `blue`, security and access `purple`, approvals and work routing `orange`, messaging and notifications `pink`, integrations `teal`, reference data and preferences `green`, audit `amber`. Objects nobody opens in the console (credential and token stores, queues, run logs, engine bookkeeping) keep no `color` and stay `gray`. Nothing about the objects' fields, data or API changes.
- 66452df: feat(platform-objects,services,plugins): platform select options declare the colours they render with
  
  Clause-②: no
  Metadata-protocol: semantic
  
  The renderer now colours a select option only when its author declared a colour. Every platform-shipped option that took its colour from the renderer's value table now declares that colour itself, in the same palette family, so no platform badge turns neutral: `sys_notification.severity` and `inbox_message.severity` (info blue, warning yellow, critical red), and the status and state options of jobs, imports, emails, flow and sync runs, credentials, deliveries, receipts, uploads, files, invitations, signing and trusted keys, tasks, approval requests, metadata rows and audience-binding suggestions, and the `completed` activity type. Stored values and labels are unchanged.
- 9b99640: feat(spec,plugin-audit): an activity milestone's timeline row reads in the reader's language — `objects.<object>._milestones.<field>.<value>.summary`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up #37585
  
  - **Translation slot.** An object translation accepts `_milestones`, keyed by an `activityMilestones` entry's watched `field` and then the `value` it fires on, each carrying `summary`: the milestone's template in that language, with the same `{field}` tokens. `milestones` and `activityMilestones` are refused, and the refusal names `_milestones` as the key to write. `resolveObjectMilestoneSummary` (`@objectstack/spec/system`) reads it along the locale chain.
  - **Timeline rows.** A fired milestone's `sys_activity` row now stores a summary code (`metadata.summary_message`, `key: 'activityMilestone'`): the pair, and each interpolated token's value with the select option it matched. On a read whose caller has a locale, a language that translates the milestone serves the row's `summary` composed from its template, a select token named by the option label in that language. The stored `summary` is unchanged — the authored sentence — and a language with no entry, a read with no locale, and every row written before this change read it as stored. A tenant that reworded a packaged milestone's `summary` keeps its words. The field redaction still judges the composed text by the fields the row was composed from.
  - **Extraction and references.** `os i18n extract` scaffolds the key for each milestone pair (the first entry of a repeated pair, the one that fires), and the translation-reference rule flags a `_milestones` key over a pair no milestone of the object declares.
  - **Docs.** `content/docs/ui/translations.mdx` and the i18n standard's reference table name the key.
- 44ccf94: fix(plugin-audit): a milestone row written before its template gained a token reads its stored sentence, not a translation with a hole
  
  Clause-②: no
  Metadata-protocol: none
  
  A fired milestone's activity row now also stores the names of every `{token}` its template held (`names` in the row's summary code). A reader whose language translates the milestone composes the translation only when each token it names either has the row's stored value or was in the template and empty; a token the app added to the template after the row was written, or one only the translation names, leaves the row's stored sentence in place, which has no hole. A row written before this change carries no names, so it composes only when every token of the translation has a stored value.
  
  Also: the `{token}` pattern has one exported definition (`milestoneTokenRe`, `activity-summary-message.ts`) that the writer and the reader share; a read answers each milestone's translation once and reads each object's packaged base once, instead of once per row; and two `@objectstack/spec` doc comments on `scalarOverridesPackagedBase` now name the five scalars it is asked about.
- fd9ac00: feat(service-knowledge): each source's sync state is one durable record, the same on every node
  
  Clause-②: yes (widening) — a new system object `sys_knowledge_sync_state` and its Setup entry, new `@objectstack/service-knowledge` exports (the store, its types, `KnowledgeIndexStatusBuild`, the Setup entry), new `index_status` members (`build.counts`, `failures`, `syncStateError`, `queue`) and the build status `interrupted`, and one more object in plugin-audit's exclusion roster; nothing a caller read before is removed
  Metadata-protocol: none
  
  Each knowledge source now has one row in the new system object `sys_knowledge_sync_state` (declared in `@objectstack/platform-objects/system`, listed in the spec's platform object names, registered by `KnowledgeServicePlugin` with its manifest). The row holds the source (name, package, adapter, object), its last build (who started it, how it ended, its start and end times, its counts and one platform sentence) and its record syncs that failed and are not yet repaired (how many, first and last time, one sentence naming the record, the attempts and the kind of error). It never holds a field value or a provider's own error text.
  
  - Every node reads and writes the same row, so `index_status`, `os knowledge status` and Setup answer the same whichever node is asked, and a restart forgets nothing. A build that did not run is not written.
  - A build writes its start, its counts at most every ten seconds, and its end, for every trigger. A build left `running` by a node that stopped is closed `interrupted` by the next boot (only while its build lease is free) or by the next node that takes the lease.
  - Each dead-lettered record sync adds one failure; a sync that succeeds on a retry adds nothing. The first failure of a source asks for one reconcile of it after the quiet period. A completed reconcile clears the failures recorded before its walk and removes their dead letters; failures during the walk stay.
  - `index_status` answers each source's `build` from the row: `counts` (pages, rows read, written, unchanged, purged, cannot be indexed) beside the members it carried before, `sourceId`, `progress` and `result` (both deprecated in favour of `counts`), filled from the same row; the status vocabulary adds `interrupted`. It also answers `failures`, and the queue's pending count under `queue`. A composition with no durable record (no manifest service or no data engine) answers this node's build record, as before.
  - The `rebuild` action answers once the build holds the source's lease and its start is recorded. A build that did not start still answers `ok`, as before, with `build.status` `not-run` and the reason in the message.
  - Setup gets a **Knowledge Sync Status** entry beside the Knowledge settings, for accounts with `manage_platform_settings`. The object is engine-owned with `get`/`list` only: no data door writes it.
  - `os knowledge status` prints the last build, the failed syncs and the queue's pending count without the per-node caveat. `os knowledge rebuild` follows the build through the durable record and no longer infers its end from the index state; a rebuild the server did not start (`not-run`) now exits 1 at once, with or without `--no-wait`. On the `memory` adapter the index stays per process, which the command says when the build ends.
  - `@objectstack/plugin-audit` leaves `sys_knowledge_sync_state` out of `sys_audit_log` and `sys_activity`, beside `sys_job_queue` and `sys_job_run`: the service's writes to a source's row (its start, progress every ten seconds, end, failures, clears) write no ledger or activity row.
  - `@objectstack/service-knowledge` now depends on `@objectstack/platform-objects` at runtime (it was a dev dependency).
  
  Nothing to migrate: the table is created by schema sync, and the first build or failure fills it.
- eb8895f: Setup entries contributed by capability packages name the new group ids; the Approvals Inbox leaves Setup
  
  Clause-②: no
  Metadata-protocol: none
  
  Setup's navigation was regrouped into ten groups (#39050). The entries these packages contribute now name the new group ids directly, so a boot carrying them draws no `nav_contribution_group_renamed` notice. Where a retired group was split, each entry names the group the regrouping put it in:
  
  - **Access & Sharing:** Position Holders and Permission Set Assignment (`@objectstack/plugin-security`, formerly in People & Organization) after Positions and Permissions, then Sharing Rules and Record Shares (`@objectstack/plugin-sharing`).
  - **Apps & AI:** Browse Marketplace (`@objectstack/cloud-connection`) right after Installed Apps; Knowledge and Knowledge Sync Status (`@objectstack/service-knowledge`) before AI Model Service; Connect an AI Assistant (`@objectstack/mcp`) last.
  - **Routing & Approvals:** Requests, Action History and Delegations (`@objectstack/plugin-approvals`), then Assignment Rules, Queues and Queue Members (`@objectstack/plugin-sharing`). Moving these three does not change who sees them. Each already carries the `manage_platform_settings` gate that Routing & Approvals requires, so a Setup user without that permission was not shown them before and is not shown them now.
  - **Audit & Data:** the Audit Log (`@objectstack/plugin-audit`) first.
  - **Company Settings:** Branding (`@objectstack/service-settings`) first.
  - **Notifications:** Notification Templates first and Notification Preferences after the email and SMS channels (`@objectstack/service-messaging`).
  - **Login & Security:** SSO Providers and SCIM Credentials (`@objectstack/plugin-auth`), when wired.
  - **Integrations & Developer:** Datasources (`@objectstack/service-datasource`), Cloud Connection (`@objectstack/cloud-connection`), Webhooks and HTTP Deliveries (`@objectstack/plugin-webhooks`), Slack (`@objectstack/service-messaging`).
  
  Connect an AI Assistant keeps its Setup audience: it sat in a group gated on `manage_platform_settings`, and Apps & AI carries no gate, so the entry now carries that gate itself. A Setup user without `manage_platform_settings` still does not see it; everyone keeps the Account app's entry.
  
  The Approvals Inbox entry (`nav_approvals_inbox`) is no longer in Setup. It opened the caller's own approval inbox, the page the personal app's inbox opens; Setup keeps the administrator's entries (Requests, Action History, Delegations). A request opened from Requests is its record page, where the decision is taken. The inbox's own address is unchanged.
  
  No action needed: nothing an app author writes changes.
- dffe83e: feat(plugin-audit): a comment thread stores who took part in it, so "threads involving me" is one filter
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `sys_comment` gains `participants`, a read-only list of user ids on a thread's top-level comment: its author, the author of every reply at any depth, and everyone any comment of the thread mentions. On a reply it is `null`. "The threads involving me" is now one read: `parent_id: { $null: true }, participants: { $contains: USER_ID }` (element membership on SQLite, PostgreSQL and MySQL).
  
  The platform keeps the list for every caller: a new top-level comment is stored with its author and the people it mentions; after a reply, after an update that names `mentions`, `parent_id` or `thread_id`, and after a delete, the record's discussion is read again and any list that no longer matches is rewritten (a system write that keeps the comment's `updated_at`). The list is the rule the comment panel's "involving me" filter already applies to a record's loaded threads, and the two are pinned equal. A client's value never lands: the create stamp replaces it silently, an ordinary update has it stripped and reported in `droppedFields`, and an update under `preserveAudit` has it dropped. Who a reply notifies is unchanged.
  
  The list is eventually consistent: two replies landing together can leave it one reply behind for a moment, and the keeper re-checks after every write it makes until a pass changes nothing. Each rewrite is a system update the audit writer records (a ledger row and an activity row), and deleting a user removes them from every list that names them.
  
  **After upgrading, run the backfill.** Threads written before this release carry no list, and the filter does not find them until `os migrate comment-participants --apply` writes their lists. Dry run first (`os migrate comment-participants`); it is idempotent, so a second run changes nothing.
- 0c45d66: feat(plugin-audit,spec,client): one read returns the comment threads on the records a list filter selects, as the caller
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Widened: a new route, `POST /api/v1/comments/threads/query`, mounted by plugin-audit's comment registrar beside the resolution and own-comment delete doors. The body (`CommentThreadsQueryRequestSchema`, strict) names an object and carries a list's filter in the `GET /data/{object}` syntax, with `showResolved`, `onlyMine`, `limit` (1 to `COMMENT_THREADS_MAX_LIMIT`, default `COMMENT_THREADS_DEFAULT_LIMIT`) and an opaque keyset `cursor`; the answer (`CommentThreadsQueryResponseSchema`) is one page of the object's top-level comments on the records the filter selects and the caller may read, newest first, each with its record's id and display name, its reply count at any depth and its latest three distinct repliers, and the next page's cursor. Every step runs as the caller: the engine plans the caller's read of the object with the filter (`ObjectQL#planReadScope`) and places it in the comment read as one subquery, so a view past the 1,000-id cap is answered in full; its refusals are the answer (`PERMISSION_DENIED` for a caller with no read on the object or a filter on a field the caller cannot read, `INVALID_FILTER` on MongoDB and OData). A query parameter, an unknown body key, a `limit` out of range or a cursor the read did not issue is `400 VALIDATION_ERROR` before anything is read, and a filter the list read cannot lower is `400 INVALID_FILTER`, as `GET /data/{object}` answers it, never dropped; an object with `enable.feeds: false` is `403 FEEDS_DISABLED`. The read is served on a kernel with an HTTP server; the hosted dispatcher's `/comments` domain does not claim it. `client.comments.queryThreads` is its SDK method. `@objectstack/objectql` exports the `PlanReadScopeOptions` and `ReadScopeComparand` types. No new error code. `Metadata-protocol: added`: the request and response schemas enter the `api` authorable-surface shard, which the level axis reads as added keys, so `@objectstack/spec` is a `minor`; nothing an author writes in an object, view or app definition changes.
- 93a189f: feat(runtime, plugin-audit): a hosted kernel serves the comment threads read
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `POST /api/v1/comments/threads/query`, the read behind the list page's comment panel, now answers on a kernel with no HTTP server of its own (a hosted tenant kernel), as it already did on a self-hosted one:
  
  - the dispatcher's `/comments` domain claims it beside the three comment doors and forwards the request, body and query string unread, to the `comments` service;
  - the service runs the same registration the self-hosted mount runs, so the caller, the strict body, the refusal of any query parameter and the read's own refusals (`400`, `401 UNAUTHENTICATED`, `403 FEEDS_DISABLED`, `403 PERMISSION_DENIED`, `404 OBJECT_NOT_FOUND`) are the same bytes on both shapes;
  - on the hosted shape the dispatcher's two preamble gates run before the service: a signed-in caller who is not a member of the request's environment is refused `403 PROJECT_MEMBERSHIP_REQUIRED`, which the self-hosted mount does not answer, and a session that still owes a sign-in step is refused `403` with the authentication policy's own code by the dispatcher's gate instead of by the read. Stricter than the self-hosted mount, never looser;
  - the same holds on a host composed as `objectstack serve` / `objectstack dev` composes one, through the dispatcher plugin's fallback;
  - a hosted kernel without `@objectstack/plugin-audit` answers `501 NOT_IMPLEMENTED`, never a route miss.
  
  Before, a hosted kernel answered the read `404 ROUTE_NOT_FOUND` and its boot log said the read was not served there; that clause is gone. `client.comments.queryThreads` is unchanged and now reaches both shapes; its JSDoc names both.
- 3dc3983: perf(plugin-audit): the comment threads read counts replies with one grouped read, and pages at PostgreSQL microsecond precision without skipping a thread
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `sys_comment` gains `thread_root_id`, a read-only column the platform writes on each reply: the id of the top-level comment the reply's `parent_id` chain leads to within its record's discussion, or the reply's own id when it is in no thread; `null` on a top-level comment. A reply belongs to a thread up to 15 levels below its top-level comment, the rule a thread's participants are already kept by; a reply 16 or more levels deep belongs to none. The create stamps a reply from its parent, and the keeper that maintains `participants` corrects every stamped root of a discussion in the same reconcile and the same system write (the comment's `updated_at` kept), so a re-point or a delete moves the roots under it. After a write it stamps only the rows that write wrote, so a reply on a discussion full of older replies never turns into one system update (with its audit and activity rows) per older reply. A client's value never lands: the create stamp replaces it, an ordinary update has it stripped and reported in `droppedFields`, and an update under `preserveAudit` has it dropped.
  
  The comment threads read (`POST /api/v1/comments/threads/query`) now takes each thread's reply count and latest distinct repliers from one grouped read of the page's replies by that column, and one read of each candidate replier's newest reply, as the caller. Before, it read every reply on the page's records and followed `parent_id` in the server. The answer's shape is unchanged. Two latest repliers who replied in the same millisecond are ordered by id. The exported `CommentThreadsEngine` type now requires `aggregate`, and without one the read answers 503. One count differs: a reply exactly 16 levels deep was counted before and is not now, matching the rule the participants list and the comment panel follow.
  
  The read's cursor now pages by the millisecond a thread was created in, then by id, compared at the millisecond on both sides. PostgreSQL stores microseconds while every read hands back milliseconds, so two threads a database default stamped microseconds apart could be skipped at a page edge. A page whose last millisecond may hold more threads ends with that millisecond read again by id, so the page and the cursor agree. A cursor issued before this release still reads.
  
  **After upgrading, run the backfill.** Replies written before this release carry no root. The read still counts them, by following each one up its chain, so no count drops, but that read grows with the number of such replies. `os migrate comment-participants --apply` stamps them (dry run first, `os migrate comment-participants`; idempotent). Until it runs, they stay unstamped: a later reply or a re-point stamps only the rows it wrote, so that a user's request never pays for a discussion's backlog.
- d0c7b71: perf(plugin-audit): the audit log indexes the system overview's audit counts
  
  Clause-②: no
  Metadata-protocol: none
  
  `sys_audit_log` declares two more indexes, `(created_at, action)` and `(created_at, user_id)`. The system overview dashboard counts the audit events of its date range grouped by action and by user; with single-column keys only, SQLite found the rows through the `created_at` index and then read each one from the table, and an audit row is wide (it carries the before and after state). On a ledger of about 200,000 rows each count read hundreds of megabytes from a cold cache and held the process for seconds. Each count is now answered from the new index alone.
  
  Nothing to do on upgrade: the next boot's schema sync builds both indexes on the existing table (on PostgreSQL concurrently, so writes are not blocked meanwhile). `os migrate plan` lists them as safe `create_index` operations for a deployment that runs with `OS_SKIP_SCHEMA_SYNC=1`.
- 79697ea: fix(plugin-audit): a reaction read that names its comments returns every reaction on the readable ones, however many there are
  
  Clause-②: no
  Metadata-protocol: none
  
  A caller-scoped read of `sys_comment_reaction` whose `where` names the comments it reads (`comment_id` equal to one id, or `comment_id: { $in: [...] }` of at most 2,000 ids, at the top of the `where` or in a top-level `$and`) is now answered from those comment ids: the gate asks which of them the caller can read and keeps their reactions, without first scanning reaction rows. Both discussion surfaces read reactions this way. Before, the gate scanned at most 2,000 reaction rows of the read and kept only the comments those rows named, so on a thread with more than 2,000 reactions the reactions of comments past that window were missing, `count` and `total` were short, and a paged read stopped early, with no error.
  
  Who can read what is unchanged: a reaction is still readable exactly when its comment is, and the reactions of a comment the caller cannot read stay out. A read that names no comment ids keeps the bounded 2,000-row scan and its existing warning; past that window it still omits reactions, so scope such a read by `comment_id`. Nothing to do on upgrade.
- 3adf532: feat(service-messaging): each sending feature registers its notification topics, and the preference options door serves each one's name, when it fires and its variables
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `GET /api/v1/messaging/preference-options` now serves, for each topic a sending feature registered, a `label`, a one-sentence `description` of when it fires and, where the sender declared them, its `variables`. The topic pickers in the Console still show the bare topic id: drawing the name and description is a later Console change (#39651). Which platform topics are offered now follows composition: a platform topic is offered only where the feature that sends it is composed and registers it, and four topics are newly offered on a fresh boot (`approval.approved`, `approval.rejected`, `approval.abandoned`, `org.announcement`). `GET /api/v1/messaging/me/preferences` lists each person's own notification preferences from the same topics, so a person's own list gains and loses the same topics by composition. A typed or stored topic value is still accepted everywhere: the list is a suggestion, not a closed set.
  
  - `@objectstack/service-messaging`: `MessagingService.registerNotificationTopics(descriptors)` registers the topics a feature sends: each descriptor carries the topic id, a `label` and a `description` (each an English `fallback`, with an optional catalog `key`), and optional `variables`. A malformed descriptor, or a topic another feature already registered, is refused with a `TypeError` and nothing from the call is kept. `GET /api/v1/messaging/preference-options` serves each registered topic with its `label` and `description`, and its `variables` only when the descriptor declares them (absent means not declared yet, so the generic variables apply; `[]` means the sender declared none), rendered in the caller's language where the catalog has an entry; topics that come only from flows or stored notifications carry none of the three. No sender declares variables yet. The registry is the door's only platform source: the fixed topic list the package kept (`PLATFORM_NOTIFICATION_TOPICS`, never exported) is deleted, and every topic it offered is now registered by the feature that sends it. The plugin registers the Slack link removal notice (`messaging.slack_link_removed`), the in-app message door's topic (`org.announcement`, now offered on a fresh boot) and core's Change Owner notice. The new types `NotificationTopicDescriptor`, `NotificationTopicText` and `NotificationTopicVariable` are exported.
  - `@objectstack/core`: exports `CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR`, the Change Owner topic's name and description.
  - `@objectstack/plugin-audit`: registers `collab.mention` and `collab.reply`.
  - `@objectstack/plugin-security`: registers `security.access_upgrade` and `system.upgrade_impact`.
  - `@objectstack/plugin-auth`: registers `auth.phone_otp` and `auth.phone_invite`.
  - `@objectstack/plugin-approvals`: registers the fifteen topics the approval service sends, among them `approval.approved`, `approval.rejected` and `approval.abandoned`, which no topic picker offered before.
  
  Each sender registers when the messaging service offers the member. A refusal is logged at `warn` without stopping the boot, and the registry keeps nothing from the refused call: those topics are then not offered at all (one collision drops every topic of that sender's call) unless a flow names one or the organization has stored one. The notices themselves are sent exactly as before.
- 3c852e6: Clause-②: no
  Metadata-protocol: none
  
  The `@mention` and comment reply notification topics (`collab.mention`, `collab.reply`) now reach the template and preference topic pickers with their name and description as catalog keys in each of the audit package's 11 languages, and with the payload members a template for them can use: `title`, `body`, `actorName`, `url` (in-app notices) and `mentionUrl` (e-mails). The topic texts are shown in the reader's language only once the preference-options door passes the caller's locale (#39969); until then that door serves the English fallback.
- 5a65139: feat(messaging): a notification mail carries the sender's picture inline; an html-only mail gets a text part
  
  Clause-②: yes (widening) — widened: `EmailSenderSurface.send` input gains `attachments`, `EmailChannelOptions` gains `getStorage` and `showSenderAvatarToOutsideRecipients`
  Metadata-protocol: none
  
  Who sees it: every recipient of a notification mail whose notice names the person who acted (an approval, a mention, a reply), and every recipient of an html-only mail.
  
  - **The sender's picture.** A notification template's html body may place `{{ sender_avatar }}`. The email channel then attaches the acting person's stored profile picture to the message as an inline part and the hole renders an image that references it. Only a PNG, JPEG or GIF of at most 64 KiB, uploaded by that person to this platform's own storage, is attached; anything else (no picture, a picture held as an outside address, a larger file) leaves the hole empty, never a broken image. Outside addresses are never fetched, and the stored file stays private: no public address and no signed link is made.
  - **Outside recipients.** A recipient outside the notification's organization (a typed address, or a user who is not a member) gets the mail without the picture unless the new Mail Delivery setting "Show the sender's picture to outside recipients" is on. It is off by default.
  - **Where the hole may sit.** `sender_avatar` is the one platform-built picture hole. A notification template is accepted with it only in the text of an ordinary element, and refused on save, naming it, anywhere else (an attribute value, a title, a textarea). The email-template authoring rule refuses it in the same places. The template preview renders it empty.
  - **The built-in approval and mention mails** are now html: the picture first, then the body with its line breaks kept, then the link as plain text. A built-in template whose html the save-time check would refuse is now refused when it is registered.
  - **Text part.** A mail sent with html and no text now gets a plain-text part derived from the html, stored with the sent mail, so a queued or recovered delivery sends the same text. A text the caller gives is sent as given.
  - **Resend.** An inline part now keeps its content id on Resend, so the image shows instead of arriving as an attachment beside a broken image.
- 28d9947: fix(types): a write refused under `strictReadonlyWrites` is answered `403 FIELD_NOT_ACCESSIBLE`, not `404 OBJECT_NOT_FOUND`; plus record-lock and audit retention texts
  
  Clause-②: no
  Metadata-protocol: none
  
  - **@objectstack/types:** the shared data-error classification now reads the engine's `ERR_READONLY_FIELD_REJECTED` refusal by its code and answers `403 FIELD_NOT_ACCESSIBLE`, naming the object and the read-only fields, the same answer the record-file door and the change-owner verb already give it. Before, the engine's sentence quoted the object and said "not", so the unknown-object text heuristic answered `404 OBJECT_NOT_FOUND` ("Object 'X' is not registered"). No public data door passes `strictReadonlyWrites` without translating the refusal itself, so this reaches in-process callers that let the refusal through.
  - **@objectstack/plugin-approvals:** the data layer's lock read no longer reads a line object's foreign keys a second time for the approval-passage check when none of its masters declares `closedStates` (no such master can be in a passage). Answers are unchanged.
  - **@objectstack/plugin-audit:** the README now says that a permanent delete (the recycle bin's purge) does not erase the copies of a record's field values in the audit log, the activity feed or notifications, and how long each one lasts.
  - **@object-ui/plugin-report:** the package README documented `ReportBuilder` as removed in the 9.0 cutover while the package exports it. It now documents the exported builder and its props, including the `emptySource` slot (a host block under the data source picker, handed `pickSource`), and keeps the removal note for the pre-9.0 authoring parts that are really gone (`ScheduleConfig`, `ChartConfig`, the column and grouping editors, the drill-handler helpers).
- c39a23b: Clause-②: yes (widening)
  Metadata-protocol: none
  
  The workbench activity feed no longer lists columns the platform maintains, a person's own preference edits, raw date-time values, or changes joined with an English semicolon. An activity row written by the CRUD mirror leaves out every column declared `hidden`, `readonly` and `system` together, and the `__search` search companion by name: its change, its summary code, its stored sentence and its `changed_fields` stamp no longer name them, so an organization rename reads 「名称：A → B」 without a 「Search Index」 line. The compliance ledger row still records those columns. The bell's Activity tab, Home's activity card and the `ActivityFeed` panel leave out an update a person made to their own user record when every field it changed is their picture or their language; a person renaming themselves still shows, and the row stays at rest for the record page and Setup. A change to a `date` or `datetime` field reads as the record page reads that field, in the display locale (「2026年12月8日 上午2:44」, not 「2026-12-08T02:44:57.206Z」), on the workbench feed, the record page's activity tab and a field's change-history card alike. The changes of one row are joined with the reading language's separator (`layout.activityFeed.changeJoiner`: `；` in Chinese, `; ` in English). Rows written before this change keep what they recorded.
- 3fd287b: Clause-②: yes (widening)
  Metadata-protocol: none
  
  Setup › Audit log now reads as a record of what people did. The Record column names a setting by its section and label (for example "Locale & region · Default time zone"), a granted permission set or position by its label, and a member by name; the stored id stays in the cell's tooltip and is still shown when nothing better resolves. The browser opens with the `recent` view's exclusions applied, so one setting save shows one row; a "Show internal trail" switch lists the store and history rows again. The `recent` view now also hides the metadata store (`sys_metadata`) and its history (`sys_metadata_history`); `sys_metadata_audit` stays listed.
  
  A recycle-bin restore is now written to the audit log as a `restore` row (ADR-0148 D2), one per restored record, with the recycle-bin entry id in its metadata. `restore` returns to the `sys_audit_log.action` options, appended last, and is readable through the same gate as create, update and delete. The sharing rule backfill object ("Sharing Rule Backfill") now has a Chinese name in zh-CN and zh-Hant.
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
- e968ae1: fix(plugin-audit): the audit log stops recording AI chat messages (`ai_messages`) and the AI-governance ledger (`sys_ai_audit_log`); AI conversations stay audited
  
  Clause-②: no
  Metadata-protocol: none
  
  Two consumers can notice: an export of the audit log, and a SIEM stream that forwards `sys_audit_log` inserts, no longer receive a row per stored AI message or per governed AI tool call, refusal or write hold. The transcript itself (`ai_messages`) and the AI-governance ledger (`sys_ai_audit_log`, with its own export and its own SIEM stream) are unchanged and remain where those are read. Rows already stored stay: nothing is deleted or migrated (ADR-0057: an exclusion only stops creating rows).
  
  The two names join the writer's closed exclusion list (`SKIP_OBJECTS`, exported as `AUDIT_EXCLUDED_OBJECTS`) under a third reason: the AI assistant's own record of its turns, written by the AI service under the system context with no person on the row. Before, each question cost several ledger and activity rows naming no one, a full copy of each message among them, and a deleted conversation's text stayed readable in the ledger. A conversation's create, rename and delete (`ai_conversations`) are a person's acts through the data door and are still recorded, as before (maintainer ruling D on #39273).
  
  Because the list is shared, the same two objects also leave the record-view audit (`read-audit`: an opt-in naming either is refused with a warning) and the parent enumeration of the ledger's and the activity stream's read gates. Of the rows already stored about these two objects, a ledger row is still served to a holder of the audit capability (`view_all_audit_log`, administrators by default) and no longer to a reader the gate narrows, and an activity row is no longer served to any reader (that gate exempts no one); system-context reads are not narrowed. No spec key and no object-level flag are added.
- Updated dependencies [2fa5aec]
- Updated dependencies [18cba2c]
- Updated dependencies [1a55571]
- Updated dependencies [c2436f0]
- Updated dependencies [c7478b3]
- Updated dependencies [0296d97]
- Updated dependencies [8236d9b]
- Updated dependencies [1d28405]
- Updated dependencies [b02484e]
- Updated dependencies [7a3f86c]
- Updated dependencies [9abc732]
- Updated dependencies [80ff391]
- Updated dependencies [52a2398]
- Updated dependencies [b503291]
- Updated dependencies [cc03bdc]
- Updated dependencies [f38a3ca]
- Updated dependencies [ef39b2c]
- Updated dependencies [a73edb3]
- Updated dependencies [93fa4f9]
- Updated dependencies [1d19acf]
- Updated dependencies [1cbcf46]
- Updated dependencies [1c05546]
- Updated dependencies [9fea316]
- Updated dependencies [38f702c]
- Updated dependencies [42b4d09]
- Updated dependencies [22e1089]
- Updated dependencies [4ffe9d3]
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
- Updated dependencies [4db08d5]
- Updated dependencies [c9b3f7a]
- Updated dependencies [01e6af6]
- Updated dependencies [8e46424]
- Updated dependencies [d5ece3e]
- Updated dependencies [f4dbcc2]
- Updated dependencies [d17adf5]
- Updated dependencies [9c29d73]
- Updated dependencies [bf69cb4]
- Updated dependencies [4026c44]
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
- Updated dependencies [a6cf988]
- Updated dependencies [f19e6c6]
- Updated dependencies [feb9b79]
- Updated dependencies [b7d2474]
- Updated dependencies [50f85e9]
- Updated dependencies [4b1eb0e]
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [cf4d9b2]
- Updated dependencies [8856afc]
- Updated dependencies [c480f33]
- Updated dependencies [d9bc148]
- Updated dependencies [9062756]
- Updated dependencies [c42a045]
- Updated dependencies [d33183a]
- Updated dependencies [d578952]
- Updated dependencies [65b67be]
- Updated dependencies [1caee8c]
- Updated dependencies [cdb327f]
- Updated dependencies [5cd2b54]
- Updated dependencies [6ffa816]
- Updated dependencies [09ba0c7]
- Updated dependencies [43639a6]
- Updated dependencies [b863d2b]
- Updated dependencies [89ea9bf]
- Updated dependencies [e75a528]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [c321914]
- Updated dependencies [be2df75]
- Updated dependencies [61722e9]
- Updated dependencies [37f7814]
- Updated dependencies [8384d18]
- Updated dependencies [f6902e9]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [3d6dea2]
- Updated dependencies [e6fa510]
- Updated dependencies [6d0089c]
- Updated dependencies [99ece3c]
- Updated dependencies [3cfa5bc]
- Updated dependencies [bfd1049]
- Updated dependencies [2495486]
- Updated dependencies [16a96ac]
- Updated dependencies [f4de1de]
- Updated dependencies [4890cd0]
- Updated dependencies [53c9575]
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
- Updated dependencies [74a15cb]
- Updated dependencies [c99156e]
- Updated dependencies [c8e9bec]
- Updated dependencies [7ee7a61]
- Updated dependencies [9b6db73]
- Updated dependencies [7c122ff]
- Updated dependencies [50d6da8]
- Updated dependencies [f98f18c]
- Updated dependencies [401eb44]
- Updated dependencies [29f1280]
- Updated dependencies [eb7ad70]
- Updated dependencies [de25d58]
- Updated dependencies [7dd1a2f]
- Updated dependencies [fe19096]
- Updated dependencies [4fb7169]
- Updated dependencies [d953558]
- Updated dependencies [af566c2]
- Updated dependencies [81f2ff8]
- Updated dependencies [cedc094]
- Updated dependencies [bb1c55d]
- Updated dependencies [d7c257e]
- Updated dependencies [40e22f1]
- Updated dependencies [17ed9e7]
- Updated dependencies [5dbcc02]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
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
- Updated dependencies [ad3d04f]
- Updated dependencies [236c804]
- Updated dependencies [d71fe59]
- Updated dependencies [c261a7c]
- Updated dependencies [58570d8]
- Updated dependencies [f548bdc]
- Updated dependencies [e72f2aa]
- Updated dependencies [a5a5312]
- Updated dependencies [f2a990b]
- Updated dependencies [a23164e]
- Updated dependencies [8c5a81e]
- Updated dependencies [6943af1]
- Updated dependencies [81c68b3]
- Updated dependencies [6db1dc2]
- Updated dependencies [78437e2]
- Updated dependencies [751e839]
- Updated dependencies [ed4d322]
- Updated dependencies [eb683b8]
- Updated dependencies [c06dac7]
- Updated dependencies [0628e08]
- Updated dependencies [b7fe94a]
- Updated dependencies [b7fe94a]
- Updated dependencies [0b2118f]
- Updated dependencies [81eae2b]
- Updated dependencies [ad65d82]
- Updated dependencies [cb5a975]
- Updated dependencies [92e0475]
- Updated dependencies [d12ac84]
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
- Updated dependencies [7be1eed]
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
- Updated dependencies [756df0a]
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
- Updated dependencies [24ff03c]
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
- Updated dependencies [c8d4b90]
- Updated dependencies [00aa574]
- Updated dependencies [15e80d2]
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
- Updated dependencies [9c57bd2]
- Updated dependencies [fbb62e1]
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
- Updated dependencies [fce6f78]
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
- Updated dependencies [088852b]
- Updated dependencies [66452df]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [038ccf5]
- Updated dependencies [2776e88]
- Updated dependencies [c3da753]
- Updated dependencies [191235b]
- Updated dependencies [9a65a48]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [579b857]
- Updated dependencies [68aa1be]
- Updated dependencies [d92684a]
- Updated dependencies [50b4bf8]
- Updated dependencies [6b7b305]
- Updated dependencies [91875c7]
- Updated dependencies [520cf3f]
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
- Updated dependencies [8071f35]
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
- Updated dependencies [e81a44f]
- Updated dependencies [d085e6c]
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
- Updated dependencies [ba2d960]
- Updated dependencies [945334e]
- Updated dependencies [4fd11b9]
- Updated dependencies [6c5a317]
- Updated dependencies [b29b77a]
- Updated dependencies [f5f77c8]
- Updated dependencies [f4d02e6]
- Updated dependencies [f19ee34]
- Updated dependencies [f7252bc]
- Updated dependencies [91fc398]
- Updated dependencies [c1fb1fe]
- Updated dependencies [a5fe764]
- Updated dependencies [d042837]
- Updated dependencies [af457fe]
- Updated dependencies [c35318c]
- Updated dependencies [1dccbb1]
- Updated dependencies [babd67f]
- Updated dependencies [62eecbc]
- Updated dependencies [b993a58]
- Updated dependencies [e542b7b]
- Updated dependencies [a5e71ae]
- Updated dependencies [0d68ce2]
- Updated dependencies [ca26605]
- Updated dependencies [2d6102c]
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
- Updated dependencies [eecae94]
- Updated dependencies [9e0ca91]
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
- Updated dependencies [fc7534a]
- Updated dependencies [77d1564]
- Updated dependencies [1a3eb7f]
- Updated dependencies [f28c39f]
- Updated dependencies [7341b89]
- Updated dependencies [1fe9c62]
- Updated dependencies [93e0354]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [afc64fc]
- Updated dependencies [3497d8e]
- Updated dependencies [1e87dc1]
- Updated dependencies [0c45d66]
- Updated dependencies [c19307a]
- Updated dependencies [b706ec6]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [1e0063f]
- Updated dependencies [360820b]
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
- Updated dependencies [061948f]
- Updated dependencies [526d87e]
- Updated dependencies [8f241d4]
- Updated dependencies [d6508b1]
- Updated dependencies [d362eaa]
- Updated dependencies [27d92b1]
- Updated dependencies [8b1560b]
- Updated dependencies [4eef1f5]
- Updated dependencies [3c0e8b4]
- Updated dependencies [5f55f96]
- Updated dependencies [54e71e9]
- Updated dependencies [3e83ef2]
- Updated dependencies [4b7826d]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [89b6da3]
- Updated dependencies [011532e]
- Updated dependencies [01edf99]
- Updated dependencies [259cc46]
- Updated dependencies [ec3df88]
- Updated dependencies [14de0ff]
- Updated dependencies [6e07cd8]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [3adf532]
- Updated dependencies [d99b3da]
- Updated dependencies [bf95e78]
- Updated dependencies [8fdb82a]
- Updated dependencies [8fdb82a]
- Updated dependencies [bb1eb21]
- Updated dependencies [2475dac]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [389b4f9]
- Updated dependencies [c9a2c40]
- Updated dependencies [2affdcd]
- Updated dependencies [7017e4e]
- Updated dependencies [28d9947]
- Updated dependencies [c24c527]
- Updated dependencies [8e8b136]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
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
- Updated dependencies [c385d91]
- Updated dependencies [e5d395d]
- Updated dependencies [860fa47]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [784e769]
- Updated dependencies [1602a49]
- Updated dependencies [c0847eb]
- Updated dependencies [cf323ff]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [33a4274]
- Updated dependencies [b82e007]
- Updated dependencies [04a5aaf]
- Updated dependencies [fd4fd3d]
- Updated dependencies [5c80f89]
- Updated dependencies [b931a45]
- Updated dependencies [00347b5]
- Updated dependencies [35d5985]
- Updated dependencies [8824573]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [1fa1195]
- Updated dependencies [24810d7]
- Updated dependencies [bc3a0ac]
- Updated dependencies [a071255]
- Updated dependencies [9fd31c7]
- Updated dependencies [01e2725]
- Updated dependencies [a5e49ac]
- Updated dependencies [5d8d69d]
- Updated dependencies [66c854d]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [b3247dd]
- Updated dependencies [98a4b0c]
- Updated dependencies [372ce7c]
- Updated dependencies [c059e60]
- Updated dependencies [398a798]
- Updated dependencies [57357ab]
- Updated dependencies [69dd4b0]
- Updated dependencies [fd06b7a]
- Updated dependencies [69dd4b0]
- Updated dependencies [babd660]
- Updated dependencies [df8a1b8]
- Updated dependencies [75925e1]
- Updated dependencies [dbf103d]
- Updated dependencies [ed32a0a]
- Updated dependencies [7d50dc8]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [bc2aaf1]
- Updated dependencies [4e55e4e]
- Updated dependencies [64b278e]
- Updated dependencies [4101f1f]
- Updated dependencies [53a5506]
- Updated dependencies [695b9db]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [ecd4b2b]
- Updated dependencies [05e645b]
- Updated dependencies [d5be690]
- Updated dependencies [6f32107]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
- Updated dependencies [9e8a3b9]
  - @objectstack/spec@19.0.0
  - @objectstack/objectql@19.0.0
  - @objectstack/platform-objects@19.0.0
  - @objectstack/plugin-hono-server@19.0.0
  - @objectstack/types@19.0.0
  - @objectstack/core@19.0.0
  - @objectstack/metadata-core@19.0.0

## 18.6.0

### Minor Changes

- 9e6fee1: feat(spec, plugin-audit): a sealed object names its chain column with `lifecycle.seal.chainField`
  
  Clause-②: yes (widening). A sealed object may name its chain column with `lifecycle.seal.chainField`; the default stays `tenant_id`, and an object that seals today is byte-identical.
  Metadata-protocol: added
  Skills-docs: follow-up #33773
  
  An audit-class object that declares `lifecycle.seal` was sealed only when it had a `tenant_id` column, because the sealer read each row's organization from that column alone. An object whose organization lives in the tenant column the platform injects, `organization_id`, was reported at `error` every hour and never sealed.
  
  - **The key.** `lifecycle.seal.chainField` names the column whose value is the organization chain a sealed row joins, for example `seal: { valueFields: ['payload'], chainField: 'organization_id' }`. It is optional. An object that names none chains by `tenant_id`, as before.
  - **Refused at authoring.** A named column the object does not have is refused at `lifecycle.seal.chainField`, with the reason. Declared fields count, and so do the columns the platform injects: `organization_id` counts unless the object opts out of the tenant column (`systemFields: false`, `systemFields.tenant: false`, `tenancy.enabled: false`).
  - **Also refused there: a column that cannot name an organization.** A column whose value is not one text on every store (a number, currency, percent, rating, slider, progress, summary, boolean, toggle, date, datetime, JSON-shaped or multi-value column, the injected `updated_at` included), which would put rows into the deployment chain with no report; `id` and `created_at`, which order the sealed rows; and a column `valueFields` also lists, whose value the chain would carry in clear. Name a text or lookup column that holds the organization id.
  - **Fixed once sealed.** Changing `chainField` on an object that already has checkpoints seals the last sealed hour's rows again under the new column, which `os audit verify` reports as `listed_twice`, and `--org` then reads the earlier rows as `late`. Both fail the check.
  - **One reader.** The sealer, `os audit verify`'s live check and the proof bundle it writes read a row's chain value through one function. `os audit verify --org X` reports the rows of organization `X` whichever column holds it.
  - **Bytes unchanged.** The checkpoint's signed `tenant_id` member keeps its name and carries the chain column's value. For an object chained by `tenant_id`, the leaf input, the signed body and the root are byte for byte what they were.
  - **Still reported, not refused.** Authoring judges only a named `chainField`; the default `tenant_id` is not judged. An object that names no chain column and has no `tenant_id` still parses: the sealer reports it at `error` and does not seal it, as before. It does the same for a definition that reached the registry without the parse and names a column it lacks, and for an object chained by `organization_id` that its deployment declares platform-global, which withholds that column. Refusing the default case at authoring is a narrowing, and #34352 carries it.
  
  ADR-0154 gains a note recording the key under D10, and how D5's "its `tenant_id` names" reads with it.

### Patch Changes

- 35c9a30: feat(plugin-audit, cli)!: an `os migrate audit-* --apply` run holds the audit seal lock for its whole run, each sealer pass skips while it is held, and where the database offers no session lock a run on a sealed object needs `--sealer-stopped`
  
  Clause-②: yes (narrowing) — narrowed: `os migrate audit-key-material`, `os migrate audit-mail-bodies` and `os migrate audit-metadata-bodies` with `--apply` now refuse a run that rewrites an object declaring `lifecycle.seal` when that object's database offers no session lock (SQLite, Turso) unless `--sealer-stopped` is passed, and on Postgres or MySQL refuse when a sealer pass or another run still holds the audit seal lock after ten minutes; 18.4.0 ran both. `os migrate audit-side-copies`, new in this release, holds the lock and takes the flag from its first release. Widened: the `--sealer-stopped` flag, and new exports — `@objectstack/objectql` `acquireDatabaseSessionLock`, `tryDatabaseSessionLock`, `databaseSessionLockPgKey` and the types `DatabaseSessionLock`, `DatabaseSessionLockRunOptions`, `DatabaseSessionLockWait`; `@objectstack/plugin-audit` `holdAuditSealLock`, `AUDIT_SEAL_LOCK_NAME`, `AUDIT_SEAL_LOCK_WAIT_MS`, `STORED_METADATA_BODY_REWRITTEN_OBJECTS` and the types `AuditSealLockEngine`, `AuditSealLockFinish`, `AuditSealLockHold`.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed or renamed, and nothing stored is rewritten: the moved answer is whether an os migrate audit-* --apply run may proceed while a sealer could be sealing the rows it rewrites. The one-line fix for a refused run is in the body: stop the servers that seal the database and pass --sealer-stopped, or let the sealer pass finish. -->
  
  **BREAKING** for an `os migrate audit-* --apply` run on a deployment where an app declared `lifecycle.seal`. On SQLite or Turso the run now stops before writing anything and names the flag: stop every server that seals the database, then re-run with `--sealer-stopped`. On Postgres or MySQL the run waits up to ten minutes for a sealer pass in flight, then refuses, having changed nothing: run it again once that pass has finished. A run that rewrites no sealed object is unchanged on every database, and so is every dry run. No object declares `lifecycle.seal` by default, so a deployment that did not opt in sees no change.
  
  **The audit seal lock (ADR-0154 D3, as amended 2026-11-14).** A sealer pass and an `os migrate audit-*` rewrite no longer work on a sealed object at the same time. That race let a pass seal a row's old value while the rewrite redacted it, and `os audit verify` then reported the sanctioned redaction as a modified row. The lock is a database session lock named `objectstack:audit-seal`, a Postgres advisory lock or a MySQL `GET_LOCK` on a connection of its own, taken on the database that holds each sealed object's rows (its hot store, where that differs from the primary database).
  
  - Each sealer pass takes it beside the cluster lock `audit.sealer`. While another session holds it, the pass seals nothing and says so at `info`, once an hour while it lasts; the next pass tries again. A checkpoint is written only while both locks still stand: a lock whose database session ended fails the object's pass, and the seed it had sealed is dropped.
  - An `--apply` rewrite (`os migrate audit-key-material`, `audit-mail-bodies`, `audit-metadata-bodies` and `audit-side-copies`) holds it from before its first write to after its last, archive runs included. A run whose lock's database session ended before it finished says so, names `os audit verify`, and exits non-zero.
  - Two replicas with no cluster service now also keep their passes apart through this lock on Postgres and MySQL.
  - Two datasources that reach one lock namespace — one Postgres database, or two schemas of one MySQL server — share one lock: a pass or a run takes it once there and never waits on itself.
  - On MySQL, lock names are server-wide: a rewrite on one database of a server makes the sealer of another database on that server skip its passes while it runs.
  
  **`@objectstack/objectql`.** The schema-migration lock and the audit seal lock share one implementation of a named database session lock, now exported: `acquireDatabaseSessionLock` (wait, then refuse), `tryDatabaseSessionLock` (once, never waiting: the lock, `'held'`, or `null` where the database offers none) and `databaseSessionLockPgKey`. A held lock's `isHeld()` asks its own session whether it still stands. With `ownLocks` (`DatabaseSessionLockRunOptions`), a run that locks several datasources marks each session it opens, and a lock it finds held by one of its own sessions in the same database answers that lock instead of `'held'` or a wait. `acquireSchemaMigrationLock` takes the same statements, prints the same lines and refuses with the same message as before.
- bb3c163: feat(plugin-audit): a record write the in-product AI made for a person is marked on its `sys_audit_log` row
  
  Clause-②: no
  Metadata-protocol: none
  
  Before this change, a record the in-product AI changed for a signed-in person produced a `sys_audit_log` row identical to one that person typed. The write context already carried the AI's identity (`ExecutionContext.performedBy.agentId`, `conversationId` and `confirmationId`, surfaced to hooks as `provenance.performedByAgentId` and its siblings), but the record-write audit writer read only the OAuth client (`performedByClientId`).
  
  The writer now records the in-product AI the way it records an MCP OAuth client, in the row's `metadata`:
  
  - `performed_by`: the agent that ran, beside `on_behalf_of`, the person (the existing pair; no new actor vocabulary);
  - `conversation_id`: the AI conversation the write was made in;
  - `confirmation_id`: the pending item the person's approval decided, present only when the write needed a confirmation.
  
  `user_id` and `actor` still name the person, so ownership, joins to `sys_user` and existing readers are unchanged. A write the person made themselves still carries none of these keys. The action-invocation, data-export and dataset-query rows still record the OAuth client only.
  
  The `@objectstack/spec` descriptions of `ExecutionContext.performedBy` and `HookContext.provenance` no longer say these keys are not recorded; they name the metadata keys above. No schema shape changes.
- d6d0090: fix(i18n): Setup no longer shows five audit actions, or the AI settings help for conversation titles and two provider models, in English under a translated locale
  
  Clause-②: no
  Metadata-protocol: none
  
  The audit actions `package_unmanaged_import`, `credential_use`, `scim_refused`, `audit_signing_key_change` and `dataset_query` were still the English extract fill in all ten translated locales, so the audit log, its detail and the System Overview "Audit Events by Action" chart and table named them in English (for example "Credential Use" under zh-CN). They are now translated in zh-CN, zh-Hant, ja-JP, ko, es-ES, fr, de, pt-BR, ru and ar.
  
  On the AI settings page, the help under the conversation-title toggle ("When on, the LLM is asked to produce a short title …") had no translation in any locale, and neither had the model help of the DashScope and Cloudflare AI Gateway providers; zh-CN also lacked the OpenRouter API key hint. All of them are now translated. Only translation values change: no setting, key or audit action is added or removed.
- 18194fb: feat(plugin-audit)!: `sys_audit_log` records a SCIM user write whose Enterprise `manager` reference names no user, as one bounded `scim_manager_unresolved` row
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) This package adds one ledger action and its writer: no key of any authorable schema is added, removed, renamed or re-shaped and no stored row changes shape, so there is nothing for `objectstack migrate meta` to rewrite. The narrowing the PR declares is plugin-auth's SCIM answer, described in that package's note. -->
  
  **BREAKING** in the SCIM behaviour this row belongs to, not in this package: plugin-auth now refuses with SCIM `400 invalidValue` a manager link the admin endpoint would refuse (self, cycle, depth cap, cross-organization); plugin-auth's note has the details. Nothing this package already wrote or read changes.
  
  **The new row.** `sys_audit_log.action` gains `scim_manager_unresolved` (label "SCIM Manager Unresolved"), written by the SCIM writer on the `audit` slot (`recordScimManagerUnresolved`, beside `recordScimRefusal`, through the same insert). plugin-auth hands it one event when a SCIM user write it served named an Enterprise User `manager` whose reference resolves to no user that connection provisioned: the write is saved, `manager_id` is left as it was, and the event is recorded with one operator warning and this row.
  
  - **Bounded rate.** The row and the warning share one admission: one per SCIM connection per 10-minute window. The next row carries the number held back in between as `metadata.suppressed`. The admission happens inside the SCIM transaction, before the answer is known: a request refused after its reference was admitted still logs the warning and spends the window, so the next served unresolvable reference in that window is counted only in `suppressed`.
  - **Bounded content.** `actor` is the connection's service principal (`svc:scim:CONNECTION_ID`), `object_name` / `record_id` the `sys_user` the write was about, `tenant_id` the connection's organization, and `metadata` holds `scim_connection_id`, `reference_kind` (`id` or `unreadable`) and `manager_reference`, the reference as the directory sent it, cut to 256 characters (`manager_reference_truncated: true` when it was longer). Nothing else from the request or the user is recorded.
  - **Only served writes.** A refused request writes no such row (its `scim_refused` row is unchanged), and the row is written after the response, outside the SCIM transaction.
  
  Find them in the Audit Log under the "SCIM Manager Unresolved" action, or on the user's own audit history.
- 52ec26f: feat(plugin-audit): an audit checkpoint signer can sign ES256 beside Ed25519, and a host signer that takes over pins the local keys
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A host `audit.checkpointSigner` whose KMS cannot sign Ed25519 (Azure Key Vault signs EC and RSA keys only) can now sign **ES256** (ECDSA on P-256 with SHA-256). The live check of `os audit verify`, the redaction amendment writer and the offline check of a proof bundle (`--bundle --trusted-key`) all verify it (ADR-0154 D4 and D6, amended).
  
  - **The trusted key's type decides the algorithm.** A record carries no algorithm field. The public key a signer's `trustedPublicKey` answers is either an Ed25519 key's raw 32 bytes (unchanged) or an ES256 key's DER SubjectPublicKeyInfo, P-256, point uncompressed. The key id is the lowercase hex SHA-256 of exactly those bytes.
  - **An ES256 signature is `r || s`, 64 bytes** (IEEE P1363, the JWS form). A signer whose KMS returns DER (AWS KMS, Vault transit by default) converts it before returning. A DER signature does not verify.
  - **Fails closed.** Any other key type, curve or encoding is untrusted: P-384, RSA, a compressed point, an Ed25519 key in SPKI form. So is a key whose bytes do not hash to the id it was asked under. What such a key signed reads `untrusted_key`. The id check applies to every anchor. The local signer already answers only keys that hash to their id, so no Ed25519 chain changes.
  - **Unchanged:** Ed25519 key ids, the local signer (Ed25519) and the proof bundle format (`objectstack.audit.proof-bundle.v1`). Every chain sealed before this release verifies as before. An older CLI reads an ES256 key in a bundle as untrusted.
  
  **Switching to a host signer.** A registered host signer is the only trust anchor: the local key's derivation is not asked. Before the switch, run `os audit verify --out FILE`. The bundle's `keys` lists each trusted fingerprint with its public key. The host signer's `trustedPublicKey` must answer for exactly those fingerprints beside its own key. If it does, every checkpoint the local key signed stays trusted. If it does not, they all read `untrusted_key`. The `IAuditCheckpointSigner` docblocks in `@objectstack/spec/contracts` state both rules.
- 23a07c8: fix(plugin-audit): a host checkpoint signer, sink or cluster service that is registered but fails to resolve stops the sealer instead of falling back
  
  Clause-②: no
  Metadata-protocol: none
  
  The audit sealer (ADR-0154) resolves three host seams on each pass: `audit.checkpointSigner`, `audit.checkpointSink` and `cluster`. It turned every resolution error into "not registered". A host signer whose factory threw (a KMS client that cannot start, a missing credential) was therefore replaced by the local signing key, a failing sink dropped the off-host export, and a failing cluster service let the pass run on the in-process lock. Nothing was logged. A seam registered as a factory was never built at all, because the sealer used the synchronous accessor, so a factory-registered host signer was silently ignored.
  
  Now only an absent seam falls back: no host signer signs with the local key, no sink exports nothing, no cluster service takes the in-process lock, all as before. A seam that is registered and resolves is used, including one registered as a factory. A seam that is registered and fails to resolve stops the pass: no checkpoint is signed, and the sealer reports it at `error`, naming the slot, once while it lasts. Each pass retries.
  
  A host whose signer, sink or cluster registration was failing used to seal silently with the local key or without its lock; it now seals nothing until the registration is fixed. A working host sees no change.
- a1082f3: Clause-②: no
  Metadata-protocol: none
  
  The action-invocation, data-export and dataset-query rows in `sys_audit_log` now mark an in-product AI call the way the record-write row does. When the in-product AI performed the call for a person, `metadata` carries `performed_by` (the agent) beside `on_behalf_of` (the person), plus `conversation_id` and, when the person confirmed the call, `confirmation_id`. Before, these three rows read only an OAuth client from `performedBy` and recorded an in-product AI call as the person's own. An OAuth client stays the recorded performer, also when an envelope names both, and its rows never carry the two marks. A person's own call is unchanged. All four row kinds now apply one shared rule inside the package.
  
  In `@objectstack/spec`, the `ExecutionContext.performedBy` describe no longer says these three rows record `clientId` only. It now says they record the performer and the two marks by the same rule. The reader rule there and in the `HookContext.provenance.performedByAgentId` describe now also says which tell decides when both apply. The change is describe text only, with no change to schema shape.
- 9cf74ae: Clause-②: yes (widening)
  Metadata-protocol: none
  
  Four refusals the platform writes now carry a `userMessage` in the caller's language (the request locale, else the workspace default), beside a code, status and `message` that do not change. Before this a zh-CN user read each of them in English.
  
  - `404 RECORD_NOT_FOUND`: "This record does not exist, or you do not have access to it." (`record_not_found`). It names no id and no API name, and it says both causes because the by-id doors answer an unreadable id exactly as a missing one.
  - `403 PERMISSION_DENIED` for a query that filters, sorts or groups by a field the caller may not read (`query_field_not_readable`), from all four producers of that refusal: plugin-security, the approval snapshot guard, the audit parent-field guard and analytics. It names no field. The aggregate refusal is unchanged.
  - `403 DELEGATION_SCOPE_VIOLATION`, a delegated administrator's write outside their own scope (`delegation_scope_violation`). The gate's reason stays in `message`.
  - `409 RECORD_LOCKED` from an approval's record lock: the localized sentence is now also the `userMessage`, without the `RECORD_LOCKED: ` prefix. The bound refusals that name an API name for the developer mark none.
  
  The three sentences are new keys of the shared operation-message catalog (`BUILTIN_OPERATION_MESSAGES`, in `en`, `zh-CN`, `ja-JP` and `es-ES`), so a deployment can override them under `errors.<key>` where the producer holds an i18n service. The widening: `@objectstack/spec` adds the catalog keys `record_not_found`, `query_field_not_readable` and `delegation_scope_violation`; `@objectstack/core` exports `operationUserMessage(messageKey, caller)` and its caller type `UserMessageCaller` for producers that hold no i18n service, and `recordNotFoundError` takes the caller as an optional third argument. Every door that holds the caller's execution context passes it, the action door's subject load, the flow-start door's row admission and the bulk update faces' existence check included, so the same miss reads in the same language at the data, action and flow-start doors.
- 4c8e853: feat(plugin-audit): an @mention reaches the mentioned person by e-mail as well as the inbox, one e-mail per person per 10-minute window
  
  Clause-②: no
  Metadata-protocol: none
  
  Before, a `collab.mention` notification named no channel, so messaging delivered it to the in-app inbox alone. A person who was mentioned while away from the Console never heard of it.
  
  - **The mention now also goes by e-mail, on by default.** The mention writer keeps its inbox notice unchanged (one per comment and person). It then sends a second `collab.mention` emit with `channels: ['email']`. Both go through `messaging.emit` (ADR-0030 single ingress). Delivery preferences filter the e-mail like any channel: a person's `sys_notification_preference` row `(collab.mention, email, enabled: false)` mutes the e-mail and keeps the inbox notice. Approvals and every other notification are unchanged.
  - **One e-mail per person per 10-minute window.** The e-mail emit is deduplicated per organization, person and clock-aligned 10-minute window (`:00`, `:10`, …). The first mention of a person in a window sends the e-mail, and later mentions in that window go to the inbox only. A person gets at most one mention e-mail per window: at most two in any ten minutes when a burst crosses a window edge, and at most 144 a day. Hosted deployments cap platform-sent mail per day, and this is what keeps mentions inside that cap.
  - **What the e-mail says.** The subject is the notification title ("Alice mentioned you"), in the reader's language. The body is the comment preview, then one line that opens the record the comment is on. That line ships in every locale the plugin-audit catalog carries. The templates are code-declared through `MessagingService.registerBuiltinTemplates`, so an organization's own `sys_notification_template` row for `(collab.mention, email)` overrides them. The link is the inbox notice's `/{object}/{id}`, made absolute by the auth service's `getConsoleUrl`. It carries no token. Without an auth service the link stays relative. A comment whose thread names no record sends no e-mail.
- 3db857b: fix(plugin-audit): an activity row names a record whose `nameField` is a lookup by the target record's title, and a tracked yes/no change reads as words in the reader's language
  
  Clause-②: no
  Metadata-protocol: none
  
  **Lookup `nameField` labels.** An object titled by a lookup or `user` field (a project member with `nameField: 'person'`, a lookup to `sys_user`) was named in its activity rows by the stored foreign key: `Created Project Member "gCX6SR…"` in `record_label` and in every created, updated and deleted sentence, while the record page header showed the person's name. The CRUD mirror now follows such a title field to the target record's own title (ADR-0079's title field of the target), through the same resolver that already titles a referenced record inside a field-change summary: the target's declared API exposure must serve `get`, a credential or `internal` title column is never read, and the read is one `id: { $in }` query per write, projected to the id and the title column. An object titled by any other field pays no read for its label. A multi-value lookup names every title it holds. The label still declares the lookup field as its source, so a reader not served that field is still served the row without it.
  
  The title is read as the writer, not as the system. A writer the security layer refuses the target, or serves the target row without its title column, gets the stored value in the label, as before, and never a title the writer could not have read. An id the target has no row for also keeps the stored value. Rows written before this release keep the label they were written with.
  
  **Yes/no changes.** A tracked `boolean` or `toggle` field change read as the literals `false → true`, beside select changes that already read through their option labels (`Status: New → Converted; Converted: false → true`). The value is now stored in the summary code as a boolean and worded by two new message keys in the plugin's bundles, `messages.activityValueTrue` and `messages.activityValueFalse`, in all eleven platform languages. The stored sentence uses the write locale, and a read with a locale re-composes it in the reader's locale, as the verb templates are (`Converted: No → Yes`, zh-CN `已转化: 否 → 是`). A boolean field that declares its own options keeps reading through them. A fired milestone's sentence is the author's and still interpolates a boolean token as stored.
- 1ee3bb8: fix(plugin-audit): an activity text that names a referenced record by its title is served only to a reader served that title field and admitted to its object
  
  Clause-②: no
  Metadata-protocol: none
  
  **The rule.** An activity row names a referenced record by its title in three places: the record label of an object whose `nameField` is a lookup or `user` field, a tracked reference field's change, and a fired milestone's reference token. Each such text is served to a reader only when both of these hold for the object every such reference points at, the two answers `$expand` judges a target's title by at that level:
  
  - the reader is served the target object's title field (its ADR-0079 `nameField`) unmasked, by the security service's field answer, which also withholds a formula title computed from a field the reader may not read; and
  - the security service admits the reader to the target object. A reference field that declares `referenceNameVisible` lifts this object-level admission and never the field-level rule, as it does on `$expand`.
  
  Otherwise the text is served the way any activity text composed from a field the reader is not served already is: the row keeps its `record_id`, and the label or summary is left out of the row. A reader served each referenced title field and admitted to each referenced object, and every system read, are served the row as before.
  
  A target's declared API exposure (ADR-0049) is decided where its title is read: the mirror titles a reference only when the target's exposure serves `get`, and names every other referenced record by its stored id, so one sentence can title one reference and name another by its id. Such a sentence is judged by the two answers above for every reference it names, whatever the target's exposure.
  
  The judgement is made at read time from the security service's answers, once per referenced object per read; no row is read for it, and rows already written are judged the same way.
- 047f37b: fix(plugin-audit): an activity summary names a referenced record by a title the writer may read, else by its id
  
  Clause-②: no
  Metadata-protocol: none
  
  An activity row's summary can name a record another field points at: a tracked lookup change (`Account: Acme → Globex`) or a fired milestone's `{token}` (`Deal won by {owner}`). That title is now read in the writer's scope, the scope the row's own record label is already read in. When the writer may not read the referenced record, or may read it without its title column, the summary names it by its stored id, as it does for a record that no longer exists. The rule holds per id, so one change can title the side the writer may read and keep the id of the side it may not.
  
  A writer who may read the referenced record, and every system write, gets the same summary as before. Rows already written keep the summary they were written with.
- Updated dependencies [e53e02e]
- Updated dependencies [35c9a30]
- Updated dependencies [1f923d7]
- Updated dependencies [a00b422]
- Updated dependencies [64c4285]
- Updated dependencies [b1efa37]
- Updated dependencies [84e6bbb]
- Updated dependencies [fb79d47]
- Updated dependencies [69783b7]
- Updated dependencies [5af956f]
- Updated dependencies [bb17350]
- Updated dependencies [a061708]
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
- Updated dependencies [bb3c163]
- Updated dependencies [3c2fb32]
- Updated dependencies [d635555]
- Updated dependencies [0ac112f]
- Updated dependencies [c934631]
- Updated dependencies [4176c95]
- Updated dependencies [63e47fe]
- Updated dependencies [b005638]
- Updated dependencies [e5c2d76]
- Updated dependencies [db3bbd3]
- Updated dependencies [9f32c0f]
- Updated dependencies [109a903]
- Updated dependencies [2539ad9]
- Updated dependencies [568d416]
- Updated dependencies [98a4449]
- Updated dependencies [fdfccbf]
- Updated dependencies [fa1fb6f]
- Updated dependencies [d10f652]
- Updated dependencies [ba03d5e]
- Updated dependencies [3e49033]
- Updated dependencies [6091b64]
- Updated dependencies [6844e6b]
- Updated dependencies [021abd4]
- Updated dependencies [61ded62]
- Updated dependencies [75ab117]
- Updated dependencies [6080387]
- Updated dependencies [8fd5004]
- Updated dependencies [071323e]
- Updated dependencies [41ff7c3]
- Updated dependencies [aab8b31]
- Updated dependencies [e0670b9]
- Updated dependencies [50d655f]
- Updated dependencies [3a08833]
- Updated dependencies [0e2e4f5]
- Updated dependencies [d5e6b20]
- Updated dependencies [803f909]
- Updated dependencies [bef80d3]
- Updated dependencies [e0670b9]
- Updated dependencies [9e6fee1]
- Updated dependencies [52ec26f]
- Updated dependencies [c2cabce]
- Updated dependencies [6fb3d0c]
- Updated dependencies [2c296cf]
- Updated dependencies [fa9d695]
- Updated dependencies [d9c4b62]
- Updated dependencies [1ccb445]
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
- Updated dependencies [a8e09bb]
- Updated dependencies [ddab49d]
- Updated dependencies [1538596]
- Updated dependencies [21d84a8]
- Updated dependencies [b91cefa]
- Updated dependencies [4fb8790]
- Updated dependencies [a1082f3]
- Updated dependencies [f02f4f6]
- Updated dependencies [62d9d0d]
- Updated dependencies [e61af97]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [cc5472e]
- Updated dependencies [a825152]
- Updated dependencies [9cf74ae]
- Updated dependencies [c81f498]
- Updated dependencies [6c1f9b3]
- Updated dependencies [b633afe]
- Updated dependencies [aa0fde3]
- Updated dependencies [b85dff0]
- Updated dependencies [743308b]
- Updated dependencies [bb169c3]
- Updated dependencies [0465f4a]
- Updated dependencies [2487242]
- Updated dependencies [3a78b89]
- Updated dependencies [92a5cac]
- Updated dependencies [2f656af]
- Updated dependencies [d4b2a75]
- Updated dependencies [ad9b74b]
- Updated dependencies [e2a4c66]
- Updated dependencies [c37e47a]
- Updated dependencies [a6c2b83]
- Updated dependencies [6880b04]
- Updated dependencies [d18d54b]
- Updated dependencies [1354d2a]
- Updated dependencies [0593356]
- Updated dependencies [a2bb7d5]
- Updated dependencies [6aeb665]
  - @objectstack/platform-objects@18.6.0
  - @objectstack/spec@18.6.0
  - @objectstack/objectql@18.6.0
  - @objectstack/core@18.6.0
  - @objectstack/metadata-core@18.6.0
  - @objectstack/types@18.6.0

## 18.5.0

### Patch Changes

- 2399e39: feat(plugin-audit, rest): a query of an opted-in saved dataset writes one `dataset_query` row in `sys_audit_log` (#31797)
  
  Clause-②: yes (widening) — a new `sys_audit_log.action` value, `dataset_query`, with its writer; a new `AuditPlugin` option, `datasetQueryAudit` (`datasets`, `maxBatchSize`, `flushIntervalMs`); a new `recordDatasetQuery` member on the `audit` service slot; and new exports from `@objectstack/plugin-audit` (`createDatasetQueryAuditWriter`, `buildDatasetQueryAuditRow`, `DATASET_QUERY_AUDIT_ACTION` and their types). `createReadAuditBatcher` takes an optional event type parameter and an optional `overflowMessage`, both defaulting to what it did before. No door answers differently: with no dataset named, nothing is recorded or buffered.
  Metadata-protocol: none
  Skills-docs: none — no file under `skills/**` teaches the audit ledger's actions or `AuditPlugin`'s options; `content/docs/permissions/record-view-auditing.mdx` gains a "Dataset queries" section.
  
  **What a deployment gets.** Name saved datasets in `new AuditPlugin({ datasetQueryAudit: { datasets: [...] } })` and each query of one through `POST /analytics/dataset/query`, or through each query of its batch door, writes one run-level row: the caller (`user_id`, `actor`, `tenant_id`), the dataset's base object in `object_name`, and in `metadata` the dataset name, the package holding it (`dataset_package`, `null` for the environment's own definition; a name in `datasets` covers every holder of that name), `preview: true` when a draft definition was read, the dimensions and measures selected, the filtered field names and operators (never the values), the row count and the outcome. A report or dashboard is composed in the browser, so the row names the dataset, not a report.
  
  **The rules.** Off by default and opted in per saved dataset; an inline definition (the Studio preview) writes no row. A request the door refuses before the read writes no row; a query that fails after the read started writes one row with outcome `failed`, the HTTP status and the error's machine code, never the error's text. Rows are written in batches off the request path, stamped with the query's instant, and a lost batch is reported at `error` once per cause.
- f4cafd5: fix(plugin-audit): a redaction run admits and opens each checkpoint once; a late checkpoint never lists a row another sealer already sealed; a seed whose sequence another checkpoint holds is dropped
  
  Clause-②: no
  Metadata-protocol: none
  
  **Redaction runs (`os migrate audit-mail-bodies`, `audit-key-material`, `audit-metadata-bodies`).** The redaction amendment writer verified a checkpoint's signature, rebuilt its root from `leaf_hashes` and opened its seed through the crypto provider once for every row the checkpoint lists. It now does each once per checkpoint per run (the hot run and the archive run are each one run) and reuses the answer for every row that checkpoint lists. With a KMS-backed provider that is one remote call per checkpoint instead of one per row. What a run decides is unchanged: a checkpoint that does not verify under a trusted signing key still refuses every row it lists, and a seed that is missing or does not open still refuses every row it sealed. A fault met while opening a checkpoint is now met once in a run and refuses every row that checkpoint lists; re-running the command tries it again.
  
  **The sealer.** A `late` checkpoint now re-reads its window's checkpoints once the chain's head is known, and leaves out every row a checkpoint stored in between already lists, so a row another sealer sealed while this pass ran is not listed by a second checkpoint. When a checkpoint insert is rejected and the read-back finds another checkpoint at that sequence, the seed the sealer just sealed can never be stored, so its `sys_secret` row is removed instead of being left for `os secret orphans`. A rejected insert with no row read back still keeps its seed, as before.
  
  `@objectstack/spec`: a source comment on the `plugin-audit` group of the platform object names now says that the package registers `sys_audit_amendment` too. No name, type or value changes.
- 4f0a5f3: fix(plugin-audit, cli): the audit sealer skips only the chain a chain-local fault belongs to; `os serve` hands its crypto provider to an AuditPlugin the app composed with none
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  **The sealer (ADR-0154 D3, S4).** A fault that belongs to one chain of a sealed object — a row a canonical rule refuses, or a malformed checkpoint of that chain (its head among them) — now skips that chain for the rest of the pass instead of stopping the whole object. Every other chain is still sealed. Each chain now resumes from its own oldest unsealed window, as `window` checkpoints, so a skipped chain catches up once its fault is fixed. No checkpoint's `sealed_through` passes a window a skipped chain leaves unsealed. The sealer reports each skipped chain once at `error`, naming the object, the chain, the fault and the window it is unsealed from, and again each hour while it lasts. A lock lapse, a signer, crypto-provider or storage fault still stops the object's pass, as before. `os audit verify` reads the skipped chain's rows in a window another chain sealed as `late` and unsealed, and fails.
  
  **An app-supplied AuditPlugin (ADR-0154 D2, D6).** An app that puts its own `AuditPlugin` in its stack `plugins` (to turn on `readAudit`, for example) supersedes the one `os serve` composes, and so lost the host's crypto provider: its sealer sealed nothing and said so at `error`. `os serve` now hands it the host's provider when the app composed it with no `cryptoProvider`, and keeps its sealer off on an `OS_MIGRATE_AND_EXIT=1` boot, as for the instance it composes itself. A provider the app composed is never replaced, an app's `armSealer: false` stays off, and a plugin that only carries the AuditPlugin name is never handed anything. The new `AuditPlugin.adoptHostCryptoProvider(provider, { armSealer })` is the method a host calls to do this.
- 4e1d327: feat(cli): `os migrate audit-side-copies` runs the at-rest side-copy rewrite on the live audit tables and the archive
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  **Run `os migrate audit-side-copies` once after upgrading from 18.4.0 or earlier, a dry run first:**
  
  ```bash
  os migrate audit-side-copies                         # dry run: counts per table and store, writes no row
  os migrate audit-side-copies --object sys_audit_log  # only one copy table (repeatable)
  os migrate audit-side-copies --apply                 # remove the columns (prompts; --yes skips the prompt)
  os migrate audit-side-copies --apply --yes --json    # CI / scripts
  ```
  
  The audit writer no longer copies a side-copy column (another record's field values, today an approval request's `payload_json`) into `sys_audit_log` (`new_value`, `old_value`) or `sys_activity` (both halves of `metadata`). Copies written before that still carry it. Until they are rewritten, the read-time redaction drops the column and the query guard treats a query naming it as reaching every object, so the command is cleanup, not a gate.
  
  - **The command.** It drives `@objectstack/plugin-audit`'s `migrateSideCopies` (the live `sys_audit_log` and `sys_activity` rows) and `migrateArchivedSideCopies` (the archive datasource `sys_audit_log` archives to). It is a dry run by default and writes only with `--apply`. Its flags are `os migrate audit-key-material`'s (`--database-url`, `--apply`, `--yes`, `--force`, `--json`) plus `--object`, which takes `sys_audit_log` or `sys_activity` and narrows the run, hot and archive, to the tables it names. Any other name is refused with `OBJECT_NOT_FOUND`, exit 1, before anything is read. The report gives, per copy table, the copies read and the copies rewritten (or to rewrite), for the hot tables and for the archive each, and never prints a value. It is idempotent: a second `--apply` rewrites nothing. A failed read or write, a sealed row it had to refuse, or an archive it could not reach exits 1, as for its twins.
  - **The rewrite's name (`@objectstack/plugin-audit`).** A sealed row the rewrite amends (ADR-0154 D7) now records `rewritten_by: 'os migrate audit-side-copies'`, the command that rewrote it, as `audit-mail-bodies`, `audit-key-material` and `audit-metadata-bodies` record theirs. It recorded `side-copy-migration` before, a name no release shipped; a row amended under it on a pre-release build keeps it.
- 8a8c21e: fix(platform-objects, plugin-audit)!: a member who holds `view_all_audit_log` and not `manage_platform_settings` (a separation-of-duties auditor) now finds the Audit Log entry in Setup › Diagnostics (#33224)
  
  Clause-②: yes (narrowing) — `GET /meta/app/setup` now serves `group_diagnostics` with the Audit Log entry (`nav_audit_logs`) to a member who holds `view_all_audit_log` without `manage_platform_settings`; before, the whole group was withheld from them. Every shipped permission set is served what it was before: `admin_full_access` holds both capabilities and still sees Sessions, Notification Events and Audit Log; `organization_admin` and the member sets hold neither and still see no Diagnostics group. One custom-set audience narrows: a set granting `manage_platform_settings` without `view_all_audit_log` is no longer served the Audit Log entry. A gate is all-of, so the entry cannot be gated on either capability.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any authorable schema, accepted value or metadata type is added, removed, renamed or re-shaped. What moves is which entries of the platform's own Setup app the served app read lists for a caller, so nothing is stored for a migration to rewrite and nothing needs a tombstone. -->
  
  **BREAKING** for a custom permission set that grants `manage_platform_settings` without `view_all_audit_log`. Its holders were served the Setup › Diagnostics › Audit Log entry and no longer are. The Audit Log page itself is unchanged: it still opens by URL and still shows them the organization-attributed ledger rows it showed before. What to do: grant `view_all_audit_log` to that set if its holders should keep the menu entry, or open the page by URL. A third-party package that contributes an entry into `group_diagnostics` without its own `requiredPermissions` is now shown to every member who can open Setup, where before only `manage_platform_settings` holders saw it: declare `requiredPermissions` on the entry (see below).
  
  **What moved.** The Setup app's `group_diagnostics` slot carried `requiredPermissions: ['manage_platform_settings']`, and a group's gate prunes its whole subtree before any child is judged, so the audit entry contributed into it could never reach an auditor. The slot now carries no gate, and each entry carries its own: Sessions (`nav_sessions`) and Notification Events (`nav_notifications`) keep `manage_platform_settings`, and Audit Log is gated on `view_all_audit_log`, the ledger's own read capability.
  
  **If you contribute into `group_diagnostics`.** The slot no longer gates what you put in it. An entry that should stay admin-only declares `requiredPermissions` on the entry itself, as the platform's own entries now do.
- 3eac63a: Clause-②: yes (widening)
  Metadata-protocol: none
  
  The MCP read tools (`list_objects`, `describe_object`, `query_records`, `get_record`, `aggregate_records`) now admit a system object whose author declared `enable.aiReadable: true`, asked through a new optional bridge member `aiReadExposed` that both bridges answer with `isAiReadExposed`. Every gate after admission is unchanged (the caller's permissions, row-level security, the object's own read gates, field masking), and every write tool still refuses every `sys_*` object. `sys_approval_request` declares the key; `query_records` names the "waiting on you" filter shape.
  
  The member baseline `member_default` now names `sys_approval_request` read-only, so every signed-in member holds a data-door read on it; which rows is still the approvals request read gate (the submitter, a current approver, a past actor), and no write opens. That gate now answers a conjunctive `pending_approvers` `$contains` of the caller's own id with the approvals service's acting-address fold, so the console's My Pending view and an agent's "waiting on me" query find a slot addressed by email or an unstaffed position, not only one holding the user id. A `pending_approvers` predicate naming another id, or under `$or`, is read as written.
  
  `@objectstack/plugin-audit`: the activity and audit copies of an approval request are hardened: a ledger copy holds no value that its owner narrows per reader. New copies no longer carry the request's subject snapshot, and `migrateSideCopies` / `migrateArchivedSideCopies` rewrite the copies at rest. Both ledgers' read redactions drop it from an older copy whether or not the rewrite has run.
  
  **Who can query those copies narrows.** A non-system query on `sys_activity` or `sys_audit_log` that names `sys_approval_request` by equality on `object_name` and names a column holding the copy (`metadata`; `old_value`, `new_value`), as a free-text search does, is now judged against every registered object, as a query naming no object already is. A reader withheld any field of any object, an organization administrator included, is refused it (`403`) where they were answered before. The same query pinned to another object, or naming only other columns, is judged as before. This does not depend on the rewrite having run.
- ac0b9a5: fix(plugin-audit)!: the audit sealer seals a window into checkpoints of at most 10,000 rows each, `os audit verify` fails on a row two checkpoints list, and a pass bounds what it re-reads while a chain stays skipped
  
  Clause-②: yes (narrowing) — narrowed: `os audit verify` reports a row id that two checkpoints list as the new chain fault `listed_twice` and fails the run, where the 18.4.0 verifier accepted it, and the 18.4.0 sealer could write such a chain when two of its late sealings overlapped. Widened: the checkpoint's signed body gains two optional fields, `part_index` and `final_part`; `sys_audit_checkpoint` gains two nullable columns for them; and the exported `AuditChainFaultKind` union gains `listed_twice`.
  Metadata-protocol: none
  Skills-docs: follow-up #33773 — skills/objectstack-data/evals/objects-fields-relationships.json, skills/objectstack-data/rules/lifecycle.md — both still teach that the sealer signs each `created_at` hour into one checkpoint per organization, where this change cuts a window into checkpoints of at most 10,000 rows each (the eval's graded `expected_output`, and `lifecycle.md` § Sealing); the card also carries their older stale claim that no verifier exists, which `os audit verify` already contradicts. `skills/**` is changed only on a `domain:skills` PR, so this one does not edit them; `content/docs/data-modeling/objects.mdx` and `content/docs/deployment/cli.mdx` gain the parts, the new fault and what a removed checkpoint shows in this change.
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed or renamed: the moved answer is a verify verdict over stored audit checkpoints, which no metadata author writes. Nothing stored is rewritten and no tolerance or repair is shipped, so a chain sealed by 18.4.0 with overlapping late sealers now reports listed_twice. -->
  
  **BREAKING** for `os audit verify` on a chain that an 18.4.0 sealer wrote while two of its late sealings overlapped (two replicas with no cluster service, whose lock is in-process only, or a lease that lapsed). Such a chain lists one late row in two checkpoints. Verify now reports it as a `listed_twice` fault and fails, where it passed. No tolerance and no repair ships for it. A chain one sealer wrote at a time is not affected.
  
  **Bounded checkpoints (ADR-0154 D4, as amended 2026-11-14).** A chain's rows of one window now seal into consecutive checkpoints of at most 10,000 rows each, cut in `(created_at, id)` order, instead of one checkpoint however many rows the window holds. Each checkpoint has its own seed. Its signed body carries two new fields, `part_index` (from 0) and `final_part`, and `sys_audit_checkpoint` stores them in two new nullable columns. A pass that stops in the middle of a window resumes it on the next pass as further `window` checkpoints, never as `late` ones. Late rows split into checkpoints of at most 10,000 rows the same way. The work and memory of one checkpoint no longer grow with the window. A checkpoint written before this release has neither field. It still verifies, reads as one final part, and its chain goes on. `part_index` can skip a number, and a window can end with no final part: a part whose rows were all deleted or moved between the sealer's two reads of the window is not written.
  
  **`os audit verify`.** A row id that two checkpoints list is now a fault of the new kind `listed_twice`, and the run fails. The second listing holds nothing for that row. Verify does not check that a window's parts are continuous or that it ends in a final part. The chain links show a removed interior part, as a `gap` or a `link` fault. They do not show a removed newest part; that part's rows read as late and unsealed instead.
  
  **Skipped chains.** While a chain stays skipped by a chain-local fault, it holds back the sealed-through watermark, so each pass walked every window from there and re-read all of them. Now, while a chain is skipped, a pass walks at most 168 windows that seal nothing (one late horizon) and then stops. When it stops, the sealer says so at `error`, naming the skipped chains. Once no chain is skipped, the walk is not cut, so sealing catches up whether the chain's fault was fixed or the chain has nothing left to seal.
  
  **Upgrading is one way once this release writes a checkpoint.** An 18.4.0 reader does not know `part_index` and `final_part`. The 18.4.0 verifier drops them and then fails the signature of every checkpoint that carries them. An 18.4.0 sealer computes the chain head's digest without them, so the checkpoint it writes next is a `link` fault. Roll back to 18.4.0 only before this release seals its first checkpoint. A host's checkpoint sink receives the two fields in each body.
- Updated dependencies [f229dfd]
- Updated dependencies [322ded7]
- Updated dependencies [f4cafd5]
- Updated dependencies [c747cf0]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
- Updated dependencies [68cb68e]
- Updated dependencies [1cf2a5a]
- Updated dependencies [605d712]
- Updated dependencies [05b56ef]
- Updated dependencies [f31f784]
- Updated dependencies [7ffbb1a]
- Updated dependencies [89d7bef]
- Updated dependencies [89d7bef]
- Updated dependencies [51ceb43]
- Updated dependencies [d635599]
- Updated dependencies [6a36b79]
- Updated dependencies [548f8ff]
- Updated dependencies [16e3486]
- Updated dependencies [16e3486]
- Updated dependencies [8c88db6]
- Updated dependencies [834d5f5]
- Updated dependencies [d38ceba]
- Updated dependencies [6538ba4]
- Updated dependencies [5430b4a]
- Updated dependencies [9673030]
- Updated dependencies [84c66d3]
- Updated dependencies [a1604ce]
- Updated dependencies [6c5d31f]
- Updated dependencies [b462444]
- Updated dependencies [5ea8ce5]
- Updated dependencies [4ace1fa]
- Updated dependencies [61ed314]
- Updated dependencies [40c73a8]
- Updated dependencies [2c98485]
- Updated dependencies [9317833]
- Updated dependencies [5e29b7e]
- Updated dependencies [1f8ce6e]
- Updated dependencies [c312b26]
- Updated dependencies [6e28797]
- Updated dependencies [7adb1b5]
- Updated dependencies [5b2ec82]
- Updated dependencies [3e19223]
- Updated dependencies [1b878e7]
- Updated dependencies [6482c08]
- Updated dependencies [6222ecb]
- Updated dependencies [728be58]
- Updated dependencies [728be58]
- Updated dependencies [1fd5d8a]
- Updated dependencies [26b5994]
- Updated dependencies [0ba30eb]
- Updated dependencies [27d042f]
- Updated dependencies [cbb876c]
- Updated dependencies [4dbcbdd]
- Updated dependencies [633d8c4]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [bc50d11]
- Updated dependencies [8a8c21e]
- Updated dependencies [b194618]
- Updated dependencies [0be91f0]
- Updated dependencies [df9fe94]
- Updated dependencies [8f9eb3d]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [8b53cc8]
- Updated dependencies [b392ff7]
- Updated dependencies [6107290]
- Updated dependencies [3c231cd]
- Updated dependencies [489ef5f]
- Updated dependencies [480246b]
- Updated dependencies [ee627c6]
- Updated dependencies [53b3544]
- Updated dependencies [b070e1c]
- Updated dependencies [ea67b26]
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [06e53a7]
- Updated dependencies [481f642]
- Updated dependencies [f64c0f9]
- Updated dependencies [1c32f6d]
- Updated dependencies [b8f6237]
- Updated dependencies [dd291b8]
- Updated dependencies [e997113]
- Updated dependencies [615c67f]
- Updated dependencies [67274ac]
- Updated dependencies [0a6f193]
  - @objectstack/spec@18.5.0
  - @objectstack/objectql@18.5.0
  - @objectstack/core@18.5.0
  - @objectstack/platform-objects@18.5.0
  - @objectstack/metadata-core@18.5.0
  - @objectstack/types@18.5.0

## 18.4.0

### Minor Changes

- b5eb61d: Clause-②: yes (widening) — `PLATFORM_OBJECTS_BY_PACKAGE['platform-objects']` (and so `PLATFORM_PROVIDED_OBJECT_NAMES` / `isPlatformProvidedObjectName`) lists one more real platform object, `sys_lifecycle_state`. Its readers resolve references against the roster and none refuses an author declaration, so a stack that references the object now resolves it instead of drawing the unknown-platform-name advisory; nothing that was accepted is refused.
  Metadata-protocol: added
  Skills-docs: none — `skills/**` and `content/docs/**` enumerate no platform object roster and teach nothing about the lifecycle sweep's schedule; the object is internal clock state with no data API, so there is nothing for an author to write against it.
  
  The lifecycle sweep remembers when it last completed, so a kernel that reboots onto an existing datastore no longer re-sweeps within a minute of every boot.
  
  `LifecycleService` now keeps a watermark in a new engine-owned, tenant-less object, `sys_lifecycle_state` (declared and registered by `@objectstack/platform-objects`, one row per datastore, id `lifecycle`). At the initial delay the scheduler reads that one row: when the last completed sweep is younger than the sweep interval, the first sweep waits for the interval and the read is the only statement issued. An older or missing watermark, a kernel without the object, or a read that fails (logged at `warn`) sweeps at the initial delay as before. Every sweep that completes with no policy error and a finished reference audit advances the row; a failed or partial sweep leaves it alone. A datastore the process created from empty still defers its first sweep one interval, and now seeds the row. A direct `sweep()` call still always sweeps.
  
  The row is internal state, not a setting: no settings key, no environment variable, no audit row per sweep and no data API (`apiEnabled: false`). `@objectstack/plugin-audit` leaves `sys_lifecycle_state` out of `sys_audit_log` and `sys_activity`, so a sweep writes no ledger row for its own clock. `OS_LIFECYCLE_DISABLED=1` still arms nothing. `os migrate organization-ownership` inventories the new table as deployment-level state with no organization column.
- 25e1c1a: feat(objectql,platform-objects): a by-id delete keeps its rows in the recycle bin (ADR-0148): the `sys_recycle_bin` object, the snapshot on delete, the retention stamp and the TTL reap
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up owed — skills/objectstack-api/SKILL.md :268, :417 (they teach that there is no recycle bin)
  
  The recycle bin's write side. A delete is still a physical delete, and no read path changed: the rows are gone from every query the moment the delete commits. What is new is the copy kept beside them. Restoring, purging and emptying the bin, the two grants that govern them and their REST doors are not in this release.
  
  - **`@objectstack/platform-objects`:** registers `sys_recycle_bin`, built from the spec's `RECYCLE_BIN_ENTRY_FIELDS`. One entry per delete operation. It is engine-owned, with no generic data-API method, because the snapshot holds every field of the deleted rows. Its tenant column cascades, so deleting an organization deletes its entries. The lifecycle sweep reaps an entry once its stamped `purge_after` has passed (`ttl` on `purge_after`, window `0h`), and asks no resolver.
  - **`@objectstack/objectql`:** a by-id delete of a business record writes one entry in the delete's own unit of work, before the record's row is removed. The entry holds the record and its master-detail cascade, the master first. Each row keeps its declared columns, and `secret` columns are left out, so a restored record's secret fields come back empty. The entry also records the `set_null` references the delete cleared, and `deleted_by`, `deleted_at`, `retention_days` and `purge_after`. If removing the row fails, the entry goes too: the transaction rolls it back, or the engine removes it when no transaction covered it.
  - **Retention:** `ObjectQLPlugin`'s new `recycleBinRetention: { resolve, token }` option takes the host's retention resolver, called once per delete with the token the host handed over. When the option is absent or the resolver answers `undefined`, the retention is `OS_RECYCLE_BIN_RETENTION_DAYS`, else 30 days. A value that is not a positive whole number of days is refused: from the resolver, the delete is refused before it writes anything; in the variable, the boot is refused, because the plugin reads it in `init()`.
  - **Which deletes do NOT enter the bin:**
    - a delete by predicate (`multi: true`), which includes every lifecycle sweep reap, even though the sweep names each reaped row by its id;
    - a child the cascade deletes, which is a row of its root's entry instead;
    - any platform object, meaning a `sys_*`, `cloud_*` or `ai_*` object, whose rows are also left out of a business record's snapshot;
    - any delete on a composition that does not register `PlatformObjectsPlugin`, which logs one `info` line saying so.
  - **Forward-only:** records deleted before this release have no entry.
  - **Storage:** every by-id delete of a business record now also writes one `sys_recycle_bin` row holding the deleted rows. The row is reaped once its retention has passed.
  - **`@objectstack/spec`:** `PLATFORM_OBJECTS_BY_PACKAGE['platform-objects']` lists `sys_recycle_bin`, so a reference to it lints as a real platform object. The comment above `RECYCLE_BIN_OBJECT` now names the object file that builds the table; no exported name, shape or description changed.
  - **`@objectstack/cli`:** the organization-ownership inventory has a row for `sys_recycle_bin` (fate `attribution`).
  - **`@objectstack/plugin-audit`:** `sys_recycle_bin` is excluded from the generic audit and activity writer, like the other engine-owned plumbing, so reaping an entry, clearing its `deleted_by` or cascading an organization's delete into its entries never copies a snapshot into `sys_audit_log` or `sys_activity`. The business delete an entry was taken for is audited exactly as before.
- c7dd505: feat(plugin-audit): seal audit-class objects that declare `lifecycle.seal` into signed, chained checkpoints
  
  Clause-②: yes (widening) (a new optional key; its refusals bind only an object that declares it, and none does)
  Metadata-protocol: added (`lifecycle.seal` joins the ADR-0057 lifecycle block)
  
  The third slice of ADR-0154. No object opts in by default: `sys_audit_log`'s own `lifecycle.seal` comes with expiry amendments, in a later release, so nothing is sealed until an object declares the key.
  
  - **`@objectstack/spec`.** `lifecycle.seal = { valueFields: string[] }` opts an `audit`-class object into tamper evidence. Refused at parse time, each with its reason: `seal` on another class, a `valueFields` name that is not a declared field or is `id` or `created_at`, and beside `seal` a `retention.onlyWhen` or `ttl.onlyWhen`, a `ttl` on a field other than `created_at`, or rotation `storage`. Until expiry amendments ship, the retention sweeper still deletes sealed rows, which then read as missing. `ICryptoProvider.rotateKey`'s `audit_seal` reason now says which handle sits in a signed body (the seed's) and which does not (the signing key's private half), and `AuditCheckpointSinkEntry` lists every member a sink receives.
  - **`@objectstack/plugin-audit`.** The sealer starts at `kernel:ready`. Each hour of `created_at` is sealed ten minutes after it ends, under the cluster lock `audit.sealer` (an in-process lock when no cluster service is registered): one checkpoint per organization and one for rows about no organization, each with a Merkle root, the previous checkpoint's digest, the sealed-through watermark and the lock's fencing token, signed with the deployment's Ed25519 key. Late rows of the last seven days are sealed as `late` checkpoints first; rows that existed before sealing started are sealed oldest first, archived rows included. The key is created on first use, its private half sealed under the crypto provider, and its creation recorded as one `audit_signing_key_change` ledger row. Every column type has one canonical spelling or none: an object with a column of no rule (`password`, `secret`, `formula`, `summary`, or a file type), or with no `tenant_id` field, is not sealed. Compose a crypto provider with the new `AuditPluginOptions.cryptoProvider`; without one, nothing is sealed and that is reported at `error`, again each hour while it lasts.
  - **`@objectstack/platform-objects`.** `sys_secret`'s source comments name the audit sealer as its fourth producer.
- ada6a42: feat(messaging): the `org:members` audience reaches every member of the emitting organization, and `role:` / `team:` read every member instead of the first 10,000
  
  Clause-②: yes
  Metadata-protocol: added
  Skills-docs: follow-up owed — skills/objectstack-automation/SKILL.md (its `notify` example names a recipient by id or envelope only; no audience selector, `org:members` included, is taught there)
  
  An administrator, or a flow, can now address an announcement to the whole organization. Before this, the only spelling was a list of every built-in role (`role:owner`, `role:admin`, `role:delegated_admin`, `role:member`), which missed every member holding no role, or one outside the four, without a word.
  
  - **`@objectstack/service-messaging`: the `org:members` audience.** `emit({ audience: 'org:members', organizationId })` resolves to every `sys_member` of `organizationId`, whatever the member's `role`. The organization is the emit's own, the one `role:` has always scoped to; it is never read from the audience string. An emit that names no organization resolves `org:members` to nobody, with a warning, and reads no membership at all. `org:` is reserved whole: any other value under it (`org:member`, `org:<id>`) resolves to nobody with a warning naming the one spelling, instead of being kept as a bare user id. The resolved count is logged at `info`. `ORGANIZATION_MEMBERS_AUDIENCE` is exported.
  - **`@objectstack/service-messaging`: membership expansions page to the end.** `org:members`, `role:` and `team:` read their membership in pages of 1,000 rows (`membershipPageSize` on `RecipientResolver` overrides it), ordered by `id`, until a short page. `role:` and `team:` used to read one page of 10,000 and drop the rest without a word; a larger membership is now reached in full.
  - **`@objectstack/service-automation`: a `notify` node passes `org:` recipients to the resolver.** Its written-address screen, which mirrors the resolver, no longer reads an `org:` value as an email address, as it already did not for `role:`, `team:` and `owner_of:`. `recipients: 'org:members'` reaches every member of the notification's organization: the run's, else that of the record the notification is about.
  - **`@objectstack/plugin-audit`: the `@mention` gate keeps its list of audience prefixes in step with the resolver.** A mention of an `org:` value names no person and notifies nobody, as a mention of `role:`, `team:` or `owner_of:` already did.
  
  To reach the whole organization from a flow:
  
  ```ts
  { id: 'announce', type: 'notify', label: 'Announce', config: {
    recipients: 'org:members',
    title: 'Maintenance window',
    message: 'Saturday 02:00-04:00.',
  } }
  ```
- 4123865: fix(metadata-protocol,runtime): a seed row a person deleted is no longer inserted again under a new id by the next seed replay
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  A seed replays long after its first load: on every boot of a single-tenant runtime (`objectstack serve`, `os start`) and per organization whenever a host replays the seed union, for example on a package upgrade. The create-only default (`mode` omitted, which is `ignore`) inserted every declared row it did not find, and `upsert` did the same. A row a person deleted therefore came back under a new id at the next replay.
  
  The seed loads AppPlugin runs now keep a per-organization record of which seed rows landed: the boot seed, the per-organization replay (the `seed-replayer` service) and the dev hot-reload seeder. The record is the new platform object `sys_seed_landed_key` (`SysSeedLandedKey`, registered by `PlatformObjectsPlugin`). It holds one row per landed key: the organization, the object, and the dataset's `externalId` fields with the values the row was matched by. The loader records every keyed row an `upsert` or `ignore` dataset lands, whether it inserted the row, updated it or matched it and left it alone. A row an earlier release seeded therefore counts as landed from the first load after the upgrade. A missing row is inserted only when its key never landed in that organization:
  
  - A deleted seed row stays deleted across reboots and upgrades. A row an upgrade adds to the seed still lands.
  - An edited row is left as the person left it. Under `ignore` this includes a renamed key: the old name is not inserted again.
  - A reference to a removed row is left as it is, and a row whose own key names a removed row is withdrawn with it. Nothing is reported unresolved for either, so a replay after a person's delete still loads clean.
  - One `info` line per load says how many seed rows were not inserted again, and where.
  
  The deliberate re-seed is the `seed-replayer` service called with `{ reseed: true }`. It inserts every missing row, including the ones a person removed, and records them again. A new database starts with an empty record. Deleting an organization deletes its record.
  
  `SeedLoaderService` takes the record through a new constructor option, `landedKeys: 'honour' | 'reseed'`. A caller that does not pass it neither reads nor writes the record, so the package publish, marketplace install, reseed and purge doors behave as before. A load keeps no record when it seeds no organization, and says so at `info`. It also keeps none when the composition does not register `sys_seed_landed_key`, and says so at `warn`. A record write that fails is reported once at `error`. It fails neither the rows nor the load, and the next load records every row that is still present.
  
  `PLATFORM_OBJECTS_BY_PACKAGE['platform-objects']` in `@objectstack/spec` lists the new object, and so do `PLATFORM_PROVIDED_OBJECT_NAMES` and `isPlatformProvidedObjectName`, so a stack that references `sys_seed_landed_key` resolves it instead of drawing the unknown-platform-name advisory. `@objectstack/plugin-audit` leaves `sys_seed_landed_key` out of `sys_audit_log` and `sys_activity`: recording which seed rows landed writes no ledger row of its own, and the seeded rows stay audited. `os migrate organization-ownership` inventories the new table as organization-owned rows (fate 3, attribution), each written with the organization its load seeds.

### Patch Changes

- 171b6dd: fix(plugin-audit): the activity list opens newest first, without the platform's own rows, under a plain name and description
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`sys_activity` declares two list views.** `recent` comes first, so it is the list Home's "view all activity" and the bell's Activity tab open (both name no view): newest first, and only rows a person wrote (`actor_id` set) about something other than the platform's own objects: the metadata store, the data-migration ledger, and every identity object `@objectstack/platform-objects/identity` declares (users, members, organizations, sessions, keys, SCIM): every sign-in stamps the last-login columns on `sys_user` under the signing-in person's own name, the signing key in `sys_jwks` is minted under the first sign-in's session, and adding a person writes `sys_user` and `sys_member` rows that person can read. Sign-in stamps, migrations, seeds and metadata history no longer sit between the business rows; an administrator's edits to users are in `all`. `all` lists every row the reader may read, platform rows included, newest first. Nothing is removed from storage and nothing changes in what is written; every excluded row still has its `sys_audit_log` entry.
  - **Label and description.** The object reads `Activity Feed` (zh-CN `动态`) instead of `Activity`, which collided with an app's own activity object (a CRM's calls and meetings), and its description says what the page is instead of `Recent activity stream entries (lightweight, denormalized)`.
- 740edc5: fix(plugin-audit,platform-objects): the audit log's default list shows what people did, not the rows the platform writes beside it; the audit objects read in Chinese
  
  Clause-②: no
  Metadata-protocol: none
  
  Setup's 审计日志 opens the first `sys_audit_log` list view, `recent`. One sign-in used to put two rows there (the `login` row and an `update` of the person's `sys_user` stamping `last_login_at` / `last_login_ip`), the first sign-in through the console a third (the token-signing key in `sys_jwks`), and one settings change three or four (the `config_change` row, the stored setting, a secret's ciphertext, and the settings trail's own entry).
  
  - The ledger writer now marks the sign-in stamp row with `metadata: {"event":"auth.last_login_stamp"}`, the way `config_change` rows carry `settings.set`. Only an update of `sys_user` whose changes are the stamp's fields alone is marked; an administrator's edit of a user is not. The row is still written.
  - `recent` leaves out the marked row, the rows on `sys_secret`, `sys_setting_audit`, `sys_platform_setting_audit`, `sys_jwks`, `sys_migration` and `sys_migration_journal`, and the rows on `sys_setting` / `sys_platform_setting` other than `config_change`. Nothing is removed from storage, and `all_events` (全部) still lists every row.
  - `sys_platform_setting` and `sys_platform_setting_audit` were in no translation bundle, so they read English in every locale; they now ship in `@objectstack/platform-objects`' bundles with zh-CN translations (ja-JP and es-ES carry the English fill). `sys_comment_reaction`'s zh-CN bundle is translated.
- 05a30e6: feat(service-settings,plugin-audit,plugin-sharing): a config_change ledger row names the settings row it changed, an audit row's record page lists the other changes to the same record, and a queue's record page lists its members
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@objectstack/service-settings`: the `config_change` row's shape changes (not breaking).** A settings write's `config_change` row in `sys_audit_log` now sets `record_id` to the id of the stored settings row the write changed (`sys_setting`, or `sys_platform_setting` for a global value), beside the `object_name` it already named; before, `record_id` was always null. `metadata` and the digest in `new_value` are unchanged, and an in-memory settings store still writes null. Rows written before this release keep their null `record_id`.
  - **Who can read those rows narrows.** Because a `config_change` row now names a record, the ledger's parent-record read gate judges it by that settings row: a reader holding only the ledger's own read grant, who cannot read the settings store, no longer sees new `config_change` rows. Holders of the ledger's audit capability (`view_all_audit_log`, administrators by default) still see every row. Older rows with a null `record_id` are still served under the ledger grant. Nothing becomes visible to a reader who could not see it before.
  - **`@objectstack/plugin-audit`: `sys_audit_log` gets a default record page** (`sys_audit_log_detail`) that shows the row's fields and lists every other ledger row with the same `record_id`, newest first. Beside a `config_change` row that list holds the CRUD mirror's create and update rows for the same settings row, which carry a non-secret value in plain text; a secret's mirror row carries neither the value nor its handle. The list has no "New". The page label ships in all eleven locales.
  - **`@objectstack/plugin-sharing`: `sys_queue` gets a default record page** (`sys_queue_detail`) whose members list reads `sys_queue_member` where `queue` equals this queue's `name`, and whose "New" opens the member form with `queue` filled in with that name. `sys_queue_member.queue` is unchanged. Declared queues have no `sys_queue` row, so they have no page. The page label ships in the plugin's four locales.
- fd749a4: feat(audit): a write made while an administrator impersonates a user now records the administrator
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  An administrator who impersonates a user writes as that user, and until now nothing on the write said otherwise: the `sys_audit_log` row, the `sys_activity` row and the record were byte-identical to the user's own work. The session already knew (`sys_session.impersonated_by`); the write did not.
  
  - `ExecutionContext.impersonatedBy` (new, optional, attribution only) carries the administrator's `sys_user` id. The shared request-identity resolution sets it from the session read that admitted the caller, for a session credential only. `HookContext.provenance.impersonatedBy` hands it to hooks; it is never folded into `session`, so a hook that gates on the caller still sees the impersonated user.
  - `userId`, `created_by`, ownership, `current_user.*` RLS and every permission stay the impersonated user's. Nothing in the authorization path reads the new field.
  - The audit writer stamps `sys_audit_log.metadata.impersonated_by` on record writes and on `action_invocation` rows, and `impersonated_by` plus `impersonated_by_name` in the `sys_activity` row's metadata. Each key is present only on such a write; its absence means the user acted themselves. `user_id` and `actor` do not move.
  - A flow started from such a session carries the administrator onto its own writes (`AutomationContext.impersonatedBy`), on both `runAs` arms: a record-triggered flow, a manual `POST /:name/trigger` and a `type: 'flow'` action alike. After an approval decision the decider's segment carries none.
  - The console's record timeline and field history read 「Dev Admin 代王工操作」 (`detail.impersonatedActor`, in all ten console languages).
  
  No schema column and no migration: older rows simply carry no key.
- c5101a0: i18n(plugin-audit): the audit, activity and comment objects and the activity-feed sentences ship in all eleven platform languages
  
  Clause-②: no
  Metadata-protocol: none
  
  `sys_audit_log`, `sys_activity`, `sys_comment` and `sys_comment_reaction` now carry Traditional Chinese (`zh-Hant`), Arabic (`ar`), French (`fr`), Brazilian Portuguese (`pt-BR`), Russian (`ru`), German (`de`) and Korean (`ko`) beside the existing `en`, `zh-CN`, `ja-JP` and `es-ES`, and so do the activity-feed summaries ("Created … ", "Updated …: fields", "… mentioned you"). A reader in one of those languages sees the audit trail, the activity feed and the mention notice in their own language instead of English. Each new locale is registered under its platform-table tag with its source-hash companion and its messages, and the package's extract command lists the seven tags, so the existing `check:i18n` bundle check covers them. Part of #30512.
- 616311c: fix(service-settings): a settings `config_change` audit row records the value before and after the change, with secrets kept as digests
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A settings write's `config_change` row on `sys_audit_log` recorded who changed which key and when, plus a digest of the new value. It had no `old_value`, and its `new_value` held no readable value, so the row could not show what a policy setting (for example `auth.allowed_ip_ranges`) was changed from or to. ADR-0007 (Audit & history) asks for both, with an encrypted value recorded only as a placeholder and a checksum.
  
  - **`@objectstack/service-settings`.** `new_value` is `{ namespace, key, scope, value, digest }`. `old_value` has the same shape for the value the same stored settings row held before the write. It is `null` when that row held no value: a first write at that scope, or a row an earlier reset cleared. A reset now records its before value in `old_value`, and its `new_value` stays `null`. A secret-valued key, which is one the manifest declares `encrypted: true` (`type: 'password'` forces it), carries no `value` on either side. Each side carries only its masked digest, `<encrypted:hmac-sha256:…>`, or `<encrypted>` when no keyed digest is available. That is the same `new_value` such rows had before, so readers that parse it keep working. A row stored encrypted is never shown either, even if the key is no longer declared secret. `metadata` is unchanged and carries no value. `SettingsAuditSink.record` gets two optional entry fields, `value` and `previous`, and a host sink that ignores them works as before.
  - **`@objectstack/plugin-audit`.** The ledger's read-side field redaction now also applies to a `config_change` row about a settings store (`sys_setting`, or `sys_platform_setting` for a global value). If a reader's field-level security masks that store's `value` field, the reader gets neither the value nor its digest on either side. They still see which setting changed. The CRUD mirror's row about the same write is narrowed the same way. Readers who can see the field get the row exactly as stored.
- ea62933: feat(plugin-auth, plugin-audit): a sign-in the IP allow-list refuses leaves one `login_failed` row in the audit log, bounded per client address
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A sign-in refused by the ADR-0069 D5 IP allow-list used to leave nothing in `sys_audit_log`: the deployment's list answered `403 IP_NOT_ALLOWED` with only a once-per-process operator line, and an organization's own list refused the session silently. Both now write a `login_failed` row with `metadata.reason: "IP_NOT_ALLOWED"`, `metadata.rule: "ip_allow_list"`, `metadata.endpoint` and `metadata.attempts`, and the client address and user agent in `ip_address` / `user_agent`:
  
  - **The deployment's list** refuses before any account is resolved. Its row names the account when the request's `email` resolves to one (the password sign-in's own account lookup), and is written with no account otherwise. Only `/sign-in/*` endpoints are recorded; a refused session read or sign-out is not a sign-in. The row is written off the response path, so the refusal's status, body and timing do not depend on whether the address names an account.
  - **An organization's own list** refuses when the session is created. Its row names the account and the organization (`tenant_id`). A refused switch of the active organization is not a sign-in and writes no row.
  
  The rows are bounded so a scanner cannot flood the table: per client address, in a 10-minute window from its first refusal, only the 1st, 10th and 100th refusal write a row (`attempts` 1, 10, 100); across all addresses, at most 1000 rows per 10-minute window, with one operator `warn` line in a window once the cap drops a row. The bound is held in each server process, so N replicas write up to N times as many rows. No row carries the submitted identifier or the password.
  
  `@objectstack/plugin-audit`'s `AuthSessionAuditEvent.userId` and `@objectstack/plugin-auth`'s `AuthEventAuditSurface` event `userId` are now optional: a `login_failed` with no `userId` is written with `user_id` and `record_id` null (a row about no record, read under the ledger's own grant, platform administrators only when it names no organization). Any other event without a `userId` still writes nothing. `AuthManager.resolveRefusedSignInAccountId(email)` is new: the account a refused sign-in names, used only for that row. A sink registered on the `audit` service slot now receives `login_failed` events with no `userId`, so a custom sink must accept one. The exported `signInFailureEventFor` now answers `null` for `reason: 'IP_NOT_ALLOWED'`, because the door that refused the sign-in writes that row itself.
- 022b4e7: feat(audit): every data export writes one run-level `sys_audit_log` row, and the `export` action comes back with its writer
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `GET /data/:object/export` used to leave the compliance ledger nothing to say: a user could download up to 50,000 rows of any object they may export, `sys_audit_log` included, and no row recorded who, what or how much. Each export the door streams now writes one row with `action: "export"`, the object, `record_id: null` and the exporter (user, actor, tenant, and the agent or impersonator when there is one). Its `metadata` carries the format, the row count, the effective and requested limit and whether the 50,000 cap clipped it, whether the file was truncated at the limit, a bounded summary of the filter (field names and operators, at most 32 terms, never a comparand), whether a search term narrowed it (never the term) and the outcome. An export whose read fails after the checks records `outcome: "failed"` with the status and machine code it answered.
  
  A request refused before anything is read (no export permission, a bad parameter, an unparseable filter) writes no row; neither does the import template. The row is written after the file is finished, so the audit write never changes or delays the download; a ledger write that fails is logged at `error` once per cause and the export is unaffected.
  
  `export` is declared again on `sys_audit_log.action` (it was retired under #8147 because nothing wrote it) and is shown by the `config_changes` list view beside `config_change` and `import`. The writer lives on the `audit` service slot as `recordDataExport`, beside `recordAuthEvent` and `recordActionInvocation`; a kernel without the audit plugin exports exactly as before.
- d463b99: fix(plugin-auth,plugin-audit): a SCIM-driven write names the SCIM connection that performed it, on its audit row
  
  Clause-②: yes (widening) — `authSystemWriteContext()`, published through `export * from './auth-actor-attribution.js'`, now declares an optional `actor` member on the context it returns; nothing it returned before is removed or narrowed.
  Metadata-protocol: none
  
  An identity provider's SCIM writes (the `sys_user` create, the deactivation's ban update, the delete, and the `sys_scim_*` rows written beside them) used to leave `sys_audit_log` rows with `actor`, `user_id` and `metadata` all null, so no row said which SCIM connection (which IdP) acted, and "who deactivated this account" had no answer.
  
  - **`@objectstack/plugin-auth`.** The SCIM request scope `handleRequest` opens around every `/scim/v2/*` request now carries the connection the bearer verified as: the bearer verifier records it, and `authSystemWriteContext()` gives every write of that request `actor: 'svc:scim:CONNECTION_ID'` on `ExecutionContext.actor`, with no `attributedUserId`. The connection id is the label's identifier because it is immutable and keys every resource the connection provisions. Writes outside a SCIM request are unchanged.
  - **`@objectstack/plugin-audit`.** The audit writer records that label on `sys_audit_log.actor`, as it records any service principal, and the connection id alone as `metadata.scim_connection_id`, read off the same label so the two never disagree. `user_id` stays null, because no human acted. Rows of every other actor are unchanged.
  - **Never on a row:** the bearer, its digest and the credential row stay out of the write context, so none of them can reach `actor`, `metadata` or any other column.
- 58f66b9: feat(cloud-connection,plugin-audit): the hosted install door forwards the install mode and the installing user, an unmanaged grant is copied by the environment's own install-local door, and every unmanaged copy writes a `package_unmanaged_import` audit row
  
  Clause-②: yes (widening) — `POST /api/v1/cloud-connection/install` accepts `install_mode` (or `installMode`) and sends the control plane's `sys_package.install_package` action `install_mode` and `installer_user_id`; on an unmanaged grant it answers the install-local door's answer; the install-local plugin registers the in-process `marketplace-install-local` service; `sys_audit_log.action` gains `package_unmanaged_import`, and plugin-audit's package lifecycle writer accepts that event; `@objectstack/plugin-audit` newly exports `PACKAGE_UNMANAGED_IMPORT_AUDIT_ACTION`, `PackageUninstallAuditEvent` and `PackageUnmanagedImportAuditEvent`, `PackageLifecycleAuditEvent` is now the union of the two event types (narrow it on `action`), and `PackageLifecycleAuditAction` gains `package_unmanaged_import`
  Metadata-protocol: none
  
  - **The install mode, forwarded.** `POST /api/v1/cloud-connection/install` reads `install_mode` (the control plane's spelling) or `installMode` (the install-local door's), parsed against `InstallModeSchema`. A value the schema refuses, or two spellings that disagree, answers 400 `INVALID_REQUEST` before the control plane is called. When the caller names a mode, it is sent as the action's `install_mode` body param; when the caller names none, nothing is sent, and the control plane reads that as `managed`, as before.
  - **The installing user, forwarded.** Every install now sends `installer_user_id`, a body param on the same action, never a header. Its value is the id of the session this door admitted, never a value from the request body. The control plane reads it only for a member of the environment's organization, and records its service principal otherwise (the cloud half, cloud#3624).
  - **An unmanaged grant is copied by the environment.** When the control plane grants an unmanaged install, this door hands the copy to the environment's own install-local door: `installMode: 'unmanaged'`, the granted `version_id`, `seedSampleData` only when the caller asked for it, and the caller's own headers, so the door admits and gates the same person. The answer is that door's answer. The copy keeps every gate the install-local door applies: the installer's install capability, the protocol handshake, the namespace holds, the copy record, and sample rows owned by the installer. A grant this door cannot read (no `install_mode: 'unmanaged'` echoed, or no `version_id`) answers 502 and copies nothing; a `data.manifest` in the answer is never read. When the answer has no `install_mode` at all, the 502 adds that a control plane that does not read the param may already have installed the package managed, and to check Installed before retrying. An environment without the install-local plugin answers 503 and copies nothing. A control-plane refusal, and every managed install, is answered exactly as before.
  - **Cross-repo, not measured here.** The grant's shape (the control plane skips its own install on an unmanaged grant and answers `data.install_mode: 'unmanaged'` with `data.version_id`) is assumed from the cloud half's design; cloud PR #3683 is not readable from this repository. So is the install-local plugin being mounted in a hosted environment's kernel at all: this repo's hosted Console reads a cloud base as having no install-local door (the 30963 changeset), and without the door an unmanaged grant answers 503 (#31482). The namespace a copy is renamed into (`targetNamespace`, #30794) is not forwarded to the control plane yet (#31482): whether its action accepts an unknown param is not known here.
  - **The in-process install door.** The install-local plugin registers the `marketplace-install-local` service at `init`. Its `install(request)` runs `POST /api/v1/marketplace/install-local` for a Fetch `Request` and answers that route's `Response`, through the same handler.
  - **New plugin-audit exports.** `@objectstack/plugin-audit` exports `PACKAGE_UNMANAGED_IMPORT_AUDIT_ACTION`, `PackageUninstallAuditEvent` and `PackageUnmanagedImportAuditEvent`. `PackageLifecycleAuditEvent` is now `PackageUninstallAuditEvent | PackageUnmanagedImportAuditEvent`, so a reader narrows it on `action`; `PackageLifecycleAuditAction` gains `package_unmanaged_import`.
  - **The environment's audit row of each unmanaged copy.** The install-local door's unmanaged branch hands the `audit` slot one `package_unmanaged_import` event per copy it attempted, whether it landed or not, from both doors that reach it. plugin-audit's package lifecycle writer stores it as a deployment-level `sys_audit_log` row (no record, no organization), with `metadata` naming the source package and version, the new base, its namespace, the namespace a rename came from, the items copied and `outcome` (`success` or `failure`; a failure adds its error code and HTTP status, never its message). `environment_id` is null on this row: the door does not know it. The ledger's `action` select gains the value writer-first, with its labels regenerated by `os i18n extract`; the new label is filled from English in every locale until a translator replaces it. An audit slot that throws changes no answer.
- 79a0d30: fix(plugin-audit): a comment write leaves a ledger row and an activity row, stamped when the author was impersonated
  
  Clause-②: no
  Metadata-protocol: none
  
  `sys_comment` is no longer on the audit writer's skip list. Creating, editing and deleting a comment now writes one `sys_audit_log` row and one `sys_activity` row, exactly like a write to any other object, and a comment written from an impersonation session carries the administrator in `metadata.impersonated_by` (and `impersonated_by_name` on the activity row). Before, such a comment could not be told from one the user wrote.
  
  The rows name the comment as their parent (`object_name: 'sys_comment'`, `record_id`: the comment's id), so a record's own activity timeline does not show the comment twice; they appear in the object-agnostic feeds (the recent-activity feed, the Audit Logs list). A reader is served them only when it can read the comment, which means reading the record the comment is on: the activity and ledger read gates now enumerate `sys_comment` as a parent and ask the comment's own read gate. A holder of the ledger's audit capability keeps reading every ledger row of the organization, as before. Comments written before this change have no rows; nothing is backfilled.
- 8ef2523: feat(audit): a package uninstall writes one `package_uninstall` row about the package itself
  
  Clause-②: yes
  Metadata-protocol: none
  
  Uninstalling a package left a `sys_audit_log` row for each metadata item it removed, and nothing about the package: its `sys_packages` row is deleted with raw SQL, so no hook ever saw it. A package that shipped no stored metadata left no trace at all. The uninstall verb (`deletePackage`, the path `DELETE /api/v1/packages/:id`, the import rollback, the paired-customization undo and any in-process caller take) now writes one row per package it uninstalled, after the package's stored row is gone: `action: "package_uninstall"`, the actor the verb was called for (`user_id` and `actor`; a `svc:` principal is the `actor` only), no record and no organization (an uninstall is environment-wide, so the row is deployment-level and served to the platform administrator alone), and in `metadata` the package id, its installed version, the environment, whether the object tables were kept, the items removed and left behind, and `outcome` (`complete` or `partial`).
  
  An uninstall the verb refuses writes no row, and neither does an id that is not installed. The writer lives on the `audit` service slot as `recordPackageLifecycleEvent`, beside `recordAuthEvent`; a kernel without the audit plugin uninstalls exactly as before, and a ledger write that fails is logged at `error` once per cause without changing the uninstall's answer.
- bfe5282: fix(cloud-connection)!: a hosted unmanaged install copies into the namespace the control plane's grant names, and `target_namespace` beside a managed install is refused
  
  Clause-②: yes (narrowing) — `POST /api/v1/cloud-connection/install` gains an optional `target_namespace` (or `targetNamespace`) beside an unmanaged install, forwarded to the control plane and, as the grant echoes it, to the install-local door's copy; the same key beside a managed install (or no `install_mode`), which the route ignored until now, is refused 400, as are the two spellings naming different values.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any authorable schema is added, removed, renamed or re-shaped and no stored row is rewritten. What moves is the answer an HTTP request gets: an install request that names target_namespace beside a managed install is refused where it was ignored, and nothing at rest holds that request, so there is nothing for a migration to rewrite. -->
  
  **BREAKING.** `POST /api/v1/cloud-connection/install` used to ignore a `target_namespace` or `targetNamespace` key. Beside a managed install, or with no `install_mode`, either spelling is now refused `400 INVALID_REQUEST` with the install-local door's own sentence, before the control plane is asked: a managed install is never renamed, so a request that names a namespace for one is asking for something that cannot happen. A body that names both spellings with different values is refused `400 INVALID_REQUEST` naming both. No first-party caller sends either key today: the Console's marketplace, the CLI and `@objectstack/client` hold none. To fix a request that is refused, drop the key, or send `install_mode: 'unmanaged'` to take a copy under that namespace.
  
  What the key does beside an unmanaged install:
  
  - It is read in either spelling, `target_namespace` (the control plane's) or `targetNamespace` (the install-local door's), as the route reads `install_mode` / `installMode`. It is trimmed, then parsed by the manifest's own `namespace` declaration, and a value it refuses is `400 INVALID_REQUEST` with `details.targetNamespace`, before the control plane is asked. Otherwise it is sent to the control plane's install request as `params.target_namespace`.
  - The copy takes the namespace the grant names in `data.target_namespace`, handed to the install-local door as `targetNamespace`. The grant governs it: a namespace in the caller's body never reaches the door on its own. A grant that names a namespace when none was asked passes it through too.
  - A request that asked for a namespace the grant does not echo (none, or a different one) copies nothing and answers `502 PLUGIN_INSTALL_FAILED`, audited in the environment like the other grants this door cannot read. Copying into the source's namespace instead would not be what was asked. The audit row (`@objectstack/plugin-audit`'s `package_unmanaged_import`) records both namespaces in its metadata, as `requested_namespace` and `granted_namespace` (null when the grant named none); no other row carries the two keys.
  - With no ask and no echo, nothing changes: the copy keeps the source's namespace.
  - What the door says about the name itself keeps its own answer on this path: a namespace another package owns is `409 RESOURCE_CONFLICT` with `details { namespace, owners }`, and a reserved name, or one the copied names cannot take, is `400 INVALID_REQUEST` with `details.targetNamespace`.
  
  Cross-repo, not measured here: the control plane's spelling (`params.target_namespace` in, `data.target_namespace` echoed) is cloud PR #4206's. Until the control plane echoes it, an unmanaged install that names a namespace answers the `502` above, and nothing is copied.
- 5a8dbc7: feat(security)!: an AI service account is the agent principal of its own requests, under the agent ceiling (ADR-0151 D3)
  
  Clause-②: no (narrowing) — every agent principal's permission sets are now read under the agent ceiling (no View All, no Modify All, no transfer, restore or purge, no system permission, no admin scope). The OAuth-connected assistant's first-party sets carry none of these bits, so only a deployment that edited its own agent set to carry one sees a narrower answer. No door, request or response shape, error code or status changes.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export of a package root is removed or retyped. The narrowing reads only agent principals' permission sets at evaluation and refuses one class of assignment write; there is no stored shape for a migration to rewrite and no tombstone. -->
  
  **BREAKING** for an agent principal whose permission sets carry View All, Modify All, a destructive grant (transfer, restore, purge), a system permission or an admin scope. Measured first-party: 0 (none of the 3 OAuth agent ceiling sets carries any of these bits, and no AI service account row can exist until registration lands).
  
  - **Before.** An agent principal's sets were applied as written.
  - **Now.** Those bits are cleared when the sets are read, and assigning such a set (or a position binding one) to an AI service account is refused by name.
  - **The remedy.** Grant the agent the CRUD bits it needs on the objects it reads; a bypass bit or an administrative grant is a person's to hold.
  
  An AI service account (a `sys_user` row whose `principal_kind` is `agent`) now acts as itself. Its API key, on REST, on `/mcp` and over stdio, admits a context whose `userId` is the account, with `principalKind: 'agent'` and no `onBehalfOf`. Its own grants are its whole authority:
  
  - It does not receive the `everyone` anchor's permission sets or the member baseline. Its floor is the restricted agent set, so a new account can do nothing until it is granted something.
  - It carries no system permission and is never a platform or organization administrator, whatever it holds: it never carries `admin_full_access` or an organization administrator set at all, so no reader that judges standing by a set's name (the approvals override and the `admin_rescue` slate among them) counts it.
  - Every agent principal's permission sets are read under the agent ceiling: no View All, no Modify All, no transfer, restore or purge, no system permission and no admin scope. A set edited after it was assigned still grants nothing above the ceiling. The permission sets an OAuth-connected assistant receives carry none of these bits, so it is unchanged.
  - Assigning an account a permission set, or a position whose sets, carry any of those bits is refused `400 VALIDATION_FAILED` (`invalid_value`), naming the set and what in it is above the ceiling.
  
  Flow runs, attachment and comment access checks, mention checks and the access explainer read the account as the agent it is. A person's sign-in, keys and grants are unchanged.
  
  Nothing registers an AI service account yet; the registration, key and lifecycle doors follow in a later change.
- 9253be4: feat(plugin-audit): an API key or OAuth access token admitting a request leaves a `credential_use` row in `sys_audit_log`, once per credential per use window
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Credential use left no ledger row naming the credential: the only trace was the credential's own last-use stamp. An audit export or SIEM stream had nothing to read for "which key or token acted as whom, and when".
  
  - **`sys_audit_log.action` gains `credential_use`** (`@objectstack/plugin-audit`). One row per credential per use window, written when the credential's own throttled use stamp lands: `sys_api_key.last_used_at` (the shared key-admission seam, at most once per key per hour, so every door that admits a key counts: REST, the runtime dispatcher and its `/mcp` face, the stdio MCP transport, the storage doors) and `sys_oauth_consent.last_used_at` (an OAuth access token's use on the `/mcp` door, at most once per consent per clock hour). No new timer: a second use inside the window writes no row.
  - **The row** names the credential's owner (`user_id`, `actor`), the credential row (`object_name` / `record_id`), the organization it is bound to (`tenant_id`, or none), and in `metadata` the `credential_kind` (`api_key` / `oauth_access_token`), the `credential_id`, the window start (`used_at`) and, for a token, the `client_id`. It never carries a key, a token, a key hash or a key prefix.
  - **A `skip_consent` OAuth client** (`@objectstack/plugin-auth`) has no consent row to stamp. Its use is handed to the new `audit` slot member `recordCredentialUse` from the same stamp point and under the same throttle (at most once per client, user and organization per clock hour in each process); the row names the client's `sys_oauth_application` row.
  - **Where the use came from:** the source address and the user agent (`ip_address` / `user_agent`) are recorded by the change that follows this one in the same release; see its entry.
  
  Nothing about which credentials are admitted changes. To read the rows: filter `sys_audit_log` on `action = 'credential_use'`.
- 26d30d7: feat(plugin-audit): the `credential_use` row records where the use came from, the client address and the user agent
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A `credential_use` row in `sys_audit_log` named which API key or OAuth access token acted as whom, but not from where: `ip_address` and `user_agent` were null, because neither credential's use stamp held the request's client facts. A leaked key used from a new address looked the same as normal use.
  
  - **`ip_address`** is the address the deployment establishes for the request under its one client-address trust rule: `X-Forwarded-For` / `X-Real-IP` only when `server.trustProxy` is declared, otherwise the transport's own peer address. No forwarded header is ever recorded as the address without `trustProxy`. **`user_agent`** is the request's `User-Agent`, as presented.
  - **Why an address is missing** is written on the row as `metadata.ip_address_absent`: `stdio` (the stdio MCP transport has no network peer), `undetermined` (the trust rule established no address), `not_supplied` (the door that admitted the credential handed over no client facts yet), or `unrecordable` (the established value does not fit the address column, so it is not stored). An address is never guessed.
  - **The facts are the first use's in the window.** The row is still written once per credential per use window, when the credential's own throttled stamp lands, so `ip_address` and `user_agent` are those of the use that opened the window. A second use inside the window, from any address, writes no row.
  - **Doors:** REST, the runtime dispatcher (its `/mcp` face included) and the stdio MCP transport hand their client facts over. An API key admitted at any other door records its user agent and `not_supplied` for the address.
  - **Contract (`@objectstack/spec`, widening):** `IAuthService` gains the optional `resolveClientAddress(transport)` (the address the deployment establishes for a request; `AuthManager` already implements it), and `recordMcpAccessTokenUse(principal, transport?)` takes the admitted request's headers and peer address as an optional second argument. The new `AuthRequestTransport` type names that argument.
  - **`@objectstack/core`:** `resolveApiKeyAdmission` takes an optional trailing `client` argument, `resolveAuthzContext` an optional `client` input and `resolveRequestExecutionContext` an optional `transport` input. None is read for any admission verdict: which credentials are admitted does not change.
  
  The address and user agent are stored under the audit log's existing retention and access rules, and the row still never carries a key, a token, a key hash or a key prefix.
- 489f0ce: feat(plugin-audit): `scim_refused` rows in `sys_audit_log`, one per refused SCIM request
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `sys_audit_log.action` gains `scim_refused` (label "SCIM Refused"), added with its writer: `createScimRefusalAuditWriter`, registered on the `audit` service slot as `recordScimRefusal` beside `recordAuthEvent`. plugin-auth's SCIM door calls it for each `/scim/v2/*` request it answered 400 or above, after its per-connection bound.
  
  The row names the connection the way an accepted SCIM write's row does: `actor` is `svc:scim:CONNECTION_ID` and `metadata.scim_connection_id` the id, or `actor` null and `scim_connection_id: 'unknown'` (plus `metadata.presented_credential`) when the bearer verified as no connection. `metadata` also carries `resource`, `method`, `status`, `scim_type` or `error_code`, and `suppressed` when refusals of that connection were dropped since its last row; `ip_address` carries the client address. `tenant_id` is the organization the connection's credential belongs to, so an organization's administrators read their own connection's refusals; it is null (a deployment-level row) when the bearer verified as no connection or the credential names no organization. `user_id`, `object_name` and `record_id` are null: no human acted and the request was refused. The request body, the bearer, its digest, attribute values and the error's `detail` text are never written, and every field is re-checked against a bounded token shape before it reaches the row. A failed write is reported at `error` once per cause and never reaches the SCIM answer.
  
  The rows are listed by the unfiltered `recent` and `all_events` views and can be selected with `action = 'scim_refused'`; the `auth_events` view, which lists sign-ins by user, does not list them.
  
  New exports: `createScimRefusalAuditWriter`, `buildScimRefusalAuditRow`, `SCIM_REFUSED_AUDIT_ACTION`, `UNKNOWN_SCIM_CONNECTION`, and the types `ScimRefusalAuditEvent`, `ScimRefusalAuditWriter`, `ScimRefusalAuditWriterOptions`, `ScimPresentedCredential`.
- 93ff5dd: feat(spec,plugin-audit,cli): the pure core of audit ledger tamper evidence, and the `audit-seal` secret family
  
  Clause-②: yes (widening) (new exported contracts, a new crypto scope member and three platform objects; nothing main accepts is refused)
  Metadata-protocol: none (platform objects and contracts; no authorable key in this slice)
  
  The first slice of ADR-0154. Nothing seals yet: no object opts in, and the three new objects are not registered on any runtime in this release.
  
  - **`@objectstack/spec`.** `CRYPTO_CONTEXT_SCOPES` gains `audit_seal`, the scope the audit sealer seals checkpoint seeds and its signing key's private half under. Under `audit_seal`, `ICryptoProvider.rotateKey` must return the handle's own id, because signed checkpoint bodies name their seed by that id. New contracts `IAuditCheckpointSigner` and `IAuditCheckpointSink` (`AUDIT_CHECKPOINT_SIGNER_SERVICE`, `AUDIT_CHECKPOINT_SINK_SERVICE`), the seams a host replaces to keep the signing key in its own KMS or to deliver checkpoints outside the database. `PLATFORM_PROVIDED_OBJECT_NAMES` gains the three objects below.
  - **`@objectstack/plugin-audit`.** The pure core the sealer and the verifier share: RFC 8785 canonical JSON, the canonical form of a sealed row (one spelling per instant, salted commitments of value columns), seed salts, the RFC 6962 Merkle tree, and the signed bodies of checkpoints and amendments. The objects `sys_audit_checkpoint`, `sys_audit_amendment` and `sys_audit_signing_key` are defined, not yet registered (no runtime has their tables in this release), and the audit writer never records writes to them.
  - **`@objectstack/cli`.** The `sys_secret` reference union reads a fourth family, `audit-seal`, so `os secret rewrap` re-wraps the sealer's secrets and `os secret orphans` never reads them as unreferenced. Where the holder objects are not registered, the family is complete and empty when no `sys_secret` row carries an audit-seal coordinate, and a gap otherwise. The rewrap report counts `audit_seal` alongside the other scopes, and the `os migrate organization-ownership` inventory lists the three new objects as deployment-level (no organization column to drop).
- 78c1dac: feat(plugin-audit, cli): `os serve` hands the audit sealer its crypto provider; one-shot commands start no sealer; a sealed row is amended before a migration rewrites it, or refused (ADR-0154 D3, D7)
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Part of the audit ledger's tamper evidence (ADR-0154). No object is sealed by default yet; this release wires the host and the redaction amendments that a sealed `sys_audit_log` will need.
  
  - **`os serve` passes the audit sealer its crypto provider.** The `AuditPlugin` that `os serve` composes, and one that `requires: ['audit']` mounts, now get the same crypto provider `os serve` seals every `sys_secret` row with. Before, no shipped host passed one, so an object that declared `lifecycle.seal` was never sealed and the fix the sealer's error names could not be applied. `AuditPluginOptions.cryptoProvider` also takes a function, read once when the sealer starts. An app that puts its own `AuditPlugin` in `plugins` still passes its own `cryptoProvider`.
  - **One-shot commands start no sealer.** `AuditPluginOptions.armSealer: false` keeps the sealer off. `os audit verify`, every `os migrate …` boot that composes plugin-audit, and an `OS_MIGRATE_AND_EXIT=1` `os serve` boot pass it. A read-only check no longer reports on sealing on its own output, and never writes a checkpoint.
  - **Redaction amendments (D7).** `sys_audit_amendment` is now registered and provisioned. `os migrate audit-metadata-bodies`, `audit-mail-bodies` and `audit-key-material` compose the crypto provider `os serve` seals with. Before they rewrite a row that a checkpoint seals, they write a signed redaction amendment, on the hot store and the archive datasource alike. `os audit verify` then reads that row `redacted`. A row no checkpoint lists yet is rewritten as before.
  - **A sealed row that cannot be amended is refused.** That is a run with no crypto provider or a signer that cannot sign, a checkpoint listing the row that does not verify under a trusted signing key, a row that no longer matches its checkpoint, or a rewrite of a column sealed in clear. The writer admits a stored checkpoint or amendment only when it verifies under a trusted key, by the same rule `os audit verify` applies, and finds a row's checkpoint by the row ids it lists. The row is left as it is and counted in the report's new `refused` count (also per table in `byObject`). The run exits `1`. The dry run decides the same way and writes nothing.
  - **`os migrate audit-metadata-bodies` keeps each row's `updated_at`**, as the two sibling rewrites already did. Redacting a copy is not an edit of the ledger row, and on a sealed row a moved `updated_at` would read `modified`.
- f71bb41: feat(plugin-audit): register the audit checkpoint and signing-key objects ahead of the sealer
  
  Clause-②: yes (widening) (two platform objects become registered; nothing main accepts is refused)
  Metadata-protocol: none (platform objects registered; no authorable key, value or metadata type moves)
  
  The second slice of ADR-0154, in two parts. Nothing seals yet: no object declares `lifecycle.seal`, and the sealer and signer that write these objects land in the next part.
  
  - **`@objectstack/plugin-audit`.** The plugin now registers `sys_audit_checkpoint` and `sys_audit_signing_key`. Their tables are provisioned at `kernel:ready` like the plugin's other objects. Both are private by default, written only by the platform, and empty in this release. Their labels and help text are in every locale bundle the plugin ships. `sys_audit_amendment` stays declared and unregistered until its first writer, the redaction amendments, lands.
- f487bfc: feat(plugin-audit,cli): `os audit verify --out` / `--bundle`, the audit ledger's proof bundle checked offline
  
  Clause-②: yes (widening) (new flags and new exports; nothing main accepts is refused, and a store read fault while opening a signing key now ends the run with exit 2 instead of reading as an untrusted key)
  Metadata-protocol: none (no authorable key; `lifecycle.seal` is unchanged)
  
  The proof bundle of ADR-0154 D9, the second half of `os audit verify`.
  
  - **`@objectstack/cli`.** `os audit verify --out FILE` also writes the run's proof bundle (`objectstack.audit.proof-bundle.v1`), whatever the verdict. It holds the public halves of the trusted signing keys, every checkpoint and amendment in scope, and each judged row's leaf input, with value columns as salted commitments only. It holds no value, salt or seed, but its clear columns identify people, so it is an export of the ledger, handled as one and narrowed with `--org` / `--from` / `--to`; it is written with mode `0600`. `os audit verify --bundle FILE --trusted-key FINGERPRINT` (repeatable) re-judges such a bundle offline, with no boot, no database and no data key. A key the bundle carries is trusted only when it hashes to a fingerprint given. `--bundle` requires `--trusted-key` and takes no `--out`, `--database-url`, `--org`, `--from` or `--to`. `--trusted-key` applies to `--bundle` only. Each of these is a usage error (exit 2), as is a file that is not a proof bundle. Offline, exit 0 when everything verifies and 1 otherwise, as live.
  - **`@objectstack/plugin-audit`.** New exports `verifyAuditProofBundle`, `AuditProofBundleError`, `AUDIT_PROOF_BUNDLE_FORMAT` and the type `AuditProofBundle`. `verifyAuditLedger` takes `onProofBundle` to receive the bundle. The offline check uses the same verdict machine as the live one: leaf inputs against leaf hashes and the signed root, links, signatures, and the D7 and D8 acceptance rules, with each expiry judged at the offline check's time. Opening a signing key (`trustedSigningKey`, the local signer's `trustedPublicKey`) now throws when the `sys_secret` row of its wrapped half cannot be read. A missing half, one that does not open, or one that derives another key still reads as untrusted.
- bddd515: feat(plugin-audit,cli): `os audit verify`, the live check of the sealed audit ledger
  
  Clause-②: yes (widening) (a new command, new exports and a new stored checkpoint column; nothing main accepts is refused)
  Metadata-protocol: none (no authorable key; `lifecycle.seal` is unchanged)
  
  The live check of ADR-0154 D9. The proof bundle (`--out`, `--bundle`, `--trusted-key`) follows separately.
  
  - **`@objectstack/cli`.** New command `os audit verify` (`--org`, repeatable; `--from` / `--to`; `--json`; `--database-url`). It boots read-only, opens the checkpoint seeds and the signing key through the crypto provider `os serve` seals with (it never mints a key), and reads the hot store and the declared `archive` datasource. Every row a checkpoint lists reads `unmodified`, `modified`, `missing`, `late`, `redacted` or `expired`. A row of a sealed window that no trusted checkpoint lists reads `late` and unsealed. It prints the fingerprints of the signing keys it trusted. Exit 0 when everything verifies (or nothing is sealed), 1 on any `modified`, `missing` or unsealed row or any chain fault, and 2 on a usage error, a failed boot, a crypto provider that cannot open what is sealed, an archive datasource a sealed object declares that the run did not connect, or a check that stopped partway.
  - **`@objectstack/plugin-audit`.** New exports `verifyAuditLedger`, `AUDIT_ROW_VERDICTS` and the types `AuditVerifyReport` and `AuditRowVerdict`. A key is trusted only when its wrapped private half opens and derives its public half, the same rule the signer signs by. A checkpoint signed under any other key, or whose signature, stored leaf hashes or seed fails, holds nothing. Links are checked over each whole chain. The acceptance rules for redaction (D7) and expiry (D8) amendments are in place now; their writers come later. `sys_audit_checkpoint` gains a `leaf_hashes` column: each sealed row's leaf hash, in row-id order. It is unsigned, and is trusted only when it rebuilds the signed Merkle root, so each row is judged on its own. Checkpoints are written only by the sealer, and no host composes it with a crypto provider yet.
- 9a901a3: fix(plugin-audit): `sys_audit_log` no longer describes itself as an "immutable" audit trail
  
  Clause-②: no
  Metadata-protocol: none
  
  The object's description and doc comment said "Immutable audit trail for platform events". The guarantee the platform actually gives is narrower: rows are written only by the platform and are read-only through the data API and in Setup. Platform code running in a system context (retention archive-then-delete, redaction migrations) can still change or delete rows. The description now says what holds, in English and in the ten translated locales, and the package README says the same. Nothing about the object's fields, permissions or API behaviour changes.
- aad7d2f: fix(security): carry each permission set's package from the grant to the per-request evaluation
  
  Clause-②: no
  Metadata-protocol: none
  
  When two installed packages each ship a permission set of the same name, a request now gets the set its grant names and no other. The authorization resolver records the `(package, name)` each granted set resolved to on `ExecutionContext.permissionSetAddresses`, and the security plugin's evaluator reads every set through the security catalog at that address. It used to take the first set of the name the metadata list returned. A name that arrives with no address (an API key's seeded sets, an agent's scope ceiling, the baseline) resolves by ADR-0150 D3 with no caller: one holder answers as before, two or more are refused, naming every candidate once in the log, and nothing is granted.
  
  The activation ledger now switches a set off per holder, through its row's `package_id`: switching off one package's `sales_rep` leaves another package's `sales_rep` granting. A set the `everyone` anchor carries because a deployment accepted a package's suggestion resolves at the package the suggestion row names. The access explainer reports the same holders enforcement reads. Every context built by hand from the resolver's grants (objectql's scoped context, a `runAs: 'user'` flow run, storage, the audit mention gate and the organization-administrator check) carries the addresses with the names.
  
  A deployment where every set name has one holder sees no change.
  
  Two server-side exports gain a field and an option, and keep what they had. `readDisabledCatalogNames(...)` (`@objectstack/core`) adds `permissionSets`, its switched-off holders, asked with `permissionSetSwitchedOff(disabled, packageId, name)`; its `permissions` name set is unchanged. `PermissionEvaluator.resolvePermissionSets` adds `options.catalogLoader`, which takes `{ name, packageId? }` requests; called without it, the method reads the metadata list, the bootstrap sets and the by-name loader as before. Resolved sets come back in the order they did before.
- 4a1e9cc: fix(plugin-audit)!: a row about a record is served only when the reader can open that record through the data door
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export is removed or retyped: what moves is which rows the activity stream, the compliance ledger and the comment gate serve a reader, decided by each parent object's existing enable block. Nothing at rest changes, so there is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING.** An activity row, a compliance-ledger row and a comment are each about a record, and each is served to a reader only when that reader can open the record through the data door. The shared parent-record gate now leaves out every parent object whose `enable` block the data door refuses `get` for (`enable.apiEnabled: false`, or an `apiMethods` list without `get`), judged by the same decision the door reads (`canServeApiOperation` in `@objectstack/spec/data`). That decision depends on the object's declaration alone, so it holds for every reader, administrators included. An object with no `enable` block is unaffected.
  
  Who moves:
  
  - **Activity stream (`sys_activity`)**: every reader, administrators included, stops being served rows about records of an object the data door does not serve. Rows about every other object are served exactly as before.
  - **Compliance ledger (`sys_audit_log`)**: a reader the ledger's parent-record gate narrows, organization administrators included, stops being served rows about records of an object the data door serves to no one: such a record counts as one the reader cannot open. That includes a reader's own OAuth consent-use rows (`credential_use` rows about `sys_oauth_consent`); the auth door's authorized-clients view still shows each client's last use. An explicit grant of the ledger's audit capability (`view_all_audit_log`) gives those rows back. Its holders, platform administrators by default, are decided before the gate and still read every ledger row their grant and row scope reach. Rows about no record are served as before.
  - **Comments (`sys_comment`)**: no reader is served a comment on a record of such an object, on stamped and unstamped rows alike.
  
  Nothing else moves: the object-level read check, the engine's own read scope, system reads and `current_user.can()` keep their answers, and no object's `enable` block changes.
  
  What to do: nothing, for a reader who opens the records it reads about. To read the history of an object the data door does not serve, read the ledger as a holder of `view_all_audit_log`. To serve its activity and comments to readers, expose the object's `get` on the data door in its `enable` block.
- d0fbe11: feat(runtime): a script body sends mail and adds a timeline entry through platform doors that stamp who sent it
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  **BREAKING** (`@objectstack/plugin-email`): a `queued` row an app inserts into the mail log (`sys_email`, `sys_identity_email`) is sent from the configured sender, with no `From`, `Sender` or `Return-Path` header of its own, whatever sender the row names; a deployment with no configured sender refuses such a row. Migration: FROM inserting a mail-log row that names its own sender TO `ctx.email.send({ to, subject, text })` in a body that declares `email.send`, which sends from the configured sender with the calling user named in its display name. A row inserted with no sender of its own is delivered as before.
  
  <!-- adr-0087: not-required (no-migration-prescription) no key, export or field is removed and no stored body changes shape; the change is which sender delivers a row an app inserted, and moving that app to the mail door is a code change no conversion can make for it -->
  
  - **`@objectstack/spec`:** two new body capabilities, `email.send` and `activity.append`, and their inputs `BodyMailSendInputSchema` and `BodyActivityAppendInputSchema` (`@objectstack/spec/data`). The sender, the sending user, the organization, the actor and the origin are stamped by the platform and are not inputs: a key outside either shape is refused. Every string either input takes has an upper bound, and the limits that read across fields (`BODY_MAIL_RECIPIENT_LIMIT`, `BODY_MAIL_ADDRESS_LIST_LIMIT`, `BODY_MAIL_ADDRESS_LIMIT`, `BODY_ACTIVITY_METADATA_LIMIT`) are stated in each schema's description. `SYS_ACTIVITY_PLATFORM_TYPES` names the timeline types only the platform records. `SendEmailInput.requireLogRow` (`@objectstack/spec/contracts`) asks the mail service to send a message only if its log records it. A hook whose body is granted `email.send` is refused at parse (`HookSchema`): a hook body sends no mail.
  - **`@objectstack/runtime`:** an action or a job body that declares the capability calls `ctx.email.send({ to, subject, text })`, and a hook, action or job body `ctx.activity.append({ object, recordId, type, summary })`. A message is sent from the configured sender, as the calling user, under the caller's organization; a timeline entry is written with the calling user as its actor and the package and body as its origin. A record the call points at must be one the caller can read, in the caller's own scope: for a hook, the user of the write that fired it, never the system. A message names at most 50 recipients, each recipient list and `replyTo` fits the mail log as recorded, a message is sent only if the mail log records it, and an organization's mail is held to `OS_EMAIL_APP_SEND_HOURLY_LIMIT` messages an hour (default 200) before the door refuses another. A message cannot be taken back, so a hook body cannot send mail: a hook body granted `email.send` is not bound, and a call is refused (`403 PERMISSION_DENIED`); an action or a job body sends it, and is refused with `409 RESOURCE_CONFLICT` while it runs inside a transaction. A timeline entry commits or rolls back with the write that runs the body. A door call inside the body's own `ctx.api.transaction` is refused with `409 RESOURCE_CONFLICT`. An entry's origin names the package that holds the body. A body with no calling user (a job) sends and writes with no user recorded.
  - **`@objectstack/cli`:** the build infers both capabilities from a handler's calls, under a renamed or destructured context too. `ExtractedBody.capabilities` on `@objectstack/cli/hook-body` may now hold `'email.send'` and `'activity.append'`. A hook handler that calls `ctx.email.send` fails the build, which refuses the inferred grant.
  - **`@objectstack/objectql`:** `seedHookUserGrants` and `seedHookUnreadMembership`, the second step of a `runAs: 'user'` derivation and its fail-safe, are exported beside `deriveHookApi`. `openTransactionKind` answers whether a write runs inside a transaction that a write beside it joins (`'joined'`), one it cannot reach (`'separate'`), or none.
  - **`@objectstack/core`:** the bounds a caller-sent message is held to (the sending user, the organization, the configured sender) are one function, `boundCallerMail`, shared by the REST mail door and the body door.
  - **`@objectstack/rest`:** the REST mail door reads its bounds from `boundCallerMail`; its answers are unchanged.
  - **`@objectstack/plugin-email`:** a mail-log row the mail service did not write is delivered from the configured sender, with no sender header of its own (see BREAKING above). `send()` honours `requireLogRow`: when the row cannot be written, it refuses with `503 SERVICE_UNAVAILABLE` and delivers nothing.
  - **`@objectstack/plugin-audit`:** the activity feed owns the door's writer, `appendAppActivity` on the `audit` service. An app's entry may not use a platform-only type or a platform metadata key, and may not be about an object the feed does not show or an append-only object. `sys_activity` gains a read-only `origin` column, empty on an entry not written through the activity door.
  - **`@objectstack/plugin-security`:** inserting into an append-only object from app automation that runs as system is deprecated, and says so once per kind and object, naming the two doors.
  - **`@object-ui/app-shell`:** the script capability picker lists both capabilities with their calls; on a hook it does not offer `email.send`, and flags a stored grant. `@object-ui/i18n` carries the flag's text in the studio catalogue (en, zh).
- Updated dependencies [31fe289]
- Updated dependencies [7d0b47c]
- Updated dependencies [f6a429b]
- Updated dependencies [eb96480]
- Updated dependencies [8aa2e91]
- Updated dependencies [c17719d]
- Updated dependencies [de24d17]
- Updated dependencies [b90a6f7]
- Updated dependencies [486b0a9]
- Updated dependencies [9ed2ee1]
- Updated dependencies [769adff]
- Updated dependencies [e8dc483]
- Updated dependencies [bcdb1db]
- Updated dependencies [9ebca94]
- Updated dependencies [3b8c724]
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
- Updated dependencies [e3b56b2]
- Updated dependencies [a52761f]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [cd5f554]
- Updated dependencies [f19fbb8]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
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
- Updated dependencies [343ddb2]
- Updated dependencies [0c666c3]
- Updated dependencies [f672e0d]
- Updated dependencies [38717d3]
- Updated dependencies [bfbdeec]
- Updated dependencies [4adc890]
- Updated dependencies [bcdf8d3]
- Updated dependencies [ac890f5]
- Updated dependencies [aa57c76]
- Updated dependencies [fc869c2]
- Updated dependencies [fef212b]
- Updated dependencies [dc51811]
- Updated dependencies [b77c160]
- Updated dependencies [09720e2]
- Updated dependencies [8fed00f]
- Updated dependencies [25fea77]
- Updated dependencies [86ae2ca]
- Updated dependencies [3da9a4c]
- Updated dependencies [4be9734]
- Updated dependencies [bb86ff9]
- Updated dependencies [977be38]
- Updated dependencies [2046d21]
- Updated dependencies [243eba1]
- Updated dependencies [740edc5]
- Updated dependencies [778aedf]
- Updated dependencies [71318af]
- Updated dependencies [fd749a4]
- Updated dependencies [a26abbc]
- Updated dependencies [d9d42d4]
- Updated dependencies [6a70821]
- Updated dependencies [9d939c5]
- Updated dependencies [d4a8439]
- Updated dependencies [69c7cd6]
- Updated dependencies [25e1c1a]
- Updated dependencies [6a8f415]
- Updated dependencies [47226e6]
- Updated dependencies [c7d1367]
- Updated dependencies [f5aaa0b]
- Updated dependencies [0005fec]
- Updated dependencies [2d6402c]
- Updated dependencies [77c203a]
- Updated dependencies [8293c74]
- Updated dependencies [8cc709d]
- Updated dependencies [60fe44f]
- Updated dependencies [29702d5]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [f7afab8]
- Updated dependencies [7b80724]
- Updated dependencies [fb1ab89]
- Updated dependencies [4dde0ae]
- Updated dependencies [e8e924f]
- Updated dependencies [590724f]
- Updated dependencies [35cd64c]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [d5f3bc5]
- Updated dependencies [e3948ae]
- Updated dependencies [b55d6ab]
- Updated dependencies [1c5cee6]
- Updated dependencies [aad1603]
- Updated dependencies [eb68b98]
- Updated dependencies [1ebe0c5]
- Updated dependencies [2f05a46]
- Updated dependencies [b126c13]
- Updated dependencies [a11ef71]
- Updated dependencies [deac7f4]
- Updated dependencies [2ae3e30]
- Updated dependencies [7145bf3]
- Updated dependencies [55d9dd4]
- Updated dependencies [af8aab1]
- Updated dependencies [63de248]
- Updated dependencies [a59d00a]
- Updated dependencies [a2437b5]
- Updated dependencies [4bf9a2d]
- Updated dependencies [0c9aa82]
- Updated dependencies [49c8568]
- Updated dependencies [4564d6f]
- Updated dependencies [f2ea193]
- Updated dependencies [badf24d]
- Updated dependencies [5268f50]
- Updated dependencies [a30c4f4]
- Updated dependencies [e2bcd5c]
- Updated dependencies [0cba0ce]
- Updated dependencies [c893b3d]
- Updated dependencies [677d542]
- Updated dependencies [9bdeed2]
- Updated dependencies [9052337]
- Updated dependencies [3479c33]
- Updated dependencies [000a4c0]
- Updated dependencies [7569fb5]
- Updated dependencies [f4d9c09]
- Updated dependencies [4a3b186]
- Updated dependencies [a2826a1]
- Updated dependencies [2a6a28d]
- Updated dependencies [902f162]
- Updated dependencies [c77dd17]
- Updated dependencies [555eb1b]
- Updated dependencies [ebe0a98]
- Updated dependencies [9038187]
- Updated dependencies [f108e6d]
- Updated dependencies [8847e09]
- Updated dependencies [40eaae7]
- Updated dependencies [45916c9]
- Updated dependencies [b2ce250]
- Updated dependencies [5cb7d7e]
- Updated dependencies [78eb352]
- Updated dependencies [2ce2646]
- Updated dependencies [468e0c1]
- Updated dependencies [6106b73]
- Updated dependencies [0f920b9]
- Updated dependencies [6bd00d2]
- Updated dependencies [b5696b4]
- Updated dependencies [33bc8ae]
- Updated dependencies [293a85b]
- Updated dependencies [ed4b832]
- Updated dependencies [8c9260f]
- Updated dependencies [b70d9aa]
- Updated dependencies [f6199a8]
- Updated dependencies [f5e23e2]
- Updated dependencies [a1afbb9]
- Updated dependencies [150f740]
- Updated dependencies [42eb126]
- Updated dependencies [8cf1fd0]
- Updated dependencies [cadd6aa]
- Updated dependencies [a5cb4f1]
- Updated dependencies [d36d4ad]
- Updated dependencies [3c1eb63]
- Updated dependencies [d57be87]
- Updated dependencies [2b752f1]
- Updated dependencies [c0068ed]
- Updated dependencies [7fe019f]
- Updated dependencies [e735425]
- Updated dependencies [1f37085]
- Updated dependencies [71d094c]
- Updated dependencies [8b16445]
- Updated dependencies [6ee8c61]
- Updated dependencies [f4b4c8a]
- Updated dependencies [db50231]
- Updated dependencies [0e1311d]
- Updated dependencies [8c75f83]
- Updated dependencies [3aa0b42]
- Updated dependencies [82e6da1]
- Updated dependencies [acfc86c]
- Updated dependencies [18ed2db]
- Updated dependencies [39aa3f6]
- Updated dependencies [b6e6545]
- Updated dependencies [90457e7]
- Updated dependencies [1f30be1]
- Updated dependencies [76e4c2c]
- Updated dependencies [47bc621]
- Updated dependencies [efbe1a0]
- Updated dependencies [2d1a76b]
- Updated dependencies [3b7219e]
- Updated dependencies [3fed8ce]
- Updated dependencies [bafbc68]
- Updated dependencies [0ebb080]
- Updated dependencies [907fdca]
- Updated dependencies [f25414e]
- Updated dependencies [75d7fb1]
- Updated dependencies [41106b5]
- Updated dependencies [8aaa69f]
- Updated dependencies [59630d9]
- Updated dependencies [fe88ecd]
- Updated dependencies [5e85952]
- Updated dependencies [ef4af73]
- Updated dependencies [ae31539]
- Updated dependencies [7e697ff]
- Updated dependencies [96b9350]
- Updated dependencies [d9a232f]
- Updated dependencies [d655caf]
- Updated dependencies [1cd0e01]
- Updated dependencies [3487ccc]
- Updated dependencies [cc16008]
- Updated dependencies [cfe3563]
- Updated dependencies [2b3e3eb]
- Updated dependencies [5b7269f]
- Updated dependencies [2735ca4]
- Updated dependencies [6dd196d]
- Updated dependencies [d834a36]
- Updated dependencies [0cd594b]
- Updated dependencies [8beac67]
- Updated dependencies [b96b875]
- Updated dependencies [c62e72a]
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
- Updated dependencies [fdfcc7a]
- Updated dependencies [5a8dbc7]
- Updated dependencies [fb94249]
- Updated dependencies [98ba756]
- Updated dependencies [e627eaa]
- Updated dependencies [7231dc7]
- Updated dependencies [c8223fb]
- Updated dependencies [3224545]
- Updated dependencies [8fca8f7]
- Updated dependencies [26d30d7]
- Updated dependencies [a15b544]
- Updated dependencies [3684d18]
- Updated dependencies [d9f626b]
- Updated dependencies [1a66fcf]
- Updated dependencies [6180c87]
- Updated dependencies [bc41e01]
- Updated dependencies [f00fb1b]
- Updated dependencies [c655af8]
- Updated dependencies [93ff5dd]
- Updated dependencies [c7dd505]
- Updated dependencies [016ec88]
- Updated dependencies [1934918]
- Updated dependencies [01559b8]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
- Updated dependencies [aad7d2f]
- Updated dependencies [4f6fb53]
- Updated dependencies [7d4fcb6]
- Updated dependencies [4c928f5]
- Updated dependencies [171cf6d]
- Updated dependencies [f75466c]
- Updated dependencies [ff04ad8]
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
- Updated dependencies [02498c9]
- Updated dependencies [7aab601]
- Updated dependencies [5c5f382]
- Updated dependencies [2830f31]
- Updated dependencies [c419609]
- Updated dependencies [e34723f]
- Updated dependencies [9052363]
- Updated dependencies [eeb6cc1]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [e267b96]
- Updated dependencies [225e179]
- Updated dependencies [0bc0774]
- Updated dependencies [e765a09]
- Updated dependencies [1e474e3]
- Updated dependencies [7575116]
- Updated dependencies [0763bf6]
- Updated dependencies [2b11a71]
- Updated dependencies [de6d893]
- Updated dependencies [c147fc2]
- Updated dependencies [5192297]
- Updated dependencies [326453e]
- Updated dependencies [6d6f86b]
- Updated dependencies [a95cb06]
- Updated dependencies [f1d1f6c]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [0115280]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [cac0f1a]
- Updated dependencies [3c18783]
- Updated dependencies [e336a33]
- Updated dependencies [e336a33]
- Updated dependencies [3452dec]
- Updated dependencies [e47da23]
- Updated dependencies [f0f729e]
- Updated dependencies [1af8253]
- Updated dependencies [be0c0a2]
- Updated dependencies [5694bf5]
- Updated dependencies [c54d60c]
- Updated dependencies [101adaf]
- Updated dependencies [6219588]
- Updated dependencies [6cec006]
- Updated dependencies [af90f30]
- Updated dependencies [245afc1]
- Updated dependencies [ee9ad83]
- Updated dependencies [070e879]
- Updated dependencies [a888c5c]
- Updated dependencies [9ae8291]
- Updated dependencies [a2cb3aa]
- Updated dependencies [4f1de9f]
- Updated dependencies [8c77203]
- Updated dependencies [386891e]
- Updated dependencies [9891065]
- Updated dependencies [870ce55]
- Updated dependencies [c54a23d]
- Updated dependencies [28a1527]
- Updated dependencies [b811f6a]
- Updated dependencies [9af0766]
- Updated dependencies [fd63747]
- Updated dependencies [1ff2c7f]
- Updated dependencies [0b23b2a]
- Updated dependencies [fc45328]
- Updated dependencies [04c35f0]
- Updated dependencies [a596c03]
- Updated dependencies [ccaee99]
- Updated dependencies [d4b14a8]
- Updated dependencies [8004529]
- Updated dependencies [152b53c]
- Updated dependencies [3a83b53]
- Updated dependencies [e003ebb]
- Updated dependencies [6739719]
- Updated dependencies [5d4f2aa]
- Updated dependencies [9dbcc1f]
- Updated dependencies [19f9053]
- Updated dependencies [133f75a]
- Updated dependencies [f4cd4ec]
- Updated dependencies [b3d2f4b]
- Updated dependencies [d0fbe11]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [767f110]
- Updated dependencies [7193160]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [e1dac19]
- Updated dependencies [e542831]
- Updated dependencies [3299873]
- Updated dependencies [7d13a33]
- Updated dependencies [7b2bb66]
- Updated dependencies [44a030b]
- Updated dependencies [a794e32]
- Updated dependencies [21510bb]
- Updated dependencies [8304b08]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [5210acf]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [bdbaf80]
- Updated dependencies [6ffe37e]
- Updated dependencies [1f3e6fd]
- Updated dependencies [cad764d]
- Updated dependencies [63a470a]
  - @objectstack/objectql@18.4.0
  - @objectstack/spec@18.4.0
  - @objectstack/platform-objects@18.4.0
  - @objectstack/core@18.4.0
  - @objectstack/metadata-core@18.4.0
  - @objectstack/types@18.4.0

## 18.3.0

### Minor Changes

- 7811c3f: feat(spec): a comment's author is told which @mentioned users will not be notified, and a mention added by editing is notified
  
  Clause-②: yes
  Metadata-protocol: added
  
  The `@mention` recipient gate withholds a notification from a mentioned user who cannot read the comment or its record. Until now it only logged that, so the author believed the person had been told. The comment still saves with every mention; now the requester's own answer says who will not be notified.
  
  - **Spec.** `CreateDataResponseSchema` and `UpdateDataResponseSchema` declare an optional, response-only `withheldMentions`: the ids of the users this write @mentioned whose notification the mention gate withheld. Ids only, never the reason. Only a `sys_comment` write fills it, only on the requester's own answer to that request, and the key is omitted when nobody was withheld. It is not a field of `sys_comment` and is never stored, since a stored member would tell every reader who cannot read the thread. `WriteObservabilityOptions` declares the in-process listener that carries it, `onMentionsWithheld(userIds)`, beside `onFieldsDropped` and `onValidationAdvisory`. Like them it never crosses the wire.
  - **plugin-audit.** The mention writer reports the gate's own verdict to that listener, which it reads off its hook's `ctx.input.options` (the write's own options bag). Readability is not derived a second time, and who the gate admits is unchanged. The writer now also runs on `sys_comment` `afterUpdate`, so a mention added by editing a comment is judged and notified like one written with it. An edit judges only the mentions it added; a mention the comment already carried is not judged or notified again. The editor, who may be a parent-record editor rather than the author, is the actor of an edit's notifications: they are named in the title and never notified themselves. `MentionGateInput` takes an optional `onWithheld(userId)` callback.
  - **metadata-protocol.** `createData` and `updateData` pass the listener and answer the ids as `withheldMentions`. A nested write that a hook or a flow makes inside this one carries its own options, so its verdicts never reach this answer.
  - **client.** `CreateDataResult` and `UpdateDataResult` declare `withheldMentions?: string[]`, mirroring the two schemas.
  - **objectql.** `engine.update` accepts the `onMentionsWithheld` option. The engine never calls it; it carries it to the `after*` hooks with the rest of the caller's bag.
  
  Nothing to do for existing clients: a client that does not read `withheldMentions` sees the same answer as before.
- 3a054cb: feat(spec,runtime,plugin-audit): an action run through MCP leaves an audit row naming its surface
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  The audit trail could not tell an action an agent ran over MCP from one a person clicked. Neither action door wrote a row for the invocation itself: the script branch printed a `[action-audit]` log line, the api, flow and declarative-update branches printed nothing, and the `sys_audit_log` rows for the action's own data writes do not say which door started it.
  
  - **`ExecutionContext.surface`** (`@objectstack/spec`): `'rest' | 'mcp'`, optional. The door an action invocation came through. Set only by the two action doors, from the door's own identity, on the envelope of the invocation they record; never client-supplied, never read by authorization. `@objectstack/core` declares it a non-entry field (identity resolution does not produce it).
  - **One `action_invocation` row per invocation** (`@objectstack/plugin-audit`): the `audit` service slot gains `recordActionInvocation`, and `sys_audit_log.action` gains the value `action_invocation`. The row carries the caller (`user_id`, `actor`, `tenant_id`), the action's object and subject record, and in `metadata` the `surface`, `action_name`, `branch` (`script` / `api` / `flow` / `update`), `outcome`, the status and error code of a refusal, the `run_id` of a `resume_run`, and `performed_by` / `on_behalf_of` when an agent performed the call. No new column.
  - **Both doors write it on every branch** (`@objectstack/runtime`): REST `POST /actions/:object/:action` (`surface: 'rest'`) and the `/mcp` bridge's `run_action` / `resume_run` (`surface: 'mcp'`), for every call that cleared the door's admission gates, whether the branch then answered or refused. A call refused by an admission gate (not found, `ai.exposed`, the `requiredPermissions` gate, the activation switch, the param contract, the confirmation gate) ran nothing and writes no row. The `api` branch's row is written by the door after the forward answers, so it names the true door although the target re-authenticates the caller.
  
  Nothing about which actions a door may run changes. The existing `[action-audit]` log line stays. To read the rows: filter `sys_audit_log` on `action = 'action_invocation'` and read `metadata.surface`.
- 3557366: feat!: an object that declares `titleFormat` is refused at save and by `os validate`, with the `nameField` prescription (#29007)
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered object-title-format-refused -->
  
  **BREAKING** accept-set narrowing on `object.titleFormat`. The key stays in the schema; what changes is which doors accept it.
  
  - **Before.** `titleFormat` was deprecated (ADR-0079) and still accepted: a save, a publish and `os validate` all passed, with an advisory `title-format-retired` warning on the CLI only. It titled nothing. An explicit `nameField` outranks it, and the registry stamps a derived `nameField` on every object that authors none, so the record page and the list showed one field however the template was written.
  - **Now.** `title-format-retired` is an error. An object definition that declares `titleFormat` is refused by `os validate`, `os build` and `os lint`, and at the metadata save gate (`422 INVALID_METADATA`): an active save, a draft promotion and a restore. A draft save still lands, and its `_diagnostics` reads `valid: false` with the refusal its publish gives. The message and the fix line are the prescription the `titleFormat` describe already carried.
  - **Unchanged.** A stored object that carries `titleFormat` still parses, loads and is served; no conversion drops the key. It is refused only when it is next saved, published or restored. The title order is unchanged: `nameField`, then its alias `displayNameField`, then the derivation.
  - **The platform's own objects.** The 68 system objects that declared `titleFormat` no longer do. 65 already declared the `nameField` that titles them. `sys_attachment`, `sys_audience_binding_suggestion` and `sys_notification_template` now declare the field the registry already stamped (`file_name`, `permission_set_name`, `subject`), so every record title reads as before.
  - **`@objectstack/lint`.** `validateTitleFormatRetired` is a new export and a new gating registry entry. `validateRecordTitle` now reports `title-unresolvable` only.
  
  **The remedy.** Point `nameField` at the title field and drop `titleFormat`. For a composite title that an import, a sort or a search must match, add a `text` field that declares an `expression` (computed and stored on every write) and point `nameField` at it; a `formula` with `returnType: 'text'` stays legal for a title shown for display only. The upgrade guide entry is `object-title-format-refused`.

### Patch Changes

- c3fb185: plugin-audit: a mention notification reaches a mentioned user only when they may read the comment it previews, as well as the record it links
  
  Clause-②: no
  Metadata-protocol: none
  
  The `@mention` recipient gate decided each mentioned user on one read: may they open the record the comment is on. The notification also carries a preview of the comment's text, and being able to read a record does not mean being able to read its comments, because the comment object has its own object-level grant, tenant wall and row scope. The gate now also runs each recipient's own read of the comment, by id. It uses the same evaluator as the comment read path (`resolveReadableParentIds`, in the recipient's resolved envelope), and it withholds the notification when that read does not return the comment. Each withheld recipient is logged at `warn` with a new reason: `cannot_read_thread`, or `no_comment_id` when the comment has no id to read it by. The comment text is never logged.
  
  For administrators: a mentioned user is notified only when a permission set they hold grants read on comments. To notify a population that should take part in record discussions, grant comment read in a set it holds.
- e744244: fix(plugin-audit): the compliance ledger keeps no copy of secret-store key material
  
  Clause-②: no
  Metadata-protocol: none
  
  The audit writer copies each audited row into `sys_audit_log` (`new_value` / `old_value`) and into `sys_activity.metadata`. For the secret store and the two settings holders, that copy carried the encrypted key-material column. Every new copy now omits those columns, the way a field declared `internal` is omitted:
  
  - **What is still recorded.** Each create, update and delete of those rows keeps its ledger and activity row: which record, its producer-scoped label, key id, algorithm and version, who changed it and when. A write that changes only the key material still records its row, with the material on neither side.
  - **Which columns.** The list is closed, held by the writer (`KEY_MATERIAL_COPY_COLUMNS`), and keyed by the platform-object definitions' own names. A column of the same name on any other object is recorded as before.
  - **Copies already written.** `migrateKeyMaterialCopies(engine, logger, { apply })` and `migrateArchivedKeyMaterialCopies(driver, logger, { apply })` remove the columns from copies stored before this release, in the hot `sys_audit_log` / `sys_activity` tables and in an archive datasource. Both runs are dry by default, idempotent, change only the copy column, and keep each row's stored `updated_at`. Their reports hold counts only. The pure planners `planKeyMaterialAuditRowPatch` and `planKeyMaterialActivityRowPatch` are exported with them.
- 2ecf6a7: fix(plugin-audit)!: the compliance ledger's deployment-level rows (no `tenant_id`) are served to the platform administrator alone, in every tenancy posture, `single` included (#26750)
  
  Clause-②: no (narrowing) — under `single`, a non-system reader of `sys_audit_log` that is not the platform administrator (an organization administrator, the holder of a set that grants the ledger read, a holder of `view_all_audit_log`) is no longer served the ledger rows that carry no `tenant_id`; under a wall, the shipped sets' row scope already excluded them. Nothing is widened.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export is added, removed or renamed: one runtime read rule on sys_audit_log changes which stored rows a reader who is not the platform administrator is served, and the view_all_audit_log description gains one sentence. There is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING** read narrowing on `sys_audit_log` (`@objectstack/plugin-audit`), on every engine read of the ledger: the data API's list, by-id, count and aggregate, and the Setup views and record history built on them.
  
  - **Before.** The ledger has no organization column (ADR-0131 D7); the organization a row is about is the attribution field `tenant_id`, and a row about a deployment-level action carries none: a GLOBAL settings change, a user-import run, a platform-admin standing change, a user account the platform administrator creates or resets through the admin endpoints, a system write about an object with no organization column. Under a wall the shipped row policy `sys_audit_log_org` kept those rows from every organization reader. Under `single` no wall is enforced and that policy is stripped, so every reader whose sets grant the ledger read was served them, and a holder of `view_all_audit_log` was served them past the parent-record gate too.
  - **Now.** In every posture, a ledger row with no `tenant_id` is served only to the platform administrator: the carried `PLATFORM_ADMIN` posture rung, which the unscoped `admin_full_access` grant derives. Every other non-system reader is served only the rows about an organization. Which organization's rows stays the row policy's answer, unchanged. The same holds under a wall for a set that authors its own ledger row policy or grants the superuser read bypass on the ledger: its holder is not the platform administrator.
  - **Unchanged.** The rows stay stored. A system-context read and a context-less programmatic read still return every row. The platform administrator reads every row as before, on a request that carries the `PLATFORM_ADMIN` rung, which the request's authorization context resolves for the administrator. A context built outside that resolution carries no rung and is served the rows about an organization only (fail-closed, never wider): for example, an automation run with `runAs: 'user'` whose run context seeds no posture. The parent-record gate and the field-level redaction of the snapshots are unchanged. A walled deployment on the shipped sets serves every reader the same rows as before.
  - **The capability text.** The `view_all_audit_log` description (`PLATFORM_CAPABILITIES`, `@objectstack/spec`) gains one sentence saying the same for `single`.
  
  **Upgrade note for `single` operators who granted the ledger to someone who is not the platform administrator.** An auditor role (a set granting `sys_audit_log` read, with or without `view_all_audit_log`), an organization administrator, or a `viewer_readonly` holder no longer sees deployment configuration history: global settings changes, user-import runs, platform-admin standing changes, and the user accounts the platform administrator creates or resets through the admin endpoints. The organization's own record history and tenant-scope settings changes are still served. A person who must read deployment configuration history needs the platform administrator's grant (`admin_full_access`); no narrower grant serves those rows. A job that exports the full ledger reads it in system context and is unaffected.
- b2b4972: fix(plugin-audit): an @mention by email matches the user whatever the address's casing
  
  Clause-②: no
  Metadata-protocol: none
  
  A comment that @-mentioned a colleague by email in a different case than the stored address (`Carol@Example.com` for `carol@example.com`) was accepted, but the mention resolved no user and the colleague was never notified; the server logged `mention notification withheld` with reason `unknown_email`. The mention lookup now normalises the address the way identity and sign-in do (trim, then lowercase, through the shared `normalizePlatformAdminEmail`), so it names the same user sign-in would. Who may be notified is unchanged: the record and comment read checks still decide.
- 8cb8c7f: fix(platform-objects): the Setup sidebar names each settings page the way the settings hub does, and lists every page the hub lists; Notification Events and the audit action read in words
  
  Clause-②: no
  Metadata-protocol: none
  
  - **One name per settings page.** The Setup sidebar's Configuration entries now carry the hub card's title in every shipped locale. In English, "Email" becomes "Mail Delivery". In zh-CN, ja-JP and es-ES the mail, company, file storage and feature flags entries take the hub's wording (for example 邮件 becomes 邮件投递, 公司信息 becomes 公司).
  - **The same set of pages.** SMS Delivery (`nav_settings_sms`) and Data Lifecycle (`nav_settings_lifecycle`) gain sidebar entries; until now they were reachable only through "All Settings". Both require `manage_platform_settings`, as their settings namespaces do.
  - **Notification Events.** Severity options read Info / Warning / Critical, and Source Object is drawn as the object's label (the `object-ref` widget the sharing rules use) instead of its api name. The stored values are unchanged: severity keeps `info` / `warning` / `critical`, and the field still stores the object name.
  - **Audit action.** Each `sys_audit_log.action` option carries a label ("Config Change" for `config_change`, "Login Failed" for `login_failed`, …), so the English list, detail and System Overview's "Audit Events by Action" chart no longer show the codes. The stored values are unchanged.
- 125ad06: fix(runtime): the two `action_invocation` rows of an `api` action that forwards to another action route name each other
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A `type: 'api'` action whose `target` is another action route on the same server answers through two doors, so it writes two `sys_audit_log` rows: the outer door's (`branch: 'api'`, `surface: 'mcp'` for an agent's `run_action`, `rest` for a click) and the inner REST door's for the action it reached. The two could only be joined by their timestamps, and the inner row read like a person's direct REST call. Now each row names the other:
  
  - **The outer row's `metadata.target`** is the action's declared `target`, on the `api` branch only. It is the declaration, not the interpolated path: a path built from the caller's params can carry a param value, and this row records no params.
  - **The inner row's `metadata.forwarded_from`** is the forward mark the request arrived carrying (`<object>/<action>` of the outer action), the same `x-objectstack-action-forward` header the inner door already reads for its loop refusal. It is a hint, not a surface: any caller can send the mark, so a forged one mislabels this key and nothing else, and the inner row's `surface: 'rest'` still names the door the request came through. Because the header is caller text bound for the ledger, it is recorded only in the forwarding door's own shape: two snake_case machine names joined by one slash, at most 255 characters. Any other value is left out of the row, and the call is answered exactly as it would be without it.
  
  **Public surface (widening):** `ActionInvocationAuditEvent`, exported by `@objectstack/plugin-audit`, gains two optional members, `target` and `forwardedFrom`. An event that sets neither writes the same row as before. The runtime's matching event type and helpers are internal to `@objectstack/runtime`. Rows written before this change carry neither key.
- 2c0a97b: fix(plugin-audit): the audit log's and activity's `record_id` field is labelled "Record", not "Record ID"
  
  Clause-②: no
  Metadata-protocol: none
  
  The column shows the target record's name and icon, so the header "Record ID" told an administrator reading the audit log (the `recent`, `writes_only`, `record_views` and `all_events` list views) or an activity's Details tab to look for an id that is not there. The label now reads "Record", and 记录 (zh-CN), レコード (ja-JP) and Registro (es-ES), the words the approval objects already use for their own `record_id`. Only the label moves: the field name `record_id`, its queries, its seeds and its pointer pair with `object_name` are unchanged.
- 601832b: refactor(core): the unreact door and the personal-view delete door are served by one own-row delete door
  
  Clause-②: no
  Metadata-protocol: none
  
  A move with no change in what either door answers. `DELETE /api/v1/comments/reactions/:id` (`@objectstack/plugin-audit`) and `DELETE /api/v1/personal-views/:id` (`@objectstack/plugin-auth`) were two hand-copied spellings of one sequence: resolve the caller, refuse anonymous, a held sign-in and any query parameter, read the row as the caller (`404` when it cannot be read), check its owner column (`403` when it names someone else), then remove it as the system, attributed to the caller and inside the caller's organization. That sequence now lives once, in `@objectstack/core`:
  
  - `registerOwnRowDeleteRoute(http, door, deps)` mounts the door for one object; `door` (`OwnRowDeleteDoor`) names the route, the object, the owner column and the words its answers use.
  - `removeOwnRow(engine, door, id, context)` is the read, the owner check and the attributed system removal on their own.
  - `ownRowDeleteCallerResolver(sources)` is the door's caller resolution over `resolveRequestExecutionContext`.
  
  Each plugin keeps its route, its route ledger and its existing exports. Nothing to migrate.
- 6f35b74: fix(plugin-audit, service-storage)!: a row's author or uploader is read-only after creation, like the comment's display name
  
  Clause-②: no (narrowing) — on a write by a non-system caller, `sys_comment.author_id`, `sys_attachment.uploaded_by` and `sys_file.owner_id` are read-only on update and dropped (reported in `droppedFields`), and a comment or attachment create whose session names no signed-in user is refused. Nothing is widened.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, export or stored shape is removed, renamed or re-shaped, and no stored row is read, rewritten, converted or dropped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is a runtime accept set on three platform-written columns of three platform objects, `sys_comment.author_id`, `sys_attachment.uploaded_by` and `sys_file.owner_id`, whose value is recorded once at creation; the remedy for a writer that needs another value recorded is a system-context write, which no ledger entry can derive. The other categories are closed on facts: the bumped packages publish (not unpublished); no ADR-0087 id covers these columns and this diff adds none (not registered, not already-registered); no export is added, removed or retyped, so no interface or type narrows (not runtime-export-retired, runtime-interface-only or type-surface-only). -->
  
  **BREAKING** accept-set narrowing on `sys_comment`, `sys_attachment` and `sys_file` writes (`@objectstack/plugin-audit`, `@objectstack/platform-objects`, `@objectstack/service-storage`), served by every data door (REST, MCP, the console).
  
  - **Now.** A row's author or uploader is recorded once, at creation, and is read-only after it, like the comment's display name. `sys_comment.author_id`, `sys_attachment.uploaded_by` and `sys_file.owner_id` declare `readonly: true`. On update a non-system caller's value is dropped and reported in `droppedFields` and the `X-ObjectStack-Dropped-Fields` header, the rest of the write lands, and the write is not refused. This holds for every non-system caller: the author's or uploader's own edit, a parent editor's, and, on `sys_file.owner_id`, a holder of the ownership-transfer grant.
  - **Refused.** A non-system create of a comment or an attachment whose session names no signed-in user is refused with 403 `RECORD_NOT_ACCESSIBLE`, as a comment reaction with no signed-in user already is: there is no user to record as its author or uploader. A signed-in create is unchanged: the session user is recorded, whatever the request carries.
  - **Unchanged.** System-context writes (seeds, imports, migrations) and a historical import's update (`preserveAudit`, which only the system principal may start) keep the values they supply. The upload doors already refuse a request with no signed-in user. Stored rows keep what they were written with. The console needs no change: it never sends these columns on an edit.
  - **Also.** `sys_comment.author_id` stays `required`, but as a `readonly` field its presence on a system-context create is the writer's to supply: the engine's record validator does not refuse a system create that omits it.
  
  **The remedy.** None for the console. A client that sends one of these columns on an edit gets the same answer as before, with the column reported in `droppedFields`; to record a different author or uploader on an existing row, write it from a system context (a migration or an import). A server-side caller that creates comments or attachments with no signed-in user runs as the system principal or names the user it acts for.
- 6d1c659: fix(plugin-audit)!: a comment's display name is stamped from the caller's session, like its author id
  
  Clause-②: no (narrowing) — on a `sys_comment` write by a non-system caller, an `author_name` / `author_avatar_url` the request carries is not stored: on create both are the session user's own, and on update both are read-only and dropped (reported in `droppedFields`). Nothing is widened.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, export or stored shape is removed, renamed or re-shaped, and no stored row is read, rewritten, converted or dropped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is a runtime accept set on two platform-written columns of one platform object, `sys_comment.author_name` and `author_avatar_url`, whose values now come from the user's own profile; the remedy for a user who wants another name or picture shown is editing that profile, which no ledger entry can derive. The other categories are closed on facts: the bumped package publishes (not unpublished); no ADR-0087 id covers these columns and this diff adds none (not registered, not already-registered); `installAuditWriters` gains a return value and `installCommentAccessHooks` an optional parameter, so no export is retired and no interface or type narrows (not runtime-export-retired, runtime-interface-only or type-surface-only). -->
  
  **BREAKING** accept-set narrowing on `sys_comment` writes (`@objectstack/plugin-audit`), served by every data door (REST, MCP, the console).
  
  - **Now.** A comment's display identity is the server's, the same as its `author_id`. On create, `author_name` and `author_avatar_url` are the session user's own display name and avatar, read from their `sys_user` profile (the title column and `image`) through the same resolution the record history's actor columns are written with, and assigned whether or not the request carries them. A user whose profile cannot be read is stored with neither. On update both fields are `readonly`: a non-system caller's value is dropped and reported in `droppedFields` and the `X-ObjectStack-Dropped-Fields` header, the rest of the write lands, and the write is never refused, so an edit, the author's or a parent editor's, never changes whose name a comment shows.
  - **Unchanged.** `author_id` keeps its rules. System-context writes (seeds, imports, migrations) keep the values they supply, on create and on update. Comments already stored keep what they were written with. The console needs no change: the create payload it sends is accepted and its display fields are assigned over.
  - **Also.** A comment posted without a display name (a REST, MCP or agent client that sends none) now shows its author's name, where it used to show none.
  - **Hosts that compose the hooks themselves.** `installAuditWriters` now returns a handle whose `resolveActorSnapshot(api, userId)` is that resolution, and `installCommentAccessHooks` takes it as an optional sixth argument, `resolveAuthorIdentity(ctx, userId)`. `AuditPlugin` wires the two together. A host that installs the comment hooks without it stores no display identity on new comments (readers show them as unknown) and is told so once, at install, at `warn`.
  
  **The remedy.** None for the console or for a client that sends no display identity. A user changes the name and picture their comments show by editing their own profile (`sys_user.name` / `image`); a comment keeps the values it was created with.
- Updated dependencies [ce12ad2]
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
- Updated dependencies [63e3873]
- Updated dependencies [9bf6598]
- Updated dependencies [a98693d]
- Updated dependencies [7dd5a2f]
- Updated dependencies [d9bf777]
- Updated dependencies [804a2b0]
- Updated dependencies [bb91ae8]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [416a760]
- Updated dependencies [76a1275]
- Updated dependencies [13e85be]
- Updated dependencies [13dc413]
- Updated dependencies [eab4bba]
- Updated dependencies [e438a55]
- Updated dependencies [2205863]
- Updated dependencies [9fab076]
- Updated dependencies [1f1eda4]
- Updated dependencies [74801d1]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [ef7067f]
- Updated dependencies [031d97a]
- Updated dependencies [0c47e87]
- Updated dependencies [e01edb2]
- Updated dependencies [da46b2a]
- Updated dependencies [f79fa74]
- Updated dependencies [b358e79]
- Updated dependencies [5374967]
- Updated dependencies [8a218fc]
- Updated dependencies [31a6ca7]
- Updated dependencies [1539aad]
- Updated dependencies [cdd9f0a]
- Updated dependencies [3fe9d25]
- Updated dependencies [2ecf6a7]
- Updated dependencies [fbe344b]
- Updated dependencies [354dfcd]
- Updated dependencies [d887aa9]
- Updated dependencies [39fd5fb]
- Updated dependencies [5aad4e0]
- Updated dependencies [b2b3124]
- Updated dependencies [5bd3d2f]
- Updated dependencies [81b4599]
- Updated dependencies [c13ef04]
- Updated dependencies [6eaf404]
- Updated dependencies [c13ef04]
- Updated dependencies [79ed6f7]
- Updated dependencies [40320f1]
- Updated dependencies [0eb2d21]
- Updated dependencies [49d652e]
- Updated dependencies [685d9f3]
- Updated dependencies [0fb0dda]
- Updated dependencies [693a729]
- Updated dependencies [9fa70b4]
- Updated dependencies [e3470ed]
- Updated dependencies [9ac5ae5]
- Updated dependencies [c082af6]
- Updated dependencies [6dbff8e]
- Updated dependencies [c63ce2a]
- Updated dependencies [12b5aec]
- Updated dependencies [8b1740a]
- Updated dependencies [b88519e]
- Updated dependencies [e5b5c5b]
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
- Updated dependencies [79d5dac]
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
- Updated dependencies [556f323]
- Updated dependencies [b445807]
- Updated dependencies [6abcb72]
- Updated dependencies [7735d1d]
- Updated dependencies [0c8c27e]
- Updated dependencies [7739573]
- Updated dependencies [99aeee6]
- Updated dependencies [bc4c963]
- Updated dependencies [86edcaf]
- Updated dependencies [ad3a640]
- Updated dependencies [8d66cbe]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [a1d8bf6]
- Updated dependencies [4fa4f2c]
- Updated dependencies [76b4ae4]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [ca64f6f]
- Updated dependencies [fbb8bec]
- Updated dependencies [f557d90]
- Updated dependencies [b8b3208]
- Updated dependencies [aad9ad5]
- Updated dependencies [e29a1b1]
- Updated dependencies [72c0152]
- Updated dependencies [e0aed00]
- Updated dependencies [f40b777]
- Updated dependencies [72b08ee]
- Updated dependencies [bf658d1]
- Updated dependencies [3702be4]
- Updated dependencies [4a5396b]
- Updated dependencies [a3d24c9]
- Updated dependencies [a7de844]
- Updated dependencies [ecd944f]
- Updated dependencies [9d29223]
- Updated dependencies [7538f27]
- Updated dependencies [21c4bdd]
- Updated dependencies [2c683cf]
- Updated dependencies [86c9d53]
- Updated dependencies [bfdaba4]
- Updated dependencies [8441a01]
- Updated dependencies [db44327]
- Updated dependencies [0027c4a]
- Updated dependencies [684f2f6]
- Updated dependencies [869fa76]
- Updated dependencies [2fc3861]
- Updated dependencies [74aae1e]
- Updated dependencies [2b4b970]
- Updated dependencies [e063a87]
- Updated dependencies [03cc871]
- Updated dependencies [7811c3f]
- Updated dependencies [755e285]
- Updated dependencies [07585bf]
- Updated dependencies [6a648ac]
- Updated dependencies [9cbe507]
- Updated dependencies [2695de7]
- Updated dependencies [0a4b0fb]
- Updated dependencies [b373263]
- Updated dependencies [d8de26d]
- Updated dependencies [d3b0a40]
- Updated dependencies [ed8b237]
- Updated dependencies [a68430a]
- Updated dependencies [6da8c3c]
- Updated dependencies [1ea3fe9]
- Updated dependencies [3e0fd7a]
- Updated dependencies [3e0fd7a]
- Updated dependencies [f552fa8]
- Updated dependencies [8cb8c7f]
- Updated dependencies [0bf7aaf]
- Updated dependencies [8ec00cf]
- Updated dependencies [5954705]
- Updated dependencies [dc4755c]
- Updated dependencies [0a52b7d]
- Updated dependencies [4793aa4]
- Updated dependencies [119931d]
- Updated dependencies [f3d2845]
- Updated dependencies [3a054cb]
- Updated dependencies [f934a41]
- Updated dependencies [00c9a0b]
- Updated dependencies [0c64014]
- Updated dependencies [a7bdac4]
- Updated dependencies [c3842ac]
- Updated dependencies [916531a]
- Updated dependencies [d85ff19]
- Updated dependencies [7e3822c]
- Updated dependencies [50015d8]
- Updated dependencies [645534d]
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
- Updated dependencies [5f31470]
- Updated dependencies [11a7f96]
- Updated dependencies [ae64120]
- Updated dependencies [139bc18]
- Updated dependencies [b357250]
- Updated dependencies [75c2658]
- Updated dependencies [35f2055]
- Updated dependencies [fb4e0bb]
- Updated dependencies [f9a1363]
- Updated dependencies [7d846b5]
- Updated dependencies [fc5d509]
- Updated dependencies [71de060]
- Updated dependencies [1e01924]
- Updated dependencies [2c0a97b]
- Updated dependencies [7abe151]
- Updated dependencies [6fd87b7]
- Updated dependencies [d359857]
- Updated dependencies [2db3281]
- Updated dependencies [3238750]
- Updated dependencies [f23e051]
- Updated dependencies [bed8306]
- Updated dependencies [35ffb77]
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
- Updated dependencies [1c61f48]
- Updated dependencies [8bceb6a]
- Updated dependencies [8771726]
- Updated dependencies [ef0f6a1]
- Updated dependencies [9eaa209]
- Updated dependencies [e2d0dab]
- Updated dependencies [9b4d193]
- Updated dependencies [aa46d14]
- Updated dependencies [ba0084e]
- Updated dependencies [462935d]
- Updated dependencies [0ecc2c4]
- Updated dependencies [1e346e9]
- Updated dependencies [d6e0967]
- Updated dependencies [519089e]
- Updated dependencies [16e7a80]
- Updated dependencies [044d201]
- Updated dependencies [12333ba]
- Updated dependencies [e7a6cc7]
- Updated dependencies [4d278c9]
- Updated dependencies [76bf6c5]
- Updated dependencies [1a95c74]
- Updated dependencies [d2c4874]
- Updated dependencies [0c03ce2]
- Updated dependencies [5114b0e]
- Updated dependencies [e62dcc5]
- Updated dependencies [0c1829a]
- Updated dependencies [bc02a77]
- Updated dependencies [0aaad18]
- Updated dependencies [67103cc]
- Updated dependencies [36fa4ff]
- Updated dependencies [c594e1c]
- Updated dependencies [e170d42]
- Updated dependencies [e170d42]
- Updated dependencies [f5a400a]
- Updated dependencies [7b293c4]
- Updated dependencies [3fb74b6]
- Updated dependencies [86fb645]
- Updated dependencies [c16040d]
- Updated dependencies [1617b7f]
- Updated dependencies [b399cb8]
- Updated dependencies [a9782b3]
- Updated dependencies [a96bf3c]
- Updated dependencies [899782b]
- Updated dependencies [2587485]
- Updated dependencies [60d8522]
- Updated dependencies [8196881]
- Updated dependencies [8d208a4]
- Updated dependencies [5493b88]
- Updated dependencies [663b7c0]
- Updated dependencies [c708de6]
- Updated dependencies [50df124]
- Updated dependencies [3cb8553]
- Updated dependencies [70943dd]
- Updated dependencies [92b7bbd]
- Updated dependencies [2081a5e]
- Updated dependencies [892eb66]
- Updated dependencies [2cba2eb]
- Updated dependencies [4a49ad7]
- Updated dependencies [bf03ebb]
- Updated dependencies [2c3574c]
- Updated dependencies [581d294]
- Updated dependencies [1335c6b]
- Updated dependencies [bdb19ca]
- Updated dependencies [5e1b9b0]
- Updated dependencies [d8c611d]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [2ac698b]
- Updated dependencies [62b3ec3]
- Updated dependencies [d0df873]
- Updated dependencies [462b4f9]
- Updated dependencies [9a0c622]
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
- Updated dependencies [4df6292]
- Updated dependencies [f125ce4]
- Updated dependencies [b16ee8b]
- Updated dependencies [86d0a8c]
- Updated dependencies [d089dac]
- Updated dependencies [3557366]
- Updated dependencies [29c70ca]
- Updated dependencies [b5e7ba5]
- Updated dependencies [38a278b]
- Updated dependencies [5f7d554]
- Updated dependencies [6a940d1]
- Updated dependencies [bb82da1]
- Updated dependencies [85ea12f]
- Updated dependencies [85f7a0d]
- Updated dependencies [344a16d]
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [4138ce8]
- Updated dependencies [3ff32c4]
- Updated dependencies [391216f]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [20f052d]
- Updated dependencies [ac4715a]
- Updated dependencies [9467a1b]
- Updated dependencies [9e6df40]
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
- Updated dependencies [7eb0b19]
- Updated dependencies [8e6ab05]
- Updated dependencies [e756782]
- Updated dependencies [8209a2f]
- Updated dependencies [aee9c47]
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
- Updated dependencies [4b06a54]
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
- Updated dependencies [59775a0]
- Updated dependencies [744211f]
- Updated dependencies [87956dc]
- Updated dependencies [3482f3d]
- Updated dependencies [a6a369e]
- Updated dependencies [601832b]
- Updated dependencies [5c4e752]
- Updated dependencies [85ea224]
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
- Updated dependencies [5afe7d7]
- Updated dependencies [6f35b74]
- Updated dependencies [99a6a78]
- Updated dependencies [1a8ba3f]
- Updated dependencies [1a8ba3f]
- Updated dependencies [3ac22c9]
- Updated dependencies [ceef714]
- Updated dependencies [54c2496]
- Updated dependencies [b388cfe]
- Updated dependencies [04b1402]
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [e2772b4]
- Updated dependencies [cfd237f]
- Updated dependencies [ac9c2f0]
  - @objectstack/platform-objects@18.3.0
  - @objectstack/spec@18.3.0
  - @objectstack/objectql@18.3.0
  - @objectstack/core@18.3.0
  - @objectstack/metadata-core@18.3.0
  - @objectstack/types@18.3.0

## 18.2.0

### Patch Changes

- 65145d3: refactor(core)!: `resolveLocalizationContext` takes the organization as `organizationId`; the `tenantId` key is retired
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-export-retired @objectstack/core#ResolveLocalizationInput.tenantId) the retired member is a key of a published runtime TypeScript input with no Zod schema, no spec declaration and no stored shape; the compiler reports it at every object-literal call that still spells it, and nothing exists for `objectstack migrate meta` to rewrite -->
  
  **BREAKING** for a TypeScript caller of `resolveLocalizationContext` from `@objectstack/core`. The key that names the organization to localize for is renamed. There is no alias and no deprecation window.
  
  `ResolveLocalizationInput.tenantId` always meant the **organization** id: the settings service stores and reads `localization` under the organization (ADR-0131 D8), and the direct `sys_setting` fallback reads that organization's rows. The name did not say so, and an environment id passed there type-checked. It matched no organization's settings, so every non-UTC organization silently resolved its timezone as `UTC`, and the date boundaries cut from it moved with it. The key is now `organizationId`, and the resolver reads no other spelling at run time.
  
  - FROM `ResolveLocalizationInput.tenantId` TO `ResolveLocalizationInput.organizationId`: pass the caller's organization id under the new key, `resolveLocalizationContext({ ql, settings, organizationId, userId })`. Never pass an environment id.
  
  **Who moves.** A caller that builds the input as an object literal with `tenantId` gets a compile error (excess property) and makes the one-key fix above. A caller that builds it some other way, such as spreading an object that holds `tenantId` or passing a variable typed wider than the input, does not get that error: its `tenantId` is ignored and the resolver localizes as for a caller with no organization, so grep for `tenantId` beside `resolveLocalizationContext`. In this repository the four callers (`@objectstack/core`'s request execution context, `@objectstack/mcp`, `@objectstack/plugin-audit` and `@objectstack/plugin-hono-server`) are migrated here and behave as before.
  
  **Not moved.** The settings service's own scope argument, `{ tenantId, userId }` on `get` / `getMany`, keeps its spelling. It is a separate surface with its own callers. The resolver passes the organization id there as before.
- ef1fc78: fix(plugin-audit): an activity entry for an update that moves no `trackHistory` field names the fields that changed
  
  Clause-②: no
  Metadata-protocol: none
  
  The record Discussion feed wrote `Updated <object> "<label>"` for every update that fired no milestone and changed no `trackHistory` field, so a record a roll-up, flow or seed updates repeatedly showed a run of identical entries with nothing to tell them apart. That entry now names the changed fields by label, in declaration order: `Updated Campaign "CPG-0001": Number Sent, Responses, and Leads`. Values are still rendered only for `trackHistory` fields; an untracked field's value never reaches the text.
  
  At most five fields are named and the rest counted (`…, and 3 more`), and fewer are named when the text would exceed the `maxLength` declared on `sys_activity.summary`. Each named or counted field is recorded as a source of the summary, so a reader not served one of those fields is served the entry without its summary, as for a tracked-change entry. Two message keys are added to the plugin's en, zh-CN, ja-JP and es-ES bundles, `messages.activityUpdatedFields` and `messages.activityMoreFields`. A locale bundle that defines `messages.activityUpdated` but not `messages.activityUpdatedFields` keeps its field-less sentence.
- 8061f33: chore(packages): publishing metadata — per-format types in `exports`, declared `sideEffects`, and a README for the 18 published packages without one
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a fresh `origin/main` build of all 73 published packages outside `ui/`, each staged as `npm pack` would ship it, with publint 0.3.25 and @arethetypeswrong/cli 0.18.5. Before: 73 of 73 packages carried at least one publint message and 48 carried an attw problem. After: 3 packages carry a publint message and 16 carry an attw problem, each remaining class needing a change this one deliberately does not make — an export-map shape change, or a dual-build fix in `@objectstack/core`.
  
  - **Types per module format.** On 38 manifests one `types` entry served both formats, so a TypeScript consumer importing the ESM build was handed the CJS declarations — every one of attw's 38 `FalseCJS`. Each `{types, import, require}` entry becomes `{import: {types, default}, require: {types, default}}` pointing at the declaration file the same tsup run already emits for that format. No subpath is added or removed, and no JavaScript target moves. `@objectstack/core` keeps its single `types` entry: its `.d.ts` and `.d.cts` declare the same classes with private members, so serving them per format gives a consumer that reaches `core` through both resolution modes two incompatible `ObjectKernel` types, which is `@objectstack/plugin-dev`'s declaration build (it awaits `import('@objectstack/objectql')` inside a CommonJS build). Its `FalseESM` therefore stays, measured and unfixed here.
  - **`sideEffects` on the 72 manifests that declared none**, read per package rather than set in bulk: `@objectstack/service-cluster-redis` registers its `redis` cluster driver at module load and `create-objectstack`'s bin reaches its program through a bare import, so both declare their entry files side-effectful; everything else is `false`.
  - **`publishConfig: { access: 'public' }`** on the 17 that had none, the value the other 56 already declare.
  - **`type`** on the 39 that shipped `.js` without declaring a format — every `.js` under their `dist/` was read first and is CommonJS, which is what the absent field already meant — **`engines.node >= 22.0.0`** on the 22 that had no `engines`, and **`repository.url`** as the full `git+https://` git URL on 71.
  - **A README for 18 published packages that had none**: one paragraph, the first import a reader writes, and a link to the package's docs page. They are the pages npm renders, and for these 18 npm rendered nothing.
- 1a298dd: fix(plugin-audit): a member removes their own comment reaction through an own-row unreact door, with no object delete grant
  
  A member whose grants are the every-member ones could add a comment reaction and never take it back. The console removes a reaction through the generic data door's `DELETE /api/v1/data/sys_comment_reaction/:id`, which needs an object-level `delete` grant, and no every-member set may carry one: ADR-0090 D5 keeps `delete` off the `everyone` anchor (`security-anchor-high-privilege`), and `member_default` carries none. Measured as a plain member: add a reaction → `201`, delete it → `403`.
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `AuditPlugin` now mounts `DELETE /api/v1/comments/reactions/:id` on the kernel's HTTP server. It removes the caller's own `sys_comment_reaction` row and nothing else:
  
  - The row is read as the caller, so every read gate decides. A reaction on a comment the caller cannot read answers `404 RECORD_NOT_FOUND`, the same answer as an id that names no row, so the door says nothing about a reaction the caller cannot see.
  - The row's reactor (`created_by`, the column the platform's own-record floor reads) must be the caller. Anyone else's reaction is refused with `403 PERMISSION_DENIED` and stays.
  - Only then is the row removed, under a system context attributed to the caller and kept in the caller's organization. Success answers `200` with `{ success: true, data: { id, deleted: true } }`.
  - Before any of that the door answers what every door answers: `401 UNAUTHENTICATED` for a request that names nobody, a held sign-in's own `403`, the permission store's `503` when it cannot be read, and `400 VALIDATION_ERROR` for any query parameter.
  
  The grant model does not move. The generic data-door delete answers exactly what it answered before (`403` for a member with no delete grant), no permission set gains `delete`, and `member_default` and the `security-anchor-high-privilege` rule are unchanged. The console's reaction chip moves to the new route in a separate change; until then the route is reachable but nothing in the console calls it.
- c496886: fix(plugin-audit): an activity summary reads in the reader's language, not the language of the write
  
  Clause-②: no (no exported type, schema field or spec key changes; the code rides in the existing `sys_activity.metadata` JSON, and `summary` keeps its type and meaning)
  Metadata-protocol: none
  
  The CRUD mirror now stores two things for each summary: `summary` holds the English sentence, as the fallback text for any reader, search and export, and `metadata.summary_message` holds the message key plus its params (object, record label, field names, from/to values with option values). A new `sys_activity` read middleware composes the summary again in the caller's negotiated locale (from `Accept-Language`, else the workspace locale) with the object, field and option labels of that reader's language pack. A locale with no template, or a code this version cannot compose, keeps the stored sentence. The field redaction still judges the composed text, and the code is served only to system callers.
  
  The write no longer asks for a locale for the summary, so a workspace set to Chinese stores the English sentence: full-text search over `summary` matches the English words. `getLocale` / the localization settings still pick the language of @mention notification titles.
  
  Rows written before this change carry no code: they keep the sentence they were written with, for every reader. There is no migration or backfill, and no row is dropped.
- Updated dependencies [733b3c8]
- Updated dependencies [48e84a9]
- Updated dependencies [384bb7b]
- Updated dependencies [fc4ac58]
- Updated dependencies [fc4ac58]
- Updated dependencies [a0fac02]
- Updated dependencies [a0fac02]
- Updated dependencies [ab0bc89]
- Updated dependencies [42d9fe8]
- Updated dependencies [2af790f]
- Updated dependencies [cc10e74]
- Updated dependencies [8654435]
- Updated dependencies [65145d3]
- Updated dependencies [888d686]
- Updated dependencies [f6ba134]
- Updated dependencies [b77bb37]
- Updated dependencies [f1ddace]
- Updated dependencies [9993165]
- Updated dependencies [557973d]
- Updated dependencies [49653f9]
- Updated dependencies [6021b5e]
- Updated dependencies [6444288]
- Updated dependencies [7cd2ebf]
- Updated dependencies [4bcc4df]
- Updated dependencies [e44a1ff]
- Updated dependencies [47af3dd]
- Updated dependencies [073f08b]
- Updated dependencies [6a6ebff]
- Updated dependencies [07586f5]
- Updated dependencies [5874d25]
- Updated dependencies [fa44dd2]
- Updated dependencies [0c81694]
- Updated dependencies [4034f47]
- Updated dependencies [52f3f51]
- Updated dependencies [d727348]
- Updated dependencies [a4eae06]
- Updated dependencies [5e113b3]
- Updated dependencies [493a6c4]
- Updated dependencies [d65cbb6]
- Updated dependencies [f00e8d5]
- Updated dependencies [d1663ba]
- Updated dependencies [2163e80]
- Updated dependencies [b00fc55]
- Updated dependencies [dd5e355]
- Updated dependencies [e2a4b6a]
- Updated dependencies [be78977]
- Updated dependencies [3446d43]
- Updated dependencies [436d284]
- Updated dependencies [dc71845]
- Updated dependencies [6d9d3ef]
- Updated dependencies [be531f6]
- Updated dependencies [f0b33ee]
- Updated dependencies [7a04ba2]
- Updated dependencies [9ca36b1]
- Updated dependencies [39a78b1]
- Updated dependencies [c8cb510]
- Updated dependencies [db5fca7]
- Updated dependencies [9494dd8]
- Updated dependencies [1af2cea]
- Updated dependencies [8061f33]
- Updated dependencies [617f27e]
- Updated dependencies [b029c90]
- Updated dependencies [495fa07]
- Updated dependencies [876aa27]
- Updated dependencies [40f5c6e]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [4548ba3]
- Updated dependencies [6a2866a]
- Updated dependencies [3a2d38c]
- Updated dependencies [1f40201]
- Updated dependencies [17f8217]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/core@18.2.0
  - @objectstack/objectql@18.2.0
  - @objectstack/types@18.2.0
  - @objectstack/spec@18.2.0
  - @objectstack/platform-objects@18.2.0
  - @objectstack/metadata-core@18.2.0

## 18.1.0

### Minor Changes

- 3d8960c: feat(cli,plugin-audit): `os migrate audit-mail-bodies` also masks the mail bodies in the audit copies already moved to the `archive` datasource
  
  Clause-②: yes (widening)
  
  **Re-run `os migrate audit-mail-bodies --apply` on a deployment with an archive datasource.** The 18.0.0 command masked the hot audit tables only.
  
  - **What was left in clear.** `sys_audit_log` declares `lifecycle.archive: { after: '90d', to: 'archive', keep: '7y' }`. Past the hot window, the lifecycle Archiver copies its rows to the datasource named `archive` as they are, then deletes them hot. A `sys_email` / `sys_identity_email` copy archived before the audit writer masked the mail body still holds `body_text` / `body_html` in clear there, password-reset, verification, magic-link and invitation links included, for as long as the archive keeps it. The engine never routes `sys_audit_log` to the archive, so the hot run could not reach those rows.
  - **What changed.** After the hot run, the command reads the archive target each copy table declares (`sys_audit_log` only; `sys_activity` declares none) and runs the same mask, in the same dry-run or `--apply` mode, through that datasource's driver. Each archived row keeps every other column, `updated_at` included. The run is idempotent and its report is counts only. A hot copy masked first is archived masked, so one run covers both the copies already archived and the ones still to be.
  - **Which archives it reaches.** The command now connects the managed datasources the stack config declares, through the same connect service `os serve` uses. An archive datasource is declared with `autoConnect: true`, since nothing routes objects to it. It is NOT examined, and the run reports `not-connected` and exits `1` rather than reporting a clean archive, in two cases. In the first, the archive is declared but this boot did not connect it; the entry carries the connect status and reason. In the second, the archive is a runtime datasource created in Setup → Datasources, which `os serve` connects and this command does not; declare it in the config's `datasources` and re-run.
  - **What `none` means.** No datasource of that name is declared and connected on this boot, none was attempted, and no active runtime datasource row names one. That is all it checks. An archive a host registers in code outside the stack config is not reached and reads `none`. To mask it, declare it in the stack config's `datasources` with `autoConnect: true`.
  - **The command's boot can now fail on a declared datasource.** A bound, mapped or boot-critical declared datasource that cannot connect now fails the command's boot with exit `1`, as it fails `os serve`'s. `OS_ALLOW_DRIVER_CONNECT_FAILURE` is the same escape.
  - **Run it with the server stopped**, or re-run it once and read 0 to mask in both halves. A live server's Archiver can move a row between the hot run and the archive run.
  - **New in the `--json` document:** an `archive` array, one entry per declared target: `{ datasource, objects, status, report?, connection? }`, with `status` one of `examined`, `none`, `not-connected` or `unknown`. The `report` key and its shape are unchanged.
  - **New exports from `@objectstack/plugin-audit`:** `migrateArchivedMailLogBodyCopies(driver, logger, options)`, the runner over a datasource's driver, and an `objects` option on both runners, which limits a run to the named copy tables. Types `MailLogBodyArchiveDriver`, `MailLogBodyCopyObject` and `MailLogBodyMigrationOptions`.

### Patch Changes

- e5b3de0: **Shipped in 18.0.0**, whose CHANGELOG missed this entry; listed here one release late.
  
  fix(plugin-audit): an @mention notification reaches only mentioned users who can read the comment's record
  
  Clause-②: no (narrows who a notification reaches; no key, route or payload shape is added)
  
  - **Recipients are judged by read access to the record.** The `sys_comment` mention writer now resolves each `mentions` entry to a user and asks, in that user's own envelope, whether they can read the record named by the comment's `thread_id`. The envelope comes from the resolver every request uses (`resolveUserAuthzGrants`). The user's organization claim is vetted under the tenancy posture in force (`vetOrganizationClaim`). The read goes through the evaluator every parent-derived read gate uses (`resolveReadableParentIds`). So the tenant wall, sharing, RLS and object permissions decide, as they do when that user opens the deep link. A user who cannot read the record gets no notification, and a `warn` line records their id and the reason (never the comment text).
  - **Email entries resolve to a user first.** An email-shaped mention is looked up to its user and then checked like an id. An email that matches no user notifies nobody. Entries that expand an audience (`role:`, `team:`, `owner_of:`) name no single person and are no longer mentions.
  - **Fail closed.** A comment whose thread names no record, a record that cannot be found, and a grant resolution that fails all withhold the notification. `installAuditWriters` takes the gate as `admitMentionRecipients`, and `AuditPlugin` wires it. A host that calls `installAuditWriters` without one emits no mention notifications and is told so once at `warn`.
- 0f1eeee: fix(plugin-audit,service-storage): a delegated (on-behalf-of) caller reads the parent-record gates through the ReadableIds leaf, no longer through the bounded 2000-row probe (ADR-0139 D5.1, as amended)
  
  Clause-②: no
  Metadata-protocol: none
  
  The activity, ledger and comment-thread read gates (`@objectstack/plugin-audit`) and the attachment read gate (`@objectstack/service-storage`) routed every read by a delegated caller to the whole-read probe: a SYSTEM pre-scan of at most 2000 rows, then one caller-scoped read per parent object. Past 2000 candidate rows, a delegated caller was served a truncated list (fail-closed, never a leak) with a matching `total`.
  
  Since the engine composes a `ReadableIds` leaf for a delegated caller from the delegator intersection (ADR-0090 D10, #25009), the gates now write such a caller the same leaves as any caller. It is served every row its delegator intersection admits, with a true `total`. This is the same set the probe's own readability answer admits, without the window. ADR-0139 D5's two remaining classes are unchanged: a parent narrowed by an object-scoped read middleware, and a parent bound to another datasource. Both still take the bounded probe, read with the caller's delegated context. The gates no longer read the delegation link themselves, and the `delegated-caller` value is gone from the gates' internal whole-read probe reasons. Neither is exported.
- Updated dependencies [448374d]
- Updated dependencies [94842ba]
- Updated dependencies [7cacad5]
- Updated dependencies [df8bb40]
- Updated dependencies [0091d84]
- Updated dependencies [d5d8146]
- Updated dependencies [5e9b100]
- Updated dependencies [7532ea3]
- Updated dependencies [fde7456]
- Updated dependencies [b42c621]
- Updated dependencies [de9cd1f]
- Updated dependencies [7035682]
- Updated dependencies [d606fc1]
- Updated dependencies [a8b44d4]
- Updated dependencies [78ab647]
- Updated dependencies [73a2b52]
- Updated dependencies [5872450]
- Updated dependencies [9ea5afe]
- Updated dependencies [72518d2]
- Updated dependencies [925fd07]
- Updated dependencies [e7befa7]
- Updated dependencies [55d7aab]
- Updated dependencies [5050442]
- Updated dependencies [2b1382a]
- Updated dependencies [644e4b2]
- Updated dependencies [0715fac]
- Updated dependencies [60b42cd]
- Updated dependencies [b9a79ef]
- Updated dependencies [63085c3]
- Updated dependencies [0b8bce4]
- Updated dependencies [5d2c5a1]
- Updated dependencies [066dabc]
- Updated dependencies [4b8f597]
- Updated dependencies [688052e]
- Updated dependencies [6b656bf]
- Updated dependencies [2069b81]
- Updated dependencies [157ebd0]
- Updated dependencies [1862d8d]
- Updated dependencies [30d21f6]
- Updated dependencies [eddffc3]
- Updated dependencies [69712d5]
- Updated dependencies [dfe60e3]
- Updated dependencies [e939357]
- Updated dependencies [045858f]
- Updated dependencies [baedcec]
- Updated dependencies [03c12a5]
- Updated dependencies [f8c5fb3]
- Updated dependencies [d96f618]
- Updated dependencies [386f60f]
- Updated dependencies [28c9a2c]
- Updated dependencies [2354058]
- Updated dependencies [ba244f1]
- Updated dependencies [edcc8ce]
- Updated dependencies [9340181]
- Updated dependencies [fccbd9d]
- Updated dependencies [c8f4c43]
- Updated dependencies [db9c02a]
- Updated dependencies [02ad31a]
- Updated dependencies [03966ce]
- Updated dependencies [e3aa111]
- Updated dependencies [863c580]
- Updated dependencies [7f5b19d]
- Updated dependencies [504d8b3]
- Updated dependencies [14e7239]
- Updated dependencies [fe0ec2b]
- Updated dependencies [dfab597]
- Updated dependencies [9127f23]
- Updated dependencies [3a440b0]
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
- Updated dependencies [d196748]
- Updated dependencies [5f30f00]
- Updated dependencies [7db1697]
- Updated dependencies [f5b6b3f]
- Updated dependencies [c109bfc]
- Updated dependencies [f4112a7]
- Updated dependencies [f4112a7]
- Updated dependencies [db1c7cc]
- Updated dependencies [303aef0]
- Updated dependencies [b3034ee]
- Updated dependencies [d12e650]
- Updated dependencies [830a63a]
- Updated dependencies [1000cc7]
- Updated dependencies [ee63b47]
- Updated dependencies [bdf762c]
- Updated dependencies [27b3f1f]
- Updated dependencies [3306cad]
- Updated dependencies [c898bd8]
- Updated dependencies [97aa34e]
- Updated dependencies [832a84e]
- Updated dependencies [7c68b10]
- Updated dependencies [915e940]
- Updated dependencies [025f6de]
- Updated dependencies [9f39094]
- Updated dependencies [f7d7403]
  - @objectstack/spec@18.1.0
  - @objectstack/core@18.1.0
  - @objectstack/objectql@18.1.0
  - @objectstack/metadata-core@18.1.0
  - @objectstack/platform-objects@18.1.0
  - @objectstack/types@18.1.0

## 18.0.0

### Minor Changes

- d11fa8c: feat(platform-objects)!: the platform identity objects declare their default row scope (#24341)
  
  Clause-②: no (narrowing)
  
  Twenty-three platform objects now declare `defaultRowScope`, each with the row policy the shipped permission sets of `@objectstack/plugin-security` carried for it, moved verbatim: the seven SCIM projections (`sys_scim_user`, `sys_scim_subject`, `sys_scim_projection_grant`, `sys_scim_identity_tombstone`, `sys_scim_group`, `sys_scim_group_member`, `sys_scim_connection_binding`), `sys_verification` and `sys_jwks`, `sys_organization`, `sys_user`, `sys_session`, `sys_account`, `sys_team_member`, `sys_two_factor`, `sys_user_preference`, `sys_api_key`, `sys_device_code`, `sys_oauth_access_token`, `sys_oauth_refresh_token`, `sys_oauth_consent`, `sys_oauth_application` (`@objectstack/platform-objects`) and `sys_audit_log` (`@objectstack/plugin-audit`, which owns the ledger). `sys_user` is the one merge: the key holds one policy, so its two shipped policies are joined into `id == current_user.id || id in current_user.org_user_ids`, a `select` policy. The platform-global objects (`sys_metadata*`, `sys_job*`, `sys_migration*`, `sys_platform_setting`, `sys_presence`, `sys_flow_dispatch`) declare none.
  
  The security plugin's row-policy collection applies an object's declared default when the permission sets the caller holds carry no row policy for that object and operation. On each object and operation the shipped sets either still carry the same policy or, where they no longer carry a copy (the `@objectstack/plugin-security` entry names the thirteen), collect the object's identical default, so a holder of them reads exactly what it read before.
  
  **BREAKING — what moves for consumers.** This narrows what a principal reads on these objects when its sets carry no row policy for them, shipped as `minor` under the launch-window convention for accept-set narrowings.
  
  - FROM: a principal holding no platform baseline (a deployment that sets the security plugin's `fallbackPermissionSet: null`) whose sets grant read on an identity object and carry no row policy for it read every row of that object.
  - TO: it reads the object's declared default: its own rows (`user_id == current_user.id`); on `sys_user`, its own row plus the members of the organisation it acts in; on `sys_organization`, its own organisation; no row on `sys_verification`, `sys_jwks`, `sys_scim_group`, `sys_scim_group_member` and `sys_scim_connection_binding`; on `sys_audit_log`, its organisation's entries where organisation scoping is on (the platform's tenant policies, this one included, are stripped where it is off).
  - Fix: to give such a principal more rows, give one of its permission sets a `rowLevelSecurity` policy for the object. A policy a held set carries is used as authored, and the default is not added to it.
  
  **Unchanged.**
  
  - A deployment with the platform baseline (`member_default`, the default) serves every human exactly what it served before, on every one of the 23 objects and every operation: each human holds the baseline, and on each object and operation the baseline either carries a policy or collects the object's identical default. Measured on a booted composition with a member, a viewer, an organisation admin, a user in no organisation and the platform administrator, before and after the declarations.
  - An MCP agent acting for a user reads the same rows, and gets the same explain output, as before. Its ceiling set carries no row policy, and the security plugin does not collect an object's declared default on a delegated principal's own side of the intersection (see the `@objectstack/plugin-security` entry), so the agent's rows stay bounded by its delegator's side alone. Measured on a booted composition, before and after the declarations, for the agents of a member, a viewer, an organisation admin and the platform administrator; the platform administrator's agent still reads every row.
  - The platform administrator's superuser bypass is decided before any row policy is collected.
  - No export, option or stored shape moves.
  
  <!-- adr-0087: not-required (no-migration-prescription) declarations of a row scope on platform objects, each the policy the shipped permission sets already carry: no authorable key, spelling, export or stored shape moves, and no stored row is read, rewritten or converted. What narrows is the rows a principal with no baseline and no row policy of its own reads, and the repair is a deployer's choice of a `rowLevelSecurity` policy, which no ledger entry can derive. The other categories are closed on facts: both packages publish (not unpublished); no ADR-0087 id covers row scopes (not already-registered); and the change is a runtime row scope, not an interface, a type or an export (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
- 7c7741d: The `sys_attachment` parent gate and the `sys_comment` moderation gate give the answer a by-id update of the parent record gets
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling or stored shape is removed, renamed or re-shaped, and no stored row is read, rewritten, converted or dropped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is a runtime accept set: the attachment parent gate and the comment moderation gate admit only where a by-id update of the parent record would be admitted. The remedy for a refused caller is an access decision on the parent record, not a rewrite. The exported port types AttachmentSecurityLike and CommentSecurityLike gain one optional member, which no caller has to supply. The other categories are closed on facts: both bumped packages publish (not unpublished); no ADR-0087 id covers these paths and this diff adds none (not registered, not already-registered); the port types stay concretely typed (not type-surface-only). -->
  
  - Every limb that asks whether the caller may edit the parent record (attaching a file, editing or removing another user's attachment or comment, moving an attachment to another record, and `assertMayAttach`) now admits only where a by-id update of that parent admits. After record sharing and the master-detail check, the gate asks the security service's judgement of that update: its record-grained `explain` verdict for `update` on the parent, `allowed` and `record.visible` both.
  - The step only adds refusals, with each limb's existing envelope (`ATTACHMENT_PARENT_ACCESS`, `ATTACHMENT_DELETE_DENIED`, `RECORD_NOT_ACCESSIBLE`, or the not-visible `PERMISSION_DENIED` for a caller who cannot read the parent). A store fault keeps its own status, and an attach naming a parent object the registry does not hold answers what a by-id update of it answers (`404 OBJECT_NOT_FOUND`).
  - Posting a comment is unchanged: it stays a read rule on the parent.
- d117382: fix(platform-objects,plugin-audit,plugin-approvals)!: mail bodies are read only with `manage_platform_settings`, and the audit mirrors never copy them in clear
  
  Clause-②: yes (narrowing). A principal without `manage_platform_settings` (an organization administrator, a member) loses read access to the body of every mail-log row.
  
  <!-- adr-0087: not-required (no-migration-prescription) A read-access narrowing on two existing fields (sys_email.body_text and body_html, and the same columns of sys_identity_email), plus a masked value in the audit copies and one object's free-text search set. No spec key, enum value, export, option, config field, response field or stored shape is removed, renamed or re-shaped, so there is no tombstone and nothing for `objectstack migrate meta` to rewrite. The three packages publish (not unpublished); no ADR-0087 id covers this behaviour and this diff adds none (not registered / already-registered); and the change is a behaviour change, not only an interface or type change (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING** (a read narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  An 18.0 install wrote its identity mail (password reset, account invitation, verification, magic link, email-change notice) into `sys_email`, stamped with the organization. Those bodies carry reset and sign-in links. `sys_email` had no read gate of its own, so an organization administrator could read them through the data API, global search, and the `sys_activity` / `sys_audit_log` mirrors. New identity mail goes to `sys_identity_email`, but its mirror rows still held the body in clear.
  
  - **Before:** any reader of `sys_email` rows was served `body_text` and `body_html`, could filter and search on them, and found them in the activity and audit copies of the row. The audit writers copied both logs' bodies verbatim.
  - **Now:** `body_text` and `body_html` on `sys_email` and `sys_identity_email` declare `requiredPermissions: ['manage_platform_settings']`. A reader without the capability still gets the row: envelope, subject, delivery state and linkage. The body keys are left out. A filter on a body is refused (403). Global search does not match on a body. The activity and audit mirrors serve the reader no body. Their unpinned value-column queries are refused to such a reader, as for any reader withheld a field. The audit writers store `••••••••` for a non-empty body in every copy of a mail-log row (create, update and delete snapshots, and the activity row), as they do for a credential field. `sys_approval_request` free-text search no longer scans `payload_json`, so a reader withheld any field keeps working list and global search instead of a 403. A structured filter on the snapshot is unchanged.
  - **Unchanged:** the platform administrator reads every body. The mail pipeline (send, queue worker, outbox sweep, reclaim) reads as the system and is not narrowed. Rows and mirror copies written before this release keep what they stored; the mirrors still serve those copies only to a reader served the body.
  - **Why the whole column:** no column tells an 18.0 identity row apart from tenant mail. A magic link carries no `related_object`, and the log has no template column. So the gate covers every row's body, the organization's own mail included.
  
  Remedy: a user who must read mail bodies (for example, to debug a notification template) needs a permission set that grants `manage_platform_settings`. An organization administrator still sees that each message was sent, to whom and with what result.
- 1f949da: feat(service-storage, plugin-audit): the attachment and comment gates judge "may edit the parent record" by the parent's own by-id update alone
  
  Clause-②: yes (widening)
  
  A caller who can update the parent record by id can also attach files to it and moderate its comments; a caller who cannot, still cannot. The gates only stop refusing what the CRUD path already admits.
  
  - **What widens.** The `sys_attachment` parent gate (`@objectstack/service-storage`: attaching, detaching or editing another user's attachment, re-pointing one, and `assertMayAttach`) and the `sys_comment` moderation gate (`@objectstack/plugin-audit`: editing or removing another person's comment) now ask one question about the parent record: the security service's record-grained judgement of a by-id `update` of it (`security.explain` for `update` on the parent, admitting only `allowed === true` and `record.visible === true`). They no longer ask record sharing at owner-only depth first, nor the master-detail check: both are part of that judgement already. So a caller whose write depth on the parent object is `unit`, `unit_and_below` or `org` may now attach and moderate wherever that depth lets them update the parent, and so may a caller an app-authored row-level update policy admits.
  - **What does not move.** A caller the parent's by-id update refuses is refused, with the same codes as before (`ATTACHMENT_PARENT_ACCESS`, `ATTACHMENT_DELETE_DENIED`, `RECORD_NOT_ACCESSIBLE`, all 403), and a caller who cannot read the parent still gets the not-visible refusal. A `controlled_by_parent` parent is still judged through its master. Uploaders keep their own attachments and authors their own comments. Posting a comment stays a read rule on the parent. A store fault keeps its own status.
  - **Kernels that judge no by-id update.** Where the security service serves no `explain` (or there is none), both gates keep exactly the composition they had: record sharing's tri-state edit verdict at owner-only depth, then the master-detail check. With no sharing service, a caller-scoped read of the parent is still asked first.
  - **`@objectstack/spec`.** The `ISharingService` contract prose ("Write DEPTH is an input the CALLER supplies") now records that the parent-record gates ask the security service's by-id update judgement instead of this service, and why they never resolve the parent's depth themselves. No type, member or export changes.
- 7e7e605: feat(cli,plugin-audit): `os migrate audit-mail-bodies` masks the mail bodies that audit and activity copies written before the mail-body mask still hold in clear
  
  **Run `os migrate audit-mail-bodies --apply` once after upgrading.** Since the mail-body read gate, the audit writer masks `body_text` and `body_html` whenever it copies a `sys_email` or `sys_identity_email` row into `sys_audit_log` (`new_value`, `old_value`) or `sys_activity` (both halves of `metadata`). Copies written before that still hold the body in clear at rest: password-reset, verification, magic-link and invitation links included. Today they are served only to a reader who is also served the body field, so this is no open door; it is a credential copy at rest, and it is what any later relaxation of the mail-body gate would re-open.
  
  Clause-②: yes
  
  - **The command.** `os migrate audit-mail-bodies` masks those copies with the writer's own mask: a set body becomes `••••••••`, an empty one stays empty, and a copy that never carried the column gains none. It is a dry run by default (counts, writes no row), `--apply` writes, and its flags are `os migrate audit-metadata-bodies`'s, one for one (`--database-url`, `--apply`, `--yes`, `--force`, `--json`). The report is counts only, per table, and never prints a value.
  - **What changes in a row.** Only the body keys of the copy. Every other key of the copy and every other column of the row stay byte-identical, the row's `updated_at` included (the rewrite writes under `preserveAudit` with the stored stamp).
  - **Idempotent.** A masked body is the mask, so a second run masks nothing; re-running finishes an interrupted run. A failed read or write exits `1`.
  - **No selector, no ordering.** Every copy of both mail logs is masked, as the writer masks new ones, so the command needs no rule telling identity mail apart from tenant mail. It gives the same result before or after `os migrate organization-ownership`: that ceremony re-points moved mail's activity copies to `sys_identity_email`, which is masked the same, and leaves `sys_audit_log` as written.
  - **Who sees a difference.** A platform administrator (the one reader the body field is served to) no longer reads a pre-upgrade mail body in the audit trail or the activity feed. The mail log row itself keeps its body, behind its field gate.
  
  `@objectstack/plugin-audit` exports the rewrite, `migrateMailLogBodyCopies` (with `MAIL_LOG_BODY_COPY_OBJECTS`, `MAIL_LOG_BODY_MIGRATION_PAGE_SIZE` and its engine and report types), its two pure planners `planMailLogBodyAuditRowPatch` and `planMailLogBodyActivityRowPatch`, and `maskMailLogBodyCopy`, the one mask the audit writer and the rewrite both apply.
- 3465ad4: fix(plugin-audit,plugin-auth): a refused sign-in and an account lockout each write a `sys_audit_log` row, as a successful sign-in already does
  
  Clause-②: no
  
  - **Two new ledger actions, each with its writer.** `sys_audit_log.action` gains `login_failed` and `account_locked`. A refused `/sign-in/email` that names an existing account writes one `login_failed` row. The refused sign-in that stamps the account lockout (`lockoutThreshold`, ADR-0069 D2) also writes one `account_locked` row. A sign-in refused while the account is locked writes `login_failed` with the reason `ACCOUNT_LOCKED`. A successful sign-in still writes `login`, unchanged.
  - **What each row records.** `user_id` is the account the sign-in named, and the row names `sys_user` and that account's id as its target. The outcome is the action, plus the refusal's machine code in `metadata` (`INVALID_EMAIL_OR_PASSWORD`, `ACCOUNT_LOCKED`, …), and the lock's `locked_until` and `threshold` on an `account_locked` row. `created_at` is the time. `ip_address` and `user_agent` are resolved by the rule better-auth applies to a session row, which is where a `login` row's values come from. `actor` is null, because a refused attempt authenticated nobody. A row never carries the attempted credential, and an identifier that resolves to no account writes no row.
  - **Where they show.** Setup → Audit Log's *Auth* preset (the `auth_events` list view) now lists `login`, `logout`, `login_failed` and `account_locked`. Each row is about the account it names, so the ledger's record read gate judges it by that `sys_user` record, as for any row about a user. It carries no `tenant_id`: a refused attempt has no session to take an organization from, so it is a deployment-level row under the ledger's organization scope.
  - **Recorded with or without a lockout.** A refused sign-in writes its row whether or not `lockoutThreshold` is set.
  - **`@objectstack/plugin-audit` types.** `AuthSessionAuditEvent.action` widens to `AuthEventAuditAction` (`'login' | 'logout' | 'login_failed' | 'account_locked'`). `AuthEventAuditAction` and `AuthAccountAuditAction` are new exported types, and `AuthSessionAuditAction` is unchanged.
- 6729e10: feat(plugin-audit,plugin-security)!: the compliance ledger `sys_audit_log` loses its injected organization column; the organization a row is about stays in `tenant_id`, and an organization reader is scoped on it by a platform row policy (ADR-0131 D7)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered sys-audit-log-organization-column-retired -->
  
  **BREAKING**, shipped as `minor` under the repo's convention for breaking changes on this line.
  
  Some ledger rows are about deployment-level actions no organization owns: a change of platform-administrator standing at boot, a change to a global setting, plugin-auth's administrative user writes. An injected organization column made the tenant wall the ledger's anchor, so under a walled posture those rows were hidden from every reader, platform administrators included. ADR-0131 D7 takes the column off: the ledger is governed by object permission, and the organization a row is about is the plain attribution field `tenant_id`, which the tenant-field resolver does not claim.
  
  - **`sys_audit_log`** (`@objectstack/plugin-audit`) declares `systemFields: { tenant: false }`, so the registry injects no `organization_id` and a new table is provisioned without it. `tenant_id` (a lookup to `sys_organization`) is unchanged and is the only organization column. The record mirror, the record-view writer and the sign-in writer stamp it as before and no longer stamp `organization_id`. A write that still names `organization_id` on the ledger is refused `INVALID_FIELD`, and a filter on it `INVALID_FILTER`.
  - **The read scope** (`@objectstack/plugin-security`, the shipped permission sets): a platform row policy, `sys_audit_log_org` (`tenant_id == current_user.organization_id`), in `organization_admin` (and its no-bypass variant), `member_default` and `viewer_readonly`. `organization_admin` also names `sys_audit_log` explicitly, read only and without `viewAllRecords` / `modifyAllRecords`: its wildcard's superuser bypass would otherwise skip the policy on an object with no tenant column. Under an organization wall an organization administrator or viewer reads the rows about its active organization; a platform administrator (`admin_full_access`) reads every row, the rows about no organization included. Under `single` the policy is stripped by provenance (ADR-0105 D3), as every platform tenant policy is.
  - **`config_change` rows** (`@objectstack/service-settings`): a GLOBAL-scope settings change is about no organization, so its ledger row carries no `tenant_id`, whatever organization the writing session had active. Tenant- and user-scope changes keep the writer's organization. The settings writer and plugin-security's platform-admin standing writer no longer probe for or stamp `organization_id`.
  - **Retention** (`@objectstack/objectql`): a tenant-scope `lifecycle.retention_overrides` window on `sys_audit_log` partitions the reaper's and the archiver's passes on `tenant_id`, and the global pass keeps the rows with no `tenant_id`.
  - **`view_all_audit_log`**: its description (`@objectstack/spec/security`) now names the row scope it does not lift; the capability still lifts only the parent-record read gate.
  
  **What moves for consumers.**
  
  - **Authored references.** A filter, list-view column, report grouping, formula or seed key that names `organization_id` on `sys_audit_log` names `tenant_id` instead; the two held the same value on every row a writer wrote.
  - **Who reads what, under a wall.** A platform administrator now also reads the rows about no organization, global settings changes included. An organization administrator reads exactly its active organization's rows. Under the `group` posture an organization reader is scoped to the ACTIVE organization's rows, not the union of its memberships. A permission set an application ships that grants `viewAllRecords` on the ledger (directly or through a wildcard) skips the row policy, as it skips Layer 1 on every object the wall does not cover.
  - **Who reads what, under `single`.** The row policy is stripped under `single` (ADR-0105 D3), as every platform tenant policy is. So a deployment that holds more than one organization under `single` serves every organization's ledger rows to every ledger reader. The remedy is a walled posture.
  - **Existing databases — nothing moves automatically** (ADR-0131 D14). Schema sync is additive: the physical `organization_id` column stays and the boot drift report names it orphaned. The v18 upgrade ceremony confirms its values equal `tenant_id` and drops it (`os migrate apply --allow-destructive`), reporting any row where they differ.
- 3599fef: `AuditPluginOptions` gains `getLocale`, an optional host locale resolver asked before the settings-derived locale, so a multi-organization host can write each organization's activity summaries in its language
  
  Clause-②: yes (widening)
  
  - **The option.** `new AuditPlugin({ getLocale })`, where `getLocale` is `(tenantId?: string, userId?: string) => string | undefined | Promise<string | undefined>`. It picks the language of `sys_activity.summary` and of the @mention notification title the plugin emits, and is called with the write's organization and user (for an @mention title, the mentioned recipient).
  - **Precedence: host first, settings second.** An answer that is a well-formed BCP-47 tag is used, in its canonical form (`zh-cn` → `zh-CN`). `undefined`, `null` or a blank string falls back to the settings-derived `localization.locale` (ADR-0053) the plugin used before this option. So do a malformed answer (`zh_CN`, a non-string) and a throw or rejected promise; each of those two faults is logged once at `warn`, and neither fails the audited write. There is no other locale source.
  - **Without the option, nothing changes.** The settings-derived locale stays the only source, as before.
  - The locale only picks the message catalog, and a summary is rendered once, when its row is written. Rows already written keep their text.
- ce3d0ad: fix(service-storage,plugin-audit)!: the `sys_attachment` and `sys_comment` parent gates judge a `controlled_by_parent` parent through its master, so a member can no longer attach files to, or delete other people's files or comments from, a child record they may not edit
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling or stored shape is removed, renamed or re-shaped, and no stored row is read, rewritten, converted or dropped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is a runtime accept set: the attachment parent gate (attach, the update and delete row rule, the re-point) and the comment moderation gate now refuse a write on a controlled_by_parent parent whose master the caller may not edit. The remedy is an access decision the app owner makes on the master record, not a rewrite. The two exported port types (AttachmentSharingLike, CommentSharingLike) now pick the sharing service's tri-state member instead of its two-state projection; the registered sharing service serves both, and a hand-written double meets the compiler at its own call site. The other categories are closed on facts: both bumped packages publish (not unpublished); no ADR-0087 id covers these paths and this diff adds none (not registered / already-registered); and the port types were concretely typed before, not erased (not type-surface-only). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes. It follows ADR-0055.
  
  **What stops being accepted.**
  
  - A `controlled_by_parent` record takes its access from its MASTER. Record sharing does not enforce on it, so the sharing service's edit verdict abstains on every such record, and both gates used to take that abstention as permission. A member holding the `sys_attachment` create or delete bit, or the `sys_comment` delete bit, could therefore attach files to, and delete other people's files and comments from, every master-detail child record of the organization. That included records whose own `PATCH` refuses the member, and records the member cannot read.
  - Both gates now ask the sharing service's tri-state `checkEdit`. `allow` admits and `deny` refuses, as before. On an abstention they ask the security service's master-detail write check (`ISecurityService.checkControlledByParentWrite`), which is the answer a by-id update of the parent gets. Its `allow` and `not_applicable` admit. Its `deny` refuses, and so does an `unresolvable` outcome: a broken master-detail declaration, a record that does not exist, or an empty master reference. A datasource fault propagates with its `503`.
  - The refusals keep today's envelopes. An attach or a re-point answers `403 ATTACHMENT_PARENT_ACCESS`. A delete of another user's file answers `403 ATTACHMENT_DELETE_DENIED`, and an update of it answers `403 RECORD_NOT_ACCESSIBLE`. A delete or update of another user's comment answers `403 RECORD_NOT_ACCESSIBLE`. A caller who cannot read the parent still gets the not-visible `403 PERMISSION_DENIED`.
  
  **What is unchanged.** An uploader still deletes their own file, and an author still deletes their own comment. Posting a comment still needs only read access to the record. A parent that is not `controlled_by_parent` is judged exactly as before, and a `public_read_write` parent still admits every member. A kernel whose security service does not serve the master-detail write check composes no master check, and there the gates admit on the abstention as before, which is also what the parent's own update gets.
  
  **What changes for you.** A member who was attaching or moderating on a child record through this gap now gets the refusal above. To give them that access, grant them edit access on the MASTER record: ownership of it, an `edit`-level record share, the `modifyAllRecords` bypass on the master object, or an app-authored `update` row-level security policy on the master that admits the row. Then their `PATCH` of the child and their attachment and moderation rights on it agree. The port types `AttachmentSharingLike` and `CommentSharingLike` now pick `checkEdit` rather than `canEdit`. The registered sharing service serves both, so a caller passing it is unaffected. `installAttachmentAccessHooks` and `installCommentAccessHooks` take an optional trailing resolver for the security service (new port types `AttachmentSecurityLike` and `CommentSecurityLike`). The two plugins pass it themselves.
- 29a163f: `sys_comment_reaction`: an emoji reaction to a comment is now the reacting user's own record, one row per comment, emoji and user
  
  Clause-②: yes (widening)
  
  - **The object.** `@objectstack/plugin-audit` registers `sys_comment_reaction` beside `sys_comment`. A row holds `comment_id` (the reacted comment's id), `emoji` (the character sequence, at most 64 characters) and `user_id` (the user who reacted). The data API offers `get`, `list`, `create`, `delete` and `bulk` on it, so `createMany`, `deleteMany` and `/batch` creates and deletes work too. It offers no `update`, so `updateMany` stays refused: a reaction is removed and made again, not edited. Every row of a batch meets the same rules as a single write.
  - **Who may read it.** A reaction is readable exactly when its comment is. Every read of the object (`find`, `findOne`, `count`, `aggregate`, and so the list total) is narrowed to the rows whose comment the caller can read, decided by a read of those comments under the caller's own context. A reaction whose comment was deleted is read by nobody.
  - **Who may write it.** A caller reacts only to a comment it can read; on any other comment, including one that does not exist, the create is refused with `403 RECORD_NOT_ACCESSIBLE`. `user_id` is set from the signed-in user, and a value the client sends is replaced; a session with no user is refused. A member deletes their own reaction, and not another member's, by the platform's own-record rule (`owner_only_deletes`). The author-only edit rule on `sys_comment` is unchanged: reacting no longer writes the comment's row.
  - **One row per reaction.** `(comment_id, emoji, user_id)` is unique within an organization. Two members reacting at once write two rows. The same reaction a second time is refused, and the data API answers `409 UNIQUE_VIOLATION`.
  - **Reading reactions for a feed.** Read the reactions of the comments on screen in one request, `comment_id` `$in` those ids, and group the rows by comment and emoji. Nothing is stored or computed on the comment row.
  - **Granting it.** The object's create, read and delete bits come from a permission set, as `sys_comment`'s do. The `everyone`-bound baseline (`member_default`) grants nothing on it.
  - **`@objectstack/spec`: the platform object registry lists it.** `PLATFORM_OBJECTS_BY_PACKAGE['plugin-audit']` now includes `sys_comment_reaction`, and so do `PLATFORM_PROVIDED_OBJECT_NAMES` and `isPlatformProvidedObjectName`. A stack that references the object is no longer reported as naming an unknown platform object. This is the only change in the package.
  - **`sys_comment.reactions` is unchanged in this release.** The column is still declared and still written by clients that write it. It is retired separately, and `os migrate comment-reactions` converts the reactions stored in it into records.
- 9963322: feat(plugin-audit)!: `sys_comment.reactions` retires; an emoji reaction lives only in `sys_comment_reaction`, and reactions stored in the old column are converted into `sys_comment_reaction` records by `os migrate comment-reactions`
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered sys-comment-reactions-column-retired -->
  
  **BREAKING**, shipped as `minor` under the repo's convention for breaking changes on this line.
  
  **Existing emoji reactions stored in `sys_comment.reactions` survive the upgrade.** They stay in the column, which no screen or API returns, until `os migrate comment-reactions` converts them into `sys_comment_reaction` records, and `os migrate apply --allow-destructive` drops the column only after that conversion is verified (see *Existing databases* below). Reactions now live in `sys_comment_reaction`, one row per comment, emoji and user, the reacting user's own record. Where the entry that introduces `sys_comment_reaction` says the column is unchanged, this entry supersedes it: the column retires.
  
  - **`sys_comment`** (`@objectstack/plugin-audit`) no longer declares `reactions`. Nothing takes its place on the comment row: no stored aggregate, and no block computed on read. Its label leaves the four generated translation bundles.
  - **The data door refuses the field.** A create or an update of a comment that still carries `reactions`, and a list filter on it, answer `400 INVALID_FIELD` naming the field, and nothing is written. The rest of the payload is not applied either. A read of a comment no longer returns `reactions`.
  - **`@objectstack/spec`**: the protocol-18 step of the ADR-0087 migration chain gains the semantic entry `sys-comment-reactions-column-retired`, so `os migrate meta` and the upgrade guide carry the prescription below.
  
  **What moves for consumers.**
  
  | You wrote | Write instead |
  |:---|:---|
  | `sys_comment.reactions` read as a map of emoji to user ids | one read of `sys_comment_reaction` for the comments on screen (`comment_id` `$in` their ids), grouped by comment and emoji |
  | an update of `sys_comment` that rewrites `reactions` to add or remove a user | create the user's own `sys_comment_reaction` row (`comment_id`, `emoji`) to react; delete that row to un-react |
  | `reactions` in a seed row, filter or list-view column on `sys_comment` | delete it |
  
  An application that shows reactions grants `sys_comment_reaction` read, create and delete beside its `sys_comment` grant; without it a member cannot react. The console's record chatter already reads and writes `sys_comment_reaction` rows wherever the deployment declares that object, as this framework does.
  
  **Existing databases — nothing moves automatically.** Schema sync is additive: the physical `reactions` column stays with the values it holds, the boot drift report names it orphaned (`sys_comment.reactions: column exists in the database but not in metadata`), and the boot is otherwise clean. The data door neither returns nor accepts the column. Convert first, then drop. `os migrate comment-reactions` previews the conversion and writes nothing; `os migrate comment-reactions --apply` turns each stored (comment, emoji, user) into that user's own `sys_comment_reaction` record, in the comment's organization, lists every stored value it cannot read instead of guessing at it, and records the run verified once every stored value has read and converted. A re-run converts nothing twice. Only then does `os migrate apply --allow-destructive`, run with the audit plugin composed (an auth secret resolves), drop the column; before a verified run is recorded it refuses the drop and exits `1`, because the drop would delete the reactions.
- 896a434: fix(plugin-approvals,plugin-audit)!: a lookup target's title is read only when the TARGET object's declared exposure serves `get` — the approvals inbox's `payload_display` and the activity summary (#22738)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, export or stored shape is removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is two served titles: each stops naming a lookup's target object whose existing `enable` declaration already refuses `get` on every data route, and the remedy is the declaration the author already wrote. The other categories are closed on facts: both packages publish (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and no exported declaration is removed or narrowed (not runtime-interface-only or type-surface-only). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  The data routes judge an object's `enable` block through the spec's one exposure decision (`apiExposureDenialReason` / `canServeApiOperation`), and the data door's `$expand` and the dataset door's labels already ask it of a lookup's TARGET. Two more reads follow a lookup to its target's title under a system context and never asked it.
  
  **FROM.** For an administrator and a member alike:
  
  - **Approvals inbox** (`@objectstack/plugin-approvals`): `GET /api/v1/approvals/requests` and `GET /api/v1/approvals/requests/:id` carried, in `payload_display`, the title of a snapshot lookup's target whose declaration refuses `get`.
  - **Activity summary** (`@objectstack/plugin-audit`): an update's tracked-change summary, and a fired milestone's summary, named such a target's records by title in the `sys_activity` row served by `GET /api/v1/data/sys_activity`.
  
  **TO.** Each title read first asks the decision of the TARGET object, for `get` (turning an id into the record it names, the read `GET /api/v1/data/:target/:id` performs):
  
  - A refused target is not read. The inbox carries no `payload_display` entry for that key, so the snapshot's stored id stands, which is what a deleted target already answers. The activity summary names the record by its stored id, which is what an unresolvable reference already answers.
  - A declaration that cannot be read withholds the title too (fail-closed, at `warn`).
  - Only activity rows written from now on change. A written row is a snapshot and is never rewritten, and no other activity column changes.
  
  A target declaring `apiEnabled: false`, the deny-all `apiMethods: []`, or a whitelist without `get` (for example `['list']`) is withheld; a target with no `enable` block, or a whitelist that grants `get`, is served exactly as before. The decision takes no caller.
  
  **Measured producers.** Read on `origin/main` `bf515e724d` over every non-test `.ts` source under `packages/` and `examples/`: ten objects refuse `get` by declaration, and exactly one lookup points into any of them, from an object that is itself `apiEnabled: false` (control: 88 lookups into `sys_user`). So no shipped object's served title changes. Deployed and cloud-held object definitions were NOT MEASURED.
- dc93781: `sys_comment` edit marks are platform-written: an update that changes a comment's `body` stamps `is_edited: true` and `edited_at` from the server clock, and a client can no longer set or clear either field.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: `sys_comment` keeps both fields with their names and types, no spec key, authorable spelling, export or stored shape is added, removed, renamed or re-shaped, and a row stored before this change keeps its bytes, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is one runtime write door: a client's value for two platform-written fields no longer lands, and a predicate body update whose matched rows disagree is refused; the remedy is in the request a caller sends to that door, never a rewrite of a package source or a stored row. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and no exported declaration is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  - **Stamped by the platform.** The comment's `beforeUpdate` sets both fields when the update's `body` differs from the stored body, for every caller, the way the engine stamps `updated_at`. An update that does not name `body`, or sends the stored text again beside new `mentions`, is not an edit and stamps nothing. A create is not an edit either.
  - **Read-only at the data door.** `is_edited` and `edited_at` now declare `readonly: true`. On an update that edits the body, the stamp replaces whatever the client sent; on any other update a non-system caller's value is dropped and reported in the response's `droppedFields`; on a create the platform sets both to "not edited" over a client value. Nothing is refused for carrying the fields — a client that still sends them on every edit, as the console released before this change does, keeps working and its values are ignored. Read both fields back from the row instead of writing them.
  - **Predicate updates.** A `multi: true` update is stamped per matched row. One whose matched rows disagree — some bodies change, some already hold the new text — is now refused whole with `MULTI_UPDATE_HOOK_KEY_DIVERGENCE` (400) and writes nothing, because one SET clause cannot mark some rows and not others. Narrow the predicate to the rows whose text changes, or update by id.
  - A `preserveAudit` (historical import) update keeps a mark it supplies, as it keeps `updated_at`.
- 69351e9: feat(plugin-audit): the `sys_activity` and `sys_audit_log` read gates write one `ReadableIds` leaf per parent object and do no pre-scan, so a broad read is judged over every row, not a 2,000-row window (ADR-0139 D4, D5)
  
  Clause-②: no
  
  Both gates serve a row only when the caller may read the record it is about. Until now each read first scanned at most 2,000 candidate rows as the system, then asked which of those rows' parent records the caller could read. Past that window the gate failed closed: the unscanned rows were left out, the list's `total` agreed with the short answer, and a warning said so.
  
  Each gate now writes one branch per object the metadata registry holds (outside the audit writer's excluded objects and the gated object itself): `{ object_name: P, record_id: { $in: ReadableIds.of(P) } }`. The engine composes the leaf from the security service's `canReadObject` and `getReadFilter` for `P`, and the SQL drivers evaluate it as one subquery against `P`'s table, inside their own tenant wall. A list, its `total` and a grouped count are each one statement over every row the caller may read. A parent object the caller may not read is answered with no rows, without reading it as the caller, so no denial is logged for it.
  
  What a reader sees:
  
  - `sys_audit_log`: a broad read is served every row about a record the caller may read, and every row about no record, with a true `total`, whatever the table size. The rows about no record (`config_change`, `import`, `platform_admin_standing_change`, an auth event with no session) are now a filter on the ledger's own columns rather than a list of ids the scan saw. A holder of `view_all_audit_log` is still not narrowed. A row about a session is still served when that session is readable.
  - `sys_activity`: the gate itself has no window any more, but the stream's withheld-update rule still pre-scans 2,000 rows as the system, so a broad read stays bounded by that rule until it becomes a predicate (ADR-0139 E6). A read about one record is unchanged.
  - Three classes still read through the bounded probe, chosen before any leaf is written: a delegated (on-behalf-of) caller; a parent an object-scoped read middleware narrows (for example `sys_attachment`, `sys_comment_reaction`, `sys_approval_request` and the settings objects); and a parent bound to another datasource than the gated object, which covers every parent on a deployment that registers the `telemetry` datasource. The whole read also stays on the probe when the security service offers no `canReadObject`, or when none is registered, as before.
  - On a driver that does not compile the leaf (`driver-mongodb`), a read of either object now fails with `INTERNAL_ERROR` / 500 naming the driver and the leaf, instead of serving a capped list. The gates do not turn that refusal into an empty answer. This is ADR-0139's ruled behaviour until a pipeline form is measured for that driver.
- 5b6c257: feat(plugin-audit): `sys_activity` rows carry two writer-stamped read-rule columns, and the withheld-row rule is a predicate over them, with no SYSTEM pre-scan (ADR-0139 E6)
  
  **Run `os migrate activity-changed-fields --apply` at once after upgrading.** After the upgrade, and until it runs, the `sys_activity` rows written before the upgrade carry no stamp and are withheld from every non-system reader: activity feeds, the header bell and record timelines show only the rows written since the upgrade. The door is `os migrate activity-changed-fields`, dry run by default, `--apply` to write, idempotent, and it stamps both columns in one run. Its flags are `os migrate audit-metadata-bodies`'s, one for one (`--database-url`, `--apply`, `--yes`, `--force`, `--json`). The columns arrive with the upgraded deployment's schema sync, which an `--apply` run performs itself; a dry run against a database no upgraded process has opened cannot read them and exits `1`.
  
  Clause-②: yes
  
  `sys_activity` gains two columns, stamped at write time by one derivation (`planActivityStamp`): the CRUD mirror stamps its own rows, and a `sys_activity` before-insert hook stamps every row any other writer inserts (an app's own server action, the seed loader), over whatever value that writer sent.
  
  - `changed_fields` (`tags`) — the key set of the recorded change: for an update, every field its recorded `old` / `new` values name; `[]` for a create, a delete, a note, or an update that touched only `internal` fields. It is served narrowed to the fields the reader is served.
  - `milestone_key` (`text`) — for a fired activity milestone, one sorted, comma-joined key of every field the object's `activityMilestones` declaration watched when it fired; `null` for every other row. It is never served.
  
  The withheld-row rule is now a WHERE over those two columns, one branch per parent object, on `find`, `findOne`, `count` and `aggregate`. It reads no row, so the 2,000-row SYSTEM pre-scan and its window are gone: a broad read of the stream is served every row the caller may read, with a true `total`. What the rule withholds:
  
  - an update row whose `changed_fields` is non-empty and names no field the reader is served (unchanged);
  - a fired milestone row, unless its key equals the key of the object's CURRENT `activityMilestones` declaration and the reader is served every field that declaration watches. **The cost:** a milestone row written under an earlier declaration, or naming a since-removed field, is withheld from every non-exempt reader until retention ages it out (14 days declared; `lifecycle.retention_overrides` may lengthen it);
  - an unstamped row, from every non-system reader: one at rest from before the upgrade until the backfill stamps it, and one the planner cannot judge (a milestone row naming no readable watched-field list), which stays unstamped.
  
  The parent-field query guard covers both columns as it covers `metadata`: a reader withheld any field of the parent is refused a filter, sort, group or aggregate over `changed_fields` or `milestone_key` (`PERMISSION_DENIED` / 403).
  
  `@objectstack/plugin-audit` exports the backfill, `backfillActivityChangedFields` (with `ACTIVITY_BACKFILL_PAGE_SIZE` and its report and engine types), and the planner, `planActivityStamp` (with `ACTIVITY_CHANGED_FIELDS_COLUMN`, `ACTIVITY_MILESTONE_KEY_COLUMN` and `ActivityStamp`). Inside the module (none of it is exported from the package), `computeWithheldUpdateFilter` keeps its name and now builds the predicate, `isWithheldOnlyUpdate` keeps its name as the update half over `changed_fields`, and `isWithheldMilestone` / `isWithheldRow` are gone with the pre-scan they judged for.
- 67e8792: feat(plugin-audit): `sys_comment` rows carry a writer-stamped parent pair, `object_name` + `record_id`, and the comment-thread read gate narrows by it with one `ReadableIds` leaf per parent object, with no pre-scan (ADR-0139 E7)
  
  **Run `os migrate comment-parent-pair --apply` at once after upgrading.** After the upgrade, and until it runs, the `sys_comment` rows written before the upgrade carry no pair, and the read gate answers them as it answered every comment before: by a SYSTEM pre-scan of at most 2,000 candidate rows per read, fail closed. So a broad comment list — one not scoped to a single record's thread — can omit comments the reader may see, and its `total` agrees with the short list; a record's own comment thread is unaffected. The door is `os migrate comment-parent-pair`, dry run by default, `--apply` to write, idempotent, and it stamps both columns in one run, keeping each row's `updated_at`. Its flags are `os migrate activity-changed-fields`'s, one for one (`--database-url`, `--apply`, `--yes`, `--force`, `--json`). The columns arrive with the upgraded deployment's schema sync, which an `--apply` run performs itself; a dry run against a database no upgraded process has opened cannot read them and exits `1`.
  
  Clause-②: yes
  
  `sys_comment` gains two `readonly` text columns and an index over them. They are derived from `thread_id` (`{object}:{record_id}`, split on the first colon) by one planner, `planCommentParentPair`, and `thread_id` stays the key authors write: nothing changes for a writer. A `sys_comment` before-insert hook stamps every inserted row, whoever writes it, over whatever value the writer sent; an update that names `thread_id` (a re-point) is re-stamped from it; and an update that names either column without a thread has the pair re-derived from the row's stored thread, for every caller — a historical import (`preserveAudit`) included, where the engine's update-side `readonly` strip keeps a value — so no writer's value for either column lands. A multi-row update that names either column without a thread is refused whole (`VALIDATION_ERROR` / 400, nothing written) when its rows' threads name different records, since one write cannot store each row's own pair; over rows sharing one thread it stores that thread's pair. A thread that names no record stamps `null` / `null`, and such a comment stays hidden from every non-system reader, as before.
  
  The comment-thread read gate (`installCommentReadVisibility`) is now the parent-record gate the activity stream and the compliance ledger use, over the comment's own pair: one branch `{ object_name: P, record_id: { $in: ReadableIds.of(P) } }` per registered object other than `sys_comment`, ORed and ANDed into the read's `where`, on `find`, `findOne`, `count` and `aggregate`. A broad comment read is served every comment the reader may read, on any table size, with a true `total`. What keeps the bounded 2,000-row fail-closed probe, chosen up front by name, never by catching a refusal:
  
  - ADR-0139 D5's three classes: a delegated (on-behalf-of) caller (the whole read); a parent narrowed by an object-scoped read middleware (`sys_attachment`, `sys_comment_reaction`, `sys_approval_request`, …); a parent bound to another datasource;
  - a security service that answers no `canReadObject`, or none at all (no leaf is written without it), and an engine that cannot classify a parent — each sends the whole read to the probe and is said once;
  - a row with no stamped pair (until the backfill reaches it): probed by its `thread_id`, restricted to rows with no pair, never leafed;
  - a composition whose registered `sys_comment` declares no pair: the thread probe over every row, said once.
  
  **The cost:** a deployment whose driver compiles no `ReadableIds` leaf — `driver-mongodb`, until ADR-0139's O3 — now fails a non-system comment read with `INTERNAL_ERROR` / 500 naming the driver in the log, as the activity, ledger and attachment reads already do (ADR-0139 D3); the gate does not catch that refusal into an empty list.
  
  Comment reactions are unchanged: their only parent is `sys_comment`, which this gate narrows by an object-scoped middleware, so the reaction gate keeps the bounded probe (ADR-0139 D5.2).
  
  `installCommentReadVisibility` takes an optional third argument, the security source whose `canReadObject` admits a leaf (`ParentObjectReadAdmissionSource`); without it every comment read is the bounded probe, as before. Its first parameter widens from `CommentAccessEngine` to `ParentRecordGateEngine` (`CommentAccessEngine` plus three optional members: a registry view, `hasObjectMiddleware` and `resolveEffectiveDatasource`); every existing caller's engine still satisfies it. Both types reach the published declaration through that signature. `CommentAccessEngine` gains an optional `getSchema`. `@objectstack/plugin-audit` exports the backfill, `backfillCommentParentPair` (with `COMMENT_PARENT_PAIR_BACKFILL_PAGE_SIZE` and its report and engine types), the planner `planCommentParentPair` (with `COMMENT_PARENT_OBJECT_COLUMN`, `COMMENT_PARENT_RECORD_COLUMN` and the `CommentParentPair` type).
- d65826f: fix: framework writes on tenant-column objects name the organization they can derive (ADR-0131 D9)
  
  Clause-②: yes (widening)
  
  A write on a tenant-column object with no organization is derived under `single` and refused under a wall (ADR-0131 D9). Before the engine stops letting such writes through, each of these producers now names the organization it can derive itself. Under `single` that is the Default Organization, which is the owner the engine would derive anyway, so no reader changes. Under a wall the row names an organization only where the producer has one. The rows it cannot attribute are written exactly as before.
  
  - **`@objectstack/plugin-auth`.** The self-registration grant (`sys_user_permission_set`) and the auth mails about a user (verification, password reset, account invitation, magic link, change-email notice → `sys_email`) read one derivable organization: the `tenancy` service's `defaultOrgId()`. Under `single` that is the Default Organization. Under a wall it is none, because the registrant belongs to no organization yet. The verification and reset mails used to persist with no organization even under `single`.
  - **`@objectstack/plugin-audit`.** An activity row (`sys_activity`) about a record with no organization of its own (a `sys_user`, a platform setting), written with no session organization (a sign-up), takes the Default Organization under `single`. The record's own organization and then the session's still win. The ledger's `tenant_id` attribution is unchanged. New optional `AuditWriterOptions.getDefaultOrganizationId()`; `AuditPlugin` wires it to the `tenancy` service.
  - **`@objectstack/service-settings`.** The `sys_secret` ciphertext and the `sys_setting_audit` history row of a `tenant` or `user` value carry that value's organization, which is the same owner as its `sys_setting` row. A `global` value's rows name none. New optional `organization_id` on `SettingsSecretStore.insert`'s row and `organizationId` on `SettingsAuditWriter.write`'s entry; the built-in writers persist them. A failed `sys_setting_audit` write is now reported at `error`, not `warn`: the settings write succeeds while its history row is lost. The first report names the consequence and the fix. `buildSettingAuditWriter`'s optional logger argument keeps every sink it accepted (none, `{}`, or one with an optional `warn`) and additionally takes a sink that carries `error`. It reports through `error` when the sink has it, else through `warn`.
  - **`@objectstack/verify`.** The RLS probe and position personas' grants (`sys_user_permission_set`, `sys_user_position`) belong to the organization the persona is a member of (the Default Organization under `single`). They used to be written with an explicit `organization_id: null`. A persona that belongs to no organization, or to several, names none.

### Patch Changes

- 92ce3af: fix(plugin-approvals, plugin-audit, plugin-sharing): list views no longer show the target object's API name as an Object column
  
  Clause-②: no
  
  - **The Object column leaves these lists.** These list views showed `object_name`, the target object's API name (such as `showcase_announcement`), as plain text beside the `record_id` record pointer. They no longer list it:
    - `sys_approval_request`: `all_requests`, `my_pending`, `submitted_by_me` and `completed`;
    - `sys_approval_action`: `recent` and `all_actions`;
    - `sys_audit_log`: `recent`, `writes_only`, `record_views` and `all_events`;
    - `sys_record_share`: all six views;
    - `sys_share_link`: all four views.
  - **The Record column names the target record.** `record_id` is the id half of the `record_id` / `object_name` pointer pair. The console draws it as the target record, with its object's icon and the record's name, and fetches `object_name` for that cell without a column. This relies on a console that fetches a pointer's type half for its cell, as the console bundled with this release does; an older console draws the raw record id in that column.
  - **Unchanged:** `object_name` stays a declared field on all five objects, and the pointer pair, its indexes and every query on it are untouched. `sys_audit_log`'s `config_changes` view keeps its Object column, because its rows carry no `record_id`.
  
  A patch: entries removed from list view `columns` on shipped platform objects. No export, type, accepted value, served key or stored column changes.
- 5018fc3: fix(plugin-audit): an object definition changed through the metadata door takes effect in the audit writers at once, with no restart
  
  Clause-②: no
  
  The audit writers kept each object's first definition for the life of the process. They now read the registered definition on every call. The registry already holds the merged definition behind its own invalidation points, so the read is two map lookups.
  
  - **Attachments follow `enable.files`.** An object whose `enable.files` was switched on through `PUT /api/v1/meta/object/:name` kept refusing `sys_attachment` writes with 403 `FILES_DISABLED` until the server restarted, although the metadata read-back already showed `enable.files: true`. The same attachment is now admitted at once, and switching the flag off refuses it again. `enable.feeds` on comments follows the same read.
  - **The ledger copy follows field changes.** A `password` field added through the door to an already-audited object is masked on the ledger copy from the moment it is added, as on every other read exit. The same read decides the mask for `secret` fields and the omission of `internal` ones.
  - **The activity row follows the object.** `enable.activities`, `activityMilestones`, the title field and the object label are read from the current definition too.
  
  What the metadata door accepts is unchanged.
- 54159fd: fix(plugin-audit, plugin-sharing): record pages, the `by_object` grouping and the Config list no longer name the target object by its API name
  
  Clause-②: no
  
  - **A record share's title is its recipient.** `sys_record_share` declares `nameField: 'recipient_id'`. It declared no title pointer, so the registry derived `object_name` (the first `*_name` text field), and a record share's page heading read the shared record's object API name, such as `showcase_announcement`. Its `titleFormat` is removed: the declared pointer outranks it everywhere.
  - **A share link's title is its label, else what it grants.** `sys_share_link` declares `nameField: 'label'`, the field the registry already derived. A link with no label is titled by `titleFormat: '{permission} · {audience}'` (for example "View · Anyone with the link") instead of `{object_name}/{record_id} ({permission})`.
  - **`sys_audit_log` drops its `titleFormat`.** It read `{action} · {object_name}`, but the required `action` pointer outranks it, so it never titled a row.
  - **The strip lists neither half of the pointer pair.** `highlightFields` no longer lists `object_name` or `record_id` on the three objects. The record page's strip drew them as stored text, an API name and a raw id. A strip field is also hidden from the Details tab, which is where `record_id` draws as the record card, headed by the target object's label.
  - **`sys_record_share.by_object` sorts by object instead of grouping on it.** A group header drew `object_name` as stored text. The sort still keeps one object's grants together.
  - **`sys_audit_log.config_changes` drops its Object column.** Its rows carry no `record_id`, so the column drew a stored API name (`sys_setting`, `sys_platform_setting` or `sys_user`) with no record beside it.
  - **Unchanged:** `object_name` stays a declared field on all three objects, and the pointer pair, its indexes and every query on it are untouched. On the record page, the Details tab still shows `object_name` as a row of its stored text.
  
  A patch: title and highlight declarations and list view keys change on shipped platform objects. No export, type, accepted value, stored column or authorable key changes.
- d1d42ec: `sys_activity.actor_name` is written: a user's create, update or delete records that user's display name on its activity row, so the record History tab names who acted instead of "Unknown user"
  
  Clause-②: no
  
  `sys_activity` declares `actor_name` and lists it among its highlight fields, because activity
  entries are denormalized snapshots read in time order. The audit writer filled `actor_id` and never
  `actor_name`, so every row carried the user's id and no name. A renderer that reads the name, such
  as the record History tab, showed "Unknown user" for every entry, for every user.
  
  The writer now records the name when it writes the row. The name is the title of the user's
  `sys_user` row (its `name` column), read once per user and kept for 30 seconds. A predicate write
  over many rows costs one `sys_user` read for its actor, not one per row.
  
  - **A user write.** `actor_name` is the user's display name. `actor_id` is unchanged, and the name
    is read for that same id. This includes a write the system authorized on behalf of a credited
    user (`attributedUserId`).
  - **A user whose name cannot be read** (no row, or a blank name). `actor_name` stays empty. The
    writer never puts the id in it.
  - **A write with no user** (boot, migration, a scheduled job, a flow running as the system).
    `actor_name` stays empty, as before. Per ADR-0118 D1 the system actor is `null`, and the UI
    renders the "System" label for it.
  - **An object with `enable.activities: false`.** No activity row is written and no name is read,
    as before.
  
  Rows written before this change keep `actor_id` and no name. This change does not backfill them.
  Nothing you author changes: no key, option, export or type is added or removed.
- e194ab4: `sys_activity.actor_avatar_url` is written: a user's create, update or delete records that user's profile image on its activity row, so the record History tab and the activity feed show the user's avatar instead of the generic one
  
  Clause-②: no
  
  `sys_activity` declares `actor_avatar_url` as one of its denormalized actor columns, and the record
  History tab and the record activity feed both read it as an image source. The audit writer never
  filled it, so every row carried a null avatar, even for a user with a profile image.
  
  The writer now copies the acting user's `sys_user.image` (the profile-image URL that
  `POST /api/v1/auth/update-user` and the console's avatar uploader write) into `actor_avatar_url`
  when it writes the row. The value is copied as stored. It comes from the same `sys_user` read that
  already supplies `actor_name`, read once per user and kept for 30 seconds, so the avatar adds no
  read: a predicate write over many rows still costs one `sys_user` read for its actor.
  
  - **A user with a profile image.** `actor_avatar_url` is that image's URL.
  - **A user with no profile image.** `actor_avatar_url` stays empty, as before.
  - **A write with no user** (boot, migration, a scheduled job, a flow running as the system).
    `actor_avatar_url` stays empty, as before. Per ADR-0118 D1 the system actor is `null`, and how
    the system is shown is the renderer's choice.
  
  Rows written before this change keep their empty avatar; a later change to a user's image shows on
  rows written after it, as with the name.
- 8bd0fcd: A `sys_activity` row that an `activityMilestones` entry fired carries `metadata.kind: 'milestone'`, so a reader can tell a milestone from an ordinary update or a finished task
  
  Clause-②: no
  
  ADR-0052 §5 keeps `sys_activity.type` domain-neutral and puts a row's domain kind in
  `metadata.kind`. A fired milestone keeps the `type` its declaration names: `completed`, or
  `updated` when it names none. Nothing on the served row said it was a milestone. So a "Case
  resolved" milestone declared with `type: 'completed'` read as a finished task, and a feed that
  hides completed tasks hid it too.
  
  The CRUD mirror now writes `metadata.kind: 'milestone'` on every row a milestone fires. `type` is
  unchanged, and a row that no milestone fired carries no `kind`.
  
  The kind is served by the same rule as the text beside it. "A milestone fired" means that a
  watched field entered its declared value, so:
  
  - **A reader served every field that a declared milestone watches** is served `metadata.kind`.
  - **A reader not served one of those fields** is served the row without `metadata.kind`, just as
    it is served the change without that field.
  - **A row an app writes itself** keeps its own `metadata.kind` for every reader, as written.
  
  The rest of the redaction is unchanged. The provenance declaration (`metadata.text_sources`) is
  never served, and a change key the reader is not served is dropped. Rows written before this change
  carry no kind, and this change does not backfill them. Nothing you author changes: no key, option,
  export or type is added or removed.
- f313fbc: A `sys_activity` row that an `activityMilestones` entry fired is withheld from a reader who is not served every field a declared milestone watches
  
  Clause-②: no
  
  A fired milestone's row speaks about its watched fields: its `type` and its summary come from the
  milestone declaration, beside `metadata.kind`. Narrowing the row column by column left those two
  columns speaking to a reader not served a watched field.
  
  The row is now withheld from that reader as a row, on every read (`find`, `findOne`, `count` and
  `aggregate`), by the same pre-scan and the same served-field answer that withhold an update whose
  every recorded change the reader is not served. A list's total, its pages and a by-id read all
  agree with the rows served.
  
  - **A reader served every watched field** is served the row unchanged, with `metadata.kind`.
  - **A reader withheld only fields no milestone watches** is served it too.
  - **A row no milestone fired**, and a row an app writes itself, are unchanged.
  - **If the pre-scan fails**, the read is denied rather than served unjudged.
  
  Rows written before the CRUD mirror declared the watched fields carry no `metadata.kind`, so nothing
  on them says a milestone fired; they are judged as before. Nothing you author changes: no key,
  option, export or type is added or removed.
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
- 6a40a09: A failed boot provisioning of an audit table is logged at `error`, naming what is lost and the fix
  
  Clause-②: no
  
  At `kernel:ready`, `AuditPlugin` creates the storage for `sys_audit_log`, `sys_activity`, `sys_comment` and `sys_comment_reaction`. When the driver refuses one of those DDL statements, the boot still completes and the deployment looks healthy, but the table does not exist. For `sys_audit_log` and `sys_activity` the loss is silent: audited writes keep succeeding while their audit and activity rows have nowhere to land. That failure was logged at `warn`. It is now logged at `error`, once per object per boot and never per write. The boot is still not failed.
  
  - **What the line says.** It names the object, what is lost without it, and that the deployment keeps looking healthy. It gives the fix: resolve the driver's refusal, then restart (this provisioning runs on every boot) or run `os migrate apply`, which creates the missing storage. `os migrate plan` lists it as a `create_table` entry for that object. Both remedies were measured to create a missing `sys_activity` once the fault was gone, with and without the telemetry sibling database.
  - **Where the driver's error is.** In the record's meta as `{ object, error }`, not in the message, so a multi-line driver error stays one record.
  - **What is unchanged.** The other objects are still provisioned when one fails, and the placement lines (`system tables provisioned`, the non-default datasource note) are unchanged. A log search on `could not provision sys_activity storage` (or any of the four object names) still matches the line.
- 8e4a230: fix(plugin-audit): a user's own write to their own `sys_user_preference` row no longer adds a `sys_activity` row. The `sys_audit_log` row is written as before
  
  Clause-②: no
  
  The console saves the user's "recently visited" list (`ui.recent`), favourites and palette recents as `sys_user_preference` rows as they navigate. The audit writer mirrored each of those writes into `sys_activity`, and the bell's Activity tab lists the newest activity rows the caller may read. So every navigation came back to the user as `Updated User Preference "ui.recent"`, and a fresh user's bell showed nothing else.
  
  - **What changed.** For a per-user UI-state object, the writer skips the activity row when the acting user is the row's owner (`user_id`). The list of such objects is closed and declared beside the writer's exclusion list. Today it holds one object, `sys_user_preference`.
  - **What stays.** The `sys_audit_log` row for the same write is written exactly as before. Another actor's write to a user's preference row keeps its activity row: an organization administrator editing it from Setup, a system write with no user, or a write that gives the row a different owner. Writes to every other object are unchanged.
  - **Existing rows.** Activity rows written before this release are not deleted. They leave the feed when the `sys_activity` retention window (14 days) removes them.
  - **Nothing to migrate.** No configuration is needed.
- d294951: Boot-time system-table provisioning honours `OS_SKIP_SCHEMA_SYNC` / `skipSchemaSync`
  
  Clause-②: no
  
  `OS_SKIP_SCHEMA_SYNC=1`, or `ObjectQLPlugin`'s `skipSchemaSync` option, declares that a deployment's DDL is managed out-of-band ("Use after running migrations manually"). The engine's boot honoured it, but `AuditPlugin` and `MessagingServicePlugin` still created their system tables at `kernel:ready`. A deployment that set the flag got tables created behind its back while its boot log said no DDL ran, and a database role without DDL rights got a DDL failure it never asked for.
  
  - **What changes.** With the flag set, `AuditPlugin` (`sys_audit_log`, `sys_activity`, `sys_comment`, `sys_comment_reaction`) and `MessagingServicePlugin` (`sys_notification`, `sys_inbox_message`, `sys_notification_receipt`, `sys_notification_delivery`, `sys_notification_preference`, `sys_notification_subscription`, `sys_notification_template`, `sys_http_delivery`) issue no DDL and no existence probe at boot. Each logs one `info` line naming the objects it did not provision and the flag, and pointing at `os migrate apply`, which creates any that are missing (`os migrate plan` lists them as `create_table`). That path was measured to create all twelve tables, on one database, with the telemetry sibling database, and with the flag set in the migrate run's own environment.
  - **Which value is read.** The one `ObjectQLPlugin` resolved: the option, else the environment variable. An explicit `skipSchemaSync: false` therefore still provisions under `OS_SKIP_SCHEMA_SYNC=1`. `ObjectQLPlugin` publishes that value on the engine instance it registers. It is a property of the instance, not a declared member, so no type or export changes.
  - **What is unchanged.** With the flag unset, provisioning is exactly as before. `syncObjectSchema` is not gated, so on a flag deployment a runtime publish still gives a new object its table.
- 94924e0: fix(plugin-audit): the `sys_activity` and `sys_audit_log` read gates skip a parent object the caller cannot read without reading it, so the security plugin no longer logs a denial for each skipped object
  
  Clause-②: no
  
  Both gates serve a row only when the caller can read the record it is about. They decide that once per parent object the query's rows name, by reading that object as the caller. For every object the caller holds no object-level read on, plugin-security refused that read and logged `[Security] Access denied` at WARN: one line per object per read, and again for the list's `total`. The console header's activity feed reads `sys_activity` on every page view, so every non-admin page view logged a line for each platform object the stream names (`sys_migration`, `sys_platform_setting`, `sys_user_permission_set`, and others), and real denials were buried among them.
  
  Each gate now asks the security service's `canReadObject` first, with the caller's own context. That is the security middleware's own object-level read check, and it answers without logging. The gate then reads only the objects it admits. An object it refuses contributes no rows, exactly as its refused read did before, so every caller is served the same rows, with the same `total`, as before. A caller's own read of such an object is still refused and still logged, once.
  
  The check can only exclude objects. An admitted object is still read as the caller, and that read still decides row scope, sharing and RLS. If `canReadObject` throws, or answers anything other than `true`, that object's rows are excluded and the gate logs a warning naming the object. On a deployment without the security plugin, or with a security service that does not offer `canReadObject`, every parent object is read as the caller, as before.
- 94114c1: fix(plugin-audit): the audit ledger no longer records a user's own writes to their own UI-state row (`sys_user_preference`). A deployment that exports `sys_audit_log` to a SIEM or a compliance archive stops receiving those rows from this release on, and nothing else tells that consumer.
  
  Clause-②: no
  
  The console saves a user's list preferences, recent items, favourites and palette recents as that user's own `sys_user_preference` rows, one write per click. Each write landed an `update` row in `sys_audit_log`, so Setup's Audit Logs opened on a run of one user's clicks, and the System Overview's "Events by User" chart counted them.
  
  - **What changed.** When the acting user is the row's owner (`user_id`) on both sides of the write, the audit writer records neither the `sys_audit_log` row nor the `sys_activity` row. It already skipped the activity row for such a write; it now skips the ledger row by the same test. A create, an update and a delete are all covered.
  - **What is still recorded.** Every other actor's write to the same rows: an administrator editing someone's preferences from Setup, a system write with no user, and a write that moves a row to another owner. `sys_user_preference` is not an excluded object, and every other object is unchanged.
  - **Nothing to migrate.** Rows already in `sys_audit_log` stay.
  
  The list of per-user UI-state objects is closed and declared inside the plugin, and today holds one object, `sys_user_preference`. No metadata key adds an object to it.
- f7af839: Clause-②: no
  
  Setup's Diagnostics group has one audit entry, "Audit Log", and it opens the audit browser
  
  - **What changed.** `@objectstack/plugin-audit` contributed two Setup entries onto the same rows: "Audit Logs" (the `sys_audit_log` record list) and "Audit Log Browser" (the console's `audit:log` page). It now contributes one, "Audit Log", which opens the browser. The browser filters by action, object, actor and date, offers the record list's views (Writes, Auth, Record Views, …) as presets, and links to the record list ("Open as list"). Those two parts of the page ship in the console this release pins.
  - **Ids.** The entry keeps the id `nav_audit_logs`, so a sidebar pin a user set on "Audit Logs" stays on the new entry. The id `nav_audit_log_browser` is no longer served; a pin set on it no longer shows, and the user can pin "Audit Log" instead.
  - **Labels.** `@objectstack/platform-objects` serves the entry's label in the four shipped locales (Audit Log, 审计日志, 監査ログ, Registro de auditoría), and drops the "Audit Log Browser" label.
  - **Unchanged.** The `sys_audit_log` object, its list views, its routes and its data API answer as before. The record list is no longer an entry in Setup's menu, so the ⌘K palette's record search in Setup no longer searches audit rows.
- 62c4441: Clause-②: no
  
  fix(plugin-audit): a read of the activity stream, the compliance ledger or comments that names its parent objects writes one parent-record branch per named object, not one per registered object
  
  - **What changed.** The parent-record read gate on `sys_activity`, `sys_audit_log` and `sys_comment` ANDs one branch per parent object into every read: a `ReadableIds` leaf, or the bounded probe for an on-behalf-of caller, a middleware-narrowed parent or a parent on another datasource. It wrote one for every registered object, whatever the read asked for. When the read's own `where` names the objects its rows are about (`object_name` as a plain value, `$eq` or `$in` of machine names, at the top level or inside a top-level `$and`), the gate now writes branches for those objects only, and the bounded probe pre-scans only the named objects of its classes, or does not run. The activity stream's withheld-update rule, which wrote one branch per enumerated object too, narrows the same way.
  - **What it costs now.** Measured on SQLite with 148 registered objects: a newest-first 20-row activity read filtered to 3 objects went from a 711.8 KB statement with 2,629 bindings to 14.9 KB with 60, for the rows and again for the total, and its two probe pre-scans no longer run.
  - **Unchanged:** the rows, the totals and the grouped counts every reader is served. A read of any other shape (no `object_name` filter, an `$or`, a `$not`, another operator, a value that is not a machine name) keeps every branch, as before. No export, option or stored shape changes.
  - **One failure mode is gone:** a leaf or a probe for an object the read does not name is no longer composed or run, so a refusal composing it, or a failing pre-scan for it, no longer fails or denies that read.
- 77e9f79: fix(plugin-audit): an activity summary written right after a workspace language change is stored in the new language, not the old one
  
  Clause-②: no (no export, option key, signature or schema changes; the held write locale is retired sooner, and the option docs say when)
  
  - **What was wrong.** The audit writer held the write locale for each tenant/user scope for 30 seconds, and nothing retired it when the `localization.locale` setting changed. A `sys_activity.summary` line is stored once, at write time, so every audited write in that window (a user's create, a seed publish) kept the old language for good.
  - **What changes.** A write to `sys_setting` or `sys_platform_setting` through the engine now retires every held write locale. That covers a change made through the settings API, which persists through the engine, and a direct row write such as a seeder's, which emits no settings event. These are the same writes that retire `resolveLocalizationContext`'s own cache. A lookup still in flight when such a write lands is not held. The 30-second bound stays for what the writer cannot see: the storage behind a host `getLocale` resolver, and a settings write on another node.
  - **Unchanged:** the host `getLocale` resolver is still asked first, and a write with no settings change between it and the last one is still answered from the held locale, without a settings read.
- 538f923: fix: an activity row is written only when an organization is derivable, never with a NULL organization, and the v18 ownership ceremony deletes the existing NULL activity rows it cannot attribute (ADR-0131 D9)
  
  Clause-②: no
  
  - **`@objectstack/plugin-audit`.** The audit writer's activity mirror (`sys_activity`) takes its organization from the record, then from the acting session, then from the `tenancy` service's Default Organization under `single`. When none of them names one, the mirror now writes no activity row at all. Before, it wrote a row with `organization_id` NULL. Under a wall that row was readable by no organization member. The change is still recorded: the compliance ledger row (`sys_audit_log`) is written as before, with its `tenant_id` attribution. Under `single` the Default Organization is always derivable, so nothing changes there. A record that names its organization keeps its activity row, with that organization.
  - **`@objectstack/cli`.** `os migrate organization-ownership` still attributes a NULL `sys_activity` row when its record carries an organization. On a walled database (any posture but `single`), the mirror-deletion step now deletes the NULL rows no anchor attributes, such as activity about a sign-up's `sys_user`. Before, those rows were reported as unattributable and held certification. They are 14-day telemetry that the mirror no longer writes, and `sys_audit_log` keeps each change. The plan counts them as the departure `underivable-activity`, and warns before the first write that `--apply` deletes them. The apply report lists the count as the table's `deleted`. Under `single` the Default Organization takes these rows, as before, and nothing is deleted.
- Updated dependencies [5a871e4]
- Updated dependencies [f8ef144]
- Updated dependencies [fc34d00]
- Updated dependencies [ffba02e]
- Updated dependencies [29d0ed3]
- Updated dependencies [29d0ed3]
- Updated dependencies [1b40780]
- Updated dependencies [78b1a63]
- Updated dependencies [d11fa8c]
- Updated dependencies [d11fa8c]
- Updated dependencies [ca426cb]
- Updated dependencies [4ad3ce5]
- Updated dependencies [8016a9d]
- Updated dependencies [df9d07e]
- Updated dependencies [913fd6d]
- Updated dependencies [8eac321]
- Updated dependencies [de43524]
- Updated dependencies [a5a781b]
- Updated dependencies [04669a4]
- Updated dependencies [073b1b2]
- Updated dependencies [9a7838e]
- Updated dependencies [191e043]
- Updated dependencies [b12e16a]
- Updated dependencies [fbafb85]
- Updated dependencies [35450f0]
- Updated dependencies [1e8b628]
- Updated dependencies [12d1476]
- Updated dependencies [7c2eab9]
- Updated dependencies [bd6dab0]
- Updated dependencies [14ccb1d]
- Updated dependencies [7879391]
- Updated dependencies [c0803b0]
- Updated dependencies [d117382]
- Updated dependencies [0ca8180]
- Updated dependencies [4bc3bec]
- Updated dependencies [1f949da]
- Updated dependencies [ecb7b44]
- Updated dependencies [41edf73]
- Updated dependencies [1c1144f]
- Updated dependencies [014863d]
- Updated dependencies [f7005cb]
- Updated dependencies [3983965]
- Updated dependencies [3230d66]
- Updated dependencies [0c910d5]
- Updated dependencies [9d13b5f]
- Updated dependencies [317cddd]
- Updated dependencies [b2e7870]
- Updated dependencies [fec87e7]
- Updated dependencies [34dba5a]
- Updated dependencies [c28f317]
- Updated dependencies [2e10c9a]
- Updated dependencies [dac99c2]
- Updated dependencies [0d3ea29]
- Updated dependencies [67b669e]
- Updated dependencies [0253192]
- Updated dependencies [0253192]
- Updated dependencies [48cca4a]
- Updated dependencies [bfc15d2]
- Updated dependencies [2ff0825]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [c8a9783]
- Updated dependencies [60bcfe7]
- Updated dependencies [66949b7]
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
- Updated dependencies [77a94d8]
- Updated dependencies [ac9f8bd]
- Updated dependencies [879bd38]
- Updated dependencies [04e776b]
- Updated dependencies [1c563af]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [f85a83b]
- Updated dependencies [93125ae]
- Updated dependencies [56c8844]
- Updated dependencies [5cfd866]
- Updated dependencies [d4680d2]
- Updated dependencies [c8d06a9]
- Updated dependencies [cdeabec]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [4e4111c]
- Updated dependencies [2b61f2d]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [fe98cc6]
- Updated dependencies [9ad3d24]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [0b7ba4d]
- Updated dependencies [4578c56]
- Updated dependencies [c512c25]
- Updated dependencies [0b997ea]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [f4069c5]
- Updated dependencies [d8d0711]
- Updated dependencies [a45d5d8]
- Updated dependencies [b15f8a1]
- Updated dependencies [f6e1d49]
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
- Updated dependencies [1884948]
- Updated dependencies [3089848]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [746637e]
- Updated dependencies [fdfdd7e]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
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
- Updated dependencies [0e00d36]
- Updated dependencies [018b077]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [ed1de8c]
- Updated dependencies [a00cf99]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [874a38d]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [a800912]
- Updated dependencies [87cd458]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [1bb1da1]
- Updated dependencies [5081090]
- Updated dependencies [615cba8]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [b62260c]
- Updated dependencies [91f46d0]
- Updated dependencies [e5899a6]
- Updated dependencies [d7b26df]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [ec7c7e0]
- Updated dependencies [c74d843]
- Updated dependencies [6d5191e]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [322ff1e]
- Updated dependencies [7b0a9c9]
- Updated dependencies [5fc57b3]
- Updated dependencies [fe58bbc]
- Updated dependencies [c4e7fa5]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [3f0b6f2]
- Updated dependencies [b7cd1af]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [51f36e7]
- Updated dependencies [31b5a5f]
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
- Updated dependencies [777eed2]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [5677add]
- Updated dependencies [8d8f965]
- Updated dependencies [147a0d1]
- Updated dependencies [21914c3]
- Updated dependencies [1959aac]
- Updated dependencies [ed03834]
- Updated dependencies [e1deaef]
- Updated dependencies [4663801]
- Updated dependencies [3071d3e]
- Updated dependencies [d294951]
- Updated dependencies [1badd31]
- Updated dependencies [58f5c90]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [4216796]
- Updated dependencies [a22e67b]
- Updated dependencies [5f37d36]
- Updated dependencies [62ce45d]
- Updated dependencies [c5b43b6]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [c40a0dd]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [8464380]
- Updated dependencies [8c10776]
- Updated dependencies [252a582]
- Updated dependencies [abf8655]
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
- Updated dependencies [3c1a046]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [60f9baf]
- Updated dependencies [f5ef054]
- Updated dependencies [584e737]
- Updated dependencies [37510aa]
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
- Updated dependencies [24e064f]
- Updated dependencies [0f05907]
- Updated dependencies [5e725b8]
- Updated dependencies [086fa46]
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
- Updated dependencies [daafae6]
- Updated dependencies [3f0a307]
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [57994c3]
- Updated dependencies [989aa48]
- Updated dependencies [23e689d]
- Updated dependencies [bc0538a]
- Updated dependencies [f606ba2]
- Updated dependencies [d176b0a]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [c5dd7fc]
- Updated dependencies [ee0e115]
- Updated dependencies [c2bb302]
- Updated dependencies [4feb2d0]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [1ac24f2]
- Updated dependencies [0a052e6]
- Updated dependencies [30c33e3]
- Updated dependencies [462dff3]
- Updated dependencies [8044f4d]
- Updated dependencies [cd86e41]
- Updated dependencies [ae0ca66]
- Updated dependencies [c03077e]
- Updated dependencies [3bc407d]
- Updated dependencies [76560a1]
- Updated dependencies [23d0bc7]
- Updated dependencies [069fd40]
- Updated dependencies [abb6df0]
- Updated dependencies [941c78a]
- Updated dependencies [8776119]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9cb9d95]
- Updated dependencies [f846cc2]
- Updated dependencies [30ce56e]
- Updated dependencies [2e0e451]
- Updated dependencies [df2c551]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [77efc66]
- Updated dependencies [6422da5]
- Updated dependencies [8f4260f]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [f7af839]
- Updated dependencies [bbdfc05]
- Updated dependencies [a33f3d5]
- Updated dependencies [d050a8f]
- Updated dependencies [b25d98a]
- Updated dependencies [a237d7f]
- Updated dependencies [4ffdebe]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [e246f06]
- Updated dependencies [a65a59b]
- Updated dependencies [b0a1df0]
- Updated dependencies [077b75f]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [45e6001]
- Updated dependencies [e46ce7b]
- Updated dependencies [a19b2a7]
- Updated dependencies [9f024d8]
- Updated dependencies [2ac0616]
- Updated dependencies [2ac0616]
- Updated dependencies [1489952]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [99e9d29]
- Updated dependencies [70cfb12]
- Updated dependencies [aa31569]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [1bf5f6e]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [af284b0]
- Updated dependencies [14a8bd2]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [1173017]
- Updated dependencies [8baeda5]
- Updated dependencies [ec749fb]
- Updated dependencies [fa26308]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [62e2b6d]
- Updated dependencies [01fafde]
- Updated dependencies [370833a]
- Updated dependencies [2f569a9]
- Updated dependencies [69147ab]
- Updated dependencies [3a734e0]
- Updated dependencies [ba5bfe9]
- Updated dependencies [26501ae]
- Updated dependencies [9112bcd]
- Updated dependencies [31e7d0b]
- Updated dependencies [94e60c0]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [cf16a0d]
- Updated dependencies [cf540a7]
- Updated dependencies [cf540a7]
- Updated dependencies [adb7910]
- Updated dependencies [f573976]
- Updated dependencies [f573976]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [4d12b23]
- Updated dependencies [ff48407]
- Updated dependencies [45bec43]
- Updated dependencies [b7a688e]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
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
  - @objectstack/core@18.0.0
  - @objectstack/objectql@18.0.0
  - @objectstack/spec@18.0.0
  - @objectstack/platform-objects@18.0.0
  - @objectstack/metadata-core@18.0.0
  - @objectstack/types@18.0.0

## 18.0.0-next.5

### Patch Changes

- Updated dependencies [fa26308]
- Updated dependencies [01fafde]
- Updated dependencies [26501ae]
- Updated dependencies [9112bcd]
- Updated dependencies [94e60c0]
- Updated dependencies [adb7910]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [4d12b23]
- Updated dependencies [ff48407]
- Updated dependencies [45bec43]
- Updated dependencies [b7a688e]
  - @objectstack/spec@18.0.0-next.5
  - @objectstack/objectql@18.0.0-next.5
  - @objectstack/metadata-core@18.0.0-next.5
  - @objectstack/platform-objects@18.0.0-next.5
  - @objectstack/core@18.0.0-next.5
  - @objectstack/types@18.0.0-next.5

## 18.0.0-next.4

### Minor Changes

- d65826f: fix: framework writes on tenant-column objects name the organization they can derive (ADR-0131 D9)
  
  Clause-②: yes (widening)
  
  A write on a tenant-column object with no organization is derived under `single` and refused under a wall (ADR-0131 D9). Before the engine stops letting such writes through, each of these producers now names the organization it can derive itself. Under `single` that is the Default Organization, which is the owner the engine would derive anyway, so no reader changes. Under a wall the row names an organization only where the producer has one. The rows it cannot attribute are written exactly as before.
  
  - **`@objectstack/plugin-auth`.** The self-registration grant (`sys_user_permission_set`) and the auth mails about a user (verification, password reset, account invitation, magic link, change-email notice → `sys_email`) read one derivable organization: the `tenancy` service's `defaultOrgId()`. Under `single` that is the Default Organization. Under a wall it is none, because the registrant belongs to no organization yet. The verification and reset mails used to persist with no organization even under `single`.
  - **`@objectstack/plugin-audit`.** An activity row (`sys_activity`) about a record with no organization of its own (a `sys_user`, a platform setting), written with no session organization (a sign-up), takes the Default Organization under `single`. The record's own organization and then the session's still win. The ledger's `tenant_id` attribution is unchanged. New optional `AuditWriterOptions.getDefaultOrganizationId()`; `AuditPlugin` wires it to the `tenancy` service.
  - **`@objectstack/service-settings`.** The `sys_secret` ciphertext and the `sys_setting_audit` history row of a `tenant` or `user` value carry that value's organization, which is the same owner as its `sys_setting` row. A `global` value's rows name none. New optional `organization_id` on `SettingsSecretStore.insert`'s row and `organizationId` on `SettingsAuditWriter.write`'s entry; the built-in writers persist them. A failed `sys_setting_audit` write is now reported at `error`, not `warn`: the settings write succeeds while its history row is lost. The first report names the consequence and the fix. `buildSettingAuditWriter`'s optional logger argument keeps every sink it accepted (none, `{}`, or one with an optional `warn`) and additionally takes a sink that carries `error`. It reports through `error` when the sink has it, else through `warn`.
  - **`@objectstack/verify`.** The RLS probe and position personas' grants (`sys_user_permission_set`, `sys_user_position`) belong to the organization the persona is a member of (the Default Organization under `single`). They used to be written with an explicit `organization_id: null`. A persona that belongs to no organization, or to several, names none.

### Patch Changes

- f7af839: Clause-②: no
  
  Setup's Diagnostics group has one audit entry, "Audit Log", and it opens the audit browser
  
  - **What changed.** `@objectstack/plugin-audit` contributed two Setup entries onto the same rows: "Audit Logs" (the `sys_audit_log` record list) and "Audit Log Browser" (the console's `audit:log` page). It now contributes one, "Audit Log", which opens the browser. The browser filters by action, object, actor and date, offers the record list's views (Writes, Auth, Record Views, …) as presets, and links to the record list ("Open as list"). Those two parts of the page ship in the console this release pins.
  - **Ids.** The entry keeps the id `nav_audit_logs`, so a sidebar pin a user set on "Audit Logs" stays on the new entry. The id `nav_audit_log_browser` is no longer served; a pin set on it no longer shows, and the user can pin "Audit Log" instead.
  - **Labels.** `@objectstack/platform-objects` serves the entry's label in the four shipped locales (Audit Log, 审计日志, 監査ログ, Registro de auditoría), and drops the "Audit Log Browser" label.
  - **Unchanged.** The `sys_audit_log` object, its list views, its routes and its data API answer as before. The record list is no longer an entry in Setup's menu, so the ⌘K palette's record search in Setup no longer searches audit rows.
- 62c4441: Clause-②: no
  
  fix(plugin-audit): a read of the activity stream, the compliance ledger or comments that names its parent objects writes one parent-record branch per named object, not one per registered object
  
  - **What changed.** The parent-record read gate on `sys_activity`, `sys_audit_log` and `sys_comment` ANDs one branch per parent object into every read: a `ReadableIds` leaf, or the bounded probe for an on-behalf-of caller, a middleware-narrowed parent or a parent on another datasource. It wrote one for every registered object, whatever the read asked for. When the read's own `where` names the objects its rows are about (`object_name` as a plain value, `$eq` or `$in` of machine names, at the top level or inside a top-level `$and`), the gate now writes branches for those objects only, and the bounded probe pre-scans only the named objects of its classes, or does not run. The activity stream's withheld-update rule, which wrote one branch per enumerated object too, narrows the same way.
  - **What it costs now.** Measured on SQLite with 148 registered objects: a newest-first 20-row activity read filtered to 3 objects went from a 711.8 KB statement with 2,629 bindings to 14.9 KB with 60, for the rows and again for the total, and its two probe pre-scans no longer run.
  - **Unchanged:** the rows, the totals and the grouped counts every reader is served. A read of any other shape (no `object_name` filter, an `$or`, a `$not`, another operator, a value that is not a machine name) keeps every branch, as before. No export, option or stored shape changes.
  - **One failure mode is gone:** a leaf or a probe for an object the read does not name is no longer composed or run, so a refusal composing it, or a failing pre-scan for it, no longer fails or denies that read.
- 77e9f79: fix(plugin-audit): an activity summary written right after a workspace language change is stored in the new language, not the old one
  
  Clause-②: no (no export, option key, signature or schema changes; the held write locale is retired sooner, and the option docs say when)
  
  - **What was wrong.** The audit writer held the write locale for each tenant/user scope for 30 seconds, and nothing retired it when the `localization.locale` setting changed. A `sys_activity.summary` line is stored once, at write time, so every audited write in that window (a user's create, a seed publish) kept the old language for good.
  - **What changes.** A write to `sys_setting` or `sys_platform_setting` through the engine now retires every held write locale. That covers a change made through the settings API, which persists through the engine, and a direct row write such as a seeder's, which emits no settings event. These are the same writes that retire `resolveLocalizationContext`'s own cache. A lookup still in flight when such a write lands is not held. The 30-second bound stays for what the writer cannot see: the storage behind a host `getLocale` resolver, and a settings write on another node.
  - **Unchanged:** the host `getLocale` resolver is still asked first, and a write with no settings change between it and the last one is still answered from the held locale, without a settings read.
- 538f923: fix: an activity row is written only when an organization is derivable, never with a NULL organization, and the v18 ownership ceremony deletes the existing NULL activity rows it cannot attribute (ADR-0131 D9)
  
  Clause-②: no
  
  - **`@objectstack/plugin-audit`.** The audit writer's activity mirror (`sys_activity`) takes its organization from the record, then from the acting session, then from the `tenancy` service's Default Organization under `single`. When none of them names one, the mirror now writes no activity row at all. Before, it wrote a row with `organization_id` NULL. Under a wall that row was readable by no organization member. The change is still recorded: the compliance ledger row (`sys_audit_log`) is written as before, with its `tenant_id` attribution. Under `single` the Default Organization is always derivable, so nothing changes there. A record that names its organization keeps its activity row, with that organization.
  - **`@objectstack/cli`.** `os migrate organization-ownership` still attributes a NULL `sys_activity` row when its record carries an organization. On a walled database (any posture but `single`), the mirror-deletion step now deletes the NULL rows no anchor attributes, such as activity about a sign-up's `sys_user`. Before, those rows were reported as unattributable and held certification. They are 14-day telemetry that the mirror no longer writes, and `sys_audit_log` keeps each change. The plan counts them as the departure `underivable-activity`, and warns before the first write that `--apply` deletes them. The apply report lists the count as the table's `deleted`. Under `single` the Default Organization takes these rows, as before, and nothing is deleted.
- Updated dependencies [b2e7870]
- Updated dependencies [eebaf3b]
- Updated dependencies [194a42d]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [f5ef054]
- Updated dependencies [f7af839]
- Updated dependencies [a237d7f]
- Updated dependencies [b0a1df0]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [e46ce7b]
- Updated dependencies [a19b2a7]
- Updated dependencies [2ac0616]
- Updated dependencies [2ac0616]
- Updated dependencies [1489952]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [99e9d29]
- Updated dependencies [70cfb12]
- Updated dependencies [aa31569]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [1bf5f6e]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [af284b0]
- Updated dependencies [14a8bd2]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [1173017]
- Updated dependencies [8baeda5]
- Updated dependencies [ec749fb]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [62e2b6d]
- Updated dependencies [370833a]
- Updated dependencies [2f569a9]
- Updated dependencies [69147ab]
- Updated dependencies [3a734e0]
- Updated dependencies [ba5bfe9]
- Updated dependencies [31e7d0b]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [cf16a0d]
- Updated dependencies [cf540a7]
- Updated dependencies [cf540a7]
- Updated dependencies [f573976]
- Updated dependencies [f573976]
  - @objectstack/core@18.0.0-next.4
  - @objectstack/objectql@18.0.0-next.4
  - @objectstack/spec@18.0.0-next.4
  - @objectstack/platform-objects@18.0.0-next.4
  - @objectstack/metadata-core@18.0.0-next.4
  - @objectstack/types@18.0.0-next.4

## 18.0.0-next.3

### Minor Changes

- 5b6c257: feat(plugin-audit): `sys_activity` rows carry two writer-stamped read-rule columns, and the withheld-row rule is a predicate over them, with no SYSTEM pre-scan (ADR-0139 E6)
  
  **Run `os migrate activity-changed-fields --apply` at once after upgrading.** After the upgrade, and until it runs, the `sys_activity` rows written before the upgrade carry no stamp and are withheld from every non-system reader: activity feeds, the header bell and record timelines show only the rows written since the upgrade. The door is `os migrate activity-changed-fields`, dry run by default, `--apply` to write, idempotent, and it stamps both columns in one run. Its flags are `os migrate audit-metadata-bodies`'s, one for one (`--database-url`, `--apply`, `--yes`, `--force`, `--json`). The columns arrive with the upgraded deployment's schema sync, which an `--apply` run performs itself; a dry run against a database no upgraded process has opened cannot read them and exits `1`.
  
  Clause-②: yes
  
  `sys_activity` gains two columns, stamped at write time by one derivation (`planActivityStamp`): the CRUD mirror stamps its own rows, and a `sys_activity` before-insert hook stamps every row any other writer inserts (an app's own server action, the seed loader), over whatever value that writer sent.
  
  - `changed_fields` (`tags`) — the key set of the recorded change: for an update, every field its recorded `old` / `new` values name; `[]` for a create, a delete, a note, or an update that touched only `internal` fields. It is served narrowed to the fields the reader is served.
  - `milestone_key` (`text`) — for a fired activity milestone, one sorted, comma-joined key of every field the object's `activityMilestones` declaration watched when it fired; `null` for every other row. It is never served.
  
  The withheld-row rule is now a WHERE over those two columns, one branch per parent object, on `find`, `findOne`, `count` and `aggregate`. It reads no row, so the 2,000-row SYSTEM pre-scan and its window are gone: a broad read of the stream is served every row the caller may read, with a true `total`. What the rule withholds:
  
  - an update row whose `changed_fields` is non-empty and names no field the reader is served (unchanged);
  - a fired milestone row, unless its key equals the key of the object's CURRENT `activityMilestones` declaration and the reader is served every field that declaration watches. **The cost:** a milestone row written under an earlier declaration, or naming a since-removed field, is withheld from every non-exempt reader until retention ages it out (14 days declared; `lifecycle.retention_overrides` may lengthen it);
  - an unstamped row, from every non-system reader: one at rest from before the upgrade until the backfill stamps it, and one the planner cannot judge (a milestone row naming no readable watched-field list), which stays unstamped.
  
  The parent-field query guard covers both columns as it covers `metadata`: a reader withheld any field of the parent is refused a filter, sort, group or aggregate over `changed_fields` or `milestone_key` (`PERMISSION_DENIED` / 403).
  
  `@objectstack/plugin-audit` exports the backfill, `backfillActivityChangedFields` (with `ACTIVITY_BACKFILL_PAGE_SIZE` and its report and engine types), and the planner, `planActivityStamp` (with `ACTIVITY_CHANGED_FIELDS_COLUMN`, `ACTIVITY_MILESTONE_KEY_COLUMN` and `ActivityStamp`). Inside the module (none of it is exported from the package), `computeWithheldUpdateFilter` keeps its name and now builds the predicate, `isWithheldOnlyUpdate` keeps its name as the update half over `changed_fields`, and `isWithheldMilestone` / `isWithheldRow` are gone with the pre-scan they judged for.
- 67e8792: feat(plugin-audit): `sys_comment` rows carry a writer-stamped parent pair, `object_name` + `record_id`, and the comment-thread read gate narrows by it with one `ReadableIds` leaf per parent object, with no pre-scan (ADR-0139 E7)
  
  **Run `os migrate comment-parent-pair --apply` at once after upgrading.** After the upgrade, and until it runs, the `sys_comment` rows written before the upgrade carry no pair, and the read gate answers them as it answered every comment before: by a SYSTEM pre-scan of at most 2,000 candidate rows per read, fail closed. So a broad comment list — one not scoped to a single record's thread — can omit comments the reader may see, and its `total` agrees with the short list; a record's own comment thread is unaffected. The door is `os migrate comment-parent-pair`, dry run by default, `--apply` to write, idempotent, and it stamps both columns in one run, keeping each row's `updated_at`. Its flags are `os migrate activity-changed-fields`'s, one for one (`--database-url`, `--apply`, `--yes`, `--force`, `--json`). The columns arrive with the upgraded deployment's schema sync, which an `--apply` run performs itself; a dry run against a database no upgraded process has opened cannot read them and exits `1`.
  
  Clause-②: yes
  
  `sys_comment` gains two `readonly` text columns and an index over them. They are derived from `thread_id` (`{object}:{record_id}`, split on the first colon) by one planner, `planCommentParentPair`, and `thread_id` stays the key authors write: nothing changes for a writer. A `sys_comment` before-insert hook stamps every inserted row, whoever writes it, over whatever value the writer sent; an update that names `thread_id` (a re-point) is re-stamped from it; and an update that names either column without a thread has the pair re-derived from the row's stored thread, for every caller — a historical import (`preserveAudit`) included, where the engine's update-side `readonly` strip keeps a value — so no writer's value for either column lands. A multi-row update that names either column without a thread is refused whole (`VALIDATION_ERROR` / 400, nothing written) when its rows' threads name different records, since one write cannot store each row's own pair; over rows sharing one thread it stores that thread's pair. A thread that names no record stamps `null` / `null`, and such a comment stays hidden from every non-system reader, as before.
  
  The comment-thread read gate (`installCommentReadVisibility`) is now the parent-record gate the activity stream and the compliance ledger use, over the comment's own pair: one branch `{ object_name: P, record_id: { $in: ReadableIds.of(P) } }` per registered object other than `sys_comment`, ORed and ANDed into the read's `where`, on `find`, `findOne`, `count` and `aggregate`. A broad comment read is served every comment the reader may read, on any table size, with a true `total`. What keeps the bounded 2,000-row fail-closed probe, chosen up front by name, never by catching a refusal:
  
  - ADR-0139 D5's three classes: a delegated (on-behalf-of) caller (the whole read); a parent narrowed by an object-scoped read middleware (`sys_attachment`, `sys_comment_reaction`, `sys_approval_request`, …); a parent bound to another datasource;
  - a security service that answers no `canReadObject`, or none at all (no leaf is written without it), and an engine that cannot classify a parent — each sends the whole read to the probe and is said once;
  - a row with no stamped pair (until the backfill reaches it): probed by its `thread_id`, restricted to rows with no pair, never leafed;
  - a composition whose registered `sys_comment` declares no pair: the thread probe over every row, said once.
  
  **The cost:** a deployment whose driver compiles no `ReadableIds` leaf — `driver-mongodb`, until ADR-0139's O3 — now fails a non-system comment read with `INTERNAL_ERROR` / 500 naming the driver in the log, as the activity, ledger and attachment reads already do (ADR-0139 D3); the gate does not catch that refusal into an empty list.
  
  Comment reactions are unchanged: their only parent is `sys_comment`, which this gate narrows by an object-scoped middleware, so the reaction gate keeps the bounded probe (ADR-0139 D5.2).
  
  `installCommentReadVisibility` takes an optional third argument, the security source whose `canReadObject` admits a leaf (`ParentObjectReadAdmissionSource`); without it every comment read is the bounded probe, as before. Its first parameter widens from `CommentAccessEngine` to `ParentRecordGateEngine` (`CommentAccessEngine` plus three optional members: a registry view, `hasObjectMiddleware` and `resolveEffectiveDatasource`); every existing caller's engine still satisfies it. Both types reach the published declaration through that signature. `CommentAccessEngine` gains an optional `getSchema`. `@objectstack/plugin-audit` exports the backfill, `backfillCommentParentPair` (with `COMMENT_PARENT_PAIR_BACKFILL_PAGE_SIZE` and its report and engine types), the planner `planCommentParentPair` (with `COMMENT_PARENT_OBJECT_COLUMN`, `COMMENT_PARENT_RECORD_COLUMN` and the `CommentParentPair` type).

### Patch Changes

- 94114c1: fix(plugin-audit): the audit ledger no longer records a user's own writes to their own UI-state row (`sys_user_preference`). A deployment that exports `sys_audit_log` to a SIEM or a compliance archive stops receiving those rows from this release on, and nothing else tells that consumer.
  
  Clause-②: no
  
  The console saves a user's list preferences, recent items, favourites and palette recents as that user's own `sys_user_preference` rows, one write per click. Each write landed an `update` row in `sys_audit_log`, so Setup's Audit Logs opened on a run of one user's clicks, and the System Overview's "Events by User" chart counted them.
  
  - **What changed.** When the acting user is the row's owner (`user_id`) on both sides of the write, the audit writer records neither the `sys_audit_log` row nor the `sys_activity` row. It already skipped the activity row for such a write; it now skips the ledger row by the same test. A create, an update and a delete are all covered.
  - **What is still recorded.** Every other actor's write to the same rows: an administrator editing someone's preferences from Setup, a system write with no user, and a write that moves a row to another owner. `sys_user_preference` is not an excluded object, and every other object is unchanged.
  - **Nothing to migrate.** Rows already in `sys_audit_log` stay.
  
  The list of per-user UI-state objects is closed and declared inside the plugin, and today holds one object, `sys_user_preference`. No metadata key adds an object to it.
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
- Updated dependencies [abb6df0]
- Updated dependencies [8776119]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9cb9d95]
- Updated dependencies [f846cc2]
- Updated dependencies [30ce56e]
- Updated dependencies [2e0e451]
- Updated dependencies [df2c551]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [77efc66]
- Updated dependencies [6422da5]
- Updated dependencies [8f4260f]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [bbdfc05]
- Updated dependencies [a33f3d5]
- Updated dependencies [d050a8f]
- Updated dependencies [b25d98a]
- Updated dependencies [4ffdebe]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [e246f06]
- Updated dependencies [a65a59b]
- Updated dependencies [077b75f]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [45e6001]
- Updated dependencies [9f024d8]
  - @objectstack/spec@18.0.0-next.3
  - @objectstack/metadata-core@18.0.0-next.3
  - @objectstack/objectql@18.0.0-next.3
  - @objectstack/platform-objects@18.0.0-next.3
  - @objectstack/core@18.0.0-next.3
  - @objectstack/types@18.0.0-next.3

## 18.0.0-next.2

### Minor Changes

- 69351e9: feat(plugin-audit): the `sys_activity` and `sys_audit_log` read gates write one `ReadableIds` leaf per parent object and do no pre-scan, so a broad read is judged over every row, not a 2,000-row window (ADR-0139 D4, D5)
  
  Clause-②: no
  
  Both gates serve a row only when the caller may read the record it is about. Until now each read first scanned at most 2,000 candidate rows as the system, then asked which of those rows' parent records the caller could read. Past that window the gate failed closed: the unscanned rows were left out, the list's `total` agreed with the short answer, and a warning said so.
  
  Each gate now writes one branch per object the metadata registry holds (outside the audit writer's excluded objects and the gated object itself): `{ object_name: P, record_id: { $in: ReadableIds.of(P) } }`. The engine composes the leaf from the security service's `canReadObject` and `getReadFilter` for `P`, and the SQL drivers evaluate it as one subquery against `P`'s table, inside their own tenant wall. A list, its `total` and a grouped count are each one statement over every row the caller may read. A parent object the caller may not read is answered with no rows, without reading it as the caller, so no denial is logged for it.
  
  What a reader sees:
  
  - `sys_audit_log`: a broad read is served every row about a record the caller may read, and every row about no record, with a true `total`, whatever the table size. The rows about no record (`config_change`, `import`, `platform_admin_standing_change`, an auth event with no session) are now a filter on the ledger's own columns rather than a list of ids the scan saw. A holder of `view_all_audit_log` is still not narrowed. A row about a session is still served when that session is readable.
  - `sys_activity`: the gate itself has no window any more, but the stream's withheld-update rule still pre-scans 2,000 rows as the system, so a broad read stays bounded by that rule until it becomes a predicate (ADR-0139 E6). A read about one record is unchanged.
  - Three classes still read through the bounded probe, chosen before any leaf is written: a delegated (on-behalf-of) caller; a parent an object-scoped read middleware narrows (for example `sys_attachment`, `sys_comment_reaction`, `sys_approval_request` and the settings objects); and a parent bound to another datasource than the gated object, which covers every parent on a deployment that registers the `telemetry` datasource. The whole read also stays on the probe when the security service offers no `canReadObject`, or when none is registered, as before.
  - On a driver that does not compile the leaf (`driver-mongodb`), a read of either object now fails with `INTERNAL_ERROR` / 500 naming the driver and the leaf, instead of serving a capped list. The gates do not turn that refusal into an empty answer. This is ADR-0139's ruled behaviour until a pipeline form is measured for that driver.

### Patch Changes

- 94924e0: fix(plugin-audit): the `sys_activity` and `sys_audit_log` read gates skip a parent object the caller cannot read without reading it, so the security plugin no longer logs a denial for each skipped object
  
  Clause-②: no
  
  Both gates serve a row only when the caller can read the record it is about. They decide that once per parent object the query's rows name, by reading that object as the caller. For every object the caller holds no object-level read on, plugin-security refused that read and logged `[Security] Access denied` at WARN: one line per object per read, and again for the list's `total`. The console header's activity feed reads `sys_activity` on every page view, so every non-admin page view logged a line for each platform object the stream names (`sys_migration`, `sys_platform_setting`, `sys_user_permission_set`, and others), and real denials were buried among them.
  
  Each gate now asks the security service's `canReadObject` first, with the caller's own context. That is the security middleware's own object-level read check, and it answers without logging. The gate then reads only the objects it admits. An object it refuses contributes no rows, exactly as its refused read did before, so every caller is served the same rows, with the same `total`, as before. A caller's own read of such an object is still refused and still logged, once.
  
  The check can only exclude objects. An admitted object is still read as the caller, and that read still decides row scope, sharing and RLS. If `canReadObject` throws, or answers anything other than `true`, that object's rows are excluded and the gate logs a warning naming the object. On a deployment without the security plugin, or with a security service that does not offer `canReadObject`, every parent object is read as the caller, as before.
- Updated dependencies [0d3ea29]
- Updated dependencies [f9b4217]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [584e737]
- Updated dependencies [301eec6]
- Updated dependencies [5547ad4]
- Updated dependencies [0f05907]
- Updated dependencies [086fa46]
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
- Updated dependencies [daafae6]
- Updated dependencies [3f0a307]
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [57994c3]
- Updated dependencies [989aa48]
- Updated dependencies [23e689d]
- Updated dependencies [bc0538a]
- Updated dependencies [d176b0a]
- Updated dependencies [c5dd7fc]
- Updated dependencies [c2bb302]
- Updated dependencies [4feb2d0]
- Updated dependencies [1ac24f2]
- Updated dependencies [30c33e3]
- Updated dependencies [462dff3]
- Updated dependencies [8044f4d]
- Updated dependencies [cd86e41]
- Updated dependencies [c03077e]
- Updated dependencies [3bc407d]
- Updated dependencies [76560a1]
- Updated dependencies [069fd40]
- Updated dependencies [941c78a]
  - @objectstack/platform-objects@18.0.0-next.2
  - @objectstack/spec@18.0.0-next.2
  - @objectstack/core@18.0.0-next.2
  - @objectstack/objectql@18.0.0-next.2
  - @objectstack/metadata-core@18.0.0-next.2
  - @objectstack/types@18.0.0-next.2

## 18.0.0-next.1

### Patch Changes

- Updated dependencies [dac99c2]
- Updated dependencies [66949b7]
- Updated dependencies [7958bdf]
- Updated dependencies [87e902d]
- Updated dependencies [777eed2]
- Updated dependencies [ed03834]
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
- Updated dependencies [3c1a046]
- Updated dependencies [37510aa]
- Updated dependencies [c857a93]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [572ecfb]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [24e064f]
- Updated dependencies [5e725b8]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [775ed65]
- Updated dependencies [e4ec6ec]
- Updated dependencies [325a92e]
  - @objectstack/spec@18.0.0-next.1
  - @objectstack/platform-objects@18.0.0-next.1
  - @objectstack/core@18.0.0-next.1
  - @objectstack/objectql@18.0.0-next.1
  - @objectstack/types@18.0.0-next.1
  - @objectstack/metadata-core@18.0.0-next.1

## 18.0.0-next.0

### Minor Changes

- 6729e10: feat(plugin-audit,plugin-security)!: the compliance ledger `sys_audit_log` loses its injected organization column; the organization a row is about stays in `tenant_id`, and an organization reader is scoped on it by a platform row policy (ADR-0131 D7)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered sys-audit-log-organization-column-retired -->
  
  **BREAKING**, shipped as `minor` under the repo's convention for breaking changes on this line.
  
  Some ledger rows are about deployment-level actions no organization owns: a change of platform-administrator standing at boot, a change to a global setting, plugin-auth's administrative user writes. An injected organization column made the tenant wall the ledger's anchor, so under a walled posture those rows were hidden from every reader, platform administrators included. ADR-0131 D7 takes the column off: the ledger is governed by object permission, and the organization a row is about is the plain attribution field `tenant_id`, which the tenant-field resolver does not claim.
  
  - **`sys_audit_log`** (`@objectstack/plugin-audit`) declares `systemFields: { tenant: false }`, so the registry injects no `organization_id` and a new table is provisioned without it. `tenant_id` (a lookup to `sys_organization`) is unchanged and is the only organization column. The record mirror, the record-view writer and the sign-in writer stamp it as before and no longer stamp `organization_id`. A write that still names `organization_id` on the ledger is refused `INVALID_FIELD`, and a filter on it `INVALID_FILTER`.
  - **The read scope** (`@objectstack/plugin-security`, the shipped permission sets): a platform row policy, `sys_audit_log_org` (`tenant_id == current_user.organization_id`), in `organization_admin` (and its no-bypass variant), `member_default` and `viewer_readonly`. `organization_admin` also names `sys_audit_log` explicitly, read only and without `viewAllRecords` / `modifyAllRecords`: its wildcard's superuser bypass would otherwise skip the policy on an object with no tenant column. Under an organization wall an organization administrator or viewer reads the rows about its active organization; a platform administrator (`admin_full_access`) reads every row, the rows about no organization included. Under `single` the policy is stripped by provenance (ADR-0105 D3), as every platform tenant policy is.
  - **`config_change` rows** (`@objectstack/service-settings`): a GLOBAL-scope settings change is about no organization, so its ledger row carries no `tenant_id`, whatever organization the writing session had active. Tenant- and user-scope changes keep the writer's organization. The settings writer and plugin-security's platform-admin standing writer no longer probe for or stamp `organization_id`.
  - **Retention** (`@objectstack/objectql`): a tenant-scope `lifecycle.retention_overrides` window on `sys_audit_log` partitions the reaper's and the archiver's passes on `tenant_id`, and the global pass keeps the rows with no `tenant_id`.
  - **`view_all_audit_log`**: its description (`@objectstack/spec/security`) now names the row scope it does not lift; the capability still lifts only the parent-record read gate.
  
  **What moves for consumers.**
  
  - **Authored references.** A filter, list-view column, report grouping, formula or seed key that names `organization_id` on `sys_audit_log` names `tenant_id` instead; the two held the same value on every row a writer wrote.
  - **Who reads what, under a wall.** A platform administrator now also reads the rows about no organization, global settings changes included. An organization administrator reads exactly its active organization's rows. Under the `group` posture an organization reader is scoped to the ACTIVE organization's rows, not the union of its memberships. A permission set an application ships that grants `viewAllRecords` on the ledger (directly or through a wildcard) skips the row policy, as it skips Layer 1 on every object the wall does not cover.
  - **Who reads what, under `single`.** The row policy is stripped under `single` (ADR-0105 D3), as every platform tenant policy is. So a deployment that holds more than one organization under `single` serves every organization's ledger rows to every ledger reader. The remedy is a walled posture.
  - **Existing databases — nothing moves automatically** (ADR-0131 D14). Schema sync is additive: the physical `organization_id` column stays and the boot drift report names it orphaned. The v18 upgrade ceremony confirms its values equal `tenant_id` and drops it (`os migrate apply --allow-destructive`), reporting any row where they differ.
- 3599fef: `AuditPluginOptions` gains `getLocale`, an optional host locale resolver asked before the settings-derived locale, so a multi-organization host can write each organization's activity summaries in its language
  
  Clause-②: yes (widening)
  
  - **The option.** `new AuditPlugin({ getLocale })`, where `getLocale` is `(tenantId?: string, userId?: string) => string | undefined | Promise<string | undefined>`. It picks the language of `sys_activity.summary` and of the @mention notification title the plugin emits, and is called with the write's organization and user (for an @mention title, the mentioned recipient).
  - **Precedence: host first, settings second.** An answer that is a well-formed BCP-47 tag is used, in its canonical form (`zh-cn` → `zh-CN`). `undefined`, `null` or a blank string falls back to the settings-derived `localization.locale` (ADR-0053) the plugin used before this option. So do a malformed answer (`zh_CN`, a non-string) and a throw or rejected promise; each of those two faults is logged once at `warn`, and neither fails the audited write. There is no other locale source.
  - **Without the option, nothing changes.** The settings-derived locale stays the only source, as before.
  - The locale only picks the message catalog, and a summary is rendered once, when its row is written. Rows already written keep their text.
- ce3d0ad: fix(service-storage,plugin-audit)!: the `sys_attachment` and `sys_comment` parent gates judge a `controlled_by_parent` parent through its master, so a member can no longer attach files to, or delete other people's files or comments from, a child record they may not edit
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling or stored shape is removed, renamed or re-shaped, and no stored row is read, rewritten, converted or dropped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is a runtime accept set: the attachment parent gate (attach, the update and delete row rule, the re-point) and the comment moderation gate now refuse a write on a controlled_by_parent parent whose master the caller may not edit. The remedy is an access decision the app owner makes on the master record, not a rewrite. The two exported port types (AttachmentSharingLike, CommentSharingLike) now pick the sharing service's tri-state member instead of its two-state projection; the registered sharing service serves both, and a hand-written double meets the compiler at its own call site. The other categories are closed on facts: both bumped packages publish (not unpublished); no ADR-0087 id covers these paths and this diff adds none (not registered / already-registered); and the port types were concretely typed before, not erased (not type-surface-only). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes. It follows ADR-0055.
  
  **What stops being accepted.**
  
  - A `controlled_by_parent` record takes its access from its MASTER. Record sharing does not enforce on it, so the sharing service's edit verdict abstains on every such record, and both gates used to take that abstention as permission. A member holding the `sys_attachment` create or delete bit, or the `sys_comment` delete bit, could therefore attach files to, and delete other people's files and comments from, every master-detail child record of the organization. That included records whose own `PATCH` refuses the member, and records the member cannot read.
  - Both gates now ask the sharing service's tri-state `checkEdit`. `allow` admits and `deny` refuses, as before. On an abstention they ask the security service's master-detail write check (`ISecurityService.checkControlledByParentWrite`), which is the answer a by-id update of the parent gets. Its `allow` and `not_applicable` admit. Its `deny` refuses, and so does an `unresolvable` outcome: a broken master-detail declaration, a record that does not exist, or an empty master reference. A datasource fault propagates with its `503`.
  - The refusals keep today's envelopes. An attach or a re-point answers `403 ATTACHMENT_PARENT_ACCESS`. A delete of another user's file answers `403 ATTACHMENT_DELETE_DENIED`, and an update of it answers `403 RECORD_NOT_ACCESSIBLE`. A delete or update of another user's comment answers `403 RECORD_NOT_ACCESSIBLE`. A caller who cannot read the parent still gets the not-visible `403 PERMISSION_DENIED`.
  
  **What is unchanged.** An uploader still deletes their own file, and an author still deletes their own comment. Posting a comment still needs only read access to the record. A parent that is not `controlled_by_parent` is judged exactly as before, and a `public_read_write` parent still admits every member. A kernel whose security service does not serve the master-detail write check composes no master check, and there the gates admit on the abstention as before, which is also what the parent's own update gets.
  
  **What changes for you.** A member who was attaching or moderating on a child record through this gap now gets the refusal above. To give them that access, grant them edit access on the MASTER record: ownership of it, an `edit`-level record share, the `modifyAllRecords` bypass on the master object, or an app-authored `update` row-level security policy on the master that admits the row. Then their `PATCH` of the child and their attachment and moderation rights on it agree. The port types `AttachmentSharingLike` and `CommentSharingLike` now pick `checkEdit` rather than `canEdit`. The registered sharing service serves both, so a caller passing it is unaffected. `installAttachmentAccessHooks` and `installCommentAccessHooks` take an optional trailing resolver for the security service (new port types `AttachmentSecurityLike` and `CommentSecurityLike`). The two plugins pass it themselves.
- 29a163f: `sys_comment_reaction`: an emoji reaction to a comment is now the reacting user's own record, one row per comment, emoji and user
  
  Clause-②: yes (widening)
  
  - **The object.** `@objectstack/plugin-audit` registers `sys_comment_reaction` beside `sys_comment`. A row holds `comment_id` (the reacted comment's id), `emoji` (the character sequence, at most 64 characters) and `user_id` (the user who reacted). The data API offers `get`, `list`, `create`, `delete` and `bulk` on it, so `createMany`, `deleteMany` and `/batch` creates and deletes work too. It offers no `update`, so `updateMany` stays refused: a reaction is removed and made again, not edited. Every row of a batch meets the same rules as a single write.
  - **Who may read it.** A reaction is readable exactly when its comment is. Every read of the object (`find`, `findOne`, `count`, `aggregate`, and so the list total) is narrowed to the rows whose comment the caller can read, decided by a read of those comments under the caller's own context. A reaction whose comment was deleted is read by nobody.
  - **Who may write it.** A caller reacts only to a comment it can read; on any other comment, including one that does not exist, the create is refused with `403 RECORD_NOT_ACCESSIBLE`. `user_id` is set from the signed-in user, and a value the client sends is replaced; a session with no user is refused. A member deletes their own reaction, and not another member's, by the platform's own-record rule (`owner_only_deletes`). The author-only edit rule on `sys_comment` is unchanged: reacting no longer writes the comment's row.
  - **One row per reaction.** `(comment_id, emoji, user_id)` is unique within an organization. Two members reacting at once write two rows. The same reaction a second time is refused, and the data API answers `409 UNIQUE_VIOLATION`.
  - **Reading reactions for a feed.** Read the reactions of the comments on screen in one request, `comment_id` `$in` those ids, and group the rows by comment and emoji. Nothing is stored or computed on the comment row.
  - **Granting it.** The object's create, read and delete bits come from a permission set, as `sys_comment`'s do. The `everyone`-bound baseline (`member_default`) grants nothing on it.
  - **`@objectstack/spec`: the platform object registry lists it.** `PLATFORM_OBJECTS_BY_PACKAGE['plugin-audit']` now includes `sys_comment_reaction`, and so do `PLATFORM_PROVIDED_OBJECT_NAMES` and `isPlatformProvidedObjectName`. A stack that references the object is no longer reported as naming an unknown platform object. This is the only change in the package.
  - **`sys_comment.reactions` is unchanged in this release.** The column is still declared and still written by clients that write it. It is retired separately, and `os migrate comment-reactions` converts the reactions stored in it into records.
- 9963322: feat(plugin-audit)!: `sys_comment.reactions` retires; an emoji reaction lives only in `sys_comment_reaction`, and reactions stored in the old column are converted into `sys_comment_reaction` records by `os migrate comment-reactions`
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered sys-comment-reactions-column-retired -->
  
  **BREAKING**, shipped as `minor` under the repo's convention for breaking changes on this line.
  
  **Existing emoji reactions stored in `sys_comment.reactions` survive the upgrade.** They stay in the column, which no screen or API returns, until `os migrate comment-reactions` converts them into `sys_comment_reaction` records, and `os migrate apply --allow-destructive` drops the column only after that conversion is verified (see *Existing databases* below). Reactions now live in `sys_comment_reaction`, one row per comment, emoji and user, the reacting user's own record. Where the entry that introduces `sys_comment_reaction` says the column is unchanged, this entry supersedes it: the column retires.
  
  - **`sys_comment`** (`@objectstack/plugin-audit`) no longer declares `reactions`. Nothing takes its place on the comment row: no stored aggregate, and no block computed on read. Its label leaves the four generated translation bundles.
  - **The data door refuses the field.** A create or an update of a comment that still carries `reactions`, and a list filter on it, answer `400 INVALID_FIELD` naming the field, and nothing is written. The rest of the payload is not applied either. A read of a comment no longer returns `reactions`.
  - **`@objectstack/spec`**: the protocol-18 step of the ADR-0087 migration chain gains the semantic entry `sys-comment-reactions-column-retired`, so `os migrate meta` and the upgrade guide carry the prescription below.
  
  **What moves for consumers.**
  
  | You wrote | Write instead |
  |:---|:---|
  | `sys_comment.reactions` read as a map of emoji to user ids | one read of `sys_comment_reaction` for the comments on screen (`comment_id` `$in` their ids), grouped by comment and emoji |
  | an update of `sys_comment` that rewrites `reactions` to add or remove a user | create the user's own `sys_comment_reaction` row (`comment_id`, `emoji`) to react; delete that row to un-react |
  | `reactions` in a seed row, filter or list-view column on `sys_comment` | delete it |
  
  An application that shows reactions grants `sys_comment_reaction` read, create and delete beside its `sys_comment` grant; without it a member cannot react. The console's record chatter already reads and writes `sys_comment_reaction` rows wherever the deployment declares that object, as this framework does.
  
  **Existing databases — nothing moves automatically.** Schema sync is additive: the physical `reactions` column stays with the values it holds, the boot drift report names it orphaned (`sys_comment.reactions: column exists in the database but not in metadata`), and the boot is otherwise clean. The data door neither returns nor accepts the column. Convert first, then drop. `os migrate comment-reactions` previews the conversion and writes nothing; `os migrate comment-reactions --apply` turns each stored (comment, emoji, user) into that user's own `sys_comment_reaction` record, in the comment's organization, lists every stored value it cannot read instead of guessing at it, and records the run verified once every stored value has read and converted. A re-run converts nothing twice. Only then does `os migrate apply --allow-destructive`, run with the audit plugin composed (an auth secret resolves), drop the column; before a verified run is recorded it refuses the drop and exits `1`, because the drop would delete the reactions.
- 896a434: fix(plugin-approvals,plugin-audit)!: a lookup target's title is read only when the TARGET object's declared exposure serves `get` — the approvals inbox's `payload_display` and the activity summary (#22738)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, export or stored shape is removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is two served titles: each stops naming a lookup's target object whose existing `enable` declaration already refuses `get` on every data route, and the remedy is the declaration the author already wrote. The other categories are closed on facts: both packages publish (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and no exported declaration is removed or narrowed (not runtime-interface-only or type-surface-only). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  The data routes judge an object's `enable` block through the spec's one exposure decision (`apiExposureDenialReason` / `canServeApiOperation`), and the data door's `$expand` and the dataset door's labels already ask it of a lookup's TARGET. Two more reads follow a lookup to its target's title under a system context and never asked it.
  
  **FROM.** For an administrator and a member alike:
  
  - **Approvals inbox** (`@objectstack/plugin-approvals`): `GET /api/v1/approvals/requests` and `GET /api/v1/approvals/requests/:id` carried, in `payload_display`, the title of a snapshot lookup's target whose declaration refuses `get`.
  - **Activity summary** (`@objectstack/plugin-audit`): an update's tracked-change summary, and a fired milestone's summary, named such a target's records by title in the `sys_activity` row served by `GET /api/v1/data/sys_activity`.
  
  **TO.** Each title read first asks the decision of the TARGET object, for `get` (turning an id into the record it names, the read `GET /api/v1/data/:target/:id` performs):
  
  - A refused target is not read. The inbox carries no `payload_display` entry for that key, so the snapshot's stored id stands, which is what a deleted target already answers. The activity summary names the record by its stored id, which is what an unresolvable reference already answers.
  - A declaration that cannot be read withholds the title too (fail-closed, at `warn`).
  - Only activity rows written from now on change. A written row is a snapshot and is never rewritten, and no other activity column changes.
  
  A target declaring `apiEnabled: false`, the deny-all `apiMethods: []`, or a whitelist without `get` (for example `['list']`) is withheld; a target with no `enable` block, or a whitelist that grants `get`, is served exactly as before. The decision takes no caller.
  
  **Measured producers.** Read on `origin/main` `bf515e724d` over every non-test `.ts` source under `packages/` and `examples/`: ten objects refuse `get` by declaration, and exactly one lookup points into any of them, from an object that is itself `apiEnabled: false` (control: 88 lookups into `sys_user`). So no shipped object's served title changes. Deployed and cloud-held object definitions were NOT MEASURED.
- dc93781: `sys_comment` edit marks are platform-written: an update that changes a comment's `body` stamps `is_edited: true` and `edited_at` from the server clock, and a client can no longer set or clear either field.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: `sys_comment` keeps both fields with their names and types, no spec key, authorable spelling, export or stored shape is added, removed, renamed or re-shaped, and a row stored before this change keeps its bytes, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is one runtime write door: a client's value for two platform-written fields no longer lands, and a predicate body update whose matched rows disagree is refused; the remedy is in the request a caller sends to that door, never a rewrite of a package source or a stored row. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and no exported declaration is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  - **Stamped by the platform.** The comment's `beforeUpdate` sets both fields when the update's `body` differs from the stored body, for every caller, the way the engine stamps `updated_at`. An update that does not name `body`, or sends the stored text again beside new `mentions`, is not an edit and stamps nothing. A create is not an edit either.
  - **Read-only at the data door.** `is_edited` and `edited_at` now declare `readonly: true`. On an update that edits the body, the stamp replaces whatever the client sent; on any other update a non-system caller's value is dropped and reported in the response's `droppedFields`; on a create the platform sets both to "not edited" over a client value. Nothing is refused for carrying the fields — a client that still sends them on every edit, as the console released before this change does, keeps working and its values are ignored. Read both fields back from the row instead of writing them.
  - **Predicate updates.** A `multi: true` update is stamped per matched row. One whose matched rows disagree — some bodies change, some already hold the new text — is now refused whole with `MULTI_UPDATE_HOOK_KEY_DIVERGENCE` (400) and writes nothing, because one SET clause cannot mark some rows and not others. Narrow the predicate to the rows whose text changes, or update by id.
  - A `preserveAudit` (historical import) update keeps a mark it supplies, as it keeps `updated_at`.

### Patch Changes

- d1d42ec: `sys_activity.actor_name` is written: a user's create, update or delete records that user's display name on its activity row, so the record History tab names who acted instead of "Unknown user"
  
  Clause-②: no
  
  `sys_activity` declares `actor_name` and lists it among its highlight fields, because activity
  entries are denormalized snapshots read in time order. The audit writer filled `actor_id` and never
  `actor_name`, so every row carried the user's id and no name. A renderer that reads the name, such
  as the record History tab, showed "Unknown user" for every entry, for every user.
  
  The writer now records the name when it writes the row. The name is the title of the user's
  `sys_user` row (its `name` column), read once per user and kept for 30 seconds. A predicate write
  over many rows costs one `sys_user` read for its actor, not one per row.
  
  - **A user write.** `actor_name` is the user's display name. `actor_id` is unchanged, and the name
    is read for that same id. This includes a write the system authorized on behalf of a credited
    user (`attributedUserId`).
  - **A user whose name cannot be read** (no row, or a blank name). `actor_name` stays empty. The
    writer never puts the id in it.
  - **A write with no user** (boot, migration, a scheduled job, a flow running as the system).
    `actor_name` stays empty, as before. Per ADR-0118 D1 the system actor is `null`, and the UI
    renders the "System" label for it.
  - **An object with `enable.activities: false`.** No activity row is written and no name is read,
    as before.
  
  Rows written before this change keep `actor_id` and no name. This change does not backfill them.
  Nothing you author changes: no key, option, export or type is added or removed.
- e194ab4: `sys_activity.actor_avatar_url` is written: a user's create, update or delete records that user's profile image on its activity row, so the record History tab and the activity feed show the user's avatar instead of the generic one
  
  Clause-②: no
  
  `sys_activity` declares `actor_avatar_url` as one of its denormalized actor columns, and the record
  History tab and the record activity feed both read it as an image source. The audit writer never
  filled it, so every row carried a null avatar, even for a user with a profile image.
  
  The writer now copies the acting user's `sys_user.image` (the profile-image URL that
  `POST /api/v1/auth/update-user` and the console's avatar uploader write) into `actor_avatar_url`
  when it writes the row. The value is copied as stored. It comes from the same `sys_user` read that
  already supplies `actor_name`, read once per user and kept for 30 seconds, so the avatar adds no
  read: a predicate write over many rows still costs one `sys_user` read for its actor.
  
  - **A user with a profile image.** `actor_avatar_url` is that image's URL.
  - **A user with no profile image.** `actor_avatar_url` stays empty, as before.
  - **A write with no user** (boot, migration, a scheduled job, a flow running as the system).
    `actor_avatar_url` stays empty, as before. Per ADR-0118 D1 the system actor is `null`, and how
    the system is shown is the renderer's choice.
  
  Rows written before this change keep their empty avatar; a later change to a user's image shows on
  rows written after it, as with the name.
- 8bd0fcd: A `sys_activity` row that an `activityMilestones` entry fired carries `metadata.kind: 'milestone'`, so a reader can tell a milestone from an ordinary update or a finished task
  
  Clause-②: no
  
  ADR-0052 §5 keeps `sys_activity.type` domain-neutral and puts a row's domain kind in
  `metadata.kind`. A fired milestone keeps the `type` its declaration names: `completed`, or
  `updated` when it names none. Nothing on the served row said it was a milestone. So a "Case
  resolved" milestone declared with `type: 'completed'` read as a finished task, and a feed that
  hides completed tasks hid it too.
  
  The CRUD mirror now writes `metadata.kind: 'milestone'` on every row a milestone fires. `type` is
  unchanged, and a row that no milestone fired carries no `kind`.
  
  The kind is served by the same rule as the text beside it. "A milestone fired" means that a
  watched field entered its declared value, so:
  
  - **A reader served every field that a declared milestone watches** is served `metadata.kind`.
  - **A reader not served one of those fields** is served the row without `metadata.kind`, just as
    it is served the change without that field.
  - **A row an app writes itself** keeps its own `metadata.kind` for every reader, as written.
  
  The rest of the redaction is unchanged. The provenance declaration (`metadata.text_sources`) is
  never served, and a change key the reader is not served is dropped. Rows written before this change
  carry no kind, and this change does not backfill them. Nothing you author changes: no key, option,
  export or type is added or removed.
- f313fbc: A `sys_activity` row that an `activityMilestones` entry fired is withheld from a reader who is not served every field a declared milestone watches
  
  Clause-②: no
  
  A fired milestone's row speaks about its watched fields: its `type` and its summary come from the
  milestone declaration, beside `metadata.kind`. Narrowing the row column by column left those two
  columns speaking to a reader not served a watched field.
  
  The row is now withheld from that reader as a row, on every read (`find`, `findOne`, `count` and
  `aggregate`), by the same pre-scan and the same served-field answer that withhold an update whose
  every recorded change the reader is not served. A list's total, its pages and a by-id read all
  agree with the rows served.
  
  - **A reader served every watched field** is served the row unchanged, with `metadata.kind`.
  - **A reader withheld only fields no milestone watches** is served it too.
  - **A row no milestone fired**, and a row an app writes itself, are unchanged.
  - **If the pre-scan fails**, the read is denied rather than served unjudged.
  
  Rows written before the CRUD mirror declared the watched fields carry no `metadata.kind`, so nothing
  on them says a milestone fired; they are judged as before. Nothing you author changes: no key,
  option, export or type is added or removed.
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
- 6a40a09: A failed boot provisioning of an audit table is logged at `error`, naming what is lost and the fix
  
  Clause-②: no
  
  At `kernel:ready`, `AuditPlugin` creates the storage for `sys_audit_log`, `sys_activity`, `sys_comment` and `sys_comment_reaction`. When the driver refuses one of those DDL statements, the boot still completes and the deployment looks healthy, but the table does not exist. For `sys_audit_log` and `sys_activity` the loss is silent: audited writes keep succeeding while their audit and activity rows have nowhere to land. That failure was logged at `warn`. It is now logged at `error`, once per object per boot and never per write. The boot is still not failed.
  
  - **What the line says.** It names the object, what is lost without it, and that the deployment keeps looking healthy. It gives the fix: resolve the driver's refusal, then restart (this provisioning runs on every boot) or run `os migrate apply`, which creates the missing storage. `os migrate plan` lists it as a `create_table` entry for that object. Both remedies were measured to create a missing `sys_activity` once the fault was gone, with and without the telemetry sibling database.
  - **Where the driver's error is.** In the record's meta as `{ object, error }`, not in the message, so a multi-line driver error stays one record.
  - **What is unchanged.** The other objects are still provisioned when one fails, and the placement lines (`system tables provisioned`, the non-default datasource note) are unchanged. A log search on `could not provision sys_activity storage` (or any of the four object names) still matches the line.
- 8e4a230: fix(plugin-audit): a user's own write to their own `sys_user_preference` row no longer adds a `sys_activity` row. The `sys_audit_log` row is written as before
  
  Clause-②: no
  
  The console saves the user's "recently visited" list (`ui.recent`), favourites and palette recents as `sys_user_preference` rows as they navigate. The audit writer mirrored each of those writes into `sys_activity`, and the bell's Activity tab lists the newest activity rows the caller may read. So every navigation came back to the user as `Updated User Preference "ui.recent"`, and a fresh user's bell showed nothing else.
  
  - **What changed.** For a per-user UI-state object, the writer skips the activity row when the acting user is the row's owner (`user_id`). The list of such objects is closed and declared beside the writer's exclusion list. Today it holds one object, `sys_user_preference`.
  - **What stays.** The `sys_audit_log` row for the same write is written exactly as before. Another actor's write to a user's preference row keeps its activity row: an organization administrator editing it from Setup, a system write with no user, or a write that gives the row a different owner. Writes to every other object are unchanged.
  - **Existing rows.** Activity rows written before this release are not deleted. They leave the feed when the `sys_activity` retention window (14 days) removes them.
  - **Nothing to migrate.** No configuration is needed.
- d294951: Boot-time system-table provisioning honours `OS_SKIP_SCHEMA_SYNC` / `skipSchemaSync`
  
  Clause-②: no
  
  `OS_SKIP_SCHEMA_SYNC=1`, or `ObjectQLPlugin`'s `skipSchemaSync` option, declares that a deployment's DDL is managed out-of-band ("Use after running migrations manually"). The engine's boot honoured it, but `AuditPlugin` and `MessagingServicePlugin` still created their system tables at `kernel:ready`. A deployment that set the flag got tables created behind its back while its boot log said no DDL ran, and a database role without DDL rights got a DDL failure it never asked for.
  
  - **What changes.** With the flag set, `AuditPlugin` (`sys_audit_log`, `sys_activity`, `sys_comment`, `sys_comment_reaction`) and `MessagingServicePlugin` (`sys_notification`, `sys_inbox_message`, `sys_notification_receipt`, `sys_notification_delivery`, `sys_notification_preference`, `sys_notification_subscription`, `sys_notification_template`, `sys_http_delivery`) issue no DDL and no existence probe at boot. Each logs one `info` line naming the objects it did not provision and the flag, and pointing at `os migrate apply`, which creates any that are missing (`os migrate plan` lists them as `create_table`). That path was measured to create all twelve tables, on one database, with the telemetry sibling database, and with the flag set in the migrate run's own environment.
  - **Which value is read.** The one `ObjectQLPlugin` resolved: the option, else the environment variable. An explicit `skipSchemaSync: false` therefore still provisions under `OS_SKIP_SCHEMA_SYNC=1`. `ObjectQLPlugin` publishes that value on the engine instance it registers. It is a property of the instance, not a declared member, so no type or export changes.
  - **What is unchanged.** With the flag unset, provisioning is exactly as before. `syncObjectSchema` is not gated, so on a flag deployment a runtime publish still gives a new object its table.
- Updated dependencies [317cddd]
- Updated dependencies [fec87e7]
- Updated dependencies [34dba5a]
- Updated dependencies [c28f317]
- Updated dependencies [2e10c9a]
- Updated dependencies [67b669e]
- Updated dependencies [0253192]
- Updated dependencies [0253192]
- Updated dependencies [48cca4a]
- Updated dependencies [bfc15d2]
- Updated dependencies [2ff0825]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [c8a9783]
- Updated dependencies [60bcfe7]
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
- Updated dependencies [04e776b]
- Updated dependencies [1c563af]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [f85a83b]
- Updated dependencies [93125ae]
- Updated dependencies [56c8844]
- Updated dependencies [5cfd866]
- Updated dependencies [d4680d2]
- Updated dependencies [c8d06a9]
- Updated dependencies [cdeabec]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [4e4111c]
- Updated dependencies [2b61f2d]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [fe98cc6]
- Updated dependencies [9ad3d24]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [0b7ba4d]
- Updated dependencies [4578c56]
- Updated dependencies [c512c25]
- Updated dependencies [0b997ea]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [f4069c5]
- Updated dependencies [d8d0711]
- Updated dependencies [a45d5d8]
- Updated dependencies [f6e1d49]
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
- Updated dependencies [1884948]
- Updated dependencies [3089848]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [746637e]
- Updated dependencies [fdfdd7e]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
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
- Updated dependencies [0e00d36]
- Updated dependencies [018b077]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [ed1de8c]
- Updated dependencies [a00cf99]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [874a38d]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [a800912]
- Updated dependencies [87cd458]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [1bb1da1]
- Updated dependencies [5081090]
- Updated dependencies [615cba8]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [b62260c]
- Updated dependencies [91f46d0]
- Updated dependencies [e5899a6]
- Updated dependencies [d7b26df]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [ec7c7e0]
- Updated dependencies [c74d843]
- Updated dependencies [6d5191e]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [322ff1e]
- Updated dependencies [7b0a9c9]
- Updated dependencies [5fc57b3]
- Updated dependencies [fe58bbc]
- Updated dependencies [c4e7fa5]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [3f0b6f2]
- Updated dependencies [b7cd1af]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [51f36e7]
- Updated dependencies [31b5a5f]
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
- Updated dependencies [5677add]
- Updated dependencies [8d8f965]
- Updated dependencies [147a0d1]
- Updated dependencies [21914c3]
- Updated dependencies [1959aac]
- Updated dependencies [e1deaef]
- Updated dependencies [4663801]
- Updated dependencies [3071d3e]
- Updated dependencies [d294951]
- Updated dependencies [1badd31]
- Updated dependencies [58f5c90]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [a22e67b]
- Updated dependencies [62ce45d]
- Updated dependencies [c5b43b6]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [8464380]
- Updated dependencies [8c10776]
- Updated dependencies [252a582]
- Updated dependencies [abf8655]
- Updated dependencies [f931e76]
- Updated dependencies [e5f9f01]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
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
  - @objectstack/objectql@18.0.0-next.0
  - @objectstack/core@18.0.0-next.0
  - @objectstack/platform-objects@18.0.0-next.0
  - @objectstack/metadata-core@18.0.0-next.0
  - @objectstack/types@18.0.0-next.0

## 17.7.0

### Minor Changes

- 50e1c65: fix(plugin-audit,platform-objects,plugin-auth,plugin-sharing,plugin-approvals)!: the audit ledger no longer records fields declared `internal`, and the platform's credential-class fields are declared `internal`
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No authorable key, export or config field is removed or renamed: the change narrows what the generic data path and the audit ledger return for platform-owned columns, and nothing an author wrote needs rewriting. The objectql half adds exports only. -->
  
  **BREAKING for readers of credential-class columns on the generic data path and in the audit ledger.**
  
  **What changed.**
  
  - The audit plugin's CRUD mirror now omits every field declared `internal: true` from the
    rows it writes to `sys_audit_log` and `sys_activity`: create `new_value`, both sides of an
    update, delete `old_value`, and the activity row. It already masked `secret` and `password`
    fields; `internal` is the same contract the generic data path already enforces ("never
    returned on the generic data path"). An update that changes only an `internal` field still
    writes its row, with neither value.
  - These platform fields are now declared `internal: true`, so neither the generic data path
    nor the ledger returns them: the JWT signing key's private key (`sys_jwks`), both credential
    columns of the one-time verification object (`sys_verification`), the two-factor secret and
    backup codes, the SSO provider's OIDC and SAML protocol blobs, the OAuth access and refresh
    token columns, the OAuth client secret digest, the SCIM credential digest, the share link's
    token and password hash, and the approval action-token digest. API key digests and email
    headers were already `internal`; the ledger now honours that too.
  - Every built-in consumer that needs one of these values reads it back through the engine's
    privileged accessor rather than the generic path: JWT signing, password reset and the other
    one-time verification flows, two-factor verification, SSO sign-in and the legacy SSO secret
    migration, OAuth client authentication, share-link redemption (the password gate is held)
    and the creator's share-link list, which keeps returning each link's token. The runtime's
    share-link resolve route (the dispatcher twin of the plugin's) still answers "password
    required" for a protected link rather than the unknown-link shape.
  - The one-time verification object's record title is now the fixed label `Verification`; it no
    longer shows the identifier column.
  - `@objectstack/objectql` exports two helpers from its main and `/core` entries:
    `collectInternalReadFields` (the names of an object's `internal` fields) and
    `readInternalColumn` (recovers one `internal` column for rows already read, through the
    engine's privileged accessor, and fails closed when the value cannot be recovered).
  
  **What to do after upgrading.**
  
  - **Rotate the JWT signing keys.** Ledger rows written before this release are not rewritten
    (the ledger is append-only), so a signing key that existed before the upgrade may have a copy
    in the ledger. Rotate the keys so that copy signs nothing.
  - **Revoke and re-mint share links that must stay private.** A share link's token is a
    capability that stays valid until the link expires or is revoked, and links minted before this
    release may have a copy in the ledger.
  - A copy of a one-time verification credential is usable only while that credential is still
    outstanding: once it is consumed or expires, its copy names nothing that will be accepted.
  - An integration that read any of these columns through `GET /api/v1/data/...` no longer
    receives them. Read share links through `/api/v1/share-links`, and OAuth clients and SSO
    providers through their auth routes.
- 713b0fa: fix(metadata-protocol)!: a metadata body's stored content hash is served and compared only in keyed form, never copied, and never evaluated (#21207)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) the stored content hash of a metadata body stays the canonical hash at rest and no metadata body, authorable key, spelling or export moves; what changes is the form a door serves the hash in (a keyed digest: the crypto provider's, or a process-scoped ephemeral key's when none is registered), the form an inbound version token is compared in, and which query shapes the doors accept over the two hash columns, so `objectstack migrate meta` has nothing to rewrite. The operator-run rewrite this release asks for is of audit, activity and decision-audit copies, not of metadata. The other categories are closed on facts: every package here publishes (not `unpublished`); no ADR-0087 id covers a served version token or a refused query shape (not `registered` / `already-registered`); and the change is runtime behaviour, not a declaration (not `runtime-interface-only` / `type-surface-only`). -->
  
  **BREAKING**: this narrows what the metadata doors serve and accept for the stored content hash of a metadata body — a hash over the whole stored body, withheld credential material included. Served beside the projected body it let a reader confirm a guess at that material offline; filtered on, it confirmed one online. It ships as `minor` under the launch-window convention for accept-set narrowings.
  
  **Three things change for callers and operators.**
  
  1. **A held version token gets one `409 METADATA_CONFLICT`.** Every door that hands out a metadata version token — the save, publish, package-publish and rollback receipts and the history read — now hands out a keyed digest of the stored hash instead of the hash itself, and the save and reset doors compare a token they are sent in that same form. The key is the crypto provider's; a host that registers none keys under a process-scoped ephemeral key instead, so a token is always issued and never empty. A token a client held from before the upgrade is refused once; take the token from the next read or receipt and retry. On a host with no provider the same happens after a restart, and on any host when a provider is first registered. An empty, withheld, raw or stale token is refused with the same `409`; it is never read as "no pin".
  2. **Filter, sort and group on the two stored content-hash columns, and on the version history's change note, now answer `400 INVALID_FIELD`** — on the generic data door, the MCP stdio reader and the analytics door, before the engine runs. The change note is included because a draft promotion that stated no message of its own recorded the draft's stored hash in it; the publish door now always states a hash-free message, and a note written before this release is served with the quoted hash in keyed form. A data-door search over the two stored-metadata tables no longer scans those columns or the stored body column, and an explicit search-field list naming one answers the same `400`. Every other column of the two tables is served, filtered, sorted and grouped as before, and every other object is unchanged.
  3. **Operators run `os migrate audit-metadata-bodies` once after upgrading, dry run first.** The audit ledger, the activity feed and the metadata decision-audit trail no longer copy the stored hash. The extended command drops it from the copies already written and withholds it in the decision-audit notes and their copies: a dry run by default, `--apply` to rewrite, idempotent. The version history stays the lineage.
  
  **What else changes.** The data door serves the two hash columns of the stored-metadata tables in keyed form, under the same key as the version tokens. The MCP stdio reader serves them keyed under the crypto provider's key, and omits them on a host with no provider. A `409` conflict refusal carries keyed values or none. The ObjectQL engine gains a read accessor for the registered provider's keyed digest; it is additive. A member's read of these tables is refused as before.
- 7ebb543: feat(spec,plugin-audit): the compliance ledger's audit capability, `view_all_audit_log`, exempts its holder from the ledger's parent-record read gate; platform administrators hold it by default (#21260)
  
  Clause-②: yes (widening)
  
  - **The capability.** `PLATFORM_CAPABILITIES` (`@objectstack/spec/security`) gains `view_all_audit_log` ("View All Audit Log", `scope: 'org'`). It is seeded into `sys_capability` like every other curated capability, and a permission set grants it through `systemPermissions`. It is a platform capability, so an app that declares a capability of the same name cannot bind a set carrying it to the `everyone` or `guest` anchor.
  - **Who holds it.** `ADMIN_FULL_ACCESS_CAPABILITIES` (`@objectstack/spec`) now lists it, so platform administrators hold it by default: through the `admin_full_access` grant, and through the envelope a configured platform owner resolves to. No other shipped permission set carries it. Any other position holds it only through a permission set that grants it.
  - **What it does.** A read of `sys_audit_log` keeps only the rows whose parent record the caller can read. The holder skips that gate and is served every ledger row its grant on `sys_audit_log` reaches: rows about deleted records, sign-out rows, sign-in rows whose session has ended, and rows about records it cannot open. A broad read is served whole. The gate's 2,000-row pre-scan does not run for a holder, so the read is not cut off at that bound.
  - **What still applies to the holder.** The holder still needs object-level read on `sys_audit_log`. The field-level redaction still narrows every before/after snapshot it is served. Under a walled tenancy posture, the tenant wall still keeps the holder to its own organization's rows, which is why the capability is declared `org`.
  - **What it does not touch.** The activity stream (`sys_activity`) keeps its own parent-record gate for every caller, holders included. A non-holder's ledger reads are unchanged.
  
  **Migration.** None: no metadata, code or configuration change is needed. Platform administrators get the deletion and sign-out trail back with no action. To give an auditor the trail, grant `view_all_audit_log` through `systemPermissions` in a permission set that also grants read on `sys_audit_log`.

### Patch Changes

- cc07862: Automation refusals, prescriptions, log lines and run-object field help, and the activity type help, no longer cite tracker numbers; each one states the decision behind it in words
  
  Clause-②: no
  
  Some strings these two packages show to flow authors, operators and administrators pointed at an issue-tracker number for the reason behind them. The number goes; where the sentence did not already say what was decided, it now does.
  
  - `@objectstack/service-automation`: the refusal for a `fieldValues` write map says a runtime alias for it was rejected by design, so the node keeps one strict `fields` key; the refusal for a screen field's `visibleIf` says a predicate under any other key is never read, so the field always shows, and a `required` field meant to stay hidden then blocks the screen from ever being submitted; the undeclared-config-key refusal says the built-in node types were reconciled so that every key their executors read is declared; the unknown-function error in a flow value expression says such a name is refused rather than evaluated to null, which would write the field as undefined; the inert-connector warning says entries without a `provider` are catalog descriptors, while an entry that names a `provider` is a connector instance that provider's installed executor materializes; the `sys_automation_run` field help says the paused node's type decides who may continue a run (an approval pause only through its owning service), that rows written before run history recorded its trigger were not backfilled, and that a finished run's bounded step log keeps its per-node detail across a restart; three bridge debug lines say what each bridge provides. The bulk-intent guidance, the degraded-connector dispatch error and retry lines, the user-less `runAs` warning and refusal, the unclaimed-branch warning, the script-function and node-config refusals and the `sys_flow_dispatch` description drop their citations.
  - `@objectstack/plugin-audit`: the `sys_activity` `type` help, whose English text all four shipped locale bundles carry, says the vocabulary is open by decision, not a gap awaiting enforcement.
  
  Text only: no status, error code, field, route or control flow moves. A client or log filter that matches the old text (for example a tracker-number suffix) needs the new spelling.
- 4916168: Sharing refusals and log lines, and the audit write-failure line, no longer cite tracker numbers; each one states the decision behind it in words
  
  Clause-②: no
  
  Some strings these two packages show to administrators and operators pointed at an issue-tracker number for the reason behind them. The number goes; where the sentence did not already say what was decided, it now does.
  
  - `@objectstack/plugin-sharing`: the orphan-sweep line for record shares says every share on a deleted record goes, whatever its source, so a reused record id cannot inherit it; the same line for share links says a share link is a bearer token, so a reused record id must not inherit it; the write-gate failure line says a failed lookup is a refusal, never an abstention, because an abstention would hand the row to the other write authorities, which may admit it; the authored-row-write probe line says only an app-authored row-level policy that positively admits the row may lift the sharing refusal; the hierarchy-scope line says the resolver contract makes a resolver fail closed on a missing organization. The two sharing-rule refusals (no active organization; deleting a platform-global rule) drop their citations, since each sentence already says why. The `OrphanSweepSubject.issue` member's doc comment now says the member carries that reason in words.
  - `@objectstack/plugin-audit`: the missing-table fix in the audit write-failure line says that on a fresh `os dev` boot the table exists in the sibling telemetry file and not in the primary one, so look there before concluding it was never created.
  
  Text only: no status, error code, field, route or control flow moves. A client or log filter that matches the old text (for example a tracker-number suffix) needs the new spelling.
- 69a12a0: The `Audit write FAILED` line names the table whose insert was refused and the row that is lost, gives a missing table the two causes the evidence cannot tell apart, and says it is printed once per audited object, refused table and error code
  
  Clause-②: no
  
  The record writer stores the `sys_audit_log` row that records who did it, then, when activities are enabled and the write has one, its `sys_activity` timeline row. When either insert was refused, the line always said the `sys_audit_log` row never landed. When the refused insert was `sys_activity`, every ledger row had in fact landed.
  
  - The line now opens `Audit write FAILED on TABLE` and names the table the writer had in flight when it threw. A refused `sys_activity` insert says the ledger row landed and only the activity row is lost. A refused `sys_audit_log` insert says the ledger row is lost, and so is the activity row due after it when the object writes one.
  - A missing table no longer gets only the telemetry-datasource split as its remedy. The table may never have been created because schema sync's DDL for it was refused at boot. The line cannot tell the two causes apart, so it names both, in order: look for `Schema sync FAILED for object 'TABLE'` in the boot log first, then the split and `OS_TELEMETRY_DB=0`. Any other cause keeps the driver-fault remedy.
  - Whether the table is missing is asked about the refused table first. An error code that means "missing" without a phrase naming a relation is now attributed to that table, not to `sys_audit_log` by list order.
  - The line is printed once per audited object, refused table and error code, and it now says so in place of "reported ONCE". The refused table joins the key, so the other table refusing with the same code on the same object gets its own line. The same missing table still prints one line per audited object that writes through it. Repeats stay at `debug`, which now also carries the `table`.
  
  Log text and log metadata only: no status, error code, route, row or control flow changes. A log filter that matches the old text (`Audit write FAILED (`, `reported ONCE`) needs the new spelling.
- 3bddd4a: fix(plugin-audit): an activity row recording an update whose every changed field the reader is withheld is no longer served to that reader, on any listing face
  
  Clause-②: no
  
  A `sys_activity` row's recorded change (`metadata.old` / `metadata.new`) is narrowed key by key for each reader, through the security service's served-fields answer. An update whose every changed field the reader is withheld still reached that reader as a row with an empty change, and its summary, actor and timestamp said that the record changed, and when. An org member holding object-level `sys_activity` read was served that row for each sign-in stamp on a colleague's identity record (`last_login_at`), and for each failed-sign-in counter bump, lockout, password-change stamp and MFA-required stamp.
  
  Such a row is now withheld from that reader as a row:
  
  - **What counts as one.** An update row (its stored change has both an `old` and a `new` side) whose stored change had at least one key, where the reader is served none of those keys. The keys are read from the STORED change, not the redacted one.
  - **What is unaffected.** A create or a delete keeps its row. A row whose stored change is empty on both sides (an update that touched only `internal` fields) is unaffected. A mixed update keeps its row, with the served keys only. A reader served every field (an administrator) still reads every row with its change, within the pre-scan's bound. A system-context read is not narrowed.
  - **Every face agrees.** The rule is a WHERE built from a system-context pre-scan on `find`, `findOne`, `count` and `aggregate`. So a list's `total`, its pages, a by-id read (`404`) and a grouped count agree with the rows served. A pre-scan that reaches its 2,000-row bound answers a broad read from the rows it judged, for every reader, administrators included, and logs a warning. The remedy is to scope the query by `object_name` and `record_id`.
  
  No migration: no key, export or config changes. A reader the security service gives no answer for (no security plugin wired) is not narrowed, as before.
- 50b5e03: A write refusal on an attachment or a comment no longer names a parent record the caller cannot read (#21755).
  
  Clause-②: no
  
  - **What changed.** The attachment gate (`sys_attachment`, `@objectstack/service-storage`) and the comment gate (`sys_comment`, `@objectstack/plugin-audit`) refuse an update or a delete by a caller who neither wrote the row nor can edit its parent record. That refusal names the parent record. A caller who cannot read the parent now gets the platform's not-visible refusal instead. This is the answer the row-level write check gives the principals it covers: `PERMISSION_DENIED` (403), with the same localized `record_access_denied` sentence. It names neither the parent nor the row's link to it, in the message or in the envelope.
  - **What did not change.** A caller who can read the parent but may not edit it keeps the named refusal: `ATTACHMENT_DELETE_DENIED` for an attachment delete, and `RECORD_NOT_ACCESSIBLE` for an attachment update and for a comment update or delete. Who may update or delete is unchanged.
  - **A comment whose thread names no record** is read by nobody, so a non-author's write on it now gets the not-visible refusal too, and the thread value is not echoed back.
  - **Localization.** `installAttachmentAccessHooks` and `installCommentAccessHooks` accept an optional fourth argument: a lazily resolved i18n lookup. With it, the sentence honours a deployment's `errors.record_access_denied` override, as the row-level write check's sentence does. Without it, the built-in catalog still renders the caller's locale.
- b238856: An activity row names its record by the record's title as every renderer resolves it, not by a guess from a fixed list of field names
  
  Clause-②: no
  
  The record-change mirror writes a label for the record into each `sys_activity` row (`record_label`, and inside the created, deleted and generic updated summary). It used to pick that label from a fixed list of field names (`name`, `subject`, `title`, `full_name`, `label`, `first_name`, `company`, `email`) and fall back to the record id. An object titled by any other field showed its record id on every activity row: an object titled by `company_name` read `Created Customer "RECORD_ID"`, with the raw record id, while its record page showed the company name.
  
  The label is now the value of the object's title field as ADR-0079 resolves it (`nameField`, then the deprecated `displayNameField`, then the same derivation the record page, the picker and the approvals inbox use). The record id stays the floor: when nothing resolves, when the title field is the primary key, a credential or a field declared `internal`, or when the record's title value is empty. An empty title no longer borrows another populated field.
  
  - Objects titled by `name`, `title` or `subject` are labelled as before.
  - An object whose `nameField` names another field is now labelled by that field. An object whose only list match was not its resolved title is labelled by its title now; in the bundled examples that moves the CRM contact from `full_name` (a formula that declares no `returnType: 'text'`, so it is not derived as the title) to `first_name`, its registered title.
  - The activity row records the resolved field as the label's source, so the read-side redaction keeps serving the label only to a reader served that field.
  
  Rows written before this change keep the label they were written with; nothing is backfilled.
- Updated dependencies [ecb6ca0]
- Updated dependencies [135daaa]
- Updated dependencies [22c2d6f]
- Updated dependencies [909229e]
- Updated dependencies [0721848]
- Updated dependencies [bdd3654]
- Updated dependencies [aead296]
- Updated dependencies [c205b6c]
- Updated dependencies [c98a72d]
- Updated dependencies [48fa7a3]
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
- Updated dependencies [748b240]
- Updated dependencies [9b7a0ef]
- Updated dependencies [50e1c65]
- Updated dependencies [713b0fa]
- Updated dependencies [5a9292e]
- Updated dependencies [30af17e]
- Updated dependencies [1878ef9]
- Updated dependencies [1c52a5e]
- Updated dependencies [c2cd651]
- Updated dependencies [99e1912]
- Updated dependencies [7ebb543]
- Updated dependencies [3911901]
- Updated dependencies [222ecc2]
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
- Updated dependencies [6e33b67]
- Updated dependencies [57cc695]
- Updated dependencies [db3fee3]
- Updated dependencies [4c8363f]
- Updated dependencies [9f13c94]
- Updated dependencies [9f13c94]
- Updated dependencies [d956910]
- Updated dependencies [6d67ad5]
- Updated dependencies [ca0dfb6]
- Updated dependencies [45efcfa]
- Updated dependencies [45efcfa]
- Updated dependencies [6d728b8]
- Updated dependencies [6d728b8]
- Updated dependencies [c9c555a]
- Updated dependencies [68c5ab7]
- Updated dependencies [b793010]
- Updated dependencies [5555047]
- Updated dependencies [5555047]
- Updated dependencies [85e29b8]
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
- Updated dependencies [83b3d32]
- Updated dependencies [6c5697d]
- Updated dependencies [9a4182a]
- Updated dependencies [41b1333]
- Updated dependencies [f1e4ae5]
- Updated dependencies [eb9ef79]
- Updated dependencies [eb9ef79]
- Updated dependencies [eb9ef79]
- Updated dependencies [f83d066]
- Updated dependencies [1ac7308]
- Updated dependencies [10454b3]
- Updated dependencies [9e9d693]
- Updated dependencies [5c9138b]
- Updated dependencies [6ec54f0]
- Updated dependencies [a1ca156]
- Updated dependencies [98eb3b9]
- Updated dependencies [5b5e83f]
- Updated dependencies [be55fd2]
- Updated dependencies [a2aadab]
- Updated dependencies [8843505]
- Updated dependencies [fe10172]
- Updated dependencies [5259a35]
- Updated dependencies [ed15448]
- Updated dependencies [9d91f58]
- Updated dependencies [9059082]
- Updated dependencies [a6a7547]
- Updated dependencies [309224d]
- Updated dependencies [e83c9f6]
- Updated dependencies [045f764]
- Updated dependencies [75ddcd1]
- Updated dependencies [2df3d13]
- Updated dependencies [07bf21f]
- Updated dependencies [6fb7115]
- Updated dependencies [53021e3]
- Updated dependencies [26d710e]
- Updated dependencies [a0176ef]
- Updated dependencies [e1790fd]
- Updated dependencies [149153c]
- Updated dependencies [ba57588]
- Updated dependencies [a43d90a]
- Updated dependencies [607463d]
- Updated dependencies [607463d]
- Updated dependencies [cab6396]
- Updated dependencies [e864db5]
- Updated dependencies [7665c54]
- Updated dependencies [866683f]
- Updated dependencies [88a39c0]
- Updated dependencies [8e35895]
- Updated dependencies [1f04696]
- Updated dependencies [0728cbf]
- Updated dependencies [e6dc7a2]
- Updated dependencies [f243a29]
- Updated dependencies [d16b9fb]
- Updated dependencies [13a22d0]
- Updated dependencies [bab7685]
- Updated dependencies [fb69825]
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
  - @objectstack/core@17.7.0
  - @objectstack/metadata-core@17.7.0
  - @objectstack/objectql@17.7.0
  - @objectstack/types@17.7.0

## 17.6.0

### Minor Changes

- 6f57888: fix(plugin-audit)!: an engine read of `sys_activity` returns only the rows whose parent record the caller can read, the same way an engine read of `sys_comment` is narrowed
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) a narrowing of what a READ returns, on one platform object, decided at request time: an activity row is served to a caller exactly when the record it names (object_name, record_id) is one that caller can read. No authorable key, spelling, value domain, export or stored metadata shape moves: the sys_activity object definition is byte-identical, every query shape parses as before, the package barrel exports nothing new and nothing less, and no stored row is rewritten. There is therefore nothing for an author to convert and nothing for `objectstack migrate meta` to reach. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers a read-visibility rule and this diff adds none (not registered / already-registered); and the change is runtime behaviour, not a published TypeScript declaration (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING**: this narrows what an engine read of `sys_activity` returns to a caller that is not system context. It ships as `minor` under the repo's launch-window convention for narrowings.
  
  **What changes.** `AuditPlugin` now mounts a read gate on `sys_activity`, beside the one `sys_comment` already has. It is an engine middleware, so it narrows what passes through the engine: `find`, `findOne`, `count` and `aggregate`, which on the generic data doors are the list, its `total`, the by-id read and both query shapes. There a row is returned only when the caller can read the record it is about. That answer is the one the comment gate asks: the caller's own engine read of the parent record, so the parent object's sharing, RLS and object-level permissions decide. Parent reads are batched, one per parent object.
  
  **Rows that are left out**, failing closed exactly as the comment gate does for its threads:
  
  - a row about a record the caller cannot read;
  - a row about a record that no longer exists;
  - a row that names no record, or names an object the engine does not know;
  - a row that names `sys_activity` itself.
  
  **Unchanged.** A caller who can read every record (an admin) keeps every row about a record that exists. System-context reads, including the audit writer's own, are not narrowed. The object, its fields and what the CRUD mirror writes are unchanged, and nothing stored is rewritten.
- 336e191: fix(security)!: stored metadata bodies are projected or refused at the audit, analytics, realtime and data-door filter/sort exits too
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) further read/copy/evaluate exits for a stored metadata body (sys_metadata / sys_metadata_history), each routed through the one shared redactor or refused: the audit/activity write-time copy is projected, a data-door filter or sort on the body column is refused (the sibling of the already-registered-as-not-required groupBy refusal), an analytics query member on the body column is refused, and a data.record.* realtime event body is projected. No authorable key, spelling, export or stored shape moves, and no stored row is read differently by any metadata consumer; the published surfaces gain and lose nothing. The other categories are closed on facts: the packages publish (not `unpublished`); no ADR-0087 id covers a filter/sort target, an analytics member or an event body (not `registered` / `already-registered`); and the change is runtime behaviour, not a declaration (not `runtime-interface-only` / `type-surface-only`). -->
  
  **BREAKING**: this narrows what three doors accept or serve for the two stored-metadata tables — the generic data door refuses a filter or sort on the body column, the analytics door refuses it as a dimension / measure / filter / sort member, and the realtime event and the audit/activity copy now carry the body as its type's read projection instead of the stored bytes. It ships as `minor` under the launch-window convention for accept-set narrowings. No export or published type changes.
  
  **What changes.**
  
  - **Audit / activity copy (`@objectstack/plugin-audit`).** The audit writer copies a `sys_metadata` / `sys_metadata_history` row into `sys_audit_log.new_value` / `old_value` and `sys_activity.metadata`. That copy now projects the body through the shared redactor, so stored credential material is withheld from the second store too. A new `os migrate audit-metadata-bodies` command rewrites the copies already at rest (dry run by default, `--apply` to write, idempotent).
  - **Analytics (`@objectstack/service-analytics`).** A query naming the stored body column of these objects as a dimension, measure, filter or sort is refused with `400 INVALID_FIELD`, before any strategy runs — the posture analytics already takes for a member it will not evaluate.
  - **Realtime (`@objectstack/objectql`).** A `data.record.*` event projects its `after` / `changes` body through the same redactor, so a subscriber to these objects' events receives no stored credential.
  - **Data door filter / sort (`@objectstack/metadata-protocol`).** A filter or sort on the body column is refused with `400 INVALID_FIELD`, the same family and shape as the existing groupBy refusal.
  
  **What stays answerable.** Every scalar column of these objects — `type`, `name`, `scope`, `state`, timestamps — is still grouped, filtered, sorted, counted and served; only the body column is affected. Every other object is unchanged.
- 1ecb871: fix(plugin-audit,plugin-approvals)!: a query over the activity stream's value-bearing columns, the compliance ledger's before/after snapshots, or an approval request's snapshot is refused for a reader withheld a field of the objects the query can reach — the one parent object it names, or every object when it names none (#21154)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) Nothing authorable changes spelling, type or shape: no packages/spec schema, object definition, export or stored metadata moves, and neither package's public exports change. What changes is which READ queries three engine middlewares answer: a filter, sort, search, grouping or aggregation that names a value-bearing column of sys_activity or sys_audit_log, or the snapshot column of sys_approval_request, is refused with 403 PERMISSION_DENIED for a non-system reader withheld a field of the objects the query can reach (the one parent object it names, or every registered object when it names none). objectstack migrate meta has nothing to rewrite: which object a caller meant to query is the caller's decision. The other categories are closed on facts: both packages publish (not unpublished); no ADR-0087 id covers a query refusal and this diff adds none (not registered / already-registered); and the change is runtime behaviour, not a declaration (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING**: an accept-set narrowing on three engine read middlewares, shipped as `minor` under the launch-window convention.
  
  **What was wrong.** An activity row carries field values of the record it is about in three columns: its one-line summary, its record label and its recorded change. A compliance-ledger row carries them in its before and after snapshots. An approval request carries the submitted record's snapshot. A read-time redaction narrows such values on the rows a reader is SERVED, after the driver has answered. A filter over the same columns was evaluated at rest, before that, so row presence answered whether the stored text held a value the reader is served masked or not at all, one guess at a time. A grouping by one of them handed the stored text back as the group key.
  
  **What is refused now.** For a non-system caller, on every door that reaches these objects through the engine (the list and query doors, record export, and any other `find` / `count` / `aggregate`), a query that filters, searches, sorts, groups or aggregates by one of those columns is refused with `403 PERMISSION_DENIED`, in the engine's own words for a field the caller may not query, unless the caller is served every field, as the security service answers it, of the objects the query can reach:
  
  - when the query names exactly one parent object, by equality on the column that names it, at the root of its filter (or inside a root `$and`): that object;
  - when it names none: every object registered in the deployment, the set these rows can concern, read from metadata and never from the rows.
  
  A grouping or aggregation by such a column answers the engine's aggregate refusal; every other position answers its predicate refusal. Both are followed by one sentence naming the remedy.
  
  **Who is affected.** A caller withheld any field of the parent object (served masked, gated by a capability it does not hold, or not granted by its permission sets) can no longer filter, search, sort or group by those columns of that object's activity rows, ledger rows or approval requests. A caller withheld any field of any registered object can no longer do so in a query that names no parent object, or names one only inside an alternative — that includes a free-text search over the activity stream or the compliance ledger, whose searched sets include those columns. A caller served every field of the parent it names, or, for a query naming none, of every object (an administrator in a stock deployment), queries as before; the latter costs three security-service calls per registered object per such query.
  
  **One-line fix:** a caller withheld some field names one parent object it is served in full, by equality in the query's filter; for a parent it is withheld a field of, it reads the rows unfiltered by those columns.
  
  **Unchanged.** A query that names none of those columns answers as before, for every caller. System-context reads are not judged. A deployment without the security service answers as before: the columns are served whole there, so a filter over them discloses nothing the rows do not. The approvals service door's own search keeps its own rule for the snapshot.
- 30c530e: fix(plugin-audit)!: a read of the compliance ledger returns only the rows about records the caller can read, the same way a read of the activity stream is narrowed (#21175)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) a narrowing of what a READ returns, on one platform object, decided at request time: a sys_audit_log row that names a record (object_name, record_id) is served to a caller exactly when that caller's own engine read of the record finds it. No authorable key, spelling, value domain, export or stored metadata shape moves: the sys_audit_log object definition is byte-identical, every query shape parses as before, the package barrel exports nothing new and nothing less, and no stored row is rewritten. There is therefore nothing for an author to convert and nothing for `objectstack migrate meta` to reach. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers a read-visibility rule and this diff adds none (not registered / already-registered); and the change is runtime behaviour, not a published TypeScript declaration (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING**: this narrows what a read of `sys_audit_log` returns to every caller that is not system context, admins included. Some rows an admin was served before are no longer served. It ships as `minor` under the repo's launch-window convention for narrowings.
  
  **What changes.** `AuditPlugin` now mounts the activity stream's parent-record read gate on the compliance ledger. It is an engine middleware, so it narrows `find`, `findOne`, `count` and `aggregate`, which on the generic data doors are the list, its `total`, the by-id read and both query shapes. A ledger row that names a record (`object_name`, `record_id`) is returned only when the caller's own engine read of that record finds it, so the parent object's sharing, RLS and object-level permissions decide. Parent reads are batched, one per parent object. The gate's mechanism is one module shared with the activity stream's gate.
  
  **Rows no longer served:**
  
  - to a caller who cannot read the record a row is about: that row;
  - to every caller that is not system context, admins included, because the gate has no readable record to judge them by:
    - a row about a record that no longer exists: every `delete` row, and every other row about a deleted record;
    - a sign-out row, and a sign-in row whose session has since been removed (sign-out removes the session the row names);
    - a create, read, update or delete row that names no record, a row naming an object the engine does not know, and a row naming the ledger itself.
  
  **Unchanged.** The rows stay stored, and system-context reads still return every row. Rows about no record are served as before, under the ledger's own grant: `config_change` rows, the run-level user-import row, the platform-admin standing rows, and an auth event that carried no session id. A caller who can read a record keeps every row about it, and the field-level redaction of the before/after snapshots applies to the rows that are served, as before. A broad read whose pre-scan reaches the gate's 2,000-row bound fails closed and logs a warning, as the activity stream's does.
  
  **Migration.** No metadata, code or configuration change is needed. A view or report that lists deletions or sign-outs from `sys_audit_log` through the data API now shows fewer rows. A server-side job that must read every ledger row reads it under system context, which this gate does not narrow.

### Patch Changes

- fa0a4b6: fix(platform-objects,plugin-audit): Setup and Studio navigation entries for the console's Audit Log and Integrations & APIs pages (#20142)
  
  The console retired its System Hub card wall and its Developer Hub, which had been the only in-app links to several pages, and registered each page under a component-registry key instead. Framework navigation reaches a console page only through a `type: 'component'` item that names such a key, and no item named them, so each page was reachable only by a typed URL. Two entries now name the pages whose capability ships in the open framework:
  
  | Entry | App / group | `componentRef` | Contributed by | Gate |
  | --- | --- | --- | --- | --- |
  | `nav_audit_log_browser` ("Audit Log Browser") | Setup / Diagnostics, directly under Audit Logs | `audit:log` | `@objectstack/plugin-audit` | none: it lives and dies with the plugin that owns `sys_audit_log` |
  | `nav_integrations` ("Integrations & APIs") | Studio / Developer, after Public Forms | `developer:integrations` | `@objectstack/platform-objects` | none beyond Studio's own `studio.access` |
  
  **Two audit entries, on purpose.** The existing Audit Logs entry (the `sys_audit_log` object view) stays. It carries the named list views, search, and the actor and tenant rendered as resolved lookups. The new page adds one filterable table whose detail drawer pretty-prints a change's before and after JSON, where the record page shows `old_value` / `new_value` as raw text. Neither surface replaces the other.
  
  **No entry for the console's AI Approvals page (`ai:approvals`) here.** Under ADR-0029 D7, each capability plugin contributes its own navigation entries into a Setup slot, and the Setup shell does not enumerate capability objects. The AI pending-action queue belongs to the AI capability, whose provider (`@objectstack/service-ai`) ships in Cloud/Enterprise, not in the open framework. Its entry is therefore that capability's to contribute.
  
  The keys are the ones the console registers at the objectui commit this release's console is built from. Labels ship in all four locales (en, zh-CN, ja-JP, es-ES), with their source hashes recorded. Nothing is removed or renamed, and there is nothing to migrate.
- ba4648d: `sys_comment.reactions` and `sys_comment.mentions` now describe the shape they actually store (#20558)
  
  The two field descriptions are served metadata (field help in the console, and what an AI client reads before it seeds a comment), and both named a shape no producer writes:
  
  | Field | Description was | Description is now | Stored value |
  | --- | --- | --- | --- |
  | `reactions` | `JSON array of emoji reaction objects` | `JSON object mapping each emoji to the list of user ids who reacted` | `{"👍":["usr_1","usr_2"]}` |
  | `mentions` | `JSON array of @mention objects` | `JSON array of the user ids @mentioned in the comment` | `["usr_1","usr_2"]` |
  
  The console's record discussion panel reads and writes `reactions` as that map, and writes `mentions` as that list of ids; the `collab.mention` notification hook reads the ids.
  
  Description text only: no stored value, validation rule or hook changes, and nothing to migrate. The English translation bundle is regenerated from the source description, and the zh-CN, ja-JP and es-ES help texts for both fields are rewritten to match (values only, no key added or dropped).
- 4dfff17: Provenance comments in `plugin-audit` were re-anchored
  
  Comment and docblock lines under `src/` that cited tracker numbers which no
  longer resolve on GitHub now cite the commit in this repository's history that
  decided the matter, and say in their own words what was decided. Comments
  only: no type, schema, export, log or refusal text, or runtime behaviour changes.
- 7184436: fix(plugin-webhooks,plugin-audit,plugin-security): the ja-JP, es-ES and zh-CN object help, descriptions and labels that contradicted their current English source are re-translated (#20653)
  
  Clause-②: no
  
  A translated object leaf that a translator wrote by hand is kept as written
  when its English source changes later, so some leaves went on saying what the
  old source said. On a ja-JP, es-ES or zh-CN console the `sys_webhook` record
  page told an admin that `definition_json` carries the full headers / auth /
  retry / payload configuration, where the English help says credentials are not
  stored there: the signing secret and the custom headers live in the encrypted
  `signing_secret` and `headers_secret` fields.
  
  Eighteen leaves (six paths, in all three locales) whose meaning contradicted
  the current English now match it:
  
  - `@objectstack/plugin-webhooks`: the `sys_webhook.definition_json` help (no
    credentials in the JSON) and the `sys_webhook` description (dispatched by the
    webhook auto-enqueuer onto the shared HTTP outbox, not executed by an HTTP
    connector plugin; declared through `defineStack({ webhooks })` too);
  - `@objectstack/plugin-audit`: the `sys_activity.environment_id` label and help
    (Environment, not Project), and the `sys_audit_log.user_id` label (User: the
    object's separate `actor` field is the actor);
  - `@objectstack/plugin-security`: the `sys_position` description (positions
    distribute capability, not definitions for RBAC access control).
  
  Leaves whose English source only gained detail, was reworded, or was
  title-cased (the `@objectstack/plugin-approvals` status and action options)
  are unchanged. Values only: no key is added or removed, and no provenance
  table changes.
- 2488b98: fix(plugin-audit): an activity row serves a parent field's value only to a reader the security service serves that field (#21081)
  
  Clause-②: no
  
  The activity stream's CRUD mirror composes each row once, at write time, as the system. The row's summary, its record label and its recorded change can carry the values of the parent record's fields. The activity read gate keeps a row for every reader who can read the parent record, so a reader who may not read one of that record's fields was served the field's stored value through the row. This held for a field served masked to the reader, a field gated by `requiredPermissions` the reader does not hold, and a field a permission set the reader holds marks non-readable. The data plane answered the same reader masked or without the key.
  
  The rows are now redacted at read time, keyed on the reading caller, through the security service's own answer: the read projection intersected with the query-side answer, whose difference the contract defines as exactly the fields served masked. The recorded change drops every key the reader is not served. The summary and the record label are each served whole or dropped whole: the mirror now declares, in the row, which parent fields each was composed from, and a text composed from a field the reader is not served is dropped. A text composed only from served fields is kept. The full row stays at rest, and system reads are unchanged.
  
  Rows written before this release carry no such declaration. Their summary and record label are served only to a reader who is served every field of the parent record, until the rows age out with the stream's retention. Rows an app writes itself are served as written, except that a recorded change in the mirror's shape is narrowed the same way.
- fbcc05f: fix(plugin-audit): the compliance ledger's before/after snapshots serve a parent field's value only to a reader the security service serves that field (#21155)
  
  Clause-②: no
  
  The CRUD mirror writes one `sys_audit_log` row per record write, once, as the system. A create row's after-snapshot, an update row's before/after snapshots of each changed field, and a delete row's before-snapshot carry the parent record's stored field values. The ledger is read through the generic data doors under its own object grant and tenant wall, so a reader whose permission sets grant the ledger read was served every snapshot key. This held for a field served masked to the reader, a field gated by `requiredPermissions` the reader does not hold, and a field a permission set the reader holds marks non-readable. The data plane answered the same reader masked or without the key.
  
  Ledger readers are not field-unrestricted by default. The snapshots of create, update and delete rows are now narrowed at read time, keyed on the reading caller, through the security service's own answer: the read projection intersected with the query-side answer, whose difference the contract defines as exactly the fields served masked. Every key the reader is not served is dropped. A reader served every field reads the snapshots byte-identical to the row at rest, and system reads are unchanged. An auditor who must see every field is granted that by a permission set that unmasks those fields.
  
  Rows of other actions are served as written: their snapshot columns are empty, a settings digest, or the administrator roster, and none of them is a parent record's field map. A create, update or delete row whose snapshot cannot be judged key by key (not a JSON object, or no parent object named) loses that snapshot. The activity stream's redaction and this one now share one served-fields helper.
- Updated dependencies [e5c7d07]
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
- Updated dependencies [c876a74]
- Updated dependencies [f1e921a]
- Updated dependencies [7a1faf1]
- Updated dependencies [c9d234c]
- Updated dependencies [3572916]
- Updated dependencies [5a23096]
- Updated dependencies [a94f3ba]
- Updated dependencies [3fbf3ca]
- Updated dependencies [24d521e]
- Updated dependencies [f4ce10c]
- Updated dependencies [b785c3b]
- Updated dependencies [97005ae]
- Updated dependencies [2473e26]
- Updated dependencies [3a89d45]
- Updated dependencies [f379f57]
- Updated dependencies [889139c]
- Updated dependencies [05cb2bc]
- Updated dependencies [7510663]
- Updated dependencies [4bf4e7e]
- Updated dependencies [a6866da]
- Updated dependencies [1a75e39]
- Updated dependencies [cd901d7]
- Updated dependencies [d7631d5]
- Updated dependencies [d830d71]
- Updated dependencies [89801cd]
- Updated dependencies [1ab9892]
- Updated dependencies [fbec216]
- Updated dependencies [35587f7]
- Updated dependencies [cd6d8a5]
- Updated dependencies [ace770d]
- Updated dependencies [ed54768]
- Updated dependencies [99786f9]
- Updated dependencies [5757463]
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
- Updated dependencies [4b4ee88]
- Updated dependencies [b9087d7]
- Updated dependencies [f10d802]
- Updated dependencies [856321f]
- Updated dependencies [6b004c0]
- Updated dependencies [93e9e42]
- Updated dependencies [157baa7]
- Updated dependencies [ca5408c]
- Updated dependencies [ca5408c]
- Updated dependencies [b280546]
- Updated dependencies [975b248]
- Updated dependencies [ebb66aa]
- Updated dependencies [ceee88f]
- Updated dependencies [8460592]
- Updated dependencies [e18fea6]
- Updated dependencies [f750119]
- Updated dependencies [660a9b2]
- Updated dependencies [dcd3309]
- Updated dependencies [f6ccca4]
- Updated dependencies [26437ae]
- Updated dependencies [d67b942]
- Updated dependencies [d1633f3]
- Updated dependencies [32d3b3c]
- Updated dependencies [c6b3a01]
- Updated dependencies [bee75ce]
- Updated dependencies [2742e53]
- Updated dependencies [a75311d]
- Updated dependencies [d98bf24]
- Updated dependencies [8368f1c]
- Updated dependencies [8368f1c]
- Updated dependencies [8368f1c]
- Updated dependencies [31c3996]
- Updated dependencies [95555e7]
- Updated dependencies [657b6b7]
- Updated dependencies [a29a0ea]
- Updated dependencies [83480c6]
- Updated dependencies [013f97d]
- Updated dependencies [5d5e679]
- Updated dependencies [e07566b]
- Updated dependencies [11d28c1]
- Updated dependencies [399e3aa]
- Updated dependencies [ba03198]
- Updated dependencies [94608a7]
- Updated dependencies [c35436c]
- Updated dependencies [58a77db]
- Updated dependencies [b3d7a70]
- Updated dependencies [b3917d9]
- Updated dependencies [c27404f]
- Updated dependencies [a11faee]
- Updated dependencies [2c1cef3]
- Updated dependencies [27c0cf3]
- Updated dependencies [097ef80]
- Updated dependencies [70dae53]
- Updated dependencies [665cab3]
- Updated dependencies [682873d]
- Updated dependencies [1bd14c9]
- Updated dependencies [62b90d7]
- Updated dependencies [cb45469]
- Updated dependencies [f3b16fc]
- Updated dependencies [d6d6e87]
- Updated dependencies [df1feae]
- Updated dependencies [336e191]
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
- Updated dependencies [d2bc644]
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
- Updated dependencies [00f045d]
  - @objectstack/spec@17.6.0
  - @objectstack/platform-objects@17.6.0
  - @objectstack/objectql@17.6.0
  - @objectstack/core@17.6.0
  - @objectstack/metadata-core@17.6.0
  - @objectstack/types@17.6.0

## 17.5.0

### Minor Changes

- 271d6bb: Record the acting agent on the audit row — ADR-0090 D10 rule 4 dual attribution
  
  A `sys_audit_log` row written by an MCP OAuth client acting for a human used to
  be byte-identical to a row that human wrote in the Console. The envelope carried
  the delegation (`principalKind: 'agent'` + `onBehalfOf`), the row did not, and
  nothing in between copied it: `assembleExecutionContext` consumed the OAuth
  `azp` as a boolean and dropped the value, so the acting client did not exist
  downstream of the door at all.
  
  The delegation now travels the whole way and lands on the row:
  
  - `ExecutionContext.performedBy` (`{ clientId }`) — decided at the `/mcp` OAuth
    door, on the same branch that already decides `principalKind: 'agent'` and
    `onBehalfOf`; a member of the closed entry field set like every other.
  - `HookContext.provenance.performedByClientId` — the hook-layer carrier, beside
    `flowRunId` and `attributedUserId`. Provenance, not `session`: no
    caller-gating hook may read the client as the caller.
  - `sys_audit_log.metadata` gains `{ performed_by, on_behalf_of }` on a delegated
    write, and nothing at all on a personal one — the two shapes are told apart by
    absence rather than by guesswork.
  
  Additive, and attribution only. `user_id` stays the human, so owner-stamping,
  `current_user.*` RLS and the `sys_user` join are untouched (ADR-0073 D3 —
  attribution is not ownership). `actor` is untouched too: ADR-0118 D1/D5 keeps
  that column two-valued — a user id, or `null` for the system — and answers
  "which non-user acted" with an added attribution field rather than a second
  actor vocabulary. No existing row changes meaning, and no historical row is
  rewritten.
  
  Rule 4's third element, the run id, is NOT delivered here and is not declared
  either: nothing on the request path mints one today (`ExecutionContext.traceId`
  is declared but resolved by no transport entry point), and declaring a carrier
  nothing populates is the defect this change exists to close.
- 877dc03: The walled boot records platform-admin standing on the existing audit ledger, so «who held administrator standing, and from when» survives the move off the stored grant row (#18412).
  
  Platform-admin standing moved from a **stored grant row** to **config-derived, request-time resolution** (#11663 re-anchor, ADR-0131). The row carried its own history; config carries none. After the migration the only trace of a grant or a revocation was a change to `OS_PLATFORM_OWNER_EMAIL` plus a restart — the product keeps no environment-variable history and an auditor cannot read one. `sys_audit_log` recorded the ACTIONS all along; what had no writer at all was the **basis** of the authority behind them.
  
  The answer was already being computed and thrown away: `resolvePlatformAdminStanding` builds the per-entry summary at every walled boot and the bootstrap logs it at `info`.
  
  - **`@objectstack/plugin-audit`** — `sys_audit_log.action` declares one new value, `platform_admin_standing_change`, WRITER-FIRST (the only way a value is allowed onto that enum). Its rows appear on the shipped, unfiltered `recent` and `all_events` views; ⛔ no new list view, ⛔ no new object, ⛔ no new configuration key.
  - **`@objectstack/plugin-security`** — the walled bootstrap compares the resolved standing against the last snapshot already on the ledger and writes **one entry per CHANGE of standing**, plus the **first-boot baseline**. A restarted rig writes nothing. Each row carries, per declared entry, the declared spelling, whether an account exists, whether it is verified, and which user id holds standing; `old_value` and `new_value` state both sides of the delta, and `old_value` is null on the baseline row and only there.
  - **The `single` posture is untouched.** It still promotes the first registrant and still writes a durable grant row, so the durability this restores is walled-posture-specific.
  - ⭐ **`organization_id` is NULL on this row, deliberately and by maintainer ruling** (2026-09-18, director batch #153 item 2). The record is deployment-level by construction: ADR-0131 §1.5 rejects inventing a platform organization in its own words («it is the natural repair and the wrong one … exists only to give NULL a new name»), a tenant id would file a whole-deployment fact behind one tenant's wall, and the first-boot baseline is written before any `sys_organization` row exists at all. This follows the tree's four existing deployment-level audit writers, and is the shape ADR-0131 D7 will later make structural by dropping the column. The exception is recorded beside the write, on the card, and in a pin — ⛔ it is not a gap waiting to be repaired.
  - **Nothing here widens who holds standing or what standing permits.** The derivation site is untouched; this adds a RECORD of authority, never a grant of it.
  - **Best-effort, and never fatal to boot.** A deployment that never mounted the optional `@objectstack/plugin-audit` skips silently — an unmounted ledger is a composition choice, not a fault. A ledger read that is REFUSED writes nothing and says so: «cannot tell» is not «first boot», and reading it that way would file a fresh baseline on every restart. A mounted ledger whose insert fails reports a durability degradation on the `error` channel.

### Patch Changes

- a6a1de4: **The read-audit failure report now speaks once per CAUSE instead of once per PROCESS, and prints the telemetry-datasource remedy only for the cause it is the remedy for.**
  
  `installReadAuditWriter`'s `reportReadAuditWriteFailure` (`read-audit.ts`) carried its own process-level `failureReported` boolean and its own fixed message literal — the third independent copy of the pair #15166 fixed in `audit-writers.ts` and #17452 fixed in `auth-event-audit.ts`. Both defects were live on a seam the repo has already declared durability-critical (`persistReadAuditRows` is registered in `DURABILITY_CRITICAL_CALLEES`):
  
  - **The first failure of any cause silenced every later failure of every other cause for the life of the process.** A server could keep losing record-view batches for hours to a second, unrelated fault with one `error` line at the top of the log describing the first — and record-view rows are written from a buffer off the request path, so no in-flight request is left to notice. The dedupe key is now the failure's identity, `auditFailureCauseKey`, imported from `audit-writers.ts` rather than re-spelled. A repeat of an already-reported cause still degrades to `debug`; a NEW cause gets its own `error` line, once.
  - **The ADR-0057 §3.6 / `OS_TELEMETRY_DB` datasource guidance printed unconditionally**, so a fault with nothing to do with datasource routing (an `ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED` refusal, say) sent the operator to check something that was working. The guidance is not deleted and not weakened — it is asked for through the shared `isMissingTableError` predicate and printed for exactly the missing-table cause it was written for; every other cause now gets the driver's own verdict quoted at the head of the line plus the fix that matches it.
  
  **Behaviour that deliberately does not change:** the once-per-degradation anti-noise rule itself (a repeat of the same cause is still one line), the `error`-then-`warn` sink fallback (#9657), and the rule that an audit failure never reaches the read.
  
  No API, option or type moves; nothing an author writes changes.
  
  Clause-②: no
- 5636641: The activity-timeline summary resolves a reference field's target through `referenceTargetOf` instead of the materialized `reference` carrier, so a `trackHistory`'d `{ type: 'user' }` field authored without one is planned, read and rendered as a name instead of silently showing the raw id (#19264).
  
  `audit-writers.ts` admitted `user` as a reference type and then required an EXPLICIT `reference` on it. The spec declares exactly the opposite for that type: `IMPLICIT_REFERENCE_TARGETS` (`@objectstack/spec/data`) says a `user` field's target is "a CONSTANT OF THE TYPE, so `reference` on a `user` field materializes that constant; it does not supply it. Metadata authored without it (hand-written JSON, an AI author, a Studio form) is **fully specified, not under-specified**." So the one spelling the contract calls complete was the one the reader refused — and it refused it **silently**: the field was simply absent from the read plan, and the timeline rendered `usr_1` where every other reference field showed a name.
  
  - **Four sites, not two.** The target is the key of the `id → title` map, so it has two ends: the two read planners (`planTrackedLookupReads`, `planMilestoneTokenReads`) build the plan under it and the two renderers (`renderTrackedChangeSummary`, `renderMilestoneSummary`) look the resolved titles back up under it. All four now ask one helper, so repairing the plan alone cannot pay for a read whose result the renderer then fails to find.
  - **Nothing else widens.** The admitted types are unchanged (`lookup`, `master_detail`, `user`), so a `lookup` / `master_detail` whose author-chosen target is absent still names nothing, is still left out, and still issues no read — `tree` is deliberately not added.
  - **A padded carrier can no longer split the key.** The planners used to `trim()` and the renderers did not, so `reference: ' crm_account '` produced two keys and no title; one helper trims once for both ends.
  - **The unreadable-carrier behaviour is unchanged.** `referenceTargetOf` reads the carrier through `referenceCarrierOf`, which throws for an object- or array-valued `reference`; that throw is caught at the helper because this code runs inside `writeAudit`'s summary composition, which is not inside the `try` that guards the audit row write — an escaping `TypeError` would turn a display-enrichment miss into a failure on the audited write's own path. Such a carrier is left out exactly as it was before.
  - **No authoring change.** Metadata that already spells `reference: 'sys_user'` resolves to the same target it always did; nobody has to restate the constant.
- ab48938: A lost audit row is reported once per failure CAUSE, not once per process, and the first line names the cause instead of a fixed remedy.
  
  `reportAuditWriteFailure` — the best-effort catch around `persistAuditTrailRow` — deduped on a single process-wide boolean. After the first failure of any cause, every later failure of every *other* cause degraded to `debug` for the life of the process, so a long-running server could keep losing compliance rows for hours to a second, unrelated fault with one `error` line at the top of the log describing the first. `persistAuditTrailRow` is registered in the durability-degradation vocabulary precisely because a lost audit row must be reported at `error`.
  
  The dedupe key is now the failure's identity — the error `code` (or its absence) together with the object being audited. A repeat of an already-reported cause still degrades to `debug`, exactly as before; a new cause reports at `error`, once. The key is built from the `code` and **never** the message: a driver names the offending row in its message, so a message-keyed dedupe would grow one `error` line per failed write. Keyed on the code, the reported-cause set is bounded by the boot-declared object registry and the driver's code vocabulary and does not grow with traffic — measured at 65 lines for 6,500 failed writes and the same 65 for 26,000.
  
  The first `error` line now leads with the underlying code and message, which were already computed at the call site and passed only into the `debug` payload. The ADR-0057 §3.6 telemetry-datasource guidance is kept — it is the correct remedy for the "no such table" cause it was written for — but is now printed only for that cause, decided by the shared `isMissingTableError` predicate for both tables this writer writes. Previously it was printed unconditionally, so an organization refusal was answered with "check the datasource", sending the operator to inspect something that was working.
  
  `@objectstack/types` is added as a dependency for that predicate, rather than hand-rolling a second driver-error vocabulary.
- cb648cb: A lost auth-event row is reported once per failure CAUSE, not once per process, and the first line names the cause instead of a fixed remedy.
  
  `auth-event-audit.ts` — the writer behind the `login` / `logout` rows in `sys_audit_log` — carried its own, independent copy of both defects the record-level audit writer was fixed for. `reportAuthEventWriteFailure` deduped on a single process-wide boolean, so after the first failure of any cause, every later failure of every *other* cause degraded to `debug` for the life of the process: a long-running server could keep losing sign-in and sign-out rows for hours to a second, unrelated fault, with one `error` line at the top of the log describing the first. `persistAuthEventAuditRow` is registered in the durability-degradation vocabulary precisely because a lost audit row must be reported at `error`.
  
  The dedupe key is now the failure's identity — the error `code` (or its absence) together with the object the rows are about. A repeat of an already-reported cause still degrades to `debug`, exactly as before; a new cause reports at `error`, once. The key is built from the `code` and **never** the message: a driver names the offending row in its message, so a message-keyed dedupe would grow one `error` line per lost row. Keyed on the code, the reported-cause set is bounded by the driver's code vocabulary and does not grow with traffic — measured at one `error` line for 200 failed sign-ins carrying 200 distinct messages under one code, and the same one line for 200 carrying no code at all.
  
  The first `error` line now leads with the underlying code and message, which were already computed at the call site and passed only into the `debug` payload. The ADR-0057 §3.6 telemetry-datasource guidance is kept — it is the correct remedy for the "no such table" cause it was written for — but is now printed only for that cause, decided by the shared `isMissingTableError` predicate for the one table this writer writes. Previously it was printed unconditionally, so an organization refusal was answered with "check the datasource", sending the operator to inspect something that was working.
  
  The cause-key helpers are imported from the record-level writer in this same package rather than re-spelled here: a second copy of that key is how these defects reached this file, so a third spelling would repeat the mistake. No published export is added or changed.
- 8d4690b: fix(plugin-audit): record-view rows keep the VIEW instant instead of the buffer-drain instant (#16829)
  
  `sys_audit_log`'s `record_views` rows answer "when did this user look at this record?". Read auditing batches its INSERTs off the request path by design, so `buildRow` writes `created_at: event.viewedAt` rather than letting the column's `NOW()` default stamp a whole batch with one flush timestamp — up to `flushIntervalMs` after the fact, with read order inside the window destroyed.
  
  `persistReadAuditRows` wrote that row under `{ context: { isSystem: true } }`, and the module's comment cited that flag as what carried the view instant through. It never was. `isSystem` exempts a write from the readonly strip; the layer that decides `created_at` on an insert is the audit stamp hook `sys_stamp_audit_insert`, which reads `session.preserveAudit` and has never read `isSystem`. What was actually carrying the value was that hook's pre-#15964 line, `record.created_at = record.created_at ?? now` — client-preferred on every insert, with no flag and no privilege required. #15964 closed that accident (maintainer ruling 2026-09-06), and the ordinary branch has stamped `now` since: on this path, the flush instant.
  
  The write now declares both context keys, for two different layers:
  
  ```ts
  await engine.insert(
    'sys_audit_log',
    rows as any,
    { context: { isSystem: true, preserveAudit: true } } as any,
  );
  ```
  
  `isSystem` still carries the readonly-strip exemption the row needs; `preserveAudit` is the one the stamp hook reads. `preserveAudit` is the ruled historical-import channel (#3493, reaffirmed by #15964's ruling) — the door audit left open for reinstating an original timeline — and a view row's original timeline is the moment of the view, so this use is inside its declared purpose rather than a bypass of it.
  
  **What changes for a deployment.** Only for deployments that opted objects in to record-view auditing (`AuditPlugin`'s `readAudit.objects`). Rows written from now on carry the view instant. ⛔ Rows already written under the flattened behaviour are not repaired by this change: their `created_at` is the drain time of the batch they were in, and the view instant they should have carried was never persisted anywhere else, so it cannot be recovered. Only builds cut from `main` after #15964 are affected — the objectql half has not shipped in a published version.
  
  **No exported symbol, schema, route or config key moves.** The only observable change is that a `created_at` this writer already intended to write now survives.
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
- Updated dependencies [305e7fc]
- Updated dependencies [839d1b0]
- Updated dependencies [2fc092b]
- Updated dependencies [2dfe070]
- Updated dependencies [6059b29]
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
- Updated dependencies [0e51278]
- Updated dependencies [48203ff]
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
- Updated dependencies [eea7ccc]
- Updated dependencies [097d268]
- Updated dependencies [182bbde]
- Updated dependencies [5ce3705]
- Updated dependencies [24d622b]
- Updated dependencies [0252320]
- Updated dependencies [2eb4724]
- Updated dependencies [e04a0af]
- Updated dependencies [6b97a20]
- Updated dependencies [e7ff9c2]
- Updated dependencies [75237a9]
- Updated dependencies [920f887]
- Updated dependencies [8a017af]
- Updated dependencies [497655f]
- Updated dependencies [ada7012]
- Updated dependencies [3a9ad22]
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
- Updated dependencies [17005cc]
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
- Updated dependencies [fe0ae5c]
- Updated dependencies [99fcb4a]
- Updated dependencies [55095cc]
- Updated dependencies [0f1cd83]
- Updated dependencies [a3d4c59]
- Updated dependencies [922c755]
- Updated dependencies [74832b6]
- Updated dependencies [1aa5026]
- Updated dependencies [ef67b47]
- Updated dependencies [2b80461]
- Updated dependencies [2bdb81f]
- Updated dependencies [cd5fdaa]
- Updated dependencies [b9d5422]
- Updated dependencies [c7448dc]
- Updated dependencies [627382b]
- Updated dependencies [a675ad4]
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
- Updated dependencies [1f05ea4]
- Updated dependencies [922923b]
- Updated dependencies [2cac363]
- Updated dependencies [fc91239]
- Updated dependencies [e6c34f6]
- Updated dependencies [062f5cd]
- Updated dependencies [0318faf]
- Updated dependencies [5d8319f]
- Updated dependencies [43f4766]
- Updated dependencies [4fef271]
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
- Updated dependencies [875e9ad]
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
- Updated dependencies [74fb2f7]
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
- Updated dependencies [c736eaa]
- Updated dependencies [4d0bd23]
- Updated dependencies [4045781]
- Updated dependencies [ecf56e7]
- Updated dependencies [0e658fb]
- Updated dependencies [9529989]
- Updated dependencies [236cec1]
- Updated dependencies [5c5b67f]
- Updated dependencies [eec56c3]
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
- Updated dependencies [8cbc3c0]
- Updated dependencies [4ec3987]
- Updated dependencies [5b9402d]
- Updated dependencies [2cf9db7]
- Updated dependencies [dc1b986]
- Updated dependencies [655e8c0]
- Updated dependencies [041c8cf]
- Updated dependencies [5dba7f3]
- Updated dependencies [e3277c3]
- Updated dependencies [cc6dfd9]
- Updated dependencies [7536721]
- Updated dependencies [7536721]
- Updated dependencies [9df3934]
- Updated dependencies [0b83e01]
- Updated dependencies [ebc6afe]
- Updated dependencies [6696056]
- Updated dependencies [0e06f3b]
- Updated dependencies [c1dfa52]
- Updated dependencies [afc3b64]
- Updated dependencies [2548ba5]
- Updated dependencies [9282578]
- Updated dependencies [ecf90b2]
- Updated dependencies [2bbb462]
- Updated dependencies [90ff10a]
- Updated dependencies [3bd221d]
- Updated dependencies [2bbebf5]
- Updated dependencies [369bcbe]
- Updated dependencies [3bd28e2]
- Updated dependencies [9347c1f]
- Updated dependencies [c164186]
- Updated dependencies [e7344f0]
- Updated dependencies [4d7e740]
- Updated dependencies [de091b5]
- Updated dependencies [8490127]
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
- Updated dependencies [b276d44]
- Updated dependencies [3f86dc5]
- Updated dependencies [aa04ea2]
- Updated dependencies [172b4cf]
- Updated dependencies [4463966]
- Updated dependencies [67c98f6]
- Updated dependencies [b98fbc2]
- Updated dependencies [e7f69db]
- Updated dependencies [b373596]
- Updated dependencies [7465eeb]
- Updated dependencies [84156c7]
- Updated dependencies [e0f17a3]
- Updated dependencies [0bf85ea]
- Updated dependencies [1df29df]
- Updated dependencies [8a44ce7]
- Updated dependencies [ca753c0]
- Updated dependencies [8ecbe0f]
- Updated dependencies [6a4aec7]
- Updated dependencies [d624002]
- Updated dependencies [e4471e6]
- Updated dependencies [e8fcf55]
- Updated dependencies [a08e059]
- Updated dependencies [fe677ae]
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
- Updated dependencies [437bb0d]
- Updated dependencies [49144fc]
- Updated dependencies [e2c4e12]
- Updated dependencies [08c8484]
- Updated dependencies [93cfc3f]
- Updated dependencies [6ac33a5]
- Updated dependencies [cfe2387]
- Updated dependencies [443b2f4]
- Updated dependencies [7e7fab7]
- Updated dependencies [b09ce67]
- Updated dependencies [4df101c]
- Updated dependencies [6a6a17b]
- Updated dependencies [733822c]
- Updated dependencies [e5cf27d]
- Updated dependencies [a91d12a]
- Updated dependencies [bea6d2e]
- Updated dependencies [f415bcf]
- Updated dependencies [615c468]
- Updated dependencies [5f9d7d7]
- Updated dependencies [31d281d]
- Updated dependencies [569d4d2]
- Updated dependencies [9e9bb46]
- Updated dependencies [0d7ed5a]
- Updated dependencies [2aa25ef]
- Updated dependencies [0e1afe8]
- Updated dependencies [288611e]
- Updated dependencies [dfd8e39]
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
- Updated dependencies [17e4f52]
- Updated dependencies [dcd3bce]
- Updated dependencies [c5d6b2b]
- Updated dependencies [2d91c9a]
- Updated dependencies [2f122b6]
- Updated dependencies [b285508]
- Updated dependencies [2c31070]
- Updated dependencies [7db1332]
- Updated dependencies [4a1df19]
- Updated dependencies [aeb0557]
- Updated dependencies [1c1b8c8]
- Updated dependencies [05077d4]
- Updated dependencies [ba5927f]
- Updated dependencies [75b2169]
- Updated dependencies [de8c973]
- Updated dependencies [9801da1]
- Updated dependencies [65352b7]
- Updated dependencies [e956924]
- Updated dependencies [2304b16]
- Updated dependencies [c7ad16f]
- Updated dependencies [48efe91]
- Updated dependencies [fb38607]
- Updated dependencies [dc07593]
- Updated dependencies [e967cbd]
- Updated dependencies [9bf5e67]
- Updated dependencies [8255a51]
- Updated dependencies [b2b6a06]
- Updated dependencies [8538edf]
- Updated dependencies [d1c01ff]
- Updated dependencies [6427e2c]
- Updated dependencies [9e1689f]
- Updated dependencies [b057434]
- Updated dependencies [f6ceddc]
- Updated dependencies [92ea760]
- Updated dependencies [4c42fd1]
- Updated dependencies [5f392f0]
- Updated dependencies [a362e0e]
- Updated dependencies [f26fb8e]
- Updated dependencies [bc2ec80]
- Updated dependencies [0da638c]
- Updated dependencies [041d9fd]
- Updated dependencies [f03f6c7]
- Updated dependencies [b8ec127]
- Updated dependencies [cf79182]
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
- Updated dependencies [80aef80]
- Updated dependencies [c3ebe4a]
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
- Updated dependencies [0a56d3b]
- Updated dependencies [f8e5790]
- Updated dependencies [d2c1d19]
- Updated dependencies [681871e]
- Updated dependencies [54e8234]
- Updated dependencies [706ad0f]
- Updated dependencies [288fe9c]
- Updated dependencies [d127f9b]
- Updated dependencies [4bbf766]
- Updated dependencies [c17b494]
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
- Updated dependencies [6af2901]
- Updated dependencies [96451ec]
- Updated dependencies [0f38ab0]
- Updated dependencies [cca1dc0]
- Updated dependencies [9cdffbe]
- Updated dependencies [331a1a2]
- Updated dependencies [9788f1e]
- Updated dependencies [980dc78]
- Updated dependencies [5c8f5af]
- Updated dependencies [3cf6449]
- Updated dependencies [3cf6449]
- Updated dependencies [2bd53f1]
- Updated dependencies [576d5df]
- Updated dependencies [5f9f846]
- Updated dependencies [5a95b0e]
- Updated dependencies [5d527f7]
- Updated dependencies [5bf2330]
- Updated dependencies [9165d5c]
- Updated dependencies [d9e1587]
- Updated dependencies [07150b3]
- Updated dependencies [143c715]
- Updated dependencies [fb2bccf]
- Updated dependencies [5b5bd36]
- Updated dependencies [2e8e118]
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
- Updated dependencies [8c9bd8f]
- Updated dependencies [f3e3d59]
- Updated dependencies [9bd4344]
- Updated dependencies [029d8a4]
- Updated dependencies [4215417]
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
  - @objectstack/platform-objects@17.5.0
  - @objectstack/core@17.5.0
  - @objectstack/types@17.5.0
  - @objectstack/metadata-core@17.5.0
  - @objectstack/objectql@17.5.0

## 17.4.0

### Patch Changes

- Updated dependencies [fe0d9a4]
- Updated dependencies [ecd2158]
- Updated dependencies [f2b5e46]
- Updated dependencies [2ed6be6]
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
- Updated dependencies [159dbad]
- Updated dependencies [7079694]
- Updated dependencies [7783738]
- Updated dependencies [a56baa2]
- Updated dependencies [68437d4]
- Updated dependencies [abb140c]
- Updated dependencies [8333a6c]
- Updated dependencies [3e3ecb0]
- Updated dependencies [3030369]
- Updated dependencies [4b3955e]
- Updated dependencies [d5d8d50]
- Updated dependencies [e08892d]
- Updated dependencies [ae05f2e]
- Updated dependencies [b548e43]
- Updated dependencies [c463d03]
- Updated dependencies [64bd6a3]
- Updated dependencies [13c48c2]
- Updated dependencies [b0529e1]
- Updated dependencies [66dc6ab]
- Updated dependencies [6f94458]
- Updated dependencies [6e67b86]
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
- Updated dependencies [51ae731]
- Updated dependencies [af7edfe]
- Updated dependencies [25a3d91]
- Updated dependencies [b60f48b]
- Updated dependencies [c78c918]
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
- Updated dependencies [554a160]
- Updated dependencies [f7da71e]
- Updated dependencies [7f745c3]
- Updated dependencies [0a038cc]
- Updated dependencies [26144c2]
- Updated dependencies [e9fcd6b]
- Updated dependencies [97adce2]
- Updated dependencies [a83482c]
- Updated dependencies [5eb24f8]
- Updated dependencies [2a3decc]
- Updated dependencies [cc00df2]
- Updated dependencies [cc00df2]
- Updated dependencies [f4e6adf]
- Updated dependencies [ee4a59b]
- Updated dependencies [4db3c61]
- Updated dependencies [5ca314a]
- Updated dependencies [e0af1a8]
- Updated dependencies [11f848e]
- Updated dependencies [4771bd9]
- Updated dependencies [414c1fc]
- Updated dependencies [22c0279]
- Updated dependencies [c930f85]
- Updated dependencies [0db2947]
- Updated dependencies [92b5d7f]
- Updated dependencies [613bfbd]
- Updated dependencies [abae16a]
- Updated dependencies [e6279dc]
- Updated dependencies [094b8fd]
- Updated dependencies [c7aca0d]
- Updated dependencies [c1d8f98]
- Updated dependencies [8e0b297]
- Updated dependencies [d4f9b2a]
- Updated dependencies [5f7fa1d]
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
- Updated dependencies [9408b7f]
- Updated dependencies [ec0a6e7]
- Updated dependencies [2bb0614]
- Updated dependencies [b3820c3]
- Updated dependencies [e9fcd6b]
- Updated dependencies [4df2a98]
- Updated dependencies [9bcd9be]
- Updated dependencies [b398ad2]
- Updated dependencies [eddd612]
- Updated dependencies [99261a7]
- Updated dependencies [81b426f]
- Updated dependencies [001af1c]
- Updated dependencies [fb77aa5]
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
  - @objectstack/core@17.4.0
  - @objectstack/objectql@17.4.0
  - @objectstack/platform-objects@17.4.0
  - @objectstack/metadata-core@17.4.0

## 17.3.0

### Minor Changes

- 599515d: Four more system objects declare their polymorphic pointer pair (#11386, ADR-0052 §5, adopting the carrier #11339 landed): `sys_audit_log.record_id`, `sys_approval_request.record_id`, `sys_record_share.record_id` and `sys_share_link.record_id` now carry `referenceVia: 'object_name'`. A seed row addressing one of these by the target's natural key resolves against the object its sibling column names, per row — so a packaged app can ship audit history, pending approvals, record grants and share links that actually attach to the records they are about, and the queries that give each row its meaning (the `{object_name, record_id}` index, the pending-request lock, the sharing middleware's grant lookup, the share link's fail-closed record-existence gate) match on the target's real id.
  
  The accept/reject contract changes with it on those four objects, deliberately and in the already-ruled direction: an unresolvable pointer on a DECLARED pair is a loud, counted failure instead of the old silent verbatim store. On a grant table that is the sharper win — a share whose `record_id` stayed a natural key enforced nothing while displaying as a grant, and was then deleted by the orphan sweep for describing a record that does not exist. Internal-id-shaped values still pass through verbatim, so a demo row about an already-deleted record (an `action: 'delete'` audit row) stays authorable. Undeclared text columns are untouched.
  
  The fifth object surveyed, `sys_automation_run` (`trigger_object` / `trigger_record_id`), deliberately STAYS UNDECLARED. Its pair has the same shape but its rows are not content about a record: a `paused` row is a live continuation the engine rehydrates on boot, terminal rows are telemetry under a 30-day sweep, and the object has no natural key to address rows by. The verdict, its reasons, and what would have to change to flip it are recorded on the field itself and pinned by a test.
- 8d237b4: Seeds can now address an ActivityPointer (#11339, ADR-0052 §5): a `text` field may declare `referenceVia: '<sibling>'`, marking it as the id half of a polymorphic pointer pair whose target object the sibling column names per row (`sys_activity.record_id` via `object_name`, `source_id` via `source_object` — both now declared). The seed loader resolves such pointers as natural keys against the object each row names — the same externalId probes, in-memory map and pass-2 deferral static lookup references use — so a packaged app's seed can ship timeline rows that actually attach to their records, and the shipped console filter `{ object_name, record_id }` matches them.
  
  The accept/reject contract changes with it, deliberately: an unresolvable pointer on a DECLARED pair is now a loud, counted failure (`success: false`, `error`-level log, record dropped when no pass 2 can heal it) instead of the old silent verbatim store — a row that rendered on no timeline and matched no filter. Undeclared text columns are untouched: only `referenceVia` opts a pair in. Authoring contradictions are refused at parse time (`referenceVia` is text-only and mutually exclusive with `reference`) and at `ObjectSchema.create` (the sibling must be a declared field). Internal-id-shaped values still pass through verbatim, so seeds wiring real ids keep working.

### Patch Changes

- 30928a6: fix(i18n): read the provenance companion at serving time, not only record it (#12642)
  
  Maintainer ruling #12069 Option A (#11671) landed translation provenance as
  **two** halves: `os i18n extract --source-hashes` RECORDS which source revision
  a generated leaf is still a byte copy of, and `withSourceFallback` READS those
  records at serving time and substitutes the current source for a leaf whose
  source has moved underneath it. The recording half was then rolled out to every
  bundle set. The reading half was not — measured on `main`: provenance
  **recorded in 9 of 9** bundle sets and **read at serving time in 1**.
  
  The other eight assembled their `TranslationBundle` straight from the raw
  generated modules and never consulted the companion sitting beside them, so
  they recorded the drift and went on serving the superseded draft. Nothing said
  so: `check:i18n` compares key sets and they still matched, `check:i18n-coverage`
  counts a present leaf as translated, and `check:i18n-stale-fill`'s cross-locale
  rule needs a SECOND locale holding the same stale bytes before it can testify.
  The measured case had one locale and no second witness.
  
  All eight are wired here, in the shape `@objectstack/platform-objects`'s own
  `metadata-translations/index.ts` uses — the committed
  `<locale>.source-hashes.generated.ts` passed as the fourth argument, the third
  left `undefined` because these sets have no hand-authored sections. Provenance
  is now recorded in 9 of 9 sets and served in 9 of 9.
  
  `@objectstack/plugin-webhooks` was the last of them and is the only one whose
  manifest changed: `withSourceFallback` lives in `@objectstack/platform-objects`,
  which that package did not declare. It was **already in that package's install
  closure** through `@objectstack/service-messaging`, so the edge declares a
  resolution that already resolved rather than adding a package to the graph —
  and relying on it undeclared would have been a phantom dependency under this
  repo's strict package manager.
  
  `check:i18n-stale-fill` gains a second verdict, **UNSERVED PROVENANCE**, so this
  cannot silently come apart again: a bundle set that commits a companion and
  does not consult it at serving time now fails the build, including a tenth set
  that lands tomorrow.
  
  **Graded `patch`, and the grade is the interesting part.** No API changes, no
  new exported surface, and no key set moves — substitution was chosen over
  deletion precisely so key-set claims stay put (ruling #8765 Option B). What
  changes is which STRING a stale leaf serves. On this tree that is **zero
  leaves**: a record is only ever written for a leaf that IS a byte copy of the
  current source, so the companions arrive 0-stale by construction. The change is
  in what happens the next time a source string moves — the reader sees the
  English source rather than a superseded draft of it, which is the same
  degradation an untranslated key already produces and not a new state.
- de47336: chore(i18n): roll the generated-leaf provenance companion out to the remaining bundle sets (#12559)
  
  `os i18n extract --source-hashes` (#11671, maintainer ruling #12069 Option A)
  records, per generated translation leaf, the digest of the source revision that
  leaf is **still a byte copy of** — the one signal that tells a stale fill from a
  real translation once the source has moved and the two stopped being
  distinguishable by value. It shipped opt-in, and exactly one of the nine i18n
  bundle sets opted in. A landed detector, a changeset announcing it and a green
  gate read together as *"generated translation staleness is now caught"*; for
  eight of nine sets it was not, and the thing making it not caught was a single
  absent flag in an extract config — invisible from all three of those surfaces.
  
  **All eight remaining sets now opt in** — `plugin-approvals`, `plugin-audit`,
  `plugin-security`, `plugin-sharing`, `plugin-webhooks`, `service-messaging`,
  `service-realtime`, `service-storage`. Each documents `source-hashes` in its
  extract config and commits three `<locale>.source-hashes.generated.ts`
  companions, produced by the same extract run as the bundles they sit beside
  (`check:i18n` compares them byte-for-byte, so they cannot be written by hand).
  `check:i18n` now reports 7 bundles per set where it reported 4, and 11 for
  `platform-objects` where it reported 8.
  
  **Records count what is currently RECORDABLE, never what is covered.** A record
  is written only for a leaf that *is* right now a byte copy of the current
  source, so a fully translated locale starts with an empty table — which is the
  instrument armed, not an instrument that measures nothing: the entry appears by
  itself on the first extract after a leaf becomes a fill. Measured at this
  commit, per set over its three translated locales: `service-messaging` 289,
  `plugin-approvals` 61, `plugin-security` 33, `plugin-webhooks` 20,
  `plugin-audit` 8, `service-storage` 7, `plugin-sharing` 1 (es-ES only; zh-CN and
  ja-JP are fully translated and start empty), `service-realtime` 0 (all three
  locales fully translated). **419 records written across the eight sets, 0
  stale.**
  
  **One extractor fix the rollout forced.** `--source-hashes` had one user, and
  that user commits both generated sections, so the interaction with
  `--no-metadata-forms` had never been exercised. The provenance table is computed
  over every generated section the extractor builds; the eight sets here commit no
  metadata-forms bundle, and their `metadataForms` subtree — absent from their
  merge baseline — arrives as a fresh `--fill=default` copy of `en`, so every leaf
  of it was recordable. First measured on `plugin-audit`: **763 records, of which
  2 were its own objects and 761 were digests of the Studio metadata-form baseline
  `@objectstack/platform-objects` owns.** Those records are unreadable in the
  package holding them and would have rewritten all 24 companions on any unrelated
  `*.form.ts` change in `packages/spec` — the cross-package coupling ADR-0029 D8
  and every `bundle-ownership.test.ts` keep out of committed bundles. The
  companion now covers exactly the sections a run commits, decided by the same two
  predicates that decide the bundle files. `platform-objects` commits both, so its
  three committed companions are byte-for-byte unchanged.
  
  **Grade: `patch`, and behaviour on the day it lands is unchanged for every
  leaf.** A record is written only where a leaf is currently a byte copy of the
  **current** source, so every record written equals the current digest and none
  of them can be stale; the mechanism cannot arrive red. No committed translation
  bundle changed a byte, no public API moved, and no leaf's rendered text changed.
  `narrowToCommittedSections` is new but internal to `@objectstack/cli` — the
  package's entrypoint does not re-export the extractor utils.
  
  **What this does not do**, stated so the boundary is not inferred wrongly a
  second time: these eight sets now *record* provenance. Reading it at serving
  time is `withSourceFallback`, and that is still wired in
  `@objectstack/platform-objects` alone — so a stale fill in one of the eight is
  now recorded and reportable, but not yet substituted at runtime. Tracked
  separately.
- f64668d: fix(plugin-audit,plugin-security): declare sourced bounds on the four keyed text columns that break MySQL schema-sync (#12059)
  
  Four text columns that a declared index keys on carried no `maxLength`, so
  `driver-sql` emitted them `TEXT`. MySQL refuses a TEXT/BLOB column in a key
  without a key length (`ER_BLOB_KEY_WITHOUT_LENGTH`): `CREATE TABLE` succeeds,
  `ALTER TABLE … ADD INDEX` fails, and the object lands registered-but-broken
  with its declared index silently absent.
  
  | Object | Column | Bound | Producer the bound is derived from |
  |---|---|---|---|
  | `sys_activity` | `record_id` | 255 | the physical `id` column — `driver-sql` creates every primary key as `table.string('id').primary()`, knex's `varchar(255)` |
  | `sys_audit_log` | `record_id` | 255 | same |
  | `sys_audience_binding_suggestion` | `package_id` | 255 | `sys_permission_set.package_id` (255), which the same boot pass writes the same value into |
  | `sys_audience_binding_suggestion` | `permission_set_name` | 100 | `sys_permission_set.name` (100), the column this value resolves against at confirm time |
  
  Each bound is derived from a **named producer** and stated in the declaration
  so it is vetoable in review (#11374 route A; PR #12058 is the worked
  precedent). None of them narrows anything storable:
  
  - a record id cannot exceed the `varchar(255)` column the id itself lives in,
    and the `referenceVia` seed path refuses an unresolvable pointer rather than
    storing a natural key verbatim;
  - a permission set name longer than 100 is already refused at the write seam
    today — measured on a real engine, `ValidationError: API Name must be ≤ 100
    characters (got 101)` — so no set with such a name can exist, and a
    suggestion naming one could never be confirmed.
  
  Measured at the driver level, shipped declaration vs. the same declaration with
  the bounds stripped: `record_id`, `package_id` and `permission_set_name` move
  `TEXT` → `varchar(255)` / `varchar(100)`, while `id` reads `varchar(255)` in
  both — the transitivity premise, read off a real table rather than assumed.
  
  Existing deployments are not rewritten: a physical `TEXT` column is deliberately
  not diffed against `maxLength` (#11431), so no `ALTER` is planned and no value
  at rest is truncated. The repair takes effect where the decision is makeable at
  all — at `CREATE TABLE` — because no dialect turns a TEXT column into a keyable
  one afterwards.
  
  Each plugin also gains a keyed-text-bounds pin driven through its **own
  registration path** (`init()` → the manifest `register({ objects })` call),
  rather than a hand-written object list: the platform-objects pin enumerates only
  that package's exports, which is exactly why these four columns escaped route
  A's sweep after ADR-0029 K2 moved the objects out.
- ad54eb3: feat(tooling): onboard all 14 `packages/plugins/**` packages into `check:test-typecheck` (#14062)
  
  Every plugin package now has a `tsconfig.test.json` compiled by the shared
  `check:test-typecheck` gate, and its `typecheck` script names it. Before this,
  the shrink-only `test-typecheck-debt.json` ratchet said **nothing** about a
  third of the repo's runtime surface: 14 packages, 1 `tsconfig.test.json`
  (`plugin-security`, wired directly to `tsc` rather than to the instrument), and
  0 `check:test-typecheck` scripts.
  
  Onboarded as a family by the director ruling of 2026-09-01 on #14062
  (maintainer verbatim: 「同意」), which also carries the #5286 maintainer
  authority the starting ledgers need. The smaller branch triage recommended —
  declare the instrument's scope and re-site the two compile-time pins — was
  recorded as considered and not taken: an instrument silent over a third of the
  runtime surface is a hole readers generalise across, and that costs more than
  fourteen tsconfigs.
  
  **Measured, not assumed** (at `e80889095`, workspace closure built first). Four
  packages carry residue and therefore a starting ledger — plugin-approvals 324
  over 8 files, plugin-auth 94 over 10, plugin-sharing 3 over 2,
  knowledge-ragflow 3 over 1. The other ten measure **zero** and deliberately get
  no ledger file at all: the gate reads a missing ledger as `{ entries: {} }`, so
  any error there is red immediately with no entry to be added to — strictly
  stronger than a ledger holding nothing, and the call `plugin-security` had
  already recorded for itself.
  
  ⛔ **This does not repair 345 type errors.** Per ruling item 3 it makes the
  ratchet able to *see* them; paydown follows the ratchet's own shrink-only
  discipline on its own cards. No test file is edited here.
  
  Two corrections to the finding's own prose, both measured: the exclusion is
  narrower than "no plugin package compiles its tests" — 9 of the 14 already
  compiled their tests inside the `typecheck`-invoked build config, at zero
  errors — and `exec-context-annotation.pin.ts` is a `.pin.ts`, which
  `**/*.test.ts` never excluded, so its directives were already live. The pin
  this change genuinely makes real is
  `plugin-approvals/src/manager-org-screen-parity.contract.test.ts`, which no tsc
  program had ever read.
- 2d8dd8d: Publish the built-in `sys_activity.type` vocabulary from `@objectstack/spec` (#11807).
  
  `SYS_ACTIVITY_BUILTIN_TYPES` (and the derived `SysActivityBuiltinType` union) is now exported from `@objectstack/spec/data` (`feed.zod.ts`, alongside `FeedItemType`), and the `sys_activity` object declaration in `@objectstack/plugin-audit` derives its `type` options from it — one source instead of a hand-copied list per consumer.
  
  The constant is the platform's **built-in set, not the column's value domain**: `sys_activity.type` stays an open, author-extensible vocabulary (#11507 ruling — an app may contribute values via `activityMilestones[].type`, ADR-0052 §5b.2, or its own inserts, and undeclared values are stored verbatim). It is deliberately a plain `as const` tuple rather than a `z.enum`, so it cannot be used as a validator; consumers must render unknown values, never drop them. UI packages that hand-copied the list (objectui's feed-kind census, which drifted the day #11522 added `scheduled`) can now read this export instead.
- 1272f0a: Promote `resolveRecordOrganizationField` to the shared platform-row organization resolver (the cloud#1395 Option A ruling): a platform row's organization is the SUBJECT record's organization; actor context is the fallback, never the primary.
  
  - `@objectstack/metadata-core` now owns the resolver (`resolveRecordOrganizationField`, `createFieldPresenceProbe`, and the new memoized `createRecordOrganizationResolver` factory) so all three sanctioned writers share one precedence.
  - `@objectstack/plugin-approvals`: `openNodeRequest` stamps `sys_approval_request`, `sys_approval_action` and the `sys_approval_approver` index from the subject record's organization (acting context as fallback). Fixes the measured defect where every schedule / time-relative / api triggered approval persisted `organization_id = NULL` — locking the record it was about while being invisible in every inbox, its owner's included.
  - `@objectstack/service-automation`: `sys_automation_run` rows (paused and terminal) resolve their organization from the trigger-record snapshot, with the acting tenant as fallback. Terminal rows previously never carried an organization at all.
  - `@objectstack/plugin-audit`: the resolver moved out; the package re-exports it from the original paths, behavior unchanged.
  
  The `sys_api_key` divergence is preserved and pinned: `tenancy.organizationField` (who a row is ABOUT) still wins over the tenant wall answer, and the credential table stays unwalled.
- 91b1342: Declare `sys_activity.type: 'scheduled'` and record its writer in the type census
  
  A shipped app action writes the value today. `objectstack-ai/hotcrm`
  `src/actions/global.actions.ts` builds a `schedule_meeting` action for
  `crm_lead`, `crm_contact`, `crm_account`, `crm_opportunity` and `crm_case`
  whose body runs `ctx.api.object('sys_activity').insert({ type: EVENT_STATUS
  === 'held' ? 'completed' : 'scheduled', … })`, and `SCHEDULE_MEETING_SPEC`
  declares `eventStatus: 'planned'`, so that action always takes the `scheduled`
  branch. Read at hotcrm `5eee1bd` on 2026-08-24.
  
  **Nothing accepts or rejects differently.** Every `sys_activity` field is
  `readonly: true`, and `validateRecord` skips readonly fields on both the insert
  and the update branch (`objectql/src/validation/record-validator.ts`), so the
  `invalid_option` check that enforces a select field's declared options never
  runs for one — measured here, not assumed: with the value added to the enum and
  nothing else changed, exactly one of the package's 313 assertions moved, the
  writer census below, which exists to force that row to be written. Every
  behavioural case stayed green, including the one that inserts an undeclared
  value into this very column and measures that it lands. Before and after, the
  row is stored verbatim. What changes is that the declaration names the value
  the platform stores, so the timeline filter offers it and the four generated
  locale bundles carry a label for it (`已安排` / `予定` / `Programado`).
  
  The census (`sys-activity-type-vocabulary.test.ts`) gains the writer row, which
  is what forces this to be measured rather than asserted: adding a value to the
  enum without inventorying its writer fails that pin. Two further facts are
  recorded there in passing — `completed` has a second writer at the same app
  (`src/actions/contact.actions.ts`), and the census's in-repo sweep cannot see
  either of them, because an app's server-side action reaches this column directly
  through `ctx.api`.
- 88b9d74: Say out loud that `sys_activity.type` is an open, author-extensible vocabulary
  — the declared options are the platform's **built-in** set, not a closed enum
  
  An author reading the declaration learned "writing another value will be
  rejected". That was false in three independent ways, and the declaration was
  the only place that did not say so.
  
  1. Every field on `sys_activity` is `readonly: true`, and `validateRecord`
     skips readonly fields on both write branches, so the `invalid_option` check
     a `select` normally implies **never runs** on this column.
  2. ADR-0052 §5b.2 `activityMilestones[].type` is `z.string().optional()` in
     the spec and is forwarded verbatim by the audit writer
     (`if (milestone.type) activityType = milestone.type`) — a shipped,
     documented, author-facing channel straight into the column.
  3. An app's own server-side action writes the column directly
     (`ctx.api.object('sys_activity').insert({ type: … })`); no grep of this
     repository can see those sites.
  
  Maintainer ruling, 2026-08-24 (#11507, direction 4 of four): the column **is**
  an open vocabulary, ADR-0052 §5b.2 **stays** a sanctioned write path, and
  every closed map over this vocabulary is now the bug. The status quo was the
  one option more dangerous than either end state — most of all to an AI writing
  metadata, which reads the declaration and believes it.
  
  So the declaration now carries the semantics, in the field's own
  `description` — the slot the spec declares for exactly this and, unlike a
  source comment, one the contract carries wherever the metadata goes (the
  metadata API, the i18n bundles, whatever an author or an AI reads about this
  field). No new schema concept was invented: `FieldSchema` has no
  open/closed-vocabulary key, and the pin measures that rather than asserting
  it, so the day `packages/spec` grows one this declaration is told to move.
  
  Nothing about enforcement changed — that was direction 3 and it was **not**
  ruled. `validateRecord` is untouched, the built-in set is unchanged (twelve
  values), and both existing vocabulary tests keep every assertion they had.
  What changed in them is what a red MEANS: the two cases that used to be filed
  as "a defect, characterized — delete these when enforcement lands" now measure
  a ruled contract, and say that rejecting an author-contributed value is a
  contract change to re-open #11507 over, not a fix to adapt them to.
- Updated dependencies [809d417]
- Updated dependencies [387e231]
- Updated dependencies [f794e4e]
- Updated dependencies [cae2169]
- Updated dependencies [bd8795e]
- Updated dependencies [b812a54]
- Updated dependencies [2d4fa75]
- Updated dependencies [0e4e51b]
- Updated dependencies [e84bbf6]
- Updated dependencies [effae80]
- Updated dependencies [efb3513]
- Updated dependencies [d62f990]
- Updated dependencies [c45d8e6]
- Updated dependencies [1dcb995]
- Updated dependencies [2e3e8c7]
- Updated dependencies [e621291]
- Updated dependencies [655b106]
- Updated dependencies [40a93b5]
- Updated dependencies [d5b330d]
- Updated dependencies [dda969c]
- Updated dependencies [1f45690]
- Updated dependencies [277948f]
- Updated dependencies [8bdd955]
- Updated dependencies [54e2d36]
- Updated dependencies [c5a9a43]
- Updated dependencies [b745157]
- Updated dependencies [f3bbbef]
- Updated dependencies [4f24e9d]
- Updated dependencies [e27583e]
- Updated dependencies [4bd6faa]
- Updated dependencies [86cbe37]
- Updated dependencies [6a180e4]
- Updated dependencies [474242f]
- Updated dependencies [63cd487]
- Updated dependencies [bd4aa4e]
- Updated dependencies [803eaab]
- Updated dependencies [f8e8f03]
- Updated dependencies [983edf1]
- Updated dependencies [eae824e]
- Updated dependencies [f6fa22c]
- Updated dependencies [8a483b3]
- Updated dependencies [3bc2e38]
- Updated dependencies [97bcd99]
- Updated dependencies [df59de0]
- Updated dependencies [96e25a8]
- Updated dependencies [f75a38a]
- Updated dependencies [bbbac0f]
- Updated dependencies [7a25e7d]
- Updated dependencies [1fa05a6]
- Updated dependencies [c85a265]
- Updated dependencies [dcb10a5]
- Updated dependencies [773a999]
- Updated dependencies [35dffea]
- Updated dependencies [dc7c226]
- Updated dependencies [d8024f0]
- Updated dependencies [8120808]
- Updated dependencies [0010797]
- Updated dependencies [776a098]
- Updated dependencies [5060877]
- Updated dependencies [4f6325d]
- Updated dependencies [52954c0]
- Updated dependencies [2aa8456]
- Updated dependencies [c393b56]
- Updated dependencies [0db5520]
- Updated dependencies [d23ebb9]
- Updated dependencies [93809a3]
- Updated dependencies [7c0d0c3]
- Updated dependencies [daae7aa]
- Updated dependencies [8dc22d6]
- Updated dependencies [fa5d137]
- Updated dependencies [a392dbf]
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
- Updated dependencies [e7191ce]
- Updated dependencies [7345308]
- Updated dependencies [79b6a22]
- Updated dependencies [30d96ab]
- Updated dependencies [30d96ab]
- Updated dependencies [f658793]
- Updated dependencies [b1b7d60]
- Updated dependencies [0fd4899]
- Updated dependencies [c95ad19]
- Updated dependencies [e58ea8b]
- Updated dependencies [9a71af3]
- Updated dependencies [4a17645]
- Updated dependencies [3795c5f]
- Updated dependencies [8ab926b]
- Updated dependencies [7317cf2]
- Updated dependencies [e25e839]
- Updated dependencies [5997207]
- Updated dependencies [8b13cc8]
- Updated dependencies [00d8f65]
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
- Updated dependencies [f90e820]
- Updated dependencies [18d816a]
- Updated dependencies [e8bd715]
- Updated dependencies [b91c351]
- Updated dependencies [a28a3c0]
- Updated dependencies [200d255]
- Updated dependencies [2852acc]
- Updated dependencies [daeaaf9]
- Updated dependencies [c459da6]
- Updated dependencies [e914733]
- Updated dependencies [f887e52]
- Updated dependencies [881f8d8]
- Updated dependencies [3bfa1e6]
- Updated dependencies [0a8ebf3]
- Updated dependencies [901355c]
- Updated dependencies [34ce8e7]
- Updated dependencies [8542bd4]
- Updated dependencies [2af5eac]
- Updated dependencies [c34f693]
- Updated dependencies [00ff228]
- Updated dependencies [33681ea]
- Updated dependencies [4635f3e]
- Updated dependencies [fd289be]
- Updated dependencies [ee3595c]
- Updated dependencies [09b4f4e]
- Updated dependencies [b2eab95]
- Updated dependencies [93940d4]
- Updated dependencies [3a04b01]
- Updated dependencies [45b9051]
- Updated dependencies [3954fb7]
- Updated dependencies [4805b56]
- Updated dependencies [b9e9227]
- Updated dependencies [6aea1f5]
- Updated dependencies [d395692]
- Updated dependencies [5894d30]
- Updated dependencies [a3765f6]
- Updated dependencies [2d5cee3]
- Updated dependencies [e22158f]
- Updated dependencies [7404925]
- Updated dependencies [0c2334f]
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
- Updated dependencies [0fb8760]
- Updated dependencies [e5ce2ed]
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
- Updated dependencies [50d6c92]
- Updated dependencies [15d55fb]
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
- Updated dependencies [f6344e7]
- Updated dependencies [42a117b]
- Updated dependencies [1401ae7]
- Updated dependencies [4297fe7]
- Updated dependencies [e398863]
- Updated dependencies [d16df74]
- Updated dependencies [d79c602]
- Updated dependencies [f11fc61]
- Updated dependencies [e808890]
- Updated dependencies [8f79379]
- Updated dependencies [e6ca40e]
- Updated dependencies [0c77ea4]
- Updated dependencies [52954c0]
- Updated dependencies [c5b9ccc]
- Updated dependencies [89eb997]
- Updated dependencies [7131f12]
- Updated dependencies [aa5994e]
- Updated dependencies [be93457]
- Updated dependencies [159e05e]
- Updated dependencies [a65db76]
- Updated dependencies [15eb2c9]
- Updated dependencies [5691b07]
- Updated dependencies [8ce628a]
- Updated dependencies [2a6122b]
- Updated dependencies [225e769]
- Updated dependencies [8af88dd]
- Updated dependencies [fb5fbb8]
- Updated dependencies [d7b3963]
- Updated dependencies [33184fd]
- Updated dependencies [7c41693]
- Updated dependencies [b72db01]
- Updated dependencies [dce5cd4]
- Updated dependencies [9688f58]
- Updated dependencies [556ebc1]
- Updated dependencies [177ebdc]
- Updated dependencies [8d237b4]
- Updated dependencies [b003cf2]
- Updated dependencies [2d2e6f0]
- Updated dependencies [2d8dd8d]
- Updated dependencies [22d573e]
- Updated dependencies [b5a2398]
- Updated dependencies [348860c]
- Updated dependencies [5383fa6]
- Updated dependencies [5b3ff63]
- Updated dependencies [356bd71]
- Updated dependencies [878aa2e]
- Updated dependencies [1a6a19c]
- Updated dependencies [064d484]
- Updated dependencies [527e050]
- Updated dependencies [dd33bf9]
- Updated dependencies [4cb2a90]
- Updated dependencies [3f64fe6]
- Updated dependencies [fe72aa5]
- Updated dependencies [bc5156f]
- Updated dependencies [5700d83]
- Updated dependencies [df657d9]
- Updated dependencies [9c7d9d4]
- Updated dependencies [21196cf]
- Updated dependencies [74a7804]
- Updated dependencies [a548550]
- Updated dependencies [53d3689]
- Updated dependencies [b3a63d3]
- Updated dependencies [49f0dcf]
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
- Updated dependencies [90ff957]
- Updated dependencies [cce0aa9]
- Updated dependencies [e764507]
- Updated dependencies [cff17af]
- Updated dependencies [39404f3]
- Updated dependencies [ca1965f]
- Updated dependencies [8619f95]
- Updated dependencies [b706af9]
- Updated dependencies [add4360]
- Updated dependencies [e0abc38]
- Updated dependencies [fc9ba76]
- Updated dependencies [1272f0a]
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
- Updated dependencies [598b7ec]
- Updated dependencies [d028b37]
- Updated dependencies [f7b25c5]
- Updated dependencies [122ef38]
- Updated dependencies [4a37870]
- Updated dependencies [428f9b2]
- Updated dependencies [aa7ff56]
- Updated dependencies [811a3c2]
- Updated dependencies [1401ae7]
- Updated dependencies [2fd3f1c]
- Updated dependencies [c41b42e]
- Updated dependencies [e49d988]
- Updated dependencies [d41d166]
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
- Updated dependencies [5d16379]
- Updated dependencies [aa0688a]
- Updated dependencies [0da7cd2]
- Updated dependencies [28a5c3e]
- Updated dependencies [4bc18e5]
- Updated dependencies [9f57f1e]
  - @objectstack/spec@17.3.0
  - @objectstack/objectql@17.3.0
  - @objectstack/platform-objects@17.3.0
  - @objectstack/core@17.3.0
  - @objectstack/metadata-core@17.3.0

## 17.2.0

### Minor Changes

- e222a53: **BREAKING** (compile-time only): twelve logger sink types that declared an
  optional `error` now declare a **non-optional** `warn`, so a durability report
  always has somewhere to land (#9754, #10556).
  
  `minor`, not `major`: during the launch window this stack ships breaking changes
  as `minor` — every publishable package versions in lockstep, so a `major` would
  promote the whole release. `patch` would be wrong in the other direction, because
  this *can* break a consumer's build.
  
  `error` stays optional on every one of these types — hosts legitimately inject
  reduced sinks, and requiring `error` was measured and rejected as #9754 option C.
  What changes is that its *absence* now has a declared, guaranteed destination.
  Call sites keep the `logger?.warn?.(…)` spelling as the backstop for hosts the
  type cannot reach, so **no runtime behaviour changes**: nothing that printed
  before stops printing, and nothing silent starts printing.
  
  ### Who has to change, and what to do
  
  Only a caller that hands one of these sinks an object with **no `warn` method** —
  for example `{ info }` or `{ error }` alone. Add a `warn` member; there is no
  rename, no removal, and no stored value or metadata key to rewrite. Every
  construction site inside this repo already supplied one, so the in-repo cost was
  zero; the compile error is reserved for the callers that were silently discarding
  these reports.
  
  The affected types, by package:
  
  - `@objectstack/cloud-connection` — the internal `PluginContext['logger']`
  - `@objectstack/metadata-protocol` — `IndexMigrationLogger`
  - `@objectstack/plugin-approvals` — the internal `MinimalLogger` of `lifecycle-hooks`
  - `@objectstack/plugin-audit` — `AuthEventAuditLogger`, `ReadAuditLogger`
  - `@objectstack/plugin-auth` — `ReconcileMembershipDeps['logger']`, the internal
    `LoggerLike` of `member-role-canonical`, and `AuthManagerOptions['logger']`
  - `@objectstack/plugin-email` — `ReclaimLogger`, via `ReclaimAttachmentContentOptions`
  - `@objectstack/plugin-reports` — `ReportServiceOptions['logger']`
  - `@objectstack/plugin-sharing` — the internal `MinimalLogger` of `bulk-recompute`,
    `rule-hooks` and `record-share-cascade`
  - `@objectstack/plugin-webhooks` — `OptionalLogger`, via `AutoEnqueuerOptions`
  - `@objectstack/service-knowledge` — `KnowledgeLogger`
  
  `AuthManagerOptions['logger']` is the one most likely to be reached from outside:
  `AuthManager` is public surface, its `logger` option stays optional, and a logger
  that *is* supplied must now carry `warn`. The only non-test construction site in
  this repo passes the kernel `Logger`, whose `warn` is already required.
  
  `ReportService` and `AutoEnqueuer` additionally stopped defaulting their logger
  field to `{}`. The field is now honestly optional rather than holding an empty
  object that declared it could report and discarded everything. Behaviour is
  unchanged in both directions.
  
  <!-- adr-0087: not-required (runtime-interface-only packages/plugins/plugin-auth/src/auth-manager.ts#AuthManagerOptions, packages/plugins/plugin-auth/src/reconcile-membership.ts#ReconcileMembershipDeps, packages/metadata-protocol/src/migrations/partial-index-probe.ts#IndexMigrationLogger, packages/plugins/plugin-audit/src/auth-event-audit.ts#AuthEventAuditLogger, packages/plugins/plugin-audit/src/read-audit.ts#ReadAuditLogger, packages/plugins/plugin-reports/src/report-service.ts#ReportServiceOptions, packages/services/service-knowledge/src/knowledge-service.ts#KnowledgeLogger) every tightened type is a plain TypeScript logger interface -- no Zod projection, no metadata surface, and none is referenced by one -- so `objectstack migrate meta` has nothing to rewrite. Nothing is removed or renamed and no stored value moves; the only consumer action is adding a `warn` member at a construction site the compiler names. -->

### Patch Changes

- 76deca2: **Docs (published README) + ruling:** record-view auditing now documents how to turn it on under `objectstack serve`, and the answer to "should `os serve` grow an `appAuditPluginOptions(config)` helper?" is **no** (#9863).
  
  The README and `content/docs/permissions/record-view-auditing.mdx` both said the audited set is configured "where you compose the kernel", and the docs page went further: *"The CLI's `os serve` registers `AuditPlugin` with no options, so a stack served that way has record-view auditing off and no knob to turn it on."* That last clause stopped being true when #9864 declared and pinned the duplicate-registration contract. The knob is the stack's `plugins` array — a configured `new AuditPlugin({ readAudit: { objects: [...] } })` there supersedes the CLI's option-less instance by name, last-one-wins, on both kernels, with the displaced instance never reaching `init()`. Both pages now spell that path, and name the `Plugin superseded: 'com.objectstack.audit'` boot line as the opt-in working rather than a misconfiguration.
  
  **No new configuration surface was added, deliberately.** A `config.audit` key read by an `appAuditPluginOptions(config)` helper would reproduce, in `objectstack.config.ts`, exactly the failure #8992's ruling refused for the object-metadata spelling: a declaration that survives in a deployment which never installs this package, reading as coverage while recording nothing. It would also be a *second* configuration surface that silently loses to the first, since an app's own `plugins` entry supersedes whatever the CLI constructed. The `#7001` symmetry argument does not carry it either — `@objectstack/verify`'s `bootStack` constructs no `AuditPlugin` and does not depend on this package, so there is no second boot path to disagree with.
  
  No runtime behaviour changed. `packages/cli` gains only the reasoning at its registration site and `serve-audit-registration.contract.test.ts`, which pins the three facts the ruling rests on — including the load-bearing ordering (`AuditPlugin` registered above the stack `plugins` loop) that until now was asserted by a comment and nothing else.
- 7bf3fb7: Point every documentation link in these packages' published READMEs — and in
  the project `create-objectstack` scaffolds — at the canonical docs origin
  `https://objectstack.ai`, replacing the `docs.objectstack.ai` spelling.
  
  Both spellings reach the same pages (the alias redirects to the apex,
  path-preserving), so no link was broken. The reason it needs a release rather
  than an in-repo fix alone: a README ships inside the npm tarball, so the
  version already on npm keeps showing the old host to every reader of the
  package page until a new one is published.
- dd41df3: **Behaviour change (tightening):** `enable.files` / `enable.feeds` are now enforced on the **update** verb, not only on insert (#10170).
  
  Both capability gates in `audit-writers.ts` registered on `beforeInsert` only. `enable.files` says whether `sys_attachment` rows may **target** an object and `enable.feeds` whether `sys_comment` rows may target it — properties of the target object, not of the verb that got a row there — so a re-point via update landed rows the declaration refuses: a caller who could not *create* an attachment on an object without `enable.files: true` could *move* an existing one onto it, and a comment could be re-threaded into a `feeds: false` object's thread. The access kits authorize the re-point (`comment-access-hooks.ts` since #4630, `attachment-access-hooks.ts` since #10091), but those are **access** checks — the capability half was never asked on update.
  
  What an operator will now observe:
  
  - An update of `sys_attachment` whose payload sets `parent_object` to an object that does not declare `enable: { files: true }` is refused with **403 `FILES_DISABLED`** — the same envelope the insert path has emitted since #2727 (ADR-0112: `code` + `status`). Fail-closed as on insert: an absent `enable` block, an absent flag, and an unknown parent object all reject.
  - An update of `sys_comment` whose payload sets `thread_id` to a thread on an object declaring `enable: { feeds: false }` is refused with **403 `FEEDS_DISABLED`**. Opt-out semantics as on insert: only an explicit `false` rejects, and a missing or free-form `thread_id` is still allowed through — this is capability gating, not access control.
  - Both apply on **both dispatch shapes**: a by-id update (`dispatch.mode` `record`) and a predicate `multi: true` update, which is evaluated per matched row (#5574 / ADR-0058 Addendum II). An unscoped predicate update is refused on its first matched row.
  
  **No existing row is newly refused, and no update that is not a re-point changes.** The gates read the payload: an update that never names `parent_object` / `thread_id` returns on the gate's first line, so renames, body edits, reaction writes and other column updates on a row whose parent object has since had the capability flipped off keep working exactly as before. Only a write that makes a row *newly target* a walled object is refused.
  
  **Blast radius.** A structural sweep of the 4 660 in-tree source files found **no** caller — none in `packages/` source, `examples/`, or the dogfood apps — that issues an update whose payload names `parent_object`, and none that re-points `thread_id`; in the console the only `sys_attachment` write is a create, and the only `sys_comment` update writes `reactions`. If you have your own "move this attachment" or "move this comment" flow, point it at a target object that declares the capability, or declare it on the target.
  
  No new error code: both codes are existing standard-catalog members already registered in `packages/spec/src/api/error-code-ledger.zod.ts` and already mapped to 403 by `packages/rest/src/error-response.ts`.
- Updated dependencies [8f04d9a]
- Updated dependencies [6936d07]
- Updated dependencies [59eb04d]
- Updated dependencies [9f05b7d]
- Updated dependencies [7d483e1]
- Updated dependencies [530c1df]
- Updated dependencies [3b2af5e]
- Updated dependencies [7d2d112]
- Updated dependencies [5fa0d72]
- Updated dependencies [8cc8401]
- Updated dependencies [02b3b07]
- Updated dependencies [2570ab0]
- Updated dependencies [95437e7]
- Updated dependencies [d23e3a0]
- Updated dependencies [f3a8134]
- Updated dependencies [914c413]
- Updated dependencies [55809a0]
- Updated dependencies [ee2ff45]
- Updated dependencies [47cd3ec]
- Updated dependencies [1048500]
- Updated dependencies [52db1d1]
- Updated dependencies [5649efb]
- Updated dependencies [9d7d2de]
- Updated dependencies [c815c50]
- Updated dependencies [795ea05]
- Updated dependencies [2306a76]
- Updated dependencies [e5ea701]
- Updated dependencies [a40dcc1]
- Updated dependencies [def0d3e]
- Updated dependencies [8d0bb79]
- Updated dependencies [5acb58d]
- Updated dependencies [2e3cf95]
- Updated dependencies [4c93387]
- Updated dependencies [d728325]
- Updated dependencies [504c8d5]
- Updated dependencies [a037f7c]
- Updated dependencies [3ee8ddf]
- Updated dependencies [16cef97]
- Updated dependencies [a79bd35]
- Updated dependencies [6ceaa4b]
- Updated dependencies [15ea214]
- Updated dependencies [de19489]
- Updated dependencies [c684d00]
- Updated dependencies [d29e271]
- Updated dependencies [923c424]
- Updated dependencies [0ab81d1]
- Updated dependencies [1ec36b7]
- Updated dependencies [5f2e54c]
- Updated dependencies [189373b]
- Updated dependencies [35ad101]
- Updated dependencies [ceb33a9]
- Updated dependencies [dccbcec]
- Updated dependencies [73d9795]
- Updated dependencies [8012960]
- Updated dependencies [266654d]
- Updated dependencies [f34f56b]
- Updated dependencies [f399618]
- Updated dependencies [75e9301]
- Updated dependencies [2810695]
  - @objectstack/platform-objects@17.2.0
  - @objectstack/spec@17.2.0
  - @objectstack/objectql@17.2.0
  - @objectstack/core@17.2.0

## 17.1.0

### Minor Changes

- 7901b2d: feat(spec): stamp-only `tenancy.organizationField` — audit rows can follow the record's organization on objects that must stay unwalled (#8778, closes the #8707 remainder)
  
  The platform had one answer to "what is this object WALLED by"
  (`tenancy.tenantField`) and no answer to "which column says who this row is
  ABOUT". For ordinary objects the two coincide; for credential tables they
  deliberately do not — `sys_api_key` records the organization a key
  authenticates into under `active_organization_id` precisely so the credential
  table is not org-walled (#8287). #8777's schema-resolved audit stamping could
  therefore reach every shipped object except the one that motivated it, and
  revocation rows on `sys_api_key` kept stamping the revoker's organization.
  
  `TenancyConfigSchema` now accepts an optional `organizationField` — a
  READ-NEUTRAL, STAMP-ONLY declaration (maintainer-ruled option A on #8778):
  
  - The audit writer's `resolveRecordOrganizationField` consults it first, ahead
    of the ADR-0066 `enabled: false` opt-out — an author declaring it on an
    unwalled object is stating exactly that the audit trail should follow the
    record's own organization even though no wall does. It is honoured only when
    the object really has the field (the #5315 guard `tenantField` carries).
  - No read path reads it: `applyTenantScope`, `injectTenantOnInsert`,
    `computeTenantLayer0Filter` and `resolveInjectedSystemColumns` are all
    measured blind to it, and that read-neutrality is pinned by tests beside
    each. Declaring it never walls an object and never hides rows.
  - ⛔ Scope pin from the ruling: this is ONE stamp-only key, not the opening
    move of a general field-roles mechanism. A consumer other than audit
    stamping needs its own ruling before reading it.
  
  `sys_api_key` now declares
  `tenancy: { enabled: false, organizationField: 'active_organization_id' }`,
  so revoking another user's key from a different active organization lands the
  audit row behind the wall of the KEY's organization — where the tenant admin
  who can act on it reads it. The `enabled: false` is measured
  behavior-identical to the previous absent block for this object on every read
  path (injection bails on `managedBy: 'better-auth'` first; the SQL driver's
  tenant field resolves null either way; Layer 0 is exempt either way; the
  memory/mongo boot guards count only an explicit `enabled: true`).
- 4639cec: **Behaviour change:** an unscoped `multi: true` UPDATE of `sys_comment` is now refused, where it previously succeeded for a caller entitled to every row (#9974).
  
  This is not the restoration of a guard that used to work — it is a deliberate narrowing of what the engine accepts, ruled by the maintainer on 2026-08-19. If you issue `ql.update('sys_comment', data, { multi: true })` with **no `where` at all**, that call works today and will start failing with `RECORD_NOT_ACCESSIBLE` / 403. **The fix at the call site is to say which rows you mean** — pass a `where`. The explicit match-all `where: {}` is still accepted and still authorizes every matched row individually; only an *absent* or `null` predicate is refused.
  
  Why the accept set narrowed rather than the declaration: `resolveTargetRows` has declared this refusal for both write verbs since #4630, but on update it could only ever fire by accident — when the sweep happened to touch a row the caller lacked rights to, and then with a per-row message (`Cannot update comment c2: …`) naming a row rather than the shape. A caller who owned every row had the whole table rewritten, and a zero-match probe resolved silently. A guard that fires by accident reads as enforcement while enforcing nothing. The ruling weighed recoverability: a delete leaves a trace of who removed what, an overwrite leaves none — the old value is gone on the spot with nothing to restore from — and a forgotten `where` is the mistake generated code makes most often.
  
  **Engine (`@objectstack/objectql`).** #9719's opt-in whole-operation dispatch now covers `beforeUpdate`'s predicate path as well as `beforeDelete`'s, and the registration flag is **renamed** `dispatchUnscopedMultiDelete` → **`dispatchUnscopedMultiWrite`** (one flag generalized to both events rather than a second flag; it is per-registration and per-event, so a delete-only guard still says "delete only" by declaring it on `beforeDelete` alone). Declaring it on any other event is still refused at registration time. Binding `input.id` on the whole-operation context is refused on both verbs (`HookTargetRebindError`, path `unscoped-multi`), and the error now names the caller's event.
  
  **Blast radius.** The dispatch is delivered ONLY to registrations that declare the flag, so `sys_comment` is the only object whose update accept set changes; every other object's unscoped `multi: true` update behaves exactly as before. `sys_attachment` keeps its delete-only declaration and is unaffected on update. A repo-wide structural sweep of 4 663 source files found no in-tree caller — none in `examples/`, none in the dogfood apps, none in `packages/` source — that issues an unscoped `multi: true` update against a declaring object.
  
  **`@objectstack/service-storage`** is a rename-only follow: its `sys_attachment` guard declares the renamed flag on the same event, with the same behaviour.
- 5126e79: Record-view auditing: `sys_audit_log` can now answer "who viewed which record"
  
  `sys_audit_log` covered writes only, so the question every regulated-industry
  security review opens with — *who viewed this customer record, and when?* — had
  no answer short of custom work. The ledger now has a `read` action, its writer,
  and the `record_views` list view that surfaces it.
  
  Scope is deliberately narrow (maintainer ruling 2026-08-16):
  
  - **Record-detail views only.** A read qualifies when it materialized one record
    and its predicate pinned the primary key — the shape `GET /data/:object/:id`
    produces. List and search reads are not audited.
  - **Per-object opt-in, closed.** Nothing is recorded until a deployment names the
    objects: `new AuditPlugin({ readAudit: { objects: ['contact', 'account'] } })`.
    There is no global switch and no exception list, and an empty opt-in registers
    no hook at all, so the default posture costs a read nothing.
  - **Batched off the request path.** The hook buffers and returns; rows are
    persisted on a later tick, size- or timer-triggered, and flushed on shutdown.
    Each row keeps the instant the record was VIEWED, not the instant its batch
    drained.
  
  The row records who, what and when — never field values. Read auditing runs
  inside the security middleware, ahead of its field masking, so the record it sees
  is pre-mask; copying values in would mint a plaintext copy of exactly what
  field-level security withholds, in the table compliance staff are granted broad
  access to.
  
  Two boundaries are declared rather than left to be discovered: a system-elevated
  read (`api.sudo()`, formula recomputes, roll-ups) writes no row, and neither does
  a read with no principal to name.

### Patch Changes

- 1408fe3: fix(audit): audit rows are stamped from the record's own organization, not the actor's active one (#8707)
  
  `sys_audit_log` / `sys_activity` rows took their organization from
  `sess.tenantId ?? recordOrgId` — the ACTING session's active organization in
  preference to the organization of the record the row is about. A write
  performed from a session whose active organization differs from the record's
  therefore landed the audit row behind the wrong tenant's wall: unreadable to
  the tenant admin it concerns, and readable by an organization with no claim to
  the record. That is the invisible-audit-row defect the record-side fallback was
  added to prevent, one layer down, and the maintainer's ruling on #8287 settles
  it the other way — the stamp comes from the row's own organization.
  
  The precedence is now `recordOrgId ?? sess.tenantId`. The RLS fallback is
  preserved unchanged: an audit row must never be written with a NULL
  organization, so the acting session's tenant still answers whenever the record
  has no organization of its own (single-tenant stacks, platform-global objects,
  a NULL column), and the record's organization still answers on the two cases
  the fallback was written for — background/sudo paths with no `tenantId`, and
  better-auth's `activeOrganizationId` cache miss right after sign-in.
  
  Which column carries a record's organization is now resolved from the
  REGISTERED SCHEMA rather than the hard-coded `organization_id` literal, with
  the same precedence `SqlDriver.computeTenantField` already applies: an ADR-0066
  `tenancy.enabled: false` opt-out resolves to no organization at all (so a
  platform-global object's audit trail is not scoped into one tenant and hidden
  from the platform admin who acted), then a declared `tenancy.tenantField` when
  the object really has that field, then the canonical injected
  `organization_id`.
  
  Most deployments see no change: under the `isolated` posture the Layer 0 wall
  makes a cross-organization write of a walled object impossible, so the two
  sides agree by construction. The behaviour changes under the `group` and
  `shared` postures, and on system paths that write another organization's row
  while carrying a session.
  
  Not addressed here: `sys_api_key.active_organization_id` is still not
  reachable by this resolver, so revocation rows on that object continue to fall
  back to the actor's organization. Its column is deliberately not the object's
  tenant-scope column and must not become one, so closing that half needs a
  read-neutral, stamp-only organization declaration in `packages/spec`. #8707
  remains open for it.
- fe90efa: fix(audit): the NULL-tenant guard on audit rows reads the session key the engine actually emits (#9516)
  
  `writeAudit`'s organization fallback read `sess.tenantId`. That key does not
  exist on the hook session: `ObjectQL.buildSession` constructs it as an object
  literal with a fixed key set (`userId`, `organizationId`, `positions`,
  `accessToken`, plus conditional flags) and no spread, and the deprecated
  `session.tenantId` alias (#3280) was removed repo-wide in the v11 major
  (#3290). The arm therefore resolved to `undefined`, which made the guard it
  belongs to unable to fire.
  
  That guard is load-bearing. Its own comment states the consequence: an audit
  row must never be written with `organization_id = NULL`, or the SecurityPlugin's
  RLS predicate hides it from everyone forever while the write reports success.
  The two cases the fallback covers are exactly the ones where the record cannot
  supply an organization — an object with no organization column at all
  (single-tenant stacks, ADR-0066 platform-global objects) and a row whose
  organization column is NULL or empty. On both, the row was stamped
  `organization_id: null` and became permanently invisible in the audit log UI.
  Nothing reported it: every `sys_audit_log` field is `readonly: true` so
  `validateRecord` skips it, and the write path is wrapped in swallow-and-report.
  
  Both readers of the removed alias in this package now read
  `sess.organizationId`. Precedence is unchanged at both sites: the audited
  record's own organization still wins over the acting session (#8707, honouring
  the ruling on #8287), and the `@mention` notification scope stays session-first
  — #8707's reasoning is about an audit row read through the record's tenant
  wall, which a notification is not, so only the key changed there.
  
  Deployments on a single-tenant stack, and any multi-tenant deployment auditing
  a platform-global object or a row with an empty organization column, stop
  accumulating audit rows that no one can read. Rows already written with a NULL
  organization are not repaired by this change.
- c7655d4: Restore the #4630 unscoped multi-delete refusal on `sys_comment` through the wired engine.
  
  `ObjectQL.delete('sys_comment', { multi: true })` with no `where` at all silently deleted
  every comment the caller was entitled to, instead of being refused outright as declared.
  The per-row dispatch contract (#5038/#5574) binds `input.id` on every `beforeDelete`
  dispatch of a predicate delete, so the guard always took its by-id branch — and a
  zero-match predicate dispatched nothing at all, so the guard never ran.
  
  The `sys_comment` access-hook registration now declares `dispatchUnscopedMultiDelete`
  (the engine mechanism added in #9719), so the whole-operation context reaches the handler
  once, before any row is resolved, zero-match included. An unscoped `multi: true` delete of
  comments is now refused with `RECORD_NOT_ACCESSIBLE` / 403. Scoped deletes are unaffected:
  by id, by a real `where`, and the match-all `where: {}` all behave exactly as before —
  only an absent or `null` predicate is refused.
  
  The unscoped multi-**update** half of the same guard is unchanged and still not reachable
  through the wire; it is tracked as its own decision card (#9974).
- e9534a4: A durability failure reported to a logger without `error` is no longer lost
  
  Six degradation reports — a lost `sys_audit_log` row (CRUD, auth-event and
  read-audit writers), a stranded `sys_email` row, and the two permission-set
  metadata backfill failures — were spelled `logger?.error?.(…)`. `error` is
  declared OPTIONAL on those sinks, and an optional call emits nothing at all when
  the method is absent: a host injecting a `{ info, warn }` logger received no
  report whatsoever, on exactly the paths whose whole point is that nothing else
  looks broken afterwards.
  
  Each now reaches for `error` and falls back to `warn`, never to silence. The
  message, its consequence and its fix are identical on both channels; only the
  level degrades, and only when the sink cannot do better.
  
  `AuthEventAuditLogger` additionally declares the `warn?` method it needs for
  that fallback, matching `ReadAuditLogger`, which always had it. The addition is
  optional, so no existing sink stops satisfying the interface.
- b348ac2: Published README documents the record-view audit surface that actually shipped
  
  The README was corrected against the shipped surface before record-view auditing landed,
  so it still told readers that "reads and views are not on the ledger" and that the plugin
  takes no configuration. Both became false when the `read` action, its writer and the
  `record_views` list view merged. This is a docs-only change; it needs a version bump
  because the README is in the package's published `files` array, and a correction with no
  release never reaches the npm package page at all.
  
  What the page now documents, each point verified against the source rather than against a
  description of it:
  
  - the `read` action and its writer, in the action table and in the shipped list views;
  - the per-object opt-in as what it is — an **install-time list** passed to the plugin
    constructor (`new AuditPlugin({ readAudit: { objects: [...] } })`), explicitly **not** an
    `enable.auditReads` object-metadata key. A declarable key can be set on an object in a
    deployment that never installs the plugin, producing metadata that reads as audited and
    writes nothing, which is the exact class of claim this page was corrected to remove;
  - the three settings the plugin forwards, and the one writer knob (`maxBufferedEvents`) it
    does not, which is reachable only by calling `installReadAuditWriter` directly;
  - the record-detail discriminator that keeps list and search reads out of scope, including
    the `$or` / `$not` refusal and the AND-composed predicate the security middleware leaves
    behind;
  - batched writes off the request path, the view-instant `created_at`, and the two loud
    once-only failure postures (buffer overflow, failed ledger write);
  - the two declared boundaries — a system-elevated read and a read with no principal both
    write no row;
  - that no field values are recorded, and therefore that the ledger cannot answer what a
    viewer actually saw;
  - that the shipped `record_views` view carries an `ip_address` column which is always empty
    on a `read` row, because no read-path writer stamps it.
  
  Record-view auditing adds no enterprise dependency: this package's declared edition is
  `open`, and the opt-in is ordinary plugin configuration. The two enterprise-dependent
  behaviours already annotated on the page — the hierarchy resolver and the archive
  datasource — are unchanged.
- bbd86ed: Attachment access hooks: read the caller's org under the blessed `organizationId` name
  
  `callerContext()` in the `sys_attachment` access kit built its fallback
  execution envelope from `session.tenantId` — an alias removed from the
  hook/action session surface in v11 (#3290). `HookContextSchema` strips a
  `tenantId` key and the engine's `buildSession` only ever emits
  `organizationId`, so on every call that reached the session fallback (no
  execution context riding along) the envelope handed to
  `ISharingService.canEdit` carried **no organization at all**. Parent-record
  access for attachments was therefore evaluated without the caller's active
  org on that path. It now reads `session.organizationId`, matching the
  `sys_comment` kit, which already did.
  
  The `sys_comment` kit's own `callerContext()` had the same read as a dead
  first arm (`s.tenantId ?? s.organizationId`); the arm is removed. That half
  is behaviour-neutral — the fallback already carried the value.
  
  Both kits gain coverage of the session-fallback path in both directions: the
  blessed name is read, and a stray removed-alias key does not become the org.
- d693ba1: Published README points at the `services.audit` reference again, in the form a published reader can follow (#9589)
  
  PR #9531 dropped this README's "See Also" pointer to the runtime-services audit
  page because the page was measured wrong — it documented `record()` /
  `'set' | 'reset'` (the settings sink) as if that were the `audit` slot. PR #9587
  rewrote the page around the real slot, so the reason for the omission has stopped
  holding, and the link is restored.
  
  It is restored because the page carries three things this README deliberately
  does not, each verified against the page as it stands on `main` rather than
  against the PR title that rewrote it:
  
  - **the failure posture of the slot itself** — `recordAuthEvent` never throws; a
    failed ledger insert is reported at `error` level once per process and then
    drops to `debug`, the row is lost and nothing retries it, and the call silently
    no-ops when no data engine resolves or when `userId` is absent. This README
    documents the *record-view batcher's* two failure postures, which are a
    different code path; it says nothing about this one.
  - **the event's field-by-field shape** — that `userId` must be a real `sys_user`
    id, that `sessionId` lands on `record_id` with `object_name` fixed to
    `sys_session`, that `organizationId` stamps the tenant columns and an unstamped
    row is one non-administrator members can never see, and that `context` is
    serialized into `metadata`. This README states the slot's interface and its
    closed `'login' | 'logout'` action union, and deliberately stops there.
  - **the settings-sink disambiguation** — that `SettingsAuditSink.record()` is
    never registered as or resolved from this slot, and that
    `getService('audit').record({ ... })` therefore fails with a `TypeError`.
  
  The restored line is **not** the line #9531 removed. That one read
  `[Audit Logging Best Practices](/content/docs/kernel/runtime-services/audit-service.mdx)`
  — a label describing a best-practices guide the page has never been, and a
  repo-path-rooted URL that resolves for neither of this README's published
  audiences. A README in the package's `files` array is rendered on npm and on
  GitHub, where a root-relative href resolves against `npmjs.com` / `github.com`,
  not against the docs site. The replacement uses the absolute
  `https://docs.objectstack.ai/docs/...` form that `create-objectstack`'s published
  READMEs already use, and its annotation states what the page adds — so the next
  author weighing the same omission can check the justification instead of
  reconstructing it.
  
  The one pre-existing site-root-relative docs link in this same file
  (`/docs/permissions/permission-sets#access-depth...`, added by the same PR) is
  converted to the same absolute form. Its target page and heading anchor both
  exist; only the spelling was unfollowable off the docs site.
- 53fc099: docs(plugin-audit): the published README stops documenting an `auditService` API, a row shape and an action vocabulary that do not exist (#9517)
  
  <!-- adr-0087: not-required (no-migration-prescription) Documentation only. No
  authorable property is added, renamed, retired or tombstoned; no schema, type or
  runtime behaviour changes. The only edited artifact is the package README, which
  ships in the package's `files` array. -->
  
  `packages/plugins/plugin-audit/README.md` is in the package's published `files`
  array and `private` is unset, so it is **what the npm package page renders**. It
  documented an API surface with no implementation anywhere in the repo, under a
  banner claiming SOC 2 / HIPAA / GDPR readiness.
  
  **Measured against `origin/main` before anything was rewritten**, and the drift
  was wider than the ledger of it:
  
  - **Every `auditService.*` method the README called is absent from the repo** —
    `getFailedActions`, `logAdminAction`, `logDataAccess`, and also
    `getRecordHistory`, `getUserActivity`, `searchLogs`, `getRecordSnapshot`,
    `generateReport`, `archiveLogs`, `purgeLogs`, `logDataDeletion`,
    `logDataExport`. Twelve methods, zero implementations. A reader following the
    README wrote code that could not compile.
  - **`PluginAudit` does not exist**, and neither does the `.configure({...})`
    static it was called through — no class in this repo exposes one. The export is
    `AuditPlugin`, a `Plugin` class registered as `kernel.use(new AuditPlugin())`
    and taking **no configuration at all**. The documented config object
    (`trackObjects`, `trackFields`, `retentionDays`, `autoArchive`, `excludeUsers`,
    `trackSystemEvents`) was fabricated in full.
  - **`IAuditService` is not in `@objectstack/spec/contracts`** — the README's
    "Contract Implementation" section named an interface the spec has never
    declared.
  - **The row shape was not the shipped one.** The README declared `timestamp`,
    `userName`, `userEmail`, `recordName`, `changes`, `sessionId`, `status` and
    `errorMessage`. `sys_audit_log` declares none of them.
  - **The action values were outside the enum.** `'insert'`, `'auth:login'`,
    `'security:password_reset'`, `'workflow:approval'` and `'user_role_change'` are
    not forms this object accepts; the namespaced-colon spelling never was one.
  - **The object name was wrong** — `audit_log`, not `sys_audit_log`.
  - **The REST namespace does not exist.** Six `/api/v1/audit/*` routes were
    documented; the object declares `apiMethods: ['get', 'list']` and is read over
    the ordinary object API.
  
  The compliance paragraph is **deleted, not softened or relocated**: a
  regulatory-readiness claim is a company-level statement needing an accountable
  owner, and it does not belong in a package README. The three external
  SOC 2 / GDPR / HIPAA links that existed only to support that framing are gone
  with it.
  
  The replacement documents only what the code can be pointed at: the real exports;
  the real `sys_audit_log` columns; the seven-value action enum **with the writer
  for each value**, so a reader can check any row of it; the credential masking on
  `old_value` / `new_value`; and the coverage model, which is
  **all objects minus an exclusion list** rather than the fabricated per-object
  `trackObjects` config — subtraction, because the object universe is open and an
  enumerated allow list would silently stop auditing everything registered after
  boot.
  
  Three things are now stated that the old README obscured, all of them gaps a
  reader could otherwise mistake for coverage:
  
  - **reads and views are not on the ledger** — no writer emits a read action;
  - **failed operations are not on the ledger** — there is no success/failure
    column, and the writers fire only on `after*` events, i.e. only on operations
    that succeeded, so `getFailedActions`-style "security monitoring" had no
    mechanism behind it in the first place;
  - **`ip_address` / `user_agent` are populated on auth events only** — the
    record-level writer does not stamp them, so a null client fingerprint on a CRUD
    row does not mean the request had none.
  
  Two dependency boundaries are **named with their degraded behaviour** rather than
  left silent, following the `access-recipes.mdx` pattern: hierarchy-relative
  permission scopes need `@objectstack/security-enterprise` and **fail closed to
  `own`** without it, so a grant written to let managers read their reports' audit
  rows shows them only their own on an open build; and `lifecycle.archive` needs a
  registered `archive` datasource, **failing closed to retention** without one —
  nothing is ever deleted and the table grows, which is the safe direction for a
  ledger but not the documented one.
- b3de42c: fix(audit): `record_views` list view drops its always-empty `ip_address` column, replaced with `actor` (#9539)
  
  `sys_audit_log`'s `record_views` list view (the "who viewed this record" screen, #8992)
  declared an `ip_address` column, but `buildRow` in `read-audit.ts` never stamps that key
  on a `read` row — client-fingerprint fields are populated on auth events only. The column
  was structurally empty on every row this view can ever show, which on a compliance
  surface reads as "we captured the fingerprint and this request had none" rather than
  "not captured" — the same 审计面宁窄勿谎 (narrow-not-untruthful) defect class #7675 /
  #8147 / #8315 retired from this object's `action` enum, one layer down on a column.
  
  Replaced with `actor`, which the read writer DOES stamp on every row and which attributes
  a service principal (`svc:<name>`) that `user_id` structurally cannot hold. Pinned by
  `sys-audit-log-record-views-columns.test.ts`, which derives the read writer's actually-
  stamped key set from a real engine run rather than a hand-copied list, so the class can't
  regrow silently.
  
  Maintainer ruling 2026-08-18 + triage auto-adjudication 2026-08-19 (both Option 1).
  Stamping viewer IP (Option 2) was explicitly NOT commissioned in this change.
- Updated dependencies [56656aa]
- Updated dependencies [c9f5950]
- Updated dependencies [d6e80b2]
- Updated dependencies [07e630e]
- Updated dependencies [66beee0]
- Updated dependencies [2f65b1b]
- Updated dependencies [720ee95]
- Updated dependencies [f287435]
- Updated dependencies [2782805]
- Updated dependencies [e43d63a]
- Updated dependencies [e374b4d]
- Updated dependencies [9aa8890]
- Updated dependencies [7c9c1dd]
- Updated dependencies [03520eb]
- Updated dependencies [a751f7d]
- Updated dependencies [eccb8b2]
- Updated dependencies [650cd3d]
- Updated dependencies [b735507]
- Updated dependencies [91c6c28]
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
- Updated dependencies [a38408a]
- Updated dependencies [62b1427]
- Updated dependencies [7ea1372]
- Updated dependencies [23abe27]
- Updated dependencies [985a9cd]
- Updated dependencies [5f5e234]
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
- Updated dependencies [24173e9]
- Updated dependencies [4ab7523]
- Updated dependencies [19539b4]
- Updated dependencies [f8eb736]
- Updated dependencies [11b779e]
- Updated dependencies [4e71ae1]
- Updated dependencies [739fe5b]
- Updated dependencies [4bfe1a5]
- Updated dependencies [2065e31]
- Updated dependencies [b69d0f5]
- Updated dependencies [4d47afe]
- Updated dependencies [e4e5c6e]
- Updated dependencies [4dfa369]
- Updated dependencies [9a56784]
- Updated dependencies [d00d2f6]
- Updated dependencies [df0c12d]
- Updated dependencies [d31785f]
- Updated dependencies [c308a4f]
- Updated dependencies [5e2f594]
- Updated dependencies [e2899f6]
- Updated dependencies [855591f]
- Updated dependencies [3851f87]
- Updated dependencies [2a29caa]
- Updated dependencies [09a6eee]
- Updated dependencies [1a7f907]
- Updated dependencies [cd455c8]
- Updated dependencies [e1bb0ca]
- Updated dependencies [326f5de]
- Updated dependencies [30d3752]
- Updated dependencies [21995d7]
- Updated dependencies [c80e7ae]
- Updated dependencies [09a9a8a]
- Updated dependencies [07026cf]
- Updated dependencies [5d4f3d5]
- Updated dependencies [4d80e8b]
- Updated dependencies [6a5e6ad]
- Updated dependencies [30b1c63]
- Updated dependencies [079b457]
- Updated dependencies [e43b211]
- Updated dependencies [890b38f]
- Updated dependencies [8bee54b]
- Updated dependencies [04f8fdb]
- Updated dependencies [7a537ce]
- Updated dependencies [593c4bf]
- Updated dependencies [b2a451f]
- Updated dependencies [6158146]
- Updated dependencies [84cb121]
- Updated dependencies [ca19ee8]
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
- Updated dependencies [1258dca]
- Updated dependencies [4639cec]
- Updated dependencies [91c4ff5]
- Updated dependencies [73cfddf]
- Updated dependencies [d634e66]
- Updated dependencies [682b86b]
- Updated dependencies [6a1b45e]
  - @objectstack/spec@17.1.0
  - @objectstack/platform-objects@17.1.0
  - @objectstack/core@17.1.0
  - @objectstack/objectql@17.1.0

## 17.0.0

### Major Changes

- be90dea: fix(plugin-audit,rest)!: `sys_comment` derives its access from the record its thread names (#4630)

  Attachments derive their visibility from the parent record; comments derived
  nothing. On the _same_ record, with the _same_ user, the two answered
  differently:

  ```
  user: rep2 (does NOT own and cannot read the opportunity)
  GET  /api/v1/data/crm_opportunity?$filter=["id","=","1A7n…"]      → 200, 0 rows
  GET  /api/v1/data/sys_attachment?$filter=["parent_id","=","1A7n…"] → 200, 0 rows
  GET  /api/v1/data/sys_comment?$filter=["thread_id","=","crm_opportunity:1A7n…"]
                                                                     → 200, 1 row
  POST /api/v1/data/sys_comment {"thread_id":"crm_opportunity:", …}  → 201 Created
  ```

  `sys_comment` is public, has no owner column, and hides its parent inside a
  string (`thread_id` = `{object_name}:{record_id}`), so neither OWD/sharing nor
  RLS ever narrowed it. Because `enable.feeds` is opt-OUT (spec default `true`),
  every object in every app carried that org-wide readable, org-wide writable
  side-channel — a deployment that carefully authored OWD, sharing rules and RLS
  on its records still leaked their discussion.

  `AuditPlugin` now installs the same two-part kit `service-storage` installs for
  `sys_attachment`, keyed off `thread_id`'s parent:

  - **read** — a `find`/`findOne`/`count`/`aggregate` middleware intersects every
    query with the threads whose record the caller can actually read (resolved
    through the caller-scoped engine, so the parent's own OWD/sharing/RLS/CRUD
    decide). `count()` is filtered identically to `find()`, so a list `total`
    cannot leak the hidden rows' existence either.
  - **write** — `beforeInsert` requires READ on the record the thread names;
    `beforeUpdate` / `beforeDelete` require the caller to be the comment's AUTHOR
    or to hold EDIT on that record. `author_id` is server-stamped from the
    session, so a client-supplied value never wins.

  Everything fails CLOSED: a `thread_id` that names no record — the dangling
  `"crm_opportunity:"` above, a free-form thread, a thread on `sys_comment`
  itself — is refused on write and excluded on read, and a filter that cannot be
  computed denies all rather than falling open. Refusals answer **403
  `RECORD_NOT_ACCESSIBLE`** (the standard error catalog, per ADR-0112 — a generic
  permission condition takes a catalogued code rather than a new synonym), with
  `error.object` naming the record's object.

  **Breaking for deployments that depended on the gap.** Reads that used to
  return other people's comments now return fewer rows (or none), and writes that
  used to 201 now 403. Specifically:

  - Listing `sys_comment` without being able to read the parent record → the row
    is gone, not merely unlabelled. Panels that render a thread must be reached by
    a principal who can read the record.
  - Threads whose `thread_id` is not `{object_name}:{record_id}` are no longer
    usable at all: creating one is refused, and existing rows become invisible to
    everyone but system context. Migrate free-form threads to a real record
    reference (or keep them under a system-context surface).
  - Deleting or editing another user's comment now requires EDIT on the record.
    Note also that `sys_comment` delete already needed a permission set carrying
    `allowDelete` — the `member_default` baseline has none (ADR-0090 D5).
  - Posting a comment no longer requires the client to send `author_id` (it is
    stamped); a client that sends someone else's is silently corrected rather than
    believed.

  Orthogonal and unchanged: `enable.feeds` (`FEEDS_DISABLED`) still gates whether
  an object has comments at all, and anonymous callers are still refused with 401
  before any of this runs.

### Minor Changes

- ce5242c: feat(auth,objectql,audit,security,spec): identity-table writes carry the real actor, so `sys_member` history stops saying "system" (#4586)

  better-auth owns every write to the identity tables (`sys_member`, `sys_user`,
  `sys_invitation`, …) and its ObjectQL adapter runs them `isSystem: true` **on
  purpose** — the route already authorized the action under better-auth's own ACL,
  and ADR-0092 D2 refuses user-context writes to those tables outright. The
  consequence was that the human who clicked _make admin_ was known exactly once,
  in the hook layer where the session exists, and then discarded: every
  `trackHistory` transition on `sys_member` recorded `user_id: null` / "system",
  and `sys_user_permission_set.granted_by` was written null by the auto-grant.
  "Who made this person an org admin?" had no answer in the platform's own audit
  log.

  **What changed**

  A request-scoped attribution seam, general rather than a `sys_member` special
  case:

  | Layer                        | Before                             | After                                                                                                                          |
  | :--------------------------- | :--------------------------------- | :----------------------------------------------------------------------------------------------------------------------------- |
  | `ExecutionContext`           | `userId` / `actor` only            | new optional `attributedUserId` — the human CREDITED for a write the system AUTHORIZED                                         |
  | `HookContext`                | `session`, `user`                  | new `provenance.attributedUserId`, split off the context beside `session`                                                      |
  | better-auth ObjectQL adapter | `{ isSystem: true }`               | `{ isSystem: true, attributedUserId }` when a request scope is open                                                            |
  | audit writer                 | `user_id = session.userId ?? null` | falls back to `provenance.attributedUserId` when the session names nobody                                                      |
  | `auto-org-admin-grant`       | `granted_by: null`, no `reason`    | the attributed human in `granted_by`, plus a machine-provenance `reason` naming the writer and the triggering `sys_member` row |

  Outside a request scope nothing changes: writes stay bare `{ isSystem: true }`
  and audit rows keep recording `null`. Absence is still never upgraded into a
  caller, and never written as a sentinel string (ADR-0118 D1/D2).

  **Hard constraint — attribution is not authority**

  `attributedUserId` is read by exactly one consumer, the audit writer, and by no
  security middleware. It never becomes `ExecutionContext.userId`, so it is never
  the subject the engine authorizes as: not RLS `current_user`, not the ownership
  stamp, not permission resolution. A context carrying only `attributedUserId`
  authorizes exactly like an empty context (ANONYMOUS), and a context carrying it
  beside `isSystem: true` authorizes exactly like `isSystem` alone. Re-authorizing
  identity writes as the human would re-adjudicate a decision better-auth already
  made — the second adjudication track ADR-0095 D3 closed. The constraint is
  pinned by tests at three layers: the engine seam
  (`packages/objectql/src/engine.test.ts`), the better-auth adapter
  (`packages/plugins/plugin-auth/src/auth-actor-attribution.test.ts`), and the
  live HTTP route (a plain member still cannot promote themselves).

  **For authors and plugin developers**

  `attributedUserId` is authorable on `ExecutionContext` and readable as
  `ctx.provenance?.attributedUserId` in hooks. Use it to answer _who is
  responsible_; keep using `ctx.session` / `ctx.user` to decide _what is
  permitted_. The two are separate fields precisely so the distinction cannot be
  blurred by accident.

- 344a22a: refactor(plugin-audit)!: retire `export` and `permission_change` from the `sys_audit_log` action enum — two declared actions nothing has ever written (#8147, #7675, ADR-0049/ADR-0087)

  <!-- adr-0087: registered audit-log-action-enum-retired -->

  **BREAKING** (shipped as `minor` under the launch-window lockstep convention).

  `sys_audit_log.action` declared ten actions. Two of them named events this
  platform does not record, and has never recorded. Enumerating every
  `sys_audit_log` writer in the repo finds exactly two:

  - `plugin-audit/src/audit-writers.ts` — the generic hook writer, whose
    `actionFor()` maps `afterInsert`/`afterUpdate`/`afterDelete` to
    `create`/`update`/`delete` and **nothing else**;
  - `plugin-auth/src/admin-import-users.ts` — the admin user-import run-level row.

  Neither has ever emitted `export` or `permission_change`. The cost was not a
  dormant string: `sys_audit_log` ships **list views** filtered on those values and
  the platform dashboard ships **metric widgets** counting them, so an operator got
  a permanently empty "Permission Changes" tile and an Auth view whose filter could
  never match, while an auditor reading the enum believed the platform captured
  permission changes and data exports. That is false compliance on a compliance
  surface — the sharpest form of ADR-0049 declared-≠-enforced.

  Maintainer ruling 2026-08-12 (#7675) split the finding in two: build the cheap
  writers (`login`/`logout` in #8144, `config_change` in #8145) and retire the enum
  values with no feature behind them. 原则记录:空 widget + 永远查不到东西的过滤器
  是可见产品缺陷;审计面宁窄勿谎。

  ### Migration: FROM → TO

  | Wrote                                                                | Write instead                                                                                                                                                                 |
  | :------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | a filter, saved query or dashboard on `action = 'permission_change'` | filter the permission objects' own `create` / `update` rows by `object_name` — a grant or binding write is an ordinary record write and the generic writer already ledgers it |
  | a filter, saved query or dashboard on `action = 'export'`            | delete it — no export feature ever wrote an audit row, so it returned nothing on every deployment                                                                             |
  | a `switch` / badge map with arms for either value                    | delete those arms; an exhaustive `switch` over the action type now fails to compile if they stay                                                                              |

  Every such query returned an empty result set before this change and returns the
  same empty result set after it. What changed is that the contract stops promising
  otherwise.

  ⚠️ **Existing rows are untouched and must stay untouched.** The enum is not
  enforced on this object — `validateRecord` skips `readonly` fields and every
  `sys_audit_log` field is `readonly: true` — so stored history parses and reads
  back exactly as written. Audit history is append-only; do not migrate or delete
  rows to satisfy a schema narrowing.

  ### Also in this change

  - `auth_events` list view: filter narrowed to `['login', 'logout']`.
  - `config_changes` list view: `export` dropped from the filter.
  - `plugin-audit`'s generated translation bundles regenerated for all four locales.
  - ADR-0087 registration as the semantic migration `audit-log-action-enum-retired`
    (D3 step 17). An enum-VALUE retirement, so nothing lands in
    `RETIRED_KEYS_BY_MAJOR` and the four surface ratchets are byte-identical by
    construction — no authorable key and no def changed.

  ### `import` is deliberately NOT retired

  The 2026-08-12 ruling named `import` alongside the other two on the stated
  premise 无此 feature. That premise is measurably false and the value stays:
  `plugin-auth`'s admin user-import writes a real run-level row on every run
  (`action: 'import'`, `record_id: null`), pinned by case W4 of
  `packages/qa/dogfood/test/admin-identity-audit-trail.dogfood.test.ts`. Retiring
  it would make the enum deny a value the platform writes — and silently, since
  the enum is unenforced here. Referred back for a maintainer ruling on #8147.

- 4827e91: refactor(plugin-audit)!: retire `restore` from the `sys_audit_log` action enum — the last declared action with no writer anywhere (#8315, #7675, ADR-0049/ADR-0087)

  <!-- adr-0087: registered audit-log-action-restore-retired -->

  **BREAKING** (shipped as `minor` under the launch-window lockstep convention).

  `sys_audit_log.action` declared `restore`. Nothing has ever written it, and the
  record-level audit writer **structurally cannot**: `actionFor()` in
  `plugin-audit/src/audit-writers.ts` is typed
  `'create' | 'update' | 'delete' | null` and its caller early-returns on `null`.
  A tree-wide search finds no other producer. There is no undelete capability
  behind the value either — soft delete/restore is unbuilt and parked (#1883,
  #3146).

  This is the third and last value retired from this enum under the maintainer
  ruling of 2026-08-12 on #7675 (原则记录:空 widget + 永远查不到东西的过滤器是可见
  产品缺陷;审计面宁窄勿谎), after `export` and `permission_change` in #8147.

  ### What made it a card and not a tidy-up

  Two shipped declarations asserted the opposite, so a declaration-reading audit
  scored the action as covered:

  - the `writes_only` list view offered `restore` as a filter value — a choice an
    operator can pick that returns nothing, on every deployment that has ever run;
  - the module docblock of `plugin-audit/src/auth-event-audit.ts` named `restore`
    among the actions the writer emits — the ADR-0049 declared-≠-enforced shape in
    its purest form: a sentence sitting next to a mechanism, contradicted by that
    mechanism's own type signature, with nothing in CI able to tell.

  Both are corrected. The invariant the comment was really claiming — _every
  declared action has a writer_ — is now a pin test with the writer inventory
  written as literals, instead of prose.

  ### Migration: FROM → TO

  | Wrote                                                         | Write instead                                                                                   |
  | :------------------------------------------------------------ | :---------------------------------------------------------------------------------------------- |
  | a filter, saved query or dashboard on `action = 'restore'`    | delete it — no restore event has ever been recorded, so it returned nothing on every deployment |
  | a `switch` / badge map / filter-dropdown option for `restore` | delete that arm; an exhaustive `switch` over the action type now fails to compile if it stays   |

  Every such query returned an empty result set before this change and returns the
  same empty result set after it. What changed is that the contract stops promising
  otherwise.

  ⚠️ **Existing rows are untouched and must stay untouched.** The enum is not
  enforced on this object — `validateRecord` skips `readonly` fields and every
  `sys_audit_log` field is `readonly: true` — so stored history parses and reads
  back exactly as written. Audit history is append-only; do not migrate or delete
  rows to satisfy a schema narrowing.

  ⚠️ **Not a product stance against undelete.** If the restore capability lands
  (#1883 / #3146 restart), this value returns **with its writer** — the emission
  point, its tests, and the view that surfaces it — never as a bare enum row again.

  ### Also in this change

  - `writes_only` list view: filter narrowed to `['create', 'update', 'delete']`,
    which is now exactly what `actionFor()` can emit.
  - `plugin-audit`'s generated translation bundles regenerated for all four locales
    (via `check-i18n-bundles --write` — not hand-edited).
  - ADR-0087 registration as the semantic migration
    `audit-log-action-restore-retired` (D3 step 17), a separate entry from #8147's
    `audit-log-action-enum-retired` per `entries/README.md`. An enum-VALUE
    retirement, so nothing lands in `RETIRED_KEYS_BY_MAJOR` and the four surface
    ratchets are byte-identical by construction — no authorable key and no def
    changed.

- fec2f0e: feat(audit): sign-in and sign-out are recorded in `sys_audit_log`, with the actor and the tenant (#8144)

  `sys_audit_log.action` declares `login` and `logout`, the shipped `auth_events`
  list view filters on them, and two System Overview dashboard widgets chart them —
  but **nothing in the platform ever wrote either row**. The audit writers subscribe
  to the ObjectQL CRUD lifecycle, so `create`/`update`/`delete`/`restore` were the
  only actions that could ever materialize. On a fresh boot, signing in and then
  querying `GET /api/v1/data/sys_audit_log?$filter={"action":"login"}` returned
  **total 0**, and the `auth_events` view was empty by construction.

  The whole trace a sign-in left behind was one **unattributed** `update sys_user`
  row (`user_id` null) diffing `last_login_at` — a compliance ledger recording that
  somebody, unknown, had signed in.

  Both halves are fixed:

  - **`login` on every session creation.** The writer is wired to better-auth's
    `session.create` database hook rather than to the `/sign-in/email` endpoint, so
    it covers every way a session is minted — email sign-in, sign-up auto-sign-in,
    SSO, OAuth callback, magic link, email OTP, passkey. The row carries the actor
    (`user_id`), the tenant (`tenant_id` + the RLS `organization_id`), the session
    it is about, and the client fingerprint better-auth recorded (IP, user agent).
    An impersonation session keeps the subject on `user_id` and names the
    impersonating admin on `actor`, so it cannot be misread as a self-service login.
  - **`logout` on sign-out.** Scoped to `POST /sign-out` deliberately: a session row
    is also deleted by admin revokes, `/revoke-session`, bans, user erasure and
    better-auth's own collection of expired rows, and recording any of those as
    `logout` would name an action the user never took. Those revocations already
    carry their own cause on the ADR-0069 D4 session tombstone.
  - **The `last_login_at` write is now attributed.** It goes out through the
    platform's existing attribution channel (`ExecutionContext.attributedUserId`),
    so the row names the person who signed in. It is attribution only — the write
    still authorizes as the system, and nothing about who may touch `sys_user`
    changes. The row is kept rather than suppressed: a login from a new address is
    exactly what a compliance ledger is read for.

  The audit plugin now registers the `audit` service, the ledger's write ingress
  for events that are not CRUD. `@objectstack/plugin-auth` resolves it lazily and
  takes no dependency on the audit package — a deployment without the audit plugin
  installed writes no auth rows, exactly as before.

  No API, schema or enum changes: `login`/`logout` were already declared members of
  the `action` enum, and `sys_audit_log` remains `get`/`list`-only over HTTP.

- f243727: remove(plugin-audit): drop the kernel's built-in assignment notifications; move the policy to user-space automation (#3403)

  **Breaking (behavioral).** `plugin-audit` no longer emits a `collab.assignment`
  notification when an owner/assignee field changes on a record. Deciding that an
  assignment warrants a bell is a business policy, not a platform default — the
  kernel version guessed "who is the assignee" from field names (`owner_id`,
  `assigned_to`, `assignee_id`, `owner`, `assignee`), which misfired on system
  records like `sys_file` and spammed users with "…assigned to you" noise on file
  uploads (#3402).

  **What was removed:** the `writeAssignmentNotifications` writer, the `OWNER_FIELDS`
  heuristic, and the `messages.assignedToYou` translation key (en / zh-CN / ja-JP /
  es-ES). **Unaffected:** `sys_audit_log` / `sys_activity` capture, and `@mention`
  notifications (`collab.mention`) — those remain platform behavior. The
  `owner_of:` messaging audience and `service-messaging`'s `DEFAULT_OWNER_FIELDS`
  are a separate, caller-requested mechanism and are unchanged.

  **FROM → TO migration.** If you relied on the automatic bell, configure an
  automation flow on the target object (`record-after-update` / `record-after-create`
  trigger + a `notify` node). The `condition` can read the pre-update row via
  `previous`, and `notify`'s `recipients` / `title` / `actionUrl` all interpolate
  record fields. Ready-made example: `showcase_task_assigned_notify` in
  `examples/app-showcase/src/automation/flows/index.ts`:

  ```ts
  { id: 'start', type: 'start', config: {
      objectName: 'your_object',
      triggerType: 'record-after-update',
      condition: 'assignee != previous.assignee',
  } },
  { id: 'notify_assignee', type: 'notify', config: {
      topic: 'task.assigned',
      recipients: ['{record.assignee}'],
      channels: ['inbox'],
      title: 'New assignment: {record.title}',
      actionUrl: '/your_object/{record.id}',
  } },
  ```

  Notes on parity: the flow template renders a single language (the kernel version
  localized the title to the recipient's locale); a flow fires on every real change
  (the `previous` condition already gates that) and, unless you add an actor guard,
  also notifies self-assignments — the kernel version suppressed those.

- 04b9776: feat(plugin-audit)!: retire `sys_comment.visibility` and `sys_comment.reply_count` (#4756, ADR-0049)

  Both fields were modelled with **zero** runtime consumers — nothing in this repo,
  in `objectui`, or in `cloud` ever read or maintained either one. ADR-0049
  enforce-or-remove; maintainer decision: remove both. Same disposition, and for
  the same stated reason, as `sys_attachment.share_type` / `sys_attachment.visibility`
  in #2755 ("attachment access is derived from the parent record").

  **REMOVED — `sys_comment.visibility`** (`'public' | 'internal' | 'private'`,
  defaulted `'public'`).

  This one is a **security-looking key with no gate behind it**, which is the
  primary reason it goes rather than stays. No code path consulted it: not
  `enforceFeedsCapability`, not the record-level gates added in #4630, not the
  REST layer, not objectui's discussion panel. A comment an author marked
  `private` was visible to exactly the same people as a `public` one — an app
  author (or an AI authoring metadata) reading the field list would reasonably
  believe otherwise, and get a silent security failure instead of an error. That
  is the Prime Directive #10 trap in its textbook shape.

  There is **no replacement key**: after #4630, who can see a comment is decided
  by the record-level permissions of the record its `thread_id` names — one
  coherent rule. A per-row enum layered on top would be a second source of truth
  for the same question. The enum's only genuinely missing meaning ("hidden from
  external/portal principals") depends on external principals existing at all,
  which waits on ADR-0090 D11's `externalSharingModel`; today there is nobody to
  hide a comment from. This does not foreclose that design — when portals land,
  a visibility key can return **enforce-first**, with a real gate and tests.

  **FROM → TO:** stop sending `visibility` on `sys_comment` writes; to restrict
  who sees a discussion, restrict who can read the record `thread_id` points at.

  **REMOVED — `sys_comment.reply_count`** (`number`, `defaultValue: 0`,
  `readonly: true`).

  Never incremented anywhere, and `readonly` meant an author could not set it by
  hand either, so every row read `0` forever — a UI binding an "N replies" badge
  to it rendered `0` for every thread. Deliberately **not** replaced by an
  `afterInsert`/`afterDelete` roll-up: the predicate/bulk write-hook gaps tracked
  by #4770 / #4778 / #4779 (a hook that returns early without a single-record id
  lets the whole bulk operation through) are exactly where a hook-maintained
  counter drifts — a bulk delete of replies would never decrement it. A counter
  that drifts is worse than no counter, because both the UI and an AI reading the
  record trust it. If a badge needs the number, aggregate `parent_id` children at
  read time; a designed roll-up can be revisited once #4775's family has settled
  bulk-hook semantics.

  **FROM → TO:** replace reads of `reply_count` with a count of `sys_comment` rows
  whose `parent_id` is the comment's id.

  **Stored data.** Existing databases keep both columns as **unmanaged leftovers**
  — no migration, matching #2755. What changes where:

  - **Reads are loud everywhere.** The read-axis gates (#4134 / #4226) resolve
    field names from the object schema, not from the table, so a filter, sort,
    `select` or `expand` naming `visibility` / `reply_count` now answers
    `400 INVALID_FIELD` on every deployment, leftover column or not. A "0 replies"
    badge that silently lied becomes an error that names itself.
  - **Writes are loud on new databases only.** A database provisioned after this
    change has no such column, so the write fails at the driver and is mapped to
    the same `400 INVALID_FIELD` envelope. On a pre-existing database the leftover
    column still accepts a value nothing will ever read — record validation does
    not reject undeclared keys. Dropping the two columns is an optional manual
    cleanup, not a requirement.

### Patch Changes

- 690ccf2: fix(objectql): a by-id `update()`/`delete()` against a nonexistent record answers 404 `RECORD_NOT_FOUND` instead of a 400 from further down the pipeline (#7867)

  Nothing on the action-body write path ever asked whether the target row existed.
  `ctx.api.object(name).update({ id, … })` reached `ObjectQL.update()`'s by-id
  branch through `buildSandboxApi` → `ObjectRepository`, and that branch had **no
  existence gate at all**: `engine.update()` on a ghost id was a silent no-op that
  resolved `null`, so the write ran on into validation, the driver and the hook
  chain and died on whichever complained first.

  **Which one it died on varied with the object's declarations**, which is why the
  defect read as several unrelated bugs:

  - a **hooked** object → `400` `HookConditionError`, from an `afterUpdate`
    condition reading `previous` on a row nobody read;
  - an **unhooked** object → `400` `VALIDATION_FAILED` "X is required", because
    with no prior row a PATCH is validated as if it were a whole record.

  The 400 class varied; the missing 404 was the constant. Measured on one showcase
  stack, same id, same object, same second: `POST /actions/showcase_task/
showcase_mark_done/<ghost>` answered 400 while `PATCH /data/showcase_task/
<ghost>` answered 404. Both answer **404 `RECORD_NOT_FOUND`** now.

  `delete()` had the same shape and was the worse of the two: with no gate it
  reported success for a row that was never there, so a typo'd id, an
  already-deleted row and a real deletion were indistinguishable.

  **This is not a `previous`-binding bug.** `if (priorRecord) hookContext.previous
= …` is correct and is untouched — ADR-0058 Addendum II / #4649 require that an
  absent row leave `previous` UNBOUND rather than fabricated. It was behaving
  correctly on a path that should never have been entered, so the fix removes the
  producer rather than specializing what it produced.

  **Where the gate went, and why there.** At the engine, in the by-id branches of
  `update()` and `delete()` — the one point all three action-body write faces
  funnel through (`ctx.api.object()`, its context-less repo-facade fallback, and
  `ctx.engine.update()`). A repository-level gate would have closed one of the
  three and made `ql.update(o, { id })` and `ctx.api.object(o).update({ id })`
  answer one ghost id two different ways. Two sibling paths already gated
  correctly — `protocol.updateData`/`deleteData` (#4435) and `callData`'s ObjectQL
  fallback (#5138) — and all three now throw the **same** `recordNotFoundError`,
  which moved to `@objectstack/core` so the engine can reach it without importing
  `@objectstack/metadata-protocol` (forbidden in the `/core` closure by ADR-0076
  D2's boundary ratchet). `@objectstack/metadata-protocol` re-exports it unchanged.

  Existence is asked with a pre-write read, never off the write's own result:
  `IDataDriver.update` declares no not-found signal, and the engine's post-write
  readback is `null` for a second reason (a write that moves the row out of the
  caller's row scope), so reading either would answer 404 to a write that landed.

  **Behaviour change worth knowing about — the by-id prior-row read is now
  unconditional.** #5284 (update) and #5929 (delete) had narrowed it to "does
  anything CONSUME the prior row?", skipping the read for objects with no hook, no
  prior-reading validation rule and no roll-up. Existence is a consumer that
  demand list never enumerated and the one consumer every by-id write has, and no
  cheaper question answers it — so the skip and the gate are mutually exclusive.
  The measured cost is small: #5929's own record enumerates the global hook
  registrants (plugin-sharing, service-storage, plugin-auth, plugin-audit), so on
  any kernel that loads them the demand was already true for every object and the
  narrowing skipped nothing. The read is genuinely new only for a bare
  `@objectstack/objectql/core` embedder — which is buying a 404 it did not have.

  Three read-count pins measured the old skip and now measure the read, each
  recording what changed and why at its own site: #5284's and #5929's in
  `packages/objectql`, and #5860's `sys_job_queue` case in `@objectstack/plugin-audit`.
  The DISPATCH half all three are actually about — the per-object `hasHooksFor`
  question, the `excludeObjects` subtraction, and the retired
  `sys_fetch_previous_*` builtins — is untouched and still pinned.

  One further case encoded the old silent no-op as correct: `@objectstack/plugin-auth`'s
  #5941 last-admin-guard test deleted a `sys_account` id that was never seeded and
  asserted it RESOLVED, to show the guard does not write-guard that object. It now
  deletes a REAL row — which states the same thing more strongly — and separately
  pins that a ghost id there is refused by the ENGINE rather than by the guard.

  **Scope.** By-id only. A `multi: true` predicate write matching zero rows still
  resolves "0 rows affected" — the same line both sibling paths draw.

  `@objectstack/runtime`: the sandbox error passthrough now also carries `status`
  alongside `code` and `fields`, so an error that names its own HTTP status keeps
  it across the QuickJS boundary. Without it the action surface answered the right
  diagnosis at the wrong status (`{ code: 'RECORD_NOT_FOUND', httpStatus: 400 }`);
  `domains/actions.ts` already honoured `.status` first — the number simply never
  arrived. A permission refusal thrown inside a body likewise keeps its 403 now
  instead of flattening to 400.

- c8ff269: fix(plugin-audit): consume the engine's bound `ctx.previous` and record one normalised view on both sides of the diff (#6656)

  `plugin-audit` used to fetch its own pre-image. `captureBefore`, registered on
  `beforeUpdate` / `beforeDelete`, issued a `ql.findOne` for the target row and
  stashed it on `ctx.__previous`, because `HookContext.previous` was "officially
  typed but not always populated by the engine itself". That is no longer true on
  any path this plugin registers for, so the read is retired and the writer reads
  the contract value.

  **The read that goes away** (measured with a counting driver on the audited
  object, `driver.findOne` per write):

  | write                                | before | after |
  | :----------------------------------- | -----: | ----: |
  | single-id `update()`                 |      2 |     1 |
  | single-id `delete()`                 |      2 |     1 |
  | predicate `update()`, 3 matched rows |      3 |     0 |
  | predicate `delete()`, 3 matched rows |      3 |     0 |

  The predicate column is the larger half and was pure waste. #5574 binds
  `input.id` on every per-row _before_ context, which defeated the handler's own
  `if (!id) return` bulk guard — so it read every matched row, and every result
  was discarded, because `__previous` landed on the per-row _before_ context while
  the per-row _after_ contexts (the ones the writer actually runs on) never saw
  it. The engine's own matched-row read is untouched and still serves both phases,
  so the ledger is unchanged.

  **What the ledger records changes, and deliberately.** The two sides of an audit
  diff came from two different pipelines: `before` through the engine's read path
  (credentials masked, formulas hydrated, file references resolved) and `after`
  from the raw write result. That asymmetry — not the redundant read — is why a
  write that touched one field recorded phantom "changes" for every secret, file
  and formula field on the record. Retiring the read makes both sides
  same-source; the writer now also gives them one view, so the surface levels
  upward rather than down to raw store contents:

  - **Credential fields are masked on both sides.** Single-id delete `old_value`
    still reads `••••••••` for a `secret` field — that face is byte-identical.
    Change detection still runs on the raw values, so rotating a secret is still
    recorded as a change; only the recorded values are masked.
  - **A pre-existing leak is closed.** The stored `secret:` ref was already
    reaching `sys_audit_log.new_value` on every create and update, and a
    `password` field — which ADR-0100 stores in cleartext at rest — was landing
    there **in plaintext**, in the audit ledger and in the `sys_activity` summary
    rendered in the record feed. Both now record the mask.
  - **Virtual (`formula`) fields leave the full snapshots.** `ctx.result` carries
    hydrated formulas (#5504) and the raw pre-image structurally cannot, so
    create `new_value` would have described a field delete `old_value` could
    never carry. Only genuinely virtual fields are dropped: `autonumber` and
    `summary` are stored columns present and equal on both sides, and they stay
    in the snapshot.

  Two consequences worth naming, both narrowing single-id delete to what bulk
  delete already did: its `old_value` now records a file field's stored id rather
  than the resolved `{id, name, size, url}` object, and drops formula values. An
  object whose label field is a formula falls back to the record id in the
  `sys_activity` label on delete for the same reason.

  No audit coverage is removed: the plugin keeps its `afterInsert` / `afterUpdate`
  / `afterDelete` registrations, which is what holds the engine's pre-image demand
  gates open, and every one of them keeps the `excludeObjects` face from #5860.

- 0f8d16a: perf(plugin-audit): 审计跳过名单上到注册面,平台内部表不再为白读买单 (#5860)

  plugin-audit 的五个写入注册(`captureBefore` 的 `beforeUpdate`/`beforeDelete`,
  `writeAudit` 的 `afterInsert`/`afterUpdate`/`afterDelete`)此前**不带任何对象范围**,
  因而在引擎眼里全部是全局 hook。"哪些对象要审计"这个知识一直存在 —— `SKIP_OBJECTS`
  —— 但它停在 handler 内部的早退里,注册面上看不见。于是按对象计算需求的两道门只能保守
  判真:#5284 的单 id `update()` 前置行门、#5038 的批量门,对 `sys_job_queue`、
  `sys_job_run`、`sys_upload_session`、`ai_traces` 这些表同样判"需要",每次写入白读一遍
  行集,而 handler 的第一行就返回了。放大倍数最刺眼的是 `sys_job_queue`:每条队列消息
  至少三次写入(publish / lease / terminal),自 #5160 起每封邮件都走它。

  现在这五个注册带上 `excludeObjects`(#5928 / PR #6575 落地的声明式排除面),名单由
  `SKIP_OBJECTS` **派生**而非重抄,两个面不可能各自漂移。handler 内的早退**保留**为纵深
  防御 —— 它护住的是每一个非 hook 调用方 —— 所以审计写入的行为逐位守恒,变的只是引擎
  能看见的范围。

  **为什么是减法而不是允许列表**:对象全集在运行期是开放的。`/meta` PUT 会把新对象注册进
  运行中的引擎,而 `SchemaRegistry.registerObject` 不发任何事件,插件侧没有可订阅的通道去
  追平一份枚举出来的名单 —— 那样的名单会在启动时冻结,此后新建的对象**静默**不被审计,对
  合规插件是无声的倒退。排除面没有这个失败模式:安装时没人听说过的对象默认被审计。这条性质
  已单独钉在测试里。

  顺带,`writeCommentMentions` 收为 `{ object: 'sys_comment' }` —— 它的 handler 第一行本就
  拒绝其他对象,这是一个封闭的单名允许列表,现有契约一直表达得了。行为不变,但它不再出现在
  其他任何对象的 `afterInsert` 需求里。

- c5e7bd9: fix(plugin-audit): say where the audit system tables were provisioned, and stop skipping provisioning silently (#4887)

  `AuditPlugin.provisionSystemTables()` created `sys_audit_log` / `sys_activity` /
  `sys_comment` at `kernel:ready` and then said **nothing** — not on success, and
  not when it skipped the work entirely (`typeof engine.syncObjectSchema !==
'function'` returned silently). `syncObjectSchema()` itself returns `void` and
  has three silent exits of its own — the object is not in the registry, no driver
  resolves for it, or the resolved driver has no `syncSchema` — none of which
  throw. So "provisioned three tables" and "provisioned nothing at all" produced
  byte-identical logs, and the only way to tell them apart was to go looking in a
  database.

  #4887 is what that costs. `sys_audit_log` and `sys_activity` were reported as
  never provisioned because they were absent from the primary SQLite file, with
  the silent `typeof` bail named as the likely cause. Neither was true:
  `sys_audit_log` (`lifecycle.class: 'audit'`) and `sys_activity`
  (`lifecycle.class: 'telemetry'`) are routed by **ADR-0057 §3.6** to the
  dedicated `telemetry` datasource whenever one is registered, and `os dev`
  registers one by default as a _sibling file_ (`dev.db` → `dev.telemetry.db`).
  Both tables had been created — in the other store. `sys_comment` carries no
  lifecycle class, stays on the primary, and was the one that "existed". Nothing
  in the log connected those three facts.

  Provisioning now reports itself:

  - **Wholesale skip is a `warn`, naming the consequence** — the tables stay
    lazy-created on first WRITE, so an env that READS one first (the home page
    activity feed queries `sys_activity` before any mutation) logs "no such
    table" until something writes.
  - **One `info` line per boot listing where each table landed** —
    `sys_audit_log→telemetry, sys_activity→telemetry, sys_comment→sqlite`,
    resolved through the engine's own `getDriverForObject`, so the log states the
    routing rather than leaving it to be inferred.
  - **A second `info` line when the ADR-0057 split is in effect**, saying
    explicitly that those tables live in a different store — on SQLite, a
    different _file_ — and that anything reading them without naming the object
    (raw SQL against the default datasource) will report "no such table" even
    though provisioning succeeded.
  - **An object that resolves to no driver is a `warn`** — `syncObjectSchema()`
    returns without issuing any DDL in that case and throws nothing, so the
    per-object `catch` never fires; from outside the engine this is the only place
    it can be observed.

  Behaviour is otherwise unchanged: the same three objects are synced, per-object
  failures stay isolated, and an engine without on-demand DDL still degrades
  instead of failing `start()`.

- 83f7743: fix(plugin-audit): localize select option labels in the tracked-change activity summary (#7289)

  `sys_activity.summary` is composed at **write time** and shipped verbatim to
  every consumer at once — the record discussion feed, console home activity, the
  header inbox, the Setup `sys_activity` list, and mobile/REST/SDUI.
  `displayFieldValue` rendered a select/picklist value by scanning `field.options[]`
  and returning the matching option's **authored** `label`. `field.options` comes
  from `engine.getSchema(name)`, which is locale-independent metadata, while the
  shipped bundles carry those same labels under
  `objects.<object>.fields.<field>.options.<value>` (`sys_audit_log.fields.action.options.create = "创建"`).
  Nothing on this path read them.

  After #7230 localized the field label, that left a zh-CN workspace with

  ```
  阶段: Proposal → Closed Won
  ```

  — a half-localized string at the bottom of a fully-localized page. The tracked-change
  branch now resolves the option label through the same locale-bound translator its
  field label already uses, on the bundles' own key shape, with the authored label as
  the fallback. A bundle miss returns `undefined`, so the authored label and then
  `String(value)` answer exactly as before: the change can only replace an authored
  label with that label's translation, never the reverse.

  **The fired-milestone branch is deliberately left alone**, and the opt-out is by
  construction rather than by omission — `renderMilestoneSummary` passes no option
  resolver, so a select token there still renders its authored label byte-for-byte.
  A milestone summary is an author-written sentence with no bundle key of its own,
  and #7290 ruled leaving templates untranslated a contract decision. #7290's own
  change (a reference id → the referenced record's title) is locale-_independent_
  data — the same string in every locale — which is why it could be added to an
  untranslated sentence; an option label is locale-_dependent_ rendering, so reading
  the bundle there would guarantee a split sentence (`Deal moved to 已赢单`) in
  exactly the case the bundle exists for. The tracked-change branch has the opposite
  geometry: its frame is fully localized, so there the authored value is the mismatch.

  **Read cost is unchanged.** This is a bundle lookup, not I/O: zero added reads on
  every write shape, so the #6656 / PR #6977 retirement (2 → 1 reads per single-id
  write, 3 → 0 per predicate write) that #7291 and #7333 preserved still stands,
  and `displayFieldValue` stays synchronous.

  Historical rows keep their write-time composition; only new writes improve.

- 0162c81: fix(plugin-audit): stop mirroring `sys_job_queue` traffic into the audit ledger (#5193)

  `SKIP_OBJECTS` in `audit-writers.ts` excludes operational telemetry / plumbing
  from `sys_audit_log` and `sys_activity` — ADR-0057 decision 5, _"stop the
  amplifier"_. Its group (2) already listed `sys_job`, `sys_job_run` and
  `sys_automation_run`; `sys_job_queue` — the highest-volume table of that same
  family — was the one sibling missing, so every durable queue message was
  mirrored into both sinks.

  The audit hooks register for **all** objects (`afterInsert` / `afterUpdate` /
  `afterDelete`) and there is no "writes made under a system context are not
  audited" exemption, so `DbQueueAdapter`'s own writes were recorded like user
  edits. One message costs at least three of them — the publish insert, the lease
  `pending → running` update and the terminal `→ completed` update, plus one retry
  update per failure and the reaper's periodic DELETE of completed rows — each
  producing an `sys_audit_log` **and** an `sys_activity` row. Since queue-backed
  email delivery landed, that ran on every single mail. Each `beforeUpdate` also
  paid an extra `findOne` snapshot of the row it was about to change.

  `sys_job_queue` is engine-owned plumbing (`managedBy: 'engine-owned'`,
  `enable.apiMethods: ['get', 'list']`, `lifecycle.class: 'transient'`) that no
  user can write, so those rows carried no compliance value — only noise and write
  amplification. Nothing else changes: the exemption is one name in one list, and
  ordinary business objects are audited exactly as before.

  Operators who charted queue throughput off `sys_activity` should read
  `sys_job_queue` directly instead — it is the system of record for queue state,
  and unlike the audit sinks it is exposed for reading (`get` / `list`).

- 055f0c9: fix(plugin-audit): stop mirroring chunked-upload progress into the audit ledger (#5202)

  `SKIP_OBJECTS` in `audit-writers.ts` excludes operational telemetry / plumbing
  from `sys_audit_log` and `sys_activity` — ADR-0057 decision 5, _"stop the
  amplifier"_. `sys_upload_session` was the second table missing from group (2)
  for the same reason `sys_job_queue` was (#5193): it declares
  `lifecycle.class: 'transient'` and its own object comment says what the rows are
  worth — _"an upload session is ephemeral state, never business truth"_
  (ADR-0057 / #2970 item 4) — but nothing connected that declaration to the
  exemption list, which is hand-written.

  The audit hooks register for **all** objects and there is no "writes made under
  a system context are not audited" exemption, so `StorageMetadataStore`'s own
  writes were recorded like user edits. A chunked upload of N parts costs 1 + N
  writes — the `createSession()` insert plus one `updateSession()` per chunk — and
  then a terminal status update and the row's removal, each producing an
  `sys_audit_log` **and** an `sys_activity` row: 2 × (1 + N) rows for one file,
  with a `beforeUpdate` snapshot read apiece. Each of those rows was also unusually
  fat, because `updateSession()` writes the merged **full** record, so the `parts`
  JSON blob that grows with every chunk rode along in each diff's `old_value` /
  `new_value`.

  Nothing else changes: the exemption is one name in one list, and ordinary
  business objects are audited exactly as before. In particular `sys_file` stays
  audited — it declares `transient` too, but only to reap tombstones and
  unfinished uploads; its rows are mostly permanent business truth and keep their
  compliance value.

  Operators who tracked upload activity through `sys_activity` should read
  `sys_upload_session` (in-progress state) and `sys_file` (the durable record of
  what was actually stored) instead.

- a946efd: fix(plugin-audit): the localized-summary tests stop charging a cold module load to one test's timeout (#4186)

  `audit-writers.test.ts` resolved `@objectstack/core` and its translation
  bundle with `await import(...)` inside the first localized test's helper, so
  that single test paid the whole cold-start cost — resolution plus vite
  transform of a large barrel — while every later case ran warmed in ~1ms.

  That cost is real work being billed to a per-test timeout budget. The file
  already carried a `{ timeout: 20_000 }` override for exactly this reason (its
  comment measured the cold start at ~5s on a 4-vCPU runner). Under a full-repo
  `pnpm test`, where a dozen packages' vitest workers compete, the cold start
  grew past that bound too and the case failed at 20s — reproducibly in CI-like
  load, never in isolation, which is the worst shape a red test can have: it
  tracks machine load rather than code.

  Both imports are now static. The same work happens during collection, which no
  single test's timeout is charged for, so the previously failing case runs in
  1ms and the timeout override is gone — the default timeout is now an honest
  bound, and a case that exceeds it is a real hang rather than a slow import.

- 5777b1a: fix(plugin-audit): localize the tracked-change activity label and render lookup titles instead of raw ids (#7230)

  `sys_activity.summary` is composed at write time and shipped verbatim to every
  feed surface at once — the record discussion feed, console home activity, the
  header inbox, the Setup `sys_activity` list, and mobile/REST/SDUI. Its
  tracked-change branch (ADR-0052 §5b, `"<label>: <old> → <new>"`) was producing
  strings like `Rating Owner: ∅ → oBK25…` at the bottom of an otherwise
  fully-localized page. Two independent causes, both fixed here:

  - **The label was never localized.** `renderTrackedChangeSummary` was the one
    summary branch never handed the locale-bound `translate` its three siblings
    (`messages.activityCreated` / `messages.activityDeleted` /
    `messages.activityUpdated`, plus the object label via `displayLabelFor`) all
    resolve through — an oversight against ADR-0053 / #3039 write-time
    localization. The field label now resolves through the same translator, on the
    bundles' own key shape (`objects.<object>.fields.<field>.label`), and falls
    back to the authored `label`, then the machine key, exactly as before.
  - **A reference value printed its raw id.** `displayFieldValue` resolved
    select/picklist option labels only, so a `lookup` / `master_detail` / `user`
    value fell through to `String(value)` — the stored 32-char id. It now renders
    the referenced record's title, resolved through ADR-0079's
    `resolveDisplayField` (`nameField` → deprecated `displayNameField` alias →
    derivation) rather than a local name-guessing heuristic.

  The `∅ →` notation is unchanged, and so is every other summary branch. The
  change is restore-invariant: an id that cannot be resolved — a target removed
  out of band, an unregistered object, a failing read — renders exactly as it did
  before.

  **Read cost, measured with a counting driver** (the same technique that measured
  #6656 / PR #6977's retirement of the redundant pre-image read from this write
  path, and pinned as cases in `audit-lookup-summary.test.ts`):

  - **0 added reads** on every create, every delete, every update that moves no
    tracked reference field, and every update that moves an _untracked_ one —
    including on rows that do carry references. #6977's counts (1 `findOne` per
    single-id write, 0 per predicate write) are untouched.
  - **1 read per distinct target object** on an update that does move a tracked
    reference: both sides of the change are answered by a single
    `id: { $in: [...] }` selecting only the id and title columns, however many
    tracked reference fields point at that object.

  Historical `sys_activity` rows keep their original write-time composition — only
  new writes improve.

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

- 3e8e669: fix(plugin-audit): forward the caller's full execution envelope to the `sys_comment` sharing gates (#7141)

  `callerContext()` in `comment-access-hooks.ts` rebuilt a five-field projection
  of the caller's `ExecutionContext` (`userId` / `tenantId` / `positions` /
  `permissions` / `isSystem`) before handing it to `ISharingService.canEdit`,
  whose contract declares the **full** envelope and whose doc block tells callers
  they "MUST NOT rebuild a subset of it" (#6523 / the #6206 ruling). #7136 (PR
  #7140) widened the return _annotation_; this is the body.

  The projection was doing two jobs at once and only one of them was correct:

  - **Dropping the middleware-private keys was correct**, and is preserved.
    plugin-security's middleware stamps the access DEPTH it resolved for the
    object of the operation in flight — `sys_comment` — onto the context in place
    (`sc.__readScope = …`), while these gates ask the sharing service about the
    **parent record's** object. Forwarding that whole would hand one object's
    widening to another object's owner-match, the stale-scope leak
    `resolveWriteScopeForSharing` was extracted to prevent. The keys are now
    dropped by the `__` **prefix** rather than by name, which also covers the
    engine's other operation-private markers on that channel (`__expandRead`
    waives the object-level CRUD check, `__referentialFieldClear` the
    referential-clear write) and cannot go stale when a fifth key is added.
  - **Dropping the principal fields was the defect.** Two of them decide the
    verdict this gate then trusts:

    - `onBehalfOf` — `ISecurityService.hasWriteBypass`, the `modifyAllRecords`
      probe `SharingService.canEdit` consults last, is documented to fail CLOSED
      on a delegated context and implements that by reading exactly
      `context?.onBehalfOf?.userId`. Stripped, the guard could never fire on this
      path, and the `/mcp` OAuth agent principal that `resolve-execution-context`
      builds _with_ the delegation link reached the bypass probe looking like an
      ordinary direct call.
    - `principalKind` — `resolvePermissionSetsForContext` keys the ADR-0090 D10
      rule "an agent's grants are EXACTLY its scope-derived ceiling" on
      `principalKind === 'agent'`. Stripped, the additive human baseline was
      appended to an agent's ceiling here, so the sets the bypass probe evaluated
      were a superset of what the user consented to.

    `systemPermissions`, `accessible_org_ids`, `posture`, `audience` and
    `rlsMembership` were dropped by the same projection and are forwarded now for
    the same reason.

  The same envelope-minus-private-keys rule is applied to the read side's
  parent-record probe, which spread the whole operation context into a `find` on
  a different object.

  No access depth is synthesised for the parent object: absent depth leaves the
  sharing owner-match at its narrowest (`own`), which is the safe direction and
  byte-for-byte what the projection produced. Resolving the parent's own depth
  would WIDEN this gate and is deliberately left as a separate decision.

  Enforcement effect: a delegated (`onBehalfOf`-carrying) principal is now refused
  where the contract says it is refused. No caller gains access.

- 62b6a2f: docs(spec,plugin-audit): record that the parent-record write gates match ownership at `own` BY DESIGN (#7144)

  Documentation only — no gate changes what it returns for any input.

  `ISharingService`'s write gates widen ownership "by write DEPTH", but that depth
  is an INPUT the caller supplies: the CRUD middleware resolves it for the object
  of the operation in flight and stamps it on the operation context. The
  `sys_comment` gates (`@objectstack/plugin-audit`) and the `sys_attachment` kit
  (`@objectstack/service-storage`) ask this service about the PARENT record's
  object, so the stamped depth belongs to a different object and is dropped — and
  the owner-match runs at its narrowest, `own`. A caller whose write depth on the
  parent is `unit` / `unit_and_below` / `org` can therefore edit that parent
  directly and is refused when editing a comment or attachment on it.

  That divergence is deliberate and runs in the restrictive direction (refusals,
  never a leak). The contract now says so, and — the part that matters for anyone
  tempted to "fix" it — says WHY the alternative is not merely unimplemented:
  `ISecurityService.resolveWriteScope`, the only tool a package outside
  `plugin-security` has for the parent's depth, fails OPEN, because
  `getEffectiveScope` returns `'org'` when no permission set mentions the object
  at all — indistinguishable from a genuine `modifyAllRecords` holder. Handed to a
  write gate as the depth it becomes authoritative on its own and the owner-match
  short-exits `true` for every owned row of that object. Inheriting the parent's
  edit authority starts with a depth primitive that can tell "org depth" from
  "nothing matched", not with these gates.

- 8af76ae: The i18n extractor's default locale now tracks the source instead of merging (#8543), and the approval vocabularies carry authored English labels in the contract (#8580).

  - `os i18n extract` merge mode no longer applies to the default locale: `en` is a copy of the source, not a translation, so an edited label/description/help now reaches the regenerated `en` bundle instead of being silently shadowed by the stale entry forever (53 stale entries had accumulated across 6 packages under the old behavior; all rewritten here). Translated locales (`zh-CN` / `ja-JP` / `es-ES`) keep merge semantics exactly as before — no existing translation is overwritten.
  - Bare-string and label-less select options now seed through the extractor's derived channel: the machine value still seeds the skeleton, but the coverage gate no longer demands "translations" of machine identifiers, and a copied value can no longer masquerade as authored display text.
  - New `@objectstack/spec/contracts` exports `APPROVAL_STATUS_LABELS` and `APPROVAL_ACTION_KIND_LABELS`: the authored English for `sys_approval_request.status` (previously living only in the generated `en` bundle) and `sys_approval_action.action` (previously shipping raw machine values such as `submit` / `request_info` — the #7232 humanization missed this sibling field). Both columns derive their option labels from these maps; the regenerated `en` bundles copy them verbatim.

- aff9e56: fix(i18n): translate the platform packages' declared surface, and gate all nine bundles instead of one (#3762)

  Only `platform-objects` was wired into a translation-drift check. The other
  **eight** packages shipped a `scripts/i18n-extract.config.ts` that nothing ever
  ran — and four of them had already drifted out of sync with the schema, exactly
  the rot `pnpm check:i18n` exists to catch, one directory over.

  **Translated.** `plugin-security` (45 strings per locale), `plugin-webhooks`
  (15), `plugin-audit` (8), `plugin-sharing` (7) and `service-storage` (7) are now
  at **zero** untranslated declared strings in zh-CN / ja-JP / es-ES — 246
  translations. Most were newly _visible_ rather than newly missing: #3753 taught
  the coverage detector to walk action `params`, `resultDialog`, `listViews` and
  the rest of the declared surface, and these are what it found.

  Wording was harvested from the repo's own bundles wherever a string was already
  translated somewhere (1382 unambiguous source strings), so `Created At` reads
  `创建时间` here because that is what it reads everywhere else, rather than a
  fresh invention. Protocol tokens are deliberately left identical across locales:
  `GET` / `POST` / `PUT` / `PATCH` / `DELETE`, `ETag`, `ACL`, `URL`.

  **Gated.** `scripts/check-i18n-bundles.mjs` replaces the single-package
  `pnpm check:i18n` and checks all nine. It does not restate each package's
  command — it parses the one already documented in that config's own docstring
  and runs it, so the documented regenerate command and the gate cannot diverge.
  The coverage ratchet grows the same way, from `examples/*` to twelve configs;
  eight of them sit at zero, which makes it the strict gate there.

  **Fixed a real truncation bug it exposed.** `os lint --json` on a large config
  came out of a pipe cut off at exactly 65536 bytes — `console.log(big)` followed
  by `process.exit(1)` tears the process down before an async pipe write drains,
  while an interactive run (stdout is a TTY, written synchronously) looks perfect.
  Every scripted consumer silently got invalid JSON. `emitJson` in
  `packages/cli/src/utils/format.ts` waits for the write to drain and sets
  `process.exitCode` instead; `lint`, `i18n check` and `i18n extract` use it.
  Roughly 30 other CLI commands share the pattern and are not touched here.

  The nine documented regenerate commands also gain `--no-metadata-forms` (added
  in #3768), since the Studio metadata-form baseline belongs to `platform-objects`
  alone, not to a copy in every plugin.

  Not fixed here: `platform-objects`' own 77-per-locale gap is `apps.*` /
  `dashboards.*` navigation and widget labels, which live outside the `objects`
  subtree and cannot be scaffolded while the package extracts with
  `--objects-only`. That needs an emit decision first — tracked in #3762.

- e18e3da: 审计行写失败改为 `error` 级,并只报一次

  按 AGENTS.md「Degradation log levels」的判据,审计写失败属 **durability / data-consistency** 类而非 functional 类:被审计的那次写入本身成功、数据已落库、接口返回 200,从外面看一切正常,只有记录「谁做的」的 `sys_audit_log` 行没有落地,而且没有任何重试。这正是 #4420 在合规账本上的同一形状,因此原先的 `WARN Audit write failed` 升级为 `error`。

  这条 `error` 同时给出**后果**与**修复方向**:审计轨迹已不完整;`sys_audit_log` 受 ADR-0057 §3.6 生命周期分流,注册了 `telemetry` 数据源时会被路由过去(`os dev` 默认以兄弟 SQLite 文件形式提供一个),所以出现 "no such table" 通常意味着该次写入执行在了与建表处**不同**的数据源连接上;`OS_TELEMETRY_DB=0` 可让所有 lifecycle-classed 对象留在主数据源。

  审计写发生在**每一次**数据变更上,因此该 `error` 全进程**只报一次**(后续失败降为 `debug`,细节仍可通过提高日志级别取回)—— 每次失败都报一遍会训练所有人略过 `error`,而这正是当初让 #4420 的 `warn` 无人阅读的反射。

  写入点提取为具名的 `persistAuditTrailRow`,并登记进 `scripts/check-durability-degradation-log-level.mjs` 的 `DURABILITY_CRITICAL_CALLEES`,由 `pnpm check:durability-log-level` 守住该级别,防止日后被悄悄改回 `warn`。

- a8dcc37: fix(service-messaging,plugin-audit): the service that writes `sys_notification` is the one that declares it (#4154)

  `MessagingService.emit()` writes `sys_notification` on every call — it is the
  pipeline's single ingress (ADR-0030 L2). But the object was contributed to the
  manifest by **`AuditPlugin`**, parked there with a comment saying it would stay
  "until that [ADR-0030] migration lands". The migration landed; the parking did
  not move.

  That left a real deployment hole, because `AuditPlugin` is an **optional** pair
  in the CLI's plugin table. Install messaging without audit and nothing registers
  the object, so the engine has no schema to issue DDL from and every `notify()`
  fails with `no such table: sys_notification`. AuditPlugin never wrote the row
  itself — it deliberately routes through this service's `emit()` ingress
  (`getMessaging()` in `audit-writers.ts`), and its own exclusion list already
  annotates the object as "messaging-owned (ADR-0030)".

  The contribution now lives with the writer, matching how every other
  service-owned platform object is handled in this repo — `service-job` imports
  `SysJob`/`SysJobRun`, `service-queue` imports `SysJobQueue`, `rest` imports
  `SysImportJob`. Ownership of the _definition_ is unchanged: the object stays in
  `@objectstack/platform-objects` and in `PLATFORM_OBJECTS_BY_PACKAGE`, because
  owning a definition and contributing it to a running kernel are different
  things. It is also added to the service's `provisionSystemTables`, so the table
  is created with the rest of the pipeline it heads rather than lazily on the
  first write.

  Found while migrating `notifications.hono.integration.test.ts` to in-memory
  SQLite in #4065: that suite had to register the object itself to boot, which was
  the deployment bug in miniature. The workaround is deleted in this change — the
  suite now boots messaging alone and passes, which is the proof the product
  declares what it writes.

- 3c03725: fix(plugin-audit): `activityMilestones` summary tokens render referenced record titles, not raw ids (#7290)

  ADR-0052 §5b.2 lets an object declare a semantic milestone whose summary
  interpolates `{token}`s from the record — `{ field: 'stage', value:
'closed_won', summary: 'Deal won by {owner}' }`. A token naming a `lookup` /
  `master_detail` / `user` field was interpolated with no title map, so it fell
  through to the raw stored id and the record timeline read `Deal won by oBK25…`.

  The milestone branch takes **precedence** over the tracked-change branch, so on
  every object that declares `activityMilestones` this was the string users saw,
  and #7230's fix to the tracked-change branch never reached them.

  A reference token now renders the referenced record's title, resolved through
  ADR-0079's `resolveDisplayField`. The author's template wording is untouched —
  only what a token resolves to changes — and the change is restore-invariant: an
  id with no resolvable title (target removed out of band, unregistered object,
  failing read) renders exactly as it did before. The empty-token rule is
  unchanged too: an empty value still renders as the empty string, not `∅`.

  **Read cost.** `matchMilestone` was split into detection and rendering so the
  read plan is built from the tokens of the template that actually **fired**, and
  only then. Measured with a copy-returning counting driver: every create, every
  delete, every update of a milestone-declaring object that fires no milestone,
  and every fired milestone whose template names no reference token all add
  **zero** reads; a fired milestone with reference tokens costs **one read per
  distinct target object** (two tokens onto the same object are one batched
  `id: { $in: [...] }`), paid only on the transition itself. The alternative
  placement — resolving before knowing whether a milestone fired — was measured at
  **3 reads on a write that fires nothing**, and was rejected: it is the shape
  #6656's Option A+ ruling was obtained to remove from this write path.

  A target object that designates a credential field as its title is **not read
  at all** — the same `collectMaskedReadFields` predicate the ledger masks with,
  so no secret can reach a user-facing summary through this path.

- d0d5205: refactor(core,plugin-audit,service-storage,plugin-reports): give the `__` operation-private-key convention a single owner (#7284)

  `withoutOperationPrivateKeys` — the rule that a consumer forwarding a caller's
  execution envelope to a question about a DIFFERENT object must first drop the
  `__`-prefixed keys plugin-security stamped for the operation in flight — had been
  hand-copied into three packages: `plugin-audit`'s comment access hooks (#7141),
  `service-storage`'s attachment access hooks (#7145) and `plugin-reports`' report
  service (#7204). Each carried its own `OPERATION_PRIVATE_KEY_PREFIX` and its own
  doc block, and the prose had already diverged while the code still agreed — the
  shape that makes a later divergence in behaviour hard to notice.

  The helper now lives once, in `@objectstack/core`
  (`security/operation-private-keys.ts`), exported from the package root. Core is
  the only candidate all three consumers already depend on: `plugin-security` is
  the producer of the convention and the most honest owner, but none of the three
  depends on it and a string-prefix filter does not justify three new dependency
  edges onto a plugin; `@objectstack/spec` is fenced off by Prime Directive #2. The
  new home sits beside `assemble-execution-context.ts`, which owns the other end of
  the same lifecycle — that file is where an `ExecutionContext` is built at a
  transport entry point, this one is where it is stripped back down before being
  forwarded.

  The full reasoning moved with the code rather than being thinned: which keys the
  middleware stamps and why each is a widening input, why they are dropped by
  PREFIX and never by a name list, and why the fresh copy is load-bearing in both
  directions. Each consumer keeps only its own local half — which object _its_
  gates actually ask about — and points at the shared home.

  No behaviour change: the three copies were byte-equivalent, and all three
  packages' suites pass unchanged. Two new pins at the home cover it — the rule's
  own behaviour, which no package-level test had ever asserted directly, and a
  repository-shape pin that turns red if a fourth file declares its own copy.

- 3415a61: refactor(plugin-sharing,plugin-audit): enforcement implementations annotate the full `ExecutionContext` (#7136)

  The consumer half of #6523. That change converged 36 contract signatures onto
  the complete `resolveAuthzContext` envelope, applying the #6206 ruling —
  enforcement adjudicates on the whole envelope, never a per-site subset. The
  implementations behind those contracts still annotated their own parameters
  with `SharingExecutionContext`, the six-field shape the contracts used to name,
  so nothing they could _read_ had widened.

  `SharingService`, `SharingRuleService`, the sharing exec-context seam and
  plugin-audit's comment-access gates now declare `ExecutionContext` on all 27 of
  those parameters — plus the two return types that produce the contexts feeding
  them — and the casts the narrow annotation forced are gone:

  - `exec-context-seam.testkit.ts` resolved a REAL context and then had to force
    it into the narrow type — `{ ...authz, isSystem: false } as unknown as
SharingExecutionContext`. It now returns what it resolved, so a drift in
    `resolveAuthzContext`'s output reaches the tests that trust this seam instead
    of being absorbed by a double cast.
  - `SharingRuleService`'s system context is typed as the envelope and passed as
    itself, retiring `SYSTEM_CTX as any` at all 10 of its call sites — an erasure
    on an enforcement input switches checking off for the whole argument, not
    just for the readonly-array mismatch that provoked it.
  - The `(context as any).userId` / `.tenantId` reads in `SharingService` now read
    declared fields.

  **No runtime behaviour changes.** The values were always complete — this
  family's damage was type-side — so every gate answers exactly what it answered
  before. Method parameters only WIDEN what they accept, so no caller is affected.

  Two casts are deliberately kept, and are now documented where they sit:
  `__readScope` / `__writeScope` are private keys plugin-security's middleware
  stamps onto the context it forwards and are not fields of the envelope, and
  `organizationId` is not on the envelope at all — that spelling has its own
  history (#5858 / `check:org-identifier`) and was held out of this change.

  Because a re-narrowed annotation would compile, ship and pass every test in
  these packages, the convergence is pinned by a new compile-time module,
  `exec-context-annotation.pin.ts`: it hands each enforcement parameter a fresh
  literal naming envelope-only fields (`posture`, `accessible_org_ids`,
  `org_user_ids`), which TypeScript's excess-property check rejects the moment a
  parameter narrows back, plus negative cases so a parameter erased to `any`
  cannot pass either.

- 2465133: fix(plugins): sweep the service-lookup erasures out of the plugin composition roots, and fix the two alias-only HTTP reads it exposed (#4251 B5)

  Batch B5 of the #4251 sweep: the seven remaining `packages/plugins/*` composition
  roots. 35 lookup sites that had been erased to `any` now carry the slot's
  contract, so the compiler checks what each plugin actually calls on the service
  it resolved. The ratchet drops 143 sites / 32 files to 108 / 25.

  **Two real defects, both of the shape this sweep exists to find.** Approvals'
  actionable-link pages (ADR-0043) and sharing's public share-link REST routes each
  read the HTTP server under `http-server` _only_ — the deprecated alias. The
  ledger records `http.server` as canonical and as the only name present on every
  provider path: `runtime.ts`'s `config.server` path registers no alias at all. On
  that path both lookups threw, the surrounding `catch` swallowed it, and the
  routes silently never mounted — approval e-mail action links 404'd and the
  share-link surface was absent, with nothing in the log to say so. Both reads are
  now canonical-first with the alias as fallback, each name in its own `try`
  because `getService` throws on an empty slot (so `a() ?? b()` inside one `try`
  never reaches `b` — the same correction #4393 made in metadata and
  cloud-connection).

  Typing choices follow the batch method: pure data-plane consumers take the
  narrow contract (`IDataEngine` in reports), consumers that bind hook or
  middleware seams take the engine seen whole (`IObjectQLEngine` in approvals,
  sharing and pinyin-search), and slots with no contract get a **named** local
  surface rather than `any` — plugin-email's `MailSettingsSurface`, and the
  surfaces the consuming packages already declared (`ApprovalMessagingSurface`,
  `SharingSecurityProbe`, `ReportEmail`). A named surface that omits a member
  still makes the compiler name every call site; `any` says nothing.

  No behaviour change beyond the two alias reads. No contract changes.

- Updated dependencies [50616d9]
- Updated dependencies [430dcc2]
- Updated dependencies [690ccf2]
- Updated dependencies [6a67d7a]
- Updated dependencies [098f4bb]
- Updated dependencies [333a374]
- Updated dependencies [9fe9c1d]
- Updated dependencies [3d5c090]
- Updated dependencies [e5bd768]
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
- Updated dependencies [06772eb]
- Updated dependencies [d4e0809]
- Updated dependencies [80334c7]
- Updated dependencies [f63cd09]
- Updated dependencies [97e7e3c]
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
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [8828b9e]
- Updated dependencies [ffb003c]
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
- Updated dependencies [c44dd5e]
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
- Updated dependencies [5fa04fb]
- Updated dependencies [debc23a]
- Updated dependencies [0f8ad09]
- Updated dependencies [ad878e7]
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
- Updated dependencies [3028326]
- Updated dependencies [f6472d7]
- Updated dependencies [57a3bb3]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [fe2dfa1]
- Updated dependencies [c497d26]
- Updated dependencies [6f6fec7]
- Updated dependencies [e8dc61e]
- Updated dependencies [9c82146]
- Updated dependencies [5f9a987]
- Updated dependencies [744b8f5]
- Updated dependencies [ac37fc6]
- Updated dependencies [9f060e5]
- Updated dependencies [bc17d39]
- Updated dependencies [2f3e793]
- Updated dependencies [4820f55]
- Updated dependencies [462d9c4]
- Updated dependencies [78caf51]
- Updated dependencies [7d21581]
- Updated dependencies [bbdbf28]
- Updated dependencies [37785ed]
- Updated dependencies [62a789b]
- Updated dependencies [2e284b2]
- Updated dependencies [d8e8d9c]
- Updated dependencies [789ad63]
- Updated dependencies [f2445c9]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [3905c00]
- Updated dependencies [4335497]
- Updated dependencies [2af1988]
- Updated dependencies [0af50a3]
- Updated dependencies [1b49eaf]
- Updated dependencies [ae31a19]
- Updated dependencies [db31402]
- Updated dependencies [2e836de]
- Updated dependencies [e0f300b]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [db02d47]
- Updated dependencies [b5bdf48]
- Updated dependencies [23338c3]
- Updated dependencies [12a19a8]
- Updated dependencies [5b843fb]
- Updated dependencies [10c4ea9]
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
- Updated dependencies [b746aa0]
- Updated dependencies [b4487aa]
- Updated dependencies [1007379]
- Updated dependencies [65ca83a]
- Updated dependencies [0bfdf46]
- Updated dependencies [947d4f9]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e5bd2f6]
- Updated dependencies [e650d67]
- Updated dependencies [d8f65fe]
- Updated dependencies [58ffcab]
- Updated dependencies [04476e7]
- Updated dependencies [67bf2e2]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [c6d1cb4]
- Updated dependencies [6513c17]
- Updated dependencies [462b713]
- Updated dependencies [36030ff]
- Updated dependencies [79228cd]
- Updated dependencies [6117f7b]
- Updated dependencies [48c110e]
- Updated dependencies [87aca93]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [63b33e6]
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
- Updated dependencies [c20b875]
- Updated dependencies [7c7e246]
- Updated dependencies [8e17759]
- Updated dependencies [2ef1807]
- Updated dependencies [c519533]
- Updated dependencies [f35cdc5]
- Updated dependencies [d03fe25]
- Updated dependencies [217e2e6]
- Updated dependencies [2672f85]
- Updated dependencies [b3de0dd]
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
- Updated dependencies [32d3800]
- Updated dependencies [2b63a00]
- Updated dependencies [606d577]
- Updated dependencies [4384921]
- Updated dependencies [55da611]
- Updated dependencies [e2798fa]
- Updated dependencies [3c628ce]
- Updated dependencies [c2d9098]
- Updated dependencies [0fd8556]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [4c45be1]
- Updated dependencies [ac471a0]
- Updated dependencies [6fde910]
- Updated dependencies [60ae58e]
- Updated dependencies [9c82b89]
- Updated dependencies [7f62706]
- Updated dependencies [60cbf9d]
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
- Updated dependencies [742a6a5]
- Updated dependencies [b5f9397]
- Updated dependencies [1b2eb1b]
- Updated dependencies [afa6aa5]
- Updated dependencies [ed77493]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [58a03d2]
- Updated dependencies [c39d713]
- Updated dependencies [b7d3be4]
- Updated dependencies [afb83d3]
- Updated dependencies [2a0d65e]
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
- Updated dependencies [f586f1a]
- Updated dependencies [77be690]
- Updated dependencies [245d1dc]
- Updated dependencies [4ed7ed4]
- Updated dependencies [9b9b70f]
- Updated dependencies [f5a9bc2]
- Updated dependencies [e59786e]
- Updated dependencies [2fa4ca1]
- Updated dependencies [bcf1112]
- Updated dependencies [baeb4f0]
- Updated dependencies [29488cc]
- Updated dependencies [2ad1eba]
- Updated dependencies [881a3cc]
- Updated dependencies [199ec47]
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
- Updated dependencies [5d4de37]
- Updated dependencies [0e3a226]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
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
- Updated dependencies [0e96e46]
- Updated dependencies [c1d44f7]
- Updated dependencies [cb5a75e]
- Updated dependencies [84b6e58]
- Updated dependencies [f160ba4]
- Updated dependencies [59b794f]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [fc3a36a]
- Updated dependencies [ab9fb5c]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [290d944]
- Updated dependencies [042b9ee]
- Updated dependencies [55011af]
- Updated dependencies [f985b3f]
- Updated dependencies [795b6e1]
- Updated dependencies [d52d4fe]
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
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9a4932a]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [9e2caf3]
- Updated dependencies [53ef057]
- Updated dependencies [4856789]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [c3f4916]
- Updated dependencies [55dbbba]
- Updated dependencies [33e0385]
- Updated dependencies [dac6a08]
- Updated dependencies [72c3c86]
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
- Updated dependencies [4b5702a]
- Updated dependencies [011b386]
- Updated dependencies [e18a162]
- Updated dependencies [e98fb14]
- Updated dependencies [394b7a1]
- Updated dependencies [ce92674]
- Updated dependencies [5d3ced9]
- Updated dependencies [0f2fdcd]
- Updated dependencies [d6d1a50]
- Updated dependencies [cf2c9b7]
- Updated dependencies [8ffa8b9]
- Updated dependencies [d127ff0]
- Updated dependencies [674ac99]
- Updated dependencies [833b512]
- Updated dependencies [9881074]
- Updated dependencies [1b9a53b]
- Updated dependencies [36d90fc]
- Updated dependencies [1eadac0]
- Updated dependencies [7777e8f]
- Updated dependencies [c804f19]
- Updated dependencies [7c2f7dd]
- Updated dependencies [9b86cf6]
- Updated dependencies [9b26699]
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
- Updated dependencies [46365ab]
- Updated dependencies [b508244]
- Updated dependencies [dbe92a7]
- Updated dependencies [df95346]
- Updated dependencies [3dede58]
- Updated dependencies [c6b6bb4]
- Updated dependencies [e1fa8d5]
- Updated dependencies [594508e]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [402f534]
- Updated dependencies [59c544d]
- Updated dependencies [0045682]
- Updated dependencies [7309c81]
- Updated dependencies [2f59da0]
- Updated dependencies [114e727]
- Updated dependencies [7372d46]
- Updated dependencies [5e247fd]
- Updated dependencies [a6cd2c1]
- Updated dependencies [fc3a819]
- Updated dependencies [d56012f]
- Updated dependencies [1a53a02]
- Updated dependencies [75fd301]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [fdca3a1]
- Updated dependencies [1507ba3]
- Updated dependencies [9051802]
- Updated dependencies [20bc1ec]
- Updated dependencies [1c625ca]
- Updated dependencies [2f8328c]
- Updated dependencies [2a6c279]
- Updated dependencies [9319586]
- Updated dependencies [8c8f0df]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [90c2b15]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [08863dd]
- Updated dependencies [071d0dc]
- Updated dependencies [f293d45]
- Updated dependencies [56664f5]
- Updated dependencies [71f205d]
- Updated dependencies [f067930]
- Updated dependencies [414395b]
- Updated dependencies [42eeb7d]
- Updated dependencies [31cbe90]
- Updated dependencies [6b7129a]
- Updated dependencies [bf42e76]
- Updated dependencies [edbf873]
- Updated dependencies [c5adfe1]
- Updated dependencies [97ace2a]
- Updated dependencies [26e1029]
- Updated dependencies [0a936ea]
- Updated dependencies [90bbf25]
- Updated dependencies [023c00b]
- Updated dependencies [eb91eba]
- Updated dependencies [42da73d]
- Updated dependencies [01e124d]
- Updated dependencies [1cae606]
- Updated dependencies [ef7b5ef]
- Updated dependencies [9514767]
- Updated dependencies [8f20201]
- Updated dependencies [155507e]
- Updated dependencies [e3c8ed0]
- Updated dependencies [643b7c7]
- Updated dependencies [fa6dd59]
- Updated dependencies [7bba90b]
- Updated dependencies [8813b90]
- Updated dependencies [108ba8d]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [55bbefc]
- Updated dependencies [030125b]
- Updated dependencies [7ce02eb]
- Updated dependencies [f1da948]
- Updated dependencies [b9cc17d]
- Updated dependencies [255f2d7]
- Updated dependencies [b4ad984]
- Updated dependencies [bfe689b]
- Updated dependencies [e7a7506]
- Updated dependencies [a9f32df]
- Updated dependencies [aeb9b27]
- Updated dependencies [7d27da0]
- Updated dependencies [d0d5205]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [0d24078]
- Updated dependencies [7e05d8e]
- Updated dependencies [8f1851e]
- Updated dependencies [61ea810]
- Updated dependencies [2233a85]
- Updated dependencies [67452d1]
- Updated dependencies [089767f]
- Updated dependencies [a13827e]
- Updated dependencies [66d99ec]
- Updated dependencies [de43f94]
- Updated dependencies [5b8f95b]
- Updated dependencies [cb43296]
- Updated dependencies [b61afc1]
- Updated dependencies [79021fc]
- Updated dependencies [7733604]
- Updated dependencies [4921a95]
- Updated dependencies [40e420f]
- Updated dependencies [62dd69a]
- Updated dependencies [d13004a]
- Updated dependencies [be7360c]
- Updated dependencies [e15e679]
- Updated dependencies [2ddba89]
- Updated dependencies [2ab1257]
- Updated dependencies [4b0ebdb]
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
- Updated dependencies [3eb1b2b]
- Updated dependencies [9c93465]
- Updated dependencies [a34fd2e]
- Updated dependencies [ebb209c]
- Updated dependencies [76bcb83]
- Updated dependencies [37a8f2b]
- Updated dependencies [e50e479]
- Updated dependencies [c41828d]
- Updated dependencies [3fb42d2]
- Updated dependencies [8e08bc3]
- Updated dependencies [441d79f]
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
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [62f8017]
- Updated dependencies [32ff033]
- Updated dependencies [a831df1]
- Updated dependencies [f752ee3]
- Updated dependencies [a1b61e0]
- Updated dependencies [cd6b9f2]
- Updated dependencies [9bc846b]
- Updated dependencies [2cb6d3c]
- Updated dependencies [af2a095]
- Updated dependencies [bf478e1]
- Updated dependencies [5ac93d4]
- Updated dependencies [695cfbd]
- Updated dependencies [0e043d8]
- Updated dependencies [93f267f]
- Updated dependencies [7445149]
- Updated dependencies [ec796d5]
- Updated dependencies [071d0dc]
- Updated dependencies [0024abf]
- Updated dependencies [77fadbf]
- Updated dependencies [8dd98bf]
- Updated dependencies [4fedb11]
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
- Updated dependencies [5c13368]
- Updated dependencies [89d7b35]
- Updated dependencies [1ee48bc]
- Updated dependencies [94f7b6a]
- Updated dependencies [d13f627]
- Updated dependencies [5c94f83]
- Updated dependencies [ea936f3]
- Updated dependencies [0c0fbd9]
- Updated dependencies [667b83e]
- Updated dependencies [f3141d8]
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
- Updated dependencies [c6a4eeb]
- Updated dependencies [1659072]
- Updated dependencies [f450ae7]
- Updated dependencies [2680cd3]
- Updated dependencies [abceb0d]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [c5a5996]
- Updated dependencies [0c302a7]
- Updated dependencies [1788e19]
- Updated dependencies [b88f5e8]
- Updated dependencies [857a6cf]
- Updated dependencies [65a3a84]
- Updated dependencies [6633337]
- Updated dependencies [21676eb]
- Updated dependencies [3f296bf]
- Updated dependencies [e474853]
- Updated dependencies [e9cb9ab]
- Updated dependencies [42cc219]
- Updated dependencies [d42a92f]
- Updated dependencies [569611f]
- Updated dependencies [51d74ad]
- Updated dependencies [d7e0b42]
- Updated dependencies [3510e4a]
- Updated dependencies [f00d8d4]
- Updated dependencies [5326b36]
- Updated dependencies [aa4b90d]
- Updated dependencies [ccd9397]
- Updated dependencies [503be86]
- Updated dependencies [54299ca]
- Updated dependencies [1f6ed16]
- Updated dependencies [db2ea82]
- Updated dependencies [51a587d]
- Updated dependencies [ae490ef]
- Updated dependencies [e124711]
- Updated dependencies [dc61def]
- Updated dependencies [bca935b]
- Updated dependencies [d92c72d]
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
- Updated dependencies [5f0852f]
- Updated dependencies [e787608]
- Updated dependencies [6f23667]
- Updated dependencies [cde1975]
- Updated dependencies [20cb232]
- Updated dependencies [e231abb]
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
- Updated dependencies [ee264b2]
- Updated dependencies [d56bcdb]
- Updated dependencies [26bb053]
- Updated dependencies [ee3bde1]
- Updated dependencies [098b629]
- Updated dependencies [60b672e]
- Updated dependencies [f104bab]
- Updated dependencies [d86815e]
- Updated dependencies [68dea0b]
- Updated dependencies [6b441a8]
- Updated dependencies [64f8cbe]
- Updated dependencies [6cb81c7]
- Updated dependencies [61282f9]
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
- Updated dependencies [fc5f536]
- Updated dependencies [0a5dc29]
- Updated dependencies [e13fd91]
- Updated dependencies [5647006]
- Updated dependencies [e654bfd]
- Updated dependencies [01a7337]
- Updated dependencies [b45c71e]
- Updated dependencies [d71ff32]
- Updated dependencies [50185a8]
- Updated dependencies [f8cfbb4]
- Updated dependencies [d6bd5a1]
- Updated dependencies [6e6c872]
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
- Updated dependencies [ecc9110]
- Updated dependencies [9aa5510]
- Updated dependencies [e4c2dc8]
- Updated dependencies [97faca3]
- Updated dependencies [57bab76]
- Updated dependencies [c89d18c]
- Updated dependencies [1bd2795]
- Updated dependencies [f7bd4e2]
- Updated dependencies [361bd5b]
- Updated dependencies [aac90a5]
- Updated dependencies [3da3da5]
- Updated dependencies [6ad13bb]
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
- Updated dependencies [89be40c]
- Updated dependencies [32386f8]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
- Updated dependencies [41610f6]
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
  - @objectstack/spec@17.0.0
  - @objectstack/objectql@17.0.0
  - @objectstack/core@17.0.0
  - @objectstack/platform-objects@17.0.0

## 17.0.0-rc.6

### Patch Changes

- c8ff269: fix(plugin-audit): consume the engine's bound `ctx.previous` and record one normalised view on both sides of the diff (#6656)

  `plugin-audit` used to fetch its own pre-image. `captureBefore`, registered on
  `beforeUpdate` / `beforeDelete`, issued a `ql.findOne` for the target row and
  stashed it on `ctx.__previous`, because `HookContext.previous` was "officially
  typed but not always populated by the engine itself". That is no longer true on
  any path this plugin registers for, so the read is retired and the writer reads
  the contract value.

  **The read that goes away** (measured with a counting driver on the audited
  object, `driver.findOne` per write):

  | write                                | before | after |
  | :----------------------------------- | -----: | ----: |
  | single-id `update()`                 |      2 |     1 |
  | single-id `delete()`                 |      2 |     1 |
  | predicate `update()`, 3 matched rows |      3 |     0 |
  | predicate `delete()`, 3 matched rows |      3 |     0 |

  The predicate column is the larger half and was pure waste. #5574 binds
  `input.id` on every per-row _before_ context, which defeated the handler's own
  `if (!id) return` bulk guard — so it read every matched row, and every result
  was discarded, because `__previous` landed on the per-row _before_ context while
  the per-row _after_ contexts (the ones the writer actually runs on) never saw
  it. The engine's own matched-row read is untouched and still serves both phases,
  so the ledger is unchanged.

  **What the ledger records changes, and deliberately.** The two sides of an audit
  diff came from two different pipelines: `before` through the engine's read path
  (credentials masked, formulas hydrated, file references resolved) and `after`
  from the raw write result. That asymmetry — not the redundant read — is why a
  write that touched one field recorded phantom "changes" for every secret, file
  and formula field on the record. Retiring the read makes both sides
  same-source; the writer now also gives them one view, so the surface levels
  upward rather than down to raw store contents:

  - **Credential fields are masked on both sides.** Single-id delete `old_value`
    still reads `••••••••` for a `secret` field — that face is byte-identical.
    Change detection still runs on the raw values, so rotating a secret is still
    recorded as a change; only the recorded values are masked.
  - **A pre-existing leak is closed.** The stored `secret:` ref was already
    reaching `sys_audit_log.new_value` on every create and update, and a
    `password` field — which ADR-0100 stores in cleartext at rest — was landing
    there **in plaintext**, in the audit ledger and in the `sys_activity` summary
    rendered in the record feed. Both now record the mask.
  - **Virtual (`formula`) fields leave the full snapshots.** `ctx.result` carries
    hydrated formulas (#5504) and the raw pre-image structurally cannot, so
    create `new_value` would have described a field delete `old_value` could
    never carry. Only genuinely virtual fields are dropped: `autonumber` and
    `summary` are stored columns present and equal on both sides, and they stay
    in the snapshot.

  Two consequences worth naming, both narrowing single-id delete to what bulk
  delete already did: its `old_value` now records a file field's stored id rather
  than the resolved `{id, name, size, url}` object, and drops formula values. An
  object whose label field is a formula falls back to the record id in the
  `sys_activity` label on delete for the same reason.

  No audit coverage is removed: the plugin keeps its `afterInsert` / `afterUpdate`
  / `afterDelete` registrations, which is what holds the engine's pre-image demand
  gates open, and every one of them keeps the `excludeObjects` face from #5860.

- 0f8d16a: perf(plugin-audit): 审计跳过名单上到注册面,平台内部表不再为白读买单 (#5860)

  plugin-audit 的五个写入注册(`captureBefore` 的 `beforeUpdate`/`beforeDelete`,
  `writeAudit` 的 `afterInsert`/`afterUpdate`/`afterDelete`)此前**不带任何对象范围**,
  因而在引擎眼里全部是全局 hook。"哪些对象要审计"这个知识一直存在 —— `SKIP_OBJECTS`
  —— 但它停在 handler 内部的早退里,注册面上看不见。于是按对象计算需求的两道门只能保守
  判真:#5284 的单 id `update()` 前置行门、#5038 的批量门,对 `sys_job_queue`、
  `sys_job_run`、`sys_upload_session`、`ai_traces` 这些表同样判"需要",每次写入白读一遍
  行集,而 handler 的第一行就返回了。放大倍数最刺眼的是 `sys_job_queue`:每条队列消息
  至少三次写入(publish / lease / terminal),自 #5160 起每封邮件都走它。

  现在这五个注册带上 `excludeObjects`(#5928 / PR #6575 落地的声明式排除面),名单由
  `SKIP_OBJECTS` **派生**而非重抄,两个面不可能各自漂移。handler 内的早退**保留**为纵深
  防御 —— 它护住的是每一个非 hook 调用方 —— 所以审计写入的行为逐位守恒,变的只是引擎
  能看见的范围。

  **为什么是减法而不是允许列表**:对象全集在运行期是开放的。`/meta` PUT 会把新对象注册进
  运行中的引擎,而 `SchemaRegistry.registerObject` 不发任何事件,插件侧没有可订阅的通道去
  追平一份枚举出来的名单 —— 那样的名单会在启动时冻结,此后新建的对象**静默**不被审计,对
  合规插件是无声的倒退。排除面没有这个失败模式:安装时没人听说过的对象默认被审计。这条性质
  已单独钉在测试里。

  顺带,`writeCommentMentions` 收为 `{ object: 'sys_comment' }` —— 它的 handler 第一行本就
  拒绝其他对象,这是一个封闭的单名允许列表,现有契约一直表达得了。行为不变,但它不再出现在
  其他任何对象的 `afterInsert` 需求里。

- 83f7743: fix(plugin-audit): localize select option labels in the tracked-change activity summary (#7289)

  `sys_activity.summary` is composed at **write time** and shipped verbatim to
  every consumer at once — the record discussion feed, console home activity, the
  header inbox, the Setup `sys_activity` list, and mobile/REST/SDUI.
  `displayFieldValue` rendered a select/picklist value by scanning `field.options[]`
  and returning the matching option's **authored** `label`. `field.options` comes
  from `engine.getSchema(name)`, which is locale-independent metadata, while the
  shipped bundles carry those same labels under
  `objects.<object>.fields.<field>.options.<value>` (`sys_audit_log.fields.action.options.create = "创建"`).
  Nothing on this path read them.

  After #7230 localized the field label, that left a zh-CN workspace with

  ```
  阶段: Proposal → Closed Won
  ```

  — a half-localized string at the bottom of a fully-localized page. The tracked-change
  branch now resolves the option label through the same locale-bound translator its
  field label already uses, on the bundles' own key shape, with the authored label as
  the fallback. A bundle miss returns `undefined`, so the authored label and then
  `String(value)` answer exactly as before: the change can only replace an authored
  label with that label's translation, never the reverse.

  **The fired-milestone branch is deliberately left alone**, and the opt-out is by
  construction rather than by omission — `renderMilestoneSummary` passes no option
  resolver, so a select token there still renders its authored label byte-for-byte.
  A milestone summary is an author-written sentence with no bundle key of its own,
  and #7290 ruled leaving templates untranslated a contract decision. #7290's own
  change (a reference id → the referenced record's title) is locale-_independent_
  data — the same string in every locale — which is why it could be added to an
  untranslated sentence; an option label is locale-_dependent_ rendering, so reading
  the bundle there would guarantee a split sentence (`Deal moved to 已赢单`) in
  exactly the case the bundle exists for. The tracked-change branch has the opposite
  geometry: its frame is fully localized, so there the authored value is the mismatch.

  **Read cost is unchanged.** This is a bundle lookup, not I/O: zero added reads on
  every write shape, so the #6656 / PR #6977 retirement (2 → 1 reads per single-id
  write, 3 → 0 per predicate write) that #7291 and #7333 preserved still stands,
  and `displayFieldValue` stays synchronous.

  Historical rows keep their write-time composition; only new writes improve.

- 5777b1a: fix(plugin-audit): localize the tracked-change activity label and render lookup titles instead of raw ids (#7230)

  `sys_activity.summary` is composed at write time and shipped verbatim to every
  feed surface at once — the record discussion feed, console home activity, the
  header inbox, the Setup `sys_activity` list, and mobile/REST/SDUI. Its
  tracked-change branch (ADR-0052 §5b, `"<label>: <old> → <new>"`) was producing
  strings like `Rating Owner: ∅ → oBK25…` at the bottom of an otherwise
  fully-localized page. Two independent causes, both fixed here:

  - **The label was never localized.** `renderTrackedChangeSummary` was the one
    summary branch never handed the locale-bound `translate` its three siblings
    (`messages.activityCreated` / `messages.activityDeleted` /
    `messages.activityUpdated`, plus the object label via `displayLabelFor`) all
    resolve through — an oversight against ADR-0053 / #3039 write-time
    localization. The field label now resolves through the same translator, on the
    bundles' own key shape (`objects.<object>.fields.<field>.label`), and falls
    back to the authored `label`, then the machine key, exactly as before.
  - **A reference value printed its raw id.** `displayFieldValue` resolved
    select/picklist option labels only, so a `lookup` / `master_detail` / `user`
    value fell through to `String(value)` — the stored 32-char id. It now renders
    the referenced record's title, resolved through ADR-0079's
    `resolveDisplayField` (`nameField` → deprecated `displayNameField` alias →
    derivation) rather than a local name-guessing heuristic.

  The `∅ →` notation is unchanged, and so is every other summary branch. The
  change is restore-invariant: an id that cannot be resolved — a target removed
  out of band, an unregistered object, a failing read — renders exactly as it did
  before.

  **Read cost, measured with a counting driver** (the same technique that measured
  #6656 / PR #6977's retirement of the redundant pre-image read from this write
  path, and pinned as cases in `audit-lookup-summary.test.ts`):

  - **0 added reads** on every create, every delete, every update that moves no
    tracked reference field, and every update that moves an _untracked_ one —
    including on rows that do carry references. #6977's counts (1 `findOne` per
    single-id write, 0 per predicate write) are untouched.
  - **1 read per distinct target object** on an update that does move a tracked
    reference: both sides of the change are answered by a single
    `id: { $in: [...] }` selecting only the id and title columns, however many
    tracked reference fields point at that object.

  Historical `sys_activity` rows keep their original write-time composition — only
  new writes improve.

- 3e8e669: fix(plugin-audit): forward the caller's full execution envelope to the `sys_comment` sharing gates (#7141)

  `callerContext()` in `comment-access-hooks.ts` rebuilt a five-field projection
  of the caller's `ExecutionContext` (`userId` / `tenantId` / `positions` /
  `permissions` / `isSystem`) before handing it to `ISharingService.canEdit`,
  whose contract declares the **full** envelope and whose doc block tells callers
  they "MUST NOT rebuild a subset of it" (#6523 / the #6206 ruling). #7136 (PR
  #7140) widened the return _annotation_; this is the body.

  The projection was doing two jobs at once and only one of them was correct:

  - **Dropping the middleware-private keys was correct**, and is preserved.
    plugin-security's middleware stamps the access DEPTH it resolved for the
    object of the operation in flight — `sys_comment` — onto the context in place
    (`sc.__readScope = …`), while these gates ask the sharing service about the
    **parent record's** object. Forwarding that whole would hand one object's
    widening to another object's owner-match, the stale-scope leak
    `resolveWriteScopeForSharing` was extracted to prevent. The keys are now
    dropped by the `__` **prefix** rather than by name, which also covers the
    engine's other operation-private markers on that channel (`__expandRead`
    waives the object-level CRUD check, `__referentialFieldClear` the
    referential-clear write) and cannot go stale when a fifth key is added.
  - **Dropping the principal fields was the defect.** Two of them decide the
    verdict this gate then trusts:

    - `onBehalfOf` — `ISecurityService.hasWriteBypass`, the `modifyAllRecords`
      probe `SharingService.canEdit` consults last, is documented to fail CLOSED
      on a delegated context and implements that by reading exactly
      `context?.onBehalfOf?.userId`. Stripped, the guard could never fire on this
      path, and the `/mcp` OAuth agent principal that `resolve-execution-context`
      builds _with_ the delegation link reached the bypass probe looking like an
      ordinary direct call.
    - `principalKind` — `resolvePermissionSetsForContext` keys the ADR-0090 D10
      rule "an agent's grants are EXACTLY its scope-derived ceiling" on
      `principalKind === 'agent'`. Stripped, the additive human baseline was
      appended to an agent's ceiling here, so the sets the bypass probe evaluated
      were a superset of what the user consented to.

    `systemPermissions`, `accessible_org_ids`, `posture`, `audience` and
    `rlsMembership` were dropped by the same projection and are forwarded now for
    the same reason.

  The same envelope-minus-private-keys rule is applied to the read side's
  parent-record probe, which spread the whole operation context into a `find` on
  a different object.

  No access depth is synthesised for the parent object: absent depth leaves the
  sharing owner-match at its narrowest (`own`), which is the safe direction and
  byte-for-byte what the projection produced. Resolving the parent's own depth
  would WIDEN this gate and is deliberately left as a separate decision.

  Enforcement effect: a delegated (`onBehalfOf`-carrying) principal is now refused
  where the contract says it is refused. No caller gains access.

- 62b6a2f: docs(spec,plugin-audit): record that the parent-record write gates match ownership at `own` BY DESIGN (#7144)

  Documentation only — no gate changes what it returns for any input.

  `ISharingService`'s write gates widen ownership "by write DEPTH", but that depth
  is an INPUT the caller supplies: the CRUD middleware resolves it for the object
  of the operation in flight and stamps it on the operation context. The
  `sys_comment` gates (`@objectstack/plugin-audit`) and the `sys_attachment` kit
  (`@objectstack/service-storage`) ask this service about the PARENT record's
  object, so the stamped depth belongs to a different object and is dropped — and
  the owner-match runs at its narrowest, `own`. A caller whose write depth on the
  parent is `unit` / `unit_and_below` / `org` can therefore edit that parent
  directly and is refused when editing a comment or attachment on it.

  That divergence is deliberate and runs in the restrictive direction (refusals,
  never a leak). The contract now says so, and — the part that matters for anyone
  tempted to "fix" it — says WHY the alternative is not merely unimplemented:
  `ISecurityService.resolveWriteScope`, the only tool a package outside
  `plugin-security` has for the parent's depth, fails OPEN, because
  `getEffectiveScope` returns `'org'` when no permission set mentions the object
  at all — indistinguishable from a genuine `modifyAllRecords` holder. Handed to a
  write gate as the depth it becomes authoritative on its own and the owner-match
  short-exits `true` for every owned row of that object. Inheriting the parent's
  edit authority starts with a depth primitive that can tell "org depth" from
  "nothing matched", not with these gates.

- 3c03725: fix(plugin-audit): `activityMilestones` summary tokens render referenced record titles, not raw ids (#7290)

  ADR-0052 §5b.2 lets an object declare a semantic milestone whose summary
  interpolates `{token}`s from the record — `{ field: 'stage', value:
'closed_won', summary: 'Deal won by {owner}' }`. A token naming a `lookup` /
  `master_detail` / `user` field was interpolated with no title map, so it fell
  through to the raw stored id and the record timeline read `Deal won by oBK25…`.

  The milestone branch takes **precedence** over the tracked-change branch, so on
  every object that declares `activityMilestones` this was the string users saw,
  and #7230's fix to the tracked-change branch never reached them.

  A reference token now renders the referenced record's title, resolved through
  ADR-0079's `resolveDisplayField`. The author's template wording is untouched —
  only what a token resolves to changes — and the change is restore-invariant: an
  id with no resolvable title (target removed out of band, unregistered object,
  failing read) renders exactly as it did before. The empty-token rule is
  unchanged too: an empty value still renders as the empty string, not `∅`.

  **Read cost.** `matchMilestone` was split into detection and rendering so the
  read plan is built from the tokens of the template that actually **fired**, and
  only then. Measured with a copy-returning counting driver: every create, every
  delete, every update of a milestone-declaring object that fires no milestone,
  and every fired milestone whose template names no reference token all add
  **zero** reads; a fired milestone with reference tokens costs **one read per
  distinct target object** (two tokens onto the same object are one batched
  `id: { $in: [...] }`), paid only on the transition itself. The alternative
  placement — resolving before knowing whether a milestone fired — was measured at
  **3 reads on a write that fires nothing**, and was rejected: it is the shape
  #6656's Option A+ ruling was obtained to remove from this write path.

  A target object that designates a credential field as its title is **not read
  at all** — the same `collectMaskedReadFields` predicate the ledger masks with,
  so no secret can reach a user-facing summary through this path.

- d0d5205: refactor(core,plugin-audit,service-storage,plugin-reports): give the `__` operation-private-key convention a single owner (#7284)

  `withoutOperationPrivateKeys` — the rule that a consumer forwarding a caller's
  execution envelope to a question about a DIFFERENT object must first drop the
  `__`-prefixed keys plugin-security stamped for the operation in flight — had been
  hand-copied into three packages: `plugin-audit`'s comment access hooks (#7141),
  `service-storage`'s attachment access hooks (#7145) and `plugin-reports`' report
  service (#7204). Each carried its own `OPERATION_PRIVATE_KEY_PREFIX` and its own
  doc block, and the prose had already diverged while the code still agreed — the
  shape that makes a later divergence in behaviour hard to notice.

  The helper now lives once, in `@objectstack/core`
  (`security/operation-private-keys.ts`), exported from the package root. Core is
  the only candidate all three consumers already depend on: `plugin-security` is
  the producer of the convention and the most honest owner, but none of the three
  depends on it and a string-prefix filter does not justify three new dependency
  edges onto a plugin; `@objectstack/spec` is fenced off by Prime Directive #2. The
  new home sits beside `assemble-execution-context.ts`, which owns the other end of
  the same lifecycle — that file is where an `ExecutionContext` is built at a
  transport entry point, this one is where it is stripped back down before being
  forwarded.

  The full reasoning moved with the code rather than being thinned: which keys the
  middleware stamps and why each is a widening input, why they are dropped by
  PREFIX and never by a name list, and why the fresh copy is load-bearing in both
  directions. Each consumer keeps only its own local half — which object _its_
  gates actually ask about — and points at the shared home.

  No behaviour change: the three copies were byte-equivalent, and all three
  packages' suites pass unchanged. Two new pins at the home cover it — the rule's
  own behaviour, which no package-level test had ever asserted directly, and a
  repository-shape pin that turns red if a fourth file declares its own copy.

- 3415a61: refactor(plugin-sharing,plugin-audit): enforcement implementations annotate the full `ExecutionContext` (#7136)

  The consumer half of #6523. That change converged 36 contract signatures onto
  the complete `resolveAuthzContext` envelope, applying the #6206 ruling —
  enforcement adjudicates on the whole envelope, never a per-site subset. The
  implementations behind those contracts still annotated their own parameters
  with `SharingExecutionContext`, the six-field shape the contracts used to name,
  so nothing they could _read_ had widened.

  `SharingService`, `SharingRuleService`, the sharing exec-context seam and
  plugin-audit's comment-access gates now declare `ExecutionContext` on all 27 of
  those parameters — plus the two return types that produce the contexts feeding
  them — and the casts the narrow annotation forced are gone:

  - `exec-context-seam.testkit.ts` resolved a REAL context and then had to force
    it into the narrow type — `{ ...authz, isSystem: false } as unknown as
SharingExecutionContext`. It now returns what it resolved, so a drift in
    `resolveAuthzContext`'s output reaches the tests that trust this seam instead
    of being absorbed by a double cast.
  - `SharingRuleService`'s system context is typed as the envelope and passed as
    itself, retiring `SYSTEM_CTX as any` at all 10 of its call sites — an erasure
    on an enforcement input switches checking off for the whole argument, not
    just for the readonly-array mismatch that provoked it.
  - The `(context as any).userId` / `.tenantId` reads in `SharingService` now read
    declared fields.

  **No runtime behaviour changes.** The values were always complete — this
  family's damage was type-side — so every gate answers exactly what it answered
  before. Method parameters only WIDEN what they accept, so no caller is affected.

  Two casts are deliberately kept, and are now documented where they sit:
  `__readScope` / `__writeScope` are private keys plugin-security's middleware
  stamps onto the context it forwards and are not fields of the envelope, and
  `organizationId` is not on the envelope at all — that spelling has its own
  history (#5858 / `check:org-identifier`) and was held out of this change.

  Because a re-narrowed annotation would compile, ship and pass every test in
  these packages, the convergence is pinned by a new compile-time module,
  `exec-context-annotation.pin.ts`: it hands each enforcement parameter a fresh
  literal naming envelope-only fields (`posture`, `accessible_org_ids`,
  `org_user_ids`), which TypeScript's excess-property check rejects the moment a
  parameter narrows back, plus negative cases so a parameter erased to `any`
  cannot pass either.

- 2465133: fix(plugins): sweep the service-lookup erasures out of the plugin composition roots, and fix the two alias-only HTTP reads it exposed (#4251 B5)

  Batch B5 of the #4251 sweep: the seven remaining `packages/plugins/*` composition
  roots. 35 lookup sites that had been erased to `any` now carry the slot's
  contract, so the compiler checks what each plugin actually calls on the service
  it resolved. The ratchet drops 143 sites / 32 files to 108 / 25.

  **Two real defects, both of the shape this sweep exists to find.** Approvals'
  actionable-link pages (ADR-0043) and sharing's public share-link REST routes each
  read the HTTP server under `http-server` _only_ — the deprecated alias. The
  ledger records `http.server` as canonical and as the only name present on every
  provider path: `runtime.ts`'s `config.server` path registers no alias at all. On
  that path both lookups threw, the surrounding `catch` swallowed it, and the
  routes silently never mounted — approval e-mail action links 404'd and the
  share-link surface was absent, with nothing in the log to say so. Both reads are
  now canonical-first with the alias as fallback, each name in its own `try`
  because `getService` throws on an empty slot (so `a() ?? b()` inside one `try`
  never reaches `b` — the same correction #4393 made in metadata and
  cloud-connection).

  Typing choices follow the batch method: pure data-plane consumers take the
  narrow contract (`IDataEngine` in reports), consumers that bind hook or
  middleware seams take the engine seen whole (`IObjectQLEngine` in approvals,
  sharing and pinyin-search), and slots with no contract get a **named** local
  surface rather than `any` — plugin-email's `MailSettingsSurface`, and the
  surfaces the consuming packages already declared (`ApprovalMessagingSurface`,
  `SharingSecurityProbe`, `ReportEmail`). A named surface that omits a member
  still makes the compiler name every call site; `any` says nothing.

  No behaviour change beyond the two alias reads. No contract changes.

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
- Updated dependencies [5fa04fb]
- Updated dependencies [ad878e7]
- Updated dependencies [43a7a8d]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [3028326]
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
- Updated dependencies [ae31a19]
- Updated dependencies [e0f300b]
- Updated dependencies [10c4ea9]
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
- Updated dependencies [55da611]
- Updated dependencies [e2798fa]
- Updated dependencies [0fd8556]
- Updated dependencies [6fde910]
- Updated dependencies [9c82b89]
- Updated dependencies [74155c7]
- Updated dependencies [742a6a5]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [b7d3be4]
- Updated dependencies [2a0d65e]
- Updated dependencies [4c54037]
- Updated dependencies [0f7157b]
- Updated dependencies [d9bef45]
- Updated dependencies [f549a0d]
- Updated dependencies [82da264]
- Updated dependencies [f586f1a]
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
- Updated dependencies [59b794f]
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
- Updated dependencies [c3f4916]
- Updated dependencies [33e0385]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [d0a5ceb]
- Updated dependencies [e18a162]
- Updated dependencies [d6d1a50]
- Updated dependencies [d127ff0]
- Updated dependencies [c804f19]
- Updated dependencies [9b86cf6]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [2d1ddf0]
- Updated dependencies [354b00f]
- Updated dependencies [3de535b]
- Updated dependencies [fe2e15a]
- Updated dependencies [dbe92a7]
- Updated dependencies [c6b6bb4]
- Updated dependencies [59c544d]
- Updated dependencies [2f59da0]
- Updated dependencies [114e727]
- Updated dependencies [5e247fd]
- Updated dependencies [1a53a02]
- Updated dependencies [1507ba3]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [08863dd]
- Updated dependencies [56664f5]
- Updated dependencies [31cbe90]
- Updated dependencies [bf42e76]
- Updated dependencies [90bbf25]
- Updated dependencies [eb91eba]
- Updated dependencies [42da73d]
- Updated dependencies [643b7c7]
- Updated dependencies [bfe689b]
- Updated dependencies [d0d5205]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [2233a85]
- Updated dependencies [de43f94]
- Updated dependencies [62dd69a]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
- Updated dependencies [4cc4fb7]
- Updated dependencies [28d1eb7]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [3fb42d2]
- Updated dependencies [78f0be8]
- Updated dependencies [35f7fb4]
- Updated dependencies [a5302c7]
- Updated dependencies [82397b6]
- Updated dependencies [4df747c]
- Updated dependencies [7084313]
- Updated dependencies [47a4e67]
- Updated dependencies [9bc846b]
- Updated dependencies [0e043d8]
- Updated dependencies [4fedb11]
- Updated dependencies [dadd1ad]
- Updated dependencies [2f2e63c]
- Updated dependencies [486d526]
- Updated dependencies [89d7b35]
- Updated dependencies [d13f627]
- Updated dependencies [a841151]
- Updated dependencies [85ec26d]
- Updated dependencies [f6476fc]
- Updated dependencies [4ac12ef]
- Updated dependencies [1788e19]
- Updated dependencies [b88f5e8]
- Updated dependencies [42cc219]
- Updated dependencies [d42a92f]
- Updated dependencies [51d74ad]
- Updated dependencies [d7e0b42]
- Updated dependencies [3510e4a]
- Updated dependencies [aa4b90d]
- Updated dependencies [54299ca]
- Updated dependencies [1f6ed16]
- Updated dependencies [dc61def]
- Updated dependencies [251e888]
- Updated dependencies [183b4c4]
- Updated dependencies [2fdb36e]
- Updated dependencies [e787608]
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
- Updated dependencies [ecc9110]
- Updated dependencies [f7bd4e2]
- Updated dependencies [361bd5b]
- Updated dependencies [1818998]
- Updated dependencies [09ee21c]
- Updated dependencies [f549a0d]
- Updated dependencies [3fc2e48]
- Updated dependencies [e8f435c]
- Updated dependencies [41610f6]
- Updated dependencies [c9bf940]
- Updated dependencies [a682670]
  - @objectstack/spec@17.0.0-rc.6
  - @objectstack/objectql@17.0.0-rc.6
  - @objectstack/platform-objects@17.0.0-rc.6
  - @objectstack/core@17.0.0-rc.6

## 17.0.0-rc.5

### Patch Changes

- Updated dependencies [e8f8f6c]
- Updated dependencies [7f713b6]
- Updated dependencies [c960170]
- Updated dependencies [def5919]
- Updated dependencies [ce0cfe9]
- Updated dependencies [1363084]
  - @objectstack/spec@17.0.0-rc.5
  - @objectstack/core@17.0.0-rc.5
  - @objectstack/platform-objects@17.0.0-rc.5

## 17.0.0-rc.4

### Patch Changes

- c5e7bd9: fix(plugin-audit): say where the audit system tables were provisioned, and stop skipping provisioning silently (#4887)

  `AuditPlugin.provisionSystemTables()` created `sys_audit_log` / `sys_activity` /
  `sys_comment` at `kernel:ready` and then said **nothing** — not on success, and
  not when it skipped the work entirely (`typeof engine.syncObjectSchema !==
'function'` returned silently). `syncObjectSchema()` itself returns `void` and
  has three silent exits of its own — the object is not in the registry, no driver
  resolves for it, or the resolved driver has no `syncSchema` — none of which
  throw. So "provisioned three tables" and "provisioned nothing at all" produced
  byte-identical logs, and the only way to tell them apart was to go looking in a
  database.

  #4887 is what that costs. `sys_audit_log` and `sys_activity` were reported as
  never provisioned because they were absent from the primary SQLite file, with
  the silent `typeof` bail named as the likely cause. Neither was true:
  `sys_audit_log` (`lifecycle.class: 'audit'`) and `sys_activity`
  (`lifecycle.class: 'telemetry'`) are routed by **ADR-0057 §3.6** to the
  dedicated `telemetry` datasource whenever one is registered, and `os dev`
  registers one by default as a _sibling file_ (`dev.db` → `dev.telemetry.db`).
  Both tables had been created — in the other store. `sys_comment` carries no
  lifecycle class, stays on the primary, and was the one that "existed". Nothing
  in the log connected those three facts.

  Provisioning now reports itself:

  - **Wholesale skip is a `warn`, naming the consequence** — the tables stay
    lazy-created on first WRITE, so an env that READS one first (the home page
    activity feed queries `sys_activity` before any mutation) logs "no such
    table" until something writes.
  - **One `info` line per boot listing where each table landed** —
    `sys_audit_log→telemetry, sys_activity→telemetry, sys_comment→sqlite`,
    resolved through the engine's own `getDriverForObject`, so the log states the
    routing rather than leaving it to be inferred.
  - **A second `info` line when the ADR-0057 split is in effect**, saying
    explicitly that those tables live in a different store — on SQLite, a
    different _file_ — and that anything reading them without naming the object
    (raw SQL against the default datasource) will report "no such table" even
    though provisioning succeeded.
  - **An object that resolves to no driver is a `warn`** — `syncObjectSchema()`
    returns without issuing any DDL in that case and throws nothing, so the
    per-object `catch` never fires; from outside the engine this is the only place
    it can be observed.

  Behaviour is otherwise unchanged: the same three objects are synced, per-object
  failures stay isolated, and an engine without on-demand DDL still degrades
  instead of failing `start()`.

- 0162c81: fix(plugin-audit): stop mirroring `sys_job_queue` traffic into the audit ledger (#5193)

  `SKIP_OBJECTS` in `audit-writers.ts` excludes operational telemetry / plumbing
  from `sys_audit_log` and `sys_activity` — ADR-0057 decision 5, _"stop the
  amplifier"_. Its group (2) already listed `sys_job`, `sys_job_run` and
  `sys_automation_run`; `sys_job_queue` — the highest-volume table of that same
  family — was the one sibling missing, so every durable queue message was
  mirrored into both sinks.

  The audit hooks register for **all** objects (`afterInsert` / `afterUpdate` /
  `afterDelete`) and there is no "writes made under a system context are not
  audited" exemption, so `DbQueueAdapter`'s own writes were recorded like user
  edits. One message costs at least three of them — the publish insert, the lease
  `pending → running` update and the terminal `→ completed` update, plus one retry
  update per failure and the reaper's periodic DELETE of completed rows — each
  producing an `sys_audit_log` **and** an `sys_activity` row. Since queue-backed
  email delivery landed, that ran on every single mail. Each `beforeUpdate` also
  paid an extra `findOne` snapshot of the row it was about to change.

  `sys_job_queue` is engine-owned plumbing (`managedBy: 'engine-owned'`,
  `enable.apiMethods: ['get', 'list']`, `lifecycle.class: 'transient'`) that no
  user can write, so those rows carried no compliance value — only noise and write
  amplification. Nothing else changes: the exemption is one name in one list, and
  ordinary business objects are audited exactly as before.

  Operators who charted queue throughput off `sys_activity` should read
  `sys_job_queue` directly instead — it is the system of record for queue state,
  and unlike the audit sinks it is exposed for reading (`get` / `list`).

- 055f0c9: fix(plugin-audit): stop mirroring chunked-upload progress into the audit ledger (#5202)

  `SKIP_OBJECTS` in `audit-writers.ts` excludes operational telemetry / plumbing
  from `sys_audit_log` and `sys_activity` — ADR-0057 decision 5, _"stop the
  amplifier"_. `sys_upload_session` was the second table missing from group (2)
  for the same reason `sys_job_queue` was (#5193): it declares
  `lifecycle.class: 'transient'` and its own object comment says what the rows are
  worth — _"an upload session is ephemeral state, never business truth"_
  (ADR-0057 / #2970 item 4) — but nothing connected that declaration to the
  exemption list, which is hand-written.

  The audit hooks register for **all** objects and there is no "writes made under
  a system context are not audited" exemption, so `StorageMetadataStore`'s own
  writes were recorded like user edits. A chunked upload of N parts costs 1 + N
  writes — the `createSession()` insert plus one `updateSession()` per chunk — and
  then a terminal status update and the row's removal, each producing an
  `sys_audit_log` **and** an `sys_activity` row: 2 × (1 + N) rows for one file,
  with a `beforeUpdate` snapshot read apiece. Each of those rows was also unusually
  fat, because `updateSession()` writes the merged **full** record, so the `parts`
  JSON blob that grows with every chunk rode along in each diff's `old_value` /
  `new_value`.

  Nothing else changes: the exemption is one name in one list, and ordinary
  business objects are audited exactly as before. In particular `sys_file` stays
  audited — it declares `transient` too, but only to reap tombstones and
  unfinished uploads; its rows are mostly permanent business truth and keep their
  compliance value.

  Operators who tracked upload activity through `sys_activity` should read
  `sys_upload_session` (in-progress state) and `sys_file` (the durable record of
  what was actually stored) instead.

- e18e3da: 审计行写失败改为 `error` 级,并只报一次

  按 AGENTS.md「Degradation log levels」的判据,审计写失败属 **durability / data-consistency** 类而非 functional 类:被审计的那次写入本身成功、数据已落库、接口返回 200,从外面看一切正常,只有记录「谁做的」的 `sys_audit_log` 行没有落地,而且没有任何重试。这正是 #4420 在合规账本上的同一形状,因此原先的 `WARN Audit write failed` 升级为 `error`。

  这条 `error` 同时给出**后果**与**修复方向**:审计轨迹已不完整;`sys_audit_log` 受 ADR-0057 §3.6 生命周期分流,注册了 `telemetry` 数据源时会被路由过去(`os dev` 默认以兄弟 SQLite 文件形式提供一个),所以出现 "no such table" 通常意味着该次写入执行在了与建表处**不同**的数据源连接上;`OS_TELEMETRY_DB=0` 可让所有 lifecycle-classed 对象留在主数据源。

  审计写发生在**每一次**数据变更上,因此该 `error` 全进程**只报一次**(后续失败降为 `debug`,细节仍可通过提高日志级别取回)—— 每次失败都报一遍会训练所有人略过 `error`,而这正是当初让 #4420 的 `warn` 无人阅读的反射。

  写入点提取为具名的 `persistAuditTrailRow`,并登记进 `scripts/check-durability-degradation-log-level.mjs` 的 `DURABILITY_CRITICAL_CALLEES`,由 `pnpm check:durability-log-level` 守住该级别,防止日后被悄悄改回 `warn`。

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
- Updated dependencies [b746aa0]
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
- Updated dependencies [eb3e650]
- Updated dependencies [abeb375]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [795b6e1]
- Updated dependencies [175d789]
- Updated dependencies [55dbbba]
- Updated dependencies [72c3c86]
- Updated dependencies [7f1a635]
- Updated dependencies [e98fb14]
- Updated dependencies [0f2fdcd]
- Updated dependencies [8ffa8b9]
- Updated dependencies [674ac99]
- Updated dependencies [1b9a53b]
- Updated dependencies [502564d]
- Updated dependencies [471839d]
- Updated dependencies [46365ab]
- Updated dependencies [b508244]
- Updated dependencies [594508e]
- Updated dependencies [1c625ca]
- Updated dependencies [71f205d]
- Updated dependencies [414395b]
- Updated dependencies [c5adfe1]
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
- Updated dependencies [f104bab]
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
  - @objectstack/core@17.0.0-rc.4
  - @objectstack/platform-objects@17.0.0-rc.4

## 17.0.0-rc.2

### Major Changes

- be90dea: fix(plugin-audit,rest)!: `sys_comment` derives its access from the record its thread names (#4630)

  Attachments derive their visibility from the parent record; comments derived
  nothing. On the _same_ record, with the _same_ user, the two answered
  differently:

  ```
  user: rep2 (does NOT own and cannot read the opportunity)
  GET  /api/v1/data/crm_opportunity?$filter=["id","=","1A7n…"]      → 200, 0 rows
  GET  /api/v1/data/sys_attachment?$filter=["parent_id","=","1A7n…"] → 200, 0 rows
  GET  /api/v1/data/sys_comment?$filter=["thread_id","=","crm_opportunity:1A7n…"]
                                                                     → 200, 1 row
  POST /api/v1/data/sys_comment {"thread_id":"crm_opportunity:", …}  → 201 Created
  ```

  `sys_comment` is public, has no owner column, and hides its parent inside a
  string (`thread_id` = `{object_name}:{record_id}`), so neither OWD/sharing nor
  RLS ever narrowed it. Because `enable.feeds` is opt-OUT (spec default `true`),
  every object in every app carried that org-wide readable, org-wide writable
  side-channel — a deployment that carefully authored OWD, sharing rules and RLS
  on its records still leaked their discussion.

  `AuditPlugin` now installs the same two-part kit `service-storage` installs for
  `sys_attachment`, keyed off `thread_id`'s parent:

  - **read** — a `find`/`findOne`/`count`/`aggregate` middleware intersects every
    query with the threads whose record the caller can actually read (resolved
    through the caller-scoped engine, so the parent's own OWD/sharing/RLS/CRUD
    decide). `count()` is filtered identically to `find()`, so a list `total`
    cannot leak the hidden rows' existence either.
  - **write** — `beforeInsert` requires READ on the record the thread names;
    `beforeUpdate` / `beforeDelete` require the caller to be the comment's AUTHOR
    or to hold EDIT on that record. `author_id` is server-stamped from the
    session, so a client-supplied value never wins.

  Everything fails CLOSED: a `thread_id` that names no record — the dangling
  `"crm_opportunity:"` above, a free-form thread, a thread on `sys_comment`
  itself — is refused on write and excluded on read, and a filter that cannot be
  computed denies all rather than falling open. Refusals answer **403
  `RECORD_NOT_ACCESSIBLE`** (the standard error catalog, per ADR-0112 — a generic
  permission condition takes a catalogued code rather than a new synonym), with
  `error.object` naming the record's object.

  **Breaking for deployments that depended on the gap.** Reads that used to
  return other people's comments now return fewer rows (or none), and writes that
  used to 201 now 403. Specifically:

  - Listing `sys_comment` without being able to read the parent record → the row
    is gone, not merely unlabelled. Panels that render a thread must be reached by
    a principal who can read the record.
  - Threads whose `thread_id` is not `{object_name}:{record_id}` are no longer
    usable at all: creating one is refused, and existing rows become invisible to
    everyone but system context. Migrate free-form threads to a real record
    reference (or keep them under a system-context surface).
  - Deleting or editing another user's comment now requires EDIT on the record.
    Note also that `sys_comment` delete already needed a permission set carrying
    `allowDelete` — the `member_default` baseline has none (ADR-0090 D5).
  - Posting a comment no longer requires the client to send `author_id` (it is
    stamped); a client that sends someone else's is silently corrected rather than
    believed.

  Orthogonal and unchanged: `enable.feeds` (`FEEDS_DISABLED`) still gates whether
  an object has comments at all, and anonymous callers are still refused with 401
  before any of this runs.

### Minor Changes

- ce5242c: feat(auth,objectql,audit,security,spec): identity-table writes carry the real actor, so `sys_member` history stops saying "system" (#4586)

  better-auth owns every write to the identity tables (`sys_member`, `sys_user`,
  `sys_invitation`, …) and its ObjectQL adapter runs them `isSystem: true` **on
  purpose** — the route already authorized the action under better-auth's own ACL,
  and ADR-0092 D2 refuses user-context writes to those tables outright. The
  consequence was that the human who clicked _make admin_ was known exactly once,
  in the hook layer where the session exists, and then discarded: every
  `trackHistory` transition on `sys_member` recorded `user_id: null` / "system",
  and `sys_user_permission_set.granted_by` was written null by the auto-grant.
  "Who made this person an org admin?" had no answer in the platform's own audit
  log.

  **What changed**

  A request-scoped attribution seam, general rather than a `sys_member` special
  case:

  | Layer                        | Before                             | After                                                                                                                          |
  | :--------------------------- | :--------------------------------- | :----------------------------------------------------------------------------------------------------------------------------- |
  | `ExecutionContext`           | `userId` / `actor` only            | new optional `attributedUserId` — the human CREDITED for a write the system AUTHORIZED                                         |
  | `HookContext`                | `session`, `user`                  | new `provenance.attributedUserId`, split off the context beside `session`                                                      |
  | better-auth ObjectQL adapter | `{ isSystem: true }`               | `{ isSystem: true, attributedUserId }` when a request scope is open                                                            |
  | audit writer                 | `user_id = session.userId ?? null` | falls back to `provenance.attributedUserId` when the session names nobody                                                      |
  | `auto-org-admin-grant`       | `granted_by: null`, no `reason`    | the attributed human in `granted_by`, plus a machine-provenance `reason` naming the writer and the triggering `sys_member` row |

  Outside a request scope nothing changes: writes stay bare `{ isSystem: true }`
  and audit rows keep recording `null`. Absence is still never upgraded into a
  caller, and never written as a sentinel string (ADR-0118 D1/D2).

  **Hard constraint — attribution is not authority**

  `attributedUserId` is read by exactly one consumer, the audit writer, and by no
  security middleware. It never becomes `ExecutionContext.userId`, so it is never
  the subject the engine authorizes as: not RLS `current_user`, not the ownership
  stamp, not permission resolution. A context carrying only `attributedUserId`
  authorizes exactly like an empty context (ANONYMOUS), and a context carrying it
  beside `isSystem: true` authorizes exactly like `isSystem` alone. Re-authorizing
  identity writes as the human would re-adjudicate a decision better-auth already
  made — the second adjudication track ADR-0095 D3 closed. The constraint is
  pinned by tests at three layers: the engine seam
  (`packages/objectql/src/engine.test.ts`), the better-auth adapter
  (`packages/plugins/plugin-auth/src/auth-actor-attribution.test.ts`), and the
  live HTTP route (a plain member still cannot promote themselves).

  **For authors and plugin developers**

  `attributedUserId` is authorable on `ExecutionContext` and readable as
  `ctx.provenance?.attributedUserId` in hooks. Use it to answer _who is
  responsible_; keep using `ctx.session` / `ctx.user` to decide _what is
  permitted_. The two are separate fields precisely so the distinction cannot be
  blurred by accident.

- 04b9776: feat(plugin-audit)!: retire `sys_comment.visibility` and `sys_comment.reply_count` (#4756, ADR-0049)

  Both fields were modelled with **zero** runtime consumers — nothing in this repo,
  in `objectui`, or in `cloud` ever read or maintained either one. ADR-0049
  enforce-or-remove; maintainer decision: remove both. Same disposition, and for
  the same stated reason, as `sys_attachment.share_type` / `sys_attachment.visibility`
  in #2755 ("attachment access is derived from the parent record").

  **REMOVED — `sys_comment.visibility`** (`'public' | 'internal' | 'private'`,
  defaulted `'public'`).

  This one is a **security-looking key with no gate behind it**, which is the
  primary reason it goes rather than stays. No code path consulted it: not
  `enforceFeedsCapability`, not the record-level gates added in #4630, not the
  REST layer, not objectui's discussion panel. A comment an author marked
  `private` was visible to exactly the same people as a `public` one — an app
  author (or an AI authoring metadata) reading the field list would reasonably
  believe otherwise, and get a silent security failure instead of an error. That
  is the Prime Directive #10 trap in its textbook shape.

  There is **no replacement key**: after #4630, who can see a comment is decided
  by the record-level permissions of the record its `thread_id` names — one
  coherent rule. A per-row enum layered on top would be a second source of truth
  for the same question. The enum's only genuinely missing meaning ("hidden from
  external/portal principals") depends on external principals existing at all,
  which waits on ADR-0090 D11's `externalSharingModel`; today there is nobody to
  hide a comment from. This does not foreclose that design — when portals land,
  a visibility key can return **enforce-first**, with a real gate and tests.

  **FROM → TO:** stop sending `visibility` on `sys_comment` writes; to restrict
  who sees a discussion, restrict who can read the record `thread_id` points at.

  **REMOVED — `sys_comment.reply_count`** (`number`, `defaultValue: 0`,
  `readonly: true`).

  Never incremented anywhere, and `readonly` meant an author could not set it by
  hand either, so every row read `0` forever — a UI binding an "N replies" badge
  to it rendered `0` for every thread. Deliberately **not** replaced by an
  `afterInsert`/`afterDelete` roll-up: the predicate/bulk write-hook gaps tracked
  by #4770 / #4778 / #4779 (a hook that returns early without a single-record id
  lets the whole bulk operation through) are exactly where a hook-maintained
  counter drifts — a bulk delete of replies would never decrement it. A counter
  that drifts is worse than no counter, because both the UI and an AI reading the
  record trust it. If a badge needs the number, aggregate `parent_id` children at
  read time; a designed roll-up can be revisited once #4775's family has settled
  bulk-hook semantics.

  **FROM → TO:** replace reads of `reply_count` with a count of `sys_comment` rows
  whose `parent_id` is the comment's id.

  **Stored data.** Existing databases keep both columns as **unmanaged leftovers**
  — no migration, matching #2755. What changes where:

  - **Reads are loud everywhere.** The read-axis gates (#4134 / #4226) resolve
    field names from the object schema, not from the table, so a filter, sort,
    `select` or `expand` naming `visibility` / `reply_count` now answers
    `400 INVALID_FIELD` on every deployment, leftover column or not. A "0 replies"
    badge that silently lied becomes an error that names itself.
  - **Writes are loud on new databases only.** A database provisioned after this
    change has no such column, so the write fails at the driver and is mapped to
    the same `400 INVALID_FIELD` envelope. On a pre-existing database the leftover
    column still accepts a value nothing will ever read — record validation does
    not reject undeclared keys. Dropping the two columns is an optional manual
    cleanup, not a requirement.

### Patch Changes

- Updated dependencies [430dcc2]
- Updated dependencies [e6ac4bd]
- Updated dependencies [80334c7]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [c44dd5e]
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
- Updated dependencies [833b512]
- Updated dependencies [0f9faa2]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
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
  - @objectstack/platform-objects@17.0.0-rc.2
  - @objectstack/core@17.0.0-rc.2

## 17.0.0-rc.1

### Patch Changes

- a946efd: fix(plugin-audit): the localized-summary tests stop charging a cold module load to one test's timeout (#4186)

  `audit-writers.test.ts` resolved `@objectstack/core` and its translation
  bundle with `await import(...)` inside the first localized test's helper, so
  that single test paid the whole cold-start cost — resolution plus vite
  transform of a large barrel — while every later case ran warmed in ~1ms.

  That cost is real work being billed to a per-test timeout budget. The file
  already carried a `{ timeout: 20_000 }` override for exactly this reason (its
  comment measured the cold start at ~5s on a 4-vCPU runner). Under a full-repo
  `pnpm test`, where a dozen packages' vitest workers compete, the cold start
  grew past that bound too and the case failed at 20s — reproducibly in CI-like
  load, never in isolation, which is the worst shape a red test can have: it
  tracks machine load rather than code.

  Both imports are now static. The same work happens during collection, which no
  single test's timeout is charged for, so the previously failing case runs in
  1ms and the timeout override is gone — the default timeout is now an honest
  bound, and a case that exceeds it is a real hang rather than a slow import.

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

- a8dcc37: fix(service-messaging,plugin-audit): the service that writes `sys_notification` is the one that declares it (#4154)

  `MessagingService.emit()` writes `sys_notification` on every call — it is the
  pipeline's single ingress (ADR-0030 L2). But the object was contributed to the
  manifest by **`AuditPlugin`**, parked there with a comment saying it would stay
  "until that [ADR-0030] migration lands". The migration landed; the parking did
  not move.

  That left a real deployment hole, because `AuditPlugin` is an **optional** pair
  in the CLI's plugin table. Install messaging without audit and nothing registers
  the object, so the engine has no schema to issue DDL from and every `notify()`
  fails with `no such table: sys_notification`. AuditPlugin never wrote the row
  itself — it deliberately routes through this service's `emit()` ingress
  (`getMessaging()` in `audit-writers.ts`), and its own exclusion list already
  annotates the object as "messaging-owned (ADR-0030)".

  The contribution now lives with the writer, matching how every other
  service-owned platform object is handled in this repo — `service-job` imports
  `SysJob`/`SysJobRun`, `service-queue` imports `SysJobQueue`, `rest` imports
  `SysImportJob`. Ownership of the _definition_ is unchanged: the object stays in
  `@objectstack/platform-objects` and in `PLATFORM_OBJECTS_BY_PACKAGE`, because
  owning a definition and contributing it to a running kernel are different
  things. It is also added to the service's `provisionSystemTables`, so the table
  is created with the rest of the pipeline it heads rather than lazily on the
  first write.

  Found while migrating `notifications.hono.integration.test.ts` to in-memory
  SQLite in #4065: that suite had to register the object itself to boot, which was
  the deployment bug in miniature. The workaround is deleted in this change — the
  suite now boots messaging alone and passes, which is the proof the product
  declares what it writes.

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
- Updated dependencies [0af50a3]
- Updated dependencies [2e836de]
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
- Updated dependencies [45dc446]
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
- Updated dependencies [be7360c]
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
- Updated dependencies [857a6cf]
- Updated dependencies [65a3a84]
- Updated dependencies [ccd9397]
- Updated dependencies [bca935b]
- Updated dependencies [d92c72d]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [0a2f233]
- Updated dependencies [8621cdd]
- Updated dependencies [6f23667]
- Updated dependencies [5d21a48]
- Updated dependencies [19365b7]
- Updated dependencies [b7ed26d]
- Updated dependencies [68dea0b]
- Updated dependencies [64f8cbe]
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
  - @objectstack/platform-objects@17.0.0-rc.1
  - @objectstack/core@17.0.0-rc.1

## 17.0.0-rc.0

### Minor Changes

- f243727: remove(plugin-audit): drop the kernel's built-in assignment notifications; move the policy to user-space automation (#3403)

  **Breaking (behavioral).** `plugin-audit` no longer emits a `collab.assignment`
  notification when an owner/assignee field changes on a record. Deciding that an
  assignment warrants a bell is a business policy, not a platform default — the
  kernel version guessed "who is the assignee" from field names (`owner_id`,
  `assigned_to`, `assignee_id`, `owner`, `assignee`), which misfired on system
  records like `sys_file` and spammed users with "…assigned to you" noise on file
  uploads (#3402).

  **What was removed:** the `writeAssignmentNotifications` writer, the `OWNER_FIELDS`
  heuristic, and the `messages.assignedToYou` translation key (en / zh-CN / ja-JP /
  es-ES). **Unaffected:** `sys_audit_log` / `sys_activity` capture, and `@mention`
  notifications (`collab.mention`) — those remain platform behavior. The
  `owner_of:` messaging audience and `service-messaging`'s `DEFAULT_OWNER_FIELDS`
  are a separate, caller-requested mechanism and are unchanged.

  **FROM → TO migration.** If you relied on the automatic bell, configure an
  automation flow on the target object (`record-after-update` / `record-after-create`
  trigger + a `notify` node). The `condition` can read the pre-update row via
  `previous`, and `notify`'s `recipients` / `title` / `actionUrl` all interpolate
  record fields. Ready-made example: `showcase_task_assigned_notify` in
  `examples/app-showcase/src/automation/flows/index.ts`:

  ```ts
  { id: 'start', type: 'start', config: {
      objectName: 'your_object',
      triggerType: 'record-after-update',
      condition: 'assignee != previous.assignee',
  } },
  { id: 'notify_assignee', type: 'notify', config: {
      topic: 'task.assigned',
      recipients: ['{record.assignee}'],
      channels: ['inbox'],
      title: 'New assignment: {record.title}',
      actionUrl: '/your_object/{record.id}',
  } },
  ```

  Notes on parity: the flow template renders a single language (the kernel version
  localized the title to the recipient's locale); a flow fires on every real change
  (the `previous` condition already gates that) and, unless you add an actor guard,
  also notifies self-assignments — the kernel version suppressed those.

### Patch Changes

- aff9e56: fix(i18n): translate the platform packages' declared surface, and gate all nine bundles instead of one (#3762)

  Only `platform-objects` was wired into a translation-drift check. The other
  **eight** packages shipped a `scripts/i18n-extract.config.ts` that nothing ever
  ran — and four of them had already drifted out of sync with the schema, exactly
  the rot `pnpm check:i18n` exists to catch, one directory over.

  **Translated.** `plugin-security` (45 strings per locale), `plugin-webhooks`
  (15), `plugin-audit` (8), `plugin-sharing` (7) and `service-storage` (7) are now
  at **zero** untranslated declared strings in zh-CN / ja-JP / es-ES — 246
  translations. Most were newly _visible_ rather than newly missing: #3753 taught
  the coverage detector to walk action `params`, `resultDialog`, `listViews` and
  the rest of the declared surface, and these are what it found.

  Wording was harvested from the repo's own bundles wherever a string was already
  translated somewhere (1382 unambiguous source strings), so `Created At` reads
  `创建时间` here because that is what it reads everywhere else, rather than a
  fresh invention. Protocol tokens are deliberately left identical across locales:
  `GET` / `POST` / `PUT` / `PATCH` / `DELETE`, `ETag`, `ACL`, `URL`.

  **Gated.** `scripts/check-i18n-bundles.mjs` replaces the single-package
  `pnpm check:i18n` and checks all nine. It does not restate each package's
  command — it parses the one already documented in that config's own docstring
  and runs it, so the documented regenerate command and the gate cannot diverge.
  The coverage ratchet grows the same way, from `examples/*` to twelve configs;
  eight of them sit at zero, which makes it the strict gate there.

  **Fixed a real truncation bug it exposed.** `os lint --json` on a large config
  came out of a pipe cut off at exactly 65536 bytes — `console.log(big)` followed
  by `process.exit(1)` tears the process down before an async pipe write drains,
  while an interactive run (stdout is a TTY, written synchronously) looks perfect.
  Every scripted consumer silently got invalid JSON. `emitJson` in
  `packages/cli/src/utils/format.ts` waits for the write to drain and sets
  `process.exitCode` instead; `lint`, `i18n check` and `i18n extract` use it.
  Roughly 30 other CLI commands share the pattern and are not touched here.

  The nine documented regenerate commands also gain `--no-metadata-forms` (added
  in #3768), since the Studio metadata-form baseline belongs to `platform-objects`
  alone, not to a copy in every plugin.

  Not fixed here: `platform-objects`' own 77-per-locale gap is `apps.*` /
  `dashboards.*` navigation and widget labels, which live outside the `objects`
  subtree and cannot be scaffolded while the package extracts with
  `--objects-only`. That needs an emit decision first — tracked in #3762.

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
- Updated dependencies [9f060e5]
- Updated dependencies [bc17d39]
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
- Updated dependencies [524151c]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [d1cabaa]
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
- Updated dependencies [4921a95]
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
- Updated dependencies [5487c20]
- Updated dependencies [aa8b847]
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
- Updated dependencies [9aa5510]
- Updated dependencies [57bab76]
- Updated dependencies [b90086a]
- Updated dependencies [b95577a]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [f24cb83]
- Updated dependencies [5dbbb92]
- Updated dependencies [69f1dfd]
  - @objectstack/spec@17.0.0-rc.0
  - @objectstack/platform-objects@17.0.0-rc.0
  - @objectstack/core@17.0.0-rc.0

## 16.1.0

### Patch Changes

- Updated dependencies [212b66a]
- Updated dependencies [d10c4dc]
- Updated dependencies [9e45b63]
- Updated dependencies [b20201f]
  - @objectstack/platform-objects@16.1.0
  - @objectstack/spec@16.1.0
  - @objectstack/core@16.1.0

## 16.0.0

### Patch Changes

- 2ea08ee: Flow trigger observability — kill the four-layer silence around record-change flows that never fire (2026-07-17 third-party eval).

  A misauthored auto-launched flow (wrong `objectName`, missing `requires: ['automation','triggers']`, failing start condition) produced ZERO output at every layer: the engine's own registration/binding logs land inside the CLI's boot-quiet stdout window (which swallows debug/info/warn — only error/fatal reach stderr), and each "didn't happen" path was itself silent. Fixes:

  - **Startup banner `Flows:` section** (`os serve`/`os dev`/`os start`): flow count, bound-to-trigger count, registered trigger types, draft count — plus loud `⚠` lines for flows declared with no automation engine enabled (`requires` missing), flows whose trigger type has no registered trigger, and bound record-change flows targeting an unknown object (dead binding). Printed after stdout is restored, so it is immune to the boot-quiet window.
  - **Trigger-fired run failures now log at ERROR** (stderr — always visible): the automation engine no longer drops the AutomationResult of a trigger-fired execution; condition-evaluation faults and node failures surface with the flow name. Condition-not-met skips stay at debug (high-frequency, intentional).
  - **`RecordChangeTrigger` probes object existence at bind time** and warns when a flow's `objectName` matches no registered object (exact-name matching), instead of silently arming a hook that can never fire.
  - **`kernel:bootstrapped` binding audit** in the automation plugin: warns per enabled-but-unbound triggered flow with the reason, and reports registered/bound/draft counts (`AutomationEngine.getTriggerBindingAudit()`, extended `getFlowRuntimeStates()` with `status`/`triggerType`/`object`).
  - **`os validate` flow-wiring advisories** (`@objectstack/lint` `validateFlowTriggerReadiness`): warns when a record-triggered flow targets an object the stack does not define, and when an auto-triggered flow's status is `draft` (authored or defaulted — draft flows still fire; declare `active` or `obsolete`).
  - Removed leftover boot-debug writes (`registerApp`/`AppPlugin`/`StandaloneStack`/`AuditPlugin` stderr noise) that previous debugging of this same silence had left behind.

- ee0a499: feat(i18n): localize collaboration notification titles and the storage objects; wire the notifications REST routes

  Three gaps behind one report (a `sys_file "repro.png" assigned to you`
  notification that was English on an all-Chinese workspace, opened an English
  detail page, and never cleared its unread state):

  - **plugin-audit** — the assignment (`collab.assignment`) and @mention
    (`collab.mention`) bell titles were hardcoded English literals built from the
    raw object API name. They now resolve through the i18n service with the same
    key shapes as the activity summaries (framework#3039): new
    `messages.assignedToYou` / `messages.mentionedYou` /
    `messages.mentionedYouAnonymous` templates (en / zh-CN / ja-JP / es-ES), the
    object named by its translated label (`objects.{name}.label` → authored def
    label → API name), and the locale resolved for the **recipient** (they read
    the bell), not the acting user. Every step stays best-effort: no locale / no
    i18n / key miss degrades to the English literal — which now also prefers the
    authored object label over the API name.

  - **service-storage** — `sys_file` / `sys_upload_session` had no translation
    bundle at all, so the file detail page (labels, and the Pending Upload /
    Committed / Deleted status pipeline) rendered English on every locale. The
    service now ships its own ADR-0029 D8 bundle (en / zh-CN / ja-JP / es-ES,
    `src/translations` + `scripts/i18n-extract.config.ts`) and contributes it via
    `i18n.loadTranslations` on `kernel:ready`, matching service-messaging.
    (`sys_attachment` stays in platform-objects' bundles pending the
    storage-domain decomposition.)

  - **runtime** — the in-app notifications REST surface (`GET
/api/v1/notifications`, `POST /api/v1/notifications/read`, `POST
/api/v1/notifications/read/all`; ADR-0030) had its `handleNotification`
    dispatch branch and discovery entry, but no `server.<verb>()` mount in
    `dispatcher-plugin`, so only the cloud hosts' hono catch-all reached it — the
    standalone / `os dev` server 404'd every request. That left mark-read with no
    working endpoint (the console's direct `sys_notification_receipt` write is
    rejected by ADR-0103's engine-owned gate), so unread notifications could never
    clear. The three routes are now mounted explicitly, guarded by the
    route-registration regression test.

- Updated dependencies [f972574]
- Updated dependencies [6289ec3]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [8efa395]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [e057f42]
- Updated dependencies [a3823b2]
- Updated dependencies [bc65105]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [bfa3c3f]
- Updated dependencies [5e3301d]
- Updated dependencies [dd9f223]
- Updated dependencies [46e876c]
- Updated dependencies [5f05de2]
- Updated dependencies [021ba4c]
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
- Updated dependencies [290e2f0]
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
  - @objectstack/platform-objects@16.0.0
  - @objectstack/core@16.0.0

## 16.0.0-rc.1

### Patch Changes

- ee0a499: feat(i18n): localize collaboration notification titles and the storage objects; wire the notifications REST routes

  Three gaps behind one report (a `sys_file "repro.png" assigned to you`
  notification that was English on an all-Chinese workspace, opened an English
  detail page, and never cleared its unread state):

  - **plugin-audit** — the assignment (`collab.assignment`) and @mention
    (`collab.mention`) bell titles were hardcoded English literals built from the
    raw object API name. They now resolve through the i18n service with the same
    key shapes as the activity summaries (framework#3039): new
    `messages.assignedToYou` / `messages.mentionedYou` /
    `messages.mentionedYouAnonymous` templates (en / zh-CN / ja-JP / es-ES), the
    object named by its translated label (`objects.{name}.label` → authored def
    label → API name), and the locale resolved for the **recipient** (they read
    the bell), not the acting user. Every step stays best-effort: no locale / no
    i18n / key miss degrades to the English literal — which now also prefers the
    authored object label over the API name.

  - **service-storage** — `sys_file` / `sys_upload_session` had no translation
    bundle at all, so the file detail page (labels, and the Pending Upload /
    Committed / Deleted status pipeline) rendered English on every locale. The
    service now ships its own ADR-0029 D8 bundle (en / zh-CN / ja-JP / es-ES,
    `src/translations` + `scripts/i18n-extract.config.ts`) and contributes it via
    `i18n.loadTranslations` on `kernel:ready`, matching service-messaging.
    (`sys_attachment` stays in platform-objects' bundles pending the
    storage-domain decomposition.)

  - **runtime** — the in-app notifications REST surface (`GET
/api/v1/notifications`, `POST /api/v1/notifications/read`, `POST
/api/v1/notifications/read/all`; ADR-0030) had its `handleNotification`
    dispatch branch and discovery entry, but no `server.<verb>()` mount in
    `dispatcher-plugin`, so only the cloud hosts' hono catch-all reached it — the
    standalone / `os dev` server 404'd every request. That left mark-read with no
    working endpoint (the console's direct `sys_notification_receipt` write is
    rejected by ADR-0103's engine-owned gate), so unread notifications could never
    clear. The three routes are now mounted explicitly, guarded by the
    route-registration regression test.

- Updated dependencies [6289ec3]
- Updated dependencies [8efa395]
- Updated dependencies [bfa3c3f]
- Updated dependencies [62a2117]
- Updated dependencies [06ff734]
  - @objectstack/spec@16.0.0-rc.1
  - @objectstack/platform-objects@16.0.0-rc.1
  - @objectstack/core@16.0.0-rc.1

## 16.0.0-rc.0

### Patch Changes

- 2ea08ee: Flow trigger observability — kill the four-layer silence around record-change flows that never fire (2026-07-17 third-party eval).

  A misauthored auto-launched flow (wrong `objectName`, missing `requires: ['automation','triggers']`, failing start condition) produced ZERO output at every layer: the engine's own registration/binding logs land inside the CLI's boot-quiet stdout window (which swallows debug/info/warn — only error/fatal reach stderr), and each "didn't happen" path was itself silent. Fixes:

  - **Startup banner `Flows:` section** (`os serve`/`os dev`/`os start`): flow count, bound-to-trigger count, registered trigger types, draft count — plus loud `⚠` lines for flows declared with no automation engine enabled (`requires` missing), flows whose trigger type has no registered trigger, and bound record-change flows targeting an unknown object (dead binding). Printed after stdout is restored, so it is immune to the boot-quiet window.
  - **Trigger-fired run failures now log at ERROR** (stderr — always visible): the automation engine no longer drops the AutomationResult of a trigger-fired execution; condition-evaluation faults and node failures surface with the flow name. Condition-not-met skips stay at debug (high-frequency, intentional).
  - **`RecordChangeTrigger` probes object existence at bind time** and warns when a flow's `objectName` matches no registered object (exact-name matching), instead of silently arming a hook that can never fire.
  - **`kernel:bootstrapped` binding audit** in the automation plugin: warns per enabled-but-unbound triggered flow with the reason, and reports registered/bound/draft counts (`AutomationEngine.getTriggerBindingAudit()`, extended `getFlowRuntimeStates()` with `status`/`triggerType`/`object`).
  - **`os validate` flow-wiring advisories** (`@objectstack/lint` `validateFlowTriggerReadiness`): warns when a record-triggered flow targets an object the stack does not define, and when an auto-triggered flow's status is `draft` (authored or defaulted — draft flows still fire; declare `active` or `obsolete`).
  - Removed leftover boot-debug writes (`registerApp`/`AppPlugin`/`StandaloneStack`/`AuditPlugin` stderr noise) that previous debugging of this same silence had left behind.

- Updated dependencies [f972574]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [e057f42]
- Updated dependencies [a3823b2]
- Updated dependencies [bc65105]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [5e3301d]
- Updated dependencies [dd9f223]
- Updated dependencies [46e876c]
- Updated dependencies [5f05de2]
- Updated dependencies [021ba4c]
- Updated dependencies [158aa14]
- Updated dependencies [d2723e2]
- Updated dependencies [fefcd54]
- Updated dependencies [beaf2de]
- Updated dependencies [369eb6e]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [290e2f0]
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
  - @objectstack/platform-objects@16.0.0-rc.0
  - @objectstack/core@16.0.0-rc.0

## 15.1.1

### Patch Changes

- @objectstack/spec@15.1.1
- @objectstack/core@15.1.1
- @objectstack/platform-objects@15.1.1

## 15.1.0

### Patch Changes

- f531a26: ADR-0085 #2548 follow-ups surfaced by the real-backend browser pass:

  - **lint**: new `field-group-shadowed` warning in `validate-semantic-roles` — a
    declared fieldGroup whose every visible member is hoisted into the detail
    highlight strip (or is the record title) renders on forms but silently never
    on detail pages (detail bodies hide the first 4 highlightFields). Warning
    tier, same as the other semantic-role rules.
  - **plugin-audit**: feed/audit summaries ("Created … / Deleted … / Updated …")
    now name the object by its display label ("Semantic Zoo") instead of its API
    name ("showcase_semantic_zoo") — these strings render verbatim in the record
    Discussion feed and Setup dashboards. Falls back to the API name when the
    object definition isn't resolvable. Existing stored rows are unchanged.

- f531a26: Localize activity summaries to the workspace default locale (#3039). Activity
  writers previously hardcoded English verbs and the object API name
  (`Created person_qualification "OC-00001"`). The writer now resolves the
  ADR-0053 `localization.locale` setting per write (memoized per tenant/user
  scope), renders the verb through new `messages.activityCreated/Updated/Deleted`
  i18n templates (en, zh-CN, ja-JP, es-ES shipped), and names the object by its
  localized label (`objects.{name}.label`) with fallback to the authored def
  label, then the API name. Missing i18n/settings services or bundle keys
  degrade to the previous English summaries.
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
- Updated dependencies [4109153]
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
  - @objectstack/spec@15.1.0
  - @objectstack/platform-objects@15.1.0
  - @objectstack/core@15.1.0

## 15.0.0

### Patch Changes

- Updated dependencies [02a014b]
- Updated dependencies [28b7c28]
- Updated dependencies [13749ec]
- Updated dependencies [e62c233]
- Updated dependencies [ed61c9b]
- Updated dependencies [31d04d4]
  - @objectstack/platform-objects@15.0.0
  - @objectstack/spec@15.0.0
  - @objectstack/core@15.0.0

## 14.8.0

### Patch Changes

- Updated dependencies [16b4bf6]
- Updated dependencies [16b4bf6]
- Updated dependencies [10e8983]
- Updated dependencies [607aaf4]
- Updated dependencies [bb71321]
  - @objectstack/spec@14.8.0
  - @objectstack/platform-objects@14.8.0
  - @objectstack/core@14.8.0

## 14.7.0

### Patch Changes

- Updated dependencies [d6a72eb]
  - @objectstack/spec@14.7.0
  - @objectstack/core@14.7.0
  - @objectstack/platform-objects@14.7.0

## 14.6.0

### Patch Changes

- Updated dependencies [609cb13]
- Updated dependencies [ce6d151]
  - @objectstack/spec@14.6.0
  - @objectstack/platform-objects@14.6.0
  - @objectstack/core@14.6.0

## 14.5.0

### Patch Changes

- Updated dependencies [526805e]
- Updated dependencies [d79ca07]
- Updated dependencies [33ebd34]
- Updated dependencies [c044f08]
- Updated dependencies [01274eb]
- Updated dependencies [8f23746]
- Updated dependencies [b97af7e]
- Updated dependencies [6da03ee]
  - @objectstack/spec@14.5.0
  - @objectstack/platform-objects@14.5.0
  - @objectstack/core@14.5.0

## 14.4.0

### Minor Changes

- 7953832: ADR-0057 data lifecycle P1–P4 (#2786): platform-generated data is now bounded by construction.

  - **P1 — contract**: new `lifecycle` object property (`class: record | audit | telemetry | transient | event` + `retention` / `ttl` / `storage(rotation)` / `archive` / `reclaim`), enforced by the platform-owned **LifecycleService** registered by `ObjectQLPlugin` (default-on; disable via `OS_LIFECYCLE_DISABLED=1` or plugin `lifecycle.enabled=false`). The Reaper batch-deletes rows past `retention.maxAge` / `ttl` under a system context and reclaims space (`SqlDriver.reclaimSpace()` → SQLite `PRAGMA incremental_vacuum`). Non-`record` classes must declare a bounding policy (parse-time invariant + spec-liveness gate + dogfood storage-growth gate).
  - **P2 — rotation**: `storage: { strategy: 'rotation', shards, unit }` physically time-shards the table on SQLite — writes land in the current shard, reads go through a UNION-ALL view under the base name, expiry is an O(1) `DROP` of shards past the window. A legacy table is adopted as the first shard on upgrade. Other dialects fall back to an equivalent age-based reap.
  - **P3 — separation + Archiver**: registering a datasource named `telemetry` routes telemetry/event/audit objects to it (opt-in by existence; `transient` deliberately stays on the primary). Audit objects with `archive` declared get retain → archive → delete once the archive datasource exists; without it rows are retained, never dropped unarchived.
  - **P4 — governance**: new `lifecycle` settings namespace — runtime enable switch, per-object retention overrides (tenant-scoped: regulated tenants set years, dev sets days), per-object/per-class row quotas and growth alerts (observe-and-alert only).

  **Behavior change**: 11 platform objects now carry lifecycle declarations and their telemetry is bounded by default — `sys_activity` 14d (rotated), `sys_audit_log` 90d hot → archive (retained forever until an `archive` datasource is registered), `sys_metadata_audit` 365d → archive, `sys_job_run` / `sys_automation_run` / `sys_http_delivery` 30d, notification pipeline (`sys_notification`, delivery, receipt, inbox) 90d, `sys_device_code` expires_at + 1d. Extend windows per environment/tenant via the `lifecycle.retention_overrides` setting.

### Patch Changes

- Updated dependencies [7953832]
- Updated dependencies [82e745e]
- Updated dependencies [f3035bd]
- Updated dependencies [82c0d94]
- Updated dependencies [7449476]
  - @objectstack/spec@14.4.0
  - @objectstack/platform-objects@14.4.0
  - @objectstack/core@14.4.0

## 14.3.0

### Patch Changes

- Updated dependencies [2a71f48]
- Updated dependencies [02f6af4]
- Updated dependencies [c1064f1]
  - @objectstack/platform-objects@14.3.0
  - @objectstack/spec@14.3.0
  - @objectstack/core@14.3.0

## 14.2.0

### Patch Changes

- Updated dependencies [ac8f029]
- Updated dependencies [4ab9958]
  - @objectstack/spec@14.2.0
  - @objectstack/platform-objects@14.2.0
  - @objectstack/core@14.2.0

## 14.1.0

### Patch Changes

- Updated dependencies [5a8465f]
- Updated dependencies [7f8620b]
- Updated dependencies [82ba3a6]
  - @objectstack/spec@14.1.0
  - @objectstack/core@14.1.0
  - @objectstack/platform-objects@14.1.0

## 14.0.0

### Minor Changes

- e2fa074: feat(data): make object `enable.feeds`/`enable.activities` real opt-out gates; define the `enable.trackHistory` contract (#2707)

  `ObjectSchema.enable.{files,trackHistory,activities,feeds}` were parsed but
  (mostly) unconsumed — an author setting them got nothing, silently. Per the
  enforce-or-remove doctrine, each flag now has a defined enforcement contract:

  - `enable.activities` — opt-OUT writer gate. Spec default flips
    `false → true`; plugin-audit keeps mirroring CRUD into the `sys_activity`
    timeline unless the object declares an explicit `activities: false`
    (behavior-preserving for every existing stack; the off-switch is the
    per-object lever for activity-row growth, ADR-0057). The compliance
    `sys_audit_log` row is NOT gated.
  - `enable.feeds` — opt-OUT with server-side enforcement. Spec default flips
    `false → true`; an explicit `feeds: false` now rejects `sys_comment`
    creation targeting that object at the engine hook seam
    (403 `FEEDS_DISABLED`, fail-closed like `CLONE_DISABLED`).
  - `enable.trackHistory` — was misclassified `dead` in the liveness ledger:
    the console has gated the record History tab on it since 2026-05.
    Reclassified live with the two-grain contract documented (object flag =
    History-tab master switch; per-field `trackHistory` = diff selector; audit
    _capture_ stays unconditional as a compliance ledger).
  - `enable.files` — stays dead + authorWarn (reserved for the future generic
    Attachments panel; use `Field.file`/`Field.image` meanwhile). Its
    `describe()` now says so instead of advertising a capability that
    doesn't exist.

  The default flips can't be avoided: with `default(false)`, compiled output
  materializes `false` for every object with an `enable` block, making
  "author explicitly opted out" indistinguishable from "schema default" — so
  opt-out semantics require the default to be `true` (same posture as
  `trash`/`mru`/`clone`). Liveness ledger + reference docs regenerated;
  compile-time authorWarn now fires only for `enable.files`.

- 23c8668: feat(data): `enable.files` goes live — opt-in gate for the generic Attachments surface (#2727)

  The last dead ObjectCapabilities flag gets its enforcement contract.
  `enable.files` is opt-IN (spec default stays `false`): the generic record
  Attachments panel is a new surface, not an existing behavior.

  - plugin-audit registers a `sys_attachment` beforeInsert hook: attachment
    join rows may only target objects that explicitly declare
    `enable: { files: true }` — anything else (absent block, absent flag,
    explicit false, unknown object) rejects fail-closed with
    403 `FILES_DISABLED` (CLONE_DISABLED / FEEDS_DISABLED pattern).
  - `mapDataError` maps `FILES_DISABLED` → 403 with the gated target object
    (generic data routes bypass `sendError`'s `.status` passthrough — the
    #2707 lesson, applied at introduction time).
  - `Field.file` / `Field.image` are deliberately independent: they store
    the file URL in the record's own column and never create
    `sys_attachment` rows, so field-level attachments work regardless of
    this flag.
  - Liveness ledger: `enable.files` dead→live, authorWarn dropped —
    ObjectCapabilities is now 100% live. The compile-time
    liveness-dead-property warning no longer fires for it; `describe()` and
    the reference docs state the real contract.

  Companion objectui PR ships `RecordAttachmentsPanel` (upload/list/
  download/delete over the presigned three-step storage flow), rendered on
  record pages when the flag is true.

### Patch Changes

- Updated dependencies [0a8e685]
- Updated dependencies [afa8115]
- Updated dependencies [80f12ca]
- Updated dependencies [332b711]
- Updated dependencies [e2fa074]
- Updated dependencies [23c8668]
- Updated dependencies [29f017d]
- Updated dependencies [216fa9a]
- Updated dependencies [6c22b12]
- Updated dependencies [d0531c4]
- Updated dependencies [cff5aac]
  - @objectstack/spec@14.0.0
  - @objectstack/platform-objects@14.0.0
  - @objectstack/core@14.0.0

## 13.0.0

### Patch Changes

- Updated dependencies [6d83431]
- Updated dependencies [01917c2]
- Updated dependencies [b271691]
- Updated dependencies [a5a1e41]
- Updated dependencies [466adf6]
- Updated dependencies [5be00c3]
- Updated dependencies [466adf6]
- Updated dependencies [2bee609]
- Updated dependencies [9fa84f9]
- Updated dependencies [fc7e7f7]
  - @objectstack/spec@13.0.0
  - @objectstack/core@13.0.0
  - @objectstack/platform-objects@13.0.0

## 12.6.0

### Patch Changes

- Updated dependencies [6cebf22]
- Updated dependencies [21420d9]
  - @objectstack/spec@12.6.0
  - @objectstack/core@12.6.0
  - @objectstack/platform-objects@12.6.0

## 12.5.0

### Patch Changes

- Updated dependencies [8b3d363]
  - @objectstack/spec@12.5.0
  - @objectstack/core@12.5.0
  - @objectstack/platform-objects@12.5.0

## 12.4.0

### Patch Changes

- Updated dependencies [60dc3ba]
  - @objectstack/spec@12.4.0
  - @objectstack/core@12.4.0
  - @objectstack/platform-objects@12.4.0

## 12.3.0

### Patch Changes

- Updated dependencies [e7eceec]
  - @objectstack/spec@12.3.0
  - @objectstack/core@12.3.0
  - @objectstack/platform-objects@12.3.0

## 12.2.0

### Patch Changes

- Updated dependencies [fce8ff4]
- Updated dependencies [3962023]
- Updated dependencies [2bb193d]
- Updated dependencies [0426d27]
- Updated dependencies [da807f7]
- Updated dependencies [4f5b791]
  - @objectstack/spec@12.2.0
  - @objectstack/core@12.2.0
  - @objectstack/platform-objects@12.2.0

## 12.1.0

### Patch Changes

- Updated dependencies [93e6d02]
  - @objectstack/spec@12.1.0
  - @objectstack/core@12.1.0
  - @objectstack/platform-objects@12.1.0

## 12.0.0

### Patch Changes

- Updated dependencies [a8df396]
- Updated dependencies [e695fe0]
- Updated dependencies [07f055c]
- Updated dependencies [7c09621]
- Updated dependencies [7709db4]
- Updated dependencies [2082109]
- Updated dependencies [7c09621]
- Updated dependencies [9860de4]
- Updated dependencies [069c205]
  - @objectstack/spec@12.0.0
  - @objectstack/platform-objects@12.0.0
  - @objectstack/core@12.0.0

## 11.10.0

### Patch Changes

- 6a9397e: Retire the deprecated `compactLayout` alias for `highlightFields` (framework#2536, closes the ADR-0085 deprecation window).

  - `ObjectSchema` no longer declares `compactLayout`: `create()` rejects it like any unknown key; lenient `parse()` strips it (no silent aliasing).
  - The parse-time alias AND the `highlightFields → compactLayout` back-fill transition mirror are removed from `normalizeSemanticRoleAliases`. Served metadata now carries the canonical key only.
  - All remaining first-party authors (27 system objects across plugin-audit / approvals / security / sharing / webhooks / service-storage / automation / messaging / realtime — missed by the #2521 sweep, caught by the type gate) renamed to `highlightFields`.
  - The downstream smoke pin moves to hotcrm v1.2.2 (hotcrm#424: same rename + deps ^11.7.0).
  - Consumers were switched in objectui#2168 and shipped via the console pin bump (#2526); this closes the window scheduled there. The dogfood mirror assertion (#2528) flips to `compactLayout: undefined` in this same change, per the plan it carried.

  Version note: minor, not major — the key was deprecated-with-alias for a full release window, all first-party consumers/authors are migrated, and the spec api-surface gate reports no export changes (same documented-exception path as the ADR-0085 removals in 11.7.0). External metadata still authoring `compactLayout` will now fail `create()` loudly with the standard unknown-key error naming the key.

- Updated dependencies [6a9397e]
- Updated dependencies [c0efe5d]
  - @objectstack/spec@11.10.0
  - @objectstack/core@11.10.0
  - @objectstack/platform-objects@11.10.0

## 11.9.0

### Patch Changes

- Updated dependencies [d3595d9]
  - @objectstack/spec@11.9.0
  - @objectstack/core@11.9.0
  - @objectstack/platform-objects@11.9.0

## 11.8.0

### Patch Changes

- Updated dependencies [53d491a]
- Updated dependencies [b84726b]
  - @objectstack/platform-objects@11.8.0
  - @objectstack/spec@11.8.0
  - @objectstack/core@11.8.0

## 11.7.0

### Patch Changes

- Updated dependencies [5178906]
  - @objectstack/spec@11.7.0
  - @objectstack/platform-objects@11.7.0
  - @objectstack/core@11.7.0

## 11.6.0

### Patch Changes

- @objectstack/spec@11.6.0
- @objectstack/core@11.6.0
- @objectstack/platform-objects@11.6.0

## 11.5.0

### Patch Changes

- Updated dependencies [6ee4f04]
- Updated dependencies [c1e3a65]
  - @objectstack/spec@11.5.0
  - @objectstack/core@11.5.0
  - @objectstack/platform-objects@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [5821c51]
- Updated dependencies [a0fce3f]
  - @objectstack/spec@11.4.0
  - @objectstack/core@11.4.0
  - @objectstack/platform-objects@11.4.0

## 11.3.0

### Patch Changes

- Updated dependencies [58e8e31]
- Updated dependencies [b4a5df0]
  - @objectstack/spec@11.3.0
  - @objectstack/core@11.3.0
  - @objectstack/platform-objects@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [d0f4b13]
- Updated dependencies [302bdab]
  - @objectstack/spec@11.2.0
  - @objectstack/core@11.2.0
  - @objectstack/platform-objects@11.2.0

## 11.1.0

### Patch Changes

- Updated dependencies [cbc8c02]
- Updated dependencies [07c2773]
- Updated dependencies [d7a88df]
- Updated dependencies [4f8f108]
- Updated dependencies [ce0b4f6]
- Updated dependencies [90bce88]
- Updated dependencies [3209ec6]
- Updated dependencies [e011d42]
- Updated dependencies [6e5bdd5]
- Updated dependencies [9ccfcd6]
- Updated dependencies [ecf193f]
- Updated dependencies [51bec81]
- Updated dependencies [3e593a7]
- Updated dependencies [63d5403]
  - @objectstack/platform-objects@11.1.0
  - @objectstack/core@11.1.0
  - @objectstack/spec@11.1.0

## 11.0.0

### Patch Changes

- Updated dependencies [9b5bf3d]
- Updated dependencies [cb5b393]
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
- Updated dependencies [5737261]
- Updated dependencies [a619a3a]
- Updated dependencies [f44c1bd]
- Updated dependencies [8801c02]
- Updated dependencies [3d04e06]
- Updated dependencies [4a84c98]
- Updated dependencies [c715d25]
- Updated dependencies [aa33b02]
- Updated dependencies [d980f0d]
- Updated dependencies [a658523]
- Updated dependencies [82ff91c]
- Updated dependencies [638f472]
  - @objectstack/platform-objects@11.0.0
  - @objectstack/spec@11.0.0
  - @objectstack/core@11.0.0

## 10.3.0

### Patch Changes

- @objectstack/spec@10.3.0
- @objectstack/core@10.3.0
- @objectstack/platform-objects@10.3.0

## 10.2.0

### Patch Changes

- Updated dependencies [b496498]
  - @objectstack/spec@10.2.0
  - @objectstack/core@10.2.0
  - @objectstack/platform-objects@10.2.0

## 10.1.0

### Patch Changes

- Updated dependencies [49da36e]
- Updated dependencies [ac79f16]
  - @objectstack/spec@10.1.0
  - @objectstack/core@10.1.0
  - @objectstack/platform-objects@10.1.0

## 10.0.0

### Patch Changes

- Updated dependencies [d7ff626]
- Updated dependencies [2a1b16b]
- Updated dependencies [2256e93]
- Updated dependencies [7108ff3]
- Updated dependencies [30c0313]
- Updated dependencies [e16f2a8]
- Updated dependencies [e411a82]
- Updated dependencies [ae271d0]
- Updated dependencies [61ed5c7]
- Updated dependencies [a581385]
- Updated dependencies [d5f6d29]
- Updated dependencies [220ce5b]
- Updated dependencies [3efe334]
- Updated dependencies [0df063e]
- Updated dependencies [ce13bb8]
- Updated dependencies [feead7e]
- Updated dependencies [6ca20b3]
- Updated dependencies [5f875fe]
- Updated dependencies [b469950]
- Updated dependencies [47d978a]
  - @objectstack/spec@10.0.0
  - @objectstack/platform-objects@10.0.0
  - @objectstack/core@10.0.0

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
  - @objectstack/core@9.11.0
  - @objectstack/platform-objects@9.11.0

## 9.10.0

### Patch Changes

- Updated dependencies [db02bd5]
- Updated dependencies [641675d]
- Updated dependencies [94e9040]
- Updated dependencies [4331adb]
- Updated dependencies [1f88fd9]
- Updated dependencies [1f88fd9]
  - @objectstack/spec@9.10.0
  - @objectstack/platform-objects@9.10.0
  - @objectstack/core@9.10.0

## 9.9.1

### Patch Changes

- @objectstack/spec@9.9.1
- @objectstack/core@9.9.1
- @objectstack/platform-objects@9.9.1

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
  - @objectstack/core@9.9.0
  - @objectstack/platform-objects@9.9.0

## 9.8.0

### Patch Changes

- Updated dependencies [97c55b3]
- Updated dependencies [1b1f490]
  - @objectstack/spec@9.8.0
  - @objectstack/core@9.8.0
  - @objectstack/platform-objects@9.8.0

## 9.7.0

### Patch Changes

- @objectstack/spec@9.7.0
- @objectstack/core@9.7.0
- @objectstack/platform-objects@9.7.0

## 9.6.0

### Patch Changes

- Updated dependencies [d1e930a]
- Updated dependencies [71578f2]
- Updated dependencies [5e3a301]
- Updated dependencies [5db2742]
  - @objectstack/spec@9.6.0
  - @objectstack/core@9.6.0
  - @objectstack/platform-objects@9.6.0

## 9.5.1

### Patch Changes

- Updated dependencies [ee72aae]
  - @objectstack/spec@9.5.1
  - @objectstack/core@9.5.1
  - @objectstack/platform-objects@9.5.1

## 9.5.0

### Patch Changes

- Updated dependencies [d08551c]
- Updated dependencies [5be7102]
- Updated dependencies [707aeed]
- Updated dependencies [7a103d4]
- Updated dependencies [4b01250]
  - @objectstack/spec@9.5.0
  - @objectstack/platform-objects@9.5.0
  - @objectstack/core@9.5.0

## 9.4.0

### Patch Changes

- Updated dependencies [060467a]
- Updated dependencies [0856476]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
  - @objectstack/spec@9.4.0
  - @objectstack/core@9.4.0
  - @objectstack/platform-objects@9.4.0

## 9.3.0

### Patch Changes

- Updated dependencies [1ada658]
- Updated dependencies [3219191]
- Updated dependencies [290f631]
- Updated dependencies [50b7b47]
- Updated dependencies [f15d6f6]
- Updated dependencies [f8684ea]
- Updated dependencies [c802327]
- Updated dependencies [b4765be]
  - @objectstack/spec@9.3.0
  - @objectstack/platform-objects@9.3.0
  - @objectstack/core@9.3.0

## 9.2.0

### Patch Changes

- Updated dependencies [2f57b75]
- Updated dependencies [2f57b75]
  - @objectstack/spec@9.2.0
  - @objectstack/core@9.2.0
  - @objectstack/platform-objects@9.2.0

## 9.1.0

### Patch Changes

- Updated dependencies [b9062c9]
  - @objectstack/spec@9.1.0
  - @objectstack/core@9.1.0
  - @objectstack/platform-objects@9.1.0

## 9.0.1

### Patch Changes

- Updated dependencies [1817845]
  - @objectstack/spec@9.0.1
  - @objectstack/core@9.0.1
  - @objectstack/platform-objects@9.0.1

## 9.0.0

### Patch Changes

- Updated dependencies [4c3f693]
- Updated dependencies [0bf39f1]
- Updated dependencies [f533f42]
- Updated dependencies [1c83ee8]
  - @objectstack/spec@9.0.0
  - @objectstack/core@9.0.0
  - @objectstack/platform-objects@9.0.0

## 8.0.1

### Patch Changes

- @objectstack/spec@8.0.1
- @objectstack/core@8.0.1
- @objectstack/platform-objects@8.0.1

## 8.0.0

### Patch Changes

- Updated dependencies [a46c017]
- Updated dependencies [b990b89]
- Updated dependencies [99111ec]
- Updated dependencies [d5a8161]
- Updated dependencies [5cf1f1b]
- Updated dependencies [9ef89d4]
- Updated dependencies [3306d2f]
- Updated dependencies [c262301]
- Updated dependencies [bc44195]
- Updated dependencies [9e2e229]
  - @objectstack/spec@8.0.0
  - @objectstack/core@8.0.0
  - @objectstack/platform-objects@8.0.0

## 7.9.0

### Patch Changes

- @objectstack/spec@7.9.0
- @objectstack/core@7.9.0
- @objectstack/platform-objects@7.9.0

## 7.8.0

### Patch Changes

- Updated dependencies [06f2bbb]
- Updated dependencies [36719db]
- Updated dependencies [424ab26]
  - @objectstack/spec@7.8.0
  - @objectstack/core@7.8.0
  - @objectstack/platform-objects@7.8.0

## 7.7.0

### Patch Changes

- Updated dependencies [b391955]
- Updated dependencies [f06b64e]
- Updated dependencies [023bf93]
- Updated dependencies [764c747]
  - @objectstack/spec@7.7.0
  - @objectstack/platform-objects@7.7.0
  - @objectstack/core@7.7.0

## 7.6.0

### Patch Changes

- Updated dependencies [955d4c8]
- Updated dependencies [c4a4cbd]
- Updated dependencies [b046ec2]
- Updated dependencies [2170ad9]
- Updated dependencies [02d6359]
- Updated dependencies [7648242]
- Updated dependencies [8fa1e7f]
- Updated dependencies [7ae6abc]
- Updated dependencies [55866f5]
- Updated dependencies [60f9c45]
  - @objectstack/spec@7.6.0
  - @objectstack/platform-objects@7.6.0
  - @objectstack/core@7.6.0

## 7.5.0

### Patch Changes

- @objectstack/spec@7.5.0
- @objectstack/core@7.5.0
- @objectstack/platform-objects@7.5.0

## 7.4.1

### Patch Changes

- @objectstack/spec@7.4.1
- @objectstack/core@7.4.1
- @objectstack/platform-objects@7.4.1

## 7.4.0

### Minor Changes

- 13632b1: ADR-0030 P0 (framework) — converge notifications onto a single ingress and the
  layered model. Every producer now publishes through
  `NotificationService.emit(EmitInput)`; the in-app inbox is a materialization of
  delivery, not a row producers write.

  **Single ingress (`@objectstack/service-messaging`) — breaking**

  - `MessagingService.emit` takes the new `EmitInput` contract (`topic` /
    `audience` / `payload` / `severity` / `dedupKey` / `source` / `actorId` /
    `organizationId` / `channels`) instead of the flat `Notification` shape. It
    writes the L2 `sys_notification` event (idempotent on `dedupKey`), resolves the
    audience, then fans out; it returns `{ notificationId, deduped, deliveries,
delivered, failed }`.
  - New `sys_notification_receipt` object — the read-state spine
    (`delivered|read|clicked|dismissed`), keyed `(notification_id, user_id,
channel)`. The inbox channel writes a `delivered` receipt on materialization.
  - `sys_inbox_message`: adds `notification_id` / `delivery_id`, **drops `read`**
    (read-state moved to the receipt), adds the user `mine` list view.

  **Event re-model (`@objectstack/platform-objects`) — breaking**

  - `sys_notification` is re-modeled from a per-user inbox into the L2 **event**
    (`topic`, `payload`, `severity`, `dedup_key`, `source_*`, `actor_id`). Removes
    `recipient_id` / `is_read` / `read_at` / `type` / `title` / `body` / `url` /
    `actor_name` and the inbox actions/views. App-nav: the account inbox points at
    `sys_inbox_message`; Setup shows the notification event log.

  **Producers routed through `emit()`**

  - `@objectstack/service-automation`: the `notify` node maps its config to
    `EmitInput`.
  - `@objectstack/plugin-audit`: collaboration `@mention` → `collab.mention` and
    assignment → `collab.assignment` (both with a `dedupKey`); no more direct
    `sys_notification` writes. Collaboration notifications now require
    `MessagingServicePlugin` (they degrade to a warn otherwise).

  **Migration (`@objectstack/metadata`)**

  - Idempotent `migrateSysNotificationToEvent` splits legacy `sys_notification`
    inbox rows into `sys_inbox_message` + receipts and rewrites the event row.

  **Startup (`@objectstack/cli`, `@objectstack/runtime`)**

  - `messaging` is now a foundational capability. On `objectstack serve` it is
    added to `ALWAYS_ON_CAPABILITIES` (every non-`minimal` preset starts it); on
    cloud per-project kernels the capability loader expands `requires` to add
    `messaging` whenever `audit` is present. This keeps collaboration `@mention` /
    assignment notifications (which now flow through the pipeline) working out of
    the box on both paths. `--preset minimal` opts out.

  The Console bell repoint (objectui) and phases P1–P3 are tracked in
  `docs/handoff/adr-0030-notification-convergence.md`.

### Patch Changes

- Updated dependencies [23c7107]
- Updated dependencies [c72daad]
- Updated dependencies [4404572]
- Updated dependencies [eea3f1b]
- Updated dependencies [e478e0c]
- Updated dependencies [4cc2ced]
- Updated dependencies [13632b1]
- Updated dependencies [f115182]
- Updated dependencies [2faf9f2]
- Updated dependencies [2faf9f2]
- Updated dependencies [2faf9f2]
- Updated dependencies [58b450b]
- Updated dependencies [82eb6cf]
- Updated dependencies [c381977]
- Updated dependencies [13d8653]
- Updated dependencies [ff3d006]
- Updated dependencies [5e831de]
  - @objectstack/spec@7.4.0
  - @objectstack/platform-objects@7.4.0
  - @objectstack/core@7.4.0

## 7.3.0

### Patch Changes

- Updated dependencies [5e7c554]
  - @objectstack/spec@7.3.0
  - @objectstack/core@7.3.0
  - @objectstack/platform-objects@7.3.0

## 7.2.1

### Patch Changes

- @objectstack/spec@7.2.1
- @objectstack/core@7.2.1
- @objectstack/platform-objects@7.2.1

## 7.2.0

### Patch Changes

- @objectstack/spec@7.2.0
- @objectstack/core@7.2.0
- @objectstack/platform-objects@7.2.0

## 7.1.0

### Patch Changes

- Updated dependencies [6228609]
- Updated dependencies [47a92f4]
  - @objectstack/platform-objects@7.1.0
  - @objectstack/spec@7.1.0
  - @objectstack/core@7.1.0

## 7.0.0

### Patch Changes

- Updated dependencies [74470ad]
- Updated dependencies [d29617e]
- Updated dependencies [dc72172]
- Updated dependencies [d29617e]
- Updated dependencies [010757b]
- Updated dependencies [257954d]
  - @objectstack/spec@7.0.0
  - @objectstack/platform-objects@7.0.0
  - @objectstack/core@7.0.0

## 6.9.0

### Patch Changes

- @objectstack/spec@6.9.0
- @objectstack/core@6.9.0
- @objectstack/platform-objects@6.9.0

## 6.8.1

### Patch Changes

- @objectstack/spec@6.8.1
- @objectstack/core@6.8.1
- @objectstack/platform-objects@6.8.1

## 6.8.0

### Patch Changes

- Updated dependencies [6e88f77]
- Updated dependencies [c8b9f57]
- Updated dependencies [45d27c5]
  - @objectstack/spec@6.8.0
  - @objectstack/platform-objects@6.8.0
  - @objectstack/core@6.8.0

## 6.7.1

### Patch Changes

- @objectstack/spec@6.7.1
- @objectstack/core@6.7.1
- @objectstack/platform-objects@6.7.1

## 6.7.0

### Patch Changes

- Updated dependencies [430067b]
- Updated dependencies [4f9e9d4]
- Updated dependencies [4f9e9d4]
  - @objectstack/spec@6.7.0
  - @objectstack/platform-objects@6.7.0
  - @objectstack/core@6.7.0

## 6.6.0

### Patch Changes

- Updated dependencies [a49cfc2]
  - @objectstack/spec@6.6.0
  - @objectstack/core@6.6.0
  - @objectstack/platform-objects@6.6.0

## 6.5.1

### Patch Changes

- @objectstack/spec@6.5.1
- @objectstack/core@6.5.1
- @objectstack/platform-objects@6.5.1

## 6.5.0

### Patch Changes

- @objectstack/spec@6.5.0
- @objectstack/core@6.5.0
- @objectstack/platform-objects@6.5.0

## 6.4.0

### Patch Changes

- Updated dependencies [f8651cc]
- Updated dependencies [f8651cc]
- Updated dependencies [0bf6f9a]
  - @objectstack/spec@6.4.0
  - @objectstack/core@6.4.0
  - @objectstack/platform-objects@6.4.0

## 6.3.0

### Patch Changes

- @objectstack/spec@6.3.0
- @objectstack/core@6.3.0
- @objectstack/platform-objects@6.3.0

## 6.2.0

### Patch Changes

- Updated dependencies [b4c74a9]
  - @objectstack/spec@6.2.0
  - @objectstack/core@6.2.0
  - @objectstack/platform-objects@6.2.0

## 6.1.1

### Patch Changes

- @objectstack/spec@6.1.1
- @objectstack/core@6.1.1
- @objectstack/platform-objects@6.1.1

## 6.1.0

### Patch Changes

- Updated dependencies [93c0589]
  - @objectstack/spec@6.1.0
  - @objectstack/core@6.1.0
  - @objectstack/platform-objects@6.1.0

## 6.0.0

### Patch Changes

- Updated dependencies [629a716]
- Updated dependencies [dbc4f7d]
- Updated dependencies [944f187]
  - @objectstack/spec@6.0.0
  - @objectstack/platform-objects@6.0.0
  - @objectstack/core@6.0.0

## 5.2.0

### Patch Changes

- Updated dependencies [bab2b20]
- Updated dependencies [fa011d8]
- Updated dependencies [f0f7c27]
- Updated dependencies [b806f58]
  - @objectstack/platform-objects@5.2.0
  - @objectstack/spec@5.2.0
  - @objectstack/core@5.2.0

## 5.1.0

### Patch Changes

- Updated dependencies [75f4ee6]
- Updated dependencies [823d559]
  - @objectstack/spec@5.1.0
  - @objectstack/platform-objects@5.1.0
  - @objectstack/core@5.1.0

## 5.0.0

### Patch Changes

- Updated dependencies [888a5c1]
- Updated dependencies [2f9073a]
  - @objectstack/platform-objects@5.0.0
  - @objectstack/spec@5.0.0
  - @objectstack/core@5.0.0

## 4.2.0

### Patch Changes

- Updated dependencies [2869891]
  - @objectstack/spec@4.2.0
  - @objectstack/core@4.2.0
  - @objectstack/platform-objects@4.2.0

## 4.1.1

### Patch Changes

- @objectstack/spec@4.1.1
- @objectstack/core@4.1.1
- @objectstack/platform-objects@4.1.1

## 4.1.0

### Patch Changes

- Updated dependencies [2108c30]
- Updated dependencies [23db640]
  - @objectstack/spec@4.1.0
  - @objectstack/core@4.1.0
  - @objectstack/platform-objects@4.1.0

## 4.0.5

### Patch Changes

- 15e0df6: chore: unify all package versions to a single patch release
- Updated dependencies [15e0df6]
  - @objectstack/spec@4.0.5
  - @objectstack/core@4.0.5
  - @objectstack/platform-objects@4.0.5

## 4.0.4

### Patch Changes

- Updated dependencies [326b66b]
  - @objectstack/spec@4.0.4
  - @objectstack/core@4.0.4

## 4.0.3

### Patch Changes

- @objectstack/spec@4.0.3
- @objectstack/core@4.0.3

## 4.0.2

### Patch Changes

- Updated dependencies [5f659e9]
  - @objectstack/spec@4.0.2
  - @objectstack/core@4.0.2

## 4.0.0

### Patch Changes

- Updated dependencies [f08ffc3]
- Updated dependencies [e0b0a78]
  - @objectstack/spec@4.0.0
  - @objectstack/core@4.0.0

## 3.3.1

### Patch Changes

- @objectstack/spec@3.3.1
- @objectstack/core@3.3.1

## 3.2.10

### Patch Changes

- @objectstack/spec@3.3.0
- @objectstack/core@3.3.0

## 3.2.9

### Patch Changes

- @objectstack/spec@3.2.9
- @objectstack/core@3.2.9

## 3.2.8

### Patch Changes

- @objectstack/spec@3.2.8
- @objectstack/core@3.2.8

## 3.2.7

### Patch Changes

- @objectstack/spec@3.2.7

## 3.2.6

### Patch Changes

- @objectstack/spec@3.2.6
