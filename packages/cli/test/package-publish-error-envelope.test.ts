// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os package publish` renders a failed publish as the SERVER's own sentence,
 * never as the literal `[object Object]` (commit c2b97c2a1).
 *
 * ## The defect
 *
 * Both request helpers built their failure text with
 * `String(parsed?.error ?? response.statusText ?? ...)`. In the declared
 * envelope `error` is an OBJECT — `{ code, message }` — so `String(...)`
 * stringified the object, and `??` never reached `statusText` because an object
 * is not nullish. Every failed publish printed the same seven characters
 * regardless of what the control plane had refused and why.
 *
 * ## Why the reader is tolerant, and why that is a measurement rather than a guess
 *
 * The `/api/v1/cloud/**` routes are served by the sibling `cloud` repo, so no
 * in-repo suite can drive the real producer. The measurement that picked the
 * read shape is objectui's `readApiError`
 * (`packages/app-shell/src/console/marketplace/marketplaceApi.ts`): the same
 * `service-cloud` family answers failures in BOTH the declared envelope and a
 * flat `error: '<sentence>'` written by its `fail()` helper, mid-conversion
 * under cloud#944. Both arms are therefore driven below. A strict envelope-only
 * read would have turned today's live flat dialect into a different unreadable
 * failure, which is why #10675's reader is not reused here — see the docblock
 * on `readErrorMessage`.
 *
 * ## Why the command is driven rather than the helper alone
 *
 * The helper has its own unit coverage. These cases exist because the defect
 * was at the CALL SITE — the value handed to `printError` — and all three sites
 * (`postJson` twice, `postBinary` once) have to be shown reaching the operator
 * with the server's text, including the icon upload, which is the only
 * `postBinary` caller in the command.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sendError } from '@objectstack/types';
import { schemaUpgradeVerdict } from '@objectstack/metadata-core';
import { serverBody } from '../src/utils/__tests__/server-body.js';
import PackagePublish from '../src/commands/package/publish.js';
import { PUBLISH_RETRY_FLAGS, retryCommandOf, withFlagsBeforeTail, type RetryFlagSpec } from '../src/utils/publish-confirm-upgrade.js';

/** A failure body written by the server's OWN writer — the declared envelope. */
const declared = (status: number, code: any, message: string) =>
  serverBody((r) => sendError(r, status, code, message));

/**
 * The control plane's still-live flat dialect (cloud#944). Written as a literal
 * because its writer lives in the closed `cloud` repo; this transcription is
 * what to re-check if that dialect ever changes.
 */
const flat = (message: string) => ({ success: false, error: message });

/** Smallest valid PNG, so `--icon-file` reaches the binary upload step. */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

type Call = { url: string };

