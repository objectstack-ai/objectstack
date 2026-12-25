---
'@objectstack/lint': patch
'@objectstack/cli': patch
---

Clause-②: no
Metadata-protocol: none

An app split into packages is no longer refused for a name another part of the same app defines.

With `packages[]`, `os validate`, `os build`, `os lint` and `os verify` also judge each package by itself. That run knew too little of the rest of the app, so two stacks that work in the running app were refused, with a message that told you to correct a name that was right:

- **A menu entry on a list that a sibling package gives the same object.** `view-ref-nav-view-missing` named only the lists of the entry's own package. It now reads the lists of every package. The same holds for a `type: 'form'` action whose `target` is a sibling package's form, which was the warning `view-ref-form-target-missing`.
- **A view on an object that only the top level of the stack declares.** `object-reference-unknown` said no object of that name is defined. A package's view, lookup, seed, dataset and flow step now resolve such an object, and so do its translations (`translation-target-unknown`). A menu entry resolves a list the top level gives an object.

If you added `requiresObject` to a menu entry only to pass this check, you can remove it.

A name that nothing in the app defines is still refused, and a finding about one package is still reported once. Because the run sees more, it also finds more: a menu entry with a wrong `viewName` is refused when only a sibling package gives the object lists, and two seed datasets of one package that write different values to one record of a top-level object are `seed-record-key-repeated`, which the seed load refuses too.
