# Restriction Profile — System Protocol

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

> **Source:** `packages/spec/src/system/restriction-profile.zod.ts`

## TypeScript Usage

```typescript
import { RestrictionProfileSchema, RestrictionProfileNodeType } from '@objectstack/spec/system';
import type { RestrictionProfile, RestrictionProfileNodeType } from '@objectstack/spec/system';

// Validate data
const result = RestrictionProfileSchema.parse(data);
```

---

## RestrictionProfile

What a target environment does not let metadata do, published by that environment; an absent profile means no restriction

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **allowCode** | `boolean` | ✅ | Whether metadata that carries in-process code is allowed (handler-form hooks and jobs, named handler functions, code plugins, the script flow node); sandboxed JS bodies are governed by allowSandboxedJs |
| **allowSandboxedJs** | `boolean` | ✅ | Whether a sandboxed JavaScript body (language 'js') is allowed on hooks, actions, jobs and upgrade scripts; expression bodies are governed by neither this key nor allowCode |
| **allowScheduledAutomation** | `boolean` | ✅ | Whether scheduled automation is allowed (flows of type 'schedule' and scheduled background jobs) |
| **allowedFlowNodeTypes** | `Enum<'start' \| 'end' \| 'decision' \| 'assignment' \| 'loop' \| 'create_record' \| 'update_record' \| 'delete_record' \| 'get_record' \| 'http' \| 'notify' \| 'save_notice' \| 'script' \| 'screen' \| 'wait' \| 'subflow' \| 'map' \| 'connector_action' \| 'parallel_gateway' \| 'join_gateway' \| 'boundary_event' \| 'approval' \| 'approval_revise' \| 'approval_reassign'>[]` | ✅ | Flow node types a flow may use (FlowNodeAction ids plus the spec-declared plugin node types approval, approval_revise and approval_reassign); a type of that vocabulary not listed is forbidden. The open profile a self-hosted runtime serves lists the whole vocabulary and does not state which plugins the runtime runs |
| **versions** | `{ spec: string; skills: string }` | ✅ | The @objectstack/spec and @objectstack/skills versions the environment runs |

### Nested Shape: `RestrictionProfile.versions`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **spec** | `string` | ✅ | The @objectstack/spec version the environment runs (SemVer 2.0.0, e.g. 18.4.0) |
| **skills** | `string` | ✅ | The @objectstack/skills version the environment runs (SemVer 2.0.0, e.g. 18.4.0) |


---

## RestrictionProfileNodeType

Flow node types a restriction profile can list: every FlowNodeAction id plus the spec-declared plugin node types approval, approval_revise and approval_reassign

### Allowed Values

* `start`
* `end`
* `decision`
* `assignment`
* `loop`
* `create_record`
* `update_record`
* `delete_record`
* `get_record`
* `http`
* `notify`
* `save_notice`
* `script`
* `screen`
* `wait`
* `subflow`
* `map`
* `connector_action`
* `parallel_gateway`
* `join_gateway`
* `boundary_event`
* `approval`
* `approval_revise`
* `approval_reassign`


---

