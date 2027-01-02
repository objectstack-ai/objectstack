---
'@objectstack/rest': patch
'@object-ui/plugin-form': patch
'@object-ui/console': patch
---

fix(console): a form page leaves out a tab or step whose every field is withheld from the reader

Clause-②: yes (widening)
Metadata-protocol: none

- A form opened at `/forms/:name` no longer draws an empty tab, wizard step or card for a section when the reader may not see any of its fields, whether the section lists them or names their field group. A section its author left empty stays, and so does a wrong field or group name for an author.
- `GET /api/v1/forms/:slug` leaves out a section when none of its fields can be served to a public form (lookup, master-detail, user and server-managed fields). It used to send the section with `fields: []`. A section authored without fields is still sent, and what the submit accepts is unchanged.
- `@object-ui/plugin-form` exports `unresolvedGroupHandoff` and the type `UnresolvedGroupHandoff`, from the package root and from `/core`.
