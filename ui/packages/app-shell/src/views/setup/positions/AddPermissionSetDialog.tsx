// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: pick a permission set to add to an own position, or to
 * an app's position adjusted in place (mockup `pick`): a searchable list of
 * the sets the position does not name yet, platform sets left out, each with
 * its source and summary — every package's sets in one search, no package
 * switcher. The write is the caller's; a refusal is shown here in the
 * server's words.
 *
 * And 「添加权限」 (objectstack#41800, S11; mockup `pick`'s 「或者只加单项权限」
 * and the 能做什么 tab): one object, the operations and the record scope,
 * written as the card's two writes in order (`addSinglePermission`): the
 * position's supplemental set 「〈岗位名〉· 补充权限」 (`position_NAME_extra`,
 * one per position, created on the first single permission and extended by
 * every later one), then the `position_extension` entry that adds it. When
 * the second write fails after the first landed, the dialog says the set
 * grants nothing to anyone yet and offers the retry, which is that write
 * alone.
 *
 * The record scopes it offers are the ones an adjustment of an app's set
 * offers (ADR-0168 R12): the hierarchy depths only once discovery says this
 * deployment enforces them, because the publish refuses them otherwise.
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
  RadioGroup,
  RadioGroupItem,
} from '@object-ui/components';
import { AdministratorCapabilityNotice } from '@object-ui/fields';
import { toast } from 'sonner';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { organizationCustomizationLanding } from '../../studio-design/packages-io.js';
import { scopeChoicesOf, setCarriesAdministratorCapability } from '../permission-sets/permissionSetAdjustment.js';
import { refusedForHierarchyScope } from '../permission-sets/permissionSetsCopy.js';
import { useHierarchyScopesEnforced } from '../permission-sets/useHierarchyScopesEnforced.js';
import { usePositionsCopy, type PositionsCopyKey } from './positionsCopy.js';
import {
  ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
  SINGLE_OPS,
  adjustedSetRows,
  delegatesLosingReach,
  distributedSetsOf,
  supplementalSetName,
  type PositionAdjustment,
  type RecordScope,
  type ServedPermissionSet,
  type ServedPosition,
  type SingleOp,
  type SinglePermission,
} from './positionsModel.js';
import {
  useAdjustIo,
  SourceBadge,
  positionLabelOf,
  setLabelOf,
  usePositionSourceOf,
  usePositionsContext,
  useSetSummary,
} from './positionsUi.js';
import {
  addSinglePermission,
  attachSupplementalSet,
  draftUnreadableSentence,
  isWriteConflict,
  refusalSentence,
  type SinglePermissionOutcome,
} from './positionWrites.js';
import { DelegateReachWarning } from './ConfirmWriteDialog.js';
import { singlePermissionObjectOptions } from './singlePermissionObjects.js';

export interface AddPermissionSetDialogProps {
  positionLabel: string;
  /** The sets that may be added, in the order to list them. */
  candidates: readonly ServedPermissionSet[];
  /** The served people count, or `null`. */
  holders: number | null;
  /** Adds the set; answers the refusal sentence, or `null` when it landed. */
  onAdd: (setName: string) => Promise<string | null>;
  onClose: () => void;
  /** An app's position adjusted in place: 「或者只加单项权限」 switches to the single-permission form. */
  onSingle?: () => void;
}

