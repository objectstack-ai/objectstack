---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): the Assignment Rules page and the rule form say which records a rule routes; a queue is titled by its display name, and the queue page takes the Setup menu's name

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator setting up assignment rules and queues in Setup.

- **The Assignment Rules page sentence and the rule form's Object help now state the scope, in every shipped locale.** A rule routes only a new record created without an owner, for example from a public form or an integration. A record a signed-in user creates is owned by that user and stays with them, so a rule tried by creating a record yourself does nothing. The routing itself is unchanged.
- **A queue is named by its display name.** `sys_queue`'s title field (`nameField`, and its alias `displayNameField`) is now `label`, so the save message reads `Queue "After sales" created` and the queue's record page is headed by its display name, with the API name (`after_sales`) in the highlights strip under it. The API name is still what records, assignment rules, approvals, sharing rules and queue members store and match on.
- **The queue page reads as the Setup menu entry that opens it.** In the ten translated locales the menu says 工作队列 (and each locale's counterpart: 作業キュー, Colas de trabajo, Arbeitswarteschlangen, …), while the page heading, the New button and the save message said 队列. `sys_queue`'s label and plural label, and the queue record page's label, now use the menu's word. English is unchanged (both say Queues). Queue Members and the Queue fields keep 队列.
