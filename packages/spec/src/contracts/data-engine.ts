// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import {
  BaseEngineOptions,
  EngineQueryOptions,
  DataEngineInsertOptions,
  EngineUpdateOptions,
  EngineDeleteOptions,
  EngineAggregateOptions,
  EngineCountOptions,
  DroppedFieldsEvent,
  ValidationAdvisoryEvent,
} from '../data/index.js';
import type { DriverIncrement, IDataDriver } from './data-driver.js';
import type { IntrospectedSchema } from './schema-diff-service.js';

/**
 * In-process write-observability hooks for `insert`/`update` (#3407).
 *
 * `onFieldsDropped` is invoked by the engine when caller-supplied write fields
 * are LEGALLY stripped from the payload before the driver write — static
 * `readonly` (#2948), a TRUE `readonlyWhen` predicate (#3042), an
 * implicitly-readonly runtime-owned type (#5503; `RUNTIME_OWNED_FIELD_TYPES`,
 * today `autonumber` — the one strip that also runs on INSERT), the
 * primary-key strip of a payload `id` the update dispatch has ruled is not an
 * identifier (#6437), or the `computed` strip of a `formula` value, which no
 * driver has a column for (#20805; every write path, every context). The write
 * still succeeds; the listener exists so callers
 * that report per-field success (e.g. a flow's `update_record` step) can
 * surface a warning instead of a silent success (#3356's masked stage
 * write-backs).
 *
 * ## What is NOT a drop: the address of a single-record write (#8093)
 *
 * A drop is a field the CALLER SUPPLIED and the engine REFUSED. On a by-id
 * update the payload's `id`, when it equals the row the call is bound to, is
 * the write's ADDRESS rather than part of its payload — it was refused nothing
 * — so it is never reported here, even on the many objects that declare `id`
 * as `readonly: true` and even though the strip does still remove it from the
 * SET clause. Callers that FOLD an address into the payload get the same
 * answer: `metadata-protocol`'s `updateData` appends the path id so a body
 * `id` cannot bind a row other than the one the URL and the OCC check name
 * (#6479), and that fold must not read back as a refused field.
 *
 * This is a report boundary, not a strip boundary, and the distinction is
 * load-bearing in both directions: an `id` the update dispatch has RULED is
 * not an identifier is a real drop and is still reported (`primary_key`,
 * #6437), and a predicate/multi write — which addresses nothing by key — still
 * reports a caller-supplied `id` in full.
 *
 * Why it matters more than one spurious warning: consumers render these events
 * to end users, so an event nobody can act on teaches users that the channel
 * is noise. #8093 was measured as a warning toast on every org switch, from an
 * internal preference write; #3431 / #3794 were the same failure one field over
 * (`updated_at`), and the lesson recorded there is the one that applies —
 * a warning about a field the user never touched drowns the real signal the
 * warning exists for.
 *
 * Lives on the TS contract — NOT in the serializable Zod options schemas
 * (`EngineUpdateOptionsSchema` etc.): a function is unrepresentable in JSON
 * Schema and cannot be serialized, so remote callers (REST, the client SDK)
 * simply never receive these events. The event payload itself is
 * Zod-first: `DroppedFieldsEventSchema` in `data/data-engine.zod.ts`.
 *
 * A listener that throws must never break the write — engines catch and log.
 */
export interface WriteObservabilityOptions {
  /** Called once per strip pass that dropped ≥1 caller-supplied field. */
  onFieldsDropped?: (event: DroppedFieldsEvent) => void;

  /**
   * Called once per ADVISORY validation-rule hit on this write (#22726): a
   * `severity: 'warning'` or `'info'` rule whose verdict on the written record
   * was "violated" (`ValidationAdvisoryEventSchema`). Advisory rules never
   * block, so the write proceeds; this listener is how a caller that answers a
   * person learns what the rule said. `metadata-protocol`'s `createData`,
   * `updateData` and `cloneData` pass one and answer the hits as `warnings`;
   * the cross-object `POST {basePath}/batch` answers those of each of its
   * operations under the same name.
   *
   * The engine calls it for every evaluation of the object's rules on the write
   * the options were passed to: per row on `insert`, and on `update` both by id
   * and per matched row of a `multi` update. A nested write a hook or a flow
   * makes inside this one carries its own options, so its hits never reach this
   * listener. An unevaluable rule is not a hit and is not reported here.
   *
   * It fires when the rules are evaluated, BEFORE the driver write, so a hit is
   * provisional until the write resolves: a caller reports hits only from a
   * write that succeeded (a refused write answers its error, never `warnings`).
   * The server-side reporting is unchanged by passing it — the per-write `warn`
   * line, and the seed / boot load's one summary line per rule (#13889).
   *
   * Same constraints as `onFieldsDropped`: in-process only (a function cannot
   * cross the RPC boundary), and a listener that throws never breaks the write —
   * engines catch and log.
   */
  onValidationAdvisory?: (event: ValidationAdvisoryEvent) => void;

  /**
   * Called with the ids of the mentioned users whose `@mention` notification
   * the mention recipient gate WITHHELD on this write (#27703): the users the
   * writer named who will not be notified, whatever the gate's reason (most
   * often that they cannot read the comment or its record). Ids only, never
   * the reason. `metadata-protocol`'s `createData` and `updateData` pass one and
   * answer the ids as `withheldMentions`, on the requester's own answer to that
   * request and nowhere else.
   *
   * The ENGINE never calls it. It reaches the mention writer (plugin-audit,
   * on `sys_comment` `afterInsert` / `afterUpdate`) the way every member of
   * this bag reaches an `after*` hook — on `ctx.input.options`, the caller's
   * own bag, which `buildDriverOptions` widens and never strips — and the
   * writer calls it once per written comment that withheld anyone, after the
   * gate has judged. So it is the gate's own verdict, never a second
   * derivation of readability. On an update, only a mention the update ADDED
   * is judged; a mention the comment already carried was judged when it was
   * written.
   *
   * A nested write a hook or a flow makes inside this one carries its own
   * options, so its verdicts never reach this listener. Nothing is stored: a
   * stored member would tell every reader of the comment who cannot read its
   * thread.
   *
   * Same constraints as `onFieldsDropped`: in-process only (a function cannot
   * cross the RPC boundary), and a listener that throws never breaks the write —
   * the writer catches and logs.
   */
  onMentionsWithheld?: (userIds: readonly string[]) => void;

