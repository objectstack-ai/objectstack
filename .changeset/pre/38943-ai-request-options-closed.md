---
'@objectstack/spec': patch
---

fix(spec)!: the nested `options` of `POST /api/v1/ai/chat` and `POST /api/v1/ai/complete` names the keys the hosted doors honour, and refuses the rest

Clause-②: no (narrowing)
Metadata-protocol: none

**BREAKING** for a caller that types its AI request against `AiChatRequest` or `AiCompleteRequest`, or validates one with `AiChatRequestSchema` or `AiCompleteRequestSchema`. `options` was an open record that accepted any key, while the hosted AI doors read only `model`, `temperature` and `maxTokens` there (and, on `/chat`, `tools` for a caller who holds the build permission) and silently dropped every other key, as the hosted service's own contract review recorded. The schemas are now closed to those keys: `AiCompleteRequest.options` takes `model`, `temperature` and `maxTokens`; `AiChatRequest.options` takes those three and `tools`. Any other key, such as `stop` or `toolChoice`, is refused by the schema and is a type error in the request types, instead of being accepted and ignored.

The keys that are refused now never had an effect at the hosted doors, so a request that sent one behaves the same once the key is deleted. The first-party console sends no nested `options`, and the client SDK passes the request through unchanged. A flat top-level `model`, `temperature` or `maxTokens` on a chat request still wins over its nested twin.

<!-- adr-0087: not-required (no-migration-prescription) No metadata key, accepted metadata value or metadata type changes and nothing stored is rewritten: the narrowed shape is the JSON body of two AI HTTP requests, which no metadata file carries and objectstack migrate meta cannot reach; the keys it refuses were dropped unread by the hosted doors, so deleting one changes nothing a caller observes. -->
