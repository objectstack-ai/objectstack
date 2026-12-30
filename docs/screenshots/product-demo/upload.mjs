#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// upload: keep a film and what it was made from in private cloud storage (Cloudflare R2).
//
//   node docs/screenshots/product-demo/upload.mjs film <product>/<film> <film.mp4>...  keep a film, print a link
//   node docs/screenshots/product-demo/upload.mjs dir <product>/<film> <dir>            keep what it was made from
//   node docs/screenshots/product-demo/upload.mjs get <name> <dir>     fetch what is kept under <name>/ into <dir>
//   node docs/screenshots/product-demo/upload.mjs list [<name>]        the keys of all that is kept, or under <name>
//   node docs/screenshots/product-demo/upload.mjs link <key>           a new link to a file that is kept
//   node docs/screenshots/product-demo/upload.mjs delete <key>         delete that one file, for good
//
// Where things are: <product>/<film>/films/ holds the 4K films, one for every cut, with the day in the name, and
// <product>/<film>/source/ holds voice, screens and data. <product> is the one the film is about, not the website
// that shows it: one film can be on several websites.
//
// The bucket is not public. A link opens one file, for whoever has it, and stops working after 7 days.
// Nothing here publishes a film: www.objectos.ai does that, with its own command and its own bucket.
//
// It needs curl. With R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY set, it signs its links itself.
// Without them GitHub signs them (storage-relay.mjs): that needs the gh command and an account that can write to
// objectstack-ai/objectstack, takes about half a minute, and does everything but `delete`. It ignores R2_BUCKET,
// which names the public bucket where the website's command runs. Exit codes: 2 for a missing option, file or
// command, 6 when GitHub or the storage refuses, or the storage holds something else than was sent.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Refusal } from './refusal.mjs';
import { ask } from './storage-relay.mjs';
import { BUCKET, KEYS, PRODUCTS, WEEK, sign } from './storage-sign.mjs';

const USAGE = 'usage: upload.mjs film <product>/<film> <film.mp4>... | dir <product>/<film> <dir> | get <name> <dir> | list [<name>] | link <key> | delete <key>';
const TYPES = {
  '.mp4': 'video/mp4', '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.md': 'text/markdown; charset=utf-8',
};
// Rebuilt from the rest, or not part of a film.
const SKIP = new Set(['node_modules', '.git', '.DS_Store']);

/** Links that GitHub has signed, by request; empty where the keys are set. */
const links = new Map();
const keyless = () => KEYS.some((name) => !process.env[name]);

/** Has GitHub sign all of these at once. One by one, each would take half a minute. */
function prepare(requests) {
  if (!keyless()) return;
  const wanted = requests.filter((request) => !links.has(JSON.stringify(request)));
  if (wanted.length) ask(wanted).forEach((link, at) => links.set(JSON.stringify(wanted[at]), link));
}

/** A link for one request: signed here with the keys, or by GitHub without them. */
function signed(request) {
  if (!keyless()) return sign(request);
  prepare([request]);
  return links.get(JSON.stringify(request));
}

const sending = (key) => ({ method: 'PUT', key });
const fetching = (key) => ({ method: 'GET', key });
const playing = (key) => ({ method: 'GET', key, seconds: WEEK });
const listing = (prefix, token) => ({ method: 'GET', query: { 'list-type': '2', 'encoding-type': 'url', prefix, ...(token && { 'continuation-token': token }) } });

/** curl, with the signed address on stdin: in the arguments, every process on the machine could read it. */
function curl(url, what, options = []) {
  const { status, stdout, stderr, error } = spawnSync('curl', ['-sS', '--fail-with-body', '--retry', '3', ...options, '--config', '-'], { input: `url = "${url}"\n`, encoding: 'utf8', maxBuffer: 1 << 26 });
  if (status !== 0) throw new Refusal(6, `${what}: ${error?.message ?? `${stderr.trim()} ${/<Message>([^<]*)/.exec(stdout)?.[1] ?? ''}`.trim()}`);
  return stdout;
}

