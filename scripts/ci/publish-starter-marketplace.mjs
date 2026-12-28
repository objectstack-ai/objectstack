#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// publish-starter-marketplace -- publish examples/app-starter to an ObjectOS
// Cloud marketplace as THE first-party starter. The body of the publish step in
// publish-starter-staging.yml and publish-starter-production.yml (#38024).
//
//   node scripts/ci/publish-starter-marketplace.mjs [--dry-run] [--app-dir <dir>]
//   node scripts/ci/publish-starter-marketplace.mjs --self-test
//
// ## What reads the row this writes
//
// A new workspace's first environment installs the platform starter on first
// open (objectstack-ai/cloud#5149). The control plane counts exactly ONE row as
// that starter: a `sys_package` with manifest id `com.example.starter`,
// `is_starter: true`, no owner organization (first-party), visibility
// `marketplace`, and an approved version. Nothing else creates that row, so
// until this runs the cloud path does nothing.
//
// The same row is the start wizard's first scenario (#39874): the control
// plane's `GET /api/v1/marketplace/start-scenarios` (objectstack-ai/cloud#5479)
// lists a first-party package only when its `sys_package.start_wizard_order`
// is set, ordered by it. This publish sends `start_wizard_order: 1` on the
// upsert, so the Starter is listed first. The publish door writes that column
// only for a first-party service-mode publish -- this one -- and the upsert
// writes it even when the version then answers 409.
//
// ## Why this is not `os package publish`
//
// The CLI never sends `is_starter`: `isStarter` is a retired manifest key there,
// because the starter flag is the platform's to decide, never an author's
// claim (`packages/cli/src/commands/package/publish.ts`,
// `RETIRED_INERT_MANIFEST_KEYS`). This first-party publish IS the platform
// deciding, so it sends the flag from its own payload, as HotCRM's
// `scripts/publish-marketplace.mjs` sends its own first-party constants.
//
// ## The two requests
//
//   1. POST {OS_CLOUD_URL}/api/v1/cloud/packages -- upsert by manifest id.
//      `visibility: marketplace`, `is_starter: true`, `start_wizard_order: 1`,
//      and NO `owner_org_id`: a service-mode caller that names no owner mints
//      the first-party row.
//   2. POST {OS_CLOUD_URL}/api/v1/cloud/packages/:id/versions -- the built
//      artifact, with `auto_approve: true` (honoured for a platform-admin key
//      only; without it the version stays draft and the catalog hides it).
//      A version that answers with a `listing_status` other than `approved`
//      fails the run. 409 means the version is already there: a re-run is a
//      no-op, not a failure -- but this run did not see that version's status,
//      so it says approval was NOT verified rather than calling it published
//      (a draft left by an earlier run with a non-admin key also answers 409).
//      A 2xx answer that carries no `listing_status` is reported the same way.
//
// ## Comparing the two planes
//
// Every run, a dry run included, prints the commit it built from and a sha256
// of the bundle it sends. The starter is never tagged, so these two lines are
// what tells a production publish apart from the staging one it promotes.
//
// Auth is `Authorization: Bearer $OS_CLOUD_API_KEY` (service mode).
//
// ## The version
//
// The version is `examples/app-starter/package.json`'s, which changesets bump
// on every release. The manifest's own `version` is hand-kept and has not moved
// since the package was created, so publishing it would answer 409 forever and
// leave every later change unpublished. The artifact's `manifest.version` is
// set to the published version before it is sent, and the run says so, so the
// stored bundle and its version row agree. While `main` is in prerelease mode
// the version carries `-next.N`.
//
// ## The listing
//
// The listing text is written for the person choosing the app, one Markdown
// file per language the app ships: `examples/app-starter/listing/LOCALE.md`,
// LOCALE being a tag of the app's own `i18n.supportedLocales`. The default
// locale's file is the package's `readme`; every other one is
// `translations[LOCALE].readme`. The app's README.md is for developers and is
// never sent. The icon is the platform's own logo. The marketplace refuses a
// listing with no readme or no icon
// (content/docs/deployment/marketplace-handbook.mdx).
//
// One taxonomy facet is sent, because the marketplace refuses a version whose
// package names none: `business_functions`, on the package upsert, read from
// `businessFunctions` in examples/app-starter/objectstack.manifest.json -- the
// file and key `os package publish` reads it from, sent to the request it sends
// it on. It is checked with the spec's own `MarketplaceBusinessFunctionsSchema`
// (1-3 distinct values, the first one primary), loaded from the `@objectstack/
// spec` the starter depends on, never a copy of the list kept here, and sent in
// the order the file gives. That file carries nothing else: any other key in it
// is refused, because this publish would not send it. Nothing else is invented
// for the listing: no tags, no other facet.
//
// The listing's name and one-liner are sent in every language the starter
// carries them in: `translations` on the package upsert, one entry per locale
// (`{ displayName, description, readme }`), the first two read from the built
// artifact's own translation rows for the package
// (`packages['com.example.starter']`, name and description) and keyed by the
// locale tag they are written under. The start
// wizard and the marketplace name the listing from it; with no entry for a
// reader's language they show the English base columns. English has no row,
// because those base columns are the English copy.
//
// ## Refusals, all before the first request (a dry run included)
//
//   - the artifact is missing, does not parse, or carries no objects;
//   - its manifest id is not `com.example.starter`, the one id the cloud counts;
//   - package.json carries no version;
//   - the artifact declares no locales, or a locale it declares has no listing
//     text (missing or blank), or listing/ holds a text for a locale it does
//     not declare: a half-translated listing is never sent;
//   - objectstack.manifest.json is missing, does not parse, declares no
//     `businessFunctions`, declares a key this publish does not send, or its
//     `businessFunctions` fails the spec's schema; or that schema cannot be
//     loaded (the spec is not built);
//   - not a dry run, and OS_CLOUD_URL or OS_CLOUD_API_KEY is empty: an unset
//     secret fails the run and names itself, never a silent green skip.
//
// Env: OS_CLOUD_URL, OS_CLOUD_API_KEY, OS_CLOUD_TIMEOUT_MS (per request,
// default 240000: the control plane is a singleton that can be cold).
// Exit: 0 published (or already there, approval not verified), 1 refused or failed, 2 usage.

import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../invoked-as.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_APP_DIR = path.resolve(HERE, '../../examples/app-starter');

/** The one manifest id the cloud's first-open install counts as the starter. */
export const STARTER_MANIFEST_ID = 'com.example.starter';
/** The start wizard's position for the Starter: first (start-scenarios, cloud#5479). */
export const STARTER_START_WIZARD_ORDER = 1;
/** The publisher this first-party publish names on its listing. */
export const STARTER_PUBLISHER = 'objectstack';
/** The platform's own logo; the marketplace refuses a listing with no icon. */
export const STARTER_ICON_URL = 'https://raw.githubusercontent.com/objectstack-ai/objectstack/main/apps/docs/public/logo.svg';
/** The file the starter's marketplace facets are read from, as `os package publish` reads them. */
export const FACETS_FILE = 'objectstack.manifest.json';
/** The folder of the listing texts, one `LOCALE.md` per locale the app declares. */
export const LISTING_DIR = 'listing';
/** The keys that file may carry: `businessFunctions` is sent, `$schema` is the editor's. */
const FACETS_FILE_KEYS = Object.freeze(['$schema', 'businessFunctions']);
const BUILD_HINT = 'pnpm turbo run build --filter=@objectstack/example-starter';