  /**
   * The channel a hook uses to tell the person who made this write what the
   * save set in motion (#28000) — "Sent to your manager for approval", "A
   * renewal opportunity was created". One author-written message, info
   * severity: it reports an outcome, never a problem, so it is not a
   * validation finding and never rides `onValidationAdvisory`.
   * `metadata-protocol`'s `createData` and `updateData` pass one and answer the
   * message as `notice`, on the requester's own answer to that request and
   * nowhere else. The cross-object `POST {basePath}/batch` answers each of its
   * operations' as `notices`.
   *
   * The ENGINE never calls it. A hook reaches it the way every member of this
   * bag reaches a hook — on `ctx.input.options`, the caller's own bag, which a
   * `before*` handler reads as passed and an `after*` handler reads after
   * `buildDriverOptions` widened it (it never strips a key) — and calls it
   * with the message (`ctx.input` is typed as a plain record, so the bag is
   * cast to this interface, as the platform's own hooks do):
   *
   *   const opts = ctx.input.options as WriteObservabilityOptions | undefined;
   *   opts?.onNotice?.('Sent to your manager for approval');
   *
   * Absent is normal: a write no person is waiting on (a seed, a flow node, an
   * import), and a per-object bulk write, passes no listener, so a hook always
   * calls it optionally. The sandboxed `body` face (including a `handler` the build
   * lowers into a body) does not see it on `ctx.input.options`, which is the
   * frozen `{ multi, where }` projection, never the caller's bag: every face
   * reaches it as `ctx.notice(message)` instead (`HookContext.notice`, #28251),
   * which the engine binds from THIS listener on every insert / update
   * dispatch, and a record-triggered flow's `save_notice` node reaches it
   * through that same member. One channel, three callers.
   *
   * One message per write: a later call REPLACES an earlier one, so the last
   * call before the write answers wins, and a message that is not a non-empty
   * string sets nothing. A write that is refused answers its error, never a
   * notice, even if a `before*` hook set one first. A nested write a hook or a
   * flow makes inside this one carries its own options, so its notice never
   * reaches this listener. Nothing is stored.
   *
   * In-process only, like `onFieldsDropped`: a function cannot cross the RPC
   * boundary. Because the hook calls the listener directly, nothing between
   * them catches, so a listener must only record the message and never throw
   * — `metadata-protocol`'s does exactly that.
   */
  onNotice?: (message: string) => void;

  /**
   * Refuse the write instead of stripping (#5126). Default `false` — off.
   *
   * ## Semantics
   *
   * When `true`, a write whose payload WOULD have caller-supplied fields
   * stripped throws before the driver is touched, instead of committing the
   * remainder. Nothing is written: not the stripped fields, not the fields that
   * would have survived. The strip passes still run — that is how the engine
   * learns WHICH fields would go — but their result is discarded.
   *
   * It covers every drop `onFieldsDropped` reports — coverage DERIVED from the
   * reported set, never an enumeration frozen at #5126. Today that is all five
   * `DroppedFieldsEvent['reason']` arms: static `readonly: true` (#2948, which
   * only runs for non-system callers), a TRUE `readonlyWhen` predicate (#3042,
   * which runs for every API-BOUNDARY caller, `isSystem` included — but judges
   * only the keys the caller supplied at engine entry, so a value a
   * `beforeUpdate` hook derived or overwrote is never stripped, #9107), the
   * `primary_key`
   * strip (#6437), the `computed` strip of a `formula` value (#20805, every
   * context, `isSystem` included), and the `stored_expression` replacement
   * (#24690 reported it; #25000 refuses it) — plus, since #5503, the implicitly-readonly runtime-owned
   * strip, which reports under the same `'readonly'` arm rather than adding one
   * (see the INSERT section below). Covering only the static arm would leave a
   * trusted caller — the very caller this option exists for, one that already
   * passes `{ context: { isSystem: true } }` and is therefore exempt from the
   * static strip — still losing `readonlyWhen` fields in silence, which is the
   * bug this option exists to abolish.
   *
   * `stored_expression` (#24690) is a caller's value for a stored field the
   * engine computes from its `expression`, replaced by the computed one. The
   * field IS written, but not with the caller's value, so a strict caller is
   * told exactly as it is for a strip: since #25000 (18.x, a BREAKING minor
   * under the amended ruling 「甲」) such a write is REFUSED, on insert
   * (single, batch, `insertMany`), update by id and predicate update, and
   * nothing is written. Before it, the write completed with the computed value
   * and was only reported. A caller that sends the computed value, or no value
   * for the field, is never refused: nothing it sent was replaced. Remedy: leave
   * the field out of the payload, or send the value its expression computes.
   *
   * ⚠️ **A new `reason` therefore adds a new REFUSAL, by construction** — the
   * price of the derived coverage above, paid deliberately when `primary_key`
   * landed (#6437). Since that change a `strictReadonlyWrites` caller that puts
   * a ruled-non-key value in `data.id` is REFUSED, where it previously got a
   * success whose `id` had been silently dropped. That is this option's whole
   * promise ("don't half-apply my payload") reaching one more strip class, not
   * a second policy: the strip already ran and already discarded the key.
   *
   * The flag's NAME is narrower than its coverage and stays that way on
   * purpose — renaming a shipped in-process option is a separate acceptance
   * decision, and the coverage sentence above, not the name, is the contract.
   * The refusal error names what actually happened PER REASON, so a
   * `primary_key` refusal never claims the field was read-only.
   *
   * `onFieldsDropped` does NOT fire on a write this option refuses. The two are
   * alternative outputs of one seam, not a sequence: `DroppedFieldsEvent` is
   * documented as "fields dropped and the write completed without them", and
   * under strict the write does not complete. Quiet-and-observable or loud —
   * pick one per call.
   *
   * ## The error
   *
   * `ERR_READONLY_FIELD_REJECTED` (registered in `ERROR_CODE_LEDGER` under
   * `@objectstack/objectql`), carrying the FULL list of rejected fields
   * accumulated across every strip pass the operation runs — one error naming
   * everything, so a caller fixes its payload once instead of one round-trip
   * per field. Engines identify it by `code`, not `instanceof`, so it survives
   * package boundaries. The code is stable across reasons deliberately: a
   * caller catches ONE code and reads `drops` for the per-reason breakdown,
   * which is why adding a reason does not add an error code (#6437).
   *
   * ## In-process only — what a REMOTE caller observes
   *
   * This is an IN-PROCESS option, exactly like its neighbour above, and for the
   * same structural reason: `WriteObservabilityOptions` is not the serializable
   * `EngineUpdateOptionsSchema` bag, so nothing here can be serialized, and
   * none of it is reachable from a REST/wire body. A remote caller
   * cannot set it, and gets NEITHER behaviour: its write is stripped and
   * committed, silently from its side, exactly as before this option existed —
   * a 200 whose read-only columns kept their stored values. That is deliberate
   * (#5126 ruling): putting the flag in the serializable bag would let any
   * client toggle write-refusal on a security-adjacent path. Widening strict to
   * the wire is a SEPARATE decision, not a side effect of this one.
   *
   * ## INSERT — refuses runtime-owned values (since #5503) and static
   * `readonly` values (since the 2026-09-03 ruling, #14147)
   *
   * Until #5503 this paragraph declared the option inert on insert — true
   * when written (#5126 predates the runtime-owned strip), false since. Until
   * the maintainer ruling of 2026-09-03 (option C, #14147) it then declared
   * insert exempt from the two AUTHOR-DECLARED strips (#3413: "an in-process
   * create may seed a `readonly: true` field's initial value") — true when
   * written, SUPERSEDED since: `engine.insert` now runs the static-`readonly`
   * strip for a non-system caller, the same `stripReadonlyFields` under the
   * same `isSystem` gate as `engine.update`, and the metadata-protocol ingress
   * copy that used to cover external callers only is deleted. One semantics,
   * one enforcement point. What insert still does NOT strip is `readonlyWhen`
   * (a conditional lock has no prior record to evaluate on a create).
   *
   * So at this seam an insert behaves like update for BOTH reported strips: a
   * payload carrying a runtime-owned value (`RUNTIME_OWNED_FIELD_TYPES`, today
   * `autonumber` — a caller-supplied record number) or a static `readonly`
   * value from a non-system caller, with this option `true`, throws
   * `ReadonlyFieldRejectedError` (`operation: 'insert'`, every taken field in
   * one list) and nothing is written; without it the values are stripped, the
   * write completes, and `onFieldsDropped` fires once with
   * `reason: 'readonly'`. The writers exempt — and therefore never refused —
   * differ per strip, and the difference is the 2026-08-08 ruling, not this
   * one: `isSystem` exempts both; the `preserveAudit` historical import
   * reinstating legacy record numbers (#3493) exempts the runtime-owned strip
   * only, and a non-system create that asks for it still has its static
   * `readonly` fields stripped, with a `warn` saying the exemption is
   * UPDATE-only (commit 2ab1257c9 narrowed it so) — see `FieldSchema.readonly`.
   * `ReadonlyFieldRejectedError`'s own doc records the same contract from the
   * error's side: "Thrown by `engine.update` — and, since #5503, by
   * `engine.insert`".
   */
  strictReadonlyWrites?: boolean;
}

