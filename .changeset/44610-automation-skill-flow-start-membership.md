---
'@objectstack/skills': patch
---

docs(skills): the automation skill says that who starts a flow by name is a member of an organization, and that an answer to a screen names its screen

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
