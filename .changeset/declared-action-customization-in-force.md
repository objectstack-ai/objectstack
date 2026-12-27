---
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
---

fix(objectql)!: a declared customization of an action is the one declaration in force, on its object and at every door that runs it

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: updated here — `content/docs/concepts/metadata-lifecycle.mdx` states the rule; no published skill does

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or export is removed or re-shaped, and no stored row is converted: every stored customization parses and saves as before. What narrows is who a customized action runs for, by the permission its own customization declares, and which flows an AI service account starts by name, by the confirmation a package's own action declares -->

**BREAKING** An action of the `<app>.custom` package that declares `overrides` replaces the base's action whole (ADR-0146 D2/D9): the action served on an object, in `GET /meta/action` and to every door that runs it (`POST /actions/...`, with or without the package in the path, and the MCP `list_actions` and `run_action` tools) is one declaration, the customization's. Its `requiredPermissions` are asked of every caller, its `params` are what a call is checked against, and its `label`, `visible`, `disabled`, `locations` and target are what the button on the object shows and does. Its `ai` block is what the AI tools answer by on the object: an action it does not expose is neither listed by `list_actions` nor run by `run_action`, and one it asks a confirmation for is confirmed first.

- It stands in the base action's place in the object's `actions`, in the same position. Deleting the customization serves the base's action again.
- A customization that asks for less than its base is refused at the save (ADR-0109 amendment A9, G-a). On an object, a `requiredPermissions` entry, an `ai.requiresConfirmation` or a withheld `ai.exposed` that a later version of the base declares is kept beside the customization's own.
- A confirmation that a package's action declares stays with the flow that action starts (ADR-0151 D3 rule 3): an AI service account does not start that flow by name while the package is enabled, whatever a customization of the action starts and whether or not it is served.
- A restart answers what the save answered, for a package installed on the server too.
- What a package ships is unchanged: `GET /packages/:id/export` and the code layer carry the base's action, on its object too.

**Who gets 403 now:** a caller who does not hold a permission the customization requires. Fix: grant the permission to whoever should run the action, or take it out of the customization's `requiredPermissions` if everybody should.

**Who gets 428 now:** an AI service account that starts by name a flow that an action of an enabled package starts and asks a confirmation for, whatever a customization of that action starts. Fix: let a person start the flow, or give the account a flow of your own to start.
