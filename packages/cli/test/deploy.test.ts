// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os deploy` — the dev loop's defaults, against a stubbed control plane
 * (#30871, scope amendment item 1).
 *
 * The command is run for real: its own credential and environment resolution,
 * `os package publish` in-process for the publish, the real `cloud.json` under
 * a redirected `$HOME`. Two seams are replaced: the build step
 * (`compileForDeploy`, which would spawn a CLI) writes a fixed artifact, and
 * `fetch` is the control plane.
 *
 * The wait reads `data.served` on `GET …/environments/{id}/packages/{manifestId}`,
 * the contract objectstack-ai/cloud#3651 declares in objectstack-ai/cloud#3662
 * (`utils/served-version.ts` states it). The `served` fixtures below are that
 * shape.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { EventEmitter } from 'node:events';

const compileForDeploy = vi.fn<(artifactPath: string, options?: { stdoutToStderr?: boolean }) => number>();
vi.mock('../src/utils/deploy-build.js', () => ({
  // Forwarded only when given, so a call without them still reads as the one-argument call it is.
  compileForDeploy: (p: string, options?: { stdoutToStderr?: boolean }) => (options === undefined ? compileForDeploy(p) : compileForDeploy(p, options)),
}));
// The terminal question (#30887): no terminal by default, as under CI.
const canAskOnTerminal = vi.fn<() => boolean>(() => false);
const askYesNo = vi.fn<(question: string) => Promise<boolean>>(async () => false);
vi.mock('../src/utils/terminal-confirm.js', () => ({
  canAskOnTerminal: () => canAskOnTerminal(),
  askYesNo: (question: string) => askYesNo(question),
}));

const { default: Deploy, reportVerdict } = await import('../src/commands/deploy.js');
const { schemaUpgradeVerdict } = await import('@objectstack/metadata-core');
const { waitUntilServed, interpretServedReport } = await import('../src/utils/served-version.js');
const { devVersion } = await import('../src/utils/dev-version.js');
const { default: PackageInstall } = await import('../src/commands/package/install.js');
const { attachDeployKey } = await import('../src/utils/dev-deploy-key.js');

const CLOUD_PLANE = 'http://cloud.test';
const MANAGED_ENV = ['OS_CLOUD_URL', 'OS_CLOUD_API_KEY', 'OS_TOKEN', 'OS_ENVIRONMENT_ID', 'OS_ORG_ID', 'OS_PACKAGE_MANIFEST_ID', 'OS_CLOUD_TIMEOUT_MS'] as const;

type Call = { url: string; method: string; body: any };

interface PlaneOptions {
  environments?: Array<Record<string, unknown>>;
  /** `data.served` on the package read, given the version the publish created; absent ⇒ an older control plane. */
  served?: (published: { versionId: string; version: string }) => Record<string, unknown>;
  /** The environment's hostname on its detail read (default `acme.example.test`; `null` ⇒ none). */
  hostname?: string | null;
  /**
   * #30887: the version POST judges the install as cloud's publish door does
   * (epic cloud#3652 Q3): refused 409 with {@link HOSTED_VERDICT}'s findings
   * until the body carries its token as `confirm_schema_upgrade`.
   */
  judgeSchemaUpgrade?: boolean;
  /**
   * cloud#6072: the version POST also asks about access choices, BEFORE the
   * schema verdict: refused 409 with {@link ACCESS_STOP} until the body carries
   * its token as `confirm_access_upgrade`. The dry run answers it as `access_verdict`.
   */
  judgeAccessUpgrade?: boolean;
  /** The dry run could not read every access choice (`access_adjustments_unavailable`). */
  accessUnread?: boolean;
  /** #30887: the version POST answers this refusal instead (another door's 4xx). */
  versionRefusal?: { status: number; body: unknown };
  /**
   * #30887 / cloud#5409: the control plane reads `dry_run` — its capability read
   * answers 400 naming `install_env_id`, and a dry run answers the preview shape
   * with {@link DRY_RUN_PLAN} (and {@link HOSTED_VERDICT} under `judgeSchemaUpgrade`).
   * Absent ⇒ a control plane from before it: the capability read is refused for the version.
   */
  offersDryRun?: boolean;
  /** The plan the dry run answers (default {@link DRY_RUN_PLAN}). */
  dryRunPlan?: Record<string, unknown>;
  /** The permission widening the dry run answers (`permissions.widened`); absent ⇒ none asked for. */
  dryRunWidened?: Record<string, string[]>;
}

/** A version POST that would store a version: not the capability read (no version), not a dry run. */
const isVersionWrite = (c: Call): boolean =>
  c.method === 'POST' && c.url.endsWith('/versions') && c.body?.version !== undefined && c.body?.dry_run !== true;

/** The dry run's plan: one added field and one declared rename (nothing to confirm). */
const DRY_RUN_PLAN = {
  objects: { added: [], removed: [] },
  fields: { added: [{ object: 'acme_lead', field: 'score', type: 'number' }], removed: [] },
  declaredRenames: [{ object: 'acme_lead', from: 'company', to: 'account_name' }],
  suspectedRenames: [],
  typeChanges: [],
  seeds: { added: [], removed: [], changed: [] },
};

/**
 * The platform's verdict on a suspected rename, computed with the function
 * cloud's install gate calls (`schemaUpgradeVerdict`), so the token in the
 * fixture is the one cloud would mint for this pair.
 */
const HOSTED_VERDICT = schemaUpgradeVerdict('com.acme.crm', {
  suspectedRenames: [{ object: 'acme_lead', field: 'company', type: 'text', candidates: [{ field: 'account_name', type: 'text' }] }],
  typeChanges: [],
} as any);

/**
 * Cloud's Q3 refusal on a version POST with `install_env_id`, in the shape
 * `schemaUpgradeConfirmationRefusal` builds (service-cloud
 * `routes/package-install/install.ts:302-349`, `failWithCode`'s envelope,
 * read at cloud `19dbb424925b`; card comment 7370246763): no `preview`,
 * because the version is being published and so is not stored.
 */
function hostedSchemaRefusal(version: string) {
  return {
    success: false,
    error: {
      code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED',
      message: `Upgrading Acme CRM from v1.1.0 to v${version} would change stored fields in a way the schema sync does not carry — `
        + `1 finding(s): ${HOSTED_VERDICT.findings[0].describe} Nothing was installed. Version '${version}' was not published either.`,
      httpStatus: 409,
      details: {
        package_id: 'pkg_1',
        manifest_id: 'com.acme.crm',
        previous_version: '1.1.0',
        version,
        findingSet: HOSTED_VERDICT.findingSet,
        findings: HOSTED_VERDICT.findings,
        confirmWith: { body: { confirm_schema_upgrade: HOSTED_VERDICT.findingSet } },
      },
    },
  };
}

/** Cloud's access stop (`routes/package-install/access-upgrade-gate.ts`), in the token spelling the framework mints. */
const ACCESS_STOP = {
  findings: [{ kind: 'access-adjustment', describe: "The access adjustment of position 'crm_rep' made in this system would no longer take effect." }],
  findingSet: 'security.access_upgrade:0123456789abcdef0123456789abcdef',
};

function hostedAccessRefusal(version: string) {
  return {
    success: false,
    error: {
      code: 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED',
      message: `Upgrading Acme CRM to v${version} would change what access choices made in this system cover`,
      httpStatus: 409,
      details: {
        package_id: 'pkg_1',
        manifest_id: 'com.acme.crm',
        previous_version: '1.1.0',
        version,
        ...ACCESS_STOP,
        confirmWith: { body: { confirm_access_upgrade: ACCESS_STOP.findingSet } },
      },
    },
  };
}

const ENV_ORIGIN = 'https://acme.example.test';

/** The control plane: list, detail, package upsert, version publish (+install), package read — and the environment itself. */
function stubPlane(options: PlaneOptions = {}): Call[] {
  const calls: Call[] = [];
  let published = { versionId: '', version: '' };
  let versionCount = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: any = {}) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    const answer = (data: unknown) => ({ ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data }) }) as any;
    if (url.startsWith(ENV_ORIGIN)) {
      // The environment itself, mid-build: the framework's retryable 503. Cloud's
      // KernelManager throws a warming error whose own lowercase code is only its
      // declared code; the transport's ADR-0112 envelope answers SERVICE_UNAVAILABLE
      // (packages/rest/src/rest-resolve-environment-single-window.test.ts pins the pair).
      return {
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        json: async () => ({
          success: false,
          error: { code: 'SERVICE_UNAVAILABLE', message: 'The environment is starting up (kernel build in progress). Retry in ~15s.' },
        }),
      } as any;
    }
    if (method === 'GET' && url.endsWith('/api/v1/cloud/environments')) {
      const environments = options.environments ?? [{ id: 'env_acme', display_name: 'Acme', status: 'active' }];
      return answer({ environments, total: environments.length });
    }
    if (method === 'POST' && url.endsWith('/api/v1/cloud/packages')) {
      return answer({ id: 'pkg_1', created: false, visibility: 'org' });
    }
    if (method === 'POST' && /\/api\/v1\/cloud\/packages\/(pkg_1|com\.acme\.crm)\/versions$/.test(url)) {
      if (body.version === undefined) {
        // The capability read (utils/publish-dry-run.ts): cloud#5409's door judges `dry_run` first.
        return options.offersDryRun && body.dry_run === true && !body.install_env_id
          ? { ok: false, status: 400, statusText: '', json: async () => ({ success: false, error: { code: 'VALIDATION_ERROR', message: '`dry_run` previews the install of this version and needs `install_env_id`', httpStatus: 400, details: { field: 'install_env_id' } } }) } as any
          : { ok: false, status: 400, statusText: '', json: async () => ({ success: false, error: 'version is required (semver string)' }) } as any;
      }
      if (options.offersDryRun && body.dry_run === true) {
        const stops = options.judgeSchemaUpgrade && body.confirm_schema_upgrade !== HOSTED_VERDICT.findingSet;
        return answer({
          dry_run: true,
          manifest_id: 'com.acme.crm',
          package_version_id: null,
          previous_version: '1.1.0',
          version: body.version,
          plan: options.judgeSchemaUpgrade
            ? { ...(options.dryRunPlan ?? DRY_RUN_PLAN), suspectedRenames: [{ object: 'acme_lead', field: 'company', type: 'text', candidates: [{ field: 'account_name', type: 'text' }] }] }
            : (options.dryRunPlan ?? DRY_RUN_PLAN),
          environment: { columns: [] },
          permissions: options.dryRunWidened
            ? { requires_reconsent: true, granted: {}, requested: options.dryRunWidened, widened: options.dryRunWidened }
            : { requires_reconsent: false, granted: {}, requested: {}, widened: {} },
          verdict: stops
            ? { requires_confirmation: true, findings: HOSTED_VERDICT.findings, findingSet: HOSTED_VERDICT.findingSet, confirmWith: { body: { confirm_schema_upgrade: HOSTED_VERDICT.findingSet } } }
            : { requires_confirmation: false, findings: [], findingSet: HOSTED_VERDICT.findingSet },
          access_verdict: options.judgeAccessUpgrade
            ? { requires_confirmation: true, ...ACCESS_STOP, confirmWith: { body: { confirm_access_upgrade: ACCESS_STOP.findingSet } } }
            : { requires_confirmation: false, findingSet: null },
          ...(options.accessUnread ? { access_adjustments_unavailable: { reason: 'environment_unavailable' } } : {}),
        });
      }
      if (options.versionRefusal) {
        return { ok: false, status: options.versionRefusal.status, statusText: '', json: async () => options.versionRefusal!.body } as any;
      }
      if (options.judgeAccessUpgrade && body.install_env_id && body.confirm_access_upgrade !== ACCESS_STOP.findingSet) {
        return { ok: false, status: 409, statusText: '', json: async () => hostedAccessRefusal(body.version) } as any;
      }
      // A refused install stores no version row (cloud package-publish.ts:1919 returns before :1961).
      if (options.judgeSchemaUpgrade && body.install_env_id && body.confirm_schema_upgrade !== HOSTED_VERDICT.findingSet) {
        return { ok: false, status: 409, statusText: '', json: async () => hostedSchemaRefusal(body.version) } as any;
      }
      versionCount += 1;
      published = { versionId: `ver_${versionCount}`, version: body.version };
      return answer({
        id: published.versionId,
        version: body.version,
        listing_status: 'draft',
        installation: body.install_env_id ? { environment_id: body.install_env_id, installation_id: 'inst_1' } : null,
      });
    }
    if (method === 'GET' && /\/api\/v1\/cloud\/environments\/[^/]+\/packages\/[^/]+$/.test(url)) {
      return answer({
        package: { manifest_id: 'com.acme.crm', status: 'installed' },
        installed: true,
        installationId: 'inst_1',
        version: published.version,
        ...(options.served ? { served: options.served(published) } : {}),
      });
    }
    if (method === 'GET' && /\/api\/v1\/cloud\/environments\/[^/]+$/.test(url)) {
      const hostname = options.hostname === undefined ? 'acme.example.test' : options.hostname;
      return answer({ environment: { id: url.split('/').pop(), ...(hostname ? { hostname } : {}) } });
    }
    return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({ success: false, error: { message: `unexpected ${method} ${url}` } }) } as any;
  }));
  return calls;
}

