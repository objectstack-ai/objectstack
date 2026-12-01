---
'@objectstack/skills': patch
---

docs(skills): the objectstack-automation entry carries a save notice's translation key and names the gate that judges a grant made from a flow

Clause-②: no
Metadata-protocol: none

Two facts the entry file pointed at and did not carry. Text only: no schema, rule or runtime behaviour changes here.

`skills/objectstack-automation/SKILL.md`:

- The `save_notice` row of the node table says where its message is translated: under `flows.{flow}.notices.{node_id}.message`, read in the locale of the person who saved. Before, the key stood only in objectstack-data `rules/lifecycle.md` § Save Notice, so a builder who loaded the automation skill alone shipped the notice in one language.
- The identity-elevation bullet of § Failure routing & `runAs` says who decides a grant made from a `runAs: 'user'` flow: the delegated-administration gate judges it as the user whose write fired the flow (past an approval, the decider) and records that user as the grant's `granted_by`, or refuses it. A grant refused there is the rule at work, not a defect. The bullet now limits that route to a position or a permission set, the two the gate governs. It used to read as the route for all four identity objects; an invitation or a membership changes through the organization endpoints, as `references/examples-flows.md` says.

The file does not grow (10703 bytes to 10702). The new text is paid for inside the file by three restatements: the routing table's "Routing a new record to a queue or a person" row (§ Assignment rules now stands in the entry under those words, and the table's first row sends the rest of each section to `references/examples-flows.md`), the pointer under `### Flow Node Types` (the same first row names control-flow nodes and that file), and the `notify` section's "TypeScript: the same literal" aside (§ Flows says a JSON block is the `defineFlow` literal). The `save_notice` row also says "this save" where it said "this create/update" beside "record create/update trigger".

Two links left the entry with those lines: `references/examples-flows.md#assignment-rules` and `#flow-node-types`. Both headings are still in that file, which the routing table links whole.
