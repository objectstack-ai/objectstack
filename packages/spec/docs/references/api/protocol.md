# Protocol schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

> This reference is split into 3 files, each small enough for GitHub to show as a document.

- Part 1: [AiAgentCapabilities](#aiagentcapabilities), [AiAgentChatRequest](#aiagentchatrequest), [AiAgentSummary](#aiagentsummary), [AiAgentsResponse](#aiagentsresponse), [AiChatRequest](#aichatrequest), [AiChatResponse](#aichatresponse), [AiCompleteRequest](#aicompleterequest), [AiConversation](#aiconversation), [AiConversationMessage](#aiconversationmessage), [AiMessage](#aimessage), [AiModelsResponse](#aimodelsresponse), [AiPendingAction](#aipendingaction), [AiPendingActionStatus](#aipendingactionstatus), [AiStreamChunk](#aistreamchunk), [ApproveAiPendingActionFailureDetails](#approveaipendingactionfailuredetails), [ApproveAiPendingActionResponse](#approveaipendingactionresponse), [AuditMetaItemRequest](#auditmetaitemrequest), [AuditMetaItemResponse](#auditmetaitemresponse), [AutomationActionsResponse](#automationactionsresponse), [AutomationTriggerRequest](#automationtriggerrequest), [AutomationTriggerResponse](#automationtriggerresponse), [BatchDataRequest](#batchdatarequest), [BatchDataResponse](#batchdataresponse), [BuildProbeReport](#buildprobereport), [CheckPermissionRequest](#checkpermissionrequest), [CheckPermissionResponse](#checkpermissionresponse), [CloneDataResponse](#clonedataresponse), [CreateAiConversationRequest](#createaiconversationrequest), [CreateDataRequest](#createdatarequest), [CreateDataResponse](#createdataresponse), [CreateManyDataRequest](#createmanydatarequest), [CreateManyDataResponse](#createmanydataresponse), [DeleteDataRequest](#deletedatarequest), [DeleteDataResponse](#deletedataresponse), [DeleteManyDataRequest](#deletemanydatarequest), [DeleteManyDataResponse](#deletemanydataresponse), [DeleteMetaItemRequest](#deletemetaitemrequest), [DeleteMetaItemResponse](#deletemetaitemresponse), [DestructiveChangeIssue](#destructivechangeissue), [DiffMetaItemRequest](#diffmetaitemrequest), [DiffMetaItemResponse](#diffmetaitemresponse), [DisablePackageRequest](#disablepackagerequest), [DisablePackageResponse](#disablepackageresponse), [EnablePackageRequest](#enablepackagerequest), [EnablePackageResponse](#enablepackageresponse), [FieldStillShownBy](#fieldstillshownby), [FindDataRequest](#finddatarequest), [FindDataResponse](#finddataresponse), [FindReferencesToMetaResponse](#findreferencestometaresponse), [FlowRegistration](#flowregistration), [FlowRegistrationAtRestFinding](#flowregistrationatrestfinding), [FlowRegistrationRefusal](#flowregistrationrefusal), [GetDataRequest](#getdatarequest), [GetDataResponse](#getdataresponse), [GetDiscoveryRequest](#getdiscoveryrequest), [GetDiscoveryResponse](#getdiscoveryresponse), [GetEffectivePermissionsRequest](#geteffectivepermissionsrequest), [GetEffectivePermissionsResponse](#geteffectivepermissionsresponse)
- Part 2: [GetFieldLabelsRequest](protocol.part-2.md#getfieldlabelsrequest), [GetFieldLabelsResponse](protocol.part-2.md#getfieldlabelsresponse), [GetLocalesRequest](protocol.part-2.md#getlocalesrequest), [GetLocalesResponse](protocol.part-2.md#getlocalesresponse), [GetMetaDiagnosticsResponse](protocol.part-2.md#getmetadiagnosticsresponse), [GetMetaItemCachedRequest](protocol.part-2.md#getmetaitemcachedrequest), [GetMetaItemCachedResponse](protocol.part-2.md#getmetaitemcachedresponse), [GetMetaItemLayeredRequest](protocol.part-2.md#getmetaitemlayeredrequest), [GetMetaItemLayeredResponse](protocol.part-2.md#getmetaitemlayeredresponse), [GetMetaItemRequest](protocol.part-2.md#getmetaitemrequest), [GetMetaItemResponse](protocol.part-2.md#getmetaitemresponse), [GetMetaItemsRequest](protocol.part-2.md#getmetaitemsrequest), [GetMetaItemsResponse](protocol.part-2.md#getmetaitemsresponse), [GetMetaTypesRequest](protocol.part-2.md#getmetatypesrequest), [GetMetaTypesResponse](protocol.part-2.md#getmetatypesresponse), [GetNotificationPreferencesRequest](protocol.part-2.md#getnotificationpreferencesrequest), [GetNotificationPreferencesResponse](protocol.part-2.md#getnotificationpreferencesresponse), [GetObjectPermissionsRequest](protocol.part-2.md#getobjectpermissionsrequest), [GetObjectPermissionsResponse](protocol.part-2.md#getobjectpermissionsresponse), [GetPackageRequest](protocol.part-2.md#getpackagerequest), [GetPackageResponse](protocol.part-2.md#getpackageresponse), [GetPresenceRequest](protocol.part-2.md#getpresencerequest), [GetPresenceResponse](protocol.part-2.md#getpresenceresponse), [GetPublishedMetaItemResponse](protocol.part-2.md#getpublishedmetaitemresponse), [GetRecordFieldAccessResponse](protocol.part-2.md#getrecordfieldaccessresponse), [GetTranslationsRequest](protocol.part-2.md#gettranslationsrequest), [GetTranslationsResponse](protocol.part-2.md#gettranslationsresponse), [GetUiViewRequest](protocol.part-2.md#getuiviewrequest), [GetUiViewResponse](protocol.part-2.md#getuiviewresponse), [HistoryMetaItemRequest](protocol.part-2.md#historymetaitemrequest), [HistoryMetaItemResponse](protocol.part-2.md#historymetaitemresponse), [HttpFindQueryParams](protocol.part-2.md#httpfindqueryparams), [InstallPackageRequest](protocol.part-2.md#installpackagerequest), [InstallPackageResponse](protocol.part-2.md#installpackageresponse), [ListAiConversationsRequest](protocol.part-2.md#listaiconversationsrequest), [ListAiConversationsResponse](protocol.part-2.md#listaiconversationsresponse), [ListAiPendingActionsRequest](protocol.part-2.md#listaipendingactionsrequest), [ListAiPendingActionsResponse](protocol.part-2.md#listaipendingactionsresponse), [ListDraftsResponse](protocol.part-2.md#listdraftsresponse), [ListNotificationsRequest](protocol.part-2.md#listnotificationsrequest), [ListNotificationsResponse](protocol.part-2.md#listnotificationsresponse), [ListPackagesRequest](protocol.part-2.md#listpackagesrequest), [ListPackagesResponse](protocol.part-2.md#listpackagesresponse), [MarkAllNotificationsReadRequest](protocol.part-2.md#markallnotificationsreadrequest), [MarkAllNotificationsReadResponse](protocol.part-2.md#markallnotificationsreadresponse), [MarkNotificationsReadRequest](protocol.part-2.md#marknotificationsreadrequest), [MarkNotificationsReadResponse](protocol.part-2.md#marknotificationsreadresponse), [MetadataAuthoringClient](protocol.part-2.md#metadataauthoringclient), [MetadataAuthoringSurface](protocol.part-2.md#metadataauthoringsurface), [MetadataConflictError](protocol.part-2.md#metadataconflicterror), [Notification](protocol.part-2.md#notification), [NotificationPreferences](protocol.part-2.md#notificationpreferences), [PublicFormSubmitResponse](protocol.part-2.md#publicformsubmitresponse), [PublishMetaItemRequest](protocol.part-2.md#publishmetaitemrequest)
- Part 3: [PublishMetaItemResponse](protocol.part-3.md#publishmetaitemresponse), [PublishPackageDraftsRequest](protocol.part-3.md#publishpackagedraftsrequest), [PublishPackageDraftsResponse](protocol.part-3.md#publishpackagedraftsresponse), [RealtimeConnectRequest](protocol.part-3.md#realtimeconnectrequest), [RealtimeConnectResponse](protocol.part-3.md#realtimeconnectresponse), [RealtimeDisconnectRequest](protocol.part-3.md#realtimedisconnectrequest), [RealtimeDisconnectResponse](protocol.part-3.md#realtimedisconnectresponse), [RealtimeSubscribeRequest](protocol.part-3.md#realtimesubscriberequest), [RealtimeSubscribeResponse](protocol.part-3.md#realtimesubscriberesponse), [RealtimeUnsubscribeRequest](protocol.part-3.md#realtimeunsubscriberequest), [RealtimeUnsubscribeResponse](protocol.part-3.md#realtimeunsubscriberesponse), [RegisterDeviceRequest](protocol.part-3.md#registerdevicerequest), [RegisterDeviceResponse](protocol.part-3.md#registerdeviceresponse), [RejectAiPendingActionResponse](protocol.part-3.md#rejectaipendingactionresponse), [RollbackMetaItemRequest](protocol.part-3.md#rollbackmetaitemrequest), [RollbackMetaItemResponse](protocol.part-3.md#rollbackmetaitemresponse), [RuntimeAuthoringIssue](protocol.part-3.md#runtimeauthoringissue), [RuntimeBuildIssue](protocol.part-3.md#runtimebuildissue), [SaveMetaItemRequest](protocol.part-3.md#savemetaitemrequest), [SaveMetaItemResponse](protocol.part-3.md#savemetaitemresponse), [SearchAllHit](protocol.part-3.md#searchallhit), [SearchAllPageHit](protocol.part-3.md#searchallpagehit), [SearchAllResponse](protocol.part-3.md#searchallresponse), [SeedAppliedIdList](protocol.part-3.md#seedappliedidlist), [SeedAppliedLanded](protocol.part-3.md#seedappliedlanded), [SetPresenceRequest](protocol.part-3.md#setpresencerequest), [SetPresenceResponse](protocol.part-3.md#setpresenceresponse), [UninstallPackageRequest](protocol.part-3.md#uninstallpackagerequest), [UninstallPackageResponse](protocol.part-3.md#uninstallpackageresponse), [UnregisterDeviceRequest](protocol.part-3.md#unregisterdevicerequest), [UnregisterDeviceResponse](protocol.part-3.md#unregisterdeviceresponse), [UpdateAiConversationRequest](protocol.part-3.md#updateaiconversationrequest), [UpdateDataRequest](protocol.part-3.md#updatedatarequest), [UpdateDataResponse](protocol.part-3.md#updatedataresponse), [UpdateManyDataRequest](protocol.part-3.md#updatemanydatarequest), [UpdateManyDataResponse](protocol.part-3.md#updatemanydataresponse), [UpdateNotificationPreferencesRequest](protocol.part-3.md#updatenotificationpreferencesrequest), [UpdateNotificationPreferencesResponse](protocol.part-3.md#updatenotificationpreferencesresponse), [ValidateDataIssue](protocol.part-3.md#validatedataissue), [ValidateDataRequest](protocol.part-3.md#validatedatarequest), [ValidateDataResponse](protocol.part-3.md#validatedataresponse)

> **Source:** `packages/spec/src/api/protocol.zod.ts`

## TypeScript Usage

```typescript
import { AiAgentCapabilitiesSchema, AiAgentChatRequestSchema, AiAgentSummarySchema, AiAgentsResponseSchema, AiChatRequestSchema, AiChatResponseSchema, AiCompleteRequestSchema, AiConversationSchema, AiConversationMessageSchema, AiMessageSchema, AiModelsResponseSchema, AiPendingActionSchema, AiPendingActionStatusSchema, AiStreamChunkSchema, ApproveAiPendingActionFailureDetailsSchema, ApproveAiPendingActionResponseSchema, AuditMetaItemRequestSchema, AuditMetaItemResponseSchema, AutomationActionsResponseSchema, AutomationTriggerRequestSchema, AutomationTriggerResponseSchema, BatchDataRequestSchema, BatchDataResponseSchema, BuildProbeReportSchema, CheckPermissionRequestSchema, CheckPermissionResponseSchema, CloneDataResponseSchema, CreateAiConversationRequestSchema, CreateDataRequestSchema, CreateDataResponseSchema, CreateManyDataRequestSchema, CreateManyDataResponseSchema, DeleteDataRequestSchema, DeleteDataResponseSchema, DeleteManyDataRequestSchema, DeleteManyDataResponseSchema, DeleteMetaItemRequestSchema, DeleteMetaItemResponseSchema, DestructiveChangeIssueSchema, DiffMetaItemRequestSchema, DiffMetaItemResponseSchema, DisablePackageRequestSchema, DisablePackageResponseSchema, EnablePackageRequestSchema, EnablePackageResponseSchema, FieldStillShownBySchema, FindDataRequestSchema, FindDataResponseSchema, FindReferencesToMetaResponseSchema, FlowRegistrationSchema, FlowRegistrationAtRestFindingSchema, FlowRegistrationRefusalSchema, GetDataRequestSchema, GetDataResponseSchema, GetDiscoveryRequestSchema, GetDiscoveryResponseSchema, GetEffectivePermissionsRequestSchema, GetEffectivePermissionsResponseSchema, GetFieldLabelsRequestSchema, GetFieldLabelsResponseSchema, GetLocalesRequestSchema, GetLocalesResponseSchema, GetMetaDiagnosticsResponseSchema, GetMetaItemCachedRequestSchema, GetMetaItemCachedResponseSchema, GetMetaItemLayeredRequestSchema, GetMetaItemLayeredResponseSchema, GetMetaItemRequestSchema, GetMetaItemResponseSchema, GetMetaItemsRequestSchema, GetMetaItemsResponseSchema, GetMetaTypesRequestSchema, GetMetaTypesResponseSchema, GetNotificationPreferencesRequestSchema, GetNotificationPreferencesResponseSchema, GetObjectPermissionsRequestSchema, GetObjectPermissionsResponseSchema, GetPackageRequestSchema, GetPackageResponseSchema, GetPresenceRequestSchema, GetPresenceResponseSchema, GetPublishedMetaItemResponseSchema, GetRecordFieldAccessResponseSchema, GetTranslationsRequestSchema, GetTranslationsResponseSchema, GetUiViewRequestSchema, GetUiViewResponseSchema, HistoryMetaItemRequestSchema, HistoryMetaItemResponseSchema, HttpFindQueryParamsSchema, InstallPackageRequestSchema, InstallPackageResponseSchema, ListAiConversationsRequestSchema, ListAiConversationsResponseSchema, ListAiPendingActionsRequestSchema, ListAiPendingActionsResponseSchema, ListDraftsResponseSchema, ListNotificationsRequestSchema, ListNotificationsResponseSchema, ListPackagesRequestSchema, ListPackagesResponseSchema, MarkAllNotificationsReadRequestSchema, MarkAllNotificationsReadResponseSchema, MarkNotificationsReadRequestSchema, MarkNotificationsReadResponseSchema, MetadataAuthoringClientSchema, MetadataAuthoringSurfaceSchema, MetadataConflictErrorSchema, NotificationSchema, NotificationPreferencesSchema, PublicFormSubmitResponseSchema, PublishMetaItemRequestSchema, PublishMetaItemResponseSchema, PublishPackageDraftsRequestSchema, PublishPackageDraftsResponseSchema, RealtimeConnectRequestSchema, RealtimeConnectResponseSchema, RealtimeDisconnectRequestSchema, RealtimeDisconnectResponseSchema, RealtimeSubscribeRequestSchema, RealtimeSubscribeResponseSchema, RealtimeUnsubscribeRequestSchema, RealtimeUnsubscribeResponseSchema, RegisterDeviceRequestSchema, RegisterDeviceResponseSchema, RejectAiPendingActionResponseSchema, RollbackMetaItemRequestSchema, RollbackMetaItemResponseSchema, RuntimeAuthoringIssueSchema, RuntimeBuildIssueSchema, SaveMetaItemRequestSchema, SaveMetaItemResponseSchema, SearchAllHitSchema, SearchAllPageHitSchema, SearchAllResponseSchema, SeedAppliedIdListSchema, SeedAppliedLandedSchema, SetPresenceRequestSchema, SetPresenceResponseSchema, UninstallPackageRequestSchema, UninstallPackageResponseSchema, UnregisterDeviceRequestSchema, UnregisterDeviceResponseSchema, UpdateAiConversationRequestSchema, UpdateDataRequestSchema, UpdateDataResponseSchema, UpdateManyDataRequestSchema, UpdateManyDataResponseSchema, UpdateNotificationPreferencesRequestSchema, UpdateNotificationPreferencesResponseSchema, ValidateDataIssueSchema, ValidateDataRequestSchema, ValidateDataResponseSchema } from '@objectstack/spec/api';
import type { AiAgentCapabilities, AiAgentChatRequest, AiAgentSummary, AiAgentsResponse, AiChatRequest, AiChatResponse, AiCompleteRequest, AiConversation, AiConversationMessage, AiMessage, AiModelsResponse, AiPendingAction, AiPendingActionStatus, AiStreamChunk, ApproveAiPendingActionFailureDetails, ApproveAiPendingActionResponse, AuditMetaItemRequest, AuditMetaItemResponse, AutomationActionsResponse, AutomationTriggerRequest, AutomationTriggerResponse, BatchDataRequest, BatchDataResponse, BuildProbeReport, CheckPermissionRequest, CheckPermissionResponse, CloneDataResponse, CreateAiConversationRequest, CreateDataRequest, CreateDataResponse, CreateManyDataRequest, CreateManyDataResponse, DeleteDataRequest, DeleteDataResponse, DeleteManyDataRequest, DeleteManyDataResponse, DeleteMetaItemRequest, DeleteMetaItemResponse, DestructiveChangeIssue, DiffMetaItemRequest, DiffMetaItemResponse, DisablePackageRequest, DisablePackageResponse, EnablePackageRequest, EnablePackageResponse, FieldStillShownBy, FindDataRequest, FindDataResponse, FindReferencesToMetaResponse, FlowRegistration, FlowRegistrationAtRestFinding, FlowRegistrationRefusal, GetDataRequest, GetDataResponse, GetDiscoveryRequest, GetDiscoveryResponse, GetEffectivePermissionsRequest, GetEffectivePermissionsResponse, GetFieldLabelsRequest, GetFieldLabelsResponse, GetLocalesRequest, GetLocalesResponse, GetMetaDiagnosticsResponse, GetMetaItemCachedRequest, GetMetaItemCachedResponse, GetMetaItemLayeredRequest, GetMetaItemLayeredResponse, GetMetaItemRequest, GetMetaItemResponse, GetMetaItemsRequest, GetMetaItemsResponse, GetMetaTypesRequest, GetMetaTypesResponse, GetNotificationPreferencesRequest, GetNotificationPreferencesResponse, GetObjectPermissionsRequest, GetObjectPermissionsResponse, GetPackageRequest, GetPackageResponse, GetPresenceRequest, GetPresenceResponse, GetPublishedMetaItemResponse, GetRecordFieldAccessResponse, GetTranslationsRequest, GetTranslationsResponse, GetUiViewRequest, GetUiViewResponse, HistoryMetaItemRequest, HistoryMetaItemResponse, InstallPackageRequest, InstallPackageResponse, ListAiConversationsRequest, ListAiConversationsResponse, ListAiPendingActionsRequest, ListAiPendingActionsResponse, ListDraftsResponse, ListNotificationsRequest, ListNotificationsResponse, ListPackagesRequest, ListPackagesResponse, MarkAllNotificationsReadRequest, MarkAllNotificationsReadResponse, MarkNotificationsReadRequest, MarkNotificationsReadResponse, MetadataAuthoringClient, MetadataAuthoringSurface, MetadataConflictError, Notification, NotificationPreferences, PublicFormSubmitResponse, PublishMetaItemRequest, PublishMetaItemResponse, PublishPackageDraftsRequest, PublishPackageDraftsResponse, RealtimeConnectRequest, RealtimeConnectResponse, RealtimeDisconnectRequest, RealtimeDisconnectResponse, RealtimeSubscribeRequest, RealtimeSubscribeResponse, RealtimeUnsubscribeRequest, RealtimeUnsubscribeResponse, RegisterDeviceRequest, RegisterDeviceResponse, RejectAiPendingActionResponse, RollbackMetaItemRequest, RollbackMetaItemResponse, RuntimeAuthoringIssue, RuntimeBuildIssue, SaveMetaItemRequest, SaveMetaItemResponse, SearchAllHit, SearchAllPageHit, SearchAllResponse, SeedAppliedIdList, SeedAppliedLanded, SetPresenceRequest, SetPresenceResponse, UninstallPackageRequest, UninstallPackageResponse, UnregisterDeviceRequest, UnregisterDeviceResponse, UpdateAiConversationRequest, UpdateDataRequest, UpdateDataResponse, UpdateManyDataRequest, UpdateManyDataResponse, UpdateNotificationPreferencesRequest, UpdateNotificationPreferencesResponse, ValidateDataIssue, ValidateDataRequest, ValidateDataResponse } from '@objectstack/spec/api';

// Validate data
const result = AiAgentCapabilitiesSchema.parse(data);
```

---

## AiAgentCapabilities

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **authoring** | `boolean` | ✅ | Authors app metadata (objects/views/flows) |
| **canvas** | `boolean` | ✅ | Drives the Live Canvas split view (ADR-0037) |
| **debug** | `boolean` | ✅ | Exposes the build-doctor debug drawer |
| **resume** | `boolean` | ✅ | Turns resume durable multi-step runs (ADR-0013) |
| **focus** | `boolean` | optional | Honours a conversation focus: the chat request's `context.focus`, the record the conversation is about (`ToolExecutionContext.focus`). A client draws the focus chip and sends the key only when this is true; absent reads as false. |


---

## AiAgentChatRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messages** | `({ role: Enum<'system' \| 'user' \| 'assistant' \| 'tool'>; content?: any; parts?: any[] } & Record<string, any>)[]` | ✅ | Conversation messages (at least one) |
| **context** | `Record<string, any>` | optional | Agent context (app, object, record, …) |
| **options** | `Record<string, any>` | optional | Request options (model, temperature, …) |
| **streamRounds** | `boolean` | optional | Streaming only. `true` says the client can take text back: the server may send the text of a round that can call tools as the model writes it, and marks it as narration (`isRoundNarrationPart` in `@objectstack/spec/ai`) when the round goes on to call tools. A server may ignore it; absent or `false`, such a round's text is sent only once it is known to be the answer |

### Nested Shape: `AiAgentChatRequest.messages[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **role** | `Enum<'system' \| 'user' \| 'assistant' \| 'tool'>` | ✅ | Message role |
| **content** | `any` | optional | Message content: a string, or an array of content parts |
| **parts** | `any[]` | optional | Vercel AI SDK v6 message parts (alternative to `content`) |


---

## AiAgentSummary

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Agent name — the `:agentName` path segment |
| **label** | `string` | ✅ | Display label |
| **role** | `string` | ✅ | Agent role |
| **capabilities** | `{ authoring: boolean; canvas: boolean; debug: boolean; resume: boolean; … }` | ✅ | Capability set implied by the agent surface |

### Nested Shape: `AiAgentSummary.capabilities`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **authoring** | `boolean` | ✅ | Authors app metadata (objects/views/flows) |
| **canvas** | `boolean` | ✅ | Drives the Live Canvas split view (ADR-0037) |
| **debug** | `boolean` | ✅ | Exposes the build-doctor debug drawer |
| **resume** | `boolean` | ✅ | Turns resume durable multi-step runs (ADR-0013) |
| **focus** | `boolean` | optional | Honours a conversation focus: the chat request's `context.focus`, the record the conversation is about (`ToolExecutionContext.focus`). A client draws the focus chip and sends the key only when this is true; absent reads as false. |


---

## AiAgentsResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **agents** | `{ name: string; label: string; role: string; capabilities: object }[]` | ✅ | Agents this caller may chat with |

### Nested Shape: `AiAgentsResponse.agents[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Agent name — the `:agentName` path segment |
| **label** | `string` | ✅ | Display label |
| **role** | `string` | ✅ | Agent role |
| **capabilities** | `{ authoring: boolean; canvas: boolean; debug: boolean; resume: boolean; … }` | ✅ | Capability set implied by the agent surface |


---

## AiChatRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messages** | `({ role: Enum<'system' \| 'user' \| 'assistant' \| 'tool'>; content?: any; parts?: any[] } & Record<string, any>)[]` | ✅ | Conversation messages (at least one) |
| **system** | `string` | optional | System prompt, prepended as a system message |
| **model** | `string` | optional | Model id override |
| **temperature** | `number` | optional | Sampling temperature |
| **maxTokens** | `integer` | optional | Maximum tokens to generate |
| **stream** | `boolean` | optional | false → JSON response; otherwise the UI Message Stream Protocol |
| **conversationId** | `string` | optional | Conversation to persist this turn into (auto-created when omitted) |
| **turnId** | `string` | optional | Stable per-turn idempotency key (ADR-0013 D1); not read on a resume (`resume`) |
| **resume** | `{ turnId: string }` | optional | Carry a stopped turn on instead of starting a new one: the server rebuilds the named turn from what it stored and streams the rest of its answer into that turn. Sent with no new user message. The server accepts it only for a turn whose last turn end said `resumable: true` with resumes left, and refuses it otherwise, except for a turn the person stopped (`StopAiTurnResponseSchema`): a resume naming one is held, not refused. It runs nothing and answers `200` with the stopped turn's end, as a request held by a stop does. A resume names its turn itself: the request's top-level `turnId` is not read on a resume (the console sends none), so the ADR-0013 D1 dedup never answers a resume from store. The chat sends the id of the answer being carried on as the request's `messageId` (the UI-message-stream transport's key, not declared here); the resume stream's `start` chunk carries that id or none, because a `start` naming any other id makes the chat draw the rest as a second answer |
| **options** | `{ model?: string; temperature?: number; maxTokens?: integer; tools?: any[] }` | optional | Legacy nested request options. Closed to the keys the hosted `/chat` door honours: `model`, `temperature`, `maxTokens` and (build permission only) `tools`. This schema and the `AiChatRequest` type refuse any other key; the door itself drops one. A flat top-level key of the same name wins over its nested twin |

### Nested Shape: `AiChatRequest.messages[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **role** | `Enum<'system' \| 'user' \| 'assistant' \| 'tool'>` | ✅ | Message role |
| **content** | `any` | optional | Message content: a string, or an array of content parts |
| **parts** | `any[]` | optional | Vercel AI SDK v6 message parts (alternative to `content`) |

### Nested Shape: `AiChatRequest.resume`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **turnId** | `string` | ✅ | The turn to carry on: the `turnId` of a turn end (`TurnEndSchema`) the server sent with `resumable: true` |

### Nested Shape: `AiChatRequest.options`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **model** | `string` | optional | Model id override |
| **temperature** | `number` | optional | Sampling temperature |
| **maxTokens** | `integer` | optional | Maximum tokens to generate |
| **tools** | `any[]` | optional | Tool definitions (`AIToolDefinition`) offered to the model for this turn. Honoured only for a caller who holds the build permission; for anyone else the hosted door drops it and the turn runs with the server's own tool set |


---

## AiChatResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **content** | `string` | ✅ | Generated text. The empty string for a request held by a stop of its turn, which ran nothing |
| **model** | `string` | optional | Model that produced it |
| **toolCalls** | `any[]` | optional | Tool calls the model requested (Vercel `ToolCallPart`) |
| **usage** | `{ promptTokens: number; completionTokens: number; totalTokens: number }` | optional | Token usage |
| **conversationId** | `string` | optional | Conversation the turn was persisted into |

### Nested Shape: `AiChatResponse.usage`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **promptTokens** | `number` | ✅ | Tokens consumed by the prompt |
| **completionTokens** | `number` | ✅ | Tokens generated |
| **totalTokens** | `number` | ✅ | prompt + completion |


---

## AiCompleteRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **prompt** | `string` | ✅ | Prompt text |
| **options** | `{ model?: string; temperature?: number; maxTokens?: integer }` | optional | Request options. Closed to the keys the hosted `/complete` door honours: `model`, `temperature` and `maxTokens`. This schema and the `AiCompleteRequest` type refuse any other key; the door itself drops one |

### Nested Shape: `AiCompleteRequest.options`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **model** | `string` | optional | Model id override |
| **temperature** | `number` | optional | Sampling temperature |
| **maxTokens** | `integer` | optional | Maximum tokens to generate |


---

## AiConversation

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Conversation id |
| **title** | `string` | optional | Title / summary |
| **agentId** | `string` | optional | Agent this conversation is bound to |
| **userId** | `string` | optional | Owning user |
| **messages** | `({ role: Enum<'system' \| 'user' \| 'assistant' \| 'tool'>; content?: any; parts?: any[]; turnId?: string \| null; … } & Record<string, any>)[]` | ✅ | Message history |
| **createdAt** | `string` | ✅ | Creation timestamp (ISO 8601) |
| **updatedAt** | `string` | ✅ | Last update timestamp (ISO 8601) |
| **metadata** | `Record<string, any>` | optional | Conversation metadata |
| **packageId** | `string` | optional | The package id of the app the conversation was started in, as the create recorded it (`CreateAiConversationRequestSchema.packageId`). Absent when no app was recorded: the create named none, or named a package that ships no app the creating caller could see, which the server drops without an error. Never null. It labels the owner's own conversations for the per-app list (`ListAiConversationsRequestSchema.packageId`); it grants no access and is not read as the app a chat turn runs in. |
| **conversationWindow** | `{ firstMessageId: string }` | optional | From which message on the assistant sees this conversation directly (`ConversationWindowSchema`), as the newest turn that ran left it: the same shape as the streamed `data-conversation-window` part, with the id of the stored row in `messages`, so a reloaded conversation can still mark the start. A server that sends it puts a string `id` on every row of `messages`. Absent when that turn cut nothing, and from a server that does not report the window. Never null. A request that ran nothing does not change it. Declared for the read by id (`GET /api/v1/ai/conversations/:id`) only: the other conversation routes leave it out, and a missing key there says nothing about the window. |

### Nested Shape: `AiConversation.messages[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **role** | `Enum<'system' \| 'user' \| 'assistant' \| 'tool'>` | ✅ | Message role |
| **content** | `any` | optional | Message content: a string, or an array of content parts |
| **parts** | `any[]` | optional | Vercel AI SDK v6 message parts (alternative to `content`) |
| **turnId** | `string \| null` | optional | The turn the server stamped on the message: the `turnId` of the chat request that wrote it. Absent or null on a message stored with no turn |
| **turnEnd** | `{ reason: string; wrapUp: boolean; resumable: boolean; resumesLeft: integer; … } \| null` | optional | Why the turn ended and whether it may be resumed (`TurnEndSchema`), on the turn's last message only, whatever its role: the same object the streamed `data-turn-end` part carried, so a reloaded conversation can offer Continue again. A stopped turn (`TurnEndSchema.stopped`) stores no answer after the stop, so its end can sit on the person's own message or on a `tool` row. Absent or null on every other message, and on a turn stored with none |

### Nested Shape: `AiConversation.conversationWindow`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **firstMessageId** | `string` | ✅ | The id of the first message the assistant sees directly, whatever its role; it does not see the messages before it directly. In the streamed part it is the id the client gave the message, and a turn whose first seen message came without one sends no part. On `GET /api/v1/ai/conversations/:id` it is the string `id` of the stored row in `messages`; when a reader drew that row as part of a message, the start is above that message. A reader that finds no such id marks nothing |


---

## AiConversationMessage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **role** | `Enum<'system' \| 'user' \| 'assistant' \| 'tool'>` | ✅ | Message role |
| **content** | `any` | optional | Message content: a string, or an array of content parts |
| **parts** | `any[]` | optional | Vercel AI SDK v6 message parts (alternative to `content`) |
| **turnId** | `string \| null` | optional | The turn the server stamped on the message: the `turnId` of the chat request that wrote it. Absent or null on a message stored with no turn |
| **turnEnd** | `{ reason: string; wrapUp: boolean; resumable: boolean; resumesLeft: integer; … } \| null` | optional | Why the turn ended and whether it may be resumed (`TurnEndSchema`), on the turn's last message only, whatever its role: the same object the streamed `data-turn-end` part carried, so a reloaded conversation can offer Continue again. A stopped turn (`TurnEndSchema.stopped`) stores no answer after the stop, so its end can sit on the person's own message or on a `tool` row. Absent or null on every other message, and on a turn stored with none |

### Nested Shape: `AiConversationMessage.turnEnd`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **reason** | `string` | ✅ | Why the turn ended, in the producer's own words: `answered` when the model ended it, `tool_ended` when a tool did, the limit that sent it to a wrap-up answer (`time_limit`, `token_budget`, `max_iterations`, …), or the kind of refusal that stopped it. Informational: the chat decides nothing from it |
| **wrapUp** | `boolean` | ✅ | `true` when the answer is the wrap-up the turn gave on reaching a limit, written from what the turn had read so far, rather than an answer the model finished on its own |
| **resumable** | `boolean` | ✅ | The server's verdict that a resume of this turn would be accepted now. The chat offers Continue only when it is `true` and `resumesLeft` is above zero |
| **resumesLeft** | `integer` | ✅ | How many more times this turn may be resumed; `0` once none are left |
| **turnId** | `string` | ✅ | The turn this end belongs to: the `turnId` a resume names in `AiChatRequestSchema.resume.turnId` |
| **stopped** | `boolean` | optional | `true` when the person stopped the turn (`POST /api/v1/ai/conversations/:id/turns/:turnId/stop`, `StopAiTurnResponseSchema`): the server ended it before its next round and stored no answer that arrived after the stop. A stopped turn is never run again, so its end carries `resumable: false`. Stored on the turn's last stored message whatever its role, which is the person's own message when the stop came before any round was stored. The chat labels the turn Stopped, and says that writes already made are not undone. Absent reads as `false` |


---

## AiMessage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **role** | `Enum<'system' \| 'user' \| 'assistant' \| 'tool'>` | ✅ | Message role |
| **content** | `any` | optional | Message content: a string, or an array of content parts |
| **parts** | `any[]` | optional | Vercel AI SDK v6 message parts (alternative to `content`) |


---

## AiModelsResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **models** | `(string \| { id: string; label: string; tierLabel?: string; default: boolean; … })[]` | ✅ | Models this system offers |
| **defaultModel** | `string` | optional | Default model id, when the service reports one |

### Nested Shape: `AiModelsResponse.models[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Model id |
| **label** | `string` | ✅ | Display label for the picker |
| **tierLabel** | `string` | optional | Display name of the model's tier alone (for example 'Fast'), in the language the response is served in. The closed picker shows it in place of `label`, which may also carry the model's name; the open list keeps `label`. Optional: absent, the picker shows `label` as before. |
| **default** | `boolean` | ✅ | Whether this is the environment default |
| **costMultiplier** | `number` | optional | Factor by which one message on this model draws on the AI allowance, compared with one message on the environment's default model: 20 means one message here uses as much allowance as 20 on the default. Normalised to the default: the entry with `default: true` carries 1, and every other entry carries its model's cost weight divided by the default model's cost weight. Written by cloud service-ai's GET /api/v1/ai/models; absent when the service reports none, and then nothing is shown for it. |


---

## AiPendingAction

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Pending action id |
| **object_name** | `string` | ✅ | Object the action targets |
| **action_name** | `string` | ✅ | Action name |
| **tool_name** | `string` | ✅ | Tool that would execute it |
| **tool_input** | `string` | ✅ | Serialized tool input |
| **status** | `Enum<'pending' \| 'approved' \| 'held' \| 'executed' \| 'failed' \| 'rejected'>` | ✅ | Lifecycle status |
| **result** | `string` | optional | Serialized result, once executed |
| **error** | `string` | optional | Failure message, when status is failed |
| **rejection_reason** | `string` | optional | Reason given at rejection |
| **conversation_id** | `string` | optional | Conversation that proposed it |
| **message_id** | `string` | optional | Message that proposed it |
| **proposed_by** | `string` | optional | Actor that proposed it |
| **decided_by** | `string` | optional | Actor that approved or rejected it |
| **proposed_at** | `string` | ✅ | Proposal timestamp (ISO 8601) |
| **decided_at** | `string` | optional | Decision timestamp (ISO 8601) |


---

## AiPendingActionStatus

### Allowed Values

* `pending`
* `approved`
* `held`
* `executed`
* `failed`
* `rejected`


---

## AiStreamChunk

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Frame type (text-delta, tool-input-available, finish, error, …) |


---

## ApproveAiPendingActionFailureDetails

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **pendingAction** | `{ id: string; status: 'failed'; decided_by?: string; decided_at?: string }` | ✅ | The item after the failed execution: approved, ran, failed. Absent from every refusal that decided nothing |

### Nested Shape: `ApproveAiPendingActionFailureDetails.pendingAction`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | The pending action id |
| **status** | `'failed'` | ✅ | Always "failed": the approval is spent and the item is terminal |
| **decided_by** | `string` | optional | The person who approved it |
| **decided_at** | `string` | optional | Decision timestamp (ISO 8601) |


---

## ApproveAiPendingActionResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **status** | `Enum<'executed' \| 'held'>` | ✅ | Outcome of the approved action: executed, or held for an approval outside the conversation (nothing written yet). A failed execution is a non-2xx answer, never a status here |
| **result** | `any` | optional | Tool result when executed; what the host returned about the hold when held |


---

## AuditMetaItemRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type name |
| **name** | `string` | ✅ | Item name |
| **limit** | `number` | optional | Maximum events to return, newest first. The implementation clamps to [1, 500] and defaults to 100 — out-of-range values are clamped, never refused. |
| **packageId** | `string` | optional | Optional package ID (`?package=` on the REST door): for a type the history door addresses by package, the holder whose rows to return. A package that ships the item and its `.custom` customization package name one item: either id returns the rows of both, before the customization is published and after it is removed too (then not where two packages that share one customization package ship the name). A `.custom` package that ships the name in its own code is a separate item. On any other type it is refused 400, and a package that neither holds the name (a draft of it included) nor ships it 409 `not-held-by-qualifier` while a published item of the name is stored. `limit` counts these rows. A row that names no package is returned while one holder has the name; with more than one, or none left, it is left out and counted in `omittedWithoutPackage`. Rows recorded as the environment's own are returned to a package that ships the name while the item stored without a package is what a read naming it serves. Absent, every row of the name is returned. |


---

## AuditMetaItemResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **events** | `{ id: any; occurredAt: string; actor: string; source: string \| null; … }[]` | ✅ | Recent protection-audit events for the item, newest first. See the schema-level note for what an empty array means — and what it never means. |
| **omittedWithoutPackage** | `integer` | optional | Present when the request named a package: how many rows of the name that name no package (the environment's own included) this answer left out, because nothing says they are this package's. `0` when none was left out. |

### Nested Shape: `AuditMetaItemResponse.events[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `any` | ✅ | Row id of the audit event. Opaque to callers. |
| **occurredAt** | `string` | ✅ | When the attempt happened (ISO-8601 string). |
| **actor** | `string` | ✅ | Who attempted the operation. `system` when the row recorded no actor. |
| **source** | `string \| null` | ✅ | Which code path recorded the event (e.g. `protocol.deleteMetaItem`). `null` when the row recorded none. |
| **operation** | `Enum<'save' \| 'publish' \| 'rollback' \| 'delete' \| 'reset'>` | ✅ | Which metadata-protection door was attempted. |
| **outcome** | `Enum<'allowed' \| 'denied' \| 'forced'>` | ✅ | Whether the attempt went through, was refused, or overrode a lock (ADR-0010 §3.6). |
| **code** | `string` | ✅ | Machine-readable verdict code for the outcome (e.g. `item_locked`). Empty string when the row recorded none. |
| **lockState** | `Enum<'none' \| 'no-overlay' \| 'no-delete' \| 'full'> \| null` | ✅ | The lock verdict in force at the time of the attempt (ADR-0010 §3.3). `null` when no lock applied. |
| **lockOverridden** | `boolean` | ✅ | True when the attempt went through by overriding a lock (`outcome: "forced"` rows). |
| **requestId** | `string \| null` | ✅ | Correlation id of the originating request. `null` when the row recorded none. |
| **note** | `string \| null` | ✅ | Free-text note recorded with the event. `null` when the row recorded none. |


---

## AutomationActionsResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **actions** | `{ type: string; version: string; name: string; description?: string; … }[]` | ✅ | Registered action descriptors (built-in + plugin) |
| **total** | `integer` | ✅ | Number of descriptors returned (after any filters) |

### Nested Shape: `AutomationActionsResponse.actions[number]`

Canonical cross-paradigm action/node descriptor (ADR-0018)

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Registry action/node type (matches the executor type) |
| **version** | `string` | ✅ | Executor version (semver) |
| **name** | `string` | ✅ | Display label (or i18n key) |
| **description** | `string` | optional | Action description |
| **icon** | `string` | optional | Icon id resolved by the designer |
| **category** | `Enum<'logic' \| 'data' \| 'io' \| 'human' \| 'control' \| 'custom'>` | optional (default: `"custom"`) | Palette category |
| **paradigms** | `Enum<'flow' \| 'approval'>[]` | optional (default: `["flow"]`) | Authoring surfaces that may offer this action |
| **configSchema** | `any` | optional | JSON Schema for the node config (drives the designer form; undeclared keys are rejected at registration) |
| **supportsPause** | `boolean` | optional (default: `false`) | Supports async pause/resume |
| **supportsCancellation** | `boolean` | optional (default: `false`) | Supports cancellation |
| **supportsRetry** | `boolean` | optional (default: `true`) | Supports retry on failure |
| **needsOutbox** | `boolean` | optional (default: `false`) | Dispatch via service-messaging outbox (retry/idempotency/dead-letter) |
| **isAsync** | `never` | optional | [REMOVED] `ActionDescriptor.isAsync` was removed in @objectstack/spec 17 (ADR-0049) — no execution path ever read it, so declaring it never made a node suspend and omitting it never stopped one. Delete the key. The live mechanism is two-part: an executor suspends by RETURNING `suspend: true` from `execute()`, and its descriptor must declare `supportsPause: true` (plus the `resumeAuthority` its pauses need) or the engine refuses that suspension. Declaring `isAsync: true` alongside `supportsPause: true` was always redundant; declaring it alone was always inert. |
| **handlerContract** | `Enum<'none' \| 'pure'>` | optional (default: `"none"`) | Effect contract for author-supplied code this action invokes: 'none' (invokes none) or 'pure' (must not write — it returns a value and the flow graph persists it) |
| **resumeAuthority** | `Enum<'any' \| 'service'>` | optional | Who may resume a run this node suspended: 'any' (the generic resume route) or 'service' (only the owning service, e.g. approvals). Carries no schema default so an omission stays observable — and an omission is fail-CLOSED at run time, equivalent to 'service': a pausing node whose pause is open to the generic route must declare 'any' explicitly |
| **maturity** | `Enum<'ga' \| 'beta' \| 'reserved'>` | optional (default: `"ga"`) | Runtime maturity: ga (shipped), beta, or reserved (contract only — designers grey this out) |
| **source** | `Enum<'builtin' \| 'plugin'>` | optional (default: `"plugin"`) | builtin = platform baseline; plugin = third-party contributed |
| **deprecated** | `boolean` | optional (default: `false`) | Deprecated alias kept for back-compat |
| **aliasOf** | `string` | optional | Canonical type this alias forwards to |


---

## AutomationTriggerRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **trigger** | `string` | ✅ |  |
| **payload** | `Record<string, any>` | ✅ |  |


---

## AutomationTriggerResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ |  |
| **jobId** | `string` | optional |  |
| **result** | `any` | optional |  |


---

## BatchDataRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object name |
| **request** | `{ operation: Enum<'create' \| 'update' \| 'upsert' \| 'delete'>; records: object[]; options?: object; matchFields?: string[] \| string[][] }` | ✅ | Batch operation request |

### Nested Shape: `BatchDataRequest.request`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **operation** | `Enum<'create' \| 'update' \| 'upsert' \| 'delete'>` | ✅ | Type of batch operation |
| **records** | `{ id?: string; data?: Record<string, any>; expectedVersion?: string }[]` | ✅ | Array of records to process (server caps the count — see batch.maxBatchSize) |
| **options** | `{ atomic?: boolean; returnRecords?: boolean; continueOnError?: boolean }` | optional | Batch operation options |
| **matchFields** | `string[] \| string[][]` | optional | Upsert only: the fields that identify an existing record, so a row is matched by its own values instead of by `id` (an ERP reference, an email, a code). The import's shape: one key set (`['erp_ref']`), or an ordered list of key sets (`[['erp_ref'], ['email']]`), where each row is matched by the first set whose fields are all non-blank in its `data`, and only by that set. The read check comes before match planning: a caller with no read access to the object gets one `403 PERMISSION_DENIED` for the request, before any row and before the key is checked against the object, and nothing is written. The lookup runs as the caller: a record the caller cannot read is not a match, so that row is created (on a unique key it then gets the duplicate refusal a plain create gets); a key field the caller cannot read is refused with `400 INVALID_REQUEST` before any row, and one it reads only masked fails the row. One match updates it, no match creates the row, two or more fail the row with `AMBIGUOUS_MATCH`. A row whose value for a key field is an object or an array fails with `NON_SCALAR_MATCH_KEY`: it is never matched and never created. So does a row matched by a number field whose value the field cannot hold exactly (an integer past 2^53, or a decimal with more digits than a double carries), with `INEXACT_MATCH_KEY`: rounded, it would match another record. So does a row matched by any other field sent a JSON number past 2^53. A decimal sent as a JSON number has lost those digits before it arrives, so it is matched as the number it reads as: send long numbers as strings. Rows of one request that carry the same key fail with `DUPLICATE_MATCH_KEY` and none of them is written: under `continueOnError` each such row fails, otherwise the first one fails, naming the others, and the run stops there. A row blank on every key set fails with `BLANK_MATCH_KEY`, with one key set too (the import creates such a row). Each key set must be declared unique on the object (a unique field, or exactly the fields of a unique index), or the request is refused with `400 INVALID_REQUEST` before any row; the import does not require this. Only within the caller's organization. A key naming a field that holds a list or a structured value is refused with `400 INVALID_REQUEST` before any row. Refused with any other `operation`, on a row that also carries `id`, and when it is written inside `options` or on a row. Absent: upsert matches by `id`, as before. |


---

## BatchDataResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **operation** | `Enum<'create' \| 'update' \| 'upsert' \| 'delete'>` | optional | Operation type that was performed |
| **total** | `number` | ✅ | Total number of records in the batch |
| **succeeded** | `number` | ✅ | Number of records that succeeded |
| **failed** | `number` | ✅ | Number of records that failed |
| **results** | `{ id?: string; success: boolean; errors?: object[]; data?: Record<string, any>; … }[]` | ✅ | Detailed results for each record |

### Nested Shape: `BatchDataResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `BatchDataResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `BatchDataResponse.results[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | optional | Record ID if operation succeeded |
| **success** | `boolean` | ✅ | Whether this record was processed successfully |
| **errors** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }[]` | optional | Array of errors if operation failed. Branch on `errors[0].code` — an atomic batch that rolled back marks rows that were written then undone with code ROLLED_BACK and rows never reached with NOT_ATTEMPTED, while the causal row keeps its own error. A NON-atomic batch that stopped (the `continueOnError: false` default) marks its un-attempted tail with the same NOT_ATTEMPTED code — rows before the failure stay written and keep reporting success, since nothing was rolled back. |
| **data** | `Record<string, any>` | optional | Full record data (if returnRecords=true) |
| **index** | `number` | optional | Index of the record in the request array |
| **droppedFields** | `{ object: string; fields: string[]; reason: Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'> }[]` | optional | Write-observability: caller-supplied fields LEGALLY stripped from THIS row before it was written — static `readonly` / TRUE `readonlyWhen` on update, or the in-engine static `readonly` strip on create. Per-row because a batch can drop different fields on different rows (`readonlyWhen` is record-state-dependent). Present ONLY when ≥1 field was dropped for this row; the row still succeeded (success unchanged). A single response header cannot say which row dropped what, so this body field stays the canonical per-row channel; REST also sends the `X-ObjectStack-Dropped-Fields` response header on the answer, naming the union of the rows' drops (each field and reason once). Optional — omit-when-empty keeps the shape backward-compatible. |


---

## BuildProbeReport

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **issues** | `{ layer: 'runtime'; severity: Enum<'error' \| 'warning'>; artifact: object; ref?: object; … }[]` | ✅ | The findings, in probe order (seeds, views, objects, dashboard widgets). Empty when every probe passed. |
| **checked** | `{ seeds: integer; views: integer; widgets: integer; objects: integer }` | ✅ | How many probes actually ran, per plane. A 0 means nothing of that kind was probed, never that something was probed and passed: read it beside `issues`, so that "no object was inspected" and "every object was clean" are different numbers. |

### Nested Shape: `BuildProbeReport.issues[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **layer** | `'runtime'` | ✅ | The ADR-0038 verification plane that found it. Always `runtime` on this report: these are the post-publish probes. |
| **severity** | `Enum<'error' \| 'warning'>` | ✅ | `error`: the published artifact is broken at runtime, or the check that judges it could not run (`object_field_ref_rule_failed`). `warning`: a dashboard widget was not probed, so nothing is known about it (`widget_not_probed`, `probes_unavailable`); what landed reads in a way the person will notice although it may be the truth (`widget_empty_result`, `rollup_never_computed`); or what landed is wrong in a way that depends on data or on what the environment serves rather than on the artifact alone: a stored reference that names no row (`seed_reference_unresolved`), a flow step that fails on every run that reaches it until the connector it names is served (`flow_connector_action_unresolved`). Neither fails the publish. |
| **artifact** | `{ type: string; name: string }` | ✅ | The published artifact whose runtime behaviour the finding is about. |
| **ref** | `{ type: string; name: string; member?: string }` | optional | What the probe exercised: the object a seed loads into or a view reads, the dataset a widget is bound to, the connector a flow step dispatches, or the published object itself when `member` names the field the finding is about (a roll-up). Absent when the finding is about the artifact as a whole. |
| **code** | `string` | ✅ | Stable machine id of the finding class, lowercase snake: a diagnostics code carried in a 200, not an ADR-0112 error code. The probes emit `seed_not_applied`, `view_read_failed`, `object_field_ref_unknown`, `object_field_ref_rule_failed`, `empty_query`, `widget_query_failed`, `widget_not_probed`, `probes_unavailable`, `widget_empty_result`, `rollup_never_computed`, `seed_reference_unresolved` and `flow_connector_action_unresolved`. The list is the producer's and may grow: a consumer treats an id it does not know as any other finding. |
| **message** | `string` | ✅ | What is wrong, written for the AGENT that built the app (ADR-0038): English, naming the exact artifact and member by machine name. Not the sentence for the person who published; that is `userMessage`. |
| **fix** | `string` | optional | How to repair it, written for the same agent. Absent when the probe has no remedy to name. |
| **userMessage** | `string` | optional | The finding's sentence for the PERSON who published, composed by its producer in the request's locale (else the workspace default locale, else `en`) — the same field name and producer-marked meaning as `RuntimeAuthoringIssueSchema.userMessage` and `ApiErrorSchema.userMessage`. It names an artifact by its label where the probe can read one, else by its machine name; an object the publishing caller was refused, or whose read access could not be decided, by the machine name the refusal carries, its label unread. Present when the producer authors a user sentence for this `code`, which the probes do for every code they emit; absent, a consumer shows its own generic sentence. Consumers render it as received and keep no per-code translation table; `code` stays the stable id and `message` / `fix` stay the agent-facing text. |

### Nested Shape: `BuildProbeReport.checked`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **seeds** | `integer` | ✅ | Published seeds whose target object was read for rows. |
| **views** | `integer` | ✅ | Published views whose bound object was read. |
| **widgets** | `integer` | ✅ | Dataset-bound dashboard widgets whose dataset selection was executed. Stays 0 when no analytics service is mounted; `probes_unavailable` then says how many went unprobed. |
| **objects** | `integer` | ✅ | Published objects whose own field-name lists were judged. |


---

## CheckPermissionRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object name to check permissions for |
| **action** | `Enum<'create' \| 'read' \| 'edit' \| 'delete' \| 'transfer' \| 'restore' \| 'purge'>` | ✅ | Action to check |
| **recordId** | `string` | optional | Specific record ID (for record-level checks) |
| **field** | `string` | optional | Specific field name (for field-level checks) |


---

## CheckPermissionResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **allowed** | `boolean` | ✅ | Whether the action is permitted |
| **reason** | `string` | optional | Reason if denied |


---

## CloneDataResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The object name. |
| **id** | `string` | ✅ | The ID of the newly created clone. |
| **sourceId** | `string` | ✅ | The ID of the record the clone was copied from. |
| **record** | `Record<string, any>` | ✅ | The created clone, including server-generated fields. Engine-owned values (injected system/audit columns, autonumbers, computed formula/summary fields) are re-derived by the insert path rather than copied from the source; caller-supplied `overrides` win over copied values. |
| **droppedFields** | `{ object: string; fields: string[]; reason: Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'> }[]` | optional | Write-observability: fields that were LEGALLY stripped before the clone was written — a non-system clone cannot seed a static `readonly` column, whether the value was COPIED from the source row or supplied through `overrides` (the strip runs inside `engine.insert`, after the `beforeInsert` hooks, `isSystem`-gated, exactly as on `createData`), so those keys are dropped and the field re-derives its default. Present ONLY when ≥1 field was dropped; the clone still succeeded without them (status/success semantics unchanged). REST additionally surfaces this as the `X-ObjectStack-Dropped-Fields` response header. Optional — omit-when-empty keeps the shape backward-compatible for existing clients. |
| **warnings** | `{ field: string; code: string; message: string; rule?: string; … }[]` | optional | The advisory validation-rule hits of THIS write: each `severity: 'warning'` or `'info'` rule whose verdict on the written record was "violated", with its `rule` name, `severity`, `field`, `code` and author-written `message` — the same element the validate-only preview reports in a row's `warnings`. Advisory rules never block, so the write succeeded; this is the advisory to show the person who made it. Present ONLY when at least one advisory rule hit; a write with no hit omits the key. Hits of a nested write a hook or a flow made inside this one are not included, and a rule that could not be evaluated is not a hit. |

### Nested Shape: `CloneDataResponse.droppedFields[number]`

A write-path strip event: caller-supplied fields legally dropped from the payload, or written with the engine's computed value in place of the caller's

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object the write targeted (resolved object name) |
| **fields** | `string[]` | ✅ | Caller-supplied field names whose value the engine did not store: removed from the write payload, or (`stored_expression`) written with the computed value in place of the caller's |
| **reason** | `Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'>` | ✅ | Why the fields were dropped: static readonly, a TRUE readonlyWhen predicate, the primary-key strip of a payload id the engine ruled is not an identifier, a computed (formula) field no driver has a column for, or a stored field whose declared expression the engine computes on every write, so the caller's different value was replaced by the computed one |

### Nested Shape: `CloneDataResponse.warnings[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **field** | `string` | ✅ | The field the finding is about (`_record` for an object-level rule). |
| **code** | `string` | ✅ | Machine-readable finding code, e.g. `required`, `invalid_type`, `rule_violation`. |
| **message** | `string` | ✅ | Human-readable message — a validation rule's author-written text where one exists. |
| **rule** | `string` | optional | The `name` of the ADVISORY validation rule this finding reports. Present only on an advisory rule hit. |
| **severity** | `Enum<'warning' \| 'info'>` | optional | The advisory rule's declared severity, `warning` or `info`. Present only on an advisory rule hit. |
| **scope** | `{ field: string; value: string }[]` | optional | The row columns a scoped lookup cell was resolved within, each with the cell the row gave it, in the order the refusal names them. Present only on an import cell error whose `code` is `reference_out_of_scope`: the value matches a record, but none within these columns, so a client can name the scoping column and its cell in its own text instead of parsing `message`. |
| **perCompany** | `true` | optional | Tells a number whose company is not settled apart from one that no record has. Present, and always `true`, only on an import cell error whose `code` is `reference_not_found`: each company can have its own such number, the caller can read a record that has it, and the company of the row does not settle which one is meant. Naming the right company in the row, or writing the record id, settles it. Absent where the caller can read no record with the number, whether or not one exists. |


---

## CreateAiConversationRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **title** | `string` | optional | Initial title |
| **agentId** | `string` | optional | Agent to bind the conversation to |
| **metadata** | `Record<string, any>` | optional | Conversation metadata |
| **packageId** | `string \| null` | optional | The package id of the app the conversation is started in. Omitted, null or an empty string records no app. A value that is not a package id is refused with 400 `VALIDATION_ERROR`: a package id is letters, digits, `_`, `.` and `-`, starts with a letter or digit, and is at most 128 characters (surrounding whitespace is trimmed); the placeholder `AI` and the store sentinel `sys_metadata` are not package ids. A well-formed value is recorded only when it is the package of an app the caller can see in their app list; otherwise, and whenever the server cannot read that list, it is dropped silently and the conversation is created with no app, the same answer for an app that does not exist and one the caller may not open. The response is the stored row, so a dropped value shows as a row with no `packageId` (`AiConversationSchema.packageId`). |


---

## CreateDataRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The object name. |
| **data** | `Record<string, any>` | ✅ | The dictionary of field values to insert. |


---

## CreateDataResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The object name. |
| **id** | `string` | ✅ | The ID of the newly created record. |
| **record** | `Record<string, any>` | ✅ | The created record, including server-generated fields (created_at, owner). |
| **droppedFields** | `{ object: string; fields: string[]; reason: Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'> }[]` | optional | Write-observability: caller-supplied fields that were LEGALLY stripped before the record was written — a non-system create cannot seed a static `readonly` column (the strip runs inside `engine.insert`, after the `beforeInsert` hooks, `isSystem`-gated), so those keys are dropped and the field re-derives its default. Present ONLY when ≥1 field was dropped; the create still succeeded without them (status/success semantics unchanged). REST additionally surfaces this as the `X-ObjectStack-Dropped-Fields` response header. Optional — omit-when-empty keeps the shape backward-compatible for existing clients. |
| **warnings** | `{ field: string; code: string; message: string; rule?: string; … }[]` | optional | The advisory validation-rule hits of THIS write: each `severity: 'warning'` or `'info'` rule whose verdict on the written record was "violated", with its `rule` name, `severity`, `field`, `code` and author-written `message` — the same element the validate-only preview reports in a row's `warnings`. Advisory rules never block, so the write succeeded; this is the advisory to show the person who made it. Present ONLY when at least one advisory rule hit; a write with no hit omits the key. Hits of a nested write a hook or a flow made inside this one are not included, and a rule that could not be evaluated is not a hit. |
| **withheldMentions** | `string[]` | optional | The ids of the users this write @mentioned whose mention notification was WITHHELD by the mention recipient gate, so they will not be notified: the gate's own verdict on THIS write, ids only, never the reason. Only a `sys_comment` write fills it, and only on the requester's own answer to the request that made the write; on an update, only a mention the update added is judged. The comment was saved with every mention; the requester is told here that the named users will not be notified. Response-only: never stored on the comment (a stored member would tell every reader who cannot read the thread). Present ONLY when at least one mention was withheld; otherwise the key is omitted. |
| **notice** | `string` | optional | One author-written message telling the person who made THIS write what the save set in motion (for example "Sent to your manager for approval"), set by a hook running on the write through the write's own `onNotice` listener (`WriteObservabilityOptions`; a hook body calls it as `ctx.notice(message)`), or by a `save_notice` node of a flow the write triggered. Info severity: it reports an outcome, never a problem, so it is distinct from `warnings` (the advisory validation-rule hits) and a client shows it with, or in place of, its own success message. One message: when more than one call sets it, the LAST one wins. Present ONLY when a hook set a non-empty message on a write that succeeded; otherwise the key is omitted. A nested write a hook or a flow made inside this one carries its own options, so its notice never reaches this answer. Response-only: never stored on the record. |

### Nested Shape: `CreateDataResponse.droppedFields[number]`

A write-path strip event: caller-supplied fields legally dropped from the payload, or written with the engine's computed value in place of the caller's

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object the write targeted (resolved object name) |
| **fields** | `string[]` | ✅ | Caller-supplied field names whose value the engine did not store: removed from the write payload, or (`stored_expression`) written with the computed value in place of the caller's |
| **reason** | `Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'>` | ✅ | Why the fields were dropped: static readonly, a TRUE readonlyWhen predicate, the primary-key strip of a payload id the engine ruled is not an identifier, a computed (formula) field no driver has a column for, or a stored field whose declared expression the engine computes on every write, so the caller's different value was replaced by the computed one |

### Nested Shape: `CreateDataResponse.warnings[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **field** | `string` | ✅ | The field the finding is about (`_record` for an object-level rule). |
| **code** | `string` | ✅ | Machine-readable finding code, e.g. `required`, `invalid_type`, `rule_violation`. |
| **message** | `string` | ✅ | Human-readable message — a validation rule's author-written text where one exists. |
| **rule** | `string` | optional | The `name` of the ADVISORY validation rule this finding reports. Present only on an advisory rule hit. |
| **severity** | `Enum<'warning' \| 'info'>` | optional | The advisory rule's declared severity, `warning` or `info`. Present only on an advisory rule hit. |
| **scope** | `{ field: string; value: string }[]` | optional | The row columns a scoped lookup cell was resolved within, each with the cell the row gave it, in the order the refusal names them. Present only on an import cell error whose `code` is `reference_out_of_scope`: the value matches a record, but none within these columns, so a client can name the scoping column and its cell in its own text instead of parsing `message`. |
| **perCompany** | `true` | optional | Tells a number whose company is not settled apart from one that no record has. Present, and always `true`, only on an import cell error whose `code` is `reference_not_found`: each company can have its own such number, the caller can read a record that has it, and the company of the row does not settle which one is meant. Naming the right company in the row, or writing the record id, settles it. Absent where the caller can read no record with the number, whether or not one exists. |


---

## CreateManyDataRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object name |
| **records** | `Record<string, any>[]` | ✅ | Array of records to create |


---

## CreateManyDataResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object name |
| **records** | `Record<string, any>[]` | ✅ | Created records |
| **count** | `number` | ✅ | Number of records created |
| **droppedFields** | `{ object: string; fields: string[]; reason: Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'> }[]` | optional | Write-observability: caller-supplied `readonly` fields the in-engine create-side strip (`engine.insert`, `isSystem`-gated) removed before the rows were written. AGGREGATED across the batch (one event per object/reason with the UNION of dropped field names) rather than per-row, because this response is `{ object, records, count }` and has no per-row slot to hang a drop set on — a union is the only view it can represent. So read a name here as "at least one row dropped this field", NOT "every row dropped the same set": the strip runs INSIDE `engine.insert` after the `beforeInsert` hooks and exempts keys a hook itself wrote, tracked per row: rows where a hook stamped a protected key drop a different set from rows where it did not. Present ONLY when ≥1 field was dropped; the creates still succeeded without them (count/success unchanged). REST additionally surfaces this union as the `X-ObjectStack-Dropped-Fields` response header, each field and reason once. Optional — omit-when-empty keeps the shape backward-compatible. (The same reading applies to the partial-success bulk create, whose batch-level `droppedFields` names no row for the same reason. The paths that DO carry per-row `droppedFields` on each result are the bulk UPDATE and the mixed batch, where each row is its own engine call — see BatchOperationResultSchema.) |

### Nested Shape: `CreateManyDataResponse.droppedFields[number]`

A write-path strip event: caller-supplied fields legally dropped from the payload, or written with the engine's computed value in place of the caller's

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object the write targeted (resolved object name) |
| **fields** | `string[]` | ✅ | Caller-supplied field names whose value the engine did not store: removed from the write payload, or (`stored_expression`) written with the computed value in place of the caller's |
| **reason** | `Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'>` | ✅ | Why the fields were dropped: static readonly, a TRUE readonlyWhen predicate, the primary-key strip of a payload id the engine ruled is not an identifier, a computed (formula) field no driver has a column for, or a stored field whose declared expression the engine computes on every write, so the caller's different value was replaced by the computed one |


---

## DeleteDataRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object name |
| **id** | `string` | ✅ | Record ID to delete |
| **expectedVersion** | `string` | optional | Optimistic concurrency token (typically the `updated_at` value the client read). When provided, the server compares it against the current record version and returns 409 CONCURRENT_UPDATE if they differ. Optional — omit to skip the check. The quoted-empty entity-tag (`""`) is refused 400 VALIDATION_FAILED, not treated as omitted. |


---

## DeleteDataResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object name |
| **id** | `string` | ✅ | Deleted record ID |
| **success** | `boolean` | ✅ | Whether deletion succeeded |
| **recycleBinEntryId** | `string` | optional | The recycle-bin entry this delete wrote, to restore it; absent when the delete wrote none |


---

## DeleteManyDataRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **ids** | `string[]` | ✅ | Array of record IDs to delete (server caps the count — see batch.maxBatchSize) |
| **options** | `{ atomic?: boolean; returnRecords?: boolean; continueOnError?: boolean }` | optional | Delete options |
| **object** | `string` | ✅ | Object name |

### Nested Shape: `DeleteManyDataRequest.options`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **atomic** | `boolean` | optional (default: `false`) | Opt-in all-or-nothing. When explicitly true the whole batch runs inside ONE engine transaction: the first failure rolls back every prior write, and the response reports zero successes — each row carries `errors[0].code` ROLLED_BACK (written, then undone), the causal row its own error, and rows never reached NOT_ATTEMPTED. A runtime that cannot roll back REFUSES the request (501 NOT_IMPLEMENTED) rather than silently degrading to best-effort — probe `capabilities.transactionalBatch` on /discovery first. On a database that has only short transactions (remote Turso) that answer holds for `POST /data/{object}/batch` and `POST /batch`; `updateMany` and `deleteMany` still refuse atomic there. Takes precedence over continueOnError. Default false: sequential best-effort. |
| **returnRecords** | `boolean` | optional (default: `false`) | If true, return full record data in response |
| **continueOnError** | `boolean` | optional (default: `false`) | If true (and atomic=false), continue processing remaining records after errors. Default false: the first failure ENDS the run — records before it stay written (nothing is rolled back on this arm), and every record after it is reported `errors[0].code` NOT_ATTEMPTED rather than omitted, so `results` always covers all `total` records and `succeeded + failed === total`. |
| **validateOnly** | `never` | optional | [REMOVED] `options.validateOnly` was removed from BatchOptions in @objectstack/spec 17.0.0. It was never implemented: the batch surfaces persisted regardless, so a "dry-run" would have silently executed. There is no dry-run today — drop the key. If you need to preview a batch without writing, open an issue so it can be designed (no-commit cascade / constraint semantics) and reintroduced as a flag that actually holds. |


---

## DeleteManyDataResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Operation success status |
| **error** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }` | optional | Error details if success is false |
| **meta** | `{ timestamp: string; duration?: integer; requestId?: string; traceId?: string }` | optional | Response metadata |
| **operation** | `Enum<'create' \| 'update' \| 'upsert' \| 'delete'>` | optional | Operation type that was performed |
| **total** | `number` | ✅ | Total number of records in the batch |
| **succeeded** | `number` | ✅ | Number of records that succeeded |
| **failed** | `number` | ✅ | Number of records that failed |
| **results** | `{ id?: string; success: boolean; errors?: object[]; data?: Record<string, any>; … }[]` | ✅ | Detailed results for each record |

### Nested Shape: `DeleteManyDataResponse.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>` | ✅ | Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages) |
| **declaredCode** | `string` | optional | The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112) |
| **message** | `string` | ✅ | Readable error message |
| **userMessage** | `string` | optional | Producer-marked user-facing refusal text, verbatim, in the request's locale: platform-composed text falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its declared wording. Present exactly when the producer opted in at throw time; consumers render it to end users as received and keep their generic substitution for anything unmarked. Status-agnostic; never replaces `message`. |
| **refusal** | `true` | optional | Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the withhold arms read it, a declared refusal is still withheld). Absent (the default) on a declared fault, whose `message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence is the declaration — `true` is the only value. |
| **category** | `string` | optional | Error category (e.g. validation, authorization) |
| **retryable** | `boolean` | optional | Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed |
| **retryStrategy** | `Enum<'no_retry' \| 'retry_immediate' \| 'retry_backoff' \| 'retry_after'>` | optional | Recommended retry strategy |
| **retryAfterSeconds** | `integer` | optional | Whole seconds to wait before sending the request again; the Retry-After response header carries the same number |
| **httpStatus** | `integer` | optional | HTTP status of the response carrying this error |
| **details** | `any` | optional | Additional error context (e.g. field validation errors) |
| **requestId** | `string` | optional | Request ID for tracking |

### Nested Shape: `DeleteManyDataResponse.meta`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ |  |
| **duration** | `integer` | optional | Server-side processing duration in milliseconds |
| **requestId** | `string` | optional |  |
| **traceId** | `string` | optional |  |

### Nested Shape: `DeleteManyDataResponse.results[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | optional | Record ID if operation succeeded |
| **success** | `boolean` | ✅ | Whether this record was processed successfully |
| **errors** | `{ code: Enum<'VALIDATION_ERROR' \| 'INVALID_FIELD' \| 'MISSING_REQUIRED_FIELD' \| …>; declaredCode?: string; message: string; userMessage?: string; … }[]` | optional | Array of errors if operation failed. Branch on `errors[0].code` — an atomic batch that rolled back marks rows that were written then undone with code ROLLED_BACK and rows never reached with NOT_ATTEMPTED, while the causal row keeps its own error. A NON-atomic batch that stopped (the `continueOnError: false` default) marks its un-attempted tail with the same NOT_ATTEMPTED code — rows before the failure stay written and keep reporting success, since nothing was rolled back. |
| **data** | `Record<string, any>` | optional | Full record data (if returnRecords=true) |
| **index** | `number` | optional | Index of the record in the request array |
| **droppedFields** | `{ object: string; fields: string[]; reason: Enum<'readonly' \| 'readonly_when' \| 'primary_key' \| 'computed' \| 'stored_expression'> }[]` | optional | Write-observability: caller-supplied fields LEGALLY stripped from THIS row before it was written — static `readonly` / TRUE `readonlyWhen` on update, or the in-engine static `readonly` strip on create. Per-row because a batch can drop different fields on different rows (`readonlyWhen` is record-state-dependent). Present ONLY when ≥1 field was dropped for this row; the row still succeeded (success unchanged). A single response header cannot say which row dropped what, so this body field stays the canonical per-row channel; REST also sends the `X-ObjectStack-Dropped-Fields` response header on the answer, naming the union of the rows' drops (each field and reason once). Optional — omit-when-empty keeps the shape backward-compatible. |


---

## DeleteMetaItemRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type name |
| **name** | `string` | ✅ | Item name |
| **parentVersion** | `string` | optional | ADR-0008 optimistic-concurrency pin: the version token the caller believes is current (on the REST door, the `If-Match` request header). Present, a concurrent edit is reported as a 409 conflict instead of silently reset; absent = last-write-wins against the current row (App Studio's "Reset" button is unpinned). |
| **actor** | `string` | optional | Identity recorded on the delete's history tombstone row. On the REST door this is the request's authenticated identity (one producer) — never a caller-supplied header. Absent, the event is recorded actor-less (null), deliberately not attributed to "system". |
| **message** | `string` | optional | The change note recorded on the delete's history tombstone row (`sys_metadata_history.change_note`, read back as the event's `message`), as a save names its own. Stated in-process by a door that keeps its own record of why a change was made: the Setup adjustment doors pass it when restoring every cell removes the row. The `DELETE /meta/:type/:name` door reads no note. Absent, the tombstone records none, exactly as before. |
| **state** | `Enum<'active' \| 'draft'>` | optional | Which lifecycle row to discard: `draft` discards the pending draft overlay only (the still-active overlay, if any, keeps serving); `active` or absent resets the live row. Absent defaults to `active`. |
| **dropStorage** | `boolean` | optional | Destructive opt-in, default false: also drop the object's physical table after the metadata row is removed (`object` type + `active` state only; never `sys_` tables). Used by the "discard a previewed object" flow so a publish-to-preview leaves no orphan table. A table that could not be dropped stays, and the answer's `advisories` name it. |
| **member** | `string` | optional | Bundle member selector, for a metadata type whose identity is a pair (today only `email_template`, identified by `(name, locale)`): the member this request addresses, spelled as its discriminator value (`zh-CN`). Absent, the canonical member (`en-US` for `email_template`), which is what a bare-name read answers; naming the canonical value is the same request. It is not the response translation locale, which `?locale=` and `Accept-Language` choose. Refused with 400 `VALIDATION_ERROR` on a type that has no members, and for a blank value or one longer than a stored member can be (100 characters). A well-formed member with nothing stored or shipped answers as that door answers an absent item. |
| **packageId** | `string \| null` | optional | ADR-0048 — the software package whose row this delete removes (`sys_metadata.package_id`; `?package=<id>` on the REST door, where `all` and an empty value name no package), as a save names the row it writes. Named, the delete removes that package's row and never another package's. A package that holds no row removes nothing, with one exception: when the package ships the item, and the read naming it serves the environment's own row (no package stamp) as its customization, the delete of the `active` row removes that row, and the receipt says so. Not where a delete naming no package is refused `403 NOT_OVERRIDABLE` for that row. For a read-only package that takes customizations, `os migrate packageless-overlays` moves the row into its `<package>.custom` package, and naming that package removes it; a kernel package has none, and its row stays served. Absent or `null` names no package: the delete of the `active` row then removes the row of the one package the item's active rows are bound to, is refused `409 RESOURCE_CONFLICT` when they are bound to two or more, and with none removes the env-local row (no package stamp). A disabled package's row is never removed so: while an enabled package ships the item the env-local row beside it is, and otherwise the delete is refused `409 RESOURCE_CONFLICT` until that package is enabled or named. Nor is the env-local row of a name whose every holder is disabled, one that ships the item in code and stores no row included, where the read naming no package hides that row with them: the delete is refused `409 RESOURCE_CONFLICT` until such a package is enabled, as naming a package does not reach that row (`403 NOT_OVERRIDABLE` comes first where the same delete is refused so with the package enabled). Bound to two or more, one exception: a bundled type's member of a name no package ships in code, whose active rows a base package and one or more packages declaring it hold, with no package-unbound row beside them, is the row-held base's, as the read naming no package serves it, and the delete removes the base's row as naming the base does (two packages neither of which declares the other are still refused `409`). The dependents' rows stay. Where the base holds no other member of the name, or the member is the canonical one, the next request naming no package is judged over them alone: one dependent's row is served next and a second delete naming no package removes it too, while two or more are judged by the rule above. At a named non-canonical member while the base still holds another member, the read naming no package still takes the base's address and answers `404` until the base holds a row there again, and a second delete naming no package still removes a lone dependent's row there. The base's copy comes back only by saving it again. The discard of the `draft` removes the draft a draft save naming no package writes, the one the per-item publish naming none promotes, and is refused where that publish is (see `PublishMetaItemRequestSchema.packageId`). Beside a disabled package's row or draft, while an enabled package ships the item, the discard removes the env-local draft where one is stored, whichever draft that save and that publish take. The removed row is the one `parentVersion` is judged against. When another row of the item is still stored afterwards, the receipt `message` names it. |


---

## DeleteMetaItemResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ |  |
| **reset** | `boolean` | optional |  |
| **seq** | `integer` | optional | Monotonic sequence number of the metadata event this delete appended to the item history (sys_metadata_history.event_seq) — the ordering token the history/audit trail is read by, and the same key both write-verb siblings declare. Unlike `version` it is not an OCC token. Optional HERE, unlike on those siblings, because only the repository path's delete-ful branch appends an event: a no-op reset (no overlay row existed) and the control-plane legacy raw-engine path both answer without one. Absence means "this branch appended no history event", never "nothing was deleted" — read `reset` for that. |
| **projectionApplied** | `{ success: boolean; error?: string; notice?: string }` | optional | Outcome of the awaited ADR-0094 mutation projector — the post-persist step that materializes this metadata into its derived data-plane read model. The same receipt `{@link SaveMetaItemResponseSchema}` and `{@link PublishMetaItemResponseSchema}` carry, because the projector runs on all three verbs of this door: on a delete it re-reads the layered state and either retires the derived record or resets it to the artifact baseline. Present ONLY when a projector is registered for this metadata type AND a row was actually deleted, which is why it is optional: its absence means "no projector ran", never "the projection failed". Best-effort by design — a projector failure is reported here and logged, never thrown, so a caller that needs the read model to be live must check `projectionApplied.success` rather than rely on the 200. |
| **message** | `string` | optional |  |
| **advisories** | `{ rule: string; path: string; where: string; message: string; … }[]` | optional | What the delete did to the rows of the object it changed, in the same element shape and omitted-when-empty discipline as `SaveMetaItemResponseSchema.advisories`. Present ONLY when at least one entry was raised: an empty array is never emitted, so a clean answer's bytes are unchanged and a caller that ignores this key behaves exactly as before. A removal that hands an object back the definition beneath it (an `object_extension` that re-declared a field) can make a stored computed field (a non-`formula` field declaring `expression`) compute something new; per such field, the fill of the object's existing rows the save door also runs: `stored-expression-filled` (`info`, the rows written) or `stored-expression-fill-incomplete` (`warning`, what is left and how to fill it). With `dropStorage`, one `object-storage-left` (`warning`) when the object's table could not be dropped: it names the table and the datasource it is in, or says that it may be in the default database. The delete itself SUCCEEDED either way. |

### Nested Shape: `DeleteMetaItemResponse.projectionApplied`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | False when the projector threw; the metadata delete itself still succeeded. |
| **error** | `string` | optional | Projector failure message, present only when `success` is false. |
| **notice** | `string` | optional | What the projector has to tell the writer, in one sentence: something it did not do on purpose and why, or what the write changed beyond the item itself. Nothing failed: `success` is true. Example: a saved pull `job` that is not scheduled because the deployment runs no scheduled work. |

### Nested Shape: `DeleteMetaItemResponse.advisories[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **rule** | `string` | ✅ | Stable diagnostic rule id (`flow-multi-write-unfiltered`, `approval-expression-invalid`, …). Machine-readable and stable across releases — the key a renderer groups or suppresses by. |
| **path** | `string` | ✅ | Config path inside the SUBMITTED body (`flows[0].nodes[1].config.multi`), so an editor can jump to the offending key. May be empty when the finding is about the item as a whole. The TOP-LEVEL collection entry follows one rule. The gate evaluates against a private per-write snapshot whose indexes no caller can resolve; a collection-resident write type is one whose collection that snapshot fills with the tenant's other stored items beside the written one, and there the entry is keyed by NAME, never by an array index — for example `objects.acme_invoice.sharingModel` (an `object` write) or `datasets.acme_invoice_metrics.dimensions[0].field` (a `dataset` write). Every other write type is the sole member of its own collection in that snapshot, so its `[0]` IS the written item and stays positional (for example `flows[0]...`). Which write types are collection-resident is derived, never listed: `@objectstack/lint`'s runtime gate computes the set (`NAME_KEYED_STACK_KEYS`) as the collections it carries as resolution context that a gated write type also lands in, so it changes with the gate, not with this text. An entry whose name cannot be spliced into a dotted path keeps its index. Nested positions inside one named item stay positional (`objects.acme_invoice.indexes[1]`): they index the author's own document. |
| **where** | `string` | ✅ | Human-readable location — `flow "leave_approval" · node "approve"`. Prose for a person; use `path` for anything mechanical. |
| **message** | `string` | ✅ | What is wrong, in the rule author's own words. |
| **hint** | `string` | ✅ | How to fix it. |
| **severity** | `Enum<'error' \| 'warning' \| 'info'>` | ✅ | How the gate treated this finding. `error` means the write was REFUSED (these appear on the 422, never on a 2xx); `warning` / `info` are advisory — the write succeeded and the finding is FYI. |
| **userMessage** | `string` | optional | The finding's user-facing sentence, composed by its producer in the request's locale (else the workspace default locale, else `en`) — the same field name and producer-marked meaning as `ApiErrorSchema.userMessage`. Present only when the producer authors a user sentence for this `rule`; absent, a consumer renders `message` as before. Consumers render it as received; `rule` stays the stable id and `message` / `hint` stay the developer-facing text. |


---

## DestructiveChangeIssue

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `string` | ✅ | What the save loses: `field_removed`, `field_type_change`, `field_required_no_default`, `currency_mode_to_record`, `currency_field_repointed`, `home_amount_rate_source_changed`, `unit_code_field_declared` or `unit_mode_to_record`; or, where the save would lose nothing, `unique_over_duplicates`: a new unique rule the stored rows already break, refused with `force` too, its message giving counts and no record value. |
| **field** | `string` | optional | The field the finding is about. |
| **message** | `string` | ✅ | The finding in prose. When `stillShownBy` names items, the prose ends by naming them too. |
| **stillShownBy** | `{ type: string; name: string; where: string[]; via?: string; … }[]` | optional | The metadata items that still show the field, computed from the environment's served metadata (one served listing per type: what the code packages register, with this environment's stored active rows folded over them; drafts are not read, and no record is read). On `field_removed` and `field_type_change` findings only; absent on every other code, and absent when it could not be computed: a listing could not be read, a judge threw or could not be loaded, or the retyped field's new definition carries no readable `type` (absent is "not computed", `[]` is "computed, none"). On `field_removed`: the `object`, `view`, `dataset`, `dashboard`, `page`, `flow`, `report` and `form` items in which the platform's reference-integrity suite, form-layout check and widget-binding check (`@objectstack/lint`, the judges `os validate` runs) find a reference that resolves with the field and dangles without it, the saved body taken as the save would write it; an authored `form` item is judged in the form view item shape the form-layout check reads, and a form the served `form` listing projects from an old-shape `view` is named once, as that view; plus each dashboard widget bound to a dataset dimension or measure that dangles (`via`). A position those judges do not read is not seen, nor is an item of any other type (an app, an action, a permission set), nor code outside the metadata. On `field_type_change`: each filter rule of a served `view` item bound to the saved object that names the field by its bare name and whose operator does not fit the new type, judged by `filterOperatorFieldTypeFit` (an operator is unfit only where a declared-type door refuses it; a filter another door refuses, such as one that compares a field retyped to `formula` with a written value, is not named), and each rule that compares the field with another (`value: { $field }`), on either side, when the types the save would write cannot be compared (`crossFieldComparisonVerdict`; a `formula` never can). The rules read are a view item's `config.filter` (the canonical served shape), a flattened list overlay's own `filter`, and the `userFilters.tabs[].filter` of either, rules inside an any-of group included. Filters elsewhere (datasets, dashboards, reports, flows), dotted paths, and written values are not judged there. The save does not edit any listed item. |

### Nested Shape: `DestructiveChangeIssue.stillShownBy[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | The metadata type of the item: `view` (a list view, or a form in an old-shape view), `form` (an authored form item), `dataset`, `dashboard`, `page`, `flow`, `report`, or `object` (another object, or the saved object's own body). |
| **name** | `string` | ✅ | The item's name, as the served list names it. One item can appear in more than one entry: a dashboard once directly and once per `via` dataset, a view once per unfit `operator` and once for its rules that compare two fields. |
| **where** | `string[]` | ✅ | Each position inside the item that names the field, as a path relative to the item as the served listing presents it: `config.columns[1]` or `config.sections[0].fields[2]` on a view item (the served listing never presents a `{ list, form, listViews }` container, only the view items it expands into), `columns[1]` on a flattened list overlay, `sections[0].fields[1]` on a `form` item, `widgets[3]` on a dashboard. The literal `(root)` when the finding sits on the item itself. |
| **via** | `string` | optional | A dashboard widget shows the field through this dataset: it names a dimension or measure of the dataset, and that dimension or measure names the field. |
| **operator** | `string` | optional | On a `field_type_change` entry only: the filter operator, as the view rule spells it, that no longer fits the new type (`filterOperatorFieldTypeFit` answers `unfit`). Absent on an entry whose rules compare the field with another (`value: { $field }`): there the two types no longer compare, and the operator is not at fault. |


---

## DiffMetaItemRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type name |
| **name** | `string` | ✅ | Item name |
| **fromVersion** | `integer` | optional | The older side's history version, a whole number as the history lists it. Absent, the nearest earlier version whose body differs from the `to` side's. A version with no history row of the item (or, with `packageId`, or with none where one row slot holds the name or the slot of the row-held base or of a declared override is addressed, of that holder) is refused 404 `VERSION_NOT_FOUND`. |
| **toVersion** | `integer` | optional | The newer side's history version, a whole number as the history lists it. Absent, the active row (with `packageId`, or with none where one row slot holds the name or the slot of the row-held base or of a declared override is addressed, that holder's own active row). Refused 404 `VERSION_NOT_FOUND` as `fromVersion` is. |
| **packageId** | `string` | optional | Optional package ID (`?package=` on the REST door, the `/layers` spelling) — for a type these doors address by package (every type stored per (package, name), and dashboard, report, app, page, hook, book, analytics_cube, doc, view, form, datasource, seed, translation, position and external_catalog), the holder whose versions to address: the slot of the row a read naming the package serves (its own row, its `.custom` pair's declared override, or the package-less row that read falls back to), else the package's own empty slot when it ships the name; a package that neither holds nor ships the name is refused 409 `not-held-by-qualifier` (ADR-0150 D3/D4). Versions attributed to no package, or to the environment, are that slot's only while it is the name's sole slot. Absent, a name two holders hold (in stored rows or in code) is refused 409 naming every holder, except where the read naming no package serves the row-held base (a bundled type's member of a name no package ships in code, whose active rows a base package and one or more packages declaring it hold, with no package-unbound row beside them): there the base's slot is addressed, as naming the base addresses it. Two packages neither of which declares the other are still refused. And except, on doc, view, form and translation, where a base package's own row, the package-less row, or both stand beside the row of the base's `.custom` pair that declares an override of it, with no other row: those rows are one item, so the row the read naming no package serves is addressed. Where the base alone ships the name that is the pair's row, and naming the pair or the base addresses it too: the item's versions are then the pair's, the base's, the environment's and those attributed to no package, and a version that declares no override is not restored into the pair's row (403 `NOT_OVERRIDABLE`). Where that read serves another of the rows (two packages ship the name, or none does), a request naming no package follows it: the versions are that row's own and those attributed to no package or to the environment, and the pair's are addressed by naming the pair. On dashboard, report, app, page, hook, book and analytics_cube a package holding the name only in code counts for the rollback alone, beside another package's own stored item; the history and the diff count stored rows. On doc, view, form, datasource, seed, translation, position and external_catalog all three count stored rows alone. Refused with 400 `VALIDATION_ERROR` on any other type. |


---

## DiffMetaItemResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the diffed item. |
| **name** | `string` | ✅ | Name of the diffed item. |
| **fromVersion** | `number \| null` | ✅ | The older side's history version, `null` when that side is absent (e.g. the item had no earlier version). |
| **toVersion** | `number \| null` | ✅ | The newer side's history version, `null` when that side is absent. |
| **added** | `{ path: string; value: any }[]` | ✅ | Members present in `to` and absent in `from`. |
| **removed** | `{ path: string; value: any }[]` | ✅ | Members present in `from` and absent in `to`. |
| **changed** | `{ path: string; from: any; to: any }[]` | ✅ | Members present on both sides with different values. |

### Nested Shape: `DiffMetaItemResponse.added[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | ✅ | Dot path of the added member. |
| **value** | `any` | ✅ | The added value. |

### Nested Shape: `DiffMetaItemResponse.removed[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | ✅ | Dot path of the removed member. |
| **value** | `any` | ✅ | The removed value. |

### Nested Shape: `DiffMetaItemResponse.changed[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | ✅ | Dot path of the changed member. |
| **from** | `any` | ✅ | The older side's value. |
| **to** | `any` | ✅ | The newer side's value. |


---

## DisablePackageRequest

Disable package request

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Package ID to disable |


---

## DisablePackageResponse

Disable package response

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **package** | `{ manifest: object; source: Enum<'code' \| 'marketplace' \| 'authored'>; status?: Enum<'installed' \| 'disabled' \| 'installing' \| 'upgrading' \| 'uninstalling' \| 'error'>; enabled?: boolean; … }` | ✅ | Disabled package details |
| **message** | `string` | optional | Disable status message |

### Nested Shape: `DisablePackageResponse.package`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **manifest** | `{ id: string; namespace?: string; defaultDatasource?: string; version: string; … }` | ✅ | Package manifest at the AUTHORING stage; a row installed by a `defineStack()` host carries the assembled body instead — see `AssembledInstalledPackageSchema` / `InstalledPackageAtEitherStageSchema` |
| **source** | `Enum<'code' \| 'marketplace' \| 'authored'>` | ✅ | Where the installed package came from: code (registered by the deployment's own code), marketplace (installed from the marketplace), or authored (a database-authored package) |
| **status** | `Enum<'installed' \| 'disabled' \| 'installing' \| 'upgrading' \| 'uninstalling' \| 'error'>` | optional (default: `"installed"`) | Package state: installed, disabled, installing, upgrading, uninstalling, or error |
| **enabled** | `boolean` | optional (default: `true`) | Whether the package is currently enabled |
| **installedAt** | `string` | optional | Installation timestamp |
| **updatedAt** | `string` | optional | Last update timestamp |
| **installedVersion** | `string` | optional | Currently installed version for quick access |
| **previousVersion** | `string` | optional | Version before the last upgrade |
| **statusChangedAt** | `string` | optional | Status change timestamp |
| **errorMessage** | `string` | optional | Error message when status is error |
| **settings** | `Record<string, any>` | optional | User-provided configuration settings |
| **upgradeHistory** | `{ fromVersion: string; toVersion: string; upgradedAt: string; status: Enum<'success' \| 'failed' \| 'rolled_back'>; … }[]` | optional | Version upgrade history |
| **registeredNamespaces** | `string[]` | optional | Namespace prefixes registered by this package |
| **defaultDatasourceNotFollowed** | `{ datasource: string; objects: string[]; message: string }` | optional | Present while objects of this package are not in the datasource its manifest (or the last install) names, because their records are elsewhere. Answered to a deployment administrator |


---

## EnablePackageRequest

Enable package request

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Package ID to enable |


---

## EnablePackageResponse

Enable package response

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **package** | `{ manifest: object; source: Enum<'code' \| 'marketplace' \| 'authored'>; status?: Enum<'installed' \| 'disabled' \| 'installing' \| 'upgrading' \| 'uninstalling' \| 'error'>; enabled?: boolean; … }` | ✅ | Enabled package details |
| **message** | `string` | optional | Enable status message |

### Nested Shape: `EnablePackageResponse.package`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **manifest** | `{ id: string; namespace?: string; defaultDatasource?: string; version: string; … }` | ✅ | Package manifest at the AUTHORING stage; a row installed by a `defineStack()` host carries the assembled body instead — see `AssembledInstalledPackageSchema` / `InstalledPackageAtEitherStageSchema` |
| **source** | `Enum<'code' \| 'marketplace' \| 'authored'>` | ✅ | Where the installed package came from: code (registered by the deployment's own code), marketplace (installed from the marketplace), or authored (a database-authored package) |
| **status** | `Enum<'installed' \| 'disabled' \| 'installing' \| 'upgrading' \| 'uninstalling' \| 'error'>` | optional (default: `"installed"`) | Package state: installed, disabled, installing, upgrading, uninstalling, or error |
| **enabled** | `boolean` | optional (default: `true`) | Whether the package is currently enabled |
| **installedAt** | `string` | optional | Installation timestamp |
| **updatedAt** | `string` | optional | Last update timestamp |
| **installedVersion** | `string` | optional | Currently installed version for quick access |
| **previousVersion** | `string` | optional | Version before the last upgrade |
| **statusChangedAt** | `string` | optional | Status change timestamp |
| **errorMessage** | `string` | optional | Error message when status is error |
| **settings** | `Record<string, any>` | optional | User-provided configuration settings |
| **upgradeHistory** | `{ fromVersion: string; toVersion: string; upgradedAt: string; status: Enum<'success' \| 'failed' \| 'rolled_back'>; … }[]` | optional | Version upgrade history |
| **registeredNamespaces** | `string[]` | optional | Namespace prefixes registered by this package |
| **defaultDatasourceNotFollowed** | `{ datasource: string; objects: string[]; message: string }` | optional | Present while objects of this package are not in the datasource its manifest (or the last install) names, because their records are elsewhere. Answered to a deployment administrator |


---

## FieldStillShownBy

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | The metadata type of the item: `view` (a list view, or a form in an old-shape view), `form` (an authored form item), `dataset`, `dashboard`, `page`, `flow`, `report`, or `object` (another object, or the saved object's own body). |
| **name** | `string` | ✅ | The item's name, as the served list names it. One item can appear in more than one entry: a dashboard once directly and once per `via` dataset, a view once per unfit `operator` and once for its rules that compare two fields. |
| **where** | `string[]` | ✅ | Each position inside the item that names the field, as a path relative to the item as the served listing presents it: `config.columns[1]` or `config.sections[0].fields[2]` on a view item (the served listing never presents a `{ list, form, listViews }` container, only the view items it expands into), `columns[1]` on a flattened list overlay, `sections[0].fields[1]` on a `form` item, `widgets[3]` on a dashboard. The literal `(root)` when the finding sits on the item itself. |
| **via** | `string` | optional | A dashboard widget shows the field through this dataset: it names a dimension or measure of the dataset, and that dimension or measure names the field. |
| **operator** | `string` | optional | On a `field_type_change` entry only: the filter operator, as the view rule spells it, that no longer fits the new type (`filterOperatorFieldTypeFit` answers `unfit`). Absent on an entry whose rules compare the field with another (`value: { $field }`): there the two types no longer compare, and the operator is not at fault. |


---

## FindDataRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The unique machine name of the object to query (e.g. "account"). |
| **query** | `{ object: string; fields?: string[]; where?: [string, string, any] \| [string, string] \| [string, object, ...object[]] \| object[] \| Record<string, any> \| any; search?: string \| object; … }` | optional | Structured query definition (filter, sort, select, pagination) — the canonical QueryAST or its transport spelling. |

### Nested Shape: `FindDataRequest.query`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object name (e.g. account) |
| **fields** | `string[]` | optional | Fields to retrieve — names of the queried object's OWN columns, at least one: omit `fields` to read every column, because an empty list or a blank name is refused rather than read as every column. A dotted path (`owner.name`) is not a projection: no driver resolves one, and the ingress refuses it with `400 INVALID_FIELD`. Related data is read with `expand`, whose nested QueryAST both filters (`where`) and selects (`fields`) the related record's columns. The projection must RETAIN the foreign-key column: `fields: ['title']` with `expand: 'project_id'` resolves nothing, because the relation is carried by that key — add `'project_id'` and it works. Where the value is wanted on the queried object itself, denormalise it onto that object (a stored field, written when the source changes), the same remedy the sort axis prescribes. |
| **where** | `[string, string, any] \| [string, string] \| [string, object, ...object[]] \| object[] \| Record<string, any> \| any` | optional | Filtering criteria (WHERE) — a filter condition, or the input-only `FilterArray` sugar (`['status', '=', 'open']`), which is lowered through `parseFilterAST` before the query is produced. |
| **search** | `string \| { query: string; fields?: string[]; fuzzy?: boolean; operator?: Enum<'and' \| 'or'>; … }` | optional | Full-text search — the query text (canonical, ADR-0061 D1), or a structured FullTextSearch configuration |
| **searchFields** | `string[]` | optional | Narrow the search to these fields (server-intersected with the allowed searchable set — can only narrow, never widen; ADR-0061 D1) — at least one field name; a value naming no field (blank, only commas and spaces, or an empty list) is refused |
| **orderBy** | `{ field: string; order?: Enum<'asc' \| 'desc'> }[]` | optional | Sorting instructions (ORDER BY). A select or radio field holding one value sorts in the order its options are declared, not by its stored code, on every built-in driver and on a plugin driver whose datasource has schemaMode external |
| **limit** | `integer` | optional | Max records to return (LIMIT) |
| **offset** | `integer` | optional | Records to skip (OFFSET) |
| **top** | `integer` | optional | Alias for limit (OData compatibility) |
| **cursor** | `never` | optional | [REMOVED] `query.cursor` was removed in @objectstack/spec 17 (ADR-0049) — no driver ever implemented keyset pagination, so the cursor was accepted and ignored and every page came back identical (a caller looping "until hasMore is false" never terminates). Delete the key; `QueryBuilder.cursor()` was removed with it. Express the keyset as an ordinary `where` predicate on your sort key — `where: { created_at: { $gt: last.created_at } }` with the matching `orderBy` — which every driver executes with canonicalised comparands. A first-class cursor, if ever built, will be a response-minted opaque token, not this caller-built record. |
| **joins** | `never` | optional | [REMOVED] `query.joins` was removed in @objectstack/spec 17 (ADR-0049) — no engine or driver ever read it: a query carrying `joins` behaved exactly as if the key were absent, while its name squatted on the reserved REST parameter set. Delete the key. Related records are read through `expand` — `expand: { owner_id: { object: 'sys_user', fields: ['name'] } }` — which the engine resolves via batch $in queries, and whose nested query selects the related record's own columns. Keep the foreign key in your own projection (`fields: ['title', 'owner_id']`): the relation is carried by that column, so projecting it away leaves expansion nothing to resolve. A dotted `fields` path is NOT a replacement — no driver ever resolved one and the ingress refuses it (`400 INVALID_FIELD`). |
| **aggregations** | `{ function: Enum<'count' \| 'sum' \| 'avg' \| 'min' \| 'max' \| 'count_distinct'>; field?: string; alias: string; filter?: any }[]` | optional | Aggregation functions |
| **groupBy** | `(string \| { field: string; dateGranularity?: Enum<'day' \| 'week' \| 'month' \| 'quarter' \| 'year'>; alias?: string })[]` | optional | GROUP BY targets (strings or `{field, dateGranularity?}` objects for date bucketing) |
| **having** | `any` | optional | HAVING — filter over the AGGREGATED rows (aggregation aliases + groupBy projections); applied before the groups are ordered and cut |
| **windowFunctions** | `never` | optional | [REMOVED] `query.windowFunctions` was removed in @objectstack/spec 17 (ADR-0049) — `find()` never applied it: no engine or driver read the key on the query path, so every OVER clause it declared was silently dropped. Delete the key. Window functions are a SQL-driver capability behind `SqlDriver.findWithWindowFunctions(object, query)` (embedder-level; not on the `IDataDriver` contract or the REST surface); request-level analytics are `aggregations` + `groupBy`. |
| **distinct** | `never` | optional | [REMOVED] `query.distinct` was removed in @objectstack/spec 17 (ADR-0049 / ADR-0078) — no driver ever rendered SELECT DISTINCT; the flag's only observable effect was MIS-WIRED: the REST list path treated a distinct query as not countable and silently degraded `total`/`hasMore` to a page-local estimate while still returning duplicate rows. Delete the key; `QueryBuilder.distinct()` was removed with it, and the count suppression is gone (`total` is truthful again). For unique values of one column use the SQL/memory drivers' `distinct(object, field)` door; for unique combinations, `groupBy`; for a deduplicated count, the `count_distinct` aggregation. |
| **expand** | `Record<string, { object: string; fields?: string[]; where?: any; search?: string \| object; … }>` | optional | Recursive relation loading map. Keys are lookup/master_detail field names; values are nested QueryAST objects that control select (`fields`) and filter (`where`, AND-merged with the batch $in), plus further expansion on the related object. The engine resolves expand via batch $in queries (driver-agnostic) with a default max depth of 3; per-parent `limit`/`offset`/`orderBy` are NOT applied on this path. |
| **$filter** | `[string, string, any] \| [string, string] \| [string, object, ...object[]] \| object[] \| Record<string, any> \| any \| null` | optional | Transport spelling of `where` (OData `$filter`) |
| **filters** | `[string, string, any] \| [string, string] \| [string, object, ...object[]] \| object[] \| Record<string, any> \| any \| null` | optional | Transport spelling of `where` (plural of `filter`) |
| **$top** | `integer \| string \| null` | optional | Transport spelling of `limit` (OData `$top`) — a non-negative integer, or the digits a querystring carries it as |
| **$skip** | `integer \| string \| null` | optional | Transport spelling of `offset` (OData `$skip`) — a non-negative integer, or the digits a querystring carries it as |
| **$orderby** | `Record<string, Enum<'asc' \| 'desc'>> \| Record<string, 1 \| -1> \| { field: string; order?: Enum<'asc' \| 'desc'> }[] \| null` | optional | Transport spelling of `orderBy` (OData `$orderby`) |
| **$select** | `string \| string[] \| null` | optional | Transport spelling of `fields` (OData `$select`) — at least one field name; a value naming no field (blank, only commas and spaces, an empty list, or a list with a blank name) is refused |
| **$expand** | `string \| string[] \| Record<string, { object: string; fields?: string[]; where?: any; search?: string \| object; … }> \| null` | optional | Transport spelling of `expand` (OData `$expand`) |
| **$search** | `string \| { query: string; fields?: string[]; fuzzy?: boolean; operator?: Enum<'and' \| 'or'>; … } \| null` | optional | Transport spelling of `search` (OData `$search`) |
| **$searchFields** | `string \| string[] \| null` | optional | Transport spelling of `searchFields` (OData `$searchFields`) — at least one field name; a value naming no field (blank, only commas and spaces, or an empty list) is refused |
| **$count** | `boolean \| Enum<'true' \| 'false'> \| null` | optional | Transport spelling of the response total-count flag (OData `$count`) |
| **count** | `boolean \| Enum<'true' \| 'false'> \| null` | optional | Response total-count flag — only an explicit `false` skips the COUNT query |
| **filter** | `[string, string, any] \| [string, string] \| [string, object, ...object[]] \| object[] \| Record<string, any> \| any \| null` | optional | Transport spelling of `where` |
| **select** | `string \| string[] \| null` | optional | Transport spelling of `fields` — at least one field name; a value naming no field (blank, only commas and spaces, an empty list, or a list with a blank name) is refused |
| **sort** | `Record<string, Enum<'asc' \| 'desc'>> \| Record<string, 1 \| -1> \| { field: string; order?: Enum<'asc' \| 'desc'> }[] \| null` | optional | Transport spelling of `orderBy` |
| **skip** | `integer \| string \| null` | optional | Transport spelling of `offset` — a non-negative integer, or the digits a querystring carries it as |
| **populate** | `string \| string[] \| null` | optional | Transport spelling of `expand` |


---

## FindDataResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The object name for the returned records. |
| **records** | `Record<string, any>[]` | ✅ | The list of matching records. |
| **total** | `number` | optional | Total number of records matching the filter (if requested). |
| **nextCursor** | `string` | optional | Cursor for the next page of results (cursor-based pagination). |
| **hasMore** | `boolean` | optional | True if there are more records available (pagination). |


---

## FindReferencesToMetaResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **references** | `{ type: string; name: string; label?: string; path: string; … }[]` | ✅ | Every found reference to the addressed item. |

### Nested Shape: `FindReferencesToMetaResponse.references[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the REFERRING item. |
| **name** | `string` | ✅ | Name of the referring item. |
| **label** | `string` | optional | Display label of the referring item, when it has one. |
| **path** | `string` | ✅ | Where inside the referring item the reference sits (dot path). |
| **kind** | `string` | ✅ | What kind of reference this is (e.g. which key carries it). |


---

## FlowRegistration

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **state** | `'registered'` | ✅ | The engine holds a registration under the flow's name. |
| **atRestFindings** | `{ ruleId: Enum<'flow-sequential-branch-durable-pause-refused' \| …>; path: string; message: string }[]` | optional | Present only when the engine armed a body already published or stored past a rule a save or publish refuses (`AT_REST_TOLERATED_RULES`): one entry per hit. The flow runs; its next save is refused until it is rewritten. Absent on a registration with no such hit, never an empty array. |

### Nested Shape: `FlowRegistration[state='registered'].atRestFindings[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **ruleId** | `Enum<'flow-sequential-branch-durable-pause-refused' \| …>` | ✅ | The rule's id: the id of its D3 semantic migration entry, one of the flow rules of `AT_REST_TOLERATED_RULES` (`flow-sequential-branch-durable-pause-refused`, `flow-concurrent-branch-durable-pause-refused`, `approval-approver-organization-retired`). |
| **path** | `string` | ✅ | Where in the flow the rule hit, dotted (`edges.1`). |
| **message** | `string` | ✅ | The engine's warning, verbatim: the rule's own sentence naming the place in the flow, what the armed flow does at run time, and that its next save is refused. Render it as sent; do not parse it. |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **state** | `'refused'` | ✅ | The engine refused to register the stored flow and holds nothing under its name: it never runs. |
| **reason** | `{ code?: string; message: string }` | ✅ | What the engine threw, verbatim. |

### Nested Shape: `FlowRegistration[state='refused'].reason`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `string` | optional | The machine code the engine's refusal carried, verbatim. Absent when the thrown error carried none. |
| **message** | `string` | ✅ | The engine's refusal message, verbatim. Render it as sent; do not parse it. |

---

#### Option 3

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **state** | `'unregistered'` | ✅ | The engine holds nothing under the flow's name and recorded no refusal for it. |

---


---

## FlowRegistrationAtRestFinding

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **ruleId** | `Enum<'flow-sequential-branch-durable-pause-refused' \| 'flow-concurrent-branch-durable-pause-refused' \| 'approval-approver-organization-retired'>` | ✅ | The rule's id: the id of its D3 semantic migration entry, one of the flow rules of `AT_REST_TOLERATED_RULES` (`flow-sequential-branch-durable-pause-refused`, `flow-concurrent-branch-durable-pause-refused`, `approval-approver-organization-retired`). |
| **path** | `string` | ✅ | Where in the flow the rule hit, dotted (`edges.1`). |
| **message** | `string` | ✅ | The engine's warning, verbatim: the rule's own sentence naming the place in the flow, what the armed flow does at run time, and that its next save is refused. Render it as sent; do not parse it. |


---

## FlowRegistrationRefusal

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `string` | optional | The machine code the engine's refusal carried, verbatim. Absent when the thrown error carried none. |
| **message** | `string` | ✅ | The engine's refusal message, verbatim. Render it as sent; do not parse it. |


---

## GetDataRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The object name. |
| **id** | `string` | ✅ | The unique record identifier (primary key). |
| **select** | `string[]` | optional | Fields to include in the response (allowlisted query param) — at least one field name; an empty list, or a list with a blank name, is refused. |
| **expand** | `string[]` | optional | Lookup/master_detail field names to expand. The engine resolves these via batch $in queries, replacing foreign key IDs with full objects. |


---

## GetDataResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The object name. |
| **id** | `string` | ✅ | The record ID. |
| **record** | `Record<string, any>` | ✅ | The complete record data. |


---

## GetDiscoveryRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |


---

## GetDiscoveryResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | optional |  |
| **version** | `string` | ✅ |  |
| **environment** | `Enum<'production' \| 'sandbox' \| 'development'>` | optional | Deployment posture a discovery response advertises. Deliberately three coarse buckets — a client reads this to answer "am I talking to production?", not to identify a specific environment (that is `sys_environment` / EnvironmentTypeSchema, a richer 7-member taxonomy). |
| **routes** | `{ data: string; metadata: string; discovery?: string; ui?: string; … }` | optional |  |
| **locale** | `{ default: string; supported: string[]; timezone: string }` | optional |  |
| **services** | `Record<string, { enabled: boolean; status: Enum<'available' \| 'registered' \| 'unavailable' \| 'degraded' \| 'stub'>; handlerReady?: boolean; route?: string; … }>` | optional | Per-service availability map keyed by CoreServiceName |
| **capabilities** | `{ comments: object; automation: object; cron: object; search: object; … }` | optional | Hierarchical capability descriptors — the full WellKnownCapabilities vocabulary, every key present |
| **schemaDiscovery** | `{ openapi?: string; jsonSchema?: string }` | optional | Schema discovery endpoints for API toolchain integration |
| **scoping** | `{ enabled: boolean; resolution: Enum<'required' \| 'optional' \| 'auto'>; scoped: boolean; environmentId?: string }` | optional | Environment-scoping posture, added by the REST discovery endpoint |
| **authFamilies** | `{ admin: boolean }` | optional | Which optional better-auth route families are mounted under routes.auth — the same source as GET `{routes.auth}`/config features; absent when no auth service answers |
| **metadata** | `Record<string, any>` | optional | Custom metadata key-value pairs for extensibility |
| **apiName** | `string` | optional | API name (deprecated — use `name`; removed in protocol 18) |

### Nested Shape: `GetDiscoveryResponse.routes`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **data** | `string` | ✅ | e.g. /api/v1/data |
| **metadata** | `string` | ✅ | e.g. /api/v1/meta |
| **discovery** | `string` | optional | e.g. /api/v1/discovery |
| **ui** | `string` | optional | e.g. /api/v1/ui |
| **auth** | `string` | optional | e.g. /api/v1/auth |
| **automation** | `string` | optional | e.g. /api/v1/automation |
| **storage** | `string` | optional | e.g. /api/v1/storage |
| **analytics** | `string` | optional | e.g. /api/v1/analytics |
| **packages** | `string` | optional | e.g. /api/v1/packages |
| **datasources** | `string` | optional | e.g. /api/v1/datasources — base for the datasources/:name/external/* federation-admin family; absent when no host mounts it |
| **email** | `string` | optional | e.g. /api/v1/email — base for the email/send endpoint; absent when no host mounts it |
| **approvals** | `string` | optional | e.g. /api/v1/approvals |
| **realtime** | `string` | optional | e.g. /api/v1/realtime — present only when a realtime transport is actually mounted |
| **notifications** | `string` | optional | e.g. /api/v1/notifications |
| **ai** | `string` | optional | e.g. /api/v1/ai |
| **i18n** | `string` | optional | e.g. /api/v1/i18n |
| **mcp** | `string` | optional | e.g. /api/v1/mcp — always the unscoped base; absent when MCP is disabled or unserveable |

### Nested Shape: `GetDiscoveryResponse.services[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | Whether the slot is filled by something this host delivers. NOT "a channel exists": subscribing requires handlerReady:true AND a connectable route (isSubscribableChannel). |
| **status** | `Enum<'available' \| 'registered' \| 'unavailable' \| 'degraded' \| 'stub'>` | ✅ | available = fully operational, registered = route declared but handler unverified, unavailable = not installed, degraded = partial, stub = placeholder that returns 501 |
| **handlerReady** | `boolean` | optional | Whether the HTTP handler is confirmed to be mounted. Omitted = readiness unknown/unverified; true = handler mounted; false = handler missing or stub (likely 501). |
| **route** | `string` | optional | e.g. /api/v1/analytics |
| **provider** | `string` | optional | e.g. "objectql", "plugin-redis", "driver-memory" |
| **version** | `string` | optional | Semantic version of the service implementation (e.g. "3.0.6") |
| **message** | `string` | optional | e.g. "Install plugin-workflow to enable" |
| **rateLimit** | `{ requestsPerMinute?: integer; requestsPerHour?: integer; burstLimit?: integer; retryAfterMs?: integer }` | optional | Rate limit and quota info for this service |

### Nested Shape: `GetDiscoveryResponse.capabilities`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **comments** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend supports record comments / chatter (the `sys_comment` object served via the data API) |
| **automation** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend supports Automation CRUD (flows, triggers) |
| **cron** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend supports cron scheduling |
| **search** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend supports full-text search |
| **export** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend supports async export |
| **chunkedUpload** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend supports chunked (multipart) uploads |
| **transactionalBatch** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend exposes the atomic cross-object batch endpoint (POST `{basePath}`/batch, /ADR-0034): all ops commit or roll back together in one transaction. Lets clients skip non-atomic client-side simulation instead of runtime-probing 404/405/501. True ⟺ the /batch route is mounted AND the runtime can honour a transaction. |
| **idempotentBatch** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether an atomic batch sent twice under one Idempotency-Key header is stored once, and the repeat answered with the ids of the first. A client may repeat a save by itself only when this is true: elsewhere the header is not read. |
| **websockets** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend mounts a realtime push surface (WebSocket/SSE) clients can subscribe to. Derived from isSubscribableChannel(services.realtime): handlerReady true AND a connectable route. |
| **files** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether a file-storage surface (upload/download/attachments) is served |
| **analytics** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend serves the analytics / BI query surface |
| **ai** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend serves the AI surface (NLQ, chat, agents, suggest) |
| **notifications** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend serves the notification surface (inbox, delivery) |
| **i18n** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend serves the i18n surface (translations, locale negotiation) |
| **hierarchyScopes** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the hierarchy record-scope depths (unit, unit_and_below, own_and_reports) are enforced: true exactly when a hierarchy scope resolver is mounted. Without one such a grant is enforced as own (owner-only), and the publish gate and the permission-set adjustment door refuse it. |

### Nested Shape: `GetDiscoveryResponse.schemaDiscovery`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **openapi** | `string` | optional | URL to OpenAPI (Swagger) specification (e.g., "/api/v1/openapi.json") |
| **jsonSchema** | `string` | optional | URL to JSON Schema definitions |

### Nested Shape: `GetDiscoveryResponse.scoping`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | Whether environment-scoped routes are mounted at all |
| **resolution** | `Enum<'required' \| 'optional' \| 'auto'>` | ✅ | How the environment id is resolved when scoping is enabled (mirrors RestApiConfig.projectResolution) |
| **scoped** | `boolean` | ✅ | Whether THIS response was served from the environment-scoped mount |
| **environmentId** | `string` | optional | The resolved environment id — present only on a scoped mount |

### Nested Shape: `GetDiscoveryResponse.authFamilies`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **admin** | `boolean` | ✅ | Whether the better-auth admin family (`{routes.auth}`/admin/*: list-users, set-role, update-user, impersonate-user, …) is mounted. Same value as features.admin on GET `{routes.auth}`/config, read from the same source; false means those routes answer a plain 404 on this deployment. ban-user and unban-user are not in the family: they are ObjectStack mounts, served whatever this says. |


---

## GetEffectivePermissionsRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |


---

## GetEffectivePermissionsResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **objects** | `Record<string, { allowCreate?: boolean; allowRead?: boolean; allowEdit?: boolean; allowDelete?: boolean; … }>` | ✅ | Effective object permissions keyed by object name |
| **systemPermissions** | `string[]` | ✅ | Effective system-level permissions |

### Nested Shape: `GetEffectivePermissionsResponse.objects[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **allowCreate** | `boolean` | optional (default: `false`) | Create permission |
| **allowRead** | `boolean` | optional (default: `false`) | Read permission |
| **allowEdit** | `boolean` | optional (default: `false`) | Edit permission. Requires read on the same entry (allowRead, viewAllRecords or modifyAllRecords): an object permission that edits a record also reads it. |
| **allowDelete** | `boolean` | optional (default: `false`) | Delete permission. Requires read on the same entry (allowRead, viewAllRecords or modifyAllRecords): an object permission that deletes a record also reads it. |
| **allowDeleteOwn** | `boolean` | optional | Delete, by id, a record the person owns (`owner_id`), with its own controlled_by_parent lines, into the recycle bin. No write depth, share or queue widens it; nothing without an owner column. Requires read on the same entry; implied by allowDelete and modifyAllRecords, and never implies allowDelete. A set bound to everyone may carry it. Refused on the '*' entry and on a guest binding. |
| **allowExport** | `boolean` | optional | User-level export axis over read (opt-in grant). true = export granted (still bounded by read); unset/false = no export. Merged most-permissively like the CRUD bits; NOT implied by viewAllRecords/modifyAllRecords. |
| **allowTransfer** | `boolean` | optional (default: `false`) | [RBAC-gated; ENFORCED via the insert/update owner_id guard] Change record ownership (assign/reassign/disown owner_id) |
| **allowRestore** | `never` | optional | [REMOVED] `objects.<object>.allowRestore` was removed in @objectstack/spec 17 (ADR-0049): the `restore` ObjectQL operation it claimed to gate did not exist then, so granting the bit delivered nothing. Delete the key. The operation now exists with the recycle bin (ADR-0148), and its grants are spelled `allowRestoreOwnDeleted` (restore the entries you deleted) and `manageRecycleBin` (restore any entry). Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |
| **allowPurge** | `never` | optional | [REMOVED] `objects.<object>.allowPurge` was removed in @objectstack/spec 17 (ADR-0049): the `purge` ObjectQL operation it claimed to gate did not exist then, so granting the bit delivered nothing (a compliance/GDPR erase the author believed was permission-locked was not). Delete the key. The operation now exists with the recycle bin (ADR-0148), and its grant is spelled `manageRecycleBin` (purge an entry, empty an object's entries, and the permanent delete). Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |
| **allowRestoreOwnDeleted** | `boolean` | optional | Recycle bin: restore the entries of this object the caller deleted. Bounded by read; implied by manageRecycleBin and modifyAllRecords, not by allowDelete. |
| **manageRecycleBin** | `boolean` | optional | Recycle bin administration on this object: restore any entry, not only your own, and purge (the permanent delete, purging one entry, emptying the object's entries). Bounded by read; implied by modifyAllRecords. |
| **viewAllRecords** | `boolean` | optional (default: `false`) | View All Data (Bypass Sharing): reads every record of the object. Casts no field vote: a field another permission set hides stays hidden; reading every field is viewAllFields. |
| **modifyAllRecords** | `boolean` | optional (default: `false`) | Modify All Data (Bypass Sharing) — bypasses sharing rules and ownership on the objects record sharing enforces on; on an object with NO owner field sharing abstains, so the platform created_by write floor still applies. Includes delete: an omitted allowDelete parses to true, and an explicit allowDelete: false beside it is refused. Casts no field vote: field rows (this set's and others') still hide or lock their fields; reading every field is viewAllFields. |
| **viewAllFields** | `boolean` | optional | View All Fields: a read vote on every field of this object, including fields added later. Casts no edit vote: edits come from the default or from explicit editable: true field rows. A field row of the same set beats it, so an own readable: false row keeps the field hidden for this set. Grants no object access and widens no record. Allowed on the '*' entry. |
| **readScope** | `Enum<'own' \| 'own_and_reports' \| 'unit' \| 'unit_and_below' \| 'company' \| 'org'>` | optional | [ADR-0057 D1] Read depth: own\|own_and_reports\|unit\|unit_and_below\|company\|org |
| **writeScope** | `Enum<'own' \| 'own_and_reports' \| 'unit' \| 'unit_and_below' \| 'company' \| 'org'>` | optional | [ADR-0057 D1] Write depth: own\|own_and_reports\|unit\|unit_and_below\|company\|org |
| **apiOperations** | `Enum<'get' \| 'list' \| 'create' \| 'update' \| 'delete' \| 'upsert' \| 'bulk' \| …>[]` | optional | Server-resolved effective API operations for this object. Present only when the object tightens exposure via apiMethods; absent = default-allow. The frontend renders this effective set, never the raw whitelist. Vocabulary is the EFFECTIVE ApiOperation set (six primitives + eight derived verbs), not the authored six-value ApiMethod enum. |


---

