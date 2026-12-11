---
'@objectstack/rest': patch
---

feat(rest): the `/meta` reads serve a skill's `instructions` only to callers who may author metadata

Clause-②: no
Metadata-protocol: none

The `/meta` reads served every skill whole to every member, so the text a skill puts in front of the model (internal policy, approval thresholds, and the platform's own `ask` instructions) was readable by anyone in the environment. On the `/meta` reads, over both transports, a caller that holds neither `manage_metadata` nor `studio.access` now gets each skill without its `instructions` key. This covers `GET /api/v1/meta/skill`, `GET /api/v1/meta/skill/NAME` (cached and uncached), the qualified read, `?state=draft`, `?preview=draft`, `/layers`, `?layers=true`, `/published`, and the runtime dispatcher's `/meta` reads. All other keys are served as before, and no other metadata type changes. Two other read paths are not changed by this release: the MCP `prompts/get` projection of skills and the package export.

Callers holding `manage_metadata` or `studio.access` still read and edit skills whole. Because every caller the save door admits is in that group, a skill loaded in Studio and saved back keeps its instructions. Holding `setup.access` alone does not admit a caller. The stored skill is unchanged, and the runtime that loads skills (the `ask` prompt and package skills) reads the store directly, so it behaves the same. On the cached item read, the `ETag` now differs between a member and an author, so neither is answered `304` for the other's body.
