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
 *  - An app's or the platform's position is read-only: no add, no remove
 *    (phase 1, epic ruling of 2026-12-14).
 *  - An own position adds a set (the picker) and removes one (a confirm that
 *    names who loses it), each written live through the item's draft and
 *    pinned publish (`positionWrites.ts`).
 *  - Everyone: platform baseline sets cannot be removed; an app's suggestion
 *    to give a set to everyone is accepted or declined on the suggestion
 *    record (`/security/suggested-bindings`), and an accepted one removed is
 *    a revoke, which puts it under "Declined" where it can be reconsidered.
 *    Every refusal is the server's sentence.
 *  - Guest: the platform's guest set, read-only.
 */

import * as React from 'react';
import { Button, Card } from '@object-ui/components';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { PermissionPreview } from '../../metadata-admin/previews/PermissionPreview.js';
import {
  confirmSuggestedBinding,
  dismissSuggestedBinding,
  reopenSuggestedBinding,
  type SuggestedBinding,
} from '../../../services/suggestedBindingsApi.js';
import { usePositionsCopy } from './positionsCopy.js';
import {
  declaredSetsOf,
  everyoneSuggestions,
  grantedSetsOf,
  holderCountOf,
  isEveryone,
  isGuest,
  otherPositionsUsing,
  type PositionSource,
  type ServedPermissionSet,
} from './positionsModel.js';
import { SourceBadge, positionLabelOf, setLabelOf, usePositionSourceOf, usePositionsContext, useSetSummary } from './positionsUi.js';
import {
  draftUnreadableSentence,
  isWriteConflict,
  readPositionForWrite,
  refusalSentence,
  writePositionLive,
} from './positionWrites.js';
import { AddPermissionSetDialog } from './AddPermissionSetDialog.js';
import { ConfirmWriteDialog } from './ConfirmWriteDialog.js';
import type { PositionTabProps } from './positionTabs.js';

interface SetCardProps {
  name: string;
  set: ServedPermissionSet | undefined;
  source: PositionSource | null;
  state: string;
  actions?: React.ReactNode;
  tone?: 'pending';
  /** The server's granted list leaves this set out. */
  notInForce?: boolean;
  locale: string;
}

function SetCard({ name, set, source, state, actions, tone, notInForce = false, locale }: SetCardProps): React.ReactElement {
  const { c } = usePositionsCopy();
  const { data } = usePositionsContext();
  const summary = useSetSummary();
  const [open, setOpen] = React.useState(false);
  return (
    <Card
      className={tone === 'pending' ? 'border-amber-200 bg-amber-50/60 p-3 dark:border-amber-900 dark:bg-amber-950/30' : 'p-3'}
      data-testid="position-set-card"
      data-set={name}
      data-in-force={notInForce ? 'false' : undefined}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-medium text-primary">{setLabelOf(data.setsByName, name)}</span>
            {source && <SourceBadge source={source} />}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground" data-testid="position-set-summary">
            {set ? summary(set) : c('sets.notFound')}
          </p>
          {notInForce && (
            <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400" data-testid="position-set-not-in-force">
              {c('sets.state.notInForce')}
            </p>
          )}
          {state && (
            <p className="mt-0.5 text-xs text-muted-foreground" data-testid="position-set-state">
              {state}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {set && (
            <Button
              size="sm"
              variant="outline"
              className="h-7"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              data-testid="position-set-view"
            >
              {open ? <ChevronDown className="mr-1 h-3.5 w-3.5" /> : <ChevronRight className="mr-1 h-3.5 w-3.5" />}
              {open ? c('sets.hide') : c('sets.view')}
            </Button>
          )}
          {actions}
        </div>
      </div>
      {open && set && (
        <div className="mt-3" data-testid="position-set-preview">
          <PermissionPreview type="permission" name={name} draft={set} locale={locale} />
        </div>
      )}
    </Card>
  );
}

export function PositionSetsTab({ position, editable }: PositionTabProps): React.ReactElement {
  const { data, canWrite } = usePositionsContext();
  const { c, locale } = usePositionsCopy();
  const client = useMetadataClient();
  const sourceOf = usePositionSourceOf();
  const [removing, setRemoving] = React.useState<string | null>(null);
  const [revoking, setRevoking] = React.useState<SuggestedBinding | null>(null);
  const [picking, setPicking] = React.useState(false);
  const [showDeclined, setShowDeclined] = React.useState(false);
  const [busySuggestion, setBusySuggestion] = React.useState<string | null>(null);

  const everyone = isEveryone(position.name);
  const guest = isGuest(position.name);
  const declared = declaredSetsOf(position);
  const granted = grantedSetsOf(position);
  const names = declared.length > 0 ? declared : granted ?? [];
  const holders = holderCountOf(position);
  const label = positionLabelOf(position);
  const suggestions = everyone && data.suggestions.state === 'read' ? everyoneSuggestions(data.suggestions.rows) : null;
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
        const { bindingCreated } = await confirmSuggestedBinding(row.id);
        if (bindingCreated) toast.success(c('suggest.accepted', { set: setName }));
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
    const others = otherPositionsUsing(name, position.name, data.positions);
    return others.length > 0 ? c('sets.alsoUsedBy', { positions: others.join(c('list.sep')) }) : '';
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
      : c('remove.whoCount', { n: holders });

  const candidates = data.sets.filter((s) => !names.includes(s.name) && sourceOf.set(s).kind !== 'platform');

  return (
    <div className="space-y-3" data-testid="position-tab-sets">
      <h2 className="text-sm font-medium text-muted-foreground">
        {everyone ? c('sets.sectionEveryone') : c('sets.section')}
      </h2>
      {names.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="position-sets-empty">
          {c('sets.empty')}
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
              notInForce={granted !== null && !granted.includes(name)}
              locale={locale}
            />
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
            {showDeclined ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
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

      {editable && !everyone && !guest && (
        <Button variant="outline" size="sm" onClick={() => setPicking(true)} data-testid="position-set-add">
          <Plus className="mr-1.5 h-4 w-4" />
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

      {revoking && (
        <ConfirmWriteDialog
          testId="position-remove-set-confirm"
          title={c('remove.title', { position: label, set: setLabelOf(data.setsByName, revoking.permission_set_name) })}
          body={c('remove.body', { who })}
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
          onAdd={async (setName) => {
            const refusal = await changeSets((sets) => (sets.includes(setName) ? sets : [...sets, setName]));
            if (refusal === null) {
              const setLabel = setLabelOf(data.setsByName, setName);
              toast.success(
                holders !== null && holders > 0
                  ? c('pick.doneCount', { set: setLabel, n: holders })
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
