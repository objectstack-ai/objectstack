---
'@object-ui/types': patch
---

fix(types): the `maxWidth` refusal on a `page` node names the width rule that holds since ADR-0167

Clause-②: no
Metadata-protocol: none

The parse-time message for `maxWidth` on a `page` node said the page takes its max width from `pageType`, "`utility` the narrowest, `home` the widest". A `utility`, `home` or `app` page now draws a centred column 720px wide, or 960px when it holds a table, derived from its blocks, so an author who retyped the page saw no change. The message now names what works: the derived column, a `main` region with `width: 'full'` for the full width, the cap a `record`, `list` or source page keeps, and a `container` with its own `maxWidth` for a narrower column. The `?: never` docblock says the same. Nothing that parsed before is refused, and nothing refused before now parses.
