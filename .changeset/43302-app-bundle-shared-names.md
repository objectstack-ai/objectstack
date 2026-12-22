---
'@objectstack/rest': patch
---

fix(rest): an app that shares a page or dashboard name with another installed app loads in one request again

Clause-②: no
Metadata-protocol: none

The console loads an app with one request, `GET /api/v1/meta/app/{appId}/bundle`. When two enabled packages each shipped a page of one name for an object that the app opens, that request answered `409 RESOURCE_CONFLICT` for the whole app, and the console fell back to many separate requests. The same happened for a dashboard name in the app's navigation.

- The bundle now carries the page that the console draws for that app: the page the app's own package ships, then the one the object's package ships, then the first page of that name. A dashboard, or a page that only the navigation names, comes from the app's own package. If that package has none of that name, the item is left out of the bundle and the console reads it by itself, as it does for any item outside the bundle.
- One case still answers `409`, so that the console reads the pages itself and draws the right ones: when the app needs two pages of one name. For example, the app ships `document` for printing, and another app's page that is also named `document` is the object's default record page.
- A read that fails still fails the whole request. What a caller may see does not change.
