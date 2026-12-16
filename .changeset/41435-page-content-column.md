---
'@object-ui/components': minor
'@object-ui/app-shell': minor
---

feat(ui): `utility`, `home` and `app` pages draw a centred content column with the page title inside it (ADR-0167 D2, D3, D7)

Clause-②: yes (widening)
Metadata-protocol: semantic

A metadata page of type `utility`, `home` or `app` is now a column page. Its title, its description and every region sit in one centred column whose content box is 720px wide, or 960px when the page holds a table anywhere in its tree (a grid, a list view, a data table, a related list, line items or a row table, a hidden tab included). The width is derived from the page's blocks; no key picks it. The renderer draws the page's `label` as the page's one `h1`, first in the column, at 24px with a 32px line (20px with a 28px line below 768px), semibold, with the `description` under it at 14px in the muted colour. A titled `page:header` in a region takes the title's place at the same size and is no longer stepped down to an `h2`. Side padding is 16px below 768px and 24px from 768px up. The title's size is one stylesheet rule, `.page-title`, in both the console sheet and the library sheet.

The console's page route no longer draws the title or the description in its header on a column page. Its 44px bar shows the page's name as plain text, not a heading, with the actions and the button group on the right (`PageHeader` `posture="column"`, which also outranks Setup's posture). List and record pages, dashboards and reports are unchanged.

`@object-ui/components` exports `pageColumnWidth`, `PAGE_TABLE_BLOCK_TYPES`, `PAGE_COLUMN_TYPES` and the type `PageColumnWidth`. `PAGE_TABLE_BLOCK_TYPES` names the table, pivot, grid, list-view, related-list, line-item, row-table, tree, object-view, report and timesheet blocks. The Studio page designer reads them, so its canvas is as wide as the column the page will draw.

What changes on a page nobody edits:

- **Region pages that narrow.** Every region page of type `utility`, `home` or `app` that does not declare `width: 'full'` on its `main` region is now drawn at 720px or 960px, down from 896px (`utility`), 1536px (`home`) or 1280px (`app`). To keep the full width, add the one existing key: `regions: [{ name: 'main', width: 'full', … }]`. A source page (`kind: 'html'` / `'react'`) keeps the cap its type had.
- **The title and the description are drawn inside every column page on a desktop.** Until now, from 768px up, the console's header held them and the page drew neither. A page that built its own heading from other blocks, or a source page whose source writes its own `h1`, now shows the name twice until that heading is removed or made an `h2`. The showcase's three React pages that wrote one (Task Desk, Renewals Pipeline, CRM Workbench) no longer do.
- **The page's name is on screen twice from 768px up**: small, as plain text, in the 44px bar, and as the title in the column. The bar stays put while the page scrolls, so it still names the page once the title has scrolled away. A phone draws no bar and shows the name once.
