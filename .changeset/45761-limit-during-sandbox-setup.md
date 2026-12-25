---
"@objectstack/runtime": patch
---

fix(runtime): a time limit that runs out while the sandbox is being set up answers with the limit, not a setup error

Clause-②: no
Metadata-protocol: none

A job, a hook or an action with a short time limit on a busy server could reach that limit before its first line ran. The error then named an inner step, such as "failed to install the query argument encoder: interrupted". If the limit stopped the step that hands over the input, the body could run without its input. The run now ends with the same message as any other run over its limit, "exceeded CPU budget of 40ms", and an action's caller reads the usual sentence about the limit. What counts against the limit has not changed, and a setup step that fails for another reason keeps its own message.
