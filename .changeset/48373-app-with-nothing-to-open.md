---
'@objectstack/rest': patch
'@objectstack/plugin-hono-server': patch
'@objectstack/metadata-core': patch
---

fix(apps): an app in which a person can open nothing is no longer offered to them

Clause-②: yes
Metadata-protocol: none

- **Who sees what.** `GET /api/v1/me/apps`, and with it the app menu, the workbench and the app a sign-in lands on, leaves out an app whose menu holds nothing the person can open: an object they may not read, a dashboard or report they are refused all the data of, no menu at all. Before, such an app was listed for everybody, and opening it said "No access yet".
- **Administrators** keep every app. Whoever holds `setup.access` or `studio.access` is offered an app whatever its menu leaves them, so a newly installed app is there to be granted.
- **Hidden, not closed.** A link to the app still opens it, and `GET /api/v1/meta/app` is unchanged.
- **After the upgrade**, an app whose only entry is an object is no longer listed for a member who may not read that object. To keep an app in front of everyone, give its menu one entry everyone can open, such as a page or a link.
- **No new key.** To keep an app from the people who have no use for it, grant its objects to those who do. A person who was just granted one sees the app after they refresh the page.
