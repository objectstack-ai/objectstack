// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench's start wizard (objectstack#39874), in the slot the 「Add app」
 * doors held on an environment with no product app.
 *
 * - Expanded: 「What do you want to do first?」 over the scenario cards — the
 *   first-party listings the platform flags for the wizard
 *   (`startScenarios.ts`), each with its one line, what it holds, its
 *   languages and 「Includes sample data」. One click installs the scenario as
 *   the environment's own copy (`install_mode: 'unmanaged'`) with its sample
 *   records, through the same install door the package page calls, and opens
 *   the copy's app. A refusal says why and links the listing. Under the cards,
 *   the 「Add app」 entries (`useAddAppEntries`), and a link to Setup's home,
 *   where the first-run checklist lives: the wizard does not list it again.
 * - Where no scenario can be offered (no hosted install door, an empty list, a
 *   failed read) the cards are left out, never drawn as an empty list: the
 *   wizard is then the 「Add app」 entries alone.
 * - Collapsed: one row that opens it again, once the environment has a product
 *   app or the person closed it (`startWizardPreference.ts`).
 *
 * Who sees it is `useWorkbenchAddAppsKind`'s answer: a viewer who may add an
 * app. An administrator who may not author metadata reads why there is no
 * door, on an empty environment only; a member reads the Dock's own line.
 * No 「Build with AI」 (objectstack#37227).
 *
 * @module
 */

import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronUp, Database, Languages, Loader2, Settings, Sparkles, X } from 'lucide-react';
import { Button, cn } from '@object-ui/components';
import { resolveBuiltInLanguage, useObjectTranslation } from '@object-ui/i18n';
import { useAuth } from '@object-ui/auth';
import { addAppEntryClick, useAddAppEntries } from '../../hooks/useAddAppEntries.js';
import { useMetadata } from '../../providers/MetadataProvider.js';
import { getRuntimeConfig } from '../../runtime-config.js';
import { emitMetadataRefresh } from '../../assistant/assistantBus.js';
import { getMarketplacePackage, installPackage, getServedPackageBody } from '../marketplace/marketplaceApi.js';
import type { MarketplacePackageVersion } from '../marketplace/marketplaceApi.js';
import { installPreviewOf } from '../marketplace/installPreview.js';
import { readShippedLanguages } from '../marketplace/shippedLanguages.js';
import { PackageIcon } from '../marketplace/PackageIcon.js';
import {
  listStartScenarios,
  scenarioLandingApp,
  startScenariosOffered,
  type StartScenario,
} from '../marketplace/startScenarios.js';
import {
  readStartWizardPreference,
  startWizardFace,
  startWizardStorage,
  writeStartWizardPreference,
  type StartWizardPreference,
} from './startWizardPreference.js';
import { useWorkbenchAddAppsKind } from './WorkbenchAppDock.js';

/** The marketplace, as the 「Add app」 entries open it. */
const MARKETPLACE_PATH = '/apps/setup/system/marketplace';

/** A scenario's listing: where a refused install sends the person. */
export function scenarioListingPath(packageId: string): string {
  return `${MARKETPLACE_PATH}/${encodeURIComponent(packageId)}`;
}

export interface WorkbenchStartWizardProps {
  /** The environment holds no product app (`isProductApp`). */
  noProductApp: boolean;
  /** Setup's home, where the first-run checklist is (`resolveSetupAppPath`). */
  setupPath: string;
}

