---
'@objectstack/skills': patch
---

docs(skills): the navigation rule teaches `default_on` as a position's first app, and the security rule teaches the `allowExport` grant

Clause-②: no
Metadata-protocol: none

`skills/objectstack-ui/rules/navigation.md` § Who sees or opens an app said there is no per-position default app. There is one: `tabPermissions[app]: 'default_on'` on a permission set a position distributes makes that app the first one its holders open on a desktop when they have no last-used app, ahead of the app that declares `isDefault: true`; phones do not read the value. The rule now says so, and states the merge order of one app's values across the sets a user holds, highest wins: `hidden` < `default_off` < `visible` < `default_on`. The matching eval case in `evals/views-apps-actions-pages.json` asks for a landing app per position and expects `default_on`.

`skills/objectstack-data/rules/security.md` § Object-level permissions did not mention export. It now says that Export is hidden without `allowExport` beside `allowRead` on the object, that no built-in permission set grants it (the admin sets included), and that an app grants it in a set a position names, never in its `isDefault` baseline. The section's example set carries the grant on one object. One new eval case in `evals/hooks-security-seeds-datasources.json` asks why a fresh install shows no Export, even to an admin.

Neither file grew: the new lines are paid for in the same files by removed alignment padding and tighter wording, and one stale mention of a profile beside the permission set is gone (there is no profile).
