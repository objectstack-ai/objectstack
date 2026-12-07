---
'@object-ui/plugin-chatbot': patch
'@object-ui/i18n': patch
---

fix(plugin-chatbot): a chart in the chat fits its column; a turn says its answer is being written; a one-question card offers no Send beside its options

Clause-②: no
Metadata-protocol: none

- A chart in an assistant answer is now as wide as the message column, at most 520px. It was sized from the viewport (`min(520px, 80vw)`), so in the docked chat it ran past the column and its last bars were clipped. A bubble that carries a chart takes its column's full width (`MESSAGE_CONTENT_WITH_CHART_CLASS`), as a bubble with a diagram already did, so the chart keeps a definite width.
- While a turn is still streaming, every tool it called has finished and no answer text has arrived, the message shows "Writing the answer…" under its finished step line instead of nothing. New key `chatbot.phase.writing`, in every shipped locale.
- A clarifying card with one question answers on the pick, so it no longer draws a Send button beside the options; Send appears once the "type something else" row holds text. "Pick, then Send" used to send the answer, close the card and land the second click on the composer's Stop. To retry a pick after a failed send, pick the option again. Cards with several questions keep Next and Send.
