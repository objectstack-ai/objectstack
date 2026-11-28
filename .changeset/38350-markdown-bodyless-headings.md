---
'@objectstack/service-knowledge': patch
---

fix(service-knowledge): the `markdown` split keeps every heading with no body, under its own path

Clause-②: no
Metadata-protocol: none

On `split.strategy: 'markdown'`, a heading whose section has no text was carried into the next section as a leading line. A parent whose children all had no body was in no passage at all, the children were filed under the next chapter's heading path, and of a run of such headings at the end of a document only the last was kept.

Now a heading with no body is named by the next section's heading path when that section is its descendant (as before), and is otherwise a passage of its own: its heading path, under its own path. It is never a line of another heading's passage, and no heading line is lost. A heading too long for the passage bounds on its own is cut by characters instead of dropped.

Which passages change: on `markdown` sources only, the passages of documents with a heading that has no body text and is not followed by one of its own sub-headings. Such a heading becomes its own short passage, and the section after it no longer starts with that heading's text. Sources on `whole` or `recursive` give the same passages as before.

The `markdown` split algorithm version moves from 1 to 2 (ADR-0161 K7), so the index of every `markdown` source built by an adapter that takes passages reads as built under another fingerprint and is rebuilt once, as a new generation. `whole` and `recursive` sources keep their fingerprint and are not rebuilt.

What to do: nothing. The boot pass, a source reload or the reconcile rebuilds each such source once, as it does after any split setting change; `os knowledge rebuild` rebuilds one now.
