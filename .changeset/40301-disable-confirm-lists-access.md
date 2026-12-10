---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the Disable package confirmation lists the positions and permission sets that go out of service and how many people lose the access they grant

Clause-②: no
Metadata-protocol: none

Setup › Installed apps › Disable said only that the package stops serving every user. A package that holds positions or permission sets (a self-built one that Setup made to hold a position, for example) took them out of service with it, and every holder silently lost that access. The confirmation now lists each position and permission set the package holds, read from `GET /packages/:id/export`, and says how many people lose the access, counted by the rules of the single-item deactivation confirm, each person once:

- holders of the package's positions;
- for each of its permission sets, the direct grants the resolver reads as this package's set (a grant bound to another package's set of the same name is not counted, nor is an unbound grant on a name two packages hold), and the holders of every position, of any package, whose definition lists the set and reaches this package's set;
- a set the `everyone` anchor lists says every signed-in member loses that access, rather than a count;
- a read longer than one page says "at least N people"; a read that is refused says the count could not be read, never `0`.

Expired assignments and grants are not counted. A package that holds neither shows the dialog as before. No server route or answer changes.
