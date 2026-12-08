---
'@object-ui/console': patch
'@objectstack/console': patch
---

fix(console): charts draw again on dashboards, pages and chart reports

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who opens a dashboard, page or report with a chart in the Console.

- **Before:** a chart showed "Something went wrong" with "kt is not iterable" (the name varies by build) where the chart should be. A recent change moved Console modules that the first screen does not use out of the first download. Some of those modules then landed in the dashboard plugin's chunk, and the dashboard plugin and the shared validators chunk imported each other. A page that loaded the dashboard plugin first read a value before it was defined.
- **Now:** those modules go to their own lazy chunks (`framework-lazy`, `ui-components-lazy`, `infrastructure-lazy`), which import no plugin chunk, so no two lazy chunks import each other. The first download is unchanged in size (within a kilobyte).
- Nothing to do on upgrade.
