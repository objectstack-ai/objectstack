---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

fix(console): the home page's My-work columns (the workbench tasks column, approvals, notifications) and the activity feed draw a grey skeleton row in the row's place while their read is in flight, instead of a "Loading…" line that flashed for a few frames under the greeting. The 40 px notice keeps its height, a failed read and an answered empty column still say so in words, and the skeleton keeps "Loading…" as its accessible name for screen readers.
