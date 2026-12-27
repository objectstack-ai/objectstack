// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#43814, ADR-0146 D3 merge question 19] An install of the organization
// customization package over a permission set that kept a grant on an object
// gone since: the install answers what a save of that set answers.
//
// ## The case
//
// The install asks the save door about every item before it writes one
// (#42515), and names the target's package. Before the save door refuses a
// grant on an object the environment does not have, it leaves out every object
// that the published set of the same name, in the package the save names,
// already grants on (`unknownGrantObjectSaveRefusal`,
// `packages/metadata-protocol/src/protocol-save-door-refusals.ts`). So a file
// whose set grants on an object that is gone from the target installs, where
// the target's own set of that name kept its grant on that object, with no
// platform set behind it. The rule was read in the code and in its pin at the
// save door; this file runs it through the install, on a booted server.
//
// The behaviour is kept (the seat's answer on the card, comment 7989867356):
// the install answers as a save does, and an administrator of the target put
// the grant there. Nothing here is a new rule; a different answer from either
// door below is a change to that answer.
//
// ## What this file pins, on one boot of the CRM example
//
//   1. PRECONDITION: an app installed through `POST
//      /api/v1/marketplace/install-local` brings an object; the organization
//      customization package holds a published set granting read on it, and
//      the grant is in force for a holder of the set and for nobody else. The
//      package's export, read now, is the file.
//   2. The app is uninstalled through the door that installed it: the object
//      is gone, and the set kept its grant.
//   3. The file, its set granting read AND edit on that object, installs:
//      200, and the set has the grant the file gives.
//   4. CONTROL: a set the target does not hold, granting on the same gone
//      object, is refused: 422, listed with the object, nothing written, the
//      held set unchanged.
//   5. CONTROL: the held set with a grant on a second missing object, one it
//      never held, is refused: 422, listing the second object only.
//   6. The save door asked the same three questions directly (`PUT
//      /api/v1/meta/permission/:name?package=`) answers as the install did:
//      the same refusals over the same objects, in the same sentence, and 200
//      for more on the object the set already grants on.
//   7. While the object is absent the grant opens nothing: the holder's read
//      and edit of the object answer 404 `OBJECT_NOT_FOUND`, as the
//      administrator's read does.
//   8. The app installed again: the access the file gave is in force. The
//      holder reads and edits; create and delete, which the file did not
//      give, are refused; a user who does not hold the set is refused.
//
// The save door's acceptance (6) is asked after the app has returned and gone
// a second time, so that what (8) reads is the grant the install wrote and
// not one a later save wrote.
//
// Boots a fixture stack of its own (the install-local plugin mounted), so it
// stays out of `SHARED_SHOWCASE`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { PROTOCOL_MAJOR } from '@objectstack/spec/kernel';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';

const ORG = 'com.objectstack.organization-customization';
const ROUTE = '/marketplace/install-local';
const APP = 'com.qa.held-grant';
/** The app's object: gone once the app is uninstalled. */
const OBJECT = 'qaheld_ticket';
/** An object no package ever brought here, and no set here ever granted on. */
const NEVER_HELD = 'qaheld_never';
/** The set the target's package holds, published, granting on the app's object. */
const HELD_SET = 'org_probe_held_grant';
/** A set the target does not hold. */
const NEW_SET = 'org_probe_new_grant';
const HELD_LABEL = 'Org probe held grant';
const HOLDER = 'held-grant-holder@example.test';
const OUTSIDER = 'held-grant-outsider@example.test';

const APP_BODY = {
  manifest: {
    id: APP, namespace: 'qaheld', name: 'QA held grant', version: '1.0.0', type: 'app',
    engines: { protocol: `^${PROTOCOL_MAJOR}` },
    // Open to every holder of an object grant, so that the grant alone decides the data answers below.
    objects: [{ name: OBJECT, label: 'Ticket', sharingModel: 'public_read_write', fields: { title: { type: 'text', label: 'Title' } } }],
  },
};

