---
'@objectstack/spec': minor
---

feat(spec): a tool record names the action or flow it runs in `binding`, and a record without one is refused at parse

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered tool-record-binding-required -->

`ToolSchema` gains `binding`, the executable a tool record stands for (ADR-0109 amendment A4, A8): `{ type: 'action', objectName?, name, input? }` for an action of the record's own package (`objectName` with `name` for an object-bound action, `name` alone for a top-level one, never inferred from a unique name), or `{ type: 'flow', name, input? }`. `input` maps an input of the target to a scalar constant (a string, number, boolean or null), `{ param: 'NAME' }` naming one of the record's own `parameters`, or `{ context: 'current_user' }`. Nothing resolves a binding yet: no tool record runs in this release, and the tool-record door that will run one ships later.

**BREAKING** accept-set narrowing for anyone who authors tool records (`stack.tools`, `*.tool.ts`, a `defineTool` call, a `tool` item saved in an environment). No switch restores the old behaviour.

- **Now refused at parse:** a tool record with no `binding`, at `binding`, with both forms in the message; a record named like a platform tool, an MCP door tool, or the `action_` family of materialised action tools, at `name`; a record-level `objectName` that the `action` binding does not carry (an `objectName` beside a binding without one binds a top-level action), at `objectName`; a `binding.input` value that is an object or an array, and a `{ param }` that names a parameter `parameters.properties` does not declare; a `binding.type` other than `action` or `flow`; and, in a stack (`defineStack`, `os validate`, `os build`), a tool record that carries `_provenance: 'platform'`, at that key, in the artifact door's words: only the metadata service's platform registration writes it.
- **Not refused:** a record the metadata service's platform registration stamps `_provenance: 'platform'`; such a record carries no binding and keeps its platform name. No code stamps the boot mirror of the platform's tools today: cloud's AI Studio registers it without the platform origin (objectstack-ai/cloud#5610).
- **Affected platform code:** cloud's AI Studio builds seven platform tool definitions through `defineTool` (`service-ai-studio` `src/tools/`: describe-object, list-objects, open-record, record-history, record-write (two), ask-which), with no binding and mostly under reserved names, so each throws on import against this release. Their fix is objectstack-ai/cloud#5610: build the platform's definitions as plain objects rather than through `defineTool` (the authoring constructor, which applies every rule), register the mirror with `{ origin: 'platform' }`, and re-register or migrate the unstamped mirror rows already stored. Cloud takes this release only after that card.
- **Still refused, with a reason:** `effect` and `requiresConfirmation` are not part of the tool record yet: a policy key joins with the code that enforces it (ADR-0049).
- **Studio:** the tool form shows `binding`, and the tool type no longer has a create seed: a seed that parses would carry a placeholder binding the create flow saves. This is a change from the released line, where Studio created a tool from the seed: Studio's create form cannot complete a tool yet. Until the form builds `binding` and `parameters` from the author's input (#40519), create a tool by a `/meta` or MCP save, or ship it in a package.

Fix: add `binding` naming the action or flow the record stands for, or delete the record — a record without a binding never ran. `{ name: 'summarise_case', …, objectName: 'support_case' }` → `{ name: 'summarise_case', …, objectName: 'support_case', binding: { type: 'action', objectName: 'support_case', name: 'summarise_case' } }`. Rename a record whose name a platform tool holds. Remove `_provenance` from a tool record in a stack.
