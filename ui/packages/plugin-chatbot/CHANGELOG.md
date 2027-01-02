# @object-ui/plugin-chatbot

## 19.2.0

### Patch Changes

- 8eb0fec: Clause-②: yes
  Metadata-protocol: none
  
  AI chat: after a press on Approve or Deny that failed for a passing reason, the approval card says what went wrong and keeps its buttons while the action still waits.
  
  Before, any failed press took the buttons away until the page was reloaded, although the action still waited. Now a `5xx`, a lost answer, `401`, `408`, `425`, `429` or `409` makes `useHitlInChat` read the action's row again: still `pending` keeps the buttons, and a settled row draws its outcome. An approved call whose run failed (`error.details.pendingAction`) and any other refusal draw no buttons.
  
  The `error` member of the exported `ToolDecisionState` gains an optional `stillPending`. A host that draws its own card shows its buttons for an `error` decision only when `stillPending` is `true`.
  
  On a record-write card, once **Open the full form** is pressed the card offers no Confirm, even when the cancel sent with that press fails, so a record saved in the form is not written a second time.
- dbf210d: fix(chatbot): the details panel of AI Approvals says what the server answered
  
  Clause-②: no
  Metadata-protocol: none
  
  - When a decision is refused in the details panel of **AI Approvals**, the reason now stands in the panel, above the buttons. It used to be on the page behind the panel, where nobody could read it and a screen reader could not reach it. A rejection that is refused says so in the sheet that asks for the reason.
  - An action that was approved, rejected or found expired offers no second decision, in the panel, the table or the phone card, also when the list could not be read again after it. The panel then shows how it was decided and that the list could not be read. The same holds for an approval whose action ran and failed.
  - The answer about one action does not show in the panel of another.
- 4e954e0: feat(studio,setup): public forms, approval flows and assignment rules link between App Studio and Setup, and back
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  App Studio designs these three and Setup administers them, but each side only named the other in plain text.
  
  - **Public forms.** Setup → Public forms opens App Studio to make a new form, and each row opens its form there. App Studio's form editor says beside the title whether the published form takes submissions now, with a link to switch it off or on in Setup; so does each row of its form list.
  - **Approval flows.** Setup's Approval Requests and Approval History link to the flows in App Studio, and the flow list links to the requests.
  - **Assignment rules.** Setup's list holds the organization's own rules, App Studio's the rules that come with apps. Each says so and links to the other.
  - **The way back** leads to the page the person came from: Setup draws “Back to App Studio”, App Studio draws “Back to Setup”. Someone who may not open the other side sees no link to it.
  
  **Widening.** The language bundles that load with their page gain keys: five in 11 languages (`settings-pages`, `setup-access`) and the App Studio bundle its own in English and Chinese. None is removed, and the first load carries none of the five. `DraftReviewPublishResult` (`@object-ui/plugin-chatbot`) gains `{ kind: 'cancelled' }`, which a host may report and need not.
  
  **A form switched off while the publish question is open stays off.** App Studio's form editor read the switches before it asked and wrote them after the answer. It reads them again once the question is answered.
  
  **A cancelled publish in the AI chat is no error.** Answering no to the public form question left the draft's row reading "Not published." in the error colour. The row now offers Publish again.
- Updated dependencies [e1d36f7]
- Updated dependencies [9970ce6]
- Updated dependencies [91be287]
- Updated dependencies [c72659f]
- Updated dependencies [7063689]
- Updated dependencies [521c92f]
- Updated dependencies [713bbf4]
- Updated dependencies [437cdfb]
- Updated dependencies [3aeb26d]
- Updated dependencies [0c0078b]
- Updated dependencies [fdda891]
- Updated dependencies [c3d6cf3]
- Updated dependencies [27b8969]
- Updated dependencies [4faf763]
- Updated dependencies [5e90653]
- Updated dependencies [a207024]
- Updated dependencies [fd5087b]
- Updated dependencies [ff646b0]
- Updated dependencies [3e1cec3]
- Updated dependencies [7e7c522]
- Updated dependencies [75e7010]
- Updated dependencies [8296b7c]
- Updated dependencies [2a8516c]
- Updated dependencies [1e512c5]
- Updated dependencies [05f40d8]
- Updated dependencies [8c1dfcb]
- Updated dependencies [8296b7c]
- Updated dependencies [3422820]
- Updated dependencies [5c636b4]
- Updated dependencies [bc9425a]
- Updated dependencies [e17e924]
- Updated dependencies [749572f]
- Updated dependencies [7ec34dd]
- Updated dependencies [15ebac5]
- Updated dependencies [24b68c3]
- Updated dependencies [63a5c22]
- Updated dependencies [19b3a05]
- Updated dependencies [1bfadf1]
- Updated dependencies [b860a6a]
- Updated dependencies [4955acc]
- Updated dependencies [eb32ecb]
- Updated dependencies [d960e5f]
- Updated dependencies [556bb39]
- Updated dependencies [bad4860]
- Updated dependencies [aa7ddab]
- Updated dependencies [fef6f8c]
- Updated dependencies [4f30195]
- Updated dependencies [9c6edae]
- Updated dependencies [92555c9]
- Updated dependencies [cf4d623]
- Updated dependencies [ff843bd]
- Updated dependencies [aeebc97]
- Updated dependencies [68c857a]
- Updated dependencies [ef38c19]
- Updated dependencies [5276acf]
- Updated dependencies [6faed66]
- Updated dependencies [dac45cc]
- Updated dependencies [664512c]
- Updated dependencies [b0c4ac0]
- Updated dependencies [6df145f]
- Updated dependencies [276c32d]
- Updated dependencies [9dfba4d]
- Updated dependencies [479b934]
- Updated dependencies [6f306be]
- Updated dependencies [14cb1d3]
- Updated dependencies [15b9c8e]
- Updated dependencies [1642473]
- Updated dependencies [cdb2e64]
- Updated dependencies [9d3e216]
- Updated dependencies [01c9835]
- Updated dependencies [6c12b7e]
- Updated dependencies [75a9c93]
- Updated dependencies [c2488a8]
- Updated dependencies [3ae5b75]
- Updated dependencies [99aab2b]
- Updated dependencies [43c1aae]
- Updated dependencies [5441211]
- Updated dependencies [a5a087c]
- Updated dependencies [267772c]
- Updated dependencies [5b2dc44]
- Updated dependencies [1998006]
- Updated dependencies [4193be5]
- Updated dependencies [27aab87]
- Updated dependencies [39a473a]
- Updated dependencies [cfbcd7e]
- Updated dependencies [b124dce]
- Updated dependencies [4e954e0]
- Updated dependencies [b81fad2]
- Updated dependencies [d531fa0]
- Updated dependencies [6ce4b47]
- Updated dependencies [69e679e]
- Updated dependencies [b860a6a]
- Updated dependencies [1241145]
- Updated dependencies [c661630]
- Updated dependencies [e6fa97d]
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
- Updated dependencies [79d54d5]
- Updated dependencies [e695ce2]
- Updated dependencies [306d68e]
- Updated dependencies [8033542]
- Updated dependencies [c1ec880]
- Updated dependencies [9e695fb]
- Updated dependencies [941f36d]
- Updated dependencies [98454d1]
- Updated dependencies [65d1718]
- Updated dependencies [65d1718]
- Updated dependencies [ae00e2e]
- Updated dependencies [4d92e6c]
- Updated dependencies [2f5ccda]
- Updated dependencies [6403dff]
- Updated dependencies [9b6167a]
- Updated dependencies [c221ed3]
- Updated dependencies [86249f2]
- Updated dependencies [8a3c733]
- Updated dependencies [fc92fa5]
- Updated dependencies [2b2fdbd]
- Updated dependencies [0790d3a]
- Updated dependencies [723acd5]
- Updated dependencies [9f11e99]
- Updated dependencies [dd4fc98]
- Updated dependencies [0fca788]
- Updated dependencies [67b6eda]
- Updated dependencies [5c4bd90]
- Updated dependencies [4186391]
- Updated dependencies [f20ca08]
- Updated dependencies [6636b26]
- Updated dependencies [290a8ea]
- Updated dependencies [6297f4d]
- Updated dependencies [fd8c895]
- Updated dependencies [68ee6e5]
- Updated dependencies [6e2a33c]
- Updated dependencies [d55cdd7]
- Updated dependencies [62958b6]
- Updated dependencies [9e0e9a0]
- Updated dependencies [8890a8a]
- Updated dependencies [7548772]
- Updated dependencies [c0fc4f4]
- Updated dependencies [665a296]
- Updated dependencies [61fe86a]
- Updated dependencies [0fb167f]
- Updated dependencies [efafe9f]
- Updated dependencies [43bc4f3]
- Updated dependencies [ce435a5]
- Updated dependencies [33b2c23]
- Updated dependencies [df901f7]
- Updated dependencies [3d54f13]
- Updated dependencies [60618ea]
- Updated dependencies [b832d49]
- Updated dependencies [6630475]
- Updated dependencies [5b4ba4c]
- Updated dependencies [fcb5470]
- Updated dependencies [0ba0e49]
- Updated dependencies [b3a08cb]
- Updated dependencies [b105abe]
- Updated dependencies [08e5053]
- Updated dependencies [79bb73a]
- Updated dependencies [2ef3cdd]
- Updated dependencies [d612182]
- Updated dependencies [4c276df]
- Updated dependencies [1f0727c]
- Updated dependencies [3fdfe7b]
- Updated dependencies [60458d9]
- Updated dependencies [f6cdfaf]
- Updated dependencies [fdbb6d1]
- Updated dependencies [c69b5c7]
- Updated dependencies [b7ad9a0]
- Updated dependencies [5d9cac5]
- Updated dependencies [9b5c434]
- Updated dependencies [5121f62]
- Updated dependencies [540ddcb]
- Updated dependencies [1d26d97]
- Updated dependencies [a3f0ded]
- Updated dependencies [a4a7071]
- Updated dependencies [62daa73]
- Updated dependencies [14ccb4f]
- Updated dependencies [64a5643]
- Updated dependencies [2437943]
- Updated dependencies [3808ddb]
- Updated dependencies [9aff31d]
- Updated dependencies [f953682]
- Updated dependencies [524c8da]
- Updated dependencies [c446666]
- Updated dependencies [81a66a5]
- Updated dependencies [750145f]
- Updated dependencies [8c2c781]
- Updated dependencies [dd23f16]
- Updated dependencies [8fd0f42]
- Updated dependencies [a6d7a1c]
- Updated dependencies [84ec9ce]
- Updated dependencies [ef16051]
- Updated dependencies [78ab109]
- Updated dependencies [3b1dfa9]
  - @object-ui/i18n@19.2.0
  - @objectstack/spec@19.2.0
  - @object-ui/types@19.2.0
  - @object-ui/react@19.2.0
  - @object-ui/components@19.2.0
  - @object-ui/core@19.2.0
  - @object-ui/plugin-grid@19.2.0

## 19.1.0

### Patch Changes

- a26d685: fix(spec)!: an approved AI pending action whose execution fails answers the execution's own non-2xx, not a 200 with `status: 'failed'`
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered ai-pending-action-approve-failure-answers-http -->
  
  **BREAKING** narrowing of the `POST /api/v1/ai/pending-actions/:id/approve` answer and of the `IActionConfirmationService.approve` outcome. No metadata an author writes changes.
  
  Failures speak HTTP. An approved call whose execution fails used to answer `200` with `{ status: 'failed', error }`, so a caller that checked `res.ok` (the console's generic `api` action among them) reported the failed write as a success. It now answers the execution's own status and ADR-0112 error envelope, the same code and message the action door gives the same call: a refused write `4xx`, a crash `5xx`. `error.details` carries the execution's own details plus `pendingAction` (`{ id, status: 'failed', decided_by, decided_at }`, `ApproveAiPendingActionFailureDetailsSchema`): the approval is spent, the item is `failed`, and approving it again does not run it again. A refusal that decides nothing (another person, an API key, a lapsed item) carries no `pendingAction`. A 2xx answers `executed` or `held` only.
  
  - FROM `const out = await client.ai.pendingActions.approve(id); if (out.status === 'failed') show(out.error)` TO `try { await client.ai.pendingActions.approve(id) } catch (err) { if (err.details?.pendingAction) show(err.message) }`. A raw `fetch` reads `!res.ok` and `body.error.details.pendingAction`.
  - `ApproveAiPendingActionResponseSchema`: `status` is `'executed' | 'held'`; the `error` member is retired.
  - Hosts that implement `IActionConfirmationService`: `ActionConfirmationApproveOutcome` is now a union whose `failed` branch requires `error` and `failure` (`ActionConfirmationFailure`: `httpStatus`, `code`, `message`, `userMessage?`, `details?`). FROM `return { status: 'failed', error }` TO `return { status: 'failed', error, failure }`, copying `failure` from `dispatchAction` / `dispatchActionResume`'s `status` and `body.error` where the action door answered; where the execution threw with no door answer, a throw that declares its own status and code keeps them (`resolveThrownHttpError`, `@objectstack/types`) and only one that declares none is `500 INTERNAL_ERROR`. The approve route answers `failure.httpStatus` with an envelope whose `details` are `failure.details` plus `pendingAction`.
  - `@object-ui/plugin-chatbot`: the in-chat approval card and the AI Approvals inbox read the failure from the non-2xx answer. The inbox says "Action failed during execution" before the server's reason. The card no longer draws a 2xx status it does not know as a success: it draws an error and does not continue the conversation. `onDecided` is typed with what it was always handed on a non-2xx: the new exported `DecisionFailureOutcome` (`{ id, status: 'failed', error }`), synthesized by the hook, beside the two wire responses.
  
  `os migrate meta` lists the entry `ai-pending-action-approve-failure-answers-http` for host code.
- 70e4759: feat(spec): an answer's `source` block can say its figures are a non-metric reading, and the chat labels it
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  `ObjectQuerySourceSchema` gains the optional `nonMetricReading: true`. A producer sets it when a question about a business metric was answered from an object query instead of a governed dataset metric (ADR-0149 D3 rule 4). Until now only the text of `source.line` said so.
  
  The chat's "How this was computed" block shows a "Non-metric reading" label for a source that carries the marker, in every console language. A source without it, such as a plain record read, looks as before.
  
  Nothing to change on upgrade: a block without the key still parses. The key is `true` or absent; `false` and `null` are refused.
- f4df3a1: feat(spec): more first-load names on `@objectstack/spec/browser-safe`; the formula engine and the console read them there, and the api answer schemas load when an answer arrives
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **New on `@objectstack/spec/browser-safe`.** `PACKAGE_SLOTTED_METADATA_TYPES`, `isPackageSlottedMetaType`, `RECORD_LOCKS_MAX_RECORD_IDS`, `RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES`, `RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE`, `FILTER_OPERATORS`, `RETIRED_FILTER_OPERATORS`, `asciiCaseInsensitiveContains`, `matchesLikePattern`, `crossFieldComparisonVerdict`, `nextUtcCalendarDay`, `wallClockToUtcMs`, `zonedWallClockToUtcMs`, the four work-calendar refusal codes and weekday fields, `OBJECT_PERMISSION_VERB_NAMES` and `resolveObjectPermissionVerb`, with their result types. Each is the same object its home subpath serves, and the entry's built graph still links no `zod`.
  - **One declaration, moved.** The LIKE and case-folding text matchers and the filter operator vocabulary left `filter.zod.ts`, the object permission verbs left `permission.zod.ts`, and three api constants left `record-lock.zod.ts`, `record-page.zod.ts` and `protocol.zod.ts`. Each moved unchanged into a zod-free module beside it, and the old module re-exports it, so every existing import keeps working and gets the same object. The six new modules ship beside the `*.zod.ts` files that import them.
  - **`@objectstack/formula`** reads its zod-free spec values from `@objectstack/spec/browser-safe`. `matchesFilter` names its `INVALID_FILTER` code as a typed constant instead of reading it off the error-code schema. Four parses still read a spec schema synchronously (`normalizeExpression`, the `Expression` checks, `toEvalPermissions`, and the currency read of `inferFormulaReturn`), so the engine still reaches zod.
  - **The console.** Where an api answer is already awaited (the impersonation banner, stopping an AI turn, the metadata client's list, layered and references reads, the public form's thank-you fields and native push registration), the answer schema is loaded with `import()` at the parse, and the same schema still judges the answer. A small module per package holds those schemas, and only `import()` reaches it. The console build gives the `data-objectstack` one a chunk of its own, because the `data-adapter` group would otherwise place it in that eager chunk. Constants these modules read (feed vocabularies, sortability reasons, record lock and timeline constants, dashboard date-range presets, field key guidance) come from `@objectstack/spec/browser-safe`.
  - A metadata list loads its schemas only when the answer carries flow registrations or change times to judge. If they cannot load, the list still answers with its items and leaves those two maps out, the same as an entry it cannot judge.
  - No schema, parse, accepted value, default or refusal text changes. At every other site, a load that fails is handled the same way as a failed request.
- 83b3d03: perf(ui): the console's packages read zod-free spec helpers from `@objectstack/spec/browser-safe`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **New on `@objectstack/spec/browser-safe`** (re-exports only, each already declared in a zod-free module and the same object its home subpath serves): `isCustomizationPackage`; the field value-type families `BOOLEAN_VALUE_TYPES`, `SINGLE_OPTION_TYPES`, `CALENDAR_DATE_TYPES`, `CLOCK_TIME_TYPES`, `COMPUTED_VALUE_TYPES`, `FILE_REFERENCE_TYPES`, `INSTANT_TYPES`, `STRING_VALUE_TYPES`; `isExtensionFieldName`, `BASE_FIELD_DISPLAY_WHITELIST`, `resolveFieldHistory`; `BUILTIN_MEMBERSHIP_ROLE_OPTIONS`; `PAGE_TEMPLATE_OPEN_GRID`, `EXPRESSION_BINDABLE_TEXT_KEYS`, `formExplicitlyWithdraws`; `recordChangeTriggerHookEvents`; `getMetadataCreateSeed`; `isPublicFormServedField`; and the list-view grouping helpers `compileListViewGroupRowsQuery`, `COLUMN_SUMMARY_AGGREGATION`, `LIST_VIEW_GROUP_COUNT_ALIAS`, `columnSummaryAlias`, `columnSummaryNodeFunctions`, with the `QueryInput` type the last of them returns a query of. The entry's built graph still links no `zod`.
  - **ui imports switched.** 160 ui source files whose every spec value import is served by `./browser-safe` now take those values from it (type imports stay on their home subpaths as `import type`). Same objects, so no behaviour changes; a file no longer reaches a protocol subpath's schema graph through a plain helper.
  - No schema, parse, accepted value, default or refusal text changes.
- 9405c19: fix(plugin-chatbot): a result table in a chat answer lays out by the room it has, and its phone card keeps every column
  
  Clause-②: yes
  Metadata-protocol: none
  
  A result table inside a chat answer now picks its layout from the width of its own box, not the window: below 768 px of its own width it draws the card rows, with the compact card pager. Measured at a 1440 px window: in the chat panel docked beside the page the table's box is 367 px; it used to draw the wide table there, showing two of five columns with the rest behind a sideways scroll and a pager whose labels wrapped, and now draws cards. In the chat filling the window the box is 638 px; it used to draw the table with the fifth column cut off at the right edge, and now draws cards too. No chat layout measured gives the table 768 px, so in the chat the table layout is drawn only by a box at least that wide.
  
  Each card of such a table shows every column the answer asked for: the record's title, then the other columns on the card's summary line, which wraps. Before, a card showed only the first two other columns, so on a phone the fifth column of a five-column answer was dropped.
  
  The warning a refused `data-table` part logs is now development only in the Console's production build too; before, it was logged in production as well.
  
  `@object-ui/plugin-grid`: `ObjectGrid` takes a new host prop, `cardShowsEveryField`. With it, the card's summary line draws every field of the card's body (`cardFields`, else `highlightFields`, else the shown columns) but the title, the amount and the status, instead of the first three (two for shown columns). Absent, nothing changes. It is a host prop, never authored metadata.
- 110694e: feat(console): the chat shows the AI credit balance, and its AI limit notices speak credits
  
  Clause-②: no
  Metadata-protocol: none
  
  Once an environment's hosted AI runs on credits, `GET /api/v1/ai/usage` carries the organization's credit balance beside the pool. The console now reads it:
  
  - The chat's 「···」 menu shows the balance, this month's use, the purchased credits left and the date of the next monthly grant, in place of the pool's percentage. At 0 it shows the server's sentence and the one button the plan calls for: top up on a paid plan, upgrade on Free, none on the Developer Edition. An environment that serves no credits (self-hosted, no credit ledger, an older backend) shows the percentage as before.
  - The composer's notice for a refused send reads the server's sentence and button label in the console's language (English, Chinese, Japanese and Spanish are written by the server), and its titles and buttons say credits.
  - An answer whose turn ended because the credits ran out (turn end reason `credit_exhausted`) gets a fixed notice above the composer, with the button the balance calls for. `ChatbotEnhanced` takes `creditAction` and `creditActionLabel` for it.
  
  No token count and no model name is shown. The two paid-plan tiers (personal share and team pool) are no longer read or drawn, since the server stopped sending them. No metadata changed. Nothing to migrate.
- 476f386: fix(plugin-chatbot): a flow action run that paused on a form draws a waiting step, not 「已完成」
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  In the console chat, a tool step whose answer is a flow action run paused on a screen (`status: 'paused'` with a `screen`) now reads as waiting on a form (zh 「待填写表单」, en "Waiting on a form") with the clock icon, both in the step list and on the debug tool card's badge. Before, every tool step that returned drew 「已完成」, so a user took an action that was still waiting for its form as done. A run that completed still reads 「已完成」, and a run paused on a node with no screen (a timer wait) is unchanged. The run is read in the two shapes the platform's action doors serve it: bare, as the host action door answers a flow action, and under `result` in the MCP `run_action` / `resume_run` envelope. The paused step does not hold the turn open: the model's answer after it is drawn as before.
  
  `@object-ui/i18n`: a new `chatbot.toolState.awaitingForm` label in every built-in locale.
- 3894020: fix(spec,service-analytics,plugin-chatbot): a metric answer's "How this was computed" says whose records it covers and which dates
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: none — `skills/objectstack-ask` cites the answer's `sourceLine`, whose words are unchanged; no skill page lists the members of `provenance`
  
  When the assistant answers with a governed metric, two people can get two different numbers, because each sees only the records they may see. The "How this was computed" block under the answer now says "Only records visible to you" when that applies, in every console language, and says nothing when it does not. It also shows the date window the question was answered over, next to the filter, and no longer says "No filter added to the dataset definition" when there was one.
  
  `query_dataset`'s `provenance` (`DatasetProvenanceSchema`) gains two optional members, and both are left out when they do not apply:
  
  - `scope`: `visible_to_you` or `all_records`, the words an object query's `source` already uses.
  - `dateRanges`: one `{ name, label, dateRange }` per `selection.timeDimensions[]` entry that carries a `dateRange`, as sent.
  
  A date dimension that only bounds the figures is now in `dateRanges` and no longer in `provenance.dimensions`, so the block does not call it a grouping. `sourceLine` reads as before. Nothing to change on upgrade: an answer stored without the new members still draws.
- 1d7f0fb: fix(console): an answer's live table is still there when you reload the conversation
  
  Clause-②: no
  Metadata-protocol: none
  
  An answer that lists records can carry a live table under its text. After a reload, or when you opened the conversation from the history, the text still pointed at "the table below" and there was no table. It now comes back under the same answer, in this browser or another one. Its rows are read again when you open the conversation, with your own permissions: if you may no longer read them, it shows an error and no record.
  
  If the assistant read the same records twice for one answer, for example sorted another way, you see one table, the last one.
- 561c511: fix(console): the count above an answer's live table is the number of records its list opens with
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The header of an answer's live table offered "View all 4538 records", but the list it opened could hold fewer: it opened on the object's default view, and that view's own filter hid the rest. The count now appears only when the answer names the view to open, and it is the number of records you may read. Otherwise the link says "View all", without a number.
  
  Two more changes in the same table:
  
  - If you may not see the object at all, the header no longer stays at "Loading records…" and no longer offers a list with a count.
  - When you turn a page, the table starts at its first row again. It used to stay scrolled to the bottom.
  
  For hosts and producers: a `data-table` part, the `table` of a stored `query_records` result and the exported `ChatTable` type take one optional key, `view`: the name of the list view the header opens, with the grammar and meaning it has in the chat's list link (`/list/OBJECT?view=NAME`). Name a view that adds no filter of its own. A `view` outside that grammar refuses the whole table. A console older than this one refuses a table that carries `view`, so send it only to a console that has this change.
- 39326a1: fix(plugin-chatbot): a refused chat attachment names pictures in words
  
  Clause-②: no
  Metadata-protocol: none
  
  - When the chat composer refuses a file for its type, the list of accepted kinds says "images" where it printed the pattern `image/*`, in every shipped language. It is the word the picture and file fields use. File endings and other patterns are shown as the host declares them.
  - What the chat accepts and refuses is unchanged.
- 693f29e: feat(spec,ui)!: the chat draws where the assistant's view of a conversation starts, and `search_conversation` is a platform tool name
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (already-registered tool-record-binding-required) that entry's surface already names a tool record named like a platform tool as refused at parse, and this change grows the platform tool list it reads by one name -->
  
  The console's chat draws one line above the first message the assistant sees directly: "The assistant sees the conversation from here on, and looks up earlier parts when needed" (「从这里往后助手直接看得到，更早的内容需要时会去翻查」). It reads the window from a turn's stream (the `data-conversation-window` part) and from the read of the conversation (`conversationWindow`). The newest turn that ran decides: its window replaces the earlier one, and a turn that cut nothing takes the line away. What a turn's stream said stands until a read holds that turn's end, so the line does not jump back after a Stop while the store is still behind. A conversation without a window looks as before, and a shared conversation never shows the line. No server sends the window yet.
  
  `useObjectChat` takes the host's last read as the new option `conversationRead`. A chat message may carry two new fields: `rowIds`, the ids of the stored rows it was folded from, and `windowStart`, which marks the message the line is drawn above.
  
  The platform tool list (`PLATFORM_TOOLS_BY_PACKAGE`) gains `search_conversation`, the tool the assistant looks earlier parts up with, and every locale pack labels its step: "Look back in this conversation" (「翻查这个对话」).
  
  `os validate`, `os lint` and `os build` now warn about a skill offered over MCP that binds `search_conversation`, because no MCP connection serves the tool.
  
  **BREAKING** accept-set narrowing for anyone who authors tool records (`stack.tools`, `*.tool.ts`, a `defineTool` call, a `tool` item saved in an environment): every name in the platform tool list is a reserved tool-record name, so an authored tool record named `search_conversation` is now refused at parse, at `name`. Fix: rename that tool record, and the name in every skill that grants it.
- d5e607e: fix(spec,service-analytics,plugin-chatbot): the filter of a metric answer names its fields by label and its dates in words
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: none — `skills/objectstack-ask` cites the answer's `sourceLine`, whose words are unchanged; no skill page lists the members of `provenance`
  
  The "How this was computed" block under a metric answer showed a date window as "Close Date: Today" and, in the same row, the question's own filter as `close_date` and `{today}`. The filter now reads like the window: each field by its label, in the reader's language, with the machine name on the tooltip, and a date in the words of the dashboard's date filter: `{today}` as "Today", and a `$between` of a preset's two bounds as that preset ("This quarter"). This holds for a filter that is one flat list of conditions (or a lone `$and` / `$or` of them); any other filter, such as `$gte` with `$lte` in one condition, is still shown as sent. A field the answer has no label for still shows its machine name. In an answer read from an object, date tokens read in the same words; its fields are named as before.
  
  `query_dataset`'s `provenance` (`DatasetProvenanceSchema`) gains one optional member, `filterFields`: a list of `{ name, label }` for the fields `runtimeFilter` names. A field is listed only when a dimension the caller may use labels it, or, under its own label, when no dimension reads it and the caller may read it and filter on it, and the list is left out when it would be empty or when two fields would read the same. These are the labels `sourceLine` already used, and `sourceLine` reads as before. `runtimeFilter` itself is still the filter as sent. Nothing to change on upgrade: an answer stored without the new member draws as it did.
- aaebe54: fix(ui): dialogs, selects, tabs, menus, the phone back arrow and `US$` read right to left in Arabic
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  In the Arabic console:
  
  - The close button of a dialog and a side sheet sits at the end of the title's line. It covered the title's first word.
  - Select fields, tabs with everything inside them, menus, sub-menus, radio groups and sliders read right to left, and the arrow keys move the way the page reads. A language change reaches them without a reload.
  - The back arrow in the phone headers of a list, a record and the comments page points right.
  - A money value and a money field show `US$`, not `$US`, and so for every symbol that starts with Latin letters (`CA$`, `CN¥`). The text on screen holds one invisible left-to-right mark after the symbol; stored values, exports and the cell copy do not.
  
  A left-to-right console looks the same as before.
  
  `@object-ui/components` exports `TextDirectionProvider`. An app that mounts its own `I18nProvider` puts it once, right inside that provider; without it the Radix controls stay left to right, as before.
  
  `@object-ui/core` and `@object-ui/i18n` export `keepCurrencySymbolOrder(text)`, for code that formats money with `Intl` itself. `formatDisplayNumber` and `formatCurrency` already apply it, and it changes right-to-left money text only.
- 6cdb32f: fix(plugin-chatbot): an answer's filter with two operators on one field reads in words
  
  Clause-②: no
  Metadata-protocol: none
  
  In the "How this was computed" block, a filter such as `{ close_date: { $gte: "{quarter_start}", $lte: "{today}" } }` was shown as sent, as JSON. Several operators on one field now read as conditions joined by "and". `$gte` with `$lte` reads as one range ("Close Date Between {quarter_start} – Today"), or as the preset whose two bounds they are ("This quarter"), as `$between` already did. `$gte` with `$lt` reads as two conditions, because its last bound is not included. This holds for metric answers and object queries.
  
  An `$or` with a member that holds more than one condition, such as `{ $or: [{ a: 1, b: 2 }, { c: 3 }] }`, was read as "a or b or c", which is not what it means. It is now shown as sent. An `$or` with one member reads as that member.
- bd8a6af: fix(plugin-chatbot): the notice under an answer that ended on its AI allowance no longer contradicts the answer
  
  Clause-②: no
  Metadata-protocol: none
  
  When the server ends a turn on the AI allowance (turn end reason `credit_exhausted`), it writes what happened into the answer, in the person's language: whether something is left, and when the allowance resets. The notice above the composer then said "AI credits used up" in every case, which was wrong when something was left, and in an environment that counts a weekly allowance.
  
  The notice now says nothing and keeps its button: "Top up credits" on a paid plan, "Upgrade plan" on Free. When no next step is known, it draws nothing.
- 75748cd: fix(ui): in Arabic, the icons of the list, board, view and comment menus stand on the right side of their text
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console:
  
  - The icons in the menus of a list row, a list cell, a board lane, a view tab and a comment stand at the row's edge with the same gap to the label as in English.
  - The tick of the default view stands at the far end of its row, and the magnifier of the view manager at the start of its search box.
  - The toolbar of a comment opens at the far end of the comment, clear of the author's name.
  - A view tab keeps its padding and the gap to its menu button on the right sides.
  
  A left-to-right console looks the same as before.
- e0874db: fix(chat): a list you open right after the assistant changed a record no longer shows the old value first
  
  Clause-②: no
  Metadata-protocol: none
  
  When you came back to a list, the console showed the rows it had kept from your last visit while it read the new ones. If the assistant had changed a record in the chat in between, the old value stayed on screen until that read answered. The kept rows are now dropped when the assistant's answer ends, also when it fails or you stop it, when you close the chat while it is still answering, and when you approve a change in the chat or on the AI Approvals page. The list then opens with its loading state and goes straight to the current values.
- 6d8c585: fix(plugin-chatbot,i18n): in "How this was computed", a date bound such as the start of this quarter reads in words
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A date range that no preset names, such as this quarter so far, was drawn with its token: "Close Date Between {quarter_start} – Today". It now reads "Close Date Between Start of this quarter – Today". Every fixed date token has words, in all 11 locale packs, for the filter of a metric answer and of an object query, and for a metric answer's date window. A token with a number in it (`{7_days_ago}`) and an unknown token stay as sent.
  
  The packs gain the group `dashboard.filters.bound`: `tomorrow`, `now`, and the start and end of this, last and next week, month, quarter and year.
- a10db16: fix(chat): Continue, then Stop or a broken stream, keeps the text that streamed since
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  After Continue, pressing Stop, or losing the connection, put the answer from before the Continue back on the screen, and the text that had streamed since was gone until a reload.
  
  - The streamed text stays, and the answer the Continue gave replaces it once the server has stored it, without a reload. This holds after a second Continue too.
  - When the connection is lost, the console now keeps looking for the stored answer after its first read fails. This holds for a first answer as well as for a continued one.
  - A continued answer whose stream breaks off, and whose stored answer does not arrive, shows Retry as any other answer does.
  - An answer the person stopped offers no Continue.
  - Retry and Regenerate in a conversation opened from history name the turn the question was stored under, not the id of its stored row. The server recognises the turn, as it does in a live conversation, so the question is not run and stored a second time. This holds for a turn with two stored answers too: the request ends on the question.
  - After a Retry or Regenerate of a turn that Continue carried on, the console draws the conversation as the server holds it, all its answers and tool steps included. Before, only the last answer was there until a reload. While the request waits, the earlier answers are not on screen. A message sent before they are back does not lose them: the console reads the conversation again when that message has been answered or refused, and after a Stop or a broken stream once its answer is stored.
  - Retry and Regenerate do nothing while a request runs.
  
  For a host of `useObjectChat`: after a Continue, the turn that `onStopped` names carries `resumedAnswerIn(messages)`, which says whether the stored conversation holds the answer that Continue gave. `onError` gets the same turn as an optional second argument. The new optional `onRerunEnd` is called when a Retry or Regenerate of a carried-on turn has been answered; its turn carries `carriedOn: true`, as in `onStopped` and `onError`, and says that the conversation is to be read and drawn again. A host that restores a turn as two answers should wire it: without it, a Regenerate of that turn now leaves its last answer alone on screen until the host reads the conversation again, where the first answer used to stay. The chat components this package registers for schemas do not wire it. Nothing else to migrate.
- 785186a: fix(ui): a list beside the chat shows what the assistant changed, without a reload
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  When the assistant changed a record of the list beside the chat, the list kept the old value until the page was loaded again. Now the list reads its rows once when a turn is over, or when a write approved in the chat or on the approvals page has run. The rows stay on screen while it reads, and only a row that differs is drawn again, so scroll position, selected rows and an unsaved cell edit stay. A turn that changed nothing moves nothing; grouped lists, paged boards and Gantt charts, which read for themselves, show their usual refresh state for a moment. A browser tab nobody looks at reads once when the reader is back.
  
  If the assistant changed the row whose cell is being edited, that row stays as it was until the edit is over, its save and any question on the way included, also when it no longer matches the list's filter. Saving asks about the conflict instead of writing over the assistant's change: a cell save is now guarded by the version of the row the edit began on, whatever the list has read since.
  
  New public surface, all additive:
  
  - `@object-ui/core`: `ActionWrite`, handed to every `subscribeActionWrites` listener. `announceActionWrite({ reread: true })` asks lists on screen to read again; with no argument it means what it meant.
  - `@object-ui/react`: `useRereadAsked`, and `OpenRowEditsContext`, `createOpenRowEdits` (`OpenRowEdits`), by which a table tells its list which rows have an edit under way.
  - `@object-ui/types` and `@object-ui/plugin-grid`: `onRowSave`, of a `data-table` and of `ObjectGrid`, is handed a fourth argument, `startedOn`, when the table has taken a newer row since the edit began. A handler that guards its own write sends the version of `startedOn ?? row`, or of `row` when that newer row is from its own save.
  - `@object-ui/components`: `confirmCommit` of a table's `cellSelection` is handed the row the edit began on as a fourth argument.
- 96e9a0e: fix(ui): in Arabic, more icons, counts and notes keep their gap on the side of the text beside them
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console, in 153 more source files:
  
  - The gap between an icon and its label lies between the two. It lay on the icon's other side.
  - A count, a time or a button that belongs at the end of its row stands there, and so does the person's own message in the chat.
  - The line and the indent of a nested list in these files are on the side the page is read from.
  - A switch that is on keeps its thumb inside the track, now on the left. The thumb left the track to the right. Studio's two on/off switches for flows draw their own thumb and are not changed.
  
  Some screens still have the old gaps; a later change turns those. A left-to-right console looks as before.
- 29396c0: fix(ui): in Arabic, table heads stand over their columns and frozen columns hold the side the table is read from
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console:
  
  - The head of a table column stands over the column's text, the head of an amount column over its figures. They stood at the opposite end. This holds for lists, pivot tables, time sheets, trees and most tables of Setup and Studio. Dashboard tables, dataset reports, the related lists of a record, the compact list and the other tables of Setup and Studio follow in a later change.
  - The check boxes, the first column and the row's actions stay in view when a wide table scrolls sideways, and the shadow that says "more columns this way" lies on the left, where they are. It lay over the check boxes.
  - Dragging the edge of a column outward makes it wider. It made it narrower.
  - A tab strip that does not fit fades at the end where more tabs wait.
  - The week view's hours stay in view, and the bar of an event over several days runs on into the next day and is resized from its last day's end.
  
  A left-to-right console looks the same as before.
- bddf068: fix(ui): an empty AI conversation opens at its top
  
  Clause-②: no
  Metadata-protocol: none
  
  An empty conversation that is taller than its room, as in the AI drawer on a phone with recent conversations, opened scrolled to its end and cut the greeting. It now opens at the top and stays there when the recent conversations arrive. A conversation with messages still opens at its end and follows new messages, from the first one on.
- 7c35bb7: In a right-to-left language such as Arabic, the left and right keys and the edges you drag work the way the page reads: the tiles of "All apps", a dashboard's cards, the rows of a Gantt chart, a form's fields in Studio, a carousel, the width of the chat panel, of Studio's right-hand panel and of a table's columns, and a swipe over the calendar. The switches of Studio's flows keep their thumb inside the track, the fade of a tab row is on the side with more tabs, and code, commands and error details keep their left-to-right order. A date range in a list's filter line is now written with a dash instead of an arrow, in every language. In Studio, the Align list of a text block has a first entry, Default, that takes a chosen side away. Everything else in left-to-right languages looks and works as before.
  
  Clause-②: no
  Metadata-protocol: none
- 30643f2: In a right-to-left language such as Arabic, more of the console keeps its spacing on the side it is read from: icons stand clear of their labels, counts and buttons move to the end of their row, a search box keeps its room under the magnifier, and the dots of an approval's history sit on their line. Pages in left-to-right languages look the same as before.
  
  Clause-②: no
  Metadata-protocol: none
- ea93364: In a right-to-left language such as Arabic, text starts on the right in more places: menu entries stand beside their icons, and so do names in lists and buttons. A written arrow ("old → new", previous and next article, "View all") points the way the person reads, a note behind a name keeps its gap, the line between two panes is on the side where they meet, and code keeps its left-to-right order. Pages in left-to-right languages look the same as before.
  
  Clause-②: no
  Metadata-protocol: none
- ce071ae: fix(plugin-chatbot): after Continue, the text just added stays on screen and starts its own paragraph
  
  Clause-②: no
  Metadata-protocol: none
  
  Pressing Continue under a long answer streamed the rest into the same answer, which then folded back to its first part: the text the person had asked for was hidden behind "Show full answer". The new text was also joined to the last sentence before it, with a literal `****` where one ended and the other began in bold.
  
  - An answer that Continue added text to is not folded when it finishes. A Collapse button under it folds it.
  - The added text starts a paragraph of its own. Charts in the answer keep their place.
  
  An answer nobody continued looks and folds as before, and so does a conversation after a reload. The message `uiMessageToChatMessage` maps carries `continued: true` on such an answer, and `MessageResponse` takes `defaultExpanded`. Nothing to migrate.
- 944c69e: fix(console): the card that confirms an AI record write names options and left-out fields in words, not codes
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The card a person confirms before the assistant creates or changes a record used to show a select's stored value (`low`), the API name of a field it left out (`owner_id`) and an English reason. It now shows the option's label for the new and the old value and the left-out field's label, where the server sends them, and the reason in the console's language in every built-in locale. With a server that sends no labels, the stored value and the API name show as before. "Open the full form" still fills the form with the stored values.
  
  - `@object-ui/plugin-chatbot`: `RecordWriteField` takes the optional `valueLabel` and `currentLabel`, and `RecordWrite.dropped[]` the optional `label`. `ChatbotEnhanced` takes `recordWriteDropReasonLabel`, which gives the text for a reason code; without it, or for a code it has no text for, the card shows the server's own `detail`, else the code.
  - `@object-ui/i18n`: new `console.ai.recordWriteDropReason.*` texts in every built-in locale.
- 5ac5d59: fix(console): the assistant, the app pages and the embeddable form speak the reader's language
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  These texts were written in English for everyone. They now come in every language the console ships. They are fetched when one of the three is first on the page, so the console's first page does not grow. A component used without a language provider keeps its English.
  
  - **Assistant.** The line under a running answer, the headings of a tool call's payload, how many sources an answer used, and what became of a decision on a waiting action: being sent, approved, rejected and why, refused, or failed. A message the server wrote is still shown as it is.
  - **Create and edit app pages.** The messages after a save, a draft and a refused name, the page of an app that is not there or cannot be read, and the example title, logo and row buttons of the wizard.
  - **Embeddable form.** Every line around the fields, the refusals and the thank-you page, wherever the form's author wrote no `texts` of their own. The author's text still wins.
  
  For hosts of `@object-ui/plugin-chatbot`: a `ToolDecisionState` can carry the new optional `sentence`, which says which of the card's own sentences to draw in place of `message` (`useHitlInChat` sets it beside every English `message` it writes, and its messages are unchanged). A host that writes its own `message` into a copy of such a decision leaves `sentence` out of the copy. `ToolInput` and `ToolOutput` take an optional `heading`.
  
  Some English changes with it: one source is counted in the singular ("Used 1 source"), a decision handed in without a message reads "Approving…", "Rejecting…", "Approved — action executed." or "Rejected.", a tool call with nothing to decide says "This call has no action waiting for a decision.", and the embeddable form's thank-you title reads "Thank you!" and its button "Submitting…".
  
  On a narrow screen the wizard's buttons wrap onto a second row instead of leaving the card, and the embeddable form's footer no longer squeezes its link and its icons.
  
  Three translations from the change before this one read more naturally: two German sentences (the hint of a new filter tab, a related list the reader may not see) and the Chinese words for an empty signature.
  
  Nothing to migrate.
- 727fbf1: fix(spec,service-analytics,plugin-chatbot): the filter of a metric answer names its select values by their option labels
  
  Clause-②: yes
  Metadata-protocol: none
  Skills-docs: none — `skills/objectstack-ask` cites the answer's `sourceLine` as given, which stays true; no skill page lists the members of `provenance`
  
  A metric answer showed the stored code of a select value in its filter: `needs_analysis` where every list and form says "Needs Analysis". The "How this was computed" block and the answer's source line now both show the option's label, in the reader's language, and the block keeps the stored value on the tooltip. This holds where the filter compares a whole stored value (`$eq`, `$ne`, `$in`, `$nin`, or a plain value). The text of a `$contains` on a field that stores one value, a value that is no option of the field, and a value whose label would read the same as another value are still shown as sent. A multi-select field is filtered by `$contains` only, and the option it asks for reads by its label.
  
  Each entry of `query_dataset`'s `provenance.filterFields` gains one optional member, `options`: a list of `{ value, label }` for the options the filter compares that field with. It is left out when there are none. A field the caller is not told the label of names no option either. `runtimeFilter` is still the filter as sent, and the query runs on the stored values. Nothing to change on upgrade: an answer stored without the new member draws as it did.
- aac8660: fix(plugin-chatbot): the notice under the chat box when AI credits are used up, and its button, show every platform language the server writes
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A chat message refused because the AI allowance is used up carries its sentence and button label in several languages. The chat kept only English, Simplified Chinese, Japanese and Spanish, so any other reader saw English even when the server sent their language, and it dropped the whole copy when one of those four was missing or spelled another way (`zh-CN`, `ja-JP`, `es-ES`). It now keeps every language of the platform locale table under either spelling. Only a missing English sentence refuses the copy.
  
  A reader whose language the server left out sees English, and a Traditional Chinese reader the Simplified sentence, as before.
  
  `@object-ui/i18n` gains `readServerCopy`, `serverCopyFor` and the type `ServerCopy`: the one rule for copy the server writes in several languages. The "AI has stopped" banner in `@object-ui/app-shell` uses it too and reads as before.
- 8d9aaa0: fix(spec,service-analytics,plugin-chatbot): the filter of an AI answer names the values of a multi-select field by their option labels
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  Skills-docs: none — `skills/objectstack-ask` cites the answer's `sourceLine` as given, which stays true; no skill page lists the members of `provenance`
  
  A filter on a multi-select field asks for one of its options with `$contains`, and "How this was computed" under an AI answer still showed that option's stored code beside single-choice values that read by their labels. The block now shows the option's label, for an object query and for a metric answer, with the stored value on the tooltip, and so does the answer's source line. A lookup that stores several records reads by the record's name the same way. On any other field the text of a `$contains` is shown as sent.
  
  `query_dataset` now lists a multi-select field of the filter in `provenance.filterFields` under the field's own label. No dataset dimension can group by such a field, so a dataset usually has no dimension for it, and until now a metric answer then named neither the field nor its options. A field is named only to a caller who may read it and filter on it. A field whose dimension the caller may not use is still not listed.
  
  `provenance.filterFields[].options` lists such an option too, so its description now covers `$contains` and `$notContains` on a field that stores several values. A value of a single-choice field that the same filter also looks for as text is no longer listed, so a listed value reads by its label wherever the filter names it.
  
  Several values in one row are joined the way the reader's language joins a list: `方案报价、赢单` in Chinese, where the block wrote `方案报价, 赢单`.
  
  `FieldMetaLite` in `@objectstack/service-analytics` gains the optional `multiple`. Nothing to change on upgrade.
- 016dabf: fix(ui): the chat keeps the question, the answer and the draft review card when its thread is redrawn
  
  Clause-②: no
  Metadata-protocol: none
  
  - A Regenerate the service refused (a rate limit, or no connection) took the question and its only answer off the screen until a reload. The thread now stays as it was, and a "Response failed" notice gives the reason, with a Retry that runs that turn again. A refused Retry shows the same, also under a question nothing had answered. A refused Continue shows the notice without Retry; its Continue stays under the answer.
  - A refused Regenerate, Retry or Continue no longer puts the question, which was already sent, back in the composer, and no longer says that a message is kept there.
  - The card that lists the drafts a turn saved, with its Publish buttons, left the screen when the stored thread replaced the streamed one: after a Stop, a broken stream, a Retry or a Regenerate. It now stays under that turn's last answer, and a draft already published from it stays "Published". A page reload still draws no card.
- 10ab3e0: fix(studio): a chat block sends nothing from a preview of its page
  
  Clause-②: no
  Metadata-protocol: none
  
  An author who tried a chat block while editing its page in Studio really wrote to the assistant, from Preview and, for the floating chat, from the Design canvas too. All three chat blocks (`chatbot`, `chatbot-enhanced`, `chatbot-floating`) are now drawn there with one sentence above them, "Messages are sent only on the real page, not in this preview.", in all eleven languages. They cannot be typed in or pressed. A floating chat still opens and closes.
  
  On the real page nothing changes.
- f58aea3: fix(ui): while an app is in Design mode a chat on a page sends no message, a picked file is not uploaded, and the inbox, the approvals inbox and component pages write nothing
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An administrator who tried a chat block on an app's page in Design mode really sent the message to the assistant, a file picked in an open form was uploaded at once, opening a notification or pressing Mark all read in the inbox marked it read, an app's own form page saved its record, and the approvals inbox and an app's component pages, such as its AI inquiry page or Public Forms, still approved, asked and saved for real. In Design mode a chat block now says that messages are not sent there and cannot be typed in; a file field says why it does not upload; a form page says why it does not save; a notification opens and stays unread; and a component page, the approvals inbox, the notification and cloud connection blocks and the part of the connect-an-agent block that creates an API key are shown under one sentence and cannot be pressed.
  
  Outside Design mode everything works as before, and Studio previews are unchanged. The assistant's panel beside the page works in the mode as it does outside it. Dashboards and reports wrote nothing in Design mode and are not touched.
  
  For a block of its own that writes with its own request: `@object-ui/react` now exports `useAppDesignMode()`, which is true on a page of an app in Design mode, as `usePreviewMode()` is in a preview.
- e0b57db: fix(ui): the AI approval card's badge says what became of the action, and its title is the action's own name
  
  Clause-②: no
  Metadata-protocol: none
  
  After a person approved or rejected an action that the AI proposed, the badge on the card in the chat still read "Awaiting approval", also when the run had failed. The badge now follows the decision, as the line under it does: working, executed, waiting for another person's approval, rejected, expired, or error. A card in a conversation that is opened again reads the same way. The line for a rejection no longer starts with a green "OK".
  
  The card's title was the technical name of the tool in English ("Action sys organization rename organization"). It is now the action's label in the reader's language and the object the action is on ("Rename Organization · Organization"), so two waiting actions of the same name on different objects can be told apart. The chat's steps show the action's label, with the object where two steps have the same one. The AI Approvals list shows the action's label in place of its machine name. Where the app gives an action no label, both show what they showed before.
- e6fd879: fix(ui): after an AI action is approved, the card and the AI Approvals inbox say what the action did
  
  Clause-②: no
  Metadata-protocol: none
  
  After a person approved an action that the AI proposed, the card in the chat said "Approved — action executed." whatever the action had done, and the AI Approvals inbox said "Executed". Both now say the action's own success message with its values filled in, for example "The organization is now called East Branch.". The card says it after the press and in a conversation that is opened again; the inbox says it after the press and in the details of an executed action, above the raw result. The details panel closes when its action has left the open tab; it used to stay open, empty, over that message.
  
  It needs a server whose AI service sends that sentence (`successMessage` in the action's result). With an older server, for an action that declares no success message, and for approvals decided earlier, the words stay as they were. The sentence stays in the language of the person who approved.
- 464db0d: fix(chatbot): "How this was computed" names fields and select values by their labels
  
  Clause-②: no
  Metadata-protocol: none
  
  An answer read off an object listed its filter, grouping and aggregated fields by machine name (`stage In closed_won`), beside an answer that says "Closed Won". The block now draws each field and each select value by its label, in the display language, with the machine name on the tooltip. A field or value that no object definition the reader is served names keeps its machine name.
- 45648b8: feat(plugin-chatbot): a live, permission-checked result table in a chat answer
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An assistant answer can now carry a `data-table` stream part beside `data-chart`. The part carries the query and never its rows: `{ object, filter?, sort?, columns, total, askedAt }`, where `filter` is the list link's Filter panel envelope (`{ logic, conditions }`), `columns` names 1 to `CHAT_TABLE_MAX_COLUMNS` (6) fields, `total` is the match count when the answer was produced and `askedAt` is that time. The chat draws it with the platform grid (`ObjectGrid` from `@object-ui/plugin-grid`, now a dependency of `@object-ui/plugin-chatbot`), ten rows a page, reading every page through the host's data source as the person viewing the chat. A viewer who may not read the object sees the platform's refusal in the table and no rows. The table's header shows when its rows were read and a "View all N records" link that opens the filtered list through the chat's `onOpenList`.
  
  The part is closed at every level: a part with a key the contract does not name (rows among them), a `filter` envelope with any key but `logic` and `conditions`, a condition with any key but `field`, `operator` and `value` (its `field` in the field-name grammar, its `value` a scalar or a list of strings and numbers), more columns than the cap, or no valid ask time is dropped whole, with a dev-mode console warning naming why. A table whose read was refused hides its "View all" link, and its read time carries an accessible name (the new `chatbot.tableReadAt` string in every `@object-ui/i18n` locale). It is kept, as the query alone, by every rebuild that keeps the chart part: the `/ai` page's history rebuild, the browser message cache and the `useObjectChat` store rebuild, so a reloaded conversation draws the table again and it reads its rows afresh.
  
  New exports of `@object-ui/plugin-chatbot`: `extractTables`, `TABLE_PART_TYPE` and `CHAT_TABLE_MAX_COLUMNS` from the package root and from `@object-ui/plugin-chatbot/core`, the `ChatTable` type from the package root, `tables` on `ChatbotEnhancedMessage` and on `StoredAnswerData`, and `tables: 'data-table'` in `STORED_ANSWER_DATA_PARTS`. Type changes an importer can see: the `StoredAnswerPart` union (package root and `/core`) gains a `data-table` member, so an exhaustive `switch` over it stops compiling until it handles that member; `SeamChatMessage` accepts `tables`; and the return of `storedAnswerData()` carries `tables`.
- eebcac8: fix(plugin-chatbot): a refused confirmation in the chat shows the server's sentence for the person, not the error code
  
  Clause-②: no
  Metadata-protocol: none
  
  When a person confirms a change the assistant proposed and the server refuses it, the card now shows `error.userMessage` when the answer carries one. Confirming a change to a record locked by a pending approval used to show the raw `RECORD_LOCKED: …` text. Without a `userMessage` the card shows `error.message`, as before. The `error` that `useHitlInChat` hands to `onDecided` is still the server's `message`.
- 44c2423: perf(console): a record opened after a pause is read ahead of the app bundle's and the agent catalog's refresh
  
  Opening a record after more than five minutes away used to send the app bundle's revalidation and the AI agent catalog's refresh beside the record's page read, and a bundled metadata read waited for that revalidation. On a server whose store answers one statement at a time, the record's read queued behind both.
  
  Now a bundled read past the bundle's lifetime answers from the bundle held and revalidates it in the background, and that revalidation leaves once the record page reads on the wire have answered. The console's agent catalog does the same past its own lifetime. A metadata write still makes the next bundled read ask and wait, as before. The adapter gains `recordPagesAnswered()`, and `useAgents` gains an optional `refreshAfter`.
  
  Clause-②: yes (widening): `ObjectStackAdapter.recordPagesAnswered()`, `UseAgentsOptions.refreshAfter`
  Metadata-protocol: none
- 464db0d: fix(chatbot): a saved question's new result reads as a table, not as JSON
  
  Clause-②: no
  Metadata-protocol: none
  
  Running a saved question again drew the answer of the data tool as raw JSON, machine names and all. A summary is now a table in the "Saved questions" panel: one row per group, one column per grouping and per aggregation, with the labels the server sends and amounts in the display language's number format. "How this was computed" is under it. A saved list of records keeps the earlier rendering.
- e3f5050: chore(ui): the Console and the `@object-ui/*` packages are licensed under Apache-2.0
  
  Clause-②: no
  Metadata-protocol: none
  
  The packages under `ui/` move from MIT to Apache-2.0, the license of the rest of the repository. Versions already published under MIT stay under MIT. Each package ships the Apache-2.0 text as `LICENSE` and keeps the earlier notice as `LICENSE-MIT`. Plugins that `create-plugin` scaffolds are not affected: the author still picks the license.
  
  The Vercel AI Elements files in `@object-ui/plugin-chatbot` are now marked Apache-2.0 with Vercel's copyright line. They were marked MIT by mistake: the upstream license was already Apache-2.0 when they were copied.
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
- Updated dependencies [02487c5]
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
- Updated dependencies [149c4cb]
- Updated dependencies [ea79a94]
- Updated dependencies [2052180]
- Updated dependencies [d5bf219]
- Updated dependencies [2cf6526]
- Updated dependencies [c668f87]
- Updated dependencies [be76641]
- Updated dependencies [4907260]
- Updated dependencies [e4a88c2]
- Updated dependencies [312b9ef]
- Updated dependencies [37ac366]
- Updated dependencies [8053007]
- Updated dependencies [662dcf5]
- Updated dependencies [c4da115]
- Updated dependencies [6f1a5ad]
- Updated dependencies [37a76a9]
- Updated dependencies [65a3ada]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [0a47c5a]
- Updated dependencies [8863221]
- Updated dependencies [0516b23]
- Updated dependencies [306f882]
- Updated dependencies [4f02fdf]
- Updated dependencies [719ffe0]
- Updated dependencies [287c473]
- Updated dependencies [984a3cf]
- Updated dependencies [8d5d777]
- Updated dependencies [caaadc6]
- Updated dependencies [d9d5023]
- Updated dependencies [62c7d13]
- Updated dependencies [1a53139]
- Updated dependencies [95aea0d]
- Updated dependencies [1645420]
- Updated dependencies [e616fe4]
- Updated dependencies [2080339]
- Updated dependencies [9fd2f02]
- Updated dependencies [db8ee02]
- Updated dependencies [a844a80]
- Updated dependencies [7b46174]
- Updated dependencies [9f815db]
- Updated dependencies [e79431a]
- Updated dependencies [0a131f8]
- Updated dependencies [9b7cedc]
- Updated dependencies [82404a7]
- Updated dependencies [6a0b696]
- Updated dependencies [7e91033]
- Updated dependencies [c8142d6]
- Updated dependencies [bf96088]
- Updated dependencies [35b28d6]
- Updated dependencies [35b28d6]
- Updated dependencies [812132f]
- Updated dependencies [942e6de]
- Updated dependencies [942e6de]
- Updated dependencies [942e6de]
- Updated dependencies [adff987]
- Updated dependencies [f4df3a1]
- Updated dependencies [adff987]
- Updated dependencies [c8dbaa8]
- Updated dependencies [49eff8a]
- Updated dependencies [d4ff527]
- Updated dependencies [4bdc4d4]
- Updated dependencies [83b3d03]
- Updated dependencies [ba75be8]
- Updated dependencies [c828771]
- Updated dependencies [41a591b]
- Updated dependencies [52311bb]
- Updated dependencies [a17f8bd]
- Updated dependencies [54774e8]
- Updated dependencies [465d011]
- Updated dependencies [6ad334a]
- Updated dependencies [9dadb5b]
- Updated dependencies [5762ff4]
- Updated dependencies [6122d95]
- Updated dependencies [3018e1d]
- Updated dependencies [da28b1c]
- Updated dependencies [63c1d06]
- Updated dependencies [07f2676]
- Updated dependencies [4871475]
- Updated dependencies [ae81901]
- Updated dependencies [0fff1bb]
- Updated dependencies [49a5c8c]
- Updated dependencies [c1e522c]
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
- Updated dependencies [0c76034]
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [e351710]
- Updated dependencies [95b6441]
- Updated dependencies [2aabcde]
- Updated dependencies [9da2e1e]
- Updated dependencies [f6d2af5]
- Updated dependencies [a9f5739]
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
- Updated dependencies [9cec8fd]
- Updated dependencies [896a77f]
- Updated dependencies [b39923a]
- Updated dependencies [b6832cf]
- Updated dependencies [e7bb065]
- Updated dependencies [307f74f]
- Updated dependencies [2a744ef]
- Updated dependencies [b3f4664]
- Updated dependencies [e637572]
- Updated dependencies [d656f97]
- Updated dependencies [b9c24da]
- Updated dependencies [17268d4]
- Updated dependencies [7ce8156]
- Updated dependencies [103c54b]
- Updated dependencies [83697e6]
- Updated dependencies [7e95101]
- Updated dependencies [590963f]
- Updated dependencies [b2c2d2a]
- Updated dependencies [0302b6c]
- Updated dependencies [bd0b854]
- Updated dependencies [bd0b854]
- Updated dependencies [d4ffd37]
- Updated dependencies [5c30fb5]
- Updated dependencies [2f0afd3]
- Updated dependencies [752363f]
- Updated dependencies [baf4e8c]
- Updated dependencies [2616903]
- Updated dependencies [65705a2]
- Updated dependencies [6cb499d]
- Updated dependencies [c678858]
- Updated dependencies [d6ea164]
- Updated dependencies [bdda6cc]
- Updated dependencies [e7d8393]
- Updated dependencies [d606018]
- Updated dependencies [3918944]
- Updated dependencies [7a16dad]
- Updated dependencies [c3fb445]
- Updated dependencies [0fb3ab7]
- Updated dependencies [7006365]
- Updated dependencies [e01dbc4]
- Updated dependencies [23085e9]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [8799680]
- Updated dependencies [5edf1d2]
- Updated dependencies [5edf1d2]
- Updated dependencies [16d12a6]
- Updated dependencies [b33faa7]
- Updated dependencies [b86b000]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [c266f88]
- Updated dependencies [9405c19]
- Updated dependencies [1fd9f3a]
- Updated dependencies [ffe79a2]
- Updated dependencies [fde89f6]
- Updated dependencies [43d8b41]
- Updated dependencies [a509018]
- Updated dependencies [da58113]
- Updated dependencies [7a1efc8]
- Updated dependencies [c8cc0ae]
- Updated dependencies [b547023]
- Updated dependencies [b9e6c45]
- Updated dependencies [e9c44f7]
- Updated dependencies [f24b710]
- Updated dependencies [1e528d0]
- Updated dependencies [dc0caa1]
- Updated dependencies [a1a6ef7]
- Updated dependencies [29f54dd]
- Updated dependencies [05a5cfc]
- Updated dependencies [f28aecc]
- Updated dependencies [8c1b17e]
- Updated dependencies [13b3c0b]
- Updated dependencies [ea8651b]
- Updated dependencies [a8e3037]
- Updated dependencies [a8e3037]
- Updated dependencies [cb7760f]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
- Updated dependencies [f53f5a6]
- Updated dependencies [049557b]
- Updated dependencies [038dc88]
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
- Updated dependencies [7ad933a]
- Updated dependencies [da5a795]
- Updated dependencies [94650e7]
- Updated dependencies [94650e7]
- Updated dependencies [94650e7]
- Updated dependencies [a9ed809]
- Updated dependencies [d6991bd]
- Updated dependencies [b03a7df]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [577b3b0]
- Updated dependencies [84cf907]
- Updated dependencies [74f3d3a]
- Updated dependencies [0403382]
- Updated dependencies [5092b5b]
- Updated dependencies [c027080]
- Updated dependencies [6abe06b]
- Updated dependencies [a8521bb]
- Updated dependencies [2b81ead]
- Updated dependencies [63c5587]
- Updated dependencies [d9fd5a4]
- Updated dependencies [2db81e2]
- Updated dependencies [7949539]
- Updated dependencies [0bcb6f3]
- Updated dependencies [9ecb5f4]
- Updated dependencies [1360a4b]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [3e477bd]
- Updated dependencies [f63dcab]
- Updated dependencies [509c0a0]
- Updated dependencies [60780c1]
- Updated dependencies [c37597b]
- Updated dependencies [f825ae5]
- Updated dependencies [fe1c39d]
- Updated dependencies [ee18ed0]
- Updated dependencies [110694e]
- Updated dependencies [b35a9d6]
- Updated dependencies [099fb6a]
- Updated dependencies [5acb0c1]
- Updated dependencies [fab77af]
- Updated dependencies [6231c90]
- Updated dependencies [67aaba9]
- Updated dependencies [07e90f6]
- Updated dependencies [476f386]
- Updated dependencies [161d77f]
- Updated dependencies [98b8f4f]
- Updated dependencies [6231c90]
- Updated dependencies [842cb5c]
- Updated dependencies [a60e32d]
- Updated dependencies [048f5b5]
- Updated dependencies [7b32597]
- Updated dependencies [f157d8d]
- Updated dependencies [71b10e5]
- Updated dependencies [70e3c41]
- Updated dependencies [bd997fc]
- Updated dependencies [585275d]
- Updated dependencies [ed6e7b7]
- Updated dependencies [007b1a9]
- Updated dependencies [4b1f58d]
- Updated dependencies [e7b5f35]
- Updated dependencies [7df350d]
- Updated dependencies [8ad74a9]
- Updated dependencies [78608f8]
- Updated dependencies [5cfa297]
- Updated dependencies [c4ade50]
- Updated dependencies [1e587b6]
- Updated dependencies [2441a7a]
- Updated dependencies [9e0685d]
- Updated dependencies [9619945]
- Updated dependencies [7501e72]
- Updated dependencies [8750ca1]
- Updated dependencies [6b7df39]
- Updated dependencies [bca373b]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [7b4cafc]
- Updated dependencies [11cb717]
- Updated dependencies [f5a9bd6]
- Updated dependencies [f2883d1]
- Updated dependencies [dd3c79a]
- Updated dependencies [d5665c3]
- Updated dependencies [dba4d70]
- Updated dependencies [103b16a]
- Updated dependencies [d6e63a6]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [ceb4163]
- Updated dependencies [c245405]
- Updated dependencies [5042ee7]
- Updated dependencies [e684348]
- Updated dependencies [595f07b]
- Updated dependencies [76a5e67]
- Updated dependencies [c592db6]
- Updated dependencies [f86f67b]
- Updated dependencies [092fcd5]
- Updated dependencies [f15fe5b]
- Updated dependencies [945a6b7]
- Updated dependencies [746a64b]
- Updated dependencies [d7f7290]
- Updated dependencies [7658dc8]
- Updated dependencies [cc8a0d8]
- Updated dependencies [660744d]
- Updated dependencies [d05e5fb]
- Updated dependencies [4bfc1f4]
- Updated dependencies [a77f7aa]
- Updated dependencies [2849019]
- Updated dependencies [cb8da87]
- Updated dependencies [0c5bab1]
- Updated dependencies [d802299]
- Updated dependencies [c1e90ad]
- Updated dependencies [287ecd6]
- Updated dependencies [da69403]
- Updated dependencies [37fee99]
- Updated dependencies [4c89bcd]
- Updated dependencies [89effc9]
- Updated dependencies [4502342]
- Updated dependencies [91337af]
- Updated dependencies [5db01f4]
- Updated dependencies [a186d68]
- Updated dependencies [9b3088c]
- Updated dependencies [71a6fcc]
- Updated dependencies [b19ac40]
- Updated dependencies [d343cb9]
- Updated dependencies [496d06a]
- Updated dependencies [52555a2]
- Updated dependencies [f93119d]
- Updated dependencies [c3fb445]
- Updated dependencies [458ccfb]
- Updated dependencies [cf5c08e]
- Updated dependencies [d6c2382]
- Updated dependencies [58b9d31]
- Updated dependencies [f9cc2a8]
- Updated dependencies [e5aabf5]
- Updated dependencies [afdcdac]
- Updated dependencies [014117c]
- Updated dependencies [641bbc0]
- Updated dependencies [7206756]
- Updated dependencies [3bdcd8d]
- Updated dependencies [8f5b22f]
- Updated dependencies [86e3be6]
- Updated dependencies [a24493b]
- Updated dependencies [7f47c10]
- Updated dependencies [e2c2a52]
- Updated dependencies [f301adc]
- Updated dependencies [fea154e]
- Updated dependencies [ae2251f]
- Updated dependencies [96bca2c]
- Updated dependencies [25393fa]
- Updated dependencies [c230c02]
- Updated dependencies [4e088bf]
- Updated dependencies [55f0059]
- Updated dependencies [8674aba]
- Updated dependencies [c4b4e28]
- Updated dependencies [8627dfd]
- Updated dependencies [ed8bd91]
- Updated dependencies [582782b]
- Updated dependencies [00459f8]
- Updated dependencies [e32ed74]
- Updated dependencies [8eeee52]
- Updated dependencies [44f7ebc]
- Updated dependencies [d4f6018]
- Updated dependencies [05fd5b7]
- Updated dependencies [eee52ca]
- Updated dependencies [0bddcb5]
- Updated dependencies [c2033b3]
- Updated dependencies [66abe4e]
- Updated dependencies [92bdd8e]
- Updated dependencies [05ebd63]
- Updated dependencies [dc975f3]
- Updated dependencies [a8aaf76]
- Updated dependencies [1ea3c26]
- Updated dependencies [e0cb389]
- Updated dependencies [b62c970]
- Updated dependencies [afd853c]
- Updated dependencies [deffbf0]
- Updated dependencies [863ee04]
- Updated dependencies [b7c549c]
- Updated dependencies [0d137ee]
- Updated dependencies [3970890]
- Updated dependencies [19b4de6]
- Updated dependencies [ca6ec40]
- Updated dependencies [a783a25]
- Updated dependencies [1f1b2db]
- Updated dependencies [72f96be]
- Updated dependencies [74ee189]
- Updated dependencies [fb94413]
- Updated dependencies [f4c32f6]
- Updated dependencies [3c31cb5]
- Updated dependencies [17ba366]
- Updated dependencies [88d7dbc]
- Updated dependencies [bc20a7d]
- Updated dependencies [9979d54]
- Updated dependencies [27e6408]
- Updated dependencies [fbdc7e2]
- Updated dependencies [b2322c1]
- Updated dependencies [dc42ca6]
- Updated dependencies [87ca4a4]
- Updated dependencies [ae0cffa]
- Updated dependencies [bb80438]
- Updated dependencies [84f3cac]
- Updated dependencies [2371607]
- Updated dependencies [9ee3eeb]
- Updated dependencies [7e1a1d0]
- Updated dependencies [1fe112f]
- Updated dependencies [b3682da]
- Updated dependencies [9065a76]
- Updated dependencies [a5b1b38]
- Updated dependencies [395e6f6]
- Updated dependencies [208f4e7]
- Updated dependencies [00f9c42]
- Updated dependencies [efe1d9f]
- Updated dependencies [feee648]
- Updated dependencies [66889f8]
- Updated dependencies [6d8238a]
- Updated dependencies [ac4e11f]
- Updated dependencies [3c63b09]
- Updated dependencies [b689d34]
- Updated dependencies [8bd5d5f]
- Updated dependencies [aef95d2]
- Updated dependencies [0358dd3]
- Updated dependencies [87a283c]
- Updated dependencies [03e7db2]
- Updated dependencies [32e225c]
- Updated dependencies [bf2df78]
- Updated dependencies [4b8ffc9]
- Updated dependencies [677b3be]
- Updated dependencies [b1824e5]
- Updated dependencies [4bf052c]
- Updated dependencies [062f668]
- Updated dependencies [367769f]
- Updated dependencies [92e2394]
- Updated dependencies [44a1375]
- Updated dependencies [5f34098]
- Updated dependencies [614322a]
- Updated dependencies [1e6c3e8]
- Updated dependencies [5ee600a]
- Updated dependencies [a2c00fb]
- Updated dependencies [e5cc244]
- Updated dependencies [10f8e9b]
- Updated dependencies [ec24f6b]
- Updated dependencies [29916c0]
- Updated dependencies [8c5666a]
- Updated dependencies [cc0f275]
- Updated dependencies [31f5b10]
- Updated dependencies [4b342a9]
- Updated dependencies [758efbb]
- Updated dependencies [1488b8e]
- Updated dependencies [e09b596]
- Updated dependencies [648304f]
- Updated dependencies [128e24c]
- Updated dependencies [f0f18a8]
- Updated dependencies [3894020]
- Updated dependencies [8890abb]
- Updated dependencies [7430353]
- Updated dependencies [4972935]
- Updated dependencies [e4f4935]
- Updated dependencies [4dd48ec]
- Updated dependencies [6ef57c3]
- Updated dependencies [9d3f04e]
- Updated dependencies [885d761]
- Updated dependencies [5216d15]
- Updated dependencies [7c19ac3]
- Updated dependencies [487fc60]
- Updated dependencies [4cb9b3f]
- Updated dependencies [b85dbe4]
- Updated dependencies [8337d07]
- Updated dependencies [0caacc9]
- Updated dependencies [81803f3]
- Updated dependencies [c813b5f]
- Updated dependencies [97684d7]
- Updated dependencies [11090b8]
- Updated dependencies [342db2c]
- Updated dependencies [f0812d9]
- Updated dependencies [a76e012]
- Updated dependencies [a6861cc]
- Updated dependencies [64b5f1f]
- Updated dependencies [708e3d5]
- Updated dependencies [80c88bc]
- Updated dependencies [5113048]
- Updated dependencies [c043a79]
- Updated dependencies [e7946ec]
- Updated dependencies [0bd7f02]
- Updated dependencies [88c26d7]
- Updated dependencies [40c91db]
- Updated dependencies [cfa291a]
- Updated dependencies [a935603]
- Updated dependencies [a3285a8]
- Updated dependencies [996b87e]
- Updated dependencies [693f29e]
- Updated dependencies [f5eb61f]
- Updated dependencies [ef2bcaa]
- Updated dependencies [7ecd1bd]
- Updated dependencies [03cd218]
- Updated dependencies [69e3681]
- Updated dependencies [bd2873e]
- Updated dependencies [5df8614]
- Updated dependencies [4caf21e]
- Updated dependencies [73b1846]
- Updated dependencies [60f46a9]
- Updated dependencies [21b4e54]
- Updated dependencies [86fe3b8]
- Updated dependencies [5574993]
- Updated dependencies [5d83780]
- Updated dependencies [4f8503d]
- Updated dependencies [96aa58c]
- Updated dependencies [84e8da9]
- Updated dependencies [7e8d62c]
- Updated dependencies [15bd69c]
- Updated dependencies [af74c0e]
- Updated dependencies [87ff483]
- Updated dependencies [f29e1e2]
- Updated dependencies [17281cc]
- Updated dependencies [502e36c]
- Updated dependencies [c09d011]
- Updated dependencies [3f09aa6]
- Updated dependencies [e3c9022]
- Updated dependencies [b32b214]
- Updated dependencies [40cd543]
- Updated dependencies [a4dd9a2]
- Updated dependencies [772a91c]
- Updated dependencies [d25f662]
- Updated dependencies [dc9c3ef]
- Updated dependencies [4d55b0a]
- Updated dependencies [5204657]
- Updated dependencies [d5e607e]
- Updated dependencies [7cc2127]
- Updated dependencies [e079194]
- Updated dependencies [d5185e9]
- Updated dependencies [aaebe54]
- Updated dependencies [baa7130]
- Updated dependencies [d59b415]
- Updated dependencies [0855a71]
- Updated dependencies [177d11c]
- Updated dependencies [73d3aac]
- Updated dependencies [92147f5]
- Updated dependencies [a22879d]
- Updated dependencies [246e1eb]
- Updated dependencies [fbbf451]
- Updated dependencies [63063ea]
- Updated dependencies [f6b59e6]
- Updated dependencies [a7cd740]
- Updated dependencies [9427c0e]
- Updated dependencies [d7d4a4d]
- Updated dependencies [eac60f3]
- Updated dependencies [54e88d4]
- Updated dependencies [07dc478]
- Updated dependencies [ad418b6]
- Updated dependencies [c4d1431]
- Updated dependencies [e3af294]
- Updated dependencies [90bd287]
- Updated dependencies [110d6b7]
- Updated dependencies [2642b60]
- Updated dependencies [2642b60]
- Updated dependencies [8a6c80b]
- Updated dependencies [73c5566]
- Updated dependencies [c5256a7]
- Updated dependencies [75061c3]
- Updated dependencies [dcc057b]
- Updated dependencies [fd8297e]
- Updated dependencies [b8b8f6b]
- Updated dependencies [06e1f91]
- Updated dependencies [f9ee636]
- Updated dependencies [7d2e3cd]
- Updated dependencies [12031a3]
- Updated dependencies [aa7ea23]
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
- Updated dependencies [9034380]
- Updated dependencies [c492f82]
- Updated dependencies [75748cd]
- Updated dependencies [43ae7ad]
- Updated dependencies [70ad9bd]
- Updated dependencies [59c24ef]
- Updated dependencies [94840c9]
- Updated dependencies [cbc872e]
- Updated dependencies [c040c39]
- Updated dependencies [ffb6be5]
- Updated dependencies [cb0254f]
- Updated dependencies [4df4d5b]
- Updated dependencies [6d8c585]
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
- Updated dependencies [5448a40]
- Updated dependencies [e21a7a8]
- Updated dependencies [56e3840]
- Updated dependencies [e394e45]
- Updated dependencies [d13c413]
- Updated dependencies [3a7166e]
- Updated dependencies [1afb2f9]
- Updated dependencies [74e9da4]
- Updated dependencies [6b79e2c]
- Updated dependencies [f70d090]
- Updated dependencies [f0b1db5]
- Updated dependencies [c4fed06]
- Updated dependencies [785186a]
- Updated dependencies [c8334ee]
- Updated dependencies [411ea66]
- Updated dependencies [f355c0b]
- Updated dependencies [d2a348a]
- Updated dependencies [96e9a0e]
- Updated dependencies [29396c0]
- Updated dependencies [3dcc5fc]
- Updated dependencies [b00e06f]
- Updated dependencies [1b28f12]
- Updated dependencies [dcd610b]
- Updated dependencies [78bdff6]
- Updated dependencies [960b871]
- Updated dependencies [77b9c1c]
- Updated dependencies [eb9a15b]
- Updated dependencies [51016a3]
- Updated dependencies [3c29e75]
- Updated dependencies [1f8ae50]
- Updated dependencies [1f8ae50]
- Updated dependencies [de56ea8]
- Updated dependencies [93b6c79]
- Updated dependencies [94b3081]
- Updated dependencies [fbdf1f0]
- Updated dependencies [ad231d5]
- Updated dependencies [84f7bb5]
- Updated dependencies [aa74450]
- Updated dependencies [6c463cc]
- Updated dependencies [74b8d2c]
- Updated dependencies [016dc43]
- Updated dependencies [c558a51]
- Updated dependencies [636929d]
- Updated dependencies [4769c7a]
- Updated dependencies [f530f22]
- Updated dependencies [14a5c9d]
- Updated dependencies [ce992d8]
- Updated dependencies [c23098c]
- Updated dependencies [4c6936e]
- Updated dependencies [e0c2230]
- Updated dependencies [5d92428]
- Updated dependencies [7c35bb7]
- Updated dependencies [30643f2]
- Updated dependencies [ea93364]
- Updated dependencies [7fa69ef]
- Updated dependencies [7fa69ef]
- Updated dependencies [fc2ef30]
- Updated dependencies [08b245e]
- Updated dependencies [7808e32]
- Updated dependencies [1b80e58]
- Updated dependencies [fd8f314]
- Updated dependencies [e6e5da5]
- Updated dependencies [b5a02a9]
- Updated dependencies [6416d84]
- Updated dependencies [9237d30]
- Updated dependencies [412c4ec]
- Updated dependencies [a16825c]
- Updated dependencies [6fae3be]
- Updated dependencies [1325e14]
- Updated dependencies [8f83b2e]
- Updated dependencies [eb64894]
- Updated dependencies [9aac550]
- Updated dependencies [3eb45cc]
- Updated dependencies [8504339]
- Updated dependencies [f8eef33]
- Updated dependencies [3da872c]
- Updated dependencies [b835b1f]
- Updated dependencies [f64bbce]
- Updated dependencies [0b554e2]
- Updated dependencies [efe525e]
- Updated dependencies [f7490c0]
- Updated dependencies [c4df167]
- Updated dependencies [295d24c]
- Updated dependencies [aea20fe]
- Updated dependencies [aea20fe]
- Updated dependencies [5998194]
- Updated dependencies [ff5d97f]
- Updated dependencies [944c69e]
- Updated dependencies [e3edde2]
- Updated dependencies [e93e5da]
- Updated dependencies [5ac5d59]
- Updated dependencies [c6a8b5e]
- Updated dependencies [656b4c1]
- Updated dependencies [f13a7c2]
- Updated dependencies [8e75fe2]
- Updated dependencies [6f8921c]
- Updated dependencies [ee008ba]
- Updated dependencies [08eb3a3]
- Updated dependencies [2481f9e]
- Updated dependencies [5379f01]
- Updated dependencies [1bd9587]
- Updated dependencies [493297b]
- Updated dependencies [7a55063]
- Updated dependencies [977fdce]
- Updated dependencies [fdcb011]
- Updated dependencies [dd42fd6]
- Updated dependencies [f2bc30a]
- Updated dependencies [f773048]
- Updated dependencies [33c3a35]
- Updated dependencies [fc8da51]
- Updated dependencies [17c7dd1]
- Updated dependencies [eb99a3f]
- Updated dependencies [b4b3fb8]
- Updated dependencies [adc8bc4]
- Updated dependencies [ef788eb]
- Updated dependencies [2e991bc]
- Updated dependencies [d5b8664]
- Updated dependencies [82b545b]
- Updated dependencies [6434c8a]
- Updated dependencies [2ccfb14]
- Updated dependencies [f82b0ec]
- Updated dependencies [de7094d]
- Updated dependencies [5810116]
- Updated dependencies [6bed16d]
- Updated dependencies [fcdeae8]
- Updated dependencies [4b5af49]
- Updated dependencies [727fbf1]
- Updated dependencies [70d523f]
- Updated dependencies [d0f2958]
- Updated dependencies [558f355]
- Updated dependencies [96eda54]
- Updated dependencies [f34e5d5]
- Updated dependencies [63e1601]
- Updated dependencies [993031a]
- Updated dependencies [84366d7]
- Updated dependencies [93afcf2]
- Updated dependencies [4f1e653]
- Updated dependencies [9aee2ff]
- Updated dependencies [bde4f09]
- Updated dependencies [2449f54]
- Updated dependencies [52b2a5f]
- Updated dependencies [a04f8f0]
- Updated dependencies [9d3cc77]
- Updated dependencies [ef43bf2]
- Updated dependencies [81f6e74]
- Updated dependencies [f59fee4]
- Updated dependencies [aac8660]
- Updated dependencies [dbf85d6]
- Updated dependencies [6d64f5b]
- Updated dependencies [e8fa0c2]
- Updated dependencies [0ae426c]
- Updated dependencies [5e8adf4]
- Updated dependencies [0b65c35]
- Updated dependencies [89140d4]
- Updated dependencies [63a5c35]
- Updated dependencies [9822696]
- Updated dependencies [12ae40f]
- Updated dependencies [b689ef7]
- Updated dependencies [288686b]
- Updated dependencies [a6b7367]
- Updated dependencies [cc200cc]
- Updated dependencies [441e6ff]
- Updated dependencies [4ed816a]
- Updated dependencies [1ad747f]
- Updated dependencies [82fc3ba]
- Updated dependencies [4b5b07c]
- Updated dependencies [17b8548]
- Updated dependencies [3c266d4]
- Updated dependencies [11a7f80]
- Updated dependencies [4d6a521]
- Updated dependencies [a01dbb3]
- Updated dependencies [3c959f5]
- Updated dependencies [8d9aaa0]
- Updated dependencies [dba742f]
- Updated dependencies [30fc2db]
- Updated dependencies [3666405]
- Updated dependencies [94405d0]
- Updated dependencies [257d2b9]
- Updated dependencies [f8a9cc7]
- Updated dependencies [3416b8f]
- Updated dependencies [6022bc6]
- Updated dependencies [7e4bd05]
- Updated dependencies [c02db7d]
- Updated dependencies [bd6ece3]
- Updated dependencies [b12aad1]
- Updated dependencies [28417c3]
- Updated dependencies [9a9b120]
- Updated dependencies [5f2f43f]
- Updated dependencies [1076dc3]
- Updated dependencies [8464273]
- Updated dependencies [c8815bc]
- Updated dependencies [eff7a8b]
- Updated dependencies [cce5f1d]
- Updated dependencies [0286028]
- Updated dependencies [fd6356e]
- Updated dependencies [11ecb86]
- Updated dependencies [7ee0352]
- Updated dependencies [017c5ab]
- Updated dependencies [017c5ab]
- Updated dependencies [5155646]
- Updated dependencies [e2e1167]
- Updated dependencies [d8c67a5]
- Updated dependencies [b3d02b5]
- Updated dependencies [ad93d41]
- Updated dependencies [6d44f72]
- Updated dependencies [6f64f7d]
- Updated dependencies [62d626a]
- Updated dependencies [8132f83]
- Updated dependencies [3ebd94c]
- Updated dependencies [1db8920]
- Updated dependencies [f5ef024]
- Updated dependencies [6998c85]
- Updated dependencies [5054946]
- Updated dependencies [8b5c059]
- Updated dependencies [ca97532]
- Updated dependencies [fbe3d10]
- Updated dependencies [728082e]
- Updated dependencies [219f9b5]
- Updated dependencies [a55f8a1]
- Updated dependencies [db556c6]
- Updated dependencies [09b7bec]
- Updated dependencies [783bb9d]
- Updated dependencies [a64ee51]
- Updated dependencies [29b95a0]
- Updated dependencies [0089770]
- Updated dependencies [0538da3]
- Updated dependencies [277ca22]
- Updated dependencies [8b483f5]
- Updated dependencies [074aeee]
- Updated dependencies [be3fde5]
- Updated dependencies [8b513a1]
- Updated dependencies [3715283]
- Updated dependencies [655b00b]
- Updated dependencies [f8bd78b]
- Updated dependencies [4c00cd9]
- Updated dependencies [6ba064b]
- Updated dependencies [bca8268]
- Updated dependencies [9a8401c]
- Updated dependencies [3920095]
- Updated dependencies [40f2a2a]
- Updated dependencies [103cf20]
- Updated dependencies [e8dfa72]
- Updated dependencies [80916f0]
- Updated dependencies [6a5061d]
- Updated dependencies [93c2c77]
- Updated dependencies [23b7133]
- Updated dependencies [50e46f7]
- Updated dependencies [a1bb004]
- Updated dependencies [ba2c714]
- Updated dependencies [733d1f2]
- Updated dependencies [0f52bbb]
- Updated dependencies [4f2aa21]
- Updated dependencies [6968906]
- Updated dependencies [edfcc6e]
- Updated dependencies [397ffff]
- Updated dependencies [d291abc]
- Updated dependencies [e50ebd3]
- Updated dependencies [60bb6ad]
- Updated dependencies [b8492d1]
- Updated dependencies [69fcd26]
- Updated dependencies [5df990f]
- Updated dependencies [2b9d152]
- Updated dependencies [1fabf5b]
- Updated dependencies [fb55c5d]
- Updated dependencies [9e6265d]
- Updated dependencies [1567efd]
- Updated dependencies [dc29d7b]
- Updated dependencies [6cd6786]
- Updated dependencies [9929aad]
- Updated dependencies [62fad27]
- Updated dependencies [68385c9]
- Updated dependencies [96bdc0c]
- Updated dependencies [811d58f]
- Updated dependencies [b30208b]
- Updated dependencies [358e113]
- Updated dependencies [84030e7]
- Updated dependencies [150a8f1]
- Updated dependencies [0dd1b6e]
- Updated dependencies [8b80a1f]
- Updated dependencies [01d6eef]
- Updated dependencies [2b4bd25]
- Updated dependencies [fdec6a7]
- Updated dependencies [80716d6]
- Updated dependencies [c9f75cc]
- Updated dependencies [34593f5]
- Updated dependencies [1c5f574]
- Updated dependencies [3213bdd]
- Updated dependencies [5aae6e3]
- Updated dependencies [262c31a]
- Updated dependencies [17c9d0d]
- Updated dependencies [c85cbd1]
- Updated dependencies [b156524]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [ac1c9a3]
- Updated dependencies [3c63447]
- Updated dependencies [c1ee52a]
- Updated dependencies [6a3ecb0]
- Updated dependencies [8a31f1f]
- Updated dependencies [3765d68]
- Updated dependencies [b213602]
- Updated dependencies [10ab3e0]
- Updated dependencies [afc34f6]
- Updated dependencies [dca9a4d]
- Updated dependencies [7232995]
- Updated dependencies [ab7c0ab]
- Updated dependencies [1562f63]
- Updated dependencies [b286932]
- Updated dependencies [905e47a]
- Updated dependencies [3191edd]
- Updated dependencies [f5cda4f]
- Updated dependencies [e435502]
- Updated dependencies [ecc9b4f]
- Updated dependencies [3d2061e]
- Updated dependencies [f8dbcfd]
- Updated dependencies [c487260]
- Updated dependencies [f58aea3]
- Updated dependencies [1b16b05]
- Updated dependencies [c941e11]
- Updated dependencies [663dbca]
- Updated dependencies [6f2765b]
- Updated dependencies [a8bb7a3]
- Updated dependencies [1dfc827]
- Updated dependencies [404bc6c]
- Updated dependencies [df884c1]
- Updated dependencies [b056efa]
- Updated dependencies [f9c8d22]
- Updated dependencies [82e1377]
- Updated dependencies [874b620]
- Updated dependencies [fc5b48b]
- Updated dependencies [49a9053]
- Updated dependencies [a0ee361]
- Updated dependencies [9c3a54e]
- Updated dependencies [374bb8d]
- Updated dependencies [fb93ddd]
- Updated dependencies [374bb8d]
- Updated dependencies [e1c4534]
- Updated dependencies [1a34dfc]
- Updated dependencies [b301bf8]
- Updated dependencies [19ceb3b]
- Updated dependencies [12e6b15]
- Updated dependencies [7f32622]
- Updated dependencies [795f86e]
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
- Updated dependencies [7f91696]
- Updated dependencies [5c23d9a]
- Updated dependencies [ffabac8]
- Updated dependencies [0429a0e]
- Updated dependencies [28fd4bc]
- Updated dependencies [0c6b8a2]
- Updated dependencies [1b8a074]
- Updated dependencies [3be042f]
- Updated dependencies [12f5b63]
- Updated dependencies [1a3f553]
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
- Updated dependencies [ce6b7d2]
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
- Updated dependencies [efb89e7]
- Updated dependencies [fc4dffa]
- Updated dependencies [1381b97]
- Updated dependencies [ab763bc]
- Updated dependencies [37d1e22]
- Updated dependencies [04a9123]
- Updated dependencies [d312da9]
- Updated dependencies [fef7709]
- Updated dependencies [df72c1b]
- Updated dependencies [7ba7692]
- Updated dependencies [26ffcb1]
- Updated dependencies [d0ecc3b]
- Updated dependencies [db9f817]
- Updated dependencies [26ffcb1]
- Updated dependencies [1061c61]
- Updated dependencies [d30abea]
- Updated dependencies [b0c0f7a]
- Updated dependencies [b1c9ff5]
- Updated dependencies [dcbc9a6]
- Updated dependencies [89dffad]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [8368826]
- Updated dependencies [be512ee]
- Updated dependencies [4cc9fda]
- Updated dependencies [c0a96ed]
- Updated dependencies [45648b8]
- Updated dependencies [a07b84c]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [3357a24]
- Updated dependencies [75a4ac5]
- Updated dependencies [9bf5f38]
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
- Updated dependencies [c2d62e4]
- Updated dependencies [4b50c2e]
- Updated dependencies [daf50bb]
- Updated dependencies [67f673c]
- Updated dependencies [640d5f9]
- Updated dependencies [e448052]
- Updated dependencies [bf389a8]
- Updated dependencies [c21e757]
- Updated dependencies [73cc7be]
- Updated dependencies [27342ed]
- Updated dependencies [f981e0e]
- Updated dependencies [b67adf0]
- Updated dependencies [13d304a]
- Updated dependencies [3af3191]
- Updated dependencies [fdb397f]
- Updated dependencies [b3ed5a8]
- Updated dependencies [5df8614]
- Updated dependencies [e15f44a]
- Updated dependencies [58cd18d]
- Updated dependencies [e7eedf7]
- Updated dependencies [33e8b13]
- Updated dependencies [ebb175a]
- Updated dependencies [f740ce0]
- Updated dependencies [cb3f246]
- Updated dependencies [1162f53]
- Updated dependencies [f71b2f0]
- Updated dependencies [cdaafd2]
- Updated dependencies [a8c5383]
- Updated dependencies [16bd86f]
- Updated dependencies [acf6297]
- Updated dependencies [609fba0]
- Updated dependencies [3924fdf]
- Updated dependencies [90a72b3]
- Updated dependencies [43e8d62]
- Updated dependencies [a48a98a]
- Updated dependencies [ca6b61b]
- Updated dependencies [d7e797b]
- Updated dependencies [46015a9]
- Updated dependencies [3965282]
- Updated dependencies [8774649]
- Updated dependencies [53a5e3e]
- Updated dependencies [27a0c43]
- Updated dependencies [08128a2]
- Updated dependencies [9f96835]
- Updated dependencies [3979923]
- Updated dependencies [93c070a]
- Updated dependencies [d338539]
- Updated dependencies [df50f34]
- Updated dependencies [89315ce]
- Updated dependencies [f6708fb]
- Updated dependencies [98f5dbd]
- Updated dependencies [ed51ad9]
- Updated dependencies [1ce16e4]
- Updated dependencies [9ee5116]
- Updated dependencies [f50bca4]
- Updated dependencies [0021454]
- Updated dependencies [9247715]
- Updated dependencies [274f3a2]
- Updated dependencies [3ab18c8]
- Updated dependencies [15428bd]
- Updated dependencies [844f2b3]
- Updated dependencies [f19fe6d]
- Updated dependencies [d5a63a5]
- Updated dependencies [09cf707]
- Updated dependencies [84b3355]
- Updated dependencies [c2eeb93]
- Updated dependencies [06b8015]
- Updated dependencies [a0b32aa]
- Updated dependencies [66889f8]
- Updated dependencies [78a35e7]
- Updated dependencies [d6fa595]
- Updated dependencies [5097ce0]
- Updated dependencies [a11c438]
- Updated dependencies [1a9e484]
- Updated dependencies [ffd01e2]
- Updated dependencies [cd578a2]
- Updated dependencies [101f479]
- Updated dependencies [e28c864]
- Updated dependencies [0186f13]
- Updated dependencies [fc32f68]
- Updated dependencies [8f0048d]
- Updated dependencies [fe2471e]
- Updated dependencies [5b83b84]
- Updated dependencies [ba58c95]
- Updated dependencies [32be872]
- Updated dependencies [85ff3dc]
- Updated dependencies [9fa80d8]
- Updated dependencies [e7945d2]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [15428bd]
- Updated dependencies [5ba727d]
- Updated dependencies [63e4a8c]
- Updated dependencies [e3f5050]
- Updated dependencies [6698810]
- Updated dependencies [e21975f]
- Updated dependencies [ee0802f]
  - @objectstack/spec@19.1.0
  - @object-ui/core@19.1.0
  - @object-ui/i18n@19.1.0
  - @object-ui/plugin-grid@19.1.0
  - @object-ui/react@19.1.0
  - @object-ui/components@19.1.0
  - @object-ui/types@19.1.0

## 19.0.0

### Patch Changes

- 1332e2c: feat(plugin-chatbot): a member rates an assistant answer with thumbs up / down and an optional note
  
  Clause-②: yes
  Metadata-protocol: none
  
  `<ChatbotEnhanced rateAnswers conversationId="…">` draws a thumbs up / thumbs down pair on each finished assistant answer. A thumb opens a short form with an optional note (up to 500 characters); a thumbs-down first shows "A thumbs-down shares this question and your note with your organization's administrators", and nothing is sent until the member presses Send. The answer's stored rating draws pressed, and the member can change or remove it. The control calls the AI service's rating routes, `GET` / `POST` / `DELETE {base}/conversations/:id/turns/:turnId/feedback` (`answerFeedbackApiBase`, default `/api/v1/ai`), through the host's authenticated `apiFetch` when a `SchemaRendererProvider` is mounted.
  
  The control is off unless the host passes `rateAnswers`, and it is never drawn on a `readOnly` transcript (such as another member's shared conversation), without a `conversationId`, while an answer streams, or on an answer with no turn. A turn stored as several assistant messages draws one control, on its last message.
  
  Each message now carries `turnId`, the turn the rating routes address: a live answer takes the id of the user message that started its turn (the `turnId` the chat transport already sends), and a restored message takes the `turnId` its history carried. A host passing restored `initialMessages` to `useObjectChat` hands each message's `turnId` in; a restored message without one gets no control, never a guessed id.
  
  `@object-ui/i18n` adds the `chatbot.answerFeedback.*` labels in every locale.
- bcb7e7f: feat(plugin-chatbot): a member saves an answer as a question, their own view, or a report or dashboard widget draft, and runs saved questions again
  
  Clause-②: yes
  Metadata-protocol: none
  
  `<ChatbotEnhanced saveAnswers conversationId="…">` draws a Save button on each finished assistant answer whose turn ran an object query (a data tool answered a `source` block). It opens a row of actions under the answer: "Save question", "Save as my view", "Save as report draft" and "Add as dashboard widget draft". Each one names the answer's turn and the tool call whose query it keeps (the turn's last object query): "Save question" calls `POST {base}/saved-questions` with `conversationId`, `turnId` and `toolCallId`, and the other three call `POST {base}/conversations/:id/turns/:turnId/artifact` with `kind` `view`, `report` or `widget` (`answerSaveApiBase`, default `/api/v1/ai`). Nothing is published from the chat: the report and widget results are drafts, and the row says so. When the server refuses draft authoring to the member (`report_authoring_requires_manage_metadata`), the chat says why and no longer offers the two draft actions; any other refusal shows the server's message.
  
  With `saveAnswers`, the composer also opens a "Saved questions" side panel: the member's saved questions, read each time it opens, each one run again (`POST {base}/saved-questions/:id/run`, the fresh result drawn under it) or deleted (`DELETE {base}/saved-questions/:id`).
  
  The actions are off unless the host passes `saveAnswers`, and are never drawn on a `readOnly` transcript, without a `conversationId`, while an answer streams, on an answer with no turn, or on a turn without an object-query `source` (a dataset answer's `provenance` is not one). The Console's AI chat switches them on.
  
  `@object-ui/i18n` adds the `chatbot.answerSave.*` and `chatbot.savedQuestions.*` labels in every locale.
- 6123f2b: fix(plugin-chatbot): a pending AI action that lapsed reads "Expired" in the AI Approvals inbox and in the chat's approval card, not "Rejected"
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Widened: `@object-ui/plugin-chatbot`'s exported `ToolDecisionState` gains the member `expired` (read from `useHitlInChat().decisions`, passed in through `ChatbotEnhancedProps.toolDecisions`); `@object-ui/i18n` gains `aiApprovals.statusExpired` and `aiApprovals.expiredDetail` in every locale pack.
  
  A pending action nobody decided in time, or whose proposer lost access, is stored `status: 'rejected'`, `rejection_reason: 'lapsed'`, with no `decided_by`. The AI Approvals inbox badge, its phone card and its detail drawer now read such a row as "Expired", say why, and name no decider; a row a person rejected (a `decided_by` is recorded) still reads "Rejected". A decision on a lapsed item, answered `409` with `error.details.reason: 'pending_action_lapsed'`, now reads "Expired" in place of the conflict error: in the inbox the list is re-read, so the row turns "Expired"; in the chat the approval card (and the record-write card) settles on a new `ToolDecisionState` value, `expired`. Two new locale keys, `aiApprovals.statusExpired` and `aiApprovals.expiredDetail`, in all 11 packs.
- c3fb37a: fix(plugin-chatbot): a file over the chat composer's size limit is named to the user with the limit, instead of only reaching `console.warn`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The two widenings are additive: the new key `chatbot.composer.fileTooLarge` in every locale pack `@object-ui/i18n` publishes through `./locales`, and the optional `files` field on the `onError` argument of `PromptInputProps`, exported as `AIElements` from `@object-ui/plugin-chatbot`.
  
  A file picked, pasted or dropped into the chat composer that is larger than `maxFileSize` (10 MB by default) used to vanish: it did not attach and nothing told the user why. `ChatbotEnhanced` now shows a notice above the composer naming every refused file and the limit, in the user's language (new pack key `chatbot.composer.fileTooLarge`, in all eleven locales). The notice closes with its close button or on the next send, and a later refusal replaces it.
  
  The vendored `PromptInput` now reports every over-size file of a pick through `onError` with `code: 'max_file_size'` and the refused files in the new optional `files` field. Before, it reported only a pick where every file was over the limit; a pick that mixed sizes attached the small files and dropped the large ones with no report. An `onError` handler that ignores `files` sees one more call, for a mixed pick, with the same `code`.
- 16d3abc: fix(plugin-chatbot): the chat composer's accept list reads the HTML `accept` grammar, so a picked CSV, PDF or spreadsheet attaches, and a file of a refused type is named to the user
  
  Clause-②: no
  Metadata-protocol: none
  
  The vendored `PromptInput` compared every `accept` token with the file's MIME type, so the extension tokens of `ChatbotEnhanced`'s default list (`.pdf`, `.csv`, `.xlsx`, …) never matched: a picked CSV or PDF did not attach, and the refusal reached only `console.warn`. A token is now read the way the file picker reads it: `.ext` matches the end of the file name, `type/*` matches the MIME prefix, any other token matches the MIME type exactly, all case-insensitive.
  
  A file that still fails is shown to the user: `ChatbotEnhanced` names it, with the accepted list, in the same notice above the composer that names an over-size file, in the user's language (the existing pack sentence `fields.file.typeNotAccepted`; no new key). When one pick refuses files for type and for size, the notice names both.
  
  `PromptInput` now reports every type-refused file of a pick through `onError` with `code: 'accept'` and the refused files in `files`. Before, it reported only a pick where every file was refused, without `files`; a pick that mixed types attached the matching files and dropped the rest with no report. An `onError` handler that ignores `files` sees one more call, for a mixed pick, with the same `code`.
- 83a79e6: fix(app-shell, plugin-chatbot): the AI panel in an app has one title row, and its composer reads cleanly
  
  Clause-②: no
  Metadata-protocol: none
  
  The console's AI drawer title bar is one row: History, a 「···」 menu and a 「×」 Close. The menu holds the AI usage reading (with its upgrade or top-up entry when the pool runs low), Share, Expand / Restore side panel, and the Build Doctor. The Build Doctor is listed only for a user who may build (`manage_metadata`, the reading that already decides who gets the build composer). While the usage pool is running low or full, the 「···」 trigger carries a marker. The close button is the drawer 「×」, named Close, in both the side panel and the full window; closing still keeps the conversation for the next open. The phone sheet gets the same menu, without Expand.
  
  The pane row under the title keeps the agent label and the app chip, but no longer draws Share or the Build Doctor in the drawer. `ChatPane` gains `actionsInHost` for a host that offers them itself. The full-page chat and the Studio copilot are unchanged.
  
  In the composer:
  
  - the 「正在看」 chip sits on the input's top edge, inside its frame;
  - the closed model picker shows the model's label alone, truncated, with the full label on its title (no provider, no `×N`). The list rows keep both;
  - the 「↵ 发送 · Shift+↵ 换行」 hint stays on one line;
  - the 「+」 attachment button and its menu item are named "Add attachment" (「添加附件」).
  
  An answer table's copy and download tools are named in the reader's language (「复制表格」, 「下载表格」 and their format variants) instead of streamdown's English defaults.
  
  New locale keys, in every pack: `console.ai.dock.close`, `console.ai.dock.more`, `chatbot.composer.addAttachment`, `chatbot.answer.copyTable`, `copyTableAsMarkdown`, `copyTableAsCsv`, `copyTableAsTsv`, `downloadTable`, `downloadTableAsCsv`, `downloadTableAsMarkdown`. The drawer no longer reads `console.ai.dock.collapse`.
- 94fb8db: fix(plugin-chatbot): the AI approvals inbox is usable on a phone
  
  Clause-②: no
  Metadata-protocol: none
  
  At phone width the AI approvals inbox drew its desktop table, whose fixed columns are far wider than the screen: Approve, Reject and View sat off-screen in a sideways scroller, and the first thing a row said was the internal tool name. Below the `md` breakpoint each pending action is now a stacked card that leads with the action, shows the object, the tool name and the time as its second line, and keeps Approve, Reject and View inside the card on 44 px buttons that wrap. From `md` up the table is unchanged.
  
  The detail drawer takes the full width below `sm` (it was three quarters of the screen, and its Reject button ran past the right edge at 390 px), its decision buttons wrap instead of overflowing, and a long action or tool name in its title wraps instead of pushing the drawer sideways. From `sm` up it keeps its 560 px cap.
  
  No props, exports or locale keys change; the component needs nothing from its host for this.
- c8e9bec: feat(spec, plugin-chatbot): an AI model entry may carry its tier name, and the closed model picker shows it alone
  
  Clause-②: yes
  Metadata-protocol: none
  
  - **`AiModelsResponseSchema`** (`@objectstack/spec`): the model entry gains an optional `tierLabel`, a non-empty string naming the model's tier alone (for example `Fast`), in the language the response is served in. Nothing is removed or narrowed; the bare-string model entry stays, and an entry without `tierLabel` parses as before.
  - **The closed model picker** (`@object-ui/plugin-chatbot`, so the full-page AI chat, the console chat dock and the Studio copilot): when the model in force carries a `tierLabel`, the closed picker reads that tier name only, instead of the longer `label` that may also name the model (`Fast · Claude Haiku 5.5`). The full `label` stays the picker's tooltip and the text of its row in the open list, where the choice is made. A model without one shows its `label`, as before. `ChatbotModelOption` gains the optional `tierLabel`, and `useAiModels` keeps a served `tierLabel` only when it is a non-empty string.
  - The tier name is filled by the AI service that answers `GET /api/v1/ai/models` (cloud `service-ai`); until it does, the picker looks as it does today.
- 3f568c1: fix(studio): Studio's Interfaces column is retired; its old links land on the Studio home and its Changes links open from the Data pillar
  
  Clause-②: no
  Metadata-protocol: none
  
  objectstack#36502. Menus, header actions, list views, dashboards, reports and record pages are designed in the running app. Studio keeps Data, Automations, Access and All metadata, and every view, dashboard, report and page stays readable and editable as metadata on its All-metadata item page. No metadata type, key or stored shape changes.
  
  - **Old links still open.** `/studio/<package>/interfaces`, with or without a `?surface=` deep link, lands on the package's Data pillar and says once, there, "Interface edits have moved into the app" (「界面的修改已经搬到应用里」) with a link back to the app. A `?changes=review` request travels with it.
  - **`@objectstack/runtime`, `@objectstack/cli`.** The review link the MCP authoring tools and `os meta register --draft` print is `/studio/<package>/data?changes=review` (it was `/studio/<package>/interfaces?changes=review`, which still works through the redirect).
  - **`@object-ui/i18n`.** Adds `engine.studio.interfacesRetired.sentence`, `.backToApp` and `.dismiss` (en, zh).
  - **`@object-ui/plugin-chatbot`.** The `onDesignBuiltApp` doc example names the Data route.
  - The console's "Edit in Studio" links for a dashboard, page, report or view open its All-metadata item page.
  - **Customize moves with them.** On a read-only base, a view, dashboard, report or page is customized on its All-metadata item page, in the type's designer, into the base's pair (`<base>.custom`), with the override mark and "Restore package original" as before. It was the Interfaces column's header.
- 23d61fa: fix(plugin-markdown): bold that ends in full-width punctuation renders bold before a CJK letter
  
  Clause-②: no
  Metadata-protocol: none
  
  The markdown renderer the console's manual reader uses (`@object-ui/plugin-markdown`) left a `**bold**` run as literal asterisks when the run ended in full-width punctuation and a CJK letter followed it, as in `**解决耗时（小时）**会被清空`, `**每个项目一张报销单。**每个项目` or `**它跳过和拒绝什么：**已经`. CommonMark counts full-width punctuation as punctuation, so such a closer is not right-flanking; a Chinese or Japanese sentence puts no space there.
  
  The renderer now runs `remark-cjk-friendly` (its `parseOnly` entry, a new MIT dependency at `^2.3.4`) ahead of remark-gfm, the rule the chat surface already runs. It reads a CJK character beside a `**` run the way it reads the whitespace an English sentence would have there. ASCII emphasis, code spans, backslash escapes, GFM tables and GitHub-style alerts render as before, and the output still passes the same sanitize schema.
  
  `@object-ui/plugin-chatbot` changes a comment only: its CJK rule now names the renderer's copy, since neither package depends on the other and each imports the plugin itself. No props or exports change in either package; nothing to migrate.
- 06c1f54: feat(console): a chat conversation can be pinned to one record — sent as `context.focus` on every turn, shown as a chip in the composer, kept across navigation — where the agent declares `capabilities.focus`
  
  Clause-②: yes
  Metadata-protocol: added
  
  **Contract (`@objectstack/spec`).** `ToolExecutionContext` gains `focus?: { object: string; id: string }[]`, beside `surfaceContext`: the record(s) the conversation is pinned to, as the client reports them on every turn. Client-reported and advisory, never an access decision; a consumer re-reads the record as the caller. At most one entry in phase 1. The agent catalog row (`AiAgentCapabilitiesSchema`, `GET /api/v1/ai/agents`) gains an optional `capabilities.focus: boolean`: an agent that honours the focus says so, and an absent flag reads as false. Both are additions; nothing is removed or renamed, and every catalog row served before the flag still parses.
  
  **Console (`@object-ui/app-shell`, `@object-ui/plugin-chatbot`, `@object-ui/i18n`).** Where the agent the chat runs declares `capabilities.focus: true`:
  
  - The composer's page chip is drawn in the row above the input (where the drafts line sits) instead of on the input's top edge, and carries a pin when the page shows one record (a record page, or a record open in a list's drawer). Pinning makes every later turn send `context.focus: [{ object, id }]`, the first turn of a new conversation included, until the user removes it with the chip's remove control.
  - The pinned record's chip replaces the page chip and names the record by its display name, read in the browser as the user; a record the user cannot read keeps its `object · id` pair.
  - Opening another record while one is pinned asks once whether to ask about that one instead; a decline is remembered for the conversation.
  - The focus belongs to the conversation: it never changes which conversation the drawer shows, and it is restored when that conversation is shown again in the same tab.
  - `setChatFocus({ object, id })` (exported from `@object-ui/app-shell`) is the setter every entry point pins through.
  
  Where the agent does not declare the flag — every server today — nothing changes: no pin, no chip, no `focus` key in the request, and the page chip stays where it was. `AgentCapabilities` in `@object-ui/plugin-chatbot` gains `focus`, read from the catalog; unlike the build-era capabilities it has no name-based fallback for older servers. New locale keys `console.ai.focus.pin`, `.pinned`, `.remove`, `.switchPrompt`, `.switchAccept` and `.switchDecline`, in every pack.
- 5f34d65: fix(plugin-chatbot): the agent list, the model picker, the pending-approvals inbox and in-chat approvals send through the host's authenticated fetch, so a session held by its sign-in token alone sees its agents and can approve
  
  Clause-②: no
  Metadata-protocol: none
  
  `useAgents`, `useAiModels`, `usePendingActions` and `useHitlInChat` asked the AI service with the session cookie only. A session held by its sign-in (bearer) token alone on the console's own origin (for example, a session cookie the browser blocked as third-party) was refused there: no agents, no models, an empty approvals inbox, and an in-chat approval that failed. They now send through the host's authenticated fetch, the `apiFetch` a host hands `SchemaRendererProvider` (the console's sends the stored token), as the renderers' own reads already do. The session cookie is still sent, a cookie session behaves exactly as before, and in the console a refused request now reaches its session-ended check. A host that mounts no provider keeps the plain `fetch`, as before. Where a host points these requests at another origin (an AI service or server URL configured off the page's origin), the host's fetch still sends them without the token; that layout is not fixed here. The hooks' options are unchanged in shape; in the console, a stored token now takes precedence over an `Authorization` passed in `headers`, and the host's tenant and language headers ride these requests too.
- 276174a: feat(chatbot): when an answer carries a verified record-citations part, the console draws it as chips, and a chip opens the record at the cited section
  
  Clause-②: yes (a new reserved URL parameter `section`)
  Metadata-protocol: none
  
  When an assistant answer carries a `data-record-citations` part (ADR-0160 D9), the console draws it: the part, read through `@objectstack/spec/ai`'s `RecordCitationsSchema`, becomes one chip per citation beside the "How this was computed" block, each showing the quoted passage (`extractRecordCitations` in `@object-ui/plugin-chatbot`, `RecordCitations`). The chips draw the part as it arrives and verify nothing again on display. A part the schema refuses draws nothing. Nothing in this release emits the part yet, and a conversation reloaded from history does not redraw it yet: the chips appear on a live answer whose stream carries the part.
  
  A chip calls the chat's `onOpenRecord` with the citation's `object` and `id` (the context pack's root record, also when the passage came from a related-list row) and its `anchor`; `onOpenRecord`'s argument gains an optional `anchor`. The console's assistant (the `/ai` page and the dock) opens `/apps/APP/OBJECT/record/ID?section=ANCHOR`.
  
  `section` is a new reserved console URL parameter (`RECORD_SECTION_PARAM`, listed in `RESERVED_URL_PARAMS`). The record page reads it: the spec's `headingsOf` runs on each long-text field of the record (`markdown`, `html`, `richtext`, `textarea`), the first field whose outline issues the anchor is the body, and its heading is scrolled to and marked; opening another section moves the mark, and the same chip clicked again opens the section again. A `textarea` body, a heading the field does not draw, or a body that draws a different number of headings of that title than its outline lists, opens at the field; an anchor no heading issues any more opens the record at its top. A record detail row now carries `data-detail-field` with the field's name, which is how the page finds the field.
  
  The record-link grammar in answers is unchanged: a fragment or a query string is still refused.
- ebe35f4: fix(chatbot): an answer's record-citation chips are drawn again after a reload or when a conversation is reopened, and a navigation on the cited record no longer scrolls back to the cited heading
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The history rebuild of the `/ai` page, the console's browser-side message cache and the `useObjectChat` store rebuild kept only an answer's charts, so a persisted `data-record-citations` part was not drawn again after a reload. All three now keep the data parts named by one allow-list, `STORED_ANSWER_DATA_PARTS` (charts and record citations), written by `storedAnswerParts` and read back by `storedAnswerData`. `@object-ui/plugin-chatbot` exports five new names: `storedAnswerParts`, `STORED_ANSWER_DATA_PARTS` and the types `StoredAnswerData` and `StoredAnswerPart` from the package root and from `@object-ui/plugin-chatbot/core`, and `storedAnswerData` from the package root. The citations list comes back as it was persisted: it is read through the same `RecordCitationsSchema` parse as a live part, so a list the schema refuses still draws nothing, and nothing is verified again.
  
  A record opened from a chip (`?section=ANCHOR`) scrolls to the cited heading once per click. A navigation that drops the history state, such as the command palette or a record form opened over the page and closed with Back, no longer counts as a new click, so the page stays where the reader scrolled it.
- c573d28: fix(i18n): sentences that name Studio read 应用搭建 in Chinese and App Studio in the other languages
  
  Clause-②: no
  Metadata-protocol: none
  
  The brand, the app name and the doors into Studio already read 应用搭建 / App Studio; the sentences that mention it still said "Studio", so a Chinese interface mixed the two names. Every such sentence now names the builder by its display name: 应用搭建 in the Chinese packs (繁體 應用搭建, regenerated), App Studio in every other pack, with each sentence's wording otherwise unchanged. That covers 24 keys of the UI packs (for example `common.editInStudio`, `console.studio.accessRequired`, `empty.openInStudio`, the "unpublished changes in Studio" notices and the `capability.label.studio_access` capability label) and 20 keys of the `studio` namespace (for example `engine.studio.menu.label`, `engine.studio.backToAppTitle` and `engine.studio.refusal.draftUnreadable`). The inline `defaultValue` fallbacks paired with those `en` values follow. Display text only: the `/studio` address, the `studio.access` capability name, package names and identifiers are unchanged.
- 6e8f663: feat(chatbot)!: the build chat's frontend is retired — the plan, change, build-result and handoff cards, their detectors and the props that fed them are removed
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-export-retired @object-ui/plugin-chatbot#detectDraftResult, @object-ui/plugin-chatbot#detectProposedPlan, @object-ui/plugin-chatbot#detectProposedChanges, @object-ui/plugin-chatbot#detectBuilderHandoff, @object-ui/plugin-chatbot#detectBuiltAppPackage, @object-ui/plugin-chatbot#detectAuthoringVerdict, @object-ui/plugin-chatbot#detectReplayOutcome, @object-ui/plugin-chatbot#buildProgressFromDraftReview, @object-ui/plugin-chatbot#DraftReview, @object-ui/plugin-chatbot#ProposedPlan, @object-ui/plugin-chatbot#ProposedChanges, @object-ui/plugin-chatbot#BuilderHandoff, @object-ui/plugin-chatbot#ReplayOutcome, @object-ui/plugin-chatbot#PublishOutcome, @object-ui/plugin-chatbot/core#PublishOutcome, @object-ui/plugin-chatbot#FloatingChatbotProps.autoPublishDrafts, @object-ui/plugin-chatbot#FloatingChatbotProps.builderHandoffOpenLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.builderHandoffSupersededTitle, @object-ui/plugin-chatbot#FloatingChatbotProps.builderHandoffTitleLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesAppliedLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesApplyingLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesConfirmedLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesConfirmHintLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesConfirmLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesConfirmMessage, @object-ui/plugin-chatbot#FloatingChatbotProps.changesDraftedLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesFailedLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changesTitleLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.changeVerbLabels, @object-ui/plugin-chatbot#FloatingChatbotProps.designBuiltAppLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.fetchPendingDraftCount, @object-ui/plugin-chatbot#FloatingChatbotProps.getArtifactAction, @object-ui/plugin-chatbot#FloatingChatbotProps.nextStepsLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.onBuildMaterialized, @object-ui/plugin-chatbot#FloatingChatbotProps.onBuildResult, @object-ui/plugin-chatbot#FloatingChatbotProps.onDesignBuiltApp, @object-ui/plugin-chatbot#FloatingChatbotProps.onDiscardDrafts, @object-ui/plugin-chatbot#FloatingChatbotProps.onDraftArtifacts, @object-ui/plugin-chatbot#FloatingChatbotProps.onOpenBuilder, @object-ui/plugin-chatbot#FloatingChatbotProps.onOpenBuiltApp, @object-ui/plugin-chatbot#FloatingChatbotProps.onPlanApprovalPendingChange, @object-ui/plugin-chatbot#FloatingChatbotProps.onPreviewDraft, @object-ui/plugin-chatbot#FloatingChatbotProps.onPreviewDraftApp, @object-ui/plugin-chatbot#FloatingChatbotProps.onPublishDrafts, @object-ui/plugin-chatbot#FloatingChatbotProps.onReviewDraft, @object-ui/plugin-chatbot#FloatingChatbotProps.onReviewDrafts, @object-ui/plugin-chatbot#FloatingChatbotProps.openBuiltAppLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planAdjustLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planAnswerMessage, @object-ui/plugin-chatbot#FloatingChatbotProps.planApproveDefaultsMessage, @object-ui/plugin-chatbot#FloatingChatbotProps.planApproveHintLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planApproveLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planApproveMessage, @object-ui/plugin-chatbot#FloatingChatbotProps.planAssumptionsLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planBuildingLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planBuildNewAppMessage, @object-ui/plugin-chatbot#FloatingChatbotProps.planBuiltLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planDeferredLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planExtendExistingMessage, @object-ui/plugin-chatbot#FloatingChatbotProps.planExtendLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planQuestionsLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planReadyLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.planTitleLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.previewDraftLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.publishDraftsLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.publishedLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.publishFromShellBar, @object-ui/plugin-chatbot#FloatingChatbotProps.resolveAppLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.resolveFieldLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.resolveFieldTypeLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.resolveObjectLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.subscribeMetadataRefresh, @object-ui/plugin-chatbot#FloatingChatbotProps.toolReviewLabel, @object-ui/plugin-chatbot#FloatingChatbotProps.verifiedLabel, @object-ui/plugin-chatbot#ChatbotEnhancedToolInvocation.builderHandoff, @object-ui/plugin-chatbot#ChatbotEnhancedToolInvocation.draftReview, @object-ui/plugin-chatbot#ChatbotEnhancedToolInvocation.proposedChanges, @object-ui/plugin-chatbot#ChatbotEnhancedToolInvocation.proposedPlan, @object-ui/plugin-chatbot#ChatbotEnhancedToolInvocation.replayOutcome, @object-ui/plugin-chatbot#ChatbotEnhancedMessage.blueprintProgress, @object-ui/plugin-chatbot#ChatbotEnhancedMessage.buildProgress, @object-ui/plugin-chatbot#ChatbotLabels.designingPlanHints, @object-ui/plugin-chatbot#ChatbotLabels.designingPlanLabel) the retired operands are functions, types, component props and chat-message fields of the published chat package entries; no packages/spec schema, no registered node type, no ADR-0087 conversion surface and no stored shape names them, so there is nothing for `objectstack migrate meta` to rewrite, and a host still using one is told by its own compiler -->
  
  **BREAKING** for a host that imports any export or passes any prop listed below. The console's chat (the dock and the full page `/ai/ask`) and Studio keep working; what goes is the code that drew the build conversation: the "Proposed plan" card, the change card, the build-result checklist and publish line, the builder handoff, the Build Doctor drawer, the pending-drafts bar, the spreadsheet import bar and Studio's copilot panel. An old `/ai/build/…` address still lands on the ask chat.
  
  `publishHealthFromResponse` and `PublishHealth` stay at both entry points of `@object-ui/plugin-chatbot`; the preview's Publish all still reads them.
  
  In `@object-ui/app-shell`, `ConversationsSidebar` no longer takes `includeAskConversations`: the sidebar lists the active agent's conversations. Delete the prop where a host passes it.
  
  `@object-ui/core`, `@object-ui/plugin-grid` and `@object-ui/plugin-form` carry comment and test edits only, which drop references to the deleted build-chat code. They change no behaviour.
  
  ## What leaves, and what to write instead
  
  Every name below leaves `@object-ui/plugin-chatbot`; `PublishOutcome` also leaves `@object-ui/plugin-chatbot/core`. `ChatbotEnhancedProps` loses the same 59 props as `FloatingChatbotProps`, and the seam types `SeamToolInvocation` and `SeamChatMessage`, with `ObjectChatMessage` built on them, lose the same fields as `ChatbotEnhancedToolInvocation` and `ChatbotEnhancedMessage`; the fix for those is the same deletion.
  
  | FROM | TO |
  |:--|:--|
  | `detectDraftResult`, `detectProposedPlan`, `detectProposedChanges`, `detectBuilderHandoff`, `detectBuiltAppPackage`, `detectAuthoringVerdict`, `detectReplayOutcome` | delete the import; a tool result is read as plain output, and a pending approval still through `detectPendingApproval` |
  | `buildProgressFromDraftReview` | delete the call; nothing draws a build panel any more |
  | `DraftReview`, `ProposedPlan`, `ProposedChanges`, `BuilderHandoff`, `ReplayOutcome`, `PublishOutcome` | delete the type import |
  | `FloatingChatbotProps.onBuildMaterialized`, `FloatingChatbotProps.onBuildResult`, `FloatingChatbotProps.onDesignBuiltApp`, `FloatingChatbotProps.onDiscardDrafts`, `FloatingChatbotProps.onDraftArtifacts`, `FloatingChatbotProps.onOpenBuilder`, `FloatingChatbotProps.onOpenBuiltApp`, `FloatingChatbotProps.onPlanApprovalPendingChange`, `FloatingChatbotProps.onPreviewDraft`, `FloatingChatbotProps.onPreviewDraftApp`, `FloatingChatbotProps.onPublishDrafts`, `FloatingChatbotProps.onReviewDraft`, `FloatingChatbotProps.onReviewDrafts` | delete the handler; the chat raises no build event any more |
  | `FloatingChatbotProps.builderHandoffOpenLabel`, `FloatingChatbotProps.builderHandoffSupersededTitle`, `FloatingChatbotProps.builderHandoffTitleLabel`, `FloatingChatbotProps.changesAppliedLabel`, `FloatingChatbotProps.changesApplyingLabel`, `FloatingChatbotProps.changesConfirmedLabel`, `FloatingChatbotProps.changesConfirmHintLabel`, `FloatingChatbotProps.changesConfirmLabel`, `FloatingChatbotProps.changesConfirmMessage`, `FloatingChatbotProps.changesDraftedLabel`, `FloatingChatbotProps.changesFailedLabel`, `FloatingChatbotProps.changesTitleLabel`, `FloatingChatbotProps.changeVerbLabels`, `FloatingChatbotProps.designBuiltAppLabel`, `FloatingChatbotProps.nextStepsLabel`, `FloatingChatbotProps.openBuiltAppLabel`, `FloatingChatbotProps.planAdjustLabel`, `FloatingChatbotProps.planAnswerMessage`, `FloatingChatbotProps.planApproveDefaultsMessage`, `FloatingChatbotProps.planApproveHintLabel`, `FloatingChatbotProps.planApproveLabel`, `FloatingChatbotProps.planApproveMessage`, `FloatingChatbotProps.planAssumptionsLabel`, `FloatingChatbotProps.planBuildingLabel`, `FloatingChatbotProps.planBuildNewAppMessage`, `FloatingChatbotProps.planBuiltLabel`, `FloatingChatbotProps.planDeferredLabel`, `FloatingChatbotProps.planExtendExistingMessage`, `FloatingChatbotProps.planExtendLabel`, `FloatingChatbotProps.planQuestionsLabel`, `FloatingChatbotProps.planReadyLabel`, `FloatingChatbotProps.planTitleLabel`, `FloatingChatbotProps.previewDraftLabel`, `FloatingChatbotProps.publishDraftsLabel`, `FloatingChatbotProps.publishedLabel`, `FloatingChatbotProps.resolveAppLabel`, `FloatingChatbotProps.resolveFieldLabel`, `FloatingChatbotProps.resolveFieldTypeLabel`, `FloatingChatbotProps.resolveObjectLabel`, `FloatingChatbotProps.toolReviewLabel`, `FloatingChatbotProps.verifiedLabel` | delete the label or message; the card that read it is gone |
  | `FloatingChatbotProps.autoPublishDrafts`, `FloatingChatbotProps.fetchPendingDraftCount`, `FloatingChatbotProps.getArtifactAction`, `FloatingChatbotProps.publishFromShellBar`, `FloatingChatbotProps.subscribeMetadataRefresh` | delete the prop; the build panel that read it is gone |
  | `ChatbotEnhancedToolInvocation.builderHandoff`, `ChatbotEnhancedToolInvocation.draftReview`, `ChatbotEnhancedToolInvocation.proposedChanges`, `ChatbotEnhancedToolInvocation.proposedPlan`, `ChatbotEnhancedToolInvocation.replayOutcome` | stop reading or setting the field; the mapper no longer lifts it out of a tool result |
  | `ChatbotEnhancedMessage.blueprintProgress`, `ChatbotEnhancedMessage.buildProgress` | stop reading or setting the field; no message carries build progress any more |
  | `ChatbotLabels.designingPlanHints`, `ChatbotLabels.designingPlanLabel` | delete the label; the plan-design wait is gone |
  
  The one-line fix: delete every import, prop and field named above. Keeping one fails `tsc` after the upgrade, because none of them is declared any more.
- 754e216: refactor(plugin-chatbot): move ChatbotEnhanced's types, subcomponents and helpers into `src/chat/`
  
  Clause-②: no
  Metadata-protocol: none
  
  A move-only split of `ChatbotEnhanced.tsx` with no behaviour change. Its types, the model picker, the liveness and thinking indicators, the tool summaries, the answer layout, the record-write card helpers and the composer notices now live in seven modules under `src/chat/`. `ChatbotEnhanced.tsx` keeps the component and re-exports by name every symbol it exported before, so every import path still works. The package entry points (`index.tsx`, `core.ts`) are unchanged, and so is the published API.
- 57ab087: refactor(plugin-chatbot): move `ChatbotEnhanced`'s tool-card renderer into `src/chat/toolDetail.tsx`
  
  Clause-②: no
  Metadata-protocol: none
  
  A move-only split of `ChatbotEnhanced.tsx` with no behaviour change. The detailed tool card (`renderToolDetail`: the collapsible tool header and payload, the decision line, and the sample-data cleanup, package removal, record write and record hand-off cards) is now a module-level function in `src/chat/toolDetail.tsx` that the component calls with one context object. The rendered element tree is unchanged, and so are the package entry points (`index.tsx`, `core.ts`) and the published API.
- bbe4258: Clause-②: no
  Metadata-protocol: none
  
  A model picked in the chat composer now stays picked after you send. The composer cleared its message box by resetting the whole form, and the model picker in that form answered the reset by switching back to the default model, so the next question silently ran on the default. Sending now clears only the message box.
- 531e55b: feat(app-shell): the `ai:chat` menu entry is hidden from a member who cannot get an agent, and the app's home falls to the next entry
  
  Clause-②: no
  Metadata-protocol: none
  
  An app's AI inquiry entry (`type: 'component'`, `componentRef: 'ai:chat'`) is now shown only to a member the access-filtered agent catalog (`GET /api/v1/ai/agents`) serves at least one agent. On a deployment with no AI, or for a member with no AI seat, the entry is left out of the sidebar, the phone's app menu, the command palette and the `nav:menu` block. If it was the app's home, the home is the next entry the member is shown.
  
  - **A declared `landing`** still comes first. A landing entry whose `item` is the `ai:chat` entry is passed over for such a member, like any entry the member is not shown: the next declared entry that holds lands, and with none the first entry shown lands.
  - **While the catalog is loading** the entry is not drawn, and the app root waits on its loading skeleton instead of opening the page or the next entry. It lands once the catalog answers, so the home never opens one page and then jumps to another.
  - **A direct link to the page** is not redirected. The page draws its "AI assistant unavailable" state.
  - The catalog is read only while an app in the list carries an `ai:chat` entry. Apps without one read nothing new.
  - `useAiSurfaceEnabled` takes an optional `{ enabled }` and no longer reports loading for ever when the catalog is empty and is answered from the session cache. Before, a member with no seat who opened the `ai:chat` page after the console had read the catalog saw a blank loading page and never the unavailable state.
  - `@object-ui/plugin-chatbot`: `useAgents` returns `settled`, true once a catalog read for the current `apiBase` has answered or failed. The fields it already returned are unchanged.
  
  Nothing to migrate.
- cd10d6a: feat(console): a new chat conversation is about the record on the page until its first send, shown as a chip at the start of the composer's line; the pin and the offer to switch records are gone
  
  Clause-②: yes (widening) — `@object-ui/plugin-chatbot` `ChatbotEnhanced` gains the optional `promptInputHeaderSlot`; `@object-ui/app-shell` `UseChatConversationReturn` gains `conversationMetadata` and `createdConversationId`
  Metadata-protocol: none
  Removed locale keys (`@object-ui/i18n`, every pack): `console.ai.focus.pin`, `console.ai.focus.switchPrompt`, `console.ai.focus.switchAccept`, `console.ai.focus.switchDecline` — shipped only in 19 prereleases.
  
  Framework ADR-0160 D6, seventh amendment ("The focus of a conversation"). Where the agent the chat runs declares `capabilities.focus: true`:
  
  - **A conversation that has sent nothing is about the record on the page** (a record page, or a record open in a list's drawer). It follows the page with no prompt: another record is that record, and a list or a dashboard is no record, so the composer shows the page chip ("Viewing: X") there.
  - **The chip sits inside the composer's frame, at the start of the line** (the right in Arabic): the object's icon, the record's name, and ×. × shows while the composer has focus or the pointer is over the chip, always on a touch screen, and has a 24px hit area. A record whose name cannot be read shows `object · id`.
  - **× removes the focus and nothing adds it again** in that conversation, before or after the first send; the composer falls back to the page chip.
  - **The first send fixes the focus**: that turn and every later one send it as `context.focus`, and navigation no longer changes it. A conversation sent without one never takes one. Only the conversation that send creates takes it: a thread a send made during the resolve joins, and a history row opened while the create is under way, keep their own.
  - **A conversation opened again restores its own focus**: from this tab, or, in another tab or from history, from the `metadata.focus` its server row stores. The request body stays the authority.
  - **Removed**: the pin on the page chip and the 「改为问《X》？」 offer to ask about another record, with their four locale keys (listed above). `console.ai.focus.pinned` now names the chip for assistive technology, and `.remove` labels ×.
  
  Where the agent does not declare the flag, nothing changes: no chip, no `focus` key, and the page chip stays where it was.
  
  `@object-ui/plugin-chatbot`: `ChatbotEnhanced` gains `promptInputHeaderSlot`, a row drawn inside the input's frame at the start of the line, in place of the `surfaceContextLabel` chip when given. `@object-ui/app-shell`: `useChatConversation` returns `conversationMetadata`, the `metadata` of the row it holds, and `createdConversationId`, the id of the row its own create minted last. `@objectstack/spec`: the `ToolExecutionContext.focus` docblock and the `capabilities.focus` description no longer speak of a pin; no key, type or gate changes.
- 3df181b: feat(app-shell): one empty-conversation layout for the AI home, the full-window drawer and the narrow drawer
  
  Clause-②: yes (widening) — `@object-ui/plugin-chatbot` `ChatbotEnhancedProps` gains the optional `renderEmptyState`; `@object-ui/i18n` gains `console.ai.suggestionsLabel` and `console.ai.suggestions.page.*` (eight keys) in every locale
  Metadata-protocol: none
  
  A conversation with no message now shows the same layout in all three places: a greeting, a line on what to ask, suggested questions and the recent conversations with their titles.
  
  - **The AI home page** (an app's `ai:chat` entry) keeps its large question box, its suggestions that send and its recent conversations that open on the page. Its heading is the entry's declared `title`; with none it now greets the user by the time of day and name, as Home does, where it read "Ask your data".
  - **The console's assistant drawer** draws the layout before the first message: large when the drawer fills the window, compact in the side rail and the phone sheet. The composer stays where it is, under the conversation. The `ask` assistant's suggestions follow the page in view: on a record, "Summarize this record" and "What is related to this record?" put their text in the composer for the user to finish; on a list, a dashboard or a report, the page's two questions send at once. Elsewhere, and for other assistants, the starter questions are the ones they had. The recent conversations list the drawer assistant's last three (five in the full window), not the AI home's own, and open in the drawer.
  - **`@object-ui/plugin-chatbot`.** `ChatbotEnhanced` takes `renderEmptyState`: a host's empty conversation drawn in place of the built-in one, given `send` (sends a text) and `fill` (puts it in the composer, focused, sending nothing).
  
  Nothing to migrate.
- d1139f9: feat(plugin-chatbot): `QuestionCard`, the card an AI's clarifying question is answered on
  
  Clause-②: yes (widening) — widened: `@object-ui/plugin-chatbot` exports the component `QuestionCard` and the types `QuestionCardProps`, `QuestionCardQuestion` and `QuestionCardOption`; every `@object-ui/i18n` locale pack gains the ten `chatbot.questionCard.*` strings.
  Metadata-protocol: none
  
  A pure component: the host passes the questions it parsed and receives `onAnswer(text)` or `onSkip()`. Nothing renders it yet; wiring it into the chat in the composer's place is a separate change.
  
  - One question: a click on an option answers at once. Two questions: an option on the first moves to the second, and the second waits on Send with a one-line summary; Back keeps both choices.
  - A last "Type something else…" row takes a one-line answer; typing in it clears the picked option, and Enter moves on or sends.
  - The answer is the option label or the typed text for one question, and one `header: answer` line per question for two (the question text stands in for a missing header).
  - Options show their description as a grey second line and a "Recommended" tag. Keys work only while focus is inside the card: 1–4 pick, ↑/↓ move, Ctrl/⌘+Enter moves on or sends. The options are a radiogroup labelled with the progress and the question, and `announce` puts "A question is waiting for your answer" into a polite live region.
  - The card is right-to-left in Arabic, scrolls inside itself above a fixed button row, and keeps its choices when the host re-renders it after a failed send.
- 8b47659: feat(plugin-chatbot): the question card takes the composer's place when the AI ends its turn on a question
  
  Clause-②: yes (widening) — widened: `ChatbotEnhancedProps` gains the optional `conversationId`; `@object-ui/plugin-chatbot` (and its `/core` entry) exports `QUESTION_SKIP_STORAGE_PREFIX`; `QuestionCardQuestion` and `QuestionCardOption` keep their names and shape and are now the envelope types of `@objectstack/spec/ai` (`AskQuestionParsed`, `AskQuestionOptionParsed`), with `options` still read-only.
  Metadata-protocol: none
  
  `ChatbotEnhanced` now draws the question card itself. When a turn ends on a question tool's result that `parseAskQuestionEnvelope` reads, and the envelope's `reply` is the turn's last text, the card replaces the composer:
  
  - It shows only once the stream has ended, and never while a typed message is queued (that message is sent, and sending something else skips the question), while a write approval waits in the same turn, after a skip, or on a `readOnly` transcript. Both shapes of a tool-ended turn count: one streamed message, or the two messages a reloaded conversation holds.
  - The composer stays mounted, hidden and `inert`, so a draft and its attachments come back after Skip or an answer, and focus that was in it returns to it.
  - One click answers: the option label goes out through `onSendMessage` as the next user message. If the send fails and the message is rolled back, the card returns with its choice still made.
  - Skip is remembered on this device, per conversation, under `objectstack:ai-chat-question-skip:` plus the conversation id. The console passes its conversation id, and signing out clears these keys with the rest of the chat cache.
  - The conversation draws the question from its envelope instead of its plain-text reply: while pending, the question alone; once answered or skipped, a collapsed "AI asks: …" that expands to its options. Copy still copies the full reply, and a pending question shows no Regenerate.
- 03f39cc: feat(plugin-chatbot): an ask answer that saved drafts shows a draft review card, with Studio review links
  
  Clause-②: yes (widening) — widened: `@object-ui/plugin-chatbot` exports `DraftReviewCard`, `DraftReviewCardProps` and `extractDraftReview`; `ChatbotEnhancedProps` gains the optional `onOpenReviewLink` and `reviewLinkHref`; `ChatbotEnhancedMessage` gains the optional `draftReview`.
  Metadata-protocol: none
  
  When an assistant answer carries a `data-draft-review` part (`DraftReviewListSchema` in `@objectstack/spec/ai`), `ChatbotEnhanced` draws a card under it that lists the drafts the turn saved:
  
  - One row per draft: its label or name, its type, a verdict badge ("Will publish", "N problems", or "Verdict withheld" when no verdict was read) and a Review link to the draft's review in Studio. A verdict read by the save rather than at the turn's end says "checked when saved".
  - The rows are grouped by package; each package has one "Review and publish" link to its Changes drawer in Studio. More drafts than the part lists show as "+N more".
  - Nothing is published or discarded from the chat: the card has no such control, and a person publishes in Studio.
  - A part the schema refuses draws no card; an answer without the part renders as before.
  - The card is drawn on a live answer only. The part is not kept with the message, so a conversation reloaded from history shows no card.
  
  In the console (`@object-ui/app-shell`), `ChatPane` opens the links inside the app, so the conversation stays as it was, and gives them an href with the console's base path for a new tab. `@object-ui/i18n` carries the card's strings (`chatbot.draftReview.*`) in every locale pack.
- c6a1328: fix(plugin-chatbot): a chat approval card restored after its pending action lapsed reads "Expired" at once, not after a press
  
  Clause-②: no
  Metadata-protocol: none
  
  A card restored from a saved conversation says `approval-requested` whatever became of its pending action since. `useHitlInChat` now reads each awaiting card's row once, through the item read `GET /api/v1/ai/pending-actions/:id` (the one `@objectstack/client`'s `pendingActions.get` uses; the AI Approvals inbox reads the list): a lapsed row (`status: 'rejected'`, `rejection_reason: 'lapsed'`, no `decided_by`) settles the card on "Expired" with no buttons, and a row a person rejected settles it on that rejection. A row still pending or settled any other way, or a read that gets no answer, leaves the buttons as before; a decision made on the card meanwhile is never overwritten. A host whose tests script `fetch` in call order sees one extra `GET` per awaiting card.
- e4a02be: feat(console): the chat reads the in-app `pending_confirmation` answer beside the stored `pending_approval` one
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The in-app assistant's pending answer is moving from `{ status: 'pending_approval', pendingActionId }` to `{ status: 'pending_confirmation', pendingId }` (`ActionConfirmationPending` in `@objectstack/spec/contracts`). The console now draws the approval card for either answer: `detectPendingApproval` is the one recogniser for both, and each status pairs with its own id key only, so `pending_confirmation` with `pendingActionId` (or `pending_approval` with `pendingId`) is not read as a pending answer. A conversation stored with the old answer still shows its approval card, and Approve and Reject still reach its item. The id still arrives on the tool invocation as `pendingActionId`.
  
  The chat's local message cache keeps the shape it writes for a pending approval; a live `pending_confirmation` answer goes through it and back to an approval card unchanged.
  
  What widens: the public `detectPendingApproval` export of `@object-ui/plugin-chatbot` (and `@object-ui/plugin-chatbot/core`) now also recognises `{ status: 'pending_confirmation', pendingId }`, an input it refused before; its signature and return type are unchanged. Nothing changes on the server, in the routes or in the spec, and no export is added or removed.
- a3c71d7: fix(plugin-chatbot): a restored chat approval card whose action was approved, executed, failed or held elsewhere shows that outcome instead of Approve and Reject
  
  Clause-②: no
  Metadata-protocol: none
  
  A chat approval card restored from a saved conversation now reads every settled row the way the card reads the same outcome after its own press, with no buttons: an `executed` row reads "Approved — action executed.", a `held` row reads "Waiting for approval", a `failed` row reads the row's `error` (or "Action approved but execution failed."), and an `approved` row with no outcome recorded yet reads "Approving…", never as a write that happened. A lapsed row still reads "Expired" and a row a person rejected still reads as that rejection; a row still `pending`, or a read that gets no answer, keeps the buttons; a decision made on the card meanwhile is never overwritten.
  
  The row reads are bounded per conversation: `useHitlInChat` reads the first awaiting card's row by id (`GET …/pending-actions/:id`), then the other cards' rows through one list read filtered to that row's `conversation_id` (`GET …/pending-actions?conversationId=…`, the filter the AI Approvals inbox sends). A card the list does not answer falls back to its own item read. A host whose tests script `fetch` in call order sees, for a conversation with two or more awaiting cards, the item read of the first card followed by one list read.
- d1a06a3: fix(plugin-chatbot): the steps of one AI answer read as one answer, with one "How this was computed" block
  
  Clause-②: no
  Metadata-protocol: none
  
  The conversation store keeps each step of an agent answer as its own assistant message, so a reloaded answer that called several tools showed several prose-less messages in a row: each only a step line, some with their own "How this was computed" block. Each was spaced like a separate reply. Adjacent assistant messages with no body (no prose, chart, question, record citations or draft review) are now drawn as one group: their step lines sit at the spacing used inside a message, and the group shows one "How this was computed" block holding every step's sources in call order. A user message or an assistant message with prose ends the group, so the gap between separate turns is unchanged, and a single prose-less message renders as before.
  
  Nothing to migrate.
- 0d68ce2: feat(chat): a Continue control under an answer whose stopped turn the server can carry on
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  An ask turn that stops on a limit answers with what it read so far. When the server can carry that turn on, the chat now offers Continue under the answer; pressing it streams the rest of the answer into the same turn, with no new user message.
  
  - `@objectstack/spec`: `TurnEndSchema` and `TURN_END_PART_TYPE` (`data-turn-end`) in `/ai` — `{ reason, wrapUp, resumable, resumesLeft, turnId }`, closed. The chat request (`AiChatRequestSchema`) gains an optional `resume: { turnId }`, closed (a resume names its turn itself, so the request's top-level `turnId` is not read on it, and the resume stream's `start` carries the request's `messageId` or none), and a stored conversation message (`AiConversationMessageSchema`) an optional, nullable `turnEnd`. All three are additions; nothing an existing producer or caller sends changes meaning.
  - `@object-ui/plugin-chatbot`: the message mapper reads the `data-turn-end` part through `TurnEndSchema` onto `ChatbotEnhancedMessage.turnEnd` (a part the schema refuses is no turn end; the newest part wins). `ChatbotEnhanced` takes `onResumeTurn(turnId)` and draws Continue under the conversation's last answer when its turn end is resumable with resumes left, nothing streams and the view is interactive. `useObjectChat` returns `resumeTurn(turnId)` in API mode, which sends `resume: { turnId }` with the conversation as it stands and no top-level `turnId`. The turn end is a kept data part (`STORED_ANSWER_DATA_PARTS.turnEnd`), so it survives the store rebuild.
  - `@object-ui/app-shell`: the console's ask chat passes `resumeTurn` through, and a reload keeps Continue — from server history (the message's stored `turnEnd`) and from the message cache.
  - `@object-ui/i18n`: the `chatbot.continueTurn.*` strings, in every locale.
  
  The server half — accepting `resume`, rebuilding the turn and sending `data-turn-end` — is the AI service's; until it sends the part, nothing is drawn.
- 84d209d: feat(console): the chat's draft review card publishes a draft, pinned to the version the turn saved
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Widened: `DraftReviewItemSchema` (`@objectstack/spec/ai`, the row of the `data-draft-review` stream part) gains the optional `version`, the draft's version token as the turn's last save of it wrote it (the save receipt's `version`). `DraftReviewCardProps` and `ChatbotEnhancedProps` gain the optional `onPublishDraft`, and `@object-ui/plugin-chatbot` exports the type `DraftReviewPublishResult`; the card's Publish strings are added to every shipped locale pack.
  
  The contract that nothing is published from the chat changes. The review card under an ask turn's answer now carries a Publish button per draft: one click publishes that one draft as the signed-in person, through the item's own publish (`POST /meta/:type/:name/publish?package=`), with the row's `version` sent as the body's `draftVersion`. A draft changed after the turn saved it is refused `409 METADATA_CONFLICT`, nothing is published, and the row says the draft changed since the turn. Any other refusal (a member who may not publish gets `PERMISSION_DENIED`) is shown on the row with the platform's code and sentence. Publish is offered only on a row that carries a `version` and whose verdict is `publishable`; a refused, withheld or unversioned row shows it disabled with the reason and is published in Studio through the review links, as before. The agent is given no publish: the click is always the person's. Nothing is discarded from the chat.
  
  `verdictWithheld`'s description now also covers a draft the door left unjudged under a bound such as `MAX_RECORDS_EXCEEDED`, not only a verdict the person may not read; its shape is unchanged.
  
  A host that fills the `data-draft-review` part must state each row's `version` for the button to be enabled; a part without it draws the card as before, with Publish disabled.
  
  Why the protocol line reads added: `DraftReviewItem` is on the authorable surface the ratchet records (`packages/spec/authorable-surface/ai.json`), and `version` is a key that enters it. Nothing a released version accepts is refused now.
- ee43199: fix(plugin-chatbot): a refused AI approve or reject says why, not "HTTP 403"
  
  Clause-②: no
  Metadata-protocol: none
  
  The approve and reject doors answer a refusal with the error envelope `{ success: false, error: { code, message, details: { reason } } }`. The chat's inline confirmation card read `error` only when it was a bare string, so every refusal drew `Approval failed: HTTP <status>`, a rejection included.
  
  - `details.reason: 'pending_action_session_required'` (the request was not admitted by the person's own signed-in session) now draws a localized sentence, new key `aiApprovals.sessionRequired`, in the chat card and in the AI Approvals inbox alike.
  - Any other refusal draws the server's own `error.message`; a bare-string `error` is still shown as it was.
  - With no usable body the fallback names the button pressed: a failed rejection reads `Rejection failed: HTTP <status>`, never `Approval failed`.
  - `ToolDecisionState`'s `error` arm gains an optional `reason`, the server's `details.reason`, for a host that draws its own card.
  - The `headers` option docs of `useHitlInChat` and `usePendingActions` no longer offer `Authorization` as an example: the decision doors refuse an API key or service token there, whoever it resolves to.
- 06d5dff: feat(chatbot): a mermaid block in a chat answer is drawn as a diagram the reader can enlarge, reorient and download
  
  Clause-②: no
  Metadata-protocol: none
  
  A fenced `mermaid` block in an assistant answer used to show as a code box of arrow syntax. It is now drawn by `AnswerDiagram`, registered for the `mermaid` language through streamdown's `plugins.renderers` in `CHAT_MARKDOWN_PLUGINS`:
  
  - A flowchart reads left to right when the answer column is at least 560px wide and top to bottom when it is narrower, whatever direction the model wrote; a control beside the diagram switches it by hand.
  - The inline view is capped at `min(180px, 25vh)` and fades out when cropped; a click, Enter or Space opens the full diagram in a dialog. The wheel and a drag still scroll the conversation.
  - Download saves a PNG in the light theme on white at 2x, named after the diagram's `accTitle` when it has one.
  - Mermaid loads on the first diagram and renders with `securityLevel: "strict"`. A source it cannot parse shows its text under a short notice; an incomplete block while the answer streams shows a placeholder.
  - An answer that carries a diagram takes the full column width.
  
  `@object-ui/plugin-chatbot` now depends on `mermaid` directly. Its strings are the new `chatbot.answer.diagram*` keys, added to every shipped locale pack.
- 1d82054: fix(plugin-chatbot): a long link in an assistant answer wraps in place instead of dropping below its list bullet
  
  Clause-②: no
  Metadata-protocol: none
  
  With link safety on, streamdown draws every link in an answer as a `<button>`, and a browser lays a button out as one unbreakable inline-block whatever its `display` says. A link longer than the rest of its line (a long policy or record title in a list of sources) dropped below the bullet onto a line of its own, and the text after it moved down a line too. The answer now gives a link button `display: contents`, so its label flows and wraps as ordinary inline text after the bullet. The color, underline and click handling are unchanged.
- 55f73f0: fix(app-shell): the first question box on an app's AI inquiry page (`ai:chat`) takes attachments
  
  Clause-②: no
  Metadata-protocol: none
  
  The question box an app's AI inquiry page shows before its first question now takes the same files as the conversation composer: any image, PDF, Word (.doc, .docx), text (.txt) and spreadsheet (.csv, .tsv, .xlsx, .xlsm) files, up to 10 MiB each. A file can be pasted (a screenshot from the clipboard), dropped on the box, or picked with the new attach button beside the send button. The attached files show in the box before the send, each with a remove button, and are sent with the first question, a suggested question included. A question made of a file alone can be sent, as in the conversation. A file the box refuses is named in the same notice the conversation composer shows, with the accepted types or the size limit.
  
  Before, the box took text only: a pasted image was dropped with nothing said, and the only way to send a file was to ask something first and attach it in the conversation.
  
  `@object-ui/plugin-chatbot` exports what its composer accepts and how it refuses a file, for a host that draws its own question box from `AIElements.PromptInput`: `CHAT_COMPOSER_ACCEPTED_FILE_TYPES`, `CHAT_COMPOSER_MAX_FILE_SIZE`, `useAttachmentRefusalNotice`, `AttachmentRefusedNotice` and `promptMessageFiles`. `ChatbotEnhanced` uses the same ones, and its defaults and refusal wording are unchanged. `ChatDockConversation`'s `renderEmptyState` hands the host an `ask` that also takes the files.
  
  Nothing to migrate.
- 1b8349f: fix(console): the AI chat user bubble shows the person's words and the files they attached, not the note written for the model
  
  Clause-②: no
  Metadata-protocol: none
  
  A turn sent with attachments used to draw, in the person's own bubble, the line written for the model (`(Files the user attached (1): image.png — sent as files with this message.)`, or its Chinese form), and drew no sign of the files themselves; an image sent with no words showed only that line.
  
  The bubble now draws only what the person typed, plus the turn's files: a stored image as a thumbnail and any other stored file as a chip with its name, each opening the stored file in a new tab. A spreadsheet read in the page is a chip with no link (its bytes never leave the page). A file that was not sent (over the size cap, of a type the chat does not read, or whose upload failed) is a muted chip, with one sentence per reason in the console's language; a spreadsheet that could not be read says so the same way.
  
  What the model is sent is unchanged in substance. A file that was sent is no longer named in the turn's text, because the chat route names each file part to the model itself. The spreadsheet brief and the lines about files that were not sent ride the turn as a separate text part marked as a model note (`MODEL_NOTE_PROVIDER_METADATA`), which the server joins to the turn's text like any other text part and the bubble does not draw.
  
  `@object-ui/plugin-chatbot`: `useObjectChat().sendMessage` takes an optional fourth argument, `ChatTurnExtras` (`modelNote`, `localAttachments`), and a turn with no words now sends when it carries a file part or a model note. `ChatbotEnhancedMessage` gains the optional `attachments` and `localAttachments`. New exports: `MODEL_NOTE_PROVIDER_METADATA`, `LOCAL_ATTACHMENTS_PART_TYPE`, and the types `ChatTurnExtras`, `ChatLocalAttachment`, `ChatLocalAttachmentState`, `ChatMessageAttachment`. `@object-ui/i18n` adds `chatbot.attachment.uploadFailed` and `chatbot.attachment.notRead` to every shipped locale pack.
  
  A reloaded conversation still shows the stored text of the user's turn, which the server keeps as the text parts joined plus one reference line per file; that half is not changed here.
- 96aa479: fix(console): a reloaded user turn draws the person's words and their attachments, and is sent to the agent again as it was first sent
  
  Clause-②: no
  Metadata-protocol: none
  
  After a reload, a user turn that carried an attachment drew the text the agent read: the person's words, the model note and one `[Attached file …]` line per file, joined, with no image or file chip. The conversation store now keeps the turn as sent beside that text (cloud#5401, returned as `AiMessageSchema.parts`), and the console draws from it:
  
  - server history: a user row's `parts` are rebuilt into the turn's words, its marked model note and one `file` part per stored attachment (`storedUserTurnParts`); a part with no stored-file id, an address the bubble may not draw, or any other type is left out. A row without `parts` (stored before) draws its `content` as before;
  - the message cache keeps a user turn's files, model note and local attachments, so a cache restore draws the same bubble;
  - a restored user turn carries `attachments`, `localAttachments` and the new `modelNote`, and the chat store is seeded from them with the send's own builder (`userTurnPartsOf`), so the bubble draws them and the agent is sent the turn again as it was first sent.
- 291563f: fix(console): the chat's record-write card names the files on a file or image field, and a kept file no longer reads as removed
  
  Clause-②: no
  Metadata-protocol: none
  
  The card the chat shows before it creates or updates one record drew a file or image field as raw data. A new value read as the bare file id, and on an update the stored value read as struck-through JSON followed by the new ids, so files the write keeps looked removed. The card now reads the field type it carries and draws each file by name on both sides, in the same form. On an update, a file present on both sides reads plainly, only a file the write removes is struck through, and a file it adds is marked. A file the card cannot name, such as a fresh attachment the proposal holds only as an id, reads as a neutral label and never as the id. When the proposed value already carries a file's name, that name is used. Other fields still read old → new.
  
  `ChatbotEnhancedProps` gains the optional `recordWriteUnnamedFileLabel` (default "Attached file"). The console passes `console.ai.recordWriteUnnamedFileLabel`, which is added to every shipped locale pack.
- 211c1aa: fix(console): the chat's record-write card header badge says what the card says about the decision, not "Awaiting approval" after a Confirm
  
  Clause-②: no
  Metadata-protocol: none
  
  After a person confirmed the record the chat proposed and the write succeeded, the card body read "Written" with a link to the record, but the badge in the card header still read "Awaiting approval" until the page was reloaded. The badge followed the tool call's pending state, which a Confirm or Cancel on the card does not change. The badge now reads the same decision the body reads: "Writing…" while the Confirm or Cancel is being sent, "Written" after a successful write, and "Cancelled" after a Cancel or "Open the full form". A write held for another approver reads "Waiting for approval", a lapsed one "Expired", and a refused one "Error", with the reason in the body. Before any decision, the badge still reads "Awaiting approval". No new strings: the badge uses the card's existing labels.
- 279d3e6: fix(plugin-chatbot): on the app AI page, the "Response failed" banner and the composer's other notices line up with the input
  
  Clause-②: no
  Metadata-protocol: none
  
  On the plain surface (the app's `ai:chat` page) the composer is a centred, width-capped column, but the notices above it — the "Response failed / Retry" banner, the "message not sent" notice and the refused-attachment notice — spanned the whole panel from its left edge. They now sit in the composer's centred column, edge to edge with the input. The rail keeps its full-width notices, and a pane with no notice draws no extra column.
- 303dfb0: fix(app-shell): the app AI page's first question box offers the model picker
  
  Clause-②: no
  Metadata-protocol: none
  
  When two or more AI models are offered, the conversation composer shows a model picker, but the first question box on an app's AI page (`componentRef: 'ai:chat'`) did not, so the first question always went to the default model. The box now shows the same picker under the same rule (no picker for a single model), and the model picked there is the one the conversation that follows keeps. `@object-ui/plugin-chatbot` now exports `ModelPicker` and the `ChatbotModelOption` type, and `ChatDockConversation`'s `renderEmptyState` receives the held model choice as a second argument.
- f808641: fix(plugin-chatbot): a user turn's images are drawn whole, above the bubble, and open in a preview
  
  Clause-②: no
  Metadata-protocol: none
  
  A user turn's images were cropped to a fixed 96×96 square, framed inside the message bubble (an empty bubble for a turn that was only files), and a click opened them in a new browser tab. Now:
  
  - an image is drawn whole at its own proportions: one image up to 240px tall, several as a row of smaller tiles (up to 112px tall) that wraps;
  - the files sit above the bubble, and a turn that was only files draws no bubble;
  - a plain click on an image opens a preview over the page (Esc or a click outside closes it); a modified click still opens a tab, and other files (a PDF) keep opening in a tab.
- 640e2f9: fix(plugin-chatbot,app-shell): the AI chat composer takes images and spreadsheets only
  
  Clause-②: no
  Metadata-protocol: none
  
  The composer's default accept list offered PDF and Word files. A PDF was uploaded and sent to the model as a file part, which failed the whole turn on OpenAI-compatible providers that refuse an inline PDF (objectstack-ai/cloud#5428); a Word file was never read at all. The default list is now `image/*,.txt,.csv,.tsv,.xlsx,.xlsm`: images are uploaded as before, spreadsheets are parsed in the page as before, and a PDF, Word or any other file picked, pasted or dropped is refused with the composer's notice. The console's upload no longer takes a PDF either, so a host with its own accept list cannot send one.
- ee972c1: chore(chatbot): a stored `cite_records` result is read through `parseResultEnvelope` alone
  
  Clause-②: no
  Metadata-protocol: none
  
  No behaviour change. Reading a stored message's verified citations back off its last `cite_records` result had a second unwrap of the `{ type: 'text', value }` envelope. `parseResultEnvelope` already removes that envelope, so the extra unwrap is gone.
- 789893a: **Shipped in 19.0.0-next.5**, whose CHANGELOG missed this entry; listed here one prerelease late.
  
  feat(console): a cited passage opens where the answer quotes it, in a body reader beside the conversation
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Who sees it: anyone reading an AI answer that cites records (ADR-0160 D9, as amended for objectstack-ai/objectstack#39505). What is drawn as a citation is the turn's verified list, no more and no fewer: a passage the answer quotes that the turn did not cite stays plain text.
  
  - **The passages the answer quotes are the links** (`@object-ui/plugin-chatbot`, inside `ChatbotEnhanced`). Once the answer has finished, each passage of the answer that quotes a verified citation, whole or as an excerpt inside quotation marks, is underlined; a click opens that citation's record at the passage through the host's `onOpenRecord`, which now also receives `quote`, `context` and `siblingQuotes` (the answer's other cited passages of the same record). An ellipsis, or the `｜` of a quoted table row, splits an excerpt into pieces that each must be in the passage; the block quoting the most of a passage is the one marked. A record link in a cited answer opens its record with every passage of it the answer cites. A citation the answer does not quote is listed as a chip under it, as before. A turn's citations are drawn once, under its answer.
  - **Citations survive a reload.** The chat (`@object-ui/plugin-chatbot`, internally) reads a stored message's verified list back off its last `cite_records` result when the message carries no citation part. The exported `hydratedMessagesToChatMessages` (`@object-ui/app-shell`) now moves a turn's `recordCitations` to the turn's last assistant message and removes them from the turn's earlier rows.
  - **The body reader** (`@object-ui/app-shell`, internal to the console's chat). A cited open shows the record's body alone, beside the conversation: the field its context pack declares as `body` (else a long-text field that holds the passage), scrolled to the passage and marked, with the answer's other cited passages of that record marked lightly. Its inner edge resizes it (remembered per browser), and it closes when the page changes. The `ai:chat` page opens it on the right, the assistant drawer's rail on the left (the right in its full window); on a phone there is no reader. Only a cited open goes to the reader; every other record link and the `open_record` card open as before.
  - `@object-ui/i18n`: `chatbot.recordReader.*` and `chatbot.toolCalls.cite_records` in every pack.
- cadf919: fix(plugin-chatbot): a chart in the chat fits its column; a turn says its answer is being written; a one-question card offers no Send beside its options
  
  Clause-②: no
  Metadata-protocol: none
  
  - A chart in an assistant answer is now as wide as the message column, at most 520px. It was sized from the viewport (`min(520px, 80vw)`), so in the docked chat it ran past the column and its last bars were clipped. A bubble that carries a chart takes its column's full width (`MESSAGE_CONTENT_WITH_CHART_CLASS`), as a bubble with a diagram already did, so the chart keeps a definite width.
  - While a turn is still streaming, every tool it called has finished and no answer text has arrived, the message shows "Writing the answer…" under its finished step line instead of nothing. New key `chatbot.phase.writing`, in every shipped locale.
  - A clarifying card with one question answers on the pick, so it no longer draws a Send button beside the options; Send appears once the "type something else" row holds text. "Pick, then Send" used to send the answer, close the card and land the second click on the composer's Stop. To retry a pick after a failed send, pick the option again. Cards with several questions keep Next and Send.
- 715cb7f: fix(ai-chat): authoring step titles, the page chip and answer-source filters no longer show internal names
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: anyone using the in-app assistant, most visibly in a non-English console.
  
  - **Step titles.** The seven tools of an in-app build turn (`start_app_building`, `read_skill`, `list_metadata_items`, `get_metadata_item`, `list_drafts`, `save_metadata_draft`, `delete_metadata_draft`) now have a step title in every shipped language pack. Before, they read as English title-case (`Save metadata draft`) beside localized steps. The label-coverage test now also reads the light authoring door's tool list, so a tool the door gains fails it until every pack titles it.
  - **Page chip.** On a dashboard, report or page the chip reads the label that page's menu entry shows ("Viewing: System overview"), as an object page already did. While a label is still loading the chip shows nothing; it never prints the internal `type · name` pair, which stays on the chip's tooltip.
  - **Answer source.** A filter on a reference field (a lookup, a master-detail or a user field) in "How this was computed" names the record it compares with ("account Equals Acme Corp") instead of its id. The names are read as the viewer, one read per referenced object; the id stays on the name's tooltip, and a record the viewer cannot read keeps its id.
- 60d2e0f: docs(plugin-chatbot): the README documents `rateAnswers`, `saveAnswers` and their route bases
  
  Clause-②: no
  Metadata-protocol: none
  
  No behaviour change. The package README gains a section, "Rate and save an answer", for four `ChatbotEnhanced` props that shipped undocumented: `rateAnswers` and `answerFeedbackApiBase`, `saveAnswers` and `answerSaveApiBase`. It gives each prop's type and default, the server routes each control calls, when a control is not drawn, and what the chat does when the server refuses a draft action with `report_authoring_requires_manage_metadata`. The docs page `frontend/plugins/plugin-chatbot` carries the same section.
- f652abc: feat(plugin-chatbot): the composer's accept list, size limit and refusal notice on the `/core` entry; the workbench ask box refuses a file in the composer's words
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Who sees it: everyone who attaches a file in the ask box under the workbench greeting.
  
  - **Workbench ask box:** a picked file the AI drawer's composer would refuse (a type it does not take, or over its 10 MB limit) is now refused in the box too, with the composer's amber notice naming the files; the other files of the pick still attach. Sending the question, or the notice's close button, clears it. The box reads the composer's accept list and size limit instead of keeping its own copy.
  - **Developer note:** `@object-ui/plugin-chatbot/core` now exports `CHAT_COMPOSER_ACCEPTED_FILE_TYPES`, `CHAT_COMPOSER_MAX_FILE_SIZE`, `useAttachmentRefusalNotice`, `AttachmentRefusedNotice` and the `ComposerAttachmentRefusal` type (all already exported from the package root), plus the new `sortComposerFiles(files, { acceptedFileTypes, maxFileSize })`, which sorts a native file pick the way `PromptInput` does and returns the refusals ready for the notice's `report`. A host can import them without loading the chat UI.
- a095b32: fix(plugin-chatbot): after Stop, the console chat shows the stopped turn's answer once the server has stored it, so it is not asked for twice
  
  Clause-②: no
  Metadata-protocol: none
  
  - `useObjectChat` takes a new `onStopped` callback (API mode). It fires after the person's Stop ends a turn and names that turn (`StoppedTurn`, exported): a resume's `resume.turnId`, otherwise the request's top-level `turnId`. The AI SDK's Stop never reaches `onError`, so a host that reconciles the thread with the store only on errors never learned of it. It fires from the first render that shows the chat idle (`isLoading` false), not from the SDK's `onFinish`, which runs before React re-renders: a host that reads its own loading state then sees the chat as the person does. The stop the SDK makes itself when the chat unmounts does not fire it, and a new request before that render drops the report.
  - The stop `useObjectChat` returns in API mode is now that tracked Stop; it still stops the request as before.
  - The console chat pane looks for the stopped turn's answer in the stored conversation, at once and then at about 2, 7, 17, 37 and 77 seconds after the Stop while the server may still be finishing it, and shows it once it is there. It takes only an answer stored under the stopped turn's id, and stops looking when the person sends again or another request (Regenerate, Continue) runs.
- 784e769: feat(spec,console): the chat protocol carries an explicit stop for a turn, and the console's Stop sends it
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Stop in the AI chat used to close the stream only. The server was never told, so the turn kept running its remaining rounds, stored them and drew on the AI allowance. Ruled on objectstack-ai/objectstack#39750 (ruling A, 「A 真停(推荐)」): Stop really stops.
  
  - **Spec (`@objectstack/spec/api`)**: new `POST /api/v1/ai/conversations/:id/turns/:turnId/stop`, declared in `ai-turn-stop.zod.ts`. Success `data` is `StopAiTurnResponseSchema` (`conversationId`, `turnId`, `outcome`), with `outcome` one of `stopped`, `already_stopped`, `already_ended`. Idempotent, and safe to race the turn: a stop that arrives before the turn starts holds it stopped (kept at least 10 minutes). A stopped turn is never run again: a retry by its `turnId` or a resume by `resume.turnId` runs nothing and answers a stream carrying only the stopped turn end. A stop of a turn that ended resumable answers `stopped` and takes the resume away; `already_ended` answers only a turn that ended for good. Refusals use standard codes only (`AiTurnStopErrorCodeSchema`): 403 for a conversation that is not the caller's, 404 for one that does not exist, plus the AI door's 401, 501 and 503. The route is served by the cloud AI service; until it ships, the console's stop gets no `stopped` answer and nothing changes on screen.
  - **Spec (`@objectstack/spec/ai`)**: `TurnEndSchema` gains optional `stopped`. The server stores the stopped turn's end with `stopped: true` and `resumable: false` on the turn's last stored message, whatever its role (`AiConversationMessageSchema.turnEnd`): with no answer stored after the stop, that can be the person's own message or a `tool` row. A reloaded conversation still shows the turn as stopped. Absent reads as `false`. An older console that still reads `TurnEndSchema` closed treats a turn end carrying the key as no turn end: on that turn it draws no Continue.
  - **Console**: with `turnStopApiBase` (the AI page and dock pass the AI service base), Stop first sends the stop for the turn in flight, through the host's authenticated `apiFetch` with cookies, then closes the stream. Until cloud#5516 serves the route, the turn still runs on the server as before. The turn's last message shows "Stopped · Changes already made are not undone." only when the server answers `stopped` or `already_stopped`, or the stored turn end says `stopped: true`. The history reload reads a stored turn end from the person's message or a `tool` row too, so the label survives a reload when no answer was stored. New keys `chatbot.turnStopped.label` and `chatbot.turnStopped.note`, in every shipped locale.
- bc7e63a: fix(plugin-chatbot): cited passages are no longer listed before the answer has begun
  
  Clause-②: no
  Metadata-protocol: none
  
  - An answer's verified record citations reach the chat before its first word. Until then the message listed every cited passage as a chip, and the list went away once the answer quoted them. A turn now lists its citations only once it draws an answer: text, a question card, or, when the turn has ended, a chart or a draft review. The same holds for a conversation opened while its turn still runs.
- b82e007: feat(spec,console): a round's text can stream live and be taken back as narration
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  - `AiAgentChatRequestSchema` gains an optional `streamRounds`. `true` says the client can take text back, so the server may send the text of a round that can call tools as the model writes it. Absent or `false`, the stream is unchanged, and a server that does not know the field ignores it.
  - `@objectstack/spec/ai` exports `ROUND_NARRATION_PROVIDER_METADATA`, the mark on a text part whose round went on to call tools, and its reader `isRoundNarrationPart`.
  - The console's chat sends `streamRounds: true`. Marked text leaves the answer, is drawn with the turn's steps when they are expanded, and is not sent back to the agent. "How this was computed" is drawn once the answer has ended.
  - After a dropped stream the console keeps looking for the turn's stored answer, as it does after Stop, and shows it in place of the error.
- 10141e4: fix(console): the record reader no longer freezes on a body with a large table
  
  Clause-②: no
  Metadata-protocol: none
  
  - Opening a cited passage in a body of several thousand table cells blocked the page for seconds: every text block was compared with every other one, once per cited passage. Each block is now asked only about its own subtree, and the same blocks are found.
  - Clicking another passage of the same body moves the mark without drawing the body again.
- e8740c5: fix(plugin-chatbot): the AI quota notice offers an upgrade only when the refusal names one
  
  Clause-②: yes (widening) — one new published language-pack key, `chatbotQuota.limitTitle`, in every locale
  Metadata-protocol: none
  
  - The composer's AI quota notice and the confirm card's blocked state now read the 429's `upgrade` / `topUp` flags. `upgrade: true` keeps the "Upgrade needed" title and the "Upgrade plan" action; `topUp: true` shows a neutral "AI limit reached" title and the "Buy a credit pack" action; a refusal with neither (a paid plan's five-hour limit, a developer organization) shows "AI limit reached", the server's sentence about when it frees up, and no action. Before, every refusal was titled "Upgrade needed" and offered "Upgrade plan" unless `topUp` was set, so a paying team at its five-hour limit was told to upgrade.
  - New locale key `chatbotQuota.limitTitle` in every `@object-ui/i18n` locale.
- Updated dependencies [2fa5aec]
- Updated dependencies [18cba2c]
- Updated dependencies [1a55571]
- Updated dependencies [c7478b3]
- Updated dependencies [1332e2c]
- Updated dependencies [bcb7e7f]
- Updated dependencies [0296d97]
- Updated dependencies [8236d9b]
- Updated dependencies [1d28405]
- Updated dependencies [b02484e]
- Updated dependencies [7a3f86c]
- Updated dependencies [80ff391]
- Updated dependencies [52a2398]
- Updated dependencies [b503291]
- Updated dependencies [a0b4ecf]
- Updated dependencies [f38a3ca]
- Updated dependencies [5b32625]
- Updated dependencies [23cefa0]
- Updated dependencies [5f48cb0]
- Updated dependencies [1cbcf46]
- Updated dependencies [6123f2b]
- Updated dependencies [1c05546]
- Updated dependencies [38f702c]
- Updated dependencies [42b4d09]
- Updated dependencies [22e1089]
- Updated dependencies [4ffe9d3]
- Updated dependencies [e606bab]
- Updated dependencies [9670e99]
- Updated dependencies [8455490]
- Updated dependencies [c3fb37a]
- Updated dependencies [c2a3e61]
- Updated dependencies [b38e133]
- Updated dependencies [34f7078]
- Updated dependencies [f796089]
- Updated dependencies [8f49499]
- Updated dependencies [b68f9ae]
- Updated dependencies [2e9e1ac]
- Updated dependencies [c9b3f7a]
- Updated dependencies [8e46424]
- Updated dependencies [8896822]
- Updated dependencies [f4dbcc2]
- Updated dependencies [9c29d73]
- Updated dependencies [74cd5b6]
- Updated dependencies [dc53d4a]
- Updated dependencies [4d5cfa9]
- Updated dependencies [0739dee]
- Updated dependencies [ad15579]
- Updated dependencies [0b539b6]
- Updated dependencies [bb76b8c]
- Updated dependencies [89364b4]
- Updated dependencies [dfc6bbf]
- Updated dependencies [97b9d1e]
- Updated dependencies [0f29688]
- Updated dependencies [5ecf937]
- Updated dependencies [eed422e]
- Updated dependencies [2df9691]
- Updated dependencies [bfd6b6b]
- Updated dependencies [55020c3]
- Updated dependencies [f19e6c6]
- Updated dependencies [feb9b79]
- Updated dependencies [b7d2474]
- Updated dependencies [50f85e9]
- Updated dependencies [6f2bd4f]
- Updated dependencies [99a0e4f]
- Updated dependencies [9f352e8]
- Updated dependencies [a8fddca]
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [cf4d9b2]
- Updated dependencies [fd471d3]
- Updated dependencies [1b2cd80]
- Updated dependencies [d9bc148]
- Updated dependencies [9062756]
- Updated dependencies [c42a045]
- Updated dependencies [d33183a]
- Updated dependencies [d578952]
- Updated dependencies [cdb327f]
- Updated dependencies [6ffa816]
- Updated dependencies [6ffa816]
- Updated dependencies [09ba0c7]
- Updated dependencies [7702f09]
- Updated dependencies [05e0eb8]
- Updated dependencies [b863d2b]
- Updated dependencies [c890070]
- Updated dependencies [e75a528]
- Updated dependencies [5bd7257]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [58d00db]
- Updated dependencies [3819afe]
- Updated dependencies [be2df75]
- Updated dependencies [61722e9]
- Updated dependencies [f6902e9]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [3d6dea2]
- Updated dependencies [e6fa510]
- Updated dependencies [99ece3c]
- Updated dependencies [285ad8d]
- Updated dependencies [bfd1049]
- Updated dependencies [2495486]
- Updated dependencies [16a96ac]
- Updated dependencies [6a35635]
- Updated dependencies [9212119]
- Updated dependencies [cda16d4]
- Updated dependencies [9b3227f]
- Updated dependencies [fe75349]
- Updated dependencies [f4de1de]
- Updated dependencies [dab4712]
- Updated dependencies [141a826]
- Updated dependencies [8145424]
- Updated dependencies [53c9575]
- Updated dependencies [83a79e6]
- Updated dependencies [dda665f]
- Updated dependencies [98b3f87]
- Updated dependencies [7411f9b]
- Updated dependencies [e114324]
- Updated dependencies [f71d488]
- Updated dependencies [f44758b]
- Updated dependencies [ccded86]
- Updated dependencies [f7b172f]
- Updated dependencies [a0b01fa]
- Updated dependencies [5d2ce34]
- Updated dependencies [ab04434]
- Updated dependencies [59392ed]
- Updated dependencies [74a15cb]
- Updated dependencies [e01b8be]
- Updated dependencies [238661f]
- Updated dependencies [d96c878]
- Updated dependencies [c99156e]
- Updated dependencies [c8e9bec]
- Updated dependencies [7ee7a61]
- Updated dependencies [72d19c4]
- Updated dependencies [b0c624a]
- Updated dependencies [9b6db73]
- Updated dependencies [1e018d6]
- Updated dependencies [6d86b43]
- Updated dependencies [bae933b]
- Updated dependencies [a3a74f2]
- Updated dependencies [f98f18c]
- Updated dependencies [74d3d83]
- Updated dependencies [401eb44]
- Updated dependencies [29f1280]
- Updated dependencies [eb7ad70]
- Updated dependencies [227a16a]
- Updated dependencies [de25d58]
- Updated dependencies [598a34d]
- Updated dependencies [0585797]
- Updated dependencies [811858c]
- Updated dependencies [fac1e7d]
- Updated dependencies [4609c48]
- Updated dependencies [8500ee7]
- Updated dependencies [a6607c7]
- Updated dependencies [c00be39]
- Updated dependencies [1c87956]
- Updated dependencies [5345905]
- Updated dependencies [fe19096]
- Updated dependencies [4fb7169]
- Updated dependencies [d953558]
- Updated dependencies [af566c2]
- Updated dependencies [f909734]
- Updated dependencies [81f2ff8]
- Updated dependencies [cedc094]
- Updated dependencies [c9b0a23]
- Updated dependencies [f51578e]
- Updated dependencies [6b360ab]
- Updated dependencies [c7174c3]
- Updated dependencies [78f7160]
- Updated dependencies [bb1c55d]
- Updated dependencies [1d7015a]
- Updated dependencies [d7c257e]
- Updated dependencies [40e22f1]
- Updated dependencies [5dbcc02]
- Updated dependencies [7de1bad]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
- Updated dependencies [0a1b69c]
- Updated dependencies [2e07e61]
- Updated dependencies [643fe3b]
- Updated dependencies [0a3dd40]
- Updated dependencies [dea68e9]
- Updated dependencies [b113178]
- Updated dependencies [138faaa]
- Updated dependencies [411fe24]
- Updated dependencies [6b51822]
- Updated dependencies [f3c9d42]
- Updated dependencies [48c732c]
- Updated dependencies [52fb30c]
- Updated dependencies [8807dcb]
- Updated dependencies [8df7bf2]
- Updated dependencies [170ca48]
- Updated dependencies [d33bf5a]
- Updated dependencies [9ed18a5]
- Updated dependencies [ad3d04f]
- Updated dependencies [236c804]
- Updated dependencies [c261a7c]
- Updated dependencies [c261a7c]
- Updated dependencies [58570d8]
- Updated dependencies [76cb366]
- Updated dependencies [32409a9]
- Updated dependencies [f548bdc]
- Updated dependencies [e72f2aa]
- Updated dependencies [9f6f306]
- Updated dependencies [c757e07]
- Updated dependencies [a5a5312]
- Updated dependencies [c1b35c3]
- Updated dependencies [9a98a46]
- Updated dependencies [8c8ff0f]
- Updated dependencies [27e414b]
- Updated dependencies [eb53d63]
- Updated dependencies [dda5e74]
- Updated dependencies [f2a990b]
- Updated dependencies [035a12c]
- Updated dependencies [33d0169]
- Updated dependencies [a23164e]
- Updated dependencies [f3d0a9f]
- Updated dependencies [8aed508]
- Updated dependencies [a60740a]
- Updated dependencies [8c5a81e]
- Updated dependencies [43580a3]
- Updated dependencies [cc05e60]
- Updated dependencies [dc10b3b]
- Updated dependencies [dca608a]
- Updated dependencies [baf2678]
- Updated dependencies [13d1e95]
- Updated dependencies [81c68b3]
- Updated dependencies [6db1dc2]
- Updated dependencies [3ae62ac]
- Updated dependencies [6c7c6db]
- Updated dependencies [eebb893]
- Updated dependencies [493ad09]
- Updated dependencies [78437e2]
- Updated dependencies [751e839]
- Updated dependencies [ed4d322]
- Updated dependencies [eb683b8]
- Updated dependencies [3543b51]
- Updated dependencies [4ab2c82]
- Updated dependencies [04f9861]
- Updated dependencies [c30ce97]
- Updated dependencies [c06dac7]
- Updated dependencies [e605773]
- Updated dependencies [0628e08]
- Updated dependencies [713545f]
- Updated dependencies [cbd582f]
- Updated dependencies [031325d]
- Updated dependencies [1705ec9]
- Updated dependencies [b7fe94a]
- Updated dependencies [a2dc858]
- Updated dependencies [a6756a2]
- Updated dependencies [b3bcfef]
- Updated dependencies [aad35e6]
- Updated dependencies [0b2118f]
- Updated dependencies [ad65d82]
- Updated dependencies [71e02ff]
- Updated dependencies [cb5a975]
- Updated dependencies [92e0475]
- Updated dependencies [d12ac84]
- Updated dependencies [5e8e243]
- Updated dependencies [4099ef2]
- Updated dependencies [6a73185]
- Updated dependencies [ad92dfd]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [740720c]
- Updated dependencies [6e643cc]
- Updated dependencies [7c9b22b]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [96b7975]
- Updated dependencies [e8b494a]
- Updated dependencies [bbc7e03]
- Updated dependencies [27895d7]
- Updated dependencies [543585d]
- Updated dependencies [7e89bc6]
- Updated dependencies [70194ff]
- Updated dependencies [42e4096]
- Updated dependencies [a10422d]
- Updated dependencies [1a2a8a9]
- Updated dependencies [f2ef7d8]
- Updated dependencies [0002eaf]
- Updated dependencies [7a5ae65]
- Updated dependencies [ff60149]
- Updated dependencies [ee651ce]
- Updated dependencies [dad9b55]
- Updated dependencies [d076975]
- Updated dependencies [70d07fd]
- Updated dependencies [73f2cf4]
- Updated dependencies [8a741ab]
- Updated dependencies [60e79ed]
- Updated dependencies [3cf6a44]
- Updated dependencies [561fe12]
- Updated dependencies [5fecc22]
- Updated dependencies [595844b]
- Updated dependencies [6cfa758]
- Updated dependencies [4f19091]
- Updated dependencies [e377918]
- Updated dependencies [f722411]
- Updated dependencies [28588d0]
- Updated dependencies [3b58921]
- Updated dependencies [9c283a1]
- Updated dependencies [c45dd80]
- Updated dependencies [48c5484]
- Updated dependencies [cb2d6aa]
- Updated dependencies [d463c46]
- Updated dependencies [ad50d61]
- Updated dependencies [f26469a]
- Updated dependencies [7501d0c]
- Updated dependencies [4ef1ea9]
- Updated dependencies [58b513a]
- Updated dependencies [acf3b33]
- Updated dependencies [41dd132]
- Updated dependencies [45ef94e]
- Updated dependencies [d7411fa]
- Updated dependencies [c6075a7]
- Updated dependencies [cd51dbb]
- Updated dependencies [3f568c1]
- Updated dependencies [573a376]
- Updated dependencies [5c2d5cf]
- Updated dependencies [cbc06ff]
- Updated dependencies [43916f3]
- Updated dependencies [f590f3e]
- Updated dependencies [9fa05c6]
- Updated dependencies [ed0edb1]
- Updated dependencies [a10987a]
- Updated dependencies [8f141a2]
- Updated dependencies [d24e4ab]
- Updated dependencies [f66340a]
- Updated dependencies [fed637c]
- Updated dependencies [f77d078]
- Updated dependencies [4997cae]
- Updated dependencies [7e1b2b9]
- Updated dependencies [1948c5f]
- Updated dependencies [0e83fe0]
- Updated dependencies [37c9ccb]
- Updated dependencies [7a7ab47]
- Updated dependencies [c23e556]
- Updated dependencies [08f4bad]
- Updated dependencies [c3a4a30]
- Updated dependencies [70f454a]
- Updated dependencies [368deee]
- Updated dependencies [8644ce7]
- Updated dependencies [0d6589d]
- Updated dependencies [c54aa57]
- Updated dependencies [53257a5]
- Updated dependencies [8aecf6d]
- Updated dependencies [5f741ed]
- Updated dependencies [b4c99b8]
- Updated dependencies [e0050ba]
- Updated dependencies [14f4d8f]
- Updated dependencies [8ddadc1]
- Updated dependencies [183ed23]
- Updated dependencies [08bf7d2]
- Updated dependencies [a03bc4e]
- Updated dependencies [a56e1da]
- Updated dependencies [a56e1da]
- Updated dependencies [27ee984]
- Updated dependencies [4d4ec16]
- Updated dependencies [d763ee7]
- Updated dependencies [8018e00]
- Updated dependencies [844218f]
- Updated dependencies [8cce05b]
- Updated dependencies [0d727b7]
- Updated dependencies [ff0d1f1]
- Updated dependencies [1f1cd21]
- Updated dependencies [b1c41e5]
- Updated dependencies [ea1b70a]
- Updated dependencies [10321fa]
- Updated dependencies [021524c]
- Updated dependencies [4f7d6f7]
- Updated dependencies [b848b47]
- Updated dependencies [129e637]
- Updated dependencies [13f5466]
- Updated dependencies [ff6f976]
- Updated dependencies [0819cab]
- Updated dependencies [c8d4b90]
- Updated dependencies [00aa574]
- Updated dependencies [d95d34f]
- Updated dependencies [76eea0f]
- Updated dependencies [8695703]
- Updated dependencies [84b1e0c]
- Updated dependencies [151e812]
- Updated dependencies [49c6bf3]
- Updated dependencies [4ed453d]
- Updated dependencies [6210a08]
- Updated dependencies [81c1ae9]
- Updated dependencies [51b67f1]
- Updated dependencies [66452df]
- Updated dependencies [4f9a3f8]
- Updated dependencies [00dd362]
- Updated dependencies [1cda7ea]
- Updated dependencies [bac4864]
- Updated dependencies [8c29b81]
- Updated dependencies [a68b475]
- Updated dependencies [c75453e]
- Updated dependencies [1e96009]
- Updated dependencies [4fb03eb]
- Updated dependencies [ff04943]
- Updated dependencies [ab91323]
- Updated dependencies [fbb62e1]
- Updated dependencies [43ae80e]
- Updated dependencies [5078f2f]
- Updated dependencies [57445a6]
- Updated dependencies [01967c3]
- Updated dependencies [0212714]
- Updated dependencies [5078f2f]
- Updated dependencies [1f3e9f6]
- Updated dependencies [8b1841f]
- Updated dependencies [012f0a1]
- Updated dependencies [dedc16c]
- Updated dependencies [305fe60]
- Updated dependencies [227e952]
- Updated dependencies [e91149e]
- Updated dependencies [422df61]
- Updated dependencies [06c1f54]
- Updated dependencies [489d9fe]
- Updated dependencies [c349576]
- Updated dependencies [c063734]
- Updated dependencies [c0dd417]
- Updated dependencies [0439a04]
- Updated dependencies [517e415]
- Updated dependencies [0f2778c]
- Updated dependencies [5bf7242]
- Updated dependencies [f92d271]
- Updated dependencies [6ddb97b]
- Updated dependencies [2af9729]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
- Updated dependencies [e68d23b]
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
- Updated dependencies [f339060]
- Updated dependencies [40914bd]
- Updated dependencies [2a6f26a]
- Updated dependencies [ddd5941]
- Updated dependencies [b7dee0e]
- Updated dependencies [68250f6]
- Updated dependencies [6161010]
- Updated dependencies [fd462c5]
- Updated dependencies [d15e439]
- Updated dependencies [6831e04]
- Updated dependencies [efaafe3]
- Updated dependencies [875ae40]
- Updated dependencies [1de73c0]
- Updated dependencies [8316d3d]
- Updated dependencies [da50177]
- Updated dependencies [6cc6177]
- Updated dependencies [fe0473d]
- Updated dependencies [7e9c50c]
- Updated dependencies [6f82fd0]
- Updated dependencies [5cf9941]
- Updated dependencies [5cf9941]
- Updated dependencies [5f34d65]
- Updated dependencies [8fe4eaf]
- Updated dependencies [204356a]
- Updated dependencies [59571b2]
- Updated dependencies [84a27e7]
- Updated dependencies [7939732]
- Updated dependencies [c94191d]
- Updated dependencies [dbc1765]
- Updated dependencies [ebac615]
- Updated dependencies [2d18ba8]
- Updated dependencies [c2f8bff]
- Updated dependencies [d58bf7a]
- Updated dependencies [dbe0716]
- Updated dependencies [3550665]
- Updated dependencies [98b17fe]
- Updated dependencies [148c6eb]
- Updated dependencies [68b2430]
- Updated dependencies [bebc2cf]
- Updated dependencies [ffa9559]
- Updated dependencies [bbb4ad3]
- Updated dependencies [8d60333]
- Updated dependencies [db46566]
- Updated dependencies [276174a]
- Updated dependencies [0a71cde]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [c385d3b]
- Updated dependencies [038ccf5]
- Updated dependencies [2776e88]
- Updated dependencies [c3da753]
- Updated dependencies [4e10d4b]
- Updated dependencies [4111380]
- Updated dependencies [061e342]
- Updated dependencies [9a65a48]
- Updated dependencies [079edad]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [579b857]
- Updated dependencies [68aa1be]
- Updated dependencies [d92684a]
- Updated dependencies [50b4bf8]
- Updated dependencies [3eb778d]
- Updated dependencies [91875c7]
- Updated dependencies [1bc265f]
- Updated dependencies [39fafc0]
- Updated dependencies [c573d28]
- Updated dependencies [ee2ffca]
- Updated dependencies [b1490f2]
- Updated dependencies [44ccf94]
- Updated dependencies [1dbf19a]
- Updated dependencies [7d6742a]
- Updated dependencies [14badad]
- Updated dependencies [f4d6bc5]
- Updated dependencies [6e8f663]
- Updated dependencies [6e8f663]
- Updated dependencies [3e87d7b]
- Updated dependencies [f07d63a]
- Updated dependencies [709a087]
- Updated dependencies [fd9ac00]
- Updated dependencies [54dc93a]
- Updated dependencies [3c53b85]
- Updated dependencies [56c9cae]
- Updated dependencies [eb03564]
- Updated dependencies [5df10ec]
- Updated dependencies [2980483]
- Updated dependencies [1028438]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [7b68db9]
- Updated dependencies [5064289]
- Updated dependencies [67d87f3]
- Updated dependencies [c826e8a]
- Updated dependencies [8fbae19]
- Updated dependencies [e50ab8f]
- Updated dependencies [21ad7c5]
- Updated dependencies [d2caaec]
- Updated dependencies [319b06f]
- Updated dependencies [b620c4b]
- Updated dependencies [7870900]
- Updated dependencies [1f97fce]
- Updated dependencies [8361dfc]
- Updated dependencies [3ffa92d]
- Updated dependencies [0b87f12]
- Updated dependencies [2db5c6c]
- Updated dependencies [9609c13]
- Updated dependencies [4af32b9]
- Updated dependencies [cd10d6a]
- Updated dependencies [3df181b]
- Updated dependencies [bb13a30]
- Updated dependencies [da08375]
- Updated dependencies [32dc5d8]
- Updated dependencies [b316afa]
- Updated dependencies [d1139f9]
- Updated dependencies [8b47659]
- Updated dependencies [86ce7a3]
- Updated dependencies [d769237]
- Updated dependencies [ce51400]
- Updated dependencies [d528ebc]
- Updated dependencies [49c09ed]
- Updated dependencies [fea0712]
- Updated dependencies [9cbb41b]
- Updated dependencies [ccdfe62]
- Updated dependencies [7e4df28]
- Updated dependencies [eec2bc3]
- Updated dependencies [08a1a89]
- Updated dependencies [8db60b1]
- Updated dependencies [3d1de0b]
- Updated dependencies [f9c6f92]
- Updated dependencies [a145e24]
- Updated dependencies [d59478f]
- Updated dependencies [6e2a8f2]
- Updated dependencies [a7f7f3f]
- Updated dependencies [7b90456]
- Updated dependencies [34daac1]
- Updated dependencies [03f39cc]
- Updated dependencies [03f39cc]
- Updated dependencies [898b056]
- Updated dependencies [887f4de]
- Updated dependencies [9603893]
- Updated dependencies [9da8804]
- Updated dependencies [cf4d9b2]
- Updated dependencies [216524a]
- Updated dependencies [bc31d45]
- Updated dependencies [d9c5f45]
- Updated dependencies [c665d05]
- Updated dependencies [d95948d]
- Updated dependencies [ea82c96]
- Updated dependencies [0124851]
- Updated dependencies [d994002]
- Updated dependencies [7971d24]
- Updated dependencies [a549983]
- Updated dependencies [3fbcce2]
- Updated dependencies [ba2d960]
- Updated dependencies [945334e]
- Updated dependencies [4fd11b9]
- Updated dependencies [28c2fe8]
- Updated dependencies [714124a]
- Updated dependencies [b29b77a]
- Updated dependencies [f4d02e6]
- Updated dependencies [f19ee34]
- Updated dependencies [91fc398]
- Updated dependencies [c1fb1fe]
- Updated dependencies [dee7531]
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
- Updated dependencies [d79520c]
- Updated dependencies [d78a817]
- Updated dependencies [4374517]
- Updated dependencies [fb32a1c]
- Updated dependencies [84d209d]
- Updated dependencies [77d1564]
- Updated dependencies [1a3eb7f]
- Updated dependencies [1fe9c62]
- Updated dependencies [1f92981]
- Updated dependencies [dc4a2cd]
- Updated dependencies [93e0354]
- Updated dependencies [ee43199]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [53ca731]
- Updated dependencies [3818f27]
- Updated dependencies [06d5dff]
- Updated dependencies [0c45d66]
- Updated dependencies [b98173c]
- Updated dependencies [c19307a]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [1e0063f]
- Updated dependencies [1536c07]
- Updated dependencies [08255e0]
- Updated dependencies [93a189f]
- Updated dependencies [69061e8]
- Updated dependencies [599a005]
- Updated dependencies [6a3e3ac]
- Updated dependencies [1a66d75]
- Updated dependencies [2b06762]
- Updated dependencies [f32b7d6]
- Updated dependencies [724b369]
- Updated dependencies [9743edf]
- Updated dependencies [c9ea363]
- Updated dependencies [8c023b2]
- Updated dependencies [cf90b4b]
- Updated dependencies [1b8349f]
- Updated dependencies [291563f]
- Updated dependencies [d07ece7]
- Updated dependencies [6b2e596]
- Updated dependencies [c99c8a5]
- Updated dependencies [ad4984f]
- Updated dependencies [37a2151]
- Updated dependencies [5c00c57]
- Updated dependencies [f00ab66]
- Updated dependencies [eb947b6]
- Updated dependencies [bb2c500]
- Updated dependencies [05e97de]
- Updated dependencies [531d132]
- Updated dependencies [91954d3]
- Updated dependencies [31a291a]
- Updated dependencies [dee265e]
- Updated dependencies [6aa7b9f]
- Updated dependencies [bc67b32]
- Updated dependencies [d7ac4ab]
- Updated dependencies [4868231]
- Updated dependencies [5c2a41a]
- Updated dependencies [79d7153]
- Updated dependencies [726956e]
- Updated dependencies [801dda1]
- Updated dependencies [9e6a192]
- Updated dependencies [bbc6411]
- Updated dependencies [c335a23]
- Updated dependencies [64188fb]
- Updated dependencies [3787cb6]
- Updated dependencies [526d87e]
- Updated dependencies [8f241d4]
- Updated dependencies [d6508b1]
- Updated dependencies [91d5e9b]
- Updated dependencies [09a1d7b]
- Updated dependencies [3c0e8b4]
- Updated dependencies [4494911]
- Updated dependencies [5f55f96]
- Updated dependencies [54e71e9]
- Updated dependencies [3e83ef2]
- Updated dependencies [6477f39]
- Updated dependencies [0b9a11b]
- Updated dependencies [e57fb78]
- Updated dependencies [d582996]
- Updated dependencies [44cf0fc]
- Updated dependencies [e15e96e]
- Updated dependencies [4b7826d]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [f61773f]
- Updated dependencies [d11b7fd]
- Updated dependencies [1177710]
- Updated dependencies [789893a]
- Updated dependencies [8d081ed]
- Updated dependencies [259cc46]
- Updated dependencies [fcfe54b]
- Updated dependencies [b92c9b8]
- Updated dependencies [ec3df88]
- Updated dependencies [14de0ff]
- Updated dependencies [347998b]
- Updated dependencies [5796b9b]
- Updated dependencies [6e07cd8]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [fb26c1c]
- Updated dependencies [9979315]
- Updated dependencies [8fdb82a]
- Updated dependencies [538565c]
- Updated dependencies [7642f26]
- Updated dependencies [2475dac]
- Updated dependencies [1224c54]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [c9a2c40]
- Updated dependencies [2affdcd]
- Updated dependencies [cadf919]
- Updated dependencies [715cb7f]
- Updated dependencies [0632f7e]
- Updated dependencies [8e8b136]
- Updated dependencies [38dc0b5]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [c5e4900]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [b37e2a0]
- Updated dependencies [b4fe7d7]
- Updated dependencies [b8b7727]
- Updated dependencies [9d033b7]
- Updated dependencies [43b0afa]
- Updated dependencies [3d1482a]
- Updated dependencies [04c6bb7]
- Updated dependencies [7e7f128]
- Updated dependencies [c8bd98f]
- Updated dependencies [ac67006]
- Updated dependencies [b1df2c9]
- Updated dependencies [1265a30]
- Updated dependencies [4bdc776]
- Updated dependencies [a817739]
- Updated dependencies [478d982]
- Updated dependencies [111b057]
- Updated dependencies [28ed967]
- Updated dependencies [d89b4a4]
- Updated dependencies [b0478d0]
- Updated dependencies [adfb29e]
- Updated dependencies [51ec127]
- Updated dependencies [10023a6]
- Updated dependencies [e913b3b]
- Updated dependencies [14fce1d]
- Updated dependencies [b9183ea]
- Updated dependencies [08f57e2]
- Updated dependencies [3591ecf]
- Updated dependencies [6eb313c]
- Updated dependencies [c385d91]
- Updated dependencies [e4ac351]
- Updated dependencies [e5d395d]
- Updated dependencies [39f28e8]
- Updated dependencies [a7886d3]
- Updated dependencies [81c37c2]
- Updated dependencies [9804d81]
- Updated dependencies [af545ea]
- Updated dependencies [d4e6020]
- Updated dependencies [296c0e9]
- Updated dependencies [860fa47]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [cf4d9b2]
- Updated dependencies [784e769]
- Updated dependencies [1602a49]
- Updated dependencies [a660413]
- Updated dependencies [57bffa6]
- Updated dependencies [cf323ff]
- Updated dependencies [59afb6c]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [33a4274]
- Updated dependencies [b82e007]
- Updated dependencies [48f8bd4]
- Updated dependencies [c39a23b]
- Updated dependencies [3fd287b]
- Updated dependencies [04a5aaf]
- Updated dependencies [c0f7d0e]
- Updated dependencies [5c80f89]
- Updated dependencies [00347b5]
- Updated dependencies [b4077a5]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [6642e7a]
- Updated dependencies [58c5982]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [1fa1195]
- Updated dependencies [809c0d5]
- Updated dependencies [0ef4264]
- Updated dependencies [727ac98]
- Updated dependencies [5e48ee7]
- Updated dependencies [bc3a0ac]
- Updated dependencies [a071255]
- Updated dependencies [01e2725]
- Updated dependencies [a5e49ac]
- Updated dependencies [5d8d69d]
- Updated dependencies [da7c559]
- Updated dependencies [e8740c5]
- Updated dependencies [66c854d]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [5baf187]
- Updated dependencies [98a4b0c]
- Updated dependencies [372ce7c]
- Updated dependencies [398a798]
- Updated dependencies [3aa008d]
- Updated dependencies [57357ab]
- Updated dependencies [04eba3d]
- Updated dependencies [69dd4b0]
- Updated dependencies [fd06b7a]
- Updated dependencies [69dd4b0]
- Updated dependencies [7d3b8d6]
- Updated dependencies [15f8357]
- Updated dependencies [378c955]
- Updated dependencies [56fa31b]
- Updated dependencies [babd660]
- Updated dependencies [0defe10]
- Updated dependencies [5fbb899]
- Updated dependencies [7d50dc8]
- Updated dependencies [425b0ab]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [64b278e]
- Updated dependencies [695b9db]
- Updated dependencies [39e9a82]
- Updated dependencies [9c5fb3e]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [abb5449]
- Updated dependencies [d5be690]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
  - @objectstack/spec@19.0.0
  - @object-ui/i18n@19.0.0
  - @object-ui/types@19.0.0
  - @object-ui/core@19.0.0
  - @object-ui/components@19.0.0
  - @object-ui/react@19.0.0

## 18.6.0

### Patch Changes

- bf76922: feat(console-ai): an image or PDF attached in the AI chat is uploaded as the user and sent to the agent as a file part
  
  Clause-②: no
  Metadata-protocol: none
  
  The console's AI chat used to send only spreadsheet attachments (parsed in the page) and told the model that every other file "was not read". Now:
  
  - The composer shows its attach button and the attachment chips, so a file can be picked, pasted or dropped and seen before it is sent.
  - An image (PNG, JPEG, GIF, WebP) or a PDF of at most 10 MiB is uploaded to storage as the signed-in user through the console's upload adapter (`POST /api/v1/storage/upload/presigned`, the bytes, then `POST /api/v1/storage/upload/complete` without `attachTo`), so it belongs to no record yet. The user turn carries one AI SDK file part per uploaded file: `{ type: 'file', mediaType, filename, url, providerMetadata: { objectstack: { fileId } } }`, where `url` is the stored file's address (`/api/v1/storage/files/{fileId}`, made absolute) and never an inline data URL, so the request and the stored conversation stay small. The turn's text names the files it sent.
  - A file over the cap, of another type, or whose upload failed is not sent, and the turn's text names it and says why, so the user and the agent both know its content was not read. The turn still sends.
  - A spreadsheet keeps the in-page parse, unchanged.
  
  `@object-ui/plugin-chatbot`: `useObjectChat().sendMessage` takes a third, optional argument, `fileParts` (the new exported `ChatFilePart` type), which the API mode sends as the turn's file parts. Its second argument, `files`, is still not sent: upload the files first and pass the result as `fileParts`. Existing two-argument calls are unchanged.
  
  Reading the files is the agent's side: an agent service that does not yet convert these parts for its model sees the file names in the text and the parts it does not read.
- 0e2ead3: fix(console): the AI build chat's change card names drafted objects and fields by label, and the publish-health line speaks the console's language
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Two fixes to the AI build chat:
  
  - **The change card names drafted objects and fields by their labels.** Before the app's first publish, an object the build drafted lives only in the draft overlay, so the change card read 「b6bl_quote_item · line_total」 where the customer named 「报价明细 · 小计」. The card now asks the draft overlay (`GET /meta/object/:name?preview=draft`) by name for any object, or field, that the published registry does not know. The answer is kept per object; when it does not name what a later card asks for (a field or object a later change drafted), the overlay is asked again once the conversation has moved on, at most once per object per message or turn. A published object still answers from the registry without a draft read. A name neither world knows yet (one the change is about to create) still shows as given. Nothing else in the console reads the draft overlay because of this change.
  - **The publish-health line under a Published badge reads the locale pack.** Its own counts ("6 sample rows live", "2 views · 3 widgets verified") were English in every locale, with an `s` picked on `=== 1`. They are now count families under `chatbot.build.health` in every pack (zh-Hant generated from zh-Hans), so a zh console reads 「6 条示例数据已上线 · 已核对 2 个视图 · …」 and Russian agrees with its number. "seed" now reads "sample data set". The findings the line lists (`seedError`, the runtime probes' `issues[].message`) are the producer's text and pass through unchanged.
  
  The widening is new i18n keys only (`chatbot.build.health.*`); no key is removed or renamed.
- ffa6db1: fix(console): the publish-health line shows a finding's customer sentence and folds the agent text under technical details
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The line under a Published badge in the AI build chat printed each runtime finding's `message` as it arrived. That text is written for the agent that repairs the build ('Seed "x" loaded 0 rows … republish the seed'), so the customer read instructions meant for the AI. When the producer of a finding sends a customer sentence (`userMessage`; the platform's publish probes send it from objectstack#34513), the line shows it:
  
  - **A finding with a `userMessage` shows that sentence on the line.** `publishHealthFromResponse` reads `probes.issues[].userMessage`, and `fix`, when each is a non-empty string, onto `PublishHealth.issues[]` (both optional, new).
  - **A finding without one shows the generic sentence the draft-issues block already says** (`chatbot.build.issuesSummary` when an error is in the set, else `chatbot.build.warningsSummary`), once for all such findings.
  - **The agent text leaves the line.** Every finding's `message` (with its `fix`) and the seed loader's own failure text sit under a closed "Technical details" (`chatbot.build.issuesDetails`), the face the draft-issues block uses.
  - **A failed seed says so through the locale pack.** The line reads `chatbot.build.health.seedFailed` ("Sample data failed to load.", new in every pack, zh-Hant generated from zh-Hans) instead of the loader's English. `PublishHealth.seedFailed` (optional, new) marks the failure; `seedError` now holds only the producer's own text and is absent when it sent none, where it used to hold an English sentence the reader made up. A loader finding object in `seedApplied.errors[]` gives its `message` instead of `[object Object]`.
  - **The publish-all toast and the AI chat's pending-drafts bar still report a failed seed when the producer sent no text.** Both read the failure from `seedFailed` (as the line does), not from `seedError`; with no producer text, the detail is the line's own sentence (`chatbot.build.health.seedFailed`).
  
  The widening: new optional `PublishHealth` fields (`seedFailed`, `issues[].fix`, `issues[].userMessage`) and one new i18n key (`chatbot.build.health.seedFailed`); nothing is removed or renamed. One reading changes: `seedError` now holds only the producer's own text and can be absent on a failed seed; read `seedFailed` for the failure.
- 393a576: fix(plugin-chatbot): bold next to CJK full-width punctuation renders bold in chat answers
  
  Clause-②: no
  Metadata-protocol: none
  
  A `**` run with a CJK letter on one side and full-width punctuation on the other (book-title marks, corner brackets, the full-width comma, full stop, exclamation and question marks, the enumeration comma) showed as literal asterisks in chat answers and the reasoning panel: CommonMark's flanking rule reads full-width punctuation as punctuation, and a CJK sentence puts no space beside the run. Both chat markdown surfaces now render with `remark-cjk-friendly` in streamdown's `cjk` plugin slot, so such a run opens and closes. ASCII emphasis, inline code spans and backslash-escaped asterisks keep their CommonMark meaning. A caller that passes its own `plugins` to `MessageResponse` keeps the CJK rule.
  
  `@object-ui/plugin-chatbot` gains the dependency `remark-cjk-friendly` (MIT).
- a78781a: feat(plugin-chatbot): an AI chat answer computed from a dataset shows which dataset and metrics it used
  
  Clause-②: yes (widening) — `@object-ui/plugin-chatbot` exports `detectAnswerSource`, whose return type grows from `ObjectQuerySource` to `AnswerSource` (`ObjectQuerySource | DatasetProvenance`); the exported `AnswerSource` type, which was `ObjectQuerySource`, is now that union; and a chat tool invocation's `answerSource` member widens to the same union. `AnswerSourceBlock`'s `sources` prop (package-internal) takes the union too. Code that reads an object-query member (`object`, `filter`, `scope`) off an `AnswerSource` first checks it has no `kind: 'dataset'`.
  Metadata-protocol: none
  
  - **"How this was computed" now covers dataset answers.** When the AI answers a business question through `query_dataset` (ADR-0149 D3), the collapsed block under the answer lists the dataset, each metric by its label with its name beside it and its business definition when it has one, what the figures were grouped by, and the filter the question added. A filter that cannot be shown as rows is shown as sent. When the question added no filter, the block says so, because the dataset's own definition still applies.
  - **Object-query answers draw as before.** The object, filter, grouping, aggregations, record count and "Only records visible to you" lines are unchanged, and a turn whose tools answered neither block shows no block.
  - **The block survives a reload.** A conversation restored from the browser cache keeps the dataset block.
  - New strings `chatbot.answerSource.dataset`, `chatbot.answerSource.metrics` and `chatbot.answerSource.noAddedFilter` ship in every locale pack.
- 61e9ed9: fix(plugin-chatbot): the docked AI panel keeps a 16px gutter on both sides
  
  Clause-②: no
  Metadata-protocol: none
  
  The plain chat surface (`surface="plain"`, used by the console's AI page, its right-docked assistant panel and the shared-record page) dropped the side padding of its message list and composer at the `sm` VIEWPORT breakpoint, so on any desktop window the text and the input touched the edges of a ~420px dock. The gutter now follows the width the chat is given: the plain root is a Tailwind size container, and the message list and the composer keep 16px on both sides until the container reaches `@3xl` (48rem), where the centred 42rem column already has room around it. Below that width an assistant turn spans the column, so its prose, tables and cards end on the same 16px line as the composer; a wide table keeps scrolling horizontally inside its own box. At full width the layout is unchanged, and the card surface is untouched.
- 14619f5: feat(console-ai): an AI build shows the app itself in the main area, with one Publish on screen
  
  Clause-②: yes (widening — new @object-ui/i18n locale keys, so `TranslationKeys` grows; and two additive @object-ui/plugin-chatbot changes, the optional `ChatbotEnhanced` prop `publishFromShellBar` and the optional `opts.appSegment` argument of `onBuildMaterialized`); nothing removed or renamed
  Metadata-protocol: none
  
  Building with AI happens in the console's right-side drawer, and the app it builds shows in the page beside it (ui ADR-0057 Amendment A3, ADR-0037 as amended). There is no nested preview any more.
  
  - Changes to a published app show on the page you are on, in draft mode, with the draft bar on top. A new app shows in the main area once the build creates its package. Before that, the page stays. A new app is materialized (ADR-0045), so it shows as the real, not-yet-published app. The main area refreshes as each drafted item lands, and once more when the build's turn ends. Opening an older conversation from the history does not move the page.
  - The screen has one Publish: the draft bar, or the "not published yet" bar for an app that has never been published. The chat's result cards and the line above the composer no longer publish. The line says where to publish, or offers "Show draft" when the page is elsewhere. After a publish from the bar, the chat shows a receipt.
  - One count: the draft bar, its changes panel and the chat all count the current app's pending changes. An app's changes are those in its package and in its customization package (ADR-0146), where changes to an app installed from code are saved. The bar no longer counts the whole environment, and its separate "on this page" count is gone. Publishing from the draft bar publishes that app's changes and no longer reloads the page.
  - Publishing from the "not published yet" bar works for an app opened at its package id: the app is saved under its own name. Before, that save was refused.
  - The bar for an app that is not published yet says so. The draft bar says how many unpublished changes the app has.
  - In Studio, the AI copilot's expand button widens the copilot beside the page instead of leaving Studio. The copilot's cards no longer draw a Preview or Publish of their own. Studio's own top bar publishes.
  
  `@object-ui/console`: ships the console with the changes above (it bundles `@object-ui/app-shell`).
  
  `@object-ui/plugin-chatbot`: `ChatbotEnhanced` takes `publishFromShellBar`. When it is set, the draft cards draw no Publish button, and the build result card no longer says to click Publish in the chat. The Published badge, auto-publish and Preview stay. `onBuildMaterialized` also receives `{ appSegment }`, the built app's package id.
  
  `@object-ui/i18n`: new keys `preview.draftBar.pendingInApp` (with plural forms), `preview.unpublishedBar.notPublishedYet`, and `console.ai.pendingDrafts.publishFromBar`, `showDraftToPublish` (both with plural forms), `showDraft`, `receipt` and `dismissReceipt`, in every locale pack, so the `TranslationKeys` type grows by those keys. No key was removed or changed. The console no longer reads `preview.draftBar.pendingHere`, `preview.unpublishedBar.message`, `console.ai.pendingDrafts.count`, `publish`, `published`, `failed`, `publishedWithFindings`, `console.ai.previewApp`, `console.ai.resizeSplit`, `console.ai.liveCanvas`, `console.ai.liveCanvasLive` or `console.ai.liveCanvasUnlisted`. Retiring them is a separate change.
- fc5913e: fix(plugin-chatbot): the AI build result card draws the checklist's verification line, and states a failed build once
  
  Clause-②: no
  Metadata-protocol: none
  
  When an AI build fails verification, the result card's `checklist` now carries a `verification` line (`{ kind: 'verification', status: 'failed', label, count }`), and its `status` and `passed/total` follow the verdict. The console dropped that line, so a failed build read "Checks passed 4/5" over four rows. The card now draws it as a red row: the producer's label, then the issue count. A failed checklist is the one place the turn states the failure: the build's draft card no longer draws its "N to fix" chip or the red "fix the problems" sentence beside it. The findings stay behind its Technical details.
  
  A checklist line of any other kind that carries a valid `status` and a string `line` is drawn by those two fields, so a new kind from the producer needs no console change. Lines of the existing kinds draw as before.
- 7752cac: fix(plugin-chatbot): a reloaded answer draws a redrawn chart once, not once per draw
  
  Clause-②: no
  Metadata-protocol: none
  
  When the model redraws a chart in one answer, the live stream replaces the chart in place, so the answer shows one chart. After a reload the chat rebuilds an answer's charts from its stored `visualize_data` results, one per draw, and the replaced chart came back beside the one that replaced it.
  
  The history reader (`chartsFromParts` and the message mapper) now reads the `chartId` a `visualize_data` result carries at the top level of its envelope, beside `chart`. Within one message, results that share a `chartId` give one chart: the last result's chart, at the place in the text where the first one sat. A result without a `chartId` (older history, other producers) is read exactly as before, and results are never merged across messages, because a `chartId` is unique only within one request. A message that carries `data-chart` parts (the live stream) is unchanged.
- Updated dependencies [e53e02e]
- Updated dependencies [1f923d7]
- Updated dependencies [64c4285]
- Updated dependencies [0e2ead3]
- Updated dependencies [b1efa37]
- Updated dependencies [ffa6db1]
- Updated dependencies [c493adb]
- Updated dependencies [84e6bbb]
- Updated dependencies [69783b7]
- Updated dependencies [bb17350]
- Updated dependencies [3372da0]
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
- Updated dependencies [b019048]
- Updated dependencies [63e47fe]
- Updated dependencies [b005638]
- Updated dependencies [a78781a]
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
- Updated dependencies [1078c73]
- Updated dependencies [6091b64]
- Updated dependencies [61ded62]
- Updated dependencies [75ab117]
- Updated dependencies [071323e]
- Updated dependencies [39fa82b]
- Updated dependencies [41ff7c3]
- Updated dependencies [aab8b31]
- Updated dependencies [e0670b9]
- Updated dependencies [50d655f]
- Updated dependencies [3a08833]
- Updated dependencies [0e2e4f5]
- Updated dependencies [b4eea88]
- Updated dependencies [bef80d3]
- Updated dependencies [e0670b9]
- Updated dependencies [8436f67]
- Updated dependencies [9e6fee1]
- Updated dependencies [52ec26f]
- Updated dependencies [c2cabce]
- Updated dependencies [4c0cf65]
- Updated dependencies [31eb2ae]
- Updated dependencies [6fb3d0c]
- Updated dependencies [2c296cf]
- Updated dependencies [fa9d695]
- Updated dependencies [d9c4b62]
- Updated dependencies [8c6ddc5]
- Updated dependencies [5a75579]
- Updated dependencies [1bf90a0]
- Updated dependencies [27c0b20]
- Updated dependencies [6a7403b]
- Updated dependencies [04e7b90]
- Updated dependencies [3b1307e]
- Updated dependencies [842637a]
- Updated dependencies [227ae36]
- Updated dependencies [1177058]
- Updated dependencies [a8e794f]
- Updated dependencies [d57d6ee]
- Updated dependencies [22bf910]
- Updated dependencies [2b267b7]
- Updated dependencies [371e5f1]
- Updated dependencies [11e0441]
- Updated dependencies [f23c71e]
- Updated dependencies [4240719]
- Updated dependencies [6302c2c]
- Updated dependencies [7b3e955]
- Updated dependencies [066177b]
- Updated dependencies [6c7d730]
- Updated dependencies [ddab49d]
- Updated dependencies [1538596]
- Updated dependencies [21d84a8]
- Updated dependencies [4fb8790]
- Updated dependencies [b86331d]
- Updated dependencies [a1082f3]
- Updated dependencies [f02f4f6]
- Updated dependencies [e2d3514]
- Updated dependencies [e95210d]
- Updated dependencies [26cab15]
- Updated dependencies [e9f65a3]
- Updated dependencies [13c62a6]
- Updated dependencies [77b42a1]
- Updated dependencies [4db3750]
- Updated dependencies [2e29287]
- Updated dependencies [e61af97]
- Updated dependencies [b1da9f5]
- Updated dependencies [a931063]
- Updated dependencies [14619f5]
- Updated dependencies [e47c1cb]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [9cf74ae]
- Updated dependencies [81ea504]
- Updated dependencies [c81f498]
- Updated dependencies [4bdbdac]
- Updated dependencies [3bbda33]
- Updated dependencies [d656d62]
- Updated dependencies [6c1f9b3]
- Updated dependencies [e05445e]
- Updated dependencies [90f2b1c]
- Updated dependencies [b633afe]
- Updated dependencies [0584eb5]
- Updated dependencies [94c9491]
- Updated dependencies [fff0ad0]
- Updated dependencies [65ec3c5]
- Updated dependencies [4aeeca5]
- Updated dependencies [aa0fde3]
- Updated dependencies [421f180]
- Updated dependencies [2fcc9cf]
- Updated dependencies [7b7272f]
- Updated dependencies [cb7d514]
- Updated dependencies [743308b]
- Updated dependencies [97cd541]
- Updated dependencies [2487242]
- Updated dependencies [4443014]
- Updated dependencies [343c49c]
- Updated dependencies [6d2db1d]
- Updated dependencies [92a5cac]
- Updated dependencies [db1a05c]
- Updated dependencies [d4b2a75]
- Updated dependencies [ad9b74b]
- Updated dependencies [59defa0]
- Updated dependencies [e2a4c66]
- Updated dependencies [c37e47a]
- Updated dependencies [a6c2b83]
- Updated dependencies [1354d2a]
- Updated dependencies [a2bb7d5]
  - @object-ui/i18n@18.6.0
  - @objectstack/spec@18.6.0
  - @object-ui/core@18.6.0
  - @object-ui/types@18.6.0
  - @object-ui/components@18.6.0
  - @object-ui/react@18.6.0

## 18.5.0

### Patch Changes

- ba32e79: fix(plugin-chatbot, app-shell, i18n): the AI build chat says what really happened — the plan card follows the build, a message typed during a reply waits instead of being lost, the draft preview of an unpublished object is an empty list, build issues read in the customer's words, and the change card names objects and fields by label
  
  Clause-②: yes (widening) — `ChatbotEnhancedProps` (published by `@object-ui/plugin-chatbot`) gains three optional props, `resolveObjectLabel`, `resolveFieldLabel` and `resolveFieldTypeLabel`; the `@object-ui/i18n` packs gain the keys `chatbot.plan.confirmed`, `chatbot.plan.buildFailed`, `chatbot.build.issuesCount`, `chatbot.build.issuesSummary`, `chatbot.build.warningsSummary`, `chatbot.build.issuesDetails`, the count family `chatbot.build.needsAttention` (each locale's plural slots), `chatbot.composer.queued`, `chatbot.composer.queuedCancel`, `preview.unpublishedList.title` and `preview.unpublishedList.message` in all eleven shipped locales. Nothing is removed or narrowed.
  Metadata-protocol: none
  
  - **The plan card follows the build.** It read 「已搭建」 (Built) as soon as any `apply_blueprint` call appeared after it, before anything was built. It now reads Confirmed once "Build it" is clicked, Building while that build call runs, Built only when the call's result says `drafted` or `published`, and "Not built — nothing was created" (with Build it and Adjust offered again) when the call was refused, errored, or ended with the turn and no result. An `awaiting_confirmation` answer still leaves the card pending (objectui#8343), and a build that ran is still never offered a second Build it (#432).
  - **A message typed while a reply runs is kept.** The composer used to be disabled while the assistant answered. It stays usable: a message sent during a reply waits in a strip above the box ("Sends when the current reply finishes") and is sent, oldest first, as soon as the reply ends. Each waiting message can be cancelled, which puts its text back in the box. On a new conversation, a second message sent while the first send is still creating the conversation used to be dropped without a word; it now joins that first message, which has not left the browser yet, so both reach the agent in the first turn.
  - **The draft preview of an unpublished object is an empty list.** In `?preview=draft`, the list read of an object that was only drafted answered `404 OBJECT_NOT_FOUND` and the list printed it. In the draft preview, a list read that the engine answers that way, for any object it has not registered (a lookup into another drafted object included), now answers an empty page, and the listed object's own empty state says records appear after publish. Any other failure, and every read outside the preview, is shown as before.
  - **Build issues read in the customer's words.** The build card's chip reads "N to fix", and the issues block leads with one sentence saying what to do; the verification messages written for the agent sit in a closed "Technical details" section. The published badge's failed-item count ("· 2 need attention") was English in every locale; it now comes from the pack and agrees with its number.
  - **The edit confirmation card names objects and fields by label.** The Console passes resolvers from its metadata; the card shows `Customer · Phone` and the field type's localized name, keeping the machine name in the tooltip. A name not yet in the metadata (a field the change adds) keeps its machine name.
- 020ce3d: fix(plugin-chatbot, i18n): the AI build chat's plan card says what its 「· 补充」 (`· suggested`) field mark means
  
  Clause-②: yes (widening) — the `@object-ui/i18n` packs gain the key `chatbot.plan.suggestedFieldLegend` in all eleven shipped locales. Nothing is removed or narrowed.
  Metadata-protocol: none
  
  - On the plan card, a field the user's words did not name is drawn as a dashed chip ending in 「· 补充」 (en `· suggested`), and nothing on the card said what that meant: the chip's tooltip is the field's machine name. When at least one field on the card is suggested, the card now draws one line under its field rows: "Fields marked “suggested” were added by the AI; you didn’t ask for them." (zh-Hans 「标「补充」的字段是 AI 自行补充的，你没有要求。」). A card with no suggested field draws no such line, and the chip's tooltip still shows the machine name.
- 030ce02: fix(plugin-chatbot, console): a failed AI chat conversation create gives back every message sent while it waited, not only the last one
  
  Clause-②: yes (widening) — `ChatbotEnhanced` (`@object-ui/plugin-chatbot`) takes a new optional prop, `unsentText`: the text a not-sent `error` gives back to the composer when the host holds what was not sent. Nothing is removed or narrowed; a host that passes nothing keeps today's restore.
  Metadata-protocol: none
  
  - **Two messages, then a failed create.** On a new AI chat conversation the first message waits for `POST /conversations`, and a second message sent during that wait joins it. When the create then failed, the message box got back only the second message, and the first was lost. The box now gets both, first part first, with the "Couldn't send your message" notice as before, and sending again sends the joined text once. This holds on the full-page AI chat, in the console's chat dock and in the Studio copilot.
  - **`ChatbotEnhanced`.** The not-sent restore puts the host's `unsentText` back in an empty box when the host passes one, and the text the composer last submitted when it does not (unchanged).
- 0feb5ff: feat(spec, plugin-chatbot, console): the AI model picker shows each model's cost multiplier, notes the allowance left, and asks before a ×20 pick
  
  Clause-②: yes (widening) — `@objectstack/spec` `AiModelsResponseSchema`'s model entry gains an optional `costMultiplier` (a positive number; the environment's default model is 1). `@object-ui/plugin-chatbot` `ChatbotModelOption` gains an optional `costMultiplier`, and `ChatbotEnhanced` an optional prop `allowanceUsedFraction`. Nothing is removed or narrowed; the bare-string model entry stays.
  Metadata-protocol: none
  
  - **The multiplier, at the moment of choice.** `GET /api/v1/ai/models` may now say, per model, how much one message draws on the AI allowance compared with the default model. The composer's model picker draws it as `×N` beside the model's label, in the list and on the picker itself. A model whose entry carries no multiplier shows none.
  - **The allowance left.** When the environment serves `GET /api/v1/ai/usage`, the open list notes the share of the allowance left and that a `×N` model uses it N times as fast. It is a share, never a token count. Without usage the multipliers show alone.
  - **A pick at ×20 or above asks once.** The confirmation names the model and its multiplier (and the share left, when known); Cancel keeps the current model, and a pick below ×20 applies at once as before. The question lives in the shared picker, so the full-page AI chat, the console chat dock and the Studio copilot all ask it.
  - The multiplier is filled by the AI service that answers `/ai/models` (cloud `service-ai`); until it does, the picker looks as it did.
- Updated dependencies [f229dfd]
- Updated dependencies [322ded7]
- Updated dependencies [f4cafd5]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
- Updated dependencies [f530d25]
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
- Updated dependencies [f5121e8]
- Updated dependencies [b462444]
- Updated dependencies [61ed314]
- Updated dependencies [40c73a8]
- Updated dependencies [2c98485]
- Updated dependencies [ba32e79]
- Updated dependencies [9317833]
- Updated dependencies [8ed2b89]
- Updated dependencies [1f8ce6e]
- Updated dependencies [c312b26]
- Updated dependencies [a9da547]
- Updated dependencies [5b2ec82]
- Updated dependencies [3e19223]
- Updated dependencies [1b878e7]
- Updated dependencies [6482c08]
- Updated dependencies [6222ecb]
- Updated dependencies [4c32b96]
- Updated dependencies [12d090d]
- Updated dependencies [728be58]
- Updated dependencies [1fd5d8a]
- Updated dependencies [26b5994]
- Updated dependencies [0ba30eb]
- Updated dependencies [27d042f]
- Updated dependencies [4dbcbdd]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [d574341]
- Updated dependencies [bc50d11]
- Updated dependencies [de476f1]
- Updated dependencies [0be91f0]
- Updated dependencies [df9fe94]
- Updated dependencies [8f9eb3d]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [8b53cc8]
- Updated dependencies [b392ff7]
- Updated dependencies [489ef5f]
- Updated dependencies [020ce3d]
- Updated dependencies [ee627c6]
- Updated dependencies [6446935]
- Updated dependencies [53b3544]
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [06e53a7]
- Updated dependencies [5604aeb]
- Updated dependencies [f64c0f9]
- Updated dependencies [dd291b8]
- Updated dependencies [e997113]
- Updated dependencies [615c67f]
- Updated dependencies [67274ac]
  - @objectstack/spec@18.5.0
  - @object-ui/i18n@18.5.0
  - @object-ui/components@18.5.0
  - @object-ui/react@18.5.0
  - @object-ui/core@18.5.0
  - @object-ui/types@18.5.0

## 18.4.0

### Patch Changes

- 3b8b23c: refactor(plugin-chatbot)!: retire eight zero-consumer exports (the floating chatbot context hook and its three types, the message item props, one adapter helper and two display helpers)
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-export-retired @object-ui/plugin-chatbot#useFloatingChatbot, @object-ui/plugin-chatbot#FloatingChatbotState, @object-ui/plugin-chatbot#FloatingChatbotActions, @object-ui/plugin-chatbot#FloatingChatbotContextValue, @object-ui/plugin-chatbot#ChatMessageProps, @object-ui/plugin-chatbot#toRuntimeToolInvocation, @object-ui/plugin-chatbot#unwrapToolResult, @object-ui/plugin-chatbot#summarizeChatError) the retired operands are a React context hook with its state, actions and context-value types, the props interface of an internal message row, one authored-to-runtime tool-invocation converter and two tool-call display helpers; nothing in the workspace or in hotcrm imports any of them from the package entry, and no packages/spec schema, registered node type, conversion surface or stored shape names them, so there is nothing for `objectstack migrate meta` to rewrite -->
  
  **BREAKING** for a host that imports any of these eight names from `@object-ui/plugin-chatbot`. None had an importer anywhere in the workspace or in hotcrm, so the Console and every `@object-ui/*` package are unaffected. Every module stays in the package: `FloatingChatbotTrigger` and `FloatingChatbotPanel` keep reading the floating state through the hook, `toRuntimeMessages` keeps converting tool invocations, and `ChatbotEnhanced` keeps rendering tool results and error summaries with the two helpers. Only the entry stops publishing them. `FloatingChatbot`, `FloatingChatbotProvider`, `FloatingChatbotTrigger`, `FloatingChatbotPanel` and their `…Props` types, `toRuntimeMessages`, `authoredToRuntimeMessage`, `toRuntimeRole`, `toRuntimeTimestamp`, `toRuntimeToolState`, `humanizeToolName`, `TypingIndicator`, `emitAiUsageRefresh` and `AGENT_ALIAS_GROUPS` stay exported unchanged.
  
  What leaves, and what to write instead:
  
  - FROM `useFloatingChatbot`, `FloatingChatbotState`, `FloatingChatbotActions`, `FloatingChatbotContextValue` TO `FloatingChatbotTrigger` and `FloatingChatbotPanel` inside a `FloatingChatbotProvider`, which open, close and toggle the panel themselves; for a control of your own, hold the open state in your own component.
  - FROM `ChatMessageProps` TO `ChatbotProps`: `Chatbot` renders the message rows itself.
  - FROM `toRuntimeToolInvocation` TO `toRuntimeMessages` or `authoredToRuntimeMessage`, which convert every tool invocation of a message.
  - FROM `unwrapToolResult`, `summarizeChatError` TO no replacement: `ChatbotEnhanced` applies both itself; keep a local copy if your own chat surface needs them.
- fccde75: fix(plugin-chatbot,app-shell): after 确认 or 取消 on the chat's confirm card, the follow-up sent to the model no longer shows as the person's own message
  
  Clause-②: no
  Metadata-protocol: none
  
  After the operator confirmed or cancelled an action on the chat's confirm card, the chat sent the model a short follow-up («[HITL pa_…] The operator approved the `update_record` call … Acknowledge the outcome …») through the ordinary user-message channel, so the person saw it as their own bubble, after a reload too, and the conversation list showed it as the conversation's preview. The model still receives that follow-up unchanged. What changed is who reads it as the person's words: the chat transcript draws no bubble for it (live, after a reload, and on a shared transcript), the conversation list previews the person's last ask instead, and the conversation-language probe no longer reads it as the person's latest turn, which turned a Chinese conversation's outbound text English when the action's result carried no Chinese. The follow-up is recognised by its leading `[HITL <id>]` tag, the one part of a stored message that survives a reload; `@object-ui/plugin-chatbot` exports the reader as `isHitlContinuation` (also from `./core`). An ordinary message is sent, drawn and previewed as before.
- d8d0791: feat(plugin-chatbot): the chat draws a confirm card for a package removal (`packageRemoval`)
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  When the assistant proposes deleting a package, the pending action's result carries a `packageRemoval` plan, and the chat now lists what goes before you decide: each object with its record count (a draft object says it has no table, and an object whose records could not be counted says so rather than showing 0), the other items by type, the total, a line when the total leaves out uncounted objects, and either a line that the tables are dropped permanently and do not go to the recycle bin, or a line that the tables and their records are kept. Approve and Deny stay the decision; after approval the card says whether the package was removed or only partly removed. `@object-ui/plugin-chatbot` exports `detectPackageRemoval` and the `PackageRemoval` / `PackageRemovalObject` types, `ChatbotEnhanced` takes the card's label props (`packageRemoval*Label`), and `@object-ui/i18n` adds the `console.ai.packageRemoval*` strings in every language pack. Nothing existing changes.
- 60996d4: feat(ui): a chat answer shows how its numbers were computed, in a collapsed block that draws only the data tools' `source`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An assistant turn whose data tools answered a `source` block (`query_records`, `query_data`, `get_record`, `aggregate_data`, `visualize_data`) now ends with one collapsed "How this was computed" block, above its sources, in every process-visibility mode. Expanded, it lists per tool the object (its label, else its name), the filter (one row per condition with the filter builder's operator words, a condition on a lookup's record under its dotted path; a filter that is not a flat AND or OR of field conditions is shown as served, and no filter reads "All records"), the grouping fields, the aggregations (with the report's aggregate words), how many records the figures cover, and "Only records visible to you" for `scope: visible_to_you`. A turn with no source draws nothing new.
  
  The block reads a copy lifted member by member: `detectAnswerSource` (in `mapMessages`) sets the new optional `ChatbotEnhancedToolInvocation.answerSource`, read as cloud service-ai's `ResultSource` serves it. It never reads the tool's `result` or `args`, so no other part of a tool payload reaches it; the debug tool card and its raw payload are unchanged. A `source` without `object`, or with a drawn member that is not its shape, is not drawn. `orderBy`, `limit`, `related`, `latestPer` and `line` are not drawn. The type is local until the spec declares the object-query source.
  
  New keys `chatbot.answerSource.*` in every locale pack.
- 2715a09: feat(ui): a chat answer can link the list it counted, and a list link whose filter names a field the reader cannot filter on opens without it, with a notice
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An assistant answer can now name a list with a second fixed link form beside `/record/OBJECT/ID`: `/list/OBJECT`, optionally with `view=VIEW` and `uf__filter=` the percent-encoded Filter panel envelope `{"logic":"and"|"or","conditions":[{"field","operator","value"}…]}` (each condition one spec `ViewFilterRule`). The form is closed: any other query key, a repeated or empty one, a fragment, or a filter that is not that envelope keeps the default link-safety dialog. `ChatbotEnhanced` takes a new optional `onOpenList({ objectName, view?, filter? })`; without it a list link keeps the dialog. The Console's AI chat wires it: it resolves the object's app and builds `/apps/APP/OBJECT?view=…&uf__filter=…` from the parsed values, never forwarding the link's own query string.
  
  On the Console list, a link's `uf__filter` is now judged whole: if any condition names a field the object does not declare or the reader cannot read (once permissions are loaded), or one the spec's rule schema refuses, the list opens on the view's own filter, the address bar loses `uf__filter`, and a notice says why (new key `console.objectView.linkFilterRefused` in every locale). Before, only that condition was dropped, silently, so the list answered a wider (AND) or narrower (OR) question than the link asked. The reader's own stored filter keeps its per-condition drop.
- 6180c87: feat(spec): an AI pending action can be `held`: a member-confirmed write that a host policy holds for an approver outside the conversation is no longer recorded as `executed`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `PendingActionStatus` (`@objectstack/spec/contracts`) and its wire mirror `AiPendingActionStatusSchema` (`@objectstack/spec/api`) gain `held`, and `approvePendingAction` / `ApproveAiPendingActionResponseSchema.status` may answer `held`. It means the confirmation was accepted and the write waits on an approval outside the conversation: nothing has been written yet. Like `failed`, it is a 200. It is not a final state: the host that held the action writes `executed`, `rejected` or `failed` when that approval resolves.
  
  A consumer that switches on the approve outcome should handle `held` before treating a 200 as success. In `@object-ui/plugin-chatbot`, `useHitlInChat` records it as a new `ToolDecisionState` member, `{ state: 'held', decision: 'approved', result }`, and sends no continuation turn. The record-write card and the generic approval strip draw "Waiting for approval" for it, never success wording. `AiPendingActionsInbox` labels `held` rows and a held approve outcome the same way, instead of "Executed" or a failure. `@object-ui/i18n` adds `aiApprovals.statusHeld` in every locale.
- eca7cd2: feat(plugin-chatbot): the record-write card — ONE record the chat proposes and the user confirms, with 确认 / 打开完整表单 / 取消 (cloud#3565)
  
  Clause-②: no
  Metadata-protocol: none
  
  The cloud chat's `create_record` / `update_record` tools queue a HITL pending action in the user's name and answer the approval envelope plus the record: `{ status:'pending_approval', pendingActionId, recordWrite:{ operation, objectName, objectLabel, recordId?, label?, reason?, fields:[{ name, label, type, value, current? }], dropped } }`. The chat now draws that as a card instead of the generic Approve / Deny strip and the raw payload:
  
  - **New export** `detectRecordWrite(result)` (with the `RecordWrite` and `RecordWriteField` types), lifted onto `ChatbotEnhancedToolInvocation.recordWrite` by the live mapper beside `pendingActionId`. It reads the bare object, the persisted `{ type:'text', value }` wrapper and a JSON string; an envelope without the pending id or without a field to confirm is not a card.
  - **The card** (`data-testid="record-write"`): the create or update title with the object's label, the record's label and reason, every field as a labelled row — an update shows the stored value struck through, then →, then the proposed one — the fields the server left out and why, and three buttons. 确认 calls `onToolApprove(toolCallId, true)` (the pending action's dispatcher writes as the user); 取消 calls it with `false` and `recordWriteCancelReason`; 打开完整表单 calls it with `false` and `recordWriteOpenFormReason` FIRST, then the new `onOpenRecordForm(write)` prop, so a record saved in the form is never written a second time from the card (disabled where the host passes no handler). After a decision the card says written (with the record's link through `onOpenRecord`, read from the dispatcher's `{ status:'written', objectName, recordId, label }` result), cancelled, or the server's refusal.
  - **New props**: `onOpenRecordForm`, `recordWriteCreateTitle(objectLabel)`, `recordWriteUpdateTitle(objectLabel)`, `recordWriteConfirmLabel`, `recordWriteOpenFormLabel`, `recordWriteCancelLabel`, `recordWriteCancelReason`, `recordWriteOpenFormReason`, `recordWriteDroppedLabel`, `recordWriteSubmittingLabel`, `recordWriteWrittenLabel`, `recordWriteCancelledLabel`, all with English defaults.
  - **「清理示例数据」** rides the same seam: `detectSampleDataCleanup(result)` (with the `SampleDataCleanup` type) lifts `{ status:'pending_approval', pendingActionId, sampleDataCleanup:{ tables:[{ objectName, label, count }], total, absent, edited } }` onto `sampleDataCleanup`, and the chat draws the tables and counts (`data-testid="sample-data-cleanup"`, title from the new `sampleDataCleanupTitleLabel` prop) above the generic Approve / Deny strip, with the raw payload hidden. The card always says the removal cannot be undone (`sampleDataCleanupIrreversibleLabel`, default "Removed rows cannot be recovered." — there is no recycle bin until objectstack#3146), says how many recorded rows it does not list when `absent` is above 0 (`sampleDataCleanupAbsentLabel(count)`) and how many stay because someone edited them when `edited` is above 0 (`sampleDataCleanupEditedLabel(count)`; an envelope without `edited` reads as 0).
  - **`ToolDecisionState`** (widened, additive): every state may carry `decision: 'approved' | 'rejected'`, and an approved `success` may carry `result`, the dispatcher's answer. `useHitlInChat` sets both; the generic strip keeps reading `message` alone.
- 2c73e6a: fix(plugin-chatbot): read the Ask data tools' answer source through the published `ObjectQuerySourceSchema`
  
  Clause-②: no
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no metadata moved: the change is the reader of the AI data tools' result block and the TypeScript shape of the package's `AnswerSource` export, which now aliases the spec's existing `ObjectQuerySource`; no spec schema, stored row or authorable key changed, so there is nothing for `objectstack migrate meta` to rewrite, and the compiler reaches every TypeScript consumer at its own call site -->
  
  `detectAnswerSource` now lifts a data tool's `source` block with `ObjectQuerySourceSchema.safeParse` from `@objectstack/spec/ai`, the contract the producer serves, instead of its own member-by-member readers. A block the schema refuses (for example an `orderBy[].order` of `'ASC'`, an aggregation function the query dialect does not name, or a block without its `line`) is no block: the answer renders without the "How this was computed" panel, and nothing throws. A key the schema does not declare is stripped, so nothing else of the tool payload reaches the panel.
  
  The lifted copy is now the whole parsed block, the members the panel does not draw (`orderBy`, `limit`, `related`, `latestPer`, `line`) included, so a cached conversation lifts it again on reload.
  
  The parsers the `@object-ui/plugin-chatbot/core` entry re-exports (`detectPendingApproval`, `chartsFromParts`, `chartAnswerParts`) now live in their own module, so the console's first load no longer reaches the chat's message mapper or the schema it parses with. Both entries export the same names as before.
  
  **BREAKING** for TypeScript only: the package still exports the type under the name `AnswerSource`, now an alias of the spec's `ObjectQuerySource`, and its shape follows that contract. `scope` and `line` are required, `groupBy` and `aggregations` are optional, an aggregation's `function` is the query dialect's `AggregationFunction`, and `orderBy`, `limit`, `related` and `latestPer` are declared. Code that reads `groupBy` or `aggregations` as always present, or builds an `AnswerSource` without `scope` and `line`, stops compiling; the published runtime behaviour of every export is unchanged apart from the stricter reader above.
- e4fb808: fix(plugin-chatbot): a build turn with several `propose_blueprint` results draws one "Proposed plan" card, the newest
  
  Clause-②: no
  Metadata-protocol: none
  
  When the model called `propose_blueprint` more than once in one turn, `ChatbotEnhanced` drew a "Proposed plan" card for every result, each with its own "Build it" button, although the runtime builds only the newest plan. It now draws the newest plan of each turn as the card and the earlier plans of that turn as completed steps. A turn is everything after a user message up to the next one, read across messages, so the rule holds on the live stream (one message per turn) and on reloaded history, server or cache (one message per step). A plan from an earlier turn keeps its card. The new `supersededPlanIds` helper in `mapMessages.ts` holds the rule; it is not exported from the package entry.
- Updated dependencies [96b5dab]
- Updated dependencies [7da99b7]
- Updated dependencies [85d9264]
- Updated dependencies [3214615]
- Updated dependencies [d0512c2]
- Updated dependencies [4261169]
- Updated dependencies [8fefefd]
- Updated dependencies [b5fd350]
- Updated dependencies [ac5d0ce]
- Updated dependencies [2cf269f]
- Updated dependencies [604a2b3]
- Updated dependencies [e396095]
- Updated dependencies [f810c34]
- Updated dependencies [7a5f73e]
- Updated dependencies [2e33533]
- Updated dependencies [2a32bd4]
- Updated dependencies [ba875d2]
- Updated dependencies [bb61872]
- Updated dependencies [4211f50]
- Updated dependencies [a1d243e]
- Updated dependencies [7d0b47c]
- Updated dependencies [9728ab1]
- Updated dependencies [8aa2e91]
- Updated dependencies [c17719d]
- Updated dependencies [b90a6f7]
- Updated dependencies [e8dc483]
- Updated dependencies [bcdb1db]
- Updated dependencies [9ebca94]
- Updated dependencies [1e6f542]
- Updated dependencies [140d8ce]
- Updated dependencies [699ebd8]
- Updated dependencies [b379262]
- Updated dependencies [7945a3b]
- Updated dependencies [4c2cd29]
- Updated dependencies [4be8a2e]
- Updated dependencies [471add3]
- Updated dependencies [b5eb61d]
- Updated dependencies [97e4249]
- Updated dependencies [9037b13]
- Updated dependencies [c2be734]
- Updated dependencies [e3b56b2]
- Updated dependencies [9049be2]
- Updated dependencies [a52761f]
- Updated dependencies [6db9198]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
- Updated dependencies [f3a52d3]
- Updated dependencies [d59a1eb]
- Updated dependencies [af3451b]
- Updated dependencies [3a27208]
- Updated dependencies [f0ad1f7]
- Updated dependencies [03be565]
- Updated dependencies [7e9fa4b]
- Updated dependencies [bc8945f]
- Updated dependencies [42afac7]
- Updated dependencies [0c666c3]
- Updated dependencies [38717d3]
- Updated dependencies [a9fb14b]
- Updated dependencies [6f095b9]
- Updated dependencies [ac890f5]
- Updated dependencies [5f80129]
- Updated dependencies [0c7e95a]
- Updated dependencies [aa57c76]
- Updated dependencies [fc869c2]
- Updated dependencies [fef212b]
- Updated dependencies [c8e6d38]
- Updated dependencies [d99cd3b]
- Updated dependencies [dc51811]
- Updated dependencies [b77c160]
- Updated dependencies [09720e2]
- Updated dependencies [b6caa14]
- Updated dependencies [a77c2e9]
- Updated dependencies [25fea77]
- Updated dependencies [ea5807e]
- Updated dependencies [d3f23d2]
- Updated dependencies [ff12aed]
- Updated dependencies [6c48d48]
- Updated dependencies [3da9a4c]
- Updated dependencies [4be9734]
- Updated dependencies [bff5ba2]
- Updated dependencies [bb86ff9]
- Updated dependencies [31260ca]
- Updated dependencies [ef2ad31]
- Updated dependencies [2046d21]
- Updated dependencies [18870c9]
- Updated dependencies [243eba1]
- Updated dependencies [fa9c0aa]
- Updated dependencies [fd749a4]
- Updated dependencies [d9d42d4]
- Updated dependencies [6a70821]
- Updated dependencies [9d939c5]
- Updated dependencies [d4a8439]
- Updated dependencies [69c7cd6]
- Updated dependencies [25e1c1a]
- Updated dependencies [6a8f415]
- Updated dependencies [56cac5e]
- Updated dependencies [47226e6]
- Updated dependencies [c7d1367]
- Updated dependencies [f5aaa0b]
- Updated dependencies [0005fec]
- Updated dependencies [2d6402c]
- Updated dependencies [77c203a]
- Updated dependencies [8293c74]
- Updated dependencies [648089d]
- Updated dependencies [10ecafd]
- Updated dependencies [b6f4c0e]
- Updated dependencies [b4f4781]
- Updated dependencies [042efb7]
- Updated dependencies [48231b0]
- Updated dependencies [0d54279]
- Updated dependencies [8e5fabe]
- Updated dependencies [ac56acf]
- Updated dependencies [a91409c]
- Updated dependencies [ab12a3b]
- Updated dependencies [2b35374]
- Updated dependencies [29702d5]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [7b10a30]
- Updated dependencies [8b0fbb8]
- Updated dependencies [4dde0ae]
- Updated dependencies [590724f]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [b55d6ab]
- Updated dependencies [aad1603]
- Updated dependencies [ad2393f]
- Updated dependencies [5bca14f]
- Updated dependencies [a058413]
- Updated dependencies [7145bf3]
- Updated dependencies [55d9dd4]
- Updated dependencies [af8aab1]
- Updated dependencies [062236c]
- Updated dependencies [a59d00a]
- Updated dependencies [4bf9a2d]
- Updated dependencies [d996c38]
- Updated dependencies [0c9aa82]
- Updated dependencies [49c8568]
- Updated dependencies [47c457b]
- Updated dependencies [4564d6f]
- Updated dependencies [f2ea193]
- Updated dependencies [5268f50]
- Updated dependencies [5268f50]
- Updated dependencies [7b2e557]
- Updated dependencies [115a43a]
- Updated dependencies [a30c4f4]
- Updated dependencies [0cba0ce]
- Updated dependencies [c893b3d]
- Updated dependencies [677d542]
- Updated dependencies [9bdeed2]
- Updated dependencies [c1da957]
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
- Updated dependencies [b631573]
- Updated dependencies [78d4fe9]
- Updated dependencies [78eb352]
- Updated dependencies [a0b40f2]
- Updated dependencies [6ddf827]
- Updated dependencies [d9d3eb7]
- Updated dependencies [2ce2646]
- Updated dependencies [bd1b768]
- Updated dependencies [468e0c1]
- Updated dependencies [6106b73]
- Updated dependencies [0f920b9]
- Updated dependencies [0f920b9]
- Updated dependencies [33bc8ae]
- Updated dependencies [ed4b832]
- Updated dependencies [b70d9aa]
- Updated dependencies [1c66988]
- Updated dependencies [584f7b8]
- Updated dependencies [065bba7]
- Updated dependencies [d8d0791]
- Updated dependencies [66b17a3]
- Updated dependencies [f5e23e2]
- Updated dependencies [a1afbb9]
- Updated dependencies [150f740]
- Updated dependencies [42eb126]
- Updated dependencies [3f61e4f]
- Updated dependencies [8cf1fd0]
- Updated dependencies [51992df]
- Updated dependencies [a5cb4f1]
- Updated dependencies [3c1eb63]
- Updated dependencies [d57be87]
- Updated dependencies [2b752f1]
- Updated dependencies [c0068ed]
- Updated dependencies [7fe019f]
- Updated dependencies [1f37085]
- Updated dependencies [534a287]
- Updated dependencies [71d094c]
- Updated dependencies [8b16445]
- Updated dependencies [9a63ecb]
- Updated dependencies [8c75f83]
- Updated dependencies [3aa0b42]
- Updated dependencies [82e6da1]
- Updated dependencies [acfc86c]
- Updated dependencies [eff90af]
- Updated dependencies [18ed2db]
- Updated dependencies [39aa3f6]
- Updated dependencies [ce965cf]
- Updated dependencies [f88ca70]
- Updated dependencies [f67f3b3]
- Updated dependencies [76e4c2c]
- Updated dependencies [1ff1d45]
- Updated dependencies [47bc621]
- Updated dependencies [efbe1a0]
- Updated dependencies [2c6b936]
- Updated dependencies [46ec2ec]
- Updated dependencies [2d1a76b]
- Updated dependencies [3b7219e]
- Updated dependencies [e728d7a]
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
- Updated dependencies [6be71ab]
- Updated dependencies [c8223fb]
- Updated dependencies [3224545]
- Updated dependencies [26d30d7]
- Updated dependencies [3684d18]
- Updated dependencies [3684d18]
- Updated dependencies [ac8fede]
- Updated dependencies [60996d4]
- Updated dependencies [2715a09]
- Updated dependencies [6180c87]
- Updated dependencies [bc41e01]
- Updated dependencies [52ffd5a]
- Updated dependencies [f6b8985]
- Updated dependencies [93ff5dd]
- Updated dependencies [c7dd505]
- Updated dependencies [016ec88]
- Updated dependencies [94019a6]
- Updated dependencies [60f8149]
- Updated dependencies [01559b8]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
- Updated dependencies [7d4fcb6]
- Updated dependencies [4c928f5]
- Updated dependencies [171cf6d]
- Updated dependencies [f75466c]
- Updated dependencies [a127a45]
- Updated dependencies [49bc3be]
- Updated dependencies [ff04ad8]
- Updated dependencies [36b216b]
- Updated dependencies [84aabea]
- Updated dependencies [b96d492]
- Updated dependencies [ed95466]
- Updated dependencies [91d88ec]
- Updated dependencies [f714b0a]
- Updated dependencies [ba8e993]
- Updated dependencies [0a81d2a]
- Updated dependencies [1368536]
- Updated dependencies [cc8c4b0]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [de6d893]
- Updated dependencies [33c3b5e]
- Updated dependencies [326453e]
- Updated dependencies [f1d1f6c]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [4820ea2]
- Updated dependencies [e336a33]
- Updated dependencies [4d9ac62]
- Updated dependencies [e47da23]
- Updated dependencies [c04aa29]
- Updated dependencies [f0f729e]
- Updated dependencies [1af8253]
- Updated dependencies [c4b6160]
- Updated dependencies [be0c0a2]
- Updated dependencies [c54d60c]
- Updated dependencies [8a3eeef]
- Updated dependencies [101adaf]
- Updated dependencies [6219588]
- Updated dependencies [6cec006]
- Updated dependencies [245afc1]
- Updated dependencies [ee230a2]
- Updated dependencies [a888c5c]
- Updated dependencies [967822a]
- Updated dependencies [9ae8291]
- Updated dependencies [fa1134c]
- Updated dependencies [4f1de9f]
- Updated dependencies [8c77203]
- Updated dependencies [386891e]
- Updated dependencies [d094752]
- Updated dependencies [6aa95dc]
- Updated dependencies [6cde924]
- Updated dependencies [9891065]
- Updated dependencies [870ce55]
- Updated dependencies [5b1fe45]
- Updated dependencies [c54a23d]
- Updated dependencies [9af0766]
- Updated dependencies [fd63747]
- Updated dependencies [1a6c330]
- Updated dependencies [1ff2c7f]
- Updated dependencies [8ce5827]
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
- Updated dependencies [f84205b]
- Updated dependencies [d0fbe11]
- Updated dependencies [eca7cd2]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [cf4b9bf]
- Updated dependencies [614e831]
- Updated dependencies [767f110]
- Updated dependencies [767f110]
- Updated dependencies [341448e]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [6303e74]
- Updated dependencies [e1dac19]
- Updated dependencies [136eba4]
- Updated dependencies [44a030b]
- Updated dependencies [21510bb]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [6ffe37e]
- Updated dependencies [63a470a]
- Updated dependencies [b463ec6]
  - @object-ui/components@18.4.0
  - @object-ui/core@18.4.0
  - @object-ui/react@18.4.0
  - @object-ui/types@18.4.0
  - @object-ui/i18n@18.4.0
  - @objectstack/spec@18.4.0

## 18.3.0

### Patch Changes

- 9f76037: fix(plugin-chatbot): an assistant answer's chart is still there after a reload
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The live stream draws a chart from a transient `data-chart` part that the server never stores, so a reloaded answer used to come back as text only. The `visualize_data` tool result is stored, and its `chart` key holds the same descriptor the part carried. The chat now reads it back:
  
  - **Server history.** A stored message with no `data-chart` part takes its charts from its `visualize_data` results, each placed where its tool part sat among the text. The chart has the same title, series labels and rows as the live one. The result's top-level `rows`, a preview cut for the model's narration, are never drawn. A result stored before the producer wrote `chart` gets no chart, and nothing is rebuilt from its other keys.
  - **API mode.** `useObjectChat` rebuilds a hydrated message's `charts` into the store as `data-chart` parts between the text runs they sat between, so the chart keeps its place after the round trip. A live message that carries both the part and the result still draws the chart once.
  - **New exports** on the package root and `@object-ui/plugin-chatbot/core`: `chartsFromParts(parts)` returns a stored message's charts with their `textOffset`, and `chartAnswerParts(content, charts)` is its inverse (text runs with `data-chart` parts between them), plus the `ChartAnswerPart` type. The console uses both to restore charts from server history and from its message cache.
- 3cc4563: feat(studio): the right slot counts the copilot's items awaiting confirmation, 「AI 副驾 · N 项待确认」
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Studio's right slot used to say only that "a plan awaits your approval", and only for a build plan. The copilot's change plan (the 「修改方案 · N 项」 card it proposes for an app that already exists) did not light it at all. Now:
  
  - **The count.** The copilot tab of the slot's 属性 | AI 副驾 header carries a badge with the number of items awaiting confirmation, and while the properties show, the folded copilot strip at the slot's foot reads 「AI 副驾 · N 项待确认 · 回到对话 →」 (en: "AI copilot · N awaiting your approval"). The number is the rows of the newest change plan, or 1 for a build plan. The badge and the strip go away the moment the author clicks 存为草稿 / Confirm or Build it, or the change lands.
  - **A change plan is a proposal.** The chat's reading of "the newest proposal still waits for the user" now includes a change plan whose card still offers its confirm button, not only a build plan whose card offers "Build it". The console's chat launchers (the FAB and the ChatDock edge launcher) therefore also show their waiting marker while a change plan awaits confirmation.
  
  `@object-ui/plugin-chatbot`: the `onPlanApprovalPendingChange` prop on `ChatbotEnhancedProps` now receives a second argument, `count: number` (the items the newest proposal asks the user to confirm; 0 when nothing is pending), and it fires when either value changes. A host that reads only the first argument is unaffected. The boolean now also reads `true` for a pending change plan (see above).
  
  `@object-ui/i18n`: the `studio` namespace gains `engine.studio.slot.pendingCount` (en and zh, interpolates `count`). No key is removed or renamed; `engine.studio.slot.planPending` stays in the table.
- 4daad78: docs: the README's Contributing Guide and Roadmap links point at the ObjectStack repository (objectstack#26080)
  
  Every package README linked its "Contributing Guide" and "Roadmap" to `CONTRIBUTING.md` and `ROADMAP.md` in the archived `objectstack-ai/objectui` repository. Those documents now live at the root of `objectstack-ai/objectstack`, which is where the links point; the `@object-ui/console` README's roadmap links move there too. No code, export or behaviour changes.
  
  Clause-②: no
  Metadata-protocol: none
- a89074a: fix(app-shell,plugin-chatbot,i18n): the AI build page's preview header names the app by its label and says what the build card says about publishing; the progress panel shows labels
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Preview header.** The Live Canvas header named the app by its machine name and said "unlisted until published" (「未发布 · 仅自己可见」) for any materialized build, even one the build card beside it called live, and never changed. It now reads the build card's own answer: the label the card names the app by (`checklist.app.label`, else the build's label) and whether the card says the app is live. A live build reads "Live app — LABEL" (「运行预览 · LABEL」), and the header follows the card when the build is published. A materialized build the card does not call live keeps the unlisted note.
  - **`ChatbotEnhanced`.** New optional prop `onBuildResult({ appName, label, live })`, fired by a build card when it has an app and again when its label or live state changes. Additive; hosts that do not pass it see no change.
  - **Listed materialized builds are live.** A build envelope that says `materialized: true` and `appHidden: false` (the app is already listed, ADR-0045 publish = live and visible) now reads "Built and live" on the card. The draft review carries `appHidden` when the envelope says it.
  - **Progress items.** `ChatBuildProgress.items` entries gain an optional `label`; the panel shows it in place of the machine name, and falls back to the name when a frame carries none.
  - **Footnote.** The finished card's posture line names Publish in the chat instead of Studio, in every shipped locale.
  - **i18n.** New key `console.ai.liveCanvasLive` in every locale; `chatbot.build.draftPosture` reworded.
- 7600209: fix(plugin-chatbot): a draft card's Publish (N) refreshes after a publish it did not run
  
  Clause-②: no
  Metadata-protocol: none
  
  The assistant's draft tool card read its package's pending-draft count once per tool call and re-read it only after its own publish or discard. A publish from the chat banner (or Studio) left the card showing 发布 (N) with the old count. `ChatbotEnhanced` takes a new optional `subscribeMetadataRefresh` prop, the host's live-metadata pulse: on every pulse each draft card re-reads its package's count through `fetchPendingDraftCount`, and a count of 0 draws Published. The Console's AI chat page passes the assistant bus's `subscribeMetadataRefresh`. Hosts that pass nothing keep today's behaviour.
  
  What to do: nothing. A custom host that wires `fetchPendingDraftCount` can pass its own pulse subscriber to get the same refresh.
- 7587fd4: docs(ui): package homepages and README links point at objectstack.ai/docs; objectui.org is retired
  
  Clause-②: no
  Metadata-protocol: none
  
  The ObjectUI documentation site at objectui.org is retired. Its pages now live in the ObjectStack docs, mostly under [User Interface](https://objectstack.ai/docs/frontend). Every `@object-ui/*` package's `homepage` and README links now go to the matching page there, and the old objectui.org addresses answer with a permanent redirect to the same page. The `description` fields spell the product name "ObjectUI". The `@objectstack/skills` bundle's ObjectUI skill links to the same pages. Nothing else changes in what these packages ship.
- 7614f8f: fix(plugin-chatbot): the AI build progress panel names its dataset and permission groups
  
  Clause-②: no
  Metadata-protocol: none
  
  During an AI build the progress panel heads each group of staged artifacts with a translated name. Two groups, datasets and permissions, had no name in the language packs, so the panel printed their raw type ids (`dataset`, `permission`) in the middle of an otherwise translated list. They now read 「数据集」/「权限」 in Chinese and `Datasets` / `Permissions` in English, with the matching word in every other shipped locale. An artifact type the panel has no name for is now headed by a neutral `Other` (「其他」) instead of its type id. `@object-ui/i18n` gains the three `chatbot.build.group` keys (`dataset`, `permission`, `other`) in all ten locales.
- a552e86: fix(plugin-chatbot): a plan that overlaps an existing app asks whether to extend it or build a new one, instead of offering Build it
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  When `propose_blueprint` finds that the plan overlaps an app the user already has, its result carries `decision: 'iterate_or_new'` and the overlapping app in `existingAppOverlap`. The chat used to draw that result as an ordinary plan card with a "Build it" button, so one click could build a duplicate of the existing app.
  
  - **The question.** `detectProposedPlan` lifts the decision as `ProposedPlan.iterateOrNew`, with the app's `name` and `label` from `existingAppOverlap`. The plan card keeps its rows and, in place of "Build it" / "Adjust", asks whether to keep improving that app or build a separate one. Each of the two choices sends its answer as a chat message. A result that names no object still gets the question, never the fallback "Build it" card; an overlap that names no app gets the question without a name and a reply hint.
  - **The answers follow the conversation.** `ChatbotEnhanced` takes two new optional props, `planExtendExistingMessage(app)` and `planBuildNewAppMessage`. The console resolves both by the conversation's language, like the plan card's other outbound messages (`console.ai.planExtendExistingMessage` and `console.ai.planBuildNewAppMessage`, in the `en` and `zh` packs only). Neither reads as approval to the confirm gate.
  - **After a reload.** Server history re-parses the stored result. The message cache now writes `decision` and `existingAppOverlap` back into its compact plan envelope, so a cache-fallback reload asks the question too.
  - **Labels.** `chatbot.plan.iterateOrNew.*` (question, choices, reply hint) in all ten packs.
- Updated dependencies [ea025d3]
- Updated dependencies [0ea90c7]
- Updated dependencies [dbf7e04]
- Updated dependencies [2302b92]
- Updated dependencies [a9f654e]
- Updated dependencies [b49b752]
- Updated dependencies [3e195be]
- Updated dependencies [7990fb0]
- Updated dependencies [3bfb357]
- Updated dependencies [f486e9c]
- Updated dependencies [3eeb81d]
- Updated dependencies [8a12a17]
- Updated dependencies [4d8095b]
- Updated dependencies [8a12a17]
- Updated dependencies [8a12a17]
- Updated dependencies [c59b1bf]
- Updated dependencies [8a12a17]
- Updated dependencies [4b59358]
- Updated dependencies [f708cf2]
- Updated dependencies [4485536]
- Updated dependencies [500bc9d]
- Updated dependencies [94e29cd]
- Updated dependencies [49b5059]
- Updated dependencies [9ff8154]
- Updated dependencies [6e5f909]
- Updated dependencies [d8a9cc5]
- Updated dependencies [b53d9f3]
- Updated dependencies [a260556]
- Updated dependencies [8eeb3b3]
- Updated dependencies [607d3bb]
- Updated dependencies [3cc4563]
- Updated dependencies [4daad78]
- Updated dependencies [4f05de4]
- Updated dependencies [95f818d]
- Updated dependencies [b3f7344]
- Updated dependencies [d90657b]
- Updated dependencies [ff26bc4]
- Updated dependencies [21a13f1]
- Updated dependencies [c8ed4c9]
- Updated dependencies [c68869c]
- Updated dependencies [162f668]
- Updated dependencies [43714ca]
- Updated dependencies [63e3873]
- Updated dependencies [9bf6598]
- Updated dependencies [a89074a]
- Updated dependencies [319d6fa]
- Updated dependencies [d9bf777]
- Updated dependencies [bb91ae8]
- Updated dependencies [47b6392]
- Updated dependencies [8222fa8]
- Updated dependencies [785a7c3]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [6866e2e]
- Updated dependencies [a90163d]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [dc9d1ff]
- Updated dependencies [74db43e]
- Updated dependencies [13e85be]
- Updated dependencies [13dc413]
- Updated dependencies [a20824f]
- Updated dependencies [eab4bba]
- Updated dependencies [bd504f5]
- Updated dependencies [38490db]
- Updated dependencies [e438a55]
- Updated dependencies [2205863]
- Updated dependencies [a122269]
- Updated dependencies [9fab076]
- Updated dependencies [74801d1]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [34c2407]
- Updated dependencies [7414fc8]
- Updated dependencies [031d97a]
- Updated dependencies [0c47e87]
- Updated dependencies [e01edb2]
- Updated dependencies [da46b2a]
- Updated dependencies [aeb9cf0]
- Updated dependencies [f79fa74]
- Updated dependencies [b358e79]
- Updated dependencies [5374967]
- Updated dependencies [8a218fc]
- Updated dependencies [1539aad]
- Updated dependencies [e1bfde3]
- Updated dependencies [cdd9f0a]
- Updated dependencies [fc92c62]
- Updated dependencies [3fe9d25]
- Updated dependencies [e9e344a]
- Updated dependencies [5ec398d]
- Updated dependencies [a8ee8a2]
- Updated dependencies [ee2aaf0]
- Updated dependencies [7eb613c]
- Updated dependencies [1986d25]
- Updated dependencies [2ecf6a7]
- Updated dependencies [fbe344b]
- Updated dependencies [8074feb]
- Updated dependencies [354dfcd]
- Updated dependencies [d887aa9]
- Updated dependencies [39fd5fb]
- Updated dependencies [4049efa]
- Updated dependencies [2d05cd4]
- Updated dependencies [5866877]
- Updated dependencies [ff648d7]
- Updated dependencies [27e4d65]
- Updated dependencies [2fe4a74]
- Updated dependencies [6aba7cb]
- Updated dependencies [0892156]
- Updated dependencies [81b4599]
- Updated dependencies [d7df639]
- Updated dependencies [c13ef04]
- Updated dependencies [6eaf404]
- Updated dependencies [79ed6f7]
- Updated dependencies [40320f1]
- Updated dependencies [49d652e]
- Updated dependencies [0fb0dda]
- Updated dependencies [0fb0dda]
- Updated dependencies [69df290]
- Updated dependencies [e3470ed]
- Updated dependencies [9ac5ae5]
- Updated dependencies [c082af6]
- Updated dependencies [9dacccf]
- Updated dependencies [6dbff8e]
- Updated dependencies [829fcf2]
- Updated dependencies [fd73f2b]
- Updated dependencies [eef8373]
- Updated dependencies [ee29ac3]
- Updated dependencies [c63ce2a]
- Updated dependencies [12b5aec]
- Updated dependencies [8b1740a]
- Updated dependencies [b88519e]
- Updated dependencies [e5b5c5b]
- Updated dependencies [ec66ac0]
- Updated dependencies [10f27b6]
- Updated dependencies [fe9e856]
- Updated dependencies [d4ff1a0]
- Updated dependencies [ae16687]
- Updated dependencies [b5e4ce6]
- Updated dependencies [7587fd4]
- Updated dependencies [efdf11a]
- Updated dependencies [2655ebd]
- Updated dependencies [14e9685]
- Updated dependencies [48bffe3]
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
- Updated dependencies [6abcb72]
- Updated dependencies [7735d1d]
- Updated dependencies [0c8c27e]
- Updated dependencies [273137d]
- Updated dependencies [9c51314]
- Updated dependencies [86edcaf]
- Updated dependencies [16d151b]
- Updated dependencies [10755db]
- Updated dependencies [ad3a640]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [f0857d2]
- Updated dependencies [6b125a7]
- Updated dependencies [49a078e]
- Updated dependencies [062a232]
- Updated dependencies [7f80732]
- Updated dependencies [d770b15]
- Updated dependencies [ad2c286]
- Updated dependencies [9462d8a]
- Updated dependencies [4fa4f2c]
- Updated dependencies [b223072]
- Updated dependencies [76b4ae4]
- Updated dependencies [7614f8f]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [03069ca]
- Updated dependencies [4c5023a]
- Updated dependencies [c63e998]
- Updated dependencies [34dc09b]
- Updated dependencies [fbb8bec]
- Updated dependencies [c47f5eb]
- Updated dependencies [aad9ad5]
- Updated dependencies [a552e86]
- Updated dependencies [efa2915]
- Updated dependencies [aa874c8]
- Updated dependencies [e7dda2c]
- Updated dependencies [9ab75ee]
- Updated dependencies [144702c]
- Updated dependencies [9324232]
- Updated dependencies [e0aed00]
- Updated dependencies [0561a98]
- Updated dependencies [4278c3b]
- Updated dependencies [e35db83]
- Updated dependencies [af6ca00]
- Updated dependencies [0ac6dab]
- Updated dependencies [9e4f1cf]
- Updated dependencies [5da3a8c]
- Updated dependencies [75ecaf4]
- Updated dependencies [f40b777]
- Updated dependencies [d07e8d1]
- Updated dependencies [637cfc6]
- Updated dependencies [72b08ee]
- Updated dependencies [3d2da4f]
- Updated dependencies [ad030d8]
- Updated dependencies [bf74607]
- Updated dependencies [3d2da4f]
- Updated dependencies [55a1feb]
- Updated dependencies [bf658d1]
- Updated dependencies [bf658d1]
- Updated dependencies [bf658d1]
- Updated dependencies [a7af1c1]
- Updated dependencies [3702be4]
- Updated dependencies [022e2d0]
- Updated dependencies [c1b52de]
- Updated dependencies [277275a]
- Updated dependencies [4a5396b]
- Updated dependencies [9d29223]
- Updated dependencies [7538f27]
- Updated dependencies [8a1f467]
- Updated dependencies [21c4bdd]
- Updated dependencies [2c683cf]
- Updated dependencies [5c083e8]
- Updated dependencies [86c9d53]
- Updated dependencies [bfdaba4]
- Updated dependencies [a5d7098]
- Updated dependencies [8441a01]
- Updated dependencies [0027c4a]
- Updated dependencies [0027c4a]
- Updated dependencies [c5d51f0]
- Updated dependencies [684f2f6]
- Updated dependencies [869fa76]
- Updated dependencies [74aae1e]
- Updated dependencies [2b4b970]
- Updated dependencies [e063a87]
- Updated dependencies [7811c3f]
- Updated dependencies [946395d]
- Updated dependencies [755e285]
- Updated dependencies [07585bf]
- Updated dependencies [2695de7]
- Updated dependencies [0a4b0fb]
- Updated dependencies [b373263]
- Updated dependencies [d3b0a40]
- Updated dependencies [5e1342a]
- Updated dependencies [a68430a]
- Updated dependencies [6da8c3c]
- Updated dependencies [fec60e0]
- Updated dependencies [c0f9fdb]
- Updated dependencies [2e20454]
- Updated dependencies [88d6020]
- Updated dependencies [1ea3fe9]
- Updated dependencies [3e0fd7a]
- Updated dependencies [f552fa8]
- Updated dependencies [b339465]
- Updated dependencies [dc4755c]
- Updated dependencies [4793aa4]
- Updated dependencies [25b8ef3]
- Updated dependencies [4799600]
- Updated dependencies [3a054cb]
- Updated dependencies [f934a41]
- Updated dependencies [0c64014]
- Updated dependencies [13d85bb]
- Updated dependencies [a7bdac4]
- Updated dependencies [a7bdac4]
- Updated dependencies [c3842ac]
- Updated dependencies [916531a]
- Updated dependencies [916531a]
- Updated dependencies [7e3822c]
- Updated dependencies [f91ab5a]
- Updated dependencies [7e3822c]
- Updated dependencies [3cc45cc]
- Updated dependencies [3a2f4c0]
- Updated dependencies [5b7dbb8]
- Updated dependencies [8d36669]
- Updated dependencies [3ba5206]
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
- Updated dependencies [9f13ee8]
- Updated dependencies [b357250]
- Updated dependencies [75c2658]
- Updated dependencies [35f2055]
- Updated dependencies [fb4e0bb]
- Updated dependencies [7d846b5]
- Updated dependencies [fc5d509]
- Updated dependencies [71de060]
- Updated dependencies [0afb1b2]
- Updated dependencies [6fd87b7]
- Updated dependencies [d359857]
- Updated dependencies [3238750]
- Updated dependencies [86dc686]
- Updated dependencies [f23e051]
- Updated dependencies [aaa5c1d]
- Updated dependencies [bed8306]
- Updated dependencies [04c8930]
- Updated dependencies [91e4652]
- Updated dependencies [001c04b]
- Updated dependencies [ef777b8]
- Updated dependencies [be25e2d]
- Updated dependencies [8ce974c]
- Updated dependencies [2d3aa8c]
- Updated dependencies [85a1b9d]
- Updated dependencies [361ea24]
- Updated dependencies [ba5c754]
- Updated dependencies [be646ed]
- Updated dependencies [0fd2d08]
- Updated dependencies [69c39b1]
- Updated dependencies [488b3ed]
- Updated dependencies [501c864]
- Updated dependencies [7eda096]
- Updated dependencies [ea1751b]
- Updated dependencies [3fd4d6b]
- Updated dependencies [a00f335]
- Updated dependencies [b1e1dcf]
- Updated dependencies [700ec85]
- Updated dependencies [8bceb6a]
- Updated dependencies [9da2f4b]
- Updated dependencies [8771726]
- Updated dependencies [ef0f6a1]
- Updated dependencies [9eaa209]
- Updated dependencies [ac09e7b]
- Updated dependencies [768ec4b]
- Updated dependencies [4bc963c]
- Updated dependencies [ba0084e]
- Updated dependencies [a8d2fd7]
- Updated dependencies [462935d]
- Updated dependencies [0ecc2c4]
- Updated dependencies [d6e0967]
- Updated dependencies [519089e]
- Updated dependencies [16e7a80]
- Updated dependencies [bede9de]
- Updated dependencies [044d201]
- Updated dependencies [12333ba]
- Updated dependencies [82b29fe]
- Updated dependencies [e7a6cc7]
- Updated dependencies [e7a6cc7]
- Updated dependencies [8c3f9d9]
- Updated dependencies [4d278c9]
- Updated dependencies [76bf6c5]
- Updated dependencies [76bf6c5]
- Updated dependencies [1a95c74]
- Updated dependencies [d5da45b]
- Updated dependencies [5114b0e]
- Updated dependencies [3694d3b]
- Updated dependencies [d62d973]
- Updated dependencies [e62dcc5]
- Updated dependencies [5e879ea]
- Updated dependencies [1404938]
- Updated dependencies [9182ff6]
- Updated dependencies [272fec0]
- Updated dependencies [693e100]
- Updated dependencies [7253344]
- Updated dependencies [da6f0ce]
- Updated dependencies [0c1829a]
- Updated dependencies [7fa9873]
- Updated dependencies [bc02a77]
- Updated dependencies [0aaad18]
- Updated dependencies [67103cc]
- Updated dependencies [36fa4ff]
- Updated dependencies [c594e1c]
- Updated dependencies [e170d42]
- Updated dependencies [f5a400a]
- Updated dependencies [7b293c4]
- Updated dependencies [3fb74b6]
- Updated dependencies [d3175d5]
- Updated dependencies [70aa4c7]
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
- Updated dependencies [794e71c]
- Updated dependencies [2081a5e]
- Updated dependencies [892eb66]
- Updated dependencies [2cba2eb]
- Updated dependencies [839aae5]
- Updated dependencies [bf03ebb]
- Updated dependencies [2c3574c]
- Updated dependencies [1335c6b]
- Updated dependencies [bdb19ca]
- Updated dependencies [d8c611d]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [946a173]
- Updated dependencies [c88467d]
- Updated dependencies [2ac698b]
- Updated dependencies [462b4f9]
- Updated dependencies [138dacf]
- Updated dependencies [7f4258f]
- Updated dependencies [1ac1c24]
- Updated dependencies [97ca257]
- Updated dependencies [b889c40]
- Updated dependencies [104cd1a]
- Updated dependencies [f1d795b]
- Updated dependencies [b3d1415]
- Updated dependencies [ea150b7]
- Updated dependencies [636432c]
- Updated dependencies [078e581]
- Updated dependencies [18e4ac1]
- Updated dependencies [51058ef]
- Updated dependencies [8c93af7]
- Updated dependencies [f125ce4]
- Updated dependencies [b16ee8b]
- Updated dependencies [bbfccbd]
- Updated dependencies [86d0a8c]
- Updated dependencies [d089dac]
- Updated dependencies [3557366]
- Updated dependencies [29c70ca]
- Updated dependencies [b5e7ba5]
- Updated dependencies [1e4841a]
- Updated dependencies [38a278b]
- Updated dependencies [bb82da1]
- Updated dependencies [85ea12f]
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [eed73a3]
- Updated dependencies [46e2400]
- Updated dependencies [6dda0ce]
- Updated dependencies [b95b1ef]
- Updated dependencies [d8b7ef4]
- Updated dependencies [276ca30]
- Updated dependencies [2771575]
- Updated dependencies [57cde8c]
- Updated dependencies [0e0ddac]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [20f052d]
- Updated dependencies [f2bf293]
- Updated dependencies [32b9c6b]
- Updated dependencies [9467a1b]
- Updated dependencies [5780fa4]
- Updated dependencies [4e0ff3e]
- Updated dependencies [e5a24dd]
- Updated dependencies [8b65633]
- Updated dependencies [c268b72]
- Updated dependencies [2f380dd]
- Updated dependencies [d68d129]
- Updated dependencies [28d0dbb]
- Updated dependencies [5651647]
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
- Updated dependencies [ec2f5d5]
- Updated dependencies [2c881fb]
- Updated dependencies [1bdf674]
- Updated dependencies [86d36e9]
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
- Updated dependencies [3ab9136]
- Updated dependencies [a81b7cb]
- Updated dependencies [eeb3117]
- Updated dependencies [a5fcd06]
- Updated dependencies [56076fd]
- Updated dependencies [fdb9a07]
- Updated dependencies [57958aa]
- Updated dependencies [59775a0]
- Updated dependencies [cd65eb7]
- Updated dependencies [744211f]
- Updated dependencies [87956dc]
- Updated dependencies [3482f3d]
- Updated dependencies [a6a369e]
- Updated dependencies [9dd93d0]
- Updated dependencies [0b2b309]
- Updated dependencies [5c4e752]
- Updated dependencies [4ab2e7e]
- Updated dependencies [589049b]
- Updated dependencies [10e4a77]
- Updated dependencies [d0f308c]
- Updated dependencies [7f328cd]
- Updated dependencies [69dbb3c]
- Updated dependencies [e9e31e9]
- Updated dependencies [4dc41e6]
- Updated dependencies [eb05ea2]
- Updated dependencies [aeeb13f]
- Updated dependencies [4985dde]
- Updated dependencies [a7e6e07]
- Updated dependencies [55a4898]
- Updated dependencies [b62463f]
- Updated dependencies [f87239a]
- Updated dependencies [2ae8c89]
- Updated dependencies [a4daa85]
- Updated dependencies [72877bc]
- Updated dependencies [99c0696]
- Updated dependencies [b64980a]
- Updated dependencies [2a0f0b7]
- Updated dependencies [bbb98c4]
- Updated dependencies [118bee4]
- Updated dependencies [1bb9536]
- Updated dependencies [2bf71ce]
- Updated dependencies [c1af99c]
- Updated dependencies [14208f2]
- Updated dependencies [99a6a78]
- Updated dependencies [99a6a78]
- Updated dependencies [1a8ba3f]
- Updated dependencies [1a8ba3f]
- Updated dependencies [3ac22c9]
- Updated dependencies [ceef714]
- Updated dependencies [b388cfe]
- Updated dependencies [6bc7643]
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [847e424]
- Updated dependencies [64bc7fa]
- Updated dependencies [86aaff3]
- Updated dependencies [ddab8b9]
- Updated dependencies [e41642d]
- Updated dependencies [ff784ef]
- Updated dependencies [3d2e8fd]
- Updated dependencies [165bc50]
- Updated dependencies [cd49bd5]
- Updated dependencies [cfd237f]
  - @objectstack/spec@18.3.0
  - @object-ui/i18n@18.3.0
  - @object-ui/react@18.3.0
  - @object-ui/components@18.3.0
  - @object-ui/types@18.3.0
  - @object-ui/core@18.3.0

## 18.2.0

### Minor Changes

- 9a0af4e: **BREAKING** Object UI's changes from its 18.1.0 release to the day it moved into this repository, released here as one entry. They are objectui commits `a3c0da9`..`9e1fe03`, the release commit to the freeze. Their 65 changesets came across with the code under `ui/.changeset/`, which `changeset version` does not read, so this entry carries them into the release. Each of those 65 files stays in `ui/.changeset/` unchanged, as the full record of its change. Five of the changes are breaking retirements; each has a paragraph below and points at the file that holds its migration table.
  
  <!-- adr-0087: not-required (no-migration-prescription) The five retirements below shipped in objectui before it merged into this repository, and each one is an `@object-ui/*` surface: a renderer node type and its schema (`html`), a widget source member (`module`), exports nothing read, three providers that duplicated `@object-ui/react` and `@object-ui/app-shell` names, and nine `@object-ui/types` schema keys. None is an `@objectstack/spec` key, object definition or stored shape, so the ADR-0087 registries in `packages/spec` have no entry to write and `objectstack migrate meta` has nothing to rewrite. objectui had no conversion registry; each old spelling is refused by name, at validation or by the compiler, and each change ships its own migration in the original changeset this entry points to, which is why this entry does not restate them (maintainer ruling 28 = B on objectstack#25831). -->
  
  ### The raw-HTML `html` node type is retired (objectui#13449, PR #13475)
  
  `@object-ui/components` no longer registers `html` or `ui:html`, `@object-ui/core` drops it from the public blocks, and `@object-ui/types` no longer exports `HtmlSchema`. Its renderer wrote the authored string into the page with no sanitiser. A page that still names the node draws the unknown-component panel, and `objectui validate` refuses `type: "html"` by name. The `html` field type is a different layer and stays. Migration: `ui/.changeset/13449-retire-html-renderer.md`.
  
  ### The `module` widget source is retired (objectui#13450, PR #13473)
  
  `WidgetRegistry` no longer loads a widget's code from a URL at runtime, and `@object-ui/types` no longer exports `WidgetSourceModule`. That loader was a runtime dynamic import and needed `unsafe-eval` under a strict content security policy. A manifest that still declares the `module` source is refused before anything is fetched, with a message that names both replacement sources. Migration: `ui/.changeset/13450-retire-widget-module-source.md`.
  
  ### Nine zero-consumer modules are retired and the runner is private (objectui#13453 part 1, PR #13506)
  
  `@object-ui/core` drops the fluent schema builders and the drag-and-drop, keyboard and sharing protocol bridges. `@object-ui/react` drops `useFocusTrap`, `useFocusReturn`, `useRovingFocus`, `usePageTransition`, `useSchemaPersistence` and `createLocalStorageAdapter`. `@object-ui/collaboration` drops `LiveCursors`. The test-only reset helpers are no longer on the package roots of `@object-ui/core`, `@object-ui/app-shell`, `@object-ui/types` and `@object-ui/plugin-detail`. Nothing in ObjectUI read any of them. `@object-ui/runner` is now private. Details: `ui/.changeset/13453-core-retire-dead-modules.md`, `13453-react-retire-dead-hooks.md`, `13453-collaboration-retire-live-cursors.md` and `13453-test-helpers-off-barrels.md`.
  
  ### The providers trio is retired (objectui#13453 part 2, PR #13507)
  
  `@object-ui/providers` no longer exports `DataSourceProvider` / `useDataSource`, `MetadataProvider` / `useMetadata` or `ThemeProvider` / `useTheme`. They duplicated names that `@object-ui/react` and `@object-ui/app-shell` publish with different implementations. `UploadProvider` and the upload adapters are unchanged. Migration: `ui/.changeset/13453-providers-retire-trio.md`.
  
  ### Nine duration keys carry their unit in their name (objectstack#25762, PR #13515)
  
  Nine keys on `carousel`, the three chatbot nodes, `ActionSchema`, `ActionSchema.retry`, `toast`, `tooltip`, `hover-card` and `report` now end in `Ms` or `Seconds`. The value and its unit do not change. An old key is refused at its own path with a message that names the new key, and its TypeScript member is `never`. Migration table: `ui/.changeset/25762-duration-keys-carry-unit.md`.
  
  ### Also in this range
  
  - Every package's `react` / `react-dom` peer range is `^19.0.0` (was `^18.0.0 || ^19.0.0`): a React 18 host is no longer supported (objectui#13465, PR #13481).
  - The `react-pages` capability (`kind: 'react'` pages) now defaults to off in `@object-ui/core`; a host turns it on. The Console sets zod's `jitless` before any module runs, so zod no longer probes for `eval` (PR #13526).
  - An invalid `gantt` block is refused with each schema issue named, instead of drawn (objectui#13459, PR #13490). An action's `confirmText` or `successMessage` with no template hole is shown exactly as written (objectui#13476, PR #13482).
  - A record section whose fields are all empty folds into one "Show N empty fields" row (objectui#13386, PR #13483). The list, gallery, map and timeline record preview mounts `RecordDetailPanel` (PR #13486).
  - Bulk actions keep each failed record's id and reason, and refresh the bound list once per run (objectui#13442, PR #13474). The AI build chat's plan card says how the build will land (objectui#12724, PR #13508). Assistant answers render text and charts in stream order (objectui#13492, PR #13500).
  - Inline locale-map labels and descriptions on reports and pages show in the viewer's language (objectui#13470, #13488; PRs #13487, #13501). Positions show by label in a permission set's assigned users (objectui#13477, PR #13493). The translation preview draws the `positions` and `permissions` groups (objectui#13478, PR #13485). Calendar events with a lookup `titleField` show the record's display name (PR #13480). Unlabeled datasource enum selects get readable option labels (objectui#13353, PR #13499).
  - More console pages are translated (objectui#13460, PRs #13489, #13503). Icon-only buttons have accessible names and clickable controls are keyboard-reachable (objectui#13461, PR #13494).
  - Every published package declares `sideEffects` (objectui#13464, PR #13495). One `react` 19.3.0 line and one `zod` `^4.6.5` range across the packages, and single-copy pins for `@ai-sdk/react`, `ai` and `better-auth` (objectstack#25685, #25727; PRs #13472, #13496, #13512).
  - Tooling and test-only changes for the merge, which publish nothing: workspace-root readers and test assumptions (objectstack#25723, #25733; PRs #13484, #13498) and warm test imports (objectstack#25763, PR #13513).
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed

### Patch Changes

- 712770b: fix(plugin-chatbot,app-shell): a whole-app build approved from the proposed plan draws its result card, live and after a reload
  
  Clause-②: no
  Metadata-protocol: none
  
  Approving a proposed plan sends the approval sentence, and the runtime replays the approved `apply_blueprint` under a `replay_` tool-call id. The chat read every replay result as the verdict of a confirm card and dropped its draft review, and a replay streams no build-progress frames, so the build's own envelope (`drafted[]`, `packageId`, `checklist`, `nextSteps`) reached the chat and was drawn nowhere: no result card, no Open app, no checklist, no next steps.
  
  - **`@object-ui/plugin-chatbot`:** a replayed whole-app build that drafted keeps its draft review and draws the same result card as a model-driven build. A replayed build in an auto-publish environment (`status: 'published'`) draws the card and its next steps from that envelope; so does a published build after a reload. A replay whose publish rolled back, and a replayed incremental edit, are unchanged.
  - **`@object-ui/app-shell`:** the AI chat page's hydration keeps the same draft review, so a reloaded thread binds to the package the replay built, and the conversation cache keeps that build's draft envelope instead of the bare replay verdict.
  
  What to do: nothing.
- 6ea429d: chore(ui): every ui package whose `test` script calls `vitest` now declares `vitest` as a devDependency, so `pnpm --filter @object-ui/PKG test` runs from the repository root
  
  Clause-②: no
  Metadata-protocol: none
  
  The package `test` scripts run `vitest run --root ../.. packages/PKG/`. A pnpm script resolves its binaries from the package's own `node_modules/.bin` and the workspace root's, and vitest was installed only under `ui/node_modules/.bin`, so 24 of the 41 ui packages with a `test` script failed with `vitest: not found` from both the repository root and `ui/`. Each of them now declares `vitest: ^4.1.10`, the range `ui/package.json` and the other 17 packages already declare; the lockfile resolves every new entry to the snapshot those packages already use, so no package gains a copy. Nothing a consumer installs changes: only the `devDependencies` field of the published `package.json` moves.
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
- Updated dependencies [80f267d]
- Updated dependencies [5e113b3]
- Updated dependencies [493a6c4]
- Updated dependencies [d65cbb6]
- Updated dependencies [f00e8d5]
- Updated dependencies [d1663ba]
- Updated dependencies [2163e80]
- Updated dependencies [b00fc55]
- Updated dependencies [dd5e355]
- Updated dependencies [e2a4b6a]
- Updated dependencies [934810c]
- Updated dependencies [3446d43]
- Updated dependencies [436d284]
- Updated dependencies [dc71845]
- Updated dependencies [6d9d3ef]
- Updated dependencies [be531f6]
- Updated dependencies [f0b33ee]
- Updated dependencies [9ca36b1]
- Updated dependencies [39a78b1]
- Updated dependencies [9a0af4e]
- Updated dependencies [c8cb510]
- Updated dependencies [c7aa9cd]
- Updated dependencies [326a559]
- Updated dependencies [054652b]
- Updated dependencies [326a559]
- Updated dependencies [4f7e041]
- Updated dependencies [326a559]
- Updated dependencies [7bbc0b9]
- Updated dependencies [cc378e9]
- Updated dependencies [c86c823]
- Updated dependencies [ef025fe]
- Updated dependencies [326a559]
- Updated dependencies [1bbb7bf]
- Updated dependencies [e843b5b]
- Updated dependencies [4f48d2b]
- Updated dependencies [0b76a1f]
- Updated dependencies [9494dd8]
- Updated dependencies [8061f33]
- Updated dependencies [617f27e]
- Updated dependencies [f00cbe3]
- Updated dependencies [9f16f16]
- Updated dependencies [b3ed6c8]
- Updated dependencies [b029c90]
- Updated dependencies [495fa07]
- Updated dependencies [0e7be7e]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [14b5597]
- Updated dependencies [6ea429d]
- Updated dependencies [4548ba3]
- Updated dependencies [0489214]
- Updated dependencies [6a2866a]
- Updated dependencies [48a9d9d]
- Updated dependencies [57ab06b]
- Updated dependencies [3a2d38c]
- Updated dependencies [17f8217]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/spec@18.2.0
  - @object-ui/components@18.2.0
  - @object-ui/react@18.2.0
  - @object-ui/i18n@18.2.0
  - @object-ui/types@18.2.0
  - @object-ui/core@18.2.0

## 18.1.0

### Minor Changes

- 47138b7: The Console's first page load no longer downloads the chat UI (objectui#13410). The `plugin-chatbot` chunk (169.6 KB gzipped, the third-largest eager chunk) and most of `vendor-markdown` used to load on every page, including for users who never open a chat, because the console shell imported a handful of small helpers from the `@object-ui/plugin-chatbot` package root, and the root re-exports the renderer that registers the chat components when it is evaluated. Measured on the Console's production build, the eager closure drops by 254,055 gzipped bytes (3,326,111 to 3,072,056). The chat now loads when it is first shown: opening the dock, visiting `/ai…` or `/s/:token`, or rendering a `chatbot`, `chatbot-enhanced` or `chatbot-floating` node.
  
  `@object-ui/plugin-chatbot` adds a side-effect-free `@object-ui/plugin-chatbot/core` subpath: `useAgents`, `resolveDefaultAgentName`, `PLATFORM_DEFAULT_AGENT`, `agentHasCapability`, the agent alias helpers (`AGENT_ALIAS_GROUPS`, `agentAliasGroup`, `agentRouteName`, `resolveAgentParam`, `isBuiltinAgentName`, `isBuildAgent`, `isAskAgent`), `AI_USAGE_REFRESH_EVENT`, `emitAiUsageRefresh`, `publishHealthFromResponse` and `detectPendingApproval`, with their types. Importing it registers nothing and reaches no chat UI module. The package root still exports every one of these names, unchanged.
  
  `@object-ui/app-shell` takes those names from `/core`, and the ChatDock loads its default chat body on first render instead of importing it. `resolveApiBase` is still exported from the same places.

### Patch Changes

- Updated dependencies [8556295]
- Updated dependencies [cd14d8e]
- Updated dependencies [8701f1e]
- Updated dependencies [5235d6d]
- Updated dependencies [7c405b7]
- Updated dependencies [0093b2c]
- Updated dependencies [3aafc0d]
- Updated dependencies [601c406]
- Updated dependencies [b911ebb]
- Updated dependencies [ff77cfc]
- Updated dependencies [49a536d]
- Updated dependencies [241cb78]
- Updated dependencies [404ccae]
- Updated dependencies [ec627ab]
- Updated dependencies [0f4adc3]
- Updated dependencies [fa31856]
- Updated dependencies [8e90779]
- Updated dependencies [f1a4b08]
- Updated dependencies [7f60e9d]
- Updated dependencies [d9aff15]
- Updated dependencies [4eeb174]
- Updated dependencies [afcf654]
- Updated dependencies [2c3dc72]
- Updated dependencies [2958f17]
- Updated dependencies [a78608f]
- Updated dependencies [1d178e0]
- Updated dependencies [2c4e5f5]
- Updated dependencies [6fb31dc]
- Updated dependencies [fbb4b23]
- Updated dependencies [c8f8b10]
- Updated dependencies [ad74e98]
  - @object-ui/types@18.1.0
  - @object-ui/components@18.1.0
  - @object-ui/i18n@18.1.0
  - @object-ui/react@18.1.0
  - @object-ui/core@18.1.0

## 18.0.0

### Major Changes

- 6f3299f: objectui moves to major 18, following `@objectstack/*` from 17 to 18 (objectui#12334). objectui's major is not a count of its own breaking changes: it tracks the major of the `@objectstack/spec` its packages depend on, so that the same major means compatible across the two projects. These packages already declare `@objectstack/*` on the 18 line (objectui#12030), so every package in the fixed release group crosses to 18 together. It is the one `major` that rule admits: objectui's own breaking changes ship as `minor`, described in their entries.
  
  The 18 line is released from Changesets pre mode on the `next` tag (`.changeset/pre.json`), as `@objectstack/*` 18 is: these releases are `18.0.0-next.N` on the npm `next` dist-tag, and they do not move `latest`. The first `18.0.0` on `latest` comes when `@objectstack` 18 is generally available and this repository leaves pre mode.
  
  What a consumer must do to take it is in the `@objectstack/*` 18 entry of this release (objectui#12030): move its own `@objectstack/*` packages to the 18 line at the same time.

### Minor Changes

- fc3c2cc: Five fixes on the AI build surface, from the 2026-10-05 cloud acceptance run (objectui#11658).
  
  - **The first AI build lands on the running app.** The built-moment transition still moves the conversation into the Studio workbench at `/studio/PKG/interfaces`. The Interfaces canvas now opens in **Run** mode with the properties panel collapsed, where it used to open in Design with the panel open. One click on **Design** brings back the design overlays and the properties panel. Every other way into Studio, the "Design in Studio" button included, still opens in Design. The transition asks for this with router state, which the pillar reads once at mount; it is not a URL param, so a reload or a shared link opens the designer.
  - **The in-app composer names the task.** Inside an app, the composer placeholder reads "Ask about your data, or ask me to change this app…". This covers the console dock in a running app, the Studio dock and `/ai/build?package=`. It used to read "Ask {agent}…", which showed as「向 构建 提问…」in Chinese. The cold-start build surface and the ask agent keep the placeholders they had. New key: `console.ai.askOrChangeApp`.
  - **The AI usage popover shows one figure.** The popover shows the share of the single AI pool used so far (`console.ai.usage.poolUsed`, for example "19% used"). It no longer shows the build / data-Q&A split, because that split cannot honestly say which part a single-composer turn used. The keys `console.ai.usage.meterBuild`, `meterAsk` and `breakdownTitle` are retired from all ten packs. `useAiUsage` still reads `breakdown` from the wire and validates it strictly, but nothing renders it.
  - **The usage gauge no longer looks like a loading spinner.** The header glyph is now a closed outline in the tone colour with a pie wedge inside it. It used to be a stroked arc over a faint track, which at low usage had the outline of a spinner.
  - **The plan card's scope chip is localized.** The extend-mode chip on the proposed-plan card and on the live design panel reads the pack's `chatbot.plan.extendTarget` sentence, where it used to show the English literal "Adding to existing app". It names the target app by its label, and the internal name moves to the chip's tooltip. `ChatbotEnhanced` gains an optional `resolveAppLabel(appName)` prop, and the console passes one over its metadata apps. A host `planExtendLabel` still takes precedence, but the prop no longer defaults to an English string.
- 848ba0e: The chat launchers show a marker while a proposed plan awaits the user's approval (objectui#11666, item 6 of objectui#2458). A user who closed the chat with a blueprint still waiting on them used to get no sign of it from the launcher they return to.
  
  What a user sees: while the newest proposed plan of a conversation still offers "Build it", the console's assistant button (the floating launcher on app pages and Home) and the ChatDock edge launcher Studio uses carry a small amber dot. Assistive tech reads it as the button's description, from the new `console.ai.dock.planAwaitingApproval` key in the active language. With no plan awaiting, neither launcher shows anything. The dot goes away when the plan stops awaiting: the user approves it, its build runs, or a newer proposal takes its place and is itself approved or built. Opening the chat clears nothing by itself, and neither does opening another conversation. Deleting the conversation from the `/ai` sidebar drops it.
  
  Where the reading comes from: the chat's own plan card. `ChatbotEnhanced` derives "awaiting approval" from the same producer its card header and body read (`resolveProposalCardState` reads `pending`), and reports it to its host. The console's chat pane publishes that reading on the assistant bus, per conversation and per signed-in user, and the launchers read the bus. They import no chat code. The reading is exact for everything that happens in the tab. It does not see a decision made in another tab or on another device, and a page reload starts it empty until a chat on that conversation is opened again. The durable copy is the server conversation, which the launchers do not read.
  
  **Clause-②: yes (widening).** Two published surfaces widen:
  
  - `@object-ui/plugin-chatbot`: the exported `ChatbotEnhancedProps` type gains one optional member, `onPlanApprovalPendingChange`, a callback that takes one boolean and returns nothing. `ChatbotEnhanced` calls it once on mount and again whenever the boolean changes. Without it nothing changes.
  - `@object-ui/i18n`: every built-in locale pack gains one key, `console.ai.dock.planAwaitingApproval`. The `en` pack is exported from the package entry, so the key also joins the translation-key type derived from it.
  
  `@object-ui/app-shell` adds no export: the bus functions the pane and the launchers use (`publishPlanApprovalPending`, `usePlanApprovalPending`) ship inside `dist/` but are not on the package entry, and the exported `assistantBus` object and `AssistantSnapshot` type are unchanged. No prop, export or key is removed, and no existing member changes type.
- 6d5eb34: The chat build panel reads cloud's post-apply verification loop, and an unknown build phase no longer reads as "Building" (objectui#11988, the receiver objectstack-ai/cloud#2172's ruling A orders).
  
  After `apply_blueprint` finishes, cloud's agent loop reports its verification hops on a second `data-build-progress` part with the id `build-verify`, beside the build tree. A hop is `{ phase: 'verify', hop, tool }` and the exit is `{ phase: 'done' }`. The receiver used to take the last `data-build-progress` part whatever its id, and turned every phase other than `data` and `done` into `structure`. So the first verification hop replaced the finished tree with "Building your app…".
  
  - **The tree and the verification part are read apart, by part id.** The `build-verify` part never displaces the tree, whichever order the two parts arrive in. A message that carries only the tree maps and renders exactly as before.
  - **The build panel shows a verification line under the tree.** It reads "Checking the change… step N" while a hop runs, with the hop's tool name as its tooltip, and "Checked the change" once the `done` frame arrives. A `build-verify` part on a message that has no build tree is not drawn as a tree.
  - **Phases are read against the spec's vocabulary.** The receiver's phase table and frame type are typed by `@objectstack/spec/ai`'s own `BuildProgressPhase` and `BUILD_PROGRESS_FRAME_TYPE`, so a phase the spec adds or drops fails the type check here instead of drifting. The spec's runtime module is not imported, because it would put its whole AI schema module on the console's first load. A phase outside the vocabulary, or a frame without one, is now `unknown` and shows as a warning line ("Unknown build phase") on the tree header or on the verification line. It is no longer coerced to `structure`.
  - **Type change.** `ChatBuildProgress.phase`, reached through `ChatMessage['buildProgress']`, widens from `'structure' | 'data' | 'done'` to `'structure' | 'data' | 'verify' | 'done' | 'unknown'`: the spec's phase vocabulary plus `'unknown'`, held equal to the spec's union by a compile-time test. `ChatBuildProgress` also gains an optional `verify` member, `{ phase, hop?, tool? }`. The published typings name no new `@objectstack/spec` symbol, so the package's spec range is unchanged.
  - **New language-pack keys, in all ten packs:** `chatbot.build.verifying`, `chatbot.build.verifyStep`, `chatbot.build.verified` and `chatbot.build.unknownPhase`.
- c5406c2: Depend on the `@objectstack/*` 18 prerelease line (objectui#12030).
  
  Every `@objectstack/*` range these packages declare in `dependencies` or `peerDependencies` moves from `^17.x` to `^18.0.0-next.0`, the `next` prerelease of `@objectstack/*` 18 (raised to `^18.0.0-next.1` by objectui#12370 before release).
  
  **Breaking for consumers:** an install that resolves `@objectstack/spec` (or `@objectstack/client`, `@objectstack/formula`, `@objectstack/lint`) 17.x no longer satisfies these ranges. A consumer must move its own `@objectstack/*` packages to the 18 line, starting with `18.0.0-next.1` (objectui#12370), at the same time as it takes this release.
  
  **objectui's own surface moves with it:**
  
  - `element:record_picker`'s registration stops publishing the `object`, `filter`, `sort` and `limit` inputs, which spec 18 retires; a JSX page that writes one now gets `unknown-prop`.
  - The `CapabilityMultiSelectField` widget's curated capability set (`@object-ui/fields`) follows spec 18: `manage_mailboxes` in, `manage_org_presentation` out.
  - `element:number` and `element:repeater` nodes that bind no object are accepted, as spec 18's row and `PageComponentSchema` accept them; the two `ELEMENT_*_OBJECT_REQUIRED` refusals are gone.
  
  **Retired with the spec:** `@objectstack/spec` 18 tombstones `object-grid`'s `defaultFilters` and refuses it by name, and `ObjectGrid` and `ObjectView` stop reading it (`table.defaultFilters` on an `object-view` included). A view that still carries it renders unfiltered: rename the key to `filter`, whose value is the same rule array.
- e723f58: Screen readers hear the names of more controls in the viewer's language (objectui#12145).
  
  These controls carried an English `aria-label`, so under a non-English locale a screen reader announced their names in English: the docs portal's loading spinner, the record form page's breadcrumb, the `Spinner` status region, a data table's row menu button, the `pagination` renderer's previous and next links, the image crop preview, the percent slider, the record picker's grid, the AI composer's send and stop button and an attachment's remove button, the designer's undo and redo buttons, minimap, version history and back button, a dismissible record alert's close button, the bulk-action bar, and the mobile view switcher. Each name now comes from the language packs. English names are unchanged, with two small exceptions: the spinner now reads "Loading…", and the pagination links read "Previous page" and "Next page", the same words the data table pager uses. Sighted use is unchanged.
  
  Added: eight language-pack keys in all ten packs: `help.loadingDocumentation`, `common.breadcrumb`, `table.rowActions`, `fields.image.cropPreview`, `fields.percent.slider`, `designer.canvasMinimap`, `designer.versionHistory` and `grid.bulkActions`. Every other name reuses a key that already holds the same words. The exported `en` pack, and so `TranslationKeys`, gains these eight members. `PromptInputAttachment` (exported through `AIElements`) takes an optional `removeLabel` prop that names its remove button; without it the button keeps its English name.
- ff9df88: Depend on `@objectstack/*` `18.0.0-next.1` (objectui#12370).
  
  Every `@objectstack/*` range these packages declare moves from `^18.0.0-next.0` to `^18.0.0-next.1`; the console and the runner bundle `18.0.0-next.1`. A consumer moves its own `@objectstack/*` packages to `18.0.0-next.1` with this release.
  
  **Accept sets that narrow with it.** `@object-ui/types` validates page action rows and view data bindings through the spec's own rows, so its faces (`safeValidateSchema` and `StrictAnyComponentSchema`) now refuse what `18.0.0-next.1` refuses. Each was accepted on `18.0.0-next.0`:
  
  - `onSuccess` on an `action:button` / `action:icon` row, or an `action:group` / `action:menu` member, whose executor is the `url`, `navigation`, `modal`, `flow` or `form` built-in, or that has no executor at all. Write the hop on an `api` or `script` action (or a host handler name), or drop it.
  - `onSuccess` beside `operation: 'update'`, and an `onSuccess` block carrying a key outside `{ navigate, openIn }`.
  - `actionType: 'navigation'` on a row (and `type: 'navigation'` on a container member): write `'url'`.
  - A `url` executor's `target` that is not openable, judged on the executor the runner runs, including a row whose `name` selects it.
  - A view `data` binding with `provider: 'api'`: bind the object or static rows; an API call is the page element's binding.
- ac59073: **The AI build conversation stays on the conversation and reads more compactly** (objectui#12724).
  
  - **No automatic navigation after a build.** When a build finishes, the page no longer moves you into Studio. The finished build card offers two buttons: 打开应用 / Open app (primary), which opens the app on its first navigation item, and 在 Studio 中查看 / View in Studio. Both are in-app navigations. The conversation is still bound to the built app, so Studio's copilot resumes the same thread.
  - **One collapsed line per phase.** A turn's tool activity reads as one line, for example "设计方案 · 4 步 · 0:48 · 读取编写规范 · 列出对象 ×3 …". Repeated calls of a tool fold into one step with a count, and a chevron expands the per-tool rows. The rows open on their own while a step is running. The elapsed time shows only for a turn this page watched; a reopened conversation shows no time.
  - **The finished build card.** Its header reads 「已搭建并上线 · APP」 / "Built and live · APP" once the build is published, and "Built APP" otherwise. Below the buttons, a line lists the build's next steps as things you can say, followed by the sentence 「之后的修改先存草稿，由你在 Studio 发布」. The progress bar is gone once the build is done. A whole-app build no longer repeats its next steps as a list on the draft card.
  - **The plan card.** The header names the app the plan builds and shows 等待确认 / Awaiting confirmation until you decide. Each object gets a row with one chip per field from the plan's `blueprint.objects[].fields`. The plan's views get their own rows, and the reply hint sits beside 开始搭建 / 调整方案. A plan without field rows (for example one restored from the local cache) shows the object chips with field counts, as before.
  - **The composer.** Outside an app, the build agent's placeholder reads 「描述你想搭建的应用，或要改的地方…」 / "Describe the app you want to build, or what to change…" and no longer names the agent. Inside an app it still reads "Ask about your data, or ask me to change this app…". The key hint reads 「↵ 发送 · Shift+↵ 换行」.
  
  `@object-ui/plugin-chatbot`: `ProposedPlan` gains optional `appLabel`, `views` and `objects[].fields`, and `ChatbotLabels` gains an optional `newlineHint`. `@object-ui/i18n`: new `console.ai.describeAppToBuild`, `console.ai.newlineHint`, `console.ai.viewBuiltAppInStudio`, `chatbot.phase.*`, `chatbot.plan.awaitingConfirm` / `objectsAndFields` / `views` and `chatbot.build.builtAndLive` / `nextStepsLead` / `nextStepQuote` / `draftPosture` in every pack. `console.ai.designBuiltApp` is retired.
- 44cb469: **The AI build cards draw the plan and result details the build agent now sends** (objectui#12724).
  
  - **The plan card.** Each object's fields are chips. A field whose sample data is held to a format shows it in mono type (「ISBN 13 位数字」, 「邮箱 邮箱格式」). A field the agent added on its own (you did not name it) has a dashed chip marked 「补充」 / "suggested". An object that declares its name field gets a 「名称：书名」 / "Name: Title" line. Each view shows one line saying what it does, for example 「列表 · 筛选 状态 = 逾期 且 归还日期 为空 · 按应还日期升序」. The assumptions are a bulleted list, and the count line ends with the sample data the build will stage (「示例数据 12 条/对象」).
  - **The result card.** A finished build shows a 「核对通过 7/7」 / "Checks passed 7/7" chip and the lines the agent verified on the built app, objects in one column and views and sample data in the other. Those lines replace the list of staged artifacts. When the agent re-checks the build later in the same turn, the card shows that newer check. 打开应用 opens the app the build landed in, and 在 Studio 中查看 opens its package.
  - **Step names.** The steps in the progress line read as short sentences in your language, for example 「记下后续检查项」 for the agent's to-do step and "List the existing objects" in English. Before, the English names were the tool names with their underscores removed.
  
  Each of these reads a field of the build agent's plan or result. When an older agent does not send that field, the card looks as it did before.
  
  `@object-ui/plugin-chatbot`: `ProposedPlan` gains optional `planCard` and `viewIntents`. `@object-ui/i18n`: new `chatbot.plan.suggestedField`, `chatbot.plan.nameField` and `chatbot.build.checksPassed` in every pack, and every pack's `chatbot.tool.*` values are reworded.
- 3da39ae: **The copilot's change card says when a change will be saved as a draft, and the applied card offers review and undo** (objectui#12894).
  
  - **The change card.** When the copilot proposes a change, the card is headed 「修改方案 · 2 项」 / "Change plan · 2 changes" and lists one row per change: a ＋ / ✎ / － symbol, the kind (字段 / 视图 …), the object and field it touches, and its type and parameters in small type (「number · 续借次数 · 默认 0 · 不必填」). For an app that is already live and holds records, the change is saved as a Studio draft: the card says so in an amber note, and its main button reads 「存为草稿」 / "Save as draft".
  - **The applied card.** After you confirm, the card shows what happened, for example 「已存为草稿 · 2 项未发布」 with 「已有 12 条记录的续借次数为空」 and 「核对：结构 ✓」. It offers 「查看变更并发布」 / "Review changes and publish" and 「撤销」 / "Undo" when the host provides them. Undo discards every unpublished draft of the app package, so when other drafts are pending the button says how many, and the card asks before it runs.
  
  Each of these reads a field the copilot's tools now send. When an older version does not send it, the card looks as it did before.
  
  `@object-ui/plugin-chatbot`: `ProposedChanges` gains optional `posture` and `primaryAction`; `ReplayOutcome` gains optional `draftState`, `existingRows` and `appliedCard`; `ChatbotEnhancedToolInvocation` now references both types instead of repeating them; `ChatbotEnhancedProps` gains optional `onReviewDrafts` and `onDiscardDrafts`. `@object-ui/i18n`: new `chatbot.changes.*` keys in every pack.
- 76f91f8: feat(plugin-chatbot): a drafted result's Preview button appears for any draft kind, and the draft preview bar names what is pending on the surface it shows (objectui#12968)
  
  Clause-②: yes — `ChatbotEnhancedProps` gains the optional `onPreviewDraft`.
  
  **`@object-ui/plugin-chatbot`.** A drafted tool result whose items include no app now draws a
  Preview button beside Publish and Review when the host passes `onPreviewDraft(items, { appSegment })`.
  The click hands the host the drafted `{ type, name }` items and the owning package id, the app's route
  segment. A draft set that includes an app keeps `onPreviewDraftApp`, unchanged, and a host that passes
  no `onPreviewDraft` draws what it drew before. Preview publishes nothing. The confirm path previews
  too: `detectReplayOutcome` lifts a drafted replay's `drafted[]` items into the exported `ReplayOutcome`
  as the optional `items`, and the applied card (or, from an older cloud, the drafted badge) draws the
  same Preview over them through the same `onPreviewDraft` / `onPreviewDraftApp` rule.
  
  **`@object-ui/app-shell`.** In draft preview (`?preview=draft`), the DraftPreviewBar's message names
  how many pending drafts belong to the surface it shows: an object's list, view or record, a page, a
  dashboard or a report. The count is read from the same pending-drafts list as before. The preview's
  deep-link table (`preview/draftSurface.ts`, `draftPreviewPath`) maps drafted items to the route that
  shows them: a page to that page, a view to the object's list on that view, a field or object to the
  object's default list, anything else to the app. The console wires it: `ChatPane` passes
  `onPreviewDraft`, and a field, view or page draft's Preview opens the Live Canvas at that path, in
  draft preview; `LiveCanvas` takes the full preview path beside the app segment (`path`). An app
  draft's Preview opens the app as before.
  
  **`@object-ui/i18n`.** `preview.draftBar.pendingHere`, a plural family, in all ten packs.
- 51269f0: The AI build chat's pending-drafts bar no longer covers the composer's input (objectui#12978).
  
  On the full-page chat (`/ai/build`), with a pending draft, the bar that offers 发布 floated over the composer (`absolute bottom-20`): it sat on the input's first line, so the placeholder and the first line typed were hidden. It is now a row of the composer's own area, laid out in flow directly above the input, so the conversation gives up the room instead, at every width. The console dock mounts the same chat pane and gets the same row. The package's own Studio still draws no bar (objectui#12965).
  
  **`ChatbotEnhanced` gains `promptHeaderSlot`** (optional `ReactNode`): a host's row rendered in flow at the top of the prompt area, above the input and outside its form. Unlike `promptOverlaySlot`, which stays absolute-positioned for palettes, it takes layout space. Content that renders nothing takes no space. Hosts that do not pass it render exactly as before.
  
  **Clause-②: yes (widening)**: one optional prop, `promptHeaderSlot`, added to `ChatbotEnhancedProps` in `@object-ui/plugin-chatbot`. No export is added or removed, and no existing prop changes.
- b4e0787: The runtime chat contracts have their own names, apart from `@object-ui/types`' authoring `ChatMessage` / `ChatToolInvocation` (objectui#6349, batch 5). The shape `<ChatbotEnhanced>` renders is declared as `ChatbotEnhancedMessage`, and its tool invocations as `ChatbotEnhancedToolInvocation` — the names this package already published them under. `ChatbotEnhancedMessage` is no longer deprecated.
  
  **Type changes, breaking for some consumers.**
  
  - `ChatMessage` is no longer exported from `@object-ui/plugin-chatbot`. It denoted the same type as `ChatbotEnhancedMessage`, while `@object-ui/types` publishes a different `ChatMessage` (the JSON/SDUI authoring contract), so one name stood for two contracts across the two packages. Replace `import { type ChatMessage } from '@object-ui/plugin-chatbot'` with `ChatbotEnhancedMessage`; the shape is unchanged. The compiler names the replacement (TS2460: declared locally, exported as `ChatbotEnhancedMessage`). For authored messages, import `ChatMessage` from `@object-ui/types` and convert them with `toRuntimeMessages`.
  - `ChatbotEnhancedToolInvocation` keeps its name and shape; only its declaration was renamed from `ChatToolInvocation`, a name this package's entry never exported.
  
  The README and the plugin-chatbot docs page now teach `ChatbotEnhancedMessage`. No runtime behaviour changes.

### Patch Changes

- d39ac2e: The AI Approvals inbox shows the error, not an empty queue, when its read fails, and its poll stops on an answer that will not change (objectui#11736).
  
  On a deployment with no AI service, the open edition answers `501` on `/api/v1/ai/pending-actions`. `AiPendingActionsInbox` rendered the error alert and, beneath it, "No actions waiting". That reads as a live approval queue that happens to be empty, on a deployment that has none. `usePendingActions` also re-armed its five-second interval whatever the read answered, so the page asked the dead endpoint every five seconds for as long as it stayed open.
  
  - The inbox shows the empty state only when the read answered. When the read failed, the error alert stands alone.
  - `usePendingActions` now arms each poll after the previous read settles, according to its answer:
    - A refused read stops the poll. That is `501`, or any `4xx` except `408` and `429`, such as `401`, `403` or `404`. A manual `refresh()` that succeeds, the re-fetch after `approve` or `reject`, or a change to the hook's options starts it again.
    - A transient failure backs the poll off. That is no answer at all, `408`, `429`, or a `5xx` other than `501`. The delay doubles with each consecutive failure, up to 120 seconds, or up to `pollInterval` if that is longer.
    - A read that succeeds polls again after `pollInterval`, as before, and resets the backoff.
  
  The policy is in the hook, so every caller of `usePendingActions` gets it, not only the inbox. With a working endpoint nothing changes: an empty queue still shows "No actions waiting", and the poll keeps its interval.
  
  **Clause-②: no.** No export, prop, option, return member or language-pack key is added or removed, and no accepted input widens.
- 8f8f760: Three more controls pick with the shared `Select`, the control the rest of the console picks with (objectui#11865, the list view and the chatbot): `ListView`'s "Color by field" and its "Rows per page" selector (the fallback for views without a grid pager), and `ChatbotEnhanced`'s model picker.
  
  The three were browser-native selects, so they looked and behaved differently from the console's other dropdowns. They now use the shared Radix `Select`: the same trigger, dropdown and keyboard behaviour. "Color by field" now matches its twin in the compact toolbar's View settings popover, which made the same change earlier.
  
  What they write is unchanged. Each option gives the same value as before: "None" still clears the row-colour config, a field keeps the config's colours, each page size still reaches `onPageSizeChange` and refetches at that size, and each model still reaches `onModelChange` as its id. Re-picking the current option writes nothing. The model picker keeps its accessible name, the `model` label. A row-colour rule on a field the caller may not read still shows as "None" and is never offered.
  
  One display change: a value none of a picker's options carries now shows as itself. The native select showed its first option instead: "None" for a row-colour field outside the list's columns, the first size for a page size in force that is not one of the options (an undeclared size, for instance), and the first model for a selected model the environment no longer offers.
  
  **Clause-②: no.** No published face moves: the package entries export the same names, the two components take the same props, and no i18n key is added. What moves is the three controls' own markup, described above.
- d17952c: Studio no longer logs a red "Failed to load resource" line for things it already knows are absent (objectui#12508).
  
  - **A draft-only object is not asked for its published layers.** The Data pillar used to read `GET /meta/object/NAME/layers` for every selected object, so the console showed a 404 right after "New object" saved a draft. For an object that has a pending draft and is not in the package's published list, the pillar now reads the draft and skips the layers. A published object is read as before.
  - **A list view of a draft-only object is not asked for its published layers.** Opening such an object in the Interfaces pillar used to read `GET /meta/view/NAME.default/layers` and get a 404. Nothing of a draft-only object is published, so its views have no layer either, and the list-view panel no longer asks. A failed layer read (a 5xx or a network error) still shows as the panel's load failure.
  - **No `/ai/models` request on a server without an AI service.** The chat pane now asks for the AI-model list only once the agent catalog names an agent. A server without `@objectstack/service-ai` answers that catalog empty, so the console no longer asks it and gets a 501. `useAiModels` also remembers a 501 for the session: it no longer retries it five times, and a later mount does not ask again. Other failures, such as a 503 while the server is still starting, are still retried.
- c83e3fe: `ChatbotEnhanced`'s `onDesignBuiltApp` doc comment now describes what the finished build card draws since objectui#12724: "Open app" (打开应用) is the primary action and "Design in Studio" (在 Studio 中查看) the secondary one, primary only when the host passes no `onOpenBuiltApp` (objectui#12842). It no longer cites an ADR section that does not exist. Comment only; no behaviour changes.
  
  Clause-②: no
  No prop, export or language-pack key moves.
- 6db875e: Opening the console no longer starts nine reads the page does not show in the same moment as the page's own reads (objectui#12980, part 3).
  
  - **The bell.** The inbox and the pending-approvals count are read once the boot splash is gone and a frame has painted. Until they land the badge draws nothing, as it does while any read is in flight, and never a `0`. The Activity tab's feed, which the badge does not use, is read when the bell is about to open: a pointer over it, focus, or a click. Until then it does not ask whether `sys_activity` exists either, which inside an app is its own `meta/object/sys_activity` read.
  - **The header's dashboard, page and report lists.** The header reads each only on the route type that names one, for the phone bar's title. Any other route reads none of them.
  - **The navigation sync.** It reads the page and dashboard lists after the first paint. It still waits for both to load before it compares them.
  - **The agent catalog.** `useAgents` sends `GET /api/v1/ai/agents` after the first frame has painted, not while the page mounts. The AI entry points stay hidden until the catalog answers, as before.
  - **The user's language row.** The `sys_user` read that applies the signed-in user's language runs after the first paint. It stays a separate read because `GET /auth/me/localization` does not say whether its `locale` came from the user's column or from a fallback.
  - **The console's locale list and the timezone prompt's settings read.** Both wait for the first paint. The locale list asks for the session at the moment it sends, so a sign-out while it waits sends nothing.
  
  Nothing is added to a package entry: no export, prop or type member.
- 5f599db: The AI build plan card draws a stage field's lifecycle on its chip (for example 「借出 · 已还 ✓完成 · 逾期 ⚠」), read from the plan card's `lifecycle` key. A chip without the key draws as before (objectui#12994).
- 4b7ce47: The AI build plan card now draws a composed record title's line (for example 「名称：自动生成「{图书} · {读者} · {借出日期}」，表单里不出现」) in place of the plain 「名称：LABEL」 line, read from the plan card's `nameField.generated` key that objectstack-ai/cloud writes since cloud PR #3047. An object without the key draws as before.
- 6f877f1: An assistant answer reads well in the narrow assistant panel (objectui#13032). Headings inside a chat answer render at chat size (15–16px, bold, set apart by weight and spacing instead of the article-page 20–30px scale). Tables use 13px text and keep their first column frozen while the other columns scroll, and when the columns overflow the panel the table's expand control becomes a labelled, clearly visible "Expand" button. A finished answer taller than two heights of the conversation viewport is folded, with "Show full answer" and "Collapse" controls; an answer is never folded while it is still streaming. The scroll-to-bottom button now sits in its own row below the message list instead of floating over it, so it never covers text, a table or a heading. The four new strings ship in all ten locale packs.
- 633b8f1: A record link in an assistant answer opens that record inside the console (objectui#13037).
  
  An answer names a record with one fixed link form, `/record/OBJECT/ID`, for example `[Wayne Enterprises](/record/account/acc_42)`. The href must match `^\/record\/([a-z_][a-z0-9_]*)\/([A-Za-z0-9_-]{1,128})$` exactly: the object name in the spec's object-name grammar and a record id of letters, digits, `_` or `-`. A click hands the object and the id to the chat's `onOpenRecord`, the opener the `open_record` card already uses, so the console resolves the app and its own mount and navigates in the same tab, with no link dialog.
  
  Nothing else about links changes. An external link, any other same-origin path, and a record form carrying a query string, a fragment or more path keep streamdown's link-safety dialog and new tab, and so does the record form in a chat whose host gives no `onOpenRecord`. Nothing is added to the package entry.
- 912bfd4: The chat's step line no longer shows the agent's tool-loading step, and no longer counts it (objectui#13038).
  
  On the build agent, a data question calls `load_tools` first to attach the data tools. That call read as "Load tools" (zh 「加载更多工具」) among the turn's steps, and it was counted in the step total. It is the agent's own plumbing, not a step the user asked for. The phase line and its expanded rows now leave it out, and the count drops by one. A phase that so far called only `load_tools` draws no line, instead of "0 steps". Every other step reads as before.
  
  Nothing declares a tool as plumbing today, so the renderer keeps a private list holding `load_tools` only. Nothing is added to the package entry: no export, prop, type member or language-pack key.
- 1f1c4b5: Doc comments now name the runtime message type `ChatbotEnhancedMessage`, its name since objectui#6349 batch 5, instead of `ChatbotEnhanced.ChatMessage` (objectui#6349, batch 6).
  
  No type or runtime behaviour changes.
- Updated dependencies [18d7b48]
- Updated dependencies [172acc3]
- Updated dependencies [f0496bd]
- Updated dependencies [c4c506b]
- Updated dependencies [9db9ff3]
- Updated dependencies [c096f03]
- Updated dependencies [d92b2a1]
- Updated dependencies [92f4e2b]
- Updated dependencies [b10c68e]
- Updated dependencies [bdc9049]
- Updated dependencies [e8c0b96]
- Updated dependencies [b92329c]
- Updated dependencies [2e818d0]
- Updated dependencies [fd060f0]
- Updated dependencies [fd060f0]
- Updated dependencies [8b14aec]
- Updated dependencies [2abec3a]
- Updated dependencies [9dfaca6]
- Updated dependencies [c000398]
- Updated dependencies [73b5d77]
- Updated dependencies [7b17705]
- Updated dependencies [fc3c2cc]
- Updated dependencies [f9f4a62]
- Updated dependencies [848ba0e]
- Updated dependencies [57d82cb]
- Updated dependencies [de96f3d]
- Updated dependencies [9ca3cac]
- Updated dependencies [c910630]
- Updated dependencies [ce464d9]
- Updated dependencies [e6dcd85]
- Updated dependencies [96fcf30]
- Updated dependencies [7a2c60b]
- Updated dependencies [834c559]
- Updated dependencies [22b503c]
- Updated dependencies [9fc68aa]
- Updated dependencies [d50f724]
- Updated dependencies [17acfbb]
- Updated dependencies [6be0f7a]
- Updated dependencies [89cc738]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [ded4494]
- Updated dependencies [d172f63]
- Updated dependencies [4c0de52]
- Updated dependencies [a80fef7]
- Updated dependencies [3bf8894]
- Updated dependencies [e06365c]
- Updated dependencies [1e1f09e]
- Updated dependencies [455c646]
- Updated dependencies [f34e877]
- Updated dependencies [f34e877]
- Updated dependencies [9844bbf]
- Updated dependencies [cef0eee]
- Updated dependencies [7ebff39]
- Updated dependencies [054fd84]
- Updated dependencies [5275d1f]
- Updated dependencies [7241a81]
- Updated dependencies [74add0c]
- Updated dependencies [aaba865]
- Updated dependencies [f1781be]
- Updated dependencies [fbad078]
- Updated dependencies [45d5853]
- Updated dependencies [4f4fc03]
- Updated dependencies [2312bd9]
- Updated dependencies [6d5eb34]
- Updated dependencies [c5406c2]
- Updated dependencies [c5406c2]
- Updated dependencies [d99b731]
- Updated dependencies [2571a3e]
- Updated dependencies [2a48bd4]
- Updated dependencies [8a55f0c]
- Updated dependencies [c7b30bd]
- Updated dependencies [20c6d35]
- Updated dependencies [417e245]
- Updated dependencies [69bca0a]
- Updated dependencies [023f00d]
- Updated dependencies [158c75d]
- Updated dependencies [7525045]
- Updated dependencies [5af42db]
- Updated dependencies [ce991bd]
- Updated dependencies [3c0f806]
- Updated dependencies [1071393]
- Updated dependencies [5f75cfa]
- Updated dependencies [6757a93]
- Updated dependencies [b7cd5c8]
- Updated dependencies [5330038]
- Updated dependencies [c9fc10b]
- Updated dependencies [dc6d28e]
- Updated dependencies [c0c2f79]
- Updated dependencies [0665c3b]
- Updated dependencies [d2500d8]
- Updated dependencies [e723f58]
- Updated dependencies [82bb1d5]
- Updated dependencies [f3d5408]
- Updated dependencies [b231607]
- Updated dependencies [b231607]
- Updated dependencies [466a219]
- Updated dependencies [6fb281d]
- Updated dependencies [54159d3]
- Updated dependencies [fa778e6]
- Updated dependencies [334f0cf]
- Updated dependencies [c08c933]
- Updated dependencies [92f979d]
- Updated dependencies [c4dd707]
- Updated dependencies [c4dd707]
- Updated dependencies [7578323]
- Updated dependencies [38bb373]
- Updated dependencies [923504f]
- Updated dependencies [5c2982a]
- Updated dependencies [97e7d4e]
- Updated dependencies [10aba37]
- Updated dependencies [5d3f437]
- Updated dependencies [51c661e]
- Updated dependencies [7af0ab3]
- Updated dependencies [b434f5f]
- Updated dependencies [9f282ef]
- Updated dependencies [fd4872f]
- Updated dependencies [f0532d8]
- Updated dependencies [cea429b]
- Updated dependencies [3092aca]
- Updated dependencies [82e5f53]
- Updated dependencies [d81e460]
- Updated dependencies [8106db1]
- Updated dependencies [068a540]
- Updated dependencies [ca45c6d]
- Updated dependencies [093d55b]
- Updated dependencies [b64fda3]
- Updated dependencies [a8051d6]
- Updated dependencies [72594f2]
- Updated dependencies [524136e]
- Updated dependencies [2b06a91]
- Updated dependencies [6f3299f]
- Updated dependencies [065a1cf]
- Updated dependencies [f2b17c6]
- Updated dependencies [52d6194]
- Updated dependencies [23bf859]
- Updated dependencies [1c72d77]
- Updated dependencies [2b4d3f1]
- Updated dependencies [d75f212]
- Updated dependencies [37db09f]
- Updated dependencies [ff9df88]
- Updated dependencies [70e843f]
- Updated dependencies [caac3b2]
- Updated dependencies [a2225f9]
- Updated dependencies [5c4deb5]
- Updated dependencies [a8e5b73]
- Updated dependencies [d9d9d98]
- Updated dependencies [c950345]
- Updated dependencies [21f9577]
- Updated dependencies [044f231]
- Updated dependencies [f8267df]
- Updated dependencies [9b82ced]
- Updated dependencies [3821a3a]
- Updated dependencies [3eb3ec1]
- Updated dependencies [92c2a69]
- Updated dependencies [646caea]
- Updated dependencies [1ffd6a2]
- Updated dependencies [5f8ecf6]
- Updated dependencies [8ed7e5a]
- Updated dependencies [6c4d00d]
- Updated dependencies [db8ce2f]
- Updated dependencies [726d8c9]
- Updated dependencies [f0e760a]
- Updated dependencies [a5bb7ac]
- Updated dependencies [f78efdd]
- Updated dependencies [8a8bcf3]
- Updated dependencies [f74638c]
- Updated dependencies [ef71a09]
- Updated dependencies [8614705]
- Updated dependencies [619e3f7]
- Updated dependencies [ca7a4c3]
- Updated dependencies [c9e6742]
- Updated dependencies [f62b6ff]
- Updated dependencies [608033b]
- Updated dependencies [611566b]
- Updated dependencies [efa9cb4]
- Updated dependencies [d66d7e8]
- Updated dependencies [15d8ca6]
- Updated dependencies [378896d]
- Updated dependencies [9d857c9]
- Updated dependencies [670ea10]
- Updated dependencies [ff215d9]
- Updated dependencies [71243db]
- Updated dependencies [a8add5c]
- Updated dependencies [33ee9de]
- Updated dependencies [4839f5c]
- Updated dependencies [a23e804]
- Updated dependencies [c7462e7]
- Updated dependencies [36e2f7b]
- Updated dependencies [ac59073]
- Updated dependencies [44cb469]
- Updated dependencies [e058d76]
- Updated dependencies [c999d4c]
- Updated dependencies [8df2608]
- Updated dependencies [5483297]
- Updated dependencies [ed43c79]
- Updated dependencies [260ef71]
- Updated dependencies [655e897]
- Updated dependencies [655e897]
- Updated dependencies [8d80845]
- Updated dependencies [69a408f]
- Updated dependencies [d2b21a1]
- Updated dependencies [5ff64ef]
- Updated dependencies [64acb7e]
- Updated dependencies [4ff5b6b]
- Updated dependencies [473e5a0]
- Updated dependencies [b279016]
- Updated dependencies [bb6c38c]
- Updated dependencies [26323c4]
- Updated dependencies [9753811]
- Updated dependencies [2727527]
- Updated dependencies [3da39ae]
- Updated dependencies [bc281f4]
- Updated dependencies [d637be3]
- Updated dependencies [2cfdc99]
- Updated dependencies [2cfdc99]
- Updated dependencies [1e6d83b]
- Updated dependencies [1e6d83b]
- Updated dependencies [6058bf8]
- Updated dependencies [c219165]
- Updated dependencies [a7ae252]
- Updated dependencies [fb501bc]
- Updated dependencies [30083da]
- Updated dependencies [7f9cc37]
- Updated dependencies [025130c]
- Updated dependencies [76f91f8]
- Updated dependencies [ea34d9b]
- Updated dependencies [8aa8e3e]
- Updated dependencies [024b7b6]
- Updated dependencies [cb80001]
- Updated dependencies [909c64e]
- Updated dependencies [9e7e1a5]
- Updated dependencies [2493e85]
- Updated dependencies [d0b9648]
- Updated dependencies [46dbf32]
- Updated dependencies [a928aaa]
- Updated dependencies [47508f3]
- Updated dependencies [61ed5ad]
- Updated dependencies [1b94d50]
- Updated dependencies [6f877f1]
- Updated dependencies [988aa9f]
- Updated dependencies [1ce0711]
- Updated dependencies [fb85637]
- Updated dependencies [9f1dd79]
- Updated dependencies [df71568]
- Updated dependencies [d11174a]
- Updated dependencies [2d8a8b7]
- Updated dependencies [cbac9d7]
- Updated dependencies [9eb1479]
- Updated dependencies [74e37aa]
- Updated dependencies [961b69f]
- Updated dependencies [52907d7]
- Updated dependencies [f466b0a]
- Updated dependencies [673a71c]
- Updated dependencies [616df65]
- Updated dependencies [58798ec]
- Updated dependencies [8803ca5]
- Updated dependencies [e70c21d]
- Updated dependencies [4b92c5a]
- Updated dependencies [06be396]
- Updated dependencies [3650d94]
- Updated dependencies [7c05f21]
- Updated dependencies [8cd4db4]
- Updated dependencies [daeb77f]
- Updated dependencies [eb4552e]
- Updated dependencies [3c3115e]
- Updated dependencies [55e90fd]
- Updated dependencies [9b75509]
- Updated dependencies [b13ea3c]
- Updated dependencies [d7e9e9a]
- Updated dependencies [cf62edf]
- Updated dependencies [0253416]
- Updated dependencies [5d77c09]
- Updated dependencies [3fd8625]
- Updated dependencies [1473757]
- Updated dependencies [d73d987]
- Updated dependencies [12ff256]
- Updated dependencies [26b0bd2]
- Updated dependencies [26b0bd2]
- Updated dependencies [d328698]
- Updated dependencies [d328698]
- Updated dependencies [b4e0787]
- Updated dependencies [088e0f7]
- Updated dependencies [78b07f4]
- Updated dependencies [f962cdc]
- Updated dependencies [b403bb3]
- Updated dependencies [8a25fee]
- Updated dependencies [4016370]
- Updated dependencies [12dc7b4]
  - @object-ui/types@18.0.0
  - @object-ui/components@18.0.0
  - @object-ui/core@18.0.0
  - @object-ui/i18n@18.0.0
  - @object-ui/react@18.0.0

## 17.7.0

### Minor Changes

- b46c58f: BREAKING (`@object-ui/types`, `@object-ui/plugin-chatbot`): the authoring `ChatToolInvocation.state` union sheds the AI SDK's three runtime-only approval states — `approval-requested`, `approval-responded` and `output-denied` — so a schema-authored tool invocation can no longer claim an approval the runtime has nothing to back (objectui#10018, the residual clause of the objectui#8426 ruling, decision batch #86).
  
  (The bump is `minor` by this repo's release model — objectui's major is pinned to the `@objectstack` family major, and its own breaking changes ship as `minor` with the breaking semantics stated here.)
  
  **Break 1 — authored approval states are refused.** `ChatToolInvocation.state` (and so `ChatMessage.toolInvocations[].state` and `ChatbotSchema.messages`) no longer admits the three approval states, and the Zod mirror `ChatToolInvocationSchema` refuses them as an `invalid_value` at `state`. The refusal holds with or without an `approval` envelope: the envelope does not make a runtime-only state authorable. A chat runtime still produces these states — from the SDK's approval envelope, or promoted from an ObjectStack pending-action result — and still renders them; only the authoring face stops declaring them. Migration: author the state the tool call is actually in (`input-streaming`, `input-available`, `output-available`, `output-error`, or a legacy `partial-call` / `call` / `result`), and leave approval states to the runtime.
  
  **Break 2 — `onSend` handlers typed against the authoring `ChatMessage[]`.** The messages a chat runtime hands back can carry those three states, so they are no longer a subtype of the authoring `ChatMessage`. `ChatbotSchema.onSend`'s `messages` is now typed as the authoring message widened by exactly those states, and `useObjectChat`'s `ObjectChatMessage` is no longer assignable to the authoring `ChatMessage`. A handler that declares its parameter as the authoring `ChatMessage[]` stops type-checking. Migration: let the parameter be inferred from the slot, or declare it as `ObjectChatMessage[]` from `@object-ui/plugin-chatbot` when passing `onSend` to `useObjectChat`.
  
  Not breaking: `UseObjectChatOptions.initialMessages`, `SeamToolInvocation` and `toRuntimeToolState` now take the seam's state vocabulary (authoring plus runtime), which is the same set of values they accepted before, so every existing caller still compiles. `UseObjectChatOptions.initialMessages` also moves from the authoring `ChatMessage` to the exported `SeamChatMessage`, so nine optional runtime-only keys are now declared on that option: `buildProgress`, `blueprintProgress` and `charts` on a message, and `pendingActionId`, `draftReview`, `proposedPlan`, `proposedChanges`, `builderHandoff` and `replayOutcome` on each tool invocation. Nothing changes at runtime, because the hook's two builders behave exactly as before: local mode's `normalizeMessages` forwards `toolInvocations` whole (so the six tool-invocation keys survive) but copies only the base message fields (so `buildProgress`, `blueprintProgress` and `charts` are dropped), and API mode's `aiInitialMessages` rebuilds each message as SDK parts that carry none of the nine. Each key was already declared on `SeamChatMessage`; what changes is that a host passing one in an object literal is no longer told it is an excess property. No new name is exported: the three runtime-only states are named only by a non-exported alias in `@object-ui/types`, pinned equal to `ChatbotEnhanced`'s runtime union by `chat-message-contract.test.ts`. The effect on out-of-repo authors and hosts was not measured.
- e6203d7: An incremental edit is no longer read as a whole-app build. An `apply_edit` result says `kind: 'edit'` on its envelope, and its `drafted[]` may list the `app` artifact the edit re-staged, because an `add_object` op re-stages it for the nav merge. An `apply_blueprint` build carries no `kind`. The chat now takes the producer's field as the only thing that separates the two, instead of guessing a build from which artifact types were staged (objectui#10109):
  
  - `detectBuiltAppPackage` returns `undefined` for an envelope that says `kind: 'edit'`, in both the drafted and the auto-publish (`status: 'published'`) postures.
  - `DraftReview` has a new optional `kind?: 'edit'`, and `detectDraftResult` fills it from the envelope. The edit still gets its draft card, its items and its `packageId`, so one-click publish still works.
  - `ChatbotEnhancedToolInvocation['draftReview']` (`ChatToolInvocation.draftReview`) is now typed as `DraftReview` instead of an inline copy of its fields, so it declares `kind` too. The two were field-identical before this change, and the published tool-invocation type now describes exactly what the chat mapper puts on it.
  - `buildProgressFromDraftReview` builds no finished "Built X" panel for a draft review whose `kind` is `'edit'`, so a reloaded edit shows the same thing it showed live.
  
  An envelope without `kind` behaves as before. `DraftReview.kind` declares only the value these readers act on, and an envelope that says anything else leaves it unset.
- 64dae8e: Six user-visible fixes across the maker surface, the assistant rail and the
  dataset captions.
  
  **The maker's start chips now promise only what ADR-0112 v1 builds
  (cloud#1984).** Two of the five asked for automation the first version has no
  flows or actions for — the ticket chip said 「状态流转」, the inventory chip said
  「低库存预警」 — and the measured behaviour was not a refusal but a silent
  degrade: a status kanban and a low-stock view. The chip promised an alert and
  delivered a page. All five are reworded in all ten packs (and in the call-site
  `defaultValue` fallbacks, which are a second copy of the same strings) to ask
  for objects, fields, views, pages, dashboards and sample data, keeping each a
  real business scenario — the ticket chip now asks for a status field and a board
  grouped by it, the inventory chip for a view that filters below the reorder
  point. A note beside the keys says to revert when v2 re-adds flows.
  
  **Five newer AI tools get their step labels (objectui#7481).** A zh conversation
  read `✓ Get authoring rules 已完成` between 「读取元数据结构」 and 「列出对象」:
  `get_authoring_rules` (cloud#1837), plus `load_tools`, `open_record`,
  `test_flow` and `toggle_flow`, are registered by the cloud AI runtime but are
  newer than the pinned spec's tool registry, so they had no `chatbot.tool.*`
  entry in any pack and fell through to the English title-caser.
  
  **The assistant rail follows the thread when you send (objectui#7480).** The
  rail and the full-page maker are the same component; what differs is width. A
  reply that still ends on screen in the wide column runs two or three times
  taller in a ~360px rail, so `StickToBottom`'s lock is escaped by the time the
  user types and the new bubble, the tool steps and the streaming answer all land
  below the fold. Every send path now re-arms the lock — including the plan-card
  "Build it" and 确认修改 approvals, whose own code comments already named this
  miss. Message APPENDS deliberately do not, so a user reading back through the
  thread mid-answer is never yanked to the bottom.
  
  **Console toasts move off the assistant composer (objectui#7482).** 「客户更新
  成功」 sat on the ChatDock composer's send button and stayed there. One defect,
  two symptoms: `apps/console` pinned the toaster to `bottom-right` — an override
  that predates ADR-0057 P3a — so a toast both covered the button and, because
  sonner pauses a toast's dismiss timer while the pointer is inside the toaster
  region, never got to run its 4s timer with a pointer resting on the composer
  underneath. The override is gone; the console takes `ConsoleToaster`'s own
  documented top-right anchor, and the 4s success duration is now pinned.
  
  **Built-in aggregate captions follow the locale everywhere (objectui#7534).**
  objectui#7258 taught `buildChartSeries()` to resolve a server-minted default
  measure through the locale map, so a chart legend read `计数` while the table
  beneath it, the KPI caption, the pivot header and the dataset preview still
  printed the server's hard-coded English `Count`. `buildDatasetFieldHelpers()`
  takes the same optional `builtinAggregateLabels`, resolving through the one
  `resolveMeasureLabel` order, and the five call sites pass it. Omitting the
  argument reproduces the previous output byte for byte, and an author-declared
  measure still keeps its own label verbatim (objectui#4106).
  
  **The activity feed stops asking for an object the environment does not have
  (objectui#7476).** A tenant environment has no `sys_activity`, so every page
  load issued a request that 404'd. Everything downstream was already correct —
  the adapter memoizes the missing collection, its logger demotes the failure, the
  feed retires as an ANSWER and the panel renders its earned empty state — so what
  is left is the request itself, and `data-objectstack` states the rule for it:
  the cure for a doomed request is not issuing it. New `useObjectPresence` reads
  the object registry the shell loads for the nav anyway; only a registry that has
  ANSWERED and lists other objects without this one skips the read. Every
  uncertainty — no provider, empty registry, still loading, errored — reads as
  before, because a wrong skip would cost a real deployment its feed.
- 95bad12: feat(plugin-chatbot)!: `useObjectChat` drops the never-honoured `maxToolRoundtrips` option (objectui#5605)
  
  **BREAKING (authoring).** `UseObjectChatOptions.maxToolRoundtrips` is removed, so a host
  that passes it to `useObjectChat` no longer type-checks. The three chat registrations
  (`chatbot`, `chatbot-enhanced`, `chatbot-floating`) no longer forward the key, and the
  one-time console notice that authoring it used to log is gone. The authored key is now
  refused by name in `@object-ui/types` (see that package's entry). The notice's reset
  helper was never exported from the package entry, so no other export moves.
  
  **Migration:** remove `maxToolRoundtrips`; cap tool loops on the agent
  (`planning.maxIterations`).
  
  The option never capped anything. The hook gives `useChat` no client tool loop, so every
  tool round-trip of a turn runs on the server agent inside one streamed response, and the
  value reached neither `useChat` nor the request body.
  
  The stage-one deprecation (`.changeset/max-tool-roundtrips-deprecate-5605.md`) never
  shipped: that changeset is still pending, and no `CHANGELOG.md` in this repository
  mentions the key's deprecation.
- 52a43de: `ChatbotSchema` names the `chatbot` node's local-display and legacy
  auto-response keys — a new, additive published surface (objectui#6169, the
  #6172 family ruling: every component node has exactly one named, importable
  authoring-face type).
  
  `ChatbotSchema` (`@object-ui/types`) now declares ten keys that previously
  existed ONLY inside an anonymous inline intersection local to
  `packages/plugin-chatbot/src/renderer.tsx`'s `chatbot` registration, invisible
  to anything outside that one file:
  
  - `showTimestamp`, `userAvatarUrl`, `userAvatarFallback`, `assistantAvatarUrl`,
    `assistantAvatarFallback`, `maxHeight` — display fields.
  - `autoResponse`, `autoResponseText`, `autoResponseDelay` — the local
    auto-response (demo/playground) fields, already live via a real consumer
    (`packages/app-shell/src/console/ai/AiChatPage.tsx`).
  - `onSend` — the send-callback, now typed on the published authoring face
    rather than against the plugin's internal runtime message type. Its
    `messages` element is the authoring `ChatMessage` widened by the three
    runtime-only approval states a chat runtime hands back (objectui#10018).
  
  Each was read-site-censused before being declared (renderer.tsx and/or
  `useObjectChat.ts` reads every one); none were dead, so none took the
  ADR-0049 retirement route. `disabled` — also present in the original
  intersection — is NOT redeclared: it is already `BaseSchema.disabled`
  (`boolean | string`), read generically for every node type, and redeclaring
  it here would have narrowed away the inherited expression-string case.
  
  **What an external consumer can now do that they could not before:** import
  `ChatbotSchema` from `@object-ui/types` and get these ten keys with real,
  checked types — previously any reference to them required either duplicating
  the anonymous type by hand or falling back to `any`. The Zod mirror
  (`@object-ui/types/zod`) gained the same ten keys in lockstep, so a `chatbot`
  node parsed through it is now validated on these keys rather than silently
  passed through unchecked (`BaseSchema`'s Zod mirror is `.passthrough()`).
  
  `packages/plugin-chatbot`'s `chatbot` registration (`renderer.tsx`) now types
  its `schema` prop as `ChatbotSchema` directly, dropping the anonymous
  intersection. No behavior change: `renderer.tsx:87`'s
  `body: schema.requestBody` forwarding — the subject of the already-merged
  #6193 — is untouched, and the render function reads the exact same keys it
  already read.
  
  This is additive (new optional keys on an interface that already carried a
  `[key: string]: any` index signature, and a new Zod-validated subset of
  previously-passthrough keys), so it ships as `minor` even though it changes
  published type surface: objectui's major is pinned to `@objectstack`'s
  (`scripts/check-changeset-no-major.mjs`), and objectui's own breaking changes
  ship as `minor` with the break spelled out — there is no break here to spell
  out, only a widening from anonymous-and-unchecked to named-and-validated.
  
  Out of scope, deliberately: the `chatbot-enhanced` and `chatbot-floating`
  registrations' own anonymous intersections (different key sets, a decision
  for a separate card in the same family), and the `surface` row on
  `content/docs/plugins/plugin-chatbot.mdx`'s Properties table, which names a
  key no registration in this package currently reads (filed separately).
- 7d8e546: `surface` becomes authorable on the `chatbot-enhanced` node, so the capability the docs
  have been documenting is one an author can actually reach (objectui#6687, maintainer
  ruling 2026-08-29).
  
  `content/docs/plugins/plugin-chatbot.mdx`'s `Properties` table listed `surface`
  (`'card' | 'plain'`, "bordered panel or a frameless full-page workspace"), but the key had
  **zero read points**: none of the three `ComponentRegistry.register('chatbot*', ...)` sites
  in `renderer.tsx` forwarded it, and `ChatbotSchema` did not declare it. `surface` was real
  only as a prop of the React component — `ChatbotEnhanced.tsx` defines `ChatbotSurface`,
  defaults it to `'card'`, and branches six layout decisions off `isPlainSurface` — so it was
  reachable by a hand-written React host and by nobody writing metadata. An author who wrote
  `surface: 'plain'` got the `'card'` default, with no error and no signal.
  
  Measured on both declaration faces before the fix, each with a control that had to hit:
  `schema.surface` appeared 0 times in `renderer.tsx` against `schema.placeholder` at 3 (one
  per registration) and `schema.processVisibility` at 1; and `ChatbotSchema`
  (`packages/types/src/complex.ts`) declared 34 keys, not this one. Two faces agreeing is
  what made the zero a reading rather than a bad query.
  
  The ruling adopted **wiring it** over deleting the row — the row names a real, shipped
  capability, and hiding it back inside the component would withdraw it from authors. It also
  matches this page's two existing resolutions of the same defect class, neither of which
  deleted a row: `requestBody` (objectui#6193) kept its row and documented the seam, and
  `maxToolRoundtrips` (objectui#5605) kept its row, marked it inert, and warns once at runtime.
  
  - `chatbot-enhanced` declares `surface?: ChatbotSurface` on its inline schema-extension
    type and forwards `schema.surface` to `<ChatbotEnhanced>`. The union is **imported** from
    `ChatbotEnhanced.tsx` rather than re-spelled, so there is one contract rather than two
    dialects that can drift (AGENTS.md #0.1).
  - The key joins the registration's `inputs` (designer + autocomplete surface) with
    `defaultValue: 'card'`, and deliberately **not** its `defaultProps` — mirroring
    `processVisibility`, so nothing materializes the key onto new nodes.
  - **The absent case is unchanged**: an unauthored `surface` is forwarded as `undefined`, so
    `<ChatbotEnhanced>`'s own `surface = 'card'` default still applies. This is pinned as
    hard as the authored direction, because it is what a careless
    `schema.surface ?? 'plain'` or a `defaultProps` entry would silently regress for every
    existing document.
  - `chatbot` and `chatbot-floating` do **not** gain the key: they render `<Chatbot>` and
    `<FloatingChatbot>`, which have no such chrome to switch. The docs row is therefore
    scoped to say the key applies to the enhanced registration — the table never again claims
    more than the registrations deliver.
  
  `renderer.surface.test.tsx` pins all of it through the real SDUI host rather than a bare
  component render, and asserts the rendered chrome rather than the forwarded prop, so a
  regression where the key is forwarded but no longer acted on is still red.
  
  ⚠️ **Dated note, 2026-09-27 — `maxToolRoundtrips` no longer keeps its row — objectui#5605.**
  Later in this same release `maxToolRoundtrips` is retired behind a tombstone: its props-table
  row is gone, it no longer warns at runtime, and authoring it on any chat node is refused by
  name with the agent's `planning.maxIterations` as the remedy. The sentence above that says it
  "kept its row, marked it inert, and warns once at runtime" is kept as the reading of this
  change; the objectui#5605 retirement entry states what an author gets now.
- d3499b3: `chatbot-floating` now fences its `<FloatingChatbot>` spread the same way its
  two sibling registrations (`chatbot`, `chatbot-enhanced`) already do —
  `{...toDomProps(props)}`, at the head of the element, instead of a raw
  `{...props}` spread at the end. This is a deliberate,
  user-visible behavior change, not a refactor:
  
  - **A message sent through a floating chatbot now actually renders.**
    Previously the authored `messages` seed (whatever array was on the node
    when it was authored) silently overrode the live runtime messages on every
    render, because the raw spread landed AFTER `messages={runtimeMessages}`.
    Neither the user's own message nor an `autoResponse` reply ever appeared —
    the identical send on `chatbot-enhanced` worked correctly. Fixed.
  - **`displayMode`, `systemPrompt` and `model` stop leaking as DOM attributes**
    on the panel's root element (`systemPrompt` / `model` are still read
    normally, by name, for the request they configure — only the second,
    unfiltered forward is gone). Closes objectui#4425's leak class on the one
    `plugin-chatbot` registration that had not closed it yet.
  - **Three undeclared keys go dark on `chatbot-floating` nodes:**
    `processVisibility`, `surface` and `showAvatars` reached the panel's
    `ChatbotEnhanced` through the raw spread even though `ChatbotFloatingSchema`
    never declared them. `ChatbotFloatingSchema` documents this explicitly and
    always has — the face never promised these keys — so this closes an
    accidental channel rather than removing declared behavior. A document that
    relied on any of the three to affect a floating node loses that effect;
    author them on a `chatbot-enhanced` node instead, where they are part of
    the declared, tested contract.
  
  `@object-ui/types`: `ChatbotFloatingSchema`'s doc comment is updated to match
  — no type-shape change, so nothing that imports the type needs to change.
- 0ea7054: Remove 37 runtime dependencies that no file in the declaring package consumes, and gate
  the direction so the next one cannot land (objectui#8198).
  
  `check:phantom-deps` judges imports that are not declared; nothing judged the reverse,
  so a declaration could outlive its last consumer indefinitely. That is what happened to
  `recharts` in `@object-ui/components` after objectui#7397 deleted its only importer — it
  was removed by hand on objectui#7625, and nothing would have reported the next one. The
  new `pnpm check:unused-deps` asks the reverse question over `dependencies` and
  `optionalDependencies` of every released package.
  
  **Potentially breaking, for consumers relying on hoisting.** Nothing these packages ship
  changes: their Vite `external` predicates are path-based and never read `dependencies`,
  so no built artifact moves. What changes is the install graph — a project that imports
  one of the removed packages while depending only on the ObjectUI package that used to
  drag it in will no longer resolve it. Declare it directly; that is the correct
  dependency edge in either case. The removals, by package:
  
  - `@object-ui/plugin-designer`: `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`, `@object-ui/fields`
  - `@object-ui/plugin-chatbot`: `react-markdown`, `react-syntax-highlighter`, `remark-gfm` (and the orphaned `@types/react-syntax-highlighter`)
  - `@object-ui/plugin-report`: `@object-ui/plugin-grid`, `clsx`, `react-i18next`, `tailwind-merge`
  - `@object-ui/plugin-map`: `@objectstack/spec`, `lucide-react`, `zod`
  - `@object-ui/runner`: `class-variance-authority`, `clsx`, `tailwind-merge`
  - `@object-ui/core`: `lodash`, `zod`
  - `@object-ui/layout`: `clsx`, `tailwind-merge`, and `react-dom` — which it pinned at an exact version in `dependencies` while also declaring it as a peer range, i.e. a library hard-depending on the renderer it asks its host to supply
  - `@object-ui/plugin-dashboard`: `clsx`, `tailwind-merge`, and the same `react-dom` defect
  - `@object-ui/plugin-ai`: `@object-ui/react`, `clsx`, `tailwind-merge`
  - `@object-ui/fields`: `clsx`, `tailwind-merge`
  - `@object-ui/console`: `@object-ui/react-runtime`, `sucrase`
  - `@object-ui/auth`: `@object-ui/types`
  - `@object-ui/plugin-calendar`: `@object-ui/fields`
  - `@object-ui/plugin-editor`, `@object-ui/plugin-markdown`: `@object-ui/react`
  - `@object-ui/react`: `react-hook-form`
  
  Every one was verified by a whole-package grep before removal — the name appeared nowhere
  under the package but its own manifest and CHANGELOG — and the whole workspace builds,
  type-checks and tests green afterwards.
- 411a132: `uiMessagesToChatMessages` / `uiMessageToChatMessage` now accept `@ai-sdk/react`'s
  `UIMessage[]` — the exact input the exported mappers are documented for
  (objectui#8214).
  
  **Not breaking.** The parameter type only got looser: every argument that compiled
  before still compiles. `minor` rather than `patch` because a published signature
  accepts input it refused before, which is a capability a consumer can newly rely on.
  
  `mapMessages.ts`'s local `AnyPart` is written to absorb whatever a producer hands the
  mapper — every other member is `string` / `unknown` — but `state` was typed against the
  OUTPUT contract (`ChatToolInvocation['state']`, the tool-invocation lifecycle). The AI
  SDK's own text and reasoning parts carry `state: 'streaming' | 'done'`, which is not in
  that union, so the deliberately-permissive input interface was on that one property
  STRICTER than the union it exists to absorb and the whole `UIMessage[]` assignment was
  refused (TS2345). An app that followed the README and drove `useChat()` itself had to
  add an `as never` / `as any` of its own, permanently disabling checking on that seam.
  
  `AnyPart.state` is now `string`, and the one read site narrows through an `isToolState`
  guard whose table is a `Record` over `ChatToolInvocation['state']` — so the output stays
  exactly as checked as before, and the table cannot drift from the union it guards.
  
  Small behaviour fix that falls out of the guard: a part carrying an unrecognized state
  string (an AI SDK v4 snapshot's `'result'`, say) used to pass through verbatim into
  `ChatToolInvocation.state`, fall past every branch in `getToolState`, and render a
  finished call as "Running" forever. It now normalizes to `undefined`, which is the
  documented "infer from `errorText` / `result`" case.
- 69a6fc1: feat(plugin-chatbot): `ChatbotEnhanced` takes an optional `surfaceContextTitle`, the tooltip of the surface-context chip
  
  The chip that `surfaceContextLabel` renders above the composer now accepts an
  optional `surfaceContextTitle`, rendered as the chip's `title`. A host can show
  a readable label on the chip and keep an internal identifier reachable on hover.
  The prop is additive: a caller that does not pass it renders the chip exactly
  as before, with no `title`.
- 4dbab84: Build the chat runtime's discriminated tool parts at the PRODUCER, and delete the last
  `as any` on the `useChat` call (objectui#8426; director seat, decision batch #86,
  2026-09-08, option A — contract-first).
  
  `useObjectChat`'s API-mode builder declared its part array as
  `Array<Record<string, unknown>>` and pushed plain objects into it. That is not the
  store's part union, and the mismatch was absorbed by a cast on the `messages` option
  rather than reported. Measured 2x2 on this branch, each leg mutated on disk with hash
  proof: with both that cast and the blanket one objectui#8378 removed gone, both
  type-check programs turn red with one `TS2322` each — `Record<string, unknown>` is not
  assignable to the store's part type. The builder now CONSTRUCTS each part, so the
  option is checked and the cast is gone.
  
  **Breaking, deliberately — `UseObjectChatOptions.initialMessages`.** A message's
  optional `parts` member is now declared as the store's own part array instead of
  `Array<Record<string, unknown>>`. Nothing in this repository sets it (the schema
  renderer passes `schema.messages`; app-shell passes the output of
  `hydratedMessagesToChatMessages`, whose literal declares no `parts`), so this is
  visible only to a host that hands `useObjectChat` pre-built parts — which is exactly
  the population the cast was hiding the mismatch from. Per this repo's version policy a
  breaking change ships as `minor`; migration is to build real parts (or drop `parts` and
  let the builder synthesize them from `content` / `toolInvocations`).
  
  Three behaviour changes ride with it, each measured rather than assumed:
  
  - **The three approval states are now reachable.** `approval-requested`,
    `approval-responded` and `output-denied` require the runtime's `approval` envelope
    alongside them; `ChatToolInvocation` gained that envelope in objectui#9229, and the
    builder now constructs those arms from it. Before this, such an invocation was
    emitted as an untyped object the store could not hold.
  - **The legacy authoring states are folded, not passed through.** `partial-call`,
    `call` and `result` are not runtime states; passing them through left the round-trip
    reader refusing them, so the invocation came back with no state at all. They now fold
    onto `input-streaming` / `input-available` / `output-available`.
  - **The dead `toolName` member is no longer written onto a `tool-*` part.** Only the
    dynamic-tool arm declares one, and the round-trip reader derives the name off the
    part's `type`, so dropping it is behaviour-preserving.
  
  An invocation that claims an approval state with no envelope to back it is not
  constructible, and no envelope is invented for it: the state is derived from the data
  the invocation does carry and the producer is told once, by name. An ObjectStack HITL
  approval (`pendingActionId` plus a `pending_approval` result) is deliberately NOT
  reported — it is carried by that id, and the mapper re-promotes the state from the
  result on the way back out.
  
  Also lifts the `approval` envelope in `mapMessages`' tool-invocation extraction, which
  closes the disagreement objectui#9229 left behind: the hydrated path carried the
  envelope while the live path dropped it. The lift lands in the same round as its first
  reader, rather than earlier as a declared-but-unread key.
- 3a43a15: `ChatToolInvocation` gains an optional `approval` envelope, and the Console's
  hydration mapper stops dropping it — together with `pendingActionId`
  (objectui#8442).
  
  Three AI SDK `state` values — `approval-requested`, `approval-responded` and
  `output-denied` — are states the SDK's own tool-part union cannot express
  WITHOUT an `{ id, approved?, reason?, isAutomatic?, signature? }` envelope.
  `hydratedMessagesToChatMessages` built each invocation
  from six fields and neither the envelope nor `pendingActionId` was one of them,
  so a rehydrated pending approval arrived carrying a state that says "a human must
  decide" and nothing a decision could be made with: `useHitlInChat` keys its index
  on `pendingActionId` and skips any invocation without one.
  
  The two halves arrive from different places and are lifted separately. The SDK
  envelope is persisted ON THE PART and is narrowed to its declared shape rather
  than cast (an `approval` with no usable `id` is refused, not passed through).
  `pendingActionId` is never a part key — in rehydrated history it exists only
  inside the tool RESULT — so it is derived with `detectPendingApproval`, the same
  parse the live mapper uses, now exported from `@object-ui/plugin-chatbot` so the
  two paths cannot disagree about one envelope rather than growing a second
  dialect of it.
  
  **`minor`, on the repo's written precedent — PM ruling, overriding the `patch`
  this was drafted at.** The lane's runtime test answers no: the member is optional,
  every value that parsed before still parses, and no chip, card or affordance
  changes for data that carries no envelope. But that test is about stored data,
  and what lands here is published SURFACE — two capabilities a consumer can newly
  rely on: the `ChatToolInvocation.approval` member, and the `detectPendingApproval`
  export. `.changeset/8214-chatbot-anypart-state-widen.md` settles that case in this
  repo in those words: *"`minor` rather than `patch` because a published signature
  accepts input it refused before, which is a capability a consumer can newly rely
  on."*
  
  The sequencing argument for `patch` was that objectui#8426's `minor` + `**BREAKING**`
  carrier should not be spent early. ⛔ It does not hold, for two measured reasons.
  **First, the level was never the signal.** This repo ships a breaking change AS
  `minor`, so what distinguishes objectui#8426's half is the `**BREAKING**` carrier,
  not the number beside the package — and that carrier is untouched by this
  declaration. **Second, `.changeset/config.json` puts every package in ONE `fixed`
  group**, so the released level is the maximum across all pending changesets
  regardless of what this file says. Declaring `patch` here therefore buys no
  smaller release and no preserved signal; it only makes the changelog line
  under-describe what shipped. ⇒ the accurate declaration is the cheap one.
  
  ⛔ Nothing is narrowed here. The envelope stays optional on purpose, and this
  card does not pair it with the approval states. That narrowing — the residual
  clause of the objectui#8426 ruling — ships under its own name and its own
  BREAKING banner: objectui#10018 sheds the three approval states from the
  authoring `state` union, so an AUTHORED invocation cannot declare one at all,
  with or without an envelope. On the runtime `ChatbotEnhanced.ChatToolInvocation`
  an approval state may still arrive with no envelope — an ObjectStack
  pending-action approval is carried by `pendingActionId` instead — and the
  envelope stays optional there too.
- 270f282: Six hand-rolled em-dash placeholders now draw the shared `EmptyValue` from
  `@object-ui/components` (objectui#8504), closing the *no accessible name* half
  of the class objectui#8491 / PR #8503 opened.
  
  **The accessibility defect.** Each site built its own `<span>` holding a bare em
  dash. `EmptyValue` carries three things none of them had: a `data-slot` of
  `empty-value`, an `aria-label` resolved through the i18n label hook, and
  `select-none` / `no-underline` / `pointer-events-none`. So a screen-reader user
  reaching one of these cells heard a naked punctuation mark, while a neighbouring
  cell drawn by a type-aware renderer was announced as "No value". Two of the
  sites make the inconsistency reachable inside one surface: the metadata list
  renders column 0's placeholder *inside the row's `<Link>`*, where the
  hand-rolled span inherited the link colour and stayed selectable, and the
  dashboard record drawer sits next to renderers that already returned the shared
  component.
  
  The six: the metadata list's `defaultCell` and the Audit tab's lock column
  (`@object-ui/app-shell`), the dashboard record drawer's empty `<dd>`
  (`@object-ui/plugin-dashboard`), the import wizard's saved-mapping transform
  cell (`@object-ui/plugin-grid`), the AI-approvals `JsonBlock`
  (`@object-ui/plugin-chatbot`), and the Public Forms object column
  (`@object-ui/console`).
  
  **A deliberate visual change, not a no-op.** Five sites drop
  `text-muted-foreground` (or `/60`) for the shared `text-muted-foreground/50`, so
  every placeholder in the workspace is now one colour. The glyph is unchanged
  everywhere. The sixth, `JsonBlock`, keeps its `text-xs` through `className`
  because it stands where a `text-xs <pre>` would and has no shared neighbour to
  match — its delta is the accessible name and the three affordances only.
  
  **Two adjacent lines in the same file, taken deliberately.** The AI-approvals
  drawer's `proposed_by` / `decided_by` fields fell back to a bare `'—'` text node
  inside a plain `<div>` — a different source spelling of the same rendered
  defect, individually verified on the card rather than swept up. They are
  converted too. `formatRelative`'s `if (!s) return '—'` is not: that helper is
  declared `: string`, so its fallback is not a node.
  
  Filled values are untouched in every path.
- 6ce89da: The 确认修改 (confirm changes) card now carries a UI-owned terminal state after approval (#5695): `detectReplayOutcome` lifts the confirm-replay envelope (`replay_*` tool results) into 应用中 / 已生效 / 已暂存为草稿（含内联发布）/ 未生效（含 publishError 首行）, rendered on the original card across the live, hydration/share, and localStorage-cache converters. A failed in-turn publish no longer rehydrates as an ordinary draft card with a live Publish button — the UI-rendered refusal is the layer a model cannot narrate over. New `console.ai.changesApplying/Applied/Drafted/Failed` keys in all ten locale packs.
- 63b4e0e: Fix the three breaks at the AI paywall moment (#7253), measured on a free plan's
  second build iteration when the cloud guardrail refuses "Confirm changes" with a
  429 `AI_DESIGN_QUOTA_EXHAUSTED`.
  
  - **The upgrade CTA no longer opens a 404.** It used to open a client-composed
    `${cloudBase}/apps/cloud-control/sys_environment`, which guessed the control
    plane's console mount, app slug and route — all three wrong — and landed on
    the API's `ENDPOINT_NOT_FOUND` JSON. `cloudInstallDeepLink` /
    `cloudPricingDeepLink` are replaced by `cloudConsoleUrl()`, the
    runtime-supplied cloud origin with no path appended; the control plane's own
    root redirect decides the landing page. The former
    `|| 'https://cloud.objectos.app'` default is gone: a runtime with no upstream
    cloud now renders no upgrade link at all rather than pointing a self-hosted
    user at the vendor's SaaS.
  - **The confirm card gets an explicit failure state.** A quota refusal parks the
    card on "not applied" with the server's own next step (reset tomorrow /
    upgrade) plus the upgrade action, instead of silently rolling back to
    "Confirm / Adjust" as though the click had never happened. Transient failures
    (offline, per-minute rate limit) still roll back, because retrying is the
    right next step there.
  - **The composer is no longer refilled with an already-delivered message.**
    Only text typed into the composer is restorable now; card-driven sends
    (confirm, approve, suggestion chips) send canned text the user never typed and
    no longer leave the previous prompt staged as if it needed resending.
- b842035: `useObjectChat().setMessages` now keeps the promise its declaration makes, and the
  `chatResult as any` that was hiding the gap is gone (objectui#8342).
  
  The member is declared `(messages: unknown[]) => void` and the hook returned
  `@ai-sdk/react`'s own `setMessages`, which accepts only its `UIMessage[]`.
  Parameters are contravariant, so that assignment is unsound — `tsc` reported it as
  a TS2322 the moment the cast came off, and the declared type was telling every
  consumer they could hand over an arbitrary array when the function underneath
  could not take one. Nothing broke only because no caller had yet taken the type at
  its word; one who did got a runtime failure the compiler had blessed.
  
  The parameter stays `unknown[]`. This package does not republish the SDK's pinned
  `UIMessage` on its own surface — the same call objectui#8214 made one file over
  for `AnyPart.state`, and typing this member against the SDK would re-break it on
  the next dependency bump. Instead the hook now wraps the SDK function and checks
  every element first: an object with a string `id`, a `'user' | 'assistant' |
  'system'` role, and a `parts` array — exactly the three members `UIMessage`
  requires. `parts` is checked for array-ness only, because the part union is open
  (a `data-*` part carries an author-defined payload) and restating it is the
  coupling this change exists to avoid.
  
  **Behaviour change, and the reason this is not a patch.** A value that is not a
  chat message is now REFUSED, not filtered and not passed on: the call throws a
  `TypeError` naming the offending index, and the SDK's store is left untouched
  because the whole array is validated before anything is written. Filtering was
  rejected deliberately — this is a re-hydration path where the caller's statement
  is "the thread is now exactly these messages", so dropping the failures would
  install a shorter thread that the `void` return makes undetectable. The declared
  TYPE does not move, so nothing that compiled stops compiling; what narrows is the
  set of values a consumer can successfully pass at runtime, which is the opposite
  direction from objectui#8214's widen.
  
  `@object-ui/app-shell`'s `useReconcileOnError` is the one in-repo consumer. Its
  payload comes from `toUIMessages`, which emits exactly `id` / `role` / `parts`, so
  it passes the check unchanged; and it already calls through a `try`/`catch` that
  falls back to the ordinary error banner, so a future malformed server payload
  degrades to "show the error" rather than to a quietly-truncated transcript.
- f157423: Studio workbench and AI tool cards speak the author's language (objectui#7254)
  
  - The Interfaces breadcrumb, canvas caption and navigation rail show the
    metadata label plus a translated kind; the internal `type · name` pair moves
    to the tooltip. An unlabelled nav leaf now falls back to its object name
    instead of rendering an empty row.
  - The Studio top-bar package switcher reads the package's human name from
    either position the packages endpoint serves it in, instead of degrading a
    registry-shaped entry to its reverse-domain id.
  - The dashboard property panel is localized: the spec's authoring form is
    overlaid through the platform's own `metadataForms.<type>` convention, so
    section headings, field labels, hints and the `header` composite's sub-fields
    render in Chinese (developer vocabulary such as "Tailwind units" is replaced
    with something an author can act on, not transliterated).
  - AI tool cards: tool titles resolve through `chatbot.tool.<name>` (all thirty
    platform-provided tools, ten locale packs), the header status badge is
    localized, and the plan count strip is a real plural family instead of an
    English `+ "s"` concatenation.
  - The tool card's header badge and its body badge now come from one producer:
    a proposal that has been confirmed, built or published no longer keeps a
    header reading "Awaiting Approval".

### Patch Changes

- ac15833: fix(plugin-chatbot): a reloaded multi-step build no longer shows an empty 「执行过程」 block under every step (objectui#10899)
  
  The conversation store persists each step of an agent turn as its own assistant
  row whose only text is a `(called …)` placeholder, so a reloaded build (the
  in-app dock, the Studio copilot) hydrates into one message per step. Each one
  rendered its tool row, then the italic 执行过程 note, then the message action
  bar — invisible until hover but full height — so every step read as an empty
  block with a large gap.
  
  - The 执行过程 note is now only the fallback for a placeholder turn that shows
    nothing else. A turn whose tool row, build panel or design panel is on screen
    does not repeat it.
  - The copy / regenerate bar renders only for a turn with visible prose. A
    prose-less step has nothing to copy, and Copy used to copy the internal
    placeholder.
- 7d82957: fix(plugin-chatbot): the proposed-plan card's actions wait until no turn is in flight
  
  The proposed-plan card renders as soon as `propose_blueprint` returns, but the
  turn that proposed it keeps streaming after that, and the server stores each of
  its remaining steps as it goes. Build it, Adjust and the one-click answer chips
  were live the whole time. In a cloud E2E run the user clicked Build it inside
  that window. The next turn was sent while the previous one was still being
  stored, and the stored history interleaved the two turns.
  
  These actions are now disabled while `isLoading` is true, on the structured plan
  card and on the fallback confirm card alike. `isLoading` is the signal that
  already turns the composer's send into a stop button. The actions come back once
  the response stream has been read to its end, and the buttons carry the native
  `disabled` attribute while they wait. The gate also covers two windows that a
  message's own `streaming` flag misses: a request that is out but has no reply
  yet, and a newer turn streaming below an older plan card.
  
  Ordering replayed history by turn in the conversation store is a separate
  server-side fix.
- be66b56: fix(plugin-chatbot): the confirm-changes card's actions wait until no turn is in flight
  
  The confirm-changes card renders as soon as a tool such as `update_metadata`
  returns `changes_proposed`, but the turn that proposed the change keeps
  streaming after that. Confirm and Adjust were live the whole time, and Confirm
  sends its confirmation straight away, so a click in that window sent the next
  turn while the previous one was still in flight. The proposed-plan card's
  actions were fixed for the same overlap.
  
  Confirm and Adjust are now disabled while `isLoading` is true, the signal the
  proposed-plan card's actions already wait on. They carry the native `disabled`
  attribute while they wait and come back once no turn is in flight. Because the
  signal is not tied to the card's own message, the gate also holds an older card
  while a newer turn is in flight below it, including a request that is out with
  no reply yet.
  
  Only those two buttons change. The card's other states render as before: the
  Applying badge, the blocked state after an AI quota refusal, the Confirmed
  badge, and the reply hint shown when the host passes no `onSendMessage`.
- 39f4309: Published typings from every `vite-plugin-dts` package now carry an explicit extension on
  every relative specifier, and a type error in the declaration build now fails the build
  instead of being printed and ignored (objectui#5439, objectui#5483).
  
  **Consumers on `moduleResolution: nodenext` or `node16` may see NEW type errors, and that
  is the fix working.** These packages re-export mostly through NAMED re-exports —
  `export { useObjectChat } from './useObjectChat'`. TypeScript could not follow the
  extensionless hop, but it still DECLARED the name, so the symbol resolved to a silent
  `any`. Nothing errored; consumers simply got no types. With the extension emitted, the
  symbol carries its real type, and any call site that was relying on the `any` now type
  checks for the first time. This is the mode that produced the 21 residual `TS7006` on
  `@object-ui/app-shell` reported against objectui#5365 — a type hole that opened quietly,
  unlike objectui#5365's own `export * from './ui'` packages where the same defect surfaced
  immediately as `TS2305: has no exported member`.
  
  410 extensionless relative specifiers across 19 packages were emitted before this change;
  the count is now 0 in all 22 packages that build typings through `vite-plugin-dts`.
  `@object-ui/fields` was already clean — its sources write explicit `.js` specifiers — and
  is wired so it stays that way.
  
  The second half changes no emitted output today: 22/22 packages built green unmodified, so
  making the declaration step's exit code honest turns nothing red. It changes what a FUTURE
  regression does — print and exit 0, versus fail the build.
- 01c9023: `AiPendingActionsInbox` speaks the session locale — every string in it, not only its timestamps (objectui#7173).
  
  The AI HITL approval inbox held its own relative-time helper returning hardcoded
  English (`'just now'`, `` `${min}m ago` ``), so a zh / ja / ar session read English
  relative times on every row. It is the fifth spelling of that helper in the repo,
  and the file had **no translation wiring at all** — the unwired-component shape,
  not the lookup-swap shape.
  
  It is therefore swept whole. objectui#7142 wired one string into an otherwise
  untranslated component and shipped something visibly half-done, and objectui#7149
  is what finishing that afterwards cost; the triage ruling on this card (2026-09-01)
  carried that forward as *sweep the file whole or leave it*. Everything the user can
  read now resolves from the locale packs: the card heading and description, the three
  tabs, the refresh button, all five status badges, the six column headings, the empty
  state, the row and drawer buttons, all nine drawer field labels, the outcome banner
  and the whole reject-reason dialog.
  
  **No new rows for the four relative-time branches.** `detail.justNow`,
  `detail.minutesAgo`, `detail.hoursAgo` and `detail.daysAgo` already existed,
  translated, in all ten packs, and cross-package key borrowing is this repo's settled
  convention rather than an open question — `ObjectGrid`, `ObjectKanban`, `ObjectTree`,
  `ListView`, `ObjectView`, `NavigationOverlay`, `RecordAttachmentsPanel`,
  `RecordDetailView` and `apps/console` all resolve `detail.*` from outside
  `plugin-detail`. One phrase on one kind of control should not get a second
  translation that can drift from the first.
  
  The rest of the sweep needed copy no pack had, so `@object-ui/i18n` gains an
  `aiApprovals` namespace: 38 keys, translated in all ten packs. It is deliberately
  separate from `approvalsInbox`, which is the human approval-**process** inbox — a
  different surface and a different feature, so no rows are shared with it. Four
  generic verbs are reused rather than forked (`common.refresh`, `common.cancel`,
  `common.loading`, `common.ok`).
  
  **⛔ The five relative-time helpers are not unified.** They differ in real behaviour
  — `Math.round` here against `Math.floor` in `plugin-detail`, thresholds 45s/30d
  against 60s/7d, different tails — so normalising them is a behaviour change wearing
  a refactor's clothes and needs its own card. This inbox's arithmetic is untouched,
  and three rows in the new suite exist only to pin it: 50s renders `1m ago` (a 60s
  threshold would still say "just now"), 90s renders `2m ago` (`Math.floor` gives
  `1m ago`), and 20d renders `20d ago` (a 7d threshold would already show a date).
  
  Two assembled English sentences became single interpolated keys — the outcome banner
  (`Approve for {{id}}: {{message}}`) and the drawer subtitle
  (`Tool {{tool}} on {{object}}`). Their word order differs per locale, which fragments
  around a `<code>` element cannot express, so the two identifiers lose their monospace
  styling. That is the deliberate cost of making those sentences translatable.
  
  Evidence: an `en`-only assertion cannot discriminate here, because each key's `en`
  value is byte-identical to the literal it replaced. The suite asserts in **zh and
  ar**, and the provider-less path separately, in its own file (`createI18n` installs
  itself as react-i18next's module-level global, so a provider-less render in a file
  that has already mounted a provider silently reads that pack instead of the defaults
  map). No inline `defaultValue` anywhere (objectui#3517).
  
  Two consequences of the sweep, both landed here rather than left for CI to find:
  
  `packages/app-shell/src/console/ai/__tests__/ConversationsSidebar.test.tsx` froze its
  `vi.mock('@object-ui/i18n', ...)` factory to a hand-written object. Its import graph
  reaches `plugin-chatbot`, which now resolves `createSafeTranslation` at module scope, so
  the frozen surface made that read `undefined` and the file died during COLLECTION — the
  objectui#6849 shape, which does not look like a test failure. It now spreads
  `importOriginal()` and overrides only `useObjectTranslation`. Measured, not guessed: of
  the 41 frozen `@object-ui/i18n` factories in the repo, running every one of them showed
  this to be the only file whose graph reaches the package.
  
  The ten pack blocks are locale DATA, and locale data lands in the console's eager
  `framework` chunk, so `scripts/check-eager-closure-budget.mjs` raises that chunk's
  ceiling from 512,000 to 524,000 gzipped bytes and re-pins its baseline onto a fresh
  measurement (502,405 to 514,863). Attributed by three console builds: the merge parent
  reads 510,192, this branch with the ten `aiApprovals` blocks cut reads 510,192 again, and
  this branch reads 514,863 — so the whole 4,671-byte delta is the pack data and nothing
  else. Headroom is kept at the line's own convention (9,137 bytes, 0.10x the regression
  the gate must catch) rather than widened; most of the overage was pre-existing drift, with
  the merge parent already at 510,192 of the 512,000 allowed.
- c6198c2: **Breaking for authored metadata:** `ComponentInput.label`, `ComponentInput.defaultValue` and
  `ComponentInput.advanced` are RETIRED on both faces (objectui#7493 item ① and objectui#7781;
  maintainer ruling A of 2026-09-06, immediate, no deprecation window; ADR-0049 enforce-or-remove).
  They are the three keys the manifest serializer does not forward, and nothing read them on any
  publication or consumption path.
  
  No manifest ever published them, so no consumer could ever have read them. `sdui-parser`'s
  serializer (`packages/sdui-parser/src/index.ts`) forwards exactly seven keys per input — `name`,
  `type`, `of`, `required`, `enum`, `binding`, `description` — so a value authored under any of the three
  never reached `sdui.manifest.json`, the generated JSX `.d.ts`, or a diagnostic; its boundary type
  has no slot for them; the registry's data-source seam reads `name` only; and neither the designer
  nor the app-shell inspectors consult registry `inputs` at all. A structural census over every
  `inputs:` array in the repository (re-measured on this change's merge-base, `name` 951 and `type`
  951 as the controls) counted the writes: `label` 908, `defaultValue` 245, `advanced` 9 — written on
  nearly every registration, read by nothing.
  
  FROM → TO, per key — all three **TOMBSTONED, not removed**, because the route was measured on
  the built face before it was chosen: `ComponentInputSchema` is a non-strict `z.object`, and an
  undeclared key parses GREEN and is silently STRIPPED, so a deletion would have swallowed 1,162
  authored values in silence. The tombstone is what makes the refusal loud and by name.
  
  - `label?: string` → `label?: never` on the interface, `retirementTombstone()` on the Zod mirror.
    Migration: delete the key. An input is identified by its `name` on every path that reaches it;
    nothing ever rendered a label for it.
  - `defaultValue?: any` → `defaultValue?: never` / `retirementTombstone()`. Migration: delete the
    key. The renderer's own fallback read IS the default; tell the author about it in `description`,
    which IS published. (Tightening the type to `unknown` was ruled out: it closes no error class,
    since nothing reads the value.)
  - `advanced?: boolean` → `advanced?: never` / `retirementTombstone()`. Migration: delete the key.
    No designer surface ever hid an "advanced" input; there is nothing to write instead.
  
  The retirement kit: `?: never` on `ComponentInput` (`packages/types/src/base.ts`), so authoring one
  is a `tsc` error at the registration site; `retirementTombstone()` on `ComponentInputSchema`
  (`packages/types/src/zod/base.zod.ts`), so an authored value is REFUSED at parse time with
  `code: 'invalid_type'`, the key named in the issue `path`, and the migration note as the message
  (one string, both channels). Pinned in
  `packages/types/src/__tests__/component-input-retired-keys-7493.test.ts`, which also holds a
  tree-scoped absence census over every `inputs:` array under `packages/**` and `apps/**`.
  
  Accept-set change, stated plainly for reviewers: a document that sets any of the three keys on a
  `ComponentInput` used to parse GREEN (the value was then dropped by the serializer) and now parses
  RED. Every in-repo authoring site — 1,199 keys across 110 registration files, the three standalone
  `ComponentInput[]` arrays and the two named input arrays `tsc` found included — is deleted in the same change, as the ruling's split rule
  requires; the `WidgetRegistry` seam no longer copies the widget-manifest values onto the synthesized
  `ComponentInput` (they fed nothing), and the data-source declaration `ELEMENT_DATA_SOURCE_INPUT`
  drops its `label`. The patch entries on the other packages record exactly that: their registrations
  stop authoring inert keys, with no runtime or published-manifest change.
  
  The nine test files that read `defaultValue` off a registration were re-pinned against the
  renderer's ACTUAL default (its own fallback read, or the `defaultProps` it ships) instead of the
  declaration that went away; two assertions that only restated the shadow default were dropped with
  the reason on the line.
  
  The in-repo zero is what was measured. Whether anything OUTSIDE this repository writes these keys
  is not measurable from here (the objectui#5674 limit); converting such a write from a silent drop
  into a named refusal is exactly what the tombstones buy. `WidgetInput`'s own `label` /
  `defaultValue` / `advanced` (the widget-manifest face) stay declared and writable — nothing has
  ruled on that face; that it now has no reader either is recorded as objectui#7911.
- 3e377c9: Retire `ChatbotSchema.displayMode` — and its copy on `ChatbotFloatingSchema` — as an
  ADR-0049 retirement tombstone, and remove the `chatbot-floating` registration's
  "Display Mode" designer control and its `defaultProps.displayMode: 'floating'` seed
  (objectui#7654, maintainer ruling B of 2026-09-05, director decision batch #44).
  
  ⚠️ **BREAKING for anyone authoring `displayMode` against a chatbot face in TypeScript.**
  Ships as `minor` per the launch-window convention: objectui's `major` is a cross-repo pin
  to `@objectstack`'s so that "same major means compatible" holds across the two repos
  (`scripts/check-changeset-no-major.mjs`), and objectui's own breaking changes ship as
  `minor` with the break named where it lands — this entry is the channel that carries it.
  
  ## What was retired, and why
  
  The node `type` — `chatbot-floating` versus `chatbot` / `chatbot-enhanced` — is the one
  selector of presentation. `displayMode` (`'inline' | 'floating'`) was a second spelling
  of that same choice, and no renderer has ever read it: `chatbot-floating` renders the
  trigger and panel unconditionally, and `chatbot` never looked at the key, so
  `displayMode: 'floating'` on a `chatbot` node produced no trigger and `'inline'` on a
  `chatbot-floating` node changed nothing. It was nevertheless declared on both faces,
  painted as a **Display Mode** control in the designer's property panel, and written as
  `'floating'` into every node the designer created — two surfaces teaching a switch that
  did not exist.
  
  Re-measured on this branch's base rather than inherited from the card: a whole-repo
  `git grep` census over tracked files, build output excluded, returned the declarations,
  the doc comments and parity-ledger entries beside them, one historical CHANGELOG line and
  two unrelated `displayMode` props on `GridField` / `MasterDetailForm` — no read. The same
  pass over `floatingConfig`, a key that IS read, returned 79 lines, so the instrument was
  not blind.
  
  FROM → TO:
  
  - `ChatbotSchema.displayMode?: 'inline' | 'floating'` → **`displayMode?: never`**, an
    ADR-0049 retirement tombstone whose comment points at `type` as the replacement.
  - `ChatbotFloatingSchema.displayMode?: 'inline' | 'floating'` → **`displayMode?: never`**,
    the same tombstone. objectui#7655 declared the key on the floating face with
    `ChatbotSchema`'s own lines precisely so this retirement would find it on both faces;
    leaving the copy typed would have kept the published face teaching the switch.
  - `chatbot-floating` `inputs`: the **Display Mode** control is removed.
  - `chatbot-floating` `defaultProps`: `displayMode: 'floating'` is no longer written into
    designer-created nodes.
  
  A control is restated, never deleted into a vacuum (`5f4514f7b`): the restatement of
  the removed control is the tombstone's guidance plus this note.
  
  **Migration.** Delete `displayMode` from any TypeScript literal typed as `ChatbotSchema`
  or `ChatbotFloatingSchema`; the presentation you wanted is already chosen by `type` —
  `'chatbot-floating'` for the trigger-and-panel, `'chatbot'` / `'chatbot-enhanced'` for
  inline. **No JSON document needs editing** — see the next section.
  
  ## Stored documents: runtime validation of this key is unchanged — zero before, zero after
  
  `displayMode` has never had a Zod arm — it sits in the `UnmirroredDeclared` ledger for
  both `complex.zod.ts#ChatbotSchema` and `#ChatbotFloatingSchema`, and `BaseSchema` is
  `.passthrough()` — so a stored document carrying `displayMode: 'floating'` (every node
  the designer ever created) parses green before this change and parses green after it,
  and the value is dropped at render time exactly as it always was.
  
  That is deliberate, and it is why this tombstone has **no `retirementTombstone()`
  half**: minting a mirror arm to refuse the key would be the declared-but-unmirrored axis
  (objectui#6152), a different defect, and a parse outcome the ruling did not ask for.
  `packages/types/src/__tests__/chatbot-display-mode-retired.test.ts` pins both twins'
  shapes as a **tripwire** — the same shape `a3eb5d07a` gave `triggerIcon` — so that if
  objectui#6152 ever mints an arm for `displayMode`, the pin goes red and whoever lands the
  mirror adds the `retirementTombstone()` half at that time, flipping the control rather
  than deleting it.
  
  ## Why a tombstone and not a deletion — measured on this carrier
  
  `ChatbotSchema` extends `BaseSchema`, which carries a `[key: string]: any` index
  signature, and on such a carrier deleting an optional member is **silent in every value
  shape**: the index signature defeats both excess-property checking and the weak-type
  check. Measured on this member with `tsc -p tsconfig.test.json`, a no-index-signature
  control carrier (`FloatingChatbotConfig`) lit in the same run:
  
  | route | fresh `'floating'` | fresh `'bogus'` | widened `'floating'` |
  |---|---|---|---|
  | declared (before) | clean | `TS2322` | clean |
  | deleted | clean | **clean** | clean |
  | tombstoned (after) | `TS2322` | `TS2322` | `TS2322` |
  
  Deleted, the member reads as `any` and even a wrong-typed value goes quiet. Tombstoned,
  **presence with any value** is a compile error — a channel deletion cannot produce on
  this carrier at all. On a `BaseSchema` carrier the two routes are loud-vs-silent, not
  louder-vs-quieter (the discriminator's carrier branch in its amended form, `5f8190c8c`).
  Prong 2 of that discriminator licenses the tombstone: the key was advertised in the
  3.3.0 release record (`CHANGELOG.md:578`) and its published comment taught it as the
  presentation switch. The deleted row is pinned in the test file as a live control — an
  undeclared key that rides both shapes with no directive — so the contrast cannot rot.
  
  ## Accept-set change, one line per face
  
  - **TypeScript.** A write of `displayMode` against either chatbot face used to compile
    and now does not.
  - **Runtime (Zod / `safeValidateSchema`).** Nothing changes at all — a stored document
    carrying the key parses green before and after, and keeps the value.
  - **Designer.** The **Display Mode** control disappears from the `chatbot-floating`
    property panel, and newly created nodes no longer carry the key.
  - **Manifest, author-time validator, and generated JSX props.** The `chatbot-floating`
    registration's `inputs` go from 20 entries to 19 and its `defaultProps` from 9 keys to
    8, so the manifest projected from them no longer lists the prop. Measured on both sides
    of this change: `validateTree` on a stored `chatbot-floating` node carrying
    `displayMode` goes from **0 diagnostics to exactly 1** — code `unknown-prop`, severity
    **`warning`**, message `` `<chatbot-floating> has no prop "displayMode"` `` — which is
    what the JSX/HTML authoring tier reports through `compile()`. In the same pair of runs
    the props interface `generateDts` derives from those same `inputs` drops from 20 members
    to 19, losing its `displayMode?: string` line, so a `.tsx` page written against those
    generated intrinsics no longer type-checks the attribute.
  
    **This is author-time only: no stored document stops parsing and nothing at render
    moves.** The value survives compilation — `compile()` returns a tree still carrying
    `displayMode: 'floating'`, byte-for-byte the same keys before and after — and a
    `warning` never blocks a page, because the page renderer filters the diagnostics to
    `severity === 'error'` before deciding whether to fail. Two neighbouring instruments are
    untouched and worth naming so the scope is not read wider than it is: `os validate` runs
    `safeValidateSchema`, the Zod path, and is silent on this key before and after; and the
    build-time `sdui-intrinsics.d.ts` artifact is generated from the PUBLIC tier, which does
    not contain `chatbot-floating` on either side of this change.
- 4ce14f1: One named, importable authoring-face type per `plugin-chatbot` registration:
  `ChatbotEnhancedSchema` and `ChatbotFloatingSchema` join `ChatbotSchema`
  (objectui#7655, under the objectui#6169 / #6172 family ruling — every component
  node has exactly one named, importable authoring-face type).
  
  `packages/plugin-chatbot` registers three components — `chatbot`,
  `chatbot-enhanced`, `chatbot-floating` — and `@object-ui/types` published ONE
  face for the family with `type` pinned to `'chatbot'`. An author annotating a
  `chatbot-enhanced` or `chatbot-floating` node either dropped to untyped JSON or
  annotated with `ChatbotSchema` and lied about `type`; the docs' floating example
  had to be a `json` fence because no `tsx` fence could compile. The two
  registrations' real key sets lived in anonymous `ChatbotSchema & { ... }`
  intersections local to the renderer, referenceable by nothing outside that file.
  
  ## The shape, and why not the smaller diff
  
  One interface per registration, not `ChatbotSchema['type']` widened to the union
  of the three keys. The union would give three nodes ONE type and re-open what
  #6169 closed — a single interface declaring keys only some of its own `type`
  values read — and this card exists because the family's declarations had already
  drifted from its reads. Each face declares what ITS registration reads, censused
  per key on the PR's base (one `schema.KEY` read per registration body in
  `renderer.tsx`, lit by keys that are NOT shared: `processVisibility` 0 / 1 / 0,
  `floatingConfig` 0 / 0 / 1), and the twenty keys all three read are picked off
  `ChatbotSchema` by name (`ChatbotSharedKey`) so they stay one declaration:
  
  - **`ChatbotEnhancedSchema`** (`type: 'chatbot-enhanced'`): the shared twenty,
    plus `maxHeight` and `processVisibility` (read here, not by the floating
    panel), plus `enableMarkdown`, `enableFileUpload`, `surface` (`'card' |
    'plain'`, objectui#6687) and the `onClear` runtime slot — four keys
    `ChatbotSchema` never declared.
  - **`ChatbotFloatingSchema`** (`type: 'chatbot-floating'`): the shared twenty,
    plus `enableMarkdown`, `enableFileUpload`, `onClear`, and the two keys it
    declares alongside `ChatbotSchema` — `floatingConfig` (`FloatingChatbotConfig`)
    and `displayMode`. No `maxHeight`, `processVisibility` or `surface`: the
    floating registration has no named read for any of them. (At this change its
    trailing raw props spread still carried authored keys into the panel —
    `processVisibility`, `surface` and `showAvatars` were live there, measured
    through the real host — and this face neither declared nor promised that
    accidental channel, which was tracked on a card of its own. That card has since
    fenced the spread (`d3499b315`) the way the two sibling registrations do, so those three keys
    are dark on `chatbot-floating` now; no member this face declares depended on
    the channel.)
  - Neither face declares `ChatbotSchema`'s six legacy members (`loading`,
    `showAvatars`, `userAvatar`, `assistantAvatar`, `markdown`, `height`) — no
    registration reads them by name — and neither redeclares `disabled`, which
    stays `BaseSchema`'s `boolean | string` (`c93b4d5f3`).
  
  **`ChatbotSchema` is unchanged.** It keeps `displayMode` and `floatingConfig`
  (declarations verbatim), and the floating face declares the same two, so
  `ChatbotSchema['displayMode']` and `ChatbotSchema['floatingConfig']` stay the
  typed members they were — the `a3eb5d07a` `triggerIcon` tombstone keeps its
  reach on `chatbot` nodes, now pinned on the node. `floatingConfig`'s doc comment
  is rewritten on both faces: the old text said it was "only used when
  `displayMode` is `'floating'`", which was false — it is read by `chatbot-floating`
  alone and forwarded to the panel. `displayMode` is RULED RETIRED — objectui#7654,
  maintainer ruling B (2026-09-05): `?: never` tombstone, designer control and
  `defaultProps` seed removed, in that card's own change. This change carries the
  key untouched on both faces (still unmirrored, still read by nothing) so that PR
  finds the member exactly as ruled, and a tripwire test pins that any value still
  parses green until that PR flips it.
  
  **New published symbol:** `ChatbotSharedKey`, the string-literal union of the
  twenty keys all three registrations read. It is exported from `complex.ts`
  because an exported interface may not extend a `Pick` over a private name
  (TS4022), so it is emitted into `dist/complex.d.ts` and is reachable through the
  published `@object-ui/types/complex` subpath (it is not re-exported from the
  package entry). It is a census, not an authoring face.
  
  ## Zod twins, in lockstep
  
  `@object-ui/types/zod` gains `ChatbotEnhancedSchema` and `ChatbotFloatingSchema`
  (and `ComplexSchema` routes the two new discriminants). Every declared key is an
  arm except: the three runtime slots (`onError`, `onSend`, `onClear`), refused by
  name per objectui#6124; and, on the floating twin only, `floatingConfig` (no
  `FloatingChatbotConfig` mirror exists — minting one is objectui#6152's axis) and
  `displayMode` (unmirrored on `ChatbotSchema`'s twin too; retired by ruling on
  objectui#7654 and executed there). The twins mirror the API body params under the
  key the renderer reads, `requestBody`, and inherit `body` as the children slot —
  they do not copy `ChatbotSchema`'s `body` naming collision.
  
  **Accept-set change, stated plainly:** a `chatbot-enhanced` or `chatbot-floating`
  document parsed through the family's only twin used to fail on `type`; through
  its own twin it now parses, and the keys the twin declares are VALIDATED where
  they rode through `.passthrough()` unexamined before (`surface: 'frameless'`,
  `enableMarkdown: 'yes'` and `requestBody: 'x'` are refused). A `chatbot` node's
  parse outcome is unchanged: `ChatbotSchema`'s twin did not move.
  
  ## `@object-ui/plugin-chatbot`
  
  The `chatbot-enhanced` and `chatbot-floating` registrations type `schema` as the
  published faces and drop the anonymous intersections. One consequence:
  `chatbot-floating` used to write `disabled={schema.disabled}` and then spread
  `{...props}` AFTER it — and `SchemaRenderer` always includes `disabled: verdict
  || undefined` in those props, so the raw read was overridden on every render.
  With `disabled` honestly typed as `boolean | string` the raw union cannot be
  forwarded into the panel's `boolean` prop, so the registration now names the
  host verdict (`disabled: hostDisabled`) the way its two siblings have since
  objectui#4431. No render outcome moves; the pin renders through the real host
  both ways.
  
  This ships as `minor` for `@object-ui/types` because it widens the published
  surface with two new node types, two new Zod twins and one new type alias;
  `ChatbotSchema`'s own accept set does not move: objectui's major is pinned to `@objectstack`'s
  (`scripts/check-changeset-no-major.mjs`), and objectui's own contract changes
  ship as `minor` with the semantics spelled out — as above.
  
  ⚠️ **Dated note, 2026-09-27 — the shared census is nineteen keys, not twenty — objectui#5605.**
  Later in this same release `maxToolRoundtrips` is retired behind a tombstone: no
  registration reads it, so it leaves `ChatbotSharedKey`, and `ChatbotSchema` declares it
  instead as a `?: never` member that the other two faces pick by name, refused by name on
  the zod twins. The "twenty keys" above is kept as the reading of this change; the
  objectui#5605 retirement entry states what the three faces declare now.
  
  **Correction, 2026-09-30 (objectui#6152, round 4).** The "Zod twins" section above says the floating twin leaves `floatingConfig` unmirrored because no `FloatingChatbotConfig` mirror exists. That was true when this change was written, and it no longer is: objectui#6152 round 4 minted that mirror and declared `floatingConfig` on the `chatbot-floating` twin, judged member by member. The same round declared `requestBody` on `ChatbotSchema`'s twin, so all three chatbot twins now share one `requestBody` arm. `displayMode` stays unmirrored on both twins, as this entry says.
  
  **Correction, 2026-10-01 (objectui#6152, round 5).** The section above says `ChatbotSchema` keeps `floatingConfig` as a typed member, so the `triggerIcon` tombstone reaches `chatbot` nodes. That is no longer true: objectui#6152 round 5 retired `ChatbotSchema.floatingConfig` on both faces, because the `chatbot` registration never read it. The member is a `?: never` tombstone on the TypeScript face and a named refusal on the zod twin, so a `chatbot` node refuses the whole key. `ChatbotFloatingSchema.floatingConfig` is unchanged; it never inherited the base member.
- e627724: Merge an authored `className` into the floating chat panel instead of replacing it
  (objectui#8078).
  
  `<FloatingChatbot>` ended its `<ChatbotEnhanced>` element with a bare
  `className="h-full border-0 rounded-none"` literal written **after**
  `{...chatbotProps}`. A later JSX prop always wins over an earlier spread, so the
  `className` a `chatbot-floating` node authored — correctly forwarded the whole way,
  since the registration destructures it as its own named prop — was silently
  replaced. It type-checked, it parsed, and it did nothing to the rendered panel:
  the styling escape hatch AGENTS.md #3 requires every widget to expose
  (*"Always expose `className` in schema props so users can override via JSON"*),
  exposed and inert. Every sibling in this package already merges through `cn()`.
  
  The three classes are now the panel's **default** fit rather than its property:
  `cn("h-full border-0 rounded-none", chatbotProps.className)`. This repo's `cn` is
  `twMerge(clsx(...))`, so the last conflicting utility wins — an author who declares
  `rounded-xl` or `border-2` on a floating node now gets it, while an author who
  declares nothing about size still gets the borderless, square, container-filling
  inner surface the surrounding panel chrome expects. A node that authors no
  `className` renders exactly the class list it rendered before; that control is
  pinned beside the fix.
  
  `maxHeight="100%"`, two lines up, has the identical shape and is **deliberately
  kept forced** rather than merged — a ruling, recorded in a comment at the line.
  `ChatbotFloatingSchema` does not declare `maxHeight` and the `chatbot-floating`
  registration forwards none (that authoring face says the key is "NOT declared, on
  purpose", for this very reason), so nothing authored is dropped there, while
  `<ChatbotEnhanced>`'s own `'500px'` default would cap the conversation well inside
  a panel that can be 800px tall — or the whole viewport in fullscreen.
  
  The card recorded that it had measured the defect statically and "not yet confirmed
  through a live render". The pin added here is that render: a `chatbot-floating` node
  mounted through the real SDUI host, asserting on the rendered panel's own class list
  — red before the fix, green after, with the panel's own `h-full` still present beside
  the authored classes.
- e5a28b9: A confirm-gate preview no longer counts as the commit that settles the card before it
  (objectui#8343).
  
  `builtPlanIds` decided a proposed plan had been built from the tool NAME alone —
  `tool.toolName === 'apply_blueprint'`. On an iteration turn where the user did not say
  the magic phrase ("直接搭建" / "just build it"), `apply_blueprint` hits its own
  confirm gate and returns `{status:'awaiting_confirmation'}`: it built nothing and is
  itself waiting for the user. That still marked the earlier `propose_blueprint` card
  已搭建, collapsing its "Build it" button into an inert badge — and the
  `apply_blueprint` card carries no button of its own, so the turn was left with **no
  confirm affordance at all** while the assistant's prose asked the user to confirm one.
  The only way forward was guessing "确认" into the composer.
  
  A build now only counts when the invocation is not a confirm-gate preview
  (`!isProposalResult(tool.result)`) — the same fact the tool header already reads to say
  "Awaiting Approval". A still-running `apply_blueprint` (no result yet) keeps counting,
  so the objectui#432 guard against re-triggering an in-flight build is unchanged.
  
  The sibling `confirmedChangeIds` memo carried the same defect one level down: it
  inferred "this later call committed" from the ABSENCE of a rich `proposedChanges` card,
  and that detector additionally requires ≥1 parseable change row — so a later same-tool
  call that WAS a preview but produced no card (an empty `changes: []`) silently settled
  the pending 确认修改 card. It now reads the preview fact directly too.
- bddf1cf: Fold an authored `role: 'tool'` before it seeds the AI SDK store, instead of asserting
  it away (objectui#8443).
  
  `useObjectChat`'s `aiInitialMessages` builder wrote `as 'user' | 'assistant' | 'system'`
  over the role at both of its arms. The authoring contract accepts `role: 'tool'`,
  `normalizeMessages` deliberately does not narrow it, and `renderer.tsx` passes
  `schema.messages` straight through as `initialMessages` — so in API mode the store was
  seeded with a value outside its own union, declared as one of three roles it was not.
  
  Measured against the real `@ai-sdk/react` 4.0.68 / `ai` 7.0.65 before the change: the
  client store holds the out-of-union role verbatim — nothing recognises it, nothing
  renders it distinctly — and the SDK's own downstream entry points then reject it.
  `convertToModelMessages` throws `AI_MessageConversionError: Unsupported role: tool`, and
  `validateUIMessages` throws `AI_TypeValidationError` naming `["system","user","assistant"]`
  at `[0].role`. Both legs were read with an in-union control on the identical shape, which
  converted and validated cleanly.
  
  Both arms now call `toRuntimeRole(...)` — the package's single expression of this fold
  and the named decision of objectui#4399, the same one the render seam already applies:
  `'tool'` renders as an assistant bubble. **Behaviour change on the API-mode leg**: an
  authored `'tool'` message now seeds the store as `'assistant'` rather than `'tool'`. Its
  content, parts and tool invocations are untouched, and the other three roles are
  unchanged — `'system'` in particular keeps its own role and its centred pill.
  
  Local mode is deliberately unaffected: an authored `'tool'` role still reaches the hook's
  own `messages` surface unchanged and is folded only at the render seam, which is what
  `ObjectChatMessage` is a statement about.
  
  Deleting the assertions also re-arms the compile-time tripwire the seam was built to
  provide — `chatMessageAdapter.ts` records that "a new authored `role` makes
  `toRuntimeRole` unassignable", and an `as` let a future role past these two lines
  silently.
- a78cd37: Dates and numbers across the console and the plugins format in the session's
  display locale instead of the machine's (objectui#9909).
  
  Every one of these faces handed `Intl` — directly, or through a formatter called
  without one — either no locale tag or an explicit `undefined`, which is not "the
  user's locale": it is the locale of the machine the browser runs on, which is
  neither of this repository's two locale channels.
  A German or Spanish session therefore read, beside a translated label, a date or
  an amount grouped and decimal-marked the machine's way — and an amount with
  inverted separators does not read as unformatted, it reads as a different
  number. They now go through `useDisplayLocale()` (tenant regional default, then
  the active UI language, then `'en'`), and a plain helper takes that tag from its
  caller. The surfaces:
  
  - **`@object-ui/fields`** — `GridField`'s numeric and currency cells (list mode
    and computed columns) and both total cells. The same cell helper's date branch
    already used the display locale, so a single grid row read two conventions at
    once.
  - **`@object-ui/plugin-charts`** — ISO-date x-axis ticks, compact y-axis ticks,
    the single-value face, spec `format` strings and the tooltip value.
  - **`@object-ui/app-shell`** — the organization invitations, members and
    accept-invitation dates; marketplace version dates; the AI conversation row's
    older-than-a-week date and its tooltip; the build-debug token count; the
    record approvals timeline; and the metadata-admin audit, history, external
    datasource snapshot, schema-browser row estimate, flow-run start and job
    next-fire faces. The audit, history and flow-run panels format these in the
    DISPLAY locale, not in the `locale` prop they take for their UI strings
    (`AuditPanel` defaults that prop to `'en-US'`; `HistoryPanel` and
    `FlowRunsPanel` leave it optional).
  - **`@object-ui/console`** — the approvals inbox's timestamp tooltips, amounts
    and payload summary; the audit log's timestamp column; the flow runs table and
    its run detail.
  - **`@object-ui/components`** — the export dialog's record counts and the debug
    panel's event times.
  - **`@object-ui/plugin-form`** — the analytics submission count, the
    master-detail subtotal / tax / total stack and the edit-conflict dialog's
    "their save" time.
  - **`@object-ui/plugin-chatbot`** — the approvals inbox's past-30-days date and
    the times stamped on local-mode chat messages (the user's and the
    auto-response).
  - **`@object-ui/plugin-dashboard`** — the record-count badge, and the currency
    and date-format branches of `renderFieldValue`, which was handed the display
    locale and spent it only on its percent branch.
  - **`@object-ui/plugin-grid`** — the record-detail panel's inferred currency
    value and the mobile card's amount line, siblings of date cells already on the
    display locale.
  - **`@object-ui/plugin-designer`** — `VersionHistory`'s version times.
  
  A host that mounts one of the components that newly read the display locale with
  NO `I18nProvider` now gets react-i18next's once-per-module `NO_I18NEXT_INSTANCE`
  notice in the console on the first such mount; the faces still render, in the
  channel's `'en'` last resort, and mounting an `I18nProvider` (as the console
  does) avoids the notice.
  
  **Additive API** (nothing that compiled before stops compiling):
  
  - `@object-ui/types`: `ValidationContext` gains an optional `locale`. At this
    change, the `@object-ui/core` validation engine prints the `date_min` /
    `date_max` bound in it; omitted, `Intl` follows the runtime default, as
    `formatDisplayNumber` already declares for a caller with no locale in hand.
  
    ⚠️ **Dated note, 2026-09-25 — that engine (`ValidationEngine`) is removed from
    `@object-ui/core` by a later change; `ValidationContext.locale` stays declared in
    `@object-ui/types`, and at that change nothing in `@object-ui/core` reads it —
    objectui#7659.**
  
    ⚠️ **Dated note, 2026-09-27 — `ValidationContext` itself is removed from
    `@object-ui/types` by a later change, with the rest of the Phase 3.5
    validation types it belonged to, so the `locale` member this entry adds no
    longer exists — objectui#10719.**
  - `@object-ui/plugin-report`: `exportReport`, `exportAsHTML` and `exportAsPDF`
    take a trailing optional `locale` for the exported file's "Generated:" time,
    and `LiveExportOptions` gains an optional `locale` that `exportWithLiveData`
    forwards. Omitted, the time uses the display channel's own last resort
    (`'en'`), never the machine's locale. `ReportViewer` passes the session's
    display locale. The locale is deliberately NOT a `ReportExportConfig` member:
    that type is authored report metadata, and a display locale belongs to the
    session.
  
  **One census, repository-wide.** `plugin-detail`'s machine-locale census pin
  (objectui#9786) is now a single test, `machineLocaleCensus-9909.test.ts` in
  `@object-ui/i18n`, covering every workspace package whose manifest depends on
  `@object-ui/i18n`. It refuses any call site that passes nothing, `undefined`,
  the `'default'` pseudo-tag (a subtag no locale data answers, so `Intl` resolves
  it to the machine's locale) or a hard-coded tag, unless the site is declared
  with its reason — for example the `catch` fallback for a tag `Intl` itself
  rejected, or an ISO formatter feeding `<input type="date">`. Each declared site
  is counted exactly, so deleting one without its entry is refused too. The
  per-package pin it replaces is deleted. The runtime tripwire that observes the
  argument each locale-taking call (`Intl` constructors, `Date` and `Number`
  `toLocale*`) actually receives moved into the private `@object-ui/test-support`
  package, and every surface above is pinned with it: the same data under two
  declared locales must render differently, NO locale-taking call may receive the
  machine's locale (nothing, `undefined` or `'default'`), and the surface's own
  calls must receive the declared tag. A call carrying another declared tag, such
  as the `'en'` of the session's UI language, is tolerated by design: only the
  machine's locale is the defect.
- 79a4b8f: Recognize the landed AI quota ledger vocabulary in the chat error path
  
  `parseAiQuotaError` now accepts the three SCREAMING_SNAKE ledger codes the cloud
  token guardrail emits (`AI_ALLOWANCE_EXHAUSTED`, `AI_DESIGN_QUOTA_EXHAUSTED`,
  `AI_DATA_CHAT_TRIAL_EXHAUSTED`) alongside the legacy lowercase trio, which stays
  readable for producers that have not converged yet. The companion fields
  (`messageEn` / `upgrade` / `topUp` / `resetsTonight`) are now read from the
  declared envelope's `error.details` as well as their legacy top-level position,
  with the declared position winning.
  
  A quota-exhausted user gets the upgrade / top-up CTA again instead of the
  generic "Response failed" banner. The per-turn message cap's generic
  `QUOTA_EXCEEDED` deliberately keeps its existing rate-limit path — it has no
  upgrade or top-up next step.
- cc3366b: The built-moment transition (#5799) now fires on auto-publish environments too: `detectBuiltAppPackage` reads the raw build envelope (`status:'drafted'` OR `'published'`, packageId + an `app` item), because an auto-publish posture rewrites apply_blueprint's envelope to `published` and the drafted-only `draftReview` lift never fired there — measured live on staging, where reopening a built conversation stayed on the full page.
- a31adc6: `useObjectChat` no longer rebuilds its `DefaultChatTransport` on every render
  (objectui#4187).
  
  The transport `useMemo` listed the caller's `body` and `headers` in its dep list.
  Both are object props and every caller passes a fresh literal each render — the AI
  page's chat pane builds its `body.context` inline — so the memo never hit and a
  transport was constructed on every render of every chat surface, which during a
  streaming turn is once per token batch.
  
  `body` and `headers` are now read through refs inside
  `prepareSendMessagesRequest`, the idiom this hook already uses for the live model
  (`modelRef`) and the handoff conversation id (`parentConvRef`), and they are gone
  from the dep list. Unlike memoizing at each call site, a future caller cannot
  undo it.
  
  No user-visible behaviour changes: `@ai-sdk/react` keeps the transport in a ref
  and re-keys its `Chat` only on `chat`/`id` (verified against the installed
  4.0.68), which `useObjectChat` passes neither of, so the message thread was never
  at risk — the rebuild was pure waste. The one real difference is *when* the two
  values are sampled: a send now reads them at send time, so it observes the values
  of the most recent render instead of those of the last render that happened to
  rebuild the transport. That is never staler than before, and it is pinned by
  `useObjectChat.transportIdentity.test.tsx`.
- 8ea3bee: fix(plugin-chatbot): localize the build-progress panel, which was an English island (objectui#7388)
  
  Every label the build panel is HANDED was already localized — the host passes
  `openBuiltAppLabel`, `designBuiltAppLabel`, `previewDraftLabel` and the three
  connection cues through its own `t()`. Every string the panel OWNED was a
  literal in the component, so a fully Chinese conversation watched its app get
  built under `Building your app…`, over `Objects` / `Views` / `Dashboards` /
  `App` / `Sample data` row headings — one per row, on every build — and a
  `+N more` overflow counter.
  
  All of them now resolve through the console's pack as `chatbot.build.*`, added
  to all ten locales. Behaviour for a known phase is unchanged in English, and
  the unknown-artifact-type fallback still renders the raw type rather than a
  raw i18n key.
- fb336df: Move `lucide-react` from `^1.31.0` to `^1.43.0` in every package that declares it, and
  repair what the jump breaks, so icons resolved from a STRING keep drawing a glyph.
  
  Measured once against the installed 1.43.0 artifact when this change was made; nothing in
  the repository re-derives these readings. Across the jump lucide removes no runtime export,
  no public type name and no `lucide-react/dynamic.mjs` name, and every name this repository
  imports from `lucide-react` resolves. Exactly one key leaves the runtime `icons` record:
  `Trash2`, retired in favour of `trash`.
  
  What a user sees change:
  
  - Icons the lazy icon seam draws (`resolveIcon`, objectui#9251) get their path data again.
    lucide 1.43.0 icon modules export their path data inside `__iconData` and no longer
    export `__iconNode`; the seam now reads both. Reading only `__iconNode` against 1.43.0
    leaves every such glyph an empty box, with nothing thrown or logged.
  - `DetailView`'s delete action and three schema-catalog examples spell their icon
    `trash`, not `trash-2`, so they keep resolving. The glyph is unchanged: 1.43.0's `trash`
    path data is byte-identical to the `trash-2` path data of 1.31.0 and 1.35.0. Anything
    that already authored `trash` now draws that same artwork, because lucide moved it under
    the `trash` name; a few other glyphs were also redrawn upstream.
  - Icons imported as COMPONENTS carry lucide 1.43.0's own classes: one class per declared
    alias (a spinner renders `class="lucide lucide-loader-circle lucide-loader-2 ..."`), and
    no longer the class lucide used to derive from the PascalCase key where that differs
    (`ArrowDown01` no longer carries `lucide-arrow-down01`). The canonical
    `lucide-<icon name>` class is still there, so a `.lucide-loader-circle` selector still
    matches.
  - Icons resolved from a STRING through the seam keep the classes they had: `lucide`, the
    canonical `lucide-<icon name>` class and the key-derived class. They do not carry
    lucide's per-alias classes. That is a maintainer ruling (objectui#8941, option C): the
    alias list lives only inside each lazily loaded icon module, and it was not moved into
    the eager name list. A selector that targets an alias class matches a component-imported
    icon and not a string-resolved one. This also dates the example in the objectui#9251
    entry: `trash-2` no longer resolves as a string, so no seam-drawn glyph carries
    `lucide-trash2 lucide-trash-2`; a digit-bearing name that still resolves, such as
    `arrow-down-0-1`, carries `lucide-arrow-down01 lucide-arrow-down-0-1`.
- 0fce2ef: `maxToolRoundtrips` on `ChatbotSchema` is deprecated: it is inert, and an author
  who sets it is now told so instead of being left believing the documented cap
  applies (objectui#5605).
  
  The key was declared authorable in `@object-ui/types` (interface and zod, with a
  description), threaded from the authored document through the chatbot renderer at
  three call sites, accepted by `useObjectChat`, given a default — and then dropped.
  Measuring the installed chat runtime says it cannot be honoured from here rather
  than that someone forgot to wire it: `@ai-sdk/react`'s `useChat` takes `ChatInit`
  plus throttle/resume, and `ChatInit` declares exactly one loop control — the
  boolean predicate `sendAutomaticallyWhen` — and no numeric cap under any
  spelling. The numeric knob was removed from `useChat` in a major, and its
  successor was renamed through `continueUntil` to `stopWhen` / `stepCountIs`,
  which the installed `ai` package declares only on `generateText`, `streamText`
  and the tool-loop agent settings — all server-side. ObjectUI is backend-agnostic,
  so it owns no server loop to cap either, and putting the number in the request
  body would only move the same dead key one hop onto a wire contract no backend
  reads.
  
  This is stage one of a two-stage retirement, so nothing an author already wrote
  breaks: the key still parses, still carries its declared shape, and the renderer
  still threads it. What changes is that it is now marked `@deprecated` in the
  interface, the zod description and the docs, and that authoring it logs a
  one-time notice naming the knob that does work — `planning.maxIterations` on the
  agent. A follow-up removes the declaration once this deprecation has shipped in a
  release.
  
  ⚠️ **Dated note, 2026-09-27 — the key is retired behind a tombstone, not staged for removal — objectui#5605.**
  This deprecation never shipped: it was still a pending changeset when the seat ruled
  arm A on the card, so no release carries the "deprecated, still accepted" state this entry
  describes. Later in this same release `maxToolRoundtrips` is refused by name on all three
  chat nodes, the one-time notice and the renderer pass-throughs are gone, and the key is no
  longer an option of `useObjectChat`. The rest of this entry is kept as the reading of this
  change; the objectui#5605 retirement entry states what an author gets now.
- a392e1c: 「打开这条记录 →」卡片——ask 的记录交接终于有了客户端的另一半
  
  服务端半边（cloud#1659 的 `open_record`）先落了地，实测发现它是**半活的**：agent 发出
  `status:'record_handoff'`、回答说「点击上方链接打开」，而上方根本没有链接——控制台
  有 `build_handoff` 的探测器，这个状态一处都不认识，信号被原样丢弃。
  
  按五步补齐：`detectRecordHandoff`（含持久化 `{type:'text',value}` 包裹形状——replay
  信封那课的规矩）→ live 映射提升 → 水合提升 → 卡片渲染 → 宿主回调。
  
  两个设计点：
  
  - **app 段点击时现场解析**。记录路由要 `/apps/:app/:object/record/:id`，交接载荷只有
    对象和记录 id；宿主回调用一次同源元数据读取 `_packageId` 再导航，不给 agent 增加
    它未必知道的参数。
  - **刻意不做「被取代」置灰**。builder 卡的旧 prompt 会过时，旧的记录链接不会——记录
    不因为有新交接而失效。
  
  真机闭环验证：问「把《沉默的大多数》标记成已读」→ 卡片渲染
  （`沉默的大多数 — 把阅读状态改为已读`）→ 点击 → 落在
  `/apps/app.hdke/hdke_book/record/<id>` 详情页，「编辑」在手边。
  
  缺任一 id 的交接在探测器就被丢弃，与服务端的拒绝对称——指向空处的卡片比散文更糟。
- ad404e0: Confirm-replay dispatch errors (bare `{error: …}` envelopes) now resolve the 确认修改 card instead of leaving it on 应用中 forever: `detectReplayOutcome` classifies them as a provisional failure, and a later successful authoring result in the same turn (the model self-repairing, e.g. after an `object not found` on a blueprint-local name) supersedes it via `detectAuthoringVerdict` — so the card never says 未生效 over a change that actually landed. Real publish failures (`publishFailed` envelopes) are never superseded. Measured live on the local rig, 2026-08-24.
- eddc1dd: The Studio copilot tells the agent WHAT the user is discussing (cloud#1610 send half): `ChatPane` accepts a `surfaceContext` and sends it as `context.surface` on every turn (the transport reads the body per send, so it stays fresh); the Studio copilot derives it from the URL alone — the `:tab` pillar segment plus the `?surface=type:name` deep-link the pillars already mirror, so the artifact carries its type discriminator (page/object/dashboard/report). A display chip above the composer (「正在讨论：…」, new `console.ai.discussing` key in all ten packs) makes the sent context visible instead of invisible grounding.
- 9a9977c: 工具卡片的名字终于有了 i18n 通道（此前中文界面里必然是英文）
  
  实测（cloud#1658，全中文环境）：
  
  ```
  统计一下每个阅读状态各有多少本书
    Describe object    已完成   执行过程     ← 工具名英文
    Visualize data     已完成   执行过程     ← 工具名英文
    已统计完成，各阅读状态的书本数量如下：…    ← 其余全中文
  ```
  
  卡片上每一处都本地化了——状态、动作、回答——**唯独工具名不能**，因为
  `humanizeToolName` 是个纯英文构词器（`describe_object` → `Describe object`），
  名字从未经过翻译，任何语言包都够不着它。而"它现在在做什么"恰恰是用户最需要读懂的一步。
  
  现在它接受一个可选的 `translate`（形状即 `useSafeTranslate()`），按
  `chatbot.tool.<tool_name>` 查；查不到就回落到与今天完全一致的英文标题。
  
  **这一步只打通通道，不改变任何现有显示**：不传 translate 时行为逐字不变（测试的第一组
  就在钉这一点），语言包也还没有条目。后续两件事各自独立、可分别推进：
  把两个调用点接上 `useSafeTranslate()`；以及按需往语言包里补 `chatbot.tool.*`。
  先落通道是因为——在通道存在之前，翻译工作根本无处可放。
  
  回落刻意交给英文标题而非原始名：语言包缺条目时显示 `Describe object`（与今天相同），
  而不是 `describe_object`（比今天更差）。
- Updated dependencies [7b10bef]
- Updated dependencies [97abedc]
- Updated dependencies [b46c58f]
- Updated dependencies [a507334]
- Updated dependencies [ad694ac]
- Updated dependencies [6f96fca]
- Updated dependencies [afb2284]
- Updated dependencies [3ac2de8]
- Updated dependencies [0aacecc]
- Updated dependencies [63f4f92]
- Updated dependencies [777fca2]
- Updated dependencies [c131d9e]
- Updated dependencies [5f00ff4]
- Updated dependencies [c9e073a]
- Updated dependencies [7b395d8]
- Updated dependencies [0879812]
- Updated dependencies [8cedb0d]
- Updated dependencies [162621b]
- Updated dependencies [4c6f549]
- Updated dependencies [6cc910b]
- Updated dependencies [061f5e8]
- Updated dependencies [2dd4d3f]
- Updated dependencies [e686f4d]
- Updated dependencies [4ab4f1b]
- Updated dependencies [b57107d]
- Updated dependencies [e3ea4f9]
- Updated dependencies [bb5d4ee]
- Updated dependencies [dc666f7]
- Updated dependencies [3335767]
- Updated dependencies [8b1f066]
- Updated dependencies [af243c1]
- Updated dependencies [cff4b77]
- Updated dependencies [961ceaa]
- Updated dependencies [f3f4e4c]
- Updated dependencies [a05c350]
- Updated dependencies [1dbb993]
- Updated dependencies [2b5f509]
- Updated dependencies [808f339]
- Updated dependencies [6cf5999]
- Updated dependencies [274e14a]
- Updated dependencies [8c10f4f]
- Updated dependencies [90dac98]
- Updated dependencies [6096f20]
- Updated dependencies [544aca2]
- Updated dependencies [ea02938]
- Updated dependencies [a14fb23]
- Updated dependencies [ae98f1d]
- Updated dependencies [f98eddf]
- Updated dependencies [ce6bd99]
- Updated dependencies [a5b08c9]
- Updated dependencies [86982ac]
- Updated dependencies [cdefa2a]
- Updated dependencies [0961d5e]
- Updated dependencies [6276478]
- Updated dependencies [5e67837]
- Updated dependencies [ff14e29]
- Updated dependencies [9b28151]
- Updated dependencies [64563a9]
- Updated dependencies [1a5003f]
- Updated dependencies [09ab32b]
- Updated dependencies [8acc51b]
- Updated dependencies [ea9d17f]
- Updated dependencies [45362a3]
- Updated dependencies [2a943bf]
- Updated dependencies [93a689d]
- Updated dependencies [4357a27]
- Updated dependencies [e5f4343]
- Updated dependencies [3261e64]
- Updated dependencies [f5178a2]
- Updated dependencies [2ad3671]
- Updated dependencies [8740e86]
- Updated dependencies [d22b37b]
- Updated dependencies [1daf477]
- Updated dependencies [3d614ea]
- Updated dependencies [6c2f3c5]
- Updated dependencies [fb13e85]
- Updated dependencies [c2d8659]
- Updated dependencies [e0f8202]
- Updated dependencies [ac2d6f1]
- Updated dependencies [9fbbb17]
- Updated dependencies [c3a26cc]
- Updated dependencies [a66e58e]
- Updated dependencies [d89492c]
- Updated dependencies [9a5f998]
- Updated dependencies [9327397]
- Updated dependencies [17cc3a3]
- Updated dependencies [02e6d36]
- Updated dependencies [4758b33]
- Updated dependencies [4758b33]
- Updated dependencies [f905090]
- Updated dependencies [9c78ebe]
- Updated dependencies [9c78ebe]
- Updated dependencies [12809a5]
- Updated dependencies [7afc81d]
- Updated dependencies [f9c06ef]
- Updated dependencies [5ad3b88]
- Updated dependencies [f9d772b]
- Updated dependencies [97b6c21]
- Updated dependencies [26ca2ad]
- Updated dependencies [41ae65b]
- Updated dependencies [baac95a]
- Updated dependencies [13220af]
- Updated dependencies [29b45f6]
- Updated dependencies [39b8d51]
- Updated dependencies [17b323e]
- Updated dependencies [b956e69]
- Updated dependencies [33e58d8]
- Updated dependencies [256b4c9]
- Updated dependencies [c5ec15c]
- Updated dependencies [fec3b1a]
- Updated dependencies [b8e0941]
- Updated dependencies [0c50f18]
- Updated dependencies [1dae95a]
- Updated dependencies [e32dae1]
- Updated dependencies [30b11ad]
- Updated dependencies [4aebea0]
- Updated dependencies [f976774]
- Updated dependencies [3d6badf]
- Updated dependencies [25cb364]
- Updated dependencies [a60539b]
- Updated dependencies [de1b879]
- Updated dependencies [c6678b1]
- Updated dependencies [0638322]
- Updated dependencies [e3782d2]
- Updated dependencies [db0beb2]
- Updated dependencies [997ce38]
- Updated dependencies [ae0b9d3]
- Updated dependencies [ad1785c]
- Updated dependencies [3b469c8]
- Updated dependencies [990a2d6]
- Updated dependencies [1c84036]
- Updated dependencies [1c84036]
- Updated dependencies [6650259]
- Updated dependencies [4f8b7f8]
- Updated dependencies [9e6619f]
- Updated dependencies [f6ae5e2]
- Updated dependencies [eb97ce6]
- Updated dependencies [7343376]
- Updated dependencies [b2683a2]
- Updated dependencies [dded788]
- Updated dependencies [b45d463]
- Updated dependencies [54a7830]
- Updated dependencies [f3135a4]
- Updated dependencies [b5696d3]
- Updated dependencies [3f9d926]
- Updated dependencies [e978ed5]
- Updated dependencies [6a7f24e]
- Updated dependencies [b3c96d6]
- Updated dependencies [8d0ca91]
- Updated dependencies [c30c8dd]
- Updated dependencies [244d516]
- Updated dependencies [deca847]
- Updated dependencies [ac15833]
- Updated dependencies [ac15833]
- Updated dependencies [e2dffc9]
- Updated dependencies [328abeb]
- Updated dependencies [dd0d78f]
- Updated dependencies [24d3e65]
- Updated dependencies [95a7c8d]
- Updated dependencies [e227156]
- Updated dependencies [cc4e476]
- Updated dependencies [92970c4]
- Updated dependencies [d570eaa]
- Updated dependencies [4b742f4]
- Updated dependencies [42687ba]
- Updated dependencies [6cd8f66]
- Updated dependencies [24a0f14]
- Updated dependencies [797a30f]
- Updated dependencies [b4075c0]
- Updated dependencies [9b85600]
- Updated dependencies [e327c89]
- Updated dependencies [2eaf5be]
- Updated dependencies [bf7ab35]
- Updated dependencies [99878d8]
- Updated dependencies [3c13675]
- Updated dependencies [63ab761]
- Updated dependencies [0eb9f36]
- Updated dependencies [ae582b7]
- Updated dependencies [51c2949]
- Updated dependencies [a4b017e]
- Updated dependencies [8732846]
- Updated dependencies [559a2e2]
- Updated dependencies [db11afd]
- Updated dependencies [154075a]
- Updated dependencies [582edef]
- Updated dependencies [19f484f]
- Updated dependencies [0a78a20]
- Updated dependencies [615346d]
- Updated dependencies [75dcc81]
- Updated dependencies [55a12a8]
- Updated dependencies [edfcf5a]
- Updated dependencies [0a3e540]
- Updated dependencies [c021b35]
- Updated dependencies [f61dab1]
- Updated dependencies [b0a05dd]
- Updated dependencies [dd5ff19]
- Updated dependencies [54997ff]
- Updated dependencies [81f8498]
- Updated dependencies [a782fa7]
- Updated dependencies [1d6a23d]
- Updated dependencies [0645133]
- Updated dependencies [76e9df0]
- Updated dependencies [0ecaa7d]
- Updated dependencies [b24f93a]
- Updated dependencies [6158e4c]
- Updated dependencies [cff8641]
- Updated dependencies [c27b575]
- Updated dependencies [84b275c]
- Updated dependencies [0e6e76b]
- Updated dependencies [bf43afa]
- Updated dependencies [385ebc5]
- Updated dependencies [858eafb]
- Updated dependencies [a8c5509]
- Updated dependencies [c2a8d23]
- Updated dependencies [0ffc423]
- Updated dependencies [3cc4fe5]
- Updated dependencies [cd5b19a]
- Updated dependencies [cd5b19a]
- Updated dependencies [17dc167]
- Updated dependencies [20d23be]
- Updated dependencies [20d23be]
- Updated dependencies [2e3da72]
- Updated dependencies [1263e40]
- Updated dependencies [e6bc087]
- Updated dependencies [9419df1]
- Updated dependencies [8bab157]
- Updated dependencies [a7557a7]
- Updated dependencies [7d074ba]
- Updated dependencies [6158e4c]
- Updated dependencies [6158e4c]
- Updated dependencies [52aad5c]
- Updated dependencies [18d1a0a]
- Updated dependencies [7fed09d]
- Updated dependencies [58da8ae]
- Updated dependencies [a8b9889]
- Updated dependencies [138ad45]
- Updated dependencies [138ad45]
- Updated dependencies [5262f7d]
- Updated dependencies [6aa029b]
- Updated dependencies [2124d04]
- Updated dependencies [be52115]
- Updated dependencies [770cc5b]
- Updated dependencies [1a88ce2]
- Updated dependencies [a1a44d6]
- Updated dependencies [e0a9c67]
- Updated dependencies [5638529]
- Updated dependencies [5638529]
- Updated dependencies [d0fba91]
- Updated dependencies [c476be0]
- Updated dependencies [c82ff39]
- Updated dependencies [6c3da53]
- Updated dependencies [31987bd]
- Updated dependencies [3c3ce15]
- Updated dependencies [063119f]
- Updated dependencies [e100589]
- Updated dependencies [304f611]
- Updated dependencies [e46ee77]
- Updated dependencies [f9c8c4e]
- Updated dependencies [6e9c8d2]
- Updated dependencies [9547063]
- Updated dependencies [3f6efd6]
- Updated dependencies [55d18c6]
- Updated dependencies [c4ab6d0]
- Updated dependencies [0e9058b]
- Updated dependencies [c4ab6d0]
- Updated dependencies [5988b6b]
- Updated dependencies [6158e4c]
- Updated dependencies [00ccdf7]
- Updated dependencies [9d9ed54]
- Updated dependencies [4a1adb7]
- Updated dependencies [4a1adb7]
- Updated dependencies [50c73fe]
- Updated dependencies [ca3de72]
- Updated dependencies [83e3f83]
- Updated dependencies [401611b]
- Updated dependencies [2c0ddf2]
- Updated dependencies [4abc0aa]
- Updated dependencies [f560ded]
- Updated dependencies [2b188fa]
- Updated dependencies [b654d4e]
- Updated dependencies [f68e0a0]
- Updated dependencies [aea682a]
- Updated dependencies [fcdc8ec]
- Updated dependencies [2d576e4]
- Updated dependencies [8366acc]
- Updated dependencies [95e58a3]
- Updated dependencies [9d7419b]
- Updated dependencies [fc7db05]
- Updated dependencies [9ed8d0f]
- Updated dependencies [c73cdb5]
- Updated dependencies [6f5719e]
- Updated dependencies [d0097af]
- Updated dependencies [432882b]
- Updated dependencies [64dae8e]
- Updated dependencies [b06e374]
- Updated dependencies [06a8af5]
- Updated dependencies [6a91586]
- Updated dependencies [a04d7c6]
- Updated dependencies [5ccc500]
- Updated dependencies [f3c2bb0]
- Updated dependencies [978507b]
- Updated dependencies [778138e]
- Updated dependencies [9801765]
- Updated dependencies [9cebfca]
- Updated dependencies [460575f]
- Updated dependencies [d796c8d]
- Updated dependencies [594704f]
- Updated dependencies [d3995fe]
- Updated dependencies [1b1d772]
- Updated dependencies [d88e20f]
- Updated dependencies [2d7304d]
- Updated dependencies [636b236]
- Updated dependencies [4172589]
- Updated dependencies [d6d8fb9]
- Updated dependencies [64d624d]
- Updated dependencies [053fdc8]
- Updated dependencies [41b7ce3]
- Updated dependencies [ae476b8]
- Updated dependencies [39f4309]
- Updated dependencies [95bad12]
- Updated dependencies [d2fb6ef]
- Updated dependencies [7cd3987]
- Updated dependencies [ee3b878]
- Updated dependencies [e304a4e]
- Updated dependencies [fda49e5]
- Updated dependencies [490d9a9]
- Updated dependencies [fc62bb4]
- Updated dependencies [41df893]
- Updated dependencies [0cba1b7]
- Updated dependencies [00f3eb5]
- Updated dependencies [1ec291c]
- Updated dependencies [453dbaa]
- Updated dependencies [95f8704]
- Updated dependencies [f8cdbf2]
- Updated dependencies [69a2163]
- Updated dependencies [24e027e]
- Updated dependencies [2c3cd1b]
- Updated dependencies [e176053]
- Updated dependencies [e30ed15]
- Updated dependencies [90665e0]
- Updated dependencies [8d3a529]
- Updated dependencies [5ac2e2c]
- Updated dependencies [194fae1]
- Updated dependencies [7e19d03]
- Updated dependencies [b08b7eb]
- Updated dependencies [1e946c9]
- Updated dependencies [546ddf7]
- Updated dependencies [864154e]
- Updated dependencies [b023625]
- Updated dependencies [75bd83d]
- Updated dependencies [44d075b]
- Updated dependencies [40c479a]
- Updated dependencies [971d387]
- Updated dependencies [ee851c3]
- Updated dependencies [6414dfd]
- Updated dependencies [a8d5c71]
- Updated dependencies [905b21f]
- Updated dependencies [88e9109]
- Updated dependencies [2c45966]
- Updated dependencies [db3a600]
- Updated dependencies [3a3db76]
- Updated dependencies [0d723a3]
- Updated dependencies [0c95d3d]
- Updated dependencies [3e4fa2c]
- Updated dependencies [b5b928a]
- Updated dependencies [6fd2cf7]
- Updated dependencies [5fa06c4]
- Updated dependencies [52a43de]
- Updated dependencies [195052f]
- Updated dependencies [e4559d1]
- Updated dependencies [2c71482]
- Updated dependencies [129bcc5]
- Updated dependencies [a26b9e4]
- Updated dependencies [5ef9c4f]
- Updated dependencies [46f0bb4]
- Updated dependencies [06b82b8]
- Updated dependencies [8ec11e1]
- Updated dependencies [6f81384]
- Updated dependencies [22ba927]
- Updated dependencies [f8c70f4]
- Updated dependencies [5d3a2d1]
- Updated dependencies [8f1d995]
- Updated dependencies [b362c1b]
- Updated dependencies [f9c34df]
- Updated dependencies [dddb942]
- Updated dependencies [00c665e]
- Updated dependencies [29754cf]
- Updated dependencies [d7de534]
- Updated dependencies [3c2b6f7]
- Updated dependencies [6e88630]
- Updated dependencies [b84dc18]
- Updated dependencies [ac8abb0]
- Updated dependencies [9d86e1d]
- Updated dependencies [3a5817f]
- Updated dependencies [99a3c2d]
- Updated dependencies [5961030]
- Updated dependencies [f24de8b]
- Updated dependencies [c8ea8af]
- Updated dependencies [9602dc8]
- Updated dependencies [3190414]
- Updated dependencies [4e480f5]
- Updated dependencies [38a123c]
- Updated dependencies [299102e]
- Updated dependencies [30c73cd]
- Updated dependencies [830ed58]
- Updated dependencies [d7acad6]
- Updated dependencies [45a9aeb]
- Updated dependencies [713db46]
- Updated dependencies [c71e14d]
- Updated dependencies [bf3a03c]
- Updated dependencies [cb55718]
- Updated dependencies [748494b]
- Updated dependencies [5967be0]
- Updated dependencies [831be72]
- Updated dependencies [29cb85b]
- Updated dependencies [3e028c8]
- Updated dependencies [d0889e2]
- Updated dependencies [ce503e5]
- Updated dependencies [f20dcf0]
- Updated dependencies [12402a9]
- Updated dependencies [aff3d7a]
- Updated dependencies [4ca30d0]
- Updated dependencies [7a5da14]
- Updated dependencies [fff9645]
- Updated dependencies [9c3b7ce]
- Updated dependencies [2c1c967]
- Updated dependencies [9486ac6]
- Updated dependencies [9486ac6]
- Updated dependencies [4d5f9b4]
- Updated dependencies [d6ceb8d]
- Updated dependencies [dc4365c]
- Updated dependencies [e321d52]
- Updated dependencies [969ba84]
- Updated dependencies [4c68077]
- Updated dependencies [7977ff9]
- Updated dependencies [3beef6d]
- Updated dependencies [06b8c42]
- Updated dependencies [46b9bc9]
- Updated dependencies [b97790a]
- Updated dependencies [dbd5194]
- Updated dependencies [7c9b044]
- Updated dependencies [d47de51]
- Updated dependencies [3fe6463]
- Updated dependencies [b392674]
- Updated dependencies [4f3a1e2]
- Updated dependencies [31ab372]
- Updated dependencies [846889b]
- Updated dependencies [2acd8e1]
- Updated dependencies [26896c6]
- Updated dependencies [67fc3b0]
- Updated dependencies [33a3b3c]
- Updated dependencies [b87f15b]
- Updated dependencies [045d20b]
- Updated dependencies [a2d2515]
- Updated dependencies [c18d099]
- Updated dependencies [adb2a86]
- Updated dependencies [03380aa]
- Updated dependencies [4562ea5]
- Updated dependencies [3619792]
- Updated dependencies [3561bd2]
- Updated dependencies [bf97b98]
- Updated dependencies [320374d]
- Updated dependencies [b0d308d]
- Updated dependencies [40f34b4]
- Updated dependencies [8063bcb]
- Updated dependencies [b74a859]
- Updated dependencies [d4493fd]
- Updated dependencies [240b80f]
- Updated dependencies [77cb489]
- Updated dependencies [bfaa158]
- Updated dependencies [777e5c6]
- Updated dependencies [0c386dd]
- Updated dependencies [9e37d9b]
- Updated dependencies [5ad86dd]
- Updated dependencies [16a725f]
- Updated dependencies [4dfdcc3]
- Updated dependencies [6a449fc]
- Updated dependencies [446d93d]
- Updated dependencies [ecd9cb2]
- Updated dependencies [98d4108]
- Updated dependencies [0e3b3be]
- Updated dependencies [a29ae2d]
- Updated dependencies [220c18d]
- Updated dependencies [00d3f09]
- Updated dependencies [4388f71]
- Updated dependencies [0b1ac58]
- Updated dependencies [c93b4d5]
- Updated dependencies [c1fe272]
- Updated dependencies [3cab570]
- Updated dependencies [8ad218d]
- Updated dependencies [3e41187]
- Updated dependencies [5f78953]
- Updated dependencies [639114c]
- Updated dependencies [639114c]
- Updated dependencies [1490691]
- Updated dependencies [1f31d3a]
- Updated dependencies [d1842ab]
- Updated dependencies [78ca238]
- Updated dependencies [d8ec8d6]
- Updated dependencies [351eb31]
- Updated dependencies [866cd1d]
- Updated dependencies [20c04b2]
- Updated dependencies [01c9023]
- Updated dependencies [48c19bd]
- Updated dependencies [a6d8b8d]
- Updated dependencies [4b5bb95]
- Updated dependencies [b652514]
- Updated dependencies [adbda1b]
- Updated dependencies [adbda1b]
- Updated dependencies [8952395]
- Updated dependencies [e2b3826]
- Updated dependencies [0348bc9]
- Updated dependencies [e8c553b]
- Updated dependencies [2e32ed4]
- Updated dependencies [3ed3eec]
- Updated dependencies [7c3df8f]
- Updated dependencies [a4514e8]
- Updated dependencies [db3896c]
- Updated dependencies [b9f5ff1]
- Updated dependencies [e75f4c9]
- Updated dependencies [19f1639]
- Updated dependencies [4704aa4]
- Updated dependencies [47547d0]
- Updated dependencies [1bee5d0]
- Updated dependencies [858cd72]
- Updated dependencies [cfc9b6d]
- Updated dependencies [554f2b6]
- Updated dependencies [72f55c9]
- Updated dependencies [26e06d7]
- Updated dependencies [669d71b]
- Updated dependencies [ed27d7c]
- Updated dependencies [52c8cf7]
- Updated dependencies [2ceb43a]
- Updated dependencies [7cdd2b9]
- Updated dependencies [52c8cf7]
- Updated dependencies [3399704]
- Updated dependencies [71a4a53]
- Updated dependencies [7bf244b]
- Updated dependencies [f0bb9fa]
- Updated dependencies [81a2eb1]
- Updated dependencies [caa0cd3]
- Updated dependencies [caa0cd3]
- Updated dependencies [20cb8db]
- Updated dependencies [25c7d58]
- Updated dependencies [00d2fa6]
- Updated dependencies [77b2a18]
- Updated dependencies [c6198c2]
- Updated dependencies [721d1e0]
- Updated dependencies [c2f0f48]
- Updated dependencies [1237ae4]
- Updated dependencies [2f61238]
- Updated dependencies [51eb515]
- Updated dependencies [c354ce5]
- Updated dependencies [8fe8e5c]
- Updated dependencies [feac439]
- Updated dependencies [9ae871d]
- Updated dependencies [efbd566]
- Updated dependencies [2a5bf45]
- Updated dependencies [9587fc9]
- Updated dependencies [e62c44e]
- Updated dependencies [daf9d57]
- Updated dependencies [23b9958]
- Updated dependencies [c15d7ec]
- Updated dependencies [5d0876c]
- Updated dependencies [f7ace0a]
- Updated dependencies [b041b9c]
- Updated dependencies [ce2aaef]
- Updated dependencies [544ecba]
- Updated dependencies [2ce2612]
- Updated dependencies [bc640ec]
- Updated dependencies [1e215c4]
- Updated dependencies [da6e191]
- Updated dependencies [3e377c9]
- Updated dependencies [a3eb5d0]
- Updated dependencies [4ce14f1]
- Updated dependencies [aef97e5]
- Updated dependencies [2af1fa7]
- Updated dependencies [c14d3a0]
- Updated dependencies [a137d0c]
- Updated dependencies [caf477f]
- Updated dependencies [f6375da]
- Updated dependencies [967e5d8]
- Updated dependencies [c907a9c]
- Updated dependencies [a4611b3]
- Updated dependencies [20316ba]
- Updated dependencies [d3499b3]
- Updated dependencies [91f9276]
- Updated dependencies [309c75e]
- Updated dependencies [c9f9bae]
- Updated dependencies [18897a4]
- Updated dependencies [8b7ea39]
- Updated dependencies [a915064]
- Updated dependencies [dcbf0b2]
- Updated dependencies [52cac38]
- Updated dependencies [93fea2e]
- Updated dependencies [1422a92]
- Updated dependencies [d05fe17]
- Updated dependencies [a480f79]
- Updated dependencies [f08d1a8]
- Updated dependencies [64a252d]
- Updated dependencies [786bc91]
- Updated dependencies [75fca96]
- Updated dependencies [7ca6ddd]
- Updated dependencies [f1cd290]
- Updated dependencies [5a41ce7]
- Updated dependencies [8d50bc2]
- Updated dependencies [604476d]
- Updated dependencies [d1bebb0]
- Updated dependencies [95bf128]
- Updated dependencies [335abea]
- Updated dependencies [edea22a]
- Updated dependencies [0f5cadf]
- Updated dependencies [4f9f1ee]
- Updated dependencies [66e8b2a]
- Updated dependencies [aa083cd]
- Updated dependencies [12b5992]
- Updated dependencies [b93e245]
- Updated dependencies [c842594]
- Updated dependencies [290de37]
- Updated dependencies [e1c27e4]
- Updated dependencies [8c8da45]
- Updated dependencies [8cd8eb5]
- Updated dependencies [cf1d29e]
- Updated dependencies [1bd79c8]
- Updated dependencies [af9e957]
- Updated dependencies [b1030c7]
- Updated dependencies [c974edf]
- Updated dependencies [ad852b6]
- Updated dependencies [6778809]
- Updated dependencies [7fb22a1]
- Updated dependencies [ad66d79]
- Updated dependencies [0758bd8]
- Updated dependencies [ee4d19f]
- Updated dependencies [496d31d]
- Updated dependencies [0ea7054]
- Updated dependencies [9a853f2]
- Updated dependencies [cb847fd]
- Updated dependencies [ee70287]
- Updated dependencies [3e98e13]
- Updated dependencies [a695f50]
- Updated dependencies [fc32921]
- Updated dependencies [4eaa835]
- Updated dependencies [8f9d87a]
- Updated dependencies [b1777ae]
- Updated dependencies [24845c4]
- Updated dependencies [6f864cf]
- Updated dependencies [24d1edd]
- Updated dependencies [645087c]
- Updated dependencies [33f4a19]
- Updated dependencies [6e9a3d4]
- Updated dependencies [4a292d2]
- Updated dependencies [5323168]
- Updated dependencies [841dd2b]
- Updated dependencies [3014fc0]
- Updated dependencies [dacb402]
- Updated dependencies [846cec0]
- Updated dependencies [91facae]
- Updated dependencies [b38014e]
- Updated dependencies [474797d]
- Updated dependencies [704e695]
- Updated dependencies [a407bd6]
- Updated dependencies [317dbce]
- Updated dependencies [309728c]
- Updated dependencies [aa08d7e]
- Updated dependencies [3a43a15]
- Updated dependencies [868e825]
- Updated dependencies [f76f436]
- Updated dependencies [ce45a03]
- Updated dependencies [421544b]
- Updated dependencies [fb01022]
- Updated dependencies [e9d9212]
- Updated dependencies [ecfb693]
- Updated dependencies [abc1b18]
- Updated dependencies [81a51db]
- Updated dependencies [67749c7]
- Updated dependencies [507b61b]
- Updated dependencies [512c84b]
- Updated dependencies [c300267]
- Updated dependencies [fb3a101]
- Updated dependencies [d4733f2]
- Updated dependencies [7c9145f]
- Updated dependencies [1570eac]
- Updated dependencies [f391ede]
- Updated dependencies [f5cfbbd]
- Updated dependencies [f5cfbbd]
- Updated dependencies [8b532cb]
- Updated dependencies [64c3cdd]
- Updated dependencies [4d65991]
- Updated dependencies [c42554e]
- Updated dependencies [555b4ec]
- Updated dependencies [1ccfc23]
- Updated dependencies [542718f]
- Updated dependencies [7f27bc5]
- Updated dependencies [0a174f3]
- Updated dependencies [676f677]
- Updated dependencies [f95b140]
- Updated dependencies [541ce4e]
- Updated dependencies [6479086]
- Updated dependencies [d79f525]
- Updated dependencies [d1865d2]
- Updated dependencies [55ba3ff]
- Updated dependencies [f1190b0]
- Updated dependencies [561abef]
- Updated dependencies [ef52001]
- Updated dependencies [6a4680b]
- Updated dependencies [c3a4273]
- Updated dependencies [abf710d]
- Updated dependencies [093af32]
- Updated dependencies [1bd1be7]
- Updated dependencies [d234fa9]
- Updated dependencies [adf5812]
- Updated dependencies [e36acd4]
- Updated dependencies [5058336]
- Updated dependencies [2f6b2bf]
- Updated dependencies [2028b31]
- Updated dependencies [63601ab]
- Updated dependencies [c372b29]
- Updated dependencies [152f0a7]
- Updated dependencies [8693b85]
- Updated dependencies [e82dad1]
- Updated dependencies [58b7b3d]
- Updated dependencies [84defab]
- Updated dependencies [681d3f1]
- Updated dependencies [969d4f2]
- Updated dependencies [f3bc481]
- Updated dependencies [b79aac2]
- Updated dependencies [93fc0e7]
- Updated dependencies [a4b723f]
- Updated dependencies [2b10ca0]
- Updated dependencies [7db4a81]
- Updated dependencies [19a0b0e]
- Updated dependencies [526fc11]
- Updated dependencies [f8e3e9a]
- Updated dependencies [b9d47ec]
- Updated dependencies [3b6bc69]
- Updated dependencies [6214db6]
- Updated dependencies [6732df4]
- Updated dependencies [fe9e0d0]
- Updated dependencies [63fb72c]
- Updated dependencies [804831c]
- Updated dependencies [279e48e]
- Updated dependencies [8700d6d]
- Updated dependencies [8db2a0f]
- Updated dependencies [689953a]
- Updated dependencies [30443fb]
- Updated dependencies [8d3dbb2]
- Updated dependencies [efc1c9c]
- Updated dependencies [da45e6b]
- Updated dependencies [7533465]
- Updated dependencies [835f0f3]
- Updated dependencies [a9d97be]
- Updated dependencies [ed35b44]
- Updated dependencies [9ba7e9c]
- Updated dependencies [729e851]
- Updated dependencies [96919a4]
- Updated dependencies [345e24a]
- Updated dependencies [20b507a]
- Updated dependencies [2e471dc]
- Updated dependencies [6748587]
- Updated dependencies [be50942]
- Updated dependencies [775e079]
- Updated dependencies [7e8b3c0]
- Updated dependencies [53374dc]
- Updated dependencies [f6fb83f]
- Updated dependencies [2049b03]
- Updated dependencies [2bf34f7]
- Updated dependencies [15b33ae]
- Updated dependencies [7cbc724]
- Updated dependencies [7098eed]
- Updated dependencies [3df7c5c]
- Updated dependencies [fb91ac9]
- Updated dependencies [fb91ac9]
- Updated dependencies [641fb55]
- Updated dependencies [8524372]
- Updated dependencies [7cbefa5]
- Updated dependencies [72d6587]
- Updated dependencies [a272a4f]
- Updated dependencies [55f39ee]
- Updated dependencies [0ce32d5]
- Updated dependencies [0970a0e]
- Updated dependencies [e427e9c]
- Updated dependencies [bbc9dc3]
- Updated dependencies [02f1813]
- Updated dependencies [1ef89c0]
- Updated dependencies [ba0b61a]
- Updated dependencies [ba0b61a]
- Updated dependencies [ac716ff]
- Updated dependencies [f0f3cd5]
- Updated dependencies [ab856ed]
- Updated dependencies [20f3e65]
- Updated dependencies [bbba098]
- Updated dependencies [87af769]
- Updated dependencies [3be720e]
- Updated dependencies [43c0d17]
- Updated dependencies [c3df43a]
- Updated dependencies [d16d0e9]
- Updated dependencies [bbe57fd]
- Updated dependencies [272a530]
- Updated dependencies [1779e8d]
- Updated dependencies [f7fcc2c]
- Updated dependencies [f0f4d6c]
- Updated dependencies [4128188]
- Updated dependencies [b253c4e]
- Updated dependencies [78a9c67]
- Updated dependencies [4a7ef0d]
- Updated dependencies [4598f6d]
- Updated dependencies [dea17b4]
- Updated dependencies [89bb77a]
- Updated dependencies [06611e4]
- Updated dependencies [44152c4]
- Updated dependencies [3939545]
- Updated dependencies [66abbde]
- Updated dependencies [dc3893d]
- Updated dependencies [1bbaa16]
- Updated dependencies [6ee259a]
- Updated dependencies [7649f43]
- Updated dependencies [e708426]
- Updated dependencies [3b6d53b]
- Updated dependencies [276d174]
- Updated dependencies [2982ed9]
- Updated dependencies [a8198de]
- Updated dependencies [0c789a4]
- Updated dependencies [05a49f2]
- Updated dependencies [b234a84]
- Updated dependencies [a78cd37]
- Updated dependencies [5ea623e]
- Updated dependencies [5eabe86]
- Updated dependencies [ca5d671]
- Updated dependencies [32bf2d6]
- Updated dependencies [ff0c384]
- Updated dependencies [af4fb29]
- Updated dependencies [c698a81]
- Updated dependencies [ff5ef1c]
- Updated dependencies [befd40c]
- Updated dependencies [9a97800]
- Updated dependencies [6bca0e4]
- Updated dependencies [81c0bc4]
- Updated dependencies [3c76801]
- Updated dependencies [60500cb]
- Updated dependencies [2fcefb9]
- Updated dependencies [77f846a]
- Updated dependencies [bc5870c]
- Updated dependencies [b55a346]
- Updated dependencies [065bba7]
- Updated dependencies [f760064]
- Updated dependencies [dd19463]
- Updated dependencies [6791717]
- Updated dependencies [8ea3bee]
- Updated dependencies [100547e]
- Updated dependencies [3a58149]
- Updated dependencies [6d1c155]
- Updated dependencies [d7573b3]
- Updated dependencies [bf3edfe]
- Updated dependencies [2c8474c]
- Updated dependencies [6ce89da]
- Updated dependencies [0e05aac]
- Updated dependencies [ae61ad4]
- Updated dependencies [5aed9e4]
- Updated dependencies [83c77dc]
- Updated dependencies [18a8e7d]
- Updated dependencies [e7957ab]
- Updated dependencies [f7e34ca]
- Updated dependencies [e719ebd]
- Updated dependencies [516583b]
- Updated dependencies [f9e4f91]
- Updated dependencies [6ef48b1]
- Updated dependencies [fa429cf]
- Updated dependencies [ed8df3e]
- Updated dependencies [fe76ece]
- Updated dependencies [8b446f5]
- Updated dependencies [8e74b27]
- Updated dependencies [7102b20]
- Updated dependencies [8ebd57f]
- Updated dependencies [617707a]
- Updated dependencies [c40f3b8]
- Updated dependencies [58770f3]
- Updated dependencies [aefe428]
- Updated dependencies [485f096]
- Updated dependencies [7357447]
- Updated dependencies [199d31b]
- Updated dependencies [b655a9d]
- Updated dependencies [3e01cb5]
- Updated dependencies [7138bc1]
- Updated dependencies [cef27e2]
- Updated dependencies [4e8622b]
- Updated dependencies [dffd752]
- Updated dependencies [06973aa]
- Updated dependencies [50798f3]
- Updated dependencies [6a576c9]
- Updated dependencies [105f3c5]
- Updated dependencies [3ccd9e8]
- Updated dependencies [689b979]
- Updated dependencies [c70f865]
- Updated dependencies [e546222]
- Updated dependencies [fd13f52]
- Updated dependencies [d7bd274]
- Updated dependencies [98c3a74]
- Updated dependencies [fffa30d]
- Updated dependencies [ebce5a3]
- Updated dependencies [fb336df]
- Updated dependencies [9d9040d]
- Updated dependencies [20e317c]
- Updated dependencies [0fce2ef]
- Updated dependencies [42df928]
- Updated dependencies [0e2ddd4]
- Updated dependencies [b7479ab]
- Updated dependencies [9850c6e]
- Updated dependencies [de570cc]
- Updated dependencies [b2ea297]
- Updated dependencies [5b5a5c3]
- Updated dependencies [14582b8]
- Updated dependencies [51e144e]
- Updated dependencies [19cbf10]
- Updated dependencies [ab92940]
- Updated dependencies [a691c0b]
- Updated dependencies [0b1326d]
- Updated dependencies [1e66879]
- Updated dependencies [c5200f0]
- Updated dependencies [af3861f]
- Updated dependencies [515f171]
- Updated dependencies [1f4e029]
- Updated dependencies [4f14ad7]
- Updated dependencies [258d264]
- Updated dependencies [cac64b3]
- Updated dependencies [8033ad1]
- Updated dependencies [fa140b8]
- Updated dependencies [71cba28]
- Updated dependencies [190fbd0]
- Updated dependencies [c00bf28]
- Updated dependencies [93127bd]
- Updated dependencies [f2158ec]
- Updated dependencies [759606e]
- Updated dependencies [fd8dace]
- Updated dependencies [72ffc34]
- Updated dependencies [a51fa0c]
- Updated dependencies [51f3d8d]
- Updated dependencies [bf28341]
- Updated dependencies [78cbdb5]
- Updated dependencies [b7543a9]
- Updated dependencies [6c6cee7]
- Updated dependencies [42887e0]
- Updated dependencies [83fe6e7]
- Updated dependencies [d1ab06f]
- Updated dependencies [38a9568]
- Updated dependencies [f90b8fb]
- Updated dependencies [91783c4]
- Updated dependencies [982885d]
- Updated dependencies [dba7d84]
- Updated dependencies [ca39427]
- Updated dependencies [bd09957]
- Updated dependencies [5a07e67]
- Updated dependencies [2d36552]
- Updated dependencies [45d8288]
- Updated dependencies [b2437a7]
- Updated dependencies [f157423]
- Updated dependencies [7a90afd]
- Updated dependencies [eddc1dd]
- Updated dependencies [490f482]
- Updated dependencies [27308c5]
- Updated dependencies [8689166]
- Updated dependencies [c9327c9]
- Updated dependencies [920165d]
- Updated dependencies [9101be5]
- Updated dependencies [f53a8d0]
- Updated dependencies [968dc1e]
- Updated dependencies [57f9b07]
- Updated dependencies [3c73d99]
- Updated dependencies [d91aed9]
- Updated dependencies [ed71d9e]
- Updated dependencies [7776fc2]
- Updated dependencies [e76634c]
- Updated dependencies [c86185e]
- Updated dependencies [fb96ecb]
- Updated dependencies [1170ed1]
- Updated dependencies [92814db]
- Updated dependencies [4d73b07]
  - @object-ui/react@17.7.0
  - @object-ui/core@17.7.0
  - @object-ui/types@17.7.0
  - @object-ui/i18n@17.7.0
  - @object-ui/components@17.7.0

## 17.6.0

### Patch Changes

- Updated dependencies [88085e3]
- Updated dependencies [69251bf]
- Updated dependencies [57e668f]
- Updated dependencies [516663d]
- Updated dependencies [41ac1b7]
- Updated dependencies [1eaf0a1]
- Updated dependencies [460c4d0]
- Updated dependencies [0ae27f7]
- Updated dependencies [2533ec5]
- Updated dependencies [78c0f9a]
- Updated dependencies [bbe8b86]
- Updated dependencies [8477be5]
- Updated dependencies [279fb13]
- Updated dependencies [2e82ab2]
- Updated dependencies [ad07b65]
- Updated dependencies [41f498b]
- Updated dependencies [ef0d150]
- Updated dependencies [f34226e]
- Updated dependencies [564b605]
- Updated dependencies [e1d4251]
- Updated dependencies [40d3a33]
- Updated dependencies [8b9dc62]
- Updated dependencies [1184192]
- Updated dependencies [a2a9747]
- Updated dependencies [a1609a6]
- Updated dependencies [53f23bc]
- Updated dependencies [c4533dc]
- Updated dependencies [be60815]
- Updated dependencies [37f6844]
- Updated dependencies [93de4f6]
- Updated dependencies [2b50261]
- Updated dependencies [384f30d]
- Updated dependencies [ac600e5]
- Updated dependencies [97fba31]
- Updated dependencies [232f61a]
- Updated dependencies [d374caf]
- Updated dependencies [5673576]
- Updated dependencies [c1ef923]
- Updated dependencies [911ceaa]
- Updated dependencies [98eab36]
- Updated dependencies [af5e292]
- Updated dependencies [3fbbea1]
- Updated dependencies [7f96b10]
- Updated dependencies [167ec42]
- Updated dependencies [616a2a5]
- Updated dependencies [0046d8f]
- Updated dependencies [f1d4748]
- Updated dependencies [bea374e]
- Updated dependencies [b1119ec]
- Updated dependencies [9f23d2b]
- Updated dependencies [578e025]
- Updated dependencies [af025ee]
- Updated dependencies [d109a4d]
- Updated dependencies [598c89a]
- Updated dependencies [4a0bd17]
- Updated dependencies [b8b9af4]
- Updated dependencies [31676be]
- Updated dependencies [8c0d52e]
- Updated dependencies [aff10e2]
- Updated dependencies [70a774b]
- Updated dependencies [9ce096f]
- Updated dependencies [e05db88]
- Updated dependencies [7458a41]
- Updated dependencies [ad13d63]
- Updated dependencies [5ffcc14]
- Updated dependencies [d971e51]
- Updated dependencies [97abb24]
- Updated dependencies [deb157a]
- Updated dependencies [9c60144]
- Updated dependencies [d2ce342]
- Updated dependencies [9695da7]
- Updated dependencies [75444e3]
- Updated dependencies [58b8346]
- Updated dependencies [2d0bd16]
- Updated dependencies [a9e17b4]
- Updated dependencies [b8ce7dc]
- Updated dependencies [dad51e5]
- Updated dependencies [1c9c342]
- Updated dependencies [787c738]
- Updated dependencies [8396656]
- Updated dependencies [dbbd38a]
- Updated dependencies [8871c14]
- Updated dependencies [93fe362]
- Updated dependencies [dfc6975]
- Updated dependencies [3cf4de0]
- Updated dependencies [c9dc811]
- Updated dependencies [144ef9b]
- Updated dependencies [138ab04]
- Updated dependencies [a0b9e91]
- Updated dependencies [99bd015]
- Updated dependencies [21e4585]
  - @object-ui/types@17.6.0
  - @object-ui/i18n@17.6.0
  - @object-ui/react@17.6.0
  - @object-ui/components@17.6.0
  - @object-ui/core@17.6.0

## 17.5.0

### Minor Changes

- 3256b14: `@object-ui/plugin-chatbot`'s `ChatMessage` is now one type instead of two

  The barrel exported two different `ChatMessage` types: a minimal one it declared itself (`id` / `role` / `content` / `timestamp` / `avatar` / `avatarFallback`) and the shape `<ChatbotEnhanced>` actually renders, re-exported under the alias `ChatbotEnhancedMessage`. The natural name resolved to the narrow one, so an importer reaching for `ChatMessage` silently got the wrong contract — and the compiler could not object, because both shapes existed on purpose and every construction site spreads the extra keys conditionally, which defeats excess-property checking. That is how app-shell's `AiChatPage` ended up unable to read `toolInvocations` off its own function's return value (objectui#4040; re-pointed in PR #4379, but the collision itself was left standing). objectui#4383.

  **Breaking semantics** (declared `minor` per AGENTS.md §版本号策略 — objectui never declares `major` outside an `@objectstack` major sync): `ChatMessage` exported from `@object-ui/plugin-chatbot` now denotes the enhanced shape. In practice this is a widening rather than a removal — every field of the retired shape survives with the same type, and the enhanced shape adds only optional keys (`streaming`, `toolInvocations`, `reasoning`, `sources`, `traceId`, `buildProgress`, `blueprintProgress`, `charts`), so anything that was a valid `ChatMessage` still is, and `<Chatbot messages={…} />` keeps accepting the same values. Code that relied on the name meaning _exactly_ the six-key shape (exhaustive `keyof` maps, `Equal`-style assertions) is the case that changes.

  `ChatbotEnhancedMessage` is kept as a `@deprecated` alias of the same type, so importers that spelled the disambiguating name keep compiling; new code should import `ChatMessage`. Pinned at compile time by `packages/plugin-chatbot/src/__tests__/chat-message-contract.test.ts`.

- eec2e4f: `useObjectChat` declares the message shape it actually hands back

  The hook typed `messages` — and the `onSend(content, messages)` callback fed from it — as `@object-ui/types`' authoring `ChatMessage`. That was true in local mode only. In API mode the values came out of the runtime mapper and were asserted into place with `as OuiChatMessage[]`, and the authoring contract declares none of what they carry: `buildProgress`, `blueprintProgress`, `charts`, and `pendingActionId` / `draftReview` / `proposedPlan` / `proposedChanges` / `builderHandoff` on every tool invocation. Those keys are the HITL approval card, the "Review N changes" affordance, the proposed-plan card, the build panel and the inline charts. They survived only because nothing on the path ever rebuilt a message; anyone writing the obvious thing — reconstruct a message field-by-field from its declared type — deleted all of them, with the compiler agreeing, because the declared type genuinely did not have them.

  The declaration is now the truth, published as `ObjectChatMessage`. The survey behind it found the honest type to be neither of the two `ChatMessage` types on either side, because neither is true of both modes: it stays **wide** where local mode is wide (an authored `'tool'` role and the legacy `'partial-call'` / `'call'` / `'result'` tool states reach this surface unchanged and are folded only at the render seam), **narrow** where both modes are narrow (`timestamp` is `string`, never `Date` — API mode never produces one and local mode absorbs it before emitting), and adds the render-only keys API mode really carries. The `as OuiChatMessage[]` assertion is deleted rather than moved: the mapper's output satisfies the declared type, so the compiler checks that assignment instead of being told to stop looking.

  Nothing about the values changed, and nothing correct breaks. `ObjectChatMessage` is a **subtype** of the authoring `ChatMessage` it replaces, so every consumer that accepted the old declaration still accepts these values — including a host `onSend` callback that types its parameter as `ChatMessage[]`, which keeps type-checking by contravariance. Naming `ObjectChatMessage` is what lets a host _read_ the keys above. The one observable narrowing is deliberate: code that branched on `timestamp instanceof Date` was handling a value this hook cannot emit, and now says so at compile time.

  The seam below it (`chatMessageAdapter.ts`, from objectui#4399) is still necessary and unchanged in behaviour — `'tool'` and the legacy tool states still have to be narrowed for the renderers. What changed is that its pass-through is no longer an act of faith: its input type (`SeamChatMessage`, also exported, alongside `SeamToolInvocation`) names the render-only keys, so the spread preserves them as declared properties the compiler can see, and the pass-through tests type their API-mode fixture directly instead of casting it past the compiler. A cast returning to the hook is now caught by a test rather than by a future outage.

  App-shell carries a comment-only correction on the same family: `AiChatPage` still described `@object-ui/plugin-chatbot` as exporting a second, minimal legacy `ChatMessage` alongside the enhanced one. That collision was retired in objectui#4383 — the barrel publishes one contract and `ChatbotEnhancedMessage` is a deprecated alias of it — so the paragraph was sending readers to look for a hazard that no longer exists.

### Patch Changes

- dde7283: `chatbot` and `chatbot-enhanced` now pass only whitelisted DOM props to their host element (objectui#4431)

  Both registrations destructured `schema` and `className` and forwarded everything else. `SchemaRenderer` hands a registered component the authored node's own keys, the contents of its `props` container, the ARIA it resolved and the host's trailing props — so all of it became attributes on the chat root `div`, because React passes unknown lowercase attributes through in silence and stringifies object values. Measured through the real SDUI path with a data-source adapter attached: **14 non-DOM attributes on each widget**, including `datasource="[object Object]"` (the injected adapter, which only appears on a deployment that really loads data) and a camelCase `arialabel` sitting next to the resolved `aria-label`, so the element carried each ARIA value twice under two spellings — one of them meaningless to assistive technology.

  Both are now consume-or-whitelist: configuration is read off `schema` as before, the evaluated `disabled` verdict is consumed by name, and only `toDomProps`' output reaches the element. The resolved `aria-label` / `aria-describedby`, `role`, `id`, `tabIndex` and the `data-*` family still arrive — dropping them would have been an accessibility regression dressed as a leak fix, so the pin asserts the delivered set exactly, not just the absent one. `chatbot-floating` is untouched: its content mounts through a portal and its root never spread.

  `@object-ui/core` gains the shared executor this migration needs (`utils/dom-props.ts`): `toDomProps` for the SDUI widget contract, plus `pickDomProps` — the mechanism — for a package whose own contract declares a different key set. That is the objectui#4409 dependency direction: plugin packages declare `@object-ui/core` and must not grow a dependency on `@object-ui/fields` to reach a whitelist.

  `@object-ui/fields` keeps its own key list and its compile-time bindings, and now executes them through core's mechanism. Its behaviour is unchanged and its exported `DomProps<P>` is the same structural type. The two lists differ for measured reasons and no longer can drift silently: `name` and `disabled` are legal only on form controls, which is what every field widget renders and what `FieldWidgetComponentProps` declares, while `role` is resolved by `SchemaRenderer` for every SDUI node and is not part of the field contract. A new assertion binds every shared key in both directions, with `role` named as the single deliberate exception.

- 37bbc42: Replace the three `messages as any` casts at the `@object-ui/types` ↔
  `@object-ui/plugin-chatbot` `ChatMessage` boundary with one explicit typed
  adapter (`toRuntimeMessages` / `authoredToRuntimeMessage`, now exported).

  The authoring contract (`ChatbotSchema['messages']`) and the runtime contract
  `<ChatbotEnhanced>` renders are both deliberate and deliberately different; the
  casts erased ALL of that drift rather than the intentional parts, so a future
  vocabulary move would have surfaced as rendering behaviour instead of a type
  error. Each narrowing is now named, documented and tested: an authored
  `role: 'tool'` message is an assistant message (unchanged rendering — the
  implicit fallthrough is now the recorded decision), a `Date` timestamp becomes
  its ISO string (one expression, consumed by both the seam and the hook's
  `normalizeMessages`), and the legacy tool-invocation states
  `'partial-call'`/`'call'`/`'result'` map to their AI SDK v6 equivalents as the
  authoring type's own documentation declares — previously they reached the tool
  chip unrecognised and rendered a status badge with no label.

- Updated dependencies [0e67b53]
- Updated dependencies [ceccdcf]
- Updated dependencies [d6e5124]
- Updated dependencies [debad27]
- Updated dependencies [dc2aa3e]
- Updated dependencies [ee66e2e]
- Updated dependencies [ee26e65]
- Updated dependencies [5900ac5]
- Updated dependencies [932cbcd]
- Updated dependencies [734d186]
- Updated dependencies [f650253]
- Updated dependencies [3d9769a]
- Updated dependencies [8f85f8b]
- Updated dependencies [d0c3b26]
- Updated dependencies [3fc2971]
- Updated dependencies [aca27fa]
- Updated dependencies [dde7283]
- Updated dependencies [f7c6430]
- Updated dependencies [4dadf0d]
- Updated dependencies [ae10a01]
- Updated dependencies [92876f0]
- Updated dependencies [f279deb]
- Updated dependencies [4b70d28]
- Updated dependencies [eb7f586]
- Updated dependencies [e901131]
- Updated dependencies [d9d3463]
- Updated dependencies [2a40f69]
- Updated dependencies [bec3e14]
- Updated dependencies [613b167]
- Updated dependencies [b4d3c22]
- Updated dependencies [1f9b905]
- Updated dependencies [cb13400]
- Updated dependencies [828549a]
- Updated dependencies [e1ade8f]
- Updated dependencies [bc64bfe]
- Updated dependencies [abb0f81]
- Updated dependencies [38ab505]
- Updated dependencies [3e19fe7]
- Updated dependencies [bb58d1d]
- Updated dependencies [5cc847c]
- Updated dependencies [fa21254]
- Updated dependencies [33c32bf]
- Updated dependencies [66fb4fa]
- Updated dependencies [b953a97]
- Updated dependencies [d7f3e30]
- Updated dependencies [6d641c9]
- Updated dependencies [7e4f0e5]
- Updated dependencies [a84385b]
- Updated dependencies [45e1949]
- Updated dependencies [92250d6]
- Updated dependencies [c1d939f]
- Updated dependencies [58bebf6]
- Updated dependencies [405e808]
- Updated dependencies [49ae9f4]
- Updated dependencies [a3ae404]
- Updated dependencies [bfdf3d4]
- Updated dependencies [bb68488]
- Updated dependencies [c0f9a4b]
- Updated dependencies [b1e42d0]
- Updated dependencies [2459a3e]
- Updated dependencies [ac853ce]
- Updated dependencies [fa51109]
- Updated dependencies [d6aa172]
- Updated dependencies [fe52a04]
- Updated dependencies [d46f9b8]
- Updated dependencies [3f5f87c]
- Updated dependencies [2fea4d2]
- Updated dependencies [f5e1143]
- Updated dependencies [7f1cb33]
- Updated dependencies [f148a64]
- Updated dependencies [bb68488]
- Updated dependencies [2e3b0c0]
- Updated dependencies [9461dd3]
- Updated dependencies [78fa331]
- Updated dependencies [47f551b]
- Updated dependencies [31ab1ac]
- Updated dependencies [0082db8]
- Updated dependencies [ab04728]
- Updated dependencies [5bf09fd]
- Updated dependencies [06915b0]
- Updated dependencies [ff84b05]
  - @object-ui/i18n@17.5.0
  - @object-ui/react@17.5.0
  - @object-ui/components@17.5.0
  - @object-ui/core@17.5.0
  - @object-ui/types@17.5.0

## 17.4.0

### Minor Changes

- d9ce385: `ApproveOutcome` / `RejectOutcome` are now derived from `@objectstack/spec`
  instead of hand-transcribed (objectui#3783). Same failure class #3220 cleared
  from the same file for `PendingActionRow` / `PendingActionStatus` — but this pair
  wore local names rather than spec names, so `check-spec-symbol-derivation.mjs`,
  which fires on a spec export name being occupied, had no handle on it. A renamed
  hand copy is invisible to a name-based guard by construction.

  Both types now re-export the spec's decision responses
  (`ApproveAiPendingActionResponse` / `RejectAiPendingActionResponse` from
  `@objectstack/spec/api` — the same schemas `@objectstack/client`'s
  `ai.pendingActions.approve()` / `.reject()` type their returns with). The public
  export names do not change. The shapes do, in three ways:

  - **`ApproveOutcome` no longer declares `id`.** The approve response has never
    carried one — `id` is on the _reject_ response. This was the one drift that
    was not dormant: `useHitlInChat`'s public `onDecided` callback promised
    consumers `id: string` and handed them `undefined` at runtime, with nothing
    in the compiler to say so. **If you read `outcome.id` after an approve, that
    read was already `undefined` and now fails to compile** — take the id from
    `ContinueContext.pendingActionId` or from the row you decided on.
  - **`status` is closed.** `'executed' | 'failed' | string` and
    `'rejected' | string` were both just `string`: a union with `string` absorbs
    the literals, so neither annotation carried any information. They are now
    `'executed' | 'failed'` and `'rejected'`.
  - **The `[k: string]: unknown` index signature on `ApproveOutcome` is gone.** The
    objectstack#4075 mechanism: with it, any structural comparison against the
    spec answers "identical" however far the copy has drifted, so a parity test
    bolted onto the old type would have been green from its first day.

  **Breaking at the type level for importers of `@object-ui/plugin-chatbot`** —
  narrowing a published type is a break even when the old type was lying, which is
  why it is spelled out here. Shipped as `minor` per AGENTS.md §版本号策略: the
  family's `major` tracks `@objectstack`'s, and objectui's own breaking changes go
  out as `minor` with the break named in the changeset.

  Runtime behaviour is unchanged — including the hook's decision handling for a
  status outside the spec vocabulary, and the locally synthesized failure envelope
  on a non-2xx, both now pinned by tests. The consumer-side tolerances that remain
  in `useHitlInChat` are recorded in objectui#3790 for a maintainer decision.

### Patch Changes

- 2a54e86: `parseAiQuotaError` now reads the AI quota refusal code from all three shapes the
  cloud 429 producers use, instead of only the flat `error`-holds-the-code dialect.

  The two live producers fill the same `error` key in opposite ways — the token
  guardrail puts the **code** there, `service-ai` puts the **message** there and the
  code in a `code` sibling — while ADR-0112 declares a third shape both are
  converging on: `{ success: false, error: { code, message } }`. The consumer had to
  learn the declared shape **first**, or the producers' convergence would silently
  turn every quota refusal back into a generic "Response failed" banner (the same
  consumer-first sequencing as objectui#2992).

  - Code lookup order is a total order — declared envelope, then the flat guardrail
    code, then the `code` sibling — so a transitional producer that double-emits the
    new envelope alongside the legacy top-level keys has one defined outcome.
  - Only the code's **location** widens. The recognized code set is unchanged, and
    any unrecognized shape still degrades to today's behavior (`null`), so no
    non-quota error is newly captured by the quota CTA.
  - Companion fields (`upgrade`, `topUp`, `messageEn`) keep their established
    top-level read; their position inside the declared envelope is deliberately not
    presumed, and is aligned once the producer PR fixes the real shape.

- Updated dependencies [794c497]
- Updated dependencies [993336f]
- Updated dependencies [f0a625a]
- Updated dependencies [b5980f4]
- Updated dependencies [8aad9fd]
- Updated dependencies [6719877]
- Updated dependencies [56ff091]
- Updated dependencies [7864f03]
- Updated dependencies [0cbdca8]
- Updated dependencies [d229dfa]
- Updated dependencies [ecae400]
- Updated dependencies [4bc6c23]
- Updated dependencies [d3e738a]
- Updated dependencies [c3b01a7]
- Updated dependencies [f5f8744]
- Updated dependencies [7ed3360]
- Updated dependencies [69becd2]
- Updated dependencies [5e52495]
- Updated dependencies [0fa5e4d]
- Updated dependencies [b750823]
- Updated dependencies [5bfaabd]
- Updated dependencies [e06810e]
- Updated dependencies [ab3ad4f]
- Updated dependencies [c2fd122]
- Updated dependencies [ac2139c]
- Updated dependencies [b14ab3a]
- Updated dependencies [e24d767]
- Updated dependencies [8c60819]
- Updated dependencies [aca561a]
- Updated dependencies [e64a52e]
- Updated dependencies [844d17f]
- Updated dependencies [48132f7]
- Updated dependencies [4dcd52a]
- Updated dependencies [42ae5c6]
- Updated dependencies [0ef9dfd]
- Updated dependencies [1d723e3]
- Updated dependencies [0109f54]
- Updated dependencies [7e5bb5d]
- Updated dependencies [fbc23e0]
- Updated dependencies [6d762da]
- Updated dependencies [e6fdbdc]
- Updated dependencies [54233b1]
- Updated dependencies [f9faa7d]
- Updated dependencies [97b63d7]
- Updated dependencies [6bb454a]
- Updated dependencies [523be48]
- Updated dependencies [7e2b7e9]
- Updated dependencies [33526fd]
- Updated dependencies [32413ec]
- Updated dependencies [c1e1e6b]
  - @object-ui/components@17.4.0
  - @object-ui/react@17.4.0
  - @object-ui/core@17.4.0
  - @object-ui/i18n@17.4.0
  - @object-ui/types@17.4.0

## 17.3.0

### Patch Changes

- Updated dependencies [18cd432]
- Updated dependencies [532cf8b]
- Updated dependencies [680080a]
- Updated dependencies [a7651e6]
- Updated dependencies [d915c47]
- Updated dependencies [b71fc92]
- Updated dependencies [65516ba]
- Updated dependencies [94c5b7c]
- Updated dependencies [ca0fa8f]
- Updated dependencies [34595eb]
- Updated dependencies [3889ffb]
- Updated dependencies [5781fb1]
- Updated dependencies [7e2406a]
- Updated dependencies [9e9e9a9]
- Updated dependencies [56409c2]
- Updated dependencies [042e09d]
- Updated dependencies [9cbcbf4]
- Updated dependencies [85c4c9c]
- Updated dependencies [fd54c3e]
- Updated dependencies [4eeb932]
- Updated dependencies [5c856ec]
- Updated dependencies [23018cc]
- Updated dependencies [53811d1]
- Updated dependencies [68b6a28]
- Updated dependencies [0554e88]
- Updated dependencies [d915c47]
- Updated dependencies [f44d872]
- Updated dependencies [28b2e65]
- Updated dependencies [509104a]
- Updated dependencies [825bbe3]
- Updated dependencies [6195841]
- Updated dependencies [5dd0127]
- Updated dependencies [06632e9]
- Updated dependencies [a415684]
- Updated dependencies [a4cff5b]
- Updated dependencies [175bd79]
- Updated dependencies [5af2852]
- Updated dependencies [f833d3a]
- Updated dependencies [a6ec93d]
- Updated dependencies [2a9513d]
- Updated dependencies [71be406]
- Updated dependencies [d22ae31]
- Updated dependencies [c7ed4c3]
- Updated dependencies [2409e1d]
- Updated dependencies [789fe3e]
- Updated dependencies [8d8094a]
  - @object-ui/core@17.3.0
  - @object-ui/components@17.3.0
  - @object-ui/types@17.3.0
  - @object-ui/i18n@17.3.0
  - @object-ui/react@17.3.0

## 17.2.0

### Minor Changes

- c5ccbd5: Stop declaring 12 `@object-ui/data-objectstack` / `@object-ui/plugin-chatbot` /
  `@object-ui/plugin-list` symbols under names `@objectstack/spec` owns
  (objectui#3160, objectstack#4115 batch 6). All three packages leave the ledger.

  **Breaking for importers of `@object-ui/data-objectstack`** — four exported
  names changed, because the spec exports the same name for a _different_ thing:

  | was                   | now                         | what the spec's same-named export actually is                                            |
  | :-------------------- | :-------------------------- | :--------------------------------------------------------------------------------------- |
  | `CacheStats`          | `MetadataCacheStats`        | the platform `ICacheService` counters (`keyCount`, `memoryUsage`)                        |
  | `MetadataSaveOptions` | `MetadataClientSaveOptions` | options for writing a metadata item to a **file** (`format`, `path`, `indent`, `atomic`) |
  | `SecurityPolicy`      | `SecurityManagerPolicy`     | the package supply-chain policy (`autoScan`, licences, code signing, sandbox)            |
  | `ValidationError`     | `DataApiValidationError`    | a plain `{ field, message, code? }` entry in a validation report                         |

  Each pair is disjoint or nearly so — `MetadataSaveOptions` and `SecurityPolicy`
  share not one key with the spec type whose name they wore — so none of them was
  a dialect to reconcile; they were four unrelated concepts squatting on spec
  names. `DataApiValidationError` follows the `<what was validated>Validation<Error|Result>`
  convention registered on objectstack#4115 (`@object-ui/core` took
  `SchemaNodeValidationError` in batch 4). Its **runtime** `name` deliberately
  stays `'ValidationError'`: `normaliseClientError` and `@object-ui/react`'s
  error-message helper both sniff `err.name`, so that string is a wire contract,
  not a symbol.

  **Breaking for importers of `@object-ui/plugin-chatbot`** — `PendingActionRow`
  and `PendingActionStatus` are now re-exported from `@objectstack/spec/contracts`
  instead of hand-transcribed, which narrows them. The copies had drifted three
  ways, and each drift had **disabled a compile-time check** rather than merely
  differed from one:

  - `status: PendingActionStatus | string` — a union with `string` absorbs the
    literals, so that annotation carried no information at all;
  - `[key: string]: unknown` — the objectstack#4075 mechanism: an index signature
    makes every structural comparison against the spec answer "identical", however
    far the copy has drifted;
  - `created_at` / `updated_at`, which the service contract does not carry and no
    consumer in this repo reads.

  **Breaking for importers of `@object-ui/plugin-list`** — `ViewTab` is derived from the spec's `ViewTabSchema`
  — from its **input** side, because `pinned` / `isDefault` / `visible` carry
  `.default()`s and this component is handed authored metadata, not parsed output.
  That removes a renderer-side tolerance the copy carried: `visible` accepted
  `string | boolean` and the tab bar compared it against the literal `'false'`, a
  spelling no producer emits. `label` also stops being required (the spec makes it
  optional; `name` is the identifier) and `filter` stops being `any`.

  `ListView` and `UserFilters` keep their names as declared dialects: both are the
  React **renderers** of the spec types whose names they share, and each takes that
  spec type as a prop (`ListViewProps.schema`, `UserFiltersProps.config`) rather
  than restating its shape. `Tool` and `MessageContent` in `plugin-chatbot` are
  vendored Vercel AI Elements / Shadcn primitives — upstream's component API, not
  objectui's authored surface — so the guard now skips that directory the same way
  it already skips `components/src/ui/`, with a test that fails if any file there
  stops carrying its vendor banner.

  Scored `minor`, not `major`, per this repo's fixed-group rule — objectui's major
  tracks `@objectstack`, so breaking changes of our own ship as minor with the
  semantics spelled out above (see AGENTS.md §版本号策略). A `major` here would carry
  all 39 packages of the fixed group to `18.0.0` and off objectstack's 17.x line.

### Patch Changes

- Updated dependencies [4ae0ac4]
- Updated dependencies [696e3c1]
- Updated dependencies [bca45cc]
- Updated dependencies [a889e31]
- Updated dependencies [09d30a4]
- Updated dependencies [4bf612c]
- Updated dependencies [335041c]
- Updated dependencies [b414983]
- Updated dependencies [256f8cc]
- Updated dependencies [d9668a7]
- Updated dependencies [4b470b9]
- Updated dependencies [cb82705]
- Updated dependencies [f572849]
- Updated dependencies [f6e8d78]
- Updated dependencies [ea96284]
- Updated dependencies [d3584c6]
- Updated dependencies [a8ad6c0]
- Updated dependencies [444457c]
- Updated dependencies [850033c]
- Updated dependencies [022e4c3]
- Updated dependencies [009e25d]
- Updated dependencies [726b89c]
  - @object-ui/types@17.2.0
  - @object-ui/components@17.2.0
  - @object-ui/core@17.2.0
  - @object-ui/react@17.2.0
  - @object-ui/i18n@17.2.0

## 17.1.0

### Patch Changes

- 9a13622: **Read the agent catalog in the declared envelope too, before the server converts.**

  `GET /api/v1/ai/agents` is served by two producers — the framework dispatcher's
  degraded fallback when no AI service is registered, and cloud's `service-ai` — and
  it is one of the last SDK-addressable routes still answering outside the platform's
  declared `{ success: true, data }` envelope (objectstack#4053). `useAgents` read
  only `{ agents }` and a bare array, so the day either producer converts, the parse
  would miss.

  That miss is unusually dangerous on this particular route, which is why it is worth
  getting ahead of rather than fixing after. The catalog is not just data:
  `useAiSurfaceEnabled` gates the **entire AI surface** on `agents.length > 0`,
  because the route is access-filtered per caller and is therefore the only signal
  that is both edition- and user-aware (ADR-0068). An empty list is the correct
  answer for a seat-less user or a Community-Edition deployment with no `service-ai`
  — so a parse miss and the legitimate hidden state are **indistinguishable**: no
  error, no 403, no log, just the FAB, the top-bar link and the designer's "Ask AI"
  quietly gone for everyone.

  `extractAgentList` now folds all four shapes to the same list — a bare array,
  `{ agents }`, `{ success: true, data: [...] }`, and `{ success: true, data:
{ agents } }` — detecting the envelope the way `ObjectStackClient.unwrapResponse`
  does (a **boolean** `success`), so the two readers cannot disagree about what
  counts as one. Nine tests cover it; reverting to the previous two-shape read fails
  five of them.

  No behaviour change against any server shipping today: the shapes that worked
  before still parse identically. This only removes the lockstep requirement, so the
  server side can convert on its own schedule.

- Updated dependencies [62311b6]
- Updated dependencies [fc0272a]
- Updated dependencies [9e7349e]
- Updated dependencies [8864971]
- Updated dependencies [1cf0de7]
- Updated dependencies [752e18f]
- Updated dependencies [c785740]
- Updated dependencies [b41f401]
- Updated dependencies [19e9fa0]
- Updated dependencies [d61efd1]
- Updated dependencies [95b7214]
- Updated dependencies [7d9734d]
- Updated dependencies [6ae818e]
- Updated dependencies [9eb932b]
- Updated dependencies [746dd00]
- Updated dependencies [aebfa4f]
- Updated dependencies [38ca8be]
- Updated dependencies [3cb9646]
- Updated dependencies [68ef584]
- Updated dependencies [4952edf]
- Updated dependencies [7f0252e]
- Updated dependencies [c4d7b20]
- Updated dependencies [c769d3d]
- Updated dependencies [7639a61]
- Updated dependencies [94e63ef]
- Updated dependencies [c735bf7]
- Updated dependencies [02aef0c]
- Updated dependencies [6f29aa5]
- Updated dependencies [d21794c]
- Updated dependencies [c4db402]
- Updated dependencies [5319bf1]
- Updated dependencies [49e5671]
- Updated dependencies [9a04d25]
- Updated dependencies [b5b97e2]
- Updated dependencies [f59f2c1]
- Updated dependencies [07de839]
- Updated dependencies [2a40b5e]
- Updated dependencies [df613fa]
- Updated dependencies [4874117]
- Updated dependencies [ad0183a]
- Updated dependencies [ce08d55]
- Updated dependencies [eb4b740]
- Updated dependencies [5b084eb]
- Updated dependencies [aa1240a]
- Updated dependencies [2374a49]
- Updated dependencies [390c071]
- Updated dependencies [d10f526]
- Updated dependencies [2d5d594]
- Updated dependencies [ea7f477]
- Updated dependencies [379728f]
- Updated dependencies [7f23cd0]
- Updated dependencies [0ded602]
- Updated dependencies [24e0e0a]
- Updated dependencies [f8a95e5]
- Updated dependencies [3a6cf24]
- Updated dependencies [aa35561]
- Updated dependencies [03bd53b]
- Updated dependencies [3c1f321]
- Updated dependencies [a045a32]
- Updated dependencies [912496d]
- Updated dependencies [80edbd4]
- Updated dependencies [9867281]
  - @object-ui/core@17.1.0
  - @object-ui/components@17.1.0
  - @object-ui/react@17.1.0
  - @object-ui/types@17.1.0
  - @object-ui/i18n@17.1.0

## 17.0.0

### Patch Changes

- cfc675e: fix(i18n): unconditional Chinese in the chatbot confirm card and the field inspector (objectui#2884, objectui#2885)

  Two issues split out of the objectui#2871 survey because neither is a language
  _branch_ — both are copy that renders in Chinese for every user regardless of
  locale.

  **objectui#2884 — the confirm-before-change card.** Heading, buttons, hint and
  the verb column of each change row were Chinese literals, so an English user
  read the whole confirm gate in Chinese. They now follow the same
  prop-with-English-default convention the plan card already uses
  (`changesTitleLabel`, `changesConfirmLabel`, `changeVerbLabels`, …), with the
  console passing translated values from `console.ai.*`.

  The serious half was the outbound message. Clicking Confirm sent
  `'确认修改，应用你刚才提议的改动。'` unconditionally — an English user's click
  told the agent, in Chinese, to apply the changes, and the agent answered in
  Chinese for the rest of the thread. That message now routes through the same
  `convZh` (conversation-language) switch as `planApproveMessage`, so it matches
  the language actually being spoken rather than the UI or a hard-coded literal.

  Note this is deliberately _not_ "always send English": the repo already decided
  outbound agent text follows the CONVERSATION, and the cloud confirm gate
  (`service-ai-studio` `confirm-gate.ts` `APPROVAL_RE`) matches on approval
  keywords. The Chinese string is unchanged, so that path is byte-for-byte what
  the gate already accepted; `i18n.test.ts` now pins it against the mirrored gate
  regex alongside the two plan messages.

  Also in this component: the error banner's `Response failed` / `Details` /
  `Retry` were hard-coded English, and both it and the quota banner used a bare
  `t(key)` that renders the raw key when the chat is mounted without an
  `I18nProvider`. Both now use `useSafeTranslate`, so they degrade to English
  instead of to `chatbotError.title`. The `「…」` corner brackets around the
  target-app name are now neutral quotes.

  **objectui#2885 — the draft-field suffix.** `ObjectFieldInspector` appended a
  bare `(草稿)` to draft objects in the lookup picker — the only Chinese literal
  in a 1500-line file where the other 101 strings all go through `t(key, locale)`.
  It now reads `engine.inspector.draftSuffix` from the Studio catalog.

  The 18 new keys were added to all ten locale packs, so the objectui#2872 part
  (a) gap held at 469/471 rather than widening.

- 0502a7c: fix(i18n): the change card's Confirm button sent text the cloud gate does not accept

  The English `console.ai.changesConfirmMessage` was
  `"Confirm the changes — apply what you just proposed."`. The cloud confirm gate
  (`service-ai-studio` `confirm-gate.ts` `APPROVAL_RE`) recognises
  `apply (this|the) change` — **not** "apply what". So the message failed the
  gate, and failing the gate is silent: the agent re-proposes instead of applying,
  and the Confirm button on the change card simply looks inert.

  This affected English conversations **and all eight locales that fall back to
  English** for that key. It is now
  `"Confirm — apply the change you just proposed."` — singular "the change", so it
  still matches if the gate ever tightens to a word boundary. The Chinese string
  was always fine (`确认修改` hits the 确认-anchored clause) and is unchanged.

  The same literal lives in four places — the locale pack, the
  `ChatbotEnhanced` prop default, its doc comment, and the `AiChatPage`
  `defaultValue` — and all four are updated together.

  **Why the existing guard missed it.** `i18n.test.ts` mirrored only the _Chinese_
  clause of `APPROVAL_RE`; the English half was reduced to "starts with Confirm,
  contains apply" because nothing in this repo could see the real pattern. That
  weaker assertion passed against a string the gate rejected — the guard was
  green and the feature was broken.

  The mirror is now **verbatim, both clauses**, and drives an `it.each` over every
  outbound approval message in both `zh` and `en`. Two supporting tests keep it
  honest: one asserting the gate stays narrow (a plain build request like
  "帮我搭建一个 CRM" must NOT read as approval), and one asserting
  `planAnswerMessage` does _not_ match — it answers a structure question and must
  never read as blanket approval.

  The mirror is duplicated across a repo boundary by necessity (objectui cannot
  import from cloud); the comment says so, so the next person changing
  `APPROVAL_RE` knows to update it here too.

- 263f885: fix(i18n): delete the four `pick({en,zh})` clones (objectui#2871, part 2)

  Four files each carried an identical private resolver:

  ```ts
  function pick(label: I18n): string {
    const lang = document.documentElement.getAttribute("lang") || "en";
    return lang.toLowerCase().startsWith("zh") ? label.zh : label.en;
  }
  ```

  Only Chinese was ever handled, so ja/ko/de/fr/es/pt/ru/ar silently rendered
  English — and because the copy was baked into the components as inline
  `{en, zh}` pairs, no translator could reach it. All four copies are deleted
  along with their `I18n` type alias.

  Migrated to the locale packs, **all ten languages**:

  - `excelImport.*` (8 keys) — `ExcelImportBar`. The completion toast becomes a
    proper `{{count}}` / `{{object}}` interpolation instead of a template literal
    baked into both language variants.
  - `cloudOnboarding.*` (5 keys) — `CloudOnboardingNext`, the Cloud welcome page.
  - `aiModelStatus.*` (11 keys) — `CloudAiModelStatus`, including the
    `sourceLabel()` enum→prose helper (now `t`-driven with a `{{source}}`
    placeholder) and the three `ModelRow` labels. The conditional
    `(HTTP nnn)` fragment becomes two whole sentences rather than a string
    spliced mid-clause, which is not translatable into every word order.
  - `chatbotQuota.*` (4 keys) — the AI quota banner in `ChatbotEnhanced`.

  The chatbot banner keeps choosing between the server's `quota.message` (zh) and
  `quota.messageEn` — that pair is server-owned — but now decides using the
  console's active language instead of `navigator.language`, which had ignored
  the in-app locale switcher entirely.

  `CloudOnboardingNext`'s tests now render inside a real `I18nProvider`; without
  one `t()` returns the raw key, so the previous assertions on literal English
  were asserting nothing.

  This completes the `pick()` cluster from #2871. The remaining
  `startsWith('zh')` sites are the ones that classification marked KEEP —
  `LoadingScreen` (bootstrap, selects real locale packs before i18next is up),
  `conversationLanguage` (detects the chat's language for the agent, not UI
  copy), `containers.tsx` (normalises author-supplied schema data; its `'与'`
  separator is a CJK typography rule), and the Studio catalog / `field-types.ts`
  data catalog.

- Updated dependencies [7b21891]
- Updated dependencies [0b3be01]
- Updated dependencies [3c4d935]
- Updated dependencies [4b60d2d]
- Updated dependencies [952b978]
- Updated dependencies [de5e40c]
- Updated dependencies [1a03af6]
- Updated dependencies [3e886eb]
- Updated dependencies [cfc675e]
- Updated dependencies [20df08c]
- Updated dependencies [1767124]
- Updated dependencies [8ecf5a6]
- Updated dependencies [af705b9]
- Updated dependencies [0502a7c]
- Updated dependencies [7b35e4b]
- Updated dependencies [8fb1295]
- Updated dependencies [e16ed2d]
- Updated dependencies [c6fd752]
- Updated dependencies [f9bbddb]
- Updated dependencies [dfd3705]
- Updated dependencies [c77108c]
- Updated dependencies [2735de6]
- Updated dependencies [c19ac11]
- Updated dependencies [6dee2cb]
- Updated dependencies [e05f052]
- Updated dependencies [0502a7c]
- Updated dependencies [faad45e]
- Updated dependencies [09c6a17]
- Updated dependencies [c7cff19]
- Updated dependencies [ba73a02]
- Updated dependencies [cd09a7b]
- Updated dependencies [f1abf0e]
- Updated dependencies [f05b84e]
- Updated dependencies [9b4b952]
- Updated dependencies [2f947e4]
- Updated dependencies [7d46648]
- Updated dependencies [9b53d72]
- Updated dependencies [bb4aa25]
- Updated dependencies [75f1cdf]
- Updated dependencies [662bdf9]
- Updated dependencies [059a052]
- Updated dependencies [53642d4]
- Updated dependencies [8aae006]
- Updated dependencies [c6cfdf1]
- Updated dependencies [d147a13]
- Updated dependencies [c6aaed8]
- Updated dependencies [263f885]
- Updated dependencies [dc334da]
  - @object-ui/components@17.0.0
  - @object-ui/i18n@17.0.0
  - @object-ui/react@17.0.0
  - @object-ui/types@17.0.0
  - @object-ui/core@17.0.0

## 16.1.0

### Patch Changes

- 59db1f9: chore(lint): clear the baseline lint errors in plugin-chatbot (objectui#2713 Wave 3)

  Wave 3 of the #2713 lint-gate restoration. `@object-ui/plugin-chatbot` was red at
  baseline on `main`; cleared every **error** (no behavior change; warnings out of
  scope):

  - **`react-hooks/rules-of-hooks` in `useObjectChat` (8)** — the hook called
    DIFFERENT `useCallback`s in each of its two `isApiMode` return branches, so
    both sets were conditional (React throws if the mode toggles between renders).
    `useChat` was already called unconditionally; this destructures its result and
    hoists all eight callbacks (3 API + 5 local) above the `isApiMode` branch, so
    the same hooks run in the same order every render. Only the returned surface
    differs by mode — the callback bodies are unchanged (the API `messages` local
    is renamed `apiMessages`). Verified against the `useObjectChat.sendFailure` /
    `handoffContext` / `ChatbotEnhanced.sendError` suites.
  - **`react-hooks/rules-of-hooks` in `FloatingChatbotTrigger`** —
    `useChatbotLabel` wrapped the provider-safe `useObjectTranslation` in
    try/catch; removed the wrapper (the #2709 fix).
  - **`react-hooks/static-components` in `shimmer`** — `motion.create(Component)`
    genuinely builds a motion component and must key off the `as` prop, so it
    can't be module-scoped. Memoized per `Component` (stable across renders,
    avoids the remount) and carries a justified scoped disable at the render site.

- Updated dependencies [1c8935a]
- Updated dependencies [8b8b744]
- Updated dependencies [7cf4051]
- Updated dependencies [803558e]
- Updated dependencies [2e7d7f0]
- Updated dependencies [ef14f69]
- Updated dependencies [94d4876]
- Updated dependencies [69fa5d1]
- Updated dependencies [549c67d]
- Updated dependencies [2b17339]
- Updated dependencies [31b77d4]
- Updated dependencies [6d4fbe6]
- Updated dependencies [0a3710b]
- Updated dependencies [62b9ab5]
- Updated dependencies [1629313]
- Updated dependencies [29c6040]
- Updated dependencies [faebac3]
- Updated dependencies [2331ac9]
- Updated dependencies [199fa83]
- Updated dependencies [eee4ded]
  - @object-ui/core@16.1.0
  - @object-ui/types@16.1.0
  - @object-ui/react@16.1.0
  - @object-ui/components@16.1.0

## 16.0.0

### Patch Changes

- c0bd483: Plan-card approval gives immediate in-card feedback (#2627): clicking
  "Build it" flips the clicked card to a spinning "Building…" badge right away
  (the approval's chat-level effects land at the bottom of the thread, outside
  the viewport, so the card looked untouched for ~10s and users double-clicked).
  The durable Built state still derives from the message stream; an approval
  that never left the client (rate limit / offline) rolls the badge back so the
  button returns. New `planBuildingLabel` prop (AiChatPage passes zh).
- Updated dependencies [d3e19ed]
- Updated dependencies [59d4fa9]
- Updated dependencies [4c7c47f]
- Updated dependencies [210806a]
- Updated dependencies [b4ef588]
- Updated dependencies [5534535]
- Updated dependencies [9b8f978]
- Updated dependencies [195a651]
- Updated dependencies [33b4995]
  - @object-ui/react@16.0.0
  - @object-ui/components@16.0.0
  - @object-ui/types@16.0.0
  - @object-ui/core@16.0.0

## 15.0.0

### Patch Changes

- @object-ui/types@15.0.0
- @object-ui/core@15.0.0
- @object-ui/react@15.0.0
- @object-ui/components@15.0.0

## 14.1.0

### Patch Changes

- 82441e4: feat(console-ai): proactive AI usage indicator in the ChatDock (ADR-0057 #8)

  Surfaces remaining AI headroom **before** a send hits the 429 wall, instead of
  only learning the limit reactively.

  - **AiUsageIndicator** — two meters (build + dataChat) as small progress rings in
    the ChatDock header (desktop rail + mobile sheet). Near-full → an amber
    "running low" hint and a popover with "resets tonight / next cycle" plus the
    upgrade / top-up CTA (reusing the 429 deep-link). D5-safe: fractions and
    qualitative words only, never a token number. Hides itself when the usage
    endpoint is absent (older backend / OSS / no seat).
  - **useAiUsage** — fetches the D5-safe per-meter fractions; refetches on the chat
    engine's post-turn / 429 nudge and on tab re-focus; fails soft to nothing.
  - **useObjectChat** emits `AI_USAGE_REFRESH_EVENT` on a rejected send (429) and on
    the turn-finish edge so the ring updates right after the user's action.
  - i18n: `console.ai.usage.*` in en + zh-CN.

  Consumes the cloud `GET /api/v1/ai/usage` endpoint (objectstack-ai/cloud#824).

- Updated dependencies [0890fa7]
- Updated dependencies [2ded18c]
- Updated dependencies [e628d1f]
- Updated dependencies [5523fc4]
- Updated dependencies [887062c]
- Updated dependencies [055e1d2]
- Updated dependencies [9e2d58f]
- Updated dependencies [dea65f7]
- Updated dependencies [f30ff68]
- Updated dependencies [073e7aa]
- Updated dependencies [6c0135c]
- Updated dependencies [5b52624]
- Updated dependencies [4afb251]
- Updated dependencies [d5b1bc0]
- Updated dependencies [f94905d]
- Updated dependencies [f0f10f5]
  - @object-ui/core@14.1.0
  - @object-ui/types@14.1.0
  - @object-ui/react@14.1.0
  - @object-ui/components@14.1.0

## 14.0.0

### Minor Changes

- 7b4fc36: feat(console-ai): ask→build handoff carries conversation context (ADR-0057 P4 / cloud#817)

  The P4 "Open in Builder →" handoff previously carried only the build prompt + an
  optional package, so the Builder started cold and the user re-explained
  themselves. It now also carries the **source `ask` conversation** as context —
  ADR-0057 P4 / cloud#817 — so the build agent's first turn starts with the thread
  the user already had.

  - `@object-ui/app-shell`: both handoff sites (the full-page `AiChatPage` and the
    console FAB) now append `?parentConversationId=<ask thread id>` to the
    `/ai/build` URL. The build surface reads it and forwards it to `useObjectChat`;
    the existing URL-mirror drops it once the build conversation id is minted, so a
    reload never re-carries it.
  - `@object-ui/plugin-chatbot`: `useObjectChat` accepts `parentConversationId` and
    sends it as `context.parentConversationId` on the **first turn only** (held in a
    ref, consumed once) — the backend redeems it into the turn's context and the
    client owns history from there. New pure helper `withHandoffContext` (unit
    tested) does the non-mutating `context` merge.

  Requires the cloud handoff-context contract (service-ai, cloud#817): the build
  agent redeems `context.parentConversationId` into a single system block on its
  first turn — ownership-checked, and carrying only the user/assistant text the
  user already saw (ADR-0063 governance boundary). Without it the console degrades
  cleanly: the id is sent but ignored, and the handoff is a (working) cold start.

- 7dea792: feat(console-ai): explicit "Open in Builder →" ask→build handoff (ADR-0057 P4)

  When the `ask` agent declines an app-authoring request it now calls the cloud
  `suggest_builder` tool (structured decline). The console renders that as an
  explicit **"Open in Builder →"** action that opens the full-page build surface
  seeded with the handoff prompt — ADR-0063 decline-and-redirect: an explicit,
  user-initiated switch, never a silent re-route into authoring.

  - `@object-ui/plugin-chatbot`: `detectBuilderHandoff` lifts the
    `{ status:'build_handoff', prompt, packageId? }` result onto the tool
    invocation; `ChatbotEnhanced` renders the "Open in Builder →" card and calls a
    new `onOpenBuilder` prop (disabled when no host wires it).
  - `@object-ui/app-shell`: the full-page `AiChatPage` (`ask`) and the console FAB
    wire `onOpenBuilder` to navigate to `/ai/build?package=…&handoffPrompt=…`; the
    build surface seeds that prompt as its first message (auto-sent once the
    conversation is minted), and the URL-mirror strips `?handoffPrompt` so a reload
    never re-sends it. Full ask-conversation context transfer is a later upgrade
    (cloud#817); v1 carries the build prompt + optional package.

  Requires the cloud `suggest_builder` signal (service-ai-studio) to light up; the
  console degrades cleanly (no card) without it.

- 9d0fdb1: feat(console-ai): render agent behavior by declared capability (cloud#816 / ADR-0057 "B+")

  `GET /api/v1/ai/agents` now serves per-agent `capabilities`; the console
  consumes them instead of hard-coding `isBuildAgent(name)`:

  - `@object-ui/plugin-chatbot`: `AgentDescriptor.capabilities` (normalized from
    the catalog) + new `agentHasCapability(agents, name, cap)` — declaration wins
    when present; falls back to the legacy `isBuildAgent(name)` check when absent
    (older server), so shipping order doesn't matter.
  - `@object-ui/app-shell`: the build-doctor drawer + `showDebug` key off
    `'debug'`, the FAB's resume-vs-fresh keys off `'resume'`, HomePage's
    "Build with AI" availability keys off `'authoring'`. The ADR-0063 product-axis
    sites (surface→agent resolver, conversation scope keying, picker availability)
    intentionally stay name-based — capability describes RENDERED behavior, not
    which product an agent is.

  A future skill-driven build variant now needs no console change.

- cd778d4: feat(console-ai): package binding chip + inert handoff cards + honest send hint (#2458 / ADR-0057 A1.a)

  Three UX improvements from live magic-flow testing:

  - **A1.a — package binding chip** (`app-shell`): the build surface header shows
    the package the conversation is bound to (`📦 <app>`), or **"New app"** when
    unbound — so the edit blast-radius is always visible (Claude-Code-shows-the-repo
    idiom). The magic flow starts unbound and binds the moment its build mints a
    package (`deriveBoundPackageId` reads `?package=` else the latest draft/handoff
    result; unit-tested).
  - **UX#5 — only the latest handoff card is actionable** (`plugin-chatbot`): when
    a thread accumulates several "Open in Builder →" cards, only the newest stays
    clickable; older (superseded) cards' buttons are disabled — derived from
    message order, so it survives the navigation the button triggers and the pane
    remount that follows. A stale prompt in an older card can't be re-fired.
  - **UX#7 — honest send hint** (`plugin-chatbot`): the composer already sends on
    plain Enter (Shift+Enter = newline); dropped the misleading `⌘` glyph from the
    hint so it no longer implies Cmd+Enter.

### Patch Changes

- 1273f1e: fix(console-ai): reliable ask→build handoff auto-send + second-handoff context re-carry (ADR-0057 P4)

  Two follow-ups to the P4 "Open in Builder →" handoff:

  - **Auto-send swallow.** The handoff's auto-sent first message could be dropped on
    a brand-new build conversation: the seed gated on the async-resolved
    `activeAgent`, which can settle _after_ the conversation id is minted, so the
    deferred-send replay ran with an empty pending and never re-fired. The seed now
    gates on the **route** (`agentSegment`, synchronous) and bumps a `pendingSignal`
    that `useDeferredFirstSend` lists in its replay deps, so the seed always fires —
    no more empty build conversation on handoff.

  - **Second-handoff re-carry.** A second "Open in Builder →" into the (singleton)
    build conversation now re-carries the latest ask context. The transport re-arms
    `parentConversationId` on each falsy→truthy transition of the prop (the ask
    thread is a singleton, so the same id repeats — the fresh-arrival signal is the
    transition the URL-mirror produces, not a changed value), and the seed re-arms
    on each new `handoffPrompt`.

  Unit-tested: deferred-send replays a post-id seed via the signal; the transport
  re-carries across a strip→re-supply cycle.

- bfea27f: Make the ask-decline wait feel responsive: live thinking indicator + handoff card the moment `suggest_builder` lands (#2458 item 3).

  When the `ask` agent declines a build-shaped request, the ~20s before the "Open in Builder →" card is dominated by the LLM's time-to-tool-call. During that wait the chat could show dead air — a blank bubble, or the static "执行过程" activity note (a hydrated-history affordance) when the backend streamed a `(called …)` tool-call placeholder.

  `ChatbotEnhanced` now shows the existing live thinking indicator (`ThinkingDots`) whenever a streaming assistant turn has nothing visible yet — including whitespace-only content, a mid-stream `(called …)` placeholder, and hidden reasoning in `summary` mode. The static "执行过程" note is reserved for FINISHED (re-hydrated) tool-call-only turns (#772 preserved). The `builderHandoff` card already renders at `output-available` with no gate on the trailing prose, so it surfaces the instant the tool result arrives; the typing cursor now only paints beside real streaming prose (no lone cursor during the tool phase).

- 408f4ba: fix(plugin-chatbot): build-result summary truncates on mobile instead of overflowing (#2493)

  The draft-review card's summary line (`built N artifact(s) — …`) is a nowrap
  `truncate` span, but its flex row lacked the `min-w-0` that lets `truncate`
  actually bite — so on a phone the long summary expanded the chat column past
  the viewport and the whole chat scrolled sideways. The span now gets
  `min-w-0 flex-1` (truncating within the row) and the action row is `flex-wrap`
  so its buttons drop to a new line on a narrow screen rather than forcing
  horizontal scroll. Desktop is unchanged (there's room, so nothing wraps or
  truncates).

- Updated dependencies [443360a]
- Updated dependencies [86c69c3]
- Updated dependencies [05e56ca]
- Updated dependencies [a44e7b6]
- Updated dependencies [6a74160]
  - @object-ui/core@14.0.0
  - @object-ui/react@14.0.0
  - @object-ui/types@14.0.0
  - @object-ui/components@14.0.0

## 13.2.0

### Patch Changes

- Updated dependencies [80901aa]
- Updated dependencies [e492b9d]
  - @object-ui/components@13.2.0
  - @object-ui/react@13.2.0
  - @object-ui/types@13.2.0
  - @object-ui/core@13.2.0

## 13.1.0

### Patch Changes

- @object-ui/types@13.1.0
- @object-ui/core@13.1.0
- @object-ui/react@13.1.0
- @object-ui/components@13.1.0

## 13.0.0

### Patch Changes

- Updated dependencies [ac04b76]
- Updated dependencies [619097e]
  - @object-ui/components@13.0.0
  - @object-ui/types@13.0.0
  - @object-ui/react@13.0.0
  - @object-ui/core@13.0.0

## 12.1.0

### Patch Changes

- Updated dependencies [6cbccf3]
- Updated dependencies [c31874d]
  - @object-ui/components@12.1.0
  - @object-ui/types@12.1.0
  - @object-ui/react@12.1.0
  - @object-ui/core@12.1.0

## 12.0.0

### Patch Changes

- Updated dependencies [226fde9]
- Updated dependencies [e4de456]
  - @object-ui/types@12.0.0
  - @object-ui/core@12.0.0
  - @object-ui/components@12.0.0
  - @object-ui/react@12.0.0

## 11.5.0

### Patch Changes

- Updated dependencies [6fffd3d]
- Updated dependencies [9255686]
- Updated dependencies [fae75e2]
- Updated dependencies [1072701]
  - @object-ui/react@11.5.0
  - @object-ui/components@11.5.0
  - @object-ui/types@11.5.0
  - @object-ui/core@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [8bf6295]
- Updated dependencies [1948c5b]
- Updated dependencies [bce581a]
- Updated dependencies [c38d107]
- Updated dependencies [7782698]
- Updated dependencies [e84d64d]
  - @object-ui/types@11.4.0
  - @object-ui/components@11.4.0
  - @object-ui/core@11.4.0
  - @object-ui/react@11.4.0

## 11.3.0

### Minor Changes

- 8d351f1: chore(chatbot): upgrade to Vercel AI SDK v7 / @ai-sdk/react v4

  Bump `ai` ^6 -> ^7 and `@ai-sdk/react` ^3 -> ^4. The chatbot's `useChat`,
  `DefaultChatTransport`, `UIMessage`/`ChatStatus` usage and the `mapMessages`
  parts adapter are all source-compatible with v7 — no code changes required.

  Verified: type-check clean, build green, 183/183 unit tests pass on v7.

  Part of the org-wide AI SDK v6->v7 / providers v3->v4 upgrade (framework#2464,
  cloud#710).

### Patch Changes

- Updated dependencies [d88c8ec]
- Updated dependencies [b7237bb]
- Updated dependencies [d23d6eb]
  - @object-ui/components@11.3.0
  - @object-ui/core@11.3.0
  - @object-ui/react@11.3.0
  - @object-ui/types@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [9e7a986]
- Updated dependencies [1311749]
  - @object-ui/components@11.2.0
  - @object-ui/core@11.2.0
  - @object-ui/react@11.2.0
  - @object-ui/types@11.2.0

## 11.1.0

### Minor Changes

- 27bef5a: feat(ai-build): event-driven "Designing your app…" progress for the blueprint-design stream (Refs cloud#657, cloud#655)

  `propose_blueprint` now streams a reconciled `data-blueprint-progress` part while it drafts the plan (a tens-of-seconds, otherwise-opaque LLM call), so the chat shows the app taking shape — objects appearing one-by-one with their field counts, the summary / extend target revealed progressively, and a `seq`-driven liveness cue — instead of a purely presentational rotating-hint placeholder.

  - `mapMessages`: `uiMessageToChatMessage` lifts the latest `data-blueprint-progress` frame onto `ChatMessage.blueprintProgress` (same single-reconciled-part mechanism as `data-build-progress`; transient, never persisted). This is the shared streaming converter both the full-page AI Build surface (`AiChatPage` via `useObjectChat`) and the floating console chatbot already route through.
  - `ChatbotEnhanced`: a new `BlueprintProgressPanel` renders the live "Designing…" card (object chips + summary + running counts + liveness). It supersedes the rotating-hint placeholder while events flow, and yields to the authoritative "Proposed plan" card the instant the `propose_blueprint` result lands.
  - Graceful degradation: with no `data-blueprint-progress` events (older runtimes / non-streaming turns) the existing rotating-hint placeholder behaves exactly as before — zero regression. On reload the persisted "Proposed plan" card is the record (the live panel is transient by design).

### Patch Changes

- @object-ui/components@11.1.0
- @object-ui/react@11.1.0
- @object-ui/types@11.1.0
- @object-ui/core@11.1.0

## 7.3.0

### Patch Changes

- @object-ui/types@7.3.0
- @object-ui/core@7.3.0
- @object-ui/react@7.3.0
- @object-ui/components@7.3.0

## 7.2.0

### Patch Changes

- Updated dependencies [d23db5c]
  - @object-ui/types@7.2.0
  - @object-ui/components@7.2.0
  - @object-ui/react@7.2.0
  - @object-ui/core@7.2.0

## 7.1.0

### Patch Changes

- Updated dependencies [677f7ed]
- Updated dependencies [08c47da]
- Updated dependencies [a71be60]
- Updated dependencies [cb03bc3]
  - @object-ui/types@7.1.0
  - @object-ui/core@7.1.0
  - @object-ui/react@7.1.0
  - @object-ui/components@7.1.0

## 7.0.0

### Minor Changes

- 81c0777: feat(studio): ADR-0033 Phase B — draft review surface (chat → designer → generic diff)

  Closes the AI metadata-authoring loop in Studio. The framework (ADR-0033 Phases A + C) makes the assistant stage every change as a DRAFT; this lets a human see and review those drafts.

  **`@object-ui/plugin-chatbot`**

  - `mapMessages` now detects the framework's draft envelopes — `{ status:'drafted', type, name, … }` (single) and `{ status:'drafted', drafted:[{type,name}] }` (apply_blueprint batch) — and lifts the reviewable targets onto `ChatToolInvocation.draftReview` (mirrors the existing HITL `pendingActionId` path; the Vercel `{type:'text',value}` wrapper is peeled). `blueprint_proposed` is intentionally not surfaced (no draft yet).
  - `ChatbotEnhanced` renders a **"Review N change(s)"** button on drafted tool results, driven by a new `onReviewDraft` callback prop.

  **`@object-ui/app-shell`**

  - `assistantBus` gains a review channel (`requestReview` / `requestAssistantReview`); `ConsoleFloatingChatbot` wires the chat button to it; a small navigator inside `AppContent` (which knows the app base) routes to `/apps/:appName/metadata/:type/:name?review=1`.
  - `ResourceEditPage` honours `?review=1`: it force-reloads the pending draft (covers the case where the AI drafted the item after the page mounted) and opens the review/diff.
  - New **`DraftReviewPanel`** — a generic, type-agnostic draft↔published structural diff (added / changed / removed by key), reusing `LayeredDiff`'s `computeDiffRows`. It gives **every** metadata type (view, dashboard, flow, …) a real "what will publishing change" review, surfaced as a toolbar affordance + sheet whenever a draft exists. The object designer keeps its richer per-field review.

  Nothing is published by any of this — the human still clicks Publish.

- 9049bbe: Add end-user friendly agent process summaries for chatbot tool calls, with a debug mode for raw reasoning and tool details. Console chat surfaces now keep a sanitized browser-side display cache so refreshes can restore user/assistant text plus grouped tool states when the backend returns no message rows.
- 053c948: feat(plugin-chatbot): render AI data-query charts inline (`data-chart`)

  Companion to the framework `visualize_data` tool: the data-query assistant can
  now answer with a CHART rendered right in the assistant bubble.

  - `mapMessages.ts` — `extractCharts()` lifts every `data-chart` custom stream
    part onto `ChatMessage.charts` (defensive narrowing; preserves multiple charts
    in order), mirroring the existing `data-build-progress` → `buildProgress` path.
  - `ChatbotEnhanced.tsx` — renders each chart via `<SchemaRenderer schema={{
type:'chart', … }}/>` (decoupled — no hard dep on `plugin-charts`), giving the
    chart a definite `width: min(520px, 80vw)` so recharts' `ResponsiveContainer`
    measures a stable non-zero width inside the `w-fit` bubble (otherwise the
    circular width dependency leaves bars unpainted).

- 053c948: feat(plugin-chatbot): honest liveness indicator on running AI turns

  AI app builds run 1–3 min with long quiet gaps (LLM thinking, sample-data
  generation) where a static spinner is indistinguishable from a dropped
  connection. The chat now shows a Claude-Code-style liveness indicator driven by
  REAL observed stream activity, not a free-running clock:

  - `useTurnLiveness(active, activityKey)` stamps the moment real data arrives (a
    streamed token / tool delta / `data-build-progress` update) and measures
    seconds-since-last-byte.
  - `LivenessIndicator` renders three honest states — _receiving_ (emerald pulse +
    m:ss, bytes arrived recently), _waiting_ (request in flight, nothing back yet),
    and _stalled_ (amber + "no response for Ns", genuinely silent past 6s).
  - The build panel prefers the server's monotonic `seq` keep-alive heartbeat as
    its activity key (falling back to the content signature on older runtimes), so
    a long quiet seed-generation window reads as honestly _receiving_ rather than
    flipping to amber.

### Patch Changes

- 40c79df: Improve the floating chatbot flow with responsive panel bounds, safer FAB placement, inline responding and stop states, and clearer retryable error feedback.
- Updated dependencies [5976ba3]
- Updated dependencies [a00e16d]
- Updated dependencies [eaccefd]
- Updated dependencies [f7f325d]
- Updated dependencies [c12986e]
- Updated dependencies [71d7ce0]
- Updated dependencies [053c948]
- Updated dependencies [ddbe4a2]
- Updated dependencies [2d47e94]
- Updated dependencies [9049bbe]
- Updated dependencies [6c0c92c]
- Updated dependencies [cb2fdb1]
- Updated dependencies [c3749eb]
- Updated dependencies [6cfa330]
- Updated dependencies [ad8ade6]
- Updated dependencies [d54346c]
- Updated dependencies [3870c20]
- Updated dependencies [2eb3096]
- Updated dependencies [b88c560]
- Updated dependencies [d16566f]
- Updated dependencies [90acb7f]
- Updated dependencies [7913390]
- Updated dependencies [1394e34]
- Updated dependencies [e95cc25]
- Updated dependencies [abe8ebc]
- Updated dependencies [300d755]
- Updated dependencies [bd8b054]
- Updated dependencies [4eb9cb6]
- Updated dependencies [7c239fd]
- Updated dependencies [858ad94]
- Updated dependencies [2270239]
- Updated dependencies [8d1195d]
  - @object-ui/core@7.0.0
  - @object-ui/components@7.0.0
  - @object-ui/react@7.0.0
  - @object-ui/types@7.0.0

## 6.2.3

### Patch Changes

- @object-ui/types@6.2.3
- @object-ui/core@6.2.3
- @object-ui/react@6.2.3
- @object-ui/components@6.2.3

## 6.2.2

### Patch Changes

- Updated dependencies [a66f788]
  - @object-ui/react@6.2.2
  - @object-ui/components@6.2.2
  - @object-ui/types@6.2.2
  - @object-ui/core@6.2.2

## 6.2.1

### Patch Changes

- @object-ui/types@6.2.1
- @object-ui/core@6.2.1
- @object-ui/react@6.2.1
- @object-ui/components@6.2.1

## 6.2.0

### Minor Changes

- 0335ec4: Polish the AI chat surface based on real-world dogfooding feedback.

  **`@object-ui/plugin-chatbot`** — new display helpers shared by `ChatbotEnhanced`:

  - `unwrapToolResult(value)` peels the MCP-style `{ type: 'text', value: '<json>' }`
    envelope that backend tools emit (`@objectstack/service-ai`'s data/metadata
    tools, in particular), and JSON-parses the inner payload. The result panel
    now renders a structured object tree instead of a doubly-escaped wall of
    `\\\"objects\\\":[…]`.
  - `humanizeToolName(name)` converts snake_case / kebab-case / camelCase tool
    ids into sentence case ("list_objects" → "List objects"), preserving known
    acronyms (API, ID, SQL, …). Tool-call cards now show the friendly title with
    the raw id as a small monospace badge for power users.
  - `summarizeChatError(err)` strips the AI SDK's
    `"Failed after N attempts. Last error: "` prefix and keeps the first
    sentence as a headline; the full text is exposed via an optional `details`
    field so the new error banner can render a "Details" disclosure plus a
    prominent Retry button instead of a 300-character single-line wall.

  A new `⌘⏎ to send` hint is shown in the prompt footer (hidden on narrow
  screens). `ToolHeader.title` now accepts `ReactNode` (previously `string`)
  so wrappers can compose richer titles.

  **`@object-ui/app-shell`** — `AiChatPage`:

  - Removes the fake "Hello! I'm X" assistant welcome bubble so the empty-state
    suggestion chips can actually render.
  - Adds per-agent default suggestion sets (`data_chat`, `metadata_assistant`)
    with a generic fallback. New conversations open with three actionable
    starter prompts tailored to the selected agent.
  - Surfaces agent-fetch failures as an inline warning on the agent picker
    instead of hijacking the welcome message.
  - Placeholder text now hints at the first suggestion (e.g. `Ask Data
Assistant…  (try "系统里有多少个用户？")`).

### Patch Changes

- @object-ui/react@6.2.0
- @object-ui/components@6.2.0
- @object-ui/types@6.2.0
- @object-ui/core@6.2.0

## 6.1.0

### Patch Changes

- Updated dependencies [991b62d]
  - @object-ui/core@6.1.0
  - @object-ui/types@6.1.0
  - @object-ui/components@6.1.0
  - @object-ui/react@6.1.0

## 6.0.4

### Patch Changes

- @object-ui/types@6.0.4
- @object-ui/core@6.0.4
- @object-ui/react@6.0.4
- @object-ui/components@6.0.4

## 6.0.3

### Patch Changes

- @object-ui/types@6.0.3
- @object-ui/core@6.0.3
- @object-ui/react@6.0.3
- @object-ui/components@6.0.3

## 6.0.2

### Patch Changes

- @object-ui/types@6.0.2
- @object-ui/core@6.0.2
- @object-ui/react@6.0.2
- @object-ui/components@6.0.2

## 6.0.1

### Patch Changes

- @object-ui/types@6.0.1
- @object-ui/core@6.0.1
- @object-ui/react@6.0.1
- @object-ui/components@6.0.1

## 6.0.0

### Minor Changes

- 451bbee: **HITL conversation loop:** `useHitlInChat` now accepts a
  `continueConversation(prompt, ctx)` callback. After the operator approves
  or rejects a tool call from inline chat buttons, the hook synthesises a
  short follow-up user prompt (tagged `[HITL pa_xxx]`, with the executed
  result or rejection reason) and invokes the callback so the LLM
  continues the conversation with full awareness of the outcome.

  `ConsoleFloatingChatbot` wires this callback to `useObjectChat`'s
  `sendMessage`, closing the loop end-to-end. Execution failures stay
  visible in the inline status badge but do NOT continue automatically —
  the operator decides next steps.

  No framework changes required. Internal `idMap` now also tracks the
  tool name so the synthesised prompt is human-readable. New test suite
  `useHitlInChat.test.tsx` covers approve/reject/failed/no-callback
  branches.

### Patch Changes

- @object-ui/types@6.0.0
- @object-ui/core@6.0.0
- @object-ui/react@6.0.0
- @object-ui/components@6.0.0

## 5.4.2

### Patch Changes

- @object-ui/types@5.4.2
- @object-ui/core@5.4.2
- @object-ui/react@5.4.2
- @object-ui/components@5.4.2

## 5.4.1

### Patch Changes

- @object-ui/types@5.4.1
- @object-ui/core@5.4.1
- @object-ui/react@5.4.1
- @object-ui/components@5.4.1

## 5.4.0

### Minor Changes

- 3a8c754: Rebuilt the chatbot UI on top of **Vercel AI Elements** (MIT) and wired in
  the v1 capabilities exposed by `@objectstack/service-ai` (tracing,
  `generateObject`, `query_data` tool, `ModelRegistry`).
  - **What's new**
    - `ChatbotEnhanced` is now composed from `Conversation`, `Message`,
      `PromptInput`, `Suggestion`, `Tool`, `Reasoning`, `Sources`, and friends.
      Sticky-to-bottom scrolling, keyboard-aware textarea, file pill chips,
      copy/retry actions, and the streaming/error banners now match the
      shadcn-style AI surface used across the ecosystem.
    - **Tool / reasoning / sources rendering**: assistant messages with
      `toolInvocations`, `reasoning`, or `sources` automatically render the
      collapsible tool panels, the chain-of-thought block, and the citation
      pill. `useObjectChat` parses these directly from `vercel/ai`'s
      `UIMessage.parts` stream — no extra wiring needed at the call site.
    - **Model picker**: optional `models` + `selectedModelId` + `onModelChange`
      props render an inline `<select>` in the prompt-input toolbar. Designed
      to be fed straight from `GET /api/v1/ai/models` (new in service-ai
      v1).
    - **Trace links**: new optional `traceId` on `ChatMessage` surfaces a
      small "trace" link on assistant messages — pair with the `ai_traces`
      object exposed by service-ai's auto-tracing.
    - New optional `suggestions?: string[]` prop renders a chip row in the
      empty state and forwards the picked suggestion to `onSendMessage`.
    - All vendored AI Elements (10 components) plus two missing shadcn
      primitives (`button-group`, `input-group`) are exported as a namespace —
      `import { AIElements } from '@object-ui/plugin-chatbot'` — so apps can
      compose bespoke chat surfaces without dropping back to the legacy
      primitives.
  - **Type-level changes**
    - `@object-ui/types` `ChatMessage` gains optional `reasoning`, `sources`,
      `traceId` fields, and a new `ChatMessageSource` interface.
    - `ChatToolInvocation` accepts the AI SDK v6 lifecycle states
      (`input-streaming`/`input-available`/`output-available`/`output-error`/
      …) in addition to the legacy `partial-call`/`call`/`result`. `args`
      is now optional and accepts arbitrary shapes; new optional `errorText`
      field.
  - **What hasn't changed**
    - Public prop signature on `FloatingChatbot`, `FloatingChatbotPanel`, and
      the SDUI `"chatbot"` renderer.
    - Hook contracts: `useObjectChat`, `useAgents`,
      `useFloatingChatbot`.
    - SSR / Tailwind 4 / React 18+19 support.
  - **Under the hood**
    - New deps: `streamdown`, `use-stick-to-bottom`, `shiki`, `motion`,
      `nanoid`, `@radix-ui/react-use-controllable-state`,
      `@radix-ui/react-slot`, `class-variance-authority`.
    - Vendored sources live under `src/elements/` with header comments pointing
      back to `registry.ai-sdk.dev`. Rule #7 No-Touch Zones are respected —
      `packages/components/src/ui/**` was not modified.

### Patch Changes

- Updated dependencies [3a8c754]
  - @object-ui/types@5.4.0
  - @object-ui/components@5.4.0
  - @object-ui/core@5.4.0
  - @object-ui/react@5.4.0

## 5.3.2

### Patch Changes

- @object-ui/types@5.3.2
- @object-ui/core@5.3.2
- @object-ui/react@5.3.2
- @object-ui/components@5.3.2

## 5.3.1

### Patch Changes

- @object-ui/types@5.3.1
- @object-ui/core@5.3.1
- @object-ui/react@5.3.1
- @object-ui/components@5.3.1

## 5.3.0

### Patch Changes

- @object-ui/types@5.3.0
- @object-ui/core@5.3.0
- @object-ui/react@5.3.0
- @object-ui/components@5.3.0

## 5.2.1

### Patch Changes

- @object-ui/types@5.2.1
- @object-ui/core@5.2.1
- @object-ui/react@5.2.1
- @object-ui/components@5.2.1

## 5.2.0

### Patch Changes

- Updated dependencies [de0c5e6]
- Updated dependencies [9997cae]
- Updated dependencies [b2d1704]
- Updated dependencies [87bc8ff]
- Updated dependencies [3ebba63]
- Updated dependencies [a8d12ec]
- Updated dependencies [70b5570]
- Updated dependencies [aa063db]
- Updated dependencies [d1442e3]
- Updated dependencies [7c7400a]
  - @object-ui/types@5.2.0
  - @object-ui/core@5.2.0
  - @object-ui/react@5.2.0
  - @object-ui/components@5.2.0

## 5.1.1

### Patch Changes

- Updated dependencies [8955b9c]
  - @object-ui/components@5.1.1
  - @object-ui/types@5.1.1
  - @object-ui/core@5.1.1
  - @object-ui/react@5.1.1

## 5.1.0

### Patch Changes

- Updated dependencies [bd8447d]
- Updated dependencies [fbd5052]
- Updated dependencies [d51a577]
- Updated dependencies [d1ec6a2]
- Updated dependencies [cf30cc2]
- Updated dependencies [5b80cfd]
- Updated dependencies [d548d6b]
  - @object-ui/components@5.1.0
  - @object-ui/react@5.1.0
  - @object-ui/types@5.1.0
  - @object-ui/core@5.1.0

## 5.0.2

### Patch Changes

- @object-ui/components@5.0.2
- @object-ui/react@5.0.2
- @object-ui/types@5.0.2
- @object-ui/core@5.0.2

## 5.0.1

### Patch Changes

- @object-ui/types@5.0.1
- @object-ui/core@5.0.1
- @object-ui/react@5.0.1
- @object-ui/components@5.0.1

## 5.0.0

### Patch Changes

- Updated dependencies [8930b15]
- Updated dependencies [95b6b21]
- Updated dependencies [ddb08a7]
- Updated dependencies [765d50f]
- Updated dependencies [927187a]
- Updated dependencies [bae8ba8]
- Updated dependencies [8435860]
- Updated dependencies [bb2ea48]
- Updated dependencies [b14fe09]
- Updated dependencies [a7bef6e]
- Updated dependencies [74962b0]
- Updated dependencies [3154334]
- Updated dependencies [fa4c2cb]
- Updated dependencies [7213027]
  - @object-ui/components@5.0.0
  - @object-ui/react@5.0.0
  - @object-ui/types@5.0.0
  - @object-ui/core@5.0.0

## 4.8.0

### Patch Changes

- @object-ui/types@4.8.0
- @object-ui/core@4.8.0
- @object-ui/react@4.8.0
- @object-ui/components@4.8.0

## 4.7.0

### Patch Changes

- @object-ui/types@4.7.0
- @object-ui/core@4.7.0
- @object-ui/react@4.7.0
- @object-ui/components@4.7.0

## 4.6.0

### Patch Changes

- Updated dependencies [3ee436d]
  - @object-ui/components@4.6.0
  - @object-ui/types@4.6.0
  - @object-ui/core@4.6.0
  - @object-ui/react@4.6.0

## 4.5.0

### Patch Changes

- Updated dependencies [ab5e281]
- Updated dependencies [6b6afd1]
- Updated dependencies [aa7855f]
- Updated dependencies [170d89f]
  - @object-ui/types@4.5.0
  - @object-ui/components@4.5.0
  - @object-ui/core@4.5.0
  - @object-ui/react@4.5.0

## 4.4.0

### Patch Changes

- Updated dependencies [2bd45af]
  - @object-ui/components@4.4.0
  - @object-ui/types@4.4.0
  - @object-ui/core@4.4.0
  - @object-ui/react@4.4.0

## 4.3.1

### Patch Changes

- Updated dependencies [6b683c8]
  - @object-ui/components@4.3.1
  - @object-ui/react@4.3.1
  - @object-ui/types@4.3.1
  - @object-ui/core@4.3.1

## 4.3.0

### Patch Changes

- Updated dependencies [4e7bc1b]
- Updated dependencies [8442c05]
  - @object-ui/components@4.3.0
  - @object-ui/react@4.3.0
  - @object-ui/types@4.3.0
  - @object-ui/core@4.3.0

## 4.2.1

### Patch Changes

- @object-ui/types@4.2.1
- @object-ui/core@4.2.1
- @object-ui/react@4.2.1
- @object-ui/components@4.2.1

## 4.2.0

### Patch Changes

- @object-ui/components@4.2.0
- @object-ui/react@4.2.0
- @object-ui/types@4.2.0
- @object-ui/core@4.2.0

## 4.1.0

### Patch Changes

- @object-ui/types@4.1.0
- @object-ui/core@4.1.0
- @object-ui/react@4.1.0
- @object-ui/components@4.1.0

## 4.0.12

### Patch Changes

- @object-ui/types@4.0.12
- @object-ui/core@4.0.12
- @object-ui/react@4.0.12
- @object-ui/components@4.0.12

## 4.0.11

### Patch Changes

- @object-ui/components@4.0.11
- @object-ui/react@4.0.11
- @object-ui/types@4.0.11
- @object-ui/core@4.0.11

## 4.0.10

### Patch Changes

- @object-ui/types@4.0.10
- @object-ui/core@4.0.10
- @object-ui/react@4.0.10
- @object-ui/components@4.0.10

## 4.0.9

### Patch Changes

- @object-ui/types@4.0.9
- @object-ui/core@4.0.9
- @object-ui/react@4.0.9
- @object-ui/components@4.0.9

## 4.0.8

### Patch Changes

- @object-ui/components@4.0.8
- @object-ui/react@4.0.8
- @object-ui/types@4.0.8
- @object-ui/core@4.0.8

## 4.0.7

### Patch Changes

- Updated dependencies [7c9b85c]
  - @object-ui/core@4.0.7
  - @object-ui/react@4.0.7
  - @object-ui/components@4.0.7
  - @object-ui/types@4.0.7

## 4.0.6

### Patch Changes

- 1b6dc64: fix: complete Tailwind v3→v4 migration cleanup

  - Rename deprecated `flex-shrink-0` → `shrink-0` and `flex-grow-N` →
    `grow-N` (Tailwind v4 dropped the long-form aliases). Affects
    data-table, fields/index, FileField, ChatbotEnhanced,
    FloatingChatbotPanel, ProcessDesigner, HistoryPanel, KanbanEnhanced,
    KanbanImpl, plugin-timeline index, FlowDesigner, LayoutRenderer.
  - Replace `theme(spacing.4)` inside arbitrary-value `[calc(...)]` with
    literal `1rem` in sidebar.tsx — `theme()` is deprecated in v4.
  - Remove obsolete v3-escape CSS overrides from index.css and
    sidebar-fixes.css. The component source now uses native v4 stacked
    data variants (`group-data-[state=collapsed]:group-data-[collapsible=icon]:w-(--sidebar-width-icon)`)
    which Tailwind v4 emits correctly without the manual overrides.
    Only the bespoke `.sidebar-menu-button-icon-mode*` rules are kept.

- Updated dependencies [925051d]
- Updated dependencies [1b6dc64]
  - @object-ui/components@4.0.6
  - @object-ui/types@4.0.6
  - @object-ui/core@4.0.6
  - @object-ui/react@4.0.6

## 4.0.5

### Patch Changes

- 1dc6061: fix(build): inline dynamic imports in library outputs

  Library `vite build --lib` outputs were emitting separate code-split chunks
  (`rolldown-runtime-*.js`, `LookupField-*.js`, etc.) when source files used
  `React.lazy()` / dynamic `import()`. When consumer apps re-bundled these
  multi-file dists, the library's per-chunk rolldown-runtime collided with the
  consumer's own runtime, causing "TypeError: i is not a function" at runtime
  when lazy components tried to register themselves (e.g. TextField in
  `@object-ui/fields` after 4.0.4).

  Adding `output.inlineDynamicImports: true` to all `@object-ui/*` library vite
  configs forces a single `dist/index.js` per package, which lets consumer
  bundlers handle the library as an opaque ESM module without identifier
  mismatches across chunks.

  Affected packages: components, fields, layout, plugin-aggrid, plugin-ai,
  plugin-calendar, plugin-charts, plugin-chatbot, plugin-dashboard,
  plugin-designer, plugin-detail, plugin-editor, plugin-form, plugin-gantt,
  plugin-grid, plugin-kanban, plugin-list, plugin-map, plugin-markdown,
  plugin-report, plugin-timeline, plugin-view, plugin-workflow.

- Updated dependencies [1dc6061]
  - @object-ui/components@4.0.5
  - @object-ui/types@4.0.5
  - @object-ui/core@4.0.5
  - @object-ui/react@4.0.5

## 4.0.4

### Patch Changes

- d2b6ece: fix: externalize all bare imports in library builds

  Library builds (vite lib mode) now externalize every non-relative import instead of bundling third-party CJS dependencies into the published dist. This avoids inlined `require("react")` / `require("react-dom")` calls that cause `Calling \`require\` for "react" in an environment that doesn't expose the \`require\` function` runtime errors when consumer apps re-bundle the published dist.

  Specifically fixes:

  - `@object-ui/plugin-dashboard` no longer inlines `react-grid-layout` (and its transitive `react-draggable` / `react-resizable` CJS bundles). `react-grid-layout` is now declared as a peer dependency so consumers install a single ESM-friendly copy.
  - `@object-ui/components`, `@object-ui/plugin-calendar`, `@object-ui/plugin-charts`, `@object-ui/plugin-designer` no longer inline `react-i18next` / `i18next` / `use-sync-external-store` CJS shims.
  - All plugin packages now use a unified `external: (id) => !/^[./]/.test(id) && !id.startsWith(__dirname)` rule, ensuring future additions of CJS deps are automatically externalized.

- Updated dependencies [d2b6ece]
  - @object-ui/components@4.0.4
  - @object-ui/types@4.0.4
  - @object-ui/core@4.0.4
  - @object-ui/react@4.0.4

## 4.0.3

### Patch Changes

- 4be43e2: **Page-mode record forms (`editMode: 'page'`).** New per-object metadata flag that opts a record's create/edit form into a dedicated full-screen route (`/apps/:appName/:objectName/new`, `/apps/:appName/:objectName/record/:recordId/edit`). Two new declarative actions `navigate_create` and `navigate_edit` open these routes from JSON action buttons. Default modal behavior is preserved for objects that do not set `editMode`.

  **`@object-ui/plugin-list` & `@object-ui/plugin-detail`: `ComponentRegistry` singleton fix.** Both plugins' Vite configs now mark all `@object-ui/*` packages as external so each plugin no longer bundles its own private copy of `@object-ui/core`. Cross-plugin component lookups now resolve correctly from the same singleton registry. `plugin-list` dist shrank from multi-MB to 67 kB (gzip 16 kB); `plugin-detail` to 124 kB (gzip 28 kB).

  **`@object-ui/app-shell` `CreateViewDialog` churn fix.** `existingSet` is now memoised on the joined string key of `existingLabels` rather than the raw array reference, preventing the name-suggest `useEffect` from re-firing on every parent render.

  **CI fixes.** `ReportViewer` conditional-formatting test now accepts both `rgb(...)` and hex color representations. `ObjectView` i18n mocks rewritten to mirror the real hook shapes (`useObjectTranslation`, `useObjectLabel`).

- Updated dependencies [4be43e2]
  - @object-ui/types@4.0.3
  - @object-ui/core@4.0.3
  - @object-ui/react@4.0.3
  - @object-ui/components@4.0.3

## 4.0.1

### Patch Changes

- @object-ui/types@4.0.1
- @object-ui/core@4.0.1
- @object-ui/react@4.0.1
- @object-ui/components@4.0.1

## 4.0.0

### Patch Changes

- Updated dependencies
  - @object-ui/types@4.0.0
  - @object-ui/components@4.0.0
  - @object-ui/core@4.0.0
  - @object-ui/react@4.0.0

## 3.4.0

### Patch Changes

- Updated dependencies [a2d7023]
- Updated dependencies [f1ca238]
- Updated dependencies [de881ef]
  - @object-ui/components@3.4.0
  - @object-ui/types@3.4.0
  - @object-ui/core@3.4.0
  - @object-ui/react@3.4.0

## 3.3.2

### Patch Changes

- @object-ui/types@3.3.2
- @object-ui/core@3.3.2
- @object-ui/react@3.3.2
- @object-ui/components@3.3.2

## 3.3.1

### Patch Changes

- Updated dependencies [b429568]
  - @object-ui/components@3.3.1
  - @object-ui/types@3.3.1
  - @object-ui/core@3.3.1
  - @object-ui/react@3.3.1

## 3.3.0

### Patch Changes

- @object-ui/types@3.3.0
- @object-ui/core@3.3.0
- @object-ui/react@3.3.0
- @object-ui/components@3.3.0

## 3.2.0

### Patch Changes

- @object-ui/types@3.2.0
- @object-ui/core@3.2.0
- @object-ui/react@3.2.0
- @object-ui/components@3.2.0

## 3.1.5

### Patch Changes

- @object-ui/react@3.1.5
- @object-ui/components@3.1.5
- @object-ui/types@3.1.5
- @object-ui/core@3.1.5

## 3.1.4

### Patch Changes

- @object-ui/types@3.1.4
- @object-ui/core@3.1.4
- @object-ui/react@3.1.4
- @object-ui/components@3.1.4

## 3.1.3

### Patch Changes

- @object-ui/types@3.1.3
- @object-ui/core@3.1.3
- @object-ui/react@3.1.3
- @object-ui/components@3.1.3

## 3.1.2

### Patch Changes

- @object-ui/types@3.1.2
- @object-ui/core@3.1.2
- @object-ui/react@3.1.2
- @object-ui/components@3.1.2

## 3.1.1

### Patch Changes

- Updated dependencies
  - @object-ui/types@3.1.1
  - @object-ui/components@3.1.1
  - @object-ui/core@3.1.1
  - @object-ui/react@3.1.1

## 3.0.3

### Patch Changes

- @object-ui/types@3.0.3
- @object-ui/core@3.0.3
- @object-ui/react@3.0.3
- @object-ui/components@3.0.3

## 3.0.2

### Patch Changes

- @object-ui/types@3.0.2
- @object-ui/core@3.0.2
- @object-ui/react@3.0.2
- @object-ui/components@3.0.2

## 3.0.1

### Patch Changes

- Updated dependencies [adf2cc0]
  - @object-ui/react@3.0.1
  - @object-ui/components@3.0.1
  - @object-ui/types@3.0.1
  - @object-ui/core@3.0.1

## 3.0.0

### Minor Changes

- 87979c3: Upgrade to @objectstack v3.0.0 and console bundle optimization
  - Upgraded all @objectstack/\* packages from ^2.0.7 to ^3.0.0
  - Breaking change migrations: Hub → Cloud namespace, definePlugin removed, PaginatedResult.value → .records, PaginatedResult.count → .total, client.meta.getObject() → client.meta.getItem()
  - Console bundle optimization: split monolithic 3.7 MB chunk into 17 granular cacheable chunks (95% main entry reduction)
  - Added gzip + brotli pre-compression via vite-plugin-compression2
  - Lazy MSW loading for build:server (~150 KB gzip saved)
  - Added bundle analysis with rollup-plugin-visualizer

### Patch Changes

- Updated dependencies [87979c3]
  - @object-ui/types@3.0.0
  - @object-ui/core@3.0.0
  - @object-ui/react@3.0.0
  - @object-ui/components@3.0.0

## 2.0.0

### Major Changes

- b859617: Release v1.0.0 — unify all package versions to 1.0.0

### Patch Changes

- Updated dependencies [b859617]
  - @object-ui/types@2.0.0
  - @object-ui/core@2.0.0
  - @object-ui/react@2.0.0
  - @object-ui/components@2.0.0

## 0.3.1

### Patch Changes

- Maintenance release - Documentation and build improvements
- Updated dependencies
  - @object-ui/types@0.3.1
  - @object-ui/core@0.3.1
  - @object-ui/react@0.3.1
  - @object-ui/components@0.3.1