/**
 * What one row of a multi-row {@link IDataEngine.insert} reports to its caller
 * alone. Every report of {@link WriteObservabilityOptions} is made once per
 * write, so for many rows `onFieldsDropped` names the fields and not the rows.
 */
export interface InsertRowListenersOptions {
  /**
   * Answers the listeners of the row at `index` (0-based, in the order given).
   * They are called instead of the write's own, with what happened to that row:
   * the engine reports its dropped fields and its advisory rule hits, and its
   * hooks find the two others (`onNotice`, `onMentionsWithheld`) on their
   * `ctx.input.options`, and `ctx.notice(message)` reaches this one.
   *
   * Asked once per row, before its first hook runs. Read only when the insert
   * is handed an array; a row that is refused may have reported before that.
   */
  listenersOfRow?: (index: number) => Omit<WriteObservabilityOptions, 'strictReadonlyWrites'>;

  /**
   * Called when a hook with `batch: true` refuses the insert itself, before the
   * insert throws. Not for another cause: another hook, a rule, a time limit.
   *
   * For a caller that runs a refused insert again row by row. Such a hook can
   * refuse what only the rows together show (two that are the same), so the
   * second run may pass, and the refusal stands all the same.
   */
  onBatchHookRefusal?: () => void;
}

/**
 * The scalar a by-id update's precondition compares a stored column against —
 * see {@link UpdatePreconditionOptions.expect}.
 */
export type UpdatePreconditionValue = string | number | boolean | null;

/**
 * The compare-and-set option of a BY-ID `update` (ADR-0142 D4's precondition,
 * opened to in-process callers).
 *
 * A caller that read a record, worked on it, and now writes back must not
 * overwrite an edit someone else made in between. Reading `updated_at` again
 * and then writing leaves that window open; `expect` narrows it to the grain
 * of the values compared: the write is conditional on the stored row still
 * holding the values the caller read (see "An instant compares at 1 ms").
 *
 *   await engine.update('account', { id, summary }, {
 *     context,
 *     expect: { updated_at: rowAsRead.updated_at },
 *   });
 *
 * ## Semantics
 *
 * - **Atomic in the driver.** The engine lowers the write to the driver's
 *   conditional `updateMany` over `{ id, ...expect }` and re-reads the row by
 *   id; the comparison is in the UPDATE's own WHERE, never a second read.
 * - **A match** writes as a by-id update does today: `before*` hooks, field
 *   security, read-only strips (`strictReadonlyWrites`), validation, formulas,
 *   `after*` hooks, the event and the roll-up, unchanged.
 * - **No match** (the row changed since it was read) writes nothing, runs no
 *   `after*` hook, and throws `409 CONCURRENT_UPDATE` (`ConcurrentUpdateError`
 *   in `@objectstack/objectql`; branch on `code`) — the data path's one code for
 *   "another writer got there first", the same answer `expectedVersion` gives at
 *   the data door. The `before*` hooks have run by then, as they run before any
 *   refusal the driver makes. Retrying is the caller's call: read the row
 *   again and decide.
 * - **Equality only.** Each key is a stored column the object declares (or
 *   `id` / `created_at` / `updated_at`, which every table carries), and each
 *   value is a scalar (`null` meaning "stored empty"). An operator object, an
 *   array, a `Date`, `undefined`, a key the object does not declare, a
 *   `formula` field (computed on read, no column to compare), an empty
 *   `expect`, or `expect` on a predicate (`where` / `multi`) update is refused
 *   before anything runs: a predicate update states its condition in `where`.
 * - **An instant compares at 1 ms.** On a `datetime` field and on
 *   `created_at` / `updated_at`, the value is an instant (the ISO string a read
 *   returned, or epoch milliseconds), and it matches any stored value within
 *   that millisecond: the engine compares `[t, t + 1 ms)`, because PostgreSQL
 *   stores microseconds and a read presents the millisecond. Two writes inside
 *   one millisecond can therefore leave `updated_at` reading the same, and a
 *   compare on it alone cannot tell them apart; compare a field the write
 *   itself sets as well when that window matters.
 * - **Judged like a read.** A non-system caller may not compare a `secret` /
 *   `password` column, and, where the security plugin is mounted, a field the
 *   caller cannot read is refused `403` as a filter on it would be — otherwise
 *   the 409 would answer what the field holds.
 * - **Nothing left to write.** Where the engine drops every key the caller
 *   sent (read-only fields), nothing is written, `updated_at` included. The
 *   values are still compared, and a stale one is still `409`.
 * - **Compare the value as read.** Pass the value an engine read of the row
 *   returned (`updated_at` as `find` / `findOne` present it: the ISO string).
 *   A caller holding a `Date` passes its `toISOString()`.
 * - **Where it does not hold.** A driver with no conditional `updateMany`
 *   writes unconditionally, logged once per process: the protection is only
 *   as strong as the driver under the object. An `IDataEngine` implementation
 *   that cannot honour `expect` must refuse a call that carries it, never
 *   ignore it, since ignoring it turns a conditional write into an
 *   unconditional one with no sign.
 *
 * In-process only, like `strictReadonlyWrites`: a write precondition is not
 * settable from a wire body, so it lives on this contract and not in the
 * serializable `EngineUpdateOptionsSchema`. The data door's optimistic lock is
 * `expectedVersion` (`UpdateDataRequestSchema`).
 */
