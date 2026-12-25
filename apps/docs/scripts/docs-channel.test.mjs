import assert from 'node:assert/strict';
import { test } from 'vitest';
import { CHANNELS, branchProblem, liveProblem, pageUrl, refuseRun, releaseBranch, yamlScalar } from './docs-channel.mjs';

const MAIN = 'refs/heads/main';

test('a run without the deploy token is refused, whichever channel it builds', () => {
  for (const channel of ['released', 'next']) {
    assert.throws(() => refuseRun({ channel, ref: MAIN, hasToken: false }), /VERCEL_TOKEN/);
    assert.doesNotThrow(() => refuseRun({ channel, ref: MAIN, hasToken: true }));
  }
});

test('only main may deploy, and a pushed release branch only the released site', () => {
  const run = (channel, ref) => () => refuseRun({ channel, ref, hasToken: true });
  assert.throws(run('released', 'refs/heads/claude/issue-1-x'), /runs only from main/);
  assert.throws(run('released', undefined), /runs only from main/);
  assert.throws(run('next', 'refs/heads/docs-release/19'), /runs only from main/);
  assert.doesNotThrow(run('released', 'refs/heads/docs-release/19'));
});

test('a latest with no release branch is refused, and the branch to cut is named', () => {
  assert.match(branchProblem({ latest: '20.0.0', branch: undefined }), /no branch docs-release\/20\b/);
});

test('a release branch that describes another version is refused', () => {
  assert.match(branchProblem({ latest: '19.0.1', branch: { release: '19.0.0' } }), /docs-release\/19 describes 19\.0\.0/);
  assert.match(branchProblem({ latest: '19.0.1', branch: { release: undefined } }), /no release/);
  assert.equal(branchProblem({ latest: '19.0.1', branch: { release: '19.0.1' } }), undefined);
});

test('an unreadable or prerelease latest is refused, never guessed', () => {
  for (const latest of [undefined, '', '20.0.0-next.1']) assert.throws(() => releaseBranch(latest), /npm serves/);
});

test('only the released channel deploys to production', () => {
  assert.equal(CHANNELS.released.prod, '--prod');
  assert.equal(CHANNELS.next.prod, '');
  assert.notEqual(CHANNELS.next.origin, CHANNELS.released.origin);
});

test('the live check reads what a reader without an account gets', () => {
  const login = 'https://vercel.com/sso-api?url=x';
  assert.match(liveProblem({ channel: 'next', status: 302, location: login }), /Deployment Protection Exceptions/);
  assert.match(liveProblem({ channel: 'next', status: 404 }), /404/);
  assert.match(liveProblem({ channel: 'next', status: 200, robots: null }), /noindex/);
  assert.match(liveProblem({ channel: 'released', status: 200, robots: 'noindex' }), /noindex/);
  assert.equal(liveProblem({ channel: 'next', status: 200, robots: 'noindex' }), undefined);
  assert.equal(liveProblem({ channel: 'released', status: 200, robots: null }), undefined);
});

test('pages are listed under the address and the title the site gives them', () => {
  assert.equal(pageUrl('content/docs/index.mdx'), '/docs');
  assert.equal(pageUrl('content/docs/ai/index.mdx'), '/docs/ai');
  assert.equal(pageUrl('content/docs/ui/ui-spec.mdx'), '/docs/ui/ui-spec');
  assert.equal(yamlScalar(' "A \\"b\\": c"'), 'A "b": c');
  assert.equal(yamlScalar(" 'it''s'"), "it's");
  assert.equal(yamlScalar(' Plain — text'), 'Plain — text');
});