const MAX_ATTEMPTS = 4;
const DEFAULT_TIMEOUT_MS = 240_000;

export class RefusalError extends Error {}

/** 3 s, 6 s, 12 s, capped at 30 s: time for a cold control plane to come up. */
export function backoffMs(attempt) {
  return Math.min(3000 * 2 ** (attempt - 1), 30_000);
}

/**
 * The spec's `MarketplaceBusinessFunctionsSchema`, from the `@objectstack/spec`
 * the app at `appDir` resolves -- the schema the marketplace parses the facet
 * with, never a copy kept here.
 * @returns {{ schema: { safeParse: (v: unknown) => any }, specVersion: string }}
 */
function loadBusinessFunctionsSchema(appDir) {
  const requireFromApp = createRequire(path.join(appDir, 'package.json'));
  let marketplace;
  let specVersion;
  try {
    marketplace = requireFromApp('@objectstack/spec/marketplace');
    specVersion = String(requireFromApp('@objectstack/spec/package.json').version);
  } catch (err) {
    throw new RefusalError(
      `cannot load @objectstack/spec/marketplace from ${appDir}, whose MarketplaceBusinessFunctionsSchema checks \`businessFunctions\` `
        + `(${String(err?.message ?? err).split('\n')[0]}) -- build the starter first (${BUILD_HINT}), which builds the spec it depends on`,
    );
  }
  const schema = marketplace?.MarketplaceBusinessFunctionsSchema;
  if (typeof schema?.safeParse !== 'function') {
    throw new RefusalError(`@objectstack/spec ${specVersion} exports no MarketplaceBusinessFunctionsSchema from its marketplace entry, so \`businessFunctions\` cannot be checked`);
  }
  return { schema, specVersion };
}

/**
 * `businessFunctions` from the starter's objectstack.manifest.json, checked by
 * the spec's schema; the order the file gives is kept (the first is primary).
 * @returns {{ businessFunctions: string[], specVersion: string }}
 */
export function loadBusinessFunctions(appDir) {
  const file = path.join(appDir, FACETS_FILE);
  if (!fs.existsSync(file)) {
    throw new RefusalError(
      `missing ${file} -- the marketplace refuses a version whose package names no business functions; `
        + 'declare "businessFunctions" there: 1-3 distinct values, the primary one first',
    );
  }
  let facets;
  try {
    facets = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new RefusalError(`${file} does not parse as JSON: ${err.message}`);
  }
  if (facets === null || typeof facets !== 'object' || Array.isArray(facets)) {
    throw new RefusalError(`${file} is not a JSON object`);
  }
  const unsent = Object.keys(facets).filter((k) => !FACETS_FILE_KEYS.includes(k));
  if (unsent.length > 0) {
    throw new RefusalError(
      `${file} declares ${unsent.map((k) => JSON.stringify(k)).join(', ')}, which this publish does not send -- `
        + 'only "businessFunctions" is read from it; the rest of the listing comes from package.json, listing/ and the built artifact',
    );
  }
  if (facets.businessFunctions === undefined) {
    throw new RefusalError(
      `${file} declares no "businessFunctions" -- the marketplace refuses a version whose package names none: 1-3 distinct values, the primary one first`,
    );
  }
  const { schema, specVersion } = loadBusinessFunctionsSchema(appDir);
  const parsed = schema.safeParse(facets.businessFunctions);
  if (!parsed.success) {
    const why = (parsed.error?.issues ?? []).map((issue) => issue.message).join('; ') || 'rejected';
    throw new RefusalError(`${file} \`businessFunctions\` is not valid (@objectstack/spec ${specVersion}): ${why}`);
  }
  return { businessFunctions: parsed.data, specVersion };
}

/**
 * The listing texts: one per locale the artifact's `i18n` declares, no more and
 * no fewer. The default locale's text is the base `readme`; the others are
 * keyed by their tag, in the order the app declares them.
 * @returns {{ readme: string, readmeTranslations: Record<string, string> }}
 */
export function loadListingTexts(appDir, artifact) {
  const { defaultLocale, supportedLocales } = artifact.i18n ?? {};
  if (!Array.isArray(supportedLocales) || supportedLocales.length === 0 || !supportedLocales.includes(defaultLocale)) {
    throw new RefusalError(
      `the artifact's i18n names no supportedLocales that include its defaultLocale (${JSON.stringify(artifact.i18n)}) -- they decide which listing texts are sent`,
    );
  }
  const dir = path.join(appDir, LISTING_DIR);
  const found = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -'.md'.length)) : [];
  const read = (locale) => fs.readFileSync(path.join(dir, `${locale}.md`), 'utf8').trim();
  const absent = supportedLocales.filter((locale) => !found.includes(locale) || read(locale) === '');
  if (absent.length > 0) {
    throw new RefusalError(
      `no listing text for ${absent.join(', ')} -- the app declares ${absent.length === 1 ? 'that locale' : 'those locales'}, and a half-translated listing is not sent; `
        + `write ${absent.map((locale) => path.join(dir, `${locale}.md`)).join(', ')}`,
    );
  }
  const undeclared = found.filter((locale) => !supportedLocales.includes(locale)).sort();
  if (undeclared.length > 0) {
    throw new RefusalError(
      `${dir} holds a text for ${undeclared.join(', ')}, which the app's i18n.supportedLocales does not declare -- declare the locale or remove the file`,
    );
  }
  return {
    readme: read(defaultLocale),
    readmeTranslations: Object.fromEntries(supportedLocales.filter((locale) => locale !== defaultLocale).map((locale) => [locale, read(locale)])),
  };
}

/**
 * Read and check everything the publish sends, before any request.
 * @returns {{ artifact: any, version: string, readme: string, readmeTranslations: Record<string, string>, license: string | undefined, stampedFrom: string | undefined, businessFunctions: string[], specVersion: string }}
 */
export function loadStarter(appDir) {
  const pkgPath = path.join(appDir, 'package.json');
  const distPath = path.join(appDir, 'dist', 'objectstack.json');
  if (!fs.existsSync(pkgPath)) throw new RefusalError(`missing ${pkgPath}`);
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  if (typeof pkg.version !== 'string' || pkg.version.trim() === '') {
    throw new RefusalError(`${pkgPath} declares no version`);
  }
  if (!fs.existsSync(distPath)) {
    throw new RefusalError(`missing ${distPath} -- build the starter first (${BUILD_HINT})`);
  }
  let artifact;
  try {
    artifact = JSON.parse(fs.readFileSync(distPath, 'utf8'));
  } catch (err) {
    throw new RefusalError(`${distPath} does not parse as JSON: ${err.message}`);
  }
  const id = artifact?.manifest?.id;
  if (id !== STARTER_MANIFEST_ID) {
    throw new RefusalError(
      `the artifact's manifest id is ${JSON.stringify(id)}, not ${JSON.stringify(STARTER_MANIFEST_ID)} -- the cloud counts only that id as the starter`,
    );
  }
  if (!Array.isArray(artifact.objects) || artifact.objects.length === 0) {
    throw new RefusalError('the artifact carries no objects -- an empty build would install an empty starter in every new workspace');
  }
  const version = pkg.version.trim();
  const stampedFrom = artifact.manifest.version === version ? undefined : String(artifact.manifest.version);
  artifact.manifest.version = version;
  const { readme, readmeTranslations } = loadListingTexts(appDir, artifact);
  const { businessFunctions, specVersion } = loadBusinessFunctions(appDir);
  return { artifact, version, readme, readmeTranslations, license: typeof pkg.license === 'string' ? pkg.license : undefined, stampedFrom, businessFunctions, specVersion };
}

