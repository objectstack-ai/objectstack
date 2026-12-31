---
"@objectstack/skills": patch
---

fix(skills): the automation skill names the three things a flow's `script` step can run

Clause-②: no
Metadata-protocol: none

The skill said that a `script` step calls a registered function and nothing else. A step runs one of three: the script written in the step (`config.body`), a function of a syncable package's `logic/` (`config.handler`), or a function that the app's code registers (`config.function`). An assistant that builds over MCP, or in a syncable package, can now write the step.
