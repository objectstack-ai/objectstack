---
'@object-ui/i18n': patch
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot,i18n): in "How this was computed", a date bound such as the start of this quarter reads in words

Clause-②: yes (widening)
Metadata-protocol: none

A date range that no preset names, such as this quarter so far, was drawn with its token: "Close Date Between {quarter_start} – Today". It now reads "Close Date Between Start of this quarter – Today". Every fixed date token has words, in all 11 locale packs, for the filter of a metric answer and of an object query, and for a metric answer's date window. A token with a number in it (`{7_days_ago}`) and an unknown token stay as sent.

The packs gain the group `dashboard.filters.bound`: `tomorrow`, `now`, and the start and end of this, last and next week, month, quarter and year.
