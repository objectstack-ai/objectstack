---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the object form names the relatedLists remainder entry in words

Clause-②: yes
Metadata-protocol: none

The metadata-admin object form's `relatedLists` chip row drew the bare `'*'` entry (the remaining lists) as a lone `*`. Its chip now reads "Remaining lists" beside the `*`, and its remove button is named by those words. The words come from a new `designer.relatedListsRemainder` key in all eleven shipped locale packs. The stored entry is unchanged: the chip still keeps and writes `'*'` as it is.
