---
'@object-ui/app-shell': patch
---

fix(studio): an agent's test run, its runs list and its on/off switch name the package holding the agent

Clause-②: no
Metadata-protocol: none

Two packages can hold one agent name. On such an agent's Studio page, the Test run button and the Runs tab sent the bare name. The run and runs doors then refused with 409 and asked for the agent to be addressed by its package. The page now sends the package holding the agent as `?package=`, on the run and on every page of the runs list.

The package is the one the page addresses: its layered read's package, else the `?package=` in the page address. It falls back to the served definition's `_packageId`. An authored agent's layered read carries no `_packageId`, so on a live page the activation switch has so far read and written by the bare name as well. It now takes the same package.

An agent the page addresses with no package still sends none, as before. The background and web-search reads don't take a package and are unchanged.
