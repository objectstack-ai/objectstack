#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/cloudflare — deploy the service, and read its records back.
 *
 *   node scripts/pm/fleet-write-service/cloudflare.mjs deploy
 *   node scripts/pm/fleet-write-service/cloudflare.mjs records --from ISO --to ISO --out FILE
 *
 * `.github/workflows/fleet-write-service-deploy.yml` runs both. Every value comes from the environment (`NEEDS`), is
 * named when it is missing, and is never printed.
 *
 * `deploy` builds the bundle, creates the record table's database on the first run, applies `schema.sql`, uploads the
 * Worker together with its webhook secret, and then asks the live service for its source digest: it succeeds only when
 * the answer is this checkout's. A service that is writing is first asked to finish the stroke in hand (`drainLive`):
 * the upload restarts it at once (`code_update_strategy` in `wrangler.jsonc`), and a stroke cut off there is never run
 * again. The uploaded version carries this deploy's own id, by which it knows that the pause was the one before's. `FLEET_WRITE_SERVICE_MODE` (`record`, the
 * default, `trial`, `write` or `write-all`) and `OS_FLEET_APP_ID` go into its configuration. The App key does not pass through here. `schema.sql` only creates what is missing: a later change to a column needs its own
 * migration. `records` takes the comparison's own window and writes the rows `compare.mjs` reads for it, EDGE_MS wider on
 * both sides. They name target repositories, so the file stays on the machine: ⛔ never an artifact of a public
 * repository's run.
 *
 * ## Exit codes
 *
 *   0  deployed, and the live service runs this source; or the records were written.
 *   1  Cloudflare refused a step, or the live service gives no answer or still answers with another source.
 *   2  usage.
 *   3  PREREQUISITE NOT MET: a setting is missing, or no bundle could be built. Nothing was sent.
 */

import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../../invoked-as.mjs';
import { STATUS_NAME, checkRunNamed, checkRunsPath, statusReading } from '../fleet-write/service-route.mjs';
import { EXIT_PREREQUISITE, EXIT_USAGE, OUTFILE, main as build } from './build.mjs';
import { EDGE_MS } from './compare.mjs';
import { API } from './github.mjs';
import { DRAIN_MAX_MS, WRITING_MODES } from './writer.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Pinned: moving it is a reviewed edit here. */
const WRANGLER = 'wrangler@4.173.1';
export const DATABASE = 'fleet-write-records';
const EXIT_FAILED = 1;
/** Rows per read, so one answer stays small however long the window is. */
export const ROWS = 5000;

const ACCOUNT = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'];
const SECRET = 'OS_FLEET_WEBHOOK_SECRET';
const NEEDS = Object.freeze({ deploy: [...ACCOUNT, SECRET], records: ACCOUNT });
const MODES = Object.freeze(['record', ...WRITING_MODES]);

/** The environment `wrangler` runs in: without the webhook secret and the GitHub token, which it has no use for. */
export function wranglerEnv({ [SECRET]: _secret, GH_TOKEN: _token, ...rest }) {
  return rest;
}

