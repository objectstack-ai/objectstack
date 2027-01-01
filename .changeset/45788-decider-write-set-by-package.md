---
'@objectstack/lint': patch
'@objectstack/metadata-protocol': patch
---

fix(lint,metadata-protocol): the warning about an approver who may not write reads the right permission set where two packages hold one of the same name

Clause-②: no
Metadata-protocol: none

`flow-decider-write-ungranted` found a position's permission set by its name alone and took the last one. Where a customer's own set had the name of an installed app's set, saving a flow could warn about an approver who may write, or say nothing about one who may not.

The rule now finds the set as a run does: the set of the package that declares the position, else the one holder among that package's dependencies. A set added to a position in Setup together with its package is that package's set. This holds on a save, on "Publish all", on a change made in Setup, and in `os validate`, `os build` and `os lint`.

Where a run refuses the name because several packages hold it, the rule says nothing. With one set of a name, nothing changes. It is still a warning and never refuses.
