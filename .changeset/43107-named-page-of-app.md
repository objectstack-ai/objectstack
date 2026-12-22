---
'@object-ui/app-shell': patch
'@object-ui/react': patch
---

fix(app-shell): a record opened or printed on a named page uses the page of the app it is opened in

Clause-②: no
Metadata-protocol: none

When two installed apps each shipped a record page of the same name for the same object, for example `document`, the console drew the page of whichever app came first, on screen and in the printed PDF. A user of the second app could print an invoice on the first app's layout, and nothing on the screen said so.

The console now draws the page of the app in the address (`/apps/APP/OBJECT/record/ID/page/PAGE`). When that app ships no such page for the object, it draws the page of the package that ships the object, and otherwise the first page of that name, as before. The print door (`POST /api/v1/print/records`) judges the page in the same order, so the page that is printed is the page that was checked. Giving the two pages different names is no longer needed.

One app alone, a page customized in the environment, and the page a record opens on when the address names none are unchanged. A name that is not a record page of the object still answers "not found".
