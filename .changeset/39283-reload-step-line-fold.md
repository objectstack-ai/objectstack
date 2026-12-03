---
'@object-ui/app-shell': patch
---

fix(app-shell): a reopened AI chat answer draws one step line, not one per stored step

Clause-②: no
Metadata-protocol: none

The conversation store keeps each step of an answer as its own assistant row, stamped with the turn's `turnId`. Reopening a conversation used to turn every row into its own message, so an answer that took fifteen tool rounds drew fifteen 「1 步」 lines where the live answer drew one folded line. When the conversation routes return each message's `turnId` (`AiConversationMessageSchema.turnId`), a reloaded conversation now folds consecutive assistant rows of one turn into one answer, the shape the live stream gives: the tool steps in call order, then the body. Its step line, its answer and its 「计算方式」 each render once, and the line shows no elapsed time, because none is stored.

A resumed turn (「继续查」) still shows its continuation as a second answer under the first. Messages returned with no `turnId` are drawn as before, one message per row.
