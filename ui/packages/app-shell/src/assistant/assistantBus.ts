// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Assistant bus — a tiny framework-agnostic singleton that connects the
 * metadata designers to the global AI chat (`ConsoleFloatingChatbot`).
 *
 * Two channels:
 *   1. **Editor context** — a designer publishes *what the user is
 *      currently editing* (`{ type, name, label, fields }`). The chatbot
 *      reads it and merges it into the `context` it sends the agent, so
 *      "add a priority field" acts on the open object without the user
 *      restating which object they mean.
 *   2. **Open signal** — a designer can ask the global chat to open (e.g.
 *      an "Ask AI" button). The lazy chat FAB arms + opens on the signal.
 *
 * Why a singleton bus instead of React context? The chat FAB is
 * lazy-mounted on a different branch of the tree from the designers, and
 * the open-signal must cross that boundary without a shared Provider
 * being threaded through every layout. A module singleton + (subscribe,
 * getSnapshot) reads cleanly via `useSyncExternalStore`.
 */

import { useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '@object-ui/auth';
import { notifyDefinitionsChanged } from '@object-ui/react';

export interface AssistantEditorField {
  name: string;
  type?: string;
  label?: string;
  required?: boolean;
}

export interface AssistantEditorContext {
  /** Metadata type, e.g. 'object'. */
  type: string;
  /** Item primary-key name (may be empty in create mode). */
  name: string;
  label?: string;
  /** Lightweight field summary — enough for the agent to reason, not the full draft. */
  fields?: AssistantEditorField[];
}

/** A metadata item the chat has asked the host to open in review/diff. */
export interface AssistantReviewTarget {
  type: string;
  name: string;
}

export interface AssistantSnapshot {
  /** What the user is currently editing, or null when no designer is active. */
  editor: AssistantEditorContext | null;
  /** Monotonic counter — bumped each time a surface requests the chat to open. */
  openSeq: number;
  /**
   * Monotonic counter — bumped each time the chat asks the host to open a
   * drafted item in review (ADR-0033 Phase B). The host (which knows the app
   * base) watches this and navigates to the designer.
   */
  reviewSeq: number;
  /** The item to review, set alongside the latest `reviewSeq` bump. */
  reviewTarget: AssistantReviewTarget | null;
}

let editor: AssistantEditorContext | null = null;
let openSeq = 0;
let reviewSeq = 0;
let reviewTarget: AssistantReviewTarget | null = null;
// Cached snapshot — its reference only changes on a real state change so
// useSyncExternalStore doesn't loop.
let snapshot: AssistantSnapshot = { editor, openSeq, reviewSeq, reviewTarget };

const listeners = new Set<() => void>();

function commit(): void {
  snapshot = { editor, openSeq, reviewSeq, reviewTarget };
  for (const l of listeners) l();
}

function sameEditor(a: AssistantEditorContext | null, b: AssistantEditorContext | null): boolean {
  if (a === b) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

export const assistantBus = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot(): AssistantSnapshot {
    return snapshot;
  },
  /** Publish the currently-edited item (or null to clear). No-op if unchanged. */
  setEditor(next: AssistantEditorContext | null): void {
    if (sameEditor(editor, next)) return;
    editor = next;
    commit();
  },
  /** Ask the global chat to open (and warm/mount the lazy FAB). */
  requestOpen(): void {
    openSeq += 1;
    commit();
  },
  /**
   * Ask the host to open `target` in the designer's review/diff (ADR-0033
   * Phase B). The chat calls this from the "Review N change(s)" affordance;
   * a navigator that knows the app base performs the routing.
   */
  requestReview(target: AssistantReviewTarget): void {
    reviewSeq += 1;
    reviewTarget = target;
    commit();
  },
};

// ── ADR-0037 P2.5 — canvas invalidations ───────────────────────────────────
// The chat announces "this draft artifact just changed"; preview surfaces in
// the SAME document (a page open on ?preview=draft while the floating chat
// edits) subscribe and refetch the affected type. Kept OFF the snapshot bus:
// invalidations are fire-and-forget events, not state — putting them in the
// snapshot would re-render every useAssistant consumer per artifact.

export interface CanvasInvalidation {
  type: string;
  name: string;
}

const invalidateListeners = new Set<(inv: CanvasInvalidation) => void>();

/** Announce that a draft artifact changed (chat hosts call this). */
export function emitCanvasInvalidate(inv: CanvasInvalidation): void {
  for (const l of invalidateListeners) l(inv);
}

/** Subscribe to draft-artifact invalidations; returns an unsubscriber. */
export function subscribeCanvasInvalidate(
  listener: (inv: CanvasInvalidation) => void,
): () => void {
  invalidateListeners.add(listener);
  return () => {
    invalidateListeners.delete(listener);
  };
}

// ── Live-metadata-changed signal ─────────────────────────────
// The live registry just changed out-of-band from the metadata trees — a
// publish promoted staged drafts, or a marketplace install merged a package.
// Unlike the per-artifact, draft-only canvas invalidations above, this is a
// coarse "the live world changed, refetch" pulse: EVERY mounted
// MetadataProvider (nav sidebar included, not just the surface that triggered
// it) refetches its loaded types so already-open forms/views/nav pick up the
// change WITHOUT a full page reload. Fire-and-forget, off the snapshot bus
// (same reasoning as canvas invalidations — an event, not state).

const metadataRefreshListeners = new Set<() => void>();

/**
 * Announce that the live metadata registry changed (publish / install hosts call this).
 *
 * The lists and forms of the view plugins follow it too (objectstack#48074).
 * They read definitions through the data adapter, so they are told last: by
 * then `MetadataProvider`, a listener above, has dropped what the adapter held.
 */
export function emitMetadataRefresh(): void {
  for (const l of metadataRefreshListeners) l();
  notifyDefinitionsChanged();
}

/** Subscribe to live-metadata-changed events; returns an unsubscriber. */
export function subscribeMetadataRefresh(listener: () => void): () => void {
  metadataRefreshListeners.add(listener);
  return () => {
    metadataRefreshListeners.delete(listener);
  };
}

// ── objectui#11666 — a proposed plan awaiting the user's approval ──────────
// The chat knows, per conversation, whether the newest proposed plan still
// waits for the user: `ChatbotEnhanced` derives it from the same producer its
// plan card renders and reports it through `onPlanApprovalPendingChange`, and
// the chat host (`ChatPane`) publishes that reading here. The launchers — the
// console FAB and the ChatDock edge launcher — read it, and they are on screen
// only while the chat is CLOSED, when no chat code is mounted to ask. This
// store is where the reading outlives the chat.
//
// Only a mounted chat writes it, and every change to a plan's state in this
// document happens inside a mounted chat (the approval click, a newer
// proposal, the build that runs), so within the document it is the chat's own
// reading, not a guess. What it cannot see is stated rather than papered over:
// a change made in another tab or device, and a page reload. The durable copy
// is the server conversation, which the launcher cannot read without the chat
// graph it exists to keep out of the first load.
//
// Two keys, both load-bearing:
//   * the conversation — opening a chat on ANOTHER thread does not clear a
//     plan waiting in this one, so opening a chat clears nothing by itself;
//   * the owner — the SPA keeps running across a sign-out (`AuthProvider`), so
//     a reading is shown only to the user it was read for, never carried into
//     the next session in the tab.
// Kept OFF the snapshot bus above, like the two event channels: a plan's state
// must not re-render every `useAssistant` consumer.
//
// objectstack#25943 — each reading also carries how many items the proposal
// asks the user to confirm (a change plan's rows, 1 for a proposed plan), the
// 「N 项待确认」 Studio's right slot shows beside the folded copilot.

interface PlanApprovalReading {
  /** The user whose chat read the proposal as awaiting approval. */
  owner: string;
  /** Items awaiting confirmation; at least 1. */
  count: number;
}

/** conversation id → the reading of its newest proposal, while one awaits approval. */
let planApprovalOwners: ReadonlyMap<string, PlanApprovalReading> = new Map();
const planApprovalListeners = new Set<() => void>();

function subscribePlanApproval(listener: () => void): () => void {
  planApprovalListeners.add(listener);
  return () => {
    planApprovalListeners.delete(listener);
  };
}

function getPlanApprovalOwners(): ReadonlyMap<string, PlanApprovalReading> {
  return planApprovalOwners;
}

/**
 * Record a chat's reading of whether `conversationId`'s newest proposal awaits
 * the user's approval, and how many items it asks them to confirm (chat hosts
 * call this; `count` defaults to 1 while pending). No-op when unchanged.
 * `pending: false` also drops the reading of a conversation that was deleted.
 */
export function publishPlanApprovalPending(reading: {
  userId: string | undefined;
  conversationId: string;
  pending: boolean;
  count?: number;
}): void {
  const owner = reading.userId ?? '';
  const count = Math.max(1, reading.count ?? 1);
  const current = planApprovalOwners.get(reading.conversationId);
  if (
    reading.pending
      ? current?.owner === owner && current.count === count
      : current === undefined
  ) {
    return;
  }
  const next = new Map(planApprovalOwners);
  if (reading.pending) next.set(reading.conversationId, { owner, count });
  else next.delete(reading.conversationId);
  planApprovalOwners = next;
  for (const l of planApprovalListeners) l();
}

/**
 * ui ADR-0057 Amendment A5, row 3 — whether `conversationId` holds a proposal
 * awaiting `userId`'s approval, as a mounted chat last read it. Read outside
 * render, at the moment the drawer is opened from the entry, so it is a plain
 * read, not a hook. A reading taken for another user is no answer.
 */
export function isApprovalPendingIn(conversationId: string | undefined, userId: string | undefined): boolean {
  if (!conversationId) return false;
  const reading = planApprovalOwners.get(conversationId);
  return reading !== undefined && reading.owner === (userId ?? '');
}

/**
 * True while any conversation of the signed-in user has a proposed plan
 * awaiting approval, as last read by a mounted chat. Read by the launchers.
 */
export function usePlanApprovalPending(): boolean {
  return usePlanApprovalPendingCount() > 0;
}

/**
 * objectstack#25943 — how many items the signed-in user's chats read as
 * awaiting their confirmation, summed over conversations; 0 when none. Read by
 * Studio's right slot for its 「N 项待确认」.
 */
export function usePlanApprovalPendingCount(): number {
  const readings = useSyncExternalStore(
    subscribePlanApproval,
    getPlanApprovalOwners,
    getPlanApprovalOwners,
  );
  const { user } = useAuth();
  const owner = user?.id ?? '';
  let count = 0;
  for (const r of readings.values()) if (r.owner === owner) count += r.count;
  return count;
}

/** Subscribe a component to the assistant bus snapshot. */
export function useAssistant(): AssistantSnapshot {
  return useSyncExternalStore(
    assistantBus.subscribe,
    assistantBus.getSnapshot,
    assistantBus.getSnapshot,
  );
}

/**
 * Publish the currently-edited item to the assistant for the lifetime of
 * the calling component (auto-clears on unmount). Pass `null` to register
 * nothing. Stable across renders with equal content.
 */
export function useRegisterAssistantEditor(ctx: AssistantEditorContext | null): void {
  // Serialize for a cheap, content-based effect dependency.
  const key = ctx ? JSON.stringify(ctx) : '';
  useEffect(() => {
    assistantBus.setEditor(ctx);
    return () => assistantBus.setEditor(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/** Open the global AI chat from anywhere (e.g. an "Ask AI" button). */
export function requestAssistantOpen(): void {
  assistantBus.requestOpen();
}

/** Ask the host to open a drafted item in the designer's review/diff. */
export function requestAssistantReview(target: AssistantReviewTarget): void {
  assistantBus.requestReview(target);
}

// ── objectstack#34610 — a publish landed ───────────────────────────────────
// The screen's one Publish is the shell's bar (the draft bar, or the
// unpublished-app bar for an app not yet published), and the chat draws none
// of its own. So the chat learns a publish landed from here and shows a
// receipt for it. Fire-and-forget, off the snapshot bus, like the two
// signals above; `emitMetadataRefresh` still carries the "re-read" half.

export interface PublishReceipt {
  /** The package the publish covered; null when it covered the whole environment. */
  packageId: string | null;
}

const publishReceiptListeners = new Set<(receipt: PublishReceipt) => void>();

/** Announce that a publish from the shell's bar landed. */
export function emitPublishReceipt(receipt: PublishReceipt): void {
  for (const l of publishReceiptListeners) l(receipt);
}

/** Subscribe to landed publishes; returns an unsubscriber. */
export function subscribePublishReceipt(listener: (receipt: PublishReceipt) => void): () => void {
  publishReceiptListeners.add(listener);
  return () => {
    publishReceiptListeners.delete(listener);
  };
}