function runWrangler(args, { cwd, env, capture = false }) {
  return execFileSync('npx', ['--yes', WRANGLER, ...args], { cwd, env: wranglerEnv(env), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'] });
}

/** The deployable configuration: the committed one with the database's id, the mode, the App id and this deploy's own id, beside the bundle it names. */
export function configFor(text, { databaseId, mode, appId, deployId }) {
  const config = JSON.parse(text.replace(/^\s*\/\/.*$/gm, ''));
  const [database] = config.d1_databases ?? [];
  if (database?.database_id !== 'SET_BY_THE_DEPLOY' || !config.main || !config.vars) throw new Error('wrangler.jsonc no longer holds the values the deploy fills in');
  database.database_id = databaseId;
  config.main = 'worker.mjs';
  config.vars = { FLEET_WRITE_SERVICE_MODE: mode, OS_FLEET_APP_ID: appId, FLEET_WRITE_SERVICE_DEPLOY: deployId };
  return JSON.stringify(config, null, 2);
}

/** The address of a live service that says it is writing, off its status check run, or `null`. */
async function writingAddress({ env, fetchImpl, now }) {
  const response = await fetchImpl(`${API}${checkRunsPath(STATUS_NAME)}`, { headers: { 'user-agent': 'fleet-write-service', ...(env.GH_TOKEN ? { authorization: `Bearer ${env.GH_TOKEN}` } : {}) } });
  if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
  const run = checkRunNamed(STATUS_NAME, await response.json());
  return statusReading(run, now()).writing ? new URL(run.details_url).origin : null;
}

/** Ask the live service to finish the stroke in hand. A deploy never waits on an answer it cannot get: it says so and goes on. */
async function drainLive({ env, fetchImpl, now }) {
  try {
    const address = await writingAddress({ env, fetchImpl, now });
    if (!address) return;
    const body = JSON.stringify({ until: now() + DRAIN_MAX_MS });
    const signature = `sha256=${createHmac('sha256', env[SECRET]).update(body).digest('hex')}`;
    const response = await fetchImpl(`${address}/drain`, { method: 'POST', body, headers: { 'x-hub-signature-256': signature }, signal: AbortSignal.timeout(DRAIN_MAX_MS + 10_000) });
    const { idle } = response.ok ? await response.json() : {};
    console.log(`fleet-write-service: ${idle ? 'the live service finished its stroke in hand and waits' : 'the live service is NOT idle; the stroke in hand may be cut off and is then reported as interrupted'}`);
  } catch (error) {
    console.log(`fleet-write-service: the live service was not asked to finish first (${error.message})`);
  }
}

/** The address in wrangler's own output file: one JSON object per line, the deploy's holding its targets. */
export function addressOf(ndjson) {
  const deploy = ndjson.split('\n').filter(Boolean).map((line) => JSON.parse(line)).find((entry) => entry.type === 'deploy');
  const address = deploy?.targets?.find((target) => target.startsWith('https://'));
  if (!address) throw new Error('wrangler reported no https address for the service');
  return address;
}

async function deploy({ env, wrangler, buildBundle, sleep, fetchImpl, now }) {
  const mode = env.FLEET_WRITE_SERVICE_MODE || 'record';
  const appId = env.OS_FLEET_APP_ID ?? '';
  if (!MODES.includes(mode) || (mode !== 'record' && !appId)) {
    console.error(`fleet-write-service: PREREQUISITE NOT MET, nothing was sent. FLEET_WRITE_SERVICE_MODE is one of ${MODES.join(', ')}, and all but the first need OS_FLEET_APP_ID.`);
    return EXIT_PREREQUISITE;
  }
  if ((await buildBundle([])) !== 0) return EXIT_PREREQUISITE;
  // A directory with no wrangler configuration: by-name lookups must ask the account, not the committed placeholder.
  const scratch = mkdtempSync(join(tmpdir(), 'fleet-write-service-'));
  const deployId = new Date(now()).toISOString();
  try {
    const find = () => JSON.parse(wrangler(['d1', 'list', '--json'], { cwd: scratch, env, capture: true })).find(({ name }) => name === DATABASE)?.uuid;
    let databaseId = find();
    if (!databaseId) {
      wrangler(['d1', 'create', DATABASE], { cwd: scratch, env });
      databaseId = find();
    }
    if (!databaseId) throw new Error(`the account lists no database named ${DATABASE} after creating it`);

    const config = join(dirname(OUTFILE), 'wrangler.jsonc');
    mkdirSync(dirname(config), { recursive: true });
    writeFileSync(config, configFor(readFileSync(join(HERE, 'wrangler.jsonc'), 'utf8'), { databaseId, mode, appId, deployId }));
    wrangler(['d1', 'execute', DATABASE, '--remote', '--yes', '--config', config, '--file', join(HERE, 'schema.sql')], { cwd: scratch, env });

    const secrets = join(scratch, 'secrets.json');
    writeFileSync(secrets, JSON.stringify({ [SECRET]: env[SECRET] }), { mode: 0o600 });
    const output = join(scratch, 'output.ndjson');
    await drainLive({ env, fetchImpl, now });
    wrangler(['deploy', '--config', config, '--secrets-file', secrets], { cwd: scratch, env: { ...env, WRANGLER_OUTPUT_FILE_PATH: output } });

    const address = addressOf(readFileSync(output, 'utf8'));
    // A new version, and a new address the more so, takes a while to answer everywhere.
    let live = await buildBundle(['--check-live', address, deployId]);
    for (let tries = 1; live !== 0 && tries < 12; tries += 1) {
      await sleep(10_000);
      live = await buildBundle(['--check-live', address, deployId]);
    }
    if (live !== 0) throw new Error(`${address} does not answer with this deploy`);
    console.log(`fleet-write-service: deployed. The App's webhook URL is ${new URL('/webhook', address)}`);
    return 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function records({ options, env, wrangler }) {
  const scratch = mkdtempSync(join(tmpdir(), 'fleet-write-service-'));
  try {
    const rows = [];
    for (let after = 0, page = null; page === null || page.length === ROWS; after = page.at(-1)?.row_number) {
      const sql = `SELECT rowid AS row_number, * FROM deliveries WHERE rowid > ${after} AND received_at BETWEEN '${options.from}' AND '${options.to}' ORDER BY rowid LIMIT ${ROWS}`;
      page = JSON.parse(wrangler(['d1', 'execute', DATABASE, '--remote', '--json', '--command', sql], { cwd: scratch, env, capture: true })).flatMap(({ results }) => results);
      rows.push(...page);
    }
    writeFileSync(options.out, JSON.stringify(rows));
    console.log(`fleet-write-service: ${rows.length} record(s) from ${options.from} to ${options.to}`);
    return 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** `2027-01-05`, or that with a UTC time: `Date` alone reads a date out of almost any text. */
const TIME = /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d{1,3})?)?Z)?$/;

/** The command and its options; times are rendered from a parsed date, so no caller's text reaches the SQL. */
export function parseArgs([command, ...rest]) {
  if (command === 'deploy') return rest.length === 0 ? { command } : null;
  if (command !== 'records') return null;
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = { '--from': 'from', '--to': 'to', '--out': 'out' }[rest[i]];
    if (!key || rest[i + 1] === undefined) return null;
    options[key] = rest[i + 1];
  }
  const [from, to] = [options.from, options.to].map((text) => (TIME.test(text) ? Date.parse(text) : NaN));
  return options.out && from < to ? { command, out: options.out, from: new Date(from - EDGE_MS).toISOString(), to: new Date(to + EDGE_MS).toISOString() } : null;
}

export async function main(argv, { env = process.env, wrangler = runWrangler, buildBundle = build, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const options = parseArgs(argv);
  if (!options) {
    console.error('usage: cloudflare.mjs deploy | cloudflare.mjs records --from ISO --to ISO --out FILE');
    return EXIT_USAGE;
  }
  const missing = NEEDS[options.command].filter((name) => !env[name]);
  if (missing.length > 0) {
    console.error(`fleet-write-service: PREREQUISITE NOT MET, nothing was sent. Not set: ${missing.join(', ')}. README.md, "Settings", says where each one goes.`);
    return EXIT_PREREQUISITE;
  }
  try {
    return options.command === 'deploy' ? await deploy({ env, wrangler, buildBundle, sleep, fetchImpl, now }) : records({ options, env, wrangler });
  } catch (error) {
    // A child process's error repeats its command line and output; its own text is already on stderr.
    console.error(`fleet-write-service: ${options.command} FAILED: ${error.status === undefined ? error.message : `wrangler exited ${error.status}, its own message is above`}`);
    return EXIT_FAILED;
  }
}

if (isEntrypoint(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
