---
'@object-ui/plugin-charts': patch
---

fix(ui): a tap on a chart opens the bar that was tapped

Clause-②: no
Metadata-protocol: none

On a touch screen the first tap on a bar, line or area chart opened nothing, and every tap after it opened the records of the category tapped before. A tap now opens the category it lands on, the first time and every time. A tap outside the plot opens nothing. Mouse clicks open what they opened before.