export interface UpdatePreconditionOptions {
  /** The stored values the by-id write is conditional on: `{ <field>: <value as read> }`. */
  expect?: Readonly<Record<string, UpdatePreconditionValue>>;
}

/**
 * The relative change of a BY-ID `update`: add an amount to a stored number,
 * with an optional bound, so two callers never overwrite each other's change.
 *
 *   await engine.update('stock', { id }, {
 *     context,
 *     increment: { qty: { by: -3, min: 0 } },   // take 3 if there are 3
 *   });
 *
 * Reading the number, subtracting and writing the result back sells more than
 * there is when two callers read the same number. Here no other writer can move
 * the number unseen between the judgement and the write, and the database adds
 * the amount.
 *
 * ## Semantics
 *
 * - **All or nothing.** Every field of `increment` and every field of `data`
 *   is written, or none is. A field is in one of the two, never in both.
 * - **Bounds are inclusive**, and optional. A result outside `min` / `max`
 *   writes nothing and throws `409 INCREMENT_OUT_OF_BOUNDS` (branch on `code`)
 *   naming the field, the bound and the amount, never the stored number.
 *   Retrying does not help until the record changes.
 * - **The new number is judged like any written value.** Hooks see it in
 *   `ctx.input.data`, and field rules, validation rules, stored expressions
 *   and field permissions apply to it: a declared `min` it breaks is the
 *   ordinary `VALIDATION_FAILED`. A `beforeUpdate` hook may not change it, nor,
 *   where the row is locked, move the write to another transaction: either is
 *   the code `ERR_HOOK_MOVED_INCREMENT`, a fault of the hook.
 * - **A read-only field is refused**, never dropped: a caller must not believe
 *   the stock was taken.
 * - **An empty (null) field is refused**, never read as 0. Declare
 *   `defaultValue: 0` to start at 0.
 * - **Stored number fields only**: `number`, `currency`, `percent`, `rating`,
 *   `slider`, `progress`. A computed field is refused, the home amount and the
 *   base quantity the engine stores (and their rate and factor) included, and
 *   so are a field the object does not declare, an amount of 0, an empty
 *   `increment`, and `increment` on a predicate (`where` / `multi`) update,
 *   before anything runs.
 * - **The caller must be able to read the field**, with or without a bound:
 *   the answer carries the new number, and a refusal tells about the old one.
 * - **With `expect`**, both conditions hold in the one statement. An `expect`
 *   miss is still `409 CONCURRENT_UPDATE`.
 * - **On the default datasource it locks the row** in a transaction (a remote
 *   Turso database has none, and the in-memory driver locks no row: next
 *   point): the caller's own when there is one,
 *   else one the engine opens. The row stays locked until that transaction
 *   ends, and a `beforeUpdate` hook may not move the write to another one. The
 *   same holds in an open transaction of the object's own datasource. A driver transaction passed as the call's own
 *   `transaction` option carries the lock and the write, but not the roll-ups:
 *   as for every update with that option, they run on another connection.
 * - **Where no lock can be held** (a remote Turso database, the default one
 *   included; the in-memory driver; an object outside the default datasource
 *   with no transaction open; a system log object inside a transaction of ANOTHER datasource, which
 *   is written outside that transaction as every write of it there is, so the
 *   amount stays taken when that transaction is undone) the
 *   statement compares the number with the one that was judged. If another
 *   writer moved it, nothing is written and the answer is
 *   `409 CONCURRENT_UPDATE`; repeating the call helps.
 *   - The numbers of `increment` are compared and, when the write changes a
 *     stored expression, the other fields that expression reads, except a list,
 *     JSON or file field. A field that only a rule reads can move between the
 *     read and the write, as in any update without a lock. Name it in `expect`
 *     to guard it as well.
 *   - Calls with `increment` on one record, in one server process, first wait
 *     for each other, each at most 10 seconds, so they seldom meet that answer
 *     among themselves. They can after those 10 seconds, and when one does not
 *     wait: one made in a hook of a write whose turn it is, and one made inside
 *     an open transaction, whose rows the others may need.
 *   - A write without `increment` and another server process are not waited for.
 *   - It is also the answer when a `beforeUpdate` hook writes the same number
 *     itself. With no transaction open, the hook's own writes stay.
 *   - **The in-memory driver keeps no transaction apart from other callers.** One
 *     that is undone takes back what every caller wrote since it began, their
 *     increments included. The engine opens one itself around an update when the
 *     app's metadata declares a `beforeUpdate` hook on the object, or an
 *     `afterUpdate` hook that is not `async` and aborts on an error (the
 *     default), or that carries a condition. A caller opens one with
 *     `transaction()`. In each case callers at the same time can be served
 *     more than there is: test that on a database.
 *   - The parent's roll-ups are worked out after the write, outside that wait.
 *     Two writes of one record can store them in the other order, as any two
 *     writes without a transaction can.
 * - **Digits.** Hooks and rules read a JavaScript number, exact up to 15 digits
 *   (counted at the longer scale of the stored number and the amount) and, for
 *   whole numbers, up to 2^53. Past that the number the database stores can
 *   differ from the one they judged in its last digit, and at a bound the call
 *   can answer `409 CONCURRENT_UPDATE` on every try; where the statement
 *   compares, any such number on PostgreSQL or MySQL does. A column that keeps fewer
 *   decimals than the sum (a table the platform did not create) rounds it as it
 *   rounds any write. The row answered always carries the stored number.
 * - **Where it does not work.** `501 NOT_IMPLEMENTED`: a driver that does not
 *   declare `supports.atomicIncrement`, a field stored in a 4-byte float column
 *   (`real`, `FLOAT`), and the call's own `transaction` option on a remote Turso
 *   database. Inside a transaction of ANOTHER datasource the update of a
 *   business object is refused as every write there is. The engine never falls
 *   back to reading the number and writing the sum. An
 *   `IDataEngine` implementation that cannot honour `increment` must refuse a
 *   call that carries it, never ignore it.
 *
 * In-process only, like `expect`: not settable from a wire body.
 */
export interface UpdateIncrementOptions {
  /** The amount to add to each stored number field, and the bounds of the result. */
  increment?: Readonly<Record<string, DriverIncrement>>;
}

