// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#42766, ADR-0146 D3 merge questions 24-26] The organization customization
// package takes shared views: one of a platform object is saved into it,
// published, served to every member who may read the object, exported, and
// installed into another environment.
//
// No door judges a view here by a rule of its own. The object is bounded by
// the dependency closure every package has (this one declares no dependency),
// and `overrides` by the pair rule. Both answers are pinned below, the
// closure's admission of an app object marked `isSystem` included.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';

const ORG = 'com.objectstack.organization-customization';
const PKG = encodeURIComponent(ORG);
const INSTALL = '/marketplace/install-local';
const MEMBER = 'member-42766@example.com';

const noteObject = (name: string, extra: Record<string, unknown> = {}) => ({
  name, label: 'Note', sharingModel: 'public_read_write', fields: { title: { type: 'text', label: 'Title' } }, ...extra,
});
/** An app with an ordinary object and one it marks `isSystem`. */
const sourceApp = defineStack({
  manifest: { id: 'com.example.shared-views', namespace: 'p42766', version: '0.0.1', type: 'app', name: 'Shared views' },
  objects: [noteObject('p42766_note'), noteObject('p42766_flagged', { isSystem: true })],
} as never);
/** Another environment, which has neither object. */
const targetApp = defineStack({
  manifest: { id: 'com.example.shared-views-target', namespace: 'q42766', version: '0.0.1', type: 'app', name: 'Target' },
  objects: [noteObject('q42766_note')],
} as never);

type Answer = { status: number; body: any };

const viewBody = (object: string, key: string, extra: Record<string, unknown> = {}, config: Record<string, unknown> = {}) => ({
  name: `${object}.${key}`,
  object,
  viewKind: 'list',
  label: `Probe ${key}`,
  config: { type: 'grid', columns: [object.startsWith('sys_') ? 'name' : 'title'], data: { provider: 'object', object }, ...config },
  ...extra,
});

async function call(stack: VerifyStack, token: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const res = await stack.apiAs(token, method, path, body);
  return { status: res.status, body: await res.json().catch(() => null) };
}
const saveView = (stack: VerifyStack, token: string, body: { name: string }) =>
  call(stack, token, 'PUT', `/meta/view/${body.name}?mode=draft&package=${PKG}`, body);
const publishView = (stack: VerifyStack, token: string, name: string) =>
  call(stack, token, 'POST', `/meta/view/${name}/publish?package=${PKG}`, {});
const codeOf = (answer: Answer): unknown => answer.body?.code ?? answer.body?.error?.code;

/** `[name, package]` of each view the list read answers for the object. */
async function servedViews(stack: VerifyStack, token: string, object: string): Promise<Array<[string, unknown]>> {
  const { body } = await call(stack, token, 'GET', `/meta/view?object=${object}`);
  const rows: any[] = body?.data?.items ?? body?.data ?? body?.items ?? body;
  expect(Array.isArray(rows), JSON.stringify(body)).toBe(true);
  return rows.map((row): [string, unknown] => [row.name, row._packageId]).sort(([a], [b]) => a.localeCompare(b));
}

async function objectListViewKeys(stack: VerifyStack, token: string, object: string): Promise<string[]> {
  const { body } = await call(stack, token, 'GET', `/meta/object/${object}`);
  const item = body?.data?.item ?? body?.data ?? body?.item ?? body;
  return Object.keys(item?.listViews ?? {});
}

