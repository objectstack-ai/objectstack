---
'@object-ui/console': patch
'@object-ui/plugin-detail': patch
'@object-ui/fields': patch
---

fix(console): a record page's in-place field editor keeps an 8px corner, an input's border is the neutral border grey, a date editor is as wide as its calendar, and its quick picks share one quiet style

Clause-②: no
Metadata-protocol: none

Who sees it: everyone who edits a field in place on a record page, in the light and the dark theme.

- **Corner.** The console's stylesheet no longer gives a popover the 20px corner: a popover keeps its own 8px corner, like a menu, so the 6px search box and rows inside it are concentric. Every popover of the console changes the same way. The bottom drawer keeps its rounded top.
- **Input border.** An input's border (`--input`) is the theme's `--border` in both themes, the same neutral grey as the popover's border, not the stock blue-grey.
- **Width.** The in-place editor is as wide as the value it covers only where it takes the value's place: a typed input (text, number and the other typed faces) and a multi-line text. A calendar, an option list and the other pickers are drawn at their own width, with the 12rem floor kept, so the date editor hugs its calendar instead of leaving an empty band beside it.
- **Quick picks.** Today, tomorrow, next week and no date under the calendar are one style: text buttons in the muted colour, a background on hover only, 28px high and spread across the row. Below the `sm` breakpoint they keep the 44px touch height.