/**
 * A read that holds its records, on `find`'s and `findOne`'s trailing options.
 *
 * `lockRows: true` holds every record the read answers until the open
 * transaction ends: another transaction that writes one of them waits, and the
 * read itself waits for a transaction that already has, then answers what it
 * committed. Nothing is written: no update hook runs, no history entry is
 * kept and no audit column moves. Readers are not stopped.
 *
 * - **A transaction is needed.** Without one the read is refused,
 *   `428 PRECONDITION_REQUIRED`: there is nothing to hold the records to.
 * - **An object that cannot be held** is refused, `501 NOT_IMPLEMENTED`, never
 *   answered unlocked: its driver has no row locks (`supports.lockRows`), or it
 *   is on a datasource no engine transaction covers (any but the default one).
 *   SQLite declares the bit: it has one writer at a time, so the same code runs
 *   there.
 * - **A driver with short transactions only** (`supports.lockRowsInShortTransaction`,
 *   Turso's remote transport) holds the records inside one that is open:
 *   `ctx.api.transaction` or an atomic batch. Elsewhere the read is refused,
 *   `501 NOT_IMPLEMENTED` and not 428, because `engine.transaction()` opens none
 *   there and the hook of a single save cannot be given one. A `before*` hook
 *   that opens one itself is refused too: it ends before the save is written.
 * - **Order.** Several records are held in id order, whatever order the query
 *   asks for, so two transactions that hold the same records queue instead of
 *   deadlocking. The answer keeps the query's order.
 * - **Which records.** Those the query selects when the call starts. One that
 *   stopped matching while the read waited is left out of the answer; one that
 *   came to match is not added. Above 500 records the read is refused,
 *   `400 VALIDATION_ERROR`, with none held. A query that does not name its
 *   records by `id` is read twice, first for the ids, so the object's
 *   `beforeFind` and `afterFind` hooks run twice.
 * - **Who.** A caller may hold a record they may edit. A record they can read
 *   and not edit is refused, `403 PERMISSION_DENIED`, with none held; one they cannot
 *   read is not answered, as on any read. A platform system context is not
 *   asked; app automation that runs as system may hold what it may write. The
 *   question is asked once per record, before any is held, and of every `id` the
 *   condition names, also one its other terms leave out.
 *
 * Records reached through `expand` or a formula are read, not held.
 *
 * In-process only, like {@link UpdateIncrementOptions.increment}: not settable
 * from a wire query. A hook or action body asks for it in the query it hands
 * `ctx.api.object(name).find()`.
 */
export interface ReadLockOptions {
  /** Hold the records this read answers until the transaction ends. */
  lockRows?: boolean;
}

/**
 * One entry of {@link IDataEngine.updateEach}: the row, the condition it is
 * changed on, and its new values.
 */
export interface EngineUpdateEachEntry {
  /**
   * Names ONE row by a plain `id`, and may add conditions beside it, in any
   * form a filter takes: `{ id, on_hand: 100 }`.
   */
  where: { id: string | number } & Record<string, unknown>;
  /** The values to write to that row. */
  data: Record<string, unknown>;
}

/** The answer of {@link IDataEngine.updateEach}. */
export interface EngineUpdateEachResult {
  /** How many entries changed their row. */
  changed: number;
  /**
   * The positions in the list, from 0 and ascending, of the entries that
   * changed nothing: the row is gone, the caller may not change it, it does not
   * meet the entry's conditions, or every field of `data` was dropped as
   * read-only.
   */
  unchanged: number[];
}

/**
 * The compare-and-set option of a BY-ID `delete`: {@link UpdatePreconditionOptions}
 * for the verb that removes the row, so an edit made since the caller read the
 * record is not deleted with it.
 *
 *   await engine.delete('account', {
 *     where: { id }, context,
 *     expect: { updated_at: rowAsRead.updated_at },
 *   });
 *
 * What `expect` may name, how a value compares (an instant at 1 ms) and what is
 * refused before anything runs are the update's, word for word. What differs:
 *
 * - **Atomic in the driver.** Where nothing cascades from the object, the engine
 *   lowers the delete to the driver's conditional `deleteMany` over
 *   `{ id, ...expect }`. Where a cascade is walked first, the condition is read
 *   before the walk, because the walk can itself update the row (a roll-up over
 *   the deleted children), and the row is locked from that read until the
 *   delete commits.
 * - **No match** (the row changed since it was read, or is gone by the time it
 *   is compared) deletes nothing, cascade included, and throws
 *   `409 CONCURRENT_UPDATE`. No recycle-bin entry is kept and no `after*` hook
 *   runs.
 * - **An id that names no row** the delete can address is the not-found answer
 *   of any by-id delete, never a conflict.
 * - **Where it does not hold.** A driver with no `deleteMany` deletes
 *   unconditionally when nothing cascades, logged once per driver. With a
 *   cascade, a driver without transactions or row locks (`supports.lockRows`),
 *   or a cascade across datasources, leaves the row unlocked during the walk,
 *   and an edit landing in that time is deleted with it. Those driver limits
 *   are the only exceptions: an `IDataEngine` implementation that does not
 *   support `expect` must refuse it, never ignore it.
 */
export interface DeletePreconditionOptions {
  /** The stored values the by-id delete is conditional on: `{ <field>: <value as read> }`. */
  expect?: Readonly<Record<string, UpdatePreconditionValue>>;
}

/**
 * A datasource *definition* as the engine retains it (ADR-0015) — the
 * declarative facts a datasource states about itself, never a live driver
 * connection (that is `registerDriver`).
 *
 * Named because two members share it: {@link IDataEngine.registerDatasourceDef}
 * writes it and {@link IDataEngine.listDatasourceDefs} reads it back. Two
 * inline copies of one shape on one contract is the de-facto-contract drift
 * the #11833 sweep exists to retire — and a name here is what lets a consumer
 * type its sweep without re-declaring a consumer-local structural element
 * type, the same pattern one member over. Naming follows the contract's
 * existing `Engine*` family (`EngineQueryOptions`, `EngineUpdateOptions`, …);
 * `@objectstack/objectql` exports its own structurally-identical
 * `DatasourceDef`, which this contract cannot import (dependency direction),
 * so the distinct name keeps the two declarations tellable apart until the
 * engine converges on this one.
 *
 * The keys are a deliberate SUBSET of the spec's authored datasource surface
 * (`ExternalDatasourceSettingsSchema` in `data/datasource.zod.ts`) — the
 * engine retains only what it has a use for. ⛔ Not a mirror of the authored
 * block and not a place to grow one: `validation` and `queryTimeoutMs` are
 * absent because nothing in the engine reads them ([#12805] mirrors engine
 * reality, it does not invent surface).
 */
export interface EngineDatasourceDef {
  name: string;
  /**
   * The driver id the datasource selects (`driver` on the authored
   * datasource: a built-in id such as `postgres`, or the `driver.NAME` id a
   * server plugin published). The engine reads it to decide whether the
   * datasource's driver is held behind its correctness floor (a non-managed
   * `schemaMode` on a driver id that is not built in): a plugin driver is
   * not trusted to have applied the query, so the engine re-applies it in
   * memory and refuses over the row cap. Only the engine's own manifest
   * install path used to carry the id, so a datasource registered through
   * this member — the datasource-connection service on a connect, and again
   * after a reconnect, whose eviction drops the stored def — read as "not a
   * plugin driver" and was served unfloored. Optional because a caller that
   * registers only the write-gate facts keeps the id stored before it; the
   * engine never reads an absent key as "built in". {@link
   * IDataEngine.listDatasourceDefs} answers the stored id, so a sweep can ask
   * which datasources name a plugin driver.
   */
  driver?: string;
  schemaMode?: string;
  external?: {
    /** Datasource-wide write gate — ADR-0015 §5.3 Gate 3. */
    allowWrites?: boolean;
    /**
     * Reference into the secrets store, never an inline credential
     * (`credentialsRef` on `ExternalDatasourceSettingsSchema`). Valid in
     * EVERY `schemaMode` — it is the one `external` key a managed datasource
     * may carry (#8153) — so a reader sweeping for handles must not filter
     * by schema mode. [#12805] The engine has accepted and retained this key
     * since #12758; this contract is the catch-up, not a widening beyond
     * engine reality.
     */
    credentialsRef?: string;
    /**
     * [#29762] The most rows the engine reads from this datasource's plugin
     * driver for one request (`rowCap` on `ExternalDatasourceSettingsSchema`,
     * at most `EXTERNAL_ROW_CAP_CEILING`). Read by the engine's floor on every
     * read; absent means `EXTERNAL_ROW_CAP_DEFAULT`. Inert on a datasource the
     * engine does not floor.
     */
    rowCap?: number;
  };
}

