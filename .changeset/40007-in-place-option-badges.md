---
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

feat(fields): a select, multi-select, tags, radio or checkboxes field edited in place lists its options as the coloured badges its read view shows, with the check on the right

Clause-②: yes
Metadata-protocol: none

Who sees it: anyone who edits one of these fields in place, on a record page or in a list cell.

- **Before:** the in-place list drew each option as plain text with a check in front of it, while the read view drew the same option as a coloured badge. A multi-value list kept the declared order, so the chosen options were scattered through a long list. A radio or checkboxes field edited in place drew its form radio group or checkbox group inside the popover.
- **Now:** each row draws the option's badge, in the colour the option declares (neutral when it declares none), with the check last on the right of a selected row. A multi-value list (multi-select, tags, checkboxes) opens with the options already chosen first, then a separator, then the rest; that order holds while rows are toggled, until the list is opened again. A radio field edited in place picks, saves and closes on one click; a checkboxes field toggles and saves when you click away. The search box is a borderless row with a search icon, and a tags field's "Add" row draws the typed text as the badge it will become. Forms are unchanged.
- `@object-ui/fields` exports `OptionBadge`, the one badge the read view and the in-place list both draw for an option.
- The tags "Add" row's copy (`fields.tags.add`) loses the quotes around the typed text in every language, since the text is now drawn as a badge.
