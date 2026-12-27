---
"@object-ui/plugin-list": patch
---

On an object's list page, View settings no longer repeats the Export that the Import / Export menu beside it already offers.

Clause-②: no
Metadata-protocol: none

From the `sm` breakpoint up, a list whose host passes `toolbarTrailing` hands that host its export door (`state.export`), and View settings draws no export beside it: no format entries, no disabled entry with its reason and link, no export error. The host draws the door. The console's object page does so in its Import / Export menu, which folds into ⋮ More where the bar is narrow. A host that passes `toolbarTrailing` and draws no `state.export` offers no export at that width.

Unchanged: on a phone, and in a list whose host passes no `toolbarTrailing` (the console's data page), View settings keeps the export entries.
