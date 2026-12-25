// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44990] The stored forms the protocol-19 switch would misplace because the
 * installed app they belong to could not be read.
 *
 * The switch places a stored form by the packages it knows, and it is recorded
 * once. With the app unread, these answers are not the ones the app would give:
 *
 *  - a package-less row over a name the app ships would become the
 *    environment's own form, or go into the package of a loaded app that ships
 *    the name too, by a move or by a fold behind a form already kept there;
 *  - a row bound to the app, or to its `.custom` package, stands at a package
 *    this boot does not know: it would be written there as if the environment
 *    owned that package, or fail the run after a clean preview;
 *  - a record form that only an action of the app opens would be removed as an
 *    internal one, and which actions the app brings is read once it loads;
 *  - where the record itself cannot be read, any of the names may be one the app
 *    ships. Even a row bound to a loaded app then waits for the app: with two
 *    packages that ship the name the switch holds it, and with one it moves it.
 *
 * Only those forms hold the switch. A protocol-19 server does not start until the
 * switch is recorded, so refusing it for every unread app would leave such a
 * deployment without a server. A form the switch changes no row for is not held:
 * nothing is lost, and a run after the app loads moves what the app adds. The
 * names come from the install record on disk: it is refused for its protocol range
 * or by the engine, and still says what the app ships.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { InstalledPackageNotRead } from '@objectstack/cloud-connection';
import type { StoredFormAddressPlan, StoredFormCensus } from '@objectstack/metadata-protocol';
import { projectViewForms } from '@objectstack/spec/ui';
import { bindingOwner, installedPackagesOf, packagesNotKnownHere, type PackageKnowingStack } from './installed-packages-reading.js';

/**
 * One stored form the switch would change, and the unread app it belongs
 * to, as `os migrate protocol --json` and `os migrate stored-forms --json` list it:
 *
 *  - `package`, `version` and `file`: the app's, by its install record;
 *  - `package` alone: the row is bound to it, and no install record names it;
 *  - `file` alone: the record there cannot be read, so the form may be its app's;
 *  - none of them: the form would be removed, and an unread app may open it.
 */
export interface FormOfUnreadPackage {
  form: string;
  package: string | null;
  version: string | null;
  /** The install record, in the ledger directory. */
  file: string | null;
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

/** The package ids of a manifest: its own, and a bundle's members'. */
function idsOfManifest(manifest: unknown): unknown[] {
  if (typeof manifest !== 'object' || manifest === null) return [];
  const { id, packages } = manifest as { id?: unknown; packages?: unknown };
  return [id, ...listOf(packages).flatMap((member) => idsOfManifest((member as { manifest?: unknown } | null)?.manifest))];
}

/** Whether the switch writes or takes a row for this plan: a kept form too, where rows fold into it or it carries a withdrawal. */
export const planChangesRows = (plan: StoredFormAddressPlan): boolean => plan.outcome === 'move' || plan.outcome === 'remove'
  || (plan.outcome === 'keep' && (plan.carries !== undefined || plan.behind.length > 0));

/** The stored forms that hold the switch while an installed app is unread. Empty when every installed app was read. */
export async function formsOfUnreadPackages(
  stack: PackageKnowingStack & { readonly composition: Parameters<typeof installedPackagesOf>[0] },
  census: Pick<StoredFormCensus, 'forms'>,
): Promise<FormOfUnreadPackage[]> {
  const reading = installedPackagesOf(stack.composition);
  const changing = census.forms.filter(planChangesRows);
  if (reading === null || reading.notRead.length === 0 || changing.length === 0) return [];

  const unreadable = reading.notRead.find((pkg) => pkg.id === null);
  /** The unread package of an id: a record's own, or a member of its bundle. */
  const byId = new Map<string, InstalledPackageNotRead>();
  const shippedBy = new Map<string, InstalledPackageNotRead>();
  const note = (map: Map<string, InstalledPackageNotRead>, key: unknown, pkg: InstalledPackageNotRead): void => {
    if (typeof key === 'string' && !map.has(key)) map.set(key, pkg);
  };
  for (const pkg of reading.notRead) {
    if (pkg.id === null) continue;
    // Parsed once already by the reading, which is where its id is from.
    const { manifest } = JSON.parse(readFileSync(join(reading.ledger, pkg.file), 'utf8')) as { manifest?: unknown };
    for (const id of [pkg.id, ...idsOfManifest(manifest)]) note(byId, id, pkg);
    for (const form of formNamesOfManifest(manifest)) note(shippedBy, form, pkg);
  }
  const unknown = await packagesNotKnownHere(stack, changing.flatMap(({ address }) => (address.kind === 'environment' ? [] : [address.packageId])));

  const out: FormOfUnreadPackage[] = [];
  for (const { form, address, outcome } of changing) {
    const bound = address.kind === 'environment' ? null : address.packageId;
    const owner = (bound === null ? undefined : byId.get(bindingOwner(bound)))
      ?? shippedBy.get(form);
    if (owner !== undefined) out.push({ form, package: owner.id, version: owner.version, file: owner.file });
    else if (bound !== null && unknown.has(bound)) out.push({ form, package: bindingOwner(bound), version: null, file: null });
    else if (outcome === 'remove') out.push({ form, package: null, version: null, file: null });
    else if (unreadable !== undefined) out.push({ form, package: null, version: null, file: unreadable.file });
  }
  return out;
}

/** Why the switch waits for these forms, and what to do. */
export function formsOfUnreadPackagesText(to: number, forms: readonly FormOfUnreadPackage[]): string {
  const named = forms.map((f) => {
    if (f.package === null && f.file === null) return `'${f.form}', which would be removed and which an action of the app may open`;
    if (f.package === null) return `'${f.form}', which may be of the app recorded in ${f.file}`;
    if (f.file === null) return `'${f.form}', stored for ${f.package}, which is not known here`;
    return `'${f.form}' of ${f.package}${f.version ? `@${f.version}` : ''}`;
  }).join('; ');
  return `The switch to protocol ${to} waits: an installed app could not be read, and ${forms.length} stored form(s) are, or may be, `
    + `its own or opened by it (${named}). Without the app the switch cannot tell where they belong, and what it writes stays once `
    + 'the app loads. Get the app to load first: install its version for this release into a server of this release that runs on '
    + 'an empty database, then run this command again. Or uninstall the app on the release you are running. An install record '
    + `that cannot be read is repaired, or removed. The steps: ${STEPS}`;
}
