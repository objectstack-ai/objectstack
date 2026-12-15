// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: the new / edit position dialog (mockup `newPos`,
 * `editPos`).
 *
 * New: name, description, the permission sets to start with, whether holders
 * may delegate it, and the system name, generated from the name and folded
 * away (it cannot change after creation). Where it lands (ADR-0146 D3 as
 * amended 2026-12-09): in the organization customization package, without the
 * ask, when the server lists that package writable for this caller. Until the
 * deployment has it, the create asks for a package as every Setup create does
 * today (`usePackageCreateAsk`, ADR-0084's amendment of 2026-11-26), and the
 * "saved in Organization customization" line is not shown, because it would
 * not be true.
 *
 * Edit: name, description and delegation, read when the dialog opens from the
 * position as authored (`readPositionForWrite`: the published item as
 * stored, ⛔ never the served, translated item) and written back over that
 * read, pinned to the versions it read. A draft pending from elsewhere is not
 * edited over: the dialog says so and cannot save. A concurrent edit re-reads
 * and re-seeds the fields.
 *
 * The system name `new` is refused: `position/new` is the create address.
 */

import * as React from 'react';
import {
  Button,
  Checkbox,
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
import { usePackageCreateAsk } from '../../metadata-admin/PackageCreateAsk.js';
import { fill, positionsCopy, usePositionsCopy, type PositionsCopyKey } from './positionsCopy.js';
import {
  NEW_POSITION_SEGMENT,
  ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
  generatedPositionName,
  isValidPositionName,
  type ServedPosition,
} from './positionsModel.js';
import { SourceBadge, usePositionSourceOf, usePositionsContext } from './positionsUi.js';
import {
  draftUnreadableSentence,
  isWriteConflict,
  readPositionForWrite,
  refusalSentence,
  writePositionLive,
  type PositionForWrite,
} from './positionWrites.js';

export type PositionFormDialogProps =
  | { mode: 'create'; onClose: () => void; onCreated: (name: string) => void }
  | { mode: 'edit'; position: ServedPosition; onClose: () => void; onSaved: () => void };

export function PositionFormDialog(props: PositionFormDialogProps): React.ReactElement {
  const { data } = usePositionsContext();
  const { c, locale } = usePositionsCopy();
  const client = useMetadataClient();
  const sourceOf = usePositionSourceOf();
  const { ask, dialog: askDialog } = usePackageCreateAsk();
  const editing = props.mode === 'edit' ? props.position : null;

  const [label, setLabel] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [delegatable, setDelegatable] = React.useState(false);
  // Edit: the authored position the fields are seeded from and the write
  // starts from; `null` while it is read, or when the read was refused.
  const [read, setRead] = React.useState<Extract<PositionForWrite, { kind: 'read' }> | null>(null);
  const [sets, setSets] = React.useState<string[]>([]);
  const [key, setKey] = React.useState('');
  const [keyTouched, setKeyTouched] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  // Lazy initialiser: drawn once per dialog, never during a later render.
  const [randomStem] = React.useState(() => Math.random());

  const generatedKey = generatedPositionName(label, () => randomStem);
  const effectiveKey = keyTouched ? key : generatedKey;
  const orgPackage = data.packages?.get(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID);
  const landsInOrgPackage = !!orgPackage?.writable;
  // The sets a new position may start with: every set but the platform's.
  const candidates = data.sets.filter((s) => sourceOf.set(s).kind !== 'platform');

  const close = () => {
    if (!busy) props.onClose();
  };

  const editingName = editing?.name;
  const editingPackage = editing && typeof editing._packageId === 'string' ? editing._packageId : null;
  // Bumped to read the position again (after a concurrent edit).
  const [readRound, setReadRound] = React.useState(0);
  // The client the dialog opened with: a memoised identity is never an effect key (ui/AGENTS.md #10).
  const [readClient] = React.useState(client);

  // Edit: read the position as authored and seed the fields from it, keyed on
  // the primitives the read takes (ui/AGENTS.md #10). A failed read is said,
  // and the dialog cannot save.
  React.useEffect(() => {
    if (!editingName) return;
    let current = true;
    const say = (key: PositionsCopyKey, values: Record<string, string> = {}) => fill(positionsCopy(locale)[key], values);
    void (async () => {
      let sentence: string;
      try {
        const answer = await readPositionForWrite(readClient, editingName, editingPackage);
        if (!current) return;
        if (answer.kind === 'read') {
          setRead(answer);
          setLabel(typeof answer.body.label === 'string' ? answer.body.label : '');
          setDescription(typeof answer.body.description === 'string' ? answer.body.description : '');
          setDelegatable(answer.body.delegatable === true);
          return;
        }
        sentence =
          answer.kind === 'not-found'
            ? say('page.notFound', { name: editingName })
            : answer.kind === 'pending-draft'
              ? say('write.pendingDraft')
              : draftUnreadableSentence(answer.error, say);
      } catch (err) {
        if (!current) return;
        sentence = say('write.failed', { reason: refusalSentence(err) });
      }
      setError(sentence);
    })();
    return () => {
      current = false;
    };
  }, [readClient, editingName, editingPackage, locale, readRound]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!label.trim()) {
      setError(c('form.nameRequired'));
      return;
    }
    setBusy(true);
    try {
      if (props.mode === 'create') {
        if (!isValidPositionName(effectiveKey)) {
          setError(c(effectiveKey === NEW_POSITION_SEGMENT ? 'form.keyReserved' : 'form.keyInvalid', { key: effectiveKey }));
          return;
        }
        const packageId = landsInOrgPackage
          ? ORGANIZATION_CUSTOMIZATION_PACKAGE_ID
          : await ask({ typeLabel: c('list.colPosition') });
        if (!packageId) return;
        const body: Record<string, unknown> = {
          name: effectiveKey,
          label: label.trim(),
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(sets.length > 0 ? { permissionSets: sets } : {}),
          ...(delegatable ? { delegatable: true } : {}),
        };
        const outcome = await writePositionLive(client, { name: effectiveKey, packageId, body, create: true });
        if (outcome.kind === 'refused') {
          setError(c('write.failed', { reason: refusalSentence(outcome.error) }));
          return;
        }
        toast.success(c('form.created'));
        await data.refresh();
        props.onCreated(effectiveKey);
        return;
      }
      const position = props.position;
      if (!read) return;
      const body: Record<string, unknown> = { ...read.body, label: label.trim() };
      if (description.trim()) body.description = description.trim();
      else delete body.description;
      if (delegatable) body.delegatable = true;
      else delete body.delegatable;
      const outcome = await writePositionLive(client, {
        name: position.name,
        packageId: editingPackage,
        body,
        pin: read.pin,
        draftPin: read.draftPin,
      });
      if (outcome.kind === 'refused') {
        if (isWriteConflict(outcome.error)) {
          await data.refresh();
          // Read again: the fields are re-seeded from what the other writer left.
          setRead(null);
          setReadRound((n) => n + 1);
          setError(c('write.conflict'));
        } else {
          setError(c('write.failed', { reason: refusalSentence(outcome.error) }));
        }
        return;
      }
      toast.success(c('form.saved'));
      await data.refresh();
      props.onSaved();
    } catch (err) {
      setError(c('write.failed', { reason: refusalSentence(err) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && close()}>
        <DialogContent className="sm:max-w-lg" data-testid="position-form-dialog">
          <form onSubmit={submit} className="space-y-3">
            <DialogHeader>
              <DialogTitle>{c(props.mode === 'create' ? 'form.newTitle' : 'form.editTitle')}</DialogTitle>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="position-form-label">{c('form.name')}</Label>
              <Input
                id="position-form-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={c('form.namePlaceholder')}
                autoFocus
                data-testid="position-form-label"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="position-form-description">{c('form.description')}</Label>
              <Input
                id="position-form-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={c('form.descriptionPlaceholder')}
                data-testid="position-form-description"
              />
            </div>
            {props.mode === 'create' && candidates.length > 0 && (
              <div className="space-y-1.5">
                <Label>{c('form.sets')}</Label>
                <div className="max-h-40 space-y-1 overflow-auto rounded-md border p-2" data-testid="position-form-sets">
                  {candidates.map((s) => (
                    <label key={s.name} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={sets.includes(s.name)}
                        onCheckedChange={(checked) =>
                          setSets((prev) => (checked ? [...prev, s.name] : prev.filter((n) => n !== s.name)))
                        }
                      />
                      <span>{s.label || s.name}</span>
                      <SourceBadge source={sourceOf.set(s)} />
                    </label>
                  ))}
                </div>
              </div>
            )}
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                checked={delegatable}
                onCheckedChange={(checked) => setDelegatable(checked === true)}
                data-testid="position-form-delegatable"
                className="mt-0.5"
              />
              <span>{c('form.delegatable')}</span>
            </label>
            {props.mode === 'create' && (
              <details className="text-xs" data-testid="position-form-key">
                <summary className="cursor-pointer text-muted-foreground">{c('form.key', { key: effectiveKey })}</summary>
                <Input
                  className="mt-1.5 font-mono"
                  value={effectiveKey}
                  onChange={(e) => {
                    setKeyTouched(true);
                    setKey(e.target.value);
                  }}
                  aria-label={c('form.key', { key: '' })}
                />
                <p className="mt-1 text-muted-foreground">{c('form.keyHint')}</p>
              </details>
            )}
            {props.mode === 'create' && landsInOrgPackage && (
              <p className="text-xs text-muted-foreground" data-testid="position-form-where">
                {c('form.where')}
              </p>
            )}
            {error && (
              <p className="text-sm text-destructive" role="alert" data-testid="position-form-error">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close} disabled={busy}>
                {c('form.cancel')}
              </Button>
              <Button type="submit" disabled={busy || (props.mode === 'edit' && !read)} data-testid="position-form-submit">
                {busy ? c('write.working') : c(props.mode === 'create' ? 'form.create' : 'form.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {askDialog}
    </>
  );
}
