---
'@objectstack/skills': patch
---

docs(skills): the automation skill teaches the `notify` step's `dedupKey`

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

A `notify` step takes an optional `dedupKey`, and the automation skill did not name it. An author or agent whose flow runs again on the same record (a record saved twice, a schedule that finds the same record every hour) could not learn the key from the skill, and would build an "already sent" field or object by hand. The `notify` section of `objectstack-automation/SKILL.md` now says:

- `dedupKey` is an optional text slot, and the step sends once per key.
- It is for a flow that runs again on the same record, in place of an "already sent" field.
- The key holds the record's id and what makes a notice new, such as a date or a status.
- A repeat skips the whole step, also when the recipients have changed.

The rest stays where it was: the key's description in `node_modules/@objectstack/spec/src/automation/io-node-config.zod.ts` and https://objectstack.ai/docs/automation/flows say where a key counts, how long it counts, how a skipped send reads on the run, and that a blank key is refused when the flow is saved.

`evals/flows-triggers-approvals.json` gains a case: an hourly schedule finds the same flagged products again, and the buyer is told once per restock.

`SKILL.md` is no larger than it was. The new lines are paid for by restatements cut from the same file, each of which keeps another home:

- The `connector_action` row said that `connectorConfig.input` is judged against the action's `inputSchema` only at dispatch. The `connector_action` row of `references/examples-flows.md` and "Holds on every recipe" in `references/integration-recipes.md` both say it, with what the judgement reads.
- The `notify` section called `sourceObject` and `sourceId` a pair. `references/examples-flows.md` § `notify` — the rest says that one without the other is dropped.
- Item 1 of "Valid-but-silently-wrong" said that the refusal of a `{…}` token names its CEL spelling. `references/examples-flows.md` § Value slots and the other silent traps — the rest lists the spellings the refusal gives.
- Item 3 there spelled the `fields` map of the `update_record` that persists a `script` node's `outputVariable`. `references/examples-flows.md` shows that node whole, under the same item.
- "Integrations are declared, not coded" listed the three `provider` values, the packaged spec and `auth.credentialRef`. `references/integration-recipes.md` shows each in its recipes.
- The link to `references/_index.md` repeated the directory in its text.

Nothing an author can write changes.
