---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
---

docs(spec,platform-objects): the help line of Buttons in an object's Action layout, and the text of `highlightFields`, say what happens

Clause-②: no
Metadata-protocol: none

Two texts said something the platform does not do.

- In Studio, an object's Action layout: the help line under **Buttons** (list, record and selection) said
  an empty list moves every action to More. It now says when that is so: left empty with nothing under
  More, the usual order picks the buttons; left empty with names under More, every action is in More. The same line is
  changed in every language of the form.
- The description of an object's `highlightFields` said they drive "cards". On a phone, a list that
  declares columns draws its card from those columns. The description now names the cards that
  `highlightFields` do drive: the phone cards of a list that declares no columns and of a related list
  whose relationship names none, and the cards of a board whose view names neither card
  fields nor columns.

No key, value or default changes.
