#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// storage-relay: signed links to the film library for a machine that holds no storage key.
//
// The keys are secrets of this repository, which only GitHub Actions can read. `ask` runs on the machine with the
// film: it sends the list of links it needs as one `repository_dispatch`, which GitHub accepts only from an account
// that can write to this repository. `.github/workflows/film-storage.yml` starts this file on the runner, which
// signs them. The film itself never passes through GitHub: the machine sends it straight to the storage.
//
// This repository is public, and so are its run logs. The answer is therefore sealed to a key pair made for this
// one request, with the fleet relay's own envelope (scripts/pm/fleet-write/ops.mjs), and comes back as notices on
// the run. The runner prints no key of an object, no link and no reason that quotes one.
//
// The runner signs what `refused` lets through and nothing else: sending a file to its place, fetching one, and
// listing. It never signs a deletion, and never anything outside the library.

import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { advisoryReadKeyFailure, advisoryReadParts, openAdvisoryRead, sealAdvisoryRead } from '../../../scripts/pm/fleet-write/ops.mjs';
import { Refusal } from './refusal.mjs';
import { KEYS, PRODUCTS, WEEK, sign } from './storage-sign.mjs';

const REPO = 'objectstack-ai/objectstack';
const EVENT = 'film-storage';
const HOUR = 3600;
const MOST_LINKS = 500; // in one request: their signatures fit the ten notices that a step may print
const MOST_BYTES = 48_000; // of one request: GitHub refuses a payload over 64 KB
const PATIENCE = 5 * 60_000;
const PLACE = new RegExp(`^(?:${PRODUCTS.join('|')})/[a-z0-9][a-z0-9-]*/(?:films|source)/.`);
const LISTING = new Set(['list-type', 'encoding-type', 'prefix', 'continuation-token']);

/** What binds an answer to its request. Neither end sends it. */
const bound = (id) => Buffer.from(`${EVENT} request=${id}`, 'utf8');

/** Why the runner does not sign this request, or null when it does. Never quotes the request. */
export function refused(request) {
  if (request === null || typeof request !== 'object') return 'is not an object';
  const { method, key = '', query = {}, seconds = HOUR, ...rest } = request;
  if (Object.keys(rest).length) return 'has a field that is not known';
  if (typeof key !== 'string' || key.length > 1024 || /\p{Cc}/u.test(key) || key.split('/').some((part) => part === '.' || part === '..')) return 'has no proper key';
  if (query === null || typeof query !== 'object' || Object.values(query).some((value) => typeof value !== 'string')) return 'has no proper query';
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > (method === 'GET' && key ? WEEK : HOUR)) return 'asks for a link that lasts too long';
  const names = Object.keys(query);
  if (method === 'GET' && !key) return query['list-type'] === '2' && names.every((name) => LISTING.has(name)) ? null : 'is not a listing';
  if (names.length) return 'has a query';
  if (method === 'PUT') return PLACE.test(key) ? null : 'does not send a file to <product>/<film>/films/ or <product>/<film>/source/';
  return key && (method === 'GET' || method === 'HEAD') ? null : 'is not sending, fetching or listing';
}

/** The runner's half: signs the requests of the event and prints the sealed answer. */
function answer(env) {
  const { request_id: id, public_key: publicKey, requests } = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')).client_payload ?? {};
  if (!/^[0-9a-f-]{36}$/.test(id ?? '')) throw new Refusal(2, 'request_id is not a UUID');
  const badKey = advisoryReadKeyFailure(publicKey);
  if (badKey) throw new Refusal(2, `public_key ${badKey}`);
  if (!Array.isArray(requests) || !requests.length || requests.length > MOST_LINKS) throw new Refusal(2, `there are no requests, or more than ${MOST_LINKS}`);
  requests.forEach((request, at) => {
    const why = refused(request);
    if (why) throw new Refusal(2, `request ${at + 1} ${why}`);
  });
  const missing = KEYS.filter((name) => !env[name]);
  if (missing.length) throw new Refusal(2, `this repository has no secret named ${missing.map((name) => `FILM_LIBRARY_${name}`).join(', ')}`);
  // Only the signature is new to the other side: it builds the rest of each link from its own request.
  const now = new Date();
  const signatures = requests.map((request) => Buffer.from(sign({ ...request, env, now }).slice(-64), 'hex').toString('base64url'));
  const plaintext = [env.R2_ACCOUNT_ID, env.R2_ACCESS_KEY_ID, now.toISOString(), ...signatures].join('\n');
  const parts = advisoryReadParts(sealAdvisoryRead({ plaintext, publicKey, aad: bound(id) }));
  if (!parts) throw new Refusal(2, 'the answer is too long');
  for (const [at, part] of parts.entries()) console.log(`::notice title=${EVENT} ${at + 1}/${parts.length}::${part}`);
}

