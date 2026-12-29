---
'@object-ui/plugin-chatbot': patch
'@object-ui/console': patch
---

fix(ui): the AI approval card's badge says what became of the action, and its title is the action's own name

Clause-②: no
Metadata-protocol: none

After a person approved or rejected an action that the AI proposed, the badge on the card in the chat still read "Awaiting approval", also when the run had failed. The badge now follows the decision, as the line under it does: working, executed, waiting for another person's approval, rejected, expired, or error. A card in a conversation that is opened again reads the same way. The line for a rejection no longer starts with a green "OK".

The card's title was the technical name of the tool in English ("Action sys organization rename organization"). It is now the action's label in the reader's language and the object the action is on ("Rename Organization · Organization"), so two waiting actions of the same name on different objects can be told apart. The chat's steps show the action's label, with the object where two steps have the same one. The AI Approvals list shows the action's label in place of its machine name. Where the app gives an action no label, both show what they showed before.