/**
 * What {@link IDataEngine.insertMany} answers for one record: the record as
 * stored, with the caller-supplied fields the engine dropped from it (absent
 * when it dropped none), or the error the record was refused with.
 */
export type InsertManyOutcome =
  | { ok: true; record: Record<string, unknown>; droppedFields?: DroppedFieldsEvent[] }
  | { ok: false; error: unknown };

/**
 * IDataEngine - Standard Data Engine Interface
 *
 * Abstract interface for data persistence capabilities.
 * Following the Dependency Inversion Principle - plugins depend on this interface,
 * not on concrete database implementations.
 *
 * All query methods use standard QueryAST parameter names
 * (where/fields/orderBy/limit/offset/expand) to eliminate mechanical translation
 * between the Engine and Driver layers.
 *
 * Aligned with 'src/data/data-engine.zod.ts' in @objectstack/spec.
 */

export interface IDataEngine {
  /**
   * Read methods take the execution context in a TRAILING options argument,
   * the same position the write methods take theirs.
   *
   * [#4251] Declared because the implementation and its callers were already
   * there: ObjectQL's `find`/`findOne`/`count`/`aggregate` have taken this
   * argument since the read/write split was unified, and its own doc explains
   * why — the same `{ context }` object was correct as the 3rd arg to `insert`
   * but SILENTLY DROPPED as the 3rd arg to `find`, so an intended `isSystem`
   * bypass just vanished (control-plane reads coming back empty once
   * org-scoping hooks landed). The contract kept only `query.context`, so
   * every caller passing the trailing one — the current-user endpoints'
   * permission-set loader among them — had to reach it through `any`, which is
   * exactly the erasure this issue is sweeping. `query.context` remains
   * supported; when both are given, `options.context` wins.
   *
   * [commit 74155c735] `query` is the AUTHOR state (`z.input`, ADR-0122): a key with a
   * declared `.default()` — `orderBy[].order` — is optional to write, exactly
   * as on `count`'s `EngineCountOptions`. ADR-0122 phase 2 (commit 53068c130) had pinned these two methods
   * back to the parsed state because the engine built its `QueryAST` by spread
   * without filling any default; the engine now runs each defaulting node
   * through its own schema before the AST is built (ObjectQL's
   * `fillQueryAstDefaults`), so `find(obj, { orderBy: [{ field: 'updated_at' }] })`
   * compiles and sorts ascending — the schema's declared default, and the same
   * value every driver already coalesced a missing `order` to.
   */
  find(objectName: string, query?: EngineQueryOptions, options?: BaseEngineOptions & ReadLockOptions): Promise<any[]>;
  /**
   * Read the ONE record the query selects, or `null`.
   *
   * The query MUST say which record it wants: a `where` (or a `search` that
   * expands to one), or an `orderBy` meaning "the FIRST record in this order".
   * A query with neither is REJECTED (#4419) — `findOne` reads a single row, so
   * an empty predicate does not return nothing, it returns the object's first
   * row: a real, plausible-looking record unrelated to the request, which no
   * caller's `if (!row)` can catch. When any row genuinely will do, that is
   * `find(objectName, { limit: 1 })`, which says so at the call site.
   *
   * No ordering is imposed when the caller supplies none: `findOne` promises
   * *a* matching record, never a position in a sequence (#4363).
   *
   * [commit 74155c735] `query` is the author state (`z.input`), same as `find` above.
   */
  findOne(objectName: string, query?: EngineQueryOptions, options?: BaseEngineOptions & ReadLockOptions): Promise<Record<string, any> | null>;
  /**
   * Insert many records of one object in one call, with one outcome per record
   * in input order: a record the engine refuses costs the others nothing.
   *
   * Per record it runs what `insert` of that record runs: the same permissions,
   * field security, hooks, defaults, validation, reference checks, audit
   * entries and events. The records are written together and a parent's
   * roll-up is recomputed once, which is what the call saves. So every
   * `beforeInsert` hook of the call runs before its write and every
   * `afterInsert` hook after it.
   *
   * **A throw is about the whole call**, and it says nothing about what was
   * stored. One record can cause it: a unique violation (`DUPLICATE_RECORD`), a
   * `beforeInsert` hook and an `afterInsert` hook are among the things that
   * throw, and so is any other refusal by the store. A caller that wants one
   * answer per record runs the call in a transaction or a savepoint, and
   * inserts the records one by one once that has rolled back. The hooks then
   * run a second time.
   *
   * `ERR_SUMMARY_RECOMPUTE` is the exception: the records ARE stored, and the
   * error's `written` holds the outcomes the call would have answered.
   *
   * Optional, because an `IDataEngine` that is not the platform's engine may
   * not have it.
   */
  insertMany?(objectName: string, rows: Record<string, unknown>[], options?: DataEngineInsertOptions & WriteObservabilityOptions): Promise<InsertManyOutcome[]>;
  insert(objectName: string, data: any | any[], options?: DataEngineInsertOptions & WriteObservabilityOptions & InsertRowListenersOptions): Promise<any>;
  update(objectName: string, data: any, options?: EngineUpdateOptions & WriteObservabilityOptions & UpdatePreconditionOptions & UpdateIncrementOptions): Promise<Record<string, any> | number | null>;
  /**
   * Change many rows of one object in one call, each with its own values and
   * its own condition.
   *
   *   const { changed, unchanged } = await engine.updateEach('stock', [
   *     { where: { id: 'a', on_hand: 100 }, data: { on_hand: 97 } },
   *     { where: { id: 'b', on_hand: 40 }, data: { on_hand: 43 } },
   *   ], { context });
   *
   * Each entry is the conditional update `update(data, { where, multi: true })`
   * of its one row: the same permissions, hooks, validation, audit entries and
   * events, and the same refusals. What the call saves is the round trips, not
   * a rule.
   *
   * - **A condition that no longer holds** is an answer and not an error: the
   *   entry's position is in `unchanged`, nothing of it is written, and no
   *   after hook runs for it. The database judges the condition on the locked
   *   row, so no other writer can come between.
   * - **A refused entry** (a permission, a validation, a hook that throws) fails
   *   the whole call with the error the single update gives.
   * - **All or nothing** needs a transaction. With none open, the call opens
   *   one, where the object is on the default datasource and its driver has
   *   transactions; elsewhere, the entries before a refused one stay written.
   *   In an open transaction, that transaction decides: a caller that catches
   *   the refusal and commits keeps what was written before it. Not where a hook
   *   on the object's updates asks with `requireTransaction: 'savepoint'`: there
   *   a refused entry undoes every entry of the call, and the caller keeps none.
   *   Where the call is undone as a whole, a middleware that catches the error
   *   of an entry's own work does not change that: the call throws it at its end.
   * - **The order**, where the rows are read together: the permissions of all
   *   entries, the read of all rows, the before hooks and validation of all
   *   entries, the write, then the after hooks of all changed entries, each in
   *   list order. So a before hook does not see the new values of an earlier
   *   entry, as in a `multi` update. Two entries for one row are the exception:
   *   the second sees what the first wrote, its after hooks included.
   * - **Refused before anything runs** (400): an entry whose `where` has no plain
   *   `id` or whose `data` has one, and more than 10,000 entries. An empty list does nothing.
   *
   * The rows are read together in a transaction of the object's own datasource,
   * on a driver that declares `supports.lockRows`. Elsewhere the entries run one by one, hooks and write of
   * one before those of the next: slower, and a before hook sees what earlier
   * entries wrote. So does every list on:
   *
   * - an object with a reference to itself (`lookup`, `master_detail`, `tree`);
   * - an object whose own records are added up in a roll-up of it, directly or
   *   through the roll-ups of other objects;
   * - an object with a validation rule that reads a related record
   *   (`record.account.status`), with a `readonlyWhen`, a `requiredWhen` or the
   *   `visibleWhen` of a required field that reads `parent`, or with a stored
   *   computed field whose `expression` reads a related record;
   * - a platform object (`sys_*`, or `isSystem: true`).
   *
   * So does a list with a condition on a related record
   * (`{ id, account: { tier: 'gold' } }`).
   *
   * So does a list in which one entry spells the `id` of a row
   * that was read unlike the row does (`07` for 7, upper case for a stored
   * lower case): all of it, or, where a row is named twice, the part between two
   * such repeats. Two spellings of one `id` are not put in order when neither
   * entry met its conditions at that read. If a hook then makes the first
   * one's conditions hold, the second is read before the first has written. It
   * is left in `unchanged`, or, where its own conditions hold before and after
   * that write, it is written, and its hooks were handed the earlier row. Pass
   * each `id` as it was read.
   *
   * In-process only: no route takes it from a wire body. Optional, because an
   * `IDataEngine` that is not the platform's engine may not have it.
   */
  updateEach?(objectName: string, entries: readonly EngineUpdateEachEntry[], options?: BaseEngineOptions): Promise<EngineUpdateEachResult>;
  delete(objectName: string, options?: EngineDeleteOptions & DeletePreconditionOptions): Promise<boolean | number>;
  count(objectName: string, query?: EngineCountOptions, options?: BaseEngineOptions): Promise<number>;
  aggregate(objectName: string, query: EngineAggregateOptions, options?: BaseEngineOptions): Promise<any[]>;

