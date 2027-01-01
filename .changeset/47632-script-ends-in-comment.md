---
"@objectstack/lint": patch
"@objectstack/runtime": patch
---

fix(lint,runtime): a script whose last line is a `//` comment is accepted and runs

Clause-②: yes (widening)
Metadata-protocol: none

The body of a hook, an action, a job or a flow's `script` step is placed inside an async function, and the closing brace stood on the script's last line. A script that ended in a `//` comment commented that brace out, so Studio, `os push`, `os validate` and `os build` refused it with `SyntaxError: Unexpected end of input`. The brace now has a line of its own. A script that really ends too early is still refused, and the line named is one of its own.
