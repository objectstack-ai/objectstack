---
'@object-ui/plugin-chatbot': patch
'@object-ui/i18n': patch
---

fix(plugin-chatbot): a flow action run that paused on a form draws a waiting step, not 「已完成」

Clause-②: yes (widening)
Metadata-protocol: none

In the console chat, a tool step whose answer is a flow action run paused on a screen (`status: 'paused'` with a `screen`) now reads as waiting on a form (zh 「待填写表单」, en "Waiting on a form") with the clock icon, both in the step list and on the debug tool card's badge. Before, every tool step that returned drew 「已完成」, so a user took an action that was still waiting for its form as done. A run that completed still reads 「已完成」, and a run paused on a node with no screen (a timer wait) is unchanged. The run is read in the two shapes the platform's action doors serve it: bare, as the host action door answers a flow action, and under `result` in the MCP `run_action` / `resume_run` envelope. The paused step does not hold the turn open: the model's answer after it is drawn as before.

`@object-ui/i18n`: a new `chatbot.toolState.awaitingForm` label in every built-in locale.
