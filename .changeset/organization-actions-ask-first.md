---
'@objectstack/platform-objects': patch
---

fix(platform-objects)!: an agent asks the person to confirm before it invites someone or edits an organization

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; three shipped actions declare a flag that already exists, with the meaning it has -->

**BREAKING** for AI callers of three platform actions. `invite_user` (on `sys_user`, `sys_member`, `sys_invitation` and `sys_organization`), `update_organization` and `rename_organization` now declare `ai.requiresConfirmation: true`, as `leave_organization` already does.

- **An agent acting for a person.** The person confirms the call before it runs: in the client where the client can ask, otherwise in the app, where the call waits (`status: "pending_confirmation"`). A server with no pending-confirmation service refuses it `428 ACTION_CONFIRMATION_REQUIRED` when the client cannot ask, and nothing runs.
- **An AI service account.** It cannot confirm for itself, so these three actions refuse it at every door, REST `/actions` included. A person runs them.
- **Who is not affected.** People using the buttons in the Console, and a person's own calls to REST `/actions` or to the organization endpoints. The roles that may invite or edit are the same.
- **What to do.** Nothing where a person can be asked: in their client, or in the app on a server that registers a pending-confirmation service. Otherwise:
  - The open edition registers no such service. An agent on its HTTP MCP endpoint can no longer run these three actions, so a person runs them in the app.
  - A host that calls `dispatchAction` with `posture: 'ai'` gets `428` until it asks its person and retries with `confirm: true`.
  - Where an AI service account sends invitations or edits an organization, have a person do it.
