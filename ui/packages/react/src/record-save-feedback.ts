/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * record-save-feedback — the ONE toast of a record save
 * (objectstack-ai/objectstack#27999).
 *
 * A write that succeeds with advisory `warnings` reaches the user through two
 * doors: the write-warning channel (`app-shell`'s `emitWriteWarning`, fed by
 * the adapter's write-warning event) and the save surface's own record-named
 * success toast. While a save surface is open it CLAIMS the warnings of the
 * write it makes ({@link claimAnswerWarnings}); the channel parks them on that
 * claim ({@link parkAnswerWarnings}) instead of raising its own toast, and the
 * surface's toast carries them ({@link toastRecordSave}). The answer's
 * `notice` — the one message a hook on the write set for the person who made
 * it (objectstack-ai/objectstack#28000) — rides the same claim, so a save
 * still raises one toast (objectstack-ai/objectstack#28252).
 *
 * It lives here, below every save surface — `app-shell`'s record page and
 * record dialogs, and `plugin-form`'s `object-form` drawer and modal — so
 * there is one claim registry and one matching rule for all of them
 * (objectstack-ai/objectstack#28216). Like `data-invalidation`, it renders
 * nothing: the caller owns the toast sink.
 */

/**
 * The part of a write-warning event the claim reads. `@object-ui/data-objectstack`'s
 * `WriteWarningEvent` satisfies it structurally; this package sits below that
 * one and cannot import it.
 */
export interface AnswerWarningsEvent {
  operation: 'create' | 'update';
  resource: string;
  id?: string | number;
  warnings?: readonly { message?: string }[];
  notice?: string;
}

/**
 * The writes a record save surface reports itself: the record form an open
 * overlay or page saves. An update names the record it writes; a create's
 * record id is only known from its answer.
 */
export interface AnswerWarningScope {
  operation: AnswerWarningsEvent['operation'];
  resource: string;
  id?: string | number;
}

/**
 * What a record save's answer tells the person beyond "saved": its advisory
 * warning messages, distinct, and the notice a hook set, if any.
 */
export interface RecordSaveFeedback {
  warnings: string[];
  notice?: string;
}

/** A record save surface's hold on the answer warnings of its own write. */
export interface AnswerWarningClaim {
  /**
   * The answer feedback of the write that answered `saved`, removed from the
   * claim: its distinct warning messages and its notice (the last one parked
   * wins, as the last `onNotice` call does on the server). Every other event
   * the claim parked is shown on the channel's own toast at once, so a write
   * the surface did not make keeps the toast it always had.
   */
  take(saved: unknown): RecordSaveFeedback;
  /** Close the claim; whatever it still parks is shown on the channel's toast. */
  release(): void;
}

/** The write answer's advisory `warnings`, one entry per distinct message. */
export function answerWarningLines(ev: AnswerWarningsEvent): string[] {
  const messages: string[] = [];
  for (const w of ev.warnings ?? []) {
    if (w.message && !messages.includes(w.message)) messages.push(w.message);
  }
  return messages;
}

interface ParkedAnswerWarnings {
  ev: AnswerWarningsEvent;
  show: () => void;
}

interface ClaimEntry {
  scope: AnswerWarningScope;
  parked: ParkedAnswerWarnings[];
}

/** Open claims per adapter, keyed on {@link adapterIdentity}. */
const CLAIMS = new WeakMap<object, Set<ClaimEntry>>();

/** The property an adapter's identity is kept under. */
const ADAPTER_IDENTITY = Symbol('record-save-feedback.adapter-identity');

/**
 * The one identity of an adapter and of every wrapper that forwards to it.
 *
 * The write-warning channel parks on the adapter it subscribed to, while a
 * save surface claims on the adapter it was handed, and hosts hand over
 * wrappers: the console re-routes an approval request's reads
 * (`routeApprovalRecordReads`), and draft previews do the same. Keyed on the
 * object itself, such a claim was never found, so the notice of the save came
 * up on a toast of its own (objectstack-ai/objectstack#45421).
 *
 * So the identity is an object kept on the adapter and read THROUGH it: a
 * forwarding `Proxy` answers the wrapped adapter's own, whichever of the two
 * is asked first, and no wrapper has to register itself. The property is
 * neither enumerable nor writable, so a copy or a comparison of the adapter
 * never sees it. An adapter that takes no new property is its own identity.
 */
function adapterIdentity(adapter: object): object {
  const kept = (): unknown => (adapter as { [ADAPTER_IDENTITY]?: unknown })[ADAPTER_IDENTITY];
  if (kept() === undefined) Reflect.defineProperty(adapter, ADAPTER_IDENTITY, { value: {}, configurable: true });
  const identity = kept();
  return typeof identity === 'object' && identity !== null ? identity : adapter;
}

const sameId = (a: unknown, b: unknown): boolean =>
  a === undefined || a === null ? b === undefined || b === null : String(a) === String(b);

function matchingClaim(adapter: object, ev: AnswerWarningsEvent): ClaimEntry | undefined {
  for (const entry of CLAIMS.get(adapterIdentity(adapter)) ?? []) {
    const { scope } = entry;
    if (scope.operation !== ev.operation || scope.resource !== ev.resource) continue;
    if (scope.operation === 'update' && !sameId(scope.id, ev.id)) continue;
    return entry;
  }
  return undefined;
}

/**
 * The write-warning channel's side: park `ev`'s answer warnings on the open
 * claim that names it, with `show` as the channel's own toast for them should
 * the claim hand them back. True when a claim took them, so the channel stays
 * quiet; false when none names the write, so the channel toasts as it always
 * did.
 *
 * Call it SYNCHRONOUSLY when the event arrives: the adapter emits the event
 * inside the write, before the write's promise settles, so the claim holds
 * the warnings by the time the surface's success handler runs.
 */
export function parkAnswerWarnings(adapter: object, ev: AnswerWarningsEvent, show: () => void): boolean {
  const claim = matchingClaim(adapter, ev);
  if (!claim) return false;
  claim.parked.push({ ev, show });
  return true;
}

/**
 * Claim the answer warnings of the writes `scope` names on `adapter`, for as
 * long as the surface that will report them is open. `adapter` may be a
 * wrapper that forwards to the one the channel subscribed to
 * ({@link adapterIdentity}). The surface reads its
 * write's warnings with {@link AnswerWarningClaim.take} when the save succeeds
 * and closes the claim with {@link AnswerWarningClaim.release} when it closes;
 * no parked warning is dropped by either.
 */
export function claimAnswerWarnings(adapter: object, scope: AnswerWarningScope): AnswerWarningClaim {
  const entry: ClaimEntry = { scope, parked: [] };
  const identity = adapterIdentity(adapter);
  let open = CLAIMS.get(identity);
  if (!open) CLAIMS.set(identity, (open = new Set()));
  open.add(entry);
  const showAll = (list: ParkedAnswerWarnings[]) => {
    for (const p of list) p.show();
  };
  return {
    take(saved) {
      const record = saved && typeof saved === 'object' ? (saved as { id?: unknown; _id?: unknown }) : undefined;
      const savedId = record?.id ?? record?._id;
      // An update's parked events already name its record; a create's are its
      // own only when the answer's record id is the saved record's.
      const own = entry.parked.filter((p) => scope.operation === 'update' || sameId(p.ev.id, savedId));
      const others = entry.parked.filter((p) => !own.includes(p));
      entry.parked = [];
      showAll(others);
      const feedback: RecordSaveFeedback = { warnings: [] };
      for (const p of own) {
        for (const m of answerWarningLines(p.ev)) if (!feedback.warnings.includes(m)) feedback.warnings.push(m);
        if (p.ev.notice) feedback.notice = p.ev.notice;
      }
      return feedback;
    },
    release() {
      open?.delete(entry);
      const left = entry.parked;
      entry.parked = [];
      showAll(left);
    },
  };
}

/** A button on a record save toast, such as the save's Undo. */
export interface RecordSaveToastAction {
  label: string;
  onClick: () => void;
}

/** Where a record save toast goes. Structurally satisfied by sonner's `toast`. */
export interface RecordSaveSink {
  success(title: string, options?: { description?: string; action?: RecordSaveToastAction }): void;
  warning(title: string, options?: { description?: string; action?: RecordSaveToastAction }): void;
}

/**
 * The one toast of a record save: the surface's record-named message as its
 * title, and under it the write's notice and then its advisory warnings, one
 * per line. Any warning puts it on the warning variant; a notice alone keeps
 * it a success, because a notice reports an outcome, never a problem.
 * `action` is a button the toast carries whichever variant it takes (a list
 * cell save's Undo, objectstack#35685).
 */
export function toastRecordSave(
  sink: RecordSaveSink,
  message: string,
  feedback: Partial<RecordSaveFeedback> = {},
  action?: RecordSaveToastAction,
): void {
  const warnings = feedback.warnings ?? [];
  const lines = feedback.notice ? [feedback.notice, ...warnings] : [...warnings];
  const options: { description?: string; action?: RecordSaveToastAction } = {};
  if (lines.length > 0) options.description = lines.join('\n');
  if (action) options.action = action;
  const hasOptions = options.description !== undefined || options.action !== undefined;
  if (warnings.length > 0) sink.warning(message, options);
  else if (hasOptions) sink.success(message, options);
  else sink.success(message);
}
