#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// generate-fixture-db.mjs — writes the upgrade-source gate's 18.6.0 database,
// ONCE, with the PUBLISHED 18.6.0 toolchain from the npm registry, and records
// how in `fixture-db-18.6.0/provenance.json`. Nothing in this checkout's
// packages is used: the fixture project is copied to a scratch directory,
// installed from the registry at the pins its package.json names (18.6.0),
// built and booted with that install's own `os`, and used over HTTP the way a
// user and an administrator would. Never hand-edit the outputs: re-run this.
//
//   node packages/qa/upgrade-source/generate-fixture-db.mjs [--keep]
//
// Writes, under packages/qa/upgrade-source/fixture-db-18.6.0/:
//   database.sql     the SQLite database 18.6.0 wrote, as one deterministic SQL
//                    script (tables by name, rows by rowid, then indexes) — the
//                    text form the 18.0 upgrade harness fixture uses, so a
//                    change is a reviewable diff, not an opaque binary;
//   manifest.json    what was put in it, by stable key: the people and their
//                    passwords, every seeded record id, the stored view
//                    customization, and what 18.6.0 served for each read the
//                    gate asserts on 19 (the "18 outcome");
//   provenance.json  the exact command, the versions that ran, and the hashes.
//
// Needs network access to the npm registry, pnpm on PATH, and Node >= 22.13
// (`node:sqlite`). `--keep` leaves the scratch directory behind for a look.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = resolve(HERE, 'fixture-18.6.0');
const OUT = resolve(HERE, 'fixture-db-18.6.0');
const PUBLISHED = '18.6.0';

// Fixed, published, NOT secret: the database must be bootable by the gate on
// any runner, so whatever 18.6.0 seals with them must be openable again with
// the same values. They protect nothing. The key is 32 bytes as hex (what the
// crypto provider asks for), derived from a phrase so no key-shaped literal is
// committed; run.mjs derives it the same way.
export const FIXTURE_ENV = {
  OS_AUTH_SECRET: 'upgrade-source-gate-fixture-auth-secret-not-a-secret',
  OS_SECRET_KEY: createHash('sha256').update('upgrade-source-gate-fixture-secret-key-not-a-secret').digest('hex'),
};

export const PEOPLE = {
  owner: { email: 'owner@crm18.test', password: 'Crm18!Owner-pass', name: 'Owner' },
  member: { email: 'member@crm18.test', password: 'Crm18!Member-pass', name: 'Member', permissionSet: 'crm18_member' },
  auditor: { email: 'auditor@crm18.test', password: 'Crm18!Auditor-pass', name: 'Auditor', permissionSet: 'crm18_auditor' },
};

const ACCOUNTS = [
  { name: 'Acme', industry: 'technology', status: 'active', annual_revenue: 1200000, notes: 'Key account, renewal in Q1' },
  { name: 'Globex', industry: 'finance', status: 'inactive', annual_revenue: 500000, notes: 'Paused after the audit' },
  { name: 'Initech', industry: 'retail', status: 'inactive', annual_revenue: 75000, notes: 'Small, steady' },
];
// `account` / `referred_by` name an ACCOUNTS entry by its `name`; `by` is who creates it.
const CONTACTS = [
  { name: 'Ada Lovelace', account: 'Acme', email: 'ada@acme.test', salary: 150000, by: 'owner' },
  { name: 'Grace Hopper', account: 'Acme', referred_by: 'Globex', email: 'grace@acme.test', salary: 140000, by: 'owner' },
  { name: 'Linus Pauling', account: 'Globex', email: 'linus@globex.test', salary: 120000, by: 'owner' },
  { name: 'Margaret Hamilton', account: 'Initech', email: 'margaret@initech.test', salary: 90000, by: 'member' },
];
const STORED_VIEW = 'crm18_contact';
const DROPPED_COLUMN = 'email';

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${r.status}`);
}

function freePort() {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.unref();
    s.on('error', fail);
    s.listen(0, () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** One SQL literal for one stored value; a string keeps its bytes exactly. */
function literal(value) {
  if (value === null) return 'NULL';
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (typeof value === 'string') return `'${value.replace(/'/g, "''")}'`;
  return `X'${Buffer.from(value).toString('hex')}'`;
}
const ident = (name) => `"${name.replace(/"/g, '""')}"`;

