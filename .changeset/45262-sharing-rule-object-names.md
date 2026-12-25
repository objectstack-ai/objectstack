---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): the sharing rule form lists objects by their translated names

Clause-②: no
Metadata-protocol: none

Setup's sharing rule form offered every object by its declared label, so an administrator using Simplified Chinese chose between "Lead" and "Task" while the rest of the interface said 线索 and 任务.

`GET /api/v1/sharing/shareable-objects` now answers each object's label in the request's language: the `Accept-Language` top tag, else the deployment's default locale, translated the way `GET /api/v1/meta/object` translates it. The list is ordered by the label it shows, in that language, and the answer carries `Vary: Accept-Language`.

- **An object with no translation, or a deployment with no i18n service**: the declared label, as before.
- **A renamed object**: its new name, not the translation of the old one.
- **English callers**: the same list in the same order, unless the deployment's English translation words a label differently from its declaration.
