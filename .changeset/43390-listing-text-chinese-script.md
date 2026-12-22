---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

fix(spec,console): a marketplace listing is shown in the reader's own Chinese script

Clause-②: no
Metadata-protocol: none

**Browsing the marketplace.** When a listing carries both a Simplified and a Traditional Chinese entry, a reader whose language is Traditional Chinese (`zh-Hant`, `zh-TW`, `zh-HK`, `zh-MO`) now reads the Traditional one, and a Simplified reader (`zh-Hans`, `zh-CN`, `zh-SG`) the Simplified one. Before, a reader whose exact tag the listing did not carry got whichever Chinese entry came first. The console's install confirm names a suggested permission set by the same rule.

**Publishing a listing.** The order of the keys in `translations` no longer decides which script a Chinese reader sees. A bare `zh` reader reads the Simplified entry even when the Traditional one is written first. An entry keyed `zh` counts as Simplified, so a Traditional reader gets `zh-Hant` or `zh-TW` ahead of it. A listing with one Chinese entry still shows it to every Chinese reader, and a field an entry leaves out is still taken from the next one. For every other language, which entry a name, description, tagline or readme comes from is unchanged.

**`resolveScreenshotCaptions`** now merges captions over the same entries as the other fields. It used to read only the exact locale, the bare language and the fallback, so a `zh-TW` reader never got `zh-Hant` captions, nor a `pt-PT` reader `pt-BR` ones. Nothing to migrate.
