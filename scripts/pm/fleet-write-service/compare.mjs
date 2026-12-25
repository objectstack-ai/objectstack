#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/compare — did the service see every request the relay saw, once and on time?
 *
 *   node scripts/pm/fleet-write-service/compare.mjs --records records.json --from ISO --to ISO                    # runs read live with `gh api`
 *   node scripts/pm/fleet-write-service/compare.mjs --records records.json --from ISO --to ISO --runs runs.json   # runs from a file
 *   … --save-runs runs.json   keep the runs it read, so the same comparison can be repeated after GitHub drops them
 *
 * `records.json` is what `cloudflare.mjs records` writes, or what `wrangler d1 execute --json` prints. Read the records from
 * EDGE_MS before `--from` to EDGE_MS after `--to`: a request near an edge has its run on one side and its record on the
 * other. The report is Markdown on stdout, made to be posted on the card: request ids, logins and counts, no payload.
 *
 * ## What is compared
 *
 * The relay's strokes alone. One the service took has no run and no record, in every mode; its check run is its answer.
 *
 * The relay starts one run per dispatch and names it `fleet-write <request_id>`, so the runs created in the window are
 * the population. Per request id, runs and deliveries are COUNTED against each other:
 *
 *   missed    more runs than deliveries: the service did not see a request the relay saw;
 *   doubled   more deliveries than runs: it saw one request twice under two delivery ids;
 *   extra     a delivery well inside the window, and no run of that id: the relay did not see it;
 *   late      received more than LATE_AFTER_MS after GitHub created the run (whole seconds, GitHub's clock);
 *   sender    the signed delivery and the run name different accounts;
 *   verdict   the relay's run succeeded and the service had answered anything but `accepted`, `dead-letter` included: a
 *             seat clock ahead of both can be too new on receipt and fresh when the run judges it.
 *
 * A failed run says nothing about the service's answer (it may have dead-lettered on its wait), so failed runs are
 * reported as a count of accepted requests the relay lost, and never as a disagreement.
 *
 * Runs and records without a readable request id are counted in the report and never turn the exit code. Runs are cut to
 * the window and records are not, so an id used on both sides of an edge can read as doubled, or hide a miss.
 *
 * ## Enough to decide on
 *
 * A comparison says something about the service only over at least MIN_HOURS that include a peak: one UTC hour with
 * PEAK_PER_HOUR runs or more (2026-12-22: 456 runs in a calm hour, 639 and 758 in the two worst). Short of either it
 * still prints, headed NOT ENOUGH.
 *
 * ## Exit codes
 *
 *   0  enough coverage, and nothing missed, doubled, extra, late or in disagreement.
 *   1  enough coverage, and at least one of those.
 *   2  usage.
 *   3  PREREQUISITE NOT MET: a file or the run list could not be read. Nothing was judged.
 *   4  not enough coverage to decide on.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

import { isEntrypoint } from '../../invoked-as.mjs';
import { RELAY_REPO } from '../fleet-write/ops.mjs';

export const EDGE_MS = 10 * 60_000;
export const LATE_AFTER_MS = 15_000;
/** The maintainer's ruling of 2026-12-23 on #43325; it was 72. */
export const MIN_HOURS = 12;
export const PEAK_PER_HOUR = 600;

export const EXIT_DIFFERENCES = 1;
export const EXIT_USAGE = 2;
export const EXIT_PREREQUISITE = 3;
export const EXIT_NOT_ENOUGH = 4;

const HOUR_MS = 3_600_000;
const RUN_NAME = /^fleet-write (\S+)$/;
/** GitHub lists at most this many runs for one filtered query, whatever the page. */
const RUN_LIST_CAP = 1000;
const PAGE = 100;

/** The rows of `wrangler d1 execute --json`, or a plain list. */
export function recordsOf(json) {
  const rows = Array.isArray(json) && json.every((part) => Array.isArray(part?.results)) && json.length > 0 ? json.flatMap((part) => part.results) : json;
  if (!Array.isArray(rows) || rows.some((row) => typeof row?.delivery_id !== 'string' || !Number.isFinite(Date.parse(row.received_at)))) {
    throw new Error('the records are neither `wrangler d1 execute --json` output nor a list of delivery rows');
  }
  return rows;
}

/** Every relay run created in [fromMs, toMs], halving the interval while GitHub's list would truncate it. */
export function readRuns({ fromMs, toMs, get }) {
  const stamp = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const page = (number) => get({ created: `${stamp(fromMs)}..${stamp(toMs)}`, event: 'repository_dispatch', per_page: PAGE, page: number });
  const first = page(1);
  if (first.total_count >= RUN_LIST_CAP) {
    const middle = Math.floor((fromMs + toMs) / 2000) * 1000;
    if (middle <= fromMs) throw new Error(`${first.total_count} runs in one second: the run list cannot be read whole`);
    return [...readRuns({ fromMs, toMs: middle, get }), ...readRuns({ fromMs: middle + 1000, toMs, get })];
  }
  const runs = [...first.workflow_runs];
  for (let number = 2; runs.length < first.total_count; number += 1) {
    const { workflow_runs: more } = page(number);
    if (more.length === 0) throw new Error(`the run list ended at ${runs.length} of ${first.total_count} runs`);
    runs.push(...more);
  }
  return [...new Map(runs.map((run) => [run.id, run])).values()].map(({ id, display_title: title, created_at, conclusion, actor }) => ({ id, name: title, created_at, conclusion, actor: actor?.login ?? null }));
}

function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

function percentile(sorted, share) {
  return sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)];
}

