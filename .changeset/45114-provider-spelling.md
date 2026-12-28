---
'@objectstack/service-settings': patch
---

fix(service-settings): the structured output provider list on the AI settings page is translated, and Traditional Chinese spells each provider one way

Clause-②: no
Metadata-protocol: none

On Setup › AI Model Service, the structured output provider list kept the remark `(OpenAI-compatible)` in English in every other language. It now reads the same as the default provider list in all of them.

In Traditional Chinese the provider switches, the structured output list and the message shown when a save is refused used Simplified characters for two providers. They now read `阿里通義 DashScope` and `矽基流動 SiliconFlow`, as the rest of the page does.

Stored provider values are unchanged.
