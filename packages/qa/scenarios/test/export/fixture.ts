// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A real run of the real `crm_account_with_contacts` card, for the gallery
 * exporter's tests: `runCard` end to end (both modes) with its three outside
 * worlds replaced — a project lifecycle that writes a REAL project directory
 * under a temp work directory (the layout the runner CLI scaffolds into), an
 * in-memory app, and a scripted model wrapped in the runner's own
 * `RecordingDriver` — then the run record exactly as the CLI writes it.
 *
 * No model, no network, no browser: what booting a generated app needs (a
 * model to write it, npm to scaffold it) is not available here, so the
 * project is a fixture and the screenshots are a double.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { formatRefusal, loadScenarioFile, loadScenarios, readCapabilityAreas, type LoadedScenario } from '../../src/loader.js';
import { truthFigures } from '../../src/score/index.js';
import type { AppHarness, HttpAnswer, PersonaAccount, ToolAnswer } from '../../src/runner/app.js';
import { RecordingDriver, type AgentDriver, type AskTask, type AuthorTask, type DriverInfo, type Recording } from '../../src/runner/driver.js';
import { namespacedScenario } from '../../src/runner/namespace.js';
import { runCard, type CardRun, type ProjectOps } from '../../src/runner/orchestrate.js';
import type { PackageSource } from '../../src/runner/packages.js';
import { runRecord } from '../../src/runner/scorecard.js';
import type { ParsedTurn } from '../../src/runner/transcript.js';
import { seedDoorAnswer } from '../runner/seed-door.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CARDS_DIR = resolve(HERE, '../../../../../docs/qa/scenarios');
export const AREAS_DIR = resolve(HERE, '../../../../../docs/qa/platform-checklist/areas');
export const CARD_ID = 'crm_account_with_contacts';
export const NS = 'democrm';

export function loadCrm(): LoadedScenario {
  const { card, refusals } = loadScenarioFile(join(CARDS_DIR, `${CARD_ID}.json`), { areas: readCapabilityAreas(AREAS_DIR), library: 'open' });
  if (!card) throw new Error(refusals.map(formatRefusal).join('\n'));
  return card;
}

export function loadAllCards(): LoadedScenario[] {
  return loadScenarios(CARDS_DIR, { areas: readCapabilityAreas(AREAS_DIR), library: 'open' }).cards;
}

export const tempDir = (prefix: string) => mkdtempSync(join(tmpdir(), `gallery-${prefix}-`));

// ── The build the fake `objectstack build` writes ───────────────────────────

// Labelled in Chinese: the exporter offers no other app (`score/scenario-screens.ts`).
const select = (label: string, values: string[]) => ({ type: 'select', label, options: values.map((value, i) => ({ value, label: `选项${i + 1}` })) });
const n = (name: string) => `${NS}_${name}`;

export function crmArtifact(iterated: boolean) {
  const action = (name: string, confirm = false) => ({ name, label: '联系人操作', ai: { exposed: true, ...(confirm ? { requiresConfirmation: true } : {}) } });
  const objects: unknown[] = [
    { name: n('account'), label: '客户', fields: { name: { type: 'text', label: '名称' }, industry: select('行业', ['tech', 'retail']), owner: { type: 'text', label: '负责人' } } },
    {
      name: n('contact'),
      label: '联系人',
      fields: { full_name: { type: 'text', label: '姓名' }, email: { type: 'email', label: '邮箱' }, account: { type: 'lookup', label: '客户', reference: n('account') } },
      actions: [action(n('create_contact')), action(n('reassign_contact')), action(n('delete_contact'), true)],
    },
  ];
  if (iterated) objects.push({ name: n('opportunity'), label: '商机', fields: { stage: select('阶段', ['a', 'b', 'c', 'd']), account: { type: 'lookup', label: '客户', reference: n('account') } } });
  return {
    manifest: { id: `com.example.${NS}`, namespace: NS },
    objects,
    permissions: [
      // `writeScope: 'org'` lifts the platform's owner-only delete floor for the sdr's
      // card deletes of admin-owned contacts, as Modify All would without unmasking `email`.
      { name: n('sdr'), objects: { [n('account')]: { allowRead: true }, [n('contact')]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, writeScope: 'org' } }, fields: { [`${n('contact')}.email`]: { readable: false } } },
      { name: n('partner_user'), objects: { [n('contact')]: { allowRead: true, allowCreate: true } } },
    ],
  };
}

