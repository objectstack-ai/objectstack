---
'@objectstack/skills': patch
---

docs(skills): the menu rules say what a "My" list is and where the platform's tasks are

Clause-②: no
Metadata-protocol: none

Text only. Nothing an author can write changes, and no check is added.

- `objectstack-ui` `rules/navigation.md`: a "My" and an "All" list of one object are two views of its one menu entry, not two entries. The platform's approvals, notifications and `sys_task` tasks need no entry in an app, because Home and the workbench menu have them; an app whose own object is a task still gives it an entry. The bullet used to say Home has all three.
- To keep the file within its size limit, sentences under "Who sees or opens an app" and "Record Presentation" are shortened. None of their rules changes.
- `objectui` `guides/app-composition.md` says on the `viewName` row that an object which already has an entry gets no second one for a view, and names `objectstack-ui` as the owner of the rule. The "Related" list no longer repeats the path of `resolveHref`, which the guide's opening gives.
- `objectui` eval cases 1 and 2 of `app-composition.json` ("Tasks by Status", "My Open Tickets") now expect a view on the object's one entry, where they expected a second entry with `viewName`.
- The approvals guide (`content/docs/automation/approvals.mdx`) no longer tells every app to add an approvals entry: Home lists the requests waiting for a person, and the entry is for an app whose people ask for it. Its note names the Workbench app as the one that mounts the inbox; it said the Account app.
