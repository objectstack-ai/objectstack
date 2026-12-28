---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): a new list page asks for its data source instead of a region

Clause-②: yes (widening)
Metadata-protocol: none

In Studio, a list page created without an object showed "No regions yet" with an "Add region" button, which a list page has no use for, and its preview was blank. Design and preview now both say that the page has no data source yet and name the setting to choose it with, and the live list appears once it is chosen. A person who may not edit the page sees the state without the instruction. Record, home and other pages with no regions keep the region hint, and a list page that already has a region, a child or a slot is drawn as before.
