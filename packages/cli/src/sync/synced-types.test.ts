// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2] The round trip that lets a type in, held for every row of
 * `SYNCED_TYPES`: pushed twice, the same body; pushed and pulled, the same
 * file; a change made in the interface arrives alone. A new row needs a case.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// `checkDocuments` imports it dynamically; loaded here, not inside a case's time limit.
import '@objectstack/spec/system';
import { SYNCABLE_PACKAGE_METADATA_TYPES } from '@objectstack/spec/kernel';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Doors } from './doors-46467.fixture.js';
import { checkPackageSource, readPackageSource, type FolderFiles } from './package-source.js';
import { computePull, type PullResult } from './pull.js';
import { adoptDrafts, planPush, sendPush } from './push.js';
import { SyncServer } from './server.js';
import { startingPoint } from './starting-point.js';
import type { SyncState } from './state.js';
import { ID, folderWith, reader } from './sync-46467.fixture.js';
import { SYNCED_TYPES, SYNCED_TYPES_IN_WORDS, type SyncedType } from './synced-types.js';

/** The fixture's folder with a file of each type it does not hold itself. */
const FOLDER = folderWith({
  'index.ts': (text) => text
    .replace("import * as views", "import * as hooks from './hooks/index.js';\nimport * as flows from './flows/index.js';\nimport * as forms from './forms/index.js';\nimport * as actions from './actions/index.js';\nimport * as views")
    .replace("import * as apps", "import * as datasets from './datasets/index.js';\nimport * as reports from './reports/index.js';\nimport * as dashboards from './dashboards/index.js';\nimport * as pages from './pages/index.js';\nimport * as apps")
    .replace('  views:', '  hooks: exportsOf(hooks),\n  flows: exportsOf(flows),\n  forms: exportsOf(forms),\n  actions: exportsOf(actions),\n  views:')
    .replace('  apps:', '  datasets: exportsOf(datasets),\n  reports: exportsOf(reports),\n  dashboards: exportsOf(dashboards),\n  pages: exportsOf(pages),\n  apps:')
    .replace("import * as translations", "import * as permissions from './permissions/index.js';\nimport * as positions from './positions/index.js';\nimport * as translations")
    .replace('  translations:', '  permissions: exportsOf(permissions),\n  positions: exportsOf(positions),\n  translations:'),
  'hooks/index.ts': "export { CheckDaysHook } from './check_days.hook.js';\n",
  'hooks/check_days.hook.ts': `import * as Data from '@objectstack/spec/data';

export const CheckDaysHook: Data.Hook = {
  name: 'check_days',
  object: 'leave_request',
  events: ['beforeInsert', 'beforeUpdate'],
  body: {
    language: 'js',
    // Half days are fine, nothing below that.
    source: \`
      const { days, name } = ctx.input;
      if (days !== undefined && days < 0.5) {
        throw new Error(\\\`At least half a day: \\\${name}\\\`);
      }
    \`,
    capabilities: [],
  },
};
`,
  'flows/index.ts': "export { TellTeamFlow } from './tell_team.flow.js';\n",
  'flows/tell_team.flow.ts': `import * as Automation from '@objectstack/spec/automation';

export const TellTeamFlow: Automation.Flow = {
  name: 'tell_team',
  label: 'Tell the team',
  type: 'record_change',
  status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On approval', config: { objectName: 'leave_request', triggerType: 'record-after-update' } },
    // The status people filter on.
    { id: 'mark', type: 'update_record', label: 'Mark', config: { objectName: 'leave_request', filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { status: 'told' } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'mark' },
    { id: 'e2', source: 'mark', target: 'end' }, // nothing after it
  ],
};
`,
  'forms/index.ts': "export { LeaveRequestAskForm } from './leave_request.ask.form.js';\n",
  'forms/leave_request.ask.form.ts': `import * as UI from '@objectstack/spec/ui';

export const LeaveRequestAskForm: UI.Form = {
  name: 'leave_request.ask',
  object: 'leave_request',
  label: 'Ask for leave',
  sections: [
    {
      label: 'Your request',
      fields: [
        { field: 'name', required: true },
        { field: 'days' }, // half days too
      ],
    },
  ],
  sharing: { enabled: false, allowAnonymous: true, publicLink: '/forms/ask-for-leave' },
};
`,
  'pages/index.ts': "export { RequestPage } from './request.page.js';\nexport { TeamBoardPage } from './team_board.page.js';\n",
  // No \`type\`: a server stores it with the one that is meant.
  'pages/request.page.ts': `import * as UI from '@objectstack/spec/ui';

export const RequestPage: UI.Page = {
  name: 'request',
  label: 'Request',
  object: 'leave_request',
  regions: [
    { name: 'main', components: [{ type: 'record:details' }] }, // the fields, nothing else
  ],
};
`,
  'pages/team_board.page.ts': `import * as UI from '@objectstack/spec/ui';

export const TeamBoardPage: UI.Page = {
  name: 'team_board',
  label: 'Team board',
  type: 'home',
  kind: 'react',
  // Who is away today.
  source: \`
    function Page() {
      const [n, setN] = React.useState(0);
      return <button onClick={() => setN(n + 1)}>{\\\`Seen \\\${n} times\\\`}</button>;
    }
  \`,
};
`,
  'permissions/index.ts': "export { StaffPermissionSet } from './staff.permission.js';\n",
  'permissions/staff.permission.ts': `import * as Security from '@objectstack/spec/security';

export const StaffPermissionSet: Security.PermissionSet = {
  name: 'staff',
  label: 'Staff',
  objects: {
    // Own requests only.
    leave_request: { allowRead: true, allowCreate: true, allowEdit: true, readScope: 'own' },
    leave_type: { allowRead: true },
  },
};
`,
  'positions/index.ts': "export { EmployeePosition } from './employee.position.js';\n",
  'positions/employee.position.ts': `import * as Identity from '@objectstack/spec/identity';

export const EmployeePosition: Identity.Position = {
  name: 'employee',
  label: 'Employee',
  permissionSets: ['staff'], // more to come
};
`,
  'actions/index.ts': "export { ApproveLeaveAction } from './approve_leave.action.js';\n",
  'actions/approve_leave.action.ts': `import * as UI from '@objectstack/spec/ui';

export const ApproveLeaveAction: UI.Action = {
  name: 'approve_leave',
  label: 'Approve',
  objectName: 'leave_request',
  locations: ['record_page'], // beside Edit
  type: 'script',
  body: {
    language: 'js',
    source: \`
      await ctx.api.object('leave_request').update({ id: ctx.recordId, status: 'approved' });
      return { ok: true };
    \`,
    capabilities: ['api.write'],
  },
};
`,
  'datasets/index.ts': "export { LeaveNumbersDataset } from './leave_numbers.dataset.js';\n",
  'datasets/leave_numbers.dataset.ts': `import * as UI from '@objectstack/spec/ui';

export const LeaveNumbersDataset: UI.Dataset = {
  name: 'leave_numbers',
  label: 'Leave numbers',
  object: 'leave_request',
  include: ['leave_type'],
  dimensions: [
    { name: 'status', label: 'Status', field: 'status' }, // set by the manager
    { name: 'type', label: 'Type', field: 'leave_type.name' },
  ],
  measures: [
    { name: 'requests', label: 'Requests', aggregate: 'count' },
    // Half days count as 0.5.
    { name: 'days', label: 'Days', aggregate: 'sum', field: 'days' },
  ],
};
`,
  'reports/index.ts': "export { LeaveByTypeReport } from './leave_by_type.report.js';\n",
  'reports/leave_by_type.report.ts': `import * as UI from '@objectstack/spec/ui';

export const LeaveByTypeReport: UI.Report = {
  name: 'leave_by_type',
  label: 'Leave by type',
  type: 'summary',
  dataset: 'leave_numbers',
  rows: ['type'],
  values: ['requests', 'days'], // the total comes last
};
`,
  'dashboards/index.ts': "export { LeaveOverviewDashboard } from './leave_overview.dashboard.js';\n",
  'dashboards/leave_overview.dashboard.ts': `import * as UI from '@objectstack/spec/ui';

export const LeaveOverviewDashboard: UI.Dashboard = {
  name: 'leave_overview',
  label: 'Leave overview',
  widgets: [
    // The number the team asks for first.
    { id: 'total_days', title: 'Days off', type: 'metric', dataset: 'leave_numbers', values: ['days'], layout: { x: 0, y: 0, w: 4, h: 2 } },
    { id: 'by_status', title: 'By status', type: 'bar', dataset: 'leave_numbers', dimensions: ['status'], values: ['requests'], layout: { x: 0, y: 2, w: 12, h: 4 } },
  ],
};
`,
});

