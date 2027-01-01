---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): after an export, the page lists what the package file lacks

Clause-②: yes (widening)
Metadata-protocol: none

Export on a package's Overview page in Studio downloaded the file and said "Package exported.", also when the package holds things that the file does not carry: the connection details of a datasource, code, settings of the server, or a connector's header and environment-variable maps. The page now lists each of them in a card, with its type, count and names where the server gives them (a connector's map with its connector and place), why the file lacks it and what to do about it, in the words of `os package export`. The card stays on the Overview page until the person closes it, exports again or leaves the page. A file that lacks nothing is announced as before. English and Chinese.
