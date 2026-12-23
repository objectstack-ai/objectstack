---
'@objectstack/rest': patch
'@objectstack/runtime': patch
'@objectstack/service-analytics': patch
---

feat(rest,runtime,service-analytics): a dashboard or report whose data a member may not read is no longer in that member's app menu

Clause-②: yes
Metadata-protocol: none

The app a member is served leaves out a `dashboard` entry, and a `report` entry that names its report, when the server refuses that member every dataset behind it. Before, every member of the app got the entry, and one who may read none of its data opened a page that said "You don't have access".

- **What keeps the entry**: one part the member can read, and anything the server cannot decide: a missing or broken dashboard, report or dataset, no analytics service, or a gate that threw. A permission store that cannot be read answers "no", as it does for the data itself, so the entry is out until the store answers again and something is written or the kept answer ends. A group or an area left with nothing goes, as it already did.
- **What does not change**: the report index entry (`report` with no `reportName`), a direct link (the page still says there is no access), `visible` and `requiredPermissions` on the entry, and the stored app: Studio's app designer and the app's edit page read the stored version, and a save keeps the entry. The menu editor inside the running app starts from the served menu, so it does not show the entry to a builder who may read none of its data; saving there keeps it too.
- **Where**: `GET /api/v1/meta/app`, `GET /api/v1/meta/app/:name` and the app bundle, in `navigation` and in `areas[].navigation`, from `RestServer` and from the runtime dispatcher. A permission change is a new validator, so the next conditional request answers `200` with the new menu.
- **`AnalyticsService#isDatasetReadRefused(dataset, context)`** (`@objectstack/service-analytics`) is new: `true` only when the object read grant denies this caller an object behind the dataset; `false` for a dataset that is refused for everybody and for a gate that reached no verdict. A host that registers its own `analytics` service without it is served every entry, as before.
- **`MetaItemReadGateSources.navDatasetReads`** (`@objectstack/rest`) is a new optional member. A host that builds these sources itself gets the new rule when it supplies it.

If your app hides such an entry with a hand-written `visible`, you can remove it. It still works.
