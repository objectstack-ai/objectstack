// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * round-open.gap — the round gap (`--gap`): minutes since this seat's newest round record, and a late or missed
 * fire named. A sibling module of `round-open.mjs` (`.claude/agents/os-dev.md`: a new concern in a file over
 * 1,000 lines goes to a sibling module), which imports and re-exports every name here and owns the `--gap` flag;
 * its self-test battery pins this file, and `TRIAGE_DUTIES_PATH` stays there beside the read it names.
 * No entrypoint: nothing runs on import.
 *
 * ⛔ This file never imports `round-open.mjs`, which imports it: the round length, the fixture reader, the time
 * helpers and the exits are handed in once (`gapReading`).
 *
 * A patrol session held by long interactive work fires late or not at all, and nothing said so: the 03:10Z fire of
 * 2026-12-08 ran after 03:23Z, with the batch closes it waited on in the same session. `--gap` reads the seat post
 * once and prints the minutes since the newest round record this seat signed (`ROUND_RECORD_HEADING` after its
 * signature), `LATE` past `LATE_AFTER_MINUTES`, `MISSED n fire(s)` past `MISSED_AFTER_MINUTES`, and on either the
 * `--since` that covers the gap: the newest record's own time, the end of the last round that swept. The rule line
 * (`triage-duties.md`, pinned by `GAP_PHRASES`) has a late round say so and sweep from it.
 *
 * ⛔ WHERE the token goes is part of the contract (`LATE_TOKEN_PLACE`): on the FIRST LINE UNDER the record's
 * `## RN round record` heading, never above it. Both recognisers — post-stamped's `isTriageRoundRecord`, which
 * holds a record to its `Writes:` line, and `roundGap` here — read the heading as the first line after the
 * signature, so a token line above the heading makes the record invisible to both: post-stamped no longer holds
 * it to `Writes:`, and the next `--gap` reads the older record and says `MISSED` again.
 */

import { readFileSync } from 'node:fs';

import { DEFAULT_SWEEP_REPO, readSignatureLine, signedSeatId, stripSignatureLine } from './check-half-states.mjs';
import { ghApi, readAllPages } from './gh-pages.mjs';
import { ROUND_RECORD_HEADING } from './round-open.write-ledger.mjs';

