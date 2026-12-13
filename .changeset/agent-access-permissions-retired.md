---
"@objectstack/spec": minor
---

feat(spec)!: an agent no longer declares `access` or `permissions`

Clause-②: no (narrowing)

Metadata-protocol: narrowed

<!-- adr-0087: registered agent-access-permissions-removed, agent-access-permissions-retired -->

**BREAKING** accept-set narrowing on the agent surface (`@objectstack/spec`), ADR-0049 enforce-or-remove.

An agent carries no gate of its own. It acts as the person who runs it, so it reads and changes only what that person's permission sets grant, and whether a person may use AI at all is the deployment's setting. The two keys that declared a per-agent gate, `access` (an allow-list of user ids or positions) and `permissions` (entries a caller had to hold all of), are retired.

- **FROM → TO.** `defineAgent({ …, access: [...], permissions: [...] })` → `defineAgent({ … })`. Nothing on the agent replaces them.
- **The one-line fix.** Delete `access` and `permissions` from the agent. `os migrate meta --from 18` lists the edits for existing sources, and `--write` applies them. A stored row is converted when it is read (the `agent-access-permissions-removed` conversion), so an agent saved with either key keeps loading. Then decide whether the agent should still ship to everyone who may use AI: narrow what people can reach through their permission sets and positions, or switch the agent off with `active: false`.
- **What the parse says.** "`agent.access` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — an agent carries no gate of its own: …" and "`agent.permissions` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — an agent carries no gate of its own: …". TypeScript rejects either key on an `Agent`. The spellings `allowedUsers`, `users` and `audience`, which used to be answered with a rename onto `access`, are answered with the retirement. The answers for `visibility`, `tenantId`, `guardrails.allowedTopics` and a skill's `permissions` no longer point at the two retired keys.
- **Unchanged.** `surface`, `active` and every other agent key.

The retirement kit: the `retiredKey()` tombstones on `AgentSchema`; the D2 conversion `agent-access-permissions-removed` (protocol 19, retired from the load path, reaching every `agents[]` entry); `RETIRED_KEYS_BY_MAJOR[19]` rows `ai/Agent:access` and `ai/Agent:permissions`; the D3 entry `agent-access-permissions-retired`; the liveness rows `agent.json` `access` and `permissions`, now `dead` with a REMOVED note.
