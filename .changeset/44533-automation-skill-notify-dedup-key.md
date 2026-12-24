---
'@objectstack/skills': patch
---

docs(skills): the automation skill teaches the `notify` step's `dedupKey`

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

A `notify` step takes an optional `dedupKey`, and the automation skill did not name it. An author or agent whose flow runs again on the same record (a record saved twice, a schedule that finds the same record every hour) could not learn the key from the skill, and would build an "already sent" field or object by hand. The `notify` section of `objectstack-automation/SKILL.md` now says:

- `dedupKey` is an optional text slot, and the step sends once per key.
- A key counts within the organization, the flow and the step: the same text in another step, flow or organization sends its own.
- A key counts while the notification that used it is kept, which is 90 days by default. After that the same key sends again.
- Until then, a flow that runs again on the same record needs no "already sent" field.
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
- "Assignment rules" linked to `references/examples-flows.md` for the rest. The first entry of "Where to go" sends the reader to that file for the rest of each section, and the section there has the same name.

Cut where the other home is a reference file of the skill:

- First check 3 said that each type's Zod source is in `node_modules/@objectstack/spec/src/`. `references/_index.md`, which the check links, says where the sources are and gives the path of each.
- The `connector_action` row said that `connectorConfig.input` is judged against the action's `inputSchema` only at dispatch. The `connector_action` row of `references/examples-flows.md` and "Holds on every recipe" in `references/integration-recipes.md` both say it, with what the judgement reads.
- The `notify` section called `sourceObject` and `sourceId` a pair. `references/examples-flows.md` § `notify` — the rest says that one without the other is dropped.
- "Integrations are declared, not coded" named the packaged spec and `auth.credentialRef`. `references/integration-recipes.md` shows each in its recipes. The three `provider` values stay in the section.

Nothing an author can write changes.