describe('os deploy — the dev loop with no flags', () => {
  let home = '';
  let work = '';
  const previous: Record<string, string | undefined> = {};
  const prevCwd = process.cwd();
  let output: string[] = [];

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'os-30871-deploy-home-'));
    work = await mkdtemp(join(tmpdir(), 'os-30871-deploy-work-'));
    await mkdir(join(home, '.objectstack'), { recursive: true });
    for (const key of ['HOME', 'USERPROFILE', ...MANAGED_ENV]) previous[key] = process.env[key];
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    for (const key of MANAGED_ENV) delete process.env[key];
    await writeFile(join(home, '.objectstack', 'cloud.json'), JSON.stringify({ url: CLOUD_PLANE, token: 'cloud_tok', createdAt: 'now' }));
    process.chdir(work);

    // The terminal question (#30887): no terminal unless a case says so.
    canAskOnTerminal.mockReset();
    canAskOnTerminal.mockImplementation(() => false);
    askYesNo.mockReset();
    askYesNo.mockImplementation(async () => false);
    compileForDeploy.mockReset();
    compileForDeploy.mockImplementation((artifactPath: string) => {
      // A synchronous write, as the real child's exit is: the artifact exists when the step returns.
      mkdirSync(dirname(artifactPath), { recursive: true });
      writeFileSync(artifactPath, JSON.stringify({ manifest: { id: 'com.acme.crm', name: 'Acme CRM', version: '1.2.0' }, objects: [] }));
      return 0;
    });

    output = [];
    const record = (...args: unknown[]) => { output.push(args.map(String).join(' ')); };
    vi.spyOn(console, 'log').mockImplementation(record);
    vi.spyOn(console, 'error').mockImplementation(record);
  });

  afterEach(async () => {
    process.chdir(prevCwd);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(home, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
  });

  async function deploy(argv: string[] = []): Promise<number | undefined> {
    try {
      await Deploy.run(argv);
      return undefined;
    } catch (err: any) {
      const exit = err?.oclif?.exit ?? err?.exitCode;
      if (exit === undefined) throw err;
      return exit;
    }
  }

  const text = () => output.join('\n');
  const versionPost = (calls: Call[]) => calls.find(isVersionWrite);
  const writes = (calls: Call[]) => calls.filter((c) => c.method !== 'GET');
  const live = (p: { versionId: string; version: string }) => ({
    state: 'live', desiredVersionId: p.versionId, versionId: p.versionId, version: p.version,
    observedStatus: 'installed', observedAt: new Date().toISOString(), error: null,
  });
  const packageReads = (calls: Call[]) => calls.filter((c) => c.method === 'GET' && /\/packages\/com\.acme\.crm$/.test(c.url));

  it('builds, publishes <manifest.version>-dev.<UTC timestamp>, installs into the only environment, and reports it live', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-06T08:30:05Z'));
    const calls = stubPlane({ served: live });

    const exit = await deploy();

    expect(exit, text()).toBeUndefined();
    expect(compileForDeploy).toHaveBeenCalledWith(join(work, 'dist', 'objectstack.json'));
    const body = versionPost(calls)!.body;
    expect(body.version).toBe('1.2.0-dev.20261106083005');
    expect(body.is_pre_release).toBe(true);
    expect(body.install_env_id).toBe('env_acme');
    expect(text()).toContain("Deploying to Acme (env_acme), your organization's only environment");
    expect(text()).toContain('Live: Acme (env_acme) now serves com.acme.crm 1.2.0-dev.20261106083005.');
    // The wait read `served` for THIS package in THIS environment — never the installed-state probe —
    // and woke the environment itself, whose builds are request-driven.
    expect(packageReads(calls).map((c) => c.url)).toContain(`${CLOUD_PLANE}/api/v1/cloud/environments/env_acme/packages/com.acme.crm`);
    expect(calls.some((c) => c.url.includes('/installations/'))).toBe(false);
    expect(calls.some((c) => c.url === `${ENV_ORIGIN}/api/v1/discovery`)).toBe(true);
  });

  it('deploys twice in a row from a fixed manifest.version, each time a new version, with no flag', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const calls = stubPlane({ served: live });

    vi.setSystemTime(new Date('2026-11-06T08:30:05Z'));
    expect(await deploy()).toBeUndefined();
    vi.setSystemTime(new Date('2026-11-06T08:31:40Z'));
    expect(await deploy()).toBeUndefined();

    const versions = calls.filter(isVersionWrite).map((c) => c.body.version);
    expect(versions).toEqual(['1.2.0-dev.20261106083005', '1.2.0-dev.20261106083140']);
  });

  it("prints the environment's build-failure reason and exits 1", async () => {
    const calls = stubPlane({
      served: (p) => ({
        state: 'failed', desiredVersionId: p.versionId, versionId: 'ver_previous', version: '1.2.0-dev.20261106080000',
        observedStatus: 'failed', observedAt: new Date().toISOString(), error: 'Object crm_deal: field stage references unknown picklist',
      }),
    });

    const exit = await deploy();

    expect(exit).toBe(1);
    expect(versionPost(calls)).toBeDefined();
    expect(text()).toContain('could not build com.acme.crm 1.2.0-dev.');
    expect(text()).toContain('Object crm_deal: field stage references unknown picklist');
  });

  it('a failed local build prints that and exits 1 having written nothing', async () => {
    compileForDeploy.mockReset();
    compileForDeploy.mockReturnValue(1);
    const calls = stubPlane({ served: live });

    const exit = await deploy();

    expect(exit).toBe(1);
    expect(writes(calls)).toEqual([]);
    expect(text()).toContain('The build failed');
  });

  it('sends the release notes file the manifest names, and a broken one stops the deploy with nothing written', async () => {
    await writeFile(join(work, 'objectstack.manifest.json'), JSON.stringify({ releaseNotesPath: 'NOTES.md' }));
    await writeFile(join(work, 'NOTES.md'), '<!-- notes:developers en -->\nB\n');
    const good = stubPlane({ served: live });
    expect(await deploy(['--no-wait']), text()).toBeUndefined();
    expect(versionPost(good)!.body.release_notes).toBe('<!-- notes:developers en -->\nB\n');

    await writeFile(join(work, 'NOTES.md'), '<!-- notes:developers en -->\n');
    const broken = stubPlane({ served: live });
    expect(await deploy(['--no-wait'])).toBe(1);
    expect(writes(broken)).toEqual([]);
    expect(text()).toContain('The part "developers en" is empty');
  });

  it('refuses several environments before building, naming --env, with exit 1', async () => {
    const calls = stubPlane({
      environments: [{ id: 'env_a', display_name: 'Alpha', status: 'active' }, { id: 'env_b', display_name: 'Beta', status: 'active' }],
    });

    const exit = await deploy();

    expect(exit).toBe(1);
    expect(compileForDeploy).not.toHaveBeenCalled();
    expect(writes(calls)).toEqual([]);
    expect(text()).toContain('Alpha (env_a)');
    expect(text()).toContain('--env <id>');
  });

  it('--env picks among several environments', async () => {
    const calls = stubPlane({
      environments: [{ id: 'env_a', status: 'active' }, { id: 'env_b', status: 'active' }],
      served: live,
    });

    expect(await deploy(['--env', 'env_b'])).toBeUndefined();
    expect(versionPost(calls)!.body.install_env_id).toBe('env_b');
    expect(calls.some((c) => c.url.endsWith('/api/v1/cloud/environments'))).toBe(false);
  });

  it('refuses when not logged in, before building, with exit 1', async () => {
    await rm(join(home, '.objectstack', 'cloud.json'));
    const calls = stubPlane();

    const exit = await deploy();

    expect(exit).toBe(1);
    expect(compileForDeploy).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(text()).toContain('os cloud login');
  });

  it('says plainly when the control plane does not report a served version, and claims nothing live', async () => {
    // A control plane from before the `served` contract: the package read carries no `served`.
    stubPlane();

    const exit = await deploy();

    expect(exit).toBeUndefined();
    expect(text()).toContain('does not report which version an environment serves yet');
    expect(text()).not.toContain('Live:');
  });

  it('--no-wait returns once the install is recorded, without reading the installation', async () => {
    const calls = stubPlane({ served: live });

    expect(await deploy(['--no-wait'])).toBeUndefined();
    expect(packageReads(calls)).toEqual([]);
    expect(text()).toContain('(not waiting)');
  });

  it('says it cannot nudge the rebuild when the environment has no URL, and still waits', async () => {
    const calls = stubPlane({ served: live, hostname: null });

    expect(await deploy()).toBeUndefined();
    expect(calls.some((c) => c.url.startsWith(ENV_ORIGIN))).toBe(false);
    expect(text()).toContain("cannot nudge its rebuild");
    expect(text()).toContain('Live:');
  });

  it('reports a deploy another install replaced, with exit 1, instead of calling it live', async () => {
    stubPlane({ served: (p) => ({ ...live(p), desiredVersionId: 'ver_someone_else', versionId: 'ver_someone_else' }) });

    expect(await deploy()).toBe(1);
    expect(text()).toContain('another install replaced it');
    expect(text()).not.toContain('Live:');
  });
  // ── #30887: the hosted upgrade stop (epic cloud#3652 Q3, the cloud target) ──

  /** Run with `--json`, capturing what reaches the REAL stdout. */
  async function deployJson(argv: string[]): Promise<{ exit: number | undefined; stdout: string }> {
    const chunks: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
      chunks.push(String(chunk));
      const done = rest.find((r) => typeof r === 'function') as (() => void) | undefined;
      done?.();
      return true;
    }) as any);
    const exit = await deploy(['--json', ...argv]);
    return { exit, stdout: chunks.join('') };
  }
  const versionPosts = (calls: Call[]) => calls.filter(isVersionWrite);

  it('a plan with no finding installs with no question, even on a terminal, and sends no confirmation', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    const calls = stubPlane({ served: live, judgeSchemaUpgrade: false });

    expect(await deploy(), text()).toBeUndefined();

    expect(askYesNo).not.toHaveBeenCalled();
    expect(versionPosts(calls)).toHaveLength(1);
    expect(versionPost(calls)!.body).not.toHaveProperty('confirm_schema_upgrade');
    expect(versionPost(calls)!.body).not.toHaveProperty('confirm_access_upgrade');
    expect(text()).toContain('Live: Acme (env_acme) now serves');
  });

  it('the Q3 refusal stops the deploy off a terminal: the finding, both ways forward, exit 1, nothing published, no wait', async () => {
    const calls = stubPlane({ served: live, judgeSchemaUpgrade: true });

    expect(await deploy()).toBe(1);

    expect(askYesNo).not.toHaveBeenCalled();
    expect(versionPosts(calls)).toHaveLength(1);
    expect(packageReads(calls)).toHaveLength(0);
    expect(text()).toContain('Nothing was published or installed.');
    expect(text()).toContain('acme_lead.company (text) is removed while acme_lead.account_name (text) is added');
    expect(text()).toContain("declare its old key in the new field's `renamedFrom`");
    // The retry names the environment that refused (#30887 L2 B1): the token names none.
    expect(text()).toContain(`os deploy --env env_acme --confirm-upgrade ${HOSTED_VERDICT.findingSet}`);
    expect(text()).not.toContain('Live:');
  });

  it("on a terminal the Q3 refusal asks; yes publishes the SAME version again with the refusal's token", async () => {
    canAskOnTerminal.mockImplementation(() => true);
    askYesNo.mockImplementation(async () => true);
    const calls = stubPlane({ served: live, judgeSchemaUpgrade: true });

    expect(await deploy(), text()).toBeUndefined();

    expect(askYesNo).toHaveBeenCalledTimes(1);
    const posts = versionPosts(calls);
    expect(posts.map((p) => p.body.confirm_schema_upgrade ?? null)).toEqual([null, HOSTED_VERDICT.findingSet]);
    expect(posts[1].body.version).toBe(posts[0].body.version);
    expect(text()).toContain('Live: Acme (env_acme) now serves');
  });

  it('on a terminal, declining the Q3 refusal deploys nothing: exit 1, one POST', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    const calls = stubPlane({ served: live, judgeSchemaUpgrade: true });

    expect(await deploy()).toBe(1);

    expect(askYesNo).toHaveBeenCalledTimes(1);
    expect(versionPosts(calls)).toHaveLength(1);
    expect(text()).toContain('Nothing was deployed to Acme (env_acme).');
  });

  it('--confirm-upgrade on the cloud target sends confirm_schema_upgrade on the first POST and installs', async () => {
    const calls = stubPlane({ served: live, judgeSchemaUpgrade: true });

    expect(await deploy(['--confirm-upgrade', HOSTED_VERDICT.findingSet]), text()).toBeUndefined();

    expect(versionPosts(calls)).toHaveLength(1);
    expect(versionPost(calls)!.body.confirm_schema_upgrade).toBe(HOSTED_VERDICT.findingSet);
    expect(text()).toContain('Live: Acme (env_acme) now serves');
  });

  // ── cloud#6072: the access stop, judged before the schema one ──

  it('the access refusal stops the deploy off a terminal: the findings, the pinned retry, exit 1, no wait', async () => {
    const calls = stubPlane({ served: live, judgeAccessUpgrade: true });

    expect(await deploy()).toBe(1);

    expect(askYesNo).not.toHaveBeenCalled();
    expect(versionPosts(calls)).toHaveLength(1);
    expect(packageReads(calls)).toHaveLength(0);
    expect(text()).toContain(ACCESS_STOP.findings[0].describe);
    expect(text()).toContain(`os deploy --env env_acme --confirm-access-upgrade ${ACCESS_STOP.findingSet}`);
  });

  it('--confirm-access-upgrade on the cloud target sends confirm_access_upgrade on the first POST and installs', async () => {
    const calls = stubPlane({ served: live, judgeAccessUpgrade: true });

    expect(await deploy(['--confirm-access-upgrade', ACCESS_STOP.findingSet]), text()).toBeUndefined();

    expect(versionPosts(calls)).toHaveLength(1);
    expect(versionPost(calls)!.body.confirm_access_upgrade).toBe(ACCESS_STOP.findingSet);
    expect(versionPost(calls)!.body).not.toHaveProperty('confirm_schema_upgrade');
  });

  it('both kinds, no dry run, on a terminal: each stop is asked in turn, and the last re-send carries BOTH tokens', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    askYesNo.mockImplementation(async () => true);
    const calls = stubPlane({ served: live, judgeAccessUpgrade: true, judgeSchemaUpgrade: true });

    expect(await deploy(), text()).toBeUndefined();

    expect(askYesNo).toHaveBeenCalledTimes(2);
    const posts = versionPosts(calls);
    expect(posts.map((p) => [p.body.confirm_access_upgrade ?? null, p.body.confirm_schema_upgrade ?? null])).toEqual([
      [null, null],
      [ACCESS_STOP.findingSet, null],
      [ACCESS_STOP.findingSet, HOSTED_VERDICT.findingSet],
    ]);
    expect(new Set(posts.map((p) => p.body.version)).size).toBe(1);
  });

  it('both kinds, no dry run, off a terminal: the schema stop of a confirmed access upgrade keeps the access token in its retry', async () => {
    stubPlane({ served: live, judgeAccessUpgrade: true, judgeSchemaUpgrade: true });

    expect(await deploy(['--confirm-access-upgrade', ACCESS_STOP.findingSet])).toBe(1);

    expect(text()).toContain(`os deploy --env env_acme --confirm-access-upgrade ${ACCESS_STOP.findingSet} --confirm-upgrade ${HOSTED_VERDICT.findingSet}`);
  });

  it('both kinds read off the dry run: one question, and ONE install with both tokens', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    askYesNo.mockImplementation(async () => true);
    const calls = stubPlane({ served: live, offersDryRun: true, judgeAccessUpgrade: true, judgeSchemaUpgrade: true });

    expect(await deploy(), text()).toBeUndefined();

    expect(askYesNo).toHaveBeenCalledTimes(1);
    expect(versionPosts(calls).map((p) => [p.body.confirm_access_upgrade, p.body.confirm_schema_upgrade]))
      .toEqual([[ACCESS_STOP.findingSet, HOSTED_VERDICT.findingSet]]);
    expect(text()).toContain(ACCESS_STOP.findings[0].describe);
    expect(text()).toContain('acme_lead.company (text) is removed while acme_lead.account_name (text) is added');
  });

  it('declining the access stop deploys nothing: exit 1, one POST', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    const calls = stubPlane({ served: live, judgeAccessUpgrade: true });

    expect(await deploy()).toBe(1);

    expect(askYesNo).toHaveBeenCalledTimes(1);
    expect(versionPosts(calls)).toHaveLength(1);
    expect(text()).toContain('Nothing was deployed to Acme (env_acme).');
  });

  it('a stop refused again right after it was confirmed is not asked a second time', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    askYesNo.mockImplementation(async () => true);
    const calls = stubPlane({ versionRefusal: { status: 409, body: hostedAccessRefusal('1.2.0') } });

    expect(await deploy()).toBe(1);

    expect(askYesNo).toHaveBeenCalledTimes(1);
    expect(versionPosts(calls)).toHaveLength(2);
  });

  it('--json on the access stop: one document with the code, the findings and the confirm command, never asked', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    stubPlane({ judgeAccessUpgrade: true });

    const { exit, stdout } = await deployJson([]);

    expect(exit).toBe(1);
    expect(askYesNo).not.toHaveBeenCalled();
    expect(JSON.parse(stdout)).toMatchObject({
      result: 'refused',
      refusal: { status: 409, code: 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED', details: { findingSet: ACCESS_STOP.findingSet } },
      wouldStop: null,
      accessWouldStop: ACCESS_STOP.findings,
      confirm: `os deploy --json --env env_acme --confirm-access-upgrade ${ACCESS_STOP.findingSet}`,
    });
  });

  it('--dry-run --json with both kinds: both finding lists and one command that confirms both, exit 0, nothing written', async () => {
    const calls = stubPlane({ offersDryRun: true, judgeAccessUpgrade: true, judgeSchemaUpgrade: true });

    const { exit, stdout } = await deployJson(['--dry-run']);

    expect(exit).toBeUndefined();
    expect(versionPosts(calls)).toHaveLength(0);
    expect(JSON.parse(stdout)).toMatchObject({
      result: 'planned',
      wouldStop: HOSTED_VERDICT.findings,
      accessWouldStop: ACCESS_STOP.findings,
      confirm: `os deploy --json --env env_acme --confirm-access-upgrade ${ACCESS_STOP.findingSet} --confirm-upgrade ${HOSTED_VERDICT.findingSet}`,
    });
  });

  it('--dry-run --json: no access finding reads `[]`, access choices that could not be read read `null`', async () => {
    stubPlane({ offersDryRun: true });
    expect(JSON.parse((await deployJson(['--dry-run'])).stdout)).toMatchObject({ accessWouldStop: [], confirm: null });
    vi.unstubAllGlobals();
    stubPlane({ offersDryRun: true, accessUnread: true });
    expect(JSON.parse((await deployJson(['--dry-run'])).stdout)).toMatchObject({ accessWouldStop: null, confirm: null });
  });

  it('only an upgrade stop asks: another refused POST on a terminal prints its reason and asks nothing', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    stubPlane({ versionRefusal: { status: 403, body: { success: false, error: { code: 'PERMISSION_DENIED', message: 'You are not an owner or admin of this organization.' } } } });

    expect(await deploy()).toBe(1);

    expect(askYesNo).not.toHaveBeenCalled();
    expect(text()).toContain('Publish version failed (403): You are not an owner or admin of this organization.');
  });

  it('--json on the cloud target: the Q3 refusal as ONE document, exit 1, never asked', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    const calls = stubPlane({ judgeSchemaUpgrade: true });

    const { exit, stdout } = await deployJson([]);

    expect(exit).toBe(1);
    expect(askYesNo).not.toHaveBeenCalled();
    expect(versionPosts(calls)).toHaveLength(1);
    expect(compileForDeploy.mock.calls[0][1]).toEqual({ stdoutToStderr: true });
    const doc = JSON.parse(stdout);
    expect(doc).toMatchObject({
      target: 'cloud',
      url: CLOUD_PLANE,
      result: 'refused',
      package: { manifestId: 'com.acme.crm', installedVersion: '1.1.0' },
      plan: null,
      environment: null,
      refusal: { status: 409, code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED' },
      confirm: `os deploy --json --env env_acme --confirm-upgrade ${HOSTED_VERDICT.findingSet}`,
    });
    expect(doc.refusal.details.findingSet).toBe(HOSTED_VERDICT.findingSet);
    expect(doc.wouldStop).toHaveLength(1);
  });

  it('--json on a clean cloud deploy: one document, result installed, exit 0', async () => {
    stubPlane({ served: live });

    const { exit, stdout } = await deployJson([]);

    expect(exit).toBeUndefined();
    expect(JSON.parse(stdout)).toMatchObject({
      target: 'cloud', result: 'installed', error: null, refusal: null, confirm: null, wouldStop: null,
    });
  });

  // ── #30887 / cloud#5409: the plan first, where the control plane offers a dry run ──

  const dryRuns = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/versions') && c.body?.dry_run === true && c.body?.version !== undefined);

  it('a control plane that offers a dry run: the plan prints BEFORE the install, then the declared renames under the result', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    const calls = stubPlane({ served: live, offersDryRun: true });

    expect(await deploy(), text()).toBeUndefined();

    const dry = dryRuns(calls);
    expect(dry).toHaveLength(1);
    const write = versionPosts(calls)[0];
    expect(versionPosts(calls)).toHaveLength(1);
    // The dry run sends exactly what the install sends, plus `dry_run`, and goes first.
    expect({ ...dry[0].body, dry_run: undefined }).toEqual({ ...write.body, dry_run: undefined });
    expect(calls.indexOf(dry[0])).toBeLessThan(calls.indexOf(write));
    const printed = text();
    expect(printed).toContain('Upgrade plan for env_acme: com.acme.crm 1.1.0 →');
    expect(printed).toContain('+ acme_lead.score (number)');
    expect(printed).toContain('Renames declared by renamedFrom');
    expect(printed.indexOf('Upgrade plan for')).toBeLessThan(printed.indexOf('Installed into environment'));
    expect(printed).toContain('Renamed (declared by renamedFrom; the values were carried)');
    expect(printed).toContain('acme_lead.company → account_name');
    expect(askYesNo).not.toHaveBeenCalled();
  });

  it('a Q3 plan read off the dry run stops off a terminal: plan + findings + retry, exit 1, NO version POST at all', async () => {
    const calls = stubPlane({ served: live, offersDryRun: true, judgeSchemaUpgrade: true });

    expect(await deploy()).toBe(1);

    expect(versionPosts(calls)).toHaveLength(0);
    expect(text()).toContain('Suspected renames (no renamedFrom links them)');
    expect(text()).toContain(`os deploy --env env_acme --confirm-upgrade ${HOSTED_VERDICT.findingSet}`);
  });

  it('a Q3 plan on a terminal: yes sends ONE install with the token, and the re-send previews nothing again', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    askYesNo.mockImplementation(async () => true);
    const calls = stubPlane({ served: live, offersDryRun: true, judgeSchemaUpgrade: true });

    expect(await deploy(), text()).toBeUndefined();

    expect(dryRuns(calls)).toHaveLength(1);
    expect(versionPosts(calls).map((p) => p.body.confirm_schema_upgrade)).toEqual([HOSTED_VERDICT.findingSet]);
    // The re-send read no plan again, yet its result still lists the first plan's declared renames.
    expect(text()).toContain('Renamed (declared by renamedFrom; the values were carried)');
  });

  it('--json on a Q3 plan read off the dry run: the same refusal status and code as the control plane\'s own, marked fromDryRun', async () => {
    const calls = stubPlane({ served: live, offersDryRun: true, judgeSchemaUpgrade: true });

    const { exit, stdout } = await deployJson([]);

    expect(exit).toBe(1);
    expect(versionPosts(calls)).toHaveLength(0);
    const doc = JSON.parse(stdout);
    expect(doc).toMatchObject({
      target: 'cloud',
      result: 'refused',
      refusal: { status: 409, code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED', details: { fromDryRun: true, findingSet: HOSTED_VERDICT.findingSet } },
      confirm: `os deploy --json --env env_acme --confirm-upgrade ${HOSTED_VERDICT.findingSet}`,
      wouldStop: HOSTED_VERDICT.findings,
    });
    expect(doc.plan.suspectedRenames).toHaveLength(1);
  });

  it('--dry-run: the plan, exit 0, and nothing written — no package upsert, no version POST', async () => {
    const calls = stubPlane({ served: live, offersDryRun: true });

    expect(await deploy(['--dry-run']), text()).toBeUndefined();

    expect(dryRuns(calls)).toHaveLength(1);
    expect(versionPosts(calls)).toHaveLength(0);
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/v1/cloud/packages'))).toBe(false);
    // The package is addressed by its manifest id, so its row is not needed first.
    expect(dryRuns(calls)[0].url).toContain('/api/v1/cloud/packages/com.acme.crm/versions');
    expect(text()).toContain('+ acme_lead.score (number)');
    expect(text()).toContain('Dry run: nothing was published or installed');
  });

  it('--dry-run --json on a Q3 plan: one document, result planned, the findings and the confirm command, exit 0', async () => {
    const calls = stubPlane({ served: live, offersDryRun: true, judgeSchemaUpgrade: true });

    const { exit, stdout } = await deployJson(['--dry-run']);

    expect(exit).toBeUndefined();
    expect(versionPosts(calls)).toHaveLength(0);
    const doc = JSON.parse(stdout);
    expect(doc).toMatchObject({
      target: 'cloud',
      result: 'planned',
      package: { manifestId: 'com.acme.crm', installedVersion: '1.1.0' },
      confirm: `os deploy --json --env env_acme --confirm-upgrade ${HOSTED_VERDICT.findingSet}`,
      error: null,
    });
    expect(doc.plan.suspectedRenames).toHaveLength(1);
    expect(doc.wouldStop).toEqual(HOSTED_VERDICT.findings);
    expect(doc.permissions).toBeNull();
  });

  it('--dry-run --json with a permission widening: `permissions` carries it, so `planned` does not read as clean', async () => {
    const calls = stubPlane({ served: live, offersDryRun: true, dryRunWidened: { network: ['api.acme.test'] } });

    const { exit, stdout } = await deployJson(['--dry-run']);

    expect(exit).toBeUndefined();
    expect(versionPosts(calls)).toHaveLength(0);
    const doc = JSON.parse(stdout);
    expect(doc).toMatchObject({ result: 'planned', wouldStop: [], permissions: { network: ['api.acme.test'] } });
  });

  // ── #30887 L2 B1: the retry and `confirm` carry the run's own target, never its key ──

  const SECRET = 'tok_secret_do_not_print_30887';
  const TWO_ENVS = [{ id: 'env_a', display_name: 'Alpha', status: 'active' }, { id: 'env_b', display_name: 'Beta', status: 'active' }];

  it('--env: the Q3 stop prints a retry pinned to THAT environment and server, without the --token value', async () => {
    const calls = stubPlane({ served: live, judgeSchemaUpgrade: true, environments: TWO_ENVS });

    expect(await deploy(['--env', 'env_b', '--server', CLOUD_PLANE, '--token', SECRET])).toBe(1);

    expect(versionPost(calls)!.body.install_env_id).toBe('env_b');
    expect(text()).toContain(`os deploy --server ${CLOUD_PLANE} --env env_b --confirm-upgrade ${HOSTED_VERDICT.findingSet}`);
    expect(text()).not.toContain(SECRET);
  });

  it.each([
    ['-t KEY', ['-t', SECRET]],
    ['--token=KEY', [`--token=${SECRET}`]],
    ['-tKEY', [`-t${SECRET}`]],
  ])('the Q3 stop never prints the API key given as %s, and keeps --no-wait', async (_form, tokenArgs) => {
    stubPlane({ served: live, judgeSchemaUpgrade: true, environments: TWO_ENVS });

    expect(await deploy(['--env', 'env_b', ...tokenArgs, '--no-wait'])).toBe(1);

    expect(text()).toContain(`os deploy --no-wait --env env_b --confirm-upgrade ${HOSTED_VERDICT.findingSet}`);
    expect(text()).not.toContain(SECRET);
  });

  it('--env --json: `confirm` names the refused environment, and the document never carries the --token value', async () => {
    stubPlane({ judgeSchemaUpgrade: true, environments: TWO_ENVS });

    const { exit, stdout } = await deployJson(['--env', 'env_b', '--token', SECRET]);

    expect(exit).toBe(1);
    expect(JSON.parse(stdout).confirm).toBe(`os deploy --json --env env_b --confirm-upgrade ${HOSTED_VERDICT.findingSet}`);
    expect(stdout).not.toContain(SECRET);
    expect(text()).not.toContain(SECRET);
  });

  it('an environment resolved without --env is pinned in the retry all the same', async () => {
    // A recorded active environment can change before the retry runs; the printed line must not follow it.
    stubPlane({ served: live, judgeSchemaUpgrade: true, environments: [{ id: 'env_only', display_name: 'Only', status: 'active' }] });

    expect(await deploy()).toBe(1);

    expect(text()).toContain(`os deploy --env env_only --confirm-upgrade ${HOSTED_VERDICT.findingSet}`);
  });

  it('on a terminal, yes re-sends into the SAME environment as the refused POST (--env)', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    askYesNo.mockImplementation(async () => true);
    const calls = stubPlane({ served: live, judgeSchemaUpgrade: true, environments: TWO_ENVS });

    expect(await deploy(['--env', 'env_b']), text()).toBeUndefined();

    const posts = versionPosts(calls);
    expect(posts.map((p) => [p.body.install_env_id, p.body.confirm_schema_upgrade ?? null]))
      .toEqual([['env_b', null], ['env_b', HOSTED_VERDICT.findingSet]]);
  });

  it('a stale --confirm-upgrade token is refused again: exit 1, the retry names only the current token', async () => {
    const calls = stubPlane({ served: live, judgeSchemaUpgrade: true });

    expect(await deploy(['--confirm-upgrade', 'schema-upgrade:stale'])).toBe(1);

    expect(versionPosts(calls).map((p) => p.body.confirm_schema_upgrade)).toEqual(['schema-upgrade:stale']);
    expect(text()).toContain(`os deploy --env env_acme --confirm-upgrade ${HOSTED_VERDICT.findingSet}`);
    expect(text()).not.toContain('schema-upgrade:stale');
    expect(text()).not.toContain('Live:');
  });

  it("os dev's d key on the cloud target: the Q3 stop asks on a cooked terminal; declining deploys nothing", async () => {
    canAskOnTerminal.mockImplementation(() => true);
    const calls = stubPlane({ served: live, judgeSchemaUpgrade: true });
    const terminal = Object.assign(new EventEmitter(), {
      isTTY: true,
      raw: false,
      setRawMode(mode: boolean) { terminal.raw = mode; return terminal; },
      setEncoding() { return terminal; },
      resume() { return terminal; },
      pause() { return terminal; },
    });
    askYesNo.mockImplementation(async () => {
      expect(terminal.raw, 'the question must read a cooked terminal').toBe(false);
      return false;
    });
    const printed: string[] = [];
    const handle = attachDeployKey({
      input: terminal as any,
      print: (line) => printed.push(line),
      isLoggedIn: async () => true,
      runLogin: async () => 0,
      runDeploy: async () => (await deploy()) ?? 0,
      runtimeTarget: async () => undefined,
      onInterrupt: () => {},
    });

    terminal.emit('data', 'd');
    await handle!.current;

    expect(askYesNo).toHaveBeenCalledTimes(1);
    expect(versionPosts(calls)).toHaveLength(1);
    expect(versionPost(calls)!.body.confirm_schema_upgrade).toBeUndefined();
    expect(text()).toContain('Nothing was deployed to Acme (env_acme).');
    expect(printed).toContain('os deploy exited with status 1 — see above. Press d to try again.');
    expect(terminal.raw, 'the key listens again').toBe(true);
    handle!.detach();
  });

  it('--json: a failure reading the deploy target reports target runtime, as before the cloud target took --json', async () => {
    // cloud.json as a directory: the target record cannot be read.
    await rm(join(home, '.objectstack', 'cloud.json'));
    await mkdir(join(home, '.objectstack', 'cloud.json'));
    const calls = stubPlane();

    const { exit, stdout } = await deployJson([]);

    expect(exit).toBe(1);
    expect(calls).toHaveLength(0);
    expect(JSON.parse(stdout)).toMatchObject({ target: 'runtime', result: 'failed' });
  });

  it('--dry-run on a control plane from before cloud#5409: only the capability read is sent, nothing stored, exit 1', async () => {
    const calls = stubPlane({ served: live });

    expect(await deploy(['--dry-run'])).toBe(1);

    // ⛔ `dry_run` with a version is never sent where the control plane did not say it reads it.
    expect(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/versions')).map((c) => c.body))
      .toEqual([{ dry_run: true }]);
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/v1/cloud/packages'))).toBe(false);
    expect(text()).toContain('does not offer a dry run of an install');
  });
});

