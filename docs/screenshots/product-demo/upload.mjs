#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// upload: keep a film, or what it was made from, in private cloud storage (Cloudflare R2).
//
//   node docs/screenshots/product-demo/upload.mjs draft <film.mp4>...     a film to look at; deleted after 30 days
//   node docs/screenshots/product-demo/upload.mjs archive <dir> <name>    everything in <dir>, kept, under <name>/
//   node docs/screenshots/product-demo/upload.mjs link <draft|archive> <key>    a new link to one of them
//
// Neither bucket is public. A link opens one file, for whoever has it, and stops working after 7 days.
// Nothing here publishes a film: www.objectos.ai does that, with its own command and its own bucket.
//
// It needs curl, and R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY. It ignores R2_BUCKET, which
// names the public bucket where the website's command runs. Exit codes: 2 for a missing option, file or
// variable, 6 when the storage refuses or holds something else than was sent.

import { spawnSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Refusal } from './refusal.mjs';

const BUCKETS = { draft: 'objectos-video-drafts', archive: 'objectos-video-archive' };
const WEEK = 7 * 24 * 3600; // the longest a signed link may last
const USAGE = 'usage: upload.mjs draft <film.mp4>... | archive <dir> <name> | link <draft|archive> <key>';
const TYPES = {
  '.mp4': 'video/mp4', '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.md': 'text/markdown; charset=utf-8',
};
// Rebuilt from the rest, or not part of a film.
const SKIP = new Set(['node_modules', '.git', '.DS_Store']);

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const encode = (text) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** An address that allows `method` on one object (or on the bucket, without a key) for `seconds`: AWS Signature V4. */
export function sign({ method, bucket, key = '', query = {}, seconds = 3600, env = process.env, now = new Date(), region = 'auto', host = `${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` }) {
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const scope = `${time.slice(0, 8)}/${region}/s3/aws4_request`;
  const path = `/${[bucket, ...key.split('/')].filter(Boolean).map(encode).join('/')}`;
  const search = Object.entries({
    ...query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${env.R2_ACCESS_KEY_ID}/${scope}`,
    'X-Amz-Date': time,
    'X-Amz-Expires': String(seconds),
    'X-Amz-SignedHeaders': 'host',
  }).map(([name, value]) => `${encode(name)}=${encode(value)}`).sort().join('&');
  const request = [method, path, search, `host:${host}`, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const signingKey = scope.split('/').reduce((k, part) => hmac(k, part), `AWS4${env.R2_SECRET_ACCESS_KEY}`);
  const signature = hmac(signingKey, ['AWS4-HMAC-SHA256', time, scope, sha256(request)].join('\n')).toString('hex');
  return `https://${host}${path}?${search}&X-Amz-Signature=${signature}`;
}

/** curl, with the signed address on stdin: in the arguments, every process on the machine could read it. */
function curl(url, what, options = []) {
  const { status, stdout, stderr, error } = spawnSync('curl', ['-sS', '--fail-with-body', '--retry', '3', ...options, '--config', '-'], { input: `url = "${url}"\n`, encoding: 'utf8', maxBuffer: 1 << 26 });
  if (status !== 0) throw new Refusal(6, `${what}: ${error?.message ?? `${stderr.trim()} ${/<Message>([^<]*)/.exec(stdout)?.[1] ?? ''}`.trim()}`);
  return stdout;
}

/** The key and MD5 of every object under a prefix. An object sent in one piece has its MD5 as its ETag. */
function listed(bucket, prefix) {
  const found = new Map();
  let token;
  do {
    const page = curl(sign({ method: 'GET', bucket, query: { 'list-type': '2', 'encoding-type': 'url', prefix, ...(token && { 'continuation-token': token }) } }), `list ${bucket}/${prefix}`);
    for (const [, item] of page.matchAll(/<Contents>(.*?)<\/Contents>/gs)) {
      found.set(decodeURIComponent(/<Key>(.*?)<\/Key>/s.exec(item)[1].replaceAll('+', ' ')), /<ETag>(?:&quot;|")?([0-9a-f]+)/.exec(item)?.[1]);
    }
    token = /<NextContinuationToken>(.*?)<\/NextContinuationToken>/s.exec(page)?.[1];
  } while (token);
  return found;
}

function put(bucket, key, file) {
  const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
  curl(sign({ method: 'PUT', bucket, key, seconds: 12 * 3600 }), `upload ${file}`, ['--upload-file', file, '--header', `Content-Type: ${type}`]);
}

const md5 = (file) => createHash('md5').update(readFileSync(file)).digest('hex');
const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
const link = (bucket, key) => sign({ method: 'GET', bucket, key, seconds: WEEK });

function check(bucket, prefix, sums) {
  const held = listed(bucket, prefix);
  for (const [key, sum] of sums) if (held.get(key) !== sum) throw new Refusal(6, `${bucket}/${key} is ${held.has(key) ? 'not the file that was sent' : 'missing'}`);
}

/** One film per key: the day, the file's name and its content, so that a new cut never replaces an old one. */
function draft(files) {
  for (const file of files) if (extname(file) !== '.mp4' || !existsSync(file)) throw new Refusal(2, `not an MP4 file: ${file}`);
  for (const file of files) {
    const sum = md5(file);
    const key = `${new Date().toISOString().slice(0, 10)}/${basename(file, '.mp4')}-${sum.slice(0, 8)}.mp4`;
    put(BUCKETS.draft, key, file);
    check(BUCKETS.draft, key, [[key, sum]]);
    console.log(`${key}  ${mb(statSync(file).size)}\n${link(BUCKETS.draft, key)}`);
  }
}

/** Sends what the archive does not hold yet, or holds in another version. Deletes nothing there. */
function archive(dir, name) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Refusal(2, `no such directory: ${dir}`);
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(name)) throw new Refusal(2, `"${name}" is not a name for the archive: letters, digits, "-", "_", "." and "/"`);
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
  const held = listed(BUCKETS.archive, `${name}/`);
  const sums = new Map();
  let sent = 0;
  let bytes = 0;
  for (const file of files) {
    const key = `${name}/${relative(dir, file).split(sep).join('/')}`;
    sums.set(key, md5(file));
    if (held.get(key) === sums.get(key)) continue;
    put(BUCKETS.archive, key, file);
    sent += 1;
    bytes += statSync(file).size;
  }
  check(BUCKETS.archive, `${name}/`, sums);
  console.log(`${BUCKETS.archive}/${name}/: ${files.length} files, ${sent} of them sent now (${mb(bytes)}), all checked`);
}

function main([command, ...args]) {
  const known = { draft: args.length > 0, archive: args.length === 2, link: args.length === 2 && Object.hasOwn(BUCKETS, args[0]) };
  if (!Object.hasOwn(known, command ?? '') || !known[command]) throw new Refusal(2, USAGE);
  const missing = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].filter((name) => !process.env[name]);
  if (missing.length) throw new Refusal(2, `not set: ${missing.join(', ')}. The person who looks after the environment adds them there; never ask for a key in chat`);
  if (command === 'draft') draft(args);
  else if (command === 'archive') archive(args[0], args[1]);
  else {
    curl(sign({ method: 'HEAD', bucket: BUCKETS[args[0]], key: args[1] }), `${BUCKETS[args[0]]}/${args[1]}`, ['--head', '--output', '/dev/null']);
    console.log(link(BUCKETS[args[0]], args[1]));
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
