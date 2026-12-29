---
'@object-ui/console': patch
'@object-ui/auth': patch
'@object-ui/cli': patch
'@object-ui/collaboration': patch
'@object-ui/components': patch
'@object-ui/core': patch
'@object-ui/create-plugin': patch
'@object-ui/data-objectstack': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@object-ui/layout': patch
'@object-ui/mobile': patch
'@object-ui/permissions': patch
'@object-ui/plugin-calendar': patch
'@object-ui/plugin-charts': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-designer': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-editor': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-gantt': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-map': patch
'@object-ui/plugin-markdown': patch
'@object-ui/plugin-report': patch
'@object-ui/plugin-timeline': patch
'@object-ui/plugin-timesheet': patch
'@object-ui/plugin-tree': patch
'@object-ui/plugin-view': patch
'@object-ui/react-runtime': patch
'@object-ui/react': patch
'@object-ui/types': patch
---

chore(ui): the Console and the `@object-ui/*` packages are licensed under Apache-2.0

Clause-②: no
Metadata-protocol: none

The packages under `ui/` move from MIT to Apache-2.0, the license of the rest of the repository. Versions already published under MIT stay under MIT. Each package ships the Apache-2.0 text as `LICENSE` and keeps the earlier notice as `LICENSE-MIT`. Plugins that `create-plugin` scaffolds are not affected: the author still picks the license.

The Vercel AI Elements files in `@object-ui/plugin-chatbot` are now marked Apache-2.0 with Vercel's copyright line. They were marked MIT by mistake: the upstream license was already Apache-2.0 when they were copied.
