---
'@objectstack/service-settings': patch
---

fix(service-settings): AI and SMS provider names no longer show Chinese outside the Chinese languages

Clause-②: no
Metadata-protocol: none

The AI Model Service page named some providers with Chinese characters in every language. Outside the Chinese languages they now read:

- `Alibaba Cloud DashScope`
- `SiliconFlow`
- `Zhipu BigModel` and `Volcano Engine Doubao` (embedding provider list)

The examples in the embedding help use the same Latin names, and so does the message shown when a save is refused. On the SMS Channel page, `Aliyun SMS`, the sign name and the default template code lost the Chinese text in brackets.

Simplified and Traditional Chinese read as before. Stored provider values are unchanged.
