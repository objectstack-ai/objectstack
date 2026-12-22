---
'@objectstack/service-print': patch
---

fix(service-print): printing a record to a PDF checks the print page of the app you print from

Clause-②: no
Metadata-protocol: none

When two installed apps each shipped a print page of the same name, for example `document`, the print door (`POST /api/v1/print/records`) looked the page up by its name alone and judged the page of the app installed first. The other app's print was refused with "The page 'document' is not a record page of ...", although its own page exists, or it was let through on the first app's page. The door now judges the page of the app the request names, by package id or by app name, whichever app was installed first. When an app opens another app's record, the page of the app that ships the record's object is used.

One app alone, a page another package adds, and a page customized in the environment print as before.

- **A print that is now refused.** When the app's own page of that name declares no `print`, the answer is "The page ... does not declare 'print'", where the door used to go by the other app's page. Declare `print` on that page.
- **Not changed.** When both apps' pages of one name are for the same object, the console page that is printed is still the one installed first. Give the two pages different names.
