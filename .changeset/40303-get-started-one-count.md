---
'@object-ui/console': patch
---

fix(console): the 「Get started n/m」 count appears once, at its full value, instead of growing in place after each page load

Clause-②: no
Metadata-protocol: none

The administrator's first-run checklist draws a row only after that row's reading has answered. The console used to hand the checklist out as soon as the settings answered, and the other readings arrived a moment later: who else is in the organization, whether an AI assistant is connected, the first app, and the first record. So after every full page load, the sidebar pill drew a partial count and then corrected it, for example 0/2 then 1/4. Two pages open at the same moment could read differently.

The checklist now waits until every reading it will draw has settled, meaning it answered or it failed. A reading that fails still leaves its row out, as before. Once the count has appeared, later re-reads (an assistant connected, a localization save) update it in place. They never take the pill away. The rule for when a row counts as done is unchanged (ruling 7625098430).
