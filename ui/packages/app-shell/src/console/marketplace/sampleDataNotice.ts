// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The sample data an install into this runtime loaded, as the console tells
 * the installer about it (objectstack#30323).
 *
 * Sample data stays ON by default: an app tried with data in it shows what it
 * does. What this module serves is the way out, so the person who installed it
 * can start for real without hunting for it:
 *
 * - {@link sampleRecordsLoaded} reads the install answer's own count of the
 *   sample records the app holds after it, kept below for the clear and the
 *   banner; {@link sampleDataOutcome} reads what the run itself did, so the
 *   install note says what it wrote, what it left as it was, and what did not
 *   load.
 * - The session record below keeps that count, per installed package, for the
 *   rest of this console session. The package page's clear confirm reads it
 *   back, and the banner that follows the installer to the app's own pages
 *   (`SampleDataLeaveBanner`) is raised from it and withdrawn through it.
 *
 * The record is in memory only. A reload drops it, and the package page fills
 * it again from the runtime's own count of the sample rows a purge would
 * delete now (`GET …/install-local/:manifestId/sample-data`, objectstack#30616)
 * through {@link noteServedSampleCount}: a count above zero records it, zero
 * drops the record and its banner. An answer this session learned after that
 * read began (an install, a reseed or a clear) is fresher and is kept.
 */

import type { LocalInstallSeeded, LocalInstallSeededObject } from './marketplaceApi.js';

/**
 * How many sample records an install left in place, at most, from its
 * answer's `seeded`. With the answer's per-object report (`objects`,
 * objectstack#39681): the package's own objects' `inserted + updated +
 * existing`, the rows the sample-data count and the clear count too. Rows
 * written to an object the package does not define (a platform object's
 * timeline pointers) are not its sample records, and a skipped row that
 * landed on no row is not in place. Without that report (an older runtime):
 * `inserted + updated + skipped` of the run, an upper bound. It is what the
 * clear and the banner count, not what the run wrote ({@link sampleDataOutcome}).
 * `null` when the install ran no seed now (`skipped`, `refused`, `replayer`),
 * sent no report, or its run left no record in place, so the note says
 * nothing about sample data.
 */
export function sampleRecordsLoaded(answer: { seeded?: LocalInstallSeeded }): number | null {
  const seeded = answer.seeded;
  if (!seeded || seeded.mode !== 'inline') return null;
  const objects = packageObjectsOf(seeded);
  const count = objects
    ? objects.reduce((n, o) => n + num(o.inserted) + num(o.updated) + num(o.existing), 0)
    : num(seeded.inserted) + num(seeded.updated) + num(seeded.skipped);
  return count > 0 ? count : null;
}

/** A non-negative count, `0` for anything else. */
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

/** The answer's per-object report of its sample rows, when it sent one: rows the app needs are none (objectstack#48059). */
const objectsOf = (seeded: LocalInstallSeeded): LocalInstallSeededObject[] | null =>
  Array.isArray(seeded.objects) ? seeded.objects.filter((o) => o && typeof o.object === 'string' && o.sample !== false) : null;

/** The report's objects the package defines, when it sent one. */
const packageObjectsOf = (seeded: LocalInstallSeeded): LocalInstallSeededObject[] | null =>
  objectsOf(seeded)?.filter((o) => o.inPackage !== false) ?? null;

/** One object named with a count, as the install note lists them. */
export interface SampleDataObjectCount {
  object: string;
  count: number;
}

/**
 * What an install's sample-data run did, as its answer says it: the sample
 * records it wrote (`written`), the ones it did not write because their row
 * was already there or a person deleted it after an earlier load (`kept`),
 * the ones held back because this app's sample data was removed, which may
 * never have been here (`heldBack`, objectstack#48121),
 * the rows it wrote to objects the package does not define (`outside`, by
 * object), the updates that found no record to change (`noRowToUpdate`, by
 * object), and its problems: `problems` counts them (`errors`), and `details`
 * names each one the answer lists (`errorList`, or `errorSample` when it lists
 * none). Without the per-object report (an older runtime) every written row
 * is a sample record and every skipped one is `kept`.
 */
export interface SampleDataOutcome {
  written: number;
  kept: number;
  heldBack: number;
  outside: SampleDataObjectCount[];
  noRowToUpdate: SampleDataObjectCount[];
  problems: number;
  details: string[];
}

/**
 * {@link SampleDataOutcome} of an install answer. `null` when the install ran
 * no seed now (`skipped`, `refused`, `replayer`), sent no report, or its run
 * wrote, kept, held back and failed nothing, so the note says nothing about sample data.
 */
export function sampleDataOutcome(answer: { seeded?: LocalInstallSeeded }): SampleDataOutcome | null {
  const seeded = answer.seeded;
  if (!seeded || seeded.mode !== 'inline') return null;
  const objects = objectsOf(seeded);
  let written: number;
  let kept: number;
  let heldBack = 0;
  let outside: SampleDataObjectCount[] = [];
  let noRowToUpdate: SampleDataObjectCount[] = [];
  if (objects) {
    const own = objects.filter((o) => o.inPackage !== false);
    written = own.reduce((n, o) => n + num(o.inserted) + num(o.updated), 0);
    kept = own.reduce((n, o) => n + num(o.existing) + num(o.withdrawn), 0);
    heldBack = own.reduce((n, o) => n + num(o.heldBack), 0);
    outside = objects
      .filter((o) => o.inPackage === false)
      .map((o) => ({ object: o.object, count: num(o.inserted) + num(o.updated) }))
      .filter((o) => o.count > 0);
    noRowToUpdate = objects
      .map((o) => ({ object: o.object, count: num(o.noRowToUpdate) }))
      .filter((o) => o.count > 0);
  } else {
    written = num(seeded.inserted) + num(seeded.updated);
    kept = num(seeded.skipped);
  }
  const listed = Array.isArray(seeded.errorList)
    ? seeded.errorList
      .map((e) => (e && typeof e.message === 'string' ? e.message.trim() : ''))
      .filter((m) => m.length > 0)
    : [];
  const sample = typeof seeded.errorSample === 'string' ? seeded.errorSample.trim() : '';
  const details = listed.length > 0 ? listed : sample.length > 0 ? [sample] : [];
  const problems = Math.max(seeded.errors ?? 0, details.length);
  if (written === 0 && kept === 0 && heldBack === 0 && problems === 0 && outside.length === 0 && noRowToUpdate.length === 0) return null;
  return { written, kept, heldBack, outside, noRowToUpdate, problems, details };
}

/** One installed package's sample data, as this session learned it. */
export interface SampleDataNotice {
  /** The install-local ledger key the clear acts on. */
  manifestId: string;
  /** The package's display name, as the install note named it. */
  name: string;
  /** Sample records the install left in place ({@link sampleRecordsLoaded}), or the runtime's count of them ({@link noteServedSampleCount}). */
  count: number;
  /** The package page, where the clear confirm is drawn. */
  path: string;
}

interface SessionEntry {
  notice: SampleDataNotice;
  /** Withdraws the banner raised for it, while one stands. */
  withdrawBanner?: () => void;
  /** Set by the banner's action: the package page opens its confirm on arrival. */
  confirmRequested?: boolean;
}

const session = new Map<string, SessionEntry>();

/**
 * Per package, how many times this session learned its sample data from an
 * answer of its own (install, reseed, clear): a served count read before the
 * latest of them is older than it, and is not recorded.
 */
const learned = new Map<string, number>();
const learn = (manifestId: string) => learned.set(manifestId, (learned.get(manifestId) ?? 0) + 1);

/** Records what an install loaded, replacing an earlier record for the package. */
export function rememberSampleData(notice: SampleDataNotice): void {
  learn(notice.manifestId);
  session.get(notice.manifestId)?.withdrawBanner?.();
  session.set(notice.manifestId, { notice });
}

/** What {@link noteServedSampleCount} compares against: read it when the count's request starts. */
export function sampleDataGeneration(manifestId: string): number {
  return learned.get(manifestId) ?? 0;
}

/**
 * Records the runtime's count of a package's sample rows, read on a visit to
 * its page. A count above zero updates the record in place (a standing banner
 * and a pending confirm request stay with it) or starts one; zero drops the
 * record and withdraws its banner. Ignored when this session learned the
 * package's sample data from an answer after `generation` was read.
 */
export function noteServedSampleCount(notice: SampleDataNotice, generation: number): void {
  if (sampleDataGeneration(notice.manifestId) !== generation) return;
  const entry = session.get(notice.manifestId);
  if (notice.count <= 0) {
    entry?.withdrawBanner?.();
    session.delete(notice.manifestId);
    return;
  }
  if (entry) entry.notice = notice;
  else session.set(notice.manifestId, { notice });
}

/** The record for a package, or `undefined` when this session installed it with no sample data. */
export function sampleDataNotice(manifestId: string): SampleDataNotice | undefined {
  return session.get(manifestId)?.notice;
}

/** Drops the record and its banner: the sample data was cleared. */
export function forgetSampleData(manifestId: string): void {
  learn(manifestId);
  session.get(manifestId)?.withdrawBanner?.();
  session.delete(manifestId);
}

/** Keeps the banner's withdraw handle with its record. */
export function attachBanner(manifestId: string, withdraw: () => void): void {
  const entry = session.get(manifestId);
  if (entry) entry.withdrawBanner = withdraw;
}

/** Withdraws the banner, keeping the record: the installer is back on the package page. */
export function withdrawBanner(manifestId: string): void {
  const entry = session.get(manifestId);
  entry?.withdrawBanner?.();
  if (entry) entry.withdrawBanner = undefined;
}

/** The banner's action: the package page opens its clear confirm on arrival. */
export function requestClearConfirm(manifestId: string): void {
  const entry = session.get(manifestId);
  if (entry) entry.confirmRequested = true;
}

/** Whether the banner asked for the confirm; reading it consumes the request. */
export function takeClearConfirmRequest(manifestId: string): boolean {
  const entry = session.get(manifestId);
  if (!entry?.confirmRequested) return false;
  entry.confirmRequested = false;
  return true;
}

/** Test-only: an empty session. */
export function resetSampleDataSessionForTesting(): void {
  session.clear();
  learned.clear();
}