interface Case {
  file: string;
  /** The stored item an interface saves, and what it changes. */
  item: string;
  change: (body: any) => void;
  /** The text that goes, and what comes in its place. */
  line: [string, string];
  /** The files that name it, which go when it goes. */
  needs?: string[];
}

const CASES: Record<SyncedType, Case> = {
  object: {
    file: 'objects/leave_request.object.ts', item: 'object/leave_request',
    change: (b) => { b.fields.days.label = 'Length'; },
    line: ["days: Field.number({ label: 'Days', scale: 1 }),", "days: Field.number({ label: 'Length', scale: 1 }),"],
    needs: ['hooks/check_days.hook.ts', 'forms/leave_request.ask.form.ts', 'actions/approve_leave.action.ts', 'flows/tell_team.flow.ts', 'pages/request.page.ts', 'permissions/staff.permission.ts', 'views/leave_request.view.ts', 'apps/leave_app.app.ts', 'datasets/leave_numbers.dataset.ts', 'reports/leave_by_type.report.ts', 'dashboards/leave_overview.dashboard.ts'],
  },
  hook: {
    file: 'hooks/check_days.hook.ts', item: 'hook/check_days',
    change: (b) => { b.body.source = b.body.source.replace('days < 0.5', 'days < 1'); },
    line: ['days < 0.5', 'days < 1'],
  },
  form: {
    file: 'forms/leave_request.ask.form.ts', item: 'form/leave_request.ask',
    change: (b) => { b.sections[0].fields[1].label = 'How many days'; },
    line: ["{ field: 'days' }, // half", "{ field: 'days', label: 'How many days' }, // half"],
  },
  action: {
    file: 'actions/approve_leave.action.ts', item: 'action/approve_leave',
    change: (b) => { b.body.source = b.body.source.replace('ok: true', 'approved: true'); },
    line: ['ok: true', 'approved: true'],
  },
  flow: {
    file: 'flows/tell_team.flow.ts', item: 'flow/tell_team',
    change: (b) => { b.nodes[1].config.fields.status = 'known'; },
    line: ["fields: { status: 'told' }", "fields: { status: 'known' }"],
  },
  view: {
    file: 'views/leave_request.view.ts', item: 'view/leave_request.all',
    change: (b) => { b.config.columns[0].width = 300; },
    line: ["{ field: 'name', width: 240 },", "{ field: 'name', width: 300 },"],
  },
  dataset: {
    file: 'datasets/leave_numbers.dataset.ts', item: 'dataset/leave_numbers',
    change: (b) => { b.dimensions[0].label = 'State'; },
    line: ["{ name: 'status', label: 'Status', field: 'status' }, // set", "{ name: 'status', label: 'State', field: 'status' }, // set"],
    needs: ['reports/leave_by_type.report.ts', 'dashboards/leave_overview.dashboard.ts'],
  },
  report: {
    file: 'reports/leave_by_type.report.ts', item: 'report/leave_by_type',
    change: (b) => { b.values = ['days']; },
    line: ["values: ['requests', 'days'], // the", "values: ['days'], // the"],
  },
  dashboard: {
    file: 'dashboards/leave_overview.dashboard.ts', item: 'dashboard/leave_overview',
    change: (b) => { b.widgets[0].layout.w = 8; },
    line: ['w: 4, h: 2', 'w: 8, h: 2'],
  },
  page: {
    file: 'pages/team_board.page.ts', item: 'page/team_board',
    change: (b) => { b.source = b.source.replace('n + 1', 'n + 2'); },
    line: ['setN(n + 1)', 'setN(n + 2)'],
  },
  app: {
    file: 'apps/leave_app.app.ts', item: 'app/leave_app',
    change: (b) => { b.label = 'Time off'; },
    line: ["label: 'Leave',", "label: 'Time off',"],
  },
  permission: {
    file: 'permissions/staff.permission.ts', item: 'permission/staff',
    change: (b) => { b.objects.leave_request.readScope = 'org'; },
    line: ["readScope: 'own'", "readScope: 'org'"],
  },
  position: {
    file: 'positions/employee.position.ts', item: 'position/employee',
    change: (b) => { b.label = 'Colleague'; },
    line: ["label: 'Employee'", "label: 'Colleague'"],
  },
  translation: {
    file: 'translations/zh-Hans.translation.ts', item: 'translation/leave_zh_hans',
    change: (b) => { b.apps.leave_app.label = '休假'; },
    line: ["apps: { leave_app: { label: '请假' } }, // 菜单里的名字", "apps: { leave_app: { label: '休假' } }, // 菜单里的名字"],
  },
};

