---
'@object-ui/plugin-gantt': patch
---

fix(plugin-gantt): a reschedule is confirmed only after the drag that asked for it is answered

Clause-②: no
Metadata-protocol: none

- After a bar is dropped, "Auto-reschedule" in the schedule conflict dialog is disabled, with a spinner beside it, until the drag is saved or refused. Confirmed earlier, the push could replace dates a colleague had just set on the same bar.
- A drag that the host's `onBeforeTaskUpdate` stops, or whose write fails, closes the dialog: the bar did not move, so it pushes nothing.
- While `onBeforeTaskUpdate` is still waiting, a confirmed push is no longer refused with "modified by someone else" when nobody else changed the task.
