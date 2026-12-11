---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui and objectui name what a navigation `url` may open

Clause-②: no
Metadata-protocol: none

A `type: 'url'` navigation entry's `url` takes an `http://` or `https://` URL, a `mailto:` address or an in-app path that starts with a single `/`; publish refuses anything else and the console draws a stored one as no link. Three places taught it as "external or custom URL" and now state the set, with no file growing:

- **`objectstack-ui/SKILL.md`, Navigation Item Types.** The `url` row names the set.
- **`objectstack-ui/rules/navigation.md`, keys by type.** `url` carries the set and what is refused (another scheme, `//host`, a `./` path, a template).
- **`objectui/guides/app-composition.md`, the route table.** The `url` row says the address opens as written, names the set, and that any other value draws no link.

Nothing an author can write changes. The bundle's eval cases are not shipped.
