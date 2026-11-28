# Notification — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

> **Source:** `packages/spec/src/system/notification.zod.ts`

## TypeScript Usage

```typescript
import { NotificationChannelSchema } from '@objectstack/spec/system';
import type { NotificationChannel } from '@objectstack/spec/system';

// Validate data
const result = NotificationChannelSchema.parse(data);
```

---

## NotificationChannel

Notification delivery channel 

### Allowed Values

* `email`
* `sms`
* `push`
* `in-app`
* `slack`
* `teams`
* `webhook`


---

