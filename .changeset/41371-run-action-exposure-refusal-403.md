---
'@objectstack/runtime': patch
'@objectstack/mcp': patch
---

fix(runtime,mcp): `run_action` refuses an action its author did not expose to AI with `403 PERMISSION_DENIED`

Clause-②: no
Metadata-protocol: none

Who sees it: an MCP client, an agent, or a host door that runs an action under the `ai` posture and names an action its author did not expose to AI: an action without `ai.exposed: true`, or an action on a `sys_*` object without its own `ai.exposed: true`.

- **Before:** the runtime's `ai`-posture action door answered both refusals `400 VALIDATION_ERROR`, a code nobody chose (it was filled in from the status), and MCP `run_action` called with an `objectName` on a system object answered the bare sentence with no code or status. `resume_run` already answered the same condition `403 PERMISSION_DENIED`.
- **Now:** every one of these doors answers `403 PERMISSION_DENIED` in the ADR-0112 envelope (`{ "error": { "code", "message", "status" } }`), so an agent reads an authorization verdict and stops, rather than retrying with different arguments. The sentences are unchanged.

Unchanged: the REST `/actions` door, which never reads these two gates; the `400` refusal of an action type that cannot run headlessly (`url`, `modal`, `form`, an off-origin `api` action), which is a different refusal; and which actions are refused.

A client that read the MCP `run_action` system-object refusal as the bare sentence now reads it as JSON; the sentence is its `error.message`.
