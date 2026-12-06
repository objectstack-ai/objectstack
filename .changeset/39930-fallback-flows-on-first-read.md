---
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(console): the fallback locale's translations are fetched when a flow label is first read, not on every boot

Clause-②: yes (widening) — `@object-ui/i18n` adds the exports `setDeclaredFlowsFetcher` and `DeclaredFlowsFetcher`, an optional `addResourceBundle` member on the exported `TranslationResourceReader`, and an optional `deferred` member on the exported `DeclaredFlowsFallback`
Metadata-protocol: none

Who sees it: a signed-in Console user whose language is not the stack's authored language, on a stack that declares a translation fallback chain (for example `fallbackChain: ['en']`).

- **Before:** every boot in such a language also fetched the whole bundle of each fallback locale (`GET /api/v1/i18n/translations/en`) beside its own, though only the `flows` group of that bundle is ever read, and only on pages that name a flow.
- **Now:** the boot fetches only the active language's bundle and records the declared chain. The first time a page reads a flow label in that language, the Console fetches each fallback locale once and adds its `flows` group to the loaded translations; the labels already on screen re-render with the fallback text. A page that names no flow never asks for it. Which text a flow label shows is unchanged.
- `@object-ui/i18n` adds `setDeclaredFlowsFetcher` and the optional `deferred` member of `DeclaredFlowsFallback`, through which a host defers the fallback locales to the first `activeFlowsBundle` read. A host that lays the fallback groups in `bundles` as before is unaffected.