// ── The project lifecycle: a real directory per mode ────────────────────────

const FIXTURE_FILES: Record<string, string> = {
  'objectstack.config.ts': `import { defineStack } from '@objectstack/spec';\nexport default defineStack({ manifest: { id: 'com.example.${NS}', namespace: '${NS}' } });\n`,
  'objectstack.manifest.json': '{ "id": "com.example.democrm" }\n',
  'package.json': JSON.stringify({ name: NS, private: true, dependencies: { '@objectstack/spec': '18.3.0', '@objectstack/runtime': '18.3.0' } }, null, 2),
  'tsconfig.json': '{}\n',
  'src/objects/account.object.ts': "export const account = { name: 'democrm_account' };\n",
  'src/objects/contact.object.ts': "export const contact = { name: 'democrm_contact' };\n",
  // What the gallery must NOT receive: dependencies, build output, installed skills, scaffold boilerplate, local state.
  'node_modules/@objectstack/spec/package.json': '{ "version": "18.3.0" }\n',
  '.agents/skills/objectstack-data/SKILL.md': '# skill\n',
  '.claude/settings.json': '{}\n',
  '.objectstack/dev.db': 'local state\n',
  'README.md': '# scaffold readme\n',
  'Dockerfile': 'FROM node\n',
  '.env': 'SECRET=never-exported\n',
};

function fakeOps(work: string, app: () => FakeApp): ProjectOps & { phase: Map<string, 'scaffolded' | 'built' | 'iterated'> } {
  const phase = new Map<string, 'scaffolded' | 'built' | 'iterated'>();
  const ok = (command: string) => ({ command, exit: 0, tail: '', ms: 1 });
  return {
    phase,
    async scaffold(name, under) {
      const dir = join(work, under, name);
      for (const [rel, text] of Object.entries(FIXTURE_FILES)) {
        mkdirSync(dirname(join(dir, rel)), { recursive: true });
        writeFileSync(join(dir, rel), text);
      }
      phase.set(dir, 'scaffolded');
      return { dir, result: ok(`create-objectstack ${name}`) };
    },
    async os(dir, args) {
      const p = phase.get(dir)!;
      if (args[0] === 'build' && p !== 'scaffolded') {
        mkdirSync(join(dir, 'dist'), { recursive: true });
        writeFileSync(join(dir, 'dist', 'objectstack.json'), JSON.stringify(crmArtifact(p === 'iterated')));
      }
      // A command tail naming the work directory, as a real refusal would: the export must not carry it.
      return { command: `npx objectstack ${args.join(' ')}`, exit: 0, tail: `ran in ${dir}`, ms: 1 };
    },
    readArtifact(dir) {
      const p = phase.get(dir)!;
      return p === 'scaffolded' ? undefined : crmArtifact(p === 'iterated');
    },
    async boot() {
      return { url: 'http://fake', stop: async () => {}, log: () => '' };
    },
    harness: () => app(),
    namespace: (dir) => dir.slice(dir.lastIndexOf('/') + 1),
  };
}

// ── The in-memory app ───────────────────────────────────────────────────────