export function AddPermissionSetDialog({ positionLabel, candidates, holders, onAdd, onClose, onSingle }: AddPermissionSetDialogProps) {
  const { c } = usePositionsCopy();
  const sourceOf = usePositionSourceOf();
  const summary = useSetSummary();
  const [query, setQuery] = React.useState('');
  const [picked, setPicked] = React.useState<string>('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const shown = candidates.filter(
    (s) => !q || s.name.toLowerCase().includes(q) || String(s.label ?? '').toLowerCase().includes(q),
  );
  const administrator = candidates.some((s) => s.name === picked && setCarriesAdministratorCapability(s));

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="position-add-set-dialog">
        <DialogHeader className="px-6 sm:ps-0">
          <DialogTitle>{c('pick.title', { position: positionLabel })}</DialogTitle>
        </DialogHeader>
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={c('pick.search')}
          aria-label={c('pick.search')}
          data-testid="position-add-set-search"
        />
        {shown.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">{c('pick.none')}</p>
        ) : (
          <RadioGroup value={picked} onValueChange={setPicked} className="max-h-72 gap-1 overflow-auto">
            {shown.map((s) => (
              <label
                key={s.name}
                className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 hover:bg-muted/50"
                data-testid="position-add-set-option"
                data-set={s.name}
              >
                <RadioGroupItem value={s.name} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {s.label || s.name}
                    <SourceBadge source={sourceOf.set(s)} />
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{summary(s)}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
        )}
        {onSingle && (
          <button
            type="button"
            className="self-start text-sm text-primary hover:underline"
            onClick={onSingle}
            data-testid="position-add-set-single"
          >
            {c('single.pickLink')}
          </button>
        )}
        {administrator && <AdministratorCapabilityNotice />}
        {holders !== null && holders > 0 && <p className="text-xs text-muted-foreground">{c('pick.effect', { count: holders })}</p>}
        {error && (
          <p className="text-sm text-destructive" role="alert" data-testid="position-add-set-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {c('form.cancel')}
          </Button>
          <Button
            disabled={!picked || busy}
            data-testid="position-add-set-confirm"
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const refusal = await onAdd(picked);
                if (refusal === null) onClose();
                else setError(refusal);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? c('write.working') : c('pick.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const OP_COPY: Record<SingleOp, PositionsCopyKey> = {
  read: 'single.op.read',
  create: 'single.op.create',
  edit: 'single.op.edit',
  delete: 'single.op.delete',
  export: 'single.op.export',
};

const SCOPE_COPY: Record<RecordScope, PositionsCopyKey> = {
  own: 'scope.own',
  own_and_reports: 'scope.own_and_reports',
  unit: 'scope.unit',
  unit_and_below: 'scope.unit_and_below',
  company: 'scope.company',
  org: 'scope.org',
};

export interface AddSinglePermissionDialogProps {
  positionLabel: string;
  /** The supplemental set's label, and whether it exists already. */
  setLabel: string;
  setExists: boolean;
  /** The objects to pick from, by label. */
  objects: ReadonlyArray<{ name: string; label: string }>;
  /** Whether this deployment enforces the hierarchy depths; they are not offered otherwise. */
  hierarchyEnforced: boolean;
  /** The delegates the first single permission takes out of reach, when the set is not on the position yet. */
  delegateWarning?: React.ReactNode;
  /** Runs the writes; answers `null` when they landed, else the refusal and, after a partial failure, the retry. */
  onAdd: (grant: SinglePermission) => Promise<null | { refusal: string; retry?: () => Promise<string | null> }>;
  onClose: () => void;
}

/** 「添加权限」: one object, the operations, the record scope (S11). */
export function AddSinglePermissionDialog({
  positionLabel,
  setLabel,
  setExists,
  objects,
  hierarchyEnforced,
  delegateWarning,
  onAdd,
  onClose,
}: AddSinglePermissionDialogProps): React.ReactElement {
  const { c } = usePositionsCopy();
  const [object, setObject] = React.useState('');
  const [ops, setOps] = React.useState<SingleOp[]>(['read']);
  const [pickedScope, setScope] = React.useState<RecordScope | ''>('');
  const scopes = scopeChoicesOf(undefined, hierarchyEnforced);
  // A pick the deployment stopped offering is no pick: the select shows, and the write sends, the object's default.
  const scope = pickedScope !== '' && scopes.includes(pickedScope) ? pickedScope : '';
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [retry, setRetry] = React.useState<(() => Promise<string | null>) | null>(null);
  const toggle = (op: SingleOp, on: boolean) => setOps((prev) => (on ? [...prev.filter((o) => o !== op), op] : prev.filter((o) => o !== op)));

  async function run(action: () => Promise<null | { refusal: string; retry?: () => Promise<string | null> }>) {
    setBusy(true);
    setError(null);
    try {
      const answer = await action();
      if (answer === null) {
        onClose();
        return;
      }
      setError(answer.refusal);
      setRetry(() => answer.retry ?? null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="position-single-dialog">
        <DialogHeader className="px-6 sm:ps-0">
          <DialogTitle>{c('single.title', { position: positionLabel })}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">{c('single.object')}</span>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={object}
              disabled={busy || retry !== null}
              onChange={(e) => setObject(e.target.value)}
              data-testid="position-single-object"
            >
              <option value="">{c('single.objectPick')}</option>
              {objects.map((o) => (
                <option key={o.name} value={o.name}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="space-y-1">
            <legend className="text-xs font-medium text-muted-foreground">{c('single.ops')}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {SINGLE_OPS.map((op) => (
                <label key={op} className="flex items-center gap-1.5">
                  <Checkbox
                    checked={ops.includes(op)}
                    disabled={busy || retry !== null}
                    onCheckedChange={(v) => toggle(op, v === true)}
                    data-testid={`position-single-op-${op}`}
                  />
                  {c(OP_COPY[op])}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">{c('single.scope')}</span>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={scope}
              disabled={busy || retry !== null}
              onChange={(e) => setScope(e.target.value as RecordScope | '')}
              data-testid="position-single-scope"
            >
              <option value="">{c('what.scope.default')}</option>
              {scopes.map((s) => (
                <option key={s} value={s}>
                  {c(SCOPE_COPY[s])}
                </option>
              ))}
            </select>
          </label>
          <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground" data-testid="position-single-where">
            {c(setExists ? 'single.whereExisting' : 'single.where', { set: setLabel })}
          </p>
          {delegateWarning}
        </div>
        {error && (
          <p className="text-sm text-destructive [overflow-wrap:anywhere]" role="alert" data-testid="position-single-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {c('form.cancel')}
          </Button>
          {retry ? (
            <Button disabled={busy} data-testid="position-single-retry" onClick={() => void run(async () => {
              const refusal = await retry();
              return refusal === null ? null : { refusal, retry };
            })}>
              {busy ? c('write.working') : c('single.retry')}
            </Button>
          ) : (
            <Button
              disabled={busy}
              data-testid="position-single-confirm"
              onClick={() => {
                if (!object || ops.length === 0) {
                  setError(c('single.required'));
                  return;
                }
                void run(() => onAdd({ object, ops, scope: scope || null }));
              }}
            >
              {busy ? c('write.working') : c('single.confirm')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The sentence a single-permission outcome other than success says. The
 * publish judges the whole supplemental set, so a hierarchy depth stored while
 * the deployment enforced it refuses every later single permission: that
 * refusal carries no sentence for the person, so it is worded here.
 */
export function singleRefusal(
  outcome: Exclude<SinglePermissionOutcome, { kind: 'published' }>,
  setLabel: string,
  c: ReturnType<typeof usePositionsCopy>['c'],
): string {
  if (outcome.kind === 'set-pending-draft') return c('single.pendingDraft');
  if (outcome.kind === 'set-refused' && refusedForHierarchyScope(outcome.error)) return c('single.scopeNotEnforced', { set: setLabel });
  // objectstack#44076 — a colleague's write in between is said in the reader's words, never the server's pin sentence.
  if (outcome.kind === 'set-refused' && isWriteConflict(outcome.error)) return c('single.conflict');
  if (outcome.kind === 'set-refused') return c('write.failed', { reason: refusalSentence(outcome.error) });
  const inner = outcome.outcome;
  const reason =
    inner.kind === 'pending-draft'
      ? c('write.pendingDraft')
      : inner.kind === 'draft-unreadable'
        ? draftUnreadableSentence(inner.error, c)
        : isWriteConflict(inner.error)
          ? c('write.conflict')
          : refusalSentence(inner.error);
  return c('single.partial', { set: setLabel, reason });
}

/** Whether a single-permission outcome is a colleague's write in between (objectstack#44076). */
function isSingleConflict(outcome: Exclude<SinglePermissionOutcome, { kind: 'published' }>): boolean {
  if (outcome.kind === 'set-refused') return isWriteConflict(outcome.error);
  return outcome.kind === 'reference-refused' && outcome.outcome.kind === 'refused' && isWriteConflict(outcome.outcome.error);
}

/**
 * The 「添加权限」 flow of an app's position: the dialog wired to the page's
 * reads and the two writes. A new supplemental set lands in the organization
 * customization package, set up on the first save when the deployment has
 * none yet (`organizationCustomizationLanding`, as the new-position dialog
 * does; objectstack#44011): the admin is never asked for a package. An
 * existing supplemental set stays where it is. A concurrent write re-reads the
 * page and keeps what the admin chose in the dialog (objectstack#44076).
 */
export function SinglePermissionFlow({
  position,
  appPackageId,
  adjustment,
  onClose,
}: {
  position: ServedPosition;
  appPackageId: string;
  adjustment: PositionAdjustment;
  onClose: () => void;
}): React.ReactElement {
  const { data } = usePositionsContext();
  const { c } = usePositionsCopy();
  const client = useMetadataClient();
  const adjustIo = useAdjustIo();
  const { items } = useMetadataType('object');
  const hierarchyEnforced = useHierarchyScopesEnforced(true);
  const label = positionLabelOf(position);
  const setName = supplementalSetName(position.name);
  const existing = data.setsByName.get(setName);
  const setLabel = existing ? setLabelOf(data.setsByName, setName) : c('single.label', { position: label });
  const referenced = adjustment.addedSets.some((a) => a.name === setName);
  // objectstack#42595 — the objects 添加对象 offers an app's set: no platform object, shared labels told apart.
  const objects = React.useMemo(() => singlePermissionObjectOptions(items), [items]);
  const rows = adjustedSetRows(adjustment);
  const losses = referenced
    ? []
    : delegatesLosingReach(
        distributedSetsOf(rows, appPackageId, data.sets),
        [...distributedSetsOf(rows, appPackageId, data.sets), { name: setName, package: null }],
        data.sets,
      ).map((loss) => ({
        delegate: setLabelOf(data.setsByName, loss.delegateSet),
        offList: loss.offList.map((n) => (n === setName ? setLabel : setLabelOf(data.setsByName, n))),
      }));
  const opsWords = (grant: SinglePermission) => grant.ops.map((op) => c(OP_COPY[op])).join(c('ops.sep'));

  return (
    <>
      <AddSinglePermissionDialog
        positionLabel={label}
        setLabel={setLabel}
        setExists={!!existing}
        objects={objects}
        hierarchyEnforced={hierarchyEnforced}
        delegateWarning={<DelegateReachWarning losses={losses} />}
        onClose={onClose}
        onAdd={async (grant) => {
          const existingPackage = typeof existing?._packageId === 'string' && existing._packageId ? existing._packageId : null;
          let packageId = existingPackage;
          if (!packageId) {
            const landing = await organizationCustomizationLanding(data.packages?.get(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID));
            if (landing.kind !== 'package') {
              return {
                refusal: landing.kind === 'read-only' ? c('single.whereReadOnly') : c('single.whereRefused', { reason: landing.message }),
              };
            }
            packageId = landing.packageId;
          }
          const set = { name: setName, label: setLabel, packageId, exists: !!existing };
          const done = async () => {
            toast.success(
              c('single.done', {
                position: label,
                object: objects.find((o) => o.name === grant.object)?.label ?? grant.object,
                ops: opsWords(grant),
              }),
            );
            await data.refresh();
          };
          const outcome = await addSinglePermission(client, adjustIo, {
            position: position.name,
            appPackageId,
            set,
            referenced,
            grant,
          });
          if (outcome.kind === 'published') {
            await done();
            return null;
          }
          if (outcome.kind !== 'reference-refused') {
            // A colleague wrote the set in between: read it again, so the next Add extends what they left.
            if (isSingleConflict(outcome)) await data.refresh();
            return { refusal: singleRefusal(outcome, setLabel, c) };
          }
          // Write (1) landed: the page re-reads, so the set's card is honest, and offers write (2) again.
          await data.refresh();
          const retry = async (): Promise<string | null> => {
            const again = await attachSupplementalSet(client, adjustIo, { position: position.name, appPackageId, set });
            if (again.kind === 'published') {
              await done();
              return null;
            }
            if (isSingleConflict(again)) await data.refresh();
            return singleRefusal(again, setLabel, c);
          };
          return { refusal: singleRefusal(outcome, setLabel, c), retry };
        }}
      />
    </>
  );
}

