// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The status mirror's vocabulary: the marker a transition that writes nothing
// answers, the statuses the mirror writes, the request a mirror write is about
// and the refusal it can meet, the topics of the notices an abandoned or
// unfinished approval and a refused mirror write send, and the snapshot keys
// the judgement of an approval leaves. A leaf module: it imports nothing from
// `../approval-service.ts`, which imports what it reads from here.

import { ABANDONED_SNAPSHOT_KEY, FLOW_STOPPED_SNAPSHOT_KEY } from '../lifecycle-hooks.js';

/** [#24577] What `ApprovalService.mirroredStatusValue` answers when a transition writes nothing. */
export const STATUS_NOT_MIRRORED = Symbol('status-not-mirrored');

/**
 * [ADR-0162 D5] The statuses the mirror writes for a request of an approval:
 * a closed value outside these was not written by the approval.
 */
export const MIRRORED_REQUEST_STATUSES: ReadonlySet<string> = new Set(['pending', 'returned', 'approved', 'rejected']);

/**
 * [ADR-0162 Execution item 8] The request a write of the status mirror is
 * about, so that a refusal on a field the object closes on can be told on that
 * request (`ApprovalService.reportRefusedMirror`). `opening` is set by the one
 * caller that answers the refusal itself: the `pending` of an approval's first
 * request, whose refusal refuses the opening.
 */
export interface MirrorRequestRef {
  readonly request: any;
  readonly step?: string | null;
  readonly opening?: boolean;
  /** The write is the outcome of the request's approval, which is over: no step's decision. */
  readonly outcome?: true;
  /** The write lands only while the field still reads this value; where it reads another, the answer says `moved`. */
  readonly held?: {
    readonly value: unknown;
    /**
     * Asked where the write lost although the field reads this value, as where
     * a read hook of the app serves another value than the one stored. `true`
     * (the write is still the caller's to make) writes without the condition.
     */
    readonly stillOwn?: () => Promise<boolean>;
  };
}

/** A write of the status mirror refused on a field the object closes on. */
export interface MirrorRefusal {
  readonly refused: unknown;
  readonly message: string;
  /** Not the app's refusal: the field no longer read what the write was judged on ({@link MirrorRequestRef.held}). */
  readonly moved?: true;
}

/**
 * [ADR-0162 Execution item 8] The topic of the notice the organization's
 * administrators get when a rule or a hook of the app refuses a write of the
 * status mirror on a field the object closes on.
 */
export const REFUSED_MIRROR_TOPIC = 'approval.status_mirror_refused';

/**
 * [ADR-0162 D5, Execution item 8] The topic of the notice the submitter gets
 * when the approval of their record ended between two of its steps and the
 * plugin put the record back.
 */
export const ABANDONED_APPROVAL_TOPIC = 'approval.abandoned';

/**
 * [ADR-0162 Execution item 8, ruling B2 on #37767] The topic of the notice
 * the organization's administrators get when an approval was decided at its
 * last step and its outcome written, while its flow could not be seen through
 * to its end after that step: it did not go on, or the plugin could not read
 * all of it.
 */
export const FLOW_NOT_CONTINUED_TOPIC = 'approval.flow_not_continued';

/**
 * [ADR-0162 Execution item 8] The keys of a request's config snapshot that the
 * judgement of an approval leaves: the approval was abandoned (`__abandoned`),
 * and a later step of it could not open (`__laterStepNotOpened`). Internal
 * stamps, like `__round`: the snapshot is not authored config. The first is
 * read by the hold as well (`lifecycle-hooks.ts`), which owns its spelling.
 */
export const ABANDONED_KEY = ABANDONED_SNAPSHOT_KEY;
/** The flow after an approval was stopped (`stopped-approval.ts`): the outcome stands, so the approval is not abandoned. */
export const FLOW_STOPPED_KEY = FLOW_STOPPED_SNAPSHOT_KEY;
/** When an outcome was written that had waited for a newer approval. Without it the outcome was written as it was decided. */
export const OUTCOME_WRITTEN_KEY = '__outcomeWritten';

/** The approval of a request is over, and the last write its judgement tried on the status field was refused: only that write is still due. */
export const OUTCOME_REFUSED_KEY = '__outcomeRefused';

/** The snapshot key a decision leaves whose outcome was held back from the record: it is not written there yet. */
export const OUTCOME_HELD_KEY = '__outcomeHeld';
export const LATER_STEP_NOT_OPENED_KEY = '__laterStepNotOpened';
