---
'@object-ui/console': patch
---

perf(console): the first load no longer carries the Markdown renderer or other lazily used framework and component modules

Clause-②: no
Metadata-protocol: none

Who sees it: everyone opening the console, on every first page load.

- **Before:** the `framework`, `ui-components` and `infrastructure` chunks took every module of their packages, so a module the console reaches only through `import()` was downloaded on every page load anyway. The biggest case was the Markdown renderer: `MarkdownContent` sat in `ui-components`, and its import of `react-markdown` made the whole `vendor-react-markdown` chunk part of the first load.
- **Now:** each of those chunks takes only modules the first screen reaches statically; the rest load with the lazy feature that uses them. Measured on one build against `main`: the first load drops from 1,929,718 to 1,868,437 gzipped bytes (−61,281), and `vendor-react-markdown` leaves it. Nothing the first screen draws moves.
- The console's eager-closure budget is lowered with it (aggregate ceiling 2,249,000 → 2,224,277; the `framework` and `ui-components` rows by the bytes each chunk lost), and its chunk-membership check now judges only landings in the first load: a framework or component module that left for a lazy chunk is named in the verdict rather than counted as a stray.
