---
'@objectstack/service-print': patch
---

Printing a record to a PDF uses the print page of the app you print from.

When two installed apps each shipped a print page of the same name, for example `document`, the print door
(`POST /api/v1/print/records`) looked the page up by its name alone and found the page of the app installed first.
Printing from the other app was refused with "The page 'document' is not a record page of ...", or was judged on the
first app's page. The door now reads the page of the app the request names, by package id or by app name, whichever app
was installed first. An app that opens another app's record prints it on the page of the app that ships the record's
object. One app alone, a page another package adds, and a page customized in the environment print as before.

One print that used to succeed is now refused: when the app's own page of that name declares no `print`, the answer is
"The page ... does not declare 'print'" instead of a PDF made from the other app's settings. Declare `print` on that
page.

Clause-②: no
Metadata-protocol: none
