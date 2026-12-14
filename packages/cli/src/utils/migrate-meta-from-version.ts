// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --from`: the spellings it accepts, and the one line a bare
 * major prints when the step it skips holds entries an earlier release of that
 * major never carried (ADR-0087 D3; maintainer ruling 7622193602: bare
 * `--from N` keeps its meaning, plus the hint).
 *
 * ## The three spellings
 *
 * - `N` — a bare protocol major. Its meaning is unchanged: the line's latest
 *   minor, so step N is not replayed and the chain starts at N+1.
 * - `N.m` / `N.m.p` — the release the source was last migrated to, or the app
 *   is on. The chain also replays step N, filtered to what an app on that
 *   release could still owe (`composeMigrationChain` given a
 *   `MigrationFromVersion`): the notes first shipped after it, and the retired
 *   conversions whose `retiredAfter` is at or above it.
 *
 * Anything else is refused loudly, never read as its leading number: `18.x`,
 * `v18`, `18.2.0-next.1` or `^18` read as 18 would silently drop the minor the
 * author meant to give, which is the very gap the minor spelling closes.
 *
 * ## The bare-major hint
 *
 * A bare `N` skips step N whole. When that step holds entries first shipped
 * after `N.0`, an app on an earlier N release may never have met them, so the
 * run says how many and how to rerun. It prints nothing when step N holds no
 * such entry (an app on any N release has met all of it). The rerun names
 * `N.MINOR` as a placeholder, or the release the manifest's `engines.protocol`
 * floor names when that floor is in major N and is above `N.0.0`
 * (`^18.2.0` → `--from 18.2`, `^18.2.1` → `--from 18.2.1`: the patch is passed
 * when the floor names one, since `N.m` reads as `N.m.0` and would replay a
 * conversion an `N.m.p` app is already past). `^18` and `^18.0.0` say nothing
 * about which 18 release the app is on, since every scaffold and `os lint`
 * write one of them.
 */

import { countMinorReplay, type MigrationFromVersion, type MinorReplayCount } from '@objectstack/spec/migrations';
import { parseRangeFloor } from '@objectstack/metadata-core';

/** `--from` as the command reads it: a bare major, or a from-version that names a minor. */
export type ParsedFrom =
  | { ok: true; major: number; version?: Required<MigrationFromVersion>; spelling: string }
  | { ok: false; message: string };

/** The accepted spellings, as the refusal names them. */
export const FROM_SPELLINGS = '`N` (a protocol major, e.g. 18), `N.m` (e.g. 18.2) or `N.m.p` (e.g. 18.2.1)';

const FROM_RE = /^(\d+)(?:\.(\d+)(?:\.(\d+))?)?$/;

/**
 * Parse a typed `--from`. A bare major comes back without `version`, so every
 * caller that took a major keeps taking `major`; only the chain call reads
 * `version`.
 */
export function parseFromFlag(raw: string): ParsedFrom {
  const m = FROM_RE.exec(raw);
  const parts = m ? [m[1], m[2], m[3]].map((p) => (p === undefined ? undefined : Number(p))) : [];
  if (!m || parts.some((p) => p !== undefined && !Number.isSafeInteger(p))) {
    return {
      ok: false,
      message:
        `--from ${JSON.stringify(raw)} is not a protocol version this command reads. `
        + `Pass ${FROM_SPELLINGS}: the major your metadata was authored against, or the release it is on.`,
    };
  }
  const [major, minor, patch] = parts as [number, number | undefined, number | undefined];
  if (minor === undefined) return { ok: true, major, spelling: String(major) };
  return {
    ok: true,
    major,
    version: { major, minor, patch: patch ?? 0 },
    spelling: patch === undefined ? `${major}.${minor}` : `${major}.${minor}.${patch}`,
  };
}

/** What a bare `--from N` may have missed, and the `--from` that would replay it. */
export interface BareMajorHint {
  /** Entries of step N first shipped after `N.0`: what an app on `N.0` would be owed. */
  readonly missed: MinorReplayCount;
  /** The `--from` to rerun with: `N.m` from the manifest's floor, else the `N.MINOR` placeholder. */
  readonly rerun: string;
  /** The release the manifest's `engines.protocol` floor names, when it names one above `N.0.0` in major N. */
  readonly floor?: string;
  /** The line the human run prints (the JSON payload carries it as `message`). */
  readonly message: string;
}

/** The manifest's `engines.protocol`, read where the load's handshake reads the manifest. */
function declaredProtocolRange(stack: Record<string, unknown>): string | undefined {
  const nested = stack.manifest && typeof stack.manifest === 'object';
  const manifest = (nested ? stack.manifest : stack) as Record<string, unknown>;
  const engines = manifest.engines;
  if (!engines || typeof engines !== 'object') return undefined;
  const protocol = (engines as Record<string, unknown>).protocol;
  return typeof protocol === 'string' ? protocol : undefined;
}

/**
 * The hint a bare `--from N` prints, or `undefined` when step N holds nothing
 * first shipped after `N.0` up to `toMajor`. Never called for a from-version:
 * that spelling already replays step N.
 */
export function bareMajorHint(
  stack: Record<string, unknown>,
  major: number,
  toMajor: number,
): BareMajorHint | undefined {
  const missed = countMinorReplay({ major, minor: 0 }, toMajor);
  const total = missed.semantic + missed.conversions;
  if (total === 0) return undefined;

  const range = declaredProtocolRange(stack);
  const floor = range === undefined ? null : parseRangeFloor(range);
  const named = floor && floor[0] === major && (floor[1] > 0 || floor[2] > 0)
    ? (floor[2] > 0 ? `${major}.${floor[1]}.${floor[2]}` : `${major}.${floor[1]}`)
    : undefined;
  const rerun = `--from ${named ?? `${major}.MINOR`}`;
  const where = named === undefined
    ? `with ${rerun}, the ${major}.x release this app is on`
    : `with ${rerun}, the floor engines.protocol declares, or the ${major}.x release this app is on`;
  const message =
    `--from ${major} reads as the latest ${major}.x release, so step ${major} was not replayed: `
    + `${total} entr${total === 1 ? 'y' : 'ies'} (${missed.semantic} manual, ${missed.conversions} mechanical) `
    + `first shipped after ${major}.0 may have been missed. If this app is on an earlier ${major}.x release, rerun ${where}.`;
  return { missed, rerun, ...(named === undefined ? {} : { floor: named }), message };
}
