---
'@objectstack/spec': minor
'@objectstack/cli': patch
---

feat(spec)!: retire an agent's `model.topP` — no runtime sent it to a model

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed — skills/objectstack-ai/SKILL.md

<!-- adr-0087: registered agent-model-top-p-removed, agent-model-top-p-retired -->

**BREAKING** key removal on `AIModelConfigSchema` (`@objectstack/spec/ai`), an agent's `model` block. The key declared a nucleus-sampling cutoff, and no runtime ever read it: the AI runtime that executes agents builds a model request from the model name, `temperature` and `maxTokens` of the block and nothing else, so an agent that declared `topP: 0.5` was answered exactly as one that declared nothing. Its old spellings `top_p` and `nucleus`, which the parse used to steer onto `topP`, are now answered with the same fact.

| FROM | TO |
|:--|:--|
| `model: { model: 'gpt-4o', temperature: 0.2, topP: 0.9 }` | `model: { model: 'gpt-4o', temperature: 0.2 }` — tune `temperature` to make the answers more or less varied |

The one-line fix: delete `topP` from every agent's `model` block; `os migrate meta --from 18 --write` deletes it from agent sources. Writing it after upgrade fails `tsc` (the input type is `never`) and fails the parse with that prescription. The key had no default, so no toolchain wrote it for an author: agents built and stored without it load unchanged. The model name, `temperature` and `maxTokens` are unchanged.

The retirement kit:

- **`@objectstack/spec`**: `topP` is a `retiredKey()` tombstone on `AIModelConfigSchema`; the aliases `top_p` and `nucleus` move to the block's guidance and answer with the retirement. The D2 conversion `agent-model-top-p-removed` (lossless, retired from the load path) deletes the key from `agents[]` on every data-at-rest seam (stored rows, built artifacts, `os migrate meta`); the D3 entry `agent-model-top-p-retired` names what the upgrade still owes: whether an agent whose author wrote a cutoff should move its `temperature` instead. The key is registered in `RETIRED_KEYS_BY_MAJOR[19]`. The liveness ledger's `model` row records the removal.
- **`@objectstack/cli`**: `os explain agent` describes the `model` block without `topP`.