describe('dogfood: shared views in the organization customization package', () => {
  let source: VerifyStack;
  let target: VerifyStack;
  let storageDir: string;
  let admin: string;
  let member: string;
  let targetAdmin: string;

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-org-shared-view-'));
    source = await bootStack(sourceApp as never);
    admin = await source.signIn();
    member = await source.signUp(MEMBER);
    target = await bootStack(targetApp as never, {
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    targetAdmin = await target.signIn();
    const ensured = await call(source, admin, 'POST', '/packages/ensure-organization-customization', {});
    expect(ensured.status, JSON.stringify(ensured.body)).toBe(201);
  }, 600_000);

  afterAll(async () => {
    await source?.stop();
    await target?.stop();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('a view of a platform object saves, publishes and is served to a member', async () => {
    for (const body of [
      viewBody('sys_user', 'active_people'),
      viewBody('sys_user', 'admins_only', {}, { requiredPermissions: ['setup.access'] }),
      viewBody('sys_team', 'probe_teams'),
    ]) {
      const saved = await saveView(source, admin, body);
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      const published = await publishView(source, admin, body.name);
      expect(published.status, JSON.stringify(published.body)).toBe(200);
    }
    // A view that names `requiredPermissions` is listed for their holders only.
    expect(await servedViews(source, admin, 'sys_user')).toEqual([['sys_user.active_people', ORG], ['sys_user.admins_only', ORG]]);
    expect(await servedViews(source, member, 'sys_user')).toEqual([['sys_user.active_people', ORG]]);
    expect(await servedViews(source, member, 'sys_team')).toEqual([['sys_team.probe_teams', ORG]]);
  });

  it('an earlier version is restored by an item rollback and by a commit revert', async () => {
    const name = 'sys_team.probe_teams';
    const labelNow = async () => {
      const { body } = await call(source, admin, 'GET', `/meta/view/${name}`);
      return (body?.data?.item ?? body?.data ?? body?.item ?? body)?.label;
    };
    const publishLabelled = async (label: string) => {
      expect((await saveView(source, admin, viewBody('sys_team', 'probe_teams', { label }))).status).toBe(200);
      const published = await call(source, admin, 'POST', `/packages/${ORG}/publish-drafts`, {});
      expect(published.status, JSON.stringify(published.body)).toBe(200);
      expect(await labelNow()).toBe(label);
      return published.body?.data?.commitId as string;
    };
    await publishLabelled('Second');
    const commitId = await publishLabelled('Third');
    const reverted = await call(source, admin, 'POST', `/packages/${ORG}/commits/${commitId}/revert`, {});
    expect(reverted.status, JSON.stringify(reverted.body)).toBe(200);
    expect(reverted.body?.data).toMatchObject({ success: true, revertedCount: 1, failedCount: 0 });
    expect(await labelNow()).toBe('Second');

    const history = await call(source, admin, 'GET', `/meta/view/${name}/history`);
    const versions = (history.body?.data?.events ?? history.body?.events ?? history.body?.data ?? []).map((row: any) => row.version);
    const rolledBack = await call(source, admin, 'POST', `/meta/view/${name}/rollback?package=${PKG}`, { toVersion: Math.min(...versions) });
    expect(rolledBack.status, JSON.stringify(rolledBack.body)).toBe(200);
    expect(await labelNow()).toBe('Probe probe_teams');
  });

  it('a member may not save one', async () => {
    const refused = await saveView(source, member, viewBody('sys_user', 'mine'));
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
  });

  it('the package row serves the types it takes', async () => {
    const row = await call(source, admin, 'GET', `/packages/${ORG}`);
    expect(row.body?.data?.admittedTypes).toEqual(['position', 'permission', 'view', 'object_extension', 'translation']);
  });

  it('a view of an app object is refused at publish; the draft is kept and nothing is served', async () => {
    const body = viewBody('p42766_note', 'mine');
    expect((await saveView(source, admin, body)).status).toBe(200);
    const refused = await publishView(source, admin, body.name);
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(refused.body?.issues?.map((issue: any) => issue.rule)).toEqual(['list-view-object-outside-closure']);
    expect(await servedViews(source, admin, 'p42766_note')).toEqual([]);
  });

  it('a view that declares an override is refused: this package is no pair', async () => {
    const refused = await call(source, admin, 'PUT', `/meta/view/sys_user.over?package=${PKG}`,
      viewBody('sys_user', 'over', { overrides: { package: 'com.example.shared-views', basedOn: '0.0.1' } }));
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    expect(codeOf(refused)).toBe('NOT_OVERRIDABLE');
  });

  it.each(['report', 'dataset', 'mapping', 'form', 'page', 'flow'])('a %s is still refused by the type gate', async (type) => {
    const refused = await call(source, admin, 'PUT', `/meta/${type}/p_other?mode=draft&package=${PKG}`, { name: 'p_other', label: 'Other' });
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(codeOf(refused)).toBe('WRITABLE_PACKAGE_REQUIRED');
  });

  it('a view named like one of the object\'s own list views is an item of its own; the object keeps its list views', async () => {
    const before = await objectListViewKeys(source, admin, 'sys_user');
    expect(before).toContain('all_users');
    const body = viewBody('sys_user', 'all_users');
    expect((await saveView(source, admin, body)).status).toBe(200);
    expect((await publishView(source, admin, body.name)).status).toBe(200);
    expect(await servedViews(source, member, 'sys_user')).toEqual([['sys_user.active_people', ORG], ['sys_user.all_users', ORG]]);
    expect(await objectListViewKeys(source, admin, 'sys_user')).toEqual(before);
  });

  it('the export installs into another environment, and a view whose object is not there refuses the whole file', async () => {
    // Pinned as it is: the closure's first limb admits any object marked
    // `isSystem`, an app's included, so this one publishes at the source.
    const flagged = viewBody('p42766_flagged', 'mine');
    expect((await saveView(source, admin, flagged)).status).toBe(200);
    const published = await publishView(source, admin, flagged.name);
    expect(published.status, JSON.stringify(published.body)).toBe(200);

    const exported = await call(source, admin, 'GET', `/packages/${ORG}/export`);
    expect(exported.status, JSON.stringify(exported.body)).toBe(200);
    const manifest = exported.body.data;
    const platformViews = ['sys_team.probe_teams', 'sys_user.active_people', 'sys_user.admins_only', 'sys_user.all_users'];
    expect(manifest.viewItems.map((view: any) => view.name).sort()).toEqual([flagged.name, ...platformViews]);

    const refused = await call(target, targetAdmin, 'POST', INSTALL, { manifest });
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(refused.body?.error?.details?.refused?.map((item: any) => `${item.type}/${item.name}`)).toEqual([`view/${flagged.name}`]);
    expect(refused.body?.error?.message).toContain('No object extension, permission set, position, view or translation was written.');
    expect(await servedViews(target, targetAdmin, 'sys_user')).toEqual([]);

    const corrected = { ...manifest, viewItems: manifest.viewItems.filter((view: any) => view.name !== flagged.name) };
    const installed = await call(target, targetAdmin, 'POST', INSTALL, { manifest: corrected });
    expect(installed.status, JSON.stringify(installed.body)).toBe(200);
    expect(installed.body?.data?.written?.map((item: any) => item.name).sort()).toEqual(platformViews);
    expect(await servedViews(target, targetAdmin, 'sys_user'))
      .toEqual([['sys_user.active_people', ORG], ['sys_user.admins_only', ORG], ['sys_user.all_users', ORG]]);
    expect(await servedViews(target, targetAdmin, 'sys_team')).toEqual([['sys_team.probe_teams', ORG]]);
  });
});