function github(path, body) {
  const { status, stdout, stderr, error } = spawnSync('gh', ['api', path, ...(body ? ['--method', 'POST', '--input', '-'] : [])], { input: body && JSON.stringify(body), encoding: 'utf8', maxBuffer: 1 << 26 });
  if (error?.code === 'ENOENT') throw new Refusal(2, 'no storage key is set here, and GitHub, which can sign instead, needs the gh command');
  if (status !== 0) throw new Refusal(6, `GitHub, ${path}: ${error?.message ?? stderr.trim()}`);
  return stdout ? JSON.parse(stdout) : null;
}

/** The notices or the errors of a finished run. */
function annotations(run) {
  return github(`repos/${REPO}/actions/runs/${run.id}/jobs`).jobs
    .flatMap((job) => github(`repos/${REPO}/check-runs/${/\d+$/.exec(job.check_run_url)[0]}/annotations?per_page=100`));
}

function askOnce(requests) {
  const id = randomUUID();
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  github(`repos/${REPO}/dispatches`, {
    event_type: EVENT,
    client_payload: { request_id: id, public_key: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), requests },
  });
  const until = Date.now() + PATIENCE;
  let run;
  while (run?.status !== 'completed') {
    if (Date.now() > until) throw new Refusal(6, `GitHub did not sign the links within ${PATIENCE / 60_000} minutes: ${run?.html_url ?? `no run named ${EVENT} ${id}`}`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000);
    run = github(`repos/${REPO}/actions/workflows/film-storage.yml/runs?event=repository_dispatch&per_page=50`).workflow_runs.find((one) => one.display_title === `${EVENT} ${id}`);
  }
  const notes = annotations(run);
  if (run.conclusion !== 'success') throw new Refusal(6, `GitHub did not sign the links: ${notes.find((note) => note.title === EVENT)?.message ?? run.conclusion} (${run.html_url})`);
  const parts = notes.map((note) => ({ note, at: new RegExp(`^${EVENT} (\\d+)/\\d+$`).exec(note.title ?? '')?.[1] })).filter(({ at }) => at).sort((a, b) => a.at - b.at);
  let plaintext;
  try {
    plaintext = openAdvisoryRead({ sealed: parts.map(({ note }) => note.message).join(''), privateKey, aad: bound(id) });
  } catch {
    throw new Refusal(6, `the answer of ${run.html_url} does not open`);
  }
  const [account, accessKey, now, ...signatures] = plaintext.split('\n');
  const env = { R2_ACCOUNT_ID: account, R2_ACCESS_KEY_ID: accessKey, R2_SECRET_ACCESS_KEY: '' };
  return requests.map((request, at) => sign({ ...request, env, now: new Date(now) }).slice(0, -64) + Buffer.from(signatures[at], 'base64url').toString('hex'));
}

/** A signed link for every request, in order. Each group of up to 500 takes one run, about half a minute. */
export function ask(requests) {
  const groups = [];
  let bytes = Infinity;
  for (const request of requests) {
    const size = Buffer.byteLength(JSON.stringify(request)) + 1;
    if (bytes + size > MOST_BYTES || groups.at(-1).length === MOST_LINKS) {
      groups.push([]);
      bytes = 0;
    }
    groups.at(-1).push(request);
    bytes += size;
  }
  return groups.flatMap(askOnce);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    answer(process.env);
  } catch (err) {
    // Another error's own words could quote the request, and this log is public.
    console.log(`::error title=${EVENT}::${err instanceof Refusal ? err.message : `failed: ${err.name}`}`);
    process.exit(err instanceof Refusal ? err.code : 1);
  }
}
