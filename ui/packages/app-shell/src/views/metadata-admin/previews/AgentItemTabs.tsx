// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The agent's item page tabs (objectstack#41899, ADR-0146 D1's note of
 * 2026-12-19). The agent has no canvas: its page is the item page's tab strip
 * with the form under Details, and a customer agent adds three tabs of its
 * own — Test run, Runs and Background — for a caller the run routes admit.
 *
 * The page asks `useAgentItemTabs` (registered through `itemTypeTabs.ts`):
 *
 *   • Who gets the run tabs: a saved agent (`name` is empty on a create
 *     draft), a customer agent (not `ask` / `build` or a retired alias of
 *     one), and a caller holding `manage_metadata` (ADR-0164 D3, the
 *     capability the run routes admit). Everyone else gets Details,
 *     References, History and Source.
 *   • Test run (card #40905, ADR-0164 D4/D6): a run is deliberate — a record
 *     is picked, the write switch is shown and the cost is stated before the
 *     button is pressed. A draft runs only as SAVED (never the form's unsaved
 *     edits) and only as a preview, and nothing calls a model until the button
 *     is pressed. Its recent strip and Runs share one runs read, which starts
 *     when one of the two first opens.
 *   • Background (card #40917, ADR-0165): the AI service account the agent's
 *     background runs use, the background switch, why it is not running, and
 *     the PUBLISHED trigger (the page's `baseline`) with a mark when the draft
 *     changed it. Its status read starts with the tabs, so the tab label can
 *     say 「未运行」 while the agent is idle; it calls no model. Under it, the
 *     same service account runs the agent over records an administrator picks
 *     (objectstack#42990): `AgentBatchPanel`, from the PUBLISHED definition.
 *   • The activation switch (card #41034, ADR-0164 point 4) sits at the top of
 *     Details, for the same callers and agents (the maintainer, 2026-12-20,
 *     on the mockup: 「认可,开关放「详情」顶部」). Both switches count: when
 *     the definition in the form says `active: false`, the switch says the
 *     agent is off whatever it shows, and switched off here, the form's
 *     Active row says so (objectstack#42250). What it reads also goes to Test
 *     run and Background, so the words under "this agent is switched off" name
 *     the switch that is off: this one, for the whole environment, or the AI
 *     employees page's, for the organization (objectstack#42606). A run is
 *     refused with the same reason when the definition it executes says
 *     `active: false`, so Test run is told that too, for the published
 *     definition and for the SAVED draft; Background has its own reason for it.
 *   • A platform agent is not run here: "Try in chat" opens it in the
 *     console's agent chat, from the page header.
 *   • An old `?tab=preview` opens Test run where it is offered, and Details
 *     otherwise.
 *
 * The summary the canvas used to draw is gone: it repeated the form, and
 * read worse than it (bare skill names with no flag, a memory rail on keys
 * `AgentSchema` no longer has). Its one sentence that was not on the form,
 * that tools come from the skills, is now part of the skills field's help.
 */

import * as React from 'react';
import { ExternalLink } from 'lucide-react';
import { Link, useInRouterContext } from 'react-router-dom';
import { AGENT_ALIAS_GROUPS, agentRouteName } from '@object-ui/plugin-chatbot/core';
import { agentWriteBackTargets } from '@objectstack/spec/ai';
import { t as tr } from '../i18n.js';
import { useCanAuthorMetadata } from '../../../hooks/useCanAuthorMetadata.js';
import type { ItemTypeTabs, ItemTypeTabsContext } from '../../item-tools/itemTypeTabs.js';
import type { AgentWriteBack } from './AgentTestPanel.js';
import { useAgentActivation } from './useAgentActivation.js';
import {
  isBackgroundIdle,
  useAgentBackground,
  useAgentRuns,
  useReloadOnReturn,
  type AgentRunsSelection,
} from './agent-run-state.js';
import { readAgentRunFocus } from './agentRunAddress.js';

/**
 * "Try in chat" (objectui#10640): the console's agent chat route, `/ai/:agent`,
 * with `new=1` for a fresh conversation. The segment comes from
 * `agentRouteName` (a built-in routes by its friendly alias). Rendered through
 * `Link` so the router's basename applies; it opens in a new tab. With no
 * router above (a harness) no link is drawn rather than one that goes nowhere.
 */
export function AgentChatLink({ agentName, locale }: { agentName: string; locale?: string }) {
  // Rules-of-hooks safe: whether a router sits above is a fact about the mount.
  return useInRouterContext() ? (
    <Link
      to={`/ai/${encodeURIComponent(agentRouteName(agentName))}?new=1`}
      target="_blank"
      rel="noreferrer"
      data-testid="agent-try-in-chat"
      className="inline-flex h-8 items-center gap-1 rounded-md border px-3 text-xs text-muted-foreground hover:text-foreground"
      title={tr('engine.agentPreview.tryInChatTitle', locale)}
    >
      {tr('engine.agentPreview.tryInChat', locale)} <ExternalLink className="h-3 w-3" />
    </Link>
  ) : null;
}

/** A platform agent (`ask` / `build`, or a retired alias of one): the agents chat offers. */
export function isPlatformAgent(agentName: string): boolean {
  return AGENT_ALIAS_GROUPS.some((group) => group.includes(agentName));
}

/**
 * The draft's `writeBack` target, when it names an object and at least one
 * field, in either spelling (`agentWriteBackTargets`, #41535).
 */
function readWriteBack(value: unknown): AgentWriteBack | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { object } = value as { object?: unknown };
  const fields = agentWriteBackTargets(value).map((t) => t.field);
  if (typeof object !== 'string' || !object || fields.length === 0) return undefined;
  return fields.length > 1 ? { object, field: fields[0]!, fields } : { object, field: fields[0]! };
}

/** What a definition's own `active` says; an absent key is the schema's default, on. */
function activeOf(definition: Record<string, unknown>): 'on' | 'off' {
  return definition.active === false ? 'off' : 'on';
}

/**
 * What the SAVED draft's own `active` says, which is what a draft run reads.
 * The page hands over its edit buffer, so the value is held from the server's
 * last answer: every load, save, publish and discard brings a new published
 * definition or changes whether a draft is pending, and the buffer then holds
 * what the server holds. While the form's Active differs from that value, the
 * edit may not be saved, and the answer is `undefined`: not known.
 */
function useSavedDraftActive(
  name: string,
  draft: Record<string, unknown>,
  baseline: Record<string, unknown> | undefined,
  hasDraft: boolean,
): 'on' | 'off' | undefined {
  const shown = activeOf(draft);
  const [saved, setSaved] = React.useState({ name, baseline, hasDraft, active: shown });
  const current = saved.name === name && saved.baseline === baseline && saved.hasDraft === hasDraft;
  if (!current) setSaved({ name, baseline, hasDraft, active: shown });
  return !hasDraft || (current && saved.active !== shown) ? undefined : shown;
}

const ALL_RUNS: AgentRunsSelection = { filter: 'all' };

// The panels load with the tab that shows them: this module is registered when
// the item page loads (`builtin-item-type-tabs.ts`), and stays light.
const AgentTestPanel = React.lazy(() => import('./AgentTestPanel.js').then((m) => ({ default: m.AgentTestPanel })));
const AgentRunsPanel = React.lazy(() => import('./AgentRunsPanel.js').then((m) => ({ default: m.AgentRunsPanel })));
const AgentActivationSwitch = React.lazy(() =>
  import('./AgentActivationSwitch.js').then((m) => ({ default: m.AgentActivationSwitch })),
);
/** The Background panel, reading the published and the draft trigger it compares. */
const AgentBackgroundTab = React.lazy(() =>
  import('./AgentBackgroundPanel.js').then((m) => ({
    default: ({
      publishedTrigger,
      draftTrigger,
      ...props
    }: Omit<React.ComponentProps<typeof m.AgentBackgroundPanel>, 'publishedTrigger' | 'draftTrigger'> & {
      publishedTrigger: unknown;
      draftTrigger: unknown;
    }) => (
      <m.AgentBackgroundPanel
        {...props}
        publishedTrigger={publishedTrigger === undefined ? undefined : m.readAgentTrigger(publishedTrigger)}
        draftTrigger={m.readAgentTrigger(draftTrigger)}
      />
    ),
  })),
);
const AgentBatchPanel = React.lazy(() => import('./AgentBatchPanel.js').then((m) => ({ default: m.AgentBatchPanel })));

/** The three run tabs' ids: their `?tab=` addresses. */
export const AGENT_RUN_TABS = ['test', 'runs', 'background'] as const;

const ALIASES = { preview: ['test', 'details'] } as const;

export function useAgentItemTabs({ enabled, name, draft, baseline, packageId, hasDraft, activeTab, selectTab, locale }: ItemTypeTabsContext): ItemTypeTabs {
  const canAuthor = useCanAuthorMetadata();
  const agentName = enabled ? String(draft.name ?? name ?? '') : '';
  const platform = !!agentName && isPlatformAgent(agentName);
  const runTabs = enabled && !!name && !!agentName && !platform && canAuthor;

  // The runs read starts when Test run or Runs first opens, and stays live after.
  const [runsOpened, setRunsOpened] = React.useState(false);
  const onRunTab = activeTab === 'test' || activeTab === 'runs';
  if (runTabs && onRunTab && !runsOpened) setRunsOpened(true);
  const runsWanted = runsOpened || onRunTab;
  const [runsReload, setRunsReload] = React.useState(0);
  const [runsSelection, setRunsSelection] = React.useState<AgentRunsSelection>(ALL_RUNS);
  // The run the page was opened at (`?agentRun=`, objectstack#41776): a
  // record's activity row links here, and Runs picks that run out.
  // Tied to the agent the page opened on, so moving to another agent on the
  // same page picks out nothing.
  const [opened] = React.useState(() => ({
    agent: agentName,
    run: typeof window === 'undefined' ? null : readAgentRunFocus(window.location.search),
  }));
  const focusRunId = opened.agent === agentName ? opened.run : null;
  // Test run's recent strip shows every run, whatever Runs is filtered to.
  const readSelection = activeTab === 'test' ? ALL_RUNS : runsSelection;
  const [backgroundReload, setBackgroundReload] = React.useState(0);
  // Opening Background reads its status again, so it is current when looked at.
  const [shownTab, setShownTab] = React.useState(activeTab);
  if (shownTab !== activeTab) {
    setShownTab(activeTab);
    if (runTabs && activeTab === 'background') setBackgroundReload((k) => k + 1);
  }
  // The package holding the agent: the one the page addresses (its layered read's, else the address's `?package=`),
  // else the SERVED definition's `_packageId`, never the draft's: a pending draft's `_packageId` is its own row's
  // address or an echo. The activation door, and the run, runs, background and batch doors, take this holder as
  // `?package=`, so a name two packages hold is switched, run, read and listed as this one.
  const served = typeof baseline?._packageId === 'string' && baseline._packageId !== '' ? baseline._packageId : undefined;
  const heldBy = packageId || served;
  const activation = useAgentActivation(agentName, runTabs, heldBy);
  const { state: runsState, loadMore } = useAgentRuns(agentName, runTabs && runsWanted, runsReload, readSelection, heldBy);
  const { state: backgroundState, replace: setBackground } = useAgentBackground(agentName, runTabs, backgroundReload, heldBy);
  const backgroundIdle = isBackgroundIdle(backgroundState);
  // Coming back to the page while Background is shown reads the status again: its warnings are fixed elsewhere.
  useReloadOnReturn(runTabs && activeTab === 'background', () => setBackgroundReload((k) => k + 1));

  const draftActive = useSavedDraftActive(name, draft, baseline, !!hasDraft);

  if (!enabled) return { tabs: [] };
  if (!runTabs) {
    return {
      tabs: [],
      aliases: ALIASES,
      headerAction: platform ? <AgentChatLink agentName={agentName} locale={locale} /> : undefined,
    };
  }

  // Only a reading picks one switch: while the ledger is read, or could not be, the panels name both.
  const agentSwitch = activation.state.status === 'ready' ? (activation.state.on ? 'on' : 'off') : undefined;
  const label = String(draft.label ?? agentName);
  const writeBack = readWriteBack(draft.writeBack);
  // A background run uses the PUBLISHED definition (ADR-0165 D2); the draft is compared against it.
  const publishedTrigger = baseline ? baseline.trigger ?? null : undefined;
  const draftTrigger = draft.trigger;
  const publishedWriteBack = baseline ? readWriteBack(baseline.writeBack) : undefined;
  const showRuns = (selection: AgentRunsSelection) => {
    setRunsSelection(selection);
    setRunsOpened(true);
    selectTab('runs');
  };

  return {
    aliases: ALIASES,
    // The other half of "both count" (objectstack#42250): switched off in the ledger, the form's Active row says so.
    fieldNotes:
      activation.state.status === 'ready' && !activation.state.on
        ? { active: tr('engine.agentActivation.ledgerOff', locale) }
        : undefined,
    detailsTop: (
      <React.Suspense fallback={null}>
        <AgentActivationSwitch
          key={agentName}
          activation={activation}
          agentName={agentName}
          label={label}
          definitionOff={draft.active === false}
          locale={locale}
        />
      </React.Suspense>
    ),
    tabs: [
      {
        id: 'test',
        label: tr('engine.agentRun.tab.test', locale),
        render: () => (
          <React.Suspense fallback={null}>
          <div data-testid="item-tab-panel-test" className="flex flex-wrap items-start gap-4">
            <div className="min-w-0 flex-[999_1_480px]">
              <AgentTestPanel
                agentName={agentName}
                packageId={heldBy}
                writeBack={writeBack}
                runsState={runsState}
                onRunEnded={() => setRunsReload((k) => k + 1)}
                onShowRuns={() => selectTab('runs')}
                draftPending={hasDraft}
                agentSwitch={agentSwitch}
                definitionActive={{ published: baseline ? activeOf(baseline) : undefined, draft: draftActive }}
                locale={locale}
              />
            </div>
            {writeBack && runsState.status !== 'not_configured' && (
              <div className="min-w-0 flex-[1_1_320px]">
                <AgentRunsPanel state={runsState} variant="recent" onShowAll={() => selectTab('runs')} locale={locale} />
              </div>
            )}
          </div>
          </React.Suspense>
        ),
      },
      {
        id: 'runs',
        label: tr('engine.agentRun.tab.runs', locale),
        render: () => (
          <React.Suspense fallback={null}>
          <div data-testid="item-tab-panel-runs">
            <AgentRunsPanel
              state={runsState}
              variant="full"
              selection={runsSelection}
              onSelectionChange={setRunsSelection}
              onRefresh={() => setRunsReload((k) => k + 1)}
              onLoadMore={loadMore}
              focusRunId={focusRunId}
              locale={locale}
            />
          </div>
          </React.Suspense>
        ),
      },
      {
        id: 'background',
        label: tr('engine.agentBackground.tab', locale),
        mark: backgroundIdle ? tr('engine.agentBackground.tabIdle', locale) : undefined,
        markTestId: 'agent-background-tab-idle',
        render: () => (
          <React.Suspense fallback={null}>
          <div data-testid="item-tab-panel-background">
            <AgentBackgroundTab
              key={`${heldBy ?? ''}:${agentName}`}
              agentName={agentName}
              packageId={heldBy}
              agentLabel={label}
              writeBack={publishedWriteBack ?? writeBack}
              publishedTrigger={publishedTrigger}
              draftTrigger={draftTrigger}
              state={backgroundState}
              agentSwitch={agentSwitch}
              onChanged={setBackground}
              onShowRuns={showRuns}
              locale={locale}
            />
            <AgentBatchPanel
              key={`${heldBy ?? ''}:${agentName}:${publishedWriteBack?.object ?? ''}`}
              agentName={agentName}
              packageId={heldBy}
              writeBack={publishedWriteBack}
              published={!!baseline}
              background={backgroundState}
              onEnded={() => setRunsReload((k) => k + 1)}
              locale={locale}
            />
          </div>
          </React.Suspense>
        ),
      },
    ],
  };
}
