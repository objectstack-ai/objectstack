---
'@objectstack/lint': minor
'@objectstack/cli': minor
'@objectstack/spec': minor
---

fix(lint,cli)!: a check of one package resolves the names the whole app declares

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill text states what a check of one package reads; the docs page that does is updated here

An app split into packages is no longer refused for a name another part of the same app defines.

With `packages[]`, `os validate`, `os build`, `os lint` and `os verify` also judge each package by itself. That run knew too little of the rest of the app, so two stacks that work in the running app were refused, with a message that told you to correct a name that was right:

- **A menu entry on a list that a sibling package gives the same object.** `view-ref-nav-view-missing` named only the lists of the entry's own package. It now reads the lists of every package. The same holds for a `type: 'form'` action whose `target` is a sibling package's form, which was the warning `view-ref-form-target-missing`.
- **A view on an object that only the top level of the stack declares.** `object-reference-unknown` said no object of that name is defined. A package's view, lookup, seed, dataset and flow step now resolve such an object, and so do its translations (`translation-target-unknown`). A menu entry resolves a list the top level gives an object.

If you added `requiresObject` to a menu entry only to pass this check, you can remove it.

**BREAKING** accept-set narrowing of `os validate`, `os build`, `os lint` and `os verify` for a stack with `packages[]`. The run sees more, so it also finds more. These stacks passed, or only warned, and are refused now. No switch restores the old behaviour.

1. **A menu entry with a list name nothing in the app declares**, where the top level of the stack declares `views`, `apps` or `objects` of its own (`view-ref-nav-view-missing`). In the running app such an entry opens the object's default list with a notice, not a dead page.
   - A menu entry that names a view a user saved in the running app is judged missing too, although it opens that view today. The check reads what the app declares and cannot see a saved view. That limit is not new: it already applied where the entry's own package gives the object a list, and it now also applies to the stacks above.
2. **Two seed datasets of one package that set one record of a top-level object to different values** (`seed-record-key-repeated`). The seed load refuses the later record already.
3. **A `type: 'form'` action whose `target` names a list view of another part of the app**, where the top level declares `views`, `actions` or `objects` of its own (`view-ref-form-target-kind`). It was the warning `view-ref-form-target-missing`. The action opens a blank form.
4. **A knowledge source, an agent `writeBack` or a mapping with a source, on a top-level object that cannot serve it** (a field the object does not have, an object that is not `managedBy: 'synced'`), where the top level declares a collection of that kind of its own: `knowledgeSources`, `agents` or `mappings`. The object is read as the running app serves it: a field that an `objectExtensions` entry adds, in a package or at the top level, counts.

FROM → TO:

- menu entry: `viewName: 'mnie'` → `viewName: 'mine'`, a list view the object has; or drop `viewName` to open the default list. For a view saved in the running app: declare it in the package's `views`, or drop `viewName`
- seed data: `records: [{ name: 'A', status: 'new' }]` in one dataset and `records: [{ name: 'A', status: 'done' }]` in the other → `status` in one of the two only, or the same value in both
- form action: `target: 'pp_order.mine'`, a list view → the name of a `forms` item
- the other three: the field or object the finding names → one the object has, or one that takes the use

An app already built or installed keeps running as it is; its next build is judged. A name that nothing in the app defines is still refused, and a finding about one package is still reported once.

<!-- adr-0087: registered package-run-resolves-the-whole-artifact -->