/** The key and MD5 of every object under a prefix. An object sent in one piece has its MD5 as its ETag. */
function listed(prefix) {
  const found = new Map();
  let token;
  do {
    const page = curl(signed(listing(prefix, token)), `list ${BUCKET}/${prefix}`);
    for (const [, item] of page.matchAll(/<Contents>(.*?)<\/Contents>/gs)) {
      found.set(decodeURIComponent(/<Key>(.*?)<\/Key>/s.exec(item)[1].replaceAll('+', ' ')), /<ETag>(?:&quot;|")?([0-9a-f]+)/.exec(item)?.[1]);
    }
    token = /<NextContinuationToken>(.*?)<\/NextContinuationToken>/s.exec(page)?.[1];
  } while (token);
  return found;
}

function put(key, file) {
  const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
  curl(signed(sending(key)), `upload ${file}`, ['--upload-file', file, '--header', `Content-Type: ${type}`]);
}

const md5 = (file) => createHash('md5').update(readFileSync(file)).digest('hex');
const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
const link = (key) => signed(playing(key));

function check(prefix, sums) {
  const held = listed(prefix);
  for (const [key, sum] of sums) if (held.get(key) !== sum) throw new Refusal(6, `${BUCKET}/${key} is ${held.has(key) ? 'not the file that was sent' : 'missing'}`);
}

/** Refuses a name that is not <product>/<film>, so that everything stays where people look for it. */
function named(name) {
  const [product, film, ...rest] = name.split('/');
  if (!PRODUCTS.includes(product) || rest.length || !/^[a-z0-9][a-z0-9-]*$/.test(film ?? '')) throw new Refusal(2, `"${name}" is not <product>/<film>: the product is ${PRODUCTS.join(', ')}; the film is lower case, with "-" between words`);
  return name;
}

/** One film per key: the day, the file's name and its content, so that a new cut never replaces an old one. */
function film(name, files) {
  for (const file of files) if (extname(file) !== '.mp4' || !existsSync(file)) throw new Refusal(2, `not an MP4 file: ${file}`);
  const films = files.map((file) => {
    const sum = md5(file);
    return { file, sum, key: `${named(name)}/films/${new Date().toISOString().slice(0, 10)}-${basename(file, '.mp4')}-${sum.slice(0, 8)}.mp4` };
  });
  prepare(films.flatMap(({ key }) => [sending(key), listing(key), playing(key)]));
  for (const { file, sum, key } of films) {
    put(key, file);
    check(key, [[key, sum]]);
    console.log(`${key}  ${mb(statSync(file).size)}\n${link(key)}`);
  }
}

/** Sends what the bucket does not hold yet, or holds in another version. Deletes nothing there. */
function directory(name, dir) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Refusal(2, `no such directory: ${dir}`);
  const prefix = `${named(name)}/source/`;
  const files = [];
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      if (entry.isDirectory()) walk(join(at, entry.name));
      else if (entry.isFile()) files.push(join(at, entry.name));
      else console.log(`left out, not a file: ${join(at, entry.name)}`);
    }
  };
  walk(dir);
  const sources = files.map((file) => ({ file, sum: md5(file), key: `${prefix}${relative(dir, file).split(sep).join('/')}` }));
  const held = listed(prefix);
  const changed = sources.filter(({ key, sum }) => held.get(key) !== sum);
  prepare(changed.map(({ key }) => sending(key)));
  let sent = 0;
  let bytes = 0;
  for (const { file, key } of changed) {
    put(key, file);
    sent += 1;
    bytes += statSync(file).size;
  }
  check(prefix, sources.map(({ key, sum }) => [key, sum]));
  console.log(`${BUCKET}/${prefix}: ${files.length} files, ${sent} of them sent now (${mb(bytes)}), all checked`);
}

/** Fetches what is kept under a name. Overwrites nothing: a file already there with other content stops it. */
function get(name, dir) {
  const prefix = `${name.replace(/\/+$/, '')}/`;
  const held = listed(prefix);
  if (!held.size) throw new Refusal(2, `nothing is kept under ${BUCKET}/${prefix}`);
  const root = resolve(dir);
  const wanted = [...held].map(([key, sum]) => ({ key, sum, file: resolve(root, key.slice(prefix.length)) }));
  for (const { key, sum, file } of wanted) {
    if (!file.startsWith(root + sep)) throw new Refusal(6, `${key} would land outside ${root}`);
    if (existsSync(file) && md5(file) !== sum) throw new Refusal(2, `${file} is there already and differs from the one that is kept`);
  }
  const absent = wanted.filter(({ file }) => !existsSync(file));
  prepare(absent.map(({ key }) => fetching(key)));
  for (const { key, sum, file } of absent) {
    mkdirSync(dirname(file), { recursive: true });
    curl(signed(fetching(key)), `fetch ${key}`, ['--output', file]);
    if (md5(file) !== sum) throw new Refusal(6, `${file} is not the file that is kept`);
  }
  console.log(`${root}: ${wanted.length} files from ${BUCKET}/${prefix}, all checked`);
}

function main([command, ...args]) {
  const known = { film: args.length > 1, dir: args.length === 2, get: args.length === 2, list: args.length < 2, link: args.length === 1, delete: args.length === 1 };
  if (!Object.hasOwn(known, command ?? '') || !known[command]) throw new Refusal(2, USAGE);
  if (command === 'delete' && keyless()) throw new Refusal(2, `deleting needs ${KEYS.join(', ')}, and they are not set here: GitHub signs no deletion. Never ask for a key in chat`);
  if (command === 'film') film(args[0], args.slice(1));
  else if (command === 'dir') directory(args[0], args[1]);
  else if (command === 'get') get(args[0], args[1]);
  else if (command === 'list') for (const key of listed(args[0] ?? '').keys()) console.log(key);
  else {
    const there = { method: 'HEAD', key: args[0] };
    if (command === 'link') prepare([there, playing(args[0])]);
    curl(signed(there), `${BUCKET}/${args[0]}`, ['--head', '--output', '/dev/null']);
    if (command === 'link') console.log(link(args[0]));
    else {
      curl(signed({ method: 'DELETE', key: args[0] }), `delete ${args[0]}`, ['--request', 'DELETE']);
      if (listed(args[0]).has(args[0])) throw new Refusal(6, `${BUCKET}/${args[0]} is still there`);
      console.log(`deleted ${BUCKET}/${args[0]}`);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exit(err instanceof Refusal ? err.code : 1);
  }
}
