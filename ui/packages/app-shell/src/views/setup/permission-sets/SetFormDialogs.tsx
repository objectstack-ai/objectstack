// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → permission sets: the new-set and edit-set dialogs (mockup
 * `newSet`, `editSet`).
 *
 * New: name, description, the starting point — blank, or a copy of any set
 * ("New similar" and "New from this template" open it with that set chosen) —
 * and the system name, generated and folded away.
 *
 *  - A blank set is created through the draft door, create-only, then
 *    published (`writeSetLive`).
 *  - A copy goes through the server's clone door with the administrator's own
 *    description (objectstack#41215), never a copy made here: which facets a
 *    copy carries is the server's one declaration.
 *  - Where it lands (ADR-0146 D3 as amended 2026-12-09, objectstack#40333):
 *    the organization customization package 「组织定制」, a blank set and a
 *    copy alike (ruling 7794435020: a copy made in Setup always lands there),
 *    without the package ask, said in one line before the save. Until the
 *    deployment has the package, the save asks its ensure door first
 *    (`organizationCustomizationLanding`), which creates it; a refused ensure
 *    or a read-only package is said in the form, and nothing is written.
 *
 * Edit: name and description, written over the definition as stored, pinned
 * to the published version read when the dialog saves.
 *
 * Both publish the whole definition, so a hierarchy record depth the set
 * already holds is refused where the deployment does not enforce it, whatever
 * was edited: each says so in the reader's language (objectstack#42658).
 */

import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@object-ui/components';
import { toast } from 'sonner';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { clonePermissionSet } from '../../metadata-admin/permission-set-clone.js';
import { organizationCustomizationLanding } from '../../studio-design/packages-io.js';
import { refusalSentence, isWriteConflict } from '../positions/positionWrites.js';
import { ORGANIZATION_CUSTOMIZATION_PACKAGE_ID } from '../positions/positionsModel.js';
import { refusedForHierarchyScope, usePermissionSetsCopy } from './permissionSetsCopy.js';
import {
  generatedSetName,
  isValidSetName,
  permissionSetLabelOf,
  type ServedPermissionSetUsage,
} from './permissionSetsModel.js';
import { usePermissionSetsContext } from './permissionSetsUi.js';
import { readSetForWrite, writeSetLive } from './permissionSetWrites.js';

function packageOf(set: ServedPermissionSetUsage): string | undefined {
  return typeof set._packageId === 'string' && set._packageId !== '' ? set._packageId : undefined;
}

export function NewSetDialog({
  from,
  onClose,
  onCreated,
}: {
  /** The set to start from ("New similar"); absent: blank. */
  from?: string;
  onClose: () => void;
  onCreated: (name: string) => void;
}): React.ReactElement {
  const { data } = usePermissionSetsContext();
  const { c } = usePermissionSetsCopy();
  const client = useMetadataClient();
  const source = from ? data.sets.find((s) => s.name === from) : undefined;

  const [label, setLabel] = React.useState(source ? c('new.nameSuffix', { label: permissionSetLabelOf(source) }) : '');
  const [description, setDescription] = React.useState('');
  const [start, setStart] = React.useState(source?.name ?? '');
  const [key, setKey] = React.useState('');
  const [keyTouched, setKeyTouched] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [randomStem] = React.useState(() => Math.random());

  const generatedKey = generatedSetName(label, () => randomStem);
  const effectiveKey = keyTouched ? key : generatedKey;

  const close = () => {
    if (!busy) onClose();
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!label.trim()) {
      setError(c('new.nameRequired'));
      return;
    }
    if (!isValidSetName(effectiveKey)) {
      setError(c('write.failed', { reason: effectiveKey }));
      return;
    }
    const startSet = start ? data.sets.find((s) => s.name === start) : undefined;
    setBusy(true);
    try {
      const landing = await organizationCustomizationLanding(data.packages?.get(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID));
      if (landing.kind !== 'package') {
        setError(landing.kind === 'read-only' ? c('new.whereReadOnly') : c('new.whereRefused', { reason: landing.message }));
        return;
      }
      const packageId = landing.packageId;
      if (startSet) {
        await clonePermissionSet(
          startSet.name,
          { name: effectiveKey, label: label.trim(), description: description.trim() },
          (status) => c('write.failed', { reason: String(status) }),
          packageOf(startSet),
          packageId,
        );
      } else {
        const outcome = await writeSetLive(client, {
          name: effectiveKey,
          packageId,
          create: true,
          body: {
            name: effectiveKey,
            label: label.trim(),
            ...(description.trim() ? { description: description.trim() } : {}),
            objects: {},
          },
        });
        if (outcome.kind === 'refused') {
          setError(c('write.failed', { reason: refusalSentence(outcome.error) }));
          return;
        }
      }
      toast.success(c('new.created', { label: label.trim() }));
      await data.refresh();
      onCreated(effectiveKey);
    } catch (err) {
      setError(
        startSet && refusedForHierarchyScope(err)
          ? c('new.scopeNotEnforced', { set: permissionSetLabelOf(startSet) })
          : c('write.failed', { reason: refusalSentence(err) }),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-lg" data-testid="permission-set-new-dialog">
        <form onSubmit={submit} className="space-y-3">
          <DialogHeader className="px-6 sm:ps-0">
            <DialogTitle>{c('new.title')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="permission-set-new-label">{c('new.name')}</Label>
            <Input
              id="permission-set-new-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={c('new.namePlaceholder')}
              autoFocus
              data-testid="permission-set-new-label"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="permission-set-new-description">{c('new.description')}</Label>
            <Input
              id="permission-set-new-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              data-testid="permission-set-new-description"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="permission-set-new-start">{c('new.start')}</Label>
            <select
              id="permission-set-new-start"
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              data-testid="permission-set-new-start"
            >
              <option value="">{c('new.blank')}</option>
              {data.sets.map((s) => (
                <option key={`${packageOf(s) ?? ''}:${s.name}`} value={s.name}>
                  {c('new.copyOf', { label: permissionSetLabelOf(s) })}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">{c('new.copyHint')}</p>
          </div>
          <details className="text-xs" data-testid="permission-set-new-key">
            <summary className="cursor-pointer text-muted-foreground">{c('new.systemName', { key: effectiveKey })}</summary>
            <Input
              className="mt-1.5 font-mono"
              value={effectiveKey}
              onChange={(e) => {
                setKeyTouched(true);
                setKey(e.target.value);
              }}
              aria-label={c('new.systemName', { key: '' })}
            />
            <p className="mt-1 text-muted-foreground">{c('new.systemNameHint')}</p>
          </details>
          <p className="text-xs text-muted-foreground" data-testid="permission-set-new-where">
            {c('new.where')}
          </p>
          {error && (
            <p className="text-sm text-destructive" role="alert" data-testid="permission-set-new-error">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={busy}>
              {c('new.cancel')}
            </Button>
            <Button type="submit" disabled={busy} data-testid="permission-set-new-submit">
              {busy ? c('write.working') : c('new.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function EditSetDialog({
  set,
  onClose,
}: {
  set: ServedPermissionSetUsage;
  onClose: () => void;
}): React.ReactElement {
  const { data } = usePermissionSetsContext();
  const { c } = usePermissionSetsCopy();
  const client = useMetadataClient();
  const [seed] = React.useState(() => ({
    label: permissionSetLabelOf(set),
    description: typeof set.description === 'string' ? set.description : '',
  }));
  const [label, setLabel] = React.useState(seed.label);
  const [description, setDescription] = React.useState(seed.description);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!label.trim()) {
      setError(c('new.nameRequired'));
      return;
    }
    setBusy(true);
    try {
      const packageId = packageOf(set) ?? null;
      const read = await readSetForWrite(client, set.name, packageId);
      if (!read) {
        setError(c('page.notFound', { name: set.name }));
        return;
      }
      if (read.pendingDraft) {
        setError(c('save.pendingDraft'));
        return;
      }
      // Only what the person changed: the fields were seeded from the served
      // (translated) set, so an untouched field keeps the author's own text.
      const body: Record<string, unknown> = { ...read.body };
      if (label.trim() !== seed.label.trim()) body.label = label.trim();
      if (description.trim() !== seed.description.trim()) {
        if (description.trim()) body.description = description.trim();
        else delete body.description;
      }
      const outcome = await writeSetLive(client, { name: set.name, packageId, body, pin: read.pin });
      if (outcome.kind === 'refused') {
        if (isWriteConflict(outcome.error)) {
          await data.refresh();
          setError(c('save.conflict'));
        } else if (refusedForHierarchyScope(outcome.error)) {
          setError(c('edit.scopeNotEnforced', { set: permissionSetLabelOf(set) }));
        } else {
          setError(c('write.failed', { reason: refusalSentence(outcome.error) }));
        }
        return;
      }
      toast.success(c('save.saved'));
      await data.refresh();
      onClose();
    } catch (err) {
      setError(c('write.failed', { reason: refusalSentence(err) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="permission-set-edit-dialog">
        <form onSubmit={submit} className="space-y-3">
          <DialogHeader className="px-6 sm:ps-0">
            <DialogTitle>{c('edit.title')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="permission-set-edit-label">{c('new.name')}</Label>
            <Input id="permission-set-edit-label" value={label} onChange={(e) => setLabel(e.target.value)} autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="permission-set-edit-description">{c('new.description')}</Label>
            <Input id="permission-set-edit-description" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {c('new.cancel')}
            </Button>
            <Button type="submit" disabled={busy} data-testid="permission-set-edit-submit">
              {busy ? c('write.working') : c('edit.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