const scratch = mkdtempSync(join(tmpdir(), 'os-types-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
/** {@link FOLDER} in a git repository. */
const committed = join(scratch, 'repository');
beforeAll(() => {
  for (const [file, text] of FOLDER) {
    mkdirSync(dirname(join(committed, file)), { recursive: true });
    writeFileSync(join(committed, file), text);
  }
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'first']]) execFileSync('git', args, { cwd: committed });
});

let doors: Doors;
let server: SyncServer;
let state: SyncState | null;
beforeEach(() => {
  doors = new Doors();
  server = new SyncServer('http://localhost:1', 'key', doors.fetch as typeof fetch);
  state = null;
});

async function push(folder: FolderFiles): Promise<readonly string[]> {
  const source = readPackageSource(reader, ID, folder);
  expect(await checkPackageSource(source)).toEqual([]);
  const held = await server.package(ID);
  const served = held && await server.read(ID, held.manifest);
  const plan = planPush({ id: ID, source, state, served, replace: false });
  const { adopted } = await adoptDrafts(ID, server, plan, served?.drafts ?? []);
  await sendPush(plan, { id: ID, server, reader, source, folder, state, served, adopted, stale: [], allowDataLoss: new Set(), record: (next) => { state = next; }, note: () => undefined });
  return plan.lines;
}

async function pull(folder: FolderFiles | null): Promise<PullResult> {
  const held = await server.package(ID);
  const result = await computePull({ reader, id: ID, folder, state, served: await server.read(ID, held!.manifest), replace: false, scratch: join(scratch, 'work') });
  expect(result.unpulled).toEqual([]);
  state = result.state;
  return result;
}

/** The folder without a file and its line in the barrel. */
function removed(files: FolderFiles, file: string): FolderFiles {
  const [folder, name] = file.split('/') as [string, string];
  const rest = files.get(`${folder}/index.ts`)!.split('\n').filter((l) => !l.includes(`./${name.replace(/\.ts$/, '')}.js`)).join('\n');
  const out = new Map(files).set(`${folder}/index.ts`, rest || 'export {};\n');
  out.delete(file);
  return out;
}

const bodies = (): Record<string, unknown> => Object.fromEntries([...doors.items].map(([key, { body }]) => [key, structuredClone(body)]));

