---
'@object-ui/plugin-chatbot': patch
'@object-ui/console': patch
---

fix(ui): after an AI action is approved, the card and the AI Approvals inbox say what the action did

Clause-②: no
Metadata-protocol: none

After a person approved an action that the AI proposed, the card in the chat said "Approved — action executed." whatever the action had done, and the AI Approvals inbox said "Executed". Both now say the action's own success message with its values filled in, for example "The organization is now called East Branch.". The card says it after the press and in a conversation that is opened again; the inbox says it after the press and in the details of an executed action, above the raw result. The details panel closes when its action has left the open tab; it used to stay open, empty, over that message.

It needs a server whose AI service sends that sentence (`successMessage` in the action's result). With an older server, for an action that declares no success message, and for approvals decided earlier, the words stay as they were. The sentence stays in the language of the person who approved.