/** The whole database as one deterministic SQL script (the upgrade harness's dump, in plain JS). */
function dumpSqliteToSql(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = db
      .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all();
    const indexes = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY tbl_name, name")
      .all();
    const out = ['PRAGMA foreign_keys=OFF;', 'BEGIN TRANSACTION;'];
    for (const { name, sql } of tables) {
      out.push(`${sql};`);
      const rows = db.prepare(`SELECT * FROM ${ident(name)} ORDER BY rowid`);
      rows.setReadBigInts(true);
      for (const row of rows.all()) {
        const cols = Object.keys(row);
        out.push(`INSERT INTO ${ident(name)} (${cols.map(ident).join(',')}) VALUES(${cols.map((c) => literal(row[c])).join(',')});`);
      }
    }
    for (const { sql } of indexes) out.push(`${sql};`);
    out.push('COMMIT;', '');
    return out.join('\n');
  } finally {
    db.close();
  }
}

async function main() {
  const keep = process.argv.includes('--keep');
  const work = mkdtempSync(join(tmpdir(), 'upgrade-source-gen-'));
  const app = join(work, 'app');
  const dbFile = join(work, 'fixture.db');
  cpSync(FIXTURE, app, { recursive: true });
  console.log(`scratch: ${work}`);

  // 1. Install from the registry at the fixture's own pins, and prove it is 18.6.0.
  run('pnpm', ['install', '--no-frozen-lockfile'], { cwd: app });
  const cliPkg = JSON.parse(readFileSync(join(app, 'node_modules/@objectstack/cli/package.json'), 'utf8'));
  const specPkg = JSON.parse(readFileSync(join(app, 'node_modules/@objectstack/spec/package.json'), 'utf8'));
  // Every @objectstack/* pin the fixture declares, installed at the published version, not just the two above.
  const fixturePkg = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'));
  const pins = [fixturePkg.dependencies, fixturePkg.devDependencies].flatMap((d) => Object.keys(d ?? {})).filter((n) => n.startsWith('@objectstack/'));
  const off = pins
    .map((n) => [n, JSON.parse(readFileSync(join(app, 'node_modules', n, 'package.json'), 'utf8')).version])
    .filter(([, v]) => v !== PUBLISHED);
  if (off.length > 0) {
    throw new Error(`installed ${off.map(([n, v]) => `${n}@${v}`).join(', ')}; every @objectstack/* pin must be the published ${PUBLISHED}`);
  }
  const os = join(app, 'node_modules/.bin/os');
  run(os, ['validate'], { cwd: app });
  run(os, ['build'], { cwd: app });

  // 2. Boot it on a new SQLite file.
  const port = await freePort();
  const base = `http://localhost:${port}/api/v1`;
  const env = { ...process.env, ...FIXTURE_ENV, OS_DATABASE_URL: `file:${dbFile}` };
  const server = spawn(os, ['start', '--artifact', './dist/objectstack.json', '--port', String(port)], {
    cwd: app,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  const exited = new Promise((ok) => server.on('exit', ok));
  try {
    let healthy = false;
    for (let i = 0; i < 60 && !healthy; i++) {
      if (server.exitCode !== null) break;
      healthy = await fetch(`${base}/health`).then((r) => r.ok, () => false);
      if (!healthy) await new Promise((r) => setTimeout(r, 2000));
    }
    if (!healthy) throw new Error(`18.6.0 never became healthy:\n${log}`);

    const manifest = await populate(base);

    // 3. Stop it cleanly, so every write is on disk before the dump.
    server.kill('SIGTERM');
    await exited;

    const sql = dumpSqliteToSql(dbFile);
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'database.sql'), sql);
    writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const pnpmVersion = spawnSync('pnpm', ['--version'], { encoding: 'utf8' }).stdout.trim();
    const provenance = {
      what: 'The SQLite database a 18.6.0 install of fixture-18.6.0/ wrote, populated over HTTP, dumped to SQL text.',
      packages: `published ${PUBLISHED} (npm registry): @objectstack/cli ${cliPkg.version}, @objectstack/spec ${specPkg.version}`,
      scaffold: `npx create-objectstack@${PUBLISHED} crm18 --skip-skills, then the metadata authored with that install's \`os generate\` and edited by hand; see ../README.md`,
      command: 'node packages/qa/upgrade-source/generate-fixture-db.mjs',
      boot: `os start --artifact ./dist/objectstack.json (the installed ${PUBLISHED} CLI), OS_DATABASE_URL=file:<scratch>/fixture.db, OS_AUTH_SECRET and OS_SECRET_KEY = FIXTURE_ENV in the generator (published, not secret)`,
      generated: new Date().toISOString().slice(0, 10),
      node: process.version,
      pnpm: pnpmVersion,
      sha256: {
        'database.sql': sha256(sql),
        'fixture.db (the binary 18.6.0 wrote, not committed)': sha256(readFileSync(dbFile)),
        'manifest.json': sha256(readFileSync(join(OUT, 'manifest.json'))),
      },
    };
    writeFileSync(join(OUT, 'provenance.json'), `${JSON.stringify(provenance, null, 2)}\n`);
    console.log(`wrote ${OUT}`);
  } finally {
    if (server.exitCode === null) server.kill('SIGKILL');
    if (!keep) rmSync(work, { recursive: true, force: true });
  }
}

