// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44990] The stored forms the protocol-19 switch would misplace because the
 * installed app they belong to could not be read.
 *
 * The switch places a stored form by the packages it knows. With the app
 * unread, a row that customizes one of its forms has no package shipping the
 * name, so it would be saved as the environment's own form, and it would stay
 * there once the app loads. A row already in the app's `.custom` package has no
 * base to be ensured over, so the run would fail on it after a preview that said
 * it could switch.
 *
 * Only those forms hold the switch. A protocol-19 server does not start until the
 * switch is recorded, so refusing it for every unread app would leave such a
 * deployment without a server. The names come from the install record on disk: it
 * is refused for its protocol range or by the engine, and still says what the app
 * ships. A record that cannot be read at all names nothing, so any form that would
 * become the environment's own may be its app's: those wait too, and the file is
 * named. With no such form the switch goes on.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { InstalledPackageNotRead } from '@objectstack/cloud-connection';
import type { StoredFormCensus } from '@objectstack/metadata-protocol';
import { customizationBasePackageId } from '@objectstack/spec/kernel';
import { projectViewForms } from '@objectstack/spec/ui';
import { installedPackagesOf } from './installed-packages-reading.js';

/**
 * One stored form the switch would move or remove, and the unread app it belongs
 * to. `package` is `null` where `file` cannot be read: the form may be its app's.
 */
export interface FormOfUnreadPackage {
  form: string;
  package: string | null;
  version: string | null;
  /** The install record, in the ledger directory. */
  file: string;
}

/** Where the steps that get the app to load are written. */
const STEPS = 'https://objectstack.ai/docs/deployment/cli#when-this-release-cannot-load-an-installed-app';

const listOf = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : typeof value === 'object' && value !== null ? Object.values(value) : [];

/** Every form name a manifest ships: its `forms`, and the forms its `views` held before protocol 19. A bundle's members included. */
export function formNamesOfManifest(manifest: unknown): string[] {
  if (typeof manifest !== 'object' || manifest === null) return [];
  const body = manifest as { forms?: unknown; views?: unknown; packages?: unknown };
  const names = listOf(body.forms).map((form) => (form as { name?: unknown } | null)?.name);
  for (const view of listOf(body.views)) names.push(...projectViewForms(view).forms.map((form) => form.name));
  for (const member of listOf(body.packages)) names.push(...formNamesOfManifest((member as { manifest?: unknown } | null)?.manifest));
  return names.filter((name): name is string => typeof name === 'string' && name.length > 0);
}

/** The stored forms that hold the switch while an installed app is unread. Empty when every installed app was read. */
export function formsOfUnreadPackages(
  composition: Parameters<typeof installedPackagesOf>[0],
  census: Pick<StoredFormCensus, 'forms'>,
): FormOfUnreadPackage[] {
  const reading = installedPackagesOf(composition);
  const moving = census.forms.filter((plan) => plan.outcome === 'move' || plan.outcome === 'remove');
  if (reading === null || reading.notRead.length === 0 || moving.length === 0) return [];

  const unreadable = reading.notRead.find((pkg) => pkg.id === null);
  const byId = new Map(reading.notRead.flatMap((pkg) => (pkg.id === null ? [] : [[pkg.id, pkg] as const])));
  const shippedBy = new Map<string, InstalledPackageNotRead>();
  for (const pkg of byId.values()) {
    // Parsed once already by the reading, which is where its id is from.
    const record = JSON.parse(readFileSync(join(reading.ledger, pkg.file), 'utf8')) as { manifest?: unknown };
    for (const form of formNamesOfManifest(record.manifest)) if (!shippedBy.has(form)) shippedBy.set(form, pkg);
  }
  const out: FormOfUnreadPackage[] = [];
  for (const { form, address } of moving) {
    const owner = address.kind === 'environment'
      ? shippedBy.get(form) ?? unreadable
      // A row bound to the app, or to its `.custom` package, whatever the record ships under the name.
      : byId.get(customizationBasePackageId(address.packageId) ?? address.packageId);
    if (owner !== undefined) out.push({ form, package: owner.id, version: owner.version, file: owner.file });
  }
  return out;
}

/** Why the switch waits for these forms, and what to do. */
export function formsOfUnreadPackagesText(to: number, forms: readonly FormOfUnreadPackage[]): string {
  const named = forms.map((f) => (f.package === null
    ? `'${f.form}', which may be of the app recorded in ${f.file}`
    : `'${f.form}' of ${f.package}${f.version ? `@${f.version}` : ''}`)).join('; ');
  return `The switch to protocol ${to} waits: an installed app could not be read, and ${forms.length} stored form(s) are or may be `
    + `its own (${named}). Without the app the switch cannot place them in its customization package, and a form placed `
    + 'elsewhere stays there once the app loads. Get the app to load first: install its version for this release into a '
    + 'server of this release that runs on an empty database with this OS_HOME, then run this command again. '
    + `The steps: ${STEPS}`;
}