  /**
   * Vector Search (AI/RAG)
   */
  vectorFind?(objectName: string, vector: number[], options?: { where?: any, limit?: number, fields?: string[], threshold?: number }): Promise<any[]>;

  // `batch?` was declared here until ADR-0119 D3 (#4618) retired it. It was
  // never implemented by any engine, never called by anyone, and its three-word
  // doc comment specified nothing about partial failure, ordering, cross-object
  // references or rollback scope — the questions a batch API exists to answer.
  // A declared capability that cannot be exercised is ADR-0049's enforce-or-
  // remove target. What it claimed is now covered by members that are real:
  // `IObjectQLEngine.transaction(cb)` in-process, the metadata protocol's
  // `batchData` with `options.atomic` for a batch over one object, and
  // `POST {basePath}/batch` on the wire.

  /**
   * Execute raw command (Escape hatch)
   */
  execute?(command: any, options?: Record<string, any>): Promise<any>;

  /**
   * Driver registry — optional: only engines that own a named-driver registry.
   *
   * [#4251] Declared because the binding is evidenced, not to fill the table:
   * ObjectQL implements both (`packages/objectql/src/engine.ts`, the `drivers`
   * map), and DefaultDatasourcePlugin reads them to re-register the default
   * driver as a `driver.<name>` kernel service — the surface `os migrate`
   * (SQL_DRIVER_SERVICES) and serve's storage detection locate drivers
   * through. Optional because `IDataEngine` is also satisfied by engines with
   * no such registry (test fakes, remote/virtual engines); callers probe with
   * `?.`, which is what the runtime caller already did while typed `any`.
   */
  getDefaultDriverName?(): string | undefined;
  getDriverByName?(name: string): IDataDriver | undefined;

  /**
   * Introspect a datasource's live remote schema (ADR-0015): resolve the
   * driver registered under `datasource` and delegate to its
   * `introspectSchema()` capability. Implementations throw when the
   * datasource has no registered driver, or its driver does not offer
   * introspection — absence is answered with a named error, never a guess.
   *
   * Optional for the same reason as the registry pair above: only an engine
   * that owns a named-driver registry can resolve a datasource to a driver;
   * test fakes and remote/virtual engines simply omit it.
   *
   * [#11493] Declared because the binding is evidenced, exactly as [#4251]
   * asks: ObjectQL has implemented this method since ADR-0015, and the
   * external-datasource service reads it off the `'data'` service — while
   * this contract stayed silent, that consumer had to re-declare a private
   * structural engine type to recover the spec return type from the
   * implementation's untyped `Promise`. The return type is the spec's ONE
   * introspection shape ({@link IntrospectedSchema}), the same contract
   * #11381 put on `DatasourceDriverHandle.introspectSchema` — this member
   * extends that ruling (#11123's population/channel argument) to the
   * engine-registration seam, so both roads into the runtime read now meet
   * a compiler.
   */
  introspectDatasource?(datasource: string): Promise<IntrospectedSchema>;

  /**
   * Which datasource is `objectName` BOUND to — the EFFECTIVE one, resolved
   * through the same five steps the engine's own query routing walks
   * (explicit `object.datasource` → `datasourceMapping` rules → the ADR-0057
   * §3.6 lifecycle split → the owning package's `defaultDatasource` → the
   * deployment default), computed as a NAME and without taking a driver.
   *
   * `undefined` means nothing binds the object anywhere and it rides the
   * deployment's default driver — deliberately NOT the string `'default'`,
   * because `ObjectSchema.datasource` carries `.default('default')` and in
   * the engine that value means "no explicit binding, keep looking", never
   * "the primary DB" (#5288: a diagnostic built on the declared value named
   * a database the rows were not in). Callers that need the default driver's
   * name have {@link getDefaultDriverName}. Implementations never throw here:
   * a binding whose datasource has no registered driver is still this
   * object's datasource, and a naming probe must be able to report the name
   * that is broken.
   *
   * Optional for the same reason as the registry pair above: only an engine
   * that owns datasource routing can answer; test fakes and remote/virtual
   * engines simply omit it, and callers probe with `?.`.
   *
   * [commit 8425c17cc] Declared under the [#4251]/[#11493] evidence bar, per the
   * 2026-08-25 maintainer ruling on #11833 (fork 1, option A): ObjectQL has
   * implemented this method since #5288, and `service-analytics` reads it
   * off the data engine for datasource-capability tiering — while this
   * contract stayed silent, that consumer had to carry a private structural
   * `DataEngineLike` re-declaration to name the member at all.
   */
  resolveEffectiveDatasource?(objectName: string): string | undefined;

