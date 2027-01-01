---
'@object-ui/app-shell': patch
---

fix(console): a position or queue created a moment ago shows its name in lists, not its id

Clause-②: no
Metadata-protocol: none

An administrator who creates a position and then adds it to a queue sees the position's name in the queue's Members list at once. Before, the list showed the stored id, such as `position_epmkzs`, until the page was reloaded. The same holds for the other lists that name a position, a queue, an object, a setting, a sharing rule or a scheduled job. A sharing rule published a moment ago is no longer called deleted.
