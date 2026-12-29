/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Is THIS record editable by the current user? (objectstack#3821)
 *
 * Object-level permissions can't answer that. A record shared read-only via a
 * sharing rule sits inside an object the user may otherwise create and edit
 * freely — so the header offered a primary "Edit" CTA that opened the form, let
 * the user retype a field, and only then bounced with a 403. The server is the
 * authority (the framework's ADR-0124 D1 — server enforces, client is
 * courtesy) and stays so; this is the courtesy check that stops the UI from
 * inviting a write it knows will fail.
 *
 * The answer comes from the explain engine's record-grained verdict
 * (`POST /api/v1/security/explain` with a `recordId`, ADR-0090 D6 / ADR-0095
 * C2) — the same pipeline the enforcement middleware runs, so the button and
 * the server can't disagree. Explaining ONESELF needs no special permission;
 * only explaining another principal does.
 *
 * **Fail-open on every uncertainty** — no answer yet, a non-OK response, a
 * deployment without `@objectstack/plugin-security` (501), a split SPA origin
 * where the cookie doesn't reach the API: the button stays enabled and the
 * server does its job. A permission hint must never be the reason a permitted
 * user cannot act.
 *
 * The probe rides the host's AUTHENTICATED fetch (`SchemaRendererProvider`'s
 * `apiFetch`), not the bare
 * global one. A bearer-token session carries its credential in the
 * `Authorization` header, not a cookie, so `credentials: 'include'` alone made
 * every probe 401 on a perfectly valid admin session — the verdict then always
 * failed open and this hook was dead weight in exactly the deployments it was
 * written for (framework#3923 ②). Cookies stay on for cookie-session hosts.
 */
import * as React from 'react';
import {
  SchemaRendererContext,
  dataChangeMatches,
  subscribeDataChanges,
  useDataInvalidation,
  type DataChange,
} from '@object-ui/react';
import { usePermissions } from '@object-ui/permissions';

/**
 * Cache keyed by `[principal, object, recordId, operation]` so revisiting a
 * record is free — and so a verdict is only ever reused for the principal it
 * was computed FOR (objectui#10107).
 *
 * The principal used to be absent from the key, and this map lives at module
 * scope, so it outlives every unmount for the life of the tab. Signing out does
 * not end that life: `AuthProvider.signOut` never reloads the page (it purges
 * the per-tab storage caches by hand precisely because it does not), and this
 * map was not among what it purged. So the next principal to sign in in the
 * same tab was answered from the previous principal's verdicts — and answered
 * SYNCHRONOUSLY, as the initial state below, so no probe was sent and no later
 * answer could correct it.
 *
 * Both fail directions were reachable, and the second is the worse one:
 *
 *  - a `false` computed for someone else hid Edit from a user who holds a
 *    record-level `edit` share, for the rest of the tab's life, while `PATCH`
 *    on that record succeeded;
 *  - a `true` computed for a privileged principal offered Edit to one holding
 *    no grant — the UI inviting a write the server refuses.
 *
 * The key is an array rather than a delimited string so that no user id can
 * spell another key by containing the delimiter, and so "principal unknown"
 * (`null`) is a value of its own rather than a reserved word a user id could
 * collide with.
 *
 * A verdict is also only reused until the record it answers CHANGES
 * (objectui#10184) — see {@link forgetChangedRecords}.
 */
const verdictCache = new Map<string, boolean>();

/** What a {@link verdictCache} key spells, in order. */
type VerdictKey = [principal: string | null, object: string, recordId: string, operation: RecordOperation];

/**
 * A probe on its way to the explain engine, and the records a data change has
 * staled since it left. An answer computed before the change answers a
 * question this hook is no longer asking, so it is neither cached nor shown.
 * Without this, a probe in flight when its record changed would write the
 * pre-change verdict back into the map right after the change cleared it.
 */
interface InFlightProbe {
  readonly object: string;
  readonly recordIds: readonly string[];
  readonly staled: Set<string>;
  /**
   * True when this probe is the RE-CHECK a data change asked for: it was sent
   * for a key {@link recheckDue} held, so it left after that change was
   * announced (objectui#13341). See {@link forgetChangedRecords}.
   */
  readonly recheck: boolean;
}

const inFlight = new Set<InFlightProbe>();

/**
 * Keys whose answer a data change dropped — a finished verdict forgotten, or a
 * question staled on the wire — and that nobody has asked since
 * (objectui#13341). The next ask of such a key is a RE-CHECK, and a re-check
 * is what a further announcement of the change joins instead of staling.
 */
const recheckDue = new Set<string>();

/**
 * A question still on its way to the explain engine, by the same key as
 * {@link verdictCache} (objectui#11699).
 *
 * The cache only holds FINISHED answers, so every mount that asked while the
 * first answer was still on the wire sent its own `POST`. A record page asks
 * each question from two hosts at once — the page header (app-shell's
 * `RecordDetailView`) and `record:details`' `DetailView` — so one open sent
 * every question twice. Now the first asker sends it and every asker that
 * arrives before it settles waits on the same answer.
 *
 * `answer` is the verdict, or `undefined` for every fail-open outcome
 * (non-OK, no record verdict, a network failure) and for a probe the record
 * changed under. The entry is dropped when it settles, and also the moment a
 * data change stales it (see {@link forgetChangedRecords}) or the principal
 * changes (see {@link retainForPrincipal}), so a question asked after either
 * is asked again rather than joined to an answer about the world before it.
 *
 * The first asker's fetch channel carries the question for everyone who
 * shares it. The question itself names no principal — the server answers for
 * the session on the request — so the channel does not change the question;
 * a channel that fails fails open, as it would have for that asker alone.
 */
interface PendingVerdict {
  readonly probe: InFlightProbe;
  readonly answer: Promise<boolean | undefined>;
}

const pendingVerdicts = new Map<string, PendingVerdict>();

/**
 * Drop every verdict a data change has made stale (objectui#10184).
 *
 * The verdict is a fact about the record as well as about the principal:
 * moving `owner_id`, or any write the server's sharing rules read, can turn a
 * `false` into a `true` or the reverse for the SAME principal. Keyed on the
 * principal alone, the map kept answering from before the change — the
 * record's own owner re-opening the page in the same tab after taking
 * ownership was still told no, and a principal who had just given a record
 * away was still offered Edit on it.
 *
 * So the map listens to the data-invalidation bus the writers already
 * announce on, and forgets exactly what a change stales, by the bus's OWN
 * matching rule (`dataChangeMatches`): a record-scoped change drops that
 * record's entries, every operation; an object-scoped change drops the
 * object's; `'*'` drops everything. A mounted hook then asks again through
 * {@link useDataInvalidation} — a refetch in place, never a remount
 * (AGENTS.md #8). The map only ever holds the current principal's entries
 * (see {@link retainForPrincipal}), so this clears the affected record for
 * that principal and for no one else.
 *
 * **One re-check per change, however often it is announced (objectui#13341).**
 * One write commonly reaches the bus more than once: the console's
 * `useMutationInvalidationBridge` announces every `DataSource` write, and the
 * host that made it announces it again (an action's `refreshAfter`, an
 * undoable update, a list's own-write notice). When the second announcement
 * landed after the re-check had gone out, it staled that re-check and a second
 * one went out — two requests per question for one save, and one more for
 * every further announcement. Every announcement is made AFTER its write
 * completed (the bridge on the write's response, a host after awaiting it), so
 * a re-check sent after the first one already answers about the record after
 * that write. An announcement that arrives while the re-check is on the wire
 * therefore joins it ({@link InFlightProbe.recheck}); a question that was
 * already on the wire BEFORE the first announcement is still staled and asked
 * again, so a save is followed by exactly one fresh request per question.
 *
 * ⚠️ What this does NOT make fresh. Each is a limit of the channel, not an
 * oversight, and none is papered over with a lifetime constant:
 *
 *  - The bus carries writes THIS tab announces: every write through the
 *    host's `DataSource` (via `useMutationInvalidationBridge`), plus the
 *    manual `notifyDataChanged` calls of writes that bypass it. A grant or a
 *    revocation made in another tab, by another user, or by the server on its
 *    own is never announced here, so it lands on the next page load. (Accepted
 *    when this route was ruled, objectui#10107 ACCEPT.)
 *  - A change is named by the object that was WRITTEN. A grant stored as a
 *    row of a different object — a record-share row, a permission-set
 *    assignment — is announced, when it is announced at all, against THAT
 *    object and not against the record it grants, so it does not match this
 *    record's entries either, and it too lands on the next page load.
 *  - An announcement names no write, so a SECOND, distinct write to the record
 *    that this tab completes while the re-check is on the wire cannot be told
 *    from the first write announced again, and joins the re-check too. Its
 *    effect on the verdict lands on the record's next change or the next page
 *    load. An announcement that arrives after the re-check has answered drops
 *    that answer and asks again, as before.
 *
 * Module scope on purpose, like the map it guards: an entry must be dropped
 * even while no hook is mounted to hear the change, or the next mount would
 * adopt it synchronously as its initial state.
 */
function forgetChangedRecords(change: DataChange): void {
  for (const key of Array.from(verdictCache.keys())) {
    const [, object, recordId] = JSON.parse(key) as VerdictKey;
    if (dataChangeMatches(change, object, recordId)) {
      verdictCache.delete(key);
      recheckDue.add(key);
    }
  }
  for (const probe of inFlight) {
    // [objectui#13341] A re-check already on the wire left AFTER the change
    // that asked for it was announced, so it already answers about the record
    // after that write; a further announcement joins it rather than staling it.
    if (probe.recheck) continue;
    for (const id of probe.recordIds) {
      if (dataChangeMatches(change, probe.object, id)) probe.staled.add(id);
    }
  }
  // A staled probe answers nobody, so nobody may join it (objectui#11699):
  // the asker re-running on this change must send a fresh question — and that
  // question is the key's re-check (objectui#13341).
  for (const [key, pending] of Array.from(pendingVerdicts)) {
    if (pending.probe.staled.size > 0) {
      pendingVerdicts.delete(key);
      recheckDue.add(key);
    }
  }
}

subscribeDataChanges(forgetChangedRecords);

/**
 * The principal every live entry in {@link verdictCache} was computed for.
 *
 * The key alone already makes another principal's entry unreachable. This adds
 * the half a key cannot express: entries written while the client did not yet
 * know who it was (a provider mounted but `/me/permissions` still in flight
 * publishes `userId: null`) are keyed `null`, and a LATER unknown window — the
 * one between a sign-out and the next sign-in in the same tab — would key to
 * that same `null`. Dropping the map whenever the client's notion of the
 * principal changes means no entry can ever span such a change, which is the
 * property `purgeSignedOutClientCaches` gives the storage-backed caches.
 *
 * `undefined` is "nothing observed yet" and is distinct from a `null`
 * principal, so the first observation does not count as a change.
 */
let cachedPrincipal: string | null | undefined;

/** Drop everything if the acting principal is not the one the map was built for. */
function retainForPrincipal(principal: string | null): void {
  if (cachedPrincipal !== undefined && cachedPrincipal !== principal) {
    verdictCache.clear();
    // Nor may an unanswered question span the change (objectui#11699).
    pendingVerdicts.clear();
    recheckDue.clear();
  }
  cachedPrincipal = principal;
}

/**
 * Ask the explain engine one question, or join the ask already on the wire
 * for the same key (objectui#11699). A boolean verdict is written to
 * {@link verdictCache} once, by the ask itself, for every asker sharing it.
 */
function askVerdict(
  key: string,
  objectName: string,
  recordId: string,
  operation: RecordOperation,
  apiFetch: typeof fetch | undefined,
): Promise<boolean | undefined> {
  const pending = pendingVerdicts.get(key);
  if (pending) return pending.answer;
  return startVerdict(key, objectName, recordId, async () => {
    const doFetch = apiFetch ?? fetch;
    const res = await doFetch('/api/v1/security/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ object: objectName, operation, recordId }),
    });
    if (!res.ok) return undefined; // 401 / 403 / 501 → fail open
    return res.json();
  });
}