async function call(base, token, method, path, body) {
  // The auth routes rate-limit sign-ins (429): wait the window out, as a
  // person retrying would, rather than fail the generation on a throttle.
  for (let attempt = 0; ; attempt++) {
    const r = await callOnce(base, token, method, path, body);
    if (r.status !== 429 || attempt >= 8) return r;
    await new Promise((ok) => setTimeout(ok, 5000));
  }
}

async function callOnce(base, token, method, path, body) {
  const res = await fetch(`${base}${path}`, {
    method,
    // Node's fetch is a browser-shaped client, so the auth routes ask it for an
    // Origin (curl is let through without one); the server's own origin is trusted.
    headers: { 'Content-Type': 'application/json', Origin: new URL(base).origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json };
}

async function expectOk(p, what) {
  const r = await p;
  if (r.status < 200 || r.status > 299) throw new Error(`${what} answered ${r.status}: ${JSON.stringify(r.json).slice(0, 600)}`);
  return r.json;
}

const rowsOf = (body) => (Array.isArray(body) ? body : (body?.records ?? body?.data?.records ?? body?.value ?? body?.data ?? []));

async function populate(base) {
  // People. The first sign-up is the install's administrator; after it
  // self-registration is closed (invite-only), so the administrator creates the
  // other two with a first password, and each signs in and sets their own, as
  // the platform requires before anything else.
  const tokens = {};
  const users = {};
  const owner = await expectOk(
    call(base, null, 'POST', '/auth/sign-up/email', { email: PEOPLE.owner.email, password: PEOPLE.owner.password, name: PEOPLE.owner.name }),
    'sign-up owner',
  );
  tokens.owner = owner.token;
  users.owner = owner.user.id;
  for (const key of ['member', 'auditor']) {
    const p = PEOPLE[key];
    const first = `${p.password}-first`;
    const made = await expectOk(
      call(base, tokens.owner, 'POST', '/auth/admin/create-user', { email: p.email, password: first, name: p.name, role: 'user' }),
      `create user ${key}`,
    );
    users[key] = made.data?.user?.id ?? made.user?.id;
    const signedIn = await expectOk(call(base, null, 'POST', '/auth/sign-in/email', { email: p.email, password: first }), `first sign-in ${key}`);
    await expectOk(
      call(base, signedIn.token, 'POST', '/auth/change-password', { currentPassword: first, newPassword: p.password }),
      `change password ${key}`,
    );
    const again = await expectOk(call(base, null, 'POST', '/auth/sign-in/email', { email: p.email, password: p.password }), `sign-in ${key}`);
    tokens[key] = again.token;
  }
  for (const key of ['member', 'auditor']) {
    await expectOk(
      call(base, tokens.owner, 'POST', '/data/sys_user_permission_set', { user_id: users[key], permission_set: PEOPLE[key].permissionSet }),
      `assign ${PEOPLE[key].permissionSet}`,
    );
  }

  // Records.
  const accountIds = {};
  const records = [];
  for (const a of ACCOUNTS) {
    const body = await expectOk(call(base, tokens.owner, 'POST', '/data/crm18_account', a), `create account ${a.name}`);
    accountIds[a.name] = body.id;
    records.push({ object: 'crm18_account', id: body.id, name: a.name, values: a });
  }
  for (const c of CONTACTS) {
    const { by, ...rest } = c;
    const values = { ...rest, account: accountIds[c.account], ...(c.referred_by ? { referred_by: accountIds[c.referred_by] } : {}) };
    const body = await expectOk(call(base, tokens[by], 'POST', '/data/crm18_contact', values), `create contact ${c.name}`);
    records.push({ object: 'crm18_contact', id: body.id, name: c.name, createdBy: by, values });
  }

  // The validation rule refuses on 18.
  const refused = await call(base, tokens.owner, 'POST', '/data/crm18_account', { name: 'Negative Co', annual_revenue: -1 });
  if (refused.status < 400) throw new Error(`the validation rule did not refuse a negative revenue on 18.6.0 (status ${refused.status})`);

  // The Studio-style save: GET the view, drop a column, PUT the body back.
  const got = await expectOk(call(base, tokens.owner, 'GET', `/meta/view/${STORED_VIEW}`), 'GET view');
  const item = { ...got.item };
  for (const k of Object.keys(item)) if (k.startsWith('_')) delete item[k];
  item.list = { ...item.list, columns: item.list.columns.filter((c) => c.field !== DROPPED_COLUMN) };
  if (!Array.isArray(item.list.bulkActions) || item.list.bulkActions.length === 0) {
    throw new Error('the view to customize carries no list.bulkActions: the stored row would not have the shape the gate needs');
  }
  await expectOk(call(base, tokens.owner, 'PUT', `/meta/view/${STORED_VIEW}`, item), 'PUT view');
  const stored = await expectOk(call(base, tokens.owner, 'GET', `/meta/view/${STORED_VIEW}`), 'GET view after save');
  const storedColumns = stored.item.list.columns.map((c) => c.field);
  if (storedColumns.includes(DROPPED_COLUMN)) throw new Error('the view save did not take: the dropped column is still served');

  // What 18.6.0 serves for the reads the gate asserts on 19.
  const auditorContacts = rowsOf(await expectOk(call(base, tokens.auditor, 'GET', '/data/crm18_contact'), 'auditor reads contacts'));
  const memberAccounts = rowsOf(await expectOk(call(base, tokens.member, 'GET', '/data/crm18_account'), 'member reads accounts'));
  const observedOn18 = {
    auditorContactRows: auditorContacts.length,
    auditorReadsSalary: auditorContacts.length > 0 && auditorContacts.every((r) => r.salary !== undefined && r.salary !== null),
    memberAccountRows: memberAccounts.length,
    memberReadsAccountNotes: memberAccounts.some((r) => r.notes !== undefined && r.notes !== null),
    negativeRevenueStatus: refused.status,
    storedView: { provenance: stored.item._provenance ?? null, valid: stored.item._diagnostics?.valid ?? null },
  };

  return {
    people: Object.fromEntries(Object.entries(PEOPLE).map(([k, p]) => [k, { ...p, id: users[k] }])),
    records,
    storedView: {
      name: STORED_VIEW,
      droppedColumn: DROPPED_COLUMN,
      columns: storedColumns,
      bulkActions: stored.item.list.bulkActions ?? null,
    },
    observedOn18,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(FIXTURE)) throw new Error(`no fixture at ${FIXTURE}`);
  main().catch((e) => {
    console.error(e?.stack ?? e);
    process.exit(1);
  });
}
