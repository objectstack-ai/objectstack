---
'@objectstack/spec': patch
'@objectstack/mcp': patch
---

feat(spec): a registry tool's execution context says whether a person or an agent is acting

Clause-②: yes (widening)
Metadata-protocol: none

`ToolExecutionContext` gains two optional members beside `actor`: `principalKind` and `onBehalfOf`, in the same words and value sets as `ExecutionContext.principalKind` and `ExecutionContext.onBehalfOf`. A consumer whose rule depends on who is acting (a person, an AI service account acting for itself, or an agent acting for a person) reads the kind there instead of re-deriving it from the actor's id; a context that has an actor and no kind is one whose producer did not say, never a person by default.

`@objectstack/mcp`: the stdio bridge (`OS_MCP_STDIO_API_KEY`) now writes `principalKind` on every registry tool call that has an actor, from the kind the key's context carries (a person's key `'human'`), and `onBehalfOf` when the context carries one. An AI service account's key is `'agent'` with no `onBehalfOf`. Both are copied only when the host context carries them, never defaulted, so the values are the ones the tool-call interceptor's principal already reports for the same call. Nothing else in the context changes, and a registry that ignores the new members runs exactly as before.