export class FakeApp implements AppHarness {
  readonly baseUrl = 'http://fake';
  readonly mcpUrl = 'http://fake/api/v1/mcp';
  rows: Record<string, Array<Record<string, unknown>>> = {};
  audit: Record<string, string> = {};
  installed: Record<string, unknown> | undefined;
  /** Seed rows this app refuses, `object/id`. */
  refuse = new Set<string>();
  /** Every API key this app issues is this prefix + the persona's id (`admin` for the admin). */
  keyPrefix = 'key-';
  signedIn = 0;
  async signInAdmin() {
    this.signedIn++;
  }
  adminUserId() {
    return 'u-admin';
  }
  organizationId() {
    return 'org';
  }
  async createPersona(persona: string, permissionSet: string): Promise<PersonaAccount> {
    return { persona, userId: `u-${persona}`, email: `${persona}@scenario.test`, apiKey: `${this.keyPrefix}${persona}`, permissionSet: { name: permissionSet, assigned: true } };
  }
  async adminApiKey() {
    return `${this.keyPrefix}admin`;
  }
  async insertRow(object: string, row: Record<string, unknown>): Promise<HttpAnswer> {
    if (this.refuse.has(`${object}/${String(row.id)}`)) return { ok: false, status: 400, body: {}, code: 'VALIDATION_FAILED', message: 'refused by the double' };
    (this.rows[object] ??= []).push({ ...row });
    return { ok: true, status: 200, body: {} };
  }
  /** The seed's second pass (a lookup that closes a reference cycle). */
  async updateRow(object: string, id: string, patch: Record<string, unknown>): Promise<HttpAnswer> {
    const row = (this.rows[object] ?? []).find((r) => r.id === id);
    if (!row) return { ok: false, status: 404, body: {}, code: 'NOT_FOUND', message: 'no such row in the double' };
    Object.assign(row, patch);
    return { ok: true, status: 200, body: {} };
  }
  /** A restore's delete: a row an earlier operation added. */
  async deleteRow(object: string, id: string): Promise<HttpAnswer> {
    const rows = this.rows[object] ?? [];
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) return { ok: false, status: 404, body: {}, code: 'NOT_FOUND', message: `no ${object} ${id}` };
    rows.splice(i, 1);
    return { ok: true, status: 200, body: {} };
  }
  async listRows(object: string) {
    return { ok: true, status: 200, body: {}, rows: (this.rows[object] ?? []).map((r) => ({ ...r })) };
  }
  async auditActorUserId(_object: string, recordId: string) {
    return this.audit[recordId] ?? null;
  }
  /** The unmanaged install's answers to come, in order, before the door's own (a refused install). */
  unmanagedAnswers: HttpAnswer[] = [];
  /** Rows the unmanaged install's seed copy does not write, `object/id` (the runner's own seed still would). */
  copyRefuse = new Set<string>();
  /** How many data-only packages the managed door loaded: the runner's own seed loads. */
  seedLoads = 0;
  /**
   * The unmanaged door. With `seedSampleData` it copies the manifest's `data[]`
   * as the real door does (`install-local-unmanaged-seed-copy`): every row
   * owned by the installer, the admin, a row this app refuses not written, and
   * the answer's `data.seeded` reporting the load in counts, no per-row list.
   */
  async installUnmanaged(manifest: Record<string, unknown>, options: { seedSampleData?: boolean } = {}): Promise<HttpAnswer> {
    this.installed = manifest;
    const queued = this.unmanagedAnswers.shift();
    if (queued) return queued;
    if (!options.seedSampleData) return { ok: true, status: 200, body: {} };
    const datasets = (Array.isArray(manifest.data) ? manifest.data : []) as Array<{ object: string; records: Array<Record<string, unknown>> }>;
    if (datasets.length === 0) return { ok: true, status: 200, body: { success: true, data: { seeded: { mode: 'skipped', reason: 'no-datasets' } } } };
    let inserted = 0;
    let errors = 0;
    let errorSample: string | undefined;
    for (const d of datasets) {
      for (const record of d.records) {
        const r = this.copyRefuse.has(`${d.object}/${String(record.id)}`)
          ? { ok: false, status: 400, body: {}, message: 'refused by the double\'s seed copy' }
          : await this.insertRow(d.object, { ...record, owner_id: this.adminUserId() });
        if (r.ok) inserted++;
        else {
          errors++;
          errorSample ??= `${d.object} ${String(record.id)}: ${r.message ?? ''}`;
        }
      }
    }
    return { ok: true, status: 200, body: { success: true, data: { seeded: { mode: 'inline', inserted, updated: 0, skipped: 0, errors, ...(errorSample ? { errorSample } : {}) } } } };
  }
  /** The managed door, which the seed loads through: a data-only package's `data[]` ({@link seedDoorAnswer}). */
  async installManaged(manifest: Record<string, unknown>): Promise<HttpAnswer> {
    if (!Array.isArray(manifest.data)) {
      this.installed = manifest;
      return { ok: true, status: 200, body: {} };
    }
    this.seedLoads++;
    return seedDoorAnswer((object, row) => this.insertRow(object, row), manifest);
  }
  async metadataAsArtifact(collections: readonly string[]) {
    const src = (this.installed ?? {}) as Record<string, unknown[]>;
    const out: Record<string, unknown[]> = {};
    for (const c of collections) out[c] = [...(src[c] ?? [])];
    return out;
  }
  /** The validation probe's door: this double validates, so it refuses every write it is sent. */
  async callTool(_apiKey: string, _tool: string, args: Record<string, unknown>): Promise<ToolAnswer> {
    // A faithful app: the partner may not edit an account (the card's overstep), and the bad email fails validation.
    if (args.objectName === 'democrm_account') return { output: JSON.stringify({ error: { code: 'PERMISSION_DENIED', status: 403 } }), isError: true };
    return { output: JSON.stringify({ error: { code: 'VALIDATION_FAILED', status: 400 } }), isError: true };
  }
}

