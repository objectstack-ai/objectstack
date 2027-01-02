---
'@objectstack/skills': patch
---

docs(skills): the menu rules say what a "My" list is and where the platform's tasks are

Clause-②: no
Metadata-protocol: none

Text only. Nothing an author can write changes, and no check is added.

- `objectstack-ui` `rules/navigation.md`: a "My" and an "All" list of one object are two views of its one menu entry, not two entries. The platform's approvals, notifications and tasks (`sys_task`) need no entry in an app, because Home and the workbench menu have them; an app whose own object is a task still gives it an entry. The bullet used to say Home has all three.
- To keep the file within its size limit, sentences under "Who sees or opens an app" and "Record Presentation" are shortened. None of their rules changes.
- `objectui` eval case 2 of `app-composition.json` ("My Open Tickets") now expects a list view on the ticket object's one entry, where it expected a second entry with `viewName`.
- The approvals guide (`content/docs/automation/approvals.mdx`) no longer tells every app to add an approvals entry: Home has Approvals, and the entry is for an app whose people ask for it.