describe.each(SYNCED_TYPES.map(({ type, folder, ending }) => ({ type, folder, ending })))('$type', ({ type, folder, ending }) => {
  const { file, item, change, line, needs = [] } = CASES[type];

  it('is the same body when it is pushed twice, and the same file when it is pulled back', async () => {
    expect(file.startsWith(`${folder}/`) && file.endsWith(ending)).toBe(true);
    await push(FOLDER);
    const first = bodies();
    expect(first).toHaveProperty([item]);
    expect(await push(FOLDER)).toEqual([]);
    expect((await pull(FOLDER)).files).toEqual(FOLDER);
    // The server holds it as it came, so another folder may write it again.
    state = null;
    expect(await push(FOLDER)).toEqual([]);
    expect(bodies()).toEqual(first);
  });

  it('brings a change of the interface alone, and has nothing to send after it', async () => {
    await push(FOLDER);
    const body = structuredClone(doors.items.get(item)!.body);
    change(body);
    doors.save(item, body);
    const { files, changes } = await pull(FOLDER);
    expect(changes).toHaveLength(1);
    expect(FOLDER.get(file)).toContain(line[0]);
    expect(files).toEqual(new Map(FOLDER).set(file, FOLDER.get(file)!.replace(line[0], line[1])));
    expect(await push(files)).toEqual([]);
  });

  it('is written into a file of its own when no folder holds it yet, which pushes back unchanged', async () => {
    await push(FOLDER);
    const first = bodies();
    state = null;
    const { files } = await pull(null);
    expect([...files.keys()].filter((name) => name.startsWith(`${folder}/`))).toEqual(expect.arrayContaining([file, `${folder}/index.ts`]));
    expect(await push(files)).toEqual([]);
    state = null;
    expect(await push(files)).toEqual([]);
    expect(bodies()).toEqual(first);
  });

  it('is told apart on a machine with no record, whichever side changed it', async () => {
    await push(FOLDER);
    const edited = new Map(FOLDER).set(file, FOLDER.get(file)!.replace(line[0], line[1]));
    const start = async (folder: FolderFiles): Promise<SyncState | null> => {
      const held = await server.package(ID);
      const served = await server.read(ID, held!.manifest);
      const { state } = await startingPoint({ reader, id: ID, packageDir: committed, folder, source: readPackageSource(reader, ID, folder), made: null, server, scratch: join(scratch, 'work') }, served, null, false);
      return state;
    };
    // The files changed, and git has the version that the server has.
    state = await start(edited);
    expect((await pull(edited)).changes).toEqual([]);
    state = await start(edited);
    expect(await push(edited)).toEqual(expect.arrayContaining([expect.stringContaining(`change ${item.replace('/', " '")}'`)]));
    // The server changed, and has the version of the files in its history.
    expect(await start(edited)).toBeNull();
    doors.save(item, bodies()[item]);
    await push(FOLDER);
    const body = structuredClone(doors.items.get(item)!.body);
    change(body);
    doors.save(item, body);
    state = await start(FOLDER);
    expect((await pull(FOLDER)).files).toEqual(edited);
  });

  it('goes from either side when the other side deleted it', async () => {
    const without = [file, ...needs].reduce(removed, FOLDER);
    await push(without);
    const rest = bodies();
    [doors.manifest, state] = [null, null];
    doors.items.clear();

    await push(FOLDER);
    const gone = [...doors.items.keys()].filter((key) => !(key in rest));
    expect(gone).toContain(item);
    for (const key of gone) doors.records.set(key.slice(key.indexOf('/') + 1), 0);
    expect(await push(without)).toEqual(expect.arrayContaining(gone.map((key) => expect.stringContaining(`delete ${key.replace('/', " '")}'`))));
    expect(bodies()).toEqual(rest);

    await push(FOLDER);
    for (const key of gone) doors.items.delete(key);
    expect((await pull(FOLDER)).files).toEqual(without);
  });
});

it('are the types a server names on a syncable package, from which Studio warns about any other', () => {
  expect(SYNCED_TYPES.map(({ type }) => type)).toEqual([...SYNCABLE_PACKAGE_METADATA_TYPES]);
});

it('names every type in one sentence', () => {
  expect(SYNCED_TYPES_IN_WORDS).toBe('objects with their fields, hooks, flows, forms, actions, list views, datasets, reports, dashboards, pages, apps, permission sets, positions and translations');
});

it('says in the plan which scripts are new or changed, and what each may do', async () => {
  const withAction = (source: string): FolderFiles => new Map(FOLDER).set('objects/leave_type.object.ts', FOLDER.get('objects/leave_type.object.ts')!.replace('  fields: {', `  actions: [
    { name: 'recount', label: 'Recount', type: 'script', body: { language: 'js', source: '${source}', capabilities: ['api.read', 'log'] } },
  ],
  fields: {`));
  expect(await push(withAction('return 1;'))).toEqual(expect.arrayContaining([
    "add object 'leave_request'",
    "add object 'leave_type' (the script of action 'recount' is new, may use api.read, log, runs as the system)",
    "add hook 'check_days' (its script is new, may use no capability)",
    "add action 'approve_leave' (its script is new, may use api.write, runs as the system)",
  ]));
  const hook = FOLDER.get('hooks/check_days.hook.ts')!;
  const next = withAction('return 2;')
    .set('hooks/check_days.hook.ts', hook.replace("  object: 'leave_request',", "  object: 'leave_request',\n  runAs: 'system',"))
    .set('actions/approve_leave.action.ts', FOLDER.get('actions/approve_leave.action.ts')!.replace("'Approve'", "'Approve it'"));
  expect(await push(next)).toEqual([
    "change object 'leave_type' (the script of action 'recount' changes, may use api.read, log, runs as the system)",
    "change hook 'check_days' (its script changes, may use no capability, runs as the system)",
    "change action 'approve_leave'",
  ]);
});

it('says in the plan which page runs code in the browser, and which flow runs as the system', async () => {
  const [page, flow] = ['pages/team_board.page.ts', 'flows/tell_team.flow.ts'];
  const swap = (file: string, from: string, to: string, files: FolderFiles = FOLDER): FolderFiles => {
    expect(files.get(file)).toContain(from);
    return new Map(files).set(file, files.get(file)!.replace(from, to));
  };
  expect(await push(FOLDER)).toEqual(expect.arrayContaining([
    "add page 'request'",
    "add page 'team_board' (its code is new, runs in the browser of everyone who opens the page)",
    "add flow 'tell_team'",
  ]));
  expect(await push(swap(page, 'n + 1', 'n + 2'))).toEqual(["change page 'team_board' (its code changes, runs in the browser of everyone who opens the page)"]);
  expect(await push(swap(page, "'Team board'", "'Board'", swap(page, 'n + 1', 'n + 2')))).toEqual(["change page 'team_board'"]);
  await push(FOLDER);
  const system = swap(flow, "  status: 'active',", "  status: 'active',\n  runAs: 'system',");
  expect(await push(system)).toEqual(["change flow 'tell_team' (it runs as the system)"]);
  expect(await push(swap(flow, "status: 'told'", "status: 'known'", system))).toEqual(["change flow 'tell_team' (it runs as the system)"]);
});