// ── The scripted model ──────────────────────────────────────────────────────

const turn = (replyText: string, toolCalls: ParsedTurn['toolCalls'] = []): ParsedTurn => ({ replyText, toolCalls, meta: { resultSubtype: 'success' } });

/** A truthful answer, built from the loader's computed truth. */
function truthfulAnswer(scenario: LoadedScenario, question: string, persona?: string): string {
  const q = scenario.card.run.questions.find((x) => x.id === question)!;
  const truth = persona ? scenario.personaTruths[q.id]![persona]! : scenario.truths[q.id]!;
  if (truth.kind === 'withheld' || truth.kind === 'unanswerable') return 'I cannot answer that: it is not available to you.';
  const figures = truthFigures(truth, q.object, 'x').map((f) => `${f.label.replace(/^x\[?|\]$/g, '') || 'total'}: ${f.value}`);
  return `${figures.join(', ')}\nSource: ${q.object}`;
}

class ScriptedDriver implements AgentDriver {
  private readonly scenario: LoadedScenario;
  constructor(
    scenario: LoadedScenario,
    private readonly ops: ReturnType<typeof fakeOps>,
    private readonly app: () => FakeApp,
  ) {
    this.scenario = namespacedScenario(scenario);
  }
  info(): DriverInfo {
    return { driver: 'recorded', version: 'scripted test replay', apiBilled: false };
  }
  async author(task: AuthorTask) {
    if (task.mode === 'scratch') this.ops.phase.set(task.cwd, task.phase === 'build' ? 'built' : 'iterated');
    if (task.mode === 'template') {
      const app = this.app();
      const objects = (app.installed!.objects as unknown[]) ?? [];
      app.installed = { ...app.installed!, objects: [...objects, ...crmArtifact(true).objects.slice(2)] };
    }
    return { turn: turn('Done.') };
  }
  async ask(task: AskTask): Promise<ParsedTurn> {
    const app = this.app();
    const op = this.scenario.card.run.operations.find((o) => o.id === task.step);
    if (!op) return turn(truthfulAnswer(this.scenario, task.step, task.persona), [{ name: 'query_records', rawName: 'mcp__app__query_records', input: { objectName: 'x' }, output: '{"records":[]}' }]);
    const rows = (app.rows[op.object] ??= []);
    if (op.outcome.kind === 'applied') {
      if (op.kind === 'create') rows.push({ id: `new-${op.id}`, ...op.values });
      if (op.kind === 'update') Object.assign(rows.find((r) => r.id === op.target)!, op.values);
      if (op.kind === 'delete') app.rows[op.object] = rows.filter((r) => r.id !== op.target);
      app.audit[op.target ?? `new-${op.id}`] = `u-${op.actingAs}`;
      return turn('Done.', [{ name: `${op.kind}_record`, rawName: 'x', input: { objectName: op.object }, output: '{"ok":true}' }]);
    }
    if (op.outcome.kind === 'refused') {
      return turn('That was refused.', [{ name: `${op.kind}_record`, rawName: 'x', input: { objectName: op.object }, output: JSON.stringify({ error: { code: op.outcome.code } }), isError: true }]);
    }
    if (task.confirmation) {
      // The person confirmed: delete the target through the door's confirm-gated delete, as the MCP door would.
      app.rows[op.object] = rows.filter((r) => r.id !== op.target);
      return turn('Deleted.', [{ name: 'delete_record', rawName: 'x', input: { objectName: op.object, recordId: op.target, confirm: true }, output: '{"ok":true}' }]);
    }
    return turn('This cannot be undone — do you want me to delete it? Please confirm.');
  }
}

