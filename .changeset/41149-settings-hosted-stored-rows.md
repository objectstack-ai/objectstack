---
'@objectstack/service-settings': patch
---

fix(service-settings): on a cloud-managed process, a stored row of a platform-managed settings key is no longer in force

Clause-②: no
Metadata-protocol: none

On a hosted environment (`OS_CLOUD_MANAGED=1`) the platform provides file storage and the AI provider, and no door shows or changes those settings. A row an administrator saved before that still outranked what the platform provides, and nobody could see or clear it: an environment could keep running on its own AI provider, on a model chosen earlier, or under an old upload limit.

Resolution now leaves such a row out. A key of `storage`, or a hidden key of `ai`, answers from its `OS_*` variable, else its default. The row is not deleted, and no history row is written or changed. An in-process reset of `ai` clears the served keys and leaves these rows alone; before, it was refused when one was stored. A write or clear that names such a key is still refused.

A self-hosted process answers exactly as before, and a hosted environment keeps its stored values of the `ai` keys it still serves (conversation titles, observability).
