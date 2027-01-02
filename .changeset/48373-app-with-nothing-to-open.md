---
'@objectstack/rest': patch
'@objectstack/plugin-hono-server': patch
'@objectstack/metadata-core': patch
---

fix(apps)!: an app in which a person can open nothing is no longer offered to them

Clause-②: yes (narrowing)
Metadata-protocol: none

**BREAKING** for a person, or a client, that relied on `GET /api/v1/me/apps` to list every app the person may enter: a served-answer narrowing, shipped as `patch`. The list, and with it the app menu, the workbench and the app a sign-in lands on, leaves out an app whose menu holds nothing the person can open: an object they may not read, a dashboard or report they are refused all the data of, no menu at all. No request is refused, and `GET /api/v1/meta/app` is unchanged.

- FROM: an app whose only entry is an object was listed for a member who may not read that object, and opening it said "No access yet".
- TO: it is not listed for them. To keep an app in front of everyone, give its menu one entry everyone can open, such as a page or a link. To keep it in front of the people who use it, grant them its objects; they see the app after they refresh the page.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is which apps one answer lists, and whether an app should be in front of everyone is its author's choice, which no rewrite of the metadata can read -->

- **Administrators** keep every app. Whoever holds `setup.access` or `studio.access` is offered an app whatever its menu leaves them, so a newly installed app is there to be granted.
- **Hidden, not closed.** A link to the app still opens it.
- **Without `@objectstack/rest`** the list stays as it was: a host that mounts `@objectstack/plugin-hono-server` alone has nothing that reads the menus.
