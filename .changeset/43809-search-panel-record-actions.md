---
"@object-ui/components": patch
"@object-ui/app-shell": patch
---

On a record page, the search panel (⌘K / Ctrl+K) lists every action of the page's header and runs it.

Clause-②: yes (widening)
Metadata-protocol: none

- The panel's "Current page" group used to offer the record's star and Edit alone. It now lists each button of the record's header, each entry of its ⋯ menu and, while an approval is pending, the approver's or submitter's actions, in the header's order.
- A row is the header's own entry: the same label, icon, confirmation and parameter dialog. An action the header hides is not listed. One it draws off is listed off, with the reason the header gives.
- Typing filters the group's rows, the favorites entry and a list's "Add view" included. They stand above the records the search finds.
- An authored record page with no `page:header` draws no Edit button, so the panel no longer offers Edit there.
- `@object-ui/components` adds the optional member `RecordHeaderState.drawnActions`, which tells a host what the record header draws, with its types `RecordHeaderDrawnActions` and `RecordHeaderDrawnAction` and the hook `useReportDrawnHeaderActions`.
