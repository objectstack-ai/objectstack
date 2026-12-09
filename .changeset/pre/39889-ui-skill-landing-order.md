---
'@objectstack/skills': patch
---

**Shipped in 19.0.0-next.6**, whose CHANGELOG missed this entry; listed here one prerelease late.

docs(skills): the navigation page of objectstack-ui teaches the sign-in landing order the Console implements for a `default_on` app

Clause-②: no
Metadata-protocol: none
Skills-docs: `skills/objectstack-ui/rules/navigation.md` ("First app, per position") states the landing order the Console implements; eval 17 in `skills/objectstack-ui/evals/views-apps-actions-pages.json` expects it

`skills/objectstack-ui/rules/navigation.md`, under "First app, per position", said that a `tabPermissions` `'default_on'` app opens only for a holder with no last-used app, on a desktop, ahead of the app that declares `isDefault: true`, and that phones ignore the value. The Console no longer works that way. The bullet now says what it does: holders of the set sign in to the `default_on` app at any width, ahead of the app they last used, unless an app declares `isDefault: true`, which is the landing for everyone.

An author who followed the old text would declare `isDefault: true` on one app and `default_on` on each position's set, and every position would then land on the `isDefault` app. For a landing per position, declare `isDefault` on no app.

The skill's eval follows: eval 17 in `skills/objectstack-ui/evals/views-apps-actions-pages.json` expects the same order, on a desktop and on a phone, and expects the answer to leave `isDefault` undeclared. Its assertions are unchanged.

`content/docs/permissions/permission-metadata.mdx` (Tab Permissions) says the same and links the full order on the apps page, `content/docs/ui/apps.mdx`, "Where a sign-in lands".

Nothing in the platform changes. The file's token count is unchanged at its ceiling, 2556.
