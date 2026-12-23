---
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
'@objectstack/spec': patch
---

fix(runtime)!: an AI service account runs a script or body action only where its author opted it into AI, at every door

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — `skills/objectstack-ai/SKILL.md` already teaches that an action reaches AI only when it declares `ai: { exposed: true, description }`; no published skill says an account may run one without it

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the action door's answer to one kind of caller, and `ai.exposed` keeps the meaning it has -->

**BREAKING** accept-set narrowing of the action door, for an AI service account only (a user of kind `agent`, acting with its own key and for no person). No switch restores the old behaviour.

- **What changes.** An action whose code runs on the server (`type: 'script'`, with a `target` handler or an inline `body`, or an action that names no `type`) runs for an AI service account only when it declares `ai: { exposed: true }`. The rule is now the same at REST `/api/v1/actions/...`, a host's `dispatchAction` under either posture, and MCP `run_action`, which asked it already. Without the opt-in the call is refused with `403 PERMISSION_DENIED` before a record is read, and nothing runs. The refusal names the action and the declaration to add.
- **Who is not affected.** People, a person's own API key, an agent acting for a person, and server code running as the system. For an account, a flow that runs as the user, an `api` action and an `operation: 'update'` action are judged as before: they run as the account.
- **How to open an action to an AI service account.** Declare it on the action, with a description of at least 40 characters, and publish the app:

  ```ts
  ai: {
    exposed: true,
    description: 'Recalculate the open balance of one customer account.',
  }
  ```

  The same declaration offers the action to MCP clients and the in-product assistant. An action a person must confirm (`ai.requiresConfirmation: true`) stays closed to an account.
- **Sub-flows.** The refusal an AI service account's run meets at a `subflow` or `map` step whose child runs as the system now gives the fixes that work at a step: declare the child `runAs: 'user'`, or put the elevated steps in the entry flow. The code and status are unchanged.