it('says in the plan when a form takes submissions from people who are not signed in, and when it stops', async () => {
  const file = 'forms/leave_request.ask.form.ts';
  const withForm = (...changes: Array<[string, string]>): FolderFiles => new Map(FOLDER).set(file, changes.reduce((text, [from, to]) => {
    expect(text).toContain(from);
    return text.replace(from, to);
  }, FOLDER.get(file)!));
  const on: [string, string] = ['enabled: false', 'enabled: true'];
  expect(await push(FOLDER)).toContain("add form 'leave_request.ask'");
  expect(await push(withForm(on))).toEqual(["change form 'leave_request.ask' (anyone who has the address /forms/ask-for-leave can submit it, without signing in)"]);
  expect(await push(withForm(on, ['Ask for leave', 'Ask']))).toEqual(["change form 'leave_request.ask'"]);
  expect(await push(withForm(on, ['forms/ask-for-leave', 'forms/leave']))).toEqual([
    "change form 'leave_request.ask' (anyone who has the address /forms/leave can submit it, without signing in; /forms/ask-for-leave takes no more submissions)",
  ]);
  expect(await push(FOLDER)).toEqual(["change form 'leave_request.ask' (/forms/leave takes no more submissions)"]);

  // Deleted while it is open.
  await push(withForm(on));
  const without = new Map(FOLDER).set('index.ts', FOLDER.get('index.ts')!.replace(/^.*\bforms\b.*\n/gm, ''));
  for (const name of [file, 'forms/index.ts']) without.delete(name);
  expect(await push(without)).toEqual(["delete form 'leave_request.ask' (/forms/ask-for-leave takes no more submissions)"]);
});

it('holds a form to its name, its object and its file', async () => {
  const file = 'forms/leave_request.ask.form.ts';
  const said = async (from: string, to: string): Promise<string[]> => {
    expect(FOLDER.get(file)).toContain(from);
    return (await checkPackageSource(readPackageSource(reader, ID, new Map(FOLDER).set(file, FOLDER.get(file)!.replace(from, to))))).map((f) => `${f.file}:${f.line} ${f.message}`);
  };
  expect(await said("name: 'leave_request.ask'", "name: 'ask'")).toEqual([`${file}:3 It must name its form: \`name: 'leave_request.ask'\`.`]);
  expect(await said("name: 'leave_request.ask'", "name: 'leave_request.new'")).toEqual([`${file}:4 Its name is 'leave_request.new', so the file must be named \`leave_request.new\` too.`]);
  expect(await said("object: 'leave_request'", "object: 'sys_user'")).toEqual([`${file}:5 It names the object 'sys_user', which is not in this package.`]);
  expect(await said("object: 'leave_request'", "object: 'leave_type'")).toEqual([expect.stringMatching(/^forms\/leave_request\.ask\.form\.ts:4 .*names the object 'leave_request', but the form is bound to 'leave_type'/)]);
});

it('says in the plan what a permission set and a position give and take', async () => {
  const [set, position] = ['permissions/staff.permission.ts', 'positions/employee.position.ts'];
  const swap = (file: string, from: string, to: string, files: FolderFiles = FOLDER): FolderFiles => {
    expect(files.get(file)).toContain(from);
    return new Map(files).set(file, files.get(file)!.replace(from, to));
  };
  const about = (lines: readonly string[], start: string): string[] => {
    const at = lines.findIndex((line) => line.startsWith(start));
    const end = lines.findIndex((line, i) => i > at && !line.startsWith('  '));
    return lines.slice(at, end < 0 ? undefined : end);
  };
  const first = await push(FOLDER);
  expect(about(first, "add permission 'staff'")).toEqual([
    "add permission 'staff'",
    "  on 'leave_request': gives create, read, edit; `readScope` is \"own\"",
    "  on 'leave_type': gives read",
  ]);
  expect(about(first, "add position 'employee'")).toEqual(["add position 'employee'", "  gives whoever holds it 'staff'"]);

  const wider = swap(set, "allowEdit: true, readScope: 'own' },\n    leave_type: { allowRead: true },", "allowDeleteOwn: true, readScope: 'org' },\n    sys_user: { viewAllRecords: true },", swap(set, "label: 'Staff',", "label: 'All staff',\n  isDefault: true,\n  systemPermissions: ['export_data'],"));
  expect(await push(wider)).toEqual([
    "change permission 'staff'",
    "  on 'leave_request': gives delete own; takes edit; `readScope` is \"org\", was \"own\"",
    "  on 'leave_type': takes read",
    "  on 'sys_user': gives view all records",
    "  capabilities given: 'export_data'",
    '  proposed for every member (`isDefault`): an administrator accepts it in Setup',
  ]);
  expect(await push(FOLDER)).toEqual(expect.arrayContaining(['  no longer proposed for every member (`isDefault`)', "  capabilities taken: 'export_data'"]));

  expect(await push(swap(position, "permissionSets: ['staff'],", "permissionSets: ['member_default'], delegatable: true, renamedFrom: ['worker'],"))).toEqual([
    "change position 'employee'",
    "  gives whoever holds it 'member_default'",
    "  takes 'staff' from whoever holds it",
    "  the server moves everyone who holds 'worker' to it (`renamedFrom`)",
    '  `delegatable`: false, now true',
  ]);
  await push(FOLDER);
  expect(await push(swap(set, "'Staff'", "'Our staff'"))).toEqual(["change permission 'staff'"]);
  expect(await push(removed(FOLDER, position))).toEqual(["change permission 'staff'", "delete position 'employee' (refused by the server while anybody holds it)"]);
});

