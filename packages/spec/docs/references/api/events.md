# Events schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

> **Source:** `packages/spec/src/api/events.zod.ts`

## TypeScript Usage

```typescript
import { BulkDataEventSchema, BulkDataEventType, DataEventSchema, DataEventType, MetadataEventSchema, MetadataEventType } from '@objectstack/spec/api';
import type { BulkDataEvent, BulkDataEventType, DataEvent, DataEventType, MetadataEvent, MetadataEventType } from '@objectstack/spec/api';

// Validate data
const result = BulkDataEventSchema.parse(data);
```

---

## BulkDataEvent

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Unique event identifier |
| **type** | `Enum<'data.records.updated' \| 'data.records.deleted'>` | ✅ | Event type |
| **object** | `string` | ✅ | Object name |
| **organizationId** | `string` | optional | Organization every record the predicate write affected belongs to — one organization for the whole batch, never per-row. Present = exactly that organization, asserted by the producer from the composed tenant wall, or on a single-posture deployment from its only organization, never fabricated and never the caller's active organization standing in for the rows'; the empty string is refused. Absent = the producer did not assert one organization for the batch (a single-posture deployment with several organizations; an object not scoped to an organization; under a wall, a system, environment-wide or cross-membership predicate write; any write whose affected rows are not known to belong to one organization) — deliberately NOT the DataEvent reading "belongs to no organization". A tenant-scoped consumer must treat an absent key as not attributable to its organization and must not deliver the event inside an organization wall; a deployment-wide consumer may use it. |
| **matched** | `integer` | ✅ | Number of records affected |
| **userId** | `string` | optional | User who triggered the event |
| **timestamp** | `string` | ✅ | Event timestamp |


---

## BulkDataEventType

### Allowed Values

* `data.records.updated`
* `data.records.deleted`


---

## DataEvent

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Unique event identifier |
| **type** | `Enum<'data.record.created' \| 'data.record.updated' \| 'data.record.deleted' \| 'data.record.restored'>` | ✅ | Event type |
| **object** | `string` | ✅ | Object name |
| **recordId** | `string` | ✅ | Record ID |
| **organizationId** | `string` | optional | Organization the record belongs to (its organization_id), so a tenant-scoped consumer can discriminate the event's tenant without reading the record body. Absent when the record belongs to no organization: a row of an object outside the wall (environment-wide, or no organization column), and every row of a composition that registers no organization object. A single-posture deployment stamps every tenant row with its Default Organization, so its events carry it — read absence as "not behind any organization wall", never as "unknown". Present = exactly that organization; never fabricated, and the empty string is refused. |
| **owningCompanyId** | `string` | optional | Company the record belongs to (its owning_company_id, a business unit of kind company), on create, update and delete. Absent when the record belongs to no company. A fact for routing, not a permission. |
| **changes** | `Record<string, any>` | optional | Changed fields |
| **before** | `Record<string, any>` | optional | Before state |
| **after** | `Record<string, any>` | optional | After state |
| **userId** | `string` | optional | User who triggered the event |
| **timestamp** | `string` | ✅ | Event timestamp |


---

## DataEventType

### Allowed Values

* `data.record.created`
* `data.record.updated`
* `data.record.deleted`
* `data.record.restored`


---

## MetadataEvent

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Unique event identifier |
| **type** | `Enum<'metadata.object.created' \| 'metadata.object.updated' \| 'metadata.object.deleted' \| 'metadata.field.created' \| 'metadata.field.updated' \| … +34 more>` | ✅ | Event type |
| **metadataType** | `string` | ✅ | Metadata type (object, view, agent, etc.) |
| **name** | `string` | ✅ | Metadata item name |
| **packageId** | `string` | optional | Package ID |
| **definition** | `any` | optional | Full definition (create/update only) |
| **userId** | `string` | optional | User who triggered the event |
| **timestamp** | `string` | ✅ | Event timestamp |

### Allowed Values: `MetadataEvent.type`

* `metadata.object.created`
* `metadata.object.updated`
* `metadata.object.deleted`
* `metadata.field.created`
* `metadata.field.updated`
* `metadata.field.deleted`
* `metadata.view.created`
* `metadata.view.updated`
* `metadata.view.deleted`
* `metadata.app.created`
* `metadata.app.updated`
* `metadata.app.deleted`
* `metadata.agent.created`
* `metadata.agent.updated`
* `metadata.agent.deleted`
* `metadata.tool.created`
* `metadata.tool.updated`
* `metadata.tool.deleted`
* `metadata.flow.created`
* `metadata.flow.updated`
* `metadata.flow.deleted`
* `metadata.action.created`
* `metadata.action.updated`
* `metadata.action.deleted`
* `metadata.workflow.created`
* `metadata.workflow.updated`
* `metadata.workflow.deleted`
* `metadata.dashboard.created`
* `metadata.dashboard.updated`
* `metadata.dashboard.deleted`
* `metadata.report.created`
* `metadata.report.updated`
* `metadata.report.deleted`
* `metadata.role.created`
* `metadata.role.updated`
* `metadata.role.deleted`
* `metadata.permission.created`
* `metadata.permission.updated`
* `metadata.permission.deleted`


---

## MetadataEventType

### Allowed Values

* `metadata.object.created`
* `metadata.object.updated`
* `metadata.object.deleted`
* `metadata.field.created`
* `metadata.field.updated`
* `metadata.field.deleted`
* `metadata.view.created`
* `metadata.view.updated`
* `metadata.view.deleted`
* `metadata.app.created`
* `metadata.app.updated`
* `metadata.app.deleted`
* `metadata.agent.created`
* `metadata.agent.updated`
* `metadata.agent.deleted`
* `metadata.tool.created`
* `metadata.tool.updated`
* `metadata.tool.deleted`
* `metadata.flow.created`
* `metadata.flow.updated`
* `metadata.flow.deleted`
* `metadata.action.created`
* `metadata.action.updated`
* `metadata.action.deleted`
* `metadata.workflow.created`
* `metadata.workflow.updated`
* `metadata.workflow.deleted`
* `metadata.dashboard.created`
* `metadata.dashboard.updated`
* `metadata.dashboard.deleted`
* `metadata.report.created`
* `metadata.report.updated`
* `metadata.report.deleted`
* `metadata.role.created`
* `metadata.role.updated`
* `metadata.role.deleted`
* `metadata.permission.created`
* `metadata.permission.updated`
* `metadata.permission.deleted`


---

