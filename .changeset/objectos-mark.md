---
'@object-ui/app-shell': minor
'@object-ui/console': patch
---

feat(console): the new ObjectOS mark, on every screen that shows the product's own

The product's own mark is now a winking orange speech bubble. It replaces the
layers icon on a purple tile on the boot and loading screens, the sign-in pages,
the head of the home's menu, the top bar and the phone's home, and as the icon of
an installed app. A browser tab, which had no icon unless the deployment set one,
shows it too.

A deployment that set its own logo or favicon still shows its own in every one of
these places, and an app with its own favicon keeps it.

`@object-ui/app-shell` exports the mark as `ObjectOsMark`, with
`variant="full"` from 30 px up and `variant="small"` below.

Clause-②: yes (widening) — `@object-ui/app-shell` exports `ObjectOsMark` and `ObjectOsMarkProps`
Metadata-protocol: none
