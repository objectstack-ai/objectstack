---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui says that a list column may show a field of the related record

Clause-②: no
Metadata-protocol: none

A list view may name one field of a related record as a column (`account.industry` on a deal list). `os validate` accepts the form and a grid draws it, but the skill did not say that it exists, so an agent building a list had no way to learn it before a refusal.

- **`objectstack-ui` `rules/list-views.md`, § Columns.** The example carries one such column, and one paragraph says what it may be: drawn by a grid only (a board or a gallery card shows nothing for it); read-only, one hop through a single-valued `lookup` or `master_detail`, never a user's field or another reference; no `sortable`, `summary` or `link` on it; no dotted name in `sort` or `rowColor`; and the `manifest.engines.protocol` floor a package that uses it declares, with what the install does: it compares major versions only, so a 19.0 platform installs the package and the list fails, and the platform is upgraded first. § Toolbar Search and § Grouping already refuse a dotted name there.

Paid for in the same file by deletion, so its token ceiling does not move: three sentences that restated the line or the table beside them, three clauses, three code comments and the lead-in of a fourth, four parentheses and one word. Platform behaviour does not change, and nothing an author can write changes.
