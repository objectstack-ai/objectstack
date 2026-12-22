---
'@objectstack/rest': patch
'@objectstack/spec': patch
---

fix(rest): an app that shares a page or dashboard name with another installed app loads in one request again

Clause-②: no
Metadata-protocol: none

The console loads an app with one request, `GET /api/v1/meta/app/{appId}/bundle`. When two enabled packages each shipped a page of one name for an object that the app opens, that request answered `409 RESOURCE_CONFLICT` for the whole app, and the console fell back to many separate requests. The same happened for a dashboard name in the app's navigation.

- For a record page of an object that the app opens, the bundle now carries the page that the console draws for that app: the page the app's own package ships, then the one the object's package ships, then the first page of that name. Any other page, such as a list page or a home page, and any dashboard comes from the app's own package. If that package has none of that name, the item is left out of the bundle and the console reads it by itself, as it does for any item outside the bundle.
- In a bundle that holds a shared page name, the record pages of an object stand in the order of the page list, so a record opens on the same page as it does without the bundle.
- The request still answers `409` when no one page can stand for the name of a record page, so that the console reads the pages itself and draws the right ones: when the app needs two pages of that name, or when the page that it needs cannot be read from one package. For example, the app ships `document` for printing, and another app's page that is also named `document` is the object's default record page. If two apps each ship a record page of one name on one object, list the app in `apps` on each page: each app then opens its own page, and both bundles are served.
- A read that fails still fails the whole request. What a caller may see does not change.
- The reference for this response (`AppMetadataBundleResponseSchema` in `@objectstack/spec`) and the docs page now say which package's page or dashboard the bundle holds when several packages ship the name. Only descriptions change.
