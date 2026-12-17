---
'@objectstack/spec': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
---

feat(ai): binding an AI service account that already serves another agent is refused with a named reason, and the Background tab warns when the bound account cannot do the write-back

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #41616 — skills/objectstack-ai/references/agents.md

**Contract (`@objectstack/spec/api`, `ai-agent-background.zod.ts`).** Two optional widenings of the background routes; a host that answers neither still parses.

- `AiAgentBackgroundRefusalReasonSchema` gains `account_bound_elsewhere` (409 `RESOURCE_CONFLICT`): the account already serves another agent, on a host that holds each account to one agent. It ranks after `account_retired` and before `free_plan`. Binding the account the agent already has is not refused. `error.details.boundAgent` (`{ name, label? }`) names the other agent when the caller may read it, and is absent otherwise.
- `AiAgentBackgroundSchema` (the `GET` answer and the answer to a `PUT`) gains optional `writeBackAccess` (`AiAgentBackgroundWriteBackAccessSchema`): `ok`, `cannot_read_object` or `cannot_edit_field`, the host's check of the bound account's own grants against the published write-back object and field. Absent when the host made no check.

**Console (`@object-ui/app-shell`, `@object-ui/i18n`).** The bind dialog says why the account was refused, naming the other agent when the host does (en and zh-CN). Under the bound account, the Background tab warns when the host reports that the account cannot read the write-back object or cannot edit its field, beside the existing "Assign permissions" link. Nothing is drawn for `ok` or for a host that sends no reading.