describe('waitUntilServed — the one client function the wait goes through', () => {
  const target = {
    baseUrl: CLOUD_PLANE, token: 't', environmentId: 'env_acme',
    manifestId: 'com.acme.crm', version: '1.2.0-dev.20261106083005', versionId: 'ver_2',
  };
  const served = (fields: Record<string, unknown>) => ({ ok: true as const, data: { served: { desiredVersionId: 'ver_2', ...fields } } });

  it('polls through pending, waking the environment before every poll, until it is live', async () => {
    const reports = [
      served({ state: 'pending', versionId: 'ver_1', version: '1.2.0-dev.20261106080000', observedStatus: 'installed' }),
      served({ state: 'pending', versionId: 'ver_1', version: '1.2.0-dev.20261106080000', observedStatus: 'pending' }),
      served({ state: 'live', versionId: 'ver_2', version: target.version, observedStatus: 'installed' }),
    ];
    const order: string[] = [];
    let clock = 0;
    const verdict = await waitUntilServed(target, {
      timeoutMs: 60_000,
      intervalMs: 3_000,
      wake: async () => { order.push('wake'); },
      fetchReport: async () => { order.push('read'); return reports.shift()!; },
      now: () => clock,
      sleep: async (ms) => { clock += ms; },
    });
    expect(verdict).toEqual({ kind: 'served', version: target.version, incomplete: false });
    expect(order).toEqual(['wake', 'read', 'wake', 'read', 'wake', 'read']);
    expect(clock).toBe(6_000);
  });

  it('a failed build carries the environment\'s error', async () => {
    const verdict = await waitUntilServed(target, {
      timeoutMs: 60_000,
      intervalMs: 3_000,
      fetchReport: async () => served({ state: 'failed', versionId: 'ver_1', observedStatus: 'failed', error: 'picklist stage missing' }),
      now: () => 0,
      sleep: async () => {},
    });
    expect(verdict).toEqual({ kind: 'failed', reason: 'picklist stage missing' });
  });

  it('times out naming what it last saw, and reportVerdict names what it waited for and why failures read late', async () => {
    let clock = 0;
    const verdict = await waitUntilServed(target, {
      timeoutMs: 9_000,
      intervalMs: 3_000,
      fetchReport: async () => served({ state: 'pending', versionId: 'ver_1', version: '1.1.0', observedStatus: 'installed' }),
      now: () => clock,
      sleep: async (ms) => { clock += ms; },
    });
    expect(verdict).toEqual({ kind: 'timeout', waitedMs: 9_000, lastObserved: 'installed, serving 1.1.0' });

    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(' ')); });
    const code = reportVerdict(verdict, { where: 'Acme (env_acme)', manifestId: target.manifestId, version: target.version, baseUrl: CLOUD_PLANE });
    vi.restoreAllMocks();
    expect(code).toBe(1);
    const said = lines.join('\n');
    expect(said).toContain('Timed out after 9s waiting for Acme (env_acme) to serve com.acme.crm 1.2.0-dev.20261106083005');
    expect(said).toContain('last report: installed, serving 1.1.0');
    expect(said).toContain('three failed rounds in a row');
  });

  it('reads `live` for another version as superseded, never as this deploy going live', () => {
    expect(interpretServedReport({ served: { state: 'live', desiredVersionId: 'ver_9', versionId: 'ver_9' } }, target))
      .toEqual({ kind: 'superseded', desiredVersionId: 'ver_9' });
  });

  it('an answer with no `served` is a control plane from before the contract', () => {
    expect(interpretServedReport({ installed: true, version: '1.2.0' }, target)).toEqual({ kind: 'unsupported' });
  });

  it('stops at once on an answer that asking again will not change', async () => {
    let polls = 0;
    const verdict = await waitUntilServed(target, {
      timeoutMs: 60_000,
      intervalMs: 3_000,
      fetchReport: async () => { polls += 1; return { ok: false, status: 403, error: 'forbidden', retryable: false }; },
      now: () => 0,
      sleep: async () => {},
    });
    expect(verdict).toEqual({ kind: 'unreadable', status: 403, error: 'forbidden' });
    expect(polls).toBe(1);
  });
});

