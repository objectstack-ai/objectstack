// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/github — the service's own calls to GitHub: a token narrowed to one repository, and the check runs
 * it answers with. The writes a seat asked for are not here: they are `executeFleetWrite`'s.
 *
 * The App key can mint every permission the App holds. This file asks for two sets only: `WRITE_PERMISSIONS` on the
 * stroke's one repository, and `checks` on the board. ⛔ Nothing here logs, and no error carries an answer's text.
 */

import { buildAppJwt, readPrivateKey } from '../fleet-token.mjs';
import { RELAY_REPO } from '../fleet-write/ops.mjs';
import { ANSWER_COMMIT, checkRunNamed, checkRunsPath } from '../fleet-write/service-route.mjs';

export const API = 'https://api.github.com';
/** What the ops the service takes spend. Comments and labels on a pull request need the second. */
export const WRITE_PERMISSIONS = Object.freeze({ issues: 'write', pull_requests: 'write', metadata: 'read' });
export const ANSWER_PERMISSIONS = Object.freeze({ checks: 'write' });
/** Longer than any answer GitHub gives, short enough that one lost connection does not hold every seat's writes. */
const CALL_TIMEOUT_MS = 20_000;
/** A token is dropped this long before it expires, so no stroke starts on one that ends under it. */
const TOKEN_MARGIN_MS = 10 * 60_000;

/** GitHub refuses a request without a `user-agent`, and the Workers runtime sends none. */
export function githubFetch(fetchImpl = globalThis.fetch) {
  return (url, init = {}) => fetchImpl(url, { ...init, headers: { ...init.headers, 'user-agent': 'fleet-write-service' }, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
}

export class GitHubRefusal extends Error {
  constructor(what, status) {
    super(`${what} answered HTTP ${status}`);
    this.status = status;
  }
}

export function createGitHub({ appId, privateKey, fetch: fetchImpl, now }) {
  const send = githubFetch(fetchImpl);
  const tokens = new Map();
  let installation = null;

  const call = async (method, path, bearer, body) => {
    let response;
    try {
      response = await send(`${API}${path}`, {
        method,
        headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', authorization: `Bearer ${bearer}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      return { status: 0, json: null };
    }
    return { status: response.status, json: await response.json().catch(() => null) };
  };

  async function tokenFor(repo, permissions) {
    const slot = `${repo} ${Object.keys(permissions).join()}`;
    const held = tokens.get(slot);
    if (held && held.until > now()) return held.token;
    const { jwt } = buildAppJwt({ appId, key: readPrivateKey(privateKey).key, nowS: Math.floor(now() / 1000) });
    if (installation === null) {
      const found = await call('GET', `/repos/${RELAY_REPO}/installation`, jwt);
      if (found.status !== 200 || !Number.isInteger(found.json?.id)) throw new GitHubRefusal('the App installation', found.status);
      installation = found.json.id;
    }
    const minted = await call('POST', `/app/installations/${installation}/access_tokens`, jwt, { repositories: [repo.split('/')[1]], permissions });
    if (minted.status !== 201 || typeof minted.json?.token !== 'string') throw new GitHubRefusal('the token mint', minted.status);
    tokens.set(slot, { token: minted.json.token, until: Date.parse(minted.json.expires_at) - TOKEN_MARGIN_MS });
    return minted.json.token;
  }

  const board = async (method, path, body) => call(method, path, await tokenFor(RELAY_REPO, ANSWER_PERMISSIONS), body);

  return {
    writeToken: (repo) => tokenFor(repo, WRITE_PERMISSIONS),
    /** The id of the check run made, or of the one already there: a create whose answer was lost is not made twice. */
    async createCheck(name, fields) {
      const made = await board('POST', `/repos/${RELAY_REPO}/check-runs`, { name, head_sha: ANSWER_COMMIT, ...fields });
      if (made.status === 201 && Number.isInteger(made.json?.id)) return made.json.id;
      const listed = await board('GET', checkRunsPath(name));
      const found = listed.status === 200 ? checkRunNamed(name, listed.json) : null;
      if (found) {
        await this.updateCheck(found.id, fields);
        return found.id;
      }
      throw new GitHubRefusal('the check run', made.status);
    },
    async updateCheck(id, fields) {
      const { status } = await board('PATCH', `/repos/${RELAY_REPO}/check-runs/${id}`, fields);
      if (status !== 200) throw new GitHubRefusal('the check run update', status);
    },
  };
}
