---
'@objectstack/plugin-audit': patch
---

fix(plugin-audit): a reaction read that names its comments returns every reaction on the readable ones, however many there are

Clause-②: no
Metadata-protocol: none

A caller-scoped read of `sys_comment_reaction` whose `where` names the comments it reads (`comment_id` equal to one id, or `comment_id: { $in: [...] }` of at most 2,000 ids, at the top of the `where` or in a top-level `$and`) is now answered from those comment ids: the gate asks which of them the caller can read and keeps their reactions, without first scanning reaction rows. Both discussion surfaces read reactions this way. Before, the gate scanned at most 2,000 reaction rows of the read and kept only the comments those rows named, so on a thread with more than 2,000 reactions the reactions of comments past that window were missing, `count` and `total` were short, and a paged read stopped early, with no error.

Who can read what is unchanged: a reaction is still readable exactly when its comment is, and the reactions of a comment the caller cannot read stay out. A read that names no comment ids keeps the bounded 2,000-row scan and its existing warning; past that window it still omits reactions, so scope such a read by `comment_id`. Nothing to do on upgrade.
