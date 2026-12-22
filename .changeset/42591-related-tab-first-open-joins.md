---
'@object-ui/app-shell': patch
---

fix(record page): the first open of a record after a page load reads its opening related tab inside the page's follow-up request

Clause-②: no
Metadata-protocol: none

The first record opened after a page load, and every full reload of a record page, still read the related tab the page opened on with a request of its own, beside the page's follow-up request that could carry it: the page learns which tab it opens on only once it has laid out, and its follow-up request was fixed when the page asked its data, before that. The follow-up request is now built when it is sent, once the record has answered, so a tab the page has laid out by then is asked at the tab's window inside it and draws its rows from that answer: one request fewer on those opens. Where the record answers before the page has laid out, the follow-up request goes out at once as before and the tab still reads its own rows; the request is never held back for the layout.
