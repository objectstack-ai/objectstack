---
'@objectstack/skills': patch
---

docs(skills): the objectstack-automation entry carries a save notice's translation key and names the gate that judges a grant made from a flow

Clause-②: no
Metadata-protocol: none

Two facts the entry file pointed at and did not carry. Text only: no schema, rule or runtime behaviour changes here.

`skills/objectstack-automation/SKILL.md`:

- The `save_notice` row of the node table says where its message is translated: under `flows.{flow}.notices.{node_id}.message`, read in the locale of the person who saved. Before, the key stood only in objectstack-data `rules/lifecycle.md` § Save Notice, so a builder who loaded the automation skill alone shipped the notice in one language.
- The identity-elevation bullet of § Failure routing & `runAs` says who decides a grant made from a `runAs: 'user'` flow: the delegated-administration gate judges it as the user the run acts for (past an approval, the decider) and records that user as the grant's `granted_by`, or refuses it. A grant refused there is the rule at work, not a defect. The bullet now limits that route to a position or a permission set, the two the gate judges for a delegate and stamps with `granted_by`. It used to read as the route for all four identity objects; an invitation or a membership changes through the organization endpoints, as `references/examples-flows.md` says.

The file grows by 107 bytes (10703 to 10810). Part of the new text is paid for inside the file by cutting what the entry said twice: the pointer under `### Flow Node Types` (the routing table's first row names control-flow nodes and the same file), the `notify` section's "TypeScript: the same literal" aside (§ Flows says a JSON block is the `defineFlow` literal), and "create/update" beside "record create/update trigger" in the `save_notice` row, which now says "this save". The routing table is unchanged; its "Routing a new record to a queue or a person" row is still the route to § Assignment rules of `references/examples-flows.md`.

One link left the entry with the cut pointer: `references/examples-flows.md#flow-node-types`. The heading is still in that file, which the routing table links whole.
