---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a tool record's binding is judged against its target

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered tool-record-binding-target-checked -->

**BREAKING** accept-set narrowing: `os validate`, `os lint` and `os build` refuse a stack whose tool record binds a target it cannot run. `ToolSchema` is unchanged; the stack still parses. No switch restores the old behaviour.

- **Refused at error.** A binding naming an action or flow the record's package does not declare (`ai-tool-binding-target-unknown`; a binding with no `objectName` names a top-level action only, and the fix names the `objectName` when only an object-bound action bears the name). A target another package of the artifact declares (`ai-tool-binding-target-out-of-reach`): a record binds its own package's targets, a record in an app's pair (`APP.custom`) also its base app's, and a declared dependency or a platform package widens nothing (a record a platform package holds binds none of its own package's targets either). An action the server cannot run headlessly, such as a `url`, `modal` or `form` action or an `api` action on another origin (`ai-tool-binding-not-headless`). An input the bound action requires with no source in the record: no `binding.input` entry and no parameter of that name (`ai-tool-binding-input-unsourced`).
- **Warned.** A record that fixes an input (a constant or `{ context: 'current_user' }`) of an action that also declares `ai.exposed` (`ai-tool-binding-mcp-unnarrowed`): the MCP action tools still run the action itself, un-narrowed.
- **Pair base not in the artifact.** For a pair whose base app the artifact does not carry, a target missing from the pair is a warning: the base app's targets cannot be read.
- **Not yet at publish.** A tool record saved in an environment is not judged by the publish verdict in this release.
- **Who it reaches.** Only stacks that author tool records (`stack.tools`, `*.tool.ts`).

Fix: bind an action or flow of the record's own package (`{ type: 'action', objectName: 'OBJECT', name: 'ACTION' }`, or `{ type: 'flow', name: 'FLOW' }`), bind an action the server runs or the flow behind a UI action, and map each required input of the action in `binding.input` or declare a parameter of the same name. `os explain RULE` prints each rule in full; `os migrate meta --from 18` lists the entry `tool-record-binding-target-checked`.