/**
 * Put one question on the wire as {@link pendingVerdicts}' entry for `key`:
 * `readDecision` yields the explain engine's decision (or `undefined` for no
 * answer), and its record verdict is cached for every asker sharing it.
 */
function startVerdict(
  key: string,
  objectName: string,
  recordId: string,
  readDecision: () => Promise<unknown>,
): Promise<boolean | undefined> {
  const probe: InFlightProbe = {
    object: objectName,
    recordIds: [recordId],
    staled: new Set(),
    // `delete` answers whether the key was due, and clears it either way.
    recheck: recheckDue.delete(key),
  };
  inFlight.add(probe);
  const answer = (async (): Promise<boolean | undefined> => {
    try {
      const decision = (await readDecision()) as
        | { allowed?: unknown; record?: { visible?: unknown } }
        | undefined;
      const visible = decision?.record?.visible;
      const allowed = decision?.allowed;
      if (typeof visible !== 'boolean') return undefined; // no record verdict → fail open
      // The server admits a by-id write only when `allowed` holds too: it also
      // folds in session-level refusals (an on-behalf-of session whose
      // delegator is gone) that `record.visible` does not. So a definite allow
      // is the conjunction, and `visible` with no `allowed` is no answer.
      if (visible && typeof allowed !== 'boolean') return undefined;
      const verdict = visible && allowed === true;
      if (probe.staled.size > 0) return undefined; // asked before the record changed → not an answer
      verdictCache.set(key, verdict);
      return verdict;
    } catch {
      return undefined; // network/parse failure → fail open
    } finally {
      inFlight.delete(probe);
    }
  })();
  const entry: PendingVerdict = { probe, answer };
  pendingVerdicts.set(key, entry);
  const settle = () => {
    if (pendingVerdicts.get(key) === entry) pendingVerdicts.delete(key);
  };
  answer.then(settle, settle);
  return answer;
}

