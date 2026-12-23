// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The "Clone to customize" dialog for a permission set (objectui#7611, PR-4):
 * it asks for the copy's new machine name and label, sends them through
 * {@link clonePermissionSet} (the server's clone door — see
 * `permission-set-clone.ts` for the door and what it decides), and shows a
 * refusal in the server's own words.
 *
 * objectstack#32537 — a name more than one package holds is cloned from the
 * `sourcePackage` the host holds; a host that holds none is refused naming
 * every holder, and the dialog shows that refusal as a pick
 * (`PermissionSetHolderPick.tsx`): choosing a holder sends the clone again
 * from that holder's set. ⛔ Nothing is chosen by order.
 *
 * objectstack#38174 (ADR-0070 D1) — a copy with no package to land in is
 * refused `422 WRITABLE_PACKAGE_REQUIRED`. The dialog shows that refusal in
 * the server's words with one button per package the administrator can write
 * (the package list's own `writable` verdict), and choosing one sends the
 * clone again with that package as the body's `package`. ⛔ Nothing is chosen
 * for the administrator, and with no writable package the server's sentence
 * (which says to create one) stands alone.
 *
 * objectstack#40333 (ruling 7867403089, Q2 A) — in that pick a package whose
 * served row restricts the types it takes (`admittedTypes`: the organization
 * customization package 「组织定制」) is offered only where it takes a
 * permission set, and first; the rest follow by id.
 */

import * as React from 'react';
import { Loader2 } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@object-ui/components';
import { t as translate, tFormat } from './i18n.js';
import {
  clonePermissionSet,
  PermissionSetLandingRequired,
  type PermissionSetCloned,
} from './permission-set-clone.js';
import {
  candidatePackage,
  PermissionSetHolderConflict,
  type PermissionSetHolderCandidate,
} from './permission-set-holder.js';
import { PermissionSetHolderPick } from './PermissionSetHolderPick.js';
import { useWritablePackageIds } from './studioListSource.js';
import { fetchListedPackageSummaries } from '../studio-design/packageSummaryRead.js';
import { emitMetadataRefresh } from '../../assistant/assistantBus.js';

/**
 * objectstack#40333 — the served `admittedTypes` of every listed package that
 * restricts its types, read once the landing pick is shown. `null` until read,
 * and when the read fails: the pick then orders by id alone.
 */
function useRestrictedPackageTypes(enabled: boolean): ReadonlyMap<string, readonly string[]> | null {
  const [answer, setAnswer] = React.useState<ReadonlyMap<string, readonly string[]> | null>(null);
  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetchListedPackageSummaries().then(
      (manifests) => {
        if (cancelled) return;
        const restricted = new Map<string, readonly string[]>();
        for (const listed of manifests.values()) if (listed.admittedTypes) restricted.set(listed.id, listed.admittedTypes);
        setAnswer(restricted);
      },
      () => {
        if (!cancelled) setAnswer(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return enabled ? answer : null;
}

/** The landing pick's ids: a package that restricts its types, only where it takes `permission`, first; the rest by id. */
export function permissionSetLandingOrder(
  writableIds: Iterable<string>,
  restricted: ReadonlyMap<string, readonly string[]> | null,
): string[] {
  const ids = [...writableIds].sort();
  if (!restricted) return ids;
  const admitting = ids.filter((id) => restricted.get(id)?.includes('permission'));
  return [...admitting, ...ids.filter((id) => !restricted.has(id))];
}

export interface PermissionSetCloneDialogProps {
  /** Machine name of the set being copied. */
  source: string;
  /**
   * The package whose set of that name is copied, where the host holds one and
   * the name alone does not address it (`permission-set-holder.ts`). Absent:
   * the name alone, as before.
   */
  sourcePackage?: string;
  locale: string;
  /** Closes the dialog (Cancel, Escape, the overlay). */
  onClose: () => void;
  /** The server accepted the clone. */
  onCloned: (cloned: PermissionSetCloned) => void;
}

/**
 * The dialog. Mounted only while open, so every opening starts empty. Both
 * fields are required; the name rule itself is the server's (its `400` names
 * it), never a second copy of it here.
 */
export function PermissionSetCloneDialog({ source, sourcePackage, locale, onClose, onCloned }: PermissionSetCloneDialogProps) {
  const t = (k: string) => translate(k, locale);
  const [name, setName] = React.useState('');
  const [label, setLabel] = React.useState('');
  /**
   * objectstack#41215 — the copy's description, in the administrator's own
   * words. Always sent: left empty, the copy carries none, so a copy never
   * shows the source's sentence in another language (its translation is keyed
   * on the source's name, which the copy does not have).
   */
  const [description, setDescription] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  /** The server's refusal, verbatim. */
  const [refusal, setRefusal] = React.useState<string | null>(null);
  /** A refusal naming the name's holders, shown as a pick in place of {@link refusal}. */
  const [conflict, setConflict] = React.useState<PermissionSetHolderConflict | null>(null);
  /** A refusal for want of a package to land in, shown with a pick of the writable packages. */
  const [landing, setLanding] = React.useState<PermissionSetLandingRequired | null>(null);
  /** The source package the last request named, so a landing pick re-sends the same source. */
  const lastSource = React.useRef<string | undefined>(sourcePackage);
  const writable = useWritablePackageIds(landing !== null);
  const restricted = useRestrictedPackageTypes(landing !== null);
  const ready = name.trim() !== '' && label.trim() !== '';

  /**
   * Send the clone of `fromPackage`'s set — none names the set by its name
   * alone — saved in `intoPackage` when one was picked.
   */
  async function submit(fromPackage: string | undefined, intoPackage?: string) {
    if (!ready || busy) return;
    lastSource.current = fromPackage;
    setBusy(true);
    setRefusal(null);
    setConflict(null);
    setLanding(null);
    try {
      const cloned = await clonePermissionSet(
        source,
        { name: name.trim(), label: label.trim(), description: description.trim() },
        (status) => tFormat('perm.clone.failedHttp', locale, { status }),
        fromPackage,
        intoPackage,
      );
      // objectstack#43258 — the copy is live: Studio's menu counts it.
      emitMetadataRefresh();
      onCloned(cloned);
    } catch (err: unknown) {
      if (err instanceof PermissionSetHolderConflict) setConflict(err);
      else if (err instanceof PermissionSetLandingRequired) setLanding(err);
      else setRefusal(err instanceof Error && err.message ? err.message : t('perm.clone.failed'));
      setBusy(false);
    }
  }

  const pick = (candidate: PermissionSetHolderCandidate) => void submit(candidatePackage(candidate));
  const land = (packageId: string) => void submit(lastSource.current, packageId);
  const landingIds = writable.status === 'read' ? permissionSetLandingOrder(writable.ids, restricted) : [];

  return (
    <Dialog open onOpenChange={(open: boolean) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('perm.clone.dialogTitle')}</DialogTitle>
          <DialogDescription>{tFormat('perm.clone.dialogBody', locale, { name: source })}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(sourcePackage);
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="perm-clone-name">{t('perm.clone.name')}</Label>
            <Input
              id="perm-clone-name"
              value={name}
              disabled={busy}
              onChange={(e) => {
                setName(e.target.value);
                setRefusal(null);
                setConflict(null);
                setLanding(null);
              }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="perm-clone-label">{t('perm.clone.label')}</Label>
            <Input
              id="perm-clone-label"
              value={label}
              disabled={busy}
              onChange={(e) => {
                setLabel(e.target.value);
                setRefusal(null);
                setConflict(null);
                setLanding(null);
              }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="perm-clone-description">{t('perm.clone.description')}</Label>
            <Input
              id="perm-clone-description"
              value={description}
              disabled={busy}
              placeholder={t('perm.clone.descriptionHint')}
              onChange={(e) => setDescription(e.target.value)}
              data-testid="perm-clone-description"
            />
          </div>
          {refusal !== null && (
            <p role="alert" className="text-sm text-destructive">
              {refusal}
            </p>
          )}
          {conflict !== null && <PermissionSetHolderPick conflict={conflict} locale={locale} busy={busy} onPick={pick} />}
          {landing !== null && (
            <div role="group" data-testid="perm-clone-landing-pick" className="space-y-2 rounded-md border p-3 text-sm">
              <p role="alert" className="text-destructive">
                {landing.message}
              </p>
              {landingIds.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {landingIds.map((id) => (
                    <Button
                      key={id}
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => land(id)}
                      data-testid={`perm-clone-landing-${id}`}
                    >
                      {tFormat('perm.holder.pick.package', locale, { package: id })}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              {t('engine.cancel')}
            </Button>
            <Button type="submit" disabled={!ready || busy}>
              {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              {t('perm.clone.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
