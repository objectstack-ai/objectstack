# Websocket schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

WebSocket Event Protocol

Defines the schema for WebSocket-based real-time communication in ObjectStack.
Supports event subscriptions, filtering, presence tracking, and collaborative editing.

Industry alignment: Firebase Realtime Database, Socket.IO, Pusher

⚠️ NOT YET SERVED — this protocol is declared but no WebSocket server is
mounted anywhere in the runtime (#2462, #3197): `IRealtimeService.handleUpgrade`
is deliberately unimplemented and discovery advertises `websockets: false`.
These schemas define the future wire contract; nothing consumes them at
runtime today.

> **Source:** `packages/spec/src/api/websocket.zod.ts`

## TypeScript Usage

```typescript
import { AckMessageSchema, CursorMessageSchema, CursorPositionSchema, DocumentStateSchema, EditMessageSchema, EditOperationSchema, EditOperationType, ErrorMessageSchema, EventMessageSchema, EventPatternSchema, EventSubscriptionSchema, PingMessageSchema, PongMessageSchema, PresenceMessageSchema, PresenceStateSchema, PresenceUpdateSchema, SimpleCursorPositionSchema, SimplePresenceStateSchema, SubscribeMessageSchema, UnsubscribeMessageSchema, UnsubscribeRequestSchema, WebSocketConfigSchema, WebSocketEventSchema, WebSocketMessageSchema, WebSocketMessageType, WebSocketPresenceStatus, WebSocketServerConfigSchema } from '@objectstack/spec/api';
import type { AckMessage, CursorMessage, CursorPosition, DocumentState, EditMessage, EditOperation, EditOperationType, ErrorMessage, EventMessage, EventPattern, EventSubscription, PingMessage, PongMessage, PresenceMessage, PresenceState, PresenceUpdate, SimpleCursorPosition, SimplePresenceState, SubscribeMessage, UnsubscribeMessage, UnsubscribeRequest, WebSocketConfig, WebSocketEvent, WebSocketMessage, WebSocketMessageType, WebSocketPresenceStatus, WebSocketServerConfig } from '@objectstack/spec/api';

// Validate data
const result = AckMessageSchema.parse(data);
```

---

## AckMessage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'ack'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **ackMessageId** | `string` | ✅ | ID of the message being acknowledged |
| **success** | `boolean` | ✅ | Whether the operation was successful |
| **error** | `string` | optional | Error message if operation failed |


---

## CursorMessage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'cursor'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **cursor** | `{ userId: string; sessionId: string; documentId: string; position?: object; … }` | ✅ | Cursor position |

### Nested Shape: `CursorMessage.cursor`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **userId** | `string` | ✅ | User identifier |
| **sessionId** | `string` | ✅ | Session identifier |
| **documentId** | `string` | ✅ | Document identifier being edited |
| **position** | `{ line: integer; column: integer }` | optional | Cursor position in document |
| **selection** | `{ start: object; end: object }` | optional | Selection range (if text is selected) |
| **color** | `string` | optional | Cursor color for visual representation |
| **userName** | `string` | optional | Display name of user |
| **lastUpdate** | `string` | ✅ | ISO 8601 datetime of last cursor update |


---

## CursorPosition

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **userId** | `string` | ✅ | User identifier |
| **sessionId** | `string` | ✅ | Session identifier |
| **documentId** | `string` | ✅ | Document identifier being edited |
| **position** | `{ line: integer; column: integer }` | optional | Cursor position in document |
| **selection** | `{ start: object; end: object }` | optional | Selection range (if text is selected) |
| **color** | `string` | optional | Cursor color for visual representation |
| **userName** | `string` | optional | Display name of user |
| **lastUpdate** | `string` | ✅ | ISO 8601 datetime of last cursor update |

### Nested Shape: `CursorPosition.position`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **line** | `integer` | ✅ | Line number (0-indexed) |
| **column** | `integer` | ✅ | Column number (0-indexed) |


---

## DocumentState

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **documentId** | `string` | ✅ | Document identifier |
| **version** | `integer` | ✅ | Current document version |
| **content** | `string` | ✅ | Current document content |
| **lastModified** | `string` | ✅ | ISO 8601 datetime of last modification |
| **activeSessions** | `string[]` | ✅ | Active editing session IDs |
| **checksum** | `string` | optional | Content checksum for integrity verification |


---

## EditMessage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'edit'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **operation** | `{ operationId: string; documentId: string; userId: string; sessionId: string; … }` | ✅ | Edit operation |

### Nested Shape: `EditMessage.operation`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **operationId** | `string` | ✅ | Unique operation identifier |
| **documentId** | `string` | ✅ | Document identifier |
| **userId** | `string` | ✅ | User who performed the edit |
| **sessionId** | `string` | ✅ | Session identifier |
| **type** | `Enum<'insert' \| 'delete' \| 'replace'>` | ✅ | Type of edit operation |
| **position** | `{ line: integer; column: integer }` | ✅ | Starting position of the operation |
| **endPosition** | `{ line: integer; column: integer }` | optional | Ending position (for delete/replace operations) |
| **content** | `string` | optional | Content to insert/replace |
| **version** | `integer` | ✅ | Document version before this operation |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when operation was created |
| **baseOperationId** | `string` | optional | Previous operation ID this builds upon (for OT) |


---

## EditOperation

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **operationId** | `string` | ✅ | Unique operation identifier |
| **documentId** | `string` | ✅ | Document identifier |
| **userId** | `string` | ✅ | User who performed the edit |
| **sessionId** | `string` | ✅ | Session identifier |
| **type** | `Enum<'insert' \| 'delete' \| 'replace'>` | ✅ | Type of edit operation |
| **position** | `{ line: integer; column: integer }` | ✅ | Starting position of the operation |
| **endPosition** | `{ line: integer; column: integer }` | optional | Ending position (for delete/replace operations) |
| **content** | `string` | optional | Content to insert/replace |
| **version** | `integer` | ✅ | Document version before this operation |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when operation was created |
| **baseOperationId** | `string` | optional | Previous operation ID this builds upon (for OT) |

### Nested Shape: `EditOperation.position`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **line** | `integer` | ✅ | Line number (0-indexed) |
| **column** | `integer` | ✅ | Column number (0-indexed) |


---

## EditOperationType

### Allowed Values

* `insert`
* `delete`
* `replace`


---

## ErrorMessage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'error'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **code** | `string` | ✅ | Error code |
| **message** | `string` | ✅ | Error message |
| **details** | `any` | optional | Additional error details |


---

## EventMessage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'event'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **subscriptionId** | `string` | ✅ | Subscription ID this event belongs to |
| **eventName** | `string` | ✅ | Event name (dot notation by convention; the platform-checked event vocabulary is the closed DataEventType / BulkDataEventType enums) |
| **object** | `string` | optional | Object name the event relates to |
| **payload** | `any` | ✅ | Event payload data |
| **userId** | `string` | optional | User who triggered the event |


---

## EventPattern

Event pattern (supports wildcards like "record.*" or "*.created")

**Type:** `string`


---

## EventSubscription

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **subscriptionId** | `string` | ✅ | Unique subscription identifier |
| **events** | `string[]` | ✅ | Event patterns to subscribe to (supports wildcards, e.g., "record.*", "user.created") |
| **objects** | `string[]` | optional | Object names to filter events by (e.g., ["account", "contact"]) |
| **filters** | `any` | optional | Filter conditions for event payloads (not yet enforced — the runtime filters by object name and event type only) |
| **channels** | `string[]` | optional | Channel names for scoped subscriptions |


---

## PingMessage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'ping'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |


---

## PongMessage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'pong'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **pingMessageId** | `string` | optional | ID of ping message being responded to |


---

## PresenceMessage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'presence'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **presence** | `{ userId: string; sessionId: string; status: Enum<'online' \| 'away' \| 'busy' \| 'offline'>; lastSeen: string; … }` | ✅ | Presence state |

### Nested Shape: `PresenceMessage.presence`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **userId** | `string` | ✅ | User identifier |
| **sessionId** | `string` | ✅ | Unique session identifier |
| **status** | `Enum<'online' \| 'away' \| 'busy' \| 'offline'>` | ✅ | Current presence status |
| **lastSeen** | `string` | ✅ | ISO 8601 datetime of last activity |
| **currentLocation** | `string` | optional | Current page/route user is viewing |
| **device** | `Enum<'desktop' \| 'mobile' \| 'tablet' \| 'other'>` | optional | Device type |
| **customStatus** | `string` | optional | Custom user status message |
| **metadata** | `Record<string, any>` | optional | Additional custom presence data |


---

## PresenceState

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **userId** | `string` | ✅ | User identifier |
| **sessionId** | `string` | ✅ | Unique session identifier |
| **status** | `Enum<'online' \| 'away' \| 'busy' \| 'offline'>` | ✅ | Current presence status |
| **lastSeen** | `string` | ✅ | ISO 8601 datetime of last activity |
| **currentLocation** | `string` | optional | Current page/route user is viewing |
| **device** | `Enum<'desktop' \| 'mobile' \| 'tablet' \| 'other'>` | optional | Device type |
| **customStatus** | `string` | optional | Custom user status message |
| **metadata** | `Record<string, any>` | optional | Additional custom presence data |


---

## PresenceUpdate

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **status** | `Enum<'online' \| 'away' \| 'busy' \| 'offline'>` | optional | Updated presence status |
| **currentLocation** | `string` | optional | Updated current location |
| **customStatus** | `string` | optional | Updated custom status message |
| **metadata** | `Record<string, any>` | optional | Updated metadata |


---

## SimpleCursorPosition

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **userId** | `string` | ✅ | User identifier |
| **recordId** | `string` | ✅ | Record identifier being edited |
| **fieldName** | `string` | ✅ | Field name being edited |
| **position** | `number` | ✅ | Cursor position (character offset from start) |
| **selection** | `{ start: number; end: number }` | optional | Text selection range (if text is selected) |

### Nested Shape: `SimpleCursorPosition.selection`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **start** | `number` | ✅ | Selection start position |
| **end** | `number` | ✅ | Selection end position |


---

## SimplePresenceState

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **userId** | `string` | ✅ | User identifier |
| **userName** | `string` | ✅ | User display name |
| **status** | `Enum<'online' \| 'away' \| 'offline'>` | ✅ | User presence status |
| **lastSeenAt** | `integer` | ✅ | Unix timestamp of last activity in milliseconds |
| **lastSeen** | `never` | optional | [REMOVED] `SimplePresenceState.lastSeen` was renamed to `lastSeenAt` in @objectstack/spec 17 — the last-activity INSTANT now carries the shared `EpochMs` schema, which declares the epoch-millisecond unit. Rename the key to `lastSeenAt`; the value is unchanged (`Date.now()`). Note the neighbouring `PresenceState.lastSeen` (api/realtime-shared.zod.ts) is a different key with a different type — an ISO-8601 datetime STRING — and is untouched. |
| **metadata** | `Record<string, any>` | optional | Additional presence metadata (e.g., current page, custom status) |


---

## SubscribeMessage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'subscribe'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **subscription** | `{ subscriptionId: string; events: string[]; objects?: string[]; filters?: any; … }` | ✅ | Subscription configuration |

### Nested Shape: `SubscribeMessage.subscription`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **subscriptionId** | `string` | ✅ | Unique subscription identifier |
| **events** | `string[]` | ✅ | Event patterns to subscribe to (supports wildcards, e.g., "record.*", "user.created") |
| **objects** | `string[]` | optional | Object names to filter events by (e.g., ["account", "contact"]) |
| **filters** | `any` | optional | Filter conditions for event payloads (not yet enforced — the runtime filters by object name and event type only) |
| **channels** | `string[]` | optional | Channel names for scoped subscriptions |


---

## UnsubscribeMessage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'unsubscribe'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **request** | `{ subscriptionId: string }` | ✅ | Unsubscribe request |

### Nested Shape: `UnsubscribeMessage.request`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **subscriptionId** | `string` | ✅ | Subscription ID to unsubscribe from |


---

## UnsubscribeRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **subscriptionId** | `string` | ✅ | Subscription ID to unsubscribe from |


---

## WebSocketConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **url** | `string` | ✅ | WebSocket server URL |
| **protocols** | `string[]` | optional | WebSocket sub-protocols |
| **reconnect** | `boolean` | optional (default: `true`) | Enable automatic reconnection |
| **reconnectIntervalMs** | `integer` | optional (default: `1000`) | Reconnection interval in milliseconds |
| **maxReconnectAttempts** | `integer` | optional (default: `5`) | Maximum reconnection attempts |
| **pingIntervalMs** | `integer` | optional (default: `30000`) | Ping interval in milliseconds |
| **timeoutMs** | `integer` | optional (default: `5000`) | Message timeout in milliseconds |
| **reconnectInterval** | `never` | optional | [REMOVED] `WebSocketConfig.reconnectInterval` was renamed to `reconnectIntervalMs` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Rename the key to `reconnectIntervalMs`; the value (milliseconds) is unchanged. |
| **pingInterval** | `never` | optional | [REMOVED] `WebSocketConfig.pingInterval` was renamed to `pingIntervalMs` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Rename the key to `pingIntervalMs`; the value (milliseconds) is unchanged. |
| **timeout** | `never` | optional | [REMOVED] `WebSocketConfig.timeout` was renamed to `timeoutMs` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Rename the key to `timeoutMs`; the value (milliseconds) is unchanged. |
| **headers** | `Record<string, string>` | optional | Custom headers for WebSocket handshake |


---

## WebSocketEvent

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'subscribe' \| 'unsubscribe' \| 'data-change' \| 'presence-update' \| 'cursor-update' \| 'error'>` | ✅ | Event type |
| **channel** | `string` | ✅ | Channel identifier (e.g., "record.account.123", "user.456") |
| **payload** | `any` | ✅ | Event payload data |
| **occurredAt** | `integer` | ✅ | Unix timestamp in milliseconds when the event occurred |
| **timestamp** | `never` | optional | [REMOVED] `WebSocketEvent.timestamp` was renamed to `occurredAt` in @objectstack/spec 17 — the event INSTANT now carries the shared `EpochMs` schema, which declares the epoch-millisecond unit the bare key name left to the describe prose. Rename the key to `occurredAt`; the value is unchanged (`Date.now()`). |


---

## WebSocketMessage

### Union Options

This schema accepts one of the following structures:

#### Option 1

**Type:** `subscribe`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'subscribe'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **subscription** | `{ subscriptionId: string; events: string[]; objects?: string[]; filters?: any; … }` | ✅ | Subscription configuration |

### Nested Shape: `WebSocketMessage[type='subscribe'].subscription`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **subscriptionId** | `string` | ✅ | Unique subscription identifier |
| **events** | `string[]` | ✅ | Event patterns to subscribe to (supports wildcards, e.g., "record.*", "user.created") |
| **objects** | `string[]` | optional | Object names to filter events by (e.g., ["account", "contact"]) |
| **filters** | `any` | optional | Filter conditions for event payloads (not yet enforced — the runtime filters by object name and event type only) |
| **channels** | `string[]` | optional | Channel names for scoped subscriptions |

---

#### Option 2

**Type:** `unsubscribe`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'unsubscribe'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **request** | `{ subscriptionId: string }` | ✅ | Unsubscribe request |

### Nested Shape: `WebSocketMessage[type='unsubscribe'].request`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **subscriptionId** | `string` | ✅ | Subscription ID to unsubscribe from |

---

#### Option 3

**Type:** `event`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'event'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **subscriptionId** | `string` | ✅ | Subscription ID this event belongs to |
| **eventName** | `string` | ✅ | Event name (dot notation by convention; the platform-checked event vocabulary is the closed DataEventType / BulkDataEventType enums) |
| **object** | `string` | optional | Object name the event relates to |
| **payload** | `any` | ✅ | Event payload data |
| **userId** | `string` | optional | User who triggered the event |

---

#### Option 4

**Type:** `presence`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'presence'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **presence** | `{ userId: string; sessionId: string; status: Enum<'online' \| 'away' \| 'busy' \| 'offline'>; lastSeen: string; … }` | ✅ | Presence state |

### Nested Shape: `WebSocketMessage[type='presence'].presence`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **userId** | `string` | ✅ | User identifier |
| **sessionId** | `string` | ✅ | Unique session identifier |
| **status** | `Enum<'online' \| 'away' \| 'busy' \| 'offline'>` | ✅ | Current presence status |
| **lastSeen** | `string` | ✅ | ISO 8601 datetime of last activity |
| **currentLocation** | `string` | optional | Current page/route user is viewing |
| **device** | `Enum<'desktop' \| 'mobile' \| 'tablet' \| 'other'>` | optional | Device type |
| **customStatus** | `string` | optional | Custom user status message |
| **metadata** | `Record<string, any>` | optional | Additional custom presence data |

---

#### Option 5

**Type:** `cursor`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'cursor'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **cursor** | `{ userId: string; sessionId: string; documentId: string; position?: object; … }` | ✅ | Cursor position |

### Nested Shape: `WebSocketMessage[type='cursor'].cursor`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **userId** | `string` | ✅ | User identifier |
| **sessionId** | `string` | ✅ | Session identifier |
| **documentId** | `string` | ✅ | Document identifier being edited |
| **position** | `{ line: integer; column: integer }` | optional | Cursor position in document |
| **selection** | `{ start: object; end: object }` | optional | Selection range (if text is selected) |
| **color** | `string` | optional | Cursor color for visual representation |
| **userName** | `string` | optional | Display name of user |
| **lastUpdate** | `string` | ✅ | ISO 8601 datetime of last cursor update |

---

#### Option 6

**Type:** `edit`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'edit'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **operation** | `{ operationId: string; documentId: string; userId: string; sessionId: string; … }` | ✅ | Edit operation |

### Nested Shape: `WebSocketMessage[type='edit'].operation`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **operationId** | `string` | ✅ | Unique operation identifier |
| **documentId** | `string` | ✅ | Document identifier |
| **userId** | `string` | ✅ | User who performed the edit |
| **sessionId** | `string` | ✅ | Session identifier |
| **type** | `Enum<'insert' \| 'delete' \| 'replace'>` | ✅ | Type of edit operation |
| **position** | `{ line: integer; column: integer }` | ✅ | Starting position of the operation |
| **endPosition** | `{ line: integer; column: integer }` | optional | Ending position (for delete/replace operations) |
| **content** | `string` | optional | Content to insert/replace |
| **version** | `integer` | ✅ | Document version before this operation |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when operation was created |
| **baseOperationId** | `string` | optional | Previous operation ID this builds upon (for OT) |

---

#### Option 7

**Type:** `ack`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'ack'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **ackMessageId** | `string` | ✅ | ID of the message being acknowledged |
| **success** | `boolean` | ✅ | Whether the operation was successful |
| **error** | `string` | optional | Error message if operation failed |

---

#### Option 8

**Type:** `error`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'error'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **code** | `string` | ✅ | Error code |
| **message** | `string` | ✅ | Error message |
| **details** | `any` | optional | Additional error details |

---

#### Option 9

**Type:** `ping`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'ping'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |

---

#### Option 10

**Type:** `pong`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **messageId** | `string` | ✅ | Unique message identifier |
| **type** | `'pong'` | ✅ |  |
| **timestamp** | `string` | ✅ | ISO 8601 datetime when message was sent |
| **pingMessageId** | `string` | optional | ID of ping message being responded to |

---


---

## WebSocketMessageType

### Allowed Values

* `subscribe`
* `unsubscribe`
* `event`
* `ping`
* `pong`
* `ack`
* `error`
* `presence`
* `cursor`
* `edit`


---

## WebSocketPresenceStatus

### Allowed Values

* `online`
* `away`
* `busy`
* `offline`


---

## WebSocketServerConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `false`) | Enable WebSocket server |
| **path** | `string` | optional (default: `"/ws"`) | WebSocket endpoint path |
| **heartbeatIntervalMs** | `number` | optional (default: `30000`) | Heartbeat interval in milliseconds |
| **reconnectAttempts** | `number` | optional (default: `5`) | Maximum reconnection attempts for clients |
| **presence** | `boolean` | optional (default: `false`) | Enable presence tracking |
| **cursorSharing** | `boolean` | optional (default: `false`) | Enable collaborative cursor sharing |
| **heartbeatInterval** | `never` | optional | [REMOVED] `WebSocketServerConfig.heartbeatInterval` was renamed to `heartbeatIntervalMs` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Rename the key to `heartbeatIntervalMs`; the value (milliseconds) is unchanged. |


---

