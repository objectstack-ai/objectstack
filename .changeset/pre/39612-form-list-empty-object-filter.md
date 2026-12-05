---
'@objectstack/rest': patch
---

fix(rest): the form list refuses an empty or bracketed `object` filter, as the view list does

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) a request-side change on one read door: no metadata key, value or stored item changes, and the fix is a client sending one object name, so there is nothing for an upgrader to migrate -->

Who sees it: a client listing one object's forms with `GET /api/v1/meta/form?object=NAME` (and the environment-scoped twin), on the REST server and the runtime dispatcher.

- **Empty filter.** `?object=` with an empty value was read as no filter and answered `200` with every form in the environment. It now answers `400 VALIDATION_ERROR` naming the parameter, the answer the view list already gives (`refuseEmptyListFilter`); the sentence ends "leave the parameter out to list every form you can see".
- **Bracketed key.** `?object[]=NAME`, `?object[0]=NAME`, and a bracketed key beside a plain one, were already refused `400 VALIDATION_ERROR` on the form list, by the list's unknown-parameter check. They now get the view list's refusal instead (`refuseBracketedListFilter`), which says the filter takes one object name spelled `?object=NAME`.
- **Unchanged:** `?object=NAME` still lists that object's forms, an object no form names still answers the empty list, the form list with no filter still lists every form, and the view list answers as before.

**BREAKING** for a client that sends `GET /api/v1/meta/form?object=` with an empty value: it answered 200 with every form; it answers 400 `VALIDATION_ERROR` and serves no list.
The fix for a client: send one object name, or leave the `object` parameter out to list every form.
