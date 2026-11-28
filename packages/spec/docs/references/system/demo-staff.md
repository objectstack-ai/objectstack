# Demo Staff schema — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

> **Source:** `packages/spec/src/system/demo-staff.zod.ts`

## TypeScript Usage

```typescript
import { DemoStaffSchema } from '@objectstack/spec/system';
import type { DemoStaff } from '@objectstack/spec/system';

// Validate data
const result = DemoStaffSchema.parse(data);
```

---

## DemoStaff

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Display name of the demo account — the value a seed dataset names it by in a sys_user reference such as owner_id |
| **email** | `string` | ✅ | Sign-in address of the demo account |
| **position** | `string` | optional | A position this application declares in `positions`, assigned to the demo account |
| **permissionSets** | `string[]` | optional | Permission sets this application declares in `permissions`, granted to the demo account |
| **manager** | `string` | optional | Line manager of the demo account: the email of another demoStaff entry, written as its manager_id by the development boot |


---

