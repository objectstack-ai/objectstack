---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

feat(ui): Setup's settings pages draw their title in a centred content column under the 44px bar (ADR-0167 D1, D3, D7)

Clause-②: yes (widening)
Metadata-protocol: none

A hand-built console page that stands in for a settings or landing page is now a column page, like a metadata `utility`, `home` or `app` page. The console page header is its 44px bar: the page's icon and name as plain text, never a heading, then the page's actions and the button group, sticky while the page scrolls. The page's title is its one `h1`, drawn first in a centred column at 24px with a 32px line (20px with a 28px line below 768px, the same `.page-title` rule the page renderer uses), with the description at 14px in the muted colour under it and any kind badge beside it. The column's content box is 720px for a form and 960px for a page that holds a table. Side padding is 16px below 768px and 24px from 768px up. A phone draws no bar: the title is the page's only name and the page's actions sit in a row under its description.

`@object-ui/app-shell` exports the frame as `ConsoleColumnPage` (props `ConsoleColumnPageProps`, widths `ConsoleColumnPageWidth`): the console page header's props plus `width` (`720` or `960`), `children`, `bodyClassName` and `footer`.

The pages now on the frame: Settings and each settings namespace, Profile, Preferences, Integrations & APIs, the mobile app, notification settings, linked accounts, Slack, connector connections, connector credentials, public forms, datasources and packages. Setup's list pages (an object's records, a metadata type, positions, permission sets) keep the header's Setup posture, unchanged.

What changes on these pages:

- **The page's name is on screen twice from 768px up**: small, as plain text, in the bar, and as the title in the column. A phone shows it once.
- **The content is narrower or wider than before.** Each page had its own width (672px to 1152px, several full width); it is now 720px or 960px, centred.
- **Tests that found one of these pages by the header's `h1`** find the column's `h1` instead; the header holds no heading on these pages.
