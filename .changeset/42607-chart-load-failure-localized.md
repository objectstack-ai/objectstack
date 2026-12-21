---
'@object-ui/plugin-charts': patch
'@object-ui/i18n': patch
---

fix(plugin-charts): a chart whose data read fails says a short localized sentence, not the developer error

Clause-②: yes (widening) — widened face: three new `chart.*` keys in @object-ui/i18n (its TranslationKeys and all eleven locale packs)
Metadata-protocol: none

A chart whose data read failed showed the thrown error's message, with API paths, source file names and the filter the request carried, under the English title "Failed to load chart data" in every language. The failure box now shows a localized title and one sentence for the kind of failure: the chart's settings do not match its data (a refused request, a missing dataset or object), no access, signed out, or the data is temporarily unavailable. It stays an alert, distinct from the "No data yet" state. The full error is still logged to the browser console.

`@object-ui/i18n` adds `chart.loadFailed`, `chart.loadFailedConfig` and `chart.loadFailedUnavailable` to every built-in pack. No metadata changed. Nothing to migrate.