/**
 * The listing's `translations`: the artifact's own translation rows for this
 * package and the listing texts beside them, as the locale map the package
 * upsert takes. `undefined` when there is none of either.
 * @returns {Record<string, { displayName?: string, description?: string, readme?: string }> | undefined}
 */
export function listingTranslations(artifact, readmeTranslations) {
  /** @type {Record<string, { displayName?: string, description?: string, readme?: string }>} */
  const out = {};
  for (const bundle of Array.isArray(artifact.translations) ? artifact.translations : []) {
    for (const [locale, data] of Object.entries(bundle ?? {})) {
      const row = data?.packages?.[STARTER_MANIFEST_ID];
      const entry = {
        ...(row?.name ? { displayName: row.name } : {}),
        ...(row?.description ? { description: row.description } : {}),
      };
      if (Object.keys(entry).length > 0) out[locale] = { ...out[locale], ...entry };
    }
  }
  for (const [locale, readme] of Object.entries(readmeTranslations)) out[locale] = { ...out[locale], readme };
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The body of `POST /api/v1/cloud/packages`. ⛔ Never an `owner_org_id`: its absence is what makes the row first-party. */
export function packageBody({ artifact, readme, readmeTranslations, license, businessFunctions }) {
  /** @type {Record<string, any>} */
  const body = {
    manifest_id: STARTER_MANIFEST_ID,
    visibility: 'marketplace',
    is_starter: true,
    start_wizard_order: STARTER_START_WIZARD_ORDER,
    publisher: STARTER_PUBLISHER,
    display_name: artifact.manifest.name,
    description: artifact.manifest.description,
    icon_url: STARTER_ICON_URL,
    business_functions: [...businessFunctions],
    readme,
  };
  const translations = listingTranslations(artifact, readmeTranslations);
  if (translations) body.translations = translations;
  if (artifact.manifest.namespace) body.namespace = artifact.manifest.namespace;
  if (license) body.license = license;
  return body;
}

/** The body of `POST /api/v1/cloud/packages/:id/versions`. */
export function versionBody({ artifact, version }) {
  return { version, bundle: artifact, auto_approve: true };
}

/** One line per top-level artifact key: an array's item count, else its kind. */
function describeBundle(bundle) {
  return Object.entries(bundle)
    .map(([key, value]) => (Array.isArray(value) ? `${key} ${value.length}` : `${key} ${value && typeof value === 'object' ? `{${Object.keys(value).length} keys}` : typeof value}`))
    .join(' · ');
}

/** sha256 of the bundle exactly as it is sent (the JSON the version body carries). */
export function bundleDigest(artifact) {
  return createHash('sha256').update(JSON.stringify(artifact)).digest('hex');
}

/** The commit this run built from: GITHUB_SHA in CI, else the checkout's HEAD, else unknown. */
function builtFrom(appDir) {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  const r = spawnSync('git', ['-C', appDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : 'unknown (not a git checkout)';
}

/** The package body as printed: each listing text is long, so it is shown by length. */
function printablePackageBody(body) {
  const brief = (entry) => (entry.readme ? { ...entry, readme: `<${entry.readme.length} chars, starts ${JSON.stringify(entry.readme.split('\n')[0])}>` } : entry);
  return {
    ...brief(body),
    ...(body.translations ? { translations: Object.fromEntries(Object.entries(body.translations).map(([locale, entry]) => [locale, brief(entry)])) } : {}),
  };
}

/**
 * POST with a timeout and retries for a transient failure (timeout, network,
 * 5xx). A 4xx -- 409 included -- returns at once.
 */
async function postJson({ url, body, apiKey, timeoutMs, fetchImpl, sleep, log }) {
  let lastReason = 'unknown';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: ac.signal,
      });
      clearTimeout(timer);
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        json = { raw: text };
      }
      if (res.status >= 500 && attempt < MAX_ATTEMPTS) {
        log(`  retry ${attempt}/${MAX_ATTEMPTS - 1}: ${url} answered ${res.status}`);
        await sleep(backoffMs(attempt));
        continue;
      }
      return { ok: res.ok, status: res.status, json };
    } catch (err) {
      clearTimeout(timer);
      lastReason = err?.name === 'AbortError' ? `timeout after ${timeoutMs} ms` : String(err?.message ?? err);
      if (attempt < MAX_ATTEMPTS) {
        log(`  retry ${attempt}/${MAX_ATTEMPTS - 1}: ${url} failed (${lastReason})`);
        await sleep(backoffMs(attempt));
        continue;
      }
    }
  }
  return { ok: false, status: 0, json: { error: `request failed: ${lastReason}` } };
}

/**
 * The whole publish. Returns the exit code; prints everything it decides.
 * Injectable `fetchImpl` / `sleep` / `log` are for the self-test.
 */
