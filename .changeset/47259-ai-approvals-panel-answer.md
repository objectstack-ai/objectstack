---
'@object-ui/plugin-chatbot': patch
---

fix(chatbot): the details panel of AI Approvals says what the server answered

Clause-②: no
Metadata-protocol: none

- When a decision is refused in the details panel of **AI Approvals**, the reason now stands in the panel, above the buttons. It used to be on the page behind the panel, where nobody could read it and a screen reader could not reach it. A rejection that is refused says so in the sheet that asks for the reason.
- An action that was approved, rejected or found expired offers no second decision, in the panel, the table or the phone card, also when the list could not be read again after it. The panel then shows how it was decided and that the list could not be read. The same holds for an approval whose action ran and failed.
- The answer about one action does not show in the panel of another.
