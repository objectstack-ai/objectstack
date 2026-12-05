---
'@objectstack/cli': patch
---

fix(cli): the `./hook-body` capability extractor reads a handle bound across a line break or a comment, as the publish rule does

Clause-②: no
Metadata-protocol: none

Who sees it: code that calls the published `@objectstack/cli/hook-body` entry directly on a handler whose source keeps its line breaks and comments. `os build` is unaffected: it loads the config through a bundler that reprints each handler on one line without comments.

- **A bound handle is read across a line break or a comment.** In `const repo = ctx.api` followed by `.object('x');` on the next line (or after a `//` or `/* */` comment), and then `repo.update(…)`, the extractor now infers `api.write` (and `api.read` for a read leaf), as the publish rule already did. Before, it inferred nothing for that spelling, so the lowered body drew a capability finding from the publish rule that the same body written on one line did not.
- Nothing an author writes is accepted or refused differently: the publish rule and the metadata schema are unchanged.
