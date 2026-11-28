# Push Delivery schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Push delivery data — what a push carries to the shell.

The shell reads it when the user taps the push: `notificationId` names the
notification (the same id the inbox lists and `markRead` takes), and
`route` is the notification's `actionUrl`, the link the inbox serves for it.

**Where it sits in the vendor payload.** ADR-0012 §8 names it the `data`
member of the push renderer's output; that is the renderer's shape, not the
vendor payload. On FCM (HTTP v1) these members go in `message.data`, a map
of string values. On APNs they sit at the top level of the payload, beside
`aps`, and never under a `data` key.

**Produced by the `push` channel** (`push-channel.ts` in
`@objectstack/service-messaging`), which builds it per delivery and hands it
to the push service's transports (`@objectstack/service-push`). The route
rule below is the contract that channel keeps.

**What `route` is — the inbox's `actionUrl`, derived, never authored.**
There is no `notify` key for it. It is the value the inbox already serves:
an explicit `url` / `actionUrl` in the notification's payload, else
`/OBJECT/ID` built from the notification's source record, else none. So it
is either app-relative (`/opportunity/123`) or already a Console route
(`/apps/crm/opportunity/123`). When that value passes
`PushRouteSchema` the push carries it as `route`; when it does not
(an absolute URL to another site, say) or there is none, the push carries
no `route` and the tap opens the shell's default screen. The delivery is
never failed for it.

**The shell never navigates it verbatim.** On tap it resolves `route`
exactly as the inbox bell and Home do for the same notification: through
`resolveNotificationTarget` (`ui/packages/app-shell/src/utils/appRoute.ts`)
with its host app segment, which hosts an app-relative path under
`/apps/APP/` and passes an `/apps/…` route through. One resolver, so a
push and the inbox row open the same screen.

A shell with no app list of its own (a native shell that has not loaded
the Console's catalog, say) does not guess either. It hands `route` to the
Console to resolve, or hosts it under the segment the Console would answer
(`resolveHostAppSegment` in the same file: the preferred app the user last
had open, re-checked against the active apps, then the first active app,
then `setup`). It never re-implements the resolver and never opens `route`
verbatim.

**Which server sent it — `origin`.** APNs and FCM tell the shell nothing
about the sender, and every server a shell has saved registers the same
vendor token, so the data names the server itself. `origin` is the origin
the Console was loaded from when it registered the device
(`RegisterDeviceRequestSchema.origin`), kept on the device row
(`UserDeviceSchema.origin`) and copied here by the push channel. It is the
address the shell saved for that server, so the shell opens the tap on the
saved server whose origin it equals and resolves `route` there. The rule
the three members share lives in `system/push-server-origin.ts`.

Not to be confused with the `PushNotificationSchema` that `system/` once
declared and then removed (ADR-0049): that was an authoring template shape;
this is the wire data of a delivery, produced by the platform.

> **Source:** `packages/spec/src/api/push-delivery.zod.ts`

## TypeScript Usage

```typescript
import { PushDeliveryDataSchema, PushRouteSchema } from '@objectstack/spec/api';
import type { PushDeliveryData, PushRoute } from '@objectstack/spec/api';

// Validate data
const result = PushDeliveryDataSchema.parse(data);
```

---

## PushDeliveryData

The data a push delivery carries to the shell: the notification id, its actionUrl as a same-server route, and the origin of the server that sent it

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **notificationId** | `string` | ✅ | Notification id — the one the inbox lists and markRead takes |
| **route** | `string` | optional | The notification actionUrl, the value the inbox serves, when it is a same-server relative path; absent otherwise. The shell resolves it on tap as the inbox bell and Home do, never verbatim |
| **origin** | `string` | optional | The origin of the server that sent the push (for example https://crm.example.com): the push channel copies it from the device row, which holds the origin the Console was loaded from when it registered the device. A mobile shell with several saved servers opens the tap on the saved server with this origin, and resolves route there. Absent when the device was registered without one |


---

## PushRoute

The notification actionUrl as a same-server relative path: app-relative (/opportunity/123) or a Console route (/apps/crm/opportunity/123). The shell resolves it on tap as the inbox does, never verbatim; never an absolute or off-server URL


---

