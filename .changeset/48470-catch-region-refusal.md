---
"@objectstack/spec": minor
"@objectstack/service-automation": minor
---

feat(service-automation): a try_catch node's catch region reads the refusal's own sentence

Clause-②: yes (widening)
Metadata-protocol: added

When the step inside `try` was refused, the error bound to `errorVariable`
(default `$error`) now also carries `userMessage`, the sentence the refusal's
producer marked for people, and `innerRefusal`, the refusal's `code` and
`message` without the step's name in front. They mean what the same two members
of a failed run mean. A validation rule, a state machine and a hook's plain
`throw` mark no sentence, so theirs is `innerRefusal.message`. A crash carries
neither. `message` and `code` are unchanged.