export const LATE_AFTER_MINUTES = 75;
export const MISSED_AFTER_MINUTES = 120;
/** Where a late round's token goes on its record — `gapText` prints it, the rule line says it (`GAP_PHRASES`). */
export const LATE_TOKEN_PLACE = '`## RN round record` 标题下首行';
/** The rule line this mode answers; the self-test pins each phrase in the file that writes it, numbers included. */
export const GAP_PHRASES = Object.freeze(['`round-open.mjs --gap`', `>${LATE_AFTER_MINUTES} 分钟 \`LATE\``, `>${MISSED_AFTER_MINUTES} 分钟 \`MISSED`, LATE_TOKEN_PLACE, '`--since`']);
/** A seat as it signs (`readSignatureLine`): any `LANE@ACCOUNT`, the triage lane included; an old `LANE#N` reads too. */
const SIGNED_SEAT = /^[a-z][a-z0-9:#._-]*(?:@[a-z0-9][a-z0-9-]*|#[1-9][0-9]*)$/u;

/**
 * The gap's door-bound half, built ONCE by `round-open.mjs` with what it owns: `ROUND_MINUTES`, its exits, the
 * fixture reader and the three time helpers. Returns `{ roundGap, gapText, gapMain }`, which that file exports.
 */
export function gapReading({ ROUND_MINUTES, EXIT_CLEAR, EXIT_USAGE, EXIT_PREREQUISITE, EXIT_INCOMPLETE, stampOf, iso, at, fixtureGet }) {
  /** This seat's newest round record on the post's thread, and the verdict against `nowMs`. Pure. */
  function roundGap({ rows = [], seat, nowMs, roundMinutes = ROUND_MINUTES }) {
    let record = null;
    for (const row of Array.isArray(rows) ? rows : []) {
      const sig = readSignatureLine(String(row?.body ?? ''));
      if (!sig || signedSeatId(sig).toLowerCase() !== seat) continue;
      const first = stripSignatureLine(row.body).split(/\r?\n/u).find((l) => l.trim() !== '') ?? '';
      if (!ROUND_RECORD_HEADING.test(first) || stampOf(row) === null) continue;
      if (record === null || stampOf(row) >= stampOf(record.row)) record = { row, heading: first.trim().replace(/^#+\s*/u, '') };
    }
    if (record === null) return { verdict: 'none' };
    const at = stampOf(record.row);
    const minutes = Math.floor((nowMs - at) / 60_000);
    const verdict = minutes > MISSED_AFTER_MINUTES ? 'missed' : minutes > LATE_AFTER_MINUTES ? 'late' : 'on-time';
    const fires = verdict === 'missed' ? Math.max(1, Math.floor(minutes / roundMinutes) - 1) : 0;
    return { verdict, minutes, fires, since: iso(at).replace(/:\d\d\.\d{3}Z$/u, 'Z'), record: { id: record.row.id ?? null, at, heading: record.heading } };
  }

  /** The first line `--gap` prints: the token a late round's record repeats, then the sweep it runs. Pure. */
  function gapText(g, { seat, post }) {
    if (g.verdict === 'none') return `round-gap: NO ROUND RECORD — #${post} carries no \`## RN round record\` signed by ${seat}; the gap is not measured.`;
    const what = `${g.minutes} min since ${g.record.heading} (comment ${g.record.id} · ${at(g.record.at)})`;
    if (g.verdict === 'on-time') return `round-gap: ON TIME — ${what}.`;
    const token = g.verdict === 'late' ? 'LATE' : `MISSED ${g.fires} fire(s)`;
    return `round-gap: ${token} — ${what}. Say \`${token}\` on the first line UNDER this round record's \`## RN round record\` heading (⛔ never above it: the record would read as no record), and sweep the gap: node scripts/pm/first-touch-sweep.mjs --since=${g.since}`;
  }

  /** `--gap --seat LANE@ACCOUNT --post N [--repo] [--now ISO] [--fixture FILE] [--json]`. Exit 0 read, 2 usage, 3 post unread, 4 no record. */
  function gapMain(argv, deps = {}) {
    const o = { repo: DEFAULT_SWEEP_REPO, seat: null, post: null, nowMs: null, fixture: null, json: false };
    for (let i = 0; i < argv.length; i++) {
      const eq = /^(--[a-z-]+)=(.*)$/.exec(argv[i]);
      const flag = eq ? eq[1] : argv[i];
      const take = () => String((eq ? eq[2] : argv[++i]) ?? '');
      if (flag === '--gap' && !eq) continue;
      if (flag === '--json' && !eq) o.json = true;
      else if (flag === '--repo') o.repo = take();
      else if (flag === '--seat') o.seat = take().toLowerCase();
      else if (flag === '--post') o.post = take().replace(/^#/u, '');
      else if (flag === '--fixture') o.fixture = take();
      else if (flag === '--now') o.nowMs = Date.parse(take());
      else {
        console.error(`round-open: \`${argv[i]}\` is not an argument --gap takes`);
        return EXIT_USAGE;
      }
    }
    const bad = !SIGNED_SEAT.test(o.seat ?? '') ? `--seat must be the seat as it signs, LANE@ACCOUNT (e.g. triage@hotlong), got \`${o.seat}\`` : !/^[1-9][0-9]*$/u.test(o.post ?? '') ? `--post must be the seat post's number, got \`${o.post}\`` : !/^[\w.-]+\/[\w.-]+$/u.test(o.repo) ? `--repo must be OWNER/NAME, got \`${o.repo}\`` : o.nowMs !== null && !Number.isFinite(o.nowMs) ? '--now must be an ISO time' : null;
    if (bad) {
      console.error(`round-open: ${bad}`);
      return EXIT_USAGE;
    }
    let get = deps.get ?? ghApi;
    let nowMs = o.nowMs ?? deps.nowMs ?? Date.now();
    if (o.fixture) {
      let fixture;
      try {
        fixture = JSON.parse((deps.read ?? ((p) => readFileSync(p, 'utf8')))(o.fixture));
      } catch (e) {
        console.error(`round-open: --fixture \`${o.fixture}\` could not be read as JSON (${e.message})`);
        return EXIT_USAGE;
      }
      get = fixtureGet(fixture, o.repo);
      if (o.nowMs === null && fixture.now) nowMs = Date.parse(fixture.now);
    }
    const thread = readAllPages(`/repos/${o.repo}/issues/${o.post}/comments`, { get });
    if (!thread.ok) {
      console.error(`round-open: PREREQUISITE NOT MET — the seat post #${o.post}'s thread could not be read (${thread.error}); the gap is not measured.`);
      return EXIT_PREREQUISITE;
    }
    const g = roundGap({ rows: thread.value, seat: o.seat, nowMs });
    console.log(o.json ? JSON.stringify({ seat: o.seat, post: Number(o.post), ...g }, null, 2) : gapText(g, { seat: o.seat, post: o.post }));
    return g.verdict === 'none' ? EXIT_INCOMPLETE : EXIT_CLEAR;
  }

  return { roundGap, gapText, gapMain };
}
