---
"@objectstack/cli": patch
---

fix(cli): the text of a bundled `handler` has no indentation

The build bundles a `handler` function from `logic/` into the script that the sandbox runs. It left the indentation in, and that counted towards what a hook, an action or a job may have (32 KB and 192 KB). The text now has no blank space that the script does not need, which takes about a fifth off a large one. The limits are the same. The names are still those of the sources, each statement begins a line, and a place in an error still leads to the file and line.

Nothing to do. The next build writes another text for every such handler, so an artifact differs from the last one even when its sources do not.

Clause-②: yes (widening)
Metadata-protocol: none