describe('os package publish — a failed publish shows the server’s reason', () => {
  let dir = '';
  const prevEnv = { url: process.env.OS_CLOUD_URL, key: process.env.OS_CLOUD_API_KEY };
  const prevCwd = process.cwd();
  let output: string[] = [];

  beforeEach(() => {
    output = [];
    for (const channel of ['error', 'log', 'warn'] as const) {
      vi.spyOn(console, channel).mockImplementation((...args: unknown[]) => {
        output.push(args.map(String).join(' '));
      });
    }
  });

  afterEach(async () => {
    process.chdir(prevCwd);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.env.OS_CLOUD_URL = prevEnv.url;
    process.env.OS_CLOUD_API_KEY = prevEnv.key;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = '';
  });

  async function artifact(): Promise<string> {
    dir = await mkdtemp(join(tmpdir(), 'package-publish-err-'));
    const path = join(dir, 'objectstack.json');
    await writeFile(
      path,
      JSON.stringify({
        manifest: { id: 'com.acme.crm', name: 'Acme CRM', version: '1.2.0' },
        objects: [],
      }),
    );
    process.env.OS_CLOUD_URL = 'http://cloud.test';
    process.env.OS_CLOUD_API_KEY = 'tok_123';
    return path;
  }

  /**
   * Stub the cloud so exactly one step fails with `body`, and every earlier
   * step succeeds — so each case isolates one call site.
   */
  function stubCloud(failOn: 'packages' | 'icon' | 'versions', status: number, body: unknown): Call[] {
    const calls: Call[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push({ url });
      const step = url.endsWith('/icon') ? 'icon' : url.endsWith('/versions') ? 'versions' : 'packages';
      if (step === failOn) {
        // `statusText` is '' exactly as an HTTP/2 response reports it, so no
        // case can pass on a reason phrase the real transport would not supply.
        return { ok: false, status, statusText: '', json: async () => body } as any;
      }
      const data = step === 'versions'
        ? { id: 'ver_1', version: '1.2.0', listing_status: 'draft' }
        : step === 'icon'
          ? { icon_url: '/icons/com.acme.crm.png' }
          : { id: 'pkg_1', created: true, visibility: 'org' };
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data }) } as any;
    }));
    return calls;
  }

  async function runExpectingExit1(args: string[]): Promise<void> {
    let exitCode: number | undefined;
    try {
      await PackagePublish.run(args);
    } catch (err: any) {
      exitCode = err?.oclif?.exit ?? err?.exitCode;
    }
    expect(exitCode).toBe(1);
  }

  it('prints `error.message` from the declared envelope when registering the package fails', async () => {
    const path = await artifact();
    const calls = stubCloud(
      'packages',
      422,
      declared(422, 'PACKAGE_PUBLISH_FAILED', 'Namespace "crm" is reserved by another publisher.'),
    );

    await runExpectingExit1([path]);

    const printed = output.join('\n');
    expect(calls[0].url).toBe('http://cloud.test/api/v1/cloud/packages');
    expect(printed).toContain('Namespace "crm" is reserved by another publisher.');
    expect(printed).not.toContain('[object');
    // The status still reaches the operator alongside the reason.
    expect(printed).toContain('422');
  });

  it('prints the flat `fail()` sentence the control plane still emits (cloud#944)', async () => {
    const path = await artifact();
    stubCloud('packages', 403, flat('Publisher is not verified.'));

    await runExpectingExit1([path]);

    const printed = output.join('\n');
    expect(printed).toContain('Publisher is not verified.');
    expect(printed).not.toContain('[object');
  });

  it('prints the server’s reason when the VERSION publish fails — the second `postJson` site', async () => {
    const path = await artifact();
    const calls = stubCloud(
      'versions',
      422,
      declared(422, 'PACKAGE_PUBLISH_FAILED', 'Version 1.2.0 already exists for com.acme.crm.'),
    );

    await runExpectingExit1([path]);

    const printed = output.join('\n');
    expect(calls.map((c) => c.url)).toEqual([
      'http://cloud.test/api/v1/cloud/packages',
      'http://cloud.test/api/v1/cloud/packages/pkg_1/versions',
    ]);
    expect(printed).toContain('Version 1.2.0 already exists for com.acme.crm.');
    expect(printed).not.toContain('[object');
  });

  it('prints the server’s reason when the ICON upload fails — the `postBinary` site', async () => {
    const path = await artifact();
    const iconPath = join(dir, 'icon.png');
    await writeFile(iconPath, PNG_1X1);
    const calls = stubCloud('icon', 413, declared(413, 'VALIDATION_ERROR', 'Icon exceeds the 512 KB limit.'));

    await runExpectingExit1([path, '--icon-file', iconPath]);

    const printed = output.join('\n');
    expect(calls.some((c) => c.url.endsWith('/icon'))).toBe(true);
    expect(printed).toContain('Icon exceeds the 512 KB limit.');
    expect(printed).not.toContain('[object');
  });

  /**
   * Reverse verification. With no readable text anywhere in the body AND no
   * reason phrase (HTTP/2), the operator must still get the status line rather
   * than an empty tail — the half of the old chain that `??` also broke, since
   * an empty `statusText` is not nullish either.
   */
  it('falls back to the status line when the body carries no readable text', async () => {
    const path = await artifact();
    stubCloud('packages', 500, { success: false });

    await runExpectingExit1([path]);

    const printed = output.join('\n');
    expect(printed).toContain('HTTP 500');
    expect(printed).not.toContain('[object');
    // `undefined` is judged on what the command printed, not on a Node process
    // warning (`(node:PID) …`) that lands on the same console. Run without a
    // config root, oclif roots the config at `@oclif/core` itself and warns that
    // its dev plugins are missing; from 5.1.12 that warning inspects its plugin
    // options, `ignoreManifest: undefined` among them.
    const commandOutput = output.filter((line) => !line.startsWith('(node:')).join('\n');
    expect(commandOutput).not.toContain('undefined');
  });
});

