# Activation Api schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

> **Source:** `packages/spec/src/api/activation-api.zod.ts`

## TypeScript Usage

```typescript
import { ActivationRequestSchema } from '@objectstack/spec/api';
import type { ActivationRequest } from '@objectstack/spec/api';

// Validate data
const result = ActivationRequestSchema.parse(data);
```

---

## ActivationRequest

Body of the packaged-metadata activation switch (`POST /api/v1/actions/_activation/:object/:action`, `POST /api/v1/security/_activation/:type/:name`): exactly `{ enabled: boolean }`.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | Whether the item is switched on (`true`) or off (`false`) for this deployment. Required: a body without it is refused 400 `VALIDATION_FAILED` on `enabled` (`required`) and nothing is switched. |


---

