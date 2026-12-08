---
'@objectstack/spec': minor
'@object-ui/core': minor
'@object-ui/layout': minor
'@object-ui/app-shell': minor
---

fix(spec)!: an app navigation address opens only http, https, mailto or an in-app path

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed — skills/objectstack-ui/rules/navigation.md, skills/objectstack-ui/SKILL.md (Navigation Item Types), skills/objectui/guides/app-composition.md

<!-- adr-0087: registered ui-app-nav-url-scheme-set-closed -->

**BREAKING** The `url` of a `type: 'url'` navigation entry (in an app's `navigation`, an area's `navigation`, or a package's `navigationContributions[].items`) was a free string. It now accepts only:

- an `http://` or `https://` URL;
- a `mailto:` address;
- an in-app path that starts with a single `/`, such as `/apps/crm/lead`.

The scheme is compared case-insensitively. Every other value is refused at publish (`os validate`, the build, a metadata save) with the rule and the fix: any other scheme (`tel:` included), `https:` without the `//`, a protocol-relative `//host`, `/` followed by a backslash, a `./` path, a `${…}` template (nothing interpolates a navigation url), a bare relative value such as `help`, a leading space or control character, a tab, line feed or carriage return anywhere, and the empty string. It is the scheme set the url action's `target` already uses, with two forms fewer: a navigation entry is drawn on every page and opened as written.

The console applies the same rule to values stored before this release: `resolveHref` (`@object-ui/layout`) resolves a url entry outside it to no link (`#`), so the sidebar, the phone bottom bar, the `nav:menu` block, the design-mode menu, pinned rows, the search results page, the account menu, the ⌘K palette and Studio's app preview never open it, and the palette no longer lists it. The rule lives in one place on each side: `appNavUrlRefusal` in `@objectstack/spec` and `classifyNavItemUrl` in `@object-ui/core`.

**Fix:** write the address as an `https://` URL, or as an in-app path that starts with `/`. A `./thanks` entry becomes the rooted path it meant (`/apps/APP/page/thanks`, for example); a bare `help` becomes `/help` or the full in-app route. Every navigation url shipped in this repository's apps and examples is already an `https://` URL or a rooted in-app path, so they parse unchanged.

The upgrade guide carries the change as the semantic entry `ui-app-nav-url-scheme-set-closed`.
