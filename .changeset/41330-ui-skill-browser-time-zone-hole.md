---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui teaches the `${ctx.browserTimeZone}` target hole

Clause-②: no
Metadata-protocol: none

The actions rule now names `${ctx.browserTimeZone}` in an action `target`: the viewer's IANA time zone (for example `Asia/Singapore`), which the console sends with the click. It says that a call whose body carries no `browserTimeZone` member (an agent, a plain REST call) is refused 400, and that a misspelt hole such as `${ctx.timezone}` or `${ctx.tz}` fails `os validate`, on a page's action blocks too. Before, an agent following the skill did not know the hole and could write a spelling the platform refuses.

The new sentence is paid for inside the same file, which stays at its size ceiling: two headline restatements, a pointer back to the skill's own table, one example comment, one example `icon` line, one sub-heading and some emphasis marks are gone. No rule was removed.

Nothing an author can write changes.
