# Record Page schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Record page payload — `POST /api/v1/data/{object}/{id}/page`.

One request that answers everything a record page asks of the server when it
opens: the record (with the lookups it names resolved), the count and first
rows of every related list the page draws (with the lookups of those rows it
names resolved), the caller's field projection of the record, the approval
state that locks it, the data layer's lock on it (closed state or approval),
the record-grained access verdicts its header actions are gated on, and the
record's own streams the page draws — its discussion, its activity feed and
its attachments.

The request NAMES the parts. Which related lists a page draws (their order,
their declared scope, which of them the reader may see) is the page's own
derivation, so the page sends the lists and the server answers each one; the
server never derives a list of its own. What the server owns is the parent
condition: each list is the child records whose `field` points at this
record, compiled to the field's arity, and AND-composed with the list's
declared `filter` — a declared filter can only narrow it.

Every part is the answer of the read it replaces, asked as the same caller:
the record is `GET /data/{object}/{id}`, a related list is
`GET /data/{child}` with that filter, `$count` and the `$expand` it names,
`fieldAccess` is `GET /data/{object}/{id}/field-access`, `explain` is
`POST /security/explain` with the record id, `approvals` is
`GET /approvals/requests` for the record plus
`GET /approvals/records/{object}/{id}/lock`, `dataLock` is
`GET /data/{object}/{id}/lock` (ADR-0162 D9, `RecordLockSchema`), `discussion` is
`GET /data/sys_comment` for the record's thread plus
`GET /data/sys_comment_reaction` for those comments, `activity` is
`GET /data/sys_activity` for the record with its actor expanded, and
`attachments` is `GET /data/sys_attachment` for the record with `$count`
and its uploader expanded.
The three stream parts are each that read exactly as the table on
`RecordPageActivityRequestSchema` spells it: the route composes the record's
scope and the order, and the request names only whether a stream is wanted
and how many rows. Paging further, posting, reacting and uploading keep
their own routes. [#28737] The `timeline` part is the size of the record's
动态 stream — the comments, the activity and the field changes it merges —
counted by those reads as the caller (`RecordPageTimelineRequestSchema`), so
a page draws the stream's count without holding every row of it. The total
counts the sources' rows as that schema's table defines them, one action
that wrote both an activity row and a ledger row counted once, so it is an
upper bound of the entries the 动态 panel draws, not their number. The panel
draws fewer where its `showCompleted` / `types` configuration filters entries
out, and where a ledger row has no displayable diff and so draws no entry.
[#30343] One case falls the other way: a create (delete) whose activity row
and ledger row the panel does not pair, as their actors differ or they were
stamped more than its pairing window apart, draws one entry more than the
total counts.
Object permissions, row-level security, sharing and
field-level security therefore apply exactly as they apply to those reads.
A part whose read refuses carries that refusal in place of an answer — a
related list the caller may not read carries neither a count nor rows — and
the other parts are answered. A record the caller
cannot read refuses the whole request with the record read's own answer, so
no part discloses a record the caller could not open.

> **Source:** `packages/spec/src/api/record-page.zod.ts`

## TypeScript Usage

```typescript
import { RecordPageActivityRequestSchema, RecordPageApprovalsSchema, RecordPageAttachmentsRequestSchema, RecordPageDiscussionSchema, RecordPageDiscussionReactionsSchema, RecordPageExplainAnswerSchema, RecordPageExplainFormSchema, RecordPageExplainOperationSchema, RecordPageExplainVerdictSchema, RecordPagePartErrorSchema, RecordPagePartRefusalSchema, RecordPageReadBasisSchema, RecordPageRelatedAnswerSchema, RecordPageRelatedRefusalSchema, RecordPageRelatedRequestSchema, RecordPageRelatedRowsSchema, RecordPageRequestSchema, RecordPageResponseSchema, RecordPageStreamRefusalSchema, RecordPageStreamRowsSchema, RecordPageTimelineCountSchema, RecordPageTimelineRequestSchema } from '@objectstack/spec/api';
import type { RecordPageActivityRequest, RecordPageApprovals, RecordPageAttachmentsRequest, RecordPageDiscussion, RecordPageDiscussionReactions, RecordPageExplainAnswer, RecordPageExplainForm, RecordPageExplainOperation, RecordPageExplainVerdict, RecordPagePartError, RecordPagePartRefusal, RecordPageReadBasis, RecordPageRelatedAnswer, RecordPageRelatedRefusal, RecordPageRelatedRequest, RecordPageRelatedRows, RecordPageRequest, RecordPageResponse, RecordPageStreamRefusal, RecordPageStreamRows, RecordPageTimelineCount, RecordPageTimelineRequest } from '@objectstack/spec/api';

// Validate data
const result = RecordPageActivityRequestSchema.parse(data);
```

---

## RecordPageActivityRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **top** | `integer` | ✅ | How many of the record's newest activity rows to return with their count. |


---

## RecordPageApprovals

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **requests** | `Record<string, any>[]` | ✅ | The record's approval requests the caller may see, as `GET /approvals/requests` lists them for the record; empty when the deployment runs no approval service. |
| **lock** | `{ locked: boolean; lockSource?: Enum<'record' \| 'master'> } \| null` | ✅ | Whether a locking approval holds the record, and which one; null when the deployment answers no lock. |

### Nested Shape: `RecordPageApprovals.lock`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **locked** | `boolean` | ✅ | Whether a locking approval holds the record. |
| **lockSource** | `Enum<'record' \| 'master'>` | optional | On a locked record only, which approval holds it, as `GET /approvals/records/{object}/{id}/lock` answers it: `record` (its own approval) or `master` (the master of a master-detail line; it wins when both hold). Absent on an unlocked record, and on a locked one whose service names no kind. |


---

## RecordPageAttachmentsRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **top** | `integer` | ✅ | How many of the record's newest attachments to return with their count; 0 returns the count alone. |


---

## RecordPageDiscussion

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **comments** | `Record<string, any>[]` | ✅ | The thread's comments, oldest first, as the caller may read them. |
| **reactions** | `{ records: Record<string, any>[] } \| { error: object }` | ✅ | The reactions of those comments, or the refusal of their read. |

### Nested Shape: `RecordPageDiscussion.reactions[option 1]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **records** | `Record<string, any>[]` | ✅ | The `sys_comment_reaction` rows of the thread's comments, oldest first; empty for a thread with no comment. |

### Nested Shape: `RecordPageDiscussion.reactions[option 2]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |


---

## RecordPageDiscussionReactions

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **records** | `Record<string, any>[]` | ✅ | The `sys_comment_reaction` rows of the thread's comments, oldest first; empty for a thread with no comment. |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |

### Nested Shape: `RecordPageDiscussionReactions[option 2].error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `string` | ✅ | The error code the replaced read answers. |
| **status** | `integer` | ✅ | The HTTP status the replaced read answers. |
| **message** | `string` | ✅ | The message the replaced read answers. |

---


---

## RecordPageExplainAnswer

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **allowed** | `boolean` | ✅ |  |
| **object** | `string` | ✅ |  |
| **operation** | `Enum<'read' \| 'create' \| 'update' \| 'delete' \| 'transfer' \| 'restore' \| 'purge' \| 'export'>` | ✅ |  |
| **principal** | `{ userId: string \| null; positions?: string[]; permissionSets?: string[]; principalKind?: Enum<'human' \| 'agent' \| 'service' \| 'guest' \| 'system'>; … }` | ✅ |  |
| **layers** | `{ layer: Enum<'tenant_isolation' \| 'principal' \| 'required_permissions' \| 'object_crud' \| …>; kernelTier?: Enum<'layer_0_tenant' \| 'layer_1_business'>; verdict: Enum<'grants' \| 'denies' \| 'narrows' \| 'widens' \| 'neutral' \| 'not_applicable'>; detail: string; … }[]` | ✅ |  |
| **readFilter** | `any` | optional | The composed row filter the caller would be served with — the machine artifact behind the prose (null = unrestricted). Two shapes mean zero rows — `{ id: "__deny_all__" }` and the fail-closed RLS denial (`__rls_deny__` plus a colon and a UUID-shaped suffix, which can also ride inside an $and composite) — so a consumer pattern-matching this payload alone must match both; the decision itself is allowed plus the rls layer verdict. |
| **record** | `{ recordId: string; visible: boolean; decidedBy?: Enum<'tenant_isolation' \| 'principal' \| 'required_permissions' \| 'object_crud' \| …> }` | optional | Row-level verdict for the specific record; set only for singular record-grained requests. An id the asker (the caller of explain) cannot read answers as missing, like a filtered, deleted or never-existed id: visible false, decidedBy omitted. Explaining another principal, the asker cannot read an id its own by-id read finds no row for or refuses; a principal explaining itself cannot read an id its own read finds no row for. A principal explaining itself whose own read of the object is refused gets the same explanation for every id, stored or missing: visible false, decidedBy the layer that refused the read, omitted when no read layer names the refusal. The engine export explainAccess(deps, input), handed no asker, keeps its own read question for a refused read. |
| **records** | `{ recordId: string; visible: boolean; decidedBy?: Enum<'tenant_isolation' \| 'principal' \| 'required_permissions' \| 'object_crud' \| …> }[]` | optional | Per-record verdicts for a batch request — records[i] answers recordIds[i]; set only when the request carried recordIds. |
| **reason** | `{ kind: Enum<'owner' \| 'default_everyone' \| 'default_own_company' \| 'scope' \| 'view_all' \| …>; permissionSets?: string[]; oneOf?: true; scope?: Enum<'company' \| 'own_and_reports' \| 'unit' \| 'unit_and_below' \| 'org'>; … }` | optional | Why the record's ownership, default visibility, record scopes and shares, or the record it follows, let the person do it or refuse it. Set for a singular record request whose record the asker reads, in every organization, a person who explains themselves included; never for a batch. record.decidedBy names the layer the answer stopped at, which can be 'rls' beside a reason: the ownership floor of a write stands there, and so does a row-level security rule that admits a record the person owns. Absent where something else decided: a row-level security rule (one that narrows the default visibility included), the wall between organizations, an object right, or a check that failed; where the posts, units or memberships behind a record scope could not be read; where the report cannot name one way; and for a principal that names no user or acts for one. |
| **companies** | `{ record: object \| null; counted: object[]; reason?: object }` | optional | The companies behind the record's answer: the record's company, the companies that count for the person and why, and the reason. Set only for a singular record request that explains another person, in an organization with at least two companies, where the asker reads the record and its company. Never set when a person explains themselves, for a record of another organization than the person's posts apply in, for an agent that acts for a person, or where the posts, units or memberships could not be read. |

### Nested Shape: `RecordPageExplainAnswer[option 1].principal`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **userId** | `string \| null` | ✅ |  |
| **positions** | `string[]` | optional (default: `[]`) |  |
| **permissionSets** | `string[]` | optional (default: `[]`) |  |
| **principalKind** | `Enum<'human' \| 'agent' \| 'service' \| 'guest' \| 'system'>` | optional |  |
| **onBehalfOf** | `{ userId: string }` | optional |  |
| **posture** | `Enum<'PLATFORM_ADMIN' \| 'TENANT_ADMIN' \| 'MEMBER' \| 'EXTERNAL'>` | optional | ADR-0095 D2 posture rung — PLATFORM_ADMIN crosses the tenant wall where object posture permits; TENANT_ADMIN sees all rows in the org; MEMBER gets business RLS; EXTERNAL (an external organization member) reaches explicit grants only — shares, sharing rules, and grant RLS — never the OWD baseline. |

### Nested Shape: `RecordPageExplainAnswer[option 1].layers[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **layer** | `Enum<'tenant_isolation' \| 'principal' \| 'required_permissions' \| 'object_crud' \| …>` | ✅ |  |
| **kernelTier** | `Enum<'layer_0_tenant' \| 'layer_1_business'>` | optional | ADR-0095 kernel layer: layer_0_tenant = the always-first org wall; layer_1_business = business RLS/sharing/ownership. |
| **verdict** | `Enum<'grants' \| 'denies' \| 'narrows' \| 'widens' \| 'neutral' \| 'not_applicable'>` | ✅ |  |
| **detail** | `string` | ✅ |  |
| **contributors** | `{ kind: Enum<'permission_set' \| 'position' \| 'system'>; name: string; via?: string; state?: Enum<'active' \| 'expired' \| 'deactivated' \| 'removed'>; … }[]` | optional (default: `[]`) |  |
| **scope** | `Enum<'own' \| 'own_and_reports' \| 'unit' \| 'unit_and_below' \| 'company' \| 'org'>` | optional | depth layer only: the effective record depth (own, own_and_reports, unit, unit_and_below, company, org) the detail names; present when the depth axis applies, meaningful only when the operation is allowed. |
| **owd** | `{ model: Enum<'private' \| 'company_read' \| 'company_read_write' \| 'public_read' \| …> \| null; effect: Enum<'private' \| 'read' \| 'public'>; adjusted?: true; appDefault?: Enum<'private' \| 'company_read' \| 'company_read_write' \| 'public_read' \| …> }` | optional | owd_baseline layer only: the declared org-wide default (null when no known one is declared) and the baseline effect this principal meets for this operation — private, read or public. |
| **fieldChannels** | `{ field: string; read?: object; edit?: object; adjustment?: object }[]` | optional | fls layer only: per field, the channel that cast the winning read and edit vote — own_row, other_set_row (re-opens a field another held set hides), view_all_fields (read axis only) or default (no held set names the field) — with the voting set names. |
| **record** | `{ outcome: Enum<'admitted' \| 'excluded' \| 'not_evaluated'>; rowFilter?: any; matchesRecord?: boolean; rules?: object[]; … }` | optional | Row-level determination for the specific record under explanation; set only for record-grained requests. |

### Nested Shape: `RecordPageExplainAnswer[option 1].record`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **recordId** | `string` | ✅ | The concrete record id this verdict is about (echoes the request recordId or recordIds[i]). |
| **visible** | `boolean` | ✅ | Whether the operation is permitted on this specific record after all layers. |
| **decidedBy** | `Enum<'tenant_isolation' \| 'principal' \| 'required_permissions' \| 'object_crud' \| …>` | optional | The pipeline layer that decided the record-level outcome (excluded it, or last admitted it); omitted for a missing record. For a principal explaining itself whose own read of the object is refused, the layer that refused that read, for every record id alike; omitted for every id when no read layer names the refusal. |

### Nested Shape: `RecordPageExplainAnswer[option 1].records[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **recordId** | `string` | ✅ | The concrete record id this verdict is about (echoes the request recordId or recordIds[i]). |
| **visible** | `boolean` | ✅ | Whether the operation is permitted on this specific record after all layers. |
| **decidedBy** | `Enum<'tenant_isolation' \| 'principal' \| 'required_permissions' \| 'object_crud' \| …>` | optional | The pipeline layer that decided the record-level outcome (excluded it, or last admitted it); omitted for a missing record. For a principal explaining itself whose own read of the object is refused, the layer that refused that read, for every record id alike; omitted for every id when no read layer names the refusal. |

### Nested Shape: `RecordPageExplainAnswer[option 1].reason`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **kind** | `Enum<'owner' \| 'default_everyone' \| 'default_own_company' \| 'scope' \| 'view_all' \| …>` | ✅ | What the row rules came to, about the record alone: an export or a transfer also takes a right of its own, which the 'object_crud' layer reports. 'owner': the person owns the record. 'default_everyone' and 'default_own_company': the object's default visibility opens it, to everyone or to the people of the record's company. 'scope': the record scope of a permission set. 'view_all': View All, or Modify All for a write. 'share': a share made by hand or for a team. 'sharing_rule': a sharing rule. 'approval': a pending approval step waits on the person. 'queue': the person is a member of the queue the record sits in. 'parent': the record follows another record, and that one decides, whether it lets the person do it or refuses. 'other_company': refused, although the person can read the record it follows: the object keeps such records to their own company (sharing.controlledByParent.withinRecordCompany), the posts that give the person the read of the object do not reach this one's, and the person does not own it. 'read_missing': refused, although one of these ways to write covers the record: the person cannot read it, and a write takes both. 'none': none of these lets the person do it. |
| **permissionSets** | `string[]` | optional | For 'scope' and 'view_all': the permission sets that give it. For 'read_missing': the sets whose record scope covers the record for the write. With 'oneOf', one of them does and the report does not tell which. |
| **oneOf** | `true` | optional | Present where the person holds record scopes at several places (units, or the people who report to them), at least one of which reaches the record, and the report does not tell which: 'permissionSets' then lists every set in question. Absent: every set listed reaches it. |
| **scope** | `Enum<'company' \| 'own_and_reports' \| 'unit' \| 'unit_and_below' \| 'org'>` | optional | For 'scope' and 'read_missing': which record scope. Absent where the sets bring several and the report does not tell which one reached the record. |
| **rule** | `{ name: string; label?: string; withinRecordCompany?: true }` | optional | For 'sharing_rule': the rule. |

### Nested Shape: `RecordPageExplainAnswer[option 1].companies`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **record** | `{ id: string; name: string \| null } \| null` | ✅ | The company the record is marked with (owning_company_id). A mark that names a group is every company of that group. Null: the record names no company. |
| **counted** | `{ through: Enum<'membership' \| 'scope'>; permissionSets?: string[]; position?: string; companies: object[]; … }[]` | ✅ | The ways a company counts for the person: one entry for membership, then one for each post with the record scope 'company'. |
| **reason** | `{ kind: Enum<'owner' \| 'default_everyone' \| 'default_own_company' \| 'scope' \| 'view_all' \| …>; permissionSets?: string[]; oneOf?: true; scope?: Enum<'company' \| 'own_and_reports' \| 'unit' \| 'unit_and_below' \| 'org'>; … }` | optional | Why the record's ownership, default visibility, record scopes and shares, or the record it follows, let the person do it or refuse it. record.decidedBy names the layer the answer stopped at, which can be 'rls' beside a reason: the ownership floor of a write stands there. Absent where something else decided: a row-level security rule of the app, the wall between organizations, an object right, or a check that failed. |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **allowed** | `boolean` | ✅ |  |
| **object** | `string` | ✅ |  |
| **operation** | `Enum<'read' \| 'create' \| 'update' \| 'delete' \| 'transfer' \| 'restore' \| 'purge' \| 'export'>` | ✅ |  |
| **record** | `{ recordId: string; visible: boolean; decidedBy?: Enum<'tenant_isolation' \| 'principal' \| 'required_permissions' \| 'object_crud' \| …> }` | optional | Row-level verdict for the specific record; set only for singular record-grained requests. An id the asker (the caller of explain) cannot read answers as missing, like a filtered, deleted or never-existed id: visible false, decidedBy omitted. Explaining another principal, the asker cannot read an id its own by-id read finds no row for or refuses; a principal explaining itself cannot read an id its own read finds no row for. A principal explaining itself whose own read of the object is refused gets the same explanation for every id, stored or missing: visible false, decidedBy the layer that refused the read, omitted when no read layer names the refusal. The engine export explainAccess(deps, input), handed no asker, keeps its own read question for a refused read. |
| **queueClaim** | `boolean` | optional | On a `transfer` verdict only: whether the transfer is a queue claim — a layer's record attribution carries the `queue_claim` rule with effect `admits` (ADR-0142 D4). Omitted for every other operation. |

### Nested Shape: `RecordPageExplainAnswer[option 2].record`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **recordId** | `string` | ✅ | The concrete record id this verdict is about (echoes the request recordId or recordIds[i]). |
| **visible** | `boolean` | ✅ | Whether the operation is permitted on this specific record after all layers. |
| **decidedBy** | `Enum<'tenant_isolation' \| 'principal' \| 'required_permissions' \| 'object_crud' \| …>` | optional | The pipeline layer that decided the record-level outcome (excluded it, or last admitted it); omitted for a missing record. For a principal explaining itself whose own read of the object is refused, the layer that refused that read, for every record id alike; omitted for every id when no read layer names the refusal. |

---

#### Option 3

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |

### Nested Shape: `RecordPageExplainAnswer[option 3].error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `string` | ✅ | The error code the replaced read answers. |
| **status** | `integer` | ✅ | The HTTP status the replaced read answers. |
| **message** | `string` | ✅ | The message the replaced read answers. |

---


---

## RecordPageExplainForm

### Allowed Values

* `decision`
* `verdict`


---

## RecordPageExplainOperation

### Allowed Values

* `update`
* `delete`
* `transfer`


---

## RecordPageExplainVerdict

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **allowed** | `boolean` | ✅ |  |
| **object** | `string` | ✅ |  |
| **operation** | `Enum<'read' \| 'create' \| 'update' \| 'delete' \| 'transfer' \| 'restore' \| 'purge' \| 'export'>` | ✅ |  |
| **record** | `{ recordId: string; visible: boolean; decidedBy?: Enum<'tenant_isolation' \| 'principal' \| 'required_permissions' \| 'object_crud' \| …> }` | optional | Row-level verdict for the specific record; set only for singular record-grained requests. An id the asker (the caller of explain) cannot read answers as missing, like a filtered, deleted or never-existed id: visible false, decidedBy omitted. Explaining another principal, the asker cannot read an id its own by-id read finds no row for or refuses; a principal explaining itself cannot read an id its own read finds no row for. A principal explaining itself whose own read of the object is refused gets the same explanation for every id, stored or missing: visible false, decidedBy the layer that refused the read, omitted when no read layer names the refusal. The engine export explainAccess(deps, input), handed no asker, keeps its own read question for a refused read. |
| **queueClaim** | `boolean` | optional | On a `transfer` verdict only: whether the transfer is a queue claim — a layer's record attribution carries the `queue_claim` rule with effect `admits` (ADR-0142 D4). Omitted for every other operation. |

### Nested Shape: `RecordPageExplainVerdict.record`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **recordId** | `string` | ✅ | The concrete record id this verdict is about (echoes the request recordId or recordIds[i]). |
| **visible** | `boolean` | ✅ | Whether the operation is permitted on this specific record after all layers. |
| **decidedBy** | `Enum<'tenant_isolation' \| 'principal' \| 'required_permissions' \| 'object_crud' \| …>` | optional | The pipeline layer that decided the record-level outcome (excluded it, or last admitted it); omitted for a missing record. For a principal explaining itself whose own read of the object is refused, the layer that refused that read, for every record id alike; omitted for every id when no read layer names the refusal. |


---

## RecordPagePartError

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |

### Nested Shape: `RecordPagePartError.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `string` | ✅ | The error code the replaced read answers. |
| **status** | `integer` | ✅ | The HTTP status the replaced read answers. |
| **message** | `string` | ✅ | The message the replaced read answers. |


---

## RecordPagePartRefusal

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `string` | ✅ | The error code the replaced read answers. |
| **status** | `integer` | ✅ | The HTTP status the replaced read answers. |
| **message** | `string` | ✅ | The message the replaced read answers. |


---

## RecordPageReadBasis

### Allowed Values

* `own`
* `approval_step`


---

## RecordPageRelatedAnswer

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The child object, as the request named it. |
| **field** | `string` | ✅ | The relationship field, as the request named it. |
| **total** | `integer` | ✅ | How many child records the list holds for this caller. |
| **records** | `Record<string, any>[]` | ✅ | The list's first rows, as the caller may read them. |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The child object, as the request named it. |
| **field** | `string` | ✅ | The relationship field, as the request named it. |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal of the list's read. |

### Nested Shape: `RecordPageRelatedAnswer[option 2].error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `string` | ✅ | The error code the replaced read answers. |
| **status** | `integer` | ✅ | The HTTP status the replaced read answers. |
| **message** | `string` | ✅ | The message the replaced read answers. |

---


---

## RecordPageRelatedRefusal

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The child object, as the request named it. |
| **field** | `string` | ✅ | The relationship field, as the request named it. |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal of the list's read. |

### Nested Shape: `RecordPageRelatedRefusal.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `string` | ✅ | The error code the replaced read answers. |
| **status** | `integer` | ✅ | The HTTP status the replaced read answers. |
| **message** | `string` | ✅ | The message the replaced read answers. |


---

## RecordPageRelatedRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The child object whose records the list shows. |
| **field** | `string` | ✅ | The relationship field on the child object that points at this record (a lookup or master-detail field referencing the page's object). The list is the child records whose field holds this record's id. |
| **filter** | `any` | optional | The list's own declared scope, in the filter syntax `GET /data/{object}` accepts. AND-composed with the parent condition, so it can only narrow the list. A filter that syntax refuses refuses the whole request (a located 400 at `related.N.filter`) before anything is read. |
| **top** | `integer` | ✅ | How many of the list's first rows to return with its count; 0 returns the count alone. |
| **sort** | `{ field: string; order: Enum<'asc' \| 'desc'> }[]` | optional | The order of the list's first rows, as `GET /data/{object}` orders them by `$orderby`. Absent for the default order. |
| **expand** | `string[]` | optional | Lookup fields of the child object to resolve on the list's rows, as `GET /data/{object}?$expand=` resolves them: each named reference is answered with the referenced record the caller may read in place of its id, so the rows carry the display names the list draws. Absent: the rows carry the bare ids. |

### Nested Shape: `RecordPageRelatedRequest.sort[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **field** | `string` | ✅ | A field of the child object. |
| **order** | `Enum<'asc' \| 'desc'>` | ✅ | The direction. |


---

## RecordPageRelatedRows

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The child object, as the request named it. |
| **field** | `string` | ✅ | The relationship field, as the request named it. |
| **total** | `integer` | ✅ | How many child records the list holds for this caller. |
| **records** | `Record<string, any>[]` | ✅ | The list's first rows, as the caller may read them. |


---

## RecordPageRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **expand** | `string[]` | optional | Lookup fields of the record to resolve, as `GET /data/{object}/{id}?expand=` resolves them. |
| **related** | `{ object: string; field: string; filter?: any; top: integer; … }[]` | optional | The related lists the page draws, in the order it draws them. Each is answered with its count and first rows. |
| **explain** | `Enum<'update' \| 'delete' \| 'transfer'>[]` | optional | The operations to answer a record-grained access verdict for, as `POST /security/explain` answers them with this record id. |
| **explainForm** | `Enum<'decision' \| 'verdict'>` | optional | How much of each access decision the `explain` part answers: `decision` (the default) is the whole report `POST /security/explain` answers; `verdict` is its bottom line alone (`RecordPageExplainVerdictSchema`). |
| **fieldAccess** | `boolean` | optional | Return the caller's field projection of the record, as `GET /data/{object}/{id}/field-access` does. |
| **approvals** | `boolean` | optional | Return the record's approval requests and its approval lock. |
| **dataLock** | `boolean` | optional | Return the record's data lock, as `GET /data/{object}/{id}/lock` answers it (`RecordLockSchema`): whether a closed state or an approval locks the record for this caller, and which. |
| **readBasis** | `boolean` | optional | Return what lets the caller read the record (`RecordPageReadBasisSchema`): a right of their own, or only a pending approval step that waits on them. |
| **discussion** | `boolean` | optional | Return the record's discussion: its comment thread and those comments' reactions (`RecordPageDiscussionSchema`). |
| **activity** | `{ top: integer }` | optional | Return the record's newest activity rows and their count (`RecordPageStreamRowsSchema`). |
| **attachments** | `{ top: integer }` | optional | Return the record's newest attachments and their count (`RecordPageStreamRowsSchema`). |
| **timeline** | `{ discussion: boolean; activity: boolean; fieldChanges: boolean }` | optional | Return the size of the record's timeline stream over the sources named (`RecordPageTimelineCountSchema`). |

### Nested Shape: `RecordPageRequest.related[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The child object whose records the list shows. |
| **field** | `string` | ✅ | The relationship field on the child object that points at this record (a lookup or master-detail field referencing the page's object). The list is the child records whose field holds this record's id. |
| **filter** | `any` | optional | The list's own declared scope, in the filter syntax `GET /data/{object}` accepts. AND-composed with the parent condition, so it can only narrow the list. A filter that syntax refuses refuses the whole request (a located 400 at `related.N.filter`) before anything is read. |
| **top** | `integer` | ✅ | How many of the list's first rows to return with its count; 0 returns the count alone. |
| **sort** | `{ field: string; order: Enum<'asc' \| 'desc'> }[]` | optional | The order of the list's first rows, as `GET /data/{object}` orders them by `$orderby`. Absent for the default order. |
| **expand** | `string[]` | optional | Lookup fields of the child object to resolve on the list's rows, as `GET /data/{object}?$expand=` resolves them: each named reference is answered with the referenced record the caller may read in place of its id, so the rows carry the display names the list draws. Absent: the rows carry the bare ids. |

### Nested Shape: `RecordPageRequest.activity`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **top** | `integer` | ✅ | How many of the record's newest activity rows to return with their count. |

### Nested Shape: `RecordPageRequest.attachments`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **top** | `integer` | ✅ | How many of the record's newest attachments to return with their count; 0 returns the count alone. |

### Nested Shape: `RecordPageRequest.timeline`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **discussion** | `boolean` | ✅ | Count the record's comment thread: every comment and reply. |
| **activity** | `boolean` | ✅ | Count the record's activity rows the stream draws an entry for (not `RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES`). |
| **fieldChanges** | `boolean` | ✅ | Count the record's field changes (its `sys_audit_log` writes); with any, its `updated` activity rows step aside, and as many `created` (`deleted`) rows as it has `create` (`delete`) writes. |


---

## RecordPageResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The record's object. |
| **id** | `string` | ✅ | The record id. |
| **record** | `Record<string, any>` | ✅ | The record, as `GET /data/{object}/{id}` answers it. |
| **related** | `({ object: string; field: string; total: integer; records: Record<string, any>[] } \| { object: string; field: string; error: object })[]` | ✅ | One answer per requested related list, in request order. |
| **fieldAccess** | `{ object: string; recordId: string; readable: string[]; editable: string[]; … } \| { error: object }` | optional | The field projection, when the request asked for it. |
| **explain** | `{ update?: object \| object \| object; delete?: object \| object \| object; transfer?: object \| object \| object }` | optional | One access decision per requested operation, keyed by operation, when the request asked for any: the whole decision, or its verdict when the request asked `explainForm: 'verdict'`. |
| **approvals** | `{ requests: Record<string, any>[]; lock: object \| null } \| { error: object }` | optional | The approval part, when the request asked for it. |
| **dataLock** | `{ locked: true; lockSource: Enum<'record' \| 'master'>; lockReason: Enum<'closed_state' \| 'approval'> } \| { locked: false } \| { error: object }` | optional | The data lock part, when the request asked for it: the record's lock exactly as `GET /data/{object}/{id}/lock` answers this caller (`locked`, and on a locked record `lockSource` and `lockReason`), or the refusal of that read. The approval part's own `lock` is a different read and is unchanged. |
| **readBasis** | `Enum<'own' \| 'approval_step'> \| { error: object }` | optional | What lets the caller read the record, when the request asked for it: `own`, or `approval_step` where only a pending approval step that waits on the caller does, so every write on the record is refused; or the refusal of that read. |
| **discussion** | `{ comments: Record<string, any>[]; reactions: object \| object } \| { error: object }` | optional | The discussion part, when the request asked for it: the thread and its reactions, or the refusal of the comment read. |
| **activity** | `{ total: integer; records: Record<string, any>[] } \| { error: object }` | optional | The activity part, when the request asked for it: the newest rows and their count, or the refusal of their read. |
| **attachments** | `{ total: integer; records: Record<string, any>[] } \| { error: object }` | optional | The attachments part, when the request asked for it: the newest rows and their count, or the refusal of their read. |
| **timeline** | `{ total: integer } \| { error: object }` | optional | The timeline part, when the request asked for it: the stream's size, or the refusal of a comment or activity read. |

### Nested Shape: `RecordPageResponse.related[number][option 1]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The child object, as the request named it. |
| **field** | `string` | ✅ | The relationship field, as the request named it. |
| **total** | `integer` | ✅ | How many child records the list holds for this caller. |
| **records** | `Record<string, any>[]` | ✅ | The list's first rows, as the caller may read them. |

### Nested Shape: `RecordPageResponse.related[number][option 2]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The child object, as the request named it. |
| **field** | `string` | ✅ | The relationship field, as the request named it. |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal of the list's read. |

### Nested Shape: `RecordPageResponse.fieldAccess[option 1]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | Object name |
| **recordId** | `string` | ✅ | The record the projection was judged on |
| **readable** | `string[]` | ✅ | Fields the caller may read on this object. Reads are judged row-blind, so this equals the object-wide read projection |
| **editable** | `string[]` | ✅ | Fields the caller may write on this record, as field-level security judges an update of the stored row: a row-conditioned field permission locks a field only on the rows its condition names. A field absent here is refused by the write gate. The object grant, the record's row-level write scope (sharing, row-level security, ownership; see `writable`) and a field's own rules (readonly, computed types) are not part of it |
| **writable** | `boolean` | ✅ | Whether the caller may update this record at all, judged by the write gate on the stored row: the object's edit permission, record sharing and ownership, row-level security, and a parent record's edit access for a record controlled by its parent. False means an update that leaves the record as it is stored is refused: either the caller may not edit this record, or the stored record fails a row-level security check that every save must satisfy, which a save moving the checked value back inside that check can still pass. True does not promise that a save succeeds: a pending approval that locks the record, conditional read-only and validation rules on the values sent, a data source that refuses writes, the platform's own rules for its own records (comments, attachments, mail messages, approval requests) and an object the API serves read-only are judged when the record is saved |

### Nested Shape: `RecordPageResponse.fieldAccess[option 2]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |

### Nested Shape: `RecordPageResponse.approvals[option 1]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **requests** | `Record<string, any>[]` | ✅ | The record's approval requests the caller may see, as `GET /approvals/requests` lists them for the record; empty when the deployment runs no approval service. |
| **lock** | `{ locked: boolean; lockSource?: Enum<'record' \| 'master'> } \| null` | ✅ | Whether a locking approval holds the record, and which one; null when the deployment answers no lock. |

### Nested Shape: `RecordPageResponse.approvals[option 2]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |

### Nested Shape: `RecordPageResponse.dataLock[option 1][locked=true]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **locked** | `true` | ✅ | A caller's write of the record is refused by a lock. |
| **lockSource** | `Enum<'record' \| 'master'>` | ✅ | Whose lock holds the record: `record` (its own state or its own approval) or `master` (the master of a master_detail line). Under `approval`, a record held on its own may still be deleted (the delete cancels the request) and a line of a held master may not. Under `closed_state`, a caller's delete is refused for either source. |
| **lockReason** | `Enum<'closed_state' \| 'approval'>` | ✅ | Which lock holds the record: `closed_state` (a declared closed state, ADR-0162) or `approval` (a pending request under a node that locks, or a passage of an approval on an object that declares closedStates). When both hold, `closed_state` is answered. |

### Nested Shape: `RecordPageResponse.dataLock[option 1][locked=false]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **locked** | `false` | ✅ | No lock refuses a caller's write of the record. |

### Nested Shape: `RecordPageResponse.dataLock[option 2]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |

### Nested Shape: `RecordPageResponse.readBasis`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |

### Nested Shape: `RecordPageResponse.discussion[option 1]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **comments** | `Record<string, any>[]` | ✅ | The thread's comments, oldest first, as the caller may read them. |
| **reactions** | `{ records: Record<string, any>[] } \| { error: object }` | ✅ | The reactions of those comments, or the refusal of their read. |

### Nested Shape: `RecordPageResponse.discussion[option 2]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |

### Nested Shape: `RecordPageResponse.activity[option 1]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **total** | `integer` | ✅ | How many rows the stream holds for this caller. |
| **records** | `Record<string, any>[]` | ✅ | The stream's newest rows, as the caller may read them. |

### Nested Shape: `RecordPageResponse.activity[option 2]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |

### Nested Shape: `RecordPageResponse.attachments[option 1]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **total** | `integer` | ✅ | How many rows the stream holds for this caller. |
| **records** | `Record<string, any>[]` | ✅ | The stream's newest rows, as the caller may read them. |

### Nested Shape: `RecordPageResponse.attachments[option 2]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |

### Nested Shape: `RecordPageResponse.timeline[option 1]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **total** | `integer` | ✅ | The rows of the sources the request named, counted as this caller may read them, one action that wrote both an activity row and a ledger row counted once: an upper bound of the entries the timeline panel draws, not their number. The panel draws fewer where its `showCompleted` / `types` configuration filters entries out, and where a ledger row has no displayable diff; it draws one more for a create or delete whose two rows it does not pair. |

### Nested Shape: `RecordPageResponse.timeline[option 2]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |


---

## RecordPageStreamRefusal

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **error** | `{ code: string; status: integer; message: string }` | ✅ | The refusal the replaced read answers, in place of this part's answer. |

### Nested Shape: `RecordPageStreamRefusal.error`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **code** | `string` | ✅ | The error code the replaced read answers. |
| **status** | `integer` | ✅ | The HTTP status the replaced read answers. |
| **message** | `string` | ✅ | The message the replaced read answers. |


---

## RecordPageStreamRows

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **total** | `integer` | ✅ | How many rows the stream holds for this caller. |
| **records** | `Record<string, any>[]` | ✅ | The stream's newest rows, as the caller may read them. |


---

## RecordPageTimelineCount

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **total** | `integer` | ✅ | The rows of the sources the request named, counted as this caller may read them, one action that wrote both an activity row and a ledger row counted once: an upper bound of the entries the timeline panel draws, not their number. The panel draws fewer where its `showCompleted` / `types` configuration filters entries out, and where a ledger row has no displayable diff; it draws one more for a create or delete whose two rows it does not pair. |


---

## RecordPageTimelineRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **discussion** | `boolean` | ✅ | Count the record's comment thread: every comment and reply. |
| **activity** | `boolean` | ✅ | Count the record's activity rows the stream draws an entry for (not `RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES`). |
| **fieldChanges** | `boolean` | ✅ | Count the record's field changes (its `sys_audit_log` writes); with any, its `updated` activity rows step aside, and as many `created` (`deleted`) rows as it has `create` (`delete`) writes. |


---