export async function publish({
  appDir = DEFAULT_APP_DIR,
  cloudUrl = '',
  apiKey = '',
  dryRun = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = (m) => console.log(m),
  error = (m) => console.error(m),
  commit = undefined,
} = {}) {
  const base = cloudUrl.replace(/\/+$/, '');
  let starter;
  try {
    starter = loadStarter(appDir);
    if (!dryRun) {
      if (!base) throw new RefusalError('OS_CLOUD_URL is empty -- the workflow names the control plane it publishes to');
      if (!apiKey) {
        throw new RefusalError(
          'OS_CLOUD_API_KEY is empty -- the workflow\'s secret (OS_CLOUD_API_KEY_STAGING or OS_CLOUD_API_KEY_PRODUCTION) does not reach this repository; '
            + 'a platform-admin key must be added before this can publish',
        );
      }
    }
  } catch (err) {
    if (err instanceof RefusalError) {
      error(`✗ refusing to publish the starter: ${err.message}`);
      return 1;
    }
    throw err;
  }

  const { artifact, version, stampedFrom, businessFunctions, specVersion } = starter;
  const pkgBody = packageBody(starter);
  const verBody = versionBody({ artifact, version });

  log(`── ${STARTER_MANIFEST_ID} @ ${version} → ${base || '(no control plane: dry run)'}`);
  if (stampedFrom !== undefined) log(`  artifact manifest.version ${stampedFrom} set to ${version}, the package.json version this publishes`);
  log(`  business functions: ${businessFunctions.join(', ')} (primary ${businessFunctions[0]}; checked by @objectstack/spec ${specVersion})`);
  log(`  listing translations: ${Object.keys(pkgBody.translations ?? {}).join(', ') || 'none -- every language reads the base name, description and text'}`);
  log(`  bundle: ${describeBundle(artifact)}`);
  log(`  built from commit ${commit ?? builtFrom(appDir)}`);
  log(`  bundle sha256 ${bundleDigest(artifact)}`);

  if (dryRun) {
    log('  dry run: no HTTP request is made.');
    log(`  POST ${base || '<OS_CLOUD_URL>'}/api/v1/cloud/packages`);
    log(JSON.stringify(printablePackageBody(pkgBody), null, 2));
    log(`  POST ${base || '<OS_CLOUD_URL>'}/api/v1/cloud/packages/<id>/versions`);
    log(JSON.stringify({ ...verBody, bundle: `<artifact: ${describeBundle(artifact)}>` }, null, 2));
    return 0;
  }

  const common = { apiKey, timeoutMs, fetchImpl, sleep, log };
  const upsert = await postJson({ url: `${base}/api/v1/cloud/packages`, body: pkgBody, ...common });
  if (!upsert.ok) {
    error(`✗ package upsert failed (${upsert.status}): ${JSON.stringify(upsert.json).slice(0, 600)}`);
    return 1;
  }
  const pkg = upsert.json?.data ?? upsert.json;
  const pkgId = pkg?.id;
  if (!pkgId) {
    error(`✗ package upsert answered ${upsert.status} with no package id: ${JSON.stringify(upsert.json).slice(0, 600)}`);
    return 1;
  }
  log(`  ✓ ${pkg?.created ? 'created' : 'updated'} sys_package ${pkgId}`);

  const ver = await postJson({ url: `${base}/api/v1/cloud/packages/${encodeURIComponent(pkgId)}/versions`, body: verBody, ...common });
  if (ver.status === 409) {
    log(`  = version ${version} already exists -- nothing was sent for it`);
    log(
      `::warning::version ${version} already existed, so this run did not see its listing status and its approval was NOT verified. `
        + `Check GET ${base}/api/v1/cloud/packages for ${STARTER_MANIFEST_ID}: the cloud counts only an approved version as the starter.`,
    );
    return 0;
  }
  if (!ver.ok) {
    error(`✗ version publish failed (${ver.status}): ${JSON.stringify(ver.json).slice(0, 600)}`);
    const violations = Array.isArray(ver.json?.violations) ? ver.json.violations : [];
    for (const v of violations) error(`    marketplace policy violation: ${v}`);
    return 1;
  }
  const data = ver.json?.data ?? ver.json;
  if (!data?.listing_status) {
    log(`  ✓ created version ${version}`);
    log(
      `::warning::the version answer carried no listing_status, so approval was NOT verified. `
        + `Check GET ${base}/api/v1/cloud/packages for ${STARTER_MANIFEST_ID}: the cloud counts only an approved version as the starter.`,
    );
    return 0;
  }
  if (data.listing_status !== 'approved') {
    error(`✗ version ${version} landed as ${data.listing_status}, not approved -- the cloud counts only an approved version as the starter; the key is probably not a platform-admin key`);
    return 1;
  }
  log(`  ✓ published version ${version} (listing status: approved)`);
  return 0;
}

function parseArgs(argv) {
  const out = { dryRun: false, appDir: DEFAULT_APP_DIR };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--app-dir' && argv[i + 1]) out.appDir = path.resolve(argv[++i]);
    else return { usage: `unknown argument ${JSON.stringify(a)}` };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Self-test -- the table-driven shape of scripts/check-agent-model-declared.mjs:
// each row label is a battery with a floor of 1, registered before anything in
// the loop can `continue`, and the verdict sets a flag the dispatch reads.
// ---------------------------------------------------------------------------

const SELF_TEST_BATTERIES = Object.freeze({
  'the package body is first-party: is_starter, start_wizard_order 1, marketplace, no owner, a readme and an icon': 1,
  'the version body auto-approves and carries the package.json version': 1,
  'the artifact manifest version is set to the published version, and the run says so': 1,
  'a dry run prints both payloads and makes no request, with no key or URL': 1,
  'a full run upserts the package and then publishes the version, both with the bearer key': 1,
  'an existing version answers 409: a no-op that exits 0 and says approval was NOT verified': 1,
  'a 5xx is retried with backoff and then succeeds': 1,
  'a 4xx on the upsert fails the run and never posts a version': 1,
  'a 422 on the version prints the marketplace policy violations and fails': 1,
  'a version that lands unapproved fails the run': 1,
  'an empty OS_CLOUD_API_KEY outside a dry run is refused before any request, naming the secret': 1,
  'an artifact with no objects is refused before any request, a dry run included': 1,
  'an artifact with another manifest id is refused before any request': 1,
  'a missing artifact is refused and names the build command': 1,
  'the CLI exits 1 on a refusal, 2 on an unknown argument, 0 on a dry run': 1,
  'a version answer with no listing_status exits 0 and says approval was NOT verified': 1,
  'every run prints the commit it built from and the bundle sha256, a dry run included': 1,
  'a network error on every attempt gives up after the last retry and fails the run': 1,
  'an upsert answer with no package id fails the run and never posts a version': 1,
  'an empty OS_CLOUD_URL outside a dry run is refused before any request': 1,
  'the facet goes on the package upsert as business_functions, in the order the file gives': 1,
  'a missing objectstack.manifest.json is refused before any request, a dry run included': 1,
  'an objectstack.manifest.json with no businessFunctions is refused before any request': 1,
  'a key objectstack.manifest.json carries that this publish does not send is refused, naming it': 1,
  'a businessFunctions the spec schema rejects is refused with the schema\'s own message': 1,
  'a spec that cannot be loaded from the app is refused before any request and names the build command': 1,
  'the starter\'s own objectstack.manifest.json carries only the keys this publish sends': 1,
  'the listing translations go on the package upsert, one entry per locale the app declares beside English, each with its readme, zh-Hans included': 1,
  'an app that ships English alone sends its readme and no translations, and the run says so': 1,
  'a declared locale with no listing text, or a blank one, is refused before any request, naming the file': 1,
  'a listing text for a locale the app does not declare is refused before any request': 1,
  'an artifact that declares no locales is refused before any request': 1,
  'the starter\'s own listing folder holds one text per translation file, none of them blank': 1,
});
// Deleting a roster entry silences its floor as surely as zeroing it.
const SELF_TEST_BATTERY_FLOOR = 33;

let selfTestReachedVerdict = false;

const FIXTURE_FUNCTIONS = ['sales', 'customer_service', 'collaboration'];

/** The artifact's `translations` as the build writes them: English names no package, and a row can be another package's. */
const FIXTURE_TRANSLATIONS = [
  {
    en: { objects: { biz_o0: { label: 'Company' } } },
    'zh-Hans': {
      packages: {
        [STARTER_MANIFEST_ID]: { name: '入门示例', description: '公司与联系人。' },
        'com.example.other': { name: '其他应用', description: '不是这个包。' },
      },
    },
    fr: { packages: { 'com.example.other': { name: 'Autre application' } } },
    ja: { packages: { [STARTER_MANIFEST_ID]: { name: 'スターター' } } },
  },
];

/** The artifact's `i18n` as the build writes it. `fr` has no name row for the package, so its entry is the text alone. */
const FIXTURE_I18N = { defaultLocale: 'en', supportedLocales: ['en', 'zh-Hans', 'fr', 'ja'], fallbackLocale: 'en' };
/** The listing texts, by file name. */
const FIXTURE_LISTING = {
  en: 'Companies and the people at them.\n',
  'zh-Hans': '公司和公司里的人。\n',
  fr: 'Les entreprises et leurs contacts.\n',
  ja: '会社とその担当者。\n',
};

/**
 * A stand-in `@objectstack/spec` under the fixture's node_modules, so the
 * self-test resolves the schema the way a real run does (from the app dir)
 * without a built spec. Its schema accepts `FIXTURE_FUNCTIONS` values only and
 * answers a rejection the way zod does: `{ success: false, error: { issues } }`.
 */
const FAKE_SPEC_MARKETPLACE = `'use strict';
const KNOWN = ${JSON.stringify(FIXTURE_FUNCTIONS)};
exports.MarketplaceBusinessFunctionsSchema = {
  safeParse(v) {
    if (Array.isArray(v) && v.length > 0 && v.every((x) => KNOWN.includes(x))) return { success: true, data: [...v] };
    return { success: false, error: { issues: [{ message: 'fixture schema: not a known business function list' }] } };
  },
};
`;

function fixtureDir({
  objects = 1,
  id = STARTER_MANIFEST_ID,
  manifestVersion = '0.1.0',
  version = '0.1.1-next.1',
  dist = true,
  facets = { $schema: 'https://schemas.objectstack.dev/template-manifest.json', businessFunctions: FIXTURE_FUNCTIONS },
  spec = true,
  translations = FIXTURE_TRANSLATIONS,
  i18n = FIXTURE_I18N,
  listing = FIXTURE_LISTING,
} = {}) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'publish-starter-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: '@objectstack/example-starter', version, license: 'Apache-2.0' }));
  fs.writeFileSync(path.join(dir, 'README.md'), '# Starter\n\nDeveloper notes: `src/objects/`.\n');
  fs.mkdirSync(path.join(dir, LISTING_DIR));
  for (const [locale, text] of Object.entries(listing)) fs.writeFileSync(path.join(dir, LISTING_DIR, `${locale}.md`), text);
  if (facets !== null) fs.writeFileSync(path.join(dir, FACETS_FILE), JSON.stringify(facets));
  if (spec) {
    const specDir = path.join(dir, 'node_modules', '@objectstack', 'spec');
    fs.mkdirSync(specDir, { recursive: true });
    fs.writeFileSync(
      path.join(specDir, 'package.json'),
      JSON.stringify({ name: '@objectstack/spec', version: '0.0.0-fixture', exports: { './marketplace': './marketplace.js', './package.json': './package.json' } }),
    );
    fs.writeFileSync(path.join(specDir, 'marketplace.js'), FAKE_SPEC_MARKETPLACE);
  }
  if (dist) {
    fs.mkdirSync(path.join(dir, 'dist'));
    const artifact = {
      manifest: { id, namespace: 'biz', version: manifestVersion, type: 'app', name: 'Starter', description: 'Companies and contacts.' },
      objects: Array.from({ length: objects }, (_, i) => ({ name: `biz_o${i}` })),
      apps: [{ name: 'starter' }],
      translations,
      ...(i18n ? { i18n } : {}),
    };
    fs.writeFileSync(path.join(dir, 'dist', 'objectstack.json'), JSON.stringify(artifact));
  }
  return dir;
}

