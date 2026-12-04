---
"@object-ui/fields": patch
---

fix(fields): the notification topic and channel pickers put a real match before the typed text

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator editing a notification preference or a notification template, in the topic and channel pickers.

- **A listed value that matches what you typed comes first.** Once you type in the topic or channel picker, a listed value whose name or shown words are what you typed (in any case) comes first, then one that starts with it, then one that only contains it. The "Use «text»" row is now last, so pressing Enter after typing part of a topic, a channel in another case (`Inbox`), or the words a value is shown by (`All topics`) stores that listed value instead of the typed text. With no match the row is the only one, and Enter still stores exactly what you typed. The row stays available whenever the typed text is not itself a listed value, so a value outside the list can still be entered.
