// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PicklistPreview — the page of a shared picklist (objectui#10202).
 *
 * A picklist is one list of select options that fields on several objects name
 * with `picklist: 'NAME'` instead of carrying their own (`PicklistSchema`,
 * `@objectstack/spec` `data/picklist.zod.ts`). The kind is PACKAGE-OWNED: its
 * registry entry declares `allowRuntimeCreate: false` and `allowEnvironmentOverlay:
 * false`, so the generic engine already offers no create and renders the item
 * read-only. This preview is the page's detail view, and the list's own
 * options are read-only here too: the server refuses every create, edit and
 * delete of the kind. The one write the page offers is a customer's value
 * added BESIDE them (ruling 7406020670, term 3): 「添加选项」 in the extensions
 * section stores it as the `picklist_extension` item of the owning package's
 * paired `.custom` package (`PicklistAddOption.tsx`).
 *
 * It shows what the protocol declares, and nothing it does not:
 *
 *   • the list's `label`, `name`, `description` and its owning package
 *     (`_packageId`, the loader's protection stamp on every registered item);
 *   • its `options`, each with its label and value;
 *   • its EXTENSIONS: the options other packages add with
 *     `picklistExtensions: [{ extend: NAME, options }]`, each under the package
 *     that declares it, and the values the customer's own pair stores.
 *
 * The list's label, its description and every option label (extensions
 * included) are the SOURCE text, what the package declares; where the reader's
 * translation bundle carries another wording (`picklists.NAME.label`,
 * `picklists.NAME.description`, `picklists.NAME.options.VALUE`, which an
 * extension's options are keyed under too), it is drawn beside the source,
 * from the console's own resolver (`useObjectLabel`), as the object header
 * does (objectstack#39472). A description the package leaves out but the
 * bundle translates is drawn alone: the served list carries it, so readers
 * see it.
 *
 * ## Where the extensions come from
 *
 * `GET /meta/picklist/NAME` serves the owning list only: the runtime merges the
 * extensions into each bound FIELD's resolved `options`, not into the list's
 * own read. The declaring package of each extension is served on the package
 * read instead — every installed package's manifest carries its
 * `picklistExtensions` as authored (`PicklistExtensionSchema`: `extend` +
 * `options`) — so this page reads `GET /meta/package` and keeps the entries
 * whose `extend` names this list. The customer's pair stores its values as an
 * item instead, which the package read does not carry, so the pair's item of
 * this list is read by name (`GET /meta/picklist_extension/NAME?package=PAIR`).
 * That read is a {@link LoadState}: a failed read says the extensions are
 * unknown, never that there are none.
 */

import * as React from 'react';
import { ListOrdered, Lock, Package, PackagePlus } from 'lucide-react';
import { useObjectLabel } from '@object-ui/i18n';
import type { MetadataPreviewProps } from '../preview-registry.js';
import { t as tr, tFormat } from '../i18n.js';
import { useMetadataClient } from '../useMetadata.js';
import { usePickerLoad, type LoadState } from '../loadState.js';
import { PreviewShell, PreviewMessage, PreviewErrorBoundary } from './PreviewShell.js';
import { useCustomizeDoorWalled } from '../../studio-design/customizeOverride.js';
import { TranslatedBeside } from '../../studio-design/translatedLabel.js';
import {
  extensionsOf,
  listedPairOf,
  shownOptions,
  type PicklistExtensionRow,
  type ShownOption,
} from './picklist-extensions.js';
import { PICKLIST_EXTENSION_TYPE, storedExtensionOf, type AddedOption } from './picklistOptionSave.js';
import { PicklistAddOption } from './PicklistAddOption.js';

/** What the extensions section shows: the packages' entries, and the customer's pair with its stored values. */
interface PicklistExtensions {
  rows: PicklistExtensionRow[];
  pair: { packageId: string; options: ShownOption[] } | null;
}

function usePicklistExtensions(picklist: string, owner: string | undefined): LoadState<PicklistExtensions> {
  const client = useMetadataClient();
  // Made once per mount and held in state (AGENTS.md #10): a loader keyed on a
  // memoised `client` re-runs `usePickerLoad` on every render of a host whose
  // client is not referentially stable. The edit page keys this preview per
  // item, so one mount is one picklist.
  const [load] = React.useState(() =>
    picklist
      ? async (): Promise<PicklistExtensions> => {
          const packages = (await client.list<unknown>('package')) ?? [];
          const pairId = owner ? listedPairOf(owner, packages) : null;
          const stored = pairId
            ? storedExtensionOf(await client.get(PICKLIST_EXTENSION_TYPE, picklist, { packageId: pairId }), picklist)
            : null;
          return {
            rows: extensionsOf(picklist, packages),
            pair: pairId && stored ? { packageId: pairId, options: shownOptions(stored.options) } : null,
          };
        }
      : null,
  );
  return usePickerLoad(load);
}

/**
 * Whether the page of this list offers Add option: the list names its owning
 * package, and the customize door is open to this caller (under its walled
 * verdict only the platform operator may write into a pair, so the door would
 * refuse). The one predicate the preview and the edit page's read-only notices
 * read (objectstack#40208), so no notice sends the admin to another package
 * while the page offers the add, and none names an add the page does not offer.
 */
export function usePicklistAddOptionOffered(draft: Record<string, unknown> | null): boolean {
  const walled = useCustomizeDoorWalled();
  const owner = draft && typeof draft._packageId === 'string' ? draft._packageId : '';
  return !!owner && !walled;
}

/** The translation that differs from `source`, or `null` where none does. */
function differing(translated: string, source: string): string | null {
  return translated && translated !== source ? translated : null;
}

function OptionTable({ picklist, options, locale }: { picklist: string; options: ShownOption[]; locale?: string }) {
  const { picklistOptionLabel } = useObjectLabel();
  return (
    <table className="w-full text-xs">
      <thead className="text-[10px] uppercase tracking-wider text-muted-foreground">
        <tr>
          <th className="px-2 py-1 text-start font-medium">{tr('engine.picklistPreview.colLabel', locale)}</th>
          <th className="px-2 py-1 text-start font-medium">{tr('engine.picklistPreview.colValue', locale)}</th>
        </tr>
      </thead>
      <tbody>
        {options.map((o) => (
          <tr key={o.value} className="border-t">
            <td className="px-2 py-1">
              {o.label}
              <TranslatedBeside
                translated={differing(picklistOptionLabel(picklist, o.value, ''), o.label)}
                locale={locale}
                testId="picklist-option-translation"
              />
            </td>
            <td className="px-2 py-1 font-mono text-[11px] text-muted-foreground">{o.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ExtensionsSection({
  picklist,
  owner,
  canAdd,
  locale,
}: {
  picklist: string;
  owner: string | undefined;
  canAdd: boolean;
  locale?: string;
}) {
  const state = usePicklistExtensions(picklist, owner);
  // A landed add answers the body now published in the pair: shown at once,
  // without a second read of every package.
  const [added, setAdded] = React.useState<AddedOption | null>(null);
  const pair =
    added !== null
      ? { packageId: added.packageId, options: shownOptions(added.extension.options) }
      : state.status === 'loaded'
        ? state.data.pair
        : null;
  return (
    <section className="space-y-1.5" aria-label={tr('engine.picklistPreview.extensions', locale)}>
      <div>
        <div className="text-xs font-medium">{tr('engine.picklistPreview.extensions', locale)}</div>
        <div className="text-[11px] text-muted-foreground">{tr('engine.picklistPreview.extensionsHint', locale)}</div>
      </div>
      {canAdd && owner && (
        <PicklistAddOption picklist={picklist} owner={owner} locale={locale} onAdded={setAdded} />
      )}
      {pair && (
        <div className="rounded border" data-testid="picklist-extension-pair">
          <div className="flex items-center gap-1.5 border-b bg-muted/30 px-2 py-1 text-[11px]">
            <PackagePlus className="h-3 w-3 text-muted-foreground" />
            <span>{tFormat('engine.picklistPreview.addedByPair', locale, { package: pair.packageId })}</span>
          </div>
          <OptionTable picklist={picklist} options={pair.options} locale={locale} />
        </div>
      )}
      {state.status === 'error' ? (
        <p role="status" className="text-[11px] leading-snug text-amber-600 dark:text-amber-300">
          {tr('engine.picklistPreview.extensionsFailed', locale)}{' '}
          <span className="break-words font-mono text-[10px] opacity-80">{state.message}</span>
        </p>
      ) : state.status !== 'loaded' ? (
        <p className="text-[11px] text-muted-foreground">{tr('engine.picklistPreview.extensionsLoading', locale)}</p>
      ) : state.data.rows.length === 0 ? (
        pair ? null : <p className="text-[11px] text-muted-foreground">{tr('engine.picklistPreview.noExtensions', locale)}</p>
      ) : (
        state.data.rows.map((ext, i) => (
          <div key={`${ext.packageId}:${i}`} className="rounded border" data-testid="picklist-extension">
            <div className="flex items-center gap-1.5 border-b bg-muted/30 px-2 py-1 text-[11px]">
              <Package className="h-3 w-3 text-muted-foreground" />
              <span>
                {tFormat('engine.picklistPreview.addedBy', locale, {
                  package: ext.packageName ? `${ext.packageName} (${ext.packageId})` : ext.packageId,
                })}
              </span>
            </div>
            <OptionTable picklist={picklist} options={ext.options} locale={locale} />
          </div>
        ))
      )}
    </section>
  );
}

export function PicklistPreview({ name, draft, locale }: MetadataPreviewProps) {
  const d = draft as Record<string, unknown>;
  const picklistName = String(d.name ?? name ?? '');
  const label = typeof d.label === 'string' && d.label ? d.label : picklistName;
  const description = typeof d.description === 'string' ? d.description : '';
  const owner = typeof d._packageId === 'string' ? d._packageId : undefined;
  const options = shownOptions(d.options);
  const { picklistLabel, picklistDescription } = useObjectLabel();
  const translatedLabel = picklistName ? differing(picklistLabel(picklistName, ''), label) : null;
  const translatedDescription = picklistName ? differing(picklistDescription(picklistName, ''), description) : null;
  const canAdd = usePicklistAddOptionOffered(d);

  if (!picklistName) {
    return (
      <PreviewShell hint="picklist">
        <PreviewMessage>{tr('engine.picklistPreview.empty', locale)}</PreviewMessage>
      </PreviewShell>
    );
  }

  return (
    <PreviewShell hint="picklist">
      <PreviewErrorBoundary>
        <div className="p-3 space-y-4">
          <div className="rounded border bg-muted/30 p-3 space-y-1.5">
            <div className="flex items-start gap-2">
              <ListOrdered className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  {/* One size for the source label and its translation, as the object header draws them. */}
                  <span className="text-sm truncate" data-testid="picklist-label">
                    <span className="font-medium">{label}</span>
                    <TranslatedBeside translated={translatedLabel} locale={locale} testId="picklist-label-translation" />
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground">{picklistName}</span>
                </div>
                {(description || translatedDescription) && (
                  <div className="text-xs text-muted-foreground mt-0.5" data-testid="picklist-description">
                    {description}
                    <TranslatedBeside
                      translated={translatedDescription}
                      locale={locale}
                      testId="picklist-description-translation"
                    />
                  </div>
                )}
              </div>
            </div>
            {owner && (
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Package className="h-3 w-3" />
                <span>{tr('engine.picklistPreview.ownedBy', locale)}</span>
                <code className="font-mono">{owner}</code>
              </div>
            )}
            <div className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
              <Lock className="h-3 w-3 mt-0.5 shrink-0" />
              <span>{tr(canAdd ? 'engine.picklistPreview.readOnlyAddBelow' : 'engine.picklistPreview.readOnly', locale)}</span>
            </div>
          </div>

          <section className="space-y-1.5" aria-label={tr('engine.picklistPreview.options', locale)}>
            <div className="text-xs font-medium">{tr('engine.picklistPreview.options', locale)}</div>
            {options.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">{tr('engine.picklistPreview.noOptions', locale)}</p>
            ) : (
              <div className="rounded border">
                <OptionTable picklist={picklistName} options={options} locale={locale} />
              </div>
            )}
          </section>

          <ExtensionsSection picklist={picklistName} owner={owner} canAdd={canAdd} locale={locale} />
        </div>
      </PreviewErrorBoundary>
    </PreviewShell>
  );
}
