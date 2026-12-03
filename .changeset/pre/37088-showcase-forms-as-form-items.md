---
'@objectstack/example-showcase': patch
---

examples(showcase): every named form is a `form` item, and each layout form has an action

Clause-②: no
Metadata-protocol: none

The task's default form and its four layout forms (`showcase_task.form`, `.tabbed`, `.wizard`, `.split`, `.quick`) and the public contact form (`showcase_inquiry.contact`, `/forms/contact-us`) move out of their view containers into `src/ui/forms/task.form.ts` and `src/ui/forms/inquiry.form.ts`, `defineForm` items listed in the stack's `forms:` beside the feedback form. Names, sections, links and translations stay as they were; the contact form's thank-you translation moves from `objects.showcase_inquiry._views.contact.submitBehavior` to `forms['showcase_inquiry.contact'].submitBehavior`. The task and inquiry view containers now declare lists only.

Each layout form gets one form action as its door: **New Task (Tabbed)** and **New Task (Wizard)** on the task list toolbar, and **Edit in Tabs** (`split`) and **Quick Edit** on a task row. Before, those four forms were reachable only by typing their `/forms/NAME` address.
