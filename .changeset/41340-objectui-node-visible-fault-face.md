---
'@objectstack/skills': patch
---

fix(skills): the objectui guides state that a page node whose `visible` or `hidden` reads an unpublished root is not rendered

Clause-②: no
Metadata-protocol: none

Two guides of the `objectui` skill said a page node whose `visible` reads a root nothing published is shown: `guides/schema-expressions.md` ("fails soft to `true`", "now shown on every row") and `guides/auth-permissions.md` ("the node is shown to everyone"). The renderer withholds such a node: a declared `visible` that cannot be evaluated fails closed, and a `hidden` that cannot be evaluated hides the node as it did before, so the node is absent under either key, with one console warning. Both guides now say so. What they say about a text key is unchanged and still true: `content` built from a missing root prints the template's own source characters.

An agent that followed the old sentences expected a node gated on a missing root to be on screen and looked for the wrong fault when it was not. Neither guide is longer than it was. Nothing an author can write changes.
