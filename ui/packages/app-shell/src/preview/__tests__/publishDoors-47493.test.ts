// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47493 — every console door that makes a draft live, by name, and
 * how each treats a public form. A form's publish opens an address to anyone,
 * so a door that can publish a draft `form` asks first
 * (`usePublicFormLiveQuestion`); the others say here why they never carry one.
 *
 * A new caller of a publish call fails this test until it is listed: ask
 * through `usePublicFormLiveQuestion` when a `form` draft can reach it, or
 * state the reason it cannot.
 *
 * Read from source, so it covers calls written out by name. A door that posts
 * to a publish route itself is found by its route text.
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain-JS shared helper, intentionally untyped (`allowJs: false`)
import { stripComments } from '../../../../../scripts/js-comment-mask.mjs';

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const packagesRoot = path.resolve(srcRoot, '../..');

/** A call that makes a draft live: the client's three, the shared helpers over them, and the routes by text. */
const PUBLISH_CALL =
  /(?:\b(?:[cC]lient|shellClient|metadataClient|guard|c)\s*\.\s*(?:publish|publishDraft|publishPackageDrafts)|\bpublishDetailSave|\bpublishSavedItem|\bpublishReviewedDraft|\bsaveAndPublish\w*|\bsaveInPlace)\(|\/publish-drafts[`'"]|\/publish[`'"?]/;

/** Asks with the shared question before it publishes. */
const ASKS = 'asks';
/** A helper that publishes what its caller names; the caller is listed. */
const HELPER = 'helper: publishes the item its caller names';

const DOORS: Record<string, string> = {
  'app-shell/src/console/ai/draftReviewPublish.ts': ASKS,
  'app-shell/src/preview/usePublishAllDrafts.ts': ASKS,
  'app-shell/src/views/studio-design/publicForm/PublicFormsDesigner.tsx': ASKS,
  'app-shell/src/views/studio-design/studioSurfacePublish.ts': ASKS,

  'app-shell/src/views/metadata-admin/detailSaveAtOnce.ts': HELPER,
  'app-shell/src/views/metadata-admin/draftVersionGuard.ts': HELPER,
  'app-shell/src/views/runtime-metadata-persistence.ts': HELPER,
  'app-shell/src/views/studio-design/studioSaveBar.tsx': HELPER,
  'data-objectstack/src/metadata-client.ts': HELPER,

  'app-shell/src/views/setup/publicForms.ts': 'the switch itself: the person turns this one form on, and the page says it takes submissions',
  'app-shell/src/views/metadata-admin/ResourceEditPage.tsx': 'the generic item editor: a form opens in its own (PublicFormsDesigner, registered for `form`)',
  'app-shell/src/views/sync-wizard/createSync.ts': 'refused while the package holds any other draft, and it drafts no form',
  'app-shell/src/views/studio-design/StudioItemDraftStrip.tsx': 'an email template or a translation',

  'app-shell/src/console/ConsoleCreateAppPage.tsx': 'an app',
  'app-shell/src/layout/designModeMenuSave.ts': 'an app or a translation',
  'app-shell/src/layout/designModeObjectSave.ts': 'an object',
  'app-shell/src/views/ReportNewPage.tsx': 'a report',
  'app-shell/src/views/metadata-admin/MetadataListCreateDialog.tsx': 'an object or a flow',
  'app-shell/src/views/metadata-admin/previews/picklistOptionSave.ts': 'a picklist extension',
  'app-shell/src/views/metadata-admin/translationItemWrite.ts': 'a translation',
  'app-shell/src/views/objectExtensionArrangementSave.ts': 'an object extension',
  'app-shell/src/views/objectViewSharedMapping.ts': 'a mapping',
  'app-shell/src/views/objectViewViewSharing.ts': 'a view',
  'app-shell/src/views/reportInPageEdit.ts': 'a report',
  'app-shell/src/views/sharedViewInPlaceEdit.ts': 'a view',
  'app-shell/src/views/setup/permission-sets/permissionSetWrites.ts': 'a permission set',
  'app-shell/src/views/setup/positions/positionWrites.ts': 'a position or its permission set binding',
  'app-shell/src/views/studio-design/AutomationsPillar.tsx': 'a flow',
  'app-shell/src/views/studio-design/DataPillar.tsx': 'an object or an object extension',
  'app-shell/src/views/studio-design/PackageOwdOverviewPanel.tsx': 'an object',
  'app-shell/src/views/studio-design/datasetCreate.tsx': 'a dataset',
  'app-shell/src/views/studio-design/newAppDoor.ts': 'an app',
  'app-shell/src/views/studio-design/objectHooksBuffer.ts': 'a hook',
  'app-shell/src/views/studio-design/pairObjectActions.ts': 'an action',
};

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return /^(__tests__|__fixtures__|node_modules|dist)$/.test(entry.name) ? [] : sources(full);
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec|stories|d)\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const callers = readdirSync(packagesRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((entry) => {
    const src = path.join(packagesRoot, entry.name, 'src');
    try {
      return sources(src);
    } catch {
      return [];
    }
  })
  .map((file) => ({ file: path.relative(packagesRoot, file).split(path.sep).join('/'), text: readFileSync(file, 'utf8') }))
  .filter(({ text }) => PUBLISH_CALL.test(text))
  // Prose that names a call is not a call: only the files the raw text names are read without comments.
  .map(({ file, text }) => ({ file, text: stripComments(text) }))
  .filter(({ text }) => PUBLISH_CALL.test(text));

describe('every publish door is known, and one that can publish a form asks (objectstack#47493)', () => {
  it('lists every file that publishes a draft', () => {
    expect(callers.map(({ file }) => file).sort()).toEqual(Object.keys(DOORS).sort());
  });

  it('a door that asks calls the shared question', () => {
    const asking = callers.filter(({ file }) => DOORS[file] === ASKS);
    expect(asking).toHaveLength(4);
    for (const { file, text } of asking) {
      expect(text, file).toContain('usePublicFormLiveQuestion()');
    }
  });

  it('every other door states a reason', () => {
    for (const [file, how] of Object.entries(DOORS)) expect(how.length, file).toBeGreaterThan(3);
  });
});
