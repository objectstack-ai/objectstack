---
'@objectstack/spec': patch
---

fix(spec): the refusal of a `url` landing entry now gives the reason that is true

Clause-②: no
Metadata-protocol: none

A `url` navigation entry may now name an in-app path such as `/apps/crm/lead`, so "a `url` entry opens an external address" was no longer the reason `app.landing` refuses one. The refusal itself is unchanged: `landing[N].item` naming a `url` entry is still refused at parse. Its message, the `item` description and the reference page now say why: a `url` entry's address, an in-app path included, is opened as written rather than as a route of this app, and the app's landing is a redirect to a route of this app. The `group` / `separator` / `action` refusal message is unchanged.
