// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * qa-fixture `package-pair` — the scratch package pair the ADR-0150 addressing
 * items share, built and installed through the doors those items name.
 *
 * The three items are `api-backend.meta-qualified-item-read`,
 * `api-backend.actions-namespace-address` and
 * `api-backend.client-sdk-namespace-address`
 * (`docs/qa/platform-checklist/areas/api-backend.json`). Their fixtures each
 * describe the same two packages; this is the one command that makes them:
 *
 *   qa_a — manifest id com.qa.addr-a, namespace qa_a: pages qa_home (label
 *          'qa_a home') and qa_only_a, the object qa_a_ticket with an embedded
 *          script action escalate, and the object-less script action qa_a_ping.
 *   qa_b — manifest id com.qa.addr-b, namespace qa_b: a page qa_home (label
 *          'qa_b home') and a standalone script action escalate bound to
 *          qa_a_ticket, so its stack is `defineStack(…, { strict: false })`.
 *
 * Every action body returns `{ package, namespace, action }`, so a runner can
 * tell which handler ran. Each package is its own scratch app directory under
 * the run directory (never the shared examples), compiled with
 * `objectstack build` and installed with `objectstack package install
 * DIR/dist/objectstack.json`, both through the tree's own CLI; the installs
 * are spaced by the sign-in rate limit, as the items' fixtures say. Then one
 * qa_a_ticket record is found or created (its id is the items' RID), and the
 * pair is proved: each package answers `GET /api/v1/packages/ID`, and the
 * qualified page reads serve each package's page.
 *
 * The ids sit outside the platform's own `com.objectstack.` prefix, which the
 * install door refuses an author's package under
 * (`packages/metadata-core/src/platform-reserved-markers.ts#PLATFORM_PACKAGE_ID_PREFIX`),
 * and are hyphenated, because the manifest id grammar refuses an underscore.
 *
 * Not staged: the items' environment-held items (the page qa_env_home, the
 * action qa_env_ping, the flow qa_env_flow). Their fixtures save them with no
 * `?package=` (or through `POST /api/v1/automation`), and those doors now answer
 * `422 WRITABLE_PACKAGE_REQUIRED` and `404` (FOLLOW-UPS.md §21). An item saved
 * into a writable package is that package's, and `/_env/` refuses it 409 naming
 * the package, so no public door makes an environment item.
 *
 * Re-running is safe: a re-install of the same version answers success and
 * leaves one holder per package, and the ticket is reused when one with the
 * fixture's title exists. `teardown --dir DIR` uninstalls both packages
 * through `DELETE /api/v1/marketplace/install-local/ID` (the install-local
 * door, which also drops the manifest the boot cached under its
 * `.objectstack/installed-packages`) and removes the run directory.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PAIR = [
  { id: 'com.qa.addr-a', namespace: 'qa_a', dir: 'qa_a' },
  { id: 'com.qa.addr-b', namespace: 'qa_b', dir: 'qa_b' },
];
const TICKET_TITLE = 'QA address pair ticket';
const SIGN_IN_GAP_MS = 12_000;

/** The `objectstack.config.ts` of one scratch package. */
function stackSource(pkg) {
  const answer = (action) => `{ language: 'js', capabilities: [], source: "return { package: '${pkg.id}', namespace: '${pkg.namespace}', action: '${action}' };" }`;
  const page = (name, label) => `{ name: '${name}', label: '${label}', type: 'app', regions: [{ name: 'main', components: [{ type: 'page:header', properties: { title: '${label}' } }] }] }`;
  const manifest = `{ id: '${pkg.id}', namespace: '${pkg.namespace}', name: 'QA address pair ${pkg.namespace}', version: '1.0.0', type: 'app' }`;
  if (pkg.namespace === 'qa_a') {
    return `import { defineStack } from '@objectstack/spec';

export default defineStack({
  manifest: ${manifest},
  objects: [{
    name: 'qa_a_ticket', label: 'QA A Ticket', sharingModel: 'public_read_write',
    fields: { title: { type: 'text', label: 'Title' } },
    actions: [{ name: 'escalate', label: 'Escalate', type: 'script', locations: [], body: ${answer('escalate')} }],
  }],
  actions: [{ name: 'qa_a_ping', label: 'QA A Ping', type: 'script', locations: [], body: ${answer('qa_a_ping')} }],
  pages: [${page('qa_home', 'qa_a home')}, ${page('qa_only_a', 'qa_a only')}],
});
`;
  }
  // strict: false — the standalone escalate binds qa_a's object, which the
  // default strict parse refuses as an object this stack does not define.
  return `import { defineStack } from '@objectstack/spec';

export default defineStack({
  manifest: ${manifest},
  actions: [{ name: 'escalate', label: 'Escalate', type: 'script', objectName: 'qa_a_ticket', locations: [], body: ${answer('escalate')} }],
  pages: [${page('qa_home', 'qa_b home')}],
}, { strict: false });
`;
}

