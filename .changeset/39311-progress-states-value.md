---
'@object-ui/components': patch
---

fix(components): a progress bar states its value to assistive technology

Clause-②: no
Metadata-protocol: none

The `Progress` exported by `@object-ui/components`, and the `progress` renderer, now hand `value` and `max` to the Radix root. A determinate bar carries `aria-valuenow`, `aria-valuetext` and `data-state="loading"` (`"complete"` at the maximum); a bar with no value stays indeterminate. Before, the synced Shadcn primitive kept `value` for the painted fill only, so a screen reader announced every bar as busy whatever its value. The painted fill is unchanged. The public export keeps its name and props.

The attachment upload rows and the `usage-bar` block no longer set `aria-valuenow` themselves. The `usage-bar` reading is now the unrounded percent (for example `33.33…`, with `aria-valuetext` `33%`) instead of a rounded integer.