/**
 * The record-grained operations this hook asks about. `transfer` is the
 * Change Owner action's permission half (objectstack#35403): the explain
 * engine's verdict for a change of the record's owner — edit on the record and
 * the transfer grant (`allowTransfer`, or `modifyAllRecords`). A caller that
 * offers Change Owner reads it three-state ({@link useRecordVerdict}) and
 * offers the action only on a definite `true`.
 */
export type RecordOperation = 'update' | 'delete' | 'transfer';

/**
 * objectstack#27627 — the record page's ONE read (`DataSource.getRecordPage`)
 * answered this question alongside the record, so the page hands its answer
 * here as the question's read on the wire, before any asker's effect runs. An
 * asker that arrives while it is out joins it; its answer is cached exactly as
 * {@link askVerdict}'s, and staled by a data change exactly as that read is.
 *
 * `decision` resolves with the explain engine's decision for this record and
 * operation (the body `POST /security/explain` answers), or with `undefined`
 * when the payload carries none for it — a refused part, which fails open as
 * a refused read does. A question already answered or already on the wire is
 * left as it is.
 */
export function seedRecordVerdict(
  principal: string | null,
  objectName: string,
  recordId: string,
  operation: RecordOperation,
  decision: Promise<unknown>,
): void {
  retainForPrincipal(principal);
  const key = JSON.stringify([principal, objectName, recordId, operation] satisfies VerdictKey);
  if (verdictCache.has(key) || pendingVerdicts.has(key)) return;
  void startVerdict(key, objectName, recordId, () => decision);
}