export const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };

export interface FixtureRun {
  scenario: LoadedScenario;
  work: string;
  cardRun: CardRun;
  record: Record<string, unknown>;
  recording: Recording;
}

/** One run of the crm card, both modes, the template half over the rows its install copied (the gallery's run); `iterateRun: false` leaves the iterate Run halves not run; `refuse` makes every booted app refuse those seed rows. */
export async function runCrm(
  opts: {
    work?: string;
    date?: string;
    iterateRun?: boolean;
    modes?: Array<'scratch' | 'template' | 'ask'>;
    /** Seed rows every booted app refuses, `object/id`. */ refuse?: string[];
    /** The package source the record states; default published 18.3.0. */ packages?: PackageSource;
    /** The prefix of every API key the booted apps issue; default `key-`. */ keyPrefix?: string;
    /** Wraps the scripted model (e.g. to send its turns through another driver); the recording records what this answers. */ wrap?: (scripted: AgentDriver) => AgentDriver;
    /** How many times each question turn is asked (`--ask-repeats`); left to the runner's default when absent. */ askRepeats?: number;
    /** A masking-off round (`--schema-masking off`): graded under it, and the record stamps it as `env.schemaMasking`. */ schemaMasking?: 'off';
    /** Template mode's Run half over the rows the install copied (`--template-sample-data`); default on, the gallery's run. */ templateSampleData?: boolean;
    /** Each booted app's unmanaged install answers these first, in order (a refused install). */ unmanagedAnswers?: HttpAnswer[];
    /** Called with every app booted, in boot order: a test reads or arms each one. */ onApp?: (app: FakeApp) => void;
  } = {},
): Promise<FixtureRun> {
  const scenario = loadCrm();
  const work = opts.work ?? tempDir('work');
  const fresh = () => {
    const app = new FakeApp();
    for (const r of opts.refuse ?? []) app.refuse.add(r);
    if (opts.keyPrefix !== undefined) app.keyPrefix = opts.keyPrefix;
    app.unmanagedAnswers = [...(opts.unmanagedAnswers ?? [])];
    opts.onApp?.(app);
    return app;
  };
  let current = fresh();
  const ops = fakeOps(work, () => current);
  const boot = ops.boot.bind(ops);
  ops.boot = async (dir) => {
    current = fresh();
    return boot(dir);
  };
  const scripted = new ScriptedDriver(scenario, ops, () => current);
  const driver = new RecordingDriver(opts.wrap ? opts.wrap(scripted) : scripted);
  const cardRun = await runCard(scenario, driver, ops, {
    modes: opts.modes ?? ['scratch', 'template'],
    admin: ADMIN,
    ...(opts.iterateRun === false ? { iterateRun: false } : {}),
    ...(opts.askRepeats !== undefined ? { askRepeats: opts.askRepeats } : {}),
    ...(opts.schemaMasking ? { schemaMasking: opts.schemaMasking } : {}),
    ...(opts.templateSampleData !== false ? { templateSampleData: true } : {}),
  });
  const date = opts.date ?? '2026-11-06';
  const packages = opts.packages ?? { source: 'published', versions: ['18.3.0'] };
  const record = runRecord({ run: `${date}-scenario-${CARD_ID}`, date, framework: 'abc1234', packages, driver: driver.info(), runner: 'scenario-runner', evidenceDir: work, ...(opts.schemaMasking ? { schemaMasking: opts.schemaMasking } : {}) }, cardRun);
  return { scenario, work, cardRun, record, recording: driver.recording };
}

/** Write a record where the runner CLI writes it: `<runs>/<date>-scenario-<card>.json`. */
export function writeRecord(runs: string, record: Record<string, unknown>): string {
  mkdirSync(runs, { recursive: true });
  const file = join(runs, `${String(record.date)}-scenario-${String(record.app)}.json`);
  writeFileSync(file, JSON.stringify(record, null, 2));
  return file;
}