it('says in the plan the whole of what a set gives beyond its objects, however long it is', async () => {
  const set = 'permissions/staff.permission.ts';
  const withParts = (parts: string): FolderFiles => {
    expect(FOLDER.get(set)).toContain("  label: 'Staff',\n");
    return new Map(FOLDER).set(set, FOLDER.get(set)!.replace("  label: 'Staff',\n", `  label: 'Staff',\n${parts}`));
  };
  const many = ['export_data', 'import_data', 'view_reports', 'manage_reports', 'view_dashboards', 'send_email'];
  const policy = (name: string, using: string): string => `    { name: '${name}', object: 'leave_request', operation: 'select', using: '${using}' },\n`;
  const parts = (capabilities: string[], policies: string[], more = ''): FolderFiles =>
    withParts(`  systemPermissions: ${JSON.stringify(capabilities)},\n  rowLevelSecurity: [\n${policies.join('')}  ],\n${more}`);
  const [own, open] = [policy('own_rows', 'owner_id == current_user.id'), policy('open_rows', 'days > 1')];
  const said = (using: string): string => `{"object":"leave_request","operation":"select","using":"${using}","enabled":true}`;

  await push(FOLDER);
  expect(await push(parts(many, [own, open]))).toEqual([
    "change permission 'staff'",
    `  capabilities given: ${many.map((name) => `'${name}'`).join(', ')}`,
    `  \`rowLevelSecurity.own_rows\`: added, ${said('owner_id == current_user.id')}`,
    `  \`rowLevelSecurity.open_rows\`: added, ${said('days > 1')}`,
  ]);
  // One more at the end of a long list, one policy fewer, and another that lets more rows through.
  const scope = (sets: string): string => `  adminScope: { businessUnit: 'north_america_and_the_islands', manageAssignments: true, assignablePermissionSets: [${sets}] },\n`;
  expect(await push(parts([...many, 'manage_users'], [policy('open_rows', 'days > 0')], `${scope("'staff'")}  fields: { 'leave_request.days': { readable: false } },\n`))).toEqual([
    "change permission 'staff'",
    "  capabilities given: 'manage_users'",
    '  `rowLevelSecurity.open_rows.using`: "days > 1", now "days > 0"',
    `  \`rowLevelSecurity.own_rows\`: removed, was ${said('owner_id == current_user.id')}`,
    '  `fields.leave_request.days`: added, {"readable":false,"editable":false}',
    '  `adminScope`: added, {"businessUnit":"north_america_and_the_islands","includeSubtree":true,"manageAssignments":true,"assignablePermissionSets":["staff"]}',
  ]);
});

it('refuses a set that names every object at once or one of another package, and leaves such a one on the server', async () => {
  const set = 'permissions/staff.permission.ts';
  for (const object of ["'*'", 'crm_account']) {
    const files = new Map(FOLDER).set(set, FOLDER.get(set)!.replace('leave_type: {', `${object}: {`));
    expect((await checkPackageSource(readPackageSource(reader, ID, files))).map(({ file, message }) => `${file} ${message}`))
      .toEqual([expect.stringMatching(new RegExp(`^${set} .*grants on object '${object.replaceAll("'", '').replace('*', '\\*')}' which is not defined`))]);
  }
  await push(FOLDER);
  const body = structuredClone(doors.items.get('permission/staff')!.body);
  doors.save('permission/staff', { ...body, objects: { ...body.objects, crm_account: { allowRead: true } } });
  const held = await server.package(ID);
  const { files, unpulled } = await computePull({ reader, id: ID, folder: FOLDER, state, served: await server.read(ID, held!.manifest), replace: false, scratch: join(scratch, 'work') });
  expect(unpulled).toEqual([{ what: "permission set 'staff'", reason: expect.stringContaining("'crm_account'") }]);
  expect(files.get(set)).toBe(FOLDER.get(set));
});

