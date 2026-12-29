---
'@object-ui/app-shell': patch
'@object-ui/core': patch
'@object-ui/data-objectstack': patch
'@object-ui/i18n': patch
'@object-ui/plugin-report': patch
'@object-ui/types': patch
---

fix(core,plugin-report): a crashed action and a refused report say what to do, in the reader's language

Clause-②: yes (widening) — `ActionResult` and `ActionResponseOutcome` gain the optional `errorKey`, `AnalyticsForbiddenError` gains the optional `userMessage`
Metadata-protocol: none

- When an action crashed on the server and the answer held only the fixed phrase `Internal server error`, the console showed that phrase, in English in every language. It now says that the action did not finish, to try again, and to contact the administrator if it keeps happening. A sentence the server did write (an action that ran out of time, a refusal) is shown as before.
- A report with a measure or a grouping the reader may not see said only that they have no permission to view the report's data. It now shows the server's own sentence, which names the cause and what to do. A refusal with no such sentence reads as before.
- For hosts of `@object-ui/core`: such a failure carries the sentence's locale-pack key in `ActionResult.errorKey`, beside the English `error`. `AnalyticsForbiddenError` of `@object-ui/data-objectstack` carries the server's `userMessage`.