const spread = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { p50: percentile(sorted, 0.5), p90: percentile(sorted, 0.9), max: sorted.at(-1) ?? null };
};

/** The whole comparison, as data. */
export function compare({ records, runs, fromMs, toMs }) {
  const inWindow = runs.filter((run) => Date.parse(run.created_at) >= fromMs && Date.parse(run.created_at) <= toMs);
  const named = inWindow.filter((run) => RUN_NAME.test(run.name));
  const runsById = groupBy(named, (run) => run.name.match(RUN_NAME)[1]);
  const deliveriesById = groupBy(records.filter((record) => record.request_id !== null), (record) => record.request_id);

  const missed = [];
  const doubled = [];
  const late = [];
  const senders = [];
  const verdicts = [];
  const delays = [];
  let lostByRelay = 0;
  for (const [id, itsRuns] of runsById) {
    const deliveries = [...(deliveriesById.get(id) ?? [])].sort((a, b) => Date.parse(a.received_at) - Date.parse(b.received_at));
    if (deliveries.length < itsRuns.length) missed.push(id);
    if (deliveries.length > itsRuns.length) doubled.push(id);
    itsRuns.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    for (let i = 0; i < Math.min(itsRuns.length, deliveries.length); i += 1) {
      const [run, delivery] = [itsRuns[i], deliveries[i]];
      const delay = Date.parse(delivery.received_at) - Date.parse(run.created_at);
      delays.push(delay);
      if (delay > LATE_AFTER_MS) late.push(id);
      if (run.actor !== delivery.sender) senders.push(id);
      if (run.conclusion === 'success' && delivery.answer !== 'accepted') verdicts.push(id);
      if (run.conclusion === 'failure' && delivery.answer === 'accepted') lostByRelay += 1;
    }
  }
  const everyRunId = new Set(runs.map((run) => run.name.match(RUN_NAME)?.[1]));
  const wellInside = records.filter((record) => Date.parse(record.received_at) >= fromMs + EDGE_MS && Date.parse(record.received_at) <= toMs - EDGE_MS);
  const extra = wellInside.filter((record) => record.request_id !== null && !everyRunId.has(record.request_id)).map((record) => record.request_id);

  const perHour = [...groupBy(inWindow, (run) => Math.floor(Date.parse(run.created_at) / HOUR_MS)).entries()].map(([hour, list]) => ({ hour: new Date(hour * HOUR_MS).toISOString().slice(0, 13), runs: list.length }));
  const busiest = perHour.reduce((best, row) => (row.runs > (best?.runs ?? 0) ? row : best), null);
  const hours = (toMs - fromMs) / HOUR_MS;
  return {
    hours,
    busiest,
    enough: hours >= MIN_HOURS && (busiest?.runs ?? 0) >= PEAK_PER_HOUR,
    runs: inWindow.length,
    failedRuns: inWindow.filter((run) => run.conclusion === 'failure').length,
    unnamedRuns: inWindow.length - named.length,
    unnamedRecords: wellInside.filter((record) => record.request_id === null).length,
    redelivered: wellInside.filter((record) => record.receipts > 1).length,
    lostByRelay,
    delay: spread(delays),
    sourceCommits: [...new Set(wellInside.map((record) => record.source_commit))],
    differences: { missed, doubled, extra: [...new Set(extra)], late, senders, verdicts },
  };
}

