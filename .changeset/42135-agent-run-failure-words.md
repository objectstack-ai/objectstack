---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(spec): a failed agent run names why in a closed word, and the runs panel says it in the reader's language

Clause-②: yes (widening)
Metadata-protocol: none

`AiAgentRunSchema.error` gains an optional `reason`, a word from the new closed set `AiAgentRunFailureReasonSchema` (type `AiAgentRunFailureReason`), exported the way the skip words are. There is one word per failure sentence the hosted producer writes today: `limit_exceeded`, `rounds_exhausted`, `tool_repeat`, `no_progress`, `output_truncated`, `guardrail_refused`, `credit_exhausted`, `stopped`, `empty_reply`, `not_answered`, `skill_unresolved`, `allowance_uncounted`, `model_failed`, `record_changed`, `record_gone`, `field_read_only`, `no_edit_permission`, `account_no_edit_permission`, `validation_refused`, `write_refused`, `account_lost`, `account_unreadable`, `turned_off`, `gate_unreadable`, `run_unrecorded`, `interrupted_twice` and `not_resumed`. `error.code` cannot be that key, because one code covers several sentences and a write-back refusal passes the engine's own code through. `error.message` stays the English sentence.

The agent's runs panel in Studio shows a failed run's word as a sentence in English or Chinese, as it already does for skip words. A run with no word, or with a word this bundle does not know, shows `error.message` as before. The runs list and the run route drop an unknown word on read, the way they already drop an unknown skip word, so a word from a newer host does not hide the page.

A reader that switches over the failure words exhaustively must handle all of them. A producer that stamps no `reason` is unaffected. A reader that parses runs with an older copy of the schema refuses nothing: the field is new and optional, and an older schema strips it.
