---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(app-shell): dashboards, reports and the approvals inbox have the list page's 48 px bar

Clause-②: no
Metadata-protocol: none

From 768 px up, the header of a dashboard, a report and the approvals inbox is the bar a list page has: 48 px high, a 16 px icon, the title at 14 px and buttons 28 px high. Its bottom line now meets the line under the sidebar's first row. Before, the header was 53 px with an 18 px title and buttons up to 36 px, so the title and the buttons moved when you went from a list to a dashboard. The title is still the page's one `h1`. The other pages that draw the same header change with it: the reports list, an authored page with no centred column, the interface list, the object data page, AI Approvals, Flow Runs, the Audit Log, Applications and the marketplace.

The page's description is behind an info icon beside the title. It opens on hover, on keyboard focus and on a tap, and Escape closes it. A page with no description has no icon.

While you edit a dashboard, "Saved changes apply to everyone at once" stays in the bar beside the Editing badge.

Widths below 768 px do not change. Neither do the Setup pages that draw the two-line header.