/**
 * objectstack#41788 — what {@link useRecordEditable} answers, when its caller
 * passes `'checking'`, while the question is still on its way to the explain
 * engine for the first time: not yet an answer, and not an uncertainty to fail
 * open on. A header draws the affordance disabled, with a reason, until the
 * verdict arrives, so it is never offered and then withdrawn.
 */
export type RecordVerdictChecking = 'checking';

export function useRecordEditable(
  objectName: string | undefined,
  recordId: string | undefined,
  operation?: RecordOperation,
  enabled?: boolean,
): boolean;
/**
 * The same answer, except while the question is on the wire for the first
 * time: `'checking'` then ({@link RecordVerdictChecking}). Every other
 * uncertainty still fails open, and so does a re-check a data change asked
 * once the key was answered.
 */
export function useRecordEditable(
  objectName: string | undefined,
  recordId: string | undefined,
  operation: RecordOperation,
  enabled: boolean,
  whileAsking: RecordVerdictChecking,
): boolean | RecordVerdictChecking;
export function useRecordEditable(
  objectName: string | undefined,
  recordId: string | undefined,
  operation: RecordOperation = 'update',
  enabled = true,
  whileAsking?: RecordVerdictChecking,
): boolean | RecordVerdictChecking {
  const { verdict, asking } = useRecordVerdictState(objectName, recordId, operation, enabled);
  if (asking && whileAsking) return whileAsking;
  // Fail-open: every uncertainty — not asked, not answered yet, answered
  // nothing usable — reads as allowed, and the server does its job.
  return verdict ?? true;
}