function runCli(h, cli, cwd, args, env, step) {
  h.log(`${step}: objectstack ${args.join(' ')} (in ${cwd})`);
  const r = spawnSync(cli, args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 300_000 });
  if (r.status !== 0) {
    const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`.split('\n').slice(-25).join('\n');
    throw new h.StepFailure(`${step}: objectstack ${args[0]} exited ${r.status ?? r.signal}:\n${tail}`);
  }
}

/**
 * @param flags the parsed flags (`--base-url`, `--admin-email`, `--admin-password`, `--dir`)
 * @param h the helpers qa-fixture.mjs owns: log, call, signIn, expectStatus,
 *   rowsOf, recordOf, newRunDir, writeState, baseUrlOf, adminOf, Refusal,
 *   StepFailure, REPO, SHOWCASE
 */
export async function packagePair(flags, h) {
  const base = h.baseUrlOf(flags);
  const admin = h.adminOf(flags);
  const cli = join(h.SHOWCASE, 'node_modules/.bin/objectstack');
  if (!existsSync(join(h.REPO, 'packages/cli/dist'))) {
    throw new h.Refusal('packages/cli has no dist: run `pnpm build` first (RUNNER.md, "A cold tree cannot boot the app")');
  }
  if (!existsSync(cli)) throw new h.Refusal('examples/app-showcase has no node_modules/.bin/objectstack: run `pnpm install` first');
  // Nothing answers ⇒ exit 2 before any directory is made.
  await h.call(base, 'GET', '/api/v1/health');

  const dir = h.newRunDir(flags, 'qa-package-pair-');
  h.writeState(dir, { kind: 'package-pair', pids: [], baseUrl: base, packages: PAIR.map((p) => p.id), createdAt: new Date().toISOString() });
  const env = { OS_RUNTIME_EMAIL: admin.email, OS_RUNTIME_PASSWORD: admin.password };

  for (const [i, pkg] of PAIR.entries()) {
    const app = join(dir, pkg.dir);
    mkdirSync(app);
    writeFileSync(join(app, 'package.json'), `${JSON.stringify({ name: pkg.id.replaceAll('.', '-'), version: '1.0.0', private: true, type: 'module' }, null, 2)}\n`);
    writeFileSync(join(app, 'objectstack.config.ts'), stackSource(pkg));
    // The copy resolves @objectstack/spec through the tree's own install.
    symlinkSync(join(h.SHOWCASE, 'node_modules'), join(app, 'node_modules'), 'dir');
    runCli(h, cli, app, ['build'], {}, `build ${pkg.id}`);
    if (i > 0) await new Promise((r) => setTimeout(r, SIGN_IN_GAP_MS));
    runCli(h, cli, app, ['package', 'install', join(app, 'dist/objectstack.json'), '-u', base], env, `install ${pkg.id}`);
  }

  // The second install signed in a moment ago: space this one too.
  await new Promise((r) => setTimeout(r, SIGN_IN_GAP_MS));
  const token = await h.signIn(base, admin.email, admin.password);

  for (const pkg of PAIR) {
    const read = h.expectStatus(`prove ${pkg.id} is installed (GET /api/v1/packages/${pkg.id})`,
      await h.call(base, 'GET', `/api/v1/packages/${pkg.id}`, { token }), 200);
    const data = read.json?.data ?? {};
    if (data.enabled === false || data.manifest?.namespace !== pkg.namespace) {
      throw new h.StepFailure(`${pkg.id} reads enabled ${data.enabled}, namespace ${data.manifest?.namespace}; expected enabled, ${pkg.namespace}`);
    }
  }
  const pages = {};
  for (const [ns, name, label, packageId] of [
    ['qa_a', 'qa_home', 'qa_a home', 'com.qa.addr-a'],
    ['qa_b', 'qa_home', 'qa_b home', 'com.qa.addr-b'],
    ['qa_a', 'qa_only_a', 'qa_a only', 'com.qa.addr-a'],
  ]) {
    const read = h.expectStatus(`prove the page (GET /api/v1/meta/page/${ns}/${name})`,
      await h.call(base, 'GET', `/api/v1/meta/page/${ns}/${name}`, { token }), 200);
    const item = read.json?.item ?? {};
    if (item.label !== label || item._packageId !== packageId) {
      throw new h.StepFailure(`/meta/page/${ns}/${name} serves label ${item.label}, package ${item._packageId}; expected ${label}, ${packageId}`);
    }
    pages[`${ns}/${name}`] = { label, packageId };
  }

  const found = h.rowsOf(h.expectStatus('find the ticket (GET /api/v1/data/qa_a_ticket)',
    await h.call(base, 'GET', `/api/v1/data/qa_a_ticket?title=${encodeURIComponent(TICKET_TITLE)}`, { token }), 200));
  let rid = found[0]?.id;
  if (!rid) {
    const created = h.expectStatus('create the ticket (POST /api/v1/data/qa_a_ticket)',
      await h.call(base, 'POST', '/api/v1/data/qa_a_ticket', { token, body: { title: TICKET_TITLE } }), 200, 201);
    rid = h.recordOf(created)?.id;
    if (!rid) throw new h.StepFailure(`the ticket create answered no id — ${created.text.slice(0, 300)}`);
  }

  return {
    fixture: 'package-pair',
    replays: 'docs/qa/platform-checklist/areas/api-backend.json fixtures.requires of api-backend.meta-qualified-item-read, api-backend.actions-namespace-address and api-backend.client-sdk-namespace-address',
    baseUrl: base,
    packages: PAIR.map((p) => ({ id: p.id, namespace: p.namespace, app: join(dir, p.dir), artifact: join(dir, p.dir, 'dist/objectstack.json') })),
    pages,
    actions: {
      'com.qa.addr-a': ['qa_a_ticket.escalate (embedded)', 'qa_a_ping (object-less)'],
      'com.qa.addr-b': ['escalate bound to qa_a_ticket (standalone)'],
      result: 'each body answers { package, namespace, action }',
    },
    rid,
    notStaged: 'the environment-held items (qa_env_home, qa_env_ping, qa_env_flow): a save naming no package answers 422 WRITABLE_PACKAGE_REQUIRED and POST /api/v1/automation answers 404 (FOLLOW-UPS.md §21); an item saved into a writable package is that package\'s, and /_env/ refuses it 409',
    rerun: 'safe: re-installing the same version answers success, and the ticket titled "QA address pair ticket" is reused',
    dir,
    teardown: `node scripts/qa/qa-fixture.mjs teardown --dir ${dir} [--base-url ${base}] — uninstalls both through DELETE /api/v1/marketplace/install-local/ID, then removes the directory`,
  };
}

/** `teardown` for a `package-pair` directory: uninstall both packages from the boot that recorded them. */
export async function packagePairTeardown(state, flags, h) {
  const base = flags['base-url'] ? h.baseUrlOf(flags) : state.baseUrl;
  const admin = h.adminOf(flags);
  const token = await h.signIn(base, admin.email, admin.password);
  const removed = [];
  for (const id of state.packages ?? []) {
    const answer = h.expectStatus(`uninstall ${id} (DELETE /api/v1/marketplace/install-local/${id})`,
      await h.call(base, 'DELETE', `/api/v1/marketplace/install-local/${id}`, { token }), 200, 204, 404);
    removed.push(answer.status === 404 ? `${id} (already gone)` : id);
  }
  return removed;
}
