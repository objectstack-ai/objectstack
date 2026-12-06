---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
---

fix(spec): the app inspector's Label, Description and Active rows show help in the author's language

Clause-②: no
Metadata-protocol: none

Who sees it: anyone editing an app in Studio under a non-English locale.

- **The three rows carry their own help text.** Before, they had none, so the form showed the schema's English description ("App display label", "App description", "Whether the app is enabled") even when the rest of the form was translated.
- **Every bundled locale translates it.** zh-CN, zh-Hant, ja-JP, ko, es-ES, fr, de, pt-BR, ru and ar each ship their own wording of the new help text in the platform metadata-form packs.
- Nothing an app author writes changes; the `app` schema is untouched.
