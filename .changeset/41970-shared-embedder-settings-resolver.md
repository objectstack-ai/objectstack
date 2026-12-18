---
'@objectstack/embedder-openai': patch
'@objectstack/service-knowledge': patch
---

feat(embedder-openai): one resolver turns the `ai.embedder_*` settings into an embedder, for the server and the retrieval benchmark alike

Clause-②: yes
Metadata-protocol: none

`@objectstack/embedder-openai` exports a pure resolver and a builder for the `ai.embedder_*` settings, so every caller that builds an embedder from those settings builds the same one. This widens the package's public surface; nothing is removed or renamed.

- `resolveEmbedderSettings(values)` takes the saved `ai` values (`embedder_provider`, `embedder_api_key`, `embedder_base_url`, `embedder_model`, `embedder_dimensions`, `embedder_batch_size`) and answers `disabled`, `invalid` (the setting at fault and why) or `resolved` (`ResolvedEmbedderSettings`: provider, preset, endpoint, key, model, width and batch cap). The rules are the ones the knowledge service already applied: a base URL only for `custom` and `azure`, number keys as positive integers (also as decimal text, as an `OS_AI_EMBEDDER_*` override hands them over), only a saved batch size as the cap, held to the model's documented cap, and the Ollama stand-in key when Ollama has none.
- `createEmbedderFromSettings(settings)` builds the embedder it resolved; `embedderSettingsHost(settings)` names the endpoint's host for a log line.
- `EMBEDDER_BASE_URL_PROVIDERS` and `OLLAMA_STAND_IN_API_KEY` name the two rules a caller may need on their own.

`@objectstack/service-knowledge` now builds its boot-time embedder through this resolver. What it registers, and every message it logs, are unchanged.
