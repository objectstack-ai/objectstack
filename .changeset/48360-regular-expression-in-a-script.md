---
'@objectstack/spec': minor
---

fix(spec)!: an undeclared refusal code, reason or text key is refused also where a regular expression stands before it on the line

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none (no published skill says how a save reads the code of a script)

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling or stored shape changes; what is refused is a code, reason or text key that the same rule already refuses on every other line, and which the runtime already answers as a fault -->

**BREAKING** A save and a build refuse a hook or an action whose script throws a refusal code or reason, or asks for a text key, that the definition does not declare. That reading did not know regular expressions. In `url.replace(/^https?:\/\//, '')` it took everything after the `//` for a comment, and a quote or a backtick inside a regular expression could open a string that is none. So an undeclared name after one was let through, and the person got a general message in place of the declared one. Such a script is now refused, with the same message as on any other line. A hook with `batch: true` that reads a member of one record after a regular expression is refused in the same way.

Fix: declare the code, the reason or the text key that the message names, or use a declared one.

A script that was refused wrongly, because a regular expression holds text that looks like a throw, is now accepted.
