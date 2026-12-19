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

- `AiAgentBackgroundRefusalReasonSchema` gains `account_bound_elsewhere` (409 `RESOURCE_CONFLICT`): the account already serves another agent, on a host that holds each account to one agent. It ranks after `account_retired` and before `free_plan`. Binding the account the agent already has is not refused. `error.details.boundAgent` (`{ name, label? }`) names the other agent only when this caller would be admitted by `GET` on that agent's own background route, judged in the scope that agent lives in; otherwise it is absent and the host names that agent nowhere in the answer, `message` included.
- `AiAgentBackgroundSchema` (the `GET` answer and the answer to a `PUT`) gains optional `writeBackAccess` (`AiAgentBackgroundWriteBackAccessSchema`): `ok`, `cannot_read_object` or `cannot_edit_field`, the host's check of the bound account's own object and field grants against the object and field of the published definition's `writeBack`, given whether or not a trigger is published. It never covers record-level access: under `ok`, a record the account's sharing or row rules hide is still skipped as `record_not_readable`. Absent when the host made no check. The set is closed, so a value added later is a change clients see.

**Console (`@object-ui/app-shell`, `@object-ui/i18n`).** The bind dialog says why the account was refused, naming the other agent when the host does (en and zh-CN). Under the bound account, the Background tab warns when the host reports that the account cannot read the write-back object or cannot edit its field, beside the existing "Assign permissions" link; a viewer who cannot change the binding reads that an organization administrator must assign them. Nothing is drawn for `ok`, for no reading, or when the page does not know both write-back names. The console drops a `writeBackAccess` value it does not know instead of refusing the answer. While the Background tab is shown, it reads the state again when the person comes back to the page (window focus or the page becoming visible); a re-read that fails keeps the state shown, and a re-read that started before the latest change was saved is dropped.
