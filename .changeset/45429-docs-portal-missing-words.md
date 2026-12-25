---
'@object-ui/console': patch
'@objectstack/rest': patch
---

fix(console): the docs portal says that something is missing only when it knows that it is (#45429)

Clause-②: no
Metadata-protocol: none

- The sidebar of the documentation pages said "No articles match" with nothing in its search field, for an app without documentation and when the list of documents had failed to load. It now says so only for a search. With no manual to list, it shows neither the sentence nor the search field.
- When the list of manuals, or the read of one name, failed, `/docs/NAME` said that no book or document with that name is installed, and the documentation page of an app without listed documents said that the app ships none. Both now say that the documentation could not be loaded, with the reason the server gave. Documents that were listed still open. A name that is really missing is still reported as not installed.
- `GET /meta/TYPE/NAME?layers=true` words the refusal of a manual in the language of the request for a reader without a session, as the plain read does.
