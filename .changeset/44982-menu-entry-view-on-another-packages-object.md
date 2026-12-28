---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: a misspelt view name in a menu entry on another package's object is reported

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill text says that `requiresObject` exempts a menu entry's `viewName`

**BREAKING** accept-set narrowing of `os validate`, `os build`, `os lint` and `os verify`. No switch restores the old behaviour.

A menu entry on an object of another package, such as `sys_approval_request`, has to carry `requiresObject`. That key also switched off the check of the entry's `viewName`. So a misspelt name passed every command, and the person who opened the entry saw the object's default list, without the filter the entry was written for.

The name is now judged (`view-ref-nav-view-missing`) when your stack gives the object a list view, or declares the object:

- **On an object the open platform provides, or one your stack declares: an error.** The platform's own list views of the object count, so `viewName: 'my_pending'` on `sys_approval_request` passes beside a view of yours.
- **On an object of any other package: a warning**, which fails only a `--strict` run. The check cannot read that package, and it may declare the view itself. Then there is nothing to change.
- **On an object your stack gives no list view and does not declare: nothing is reported**, as before.

FROM → TO:

- `{ objectName: 'sys_approval_request', requiresObject: 'sys_approval_request', viewName: 'waiting_on_mee' }` → `viewName: 'waiting_on_me'`, a list view the object has; or drop `viewName` to open the default list.
- An entry on a view that a user saved in the running app, or that a package outside your stack gives a platform object, is reported too, although it opens that view today: the check cannot see either. Declare the view in your stack's `views`, or drop `viewName`.

An app already built or installed keeps running as it is; its next build is judged.

<!-- adr-0087: registered menu-entry-view-on-another-packages-object-judged -->
