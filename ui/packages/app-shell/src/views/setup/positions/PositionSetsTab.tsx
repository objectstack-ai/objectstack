// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The position page's Permission sets tab (objectstack#41277; mockup
 * `pos:NAME:sets`).
 *
 *  - Each set the position's definition names is one card: its label, source
 *    and one-line summary, what else uses it, and "View", which unfolds that
 *    one set's own preview (`PermissionPreview`). ⛔ No union of the sets is
 *    computed: what a holder ends up with is the server's answer (ruling
 *    6416233738 Q1, ADR-0131 D4).
 *  - A named set the server's granted list (`_grantedPermissionSets`, the
 *    list page's column) leaves out is marked not in force: the set or the
 *    position is switched off, so holders do not get it. The definition's
 *    names stay the rows, since removing acts on them; with no granted list
 *    served, nothing is marked.
 *  - A set the organization's adjustment closed (the server serves it
 *    `unreadable`, so it grants nothing, ADR-0168 D4.7) stays on the granted
 *    list, so its card says so itself and links to the set's own page, which
 *    repairs it. A card's summary and preview read the set as it is in force,
 *    never the app's original (`inForceDefinitionOf`, the set page's reading).
 *  - An app's position is adjusted in place (objectstack#41800, ADR-0168
 *    D3.2) by a caller who may author: the cards are the sets it distributes
 *    as the server's `_adjustment` lists them — the app's own less the
 *    removed, then the added, each added one marked 「本组织添加」 — with a
 *    line comparing it with the app's default, 「添加权限集」 (every set,
 *    searched, no package switcher; the set's package is written on the
 *    entry, R6), 「移除」 on each card, and a grey line with 「恢复」 for each
 *    app set removed. Every change goes through the save dialog, which says
 *    what is added and removed and which delegated administrators lose reach,
 *    and writes the pair's `position_extension` row (`adjustPosition`), ⛔
 *    never the app's position. A caller who may not author sees the same
 *    lists without a control. The platform's positions stay read-only.
 *  - An own position adds a set (the picker) and removes one (a confirm that
 *    names who loses it), each written live through the item's draft and
 *    pinned publish (`positionWrites.ts`).
 *  - Everyone: platform baseline sets cannot be removed; an app's suggestion
 *    to give a set to everyone is accepted or declined on the suggestion
 *    record (`/security/suggested-bindings`), and an accepted one removed is
 *    a revoke, which puts it under "Declined" where it can be reconsidered.
 *    An accepted one the server no longer gives, since an app upgrade or
 *    while its app is switched off, keeps one card, in a section of its own
 *    that says why and can be removed, whether or not the definition still
 *    names it (objectstack#45238).
 *    Every refusal is the server's sentence.
 *  - Guest: the platform's guest set, read-only.
 *  - Platform administrator: held through derived standing, it can always
 *    access everything, so with no set named its empty line says that,
 *    never the generic "only what everyone has" (objectstack#42248).
 *  - Organization owner and administrator: their organization administrator
 *    set comes from the member's role, so their empty line says that
 *    (objectstack#42263). The organization member keeps the generic line;
 *    the external member's tab lists the baseline set its identity names.
 */

import * as React from 'react';
import { BUILTIN_IDENTITY_ORG_ADMIN, BUILTIN_IDENTITY_ORG_OWNER } from '@objectstack/spec/identity';
import { Link, useLocation } from 'react-router-dom';
import { Button, Card } from '@object-ui/components';
import { AdministratorCapabilityNotice } from '@object-ui/fields';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { watchingAdvisories } from '../../../providers/saveAdvisoryToast.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { PermissionPreview } from '../../metadata-admin/previews/PermissionPreview.js';
import {
  confirmSuggestedBinding,
  dismissSuggestedBinding,
  reopenSuggestedBinding,
  type SuggestedBinding,
} from '../../../services/suggestedBindingsApi.js';
import { usePositionsCopy } from './positionsCopy.js';
import { joinNames } from './setupAccessWords.js';
import {
  declaredSetsOf,
  everyoneSuggestions,
  grantedSetsOf,
  holderCountOf,
  isEveryone,
  isGuest,
  isPlatformAdmin,
  otherPositionsUsing,
  adjustedSetRows,
  appDefaultDiffSummary,
  changeSummary,
  delegatesLosingReach,
  distributedSetsOf,
  nextExtension,
  rowsAfter,
  supplementalSetName,
  withoutNotInForce,
  type ExtensionChange,
  type PositionSource,
  type ServedPermissionSet,
} from './positionsModel.js';
import {
  useAdjustIo,
  SourceBadge,
  positionLabelOf,
  setLabelOf,
  usePositionAdjust,
  usePositionSourceOf,
  usePositionsContext,
  useSetSummary,
} from './positionsUi.js';
import {
  adjustPosition,
  draftUnreadableSentence,
  isWriteConflict,
  readPositionForWrite,
  refusalSentence,
  writePositionLive,
} from './positionWrites.js';
import {
  adjustmentOf as setAdjustmentOf,
  inForceDefinitionOf,
  setCarriesAdministratorCapability,
} from '../permission-sets/permissionSetAdjustment.js';
import { NotInForceReason } from './NotInForceReason.js';
import { AddPermissionSetDialog, SinglePermissionFlow } from './AddPermissionSetDialog.js';
import { ConfirmWriteDialog, usePositionImpactLabels } from './ConfirmWriteDialog.js';
import type { PositionTabProps } from './positionTabs.js';

/**
 * The organization owner and administrator identities: each holder's member
 * role (`owner` / `admin`) is what grants them an organization administrator
 * set (`auto-org-admin-grant.ts` in plugin-security; the resolver derives the
 * `TENANT_ADMIN` rung from that grant, ADR-0095 D2/D3), never a set this
 * position names. So with no set named, their empty line says where their
 * access comes from, never that they only have what everyone has
 * (objectstack#42263). The spec's names, matched exactly.
 */
const ORG_ADMIN_IDENTITIES: ReadonlySet<string> = new Set<string>([BUILTIN_IDENTITY_ORG_OWNER, BUILTIN_IDENTITY_ORG_ADMIN]);

interface SetCardProps {
  name: string;
  set: ServedPermissionSet | undefined;
  source: PositionSource | null;
  state: string;
  actions?: React.ReactNode;
  tone?: 'pending';
  /** Holders do not get this set now: the sentence that says so, or why. */
  notInForce?: React.ReactNode;
  locale: string;
}

function SetCard({ name, set, source, state, actions, tone, notInForce, locale }: SetCardProps): React.ReactElement {
  const { c } = usePositionsCopy();
  const { data } = usePositionsContext();
  const summary = useSetSummary();
  const { pathname } = useLocation();
  const [open, setOpen] = React.useState(false);
  const adjustment = set ? setAdjustmentOf(set) : null;
  const closed = adjustment?.status === 'unreadable';
  const inForce = set ? inForceDefinitionOf(set, adjustment) : undefined;
  // The set's page sits beside this one in the access directory: `…/position/P/sets` → `…/permission/NAME`.
  const setPage = `${pathname.replace(/\/position\/.*$/, '/permission')}/${encodeURIComponent(name)}`;
  return (
    <Card
      className={tone === 'pending' ? 'border-amber-200 bg-amber-50/60 p-3 dark:border-amber-900 dark:bg-amber-950/30' : 'p-3'}
      data-testid="position-set-card"
      data-set={name}
      data-in-force={notInForce || closed ? 'false' : undefined}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-medium text-primary">{setLabelOf(data.setsByName, name)}</span>
            {source && <SourceBadge source={source} />}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground" data-testid="position-set-summary">
            {inForce ? summary(inForce) : c('sets.notFound')}
          </p>
          {notInForce && (
            <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400" data-testid="position-set-not-in-force">
              {notInForce}
            </p>
          )}
          {closed && (
            <p
              className="mt-1.5 rounded-md bg-warning-subtle px-2 py-1.5 text-xs text-warning-subtle-foreground"
              data-testid="position-set-closed"
            >
              {c('sets.state.closed')}{' '}
              <Link to={setPage} className="font-medium underline" data-testid="position-set-closed-open">
                {c('sets.state.closedOpen')}
              </Link>
            </p>
          )}
          {state && (
            <p className="mt-0.5 text-xs text-muted-foreground" data-testid="position-set-state">
              {state}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {/* A closed set has no grant to unfold; its link above goes to the set's page. */}
          {set && !closed && (
            <Button
              size="sm"
              variant="outline"
              className="h-7"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              data-testid="position-set-view"
            >
              {open ? <ChevronDown className="me-1 h-3.5 w-3.5" /> : <ChevronRight className="me-1 h-3.5 w-3.5 rtl:rotate-180" />}
              {open ? c('sets.hide') : c('sets.view')}
            </Button>
          )}
          {actions}
        </div>
      </div>
      {open && inForce && !closed && (
        <div className="mt-3" data-testid="position-set-preview">
          <PermissionPreview type="permission" name={name} draft={inForce} locale={locale} />
        </div>
      )}
    </Card>
  );
}

export function PositionSetsTab({ position, source, editable }: PositionTabProps): React.ReactElement {
  const { data, canWrite } = usePositionsContext();
  const { c, locale } = usePositionsCopy();
  const impactLabels = usePositionImpactLabels(data);
  const client = useMetadataClient();
  const adjustIo = useAdjustIo();
  const sourceOf = usePositionSourceOf();
  const [removing, setRemoving] = React.useState<string | null>(null);
  const [revoking, setRevoking] = React.useState<SuggestedBinding | null>(null);
  const [picking, setPicking] = React.useState(false);
  const [showDeclined, setShowDeclined] = React.useState(false);
  const [busySuggestion, setBusySuggestion] = React.useState<string | null>(null);
  const [pendingChange, setPendingChange] = React.useState<ExtensionChange | null>(null);
  const [single, setSingle] = React.useState(false);
  const adjust = usePositionAdjust(position, source);
  const adjustment = adjust.adjustment;
  const adjustable = adjust.adjustable;
  const adjustedRows = adjustment ? adjustedSetRows(adjustment) : null;
  const supplemental = supplementalSetName(position.name);

  const everyone = isEveryone(position.name);
  const guest = isGuest(position.name);
  const platformAdmin = isPlatformAdmin(position.name);
  const orgAdminIdentity = ORG_ADMIN_IDENTITIES.has(position.name);
  const declared = declaredSetsOf(position);
  const granted = grantedSetsOf(position);
  const addedByOrg = new Set(adjustedRows?.filter((r) => r.origin === 'added').map((r) => r.name) ?? []);
  const holders = holderCountOf(position);
  const label = positionLabelOf(position);
  const suggestions = everyone && data.suggestions.state === 'read' ? everyoneSuggestions(data.suggestions.rows) : null;
  const named = adjustedRows ? adjustedRows.map((r) => r.name) : declared.length > 0 ? declared : granted ?? [];
  const names = suggestions ? withoutNotInForce(named, suggestions, granted) : named;
  const setSource = (name: string): PositionSource | null => {
    const set = data.setsByName.get(name);
    return set ? sourceOf.set(set) : null;
  };
  const appOfSuggestion = (s: SuggestedBinding) => data.packages?.get(s.package_id)?.name || s.package_id;

  /** Add or remove one set on an own position; answers the refusal sentence, or `null`. */
  async function changeSets(change: (sets: string[]) => string[]): Promise<string | null> {
    const packageId = typeof position._packageId === 'string' ? position._packageId : null;
    try {
      const read = await readPositionForWrite(client, position.name, packageId);
      if (read.kind === 'not-found') return c('page.notFound', { name: position.name });
      if (read.kind === 'draft-unreadable') return draftUnreadableSentence(read.error, c);
      if (read.kind === 'pending-draft') return c('write.pendingDraft');
      const next = change(declaredSetsOf(read.body));
      const body = { ...read.body };
      if (next.length > 0) body.permissionSets = next;
      else delete body.permissionSets;
      const outcome = await writePositionLive(client, {
        name: position.name,
        packageId,
        body,
        pin: read.pin,
        draftPin: read.draftPin,
      });
      if (outcome.kind === 'published') {
        await data.refresh();
        return null;
      }
      if (isWriteConflict(outcome.error)) {
        await data.refresh();
        return c('write.conflict');
      }
      return c('write.failed', { reason: refusalSentence(outcome.error) });
    } catch (err) {
      return c('write.failed', { reason: refusalSentence(err) });
    }
  }

  async function suggestionAct(row: SuggestedBinding, act: 'accept' | 'decline' | 'reopen'): Promise<string | null> {
    const setName = setLabelOf(data.setsByName, row.permission_set_name);
    setBusySuggestion(row.id);
    try {
      if (act === 'accept') {
        const { suggestion, bindingCreated } = await confirmSuggestedBinding(row.id);
        if (suggestion?.in_force ?? bindingCreated) toast.success(c('suggest.accepted', { set: setName }));
        else toast.warning(c('suggest.acceptedNotInForce', { set: setName }));
      } else if (act === 'decline') {
        await dismissSuggestedBinding(row.id);
        toast.success(row.status === 'confirmed' ? c('remove.done', { set: setName }) : c('suggest.declinedToast'));
      } else {
        await reopenSuggestedBinding(row.id);
        toast.success(c('suggest.reopened', { set: setName }));
      }
      await data.refresh();
      return null;
    } catch (err) {
      const sentence = c('write.failed', { reason: refusalSentence(err) });
      return sentence;
    } finally {
      setBusySuggestion(null);
    }
  }

  async function suggestionClick(row: SuggestedBinding, act: 'accept' | 'decline' | 'reopen') {
    const refusal = await suggestionAct(row, act);
    if (refusal) toast.error(refusal);
  }

  const stateOf = (name: string): string => {
    const src = setSource(name);
    if (everyone) {
      if (suggestions?.accepted.has(name)) return c('sets.state.accepted');
      if (src?.kind === 'platform') return c('sets.state.platformEveryone');
      // Without a suggestion read (a caller who may not author, or a refused
      // door) an accepted app suggestion cannot be told from code: no state
      // line, rather than calling it declared in project code.
      return suggestions ? c('sets.state.declared') : '';
    }
    if (guest) return src?.kind === 'platform' ? c('sets.state.platformGuest') : c('sets.state.declared');
    if (name === supplemental && addedByOrg.has(name)) return c('sets.state.supplemental');
    if (addedByOrg.has(name)) return c('sets.state.added');
    const others = otherPositionsUsing(name, position.name, data.positions);
    return others.length > 0 ? c('sets.alsoUsedBy', { positions: joinNames(others, c('list.sep')) }) : '';
  };

  const removeAction = (name: string): React.ReactNode => {
    if (everyone) {
      const accepted = suggestions?.accepted.get(name);
      if (!accepted || !canWrite) return null;
      return (
        <Button size="sm" variant="outline" className="h-7" onClick={() => setRevoking(accepted)} data-testid="position-set-remove">
          {c('sets.remove')}
        </Button>
      );
    }
    if (adjustable) {
      return (
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          onClick={() => setPendingChange({ kind: addedByOrg.has(name) ? 'drop-added' : 'remove-app', name })}
          data-testid="position-set-remove"
        >
          {c('sets.remove')}
        </Button>
      );
    }
    if (!editable) return null;
    return (
      <Button size="sm" variant="outline" className="h-7" onClick={() => setRemoving(name)} data-testid="position-set-remove">
        {c('sets.remove')}
      </Button>
    );
  };

  const who = everyone
    ? c('remove.whoEveryone')
    : holders === null
      ? c('remove.whoUnknown')
      : c('remove.whoCount', { count: holders });

  const appOwn = new Set(adjustment?.appPermissionSets ?? []);
  const candidates = data.sets.filter(
    (s) => !names.includes(s.name) && !appOwn.has(s.name) && sourceOf.set(s).kind !== 'platform',
  );

  /** The save dialog of an adjustment: what the change adds and removes, and which delegates lose reach. */
  const saveDialog = (change: ExtensionChange) => {
    if (!adjustment || !adjustedRows) return null;
    const after = rowsAfter(adjustment, change);
    const { added, removed } = changeSummary(adjustedRows, after);
    const losses = delegatesLosingReach(
      distributedSetsOf(adjustedRows, adjust.appPackageId, data.sets),
      distributedSetsOf(after, adjust.appPackageId, data.sets),
      data.sets,
    ).map((loss) => ({
      delegate: setLabelOf(data.setsByName, loss.delegateSet),
      offList: loss.offList.map((n) => setLabelOf(data.setsByName, n)),
    }));
    const adding = added.length > 0 && removed.length === 0;
    // [objectstack#41802] The row this save would leave, unsaved, for the impact panel (S23); no row left: the app's own.
    const current = {
      extend: position.name,
      ...(adjustment.addedSets.length > 0 ? { addSets: adjustment.addedSets } : {}),
      ...(adjustment.removedSets.length > 0 ? { removeSets: adjustment.removedSets } : {}),
    };
    const proposed = nextExtension(current, position.name, change, null);
    return (
      <ConfirmWriteDialog
        testId="position-save-confirm"
        title={c('save.title', { position: label })}
        body={c('save.effect', { who })}
        confirm={c('save.confirm')}
        tone={adding ? 'default' : 'destructive'}
        changes={{
          added: added.map((n) => setLabelOf(data.setsByName, n)),
          removed: removed.map((n) => setLabelOf(data.setsByName, n)),
        }}
        delegateLosses={losses}
        impactChange={{ positionExtension: proposed ?? { extend: position.name } }}
        impactLabels={impactLabels}
        onClose={() => setPendingChange(null)}
        onConfirm={async () => {
          const { result: outcome, announced } = await watchingAdvisories(
            { type: 'position_extension', name: position.name },
            () => adjustPosition(client, adjustIo, {
              position: position.name,
              appPackageId: adjust.appPackageId as string,
              change,
            }),
          );
          if (outcome.kind === 'pending-draft') return c('write.pendingDraft');
          if (outcome.kind === 'draft-unreadable') return draftUnreadableSentence(outcome.error, c);
          if (outcome.kind === 'refused') {
            if (isWriteConflict(outcome.error)) {
              await data.refresh();
              return c('write.conflict');
            }
            return c('write.failed', { reason: refusalSentence(outcome.error) });
          }
          // A toast of findings says the save landed, so it stands alone.
          if (!announced) toast.success(c('save.done', { position: label }));
          await data.refresh();
          return null;
        }}
      >
        {added.some((name) => data.sets.some((s) => s.name === name && setCarriesAdministratorCapability(s))) && (
          <AdministratorCapabilityNotice />
        )}
      </ConfirmWriteDialog>
    );
  };

  const diffParts: string[] = [];
  if (adjustment?.adjusted) {
    const quoted = (list: string[]) => list.map((n) => c('adjust.quoted', { set: setLabelOf(data.setsByName, n) })).join(c('ops.sep'));
    // An added set the app's default grants too is no difference (`equal_to_app`).
    const diff = appDefaultDiffSummary(adjustment);
    if (diff.added.length > 0) diffParts.push(c('adjust.bannerAdded', { sets: quoted(diff.added) }));
    if (diff.removed.length > 0) diffParts.push(c('adjust.bannerRemoved', { sets: quoted(diff.removed) }));
  }

  return (
    <div className="space-y-3" data-testid="position-tab-sets">
      {adjustment?.status === 'unreadable' && (
        <p
          className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
          role="alert"
          data-testid="position-adjust-unreadable"
        >
          {c('adjust.unreadable')}
        </p>
      )}
      {adjustment?.status === 'adjusted' && diffParts.length > 0 && (
        <p
          className="rounded-md border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-900 dark:border-violet-900 dark:bg-violet-950/40 dark:text-violet-200"
          data-testid="position-adjust-banner"
        >
          {c('adjust.banner', { app: adjust.app, diff: diffParts.join(c('adjust.bannerSep')) })}
        </p>
      )}
      <h2 className="text-sm font-medium text-muted-foreground">
        {everyone ? c('sets.sectionEveryone') : c('sets.section')}
      </h2>
      {names.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="position-sets-empty">
          {c(
            platformAdmin
              ? 'sets.emptyPlatformAdmin'
              : orgAdminIdentity
                ? 'sets.emptyOrgAdmin'
                : guest
                  ? 'sets.emptyGuest'
                  : 'sets.empty',
          )}
        </p>
      ) : (
        <div className="space-y-2">
          {names.map((name) => (
            <SetCard
              key={name}
              name={name}
              set={data.setsByName.get(name)}
              source={setSource(name)}
              state={stateOf(name)}
              actions={removeAction(name)}
              notInForce={granted !== null && !granted.includes(name) ? c('sets.state.notInForce') : undefined}
              locale={locale}
            />
          ))}
        </div>
      )}

      {suggestions && suggestions.notInForce.length > 0 && (
        <section className="space-y-2" data-testid="position-suggestions-not-in-force">
          <h2 className="pt-2 text-sm font-medium text-muted-foreground">{c('sets.withheld.title')}</h2>
          {suggestions.notInForce.map((row) => (
            <SetCard
              key={row.id}
              name={row.permission_set_name}
              set={data.setsByName.get(row.permission_set_name)}
              source={setSource(row.permission_set_name)}
              state=""
              notInForce={<NotInForceReason binding={row} appName={(id) => data.packages?.get(id)?.name || id} />}
              locale={locale}
              actions={
                canWrite ? (
                  <Button size="sm" variant="outline" className="h-7" onClick={() => setRevoking(row)} data-testid="position-set-remove">
                    {c('sets.remove')}
                  </Button>
                ) : null
              }
            />
          ))}
        </section>
      )}

      {adjustment && adjustment.removedSets.length > 0 && (
        <div className="space-y-1.5" data-testid="position-removed-sets">
          {adjustment.removedSets.map((name) => (
            <div
              key={name}
              className="flex items-center gap-2 rounded-md border border-dashed bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
              data-testid="position-removed-set"
              data-set={name}
            >
              <span className="min-w-0 flex-1">{c('sets.removedLine', { set: setLabelOf(data.setsByName, name) })}</span>
              {adjustable && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7"
                  onClick={() => setPendingChange({ kind: 'restore-app', name })}
                  data-testid="position-removed-set-restore"
                >
                  {c('sets.restoreOne')}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      {everyone && data.suggestions.state === 'refused' && (
        <p className="text-xs text-muted-foreground" data-testid="position-suggestions-refused">
          {c('suggest.unavailable', { reason: data.suggestions.sentence })}
        </p>
      )}

      {suggestions && suggestions.pending.length > 0 && (
        <section className="space-y-2" data-testid="position-suggestions-pending">
          <h2 className="pt-2 text-sm font-medium text-muted-foreground">{c('suggest.pending')}</h2>
          {suggestions.pending.map((row) => (
            <SetCard
              key={row.id}
              name={row.permission_set_name}
              set={data.setsByName.get(row.permission_set_name)}
              source={setSource(row.permission_set_name)}
              state={c('suggest.note', { app: appOfSuggestion(row) })}
              tone="pending"
              locale={locale}
              actions={
                canWrite ? (
                  <>
                    <Button
                      size="sm"
                      className="h-7"
                      disabled={busySuggestion === row.id}
                      onClick={() => void suggestionClick(row, 'accept')}
                      data-testid="position-suggestion-accept"
                    >
                      {c('suggest.accept')}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7"
                      disabled={busySuggestion === row.id}
                      onClick={() => void suggestionClick(row, 'decline')}
                      data-testid="position-suggestion-decline"
                    >
                      {c('suggest.decline')}
                    </Button>
                  </>
                ) : null
              }
            />
          ))}
        </section>
      )}

      {suggestions && suggestions.declined.length > 0 && (
        <section className="space-y-2" data-testid="position-suggestions-declined">
          <button
            type="button"
            className="flex items-center gap-1 pt-2 text-sm font-medium text-muted-foreground hover:text-foreground"
            onClick={() => setShowDeclined((v) => !v)}
            aria-expanded={showDeclined}
            data-testid="position-suggestions-declined-toggle"
          >
            {showDeclined ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4 rtl:rotate-180" />}
            {c('suggest.declined', { n: suggestions.declined.length })}
          </button>
          {showDeclined &&
            suggestions.declined.map((row) => (
              <SetCard
                key={row.id}
                name={row.permission_set_name}
                set={data.setsByName.get(row.permission_set_name)}
                source={setSource(row.permission_set_name)}
                state=""
                locale={locale}
                actions={
                  canWrite ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7"
                      disabled={busySuggestion === row.id}
                      onClick={() => void suggestionClick(row, 'reopen')}
                      data-testid="position-suggestion-reconsider"
                    >
                      {c('suggest.reconsider')}
                    </Button>
                  ) : null
                }
              />
            ))}
        </section>
      )}

      {(editable || adjustable) && !everyone && !guest && (
        <Button variant="outline" size="sm" onClick={() => setPicking(true)} data-testid="position-set-add">
          <Plus className="me-1.5 h-4 w-4" />
          {c('sets.add')}
        </Button>
      )}

      {removing && (
        <ConfirmWriteDialog
          testId="position-remove-set-confirm"
          title={c('remove.title', { position: label, set: setLabelOf(data.setsByName, removing) })}
          body={c('remove.body', { who })}
          confirm={c('remove.confirm')}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            const target = removing;
            const refusal = await changeSets((sets) => sets.filter((s) => s !== target));
            if (refusal === null) toast.success(c('remove.done', { set: setLabelOf(data.setsByName, target) }));
            return refusal;
          }}
        />
      )}

      {pendingChange && saveDialog(pendingChange)}

      {single && adjustment && adjust.appPackageId && (
        <SinglePermissionFlow
          position={position}
          appPackageId={adjust.appPackageId}
          adjustment={adjustment}
          onClose={() => setSingle(false)}
        />
      )}

      {revoking && (
        <ConfirmWriteDialog
          testId="position-remove-set-confirm"
          title={c('remove.title', { position: label, set: setLabelOf(data.setsByName, revoking.permission_set_name) })}
          body={revoking.in_force === false ? c('remove.bodyNotInForce') : c('remove.body', { who })}
          confirm={c('remove.confirm')}
          onClose={() => setRevoking(null)}
          onConfirm={() => suggestionAct(revoking, 'decline')}
        />
      )}

      {picking && (
        <AddPermissionSetDialog
          positionLabel={label}
          candidates={candidates}
          holders={holders}
          onClose={() => setPicking(false)}
          onSingle={
            adjustable
              ? () => {
                  setPicking(false);
                  setSingle(true);
                }
              : undefined
          }
          onAdd={async (setName) => {
            if (adjustable) {
              const set = data.setsByName.get(setName);
              const pkg = typeof set?._packageId === 'string' && set._packageId ? set._packageId : undefined;
              setPendingChange({ kind: 'add', name: setName, ...(pkg ? { package: pkg } : {}) });
              return null;
            }
            const refusal = await changeSets((sets) => (sets.includes(setName) ? sets : [...sets, setName]));
            if (refusal === null) {
              const setLabel = setLabelOf(data.setsByName, setName);
              toast.success(
                holders !== null && holders > 0
                  ? c('pick.doneCount', { set: setLabel, count: holders })
                  : c('pick.done', { set: setLabel }),
              );
            }
            return refusal;
          }}
        />
      )}
    </div>
  );
}
