---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the field layout canvas draws radio and checkbox-list fields as the form does, a group title selects its whole name when entered, and the group panel's related-table picker no longer shows its spec key

Clause-②: no
Metadata-protocol: none

- Studio → object → Field layout, Layout mode: a `radio` field's card lists its choices with a round mark each, and a `checkboxes` field's card with a square mark, as the record form and the Preview tab draw them. Before, a radio field was drawn as a dropdown and a checkbox list as an empty text box.
- Clicking (or tabbing into) a group's title selects the whole name, so typing replaces it instead of inserting into it.
- The group panel's related-table picker reads "Place a related table here" (在此放置关联表) and its empty choice "None (this group holds fields)" (无(本分组放字段)); the label no longer ends in the spec key `(relatedList)`.
