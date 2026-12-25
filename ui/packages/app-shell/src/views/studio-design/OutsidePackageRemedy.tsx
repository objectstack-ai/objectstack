// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44714 — the way out of a refusal about another package's object.
 *
 * The publish gate refuses a list view or a page that shows an object of a
 * package its own package does not declare. The fix is one row in the package's
 * dependencies, so under the refusal's sentence this says whose the object is
 * and opens Edit package with that row filled in (the dialog the object picker
 * opens, objectstack#44767). A person who may not edit the package's
 * information reads who can, in place of a button the server would refuse.
 *
 * The verdict is the server's; nothing here judges it again. Three reads say
 * what the refusal does not carry: the object list (the label, the owning
 * package), the published names in it, and the package list (the names, the
 * manifest the dialog edits). An object they cannot place, one that exists
 * nowhere included, draws nothing: the host's sentence and its Details stand
 * alone.
 *
 * The gate knows published objects only, so it refuses an object that exists
 * only as a draft in the same words, the package's own one included. A
 * dependency does not help there: this says to publish the object first.
 */

import * as React from 'react';
import { useObjectLabel } from '@object-ui/i18n';
import { useCanAuthorMetadata } from '../../hooks/useCanAuthorMetadata.js';
import { t, tFormat } from '../metadata-admin/i18n.js';
import { usePickerLoad } from '../metadata-admin/loadState.js';
import { PackageFormDialog } from '../metadata-admin/PackageFormDialog.js';
import { installedVersionRange } from '../metadata-admin/packageDependencyRange.js';
import {
  isPlatformFixedPackage,
  readPackageLifecycle,
  type PackageLifecycleFacts,
} from '../metadata-admin/packageActions.js';
import { useObjectCatalog } from '../metadata-admin/inspectors/ObjectPicker.js';
import { useMetadataClient } from '../metadata-admin/useMetadata.js';
import type { OutsidePackageUse } from './metadataError.js';
import { fetchListedPackageManifests, type ListedPackageManifest } from './packages-io.js';

/** The window event the package dialogs announce an edit on. */
const PACKAGES_CHANGED_EVENT = 'objectui:packages-changed';

interface PackageRead {
  listed: ReadonlyMap<string, ListedPackageManifest>;
  /** The package's served verdicts; `null` when that read failed. */
  facts: PackageLifecycleFacts | null;
}

/** The package list and `packageId`'s verdicts, read again after a package is edited; the last answer stays meanwhile. */
function usePackageRead(packageId: string): PackageRead | null {
  const [edits, setEdits] = React.useState(0);
  React.useEffect(() => {
    const bump = () => setEdits((n) => n + 1);
    window.addEventListener(PACKAGES_CHANGED_EVENT, bump);
    return () => window.removeEventListener(PACKAGES_CHANGED_EVENT, bump);
  }, []);
  const load = React.useCallback(
    async (): Promise<PackageRead & { packageId: string }> => {
      const [listed, facts] = await Promise.all([
        fetchListedPackageManifests(),
        readPackageLifecycle(packageId).catch(() => null),
      ]);
      return { listed, facts, packageId };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `edits` is the dependency: an edited package is read again
    [packageId, edits],
  );
  const state = usePickerLoad(load);
  const [last, setLast] = React.useState<(PackageRead & { packageId: string }) | null>(null);
  React.useEffect(() => {
    if (state.status === 'loaded') setLast(state.data);
  }, [state]);
  return last?.packageId === packageId ? last : null;
}

/** The names of the published objects, drafts left out. */
function usePublishedObjectNames() {
  const client = useMetadataClient();
  const clientRef = React.useRef(client);
  React.useEffect(() => {
    clientRef.current = client;
  });
  const load = React.useCallback(
    async (): Promise<ReadonlySet<string>> =>
      new Set((await clientRef.current.withPreviewDrafts(false).list<{ name: string }>('object')).map((o) => o.name)),
    [],
  );
  return usePickerLoad(load);
}

function declares(pkg: ListedPackageManifest, id: string): boolean {
  const declared = pkg.manifest.dependencies;
  return !!declared && typeof declared === 'object' && Object.prototype.hasOwnProperty.call(declared, id);
}

export function OutsidePackageRemedy({
  use,
  locale,
}: {
  use: OutsidePackageUse;
  locale: string;
}): React.ReactElement {
  const catalog = useObjectCatalog();
  const published = usePublishedObjectNames();
  const packages = usePackageRead(use.packageId);
  const canAuthor = useCanAuthorMetadata();
  const { packageName } = useObjectLabel();
  const [declaring, setDeclaring] = React.useState<string | null>(null);

  // The dialog has no trigger of its own to give the focus back to. The button
  // that opened it is gone once the dependency is saved, so this block takes it.
  const rootRef = React.useRef<HTMLDivElement>(null);
  const opened = React.useRef(false);
  React.useEffect(() => {
    if (declaring !== null) opened.current = true;
    else if (opened.current) {
      opened.current = false;
      rootRef.current?.focus();
    }
  }, [declaring]);

  const pkg = packages?.listed.get(use.packageId);
  const nameOf = (id: string) => packageName({ id, name: packages?.listed.get(id)?.name });

  // The objects under the package each belongs to, in the refusal's order; one
  // the package may already use is refused because it was never published.
  const byOwner = new Map<string, string[]>();
  const unpublished: string[] = [];
  if (pkg && catalog.status === 'loaded' && (published.status === 'loaded' || published.status === 'error')) {
    for (const object of use.objects) {
      const entry = catalog.data.find((e) => e.name === object);
      const owner = entry?.packageId;
      if (!entry || !owner) continue;
      const label = entry.label ?? entry.name;
      const own = owner === use.packageId;
      if ((own || declares(pkg, owner)) && entry.draft && !(published.status === 'loaded' && published.data.has(object))) {
        // With the published list unread, whether it ever was published is not known: nothing is said.
        if (published.status === 'loaded') unpublished.push(label);
      } else if (!own && packages?.listed.has(owner)) {
        byOwner.set(owner, [...(byOwner.get(owner) ?? []), label]);
      }
    }
  }

  const zh = locale.toLowerCase().startsWith('zh');
  const quoted = (labels: string[]) => labels.map((l) => (zh ? `「${l}」` : `“${l}”`)).join(zh ? '、' : ', ');

  const blocked = !pkg
    ? null
    : !canAuthor
      ? 'engine.studio.refusal.outsidePackageWhoCan'
      : isPlatformFixedPackage(packages?.facts)
        ? 'engine.packages.platformFixedHint'
        : !pkg.writable
          ? 'engine.studio.pkg.readonlyHint'
          : null;
  const owners = [...byOwner];
  const undeclared = pkg ? owners.filter(([owner]) => !declares(pkg, owner)) : [];

  return (
    // Mounted empty and filled when the reads answer, so the lines are announced.
    <div ref={rootRef} tabIndex={-1} role="status" data-testid="studio-refusal-outside" className="outline-none">
      {pkg &&
        owners.map(([owner, labels]) => {
          const done = declares(pkg, owner);
          return (
            <div key={owner} data-outside-package={owner} className="mt-1.5 flex flex-wrap items-start gap-x-2 gap-y-1.5">
              <p className="min-w-0 flex-1 basis-56 text-foreground">
                {done
                  ? tFormat('engine.studio.refusal.outsidePackageDeclared', locale, {
                      package: nameOf(pkg.id),
                      owner: nameOf(owner),
                    })
                  : tFormat('engine.studio.refusal.outsidePackageUse', locale, {
                      objects: quoted(labels),
                      owner: nameOf(owner),
                      package: nameOf(pkg.id),
                    })}
              </p>
              {!done && !blocked && (
                <button
                  type="button"
                  onClick={() => setDeclaring(owner)}
                  className="shrink-0 rounded border border-destructive/40 px-1.5 py-0.5 font-medium hover:bg-destructive/10"
                >
                  {t('engine.inspector.objectPicker.declareDependency', locale)}
                </button>
              )}
            </div>
          );
        })}
      {unpublished.length > 0 && (
        <p className="mt-1.5 text-foreground">
          {tFormat('engine.studio.refusal.outsidePackageUnpublished', locale, { objects: quoted(unpublished) })}
        </p>
      )}
      {blocked && undeclared.length > 0 && <p className="mt-1 text-foreground">{t(blocked, locale)}</p>}
      {declaring !== null && pkg && packages && (
        <PackageFormDialog
          mode="edit"
          open
          onOpenChange={(next) => {
            if (!next) setDeclaring(null);
          }}
          manifest={pkg.manifest}
          dependency={{
            id: declaring,
            range: installedVersionRange(packages.listed.get(declaring)?.manifest.version),
          }}
          installed={packages.listed}
          onSaved={() => setDeclaring(null)}
        />
      )}
    </div>
  );
}