const LISTED = 20;
const listing = (ids) => (ids.length === 0 ? '' : ids.slice(0, LISTED).map((id) => `\`${id}\``).join(', ') + (ids.length > LISTED ? ` and ${ids.length - LISTED} more` : ''));
const inSeconds = (ms) => (ms === null ? 'none' : `${(ms / 1000).toFixed(1)} s`);

export function reportOf(result, { fromMs, toMs }) {
  const { differences: d } = result;
  const row = (what, ids) => `| ${what} | ${ids.length} | ${listing(ids)} |`;
  return [
    `## Service against relay, ${new Date(fromMs).toISOString()} to ${new Date(toMs).toISOString()}`,
    '',
    result.enough
      ? `Coverage: ${result.hours.toFixed(1)} h, busiest hour ${result.busiest.hour}Z with ${result.busiest.runs} runs.`
      : `**NOT ENOUGH to decide on**: ${result.hours.toFixed(1)} h (at least ${MIN_HOURS} needed), busiest hour ${result.busiest ? `${result.busiest.hour}Z with ${result.busiest.runs}` : 'none, with 0'} runs (at least ${PEAK_PER_HOUR} needed).`,
    '',
    `Relay runs: ${result.runs}, of which ${result.failedRuns} failed. Accepted by the service and failed at the relay: ${result.lostByRelay}.`,
    `Receipt after GitHub created the run: p50 ${inSeconds(result.delay.p50)}, p90 ${inSeconds(result.delay.p90)}, max ${inSeconds(result.delay.max)} (two clocks, so a small negative value is possible).`,
    '',
    '| Difference | Count | Request ids |',
    '|---|---|---|',
    row('Missed by the service', d.missed),
    row('Doubled at the service', d.doubled),
    row('Seen by the service alone', d.extra),
    row(`Late, over ${LATE_AFTER_MS / 1000} s`, d.late),
    row('Different sender', d.senders),
    row('Not accepted by the service, written by the relay', d.verdicts),
    '',
    `Without a readable request id: ${result.unnamedRuns} run(s), ${result.unnamedRecords} record(s). Redelivered by GitHub: ${result.redelivered}.`,
    `Service source during the window: ${result.sourceCommits.map((commit) => `\`${commit}\``).join(', ') || 'no record'}.`,
  ].join('\n');
}

export function exitFor(result) {
  if (!result.enough) return EXIT_NOT_ENOUGH;
  return Object.values(result.differences).some((ids) => ids.length > 0) ? EXIT_DIFFERENCES : 0;
}

export function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = { '--records': 'records', '--runs': 'runs', '--save-runs': 'saveRuns', '--from': 'from', '--to': 'to' }[argv[i]];
    if (!key || argv[i + 1] === undefined) return null;
    options[key] = argv[i + 1];
  }
  const [fromMs, toMs] = [Date.parse(options.from), Date.parse(options.to)];
  return options.records && fromMs < toMs ? { ...options, fromMs, toMs } : null;
}

function ghGet(query) {
  const fields = Object.entries(query).flatMap(([key, value]) => ['-f', `${key}=${value}`]);
  return JSON.parse(execFileSync('gh', ['api', '-X', 'GET', `repos/${RELAY_REPO}/actions/workflows/fleet-write.yml/runs`, ...fields], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
}

export function main(argv, { get = ghGet, now = Date.now } = {}) {
  const options = parseArgs(argv);
  if (!options) {
    console.error('usage: compare.mjs --records FILE --from ISO --to ISO [--runs FILE | --save-runs FILE]');
    return EXIT_USAGE;
  }
  const { fromMs, toMs } = options;
  if (toMs + EDGE_MS > now()) {
    console.error(`fleet-write-service: --to must be at least ${EDGE_MS / 60_000} minutes ago, so late deliveries and running jobs have settled.`);
    return EXIT_USAGE;
  }
  let result;
  try {
    const records = recordsOf(JSON.parse(readFileSync(options.records, 'utf8')));
    const runs = options.runs ? JSON.parse(readFileSync(options.runs, 'utf8')) : readRuns({ fromMs: fromMs - EDGE_MS, toMs: toMs + EDGE_MS, get });
    if (options.saveRuns) writeFileSync(options.saveRuns, `${JSON.stringify(runs)}\n`);
    result = compare({ records, runs, fromMs, toMs });
  } catch (error) {
    console.error(`fleet-write-service: PREREQUISITE NOT MET, nothing was compared: ${error.message}`);
    return EXIT_PREREQUISITE;
  }
  console.log(reportOf(result, { fromMs, toMs }));
  return exitFor(result);
}

if (isEntrypoint(import.meta.url)) process.exitCode = main(process.argv.slice(2));
