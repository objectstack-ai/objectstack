# @objectstack/plugin-mcp-server

## 19.2.0

### Minor Changes

- c221ed3: A skill can mark a bound tool as one it can do without, so an MCP connection that lacks it is still offered the skill.
  
  Clause-②: yes
  Metadata-protocol: added
  
  A skill's prompt is withheld from an MCP connection that does not serve every tool the skill binds. That also withheld a skill that only prefers a tool: one that binds `search_knowledge`, which MCP lists only where an embedder is configured, was offered by no connection of a default installation.
  
  `optionalTools` on a skill names the entries of its `tools` the skill can do without:
  
  ```ts
  defineSkill({
    name: 'handbook_qa',
    label: 'Handbook',
    instructions:
      'To find an article: if search_knowledge is in your tool list, search with it. '
      + 'Otherwise call query_records on help_article with words from the question.',
    tools: ['query_records', 'search_knowledge'],
    optionalTools: ['search_knowledge'],
  });
  ```
  
  - **The offer.** `prompts/list` and `prompts/get` offer the skill where only marked tools are missing. A missing tool that is not marked still withholds it, and the withheld message names only such tools.
  - **`tools` is unchanged.** It stays the whole binding. An entry of `optionalTools` that is not in `tools` is refused, and so is `get_record_context` on a skill that sets `context`, whose prompt tells the model to call it.
  - **`os validate`.** `ai-skill-tool-unresolved` no longer warns that no MCP connection serves a marked tool. A name that resolves nowhere is still reported.
  - **Studio.** The skill form has an Optional Tools row.
  
  A skill without the key is offered exactly as before. `optionalSkillTools` (`@objectstack/spec/ai`) reads the marks off a skill.

### Patch Changes

- a207024: fix(datasource): an import `rename` of a column the table does not have is refused
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  **BREAKING** for an import call whose `rename` names a column the remote table does not have. FROM: the entry was ignored without a word, and the object was saved. TO: `400 column_not_found` with the names that are not there, as for an unknown `includeColumns`, and nothing is saved. Correct the name, or take the entry out.
  
  The text of the MCP tool `import_object` says this, and says what happens to the first object when a table is imported again under a new name.
  
  <!-- adr-0087: not-required (no-migration-prescription) `rename` is an argument of one import call and is stored in no metadata, so there is nothing to migrate -->
- 2a5112e: feat(mcp): `import_object` takes `rename`, so an assistant can give an external table its key
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The MCP tool `import_object` takes the optional `rename` that `POST …/external/tables/NAME/import` takes: an object of remote column name to field name, such as `{ "order_no": "id" }`. Where no column of a table could be saved as `id`, the import's `review` says to import again with a `rename`; an assistant can now do that itself. Where an object of the table is saved already, it gives a new `name` too. The tool's description and the served `SKILL.md` say so.
  
  A `rename` that is no object of names is refused before anything is read. Every other refusal is the REST import's own.
- 2a37b2e: fix: five server answers name the right cause
  
  Clause-②: no
  Metadata-protocol: none
  
  - **MCP over stdio:** when the owner of the key is banned during an open session, every call is refused with `401 UNAUTHENTICATED`, as REST refuses the same key. It was a bare error without a code, which a client read as a server failure. Nothing was served before either.
  - **Analytics on a datasource that is not connected:** the answer is `503 ERR_DATASOURCE_UNAVAILABLE`, as the data API answers it. It was `500 ANALYTICS_QUERY_FAILED`. `DatasourceUnavailableError` now carries `status: 503`; the data API's answer is unchanged.
  - **A condition on a column the table lacks:** when the request is not shown to have named the column, the `400 INVALID_FILTER` no longer tells the caller to correct their filter. It says that the condition may come from an access rule, and whom to ask. A column that the request did name is reported as before.
  - **Update by id with no active organization:** it is refused with the `403 PERMISSION_DENIED` that a create gets, which names the missing organization. It was "not found", or "no access to this record". The answer is the same for every id. A delete answers as before (ADR-0123 D2).
  - **`limit: 0` on a grouped query:** it answers no group, with `total` the number of all groups, as `limit: 0` on a list answers no record. It answered every group: a caller that sends `limit: 0` with groups and reads the rows gets none from now on, and leaves `limit` out to read them all.
- 6056790: perf(mcp): the JSON of tool answers and resources carries no indentation
  
  Clause-②: no
  Metadata-protocol: none
  
  An MCP client reads every character of an answer out of its own context and AI plan, and about 40% of a long one was white space. `list_datasets` on an app with 35 datasets goes from 42,829 to 26,137 characters, `query_records` with 20 rows from 9,725 to 7,064. The same JSON comes back: the values, the keys and their order do not change, on HTTP and on stdio, in answers, refusals, the facts block of `read_file` and the `objectstack://` resources. A client that parses the JSON reads what it read before.
- 941f36d: perf(spec,service-analytics)!: with `terms`, `list_datasets` answers a dataset the terms lead to nothing in with a short entry
  
  Clause-②: yes (narrowing)
  Metadata-protocol: added
  Skills-docs: none — what the published ask skill says of `list_datasets` still holds
  
  <!-- adr-0087: not-required (no-migration-prescription) the two keys added are optional and in the answer of one AI tool, which nobody writes as metadata, and no key, accepted metadata value or stored row is removed or changed; what narrows is that answer, for a caller who sends search words, and the same call without them still lists every dataset whole -->
  
  **BREAKING** for a client that reads the members of every dataset out of a `list_datasets` answer it asked for with `terms`. On an app with 35 datasets that answer was about 27,000 characters for every question once its white space was gone, and nearly all of it was datasets the question had nothing to do with. It is now about 7,400 for a word that leads to one dataset.
  
  - **Whole, as before:** a dataset with a match, with an entry in the answer's `candidates`, or with a measure left out of `candidates` because a term names the field it aggregates. A call without `terms`, or with an empty list, is unchanged.
  - **Short:** every other dataset, also one whose possible reading fell past the five candidates a term may have. It keeps `name`, `label`, `object`, `membersWithheld` and an empty `matches`, and carries `short: { measures: [...] }`, the labels of the measures the caller may read. `dimensions` and `measures` are empty and `description` is absent, because they are left out and not because the dataset has none.
  - `shortNote` on the answer says so in the caller's language, beside `nextStep`. `candidates`, `nextStep` and every match are what they were.
  
  To read the members of a dataset the terms do not lead to, call `list_datasets` without `terms`. No switch brings the old answer back.
  
  `DatasetToolCatalogEntry` gains the optional `short` and `ListDatasetsOutput` the optional `shortNote`. No key is removed, and every answer still parses with `ListDatasetsOutputSchema` of the release before. The JSON Schema projected from it is closed: a client that checks answers against a stored copy from the release before refuses the two new keys, and takes the new projection instead.
  
  The guide the MCP server serves at `/api/v1/mcp/skill`, which the Console offers for download, says what a call with `terms` lists.
- 4eba238: fix(mcp): an amount names the organization's currency, or says that none is set
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An assistant that asked for an amount got a number without its currency, and left the currency out or guessed one.
  
  - `query_dataset`: `sourceLine` now writes each measure that is an amount with its currency, such as `Total Amount (EUR)`. The columns already carried the code. When the organization has set no default currency, the line says so.
  - `aggregate_records`: `currencies` now also names the organization's default currency for a sum, average, minimum or maximum of an amount that has no currency of its own. It is `null` when the organization has set none. `source.line` states the same beside each measure.
  - `query_records`: the answer gains `currencies`, by field name, for the amounts its records hold, and `source.line` states them.
  - An amount with a fixed currency keeps its own. An amount whose records each carry a currency answers as before, as do counts, percentages and plain numbers.
  - When the default currency cannot be read, the answer says nothing about it.
  
  A client that reads `currencies` of `aggregate_records` may now meet `null` there. The REST answers and the Console do not change.
- 79a036e: Through MCP, "my" means my own records, and what is hidden is no longer called "not recorded"
  
  Clause-②: no
  Metadata-protocol: none
  
  Two people were told something false by an assistant that reads the platform's MCP door.
  
  - A manager who asked "how much am I owed?" was given the sum of everybody they can see, because "only records visible to you" read as "your own records". The server's instructions and the descriptions of `query_dataset`, `query_records` and `aggregate_records` now say that a question with "my" or "me" needs a filter with `{current_user_id}` on the field that holds the person as a user. `query_dataset` has always resolved that placeholder in `selection.runtimeFilter`; only `query_records` said so. The source line now reads "only records you may see, which can be other people's too", in English, both Chinese scripts and Japanese, for datasets and object queries alike.
  - An employee who asked for a price hidden from them was told that the company does not record it. The server's instructions, `describe_object` and the `no_measure` note of `list_datasets` now carry one fixed sentence: these tools show only what you may read, and what is in none of them may be hidden from you. It is the same for every caller and every object, so it is no sign that something is hidden. `ifNotRecorded`, beside a refused read, says the same instead of "tell the user this data is not recorded".
  
  Only texts change: no tool, answer member, error code or permission does. The server's instructions say a few of their other sentences in fewer words, to stay under the 4,096 characters a client reads.
- ecadc4a: `query_records`, `aggregate_records` and the preview of `delete_records` say so when a filter compares a lookup with a value that is no record the caller can read, such as a department's or a person's name
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A filter on a reference field (`lookup`, `master_detail`, `user`, `tree`) compares the id the field stores. Filtered by a name, the object tools answered a plain 0 (or, with `$ne`, every record), and nothing said that the name was not understood. The two read tools and the preview an unconfirmed `delete_records` answers now give the note `query_dataset` gives, in the same members and words.
  
  - The answer carries an entry in `notAnOption`: the field, the value, the object the field refers to in `reference`, and in `storedValue` the id of the record when the value is the exact name of one record the caller can read. `ifNotAnOption` says what to do about it. The `filter` of a single aggregation is judged beside `where`.
  - The query still runs on the filter as sent: no filter is rewritten, none is refused, and the rows and figures are what they were. Answers about choice fields are unchanged.
  - The preview still deletes nothing. A confirmed `delete_records` is unchanged: no note, no refusal, no extra read.
  - The records are read as the caller, through the same door and checks as `aggregate_records` itself, over HTTP and over stdio. An id or a name of a record the caller cannot read and a made-up value get the same words.
  - Nothing is read for a filter that compares no reference field with a value. Otherwise there are at most three reads per referenced object, for at most 500 values of it.
  - `query_dataset`: a select filtered by an option's label under the name of its dimension, where that differs from the field's own name, gets the note the field's own spelling already got.
  - `@objectstack/core` exports the shared reading: `referenceValuesNotRecords`, `readReferenceValues` and `REFERENCE_VALUES_MAX`, with their types.
- 438a263: Clause-②: no
  Metadata-protocol: none
  
  The `source.line` of `aggregate_records` and `query_records` now always ends with the words that say whose records the figures cover. A long line is shortened in its filter, then in the middle, with a visible `…`. When an organization has set no default currency, the line, and `query_dataset`'s `sourceLine`, say so once for several amounts instead of beside each one.
- a3f0ded: Clause-②: no
  Metadata-protocol: none
  
  A dataset keeps answering in every language when one translated member description is too long. A translation of a dimension's or measure's `description` over 500 characters made the whole dataset "not found" for an assistant that asks in that language, and refused the dashboard tiles on it. The next language of the fallback chain is shown now, else the description as written.
  
  When only the translation of a dataset is refused, the server's warning names the language and no longer says that every caller is refused.
- d399068: "My" filtered with `{current_user_id}` on a lookup that stores another record's id, such as an employee's, is no longer a plain 0: the answer says that no record has that id
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An app that keeps people apart from logins stores an employee record in a field such as `claimant`, and the login in a field of that employee. `{"claimant": "{current_user_id}"}` compares the employee's id with the login and matches nothing. Sent as the login id itself, that filter already got a note; sent as the placeholder, it did not.
  
  - `query_dataset`, `query_records`, `aggregate_records` and the preview of an unconfirmed `delete_records` now judge `{current_user_id}` on a reference field (`lookup`, `master_detail`, `user`, `tree`) as the id it stands for, and give the `notAnOption` entry and the `ifNotAnOption` text that the written-out id gets. The entry shows the placeholder as it was sent, never the id.
  - A field that does hold the login, a lookup to the user object, gets no note.
  - The filter that answers "my" goes through the field that holds the login: `{"claimant": {"user": "{current_user_id}"}}`.
  - Every other placeholder is judged as before: `{current_org_id}`, the dates, the instants and the week key get no such note.
  - The query runs on the filter as sent, and the rows and figures are what they were. The bound of three reads per referenced object stays; a right filter on `{current_user_id}` costs one of them.
  - `@objectstack/core`: `ReferenceTargetReads.rowsBy` takes an optional third argument, `mark`, and answers in `_m` how many of a row's records match it too. A reader that ignores it still answers as before for every value but the placeholder.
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
- Updated dependencies [c3d6cf3]
- Updated dependencies [36c3e54]
- Updated dependencies [4faf763]
- Updated dependencies [a7473bc]
- Updated dependencies [5e90653]
- Updated dependencies [a207024]
- Updated dependencies [fd5087b]
- Updated dependencies [ff646b0]
- Updated dependencies [3e1cec3]
- Updated dependencies [8296b7c]
- Updated dependencies [2a8516c]
- Updated dependencies [404eae1]
- Updated dependencies [1e512c5]
- Updated dependencies [b7206da]
- Updated dependencies [05f40d8]
- Updated dependencies [ef51ba7]
- Updated dependencies [8296b7c]
- Updated dependencies [3ff5279]
- Updated dependencies [3422820]
- Updated dependencies [5c636b4]
- Updated dependencies [e17e924]
- Updated dependencies [749572f]
- Updated dependencies [7ec34dd]
- Updated dependencies [15ebac5]
- Updated dependencies [0bda9a4]
- Updated dependencies [24b68c3]
- Updated dependencies [63a5c22]
- Updated dependencies [1bfadf1]
- Updated dependencies [b860a6a]
- Updated dependencies [4955acc]
- Updated dependencies [d960e5f]
- Updated dependencies [556bb39]
- Updated dependencies [bad4860]
- Updated dependencies [ae75db0]
- Updated dependencies [fef6f8c]
- Updated dependencies [4f30195]
- Updated dependencies [9c6edae]
- Updated dependencies [e1bcb2f]
- Updated dependencies [df1c347]
- Updated dependencies [92555c9]
- Updated dependencies [cf4d623]
- Updated dependencies [ff843bd]
- Updated dependencies [aeebc97]
- Updated dependencies [dac45cc]
- Updated dependencies [664512c]
- Updated dependencies [479b934]
- Updated dependencies [14cb1d3]
- Updated dependencies [8048c27]
- Updated dependencies [2a37b2e]
- Updated dependencies [6aad288]
- Updated dependencies [5b2dc44]
- Updated dependencies [1998006]
- Updated dependencies [27aab87]
- Updated dependencies [cfbcd7e]
- Updated dependencies [a83771c]
- Updated dependencies [d0f6000]
- Updated dependencies [7ed780f]
- Updated dependencies [b81fad2]
- Updated dependencies [567fdbb]
- Updated dependencies [2e734d5]
- Updated dependencies [5fe871a]
- Updated dependencies [27538f2]
- Updated dependencies [69e679e]
- Updated dependencies [b860a6a]
- Updated dependencies [1241145]
- Updated dependencies [a78107c]
- Updated dependencies [c661630]
- Updated dependencies [dbe23c6]
- Updated dependencies [c9bb544]
- Updated dependencies [8a95139]
- Updated dependencies [fa9bcef]
- Updated dependencies [0dba0fb]
- Updated dependencies [0c0f484]
- Updated dependencies [00da482]
- Updated dependencies [558c373]
- Updated dependencies [449258f]
- Updated dependencies [ee53bc9]
- Updated dependencies [2d9df1c]
- Updated dependencies [774578e]
- Updated dependencies [8033542]
- Updated dependencies [c1ec880]
- Updated dependencies [9e695fb]
- Updated dependencies [941f36d]
- Updated dependencies [65d1718]
- Updated dependencies [4d92e6c]
- Updated dependencies [719a504]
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
- Updated dependencies [cd6d813]
- Updated dependencies [ecadc4a]
- Updated dependencies [30a1b49]
- Updated dependencies [667afd3]
- Updated dependencies [fd8c895]
- Updated dependencies [d55cdd7]
- Updated dependencies [62958b6]
- Updated dependencies [9e0e9a0]
- Updated dependencies [7548772]
- Updated dependencies [f8a8172]
- Updated dependencies [61fe86a]
- Updated dependencies [0fb167f]
- Updated dependencies [efafe9f]
- Updated dependencies [43bc4f3]
- Updated dependencies [ce435a5]
- Updated dependencies [e800a87]
- Updated dependencies [df901f7]
- Updated dependencies [60618ea]
- Updated dependencies [73af3e4]
- Updated dependencies [5b4ba4c]
- Updated dependencies [fcb5470]
- Updated dependencies [b3a08cb]
- Updated dependencies [b105abe]
- Updated dependencies [79bb73a]
- Updated dependencies [2ef3cdd]
- Updated dependencies [5a2a148]
- Updated dependencies [d612182]
- Updated dependencies [4c276df]
- Updated dependencies [60458d9]
- Updated dependencies [fdbb6d1]
- Updated dependencies [c69b5c7]
- Updated dependencies [b7ad9a0]
- Updated dependencies [0556c9d]
- Updated dependencies [5d9cac5]
- Updated dependencies [1d26d97]
- Updated dependencies [a3f0ded]
- Updated dependencies [a4a7071]
- Updated dependencies [62daa73]
- Updated dependencies [14ccb4f]
- Updated dependencies [b68d7e9]
- Updated dependencies [d399068]
- Updated dependencies [2c590e0]
- Updated dependencies [76050a4]
- Updated dependencies [d5ffe12]
- Updated dependencies [7919127]
- Updated dependencies [9aff31d]
- Updated dependencies [524c8da]
- Updated dependencies [81a66a5]
- Updated dependencies [f07a26f]
- Updated dependencies [170b083]
- Updated dependencies [dd23f16]
- Updated dependencies [45bc6f2]
- Updated dependencies [84ec9ce]
- Updated dependencies [ef16051]
- Updated dependencies [0bdd8e4]
  - @objectstack/spec@19.2.0
  - @objectstack/lint@19.2.0
  - @objectstack/core@19.2.0
  - @objectstack/types@19.2.0
  - @objectstack/metadata-core@19.2.0
  - @objectstack/rest@19.2.0
  - @objectstack/formula@19.2.0

## 19.1.0

### Patch Changes

- 1f0d878: fix(mcp): a disabled package's objects are no longer listed or described over stdio on a host with no protocol service
  
  Clause-②: no
  Metadata-protocol: none
  
  On a host that registers no `protocol` service, the stdio transport's `list_objects` and `describe_object` tools and the `objectstack://objects` resources read the metadata service's copy of each object, which cannot say its package is disabled. After an admin disabled a package, an AI client connected over stdio there still listed and described that package's objects, then had every query on them refused `404 OBJECT_PACKAGE_DISABLED`.
  
  That view now asks the same question the data calls ask (the engine registry's disabled-package check), so a disabled package's objects are absent from both tools and both resources on every host, and come back when the package is re-enabled. A host with a protocol service already left them out of its merged listing and is unchanged.
- 312b9ef: fix(setup): first-run Setup wording — purpose empty states, the regrouped menu names, one page title
  
  Clause-②: no
  Metadata-protocol: none
  
  Setup reads more plainly to a first-time administrator:
  
  - Business Units, Work Queues, Queue Members and Assignment Rules say what they are for when they are empty, in all 11 locales, instead of the generic "no data yet".
  - Teams opens on the All view, not on a view sorted by the organization id.
  - The API key's organization column reads Organization (所属组织) instead of Active Organization (当前组织): the organization is fixed when the key is created.
  - In Chinese the unit field 量纲 reads 计量类别.
  - Cloud Connection and Connect an AI Assistant no longer show their name twice. The pages carry a `description` instead of a `page:header` that repeated the page label; the console's page header draws the label and the description. The translation key for that line is now `pages.<page>.description` (it was `pages.<page>.subtitle`).
  - The settings hub's Branding card reads 品牌外观 in Chinese, as its menu entry does.
  - The Setup menu takes the names from the navigation regrouping. English: Position Members, Permission Set Grants, Sharing Details and Work Queues, with the former names kept as search words. The Work Queues and Sharing Details pages are headed by the same names. Chinese: 应用市场, 品牌外观 and 审批委派.
  - The retired Approvals Inbox entry's translation keys are removed from every locale, and the id is recorded among the removed Setup entries.
  
  The Setup manual pages name the menu by the new labels.
  
  Nothing to migrate. An app that searched the menu for a former name still finds the entry.
- 2080339: fix(automation): a notification about a deleted record no longer opens the record that is gone
  
  Clause-②: no
  Metadata-protocol: none
  
  - A `notify` step that names no link opens the record its flow is about. In a flow that starts when a record is deleted, that record is gone, and the notification opened a page that does not exist. It now has no link. A flow the delete flow calls has none either; a `map` step's items, which are stored records, keep theirs.
  - When saving or publishing raises many findings, the message lists the first five, each on its own line, and then says how many more there are. The title still counts all of them.
  - `@objectstack/verify`: `flows.resume` takes an optional `screenNodeId`, the screen the input answers. The run refuses the input, 409, when it shows another screen.
  - The MCP tool text of `import_object` also names the digits its review lists, and the connection's skill text, also in the console's download, says when `resume_run` can tell two screens apart: the flow's author gives them different node ids.
  - Two code comments on the audit row of "Run Again" name the answer that writes no row (501), and one on the refusal notice says when the notice has no text. Behaviour is unchanged.
- 4871475: fix(spec, mcp): the reason an AI door gives for an action a cloud-managed environment withholds names that action's own alternative
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: every member of a cloud-managed environment using an MCP client, or a host's in-product AI tool.
  
  - **Before:** every withheld invitation and membership action was marked, and refused, with one sentence ending "Make this change in the hosting organisation's console instead; a person is added to this environment in Setup → Users". That sent a member who wanted to leave, or to accept an invitation, to a console they cannot act in, and offered an alternative for creating an organization where there is none.
  - **Now:** the sentence still opens with the deployment mode and the flag (`cloudManaged`), and closes with the action's own guidance, the same place the environment's own refusal of that door sends the reader: creating, resending or copying an invitation, or creating a local account, points to Setup → Users; admitting an invitation directly says to add the person in the hosting organisation; removing a member or changing a role points to the hosting organisation's console; leaving the organization or accepting an invitation says to ask the hosting organisation; creating or deleting an organization says it is not done here. The code and status (`409 RESOURCE_CONFLICT`) are unchanged.
  - `@objectstack/mcp`: this release also carries, for this package's changelog, the 19.0.0 change its changelog missed: MCP `list_actions` lists the actions a cloud-managed environment withholds, marked `unavailable` with `RESOURCE_CONFLICT`, and with the sentence above on the action's full row, and `run_action` refuses them `409 RESOURCE_CONFLICT` before any confirmation is asked. A self-hosted deployment lists and runs exactly what it did before.
- 72d796b: feat(platform-objects): an agent reads tasks and notes with the MCP record tools, under the member's own access
  
  Clause-②: no
  Metadata-protocol: none
  
  **`sys_task` and `sys_note` declare `enable.aiReadable: true`.** The MCP read tools (`list_objects`, `describe_object`, `query_records`, `get_record`, `aggregate_records`) now serve both objects, so an agent can answer "which of my tasks are overdue?" (`status` not `done`, `due_at` before now) or read a person's notes. What an agent is served is decided by the gates every read already runs, so it is exactly what the person's own task and note lists show them: a task they created or one assigned to them (`sys_task_assignee`), a note they created, and never another member's private task or note, by query, by id or by count.
  
  A task or note that names a record (`object_name` + `record_id`) is served with that pair as stored. No read tool names that record past the person's own read of it: `record_id` is not a relationship field, so `expand` refuses it (`400 INVALID_FIELD`) and a group on it carries no `__label`; the record's name is learned only by reading the record itself, as the person.
  
  Read only: every MCP write tool still refuses every `sys_*` object, so creating, editing or deleting a task or note stays with the console, the data API and actions that declare their own `ai.exposed`.
  
  A knowledge source over `sys_task` or `sys_note` is now admitted at save (a system object is searchable only when it declares the key); its hits are filtered by the searcher's permissions as for any source.
  
  The `@objectstack/mcp` README's `list_objects` line names the two objects. Nothing an author can write changes.
- 67d5678: docs(skills): the platform catalog and objectstack-ask say the AI read tools serve `sys_task` and `sys_note`
  
  Clause-②: no
  
  Metadata-protocol: none
  
  The platform already lets an agent read tasks and notes: `sys_task` and `sys_note` declare `enable.aiReadable: true`, and a member who can read the record a task or a note points at can read that task or note. The skills still read as if neither was reachable, so "which of my tasks are overdue?" went unanswered from their guidance.
  
  - `objectstack-project`'s platform catalog (`references/platform-catalog.md`, regenerated): the `sys_task` row says the AI read tools (list, describe, query, get, aggregate) serve it under the caller's own access, that the raw `object_name` + `record_id` pointer never resolves past the caller's read, and that an agent writes through actions declared `ai.exposed`. Both rows name readers of the pointed record beside the creator (and, for a task, the assignee); the `sys_note` row takes the AI reads by its reference to the `sys_task` row. The intro says `list_objects` hides most system objects, since it lists these two.
  - `objectstack-ask`, step 4 (object queries), names `sys_task` / `sys_note` as the objects that hold tasks and notes, of any owner: a query also returns other people's tasks and notes on records the caller can read, so a question about the user's own filters on assignee or owner. The entry does not grow: the line is paid for by removing three restatements in the same file. No rule is removed.
  - `@objectstack/mcp`: the ask skill page the MCP server serves (`GET /mcp/skill`) is generated from that `SKILL.md` and carries the same text.
  
  Nothing an author can write changes.
- cc2ad02: fix(mcp): `agent_prompt` serves only the platform's own enabled agents
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the set of agents the MCP agent_prompt read serves and advertises, a read with no rewritten form -->
  
  **BREAKING** accept-set narrowing of the MCP `agent_prompt` prompt: an agent a package or an environment holds, and a platform agent declared `active: false`, are no longer served or advertised. No switch restores the old behaviour.
  
  The MCP `agent_prompt` prompt returned the full instructions of any agent it could read by name to anyone connected to the MCP server, a disabled agent included. Customer agents can now be built in a customer's own package, and their instructions are not meant to leave through this door.
  
  `agent_prompt` now serves an agent only when the platform registered it (the record carries the platform's own `_provenance: 'platform'` mark and names no package) and it is not declared `active: false`. Every other agent is not served:
  
  - an agent an administrator builds in a package of their own;
  - an agent that arrives sealed in an installed package;
  - an environment's own agent record;
  - a platform agent declared `active: false`.
  
  A `prompts/get` naming one of these is refused with no instructions; where a single holder has the name, the answer is the one an unknown agent name gets, `Error: Agent "NAME" not found`. The prompt's `agentName` argument names only the agents it serves, and a server whose agents are all of the kinds above does not list `agent_prompt` at all.
  
  Nothing an author writes changes.
- 83f0bcf: fix(mcp): the record and file tools' object-name refusals carry an ADR-0112 code and status
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: an MCP client or agent that calls a record tool (`describe_object`, `query_records`, `get_record`, `get_record_context`, `aggregate_records`, `validate_expression`, `create_record`, `update_record`, `delete_record`, `delete_records`) or a file tool (`read_file`, `create_upload_link`) on a `sys_*` object it may not reach, or with an empty `objectName`.
  
  - **Before:** the tool error carried the sentence alone (`Object "sys_user" is a system object and is not exposed via MCP`, `objectName is required`), so a client had to match English prose to tell these refusals from any other failure.
  - **Now:** both answer in the envelope every other coded tool error uses, `{ "error": { "code", "message", "status" } }`: a system object the call may not reach is `403 PERMISSION_DENIED`, the code the same refusal already carried where `query_records`' `expand`, `get_record`'s `related` and `get_record_context` reach such an object; a missing `objectName` is `400 MISSING_REQUIRED_FIELD`. The `message` is the same sentence as before. Which objects are refused is unchanged.
  
  A client that read the tool error's text as the bare sentence now reads it as JSON; the sentence is its `error.message`.
- 4d8be2c: docs(ai): texts that still said skills are the only third-party AI extension now teach the ADR-0164 rule
  
  Clause-②: no
  Metadata-protocol: none
  
  Since ADR-0164 D1 a package may declare an agent of its own, within the authoring bounds (no platform agent name, no `surface: 'build'`, only `ask`-surface skills), for a job on one record rather than a chat. Several texts still taught ADR-0063 §2's older rule, that skills are the only thing a third party authors in the AI domain and agents are platform-only. They now say that skills stay the primary extension of the chat agents `ask` and `build`, and that a package may also declare its own agents:
  
  - **`os generate skill`**: the docblock of the generated `*.skill.ts` file.
  - **`@objectstack/spec`**: the `SkillSchema` docblock.
  - **`@objectstack/mcp` and `@objectstack/runtime`**: the comments on the skill-to-MCP-prompt projection.
  - **Docs**: the AI Agents page heading "You extend the platform with skills, not agents" is now "…with skills, and with agents of your own" (links updated), and its passage on how agents are run no longer says to drive them from flows: a package's agent is run from the test panel on its page in Studio (ADR-0164 D4), and record triggers, picking an agent in chat and an AI step in a flow are not decided yet.
  
  Text only. Nothing an author can write, and nothing the platform does, changes.
- 91158f3: fix(runtime,mcp): `run_action` refuses an action its author did not expose to AI with `403 PERMISSION_DENIED`
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: an MCP client, an agent, or a host door that runs an action under the `ai` posture and names an action its author did not expose to AI: an action without `ai.exposed: true`, or an action on a `sys_*` object without its own `ai.exposed: true`.
  
  - **Before:** the runtime's `ai`-posture action door answered both refusals `400 VALIDATION_ERROR`, a code nobody chose (it was filled in from the status), and MCP `run_action` called with an `objectName` on a system object answered the bare sentence with no code or status. `resume_run` already answered the same condition `403 PERMISSION_DENIED`.
  - **Now:** every one of these doors answers `403 PERMISSION_DENIED` in the ADR-0112 envelope (`{ "error": { "code", "message", "status" } }`), so an agent reads an authorization verdict and stops, rather than retrying with different arguments. The sentences are unchanged.
  
  Unchanged: the REST `/actions` door, which never reads these two gates; the `400` refusal of an action type that cannot run headlessly (`url`, `modal`, `form`, an off-origin `api` action), which is a different refusal; and which actions are refused.
  
  A client that read the MCP `run_action` system-object refusal as the bare sentence now reads it as JSON; the sentence is its `error.message`.
- 6e3ab95: feat(lint): warn when an AI-exposed action's button condition is its only guard on a record's state
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An action's `visible` and `disabled` conditions hide or grey its button in the console. No door that runs the action reads them: an agent calling `run_action` over MCP, or a client calling the REST action route, runs the action whatever the condition answers. So an action exposed to AI with `visible: record.status == 'open'` still runs on a paid invoice. The behaviour of `visible`, `disabled` and `uiReadonly` does not change.
  
  - **`@objectstack/lint`.** A new warning, `action-visible-only-guard`, from `os validate`, `os build` and `os lint`. It is reported for an action with `ai.exposed: true` whose `visible` or `disabled` condition reads `record.FIELD` when no validation of the action's object names any of those fields. A validation counts if it names the field in `field` or `fields`, or reads it in its `condition` or `when`, including the `then` and `otherwise` of a `conditional` rule and validations added by object extensions. Any hook on the object counts as a guard, because a hook's body cannot be read without running it. Add a validation rule over the field when the action must be refused in that state. `os explain action-visible-only-guard` gives the full reasoning. The package entry also exports the rule as `validateActionVisibleOnlyGuard`, its rule id as `ACTION_VISIBLE_ONLY_GUARD` and the finding type `ActionVisibleOnlyGuardFinding`, as it does for its other authoring rules. The warning is not given when metadata is saved: the saved snapshot carries no hooks.
  - **`@objectstack/mcp`.** `list_actions`' description now tells an agent that an action's `visible` / `disabled` condition only hides or greys its button, that `run_action` does not check it, and that the object's validations (listed by `describe_object`), its hooks or the action's own body are what refuse a call on a record's state. The `tools/list` response grows by 5 bytes (39,503 to 39,508).
  
  By default nothing is refused that was admitted before: the finding is a warning and the run still exits 0. Under `os validate --strict` and `os lint --strict` a warning fails the run (exit 1), so a stack with an AI-exposed action guarded only by its button condition, which passed those commands before, now fails them until a validation or hook covers the field.
- 78eeb8f: feat(mcp): `list_actions` says on an action's own row that its button condition is display-only
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An action's `visible` / `disabled` condition only hides or greys its button; `run_action` does not check it. Only the `list_actions` description said so, once for all actions.
  
  - **`list_actions`.** The full row of an action that declares a condition (`list_actions` asked for it by name) now carries `displayOnlyConditions`: `['visible']`, `['disabled']` or `['visible', 'disabled']`. An agent should read the record, or ask its user, before running such an action on it. The expression itself is not listed, because it can read fields the caller is not shown. An action with no condition, or with a plain `true` / `false`, has no such member. The type is `McpActionSummary.displayOnlyConditions` (optional), and the tool's description names it. No run changes: the same calls are accepted and refused as before.
  - **`action-visible-only-guard`.** When both `visible` and `disabled` of an action read record fields, the warning's `path` is now the action's own path (`objects[0].actions[1]`). It named only `visible` before. With one condition the path is unchanged.
- a77f7aa: fix(mcp): a record read refused by field-level security no longer tells the agent the data "is not recorded", and the aggregate field refusal carries a `userMessage`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  What widens: (a) `@objectstack/spec` `BUILTIN_OPERATION_MESSAGES` gains `aggregate_field_not_readable` (en / zh-CN / ja-JP / es-ES); (b) an MCP record-read refusal answered 403 may now carry the existing `withheldFields` / `withheldFieldsNote` members. Dropping `notRecorded` / `ifNotRecorded` from 403 refusals is not a narrowing: it corrects a false statement (an FLS-hidden field reported as "not recorded"), and removes no capability a caller could rely on.
  
  Before, a member whose `salary` field is hidden by field-level security asked `aggregate_records` for `sum(salary)`, or `query_records` to filter or sort on it. The call was refused `403 PERMISSION_DENIED`, as it should be. But the refusal also carried `notRecorded` and an `ifNotRecorded` sentence telling the agent to say the data is not recorded. The data is recorded; this person may not read it.
  
  - **`query_records`, `aggregate_records`, `get_record`, `get_record_context` (`@objectstack/mcp`).** A refusal the data door answers `403` never carries `notRecorded` / `ifNotRecorded`: a permission refusal says nothing about what is recorded. When such a refusal names a field the caller's own schema lists but may not read (a caller exempt from schema masking, such as the built-in administrator), the refusal names it in `withheldFields`, the read path's member, with a `withheldFieldsNote` that says to call it not visible, never not recorded. A field removed from the caller's schema is still named nowhere. A refusal that is not a `403` (`INVALID_FIELD`, `OBJECT_NOT_FOUND`) carries `notRecorded` as before.
  - **The aggregate refusal (`@objectstack/plugin-security`, and the analytics, approvals and audit gates that answer in its words).** "Field read denied: not permitted to aggregate" now carries a `userMessage` in the caller's language, as the filter and sort refusal already did. The sentence is the new catalog key `aggregate_field_not_readable` (`@objectstack/spec`, en / zh-CN / ja-JP / es-ES), and it names no field. Code, status and `message` are unchanged.
  
  `content/docs/ai/connect-mcp.mdx` now states the one exception to "`describe_object` lists only the fields the caller can read": a caller holding `manage_metadata`, `studio.access` or `setup.access` is served the whole definition on `describe_object` and `GET /api/v1/meta/object/:name` alike (ADR-0106 D4), while their own field permission still decides what they read.
- 48929d6: fix(mcp): `aggregate_records` says in its description what `withheldFields` means
  
  Clause-②: no
  Metadata-protocol: none
  
  A forbidden `aggregate_records` refusal can name `withheldFields`: the fields the call named that field-level security hides from the caller. `query_records` and `get_record` already say in their descriptions that such a field is hidden from the caller, not empty; `aggregate_records` now says it too, in the same sentence.
  
  To keep the open door's `tools/list` the same size, the description no longer lists the date buckets (`day` / `week` / `month` / `quarter` / `year`) or says "over an object". The input schema still lists the buckets as `groupBy`'s `dateGranularity` values. The tool's behaviour and its input schema do not change.
- b2b6721: fix(mcp): the Connect an AI Assistant page fills the content area again instead of a 720px column
  
  Clause-②: no
  Metadata-protocol: none
  
  An `app` page is drawn in a 720px centred column unless its `main` region declares `width: 'full'` (ADR-0167). The Connect an AI Assistant page did not, and its widget lays out the steps beside a 22rem Connected rail, so on a desktop the six assistant tiles were squeezed to a few letters a line. The page's `main` region now declares `width: 'full'`: on a desktop it fills the content area, with the title and description at the body's left edge; below 768px it is unchanged.
- 66abe4e: fix(service-analytics): `query_dataset`'s source line states the row restriction and the date window behind the figure
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Row restriction.** Two people with different row-level access got two totals for one metric, cited by one identical `sourceLine`. The line now ends by saying that the figures cover only the records this caller may see, in the caller's language, when a row-level restriction applied to an object the answer was computed from. A caller nothing restricts is not told so. Platform records that carry a read gate of their own, such as the audit log, are always cited with that sentence, because the gate does not report whom it narrowed. In a deployment that separates organizations, the organization boundary is such a restriction.
  - **Date window.** A window sent as `selection.timeDimensions[].dateRange` narrowed the figure and was not stated. The line now names it by the date's label, with the bounds, preset name or date tokens as sent.
  - **Grouping.** A date dimension sent only as a window was listed under "grouped by", although the answer is not grouped by it. The line no longer says so; `provenance.dimensions` is unchanged.
  - **Schema text.** The description of `QueryDatasetOutputSchema.sourceLine` says what the line is composed from. No key and no accepted value changed.
  - **`@objectstack/mcp`, type documentation.** The comment on the exported `McpActionSummary.unavailable` names the edit permission among the reasons an action is marked. No type and no behavior changed.
- b31205a: fix(runtime,mcp,plugin-approvals,console): four places say what the server does
  
  Clause-②: no
  Metadata-protocol: none
  
  - MCP `list_actions` marks a packaged action an administrator turned off with `unavailable`: `code: 'ACTION_DISABLED'`, and the `reason` on the action's full row, the refusal `run_action` already answered. The action was listed as if it could run.
  - The console's "Saved views for … could not be loaded" warning is taken down when the signed-in console goes away, so after a session ends it no longer covers the sign-in card.
  - The shared-record page names the hidden fields in words ("Internal Notes"), as it names every other field with no label, and no longer by machine name.
  - A decision refused through an approval link is logged as a warning with the request and the reason. The page says only that nothing was recorded.
  
  The query documentation now says where records with no value land in a sort on each database. No metadata changed. Nothing to migrate.
- 3228c7a: fix(mcp): a record read of an object name that only lacks its package prefix names the object the caller can see, instead of saying the data is not recorded
  
  Clause-②: no
  Metadata-protocol: none
  
  An agent that asked `query_records` for `invoice`, where the object is `billing_invoice`, was refused `OBJECT_NOT_FOUND` with an `ifNotRecorded` sentence telling it to say that this data is not recorded. It then told the user that the app holds no such data.
  
  - **`query_records`, `aggregate_records`, `get_record`, `get_record_context`.** When the caller can see an object whose name is the sent one with a package prefix, the refusal's `error.message` now names it and asks for the full name, and `notRecorded` / `ifNotRecorded` are left out. Up to five matches are named, shortest first; past that the message points at `list_objects`. The code and status are unchanged. The added sentence is written in the languages `ifNotRecorded` is (English, Simplified and Traditional Chinese, Japanese), chosen the same way.
  - **What it may name.** Only names `list_objects` lists to that caller. When the only match is an object the caller may not see, the answer is the same as when there is no match.
  - **What stays.** A name with no such match, and a field the object does not have, are answered with `notRecorded` / `ifNotRecorded` as before. So is a name whose lookup in the caller's listing fails.
- c028a68: fix(runtime): `list_actions` lists a flow's list input as an array and its object input as an object
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A flow action that declares no `params` lists its flow's inputs over MCP. An input of type `list` or `object` that no screen field collects was listed as `string`. The run takes the value as it is sent, so an AI caller that followed the list sent text, and a flow that loops over the list or reads a key of the object failed with `FLOW_FAILED`.
  
  - Such a `list` input is now listed as `array` and an `object` input as `object`, unless it declares an `objectName`: then it takes a record id, and the changeset `46717-list-actions-names-first` says how it is listed. What the list or the object holds is not described, because a flow variable does not declare it.
  - An input that a screen field with a type collects is listed by that field's type, as before. An action's own declared `params` are listed by the value they take; the changeset `46717-action-param-list-types` says how.
  - The `type` of `FlowInputParamSummary` (`@objectstack/runtime`) and `McpActionParamSummary` (`@objectstack/mcp`) can now be `'object'`. Code that switches over every value of it needs a case for that word.
- 3dcc5fc: feat(service-datasource): importing a remote table can state whose rows it holds, over the API, the MCP tool and in Studio
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Under the `isolated` and `group` tenancy postures every external object states its organization scope (ADR-0015 §10), and the server refuses to start with one that states none. An import had no way to say it, so an administrator who imported a table in Studio had to save the object again as metadata.
  
  - **`organizationScope` on the import.** `ImportObjectOpts` (`@objectstack/spec/contracts`), `POST /api/v1/datasources/:name/external/tables/:remote/import` and the MCP `import_object` tool take one new optional key. `'shared'`: every organization reads the same rows; the object is saved with `tenancy: { enabled: false }`. `{ column }`: the remote column that holds each row's organization id; it is imported as the object's `organization_id` field, so a member reads only their own organization's rows.
  - **A shared import of a table that has its own organization column now says so.** The import saves what was stated and names that column in its `review`. A listed remote table (`RemoteTable`) carries it as the new optional `organizationColumn`, and Studio names those tables when "Shared" is picked, before anything is imported.
  - **Refused, never dropped.** A column that is not among the imported ones, a `rename` that gives that column another name, and a value that is neither form answer 400 `EXTERNAL_IMPORT_ERROR`, and nothing is saved.
  - **Studio asks.** Where the deployment keeps its organizations apart, the import dialog, "Import selected" and "Sync objects" ask whose data it is, with nothing preselected, and import once it is answered. Under the `single` posture nothing is asked and the request is unchanged.
  
  An import that leaves the key out saves the same definition as before. Where the server refuses it for stating no organization scope, the refusal names the key.
- 9822696: A form answer that is sent twice is no longer taken as the answer to the next form of the flow.
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A repeated click, a retry after a lost response or a second browser tab can send one answer twice. The first moved the run on, and the second was taken by whatever form the run showed next: a field of the same name got the earlier form's value, and a confirmation with no fields was confirmed by nobody when the answer carried no values. An answer can now name the form it is for, and it is refused once the run has left that form.
  
  - **REST.** `POST /api/v1/automation/:name/runs/:runId/resume` takes an optional `screenNodeId`, the `nodeId` of the `screen` the run was answered with. When the run shows another screen, or none, the answer is `409 RESUME_IN_PROGRESS`, nothing is stored and the run stays where it is. A batch whose item is still paused answers `409 RESUME_CHILD_PENDING`, as before. An empty string, `null` or a value that is not text is `400 VALIDATION_FAILED`.
  - **Console.** It sends the id with every step. A tab still on an old step shows the current one, empty, with a notice that the earlier submission went through.
  - **`@objectstack/client`.** `automation.resume` takes `screenNodeId` beside `inputs`. Pass `screen.nodeId` with every answer: the client keeps no screen between calls, so it does not add the id itself.
  - **MCP `resume_run`** takes `screenNodeId` and asks the agent for it on every call. A bridge of your own receives it in the second argument of `McpActionBridge.resumeRun`.
  - **In process.** `ResumeSignal.screenNodeId`, for code that calls `resume` on the automation service.
  
  A resume without the id is accepted as before, so clients of your own keep working, and keep the old behaviour until they send it.
  
  A server older than this release refuses the new key as unknown (`400 VALIDATION_FAILED`) and leaves the run paused. Update the server before a client that sends it. While two releases of the server run side by side, a console page of the new one can meet that answer from the old one: it shows the refusal and keeps what was typed, and trying again works once the old one is gone.
  
  **The protection needs different node ids in a flow and in the flows it calls.** The id names a form by its node id alone, so a late answer is still taken by the next form where that form has the same id. Studio names the nodes of every flow `node_1`, `node_2` and so on, so two flows drawn there share ids until the author changes one: give such forms ids of their own. Also not covered: a flow that comes back to the same form, and the same flow called a second time.
  
  Not judged: a run whose pause was restored and which keeps the result of the flow it called. It goes on with that result as before, and stores nothing of the answer.
- 3416b8f: fix(spec,core,service-analytics,mcp): a choice field filtered by a value that is none of its options says so on the answer
  
  Clause-②: yes
  Metadata-protocol: added
  Skills-docs: follow-up #45538
  
  An AI assistant that filtered a choice field by an option's label (`"Closed Won"`) instead of its stored value (`closed_won`) got a normal-looking answer: a count of 0, or with `$ne` a count of every record. `query_dataset`, `query_records`, `aggregate_records` and the preview of `delete_records` now add two members to such an answer:
  
  - `notAnOption`: one entry per field, with each value that is none of the field's options and, where the value names exactly one option, its `storedValue`. Where a value names none, the entry also lists the field's `options`, at most 20, with `truncated: true` when there are more.
  - `ifNotAnOption`: one sentence on what to do, in the caller's language (English, Simplified and Traditional Chinese, Japanese).
  
  It is a note, not a refusal. The filter runs as sent and the figures do not change, because stored records may still hold a value the field no longer offers. Both members are absent when every value is an option, and a field the caller may not read is never named. A condition nested on a related record is not read. The confirmed `delete_records` call carries no note, only its preview does.
  
  `@objectstack/spec` exports `NotAnOptionSchema` and the type `NotAnOption`, and `@objectstack/core` exports the shared reading (`filterValuesNotAnOption`, `notAnOptionMembers`). These are members of an answer: there is no new key to write in an app's metadata, and nothing to change on upgrade.
- 69d749a: docs(skills): the ask skill says what to do when a filter value is no option of its field, and stops answering from another place
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack-ask`, which `GET /mcp/skill` also serves, gains four rules:
  
  - **A choice field is filtered by its stored value in a metric query too.** The rule stood in the object-query step only. It now stands once, for `selection.runtimeFilter` and for `where`.
  - **`notAnOption` on an answer.** `query_dataset`, `query_records` and `aggregate_records` note a filter value that is none of the field's options and send `ifNotAnOption` beside it. The skill tells the assistant to do what that text says before it reports any figure from the answer, so a filter written with an option's label no longer ends in "0 deals won".
  - **A platform object that records another thing is not the app's record.** When the app's accounts are not listed, the assistant says it cannot see them. It does not count `sys_user`. Tasks and notes are still answered from `sys_task` and `sys_note`, unless the app lists a task or note object of its own.
  - **A field the question names and the object does not list.** The assistant says the data it can read does not record it, and that it may be hidden. It does not answer from a field that records another fact: a reason is not a note. A field that records the thing asked about under another label still answers. `withheldFields` is named for `aggregate_records` as well, and no other field answers in the hidden one's place.
  
  The file pays for part of the new text by deleting the sentence it now says once, and grows by the measured rest. Six eval cases cover the new text.
- 3ebd94c: fix(spec,service-analytics,mcp,runtime): the filter of a metric answer names a field that no dimension reads
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  Skills-docs: none — `skills/objectstack-ask` cites the answer's `sourceLine` as given, which stays true; no skill page lists the members of `provenance`
  
  A metric answer named a field of its filter only where a dimension of the dataset reads it, or where the field stores several values. Any other field kept its internal name, and a select value of it its stored code, in `sourceLine` and under "How this was computed": `sync_status: synced`. `query_dataset` now lists such a field in `provenance.filterFields` under its own label, with the options the filter compares, in the caller's language: `Sync Status: Synced`. A field of a related record is named by the labels along its path, joined by a dot.
  
  The label and the options come from the object as the caller is served it, so a field the caller is not served stays as sent, as does one whose dimension the caller may not use. A field is named only to a caller who may read it and filter on it. A field whose label would read as another field of the filter keeps its name, and no longer takes the label from the other one.
  
  `readFieldLabel`, which a host hands `AnalyticsService.datasetTools`, may answer one more member, `options`: the field's select options, labelled for the answer's locale. A host that leaves it out has the values named by the declared options. Nothing to change on upgrade.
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
- 1567efd: feat(storage): an organization can keep people who only view a record from downloading its files
  
  Clause-②: yes
  Metadata-protocol: added
  
  Nothing changes until a distribution registers the `file-download-control` service and an administrator turns the restriction on. The open edition registers none: whoever may read a file may download it, as before.
  
  - **The restriction.** Where it applies, a person who only views a record is refused by `GET /storage/files/:fileId` and `/url` with the new code `FILE_DOWNLOAD_NOT_PERMITTED` (403). Whoever may edit the record, the uploader and the platform administrator download as before. A file filed with an approval decision follows the record under approval. So do the files of tasks, notes and mail, by rules of their own (#46397). Files no business record holds, other platform objects' files and `public_read` files are not affected.
  - **Seeing the file.** For those people the preview doors also answer a PDF, picture, plain text, audio or video file itself, to be shown in place, and `/preview/url` a CSV or SVG, and a picture still loads in an `<img>`. An API key alone is refused.
  - **AI assistants** read the content for such a person and get no download link; the notes of `read_file` no longer point to a link that is not there.
  - **Copies.** A file one may only view cannot be put on another record. The refusal's sentence changed for every caller: "it is not a file you can open, or it is one you can only view".
  - **`GET /auth/me/permissions`** answers `fileDownloadsRestricted: true` when the caller's organization restricts downloads, and has no such key otherwise.
  - **New in `@objectstack/spec/contracts`**: `FILE_DOWNLOAD_CONTROL_SERVICE`, `IFileDownloadControlService` and `FileDownloadControlQuery`, and the optional `IFileAccessDelegate.downloadBasis`: the business records a platform object's row is about.
- 82e1377: feat(objectql,service-datasource)!: a create in an external table brings the key that nobody else makes
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none (no published skill teaches `required` on an `id`; `content/docs/data-modeling/external-datasources.mdx` carries the rule and is updated here)
  
  An external table can be keyed by a value only its users know, such as an order number. A create without one was stored with an id the platform made up, so a wrong order number stood in the customer's table. `required: true` on the field `id` said that the key is needed, and nothing held it.
  
  - An import now asks the database who makes the key of a new row. Where nobody does, it saves the field `id` with `required: true`: a number key that the database does not fill, and a text key with a name of its own such as `order_no`. A uuid key, a key the database makes, and a text key that is itself called `id` stay as they were.
  - An object imported before keeps what it says, also when its table is imported again. The page "External datasources" says how to ask for the key there.
  - A key that is already taken is refused with `field: "id"`, the object's field, where the answer named the remote column `order_no`. The same holds for every column that `external.columnMap` gives another name. MySQL names only the index, so there the answer still has no `field`.
  - An introspection of a SQL datasource says who makes a new key, as `newKeyMaker` on each table with a key of one column: `database`, `uuid` or `none`.
  - The MCP tool `import_object` no longer promises a review entry for a key that is already called `id`.
  - An edit form keeps the key locked whenever it is not a create form, by the same test the form itself uses.
  
  **BREAKING** for objects imported from now on, and for an external object that already declares `required: true` on `id`: a create without a key is refused with the field named.
  
  - FROM: `POST /api/v1/data/erp_orders { "title": "New" }` answers 201 and stores a made-up key, or fails in the database.
  - TO: it answers `400 VALIDATION_FAILED` with `required` on the field `id`, before anything reaches the database. Send the key: `{ "id": "SO-1003", "title": "New" }`. `null` and an empty text count as none.
  - A file import makes no id for such a row and reports the same reason on it, in a dry run too. Bring the key in the file.
  - Where the platform's own id is the right key, remove `required` from `id`.
  
  An update is not asked for the key. The `id` of an object the platform stores is not affected, whatever it declares.
  
  <!-- adr-0087: registered external-id-required-held-on-create -->
- 874b620: fix(service-datasource): an imported external table whose key is not named `id` can be opened, edited and written
  
  Clause-②: no
  Metadata-protocol: none
  
  An import of a table keyed by, say, `order_no` answered 201 with nothing to review, and then no record of it worked: every row listed `id: null`, a read of one answered 400, an edit 403 and a create 503. Measured on SQLite, PostgreSQL 16 and MySQL 8.0, for a text, number, generated and uuid key.
  
  - A key of one column is now saved as the field `id`, through `external.columnMap`, and keeps the column's own name as its label. The `review` says so. This holds for every way to import or draft a table: Studio, the REST routes, the MCP tool `import_object` and `os datasource introspect`. A draft's `primaryKey` then reads `['id']`.
  - Nothing is mapped by guess. For a key of several columns, a table with no key, or a table where another column is `id` already, the `review` names the table, the reason and what to do.
  - Your own `rename` always wins. A script that imports such a table and reads the field `order_no` can keep it with `rename: { order_no: 'order_no' }`.
  - An object imported earlier keeps its fields. The `review` of a repeated import says how to repair it, and so does the page "External datasources".
  - What stays: a record created without a key on a text key column, `order_no` included, is stored with a value the platform makes. Send the `id` on a create where the key means something, as an order number does. A number key that the database does not fill needs one too. Without it the create is refused or fails on PostgreSQL and MySQL, and nothing is stored. SQLite takes text in any column but an `INTEGER PRIMARY KEY`, so there a `bigint`, `numeric` or `date` key is stored with the platform's text as well.
  - The sync wizard names the synced object's field as before (`order_no`). OData datasources are unchanged: their driver already answers the entity key as `id`.
- b56916a: fix(mcp): `validate_expression` refuses a choice field compared with an option's label, as the save does
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: an MCP client or agent that checks a validation rule or a flow condition with `validate_expression` before it saves it.
  
  - **Before:** `record.stage == 'Closed Lost'`, where the option's stored value is `closed_lost`, answered `ok: true`, and the save then refused the rule or the flow (`validation-condition-option-label`, `flow-condition-option-label`).
  - **Now:** the tool answers `ok: false` with the save's own refusal: the rule id as `code`, and a message that names the value to write. It does so for a validation rule, whatever its `severity`, and for the start, edge and `decision` conditions of a record-triggered or time-relative flow.
  
  The tool now asks every rule the save runs on an object or a flow and gives what each says because of the expression, so a rule added to the save reaches the tool without a change to it. (One limit, which no rule meets today: a rule about a constant condition is not heard when the expression is `true` itself.) One more finding arrives with this: the warning `flow-time-relative-antipattern`, on the start condition of a record-triggered flow that tests a date for equality. It leaves `ok` as it was. The two warnings on a stored field's `expression` now carry their rule id as `code`.
  
  Without `startCondition`, a flow condition is judged both as the start condition and as a condition after it, and gets the findings of either position, warnings as well as refusals. So `record.due == today()` on an edge or a `decision` of a record-triggered flow gets `flow-time-relative-antipattern` there, which the save gives only at the start condition. For an edge or a `decision` condition, pass the flow's `startCondition`, or `'true'` where the flow has none: the answer is then the save's. The input's description, the served skill text and the Console's copy of that text say so.
  
  In `@objectstack/lint`, `judgeAuthoredSiteExpression` returns these findings with their rule id as `rule`.
- db66fab: feat(spec,service-automation,mcp): a flow run that succeeds says at the top level which records were refused
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A `create_record` step with a list goes on past a record the platform refuses, so a run could answer `success: true` with none of its records stored, and only the step's output variable said so. The run's answer now carries `refusedWrites` beside `success`:
  
  ```json
  {
    "success": true,
    "refusedWrites": [
      { "object": "asset_loan", "total": 1, "written": 0, "refused": 1,
        "first": { "code": "VALIDATION_FAILED", "message": "Name must be at most 20 characters" } }
    ]
  }
  ```
  
  - **One entry per object**, with the counts of all its steps and the first refusal's reason (`code` and `message`, and `userMessage` where the refusal has a text for the user). Called flows (`subflow`, `map`) add theirs. The key is absent when nothing was refused.
  - **The run's outcome does not change**: `success`, `status`, `summary` and `output` are what they were.
  - **Every way to start or resume a run answers it**: the action, trigger and resume routes, a flow behind an endpoint, and MCP. Each step in the run log has its own.
  - **MCP `run_action` and `resume_run`** add a second text block that tells the assistant to say what was not saved, and why. The first block is unchanged.
  - **After a pause, the last answer covers the whole run**, so whoever resumes it can read why a record from before the pause was refused.
  - **A run that ends `refused`** (an `end` node with `outcome: 'refused'`) now carries `droppedFields` too, by the same rule as a completed one.
  
  An absent key does not prove that no write was refused. A refusal that failed its step and that the flow handled (a `fault` edge, `try_catch`, `continue_on_error`) is counted in `summary.failed`, as before.
  
  A flow needs no change. A caller that shows the answer to a person should show this too.
- cac5fed: fix(runtime): `list_actions` lists an action's list and object params as what they take, and a list sent as JSON text is told what to send
  
  Clause-②: no
  Metadata-protocol: none
  
  MCP `list_actions` listed every param type it did not name as `string`, and never read `multiple`. An AI caller that followed it sent the lines of an order as a JSON string.
  
  - **What each param is listed as.** On an action's full row, the `type` of a declared param now follows the value its field type takes when the action runs. `repeater`, `vector` and a `multiple` `lookup`, `user`, `select`, `radio`, `file` or `image` are listed as `array`; `address`, `location`, `composite` and `record` as `object`; `progress` and `summary` as `number`. All of these were listed as `string`. A param bound to a field takes the field's type and `multiple`.
  - **`objectOverride`.** When the action's own object has a field of the same name as the other object's, the run checks the value against the own object's field. The row's `type`, `enum` and `required` now come from that field too; they came from the other object's field. The label and the help text still come from the other object's field. Where there is no such own field, or the caller may not read it, the whole row describes the other object's field, as before.
  - **`json`.** It takes any JSON value, usually a list or an object, so it is listed as `object`, and its description ends with `JSON list or object: send the value itself, not its text`.
  - **What a list holds.** The description of a list of references ends with `List of record ids`, of files with `List of file ids`, of a `repeater` with `List of objects`, of a `vector` with `List of numbers`, and a `location` with `Object with lat and lng`. The param's own label and help text stay in front. The object a reference points at is not named.
  - **Flow inputs** listed by `summarizeFlowInputParams` read the same types, so an input of type `json` is listed as `object` with the same words.
  - **The refusal.** When the run refuses a declared param because it takes a list or an object and got another JSON type, the code and the status are as before, and the message now ends with what to send, for example `Send a list of objects`. When the value was the JSON text of that list, it adds `the list itself, not its JSON text`.
  - **`@objectstack/mcp`.** Only the description of `McpActionParamSummary.type` changes: it said that `'object'` is only ever a flow input.
  
  This refuses no value that was accepted, and converts none. What an AI caller's text on a `json` param is answered with is in the changeset `46717-list-actions-names-first`.
- c79f946: fix(mcp,runtime)!: `list_actions` answers a short row per action and the full row of one asked for, and `run_action` refuses a list or an object sent as text to a `json` param
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value, export or stored row changes; what narrows is the answer the MCP list_actions tool gives with no arguments, which one more call completes, and one param value an AI caller sends, neither of which has a stored form to rewrite -->
  
  **BREAKING** for a caller that reads a member of a `list_actions` row other than those below, and for an AI caller that sends a `json` param as text. No switch restores the old list.
  
  An MCP client keeps only so much of one tool answer in the conversation. With no arguments `list_actions` answered an administrator 39 to 46 KB on the example apps, most of it the platform's own actions, so the agent lost the app's actions among them. The same list is now 14 to 16 KB there, and a test holds the example apps to 16 KB. It grows with an app's own actions: 100 of them with 300 characters each answer about 42 KB.
  
  - **`list_actions` with no arguments.** FROM the full row of every action, in indented JSON, TO a short row of every action, in compact JSON: `name`, `objectName`, `namespace`, `description` (the label where there is none), `params` as names, `unavailable` as its `code`, `requiresRecord` and `requiresConfirmation` only when true, and `face` only when another row has the same name. The app's own actions come before the platform's, and `note` says how to get the rest. No action is dropped. The description of an action the platform's own packages declare stops after a whole sentence when it is over 300 characters, and ends in ` …`; its first sentence is always whole. An app's description is never cut, also not on an action the app declares on a `sys_*` object. An action whose package the server cannot tell counts as the app's.
  - **The full rows.** `list_actions` now takes `actionName` (a name or a face), `objectName` and `namespace`, and answers the full rows of the actions they name, as before this change. A caller that needs `label`, `type`, `operation`, `face`, `aiExposed`, `displayOnlyConditions`, a param's `type`, `required`, `description` or `enum`, or `unavailable.reason` asks for them there.
  - **One address, one answer.** Asked for an action by name, `list_actions` and `run_action` give the same answer: what `run_action` refuses for the caller whatever the call carries, `list_actions` refuses in the same words, so asking for an action says nothing that running it would not. The one exception is an action with no handler, which `run_action` finds out by running; `list_actions` runs nothing and answers its own `404` `RESOURCE_NOT_FOUND`. An object or a namespace with no listed action answers `404` `RESOURCE_NOT_FOUND`, whether or not it exists.
  - **`json` params, for an AI caller.** FROM handing the JSON text of a list or an object to the action as text TO refusing it `400` `VALIDATION_ERROR`: `Action param "lines" (json): Invalid input: expected array, received string. Send the list itself, not its JSON text`. It holds for MCP `run_action`, for a tool record, and for a host's `dispatchAction` under `posture: 'ai'`. Way out: send the value itself. Any other string is still accepted, REST `/actions` is unchanged, and the text is never parsed for the caller. It is asked of the params an action declares; the inputs of a flow whose action declares none reach the flow as they are sent, as before. `OS_ALLOW_LAX_ACTION_PARAMS=1` turns this refusal into a warning, as it does every other refusal of a param. A call that was waiting for a person's approval with a list as text when the server was upgraded is refused the same way when it is approved: send it again with the list itself.
  - **A flow input that is a record id.** An input variable that declares an `objectName` takes the id of one record, and the run refuses a list or an object there. One of type `record` or `object` was listed as `object`, and one of type `list` as `array`. It is listed as `string` now, with `Record id` in its description, whatever its data type says; one of type `number` keeps `number`. The object is not named. `summarizeFlowInputParams` (`@objectstack/runtime`) answers the same.
  - **`ai.paramHints`.** What an action's author wrote for the model about a param is on the full row: its `description` in place of the param's label and help text, its `enum`, where it holds text, in place of the options. Nothing in the open edition read them before.
  - **The platform's texts.** The descriptions an AI caller reads for `ban_user`, `delete_sso_provider`, `remove_member`, `leave_organization` and `approval_recall` say what the action ends for good, or changes back, in their first 300 characters, so the short row says it. What the actions do is unchanged, and so is every question the Console asks a person.
  
  For a bridge implementer: `McpActionBridge` gains the optional member `refuseUnlistedAction(name, { objectName?, namespace? })`, which throws what `runAction` would throw for that address and runs nothing. The runtime's bridge supplies it. Without it such a request is answered `404`. `McpActionSummary` gains the optional `platformOwned`, `true` on an action a platform package declares: `list_actions` sorts and cuts by it and does not answer it. Without it every action is the app's, whole and in the order the bridge gives. `validateActionParams` (`@objectstack/spec`) takes `refuseJsonText`, off by default.
  
  The served `SKILL.md`, and the Console's download of it, describe the two steps.
- f0c3a97: fix(objectql)!: a query names only fields its object declares
  
  A `where`, `orderBy`, `groupBy`, aggregation operand, aggregation `filter` or
  aggregate `orderBy` name must be a field the object declares — its `fields` map,
  plus `id`, `created_at`, `updated_at`. A name that is none is refused before the
  driver runs: `INVALID_FIELD` / 400, and a sort position `INVALID_SORT` / 400 —
  the code the engine's own sort door already answers. The engine read path and
  the REST data door decide a name through one shared field-set resolver
  (`@objectstack/spec/data`), so the two answer alike. The rule holds at every
  `$and` / `$or` / `$not` level with no depth limit, and it covers a write by
  condition (update / delete by filter) and each `expand` entry's own condition,
  judged against that entry's target object.
  
  Narrowing. The aggregate field-level-security gate judges each aggregation's own
  `filter` and the aggregate's `orderBy` by the caller's field rights, as it
  already judges the aggregate's members. An aggregate `orderBy` that names an
  aggregation alias equal to a field the caller may not read stays refused.
  
  BREAKING. FROM: a query, hook, flow or saved filter could name a field the
  object does not declare in `where`, `orderBy`, `groupBy` or an aggregation, and
  the answer depended on the door: `INVALID_FILTER` / 400, `INVALID_SORT` / 400 or
  the analytics read path's own code. TO: one answer everywhere, before the
  driver: `INVALID_FIELD` / 400, at a sort position `INVALID_SORT` / 400. A read
  scope that names such a field is refused as `READ_SCOPE_COMPILE_FAILED` / 500,
  the name in the operator's log only. The refusal binds every caller, a system
  context included. An aggregation `filter` or an aggregate `orderBy` on a field
  the caller may not read is refused by the aggregate field-rights gate. The MCP
  data tools refuse an object held with no readable field schema. Fix: name a
  declared field of the object (its `fields` map, or `id` / `created_at` /
  `updated_at`) — correct a stale or mistyped name, or declare the field; for an
  object with no readable field schema, declare its fields; for an aggregate,
  order or filter it on a field the caller can read. A by-id read or write
  (`where: { id }`) is unaffected, and `os validate` reports such a name in a
  metadata-authored query (a saved filter, a view's filter) at authoring time so
  it is caught before deploy.
  
  - An object that declares a field schema is judged by it, external-datasource
    objects included. An object the registry holds with no readable field schema
    at all cannot have a name checked against its columns, so the MCP data tools
    (`query_records`, `get_record`, `aggregate_records`) refuse it for a
    non-system caller, after the disabled-package and exposure verdicts; a name
    the registry does not hold is left to the engine, which answers its existence
    (`OBJECT_NOT_FOUND` / 404). A route that names its object in its own
    declaration, such as a custom endpoint, is unaffected. The refusal is one
    shared check (`@objectstack/core`) both MCP transports raise.
  - The sign-in adapter (`@objectstack/plugin-auth`) names the sort column as the
    object declares it: a read whose sort key comes from the auth library is
    ordered by the column the object's schema maps that key to, so it names a
    declared field like every other read.
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  Skills-docs: updated here
  Security-touching: yes
  
  <!-- adr-0087: not-required (no-migration-prescription) this refuses a query that names a field its object does not declare, at the engine read path; it retires no authorable property, exported symbol or type, so there is nothing for an upgrade channel to transform and no migration prescription to register -->
- 33e8b13: fix(mcp)!: the MCP delete tools refuse an AI service account acting on nobody's behalf
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the answer the MCP delete_record and delete_records tools give an AI service account acting for itself, a runtime call with no rewritten form -->
  
  **BREAKING** accept-set narrowing of the MCP `delete_record` and `delete_records` tools, for an AI service account acting for itself only. No switch restores the old behaviour.
  
  ADR-0151 D3 rule 3 (an AI service account never confirms for itself) now holds at both MCP delete tools, on the HTTP and the stdio transport. A call from an AI service account acting for no person (`principalKind: 'agent'`, no `onBehalfOf`) is refused whatever it sends, `confirm: true` included: `428 ACTION_CONFIRMATION_REQUIRED` with `details.reason: 'service_account'`, the refusal `run_action` gives such an account, and nothing is read or deleted. `delete_records` answers it with no `preview`. Both tools' descriptions and the served `SKILL.md` (and the Console's download of it) say so.
  
  Unchanged: a person, and an agent acting for a person, keep the `confirm: true` gate as before; REST `DELETE /api/v1/data/...` is outside it, for the account too.
  
  For a bridge implementer: `McpDataBridge` gains the optional member `callerPrincipal()`, answering the admitted principal's `principalKind` and `onBehalfOf` (`McpCallerPrincipal`, exported). The runtime's HTTP bridge and the stdio bridge supply it. The delete tools fail closed without it: on a bridge that omits it, or answers `undefined`, both refuse every call `501 NOT_IMPLEMENTED` and delete nothing.
  
  An unattended job that deleted records over MCP on an AI service account's key is now answered with that refusal: a person deletes the records, or an agent acting for that person (an OAuth-connected client) deletes them with `confirm: true`.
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
- b046d89: fix(metadata-protocol,runtime,service-automation,mcp,service-analytics)!: a stored metadata table's body and content-hash columns are not evaluated, from whichever object a query reaches the table
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none — no metadata key, accepted value or served document changes; what narrows is which queries are answered.
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed and no stored row is rewritten; what narrows is which queries are answered, and a query has no stored form to convert -->
  
  **BREAKING** narrowing of queries: a query of any object that reaches `sys_metadata` or `sys_metadata_history` through a reference field, and names there the body column (`metadata`), a content-hash column (`checksum`, `previous_checksum`) or the history's `change_note`, is refused with `INVALID_FIELD` (400), as a query of the table itself by those columns is. No switch restores it. Name a scalar column of the stored table in the condition instead (`type`, `name`, `state`), or read the item with a query of its own.
  
  **The stored metadata tables' body and content-hash columns are not evaluated**: one rule at every door, from whichever object the query starts.
  
  - **Who this reaches.** No object that ships with the platform declares a reference field into either table, and `os validate`, `os build` and the object save door refuse one. It reaches an object that a plugin registers with the engine in code.
  - **The answer.** The refusal names the stored table as its `object` and the column as its `field`, and its message names the place in the query. A column counts as named wherever the query reads it, at any depth. A query that reaches through more than 8 related objects is refused with `INVALID_QUERY` (400); the engine answers 3.
  - **Every door.** The data API, a host handler's and a body's queries and the automation record nodes (each a read, and an update or a delete by condition), the MCP data tools and analytics queries give the same answer for the same query.
  - **Unchanged.** A condition by a scalar column of a stored table, on the table or through a reference field, is answered as before. The stored rows are unchanged; this is a rule of the read.
- 5ba727d: feat(spec): a registry tool's execution context says whether a person or an agent is acting
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `ToolExecutionContext` gains two optional members beside `actor`: `principalKind` and `onBehalfOf`, in the same words and value sets as `ExecutionContext.principalKind` and `ExecutionContext.onBehalfOf`. A consumer whose rule depends on who is acting (a person, an AI service account acting for itself, or an agent acting for a person) reads the kind there instead of re-deriving it from the actor's id; a context that has an actor and no kind is one whose producer did not say, never a person by default.
  
  `@objectstack/mcp`: the stdio bridge (`OS_MCP_STDIO_API_KEY`) now writes `principalKind` on every registry tool call that has an actor, from the kind the key's context carries (a person's key `'human'`), and `onBehalfOf` when the context carries one. An AI service account's key is `'agent'` with no `onBehalfOf`. Both are copied only when the host context carries them, never defaulted, so the values are the ones the tool-call interceptor's principal already reports for the same call. Nothing else in the context changes, and a registry that ignores the new members runs exactly as before.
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
- Updated dependencies [31b4f79]
- Updated dependencies [c75e85c]
- Updated dependencies [66e3236]
- Updated dependencies [2477b84]
- Updated dependencies [d156225]
- Updated dependencies [a6e397f]
- Updated dependencies [d64c775]
- Updated dependencies [1d6694e]
- Updated dependencies [49ebb32]
- Updated dependencies [e460caf]
- Updated dependencies [0c7959c]
- Updated dependencies [c26b3c6]
- Updated dependencies [da8d751]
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
- Updated dependencies [7dd7de8]
- Updated dependencies [97ca42c]
- Updated dependencies [65a3ada]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [f93438b]
- Updated dependencies [8dd4f6d]
- Updated dependencies [a7abd48]
- Updated dependencies [0a47c5a]
- Updated dependencies [776182d]
- Updated dependencies [8863221]
- Updated dependencies [dc639a1]
- Updated dependencies [1173b82]
- Updated dependencies [019209c]
- Updated dependencies [306f882]
- Updated dependencies [4f02fdf]
- Updated dependencies [f5090f7]
- Updated dependencies [62c7d13]
- Updated dependencies [262f3d2]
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
- Updated dependencies [b9e92a9]
- Updated dependencies [7d8a50a]
- Updated dependencies [df9fddd]
- Updated dependencies [1555f9c]
- Updated dependencies [142f598]
- Updated dependencies [bb7c9d5]
- Updated dependencies [ec9d781]
- Updated dependencies [b943379]
- Updated dependencies [ad6f17c]
- Updated dependencies [3660fd5]
- Updated dependencies [e351710]
- Updated dependencies [95b6441]
- Updated dependencies [e6cb116]
- Updated dependencies [2aabcde]
- Updated dependencies [c579b87]
- Updated dependencies [8d116fc]
- Updated dependencies [877dec7]
- Updated dependencies [160e342]
- Updated dependencies [b2ba440]
- Updated dependencies [cd1ebf5]
- Updated dependencies [db1cb3f]
- Updated dependencies [0dce3b2]
- Updated dependencies [ce61bd0]
- Updated dependencies [473dc1c]
- Updated dependencies [4f13eb9]
- Updated dependencies [9cec8fd]
- Updated dependencies [1645420]
- Updated dependencies [896a77f]
- Updated dependencies [b6832cf]
- Updated dependencies [b3f4664]
- Updated dependencies [d656f97]
- Updated dependencies [e616fe4]
- Updated dependencies [b9c24da]
- Updated dependencies [17268d4]
- Updated dependencies [a22d4ee]
- Updated dependencies [103c54b]
- Updated dependencies [83697e6]
- Updated dependencies [ead82c3]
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
- Updated dependencies [4c861da]
- Updated dependencies [6cb499d]
- Updated dependencies [bdda6cc]
- Updated dependencies [e7d8393]
- Updated dependencies [52779b6]
- Updated dependencies [3918944]
- Updated dependencies [0fb3ab7]
- Updated dependencies [e01dbc4]
- Updated dependencies [6ac6bc0]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [5edf1d2]
- Updated dependencies [a2a26ab]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [1fd9f3a]
- Updated dependencies [f00e443]
- Updated dependencies [ffe79a2]
- Updated dependencies [43d8b41]
- Updated dependencies [a509018]
- Updated dependencies [da58113]
- Updated dependencies [7a1efc8]
- Updated dependencies [b9e6c45]
- Updated dependencies [f24b710]
- Updated dependencies [1e528d0]
- Updated dependencies [969f716]
- Updated dependencies [a1a6ef7]
- Updated dependencies [29f54dd]
- Updated dependencies [05a5cfc]
- Updated dependencies [f28aecc]
- Updated dependencies [8c1b17e]
- Updated dependencies [ea8651b]
- Updated dependencies [a8e3037]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
- Updated dependencies [049557b]
- Updated dependencies [5cebb41]
- Updated dependencies [c979ba5]
- Updated dependencies [da53019]
- Updated dependencies [0aaa3a4]
- Updated dependencies [0d1ff1d]
- Updated dependencies [9c40ffc]
- Updated dependencies [88ea89f]
- Updated dependencies [171530a]
- Updated dependencies [5ea6c4c]
- Updated dependencies [476ab74]
- Updated dependencies [94650e7]
- Updated dependencies [bf49cae]
- Updated dependencies [d6991bd]
- Updated dependencies [b03a7df]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [577b3b0]
- Updated dependencies [5092b5b]
- Updated dependencies [2b81ead]
- Updated dependencies [63c5587]
- Updated dependencies [439bde1]
- Updated dependencies [d9fd5a4]
- Updated dependencies [2db81e2]
- Updated dependencies [7949539]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [6f8b480]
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
- Updated dependencies [2441a7a]
- Updated dependencies [9e0685d]
- Updated dependencies [7501e72]
- Updated dependencies [61f5eee]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [394c4bb]
- Updated dependencies [11cb717]
- Updated dependencies [f5a9bd6]
- Updated dependencies [f2883d1]
- Updated dependencies [dd3c79a]
- Updated dependencies [d5665c3]
- Updated dependencies [103b16a]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [eeccdaf]
- Updated dependencies [7097146]
- Updated dependencies [c245405]
- Updated dependencies [5042ee7]
- Updated dependencies [e684348]
- Updated dependencies [c3a8421]
- Updated dependencies [595f07b]
- Updated dependencies [76a5e67]
- Updated dependencies [c592db6]
- Updated dependencies [ecacb34]
- Updated dependencies [092fcd5]
- Updated dependencies [f15fe5b]
- Updated dependencies [15a0e9e]
- Updated dependencies [945a6b7]
- Updated dependencies [6e3ab95]
- Updated dependencies [78eeb8f]
- Updated dependencies [045a0b9]
- Updated dependencies [746a64b]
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
- Updated dependencies [c1e90ad]
- Updated dependencies [287ecd6]
- Updated dependencies [da69403]
- Updated dependencies [f12bc7b]
- Updated dependencies [cc2adeb]
- Updated dependencies [37fee99]
- Updated dependencies [4c89bcd]
- Updated dependencies [4502342]
- Updated dependencies [91337af]
- Updated dependencies [d0e97dc]
- Updated dependencies [5db01f4]
- Updated dependencies [c356c04]
- Updated dependencies [a186d68]
- Updated dependencies [3903b28]
- Updated dependencies [9b3088c]
- Updated dependencies [d343cb9]
- Updated dependencies [ec4d1bc]
- Updated dependencies [496d06a]
- Updated dependencies [52555a2]
- Updated dependencies [c6f33b8]
- Updated dependencies [cf5c08e]
- Updated dependencies [d6c2382]
- Updated dependencies [f9cc2a8]
- Updated dependencies [e5aabf5]
- Updated dependencies [707d8ae]
- Updated dependencies [b535805]
- Updated dependencies [641bbc0]
- Updated dependencies [7206756]
- Updated dependencies [4354e26]
- Updated dependencies [9ba1bc0]
- Updated dependencies [1b37ab0]
- Updated dependencies [a03b7e8]
- Updated dependencies [8f5b22f]
- Updated dependencies [86e3be6]
- Updated dependencies [a24493b]
- Updated dependencies [6a80e41]
- Updated dependencies [0dcfc43]
- Updated dependencies [7f47c10]
- Updated dependencies [e2c2a52]
- Updated dependencies [fea154e]
- Updated dependencies [ae2251f]
- Updated dependencies [55f0059]
- Updated dependencies [8674aba]
- Updated dependencies [c4b4e28]
- Updated dependencies [94f9b12]
- Updated dependencies [8627dfd]
- Updated dependencies [45eece5]
- Updated dependencies [e32ed74]
- Updated dependencies [d4f6018]
- Updated dependencies [05fd5b7]
- Updated dependencies [eee52ca]
- Updated dependencies [e1f47ae]
- Updated dependencies [0bddcb5]
- Updated dependencies [66abe4e]
- Updated dependencies [dc975f3]
- Updated dependencies [77af6ee]
- Updated dependencies [e0cb389]
- Updated dependencies [afd853c]
- Updated dependencies [deffbf0]
- Updated dependencies [863ee04]
- Updated dependencies [589d701]
- Updated dependencies [b7c549c]
- Updated dependencies [0d137ee]
- Updated dependencies [3970890]
- Updated dependencies [ca6ec40]
- Updated dependencies [a783a25]
- Updated dependencies [1f1b2db]
- Updated dependencies [72f96be]
- Updated dependencies [f4c32f6]
- Updated dependencies [2521267]
- Updated dependencies [bc20a7d]
- Updated dependencies [87ca4a4]
- Updated dependencies [b31aa29]
- Updated dependencies [bb80438]
- Updated dependencies [84f3cac]
- Updated dependencies [9ee3eeb]
- Updated dependencies [7e1a1d0]
- Updated dependencies [64d8a89]
- Updated dependencies [395e6f6]
- Updated dependencies [208f4e7]
- Updated dependencies [172cf26]
- Updated dependencies [feee648]
- Updated dependencies [6d8238a]
- Updated dependencies [ac4e11f]
- Updated dependencies [3c63b09]
- Updated dependencies [b689d34]
- Updated dependencies [8bd5d5f]
- Updated dependencies [aef95d2]
- Updated dependencies [1a44249]
- Updated dependencies [87a283c]
- Updated dependencies [41a3b70]
- Updated dependencies [03e7db2]
- Updated dependencies [e9dba30]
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
- Updated dependencies [c986559]
- Updated dependencies [e09b596]
- Updated dependencies [97aae87]
- Updated dependencies [648304f]
- Updated dependencies [1115352]
- Updated dependencies [f0f18a8]
- Updated dependencies [3894020]
- Updated dependencies [161af62]
- Updated dependencies [4972935]
- Updated dependencies [e4f4935]
- Updated dependencies [9d3f04e]
- Updated dependencies [885d761]
- Updated dependencies [5216d15]
- Updated dependencies [7c19ac3]
- Updated dependencies [b85dbe4]
- Updated dependencies [0caacc9]
- Updated dependencies [11090b8]
- Updated dependencies [80c88bc]
- Updated dependencies [5113048]
- Updated dependencies [c043a79]
- Updated dependencies [e7946ec]
- Updated dependencies [0bd7f02]
- Updated dependencies [cfa291a]
- Updated dependencies [693f29e]
- Updated dependencies [f5eb61f]
- Updated dependencies [ef2bcaa]
- Updated dependencies [7ecd1bd]
- Updated dependencies [c28930c]
- Updated dependencies [efe7db5]
- Updated dependencies [21b4e54]
- Updated dependencies [5d83780]
- Updated dependencies [4f8503d]
- Updated dependencies [7e8d62c]
- Updated dependencies [af74c0e]
- Updated dependencies [87ff483]
- Updated dependencies [502e36c]
- Updated dependencies [40cd543]
- Updated dependencies [f0a3d3e]
- Updated dependencies [4d55b0a]
- Updated dependencies [3af3191]
- Updated dependencies [35e4404]
- Updated dependencies [d5e607e]
- Updated dependencies [e079194]
- Updated dependencies [6ff326c]
- Updated dependencies [cfb48f8]
- Updated dependencies [d59b415]
- Updated dependencies [0855a71]
- Updated dependencies [92147f5]
- Updated dependencies [a22879d]
- Updated dependencies [0498a31]
- Updated dependencies [f6b59e6]
- Updated dependencies [a7cd740]
- Updated dependencies [9427c0e]
- Updated dependencies [d7d4a4d]
- Updated dependencies [54e88d4]
- Updated dependencies [5b1e697]
- Updated dependencies [e3af294]
- Updated dependencies [4b34e1a]
- Updated dependencies [110d6b7]
- Updated dependencies [8a6c80b]
- Updated dependencies [73c5566]
- Updated dependencies [c5256a7]
- Updated dependencies [f423573]
- Updated dependencies [75061c3]
- Updated dependencies [1294586]
- Updated dependencies [dcc057b]
- Updated dependencies [06e1f91]
- Updated dependencies [6b0150c]
- Updated dependencies [f9ee636]
- Updated dependencies [7d2e3cd]
- Updated dependencies [f464cd4]
- Updated dependencies [12031a3]
- Updated dependencies [167191e]
- Updated dependencies [aa697c6]
- Updated dependencies [06b61b0]
- Updated dependencies [088cf57]
- Updated dependencies [481226f]
- Updated dependencies [22b9932]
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
- Updated dependencies [7d3594d]
- Updated dependencies [791d80c]
- Updated dependencies [23be5a2]
- Updated dependencies [5793467]
- Updated dependencies [9ed97b4]
- Updated dependencies [e1f7c94]
- Updated dependencies [ed1a11b]
- Updated dependencies [8d14ae9]
- Updated dependencies [98fcd6b]
- Updated dependencies [b741593]
- Updated dependencies [8929521]
- Updated dependencies [9890078]
- Updated dependencies [fe1dc02]
- Updated dependencies [6c6b627]
- Updated dependencies [e21a7a8]
- Updated dependencies [56e3840]
- Updated dependencies [d13c413]
- Updated dependencies [3a7166e]
- Updated dependencies [01dca60]
- Updated dependencies [266e3dd]
- Updated dependencies [8182e94]
- Updated dependencies [c14ca05]
- Updated dependencies [6b79e2c]
- Updated dependencies [f70d090]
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
- Updated dependencies [f3b7d2e]
- Updated dependencies [de56ea8]
- Updated dependencies [94b3081]
- Updated dependencies [fbdf1f0]
- Updated dependencies [ad231d5]
- Updated dependencies [84f7bb5]
- Updated dependencies [aa74450]
- Updated dependencies [fb7fd0c]
- Updated dependencies [6c463cc]
- Updated dependencies [ec2bc88]
- Updated dependencies [74b8d2c]
- Updated dependencies [636929d]
- Updated dependencies [f530f22]
- Updated dependencies [14a5c9d]
- Updated dependencies [ce992d8]
- Updated dependencies [c23098c]
- Updated dependencies [4c6936e]
- Updated dependencies [1c690f9]
- Updated dependencies [7fa69ef]
- Updated dependencies [fc2ef30]
- Updated dependencies [7808e32]
- Updated dependencies [346fb90]
- Updated dependencies [1b80e58]
- Updated dependencies [fc0f669]
- Updated dependencies [e6e5da5]
- Updated dependencies [8cfc319]
- Updated dependencies [1325e14]
- Updated dependencies [8f83b2e]
- Updated dependencies [9aac550]
- Updated dependencies [3da872c]
- Updated dependencies [f7490c0]
- Updated dependencies [c4df167]
- Updated dependencies [295d24c]
- Updated dependencies [aea20fe]
- Updated dependencies [aea20fe]
- Updated dependencies [9e9f40b]
- Updated dependencies [e3edde2]
- Updated dependencies [8e75fe2]
- Updated dependencies [6f8921c]
- Updated dependencies [ee008ba]
- Updated dependencies [08eb3a3]
- Updated dependencies [6fc662d]
- Updated dependencies [65c6cc7]
- Updated dependencies [24eb2d4]
- Updated dependencies [fe94a60]
- Updated dependencies [2481f9e]
- Updated dependencies [5379f01]
- Updated dependencies [493297b]
- Updated dependencies [7a55063]
- Updated dependencies [f2bc30a]
- Updated dependencies [33c3a35]
- Updated dependencies [fc8da51]
- Updated dependencies [7e50461]
- Updated dependencies [17c7dd1]
- Updated dependencies [b4b3fb8]
- Updated dependencies [adc8bc4]
- Updated dependencies [adc8bc4]
- Updated dependencies [82b545b]
- Updated dependencies [6434c8a]
- Updated dependencies [2ccfb14]
- Updated dependencies [f82b0ec]
- Updated dependencies [0b5944f]
- Updated dependencies [5810116]
- Updated dependencies [633a5fe]
- Updated dependencies [4b5af49]
- Updated dependencies [727fbf1]
- Updated dependencies [d0f2958]
- Updated dependencies [f34e5d5]
- Updated dependencies [993031a]
- Updated dependencies [84366d7]
- Updated dependencies [cee3b79]
- Updated dependencies [93afcf2]
- Updated dependencies [9d3cc77]
- Updated dependencies [ef43bf2]
- Updated dependencies [81f6e74]
- Updated dependencies [a19eb90]
- Updated dependencies [6d64f5b]
- Updated dependencies [5e8adf4]
- Updated dependencies [0b65c35]
- Updated dependencies [0ebaa5e]
- Updated dependencies [89140d4]
- Updated dependencies [63a5c35]
- Updated dependencies [9822696]
- Updated dependencies [12ae40f]
- Updated dependencies [6756695]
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
- Updated dependencies [ae4490d]
- Updated dependencies [9a9b120]
- Updated dependencies [5f2f43f]
- Updated dependencies [eff7a8b]
- Updated dependencies [be37e8f]
- Updated dependencies [0286028]
- Updated dependencies [017c5ab]
- Updated dependencies [5155646]
- Updated dependencies [e2e1167]
- Updated dependencies [62d626a]
- Updated dependencies [8132f83]
- Updated dependencies [f729e62]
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
- Updated dependencies [596e851]
- Updated dependencies [6b80675]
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
- Updated dependencies [21c4f11]
- Updated dependencies [e8dfa72]
- Updated dependencies [80916f0]
- Updated dependencies [23b7133]
- Updated dependencies [50e46f7]
- Updated dependencies [f413c43]
- Updated dependencies [a1bb004]
- Updated dependencies [ba2c714]
- Updated dependencies [8b5b150]
- Updated dependencies [adad94e]
- Updated dependencies [6968906]
- Updated dependencies [8abaa69]
- Updated dependencies [397ffff]
- Updated dependencies [d291abc]
- Updated dependencies [e50ebd3]
- Updated dependencies [60bb6ad]
- Updated dependencies [69fcd26]
- Updated dependencies [2b9d152]
- Updated dependencies [26b7542]
- Updated dependencies [8e06ddb]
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
- Updated dependencies [0fc635b]
- Updated dependencies [01d6eef]
- Updated dependencies [7e50691]
- Updated dependencies [7838095]
- Updated dependencies [fdec6a7]
- Updated dependencies [c9f75cc]
- Updated dependencies [1c5f574]
- Updated dependencies [3213bdd]
- Updated dependencies [5aae6e3]
- Updated dependencies [17c9d0d]
- Updated dependencies [c85cbd1]
- Updated dependencies [b156524]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [ac1c9a3]
- Updated dependencies [3c63447]
- Updated dependencies [a00c82c]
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
- Updated dependencies [49b8efb]
- Updated dependencies [fa213c7]
- Updated dependencies [4169105]
- Updated dependencies [49a9053]
- Updated dependencies [a0ee361]
- Updated dependencies [b56916a]
- Updated dependencies [9c3a54e]
- Updated dependencies [4836c07]
- Updated dependencies [a4144c0]
- Updated dependencies [4953aac]
- Updated dependencies [1a34dfc]
- Updated dependencies [b9d77fd]
- Updated dependencies [19ceb3b]
- Updated dependencies [12e6b15]
- Updated dependencies [524d99e]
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
- Updated dependencies [c7c6991]
- Updated dependencies [0429a0e]
- Updated dependencies [b30fce9]
- Updated dependencies [1b8a074]
- Updated dependencies [3be042f]
- Updated dependencies [2d46d62]
- Updated dependencies [4b7853b]
- Updated dependencies [b850354]
- Updated dependencies [7fc83e3]
- Updated dependencies [83377f3]
- Updated dependencies [8b165ab]
- Updated dependencies [2cdd524]
- Updated dependencies [7669210]
- Updated dependencies [c4c7880]
- Updated dependencies [40cbb80]
- Updated dependencies [cd65755]
- Updated dependencies [b7eda01]
- Updated dependencies [3b82bec]
- Updated dependencies [3bc66f3]
- Updated dependencies [8d9724f]
- Updated dependencies [8e79fa6]
- Updated dependencies [36e21e0]
- Updated dependencies [c3dda36]
- Updated dependencies [84f4919]
- Updated dependencies [dab0d32]
- Updated dependencies [137d960]
- Updated dependencies [51a5194]
- Updated dependencies [2a6a5c9]
- Updated dependencies [96a4e1c]
- Updated dependencies [1ea2643]
- Updated dependencies [5b98d88]
- Updated dependencies [71a3880]
- Updated dependencies [bcb85af]
- Updated dependencies [b6549e7]
- Updated dependencies [8b34a70]
- Updated dependencies [e1418c1]
- Updated dependencies [f90de7a]
- Updated dependencies [e2e9bd3]
- Updated dependencies [04a9123]
- Updated dependencies [d312da9]
- Updated dependencies [d312da9]
- Updated dependencies [fef7709]
- Updated dependencies [df72c1b]
- Updated dependencies [a9cdefb]
- Updated dependencies [490bf6f]
- Updated dependencies [7ba7692]
- Updated dependencies [8fdd228]
- Updated dependencies [26ffcb1]
- Updated dependencies [d0ecc3b]
- Updated dependencies [1061c61]
- Updated dependencies [74ad094]
- Updated dependencies [dcbc9a6]
- Updated dependencies [89dffad]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [b24f51f]
- Updated dependencies [c0a96ed]
- Updated dependencies [e5cd574]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [6563856]
- Updated dependencies [3bebc0f]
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
- Updated dependencies [adfbca4]
- Updated dependencies [b9bcc37]
- Updated dependencies [5a53ada]
- Updated dependencies [3d8ac4f]
- Updated dependencies [f0c3a97]
- Updated dependencies [058ab49]
- Updated dependencies [0e91235]
- Updated dependencies [bbc8b00]
- Updated dependencies [e5cd574]
- Updated dependencies [6856c69]
- Updated dependencies [a9cdefb]
- Updated dependencies [2f93895]
- Updated dependencies [bc14365]
- Updated dependencies [cda8802]
- Updated dependencies [90bbb78]
- Updated dependencies [6a318a2]
- Updated dependencies [4b50c2e]
- Updated dependencies [daf50bb]
- Updated dependencies [67f673c]
- Updated dependencies [640d5f9]
- Updated dependencies [bf389a8]
- Updated dependencies [3ac0107]
- Updated dependencies [c21e757]
- Updated dependencies [73cc7be]
- Updated dependencies [d4c984e]
- Updated dependencies [27342ed]
- Updated dependencies [b26f06f]
- Updated dependencies [f981e0e]
- Updated dependencies [0b0e31f]
- Updated dependencies [13d304a]
- Updated dependencies [3af3191]
- Updated dependencies [b3ed5a8]
- Updated dependencies [a325173]
- Updated dependencies [e15f44a]
- Updated dependencies [58cd18d]
- Updated dependencies [e7eedf7]
- Updated dependencies [33e8b13]
- Updated dependencies [ebb175a]
- Updated dependencies [82d20a8]
- Updated dependencies [12a5f19]
- Updated dependencies [f740ce0]
- Updated dependencies [f71b2f0]
- Updated dependencies [cdaafd2]
- Updated dependencies [27bd956]
- Updated dependencies [a8c5383]
- Updated dependencies [acf6297]
- Updated dependencies [ce32b01]
- Updated dependencies [c9f9536]
- Updated dependencies [72c9d11]
- Updated dependencies [c8f29ed]
- Updated dependencies [202afe1]
- Updated dependencies [a85c9ff]
- Updated dependencies [3924fdf]
- Updated dependencies [90a72b3]
- Updated dependencies [43e8d62]
- Updated dependencies [2ea54c2]
- Updated dependencies [66df3dd]
- Updated dependencies [68d2158]
- Updated dependencies [38391a9]
- Updated dependencies [c46cae2]
- Updated dependencies [ca6b61b]
- Updated dependencies [03fdce3]
- Updated dependencies [9e5e5c4]
- Updated dependencies [46015a9]
- Updated dependencies [3965282]
- Updated dependencies [8774649]
- Updated dependencies [53a5e3e]
- Updated dependencies [27a0c43]
- Updated dependencies [08128a2]
- Updated dependencies [4d4fe1c]
- Updated dependencies [548a8d0]
- Updated dependencies [9f96835]
- Updated dependencies [8069d8b]
- Updated dependencies [6f97086]
- Updated dependencies [93c070a]
- Updated dependencies [d338539]
- Updated dependencies [fee01fb]
- Updated dependencies [c06d999]
- Updated dependencies [df50f34]
- Updated dependencies [89315ce]
- Updated dependencies [f6708fb]
- Updated dependencies [b7a139a]
- Updated dependencies [e57965c]
- Updated dependencies [1ce16e4]
- Updated dependencies [0021454]
- Updated dependencies [9247715]
- Updated dependencies [1cc1eb5]
- Updated dependencies [274f3a2]
- Updated dependencies [3ab18c8]
- Updated dependencies [15428bd]
- Updated dependencies [f19fe6d]
- Updated dependencies [d5a63a5]
- Updated dependencies [09cf707]
- Updated dependencies [c17103c]
- Updated dependencies [c2eeb93]
- Updated dependencies [06b8015]
- Updated dependencies [b0396a2]
- Updated dependencies [b0396a2]
- Updated dependencies [a0b32aa]
- Updated dependencies [101f479]
- Updated dependencies [e28c864]
- Updated dependencies [0186f13]
- Updated dependencies [fc32f68]
- Updated dependencies [8f0048d]
- Updated dependencies [2a60d89]
- Updated dependencies [fe2471e]
- Updated dependencies [5b83b84]
- Updated dependencies [557de0e]
- Updated dependencies [9fa80d8]
- Updated dependencies [e7945d2]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [e7c29eb]
- Updated dependencies [15428bd]
- Updated dependencies [5ba727d]
- Updated dependencies [63e4a8c]
- Updated dependencies [f6708fb]
- Updated dependencies [5758d88]
- Updated dependencies [8b4251f]
- Updated dependencies [4edaa5a]
- Updated dependencies [e21975f]
- Updated dependencies [ee0802f]
- Updated dependencies [112a0d3]
  - @objectstack/spec@19.1.0
  - @objectstack/core@19.1.0
  - @objectstack/lint@19.1.0
  - @objectstack/rest@19.1.0
  - @objectstack/metadata-core@19.1.0
  - @objectstack/formula@19.1.0
  - @objectstack/types@19.1.0

## 19.0.0

### Minor Changes

- ad65d82: fix(formula)!: `validateExpression` refuses `==` / `!=` between a list-valued field and a scalar, which answers a constant on every row
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up #36217
  
  <!-- adr-0087: registered cel-list-equality-refused -->
  
  **BREAKING** accept-set narrowing, shipped as `minor`. CEL compares the whole list with the scalar, so `record.labels == 'frontend'` is `false` for `['frontend', 'qa']` and for `null` alike, and `record.labels != 'frontend'` is always `true`: a condition written that way never fires (or always does), with no fault and no log line. The shared validator accepted it.
  
  - **The refusal.** `validateExpression` refuses a `==` / `!=` between a read of a list-valued field on `record` / `previous` (`record.f`, `record['f']`, either operand order) — or, at a flattened (flow) condition, its bare name `f`, which the run binds to the trigger record's field, unless a flow variable holds the name or a node can bind names no reader sees — and a non-null string, number or boolean literal, as the new `list-equality` code (params `reference`, `operator`, `operand`, `answer`, `rewrite`), prescribing the null-guarded membership test.
  - **Which fields are lists.** A `fieldTypes` entry of an inherently multi-value type (`multiselect`, `checkboxes`, `tags`), or a field named in the new optional `ExprSchemaHint.multiValueFields` — the fields a caller reads as multi-valued through `isMultiValueField` (`@objectstack/spec/data`), which is how a `select` / `radio` / `lookup` / `user` / `file` / `image` field declared `multiple: true` becomes a list here. Absent, such a field is not judged, as before.
  - **Who fills it.** The publish lint (`os validate` / `os build`, every CEL site that types the object's fields), the MCP `validate_expression` tool (read off the served definition, `McpDataBridge.servedObjectDefinitionOf`, at the validation / formula / flow-condition sites; a bridge without it answers as before), `registerFlow`'s schema pass (`parseObjectFieldSchema` returns `multiValueFields`; logged, never thrown, like every finding of that pass), the scenario scorer, and Studio's object draft check (field rules, formulas, validation rules; `CelSchemaHint.multiValueFields`).
  - **Still accepted.** `S == null` / `S != null` (either side), `'a' in S`, a list compared with a list literal or with another list field, and a comparison whose other operand is not a literal.
  
  FROM → TO:
  
  - `record.labels == 'frontend'` → `record.labels != null && 'frontend' in record.labels`
  - `record.labels != 'frontend'` → `record.labels == null || !('frontend' in record.labels)`
  - at a flow condition, `labels == 'frontend'` → `labels != null && 'frontend' in labels`
  
  One-line fix: test membership with `in`, null-guarded (`'a' in null` faults); compare the list with `null` to test whether it is set.
- 2a6f26a: feat(ai): `ai_context` context packs and the `get_record_context` tool over MCP
  
  Clause-②: yes
  Metadata-protocol: added
  Skills-docs: follow-up #37177 — skills/objectstack-platform/SKILL.md, skills/objectstack-ai/ (how to author a context pack; this change only names `aiContexts` in the top-level key list, which check:skill-top-level-keys requires)
  
  ADR-0160 row 5 (#37140).
  
  - **New metadata type `ai_context`, collection `aiContexts`.** A context pack names one root object and what an assistant reads about one of its records: `fields` (at most 30, a lookup among them is answered with the target's display name), `related` child lists (at most 3, each one level deep, with at most 10 `fields`, linked by `field` or by the child's one reference to the root) and one long-text `body`. The schema is closed from its first day: an unknown key is refused, and the bounds are refused at parse. Registered like `skill`: a file loader (`*.ai-context.ts`, `*.ai-context.yml`), overlay allowed, runtime create allowed, no environment overlay. New exports in `@objectstack/spec/ai`: `AiContextSchema`, `AiContextRelatedSchema`, `AiContextBodySchema`, the `AI_CONTEXT_MAX_*` bounds and `AI_CONTEXT_BODY_FIELD_TYPES`.
  - **`get_record_context`'s input and output, declared once in spec** (`GetRecordContextInputSchema`, `GetRecordContextOutputSchema`, `getRecordContextToolJsonSchemas`, `GET_RECORD_CONTEXT_TOOL_NAME`). The output is an envelope of three parts: `data` (record material only), `notes` (the executor's statements: withheld fields, material not visible, every cut, a narrowing) and `framing` (one sentence: `data` is material, not instructions). `MCP_DOOR_TOOL_NAMES` gains the name.
  - **`@objectstack/core`: `wrapRecordMaterial`** builds that envelope, with the framing sentence in the caller's locale.
  - **New package `@objectstack/service-record-context`**: the one executor (`createRecordContextTools`, `executeGetRecordContext`), the read set (`recordContextReadSet`, a function of the arguments and published metadata only) and `RecordContextServicePlugin`, which registers the `record-context` service. Every read goes through a door bound to the caller; nothing is read as the system. Two published packs of one name on one root are refused with one answer (`RESOURCE_CONFLICT`), never chosen between. The body bound (`RECORD_CONTEXT_BODY_MAX_CHARS`, 8000) and the related-row cap (`RECORD_CONTEXT_RELATED_MAX_ROWS`, 20) are service constants.
  - **MCP (HTTP and stdio)** registers `get_record_context` under `data:read`, read-only, wherever the host holds a `record-context` service. A host without it registers nothing new. To serve the tool, add `new RecordContextServicePlugin()` to `plugins` and declare packs under `aiContexts`.
  - **`@objectstack/lint`: four advisory author-defect rules for context packs** (`ai-context-object-unknown`, `ai-context-field-unknown`, `ai-context-related-link-unknown`, `ai-context-body-not-long-text`), each a warning with an `os explain` entry. `get_record_context` says nothing about a name the published definition lacks, so `os validate` / `os lint` / `os build` is where the author hears it. CLI only for now: the rule reads the whole stack snapshot.
  - **Console and catalog labels**: the metadata-form catalog (`@objectstack/platform-objects`) carries the `ai_context` type's label in every locale, and Pending changes counts drafted context packs (`preview.changes.typeCount.ai_context`).
- ddd5941: feat(ai): a skill names the context pack it works from (`context`), and its MCP prompt takes a record id
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  ADR-0160 D8. A skill can now name a context pack (`ai_context`) by its bare name:
  
  ```ts
  defineSkill({
    name: 'policy_inquiry',
    label: 'Policy inquiry',
    instructions: 'Answer the question about this policy, citing its sections.',
    tools: ['get_record_context'],
    context: 'policy_document',
  });
  ```
  
  - **`@objectstack/spec`.** `SkillSchema.context?: string` (snake_case, the pack's machine name; a face such as `NS-NAME` is refused). A skill that declares it must bind `get_record_context` in `tools`, by name or by a wildcard that matches it (`get_record*`, `get_*`); without the binding it is refused at parse, located on `tools`. `skillBindsRecordContextTool(tools)` answers that binding. The skill form gains a `context` control.
  - **`@objectstack/mcp`.** When a skill's `context` resolves to a pack, its prompt lists one optional argument, `recordId`. The name resolves by ADR-0150 D3 from the skill's own package (its own pack, else the one holder in its dependency closure), or as for a caller with no package for an environment skill; a name that resolves to no pack adds no argument. Given a record id, the prompt's one message is the skill's instructions, one fixed line telling the model to call `get_record_context` with the arguments that follow, and those arguments as one JSON object: `objectName` (the pack's root), `recordId`, and `context` (the pack's face). The record id only ever appears as that JSON string value, and the pack is never inlined. Without the argument the prompt is byte-identical to the same skill's prompt without `context`. A blank record id is refused (`-32602`). Both the per-request HTTP prompt surface and the long-lived stdio server serve it; the stdio server, which applies no tool-binding filter, offers the argument only where it registers `get_record_context` (its data tools are now bridged before its prompts). `McpSkillBridge` gains two optional members, `listContextPacks` and `packageResolutionClosure`; `MCPServerRuntime.bridgePrompts` takes the closure as an optional fourth argument.
  - **`@objectstack/lint`.** Two warnings where skills are validated (`os validate`): `ai-skill-context-unknown`, for a `context` that names no pack the stack's own `aiContexts` define (a pack a dependency package ships resolves at run time and is not read here), and `ai-skill-context-omitted`, for a skill that binds `get_record_context` without `context` while an object has more than one pack (its call there without a pack name is refused).
  - **`@objectstack/runtime`.** The `/mcp` route's bridge hands the skill prompt surface the same pack listing `get_record_context` selects from, and the skill's package closure.
  - **`@objectstack/platform-objects`.** The generated metadata-form translation bundles carry the skill form's new `context` control (label and help text, translated in every shipped locale).
- 7e9c50c: feat(objectql,service-record-context)!: a context pack (`ai_context`) is identified by its package and its name; `get_record_context` reaches each package's pack by its face
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up #37177
  
  <!-- adr-0087: registered ai-context-package-scoped-name -->
  
  ADR-0150's addendum of 2026-11-25 puts the context pack in bucket 3 beside `skill`. Two packages may each ship a pack of one name, and each reader reaches the one it means.
  
  - **The four lists.** `ai_context` joins `PACKAGE_SCOPED_TYPES` (`@objectstack/core`: the one ADR-0150 D3 rule resolves a bare pack name), `PACKAGE_SCOPED_READ_TYPES` (`@objectstack/objectql`: the `/meta/ai_context/NAME` read and its `?package=` qualifier), `PACKAGE_SLOTTED_METADATA_TYPES` (`@objectstack/spec/api`: the metadata service keeps one copy per `(package, name)`, and uninstalling one package drops its pack and keeps another package's pack of the name) and `NAMESPACE_UNIQUE_TYPES` (`@objectstack/objectql`: D2's refusal of a second holder inside one namespace).
  - **`get_record_context` picks a pack by package and name.** The candidates are still the packs rooted on `objectName`. `context` is read the way a skill prompt's name is read. A face (`NS-NAME` for a package's pack, `deriveAiFaceName`) answers its one pack. A bare name resolves as for a caller with no package: the environment's own pack, else the one package that holds the name, else `409 RESOURCE_CONFLICT` naming each candidate by its face. With `context` omitted on an object with several packs, the answer (`400 VALIDATION_ERROR`) lists each pack by its face with its label, in English and in Simplified Chinese; a pack without a label would be listed by its face alone. The tool's description tells the model to name a package's pack as `NAMESPACE-NAME`.
  - **New door member.** `RecordContextDoor.packageNamespace(packageId)` (optional) gives a package's manifest namespace. A door without it spells every pack by its bare name, as an environment pack is spelt. Both MCP doors implement it from the `objectql` registry's package record (`@objectstack/runtime`'s `/mcp` route and `@objectstack/mcp`'s stdio bridge), so on either transport two packages' packs of one name are each reached by their face.
  - **New exports** (`@objectstack/service-record-context`): `contextPackCandidates`, and the types `ContextPackCandidate`, `ContextPackCandidateName`, `PackageNamespaceOf`. `selectContextPack` now takes the candidates `contextPackCandidates` returns, not the parsed packs. Its `several` outcome carries `packs` (each `{ face, label }`) in place of `names`, and its `duplicate` outcome carries `candidates`. `recordContextReadSet` returns the selected pack's face as `pack`. For an environment pack, and on a door without `packageNamespace`, the face is the pack's name, so these answers are unchanged there.
  
  **BREAKING (narrowing), each counted on `objectstack-ai/objectstack` at `d7f299c0` and `objectstack-ai/hotcrm` at `9b735103`:**
  
  - A second package of one namespace that ships a pack name another package of that namespace already holds is refused at install (`422 NAMESPACE_CONFLICT`, naming every holder) and by `os validate`. First-party packages refused: 0. The one declarer, `examples/app-showcase`, ships two packs with different names in one package. hotcrm declares none.
  - `GET /api/v1/meta/ai_context/NAME` with no package, for a name two packages hold, answers `409 RESOURCE_CONFLICT` naming both. Before, it served the first match. Read each pack with `?package=ID`. First-party reads refused: 0.
  - A package-less pack row under a name a package ships is that package's customization and is not served. The rule is read by type and name, whatever object the row is rooted on. This was already true and this change does not alter it. What changes is which item such a row is compared against: the one holder's. First-party rows affected: 0.
  
  Fix for an upgrading author: give a pack a name no other package of the same namespace uses, and read a shared name by its package. A model names the pack it means by its face, as the refusals list it.
- c3da753: feat(ui): the field hand lock (`uiReadonly` / `uiReadonlyWhen`) holds on the Gantt, the timesheet cell, the calendar quick-create and the palette prefill
  
  Clause-②: no
  Metadata-protocol: semantic
  
  A field a person may not edit by hand (`uiReadonly: true`, or `uiReadonlyWhen` true over the record) now stays locked on the console surfaces that still wrote it:
  
  - **Gantt.** A bar's drag and edge resize, the progress handle, the title and dates edited in place, the auto-schedule and the conflict reschedule, undo and redo, and a drawn dependency link all read the one verdict of `@object-ui/core` (`fieldReadOnlyByHand`) over the stored record, with the shell's predicate scope. A write that would change a locked field is refused: nothing is sent, the bar goes back and a toast gives the read-only reason. A locked field the write only echoes back (an in-place title edit carries the dates and progress too) is dropped from the write, so the rest still saves. A field locked on every record also closes the gesture before it starts: a move closes when either date is locked, a resize only when both are (the locked edge is refused on the write), and the progress handle and the link tool close with their own field.
  - **Timesheet.** A cell whose record's value field is locked by hand is drawn read-only, so it cannot be edited or cleared. A row, date or value field locked on every record closes the create, so the empty cells and **Add row** are not offered.
  - **Calendar quick-create.** A click on an empty day or a range drag no longer writes a field locked by hand on every record. Where the title or a date field the dialog writes is locked, the gesture opens the full create form instead (a locked date field is not prefilled there). A required locked field is left out of the dialog's write so the server applies its `defaultValue`; one with no default sends the gesture to the full form too.
  - **Command palette.** The create-as prefill skips a field that is `uiReadonly`, as it already skipped a `readonly` one; a create is judged by the static half only, as the create dialog judges it.
  - **List view.** A kanban board whose block names no `groupByField` takes the object's lifecycle field as its lanes; the operands of that field's lock predicates are now read with the rows too, so a card drag is judged over the whole record.
  
  A kanban drag on the swimlane layout writes only the lane (column) field, never the swimlane field; that is now pinned.
  
  Not yet covered: the in-app assistant acting for a person. Its writes run in the AI service, which does not read the hand lock, and the field descriptions now say so. Every other console surface a person edits through honours the hand lock, and the `uiReadonly` / `uiReadonlyWhen` descriptions and the MCP `describe_object` guidance say that. Writes through the API, import, actions and flows are unchanged: only the server lock (`readonly` / `readonlyWhen`) binds them.

### Patch Changes

- d558de0: Clause-②: yes (widening)
  Metadata-protocol: none
  
  The `no_confirmation_service` refusal (`428 ACTION_CONFIRMATION_REQUIRED`) of the MCP `run_action` and `resume_run` tools now names the route that works on the door that asked. On every door it says that a person performs the action in the app and that the same change must not be made with another tool. On the stdio door, for a client that did not advertise `elicitation`, it also says that a client that supports confirmation is asked in place on that server. The Streamable HTTP door, which asks no client, does not carry that sentence. The code, the status and `details` are unchanged. No type is made optional: `McpActionCallDoor` is unchanged, and it is still passed only when the client can be elicited. The added, optional surface is a new exported type `McpActionCallDoorFacts` (`{ elicitsCapableClients?: true }`) and an optional fourth parameter `facts` on `McpActionBridge.runAction` and `resumeRun`. The tools pass it, after an `undefined` door, only for a stdio client without `elicitation`. A bridge that does not read it compiles and answers as before.
- c4a73be: fix(mcp): the open MCP door's `tools/list` is a quarter smaller; teaching prose moves to the served SKILL.md
  
  Clause-②: no
  Metadata-protocol: none
  
  Every MCP connection pays for `tools/list` before any work starts. Its total for an API key on a self-hosted app (17 tools) drops from 47,712 to 36,481 bytes; the descriptions `@objectstack/mcp` owns drop from 18,213 to about 8,740. No tool is removed or renamed, and nothing a tool accepts changes: only description strings.
  
  Each description keeps what a call needs: the arguments, the confirmation a destructive call takes, the refusal it may answer and what to do about it. Worked examples, answer-reading guidance and edge cases move to the SKILL.md the server serves at `/api/v1/mcp/skill` (and the Console's "Download skill" copy of it): `describe_object`'s field facts, `query_records`' `latestPer` / `expand` examples (its approvals-waiting-on-you filter and the `sys_user` colleague lookup stay in the description, one line each), `aggregate_records` under the `query_records` entry, `get_record`'s `related`, `run_action`'s `FLOW_FAILED` relay, and `create_upload_link`'s read-only and locked-record cases. `validate_expression`'s description now names the facts to pass per site and points at the skill for the full list of checks.
  
  The skill's `validate_expression` entry now names its `variables` input, and says that at a `flow_condition` the shadowed-read warning, and the binding of a bare name to the variable rather than the field, need it.
- 2d33205: feat(runtime,mcp): the open MCP server saves and discards metadata drafts, and every save answers with what publishing the draft would say
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The open draft door on a self-hosted runtime gains its write half. It is served to the same OAuth clients as the read tools: the token carries `metadata:write` and its user holds `manage_metadata`.
  
  - `save_metadata_draft({ type, name, item, package, ifMatch? })` saves `item` as a pending draft in `package`, recorded as an MCP save by the token's OAuth client. The reply carries `saved` (type, name, package, state, version), `verdict` and `review`. `verdict` is what publishing the stored draft would say: `publishable`, `refusals` (the issues a publish would refuse the draft on) and `advisories`, each with `rule`, `path`, `message`, `hint` and `severity`. `review` holds the Console routes where a person reviews and publishes the draft in Studio. `ifMatch` is the version the save expects to replace; a stale one is refused as the `/meta` draft save refuses it.
  - A save that names no `package` is refused `400 VALIDATION_ERROR`, and nothing is saved. The refusal names the writable packages in that environment.
  - `delete_metadata_draft({ type, name, package? })` discards a pending draft. The published version, if any, is left as it is.
  - `list_drafts` now gives each draft its `verdict`. A draft the user may not read (for example a dashboard whose `requiredPermissions` they lack) is listed with `verdict: null` and the reason it was withheld.
  
  A plural type spelling (`dashboards`) is folded to its singular before any gate, verdict or write, as the `/meta` doors fold it. Both writes ask the type-level write admission every `/meta` write asks, so a metadata type the user may not write is refused `403 PERMISSION_DENIED` and nothing is written; a verdict, on a save or a listed draft, is withheld for a type the user may not read. A tenant whose catalog is walled refuses both writes `403 PERMISSION_DENIED`, as the `/meta` write path does; a platform admin is admitted. Nothing on this server publishes: there is no publish tool and no `force`.
  
  When the authoring tools are listed, the open server's default `initialize` instructions add one paragraph saying that they save drafts only and that a person publishes in Studio. The paragraph is absent when the tools are not served, and a host's own instructions replace the default text as before.
- 3c038eb: Clause-②: yes — widening: a new optional tool input and one new instructions line; the major refusal applies only to a client that sends the new input, so nothing a client could send before is refused.
  Metadata-protocol: none
  
  feat(mcp): the open server states its authoring contract version and refuses a client on another spec major
  
  - **`initialize` instructions.** Where a connection lists authoring tools, the open server's default instructions now carry `Authoring contract: @objectstack/spec <version>` as their second paragraph, with the `@objectstack/spec` version the server resolves. A host's own text and a configured text are unchanged. The longest default text stays under 4,096 characters.
  - **`save_metadata_draft` takes an optional `clientSpecVersion`**, the `@objectstack/spec` version the client built against. Another major is refused before anything is saved (`VALIDATION_ERROR`, 400), naming both versions and the command to run: `npm i -D @objectstack/spec@<server version>`. Another minor is saved as usual, and the answer carries a `specVersionAdvisory`. A value that is not a SemVer version is refused as an input error. A save without it, or with the same major and minor, answers exactly as before. The item's own validation is still the final gate.
- e22502c: fix(mcp): a `read_file` stop before the first page or paragraph says so, and never calls its text partial
  
  Clause-②: no
  Metadata-protocol: none
  
  When the extraction worker's wall-clock ceiling stopped a PDF read before page 1 came back, `read_file` answered `content: none` with the note `Reading stopped at the CPU-time budget for one file (N ms) after page 0 of M, so the text is partial.` No text came back, so an agent acting on that sentence believed it held part of the file. A Word read stopped before its first paragraphs came back said the same with `after 0 paragraphs`. Such a stop now answers `content: none` with `Reading stopped at the CPU-time budget for one file (N ms) before page 1 of M was read, so no text came back. Download the file with the link instead.` (`before page 1 was read` when the PDF had not opened yet, and `before the first paragraph was read` for Word).
  
  A read stopped at the budget after pages or paragraphs that held no text (a scanned PDF, say) also answered `content: none` with the partial-text note. It now says `after page P of M, and no text was found in what was read. Download the file with the link instead.`
  
  Nothing else moves. A stop that did return text keeps `truncated: true` and the note `… after page P of M, so the text is partial. Download the file with the link for the rest.`
- f54fc93: docs(skills): the `objectstack-ask` skill follows `list_datasets` `nextStep` and cites `query_dataset` `sourceLine` as given, before `provenance`
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it, now tell a connected client two things. Under the step 2 decision table: when the `list_datasets` answer has `nextStep`, follow its `decision` and `note`. In step 3's citation bullet: cite the `query_dataset` answer's `sourceLine` as given, and build the source from `provenance` only when the answer has no `sourceLine`. Both members are answered by servers whose dataset tools fill them; a server that does not answer them leaves the skill's existing steps in force, with the `provenance` citation as before. When a `nextStep` note says to answer one measure and to ask about a word that has only candidates, the skill says to do both and to use none of that word's candidates until the user answers; the question-alone rule (no tool call until the user answers) covers a reply that only asks.
  
  Two sentences that restated another line of the same skill are removed: the fallback row's "and say in the answer that no governed metric was used" (step 4 opens every fallback answer with that line) and "no figure" in the paragraph under the table (its next sentence says the same). The `candidates` row also drops "one or several", which its own right cell states. `packages/mcp/src/ask-skill.generated.ts` is regenerated from the skill; no code path changes.
- 96faf44: Clause-②: yes (widening)
  Metadata-protocol: none
  
  fix(i18n, mcp): a translation fault serves the untranslated text and the fault is logged, instead of failing the read; `list_datasets` is flagged `partial` with a `warning`, while REST `/meta`, the MCP object tools and `query_dataset` log only
  
  When the i18n service resolves but its `getLocales` or `getTranslations` throws, the shared `/meta` translator (`translationBundleOf`, `@objectstack/rest`) now answers it as no bundle: the text is served untranslated and the server log says so at `warn` (`The translations could not be read (…), so labels and descriptions are served untranslated.`). Before, the translation rejected, so `GET /meta/:type` and `GET /meta/:type/:name` answered 500, the MCP object tools failed, `list_datasets` answered `datasets: []` with `partial: true`, and `query_dataset` refused 503 on both MCP transports.
  
  Now `list_datasets` keeps every dataset, in its authored text, with `partial: true` and that sentence as its `warning`; `query_dataset` answers. A dataset host's `loadDatasets` may return `{ items, warning }` without `partial`: a whole read the tools say something about, which `query_dataset` does not refuse. The translator's sources take an optional `reportTranslationFault(warning)` to carry the sentence on an answer.
  
  fix(mcp): `?locale=` reaches the MCP labels, and the dataset tools answer in one language
  
  The HTTP MCP door now reads a `?locale=` query parameter as the `/meta` doors do (after `Accept-Language`, before the i18n default), for the object and dataset labels and the app-docs tools; it read headers only, though its docblock promised both. The dataset executor (`createDatasetTools`) takes an optional `translationLocale` dependency, the locale its `loadDatasets` translated the rows for, and reads labels and composes `nextStep` and `sourceLine` in it first. Both MCP transports pass it, so a call with no `Accept-Language` (common for MCP clients, and every stdio call) no longer mixes labels in the i18n default with sentences in the workspace locale.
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
- 7ed18b5: fix(analytics): a grouping or time word with only a near dimension no longer stops a matched measure with a question
  
  Clause-②: no
  Metadata-protocol: none
  
  A question like 「按行业看销售额」 or "revenue this quarter" sends `list_datasets` a measure word with an exact match (销售额, revenue) and a grouping or time word that matches nothing exactly but is near a dimension (「按行业」 contains 行业, "this quarter" contains `quarter`). The `nextStep` note used to tell the model to ask the user about that word before using it, so an ordinary question got a clarifying question back. Now a word whose candidates are all dimensions is offered as a possible grouping: the note says not to ask about it and that it does not stop the matched measure, which is computed. A word with a measure among its candidates still asks, as before: a bare near-miss measure word (销售 near 销售额) is still `candidates_only` and computes nothing until the user answers, and beside a matched measure it is still asked about.
  
  What changes is the note only. `decision`, `terms`, `matches` and `candidates` are the same as before for every input: a word with only dimension candidates is still `candidates_only` when it is the reported case, and its candidates are still listed. When such a word is the only word sent, the note offers the grouping and asks which number is meant, as it does for a word that equals a dimension.
  
  The `list_datasets` tool description and the MCP `initialize` selection rule now state the scoped rule in the same words: "A word whose candidates are all dimensions is at most a possible grouping: never ask about it, and it never stops a matched measure."
- ba304e0: fix(mcp, lint): `create_record` and `update_record` over stdio answer `droppedFields` and no longer echo a dropped value; a flow write to a roll-up summary field draws a warning
  
  Clause-②: yes
  Metadata-protocol: none
  
  On the stdio MCP transport, `create_record` and `update_record` now answer `droppedFields`, as the HTTP transport has: each entry names the object, the fields the engine did not store and the reason. A non-system write of a `readonly: true` column or of a roll-up `summary` field (read-only on create and update whether or not it declares `readonly: true`) reports the field there with reason `readonly`. Before, the stdio answer carried no `droppedFields`, and `update_record` answered the caller's own value for such a field over the stored one, so the answer read as if the write had landed. The `record` in both answers now leaves a dropped key's caller value out: an update answers the stored value, and a create answers what the write stored. A write that drops nothing answers as before, with no `droppedFields` key. No MCP tool input, `@objectstack/mcp` export or metadata key changes.
  
  `os validate`, `os lint` and `os build` now report a new warning, `flow-update-summary-field`, when a flow's `create_record` or `update_record` node that does not run as `runAs: 'system'` writes a roll-up `summary` field that does not declare `readonly: true`. The engine drops that value on create and on update, so the step changes nothing in that column. It is a warning, so no build that passes today fails. Like every warning, it makes `os validate --strict` and `os lint --strict` exit 1; there is no per-rule switch, so a strict run fails until the field is removed from the node. The metadata save and publish answers carry it under `advisories`, never as a refusal: on a flow save whose user-run node writes such a roll-up, and on an object save that makes a field such a roll-up while a live user-run flow of the same package writes it. A roll-up that declares `readonly: true` is reported as `flow-update-readonly-field`, an error, as before. `os explain flow-update-summary-field` gives the details. The fix is to remove the field from the node, since the engine recomputes it from the child records.
  
  New export: `FLOW_UPDATE_SUMMARY_FIELD` from `@objectstack/lint`, the rule id constant.
- ec227fc: feat(mcp, runtime): `query_records` and `get_record` name the fields field-level security withheld from the caller
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A row served over MCP leaves out every field the caller may not read, and nothing in it said so, so an AI client read a withheld field as blank. `query_records` and `get_record` now add two members to their result when a field was withheld, on the HTTP and the stdio server alike:
  
  - `withheldFields`: the names of the withheld fields, field names only, never values. With `fields` in the call, only the asked fields are named; without it, any field of the object.
  - `withheldFieldsNote`: one sentence saying these fields exist and are not visible to the caller, and that they must not be described as empty.
  
  A field is named only when the caller's own served schema shows it (the object as `describe_object` serves it to them) and the security service does not answer it readable for them. Both are asked as the caller; nothing is derived from the rows. A field the caller's schema does not show is never named. Under the default object-schema masking, a field a caller may not read is usually left out of their schema too, so `withheldFields` appears for a caller who is served the whole schema (a caller holding `manage_metadata`, `studio.access` or `setup.access`) or where schema masking is switched off.
  
  A caller with nothing withheld, a deployment with no security service, and a server whose bridge does not provide the new optional `McpDataBridge.fieldVisibilityOf` member get the result they got before, byte for byte. The two tool descriptions gain one sentence about the member.
  
  `aggregate_records` is unchanged: a withheld field asked as a measure or a group is already refused `403 PERMISSION_DENIED`.
- ba6556c: feat(mcp): `aggregate_records` returns select groups in their declared option order and names the currency of a fixed-currency amount
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Two facts the MCP `aggregate_records` tool now reads from the object as the caller is served it, on both the HTTP and the stdio door:
  
  - Groups keyed by a `select` or `radio` field come back in the order the field declares its options, instead of the order the driver returned them in. A value no option declares, such as a null, sorts last. When the call groups by several keys, the order is applied to the leading select keys. From the first key that is not a select field onward, the driver's order stays. The groups are sorted before the tool's row cap, so the groups the cap keeps are the first ones in declared order.
  - An amount column (`sum`, `avg`, `min` or `max`) over a field whose `currencyConfig` is `currencyMode: 'fixed'` is named in a new result member `currencies`, which maps the column's alias to its ISO 4217 code, e.g. `"currencies": { "total": "USD" }`. The member is present only when at least one column has a currency. `count`, `count_distinct`, non-currency fields and `dynamic`-mode amounts carry none. A `record`-mode amount is still answered only when it is grouped by its currency code field, so each group's code is already in its row.
  
  A field the caller's served schema does not show is never ordered by its options or named. A host whose bridge cannot serve the definition answers exactly as before. Existing members (`rows`, `totalGroups`, `truncated`) are unchanged.
- 8856afc: feat(mcp): a refused record read says the data is not recorded, in the caller's language
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  When `query_records`, `aggregate_records` or `get_record` is refused and the call named an object, or a field, that the caller's own schema does not show (the object as `describe_object` serves it to them), the refusal now carries two members beside it, on the HTTP and the stdio server alike:
  
  - `notRecorded`: what is not recorded, as the caller sent it: `{ "object": "<name>" }`, or `{ "object": "<name>", "fields": ["<name>", …] }` for the field names the call sent that the schema does not show, in the order sent. Every sent name is read by its head on every channel (`where`, `fields`, `orderBy`, `groupBy`, an aggregation's `field` and `filter`), so `owner.name` is judged by `owner`, and a dotted name whose head the schema shows is never named.
  - `ifNotRecorded`: one sentence, in the caller's language (English, Simplified and Traditional Chinese, Japanese), telling the model to say the data is not recorded, never to report 0 or an empty result for it, and not to answer with another object or field in its place.
  
  The answer names only what the caller can see: both members are built from the names the caller sent and from the caller's served schema, and nothing else. The refusal itself (`isError`, its `code`, `message` and `status`) is unchanged, byte for byte. A read that answers, a refusal about a field the caller's schema shows, a server fault, and a refusal whose schema read cannot be made carry no member. `id`, `created_at` and `updated_at`, which every object answers, are never named.
  
  The language is chosen by one shared picker, `pickSentenceLocale` (with `platformLocaleNamedBy`), now exported from `@objectstack/core`: the first of the caller's locales (the request's, then the workspace default) that names a language the sentence is written in, else `en`. The dataset tools' `nextStep` and `sourceLine` (`@objectstack/service-analytics`) use the same picker, with unchanged behaviour. `McpDataBridge` gains an optional `userTextLocales()` member: the HTTP bridge answers the request's ladder, the stdio bridge the principal's ladder and then the i18n service's default. A bridge without it is answered in `en`.
- 96a1f2b: feat(mcp): `query_records` and `aggregate_records` answer a `source` block, with a finished `line` in the caller's language
  
  Clause-②: yes
  Metadata-protocol: none
  
  A successful `query_records` or `aggregate_records` answer now carries a top-level `source` key on both MCP doors (HTTP and stdio): the block `ObjectQuerySourceSchema` (`@objectstack/spec/ai`) already types, composed from the read the tool ran. It names the object, the caller's `where` exactly as sent (`filter`), the aggregations and group keys, the caller's own `orderBy` with the cut beside it (`limit`), the lookups read through `expand` (`related`), a one-record-per-group reading over one key (`latestPer`), and `records` where the read established it: a page read's counted total, or an uncut aggregate's bare `count` summed over every group, never after a cut. `scope` is `visible_to_you` on every call: these doors ask no row-filter question, and the read runs under the caller's permissions and row-level security.
  
  `source.line` is that source as one sentence of at most 280 characters, in the caller's language (en, zh-Hans, zh-Hant, ja; the shared picker `pickSentenceLocale` over the bridge's `userTextLocales`, the ladder `ifNotRecorded` reads), naming the object and its fields by the labels the caller's served definition shows and by the caller's own names otherwise. The tool descriptions tell the model to quote it as the source of a figure. Before this, an aggregate answer came back as a bare number.
  
  No existing key changes. An error answers no block; `get_record` answers none, since its answer is the record itself. A read the schema cannot state truthfully (one record per group over several keys), or a block the schema refuses, is answered without the block. Each call now reads the caller's served object definition once for the labels; a bridge without `servedObjectDefinitionOf` gets machine names, and one without `userTextLocales` gets English.
- c787255: Clause-②: yes (widening)
  Metadata-protocol: none
  
  `query_records` says when a page hit its row cap. The tool asks for one row more than the page; when that row comes back, it serves the page and adds `truncated: true`. The member is present only when true, so a page that holds every matching row, exactly `limit` rows included, is unchanged. The tool description now tells a model not to sum, count or rank a truncated page as if whole, and to read on with `offset` or use `aggregate_records` for totals.
  
  The stdio door's `query_records` now answers the same page facts as the HTTP door: a paged read is counted under the same filter, as the caller, so `total` is the match total and `hasMore` says whether rows remain. Before, a capped stdio page answered `total` equal to the page length. If the count fails, `total` is left out and is never estimated.
  
  When the host's read window (`OS_DATA_MAX_PAGE_SIZE`, `OS_DATA_QUERY_ROW_BUDGET`) would refuse the extra row, the page is read as asked, and the door's counted `hasMore` decides `truncated`.
- 65b67be: feat(mcp): `aggregate_records` orders, cuts and counts its groups in the database
  
  Clause-②: yes (widening: `orderBy` and `limit` arguments on `aggregate_records`)
  Metadata-protocol: none
  
  A ranking question ("the top five customers by revenue") over more groups than the tool's row cap used to come back as every group, or the first page of them, in no stated order, and the client ranked what it happened to get. `aggregate_records` now takes `orderBy` — a list of `{ field, order }` naming an aggregation alias or a group key (its alias when it has one) — and `limit` (at most the row cap). The database orders the groups, cuts them, and counts how many groups it formed before the cut, in one statement; the result carries the groups, `totalGroups` (the key the tool already answers, now the database's count of the groups before the cut), and `truncated: true` when more groups existed than came back.
  
  - An order key that names no column of the aggregated row is refused `INVALID_SORT` / 400, naming the columns the query projects.
  - Only a driver that runs the cut in its own SQL statement serves it: `driver-sql` (every dialect it speaks; the window `count(*) over ()` needs MySQL 8 or later), the WASM SQLite driver, and the Turso driver's local and replica faces. Every other driver (the in-memory driver, MongoDB, OData, Turso's remote face), an aggregate the engine computes in memory (a date bucket, a reference timezone or a measure filter the driver does not run), and an aggregate with `having` are refused `INVALID_QUERY` / 400 before anything is read. Groups are never ordered or cut in the application.
  - On an order key without a `rank`, a NULL ranks last in either direction, except a `sum` or a count with no value, which ranks as the `0` it is served as. Group keys the order does not name, and a group key it names only by a `rank`, break ties, ascending, NULL last, so two runs of one call answer the same groups in the same order.
  - An order key may carry a `rank`, a list of the column's values: the statement ranks each listed value by its position and every other value (a NULL among them) on one rank past them, before the cut, so the unlisted values come after the listed ones ascending and before them descending; among themselves they follow the column's own ascending order, NULL last. It is the tool's own, never an `aggregate_records` argument.
  - A `limit` with no `orderBy` keeps the declared option order the uncut answer already follows: groups keyed by a leading select or radio field come back in the order the field declares its options, a value no option declares last, and the database takes that order before the cut, so the cut keeps the first declared groups. An `orderBy` the caller sends overrides it.
  - The cut answer carries what the uncut one does: a fixed-currency amount's currency in `currencies`, and `KEY__label` beside each lookup or master-detail group key, the record's name read with the caller's own permissions.
  - An amount whose records each carry their own currency is ranked by its bare numbers across currencies: the tool description says to rank it inside one currency by filtering `where` on its currency code field.
  - Without `orderBy` and `limit` the tool answers as before.
  
  `@objectstack/objectql` exports `AGGREGATE_ORDER_CUT`, the engine-internal read option of `aggregate` that carries the request (a symbol, so no wire request can set it), with the `AggregateOrderCutRequest`, `AggregateOrderKey` and `AggregateOrderCutOutcome` types. `McpDataBridge` gains the optional member `aggregateGroups`; a bridge without it refuses `orderBy` / `limit` with `NOT_IMPLEMENTED` / 501 and keeps serving the rest of the tool. Nothing that was accepted before is refused.
- 1caee8c: feat(mcp): "each X with its latest Y" in one `query_records` call — `latestPer`
  
  Clause-②: yes (widening): a new read form on the published MCP tool surface. Judged from the card content; the build confirms it
  Metadata-protocol: none
  
  `query_records` takes `latestPer: { by, orderBy }`: one row per group, the group's first row in the given order. `by` names 1 to 3 fields, `orderBy` 1 to 3 keys (`asc` / `desc`); a tie goes to the record id in the direction of the last key, and an empty order value ranks last. "Each account with its latest deal" is `{ objectName: 'crm_opportunity', latestPer: { by: ['account'], orderBy: [{ field: 'close_date', order: 'desc' }] } }`.
  
  - The row is chosen among the rows the caller may read and the `where` admits: a group whose newest row is hidden from the caller answers its newest readable row, never the hidden one and never nothing. The organization wall holds inside the choice. Field masking still applies to the returned rows.
  - A partition or order field the caller may not read is refused as it is in `orderBy`; a computed, JSON or multi-value field, or a dotted path, is refused as a partition or order field.
  - `limit` counts groups, capped at the tool's `maxLimit` like any list. The answer is `{ object, records, hasMore }` and never a `total`; when more groups exist than came back it carries `truncated: true`.
  - Served by the SQL driver (Postgres, MySQL, SQLite) and by `driver-sqlite-wasm` and the Turso driver on a local or embedded-replica database: the driver compiles a `ROW_NUMBER()` window over the read's own scoped selection. Every other driver (in-memory, Turso's remote connection, MongoDB), an object with an `afterFind` hook and an object with object-scoped read middleware refuse with `INVALID_QUERY` / 400 before anything is read. The Turso driver's remote face refuses the directive itself too.
  - New exports: `LATEST_PER`, `LATEST_PER_MAX_KEYS` and the `LatestPerRequest` / `LatestPerOrder` / `LatestPerOutcome` types from `@objectstack/objectql`; `LATEST_PER_DIRECTIVE`, `latestPerDirectiveOf` and the `LatestPerDirective` / `LatestPerDirectiveOrder` types from `@objectstack/driver-sql`; `McpLatestPer` from `@objectstack/mcp`. The request rides an in-process read option, never a wire or query key; `@objectstack/spec` is unchanged.
  
  Without `latestPer`, `query_records` and every read are unchanged.
- dbb2f68: feat(mcp): a record with its related records in one call — `expand` on `query_records`, `related` on `get_record`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `query_records` takes `expand`: up to 3 of the queried object's lookup, master-detail, user or tree fields, each answered as the record it names, one level deep. `get_record` takes `related`: up to 3 child objects that point at the record, each answered as a list of at most 20 rows (never above the tool's `maxQueryLimit`), as `{ record, related: [{ object, field, records, total, hasMore }] }`.
  
  - Every object a new read shape reaches is judged by the MCP read guard exactly as the object the call names. A target the guard refuses refuses the whole call with `PERMISSION_DENIED` / 403 before any record is read. A related object whose definition is not served to the caller refuses it with `OBJECT_NOT_FOUND` / 404, also before any read.
  - An `expand` name that is not a relationship field of the object as the caller is served it, and a `related` link `field` that does not point at the record, are refused with `INVALID_FIELD` / 400 before any read. A child that points at the record through several fields needs `field`.
  - `expand` runs through the engine's one expansion path: one batched `id IN (...)` read per field, under the target's own permissions, row-level security and field masking. It combines with `latestPer`. Only the read guard's refusal refuses the call: a record the caller may not read on an admitted target object is not expanded, and the field keeps its stored id.
  - A related list is one `query_records` read of the child, filtered only by the link to the record, with the child's own `fields` and `orderBy` and no caller filter. It is read only after the record itself. A list with more rows than its cap carries `truncated: true`.
  - Each related list carries the delegation notice `query_records` carries (`delegationNarrowed`, `warning`) when the agent ceiling narrowed the read.
  - The record and each related list carry `withheldFields` exactly as a plain `get_record` and a plain `query_records` of that object do.
  - The stdio bridge serves `expand` too, built as the data door builds it (a target that does not serve `get` keeps its stored id). `McpDataBridge.query` gains an optional `expand` member.
  
  Without `expand` or `related`, both tools answer exactly as before. `@objectstack/spec` is unchanged.
- 09ba0c7: docs(skills): the `objectstack-ask` skill and the `list_datasets` output schema ask back only about a word with a measure among its `candidates`
  
  Clause-②: no
  Metadata-protocol: none
  
  The `list_datasets` tool description and the MCP `initialize` selection rule already scope the ask-back: "A word whose candidates are all dimensions is at most a possible grouping: never ask about it, and it never stops a matched measure." Two texts a connected client also reads still said to ask about every word with candidates. The skill now carries the same sentence, and the schema description states the same scope in its own words.
  
  - The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it. Step 2's `candidates` row is now two rows. A word with a measure among its `candidates` is asked about the same way as a word that matches several measures; with one candidate, the client asks whether it is the one meant. A word whose `candidates` are all dimensions is at most a possible grouping: the client never asks about it, and it never stops a matched measure. So 「按行业看销售额」, where 销售额 matches a measure and 「按行业」 is only near a 行业 dimension, is computed and grouped with no question back.
  - `@objectstack/spec`: the description of `ListDatasetsOutputSchema.candidates`, which `list_datasets` serves in its `outputSchema`. It said every candidate is offered for a clarifying question. It now says the clarifying question is for a term with a measure among its candidates, and that a term whose candidates are all dimensions is offered them as a possible grouping, not for a question, and does not stop a matched measure. It states what the candidates are offered for and does not carry the sentence above: the instruction stays in the tool description and the skill. The doc comment of `DatasetTermCandidateSchema` says the same. No shape changes: `candidates` holds the same entries in the same order.
  
  The new skill row is paid for inside the same file, by removing text that restated another line of it: the `candidates` row's own listing instruction and "Do not pick one." (the row above states both, and the row now says "Ask the same way"), "A word matches nothing, and" in its left cell (step 1 says a word that matched nothing may have `candidates`), and "on the answer" in that step 1 bullet. `packages/mcp/src/ask-skill.generated.ts` is regenerated from the skill and `content/docs/references/ai/dataset-tools.mdx` from the spec; no code path changes.
- abb40ae: docs(skills): the `objectstack-ask` skill reads `withheldFields`, asks `aggregate_records` for a top or bottom N, and answers "how many" from `totalGroups`
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it, now tell a connected client three things. In step 4: a `query_records` or `get_record` answer whose `withheldFields` names a field means the field exists but is hidden from the caller, so the client says it is not visible, never that it is empty; and a top or bottom N is asked of `aggregate_records` with `orderBy` (an aggregation alias or a group key) and `limit: N`, so the database ranks and cuts the groups. In step 6, one bullet covers `truncated: true`: more rows or groups existed than came back, so the client says the result is partial, and cites `totalGroups` (answered by `query_dataset` and `aggregate_records`) as how many groups existed before the cut; a `query_dataset` answer without `totalGroups` has an unknown total, never `rowCount`. A capped `query_records` page keeps stating its own `total`, which the bullet leaves alone.
  
  The two per-tool `truncated` sentences that bullet replaces are removed from steps 3 and 4. `packages/mcp/src/ask-skill.generated.ts` is regenerated from the skill; no code path changes.
- ec92c7c: Clause-②: no
  Metadata-protocol: none
  
  The MCP `query_records`, `aggregate_records` and `get_record` tool descriptions now say what a refusal's `notRecorded` member means: what it names is not recorded in this app, so the model follows the refusal's `ifNotRecorded` sentence and never reports 0 or empty for it. The refusal members and their sentences are unchanged. A `where` (or an aggregation `filter`) that carries the search companion key `__search` beside a field the caller's schema does not show no longer names `__search` in `notRecorded.fields`: the key is the engine's own search column, never a field the caller's app records.
- 53c9575: feat(mcp): the MCP door can search and read the installed apps' manuals, and tells the client how to answer a question about the app
  
  Clause-②: yes
  Metadata-protocol: none
  
  An AI client connected over MCP (a user's own Claude, Cursor, …) can now answer "what is X?" and "how does this approval work?" from the manuals the installed apps ship, instead of from its own guess:
  
  - **`search_package_docs({ terms, package? })`** finds the pages whose title, a heading or text contains one of the terms (case aside, in the page's base text or a translation). Pages that contain more of the terms come first, then pages where the terms sit higher (the sum of title 3, heading 2, text 1), then by title; at most 10, each with an excerpt, its manual and, where the page has one, its console address (`/_console/apps/<package>/docs/<book>/<page>`) to cite. The heading parse is line-based and linear.
  - **`read_package_doc({ name, package?, locale? })`** reads one page: its title, manual, Markdown content and, where the page has one, its console address (cut at 60,000 characters, and the answer says so).
  - **Who sees what.** Both tools read the `doc` items through the `/meta/doc` docs-audience gate (ADR-0046 §6.7) with the request's execution context as the caller: a page the caller may not read is neither found nor read, and answers as not found. On an OAuth grant the request is an agent acting for the person who consented, and a permission-set audience is read against that person's own permission sets (ADR-0090 D10), never the token's scope-derived sets. Both are read tools: they register for an API key, a session, or a token granted `data:read`. The runtime's HTTP bridge carries them where the protocol serves the `/meta` list read; the stdio bridge does not.
  - **The answer order.** Where both tools register, the HTTP `initialize` instructions say: read the manuals first; answer a concept from the manual, and label a general explanation as one when no page covers it; for a process or rule, also read its real definition, which wins where the two differ; end with each page's title and url. The rule names a definition reader only where the connection lists one (`describe_metadata`, else `get_metadata_item`, both under `metadata:write`); without one it says to answer from the manual and state that the configured process was not checked. A host's own instructions and a configured `instructions` option are served unchanged.
  
  The two names are the ones the cloud AI runtime already registers, so `MCP_DOOR_TOOL_NAMES` (`@objectstack/spec/system`) now lists them too; `PLATFORM_PROVIDED_TOOL_NAMES` is unchanged. No metadata key, value or default changes.
- ea58563: Clause-②: yes — widening: on a delegated agent token whose scope reaches the docs tools, a permission-set-gated package doc is now found and read when the delegating person holds that set (ADR-0090 D10, ceiling ∩ delegator); nothing served today is refused, a non-holder and a token without docs-tool access still see nothing. Seat runs a contract read before ready; security#2 checks the head read-only before merge.
  Metadata-protocol: none
  
  fix(runtime): on an OAuth MCP connection, `search_package_docs` and `read_package_doc` judge a manual's permission-set audience by the delegating person's own permission sets
  
  An OAuth token makes the request an agent acting on behalf of the person who consented (ADR-0090 D10). The two app-docs tools used to judge a manual whose audience is `{ permissionSet }` against the token's scope-derived permission sets, so a person who holds that set could not find or read the manual from their own AI client, while the Console showed it to them.
  
  Now, on such a connection:
  
  - The token's scope still decides whether the docs tools are reached at all (`data:read`). A token without it is served neither tool, whatever the person holds.
  - The audience reads the person's own permission sets, resolved by the same grant resolution a request uses, in the organization the request runs in: the one the token's consent bound, while the person's membership there is current. A person with no user row holds no set here. A person whose membership there has ended is read with no active organization, as their own session is, so no grant stored in an organization applies.
  - The token's own permission sets are never added to the person's: a manual whose audience is one of the token's scope sets stays closed unless the person holds it.
  - Manuals with the default audience answer as before. API keys, signed-in sessions and AI service accounts keep their own permission sets.
  
  Both tool descriptions now say so: on an OAuth connection, the person's own permission sets decide, never more.
- 61831d2: feat(mcp): export the app-docs answer-order rule and its served-check from the package barrel
  
  Clause-②: yes — widening: four new exported symbols on the published `@objectstack/mcp` barrel (`packageDocAnswerRule`, `packageDocToolsServed`, `definitionReaderOf`, `DEFINITION_READER_TOOL_NAMES`); nothing removed or refused. Seat runs a contract read before ready.
  Metadata-protocol: none
  
  `@objectstack/mcp` now exports `packageDocAnswerRule(definitionReader?)`, `packageDocToolsServed(bridge, options)`, `definitionReaderOf(toolNames)` and `DEFINITION_READER_TOOL_NAMES`. A host that writes its own `initialize` text (`instructions` / `dataOnlyInstructions`) can carry the same "read the manuals first, end with sources" rule the open server appends to its default text: send it where `packageDocToolsServed` is true, naming the reader `definitionReaderOf` picks from the tool names the connection lists. The open server calls the same exports, so there is one copy of the sentence. Nothing else changes.
- 81f2ff8: feat: an answer whose translations could not be read says so, as `translationWarning`
  
  Clause-②: yes (widening) — `GetMetaItemsResponseSchema`, `GetMetaItemResponseSchema` and `QueryDatasetOutputSchema` gain the optional string `translationWarning`; the MCP `list_objects` and `describe_object` answers gain the same optional member, and `DiagnosedObjectListing` and the dataset tools' `DatasetToolSource` gain the optional `translationWarning` they carry it in; `DatasetToolsDeps` gains an optional `logger`
  Metadata-protocol: added
  
  When the deployment's i18n service resolves but its translations cannot be read (its `getLocales` or `getTranslations` throws), the metadata and dataset answers are served in the authored language, untranslated. Until now only `list_datasets` told the caller why; every other answer looked exactly like one for a locale with no translation. These answers now carry `translationWarning`, one fixed sentence saying the translations could not be read, beside what they serve: `GET /meta/:type` and `GET /meta/:type/:name` on both HTTP hosts (the REST server and the runtime dispatcher), the MCP `list_objects` and `describe_object` tools on both transports, and `query_dataset`. It is present only on such a fault, so an answer whose translations were read is byte for byte what it was. `list_datasets` keeps the `partial` and `warning` it already serves for the same fault. Every warning sentence here, `list_datasets`' warning when the dataset catalogue itself cannot be read, and `query_dataset`'s 503 refusal when the dataset read fails, are now the platform's client-facing failure text: a fixed sentence, with the original error in the server log only. A list answered as a bare array (a protocol that answers without the `{ type, items }` envelope) has no member to carry it; the server log says the fault either way.
  
  Three more places read the i18n service's whole catalog with no guard, so the same fault failed them with an unhandled error:
  
  - An object save and the stored-metadata migration (its preview and its apply pass, from the REST route, the runtime dispatcher and `os migrate meta`) read the catalog to tell a translated label a Studio session sent back from one the author typed. Both are now refused as 503 `SERVICE_UNAVAILABLE`, a declared refusal whose fixed sentence reaches the HTTP caller ("The translations could not be read, … nothing was saved or migrated. Retry once the translations can be read."), and nothing is stored; the i18n error is logged on the server. Retrying once the translations read again saves the same body. Going on without the catalog would have stored translated labels as the authored ones, or counted an echoed stored row as canonical.
  - A dataset query's select-option labels and the upload page's object and field labels are now served as declared, with one `warn` line saying the translations could not be read.
  
  Nothing to migrate.
- 80da086: Clause-②: no
  Metadata-protocol: none
  
  The open MCP door's default `initialize` instructions now say where the usage guide is served: a `GET` on the MCP endpoint's path plus `/skill` (by default `/api/v1/mcp/skill`) returns the `SKILL.md` that carries the teaching text the tool descriptions no longer hold. A host's own instructions and a configured `instructions` text are unchanged. `run_action`'s description again says what a `no_confirmation_service` refusal leaves the caller: a person performs the action in the app, and the agent does not make the same change with another tool.
- ddceb22: fix(runtime)!: `callData` refuses a disabled package's data at every relation hop and for a system context too; the MCP stdio bridge asks every hop
  
  Clause-②: yes (narrowing: `callData` newly refuses 404 `OBJECT_PACKAGE_DISABLED` for a nested-relation condition into a disabled package's object at any hop, not only directly beneath the queried object's lookup, for every caller including a system context, and refuses a disabled package's addressed object for a system context and on a host with no protocol service; a non-system caller is also refused 404 `OBJECT_API_DISABLED` / 405 `OBJECT_API_METHOD_NOT_ALLOWED` for an unexposed target past the first hop, on `callData` and on the MCP stdio bridge; no export is added or removed)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed or renamed, and nothing stored is rewritten: every moved answer is what the protocol's data route already answers for the same object and the same condition. A caller that needs those records re-enables the package or exposes the object. -->
  
  **BREAKING** for callers of `callData` on an environment that disables a package or declares an object unexposed, and for the MCP stdio bridge. The engine lowers a condition beneath a condition (`{ "c_ref": { "b_ref": { "field": VALUE } } }`) up to three relationships, reading each related object, so the refusal that stopped at the first hop still answered a count of 1 for a stored value and 0 for any other one relationship further. The protocol's data route refuses every hop and every caller.
  
  - FROM: `callData`'s `aggregate` arm and its no-protocol `query` fallback asked only the first hop of a relation condition, and skipped the disabled-package question for a system context; on a host with no protocol service, a disabled package's object addressed directly was served to every caller, and so was any disabled package's object addressed by a system context on the `aggregate` arm. The MCP stdio bridge asked the exposure question of the first hop only.
  - TO: every target on the way is asked, disabled package first and then exposure, and refused with its full position as `param` (for example `where.c_ref.b_ref`). The disabled-package question is asked of every caller, a system context included, for the addressed object and for every relation target; the exposure question still skips a system context. The MCP stdio bridge asks both questions at every hop of a non-system caller's condition.
  
  Who changes: a host that hands `callData` a system context (`HttpDispatcher.handleMcp` / `buildMcpBridge`, `dispatchAction`) now gets the data route's refusal for a disabled package's data; no door in this repository hands `callData` a system context, and a hook's `ctx.api` never passes through it. The fix for a caller that needs the records: re-enable the package, expose the object, or filter on the lookup's stored id. An environment with no disabled package and no unexposed object sees no change.
- 8aecf6d: feat(mcp,service-knowledge): the MCP door serves `search_knowledge`, and a skill MCP withholds is no longer withheld in silence
  
  Clause-②: yes
  Metadata-protocol: none
  
  **`search_knowledge` over MCP.** An app that mounts the knowledge service (`KnowledgeServicePlugin`) now has its knowledge sources searchable from any MCP client: `tools/list` lists `search_knowledge` wherever the kernel holds a `knowledge` service and the connection's grant reaches the read family (`data:read`, or an API key or session, which carry no OAuth grant). Before, no MCP connection served a knowledge tool, so a BYO-AI client could not reach an app's knowledge base at all, and every skill whose `tools` named `search_knowledge` was dropped from `prompts/list`.
  
  - **One definition, one executor (ADR-0149 D2).** `@objectstack/service-knowledge` exports the tool's `AIToolDefinition` (`getKnowledgeToolDefinitions`) and its executor (`createKnowledgeTools`, also `KnowledgeService.knowledgeTools()`). The MCP door registers the definition as the service hands it over, on HTTP and on stdio, and holds no copy of its description or argument schema. Arguments: `query` (required), `sourceIds` (at least one id; omit it to search every source, and an empty list is refused `VALIDATION_ERROR` rather than answered with no passage), `topK` (1 to 20, default 5); any other key is refused before the search runs.
  - **As the caller.** Each call runs with the caller's execution context, and the knowledge service re-checks every passage indexed from a record against the caller's row-level security; on an OAuth connection that is the delegating person's own reach.
  - **Only `aiExposed` sources.** The tool searches only the sources whose `aiExposed` is not `false`, and refuses a `sourceIds` entry naming any other source with `NOT_FOUND` and the sentence an unknown id gets, so an agent never learns a withheld source exists. `IKnowledgeService.search` itself is unchanged: it still searches a source its caller names explicitly, because it also serves platform callers that are not agents.
  - `MCP_DOOR_TOOL_NAMES` (`@objectstack/spec/system`) lists `search_knowledge`, so `os lint` resolves it for a skill offered over MCP, as it already did through the platform registry.
  
  **A withheld skill is said, twice.**
  
  - **Authoring time.** The `ai-skill-tool-unresolved` rule gains a verdict for a skill MCP would offer as a prompt (`instructions`, not `mcpPrompt: false`, not `active: false`) whose `tools` names one of the `ask` product's data tools no MCP connection serves (`aggregate_data`, `query_data`, `visualize_data`): the name resolves, but MCP withholds the skill from every `prompts/list`, and the warning names the tool. Fix: bind tools both doors serve, or set `mcpPrompt: false` on a skill written for the in-product agents.
  - **Runtime.** On the HTTP door, each `prompts/list` that withholds a skill logs one `debug` line naming the skill and each bound tool the connection does not serve.
- 73d5e34: fix(mcp)!: the stdio data bridge refuses a disabled package's data to every caller — a system context, and any caller on a host with no `protocol` service, included
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  Skills-docs: none — no skill under `skills/**` says the stdio bridge serves a disabled package's data, to a system context or on any host; `content/docs/permissions/system-context.mdx` row 15 now says the bypass covers API exposure only
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed, renamed or re-shaped: the change is which callers one runtime data door of the MCP stdio transport serves. Nothing `objectstack migrate meta` reads names it, and stored rows are untouched. -->
  
  **BREAKING** for a host that hands the stdio data bridge a system context, or that registers no `protocol` service, and reads a disabled package's objects through it: those reads and writes are now refused `404 OBJECT_PACKAGE_DISABLED`, as `callData` (the HTTP `/mcp` bridge and every action door) already refuses them.
  
  The bridge asks the disabled-package question first, of every caller, before its API-exposure gate: of the addressed object on every verb (`query`, `get`, `create`, `update`, `remove`, `aggregate`) and of every nested-relation condition's target, at every hop, with the condition's position as `param`. The relation conditions are found on the engine registry's own field map, as `callData` finds them, so a condition the engine lowers is asked even where neither the protocol nor the metadata service holds the object's definition. A `query_records` `expand` into such an object is withheld: the row is served, the related record is not. The question is the engine registry's `isObjectPackageDisabled`, the predicate `callData` asks, so a host with no `protocol` service refuses too. The `objectstack://` record resource asks the same question. A system context still skips the exposure question (`apiEnabled` / `apiMethods`), as before.
  
  The fix: re-enable the package to read its data again. Nothing else changes for an enabled package.
- 021524c: feat(spec,ui): a field can be read-only by hand at the console while actions, imports, the API and flows keep writing it (`uiReadonly` / `uiReadonlyWhen`)
  
  Clause-②: yes (widening: two new optional authorable keys `Field.uiReadonly` and `Field.uiReadonlyWhen`)
  Metadata-protocol: added
  Skills-docs: follow-up #37405
  
  A status column that only moves through actions, or a field an integration fills, used to have no honest declaration: `readonly: true` also strips every client write, so the action, the import and the API lost the field too. Fields now carry two lock tiers:
  
  | | server lock: no client writes | hand lock: no person edits at the console |
  |:--|:--|:--|
  | always | `readonly` | `uiReadonly` |
  | conditional | `readonlyWhen` | `uiReadonlyWhen` (CEL, the same scope as `readonlyWhen`) |
  
  - **`uiReadonly: true` / `uiReadonlyWhen`.** These console surfaces lock the field: the create and edit dialogs (the field is left off them and out of the payload they submit, so a create from the console lands on the field's `defaultValue`, and a `required` field therefore needs one), the record page's inline edit and stage path, the highlight-strip chip, grid inline edit and its multi-row save, kanban drag between columns grouped by the field, calendar drag, and the line-item grid (a `uiReadonly` child field is not a derived column, and an authored column over it is locked; a `uiReadonlyWhen` one locks its cell per row). The Gantt, the timesheet cell, the kanban swimlane drag and the in-app assistant do not read the keys yet. The engine never reads either key, so REST, import, declarative and script actions, and flows write the field, and the object's validations (a `state_machine`, for one) judge each write.
  - **`uiReadonlyWhen` is judged on an existing record only** (the create dialog does not read it, nor does a new line-item row), over the host's predicate scope on every surface. Grids and list views fetch the operands of a shown or dragged field's lock predicates. A predicate that cannot be evaluated LOCKS the field (no server judges the hand lock), the edit dialog refuses to submit until it is fixed, and `os validate` checks it as it checks `readonlyWhen`.
  - **Refused: `uiReadonly: true` beside `readonly: true`** (at `['uiReadonly']`, at every door that parses a field: `defineStack`, `os validate`, metadata save). Keep one: `readonly` when no client may write the field, `uiReadonly` when people at the console may not. `uiReadonlyWhen` beside `readonlyWhen` is accepted.
  - **Kanban: a `readonly` lane field no longer drags.** The board read no field lock before, so a card grouped by a `readonly` field could be dragged and its PATCH was silently stripped. The board now reads both locks.
  - **`@object-ui/core` exports the one verdict:** `fieldReadOnlyByHand(def, record?, context?)`, `fieldStaticallyReadOnlyByHand(def)`, `fieldHasConditionalHandLock(def)`. `resolveFieldRuleState` takes `uiReadonlyWhen` in its rules and `uiReadonly` in its statics. The import wizard's target mapping and the Studio/designer reads stay on the raw `readonly`.
  - **MCP `describe_object`** reports `uiReadonly` and `uiReadonlyWhen` as their own keys where set (never folded into `readonly`, which tells an agent to leave the field out of a write), on the HTTP and the stdio transport, and the tool description names them.
  - **Censuses and Studio.** The FLS reference scrub classifies both keys (`@objectstack/metadata-core`: `uiReadonly` kept, `uiReadonlyWhen` an expression position). A caller denied a field the `uiReadonlyWhen` reads is served the field with `uiReadonly: true` in place of the predicate, so the lock never opens for them. The Studio field form offers both rows beside Read-only and Read-only when, with their labels and help translated in every metadata-forms locale pack (`@objectstack/platform-objects`).
- 204356a: The runtime protocol moves to 19: `PROTOCOL_VERSION` reads `'19.0.0'`, so a runtime built from this release refuses a manifest that declares `engines.protocol: '^18'`.
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  **BREAKING for app and package authors on the v19 prerelease line.** The load-time handshake (ADR-0087 D1) compares the major of a manifest's `engines.protocol` range with `PROTOCOL_VERSION`. At protocol 19 a range that admits only 18 is refused before any metadata loads, with the diagnostic `OS_PROTOCOL_INCOMPATIBLE` naming the declared range and the runtime's protocol.
  
  - **What you change.** In each manifest you author (`objectstack.config.ts`, and every package manifest in a multi-package app), move `engines: { protocol: '^18' }` to `engines: { protocol: '^19' }`. `os migrate meta --from 18 --write` rewrites the range for you in a root `defineStack` manifest, at the key the handshake reads. A manifest `composeStacks` composes from several packages has no one literal to rewrite, so there the command writes nothing and lists the range for you to change by hand in each package manifest. The upgrade guide's protocol 19 step carries the same prescription (`protocol-18-range-refused`).
  - **Who is affected.** Only a project that installs a `19.0.0-next.N` prerelease. The npm dist-tag `latest` stays on 18.x until 19.0 GA, and an 18.x runtime keeps admitting `'^18'` and refuses `'^19'`, so move the range together with the `@objectstack/*` versions, not before them.
  - **What moved in this repository.** Every example app, `examples/app-multi-package`'s two packages, the three connector apps under `packages/apps/`, the docs snippets and the two examples in `@objectstack/mcp`'s README now declare `'^19'`. The `create-objectstack` blank template keeps the scaffolder's own major until the version pass stamps it `'^19'` together with its `@objectstack/*` versions.
  
  <!-- adr-0087: registered protocol-18-range-refused -->
- f131c83: fix(mcp,runtime): `get_record_context` reads a package's context packs on both MCP doors
  
  Clause-②: no
  Metadata-protocol: none
  
  A deployment serving context packs (`aiContexts`) answered every `get_record_context` call with `RESOURCE_NOT_FOUND` ("No context pack named … reads object …"), on the HTTP `/mcp` route and on stdio alike. Both doors read the packs from the protocol's served `ai_context` listing, which carries the read path's `_diagnostics` on every item; the record-context executor parses each pack with the closed `AiContextSchema`, so it dropped every one as an unrecognized key.
  
  Both doors now hand the executor the authored packs: the listing passes through `stripReadDecorations` (`@objectstack/spec/kernel`), which removes exactly the read decorations (`METADATA_READ_DECORATIONS`) and keeps the ADR-0010 protection envelope (`_packageId`, `_provenance`, `_lock`, …) the schema declares. The executor's parse is unchanged. Nothing to do on upgrade.
  
  For anyone implementing a `RecordContextDoor`: `listContextPacks` hands over the authored packs with the read decorations removed (`stripReadDecorations`), or the executor drops them.
- 8d60333: fix(service-record-context): get_record_context leaves out a related child the caller is not served, and both MCP doors hand over the caller's queryable fields and their page cap
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  ADR-0160 D3 "Object level", as amended, and its second amendment. No pack, key or code changes. The published surface widens by optional members only: `RecordContextDoor.pageCap?()`, and `StdioDataBridgeDeps.security` may carry `getQueryableFields`; `@objectstack/types` adds `resolveQueryReadPageCap`.
  
  - **A related child this caller is not served is left out, not refused.** The answer carries the root and every served section, with the one `not_visible` note, and names the child nowhere; nothing of the child is read after its object-level judgement, its published definition included. A child is still refused whole, as before, when a gate refuses it for everyone: the read guard, or API exposure — which is now asked before the served definition, so a child whose package is disabled (`OBJECT_PACKAGE_DISABLED`, which also serves its object to nobody) keeps its `PERMISSION_DENIED` refusal. A served-definition read that fails refuses the call, unnamed, and is never read as a narrowing.
  - **Both doors supply `queryableFieldsOf`.** The `/mcp` door and the stdio door now hand the executor the security service's `getQueryableFields` answer for the caller they resolved, so a related list's `where` or `orderBy` is judged on that answer before the read. A field outside it drops the section with the note, and is never refused by the engine's guard; a masked field this caller is served whole (its unmask capability held) is now filtered and sorted on, where the fallback dropped the section.
  - **A door's page cap is a stated cut.** A door may report its page cap (`pageCap`, optional); the executor then asks a related list for at most that many rows, cuts the list one row under it, and states the cut. Both doors report the deployment's smaller read limit (`OS_DATA_MAX_PAGE_SIZE`, `OS_DATA_QUERY_ROW_BUDGET`). Before, under a maximum page size below a list's cut plus its probe row, the `/mcp` door refused the whole call `MAX_RECORDS_EXCEEDED` and the stdio door read the full list.
  - The `related_truncated` note kind's doc line, and the `rows` and `truncated` descriptions of a related list in the tool's output schema, now say a list is cut at its entry's `limit`, at the row cap, or below either at the door's page cap.
  - `@objectstack/types` exports `resolveQueryReadPageCap()`: the smaller of `OS_DATA_MAX_PAGE_SIZE` and `OS_DATA_QUERY_ROW_BUDGET`, `undefined` when neither is set. Both doors answer `pageCap` from this one function, so they cut at the same row.
- c279520: feat(mcp): `describe_object` reports an object's whole-record hand lock (`uiReadonlyWhen`), and its description says how to read it
  
  Clause-②: yes (widening: one new optional authorable key, `ObjectSchema.uiReadonlyWhen`)
  Metadata-protocol: added
  
  The stdio transport and the `objectstack://objects/{name}` resource answer the object's `uiReadonlyWhen` predicate text at the top level where authored, the twin of the HTTP transport. The tool description names it: while it holds, a person cannot edit any field at the console — a field that lists its own `uiReadonlyWhen` is judged by that predicate instead, which may itself lock it, and one listing `uiReadonly: true` is always locked; an agent's write may still set every field, judged by the validations.
- 5797c2a: fix(mcp): a tool argument that fails the published JSON Schema is refused with the platform's coded refusal
  
  Clause-②: no
  Metadata-protocol: none
  
  On both MCP doors (Streamable HTTP and stdio), a `tools/call` whose arguments fail the tool's published JSON Schema used to come back as the SDK's own text, `MCP error -32602: Input validation error: …`, with no `code` and no `status`, and with every unknown key echoed exactly as sent (a raw newline or NUL included, however many there were).
  
  It now answers the same coded tool error every other refusal on these doors answers: `isError: true`, one text content holding `{ "error": { "code": "VALIDATION_ERROR", "status": 400, "message": "Invalid arguments for tool NAME: …" } }`. The message still names each problem at its path, and an unknown key's rename advice (`sort` → `orderBy`) is kept. The keys are echoed bounded and sanitised: at most five unknown keys per object are named and the rest are counted, each key is cut at 64 characters, and every control character is written as its escape. A client that matched the `-32602` text should branch on `error.code` instead.
- b0505c0: feat(mcp): a refusal with several declared reasons names every line to the agent
  
  Clause-②: no
  Metadata-protocol: none
  
  A hook or `script` action that refuses with a declared `reasons` list answers `userMessage` as the listed sentences joined by a line break, the code's own `message` closing them, and the `/api/v1/data` door bounds that `userMessage` at 500 characters. The record data tools (`create_record`, `update_record`, `delete_record`, and the other record tools that render the `/data` answer) serve the door's value, so on a long list an agent read a cut sentence and lost the closing line.
  
  Every MCP tool that renders a door's `userMessage` (`run_action`, `resume_run` and the record data tools) now adds a second text block to such a refusal: every listed line, whole and in the order thrown, then the closing line. The lines are read from the error's `refusals` through `declaredRefusalLines` (`@objectstack/types`), the reader every door uses for `details.refusals`. The closing line is the part of the error's own unbounded `userMessage` after those lines; when that text does not begin with the lines, the block carries the lines alone. The first block, the coded envelope, is unchanged. A refusal with one reason, a `PERMISSION_DENIED` answer, a fault, and an answer with no `userMessage` get no second block.
- 1af67b2: Clause-②: no
  Metadata-protocol: none
  
  MCP tools: a refusal an app declares at 403 now names its reasons to the agent.
  
  A refusal with several declared reasons, thrown under the app's own code at `status: 403`, is served as
  `PERMISSION_DENIED` with the app's code in `declaredCode`, as every door demotes an unregistered code. The
  second text block that names every reason, whole and in order, was withheld for it, because the tools withheld
  the block on any `PERMISSION_DENIED`. They now withhold it only on the security gate's own refusal (a
  `PERMISSION_DENIED` with no `declaredCode`). Both REST doors already serve the same caller those lines as
  `details.refusals`. The gate's refusal is unchanged: no block, and none of its `details`.
  
  The block's lead now reads "Tell the user every line below, whole and in this order, in place of userMessage:".
  It used to say the door "may have cut" the `userMessage`, which `run_action` and `resume_run` never cut.
  `delete_records` is unchanged: each refused group's `reason` already names every listed line whole, the
  closing line last.
- aca4960: fix(mcp): the MCP doors write their 5xx fault lines through the host's logger
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The `/mcp` and stdio doors log a tool's or the record resource's server fault once, for the operator: through `logServerFault` (`@objectstack/types`) for the data and metadata tools, `list_actions` and the record resource, and as the actions door's operator lines for `run_action` and `resume_run`. They wrote those lines to the console, outside the host's log sink. `MCPServerRuntime` now hands its configured logger to them, and `MCPServerPlugin` builds the runtime with the kernel's logger. So the host's logger handles the line, with its configured `redact` list, which replaces the default words (`password`, `token`, `secret`, `key`) rather than adding to them. Object members of a cause are redacted by field name.
  
  `RegisterObjectToolsOptions` and `RegisterActionToolsOptions` gain an optional `logger`. A runtime or a direct `registerObjectTools` / `registerActionTools` caller with no logger keeps the console fallback. The answer a client reads is unchanged byte for byte.
- d769237: docs(spec,mcp): the `uiReadonly` / `uiReadonlyWhen` hand lock binds the in-app assistant too
  
  Clause-②: no
  Metadata-protocol: none
  
  The in-app assistant acting for a person now judges the hand lock on its record writes, so the descriptions no longer say it "does not honour it yet". The lock binds people and the in-app assistant acting for a person alike.
  
  - **`uiReadonly` describe and reference docs**: the field reference now lists the in-app assistant among the surfaces the lock binds.
  - **Field and object metadata-form help texts** (`uiReadonly`, field and object `uiReadonlyWhen`): the closing sentence says the assistant honours the lock too, in every locale bundle.
  - **MCP `describe_object`**: the uiReadonly clause says neither a person at the console nor the in-app assistant acting for a person may edit the field; a write through MCP may still set it, judged by the validations, as before.
  
  Text only: no schema, key or behaviour changes.
- 0771cdd: feat(mcp): `get_current_user` tells an MCP client's model who is signed in
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The `/mcp` route lists a new read-only tool, `get_current_user`, for an API key, a session and an OAuth token that grants `data:read`. It answers the caller's own facts: their user id and name, their active organization, and their primary business unit (`sys_user.primary_business_unit_id`) followed by each parent unit up to the top of the tree, each with its `name` and `kind`. Every read runs as the caller through the data API's permissions, row-level security and field masking, so a unit the caller may not read is left out (never named) and `businessUnitNote` says where the chain stops, or that no primary unit is recorded; a read that fails for any other reason fails the call with its coded error rather than reading as a permission limit. It takes no argument and answers nothing about any other user. A deployment with no business units answers the user and organization.
  
  Where the tool registers and neither the host nor the operator writes the `initialize` text, that text gains one sentence pointing the model to the tool; the sentence is the same for every caller. `@objectstack/mcp` exports the answer's types, `McpCurrentUser` and `McpBusinessUnitFact`, for a host that implements `McpDataBridge.currentUser`. The stdio transport does not list the tool. The identity is resolved by one runtime function that any later door needing the asker's identity can reuse.
- 91fc398: feat(service-knowledge)!: a knowledge service the runtime mounts holds its sources without an embedder or its deployment store
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered knowledge-service-held-without-embedder-or-store -->
  
  **BREAKING** for a self-hosted deployment whose knowledge service the runtime mounts (the stack declares `requires: ['knowledge']` or ships a `knowledgeSources` entry) and which, at boot, has no embedder or no deployment knowledge store mounted. Such a deployment used to start its boot build, record sync and reconcile job, list `search_knowledge` on MCP, and answer every build and search with an error from a stand-in embedder; a source on a store the application registered was built and searched with no embedder saved. Mounted is not enabled now (ADR-0161 K8, the dated note on item 12): the service is enabled by configuration, read once at `kernel:bootstrapped`, and without both halves every source is held, whichever store it names.
  
  - **`@objectstack/service-knowledge`.** `KnowledgeServicePlugin` takes `runtimeComposed: { declared }`. When set, the plugin reads the embedder and the deployment store at `kernel:bootstrapped`; without both, `KnowledgeService` holds every source: loaded and listed, never built, synced, reconciled or searched. It hands out no `search_knowledge` definition while the reading is pending or held; `search`, `rebuildSource` and `reindexSource` answer `503` with code `SERVICE_UNAVAILABLE` and a message naming the missing half and the fix; a dropped source keeps its index and no store is called. No lifecycle reap guard registers until the reading is enabled, so a retention sweep deletes rows on time. The boot logs one line: info when only a shipped source mounted the service and nothing was saved, warn when the stack declares `requires: ['knowledge']`, a saved embedder provider builds nothing (a provider saved without its key), or the store is missing. Never a boot refusal.
  - **`@objectstack/core`.** The capability composition passes `runtimeComposed: { declared }` with the knowledge service's deployment adapter; `declared` is true only when the stack lists `knowledge` in `requires`.
  - **`@objectstack/mcp`.** The stdio transport registers `search_knowledge` at `kernel:listening`, after the reading, only when the service hands out its definition; clients are told by `notifications/tools/list_changed`. A held service is never listed on either transport.
  - **`@objectstack/spec`.** The upgrade guide carries the `knowledge-service-held-without-embedder-or-store` entry.
  
  Unchanged: a knowledge service a host mounts itself (`KnowledgeServicePlugin` in `plugins[]`, no `runtimeComposed`) boots, builds and serves as before; a deployment with both halves builds, syncs and serves as before; stored sources are not rewritten or refused.
  
  ## FROM → TO
  
  - A deployment with knowledge sources and no embedder → save an embedder provider on the AI settings page (or register an `embedder` service from a plugin), then restart.
  - A deployment whose boot says its knowledge store is not mounted → mount that store, then restart.
  - An application whose own store embeds without the kernel's embedder → mount `KnowledgeServicePlugin` itself in `plugins[]`.
- d89d3e2: feat(mcp): a `search_package_docs` answer with no hit lists the manual pages the caller may read, so the agent can pick one by its title
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The manual search matches words, not meanings: a user's paraphrase of a word the manual uses ("潜在客户" for a manual that says "线索") found nothing, and the agent then said the manuals do not cover it. Now an answer with no hit also carries two optional members:
  
  - `contents`: the pages this connection may read, within `package` when it was sent, each as the address a hit carries (`name` and `title`; `package`, `book` and `url` where the page has a package), with no excerpt. The order is the Console's: manuals in display order (authored ones first, then each package's implicit manual), and each manual's pages in the order its tree lists them. Titles and manual names are in the request's locale, as `read_package_doc` serves them.
  - `contentsTruncated`: `true` when more readable pages exist than the 50 `contents` lists (`PACKAGE_DOC_CONTENTS_MAX_ENTRIES`); send `package` to narrow.
  
  The list is built from the same docs-audience read the search uses (ADR-0046 §6.7), so a page the caller cannot read adds no entry, no count and no flag. An answer with a hit is unchanged and carries neither member. The tool's description and the server's `initialize` answer-order rule (`packageDocAnswerRule`) now say to read the page whose title fits the question, and only when none fits to say the manuals do not cover it. No embedder is used and no manual text leaves the deployment.
  
  For a host implementing `McpDataBridge.searchPackageDocs` itself: the tool layer now passes `{ maxResults, maxContents }`; a member that ignores `maxContents` keeps working and answers no `contents`. The runtime's own member caps `contents` at the same 50 when a caller sends no `maxContents`, so the list is never uncapped.
- e542b7b: feat(service-analytics): a word that names the field a filtered measure candidate sums is answered from that field, not asked about
  
  Clause-②: yes (widening) — `DatasetToolsDeps` gains an optional `readFieldLabel`
  Metadata-protocol: none
  
  `list_datasets` no longer offers, as a candidate to ask back about, a measure that carries a `filter` and whose aggregated base field the word names: the word equals, or is inside, that field's label or its name (ADR-0149 D3, the amendment note of 2026-12-01). "hours" beside a measure "Billable hours" that sums the field `hours` under a filter is now answered from the field: `nextStep.note` names the field (object and field name), says to answer it with the object query tools labelled as not from a governed metric, and mentions the measure as a narrower declared metric. The measure stays listed in its dataset's entry; it is only absent from `candidates` for that word.
  
  The decision values are unchanged and read as declared: a word left with no candidate is `no_measure`; a word left with dimension candidates stays `candidates_only`, with the field named and no question; a word left with another measure candidate is still asked about, and the field answers only if that question settles nothing. Unchanged, and still asked about: a measure with no `filter` over the named field, a measure over a relationship path, and a word that names different fields through different measures. The take-out runs before the per-word cap of candidates, so a measure taken out uses no slot.
  
  Field labels are read by a new optional `DatasetToolsDeps.readFieldLabel` (the authored label and the translation-bundle label for the answer's locale). Both MCP doors (HTTP and stdio) wire it from the object `describe_object` serves; a host that does not tests the field's name only, as the `list_datasets` description says. The `list_datasets` description and the MCP `initialize` selection rule carry the rule in the same sentence, and the `candidates` and `nextStep.note` descriptions in `@objectstack/spec` say it.
- 38ab473: docs(skills): the `objectstack-ask` skill says a word that names the field a filtered measure aggregates is answered from that field, not asked about
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it, now state the rule `list_datasets`' description and the MCP `initialize` selection rule already carry (ADR-0149 D3, the amendment note of 2026-12-01). Step 1: a measure that carries a filter and aggregates a field the word names (the word equals or is inside the field's label or name; the name only where the host reads no field labels) is not offered for that word among `candidates`. A measure with no filter, or over a relationship path, is offered as before, and so is every measure when the word names different fields through different candidates. Step 2 has one new row: for such a word `nextStep.note` names the field, the client does not ask about that measure, answers from the field under the labelled fallback (step 4) and mentions the measure as a narrower declared metric; another measure candidate left for the word is asked about first, and the field then answers only if that question settles nothing.
  
  The instruction to list each candidate's label, its dataset's label and its description was written twice, in the several-measures row and in the paragraph under the table. It now has one home, the row, which also says "as written, one bullet each". `packages/mcp/src/ask-skill.generated.ts` is regenerated from the skill; no code path changes.
- f28c39f: feat(core): the bounded document text extractor is exported as `@objectstack/core/document-text`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The extractor MCP `read_file` reads PDF, Word, text and image files with now lives in `@objectstack/core` and is exported from a Node-only subpath, so a service that depends on the kernel package (an AI service handing a model a document's text instead of the document) uses it without depending on `@objectstack/mcp`:
  
  ```ts
  import { extractFileContent, ReadFileExtractionBusyError } from '@objectstack/core/document-text';
  
  const content = await extractFileContent(bytes, mimeType, fileName);
  // { kind: 'text', text, truncated, format, note? } | { kind: 'image', data, mimeType } | { kind: 'none', reason }
  ```
  
  It keeps every bound `read_file`'s extraction had (how many bytes to read at all stays the caller's cap: `read_file` keeps its 10 MiB `READ_FILE_MAX_BYTES`, and a text or image file is decoded on the calling thread at whatever size it is handed):
  
  - at most 100,000 characters of text (`READ_FILE_TEXT_MAX_CHARS`), 200 PDF pages, a 32 MiB inflated Word body and a 5 MiB image;
  - a CPU-time budget per PDF or Word extraction (`OS_MCP_READ_FILE_CPU_BUDGET_MS`, default 2000 ms), checked between pages and paragraphs, with a wall-clock ceiling of five budgets on a worker;
  - a `worker_threads` pool and a process-wide cap on extractions in flight (`OS_MCP_READ_FILE_MAX_CONCURRENT`, default 4); one more is refused at once with `ReadFileExtractionBusyError` (`SERVICE_UNAVAILABLE`, 503, `retryAfterSeconds`), never queued.
  
  Every caller in one process shares the bounds, the pool and the count, so the cap holds whoever asks, and through whichever copy of the package: an ESM `import` and a CJS `require` of the subpath (or two installed versions) share one state under a registered symbol, and `instanceof ReadFileExtractionBusyError` recognises a refusal from any copy. A host that bundles `@objectstack/core` into one file ships `dist/document-text-worker.js` (or `.cjs`) beside its bundle, or points the pool at wherever it put that file with `configureExtractionWorkerEntry` (the file is addressed by path; no `exports` entry names it). Without a worker, that copy extracts on the request thread under the same two bounds, said once at `warn`; another copy in the same process that finds its worker keeps reading on workers, and an idle worker serves any copy.
  
  The subpath is kept off the main entry, so a host that never reads a document never loads `unpdf`, which is now a dependency of `@objectstack/core` instead of `@objectstack/mcp`. `read_file` reads through the shared extractor and answers as before; the two host variables keep their names and defaults. One fix on the way: the pool now copies the bytes it hands a worker into a fresh `Uint8Array` instead of slicing them, so a Node `Buffer` (whose `slice` is a view over shared memory) reads on a worker instead of failing to transfer, which `read_file` answered with its could-not-read sentence, and the caller's `Buffer` is left intact. One operator-visible change: the one-time `warn` when no worker can start now reads `[document-text] PDF and Word text (read_file and every other caller) is extracted on the request thread, not on a worker: …` (was `[MCP] read_file extracts PDF and Word text on the request thread, not on a worker: …`), since it now speaks for every caller; a log alert matching the old text needs the new one.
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
- 9a13387: fix(deps): the fixed releases for seven advisories, and better-auth 1.7.29
  
  Clause-②: no
  Metadata-protocol: none
  
  A downstream install now resolves the fixed release of every dependency these packages declare that `pnpm audit` flagged:
  
  - `fast-xml-parser` 5.12.1 (GHSA-7cfw-w2rf-f3jc): `@objectstack/driver-odata` declares `^5.12.1`; `@objectstack/plugin-auth` keeps its exact pin, now `5.12.1`, the same release `@better-auth/sso` resolves.
  - `glob` 14.0.6 (GHSA-qxr8-q827-836c): `@objectstack/metadata` and `@object-ui/cli` declare `^14.0.6`.
  
  The same release refreshes four runtime dependencies to their latest patch level:
  
  - `better-auth` and the `@better-auth/*` family 1.7.12 → 1.7.29 (`@objectstack/plugin-auth`, `@object-ui/auth`), still exact. The upstream releases in between include stricter session revocation (a revoke or sign-out that a hook vetoes now fails instead of reporting success, and revoking a session expires its cookies), an origin check on anonymous sign-in, headers and cookies set by a `hooks.before` hook now reaching the response, and stricter organization role and invitation handling. Every symbol `@objectstack/plugin-auth` imports is still exported.
  
    What changes for an auth client, from the vendor:
    - The address-change link (`GET /verify-email` with a change-email token) no longer signs anyone in. The new address is marked verified only when the address being left was verified.
    - A refused authorization-code exchange whose session has ended now leaves the code unspent. The same code keeps answering `400 invalid_request` (`session no longer exists`) until it expires, and it can never mint a token.
    - Registering a native OAuth client with a plain-http, non-loopback redirect URI is still refused `400 OAUTH_REGISTER_FAILED`. `details.upstreamError` now names `invalid_redirect_uri`.
    - Only an organization role that may create invitations may list them. `GET /organization/list-invitations` refuses every other role `403 YOU_ARE_NOT_ALLOWED_TO_LIST_INVITATIONS`, and `get-full-organization` answers it no invitations; this includes `member` and `external`. A pending invitation id works as a join link, so it is shown only to roles that could mint one. A person's own received invitations stay on `GET /organization/list-user-invitations`.
  
    What `@objectstack/plugin-auth` keeps as it was:
    - The texted sign-in and reset codes are read under the vendor's new identifiers. A password reset by texted code completes, and the checks that read those codes still apply: the account a reset names, and a code texted before a credential change being ended.
    - A blank invitation role or an empty entry in a role list (`"member,"`) is still refused `400 ROLE_NOT_FOUND` with the sentence that says the role is empty. The vendor now drops empty entries itself.
    - A locked account's address-change link is still refused with the lockout answer, and the address does not move.
    - An address-change link opened without signing in, for an account enrolled in a second factor, still does not move the address: it is refused `401 UNAUTHENTICATED` ("Sign in to confirm the address change"), and no session is issued. Before, the link met the second-factor challenge; it no longer signs anyone in. Signed in, the link works as before; an account with no second factor follows the vendor's link.
    - The remove-member owner guard reads both roles the way the vendor now does: trimmed, with empty entries dropped.
  - `nodemailer` `^10.6.2` (`@objectstack/plugin-email`).
  - `@modelcontextprotocol/sdk` `^1.32.2` (`@objectstack/mcp`, `@objectstack/connector-mcp`).
  
  The transitive `ws`, `cross-spawn` and `minimatch` advisories, and `undici` 8.14.0, are fixed in this repository's own install only; nothing published declares them. No API or export of these packages changes.
- 8c023b2: fix(analytics): `list_datasets` no longer asks about a measure whose dataset cannot give the grouping the question asks for
  
  Clause-②: no
  Metadata-protocol: none
  
  When a word sent to `list_datasets` has a measure among its candidates, `nextStep.note` now carries one more sentence before the question about that word (ADR-0149 D3, the grouping note of 2026-12-03). The sentence lists, by label, the dimensions the datasets of those measures can be grouped by. It says that when the question asks for a breakdown or a ranking and no one of those datasets carries everything the question is split or ranked by, the word is not asked about: the object query tools (`query_records`, `aggregate_records`) answer, the answer says no governed metric was used, and each measure offered is mentioned as a declared metric that cannot be split that way. Asked "bookings by product category" beside a `Booked amount` measure whose dataset groups by order status only, an assistant now answers from the records with that label, where before this release it asked the user whether `Booked amount` was the number meant.
  
  - Nothing is selected and no key changes: `nextStep.decision`, `nextStep.terms`, `candidates` and `matches` are what they were. Only the text of `nextStep.note` changes, and only for a word with a measure among its candidates (`candidates_only`, and a word left out beside a matched measure).
  - Whether the question groups by something the listed dimensions carry is the client's to judge. A question with no grouping, a grouping a listed dimension carries, and a grouping the client cannot place are still asked about as before.
  - A date dimension is marked as one beside its label, with the calendar grains it can be grouped by (day, week, month, quarter, year), so "by month" beside it is a grouping the dataset carries.
  - A question that groups by several things is read whole: one dataset must carry all of them.
  - The sentence names only dimensions and datasets the answer lists for the caller. On a `partial: true` answer it is not written, and the word is asked about as before.
  - The sentence is written in English, Simplified Chinese, Traditional Chinese and Japanese, like the rest of the note.
  
  The `list_datasets` description and the MCP `initialize` selection rule carry the rule in one shared sentence, and the descriptions of `candidates` and `nextStep.note` in `@objectstack/spec` say it. The `tools/list` payload grows from 38,940 to 39,291 bytes.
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
- 1d3472c: fix(plugin-auth): a sign-up audience domain list or permission set saved alone under a declared posture that does not read it logs that it is ignored again
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: an operator of a deployment that declares its sign-up audience in stack config (`open` or `invite_only`) and then stores only the allowed email domain list (or, under `invite_only`, only the self-registration permission set), through Setup or an `OS_AUTH_*` override, without a posture.
  
  - **Before:** the stored value was left out of the running audience with no log line, so nothing said that no domain wall stands.
  - **Now:** the server logs one `error` line, `[auth] audience settings IGNORED`, naming the stored key and the declared posture that does not read it. The running audience is unchanged. A posture saved beside it logs nothing, as before (closing the wall leaves the hidden field's text behind on purpose).
  
  Also in this release, prose only, no behaviour change: the `auth` settings page comments and plugin-auth's declared-defaults notes state the current rule (a sibling runs under the stored posture, else the declared one). `@objectstack/formula`'s hand-lock TSDoc and the `describe_object` notes in `@objectstack/mcp` and `@objectstack/runtime` no longer say that the in-app AI assistant ignores the hand lock: it binds a person at the console and through the in-app assistant acting for one, while REST, import, action, flow and MCP agent writes still set the field, judged by the object's validations.
- c254bd7: fix(mcp): the manual-first rule now reaches questions phrased as general business advice
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: an AI agent connected over MCP to an environment whose apps ship manuals. The server's `initialize` answer-order rule (`packageDocAnswerRule`) now opens with what counts as a question about the installed apps: one about the apps, or about how work is done (customers, sales, approvals, collections, projects, tickets, budgets, who does what, what happens when), even when it is asked as general advice. The `search_package_docs` description's lead sentence carries the same words, for clients that drop server instructions or that find a deferred tool by its description. Eval-run #38830 measured an agent that answered such questions ("how do I chase a late payment") from general knowledge with no tool call, although the rule was in the instructions it received. Nothing else changes: the same tools register under the same grants, their arguments and answers are unchanged, and a host that composes its own `initialize` text from the exported `packageDocAnswerRule` picks up the new opening as it is. The longest default `initialize` text stays under the 4,096 characters a client reads.
- 111b057: feat(console): Connect an AI Assistant is now pick your assistant, three steps, and a Connected panel where each assistant and API key is revoked in place
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: everyone who opens Account → Connect an AI Assistant.
  
  - **Before:** one long page: what an assistant can do, the address, a tab per assistant, a collapsed "Advanced: scripts and CI" section for API keys, then the list of what can act as you at the very bottom. "Acts as you" was said three times.
  - **Now:** "Which AI assistant do you use?" offers six tiles (remembered on this browser). Three steps follow for the chosen one: copy the address, add it in the assistant, try a request. For Claude a switch picks claude.ai / Desktop or Claude Code; when this system is not at a public HTTPS address, Claude opens on Claude Code, the web way is struck through and the reason is shown in step 2. The Connected panel beside the steps counts and lists the AI assistants and the API keys that still work; Revoke asks in the row itself and takes effect at once. New API key sits at the bottom of the panel: the key must be named, is shown once with a copy button, and the request-header spellings wait behind one button. On a phone the panel moves under the steps and a bar on top says how many are connected. When connecting assistants is turned off, the panel still shows, so earlier access can still be revoked.
  - The page's subtitle is now one line on what connecting does; that each assistant acts as you is said once, under the Connected title, in all eleven languages.
  - An administrator's view of a person's AI assistants (the user record page) revokes in the row the same way.
- c0847eb: feat(identity): business units carry a location, and `get_current_user` tells the AI where the asker's unit is
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Who sees it: an administrator editing a business unit in Setup, and any AI client that calls MCP `get_current_user` (#40165).
  
  - `sys_business_unit.location` (Setup label **Location**, zh-CN 「所在地」): optional free text for the province and city where the unit is, such as 浙江省绍兴市, in the Identity group. No format validation and no default: empty takes the parent unit's. Capped at 80 characters, the cut the per-conversation asker block applies to every value it prints, so the stored value is never longer than what the model is told. The help says the value is read once per conversation, so a change applies from the next one.
  - `get_current_user` answers a new `location` member, `{ value, source, businessUnit? }`, resolved on the same parent walk it already reads (`resolveCallerIdentity`, `@objectstack/core`): the asker's own primary unit (`own_unit`), then the nearest unit above it with a value (`parent_unit`, named), then Company Settings' state and city (`company_settings`), then nothing. Per the maintainer's ruling, a unit of kind `company` with no location stops the walk and nothing is answered: one group-level address could name the wrong province for a subsidiary. A location field-level security hides from the caller, or a chain that ends before the top, answers nothing too. A unit row served without a `location` key (a driver may omit null keys; every unit saved before the column existed) reads as no value, so the walk goes on.
  - The Company Settings stand-in reads only `state` and `city`, through the settings service's trusted in-process read (one grouped `getMany` where offered) scoped to the caller's organization, so it applies for an ordinary member without `setup.access`.
  - `@objectstack/mcp` exports `McpCallerLocation`; `@objectstack/core` exports `CallerLocation`, `CallerCompanyAddressReader` and `CALLER_LOCATION_MAX_LENGTH`, and `resolveCallerIdentity` takes an optional third `options` argument. Existing callers are unchanged.
- 5a6c3bf: fix(mcp): `query_records` and `aggregate_records` name option values, fields and the object in the caller's language
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Before this change, an MCP caller whose language is not English got stored option values (`customer`, `prospect`) with no label, and a `source.line` that mixed languages, for example `来源：Companies（smoke_company）；按Type分组`. That line uses the object's and field's authored English labels inside a Chinese sentence.
  
  - **Option labels beside the value.** Each `aggregate_records` group keyed by an option field (`select`, `radio`, `multiselect`) carries a new member `<key>__label`. It holds the option's label in the caller's language, and `<key>` is the group column (the key's alias when the call gives one). Each `query_records` record carries `<field>__label` beside every option field's value. A multi-option value gets the list of its labels. The stored value stays where it was, so filters still match on it. A value that no option declares carries no label. A member the row already has is never overwritten. A key whose `<key>__label` is itself a field of the object gets no label. Date-bucketed keys get no label. This is the spelling `aggregate_records` already uses for a lookup group's record name. A `query_records` record therefore has these `__label` members beyond the keys the same record has at the HTTP data door (`GET /data/OBJECT`), so code that compares the two key sets should leave out keys ending in `__label`.
  - **The source line in the caller's language.** `source.line` names the object (plural label, with its API name in parentheses as before) and each field by the labels the caller reads in the console. An English caller's line is unchanged.
  - **One translation path.** Both labels come from the object as the caller is served it, translated by the `/meta` object door's own translation. That is the same translation `describe_object` and the console read. `McpDataBridge` gains an optional member `localizedObjectDefinitionOf(name)`, served by the HTTP bridge (`@objectstack/runtime`) and the stdio bridge. A bridge without it, or a read that fails, labels from `servedObjectDefinitionOf` as before. A failed label read never fails the answer. Option order, fixed currencies and every other fact the tools read are still read off the untranslated served definition.
  
  The `aggregate_records` and `query_records` descriptions now tell a model to name an option value by its `__label`.
- fe31742: docs(mcp): the README no longer lists `action_*` among the entries an app skill binds
  
  Clause-②: no
  Metadata-protocol: none
  
  **`@objectstack/mcp`: the README's skill-prompt paragraph says who writes a wildcard.** It described how the server decides whether to offer a skill as a prompt, and listed `action_*` beside `action_<object>__<action>` and `action_<action>` as an action tool entry, as if an app skill could write any of the three. `os validate`, `os lint` and `os build` refuse a trailing wildcard in an app (package) skill, so the paragraph now reads as the Connect MCP page does: an entry that starts with `action_` is served by `run_action` as well as by a tool of that name, an app skill writes `action_<object>__<action>` or `action_<action>`, and a trailing wildcard is a pattern of the platform's own skills, served by any listed tool it matches.
  
  Only the text changes. The server offers a skill exactly as before, a platform skill that carries a wildcard included. The same wording is in a source comment of the package.
  
  Nothing to change in an app.
- 00347b5: fix(spec, platform-objects, mcp): the skill form help and the `context` refusal tell an app author to name the tool, not to write a wildcard
  
  Clause-②: no
  Metadata-protocol: none
  
  **`@objectstack/spec`: the refusal of a skill that sets `context` without binding `get_record_context` no longer offers a wildcard.** Its last sentence read ``Add "get_record_context" to `tools` (or a wildcard that matches it), or remove `context`.`` An app (package) skill that followed the parenthesis and wrote `get_record_*` parsed, and `os validate` then refused that entry (`ai-skill-tool-wildcard`). The sentence now reads ``Add "get_record_context" to `tools` by name, or remove `context`.`` Only the message changes: the same skills are refused and accepted as before, and a platform skill's matching wildcard still passes the parse.
  
  **`@objectstack/spec`, `@objectstack/platform-objects`: the help under Tools in the Studio skill form says one tool per entry.** It read `Tool names (supports wildcard: action_*)`. It now reads `Tool names, one per entry (an action on an object as action_<object>__<action>)`, in English and in the ten translated locales the platform ships.
  
  **`@objectstack/mcp`: a source comment that ships in the type declarations spells the action tool name as the README does**, `action_<object>__<action>`.
  
  Nothing to change in an app. A test or a script that matches the old refusal sentence in full needs the new one; the issue's `code` and `path` (`custom`, on `tools`) are unchanged.
- c059e60: Clause-②: yes (widening) — `@objectstack/types` gains root exports (`FLOW_RUNTIME_STATE_KEY`, `flowRuntimeStateOf`, `FlowRuntimeStateAnswer`), and the open door's `get_metadata_item` answer on a flow gains the key `runtimeState`; nothing that was accepted is refused, and no key a caller sends is added
  Metadata-protocol: none
  
  An MCP definition reader now says when an admin has switched a flow off. The open authoring door's `get_metadata_item` answers a flow with `runtimeState: { enabled }`, the engine's own reading (the one `GET /automation/_status` serves), placed ahead of the item; the switch moves only that bit and leaves the definition, `status: 'active'` included, as it was, so before this a switched-off approval read as running. The app-docs answer-order text sent on `initialize` (`packageDocAnswerRule`) now tells the agent that `runtimeState.enabled: false` means the process is switched off and does not run. `@objectstack/types` exports the key and the reading (`FLOW_RUNTIME_STATE_KEY`, `flowRuntimeStateOf`) for a host's own reader.
- 084156d: feat(mcp): `aggregate_records` names the record of a lookup group beside its id, read as the caller
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  When the MCP `aggregate_records` tool groups by a `lookup` or `master_detail` field, each group now carries a new member `<key>__label` beside the key: the name of the referenced record, from the referenced object's name field (`nameField`, as ADR-0079 resolves it). `<key>` is the group column, which is the key's alias when the call gives one. The same spelling is used by the hosted ask tools, so one prompt reads both. This holds on both the HTTP and the stdio door.
  
  The name is read as the caller, through the same bridge and context as the aggregate, in one batched read of the referenced object for the groups the tool serves. Nothing is read with other rights, so the caller's object, field and record permissions apply as they do for any read the caller makes.
  
  - A label is present only for a key whose record the caller's read returns with a non-blank name. Any other key carries no label, and nothing else in the answer changes.
  - No label is added, and the answer is exactly as before, when the caller is not served the referenced object, its name field or the lookup field, when the referenced object is a system object the tool does not read, or when the read fails. A failed name read never fails the aggregate.
  
  The tool description now tells a model to name such a group by its `__label`, never by the id, and to say the record cannot be named where no label is present. Existing members (`rows`, `totalGroups`, `truncated`, `currencies`) are unchanged.
- Updated dependencies [2fa5aec]
- Updated dependencies [18cba2c]
- Updated dependencies [919e7a0]
- Updated dependencies [1a55571]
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
- Updated dependencies [f38a3ca]
- Updated dependencies [1cbcf46]
- Updated dependencies [f3028c5]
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
- Updated dependencies [8b550f8]
- Updated dependencies [c809deb]
- Updated dependencies [b68f9ae]
- Updated dependencies [2e9e1ac]
- Updated dependencies [806bba8]
- Updated dependencies [8e46424]
- Updated dependencies [f5cfdd2]
- Updated dependencies [f4dbcc2]
- Updated dependencies [1950f07]
- Updated dependencies [9c29d73]
- Updated dependencies [f848e37]
- Updated dependencies [4d5cfa9]
- Updated dependencies [0739dee]
- Updated dependencies [0b539b6]
- Updated dependencies [bb76b8c]
- Updated dependencies [89364b4]
- Updated dependencies [dfc6bbf]
- Updated dependencies [97b9d1e]
- Updated dependencies [0f29688]
- Updated dependencies [5ecf937]
- Updated dependencies [96faf44]
- Updated dependencies [2df9691]
- Updated dependencies [f19e6c6]
- Updated dependencies [feb9b79]
- Updated dependencies [b7d2474]
- Updated dependencies [50f85e9]
- Updated dependencies [4b1eb0e]
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [ba304e0]
- Updated dependencies [cf4d9b2]
- Updated dependencies [8856afc]
- Updated dependencies [d9bc148]
- Updated dependencies [9062756]
- Updated dependencies [c42a045]
- Updated dependencies [d33183a]
- Updated dependencies [d578952]
- Updated dependencies [cdb327f]
- Updated dependencies [6ffa816]
- Updated dependencies [09ba0c7]
- Updated dependencies [7702f09]
- Updated dependencies [b863d2b]
- Updated dependencies [e75a528]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [be2df75]
- Updated dependencies [61722e9]
- Updated dependencies [736cb26]
- Updated dependencies [8384d18]
- Updated dependencies [f6902e9]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [3d6dea2]
- Updated dependencies [e6fa510]
- Updated dependencies [99ece3c]
- Updated dependencies [3cfa5bc]
- Updated dependencies [bfd1049]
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
- Updated dependencies [7c122ff]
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
- Updated dependencies [c9b0a23]
- Updated dependencies [a8126d2]
- Updated dependencies [65fddc8]
- Updated dependencies [bb1c55d]
- Updated dependencies [d7c257e]
- Updated dependencies [40e22f1]
- Updated dependencies [6ee2a63]
- Updated dependencies [5dbcc02]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
- Updated dependencies [0a1b69c]
- Updated dependencies [2e07e61]
- Updated dependencies [643fe3b]
- Updated dependencies [0a3dd40]
- Updated dependencies [6b51822]
- Updated dependencies [f3c9d42]
- Updated dependencies [52fb30c]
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
- Updated dependencies [92f6216]
- Updated dependencies [ed4d322]
- Updated dependencies [eb683b8]
- Updated dependencies [c06dac7]
- Updated dependencies [0628e08]
- Updated dependencies [b7fe94a]
- Updated dependencies [0b2118f]
- Updated dependencies [81eae2b]
- Updated dependencies [ad65d82]
- Updated dependencies [cb5a975]
- Updated dependencies [92e0475]
- Updated dependencies [d12ac84]
- Updated dependencies [0d4f190]
- Updated dependencies [13da40c]
- Updated dependencies [ad92dfd]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [abf1eeb]
- Updated dependencies [ec545de]
- Updated dependencies [7c9b22b]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [a61b8ab]
- Updated dependencies [543585d]
- Updated dependencies [70194ff]
- Updated dependencies [0002eaf]
- Updated dependencies [0002eaf]
- Updated dependencies [7a5ae65]
- Updated dependencies [70d07fd]
- Updated dependencies [73f2cf4]
- Updated dependencies [60e79ed]
- Updated dependencies [561fe12]
- Updated dependencies [0196476]
- Updated dependencies [5c2e34c]
- Updated dependencies [595844b]
- Updated dependencies [f722411]
- Updated dependencies [28588d0]
- Updated dependencies [3b58921]
- Updated dependencies [c45dd80]
- Updated dependencies [48c5484]
- Updated dependencies [76bff41]
- Updated dependencies [6bc775f]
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
- Updated dependencies [a98f8c6]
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
- Updated dependencies [9c57bd2]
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
- Updated dependencies [66452df]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [038ccf5]
- Updated dependencies [ec46903]
- Updated dependencies [2776e88]
- Updated dependencies [302cfda]
- Updated dependencies [9548be2]
- Updated dependencies [c3da753]
- Updated dependencies [191235b]
- Updated dependencies [9a65a48]
- Updated dependencies [54d6726]
- Updated dependencies [ddc96d8]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [579b857]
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
- Updated dependencies [e2a0e90]
- Updated dependencies [f07d63a]
- Updated dependencies [709a087]
- Updated dependencies [fd9ac00]
- Updated dependencies [54dc93a]
- Updated dependencies [3c53b85]
- Updated dependencies [4b8aca2]
- Updated dependencies [56c9cae]
- Updated dependencies [5df10ec]
- Updated dependencies [3ed97b7]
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
- Updated dependencies [b620c4b]
- Updated dependencies [7870900]
- Updated dependencies [cb99e2d]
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
- Updated dependencies [809c270]
- Updated dependencies [08a1a89]
- Updated dependencies [8db60b1]
- Updated dependencies [f9c6f92]
- Updated dependencies [a145e24]
- Updated dependencies [d59478f]
- Updated dependencies [6e2a8f2]
- Updated dependencies [a7f7f3f]
- Updated dependencies [a7e60c7]
- Updated dependencies [34daac1]
- Updated dependencies [03f39cc]
- Updated dependencies [898b056]
- Updated dependencies [d085e6c]
- Updated dependencies [bd46e3d]
- Updated dependencies [7d6692e]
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
- Updated dependencies [945334e]
- Updated dependencies [4fd11b9]
- Updated dependencies [a2205a8]
- Updated dependencies [6c5a317]
- Updated dependencies [b29b77a]
- Updated dependencies [f5f77c8]
- Updated dependencies [f4d02e6]
- Updated dependencies [f19ee34]
- Updated dependencies [91fc398]
- Updated dependencies [c1fb1fe]
- Updated dependencies [a5fe764]
- Updated dependencies [c801993]
- Updated dependencies [d042837]
- Updated dependencies [af457fe]
- Updated dependencies [c35318c]
- Updated dependencies [2595004]
- Updated dependencies [1dccbb1]
- Updated dependencies [babd67f]
- Updated dependencies [c02f972]
- Updated dependencies [62eecbc]
- Updated dependencies [b993a58]
- Updated dependencies [e542b7b]
- Updated dependencies [a5e71ae]
- Updated dependencies [0d68ce2]
- Updated dependencies [f5da514]
- Updated dependencies [2d6102c]
- Updated dependencies [4b57756]
- Updated dependencies [8426fa0]
- Updated dependencies [0346b57]
- Updated dependencies [f13adae]
- Updated dependencies [e6b424b]
- Updated dependencies [1aa9c57]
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
- Updated dependencies [9dad158]
- Updated dependencies [f950e92]
- Updated dependencies [670bc89]
- Updated dependencies [fc198b2]
- Updated dependencies [197e3ff]
- Updated dependencies [913d30d]
- Updated dependencies [0fc9eab]
- Updated dependencies [44d0f88]
- Updated dependencies [d38006b]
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
- Updated dependencies [eec55aa]
- Updated dependencies [0c6f679]
- Updated dependencies [d78a817]
- Updated dependencies [4374517]
- Updated dependencies [fb32a1c]
- Updated dependencies [84d209d]
- Updated dependencies [fc7534a]
- Updated dependencies [ff491c4]
- Updated dependencies [77d1564]
- Updated dependencies [1a3eb7f]
- Updated dependencies [05c3f32]
- Updated dependencies [f28c39f]
- Updated dependencies [7341b89]
- Updated dependencies [1fe9c62]
- Updated dependencies [93e0354]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [75a2d57]
- Updated dependencies [0c45d66]
- Updated dependencies [c19307a]
- Updated dependencies [b706ec6]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [170be52]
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
- Updated dependencies [6810b2c]
- Updated dependencies [cf90b4b]
- Updated dependencies [d07ece7]
- Updated dependencies [c99c8a5]
- Updated dependencies [2417d66]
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
- Updated dependencies [b2006d3]
- Updated dependencies [8b67dcd]
- Updated dependencies [4b7826d]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [011532e]
- Updated dependencies [259cc46]
- Updated dependencies [ec3df88]
- Updated dependencies [14de0ff]
- Updated dependencies [6e07cd8]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [6b551a0]
- Updated dependencies [96fa9ef]
- Updated dependencies [3adf532]
- Updated dependencies [d99b3da]
- Updated dependencies [78ec104]
- Updated dependencies [8fdb82a]
- Updated dependencies [2475dac]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [c9a2c40]
- Updated dependencies [2affdcd]
- Updated dependencies [5a65139]
- Updated dependencies [28d9947]
- Updated dependencies [8e8b136]
- Updated dependencies [1d3472c]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [c5e4900]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [ac67006]
- Updated dependencies [478d982]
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
- Updated dependencies [5c80f89]
- Updated dependencies [9353c3f]
- Updated dependencies [00347b5]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [1fa1195]
- Updated dependencies [bc3a0ac]
- Updated dependencies [a071255]
- Updated dependencies [376377c]
- Updated dependencies [01e2725]
- Updated dependencies [a5e49ac]
- Updated dependencies [5d8d69d]
- Updated dependencies [66c854d]
- Updated dependencies [9317722]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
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
- Updated dependencies [7d50dc8]
- Updated dependencies [777da7f]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [64b278e]
- Updated dependencies [695b9db]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [ecd4b2b]
- Updated dependencies [d5be690]
- Updated dependencies [6f32107]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
  - @objectstack/spec@19.0.0
  - @objectstack/formula@19.0.0
  - @objectstack/lint@19.0.0
  - @objectstack/types@19.0.0
  - @objectstack/rest@19.0.0
  - @objectstack/core@19.0.0
  - @objectstack/metadata-core@19.0.0

## 18.6.0

### Minor Changes

- 60fca0f: feat(runtime,mcp)!: an action declaring `ai.requiresConfirmation: true` never runs on the MCP caller's own `confirm: true` — `run_action` and `resume_run` hand it to the person in the app
  
  Clause-②: no (narrowing)
  Metadata-protocol: semantic
  Skills-docs: follow-up #34210
  
  <!-- adr-0087: not-required (already-registered action-requires-confirmation-elicited) The semantic entry registered with the contract already carries this move to the upgrade guide and os migrate meta: no key is added, removed or re-shaped, and nothing an author wrote is rewritten. -->
  
  **BREAKING** for an MCP client, an agent or a script that runs an action declaring `ai.requiresConfirmation: true` through the `run_action` or `resume_run` tool by sending `confirm: true` itself. Ruled by the account owner on the safety fix: the caller's own `confirm: true` never counts on such a call; the person it runs as confirms it in the app.
  
  This release implements the hand-off and refusal steps of the amended confirmation contract (`AI_ACTION_CONFIRMATION_CAPABILITY`, `@objectstack/spec/contracts`). The MCP doors do not elicit in the client yet: every declared-gated call takes the hand-off, whatever the client advertised.
  
  - After every admission gate, the subject load and the caller-scope subject verdict included, a declared-gated call is handed to the host's pending-confirmation service (`IActionConfirmationService`, registered under `ACTION_CONFIRMATION_SERVICE` = `'ai.actionConfirmation'`) through its `submit` member, and the call is answered with `status: 'pending_confirmation'`, the service's `pendingId`, a plain message, `actionName` and `objectName`. That answer is the tool's successful result. Nothing runs, and no `action_invocation` row is written. A `resume_run` hand-off carries its run (`run: { runId, values }`) and the run stays paused; approving it is the host's, as is what happens after.
  - A host that registers no such service (the open-source build ships none) refuses the call `428 ACTION_CONFIRMATION_REQUIRED` with `details.reason: 'no_confirmation_service'`, with or without `confirm: true`. The person performs the action in the app.
  - A service that answers no `pendingId` is a fault: the call fails and nothing runs.
  - An AI service account acting for itself is refused whatever it sends, as before (ADR-0151 D3 rule 3). Its refusal now carries `details.reason: 'service_account'` at every action door, REST `/actions` and a host's door included.
  - Unchanged: REST `/actions` stays outside the gate for a person; a host's door (`dispatchAction`) under the `ai` posture still reads `confirm`; the MCP `delete_record` and `delete_records` gates still read `confirm: true`. The `confirm` member stays accepted on `run_action` and `resume_run` and is not read.
  
  What changes for a caller:
  
  - FROM confirm with the person yourself, then send `confirm: true` on `run_action` / `resume_run` TO relay the pending answer's message and let the person approve it in the app; do not retry the call.
  - FROM a script or agent that runs a gated action unattended with `confirm: true` TO a pending answer the person decides in the app, or the `no_confirmation_service` refusal on a host without the service. Where the action is safe unattended, its author declares `ai.requiresConfirmation: false`.
  - A host that wants its people to approve these calls registers an `IActionConfirmationService` under `ACTION_CONFIRMATION_SERVICE`.
- d6b1c2e: feat(runtime,mcp): the MCP `run_action` and `resume_run` tools ask the person in their client when it advertises `elicitation`
  
  Clause-②: no
  Metadata-protocol: semantic (at the stdio MCP door, an author's `ai.requiresConfirmation: true` is confirmed in place for a client that advertises `elicitation`)
  Skills-docs: follow-up owed — skills/objectstack-ai/SKILL.md (the `run_action` row of the MCP tool table; the same row the hand-off follow-up #34210 rewrites)
  
  This release implements step 1 of the amended confirmation contract (`AI_ACTION_CONFIRMATION_CAPABILITY`, `@objectstack/spec/contracts`) on the long-lived MCP server, the one behind the stdio transport.
  
  - When the client advertised `elicitation` at `initialize` (an empty `elicitation: {}` reads as form mode), a call on an action whose author declared `ai.requiresConfirmation: true` is asked in place: after every admission gate, the subject load and the caller-scope subject verdict included, the server sends one `elicitation/create` request in form mode, related to the open tool call, naming the action, the object and the record (its id, and the title the caller-scope read served, bounded to one line). Only the result's `action` is read.
  - `accept` runs the call exactly once, as any admitted call, under the caller's permissions, on the gates and the subject read again after the answer; the next call is asked again. `decline` is refused `428 ACTION_CONFIRMATION_REQUIRED` with `details.reason: 'declined'`. `cancel`, an error answer, a tool call cancelled by the client and a connection that closes first are refused with `reason: 'cancelled'`. No answer within the door's bound, `ACTION_CONFIRMATION_ELICITATION_TIMEOUT_MS` (five minutes, exported by `@objectstack/mcp`), is refused with `reason: 'timed_out'`, and a later answer runs nothing. Nothing is handed off on any of these answers.
  - `resume_run` is asked the same way for the run's action: `accept` resumes the parked run with the call's values; any other answer refuses the call and the run stays paused.
  - An AI service account is refused before anyone is asked, as before (`reason: 'service_account'`).
  - Unchanged: a client that does not advertise `elicitation` takes the hand-off (or the `no_confirmation_service` refusal) exactly as before, and is never refused for that alone. The Streamable HTTP door builds a fresh server per request that never read the client's `initialize`, so it cannot elicit, and every caller there is handed off as before; its answers stay plain JSON.
  - `McpActionBridge.runAction` and `resumeRun` take an optional third argument, `door: { elicitConfirmation }` (`McpActionCallDoor`), which the tools pass only when the call can be elicited. `@objectstack/mcp` also exports `actionConfirmationElicitorFor`, `actionConfirmationQuestion`, `confirmationQuestionText`, the bounds `ACTION_CONFIRMATION_QUESTION_TEXT_MAX` and `ACTION_CONFIRMATION_QUESTION_ID_MAX`, and the types `McpActionConfirmationSubject`, `McpActionConfirmationAnswer` and `McpActionConfirmationElicitor`.
- c2cabce: feat(spec, mcp): a skill written for the in-product agents only opts out of MCP prompt projection with `mcpPrompt: false`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  `SkillSchema` gains an optional boolean, `mcpPrompt`. A skill that sets `mcpPrompt: false` is never offered as an MCP prompt: `prompts/list` leaves it out and `prompts/get` answers it exactly as it answers an unknown prompt name. This holds on every MCP connection, the per-request HTTP endpoint and the long-lived stdio server alike, and whatever the skill's `tools` binding, including on a connection that serves every tool it binds.
  
  The binding test (a skill is offered only where the connection serves every tool it binds) answers whether a connection can run a playbook. It cannot tell whether the playbook is written for MCP. A skill can bind tools MCP serves under the same names, such as `create_record` and `update_record`, or `action_*` through `run_action`, and still tell the model to call in-product tools and wait for the in-product approval card, which an MCP client does not have. The skill's owner now says so on the skill.
  
  The stdio server takes its prompt list once, at boot. A skill saved with `mcpPrompt: false` while it runs stays on that list until restart, as any skill saved after boot is missing from it, but its `prompts/get` answers it as unknown at once.
  
  A skill without the key, or with `mcpPrompt: true`, is offered exactly as before, and nothing parses differently: the key has no default. The key changes nothing on the in-product agent runtime, which resolves, binds and activates the skill as it did, and the authoring checks on `tools` and `surface` report the same findings. The skill form does not offer the key: unset means offered, and the form's boolean switch would draw every offered skill as off, so `mcpPrompt` is authored in source or through the metadata API.
  
  Nothing to migrate.

### Patch Changes

- 64807a9: fix(mcp): `delete_record` / `delete_records` say the recycle bin keeps a business record
  
  Clause-②: no
  Metadata-protocol: none
  
  The two MCP delete tools described every delete as permanent. Measured on a booted stack over both transports, a confirmed delete of a business record goes to the recycle bin (`sys_recycle_bin`): it is kept for the deployment's retention (30 days by default) and can be restored through the REST recycle-bin door or the console. Only a platform object's record (`sys_`, `cloud_`, `ai_`), or any record on a host with no recycle bin, is deleted for good. There is no per-object switch.
  
  - The tool descriptions, both confirmation refusals, the served MCP skill text and the Console's skill download (its byte-for-byte copy) now say this, instead of "permanent".
  - `delete_record` over the stdio transport answers `recycleBinEntryId` (the `DeleteDataResponse` key), as the HTTP transport already did. The stdio bridge did not ask the engine for the entry, so its answer named none and read as a permanent delete.
  - `delete_records` answers `recycleBinEntries`: one `{ recordId, recycleBinEntryId }` per deleted record the bin kept, on both transports. A deleted record not listed there was deleted permanently. A fault's `progress` carries it too.
  
  Nothing changes in what is deleted, or in the confirmation gate.
- f53bcce: fix(mcp): the served SKILL.md tells a client what to do when the data cannot answer a question
  
  Clause-②: no
  Metadata-protocol: none
  
  The MCP server's client instructions (the SKILL.md a host with the dataset pair serves) taught how to choose between a governed metric and an object query, but said nothing about a question no metric, object or field can answer. A client then sometimes declined and went on to fill the gap with an assumed value and a conclusion drawn from it, measured once as "if laptops come with a typical warranty of 1 year or longer, none would run out before 2026-12-31", which is an answer the data cannot support.
  
  The dataset entries now carry one more rule: say the data the client can read does not record it and name what is missing, offer the computation if the user supplies the missing value, never fill the gap with an assumed value or a conclusion drawn from one, and take any figure added from a tool answer and cite it. Instruction text only; no tool, schema or metadata changes.
- 8c6ddc5: feat(mcp,spec)!: `run_action` and `resume_run` refuse the `confirm` member — confirmation happens in the app, by the person
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none (the retired member belongs to an MCP tool's input, not to a key a metadata author writes; `ai.requiresConfirmation` keeps its meaning. The dev confirms against the diff.)
  
  <!-- adr-0087: not-required (already-registered action-requires-confirmation-elicited) The semantic entry for the amended confirmation contract already covers what a caller sends to run_action and resume_run; this change rewrites its wording so the same switch names the refusal of the confirm member. No authorable key is added, removed or re-shaped. -->
  
  **BREAKING** for an MCP client, an agent or a script that sends `confirm` to the `run_action` or `resume_run` tool. Ruled by the maintainer: the member is retired, so a stale client is refused loudly instead of silently ignored. Since the hand-off to the person in the app, the caller's `confirm: true` confirmed nothing on these two tools; now a call that carries the member at all is refused.
  
  - `run_action` and `resume_run` no longer declare `confirm`. A call that carries it, `true` or `false`, is refused by the tool's closed input, the same refusal any undeclared argument gets. This applies on every action, whether or not it declares `ai.requiresConfirmation`. The refusal names the member and says that confirmation happens in the app, by the person, or in the client when it supports elicitation and the connection can carry the question. Nothing is resolved or run.
  - Unchanged: a call without the member on a declared-gated action is confirmed by the person. A client that advertised `elicitation` on a connection that can carry the question (stdio) has the person asked in the client, and `accept` runs the call. Otherwise the call is handed to the person (`status: 'pending_confirmation'`), or refused `428 ACTION_CONFIRMATION_REQUIRED` with `details.reason: 'no_confirmation_service'` on a host with no pending-confirmation service. The MCP `delete_record` and `delete_records` tools still require `confirm: true`. A host's own door (`dispatchAction`) under the `ai` posture still reads `confirm`.
  - The served MCP skill (and the console's downloadable copy of it), the `tool.requiresConfirmation` retirement guidance in `@objectstack/spec`, and the contract prose in `@objectstack/spec/contracts` stop teaching `confirm: true` on these two tools. The upgrade-guide entry `action-requires-confirmation-elicited` now keys its switch on the hand-off rather than on elicitation, and names the refusal of the member.
  
  What changes for a caller:
  
  - FROM `run_action({ actionName, recordId, confirm: true })` (accepted, not read) TO `run_action({ actionName, recordId })`. Relay a `pending_confirmation` answer to the person and let them approve it in the app (or let them answer the question in their client, where it is asked there); do not retry.
  - FROM `resume_run({ runId, values, confirm: true })` TO `resume_run({ runId, values })`.
  - To fix a client: stop sending `confirm` to `run_action` and `resume_run`. Keep sending it to `delete_record` and `delete_records`.
- b6a22b1: fix(mcp): `delete_record` tells the agent that a request naming one matching record is the human's approval
  
  Clause-②: no
  Metadata-protocol: none
  
  The MCP `delete_record` tool description and its `confirm` member now say when the human's request is already the approval. When the human names the record to delete and exactly one record matches, that request approves the delete: the agent sends `confirm: true` on that call and does not ask again. When the name matches more than one record, or the request does not identify one record, the agent deletes nothing yet: it lists the candidates, asks the human which one, and sends `confirm: true` only after the answer.
  
  The same server's other texts now say the same rule. The skill served at `GET /api/v1/mcp/skill` (and the Console's "Download skill" copy of it) carries the two sentences in its `delete_record` entry instead of "Ask your human first", and its destructive-action gotcha and workflow step say that a delete the user named, with exactly one record matching, is already confirmed. The refusal of a `delete_record` call without `confirm: true` now says to retry with `confirm: true` when the human's request named exactly this one record, and to ask the human first when the name matched more than one record or the request is a bulk delete; its code (`ACTION_CONFIRMATION_REQUIRED`), status (428) and `details` are unchanged.
  
  Before, the description said "ask the human first, then retry", and models read a request that named one record either way: some asked a second time before a delete the user had already asked for.
  
  The gate is unchanged. A `delete_record` call without `confirm: true` is still refused with `ACTION_CONFIRMATION_REQUIRED` (428), and nothing is deleted. A deleted business record still goes to the recycle bin. `delete_records` (bulk) is unchanged: a call without `confirm: true` is the preview, and the agent sends `confirm: true` only after the human approves it.
- c513d62: feat(mcp): the HTTP `initialize` instructions carry the governed-metric selection rule and the skills install line
  
  Clause-②: no
  Metadata-protocol: none
  
  A client connected to the open MCP server over HTTP was told one sentence at `initialize`. The rule for choosing between a governed metric and an object query lived only in the dataset tools' own descriptions, which a client reads after it has already chosen a tool, and nothing named the skills package to install.
  
  When neither the host's per-request text nor the plugin's `instructions` option answers, `result.instructions` now carries, after that sentence:
  
  - **The selection rule**, only where the request registers both `list_datasets` and `query_dataset` (a bridge with the dataset members and a grant that admits `data:read`; an API key or session counts): look for a governed metric first with `list_datasets` and the question's business words; a word matches only an equal name, label or synonym; one measure match answers through `query_dataset`; several matches are a question for the user; no match falls back to `query_records` / `aggregate_records` and says the answer is not from a governed metric. A grant without `data:read` gets no dataset sentence.
  - **The skills install line**: `Published skills: @objectstack/skills <version>` with the command that installs it into the agent's skills directory, with or without a project, `os skills install --version <version>`, at this package's own version (released together with `@objectstack/skills`), not the `version` option.
  
  Host-injected instructions and the `instructions` option are served exactly as before, with nothing appended. The stdio server's instructions are unchanged.
- c6ecd1f: fix(mcp): the data loop on `GET /mcp/skill` is the published `objectstack-ask` skill's text
  
  Clause-②: no
  Metadata-protocol: none
  
  The page an open server serves at `GET /mcp/skill` taught the governed-metric procedure in its own hand-written words, and those words had drifted from the published `objectstack-ask` skill. The page now carries the skill's own steps, generated from `skills/objectstack-ask/SKILL.md` into the package, under a new section **Answering a business question**. A test fails when the two differ.
  
  What a connected client now reads on that page, where it reads differently from before:
  
  - Each word for a thing measured is decided on its own: two words with one measure each are two metrics, computed both, not a question for the user. One word that matches several measures is still a question.
  - A word with no match that is a loose form of several listed measures (a bare "revenue" beside Won Revenue, Annual Revenue and Planned Revenue) is a question too, with nothing computed yet. One near form selects nothing.
  - `membersWithheld: true` is reported as members (measures or groupings) the user may not read, and the metric asked for may be among them.
  - The fallback to object queries reads the object's fields first, uses `aggregate_records` rather than adding pages up, opens with a line saying the answer is not from a governed metric, and names a listed dataset on that object when there is one.
  - The answer is written in the user's language, with labels rather than machine names, and states its filter and time window.
  
  The two dataset tool entries in the page's tool list now give only each tool's signature and what its answer carries. The section renders where it did before and nowhere else: only when the host carries the dataset tools and the grant has `data:read` (or names no scopes). Pages for other hosts and grants are byte-identical to before.
- 4771d66: feat(mcp): `list_objects` and `describe_object` return the description an author wrote on an object and on its fields
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An MCP client that picks an object and its fields by reading the object tools now reads the text the author wrote for them. `list_objects` adds `description` to each object, and `describe_object` adds it to the object and to each field. The key is present only where the definition carries a non-blank `description`, so an object or field without one is answered exactly as before. Both transports (HTTP and stdio) answer the same shape, and the two tool descriptions name the new key.
  
  The text is the existing `description` key of the object and field schemas; no metadata key is added. It is read off the object as the caller is served it, so a field the caller cannot read is left out with its description, as it already was, and the caller is served the same authored text the `/meta` object door serves them when the request names no locale. With a request locale `/meta` translates object and field labels and descriptions; the MCP object tools do not localize labels or descriptions, and this change leaves that as it was.
  
  `McpObjectSummary` gains an optional `description` member.
- 44c7a4a: feat(analytics): `list_datasets` offers `candidates` for a term that matched nothing, and the selection text says to ask about them
  
  Clause-②: no
  Metadata-protocol: none
  
  A business word that equalled no member's name, label or synonym used to get nothing back, so an AI went straight to the object query tools even when a listed measure was obviously what the user meant (`invoice` beside the measure labelled `Invoices`).
  
  `list_datasets` now fills the `candidates` member the spec already declares: for each term with no match in any listed dataset, the members near it, as `{ term, dataset, member }` pointers to members listed in the same answer.
  
  - **Near** means that, after the same normalization the matcher uses, one of the member's names, labels (any locale) or synonyms contains the term, or the term contains it, with both at least two characters (code points) long. `金额` is near `合同金额` and the reverse. No edit distance, stems or embeddings.
  - **Only what the caller may read.** Candidates come from the datasets and members the answer lists. A member over a field the caller cannot read, a member over an `internal` field, and a dataset the caller may not query are never offered.
  - **Never beside a match.** A term with a match anywhere in the answer has no candidates. What counts as a match is unchanged.
  - **Listing order, capped.** Terms in the order sent (a repeated term is offered once), then datasets in the order listed, then each dataset's measures before its dimensions. At most `LIST_DATASETS_MAX_CANDIDATES_PER_TERM` (5) per term, with no marker for the cut. When nothing is offered the key is absent, never an empty list.
  
  The `list_datasets` tool description and the `initialize` selection rule the HTTP MCP server sends now say: each word that matches exactly one measure is computed, and two such words are two metrics computed both; one word matching several measures is a question for the user; a word with `candidates` is the same question, listing each candidate's label, dataset label and description, and a candidate is never picked or treated as a match; no match and no candidates falls back to the object tools, saying the answer is not from a governed metric.
- 0c60897: feat(cli): `os skills install | update | status` install, update and check the published skills catalog at the server's version, with or without a project
  
  Clause-②: yes (widening: a new published CLI command group, `os skills install | update | status`)
  Metadata-protocol: none
  
  Nothing installed the published skills catalog except `create-objectstack`'s scaffold-time sync, so a user who only connected an MCP client had no way to install it, and a project had no command to refresh it after an upgrade.
  
  - **`os skills install`** copies `@objectstack/skills` at one version into the agent's skills directory (`.claude/skills/` under the current directory, or `--dir`), in an empty directory or in a project; no `package.json` is read or written. The version is `--version` (exact), else the target environment's (`--target`, a URL or a restriction profile file, read exactly as `os validate --target` reads it), else the CLI's own version (the two are released together); the output names which. The tarball is read with `npm pack` from the registry the environment configures, and only `dist/skills/<name>/` is copied. A version the registry does not publish is refused, naming it. What was written is recorded in `.objectstack-skills.json` beside the skills.
  - **`os skills update`** moves the recorded catalog to another version: it replaces the catalog's skills, removes those the new version dropped, and never writes, replaces or removes a skill directory it did not install. A catalog skill changed locally is refused unless `--force`.
  - **`os skills status`** reports the installed version against the expected one, plus missing, modified and extra skills; it exits `0`, or `1` on a mismatch with `--check`. All three take `--json`.
  
  `@objectstack/mcp`: the open server's `initialize` skills install line now names `os skills install --version <version>` (and its `npx -p @objectstack/cli@<version>` form for a machine without the CLI) instead of `pnpm add -D @objectstack/skills@<version>`, which needed a project.
- 6320abb: fix(mcp): stdio `list_datasets` localizes the dataset catalogue for the workspace default locale
  
  Clause-②: no
  Metadata-protocol: none
  
  Over the stdio transport, `list_datasets` and `query_dataset` read the saved datasets untranslated. A workspace whose default locale is `zh-CN` therefore saw English member labels over stdio, and a term that equals a zh-CN bundle label (for example 总金额) matched nothing. The same workspace over HTTP, with no `Accept-Language`, showed the zh-CN labels and matched the term as `label`.
  
  The stdio bridge now localizes the dataset list with the same translator the HTTP door uses (`translateMetaList` from `@objectstack/rest`), for the i18n service's default locale. That is what the HTTP door answers when a call carries no locale, and it is the only locale a stdio session speaks (ADR-0149 D2). A host with no i18n service, or one whose i18n service cannot be resolved, keeps today's untranslated list. Matching is unchanged: a term still matches the label in the locale the catalogue is served in.
  
  `@objectstack/mcp` now depends on `@objectstack/rest`.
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
- 46991d0: feat(mcp): `list_objects` and `describe_object` serve labels and descriptions in the caller's locale
  
  Clause-②: no
  Metadata-protocol: none
  
  The two MCP object tools now serve the object's label and description, and each field's label, description and option labels, in the caller's locale, the way the REST `/meta` object door serves them. Before, both tools served the authored text in every locale. A client asking in Chinese about an app with a Chinese translation bundle was shown the English labels.
  
  - **HTTP:** the locale is the request's `Accept-Language` (then `?locale=`, then the i18n service's default), read and translated by the `/meta` door's own routine. The dataset tools already used the same routine.
  - **stdio:** the transport carries no request, so the locale is the i18n service's default. The stdio `list_datasets` already uses that locale.
  
  Translation runs on the object as the caller is served it, after the field mask, so a field the caller cannot read stays absent and so does its translated text. Names and option values never change. Where the bundle has no entry for a key, or no i18n service is registered, the tools serve the authored text. Without `Accept-Language`, the HTTP tools now serve the i18n default locale's bundle entries, as the REST door does. An app whose `en` bundle relabels a field (app-crm's `amount` is "Deal Value") shows that label there.
  
  The answer's shape is unchanged. Validation rule messages are translated by the same routine where the bundle carries them.
- a841e26: fix(mcp): the `describe_object` tool description says whose words a field `description` carries
  
  Clause-②: no
  Metadata-protocol: none
  
  The tool description used to promise each field's `description` "where written", next to an object description "where the author wrote one", so a client read every field description as the app author's text. Most of them are not: on the CRM example no field declares a description, and every field description `describe_object` returns (8 on each of its 6 objects) belongs to a column the platform adds to the object (`organization_id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `owner_id`, `owning_business_unit_id`, `queue`), each answered with `system: true`. The sentence now reads "description (where set: the author's, or the platform's on a column it injects)". The answer itself does not change: same keys, same values, on both transports. The object-level clause stays as it was, because an object's description is always the one its author wrote.
- 6932cb8: feat(analytics): `list_datasets` answers `nextStep` and `query_dataset` answers `sourceLine`, written by the platform in the caller's language
  
  Clause-②: yes (widening: the dataset tools' answers now carry `nextStep` and `sourceLine`, `@objectstack/service-analytics` exports `DATASET_NEXT_STEP_PRECEDENCE`, and the `list_datasets` / `query_dataset` descriptions and the MCP `initialize` rule gain the follow-`nextStep`, cite-`sourceLine` instructions)
  Metadata-protocol: none
  
  The dataset tools now fill the two members the spec declares (`DatasetNextStepSchema`, `QueryDatasetOutputSchema.sourceLine`, `@objectstack/spec/ai`). Until now the decision "one match answers, several ask, near ones are offered, none falls back" and the citation line were left for each AI client to work out from `matches`, `candidates` and `provenance`; a model handed a finished sentence copies it, and one that builds it from parts often does not.
  
  - **`nextStep` on `list_datasets`, whenever `terms` were sent.** `decision` is the case of the ADR-0149 D3 rule the words are in, counted in measures: one measure equals the word ⇒ `one_measure`; more than one, in one dataset or several ⇒ `several_measures`; no match but `candidates` ⇒ `candidates_only`; otherwise `no_measure`, which includes a word that equals only a dimension. `terms` names every word sent (once each, in order) that is in the reported case. `note` is that case as a finished sentence: the measure and the names to query for `one_measure`; each member by its label and its dataset's label for `several_measures` and `candidates_only`, with "ask the user, do not pick"; the object query tools for an unknown word, and "ask which number" for a word that is only a grouping (both, when a `no_measure` answer holds one of each).
  - **Words a `one_measure` or `candidates_only` answer leaves out are still named.** A `one_measure` `note` gives the measure word's query and then names each other word: one with candidates together with those candidates (label and dataset label) and "ask before using it"; an unknown one with its labelled fallback to the object query tools; a grouping word as that grouping. A `candidates_only` `note` asks about the candidates and names each unknown word with its labelled fallback and each grouping-only word the same way. Two words that equal the same measure are told it is one metric.
  - **Precedence among mixed cases.** One answer reports one case, the first of `several_measures`, `one_measure`, `candidates_only`, `no_measure`. A word that matches only a dimension never outranks a measure match: `["营收", "销售阶段"]` reports `one_measure` for `营收`. The order is exported as `DATASET_NEXT_STEP_PRECEDENCE` from `@objectstack/service-analytics`, and the tool description and the MCP `initialize` rule name it.
  - **A partial answer says so.** With `partial: true` the answer still carries `nextStep`, computed from what it lists, and `note` ends by saying the catalogue was incomplete, that a measure missing from it may exist, and to repeat the `warning`.
  - **`sourceLine` on `query_dataset`.** The answer's `provenance` as one line to cite: each measure's label and the dataset's label, then each dimension's label (`指标：营收（数据集：销售分析）；维度：阶段`). `provenance` is unchanged and stays the structured source. The REST dataset door's answer is not changed.
  - **Only what the caller may see.** Both sentences are composed from the answer being served: a member over a field the caller cannot read, an `internal` member and a dataset the caller may not query never appear in either.
  - **Language.** The request's locale, else the workspace default, else English, the ladder every platform-composed sentence follows (`userTextLocalesOf`, read from the caller's execution context). Sentences are written in English, Simplified Chinese, Traditional Chinese and Japanese; another language takes the next rung. The HTTP and stdio MCP doors hand the executor the same execution context, so a caller reads the same sentence on either when both doors carry the same locale (the stdio door has no request locale, so there the workspace default or English decides).
  
  `@objectstack/mcp`: the `initialize` selection rule now tells the client to follow `nextStep`'s note, names the precedence, and says to cite `sourceLine`. Both tools pass the two members through unchanged.
- 80d474b: fix(mcp): the `objectstack://objects` resources serve labels in the locale the object tools speak
  
  Clause-②: no
  Metadata-protocol: none
  
  Over the stdio transport, the `objectstack://objects` and `objectstack://objects/{name}` resources now answer an object's label, description, field labels, field descriptions and option labels in the workspace's default locale, as `list_objects` and `describe_object` have since the object tools were localized. Before, the resources served the authored text, so a resource read and a tool call for the same object could name it in two languages.
  
  - The resources read the same localized view the two tools read, through the same translation the HTTP door's `/meta` answers use. A resource read and a tool call for one object answer the same labels.
  - A field the caller cannot read stays absent from the resources, its translated text with it.
  - With no default locale, or a key the bundle does not carry, the authored text is served, as before. Names never change.
  - The Streamable HTTP door registers no resources, so nothing changes there.
- 3b4ffb2: docs(skills): the `objectstack-ask` skill loads for every question about the app's records, asks back without a figure of its own, keeps terms whole and declines a record kind it cannot see
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it, now tell a connected client:
  
  - The skill is for every question answered from the app's records, before the first data tool call, even one that names no metric: what has been claimed, spent, sold or paid so far, as well as a number, a total, a ranking, a breakdown, a trend or a list ("how much", "so far", 「一共」 join the trigger words).
  - A term sent to `list_datasets` is the user's noun phrase for the thing, kept whole ("travel budget", not "travel" and "budget") and without the verbs, time words and question words around it ("trip days", not "trip days requested").
  - A reply that asks the user back states no figure of its own (no count, total or option number): each option is named by its label in a bullet, and its description is quoted as written. It asks only about matches or candidates for words the user wrote; a word with no match and no candidates goes to the object fallback instead of a question about another word's matches.
  - The object fallback opens with one rule: when the question names a kind of record that no listed object or dataset is, the client says it cannot see those records here (they may be hidden from it) and stops, and never answers from a different object that merely links to them.
  
  Two sentences in the `candidates` row of step 2 that restated step 1 and the paragraph under the table are removed. The skill's eval cases add a question about what has been claimed so far and a question about a record kind no listed object shows. `packages/mcp/src/ask-skill.generated.ts` is regenerated from the skill; no code path changes.
- Updated dependencies [e53e02e]
- Updated dependencies [661ede2]
- Updated dependencies [1f923d7]
- Updated dependencies [64c4285]
- Updated dependencies [b1efa37]
- Updated dependencies [84e6bbb]
- Updated dependencies [fb79d47]
- Updated dependencies [69783b7]
- Updated dependencies [bb17350]
- Updated dependencies [66f6638]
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
- Updated dependencies [d3bea96]
- Updated dependencies [18194fb]
- Updated dependencies [75ab117]
- Updated dependencies [071323e]
- Updated dependencies [41ff7c3]
- Updated dependencies [aab8b31]
- Updated dependencies [e0670b9]
- Updated dependencies [6cc3f97]
- Updated dependencies [50d655f]
- Updated dependencies [3a08833]
- Updated dependencies [0e2e4f5]
- Updated dependencies [d5e6b20]
- Updated dependencies [bef80d3]
- Updated dependencies [e0670b9]
- Updated dependencies [c9ef653]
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
- Updated dependencies [89d5a41]
- Updated dependencies [842637a]
- Updated dependencies [227ae36]
- Updated dependencies [1177058]
- Updated dependencies [12b69e1]
- Updated dependencies [d4e4dfb]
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
- Updated dependencies [f8d016c]
- Updated dependencies [f02f4f6]
- Updated dependencies [62d9d0d]
- Updated dependencies [e61af97]
- Updated dependencies [3dc3599]
- Updated dependencies [f6f5b50]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [9cf74ae]
- Updated dependencies [d576509]
- Updated dependencies [6c1f9b3]
- Updated dependencies [b846710]
- Updated dependencies [b633afe]
- Updated dependencies [aa0fde3]
- Updated dependencies [743308b]
- Updated dependencies [bb169c3]
- Updated dependencies [2487242]
- Updated dependencies [4443014]
- Updated dependencies [92a5cac]
- Updated dependencies [d4b2a75]
- Updated dependencies [ad9b74b]
- Updated dependencies [e2a4c66]
- Updated dependencies [c37e47a]
- Updated dependencies [ad7331a]
- Updated dependencies [a6c2b83]
- Updated dependencies [1354d2a]
- Updated dependencies [a2bb7d5]
  - @objectstack/spec@18.6.0
  - @objectstack/rest@18.6.0
  - @objectstack/lint@18.6.0
  - @objectstack/core@18.6.0
  - @objectstack/metadata-core@18.6.0
  - @objectstack/formula@18.6.0
  - @objectstack/types@18.6.0

## 18.5.0

### Patch Changes

- 66919b6: fix(runtime): MCP `list_actions` marks an organization action the caller's membership role does not reach `unavailable`
  
  Clause-②: no
  Metadata-protocol: none
  
  A plain organization member's agent was listed identity actions such as inviting a user, removing a member, editing the organization or managing its teams, and `run_action` then answered `403 PERMISSION_DENIED` from the organization endpoint each time. The actions stay listed, and for a caller whose membership role in the organization does not reach the endpoint the row now carries `unavailable: { code: 'PERMISSION_DENIED', reason }`, where the reason names the roles that do reach it (for example "needs an organization owner, admin or delegated admin"). The reach is read from the action's `target` against the `MEMBERSHIP_REACH` table in `@objectstack/spec/identity`. Owners, admins and (for invitations) delegated admins see the rows unmarked. Nothing is hidden and neither run door reads the mark, so who can run each action is unchanged. Actions judged on record ownership or on the deployment's tenancy posture (deleting an SSO provider or an OAuth application, creating an organization) are not marked. The `list_actions` tool description, the `McpActionSummary.unavailable` documentation and the served skill (with its Console mirror) now say a listed action can carry `unavailable` for the caller's role, not only for its credential.
- 28a2f0f: fix(mcp,runtime): `describe_object` serves `readonly: true` where a write never sets the value
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `describe_object` and the `objectstack://objects/{name}` resource served each field's `readonly` from the declared flag alone, so an agent was told it could write fields whose sent value the engine drops or replaces. Both transports now also answer `readonly: true` for a runtime-owned type (`autonumber`, including a hand-written field literal with no flag), for a `formula` field, and for a stored field that declares an `expression`. On every transport, the resource included, `readonly` is judged on the field as declared, so a stored expression the caller is not shown (it names a field they cannot read) still answers `true`, and the expression itself stays hidden. An ordinary field still answers `readonly: false`, and a declared `readonly` still answers `true`.
  
  `readonly` is the schema's answer, not the caller's field edit permission: a field the caller may read but not edit still answers `readonly: false`, and a write naming it is refused as before. The tool description now says so, and it also says that a `defaultValue` may be a token the server resolves (`NOW()`, `current_user`) or an expression object, so an agent omits the field instead of copying the value.
- 6a36b79: feat(platform-objects,mcp): a member's agent finds a colleague by name or email over MCP, to fill a person field
  
  Clause-②: yes (widening) — the MCP read tools (`list_objects`, `describe_object`, `query_records`, `get_record`, `aggregate_records`) now admit one more system object, `sys_user`, which they refused before with `Object "sys_user" is a system object and is not exposed via MCP`. No write tool opens it.
  Metadata-protocol: none
  
  - **`sys_user` declares `enable.aiReadable: true`.** An agent reads users with the existing record tools, under every gate a console read runs, and is served exactly what the caller's console person picker is served: their own row and the members of their active organization (the `sys_user_self` and `sys_user_org_members` row scopes of `member_default`), never another organization's users; and every field except the `Admin` group (sign-in trail, lockout, ban reason and expiry, sign-in phone, legacy role, AI seat), which the non-admin permission sets withhold on results and refuse on filters. For a plain member that is: `id`, `name`, `email`, `email_verified`, `two_factor_enabled`, `banned`, `image`, `locale`, `manager_id`, `primary_business_unit_id`, `principal_kind`, `accountable_user_id`, `source`, `created_at`, `updated_at`. An administrator's agent reads what the administrator reads.
  - **Read only.** `create_record`, `update_record`, `delete_record` and `delete_records` keep refusing every `sys_*` object, so the self-service profile edit stays a console and data-API affordance; account changes an agent may make go through actions that declare their own `ai.exposed`.
  - **What an agent is told.** `query_records`' description and the served `SKILL.md` (and its Console "Download skill" copy) say how to find a colleague's id for a person field: `where: { "email": "..." }` for exactly one person, or `{ "name": { "$contains": "..." } }`; names repeat, so people who share a name are told apart by email. The `list_objects` line no longer says every system object is hidden.
- 6718884: feat(storage,mcp): an upload link for a file field of a record not yet created, so an agent can create a record whose file field is required
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `create_upload_link` takes no `recordId` when it names a `field`: the link names the object and the file field only, and its answer carries `fileIds`, the id the upload is stored under. The user opens the link signed in and uploads; the agent then calls `create_record` with the field set to `fileIds[0]`. An expense line with a required e-invoice is created in two agent calls and one upload, and the field's `required` rule is unchanged.
  
  Minting such a link asks the object's create permission for the user, and the field must be writable for them and not read-only; an attachments link still needs its record. The upload is checked against the field's `accept` and `maxSize` before the link is spent. The stored file is bound to the uploading user, the object and the field for one hour: until a record holds it, only that user's own write, into that field of that object, may use it, and within the hour no second record may take it while the first holds it. The uploader's write into another field or object, or after the hour, is refused at the field with the reason; another user's or a system write is refused as a file they cannot open. Once the hour has passed with a record holding it, or once a record lets it go, it is judged as any other record's file. Before the upload, the id takes no write but the uploader's, which is refused as an upload that never completed. Until a record has held the file, only its uploader may download it. The page the link opens says the file was received, and tells the user to go back to the assistant.
  
  `fileIds` is an array so that a link for several files can answer several ids without a new key. Hosts whose storage service predates this keep `recordId` required on the tool, and the agent skill teaches the no-record form only where the host serves it.
- 5e250a6: feat(storage,mcp): one upload link takes several files on a multi-file field
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A link `create_upload_link` makes for a file field declared `multiple: true` now takes several files in its one use: the user picks up to 10 on the link's page and sends them together, and each file gets its own file id. "Here are my three invoices" is one link and one pick instead of three. A single-file field link and an attachments link take one file, as before.
  
  On a multi-file field's link, one send spends the link once, and every file in it, however many the send carries, is checked before that: the workspace's maximum upload size, and the field's own `accept` and `maxSize`. One file the field cannot take, or more than 10 files (`400` `VALIDATION_ERROR`), refuses the whole send, stores nothing and leaves the link usable. After that the field gains all the files in one write, or none: a failure storing any of them, or the record's write refusing (a pending approval's lock, say), discards every file of the send, so the record shows what it held before and no file of the send is left.
  
  For a record not yet created, `create_upload_link` takes `count` (how many files, up to 10) with a multi-file field, and answers that many `fileIds` at once; the user picks exactly that many, and the agent creates the record with the field set to `fileIds`. Each id keeps the rules a single upload's id has: only that user's own write, into that field of that object, in one record, within an hour of the upload. Before the upload, every write naming one of the ids is refused, the uploader's own included, and nothing serves it.
  
  The link's page takes several files where the link does, in every language it is served in. The send is one form (`multipart/form-data`, marked by the header `x-upload-link-form: several`) carrying `count` and `file0` … `fileN-1`, and only a link that takes several files reads it. Any other body, on any link (a multipart one without that header included), is the file itself, whatever its content type, under the same limit and with the same checks as before. Every successful answer now also carries `fileIds`.
- 5430b4a: fix(service-storage)!: an upload link is refused at issue for a file field whose `readonlyWhen` holds now (#32768)
  
  Clause-②: yes (narrowing) — `create_upload_link` (`createUploadLinkAs`) issues no link for a file field whose `readonlyWhen` holds on the record as it stands, where it issued one and the upload was refused when it arrived. The engine gains one write-free judgement, `ObjectQL#judgeFieldWriteLock` (widening).
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no stored shape changes. The refusal is the existing FIELD_NOT_ACCESSIBLE 403 the link door already answers for a static readonly field, so there is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING** for a caller that minted an upload link onto a file field while its `readonlyWhen` held.
  
  FROM: `create_upload_link` answered a link, and the upload through it was refused when it arrived (`403 FIELD_NOT_ACCESSIBLE`, "Nothing was attached: …", since #32734), after the person had picked and sent the file.
  TO: the call itself is refused, `403 FIELD_NOT_ACCESSIBLE`, `You cannot attach a file to OBJECT.FIELD: the field is read-only in the target record's current state (a TRUE \`readonlyWhen\` predicate).`, and no link is written. The fix for a caller: mint the link once the record's state unlocks the field, or use the record's attachments, which carry no field lock and are unchanged.
  
  The verdict is the engine's own: `ObjectQL#judgeFieldWriteLock(object, id, field, { context })` runs the update's `readonlyWhen` strip over the update's stored-row read and master-detail header, without writing, and answers the reason the update reports the field under (`readonly_when`) with the words its strict refusal uses. A field with no `readonlyWhen` costs no read. A static `readonly` field and a record a pending approval locks are refused at issue as before.
- 932eab5: Clause-②: no
  Metadata-protocol: none
  
  `create_upload_link`'s description now says which link each refusal applies to: a field link gets no link for a read-only field (`readonly`, or a `readonlyWhen` that holds on the record now) or for a record a pending approval locks, while an attachments link asks only what attaching asks, so a locked record still takes attachments. The upload-link page and upload doors now answer a refusal's `error.code` from the closed ADR-0112 vocabulary: a producer's unregistered spelling is answered as the code its status derives, with the spelling beside it as `declaredCode`, as the upload commit door already answers it.
- b22be27: fix(mcp): `validate_expression` gives the publish gate's own verdict at a `validation` or `formula` site, every pass the gate runs there included
  
  Clause-②: no (narrowing) — the MCP `validate_expression` tool now answers `ok: false` (or a warning) for a validation rule or formula field the publish gate already refuses (or warns on). The gate's acceptance set does not change, and no existing exported type or signature changes.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) the narrowing is in an advisory tool's verdict, never in what an author may write: every expression it now refuses, the publish gate already refused, so no stored metadata and no consumer code has anything to rewrite -->
  
  **BREAKING** verdict narrowing of the MCP `validate_expression` tool (`@objectstack/mcp`), at `site: 'validation'` and `site: 'formula'`.
  
  The tool promises the verdict the publish gate gives the rule, but it ran the shared expression validator and nothing else, so it answered `ok: true` for rules the gate then refused at publish, and the refusal first met a person there. It now also runs the gate's own passes at those two sites, through `judgeAuthoredSiteExpression` (`@objectstack/lint`), which runs the gate's walk itself over the object definitions the caller is served:
  
  - at both sites: a read through a reference to a field the target object does not declare (`record.balance.nope`), and a read through a reference into a stored-metadata table;
  - at a `validation` site: a nullable field used without a null guard (`record.days > 3` with `days` neither required nor defaulted), and a read of `parent`, which a `validations[]` rule never binds;
  - a warning at both sites: a read of an injected system column an external object has no storage behind (`record.owner_id` on an ADR-0015 `external` object).
  
  Each finding is the gate's sentence, at the gate's severity. A rule the gate accepts answers exactly as before. A hop target follows the same system-object fence as `describe_object`. A `flow_condition` and a `template` are not judged by this change: the tool's verdict there is unchanged. A sentence that names the rule names it `this rule`, since the tool is handed the condition and not the rule it will sit on.
  
  - `@objectstack/mcp`: `McpDataBridge` gains the optional `servedObjectDefinitionOf(name)`, the object definition as the caller is served it (the read `describeObject` projects), handed to the gate and rendered to nobody. A bridge without it answers the shared validator's verdict alone, as before. The served `SKILL.md` line and the tool description name what the tool now refuses. `@objectstack/lint` moves from a development dependency to a dependency, loaded on the first call that judges a rule or formula field, never at module load.
  - `@objectstack/lint`: exports `judgeAuthoredSiteExpression` and `authoredExpressionHopTargets`. The gate's verdicts are unchanged: its walk gains one internal option, off its package entries, that only this entry passes.
  - `@objectstack/runtime`: the HTTP MCP bridge serves `servedObjectDefinitionOf`, the same caller's object `describeObject` reads (ADR-0106 D1).
  - `@object-ui/console`: the downloadable `SKILL.md` mirror carries the same line.
- 6c5d31f: docs(spec,skills): `SkillSchema.tools` is described as what it now does on an MCP server, not as inert in the open framework
  
  Clause-②: no
  Metadata-protocol: none
  
  Since 18.4.0 the prompt surface `registerSkillPrompts` (`@objectstack/mcp`) installs offers a skill on `prompts/list` and `prompts/get` only when the server it is installed on lists every tool the skill binds. The published texts still said the binding was authored for the cloud runtime and inert in the open framework, or that every skill with instructions is served to any connected client. They now state the rule; no schema, accept set or behaviour changes.
  
  - **`@objectstack/spec`**: the `SkillSchema` class JSDoc, the `tools` JSDoc and its describe text (so the generated JSON Schema description and the skill reference page), plus one clause on the `instructions` JSDoc. `tools` is bound by the cloud agent runtime and read by MCP: a plain name is served by a tool of that name, a trailing wildcard by any listed tool it matches, and an `action_<name>` entry (or `action_*`) also by `run_action`. A skill that binds no tool is offered as before, and `prompts/get` answers a withheld skill as it answers a prompt name no skill derives. The rule reaches every server `registerSkillPrompts` is installed on, `MCPServerRuntime`'s HTTP door and a host's own `McpServer` alike, stdio included; `MCPServerRuntime.bridgePrompts`, which projects skills onto the long-lived server without it, applies no such filter. `surface` and `triggerConditions` stay cloud-runtime-only.
  - **`@objectstack/skills`** (`objectstack-ai`): the built-in-skills note says the same, and the `instructions` row calls it the one field the open edition serves, since the open edition now reads `tools` as well.
  - **`@objectstack/spec`**, liveness ledger (`liveness/skill.json`): the `tools` entry cites its in-repo reader, `skillBindingServed` in `packages/mcp/src/skill-prompts.ts`, beside the cloud readers, and its note no longer calls the key cloud-runtime-only.
  - **`@objectstack/mcp`**: the README's Prompts section says which servers apply the rule. `bridgePrompts` lists every skill that carries instructions on the long-lived server; the HTTP door and any server a host installs `registerSkillPrompts` on offer a skill only when that server lists every tool it binds.
  - The agents guide (`content/docs/ai/agents.mdx`) carries the rule under its two-halves table and advises binding a skill only to tools its intended connections serve. The MCP connection guide (`content/docs/ai/connect-mcp.mdx`) says a skill is offered only where its tools are: its example skill, bound to `query_records` and `action_resolve_case`, is not offered to a token without the `actions:execute` scope, which lists no `run_action`.
- 5844346: fix(cli): with the stdio MCP transport on, what a host plugin writes to the console while serving a call reaches stderr
  
  Clause-②: no
  Metadata-protocol: none
  
  An MCP client that spawns `os serve` or `os start` over stdio writes `initialize` at once and its first `tools/call` as soon as that is answered, so those calls are served while the server is still finishing its boot. `serve` holds back boot output during that time so the startup banner stays readable, and it held back the calls' output with it: a host plugin's `console.log`, `console.info` and `console.debug` from a tool-call interceptor or a hook reached neither stdout nor stderr. `console.warn` and `console.error` were not affected.
  
  The stdio transport now marks stdout when it claims it, and from that moment `serve` stops holding back console output: it goes to stderr, never to stdout, which still carries only JSON-RPC frames. Under stdio, the part of the boot that runs after the transport starts now prints its own console lines to stderr too, instead of dropping them. A boot without the stdio transport is unchanged.
- f45c012: fix(mcp): stdio `get_record` answers a missing or hidden id with the coded `RECORD_NOT_FOUND`
  
  Clause-②: no
  Metadata-protocol: none
  
  Over the stdio transport, `get_record` on an id that names no row, or a row the caller may not read, answered the bare sentence `Record "<id>" not found in "<object>"` with no code. It now answers the coded envelope the HTTP `/mcp` door answers for the same call, `{ "error": { "code": "RECORD_NOT_FOUND", "message": "Record <id> not found in <object>", "status": 404 } }`, so a stdio client can branch on the code. A missing id and a hidden id answer the same envelope. `update_record` and `delete_record` already answered it and are unchanged.
- 1bed853: fix(runtime): MCP `list_actions` marks a confirmation-gated action `unavailable` for an AI service account
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An AI service account (an agent principal acting for itself, with no person it acts for) never confirms an action for itself, so `run_action` refuses it `428 ACTION_CONFIRMATION_REQUIRED` on every action declaring `ai.requiresConfirmation: true`, whatever the call sends. `list_actions` used to show that action to the account with no `unavailable` marker, so a headless agent planned a call that could never run. The row now carries `unavailable` with the refusal's own code and sentence ("a person runs this action"). The marker follows the declared flag only, not the listing's destructive heuristic. Where the forward-credential refusal also applies, the row carries the confirmation refusal, the one `run_action` answers first. A person, a delegated agent and the system context see the listing unchanged. The `McpActionSummary.unavailable` documentation in `@objectstack/mcp` names the new case and its code.
- 8835532: fix(mcp): `validate_expression` gives the runtime publish gate's verdict at a `flow_condition`, and judges a formula-site expression as the field it is authored on
  
  Clause-②: yes (narrowing) — the MCP `validate_expression` tool now answers `ok: false` (or a warning) at a `flow_condition`, and for a named stored or formula field at a `formula` site, where the publish gate already refuses (or warns); and it accepts two new optional inputs, `startCondition` and `field`. The gate's acceptance set does not change.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) the narrowing is in an advisory tool's verdict, never in what an author may write: every expression it now refuses, the publish gate already refused, so no stored metadata and no consumer code has anything to rewrite; the two inputs are optional and an existing call answers as before wherever the gate accepts -->
  
  **BREAKING** verdict narrowing of the MCP `validate_expression` tool (`@objectstack/mcp`), at `site: 'flow_condition'` and, given the new `field`, at `site: 'formula'`.
  
  At a flow condition the tool ran the shared expression validator and nothing else, so it answered `ok: true` for conditions the publish gate then refused when the flow was saved. It now also runs the gate's own passes there, through `judgeAuthoredSiteExpression` (`@objectstack/lint`), as the runtime publish gate judges a flow write, the door a flow saved through MCP or Studio meets:
  
  - an error on a record-triggered flow: a nullable field read as `record.FIELD` or `previous.FIELD` without a null guard (`record.days > 3` with `days` neither required nor defaulted), the run failing at the condition;
  - a warning on any flow bound to an object: a read of an injected system column an external object has no storage behind (`record.owner_id` on an ADR-0015 `external` object).
  
  At a flow condition the verdict is that door's, not `os validate`'s: `os validate` also judges a bare name's null guard (`days > 3`) and a root the run does not bind, over the whole flow's variables, node ids and entrances, which the tool is not handed. The door itself also warns when a field is read bare under a name a flow variable shares; the tool is never handed the flow's variables, so it cannot give that warning. Write `record.FIELD` to be judged here.
  
  Two new optional inputs:
  
  - `startCondition` (`site: 'flow_condition'` only): the flow's start condition, for an edge or `decision` branch condition after it. What it proves non-null holds downstream, as at the gate, so `record.days > 3` after a start condition `record.days != null` is accepted. Omitted, the condition is judged as the start condition itself.
  - `field` (`site: 'formula'` only, a snake_case field name): the field the expression is authored on. A field the caller is served keeps its definition with the expression in place: a stored field (any type but `formula`) gets the gate's stored-expression warnings (a read of another record, the clock, the acting user or a permission), and a formula field is refused when it would close a formula cycle. Any other name, a field masked from the caller included, is judged as a new formula field, so the answer never says whether a hidden field exists. A stored field that is not declared yet gets its stored-expression warnings once it is declared.
  
  Each finding is the gate's sentence, at the gate's severity. An expression the gate accepts answers exactly as before. A sentence that names the condition names it `flow 'this flow' · edge 'this condition' (start→end) condition`, since the tool is handed the condition and not the flow it will sit in.
  
  - `@objectstack/mcp`: the two inputs, the flow-condition judgment (it reads the subject's served definition alone there; nothing hydrates a hop at a flow condition), the tool description and the served `SKILL.md` line.
  - `@objectstack/lint`: `judgeAuthoredSiteExpression` takes `site: 'flow_condition'` with `triggerKind`, `sweepObject` and `startCondition`, and `field` at `site: 'formula'`; exports `AUTHORED_FLOW_NAME`, `AUTHORED_CONDITION_ID` and the `AuthoredFlowTrigger` type. The gate's verdicts are unchanged.
  - `@object-ui/console`: the downloadable `SKILL.md` mirror carries the same line.
- f45c012: fix(mcp): stdio `describe_object` and the objects resource judge `readonly` on the declared field
  
  Clause-②: no
  Metadata-protocol: none
  
  Over stdio and on the `objectstack://objects/{name}` resource, a stored field that declares an `expression` the caller is not shown (it names a field they cannot read) was described `readonly: false`, so an agent could send a value the engine then replaced. `readonly` is now judged on the field as declared, as the HTTP `/mcp` door judges it, so that field answers `readonly: true` on every transport. The expression itself, and the field it names, are still not served: only the `readonly` answer is read from the declaration.
- 9f736f2: fix(mcp): `validate_expression` takes the flow's declared `variables` at a `flow_condition`, so a bare name binds as the flow binds it and the shadowed-read warning comes back
  
  Clause-②: yes (widening) — the MCP `validate_expression` tool accepts a new optional input, `variables`, at `site: 'flow_condition'`, a call its closed input refused before; without it every answer is unchanged.
  Metadata-protocol: none
  
  A flow run binds its declared variables before it flattens the trigger record's fields, so a bare name a variable shares with a field reads the variable, and the runtime flow publish door warns about it (a bare read of a name that is both a declared flow variable and a field). `validate_expression` was never handed the flow's variables: it typed such a bare name as the field, and it could not give that warning.
  
  - `variables` (`site: 'flow_condition'` only): the flow's declared `variables`, in the flow's own shape (`FlowVariableSchema`: a `name` and a `type` at least), so a flow's `variables` array can be handed over as it stands; a malformed one is refused with the spec's own sentence. Given them, a bare read of a declared variable is not typed as the field (the shared validator's `flowVariables`, as the gate hands it on the same flow), and a variable named like a field of `objectName` read bare gets the gate's own shadowed-read warning. `record.FIELD` still reads the field and is judged as before. On another site the input is refused, like `startCondition`.
  - Without `variables`, the answer is byte for byte what it was, and the tool description says the shadowed-read warning needs them.
  - `@objectstack/lint`: `judgeAuthoredSiteExpression` takes an optional `variables` (a new optional key on the exported `AuthoredSiteExpression` type), which its one-flow probe declares. The gate's verdicts are unchanged.
- 1e358cc: fix(mcp): `describe_object` no longer lists the hidden `__search` search companion, on either MCP transport
  
  Clause-②: no
  Metadata-protocol: none
  
  Where pinyin search is on, the registry serves an object with the hidden `__search` companion column beside its display field. `describe_object` described every served field, so it offered an agent that column (as `readonly` and `system`), while no caller may read, write or name it: a record never echoes it, a `$searchFields` override naming it is refused, and `validate_expression` answers `unknown-field` for a read of it.
  
  `describe_object` now leaves the companion out on both transports: the HTTP bridge in `@objectstack/runtime`, and the stdio bridge and the `objectstack://objects/{name}` resource in `@objectstack/mcp`. Both skip it by the protocol's one constant, `SEARCH_COMPANION_FIELD` from `@objectstack/spec/data`. Every other field is listed as before, the injected system columns such as `organization_id` and `created_at` included.
- 3eac63a: Clause-②: yes (widening)
  Metadata-protocol: none
  
  The MCP read tools (`list_objects`, `describe_object`, `query_records`, `get_record`, `aggregate_records`) now admit a system object whose author declared `enable.aiReadable: true`, asked through a new optional bridge member `aiReadExposed` that both bridges answer with `isAiReadExposed`. Every gate after admission is unchanged (the caller's permissions, row-level security, the object's own read gates, field masking), and every write tool still refuses every `sys_*` object. `sys_approval_request` declares the key; `query_records` names the "waiting on you" filter shape.
  
  The member baseline `member_default` now names `sys_approval_request` read-only, so every signed-in member holds a data-door read on it; which rows is still the approvals request read gate (the submitter, a current approver, a past actor), and no write opens. That gate now answers a conjunctive `pending_approvers` `$contains` of the caller's own id with the approvals service's acting-address fold, so the console's My Pending view and an agent's "waiting on me" query find a slot addressed by email or an unstaffed position, not only one holding the user id. A `pending_approvers` predicate naming another id, or under `$or`, is read as written.
  
  `@objectstack/plugin-audit`: the activity and audit copies of an approval request are hardened: a ledger copy holds no value that its owner narrows per reader. New copies no longer carry the request's subject snapshot, and `migrateSideCopies` / `migrateArchivedSideCopies` rewrite the copies at rest. Both ledgers' read redactions drop it from an older copy whether or not the rewrite has run.
  
  **Who can query those copies narrows.** A non-system query on `sys_activity` or `sys_audit_log` that names `sys_approval_request` by equality on `object_name` and names a column holding the copy (`metadata`; `old_value`, `new_value`), as a free-text search does, is now judged against every registered object, as a query naming no object already is. A reader withheld any field of any object, an organization administrator included, is refused it (`403`) where they were answered before. The same query pinned to another object, or naming only other columns, is judged as before. This does not depend on the rewrite having run.
- 615c67f: fix(mcp): `validate_expression` no longer lists the hidden `__search` search companion in `inScope.fields`, and a read of it is refused as `os validate` refuses it
  
  Clause-②: yes (widening) — `@objectstack/spec/data` gains the `SEARCH_COMPANION_FIELD` constant (`'__search'`); `@objectstack/objectql` re-exports the same value it exported before.
  Metadata-protocol: none
  
  Where pinyin search is on, the object an MCP caller is served carries the hidden `__search` companion column beside its declared fields. `validate_expression` took its field list from that object, so it named `__search` in `inScope.fields` and answered `ok` for an expression such as `record.__search != ''`. Every record read strips that column, and `os validate` judges an expression against the declared and injected columns only, so the same rule failed there with `unknown-field`.
  
  The tool now leaves the companion out of the fields it judges and lists. Every other field, injected system columns such as `organization_id` among them, is listed and judged as before.
  
  The companion's name now lives in the protocol, as `SEARCH_COMPANION_FIELD` in `@objectstack/spec/data`, so a layer that only needs the name does not have to load the engine to read it. `@objectstack/objectql` provisions and strips the column under that same constant and still exports it under the same name, so engine callers change nothing. `@objectstack/mcp` reads it from the spec and gains no runtime dependency on the engine.
- Updated dependencies [f229dfd]
- Updated dependencies [322ded7]
- Updated dependencies [f4cafd5]
- Updated dependencies [c747cf0]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
- Updated dependencies [1cf2a5a]
- Updated dependencies [605d712]
- Updated dependencies [05b56ef]
- Updated dependencies [f31f784]
- Updated dependencies [7ffbb1a]
- Updated dependencies [df67557]
- Updated dependencies [89d7bef]
- Updated dependencies [51ceb43]
- Updated dependencies [d635599]
- Updated dependencies [548f8ff]
- Updated dependencies [103eb7b]
- Updated dependencies [16e3486]
- Updated dependencies [8c88db6]
- Updated dependencies [834d5f5]
- Updated dependencies [d38ceba]
- Updated dependencies [6538ba4]
- Updated dependencies [9673030]
- Updated dependencies [84c66d3]
- Updated dependencies [a83c366]
- Updated dependencies [5c005e0]
- Updated dependencies [dd4ce50]
- Updated dependencies [6e4a203]
- Updated dependencies [796e9d4]
- Updated dependencies [c09320d]
- Updated dependencies [a1604ce]
- Updated dependencies [b22be27]
- Updated dependencies [6c5d31f]
- Updated dependencies [b462444]
- Updated dependencies [61ed314]
- Updated dependencies [40c73a8]
- Updated dependencies [2c98485]
- Updated dependencies [1bbeb94]
- Updated dependencies [9317833]
- Updated dependencies [1f8ce6e]
- Updated dependencies [c312b26]
- Updated dependencies [6e28797]
- Updated dependencies [5b2ec82]
- Updated dependencies [3e19223]
- Updated dependencies [1b878e7]
- Updated dependencies [6482c08]
- Updated dependencies [6222ecb]
- Updated dependencies [6222ecb]
- Updated dependencies [728be58]
- Updated dependencies [4c15268]
- Updated dependencies [1fd5d8a]
- Updated dependencies [26b5994]
- Updated dependencies [8835532]
- Updated dependencies [0ba30eb]
- Updated dependencies [27d042f]
- Updated dependencies [9f736f2]
- Updated dependencies [4dbcbdd]
- Updated dependencies [633d8c4]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [bc50d11]
- Updated dependencies [0be91f0]
- Updated dependencies [a674877]
- Updated dependencies [df9fe94]
- Updated dependencies [8f9eb3d]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [8b53cc8]
- Updated dependencies [b392ff7]
- Updated dependencies [489ef5f]
- Updated dependencies [ee627c6]
- Updated dependencies [53b3544]
- Updated dependencies [b070e1c]
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [06e53a7]
- Updated dependencies [f64c0f9]
- Updated dependencies [dd291b8]
- Updated dependencies [e997113]
- Updated dependencies [615c67f]
- Updated dependencies [67274ac]
  - @objectstack/spec@18.5.0
  - @objectstack/core@18.5.0
  - @objectstack/lint@18.5.0
  - @objectstack/metadata-core@18.5.0
  - @objectstack/types@18.5.0
  - @objectstack/formula@18.5.0

## 18.4.0

### Minor Changes

- 140d8ce: fix(spec,metadata-protocol,mcp)!: a field marked `sortable: false` is no longer offered or performed as a sort — the sortability projection reports it unsortable, and the Data API and the stdio MCP `query_records` refuse a sort on it with `400 INVALID_SORT` (#29896)
  
  Clause-②: yes (narrowing) — `GET /api/v1/data/:object` (and every request that reaches the same list door: `POST /api/v1/data/:object/query`, the export route, the RPC dispatcher, the record-page `related[].sort`) and the stdio MCP `query_records` refuse a sort on a field whose author declared `sortable: false`, which they used to answer sorted by the column; a stored list view `sort` or `record:related_list` `sort` naming such a field is now refused when it is read. The widening half: `@objectstack/spec/api` exports `FIELD_UNSORTABLE_AUTHOR_DECLARED`, and `FieldSortabilitySchema.reason` accepts `'author-declared'` beside `'virtual-type'`.
  Metadata-protocol: narrowed
  Skills-docs: none — `skills/**` names no `sortable` field key, and `content/docs/**` already teaches `sortable: false` as "do not allow sorting by this field" and `INVALID_SORT` as "the field must exist and have `sortable: true`", which is what the platform now does. The prescription ships in the refusal text and the upgrade-guide entry.
  
  <!-- adr-0087: registered field-sortable-false-sort-refused -->
  
  **BREAKING** accept-set narrowing at the Data API list door (`@objectstack/metadata-protocol`) and the stdio MCP `query_records` (`@objectstack/mcp`): a sort on a field marked `sortable: false` is refused.
  
  - **Before.** An author who marked a field `sortable: false` (a long text, an unindexed column on a large table) got nothing for it. The sortability projection served on `GET /api/v1/meta/object/NAME` reported the field `{ sortable: true }`, so the list header and the Sort picker offered it, `GET /api/v1/data/NAME?sort=FIELD` answered 200 sorted by it, and so did the stdio MCP `query_records` with that `orderBy`.
  - **Now.** The projection reports `{ sortable: false, reason: 'author-declared' }` for that field, so the grid header and the Sort picker, which read the projection, stop offering it. The Data API judges the sort by the same projection and refuses it with `400 INVALID_SORT` before any read, the answer a sort on a `formula` field already gets; the stdio MCP `query_records` refuses it the same way before the engine runs. Only the literal `false` counts: a field with no `sortable` key, or with `sortable: true`, sorts as before. A `formula` field also marked `sortable: false` keeps its `reason: 'virtual-type'` answer.
  - **Stored sorts.** A list view whose `sort` names such a field, or a page `record:related_list` block whose `sort` does, used to load sorted and is now refused when it is read. Lint does not yet judge these at authoring. The upgrade-guide entry `field-sortable-false-sort-refused` lists them.
  - **Not changed.** In-process callers that reach `ObjectQL.find` directly (hooks, flows) keep sorting by the stored column: the engine door judges only whether a column is stored, and `sortable: false` governs what the platform offers callers, not what its storage can do.
  
  **The remedy.** Drop the sort on that field or sort by another one, in requests and in stored view and related-list sorts. An author who wants the field sortable removes `sortable: false` from it.
- 4c2cd29: **Shipped in 18.3.0**, whose CHANGELOG missed this entry; listed here one release late.
  
  fix(lint)!: publish refuses a validation rule (or another fail-closed predicate) that orders a text or boolean field against a number, instead of warning that it "evaluates to null" and then refusing every write (#29904)
  
  Clause-②: no (narrowing) — the author-time gate (`os build`, `os validate`, the object save door and the package publish) refuses a `type-mismatch` it used to pass with a warning, at the predicate sites that fail closed. Nothing is widened.
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered validation-type-mismatch-refused -->
  
  **BREAKING** accept-set narrowing at the author-time expression gate, served by `os build`, `os validate`, the object save door and `POST /api/v1/packages/:id/publish-drafts`.
  
  - **Before.** `record.name > 5` on a text field, written as a validation rule's `condition`, published with one `expression-invalid` advisory at `severity: warning` saying the expression "silently evaluates to null". A validation rule fails closed, so from then on every create and update whose `name` was not numeric text was refused: `400 VALIDATION_FAILED` "Validation rule 'name_gt' could not be evaluated (runtime: no such overload: dyn<string> > int) — write rejected".
  - **Now.** The same rule is refused at publish as `expression-invalid` at `severity: error`, at the rule's `condition` path, with a message that says the write would be refused and how to compare like with like. This is the severity the nullable-comparison verdict (`record.qty > 1000` on a nullable number) already had at the same slot.
  - **Which sites.** Those whose runtime refuses the write (or aborts the operation) when the expression faults: a validation rule's `condition` and `when`, nested `then` / `otherwise` rules included; a field's `requiredWhen` and `readonlyWhen`; an option's `visibleWhen` (a write that picks the option); a hook's `condition`. The `validate_expression` MCP tool answers the same for `site: 'validation'`.
  - **Unchanged.** A formula field's `expression` keeps the warning: there the fault reads null, which is what the warning says. So do flow conditions (the run fails, the write that fired it lands), a field's display `visibleWhen` / `settledWhen`, field group and action predicates, and `conditionalFormatting`. Sharing-rule conditions compile to a query filter and are not judged by this verdict.
  - **`@objectstack/spec`.** The upgrade guide entry `validation-type-mismatch-refused` (a semantic migration: no automatic rewrite, because whether the author meant the length, a number stored as text or another field is a judgement about the rule).
  - **`@objectstack/formula`.** `ExprSchemaHint` gains `faultOutcome?: 'fail-closed'`, which the caller sets for a fail-closed site; the `type-mismatch` refusal's `params` carry `outcome: 'fail-closed'` when it is graded an error there.
  
  **FROM → TO.** `condition: 'record.name > 5'` on a text field → `size(record.name) > 5` for its length, `record.score > 5` on a number field for a value, or `double(record.name) > 5` only when every value is numeric text (it faults, and refuses the write, on any other). A boolean: `record.active > 0` → `record.active == true`.
- 9037b13: fix(lint)!: a text-vs-number comparison in a record-triggered flow condition is refused with what really happens (the run fails, the write lands), and in an advisory validation rule the refusal no longer says the write is refused (#29926)
  
  Clause-②: no (narrowing) — the author-time gate (`os build`, `os validate`, the package publish and the flow publish door) refuses a `type-mismatch` in a record-triggered flow's start or edge condition that it used to pass with a warning; and the fail-closed arm of the verdict is served under its own code `type-mismatch-fail-closed` instead of `type-mismatch` with `params.outcome`. Added beside them: the codes `type-mismatch-run-fails` and `type-mismatch-fail-open`, and the exported type `ExprFaultOutcome`.
  Metadata-protocol: narrowed
  Skills-docs: updated here — `content/docs/data-modeling/formulas.mdx` (the type-soundness row names each outcome) and the MCP skill text in `packages/mcp/src/skill-md.ts` (`flow_condition` now errors too); `skills/**` teaches no text-vs-number comparison in a flow condition or an advisory rule, so no skill or eval moves.
  
  <!-- adr-0087: registered flow-condition-type-mismatch-refused -->
  
  **BREAKING** accept-set narrowing at the author-time expression gate, served by `os build`, `os validate` and `POST /api/v1/packages/:id/publish-drafts`.
  
  - **Record-triggered flow conditions — before.** `name > 5` on a text field, as the start node's `condition` or an edge `condition` of a flow whose start `triggerType` is `record-*`, published with an `expression-invalid` warning saying the expression "silently evaluates to null". It does not: the engine's `evaluateCondition` throws on the fault, so the run fails at that condition, and the record-change trigger isolates the write that fired it, so the write lands and the flow's work is not done.
  - **Now.** The same condition is refused as `expression-invalid` at `severity: error`, code `type-mismatch-run-fails`, with a message saying the run fails at the condition and the triggering write still lands. This is the severity and outcome the nullable-comparison verdict already has on those conditions (#29026). A flow that is not record-triggered, and a node `condition` other than the start node's (inert), keep the warning. The `validate_expression` MCP tool answers the same for `site: 'flow_condition'`.
  - **Advisory validation rules** (`severity: 'warning'` / `'info'`). Still refused at publish, as the nullable twin refuses them, but under `type-mismatch-fail-open` with a message that says what happens: the rule is skipped, the write proceeds, and the rule never gives its advisory. The nullable twin's message on the same rule now says the same instead of "the write is rejected fail-closed". A `severity: 'error'` rule keeps both refusals and their wording.
  - **Refusal codes (`@objectstack/formula`).** A code names one message template, so each outcome has its own: `type-mismatch` (warning, reads null), `type-mismatch-fail-closed`, `type-mismatch-run-fails`, `type-mismatch-fail-open` (all errors). `ExprSchemaHint.faultOutcome` takes `'fail-closed' | 'run-fails' | 'fail-open'` (exported as `ExprFaultOutcome`); the `outcome` param on `type-mismatch` is gone.
  - **`@objectstack/spec`.** Upgrade guide entry `flow-condition-type-mismatch-refused` (semantic: no mechanical rewrite). The `validation-type-mismatch-refused` entry's acceptance criteria now say a create answers 201, the data door's status.
  
  **FROM → TO.** Flow condition `name > 5` on a text field → `size(name) > 5` for its length, `score > 5` on a number field for a value, or `double(name) > 5` only when every value is numeric text. A boolean: `active > 0` → `active == true`. A consumer keyed to the code: `type-mismatch` with `params.outcome === 'fail-closed'` → `type-mismatch-fail-closed`.
  
  **The renamed code shipped in 18.3.0.** `@objectstack/formula@18.3.0` and `@objectstack/mcp@18.3.0` already serve #29904's fail-closed refusal as `type-mismatch` with `params.outcome: 'fail-closed'` (the `outcome` param is in the 18.3.0 `ExpressionRefusalParams` type), although 18.3.0's changelog has no line for it: its changeset (`29904-type-mismatch-fail-closed.md`) was not consumed by that release. This release renames that arm `type-mismatch-fail-closed` and removes the `outcome` param, so a consumer keyed to 18.3.0's `type-mismatch` + `outcome` moves to the new code (FROM → TO above). The same changeset also says flow conditions keep the warning; a record-triggered flow's start and edge conditions are now refused, as above.
- e8afd1e: fix(lint)!: every flow condition's text-vs-number comparison gets a verdict that says what the run does — a record-triggered flow's `record.<field>` read and `decision` branch are refused like its bare name, a time-relative sweep of the flow's object is refused like a record-triggered flow, a bare name a flow variable holds is no longer typed as the field, and any other flow's warning says the run fails instead of "evaluates to null" (#29959)
  
  Clause-②: yes (narrowing) — the author-time gate (`os build`, `os validate`, the package publish and the flow publish door) refuses, on a record-triggered flow, a `type-mismatch` in a `decision` branch and in a `record.<field>` / `previous.<field>` read of a start or edge condition, which it passed with no verdict before; refuses the same on a time-relative flow sweeping the object its conditions are typed against, where 18.3.0 served a warning; and a flow condition's `type-mismatch` warning is served under its own code `type-mismatch-run-may-fail` instead of `type-mismatch`. Added beside them (the widening half): the optional `severity` and `triggerKind` inputs of the `validate_expression` MCP tool, the code `type-mismatch-run-may-fail` in `@objectstack/formula`'s `ExpressionRefusalCode`, the optional `flowVariables` key of `@objectstack/formula`'s `ExprSchemaHint`, and a bare flow-condition name that a declared flow variable or node id holds is no longer typed as the field it shadows (no verdict where 18.3.0 served a `type-mismatch` warning).
  Metadata-protocol: narrowed
  Skills-docs: updated here — `content/docs/data-modeling/formulas.mdx` (the type-soundness row names the decision branch, the `record.<field>` read and the warning on other flows) and the MCP skill text in `packages/mcp/src/skill-md.ts` (the two new `validate_expression` inputs); `skills/**` teaches no text-vs-number comparison in a flow condition (grep for `type mismatch`, `evaluates to null`, `validate_expression` and the decision examples), so no skill or eval moves.
  
  <!-- adr-0087: registered flow-record-read-and-decision-type-mismatch-refused -->
  
  **BREAKING** accept-set narrowing at the author-time expression gate, served by `os build`, `os validate` and `POST /api/v1/packages/:id/publish-drafts`.
  
  - **Record-triggered flows — before.** The start and edge conditions refused `name > 5` on a text field (`type-mismatch-run-fails`), but `record.name > 5` in the same slot, and `name > 5` in a `decision` node's `config.conditions[].expression`, published with no verdict at all. Both fail the run the same way: the engine's `evaluateCondition` throws on the fault, the run binds the trigger record both as `record` and flattened to bare names, and a decision branch is evaluated over the same variables as an edge.
  - **Now.** Both are refused as `expression-invalid` at `severity: error`, code `type-mismatch-run-fails`, with the message the bare name already gets: the run fails at the condition and the triggering write still lands. `previous.<field>` is judged the same way. The date verdicts stay on the bare name only, as before.
  - **Time-relative flows.** A sweep launches each run with the swept row as its record, so on a flow whose `timeRelative.object` is the start node's `objectName` (or is omitted) the start, edge and `decision` conditions get the record-triggered verdict above, bare name included: `type-mismatch-run-fails`, where 18.3.0 served a `type-mismatch` warning. A sweep of another object keeps the warning below.
  - **Any other flow** (no `triggerType`, a `schedule` flow, an `api` flow) and an inert node `condition` keep a warning. Its text said the expression "silently evaluates to null", which is false on every flow: a condition that faults fails the run. It is now `type-mismatch-run-may-fail`, worded for the failed run, and a warning because such a flow is handed whatever its entrance carries (an API request body, an action's partial record, a parent flow's record, or nothing), so the field's type is not proven to be what the name holds. A `record.<field>` read and a `decision` branch there get the same warning. The flow registration log line reads the same text.
  - **A bare name a flow variable holds.** The run seeds a flow's declared variables (and each node's outputs, under its id) before it flattens the record, and the flattening skips a name already bound. So in a flow that declares `variables: [{ name: 'title', type: 'number' }]` over a text field `title`, a bare `title > 5` reads the number and runs; it was refused as `type-mismatch-run-fails` on the head that added that error, and warned on 18.3.0. It now gets no type verdict (the `flow-variable-shadows-field` warning still names the shadowing). `record.title > 5` reads the field and stays refused.
  - **`validate_expression` (MCP).** Two optional inputs, so the tool answers what the gate will: `severity` (`error` | `warning` | `info`, site `validation`; default `error`) gives an advisory rule the gate's `type-mismatch-fail-open` instead of the fail-closed verdict, and `triggerKind` (`record_change` | `time_relative` | `schedule` | `api` | `none`, site `flow_condition`; default `record_change`) gives a `schedule`, `api` or `none` flow the gate's warning instead of the run-fails error (`time_relative` answers run-fails, its record being a row of `objectName`). Either input on a site it does not describe is refused as a tool error. A call that passes neither answers as before.
  - **`@objectstack/spec`.** Upgrade guide entry `flow-record-read-and-decision-type-mismatch-refused` (semantic: no mechanical rewrite).
  
  **FROM → TO.** In a record-triggered flow, or a time-relative flow sweeping its own object: `record.name > 5` (or a decision branch `name > 5`) on a text field → `size(record.name) > 5` for its length, `record.score > 5` on a number field for a value, or `double(record.name) > 5` only when every value is numeric text. A boolean: `record.active > 0` → `record.active == true`. A consumer keyed to the code of a flow condition's warning: `type-mismatch` → `type-mismatch-run-may-fail` (`@objectstack/formula@18.3.0` and `@objectstack/mcp@18.3.0` serve `type-mismatch` there; the record-scoped `type-mismatch`, on a formula field or a display predicate, is unchanged).
- cfb602c: fix(lint)!: a time-relative flow whose start node names no `objectName` has its conditions typed against the object it sweeps (`timeRelative.object`), so a text-vs-number comparison, a read of a field the swept object does not declare and date arithmetic there are refused like on a sweep of the start node's object; a sweep of another object is told why it only warns; and `validate_expression` takes the swept object (#30026)
  
  Clause-②: yes (narrowing) — the author-time gate (`os build`, `os validate`, the package publish and the flow publish door) refuses, in the start, edge and `decision` conditions of a time-relative flow whose start node names no `objectName`, a `type-mismatch` (`type-mismatch-run-fails`), a `record.FIELD` read of a field the swept object does not declare (`unknown field`), and date arithmetic (`date-arithmetic-run-fails` / `date-text-arithmetic-run-fails`), which it passed with no verdict at all before. Added beside it (the widening half): the optional `sweepObject` input of the `validate_expression` MCP tool.
  Metadata-protocol: narrowed
  Skills-docs: updated here — the MCP skill text in `packages/mcp/src/skill-md.ts` (the new `sweepObject` input); `skills/**` teaches no time-relative flow condition with a text-vs-number comparison, so no skill or eval moves.
  
  <!-- adr-0087: not-required (already-registered flow-record-read-and-decision-type-mismatch-refused) the entry already prescribes this exact rewrite for a time-relative flow's conditions: the same refusal code, the same replacement and the same reason (each run's record is a row of the swept object); this change extends it to a sweep whose start names no objectName; the unknown-field and date-arithmetic arms are the verdicts every flow with a typed object already gets, served here for the same reason and with the rewrite in their own message, and the entry's surface text is widened to this shape in the spec lane -->
  
  **BREAKING** accept-set narrowing at the author-time expression gate, served by `os build`, `os validate` and `POST /api/v1/packages/:id/publish-drafts`.
  
  - **Before.** A time-relative flow was typed only against its start node's `objectName`. A start that named none, with the swept object in `timeRelative.object` (the key the descriptor requires), got no type verdict on its conditions at all: `title > 5` on a text field published clean, and every run the sweep launched failed at that condition.
  - **Now.** The conditions of such a flow are typed against `timeRelative.object`: each run's record is a row of that object, so its start, edge and `decision` conditions get every verdict a sweep of the start node's object already gets. Three of them are new refusals there: a text-vs-number comparison (`type-mismatch-run-fails`), a `record.FIELD` read of a field the swept object does not declare (`unknown field FIELD on OBJECT`; the run fails on the missing key), and arithmetic on a date field (`date-arithmetic-run-fails`, or `date-text-arithmetic-run-fails` against text). The shadowing and near-miss warnings and the root check are judged against the same object.
  - **A sweep of another object** (the start node's `objectName` is not `timeRelative.object`) keeps the `type-mismatch-run-may-fail` warning, and the flow now gets one more warning, at its start node's `config.objectName`, saying why: the conditions are checked against that object's fields while each run's record is a row of the swept one. It is served only on a flow that got a warning it explains.
  - **`validate_expression` (MCP).** New optional input `sweepObject` (site `flow_condition` with `triggerKind: 'time_relative'` only; a tool error anywhere else): the flow's `timeRelative.object`. When it is another object than `objectName`, a type mismatch is the gate's warning instead of the run-fails error. A call that does not pass it answers as before.
  - **Correction to the 18.x changeset of the flow-condition type check.** It described a time-relative flow whose `timeRelative.object` "is omitted" as sweeping the start node's object. That shape never binds: `TimeRelativeTriggerSchema` requires `object`, and the gate refuses its absence (`flow-time-relative-descriptor-invalid`). Such a flow now gets the warning, not the run-fails verdict, on its conditions, since no run of it binds a row.
  
  **FROM → TO.** In a time-relative flow whose start names no `objectName`, sweeping `crm_opportunity` with a text field `title` and a date field `close_date`: `title > 5` (or `record.title > 5`, or a decision branch `title * 2 > 10`) → `size(title) > 5` for its length, a number field for a value, or `double(title) > 5` only when every value is numeric text. `record.nope > 1`, where `crm_opportunity` declares no `nope` → the field's declared name, or the object that declares it as `timeRelative.object`. `close_date + 1 > …` → `addDays(close_date, 1) > …` to shift a date (`addMonths(d, n)` and `daysFromNow(n)` likewise), or `daysBetween(a, b)` for a span in whole days. A flow whose start names one object and sweeps another: set the start node's `objectName` to the swept object, or remove it.
- b4f6971: fix(mcp)!: `registerSkillPrompts` offers a skill as a prompt only when the server it is installed on serves every tool the skill binds
  
  Clause-②: no (narrowing)
  Metadata-protocol: semantic
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped: `SkillSchema.tools` keeps its shape. Its meaning on the MCP prompt surface changes (it now decides whether a skill's instructions are offered on a connection), but nothing at rest records which prompts a connection was offered, so there is nothing for a migration to rewrite. -->
  
  A skill's `instructions` teach the model to call the tools the skill binds (`SkillSchema.tools`). `prompts/list` listed every skill that carries instructions, whatever the connection could call: on `MCPServerRuntime`'s Streamable HTTP door a `data:read` token was offered `metadata_authoring` and other authoring skills whose tools its own `tools/list` never lists, so the client's model was handed playbooks it could not run.
  
  Now the exported `registerSkillPrompts(server, bridge)` offers a skill on `prompts/list` and `prompts/get` only when the server it is installed on lists every tool in the skill's binding, read from that server's own tool registry when the prompt request is answered:
  
  - A plain name is served when the server lists a tool of that name. A trailing wildcard (`describe_*`) is served when any listed tool matches it.
  - An `action_<name>` entry (and `action_*`) is also served when `run_action` is listed: the native MCP families serve AI-exposed actions through `list_actions` / `run_action`, never as `action_<name>` tools.
  - A skill that binds no tool is offered as before.
  - `prompts/get` answers a withheld skill exactly as it answers a name no skill derives (`-32602`, `Prompt "NAME" not found`).
  
  **BREAKING** narrowing of the prompt surface `registerSkillPrompts` installs (`@objectstack/mcp`). It applies to every server it is installed on: `MCPServerRuntime`'s HTTP door, and any host that drives its own `McpServer` and calls `registerSkillPrompts` (stdio included, as in the package README), each narrowed by that server's own tool registry. A connection whose server does not list a skill's bound tools no longer lists or gets that skill; a skill binding a tool no MCP family serves (for example a `stack.tools` name nothing registers) is offered on no connection unless a host registers that tool. `MCPServerRuntime.bridgePrompts`, which projects skills onto the long-lived server without `registerSkillPrompts`, is unchanged. The `SkillSchema.tools` prose that still calls the binding inert in the open framework is corrected by follow-up #32885.
  
  **The remedy.** Connect with a grant that registers the skill's tools, register the tools on your own server before it answers prompt requests, or bind the skill only to tools its intended connections serve. A host that filtered prompts in a proxy of its own can drop that proxy.

### Patch Changes

- 06cccd3: fix: the inbox's own notification list no longer shows the raw topic, and an MCP argument refusal ends at the fix
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@objectstack/service-messaging`.** The `mine` list view of `sys_inbox_message` (a person's own notifications) showed a Topic column reading the producer's machine id, such as `notify` for a flow's notify node or `collab.mention` for a mention. Nothing labels those ids, so the column is gone from that view: it now shows the title, the severity and the time. The `topic` field itself is unchanged and still searchable, so a filter or another view can use it.
  - **`@objectstack/mcp`.** When a tool call carries an argument the tool does not declare, the refusal names the argument and the spelling to send, and now stops there. It no longer ends with the sentence "This argument used to be dropped silently and the call still succeeded, …", which explained the history of the check to internal developers and gave the caller nothing to act on. Every tool still refuses an undeclared argument exactly as before; only the closing sentence is gone.
- 67d5d53: fix(formula,lint,mcp): a fail-closed date verdict says the write is refused, and a time-relative sweep's run-fails verdict names no firing write
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@objectstack/formula`: three codes join `ExpressionRefusalCode`** (`EXPRESSION_REFUSAL_CODES`), with the params of the code they split from:
    - `date-arithmetic-fail-closed` and `date-text-arithmetic-fail-closed`. On a site that fails closed (`faultOutcome: 'fail-closed'`: an `error` validation rule, a field `requiredWhen` / `readonlyWhen`, an option `visibleWhen`, a hook `condition`), date arithmetic used to be told "this faults at runtime, so the field silently evaluates to null". There the fault refuses the write instead, and the verdict now says so. A formula field and an advisory (`warning` / `info`) validation rule keep `date-arithmetic` / `date-text-arithmetic` and their sentence. A consumer keyed to the old codes on a fail-closed site re-keys to the new ones.
    - `type-mismatch-sweep-run-fails`. A time-relative sweep of the typed object is graded `run-fails` like a record-triggered flow, but no write fires its run: the sweep starts one run per row it finds. Its condition's text-vs-number verdict used to say "the write that fired it still lands". Served where the new optional `ExprSchemaHint.timeRelativeSweep` is set beside `faultOutcome: 'run-fails'`, it now says the run for that row fails and nothing else happens. A record-triggered flow keeps `type-mismatch-run-fails` and its sentence.
  - The grade is unchanged at every site. What is refused, warned or passed is unchanged.
  - **`@objectstack/lint`**: the flow walk passes `timeRelativeSweep` on a `time_relative` flow. The nullable-comparison verdict, which also says "still lands", runs on record-triggered flows only, so it is unchanged.
  - **`@objectstack/mcp`**: `validate_expression` with `site: 'flow_condition'` and `triggerKind: 'time_relative'` passes the same key, so its answer stays the gate's.
- 6c4c43a: fix(service-automation,mcp): a time-relative flow's conditions are typed against the object its sweep scans, at registration and in the `validate_expression` advice
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@objectstack/service-automation`**: the registration pass's advisory schema check (the logged `unknown field` / typo / type-mismatch warnings) typed a time-relative flow's conditions against the start node's `config.objectName`, while the run binds a row of `config.timeRelative.object`. A flow stored with a start naming another object kept a warning on a field that is right for the scanned object and none on a field that fails at run time; a start naming no `objectName` got no schema check at all. The pass now reads the object off the flow's trigger binding, the same answer the run uses: `timeRelative.object` when it is a string, `config.objectName` only otherwise. Every other flow is typed as before. The warnings stay logged, never thrown.
  - **`@objectstack/mcp`**: `validate_expression`'s description, its `sweepObject` input text and the SKILL.md line no longer advise passing a `sweepObject` other than `objectName` as a supported shape. They say to pass the scanned object as `objectName`, and that a start whose `objectName` names another object is refused at publish (`flow-time-relative-object-mismatch`). The tool's inputs and verdicts are unchanged.
- 7569fb5: fix(platform-objects)!: the platform-admin actions declare their gate, so MCP `list_actions` no longer lists them to a caller who cannot run them, and both action doors refuse that caller themselves
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) nothing an author wrote is retired or renamed: the change adds `requiredPermissions` to fifteen first-party action declarations, so stored metadata needs no rewrite, and the one thing an upgrader may act on (a legacy role-only admin needing the admin_full_access set or OS_PLATFORM_OWNER_EMAIL) is a grant, not a metadata edit -->
  
  **BREAKING.** The 15 first-party actions whose door runs the platform-admin gate (on `sys_user`: `ban_user`, `unban_user`, `unlock_user`, `create_user`, `set_user_password`, `impersonate_user`, `set_user_manager`, `list_platform_admins`; on `sys_member`: `add_member`; on `sys_oauth_application`: `disable_oauth_application`, `enable_oauth_application`; on `sys_sso_provider`: `register_sso_provider`, `register_saml_provider`, `request_domain_verification`, `verify_domain`) now declare `requiredPermissions`: `['manage_users']` for the account and membership doors, `['manage_platform_settings']` for the OAuth application and SSO doors. It is the existing ADR-0066 D4 key, read by one runtime check for MCP `list_actions`, MCP `run_action` and `POST /api/v1/actions/:object/:action`. A platform administrator holds both capabilities on either way of becoming one (the `admin_full_access` grant or `OS_PLATFORM_OWNER_EMAIL`), so nothing changes for them.
  
  What changes, before and now:
  
  - **MCP `list_actions`.** Before: every caller was listed all of these actions (a plain member saw `ban_user` and `set_user_manager`). Now: a caller without the capability is not listed them.
  - **The refusal at `POST /actions/:object/:action` and MCP `run_action`.** Before: the door forwarded the call and the target answered 403 `PERMISSION_DENIED` "Admin role required". Now: nothing reaches the target. `POST /actions/...` answers 403 itself, with the capability sentence (`Action 'ban_user' on 'sys_user' requires capability [manage_users] — caller is missing [manage_users]`), and MCP `run_action` answers the same sentence as `PERMISSION_DENIED` with status 403, whether it is called by `actionName` alone or with `objectName`.
  - **A caller whose only admin standing is the legacy better-auth `role === 'admin'` scalar** (no `admin_full_access` grant, not in `OS_PLATFORM_OWNER_EMAIL`). Before: the action doors forwarded the call and the target admitted it. Now: the action doors refuse it 403, because that caller holds no `manage_users` / `manage_platform_settings`. The target endpoints themselves (`/api/v1/auth/admin/*`) are unchanged and still admit it; give the account the `admin_full_access` permission set, or list its email in `OS_PLATFORM_OWNER_EMAIL`, to keep it on the action doors.
  
  **MCP `run_action` refusal codes (`@objectstack/runtime`, `@objectstack/mcp`).** The capability gate's refusal at MCP `run_action` used to be a plain message; it now carries `code: 'PERMISSION_DENIED'` and `status: 403`, the REST door's answer, for every action with `requiredPermissions`. With `objectName` on a `sys_*` object, the MCP tools admit an action only where `list_actions` lists it, and answered every action missing from the listing with the system-object sentence (`… is not exposed via MCP …`). An action that IS exposed but whose gate refuses the caller now gets the gate's refusal there too, through a new optional `McpActionBridge.capabilityRefusal(name, objectName)` the runtime bridge implements; an action not exposed to AI keeps the system-object sentence, and a bridge without the member behaves as before.
  
  What does not change: the target endpoints judge the platform-admin standing as before, the console shows and hides these buttons from their `visible` standing as before, and an action on another object is unaffected.
- c77dd17: feat(mcp)!: the MCP `delete_record` tool refuses a call without `confirm: true`, with `run_action`'s confirmation refusal
  
  Clause-②: yes (narrowing) — the MCP `delete_record` tool refuses every call that does not carry `confirm: true`, where it deleted the record. The confirmation contract in `@objectstack/spec/contracts` (`AIActionConfirmation`, `ActionConfirmationRequiredDetails`) gains its second door in its docblock, and the error-code ledger lists `ACTION_CONFIRMATION_REQUIRED` under `@objectstack/mcp` as a second emitter; no shape changes.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and nothing at rest records a tool call: what moves is the answer an MCP client gets for a delete_record call that does not carry the confirmation member. The fix is in the calling client, which adds one member to the call; there is nothing for a metadata migration to rewrite. -->
  
  **BREAKING** accept-set narrowing at the MCP `delete_record` tool (`@objectstack/mcp`), over both transports (Streamable HTTP `/api/v1/mcp` and stdio): every MCP client that deletes is refused until it sends the confirmation member.
  
  - **Before.** `delete_record({ objectName, recordId })` deleted the record. A delete is hard and permanent, and the tool's only safety signal was `annotations.destructiveHint`, a hint a client may ignore. A call carrying `confirm` was refused as an unknown key.
  - **Now.** A call without `confirm`, or with `confirm: false`, is refused before the data bridge is reached, and nothing is read or deleted. A non-boolean `confirm` (the string `"true"`, `1`) is refused before that by the tool's closed input schema, with no code and no `details`, exactly as on `run_action`. The answer to an absent or `false` member is the refusal `run_action` gives an action whose author declared `ai.requiresConfirmation: true`: an `isError` result whose text is `{ "error": { "code": "ACTION_CONFIRMATION_REQUIRED", "message", "status": 428, "details": { "actionName": "delete_record", "objectName", "confirmationMember": "confirm" } } }`. `delete_record({ objectName, recordId, confirm: true })` deletes as before, under the same exposure, credential and permission checks. The tool schema advertises `confirm` as an optional boolean, and the tool description tells the agent to ask the human first, then retry.
  - **Who moves.** An MCP client or agent that calls `delete_record`. A client that already handles `run_action`'s `ACTION_CONFIRMATION_REQUIRED` (read `details.confirmationMember`, ask the human, resend the same call with that member set to `true`) needs no change.
  
  **The remedy.** Ask the human in the loop, then send the same `delete_record` call with `confirm: true` added beside `objectName` and `recordId`. The flag asserts an approval; it does not obtain one, and the gate makes forgetting loud without proving a human.
  
  **The bounds, as decided.**
  
  - REST `DELETE /api/v1/data/:object/:id` (the human path) is outside the gate and unchanged.
  - `update_record` is not gated.
  - No object is exempt: every object a caller may delete through `delete_record` takes the gate.
  - Any future bulk-delete tool takes the same gate.
  
  The member, the code, the status and the `details` shape are the contract `run_action` already serves (`AI_ACTION_CONFIRMATION_MEMBER` and `ActionConfirmationRequiredDetails` in `@objectstack/spec/contracts`), so an agent learns one retry for both tools. The MCP server's own skill (`GET /api/v1/mcp/skill`) teaches the member on `delete_record`.
- 5cb7d7e: feat(mcp): `delete_records` deletes many records of one object in one confirmed call, by a filter or an id list (#30891)
  
  Clause-②: yes (widening) — the MCP surface (HTTP `/api/v1/mcp` and the stdio server) registers one more tool, `delete_records`, offered to an OAuth token that carries both `data:read` and `data:write`; no existing tool, input or answer changes.
  Metadata-protocol: none
  
  An agent that had to clear a set of records called `delete_record` once per row, and confirmed each one. `delete_records` takes the selection as `where` (a filter, `{}` for every record) or `recordIds` (an id list), never both.
  
  - **The preview is the refusal.** A call without `confirm: true` deletes nothing. It answers `delete_record`'s refusal (`428` `ACTION_CONFIRMATION_REQUIRED`, the same `details` keys, `details.actionName` naming `delete_records`) with a `preview` member beside `error`: how many records the selection matches for this caller (`matched`), how many a confirmed call attempts (`wouldAttempt`), up to ten sample ids and, for an id list, the ids that name no readable record (`notFound`). The agent shows that to its human and retries with `confirm: true` once they approve.
  - **A confirmed call deletes each record as `delete_record` does**, through the same bridge member, under the caller's permissions, row-level security and the object's delete rules (`beforeDelete` hooks, restricted relations). No caller bypasses a package's locking rule, an administrator included. Records a rule refuses stay, and the answer groups them by code, status and reason, with their ids: `{ matched, attempted, deleted, refused, refusals: [{ code, status, reason, count, recordIds }], remaining, cap }`. A refusal's `details` stays off the wire, as on every other tool.
  - **A fault is not a refusal.** A rule's refusal and a fault are told apart the way the REST `/data` door tells them apart (its own classifier): a 4xx verdict (a coded rule refusal, a sandboxed hook body's `400 HOOK_ABORTED`) is grouped and the call goes on; a 5xx verdict (a code hook's bare `throw new Error`, a lost connection, a driver error, a driver's own string code) stops the call at that record. The tool error names the fault and the record, and carries the call's `progress` (`deleted`, `stoppedAt`, `notAttempted`): the records deleted before it stay deleted.
  - **At most 200 records per call**, the bound REST `POST /data/:object/deleteMany` applies by default (`batch.maxBatchSize`). A filter is read in id order at the cap, and the count says whether more match; when more than 200 match, the answer says how many remain and the next call with the same selection continues. When the deployment has no aggregate support, the answer says `matchedMoreThan: 200` instead of guessing a count. On a deployment whose read page size or row budget (`OS_DATA_MAX_PAGE_SIZE`, `OS_DATA_QUERY_ROW_BUDGET`) is under 200, one call runs at that size, since the data door refuses a larger read, and the answer's `cap` names it; a longer id list is refused before anything is read.
  - **Scopes.** Over OAuth the tool needs both `data:read` and `data:write`: its preview reads the selection's ids and count, a read a `data:write`-only token is not granted.
  
  What a preview cannot say: which records a delete rule will refuse. The engine has no delete dry run, so the rules are judged when the confirmed call runs, and the preview says so.
  
  `@object-ui/console`: the Integrations page's "Download skill" SKILL.md is a byte-for-byte mirror of the server's (#31015's drift pin), so it carries the same `delete_records` bullet.
  
  `@objectstack/spec` changes only doc comments: `AIActionConfirmation` names `delete_records` as the third door of the confirmation member, and the error-code ledger's `ACTION_CONFIRMATION_REQUIRED` rows name both delete tools.
- 704efef: feat(mcp): an agent can read a record's files and attach a file to a record — `read_file` and `create_upload_link` over `/api/v1/mcp`, and the single-use upload link they hand out (#30892)
  
  Clause-②: yes (widening) — two MCP tools join the HTTP surface where the storage service is installed (`read_file` under `data:read`, `create_upload_link` under `data:write`), and two signed-in routes join the storage family: `GET` and `PUT /api/v1/storage/upload-links/:token`. Nothing that answered before answers differently.
  Metadata-protocol: none
  
  - **`read_file`** takes `objectName`, `recordId` and a file field (with `fileId` when the field holds several files) or an `attachmentId`. With neither, it lists the record's files. It answers the file's facts (id, name, type, size, the read cap that applies), a short-lived download link, and the content: a PDF's or Word document's text (extracted on the server, capped in pages and characters), an image as an MCP image block, a text file as text. A file over the cap (10 MiB) answers its facts and the download link, without content. Access follows the record: a record the caller cannot read answers `404 RECORD_NOT_FOUND`, as `get_record` does, and a file the download door would refuse answers that door's `403`.
  - **`create_upload_link`** takes a record the caller may edit plus a file field or `attachments: true`. It answers a link that accepts exactly one upload for ten minutes, bound to that record and that field (or the record's attachments), and usable only by the same user, signed in: a request without a session answers `401 AUTH_REQUIRED`, like every other storage door. The upload lands as the caller would land it: the file field is written through the record's own update door, so the field's `accept` and `maxSize`, the record's edit access and the upload size limit (`storage.max_upload_mb`, `413` before the link is spent) all apply. It writes the same `sys_file` row, size recorded, and the same `storage.upload` as any other upload, so whatever a host counts toward quota counts it. A used, expired or unknown link, or one made for another user, answers the same `404`.
  - **`@objectstack/mcp`** loads `unpdf` (pinned 1.9.1) by dynamic import on the first PDF read, with pdf.js eval off; a Word document is read with `node:zlib` under a bounded inflate.
- 78eb352: feat: put Connect an AI Assistant where each person looks, and call it that
  
  Clause-②: no
  Metadata-protocol: none
  
  The Connect an Agent page is now Connect an AI Assistant (连接 AI 助手, AI アシスタントを接続, Conectar un asistente de IA): the page title, its header and both of its navigation entries, in every shipped language. "Agent" already names the agents an author builds in Studio, and this page connects the AI assistant a person uses, such as Claude, Doubao or Cursor.
  
  Where to find it:
  
  - **Every signed-in person**: the avatar menu has a Connect an AI Assistant item, under Profile. In the Account app the entry has a group of its own, AI Assistant, open by default, instead of sitting inside the collapsed Developer group.
  - **Platform administrators**: in Setup the entry is in the top group, Overview, under System Overview, instead of near the bottom of Integrations. Who sees it does not change: both groups need `manage_platform_settings`.
  
  All three doors appear only where the MCP server is enabled; with `OS_MCP_SERVER_ENABLED=false` the page, both menu entries and the avatar item are absent. The page address (`page/connect_agent`) and the nav item id (`nav_connect_agent`) are unchanged, so bookmarks and links keep working. The stdio start-up refusal and the API-key session refusal name the new page and paths.
- 2ce2646: feat(console): Connect an AI Assistant names the connected assistant and its last call; plain-words page subtitle
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@object-ui/app-shell`**: once the signed-in person has connected, the line under the example requests on Connect an AI Assistant names what is connected and when it last made a call, the most recent call first: an authorized assistant by its name, with its last call "in the hour from" the recorded hour, or an API key by its name, with its last call as a moment; "no call yet" when none is recorded, and a pointer to the list at the bottom when more than one is connected. With nothing connected (or when it cannot be read) the line stays the try-first hint. It reads the records the "What can act as you" list reads (`oauth.authorizedClients.list()` and the person's own `sys_api_key` rows; a revoked or expired key is not a connection) through one hook, `useConnectedAccess`, and follows a Revoke made on the page.
  - **`@object-ui/i18n`**: `connectAgent.capabilities.connected`, `connectedKey`, `lastCallHour`, `lastCallAt`, `noCallYet` and `moreConnected` added in all eleven packs.
  - **`@objectstack/mcp`**: the Connect an AI Assistant page header no longer speaks of MCP-capable clients or row-level security: "Work in this system from Claude, Doubao and other AI assistants. Each one acts as you: it sees and changes only what your own permissions allow."
  - **`@objectstack/platform-objects`**: `pages.connect_agent.subtitle` follows in en, es-ES, ja-JP, zh-CN and zh-Hant, with the source digests re-recorded.
- 1aa4dd1: fix(mcp): the record data tools answer a code-less throw as the `/api/v1/data` door does — an undeclared sandboxed hook abort is `HOOK_ABORTED` with the hook's own sentence
  
  Clause-②: yes
  Metadata-protocol: none
  
  `query_records`, `aggregate_records`, `get_record`, `create_record`, `update_record` and `delete_record` used to answer a thrown error that carried no `code` with its bare message. For a sandboxed hook body's `throw new Error('…')` that message is the sandbox's debug wrapper, `hook '<name>' threw: Error: …`, so an agent saw the hook's internal name and no code, while `/api/v1/data` answers the same abort `400 HOOK_ABORTED` with the body's sentence alone.
  
  These six tools now classify a code-less throw with the `/data` door's own classifier (`mapDataError`, `@objectstack/types`) and answer `{ "error": { "code", "message", "status" } }`:
  
  - an undeclared sandboxed hook abort: `HOOK_ABORTED`, status 400 (or the 4xx the body declared), the body's sentence;
  - a code hook's bare `throw new Error(…)`, a crash, a driver error: `INTERNAL_ERROR`, status 500, message `Internal server error`. The thrown message no longer reaches the agent; it is logged once on the server as a `[5xx]` line, as the HTTP doors log a fault;
  - a throw that declared a status and no code (for example the runtime's `503` when no data service is registered): that status, no code, and for a 5xx the message withheld.
  
  An agent that read the bare text of these errors reads `error.message` of the JSON envelope instead, and branches on `error.code`. A thrown error that carries a `code` is answered exactly as before. The other tools (`list_objects`, `describe_object`, `validate_expression`, `list_actions`, `delete_records`, `run_action`, `resume_run` and the file and datasource tools) are unchanged.
- b3bd75d: fix(mcp): a coded refusal from a sandboxed hook or action body answers the body's own sentence, not the sandbox wrapper that names the hook
  
  Clause-②: no
  Metadata-protocol: none
  
  A QuickJS hook or action body that throws with a declared `code` and `status` (for example `throw Object.assign(new Error('Locked.'), { code: 'RECORD_LOCKED', status: 409 })`) reached every MCP tool and the `objectstack://objects/{name}/records/{id}` resource with the sandbox's debug wrapper as its message, `hook '<name>' threw: Error: Locked.`, so an agent saw the hook's internal name. `/api/v1/data` answers the same throw with the body's sentence alone.
  
  The MCP tools and the record resource now read that sentence the way the `/data` door does (`sandboxBusinessMessage`, `@objectstack/types`): `{ "error": { "code": "RECORD_LOCKED", "message": "Locked.", "status": 409 } }`. The code and status are unchanged. A coded refusal that does not come from a sandbox keeps its own message byte for byte, and a sandboxed body that crashed keeps today's message.
  
  This supersedes one sentence of the `@objectstack/mcp` note for the record data tools' code-less throw ("A thrown error that carries a `code` is answered exactly as before"): a coded refusal from a sandboxed body now answers its inner sentence; its code and status are still answered as before.
- 131f855: fix(mcp): a sandboxed hook body that crashes while declaring a code is a fault on MCP, not a refusal at its declared status
  
  Clause-②: no
  Metadata-protocol: none
  
  A QuickJS hook body that crashed while declaring a code, for example `throw Object.assign(new TypeError('boom'), { code: 'RECORD_LOCKED', status: 409 })`, reached every MCP tool and the `objectstack://objects/{name}/records/{id}` resource as `{ code: 'RECORD_LOCKED', message: "hook '<name>' threw: TypeError: boom", status: 409 }`: the hook's internal name and the native error text, at a status that reads as a business refusal. `/api/v1/data`, `/meta` and `/actions` classify such a crash first and answer `500 INTERNAL_ERROR`.
  
  MCP now asks the doors' own crash predicate (`isSandboxCrash`, `@objectstack/types`) before it reads a thrown code, so a crash with a declared code is answered as the same crash with no code. The record data tools (`query_records`, `aggregate_records`, `get_record`, `create_record`, `update_record`, `delete_record`) answer `{ "error": { "code": "INTERNAL_ERROR", "message": "Internal server error", "status": 500 } }` and log the crash once on the server, as `/api/v1/data` does. The other tools, `delete_records` and the record resource answer what they answer today for a crash with no code. A sandboxed body's coded refusal (no crash) is unchanged.
- 95024e6: fix(mcp): the record resource answers a code-less throw as `/api/v1/data` does, so a sandboxed hook abort no longer shows the hook's name
  
  Clause-②: no
  Metadata-protocol: none
  
  `objectstack://objects/{name}/records/{id}` answered a thrown error that carried no `code` with `{ "error": <thrown message> }`. For a sandboxed hook body's `throw new Error('…')` that message is the runner's debug wrapper, `hook '<name>' threw: Error: …`, so a client saw the hook's internal name, and a fault's own text (a driver error, a crash) reached it verbatim. `GET /api/v1/data/{name}/{id}` answers the same throws `400 HOOK_ABORTED` with the body's sentence, or `500 INTERNAL_ERROR` `Internal server error`.
  
  The resource now answers a code-less throw with the `/data` door's answer, read the way the record data tools read it since the code-less fix for those tools (`mapDataError`, `@objectstack/types`), in the members the resource already uses: `{ "error", "code", "status" }`. A resource reader should expect `code` and `status` on a code-less throw too now. `status` is always set, and `code` is set whenever the door names one:
  
  - an undeclared sandboxed hook abort: `{ "error": "<the body's sentence>", "code": "HOOK_ABORTED", "status": 400 }`;
  - a bare `Error`, or a sandboxed body that crashed (with or without a declared code): `{ "error": "Internal server error", "code": "INTERNAL_ERROR", "status": 500 }`. The thrown text is logged once on the server as a `[5xx]` line instead of being sent.
  
  A coded refusal is answered as before.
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
- 8817483: fix(mcp): the metadata tools and `list_actions` answer a fault the way `/meta` does, never with the fault's raw text
  
  Clause-②: no
  Metadata-protocol: none
  
  When the bridge member behind `list_objects`, `describe_object`, `validate_expression` or `list_actions` faulted, the tool handed the agent the fault's raw text (`socket hang up`), or, for a driver's own string code, `{ "error": { "code": "SQLITE_BUSY", "message": "SQLITE_BUSY: database is locked" } }` as if a rule had refused. The `/meta` read doors answer the same throws `500 INTERNAL_ERROR` `Internal server error` and `500 DATABASE_ERROR` `Internal data error`, and log the fault.
  
  These four tools now ask the reader the `/meta` doors answer a fault with (`mapDataError` and `isServerFault`, `@objectstack/types`). A throw that reader answers with a 5xx renders as `{ "error": { "code", "message", "status" } }` with the same code, sentence and status, and the thrown text is logged once on the server (`logServerFault`) instead of reaching the agent. A declared 5xx keeps its code and status and has its prose withheld, as `/meta` withholds it: the object-schema reads' `FIELD_VISIBILITY_UNRESOLVED` / 503 now answers `Internal server error` as its message, which is what the `/meta` object read answers. A refusal (a 4xx) is unchanged: a declared refusal keeps its code, sentence and status, and a code-less one keeps its bare message.
- 45540d5: fix(mcp): the record data tools and the record resource answer a driver's own error code (`SQLITE_BUSY`) as `/api/v1/data` does, a sanitised server fault, never the driver's text
  
  Clause-②: no
  Metadata-protocol: none
  
  A database driver's error carries its own code on `.code` (`SQLITE_BUSY`, `ECONNRESET`, Postgres `40P01`) and no HTTP status. `query_records`, `aggregate_records`, `get_record`, `create_record`, `update_record`, `delete_record`, `delete_records`' selection read and the `objectstack://objects/{name}/records/{id}` resource read any thrown `code` as a coded refusal, so an agent got `{ "code": "SQLITE_BUSY", "message": "SQLITE_BUSY: database is locked" }` with no status. `/api/v1/data` answers the same throw `500 DATABASE_ERROR` `Internal data error` and logs the driver's text.
  
  These faces now answer such a throw with the `/data` door's answer, read through that door's own classifier (`mapDataError`, `@objectstack/types`):
  
  - `SQLITE_BUSY`: `{ "code": "DATABASE_ERROR", "message": "Internal data error", "status": 500 }` on the tools, `{ "error": "Internal data error", "code": "DATABASE_ERROR", "status": 500 }` on the resource;
  - a driver code whose text names no store (`ECONNRESET`): `500 INTERNAL_ERROR` `Internal server error`.
  
  The driver's code and text are logged once on the server as a `[5xx]` line instead of being sent.
  
  The rule is the door's: a thrown code that declared no HTTP status, and that the door answers as a server fault, is a fault, not a refusal. So a code thrown with no status that the door does not recognise as a refusal (for example `RECORD_LOCKED` with no `status`) now answers the door's `500 INTERNAL_ERROR` here too; declare the status you mean to keep the code. A code thrown with its status (`RECORD_LOCKED` / 409, `SERVICE_UNAVAILABLE` / 503), a code the door answers as a refusal without one (`PERMISSION_DENIED`), and a sandboxed hook's coded refusal are answered as before. `run_action`, `resume_run` and the metadata tools are not changed.
- 03533d2: Clause-②: no
  Metadata-protocol: none
  
  The MCP record data tools (`query_records`, `aggregate_records`, `get_record`, `create_record`, `update_record`, `delete_record`, `delete_records`' selection read) and the `objectstack://objects/{name}/records/{id}` resource now answer a coded throw that declares a 5xx the way `/api/v1/data` does. The code and status are kept and the producer's sentence is withheld (`Internal server error`), unless the throw marks itself `refusal: true`; the thrown text is logged once on the server. They used to hand the agent the producer's own sentence. An unregistered code with a declared 5xx answers the status's closed code, as at the door, which names the producer's spelling only in `declaredCode`, a member no MCP face serves. A declared refusal status (below 500) keeps its coded answer unchanged.
- e6a0b72: Clause-②: no
  Metadata-protocol: none
  
  The MCP record data tools (`query_records`, `aggregate_records`, `get_record`, `create_record`, `update_record`, `delete_record`, `delete_records`' selection read) and the `objectstack://objects/{name}/records/{id}` resource now serve the `/api/v1/data` door's `declaredCode` and `userMessage` whenever they answer a throw with that door's answer. An app's own unregistered code with a declared 5xx, such as `{ code: 'VENDOR_DOWN', status: 503 }`, answers `SERVICE_UNAVAILABLE` / 503 with `declaredCode: 'VENDOR_DOWN'`, as `/data` does; since the previous release it answered the closed code alone. A producer's `userMessage` rides the answer after `status`, as `run_action` and `resume_run` render it. Each member is omitted when the door serves none. A coded throw with a declared status below 500, and the metadata tools and `list_actions`, answer as before.
- be67d60: Clause-②: no
  Metadata-protocol: none
  
  The MCP record data tools (`query_records`, `aggregate_records`, `get_record`, `create_record`, `update_record`, `delete_record`, `delete_records`' selection read) and the `objectstack://objects/{name}/records/{id}` resource now answer a coded refusal with what `/api/v1/data` serves beside it. An app's own unregistered code with a declared 4xx, such as `{ code: 'LEAVE_EXHAUSTED', status: 409 }`, answers the status's closed code (`RESOURCE_CONFLICT`) with `declaredCode: 'LEAVE_EXHAUSTED'`, its sentence and its status, where it used to answer `code: 'LEAVE_EXHAUSTED'`. A producer's `userMessage` on a coded refusal (for example a status-less `PERMISSION_DENIED`) is now served after the other members instead of dropped. A registered code without a `userMessage`, a coded sandboxed refusal and the unique-violation answer are unchanged.
- 467a01f: fix(mcp): `agent_prompt` reads an agent through the protocol read `GET /api/v1/meta/agent/NAME` serves, so an agent a package ships is advertised and served
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The stdio MCP server's `agent_prompt` read agents from the kernel `metadata` service, which holds no copy of an agent a package ships (it lives in the registry the protocol reads). So a boot whose only agent came from a package did not list `agent_prompt`, and a get could not serve that agent, while `GET /api/v1/meta/agent/NAME` served it. Now, where the host's read has both the protocol's reads (the `protocol` service does), `agent_prompt` resolves the agent through its by-name read (`getMetaItem`) and the roster that decides whether the prompt is advertised reads its merged listing (`getMetaItems`), with the metadata service's completeness verdict kept on top as for skill prompts. One reader per host, decided once for both the roster and the get: a host without both reads reads the metadata service exactly as before, for both. A miss still answers `Error: Agent "X" not found`, and a by-name read refused `SERVICE_UNAVAILABLE` still answers the outage text with no instructions.
  
  `McpMergedMetadataRead`, the type of `MCPServerRuntime.bridgePrompts`' second parameter, gains an optional `getMetaItem(request)` member; a host that passes an object without it is read as before, the roster included.
- 34a30e8: feat(mcp): serve `list_datasets` and `query_dataset` over MCP under `data:read`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An MCP client can now answer business questions through the governed dataset layer (ADR-0149 D2). `McpDataBridge` gains three optional members, `listDatasets`, `queryDataset` and `datasetToolDefinitions`, and `wireBridgeTools` registers the two tools only when a bridge carries all three and the caller's grant admits `data:read` (an API key or a session keeps them, as every read tool). Both bridges carry the members where the `analytics` service serves its dataset executor (`datasetTools`) and none of them otherwise, so a deployment without the analytics service lists exactly the tools it listed before.
  
  The tools run the service-analytics executor as the caller, with no gate added or skipped: each tool's description is the executor's own definition, its input is the spec declaration (`ListDatasetsInputSchema` / `QueryDatasetInputSchema`), `query_dataset` is held to the same page cap as `query_records`, and a refusal answers in the coded envelope the other data tools use. The generated `SKILL.md` names both tools where they register and teaches the selection rule: an exact word match on a member's name, label or synonym is the only hit, one hit answers through `query_dataset`, several hits are a question for the user, and no hit falls back to the object tools with the answer marked as not a governed metric.
- 698e8d4: feat(mcp): a host can observe and refuse every MCP tool call through one neutral interceptor on the `mcp` service
  
  Clause-②: yes (widening) — `MCPServerRuntime` gains `setToolInterceptor`, `clearToolInterceptor` and `hasToolInterceptor`, `handleHttpRequest` gains an optional `caller`, and `@objectstack/mcp` exports the types `McpToolInterceptor`, `McpToolCallContext`, `McpToolCallPrincipal`, `McpToolCallRefusal`, `McpToolCallResult`, `McpToolTransport`, `McpPrincipalKind`, `McpCallerExecutionContext` and `McpHttpCaller`. With no interceptor installed, every tool call answers exactly as before.
  Metadata-protocol: none
  
  - **`@objectstack/mcp`:** `runtime.setToolInterceptor(fn)` installs one interceptor (a single slot, read at each call) around every tool call on both transports: the object, action, file and federation tools, the host-injected authoring family, the bridged AI tools, and any tool a plugin registers on the runtime's server. The interceptor receives a frozen context built on the server side — `door: 'mcp'`, `transport` (`http` or `stdio`), the tool name, a copy of the validated arguments, and the principal (`userId`, `principalKind`, `onBehalfOf`, `performedBy.clientId`, `organizationId`, `environmentId`, and `isSystem` for a system caller) projected from the host's resolved `ExecutionContext`, never from a request header. It allows by calling `next()` (and may return a replacement result), or denies by returning `{ outcome: 'deny', code, message, status }`, which the client receives in the coded-refusal envelope every MCP tool error uses. A throw from the interceptor refuses the call the same way; any other verdict is refused as `500 INTERNAL_ERROR`. The package holds no policy: audit, seat checks and kill switches belong to whichever host installs the interceptor.
  - **`@objectstack/mcp`, stdio:** once the plugin has resolved `OS_MCP_STDIO_API_KEY`, the AI tools it bridges from the AI service's tool registry run with that key's user as their execution context (`actor`: id, positions, permissions), resolved per call, so a registry that needs an actor no longer refuses them as unauthenticated, and a key that stops resolving refuses the next call. A runtime with no stdio principal bound calls the registry exactly as before.
  - **`@objectstack/runtime`:** the `/mcp` dispatcher passes the request's resolved `ExecutionContext` and the environment it dispatched for to `handleHttpRequest` as `caller`, the input an interceptor's principal is projected from.
- a74856d: feat(mcp,runtime)!: MCP names a package's skill, agent and action by its address — prompts and `list_actions` carry the derived AI face, `run_action` takes an optional `namespace`, and a bare name two packages hold is refused instead of picked
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped and no stored row changes shape: what moves is the name the MCP surface serves a package-held skill prompt under and its answer to a bare name two packages hold. Nothing at rest records either, so there is nothing for a migration to rewrite. -->
  
  **BREAKING** for an MCP client that reads a package-held skill prompt by the name `prompts/list` used to serve, or that runs an object-less action, skill prompt or agent by a bare name two installed packages both declare. Measured first-party census: skills 0, agents 0, object-less action names held by two first-party packages 0 (36 `defineAction` names across the examples, each held by one package). An environment-authored item and a name only one package holds answer exactly as before.
  
  What changes, and what to write instead:
  
  - FROM a package-held skill prompt listed as its bare `NAME` TO the same prompt listed as its AI face, `NS-NAME` (`deriveAiFaceName`, `@objectstack/spec/ai`). `prompts/get` takes the face, and still takes the bare `NAME` while one package holds it.
  - FROM `prompts/get NAME` answering the first of two packages' skills TO a `-32602` refusal (`RESOURCE_CONFLICT`, 409) naming both packages and both faces; get the one you mean by its face.
  - FROM `agent_prompt { agentName: NAME }` answering for an agent name two packages hold TO a refusal naming both; pass the agent's face (`NS-NAME`) as `agentName`.
  - FROM `run_action { actionName }` running one of two packages' object-less actions of that name TO a `RESOURCE_CONFLICT` (409) refusal naming both packages; pass the `namespace` `list_actions` shows on the row you mean.
  
  New, and additive: `list_actions` rows carry `namespace` (the holding package's manifest namespace) and `face` (`NS-NAME`, `OBJECT-ACTION` for an object-bound action, the bare name for an environment item); `run_action` takes an optional `namespace`, the exact qualifier: only that package's declaration answers, and a namespace no installed package has is refused by name. A face two items derive is never served as one of them: `list_actions` names it once under `refusedFaces` and leaves it off both rows, and a prompt face two skills or agents derive answers a refusal naming both, with a boot warning naming both.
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
- bd09b21: feat(mcp): `read_file` bounds PDF and Word text extraction with a per-file CPU-time budget and a process-wide concurrency cap, both set by the host (#31826)
  
  Clause-②: yes — `read_file` gains a new truncated answer (out of CPU budget) and a new retryable refusal (over the concurrency cap) on a door that used to answer every file within its caps in full. Not `(narrowing)`: no input it accepted is now refused for good; the refusal is transient and retryable, the truncated answer is the shape the door already serves at its length and page caps, and under the defaults every file within those caps reads as before.
  Metadata-protocol: none
  
  PDF and Word extraction runs on the request thread, so while one runs every other request in the process waits: a 9 MiB, 200-page PDF dense in drawing operators measured about 300 to 650 ms of CPU, during which a 1 ms timer never fired once. Two host settings now bound it:
  
  - **`OS_MCP_READ_FILE_CPU_BUDGET_MS`** (default `2000`): the CPU time one extraction may use, read as process CPU time (`process.cpuUsage()` deltas, as ADR-0102 D1 meters sandboxed scripts). It is checked between PDF pages and between Word paragraphs (every 64), never mid-page; the Word body's one inflate stays bounded by its existing 32 MiB cap. Out of budget, the answer is the text read so far, `truncated: true`, and a `note` naming the budget and the page or paragraph it stopped after, pointing at the download link the answer already carries.
  - **`OS_MCP_READ_FILE_MAX_CONCURRENT`** (default `4`): how many PDF and Word extractions may run at once in the process. One more is refused at once, never queued, as a coded tool error: `SERVICE_UNAVAILABLE` (503), "try again in about N seconds", with `details.retryAfterSeconds`. Text files and images are not counted.
  
  Both are read once when the MCP plugin initialises; a value that is not a positive integer fails the boot with a message naming the variable. Unset, the defaults apply. Moving extraction off the request thread is a separate change.
- 996bc3b: feat(mcp): `read_file` extracts PDF and Word text on a bounded worker-thread pool, so the server keeps answering other requests while a file is read (#31828)
  
  Clause-②: no — every `read_file` answer keeps its shape byte for byte: the same text, the same truncated answer and note at the CPU budget, the same retryable over-cap refusal. No new refusal, key or setting.
  Metadata-protocol: none
  
  PDF and Word extraction used to run on the request thread: while a 9 MiB, 200-page PDF was read (about 300 ms), a 1 ms timer in the same process fired 0 times. It now runs on a pool of `worker_threads` workers, and the same timer fires about 9 times in 10 (228 to 296 ticks over 248 to 332 ms, both builds).
  
  - **One knob.** The pool's size is `OS_MCP_READ_FILE_MAX_CONCURRENT` (default `4`). The over-cap refusal (`SERVICE_UNAVAILABLE`, 503, `details.retryAfterSeconds`) is decided on the request thread before any worker is touched, never queued, as before.
  - **The CPU budget runs inside the worker** (`OS_MCP_READ_FILE_CPU_BUDGET_MS`, default `2000`), at the same checkpoints (between PDF pages, every 64 Word paragraphs), on the worker thread's own CPU time (`process.threadCpuUsage()`), so other requests' work no longer counts against a file.
  - **A wall-clock backstop.** A worker that runs 5 budgets of wall time (10 s by default) without reaching a checkpoint is terminated and replaced. The answer is the pages it had already sent back, `truncated: true`, with the CPU-budget note. A worker that crashes is replaced and its call answers "The file's content could not be read".
  - **Packaging.** `dist/` carries `file-extraction-worker.js` and `.cjs` beside `index`. A host that bundles `@objectstack/mcp` into one file, so the worker is not beside it, extracts in-process under the same budget and cap, and says so once at `warn` with the reason.
- 137ddf3: fix(mcp): the stdio transport boots when the AI tool registry already carries a native data tool name
  
  Clause-②: no
  Metadata-protocol: none
  
  `MCPServerPlugin` bridges the AI service's tool registry onto the long-lived (stdio) server and then registers its own native data tools there. On a host whose registry already carried `list_objects` or another data tool name, the second registration threw `Tool list_objects is already registered` and the plugin's whole boot rolled back. Now one name is one tool: where both sources offer a name, the native data tool is served (the one HTTP `/api/v1/mcp` serves under that name, carrying the MCP grant and scope checks) and the registry tool of that name is not bridged, with one `debug` line naming it. The rule holds whichever of `bridgeTools` and `bridgeDataTools` runs first. A registry tool with no native namesake is bridged as before.
- 551b68e: fix(mcp): a tools/call for a name no tool is registered under reaches the tool-call interceptor, answered as before
  
  Clause-②: yes (widening) — the tool-call interceptor contract gains the unregistered case: `McpToolCallContext` gains an optional `registered?: false` member, and an installed interceptor is now also told, once, of a `tools/call` naming a tool the server holds none of. Nothing is narrowed: every answer a client gets is unchanged, and a call to a registered tool is told exactly as before.
  Metadata-protocol: none
  
  Before, the MCP SDK answered a `tools/call` for an unregistered name by itself (`Tool NAME not found`) before the seam every MCP tool call passes through, so a host could not record it: a read-only (`data:read`) token calling `create_record` left no trace.
  
  - **What the interceptor is told.** The door, the transport, the requested name, the principal the host admitted the caller as, `registered: false`, and an empty frozen `arguments` (the client's arguments were validated against no schema, so none reach the host). `next()` resolves to a frozen copy of the SDK's own answer.
  - **Observation only.** No tool handler runs. The client gets the SDK's own `not found` answer byte for byte, whatever the interceptor returns: a deny or a replacement is not served, and an interceptor that throws or rejects is logged once (the tool name and the failure's kind, never the call's arguments) and the call is answered as before.
  - **Registered or not** is read from the SDK's registry at each call, so a tool removed after it registered is told as unregistered.
  - **Nothing installed, nothing changed.** With no interceptor, the call goes to the SDK untouched and no principal is resolved.
- 35929be: fix(mcp, runtime): `describe_object` serves what a write needs — a select field's options, the default, `readonly` / `system`, and the object's validation rule messages — under the caller's view
  
  Clause-②: yes
  Metadata-protocol: none
  
  The MCP `describe_object` tool answered each field as `{ name, type, label, required }` only, so an agent filling a select field guessed a value (often the label), was refused with `VALIDATION_FAILED`, and retried; audit columns such as `created_at` looked writable, and the object's validation rules were invisible until a write tripped one.
  
  Each field now also carries `readonly` and `system` (always, as booleans), `options` as `{ value, label }` on a field that declares options (a picklist-bound field included, with its list's resolved options), and `defaultValue` when the field declares one. The answer gains `validations`: each ACTIVE rule's `name`, `type`, `message`, `severity`, `events` and the `fields` it names, a `conditional` rule's `then` / `otherwise` described the same way. A rule's condition, pattern or transition table is never served.
  
  The stdio transport's `objectstack://objects/{objectName}` resource serves the same projection, so it widens the same way and stays equal to `describe_object`.
  
  Everything is read from the object as the caller is served it, on both transports (HTTP and stdio): a field the caller cannot read is still absent, and a rule that names such a field anywhere — its fields, its condition or its message — is not described to that caller. The answer only gains keys; every key it carried before is unchanged, so a client reading the old four keys reads them as before.
- 1af8253: fix(mcp): a refused tool argument names the right key without pointing at the protocol upgrade guide, and every `recordId` argument says it takes the `id` that `create_record` answers
  
  Clause-②: no
  Metadata-protocol: none
  
  A tool call with an undeclared argument (`update_record` sent `id`, `query_records` sent `filter`, `list_objects` sent `includeSystem`) was refused with the right suggestion (`id` → `recordId`, `filter` → `where`) followed by "Keys retired before the previous protocol major are no longer prescribed here — see the protocol upgrade guide". Those arguments are not protocol metadata and none was ever retired, so that sentence is gone from the refusal of every tool whose arguments `strictToolInput` closes (all but two); the refusal now ends at the key to send. `list_datasets` and `query_dataset` take the spec's own `ListDatasetsInputSchema` / `QueryDatasetInputSchema`, which can carry a retirement kit like any published spec schema, so they keep the spec refusal, sentence included.
  
  The record tools keep their spellings: `create_record` still answers `{ object, id, record }` (the data protocol's create answer) and `get_record`, `update_record`, `delete_record`, `run_action`, `read_file` and `create_upload_link` still take `recordId`. The `recordId` argument's description now says the value is the `id` that `create_record` answers and that each `query_records` row carries by default (a `fields` projection can leave it out), so an agent chaining create → update → get reads the hand-off off `tools/list` instead of learning it from a refusal. No argument is added, renamed or aliased.
- 79aa1b4: fix(mcp): `run_action` takes the face `list_actions` lists, so an action bound to several objects can be run by its listed row
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `list_actions` lists one row per binding, so a name the platform binds to several objects, such as `invite_user` on `sys_user`, `sys_organization`, `sys_member` and `sys_invitation`, appeared four times. The bare name was refused as ambiguous, and the one identifier each row carried that names its binding, its ADR-0150 D6 `face` (`sys_member-invite_user`), answered `RESOURCE_NOT_FOUND` from `run_action`.
  
  `run_action` now takes a listed face as `actionName`. The face is read back against the caller's own `list_actions` rows, with the same visibility filter and the same refused-face rule, and that one binding runs by its name, `objectName` and `namespace`. A face the caller's listing does not carry answers `RESOURCE_NOT_FOUND` (404) and nothing runs. A face sent with an `objectName` or `namespace` that names another binding answers `VALIDATION_ERROR` (400). Both tool descriptions now say to pass the row's face when a name is listed on several rows.
  
  Unchanged: the listed rows, a call by name with `objectName` or `namespace`, a unique bare name, and the refusal of an ambiguous bare name. No action name can contain `-`, so a face never collides with a name.
- 295d806: docs(mcp): the README says the `objectstack://` resources are served on the stdio transport only, and names the HTTP tools that read the same data
  
  Clause-②: no
  Metadata-protocol: none
  
  The Streamable HTTP endpoint at `/api/v1/mcp` registers no resource: `initialize` advertises no `resources` capability, and `resources/list`, `resources/templates/list` and `resources/read` answer `-32601 Method not found`. The README listed the four resources with no transport caveat. § Resources, the Features list and § Server capabilities now say that resources are stdio-only, and that over HTTP the same reads are the `list_objects`, `describe_object` and `get_record` tools, under the same caller's principal. No behaviour changes.
- b9e808f: fix(mcp): `validate_expression` refuses a relationship read both through a reference and as a plain value, as the publish gate does
  
  Clause-②: no
  Metadata-protocol: none
  
  At `site: 'validation'` and `site: 'formula'` the tool now runs the shared validator with the same relationship-traversal checks the save/publish gate runs at a validation rule's condition and a formula field's `expression`, the two places the engine loads one relationship hop. An expression such as `has(record.balance) && record.days > record.balance.remaining`, where `balance` is a lookup, used to answer `ok: true` and then be refused at publish (`expression-invalid`); the tool now refuses it with the gate's own sentence and code `traversal-bare-and-traversed`, and a read through more than one hop with `traversal-multi-hop`. `flow_condition` and `template` are unchanged: nothing loads a hop there, and the gate does not run these checks there either.
- 9af0766: fix(storage): an upload link is not issued for a field a pending approval or a `readonly` declaration keeps the user from changing, and the upload page never says "attached" when the field did not take the file
  
  Clause-②: no
  Metadata-protocol: none
  
  An agent's `create_upload_link` used to hand out a link to a file field the user could not change, and the upload through it then misreported what happened:
  
  - **A record locked by a pending approval.** The link was issued, and the upload answered `500` "Upload failed": the record-lock hook's `409 RECORD_LOCKED` declares its status as `statusCode`, and the upload-link doors read `status` only. `create_upload_link` now refuses a file field of a locked record with `409 RECORD_LOCKED` (the approvals service's own `getRecordLock` answer), and an upload through a link minted before the lock answers the hook's `409 RECORD_LOCKED`, with its reason. The doors read a declared status over both spellings.
  - **A field read-only in the record's current state (`readonlyWhen`).** The upload answered "Done. The file was attached" while the engine ignored the change, leaving the record as it was and the stored file behind. The field write is now strict (`strictReadonlyWrites`): the upload is refused with `403 FIELD_NOT_ACCESSIBLE` and a reason that starts "Nothing was attached", and the stored file is removed. A link is still issued for such a field; refusing it when the link is minted needs a judgement the engine does not offer without writing.
  - **A `readonly` field.** `create_upload_link` refuses it with `403 FIELD_NOT_ACCESSIBLE`.
  
  The upload page says the file was attached only on an answer naming the stored file; any other answer shows the refusal it carries. Links to the attachments list, and links to a field a draft record takes, work as before.
  
  `@objectstack/spec`: the error-code ledger lists `RECORD_LOCKED` under `@objectstack/service-storage` as well, its second emitter after `@objectstack/plugin-approvals`. `@objectstack/mcp`: `create_upload_link`'s description says which records and fields get no link.
- 2dfb780: feat(mcp): a host that mounts a build door can tell a connection that cannot build how to get one that can — `dataOnlyInstructions` on the authoring injection and on `renderSkillMarkdown` (#32766)
  
  Clause-②: yes (widening) — one optional member joins two exported shapes: `McpAuthoringInjection.dataOnlyInstructions` (the `authoring` option of `MCPServerRuntime.handleHttpRequest`) and `RenderSkillOptions.dataOnlyInstructions`. A host that passes neither gets the same tools, the same `SKILL.md` bytes and the same instructions selection as before; only the built-in default sentence changes (below).
  Metadata-protocol: none
  
  - **`initialize` instructions.** A request whose grant does not admit the authoring family (a `data:read`, `data:write` or `actions:execute` token, an empty grant, or the undefined grant of an API key or a session) is now answered with the injection's `dataOnlyInstructions` when the host supplies them. A request whose grant does admit the family still gets the injection's `instructions` and never sees the data-only text. Either one omitted or blank falls back to the runtime's configured `instructions`, then to the default. The text rides the authoring injection on purpose: only a host that injects an authoring registry, that is, one that mounts a build door, can serve it. To reach API-key and session requests, such a host passes the injection on every request it serves; for those grants the registry registers nothing and the injection's `principal` is not read.
  - **`SKILL.md`.** `renderSkillMarkdown({ dataOnlyInstructions })` renders the host's text as its own block after the tool list, only when `authoringTools` names at least one tool and `grantedScopes` do not admit the family: the exact complement of the authoring section. Without authoring tools, which is how the public `GET /mcp/skill` route renders it, the skill is byte-identical to before.
  - **Default instructions over HTTP.** With no host text and no configured text, `initialize` now answers "ObjectStack MCP Server. The tools this connection lists depend on what its credential was granted." The old sentence said every connection could query and modify data, which a `data:read` token cannot modify and a `metadata:write`-only or `actions:execute`-only token cannot even query. The new one promises no building, so it stays true on a deployment without a build door. A host that pinned the old sentence should configure `instructions` explicitly.
- 8e3d4a5: docs(mcp): the served `SKILL.md` and the `run_action` / `resume_run` tool descriptions stop teaching an AI service account a confirmation retry it can never pass (#32936)
  
  Clause-②: no
  Metadata-protocol: none
  
  No runtime change: the refusal already exists (`actionConfirmationRefusal`, ADR-0151 D3 rule 3), and this changes only what the texts tell an agent.
  
  - **`renderSkillMarkdown`.** The `run_action` entry keeps `confirm: true` after the human approves, and adds: under an AI service account's own key (an agent acting for itself, for no person) the call is refused whatever it sends and nothing runs; hand the action to a person, or its author declares `ai.requiresConfirmation: false` when it is safe unattended. The `resume_run` entry names the same refusal. The Console's "Download skill" mirror carries the same bytes.
  - **HTTP MCP tools.** The `run_action` and `resume_run` descriptions, and both tools' `confirm` member descriptions, say the same thing in the same terms.
- 8004529: fix(approvals): a non-admin approver can open an approval request again — the request definitions are served to the callers the approvals door admits, declared by the object's owner as `schemaReadDelegate`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: none — `schemaReadDelegate` is a plugin-owned delegate key like `fileAccessDelegate`, which no published skill teaches; it names a kernel service, and only plugin code can provide one
  
  Since the metadata API began answering an object the caller may not read as absent (ADR-0106 as amended by ruling record 6787890900), a non-admin approver got `404` on `GET /api/v1/meta/object/sys_approval_request` and `…/sys_approval_action`. Both objects are closed on the data side on purpose, and their rows reach a member who may not read them only through `/api/v1/approvals/*`, so the console request page lost its definition: every inbox row, `?request=` link and record panel showed "Object Not Found" with no decision actions. The maintainer's decision (6840464379) keeps that rule and makes these two definitions visible to the callers the approvals door admits, declared by the owning plugin.
  
  - **`@objectstack/spec`: `ObjectSchema.schemaReadDelegate`.** An optional service name, beside `fileAccessDelegate`. The named kernel service implements `authorizeSchemaRead(objectName, context)` and is asked only after the object read check refused the caller; a `true` verdict serves the object's definition, and only the definition, exactly as to a reader of the object: in the object list and by name, projected by the caller's own field-level security. The data door's answer about the rows does not move. A declared service that is missing or does not implement the method leaves the object absent; one that throws is a 5xx fault, never a false absence.
  - **`@objectstack/metadata-core`:** `resolveObjectSchemaMaskPosture` takes an optional `schemaReadDelegates` source and asks the object's declared delegate after `canReadObject` refused, never on an undetermined field posture (that would serve the schema unmasked). `objectSchemaReadDelegateSource` builds the source from a transport's engine and service lookups; `ObjectSchemaReadDelegate` is the method's shape. An outlet that hands no source applies no exception.
  - **`@objectstack/rest`, `@objectstack/runtime` and `@objectstack/mcp`:** every object-schema masker hands the posture resolution a source over the request's environment, so every schema-serving outlet (item, layered, published, diff, object state, app bundle, list, the HTTP MCP object tools, and the stdio MCP object tools and resources) gives one answer. `RestServer` takes a by-name service lookup as a new last constructor argument, which `RestApiPlugin` wires; `createStdioDataBridge` and `callerObjectView` take an optional `schemaReadDelegates` source, which `MCPServerPlugin` wires.
  - **`@objectstack/plugin-approvals`:** `sys_approval_request` and `sys_approval_action` declare `schemaReadDelegate: 'approvals'`, and `ApprovalService.authorizeSchemaRead` admits the callers its door serves at least one request to in their organization, by the rule its request read applies: a current approver, the submitter, a past actor or commenter, or the override holder. A member party to no request in their organization keeps the `404`, and every other object keeps its answer. The verdict is asked once per request.
- 614e831: feat(app-shell): Connect an Agent adds connect cards for WorkBuddy, Doubao Work and QwenWork, and drops the VS Code card
  
  Clause-②: no
  Metadata-protocol: none
  
  The Connect an Agent page (Account → Developer, and Setup) now carries three more client cards, each filled in with the deployment's MCP URL, listed after the Claude, Codex and Cursor cards:
  
  - **WorkBuddy** — the `mcpServers` entry for Connectors → Custom connector → Configure MCP, with the `streamableHttp` transport spelling WorkBuddy reads, and the reminder that the connector stays inactive until it is trusted.
  - **Doubao Work** — the name, transport and server URL to type into Skills · Connectors → New → New custom connector.
  - **QwenWork** — the `mcpServers` JSON for Extensions → Connectors → Paste JSON config, with the `streamable-http` spelling QwenWork reads.
  
  Each of the three names the fallback for a client version without the browser sign-in: the request header `Authorization: Bearer <API key>`. A minted key is now revealed in that form as well as the existing `x-api-key` line.
  
  The claude.ai / Claude Desktop and Claude Code cards merge into one full-width Claude card with a half for each. The Codex CLI card becomes a Codex card for the Codex app: the name, transport and URL to enter under Settings → MCP servers → Add server, and where to sign in (new string `connectAgent.codex.hint`); it no longer shows a `config.toml` snippet. The VS Code / Copilot card is gone, with its string `connectAgent.vscode.body`; the generic `mcpServers` snippet on the Cursor card and the MCP URL at the top still serve any MCP client. The client cards and the API-key card form one list, the API-key card last. Long one-line snippets wrap instead of being clipped. The Doubao Work and QwenWork card titles are strings too (`connectAgent.doubao.title`, `connectAgent.qwenwork.title`), so the zh pack shows the products' own names, 豆包工作 and 千问办公. New strings live under `connectAgent.fields`, `connectAgent.workbuddy`, `connectAgent.doubao` and `connectAgent.qwenwork`, translated in all ten packs. Nothing on the server changes; `@objectstack/mcp` updates only its description of the page.
- e1dac19: fix(mcp, runtime)!: MCP describe_object answers the same field-masked object schema the /meta door answers (ADR-0106)
  
  Clause-②: no (narrowing) — the MCP object-schema reads now serve a caller only the fields the `/meta` object door serves that caller, which ADR-0106 D1 ("a field the caller cannot read does not exist for that caller, on any plane") and the MCP security model ("field-level security applies to the agent exactly as it does to a person") already promise, so no stated contract is narrowed; what narrows is the answer to a caller with a `readable: false` field. Nothing is widened: no export, answer member, error code or status is added.
  Metadata-protocol: none
  Skills-docs: no move — `skills/**` teaches no field set for `describe_object`; `content/docs/ai/connect-mcp.mdx` states that schema discovery is covered by field-level security.
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema, no export and no stored shape changes: the MCP tools answer a field-restricted caller the field set the metadata door already serves them, with a code and status already on the wire. There is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING** for a field-restricted caller of the MCP object-schema reads, on both transports (`/api/v1/mcp` and the stdio server).
  
  - **Now.** `describe_object`, `list_objects`' `fieldCount`, the fields `validate_expression` puts in scope (and its `label()` option-field check) and, on the stdio server, the `objectstack://objects` resources serve each object through the ADR-0106 posture and projection the `/meta` doors run (`resolveObjectSchemaMaskPosture` → `relateObjectSchemaMaskPosture` → `applyObjectSchemaMask`, `@objectstack/metadata-core`), for the same caller: a field the caller cannot read is not listed, and the D4 exemptions, the D6 tiers and the D8 switch (`OS_ALLOW_UNMASKED_OBJECT_METADATA`) are the shared posture's. The HTTP bridge asks the `/meta` door's own masker (`resolveObjectMasker` / `maskObjectSchema`, `@objectstack/runtime`); the stdio bridge asks the host's `security` service about its API-key principal.
  - **Refusal.** Where the caller's field visibility cannot be evaluated, or the projection would leave the object with no field, the read is refused as the `/meta` door refuses it: `FIELD_VISIBILITY_UNRESOLVED` / 503, rendered as the tools' coded error (`{ error: { code, message, status } }`) and, on a stdio object resource, as `{ error, code, status }`. One object that cannot be projected refuses `list_objects`, as the `/meta` object list does.
  - **Unchanged.** A caller who may read every field, a D4-exempt caller and a deployment with no `security` service are answered byte for byte as before. The data verbs, their gates and `list_actions` / `run_action` are untouched. The stdio object reads now resolve the API-key principal on each call, as the data verbs already do, so a revoked key is refused there too.
  - **`@objectstack/mcp`** now depends on `@objectstack/metadata-core` at runtime (it was a dev dependency).
  - **`@objectstack/spec`**: the error-code ledger lists `FIELD_VISIBILITY_UNRESOLVED` under `@objectstack/runtime` and `@objectstack/mcp` as well, its two new emitters. The code itself was already registered.
- 83ffaaa: Clause-②: yes (widening)
  Metadata-protocol: none
  
  MCP `run_action` and `resume_run`: a flow run that failed on a declared refusal now names the reason to tell the user. The tool error keeps its envelope in the first text block exactly as before (`FLOW_FAILED`, the flow and node message, `details`), and adds a second text block with the sentence the console's toast reads, chosen in the console's order: the flow's `errorMessage`, else `userMessage`, else `details.innerRefusal.message`. A failure that met none of these gets no second block. The two tool descriptions teach the same order, so an agent relays "Invoice is required" instead of "Flow 'F' failed: Node 'N' failed: update_record(…) failed: …".
  
  A client that joins every text block before parsing JSON must read the first block alone for the envelope.
- 56baf78: feat(mcp): a host passes per-request server instructions on `McpAuthoringInjection`, answered at `initialize` only where the authoring family registers
  
  Clause-②: yes
  Metadata-protocol: none
  
  `McpAuthoringInjection` gains an optional `instructions` string. `MCPServerRuntime.handleHttpRequest` answers `initialize` with it when the request's grant registers the injected authoring family (a scope list naming `metadata:write`, the same predicate that admits the registry). Every other request — a `data:read`, `data:write` or `actions:execute` token, an API key or a session — is answered with the runtime's configured `instructions`, or the default sentence, and never sees the injected text; an authoring request whose injection carries no `instructions` gets the configured or default text too. A host that serves a build door can now tell the MCP client where its authoring rules live without widening what a read-only connection is told. Nothing existing changes: a host that passes no `instructions` answers exactly as before.
- 7d13a33: fix(meta)!: every schema-serving outlet answers an object the caller may not read as an object that does not exist
  
  Clause-②: yes (narrowing) — the metadata plane's object schemas narrow to the objects the caller may read: an object the caller may not read is left out of every object list and is read as an unknown name.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and nothing an author writes changes meaning. The object-schema posture gains one member and the security surface it reads gains the existing object-level read admission, so there is no stored shape for a migration to rewrite and no tombstone. -->
  
  **BREAKING** — the metadata plane now applies object-level read access as well as field-level read access (ADR-0106, amended by ruling record 6787890900).
  
  After the upgrade, every outlet that serves object schemas — `GET /meta/object` and `GET /meta/object/:name` (cached, uncached, layered, published and diff reads), the object state-machine read `GET /meta/object/:name/state/:field`, the runtime `/metadata` catch-all, MCP `list_objects`, `describe_object` and `validate_expression`, and the stdio MCP bridge — treats an object the caller may not read (the security service's `canReadObject` does not admit them) as an object that does not exist:
  
  - an object list leaves it out;
  - a read of it answers exactly as that outlet answers a name that names no object, so every outlet reaches the same answer. The metadata API's reads of one object by name — `GET /meta/object/:name` (cached, uncached, layered, published and diff reads), the state-machine read, and the runtime `/metadata` catch-all's read of one object — give that answer before the store or any validator is consulted, so no `304` and no store answer about that object is returned for it.
  
  A caller with no principal, or with no resolved permission set, is served no object. The D7 fallback permission set decides which fields are served, never which objects exist for the caller.
  
  What does not change:
  
  - callers exempt under ADR-0106 D4 (system context, `manage_metadata`, `studio.access`, `setup.access`) are served every object whole;
  - the D8 switch (`OS_ALLOW_UNMASKED_OBJECT_METADATA`, or `metadata.maskObjectFields: false`) now also governs object visibility: with it set, every caller is served every object, as before;
  - a security service that answers field visibility but offers no object-level read admission narrows no object; the runtime says so once, at warn;
  - a readable object's reference field still names its target object;
  - the action doors (`GET /meta/action`, MCP `list_actions`, and the run doors) judge an action on its object's field projection as before, whether or not the object itself is served to the caller;
  - a deployment with no security service is served as before.
  
  What is enforced when a read cannot be evaluated: a fault in the field question answers `503 FIELD_VISIBILITY_UNRESOLVED`, as before, and is asked first; an object admission that throws answers the same `503`, never an empty list; a fault the security service's object admission folds into "not admitted" is answered as the object not existing, which fails closed.
  
  Known residuals, not narrowed by this change: outlets that carry only object names and labels (the API description document, label bundles), navigation entries that name an object, and the object state-machine read's field level — that read applies the object-level rule, not the field projection.
  
  To restore an object for a caller, grant them read access to it (`allowRead` in one of their permission sets); the data plane's read access and the metadata plane's visibility are the same grant.
- Updated dependencies [7d0b47c]
- Updated dependencies [f6a429b]
- Updated dependencies [8aa2e91]
- Updated dependencies [c17719d]
- Updated dependencies [b90a6f7]
- Updated dependencies [486b0a9]
- Updated dependencies [9ed2ee1]
- Updated dependencies [769adff]
- Updated dependencies [e8dc483]
- Updated dependencies [bcdb1db]
- Updated dependencies [9ebca94]
- Updated dependencies [140d8ce]
- Updated dependencies [699ebd8]
- Updated dependencies [4c2cd29]
- Updated dependencies [4be8a2e]
- Updated dependencies [471add3]
- Updated dependencies [b5eb61d]
- Updated dependencies [771b2db]
- Updated dependencies [97e4249]
- Updated dependencies [9037b13]
- Updated dependencies [e3b56b2]
- Updated dependencies [a52761f]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [f19fbb8]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
- Updated dependencies [0f3ee58]
- Updated dependencies [f3a52d3]
- Updated dependencies [d59a1eb]
- Updated dependencies [af3451b]
- Updated dependencies [3a27208]
- Updated dependencies [29cbfcc]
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
- Updated dependencies [67d5d53]
- Updated dependencies [47226e6]
- Updated dependencies [c7d1367]
- Updated dependencies [f5aaa0b]
- Updated dependencies [0005fec]
- Updated dependencies [2d6402c]
- Updated dependencies [77c203a]
- Updated dependencies [8293c74]
- Updated dependencies [60fe44f]
- Updated dependencies [29702d5]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [f7afab8]
- Updated dependencies [4dde0ae]
- Updated dependencies [590724f]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [d5f3bc5]
- Updated dependencies [e3948ae]
- Updated dependencies [b55d6ab]
- Updated dependencies [1c5cee6]
- Updated dependencies [aad1603]
- Updated dependencies [0e4747a]
- Updated dependencies [7145bf3]
- Updated dependencies [55d9dd4]
- Updated dependencies [af8aab1]
- Updated dependencies [a59d00a]
- Updated dependencies [4bf9a2d]
- Updated dependencies [0c9aa82]
- Updated dependencies [49c8568]
- Updated dependencies [4564d6f]
- Updated dependencies [f2ea193]
- Updated dependencies [badf24d]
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
- Updated dependencies [8847e09]
- Updated dependencies [40eaae7]
- Updated dependencies [45916c9]
- Updated dependencies [b2ce250]
- Updated dependencies [5cb7d7e]
- Updated dependencies [468e0c1]
- Updated dependencies [6106b73]
- Updated dependencies [0f920b9]
- Updated dependencies [33bc8ae]
- Updated dependencies [293a85b]
- Updated dependencies [ed4b832]
- Updated dependencies [b70d9aa]
- Updated dependencies [a1afbb9]
- Updated dependencies [150f740]
- Updated dependencies [42eb126]
- Updated dependencies [8cf1fd0]
- Updated dependencies [98583cd]
- Updated dependencies [a5cb4f1]
- Updated dependencies [3c1eb63]
- Updated dependencies [d57be87]
- Updated dependencies [2b752f1]
- Updated dependencies [c0068ed]
- Updated dependencies [7fe019f]
- Updated dependencies [e735425]
- Updated dependencies [71d094c]
- Updated dependencies [8b16445]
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
- Updated dependencies [59630d9]
- Updated dependencies [fe88ecd]
- Updated dependencies [5e85952]
- Updated dependencies [ef4af73]
- Updated dependencies [7e697ff]
- Updated dependencies [d9a232f]
- Updated dependencies [3487ccc]
- Updated dependencies [2b3e3eb]
- Updated dependencies [5b7269f]
- Updated dependencies [6dd196d]
- Updated dependencies [d834a36]
- Updated dependencies [0cd594b]
- Updated dependencies [8beac67]
- Updated dependencies [b96b875]
- Updated dependencies [c62e72a]
- Updated dependencies [450bfb6]
- Updated dependencies [5defbfe]
- Updated dependencies [f56354c]
- Updated dependencies [e55347d]
- Updated dependencies [5f84ef0]
- Updated dependencies [5f84ef0]
- Updated dependencies [36a8700]
- Updated dependencies [fdfcc7a]
- Updated dependencies [5a8dbc7]
- Updated dependencies [fb94249]
- Updated dependencies [e627eaa]
- Updated dependencies [c8223fb]
- Updated dependencies [3224545]
- Updated dependencies [8fca8f7]
- Updated dependencies [26d30d7]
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
- Updated dependencies [01559b8]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
- Updated dependencies [aad7d2f]
- Updated dependencies [4f6fb53]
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
- Updated dependencies [9bff554]
- Updated dependencies [1368536]
- Updated dependencies [7aab601]
- Updated dependencies [c419609]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [1e474e3]
- Updated dependencies [7575116]
- Updated dependencies [0763bf6]
- Updated dependencies [de6d893]
- Updated dependencies [5192297]
- Updated dependencies [326453e]
- Updated dependencies [6d6f86b]
- Updated dependencies [f1d1f6c]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [cac0f1a]
- Updated dependencies [3c18783]
- Updated dependencies [e336a33]
- Updated dependencies [3452dec]
- Updated dependencies [e47da23]
- Updated dependencies [f0f729e]
- Updated dependencies [1af8253]
- Updated dependencies [be0c0a2]
- Updated dependencies [c54d60c]
- Updated dependencies [101adaf]
- Updated dependencies [6219588]
- Updated dependencies [6cec006]
- Updated dependencies [245afc1]
- Updated dependencies [070e879]
- Updated dependencies [a888c5c]
- Updated dependencies [9ae8291]
- Updated dependencies [4f1de9f]
- Updated dependencies [8c77203]
- Updated dependencies [386891e]
- Updated dependencies [9891065]
- Updated dependencies [870ce55]
- Updated dependencies [c54a23d]
- Updated dependencies [28a1527]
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
- Updated dependencies [d0fbe11]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [767f110]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [e1dac19]
- Updated dependencies [e542831]
- Updated dependencies [3299873]
- Updated dependencies [7d13a33]
- Updated dependencies [44a030b]
- Updated dependencies [21510bb]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [5210acf]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [6ffe37e]
- Updated dependencies [63a470a]
  - @objectstack/spec@18.4.0
  - @objectstack/core@18.4.0
  - @objectstack/metadata-core@18.4.0
  - @objectstack/formula@18.4.0
  - @objectstack/types@18.4.0

## 18.3.0

### Patch Changes

- 9bf6598: feat(mcp): the HTTP MCP runtime bridges a host-injected authoring `ToolRegistry` behind a new `metadata:write` OAuth scope, with door provenance on every call
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A developer driving an MCP client (Claude Code, Claude Desktop, …) against a hosted environment could read and run it over `/api/v1/mcp` but never build in it: `handleHttpRequest` served the data and action tools only, and no OAuth scope existed under which a token could even ask for authoring. This change adds the scope and its first reader.
  
  - **`@objectstack/spec` — `MCP_OAUTH_SCOPE_METADATA_WRITE` (`metadata:write`)** joins `data:read`, `data:write` and `actions:execute` in `MCP_OAUTH_SCOPES`, so the authorization server advertises it and the runtime's up-front scope check admits it. It is a tool-surface grant, not a data grant: `scopesToAgentPermissionSets` maps it alone to the no-object-access floor, and beside a data scope it changes nothing about the data ceiling. **`MCP_OAUTH_SCOPE_CONSENT_COPY`** declares the one-sentence consent copy for every scope (the three existing sentences the Console already renders, plus the new one), keyed by `McpOauthScope` so a scope cannot be added without its sentence.
  - **`@objectstack/mcp` — `handleHttpRequest(request, { authoring })`** accepts an optional `McpAuthoringInjection`: a host's `McpAuthoringToolRegistry` plus the token principal and the environment. Its tools appear in `tools/list` only when the request's `grantedScopes` names `metadata:write`; without the scope they are not registered, so `tools/call` on one is answered exactly as `create_record` is without `data:write` (the SDK's unknown-tool error, one mechanism). The undefined grant of an API key or a session is served no authoring tool: authoring follows the token's consent. Every call into the registry receives a fresh `McpAuthoringToolContext` — `door: 'mcp'` (`MCP_TOOL_DOOR`), `actor.id`, `principal`, `environmentId` — built from the host's inputs alone, so no request header can claim another door, user or environment; the principal (and its `scopes`) is a frozen per-call copy, so a tool that writes into its context taints neither the next call nor the host's object. Tool names are the host's to keep unique: the SDK throws on a duplicate registration (a native name or a repeat within the registry) and the request fails with it. The runtime stays door-agnostic: which tools the host injects is the host's business.
  - **`renderSkillMarkdown({ grantedScopes, authoringTools })`** renders a Build section naming the injected tools, with the build loop (create → verify → draft, a person publishes in the UI) and the switched frontmatter description `OBJECTSTACK_SKILL_DESCRIPTION_WITH_AUTHORING`, only under the same grant; it teaches `describe_object` before a change only when the grant also carries `data:read`, the scope that registers it; every other render is byte-identical to before.
  - **Unchanged.** The stdio transport's `bridgeTools` still calls its registry with one argument; the data and action tools register, refuse and answer as before. New exports: `MCP_TOOL_DOOR`, `grantsAuthoringTools`, and the types `McpToolDoor`, `McpTokenPrincipal`, `McpAuthoringToolContext`, `McpAuthoringToolRegistry`, `McpAuthoringInjection`.
  
  What to do: nothing for an existing host. A host that wants the build door passes `authoring` to `handleHttpRequest` and `grantedScopes` / `authoringTools` to `renderSkill`.
- e5c5035: fix(mcp): `validate_expression` refuses a blank or whitespace-only expression with the save gate's verdict
  
  Clause-②: no
  Metadata-protocol: none
  
  The `validate_expression` MCP tool used to answer `ok: true` for an empty or whitespace-only expression, while saving that same expression is refused with `422 INVALID_METADATA` ("An expression in an evaluated slot needs a non-blank `source` …"). An agent that validated first and then saved was told the expression was fine.
  
  The tool now parses the expression with the same spec input schema the save/build gate uses for the slot (`EvaluatedExpressionInputSchema` for the `formula`, `validation` and `flow_condition` sites, `TemplateExpressionInputSchema` for the `template` site) before it runs the formula checks. When that schema refuses, the tool answers `ok: false` with that schema's own issue: the `code` is the schema's issue code and the `message` is the published sentence (`EVALUATED_EXPRESSION_SOURCE_REQUIRED`, or `TYPED_EXPRESSION_SOURCE_REQUIRED.template` for a template). The fields and functions in scope still come back. A non-blank expression gets the same answer as before.
- bc496bf: fix(mcp): an action on a `sys_*` object whose author exposed it to AI is listed and run over MCP, behind every gate the action already has
  
  Clause-②: yes (widening: MCP `list_actions` / `run_action` / `resume_run` now admit a `sys_*` action that declares `ai.exposed: true`; `McpActionSummary` gains the optional `aiExposed`)
  Metadata-protocol: none
  Ruling-ref: #27681 ruling `6513869839` letter B
  
  MCP refused every action on a `sys_*` object by its object name, ahead of the action's own AI opt-in, so no declaration could open one, while `POST /api/v1/actions/:object/:action` served the same action to the same caller. Now the name refusal yields to the action's own `ai: { exposed: true, description }` (ADR-0011), and to nothing else:
  
  - **Where.** `run_action`, `list_actions` and `resume_run`, in the runtime bridge and in the `@objectstack/mcp` tool layer. An agent that lists sees exactly the system-object actions it may run.
  - **What still runs behind the flag, unchanged.** The ADR-0066 D4 capability gate, the ADR-0126 §8 activation switch, the declared param contract, the `ai.requiresConfirmation` confirmation (428 `ACTION_CONFIRMATION_REQUIRED` without `confirm: true`), the subject load under the caller's row-level security, and for a `type: 'api'` action the target endpoint's own authorization.
  - **No deployment switch.** `allowSystemObjects` keeps its meaning (the tool layer's filter) and opens nothing in the runtime: a `sys_*` action without the declaration stays refused there.
  - **Nothing changes on day one.** No platform `sys_*` action declares an `ai` block, so every one of them stays hidden and refused until its declaration lands.
  - **`McpActionSummary.aiExposed`** (optional) is how a bridge attests the author's opt-in to the tool layer, which never sees the declaration. A bridge that does not set it keeps every `sys_*` action hidden and refused, as before. The runtime bridge sets it on every action it lists.
- d3b0a40: feat(datasource): import objects from an OData datasource's `$metadata` — EDM types map to field types, the key to the id, and navigations to lookups; Studio's datasource page imports several entity sets at once, and MCP gains `list_remote_tables` / `import_object`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **Type matrix (`@objectstack/spec/data`).** `SqlDialect` gains `'odata'`, whose aliases map the EDM primitives (`Edm.String`, `Edm.Int16/32/64`, `Edm.Decimal`, `Edm.Double`, `Edm.Boolean`, `Edm.Date`, `Edm.DateTimeOffset`, `Edm.TimeOfDay`, `Edm.Guid`, `Edm.Binary`, `Edm.Stream`, `Collection(…)`) onto the matrix's canonical types. `Edm.Duration`, the geography / geometry families and a service's own enum or complex types stay unknown, so a draft flags them for review. `Edm.Int64` and `Edm.Decimal` take the same verdict as SQL `bigint` / `numeric` (exact for `number`).
  - **Gate 2 gets looser, for SQL federation too.** `lookup` and `master_detail` are now exact under the `text`, `integer` and `bigint` rows, as they already were under `uuid`: a reference stores the target's id, which on a federated object is the remote key a foreign-key column carries. Before, `isCompatible` refused a lookup over `CustomerID int` or `varchar` as a `type_mismatch` error, so the boot validation (`onMismatch: 'fail'`) refused any federated object that declared one. Nothing that passed before fails now.
  - **Draft (`@objectstack/service-datasource`).** For an OData datasource (the driver reports dialect `odata-4.0`, read as the `odata` vocabulary) `generateObjectDraft` / `importObject` / `refreshCatalog` and the validation map EDM types through that arm. A column whose name is not a snake_case field name drafts as its snake_case spelling with `external.columnMap` carrying the remote name (`CategoryID` → `category_id`); `rename` overrides now land in `columnMap` too, so a renamed field stays bound to its column. A remote table name drafts the same way (`Products` → `products`; a leading capital used to give `_products`). A single-valued navigation becomes a `lookup` on the column its `ReferentialConstraint` names when the constraint references the target's single key and the target is imported on the same datasource (or is the object itself); every other navigation is left out of the draft and named in `review` with its reason — import the target first.
  - **Driver (`@objectstack/driver-odata`).** `introspectSchema()` lists each navigation's `referentialConstraints`.
  - **Studio.** The datasource page's tables tab selects several entity sets and imports them in one go, saving lookup targets before the tables that reference them; the write opt-in is offered only on a datasource that allows writes, and an imported object stays read-only otherwise (single-table dialog included).
  - **MCP.** `list_remote_tables` and `import_object` reach the same `IExternalDatasourceService` calls, registered only for a token whose scopes name `metadata:write`, and refused by the runtime bridge without the capability the REST twins require (`FEDERATION_READ_CAPABILITY` / `FEDERATION_WRITE_CAPABILITY`, now exported from `@objectstack/rest`).
- 776c1d8: fix(runtime): an agent connected over OAuth is refused by name before an api action's forward, and `list_actions` marks such an action instead of the target answering it as anonymous
  
  Clause-②: yes (widening: a listed action gains the optional `unavailable: { code, reason }` member, `McpActionSummary.unavailable`, with the new `McpActionUnavailable` type export; every existing member keeps its value)
  Metadata-protocol: none
  Ruling-ref: #28178 ruling `6540286612`, option B
  
  A same-origin `type: 'api'` action is forwarded by the action doors (MCP `run_action` and `POST /actions/:object/:action`) with the caller's own credentials. An agent connected to MCP over OAuth holds an access token that the platform honours on the MCP endpoint only, so the forward reached every other target as nobody, and the agent got the target's anonymous `401` ("Authentication is required…", "Sign in first") although it had authenticated.
  
  - **Now.** One table of credential kind × target door decides what the forward can carry: an identity route (`/api/v1/auth/…`) accepts a signed-in session only, the MCP endpoint a session, an API key or an OAuth token, every other target a session or an API key. A caller whose credential the target cannot read is refused before the forward with `401` and the standard `UNAUTHENTICATED` code, and a sentence naming the action, its target and what would let it run. Nothing is run.
  - **`list_actions`.** Such an action is still listed, with `unavailable: { code, reason }`: the code and the sentence `run_action` would answer, so an agent can tell its user why it cannot run it.
  - **Same table, earlier lane.** The API-key refusal on an identity route (#28217) is now one cell of that table; its sentence is unchanged, and `list_actions` marks it for an API-key caller too.
  - **Unchanged.** Where an OAuth access token is accepted (the MCP endpoint only), which credentials any target accepts, and every forward the table allows. A server-built forward credential that would let an OAuth agent run these actions is a separate decision (#28367).
- 20dcc07: fix(mcp)!: an `aggregate_records` aggregation entry carries its `filter` to the engine and refuses an undeclared key by name (#28550)
  
  Clause-②: yes (narrowing) — the aggregation entry now accepts `filter` (a widening of the tool's input), and refuses any other undeclared entry key, which it stripped and ignored before (a narrowing).
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key of the metadata protocol is added, removed or re-shaped, and no export or type changes: the MCP tool's input closes an entry it already documented, and the key it now accepts is the engine's own `AggregationNodeSchema.filter`. An undeclared key used to be dropped without effect, so there is nothing for a migration to rewrite; the refusal names the key and, for `where` / `filters` / `conditions` / `as`, the spelling to send. -->
  
  **BREAKING** accept-set narrowing at the MCP `aggregate_records` tool (`@objectstack/mcp`), on both the HTTP and the stdio transport.
  
  - **Before.** Each aggregation entry was a non-strict `{ function, field, alias }`. A per-aggregation `filter` was stripped before the engine was asked, so `{"function":"count","alias":"n","filter":{"status":"active"}}` beside an unfiltered count answered the total twice, while the REST query door answered the filtered count for the same body. Any other unknown entry key was dropped the same way, with no error.
  - **Now.** The entry is built from the engine's `AggregationNodeSchema` members (`function`, `field`, `alias`, `filter`) and is closed. The `filter` is forwarded unchanged to `engine.aggregate`, the path REST uses, so both doors give one answer, including the security middleware's 403 `PERMISSION_DENIED` for a filter on a field the caller cannot read. An undeclared entry key (the retired `distinct` included) is refused by name before anything runs, as an undeclared top-level key already was.
  - **Unchanged.** Entries without a filter answer as before; the REST query door is untouched.
  - **Who sees it.** An MCP client that sent an extra key inside an aggregation entry: the call was answered with that key ignored, and it is now refused naming the key.
  
  **The remedy.** Drop the key, or for a per-aggregation condition send it as the entry's `filter`.
- 36fa4ff: fix(spec)!: an aggregation entry refuses an undeclared key by name on every door, and MCP's `aggregate_records` reads the same refusal (#28609)
  
  Clause-②: no (narrowing) — `AggregationNodeSchema` refuses an entry key it does not declare, which the REST query door stripped and ignored before; no key, value or export is added.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) A query's aggregation entry is a request surface, the client SDK builder's output and the `POST /data/:object/query` body, never stored in stack metadata, so there is no source for a conversion to rewrite (the disposition the spec already records for the retired `distinct` on this same node). No declared key is added, removed or renamed and no export or type changes: an undeclared key used to be dropped without effect and is now refused by name, with `where` / `filters` / `conditions` hinted to `filter` and `as` to `alias`. -->
  
  **BREAKING** accept-set narrowing of a query's aggregation entry (`AggregationNodeSchema`, `@objectstack/spec`), at every door that takes one.
  
  - **Before.** The entry was a plain object, so zod deleted a key it does not declare and the call answered: `POST /api/v1/data/:object/query` with `{"function":"sum","field":"amount","alias":"s","bogusKey":true}` returned 200 and the sum, and an entry `where` meant as the entry's own `filter` computed over every row of the group. The runtime dispatcher's `/data/:object/query` did the same. The MCP tool `aggregate_records` alone refused the key, from its own closed copy of the entry (#28550), so one entry shape got two verdicts depending on the door.
  - **Now.** The node is a `strictObject`. Every door that parses it (REST and the runtime dispatcher through `FindDataRequestSchema`, `EngineAggregateOptionsSchema.aggregations`, and `aggregate_records`, which now takes the node whole instead of its own copy) answers one refusal, word for word: `Unrecognized key(s) on this aggregation entry: KEY.` plus the near-miss hint, at `400 VALIDATION_FAILED` with `fields[]` on REST and as the tool's input error on MCP. Nothing reaches the engine. The retired `distinct` keeps its tombstone sentence on both doors (MCP used to answer it with the generic unknown-key refusal), and `tools/list` now lists `distinct` as a schema no value satisfies (`not: {}`) with its removal text.
  - **Unchanged.** Entries that carry only `function`, `field`, `alias` and `filter` answer as before on every door. This supersedes the #28550 entry's "the REST query door is untouched": it is closed here.
  - **Who sees it.** A REST, dispatcher or in-process caller that sent an extra key inside an aggregation entry: the query was answered with that key ignored, and it is now refused naming the key.
  
  **The remedy.** Drop the key; for a per-aggregation condition send it as the entry's `filter`, and for the result column name use `alias`.
- fc28644: fix(mcp): `validate_expression` refuses the `label()` call the object save door refuses
  
  The object save door refuses a formula whose `label(record.FIELD)` names a field that declares no options (422 `expression-invalid`, code `label-field-no-options`). The MCP `validate_expression` tool judges with the same validator, but the object schema it read carried field names and types only, so it answered `ok: true` for that formula and the agent learned of the refusal at save.
  
  Clause-②: yes (widening) — the published `McpDataBridge` interface gains one optional member, `optionFieldsOf(name)`. A bridge that omits it behaves exactly as before. No tool's input or output shape changes: `describe_object` serves the same projection, and `validate_expression`'s new verdict is an `errors[]` entry with an existing code.
  
  Metadata-protocol: none (nothing a metadata author can write is added, refused or changed in meaning; the door already refused this formula)
  
  - **Now.** On the `formula` site, `validate_expression` hands the validator the object's option-bearing fields (`ExprSchemaHint.optionFields`), so `label(record.first)` on a text field answers `ok: false` with one `label-field-no-options` error naming `first`, in the sentence the door carries.
  - **Unchanged.** `label()` on a field with inline `options`, or bound to a shared `picklist`, reads ok. An unknown field keeps its `unknown-field` refusal and gets no second one. The `validation`, `flow_condition` and `template` sites answer as before: the door judges `label()` targets on a formula field's `expression` only.
  - **How.** Both bridges (the stdio bridge and the runtime's HTTP bridge) answer `optionFieldsOf` from the object `describeObject` reads, the protocol's served object, through `@objectstack/formula`'s `declaresOptions`: on the served object a picklist-bound field already carries its list's resolved `options`.
- b95a856: fix(metadata-protocol,rest,runtime,mcp): the remaining write doors answer a write that landed under a failing roll-up with their own success (#28782)
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: none — no file under `skills/**` teaches what a write door answers when a parent roll-up cannot be recomputed after the write.
  
  When a child write is stored but a parent's roll-up summary cannot be recomputed after it (`ERR_SUMMARY_RECOMPUTE`, "the triggering records WERE written"), #28781 made the REST and dispatcher single-record doors answer the write's own success. The other write doors now do the same, each with the success answer it already publishes — no new code, member, status or header:
  
  - **Public form submit** (`POST /forms/:slug/submit`): `201 { id, fields? }` instead of `500`.
  - **`createMany`** and **clone**: `201` with their usual body instead of `500`. `createManyData` and `cloneData` attach the answer to the refusal the way `createData` does, so a caller that does not read it still gets the refusal.
  - **Per-object `batch`, `updateMany`, `deleteMany`** (non-atomic): a stored row is a `success` row built from the refusal's `written`, and the loop goes on to the next row. Before, the row came back `success: false` with the refusal and every later row was not attempted, so a client retrying the failed rows duplicated the stored one. An **atomic** batch is unchanged: the refusal is raised inside its transaction, the batch rolls back, and nothing landed.
  - **`callData`'s ObjectQL fallback** (a host with no `protocol` service): its create, update and delete arms attach their answer to the refusal, so the dispatcher's `/data` door answers it.
  - **MCP `create_record`**: answers the create on both bridges. The runtime bridge relays the protocol's attached answer, and the stdio bridge builds its own.
  
  The stale summary column is logged at `error` once per field per process, with the fix, as on the single-record doors. A refusal before the write (validation, permission, constraint) answers exactly as before. The import runner and seed loader are untouched.
- 3b920f6: fix(mcp): `update_record` and `delete_record` answer a write that landed under a failing roll-up with their own success (#28844)
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: none — no file under `skills/**` teaches what an MCP write tool answers when a parent roll-up cannot be recomputed after the write.
  
  When a child update or delete is applied but a parent's roll-up summary cannot be recomputed after it (`ERR_SUMMARY_RECOMPUTE`, "the triggering records WERE written"), the MCP `update_record` and `delete_record` tools now answer the success result they already publish, the way #28782 made `create_record` answer: `{ object, id, record }` for an update and `{ object, id, success: true }` for a delete, instead of an `isError` result that told an agent its write failed and invited it to apply it again. No new code, member or shape.
  
  - **Runtime bridge**: the tools relay the answer the protocol's `updateData` / `deleteData` already attach to the refusal (#28781).
  - **stdio bridge**: `update` and `remove` attach their own answer to the refusal, as its `create` does.
  
  The stale summary column is logged at `error` once per field per process, with the fix. A refusal before the write (validation, permission, not found, exposure) answers exactly as before. `run_action` is unchanged.
- 0b99747: fix(runtime,mcp): a declarative update action whose write landed under a failing roll-up answers its own success at both action doors (#28856)
  
  Clause-②: no
  Metadata-protocol: none
  Skills-docs: none — no file under `skills/**` teaches what an action door answers when a parent roll-up cannot be recomputed after the action's write.
  
  When a declarative update action (`operation: 'update'`) writes its record but a parent's roll-up summary cannot be recomputed after it (`ERR_SUMMARY_RECOMPUTE`, "the triggering records WERE written"), the action now answers the result it answers when the recompute succeeds, instead of an error that invited the caller to run the action again. No new code, member, status or shape:
  
  - **REST** `POST /actions/:object/:action/:id`: `200` with the declarative result (`{ operation, object, id, record, undo? }`).
  - **MCP `run_action`**: the usual `{ ok, action, objectName, recordId, result }`.
  - The action's invocation audit row records `succeeded`, the outcome the door answers.
  
  The runtime composes the action's result once and attaches it to the refusal through the existing carrier; each door relays it. The stale summary column is logged at `error` once per field per process. A refusal before the write answers exactly as before. Other action kinds: an `api` action's forward already lands on a data door that answers success, and a `flow` action's record nodes and a script or body action's own writes answer a landed write's success since #28861.
- 31670f5: Clause-②: no
  Metadata-protocol: none
  
  The stdio MCP server lists `agent_prompt` only on a boot that registers at least one agent. A boot with no agent, which is every open-framework boot, used to list it anyway. Its `agentName` argument suggested `"ask"` and `"build"`, and every `prompts/get` came back as a successful prompt whose one message read `Error: Agent "ask" not found`, which an MCP client passes to its model as instructions. On such a boot the prompt is now left out of `prompts/list`, a get on it is the protocol's own unknown-prompt error, and the boot log says once why. On a boot with agents nothing changes for a client: the prompt is listed, its argument suggests names the boot actually holds, and a miss still answers `Error: Agent "X" not found`. If the agent metadata cannot be fully read at boot, the prompt stays listed, because an outage is not proof that no agent exists. Its argument then suggests no names.
- 1b22286: fix(mcp): a request with malformed params answers JSON-RPC -32602 Invalid params naming the param, not -32603 Internal error with a raw Zod issue list
  
  Clause-②: no
  Metadata-protocol: none
  
  An MCP request whose `params` fail the method's request schema (`prompts/get` with no `name`, `tools/call` with `{}`, `prompts/get` with `"name": 42`) used to answer `-32603 Internal error` whose message was the serialised Zod issue array: the client was told the server failed, and an agent that retries on Internal error kept retrying a request that could never succeed. It now answers `-32602 Invalid params` with one sentence per problem, such as `params.name is required` or `params.name must be a string`. The same requests stay refused; only the error class and the message change. Both transports (Streamable HTTP and stdio) build their server through one seam, so the answer is the same on either and for every method, including the ones the SDK installs itself (`initialize`). A tool's own argument check (for example `validate_expression` with an unknown `site`) keeps its answer, and an error raised inside a handler keeps its own code.
- b388cfe: fix(objectql)!: the engine refuses filtering, sorting, grouping and aggregating on an `internal: true` field for every caller but a system context
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and nothing an author writes is refused: the `internal: true` flag is read as before. The narrowing is a runtime one, on reads made as a user: a query that evaluates a flagged field answers 400 INVALID_FIELD from the engine itself, with the data door's sentence. The published type change adds a member to the `objectql` slot contract and is satisfied by the one implementer, ObjectQL. There is nothing for `objectstack migrate meta` to rewrite and no tombstone; the remedy is the refusal's own sentence (use another field), or running the server's own read as a system context. -->
  Skills-docs: updated here — `content/docs/permissions/system-context.mdx` (row 18e: the engine's read path) and `content/docs/api/error-catalog.mdx` (`INVALID_FIELD`) state who is refused and who is served; no file under `skills/**` teaches filtering on an `internal: true` field, so no skill line changes.
  
  **BREAKING** for one shape only: server code that reads the engine as a user (not as a system context) and filters, sorts, groups or aggregates on a field declared `internal: true`.
  
  - FROM: the engine ran such a read.
  - TO: the engine refuses it with the data door's `400 INVALID_FIELD`, naming the object, the field and the position, before anything is read. A read made as a system context (`isSystem: true`) is served as before, and the flagged column is still never returned on a row.
  
  What to do: run a server-side lookup that matches on a flagged field as a system context, or match on another field.
  
  - **`@objectstack/objectql`**: the `internal: true` evaluate refusal is defined once, in the engine. `find`, `findOne`, `count` and `aggregate` apply it to every caller but a system context, in every position the data door judges: a filter (including a relation hop and a `$field` comparand), a sort, a group key, an aggregation operand and an aggregation's own filter, and the same positions inside `expand`. `ObjectQL#assertNoInternalFieldEvaluated` answers the same question for any caller, for a door that judges before it reads.
  - **`@objectstack/spec`**: new types on the `objectql` slot contract: `QueryEvaluationGate`, `InternalFieldEvaluationQuery` and `InternalFieldEvaluationOptions`. `IObjectQLEngine` extends `QueryEvaluationGate`.
  - **`@objectstack/metadata-protocol`**: the data door asks the engine's refusal instead of keeping its own copy. Its answers are unchanged.
  - **`@objectstack/runtime`**: the HTTP MCP data bridge asks the engine's refusal directly. Its answers are the data door's.
  - **`@objectstack/mcp`**: the stdio data bridge's own copy of the refusal is retired in favour of the engine's. Its answers are the data door's.
  
  The level is patch rather than the minor a new spec type would take: the changeset gate refuses `minor` beside `Metadata-protocol: none`, and nothing an author writes is refused.
- 64646ae: fix(rest,runtime)!: seeing a datasource's remote structure needs the read capability on every route, writes included
  
  Clause-②: yes (narrowing) — `POST /api/v1/datasources/:name/external/refresh-catalog` and `POST /api/v1/datasources/:name/external/tables/:remote/import`, and the MCP `import_object` tool, now require `manage_platform_settings` as well as `manage_metadata`; `@objectstack/rest` adds two exports, `federationCapabilityRefusal` and the type `FederationCallKind`.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, no stored row or authorable spelling moves, and no export is removed or narrowed: two exports are added, and the federation family's two write doors and the MCP import tool ask one more platform capability of the caller. The remedy is a grant on the caller's permission set, never a rewrite of a package source or a stored row, so there is nothing for `objectstack migrate meta` to rewrite and no tombstone. -->
  
  **BREAKING** accept-set narrowing on two published HTTP doors and one MCP tool. Maintainer ruling, 2026-11-03 (verbatim: 「两个写接口同时要求读权限 (Recommended)」).
  
  - **The rule.** Seeing a datasource's remote structure needs the read capability, `manage_platform_settings`, on every route of the federation family, writes included. The two writes answer with that structure (the refresh with the catalog snapshot, the import with the definition it generated), so each requires the read capability AND the write capability, `manage_metadata`. The three read routes are unchanged.
  - **Before.** The refresh and the import required `manage_metadata` only.
  - **Now.** They require `manage_metadata` and `manage_platform_settings`. A caller holding `manage_metadata` without `manage_platform_settings` is refused with the read routes' own answer: `403 PERMISSION_DENIED`, the message naming `manage_platform_settings`. A caller holding neither is told both capabilities in one answer. The refusal comes before the service is looked up, so a refused import saves nothing.
  - **MCP.** `import_object` asks the same rule, through the same function. A connection whose user holds `manage_metadata` without `manage_platform_settings` can pass neither federation call now, so `tools/list` omits `list_remote_tables` and `import_object` for it, as it already did for a connection holding neither capability.
  - **One rule, one place.** `federationCapabilityRefusal(kind, held)` (`@objectstack/rest`) is the family's capability decision: the REST routes and the MCP bridge both call it, so no door admits a caller another refuses.
  - **Who sees it.** A credential (session, `sys_api_key`, or an MCP connection) whose permission sets grant `manage_metadata` without `manage_platform_settings` and that calls `datasources.external.refreshCatalog`, `datasources.external.importObject` or the MCP `import_object` tool. The shipped `admin_full_access` set grants both, so a stock administrator is unaffected; a purpose-built set is the case to check. Studio's datasource page already required `manage_platform_settings` to list and draft remote tables, so its import flow is unchanged.
  
  **The remedy.** Grant `manage_platform_settings` to the calling credential's permission set, beside `manage_metadata`.
- 04b1402: harden(data): changing an API key through the data door requires a signed-in session
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  Skills-docs: none — no file under `skills/**` names `sys_api_key` or teaches managing a key with an API key, and the docs teach key revocation and rotation from the API Keys list (`content/docs/ai/connect-mcp.mdx`, `content/docs/api/error-catalog.mdx`), a signed-in surface; every taught use stays true.
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, export or stored shape is removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is a runtime write door: the data doors stop taking writes to `sys_api_key` from a caller an API key authenticated, and the remedy is to make the same change from a signed-in session, never a rewrite of anyone's code or metadata. No exported declaration is removed or narrowed; four names are added to `@objectstack/core`'s entry (the widening this changeset's `yes` declares); all four packages publish; no ADR-0087 id is named or touched. -->
  
  **BREAKING** (an accept-set narrowing).
  
  Managing API keys is a signed-in-session act on every data door, as minting one through `POST /api/v1/keys` is. An API key keeps acting as its owner for data, automation and MCP.
  
  **FROM.** The data doors judged a write to `sys_api_key` by the row and column rules alone, whichever credential authenticated the caller.
  
  **TO.** A write to `sys_api_key` from a caller an API key authenticated is refused `403 PERMISSION_DENIED`, and nothing is written, on the REST data routes (`/api/v1/data/sys_api_key`, the bulk routes and the cross-object `POST /api/v1/batch`), on the runtime dispatcher's data faces (`/data`, the `/mcp` HTTP tools, the action doors) and on the stdio MCP transport's `create_record`, `update_record` and `delete_record` tools, whose principal is always the configured `OS_MCP_STDIO_API_KEY`. The message tells the caller to sign in and manage the key from the API Keys page.
  
  - **Who is affected.** Only a script, integration or agent that changed `sys_api_key` rows through one of those doors while authenticated with an API key. **Fix:** make the change signed in, from the API Keys list (Account → Developer), or with a session cookie or session bearer token.
  - **What does not change.** A signed-in session manages its own keys from the list as before, and the existing rule on who restores a key a forced password reset revoked is unchanged. Reading `sys_api_key` is unchanged on every door. System-context writes (the mint, the last-used stamp, the forced reset) are untouched. An operation the object does not expose keeps its `405 OBJECT_API_METHOD_NOT_ALLOWED`.
  - **Where it is decided.** One rule, `apiKeyManagementCredentialRefusal`, added to `@objectstack/core`'s entry with `API_KEY_MANAGEMENT_READ_OPERATIONS`, `API_KEY_MANAGEMENT_SESSION_REQUIRED_MESSAGE` and the type `ApiKeyManagementCredentialInput`, asked beside each door's exposure gate. The REST and dispatcher doors read which credential authenticated the request from the shared request resolver (`onAdmission`); the stdio transport's credential is its API key by construction. The `ExecutionContext` shape is unchanged.
  - **Embedders calling `HttpDispatcher` data handlers directly.** The rule is positive on the credential: a context with no `admission` keeps today's answer.
- b48eeb1: fix(mcp,runtime)!: the MCP data tools refuse to filter, sort, group or aggregate on a field declared `internal: true`, with the data door's own 400 INVALID_FIELD, on the stdio transport and on the HTTP bridge's aggregate_records
  
  Clause-②: no (narrowing) — the MCP stdio transport's `query_records` and `aggregate_records`, and the HTTP MCP bridge's `aggregate_records`, refuse a query that evaluates a field declared `internal: true`, which they served before. Nothing is widened.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no metadata an author writes changes meaning: a query position the REST data door already refuses is now refused by the MCP data tools too, with the door's own refusal. The fix for a caller is to query another field, which the refusal says; there is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING** accept-set narrowing at the MCP data tools (`@objectstack/mcp`, `@objectstack/runtime`), on the gate the data door already applies (`@objectstack/metadata-protocol`).
  
  - **Before.** A field declared `internal: true` was omitted from every row on every door, and the REST data door (and the HTTP bridge's `query_records`, which reaches it) refused to evaluate one: `400 INVALID_FIELD`. Three MCP mouths hand a caller's query to the engine without reaching that door, and evaluated it: the stdio transport's `query_records` answered a `where` on such a field (`$eq`, `$startsWith`, any operator) and an `orderBy` by it; the stdio transport's `aggregate_records` and the HTTP bridge's `aggregate_records` answered a `where` or an aggregation's own `filter` on it. A group key or an aggregation operand on it was refused by the engine there, in the engine's words.
  - **Now.** Each of the three asks the data door's gate (`assertNoInternalFieldEvaluated`, now public on the protocol service) before the engine, for every principal, administrators included, and answers what the door answers for the same query: `400 INVALID_FIELD`, naming the object, the field and the position, in the door's sentence. On MCP the tool result carries that `code`, `status` and message. No row is read.
  - **Unchanged.** A query over ordinary fields is served as before; the flagged field is still omitted from every row; a field the caller may not read is still the security middleware's `403 PERMISSION_DENIED`. The engine's privileged lookups that match on such a field (key, token and share-link verification) do not pass through these doors and are untouched. A host that registers no protocol service has no data door for these tools to agree with and serves them as before.
  - **Who sees it.** An MCP client that filters, sorts, groups or aggregates on a field its object declares `internal: true`. The built-in objects that declare one are platform `sys_*` objects, which the MCP data tools refuse by default (`allowSystemObjects`); where a host serves them, the same refusal now applies.
  
  **The remedy.** Filter, sort, group and aggregate on another field. A field that must be queryable is not one to declare `internal: true`.
- Updated dependencies [ea025d3]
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
- Updated dependencies [d9bf777]
- Updated dependencies [bb91ae8]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [76a1275]
- Updated dependencies [13e85be]
- Updated dependencies [13dc413]
- Updated dependencies [eab4bba]
- Updated dependencies [e438a55]
- Updated dependencies [2205863]
- Updated dependencies [2205863]
- Updated dependencies [dabe771]
- Updated dependencies [9fab076]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [ef7067f]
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
- Updated dependencies [5aad4e0]
- Updated dependencies [81b4599]
- Updated dependencies [c13ef04]
- Updated dependencies [6eaf404]
- Updated dependencies [79ed6f7]
- Updated dependencies [40320f1]
- Updated dependencies [40320f1]
- Updated dependencies [49d652e]
- Updated dependencies [c13ef04]
- Updated dependencies [685d9f3]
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
- Updated dependencies [d4ff1a0]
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
- Updated dependencies [1ed3360]
- Updated dependencies [73b7270]
- Updated dependencies [6762dd9]
- Updated dependencies [556f323]
- Updated dependencies [b445807]
- Updated dependencies [b445807]
- Updated dependencies [6abcb72]
- Updated dependencies [7735d1d]
- Updated dependencies [7739573]
- Updated dependencies [bc4c963]
- Updated dependencies [86edcaf]
- Updated dependencies [ad3a640]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [4fa4f2c]
- Updated dependencies [76b4ae4]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [fbb8bec]
- Updated dependencies [f557d90]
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
- Updated dependencies [9cbe507]
- Updated dependencies [2695de7]
- Updated dependencies [0a4b0fb]
- Updated dependencies [b373263]
- Updated dependencies [d3b0a40]
- Updated dependencies [ed8b237]
- Updated dependencies [a68430a]
- Updated dependencies [6da8c3c]
- Updated dependencies [1ea3fe9]
- Updated dependencies [3e0fd7a]
- Updated dependencies [f552fa8]
- Updated dependencies [dc4755c]
- Updated dependencies [0a52b7d]
- Updated dependencies [4793aa4]
- Updated dependencies [c946cb9]
- Updated dependencies [3a054cb]
- Updated dependencies [f934a41]
- Updated dependencies [00c9a0b]
- Updated dependencies [0c64014]
- Updated dependencies [a7bdac4]
- Updated dependencies [c3842ac]
- Updated dependencies [916531a]
- Updated dependencies [d85ff19]
- Updated dependencies [7e3822c]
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
- Updated dependencies [86fb645]
- Updated dependencies [c16040d]
- Updated dependencies [1617b7f]
- Updated dependencies [b399cb8]
- Updated dependencies [a9782b3]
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
- Updated dependencies [bf03ebb]
- Updated dependencies [2c3574c]
- Updated dependencies [1335c6b]
- Updated dependencies [bdb19ca]
- Updated dependencies [d8c611d]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [2ac698b]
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
- Updated dependencies [bb82da1]
- Updated dependencies [85ea12f]
- Updated dependencies [85f7a0d]
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [4138ce8]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [20f052d]
- Updated dependencies [9467a1b]
- Updated dependencies [8b65633]
- Updated dependencies [c268b72]
- Updated dependencies [d68d129]
- Updated dependencies [bd68248]
- Updated dependencies [f72bc9e]
- Updated dependencies [a20dcae]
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
- Updated dependencies [4b8cbe2]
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
- Updated dependencies [9bdfe37]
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
- Updated dependencies [601832b]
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
- Updated dependencies [04b1402]
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [cfd237f]
  - @objectstack/spec@18.3.0
  - @objectstack/core@18.3.0
  - @objectstack/formula@18.3.0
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
- 7cd2ebf: fix(deps): the declared `zod` floor moves to `^4.6.6`, past GHSA-mrhx-c7xc-m3w5, and `postal-mime` and `nodemailer` move to their patched releases
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`zod` `^4.6.5` → `^4.6.6`** in every package that depends on it. zod 4.6.5 and earlier can exhaust memory validating an oversized array against an array schema with no length limit ([GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)). 4.6.6 also changed zod's `v4/core` type declarations, so a project that had already moved its own zod to 4.6.6 or later could get a second, older zod under these packages whose types do not assign to its own; with both ranges at `^4.6.6` the two can resolve to one copy. If your project pins zod below 4.6.6, raise it to `^4.6.6`.
  - **`@objectstack/service-mailbox`: `postal-mime` `^4.0.5` → `^4.0.8`.** Decoding a header made of many joined RFC 2047 encoded words took quadratic time, so one crafted message could block the event loop for seconds ([GHSA-f2hq-32vh-53cc](https://github.com/advisories/GHSA-f2hq-32vh-53cc)).
  - **`@objectstack/plugin-email`: `nodemailer` `^10.0.2` → `^10.1.4`**, for three moderate advisories fixed in 10.1.4 (GHSA-8c8m-p3m8-cjg8, GHSA-m943-m63m-w62w, GHSA-85x2-q946-cp5h).
  
  No API, schema or behaviour of these packages changes. The generated spec artifacts (JSON schemas, API surface, declaration map) are identical under zod 4.6.7.
- bb85f5f: fix(mcp,runtime)!: the stateless `/api/v1/mcp` surface answers `GET` and `DELETE` with `405` and `Allow: POST`, so an MCP client stops re-opening a GET stream that ends at once
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) A transport verb answer on the MCP HTTP surface: no key of any metadata schema is removed, renamed or re-shaped, no export, type or error code is removed or renamed, and the 405 body is the MCP SDK transport's own. There is nothing for `objectstack migrate meta` to rewrite and no tombstone. -->
  
  **BREAKING** accept-set narrowing at the MCP HTTP transport (`MCPServerRuntime.handleHttpRequest`, `@objectstack/mcp`), and on the standalone server's `/api/v1/mcp` route (`createDispatcherPlugin`, `@objectstack/runtime`).
  
  - **Before.** The transport is stateless (no session id) and closes its per-request server when the request ends. A `GET` still reached the SDK's stream handler, which answered `200 text/event-stream` and then lost the stream when the server closed. An MCP client reads a GET stream that ends as a dropped connection and opens another one: claude-code re-opened it 2–3 times a second for as long as a session stayed connected. A `DELETE` answered `200` and ended nothing, because no session exists. Every other verb answered `405` with `Allow: GET, POST, DELETE`.
  - **Now.** Every verb but `POST` that reaches the transport (`OPTIONS` with CORS off; with CORS on the CORS middleware's `204` answers first on both doors) answers `405` with `Allow: POST` and the JSON-RPC body `{"jsonrpc":"2.0","error":{"code":-32000,"message":"Method not allowed."},"id":null}`, before a server is built. This is the Streamable HTTP transport's answer for a server that offers no GET stream and does not end sessions. The MCP SDK client treats a `405` on GET as "no stream offered" and does not retry it.
  - **The standalone server.** `createDispatcherPlugin` mounts `/api/v1/mcp` for `GET`, `POST` and `DELETE`, and now also declares it a path whose domain decides every verb (the declaration `/mcp/skill` and `/keys` already carry). Before, a `PUT`, a `PATCH` or an `OPTIONS` with CORS off matched no route there and the HTTP adapter answered it itself: `405` with `Allow: DELETE, GET, HEAD, POST` and a `METHOD_NOT_ALLOWED` envelope, to an anonymous caller too. Now those verbs reach the dispatcher like the mounted ones: an anonymous caller gets `401`, a signed-in one the transport's `405` with `Allow: POST`. A `createHonoApp` host already handed every verb to the dispatcher, so both doors now answer every verb alike.
  - **Unchanged.** `POST` (JSON-RPC: `initialize`, `tools/list`, `tools/call`, …) answers exactly as before. An anonymous caller is refused `401` before any verb answer, on every verb and on both doors.
  - **Who sees it.** A client that opens the GET stream on `/api/v1/mcp` now gets `405` instead of a `200` stream that ends at once. Nothing was ever sent on that stream. On the standalone server, an anonymous `PUT`, `PATCH` or `OPTIONS` (CORS off; with CORS on the CORS middleware's `204` answers `OPTIONS` first on both doors) on `/api/v1/mcp` now gets `401` instead of `405`.
  
  **The remedy.** None needed for an MCP client: it stops opening the stream. A probe or health check that read `GET /api/v1/mcp` as `200` should send a `POST initialize` instead.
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
- Updated dependencies [fc4ac58]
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
- Updated dependencies [7cd2ebf]
- Updated dependencies [4bcc4df]
- Updated dependencies [47af3dd]
- Updated dependencies [073f08b]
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
- Updated dependencies [be78977]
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
- Updated dependencies [1af2cea]
- Updated dependencies [8061f33]
- Updated dependencies [617f27e]
- Updated dependencies [b029c90]
- Updated dependencies [495fa07]
- Updated dependencies [876aa27]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [14b5597]
- Updated dependencies [4548ba3]
- Updated dependencies [6a2866a]
- Updated dependencies [3a2d38c]
- Updated dependencies [17f8217]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/core@18.2.0
  - @objectstack/types@18.2.0
  - @objectstack/spec@18.2.0
  - @objectstack/formula@18.2.0

## 18.1.0

### Patch Changes

- 8010b64: fix(mcp)!: the stdio data bridge reads objects from the protocol's merged view, so `list_objects` and `describe_object` see every object `GET /api/v1/meta/object` lists, a package object declared `apiEnabled: false` is refused by every data verb, and so is every object of a disabled package (`404 OBJECT_PACKAGE_DISABLED`)
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, and no exported declaration is removed or narrowed, so there is nothing for `objectstack migrate meta` to rewrite. What changes is which definition the stdio MCP transport consults: its object discovery and its API-exposure gate now read the protocol's merged view, the definition REST and the `/mcp` HTTP bridge already serve and enforce, instead of the metadata service's copy. An object's own `enable.apiEnabled` / `enable.apiMethods` declaration is now enforced where it was not read; the remedy is the declaration the author already wrote, never a rewrite of a package source or a stored row. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (the stdio data verbs' accept set narrows to the object's own declaration), shipped as `patch`: it changes which requests the stdio transport serves, not what a metadata author can write.
  
  The long-lived stdio MCP server (`objectstack mcp`, `OS_MCP_STDIO_ENABLED`) answered `list_objects` and `describe_object` from the `metadata` service, and gated its data verbs and its record resource on the same service's copy of the object. That service holds a copy of an object only where something put one there. On a kernel with an `environmentId` (`os dev`, `os serve`, `os start`, and the cloud single-environment runtime) nothing copies the objects a package registers during the boot. So `list_objects` answered `{ objects: [], totalCount: 0 }` for such a package, `describe_object` answered "not found" for each of its objects, and the gate read the missing copy as "no declaration" and served them. REST and the `/mcp` HTTP bridge listed and refused the same objects.
  
  - **Before.** On that kernel, an object a package registered during the boot was missing from `list_objects` and answered `Object "NAME" not found` by `describe_object` and `validate_expression`. Declared `apiEnabled: false`, it was served by `query_records`, `get_record`, `aggregate_records` and the `objectstack://objects/NAME/records/ID` resource, and `create_record`, `update_record` and `delete_record` reached the store. Its `internal: true` fields were echoed in the `create_record` and `update_record` responses.
  - **Now.** `list_objects` and `describe_object` answer from the listing `GET /api/v1/meta/object` serves. Every data verb and the record resource refuse such an object `404 OBJECT_API_DISABLED`, or `405 OBJECT_API_METHOD_NOT_ALLOWED` for a verb its `apiMethods` leaves out, as `RestServer` and the HTTP bridge do. Its `internal: true` fields are omitted from the write responses, and its nested-relation conditions are gated on their targets.
  - **Also changed.** A disabled package's objects, where the `metadata` service still held a copy, were listed and described; they are now omitted, as REST omits them. Every data verb and the record resource now refuse a disabled package's object `404 OBJECT_PACKAGE_DISABLED`, whatever the object declares: before, the stdio transport served it on every verb, because each verb asks the engine and never the protocol. When the metadata store cannot be read, `list_objects` and `describe_object` answer the store's `503 SERVICE_UNAVAILABLE`, as `GET /api/v1/meta/object` does, instead of the `metadata` service's listing.
  - **Unchanged.** Objects that already had a copy (every object on a kernel without an `environmentId`, a marketplace install on any kernel, and a runtime-authored object) are listed and gated as before. A host with no `protocol` service, or one without the merged reads, keeps reading the `metadata` service. If the protocol's by-name read fails, the gate judges the `metadata` service's copy, as it did before.
  - **What to do.** Nothing, if the declarations say what you mean. A stdio client that relied on reaching an object declared `apiEnabled: false` was relying on the defect: set `enable.apiEnabled` (or `enable.apiMethods`) on the object to the exposure you want. A stdio client that read a disabled package's objects was relying on the same kind of defect: re-enable the package to restore access, as REST says.
- 72fad92: fix(mcp)!: the `objectstack://objects` resources read the stdio transport's merged object view, so they list and describe every object `list_objects` and `describe_object` answer, and omit a disabled package's objects as those tools do
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, and no exported declaration is removed or narrowed, so there is nothing for `objectstack migrate meta` to rewrite. What changes is which definition the stdio MCP transport's two object resources read: the protocol's merged listing, the one its `list_objects` / `describe_object` tools and `GET /api/v1/meta/object` already serve, instead of the metadata service's copy. No published signature moves: `MCPServerRuntime.bridgeResources` keeps its two parameters, and the view reaches it through a package-internal function `index.ts` does not publish. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (the object resources stop serving a disabled package's objects), shipped as `patch`: it changes which reads the stdio transport answers, not what a metadata author can write.
  
  The long-lived stdio MCP server (`objectstack mcp`, `OS_MCP_STDIO_ENABLED`) answered `resources/read` of `objectstack://objects` and `objectstack://objects/NAME` from the `metadata` service. That service holds a copy of an object only where something put one there. On a kernel with an `environmentId` (`os dev`, `os serve`, `os start`, and the cloud single-environment runtime) nothing copies the objects a package registers during the boot. So `objectstack://objects` answered `{ objects: [], totalCount: 0 }` for such a package and `objectstack://objects/NAME` answered `404 RESOURCE_NOT_FOUND` for each of its objects, while `list_objects` and `describe_object` listed and described them.
  
  - **Before.** On that kernel, an object a package registered during the boot was missing from `objectstack://objects`, and `objectstack://objects/NAME` answered `{ error: 'Object "NAME" not found', code: 'RESOURCE_NOT_FOUND', status: 404 }` for it.
  - **Now.** Both resources read the view `list_objects` and `describe_object` answer from: the protocol's merged listing, the one `GET /api/v1/meta/object` serves. `objectstack://objects/NAME` answers the same body `describe_object` answers for that name.
  - **Also changed.** A disabled package's objects, where the `metadata` service still held a copy, were listed by `objectstack://objects` and described by `objectstack://objects/NAME`. They are now omitted, and `objectstack://objects/NAME` answers `404 RESOURCE_NOT_FOUND` for them, as `describe_object` answers "not found". When the protocol's merged listing throws, both resource reads fail with that error, as `list_objects` does, instead of answering the `metadata` service's listing.
  - **Unchanged.** Objects that already had a copy (every object on a kernel without an `environmentId`, a marketplace install on any kernel, and a runtime-authored object) are listed and described as before. The completeness verdict is still the `metadata` service's: a loader outage still withholds `totalCount` and answers `partial: true`, and a miss during an outage still answers `503 SERVICE_UNAVAILABLE`. A host with no `protocol` service, or one without the merged listing, keeps reading the `metadata` service. A host that calls `MCPServerRuntime.bridgeResources` itself reads the `metadata` service as before.
  - **What to do.** Nothing. A stdio client that read a disabled package's object through these resources was reading a stale copy the rest of the platform no longer serves: re-enable the package to restore it, as REST says.
- 4374f3c: fix(cli,mcp): `os dev`'s boot banner and the served SKILL.md name the MCP server the same way
  
  Clause-②: no
  Metadata-protocol: none
  
  `os dev`'s "connect a coding agent" block printed `claude mcp add --transport http FOLDER URL`, where FOLDER was the basename of the directory `os dev` ran in. The served `SKILL.md` (`GET /api/v1/mcp/skill`) and the console's Connect an Agent snippets name the server `objectstack`. So one endpoint ended up in an agent's config under two names, depending on which instructions were followed.
  
  Both producers now read one exported constant, `OBJECTSTACK_MCP_SERVER_NAME` (`'objectstack'`), from `@objectstack/mcp`. The banner's `Connect` row prints `claude mcp add --transport http objectstack URL`. If you registered the server under the folder name from an earlier banner, that entry keeps working. Remove it with `claude mcp remove FOLDER` if you also added it as `objectstack`.
  
  `printMcpConnectHint` no longer takes a `name` option.
- Updated dependencies [448374d]
- Updated dependencies [94842ba]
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
- Updated dependencies [644e4b2]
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
- Updated dependencies [dfe60e3]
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
- Updated dependencies [8dfd126]
- Updated dependencies [bda53bb]
- Updated dependencies [b964ea1]
- Updated dependencies [4395cbc]
- Updated dependencies [9019af9]
- Updated dependencies [45f9962]
- Updated dependencies [e5eab06]
- Updated dependencies [dc532e8]
- Updated dependencies [d196748]
- Updated dependencies [9d96b2b]
- Updated dependencies [5f30f00]
- Updated dependencies [7db1697]
- Updated dependencies [f5b6b3f]
- Updated dependencies [f4112a7]
- Updated dependencies [db1c7cc]
- Updated dependencies [303aef0]
- Updated dependencies [b3034ee]
- Updated dependencies [d12e650]
- Updated dependencies [830a63a]
- Updated dependencies [1000cc7]
- Updated dependencies [bdf762c]
- Updated dependencies [27b3f1f]
- Updated dependencies [7c68b10]
- Updated dependencies [915e940]
- Updated dependencies [025f6de]
- Updated dependencies [9f39094]
  - @objectstack/spec@18.1.0
  - @objectstack/core@18.1.0
  - @objectstack/formula@18.1.0
  - @objectstack/types@18.1.0

## 18.0.0

### Minor Changes

- c4e7fa5: fix(mcp)!: on the stdio transport, a nested-relation filter condition asks the related object its declared exposure, and is refused when that object does not serve `list` (#22777)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, export or stored shape is removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is one runtime read position on one transport: the MCP stdio data bridge stops evaluating a filter condition on a lookup's target object whose existing `enable` declaration already refuses a query of it on every data door, and the remedy is a filter the caller can already write. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and no exported declaration is removed or narrowed (not runtime-interface-only or type-surface-only). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  A nested-relation filter condition, `{ <lookup>: { <field of the related object>: … } }`, is evaluated on the RELATED object: the engine queries that object for the matching records and keeps the source rows that point at one.
  
  **FROM.** On the MCP stdio transport (`OS_MCP_STDIO_API_KEY`), the `query_records` and `aggregate_records` tools judged only the object they address against its `enable` block, so such a condition in `where` was evaluated whatever the related object's `enable` block declared — including a related object those same tools refuse when it is addressed.
  
  **TO.** The stdio data bridge asks each condition's related object the same exposure gate it applies to an addressed object, for `list` (the operation a query of that object is judged as), before the engine is asked. A related object the gate does not serve refuses the call with the bridge's existing exposure refusal, the one an addressed object gets:
  
  - `enable.apiEnabled: false` → `OBJECT_API_DISABLED` (404).
  - an `enable.apiMethods` whitelist without `list` (for example `['get']`, `['create']` or the deny-all `[]`) → `OBJECT_API_METHOD_NOT_ALLOWED` (405), with the effective operation set.
  
  The tool's error text names the related object and the condition's position (`where.<lookup>`), with the remedy. It applies at the top level and under `$and` / `$or` / `$not`. The generic data door has given the same answer for the same condition since #22737.
  
  **Migration.** Filter on the lookup's stored id (`{ <lookup>: '<id>' }` or `{ <lookup>: { $in: [...] } }`), which is the source object's own column, or remove the condition. To keep the condition, declare `list` on the related object's `enable.apiMethods`.
  
  **Bindings.**
  
  - **Refused, not withheld.** Dropping a condition would widen the result.
  - **One decision, one walk.** The gate is the one the bridge already applies to an addressed object, and the conditions are found by `relationConditionSites` from `@objectstack/core`, the walk the data door uses.
  - **The engine is untouched.** A flow's or a hook's own query calls the engine directly and never passes this bridge.
  - **No new error code.**
- 1d79556: feat(spec,core,runtime,plugin-auth)!: API keys get a lifecycle: a 90-day default expiry, a one-year ceiling, a 90-day inactivity expiry, a one-year grace for keys created with none, and distinct refusal codes
  
  Clause-②: yes (narrowing) — the published contract widens (four `auth` settings keys, the `IAuthService.resolveApiKeyLifecyclePolicy` member and its `ApiKeyLifecyclePolicy` type, four registered error codes, new `@objectstack/core` exports) and the API-key doors narrow (a signing past the ceiling is refused; an inactive key, a key past its grace, and a revoked or expired key sent beside a session are refused where they were served).
  
  <!-- adr-0087: not-required (no-migration-prescription) An authentication-policy change at the API-key signing door and the shared key-admission seam, not a metadata change. No authorable spec key, stored shape or metadata surface is removed, renamed or re-shaped, so `objectstack migrate meta` has nothing to rewrite: the four new `auth` settings keys are additive and defaulted, `sys_api_key` gains no column (its existing `expires_at` and `last_used_at` are written by the platform), and `ResolveAuthzInput.apiKeyLifecycle` / the sixth parameter of `resolveApiKeyAdmission` and `resolveApiKeyPrincipal` are server-side wiring no author writes. What narrows is which API keys are served and which signings are accepted; the remedy is a new key or a nearer date, never a rewrite of a package source or a stored row. The packages publish (not unpublished), no ADR-0087 id covers this and none is added (not registered or already-registered). -->
  
  **BREAKING** (an accept-set narrowing at the API-key doors), shipped as `minor` under the launch-window convention for breaking changes.
  
  Ruling A on #23367: the key store stays `sys_api_key`, and the policy is auth configuration.
  
  - **The policy (`@objectstack/plugin-auth`, `IAuthService.resolveApiKeyLifecyclePolicy`).** Three `auth` settings keys, bound by `bindAuthSettings`: `api_key_default_expiry_days` (90), `api_key_max_expiry_days` (365) and `api_key_inactivity_days` (90; `0` turns it off). A fourth, `api_key_policy_started_at`, is recorded once — on the first boot that runs the policy, at `kernel:bootstrapped` — and anchors the two clocks below; it survives restarts and is never overwritten by the platform.
  - **The signing door (`POST /api/v1/keys`).** A signing that names no `expires_at` gets the default life and the response echoes it. An `expires_at` further away than the ceiling is refused `400 API_KEY_EXPIRY_TOO_LONG`, naming the latest date allowed; exactly the ceiling is accepted. A kernel with no auth service signs as before.
  - **The key-admission seam (`resolveApiKeyAdmission`, `@objectstack/core`).** A real key its own state refuses is a new outcome, `lifecycle`, with one of three distinct codes: `API_KEY_REVOKED`, `API_KEY_EXPIRED` (past `expires_at`, or past the grace of a key created with none) or `API_KEY_INACTIVE` (no recorded use for longer than the window). `resolveAuthzContext` raises it as the branded `ApiKeyLifecycleRefusalError` (`403`, a located message naming the key's prefix, the date and the remedy). An unknown key is still `none`.
  - **`last_used_at` is written.** Its description promised "Automatically updated on each API call", and nothing wrote it. The seam now stamps it on an admitted (or held) call, at most once an hour per key, and the inactivity judgment reads the value as it was BEFORE that call's stamp, so a key's own use cannot revive it. A stamp that fails never fails the request; it is said once, at `error`.
  - **Keys created before the policy.** A key with no expiry gets one year from `api_key_policy_started_at`; the date is stamped onto its `expires_at` the first time it is admitted, so the keys page shows it, and the refusal after it names it. A key with no recorded use counts its inactivity from the same anchor (or from its own creation, when later) — never from an earlier `created_at`, since no use was ever recorded before the policy.
  - **Every face that admits keys** passes the policy source (`apiKeyLifecyclePolicySourceOf(authService)`, a required input beside `userAuthGates`). Every one of them answers the refusal's `403` and code: the runtime dispatcher (the MCP HTTP endpoint among its routes), the REST data API, the settings routes, the storage download routes, the datasource admin routes, the share-link routes, the marketplace install-local routes and the MCP stdio transport. Each relays the refusal by its brand, so every other identity fault at those doors keeps its existing answer.
  - **`OS_CLOUD_API_KEY` is untouched.** It is the runtime's outbound credential to the control plane, never admitted by this seam.
  
  What changes for you:
  
  - **A key created without an expiry now expires.** It used to live until revoked; it now lives 90 days (or the configured default). Pass `expires_at` to choose, and create a new key before it ends.
  - **A signing asking for more than a year is refused** `400 API_KEY_EXPIRY_TOO_LONG`, where it used to be accepted. Ask for the date the message names, or an earlier one.
  - **A key unused for 90 days is refused** `403 API_KEY_INACTIVE`, where it used to be served. It is not revoked; the remedy is a new key.
  - **A key that already existed with no expiry keeps working for one year** from the date the policy took effect on your deployment (`auth.api_key_policy_started_at`), then answers `403 API_KEY_EXPIRED` naming that date. Replace such keys within the year.
  - **A revoked or expired key answers its own code** (`403 API_KEY_REVOKED` / `API_KEY_EXPIRED`) on every face that accepts a key, where it used to answer the generic `401`; and a session cookie sent beside such a key no longer answers for it.
  - **Hosts calling `resolveAuthzContext`, `resolveApiKeyAdmission` or `resolveApiKeyPrincipal` directly** pass `apiKeyLifecycle: apiKeyLifecyclePolicySourceOf(authService)` (or the sixth argument), or an explicit `undefined` where no auth service exists. A caller of `resolveAuthzContext` that wants the located answer re-raises `ApiKeyLifecycleRefusalError` (`isApiKeyLifecycleRefusalError`) the way it re-raises the store outage. Code switching exhaustively over `ApiKeyAdmission['outcome']` handles the new `lifecycle` outcome.
- daafae6: fix(core,cloud-connection,mcp)!: every API-key admission names its owner-posture source, so a held owner's key is refused at the marketplace install-local doors and on every MCP stdio call
  
  Clause-②: no (narrowing) — no published accept-set widens; two more seams refuse a key whose owner holds an account-scope posture, the owner-posture input of the shared key-admission seam becomes required, and `resolveApiKeyPrincipal` no longer answers a held owner's key with a principal.
  
  <!-- adr-0087: not-required (runtime-interface-only packages/core/src/security/resolve-authz-context.ts#ResolveAuthzInput) An authentication-policy change at runtime TypeScript call sites, not a metadata change. No authorable spec key, stored shape or metadata surface moves, so `objectstack migrate meta` has nothing to rewrite. The input that becomes required lives on a runtime interface and on two runtime functions of `@objectstack/core` (`resolveApiKeyAdmission`, `resolveApiKeyPrincipal`), none of them a metadata surface; the affected party is a TypeScript caller, and the compiler names its call site. The packages publish (not unpublished), no ADR-0087 id covers this and none is added (not registered or already-registered). -->
  
  **BREAKING** (an accept-set narrowing at two API-key doors, and a required input on the shared key-admission seam), shipped as `minor` under the launch-window convention for breaking changes.
  
  Ruling C′ on #23287, item 1: "a held user's API key is refused at every seam with the same code". Item 4: "The refusal is not a revocation: the key resumes the moment the user enrols (or the account posture clears)". `AUTH_GATE_SCOPES` decides which posture holds a key: `MFA_REQUIRED` (scope `account`) holds it; `PASSWORD_EXPIRED` and `PASSWORD_RESET_REQUIRED` (scope `credential`) do not.
  
  - **The marketplace install-local doors (`@objectstack/cloud-connection`).** The resolver behind all five doors now hands the shared resolver the auth service's per-user posture computation and refuses on the posture it decided for whichever credential admitted the caller. A key whose owner holds `MFA_REQUIRED` gets `403 MFA_REQUIRED` with the session's message, before any effect. It used to be served there.
  - **The MCP stdio transport (`@objectstack/mcp`).** `OS_MCP_STDIO_API_KEY` is resolved with the owner's posture on every call of a live session, and a held owner's call is refused before any read or write with the envelope REST answers (`code` `MFA_REQUIRED`, `status` 403, the session's remediation message). A data tool's error and the record resource carry that message, as they carry every other refusal on this transport. A held key still starts the transport and says so once in a warning: the key is valid, and the next call after the owner enrols is served with no restart.
  - **The owner-posture input is required (`@objectstack/core`).** `ResolveAuthzInput.userAuthGates`, and the `tenancyPosture` and `userAuthGates` parameters of `resolveApiKeyAdmission` and `resolveApiKeyPrincipal`, are now required; `undefined` is a value passed on purpose. A seam that forgets the source no longer compiles, which is how the two seams above were missed. `@objectstack/runtime` re-exports these, so its importers see the same change.
  - **`resolveApiKeyPrincipal` collapses a held owner's key to no principal.** A principal-or-nothing answer cannot carry the posture's code, so a host that answers requests should read `resolveApiKeyAdmission` and refuse its `held` outcome with `gate.code`.
  - **The storage download authorizer (`@objectstack/service-storage`)** names the same source. The storage family's door already refused a held owner's key on the same request, so nothing changes on the wire.
  
  What changes for you:
  
  - **Refused now:** an API key whose owner owes MFA enrolment past the grace window gets `403 MFA_REQUIRED` at the install-local doors, and every principal-bound MCP stdio call it makes is refused with the same code and message. It works again the moment the owner enrols, with nothing reissued.
  - **Unchanged:** a key whose owner's password expired, or whose administrator forced a password change, keeps working on both.
  - **Code that calls `resolveAuthzContext`, `resolveApiKeyAdmission` or `resolveApiKeyPrincipal` directly** now passes the owner-posture source explicitly: `userAuthGates: userAuthGateSourceOf(authService)` wherever the kernel's `auth` service is reachable, or `undefined` on a kernel composed without `plugin-auth`. The two positional functions also take `tenancyPosture` explicitly (`undefined` when no `tenancy` service is registered).
- b1cfa3d: fix(mcp): the data tools, `list_actions` and the record resource answer a coded refusal with its `code` (and `status`) beside the message, on stdio and Streamable HTTP alike (#23509)
  
  Clause-②: yes (widening)
  
  **What was wrong.** When a producer refused with an ADR-0112 envelope (`code`, `status`, the message), these surfaces handed an MCP client the message alone. The code is the half a client branches on. The refusals affected:
  
  - a key whose owner is held: `MFA_REQUIRED` / 403, refused "with the same code" at every seam;
  - `RECORD_NOT_FOUND` / 404;
  - `PERMISSION_DENIED` / 403;
  - `INVALID_FIELD` / 400;
  - the exposure refusals `OBJECT_API_DISABLED` / 404 and `OBJECT_API_METHOD_NOT_ALLOWED` / 405.
  
  `run_action` and `resume_run` already rendered the code. The other tools did not, and neither did the record resource.
  
  **What a client reads now.** The tools render the shape `run_action` already answers with. The record resource adds the code beside its unchanged `error` sentence, in the `{ error, code, status }` vocabulary the sibling resources `objectstack://objects` and `objectstack://objects/{objectName}` already use. A refusal's message is unchanged on both.
  
  A refusal's `details` is not rendered on these surfaces. What `details` may disclose is decided per error class at the HTTP boundary. For example, a `PERMISSION_DENIED` from the security gate carries the caller's positions and permission sets, and REST withholds them. This package holds no copy of that policy.
  
  ## FROM → TO
  
  | surface | refusal | FROM | TO |
  |:--|:--|:--|:--|
  | tools `list_objects`, `describe_object`, `validate_expression`, `query_records`, `aggregate_records`, `get_record`, `create_record`, `update_record`, `delete_record`, `list_actions` | coded | `isError: true`; the text is the message | `isError: true`; the text is the JSON `{ "error": { "code", "message", "status" } }`. `status` appears only when the refusal carries one. |
  | resource `objectstack://objects/{objectName}/records/{recordId}` (stdio) | coded | `{ "error": MESSAGE }` | `{ "error": MESSAGE, "code", "status" }`. `status` appears only when the refusal carries one. `error` stays the same string. |
  | either | no code (a plain `Error`, a thrown string, an empty or non-string `code`) | the message | unchanged, byte-identical |
  
  **Reading it.** For a tool error, parse the text. If it is an object with `error.code`, branch on the code and show `error.message`. Otherwise the text is the message. For the record resource, `typeof body.error === 'string'` still tells a refusal from a row, and `body.code` is present when the refusal carried one.

### Patch Changes

- 4e9fe9f: feat(spec)!: `PROTOCOL_VERSION` is `18.0.0`; the runtime handshake accepts `engines.protocol: '^18'` and refuses `'^17'`
  
  Clause-②: yes (narrowing: the handshake refuses a manifest pinned to protocol 17 (`'^17'`, `'^17.x.y'`, `'17.x'`), while the exported `PROTOCOL_VERSION` moves to `'18.0.0'` and a `'^18'` manifest is admitted)
  
  <!-- adr-0087: not-required (already-registered field-malformed-scale-precision-removed, record-chatter-position-vocabulary, element-input-target-variable-removed, element-filter-removed, element-form-removed, field-column-lists-canonicalized, metric-filters-removed, cube-sub-day-granularities-removed, cube-join-sql-and-relationship-removed, record-highlights-field-icon-removed, mapping-lookup-params-removed, translation-component-submit-label-removed, page-component-responsive-removed, object-grid-default-sort-removed, object-kanban-quick-add-removed, permission-allow-restore-purge-removed, form-view-option-default-removed, field-reference-to-alias, connector-error-mapping-removed, connector-connection-timeout-ms-removed, hook-timeout-to-timeout-ms, job-timeout-to-timeout-ms, api-endpoint-cache-ttl-to-cache-ttl-seconds, dashboard-refresh-interval-to-refresh-interval-seconds, connector-resilience-keys-removed, connector-triggers-removed, memory-persistence-auto-save-interval-to-ms, turso-config-timeout-to-timeout-ms, view-page-mount-removed, list-view-sort-string-clause-to-array, page-assigned-profiles-removed, chart-config-aria-removed, dashboard-widget-chart-config-structure-removed, translation-per-app-settings-removed, object-tenancy-organization-field-removed, page-component-filter-record-to-rule-array, view-item-owner-hidden-removed, report-joined-chart-removed, view-overlay-owner-hidden-removed, form-layout-inline-grid-to-vertical, currency-config-precision-removed, permission-rls-tags-removed, action-aria-removed, cube-member-inner-name-removed, flow-decision-mode-inclusive-explicit, view-list-tabs-removed, cube-refresh-key-removed, time-default-utc-suffix-dropped, page-header-breadcrumb-removed, connector-sync-keys-removed, form-view-subform-columns-canonicalized, action-block-endpoint-to-target, form-field-public-picker-removed, dataset-count-measure-empty-field-removed, agent-structured-output-refused-members-removed, translation-widget-sub-caption-removed, agent-memory-long-term-store-removed, agent-lifecycle-removed, object-grid-resizable-columns-removed, page-requires-non-compiled-kind-removed, element-text-variant-heading-levels, object-master-detail-form-detail-sort-field-removed, declared-index-unique-scope, manifest-permissions-string-list-removed) The protocol major moves, and that move publishes the already-registered step-18 chain as the current upgrade path: these are its 64 D2 conversions, which `os migrate meta --from 17` replays together with the step's 329 D3 semantic entries. Each entry was registered by the change that made its break, under that change's own disposition; this diff adds, renames and removes none. The one edit outside that chain is the manifest's `engines.protocol` range: it is the ADR-0087 D1 handshake's input rather than a metadata shape any conversion rewrites, and `os migrate meta --write` rewrites it from `'^17'` to `'^18'`. The other categories are closed on facts: the package publishes (not unpublished); a consumer has an edit to make (not no-migration-prescription); and an exported value and the load door move, not a TypeScript declaration alone (not runtime-interface-only or type-surface-only). -->
  
  **BREAKING**, graded `major`: Changesets is in pre mode (`next`) for the v18 line, so this ships in an `18.0.0-next.N` prerelease. The protocol major moves in this reviewed change, not in the version pass (ruling record 6049734955, Q1 → B). Until that line's first version pass, `PROTOCOL_VERSION` is one major ahead of the package version; `check-changeset-no-major.mjs` admits that only in pre mode with a pending `major` for `@objectstack/spec` (ruling record 6056808625).
  
  - **`PROTOCOL_VERSION` reads `'18.0.0'`** and `PROTOCOL_MAJOR` reads `18`. The ADR-0087 D1 handshake on every load and install door (the app load seam, `POST /api/v1/packages`, `POST /api/v1/marketplace/install-local`) now admits a package whose `engines.protocol` admits major 18, and refuses one pinned to 17 (`'^17'`, `'^17.x.y'`, `'17.x'`) with `OS_PROTOCOL_INCOMPATIBLE` (422), naming `objectstack migrate meta --from 17`.
  - **What you change.** Run `objectstack migrate meta --from 17` to list the edits for existing sources; `--write` applies the ones it can prove, including the declared `engines.protocol` range, rewritten in place from `'^17'` to `'^18'`, and you apply the rest by hand.
  - **`spec-changes.json` and the protocol upgrade guide** now carry the protocol 17 → 18 record, generated from the registries: 64 mechanical conversions and 329 semantic entries. The aggregate record spans 16 → 18.
  - **`os init`** stamps `'^18'` in the manifests it writes, and `os lint`'s `protocol/missing-engines-range` fix names `'^18'`. The `create-objectstack` template keeps `'^17'` until the version pass stamps it together with its `@objectstack/*` dependency ranges.
  - **`@objectstack/mcp`**: the README's `defineStack` examples declare `'^18'`.
- 0fb55fc: fix(mcp): `run_action` and `resume_run` withhold a `PERMISSION_DENIED` refusal's `details`, as the data tools already do (#23529)
  
  **What was wrong.** The two action tools render a thrown coded refusal through `errorResultFromThrown`, which served the refusal's `details` verbatim. The security gate's `PERMISSION_DENIED` carries the caller's own positions and permission-set names in `details`. Those are server-side diagnostics. The runtime dispatcher and the REST actions door withhold them, and the data tools and the record resource never serve a refusal's `details`. The action tools were the one place on the MCP surface that still served them, and `executeDeclarativeUpdateAction` writes as the caller, so the gate's write-side refusal reaches that renderer.
  
  **What a client reads now.** A `PERMISSION_DENIED` on `run_action` or `resume_run` answers the shape the data tools answer: `isError: true`, and the text is the JSON `{ "error": { "code", "message", "status" } }` with no `details`. The code, the message and the status are unchanged.
  
  Every other coded refusal on the two tools is unchanged. `ACTION_CONFIRMATION_REQUIRED` keeps the `details` that name the action and the member to set, and `resume_run`'s other refusals keep theirs. A throw with no code still answers its bare message.
- 4c21e57: fix(mcp): an MCP tool call that repeats a unique value answers the wire code `UNIQUE_VIOLATION`, not the engine's in-process `DUPLICATE_RECORD` (#23701)
  
  **Wire change in the MCP tool result: `DUPLICATE_RECORD` becomes `UNIQUE_VIOLATION`.** It applies to every tool error rendered from a thrown refusal, on both transports (Streamable HTTP and stdio), and to the record resource. Measured: `create_record` and `update_record` writing a value a unique field already holds, and `run_action` for an action whose handler write or declarative `operation: 'update'` repeats one. `resume_run` renders through the same writer. An MCP client, AI agents included, that matched `error.code === 'DUPLICATE_RECORD'` on that tool error must match `error.code === 'UNIQUE_VIOLATION'` instead. That is what the REST server, the batch and import rows, both Hono doors and the runtime dispatcher already answer for the same refusal.
  
  Why: the maintainer ruled one wire spelling for a unique-constraint refusal on every route, `UNIQUE_VIOLATION` (recorded in commit 65846bc46). The MCP tool writer still relayed the engine's spelling.
  
  - FROM `{"error":{"code":"DUPLICATE_RECORD","message":"Duplicate record refused on 'udoc': …","status":409}}`, with `isError: true`
  - TO `{"error":{"code":"UNIQUE_VIOLATION","message":"Duplicate record refused on 'udoc': …","status":409}}`, with `isError: true`
  
  Only the code moves. The result is still an `isError` tool result, `status` stays `409`, and `message` is unchanged. The envelope's keys stay `code`, `message` and `status`: this envelope has no context slot, so the `developerMessage`, `object` and `field` that the HTTP doors carry in `error.details` are not added here. Only the engine's `DuplicateRecordError` is translated, recognised by its registered code and its class name together. A hook or action handler that throws the registered `DUPLICATE_RECORD` without being that class keeps its own code. Inside the engine, `DuplicateRecordError.code` is still `DUPLICATE_RECORD`, so an in-process caller (a hook, a flow node) is unaffected. Other coded refusals (`DELETE_RESTRICTED`, `CONCURRENT_UPDATE`) are unchanged.
  
  Clause-②: no
- 3a734e0: feat(spec)!: a page region named `main` takes only `width: 'full'` — `'small'`, `'medium'` and `'large'` there are refused at publish (#24326)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered page-main-region-width-refused, page-main-region-width-removed -->
  
  **BREAKING** — an accept-set narrowing on a published authoring surface, shipped as `minor` under the repo's launch-window convention.
  
  `PageRegionSchema.width` is one enum shared by every region, so a `main` region accepted `'small'`, `'medium'` and `'large'`. The console never read them: every layout draws `main` at the width the layout leaves it (the flexible column beside `sidebar` and `aside`; one grid cell on `dashboard`), and the only reader of `main.width` is the page itself, for `'full'`, which lifts the page's max-width cap. A three-column page that asked for a `large` main got the space the two rails left, and every door reported success.
  
  - `PageSchema` now refuses `width: 'small' | 'medium' | 'large'` on a region named `main` (matched case-insensitively, as the console matches it), at `regions.N.width`, on every page kind and template. The message names the region and `'full'` as the one width it takes. The doors are `definePage`, `defineStack` (so `os validate` and `os build`, `STACK_SCHEMA_INVALID` 422) and the metadata save door (422 `INVALID_METADATA`).
  - `'full'` on `main` is unchanged, with its page-wide meaning. Every other region accepts the same widths as before.
  - The check is exported as `checkPageMainRegionWidth` from `@objectstack/spec/ui`, so a mirror built from `PageSchema.shape` can attach the same rule.
  - Data at rest keeps loading: the retired ADR-0087 conversion `page-main-region-width-removed` deletes those widths on read: a stored page row, a compiled artifact inside the window its declared protocol range opens, and a package body registered with its declared range. The page renders exactly as before.
  - `@objectstack/mcp` (the Connect an Agent page) and `@objectstack/cloud-connection` (the Cloud Connection page) drop `width: 'large'` from their `main` region. Both render the same.
  
  ### Migration: FROM → TO
  
  | Wrote | Write instead |
  | :--- | :--- |
  | `width: 'small' \| 'medium' \| 'large'` on a region named `main` | drop it; `'full'` stays |
  
  Deleting the key changes nothing on screen. Write `width: 'full'` only when you want a full-bleed page, which drops the page's max-width cap.
- 71fa166: Clause-②: no
  
  fix(mcp): the known-partial listing warning and the Connect-an-Agent bundle description say "this system"
  
  - **What changed.** Inside the running system, user-facing copy names the system the caller is in as "this system". The warning an MCP client receives with a known-partial object listing (the `objectstack://objects` resource and the `list_objects` tool) now says "this system declares at least that many objects, possibly more", and the Connect-an-Agent UI bundle's description ends "for connecting MCP clients to this system".
  - **Unchanged.** The `SERVICE_UNAVAILABLE` code that marks a partial listing, every payload shape, the portable `SKILL.md` (which names the deployment an outside agent connects to), and server log lines.
- 4d12b23: Clause-②: no (copy only: no accept set or public surface moves; owes the seat's review of record at `TIER_DEFAULT` before the queue)
  
  fix(mcp): the Connect-an-Agent page subtitle says "this system"
  
  - **What changed.** The Connect-an-Agent page header now reads "Give any MCP-capable AI client governed access to this system — every call runs under the caller's own permissions and row-level security." Inside the running system, user-facing copy names the system the caller is in as "this system".
  - **Unchanged.** The page's name, layout, components and navigation entries, and every MCP route and payload.
- Updated dependencies [5a871e4]
- Updated dependencies [ffba02e]
- Updated dependencies [29d0ed3]
- Updated dependencies [1b40780]
- Updated dependencies [ca426cb]
- Updated dependencies [4ad3ce5]
- Updated dependencies [8016a9d]
- Updated dependencies [df9d07e]
- Updated dependencies [8eac321]
- Updated dependencies [a5a781b]
- Updated dependencies [9a7838e]
- Updated dependencies [191e043]
- Updated dependencies [b12e16a]
- Updated dependencies [fbafb85]
- Updated dependencies [35450f0]
- Updated dependencies [4840720]
- Updated dependencies [1e8b628]
- Updated dependencies [12d1476]
- Updated dependencies [14ccb1d]
- Updated dependencies [c0803b0]
- Updated dependencies [4bc3bec]
- Updated dependencies [1f949da]
- Updated dependencies [ecb7b44]
- Updated dependencies [41edf73]
- Updated dependencies [1c1144f]
- Updated dependencies [014863d]
- Updated dependencies [3983965]
- Updated dependencies [3230d66]
- Updated dependencies [0c910d5]
- Updated dependencies [317cddd]
- Updated dependencies [b2e7870]
- Updated dependencies [fec87e7]
- Updated dependencies [c28f317]
- Updated dependencies [2e10c9a]
- Updated dependencies [dac99c2]
- Updated dependencies [0d3ea29]
- Updated dependencies [67b669e]
- Updated dependencies [0253192]
- Updated dependencies [bfc15d2]
- Updated dependencies [2ff0825]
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
- Updated dependencies [5cfd866]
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
- Updated dependencies [a45d5d8]
- Updated dependencies [b15f8a1]
- Updated dependencies [f6e1d49]
- Updated dependencies [345d3f3]
- Updated dependencies [e9a1f5c]
- Updated dependencies [40a6ee5]
- Updated dependencies [5910b5e]
- Updated dependencies [7098aca]
- Updated dependencies [97610a5]
- Updated dependencies [081e6a0]
- Updated dependencies [1884948]
- Updated dependencies [3089848]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [9af0005]
- Updated dependencies [440bed6]
- Updated dependencies [94379f4]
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
- Updated dependencies [874a38d]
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
- Updated dependencies [b7cd1af]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [51f36e7]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [9432bac]
- Updated dependencies [3f69471]
- Updated dependencies [87e902d]
- Updated dependencies [8bc7836]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [777eed2]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [147a0d1]
- Updated dependencies [1959aac]
- Updated dependencies [ed03834]
- Updated dependencies [e1deaef]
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
- Updated dependencies [8044f4d]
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
- Updated dependencies [4ffdebe]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [e246f06]
- Updated dependencies [a65a59b]
- Updated dependencies [b0a1df0]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [45e6001]
- Updated dependencies [e46ce7b]
- Updated dependencies [9f024d8]
- Updated dependencies [2ac0616]
- Updated dependencies [1489952]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [70cfb12]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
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
- Updated dependencies [62e2b6d]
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
- Updated dependencies [c7a3234]
  - @objectstack/core@18.0.0
  - @objectstack/spec@18.0.0
  - @objectstack/formula@18.0.0
  - @objectstack/types@18.0.0

## 18.0.0-next.5

### Patch Changes

- 4d12b23: Clause-②: no (copy only: no accept set or public surface moves; owes the seat's review of record at `TIER_DEFAULT` before the queue)
  
  fix(mcp): the Connect-an-Agent page subtitle says "this system"
  
  - **What changed.** The Connect-an-Agent page header now reads "Give any MCP-capable AI client governed access to this system — every call runs under the caller's own permissions and row-level security." Inside the running system, user-facing copy names the system the caller is in as "this system".
  - **Unchanged.** The page's name, layout, components and navigation entries, and every MCP route and payload.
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
  - @objectstack/core@18.0.0-next.5
  - @objectstack/formula@18.0.0-next.5
  - @objectstack/types@18.0.0-next.5

## 18.0.0-next.4

### Patch Changes

- 3a734e0: feat(spec)!: a page region named `main` takes only `width: 'full'` — `'small'`, `'medium'` and `'large'` there are refused at publish (#24326)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered page-main-region-width-refused, page-main-region-width-removed -->
  
  **BREAKING** — an accept-set narrowing on a published authoring surface, shipped as `minor` under the repo's launch-window convention.
  
  `PageRegionSchema.width` is one enum shared by every region, so a `main` region accepted `'small'`, `'medium'` and `'large'`. The console never read them: every layout draws `main` at the width the layout leaves it (the flexible column beside `sidebar` and `aside`; one grid cell on `dashboard`), and the only reader of `main.width` is the page itself, for `'full'`, which lifts the page's max-width cap. A three-column page that asked for a `large` main got the space the two rails left, and every door reported success.
  
  - `PageSchema` now refuses `width: 'small' | 'medium' | 'large'` on a region named `main` (matched case-insensitively, as the console matches it), at `regions.N.width`, on every page kind and template. The message names the region and `'full'` as the one width it takes. The doors are `definePage`, `defineStack` (so `os validate` and `os build`, `STACK_SCHEMA_INVALID` 422) and the metadata save door (422 `INVALID_METADATA`).
  - `'full'` on `main` is unchanged, with its page-wide meaning. Every other region accepts the same widths as before.
  - The check is exported as `checkPageMainRegionWidth` from `@objectstack/spec/ui`, so a mirror built from `PageSchema.shape` can attach the same rule.
  - Data at rest keeps loading: the retired ADR-0087 conversion `page-main-region-width-removed` deletes those widths on read: a stored page row, a compiled artifact inside the window its declared protocol range opens, and a package body registered with its declared range. The page renders exactly as before.
  - `@objectstack/mcp` (the Connect an Agent page) and `@objectstack/cloud-connection` (the Cloud Connection page) drop `width: 'large'` from their `main` region. Both render the same.
  
  ### Migration: FROM → TO
  
  | Wrote | Write instead |
  | :--- | :--- |
  | `width: 'small' \| 'medium' \| 'large'` on a region named `main` | drop it; `'full'` stays |
  
  Deleting the key changes nothing on screen. Write `width: 'full'` only when you want a full-bleed page, which drops the page's max-width cap.
- 71fa166: Clause-②: no
  
  fix(mcp): the known-partial listing warning and the Connect-an-Agent bundle description say "this system"
  
  - **What changed.** Inside the running system, user-facing copy names the system the caller is in as "this system". The warning an MCP client receives with a known-partial object listing (the `objectstack://objects` resource and the `list_objects` tool) now says "this system declares at least that many objects, possibly more", and the Connect-an-Agent UI bundle's description ends "for connecting MCP clients to this system".
  - **Unchanged.** The `SERVICE_UNAVAILABLE` code that marks a partial listing, every payload shape, the portable `SKILL.md` (which names the deployment an outside agent connects to), and server log lines.
- Updated dependencies [b2e7870]
- Updated dependencies [eebaf3b]
- Updated dependencies [194a42d]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [f5ef054]
- Updated dependencies [b0a1df0]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [e46ce7b]
- Updated dependencies [2ac0616]
- Updated dependencies [1489952]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [70cfb12]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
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
- Updated dependencies [62e2b6d]
- Updated dependencies [370833a]
- Updated dependencies [3a734e0]
- Updated dependencies [ba5bfe9]
- Updated dependencies [31e7d0b]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [f573976]
  - @objectstack/core@18.0.0-next.4
  - @objectstack/spec@18.0.0-next.4
  - @objectstack/formula@18.0.0-next.4
  - @objectstack/types@18.0.0-next.4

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
- Updated dependencies [4ffdebe]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [e246f06]
- Updated dependencies [a65a59b]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [45e6001]
- Updated dependencies [9f024d8]
  - @objectstack/spec@18.0.0-next.3
  - @objectstack/core@18.0.0-next.3
  - @objectstack/formula@18.0.0-next.3
  - @objectstack/types@18.0.0-next.3

## 18.0.0-next.2

### Minor Changes

- 1d79556: feat(spec,core,runtime,plugin-auth)!: API keys get a lifecycle: a 90-day default expiry, a one-year ceiling, a 90-day inactivity expiry, a one-year grace for keys created with none, and distinct refusal codes
  
  Clause-②: yes (narrowing) — the published contract widens (four `auth` settings keys, the `IAuthService.resolveApiKeyLifecyclePolicy` member and its `ApiKeyLifecyclePolicy` type, four registered error codes, new `@objectstack/core` exports) and the API-key doors narrow (a signing past the ceiling is refused; an inactive key, a key past its grace, and a revoked or expired key sent beside a session are refused where they were served).
  
  <!-- adr-0087: not-required (no-migration-prescription) An authentication-policy change at the API-key signing door and the shared key-admission seam, not a metadata change. No authorable spec key, stored shape or metadata surface is removed, renamed or re-shaped, so `objectstack migrate meta` has nothing to rewrite: the four new `auth` settings keys are additive and defaulted, `sys_api_key` gains no column (its existing `expires_at` and `last_used_at` are written by the platform), and `ResolveAuthzInput.apiKeyLifecycle` / the sixth parameter of `resolveApiKeyAdmission` and `resolveApiKeyPrincipal` are server-side wiring no author writes. What narrows is which API keys are served and which signings are accepted; the remedy is a new key or a nearer date, never a rewrite of a package source or a stored row. The packages publish (not unpublished), no ADR-0087 id covers this and none is added (not registered or already-registered). -->
  
  **BREAKING** (an accept-set narrowing at the API-key doors), shipped as `minor` under the launch-window convention for breaking changes.
  
  Ruling A on #23367: the key store stays `sys_api_key`, and the policy is auth configuration.
  
  - **The policy (`@objectstack/plugin-auth`, `IAuthService.resolveApiKeyLifecyclePolicy`).** Three `auth` settings keys, bound by `bindAuthSettings`: `api_key_default_expiry_days` (90), `api_key_max_expiry_days` (365) and `api_key_inactivity_days` (90; `0` turns it off). A fourth, `api_key_policy_started_at`, is recorded once — on the first boot that runs the policy, at `kernel:bootstrapped` — and anchors the two clocks below; it survives restarts and is never overwritten by the platform.
  - **The signing door (`POST /api/v1/keys`).** A signing that names no `expires_at` gets the default life and the response echoes it. An `expires_at` further away than the ceiling is refused `400 API_KEY_EXPIRY_TOO_LONG`, naming the latest date allowed; exactly the ceiling is accepted. A kernel with no auth service signs as before.
  - **The key-admission seam (`resolveApiKeyAdmission`, `@objectstack/core`).** A real key its own state refuses is a new outcome, `lifecycle`, with one of three distinct codes: `API_KEY_REVOKED`, `API_KEY_EXPIRED` (past `expires_at`, or past the grace of a key created with none) or `API_KEY_INACTIVE` (no recorded use for longer than the window). `resolveAuthzContext` raises it as the branded `ApiKeyLifecycleRefusalError` (`403`, a located message naming the key's prefix, the date and the remedy). An unknown key is still `none`.
  - **`last_used_at` is written.** Its description promised "Automatically updated on each API call", and nothing wrote it. The seam now stamps it on an admitted (or held) call, at most once an hour per key, and the inactivity judgment reads the value as it was BEFORE that call's stamp, so a key's own use cannot revive it. A stamp that fails never fails the request; it is said once, at `error`.
  - **Keys created before the policy.** A key with no expiry gets one year from `api_key_policy_started_at`; the date is stamped onto its `expires_at` the first time it is admitted, so the keys page shows it, and the refusal after it names it. A key with no recorded use counts its inactivity from the same anchor (or from its own creation, when later) — never from an earlier `created_at`, since no use was ever recorded before the policy.
  - **Every face that admits keys** passes the policy source (`apiKeyLifecyclePolicySourceOf(authService)`, a required input beside `userAuthGates`). Every one of them answers the refusal's `403` and code: the runtime dispatcher (the MCP HTTP endpoint among its routes), the REST data API, the settings routes, the storage download routes, the datasource admin routes, the share-link routes, the marketplace install-local routes and the MCP stdio transport. Each relays the refusal by its brand, so every other identity fault at those doors keeps its existing answer.
  - **`OS_CLOUD_API_KEY` is untouched.** It is the runtime's outbound credential to the control plane, never admitted by this seam.
  
  What changes for you:
  
  - **A key created without an expiry now expires.** It used to live until revoked; it now lives 90 days (or the configured default). Pass `expires_at` to choose, and create a new key before it ends.
  - **A signing asking for more than a year is refused** `400 API_KEY_EXPIRY_TOO_LONG`, where it used to be accepted. Ask for the date the message names, or an earlier one.
  - **A key unused for 90 days is refused** `403 API_KEY_INACTIVE`, where it used to be served. It is not revoked; the remedy is a new key.
  - **A key that already existed with no expiry keeps working for one year** from the date the policy took effect on your deployment (`auth.api_key_policy_started_at`), then answers `403 API_KEY_EXPIRED` naming that date. Replace such keys within the year.
  - **A revoked or expired key answers its own code** (`403 API_KEY_REVOKED` / `API_KEY_EXPIRED`) on every face that accepts a key, where it used to answer the generic `401`; and a session cookie sent beside such a key no longer answers for it.
  - **Hosts calling `resolveAuthzContext`, `resolveApiKeyAdmission` or `resolveApiKeyPrincipal` directly** pass `apiKeyLifecycle: apiKeyLifecyclePolicySourceOf(authService)` (or the sixth argument), or an explicit `undefined` where no auth service exists. A caller of `resolveAuthzContext` that wants the located answer re-raises `ApiKeyLifecycleRefusalError` (`isApiKeyLifecycleRefusalError`) the way it re-raises the store outage. Code switching exhaustively over `ApiKeyAdmission['outcome']` handles the new `lifecycle` outcome.
- daafae6: fix(core,cloud-connection,mcp)!: every API-key admission names its owner-posture source, so a held owner's key is refused at the marketplace install-local doors and on every MCP stdio call
  
  Clause-②: no (narrowing) — no published accept-set widens; two more seams refuse a key whose owner holds an account-scope posture, the owner-posture input of the shared key-admission seam becomes required, and `resolveApiKeyPrincipal` no longer answers a held owner's key with a principal.
  
  <!-- adr-0087: not-required (runtime-interface-only packages/core/src/security/resolve-authz-context.ts#ResolveAuthzInput) An authentication-policy change at runtime TypeScript call sites, not a metadata change. No authorable spec key, stored shape or metadata surface moves, so `objectstack migrate meta` has nothing to rewrite. The input that becomes required lives on a runtime interface and on two runtime functions of `@objectstack/core` (`resolveApiKeyAdmission`, `resolveApiKeyPrincipal`), none of them a metadata surface; the affected party is a TypeScript caller, and the compiler names its call site. The packages publish (not unpublished), no ADR-0087 id covers this and none is added (not registered or already-registered). -->
  
  **BREAKING** (an accept-set narrowing at two API-key doors, and a required input on the shared key-admission seam), shipped as `minor` under the launch-window convention for breaking changes.
  
  Ruling C′ on #23287, item 1: "a held user's API key is refused at every seam with the same code". Item 4: "The refusal is not a revocation: the key resumes the moment the user enrols (or the account posture clears)". `AUTH_GATE_SCOPES` decides which posture holds a key: `MFA_REQUIRED` (scope `account`) holds it; `PASSWORD_EXPIRED` and `PASSWORD_RESET_REQUIRED` (scope `credential`) do not.
  
  - **The marketplace install-local doors (`@objectstack/cloud-connection`).** The resolver behind all five doors now hands the shared resolver the auth service's per-user posture computation and refuses on the posture it decided for whichever credential admitted the caller. A key whose owner holds `MFA_REQUIRED` gets `403 MFA_REQUIRED` with the session's message, before any effect. It used to be served there.
  - **The MCP stdio transport (`@objectstack/mcp`).** `OS_MCP_STDIO_API_KEY` is resolved with the owner's posture on every call of a live session, and a held owner's call is refused before any read or write with the envelope REST answers (`code` `MFA_REQUIRED`, `status` 403, the session's remediation message). A data tool's error and the record resource carry that message, as they carry every other refusal on this transport. A held key still starts the transport and says so once in a warning: the key is valid, and the next call after the owner enrols is served with no restart.
  - **The owner-posture input is required (`@objectstack/core`).** `ResolveAuthzInput.userAuthGates`, and the `tenancyPosture` and `userAuthGates` parameters of `resolveApiKeyAdmission` and `resolveApiKeyPrincipal`, are now required; `undefined` is a value passed on purpose. A seam that forgets the source no longer compiles, which is how the two seams above were missed. `@objectstack/runtime` re-exports these, so its importers see the same change.
  - **`resolveApiKeyPrincipal` collapses a held owner's key to no principal.** A principal-or-nothing answer cannot carry the posture's code, so a host that answers requests should read `resolveApiKeyAdmission` and refuse its `held` outcome with `gate.code`.
  - **The storage download authorizer (`@objectstack/service-storage`)** names the same source. The storage family's door already refused a held owner's key on the same request, so nothing changes on the wire.
  
  What changes for you:
  
  - **Refused now:** an API key whose owner owes MFA enrolment past the grace window gets `403 MFA_REQUIRED` at the install-local doors, and every principal-bound MCP stdio call it makes is refused with the same code and message. It works again the moment the owner enrols, with nothing reissued.
  - **Unchanged:** a key whose owner's password expired, or whose administrator forced a password change, keeps working on both.
  - **Code that calls `resolveAuthzContext`, `resolveApiKeyAdmission` or `resolveApiKeyPrincipal` directly** now passes the owner-posture source explicitly: `userAuthGates: userAuthGateSourceOf(authService)` wherever the kernel's `auth` service is reachable, or `undefined` on a kernel composed without `plugin-auth`. The two positional functions also take `tenancyPosture` explicitly (`undefined` when no `tenancy` service is registered).
- b1cfa3d: fix(mcp): the data tools, `list_actions` and the record resource answer a coded refusal with its `code` (and `status`) beside the message, on stdio and Streamable HTTP alike (#23509)
  
  Clause-②: yes (widening)
  
  **What was wrong.** When a producer refused with an ADR-0112 envelope (`code`, `status`, the message), these surfaces handed an MCP client the message alone. The code is the half a client branches on. The refusals affected:
  
  - a key whose owner is held: `MFA_REQUIRED` / 403, refused "with the same code" at every seam;
  - `RECORD_NOT_FOUND` / 404;
  - `PERMISSION_DENIED` / 403;
  - `INVALID_FIELD` / 400;
  - the exposure refusals `OBJECT_API_DISABLED` / 404 and `OBJECT_API_METHOD_NOT_ALLOWED` / 405.
  
  `run_action` and `resume_run` already rendered the code. The other tools did not, and neither did the record resource.
  
  **What a client reads now.** The tools render the shape `run_action` already answers with. The record resource adds the code beside its unchanged `error` sentence, in the `{ error, code, status }` vocabulary the sibling resources `objectstack://objects` and `objectstack://objects/{objectName}` already use. A refusal's message is unchanged on both.
  
  A refusal's `details` is not rendered on these surfaces. What `details` may disclose is decided per error class at the HTTP boundary. For example, a `PERMISSION_DENIED` from the security gate carries the caller's positions and permission sets, and REST withholds them. This package holds no copy of that policy.
  
  ## FROM → TO
  
  | surface | refusal | FROM | TO |
  |:--|:--|:--|:--|
  | tools `list_objects`, `describe_object`, `validate_expression`, `query_records`, `aggregate_records`, `get_record`, `create_record`, `update_record`, `delete_record`, `list_actions` | coded | `isError: true`; the text is the message | `isError: true`; the text is the JSON `{ "error": { "code", "message", "status" } }`. `status` appears only when the refusal carries one. |
  | resource `objectstack://objects/{objectName}/records/{recordId}` (stdio) | coded | `{ "error": MESSAGE }` | `{ "error": MESSAGE, "code", "status" }`. `status` appears only when the refusal carries one. `error` stays the same string. |
  | either | no code (a plain `Error`, a thrown string, an empty or non-string `code`) | the message | unchanged, byte-identical |
  
  **Reading it.** For a tool error, parse the text. If it is an object with `error.code`, branch on the code and show `error.message`. Otherwise the text is the message. For the record resource, `typeof body.error === 'string'` still tells a refusal from a row, and `body.code` is present when the refusal carried one.

### Patch Changes

- 0fb55fc: fix(mcp): `run_action` and `resume_run` withhold a `PERMISSION_DENIED` refusal's `details`, as the data tools already do (#23529)
  
  **What was wrong.** The two action tools render a thrown coded refusal through `errorResultFromThrown`, which served the refusal's `details` verbatim. The security gate's `PERMISSION_DENIED` carries the caller's own positions and permission-set names in `details`. Those are server-side diagnostics. The runtime dispatcher and the REST actions door withhold them, and the data tools and the record resource never serve a refusal's `details`. The action tools were the one place on the MCP surface that still served them, and `executeDeclarativeUpdateAction` writes as the caller, so the gate's write-side refusal reaches that renderer.
  
  **What a client reads now.** A `PERMISSION_DENIED` on `run_action` or `resume_run` answers the shape the data tools answer: `isError: true`, and the text is the JSON `{ "error": { "code", "message", "status" } }` with no `details`. The code, the message and the status are unchanged.
  
  Every other coded refusal on the two tools is unchanged. `ACTION_CONFIRMATION_REQUIRED` keeps the `details` that name the action and the member to set, and `resume_run`'s other refusals keep theirs. A throw with no code still answers its bare message.
- 4c21e57: fix(mcp): an MCP tool call that repeats a unique value answers the wire code `UNIQUE_VIOLATION`, not the engine's in-process `DUPLICATE_RECORD` (#23701)
  
  **Wire change in the MCP tool result: `DUPLICATE_RECORD` becomes `UNIQUE_VIOLATION`.** It applies to every tool error rendered from a thrown refusal, on both transports (Streamable HTTP and stdio), and to the record resource. Measured: `create_record` and `update_record` writing a value a unique field already holds, and `run_action` for an action whose handler write or declarative `operation: 'update'` repeats one. `resume_run` renders through the same writer. An MCP client, AI agents included, that matched `error.code === 'DUPLICATE_RECORD'` on that tool error must match `error.code === 'UNIQUE_VIOLATION'` instead. That is what the REST server, the batch and import rows, both Hono doors and the runtime dispatcher already answer for the same refusal.
  
  Why: the maintainer ruled one wire spelling for a unique-constraint refusal on every route, `UNIQUE_VIOLATION` (recorded in commit 65846bc46). The MCP tool writer still relayed the engine's spelling.
  
  - FROM `{"error":{"code":"DUPLICATE_RECORD","message":"Duplicate record refused on 'udoc': …","status":409}}`, with `isError: true`
  - TO `{"error":{"code":"UNIQUE_VIOLATION","message":"Duplicate record refused on 'udoc': …","status":409}}`, with `isError: true`
  
  Only the code moves. The result is still an `isError` tool result, `status` stays `409`, and `message` is unchanged. The envelope's keys stay `code`, `message` and `status`: this envelope has no context slot, so the `developerMessage`, `object` and `field` that the HTTP doors carry in `error.details` are not added here. Only the engine's `DuplicateRecordError` is translated, recognised by its registered code and its class name together. A hook or action handler that throws the registered `DUPLICATE_RECORD` without being that class keeps its own code. Inside the engine, `DuplicateRecordError.code` is still `DUPLICATE_RECORD`, so an in-process caller (a hook, a flow node) is unaffected. Other coded refusals (`DELETE_RESTRICTED`, `CONCURRENT_UPDATE`) are unchanged.
  
  Clause-②: no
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
- Updated dependencies [8044f4d]
- Updated dependencies [c03077e]
- Updated dependencies [069fd40]
- Updated dependencies [941c78a]
  - @objectstack/spec@18.0.0-next.2
  - @objectstack/core@18.0.0-next.2
  - @objectstack/formula@18.0.0-next.2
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
- Updated dependencies [5e725b8]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [775ed65]
- Updated dependencies [e4ec6ec]
- Updated dependencies [325a92e]
  - @objectstack/spec@18.0.0-next.1
  - @objectstack/core@18.0.0-next.1
  - @objectstack/types@18.0.0-next.1
  - @objectstack/formula@18.0.0-next.1

## 18.0.0-next.0

### Minor Changes

- c4e7fa5: fix(mcp)!: on the stdio transport, a nested-relation filter condition asks the related object its declared exposure, and is refused when that object does not serve `list` (#22777)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, export or stored shape is removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is one runtime read position on one transport: the MCP stdio data bridge stops evaluating a filter condition on a lookup's target object whose existing `enable` declaration already refuses a query of it on every data door, and the remedy is a filter the caller can already write. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and no exported declaration is removed or narrowed (not runtime-interface-only or type-surface-only). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  A nested-relation filter condition, `{ <lookup>: { <field of the related object>: … } }`, is evaluated on the RELATED object: the engine queries that object for the matching records and keeps the source rows that point at one.
  
  **FROM.** On the MCP stdio transport (`OS_MCP_STDIO_API_KEY`), the `query_records` and `aggregate_records` tools judged only the object they address against its `enable` block, so such a condition in `where` was evaluated whatever the related object's `enable` block declared — including a related object those same tools refuse when it is addressed.
  
  **TO.** The stdio data bridge asks each condition's related object the same exposure gate it applies to an addressed object, for `list` (the operation a query of that object is judged as), before the engine is asked. A related object the gate does not serve refuses the call with the bridge's existing exposure refusal, the one an addressed object gets:
  
  - `enable.apiEnabled: false` → `OBJECT_API_DISABLED` (404).
  - an `enable.apiMethods` whitelist without `list` (for example `['get']`, `['create']` or the deny-all `[]`) → `OBJECT_API_METHOD_NOT_ALLOWED` (405), with the effective operation set.
  
  The tool's error text names the related object and the condition's position (`where.<lookup>`), with the remedy. It applies at the top level and under `$and` / `$or` / `$not`. The generic data door has given the same answer for the same condition since #22737.
  
  **Migration.** Filter on the lookup's stored id (`{ <lookup>: '<id>' }` or `{ <lookup>: { $in: [...] } }`), which is the source object's own column, or remove the condition. To keep the condition, declare `list` on the related object's `enable.apiMethods`.
  
  **Bindings.**
  
  - **Refused, not withheld.** Dropping a condition would widen the result.
  - **One decision, one walk.** The gate is the one the bridge already applies to an addressed object, and the conditions are found by `relationConditionSites` from `@objectstack/core`, the walk the data door uses.
  - **The engine is untouched.** A flow's or a hook's own query calls the engine directly and never passes this bridge.
  - **No new error code.**

### Patch Changes

- 4e9fe9f: feat(spec)!: `PROTOCOL_VERSION` is `18.0.0`; the runtime handshake accepts `engines.protocol: '^18'` and refuses `'^17'`
  
  Clause-②: yes (narrowing: the handshake refuses a manifest pinned to protocol 17 (`'^17'`, `'^17.x.y'`, `'17.x'`), while the exported `PROTOCOL_VERSION` moves to `'18.0.0'` and a `'^18'` manifest is admitted)
  
  <!-- adr-0087: not-required (already-registered field-malformed-scale-precision-removed, record-chatter-position-vocabulary, element-input-target-variable-removed, element-filter-removed, element-form-removed, field-column-lists-canonicalized, metric-filters-removed, cube-sub-day-granularities-removed, cube-join-sql-and-relationship-removed, record-highlights-field-icon-removed, mapping-lookup-params-removed, translation-component-submit-label-removed, page-component-responsive-removed, object-grid-default-sort-removed, object-kanban-quick-add-removed, permission-allow-restore-purge-removed, form-view-option-default-removed, field-reference-to-alias, connector-error-mapping-removed, connector-connection-timeout-ms-removed, hook-timeout-to-timeout-ms, job-timeout-to-timeout-ms, api-endpoint-cache-ttl-to-cache-ttl-seconds, dashboard-refresh-interval-to-refresh-interval-seconds, connector-resilience-keys-removed, connector-triggers-removed, memory-persistence-auto-save-interval-to-ms, turso-config-timeout-to-timeout-ms, view-page-mount-removed, list-view-sort-string-clause-to-array, page-assigned-profiles-removed, chart-config-aria-removed, dashboard-widget-chart-config-structure-removed, translation-per-app-settings-removed, object-tenancy-organization-field-removed, page-component-filter-record-to-rule-array, view-item-owner-hidden-removed, report-joined-chart-removed, view-overlay-owner-hidden-removed, form-layout-inline-grid-to-vertical, currency-config-precision-removed, permission-rls-tags-removed, action-aria-removed, cube-member-inner-name-removed, flow-decision-mode-inclusive-explicit, view-list-tabs-removed, cube-refresh-key-removed, time-default-utc-suffix-dropped, page-header-breadcrumb-removed, connector-sync-keys-removed, form-view-subform-columns-canonicalized, action-block-endpoint-to-target, form-field-public-picker-removed, dataset-count-measure-empty-field-removed, agent-structured-output-refused-members-removed, translation-widget-sub-caption-removed, agent-memory-long-term-store-removed, agent-lifecycle-removed, object-grid-resizable-columns-removed, page-requires-non-compiled-kind-removed, element-text-variant-heading-levels, object-master-detail-form-detail-sort-field-removed, declared-index-unique-scope, manifest-permissions-string-list-removed) The protocol major moves, and that move publishes the already-registered step-18 chain as the current upgrade path: these are its 64 D2 conversions, which `os migrate meta --from 17` replays together with the step's 329 D3 semantic entries. Each entry was registered by the change that made its break, under that change's own disposition; this diff adds, renames and removes none. The one edit outside that chain is the manifest's `engines.protocol` range: it is the ADR-0087 D1 handshake's input rather than a metadata shape any conversion rewrites, and `os migrate meta --write` rewrites it from `'^17'` to `'^18'`. The other categories are closed on facts: the package publishes (not unpublished); a consumer has an edit to make (not no-migration-prescription); and an exported value and the load door move, not a TypeScript declaration alone (not runtime-interface-only or type-surface-only). -->
  
  **BREAKING**, graded `major`: Changesets is in pre mode (`next`) for the v18 line, so this ships in an `18.0.0-next.N` prerelease. The protocol major moves in this reviewed change, not in the version pass (ruling record 6049734955, Q1 → B). Until that line's first version pass, `PROTOCOL_VERSION` is one major ahead of the package version; `check-changeset-no-major.mjs` admits that only in pre mode with a pending `major` for `@objectstack/spec` (ruling record 6056808625).
  
  - **`PROTOCOL_VERSION` reads `'18.0.0'`** and `PROTOCOL_MAJOR` reads `18`. The ADR-0087 D1 handshake on every load and install door (the app load seam, `POST /api/v1/packages`, `POST /api/v1/marketplace/install-local`) now admits a package whose `engines.protocol` admits major 18, and refuses one pinned to 17 (`'^17'`, `'^17.x.y'`, `'17.x'`) with `OS_PROTOCOL_INCOMPATIBLE` (422), naming `objectstack migrate meta --from 17`.
  - **What you change.** Run `objectstack migrate meta --from 17` to list the edits for existing sources; `--write` applies the ones it can prove, including the declared `engines.protocol` range, rewritten in place from `'^17'` to `'^18'`, and you apply the rest by hand.
  - **`spec-changes.json` and the protocol upgrade guide** now carry the protocol 17 → 18 record, generated from the registries: 64 mechanical conversions and 329 semantic entries. The aggregate record spans 16 → 18.
  - **`os init`** stamps `'^18'` in the manifests it writes, and `os lint`'s `protocol/missing-engines-range` fix names `'^18'`. The `create-objectstack` template keeps `'^17'` until the version pass stamps it together with its `@objectstack/*` dependency ranges.
  - **`@objectstack/mcp`**: the README's `defineStack` examples declare `'^18'`.
- Updated dependencies [317cddd]
- Updated dependencies [fec87e7]
- Updated dependencies [c28f317]
- Updated dependencies [2e10c9a]
- Updated dependencies [67b669e]
- Updated dependencies [0253192]
- Updated dependencies [bfc15d2]
- Updated dependencies [2ff0825]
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
- Updated dependencies [5cfd866]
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
- Updated dependencies [a45d5d8]
- Updated dependencies [f6e1d49]
- Updated dependencies [345d3f3]
- Updated dependencies [e9a1f5c]
- Updated dependencies [40a6ee5]
- Updated dependencies [5910b5e]
- Updated dependencies [7098aca]
- Updated dependencies [97610a5]
- Updated dependencies [081e6a0]
- Updated dependencies [1884948]
- Updated dependencies [3089848]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [9af0005]
- Updated dependencies [440bed6]
- Updated dependencies [94379f4]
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
- Updated dependencies [874a38d]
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
- Updated dependencies [b7cd1af]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [51f36e7]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [9432bac]
- Updated dependencies [3f69471]
- Updated dependencies [8bc7836]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [147a0d1]
- Updated dependencies [1959aac]
- Updated dependencies [e1deaef]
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
- Updated dependencies [c7a3234]
  - @objectstack/spec@18.0.0-next.0
  - @objectstack/core@18.0.0-next.0
  - @objectstack/types@18.0.0-next.0
  - @objectstack/formula@18.0.0-next.0

## 17.7.0

### Minor Changes

- 713b0fa: fix(metadata-protocol)!: a metadata body's stored content hash is served and compared only in keyed form, never copied, and never evaluated (#21207)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) the stored content hash of a metadata body stays the canonical hash at rest and no metadata body, authorable key, spelling or export moves; what changes is the form a door serves the hash in (a keyed digest: the crypto provider's, or a process-scoped ephemeral key's when none is registered), the form an inbound version token is compared in, and which query shapes the doors accept over the two hash columns, so `objectstack migrate meta` has nothing to rewrite. The operator-run rewrite this release asks for is of audit, activity and decision-audit copies, not of metadata. The other categories are closed on facts: every package here publishes (not `unpublished`); no ADR-0087 id covers a served version token or a refused query shape (not `registered` / `already-registered`); and the change is runtime behaviour, not a declaration (not `runtime-interface-only` / `type-surface-only`). -->
  
  **BREAKING**: this narrows what the metadata doors serve and accept for the stored content hash of a metadata body — a hash over the whole stored body, withheld credential material included. Served beside the projected body it let a reader confirm a guess at that material offline; filtered on, it confirmed one online. It ships as `minor` under the launch-window convention for accept-set narrowings.
  
  **Three things change for callers and operators.**
  
  1. **A held version token gets one `409 METADATA_CONFLICT`.** Every door that hands out a metadata version token — the save, publish, package-publish and rollback receipts and the history read — now hands out a keyed digest of the stored hash instead of the hash itself, and the save and reset doors compare a token they are sent in that same form. The key is the crypto provider's; a host that registers none keys under a process-scoped ephemeral key instead, so a token is always issued and never empty. A token a client held from before the upgrade is refused once; take the token from the next read or receipt and retry. On a host with no provider the same happens after a restart, and on any host when a provider is first registered. An empty, withheld, raw or stale token is refused with the same `409`; it is never read as "no pin".
  2. **Filter, sort and group on the two stored content-hash columns, and on the version history's change note, now answer `400 INVALID_FIELD`** — on the generic data door, the MCP stdio reader and the analytics door, before the engine runs. The change note is included because a draft promotion that stated no message of its own recorded the draft's stored hash in it; the publish door now always states a hash-free message, and a note written before this release is served with the quoted hash in keyed form. A data-door search over the two stored-metadata tables no longer scans those columns or the stored body column, and an explicit search-field list naming one answers the same `400`. Every other column of the two tables is served, filtered, sorted and grouped as before, and every other object is unchanged.
  3. **Operators run `os migrate audit-metadata-bodies` once after upgrading, dry run first.** The audit ledger, the activity feed and the metadata decision-audit trail no longer copy the stored hash. The extended command drops it from the copies already written and withholds it in the decision-audit notes and their copies: a dry run by default, `--apply` to rewrite, idempotent. The version history stays the lineage.
  
  **What else changes.** The data door serves the two hash columns of the stored-metadata tables in keyed form, under the same key as the version tokens. The MCP stdio reader serves them keyed under the crypto provider's key, and omits them on a host with no provider. A `409` conflict refusal carries keyed values or none. The ObjectQL engine gains a read accessor for the registered provider's keyed digest; it is additive. A member's read of these tables is refused as before.

### Patch Changes

- 6cf1154: The MCP server's `serverInfo.version` is the package version unless you set one, as `MCPServerPluginOptions.version` always documented ("Defaults to package version") (#21532).
  
  Clause-②: no
  
  - Before, `MCPServerPlugin` and `MCPServerRuntime` each defaulted to the literal `1.0.0`, so every deployment built without the option, `os serve`'s auto-registration included, answered `initialize` with `serverInfo.version` `1.0.0` whatever the installed `@objectstack/mcp` was. Both defaults now read the version from the package's own `package.json`, ESM and CJS alike.
  - An explicit `version` option (`MCPServerPluginOptions.version`, `MCPServerRuntimeConfig.version`) is still answered as given.
  - `new MCPServerPlugin().version`, the kernel plugin's own version, is the package version too, where it was `1.0.0`. Its declared type is now `string | undefined`: if the manifest cannot be read (a bundle with no `package.json` beside it), `serverInfo.version` says `unknown` and the plugin's own `version` is left unset, which both kernels accept, instead of a placeholder they would refuse.
  - Pass `version` yourself to keep reporting a fixed string.
- Updated dependencies [ecb6ca0]
- Updated dependencies [135daaa]
- Updated dependencies [22c2d6f]
- Updated dependencies [909229e]
- Updated dependencies [0721848]
- Updated dependencies [bdd3654]
- Updated dependencies [aead296]
- Updated dependencies [c205b6c]
- Updated dependencies [0a0debb]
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
- Updated dependencies [5a9292e]
- Updated dependencies [30af17e]
- Updated dependencies [7aab759]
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
- Updated dependencies [6d728b8]
- Updated dependencies [c9c555a]
- Updated dependencies [68c5ab7]
- Updated dependencies [b793010]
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
- Updated dependencies [6c5697d]
- Updated dependencies [9a4182a]
- Updated dependencies [41b1333]
- Updated dependencies [f1e4ae5]
- Updated dependencies [eb9ef79]
- Updated dependencies [eb9ef79]
- Updated dependencies [f83d066]
- Updated dependencies [1ac7308]
- Updated dependencies [10454b3]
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
- Updated dependencies [a0176ef]
- Updated dependencies [149153c]
- Updated dependencies [ba57588]
- Updated dependencies [a43d90a]
- Updated dependencies [607463d]
- Updated dependencies [cab6396]
- Updated dependencies [e864db5]
- Updated dependencies [866683f]
- Updated dependencies [88a39c0]
- Updated dependencies [8e35895]
- Updated dependencies [1f04696]
- Updated dependencies [d16b9fb]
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
  - @objectstack/core@17.7.0
  - @objectstack/formula@17.7.0
  - @objectstack/types@17.7.0

## 17.6.0

### Minor Changes

- 3ddd3d0: fix(mcp)!: the MCP stdio transport serves a stored metadata body only as its type's read projection, and refuses to evaluate it
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) the MCP stdio transport's engine-only reader (its query, get and aggregate verbs and its record resource) now serves a stored metadata body through the stored-metadata-body family's one projection, and refuses a group, filter, sort or aggregate member on the stored body column — the posture the generic data door already takes. No authorable key, spelling, export or stored shape moves, and no stored row is read differently by any metadata consumer. The other categories are closed on facts: the package publishes (not `unpublished`); no ADR-0087 id covers a served body projection or a refused query shape on this door (not `registered` / `already-registered`); and the change is runtime behaviour, not a declaration (not `runtime-interface-only` / `type-surface-only`). -->
  
  **BREAKING**: this narrows what one door serves and accepts for the two stored-metadata tables (the stored row and its version history). On the MCP stdio transport, a read now carries the stored body as its type's read projection instead of the stored bytes, and a call that would evaluate the stored body is refused. It ships as `minor` under the launch-window convention for accept-set narrowings. No export or published type changes.
  
  **What changes.**
  
  - **Reads.** The stdio bridge's query and get verbs, and the record resource, serve the stored body through the same projection the generic data door and every metadata read serve: stored credential material is withheld, a body that cannot be judged is omitted, and a credential-free body is served unchanged.
  - **Evaluate shapes.** A group, filter, sort or aggregate member on the stored body column is refused with `400 INVALID_FIELD` before the engine runs — the data door's code and envelope.
  
  **What stays answerable.** Every scalar column of the two tables is still served, filtered, sorted, grouped and counted; only the stored body column is affected, and every other object is unchanged. A member's read of these tables is refused as before.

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
- Updated dependencies [3fbf3ca]
- Updated dependencies [24d521e]
- Updated dependencies [b785c3b]
- Updated dependencies [2473e26]
- Updated dependencies [3a89d45]
- Updated dependencies [f379f57]
- Updated dependencies [889139c]
- Updated dependencies [05cb2bc]
- Updated dependencies [7510663]
- Updated dependencies [a6866da]
- Updated dependencies [1a75e39]
- Updated dependencies [cd901d7]
- Updated dependencies [d7631d5]
- Updated dependencies [d830d71]
- Updated dependencies [89801cd]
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
- Updated dependencies [b9087d7]
- Updated dependencies [f10d802]
- Updated dependencies [856321f]
- Updated dependencies [6b004c0]
- Updated dependencies [93e9e42]
- Updated dependencies [ca5408c]
- Updated dependencies [b280546]
- Updated dependencies [975b248]
- Updated dependencies [ebb66aa]
- Updated dependencies [ceee88f]
- Updated dependencies [e18fea6]
- Updated dependencies [f750119]
- Updated dependencies [660a9b2]
- Updated dependencies [dcd3309]
- Updated dependencies [f6ccca4]
- Updated dependencies [26437ae]
- Updated dependencies [05be352]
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
- Updated dependencies [a29a0ea]
- Updated dependencies [83480c6]
- Updated dependencies [013f97d]
- Updated dependencies [5d5e679]
- Updated dependencies [e07566b]
- Updated dependencies [11d28c1]
- Updated dependencies [399e3aa]
- Updated dependencies [ba03198]
- Updated dependencies [94608a7]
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
  - @objectstack/core@17.6.0
  - @objectstack/formula@17.6.0
  - @objectstack/types@17.6.0

## 17.5.0

### Minor Changes

- 08b213e: feat(mcp): `resume_run` continues a flow run that paused on a screen, behind the same gates as `run_action` (#15705)
  
  Clause-②: yes
  
  **What changed.** `run_action` on a flow action whose flow stops on a `screen` node answers `status: "paused"` with a `runId` and the `screen` to fill in. Until now nothing on the MCP surface could submit that screen, so the run stayed parked: an agent could start such an action but never finish it. The new MCP tool `resume_run({ runId, values?, confirm? })` submits the screen's field values (keyed by the names in `screen.fields`) and the run continues. It answers with `run_action`'s envelope, `{ ok, action, objectName, recordId?, result }`. A run that pauses on its next screen comes back paused again, so a multi-screen wizard is walked by calling `resume_run` once per screen.
  
  **Which runs it continues, and no others.** The runtime's bridge admits a call only where `run_action` would admit starting the same flow on the same record for this caller now:
  
  - **Only the caller's own run.** The run's trigger identity must be the caller. Another user's run, an unknown id and a finished run all answer the same `404 RESOURCE_NOT_FOUND`. A resumed run continues under the identity of the user who started it, so only that user may continue it.
  - **`run_action`'s gates, with `run_action`'s helpers.** A `type: 'flow'` action whose `target` is the run's flow, on the run's object, must be AI-exposed (`ai.exposed`), must pass the caller's `requiredPermissions` and must not be switched off (`ACTION_DISABLED`, `409`). An action flagged `ai.requiresConfirmation` needs `confirm: true` on the resume too (`ACTION_CONFIRMATION_REQUIRED`, `428`), because the flow's writes happen after the screen. The exposure and permission refusals answer `403 PERMISSION_DENIED`. So does a run that no flow action targets.
  - **The subject record is read again as the caller.** A record the caller can no longer read is refused `404 RECORD_NOT_FOUND`, which is how `run_action` refuses it.
  - **Screen pauses only.** A run waiting on anything else (a timer `wait`, an approval) is refused `409 RESOURCE_CONFLICT` and left as it is.
  
  Every refusal happens before the engine is asked, so the run stays parked. The engine's own answers (a screen submission missing a required field, a concurrent resume, a run that resumed and then failed) reach the caller with the code, status, message and `details` that `POST /api/v1/automation/:name/runs/:runId/resume` gives for the same result. The two doors now share one classification of the engine's answer. It was moved out of the REST route unchanged, and the route's answers are byte-identical.
  
  **For hosts.** `McpActionBridge` gains an OPTIONAL member, `resumeRun(runId, { values?, confirm? })`. A bridge that implements it gets `resume_run` beside `run_action`, under the same `actions:execute` OAuth scope, on both the HTTP and the stdio transport. A bridge without it is unchanged and does not list the tool. `run_action`'s description names `resume_run` only where it is registered. `@objectstack/runtime`'s MCP bridge implements the member.
- 76ddab7: fix(runtime,mcp): `action.ai.requiresConfirmation` is ENFORCED at the AI-facing action door — an unconfirmed call is refused, and `run_action` grows the `confirm` member that satisfies it (#15942)
  
  **Behaviour change — read this if any of your actions declare `ai.requiresConfirmation: true`.** An AI-facing invocation of such an action (`invokeBusinessAction`, reached from the MCP `run_action` tool) is now REFUSED unless the request carries the confirmation member. A call that succeeded before starts answering `428 ACTION_CONFIRMATION_REQUIRED`, and nothing dispatches: the action body does not run, and the subject record is not even read.
  
  FROM → TO, for a caller of a gated action:
  
  ```
  run_action({ actionName: 'archive_lead', recordId: 'lead_1' })                  // was: ran
  run_action({ actionName: 'archive_lead', recordId: 'lead_1', confirm: true })   // now: required
  ```
  
  The refusal is machine-readable so the retry is mechanical rather than guessed — `error.details` carries `{ actionName, objectName?, confirmationMember }`, and `confirmationMember` echoes the member's exact spelling (`AI_ACTION_CONFIRMATION_MEMBER`, `@objectstack/spec/contracts`). The `run_action` tool schema advertises `confirm` as an optional boolean, so an agent discovers the retry from the tool definition rather than from prose.
  
  **What is NOT gated**, because this narrows a published accept set and the narrowing is deliberately as small as the author's own declaration:
  
  - Only the DECLARED flag gates. `ai.requiresConfirmation: true`, set by the action's author, and nothing else. The wider `list_actions` heuristic — `mode: 'delete'` / `variant: 'danger'` on an action whose author declared nothing — still reports `requiresConfirmation: true` to advise a client, and still does NOT refuse. An explicit `ai.requiresConfirmation: false` never refuses.
  - Only the boolean `true` confirms. `'true'`, `1` and `false` are not attestations.
  - Only the AI-facing doors. The enforced set is the doors that enforce `ai.exposed` — today `invokeBusinessAction` via MCP `run_action`. REST `/actions` is not `ai.exposed`-gated and sits outside this gate.
  - `list_actions` is unchanged.
  
  **A gate, not a queue.** Nothing is parked, nothing is held for an operator, and there is no resume path: a refused call simply did not run, and the caller confirms with its human and retries. And `confirm: true` is an unverifiable caller claim — an agent that always sends it bypasses the gate. The gate makes FORGETTING loud; it does not prove a human.
  
  Why it is worth the break: the flag was read once and consumed once, to fill a field of the `list_actions` summary. It stopped nothing. That is the failure ADR-0049 retired `tool.requiresConfirmation` for — "a SAFETY flag that is merely accepted is false compliance" — reappearing on the very key the retirement's own ledger entry told authors to move to. The contract this implements landed in `@objectstack/spec` first (#16293).
- 331a1a2: fix(security): an OAuth-connected MCP agent runs at its delegator's record depth — "you connect as yourself" becomes true (#16549)
  
  Maintainer ruling, decision batch #81 item 1 (2026-09-08), option 1: **the OAuth agent runs with the user's own permissions; the ceiling only subtracts; the diagnostic lands regardless.**
  
  **The defect, measured.** The Setup → Connect an Agent page promises, verbatim, *"you connect as yourself, and every call runs under your own permissions and row-level security."* It did not. The same sales manager, same questions, same server:
  
  | identity path | `crm_account` | `crm_opportunity` | `crm_task` |
  |:--|--:|--:|--:|
  | API key, `principalKind: human` | 9 | 23 | 45 |
  | OAuth, `principalKind: agent`, `onBehalfOf` = same user | **5** | **0** | **0** |
  
  The agent read `own` scope where the human read `viewAllRecords`, so any profile whose visibility comes from `viewAllRecords` — every manager-type profile — collapsed to *own + explicit shares*. And it was **silent**: the MCP tools answered `total: 0` with no note, so the agent reported "there are no opportunities this quarter" as a fact about the data.
  
  **The mechanism, in one line.** `mcp_agent_data_read` / `mcp_agent_data_write` are pure CAPABILITY ceilings — a `'*'` grant with no `readScope` and no `viewAllRecords`, whose own doc says *"NO row-level security … all row/owner/tenant narrowing comes from the delegating user"*. `PermissionEvaluator.getEffectiveScope` nevertheless answered `'own'` for them, because its owner-only default turns a granting-but-silent set into an owner-scoped one. That default is correct for a principal standing on its own and wrong as an input to an intersection: it made the ADR-0090 D10 fold subtract with an opinion nobody declared.
  
  **(1) Parity.** A new `PermissionEvaluator.getDeclaredScope` answers the depth a set actually *declares*, or `undefined` when every granting set is silent; `intersectDelegatedScope` reads that silence as **no opinion**, so the delegated principal's own leg contributes no owner narrowing and the delegator's depth stands — `agent ∩ user = user` for visibility. A ceiling that *does* declare a depth keeps its full subtractive force. The explain engine's `depth` layer folds through the identical function, so a report cannot describe an intersection the query did not have.
  
  ⛔ **Only visibility depth moved.** Each ceiling's remaining subtractions are now written down explicitly beside the sets themselves (`objects/default-permission-sets.ts`): `data:read` still cannot write, create, delete, export or `allowTransfer`; `data:write` still cannot `allowTransfer` or export, and `sys_*` / better-auth-managed identity tables stay read-only; neither reaches a `private`-posture object nor carries any `systemPermissions`; a dangling delegator still fails CLOSED; and share-MANAGEMENT authority is still not delegated (`hasWriteBypass` → `false`, `resolveWriteScope` → `'own'` for any on-behalf-of context). Putting `viewAllRecords` / `modifyAllRecords` on the ceiling — the ruling's other permitted route — would have granted `allowTransfer` (`MODIFY_ALL_WRITE_KEYS` covers it) and reached `private` objects through the superuser wildcard, both explicitly fenced off, which is why the fix lands on the intersection instead.
  
  **(2) The diagnostic, independent of (1).** `ISecurityService.describeDelegationNarrowing` (optional) reports whether the agent ceiling narrowed a delegated read, resolved from the same two evaluator calls the CRUD middleware stashes as `__readScope`. `McpDataBridge.diagnoseDelegation` (optional) carries it to the transport, and MCP `query_records` serves a narrowed result with `delegationNarrowed: true` plus a `warning` sentence naming the D10 intersection — the `partial` / `warning` shape `list_objects` already uses. The rows are still served; what is added is the fact the payload could not previously carry: *this count describes the ceiling, not the object.* An un-narrowed read, a non-delegated read, a bridge with no probe and a throwing probe all render exactly what they rendered before.
  
  **(3)** The Setup page's promise is untouched — it is now true rather than rewritten.
  
  Purely additive on every published surface: two new optional members, one new exported type (`DelegationNarrowing`), and one new evaluator method. No existing member changed shape, and the only behavioural change is on the delegated path with a ceiling that declares no depth.
  
  `DelegationNarrowing` is a **discriminated union** on `narrowed`, not one shape with three optional fields, because the two shapes are not symmetric once released:
  
  | direction, after release | consumer cost |
  |:--|:--|
  | ship optional fields, later tighten them to required | a compile break |
  | ship discriminated, later loosen it (a new union member, or an optional field on the `true` arm) | none |
  
  The loose shape buys nothing and forecloses the tightening. It also removes the very failure mode the method exists to prevent: `statement` is the sentence an AI consumer renders, so left optional, a consumer that forgets the `narrowed` check silently renders `undefined` — the same silence the table above measures. The five-member scope ladder it reports names the alias that already exists for it, `ObjectAccessScope` (ADR-0057 D1, `@objectstack/spec/security`), rather than minting a second declaration of one ladder; `resolveWriteScope` now names it too, so the union is spelled once instead of three times and no export is added beyond `DelegationNarrowing` itself.

### Patch Changes

- f19dbcf: Connect an Agent is reachable from the Account app, so a non-admin can mint their own key
  
  `POST /api/v1/keys` mints a `sys_api_key` bound to the **caller**, and the
  Connect-an-Agent page says the key "acts as you". But the page's only navigation
  entry sat in the Setup app, which declares `requiredPermissions:
  ['setup.access']` — so every non-admin following the shipped two-step guide, and
  every reader of the runtime's own error text (`packages/mcp/src/plugin.ts`:
  *"mint an API key (Setup → Connect an Agent, or POST /api/v1/keys)"*, and
  `README.md`), stopped at step 1 while the endpoint behind the button had accepted
  them all along. Measured before: a principal with no system permissions gets
  `403 PERMISSION_DENIED` on `GET /api/v1/meta/apps/setup` and `nav_connect_agent`
  is absent from the wire.
  
  `CONNECT_AGENT_UI_BUNDLE` now carries a **second** `navigationContributions`
  entry, targeting the `account` app's `grp_account_developer` group beside the
  `nav_account_api_keys` entry already shipping there. Measured after, over the
  real composition (real `SETUP_APP` / `ACCOUNT_APP` / `SETUP_NAV_CONTRIBUTIONS`,
  the real fold and the real RBAC-by-route filter): the same permissionless
  principal gets `200` on `GET /api/v1/meta/apps/account` with
  `grp_account_developer` carrying `['nav_account_api_keys',
  'nav_account_oauth_apps', 'nav_connect_agent']`, while `apps/setup` still
  answers `403 PERMISSION_DENIED` with `connect_agent` absent from that body.
  
  **Nothing else moves.** No backend change, no authorization change, no change to
  which permissions exist, and the published "acts as you" promise is unchanged —
  it simply becomes keepable for the users it was written for. The Setup entry
  stays exactly as it was, so admins keep the page where the guide points, and no
  gate is added or removed anywhere: a navigation contribution registers exactly
  when the page registers, so an opted-out deployment
  (`OS_MCP_SERVER_ENABLED=false`) still gets no page and neither entry.
  
  ⛔ Ungating Setup was **not** the fix, and was measured rather than assumed: the
  app-level `setup.access` gate fires before the group gate, so dropping the group
  gate alone changes nothing, and dropping both serves 14+ unrelated Setup
  surfaces (Users, Organization, Business Units, Branding, Feature Flags, …) to
  every signed-in user. ⛔ Nor was a `requiresService: 'mcp'` gate on an
  `account.app.ts` entry: the `mcp` service registers unconditionally in `init()`
  while this bundle registers behind `isMcpServerEnabled()`, so such an entry
  would outlive its page and 404 for every signed-in user on an opted-out
  deployment.
  
  Both entries deliberately share the item id `nav_connect_agent` — one
  destination, one identity. That is scoped, not a collision: `SchemaRegistry`
  keys contributions by target app and `applyNavContributions(app)` consults only
  that app's bucket, so a nav item id is unique within one app's navigation tree,
  and the translation bundles are keyed `apps.<app>.navigation.<id>`.
- 4af758d: refactor(runtime,mcp): the last two admission doors classify the `tenancy` rejection through the shared `classifyAdmissionTenancyPosture` (#17114)
  
  `@objectstack/core`'s `classifyAdmissionTenancyPosture` is the one place the
  #13906 decision 1 option A classification lives: a branded "never registered"
  rejection is the supported no-tenancy composition and answers a quiet
  `undefined`, while every other rejection becomes
  `AuthzStoreUnavailableError('tenancy', err)` — ADR-0112 `SERVICE_UNAVAILABLE` /
  503 — because the posture is an authorization INPUT and admission was never
  decided.
  
  Two admission doors were still hand-writing that classification, out of the
  declared scope of the fold that extracted it:
  
  - `@objectstack/runtime`'s `resolveExecutionContext` — the REST/dispatcher
    entry-point identity resolver;
  - `@objectstack/mcp`'s `resolveStdioTenancyPosture` — the stdio door's **async
    kernel** leg.
  
  Both now call the shared function. ⛔ **No behaviour changes at either door.**
  Tenancy posture decides which rows a caller may see, so a divergence between
  copies would be two answers to "whose data is this", and the copies are the
  stale ones by construction — the shared version is the one that will be
  maintained.
  
  **The resolution stayed at each seam, deliberately.** The extractable part is
  the classification, not the resolution: each door keeps its own accessor guard
  and hands its own former accessor expression in as the thunk, so the helper
  never learns *how* a seam reaches the service. A helper that owned the wiring
  too would be wrong for one seam or grow a flag per seam.
  
  **One neighbouring leg is deliberately NOT folded.** The stdio door's **sync**
  fallback is taken only on a `KernelBase`-shaped host with no `getServiceAsync`,
  whose accessor reports its one possible fault — nothing registered under that
  name — **unbranded**. Routing it through the shared classification would mint a
  503 outage out of a supported composition, so its bare `catch` remains that
  seam's recorded decision. A test arm now fails if that leg is ever folded.
  
  Shipped rather than `skip-changeset`: both packages publish `files[]: ["dist"]`,
  and the built `dist` of each carries the new call (2 files each, measured after
  a real build, with a symbol known-absent scoring 0 and
  `isServiceNotRegisteredError` scoring 4 in `runtime/dist` as the lit control).
  `@objectstack/mcp`'s `dist` no longer mentions `isServiceNotRegisteredError` at
  all.
- c5d270a: Point Connect-an-Agent instructions at the Account door too, so a non-admin is told a path they can actually take
  
  #17646 made the Connect-an-Agent page reachable for every signed-in user by
  adding a second `navigationContributions` entry into the **`account`** app's
  `grp_account_developer` group. It deliberately did **not** ungate Setup — that
  was measured to expose 14+ unrelated Setup surfaces — so the same principal
  still gets `403 PERMISSION_DENIED` on `GET /api/v1/meta/apps/setup`.
  
  The shipped instructions never moved. The stdio transport's refusal message and
  this package's README both said *"Setup → Connect an Agent"*, naming the one app
  a non-admin cannot open — read, in the refusal's case, at exactly the moment the
  user is stuck. Both now name **both** doors: **Account → Developer** for any
  signed-in user, **Setup → Connect an Agent** for platform admins. The Setup
  entry is unchanged and stays where admins already look.
  
  Text only — no behaviour, no gate, no authorization change.
- a484966: The TypeScript examples in these packages' **published** `README.md` now compile against the package they document — 43 of the 44 blocks the `measure-markdown-ts-blocks` census reported as syntactically valid and wrong, in documents that ship inside the npm tarball.
  
  `README.md` is listed in every one of these packages' `files[]`, so these bytes are the artefact a consumer — or a consumer's AI — reads and copies. What the census counted was not style: the examples named options the packages no longer accept, chained a method that returns a promise, and implemented interfaces they never imported.
  
  The corrections, by class:
  
  - **Legacy option vocabulary.** `@objectstack/client-react`'s hooks take `fields` / `orderBy` / `limit` / `where`, not `select` / `sort` / `top` / `filters`, and `PaginatedResult` carries `records`, not `value`. `@objectstack/service-job` takes `timeoutMs`, `@objectstack/service-queue` takes `maxAttempts`, and `IDataEngine.find` takes `where`.
  - **Async registration used synchronously.** `ObjectKernel.use()` returns `Promise<this>`, so `kernel.use(a).use(b)` does not chain; the examples now `await` each registration. `ObjectKernelConfig` has no `plugins` member.
  - **Interfaces implemented but never imported.** Several plugin examples wrote `implements Plugin` with no import, which bound to the DOM's `Plugin`; they now import `Plugin` / `PluginContext` and declare the required `init`. `PluginContext.getService<T>()` has no default type argument, so the examples that read a service now name its contract.
  - **Removed or never-existing API.** `@objectstack/driver-memory`'s default export is a legacy `onEnable` object that `kernel.use()` refuses — the quick start now registers through `DriverPlugin`; its persistence adapters take an options bag under `persistence.adapter`. `defineStack` has no `driver` key. `@objectstack/rest`'s `RestServer` takes the host `IHttpServer` first and `registerRoutes()` takes no arguments; `RouteManager` is constructed on a server. `@objectstack/spec`'s `ObjectSchema.parse()` returns the value — the `{ success, data }` envelope is `safeParse`'s. `useMutation` has no `onMutate` / mutation context.
  
  No runtime code changed and no gate was added (#18715 ruling F). One block is deliberately left: `@objectstack/knowledge-ragflow`'s README writes `source.options.datasetId`, which is what the shipped adapter reads and what `KnowledgeSourceSchema` does not declare — correcting the document either way would contradict one of the two, so the conflict is reported rather than papered over.
- 95fb417: **The declared `zod` floor moves from `^4.4.3` to `^4.6.1`**, because on zod below 4.6.1 the three standard error formatters — `z.treeifyError()`, `error.format()` and `error.flatten()` — cannot render a refusal these packages actually emit (#19581).
  
  Clause-②: no
  
  **What breaks below the new floor.** All three formatters walked an issue's `path` by reading `curr[el]` and testing it for truthiness before creating a node, so a path element naming a member of `Object.prototype` was answered by the prototype and no node was ever created. Two different failures follow:
  
  | path shape | what happened on `^4.4.3` |
  |:---|:---|
  | terminal element (`['assignments','__proto__']`, `['x','toString']`) | the inherited member is adopted as the node, then `node._errors.push(...)` runs on it — `TypeError: Cannot read properties of undefined (reading 'push')` |
  | non-terminal element (`['__proto__', …]`) | the walk continues **into** `Object.prototype` and writes the next segment onto it — the message is silently dropped from the returned tree and the process gains a global prototype key |
  
  **Why it reached this platform's consumers.** `@objectstack/spec` refuses a `__proto__` key on its open-key authoring surfaces, and that refusal's issue path is `['assignments','__proto__']` — precisely the terminal shape. Anything that formatted one of these refusals for display crashed on it, and the crash was in the formatter, not in the guard. The guards themselves are unchanged and still necessary: 4.6.1 still drops a `__proto__` key from `z.record()` and `.catchall()` output, which is what they exist to refuse.
  
  **What an upgrading consumer must do.** Nothing, if `zod` is resolved through these packages — the floor does it. A consumer that pins `zod` itself must move that pin to `^4.6.1` or higher; a pin below it reintroduces the crash on any refusal whose path names an `Object.prototype` member, including the ones these packages emit.
  
  `@objectstack/lint` also moves, but only in `devDependencies`, so nothing it publishes changes for a consumer and it takes no release here.
  
  ## The second half the floor move needs: an unknown key refuses TERMINALLY again
  
  From zod 4.5.0 an `unrecognized_keys` issue carries `continue: true`, so it no
  longer aborts the shape that raised it. Two things follow, and both were
  measured on this package with the same bodies on 4.4.3 and 4.6.1:
  
  1. **A closed shape's own refinements now run after the refusal**, adding a
     second complaint that contradicts the first.
  2. **A union containing that shape loses its envelope.** zod's
     `handleUnionResults` returns a single non-aborted member's issues
     *unwrapped* instead of raising `invalid_union`, so the union's message
     becomes whichever branch zod judged closest.
  
  At `PUT /api/v1/meta/view` that turned a retired-value refusal into the wrong
  branch's prescription. Writing `type: 'page'` on a ViewItem answered:
  
  ```
  Unrecognized key(s) on this view container: `viewKind`, `config`.
    • `viewKind` belongs to a single VIEW, not to the container. Wrap it: …
  ```
  
  — naming neither `page` nor its removal. It now answers, as it did before:
  
  ```
  config.type: 'page' was removed from the list-view `type` enum in
  @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) — …
  ```
  
  **What an upgrading consumer must do.** Nothing. No key or value changed
  status: everything this package accepted before it accepts now, and everything
  it refused it still refuses. What changed is which of several competing
  complaints an author reads, and that a refusal behind a union is again
  reported as `invalid_union` with its branches, which is what `z.treeifyError()`
  and this package's own `formatZodError` expand.
  
  ⚠️ A closed shape declared with a bare `z.object(…).strict()` or
  `z.strictObject(…)` — zod's own, not this package's `strictObject` — does NOT
  get this and will still collapse its union. Build closed authoring shapes with
  `strictObject`, or re-declare an existing one through `closedObject`.
- 3977410: docs(mcp): the README no longer promises that Claude Desktop reaches intranet deployments — *Add custom connector* is the claude.ai connector system and dials from Anthropic's servers (#16882)
  
  `packages/mcp/README.md` grouped the clients by **where the client application runs**: "Local clients (Claude Code / Desktop) can reach intranet deployments; claude.ai web connectors additionally need the endpoint publicly reachable." That grouping is wrong for Claude Desktop. Its *Settings → Connectors → Add custom connector* flow is the same claude.ai connector system, and the connection to the MCP server is made **from Anthropic's servers** — Anthropic's custom-connector documentation requires the server to be reachable over the public internet from Anthropic's IP ranges and states that a server on a private corporate network, behind a VPN, or blocked by a firewall will not connect. An operator following the old sentence pointed Claude Desktop at an intranet address and the failure surfaced inside a third-party client, with nothing to connect it back to our instructions.
  
  The README now groups by **where the connection is made from**, which is the mechanism and does not go stale when a client's dialog is redesigned:
  
  - **Claude Code** (`claude mcp add`, or the plugin) dials the endpoint from your own machine, so `localhost` and intranet-only deployments work — this is the door that genuinely reaches a private deployment, and the README now names it as such.
  - **claude.ai (web) and Claude Desktop** go through the one claude.ai custom-connector system and need public HTTPS; a locally trusted certificate does not make a private address reachable.
  
  Documentation only — no exported symbol, endpoint, schema or runtime behaviour changes. The `patch` bump is because `README.md` is in this package's published `files[]`, so the corrected text ships to the npm page.
- 46cf705: fix(mcp): refuse undeclared argument keys on every MCP tool instead of stripping them
  
  `query_records` answered `{"objectName":"crm_opportunity","sort":"-amount","limit":3}` with `200`
  and rows in seed order, and `{"objectName":"crm_opportunity","filters":[["name","contains","Meridian"]]}`
  with `200` and the full unfiltered set. Neither key is declared, and zod's strip default — reached
  through the MCP SDK's raw-shape wrap — deleted both before the handler ran, so the handler could not
  report what it never received. Nothing in either payload distinguished it from a real answer, and the
  consumer of these tools is an AI agent: it reads a successful response and reports the wrong answer
  confidently. A dropped sort key answers a differently ORDERED set; a dropped filter key answers a
  WIDER one.
  
  All eleven tools held that posture; none refused. Each tool's `inputSchema` is now a built strict
  object, so an undeclared key is refused before dispatch, the data bridge is never reached, and
  `tools/list` advertises `additionalProperties: false` — the closed set is readable off the schema
  rather than discoverable only by being refused. The refusal names the offending key and, where the
  spelling is recognisable, the declared one to send instead.
  
  Spellings that used to be accepted-and-ignored, and what to send now. Every one of them was already
  inert: it was dropped, and the call proceeded exactly as if it had never been sent.
  
  | previously sent and ignored | send instead | on |
  | :-- | :-- | :-- |
  | `sort`, `sortBy`, `order`, `order_by` | `orderBy` | `query_records` |
  | `filters`, `filter`, `conditions`, `criteria` | `where` | `query_records` |
  | `select`, `columns`, `projection` | `fields` | `query_records` |
  | `pageSize`, `top`, `take` | `limit` | `query_records` |
  | `skip`, `start` | `offset` | `query_records` |
  | `filters`, `filter`, `conditions` | `where` | `aggregate_records` |
  | `metrics`, `aggregates`, `aggs` | `aggregations` | `aggregate_records` |
  | `group_by` | `groupBy` | `aggregate_records` |
  | `tz`, `timeZone` | `timezone` | `aggregate_records` |
  | `object`, `table` | `objectName` | every object-scoped tool |
  | `id`, `record_id` | `recordId` | `get_record`, `update_record`, `delete_record`, `run_action` |
  | `record`, `values`, `fields` | `data` | `create_record`, `update_record` |
  | `action`, `name`, `action_name` | `actionName` | `run_action` |
  | `args`, `input`, `arguments`, `parameters` | `params` | `run_action` |
  | `formula`, `expr`, `cel` | `expression` | `validate_expression` |
  
  A key outside this table is refused with its name echoed back and a closest-declared-key suggestion
  when one is within a length-relative edit distance.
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
- Updated dependencies [839d1b0]
- Updated dependencies [2fc092b]
- Updated dependencies [2dfe070]
- Updated dependencies [6059b29]
- Updated dependencies [88a072e]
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
- Updated dependencies [de62769]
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
- Updated dependencies [e7ff9c2]
- Updated dependencies [75237a9]
- Updated dependencies [920f887]
- Updated dependencies [497655f]
- Updated dependencies [ada7012]
- Updated dependencies [3a9ad22]
- Updated dependencies [758ac40]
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
- Updated dependencies [fe0ae5c]
- Updated dependencies [99fcb4a]
- Updated dependencies [55095cc]
- Updated dependencies [0f1cd83]
- Updated dependencies [a3d4c59]
- Updated dependencies [9be2b59]
- Updated dependencies [74832b6]
- Updated dependencies [1aa5026]
- Updated dependencies [2b80461]
- Updated dependencies [2bdb81f]
- Updated dependencies [b9d5422]
- Updated dependencies [c7448dc]
- Updated dependencies [627382b]
- Updated dependencies [627382b]
- Updated dependencies [0b31d90]
- Updated dependencies [e75cc3c]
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
- Updated dependencies [a9fb83e]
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
- Updated dependencies [7465eeb]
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
- Updated dependencies [fe677ae]
- Updated dependencies [8d1f7ab]
- Updated dependencies [cfc3bcf]
- Updated dependencies [dd1b803]
- Updated dependencies [03d6cb0]
- Updated dependencies [9e7824a]
- Updated dependencies [437bb0d]
- Updated dependencies [49144fc]
- Updated dependencies [e2c4e12]
- Updated dependencies [08c8484]
- Updated dependencies [93cfc3f]
- Updated dependencies [6ac33a5]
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
- Updated dependencies [f6ceddc]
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
- Updated dependencies [80aef80]
- Updated dependencies [c3ebe4a]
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
- Updated dependencies [71629a1]
- Updated dependencies [0a56d3b]
- Updated dependencies [f8e5790]
- Updated dependencies [d2c1d19]
- Updated dependencies [681871e]
- Updated dependencies [54e8234]
- Updated dependencies [288fe9c]
- Updated dependencies [d127f9b]
- Updated dependencies [4bbf766]
- Updated dependencies [c17b494]
- Updated dependencies [d414e2b]
- Updated dependencies [af98a04]
- Updated dependencies [43cbe14]
- Updated dependencies [c86d351]
- Updated dependencies [6e3462d]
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
- Updated dependencies [5a95b0e]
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
- Updated dependencies [5505646]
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
  - @objectstack/core@17.5.0
  - @objectstack/types@17.5.0
  - @objectstack/formula@17.5.0

## 17.4.0

### Patch Changes

- 17f8604: The MCP stdio transport now vets an API key's organization against the deployment's tenancy posture, instead of trusting the key's own stored claim.
  
  `resolveStdioExecutionContext` — the whole of this transport's authorization, since every caller on it is an API key by construction and there is no session path — built its own header map and called `resolveAuthzContext` with no `tenancyPosture`. Both posture-conditional API-key refusals are gated on the caller supplying one (`organization_required` at admission, `organization_membership_ended` after grants), so a door that supplied none ran neither: the key's `sys_api_key.active_organization_id`, never re-checked against current membership, became the request's tenant. Under a wall-enforcing posture a key stamped with an organization its owner had left read and wrote that organization's rows through this door.
  
  The posture is now derived in the plugin's `start()`, where the kernel is reachable, and threaded into the resolver. What changes for a deployment:
  
  - Under `isolated` or `group`, a stdio transport configured with a key whose owner is no longer a member of the organization the key names refuses to start, and a key already live is refused on its next call. Under `isolated`, an organization-less key is refused the same way. Both refusals are logged server-side naming the key, principal, organization and reason; nothing about them reaches the caller.
  - A kernel that registers no `tenancy` service is unaffected: no organization wall exists there, so no posture-conditional refusal is made. That is the supported composition, not a degraded one.
  - A `tenancy` service that is registered and **fails to build** now raises `SERVICE_UNAVAILABLE` (503) rather than reading as "no posture". A posture that could not be read is not a posture that is absent, and admitting on one is the permissive-on-failure shape this repair exists to avoid.
  
  The posture is re-read per call, on the same schedule as the identity beside it (ADR-0101 D1), so a wall that comes up or a membership that ends mid-session takes effect on the next call rather than at the next restart.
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
- Updated dependencies [6d4d5d3]
- Updated dependencies [ed5d557]
- Updated dependencies [bca21f7]
- Updated dependencies [e9fcd6b]
- Updated dependencies [2025b1f]
- Updated dependencies [1a7a7c9]
- Updated dependencies [e9fcd6b]
- Updated dependencies [ef3a138]
- Updated dependencies [68d5dfd]
- Updated dependencies [3e21cf0]
- Updated dependencies [4cfc93b]
- Updated dependencies [098cbb7]
- Updated dependencies [efd6b43]
- Updated dependencies [859ded3]
- Updated dependencies [fa125f3]
- Updated dependencies [74628d9]
- Updated dependencies [a646120]
- Updated dependencies [6f1ce7d]
- Updated dependencies [7778115]
- Updated dependencies [86c75f4]
- Updated dependencies [2c753fe]
- Updated dependencies [52804cd]
- Updated dependencies [3f89967]
- Updated dependencies [53cf263]
- Updated dependencies [21aabbc]
- Updated dependencies [9c270bb]
- Updated dependencies [76c8c5a]
- Updated dependencies [088f761]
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
- Updated dependencies [cc00df2]
- Updated dependencies [f4e6adf]
- Updated dependencies [ee4a59b]
- Updated dependencies [4db3c61]
- Updated dependencies [5ca314a]
- Updated dependencies [e0af1a8]
- Updated dependencies [4771bd9]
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
- Updated dependencies [e9fcd6b]
- Updated dependencies [9bcd9be]
- Updated dependencies [b398ad2]
- Updated dependencies [99261a7]
- Updated dependencies [81b426f]
- Updated dependencies [001af1c]
- Updated dependencies [fb77aa5]
- Updated dependencies [3d3f60e]
- Updated dependencies [581d8f8]
- Updated dependencies [f81afe3]
- Updated dependencies [40a44b9]
- Updated dependencies [f89812e]
- Updated dependencies [7a7fb03]
- Updated dependencies [8fd246d]
  - @objectstack/spec@17.4.0
  - @objectstack/core@17.4.0
  - @objectstack/formula@17.4.0
  - @objectstack/types@17.4.0

## 17.3.0

### Minor Changes

- e29fc21: Tools bridged from an AI service's `ToolRegistry` now reach MCP clients with the
  input schema their definition declares, and the arguments a client sends now
  reach the tool.
  
  `MCPServerRuntime.registerToolFromDefinition` passed a name, a description and
  three annotation hints to `McpServer.registerTool` and never read
  `tool.parameters`. Measured over a real `StdioServerTransport` at `74049254`, a
  bridged `query_records` declaring
  `{ objectName: string (required), limit: number }` was served to `tools/list` as
  `inputSchema: { "type": "object", "properties": {} }` — the SDK's synthesised
  empty schema, i.e. a positive claim that the tool takes no arguments — and a
  `tools/call` carrying `{ objectName: 'task', limit: 5 }` reached
  `toolRegistry.execute` as `input: {}`.
  
  The second half was invisible for the same reason as the first. The handler read
  `extra.arguments`, a member `RequestHandlerExtra` does not have in any version of
  the SDK this package has depended on, so it was always `undefined`; and
  `McpServer.executeToolHandler()` branches on `tool.inputSchema`, invoking a
  schema-less tool as `handler(extra)`. Declaring the schema is what makes the SDK
  hand the call's arguments to the handler at all, so both halves are one fix.
  
  `AIToolDefinition.parameters` is JSON Schema and `registerTool` accepts only Zod
  — a raw JSON Schema object reaches the SDK's `getZodSchemaObject()` and throws
  `inputSchema must be a Zod schema or raw shape, received an unrecognized object`
  — so the new `toolInputSchema()` converts it with `zod@4`'s own
  `fromJSONSchema`, adding no dependency. The SDK converts the result straight back
  to JSON Schema for `tools/list`; properties, types, descriptions, `required`,
  enums, nested objects and `anyOf`/`oneOf` survive the round trip.
  
  Two consequences worth stating rather than discovering. Declaring an
  `inputSchema` is also what turns on `McpServer.validateToolInput()`, which this
  SDK offers no way to decline: a call whose arguments do not match the declared
  schema is now answered with an `isError` result naming the offending field
  instead of being executed with `{}`. And a definition whose `parameters` does not
  describe an object — absent, `{}`, or untyped — is bridged with a loose empty
  object, which advertises exactly what the SDK synthesised before and constrains
  nothing, so a tool that genuinely declares no arguments behaves as it did.
  
  The docblocks were the reason this survived a reading: `bridgeTools` claimed each
  tool became "an MCP tool with the same name, description, and JSON Schema
  parameters", and the comment on the call claimed the schema was passed "as
  annotations metadata" — through an `annotations` object that carries only
  `destructiveHint` / `readOnlyHint` / `openWorldHint`, and is typed to accept
  nothing else. Both now describe what the code does.

### Patch Changes

- a392dbf: fix(ai): author the CANONICAL agent id everywhere the platform teaches one — Studio's pin, the MCP prompt example, and the lint's value roster (#14461)
  
  `skills/objectstack-ai` tells authors that `data_chat` and `metadata_assistant`
  "are **not** vocabulary — always write `ask` / `build`". The platform then
  taught the opposite from every live example it ships. Nothing was broken at
  runtime; what was wrong is what an author copies.
  
  **Studio's pin.** `studio.app.ts` was the repo's ONLY `app.defaultAgent` usage,
  and it spelled the alias:
  
  ```
  - defaultAgent: 'metadata_assistant',
  + defaultAgent: 'build',
  ```
  
  The triage card left this undecidable — if the cloud plugin registered the
  agent under the legacy id, re-pinning would be a behaviour change in a
  consumer this repo cannot see. Measured instead of assumed, at `cloud`
  `main@3856fbf7`: `service-ai-studio/src/agents/metadata-assistant-agent.ts:12,40`
  ships the record as `name: BUILD_AGENT_NAME` = `'build'`, and `plugin.ts:58`
  registers `metadata_assistant` as a **one-way, resolution-only** legacy alias.
  The canonical id *is* `build`; the old pin reached it by detour.
  
  Nor is the re-pin cosmetic. Alias resolution depends on an in-memory
  `registerAgentAlias` call having run at plugin init, and cloud carries two
  defensive docblocks about that registration silently no-op'ing for real under
  bundle load ordering (`service-ai-studio/src/plugin.ts:44-57`,
  `service-ai/src/agent-runtime.ts:30-41` — "a missed alias must never hide a
  real platform agent like `build`"). The canonical id never touches the alias
  table, so this drops a load-order dependency from the platform's own flagship
  authoring surface. On the UI side nothing moves: `objectui`'s
  `AGENT_ALIAS_GROUPS` is bidirectional and canonical-first, and
  `SURFACE_DEFAULT['studio-build']` was already `'build'`.
  
  **The MCP prompt example.** `mcp-server-runtime.ts`'s `agent_prompt` argument
  described itself as `'Name of the agent to load (e.g. "data_chat",
  "metadata_assistant")'` — two retired aliases, neither canonical id present.
  That string is served to every MCP client asking what to pass, so the one
  surface that suggests a spelling to an LLM suggested the two the catalogue
  forbids. Now `(e.g. "ask", "build")`.
  
  **The lint's value roster.** `validate-ai-agent-authoring`'s `defaultAgent`
  **value** limb reused the four-name `PLATFORM_AGENT_NAMES` set, so it
  deliberately passed `metadata_assistant` — the gate that exists to make
  authoring mistakes loud waved through the exact spelling the catalogue bans,
  which is the silent-tolerance shape ADR-0078 exists to close, committed by the
  gate itself. The two limbs now read different tables, because they ask
  different questions:
  
  - **declaration limb** — unchanged, still all four names. Declaring
    `metadata_assistant` shadows the `build` record through the alias exactly as
    declaring `build` does.
  - **value limb** — canonical `ask` / `build` only. A legacy alias gets its own
    rule id `default-agent-legacy-alias` (exported) and its own wording, because
    an alias **resolves** (the app gets the agent it meant — a spelling defect)
    while an unknown name does **not** (the pin is inert). Describing the alias
    as "no effect" would send an author hunting a bug that is not there.
  
  Both of the #6041 ruling's operative decisions are kept intact: still
  `warning` tier, still no Zod enum narrowing. `defaultAgent: 'metadata_assistant'`
  keeps parsing, building, and resolving — the only change is that authoring it
  now says so.
  
  Not breaking: nothing an author can write was removed, and both aliases stay
  resolvable for old bookmarks and persisted `agent_id`s, which is the only job
  ADR-0063 §2 ever gave them.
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
- c39369d: fix(mcp): assert `openWorldHint: false` only for platform-registered tool names (#13350)
  
  The MCP tool bridge (`registerToolFromDefinition` in `mcp-server-runtime.ts`)
  put `openWorldHint: false` in every bridged tool's `annotations` — for every
  tool an app registers under its own name as well as the platform's own. No
  source existed for that claim: `AIToolDefinition` has no member expressing it,
  so the `false` was a property of the bridge file presented to every MCP client
  as a property of the tool. An app tool that calls a weather API, an LLM or any
  other outbound service was announced as having a closed, well-defined domain of
  interaction. Same defect class as the `readOnlyHint` / `destructiveHint` repair
  that preceded it.
  
  The hint is now derived from `PLATFORM_PROVIDED_TOOL_NAMES`
  (`@objectstack/spec/system`) — the canonical registry of the statically named
  tools the cloud AI runtime registers, and the same registry the bridge's
  existing `readOnlyHint` name fallback is pinned to as a subset. A platform name
  keeps `openWorldHint: false`, which is known-correct: those tools act on this
  stack's own records and metadata. Every other bridged tool is served **no
  `openWorldHint` key at all**.
  
  ⚠️ **What omission means here, and why it differs from the sibling hints.**
  `@modelcontextprotocol/sdk` 1.30.0 documents `openWorldHint` as `Default: true`
  (`ToolAnnotationsSchema`), so an app tool that declares nothing is now read by
  a conforming host as reaching an **open** world — where before it was told the
  world was closed. That is the intended direction: the bridge has no source for
  an app tool, and the protocol's own default is a better answer than a
  fabricated one. It is the opposite of the `readOnlyHint` (`Default: false`) and
  `destructiveHint` (`Default: true`) cases, where omission lands on the cautious
  reading; the asymmetry is documented at the derivation site so it is not
  "tidied" back into the defect.
  
  Hosts that keyed behaviour off a bridged app tool's `openWorldHint: false` will
  now see the annotation absent. The platform tools' `false` is unchanged, and
  the object-CRUD and action bridges in `mcp-http-tools.ts` — including
  `run_action`'s deliberate `openWorldHint: true` — are untouched.
  
  Making the hint a property of the tool (a declared member on
  `AIToolDefinition`, with action-backed tools inheriting `run_action`'s
  `openWorldHint: true`) is a public contract extension and was ruled a
  follow-up; this is the zero-contract-change half.
- 8af8c2e: docs(mcp): correct `MCPServerPlugin`'s docblock to the canonical stdio switch (#14473)
  
  The class docblock still taught the **pre-split** stdio trigger. Step 2 said the
  long-lived transport starts "only when `autoStart` is enabled or
  `OS_MCP_SERVER_ENABLED` is explicitly `true`", and the Environment Variables
  block said explicit `true` "additionally auto-starts the stdio transport".
  Neither named `OS_MCP_STDIO_ENABLED` — the canonical switch — anywhere.
  
  About 100 lines below it, the code says the opposite. `resolveMcpStdioAutoStart()`
  reads `OS_MCP_STDIO_ENABLED` first and returns it clean; `OS_MCP_SERVER_ENABLED=true`
  falls through to a legacy branch flagged `viaDeprecatedAlias`, and `start()` warns
  that this trigger is DEPRECATED. So an author following the docblock got a working
  transport **plus a deprecation warning at every boot**, with no way from this file
  to learn the right spelling.
  
  This is a published surface, not an internal note: `MCPServerPlugin` is exported
  from the package entry, `dts` emit is on, and `files` ships `dist` — so the
  docblock reaches consumers as `dist/index.d.ts` and renders in editor
  IntelliSense. It had already cost something once: the published
  `skills/objectstack-ai` MCP section was written from this docblock and inherited
  the same error, caught in contract review and fixed in PR #14463.
  
  Now:
  
  - **step 2** — starts "only when `autoStart` is enabled or `OS_MCP_STDIO_ENABLED`
    is truthy";
  - **Environment Variables** — `OS_MCP_SERVER_ENABLED` is described as the
    default-on **HTTP** gate only; `OS_MCP_STDIO_ENABLED` is listed as the stdio
    transport's own switch (default OFF); and the legacy trigger is marked
    deprecated **in the runtime warning's own words**, copied verbatim from the
    `ctx.logger.warn` below rather than paraphrased, so the two cannot drift into
    two phrasings of one rule.
  
  Comments only — no behaviour change.
- 6193e57: fix(mcp): pin the tool bridge's two hand-copied safety name sets in the direction the old pin could not see (#13486)
  
  `mcp-server-runtime.ts` keeps two literal name sets — `PLATFORM_READ_ONLY_TOOL_NAMES`
  and `PLATFORM_DESTRUCTIVE_TOOL_NAMES` — that `safetyAnnotations` consults to decide a
  bridged tool's `readOnlyHint` / `destructiveHint` when the definition declares nothing.
  Both are hand copies of `PLATFORM_TOOLS_BY_PACKAGE` (`@objectstack/spec/system`), and
  the docblock claimed a sibling pin held them there.
  
  It held them in one direction only. That pin bridges `[...PLATFORM_PROVIDED_TOOL_NAMES]`
  and asserts every annotated name is in the registry, so its **iteration source is the
  registry**: it sees a name added to a local set that the platform never registers. A name
  **withdrawn** from `PLATFORM_TOOLS_BY_PACKAGE` while it stays in a local set is not among
  the tools it bridges at all — nothing drives it, nothing is annotated, and the case stays
  green over exactly the drift it is named for.
  
  The harm in that direction is not "a tool the platform no longer registers keeps a hint".
  These sets annotate **by name**, so once a name leaves the registry, a **plugin**
  registering a tool of that name inherits a `readOnlyHint` it never declared — a read-only
  promise the plugin may not honour, handed to it by a stale literal. That is what makes the
  gap worth closing while the data is still clean.
  
  The new pin iterates the thing that can drift — the two sets — and checks each name
  against the registry, plus a coverage guard that fails if the module exports a
  name-keyed safety set the pin does not cover. Reaching the sets from a test required
  exporting them from `mcp-server-runtime.ts`; they are deliberately **not** re-exported
  from `index.ts`, so `dist/index.d.ts` and the package's published surface are unchanged.
  No runtime behaviour changes: no name was added, removed or reclassified, and all six
  were re-verified present in the registry (size 30).
  
  `worldAnnotation` is untouched on purpose. It reads `PLATFORM_PROVIDED_TOOL_NAMES`
  directly, so derivation and pin share one source and a withdrawn name simply stops being
  annotated — the shape that does not get this disease, kept as the contrast.
- 4ceae8a: MCP stdio transport now serves the workspace's CONFIGURED timezone/locale
  instead of the manifest defaults
  
  The stdio transport resolved its localization inside `MCPServerPlugin.start()`.
  `SettingsServicePlugin` registers its service in `init()` but binds its data
  engine from a `kernel:ready` hook registered in its own `start()`, and every
  plugin's `start()` body runs strictly before the first `kernel:ready` handler —
  so that read was inside the settings bind window under **every** composition
  order. Being ordered after the settings plugin did not help, and the
  `optionalDependencies` edge that repairs the neighbouring ordering defects would
  not have moved it either.
  
  In that window the read does not fail: the empty in-memory fallback plus the
  manifest defaults answer with `source: 'default'`, so `resolveLocalizationContext`
  returned `UTC` / `en-US` and reported success, never reaching its direct
  `sys_setting` fallback. The value is then held for the life of the transport by
  design, so a long-lived stdio MCP server served every call with `UTC` / `en-US`
  on a workspace whose persisted `localization` settings said otherwise, and never
  self-corrected.
  
  The resolution now happens from a `kernel:bootstrapped` hook — the earliest phase
  strictly after the bind, and the one `SettingsService.reportPreBindRead` names as
  the remedy — memoized so it stays one resolution for the life of the transport
  rather than a per-call settings read. A host that never fires the boot hooks
  resolves it lazily at first use instead, so nothing can deadlock on a hook that
  never arrives.
  
  **Behaviour change on a declared setting**: a deployment that has configured
  `localization.timezone` / `localization.locale` / `localization.currency` will
  see those values take effect on the stdio MCP surface, where it previously
  always received the platform defaults. Formula evaluation (`ctx.timezone`) and
  message localization on that surface change accordingly.
- 48318f7: The stdio MCP transport no longer freezes a pre-bind localization when a data call races the boot. #11580 moved the localization read onto a `kernel:bootstrapped` hook, but its lazy entry point memoized whatever the FIRST read produced — and the transport goes live inside `MCPServerPlugin.start()`, before the remaining plugins' `start()` bodies and before every `kernel:ready` handler, which is where `SettingsServicePlugin` binds its data engine. A client fast enough to send a data call in that stretch resolved localization pre-bind, received `UTC` / `en-US` from the manifest defaults, and kept them for the life of the process — the narrow race turning into the permanent wrong value #11580 was about.
  
  The memo is now armed by the bind rather than by the first read: a resolution taken while the settings bind window is still open is answered but not kept, so a call arriving after the bind (even before `kernel:bootstrapped`) already sees the configured value, and the first resolution taken once the window has closed is the one that lives for the life of the transport. #7279's steady state is unchanged — one resolution, never a per-call settings read — because the `kernel:bootstrapped` hook takes that resolution the moment the window closes. A host that never fires the boot hooks (a bare kernel, a test harness) still answers rather than deadlocking, which is why the read is not made to wait for the bind.
- 3ec8646: Bridged MCP tools are now annotated from what their definition DECLARES, not from a seven-name allowlist. `registerToolFromDefinition` built both safety hints as membership tests against two literal sets (`READ_ONLY_TOOLS`, 6 names; `DESTRUCTIVE_TOOLS`, 1), so every tool outside them — every tool an app registers under its own name, and every action-backed tool (`delete_opportunity`, `void_invoice`, `archive_account`, …) — reached each MCP client as `readOnlyHint: false, destructiveHint: false`. That pair is not a missing annotation: it is a positive claim of "not read-only, and not destructive", on the one field an MCP host reads to decide whether to interrupt the user before a call, so a destructive action-backed tool arrived flagged as safe. It also inverted the protocol's own conservative default (`@modelcontextprotocol/sdk` 1.30.0 documents `destructiveHint` as `Default: true`).
  
  The declared source is `AIToolDefinition.requiresConfirmation` — the runtime contract member that already carries the framework's one maintainer-ruled definition of destructive (`actionLooksDestructive`, #7828 Option A, whose output `summarizeAction` writes into that very field). ⛔ Nothing here restores the retired metadata key `ToolSchema.requiresConfirmation`, which ADR-0033 §2 removed and which still hard-rejects; it is a different member, on a different object, at a different layer, and no metadata author can reach the one read here.
  
  What a `tools/list` now serves, per tool:
  
  - **declares `requiresConfirmation: true`** → `destructiveHint: true, readOnlyHint: false` (was `destructiveHint: false`). ⚠️ Hosts will start prompting before these calls, which is the point of the change and the intended direction.
  - **declares `requiresConfirmation: false`** → `destructiveHint: false`, no `readOnlyHint` (was an asserted `readOnlyHint: false`; the MCP default is `false`, so nothing changes for a conforming host).
  - **declares nothing** → NEITHER hint (was `false, false`). MCP has no spelling for "unknown" other than absence, so the protocol's own defaults apply — `readOnlyHint` false, `destructiveHint` **true** — instead of a value this bridge cannot source.
  - **a platform tool name** (`list_objects`, `describe_object`, `query_records`, `get_record`, `aggregate_data`, `delete_field`) → unchanged, as an explicit last-resort fallback for the names the platform itself registers, now outranked by anything the definition declares and pinned to be a subset of `PLATFORM_PROVIDED_TOOL_NAMES`.
  
  One name left the read-only fallback: `aggregate_records` is not a platform tool name (`aggregate_data` is) — it belongs to the object-CRUD bridge, which registers it, annotated `readOnlyHint: true`, at its own site in `mcp-http-tools.ts`, so nothing loses that annotation where it is actually served. `openWorldHint: false` is unchanged for every bridged tool.
- 8649b39: `CONNECT_AGENT_PAGE` is declared `: Page` (type-level only; no runtime change) so export-shape page discovery can see it. It reaches the kernel through `CONNECT_AGENT_UI_BUNDLE.pages`, but was authored as a bare `export const CONNECT_AGENT_PAGE = { … }` with per-field `as const` — the same shape `MarketplaceInstalledPage` shipped in before #11574, and invisible to the export-shape scan the canonical-envelope gates (#11255, #11480) discover their population with. A new repo-wide gate, `check:page-declaration-shape`, now closes the class: every identifier in a bundle's `pages:` array must be declared `export const X: Page =` or through `definePage()` (#11576).
- Updated dependencies [809d417]
- Updated dependencies [387e231]
- Updated dependencies [f794e4e]
- Updated dependencies [cae2169]
- Updated dependencies [b812a54]
- Updated dependencies [2d4fa75]
- Updated dependencies [0e4e51b]
- Updated dependencies [e84bbf6]
- Updated dependencies [effae80]
- Updated dependencies [efb3513]
- Updated dependencies [d62f990]
- Updated dependencies [c45d8e6]
- Updated dependencies [2e3e8c7]
- Updated dependencies [e621291]
- Updated dependencies [655b106]
- Updated dependencies [40a93b5]
- Updated dependencies [101ad2c]
- Updated dependencies [d5b330d]
- Updated dependencies [dda969c]
- Updated dependencies [1f45690]
- Updated dependencies [277948f]
- Updated dependencies [8bdd955]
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
- Updated dependencies [97bcd99]
- Updated dependencies [df59de0]
- Updated dependencies [96e25a8]
- Updated dependencies [713f83f]
- Updated dependencies [77d4b3c]
- Updated dependencies [f75a38a]
- Updated dependencies [7a25e7d]
- Updated dependencies [1fa05a6]
- Updated dependencies [c85a265]
- Updated dependencies [dcb10a5]
- Updated dependencies [773a999]
- Updated dependencies [35dffea]
- Updated dependencies [d8024f0]
- Updated dependencies [8120808]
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
- Updated dependencies [a81aa9d]
- Updated dependencies [64baa68]
- Updated dependencies [9fa70d7]
- Updated dependencies [09db64a]
- Updated dependencies [92916e7]
- Updated dependencies [a84f3ea]
- Updated dependencies [f2eaae8]
- Updated dependencies [56c093c]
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
- Updated dependencies [1d8ad0f]
- Updated dependencies [9738c35]
- Updated dependencies [f887e52]
- Updated dependencies [881f8d8]
- Updated dependencies [3bfa1e6]
- Updated dependencies [0a8ebf3]
- Updated dependencies [901355c]
- Updated dependencies [34ce8e7]
- Updated dependencies [33681ea]
- Updated dependencies [bfe13c8]
- Updated dependencies [0fb3044]
- Updated dependencies [4635f3e]
- Updated dependencies [fd289be]
- Updated dependencies [ee3595c]
- Updated dependencies [b2eab95]
- Updated dependencies [93940d4]
- Updated dependencies [3a04b01]
- Updated dependencies [45b9051]
- Updated dependencies [b9e9227]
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
- Updated dependencies [22e5236]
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
- Updated dependencies [7131f12]
- Updated dependencies [aa5994e]
- Updated dependencies [be93457]
- Updated dependencies [a65db76]
- Updated dependencies [2cf5a96]
- Updated dependencies [15eb2c9]
- Updated dependencies [5691b07]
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
- Updated dependencies [cce0aa9]
- Updated dependencies [e764507]
- Updated dependencies [cff17af]
- Updated dependencies [39404f3]
- Updated dependencies [ca1965f]
- Updated dependencies [8619f95]
- Updated dependencies [b706af9]
- Updated dependencies [db8c288]
- Updated dependencies [0e5fe7f]
- Updated dependencies [add4360]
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
- Updated dependencies [f7b25c5]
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
- Updated dependencies [87ad30c]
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
- Updated dependencies [038f333]
- Updated dependencies [644ad50]
- Updated dependencies [9735662]
- Updated dependencies [4d5b4f8]
- Updated dependencies [0da7cd2]
- Updated dependencies [28a5c3e]
- Updated dependencies [4bc18e5]
  - @objectstack/spec@17.3.0
  - @objectstack/core@17.3.0
  - @objectstack/types@17.3.0
  - @objectstack/formula@17.3.0

## 17.2.0

### Minor Changes

- 502dc6f: fix(mcp): the stdio MCP transport assembles its ExecutionContext with the shared assembler, and resolves localization (#7279)
  
  `resolveStdioExecutionContext` was the last hand-written `ExecutionContext`
  assembly on the platform. #6216 converged the dispatcher, REST and share-link
  sites onto `assembleExecutionContext`; this face was not in that card's
  inventory, so it kept building the envelope field-by-field — and fell behind it
  in two ways.
  
  | field | before | after |
  |---|---|---|
  | `tabPermissions` | dropped | **carried** |
  | `timezone` / `locale` / `currency` | **resolved not at all** | **carried** (workspace values) |
  | `accessToken` | absent by omission | **withheld by decision, on the record** |
  | `positions` / `permissions` / `systemPermissions` / `userId` / `tenantId` / `email` / `posture` / `org_user_ids` / `accessible_org_ids` | carried | carried, unchanged |
  
  ## ⚠️ This changes output on the stdio surface — it is NOT a no-op
  
  **Formula fields evaluated during a stdio call move from `UTC` to the
  workspace timezone.** The read path threads `ExecutionContext.timezone` into
  `ExpressionEngine.evaluate`, which defaults to `UTC` when the context carries
  none (`cel-engine.ts`: `ctx.timezone ?? 'UTC'`). Every stdio call previously
  carried none. **A date-bucketing formula can therefore return a different
  calendar day than it did before this change** — for a workspace whose timezone
  is not UTC, that is the point: the same record read over REST and over stdio
  now agree, where before they could disagree by a day.
  
  Two smaller shifts ride along:
  
  - **Denial messages localize.** A read refused by CRUD/FLS or RLS renders in the
    workspace language (`userFacingDenialMessage`, `opCtx.context?.locale`) instead
    of English.
  - **Date-dependent driver generation on the write doors** (autonumber
    `{YYYYMMDD}` tokens) resolves its calendar day from the workspace timezone.
    `buildDriverOptions`' `hasTz` gate (`execCtx?.timezone !== undefined`) is one
    of the few places where a field's ABSENCE is a meaningful state, and a stdio
    call crosses it for the first time. Pinned in both directions by
    `packages/objectql/src/engine-timezone-presence-gate.test.ts`.
  
  If a deployment's workspace timezone is unset, `resolveLocalizationContext`
  falls back to `UTC` / `en-US` — the values this face effectively used before —
  and nothing changes for it.
  
  ## `accessToken` is withheld, deliberately, and now says so
  
  The stdio face's credential is a **long-lived `osk_` API key** read from
  `OS_MCP_STDIO_API_KEY`, not a session bearer. `ExecutionContext.accessToken` is
  a **published hook surface** (`session.accessToken`, `spec/data/hook.zod.ts`),
  so handing every `beforeFind`/`afterFind` a credential with far longer life than
  the session token that surface was designed around is a product decision nobody
  has made. This face passes `accessToken: undefined` with the reason written
  down, matching the REST precedent. (It is also unreachable here: the value is
  assigned only inside `resolve-authz-context.ts`'s
  `if (!userId && typeof input.getSession === 'function')` branch, and this call
  passes no `getSession`. The test injects a sentinel token at the seam anyway, so
  the *decision* is pinned rather than the accident.)
  
  ## Cost, and where it is paid
  
  `resolveStdioExecutionContext` still re-resolves the **identity** on every call,
  deliberately — ADR-0101 D1, so a revoked key stops working on the next one.
  Localization is resolved **once, in `start()`**, and reused: the key's tenant
  cannot change mid-session, and up to three settings reads per MCP call on a
  long-lived process is not acceptable steady state.

### Patch Changes

- Updated dependencies [6936d07]
- Updated dependencies [59eb04d]
- Updated dependencies [9f05b7d]
- Updated dependencies [3b2af5e]
- Updated dependencies [7d2d112]
- Updated dependencies [5fa0d72]
- Updated dependencies [02b3b07]
- Updated dependencies [46d34ab]
- Updated dependencies [914c413]
- Updated dependencies [55809a0]
- Updated dependencies [ee2ff45]
- Updated dependencies [47cd3ec]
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
- Updated dependencies [504c8d5]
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
  - @objectstack/core@17.2.0
  - @objectstack/types@17.2.0
  - @objectstack/formula@17.2.0

## 17.1.0

### Minor Changes

- 20067c5: fix(runtime,mcp,service-datasource): the #6504 consumer sweep — three list consumers stop making claims a known-partial read cannot support (#6504)
  
  <!-- adr-0087: not-required (no-migration-prescription) No authorable surface is
  added, renamed, retired or tombstoned. Two package-local host-wiring interfaces
  gain OPTIONAL members (`DatasourceAdminServiceConfig.countBoundObjectsDiagnosed`,
  `McpDataBridge.listObjectsDiagnosed`); `packages/spec` is untouched, since
  `IMetadataService.listDiagnosed` — the contract this consumes — landed in PR
  #7721. -->
  
  `IMetadataService.listDiagnosed?(type)` (PR #7721) lets a plural read say whether
  its answer can be trusted as complete. This is the consumer half: the callers
  that were restating a possibly-short listing as a fact about the environment.
  
  Each consumer was qualified individually, per PR #6051's discipline, and most
  were left alone — a caller publishing a snapshot with no count has nothing to
  mis-state. Three make a claim, and each now withholds exactly that claim while
  still serving everything it could read:
  
  - **`removeDatasource` no longer deletes on a bound-object count it could not
    take completely.** The guard `if (bound > 0) throw` is the only thing standing
    in front of an irreversible delete that also unbinds the datasource's secret,
    and its input is derived from the metadata service's object listing. During a
    loader outage that listing goes silently short, and the worst value is the
    benign one: `0` reads exactly like "nothing is bound", so the guard OPENED.
    It now refuses with `SERVICE_UNAVAILABLE` / 503 — a dependency outage the
    operator can retry, not a client error — and the record, its credential and
    its pool all survive.
  - **The MCP `list_objects` tool stops publishing `totalCount` on a known-partial
    listing.** This is the same claim PR #7721 removed from the
    `objectstack://objects` resource, on the other MCP primitive: same payload
    shape, different door, never covered. A degraded read now serves the same
    objects with `totalCount` **absent** and `partial` / `returnedCount` /
    `warning` plus the 503 envelope in its place, so a client reading the total
    gets `undefined` rather than a believable wrong integer. Both bridges
    implement it — stdio (`@objectstack/mcp`) and HTTP (`@objectstack/runtime`) —
    because a completeness claim must not depend on which transport a client
    connected over.
  - **The ADR-0015 §5.2 boot gate stops announcing an all-clear over a sweep it
    could not complete.** It validated whatever `listObjects()` returned and then
    logged *all federated objects match their remote schema*, with a count.
    Federated objects behind an unreadable loader were never validated, so
    `onMismatch: 'fail'` could not have fired for them. The gate now warns that
    the swept set was incomplete and names what it did validate. ⛔ It does **not**
    abort boot on a degraded metadata read: turning a transient outage into a
    refusal to start would be a new failure mode bought with a diagnosis fix.
  
  Every new member is optional in the same way `listDiagnosed` itself is: a host
  whose metadata service predates the verdict behaves exactly as it did before,
  and a service without it reports nothing degraded — precisely what it could
  express.

### Patch Changes

- ff4ba6a: fix(mcp): the skill prompt bridge reads the protocol's merged metadata listing, so a runtime `PUT /api/v1/meta/skill/<name>` reaches MCP prompts (#8328)
  
  The bridge read `IMetadataService.list('skill')` — one layer below where the
  `sys_metadata` overlay merge happens — so an override returned 200 and never
  reached the prompt surface while `GET /api/v1/meta/skill` served it. The
  long-lived (stdio) server's bridge now takes its items from the protocol's
  `getMetaItems` when the host can supply it, and keeps the #6504 completeness
  verdict by asking `listDiagnosed` for it alongside. A host assembled without the
  metadata protocol reads exactly as before, and a merged read that throws does not
  fall back to the un-merged listing.
- f9d7acf: docs(mcp): rewrite the published README to the shipped host-extension surface (#9579)
  
  `packages/mcp/README.md` is in the package's `files` array with `private` unset,
  so it is the page npm renders. It told the reader to extend the server
  imperatively at six call sites:
  
  ```ts
  kernel.getService('mcp').registerTool(calculateRevenueTool);
  kernel.getService('mcp').registerResource({ … });
  kernel.getService('mcp').registerPrompt({ … });
  ```
  
  `MCPServerRuntime` has never had any of those members. Measured against the
  built `dist/index.d.ts`, a consumer who copies those lines gets three
  `TS2339 Property … does not exist on type 'MCPServerRuntime'`. The receiver is a
  local variable, so `check:published-readme-exports` is structurally blind to
  them — both of its halves key on a name the fence *imported*, and this one is
  neither imported nor a bare identifier.
  
  Ruled 2026-08-18: **document the shipped surface; do not grow the API to match
  the docs.** So the imperative narrative is gone and the page now documents what
  actually ships — the bridge methods (`bridgeTools`, `bridgeDataTools`,
  `bridgeResources`, `bridgePrompts`), `handleHttpRequest` / `renderSkill`, and the
  exported `registerObjectTools` / `registerActionTools` / `registerSkillPrompts`
  helpers driving an `McpServer`. Every row is probed against the built type entry
  the `exports` map resolves, and the page's one host-extension example compiles
  clean against it.
  
  Neighbouring fabrications the audit turned up, all corrected in the same pass —
  each of them was reachable only through prose or an unimported receiver, which is
  why nothing had read them:
  
  - **A tool family that does not exist.** The page listed
    `objectstack_find` / `objectstack_findOne` / `objectstack_create` /
    `objectstack_update` / `objectstack_delete` / `objectstack_describeObject` /
    `objectstack_listObjects` / `objectstack_listFields` as "auto-registered". No
    such tool name occurs anywhere in the repo. The real names are the
    `list_objects` … `run_action` set the page listed separately, one section down.
  - **`aggregate_records` was missing** from the list that *was* correct, along
    with the fact that it registers only when the bridge implements `aggregate`.
  - **Resource URIs were wrong in both directions.** The page taught
    `objectstack://objects/{name}/records` (no such resource) and
    `objectstack://objects/{name}/{id}` (real shape is
    `…/{name}/records/{id}`), and omitted `objectstack://objects` and
    `objectstack://metadata/types` entirely.
  - **The advertised capability block was invented.** It claimed
    `tools.listChanged`, `resources.subscribe`, `resources.listChanged`,
    `prompts.listChanged` and `experimental.streaming`. The server hand-declares
    only `logging`; everything else is *derived* from what was actually registered,
    which is the ADR-0076 D12 contract the README was contradicting. The
    "Streaming Support" feature bullet and the streaming-resource example went with
    it — neither names anything that ships.
  - **The stdio transport could not be started by following the page.** Neither
    `OS_MCP_STDIO_ENABLED` nor `OS_MCP_STDIO_API_KEY` was documented, and stdio
    auto-start refuses to boot without the key (ADR-0101, fail-closed). The three
    client config blocks now carry both. The Debugging section also taught
    `OS_MCP_SERVER_ENABLED=true` as the stdio switch, which is the deprecated path
    that logs a warning.
  - **A broken relative link.** `../../spec/src/ai/` resolves above the repo root
    from `packages/mcp/`; the target is `../spec/src/ai/`.
  
  Docs only — no runtime code changed, and no API was added. `registerTool` /
  `registerResource` / `registerPrompt` remain unbuilt by ruling; a future
  imperative API is its own card on measured pull.
- cd455c8: docs: four published READMEs stop documenting symbols and call sites that do not exist (#9544)
  
  All four packages ship `README.md` in their `files` array with `private` unset, so these
  are the pages npm renders. Each finding was re-measured against the **built `.d.ts`**, not
  against source, because that is what a consumer resolves through the `exports` map.
  
  - **`@objectstack/driver-sql`** — `import type { IDriver } from '@objectstack/spec'` named
    a type that exists **nowhere in the repository** (0 hits across every package's `src`
    and `dist`). The real contract is `IDataDriver` on `@objectstack/spec/contracts` — the
    one `SqlDriver` actually declares (`export class SqlDriver implements IDataDriver`). The
    adjacent operation list was corrected too: the method is `create`, not `insert`.
  
  - **`@objectstack/mcp`** — `DriverSql` has never existed (the export is `SqlDriver`), and
    the README then called `DriverSql.configure({...})` on it. Renaming alone would have
    been wrong twice over: `SqlDriver` has **no static `configure` either**, and `driver:`
    is not a key of `defineStack` at all. The example now declares a datasource the way the
    shipped templates do. `MCPServerPlugin.configure({...})` — five call sites — becomes
    `new MCPServerPlugin({...})`, the form the class's own JSDoc and every in-repo caller
    use. The documented options block claimed `serverName`, `autoRegisterTools`,
    `autoExposeObjects`, `enableStreaming`, `port` and `debug`; the real
    `MCPServerPluginOptions` is `name`, `version`, `transport`, `autoStart`, `instructions`,
    and the env switches are named instead.
  
  - **`@objectstack/objectql`** — `registerObject` is an **instance** method, so
    `SchemaRegistry.registerObject(...)` on the class could never run. The example now
    reaches it through the engine's registry and states the real parameter order
    (`schema, packageId, namespace?`).
  
  - **`@objectstack/spec`** — the protocol package's own front page imported
    `MCPServerConfigSchema` from `@objectstack/spec/ai`, which exports `MCPServerRefSchema`.
    A rename by itself would have swapped a broken import for a broken **parse**: the
    documented payload was built for a schema that does not exist, and
    `MCPServerRefSchema.safeParse` rejects it (`transport` is an enum of
    `stdio | http | websocket`, not an object, and `endpoint` is required and was absent).
    The example is now a payload that parses green, and the page says plainly that tools,
    resources and prompts are derived from metadata at runtime rather than authored there.
- Updated dependencies [56656aa]
- Updated dependencies [07e630e]
- Updated dependencies [2f65b1b]
- Updated dependencies [720ee95]
- Updated dependencies [f287435]
- Updated dependencies [2782805]
- Updated dependencies [e43d63a]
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
- Updated dependencies [2d0af57]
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
- Updated dependencies [27a567d]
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
- Updated dependencies [e1bb0ca]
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
- Updated dependencies [402c125]
- Updated dependencies [7901b2d]
- Updated dependencies [56bca91]
- Updated dependencies [79394d7]
- Updated dependencies [730fd9a]
- Updated dependencies [44bc51d]
- Updated dependencies [bbbfcfc]
- Updated dependencies [73cfddf]
- Updated dependencies [d634e66]
  - @objectstack/spec@17.1.0
  - @objectstack/types@17.1.0
  - @objectstack/core@17.1.0
  - @objectstack/formula@17.1.0

## 17.0.0

### Minor Changes

- 2f8328c: feat(spec,metadata,mcp): let a plural metadata read say it is known-partial (#6504)

  `IMetadataService.list(type)` returns an array whether every loader answered or
  one of them was down. A consumer receiving a short list therefore had no way to
  ask whether it was short because that is all anyone declared, or because a
  loader was unreachable — the #5840 / PR #6051 defect on the plural read.

  The verdict already existed and was already being thrown away.
  `MetadataManager.readListUncached()` has computed a `degraded` flag since #5184,
  and `list()` spent it entirely on picking a cache TTL. This is sharper than the
  singular case rather than merely analogous: `list` is the read whose answer
  carries a **count**, and a consumer restating `items.length` as "this
  environment contains N items" makes a positive, numeric claim out of a read that
  partly did not happen.

  **New optional contract member — `listDiagnosed?(type)`.** Returns
  `{ items, degraded, errors }`, the plural counterpart of `getDiagnosed`.
  Optional for the same reason its singular twin is: an implementation that
  predates it cannot report the distinction, so a consumer probes for it and falls
  back to `list()`, which reports nothing degraded. `list()` itself is unchanged
  in every direction — same items, same array instance, same best-effort posture —
  so no existing caller has to do anything.

  `MetadataManager` implements it through the same cache entry and the same
  single-flight slot `list()` uses, so asking for the verdict costs no extra
  loader walk and the two members cannot drift.

  **MCP consumers, classified individually** (PR #6051's discipline, not a blanket
  switch):

  - `objectstack://objects` **mis-described**, and its degraded body changes. It
    rendered `{ objects, totalCount }`, and during an outage `totalCount` was
    simply false. A healthy read is byte-identical to before. A degraded read now
    serves the same `objects` — the reachable set is still the most useful true
    thing here — with `totalCount` **absent** and `partial: true`,
    `returnedCount`, `warning`, plus the `code: 'SERVICE_UNAVAILABLE'` / `status:
503` envelope the sibling `objectstack://objects/{objectName}` resource
    already carries. Dropping the key rather than reporting a smaller number is
    the point: a client reading `body.totalCount` now gets `undefined`, where a
    plausible-looking integer would have been believed.
  - the `agent_prompt` sibling **skill bridge** is a snapshot and its output is
    unchanged. It publishes no count to any client, so a degraded read costs it
    silently-unregistered prompts instead of a false statement; the verdict goes
    to the operator as a `warn` naming the loader, the fact that the skills are
    missing rather than undeclared, and that the stdio transport's snapshot stays
    short until restart while the HTTP transport self-heals.

  If you consume `objectstack://objects` and read `totalCount` unconditionally,
  branch on `partial` (or on the key's absence) before treating any count from
  this resource as a total.

- ae490ef: feat(mcp): 开源发行版终于消费 skill —— `instructions` 半边投影为 MCP `prompts` 原语 (#3905)

  `stack.zod.ts` 与 ADR-0063 §2 把 **skill 定为唯一第三方扩展原语**,而开源发行版
  (BYO-AI,cloud ADR-0025)里零消费方:`SkillSchema` 可作者化、被两条 lint 规则认真
  校验(`validateAiToolReferences` / `validateAiSurfaceAffinity`),却没有任何代码路径
  读它 —— 作者写 skill → 校验通过 → lint 通过 → **永不运行且无人告知**。这正是本仓
  ratchet 存在的意义所要消灭的 declared ≠ enforced 形状。

  **skill 的两个半边,现在各自说清楚跑在哪。**

  - **`instructions`(判断力)→ MCP `prompts` 原语,处处可用。** MCP 服务器补齐了
    `prompts/list` / `prompts/get`:每个带 `instructions` 的已注册 skill 成为一个
    MCP 客户端可以列出并取回的 prompt(prompt 名 = skill 机器名,`label` → `title`,
    `description` 原样带上)。HTTP 与 stdio 两条传输都服务它。
  - **`tools` / `surface` / `triggerConditions`(接线)→ 明确标注 cloud-runtime-only。**
    绑工具与激活判定是 in-product agent 循环的属性;MCP 里模型在客户端、服务端只有
    一张扁平工具表,AI 暴露的 Action 早已通过 `list_actions` / `run_action` 可达。
    文档与 schema JSDoc 如实写明,不再装样子 —— 但两半边在两个发行版里都照旧接受
    **校验**,所以开源里写的 skill 到 cloud 上语义完整,不必写两遍。

  **协议合规。** `prompts` 能力按规范声明:只有当宿主能读到本环境的 skill 元数据时
  才声明并注册处理器(能力协商如实,与 action 工具同一套优雅降级);无 skill 时
  `prompts/list` 返回**空列表而非报错**;`prompts/get` 取不存在的名字返回
  `-32602 InvalidParams`;没有 `instructions` 的 skill 与 `active: false` 的 skill
  不投影。HTTP 面的投影从**本请求自己的 bridge** 读(与 `describeObject` 同一条
  per-environment 通道),多租户宿主不会把一个环境的 skill 服务给另一个环境。

  **同时修掉同仓重名。** `packages/mcp/src/skill.ts` 从来不是 skill 元数据类型,
  而是 ADR-0036 Amendment C 的 `SKILL.md` 分发物 —— 在 `packages/mcp` 里 grep
  `skill` 先找到的一直是它。现在按各自承载的产物命名:`skill-md.ts`(SKILL.md
  分发物)与 `skill-prompts.ts`(skill 元数据 → prompts 投影),两侧模块头互指。
  包的公开导出名(`renderSkillMarkdown` / `OBJECTSTACK_SKILL_NAME` /
  `OBJECTSTACK_SKILL_DESCRIPTION` / `RenderSkillOptions`)一个未变。

### Patch Changes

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

- 3f7b4ff: `McpDataBridge.aggregate` now declares its `groupBy` / `aggregations` inputs as the engine's own `EngineAggregateOptions` slices instead of a hand-mirrored copy (#8032). The mirror had drifted in three places: `function: string` against the engine's six-name enum, `dateGranularity?: string` against the `day`/`week`/`month`/`quarter`/`year` vocabulary, and a `distinct?: boolean` the engine retired in `@objectstack/spec` 17 (#6815) — a caller passing `distinct: true` had it silently dropped, and now gets the retirement rejection at compile time instead. Delete the key; a deduplicated count is the `count_distinct` aggregation function. Runtime acceptance is unchanged on every path: the `aggregate_records` tool's zod schema already enforced exactly these shapes at the ingress, and the stdio bridge's engine call no longer needs its two casts.
- 4f3d232: docs(mcp): `diagnoseEmptyRead` 的 TSDoc 更正一句被证伪的事实 (#6724)

  `packages/mcp/src/mcp-server-runtime.ts` 里 `diagnoseEmptyRead` 的 TSDoc(#6055
  由 PR #6051 落地)为"在空答案之后再跑一次仅取结论的探针,而不是把
  `getObject` 换成 `getDiagnosed('object', name)`"这个设计选择给出了两条理由。
  其中一条是事实陈述,而它是**错的**:

  > `MetadataFacade.getObject`(objectql)返回 `registry.getObject(name)` —— a
  > different shape from its own `get()`,因此等价关系在一般情况下不成立。

  `SchemaRegistry.getItem` 对 `'object'` / `'objects'` 类型直接特判回
  `getObject`,所以 facade 的 `get('object', n)` 走的是同一次查找;其后的
  `item?.content ?? item` 解包是空操作 —— 合并后的 `ServiceObject` 根本没有
  `content` 键。实测:命中时两个成员交回**同一个对象引用**,未命中时双方都是
  `undefined`。三个已发布实现由 `packages/objectql/src/
metadata-service-getobject-equivalence.test.ts`(PR #6839)钉住,契约侧的
  `IMetadataService.getObject` 自 PR #6723(#6505)起也写明了这条等价关系。

  同一句话在 `mcp-server-runtime.metadata-outage.test.ts` 里被复述过一次,一并
  更正。

  仍然成立的那半条理由被保留:`getObject` 是 `IMetadataService` 自己的成员,
  #6055 当时它并**没有**被文档化的等价关系,在消费端擅自假定一条正是 Prime
  Directive #12 禁止的私有方言 —— 所以解析器当初没有被换掉。

  **纯注释,零行为变化。** 这次更正**不**主张把解析器换成
  `getDiagnosed('object', name)`:那是一次独立的判断,由接手的人按其自身利弊
  去做,本次改动既不作出也不预设。

- 5c2716b: mcp: a metadata outage stops being reported to MCP clients as `Agent "X" not found`

  The `agent_prompt` prompt resolved its body through `metadataService.get('agent', name)`
  and answered the resulting `undefined` with `Error: Agent "X" not found`. That `undefined`
  carries two opposite facts (#5840, ADR-0110 D3): the name was never declared, or every
  loader behind the metadata service was down. So during a metadata outage an MCP client was
  told, positively, what the author had declared — from a read that never happened. The same
  shape sat one bridge over: the `objectstack://objects/{objectName}` resource answered
  `getObject()`'s `undefined` with `Object "X" not found`.

  **Both surfaces now separate the two.** A degraded read answers `SERVICE_UNAVAILABLE` —
  the same catalogued code and the same "whether it exists is unknown, retry once it is
  reachable" sentence the `sys_metadata` half of this family already emits (#5532 / #5843) —
  and a genuine miss keeps its not-found answer, byte for byte on the prompt surface.
  MCP's `prompts/get` and `resources/read` results carry no error envelope, so the
  classification travels in the payload each surface already had: the prompt's text, and the
  resource's JSON body, which now names `code` and `status` on **both** answers
  (`SERVICE_UNAVAILABLE`/503 vs `RESOURCE_NOT_FOUND`/404) so a client can tell them apart
  without parsing prose.

  **This is a diagnosis fix, not an access change.** Both surfaces were already fail-closed:
  no instructions and no schema were served during an outage before this, and none are now.
  The defect was the description.

  Hosts whose `metadata` slot predates the optional `getDiagnosed` member report nothing
  degraded — exactly what they could express before — so their behaviour is unchanged. The
  object resource additionally keeps `getObject()` as its resolver and consults the
  diagnosed read only as a verdict probe on the miss path, because `getObject` is its own
  contract member with no documented equivalence to `get('object', name)` (and
  `MetadataFacade.getObject` is not that).

- e437471: fix(mcp): the stdio record resource honours the ADR-0049 `apiEnabled` / `apiMethods` exposure declaration (#8266)

  An object that declares `enable.apiEnabled: false` — or narrows `enable.apiMethods`
  so a single-record read is outside the whitelist — was refused by the `get_record`
  tool and **still readable** through the ADR-0101 record resource
  (`objectstack://objects/{objectName}/records/{recordId}`): same transport, same key,
  same declaration, two answers.

  **This is a surface-area declaration leak, not an authorization bypass.** The gate is
  a surface-area control by `api-exposure.ts`'s own ADR note, and this read passed the
  ObjectQL security middleware (CRUD / FLS / RLS) — under the key's `ExecutionContext`
  — before this change and after it. What was leaking is the author's _exposure
  declaration_, not the data guard.

  Why the resource was missed when the tool was fixed: the six object-CRUD verbs all
  flow through `createStdioDataBridge`, which has been gated since #8083. The record
  resource does not use that bridge — its reader is a separate closure built inline in
  the plugin that calls `ql.find` directly and is handed to `bridgeResources`. Gating
  the bridge therefore never reached it. That reader now applies the same gate, taking
  its decision from the same single source of truth every other enforcement point
  delegates to (the spec's `resolveEffectiveApiMethods` / `isApiOperationAllowed`), so
  the three-state whitelist and the derived verbs resolve identically on all surfaces.

  The gated action is `get`, matching what the HTTP path sends for a single-record
  read. Refusals carry the same machine codes the REST surface answers with —
  `OBJECT_API_DISABLED` and `OBJECT_API_METHOD_NOT_ALLOWED` — and reach an MCP client
  as the resource's `{ "error": ... }` body, which is how that resource has always
  reported a failed read. The behaviours matched to the HTTP path in #8083 are matched
  here for the same reasons: a system context bypasses, and unresolvable metadata fails
  open to the schema defaults.

  Unaffected: the object schema and object list resources stay ungated, because the
  HTTP bridge answers both straight off the metadata service — refusing a _schema_ read
  here would be a fresh divergence pointing the other way. The remaining known
  divergences between the two MCP bridges (the protocol layer's ingress `readonly`
  strip, its existence probes, its spec-shaped receipts and `expand` / `select`) are
  unchanged and still filed as follow-up work.

- e472bbe: fix(mcp): the stdio transport honours the ADR-0049 `apiEnabled` / `apiMethods` exposure declaration (#8083)

  An object that declares `enable.apiEnabled: false` — or narrows `enable.apiMethods` —
  is telling the platform which data operations it exposes over the API. That
  declaration was honoured on the MCP **HTTP** surface and ignored on the MCP
  **stdio** surface: same product, same tool names, same key, different answer.

  **This is a surface-area declaration leak, not an authorization bypass.** The gate
  is a surface-area control by `api-exposure.ts`'s own ADR note, and every stdio call
  passed the ObjectQL security middleware (CRUD / FLS / RLS) before this change and
  after it. What was leaking is the author's _exposure declaration_, not the data
  guard.

  The two MCP hosts implement the same `McpDataBridge` over different seams — HTTP
  through `callData`, which gates before dispatch; stdio straight onto the engine,
  which did not. The stdio bridge now applies the same gate, and takes its decision
  from the same single source of truth both existing enforcement points already
  delegate to (the spec's `resolveEffectiveApiMethods` / `isApiOperationAllowed`), so
  the three-state whitelist, the action-to-operation mapping and the derived verbs
  resolve identically on all three surfaces.

  Gated verbs are exactly the six the HTTP bridge routes through `callData`:
  `query_records`, `get_record`, `create_record`, `update_record`, `delete_record`
  and `aggregate_records`. `list_objects` / `describe_object` stay ungated, because
  the HTTP bridge answers both straight off the metadata service — a schema read
  refused on stdio and served on HTTP would be the same divergence pointing the
  other way.

  Refusals carry the same machine codes the REST surface answers with:
  `OBJECT_API_DISABLED` (the object is hidden) and `OBJECT_API_METHOD_NOT_ALLOWED`
  (the operation is outside the whitelist, with the effective operation set
  attached). Three behaviours are matched to the HTTP path deliberately: a system
  context bypasses the gate, unresolvable metadata **fails open** to the schema
  defaults, and the flat legacy definition shape is read when there is no nested
  `enable` block.

  Unaffected: the remaining known divergences between the two MCP bridges (the
  protocol layer's ingress `readonly` strip, its existence probes, its spec-shaped
  receipts and `expand` / `select`) are unchanged and still filed as follow-up work.

- 4810dd6: fix(mcp): stdio bridge's `update`/`remove` throw the shared `RECORD_NOT_FOUND` envelope (#8422)

  The stdio MCP bridge's `update()` and `remove()` — the two by-id write seams
  that probe for the row before mutating it — minted their own local
  `recordNotFound(object, id)`, returning a bare `Error` with neither `code`
  nor `status`. The HTTP bridge's `callData` path already throws
  `recordNotFoundError` (`code: 'RECORD_NOT_FOUND'`, `status: 404`,
  `@objectstack/core`, #4435/#5138/#7867) for the identical miss, so the same
  operation answered a missing id with two different envelopes depending on
  which MCP transport served it.

  `packages/mcp/src/stdio-data-bridge.ts` now imports `recordNotFoundError`
  from `@objectstack/core` — a dependency the package already declares — and
  throws it from both seams instead. `registerObjectTools` still turns the
  throw into a tool error exactly as before; only the thrown object's shape
  changed. No exported symbol moves and no authorable metadata is affected, so
  this ships as a `patch`.

- 7182362: fix(mcp): the stdio MCP transport answers again — resume the stdin it just took ownership of (#7645)

  `objectstack serve` with `OS_MCP_STDIO_ENABLED=true` logged
  `[MCP] Server started (transport: stdio)`, bound the transport to a real `osk_`
  identity — and then **never answered a single request**. `initialize`,
  `tools/list`, `resources/list` and `resources/read` all timed out with **zero
  bytes on stdout**; malformed input drew no error either. Every stdio MCP session
  against the CLI was unusable, and the failure was silent on both sides: the
  server looked started, the client just waited.

  The pause came from the **host**, above the plugin. oclif's argument parser
  reads stdin for any positional argument the caller did not supply (`tryStdin` →
  `createInterface({input: process.stdin})`, aborted after 10 ms), and
  `Interface.close()` calls `stdin.pause()`. `serve` declares an optional `config`
  positional, so plain `objectstack serve --dev` left `process.stdin` explicitly
  paused before the kernel ever booted. `StdioServerTransport.start()` only
  attaches a `data` listener, and Node auto-switches a stream to flowing mode on
  that listener **only while `readableFlowing` is still `null`** — never after an
  explicit `pause()`. Listener attached, `bytesRead` stuck at 0, transport deaf.

  `MCPServerRuntime.start()` now resumes `process.stdin` immediately after
  `connect()`, which is the moment the transport takes ownership of it (after, so
  the transport's reader is attached before any byte can flow). The resume lives
  in the runtime rather than in the CLI's argument definitions because the pause
  is not oclif-specific: any host that touched stdin before `start()` — a readline
  prompt, a supervisor, an embedding process — left the transport equally deaf,
  and this is the one place that knows a long-lived stdio transport was just
  attached.

  Measured, both directions: `objectstack serve --dev` (no config path, parser
  reads stdin) went from timing out to answering `initialize`, while `objectstack
serve objectstack.config.ts --dev` (parser never touches stdin) answered before
  and after. The HTTP transport at `/api/v1/mcp` is unaffected — it is served
  per-request and never touches stdin.

  Not changed, and deliberately so: the ADR-0101 fail-closed startup contract.
  stdio enabled without `OS_MCP_STDIO_API_KEY` still throws at plugin start, an
  unknown/revoked key still refuses with no anonymous-but-serving fallback, and a
  member key still binds the principal to that member.

- be7360c: chore(plugins,services): declare `providesServices` on the 20 remaining init-time service providers (ADR-0116 follow-up, #4131)

  ADR-0116 gave the kernel a declared ordering contract, but only
  `ObjectQLPlugin` and `MetadataPlugin` had declared what their `init()`
  registers. The pre-Phase-1 ordering check can only _name a provider_ for
  services someone declared, so its coverage was two plugins wide.

  An audit of every plugin's `init()` body (brace-matched, comments stripped,
  each call classified by whether it sits inside a `try`/`if`) found 20 plugins
  that register a service on every path without declaring it. All 20 now
  declare `providesServices`. Purely additive: no ordering changes, no new
  failure modes — a `providesServices` entry only lets the kernel say _who_
  provides a service when it reports a misordering, and enriches the Phase-1
  `getService` miss diagnostic.

  Three needed a closer read before declaring, because they register the same
  service from several branches (`cache`, `queue`, `job`): each early-return
  branch plus the fallback registers it, so every path does — the declaration
  is honest. ADR-0116's rule that a _conditionally_ registered service must
  never be declared is unchanged and was applied throughout.

  The same audit found 12 plugins that hard-resolve a service during `init()`
  (11 of them `manifest`) without declaring `requiresServices`. None is a live
  exposure — every one already declares a hard `dependencies` entry on the
  provider, so the kernel orders them correctly today. Those are tracked
  separately: with a hard dependency in place, `requiresServices` mostly
  restates what the kernel already enforces, and its real value is on
  _soft_-dependency consumers, of which `AppPlugin` is currently the only one.

- 214eb30: fix(cli): `os serve` writes its banner, boot progress and kernel logs to stderr, so the stdio MCP channel carries only protocol (#7915)

  With `OS_MCP_STDIO_ENABLED=true`, `objectstack serve` used `process.stdout` as
  the MCP JSON-RPC channel **and** as its ordinary human/log output. MCP stdio
  framing is newline-delimited JSON — a conforming client `JSON.parse`s every line
  it reads off the server's stdout — so every banner line and every `INFO`/`WARN`
  record reached the client as a transport error. Measured on the card's repro:
  the `initialize` result arrived on **line 517**, behind 516 lines of
  non-protocol text. It reads as "the transport is broken", which is also why it
  stayed invisible until #7645 (PR #7914) made the transport answer at all.

  **`serve`'s stdout is now the protocol's, and nothing else's.** Banners, boot
  progress and kernel logs are diagnostics, not program output, and stderr is
  where a CLI puts diagnostics — so they go there whether or not a stdio
  transport is mounted. Two halves:

  - every human line `serve` prints is written to stderr explicitly, the startup
    banner (`✓ Server is ready`, the plugin table, `Press Ctrl+C to stop`) and the
    boot-diagnostics replay included;
  - everything else the process would write to stdout — `ObjectLogger`'s
    `debug`/`info`/`warn` records, and the stray `console.log`s several packages
    emit during boot — is forwarded to stderr for the life of the process, the
    same route `--json` already takes (#6217). `LoggerConfig` has a level but no
    destination knob, so the stream itself is the only seam that covers writers
    the CLI does not own.

  **Unconditional, deliberately.** "Redirect when the stdio transport is active"
  needs a reliable signal at the moment each line prints — before the config is
  read, before the plugin is loaded — and fails silently and in the worse
  direction when that signal is wrong or late: a frame-corrupting line that shows
  up only in some boots is far harder to find than one that always does. In a
  terminal the move costs nothing, since both streams render.

  **Nothing is silenced.** Every line still appears, on stderr — including the
  boot-phase warnings #4012 rescued from the quiet window. A shell that captured
  both streams (`> log 2>&1`) sees exactly what it saw before; one that captured
  stdout alone now finds `serve`'s output on stderr.

  `@objectstack/mcp`: the stdio transport now holds its own channel to the real
  stdout instead of writing through `process.stdout` — a host that intercepts
  `process.stdout.write` to move its diagnostics (which is what `serve` does)
  would otherwise swallow the protocol frames along with them. It claims that
  channel in every host and on every construction path, so a transport's frames
  never depend on who booted the plugin.

- 026508b: Serve the object tools over the stdio MCP transport instead of only advertising them

  The stdio MCP server advertised `capabilities.tools` in its `initialize` result and then answered `-32601 Method not found` to every `tools/list` and `tools/call`, so an MCP client that connected successfully could not query or mutate a single object. The same process answered the same requests correctly over HTTP (`POST /api/v1/mcp`), which is what made the cause visible: `registerObjectTools` / `registerActionTools` were reachable only from `handleHttpRequest()`'s throwaway per-request server, and the long-lived server behind stdio received only the AI service's function-calling `ToolRegistry` — a different surface, empty on any app that registers no AI tools.

  Both transports now register through one composition (`wireBridgeTools`), and the stdio host builds a principal-bound data bridge from the `OS_MCP_STDIO_API_KEY` identity, re-resolved per call so a revoked key stops working on the next tool call (ADR-0101 D1). Permissions, RLS and FLS apply exactly as they do to the same identity over REST.

  The `tools`, `resources` and `prompts` capabilities are no longer hand-declared at construction: the MCP SDK declares each one when something is actually registered, so what a server advertises and what it serves can no longer disagree (ADR-0076 D12). A deployment with no principal to bind — or no metadata service — now advertises no tool capability instead of advertising an empty one, and says so in the boot log.

- 3556b67: fix(security): the MCP stdio bridge stops echoing `internal: true` columns from a write, and the write-response guarantee is guarded as a PROPERTY rather than per-class (#8497)

  **A live leak, found by widening a guard.** #7823 relocated the `internal: true`
  write-response strip to the generic-data-path ingress and gated the relocation on
  a tripwire that enumerates every `*Data` face on the protocol class. The card that
  produced this change observed that the guard's coverage — *"every `*Data`face on
one class"* — is narrower than the property that needs holding — *"no response body
an external caller receives from a write carries an`internal: true`value"* — and
that`@objectstack/rest`'s cross-object batch (a direct `ql.update`) was the
  standing proof the two are not the same set.

  Widening the guard to the property immediately found a second direct mouth that
  was **not** covered, and it was leaking. `@objectstack/mcp`'s stdio bridge
  (`stdio-data-bridge.ts`) is engine-only by construction — the long-lived stdio
  host cannot reuse the runtime's request-shaped `callData` builder — and its
  `create` arm handed `engine.insert`'s result straight back to the MCP caller.
  Since #7823 the engine deliberately keeps its write results whole, so the flagged
  column rode the tool response verbatim. Measured before the fix:

  ```
  {"object":"vault","id":"r1","record":{"name":"row","id":"r1","vault_secret":"<the stored secret>"}}
  ```

  The file's own header had listed its protocol-layer divergences as _"deliberate,
  filed, not security"_. One limb of that list **was** security, and the header now
  says so.

  **What changed**

  - `@objectstack/mcp` — the stdio bridge's `create` runs its response record
    through the shared strip. `update` does too: that arm discards the engine's
    write result and echoes the read-path row plus the caller's own patch, so no
    _stored_ value could reach it, but a caller who puts an `internal: true` key in
    `data` would otherwise get it echoed back — their own bytes used as an oracle
    for a column the flag says is never returned. Read verbs are untouched (the
    engine's read-path strip is unchanged).
  - `@objectstack/core` — the strip helper
    (`omitInternalFieldsFromWriteResponse` / `collectInternalWriteResponseFields`)
    moved here from `@objectstack/metadata-protocol`. It shipped beside the protocol
    class when that class was its only caller, but the generic write mouths are not
    all on it: `rest` and `mcp` both reach the engine directly and **neither depends
    on `@objectstack/metadata-protocol`**, so the old home forced each new mouth to
    choose between a duck-typed reach through a protocol instance and a private
    restatement of a security-relevant rule. `core` is the floor all three already
    depend on, and already hosts this class of shared write-path helper
    (`bulk-write.ts`). No behaviour change and no API change:
    `@objectstack/metadata-protocol` re-exports both names unchanged.

  **What guards it now.** Two new tripwires join the shipped one — which is **not**
  replaced: its runtime prototype walk and its `leakyData` negative control are
  untouched. Each is a runtime enumeration no author can dodge by adding code
  without touching it, and each fails on a surface it has no disposition for:

  - `metadata-protocol` — walks the protocol class for `*Data` faces (unchanged);
  - `rest` — walks `RestServer.getRoutes()` for HTTP write routes, drives the ten
    data-plane ones (including `POST /batch`, the direct-`ql.update` mouth) against
    a fixture whose stored rows carry a flagged sentinel, and deep-scans each
    response body;
  - `mcp` — walks the `McpDataBridge` faces the factory actually returns.

  Every driven case also asserts a control value is present, so a refusal or an
  empty body cannot satisfy "no sentinel" by returning nothing.

  Reverse-verified in both directions, the discipline #7823's own fix used: deleting
  the strip from the REST batch arm turned the REST tripwire red on exactly that
  route; adding a _second_ unstripped direct engine mouth turned it red again;
  removing the new MCP strip turned the MCP tripwire red; every restore was proven
  byte-identical with `git hash-object`.

- Updated dependencies [50616d9]
- Updated dependencies [430dcc2]
- Updated dependencies [690ccf2]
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
- Updated dependencies [840ee4b]
- Updated dependencies [978fed2]
- Updated dependencies [cfc293f]
- Updated dependencies [587fc91]
- Updated dependencies [de70b42]
- Updated dependencies [9b6fe7c]
- Updated dependencies [64cd010]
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
- Updated dependencies [9f5cc79]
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
- Updated dependencies [0af50a3]
- Updated dependencies [1b49eaf]
- Updated dependencies [ae31a19]
- Updated dependencies [b230e5e]
- Updated dependencies [5d24f4b]
- Updated dependencies [29b94ed]
- Updated dependencies [07c68b0]
- Updated dependencies [f6cd635]
- Updated dependencies [2e836de]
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
- Updated dependencies [b746aa0]
- Updated dependencies [b4487aa]
- Updated dependencies [1007379]
- Updated dependencies [65ca83a]
- Updated dependencies [0bfdf46]
- Updated dependencies [947d4f9]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e5bd2f6]
- Updated dependencies [e9b5265]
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
- Updated dependencies [87aca93]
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
- Updated dependencies [c20b875]
- Updated dependencies [7c7e246]
- Updated dependencies [2ef1807]
- Updated dependencies [f35cdc5]
- Updated dependencies [d03fe25]
- Updated dependencies [2a37694]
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
- Updated dependencies [32d3800]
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
- Updated dependencies [0f17114]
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
- Updated dependencies [f598aa8]
- Updated dependencies [4dfd002]
- Updated dependencies [f549a0d]
- Updated dependencies [51c5227]
- Updated dependencies [82da264]
- Updated dependencies [f586f1a]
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
- Updated dependencies [d5e9f6e]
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
- Updated dependencies [cafec0a]
- Updated dependencies [58f3220]
- Updated dependencies [07f1822]
- Updated dependencies [c4df271]
- Updated dependencies [c8d6f6e]
- Updated dependencies [0b51bb6]
- Updated dependencies [08f93bc]
- Updated dependencies [d9971d3]
- Updated dependencies [7dc1067]
- Updated dependencies [4f13be2]
- Updated dependencies [a41ba5c]
- Updated dependencies [189854c]
- Updated dependencies [0e3a226]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
- Updated dependencies [bf0ae99]
- Updated dependencies [eb3e650]
- Updated dependencies [abeb375]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [61cc079]
- Updated dependencies [45dc446]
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
- Updated dependencies [b25a116]
- Updated dependencies [02dc076]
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
- Updated dependencies [0f2fdcd]
- Updated dependencies [d6d1a50]
- Updated dependencies [cf2c9b7]
- Updated dependencies [8ffa8b9]
- Updated dependencies [d127ff0]
- Updated dependencies [674ac99]
- Updated dependencies [833b512]
- Updated dependencies [9881074]
- Updated dependencies [36d90fc]
- Updated dependencies [7777e8f]
- Updated dependencies [9b86cf6]
- Updated dependencies [d063a96]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [6965160]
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
- Updated dependencies [9319586]
- Updated dependencies [8c8f0df]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [90c2b15]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [08863dd]
- Updated dependencies [39eb01b]
- Updated dependencies [071d0dc]
- Updated dependencies [f293d45]
- Updated dependencies [56664f5]
- Updated dependencies [71f205d]
- Updated dependencies [f067930]
- Updated dependencies [414395b]
- Updated dependencies [42eeb7d]
- Updated dependencies [31cbe90]
- Updated dependencies [6b7129a]
- Updated dependencies [c5adfe1]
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
- Updated dependencies [030125b]
- Updated dependencies [7ce02eb]
- Updated dependencies [b4ad984]
- Updated dependencies [a9f32df]
- Updated dependencies [aeb9b27]
- Updated dependencies [7d27da0]
- Updated dependencies [d0d5205]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [7e05d8e]
- Updated dependencies [8f1851e]
- Updated dependencies [b4b2c7d]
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
- Updated dependencies [be7360c]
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
- Updated dependencies [cc2de0e]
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
- Updated dependencies [91cefb8]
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
- Updated dependencies [bf1edef]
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
- Updated dependencies [857a6cf]
- Updated dependencies [65a3a84]
- Updated dependencies [6633337]
- Updated dependencies [21676eb]
- Updated dependencies [e9cb9ab]
- Updated dependencies [42cc219]
- Updated dependencies [d7e0b42]
- Updated dependencies [3510e4a]
- Updated dependencies [d5749d7]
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
- Updated dependencies [ee264b2]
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
- Updated dependencies [078e28b]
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
- Updated dependencies [694c350]
- Updated dependencies [361bd5b]
- Updated dependencies [aac90a5]
- Updated dependencies [3da3da5]
- Updated dependencies [1e6ab15]
- Updated dependencies [b90086a]
- Updated dependencies [129b378]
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
- Updated dependencies [3556b67]
  - @objectstack/spec@17.0.0
  - @objectstack/core@17.0.0
  - @objectstack/types@17.0.0
  - @objectstack/formula@17.0.0

## 17.0.0-rc.6

### Patch Changes

- 4f3d232: docs(mcp): `diagnoseEmptyRead` 的 TSDoc 更正一句被证伪的事实 (#6724)

  `packages/mcp/src/mcp-server-runtime.ts` 里 `diagnoseEmptyRead` 的 TSDoc(#6055
  由 PR #6051 落地)为"在空答案之后再跑一次仅取结论的探针,而不是把
  `getObject` 换成 `getDiagnosed('object', name)`"这个设计选择给出了两条理由。
  其中一条是事实陈述,而它是**错的**:

  > `MetadataFacade.getObject`(objectql)返回 `registry.getObject(name)` —— a
  > different shape from its own `get()`,因此等价关系在一般情况下不成立。

  `SchemaRegistry.getItem` 对 `'object'` / `'objects'` 类型直接特判回
  `getObject`,所以 facade 的 `get('object', n)` 走的是同一次查找;其后的
  `item?.content ?? item` 解包是空操作 —— 合并后的 `ServiceObject` 根本没有
  `content` 键。实测:命中时两个成员交回**同一个对象引用**,未命中时双方都是
  `undefined`。三个已发布实现由 `packages/objectql/src/
metadata-service-getobject-equivalence.test.ts`(PR #6839)钉住,契约侧的
  `IMetadataService.getObject` 自 PR #6723(#6505)起也写明了这条等价关系。

  同一句话在 `mcp-server-runtime.metadata-outage.test.ts` 里被复述过一次,一并
  更正。

  仍然成立的那半条理由被保留:`getObject` 是 `IMetadataService` 自己的成员,
  #6055 当时它并**没有**被文档化的等价关系,在消费端擅自假定一条正是 Prime
  Directive #12 禁止的私有方言 —— 所以解析器当初没有被换掉。

  **纯注释,零行为变化。** 这次更正**不**主张把解析器换成
  `getDiagnosed('object', name)`:那是一次独立的判断,由接手的人按其自身利弊
  去做,本次改动既不作出也不预设。

- 5c2716b: mcp: a metadata outage stops being reported to MCP clients as `Agent "X" not found`

  The `agent_prompt` prompt resolved its body through `metadataService.get('agent', name)`
  and answered the resulting `undefined` with `Error: Agent "X" not found`. That `undefined`
  carries two opposite facts (#5840, ADR-0110 D3): the name was never declared, or every
  loader behind the metadata service was down. So during a metadata outage an MCP client was
  told, positively, what the author had declared — from a read that never happened. The same
  shape sat one bridge over: the `objectstack://objects/{objectName}` resource answered
  `getObject()`'s `undefined` with `Object "X" not found`.

  **Both surfaces now separate the two.** A degraded read answers `SERVICE_UNAVAILABLE` —
  the same catalogued code and the same "whether it exists is unknown, retry once it is
  reachable" sentence the `sys_metadata` half of this family already emits (#5532 / #5843) —
  and a genuine miss keeps its not-found answer, byte for byte on the prompt surface.
  MCP's `prompts/get` and `resources/read` results carry no error envelope, so the
  classification travels in the payload each surface already had: the prompt's text, and the
  resource's JSON body, which now names `code` and `status` on **both** answers
  (`SERVICE_UNAVAILABLE`/503 vs `RESOURCE_NOT_FOUND`/404) so a client can tell them apart
  without parsing prose.

  **This is a diagnosis fix, not an access change.** Both surfaces were already fail-closed:
  no instructions and no schema were served during an outage before this, and none are now.
  The defect was the description.

  Hosts whose `metadata` slot predates the optional `getDiagnosed` member report nothing
  degraded — exactly what they could express before — so their behaviour is unchanged. The
  object resource additionally keeps `getObject()` as its resolver and consults the
  diagnosed read only as a verdict probe on the miss path, because `getObject` is its own
  contract member with no documented equivalence to `get('object', name)` (and
  `MetadataFacade.getObject` is not that).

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
- Updated dependencies [b230e5e]
- Updated dependencies [5d24f4b]
- Updated dependencies [29b94ed]
- Updated dependencies [07c68b0]
- Updated dependencies [f6cd635]
- Updated dependencies [e0f300b]
- Updated dependencies [62b6a2f]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [8140915]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e9b5265]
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
- Updated dependencies [f586f1a]
- Updated dependencies [9b9b70f]
- Updated dependencies [f5a9bc2]
- Updated dependencies [881a3cc]
- Updated dependencies [ad6317b]
- Updated dependencies [d5e9f6e]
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
- Updated dependencies [cafec0a]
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
- Updated dependencies [d6d1a50]
- Updated dependencies [d127ff0]
- Updated dependencies [9b86cf6]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [6965160]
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
- Updated dependencies [d0d5205]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [2233a85]
- Updated dependencies [62dd69a]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
- Updated dependencies [4cc4fb7]
- Updated dependencies [28d1eb7]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [78f0be8]
- Updated dependencies [35f7fb4]
- Updated dependencies [a5302c7]
- Updated dependencies [7084313]
- Updated dependencies [91cefb8]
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
- Updated dependencies [129b378]
- Updated dependencies [88f9d94]
- Updated dependencies [1818998]
- Updated dependencies [09ee21c]
- Updated dependencies [f549a0d]
- Updated dependencies [3fc2e48]
- Updated dependencies [e8f435c]
- Updated dependencies [41610f6]
  - @objectstack/spec@17.0.0-rc.6
  - @objectstack/formula@17.0.0-rc.6
  - @objectstack/core@17.0.0-rc.6
  - @objectstack/types@17.0.0-rc.6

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
  - @objectstack/formula@17.0.0-rc.5
  - @objectstack/types@17.0.0-rc.5

## 17.0.0-rc.4

### Minor Changes

- ae490ef: feat(mcp): 开源发行版终于消费 skill —— `instructions` 半边投影为 MCP `prompts` 原语 (#3905)

  `stack.zod.ts` 与 ADR-0063 §2 把 **skill 定为唯一第三方扩展原语**,而开源发行版
  (BYO-AI,cloud ADR-0025)里零消费方:`SkillSchema` 可作者化、被两条 lint 规则认真
  校验(`validateAiToolReferences` / `validateAiSurfaceAffinity`),却没有任何代码路径
  读它 —— 作者写 skill → 校验通过 → lint 通过 → **永不运行且无人告知**。这正是本仓
  ratchet 存在的意义所要消灭的 declared ≠ enforced 形状。

  **skill 的两个半边,现在各自说清楚跑在哪。**

  - **`instructions`(判断力)→ MCP `prompts` 原语,处处可用。** MCP 服务器补齐了
    `prompts/list` / `prompts/get`:每个带 `instructions` 的已注册 skill 成为一个
    MCP 客户端可以列出并取回的 prompt(prompt 名 = skill 机器名,`label` → `title`,
    `description` 原样带上)。HTTP 与 stdio 两条传输都服务它。
  - **`tools` / `surface` / `triggerConditions`(接线)→ 明确标注 cloud-runtime-only。**
    绑工具与激活判定是 in-product agent 循环的属性;MCP 里模型在客户端、服务端只有
    一张扁平工具表,AI 暴露的 Action 早已通过 `list_actions` / `run_action` 可达。
    文档与 schema JSDoc 如实写明,不再装样子 —— 但两半边在两个发行版里都照旧接受
    **校验**,所以开源里写的 skill 到 cloud 上语义完整,不必写两遍。

  **协议合规。** `prompts` 能力按规范声明:只有当宿主能读到本环境的 skill 元数据时
  才声明并注册处理器(能力协商如实,与 action 工具同一套优雅降级);无 skill 时
  `prompts/list` 返回**空列表而非报错**;`prompts/get` 取不存在的名字返回
  `-32602 InvalidParams`;没有 `instructions` 的 skill 与 `active: false` 的 skill
  不投影。HTTP 面的投影从**本请求自己的 bridge** 读(与 `describeObject` 同一条
  per-environment 通道),多租户宿主不会把一个环境的 skill 服务给另一个环境。

  **同时修掉同仓重名。** `packages/mcp/src/skill.ts` 从来不是 skill 元数据类型,
  而是 ADR-0036 Amendment C 的 `SKILL.md` 分发物 —— 在 `packages/mcp` 里 grep
  `skill` 先找到的一直是它。现在按各自承载的产物命名:`skill-md.ts`(SKILL.md
  分发物)与 `skill-prompts.ts`(skill 元数据 → prompts 投影),两侧模块头互指。
  包的公开导出名(`renderSkillMarkdown` / `OBJECTSTACK_SKILL_NAME` /
  `OBJECTSTACK_SKILL_DESCRIPTION` / `RenderSkillOptions`)一个未变。

### Patch Changes

- Updated dependencies [9fe9c1d]
- Updated dependencies [d4e0809]
- Updated dependencies [f724f69]
- Updated dependencies [28ad90e]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [978fed2]
- Updated dependencies [cfc293f]
- Updated dependencies [de70b42]
- Updated dependencies [64cd010]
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
- Updated dependencies [0f17114]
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
- Updated dependencies [58f3220]
- Updated dependencies [07f1822]
- Updated dependencies [0b51bb6]
- Updated dependencies [08f93bc]
- Updated dependencies [d9971d3]
- Updated dependencies [eb3e650]
- Updated dependencies [abeb375]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [02dc076]
- Updated dependencies [795b6e1]
- Updated dependencies [175d789]
- Updated dependencies [55dbbba]
- Updated dependencies [72c3c86]
- Updated dependencies [7f1a635]
- Updated dependencies [0f2fdcd]
- Updated dependencies [8ffa8b9]
- Updated dependencies [674ac99]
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
- Updated dependencies [bf1edef]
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
  - @objectstack/types@17.0.0-rc.4
  - @objectstack/core@17.0.0-rc.4
  - @objectstack/formula@17.0.0-rc.4

## 17.0.0-rc.2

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
- Updated dependencies [b25a116]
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
  - @objectstack/core@17.0.0-rc.2
  - @objectstack/types@17.0.0-rc.2
  - @objectstack/formula@17.0.0-rc.2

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

- be7360c: chore(plugins,services): declare `providesServices` on the 20 remaining init-time service providers (ADR-0116 follow-up, #4131)

  ADR-0116 gave the kernel a declared ordering contract, but only
  `ObjectQLPlugin` and `MetadataPlugin` had declared what their `init()`
  registers. The pre-Phase-1 ordering check can only _name a provider_ for
  services someone declared, so its coverage was two plugins wide.

  An audit of every plugin's `init()` body (brace-matched, comments stripped,
  each call classified by whether it sits inside a `try`/`if`) found 20 plugins
  that register a service on every path without declaring it. All 20 now
  declare `providesServices`. Purely additive: no ordering changes, no new
  failure modes — a `providesServices` entry only lets the kernel say _who_
  provides a service when it reports a misordering, and enriches the Phase-1
  `getService` miss diagnostic.

  Three needed a closer read before declaring, because they register the same
  service from several branches (`cache`, `queue`, `job`): each early-return
  branch plus the fallback registers it, so every path does — the declaration
  is honest. ADR-0116's rule that a _conditionally_ registered service must
  never be declared is unchanged and was applied throughout.

  The same audit found 12 plugins that hard-resolve a service during `init()`
  (11 of them `manifest`) without declaring `requiresServices`. None is a live
  exposure — every one already declares a hard `dependencies` entry on the
  provider, so the kernel orders them correctly today. Those are tracked
  separately: with a hard dependency in place, `requiresServices` mostly
  restates what the kernel already enforces, and its real value is on
  _soft_-dependency consumers, of which `AppPlugin` is currently the only one.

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
- Updated dependencies [c20b875]
- Updated dependencies [2a37694]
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
- Updated dependencies [9881074]
- Updated dependencies [7777e8f]
- Updated dependencies [507b92a]
- Updated dependencies [7309c81]
- Updated dependencies [20bc1ec]
- Updated dependencies [90c2b15]
- Updated dependencies [39eb01b]
- Updated dependencies [42eeb7d]
- Updated dependencies [01e124d]
- Updated dependencies [7ce02eb]
- Updated dependencies [a13827e]
- Updated dependencies [7733604]
- Updated dependencies [40e420f]
- Updated dependencies [d13004a]
- Updated dependencies [be7360c]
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
- Updated dependencies [4965bfa]
- Updated dependencies [8b50cb3]
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
- Updated dependencies [0166bd5]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
  - @objectstack/spec@17.0.0-rc.1
  - @objectstack/core@17.0.0-rc.1
  - @objectstack/formula@17.0.0-rc.1
  - @objectstack/types@17.0.0-rc.1

## 17.0.0-rc.0

### Patch Changes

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
- Updated dependencies [840ee4b]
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
- Updated dependencies [87aca93]
- Updated dependencies [376a061]
- Updated dependencies [7c7e246]
- Updated dependencies [f35cdc5]
- Updated dependencies [9ea2bc5]
- Updated dependencies [32d3800]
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
- Updated dependencies [030125b]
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
  - @objectstack/core@17.0.0-rc.0
  - @objectstack/types@17.0.0-rc.0
  - @objectstack/formula@17.0.0-rc.0

## 16.1.0

### Patch Changes

- Updated dependencies [9e45b63]
- Updated dependencies [b20201f]
  - @objectstack/spec@16.1.0
  - @objectstack/core@16.1.0
  - @objectstack/formula@16.1.0
  - @objectstack/types@16.1.0

## 16.0.0

### Minor Changes

- 15dbe18: feat(mcp)!: stdio transport requires an API-key principal — fail-closed, no unscoped bridge (ADR-0101, #3246)

  The long-lived MCP **stdio** transport no longer reads data unscoped. It now runs
  under an env-supplied identity, closing the platform's last identity-less
  execution surface (the `mcp-stdio-authority` conformance row graduates
  `experimental` → `enforced`).

  - `OS_MCP_STDIO_API_KEY=osk_...` supplies the stdio identity, resolved through
    the SAME `@objectstack/core` verify + authorization chain as the HTTP/REST
    surfaces; the `record_by_id` resource reads via `ql.find(obj, { where:{id},
context })`, so RLS/FLS/tenant apply exactly as on REST `/data`. Re-resolved
    per read, so a revoked/expired key stops working on a live session.
  - **Fail-closed** — enabling stdio auto-start (`OS_MCP_STDIO_ENABLED=true` /
    `autoStart`) without a resolvable key throws and refuses to start. There is no
    unscoped fallback and deliberately no `system` bypass; full authority is a key
    minted on a platform-admin or dedicated service identity.

  **BREAKING (stdio auto-start only):** previously `OS_MCP_STDIO_ENABLED=true`
  (or the plugin `autoStart` option) started stdio with full, unscoped authority
  and no credential. It now requires `OS_MCP_STDIO_API_KEY`; without it, boot
  fails closed. The default-on HTTP surface and any deployment that never enables
  stdio auto-start are unaffected.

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

- 230358c: feat(mcp): `validate_expression` tool — validate a CEL expression against a schema before authoring (#1928)

  Adds an agent-callable MCP tool that runs the same build-time expression checks
  as `objectstack build`, so an AI can validate a formula / predicate / flow
  condition **while authoring** instead of shipping one that silently evaluates to
  `null`. Given `{ objectName, expression, site? }` it resolves the object's real
  schema (field names + types, via the principal-bound `describeObject` bridge)
  and returns:

  - **errors** — bare field refs (`amount` → `record.amount`), unknown fields
    (with a did-you-mean), unknown functions;
  - **warnings** — text/boolean fields misused in arithmetic, date-equality
    pitfalls;
  - **inScope** — the fields, stdlib functions, and namespace roots available, so
    the model can self-correct;
  - **inferredType** for a `formula` site.

  `site` (`formula` | `validation` | `flow_condition` | `template`, default
  `formula`) maps to the validator's role + scope — `flow_condition` binds fields
  bare, the rest bind `record.<field>`. Read-only, gated by the `data:read` OAuth
  scope, and fail-closed on `sys_*` objects like the other schema tools. This is
  the authoring-time surface the guardrail series (#1928) always pointed at;
  `@objectstack/mcp` gains a `@objectstack/formula` dependency (acyclic; formula is
  a leaf).

### Patch Changes

- Updated dependencies [f972574]
- Updated dependencies [6289ec3]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [8efa395]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [e057f42]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [6b51346]
- Updated dependencies [80273c8]
- Updated dependencies [bfa3c3f]
- Updated dependencies [5e3301d]
- Updated dependencies [dd9f223]
- Updated dependencies [46e876c]
- Updated dependencies [7125007]
- Updated dependencies [5f05de2]
- Updated dependencies [021ba4c]
- Updated dependencies [158aa14]
- Updated dependencies [62a2117]
- Updated dependencies [83e8f7d]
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
- Updated dependencies [92f5f19]
- Updated dependencies [32899e6]
- Updated dependencies [04ecd4e]
- Updated dependencies [4d5a892]
- Updated dependencies [16cebeb]
- Updated dependencies [86d30af]
- Updated dependencies [8923843]
- Updated dependencies [ea32ec7]
- Updated dependencies [a2795f6]
- Updated dependencies [f16b492]
- Updated dependencies [4b6fde8]
- Updated dependencies [2018df9]
- Updated dependencies [fc5a3a2]
- Updated dependencies [8ff9210]
  - @objectstack/spec@16.0.0
  - @objectstack/core@16.0.0
  - @objectstack/formula@16.0.0
  - @objectstack/types@16.0.0

## 16.0.0-rc.1

### Patch Changes

- Updated dependencies [6289ec3]
- Updated dependencies [8efa395]
- Updated dependencies [bfa3c3f]
- Updated dependencies [7125007]
- Updated dependencies [62a2117]
- Updated dependencies [06ff734]
  - @objectstack/spec@16.0.0-rc.1
  - @objectstack/formula@16.0.0-rc.1
  - @objectstack/core@16.0.0-rc.1
  - @objectstack/types@16.0.0-rc.1

## 16.0.0-rc.0

### Minor Changes

- 15dbe18: feat(mcp)!: stdio transport requires an API-key principal — fail-closed, no unscoped bridge (ADR-0101, #3246)

  The long-lived MCP **stdio** transport no longer reads data unscoped. It now runs
  under an env-supplied identity, closing the platform's last identity-less
  execution surface (the `mcp-stdio-authority` conformance row graduates
  `experimental` → `enforced`).

  - `OS_MCP_STDIO_API_KEY=osk_...` supplies the stdio identity, resolved through
    the SAME `@objectstack/core` verify + authorization chain as the HTTP/REST
    surfaces; the `record_by_id` resource reads via `ql.find(obj, { where:{id},
context })`, so RLS/FLS/tenant apply exactly as on REST `/data`. Re-resolved
    per read, so a revoked/expired key stops working on a live session.
  - **Fail-closed** — enabling stdio auto-start (`OS_MCP_STDIO_ENABLED=true` /
    `autoStart`) without a resolvable key throws and refuses to start. There is no
    unscoped fallback and deliberately no `system` bypass; full authority is a key
    minted on a platform-admin or dedicated service identity.

  **BREAKING (stdio auto-start only):** previously `OS_MCP_STDIO_ENABLED=true`
  (or the plugin `autoStart` option) started stdio with full, unscoped authority
  and no credential. It now requires `OS_MCP_STDIO_API_KEY`; without it, boot
  fails closed. The default-on HTTP surface and any deployment that never enables
  stdio auto-start are unaffected.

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

- 230358c: feat(mcp): `validate_expression` tool — validate a CEL expression against a schema before authoring (#1928)

  Adds an agent-callable MCP tool that runs the same build-time expression checks
  as `objectstack build`, so an AI can validate a formula / predicate / flow
  condition **while authoring** instead of shipping one that silently evaluates to
  `null`. Given `{ objectName, expression, site? }` it resolves the object's real
  schema (field names + types, via the principal-bound `describeObject` bridge)
  and returns:

  - **errors** — bare field refs (`amount` → `record.amount`), unknown fields
    (with a did-you-mean), unknown functions;
  - **warnings** — text/boolean fields misused in arithmetic, date-equality
    pitfalls;
  - **inScope** — the fields, stdlib functions, and namespace roots available, so
    the model can self-correct;
  - **inferredType** for a `formula` site.

  `site` (`formula` | `validation` | `flow_condition` | `template`, default
  `formula`) maps to the validator's role + scope — `flow_condition` binds fields
  bare, the rest bind `record.<field>`. Read-only, gated by the `data:read` OAuth
  scope, and fail-closed on `sys_*` objects like the other schema tools. This is
  the authoring-time surface the guardrail series (#1928) always pointed at;
  `@objectstack/mcp` gains a `@objectstack/formula` dependency (acyclic; formula is
  a leaf).

### Patch Changes

- Updated dependencies [f972574]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [e057f42]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [6b51346]
- Updated dependencies [80273c8]
- Updated dependencies [5e3301d]
- Updated dependencies [dd9f223]
- Updated dependencies [46e876c]
- Updated dependencies [5f05de2]
- Updated dependencies [021ba4c]
- Updated dependencies [158aa14]
- Updated dependencies [83e8f7d]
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
- Updated dependencies [92f5f19]
- Updated dependencies [32899e6]
- Updated dependencies [04ecd4e]
- Updated dependencies [4d5a892]
- Updated dependencies [16cebeb]
- Updated dependencies [86d30af]
- Updated dependencies [8923843]
- Updated dependencies [ea32ec7]
- Updated dependencies [a2795f6]
- Updated dependencies [f16b492]
- Updated dependencies [4b6fde8]
- Updated dependencies [2018df9]
- Updated dependencies [fc5a3a2]
  - @objectstack/spec@16.0.0-rc.0
  - @objectstack/core@16.0.0-rc.0
  - @objectstack/formula@16.0.0-rc.0
  - @objectstack/types@16.0.0-rc.0

## 15.1.1

### Patch Changes

- @objectstack/spec@15.1.1
- @objectstack/core@15.1.1
- @objectstack/types@15.1.1

## 15.1.0

### Minor Changes

- f531a26: feat(mcp): `aggregate_records` tool — GROUP BY aggregation over the engine read path

  New MCP tool `aggregate_records` (count/sum/avg/min/max/count_distinct, optional
  groupBy incl. date bucketing, where filter, IANA timezone) in the `data:read`
  family. Execution routes through the ObjectQL ENGINE (`callData('aggregate')`
  deliberately never uses the raw per-env driver), so RLS/tenant scoping and the
  D10 delegator intersection apply exactly as on find.

  Security hardening shipped with it:

  - plugin-security: new FLS aggregate-INPUT gate — result masking never runs for
    `aggregate` (output rows carry only aliases), so any groupBy / aggregation
    reference to an FLS-unreadable field is now rejected fail-closed with the
    offending field names (mirrors the FLS write gate).
  - runtime: `aggregate` maps to the `list` ApiMethod in the object exposure gate
    (an object whose `apiMethods` whitelist excludes `list` cannot leak row
    statistics through GROUP BY), and the aggregate action requires at least one
    aggregation (the engine's in-memory path would otherwise degrade to raw rows
    that the FLS masker does not cover).

  The bridge seam is optional: a runtime that does not implement
  `McpDataBridge.aggregate` simply does not register the tool (graceful
  degradation, same contract as the action tools).

### Patch Changes

- f531a26: fix(security): enforce the `ai.exposed` opt-in on the MCP action surface (#2849)

  Business-action bodies execute as trusted code: their engine facade carries no
  `ExecutionContext`, so a body's internal reads/writes bypass RLS/FLS/CRUD and
  tenant scoping — the caller's permissions and an agent's ADR-0090 D10 data
  ceiling do NOT bound what an invoked action does. The MCP `run_action` bridge
  nevertheless allowed invoking ANY headless action, ignoring the spec's
  `ai.exposed` governance gate (ADR-0011) entirely.

  The MCP bridge now fail-closes on `ai.exposed`: `list_actions` only enumerates
  — and `run_action` only dispatches — actions the app author explicitly opted
  into the AI surface with `ai: { exposed: true, description }`. Flow-type
  actions additionally receive the caller's identity (`userId` / `positions` /
  `permissions` / `tenantId`) as a proper `AutomationContext` (replacing the
  former `triggerData` envelope the engine never read), so a `runAs: 'user'`
  flow enforces RLS as the invoker instead of running unscoped (ADR-0049).
  Trusted body dispatches are now audit-logged on both the MCP and REST action
  paths, and the MCP tool/README/docs wording no longer claims action bodies run
  under the caller's RLS.

  Migration: actions that should stay invokable by AI agents through MCP must
  declare `ai: { exposed: true, description: '…' }` (≥40-char description). All
  other invocation surfaces (UI, REST `/actions/...`) are unchanged.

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
  - @objectstack/core@15.1.0
  - @objectstack/types@15.1.0

## 15.0.0

### Patch Changes

- Updated dependencies [28b7c28]
- Updated dependencies [13749ec]
- Updated dependencies [e62c233]
- Updated dependencies [ed61c9b]
- Updated dependencies [31d04d4]
  - @objectstack/spec@15.0.0
  - @objectstack/core@15.0.0
  - @objectstack/types@15.0.0

## 14.8.0

### Patch Changes

- Updated dependencies [16b4bf6]
- Updated dependencies [16b4bf6]
- Updated dependencies [10e8983]
- Updated dependencies [607aaf4]
- Updated dependencies [bb71321]
  - @objectstack/spec@14.8.0
  - @objectstack/core@14.8.0
  - @objectstack/types@14.8.0

## 14.7.0

### Patch Changes

- Updated dependencies [d6a72eb]
- Updated dependencies [824a395]
  - @objectstack/spec@14.7.0
  - @objectstack/types@14.7.0
  - @objectstack/core@14.7.0

## 14.6.0

### Patch Changes

- Updated dependencies [609cb13]
- Updated dependencies [ce6d151]
  - @objectstack/spec@14.6.0
  - @objectstack/core@14.6.0
  - @objectstack/types@14.6.0

## 14.5.0

### Patch Changes

- e8cedec: Docs accuracy: correct how the MCP SKILL.md describes an agent's authority to match the shipped ADR-0090 D10 model. An OAuth-connected client is an **agent acting on behalf of** the signing-in user — every call is bounded by the **intersection** of the consent scopes and that user's own permissions/RLS (a `data:read` token can never write, even where the user could), not simply "runs as you". (Companion doc-only edits to `content/docs/ai/agents.mdx` and `docs/design/permission-model.md` correct the same framing and honestly mark the still-planned agent guardrails — the grant-ceiling lint, destructive-action co-sign, and double-signature audit provenance.)
- Updated dependencies [526805e]
- Updated dependencies [d79ca07]
- Updated dependencies [33ebd34]
- Updated dependencies [c044f08]
- Updated dependencies [01274eb]
  - @objectstack/spec@14.5.0
  - @objectstack/core@14.5.0
  - @objectstack/types@14.5.0

## 14.4.0

### Patch Changes

- Updated dependencies [7953832]
- Updated dependencies [82e745e]
- Updated dependencies [f3035bd]
- Updated dependencies [82c0d94]
- Updated dependencies [7449476]
  - @objectstack/spec@14.4.0
  - @objectstack/core@14.4.0
  - @objectstack/types@14.4.0

## 14.3.0

### Patch Changes

- Updated dependencies [2a71f48]
- Updated dependencies [02f6af4]
- Updated dependencies [c1064f1]
  - @objectstack/spec@14.3.0
  - @objectstack/core@14.3.0
  - @objectstack/types@14.3.0

## 14.2.0

### Patch Changes

- Updated dependencies [ac8f029]
- Updated dependencies [4ab9958]
  - @objectstack/spec@14.2.0
  - @objectstack/core@14.2.0
  - @objectstack/types@14.2.0

## 14.1.0

### Patch Changes

- Updated dependencies [5a8465f]
- Updated dependencies [7f8620b]
- Updated dependencies [82ba3a6]
  - @objectstack/spec@14.1.0
  - @objectstack/core@14.1.0
  - @objectstack/types@14.1.0

## 14.0.0

### Minor Changes

- 332b711: feat(mcp): plugin-carried "Connect an agent" Setup page (#2714 Phase 1)

  The MCP plugin now registers a Setup page (`connect_agent`) plus its
  navigation entry under Integrations — the nav lives and dies with the
  capability (cloud ADR-0009 principle) and follows the surface's default-on
  switch: an opted-out deployment (`OS_MCP_SERVER_ENABLED=false`) gets no page
  and no entry. The page body is the `mcp:connect-agent` SDUI widget provided
  by objectui (objectui#2372): env MCP URL, per-client connect cards, SKILL.md
  download, API-key minting. zh-CN nav label included.

- bc26360: feat(mcp): `GET /api/v1/mcp/skill` — download the environment-customized Agent Skill

  `renderSkillMarkdown()` was export-only; nothing served it over HTTP, so the
  "one generic skill" distributable (ADR-0036 Amendment C) had no self-serve
  outlet. The runtime dispatcher now serves it at `GET /api/v1/mcp/skill` as
  `text/markdown` — public like `/discovery` (generic agent instructions plus a
  URL the caller already knows; no schema, no tenant data), gated on the same
  default-on MCP switch (404 when opted out), 501 when the MCP plugin isn't
  loaded. The environment URL comes from the auth service's canonical
  `getMcpResourceUrl()` with a request-host fallback. `MCPServerRuntime` gains
  `renderSkill()` so hosts reach the renderer via the registered `'mcp'`
  service without a package dependency. Feeds the Setup "Connect an agent"
  page (objectui#2363) and the distribution shells (#2714).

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
  - @objectstack/core@14.0.0
  - @objectstack/types@14.0.0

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

- 5be00c3: feat(mcp): spec-compliant OAuth 2.1 authorization for `/api/v1/mcp` (#2698)

  Any OAuth-capable MCP client (claude.ai custom connectors, Claude Desktop,
  Claude Code) can now connect to a deployment **self-serve**: no admin-minted
  API key, no central registry — you sign in through the browser as yourself and
  every tool call runs under your own permissions and row-level security.

  **Each deployment is its own authorization server**, backed by the embedded
  better-auth instance (`@better-auth/oauth-provider`). Rationale for the design
  decisions lives in #2698; the moving parts:

  - **Discovery**: `/.well-known/oauth-protected-resource` (RFC 9728, incl. the
    path-inserted variant for `/api/v1/mcp`) and
    `/.well-known/oauth-authorization-server` (RFC 8414, incl. the path-inserted
    variant for the `/api/v1/auth` issuer) are served from the deployment origin.
    401s from `/api/v1/mcp` advertise the resource metadata via
    `WWW-Authenticate`, so clients bootstrap the flow automatically.
  - **Dynamic Client Registration (RFC 7591)** is enabled (unauthenticated, as
    the MCP spec requires) whenever the MCP surface is on — every deployment is a
    distinct AS, so clients cannot ship pre-registered IDs. Force it either way
    with `OS_OIDC_DCR_ENABLED` or the new `plugins.dynamicClientRegistration`
    auth-config field. The embedded AS itself auto-enables whenever the MCP
    surface is on — which is now the default (explicit
    `OS_OIDC_PROVIDER_ENABLED=false` still wins).
  - **Authorization-code + PKCE** flow with RFC 8707 resource binding: access
    tokens are minted with `aud=<origin>/api/v1/mcp` and verified locally
    (signature/issuer/audience/expiry) against the deployment's own JWKS —
    fail-closed parity with API keys: unknown/expired/wrong-audience tokens,
    sub-less M2M tokens, or a presented-but-invalid bearer never fall back to an
    ambient session, they 401.
  - **Token → ExecutionContext**: a valid access token resolves to the same
    principal-bound `ExecutionContext` as every other credential, single-sourced
    through `resolveAuthzContext` — OAuth adds a second _provenance_ for the
    principal, not a second authz model. `ExecutionContext` gains an optional
    `oauthScopes` field carrying the token's granted scopes.
  - **Coarse scopes → tool families**, enforced at tool dispatch: `data:read`
    (list/describe/query/get), `data:write` (create/update/delete),
    `actions:execute` (list_actions/run_action). Constants live in
    `@objectstack/spec/ai` (`MCP_OAUTH_SCOPES`). Tools outside the grant are not
    registered — and therefore rejected — for that request. API-key and session
    principals are unaffected (not scope-limited).
  - **TLS required, localhost exempt** (OAuth 2.1): on a plain-HTTP non-loopback
    origin the OAuth track stays dark (no metadata, no bearer acceptance) and the
    endpoint remains API-key-only. Local clients reach intranet deployments;
    claude.ai web connectors additionally need public HTTPS reachability.

  **API keys are unchanged** (dual-track): `x-api-key` / `Authorization: ApiKey` /
  `Authorization: Bearer osk_…` keep working exactly as before for CI and
  headless agents — covered by new regression tests.

### Patch Changes

- e097576: fix(mcp): the generated SKILL.md now documents the business-action tools

  `renderSkillMarkdown()` listed only the 7 object-CRUD tools; the MCP surface
  exposes 9 — `list_actions` / `run_action` (business actions) were missing, so
  agents installing the skill never learned they can run approvals, conversions,
  or flow triggers directly. The skill now covers the full native tool surface
  and teaches action preference: when `list_actions` offers a matching action,
  call it instead of hand-editing the records it would have touched (actions
  carry the app's validation and side effects), confirming destructive or
  confirmation-flagged actions with the user first.

  Prerequisite for the distribution shells (#2714 Phase 0): every shell repo
  copies this rendered content, so the gap had to close before fan-out.

- 148beb4: test(mcp): drift guard — SKILL.md must document every registered native tool

  The registered surface is obtained by driving the real registration path (a
  `tools/list` round-trip against `MCPServerRuntime` with a full data+action
  bridge), not a hand-maintained list, so adding a tool to `mcp-http-tools.ts`
  without teaching `skill.ts` fails the suite. Guards against a recurrence of
  the 7-of-9 gap fixed in #2715; red-proven by temporarily removing
  `run_action` from the skill.

- Updated dependencies [6d83431]
- Updated dependencies [01917c2]
- Updated dependencies [b271691]
- Updated dependencies [a5a1e41]
- Updated dependencies [466adf6]
- Updated dependencies [57b89b4]
- Updated dependencies [5be00c3]
- Updated dependencies [466adf6]
- Updated dependencies [2bee609]
- Updated dependencies [fc7e7f7]
  - @objectstack/spec@13.0.0
  - @objectstack/core@13.0.0
  - @objectstack/types@13.0.0

## 12.6.0

### Patch Changes

- Updated dependencies [6cebf22]
- Updated dependencies [21420d9]
  - @objectstack/spec@12.6.0
  - @objectstack/core@12.6.0
  - @objectstack/types@12.6.0

## 12.5.0

### Patch Changes

- Updated dependencies [8b3d363]
  - @objectstack/spec@12.5.0
  - @objectstack/core@12.5.0
  - @objectstack/types@12.5.0

## 12.4.0

### Patch Changes

- Updated dependencies [60dc3ba]
  - @objectstack/spec@12.4.0
  - @objectstack/core@12.4.0
  - @objectstack/types@12.4.0

## 12.3.0

### Patch Changes

- Updated dependencies [e7eceec]
  - @objectstack/spec@12.3.0
  - @objectstack/core@12.3.0
  - @objectstack/types@12.3.0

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
  - @objectstack/types@12.2.0

## 12.1.0

### Patch Changes

- Updated dependencies [93e6d02]
  - @objectstack/spec@12.1.0
  - @objectstack/core@12.1.0
  - @objectstack/types@12.1.0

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
  - @objectstack/core@12.0.0
  - @objectstack/types@12.0.0

## 11.10.0

### Patch Changes

- Updated dependencies [6a9397e]
- Updated dependencies [c0efe5d]
  - @objectstack/spec@11.10.0
  - @objectstack/core@11.10.0
  - @objectstack/types@11.10.0

## 11.9.0

### Patch Changes

- Updated dependencies [d3595d9]
  - @objectstack/spec@11.9.0
  - @objectstack/core@11.9.0
  - @objectstack/types@11.9.0

## 11.8.0

### Patch Changes

- @objectstack/spec@11.8.0
- @objectstack/core@11.8.0
- @objectstack/types@11.8.0

## 11.7.0

### Patch Changes

- Updated dependencies [5178906]
  - @objectstack/spec@11.7.0
  - @objectstack/core@11.7.0
  - @objectstack/types@11.7.0

## 11.6.0

### Patch Changes

- @objectstack/spec@11.6.0
- @objectstack/core@11.6.0
- @objectstack/types@11.6.0

## 11.5.0

### Patch Changes

- Updated dependencies [6ee4f04]
- Updated dependencies [c1e3a65]
  - @objectstack/spec@11.5.0
  - @objectstack/core@11.5.0
  - @objectstack/types@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [5821c51]
- Updated dependencies [a0fce3f]
  - @objectstack/spec@11.4.0
  - @objectstack/core@11.4.0
  - @objectstack/types@11.4.0

## 11.3.0

### Patch Changes

- Updated dependencies [58e8e31]
- Updated dependencies [b4a5df0]
  - @objectstack/spec@11.3.0
  - @objectstack/core@11.3.0
  - @objectstack/types@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [d0f4b13]
- Updated dependencies [302bdab]
  - @objectstack/spec@11.2.0
  - @objectstack/core@11.2.0
  - @objectstack/types@11.2.0

## 11.1.0

### Patch Changes

- Updated dependencies [ce0b4f6]
- Updated dependencies [9ccfcd6]
- Updated dependencies [ecf193f]
- Updated dependencies [51bec81]
- Updated dependencies [3e593a7]
- Updated dependencies [fdb41c0]
- Updated dependencies [63d5403]
  - @objectstack/core@11.1.0
  - @objectstack/spec@11.1.0
  - @objectstack/types@11.1.0

## 11.0.0

### Patch Changes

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
- Updated dependencies [795b6d1]
- Updated dependencies [8801c02]
- Updated dependencies [3d04e06]
- Updated dependencies [4a84c98]
- Updated dependencies [c715d25]
- Updated dependencies [aa33b02]
- Updated dependencies [d980f0d]
- Updated dependencies [a658523]
- Updated dependencies [82ff91c]
- Updated dependencies [638f472]
  - @objectstack/spec@11.0.0
  - @objectstack/types@11.0.0
  - @objectstack/core@11.0.0

## 10.3.0

### Patch Changes

- @objectstack/spec@10.3.0
- @objectstack/core@10.3.0
- @objectstack/types@10.3.0

## 10.2.0

### Patch Changes

- Updated dependencies [b496498]
  - @objectstack/spec@10.2.0
  - @objectstack/core@10.2.0
  - @objectstack/types@10.2.0

## 10.1.0

### Patch Changes

- Updated dependencies [49da36e]
- Updated dependencies [ac79f16]
  - @objectstack/spec@10.1.0
  - @objectstack/core@10.1.0
  - @objectstack/types@10.1.0

## 10.0.0

### Patch Changes

- Updated dependencies [d7ff626]
- Updated dependencies [2a1b16b]
- Updated dependencies [e16f2a8]
- Updated dependencies [e411a82]
- Updated dependencies [a581385]
- Updated dependencies [d5f6d29]
- Updated dependencies [220ce5b]
- Updated dependencies [3efe334]
- Updated dependencies [feead7e]
- Updated dependencies [6ca20b3]
- Updated dependencies [5f875fe]
- Updated dependencies [b469950]
  - @objectstack/spec@10.0.0
  - @objectstack/core@10.0.0
  - @objectstack/types@10.0.0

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
  - @objectstack/types@9.11.0

## 9.10.0

### Patch Changes

- Updated dependencies [db02bd5]
- Updated dependencies [641675d]
- Updated dependencies [94e9040]
- Updated dependencies [1f88fd9]
- Updated dependencies [1f88fd9]
  - @objectstack/spec@9.10.0
  - @objectstack/core@9.10.0
  - @objectstack/types@9.10.0

## 9.9.1

### Patch Changes

- @objectstack/spec@9.9.1
- @objectstack/core@9.9.1
- @objectstack/types@9.9.1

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
  - @objectstack/types@9.9.0

## 9.8.0

### Patch Changes

- Updated dependencies [97c55b3]
- Updated dependencies [1b1f490]
  - @objectstack/spec@9.8.0
  - @objectstack/core@9.8.0
  - @objectstack/types@9.8.0

## 9.7.0

### Patch Changes

- @objectstack/spec@9.7.0
- @objectstack/core@9.7.0
- @objectstack/types@9.7.0

## 9.6.0

### Patch Changes

- Updated dependencies [d1e930a]
- Updated dependencies [71578f2]
- Updated dependencies [5e3a301]
- Updated dependencies [5db2742]
  - @objectstack/spec@9.6.0
  - @objectstack/core@9.6.0
  - @objectstack/types@9.6.0

## 9.5.1

### Patch Changes

- Updated dependencies [ee72aae]
  - @objectstack/spec@9.5.1
  - @objectstack/core@9.5.1
  - @objectstack/types@9.5.1

## 9.5.0

### Patch Changes

- Updated dependencies [d08551c]
- Updated dependencies [707aeed]
- Updated dependencies [7a103d4]
- Updated dependencies [4b01250]
  - @objectstack/spec@9.5.0
  - @objectstack/core@9.5.0
  - @objectstack/types@9.5.0

## 9.4.0

### Patch Changes

- Updated dependencies [060467a]
- Updated dependencies [0856476]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
  - @objectstack/spec@9.4.0
  - @objectstack/core@9.4.0
  - @objectstack/types@9.4.0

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
  - @objectstack/core@9.3.0
  - @objectstack/types@9.3.0

## 9.2.0

### Patch Changes

- Updated dependencies [2f57b75]
- Updated dependencies [2f57b75]
  - @objectstack/spec@9.2.0
  - @objectstack/core@9.2.0
  - @objectstack/types@9.2.0

## 9.1.0

### Patch Changes

- Updated dependencies [b9062c9]
  - @objectstack/spec@9.1.0
  - @objectstack/core@9.1.0
  - @objectstack/types@9.1.0

## 9.0.1

### Patch Changes

- Updated dependencies [1817845]
  - @objectstack/spec@9.0.1
  - @objectstack/core@9.0.1
  - @objectstack/types@9.0.1

## 9.0.0

### Patch Changes

- Updated dependencies [4c3f693]
- Updated dependencies [0bf39f1]
- Updated dependencies [f533f42]
- Updated dependencies [1c83ee8]
  - @objectstack/spec@9.0.0
  - @objectstack/core@9.0.0
  - @objectstack/types@9.0.0

## 8.0.1

### Patch Changes

- d8c5374: ai
  - @objectstack/spec@8.0.1
  - @objectstack/core@8.0.1
  - @objectstack/types@8.0.1

## 8.0.0

### Major Changes

- d9f72fe: refactor(mcp)!: rename `@objectstack/plugin-mcp-server` → `@objectstack/mcp` (ADR-0036)

  The outbound MCP-server package drops the legacy `plugin-` prefix and moves to
  the top level (`packages/mcp`), parallel to `@objectstack/rest` — both are "your
  app exposed over a protocol". Inbound MCP (consuming external servers) stays
  `@objectstack/connector-mcp`.

  **Breaking:** the package name changed. Update imports
  `@objectstack/plugin-mcp-server` → `@objectstack/mcp`. The exported API
  (`MCPServerPlugin`, `MCPServerRuntime`, `registerObjectTools`, `McpDataBridge`,
  …) is unchanged. The internal plugin id is now `com.objectstack.mcp`. Pre-launch
  clean break — no compatibility shim (only `@objectstack/cli` depended on it
  internally).

### Minor Changes

- 87cb13c: feat(mcp): generic ObjectStack Agent Skill generator (ADR-0036 Phase 2b)

  Adds `renderSkillMarkdown({ mcpUrl, envName })` — produces a portable
  `SKILL.md` (open Agent Skills standard: Claude Code, OpenAI Codex, Gemini CLI,
  Copilot, Cursor, …) that teaches any skills-capable agent how to drive an
  ObjectStack environment over MCP.

  Per ADR-0036 Amendment C, this is ONE generic skill, not a per-app artifact:

  - the content never enumerates a tenant's schema — it instructs the agent to
    discover live via `list_objects` / `describe_object`, so one install works for
    every app the caller's key can reach and a new app needs no reinstall;
  - only the connection URL is environment-specific, slotted in by the caller;
  - it documents the object-CRUD tools, auth via `x-api-key` (Bearer is session
    auth), and the governance model (every call runs under the caller's
    permissions + RLS — fewer rows / write rejections are expected, not bugs).

  Exported: `renderSkillMarkdown`, `OBJECTSTACK_SKILL_NAME`,
  `OBJECTSTACK_SKILL_DESCRIPTION`, `RenderSkillOptions`. The objectui/cloud
  surfacing layer calls this to offer a one-click skill download alongside the
  env's remote-MCP URL and a show-once key.

- bc0d85b: feat(mcp): Streamable HTTP transport — every app is a network-reachable MCP server (ADR-0036 Phase 2)

  The MCP server plugin spoke **stdio only**, so a remote agent (Claude Desktop /
  Cursor) could not connect to a hosted env. This adds the **Streamable HTTP**
  transport and wires it into the runtime's request path, building on the Phase 1a
  `sys_api_key` auth foundation.

  - **`@objectstack/mcp`** (renamed from `@objectstack/plugin-mcp-server` — see the rename changeset)

    - `MCPServerRuntime.handleHttpRequest(request, { bridge, parsedBody })` —
      serves one MCP request over the Web-standard `WebStandardStreamableHTTPServerTransport`
      (runs on Node 18+, Workers, Deno, Bun). **Stateless**: a fresh, isolated
      `McpServer` + transport is built per request (the SDK-recommended pattern),
      in JSON-response mode so the response is fully buffered — no streaming
      pass-through concerns over the Worker→container hop.
    - New `registerObjectTools` + `McpDataBridge` (`mcp-http-tools.ts`): the
      object-CRUD tool set (`list_objects`, `describe_object`, `query_records`,
      `get_record`, `create_record`, `update_record`, `delete_record`). All
      execution is delegated to an injected, **principal-bound** bridge — the tool
      layer never touches the data engine directly. System (`sys_*`) objects are
      **not exposed** by default (fail-closed guard on every object-scoped tool).
      The internal AI/authoring toolRegistry is deliberately NOT bridged onto the
      external surface.

  - **`@objectstack/runtime`**
    - `HttpDispatcher` serves `/mcp`: **opt-in** via `OS_MCP_SERVER_ENABLED=true`
      (404 when off, so the surface isn't advertised); **fail-closed auth**
      (anonymous → 401 — requires the principal resolved by Phase 1a's API-key
      path or a session). It builds an `McpDataBridge` that runs every operation
      through the existing `callData` path bound to the request's
      `ExecutionContext`, so external agents run under the key's permissions + RLS,
      never a parallel or escalated path. The discovery endpoint advertises `mcp`
      only when enabled.

  Security: every external MCP entry runs as the scoped `sys_api_key` principal
  under existing object permissions + RLS; MCP is opt-in per env; no raw keys or
  secrets cross the wire. Fully unit-tested (transport handshake/tools, gate,
  auth, principal binding).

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
  - @objectstack/types@8.0.0

## 7.9.0

### Patch Changes

- @objectstack/spec@7.9.0
- @objectstack/core@7.9.0
- @objectstack/types@7.9.0

## 7.8.0

### Patch Changes

- Updated dependencies [06f2bbb]
- Updated dependencies [36719db]
- Updated dependencies [424ab26]
  - @objectstack/spec@7.8.0
  - @objectstack/core@7.8.0
  - @objectstack/types@7.8.0

## 7.7.0

### Patch Changes

- Updated dependencies [b391955]
- Updated dependencies [f06b64e]
- Updated dependencies [023bf93]
  - @objectstack/spec@7.7.0
  - @objectstack/core@7.7.0
  - @objectstack/types@7.7.0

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
  - @objectstack/core@7.6.0
  - @objectstack/types@7.6.0

## 7.5.0

### Patch Changes

- @objectstack/spec@7.5.0
- @objectstack/core@7.5.0
- @objectstack/types@7.5.0

## 7.4.1

### Patch Changes

- @objectstack/spec@7.4.1
- @objectstack/core@7.4.1
- @objectstack/types@7.4.1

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
  - @objectstack/core@7.4.0
  - @objectstack/types@7.4.0

## 7.3.0

### Patch Changes

- Updated dependencies [5e7c554]
  - @objectstack/spec@7.3.0
  - @objectstack/core@7.3.0
  - @objectstack/types@7.3.0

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

- Updated dependencies [9096dfe]
  - @objectstack/types@7.2.1
  - @objectstack/spec@7.2.1
  - @objectstack/core@7.2.1

## 7.2.0

### Patch Changes

- @objectstack/spec@7.2.0
- @objectstack/core@7.2.0

## 7.1.0

### Patch Changes

- Updated dependencies [47a92f4]
  - @objectstack/spec@7.1.0
  - @objectstack/core@7.1.0

## 7.0.0

### Patch Changes

- Updated dependencies [74470ad]
- Updated dependencies [d29617e]
- Updated dependencies [dc72172]
  - @objectstack/spec@7.0.0
  - @objectstack/core@7.0.0

## 6.9.0

### Patch Changes

- @objectstack/spec@6.9.0
- @objectstack/core@6.9.0

## 6.8.1

### Patch Changes

- @objectstack/spec@6.8.1
- @objectstack/core@6.8.1

## 6.8.0

### Patch Changes

- Updated dependencies [6e88f77]
- Updated dependencies [c8b9f57]
  - @objectstack/spec@6.8.0
  - @objectstack/core@6.8.0

## 6.7.1

### Patch Changes

- @objectstack/spec@6.7.1
- @objectstack/core@6.7.1

## 6.7.0

### Patch Changes

- Updated dependencies [430067b]
- Updated dependencies [4f9e9d4]
  - @objectstack/spec@6.7.0
  - @objectstack/core@6.7.0

## 6.6.0

### Patch Changes

- Updated dependencies [a49cfc2]
  - @objectstack/spec@6.6.0
  - @objectstack/core@6.6.0

## 6.5.1

### Patch Changes

- @objectstack/spec@6.5.1
- @objectstack/core@6.5.1

## 6.5.0

### Patch Changes

- @objectstack/spec@6.5.0
- @objectstack/core@6.5.0

## 6.4.0

### Patch Changes

- Updated dependencies [f8651cc]
- Updated dependencies [f8651cc]
- Updated dependencies [0bf6f9a]
  - @objectstack/spec@6.4.0
  - @objectstack/core@6.4.0

## 6.3.0

### Patch Changes

- @objectstack/spec@6.3.0
- @objectstack/core@6.3.0

## 6.2.0

### Patch Changes

- Updated dependencies [b4c74a9]
  - @objectstack/spec@6.2.0
  - @objectstack/core@6.2.0

## 6.1.1

### Patch Changes

- @objectstack/spec@6.1.1
- @objectstack/core@6.1.1

## 6.1.0

### Patch Changes

- Updated dependencies [93c0589]
  - @objectstack/spec@6.1.0
  - @objectstack/core@6.1.0

## 6.0.0

### Patch Changes

- Updated dependencies [629a716]
- Updated dependencies [dbc4f7d]
- Updated dependencies [944f187]
  - @objectstack/spec@6.0.0
  - @objectstack/core@6.0.0

## 5.2.0

### Patch Changes

- Updated dependencies [bab2b20]
- Updated dependencies [fa011d8]
- Updated dependencies [b806f58]
  - @objectstack/spec@5.2.0
  - @objectstack/core@5.2.0

## 5.1.0

### Patch Changes

- Updated dependencies [75f4ee6]
- Updated dependencies [823d559]
  - @objectstack/spec@5.1.0
  - @objectstack/core@5.1.0

## 5.0.0

### Patch Changes

- Updated dependencies [2f9073a]
  - @objectstack/spec@5.0.0
  - @objectstack/core@5.0.0

## 4.2.0

### Patch Changes

- Updated dependencies [2869891]
  - @objectstack/spec@4.2.0
  - @objectstack/core@4.2.0

## 4.1.1

### Patch Changes

- @objectstack/spec@4.1.1
- @objectstack/core@4.1.1

## 4.1.0

### Patch Changes

- Updated dependencies [2108c30]
- Updated dependencies [23db640]
  - @objectstack/spec@4.1.0
  - @objectstack/core@4.1.0

## 4.0.5

### Patch Changes

- 15e0df6: chore: unify all package versions to a single patch release
- Updated dependencies [15e0df6]
  - @objectstack/spec@4.0.5
  - @objectstack/core@4.0.5

## 4.0.4

### Patch Changes

- Updated dependencies [326b66b]
  - @objectstack/spec@4.0.4
  - @objectstack/core@4.0.4

## 4.0.3

### Patch Changes

- @objectstack/spec@4.0.3
- @objectstack/core@4.0.3
