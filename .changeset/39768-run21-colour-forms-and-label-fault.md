---
"@object-ui/core": patch
"@object-ui/plugin-calendar": patch
"@object-ui/plugin-timeline": patch
"@object-ui/console": patch
"@objectstack/service-storage": patch
---

fix(ui,service-storage): a colour with transparency shows in calendars and timelines and survives the colour picker of a setting

Clause-②: no
Metadata-protocol: none

- A record coloured `#1234`, the short form with transparency, shows its colour in a calendar, a timeline and a Gantt view. It got the default colour, while `#123`, `#112233` and `#11223344` were taken.
- On a timeline, the light fill of a marker and of an option chip is a tint of the entry's colour in every form a colour has. It was right for `#rrggbb` only: other forms kept the default fill, or could take another colour.
- In Setup, a colour picked in the browser's colour picker keeps the transparency of the stored setting: red picked over `#11223344` writes `#ff000044`, where it wrote `#ff0000`. Opening the picker writes nothing. The colour field of a record form follows the same rule.
- When the i18n service cannot serve its translations, the refusal of a file in an anonymous write still names the field by its declared label, and the log now says so, once.
