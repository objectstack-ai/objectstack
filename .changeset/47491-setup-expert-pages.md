---
"@objectstack/platform-objects": patch
"@objectstack/service-knowledge": patch
"@objectstack/service-segmenter": patch
"@objectstack/service-storage": patch
"@objectstack/plugin-audit": patch
"@objectstack/cli": patch
"@objectstack/spec": patch
"@object-ui/console": patch
"@object-ui/i18n": patch
---

feat(setup): expert pages move into the folded Integrations & Developer group, and the first-run checklist names two more steps

Clause-②: yes (widening)
Metadata-protocol: none

A new administrator met pages such as Search Terms and File Storage among the everyday ones, while the checklist on the first page did not mention positions or a first app.

- In Setup, Search Terms, Knowledge Sync Status, Data Retention and File Storage now sit at the end of **Integrations & Developer**, which starts folded. Their addresses, permissions and conditions are unchanged, so links and bookmarks keep working. Messages and docs that name the menu path say the new one.
- The first-run checklist has an optional row **Assign positions to colleagues**. It is done once a member who is neither owner nor administrator holds a position. Its button opens Positions for an administrator who can open that page, and Users for one who cannot.
- The checklist on a deployment you run yourself has an optional row **Install or build your first app**, which the hosted edition already had as a required row. Its button opens the marketplace, and is shown only to an administrator the marketplace page is open to.
- An administrator who can open App Studio reads one line at the top of the checklist on what Setup and App Studio are each for.
- An administrator who finished or hid the checklist does not get it back.
- `@object-ui/i18n` adds `console.firstRunChecklist.purpose` and `console.firstRunChecklist.assignPositions`, in every console language.