/** A fake control plane: answers from a queue, records every request. */
function fakeFetch(answers) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
    const next = answers.shift();
    if (!next) throw new Error(`unexpected request to ${url}`);
    return { ok: next.status >= 200 && next.status < 300, status: next.status, text: async () => JSON.stringify(next.json ?? {}) };
  };
  return { impl, calls };
}

const PKG_OK = { status: 200, json: { success: true, data: { id: 'pkg_1', created: true } } };
const VER_OK = { status: 201, json: { success: true, data: { id: 'ver_1', version: '0.1.1-next.1', listing_status: 'approved' } } };

async function run(opts) {
  const out = [];
  const err = [];
  const slept = [];
  const code = await publish({ cloudUrl: 'https://cloud.test', apiKey: 'k-test', commit: 'c0ffee', sleep: async (ms) => { slept.push(ms); }, log: (m) => out.push(m), error: (m) => err.push(m), ...opts });
  return { code, out: out.join('\n'), err: err.join('\n'), slept };
}

const SELF_TEST_CASES = [
  {
    label: 'the package body is first-party: is_starter, start_wizard_order 1, marketplace, no owner, a readme and an icon',
    check: async (dir) => {
      const body = packageBody(loadStarter(dir));
      const problems = [];
      if (body.is_starter !== true) problems.push('is_starter is not true');
      if (body.start_wizard_order !== 1) problems.push(`start_wizard_order is ${body.start_wizard_order}`);
      if (body.visibility !== 'marketplace') problems.push(`visibility is ${body.visibility}`);
      if ('owner_org_id' in body) problems.push('owner_org_id is present');
      if (body.manifest_id !== STARTER_MANIFEST_ID) problems.push(`manifest_id is ${body.manifest_id}`);
      if (body.readme !== 'Companies and the people at them.') problems.push(`readme is ${JSON.stringify(body.readme)}, not the English listing text`);
      if (body.icon_url !== STARTER_ICON_URL) problems.push('no icon');
      if (body.publisher !== STARTER_PUBLISHER) problems.push('no publisher');
      if (JSON.stringify(body.business_functions) !== JSON.stringify(FIXTURE_FUNCTIONS)) problems.push(`business_functions is ${JSON.stringify(body.business_functions)}`);
      return problems;
    },
  },
  {
    label: 'the version body auto-approves and carries the package.json version',
    check: async (dir) => {
      const s = loadStarter(dir);
      const body = versionBody(s);
      const problems = [];
      if (body.auto_approve !== true) problems.push('auto_approve is not true');
      if (body.version !== '0.1.1-next.1') problems.push(`version is ${body.version}`);
      if (body.bundle?.manifest?.id !== STARTER_MANIFEST_ID) problems.push('bundle is not the artifact');
      return problems;
    },
  },
  {
    label: 'the artifact manifest version is set to the published version, and the run says so',
    check: async (dir) => {
      const r = await run({ appDir: dir, dryRun: true });
      const problems = [];
      if (!r.out.includes('manifest.version 0.1.0 set to 0.1.1-next.1')) problems.push(`no stamp line:\n${r.out}`);
      if (loadStarter(dir).artifact.manifest.version !== '0.1.1-next.1') problems.push('the loaded artifact keeps the old version');
      const same = fixtureDir({ manifestVersion: '0.1.1-next.1' });
      try {
        const r2 = await run({ appDir: same, dryRun: true });
        if (r2.out.includes('set to')) problems.push('a matching version still printed a stamp line');
      } finally {
        fs.rmSync(same, { recursive: true, force: true });
      }
      return problems;
    },
  },
  {
    label: 'a dry run prints both payloads and makes no request, with no key or URL',
    check: async (dir) => {
      const f = fakeFetch([]);
      const r = await run({ appDir: dir, dryRun: true, cloudUrl: '', apiKey: '', fetchImpl: f.impl });
      const problems = [];
      if (r.code !== 0) problems.push(`exit ${r.code}: ${r.err}`);
      if (f.calls.length !== 0) problems.push(`${f.calls.length} request(s) made`);
      for (const want of ['"is_starter": true', '"start_wizard_order": 1', '"visibility": "marketplace"', '"business_functions": [', '"auto_approve": true', '/api/v1/cloud/packages/<id>/versions']) {
        if (!r.out.includes(want)) problems.push(`dry-run output lacks ${want}`);
      }
      if (r.out.includes('owner_org_id')) problems.push('dry-run output names owner_org_id');
      return problems;
    },
  },
  {
    label: 'a full run upserts the package and then publishes the version, both with the bearer key',
    check: async (dir) => {
      const f = fakeFetch([PKG_OK, VER_OK]);
      const r = await run({ appDir: dir, fetchImpl: f.impl, cloudUrl: 'https://cloud.test/' });
      const problems = [];
      if (r.code !== 0) problems.push(`exit ${r.code}: ${r.err}`);
      if (f.calls[0]?.url !== 'https://cloud.test/api/v1/cloud/packages') problems.push(`first request ${f.calls[0]?.url}`);
      if (f.calls[1]?.url !== 'https://cloud.test/api/v1/cloud/packages/pkg_1/versions') problems.push(`second request ${f.calls[1]?.url}`);
      if (!f.calls.every((c) => c.auth === 'Bearer k-test')) problems.push('a request lacks the bearer key');
      if (f.calls[0] && 'owner_org_id' in f.calls[0].body) problems.push('the upsert sent owner_org_id');
      if (f.calls[0]?.body?.start_wizard_order !== 1) problems.push(`the upsert sent start_wizard_order ${f.calls[0]?.body?.start_wizard_order}`);
      return problems;
    },
  },
  {
    label: 'an existing version answers 409: a no-op that exits 0 and says approval was NOT verified',
    check: async (dir) => {
      const f = fakeFetch([PKG_OK, { status: 409, json: { error: 'duplicate' } }]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      return [
        ...(r.code === 0 ? [] : [`exit ${r.code}`]),
        ...(r.out.includes('::warning::version 0.1.1-next.1 already existed') && r.out.includes('NOT verified') ? [] : [`no not-verified warning:\n${r.out}`]),
        ...(/published version/.test(r.out) ? ['a 409 run still claims the version is published'] : []),
      ];
    },
  },
  {
    label: 'a 5xx is retried with backoff and then succeeds',
    check: async (dir) => {
      const f = fakeFetch([{ status: 503 }, { status: 502 }, PKG_OK, VER_OK]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      const problems = [];
      if (r.code !== 0) problems.push(`exit ${r.code}: ${r.err}`);
      if (JSON.stringify(r.slept) !== JSON.stringify([3000, 6000])) problems.push(`backoff ${JSON.stringify(r.slept)}`);
      if (f.calls.length !== 4) problems.push(`${f.calls.length} requests`);
      return problems;
    },
  },
  {
    label: 'a 4xx on the upsert fails the run and never posts a version',
    check: async (dir) => {
      const f = fakeFetch([{ status: 403, json: { error: 'forbidden' } }]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      return [
        ...(r.code === 1 ? [] : [`exit ${r.code}`]),
        ...(f.calls.length === 1 ? [] : [`${f.calls.length} requests`]),
        ...(r.err.includes('upsert failed (403)') ? [] : [`no upsert failure line: ${r.err}`]),
      ];
    },
  },
  {
    label: 'a 422 on the version prints the marketplace policy violations and fails',
    check: async (dir) => {
      const f = fakeFetch([PKG_OK, { status: 422, json: { violations: ['icon is required'] } }]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      return [
        ...(r.code === 1 ? [] : [`exit ${r.code}`]),
        ...(r.err.includes('marketplace policy violation: icon is required') ? [] : [`violations not printed: ${r.err}`]),
      ];
    },
  },
  {
    label: 'a version that lands unapproved fails the run',
    check: async (dir) => {
      const f = fakeFetch([PKG_OK, { status: 201, json: { data: { id: 'ver_1', listing_status: 'draft' } } }]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      return [...(r.code === 1 ? [] : [`exit ${r.code}`]), ...(r.err.includes('not approved') ? [] : [`no unapproved line: ${r.err}`])];
    },
  },
  {
    label: 'an empty OS_CLOUD_API_KEY outside a dry run is refused before any request, naming the secret',
    check: async (dir) => {
      const f = fakeFetch([]);
      const r = await run({ appDir: dir, apiKey: '', fetchImpl: f.impl });
      return [
        ...(r.code === 1 ? [] : [`exit ${r.code}`]),
        ...(f.calls.length === 0 ? [] : ['a request was made']),
        ...(r.err.includes('OS_CLOUD_API_KEY_STAGING') ? [] : [`the refusal does not name the secret: ${r.err}`]),
      ];
    },
  },
  {
    label: 'an artifact with no objects is refused before any request, a dry run included',
    fixture: { objects: 0 },
    check: async (dir) => {
      const f = fakeFetch([]);
      const r = await run({ appDir: dir, dryRun: true, fetchImpl: f.impl });
      return [...(r.code === 1 ? [] : [`exit ${r.code}`]), ...(r.err.includes('no objects') ? [] : [`no refusal line: ${r.err}`])];
    },
  },
  {
    label: 'an artifact with another manifest id is refused before any request',
    fixture: { id: 'com.example.crm' },
    check: async (dir) => {
      const r = await run({ appDir: dir, dryRun: true });
      return [...(r.code === 1 ? [] : [`exit ${r.code}`]), ...(r.err.includes('com.example.crm') ? [] : [`no refusal line: ${r.err}`])];
    },
  },
  {
    label: 'a missing artifact is refused and names the build command',
    fixture: { dist: false },
    check: async (dir) => {
      const r = await run({ appDir: dir, dryRun: true });
      return [...(r.code === 1 ? [] : [`exit ${r.code}`]), ...(r.err.includes('--filter=@objectstack/example-starter') ? [] : [`no build hint: ${r.err}`])];
    },
  },
  {
    label: 'the CLI exits 1 on a refusal, 2 on an unknown argument, 0 on a dry run',
    check: async (dir) => {
      const self = fileURLToPath(import.meta.url);
      const env = { PATH: process.env.PATH ?? '', OS_CLOUD_URL: '', OS_CLOUD_API_KEY: '' };
      const problems = [];
      const dry = spawnSync(process.execPath, [self, '--dry-run', '--app-dir', dir], { encoding: 'utf8', env });
      if (dry.status !== 0) problems.push(`dry run exit ${dry.status}: ${dry.stderr}`);
      const refused = spawnSync(process.execPath, [self, '--app-dir', dir], { encoding: 'utf8', env });
      if (refused.status !== 1) problems.push(`no-key run exit ${refused.status}`);
      const usage = spawnSync(process.execPath, [self, '--dryrun'], { encoding: 'utf8', env });
      if (usage.status !== 2) problems.push(`unknown argument exit ${usage.status}`);
      return problems;
    },
  },
  {
    label: 'a version answer with no listing_status exits 0 and says approval was NOT verified',
    check: async (dir) => {
      const f = fakeFetch([PKG_OK, { status: 201, json: { data: { id: 'ver_1' } } }]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      return [
        ...(r.code === 0 ? [] : [`exit ${r.code}`]),
        ...(r.out.includes('carried no listing_status') && r.out.includes('NOT verified') ? [] : [`no not-verified warning:\n${r.out}`]),
        ...(/published version/.test(r.out) ? ['an unread status is still reported as published'] : []),
      ];
    },
  },
  {
    label: 'every run prints the commit it built from and the bundle sha256, a dry run included',
    check: async (dir) => {
      const want = bundleDigest(loadStarter(dir).artifact);
      const problems = [];
      const dry = await run({ appDir: dir, dryRun: true });
      const full = await run({ appDir: dir, fetchImpl: fakeFetch([PKG_OK, VER_OK]).impl });
      for (const [name, r] of [['dry run', dry], ['full run', full]]) {
        if (!r.out.includes('built from commit c0ffee')) problems.push(`${name}: no commit line`);
        if (!r.out.includes(`bundle sha256 ${want}`)) problems.push(`${name}: no bundle sha256 ${want}`);
      }
      if (!/^[0-9a-f]{64}$/.test(want)) problems.push(`digest is not a sha256: ${want}`);
      return problems;
    },
  },
  {
    label: 'a network error on every attempt gives up after the last retry and fails the run',
    check: async (dir) => {
      let calls = 0;
      const impl = async () => { calls += 1; throw new Error('ECONNRESET'); };
      const r = await run({ appDir: dir, fetchImpl: impl });
      return [
        ...(r.code === 1 ? [] : [`exit ${r.code}`]),
        ...(calls === 4 ? [] : [`${calls} attempts, expected 4`]),
        ...(JSON.stringify(r.slept) === JSON.stringify([3000, 6000, 12000]) ? [] : [`backoff ${JSON.stringify(r.slept)}`]),
        ...(r.err.includes('request failed: ECONNRESET') ? [] : [`no failure line: ${r.err}`]),
      ];
    },
  },
  {
    label: 'an upsert answer with no package id fails the run and never posts a version',
    check: async (dir) => {
      const f = fakeFetch([{ status: 200, json: { success: true, data: {} } }]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      return [
        ...(r.code === 1 ? [] : [`exit ${r.code}`]),
        ...(f.calls.length === 1 ? [] : [`${f.calls.length} requests`]),
        ...(r.err.includes('no package id') ? [] : [`no failure line: ${r.err}`]),
      ];
    },
  },
  {
    label: 'an empty OS_CLOUD_URL outside a dry run is refused before any request',
    check: async (dir) => {
      const f = fakeFetch([]);
      const r = await run({ appDir: dir, cloudUrl: '', fetchImpl: f.impl });
      return [
        ...(r.code === 1 ? [] : [`exit ${r.code}`]),
        ...(f.calls.length === 0 ? [] : ['a request was made']),
        ...(r.err.includes('OS_CLOUD_URL is empty') ? [] : [`no refusal line: ${r.err}`]),
      ];
    },
  },
  {
    label: 'the facet goes on the package upsert as business_functions, in the order the file gives',
    fixture: { facets: { businessFunctions: ['customer_service', 'sales', 'collaboration'] } },
    check: async (dir) => {
      const f = fakeFetch([PKG_OK, VER_OK]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      const problems = [];
      if (r.code !== 0) problems.push(`exit ${r.code}: ${r.err}`);
      const sent = f.calls[0]?.body?.business_functions;
      if (JSON.stringify(sent) !== JSON.stringify(['customer_service', 'sales', 'collaboration'])) problems.push(`the upsert sent business_functions ${JSON.stringify(sent)}`);
      if (f.calls[1] && 'business_functions' in f.calls[1].body) problems.push('the version body carries business_functions too');
      if (!r.out.includes('business functions: customer_service, sales, collaboration (primary customer_service; checked by @objectstack/spec 0.0.0-fixture)')) {
        problems.push(`no business-functions line:\n${r.out}`);
      }
      return problems;
    },
  },
  {
    label: 'a missing objectstack.manifest.json is refused before any request, a dry run included',
    fixture: { facets: null },
    check: async (dir) => {
      const f = fakeFetch([]);
      const dry = await run({ appDir: dir, dryRun: true, fetchImpl: f.impl });
      const full = await run({ appDir: dir, fetchImpl: f.impl });
      return [
        ...(dry.code === 1 && full.code === 1 ? [] : [`exit ${dry.code} (dry) / ${full.code} (full)`]),
        ...(f.calls.length === 0 ? [] : ['a request was made']),
        ...(dry.err.includes(`missing ${path.join(dir, FACETS_FILE)}`) && dry.err.includes('"businessFunctions"') ? [] : [`no refusal line: ${dry.err}`]),
      ];
    },
  },
  {
    label: 'an objectstack.manifest.json with no businessFunctions is refused before any request',
    fixture: { facets: { $schema: 'https://schemas.objectstack.dev/template-manifest.json' } },
    check: async (dir) => {
      const f = fakeFetch([]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      return [
        ...(r.code === 1 ? [] : [`exit ${r.code}`]),
        ...(f.calls.length === 0 ? [] : ['a request was made']),
        ...(r.err.includes('declares no "businessFunctions"') ? [] : [`no refusal line: ${r.err}`]),
      ];
    },
  },
  {
    label: 'a key objectstack.manifest.json carries that this publish does not send is refused, naming it',
    fixture: { facets: { businessFunctions: FIXTURE_FUNCTIONS, industries: ['retail'] } },
    check: async (dir) => {
      const f = fakeFetch([]);
      const r = await run({ appDir: dir, dryRun: true, fetchImpl: f.impl });
      return [
        ...(r.code === 1 ? [] : [`exit ${r.code}`]),
        ...(f.calls.length === 0 ? [] : ['a request was made']),
        ...(r.err.includes('declares "industries", which this publish does not send') ? [] : [`no refusal line: ${r.err}`]),
      ];
    },
  },
  {
    label: 'a businessFunctions the spec schema rejects is refused with the schema\'s own message',
    fixture: { facets: { businessFunctions: ['crm'] } },
    check: async (dir) => {
      const f = fakeFetch([]);
      const r = await run({ appDir: dir, dryRun: true, fetchImpl: f.impl });
      return [
        ...(r.code === 1 ? [] : [`exit ${r.code}`]),
        ...(f.calls.length === 0 ? [] : ['a request was made']),
        ...(r.err.includes('`businessFunctions` is not valid (@objectstack/spec 0.0.0-fixture): fixture schema: not a known business function list')
          ? [] : [`the schema's message is not relayed: ${r.err}`]),
      ];
    },
  },
  {
    label: 'a spec that cannot be loaded from the app is refused before any request and names the build command',
    fixture: { spec: false },
    check: async (dir) => {
      const f = fakeFetch([]);
      const r = await run({ appDir: dir, dryRun: true, fetchImpl: f.impl });
      return [
        ...(r.code === 1 ? [] : [`exit ${r.code}`]),
        ...(f.calls.length === 0 ? [] : ['a request was made']),
        ...(r.err.includes('cannot load @objectstack/spec/marketplace') && r.err.includes(BUILD_HINT) ? [] : [`no refusal line: ${r.err}`]),
      ];
    },
  },
  {
    // Structure only: the values are the spec schema's to judge, on the real
    // run and its dry run, where the starter's build has built the spec.
    label: 'the starter\'s own objectstack.manifest.json carries only the keys this publish sends',
    check: async () => {
      const facets = JSON.parse(fs.readFileSync(path.join(DEFAULT_APP_DIR, FACETS_FILE), 'utf8'));
      const problems = [];
      const extra = Object.keys(facets).filter((k) => !FACETS_FILE_KEYS.includes(k));
      if (extra.length > 0) problems.push(`it declares ${extra.join(', ')}`);
      const fns = facets.businessFunctions;
      if (!Array.isArray(fns) || fns.length === 0 || !fns.every((x) => typeof x === 'string')) problems.push(`businessFunctions is ${JSON.stringify(fns)}`);
      return problems;
    },
  },
  {
    label: 'the listing translations go on the package upsert, one entry per locale the app declares beside English, each with its readme, zh-Hans included',
    check: async (dir) => {
      const f = fakeFetch([PKG_OK, VER_OK]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      const problems = [];
      if (r.code !== 0) problems.push(`exit ${r.code}: ${r.err}`);
      const sent = f.calls[0]?.body?.translations;
      const want = {
        'zh-Hans': { displayName: '入门示例', description: '公司与联系人。', readme: '公司和公司里的人。' },
        ja: { displayName: 'スターター', readme: '会社とその担当者。' },
        fr: { readme: 'Les entreprises et leurs contacts.' },
      };
      if (JSON.stringify(sent) !== JSON.stringify(want)) problems.push(`the upsert sent translations ${JSON.stringify(sent)}`);
      if (f.calls[1] && 'translations' in f.calls[1].body) problems.push('the version body carries the listing translations too');
      if (!r.out.includes('listing translations: zh-Hans, ja, fr\n')) problems.push(`no listing-translations line:\n${r.out}`);
      return problems;
    },
  },
  {
    label: 'an app that ships English alone sends its readme and no translations, and the run says so',
    fixture: { translations: [{ en: { objects: {} } }], i18n: { defaultLocale: 'en', supportedLocales: ['en'] }, listing: { en: FIXTURE_LISTING.en } },
    check: async (dir) => {
      const f = fakeFetch([PKG_OK, VER_OK]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      return [
        ...(r.code === 0 ? [] : [`exit ${r.code}: ${r.err}`]),
        ...(f.calls[0] && !('translations' in f.calls[0].body) ? [] : ['the upsert carries translations']),
        ...(f.calls[0]?.body?.readme === 'Companies and the people at them.' ? [] : ['the upsert lacks the English readme']),
        ...(r.out.includes('listing translations: none') ? [] : [`no line says none were sent:\n${r.out}`]),
      ];
    },
  },
  {
    label: 'a declared locale with no listing text, or a blank one, is refused before any request, naming the file',
    fixture: { listing: { en: FIXTURE_LISTING.en, fr: ' \n', ja: FIXTURE_LISTING.ja } },
    check: async (dir) => {
      const f = fakeFetch([]);
      const dry = await run({ appDir: dir, dryRun: true, fetchImpl: f.impl });
      const full = await run({ appDir: dir, fetchImpl: f.impl });
      return [
        ...(dry.code === 1 && full.code === 1 ? [] : [`exit ${dry.code} (dry) / ${full.code} (full)`]),
        ...(f.calls.length === 0 ? [] : ['a request was made']),
        ...(full.err.includes('no listing text for zh-Hans, fr') && full.err.includes(path.join(dir, LISTING_DIR, 'zh-Hans.md')) ? [] : [`no refusal line: ${full.err}`]),
      ];
    },
  },
  {
    label: 'a listing text for a locale the app does not declare is refused before any request',
    fixture: { listing: { ...FIXTURE_LISTING, 'zh-CN': '公司。\n' } },
    check: async (dir) => {
      const f = fakeFetch([]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      return [
        ...(r.code === 1 ? [] : [`exit ${r.code}`]),
        ...(f.calls.length === 0 ? [] : ['a request was made']),
        ...(r.err.includes('holds a text for zh-CN') ? [] : [`no refusal line: ${r.err}`]),
      ];
    },
  },
  {
    label: 'an artifact that declares no locales is refused before any request',
    fixture: { i18n: null },
    check: async (dir) => {
      const f = fakeFetch([]);
      const r = await run({ appDir: dir, fetchImpl: f.impl });
      return [
        ...(r.code === 1 ? [] : [`exit ${r.code}`]),
        ...(f.calls.length === 0 ? [] : ['a request was made']),
        ...(r.err.includes('supportedLocales') ? [] : [`no refusal line: ${r.err}`]),
      ];
    },
  },
  {
    // The translation files stand in for the artifact's `i18n`, which needs a
    // build; the starter's own test holds those files equal to it.
    label: 'the starter\'s own listing folder holds one text per translation file, none of them blank',
    check: async () => {
      const suffix = '.translation.ts';
      const locales = fs.readdirSync(path.join(DEFAULT_APP_DIR, 'src', 'translations')).filter((f) => f.endsWith(suffix)).map((f) => f.slice(0, -suffix.length));
      const { readme, readmeTranslations } = loadListingTexts(DEFAULT_APP_DIR, { i18n: { defaultLocale: 'en', supportedLocales: locales } });
      const texts = [readme, ...Object.values(readmeTranslations)];
      return [
        ...(locales.length > 1 && texts.length === locales.length ? [] : [`${texts.length} text(s) for ${locales.length} locale(s)`]),
        ...(new Set(texts).size === texts.length ? [] : ['two locales carry the same text']),
      ];
    },
  },
];

async function selfTest() {
  const failures = [];
  const seen = new Map();
  for (const c of SELF_TEST_CASES) {
    // Registered FIRST, before anything that can `continue`, so the floor measures reach.
    seen.set(c.label, (seen.get(c.label) ?? 0) + 1);
    const dir = fixtureDir(c.fixture);
    try {
      const problems = await c.check(dir);
      if (problems.length > 0) failures.push(`${c.label}:\n      ${problems.join('\n      ')}`);
    } catch (err) {
      failures.push(`${c.label}: threw ${err?.stack ?? err}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) {
    failures.push(`SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}`);
  }
  const labels = SELF_TEST_CASES.map((c) => c.label);
  const duplicated = [...new Set(labels.filter((n, i) => labels.indexOf(n) !== i))];
  if (duplicated.length > 0) failures.push(`row label(s) used twice: ${duplicated.map((n) => JSON.stringify(n)).join(', ')}`);
  for (const [name, count] of seen) {
    if (!declared.includes(name)) failures.push(`case "${name}" (${count}) is not declared in SELF_TEST_BATTERIES`);
  }
  for (const name of declared) {
    const count = seen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) {
      failures.push(`self-test battery "${name}" registered ${count} case(s), below its floor of ${SELF_TEST_BATTERIES[name]} -- it DID NOT RUN`);
    }
  }

  if (failures.length > 0) {
    console.error(`✗ publish-starter-marketplace --self-test: ${failures.length} failure(s)`);
    for (const f of failures) console.error(`  • ${f}`);
    process.exit(1);
  }
  console.log(`✓ publish-starter-marketplace --self-test: ${SELF_TEST_CASES.length} cases pass against a fake control plane.`);
  selfTestReachedVerdict = true;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    await selfTest();
    if (!selfTestReachedVerdict) {
      console.error(
        '\n✗ publish-starter-marketplace self-test: selfTest() returned without reaching its verdict,\n'
          + 'so no success line was printed. Exiting 0 here would report a self-test\n'
          + 'that never finished as a self-test that passed.\n',
      );
      process.exit(1);
    }
  } else {
    const args = parseArgs(process.argv.slice(2));
    if (args.usage) {
      console.error(`✗ ${args.usage}\n  usage: node scripts/ci/publish-starter-marketplace.mjs [--dry-run] [--app-dir <dir>] | --self-test`);
      process.exit(2);
    }
    const code = await publish({
      appDir: args.appDir,
      dryRun: args.dryRun,
      cloudUrl: process.env.OS_CLOUD_URL ?? '',
      apiKey: process.env.OS_CLOUD_API_KEY ?? '',
      timeoutMs: Number(process.env.OS_CLOUD_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
    });
    process.exit(code);
  }
}
