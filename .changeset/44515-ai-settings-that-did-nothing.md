---
'@objectstack/service-settings': patch
---

fix(service-settings)!: the AI settings page drops the two recording switches, and its output and timeout limits are blank until somebody sets them

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key, accepted metadata value or public export changes, and no stored row is rewritten; what narrows is the settings door's answer to a write naming two retired keys of the `ai` settings page, which had no effect and has no rewritten form -->

Four settings on **Setup › AI** could be saved and nothing read them.

**BREAKING**: **Record traces** (`ai.trace_enabled`) and **Log full prompts** (`ai.log_prompts`) are removed.

- Neither switch ever changed what was recorded. Usage and cost records are written exactly as before, and they hold no prompt and no reply.
- `PUT /api/settings/ai` answers a body that names either key with `400 UNKNOWN_KEY` and saves nothing of that body, and `settings.get('ai', …)` refuses both keys. Fix: leave the two keys out.
- A value saved earlier stays stored and is not served. `OS_AI_TRACE_ENABLED` and `OS_AI_LOG_PROMPTS` are not read; remove them when convenient.

**Max output tokens** (`ai.max_tokens`) and **Request timeout** (`ai.request_timeout_ms`) no longer declare a default.

- The page showed 4096 and 60000, which nothing applied. Both rows are now blank until somebody sets them, and the help text says that blank means the model's own limit and the AI service's own limit. Unset, `settings.get` answers `null` with `source: 'default'`.
- A value somebody saved, or pins with `OS_AI_MAX_TOKENS` or `OS_AI_REQUEST_TIMEOUT_MS`, is what the AI runtime applies. **That needs the AI runtime release that reads these two keys**; with an earlier one they still have no effect.
- **Check this before you upgrade the AI runtime:** a value saved on this page long ago starts to act then. A low output limit cuts answers short, and a short timeout stops slow ones. Clear the row to go back to the runtime's own limits.

An `OS_*` variable for a number setting that declares no default is now served as a number, not as text. It applies to the two keys above and to `OS_AI_EMBEDDER_DIMENSIONS`.