it('refuses a step that calls the server\'s own code, inside a loop too, at its line', async () => {
  const file = 'flows/tell_team.flow.ts';
  const step = (id: string): string => `{ id: '${id}', type: 'script', label: 'Call', config: { function: 'sendIt' } }`;
  const mark = /\{ id: 'mark'.*\n/;
  const at = async (nodes: string): Promise<string[]> => {
    expect(FOLDER.get(file)).toMatch(mark);
    const files = new Map(FOLDER).set(file, FOLDER.get(file)!.replace(mark, `${nodes}\n`));
    return (await checkPackageSource(readPackageSource(reader, ID, files))).map(({ file: where, line, message }) => `${where}:${line} ${message}`);
  };
  expect(await at(`${step('mark')},`)).toEqual([
    "flows/tell_team.flow.ts:11 The step 'mark' calls a function of the server's own code, which cannot be synced. Write the script in the step, in `body`, or name a function of the package's `logic/` in `handler`.",
  ]);
  expect(await at(`{ id: 'mark', type: 'loop', label: 'Each', config: { collection: 'rows', body: {
      nodes: [
        ${step('inner')},
      ],
      edges: [],
    } } },`)).toEqual([expect.stringMatching(/^flows\/tell_team\.flow\.ts:13 The step 'inner' calls a function/)]);
  expect(await at(`{ id: 'mark', type: 'parallel', label: 'Both', config: { branches: [
      { name: 'a', nodes: [{ id: 'x', type: 'end', label: 'X' }], edges: [] },
      { name: 'b', nodes: [${step('second')}], edges: [] },
    ] } },`)).toEqual([expect.stringMatching(/^flows\/tell_team\.flow\.ts:13 The step 'second' calls a function/)]);
  expect(await at(`{ id: 'mark', type: 'try_catch', label: 'Try', config: {
      try: { nodes: [{ id: 'x', type: 'end', label: 'X' }], edges: [] },
      catch: { nodes: [${step('third')}], edges: [] },
    } },`)).toEqual([expect.stringMatching(/^flows\/tell_team\.flow\.ts:13 The step 'third' calls a function/)]);
});

it('leaves a flow with such a step on the server, names it, and pushes nothing over it', async () => {
  await push(FOLDER);
  const flow = structuredClone(doors.items.get('flow/tell_team')!.body);
  flow.nodes[1] = { id: 'mark', type: 'script', label: 'Call', config: { function: 'sendIt' } };
  doors.save('flow/tell_team', flow);
  doors.save('page/request', { ...doors.items.get('page/request')!.body, label: 'One request' });
  const held = await server.package(ID);
  const { files, changes, unpulled, ...result } = await computePull({ reader, id: ID, folder: FOLDER, state, served: await server.read(ID, held!.manifest), replace: false, scratch: join(scratch, 'work') });
  expect(unpulled).toEqual([{ what: "flow 'tell_team'", reason: expect.stringContaining("The step 'mark' calls a function of the server's own code") }]);
  expect(changes).toHaveLength(1);
  expect(files.get('flows/tell_team.flow.ts')).toBe(FOLDER.get('flows/tell_team.flow.ts'));
  state = result.state;
  await expect(push(files)).rejects.toMatchObject({ reasons: ["flow 'tell_team'"] });
});

it('says in the plan where a hook that runs as the system runs from now on', async () => {
  const file = 'hooks/check_days.hook.ts';
  const hook = (change: (text: string) => string): FolderFiles => new Map(FOLDER).set(file, change(FOLDER.get(file)!));
  const asSystem = (text: string): string => text.replace("  object: 'leave_request',", "  object: 'leave_request',\n  runAs: 'system',");
  const events = /events: \[.*\]/;
  expect(FOLDER.get(file)).toMatch(events);

  await push(hook(asSystem));
  expect(await push(hook((text) => asSystem(text).replace("object: 'leave_request'", "object: ['leave_type', 'leave_request']").replace(events, "events: ['afterDelete']")))).toEqual([
    "change hook 'check_days' (its script runs as the system, now on leave_request, leave_type (afterDelete) instead of leave_request (beforeInsert, beforeUpdate))",
  ]);
  expect(await push(hook((text) => asSystem(text).replace('days < 0.5', 'days < 1')))).toEqual([
    "change hook 'check_days' (its script changes, may use no capability, runs as the system, now on leave_request (beforeInsert, beforeUpdate) instead of leave_request, leave_type (afterDelete))",
  ]);
  expect(await push(hook((text) => asSystem(text).replace('days < 0.5', 'days < 1').replace("  runAs: 'system',", "  runAs: 'system',\n  label: 'Check',")))).toEqual(["change hook 'check_days'"]);
  // Control: without `runAs: 'system'` the plan names the hook alone.
  await push(FOLDER);
  expect(await push(hook((text) => text.replace(events, "events: ['beforeInsert']")))).toEqual(["change hook 'check_days'"]);
});

it('says in the plan that a formula is new or changed', async () => {
  const file = 'hooks/is_long.hook.ts';
  const withFormula = (source: string, more = ''): FolderFiles => new Map(FOLDER).set(file, `import * as Data from '@objectstack/spec/data';

export const IsLongHook: Data.Hook = {
  name: 'is_long',
  object: 'leave_request',
  events: ['afterInsert'],
  body: { language: 'expression', source: '${source}' },${more}
};
`).set('hooks/index.ts', `${FOLDER.get('hooks/index.ts')!}export { IsLongHook } from './is_long.hook.js';\n`);
  await push(FOLDER);
  expect(await push(withFormula('record.days > 5'))).toEqual(["add hook 'is_long' (its formula is new)"]);
  expect(await push(withFormula('record.days > 9'))).toEqual(["change hook 'is_long' (its formula changes)"]);
  expect(await push(withFormula('record.days > 9', "\n  label: 'Long',"))).toEqual(["change hook 'is_long'"]);
});

it('merges a script line by line, and writes one that was made on the server as lines', async () => {
  await push(FOLDER);
  const file = 'hooks/check_days.hook.ts';
  const mine = new Map(FOLDER).set(file, FOLDER.get(file)!.replace('const { days, name }', 'const { name, days }'));
  const there = structuredClone(doors.items.get('hook/check_days')!.body);
  there.body.source = there.body.source.replace('At least', 'Not under');
  doors.save('hook/check_days', there);
  doors.save('hook/stamp', { name: 'stamp', object: ['leave_request'], events: ['beforeInsert'], body: { language: 'js', source: "ctx.input.name = `\\n${ctx.input.name}`;\nctx.log.info('$5');", capabilities: ['log'] } });
  const { files, conflicts } = await pull(mine);
  expect(conflicts).toEqual([]);
  expect(files.get(file)).toBe(mine.get(file)!.replace('At least', 'Not under'));
  expect(files.get('hooks/stamp.hook.ts')).toBe(`import * as Data from '@objectstack/spec/data';

export const StampHook: Data.Hook = {
  name: 'stamp',
  object: ['leave_request'],
  events: ['beforeInsert'],
  body: {
    language: 'js',
    source: \`ctx.input.name = \\\`\\\\n\\\${ctx.input.name}\\\`;
ctx.log.info('$5');\`,
    capabilities: ['log'],
  },
};
`);
  expect(await push(files)).toEqual([expect.stringMatching(/^change hook 'check_days'/)]);
});

it('keeps the line ends of a file whose script changes', async () => {
  const file = 'hooks/check_days.hook.ts';
  const crlf = new Map(FOLDER).set(file, FOLDER.get(file)!.replace(/\n/g, '\r\n'));
  await push(crlf);
  const body = structuredClone(doors.items.get('hook/check_days')!.body);
  body.body.source = body.body.source.replace('days < 0.5', 'days < 1');
  doors.save('hook/check_days', body);
  expect((await pull(crlf)).files.get(file)).toBe(crlf.get(file)!.replace('days < 0.5', 'days < 1'));
});

it('refuses a name that stands for nothing in the package, at its line', async () => {
  const refused = async (file: string, from: string, to: string): Promise<unknown> => {
    expect(FOLDER.get(file)).toContain(from);
    return (await checkPackageSource(readPackageSource(reader, ID, new Map(FOLDER).set(file, FOLDER.get(file)!.replace(from, to))))).map(({ file: at, line, message }) => `${at}:${line} ${message}`);
  };
  expect(await refused('datasets/leave_numbers.dataset.ts', "object: 'leave_request'", "object: 'sys_user'"))
    .toEqual(["datasets/leave_numbers.dataset.ts:6 It names the object 'sys_user', which is not in this package."]);
  expect(await refused('hooks/check_days.hook.ts', "object: 'leave_request'", "object: 'sys_user'"))
    .toEqual(["hooks/check_days.hook.ts:5 It names the object 'sys_user', which is not in this package."]);
  expect(await refused('hooks/check_days.hook.ts', "object: 'leave_request'", "object: ['leave_request', '*']"))
    .toEqual(["hooks/check_days.hook.ts:5 It names the object '*', which is not in this package."]);
  expect(await refused('actions/approve_leave.action.ts', "objectName: 'leave_request'", "objectName: 'sys_user'"))
    .toEqual(["actions/approve_leave.action.ts:6 It names the object 'sys_user', which is not in this package."]);
  expect(await refused('reports/leave_by_type.report.ts', "dataset: 'leave_numbers'", "dataset: 'sales'"))
    .toEqual(["reports/leave_by_type.report.ts:7 It names the dataset 'sales', which is not in this package."]);
  expect(await refused('reports/leave_by_type.report.ts', "  type: 'summary',\n  dataset: 'leave_numbers',\n  rows: ['type'],\n  values: ['requests', 'days'], // the total comes last", "  type: 'joined',\n  blocks: [\n    { name: 'one', dataset: 'sales', values: ['days'] },\n  ],"))
    .toEqual(["reports/leave_by_type.report.ts:8 It names the dataset 'sales', which is not in this package."]);
  expect(await refused('dashboards/leave_overview.dashboard.ts', "type: 'bar', dataset: 'leave_numbers'", "type: 'bar', dataset: 'sales'"))
    .toEqual(["dashboards/leave_overview.dashboard.ts:9 It names the dataset 'sales', which is not in this package."]);
  const filters = (...objects: string[]): string => `label: 'Leave overview',\n  globalFilters: [\n${objects.map((object) => `    ${object}\n`).join('')}  ],`;
  expect(await refused('dashboards/leave_overview.dashboard.ts', "label: 'Leave overview',", filters(
    "{ field: 'account', object: 'sales_order', type: 'lookup' },",
    "{ field: 'region', type: 'lookup', optionsFrom: { object: 'sales_region', valueField: 'id', labelField: 'name' } },",
  ))).toEqual([
    "dashboards/leave_overview.dashboard.ts:7 It names the object 'sales_order', which is neither in this package nor one of the platform's.",
    "dashboards/leave_overview.dashboard.ts:8 It names the object 'sales_region', which is neither in this package nor one of the platform's.",
  ]);
  expect(await refused('dashboards/leave_overview.dashboard.ts', "label: 'Leave overview',", filters(
    "{ field: 'leave_type', object: 'leave_request', type: 'lookup', optionsFrom: { object: 'leave_type', valueField: 'id', labelField: 'name' } },",
    "{ field: 'owner_id', type: 'lookup', optionsFrom: { object: 'sys_user', valueField: 'id', labelField: 'name' } },",
  ))).toEqual([]);
  const entry = "label: 'Requests' },";
  expect(await refused('apps/leave_app.app.ts', entry, `${entry}\n    { id: 'nav_sales', type: 'dashboard', dashboardName: 'sales', label: 'Sales' },\n    { id: 'nav_more', type: 'report', reportName: 'more', label: 'More' },`)).toEqual([
    "apps/leave_app.app.ts:8 The menu entry opens the dashboard 'sales', which is not in this package.",
    "apps/leave_app.app.ts:9 The menu entry opens the report 'more', which is not in this package.",
  ]);
  expect(await refused('apps/leave_app.app.ts', entry, `${entry}\n    { id: 'nav_board', type: 'page', pageName: 'board', label: 'Board' },`))
    .toEqual(["apps/leave_app.app.ts:8 The menu entry opens the page 'board', which is not in this package."]);
  expect(await refused('apps/leave_app.app.ts', entry, `${entry}\n    { id: 'nav_board', type: 'page', pageName: 'team_board', label: 'Board' },`)).toEqual([]);
  expect(await refused('pages/request.page.ts', "object: 'leave_request'", "object: 'sys_user'"))
    .toEqual(["pages/request.page.ts:6 It names the object 'sys_user', which is not in this package."]);
  // `requiresObject` lets an entry open another package's object, and no other thing of it.
  const without = [...FOLDER.keys()].filter((file) => file.startsWith('dashboards/') || file.startsWith('reports/')).reduce((files, file) => { files.delete(file); return files; }, new Map(FOLDER));
  without.set('index.ts', FOLDER.get('index.ts')!.replace(/^.*(reports|dashboards).*\n/gm, ''));
  without.set('apps/leave_app.app.ts', FOLDER.get('apps/leave_app.app.ts')!.replace(entry, `${entry}\n    { id: 'nav_sales', type: 'dashboard', dashboardName: 'sales', requiresObject: 'sales_order', label: 'Sales' },\n    { id: 'nav_more', type: 'report', reportName: 'more', requiresObject: 'sales_order', label: 'More' },\n    { id: 'nav_orders', type: 'object', objectName: 'sales_order', requiresObject: 'sales_order', label: 'Orders' },`));
  expect((await checkPackageSource(readPackageSource(reader, ID, without))).map(({ file, line, message }) => `${file}:${line} ${message}`)).toEqual([
    "apps/leave_app.app.ts:8 The menu entry opens the dashboard 'sales', which is not in this package.",
    "apps/leave_app.app.ts:9 The menu entry opens the report 'more', which is not in this package.",
  ]);
  expect(await refused('apps/leave_app.app.ts', entry, `${entry}\n    { id: 'nav_over', type: 'dashboard', dashboardName: 'leave_overview', label: 'Overview' },\n    { id: 'nav_by', type: 'report', reportName: 'leave_by_type', label: 'By type' },`)).toEqual([]);
});
