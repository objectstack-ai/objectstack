---
'@object-ui/fields': minor
'@object-ui/console': patch
'@objectstack/service-settings': patch
---

feat(console): the default time zone is picked from every time zone, by city

Clause-②: yes
Metadata-protocol: none

- Setup, Language & Region: the default time zone is now a searchable list of every IANA time zone, the common ones first. A city is found by its name in the console language, by its English name or by the zone name: 上海, Shanghai and Asia/Shanghai all find the same zone. Before, the field offered 17 zones and took any text, which the server then refused.
- A time zone, country or currency the server refuses is now explained in the console language. The refusal itself is unchanged.
- `@object-ui/fields` exports the control as `TimeZonePicker`, with the types `TimeZonePickerProps` and `TimeZoneOption`.
- The city names come from Unicode CLDR and are loaded for the console language only.