// ── #30887: the hosted schema upgrade stop (epic cloud#3652 Q3) ─────────────
//
// The control plane's version POST with `install_env_id` judges the install
// before any write. The refusal below is the shape cloud's
// `schemaUpgradeConfirmationRefusal` builds (`service-cloud`
// `routes/package-install/install.ts`, read at cloud `19dbb424925b`, card
// comment 7370246763): 409, `SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`, the
// platform's findings and finding-set token in `details`, `confirmWith`
// naming `confirm_schema_upgrade`, and no `preview` (the version is being
// published, so it is not stored). The findings and token are the
// framework's own verdict, computed here with the same function cloud calls.
describe('os package publish --install — the hosted schema upgrade stop (#30887)', () => {
  let dir = '';
  const prevEnv = { url: process.env.OS_CLOUD_URL, key: process.env.OS_CLOUD_API_KEY };
  let output: string[] = [];
  const VERDICT = schemaUpgradeVerdict('com.acme.crm', {
    suspectedRenames: [{ object: 'acme_lead', field: 'company', type: 'text', candidates: [{ field: 'account_name', type: 'text' }] }],
    typeChanges: [],
  } as any);

  beforeEach(() => {
    output = [];
    for (const channel of ['error', 'log', 'warn'] as const) {
      vi.spyOn(console, channel).mockImplementation((...args: unknown[]) => { output.push(args.map(String).join(' ')); });
    }
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.env.OS_CLOUD_URL = prevEnv.url;
    process.env.OS_CLOUD_API_KEY = prevEnv.key;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = '';
  });

  async function artifact(): Promise<string> {
    dir = await mkdtemp(join(tmpdir(), 'package-publish-30887-'));
    const path = join(dir, 'objectstack.json');
    await writeFile(path, JSON.stringify({ manifest: { id: 'com.acme.crm', name: 'Acme CRM', version: '1.2.0' }, objects: [] }));
    process.env.OS_CLOUD_URL = 'http://cloud.test';
    process.env.OS_CLOUD_API_KEY = 'tok_123';
    return path;
  }

  /** The control plane judging as cloud does: refused until the version POST carries the finding set's token. */
  function stubJudgingCloud(): Array<{ url: string; body: any }> {
    const calls: Array<{ url: string; body: any }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any = {}) => {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, body });
      const ok = (data: unknown) => ({ ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data }) }) as any;
      if (url.endsWith('/api/v1/cloud/environments')) return ok({ environments: [{ id: 'env_only', display_name: 'Only', status: 'active' }] });
      if (!url.endsWith('/versions')) return ok({ id: 'pkg_1', created: false, visibility: 'org' });
      // A control plane from before cloud#5409: the dry-run capability read (no version) is refused for the version.
      if (body.version === undefined) return { ok: false, status: 400, statusText: '', json: async () => ({ success: false, error: 'version is required (semver string)' }) } as any;
      if (body.confirm_schema_upgrade === VERDICT.findingSet) {
        return ok({ id: 'ver_1', version: body.version, listing_status: 'draft', installation: { environment_id: body.install_env_id, installation_id: 'inst_1' } });
      }
      return {
        ok: false, status: 409, statusText: '',
        json: async () => ({
          success: false,
          error: {
            code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED',
            message: `Upgrading Acme CRM from v1.1.0 to v${body.version} would change stored fields in a way the schema sync does not carry — 1 finding(s): ${VERDICT.findings[0].describe} Nothing was installed. Version '${body.version}' was not published either.`,
            httpStatus: 409,
            details: {
              package_id: 'pkg_1', manifest_id: 'com.acme.crm', previous_version: '1.1.0', version: body.version,
              findingSet: VERDICT.findingSet, findings: VERDICT.findings,
              confirmWith: { body: { confirm_schema_upgrade: VERDICT.findingSet } },
            },
          },
        }),
      } as any;
    }));
    return calls;
  }

  async function run(args: string[]): Promise<number | undefined> {
    try {
      await PackagePublish.run(args);
      return undefined;
    } catch (err: any) {
      const exit = err?.oclif?.exit ?? err?.exitCode;
      if (exit === undefined) throw err;
      return exit;
    }
  }

  it('an undeclared suspected rename stops the publish: the finding, both ways forward, exit 1, nothing published', async () => {
    const path = await artifact();
    const calls = stubJudgingCloud();

    expect(await run([path, '--install', '--env', 'env_acme'])).toBe(1);

    const printed = output.join('\n');
    expect(calls.filter((c) => c.url.endsWith('/versions') && c.body?.version !== undefined)).toHaveLength(1);
    expect(calls.find((c) => c.url.endsWith('/versions') && c.body?.version !== undefined)!.body.confirm_schema_upgrade).toBeUndefined();
    expect(printed).toContain('Upgrade stopped — it would rename or retype stored fields without carrying their values. Nothing was published or installed.');
    expect(printed).toContain('acme_lead.company (text) is removed while acme_lead.account_name (text) is added');
    expect(printed).toContain("declare its old key in the new field's `renamedFrom`");
    expect(printed).toContain(`os package publish ${path} --install --env env_acme --confirm-upgrade ${VERDICT.findingSet}`);
    expect(printed).not.toContain('Installed into environment');
  });

  it('--confirm-upgrade sends the token as confirm_schema_upgrade, and the install goes through', async () => {
    const path = await artifact();
    const calls = stubJudgingCloud();

    expect(await run([path, '--install', '--env', 'env_acme', '--confirm-upgrade', VERDICT.findingSet]), output.join('\n')).toBeUndefined();

    expect(calls.find((c) => c.url.endsWith('/versions') && c.body?.version !== undefined)!.body)
      .toMatchObject({ install_env_id: 'env_acme', confirm_schema_upgrade: VERDICT.findingSet });
    expect(output.join('\n')).toContain('Installed into environment');
  });

  it('a stale token is refused again and the retry names only the current one', async () => {
    const path = await artifact();
    stubJudgingCloud();

    expect(await run([path, '--install', '--env', 'env_acme', '--confirm-upgrade', 'schema-upgrade:stale'])).toBe(1);

    const printed = output.join('\n');
    expect(printed).toContain(`--confirm-upgrade ${VERDICT.findingSet}`);
    expect(printed).not.toContain('schema-upgrade:stale');
  });

  // The retry line repeats the run's arguments; a credential is never among them.
  const SECRET = 'tok_secret_do_not_print_30887';
  it.each([
    ['--token KEY', ['--token', SECRET]],
    ['--token=KEY', [`--token=${SECRET}`]],
    ['-t KEY', ['-t', SECRET]],
    ['-tKEY', [`-t${SECRET}`]],
  ])('the retry line never prints the API key given as %s, and keeps the target flags', async (_form, tokenArgs) => {
    const path = await artifact();
    stubJudgingCloud();
    const written: string[] = [];
    const realWrite = process.stdout.write.bind(process.stdout);
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
      written.push(String(chunk));
      return realWrite(chunk as any, ...(rest as []));
    }) as any);

    expect(await run([path, '--install', '--env', 'env_acme', ...tokenArgs, '--server', 'http://cloud.test', '-n', 'notes'])).toBe(1);

    const printed = [...output, ...written].join('\n');
    expect(printed).not.toContain(SECRET);
    expect(printed).toContain(
      `os package publish ${path} --install --server http://cloud.test -n notes --env env_acme --confirm-upgrade ${VERDICT.findingSet}`,
    );
  });

  // N5: the retry names the environment that refused, however it was resolved —
  // the confirming token names no environment, so an unpinned retry could land elsewhere.
  describe('the retry is pinned to the environment that refused', () => {
    const prev = { home: process.env.HOME, profile: process.env.USERPROFILE, envId: process.env.OS_ENVIRONMENT_ID };
    let home = '';
    beforeEach(async () => {
      home = await mkdtemp(join(tmpdir(), 'package-publish-30887-home-'));
      process.env.HOME = home;
      process.env.USERPROFILE = home;
      delete process.env.OS_ENVIRONMENT_ID;
    });
    afterEach(async () => {
      for (const [key, value] of [['HOME', prev.home], ['USERPROFILE', prev.profile], ['OS_ENVIRONMENT_ID', prev.envId]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(home, { recursive: true, force: true });
    });

    it('the organization\'s only environment, resolved without --env, is named in the retry', async () => {
      const path = await artifact();
      const calls = stubJudgingCloud();

      expect(await run([path, '--install'])).toBe(1);

      expect(calls.find((c) => c.url.endsWith('/versions') && c.body?.version !== undefined)!.body.install_env_id).toBe('env_only');
      expect(output.join('\n')).toContain(`os package publish ${path} --install --env env_only --confirm-upgrade ${VERDICT.findingSet}`);
    });

    it('an environment from $OS_ENVIRONMENT_ID is named in the retry', async () => {
      const path = await artifact();
      stubJudgingCloud();
      process.env.OS_ENVIRONMENT_ID = 'env_from_var';

      expect(await run([path, '--install'])).toBe(1);

      expect(output.join('\n')).toContain(`os package publish ${path} --install --env env_from_var --confirm-upgrade ${VERDICT.findingSet}`);
    });

    it('a typed --env is named once, as the environment that refused', async () => {
      const path = await artifact();
      stubJudgingCloud();

      expect(await run([path, '--env=env_acme', '--install'])).toBe(1);

      const printed = output.join('\n');
      expect(printed).toContain(`os package publish ${path} --install --env env_acme --confirm-upgrade ${VERDICT.findingSet}`);
      expect(printed).not.toContain('--env=env_acme');
    });
  });

  it('the retry builder keeps a `--` tail verbatim and a kept boolean\'s --no- form', () => {
    const flags: Record<string, RetryFlagSpec> = {
      wait: { type: 'boolean', allowNo: true },
      token: { type: 'option', char: 't' },
      env: { type: 'option' },
    };
    const keep = new Set(['wait', 'env']);
    expect(retryCommandOf('os deploy', ['--no-wait', '-t', 'k1', '--', '--token', 'not a flag'], flags, keep))
      .toBe("os deploy --no-wait -- --token 'not a flag'");
    // The pinned environment and the confirmation go BEFORE the `--` tail, where they still parse as flags.
    const retry = retryCommandOf('os deploy', ['--no-wait', '--', '-x', 'a -- b'], flags, keep, ['--env', 'e1']);
    expect(retry).toBe("os deploy --no-wait --env e1 -- -x 'a -- b'");
    expect(withFlagsBeforeTail(retry, ['--confirm-upgrade', 'tok']))
      .toBe("os deploy --no-wait --env e1 --confirm-upgrade tok -- -x 'a -- b'");
    // A quoted word that reads ` -- ` is not the separator; with no separator the flags go last.
    expect(withFlagsBeforeTail("os deploy 'a -- b'", ['--confirm-upgrade', 'tok'])).toBe("os deploy 'a -- b' --confirm-upgrade tok");
    expect(withFlagsBeforeTail("os deploy 'it'\\''s -- x' -- y", ['--confirm-upgrade', 'tok']))
      .toBe("os deploy 'it'\\''s -- x' --confirm-upgrade tok -- y");
    // A boolean off the keep list is dropped in either spelling, and takes no value with it.
    expect(retryCommandOf('os deploy', ['--no-wait', 'pos', '--env', 'e1'], flags, new Set(['env'])))
      .toBe('os deploy pos --env e1');
  });

  it('the retry builder keeps only allowlisted flags, drops a dropped flag WITH its value, and keeps positionals', () => {
    const flags = PackagePublish.flags as Record<string, RetryFlagSpec>;
    expect(retryCommandOf('os package publish', ['a b.json', '--token', 'k1', '--install', '--confirm-upgrade=old', '-v', '2.0.0'], flags, PUBLISH_RETRY_FLAGS))
      .toBe("os package publish 'a b.json' --install -v 2.0.0");
    // A flag the allowlist does not name is left out, even one that is not a credential.
    expect(retryCommandOf('os package publish', ['x.json', '--install', '--org', 'o1'], flags, new Set(['install'])))
      .toBe('os package publish x.json --install');
  });

  it('--confirm-upgrade without --install is refused before any request', async () => {
    const path = await artifact();
    const calls = stubJudgingCloud();

    expect(await run([path, '--confirm-upgrade', VERDICT.findingSet])).toBe(1);

    expect(calls).toHaveLength(0);
    expect(output.join('\n')).toContain('`--confirm-upgrade` confirms the schema findings of an install');
  });
});
