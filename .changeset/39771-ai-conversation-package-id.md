---
'@objectstack/spec': minor
'@objectstack/client': minor
---

feat(spec,client): the AI conversation schemas and `client.ai.conversations` carry the app a conversation was started in (`packageId`)

Clause-②: yes (widening)
Metadata-protocol: added

The hosted AI service records the app a conversation is started in and lists conversations by app, and now the contract declares it. `AiConversationSchema`, `CreateAiConversationRequestSchema` and `ListAiConversationsRequestSchema` each gain an optional `packageId`:

- On a conversation row it is the package id of the app the conversation was started in. It is absent, never null, when no app was recorded.
- On `POST /api/v1/ai/conversations` it names that app. Omitted, null or an empty string records no app, and a value that is not a package id is refused with 400 `VALIDATION_ERROR`. A well-formed value is recorded only when it is the package of an app the caller can see; otherwise it is dropped without an error and the conversation is created with no app. The response is the stored row, so read its `packageId` to know whether the app was recorded.
- On `GET /api/v1/ai/conversations` it lists only the caller's conversations started in that app. Omitted, every conversation is listed.

`@objectstack/client`: `ai.conversations.create({ packageId })` sends it in the body, `ai.conversations.list({ packageId })` sends it as the `packageId` query parameter, and the returned rows carry it in their type. Every key is optional, so existing calls are unchanged.
