---
'create-objectstack': patch
'@objectstack/cli': patch
---

fix(create-objectstack): a new project lets an invited member open its companies, contacts and articles, and ships the Starter's export set

Clause-②: no
Metadata-protocol: none

- The Starter template (`npm create objectstack`, the default answer) now ships two permission sets, `src/security/member.permission.ts` and the staff set in `src/security/permission-sets.ts`, exported from `src/security/index.ts` the way `objectstack generate permission` adds a set. (The `blank` template is an empty app and ships neither.) The member set, marked `isDefault: true`, grants read, create and edit on the template's companies, contacts and help articles, and is bound to every signed-in member when the app boots. Before, a colleague the owner invited held no grant on them: the menu showed only Tasks and Notes, and the list answered `PERMISSION_DENIED`.
- The staff set is the platform Starter app's export set (read and export on the same three objects). Nobody holds it until an administrator grants it in Setup, the owner included: no built-in set grants export, and a set every member holds may not carry it. Before, the owner had to author such a set in Studio to see Export on a list.
- Both sets are labelled in every language the template ships, so `pnpm i18n:check` reports nothing new.
- `objectstack generate object` now says which permission set must grant the new object: it names the stack's `isDefault` set and prints the entry to add to its `objects` (it never edits the set), lists the stack's other sets when none is `isDefault`, and names `objectstack generate permission` when the stack has no set. Nothing is printed when a set already grants the object.
- An existing project is not changed. To get the same grants, copy `src/security/member.permission.ts` and `src/security/permission-sets.ts` from a new Starter project, rename their object names to your namespace, and add both files' export lines to `src/security/index.ts`.
