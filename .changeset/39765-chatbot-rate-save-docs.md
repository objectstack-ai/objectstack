---
'@object-ui/plugin-chatbot': patch
---

docs(plugin-chatbot): the README documents `rateAnswers`, `saveAnswers` and their route bases

Clause-②: no
Metadata-protocol: none

No behaviour change. The package README gains a section, "Rate and save an answer", for four `ChatbotEnhanced` props that shipped undocumented: `rateAnswers` and `answerFeedbackApiBase`, `saveAnswers` and `answerSaveApiBase`. It gives each prop's type and default, the server routes each control calls, when a control is not drawn, and what the chat does when the server refuses a draft action with `report_authoring_requires_manage_metadata`. The docs page `frontend/plugins/plugin-chatbot` carries the same section.
