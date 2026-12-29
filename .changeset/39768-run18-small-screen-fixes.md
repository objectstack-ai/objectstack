---
'@object-ui/app-shell': patch
'@object-ui/plugin-report': patch
---

Small screen fixes: a total that is not added up says why, and choices show their names.

- On a phone, a report's total that is not added up, because its rows hold different currencies or units, now says so under the dash. A CSV or Excel export says it in the cell. Both showed only the dash.
- In Studio, a metadata form shows the sort direction, report type, report block type, button style, widget color, badge style and record mode by name in the page's language, also inside a table row. They showed the stored value, such as `desc`.
- An action's result dialog keeps its own title and fields while it closes. In an app whose stylesheet fades dialogs out, the text changed to the default words for a moment.

Clause-②: no
Metadata-protocol: none
