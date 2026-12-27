---
'@objectstack/spec': minor
'@object-ui/app-shell': minor
'@object-ui/fields': minor
'@object-ui/i18n': minor
---

feat(studio): run an agent over existing records from its page

Clause-②: yes
Metadata-protocol: added
Skills-docs: updated here — skills/objectstack-ai/references/agents.md

- The Background tab of a customer agent's page ends with "Run on existing records". An administrator picks up to 500 records in the record picker, confirms from the host's preview (records, records the account cannot read, fields written, values replaced, time, and the credits a past run used on average when the host has measured them), follows the progress with the reason for each failed or skipped record, and can stop. A deployment that serves no batch routes, and a caller the host refuses, see no section.
- `AiAgentRunTriggerSchema` has the word `batch`, and so has the `trigger` filter of the runs query. The Runs tab names such a run "Existing records", filters on it, and gives its skip reasons without naming a save. The word is for hosted producers: a console older than this one does not know it, so a host sends it once its pinned spec has it.
- `AiAgentRunSkipReasonSchema` has the word `not_configured`, for a run skipped because the deployment does not serve the agent's background runs. `AiAgentBackgroundNotRunningReasonSchema` and a batch's `endReason` and `problems[].reason` already use it for that cause. The Runs tab says it in words. `AiAgentBatchProblemReasonSchema` accepts the same words as before.
- `@object-ui/fields` exports `deriveFilterColumns`, the record picker's filter columns for a list of typed columns. The lookup field uses it too.
