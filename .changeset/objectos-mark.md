---
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/layout': patch
---

feat(console): the new ObjectOS mark, on every screen that shows the product's own

The product's own mark is now a winking orange speech bubble. It replaces the
layers icon on a purple tile on the boot and loading screens, the sign-in pages,
the head of the home's menu, the top bar and the phone's home, and as the icon of
an installed app. A browser tab, which had no icon unless the deployment set one,
shows it too.

A deployment that set its own logo still shows it in every one of these places,
and one that set its own favicon shows it on the browser tab, from the second load
on before the configuration has been read. An installed app takes that favicon as
its icon too; where the favicon is an ICO, is not square or is under 192 px, the
manifest also lists the ObjectOS icons, as before, and an install may show those.
An app with its own favicon keeps it, and the tab's icon link no longer states the
previous icon's type for it.

`@object-ui/app-shell` exports the mark as `ObjectOsMark`, with
`variant="full"` from 30 px up and `variant="small"` below.

Clause-②: yes (widening) — `@object-ui/app-shell` exports `ObjectOsMark` and `ObjectOsMarkProps`
Metadata-protocol: none
