---
'@object-ui/app-shell': patch
---

fix(console): the first page a person opens is recorded in Recent when the app's objects load after it

Clause-②: no
Metadata-protocol: none

An object page opened as the first page of a session, such as a person's landing list in Setup, now appears in the sidebar's Recent group.

Before, the Console recorded a visit only when the route changed. On a first page the app's object list often arrives a moment after the route, so that visit found no object to record and was never recorded: Recent stayed empty until the person opened a second page. The visit is now recorded once the route's object becomes known, and only once. No prop or metadata changed. Nothing to migrate.
