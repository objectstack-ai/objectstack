---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui and objectui name what a navigation `url` may open

Clause-②: no
Metadata-protocol: none

A `type: 'url'` navigation entry's `url` takes an `http://` or `https://` URL, a `mailto:` address or an in-app path that starts with a single `/`; publish refuses anything else and the console draws a stored one as no link. Three places did not state it (the ui skill's row said "External or custom URL", the objectui route table "external", the navigation rule named the key only) and now do, with no file growing:

- **`objectstack-ui/SKILL.md`, Navigation Item Types.** The `url` row names the set.
- **`objectstack-ui/rules/navigation.md`, keys by type.** `url` carries the set and what is refused (another scheme, `//host`, a `./` path, a template), and the entry's `target` (`'_blank'` for a new tab) is named.
- **`objectui/guides/app-composition.md`, the route table.** The `url` row says the address opens as written, names the set, and that any other value draws no link.

Nothing an author can write changes. The bundle's eval cases are not shipped.
