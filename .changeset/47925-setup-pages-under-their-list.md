---
'@objectstack/platform-objects': patch
'@objectstack/plugin-sharing': patch
'@objectstack/service-job': patch
'@objectstack/lint': patch
---

feat(setup): three Setup pages open from the list they belong to instead of the menu

Clause-②: no
Metadata-protocol: none

- Queue Members, Failing Jobs and Standard Unit Decimals are no longer menu entries. Each opens from a button on its list: **All Members** on Work Queues, **Failing Jobs** on Job Runs, **Standard Unit Decimals** on Units of Measure. On a phone the button is in the list's ⋯ menu. The pages, their addresses and who may open them are unchanged, so a saved link still works.
- Searching for a former entry name, in each language, finds the list that now holds the button.
- A reader who may not open Queue Members or Failing Jobs is not shown its button. The members of a queue that an app declares, which has no record page, are reached through All Members.
- The ids `nav_queue_members`, `nav_settings_failing_jobs` and `nav_standard_unit_settings` are gone from the Setup app.
