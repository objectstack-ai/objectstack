---
'@object-ui/i18n': patch
---

fix(studio): the sync wizard no longer blames page 2 for any request of a source test that failed

Clause-②: no
Metadata-protocol: none
Skills-docs: none — the words of one message on a screen

When a test of a web service read the first page but another of its requests brought no records, the wizard said that the service did not answer page 2. The failed request can also be the last one, which compares page 1 with an answer to a request that names no page, and a slow or busy service is enough for that.

The message now says that not every request of the test was answered with records, and to test again in a moment if the service is slow or busy. It says to choose "It does not page" only if these are all its records: with more pages, that choice would leave the rest out.
