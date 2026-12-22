---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

perf(app-shell,console): the Setup settings pages no longer download every metadata list

Clause-②: yes (widening)
Metadata-protocol: none

Opening a settings page (All settings, Company information and the other settings forms) waited for the whole `object`, `page`, `report` and `dashboard` metadata lists and used nothing from them. It now asks for none of them, on a direct load and when it is opened from inside the app. The page, the sidebar and the command palette show what they showed before.

A host that adds its own routes to an app (`DefaultAppContent`'s `extraRoutes` and `extraRoutesNoApp`) can do the same: declare what the route's element reads on the route, as `handle={{ metadataReads: [] } satisfies AppRouteHandle}`, with the new type `AppRouteHandle` from `@object-ui/app-shell`. A route that declares nothing waits for all four lists, as before.