  /**
   * Resolve the storage driver backing `objectName` — the public face of the
   * engine's internal per-operation driver routing, answering `undefined`
   * (instead of throwing) when no driver is available.
   *
   * Optional exactly like {@link getDriverByName}: only an engine that owns a
   * named-driver registry can resolve an object to a driver.
   *
   * [commit 8425c17cc] Declared under the same evidence bar, per the same #11833
   * ruling (fork 1, option A): ObjectQL implements it, and three packages
   * already consume it cross-package through structural re-declarations or
   * `any` — `service-analytics` (ADR-0053 temporal storage-form coercion,
   * via a local `getDriverForObject?` returning a picked temporal surface),
   * `metadata-protocol` (the partial-index probe's driver-ownership read),
   * and `plugin-audit` (schema-sync driver probe). Consumers that need only
   * a slice of the driver keep narrowing the RETURN at the call site
   * (`Pick<IDataDriver, …>` admits the full contract value); what this
   * member ends is each of them re-inventing the MEMBER.
   */
  getDriverForObject?(objectName: string): IDataDriver | undefined;

  /**
   * Datasource lifecycle writes — optional: only engines that own a
   * datasource registry (the same population as the driver-registry pair
   * above). All three are consumed today by `service-datasource`'s
   * `DatasourceConnectionService`, which drives the engine through the
   * `'data'` slot and, until commit 8425c17cc, could name these members only through
   * its consumer-local structural `ConnectionEngineLike` re-declaration —
   * the third such type the #11833 sweep measured, adjudicated onto
   * the contract by the 2026-08-25 ruling's item 4.
   *
   * Register a datasource *definition* (ADR-0015) — the declarative
   * {@link EngineDatasourceDef}: `schemaMode` + `external.allowWrites` so the
   * engine's write gate can enforce external-datasource ownership, and
   * `external.credentialsRef` so {@link listDatasourceDefs} can hand a
   * credentials sweep the handle a code-declared datasource holds ([#12805]
   * — the engine accepts and retains the reference since #12758; before
   * this catch-up a caller typed against THIS contract was refused with
   * TS2353 for a value the runtime keeps). Distinct from registering a live
   * driver connection. Safe to call repeatedly; last write wins, except an
   * absent `driver` keeps the id stored before it (see
   * {@link EngineDatasourceDef.driver}).
   */
  registerDatasourceDef?(def: EngineDatasourceDef): void;

  /**
   * Every datasource DEFINITION this engine holds — from BOTH entry routes,
   * {@link registerDatasourceDef} and the engine's package-manifest install
   * path. The read-back of the same registry the member above writes, so it
   * shares that member's population ("only engines that own a datasource
   * registry answer") and its optionality — the fourth member of the
   * lifecycle family the 2026-08-25 ruling's item 4 adjudicated onto this
   * contract, declared under the same [#4251]/[#11493] evidence bar
   * ([#12805]: implemented on `ObjectQL` since #12758, and the #12804
   * `sys_secret` reference sweep is the consumer that otherwise must name
   * the engine class concretely or re-declare the member structurally).
   *
   * Exists because a datasource declared IN CODE never reaches the metadata
   * store, so a `sys_secret` reference sweep reading `sys_metadata` alone
   * cannot see the handle such a datasource holds at
   * `external.credentialsRef` and must be handed the list by the engine.
   * Implementations answer UNFILTERED (every definition, whatever its
   * `schemaMode`, with or without a reference — `credentialsRef` is valid on
   * a managed datasource too, #8153) and answer FRESH copies: a reader must
   * not be able to reach through this accessor and mutate the write gate's
   * own input. Each entry carries the definition's stored `driver` id, and
   * omits the key for a definition that never named one (see
   * {@link EngineDatasourceDef.driver}).
   */
  listDatasourceDefs?(): EngineDatasourceDef[];

  /**
   * Record that a **declared** datasource has no live driver, and why
   * (framework#3828): `'blocked'` — the host's connect policy refused it;
   * `'failed'` — the connect failed while the operator opted into a degraded
   * boot. Without this record the engine cannot distinguish either case from
   * a misspelled datasource name, and answers all three with the same bare
   * "is not registered". `publicDetail` is the only part safe to echo to an
   * end user; the operator-facing cause stays in logs and the admin surface.
   */
  markDatasourceUnavailable?(info: {
    name: string;
    kind: 'blocked' | 'failed';
    publicDetail?: string;
  }): void;

  /**
   * Drop a previous {@link markDatasourceUnavailable} record (successful
   * (re)connect, or pool removal).
   */
  clearDatasourceUnavailable?(name: string): void;

  /**
   * Sync ONE object's physical storage on demand — create/alter its
   * table, or for a federated (external) object register its DDL-free read
   * metadata (ADR-0015 §18) so remote-table/column mapping and coercion
   * exist for queries. Boot-time schema sync runs once at startup, so an
   * object that becomes live later — a published draft, or an object bound
   * to a datasource whose driver connects after boot — has a registry entry
   * but no physical mapping until this is called. Idempotent: implementations
   * only create what is absent (and alter to add new columns).
   *
   * Optional for the same reason as the lifecycle trio above: only an
   * engine that owns drivers and DDL can answer; test doubles and
   * remote/virtual engines omit it, and callers probe
   * (`engine.syncObjectSchema?.(name)` / `typeof === 'function'`).
   *
   * [#12482] Declared under the [#4251]/[#11493] evidence bar, per the
   * 2026-08-25 #11833 ruling's item-4 precedent as executed by commit 8425c17cc —
   * the member that sweep's `ConnectionEngineLike` inventory left "not verified", verified now:
   * ObjectQL has implemented it since the ADR-0015 federation work, and
   * two service packages already consume it cross-package, each through
   * consumer-local structural recovery. `service-datasource`'s
   * `DatasourceConnectionService` declares it on its `ConnectionEngineLike`
   * re-declaration and calls it per bound external object after connect;
   * `service-messaging`'s system-table provisioning reached it through an
   * `as unknown as` cast whose own comment recorded that the member "lives
   * on the concrete ObjectQL engine, not the contract" — the #4251 shape
   * exactly: producer meets no compiler, drift lands silently in two
   * consumers.
   */
  syncObjectSchema?(objectName: string): Promise<void>;
}
