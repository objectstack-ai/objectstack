/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The empty state a list draws when it has no records (objectui#12217).
 *
 * ONE component, drawn by the two surfaces that show a list of records as
 * rows or cards: `ListView` for its `grid` and `gallery` visualizations, and
 * `ObjectGallery` when it is rendered without a `ListView` around it (an
 * authored `object-gallery` node, `ObjectView`'s own non-grid path). It used to
 * live inline in `ListView`'s grid branch, and `ObjectGallery` drew its own
 * hard-coded English line instead, ignoring both the view's authored
 * `emptyState` and the locale.
 *
 * Module-internal: not exported from the package barrel. The copy is the
 * `list.*` keys the grid already read; ⛔ no second string table. Each caller
 * hands over the translation function and display locale it already holds, the
 * authored members it has (an authored icon NAME already resolved through the
 * icon seam), and what it knows about the query that came back empty; a caller
 * that has no search box or user filters (a standalone gallery) says `false`.
 */

import * as React from 'react';
import { Button, DataEmptyState, EmptyStateLink } from '@object-ui/components';
import { Inbox, Plus, X, type LucideIcon } from 'lucide-react';
import type { ListViewSchema } from '@object-ui/types';
// The spec's own resolver for an `I18nLabel` (a plain string or an inline
// locale map), under the name `ListView` gives it.
import { resolveI18nLabel as resolveInlineI18nLabel } from '@objectstack/spec/browser-safe';

/**
 * Whether a DECLARED filter (the view's own `filter`, or a standalone node's)
 * narrows the query at all: a non-empty condition array or a non-empty
 * filter-node object. An absent filter, `[]` and `{}` narrow nothing.
 */
export function hasDeclaredFilter(filter: unknown): boolean {
  if (Array.isArray(filter)) return filter.length > 0;
  if (filter && typeof filter === 'object') return Object.keys(filter).length > 0;
  return false;
}

/** A whole-string session placeholder for the signed-in user, unresolved. */
const CURRENT_USER_TOKEN_RE = /^\$?\{current_user_id\}$/;

/**
 * Whether a DECLARED filter names the signed-in user (objectstack#25898): some
 * comparand in it is the caller's own id, or the `{current_user_id}`
 * placeholder still unresolved. That is the "my …" view — `owner` equals the
 * current user — whose empty list means "you have none yet", not "no record
 * matches this view's filter".
 *
 * Shape-agnostic on purpose: a condition triple, a `{ field, operator, value }`
 * condition and a MongoDB-style object all carry the comparand as a string
 * leaf, and the filter a host hands a list is usually already resolved, so
 * the id itself is what is left to find. Only the copy reads this; it narrows
 * no query and grants nothing.
 */
export function filterNamesCurrentUser(filter: unknown, currentUserId: string | null | undefined): boolean {
  const walk = (node: unknown): boolean => {
    if (typeof node === 'string') {
      return CURRENT_USER_TOKEN_RE.test(node) || (!!currentUserId && node === currentUserId);
    }
    if (Array.isArray(node)) return node.some(walk);
    if (node && typeof node === 'object') return Object.values(node).some(walk);
    return false;
  };
  return walk(filter);
}

/** The authored `emptyState` (the spec's `EmptyStateSchema`). */
type AuthoredEmptyState = NonNullable<ListViewSchema['emptyState']>;

export interface ListEmptyStateProps {
  /**
   * The authored `emptyState.title` (`I18nLabel`), resolved here against
   * `displayLocale`. This and the three authored members below describe a list
   * that is empty without the reader's query: while {@link hasUserQuery} is
   * true none of the four is drawn (objectstack#44879).
   */
  title?: AuthoredEmptyState['title'];
  /** The authored `emptyState.message` (`I18nLabel`), resolved here against `displayLocale`. */
  message?: AuthoredEmptyState['message'];
  /**
   * The authored `emptyState.icon`, already resolved by the caller through the
   * ONE icon seam (`resolveIcon`, objectui#5935); `null` or absent draws the
   * `Inbox` glyph.
   */
  icon?: LucideIcon | null;
  /**
   * The authored `emptyState.link`, `{ label, url }` (objectui#12270), drawn by
   * the one shared `EmptyStateLink` beside the add-record action. The spec
   * keeps the two apart: the link is the empty state's own next step, the
   * add-record entry point is the view's `addRecord` block, so either, both or
   * neither may be drawn.
   */
  link?: AuthoredEmptyState['link'];
  /**
   * objectstack#47492 — an action the HOST draws here, after the add-record
   * action (`ListView`'s `emptyStateAction`): a first step that is safe to take
   * on an empty list. Like the four authored members it is about a list that is
   * empty without the reader's query, so it is not drawn while
   * {@link hasUserQuery} is true. Absent, nothing changes.
   */
  hostAction?: React.ReactNode;
  /**
   * The USER applied a query: the search box, or user-filter chips and
   * filter-panel rows that differ from the ones the view opens with. Only then
   * is the user told to adjust or clear their filters, and then always: the
   * authored empty state steps aside.
   */
  hasUserQuery: boolean;
  /**
   * What the view itself brings narrows the query: its declared filter (see
   * {@link hasDeclaredFilter}), the chips or the tab it turns on, a saved
   * view's own filter-panel rows.
   */
  hasBaseFilter: boolean;
  /**
   * The declared filter names the signed-in user (see
   * {@link filterNamesCurrentUser}): a "my …" view, emptied because the caller
   * has none yet (objectstack#25898).
   */
  baseFilterNamesCurrentUser?: boolean;
  /**
   * Whether the caller may create a record here — the `listNew` row of the
   * affordance-to-grant map (objectstack#25898). `false` is a KNOWN denial: the
   * first-run invitation ("create your first record") is not shown, an empty
   * list without a filter reads as "no records you can see", and no add-record
   * action is drawn even when `onAddRecord` is supplied. Absent means not known
   * (no permission answer yet, or no provider): today's copy.
   */
  mayCreate?: boolean;
  /** Draws the add-record action when supplied; omitted, no action is drawn. */
  onAddRecord?: () => void;
  /**
   * Draws "Clear search" when supplied (objectstack#27520): the caller hands
   * it only while a search the user typed is applied. The search persists
   * across navigation, so a user can come back to a list their own search
   * emptied, and this is the way out from where they land.
   */
  onClearSearch?: () => void;
  /**
   * Draws "Clear filters" as the primary action when supplied
   * (objectstack#28908): the caller hands it only while a filter the READER
   * applied (the filter panel's conditions, the user-filter chips, the "In a
   * queue" toggle) is part of the query that came back empty. It removes the reader's whole query, the
   * search included, and never the view's declared filter. It is the one clear
   * action: supplied, it replaces "Clear search", and the add-record action
   * steps down to the secondary style.
   */
  onClearFilters?: () => void;
  /** The caller's `list.*` translation function. */
  t: (key: string) => string;
  /** The locale an authored `I18nLabel` map is resolved against. */
  displayLocale: string;
}

export function ListEmptyState({
  title: declaredTitle,
  message: declaredMessage,
  icon: declaredIcon,
  link: declaredLink,
  hostAction: givenHostAction,
  hasUserQuery,
  hasBaseFilter,
  baseFilterNamesCurrentUser = false,
  mayCreate,
  onAddRecord,
  onClearSearch,
  onClearFilters,
  t,
  displayLocale,
}: ListEmptyStateProps) {
  // objectstack#44879 — the authored empty state says what an empty list means
  // ("nothing waits for your approval"). A list the READER's own search or
  // filter emptied is not that list: the records are there, and the claim would
  // be false. So the whole authored face (title, message, icon, link) is left
  // out while a reader's query is applied, and the list draws exactly what one
  // that declares no `emptyState` draws. The view's own filter, default chips
  // and default tab are not the reader's query and leave the authored face in
  // place.
  const authoredTitle = hasUserQuery ? undefined : declaredTitle;
  const authoredMessage = hasUserQuery ? undefined : declaredMessage;
  const icon = hasUserQuery ? undefined : declaredIcon;
  const link = hasUserQuery ? undefined : declaredLink;
  const hostAction = hasUserQuery ? undefined : givenHostAction;
  // ⛔ The `Inbox` fallback stays here, at the surface — an empty state always
  // shows a glyph, and that is this surface's decision, not the icon seam's
  // (objectui#5935, maintainer ruling 2026-09-03, option C).
  const ResolvedIcon: LucideIcon = icon ?? Inbox;
  // Distinguish "filtered/searched to empty" from "truly empty (first run)".
  // A new user with no filters shouldn't be told to "adjust your filters" —
  // they should be invited to create.
  //
  // The declared filter counts as an active query too (objectui#4155). It used
  // to be excluded, so a view that returns nothing *because it is filtered* —
  // the declared `status not_in [archived]`, or a stale stored condition —
  // rendered the first-run copy ("no data yet / create your first record")
  // over an object full of records. That reads as data loss or a permission
  // problem and sends triage away from the view layer.
  //
  // …but it is not the USER's query (objectui#11687). "Your current filters or
  // search" is said only when the user applied one. A list emptied by its own
  // declared filter alone gets its own message, which names the view's filter
  // instead of telling the user to clear filters they never set.
  const hasActiveQuery = hasUserQuery || hasBaseFilter;
  // objectui#11227 — `title` and `message` are the spec's `I18nLabel`
  // (`EmptyStateSchema`): a plain string or an inline locale map. They are
  // RESOLVED against the display locale, as the view's `label` is. A
  // `typeof === 'string'` test stood here, which is not a resolution: it
  // answered "absent" for every map an author may write, so a localised empty
  // state silently drew the default copy in every locale. A string still
  // passes through unchanged, and a map with no usable entry still falls to
  // the default.
  //
  // objectstack#25898 — two more cases, read from what the list knows:
  // - the declared filter names the signed-in user (a "my …" view): the list is
  //   empty because the caller has none yet, so it says that, and not that a
  //   filter matched nothing;
  // - no filter at all and the caller may NOT create: the first-run invitation
  //   would tell a member who may read none of the object's records that the
  //   object is empty and invite them to create what they cannot. It reads as
  //   "no records you can see" instead, and names who to ask.
  const defaultCopy = hasUserQuery
    ? { title: 'list.noMatches', message: 'list.noMatchesMessage' }
    : hasBaseFilter && baseFilterNamesCurrentUser
      ? { title: 'list.ownedNoneTitle', message: 'list.ownedNoneMessage' }
      : hasActiveQuery
        ? { title: 'list.noMatches', message: 'list.viewFilterNoMatchesMessage' }
        : mayCreate === false
          ? { title: 'list.noneVisibleTitle', message: 'list.noneVisibleMessage' }
          : { title: 'list.firstRunTitle', message: 'list.firstRunMessage' };
  const title = resolveInlineI18nLabel(authoredTitle, displayLocale) ?? t(defaultCopy.title);
  const description = resolveInlineI18nLabel(authoredMessage, displayLocale) ?? t(defaultCopy.message);
  // Create is offered only with the create grant (objectstack#25898): a known
  // denial withholds the action whatever the caller handed over.
  // A filter the reader applied is the likelier cause of the empty list than a
  // missing record, so clearing it leads and creating steps down
  // (objectstack#28908).
  const addRecordAction = onAddRecord && mayCreate !== false ? (
    <Button
      variant={onClearFilters ? 'outline' : 'default'}
      size="sm"
      data-testid="empty-state-add-record"
      onClick={() => onAddRecord()}
    >
      <Plus className="h-4 w-4 me-1.5" />
      {t('list.addRecord')}
    </Button>
  ) : undefined;
  // One clear action at most: "Clear filters" removes the search too, so it
  // replaces "Clear search" rather than sitting beside it.
  const clearAction = onClearFilters ? (
    <Button
      variant="default"
      size="sm"
      data-testid="empty-state-clear-filters"
      onClick={() => onClearFilters()}
    >
      <X className="h-4 w-4 me-1.5" />
      {t('list.clearFilters')}
    </Button>
  ) : onClearSearch ? (
    <Button
      variant="outline"
      size="sm"
      data-testid="empty-state-clear-search"
      onClick={() => onClearSearch()}
    >
      <X className="h-4 w-4 me-1.5" />
      {t('list.clearSearch')}
    </Button>
  ) : undefined;
  // One action draws bare, as before; two or more (or the authored link and
  // the host's action, which always sit in this row) share one wrapping row.
  const grouped = !!link || !!hostAction || (!!clearAction && !!addRecordAction);
  return (
    <DataEmptyState
      data-testid="empty-state"
      className="h-full min-h-[200px] p-8 gap-1 [&>h3]:text-lg [&>h3]:font-medium [&>h3]:text-foreground [&>p]:max-w-md"
      icon={<ResolvedIcon className="h-12 w-12 text-muted-foreground/50" />}
      iconWrapperClassName="mb-3"
      title={title}
      description={description}
      action={grouped ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {clearAction}
          {addRecordAction}
          {hostAction}
          {link && <EmptyStateLink link={link} displayLocale={displayLocale} />}
        </div>
      ) : (clearAction ?? addRecordAction)}
    />
  );
}
