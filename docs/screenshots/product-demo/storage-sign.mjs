// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The film library, and how a link to it is signed. `upload.mjs` signs with it where the keys are set;
// `storage-relay.mjs` does on GitHub's side for the machines that have none.

import { createHash, createHmac } from 'node:crypto';

export const BUCKET = 'objectos-video-library';
export const PRODUCTS = ['objectos', 'objectstack', 'hotcrm', 'hoterp'];
export const KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'];
export const WEEK = 7 * 24 * 3600; // the longest a signed link may last

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const encode = (text) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** An address that allows `method` on one object (or on the bucket, without a key) for `seconds`: AWS Signature V4. */
export function sign({ method, bucket = BUCKET, key = '', query = {}, seconds = 3600, env = process.env, now = new Date(), region = 'auto', host = `${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` }) {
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