describe('devVersion — a semver pre-release of the version the author wrote', () => {
  const at = new Date('2026-11-06T08:30:05Z');

  it('appends -dev.<YYYYMMDDHHMMSS> (UTC) to a release version', () => {
    expect(devVersion('1.2.0', at)).toEqual({ ok: true, version: '1.2.0-dev.20261106083005' });
  });
  it('keeps an existing pre-release and drops build metadata', () => {
    expect(devVersion('1.2.0-beta.1+sha.abc', at)).toEqual({ ok: true, version: '1.2.0-beta.1.dev.20261106083005' });
  });
  it('falls back to 0.0.0 for a versionless artifact', () => {
    expect(devVersion(undefined, at)).toEqual({ ok: true, version: '0.0.0-dev.20261106083005' });
  });
  it('refuses a version that is not semver rather than repairing it', () => {
    const result = devVersion('v1.2', at);
    expect(result.ok).toBe(false);
  });
});

describe('os deploy — a self-hosted runtime as the active target (os environments use-runtime)', () => {
  const RUNTIME = 'http://runtime.test:8080';
  const KEY = 'osk_runtime_key';
  let home = '';
  let work = '';
  const previous: Record<string, string | undefined> = {};
  const prevCwd = process.cwd();
  let output: string[] = [];
  const RUNTIME_ENV = [...MANAGED_ENV, 'OS_RUNTIME_URL', 'OS_RUNTIME_TOKEN', 'OS_RUNTIME_EMAIL', 'OS_RUNTIME_PASSWORD'] as const;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'os-30888-deploy-home-'));
    work = await mkdtemp(join(tmpdir(), 'os-30888-deploy-work-'));
    await mkdir(join(home, '.objectstack'), { recursive: true });
    for (const key of ['HOME', 'USERPROFILE', ...RUNTIME_ENV]) previous[key] = process.env[key];
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    for (const key of RUNTIME_ENV) delete process.env[key];
    // A cloud login AND a remembered runtime that is the active target: the runtime wins.
    await writeFile(join(home, '.objectstack', 'cloud.json'), JSON.stringify({
      url: CLOUD_PLANE, token: 'cloud_tok', createdAt: 'now',
      runtimeTarget: { url: RUNTIME, token: KEY, recordedAt: 'then' }, deployTarget: 'runtime',
    }));
    process.chdir(work);
    compileForDeploy.mockReset();
    compileForDeploy.mockImplementation((artifactPath: string) => {
      mkdirSync(dirname(artifactPath), { recursive: true });
      writeFileSync(artifactPath, JSON.stringify({ manifest: { id: 'com.acme.crm', name: 'Acme CRM', version: '1.2.0' }, objects: [] }));
      return 0;
    });
    output = [];
    const record = (...args: unknown[]) => { output.push(args.map(String).join(' ')); };
    vi.spyOn(console, 'log').mockImplementation(record);
    vi.spyOn(console, 'error').mockImplementation(record);
    canAskOnTerminal.mockReset();
    canAskOnTerminal.mockImplementation(() => false);
    askYesNo.mockReset();
    askYesNo.mockImplementation(async () => false);
  });

  afterEach(async () => {
    process.chdir(prevCwd);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(home, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
  });

  type Sent = { url: string; method: string; headers: Record<string, string>; body: any };
  type Answer = { status: number; body: unknown };
  const PLAN = {
    dryRun: true, manifestId: 'com.acme.crm', version: '1.2.0', installedVersion: '1.1.0',
    plan: { declaredRenames: [{ object: 'lead', from: 'phone', to: 'mobile' }] },
    environment: { columns: [{ object: 'lead', field: 'phone', rows: 3 }] },
  };
  const INSTALLED = { manifestId: 'com.acme.crm', version: '1.2.0', hotLoaded: true, installedAt: '2026-11-07T00:00:00.000Z' };
  const ok = (data: unknown): Answer => ({ status: 200, body: { success: true, data } });
  const refused = (status: number, code: string, message: string, details?: unknown): Answer =>
    ({ status, body: { success: false, error: { code, message, ...(details ? { details } : {}) } } });

  /** The runtime: the dry-run answer, then the install answer. Anything else is unexpected. */
  function stubRuntime(answers: { dryRun?: Answer; install?: Answer }): Sent[] {
    const sent: Sent[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init: any = {}) => {
      const url = String(input);
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      sent.push({ url, method: init.method ?? 'GET', headers: { ...(init.headers ?? {}) }, body });
      const answer = url === `${RUNTIME}/api/v1/marketplace/install-local` && init.method === 'POST'
        ? (body?.dryRun ? answers.dryRun ?? ok(PLAN) : answers.install ?? ok(INSTALLED))
        : { status: 599, body: { success: false, error: { message: `unexpected ${init.method} ${url}` } } };
      return {
        ok: answer.status >= 200 && answer.status < 300,
        status: answer.status,
        statusText: String(answer.status),
        headers: { get: () => null },
        json: async () => answer.body,
      } as any;
    }));
    return sent;
  }

  async function deploy(argv: string[] = []): Promise<number | undefined> {
    try {
      await Deploy.run(argv);
      return undefined;
    } catch (err: any) {
      const exit = err?.oclif?.exit ?? err?.exitCode;
      if (exit === undefined) throw err;
      return exit;
    }
  }
  const text = () => output.join('\n');

  it('with no flags: builds, asks the dry run (plan printed), installs the build inline, and reports it live', async () => {
    const sent = stubRuntime({});

    const exit = await deploy();

    expect(exit, text()).toBeUndefined();
    expect(compileForDeploy).toHaveBeenCalledWith(join(work, 'dist', 'objectstack.json'));
    // Two calls, both to the remembered runtime with its key: the dry run, then the install. No cloud call.
    expect(sent.map((s) => [s.method, s.url, s.body?.dryRun === true])).toEqual([
      ['POST', `${RUNTIME}/api/v1/marketplace/install-local`, true],
      ['POST', `${RUNTIME}/api/v1/marketplace/install-local`, false],
    ]);
    for (const s of sent) expect(s.headers.Authorization).toBe(`Bearer ${KEY}`);
    // Inline artifact, the manifest's own version: no catalog, no -dev suffix.
    expect(sent[1].body.manifest.id).toBe('com.acme.crm');
    expect(sent[1].body.manifest.version).toBe('1.2.0');
    expect(sent[1].body.packageId).toBeUndefined();
    // The plan is printed, declared rename included, before the install.
    expect(text()).toContain('Renames declared by renamedFrom');
    expect(text()).toContain('lead.phone → mobile — 3 row(s) hold a value');
    expect(text()).toContain(`Live: ${RUNTIME} now serves com.acme.crm 1.2.0.`);
  });

  it('a refusal from the dry run stops the deploy before any install', async () => {
    const sent = stubRuntime({ dryRun: refused(422, 'VALIDATION_ERROR', "Package 'com.acme.crm' declares a job with no body.") });

    const exit = await deploy();

    expect(exit).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.dryRun).toBe(true);
    expect(text()).toContain('Install failed (422 VALIDATION_ERROR)');
  });

  it('a runtime that declines install-local (404, e.g. booted from a composed artifact) is named, exit 1', async () => {
    const sent = stubRuntime({ dryRun: { status: 404, body: { success: false, error: { message: 'Not Found' } } } });

    const exit = await deploy();

    expect(exit).toBe(1);
    expect(sent).toHaveLength(1);
    expect(text()).toContain(`${RUNTIME} does not serve install-local`);
    expect(text()).toContain('A runtime booted from a composed artifact takes no package installs');
  });

  it('a runtime that predates the dry run is said so, exit 1, naming what to do', async () => {
    // It ignored `dryRun` and installed: the answer carries no `dryRun`.
    const sent = stubRuntime({ dryRun: ok(INSTALLED) });

    const exit = await deploy();

    expect(exit).toBe(1);
    expect(sent).toHaveLength(1);
    expect(text()).toContain('does not support a dry run');
    expect(text()).toContain('Upgrade the runtime to preview an upgrade before it is installed, then run `os deploy` again.');
  });

  it("the install's refusal stops the deploy, and its retry names os deploy; the confirmation passes through", async () => {
    const accessRefusal = refused(409, 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED', 'confirm', {
      findings: [{ describe: "permission set 'sales' would re-enable lead.delete" }], findingSet: 'fs_123',
    });
    let sent = stubRuntime({ install: accessRefusal });
    expect(await deploy()).toBe(1);
    expect(sent).toHaveLength(2);
    expect(text()).toContain('os deploy --confirm-access-upgrade fs_123');

    vi.unstubAllGlobals();
    sent = stubRuntime({});
    expect(await deploy(['--confirm-access-upgrade', 'fs_123']), text()).toBeUndefined();
    expect(sent[0].body.confirmAccessUpgrade).toBeUndefined();
    expect(sent[1].body.confirmAccessUpgrade).toBe('fs_123');
  });

  it("the schema upgrade refusal's retry names os deploy --confirm-upgrade, and the token passes through", async () => {
    const schemaRefusal = refused(409, 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED', 'confirm', {
      findings: [{ describe: 'acme_lead.company (text) is removed while acme_lead.account_name (text) is added' }],
      findingSet: 'schema-upgrade:abc',
    });
    let sent = stubRuntime({ install: schemaRefusal });
    expect(await deploy()).toBe(1);
    expect(sent).toHaveLength(2);
    expect(text()).toContain('os deploy --confirm-upgrade schema-upgrade:abc');

    vi.unstubAllGlobals();
    sent = stubRuntime({});
    expect(await deploy(['--confirm-upgrade', 'schema-upgrade:abc']), text()).toBeUndefined();
    expect(sent[0].body.confirmSchemaUpgrade).toBeUndefined();
    expect(sent[1].body.confirmSchemaUpgrade).toBe('schema-upgrade:abc');
  });

  it("the installation-wide uniques stop's retry names os deploy --confirm-global-uniques, and the confirmation passes through", async () => {
    const uniquesRefusal = refused(409, 'UNIQUE_SCOPE_CONFIRMATION_REQUIRED', "acme_lead.email is unique: 'global'");
    let sent = stubRuntime({ install: uniquesRefusal });
    expect(await deploy()).toBe(1);
    expect(sent).toHaveLength(2);
    expect(text()).toContain('os deploy --confirm-global-uniques');

    vi.unstubAllGlobals();
    sent = stubRuntime({});
    expect(await deploy(['--confirm-global-uniques']), text()).toBeUndefined();
    expect(sent[0].body.confirmGlobalUniques).toBeUndefined();
    expect(sent[1].body.confirmGlobalUniques).toBe(true);
  });

  it('declares every confirmation flag the embedded install prints as its retry', () => {
    const confirmations = Object.keys(PackageInstall.flags).filter((name) => name.startsWith('confirm-'));
    expect(confirmations).toContain('confirm-global-uniques');
    for (const name of confirmations) expect(Object.keys(Deploy.flags), name).toContain(name);
  });

  it('a package the running kernel could not load is not called live: exit 1', async () => {
    stubRuntime({ install: ok({ ...INSTALLED, hotLoaded: false, hotLoadError: 'boom' }) });

    expect(await deploy()).toBe(1);
    expect(text()).toContain('it is not live: it loads when the runtime restarts');
    expect(text()).not.toContain('Live:');
  });

  it('a failed build installs nothing', async () => {
    const sent = stubRuntime({});
    compileForDeploy.mockImplementation(() => 1);

    expect(await deploy()).toBe(1);
    expect(sent).toHaveLength(0);
    expect(text()).toContain('Nothing was installed.');
  });

  it('--confirm-global-uniques is refused when the target is ObjectOS Cloud, before anything is sent', async () => {
    await writeFile(join(home, '.objectstack', 'cloud.json'), JSON.stringify({ url: CLOUD_PLANE, token: 'cloud_tok', createdAt: 'now' }));
    const sent = stubRuntime({});

    expect(await deploy(['--confirm-global-uniques'])).toBe(1);
    expect(sent).toHaveLength(0);
    expect(compileForDeploy).not.toHaveBeenCalled();
    expect(text()).toContain('`--confirm-global-uniques` confirms a self-hosted runtime');
  });
  // ── #30887: the plan before the install (epic cloud#3652 Q3) ──────────────

  const SUSPECTED_PLAN = {
    dryRun: true, manifestId: 'com.acme.crm', version: '1.2.0', installedVersion: '1.1.0',
    plan: {
      fields: { added: [{ object: 'acme_lead', field: 'account_name', type: 'text' }], removed: [{ object: 'acme_lead', field: 'company', type: 'text' }] },
      declaredRenames: [],
      suspectedRenames: [{ object: 'acme_lead', field: 'company', type: 'text', candidates: [{ field: 'account_name', type: 'text' }] }],
      typeChanges: [],
    },
    environment: { columns: [{ object: 'acme_lead', field: 'company', rows: 7 }] },
  };
  const SCHEMA_REFUSAL = refused(409, 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED', 'confirm', {
    findings: [{ kind: 'suspected_rename', describe: 'acme_lead.company (text) is removed while acme_lead.account_name (text) is added' }],
    findingSet: 'schema-upgrade:abc',
  });

  /** A runtime that judges as install-local does: the suspected-rename plan, and the install refused unless the token rides along. */
  function stubJudgingRuntime(): Sent[] {
    const sent: Sent[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init: any = {}) => {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      sent.push({ url: String(input), method: init.method ?? 'GET', headers: { ...(init.headers ?? {}) }, body });
      const answer = body?.dryRun
        ? ok(SUSPECTED_PLAN)
        : body?.confirmSchemaUpgrade === 'schema-upgrade:abc' ? ok(INSTALLED) : SCHEMA_REFUSAL;
      return {
        ok: answer.status < 300, status: answer.status, statusText: String(answer.status),
        headers: { get: () => null }, json: async () => answer.body,
      } as any;
    }));
    return sent;
  }

  it('a plan with only additions and a declared rename installs without a question, even on a terminal', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    const sent = stubRuntime({
      dryRun: ok({ ...PLAN, plan: { ...PLAN.plan, fields: { added: [{ object: 'lead', field: 'mobile', type: 'text' }] } } }),
    });

    expect(await deploy(), text()).toBeUndefined();

    expect(sent).toHaveLength(2);
    expect(askYesNo).not.toHaveBeenCalled();
    expect(text()).toContain('+ lead.mobile (text)');
    expect(text()).toContain('lead.phone → mobile');
    expect(text()).toContain(`Live: ${RUNTIME} now serves com.acme.crm 1.2.0.`);
  });

  it('an undeclared suspected rename stops before any write off a terminal: the plan, the renamedFrom hint, exit 1, no question', async () => {
    const sent = stubJudgingRuntime();

    expect(await deploy()).toBe(1);

    expect(sent).toHaveLength(2);
    expect(sent[1].body.confirmSchemaUpgrade).toBeUndefined();
    expect(askYesNo).not.toHaveBeenCalled();
    expect(text()).toContain('Suspected renames (no renamedFrom links them)');
    expect(text()).toContain("declare its old key in the new field's `renamedFrom`");
    expect(text()).toContain('os deploy --confirm-upgrade schema-upgrade:abc');
    expect(text()).not.toContain('Live:');
  });

  it("on a terminal the Q3 stop asks; yes installs with the refusal's own token in the body", async () => {
    canAskOnTerminal.mockImplementation(() => true);
    askYesNo.mockImplementation(async () => true);
    const sent = stubJudgingRuntime();

    expect(await deploy(), text()).toBeUndefined();

    expect(askYesNo).toHaveBeenCalledTimes(1);
    expect(askYesNo.mock.calls[0][0]).toContain('accepting each finding as listed');
    expect(sent.map((s) => s.body?.confirmSchemaUpgrade ?? null)).toEqual([null, null, 'schema-upgrade:abc']);
    expect(text()).toContain(`Live: ${RUNTIME} now serves com.acme.crm 1.2.0.`);
  });

  it('on a terminal, declining the Q3 stop deploys nothing: exit 1, no third call', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    const sent = stubJudgingRuntime();

    expect(await deploy()).toBe(1);

    expect(askYesNo).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(2);
    expect(text()).toContain(`Nothing was deployed to ${RUNTIME}.`);
    expect(text()).not.toContain('Live:');
  });

  it('only the Q3 stop asks: an access-upgrade refusal on a terminal prints its retry and asks nothing', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    const sent = stubRuntime({ install: refused(409, 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED', 'confirm', { findings: [], findingSet: 'fs_1' }) });

    expect(await deploy()).toBe(1);

    expect(askYesNo).not.toHaveBeenCalled();
    expect(sent).toHaveLength(2);
    expect(text()).toContain('os deploy --confirm-access-upgrade fs_1');
  });

  it('--dry-run builds, prints the plan and what would stop, and installs nothing', async () => {
    const sent = stubJudgingRuntime();

    expect(await deploy(['--dry-run']), text()).toBeUndefined();

    expect(compileForDeploy).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.dryRun).toBe(true);
    expect(text()).toContain('acme_lead.company → account_name?');
    expect(text()).toContain('Deploying this build would stop for your confirmation — 1 finding(s):');
    expect(text()).toContain('acme_lead.company (text) is removed while acme_lead.account_name (text) is added');
    expect(text()).toContain(`Dry run: nothing was installed into ${RUNTIME}.`);
  });

  it('--dry-run on a plan in which nothing asks says it installs as it is', async () => {
    const sent = stubRuntime({ dryRun: ok({ ...PLAN, plan: { ...PLAN.plan, suspectedRenames: [], typeChanges: [] } }) });

    expect(await deploy(['--dry-run']), text()).toBeUndefined();

    expect(sent).toHaveLength(1);
    expect(text()).toContain('Nothing in this plan asks for a confirmation');
  });

  /** Run with `--json`, capturing what reaches the REAL stdout. */
  async function deployJson(argv: string[]): Promise<{ exit: number | undefined; stdout: string }> {
    const writes: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
      writes.push(String(chunk));
      const done = rest.find((r) => typeof r === 'function') as (() => void) | undefined;
      done?.();
      return true;
    }) as any);
    const exit = await deploy(['--json', ...argv]);
    return { exit, stdout: writes.join('') };
  }

  it('--json: the plan and the Q3 refusal are ONE document on stdout, and the exit is non-zero', async () => {
    canAskOnTerminal.mockImplementation(() => true);
    const sent = stubJudgingRuntime();

    const { exit, stdout } = await deployJson([]);

    expect(exit).toBe(1);
    expect(sent).toHaveLength(2);
    expect(askYesNo, 'never asked under --json').not.toHaveBeenCalled();
    expect(compileForDeploy.mock.calls[0][1]).toEqual({ stdoutToStderr: true });
    const doc = JSON.parse(stdout);
    expect(doc).toMatchObject({
      target: 'runtime',
      url: RUNTIME,
      result: 'refused',
      package: { manifestId: 'com.acme.crm', version: '1.2.0', installedVersion: '1.1.0' },
      plan: SUSPECTED_PLAN.plan,
      environment: SUSPECTED_PLAN.environment,
      refusal: { status: 409, code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED' },
      confirm: 'os deploy --confirm-upgrade schema-upgrade:abc',
    });
    expect(doc.refusal.details.findingSet).toBe('schema-upgrade:abc');
    expect(doc.wouldStop).toHaveLength(1);
  });

  it('--json --dry-run: the plan as one document, exit 0, nothing installed', async () => {
    const sent = stubRuntime({ dryRun: ok({ ...PLAN, plan: { ...PLAN.plan, suspectedRenames: [], typeChanges: [] } }) });

    const { exit, stdout } = await deployJson(['--dry-run']);

    expect(exit).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(JSON.parse(stdout)).toMatchObject({ result: 'planned', refusal: null, confirm: null, wouldStop: [] });
  });

  it('--json on a clean deploy: one document, result installed, exit 0', async () => {
    stubRuntime({});

    const { exit, stdout } = await deployJson([]);

    expect(exit).toBeUndefined();
    expect(JSON.parse(stdout)).toMatchObject({ result: 'installed', error: null, wouldStop: null });
  });

  it('--dry-run with ObjectOS Cloud as the target goes to the control plane, never to the runtime', async () => {
    await writeFile(join(home, '.objectstack', 'cloud.json'), JSON.stringify({ url: CLOUD_PLANE, token: 'cloud_tok', createdAt: 'now' }));
    const sent = stubRuntime({});

    expect(await deploy(['--dry-run'])).toBe(1);
    expect(sent.filter((c) => c.url.startsWith(RUNTIME))).toHaveLength(0);
    expect(sent.filter((c) => c.method === 'POST' && c.url.endsWith('/versions') && c.body?.version !== undefined)).toHaveLength(0);
  });

  it("os dev's d key on a plan with an undeclared rename: the question shows on a cooked terminal; declining deploys nothing", async () => {
    canAskOnTerminal.mockImplementation(() => true);
    const sent = stubJudgingRuntime();
    // The key's own fake terminal; the deploy it runs is this command, in-process.
    const terminal = Object.assign(new EventEmitter(), {
      isTTY: true,
      raw: false,
      setRawMode(mode: boolean) { terminal.raw = mode; return terminal; },
      setEncoding() { return terminal; },
      resume() { return terminal; },
      pause() { return terminal; },
    });
    askYesNo.mockImplementation(async () => {
      expect(terminal.raw, 'the question must read a cooked terminal').toBe(false);
      return false;
    });
    const printed: string[] = [];
    const handle = attachDeployKey({
      input: terminal as any,
      print: (line) => printed.push(line),
      isLoggedIn: async () => true,
      runLogin: async () => 0,
      runDeploy: async () => (await deploy()) ?? 0,
      runtimeTarget: async () => RUNTIME,
      onInterrupt: () => {},
    });

    terminal.emit('data', 'd');
    await handle!.current;

    expect(askYesNo).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(2);
    expect(sent.every((s) => s.body?.confirmSchemaUpgrade === undefined)).toBe(true);
    expect(printed).toContain('os deploy exited with status 1 — see above. Press d to try again.');
    expect(terminal.raw, 'the key listens again').toBe(true);
    handle!.detach();
  });
});
