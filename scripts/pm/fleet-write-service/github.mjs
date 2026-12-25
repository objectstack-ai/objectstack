// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/github — the service's own calls to GitHub: a token narrowed to one repository, and the check runs
 * it answers with. The writes a seat asked for are not here: they are `executeFleetWrite`'s.
 *
 * The App key can mint every permission the App holds. This file asks for `checks` on the board, and on the stroke's one
 * repository for `WRITE_PERMISSIONS` and what `FURTHER_PERMISSIONS` adds for its ops. A token with more is made for its
 * one stroke and revoked after it (`release`). ⛔ Nothing here logs, and no error carries an answer's text.
 */

import { buildAppJwt, readPrivateKey } from '../fleet-token.mjs';
import { RELAY_REPO } from '../fleet-write/ops.mjs';
import { ANSWER_COMMIT, checkRunNamed, checkRunsPath, readsPublic } from '../fleet-write/service-route.mjs';

export const API = 'https://api.github.com';
/** What every stroke gets. Comments and labels on a pull request need the second. */
export const WRITE_PERMISSIONS = Object.freeze({ issues: 'write', pull_requests: 'write', metadata: 'read' });
/**
 * What these ops spend beside that, as the op table has it for the last two. It lists `pull-requests` alone for the
 * first two; the relay's token has always held `contents` as well, so less was never measured. ⛔ Nothing in the op
 * table writes a file with either right.
 */
export const FURTHER_PERMISSIONS = Object.freeze({
  pr_ready: Object.freeze({ contents: 'write' }),
  pr_draft: Object.freeze({ contents: 'write' }),
  automerge_enable: Object.freeze({ contents: 'write', workflows: 'write' }),
  automerge_disable: Object.freeze({ contents: 'write' }),
});
export const ANSWER_PERMISSIONS = Object.freeze({ checks: 'write' });
/** Longer than any answer GitHub gives, short enough that one lost connection does not hold every seat's writes. */
const CALL_TIMEOUT_MS = 20_000;
/** GitHub's tokens live an hour and outlive the key that minted them. Used this long only, so that deleting the key stops the service soon. */
export const TOKEN_KEEP_MS = 4 * 60_000;
/** A repository that read as public is not asked about again for this long, so a short outage or back-off turns no stroke away. */
export const PUBLIC_KEEP_MS = 10 * 60_000;

/** GitHub refuses a request without a `user-agent`, and the Workers runtime sends none. */
export function githubFetch(fetchImpl = globalThis.fetch) {
  return (url, init = {}) => fetchImpl(url, { ...init, headers: { ...init.headers, 'user-agent': 'fleet-write-service' }, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
}

export class GitHubRefusal extends Error {
  /** `final`: a refusal that asking again will not change. */
  constructor(what, { status, limited }) {
    super(`${what} answered HTTP ${status}`);
    this.status = status;
    this.final = status >= 400 && status < 500 && !limited;
  }
}

/** `noteAnswer` is told every answer and says whether it asks to back off (`pace.mjs`). */
export function createGitHub({ appId, privateKey, fetch: fetchImpl, now, noteAnswer }) {
  const send = githubFetch(fetchImpl);
  const tokens = new Map();
  const publicUntil = new Map();
  const single = new Set();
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
      return { status: 0, json: null, limited: false };
    }
    const json = await response.json().catch(() => null);
    return { status: response.status, json, limited: noteAnswer({ status: response.status, headers: response.headers, body: json }) };
  };

  async function tokenFor(repo, permissions, { keep = true } = {}) {
    const slot = `${repo} ${Object.keys(permissions).join()}`;
    const held = tokens.get(slot);
    if (held && held.until > now()) return held.token;
    const { jwt } = buildAppJwt({ appId, key: readPrivateKey(privateKey).key, nowS: Math.floor(now() / 1000) });
    if (installation === null) {
      const found = await call('GET', `/repos/${RELAY_REPO}/installation`, jwt);
      if (found.status !== 200 || !Number.isInteger(found.json?.id)) throw new GitHubRefusal('the App installation', found);
      installation = found.json.id;
    }
    const minted = await call('POST', `/app/installations/${installation}/access_tokens`, jwt, { repositories: [repo.split('/')[1]], permissions });
    if (minted.status !== 201 || typeof minted.json?.token !== 'string') throw new GitHubRefusal('the token mint', minted);
    if (keep) tokens.set(slot, { token: minted.json.token, until: now() + TOKEN_KEEP_MS });
    else single.add(minted.json.token);
    return minted.json.token;
  }

  const board = async (method, path, body) => call(method, path, await tokenFor(RELAY_REPO, ANSWER_PERMISSIONS), body);

  return {
    writeToken({ repo, actions }) {
      const further = Object.assign({}, ...actions.map(({ op }) => FURTHER_PERMISSIONS[op]));
      return tokenFor(repo, { ...WRITE_PERMISSIONS, ...further }, { keep: Object.keys(further).length === 0 });
    },
    /** Revokes a token made for one stroke. One GitHub does not take back, or whose stroke a restart cut off, ends by itself within the hour. */
    async release(token) {
      if (single.delete(token)) await call('DELETE', '/installation/token', token);
    },
    /** Whether the target reads as public. ⛔ Whatever goes wrong on the way is a no. */
    async isPublic(repo) {
      if (publicUntil.get(repo) > now()) return true;
      try {
        if (!readsPublic(await call('GET', `/repos/${repo}`, await tokenFor(repo, WRITE_PERMISSIONS)))) return false;
      } catch {
        return false;
      }
      publicUntil.set(repo, now() + PUBLIC_KEEP_MS);
      return true;
    },
    /**
     * The id of the check run made, or of the one already there: a create whose answer was lost is not made twice.
     * `again` (an earlier try may have made it) looks before it makes one, and makes none when it cannot look.
     */
    async createCheck(name, fields, { again = false } = {}) {
      const existing = async () => {
        const listed = await board('GET', checkRunsPath(name));
        const found = listed.status === 200 ? checkRunNamed(name, listed.json) : undefined;
        if (found) await this.updateCheck(found.id, fields);
        return { listed, id: found?.id ?? null, read: found !== undefined };
      };
      if (again) {
        const { listed, id, read } = await existing();
        if (id !== null) return id;
        if (!read) throw new GitHubRefusal('the check run list', listed);
      }
      const made = await board('POST', `/repos/${RELAY_REPO}/check-runs`, { name, head_sha: ANSWER_COMMIT, ...fields });
      if (made.status === 201 && Number.isInteger(made.json?.id)) return made.json.id;
      const { id } = await existing();
      if (id !== null) return id;
      throw new GitHubRefusal('the check run', made);
    },
    async updateCheck(id, fields) {
      const updated = await board('PATCH', `/repos/${RELAY_REPO}/check-runs/${id}`, fields);
      if (updated.status !== 200) throw new GitHubRefusal('the check run update', updated);
    },
  };
}