/**
 * The same verdict as {@link useRecordEditable}, THREE-STATE (objectstack#36075):
 * `true` or `false` once the explain engine has answered for this principal and
 * record, `undefined` while it has not — not asked (`enabled` false, no
 * object or record), not answered yet, or answered nothing usable (non-OK,
 * no record verdict, a network failure). Same cache, same in-flight sharing,
 * same staling by a data change; only the uncertainty is left to the caller.
 *
 * For an affordance that must not be offered on a guess: the comment panel
 * offers Edit and Delete on OTHER people's comments only on a definite `true`
 * (the server admits a parent record editor there), where failing open would
 * invite every member to a write the server refuses.
 */
export function useRecordVerdict(
  objectName: string | undefined,
  recordId: string | undefined,
  operation: RecordOperation = 'update',
  enabled = true,
): boolean | undefined {
  return useRecordVerdictState(objectName, recordId, operation, enabled).verdict;
}

/**
 * {@link useRecordVerdict}'s verdict, and whether its question is on the wire
 * for the FIRST time (`asking`, objectstack#41788): asked (enabled, an object
 * and a record), and no answer has settled for this key since it was asked —
 * not a verdict, nor one of the fail-open outcomes. A re-check a data change
 * asks of an answered key is not `asking`: the key was answered, and holds the
 * fail-open reading while it is asked again, as before.
 */
function useRecordVerdictState(
  objectName: string | undefined,
  recordId: string | undefined,
  operation: RecordOperation,
  enabled: boolean,
): { verdict: boolean | undefined; asking: boolean } {
  // [objectui#5683] The acting user, or `null` when the client has no answer —
  // a standalone embed with no provider, an anonymous session, or a load still
  // in flight. `usePermissions()` degrades to the no-provider value rather than
  // throwing, so this stays safe on the standalone `detail:view` embed the
  // context read below is written for. This is NOT a second permission source:
  // the verdict still comes from the explain engine alone. It is the identity
  // that verdict belongs to.
  const principal = usePermissions().userId;
  const key =
    objectName && recordId
      ? JSON.stringify([principal, objectName, recordId, operation] satisfies VerdictKey)
      : '';
  // [objectui#10184] Bumps when a change announced on the bus stales THIS
  // record (the same match `forgetChangedRecords` drops its entries by), so a
  // mounted header asks again in place.
  const invalidationNonce = useDataInvalidation(objectName, recordId);
  const [verdict, setVerdict] = React.useState<boolean | undefined>(() =>
    key && verdictCache.has(key) ? verdictCache.get(key)! : undefined,
  );
  // The key whose question has settled at least once, answered or not.
  const [settledKey, setSettledKey] = React.useState<string | null>(() =>
    key && verdictCache.has(key) ? key : null,
  );
  // Read the context directly (not `useSchemaContext`, which throws when no
  // provider is mounted): a standalone `detail:view` embed has no host fetch
  // and must still degrade to the global one rather than crash the render.
  const apiFetch = React.useContext(SchemaRendererContext)?.apiFetch;

  React.useEffect(() => {
    retainForPrincipal(principal);
    if (!enabled || !objectName || !recordId) {
      setVerdict(undefined);
      return;
    }
    if (verdictCache.has(key)) {
      setVerdict(verdictCache.get(key)!);
      setSettledKey(key);
      return;
    }
    // No answer for THIS key yet. Whatever is on screen was computed for a
    // different key — another record, another operation, or (objectui#10107)
    // another principal — or for this key before the record changed
    // (objectui#10184), and holding it across the round trip is the same
    // reuse the cache now forbids, just without the map. Unanswered.
    setVerdict(undefined);
    let cancelled = false;
    // Asked once per key however many mounts ask it at once (objectui#11699).
    void askVerdict(key, objectName, recordId, operation, apiFetch).then((answer) => {
      if (cancelled) return;
      if (answer !== undefined) setVerdict(answer);
      setSettledKey(key);
    });
    return () => {
      cancelled = true;
    };
  }, [key, principal, objectName, recordId, operation, enabled, apiFetch, invalidationNonce]);

  const asking = enabled && !!objectName && !!recordId && verdict === undefined && settledKey !== key;
  return { verdict, asking };
}

/**
 * Test seam — drops the memoised verdicts, the unanswered questions waiting
 * on the wire, AND the principal they were for.
 */
export function __clearRecordEditableCache(): void {
  verdictCache.clear();
  pendingVerdicts.clear();
  recheckDue.clear();
  cachedPrincipal = undefined;
}
