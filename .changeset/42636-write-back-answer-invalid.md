---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(spec): a run whose final answer does not fit the agent's write-back fields names why, `write_back_answer_invalid`

Clause-②: yes (widening)
Metadata-protocol: none

`AiAgentRunFailureReasonSchema` gains `write_back_answer_invalid`: the model's final answer was not one JSON object or did not fit the agent's `writeBack` target (its keys, a value's type, a number's bounds, a select's options or the `allowedValues` it lists), so nothing was written and the run's `writeBack` is `none`. Which value failed, and why, stays in `error.message`. A hosted multi-field run records it with the code `WRITE_BACK_ANSWER_INVALID`.

The agent's runs panel in Studio says the word in English and Chinese. A reader on an older bundle drops the unknown word on read and shows `error.message`, as it already does for any newer word. A reader that switches over the failure words exhaustively must handle the new one.
