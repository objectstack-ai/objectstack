---
"@object-ui/app-shell": patch
"@object-ui/console": patch
"@objectstack/console": patch
---

fix(app-shell): the dashboard editor stops offering Gauge, Solid gauge and Bullet as card types.

Clause-②: no
Metadata-protocol: none

A dashboard draws these three types as a plain number: no dial, no bar, no target. A person who picked one got the same card as KPI Metric. They are left out of the Add card picker and of the Type list of a selected card, in the dashboard editor and in Studio, until a dashboard draws them.

A dashboard that already has such a card is unchanged. The card shows its number as before, its Type list still shows the stored type, and the type is written only when a person picks another one. The three types stay valid in dashboard metadata.