const READ = { allowRead: true };
const READ_EDIT = { allowRead: true, allowEdit: true };
const READ_EDIT_DELETE = { allowRead: true, allowEdit: true, allowDelete: true };

type Answer = { status: number; body: any };

/** The grants of a set, as the item read serves them. */
const grantsOf = (answer: Answer): unknown => answer.body?.item?.objects;
/** What the install refused: `[type, name, code, missingObjects]` of each listed item. */
const refusedOf = (answer: Answer): unknown[] =>
  (answer.body?.error?.details?.refused ?? []).map((r: any) => [r.type, r.name, r.code, r.missingObjects]);
/** The objects a save's refusal names, off its issue paths (`objects.<name>`). */
const refusedObjectsOf = (answer: Answer): string[] =>
  (answer.body?.issues ?? []).map((issue: any) => String(issue.path).replace(/^objects\./, ''));
/** Status and code of a data door's answer. */
const dataAnswer = (answer: Answer): string => `${answer.status}${answer.body?.code ? ` ${answer.body.code}` : ''}`;

describe('dogfood: an install of the organization customization package over a set that kept a grant on an object gone since answers as a save does', () => {
  let storageDir: string;
  let stack: VerifyStack;

  let appInstalled: Answer;
  let ensured: Answer;
  let exported: Answer;
  const present: Record<string, Answer> = {};
  let uninstalled: Answer;
  let objectAfterUninstall: Answer;
  let setAfterUninstall: Answer;
  const absent: Record<string, Answer> = {};
  let installMore: Answer;
  let setAfterInstallMore: Answer;
  let installNewSet: Answer;
  let setAfterInstallNewSet: Answer;
  let newSetAfterInstallNewSet: Answer;
  let installSecondMissing: Answer;
  let setAfterInstallSecondMissing: Answer;
  let saveNewSet: Answer;
  let newSetAfterSave: Answer;
  let saveSecondMissing: Answer;
  let setAfterSaveRefusals: Answer;
  let reinstalled: Answer;
  const returned: Record<string, Answer> = {};
  let uninstalledAgain: Answer;
  let objectAfterSecondUninstall: Answer;
  let setAfterSecondUninstall: Answer;
  let saveMore: Answer;
  let setAfterSaveMore: Answer;

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-org-customization-held-grant-'));
    stack = await bootStack(crmStack as never, {
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    const admin = await stack.signIn();
    const holder = await stack.signUp(HOLDER);
    const outsider = await stack.signUp(OUTSIDER);
    const call = async (token: string, method: string, path: string, body?: unknown): Promise<Answer> => {
      const res = await stack.apiAs(token, method, path, body);
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    const pkg = encodeURIComponent(ORG);
    const readSet = (name: string) => call(admin, 'GET', `/meta/permission/${name}`);
    const heldSet = (objects: Record<string, unknown>) => ({ name: HELD_SET, label: HELD_LABEL, objects });
    const newSet = { name: NEW_SET, label: 'Org probe new grant', objects: { [OBJECT]: READ } };

    // 1. The app with its object; the package's published set granting read on it; a holder of the set.
    appInstalled = await call(admin, 'POST', ROUTE, APP_BODY);
    ensured = await call(admin, 'POST', '/packages/ensure-organization-customization', {});
    // The console editor's create: the item's draft in the package, then its own publish.
    const draft = await call(admin, 'PUT', `/meta/permission/${HELD_SET}?mode=draft&package=${pkg}`, heldSet({ [OBJECT]: READ }));
    expect(draft.status, `draft: ${JSON.stringify(draft.body)}`).toBe(200);
    const live = await call(admin, 'POST', `/meta/permission/${HELD_SET}/publish?package=${pkg}`, {});
    expect(live.status, `publish: ${JSON.stringify(live.body)}`).toBe(200);
    const ql = stack.kernel.getService<IObjectQLEngine>('objectql');
    const system = { context: { isSystem: true } };
    const [user] = await ql.find('sys_user', { where: { email: HOLDER }, limit: 1, ...system });
    await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set: HELD_SET }, system);
    const first = await call(admin, 'POST', `/data/${OBJECT}`, { title: 'first' });
    expect(first.status, `first record: ${JSON.stringify(first.body)}`).toBe(201);
    present.holderRead = await call(holder, 'GET', `/data/${OBJECT}`);
    present.holderEdit = await call(holder, 'PATCH', `/data/${OBJECT}/${first.body?.id}`, { title: 'edited by the holder' });
    present.outsiderRead = await call(outsider, 'GET', `/data/${OBJECT}`);
    exported = await call(admin, 'GET', `/packages/${ORG}/export`);

    // The file: the package's own export, with the sets an administrator changed by hand.
    const manifest = exported.body?.data;
    const exportedHeldSet = (manifest?.permissions ?? []).find((p: any) => p.name === HELD_SET);
    const fileWith = (...sets: Array<{ name: string }>) => ({
      manifest: {
        ...manifest,
        permissions: [...(manifest?.permissions ?? []).filter((p: any) => !sets.some((s) => s.name === p.name)), ...sets],
      },
    });
    const fileHeldSet = (objects: Record<string, unknown>) => ({ ...exportedHeldSet, objects });

    // 2. The app goes, through the door that installed it.
    uninstalled = await call(admin, 'DELETE', `${ROUTE}/${APP}`);
    objectAfterUninstall = await call(admin, 'GET', `/meta/object/${OBJECT}`);
    setAfterUninstall = await readSet(HELD_SET);
    absent.holderReadBeforeInstall = await call(holder, 'GET', `/data/${OBJECT}`);

    // 3. The file's set of that name grants more on the gone object.
    installMore = await call(admin, 'POST', ROUTE, fileWith(fileHeldSet({ [OBJECT]: READ_EDIT })));
    setAfterInstallMore = await readSet(HELD_SET);
    absent.holderRead = await call(holder, 'GET', `/data/${OBJECT}`);
    absent.holderEdit = await call(holder, 'PATCH', `/data/${OBJECT}/${first.body?.id}`, { title: 'edited by the holder' });
    absent.adminRead = await call(admin, 'GET', `/data/${OBJECT}`);

    // 4, 5. The controls. Each file also asks for more on the held set, which a refused install must not write.
    installNewSet = await call(admin, 'POST', ROUTE, fileWith(fileHeldSet({ [OBJECT]: READ_EDIT_DELETE }), newSet));
    setAfterInstallNewSet = await readSet(HELD_SET);
    newSetAfterInstallNewSet = await readSet(NEW_SET);
    installSecondMissing = await call(admin, 'POST', ROUTE,
      fileWith(fileHeldSet({ [OBJECT]: READ_EDIT_DELETE, [NEVER_HELD]: READ })));
    setAfterInstallSecondMissing = await readSet(HELD_SET);

    // 6. The save door, the two refusals: the same bodies, saved into the package.
    saveNewSet = await call(admin, 'PUT', `/meta/permission/${NEW_SET}?package=${pkg}`, newSet);
    newSetAfterSave = await readSet(NEW_SET);
    saveSecondMissing = await call(admin, 'PUT', `/meta/permission/${HELD_SET}?package=${pkg}`,
      heldSet({ [OBJECT]: READ_EDIT_DELETE, [NEVER_HELD]: READ }));
    setAfterSaveRefusals = await readSet(HELD_SET);

    // 8. The app returns. The set is as the install of (3) wrote it.
    reinstalled = await call(admin, 'POST', ROUTE, APP_BODY);
    const second = await call(admin, 'POST', `/data/${OBJECT}`, { title: 'second' });
    expect(second.status, `second record: ${JSON.stringify(second.body)}`).toBe(201);
    returned.holderRead = await call(holder, 'GET', `/data/${OBJECT}`);
    returned.holderEdit = await call(holder, 'PATCH', `/data/${OBJECT}/${second.body?.id}`, { title: 'edited by the holder' });
    returned.holderCreate = await call(holder, 'POST', `/data/${OBJECT}`, { title: 'by the holder' });
    returned.holderDelete = await call(holder, 'DELETE', `/data/${OBJECT}/${second.body?.id}`);
    returned.outsiderRead = await call(outsider, 'GET', `/data/${OBJECT}`);

    // 6. The save door, the acceptance: the app gone again, more on the object the set already grants on.
    uninstalledAgain = await call(admin, 'DELETE', `${ROUTE}/${APP}`);
    objectAfterSecondUninstall = await call(admin, 'GET', `/meta/object/${OBJECT}`);
    setAfterSecondUninstall = await readSet(HELD_SET);
    saveMore = await call(admin, 'PUT', `/meta/permission/${HELD_SET}?package=${pkg}`, heldSet({ [OBJECT]: READ_EDIT_DELETE }));
    setAfterSaveMore = await readSet(HELD_SET);
  }, 600_000);

  afterAll(async () => {
    await stack?.stop();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('PRECONDITION: the app brings the object, the package\'s published set grants read on it, and the grant is in force for its holder alone', () => {
    expect(appInstalled.status, JSON.stringify(appInstalled.body)).toBe(200);
    expect(ensured.status, JSON.stringify(ensured.body)).toBe(201);
    expect(dataAnswer(present.holderRead), JSON.stringify(present.holderRead.body)).toBe('200');
    expect((present.holderRead.body?.records ?? []).map((r: any) => r.title)).toEqual(['first']);
    // Read alone: the edit the file adds later is not in the set yet.
    expect(dataAnswer(present.holderEdit)).toBe('403 PERMISSION_DENIED');
    expect(dataAnswer(present.outsiderRead)).toBe('403 PERMISSION_DENIED');
    // The file is the package's own export, carrying the set as published.
    expect(exported.status, JSON.stringify(exported.body)).toBe(200);
    expect(exported.body?.data?.id).toBe(ORG);
    expect((exported.body?.data?.permissions ?? []).find((p: any) => p.name === HELD_SET)?.objects).toEqual({ [OBJECT]: READ });
  });

  it('the app uninstalled through the door that installed it: the object is gone, and the set kept its grant', () => {
    expect(uninstalled.status, JSON.stringify(uninstalled.body)).toBe(200);
    expect(objectAfterUninstall.status, JSON.stringify(objectAfterUninstall.body)).toBe(404);
    expect(setAfterUninstall.status, JSON.stringify(setAfterUninstall.body)).toBe(200);
    expect(setAfterUninstall.body?.item?._packageId).toBe(ORG);
    expect(grantsOf(setAfterUninstall)).toEqual({ [OBJECT]: READ });
  });

  it('[#43814] the file\'s set of that name, granting more on the gone object, installs: 200, and the set has the grant the file gives', () => {
    expect(installMore.status, JSON.stringify(installMore.body)).toBe(200);
    expect(installMore.body?.data?.organizationCustomization).toMatchObject({ packageId: ORG, created: false, writable: true });
    expect(installMore.body?.data?.written).toEqual([{ type: 'permission', name: HELD_SET }]);
    expect(setAfterInstallMore.status, JSON.stringify(setAfterInstallMore.body)).toBe(200);
    expect(grantsOf(setAfterInstallMore)).toEqual({ [OBJECT]: READ_EDIT });
  });

  it('CONTROL: a set the target does not hold, granting on the same gone object: 422, listed with the object, nothing written', () => {
    expect(installNewSet.status, JSON.stringify(installNewSet.body)).toBe(422);
    expect(installNewSet.body?.error?.code).toBe('INVALID_METADATA');
    // The new set alone: the held set beside it, asking for more on the same object, is not listed.
    expect(refusedOf(installNewSet)).toEqual([['permission', NEW_SET, 'INVALID_METADATA', [OBJECT]]]);
    expect(newSetAfterInstallNewSet.status, JSON.stringify(newSetAfterInstallNewSet.body)).toBe(404);
    expect(grantsOf(setAfterInstallNewSet)).toEqual({ [OBJECT]: READ_EDIT });
  });

  it('CONTROL: the held set with a grant on a second missing object it never held: 422, listing the second object only', () => {
    expect(installSecondMissing.status, JSON.stringify(installSecondMissing.body)).toBe(422);
    expect(installSecondMissing.body?.error?.code).toBe('INVALID_METADATA');
    expect(refusedOf(installSecondMissing)).toEqual([['permission', HELD_SET, 'INVALID_METADATA', [NEVER_HELD]]]);
    expect(grantsOf(setAfterInstallSecondMissing)).toEqual({ [OBJECT]: READ_EDIT });
  });

  it('the save door, asked the same questions directly, answers as the install did', () => {
    // A set the package does not hold, granting on the gone object.
    expect(saveNewSet.status, JSON.stringify(saveNewSet.body)).toBe(422);
    expect(saveNewSet.body?.code).toBe('INVALID_METADATA');
    expect(refusedObjectsOf(saveNewSet)).toEqual([OBJECT]);
    expect(newSetAfterSave.status, JSON.stringify(newSetAfterSave.body)).toBe(404);
    // The held set with a grant on an object it never held.
    expect(saveSecondMissing.status, JSON.stringify(saveSecondMissing.body)).toBe(422);
    expect(saveSecondMissing.body?.code).toBe('INVALID_METADATA');
    expect(refusedObjectsOf(saveSecondMissing)).toEqual([NEVER_HELD]);
    expect(grantsOf(setAfterSaveRefusals)).toEqual({ [OBJECT]: READ_EDIT });
    // The install listed each refused set in the save's own sentence.
    for (const [install, save] of [[installNewSet, saveNewSet], [installSecondMissing, saveSecondMissing]] as const) {
      const sentence = save.body?.issues?.[0]?.message;
      expect(typeof sentence).toBe('string');
      expect(install.body?.error?.details?.refused?.[0]?.message).toContain(sentence);
    }
    // More on the object the published set already grants on, the app gone again: accepted, with the access the body gives.
    expect(uninstalledAgain.status, JSON.stringify(uninstalledAgain.body)).toBe(200);
    expect(objectAfterSecondUninstall.status, JSON.stringify(objectAfterSecondUninstall.body)).toBe(404);
    expect(grantsOf(setAfterSecondUninstall)).toEqual({ [OBJECT]: READ_EDIT });
    expect(saveMore.status, JSON.stringify(saveMore.body)).toBe(200);
    expect(grantsOf(setAfterSaveMore)).toEqual({ [OBJECT]: READ_EDIT_DELETE });
  });

  it('while the object is absent the grant opens nothing: the holder\'s read and edit answer 404, as the administrator\'s read does', () => {
    expect(dataAnswer(absent.holderReadBeforeInstall)).toBe('404 OBJECT_NOT_FOUND');
    // After the install gave read and edit on it.
    expect(dataAnswer(absent.holderRead)).toBe('404 OBJECT_NOT_FOUND');
    expect(dataAnswer(absent.holderEdit)).toBe('404 OBJECT_NOT_FOUND');
    expect(dataAnswer(absent.adminRead)).toBe('404 OBJECT_NOT_FOUND');
  });

  it('the app installed again: the access the file gave is in force for the holder, and for nobody else', () => {
    expect(reinstalled.status, JSON.stringify(reinstalled.body)).toBe(200);
    expect(dataAnswer(returned.holderRead), JSON.stringify(returned.holderRead.body)).toBe('200');
    // The uninstall kept the records.
    expect((returned.holderRead.body?.records ?? []).map((r: any) => r.title).sort()).toEqual(['first', 'second']);
    // The edit is the file's: the set gave read alone before the install.
    expect(dataAnswer(returned.holderEdit), JSON.stringify(returned.holderEdit.body)).toBe('200');
    expect(returned.holderEdit.body?.record?.title).toBe('edited by the holder');
    // What the file did not give stays refused.
    expect(dataAnswer(returned.holderCreate)).toBe('403 PERMISSION_DENIED');
    expect(dataAnswer(returned.holderDelete)).toBe('403 PERMISSION_DENIED');
    expect(dataAnswer(returned.outsiderRead)).toBe('403 PERMISSION_DENIED');
  });
});
