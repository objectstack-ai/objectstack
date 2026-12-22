---
'@objectstack/service-messaging': minor
'@objectstack/service-automation': patch
'@objectstack/core': minor
---

fix(service-messaging)!: a queued delivery keeps its place in a chain of record-change flows

Clause-②: yes (narrowing)
Metadata-protocol: semantic
Skills-docs: none — no skill teaches how many record-change runs may follow from one write; the flows docs page does, and it is updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key is added, removed or re-shaped, every flow still parses and no stored row is converted; what moves is that a record-change run past the chain limit is refused at run time, and which start condition ends the chain is the author's choice, made by hand -->

**BREAKING** a record-change run that follows from a queued notification or a durable `http` call counts towards the limit on a chain of record-change flows; it started a new chain before.

- **What counts now.** A run that sends a notification or a durable `http` call, and a flow that starts from that delivery (from the inbox message it creates, or from the delivery's own row), are two runs of one chain. The limit is unchanged: 16 runs, or the host's `maxRecordChangeChainDepth`.
- **What does not.** A delivery that no record-change run led to, a delivery sent an hour or more after the newest run in its chain started, and a delivery a person sends again.
- **Who moves, and the fix.** An app where more than 16 such runs follow one another within the hour: give one of the flows the error names a start condition that is false once its work is done, or raise the limit.
- **Stored data.** `sys_notification_delivery` and `sys_http_delivery` gain one nullable column, `record_change_chain`, hidden in the Console. Rows already queued have none and are delivered as before.
- **For a custom outbox.** `NotificationDeliveryRecord` and `HttpDelivery` gain an optional `recordChangeChain`. An `INotificationOutbox` or `IHttpOutbox` of your own saves `currentRecordChangeChain()` at enqueue and returns it from `claim()`; one that does not keeps working, and its deliveries start a new chain.
- **New exports** of `@objectstack/core`: `currentRecordChangeChain`, `runInRecordChangeChain`, `deepestRecordChangeChain`, `adoptRecordChangeChain`, `readRecordChangeChain`, `RECORD_CHANGE_CHAIN_WINDOW_MS` and the type `RecordChangeChain`.