export function WorkbenchStartWizard({ noProductApp, setupPath }: WorkbenchStartWizardProps) {
  const { t } = useObjectTranslation();
  const kind = useWorkbenchAddAppsKind();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [preference, setPreference] = useState<StartWizardPreference | null>(() =>
    readStartWizardPreference(startWizardStorage(), userId),
  );
  useEffect(() => {
    setPreference(readStartWizardPreference(startWizardStorage(), userId));
  }, [userId]);
  const remember = (value: StartWizardPreference | null) => {
    writeStartWizardPreference(startWizardStorage(), userId, value);
    setPreference(value);
  };

  if (kind === 'authoring-gate') {
    if (!noProductApp) return null;
    return (
      <section
        data-testid="workbench-start-wizard"
        data-workbench-slot="add-apps"
        data-state="authoring-gate"
        aria-labelledby="workbench-start-wizard-title"
        className="rounded-lg border border-dashed bg-card px-3 py-4"
      >
        <h2 id="workbench-start-wizard-title" className="text-sm font-medium tracking-tight">
          {t('home.noAppsTitle', { defaultValue: 'No applications yet' })}
        </h2>
        <p className="mt-1 text-xs text-muted-foreground" data-testid="workbench-add-apps-authoring-gate">
          {t('home.build.noCapability', {
            defaultValue:
              "Your account doesn't have the right to build apps yet — it needs the “Manage Metadata” permission. Ask an administrator to grant it.",
          })}
        </p>
      </section>
    );
  }
  if (kind !== 'doors') return null;

  const face = startWizardFace(noProductApp, preference);
  if (face === null) return null;
  if (face === 'collapsed') {
    return (
      <section
        data-testid="workbench-start-wizard"
        data-workbench-slot="add-apps"
        data-state="collapsed"
        aria-labelledby="workbench-start-wizard-title"
        className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5"
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Sparkles className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="workbench-start-wizard-title" className="text-sm font-medium tracking-tight">
            {t('workbench.startWizard.collapsedTitle', { defaultValue: 'Start wizard' })}
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            {startScenariosOffered()
              ? t('workbench.startWizard.collapsedHint', {
                  defaultValue: 'Install a scenario app with sample data, or add an app.',
                })
              : // No hosted install door: the expanded wizard can never show a scenario.
                t('workbench.startWizard.collapsedHintNoScenarios', {
                  defaultValue: 'Create a blank app, or install one from the App Marketplace.',
                })}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 max-sm:h-11"
          onClick={() => remember('expanded')}
          data-testid="workbench-start-wizard-expand"
        >
          <ChevronDown className="me-1 size-4" aria-hidden />
          {t('workbench.startWizard.expand', { defaultValue: 'Show' })}
        </Button>
        {!noProductApp && (
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0 text-muted-foreground max-sm:size-11"
            onClick={() => remember('hidden')}
            aria-label={t('workbench.startWizard.hide', { defaultValue: "Don't show again" })}
            title={t('workbench.startWizard.hide', { defaultValue: "Don't show again" })}
            data-testid="workbench-start-wizard-hide"
          >
            <X className="size-4" aria-hidden />
          </Button>
        )}
      </section>
    );
  }
  return (
    <ExpandedWizard
      setupPath={setupPath}
      onCollapse={() => remember('collapsed')}
      onInstalled={() => remember(null)}
    />
  );
}

/** One scenario's details, read from its listing once the list is in. */
interface ScenarioDetail {
  version: MarketplacePackageVersion | null;
  /** How many objects the release adds, from the manifest the install installs; `null` unread. */
  objects: number | null;
}

type ScenariosReading =
  | { status: 'loading' }
  | { status: 'ready'; scenarios: StartScenario[] }
  | { status: 'none' };

/**
 * The scenarios, then each one's listing (its languages) and served manifest
 * (what it holds). A failed or empty list reads `none`: the wizard then draws
 * no cards. A detail that cannot be read leaves its card without that line.
 */
function useStartScenarios(language: string): {
  reading: ScenariosReading;
  details: Record<string, ScenarioDetail>;
} {
  const offered = startScenariosOffered();
  const [reading, setReading] = useState<ScenariosReading>(offered ? { status: 'loading' } : { status: 'none' });
  const [details, setDetails] = useState<Record<string, ScenarioDetail>>({});
  useEffect(() => {
    if (!offered) {
      setReading({ status: 'none' });
      return;
    }
    let live = true;
    setReading({ status: 'loading' });
    listStartScenarios(language || undefined).then(
      (scenarios) => {
        if (!live) return;
        setReading(scenarios.length > 0 ? { status: 'ready', scenarios } : { status: 'none' });
        for (const scenario of scenarios) {
          void Promise.all([
            getMarketplacePackage(scenario.packageId).then(
              (d) => d.package?.latest_version ?? d.versions?.[0] ?? null,
              () => null,
            ),
            getServedPackageBody(scenario.packageId).then(
              (body) => installPreviewOf(body)?.objects ?? null,
              () => null,
            ),
          ]).then(([version, objects]) => {
            if (live) setDetails((prev) => ({ ...prev, [scenario.packageId]: { version, objects } }));
          });
        }
      },
      () => {
        if (live) setReading({ status: 'none' });
      },
    );
    return () => {
      live = false;
    };
  }, [offered, language]);
  return { reading, details };
}

