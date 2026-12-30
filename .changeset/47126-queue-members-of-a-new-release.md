---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): the people a new release of a package puts into its queue get the records that a sharing rule shares with the queue

Clause-②: no
Metadata-protocol: none

An app can declare a queue with its members, and a sharing rule that shares records with it. When a new release of the package declared the queue with other members, the next start took the records away from the old members, which is right. The new members saw none of the records that were there already, and a restart did not help. Now the first start that finds the members changed gives the new ones what the rule declares, in the background after the server begins to listen.

- The old members lose the access before the server listens, as before.
- A start that finds the members as they were costs nothing more. The order of the members, or one named twice, is no change.
- Members an administrator adds to the queue, and queues of an organization's own, work as before: the write that changes them recomputes the rule.
- Also fixed: where a deployment serves a rule once for all organizations, and the package of its queue was away at a start, a queue of an organization's own with that name now gets the rule's records too.

**At the first start of this release,** each rule that shares with a declared queue is checked once. The check reads who holds the rule's grants and who is in the queue, in each organization, and none of the rule's records. The rule is computed again only where a member of the queue holds fewer of its grants than another holder, or none. That is also the case where the queue has members in an organization that has no record the rule matches.

**What an affected deployment has to do:** usually nothing, because the check finds a member that an earlier upgrade left without grants. It cannot tell where everybody in the queue was left out by that upgrade and has been given the same number of records since. Then have the rule evaluated once: `POST /api/v1/sharing/rules/RULE_NAME/evaluate`, as a platform operator.
