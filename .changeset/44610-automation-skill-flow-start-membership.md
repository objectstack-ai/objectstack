---
'@objectstack/skills': patch
---

docs(skills): the automation skill says that who starts a flow by name is a member of an organization, and that an answer to a screen names its screen

Clause-②: no
Metadata-protocol: none

`objectstack-automation` gains two statements in `references/examples-flows.md`. An AI author reading the skill before this built a button, an action or an endpoint that starts a flow, and was not told that a signed-in person who belongs to no organization is refused there.

- **§ Failure routing & `runAs` — the rest, a new paragraph above `requiredPermissions`.** Who starts a flow by name is a member of an organization. Any other signed-in person but a platform administrator is answered `403 PERMISSION_DENIED`. A flow that starts on its own trigger is not judged by this. An endpoint declared `authRequired: false` serves such a person as a guest, for a `runAs: 'user'` flow only, and the guest's run has its data steps refused before a human decision.
- **§ Flow Node Types, the `screen` row.** Each answer to a paused screen names its screen with `screenNodeId`, the screen's `nodeId`. A late or repeated answer is then refused, and not taken by the next form.

The file keeps its size: the new text is paid for by cuts in the same file. What left it, and where it still stands:

- The `screen` and `schedule` rows of the Flow Types table. `SKILL.md` § Flows lists every type and says what a `schedule` flow is, and the `screen` row of its § Flow Node Types gives the `screen` node to screen flows. The table keeps the types it says more about.
- "`connectorConfig.input` is a value-slot map like `subflow` `input`", in the `connector_action` row. `references/integration-recipes.md` § Holds on every recipe says it in full, and item 1 of § Value slots in this file lists the `input.*` of `subflow`.
- "system context has no trigger user", in the paragraph on a `runAs: 'system'` sweep. The scheduled example in this file says on its `runAs: 'system'` line that a scheduled run has no trigger user.
- "A flow `function` does NOT read/write the database". Item 3 of `SKILL.md` § Valid-but-silently-wrong calls the function a pure compute step, whose returned value a later `update_record` persists.
- "Read the field's `options`", at the end of the `select` item. First check 2 of `SKILL.md` says to read the option `value`s.
- "The `config` itself: `SKILL.md` § Flows", under Trigger Configuration. It pointed back at the entry file, which says that a trigger is the start node's `config`.
- The pointer from § Assignment rules to the `queue` approver. `SKILL.md` § Assignment rules shows that approver, and its § Where to go names the approvals file.
- The two glosses of `outside-closure` and `ambiguous-in-closure` in the paragraph on a packaged rule's queue. The `subflow` row of this file explains both codes, and the paragraph still states the rule they refuse by.
- "(`{ source, target }`)" after "Nodes connect via `edges`". The example under that note shows its edges, and `SKILL.md` § Failure routing shows the shape.
- "The cadence lives HERE", in the comment of the scheduled example. `SKILL.md` § Flows places the cadence on the start node's `config.schedule`, and the commented line is that key.

The skill's eval set gains a case on the rule. Nothing an author can write changes.