function ExpandedWizard({
  setupPath,
  onCollapse,
  onInstalled,
}: {
  setupPath: string;
  onCollapse: () => void;
  onInstalled: () => void;
}) {
  const { t, language } = useObjectTranslation();
  const navigate = useNavigate();
  const metadata = useMetadata() as { refresh?: (type?: string) => Promise<unknown> };
  const entries = useAddAppEntries();
  const { reading, details } = useStartScenarios(language);
  const [installing, setInstalling] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ scenario: StartScenario; reason: string } | null>(null);

  const install = async (scenario: StartScenario) => {
    if (installing) return;
    setInstalling(scenario.packageId);
    setFailure(null);
    try {
      const answer = await installPackage({
        packageId: scenario.packageId,
        environmentId: getRuntimeConfig().defaultEnvironmentId ?? '',
        seedSampleData: true,
        installMode: 'unmanaged',
      });
      try {
        await metadata.refresh?.('app');
      } catch {
        // Non-fatal: the copy is written; the app list refreshes on the next navigation.
      }
      emitMetadataRefresh();
      onInstalled();
      const app = scenarioLandingApp(scenario.appName, answer);
      navigate(app ? `/apps/${encodeURIComponent(app)}` : scenarioListingPath(scenario.packageId));
    } catch (e) {
      const reason = (e as { message?: unknown } | null)?.message;
      setFailure({ scenario, reason: typeof reason === 'string' && reason ? reason : String(e) });
    } finally {
      setInstalling(null);
    }
  };

  return (
    <section
      data-testid="workbench-start-wizard"
      data-workbench-slot="add-apps"
      data-state="expanded"
      aria-labelledby="workbench-start-wizard-title"
      className="rounded-lg border bg-card p-4 sm:p-5"
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="workbench-start-wizard-title" className="text-base font-semibold tracking-tight">
            {t('workbench.startWizard.title', { defaultValue: 'What do you want to do first?' })}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {reading.status === 'none'
              ? t('workbench.startWizard.subtitleNoScenarios', {
                  defaultValue: 'Create a blank app, or install one from the App Marketplace.',
                })
              : t('workbench.startWizard.subtitle', {
                  defaultValue: 'Install a ready-made app with sample data and try it right away.',
                })}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0 text-muted-foreground max-sm:h-11"
          onClick={onCollapse}
          data-testid="workbench-start-wizard-collapse"
        >
          <ChevronUp className="me-1 size-4" aria-hidden />
          {t('workbench.startWizard.collapse', { defaultValue: 'Collapse' })}
        </Button>
      </div>

      {reading.status === 'loading' && (
        <div
          className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
          aria-busy="true"
          data-testid="workbench-start-wizard-loading"
        >
          <div className="h-[7.5rem] animate-pulse rounded-lg bg-muted" />
        </div>
      )}

      {reading.status === 'ready' && (
        <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="workbench-start-scenarios">
          {reading.scenarios.map((scenario) => (
            <li key={scenario.packageId}>
              <ScenarioCard
                scenario={scenario}
                detail={details[scenario.packageId]}
                language={language}
                installing={installing === scenario.packageId}
                disabled={installing !== null}
                onInstall={() => void install(scenario)}
              />
            </li>
          ))}
        </ul>
      )}

      {failure && (
        <div
          role="alert"
          className="mt-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm"
          data-testid="workbench-start-wizard-failed"
        >
          <p className="text-destructive">
            {t('workbench.startWizard.failed', {
              defaultValue: '{{name}} could not be installed: {{reason}}',
              name: failure.scenario.displayName,
              reason: failure.reason,
            })}
          </p>
          <Link
            to={scenarioListingPath(failure.scenario.packageId)}
            className="mt-1 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
            data-testid="workbench-start-wizard-failed-listing"
          >
            {t('workbench.startWizard.openListing', { defaultValue: 'See it in the App Marketplace' })}
          </Link>
        </div>
      )}

      {entries.length > 0 && (
        <div className="mt-4">
          {reading.status === 'ready' && (
            <p className="mb-2 text-xs text-muted-foreground">
              {t('workbench.startWizard.otherWays', { defaultValue: 'Or start another way' })}
            </p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {entries.map((entry, index) => (
              <Button
                key={entry.key}
                asChild
                // With scenario cards the cards lead; without, the first entry does.
                variant={reading.status !== 'ready' && index === 0 ? 'default' : 'outline'}
                size="sm"
                className="max-sm:h-11"
              >
                <Link to={entry.to} onClick={addAppEntryClick(entry)} data-testid={`workbench-add-apps-${entry.key}`}>
                  <entry.icon className="me-2 h-4 w-4" />
                  {entry.label}
                </Link>
              </Button>
            ))}
          </div>
        </div>
      )}

      <Link
        to={setupPath}
        className="mt-4 inline-flex items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline max-sm:min-h-11"
        data-testid="workbench-start-wizard-setup"
      >
        <Settings className="size-3.5" aria-hidden />
        {t('workbench.startWizard.setup', { defaultValue: 'Finish setting up your organization in System Settings' })}
      </Link>
    </section>
  );
}

function ScenarioCard({
  scenario,
  detail,
  language,
  installing,
  disabled,
  onInstall,
}: {
  scenario: StartScenario;
  detail: ScenarioDetail | undefined;
  language: string;
  installing: boolean;
  disabled: boolean;
  onInstall: () => void;
}) {
  const { t } = useObjectTranslation();
  const shipped = readShippedLanguages(detail?.version);
  const mine = resolveBuiltInLanguage(language) ?? language;
  const shipsMine =
    shipped.kind === 'listed' && shipped.languages.some((l) => (resolveBuiltInLanguage(l.code) ?? l.code) === mine);
  return (
    <button
      type="button"
      onClick={onInstall}
      disabled={disabled}
      aria-busy={installing || undefined}
      data-testid={`workbench-start-scenario-${scenario.packageId}`}
      className={cn(
        'group flex h-full w-full flex-col gap-2 rounded-lg border bg-background p-3 text-start transition-colors',
        'hover:border-primary/60 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        'disabled:cursor-not-allowed disabled:opacity-60',
      )}
    >
      <span className="flex items-center gap-2.5">
        <PackageIcon
          iconUrl={scenario.iconUrl}
          displayName={scenario.displayName}
          manifestId={scenario.manifestId}
          className="size-9 shrink-0"
        />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{scenario.displayName}</span>
      </span>
      {scenario.description && (
        <span className="line-clamp-2 text-xs text-muted-foreground">{scenario.description}</span>
      )}
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1" data-testid="workbench-start-scenario-sample-data">
          <Database className="size-3.5" aria-hidden />
          {detail?.objects
            ? // A count family (`contents_one` / `_other` / …): i18next picks the slot.
              t('workbench.startWizard.contents', { count: detail.objects })
            : t('workbench.startWizard.sampleData', { defaultValue: 'Includes sample data' })}
        </span>
        {shipped.kind === 'listed' && (
          <span
            className="inline-flex min-w-0 items-center gap-1"
            data-testid="workbench-start-scenario-languages"
            data-ships-mine={shipsMine ? 'true' : 'false'}
          >
            <Languages className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{shipped.languages.map((l) => l.label).join(' · ')}</span>
          </span>
        )}
      </span>
      {shipped.kind === 'listed' && !shipsMine && (
        <span className="text-xs text-amber-700 dark:text-amber-400" data-testid="workbench-start-scenario-no-language">
          {t('workbench.startWizard.noLanguage', { defaultValue: 'Not available in your language yet' })}
        </span>
      )}
      <span className="mt-auto inline-flex items-center gap-1.5 pt-1 text-sm font-medium text-primary">
        {installing ? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t('workbench.startWizard.installing', { defaultValue: 'Installing…' })}
          </>
        ) : (
          t('workbench.startWizard.install', { defaultValue: 'Install and open' })
        )}
      </span>
    </button>
  );
}
