---
'@objectstack/rest': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

fix(rest): a record opens the same page from the app bundle as from the page list when the app's navigation names one of the object's record pages

Clause-②: no
Metadata-protocol: none

The console loads an app with one request, `GET /api/v1/meta/app/{appId}/bundle`. A record opens on the page that is declared for the app, then on the object's default page, then on the first record page that is not a print page. The bundle put the pages that the navigation names first. So when the navigation named a record page of an object, a record could open one page from the bundle and another one from the page list.

- The record pages of the objects that a bundle holds now always stand in the order of the page list. No page is added or left out. Every other page that the navigation names, such as a home page or a list page, still comes first.
- **Records that open another page from now on:** those of an object for which the app's navigation names a record page that is not a print page, when another such page stands before it in the page list, and no page of the object is declared for the app or as the default. They open the first such page in the list, as they already did without the bundle.
- To choose the page yourself, list the app in `apps` on the page that its records should open, or set `isDefault: true` on the page that they should open in every app. Both already decide before the order does.
- An answer whose order changes gets a new `ETag`, so a console that holds the earlier answer downloads it once more. The answer for an app whose navigation names no record page of its objects does not change.
- `@object-ui/app-shell`: when an object lists a print page before its other record pages, and no page is declared for the app or as the default, the console loads the objects of the page it draws. Before, it loaded the objects of the print page, so a related list on the record could be missing. When the print page is the only record page, the standard record page now shows every related list too.
- `@objectstack/spec`: the reference of the bundle's answer says that the record pages of the objects it holds keep the page list's order. The schema does not change.
